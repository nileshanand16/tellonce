---
description: Undo a recent Tell Once change (lists recent changes first)
allowed-tools: Bash(tellonce restore:*)
---
Run `tellonce restore` (if it is not on PATH, use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`) to list recent changes. Show the list, ask the user which number to undo, then run `tellonce restore <number>`. Never pick one yourself.
