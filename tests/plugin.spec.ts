import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { PostToolDecision, ToolDefinition } from '@deepseek-ai/dsh-tools'
import { describe, expect, it, onTestFinished } from 'vitest'
import { apply, INSTRUCTIONS } from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { Registry } from '../src/registry.ts'
import { Machine } from './support.ts'

type Listener = (exec: object, result: object, next: () => Promise<PostToolDecision>) => Promise<PostToolDecision>

const seraph = { path: '~/repos/seraph', services: { web: 3001, preview: 6100 }, block: [6100, 6109] as [number, number] }

/** The plugin in a stand-in for DSH, on a temporary machine with the stand-in `dev` command. */
function mount(options: { registry?: Partial<Registry>; workspace?: string; mode?: string; config?: Config; noCommand?: boolean; git?: string[] } = {}) {
  const machine = new Machine(options.registry ?? { projects: { seraph } })
  // `~` in the registry is the home folder, as for the dev command.
  const home = process.env['HOME']
  process.env['HOME'] = machine.home
  onTestFinished(() => { process.env['HOME'] = home })
  for (const repo of options.git ?? ['repos/seraph']) machine.folder(repo, { git: true })
  const workspace = machine.folder(options.workspace ?? 'repos/seraph')
  const tools = new Map<string, ToolDefinition>()
  const sections: { name: string; text: unknown }[] = []
  const listeners = new Map<string, Listener>()
  const services: Record<string, unknown> = {
    sandboxPolicy: { resolve: () => ({ mode: options.mode ?? 'workspace-write', workspaceRoot: workspace }) },
  }
  const ctx = {
    get: (name: string) => services[name],
    on: (name: string, listener: Listener) => { listeners.set(name, listener) },
    tools: { register: (tool: ToolDefinition) => { tools.set(tool.name, tool) } },
    systemPrompt: { section: (section: { name: string; text: unknown }) => { sections.push(section) } },
  }
  const command = options.noCommand === true ? join(machine.root, 'nothing', 'dev') : machine.command
  apply(ctx as unknown as Context, { home: machine.devHome, command, ...options.config })
  const exec = (extra: object = {}) => ({ name: 'x', arguments: {}, agent: { session: { header: { cwd: workspace } } }, signal: new AbortController().signal, ...extra })
  const call = async (tool: string, args: object = {}, extra: object = {}) => {
    const definition = tools.get(tool)!
    return await definition.execute(args, exec({ name: tool, arguments: args, ...extra }) as never) as { ok: boolean; text: string }
  }
  const shell = (command: string, output = '', extra: object = {}, result: object = {}) => listeners.get('tools/post-execute')!(
    exec({ name: 'bash', arguments: { command }, ...extra }),
    { isError: false, content: [{ type: 'text', text: output }], ...result },
    async () => ({ kind: 'accept' }),
  )
  return { machine, workspace, tools, sections, listeners, call, shell }
}

describe('where there is no registry', () => {
  it('adds nothing at all', () => {
    const { tools, sections, listeners } = mount({ noCommand: true })
    expect([tools.size, sections.length, listeners.size]).toEqual([0, 0, 0])
  })
})

describe('the instructions', () => {
  it('are added to the system prompt', () => {
    const { sections } = mount()
    expect(sections).toMatchObject([{ name: 'dev-ports:instructions', text: INSTRUCTIONS }])
    expect(INSTRUCTIONS).toContain('dev_port')
    expect(INSTRUCTIONS).toContain('127.0.0.1')
  })

  it('can be turned off', () => {
    expect(mount({ config: { instructions: false } }).sections).toEqual([])
  })
})

