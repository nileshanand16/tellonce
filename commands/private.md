---
description: Turn off-the-record mode on or off (nothing gets saved while on)
argument-hint: "on | off | status"
allowed-tools: Bash(onecontext private:*), Bash(*/bin/onecontext private:*)
---
Run `"${CLAUDE_PLUGIN_ROOT}/bin/onecontext" private ${ARGUMENTS:-on}` (default to `on` if no argument was given) and report the result in one line. While private mode is on, do not offer to save anything from this session to the user's context.
