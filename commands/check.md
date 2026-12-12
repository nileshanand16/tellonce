---
description: Health check your context (too long, stale dates, conflicts, secrets)
allowed-tools: Bash(tellonce check:*), Bash(*/bin/tellonce check:*)
---
Run `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce" check` and summarise the findings in plain words, most important first. For each fixable item, propose the exact fix (an `tellonce replace` or `tellonce remove` command, or an edit to ~/.tellonce/context.md) and ask before applying any of them. Never print secret values.