describe('dev_port', () => {
  it('gives the workspace project\'s port and URL', async () => {
    const { call, machine } = mount()
    const result = await call('dev_port')
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Port for seraph (web): 3001. Give the user this URL: http://seraph.localhost')
    expect(result.text).toContain('seraph\'s ports: 6100-6109 and 3001.')
    expect(machine.calls).toEqual([['url', 'seraph'], ['port', 'seraph']])
  })

  it('gives a named service, and adds it to the project when it is missing', async () => {
    const { call, machine } = mount()
    expect((await call('dev_port', { service: 'preview' })).text).toContain('Port for seraph (preview): 6100. Give the user this URL: http://preview.seraph.localhost')
    expect((await call('dev_port', { service: 'docs' })).text).toMatch(/^Registered: Service "docs" of seraph\.\nPort for seraph \(docs\): 6101\./)
    expect(machine.registry.projects['seraph']?.services?.['docs']).toBe(6101)
  })

  it('gives a free port in the block for a second copy', async () => {
    const { call, machine } = mount({ workspace: 'repos/seraph/.claude/worktrees/fix-nav' })
    const result = await call('dev_port', { free: true })
    expect(result.text).toContain('Free port for another copy of seraph: 6101. Once a server runs on it from this folder, the user opens it at http://fix-nav.seraph.localhost')
    expect(machine.calls).toEqual([['port', 'seraph', '--free']])
  })

  it('suggests a free port in a worktree', async () => {
    const { call } = mount({ workspace: 'repos/seraph/.claude/worktrees/fix-nav' })
    expect((await call('dev_port')).text).toContain('use free: true')
  })

  it('registers a workspace that is not in the registry, under its repository\'s name', async () => {
    const { call, machine } = mount({ git: ['repos/new-app'], workspace: 'repos/new-app/src' })
    const result = await call('dev_port')
    expect(result.text).toContain(`Registered: Project new-app (${join(machine.home, 'repos/new-app')}).`)
    expect(result.text).toContain('Port for new-app (web): 6110. Give the user this URL: http://new-app.localhost')
    expect(machine.calls[0]).toEqual(['add', 'new-app', '--path', join(machine.home, 'repos/new-app')])
    expect(machine.registry.projects['new-app']?.block).toEqual([6110, 6119])
  })

  it('registers once when two calls ask at the same time', async () => {
    const { call, machine } = mount({ git: ['repos/new-app'], workspace: 'repos/new-app' })
    const [a, b] = await Promise.all([call('dev_port'), call('dev_port')])
    expect([a.text.match(/Port for new-app \(web\): (\d+)/)?.[1], b.text.match(/Port for new-app \(web\): (\d+)/)?.[1]]).toEqual(['6110', '6110'])
    expect(machine.calls.filter(args => args[0] === 'add')).toHaveLength(1)
  })

  it.each([
    ['the conversation is read-only', { mode: 'read-only' }, 'it is read-only'],
    ['registering is turned off', { config: { register: false } }, 'register setting is off'],
  ])('registers nothing when %s, and says what the user can run', async (_name, options, why) => {
    const { call, machine } = mount({ git: ['repos/new-app'], workspace: 'repos/new-app', ...options })
    const result = await call('dev_port')
    expect(result.ok).toBe(false)
    expect(result.text).toContain(why)
    expect(result.text).toContain(`~/.dev/bin/dev add new-app --path ${join(machine.home, 'repos/new-app')}`)
    expect(machine.calls).toEqual([])
  })

  it('never takes the name of a project that lives elsewhere, but registers another name it is given', async () => {
    const { call, machine } = mount({ git: ['clones/seraph'], workspace: 'clones/seraph' })
    const refused = await call('dev_port')
    expect(refused.ok).toBe(false)
    expect(refused.text).toContain('lives in')
    expect(machine.calls).toEqual([])
    const named = await call('dev_port', { project: 'seraph-fork' })
    expect(named.text).toContain('Port for seraph-fork (web): 6110.')
    expect(machine.registry.projects['seraph']?.services).toEqual(seraph.services)
  })

  it('does not register a folder that is already a project under a second name', async () => {
    const { call, machine } = mount()
    expect((await call('dev_port', { project: 'other-name' })).text).toContain('already the registry\'s project "seraph"')
    expect(machine.calls).toEqual([])
  })

  it('refuses names the registry would change', async () => {
    const { call } = mount({ git: ['repos/new-app'], workspace: 'repos/new-app' })
    expect((await call('dev_port', { project: 'New App' })).ok).toBe(false)
    expect((await call('dev_port', { service: 'API docs' })).ok).toBe(false)
  })

  it('gives another project\'s port when asked by name, and says the workspace is not that project', async () => {
    const { call } = mount({ registry: { projects: { seraph, godsview: { path: '~/repos/godsview', services: { web: 4317 } } } } })
    const result = await call('dev_port', { project: 'godsview' })
    expect(result.text).toContain('Port for godsview (web): 4317.')
    expect(result.text).toContain('This workspace belongs to the registry\'s project "seraph", not "godsview".')
  })

  it('passes on what the dev command says when it fails', async () => {
    const { call } = mount({ registry: { projects: { seraph: { ...seraph, block: [6100, 6101], services: { web: 6100, b: 6101 } } } } })
    const result = await call('dev_port', { free: true })
    expect(result).toEqual({ ok: false, text: 'Block 6100-6101 of seraph is full' })
  })
})

