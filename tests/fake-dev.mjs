#!/usr/bin/env node
// A stand-in for `~/.dev/bin/dev` with the commands the plugin runs: port, url
// and add, over $DEV_HOME/registry.json. Each call is logged to $DEV_HOME/calls.log.
// FAKE_DEV_BUSY lists ports to treat as in use.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const home = process.env.DEV_HOME
const file = join(home, 'registry.json')
const args = process.argv.slice(2)
appendFileSync(join(home, 'calls.log'), `${JSON.stringify({ args, cwd: process.cwd() })}\n`)
const reg = JSON.parse(readFileSync(file, 'utf8'))
const busy = new Set((process.env.FAKE_DEV_BUSY ?? '').split(',').filter(Boolean).map(Number))
const fail = (text) => { process.stderr.write(`${text}\n`); process.exit(1) }
const dns = (label) => label.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x'
const primary = (p) => 'web' in (p.services ?? {}) ? 'web' : Object.keys(p.services ?? {})[0]
const nextInBlock = (name) => {
  const p = reg.projects[name]
  const used = new Set([...Object.values(p.services ?? {}), ...busy])
  for (let port = p.block[0]; port <= p.block[1]; port++) if (!used.has(port)) return port
  fail(`Block ${p.block[0]}-${p.block[1]} of ${name} is full`)
}
const urlFor = (name, svc) => {
  const p = reg.projects[name]
  svc = svc ?? primary(p)
  const host = (reg.role ?? 'hub') === 'hub' ? '' : `.${dns(reg.host)}`
  return `http://${svc && svc !== primary(p) ? `${dns(svc)}.` : ''}${dns(name)}${host}.localhost`
}

const [cmd, ...rest] = args
if (cmd === 'port') {
  const [name, svc] = rest
  const p = reg.projects[name]
  if (p === undefined) fail(`Unknown project ${name}. Register it: dev add ${name} --path <repo>`)
  if (rest.includes('--free')) console.log(nextInBlock(name))
  else {
    const s = svc ?? primary(p)
    if (!(s in (p.services ?? {}))) fail(`${name} has no service ${s} (has: ${Object.keys(p.services ?? {}).join(', ')}). Add one: dev add ${name} ${s}`)
    console.log(p.services[s])
  }
} else if (cmd === 'url') {
  if (reg.projects[rest[0]] === undefined) fail('usage: dev url <project> [service]')
  console.log(urlFor(rest[0], rest[1]))
} else if (cmd === 'add') {
  let path
  const at = rest.indexOf('--path')
  if (at >= 0) { path = rest[at + 1]; rest.splice(at, 2) }
  let [name, ...svcs] = rest
  let p = reg.projects[name]
  if (p === undefined) {
    const blocks = reg.blocks ?? { start: 6100, end: 6990, size: 10 }
    const taken = Object.values(reg.projects).filter(q => q.block).map(q => q.block[0])
    let start = blocks.start
    while (taken.includes(start)) start += blocks.size
    p = reg.projects[name] = { path: path ?? process.cwd(), block: [start, start + blocks.size - 1], services: {} }
    svcs = svcs.length > 0 ? svcs : ['web']
    console.log(`Registered ${name} with ports ${p.block[0]}-${p.block[1]}`)
  }
  for (const s of svcs) {
    if (s in p.services) continue
    p.services[s] = nextInBlock(name)
    console.log(`  ${s} ${p.services[s]}`)
  }
  writeFileSync(file, JSON.stringify(reg, null, 2))
} else {
  fail(`fake dev: no command ${cmd}`)
}
