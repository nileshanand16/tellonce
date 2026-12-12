---
description: Off-the-record mode for this session (nothing gets saved). Use "off" to stop, "all" for every session
argument-hint: "[on|off|status] [all]"
allowed-tools: Bash(tellonce private:*)
---
The user ran /tellonce:private with: "$ARGUMENTS"

Work out the action: "off" means off, "status" means status, anything else (including nothing) means on. If the word "all" appears, add `--all`. Otherwise add `--session <id>` using this session's id from the Tell Once session note. Never make up an id: if the note shows none, use `--all` instead and tell the user it covers every session until they turn it off.

Run `tellonce private <action> ...` (as plain `tellonce`; only if that says "command not found", use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`) and report the result in one line. While private mode is on, do not offer to save anything from this session.
