# Security

Tell Once runs locally and makes no network requests. It reads and writes only:

- `~/.tellonce/` (your context file, config, state, backups, lock)
- the AI tool files you enable (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`)
- `.cursor/rules/tellonce.mdc` and `.git/info/exclude` in projects you sync with `--project`

Secret redaction is best-effort pattern matching. Do not rely on it as your only protection.

To report a security problem, please open a private security advisory on the GitHub repository rather than a public issue.
