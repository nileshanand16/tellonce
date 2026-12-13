// Helpers used by several commands: reading input, guarding private mode, saving and syncing.
import fs from "node:fs";
import path from "node:path";
import { addProject, loadConfig, saveConfig } from "../config.js";
import { contentLines } from "../context.js";
import {
	allowsApps,
	assertCanSync,
	blockedMessage,
	currentLicense,
	licenseStatus,
	needsSoloMessage,
	trialReminder,
} from "../license.js";
import { privateStatus } from "../privacy.js";
import { sync } from "../sync.js";
import {
	backup,
	estimateTokens,
	exists,
	expandHome,
	newOpId,
	paths,
	readStdin,
	readText,
	tildify,
	UserError,
	writeText,
} from "../util.js";
import { c, when } from "./output.js";

// A context file is meant to be a few hundred lines. Far bigger input is almost certainly
// a mistake (a log, a minified file) and would make every scan slow.
const MAX_INPUT_BYTES = 1024 * 1024;

function assertSize(text, what) {
	if (Buffer.byteLength(text, "utf8") > MAX_INPUT_BYTES)
		throw new UserError(
			`${what} is over 1 MB. Tell Once is for short context files; trim it first.`,
		);
}

/** The context file and its text. Throws if `tellonce init` has not run yet. */
export function requireContext() {
	const file = paths.context();
	const text = readText(file);
	if (text == null)
		throw new UserError(
			`No context file yet. Run ${c.bold("tellonce init")} first.`,
		);
	assertSize(text, tildify(file));
	return { file, text };
}

let stdinCache = null;

/** Stdin text, read once. main() calls this before taking the lock, so a slow paste never holds it. */
export function stdinText() {
	if (stdinCache == null) {
		if (process.stdin.isTTY)
			console.error(
				c.dim(
					"Paste your text, then press Ctrl-D (Ctrl-Z then Enter on Windows):",
				),
			);
		stdinCache = readStdin();
	}
	return stdinCache;
}

/** Text from a file path, or from stdin when src is "-". */
export function readInput(src) {
	if (src === "-") {
		const t = stdinText();
		assertSize(t, "The pasted text");
		return t;
	}
	const p = path.resolve(expandHome(src));
	const t = readText(p);
	if (t == null) throw new UserError(`Cannot read ${src}: file not found.`);
	assertSize(t, src);
	return t;
}

/** Line numbers of every line inside a private section. */
export function privateLineSet(text) {
	return new Set(
		contentLines(text)
			.filter((l) => l.private)
			.map((l) => l.line),
	);
}

/** Health check options taken from the config. */
export function checkOpts(config) {
	return {
		maxLines: config.maxLines,
		maxTokens: config.maxTokens,
		dateOrder: config.dateOrder,
	};
}

/** The --session flag when it was given a value. */
export function sessionFlag(flags) {
	return typeof flags.session === "string" ? flags.session : undefined;
}

/** Refuse to save anything while private mode is on. */
export function assertNotPrivate(flags) {
	const ps = privateStatus(sessionFlag(flags));
	if (!ps.on) return;
	const scope = ps.scope === "all" ? "everywhere" : "for this session";
	const off = ps.scope === "session" ? ` --session ${flags.session}` : " --all";
	throw new UserError(
		`Private mode is on ${scope} until ${when(ps.until)}. Nothing was saved. Turn it off with \`tellonce private off${off}\`.`,
	);
}

/** A folder given with --project (true means the current folder), checked to exist. */
function projectDir(value) {
	const dir = value === true ? process.cwd() : path.resolve(expandHome(value));
	if (!exists(dir) || !fs.statSync(dir).isDirectory())
		throw new UserError(`${value} is not a folder.`);
	return dir;
}

function syncMark(status) {
	if (status === "skipped") return c.red("✗");
	if (status === "unchanged") return c.dim("=");
	return c.green("→");
}

