# Tell Once

**Tell your AI once. Every tool remembers.**

You tell Claude Code how you write, then tell Codex, then Cursor, then paste it into ChatGPT. Then something changes and you fix it in four places. Tell Once keeps it in one plain markdown file on your laptop and writes it into each tool's own format.

- **Local only.** No server, no account, no telemetry. Your file stays on your machine.
- **Asks before saving.** The Claude Code plugin notices new facts ("no dashes in my writing") and asks *Save to your context? Yes / No / Edit*. Nothing is written without a yes.
- **Health check.** It warns when the file gets too long for AI tools to follow, when dates have passed, when two rules contradict each other, and when a password, key, phone number or email is about to reach an AI.
- **Private mode.** Mark a session off the record and nothing from it gets saved.

## 30-second start

```sh
git clone https://github.com/<you>/tellonce && cd tellonce && npm link   # puts `tellonce` on your PATH (no dependencies)

tellonce init      # creates ~/.tellonce/context.md and imports ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md if found
tellonce edit      # tidy it up
tellonce check     # length, stale dates, conflicts, secrets
tellonce sync      # writes it into every tool
```

Change something once:

```sh
tellonce replace "4.7 years" "5 years"   # updates the file and syncs everywhere
tellonce add rules "No dashes in my writing"
```

## Where it syncs

| Tool | File | Scope |
| --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` | every session |
| Codex | `~/.codex/AGENTS.md` | every session |
| Gemini CLI | `~/.gemini/GEMINI.md` | every session |
| Cursor | `.cursor/rules/tellonce.mdc` | per project: `tellonce sync --project` (kept out of git via `.git/info/exclude`) |
| ChatGPT, Claude.ai | `tellonce export --short --copy` | paste into custom instructions (browser extension planned) |

Tools are switched on when their folder exists. Change with `tellonce targets enable codex`.

tellonce only owns the block between `<!-- tellonce:start -->` and `<!-- tellonce:end -->`. Anything else you wrote in those files stays. If a file was imported during `init`, its first sync replaces it (a backup goes to `~/.tellonce/backups/`) so the AI does not read everything twice.

## The file

```markdown
# About me
- Product designer, 5 years, B2B SaaS

# My rules
- No dashes in my writing
- British spelling

# Projects
- Portfolio site: Next.js, deployed on Vercel

# Decisions
- 2026-12-13: Postgres over Mongo for the billing service
```

Keeping things out of your AI tools:

- `<!-- private --> ... <!-- /private -->` around anything that must never be synced
- a section titled `# Job search (private)` is never synced
- secrets, phone numbers and emails are redacted on sync; add `<!-- allow -->` to a line you do want shared
- `(until 2026-12-31)` on a line makes `check` flag it after that date

See [`examples/context.md`](examples/context.md).

## Claude Code plugin

```
/plugin marketplace add <you>/tellonce
/plugin install tellonce@tellonce
```

The plugin bundles the CLI, so `tellonce` is on Claude's PATH. It adds:

- a session-start note telling Claude your context is managed, whether private mode is on, and any health issues
- the **capture** skill: when you state a lasting fact, Claude asks *Save to your context?* (Yes / No / Edit) and saves only on yes
- `/tellonce:save <fact>`, `/tellonce:private on|off`, `/tellonce:check`, `/tellonce:sync`, `/tellonce:status`

## Commands

```
tellonce init [--import <file>...] [--no-discover]
tellonce import <file>... | -          # - reads stdin (paste ChatGPT custom instructions)
tellonce sync [--project [dir]] [--dry-run]
tellonce check
tellonce add <about|rules|projects|decisions> "<fact>" [--no-sync]
tellonce replace "<old>" "<new>"
tellonce remove "<text>"
tellonce show [--synced]
tellonce export --short [--max 1500] [--copy]
tellonce private on|off|status [--hours 12]
tellonce status | targets | edit | path
```

`TELLONCE_HOME` moves the data folder (default `~/.tellonce`).

## Roadmap

- [x] CLI: init/import, sync, check, add/replace/remove, private mode, short export
- [x] Claude Code plugin with ask-before-save
- [ ] Website: landing page, demo, docs, simple editor for non-terminal users
- [ ] Chrome extension: one-click context in ChatGPT, Claude.ai, Gemini
- [ ] Paid later: sync across devices, shared team context

## Development

```sh
npm test   # node:test, no dependencies
```

All rights reserved. See LICENSE.
