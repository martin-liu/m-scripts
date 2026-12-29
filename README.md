## Setup [Mac only]
Clone this repo and run `bin/setup.sh` in terminal, then open Ghostty.

### Full setup
```sh
bin/setup.sh
```
Installs everything: shell tools, AI coding tools, Rust toolchain, Emacs, LaTeX, etc.

### Lite setup
```sh
bin/setup.sh --lite
```
Installs only shell essentials, theme/look-and-feel, and AI coding tools (OpenCode, Pi, and Claude Code). OpenCode uses its native V2 agents and plugins; Pi uses the upstream `@earendil-works/pi-coding-agent` CLI and the agents/plugins synced by this repo. Skips Emacs, LaTeX, Rust build, and heavy dependencies.

Both modes will:
* add `register.sh` to `~/.zshrc`
* sync config files (Ghostty, Zellij, Git, OpenCode, Pi, Claude Code settings)
* install and configure [zellij-attention](https://github.com/KiryuuLight/zellij-attention) for OpenCode — marks the correct zellij tab ⚡ and notifies when an agent needs input
* install and configure [Talon Voice](https://talonvoice.com) for hands-free Zellij navigation, AI pane switching, and local Whisper dictation — see `talon/README.md` for commands

### OpenCode

The V2 CLI is installed with:

```sh
pnpm add -g --allow-build=@opencode/cli @opencode/cli
```

Use `opencode` to start OpenCode. Configuration is managed at the standard `~/.config/opencode` paths, with native agents and the local zellij-attention plugin. The `upgrade` command updates the stable CLI and restarts its service.

### Pi (upstream)

The upstream Pi coding agent is installed with:

```sh
pnpm add -g --ignore-scripts @earendil-works/pi-coding-agent
```

Use `pi` to start it. This repo manages the upstream package
`@earendil-works/pi-coding-agent`; it does not use OMP or any `@mariozechner`
package. Configuration is symlinked into `~/.pi/agent`: `settings.json`,
`models.json`, `APPEND_SYSTEM.md` (the default agent’s orchestrator prompt), and the `agents/`
directory. Pi and OpenCode share the references and templates under `~/.pi/agent/agents/`.
Auth, project trust, sessions, and other runtime files stay local.
The model endpoint is defined in `models.json` with the conventional gateway
URL; the API key is read from the `LITELLM_PROXY_API_KEY` environment variable,
so no secrets are stored.

Pi packages are declared in `settings.json` and reconciled by Pi:

* `pi-subagents` — the orchestrator delegates bounded work to `worker` and decisions
  or independent assessments to `oracle`. Only exceptional strategy goes to `planner`.
* `@upstash/context7-pi` — Context7 documentation tools as a direct extension, so
  no MCP adapter is needed.
* `pi-web-access` — web search and page fetching.
* `@ff-labs/pi-fff` — replaces the built-in `find` and `grep` with the indexed,
  frecency-ranked FFF search tools (`pi-fff.json` selects `override` mode).

On macOS with Pi 1.10.0 or 1.11.0 and pi-subagents 0.91.0, run `node tests/installed-pi-boundary.mjs`
to check child prompts and launch restrictions offline. Add `--strict-retirement` to require
that the old role is no longer discoverable, not just blocked at launch.

To run several pieces of work at once, open one Pi in Pi Web or Zellij and use `/streams` →
**Make this session PM**. Then talk only to the PM, in plain language. When your message starts new
work, the PM asks to open a stream (`W1`, `W2`, … or a name you choose); after a minute without an
answer it opens anyway. Each stream has its own Pi session, which opens, closes 10 minutes after its work is
accepted, and reopens by itself; ask the PM to close finished sessions sooner.
Up to 10 run at once. You can open any of them to watch or talk to it directly;
in Zellij they share a background tab named `streams`. A pending scheduled task keeps a session open.

Each stream keeps its conclusion, evidence and next step in `.tmp/streams/`; `index.md` lists them all.
Git usually ignores `.tmp/`, so ask the PM to copy results you want to keep. Streams work in the
PM's folder unless one needs its own worktree or another repository.

Questions, suggestions and new requirements join the open project; they never replace it. Esc or Stop
pauses the project, and so does closing Pi or restarting Pi Web. Your next message resumes it, and
interrupted work is checked before anything runs again. To end a project early, use
`/streams` → **Close project**.

The PM wakes for results, blockers and decisions, not routine progress. If an unfinished project goes
quiet, it rechecks after 5, 10, 20, 30 and 60 minutes, then every 2 hours. If the model provider
is down longer than Pi retries, the PM and running streams try again on the same schedule.

Pi defaults to proceeding with non-destructive work in scope, including development clusters
and GPU training. A pilot size is not a cap. Explicit limits, access rules and production
protections still apply.

`/streams` and `node bin/pi-stream-status.mjs --json` show status and idle times without model tokens.
In another terminal, join by hand with `/streams join W3`. To carry unfinished work over from an
earlier Pi session, close it and give the PM its session ID; a new stream continues that
conversation. After an upgrade, `/reload` every Pi session or restart Pi Web. Old tracks are not
migrated.

Claude Code can be the PM instead (experimental, Node 26). In Zellij, run `claude --plugin-dir
shell/config/claude-plugins/stream-pm` in your project (use the full path) and start with
`/stream-pm:start <goal>`. It opens, reopens and closes Pi stream sessions the same way, but does
not ask first unless Claude Code asks to allow the tool. Outside Zellij, join sessions by hand. Esc
pauses until your next message; `/stream-pm:stop` pauses until `/stream-pm:resume`.

Type `/xdev <request>` in an idle Pi TUI to start or resume an objective. Pi keeps its contract
and tracker under `.tmp/xdev/` at the Git worktree root, or in the current directory outside Git.
Outside Git, xdev uses ordinary tracking without a sealed delivery receipt.

Pi uses native auto-compaction. In the live TUI, the session supervisor can continue
an eligible unfinished turn or verify a wait on a started subagent. An unverified
wait is not proof that the child stopped. Automatic continuation has no turn-count
cap by default; `PI_MAX_CONTINUATIONS=0` disables it. Neither a wake nor a status
grants authorization.

By default, a background Worker in the TUI gets a check-in every 30 minutes, not a deadline.
Foreground and headless Workers default to a 30-minute run deadline.
The deadline and checkpoint timers pause while the child is blocked on a supervisor reply.
For a known long check, the parent can set top-level `timeoutMs` and request a handoff before
expiry with `options.checkpointBeforeDeadlineMs`. In `pi -p`, the host's separate wait for
background work also defaults to 30 minutes. A longer child deadline does not extend that
wait; the plugin's global `timeoutMs` in `~/.pi/agent/extensions/subagent/config.json` does.

After a cold restart, reopen the intended session and give it a turn to resume from
the exact xdev plan. The plan preserves what to do; it does not launch Pi or replay
the last command. The parent reconciles outstanding runs before dispatching again.

Project trust defaults to `ask`, and analytics/install telemetry are disabled.
Pi tool allowlists and agent prompts are a policy layer, not an OS sandbox; they
do not prevent a shell command from acting outside its declared boundary. The
`upgrade` command updates Pi and reconciles these declared packages without loading
project-local package declarations. Both `opencode` and `pi` remain usable.

`pi-acp` is installed as an ACP adapter, bridging Pi to ACP clients such as Zed
via `pi --mode rpc`. It is installed alongside `claude-agent-acp`:

```sh
pnpm add -g @agentclientprotocol/claude-agent-acp pi-acp
```

Full mode additionally:
* install Rust toolchain and build the `m` CLI
* install and configure DoomEmacs

### Emacs
Need one time `M-x all-the-icons-install-fonts` to ensure icons show correctly.

---

## Standalone: opencode quick setup

A self-contained script for setting up and configuring OpenCode with shell essentials on a fresh Mac. No dependency on this repo — it can be run independently.

```sh
bash <(curl -fsSL https://raw.githubusercontent.com/martin-liu/m-scripts/master/bin/setup-opencode.sh)
```

Includes: Homebrew, shell tools (starship, bat, eza, zellij, atuin, etc.), Ghostty + Dracula theme, Fira Code font, the OpenCode V2 CLI, and the agent-browser skill. Writes standalone shell and tool configuration directly to the user's home directory; it does not install repository-managed OpenCode agents or plugins.

---

## Skills

AI agent skills that can be installed with the [skills CLI](https://github.com/vercel-labs/skills):

```sh
# Install all skills from this repo
npx -y skills add martin-liu/m-scripts -g

# Install all skills from this repo over SSH
npx -y skills add git@github.com:martin-liu/m-scripts.git -g

# Install only linkedin-sourcing
npx -y skills add martin-liu/m-scripts --skill linkedin-sourcing -g

# Install only linkedin-sourcing over SSH
npx -y skills add git@github.com:martin-liu/m-scripts.git --skill linkedin-sourcing -g
```

To update installed skills to the latest version:

```sh
# Update all installed skills
npx -y skills update

# Update only linkedin-sourcing
npx -y skills update linkedin-sourcing
```

### Available skills

| Skill | Description |
|-------|-------------|
| **xdev** | Full software-lifecycle route for complex multi-sprint work requiring durable coordination across phases, risk boundaries, or context limits. Use Direct or Reviewed for bounded work. |
| **linkedin-sourcing** | LinkedIn Recruiter (paid product) sourcing assistant. Automates candidate outreach with Excel-driven state, phased execution, and browser automation. Requires macOS + Google Chrome. |

---

## Tools
* [Raycast](https://www.raycast.com)
  + Add `./raycast` folder as raycast script folder
* [Homebrew](https://brew.sh/)
* zsh
* [DoomEmacs](https://github.com/doomemacs/doomemacs)
* [atuin](https://github.com/atuinsh/atuin), shell history search (replaces fzf Ctrl-R)
* [Ghostty](https://github.com/ghostty-org/ghostty) terminal emulator
* [Zellij](https://github.com/zellij-org/zellij), replacement of tmux/screen
* [zellij-attention](https://github.com/KiryuuLight/zellij-attention), marks the zellij tab needing input with ⚡ (for multi-agent workflows)
* [Talon Voice](https://talonvoice.com), hands-free voice control for Zellij navigation and AI pane switching — see `talon/README.md` for commands
* [Fira Code Font](https://github.com/tonsky/FiraCode)
* [OpenCode](https://opencode.ai), AI coding assistant (TUI)
* [Pi](https://pi.dev), upstream AI coding agent (CLI)
* [Claude Code](https://claude.ai/code), AI coding assistant (CLI)
* [Rust Alternatives](https://github.com/TaKO8Ki/awesome-alternatives-in-rust)

---

## zellij-attention

A Zellij plugin that flags the active tab with ⚡ when an AI agent (Claude Code or OpenCode) is waiting for your input. OpenCode's local plugin owns its notification and sound behavior, pairing it with the ⚡ flag. Its host-attention policy is managed in `~/.config/opencode/cli.json`.

### How it works

| Component | Purpose |
|-----------|---------|
| `plugins/zellij-attention/` (Rust/WASM) | Zellij plugin loaded via `load_plugins`. Handles tab renaming (add/remove ⚡) and auto-clears when you focus the tab. |
| `shell/config/claude-attention.sh` | Claude Code hook script. Fires on `Stop` and `Notification` events with a 3-second debounce. |
| `shell/config/opencode-zellij-attention/tui.js` | OpenCode local TUI plugin. Tracks root execution and attention events; successful completion has a 3-second delay, while permissions, forms, interruptions, and failures may notify immediately with an explicit OpenCode built-in sound request. |

### Features

- **Auto-clear on focus**: Switch to a triggered tab and the ⚡ disappears automatically
- **Switch-away clear**: Switch away from a triggered tab and the ⚡ also disappears
- **Subagent filtering**: OpenCode tracks the root session ID; subagent sessions are ignored
- **Debounce**: Claude and OpenCode successful completion notifications wait 3 seconds before notifying, absorbing rapid subagent churn; permission, form, interruption, and failure notifications may be immediate
- **Per-pane isolation**: Multiple OpenCode/Claude panes in different tabs don't interfere with each other

### Debug logging

Set the environment variable to see which events fire:

```bash
# Claude Code
CLAUDE_ATTENTION_DEBUG=1 claude
# Then check: cat /tmp/claude-attention-hooks.log

# OpenCode
OPENCODE_ATTENTION_DEBUG=1 opencode
# Then check: cat /tmp/opencode-attention-events.log
```
