# onecontext

**One context file you own, synced to every AI tool.**

You tell Claude Code how you write, then tell Codex, then Cursor, then paste it into ChatGPT. Then something changes and you fix it in four places. onecontext keeps it in one plain markdown file on your laptop and writes it into each tool's own format.

- **Local only.** No server, no account, no telemetry. Your file stays on your machine.
- **Asks before saving.** The Claude Code plugin notices new facts ("no dashes in my writing") and asks *Save to your context? Yes / No / Edit*. Nothing is written without a yes.
- **Health check.** It warns when the file gets too long for AI tools to follow, when dates have passed, when two rules contradict each other, and when a password, key, phone number or email is about to reach an AI.
- **Private mode.** Mark a session off the record and nothing from it gets saved.

## 30-second start

```sh
git clone https://github.com/<you>/onecontext && cd onecontext && npm link   # puts `onecontext` on your PATH (no dependencies)

onecontext init      # creates ~/.onecontext/context.md and imports ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md if found
onecontext edit      # tidy it up
onecontext check     # length, stale dates, conflicts, secrets
onecontext sync      # writes it into every tool
```

Change something once:

```sh
onecontext replace "4.7 years" "5 years"   # updates the file and syncs everywhere
onecontext add rules "No dashes in my writing"
```

## Where it syncs

| Tool | File | Scope |
| --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` | every session |
| Codex | `~/.codex/AGENTS.md` | every session |
| Gemini CLI | `~/.gemini/GEMINI.md` | every session |
| Cursor | `.cursor/rules/onecontext.mdc` | per project: `onecontext sync --project` (kept out of git via `.git/info/exclude`) |
| ChatGPT, Claude.ai | `onecontext export --short --copy` | paste into custom instructions (browser extension planned) |

Tools are switched on when their folder exists. Change with `onecontext targets enable codex`.

onecontext only owns the block between `<!-- onecontext:start -->` and `<!-- onecontext:end -->`. Anything else you wrote in those files stays. If a file was imported during `init`, its first sync replaces it (a backup goes to `~/.onecontext/backups/`) so the AI does not read everything twice.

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
/plugin marketplace add <you>/onecontext
/plugin install onecontext@onecontext
```

The plugin bundles the CLI, so `onecontext` is on Claude's PATH. It adds:

- a session-start note telling Claude your context is managed, whether private mode is on, and any health issues
- the **capture** skill: when you state a lasting fact, Claude asks *Save to your context?* (Yes / No / Edit) and saves only on yes
- `/onecontext:save <fact>`, `/onecontext:private on|off`, `/onecontext:check`, `/onecontext:sync`, `/onecontext:status`

## Commands

```
onecontext init [--import <file>...] [--no-discover]
onecontext import <file>... | -          # - reads stdin (paste ChatGPT custom instructions)
onecontext sync [--project [dir]] [--dry-run]
onecontext check
onecontext add <about|rules|projects|decisions> "<fact>" [--no-sync]
onecontext replace "<old>" "<new>"
onecontext remove "<text>"
onecontext show [--synced]
onecontext export --short [--max 1500] [--copy]
onecontext private on|off|status [--hours 12]
onecontext status | targets | edit | path
```

`ONECONTEXT_HOME` moves the data folder (default `~/.onecontext`).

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
