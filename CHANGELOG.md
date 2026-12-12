# Changelog

## Unreleased

- License changed from MIT to FSL-1.1-MIT (Functional Source License). Each release becomes MIT two years after it comes out.

## 0.1.0

First release.

- One context file (`~/.tellonce/context.md`) with About me, My rules, Projects, Decisions
- `init` imports existing CLAUDE.md, AGENTS.md, GEMINI.md, or pasted text
- `sync` to Claude Code, Codex, Gemini CLI (global) and Cursor (per project); managed block only, user text kept; symlinks and CRLF respected; damaged files refused
- `check`: length (lines and tokens), stale dates and expiry tags, conflicts, duplicates, secrets and personal data
- Redaction of secrets and personal data on sync; private sections and blocks
- `add`, `replace`, `remove` with auto-sync; `restore` (undo) and `unsync` (full removal)
- Private mode per session or everywhere
- `export --short` for ChatGPT and Claude.ai custom instructions
- Claude Code plugin: session note, ask-before-save capture skill, slash commands
- Security hardening before release: PGP private keys redacted; indented and underlined "(private)" headings and private blocks after an unclosed code fence stay private; long lines scan fast and are redacted whole past 4,000 characters; more secrets caught (`pass:`, passphrases, hidden characters, fullwidth colons, a value on the next line, Basic auth); private mode also blocks `remove`, `import` and `init`; files over 1 MB are refused
- MIT license
