/**
 * `@natgurlain/dsh-dev-ports`: agents take dev server ports from the machine's
 * port registry (the `~/.dev/bin/dev` command) and give the user its friendly
 * URLs.
 *
 * - Every conversation is told so in its system prompt.
 * - `dev_port` and `dev_url` ask the registry for this workspace's project.
 * - After a shell command that starts a server on a port that is not the
 *   project's, the result says so. Nothing is ever blocked.
 *
 * Where the machine has no `dev` command, the plugin does nothing.
 *
 * @module @natgurlain/dsh-dev-ports
 */

import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { available, devOptions, registryFile } from './dev.ts'
import { LookupError, Ports, render } from './lookup.ts'
import type { Request } from './lookup.ts'
import { INSTRUCTIONS } from './prompt.ts'
import { describePorts, ownerOf, owns, readRegistry, resolveProject } from './registry.ts'
import { serverPorts } from './watch.ts'

export { INSTRUCTIONS } from './prompt.ts'
export { resolveProject } from './registry.ts'
export { serverPorts } from './watch.ts'

export const name = 'dev-ports'
export const inject = ['tools', 'systemPrompt']

export interface Config {
  command?: string
  home?: string
  instructions?: boolean
  instructionsOrder?: number
  register?: boolean
  watchCommands?: boolean
  timeoutMs?: number
}

export const Config: z<Config> = z.object({
  command: z.string().default('').description('The `dev` command. Empty: `bin/dev` in the registry folder.'),
  home: z.string().default('').description('The registry folder. Empty: `$DEV_HOME`, else `~/.dev`.'),
  instructions: z.boolean().default(true).description('Tell every conversation to take ports from the registry.'),
  instructionsOrder: z.number().default(8600).description('Position of those instructions in the system prompt.'),
  register: z.boolean().default(true).description('Let `dev_port` add a workspace that is not in the registry yet, in conversations that may change files.'),
  watchCommands: z.boolean().default(true).description('Add a note to a shell command that starts a server on a port that is not the project\'s.'),
  timeoutMs: z.natural().min(1_000).max(120_000).default(20_000).description('The longest one `dev` command may take, in milliseconds.'),
})

/** Tools that run shell commands, whose `command` argument is read. */
const SHELLS = new Set(['bash', 'pwsh', 'terminal_open'])

