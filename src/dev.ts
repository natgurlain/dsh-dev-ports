/**
 * Running the `dev` command: the one way the plugin asks for a port or URL and
 * the only way it changes the registry.
 */

import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface DevOptions {
  /** The `dev` command. */
  command: string
  /** The registry's folder, passed on as `DEV_HOME` when it is not the default. */
  home: string
  timeoutMs: number
}

/** The registry's folder and command for a configuration ('' means the defaults). */
export function devOptions(config: { command?: string; home?: string; timeoutMs?: number }, env: NodeJS.ProcessEnv = process.env): DevOptions {
  const tilde = (path: string) => path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  const home = tilde(config.home || env['DEV_HOME'] || join(homedir(), '.dev'))
  return { home, command: tilde(config.command || join(home, 'bin', 'dev')), timeoutMs: config.timeoutMs ?? 20_000 }
}

export function registryFile(options: DevOptions): string {
  return join(options.home, 'registry.json')
}

/** Whether the command is there to run. */
export function available(options: DevOptions): boolean {
  try {
    accessSync(options.command, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export class DevError extends Error {}

/** Run `dev <args>` in `cwd` and return what it printed, trimmed. Fails with what it said on error. */
export function runDev(options: DevOptions, args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  const env = { ...process.env, DEV_HOME: options.home }
  return new Promise((resolve, reject) => {
    execFile(options.command, args, { cwd, env, timeout: options.timeoutMs, maxBuffer: 1 << 20, ...signal === undefined ? {} : { signal } }, (error, stdout, stderr) => {
      if (error === null) return resolve(String(stdout).trim())
      const said = `${String(stderr)}\n${String(stdout)}`.trim().split('\n').slice(-5).join('\n')
      reject(new DevError(said === '' ? `dev ${args.join(' ')} failed: ${error.message}` : said))
    })
  })
}
