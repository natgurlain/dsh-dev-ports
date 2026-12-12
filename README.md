<div align="center">

<img src="icon.svg" width="96" alt="">

# dsh-dev-ports

**Agents start dev servers on your ports, not on 5173.**<br>
Every conversation and subagent takes its port from the machine's port registry and gives you the friendly URL.

[![npm](https://img.shields.io/npm/v/%40natgurlain%2Fdsh-dev-ports?label=npm)](https://www.npmjs.com/package/@natgurlain/dsh-dev-ports)
[![CI](https://github.com/natgurlain/dsh-dev-ports/actions/workflows/ci.yml/badge.svg)](https://github.com/natgurlain/dsh-dev-ports/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![DSH](https://img.shields.io/badge/DSH-0.2.3--alpha.4-success)

[Quick start](#quick-start) · [What it does](#what-it-does) · [Finding the project](#finding-the-project) · [Safety](#safety) · [Configuration](#configuration) · [Limits](#limits)

</div>

---

```text
Port for shop (web): 6100. Give the user this URL: http://shop.localhost
Bind to 127.0.0.1 on 6100 with a strict port, so the server fails instead of moving to another one, and put the port in the project's config.
shop's ports: 6100-6109.
```

<sub>What the model reads after <code>dev_port</code>. Before, it would have started Vite on 5173, then 5174, then 5177.</sub>

## Why

Left alone, agents start servers on framework defaults or whatever port is free, so after a night of work there are servers on 5173, 5177, 5183, 5199 and 5310 and nobody knows which is which. A port registry fixes that: each project gets a block of ports and a name like `http://shop.localhost`. This plugin makes DSH's agents use it.

- **Told once, everywhere.** Every conversation, and every subagent it starts, gets short instructions in its system prompt.
- **One tool call.** `dev_port` finds the workspace's project and returns its port and URL. A new project is registered on the spot.
- **Caught when it slips.** When a shell command starts a server on a port that is not the project's, the result says so, so the agent fixes it in the next step.
- **Never in the way.** Nothing is blocked. Where the machine has no registry, the plugin does nothing.

## Quick start

You need the port registry: the `dev` command at `~/.dev/bin/dev` with its `~/.dev/registry.json`.

In the DeepSeek Harness app, open **Plugins → Add plugin**, enter `@natgurlain/dsh-dev-ports` and install. For `dsh web`:

```sh
dsh plugin --profile web add @natgurlain/dsh-dev-ports
```

Restart DSH. There is nothing else to do.

<details>
<summary><b>Install from a checkout</b></summary>

You need Node.js 24.9+ and pnpm.

```sh
git clone https://github.com/natgurlain/dsh-dev-ports.git && cd dsh-dev-ports
pnpm install && pnpm run build
dsh plugin --profile web add -w "@natgurlain/dsh-dev-ports@link:$PWD"
```

</details>

## What it does

**Instructions.** The system prompt says, in a few lines: get the port from `dev_port`, never a default or random port and never another project's; bind to 127.0.0.1 with a strict port; put the port in the project's config; give the user the friendly URL. They are added only when `~/.dev/bin/dev` exists on the machine DSH runs on.

**Two tools.**

| Tool | Arguments | Gives |
|---|---|---|
| `dev_port` | `project`, `service`, `free` (all optional) | the port and the URL; with `free: true` a free port in the project's block for a second copy (a worktree, preview or review) and the name that copy gets |
| `dev_url` | `project`, `service` (optional) | the friendly URL, to give the user instead of `localhost:PORT` |

Both run the `dev` command (`dev port`, `dev port --free`, `dev url`), so the answers are the registry's own. On another machine with its own registry, such as an SSH host where DSH runs with [dsh-remote](https://github.com/natgurlain/dsh-remote), the URL is the one the Mac opens, for example `http://shop.jupyter.localhost`.

**A note after shell commands.** After `bash` (and `pwsh`, `terminal_open`) the plugin reads the command and its output for a port a server starts on: `--port 5177`, `-p 3005` on a server command, `PORT=5199`, `http.server 8000`, `runserver 8001`, or the address a server prints when it starts (`Local: http://localhost:5174/`). If that port is not the project's, the result ends with:

```text
Note from the port registry: this command starts a server on port 5173 (the registry gives it to waveview), but this workspace's project shop has 6100-6109. Unless the user asked for that port, stop it and start the server again on the port dev_port gives (bind 127.0.0.1, strict port), then give the user the URL from dev_url. Never use another project's port.
```

A port is noted once per conversation. Commands that only talk to a server (`curl`, `kill`, `lsof`…) and failed commands are left alone.

## Finding the project

The workspace folder decides, in this order:

1. A project whose folder holds the workspace; the deepest one when folders are nested.
2. For a git worktree, the project of the repository it was made from. The answer then suggests `free: true`.
3. A project whose `match` words name one of the workspace's folders, as a whole folder name (`leitro` matches `…/leitro/…`, not `leitro-promo-video`).
4. A project with the repository's name that has no folder of its own.

Otherwise `dev_port` registers the repository with `dev add <name> --path <repository>`, which gives it a new block of its own. It never registers:

- under a name the registry already has for another folder (the agent may pass another `project` name; that one is registered),
- a second name for a folder that is already a project,
- the home folder, the root folder, or a folder that holds other projects (such as `~/repos`),
- in a conversation that is read-only, or with `register: false`. The answer then gives the `dev add` command for you to run.

`dev_url` never registers anything.

## Safety

- The plugin reads `~/.dev/registry.json` and runs the `dev` command; it opens no connections of its own. `dev add` asks the registry's dashboard to refresh its routes, as it does when you run it.
- The only change it makes is `dev add`, which takes a new, free block of ports or adds a service inside the project's own block. It never runs `dev set` or `dev rm` and never gives one project's port to another.
- Registrations run one at a time, so two subagents asking at once register the project once.
- The `dev` command runs as DSH itself does, outside the sandbox of the agent's shell commands, because it must write the registry in your home folder. It gets only the arguments above; project and service names are checked to be plain labels first.
- The note after a shell command reads text only. It never stops a command or a server.

## Configuration

Set these in `cordis.patch.yml` or in the profile's plugin settings.

| Key | Default | |
|---|---|---|
| `command` | `''` | the `dev` command; empty: `bin/dev` in the registry folder |
| `home` | `''` | the registry folder; empty: `$DEV_HOME`, else `~/.dev` |
| `instructions` | `true` | add the instructions to the system prompt |
| `instructionsOrder` | `8600` | where they go among the system prompt's sections |
| `register` | `true` | let `dev_port` register a missing project or service in conversations that may change files |
| `watchCommands` | `true` | add the note after shell commands |
| `timeoutMs` | `20000` | the longest one `dev` command may take |

## Limits

- The note reads the command's text and output; it does not look at which ports are really open. A server started by a script that hides its port, or in the background with its output in a file, is not noticed.
- Whether the command or its output names a port is a guess; it errs on the side of saying nothing.
- Subagents get the instructions, but a subagent whose preset leaves out these tools has to run `~/.dev/bin/dev` itself, as the instructions say.
- Calls that run on another machine through a DSH environment are left alone: the registry there is not this one.
- The registry and its `dev` command are your own setup; this plugin does not install them.

## Development

```sh
pnpm install
pnpm run typecheck
pnpm test            # vitest, with a stand-in `dev` command and registry
pnpm run build
pnpm run smoke       # the built plugin in a real DSH with a temporary home, a stand-in model and the stand-in `dev`
```

`DEV_PORTS_SMOKE_FOLDER=<a registered project folder> pnpm run smoke` asks the machine's real registry instead, read-only.

Releases: bump `package.json`, add a section to `CHANGELOG.md`, push a `vX.Y.Z` tag, and the release workflow tests, attests and publishes to npm through trusted publishing.

## More DSH plugins

| | Plugin | What it does |
|---|---|---|
| <img src="https://github.com/natgurlain/dsh-browser-agent/blob/main/packages/browser/bridge-browser/icon.svg?raw=true" width="36" alt=""> | [**dsh-browser-agent**](https://github.com/natgurlain/dsh-browser-agent) | An AI agent for your real browser that asks before it acts |
| <img src="https://github.com/natgurlain/dsh-dreaming/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-dreaming**](https://github.com/natgurlain/dsh-dreaming) | Turns past sessions into reviewed, versioned memory while you're idle |
| <img src="https://github.com/natgurlain/dsh-remote/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-remote**](https://github.com/natgurlain/dsh-remote) | Work on a remote machine over SSH; keys and models stay local |
| <img src="https://github.com/natgurlain/dsh-token-usage/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-token-usage**](https://github.com/natgurlain/dsh-token-usage) | Where your tokens go, by day, model, project and session |
| <img src="https://github.com/natgurlain/dsh-free-web-search/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-free-web-search**](https://github.com/natgurlain/dsh-free-web-search) | `web_search` without paying for a search API |
| <img src="https://github.com/natgurlain/dsh-self-context/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-self-context**](https://github.com/natgurlain/dsh-self-context) | The agent keeps a working graph and folds finished steps, so long tasks fit in context |
| <img src="https://github.com/natgurlain/dsh-prompt-improver/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-prompt-improver**](https://github.com/natgurlain/dsh-prompt-improver) | An Improve button for the composer that knows your project's files |
| <img src="https://github.com/natgurlain/dsh-code-checker/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-code-checker**](https://github.com/natgurlain/dsh-code-checker) | Shows the agent the type errors and missing imports an edit introduced, right after the edit |
| <img src="https://github.com/natgurlain/dsh-health-check/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-health-check**](https://github.com/natgurlain/dsh-health-check) | One page showing whether models, plugins, SSH hosts and the browser work |
| <img src="https://github.com/natgurlain/dsh-backup-model/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-backup-model**](https://github.com/natgurlain/dsh-backup-model) | When a model server can't be reached, requests go to a model you chose |
| <img src="https://github.com/natgurlain/dsh-approvals-relay/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-approvals-relay**](https://github.com/natgurlain/dsh-approvals-relay) | Approval cards that reach you, with Mac and phone notifications |
| <img src="https://github.com/natgurlain/dsh-queue-keeper/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-queue-keeper**](https://github.com/natgurlain/dsh-queue-keeper) | Queued messages survive restarts |

## License

[MIT](LICENSE) © 2026 Nat Gurlain
