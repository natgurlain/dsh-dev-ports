/**
 * What the `dev_port` and `dev_url` tools do: find the workspace's project,
 * register it when it is missing and that is allowed, and ask the `dev`
 * command for the port or URL.
 */

import { homedir } from 'node:os'
import { basename, dirname } from 'node:path'
import { DevError, registryFile, runDev } from './dev.ts'
import type { DevOptions } from './dev.ts'
import { describePorts, dns, expand, readRegistry, resolveProject } from './registry.ts'
import type { Registry } from './registry.ts'

export interface Request {
  /** The project's name in the registry; found from the workspace when omitted. */
  project?: string
  /** A service of the project; its primary one when omitted. */
  service?: string
  /** A free port in the project's block, for another copy (worktree, preview). */
  free?: boolean
  /** The conversation's working folder. */
  workspace: string
  /** Whether a missing project or service may be added to the registry. */
  mayRegister: boolean
  /** Why it may not, for the answer. */
  whyNot?: string
  signal?: AbortSignal
}

export interface Answer {
  project: string
  service?: string
  port?: number
  url: string
  /** The project's own ports, e.g. "6100-6109". */
  ports: string
  /** What this call added to the registry. */
  registered: string[]
  notes: string[]
}

/** A name the `dev` command keeps as it is. */
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

export class LookupError extends Error {}

export class Ports {
  /** Registrations run one at a time, so two subagents cannot claim a block twice. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(readonly options: DevOptions, private readonly home?: string) {}

  registry(): Registry {
    const registry = readRegistry(registryFile(this.options))
    if (registry === undefined) throw new LookupError(`There is no port registry at ${registryFile(this.options)}.`)
    return registry
  }

  /** The port for a request, registering the project or service first when needed and allowed. */
  port(request: Request): Promise<Answer> {
    return this.answer(request, true)
  }

  /** The friendly URL; registers nothing. */
  url(request: Request): Promise<Answer> {
    return this.answer({ ...request, free: false }, false)
  }

  private async answer(request: Request, wantPort: boolean): Promise<Answer> {
    const registered: string[] = []
    const notes: string[] = []
    const run = (args: string[]) => runDev(this.options, args, request.workspace, request.signal).catch((error: unknown) => {
      throw error instanceof DevError ? new LookupError(error.message) : error
    })
    const register = (args: string[], what: string) => {
      if (!wantPort) throw new LookupError(`${what} is not in the port registry yet. dev_port registers it.`)
      if (!request.mayRegister) throw new LookupError(`${what} is not in the port registry, and this conversation may not add it${request.whyNot === undefined ? '' : ` (${request.whyNot})`}. Ask the user to run: ~/.dev/bin/dev ${args.join(' ')}`)
      return this.serial(async () => {
        // Another call may have added it while this one waited.
        const [, project, service] = args
        const entry = this.registry().projects[project!]
        if (entry !== undefined && (args.includes('--path') || entry.services?.[service!] !== undefined)) return
        await run(args)
        registered.push(what)
      })
    }

    const project = await this.projectFor(request, register, notes)
    const service = request.service?.trim() || undefined
    if (service !== undefined && !request.free) {
      if (!NAME.test(service)) throw new LookupError(`"${service}" is not a service name the registry can use: lowercase letters, digits and dashes.`)
      if (this.registry().projects[project]?.services?.[service] === undefined) await register(['add', project, service], `Service "${service}" of ${project}`)
    }

    const entry = this.registry().projects[project]
    if (entry === undefined) throw new LookupError(`${project} is not in the port registry.`)
    const ports = describePorts(entry)
    if (request.free) {
      const port = Number(await run(['port', project, '--free']))
      if (!Number.isInteger(port)) throw new LookupError(`dev port ${project} --free did not print a port.`)
      return { project, port, url: copyUrl(this.registry(), project, request.workspace, port, this.home), ports, registered, notes }
    }
    const tail = service === undefined ? [] : [service]
    const url = await run(['url', project, ...tail])
    if (!wantPort) return { project, ...service === undefined ? {} : { service }, url, ports, registered, notes }
    const port = Number(await run(['port', project, ...tail]))
    if (!Number.isInteger(port)) throw new LookupError(`dev port ${project} did not print a port.`)
    const named = service ?? Object.entries(entry.services ?? {}).find(([, value]) => Number(value) === port)?.[0]
    return { project, ...named === undefined ? {} : { service: named }, port, url, ports, registered, notes }
  }

