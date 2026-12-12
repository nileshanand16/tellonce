---
description: Undo a recent Tell Once change (lists recent changes first)
allowed-tools: Bash(tellonce restore:*)
---
Run `tellonce restore` (as plain `tellonce`; only if that says "command not found", use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`) to list recent changes. Show the list, ask the user which one to undo (by its 6-character id), then run `tellonce restore <id>`. Never pick one yourself. If it says newer changes would also be undone, show that list and only add `--force` if the user agrees.
