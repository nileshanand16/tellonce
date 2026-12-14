// Privacy, undo and tool choice: private, restore, targets.
import { loadConfig, saveConfig, targetPath } from "../config.js";
import {
	DEFAULT_PRIVATE_HOURS,
	privateStatus,
	setPrivate,
} from "../privacy.js";
import { listOps, restoreOp } from "../restore.js";
import { paths, realTarget, shortId, tildify, UserError } from "../util.js";
import { c, when } from "./output.js";
import { sessionFlag } from "./shared.js";

const RECENT_CHANGES_SHOWN = 15;

const scopeText = (scope) =>
	scope === "all" ? "everywhere" : "for this session";

/** Longest private mode one command can set: a month. */
const MAX_PRIVATE_HOURS = 24 * 31;

/** The --hours value, or the default. A negative, zero or huge number is a mistake, not a choice. */
function privateHours(raw) {
	if (raw === undefined) return DEFAULT_PRIVATE_HOURS;
	// "--hours" with nothing after it (or "--hours -5", read as another flag) arrives as true
	const hours = raw === true ? Number.NaN : Number(raw);
	if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_PRIVATE_HOURS)
		throw new UserError(
			`--hours must be a number above 0 and at most ${MAX_PRIVATE_HOURS} (31 days).`,
		);
	return hours;
}

function privateMode({ args, flags }) {
	const sub = args[0] || "status";
	const session = sessionFlag(flags);
	const opts = {
		session,
		all: !!flags.all,
		hours: privateHours(flags.hours),
	};
	if (sub === "on") {
		const r = setPrivate(true, opts);
		console.log(
			`${c.yellow("●")} Private mode on ${scopeText(r.scope)} until ${when(r.until)}. Nothing will be saved.`,
		);
	} else if (sub === "off") {
		const r = setPrivate(false, opts);
		console.log(
			r.on
				? `${c.yellow("●")} Still private: it is on everywhere until ${when(r.until)}. Use \`tellonce private off --all\`.`
				: `${c.green("○")} Private mode off. Saving works again (always with your yes).`,
		);
	} else if (sub === "status") {
		const s = privateStatus(session);
		console.log(
			s.on
				? `${c.yellow("●")} Private mode on ${scopeText(s.scope)} until ${when(s.until)}`
				: `${c.green("○")} Private mode off`,
		);
	} else
		throw new UserError(
			"Usage: tellonce private on|off|status [--session <id>] [--all] [--hours 12]",
		);
}

function listChanges(ops) {
	if (!ops.length) {
		console.log("No changes recorded yet.");
		return;
	}
	console.log(c.bold("Recent changes (newest first):"));
	for (const o of ops.slice(0, RECENT_CHANGES_SHOWN)) {
		const files = [...new Set(o.files.map((f) => tildify(f.file)))];
		console.log(
			`  ${c.bold(shortId(o.op))}  ${when(o.time)}  ${o.kind.padEnd(8)} ${files.join(", ")}`,
		);
	}
	console.log(
		c.dim(
			"\nUndo one with `tellonce restore <id>`. Each undo is recorded too, so it can be undone.",
		),
	);
}

/** Undoing an older change also undoes newer changes to the same files: refuse without --force. */
function assertNoNewerChanges(ops, idx, id, force) {
	const files = new Set(ops[idx].files.map((f) => f.file));
	const newer = ops
		.slice(0, idx)
		.filter((o) => o.files.some((f) => files.has(f.file)));
	if (!newer.length || force) return;
	const list = newer
		.map((o) => `  ${shortId(o.op)}  ${when(o.time)}  ${o.kind}`)
		.join("\n");
	throw new UserError(
		`Undoing ${id} also undoes ${newer.length} newer change(s) to the same files:\n${list}\nRun \`tellonce restore ${id} --force\` to go ahead, or undo the newest one first.`,
	);
}

function restore({ args, flags }) {
	const ops = listOps();
	if (!args.length) return listChanges(ops);
	const id = String(args[0]);
	const idx = ops.findIndex((o) => shortId(o.op) === id || o.op === id);
	if (idx === -1)
		throw new UserError(
			`No change with id "${id}". Run \`tellonce restore\` to see the list.`,
		);
	assertNoNewerChanges(ops, idx, id, !!flags.force);
	const dryRun = !!flags["dry-run"];
	const results = restoreOp(ops[idx].op, { dryRun });
	for (const r of results) {
		const mark = r.error ? c.red("✗") : c.green("←");
		console.log(
			`  ${mark} ${tildify(r.file)} ${c.dim(r.status)}${r.error ? ` ${c.red(r.error)}` : ""}`,
		);
	}
	if (results.some((r) => r.error)) process.exitCode = 1;
	if (!dryRun && results.some((r) => r.file === realTarget(paths.context())))
		console.log(
			c.dim(
				"Your context file changed. Run `tellonce sync` to update your tools.",
			),
		);
}

function targets({ args }) {
	const config = loadConfig();
	const [action, tool] = args;
	if (action === "enable" || action === "disable") {
		const t = config.targets.find((x) => x.tool === tool);
		if (!t)
			throw new UserError(
				`Unknown tool "${tool}". Choose from: ${config.targets.map((x) => x.tool).join(", ")}`,
			);
		t.enabled = action === "enable";
		saveConfig(config);
		if (action === "disable")
			console.log(
				c.dim(
					"Turned off. Its file still has your context; run `tellonce unsync` first if you want it removed.",
				),
			);
	} else if (action)
		throw new UserError("Usage: tellonce targets [enable|disable <tool>]");
	for (const t of config.targets)
		console.log(
			`  ${t.enabled ? c.green("on ") : c.dim("off")} ${t.tool.padEnd(8)} ${tildify(targetPath(t))}`,
		);
}

export const privacyCommands = {
	private: { run: privateMode, mutating: true },
	restore: { run: restore, mutating: true },
	targets: { run: targets, mutating: true },
};
