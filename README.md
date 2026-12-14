# Tell Once

[![test](https://github.com/nileshanand16/tellonce/actions/workflows/test.yml/badge.svg)](https://github.com/nileshanand16/tellonce/actions/workflows/test.yml)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/license-FSL--1.1--MIT-blue)](LICENSE)
![Node 18+](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

**Tell your AI once. Every tool remembers.**

You tell Claude Code how you write. Then Codex. Then Cursor. Then you paste it into ChatGPT. Then something changes and you fix it in four places.

Tell Once keeps it in **one plain markdown file on your laptop** and writes it into each tool's own format.

- **Local only.** No server, no account, no telemetry. Your file never leaves your machine through Tell Once. The only thing that goes online is a licence key check.
- **Asks before saving.** In Claude Code, when you mention something lasting ("answer with code first"), Claude asks *Save to your context? Yes / No / Edit*. Nothing is written without a yes.
- **Health check.** Warns when the file is too long for AI tools to follow, when dates have passed, when two rules contradict each other, and when a password, key, phone number or email is about to reach an AI.
- **Private mode.** Mark a session off the record and nothing from it is saved.
- **Undo everything.** Every change is backed up. `tellonce restore` undoes one; `tellonce unsync` takes Tell Once out completely and puts your original files back.

Free for 30 days in the terminal, no card needed. See [Trial and licence key](#trial-and-licence-key).

## Requirements

Node.js 18 or newer (`node --version`). macOS, Linux and Windows.

## Install

**Terminal (Claude Code, Codex, Gemini CLI):**

```sh
npm install -g tellonce
```

**Claude Code plugin** (adds ask-before-save, slash commands and per-project control; includes the CLI):

```
/plugin marketplace add nileshanand16/tellonce
/plugin install tellonce@tellonce
```

Or from source: `git clone https://github.com/nileshanand16/tellonce && cd tellonce && npm link` (no dependencies to install).

## 60-second start

```sh
tellonce init      # creates ~/.tellonce/context.md and imports ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, ~/.gemini/GEMINI.md if found
tellonce edit      # tidy it up
tellonce check     # length, stale dates, conflicts, duplicates, secrets
tellonce sync      # writes it into every tool
```

Change something once, and every tool has it:

```sh
tellonce replace "Node 18" "Node 20"
tellonce add rules "Answer with code first, then explain"
```

## Where it syncs

| Tool | File | Scope | Plan |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` (or `$CLAUDE_CONFIG_DIR`) | every session | Trial, Terminal, Solo |
| Codex | `~/.codex/AGENTS.md` (or `$CODEX_HOME`) | every session | Trial, Terminal, Solo |
| Gemini CLI | `~/.gemini/GEMINI.md` | every session | Trial, Terminal, Solo |
| Cursor | `.cursor/rules/tellonce.mdc` | per project: `tellonce sync --project` (kept out of git via `.git/info/exclude`) | Solo |
| ChatGPT, Claude.ai | `tellonce export --short --copy` | paste into custom instructions | Solo |

A tool is switched on when its folder exists. Change it with `tellonce targets enable codex`.

**What Tell Once changes in those files.** It only owns the block between `<!-- tellonce:start -->` and `<!-- tellonce:end -->`. Anything else you wrote stays. Symlinked files (dotfiles repos) are updated in place. If a file looks damaged (a start marker without an end), Tell Once refuses to touch it and tells you. A file that was imported during `init` is replaced on its first sync, so your AI does not read everything twice; the original is backed up and `tellonce unsync` puts it back.

## The file

```markdown
# About me
- Backend developer, works mostly in Go and Postgres

# My rules
- Answer with code first, then explain
- British spelling

# Projects
- Invoice service: Go API on Fly.io, runs on Node 18 tooling

# Decisions
- 2026-12-13: Postgres over Mongo for invoices, because reporting needs joins

# Health (private)
- Never synced.
```

- `# Anything (private)` or `## Anything (private)`: a section (at any heading level) that is never synced
- `<!-- private -->` ... `<!-- /private -->`: lines that are never synced
- `<!-- allow -->` at the end of a line: share it even if it looks like personal data
- `(until 31 Dec 2026)`: `check` flags the line after that date

Full example: [`examples/context.md`](examples/context.md).

## Claude Code plugin

```
/plugin marketplace add nileshanand16/tellonce
/plugin install tellonce@tellonce
```

The plugin includes the CLI, so you do not need the npm install for Claude Code. The npm package is the CLI only; the plugin always comes from this repository. It adds:

- a short note at the start of each session: your context is managed, this session's id, private mode, health issues
- the **capture** skill: Claude asks *Save to your context?* (Yes / No / Edit) and saves only on yes
- `/tellonce:save <fact>`, `/tellonce:private [on|off|status] [all]`, `/tellonce:project [on|off|all|chosen]`, `/tellonce:context [off|on]`, `/tellonce:check`, `/tellonce:sync`, `/tellonce:status`, `/tellonce:undo`

"Ask before saving" is an instruction to Claude, and Claude Code's permission prompt is what enforces it. Do not allowlist `Bash(tellonce:*)` or `Bash(tellonce add:*)`: then text Claude reads elsewhere (a web page, a file in a cloned repo) could save to your context without asking. Allowlisting read-only commands such as `Bash(tellonce check:*)` and `Bash(tellonce status:*)` is fine.

## Choose where Claude Code uses it

By default every Claude Code session gets your context. You can choose instead:

| You want | Run |
|---|---|
| Every project (default) | `tellonce projects all` |
| Only some projects | `tellonce projects chosen`, then `tellonce projects on` inside each project |
| Every project except some | `tellonce projects off` inside the project to skip |
| One session without it | `/tellonce:context off` in that session, or start it with `TELLONCE=off claude` |
| See what is on where | `tellonce projects` |

Inside Claude Code you can also type `/tellonce:project on` or `/tellonce:project off`. A rule for a subfolder beats the rule for its parent. Changes apply from the next session (or after `/clear`).

How it works: Claude Code reads `~/.claude/CLAUDE.md` in every project, so per-project choice needs the plugin. Without it, `tellonce projects off` and `tellonce projects chosen` stop with a message and change nothing. When you choose projects, Tell Once takes your context out of that file and the plugin hands it to Claude at the start of each session, only where it is on. Claude Code keeps up to 10,000 characters from a plugin at session start; a longer context is shortened there and Claude is told to read the full copy (`~/.tellonce/claude-context.md`). Codex and Gemini CLI have no per-project switch: turn them on or off with `tellonce targets`.

## Commands

```
tellonce init [--import <file>...] [--no-discover]
tellonce import <file>... | -               # - reads stdin (paste ChatGPT custom instructions)
tellonce sync [--project [dir]] [--dry-run]
tellonce add <about|rules|projects|decisions> "<fact>" [--stdin]
tellonce replace "<old>" "<new>" [--dry-run]
tellonce remove "<text>"
tellonce check [--json]
tellonce status [--json]
tellonce show [--synced]
tellonce export --short [--max 1500] [--copy]
tellonce projects [all | chosen | on [dir] | off [dir] | reset]
tellonce session on|off|status --session <id>
tellonce private on|off|status [--session <id>] [--all] [--hours 12]
tellonce restore [<id>] [--dry-run] [--force]
tellonce unsync [--dry-run]
tellonce targets [enable|disable <tool>]
tellonce license | activate <key> | deactivate
tellonce edit | path | version | help
```

`add`, `replace` and `remove` sync automatically (`--no-sync` to skip). `restore` refuses to undo an older change that newer changes depend on unless you add `--force`. `TELLONCE_HOME` moves the data folder (default `~/.tellonce`).

## Privacy: what to know

- Your context never goes online through Tell Once. The only network request is the licence key check (see [Trial and licence key](#trial-and-licence-key)), and it sends no part of your file. Your data lives in `~/.tellonce/` and in the tool files listed above.
- **Your AI tools do send what they read to their providers.** Whatever is synced into CLAUDE.md, AGENTS.md or GEMINI.md reaches Anthropic, OpenAI or Google when you use those tools. That is why private sections and redaction exist.
- **Redaction is pattern matching, not a guarantee.** It catches labelled secrets (`password: ...`, `token = ...`), common API key formats (OpenAI, Anthropic, GitHub, AWS, Stripe, Slack, Google and more), passwords in URLs, card numbers, phone numbers, emails, and Aadhaar/PAN/SSN numbers. It catches a few sentence shapes too ("the password for the vault is: ..."), but it does **not** understand most secrets written in a normal sentence, street addresses, or formats it has no pattern for. Keep real secrets in a password manager, not in your context.
- Backups of changed files are kept in `~/.tellonce/backups/` (the last 20 per file), and each tool file's pre-Tell-Once copy in `~/.tellonce/originals/`. They can contain anything the original files contained, so they are readable only by you (on macOS and Linux).

## Known limits

- Every synced line is loaded into every session of every tool. Keep the file short; `check` warns above 200 lines or about 4,000 tokens. Token counts are estimates.
- Stale-date and conflict detection are heuristics. They catch the common cases ("demo on 27 Nov", "never X" vs "use X"), not every one.
- Private mode for a single session needs the plugin (it knows the session id). From a terminal, `tellonce private on` covers everything.
- Claude Code on the web and other cloud sessions do not see your laptop's files.

## Troubleshooting

| You see | What to do |
| --- | --- |
| `... license.json is damaged` | Fix the file by hand, or delete it and run `tellonce activate YOUR-KEY` again. Your context and your tools are not touched. |
| `... is not valid JSON` | A Tell Once settings file in `~/.tellonce/` was edited by hand. Fix it or delete it; Tell Once starts it fresh. |
| `Choosing projects for Claude Code needs the Tell Once plugin` | Install the plugin (see [Install](#install)), then run the command again. Nothing was changed. |
| Claude says *Tell Once could not load the user's context* | Run `tellonce sync` in a terminal. It shows the same problem and how to fix it. |
| `... is read-only, so Tell Once left it alone` | Make the file writable, then run `tellonce sync`. The other tools were still updated. |
| `Another tellonce command is running` | Wait a moment and try again. A lock left by a crashed command is cleared on its own. |

Anything else: run `tellonce status`, and open an issue with what it prints (it never shows your secrets).

## Uninstall

```sh
tellonce unsync              # removes Tell Once from every tool and restores imported files
npm uninstall -g tellonce
rm -rf ~/.tellonce           # only if you also want your context file and backups gone
```

In Claude Code, also run `/plugin uninstall tellonce@tellonce` if you installed the plugin.

## Trial and licence key

Everyone gets 30 days free in the terminal: Claude Code, Codex and Gemini CLI. No card needed.

| Plan | Covers |
| --- | --- |
| 30-day trial | Terminal tools: Claude Code, Codex, Gemini CLI. 1 computer |
| Terminal | Terminal tools: Claude Code, Codex, Gemini CLI. 1 computer |
| Solo | Terminal tools, plus Cursor and the short version for ChatGPT and Claude.ai. Up to 3 computers |

Apps and editors need Solo. On the trial or Terminal, `tellonce sync` skips Cursor projects with one line saying so,
and `tellonce export --short` explains the same. Files Tell Once already wrote stay, and `tellonce unsync` still removes them.

- `tellonce license` shows the days left, or your plan and what it covers.
- After 30 days, syncing pauses until you add a key. Nothing is deleted: your file stays, your tools keep what they
  already have, and `tellonce unsync` always works.
- `tellonce activate YOUR-KEY` uses the key from the email you got after buying. It is checked once, then works
  offline, with a quiet re-check about once a week when you are online.
- `tellonce deactivate` frees this computer so the key can move to another one.

Only the key, a label like "Tell Once CLI (darwin)" and an activation id are sent to the licence server.
Never your context file. Prices and plans: [Tell Once pricing](https://nileshanand16.github.io/tellonce-site/#pricing).

## Development

```sh
npm install      # dev tools only (Biome, TypeScript); the CLI itself has no dependencies
npm run check    # typecheck, lint and all tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is laid out and the rules every change follows. Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## License

[Functional Source License 1.1, MIT Future License](LICENSE) (FSL-1.1-MIT) © 2026 Nilesh Anand.

In plain words: use it, change it and share it freely, for yourself or at work. What you cannot do is sell a competing product or service built from it. Each release becomes plain MIT two years after it comes out.
