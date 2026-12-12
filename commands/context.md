---
description: Turn your Tell Once context off (or back on) for just this session
argument-hint: "[off|on|status]"
allowed-tools: Bash(tellonce session:*), Bash(tellonce show:*)
---
The user ran /tellonce:context with: "$ARGUMENTS"

Work out the action: "on" means on, "status" means status, anything else (including nothing) means off. Run `tellonce session <action> --session <id>` with this session's id from the Tell Once session note (use plain `tellonce`; only if that says "command not found", use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`). Never make up an id: if the note shows none, tell the user to start a new session with `TELLONCE=off claude` instead, and stop.

- **off**: from now on, ignore the user's personal context that Tell Once loaded at the start of this session. Do not use it, quote it or refer to it for the rest of this session. Confirm in one line.
- **on**: run `tellonce show --synced` and use its output as the user's personal context for the rest of this session. Confirm in one line.
- **status**: report it in one line.
