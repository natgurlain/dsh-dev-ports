import { describe, expect, it } from 'vitest'
import { portsInCommand, portsInOutput, serverPorts } from '../src/watch.ts'

describe('ports in a command', () => {
  it.each([
    ['npx vite --port 5177 --strictPort', [5177]],
    ['pnpm dev -- --port=5183', [5183]],
    ['PORT=5199 npm start', [5199]],
    ['cd web && VITE_PORT=5310 pnpm run dev &', [5310]],
    ['python3 -m http.server 8000', [8000]],
    ['python -m http.server --bind 127.0.0.1 8765', [8765]],
    ['python manage.py runserver 0.0.0.0:8001', [8001]],
    ['uvicorn app:app --host 127.0.0.1 --port 8010 --reload', [8010]],
    ['gunicorn -b 127.0.0.1:8020 app:app', [8020]],
    ['npx serve -p 4000 dist', [4000]],
    ['next dev -p 3005', [3005]],
    ['nohup npx vite preview --port 4173 > log 2>&1 &', [4173]],
  ])('%s', (command, ports) => {
    expect(portsInCommand(command)).toEqual(ports)
  })

  it.each([
    'curl -s http://localhost:5173/ --max-time 3',
    'lsof -i :5173',
    'kill $(lsof -t -i:5173)',
    'ssh -p 2222 jupyter',
    'mkdir -p 3000',
    'docker run -p 8080:80 nginx',
    'git log -p 1234',
    'ls -la',
  ])('nothing in %s', (command) => {
    expect(portsInCommand(command)).toEqual([])
  })
})

describe('ports a server announced', () => {
  it('reads the address a server prints when it starts', () => {
    expect(portsInOutput('  VITE v6.0.0  ready in 300 ms\n\n  ➜  Local:   http://localhost:5174/\n  ➜  Network: use --host to expose')).toEqual([5174])
    expect(portsInOutput('INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)')).toEqual([8000])
    expect(portsInOutput('Server listening on port 3000')).toEqual([3000])
    expect(portsInOutput('Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...')).toEqual([8000])
  })

  it('does not take every address in the output for a server', () => {
    expect(portsInOutput('see http://localhost:5173 for the docs')).toEqual([])
    expect(portsInOutput('error at line 3000')).toEqual([])
  })

  it('ignores what a client prints', () => {
    expect(serverPorts('curl -v http://localhost:5173', 'Connected to localhost port 5173 ... Server listening on port 5173')).toEqual([])
    expect(serverPorts('npm run dev', '  ➜  Local:   http://localhost:5173/')).toEqual([5173])
  })
})
