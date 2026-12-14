# Security

Tell Once runs locally. Its only network request is the licence key check with the Lemon Squeezy License API, which sends the key, a label like "Tell Once CLI (darwin)" and an activation id. Never your context. It reads and writes only:

- `~/.tellonce/` (your context file, config, state, backups, lock, `license.json`), kept readable only by you on macOS and Linux
- the AI tool files you enable (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`)
- `.cursor/rules/tellonce.mdc` and `.git/info/exclude` in projects you sync with `--project`

`tellonce restore` only puts back those same files, from backups inside `~/.tellonce/backups/`.

Secret redaction is best-effort pattern matching. Do not rely on it as your only protection.

To report a security problem, please open a private security advisory on the GitHub repository rather than a public issue.