function printSyncResult(r, missing, dryRun) {
	for (const x of r.results) {
		console.log(
			`  ${syncMark(x.status)} ${x.label.padEnd(18)} ${tildify(x.file)} ${c.dim(x.status)}`,
		);
		if (x.error) console.log(`    ${c.red(x.error)}`);
	}
	for (const d of missing)
		console.log(
			`  ${c.yellow("!")} project folder no longer exists, skipped: ${tildify(d)}`,
		);
	if (!r.results.length)
		console.log(
			c.yellow(
				"No tools are switched on. Use `tellonce targets enable claude`.",
			),
		);
	const verb = dryRun ? c.yellow("Would sync") : c.green("Synced");
	const redacted = r.redactions
		? `, ${c.yellow(`${r.redactions} secret/personal value(s) redacted`)}`
		: "";
	console.log(
		`${verb} ${r.lines} lines (about ${estimateTokens(r.text)} tokens)${redacted}`,
	);
}

/** Sync the context into every enabled tool and print one line per file. */
export function doSync(text, config, flags = {}, op = newOpId("sync")) {
	const dryRun = !!flags["dry-run"];
	const licence = dryRun ? null : assertCanSync();
	if (!appsAllowed()) return syncTerminalOnly(text, config, flags, op, licence);
	const projectDirs = [...config.projects];
	if (flags.project) {
		projectDirs.push(addProject(config, projectDir(flags.project)));
		if (!dryRun) saveConfig(config);
	}
	const missing = projectDirs.filter((d) => !exists(d));
	const r = sync(text, config, {
		dryRun,
		projectDirs: [...new Set(projectDirs)].filter(exists),
		op,
	});
	if (r.configChanged) saveConfig(config);
	printSyncResult(r, missing, dryRun);
	if (r.results.some((x) => x.status === "skipped")) process.exitCode = 1;
	const reminder = licence && trialReminder(licence);
	if (reminder) console.log(c.dim(reminder));
	return r;
}

/** True when this computer has a working Solo key, so apps and editors may be synced. */
export function appsAllowed() {
	const now = new Date();
	const state = currentLicense(now);
	return allowsApps(state, licenseStatus(state, now));
}

/**
 * Throw when apps and editors may not be used. A Solo key that lapsed or has been offline too long
 * gets the real reason (renew or reconnect); everyone else is told the feature needs Solo.
 * @param {string} what
 */
export function assertAppsAllowed(what) {
	const now = new Date();
	const state = currentLicense(now);
	const status = licenseStatus(state, now);
	if (allowsApps(state, status)) return;
	if (state.key && state.plan === "solo" && !status.canSync)
		throw new UserError(blockedMessage(status));
	throw new UserError(needsSoloMessage(what));
}

/**
 * Sync on the trial or a Terminal key: terminal tools only. Cursor projects are skipped with one
 * line each; files already written there are left as they are, and unsync still removes them.
 * Asking for a new project with --project is an error (exit 1), but the terminal tools still sync.
 */
function syncTerminalOnly(text, config, flags, op, licence) {
	const dryRun = !!flags["dry-run"];
	const r = sync(text, config, { dryRun, projectDirs: [], op });
	if (r.configChanged) saveConfig(config);
	printSyncResult(r, [], dryRun);
	if (r.results.some((x) => x.status === "skipped")) process.exitCode = 1;
	const asked = flags.project ? [projectDir(flags.project)] : [];
	const skipped = [...new Set([...config.projects, ...asked])];
	for (const dir of skipped)
		console.log(
			c.yellow(
				`- Cursor (${path.basename(dir)}): ${needsSoloMessage("Cursor")}`,
			),
		);
	if (skipped.length)
		console.log(
			c.dim(
				"Cursor files written earlier stay but are no longer updated. tellonce unsync removes them.",
			),
		);
	if (asked.length) process.exitCode = 1;
	const reminder = licence && trialReminder(licence);
	if (reminder) console.log(c.dim(reminder));
	return r;
}

/** Save the context file (with backup) and sync unless --no-sync. */
export function saveAndSync(file, next, flags, kind) {
	const op = newOpId(kind);
	backup(file, op);
	writeText(file, next);
	if (flags["no-sync"]) return;
	const now = new Date();
	const licence = licenseStatus(currentLicense(now), now);
	if (!licence.canSync) {
		console.log(`Saved to your context file. ${c.yellow("Not synced.")}`);
		console.log(c.yellow(blockedMessage(licence)));
		return;
	}
	doSync(next, loadConfig(), {}, op);
}
