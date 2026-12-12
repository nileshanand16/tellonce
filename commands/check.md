---
description: Health check your context (too long, stale dates, conflicts, secrets)
allowed-tools: Bash(onecontext check:*), Bash(*/bin/onecontext check:*)
---
Run `"${CLAUDE_PLUGIN_ROOT}/bin/onecontext" check` and summarise the findings in plain words, most important first. For each fixable item, propose the exact fix (an `onecontext replace` or `onecontext remove` command, or an edit to ~/.onecontext/context.md) and ask before applying any of them. Never print secret values.
