#!/usr/bin/env node
// SessionStart hook: tells Claude that Tell Once is active, gives it this session's id
// (needed for per-session private mode), and flags health issues.
// It must never fail or block a session: it always exits 0, and an error becomes one line
// telling Claude (and so the user) that the context could not be loaded, and why.

// Claude Code keeps at most 10,000 characters of a hook's output in context; above that
// it shows only a short preview. Stay under it, and point to a file for the rest.
const HOOK_LIMIT = 9500;

/** The user's context, ready to add to the session, sized to fit the hook limit. */
function contextBlock(
	text,
	used,
	{ render, paths, writeText, tildify, removeFullContextCopy },
) {
	const body = render(text).text.trim();
	const head =
		"\n# The user's personal context (from Tell Once)\nUse it as background about the user, their rules, projects and decisions.\n";
	const room = HOOK_LIMIT - used - head.length - 400;
	if (body.length <= room) {
		removeFullContextCopy(); // a copy from a longer context would only go stale
		return [head, body];
	}
	let cut = body.slice(0, Math.max(0, room)).lastIndexOf("\n");
	if (cut < 0) cut = 0;
	const part = [head, body.slice(0, cut)];
	try {
		writeText(paths.claudeContext(), `${body}\n`, { secure: true });
	} catch {
		// no full copy: still hand over the part that fits, without a pointer to a missing file
		return part;
	}
	return [
		...part,
		`\n(The context continues. Before your first answer, read the full context with the Read tool: ${tildify(paths.claudeContext())})`,
	];
}

/** One line for Claude when the hook cannot do its job, with the reason and the next step. */
async function failureNotice(e) {
	let reason = Array.from(String(e?.message ?? e ?? "unknown error"))
		.filter((ch) => ch >= " " && ch !== "\u007f")
		.join("")
		.slice(0, 300)
		.replace(/[.\s]+$/, "");
	try {
		// an error message can quote a line of the context: never hand a secret to Claude
		const { redactLine } = await import("../src/secrets.js");
		reason = redactLine(reason).text;
	} catch {
		reason = "an internal error";
	}
	return `Tell Once could not load the user's context this session: ${reason}. Tell the user once, briefly, and suggest running \`tellonce sync\` in a terminal, which shows the same problem and how to fix it.`;
}

