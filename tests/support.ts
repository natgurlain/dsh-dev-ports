import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { Registry } from '../src/registry.ts'

/** A temporary machine: a home folder with a registry, the stand-in `dev` command and project folders. */
export class Machine {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'dev-ports-test-')))
  readonly home = join(this.root, 'home')
  readonly devHome = join(this.home, '.dev')
  readonly command = join(this.devHome, 'bin', 'dev')

  constructor(registry: Partial<Registry> & { blocks?: unknown }) {
    onTestFinished(() => rmSync(this.root, { recursive: true, force: true }))
    mkdirSync(join(this.devHome, 'bin'), { recursive: true })
    copyFileSync(new URL('./fake-dev.mjs', import.meta.url), this.command)
    chmodSync(this.command, 0o755)
    writeFileSync(this.registryFile, JSON.stringify({ host: 'mac', role: 'hub', blocks: { start: 6100, end: 6990, size: 10 }, projects: {}, ...registry }))
  }

  get registryFile(): string { return join(this.devHome, 'registry.json') }
  get registry(): Registry { return JSON.parse(readFileSync(this.registryFile, 'utf8')) as Registry }

  /** The `dev` commands run so far. */
  get calls(): string[][] {
    try {
      return readFileSync(join(this.devHome, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean).map(line => (JSON.parse(line) as { args: string[] }).args)
    } catch {
      return []
    }
  }

  /** A folder under the home folder; `git` makes it a repository, `worktreeOf` a worktree of one. */
  folder(path: string, options: { git?: boolean; worktreeOf?: string } = {}): string {
    const dir = join(this.home, path)
    mkdirSync(dir, { recursive: true })
    if (options.git === true) mkdirSync(join(dir, '.git'), { recursive: true })
    if (options.worktreeOf !== undefined) writeFileSync(join(dir, '.git'), `gitdir: ${join(this.home, options.worktreeOf, '.git', 'worktrees', 'x')}\n`)
    return dir
  }
}
