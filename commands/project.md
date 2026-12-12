---
description: Turn your Tell Once context on or off for this project, or choose every project vs only chosen ones
argument-hint: "[on|off|status|all|chosen]"
allowed-tools: Bash(tellonce projects:*)
---
The user ran /tellonce:project with: "$ARGUMENTS"

Work out the action: "on" or "off" switches this project (the current working folder); "all" means every project; "chosen" means only projects the user switches on; anything else (including nothing) means status. Run `tellonce projects <action>` (no folder argument: it uses the current folder), or plain `tellonce projects` for status. Use plain `tellonce`; only if that says "command not found", use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`.

Report the result in one or two lines. Then explain the effect in plain words: a change applies from the next session in this project (or after /clear). If the user switched this project off, also do not use the personal context from the Tell Once session note for the rest of this session.
