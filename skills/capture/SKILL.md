---
name: capture
description: Save a lasting fact, preference, rule, project detail or decision to the user's onecontext file, only after they say yes. Use when the user states something durable about themselves or how they work ("no dashes in my writing", "I now have 5 years of experience", "we decided to use Postgres"), or asks to remember / save something to their context.
---

# Save to context (ask first)

The user keeps one context file (`~/.onecontext/context.md`) that syncs to all their AI tools. Nothing is written without their explicit yes.

## When to offer
Offer only for facts that will still matter next week:
- About me: role, experience, location, background
- My rules: writing style, tone, tools, formats, things to always or never do
- Projects: what they are working on, stack, status
- Decisions: choices made and why

Do not offer for one-off task details, temporary state, or anything secret (passwords, keys, phone numbers, addresses). Offer at most once per fact, and do not interrupt a task mid-flow: finish the current step, then ask.

## Steps
1. Check private mode: run `onecontext private status` (if `onecontext` is not on PATH, use `"${CLAUDE_PLUGIN_ROOT}/bin/onecontext"`). If it is on, do not offer and do not save.
2. Write the fact as one short, standalone line in the user's own words. Pick the section: `about`, `rules`, `projects` or `decisions`.
3. Ask with the AskUserQuestion tool. Question: `Save to your context? "<fact>" → <Section>`. Options: **Yes**, **No**, **Edit** (the user can type a new wording via Other/Edit).
4. On **Yes**: run `onecontext add <section> "<fact>"`. It saves and syncs to every tool. If the fact replaces an older one (for example experience 4.7 → 5 years), use `onecontext replace "<old text>" "<new text>"` instead of adding a second line.
5. On **Edit**: use their wording, then save as in step 4.
6. On **No**: do nothing and do not ask about this fact again in this session.
7. Report in one line what was saved. If the command printed a conflict warning, show it and ask which line to keep.
