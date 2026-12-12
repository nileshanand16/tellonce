---
description: Health check your context (too long, stale dates, conflicts, duplicates, secrets)
allowed-tools: Bash(tellonce check:*)
---
Run `tellonce check` (if it is not on PATH, use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`). Summarise the findings in plain words, most important first. For each fixable item, propose the exact fix (a `tellonce replace` or `tellonce remove` command, or an edit to ~/.tellonce/context.md) and ask before applying any of them. Never print secret values.