  private async projectFor(request: Request, register: (args: string[], what: string) => Promise<void>, notes: string[]): Promise<string> {
    const resolution = resolveProject(this.registry(), request.workspace, this.home)
    const asked = request.project?.trim() || undefined
    if (asked === undefined) {
      if (resolution.kind === 'found') {
        if (resolution.copy) notes.push('This folder is another checkout of the project (a worktree or copy): use free: true for a server that runs next to the main one.')
        return resolution.project
      }
      if (resolution.kind === 'refused') throw new LookupError(`This workspace has no project in the port registry, and it cannot be registered as "${resolution.name}": ${resolution.reason}.`)
      await register(['add', resolution.name, '--path', resolution.root], `Project ${resolution.name} (${resolution.root})`)
      return resolution.name
    }

    if (this.registry().projects[asked] !== undefined) {
      if (resolution.kind === 'found' && resolution.project !== asked) notes.push(`This workspace belongs to the registry's project "${resolution.project}", not "${asked}".`)
      return asked
    }
    if (!NAME.test(asked) || dns(asked) !== asked) throw new LookupError(`"${asked}" is not a project name the registry can use: lowercase letters, digits and dashes, at most 40.`)
    if (resolution.kind === 'found') throw new LookupError(`This workspace is already the registry's project "${resolution.project}"; use that name.`)
    if (resolution.kind === 'refused' && !resolution.nameTaken) throw new LookupError(`This workspace cannot be registered: ${resolution.reason}.`)
    await register(['add', asked, '--path', resolution.root], `Project ${asked} (${resolution.root})`)
    return asked
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => {})
    return next
  }
}

/**
 * The name a second server of the project gets once it runs from `workspace`:
 * the `dev` command names it after the worktree or folder it runs in.
 */
export function copyUrl(registry: Registry, project: string, workspace: string, port: number, home = homedir()): string {
  const here = expand(workspace, home)
  const worktree = /[/\\]\.claude[/\\]worktrees[/\\]([^/\\]+)/.exec(here) ?? /[/\\]worktrees?[/\\]([^/\\]+)/.exec(here)
  const plain = here === expand(registry.projects[project]?.path, home) || here === expand(home, home) || dirname(here) === here
  const label = worktree?.[1] !== undefined ? dns(worktree[1]) : plain ? `p${port}` : dns(basename(here))
  const host = registry.role === 'node' && registry.host !== undefined ? `.${dns(registry.host)}` : ''
  return `http://${label}.${dns(project)}${host}.localhost`
}

/** The tool result as the model reads it. */
export function render(answer: Answer, free: boolean): string {
  const lines: string[] = []
  for (const what of answer.registered) lines.push(`Registered: ${what}.`)
  if (answer.port !== undefined) {
    lines.push(free
      ? `Free port for another copy of ${answer.project}: ${answer.port}. Once a server runs on it from this folder, the user opens it at ${answer.url}`
      : `Port for ${answer.project}${answer.service === undefined ? '' : ` (${answer.service})`}: ${answer.port}. Give the user this URL: ${answer.url}`)
    lines.push(`Bind to 127.0.0.1 on ${answer.port} with a strict port, so the server fails instead of moving to another one, and put the port in the project's config.`)
  } else {
    lines.push(`URL for ${answer.project}${answer.service === undefined ? '' : ` (${answer.service})`}: ${answer.url}`)
  }
  lines.push(`${answer.project}'s ports: ${answer.ports}.`)
  lines.push(...answer.notes)
  return lines.join('\n')
}
