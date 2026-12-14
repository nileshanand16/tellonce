# Project Instructions: Tell Once (tellonce)

## What it is
A local-only CLI plus Claude Code plugin. The user keeps one context file (`~/.tellonce/context.md`),
and Tell Once syncs it into each AI tool's own file: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`,
`~/.gemini/GEMINI.md`, and per-project `.cursor/rules/tellonce.mdc`. No server, no account, no telemetry.

This repo is only the product (CLI and Claude Code plugin). The website lives in a separate repo,
`nileshanand16/tellonce-site`; never add site pages, styles or pricing copy here. Keep the two in step:
plan names (`PLAN_LABELS`: Terminal, Solo) and `TRIAL_DAYS` must match the site's `src/data/site.js`,
and `BUY_URL` must point at the site's live `#pricing` section.

## Tech Stack
- Plain JavaScript, ES modules (`"type": "module"`), Node >= 18. No TypeScript, no build step.
- Zero runtime dependencies. Only Node built-ins (`node:fs`, `node:path`, `node:crypto`, ...). Keep it that way.
- Tests: built-in `node:test` + `node:assert/strict`.
- CI: GitHub Actions, matrix of ubuntu/macos/windows x Node 18/20/22, plus a CLI smoke test.

## Build & Run
- Run: `node bin/tellonce <command>` (e.g. `node bin/tellonce help`)
- Test: `npm test`
- Type check: `npm run typecheck` (JSDoc types checked by tsc, no build output)
- Lint: `npm run lint`, format: `npm run format` (Biome `check`: format, lint, import order)
- All checks: `npm run check`

## Project Structure
- `bin/tellonce` - CommonJS launcher (see `bin/package.json`), checks Node version, imports `src/cli.js`
- `src/cli.js` - argument parsing and `main()` dispatch only
- `src/commands/` - one file per group of CLI commands, all registered in `src/commands/index.js`
  - `setup.js` init, import, sync, unsync · `edit.js` add, replace, remove, edit
  - `inspect.js` check, status, show, export · `claude.js` projects, session
  - `privacy.js` private, restore, targets · `help.js` help, version, path · `license.js` license, activate, deactivate
  - `shared.js` input reading, private mode guard, `doSync`/`saveAndSync` · `output.js` colors and printing
- `src/context.js` - parse/serialize the context markdown, sections, private headings
- `src/sync.js` - writes the marker block (`<!-- tellonce:start/end -->`) into tool files; `unsync`
- `src/render.js` - what tools see (redacts secrets, drops private sections); `--short` export
- `src/check.js` - health check: length, stale dates, conflicts, duplicates, secrets
- `src/secrets.js` - secret detection and masking
- `src/importer.js` - discovers and merges existing CLAUDE.md / AGENTS.md / GEMINI.md
- `src/privacy.js` - private (off the record) mode, per session or everywhere
- `src/sessions.js` - Claude Code sessions with the context switched off
- `src/restore.js` - undo by operation id from backups
- `src/license.js` - 30-day trial and licence key (Lemon Squeezy License API); `assertCanSync()` runs before every sync;
  plans (`STORE.products`): trial and Terminal = terminal tools, Solo adds Cursor and `export --short` (`allowsApps()`)
- `src/config.js` - tool targets (`TOOLS`, `PROJECT_TOOLS`), per-project rules, config load/save
- `src/util.js` - paths, atomic writes, backups, originals, lock, env overrides
- Plugin side: `.claude-plugin/`, `commands/*.md`, `skills/capture/`, `hooks/hooks.json` -> `scripts/session-start.js`

## Code Style
- File names: lowercase single words (`sync.js`). Functions camelCase, constants UPPER_SNAKE.
- Named exports only. Direct imports, no DI framework, no classes except `UserError`.
- Synchronous fs calls throughout; keep that consistent.
- Errors: throw `UserError` for anything the user caused (exit 1, message only). Anything else is
  "Unexpected error" (exit 70; stack shown with `TELLONCE_DEBUG=1`).
- Every command that writes state is registered with `mutating: true`, so `main()` runs it inside `withLock()`.
- Every command that may sync is registered with `syncs: true`, so `main()` re-checks a licence key first.
- Writes to tool files must go through `backup()` and `saveOriginal()` first, and `writeText()` (atomic).
- User-facing text: plain, short sentences, no dashes as punctuation.

## Testing
- `test/core.test.js` - pure module tests (fixed date `NOW`)
- `test/cli.test.js` - end-to-end CLI runs
- Never touch the real home folder in tests: set `TELLONCE_HOME` and `TELLONCE_USER_HOME` to temp dirs.
- Must stay green on Windows too (paths, CRLF, EPERM/EBUSY on locks).

## Conventions
- Commits: a short title (at most 72 characters, plain English, no Conventional Commits
  prefix, no full stop), a blank line, then a bullet list of what changed and why.
  One logical change per commit.
- Every change goes on its own branch and reaches `main` through a pull request with green CI.
- Never commit real context files: `context.md`, `*_CONTEXT.md`, `CLAUDE.md` and `.claude/` are gitignored.
