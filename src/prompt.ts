/** What every conversation is told, where the machine has a port registry. */
export const INSTRUCTIONS = `# Dev server ports

This machine has a port registry (\`~/.dev/bin/dev\`). Each project has its own ports and a friendly URL. Before you start a dev server, preview, API, docs site or any other local server that keeps running, here or in a subagent:
- Get its port with the dev_port tool; it finds this workspace's project in the registry and adds it when it is missing. Never pick a port yourself: no framework default (3000, 5173, 8000, 8080, 8888), no random port, never another project's port. For a second copy (a worktree, a preview, a review) use dev_port with free: true.
- Bind to 127.0.0.1 on that port with a strict port (\`--strictPort\`, \`--port N\`), so the server fails instead of moving to another port, and put the port in the project's config (\`.claude/launch.json\`, the vite or next config, \`.env\`) so it is used again next time.
- Give the user the friendly URL from dev_port or dev_url, not localhost:PORT.
- If the project's port is busy, tell the user; do not take another project's port or stop its server.
Without the tools, the same comes from \`~/.dev/bin/dev port <project> [service]\`, \`~/.dev/bin/dev port <project> --free\` and \`~/.dev/bin/dev url <project> [service]\`.`
