/**
 * Ports a shell command starts a server on, as far as its text and output
 * show: a port option or `PORT=` on a server command, and the address a server
 * prints when it starts ("Local: http://localhost:5173/").
 *
 * This is a reading of text, not of the system. It errs on the side of saying
 * nothing: a command that only talks to a server (curl, kill, lsof) is ignored.
 */

/** Programs that talk to a server, look one up or stop one, rather than start it. */
const CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh', 'nc', 'ncat', 'telnet', 'ssh', 'scp', 'kill', 'pkill', 'killall', 'lsof', 'fuser', 'ss', 'netstat', 'open', 'xdg-open', 'git', 'echo', 'printf', 'grep', 'rg', 'cat', 'dev', 'ps', 'docker', 'ping', 'sleep'])

/** Programs and scripts that start a server, for the short `-p N` option. */
const SERVERS = /\b(vite|next|nuxt|nuxi|astro|remix|storybook|webpack-dev-server|serve|http-server|live-server|browser-sync|uvicorn|gunicorn|hypercorn|fastapi|flask|runserver|streamlit|gradio|jupyter|rails|hugo|jekyll|mkdocs|docusaurus|parcel|wrangler|vercel|netlify|caddy|php|preview|dev|start)\b/

/** Words a server's start-up line uses next to its address. */
const BANNER = /\b(local|network|listening|listen|running|serving|served|started|ready|available|server|open|on)\b/i
const ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|[\w-]+\.local)(?::(\d{2,5}))/gi
const PORT_PHRASE = /\b(?:listening|running|serving|started|server)\b[^\n]{0,40}?\bport\s+(\d{2,5})\b/gi

function valid(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65_535
}

/** The words of one simple command, after `VAR=value` assignments, `sudo`, `env`, `exec`, `nohup`, `npx`… */
function program(words: string[]): string | undefined {
  const skip = new Set(['sudo', 'env', 'exec', 'nohup', 'time', 'command', 'npx', 'bunx', 'pnpx'])
  for (const word of words) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || skip.has(word) || word.startsWith('-')) continue
    return word.split('/').pop()
  }
  return undefined
}

/** Ports the text of a command asks a server to listen on. */
export function portsInCommand(command: string): number[] {
  const found: number[] = []
  // One simple command at a time; good enough for the commands agents write.
  for (const segment of command.split(/\n|&&|\|\||;|\||&(?!\d)/)) {
    const words = segment.trim().split(/\s+/).filter(Boolean)
    const head = program(words)
    if (head === undefined || CLIENTS.has(head)) continue
    const text = ` ${words.join(' ')} `
    const add = (value: string | undefined) => { const port = Number(value); if (valid(port)) found.push(port) }
    for (const m of text.matchAll(/(?:^|\s)(?:[A-Z_]*PORT)=["']?(\d{2,5})\b/g)) add(m[1])
    for (const m of text.matchAll(/\s--(?:port|listen-port|http-port|server\.port)(?:=|\s+)["']?(\d{2,5})\b/g)) add(m[1])
    for (const m of text.matchAll(/\s--(?:bind|listen|host)(?:=|\s+)["']?[\w.[\]:-]*:(\d{2,5})\b/g)) add(m[1])
    for (const m of text.matchAll(/\s(?:-b)\s+["']?[\w.[\]-]+:(\d{2,5})\b/g)) add(m[1])
    if (SERVERS.test(text)) for (const m of text.matchAll(/\s-p\s*["']?(\d{2,5})\b/g)) add(m[1])
    for (const m of text.matchAll(/\bhttp\.server\s+(?:--?\w+(?:\s+\S+)?\s+)*(\d{2,5})\b/g)) add(m[1])
    for (const m of text.matchAll(/\brunserver\s+(?:[\w.[\]-]+:)?(\d{2,5})\b/g)) add(m[1])
  }
  return [...new Set(found)]
}

/** Ports a server announced in a command's output. */
export function portsInOutput(output: string): number[] {
  const found: number[] = []
  for (const line of output.split('\n').slice(0, 400)) {
    if (BANNER.test(line)) for (const m of line.matchAll(ADDRESS)) { const port = Number(m[1]); if (valid(port)) found.push(port) }
    for (const m of line.matchAll(PORT_PHRASE)) { const port = Number(m[1]); if (valid(port)) found.push(port) }
  }
  return [...new Set(found)]
}

/** Ports a shell command starts a server on, from its text and its output. */
export function serverPorts(command: string, output: string): number[] {
  const words = command.trim().split(/\s+/)
  const first = program(words)
  // The output of a client (curl localhost:5173) shows somebody else's server.
  const fromOutput = first !== undefined && CLIENTS.has(first) ? [] : portsInOutput(output)
  return [...new Set([...portsInCommand(command), ...fromOutput])]
}