let result = "";
try {
	const { readStdin } = await import("../src/util.js");
	let input = {};
	try {
		if (!process.stdin.isTTY) {
			const raw = readStdin({ timeoutMs: 2000 });
			input = raw.trim() ? JSON.parse(raw) : {};
		}
	} catch {}
	const { SESSION_ID } = await import("../src/sessions.js");
	const session =
		typeof input.session_id === "string" && SESSION_ID.test(input.session_id)
			? input.session_id
			: null;
	const { paths, readText } = await import("../src/util.js");
	const { privateStatus } = await import("../src/privacy.js");
	const { needsSync } = await import("../src/sync.js");
	const { check } = await import("../src/check.js");
	const { loadConfig } = await import("../src/config.js");

	const text = readText(paths.context());
	const out = [];
	if (text == null) {
		out.push(
			"Tell Once plugin is installed but not set up. If the user asks about it, suggest running: tellonce init",
		);
	} else {
		out.push(
			"Tell Once is active: the user keeps one context file (~/.tellonce/context.md) that syncs to all their AI tools.",
		);
		out.push(
			`Run it as plain \`tellonce\` (the plugin puts it on PATH).${session ? ` This session's id: ${session}. Always pass --session ${session} to tellonce add, replace and private.` : ""}`,
		);
		const ps = privateStatus(session || undefined);
		if (ps.on) {
			out.push(
				`PRIVATE MODE IS ON (${ps.scope === "all" ? "everywhere" : "this session"}) until ${ps.until}. This session is off the record: do not offer to save anything.`,
			);
		} else {
			out.push(
				'When the user states a lasting fact or preference about themselves, how they work, a project, or a decision, use the tellonce:capture skill: ask "Save to your context?" (Yes / No / Edit) before saving. Never save without an explicit yes. Do not offer for one-off task details.',
			);
		}
		const config = loadConfig();
		const { findings } = check(text, {
			maxLines: config.maxLines,
			maxTokens: config.maxTokens,
			dateOrder: config.dateOrder,
		});
		const n = (t) => findings.filter((f) => f.type === t).length;
		const issues = [];
		if (n("secret")) issues.push(`${n("secret")} secret(s)`);
		if (n("stale")) issues.push(`${n("stale")} stale item(s)`);
		if (n("conflict")) issues.push(`${n("conflict")} possible conflict(s)`);
		if (n("length")) issues.push("file too long");
		if (issues.length)
			out.push(
				`Context health: ${issues.join(", ")}. Mention it once, briefly, only if relevant (\`tellonce check\` shows details).`,
			);
		if (needsSync(text))
			out.push(
				"The context file has changes that are not synced to the tools yet (`tellonce sync`).",
			);

		// After the trial (or with an inactive key) the context is not handed over here either.
		const { blockedMessage, currentLicense, licenseStatus } = await import(
			"../src/license.js"
		);
		const now = new Date();
		// a damaged licence file must not cost the user their context: say so and go on
		let licence = { canSync: true };
		try {
			licence = licenseStatus(currentLicense(now), now);
		} catch (e) {
			out.push(
				`Tell Once has a problem with its licence file. Tell the user once, briefly: ${e.message}`,
			);
		}
		if (!licence.canSync)
			out.push(
				`Tell Once syncing is paused. Tell the user once, briefly: ${blockedMessage(licence)}`,
			);

		// Per-project mode: the context is not in ~/.claude/CLAUDE.md, so hand it over
		// here, but only for projects (and sessions) where it is switched on.
		const { claudeViaPlugin, contextOnFor, ruleFor } = await import(
			"../src/config.js"
		);
		const claudeOn = config.targets.some(
			(t) => t.tool === "claude" && t.enabled,
		);
		if (licence.canSync && claudeOn && claudeViaPlugin(config)) {
			const { sessionOff } = await import("../src/sessions.js");
			const cwd =
				typeof input.cwd === "string" && input.cwd
					? input.cwd
					: process.env.CLAUDE_PROJECT_DIR || process.cwd();
			const envOff = /^(off|0|false|no)$/i.test(process.env.TELLONCE || "");
			if (envOff || sessionOff(session)) {
				out.push(
					`Tell Once context is OFF for this session (${envOff ? "started with TELLONCE=off" : "switched off with /tellonce:context off"}). Do not use the user's personal context unless they turn it back on with /tellonce:context on.`,
				);
			} else if (!contextOnFor(config, cwd)) {
				const { rule, folder } = ruleFor(config, cwd);
				out.push(
					`Tell Once context is off for this project (${rule === "off" ? `switched off for ${folder}` : "the user chose only some projects"}). If the user wants it here, they can run /tellonce:project on.`,
				);
			} else {
				const { render } = await import("../src/render.js");
				const { writeText, tildify } = await import("../src/util.js");
				const { removeFullContextCopy } = await import("../src/sync.js");
				out.push(
					...contextBlock(text, out.join("\n").length, {
						render,
						paths,
						writeText,
						tildify,
						removeFullContextCopy,
					}),
				);
			}
		}
	}
	result = `${out.join("\n")}\n`;
} catch (e) {
	// A broken hook must never break the session, but it must not fail silently either:
	// without this line Claude would just have no context and nobody would know why.
	result = `${await failureNotice(e)}\n`;
}
// Exit only after the output is flushed: writes to a pipe can finish later, and an
// immediate process.exit() cut long output short (seen on macOS with Node 18 and 20).
process.stdout.write(result, () => process.exit(0));
