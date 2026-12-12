---
description: Save a fact to your Tell Once context (asks you first)
argument-hint: "<fact to remember>"
---
The user wants to save this to their context: $ARGUMENTS

Follow the tellonce:capture skill: check private mode, choose the section, confirm the exact wording with the user (Yes / No / Edit), then save with `tellonce add ... --session <this session's id>`. If nothing was given after the command, ask what they want to save.
