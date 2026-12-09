// The built plugin in a real DSH. A local stand-in for the model reads the
// system prompt DSH sends it and asks for the tools; the test reads what DSH
// sends back as each tool's result.
//
// By default DSH gets a temporary home and the stand-in `dev` command from the
// tests with a temporary registry, so nothing on the machine changes.
//
//   DSH_SMOKE_CLI      lib/bin.js of an installed @deepseek-ai/dsh (run with this Node)
//   DSH_SMOKE_COMMAND  or a `dsh` command to run as it is; without either, DSH is installed
//   DSH_SMOKE_HOME     DSH_HOME to use instead of a temporary one
//   DSH_SMOKE_PORT     port for `dsh web` (default: any free one), bound to 127.0.0.1
//   DEV_PORTS_SMOKE_FOLDER  use the machine's real registry, read-only: a conversation in this
//                           folder, which must already be a registered project, asks for its port
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/u, '')
const DSH_VERSION = '0.2.3-alpha.4'
assert.ok(existsSync(join(root, 'lib/index.js')), 'run `pnpm run build` first')

await mkdir(join(homedir(), '.cache'), { recursive: true })
const directory = await realpath(await mkdtemp(join(homedir(), '.cache/dsh-dev-ports-smoke-')))
process.on('exit', () => rmSync(directory, { recursive: true, force: true }))
let dshArgv
if (process.env.DSH_SMOKE_COMMAND !== undefined) dshArgv = [process.env.DSH_SMOKE_COMMAND]
else {
  let cli = process.env.DSH_SMOKE_CLI
  if (cli === undefined) {
    const folder = join(directory, 'dsh')
    await mkdir(folder)
    await writeFile(join(folder, 'package.json'), '{"private":true}')
    execFileSync('npm', ['install', '--no-fund', '--no-audit', `@deepseek-ai/dsh@${DSH_VERSION}`], { cwd: folder, stdio: 'inherit' })
    cli = join(folder, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
  }
  console.log(`DSH ${JSON.parse(await readFile(join(dirname(cli), '../package.json'))).version}`)
  dshArgv = [process.execPath, cli]
}
const dsh = (args, options) => execFileSync(dshArgv[0], [...dshArgv.slice(1), ...args], options)
const env = { ...process.env, DSH_HOME: process.env.DSH_SMOKE_HOME ?? join(directory, 'home'), DSH_TELEMETRY_DISABLED: '1' }
const real = process.env.DEV_PORTS_SMOKE_FOLDER
const token = randomUUID()

async function waitFor(check, label, host) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (host !== undefined && host.child.exitCode !== null) throw new Error(`DSH ended while waiting for ${label}\n${host.log.slice(-5000)}`)
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`timed out waiting for ${label}\n${host?.log.slice(-5000) ?? ''}`)
}

// The model: plays the scripted tool calls, one per request, and keeps the system prompt and the results it was sent.
// A conversation whose first message names SUBAGENT_TASK is a subagent's and plays `child` instead.
const SUBAGENT_TASK = 'Subagent task: ask dev_port for the port.'
const textOf = message => typeof message?.content === 'string' ? message.content : (message?.content ?? []).map(part => part?.text ?? '').join('\n')
const fresh = steps => ({ steps, at: 0, results: [], tools: [], system: '' })
let turn = fresh([])
let child = fresh([{ name: 'dev_port', args: {} }])
const model = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
  let reply = 'Done.'
  if (body.tools?.length > 0) {
    const messages = body.messages ?? []
    const state = textOf(messages.find(message => message.role === 'user')).includes(SUBAGENT_TASK) ? child : turn
    state.tools = body.tools.map(tool => tool.function.name)
    state.system = messages.filter(message => message.role === 'system' || message.role === 'developer').map(textOf).join('\n')
    const asked = messages.findLastIndex(message => message.role === 'assistant')
    if (state.at > 0 && state.at <= state.steps.length) state.results.push(messages.slice(asked + 1).map(textOf).join('\n'))
    reply = state.steps[state.at] ?? reply
    state.at += 1
  }
  const base = { id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'scripted' }
  const delta = typeof reply === 'string'
    ? { role: 'assistant', content: reply }
    : { role: 'assistant', tool_calls: [{ index: 0, id: `call_${randomUUID()}`, type: 'function', function: { name: reply.name, arguments: JSON.stringify(reply.args) } }] }
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`)
  response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`)
  response.end('data: [DONE]\n\n')
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')

