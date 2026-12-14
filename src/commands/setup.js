// Getting context in and out of tools: init, import, sync, unsync.
import path from "node:path";
import { check } from "../check.js";
import { loadConfig, saveConfig, TOOLS, targetPath } from "../config.js";
import { parse, serialize, TEMPLATE } from "../context.js";
import { discover, labelFor, mergeImport } from "../importer.js";
import { assertMarkers, unsync as unsyncFiles } from "../sync.js";
import {
	backup,
	expandHome,
	hash,
	newOpId,
	paths,
	readText,
	samePath,
	tildify,
	UserError,
	writeText,
} from "../util.js";
import { c, printFindings } from "./output.js";
import {
	assertNotPrivate,
	checkOpts,
	doSync,
	readInput,
	requireContext,
} from "./shared.js";

/** Files to import: --import values, plus discovered tool files on the very first run. */
function importSources(flags, fresh) {
	const sources = (flags.import || []).map((f) =>
		f === "-" ? f : path.resolve(expandHome(f)),
	);
	if (fresh && !flags["no-discover"])
		for (const f of discover()) if (!sources.includes(f)) sources.push(f);
	return sources;
}

function hasManagedBlock(text, file) {
	try {
		return assertMarkers(text, file);
	} catch {
		return true; // damaged: treat as managed so it is never replaced
	}
}

/**
 * A tool file whose content now lives in context.md gets replaced on first sync.
 * Remember its hash so the replacement only happens while it is unchanged.
 */
function rememberImportedToolFile(config, src, incoming) {
	if (!config.targets.some((t) => samePath(targetPath(t), src))) return;
	config.imported = config.imported.filter(
		(e) => !(e && typeof e === "object" && samePath(e.file, src)),
	);
	if (hasManagedBlock(incoming, src)) return;
	config.imported.push({ file: src, hash: hash(incoming) });
	console.log(
		c.dim(
			`  Its content now lives in your context file, so the first sync replaces ${tildify(src)} (the original is kept; \`tellonce unsync\` puts it back). If you edit it before syncing, your edits are kept instead.`,
		),
	);
}

function importOne(doc, config, src) {
	const incoming = readInput(src);
	const r = mergeImport(doc, incoming, labelFor(src));
	const where = Object.entries(r.sorted)
		.map(([k, v]) => `${v} → ${k}`)
		.join(", ");
	const name = src === "-" ? "pasted text" : tildify(src);
	const skipped = r.skipped ? `, ${r.skipped} duplicates skipped` : "";
	console.log(
		`${c.green("+")} imported ${name}: ${r.added} lines${skipped}${where ? c.dim(` (${where})`) : ""}`,
	);
	if (src !== "-") rememberImportedToolFile(config, src, incoming);
}

function printInitSummary(config, text) {
	const enabled = config.targets
		.filter((t) => t.enabled)
		.map((t) => TOOLS[t.tool]?.label || t.tool);
	console.log(
		`Sync targets: ${enabled.join(", ") || "none"} ${c.dim("(change with `tellonce targets`)")}`,
	);
	const { findings } = check(text, checkOpts(config));
	if (findings.length) {
		console.log(`\n${c.bold("Health check")}`);
		printFindings(findings);
	}
	console.log(
		`\nNext: review the file (${c.bold("tellonce edit")}), then run ${c.bold("tellonce sync")}.`,
	);
}

function init({ flags }) {
	const file = paths.context();
	const config = loadConfig();
	const existing = readText(file);
	const fresh = existing == null;
	const doc = parse(fresh ? TEMPLATE : existing);
	const sources = importSources(flags, fresh);
	if (!fresh && !sources.length) {
		console.log(
			`Already set up: ${c.bold(tildify(file))}. Use ${c.bold("tellonce import <file>")} to bring in more.`,
		);
		return;
	}
	assertNotPrivate(flags);

	for (const src of sources) importOne(doc, config, src);
	if (!fresh) backup(file, newOpId("init"));
	const text = serialize(doc);
	writeText(file, text);
	saveConfig(config);
	console.log(`${fresh ? "Created" : "Updated"} ${c.bold(tildify(file))}`);
	printInitSummary(config, text);
}

function importCommand({ args, flags }) {
	if (!args.length)
		throw new UserError(
			"Usage: tellonce import <file>... (or - to paste from stdin)",
		);
	requireContext();
	return init({ flags: { ...flags, import: args, "no-discover": true } });
}

function sync({ flags }) {
	const { text } = requireContext();
	const config = loadConfig();
	const { findings } = check(text, checkOpts(config));
	const secrets = findings.filter(
		(f) => f.type === "secret" && f.level === "error",
	);
	if (secrets.length)
		console.log(
			c.yellow(
				`! ${secrets.length} secret(s) found. They are redacted in what your tools see. Run \`tellonce check\` to see where.`,
			),
		);
	doSync(text, config, flags);
}

function unsync({ flags }) {
	const config = loadConfig();
	const results = unsyncFiles(config, { dryRun: !!flags["dry-run"] });
	if (results.some((r) => r.restored)) saveConfig(config);
	if (!results.length)
		console.log("Nothing to undo: no tool files contain a Tell Once block.");
	for (const r of results) {
		console.log(
			`  ${r.error ? c.red("✗") : c.green("←")} ${r.label.padEnd(18)} ${tildify(r.file)} ${c.dim(r.status)}`,
		);
		if (r.error) console.log(`    ${c.red(r.error)}`);
	}
	if (results.length && !flags["dry-run"])
		console.log(
			`Your context file is untouched: ${tildify(paths.context())}. Run ${c.bold("tellonce sync")} to turn it back on.`,
		);
}

/** "-" anywhere in the files to import means paste from stdin. */
function importsFromStdin({ args, flags }) {
	return [...args, ...(flags.import || [])].includes("-");
}

export const setupCommands = {
	init: {
		run: init,
		mutating: true,
		syncs: true,
		readsStdin: importsFromStdin,
	},
	import: {
		run: importCommand,
		mutating: true,
		syncs: true,
		readsStdin: importsFromStdin,
	},
	sync: { run: sync, mutating: true, syncs: true },
	unsync: { run: unsync, mutating: true },
};
