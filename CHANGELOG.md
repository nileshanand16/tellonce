# Changelog

## Unreleased

- 30-day trial for everyone, then a licence key: `tellonce license`, `tellonce activate <key>`, `tellonce deactivate`. After the trial only syncing pauses (including the Claude Code session hook); edits are still saved, nothing is deleted and `tellonce unsync` always works. Keys are checked with Lemon Squeezy once, then work offline with a weekly re-check and 30 days of offline grace
- Plans: the trial and a Terminal key cover terminal tools (Claude Code, Codex, Gemini CLI). Cursor and `export --short` need a Solo key. On the trial or Terminal, Cursor projects are skipped with one line each and `export --short` says Solo is needed; files already written stay and `unsync` still removes them. The plan comes from the Lemon Squeezy product the key was bought for
- Choose where Claude Code uses your context: every project (default), only chosen projects (`tellonce projects chosen` + `tellonce projects on`), or every project except some (`tellonce projects off`). Delivered per session by the Claude Code plugin; a subfolder rule beats its parent
- Turn the context off for one session (`/tellonce:context off`, `tellonce session off`, or `TELLONCE=off claude`)
- New slash commands `/tellonce:project` and `/tellonce:context`; `tellonce status` shows whether the context is on in the current folder
- Folder rules match whatever the letter case on macOS and Windows disks
- Switching to per-project mode stops with a clear message, and keeps the old mode, if the global Claude file cannot be cleaned
- A file Tell Once replaced on import is no longer read twice after `tellonce unsync` then `tellonce sync`, or after `tellonce projects chosen` then `tellonce projects all`: while it is untouched it is replaced again
- A damaged `license.json` is reported instead of being replaced by a new trial, so a key is never lost to it
- The Claude Code hook says why the context could not be loaded (for example a damaged config file) instead of staying silent
- Sync skips a file it cannot back up or write with a clear reason; an imported file that could not be written is still replaced on the next sync instead of ending up with the text twice
- `tellonce restore` only touches Tell Once's own files and backups, and undoing a file Tell Once created keeps text you added to it since
- More secrets caught: a password named a few words before its value, a quoted password with no separator, `Authorization: Token` headers, short quoted values under labels like `client_secret`
- `tellonce projects off` and `projects chosen` are refused when the Claude Code plugin is not installed, since Claude would otherwise lose the context everywhere
- `tellonce private on --hours` refuses negative, zero, missing or over a month values
- `~/.tellonce` is kept private (0700); a folder Tell Once may not write to is reported at once instead of as a busy lock after 15 seconds; an unexpected error no longer claims nothing was half-written
- The Cursor rule's temp file is kept out of git with the rule itself
- The full context copy for long contexts (`~/.tellonce/claude-context.md`) is deleted when it is no longer needed and by `tellonce unsync`
- Code reorganized for contributors: the CLI commands live in `src/commands/`, and there is a CONTRIBUTING guide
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