export function apply(ctx: Context, config: Config): void {
  const settings = Config(config) as Required<Config>
  const options = devOptions(settings)
  // A machine without the registry gets nothing: no instructions, no tools.
  if (!available(options)) return
  const ports = new Ports(options)

  if (settings.instructions) {
    ctx.systemPrompt.section({ name: 'dev-ports:instructions', order: settings.instructionsOrder, text: INSTRUCTIONS, interpolate: false })
  }

  /** The conversation's folder and whether it may change things. */
  const placeOf = (exec: Readonly<ToolExecution>): { workspace: string; readOnly: boolean } => {
    const session = exec.agent?.session
    let workspace = session?.header.cwd ?? process.cwd()
    let readOnly = false
    try {
      const policy = ctx.get('sandboxPolicy')?.resolve(session === undefined ? {} : { session })
      if (policy !== undefined) {
        workspace = policy.workspaceRoot
        readOnly = policy.mode === 'read-only'
      }
    } catch { /* a conversation that is ending */ }
    try { workspace = realpathSync(workspace) } catch { /* kept as it is */ }
    return { workspace, readOnly }
  }

  const requestFor = (args: { project?: string | undefined; service?: string | undefined; free?: boolean | undefined }, exec: Readonly<ToolExecution> & { signal?: AbortSignal }): Request => {
    const { workspace, readOnly } = placeOf(exec)
    const whyNot = !settings.register ? 'the plugin\'s register setting is off' : readOnly ? 'it is read-only' : undefined
    return {
      workspace,
      mayRegister: whyNot === undefined,
      ...whyNot === undefined ? {} : { whyNot },
      ...args.project === undefined ? {} : { project: args.project },
      ...args.service === undefined ? {} : { service: args.service },
      ...args.free === undefined ? {} : { free: args.free },
      ...exec.signal === undefined ? {} : { signal: exec.signal },
    }
  }

  const answer = async (work: () => Promise<string>): Promise<{ ok: boolean; text: string }> => {
    try {
      return { ok: true, text: await work() }
    } catch (error) {
      if (error instanceof LookupError) return { ok: false, text: error.message }
      throw error
    }
  }

  const output = {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ok: { type: 'boolean', required: true },
        text: { type: 'string', required: true },
      },
    },
    render: (_args: unknown, value: { text: string }) => [{ type: 'text' as const, text: value.text }],
  } as const

  ctx.tools.register(defineTool({
    name: 'dev_port',
    description:
      'The port to start a local dev server, preview, API or docs site on, from this machine\'s port registry, with the friendly URL to give the user. '
      + 'Finds this workspace\'s project, and adds it to the registry when it is missing. Use it before starting any server; never pick a port yourself.',
    parameters: {
      project: { type: 'string', description: 'The project\'s name in the registry. Omit it: the workspace\'s project is found from its folder.' },
      service: { type: 'string', description: 'A named service of the project, such as "api" or "docs"; added to the project when it is missing. Omit for the main one.' },
      free: { type: 'boolean', description: 'A free port in the project\'s block, for a second copy (a worktree, preview or review) next to the main server.' },
    },
    output,
    timeoutMs: settings.timeoutMs * 3,
    async execute(args, exec) {
      return answer(async () => render(await ports.port(requestFor(args, exec)), args.free === true))
    },
    presentCall: args => ({ card: 'generic', title: args.free === true ? 'Free dev server port' : 'Dev server port', kind: 'other', rawInput: args }),
  }))

  ctx.tools.register(defineTool({
    name: 'dev_url',
    description: 'The friendly URL of this workspace\'s dev server (or another project\'s) from the port registry, to give the user instead of localhost:PORT.',
    parameters: {
      project: { type: 'string', description: 'The project\'s name in the registry. Omit it: the workspace\'s project is found from its folder.' },
      service: { type: 'string', description: 'A named service of the project. Omit for the main one.' },
    },
    output,
    timeoutMs: settings.timeoutMs * 2,
    async execute(args, exec) {
      return answer(async () => render(await ports.url(requestFor(args, exec)), false))
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: 'Dev server URL', kind: 'other', rawInput: args }),
  }))

  if (!settings.watchCommands) return

  /** Ports already noted, per conversation, so a note is not repeated. */
  const noted = new WeakMap<object, Set<number>>()

  const noteFor = (exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): string | undefined => {
    if (!SHELLS.has(exec.name) || exec.environment !== undefined || result.isError) return undefined
    const command = (exec.arguments as { command?: unknown } | null)?.command
    if (typeof command !== 'string') return undefined
    const output = result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
    const found = serverPorts(command, output)
    if (found.length === 0) return undefined
    const registry = readRegistry(registryFile(options))
    if (registry === undefined) return undefined
    const ignored = new Set((registry.ignore_ports ?? []).map(Number))
    const { workspace } = placeOf(exec)
    const resolution = resolveProject(registry, workspace)
    const project = resolution.kind === 'found' ? registry.projects[resolution.project] : undefined
    const seen = noted.get(exec.agent ?? ctx) ?? new Set<number>()
    noted.set(exec.agent ?? ctx, seen)
    const strays = found.filter(port => !ignored.has(port) && !seen.has(port) && (project === undefined || !owns(project, port)))
    if (strays.length === 0) return undefined
    for (const port of strays) seen.add(port)

    const list = strays.map(port => {
      const owner = ownerOf(registry, port)
      return owner === undefined ? String(port) : `${port} (the registry gives it to ${owner})`
    }).join(', ')
    const where = resolution.kind === 'found' && project !== undefined
      ? `this workspace's project ${resolution.project} has ${describePorts(project)}`
      : 'this workspace has no project in the port registry yet'
    return `Note from the port registry: this command starts a server on ${strays.length === 1 ? 'port' : 'ports'} ${list}, but ${where}. `
      + 'Unless the user asked for that port, stop it and start the server again on the port dev_port gives (bind 127.0.0.1, strict port), then give the user the URL from dev_url. Never use another project\'s port.'
  }

  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const decision = await next()
    if (decision.kind !== 'accept') return decision
    let text: string | undefined
    try { text = noteFor(exec, result) } catch { /* a note is never worth failing a command */ }
    if (text === undefined) return decision
    if (exec.parent === undefined && decision.value === undefined) {
      const { content, ...rest } = decision
      return { ...rest, content: [...content ?? result.content, { type: 'text', text }] }
    }
    // A program ran this command and gets only its value, so the model is told next to the program's result.
    const message = {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'dev-ports', form: 'notice', summary: 'A server started outside the project\'s ports' },
    } as unknown as NonNullable<PostToolDecision['additionalContexts']>[number]
    return { ...decision, additionalContexts: [...decision.additionalContexts ?? [], message] }
  })
}
