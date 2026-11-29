# ARC — Terminal, Editor & Developer Workspace

<div align="center">
  <img src="apps/desktop/icons/icon.png" alt="ARC Logo" width="128" height="128" />
</div>

[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)](https://github.com/vedantnimbarte/Arc)

**ARC** is a desktop developer workspace built with Tauri (Rust) and React (TypeScript). It
unifies a real PTY-backed terminal, an embedded code editor, a git-aware file tree, source
control, SSH, and a REST API client into a single, cohesive interface.

It also speaks to [Wingman](https://github.com/vedantnimbarte/Wingman), a terminal coding
agent, over its HTTP/SSE API — giving ARC an agent panel, a pilot board, and a review queue
for agent-authored changes. That integration is entirely optional; ARC ships and runs without
it.

## Features

- **Real PTY Terminal** — xterm.js frontend backed by portable-pty, supporting bash, zsh,
  PowerShell, cmd, Nu, WSL, and custom shells. GPU (WebGL) rendering, a find bar
  (⌘F / Ctrl+Shift+F), named profiles (shell + args + cwd + env),
  clickable file paths, smart-paste warnings, long-command notifications, and
  per-tab command history (OSC 133). Inline images (sixel / iTerm protocol), highlight
  rules that colour matching output and can notify ("ERROR", "listening on :3000"), and
  broadcast input to type into every terminal in a workspace at once (⌥⌘I). Restored tabs
  reopen in the folder their shell was last in; keys typed while a shell is still starting
  are kept, not dropped. Opt in to background terminals (**Settings → Terminal**) and
  shells keep running after ARC closes — reopening reattaches each tab to its live shell,
  an agent mid-conversation included.
- **Scratch Buffers** — Open a throwaway file to jot in without naming or placing it
  (⇧⌘N, or pick a language from the palette). They're real files under the app data dir,
  so they save, highlight and restore like anything else.
- **Code Editor** — CodeMirror 6 with syntax highlighting, multi-cursor, optional Vim mode,
  optional LSP (diagnostics, hover, completion, go-to-definition, find references, rename,
  and format-on-save), real-time file watching, and a live Markdown preview (source,
  side-by-side or rendered; ⇧⌘D) that shows images from the open workspace.
- **File Tree & Search** — Browse, open, and manage files with git status decorations, plus
  BM25 full-text search backed by a tantivy index and a literal find-and-replace across
  the workspace (previewed per file before anything is written).
- **GitHub** — A tab for the half of GitHub you'd otherwise open a browser for. Browse
  your repositories, an org's, or search all of GitHub, and clone one straight into a
  workspace with live progress. Read and write issues — filter by state and label, follow
  the comment thread, comment, open, close, create. Review pull requests with their
  commits and per-file diffs, then merge (merge, squash, or rebase) or close. Watch
  Actions runs down to which step of which job went red, and re-run just the failed jobs.
  Read releases, and work the notification inbox — clicking a notification points the tab
  at that repository and section. Sign in once with a short code in your browser, or paste
  a token; either way it lands in your OS credential vault.
- **Git Integration** — Branch status, diffs, logs, blame, staging/commit, tags, remotes,
  stashes, worktrees, interactive rebase, cherry-pick, submodule status, and GitHub pull
  requests, all from the UI. Commits can be signed (`-S`) or signed-off (`-s`); a rejected
  push offers force-with-lease. Interactive rebase does reword and edit as well as
  squash/fixup/drop, and a stopped rebase gets a continue/abort bar in the panel. The
  reflog is browsable, so a bad reset or rebase is one click from being undone. Bisect
  runs from the panel too: name a good and a bad commit, then mark each one git checks
  out until it names the culprit. Merge
  conflicts open in a three-way view that resolves one hunk at a time — take ours,
  theirs, both, or hand-edit the result — then writes and stages the file.
- **SSH Client** — Pure-Rust SSH (russh) with saved hosts, key generation/import, and
  per-session logs. Sign in with a key file, a password (kept in your OS credential vault)
  or your running SSH agent, and import hosts from `~/.ssh/config`. Local (`-L`), remote (`-R`) and dynamic SOCKS5 (`-D`) port forwards
  can be saved per host to start on connect (and optionally with remote workspaces), or
  added, stopped and saved back to the host from a live session, with live status and
  connection counts; a host can connect through one jump host (ProxyJump), for SSH tabs
  and remote workspaces alike.
- **Remote Workspaces** — Mount a saved SSH host's filesystem as the workspace root over
  SFTP: browse the remote tree, open files, and save straight back. The file-tree
  connection is separate from any SSH terminal tab, so closing the shell doesn't take
  the tree down. The development tools run on the host itself, over SSH exec channels on
  that same connection (nothing to install beyond the tools): Source Control (status,
  diff, stage/unstage and hunk staging, commit, branches, log, blame and the diff gutter),
  content search (`rg`, falling back to `grep`), language servers (diagnostics, hover,
  completion, go-to-definition), the Test Explorer, the Problems checkers, and tasks,
  which run in an SSH tab from the workspace root. A tool the host doesn't have is named
  as missing rather than failing silently.
- **API Client** — A built-in Postman-style REST client (collections, environments, history, GraphQL, form-urlencoded and multipart bodies with file upload, cURL import/copy, OpenAPI 3.x JSON/YAML import with query and header parameters, and post-response rules that set environment variables from a JSON path, header or status).
- **Database Client** — Query PostgreSQL, MySQL, and SQLite from a tab: saved connections,
  a table list with a per-table schema view (columns, indexes, foreign keys), a SQL editor,
  and a results grid you can export to CSV or JSON — or export the full result, streamed to
  disk past the grid's 20,000-row cap. Per-connection query history, and an EXPLAIN plan tree
  (optionally ANALYZE on Postgres) with the expensive nodes highlighted. `DROP`, `TRUNCATE`,
  and `UPDATE`/`DELETE` without a `WHERE` ask before they run. Passwords go to your OS
  credential vault; only `user@host` is stored alongside the connection.
- **Problems Panel** — Runs the project's own checkers — `tsc`, `cargo check`, ESLint,
  Ruff, `go vet` — and turns what they print into rows that open the file at the offending
  line. Whichever apply are detected from the workspace root; run them all or one at a
  time. This is the whole-project answer LSP can't give, since LSP diagnostics only cover
  files you have open.
- **Test Explorer** — Discovers vitest, jest, pytest, `cargo test`, and `go test` suites
  and runs any framework, file, or single test from the sidebar. A failed row opens the
  runner's actual output.
- **Debugger** — A Debug Adapter Protocol client that drives adapters you already have
  installed: debugpy (`python -m debugpy.adapter`), `lldb-dap` / `lldb-vscode` for
  C, C++ and Rust, and Delve (`dlv dap`, over TCP) for Go. Reads `.vscode/launch.json`
  or offers quick configs (honouring `python` / `pythonPath`), with gutter breakpoints that
  follow your edits, conditions, hit counts and logpoints (right-click a breakpoint),
  stepping (F5 / F10 / F11), call stack, a lazily expanded variables tree, watch
  expressions, and a debug console.
- **Containers** — Lists Docker containers, running or not, grouped by compose project,
  with start / stop / restart / remove on each row. Logs and `compose up` open a terminal
  tab rather than a cramped pane. Says plainly whether Docker is missing or just not
  running.
- **Tabs & Workspaces** — Split panes, tab groups, and session state persisted to SQLite.
  Tabs and layout come back on relaunch; terminal contents deliberately do not.
- **Keymaps** — Every shortcut is rebindable, and one click swaps the whole set to a
  **VS Code** or **JetBrains** preset if that's what your hands already know.
- **Layouts** — Each workspace picks its own layout from the workspace menu: **Tabs** (one
  pane with a tab strip, the default), **Tiles** (every tab gets its own pane) or **Floating**
  (one window, with the rest listed beside it and previewed on hover).
- **Agent and Editor modes** — Agent mode gives the agent the whole window with its changes
  beside it to review; Editor mode is files, panes and the terminal.
- **Wingman Agents** *(optional)* — Connect a `wingman serve` daemon to get an agent panel
  with streamed turns (text, reasoning, tool calls, verification results, token cost), the
  pilot board of agent runs, and a review queue that opens each finished task's git worktree
  in ARC's own diff viewer.
- **Claude Code** *(optional)* — Drive your installed `claude` CLI from a sidebar panel:
  streamed replies, foldable reasoning, one row per tool call with its result, per-turn cost,
  and a list of every file the turn edited that opens straight into ARC's diff viewer.
  Nothing to connect and no key to store — it runs the CLI you already signed in to.
  Claude asks before it acts: each tool call it needs permission for pauses the turn on an
  approve/deny prompt showing the actual command or path. Permission mode and a per-turn
  spend cap live in **Settings → Claude Code**.
- **In-App Updates** — ARC checks for a new release on launch, offers it in a corner
  card, and installs it in place. Every download is minisign-verified against the key
  baked into the build before it runs. Turn the check off in **Settings → About**, which
  also exports and imports your settings as a file, and copies or saves a diagnostics report
  (version, platform, crash log, and recent frontend errors) for bug reports.
- **⌘K Command Bar** — Describe a command in plain English and get it typed onto the
  shell prompt for review; nothing runs until you press Enter. Needs an Anthropic API key
  (**Settings → Command bar AI**), stored in your OS credential vault.
- **ACP Agents** *(optional, beta)* — Agents that speak the Agent Client Protocol get the same
  sidebar chat as Claude Code: Gemini CLI, OpenCode, Qwen Code, Kimi Code, GitHub Copilot,
  Cursor Agent and Factory Droid each get a tab in the Agents panel when installed, with streamed
  replies, tool rows, approve/deny prompts and the edited-file review. ARC starts the agent in ACP
  mode and keeps it running for the length of the conversation; sign-in stays with the CLI.
  OpenAI Codex joins them when its ACP adapter is installed too
  (`npm i -g @agentclientprotocol/codex-acp`). Whatever settings an agent offers (model, mode,
  reasoning effort) appear as pickers by the composer; your choice sticks for that agent's next
  conversations. Expand a chat into a centered window, where agents that keep history list and
  reopen their earlier sessions. Tested with OpenCode and a protocol test agent; the others use
  the same protocol code but haven't been tried yet — issues welcome.
- **Agent Sessions** *(beta)* — One sidebar list of every agent wherever it runs (chat panels and windows,
  terminal CLIs, worktree races, Wingman runs), grouped *Waiting on you / Working / Done*, with
  stop, review, and follow-up right from the row. Chat agents notify when they finish or need a
  permission, and count toward the status bar's "N waiting".
- **Agents starting agents** *(beta)* — Chat agents get Arc's own MCP server (`arc`), so one agent can hand
  work to another: start a helper with a prompt, wait for its reply, send follow-ups, stop it.
  Helpers open as Arc windows behind your current tab, in their own git worktree by default. You
  approve the first helper in each conversation; helpers nest at most two deep, four run at
  once, and a Claude helper is never given a looser permission mode than its Claude parent.
  In any chat composer, `/handoff <task>` plans here and hands the implementation to another
  agent, `/advisor <question>` asks another agent for a second opinion without it editing files,
  and `/committee <question>` asks two different agents and compares their answers.
- **Scheduled prompts** *(beta)* — Run a prompt on a timer (every N minutes, daily, or weekdays at a time)
  with any chat agent, in a folder you pick and optionally its own git worktree per run. Runs
  open as agent windows behind your current tab and are listed in Sessions. Schedules run while
  ARC is open; one that came due while it was closed runs once when it opens.
- **AI CLI Launcher** — Optionally launch external coding CLIs in a terminal tab when they're
  installed on your PATH: Claude Code, OpenAI Codex, OpenCode, Kimi Code, Gemini CLI, Qwen Code,
  Cursor Agent, GitHub Copilot, Amp, Aider, Crush, Factory Droid, and Wingman. Whatever's present
  shows up in the tab-bar agent menu, the new-tab popover, the empty-workspace screen and the
  command palette; anything missing simply doesn't appear. For Claude Code specifically, the panel above
  is usually the better surface — the launcher is there when you want the real TUI.
- **Agent Review** — Launching any of those CLIs snapshots what was already dirty in the repo,
  so Source Control can narrow to just what the agent changed; staging, diffs and the commit box
  all follow the filter. It reads git rather than the agent's output, so it works identically for
  all thirteen.
- **Agent Runs** — Agents launched with “Give each its own checkout” race in sibling worktrees.
  **Agents: Compare runs** in the command palette lists every race with each run's status, files
  changed, +/− lines and commits ahead, diffs any two runs (or one against the base) side by side
  with uncommitted work included, and merges the winner into the base branch — committing its
  leftovers first, conflicts opening in the merge view — then offers to remove the other runs.
- **Send to Agent** — Hand a terminal selection (⌥⌘A), a problem, a failing test or a diff hunk to
  a running agent CLI: it lands on the agent's input line for you to finish and send, falling back
  to the Claude Code panel or the clipboard. The status bar counts agents waiting on you — turn
  ended, bell, or gone quiet — and ⌥⌘J jumps to the one that has waited longest. The usage popup
  totals spend across every configured agent. Optionally, tabs that were running Claude Code,
  Codex, OpenCode or Aider relaunch and resume their last conversation (**Settings → Terminal**).
- **Prompt queue** — Queue follow-up prompts on an agent tab (the list icon on its tab, or ⌥⌘U):
  each time the agent stops and waits, ARC sends the next one. Pause it any time; typing into the
  agent pauses it for you, so a queued prompt never answers an approval question.

## Quick Start

```bash
# Prerequisites: Node 20+, pnpm 9.x, Rust 1.80+

git clone https://github.com/vedantnimbarte/Arc.git
cd arc

pnpm install                 # Install JS dependencies
pnpm tauri:dev               # Boot the app (Vite + Rust shell)
```

### Frontend only (browser, no terminal)

```bash
pnpm dev                     # Open http://127.0.0.1:5173
```

PTY and filesystem features are stubbed in the browser-only build.

### GitHub sign-in (optional, for forks)

The GitHub tab signs in either by OAuth device flow — a short code you type into
github.com — or by pasting a personal access token. Device flow needs an OAuth App
client id compiled in; official builds carry one, so nothing is needed to use it.

A fork that wants sign-in to appear under its own name registers its own app at
**Settings → Developer settings → OAuth Apps → New OAuth App**, ticks **Enable Device
Flow** (easy to miss, and device login fails without it), and builds with:

```bash
ARC_GITHUB_CLIENT_ID=Ov23li… pnpm tauri:build
```

Don't generate a client secret — device flow doesn't use one, and a secret that
exists is a secret that can leak. The client id is public by design and lives in
`rust/git-host/src/lib.rs` as `BUNDLED_CLIENT_ID`; committing it is correct.

Leave it unset and the tab simply offers the token field instead. Nothing else in
the GitHub tab depends on it.

### Connecting Wingman (optional)

```bash
wingman serve                # defaults to 127.0.0.1:8787, no token on loopback
```

Then set that address in **Settings → Wingman**. The agent panel appears in the sidebar and
the pilot board opens from the command palette. A token is only needed when the daemon binds
a non-loopback address; ARC stores it in your OS credential vault, not in its database.

## Tech Stack

**Frontend:** React 18 + Vite + TypeScript · Zustand state · CodeMirror 6 · xterm.js ·
Tailwind CSS · Vitest.

**Desktop shell:** Tauri 2, IPC via typed `invoke`/`listen` wrappers in `lib/tauri.ts`.

**Backend (Rust 1.80+):**
- `arc-pty` — PTY spawn/resize/kill (portable-pty, tokio)
- `arc-filesystem` — file ops, watching, BM25 search/indexing (notify, tantivy)
- `arc-git` / `arc-git-host` — git introspection; GitHub repos, issues, PRs, Actions,
  releases and notifications
- `arc-session-manager` — SQLite persistence (sqlx): workspaces, tabs, command history
- `arc-ssh` — pure-Rust SSH client (russh) + SFTP remote workspaces (russh-sftp)
- `arc-lsp` — language-server client (stdio JSON-RPC)
- `arc-http-client` / `arc-project-config` — REST client engine + `.arc/config.toml` loader
- `arc-wingman` — client for a `wingman serve` daemon (board, pilot runs, streaming turns)
- `arc-db` — Postgres / MySQL / SQLite query executor for the database client

**Storage:** SQLite (bundled) at `<data_dir>/arc/arc.db`; tantivy index at `<data_dir>/arc/index/`.

**Credentials:** OS credential vault (Keychain / Credential Manager / secret-service) via the
`keyring` crate — used for SSH passphrases and passwords, and GitHub tokens.

### Workspace structure

```
apps/frontend/        React UI (Vite, TypeScript)
apps/desktop/         Tauri shell (Rust, IPC commands)
packages/             Shared TS packages (types, editor/terminal/ui tokens)
rust/                 Cargo workspace (pty, filesystem, git, ssh, lsp, ...)
```

### Cutting a release

```bash
git tag v0.2.0 && git push origin v0.2.0
```

That builds installers for all three platforms and attaches them to a GitHub Release,
which a final workflow step then forces back to **draft**. That step is not belt-and-
braces: `tauri-action`'s own `releaseDraft: true` does not hold across a build matrix,
and v0.4.0 and v0.5.0 both went live the moment their builds finished. With the step in
place, nothing reaches users until you publish the draft yourself — the updater manifest
lives at `releases/latest/download/latest.json`, and `/latest/` skips drafts.

One wrinkle when you do publish: `latest.json` bakes in the release notes at build time,
so editing the GitHub release body afterwards does **not** change what the in-app update
card shows. To correct notes on a release that already shipped, edit `latest.json` and
re-upload it with `gh release upload <tag> latest.json --clobber`.

Signing the update artifacts needs two repo secrets, generated once with
`pnpm --filter @arc/desktop exec tauri signer generate`:

| Secret | Value |
|--------|-------|
| `TAURI_SIGNING_PRIVATE_KEY` | Contents of the generated private key file |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password (empty string if you set none) |

The matching public key is committed in `apps/desktop/tauri.conf.json`. Lose the private
key and existing installs can never be updated again — back it up.

## Platform Support

| Platform | Notes |
|----------|-------|
| **macOS** | 12+ (x86_64 + Apple Silicon) |
| **Windows** | 10+ (WebView2 required) |
| **Linux** | gtk3 / WebKit2GTK required |

## Before submitting a PR

```bash
pnpm typecheck               # Type-check all TypeScript
cargo check --workspace      # Check all Rust crates
pnpm test                    # Run the Vitest suite
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

ARC is licensed under the [MIT License](LICENSE).
