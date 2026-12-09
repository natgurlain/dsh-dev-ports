/**
 * The machine's port registry, read from its file: which project a folder
 * belongs to, and which ports are that project's.
 *
 * The `dev` command owns the file; the plugin only reads it here. Changes go
 * through the command (see dev.ts).
 */

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'

export interface Project {
  path?: string
  services?: Record<string, number>
  block?: [number, number]
  match?: string[]
}

export interface Registry {
  host?: string
  role?: string
  projects: Record<string, Project>
  ignore_ports?: number[]
}

/** The registry file, or undefined when there is none or it cannot be read. */
export function readRegistry(file: string): Registry | undefined {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<Registry> | null
    if (data === null || typeof data !== 'object') return undefined
    const projects = data.projects !== null && typeof data.projects === 'object' ? data.projects : {}
    return { ...data, projects }
  } catch {
    return undefined
  }
}

/** The same label the `dev` command puts in a host name. */
export function dns(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x'
}

function real(path: string): string {
  try { return realpathSync(path) } catch { return resolve(path) }
}

/** A registry path as a real absolute path, as the `dev` command reads it. */
export function expand(path: string | undefined, home = homedir()): string {
  if (path === undefined || path === '') return ''
  return real(path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path)
}

function within(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** The nearest folder at or above `path` that holds `.git`, or undefined. */
export function gitRoot(path: string): string | undefined {
  for (let dir = path; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return undefined
  }
}

/** For a git worktree, the folder of the repository it was made from. */
export function mainCheckout(root: string): string | undefined {
  try {
    const dotGit = join(root, '.git')
    if (!statSync(dotGit).isFile()) return undefined
    const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
    if (pointer === undefined) return undefined
    const marker = `${sep}.git${sep}worktrees${sep}`
    const at = resolve(root, pointer).lastIndexOf(marker)
    return at < 0 ? undefined : resolve(root, pointer).slice(0, at)
  } catch {
    return undefined
  }
}

export type Resolution =
  /** The registry has the folder's project. `copy`: the folder is another checkout of it, such as a worktree. */
  | { kind: 'found'; project: string; how: 'path' | 'checkout' | 'match' | 'name'; copy: boolean }
  /** Not in the registry; `name` is free and `root` may be registered under it. */
  | { kind: 'missing'; name: string; root: string }
  /**
   * Not in the registry, and it cannot be registered as it is; `reason` says why.
   * `nameTaken`: only the name is the problem, so another name may be registered for `root`.
   */
  | { kind: 'refused'; name: string; root: string; reason: string; nameTaken: boolean }

/**
 * Find the project a workspace folder belongs to.
 *
 * In order: a project whose folder holds the workspace (the deepest one wins);
 * the same for the repository a git worktree was made from; a project whose
 * `match` names one of the workspace's folders; a project with the folder's
 * name and no folder of its own. Never a project that lives in another folder
 * under the same name: that one is another project.
 */
export function resolveProject(registry: Registry, workspace: string, home = homedir()): Resolution {
  const here = real(workspace)
  const homeReal = real(home)
  const root = gitRoot(here) ?? here
  const roots = Object.entries(registry.projects)
    .map(([name, project]) => ({ name, root: expand(project.path, home) }))
    .filter(entry => entry.root !== '' && entry.root !== homeReal && dirname(entry.root) !== entry.root)
  const deepest = (path: string) => roots.filter(entry => within(path, entry.root)).sort((a, b) => b.root.length - a.root.length)[0]

  const direct = deepest(here)
  if (direct !== undefined) return { kind: 'found', project: direct.name, how: 'path', copy: isWorktreePath(here, direct.root) }
  const main = mainCheckout(root)
  const fromMain = main === undefined ? undefined : deepest(join(main, here.slice(root.length)))
  if (fromMain !== undefined) return { kind: 'found', project: fromMain.name, how: 'checkout', copy: true }

  const segments = new Set(here.toLowerCase().split(sep).filter(Boolean))
  for (const [name, project] of Object.entries(registry.projects)) {
    if ((project.match ?? []).some(word => segments.has(word.toLowerCase()))) return { kind: 'found', project: name, how: 'match', copy: false }
  }

  const name = dns(basename(root))
  const same = registry.projects[name]
  if (same !== undefined) {
    if (expand(same.path, home) === '') return { kind: 'found', project: name, how: 'name', copy: false }
    return { kind: 'refused', name, root, reason: `the registry's project "${name}" lives in ${expand(same.path, home)}, not here; pass another project name to register this folder under it`, nameTaken: true }
  }
  if (root === homeReal || dirname(root) === root) return { kind: 'refused', name, root, reason: `${root} is not a project folder`, nameTaken: false }
  const inside = roots.find(entry => within(entry.root, root))
  if (inside !== undefined) return { kind: 'refused', name, root, reason: `${root} holds the registry's project "${inside.name}" (${inside.root}); open the project's own folder`, nameTaken: false }
  return { kind: 'missing', name, root }
}

function isWorktreePath(path: string, root: string): boolean {
  const rest = path.slice(root.length)
  return /[/\\]\.claude[/\\]worktrees[/\\][^/\\]+|[/\\]worktrees?[/\\][^/\\]+/.test(rest)
}

/** The ports that are a project's own: its block and its services. */
export function portsOf(project: Project): { block?: [number, number]; services: number[] } {
  const services = Object.values(project.services ?? {}).map(Number).filter(Number.isInteger)
  const block = Array.isArray(project.block) && project.block.length === 2 ? [Number(project.block[0]), Number(project.block[1])] as [number, number] : undefined
  return block === undefined ? { services } : { block, services }
}

export function owns(project: Project, port: number): boolean {
  const { block, services } = portsOf(project)
  return services.includes(port) || (block !== undefined && port >= block[0] && port <= block[1])
}

/** The project that has `port` as a service, or whose block holds it. */
export function ownerOf(registry: Registry, port: number): string | undefined {
  const entries = Object.entries(registry.projects)
  return entries.find(([, project]) => (project.services !== undefined && Object.values(project.services).map(Number).includes(port)))?.[0]
    ?? entries.find(([, project]) => owns(project, port))?.[0]
}

/** "6100-6109", "4317", or "6100-6109 and 3001" for a project's ports. */
export function describePorts(project: Project): string {
  const { block, services } = portsOf(project)
  const outside = services.filter(port => block === undefined || port < block[0] || port > block[1])
  const parts = [...block === undefined ? [] : [`${block[0]}-${block[1]}`], ...outside.map(String)]
  return parts.length === 0 ? 'none yet' : parts.join(' and ')
}
