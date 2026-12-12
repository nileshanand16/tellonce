---
description: Sync your context to every AI tool (Claude Code, Codex, Gemini CLI, Cursor)
argument-hint: "[--project] [--dry-run]"
allowed-tools: Bash(tellonce sync:*)
---
Run `tellonce sync $ARGUMENTS` (as plain `tellonce`; only if that says "command not found", use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`) and report which tools were updated as a short list.