async function startDsh(devHome) {
  const patch = join(directory, 'host.patch.yml')
  await writeFile(patch, [
    ...devHome === undefined ? [] : ['- id: dev-ports', '  config:', `    home: ${JSON.stringify(devHome)}`],
    '- id: agent-default-model', '  config:', '    provider: scripted', '    model: scripted',
    '- id: llm-pi-ai', '  config:', '    providers:', '      scripted:', '        api: openai-completions',
    `        baseURL: http://127.0.0.1:${model.address().port}/v1`, '        headers:', '          Authorization: Bearer local',
    '        models:', '          - id: scripted', '        retryPolicy:', '          mode: normal', '          maxRetries: 0',
    '- insert:',
    '    - id: dev-ports-smoke-probe', `      name: ${JSON.stringify(pathToFileURL(join(root, 'scripts/fixtures/probe.mjs')).href)}`,
    '      config:', `        token: ${JSON.stringify(token)}`, '',
  ].join('\n'))
  const args = ['web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', process.env.DSH_SMOKE_PORT ?? '0']
  const child = spawn(dshArgv[0], [...dshArgv.slice(1), ...args], { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const host = { child, log: '' }
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { host.log += data })
  const probe = await waitFor(() => host.log.match(/Smoke probe: (http:\S+)/u)?.[1], 'DSH to start', host)
  await waitFor(() => /dsh web: http:/u.test(host.log), 'DSH to be ready', host)
  console.log(host.log.match(/dsh web: http:\S+/u)?.[0])
  const rpc = async (namespace, method, args) => {
    const response = await fetch(probe, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ namespace, method, args }) })
    const text = await response.text()
    assert.ok(response.ok, `${namespace}.${method}: ${text}\n${host.log.slice(-3000)}`)
    return JSON.parse(text)
  }
  return {
    ...host,
    /** One conversation in a folder: the system prompt, the tools offered and the result of each call. */
    async run(cwd, steps) {
      const created = await rpc('session', 'create', { request: { cwd } })
      const sessionId = typeof created === 'string' ? created : created.sessionId
      turn = fresh(steps)
      await rpc('session', 'prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text: 'Do the steps.' }] } })
      await waitFor(async () => turn.at > steps.length && !(await rpc('session', 'state', { request: { sessionId } })).running, 'the turn', host)
      return turn
    },
    async stop() {
      const exit = once(child, 'exit')
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 15_000)
      if (child.exitCode === null) await exit
      clearTimeout(timer)
    },
  }
}

let host
try {
  dsh(['plugin', '--profile', 'web', 'add', '-w', `@natgurlain/dsh-dev-ports@link:${root}`], { env, cwd: directory, stdio: 'pipe' })

  let devHome, folder
  if (real === undefined) {
    // A registry with one project, and the stand-in `dev` command.
    devHome = join(directory, 'dev')
    await mkdir(join(devHome, 'bin'), { recursive: true })
    copyFileSync(join(root, 'tests/fake-dev.mjs'), join(devHome, 'bin/dev'))
    chmodSync(join(devHome, 'bin/dev'), 0o755)
    await writeFile(join(devHome, 'registry.json'), JSON.stringify({ host: 'mac', role: 'hub', blocks: { start: 6100, end: 6990, size: 10 }, projects: { other: { path: join(directory, 'other'), services: { web: 5173 }, block: [6200, 6209] } } }))
    folder = join(directory, 'shop')
    await mkdir(join(folder, '.git'), { recursive: true })
  } else folder = await realpath(real)

  host = await startDsh(devHome)
  const { system, tools, results } = await host.run(folder, [
    { name: 'dev_port', args: {} },
    { name: 'dev_url', args: {} },
    { name: 'bash', args: { command: 'PORT=5173 true', description: 'Start the server' } },
  ])
  const [port, url, shell] = results
  console.log(`--- tools offered: ${tools.join(", ")}\n--- dev_port\n${port}\n--- dev_url\n${url}\n--- bash\n${shell}`)
  assert.match(system, /# Dev server ports\n/u, 'the instructions are in the system prompt')
  assert.ok(tools.includes('dev_port') && tools.includes('dev_url'), `the tools are offered: ${tools.join(', ')}`)
  assert.match(shell, /Note from the port registry: this command starts a server on port 5173/u)
  if (real === undefined) {
    assert.match(port, new RegExp(`^Registered: Project shop \\(${folder}\\)\\.\\nPort for shop \\(web\\): 6100\\. Give the user this URL: http://shop\\.localhost\\n`, 'u'))
    assert.match(url, /^URL for shop: http:\/\/shop\.localhost$/mu)
    assert.match(shell, /5173 \(the registry gives it to other\)/u)
    assert.equal(JSON.parse(await readFile(join(devHome, 'registry.json'), 'utf8')).projects.shop.services.web, 6100)
  } else {
    assert.match(port, /^Port for [\w-]+ \(\w+\): \d+\. Give the user this URL: http:\/\/\S+\.localhost$/mu)
    assert.doesNotMatch(port, /Registered/u)
  }

  // A subagent the conversation starts gets the instructions and the tools too.
  await host.run(folder, [{ name: 'subagent', args: { description: 'Get the port', prompt: SUBAGENT_TASK } }])
  await waitFor(() => child.results.length > 0, 'the subagent', host)
  console.log(`--- dev_port in a subagent\n${child.results[0]}`)
  assert.match(child.system, /# Dev server ports\n/u, 'the instructions are in the subagent\'s system prompt')
  assert.match(child.results[0], /^Port for [\w-]+ \(web\): \d+\. Give the user this URL: http:\/\/\S+\.localhost$/mu)
  console.log('Smoke passed.')
} finally {
  await host?.stop()
  model.closeAllConnections()
  model.close()
}