describe('dev_url', () => {
  it('gives the friendly URL and registers nothing', async () => {
    const { call, machine } = mount()
    expect((await call('dev_url')).text).toContain('URL for seraph: http://seraph.localhost')
    const missing = mount({ git: ['repos/new-app'], workspace: 'repos/new-app' })
    expect((await missing.call('dev_url')).text).toContain('dev_port registers it')
    expect(missing.machine.calls).toEqual([])
    expect(machine.calls).toEqual([['url', 'seraph']])
  })

  it('gives the name the Mac uses for a project on another machine', async () => {
    const { call } = mount({ registry: { host: 'jupyter', role: 'node', projects: { seraph } } })
    expect((await call('dev_url')).text).toContain('http://seraph.jupyter.localhost')
  })
})

describe('after a shell command', () => {
  it('notes a server on a port that is not the project\'s', async () => {
    const { shell } = mount()
    const decision = await shell('npx vite --port 5173')
    expect(decision.content).toHaveLength(2)
    expect(decision.content?.[1]).toMatchObject({ type: 'text' })
    const text = (decision.content?.[1] as { text: string }).text
    expect(text).toContain('starts a server on port 5173, but this workspace\'s project seraph has 6100-6109 and 3001')
    expect(text).toContain('dev_port')
  })

  it('notes a port that vite moved to, from its output', async () => {
    const { shell } = mount()
    const decision = await shell('pnpm dev', 'Port 3001 is in use, trying another one...\n  ➜  Local:   http://localhost:3002/')
    expect((decision.content?.[1] as { text: string }).text).toContain('port 3002')
  })

  it('names the project a taken port belongs to', async () => {
    const { shell } = mount({ registry: { projects: { seraph, godsview: { path: '~/repos/godsview', services: { web: 4317 } } } } })
    expect(((await shell('PORT=4317 npm start')).content?.[1] as { text: string }).text).toContain('4317 (the registry gives it to godsview)')
  })

  it('says when the workspace has no project yet', async () => {
    const { shell } = mount({ git: ['repos/new-app'], workspace: 'repos/new-app' })
    expect(((await shell('python3 -m http.server 8000')).content?.[1] as { text: string }).text).toContain('this workspace has no project in the port registry yet')
  })

  it.each([
    ['the project\'s own port', 'npx vite --port 3001 --strictPort', {}],
    ['a port in its block', 'npx vite --port 6105 --strictPort', {}],
    ['a client', 'curl http://localhost:5173', {}],
    ['a failed command', 'npx vite --port 5173', { isError: true }],
  ])('says nothing for %s', async (_name, command, result) => {
    const { shell } = mount()
    expect(await shell(command, '', {}, result)).toEqual({ kind: 'accept' })
  })

  it('notes a port once per conversation', async () => {
    const { shell } = mount()
    const agent = { session: { header: {} } }
    expect((await shell('npx vite --port 5173', '', { agent })).content).toHaveLength(2)
    expect(await shell('npx vite --port 5173', '', { agent })).toEqual({ kind: 'accept' })
  })

  it('tells the model directly when a program ran the command', async () => {
    const { shell } = mount()
    const decision = await shell('npx vite --port 5173', '', { parent: {} })
    expect(decision).not.toHaveProperty('content')
    expect(decision.additionalContexts).toMatchObject([{ role: 'user', source: { kind: 'dev-ports' } }])
  })

  it('leaves commands on another machine alone, and can be turned off', async () => {
    expect(await mount().shell('npx vite --port 5173', '', { environment: { id: 'x' } })).toEqual({ kind: 'accept' })
    expect(mount({ config: { watchCommands: false } }).listeners.size).toBe(0)
  })
})
