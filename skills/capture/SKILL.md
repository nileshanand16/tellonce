---
name: capture
description: Save a lasting fact, preference, rule, project detail or decision to the user's Tell Once context file, only after they say yes. Use when the user states something durable about themselves or how they work ("no dashes in my writing", "I now have 5 years of experience", "we decided to use Postgres"), or asks to remember / save something to their context.
---

# Save to context (ask first)

The user keeps one context file (`~/.tellonce/context.md`) that syncs to all their AI tools. Nothing is written without their explicit yes.

## When to offer
Offer only for facts that will still matter next week:
- About me: role, experience, location, background
- My rules: writing style, tone, tools, formats, things to always or never do
- Projects: what they are working on, stack, status
- Decisions: choices made and why

Do not offer for one-off task details, temporary state, or anything secret (passwords, keys, phone numbers, addresses, ID numbers). Offer at most once per fact. Do not interrupt a task: finish the current step, then ask.

## Steps
1. Always run the command as plain `tellonce` (the plugin puts it on PATH, and the user's permission rules match that name). Only if it fails with "command not found", use `"${CLAUDE_PLUGIN_ROOT}/bin/tellonce"`. Pass `--session <id>` with this session's id from the Tell Once session note on every add and replace. Never make up an id: if the note has none, leave `--session` out.
2. If the session note or the user said private mode is on, do not offer. (You do not need to check first: `tellonce add` itself refuses while private mode is on.)
3. Write the fact as one short, standalone line in the user's own words. Pick the section: `about`, `rules`, `projects` or `decisions`.
4. Ask with the AskUserQuestion tool. Question: `Save to your context? "<fact>" → <Section>`. Options: **Yes**, **No**, **Edit** (the user can type new wording).
5. On **Yes**: save it. Pass the fact through stdin with a quoted heredoc, so quotes, backticks and `$` in it are never run by the shell:
   ```
   tellonce add <section> --session <id> --stdin <<'TELLONCE_FACT'
   <fact>
   TELLONCE_FACT
   ```
   It saves and syncs to every tool. If the fact replaces an older one (for example experience 4.7 → 5 years), use `tellonce replace --session <id> -- '<old text>' '<new text>'` (single quotes; write a ' inside as '\'') instead of adding a second line; run it with `--dry-run` first if you are unsure what it will change.
6. On **Edit**: use their wording, then save as in step 5.
7. On **No**: do nothing, and do not ask about this fact again in this session.
8. Report in one line what was saved. If the command printed a conflict warning, show it and ask which line to keep. If it refused (private mode, looks like a secret), tell the user why and do not retry with --force unless they ask.
