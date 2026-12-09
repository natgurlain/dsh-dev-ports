# Changelog

## v0.1.0

First release.

- **Instructions** in every conversation's system prompt, where the machine has `~/.dev/bin/dev`: take ports from the registry, bind to 127.0.0.1 with a strict port, give the user the friendly URL.
- **`dev_port`** gives the workspace project's port and URL, a free port in its block for a second copy, or a named service. It finds the project from the workspace folder (and from the repository a git worktree was made from), and registers a missing one with `dev add` in conversations that may change files, never under another project's name or folder.
- **`dev_url`** gives the friendly URL, including the name the Mac uses for a project on another machine.
- **A note after shell commands** that start a server on a port that is not the project's, read from the command (`--port`, `PORT=`, …) and from the address the server prints. It never blocks anything.
