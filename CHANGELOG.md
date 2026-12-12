# Changelog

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
