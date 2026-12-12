import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
	TEMPLATE,
	parse,
	serialize,
	addBullet,
	normFact,
	contentLines,
	SECTIONS,
	resolveSection,
} from "./context.js";
import { check } from "./check.js";
import { render, renderShort } from "./render.js";
import { sync, unsync, needsSync, assertMarkers } from "./sync.js";
import {
	loadConfig,
	saveConfig,
	addProject,
	TOOLS,
	targetPath,
	claudeViaPlugin,
	contextOnFor,
	ruleFor,
	pluginInstalled,
} from "./config.js";
import { discover, mergeImport, labelFor } from "./importer.js";
import { privateStatus, setPrivate } from "./privacy.js";
import { sessionOff, setSessionOff } from "./sessions.js";
import { listOps, restoreOp } from "./restore.js";
import { scanLine, mask } from "./secrets.js";
import {
	paths,
	readText,
	writeText,
	exists,
	tildify,
	expandHome,
	backup,
	tlHome,
	withLock,
	newOpId,
	shortId,
	UserError,
	estimateTokens,
	realTarget,
	readStdin,
	hash,
	samePath,
} from "./util.js";

export const VERSION = JSON.parse(
	fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = {
	bold: paint(1),
	dim: paint(2),
	red: paint(31),
	yellow: paint(33),
	green: paint(32),
	cyan: paint(36),
};

const HELP = `${c.bold("Tell Once")} ${VERSION}: tell your AI once, every tool remembers.

${c.bold("Start")}
  tellonce init [--import <file>...] [--no-discover]   Create ~/.tellonce/context.md (imports CLAUDE.md, AGENTS.md, GEMINI.md if found)
  tellonce import <file>... | -                        Import more context (- reads stdin, e.g. pasted ChatGPT custom instructions)
  tellonce sync [--project [dir]] [--dry-run]          Write your context into every tool's file

${c.bold("Change your context")}
  tellonce add <section> "<fact>" [--stdin]            Sections: about, rules, projects, decisions (or an existing section title)
  tellonce replace "<old>" "<new>" [--dry-run]         Change text everywhere it appears, e.g. "4.7 years" "5 years"
  tellonce remove "<text>"                             Delete the one line containing this text
  tellonce edit                                        Open the file in your editor
  (add, replace and remove sync automatically; pass --no-sync to skip)

${c.bold("Check and see")}
  tellonce check [--json]                              Health check: length, stale dates, conflicts, duplicates, secrets
  tellonce status [--json]                             Where things are, what is synced, what needs attention
  tellonce show [--synced]                             Print the file, or exactly what your AI tools see
  tellonce export --short [--max 1500] [--copy]        Short version for ChatGPT / Claude.ai custom instructions

${c.bold("Choose where Claude Code uses it")}
  tellonce projects                                    Show where your context is on or off
  tellonce projects all | chosen                       Every project (default), or only the ones you switch on
  tellonce projects on | off [dir]                     Switch this folder (or dir) on or off
  tellonce session on | off | status --session <id>    One Claude Code session (the plugin passes the id)
                                                       Or start a session without it: TELLONCE=off claude

${c.bold("Privacy and undo")}
  tellonce private on|off|status [--session <id>] [--all] [--hours 12]
                                                       Off the record: nothing is saved while on
  tellonce restore [<id>] [--dry-run] [--force]        List recent changes, or undo one
  tellonce unsync [--dry-run]                          Take Tell Once out of every tool (puts original files back)
  tellonce targets [enable|disable <tool>]             Choose tools: ${Object.keys(TOOLS).join(", ")}
  tellonce path | version | help

Everything stays on this computer. No server, no account, no telemetry.`;

const VALUE_FLAGS = new Set(["max", "hours", "project", "session"]);

export function parseArgs(argv) {
	const args = [];
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--") {
			args.push(...argv.slice(i + 1));
			break;
		}
		// real flags never contain spaces, so "--no-verify is banned" is text, not a flag
		if (a.startsWith("--") && a.length > 2 && !/\s/.test(a)) {
			const eq = a.indexOf("=");
			const k = eq === -1 ? a.slice(2) : a.slice(2, eq);
			if (eq !== -1) flags[k] = a.slice(eq + 1);
			else if (k === "import") {
				flags.import = flags.import || [];
				while (
					i + 1 < argv.length &&
					(!argv[i + 1].startsWith("-") || argv[i + 1] === "-")
				)
					flags.import.push(argv[++i]);
			} else if (
				VALUE_FLAGS.has(k) &&
				i + 1 < argv.length &&
				!argv[i + 1].startsWith("-")
			)
				flags[k] = argv[++i];
			else flags[k] = true;
		} else if (a === "-h") flags.help = true;
		else if (a === "-v") flags.version = true;
		else args.push(a);
	}
	return { args, flags };
}

// A context file is meant to be a few hundred lines. Far bigger input is almost certainly
// a mistake (a log, a minified file) and would make every scan slow.
const MAX_INPUT_BYTES = 1024 * 1024;

function assertSize(text, what) {
	if (Buffer.byteLength(text, "utf8") > MAX_INPUT_BYTES)
		throw new UserError(
			`${what} is over 1 MB. Tell Once is for short context files; trim it first.`,
		);
}

function requireContext() {
	const file = paths.context();
	const text = readText(file);
	if (text == null)
		throw new UserError(
			`No context file yet. Run ${c.bold("tellonce init")} first.`,
		);
	assertSize(text, tildify(file));
	return { file, text };
}

let STDIN = null; // read before taking the lock, so a slow paste never holds it

function stdinText() {
	if (STDIN == null) {
		if (process.stdin.isTTY)
			console.error(
				c.dim(
					"Paste your text, then press Ctrl-D (Ctrl-Z then Enter on Windows):",
				),
			);
		STDIN = readStdin();
	}
	return STDIN;
}

function readInput(src) {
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

/** Text safe to print: private lines hidden, secrets masked. */
function safeLine(text, isPrivate) {
	if (isPrivate) return c.dim("(private line)");
	return scanLine(text).reduce(
		(acc, h) => acc.split(h.value).join(mask(h.value)),
		text.trim(),
	);
}

function privateLineSet(text) {
	return new Set(
		contentLines(text)
			.filter((l) => l.private)
			.map((l) => l.line),
	);
}

function checkOpts(config) {
	return {
		maxLines: config.maxLines,
		maxTokens: config.maxTokens,
		dateOrder: config.dateOrder,
	};
}

function printFindings(findings) {
	if (!findings.length) {
		console.log(c.green("✓ Healthy. Nothing to fix."));
		return;
	}
	const icon = { error: c.red("✗"), warn: c.yellow("!"), info: c.cyan("i") };
	for (const f of findings)
		console.log(
			`${icon[f.level]} ${f.line ? c.dim(`line ${f.line}: `) : ""}${f.message}`,
		);
	const n = (l) => findings.filter((f) => f.level === l).length;
	console.log(
		c.dim(`\n${n("error")} to fix, ${n("warn")} warnings, ${n("info")} notes`),
	);
}

function assertNotPrivate(flags) {
	const ps = privateStatus(flags.session);
	if (ps.on) {
		const scope = ps.scope === "all" ? "everywhere" : "for this session";
		throw new UserError(
			`Private mode is on ${scope} until ${new Date(ps.until).toLocaleString()}. Nothing was saved. Turn it off with \`tellonce private off${ps.scope === "session" ? ` --session ${flags.session}` : " --all"}\`.`,
		);
	}
}

function doSync(text, config, flags = {}, op = newOpId("sync")) {
	const projectDirs = [...config.projects];
	if (flags.project) {
		const dir =
			flags.project === true
				? process.cwd()
				: path.resolve(expandHome(flags.project));
		if (!exists(dir) || !fs.statSync(dir).isDirectory())
			throw new UserError(`${flags.project} is not a folder.`);
		projectDirs.push(addProject(config, dir));
		if (!flags["dry-run"]) saveConfig(config);
	}
	const missing = projectDirs.filter((d) => !exists(d));
	const r = sync(text, config, {
		dryRun: !!flags["dry-run"],
		projectDirs: [...new Set(projectDirs)].filter(exists),
		op,
	});
	if (r.configChanged) saveConfig(config);
	for (const x of r.results) {
		const mark =
			x.status === "skipped"
				? c.red("✗")
				: x.status === "unchanged"
					? c.dim("=")
					: c.green("→");
		console.log(
			`  ${mark} ${x.label.padEnd(18)} ${tildify(x.file)} ${c.dim(x.status)}`,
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
	const verb = flags["dry-run"] ? c.yellow("Would sync") : c.green("Synced");
	console.log(
		`${verb} ${r.lines} lines (about ${estimateTokens(r.text)} tokens)${r.redactions ? `, ${c.yellow(`${r.redactions} secret/personal value(s) redacted`)}` : ""}`,
	);
	if (r.results.some((x) => x.status === "skipped")) process.exitCode = 1;
	return r;
}

/** Save the context file (with backup) and sync unless --no-sync. */
function saveAndSync(file, next, flags, kind) {
	const op = newOpId(kind);
	backup(file, op);
	writeText(file, next);
	if (!flags["no-sync"]) doSync(next, loadConfig(), {}, op);
}

const commands = {
	help() {
		console.log(HELP);
	},

	version() {
		console.log(VERSION);
	},

	path() {
		console.log(paths.context());
	},

	init({ flags }) {
		const file = paths.context();
		const config = loadConfig();
		let text = readText(file);
		const fresh = text == null;
		if (fresh) text = TEMPLATE;
		const doc = parse(text);

		const sources = (flags.import || []).map((f) =>
			f === "-" ? f : path.resolve(expandHome(f)),
		);
		// look for existing context only on the very first run
		if (fresh && !flags["no-discover"])
			for (const f of discover()) if (!sources.includes(f)) sources.push(f);
		if (!fresh && !sources.length) {
			console.log(
				`Already set up: ${c.bold(tildify(file))}. Use ${c.bold("tellonce import <file>")} to bring in more.`,
			);
			return;
		}
		assertNotPrivate(flags);

		const op = newOpId("init");
		for (const src of sources) {
			const incoming = readInput(src);
			const r = mergeImport(doc, incoming, labelFor(src));
			const where = Object.entries(r.sorted)
				.map(([k, v]) => `${v} → ${k}`)
				.join(", ");
			console.log(
				`${c.green("+")} imported ${src === "-" ? "pasted text" : tildify(src)}: ${r.added} lines${r.skipped ? `, ${r.skipped} duplicates skipped` : ""}${where ? c.dim(` (${where})`) : ""}`,
			);
			// a tool file whose content now lives in context.md gets replaced on first sync
			if (
				src !== "-" &&
				config.targets.some((t) => samePath(targetPath(t), src))
			) {
				let marked = false;
				try {
					marked = assertMarkers(incoming, src);
				} catch {
					marked = true; // damaged: never replace it
				}
				config.imported = config.imported.filter(
					(e) => !(e && typeof e === "object" && samePath(e.file, src)),
				);
				if (!marked) {
					config.imported.push({ file: src, hash: hash(incoming) });
					console.log(
						c.dim(
							`  Its content now lives in your context file, so the first sync replaces ${tildify(src)} (the original is kept; \`tellonce unsync\` puts it back). If you edit it before syncing, your edits are kept instead.`,
						),
					);
				}
			}
		}
		if (!fresh) backup(file, op);
		writeText(file, serialize(doc));
		saveConfig(config);
		console.log(`${fresh ? "Created" : "Updated"} ${c.bold(tildify(file))}`);
		const enabled = config.targets
			.filter((t) => t.enabled)
			.map((t) => TOOLS[t.tool]?.label || t.tool);
		console.log(
			`Sync targets: ${enabled.join(", ") || "none"} ${c.dim("(change with `tellonce targets`)")}`,
		);
		const { findings } = check(serialize(doc), checkOpts(config));
		if (findings.length) {
			console.log(`\n${c.bold("Health check")}`);
			printFindings(findings);
		}
		console.log(
			`\nNext: review the file (${c.bold("tellonce edit")}), then run ${c.bold("tellonce sync")}.`,
		);
	},

	import({ args, flags }) {
		if (!args.length)
			throw new UserError(
				"Usage: tellonce import <file>... (or - to paste from stdin)",
			);
		requireContext();
		return commands.init({
			flags: { ...flags, import: args, "no-discover": true },
		});
	},

	sync({ flags }) {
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
	},

	unsync({ flags }) {
		const config = loadConfig();
		const results = unsync(config, { dryRun: !!flags["dry-run"] });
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
	},

	restore({ args, flags }) {
		const ops = listOps();
		if (!args.length) {
			if (!ops.length) {
				console.log("No changes recorded yet.");
				return;
			}
			console.log(c.bold("Recent changes (newest first):"));
			for (const o of ops.slice(0, 15)) {
				const files = [...new Set(o.files.map((f) => tildify(f.file)))];
				console.log(
					`  ${c.bold(shortId(o.op))}  ${new Date(o.time).toLocaleString()}  ${o.kind.padEnd(8)} ${files.join(", ")}`,
				);
			}
			console.log(
				c.dim(
					"\nUndo one with `tellonce restore <id>`. Each undo is recorded too, so it can be undone.",
				),
			);
			return;
		}
		const id = String(args[0]);
		const idx = ops.findIndex((o) => shortId(o.op) === id || o.op === id);
		if (idx === -1)
			throw new UserError(
				`No change with id "${id}". Run \`tellonce restore\` to see the list.`,
			);
		const target = ops[idx];
		// undoing an older change also undoes newer changes to the same files: say so first
		const files = new Set(target.files.map((f) => f.file));
		const newer = ops
			.slice(0, idx)
			.filter((o) => o.files.some((f) => files.has(f.file)));
		if (newer.length && !flags.force) {
			throw new UserError(
				`Undoing ${id} also undoes ${newer.length} newer change(s) to the same files:\n` +
					newer
						.map(
							(o) =>
								`  ${shortId(o.op)}  ${new Date(o.time).toLocaleString()}  ${o.kind}`,
						)
						.join("\n") +
					`\nRun \`tellonce restore ${id} --force\` to go ahead, or undo the newest one first.`,
			);
		}
		const results = restoreOp(target.op, { dryRun: !!flags["dry-run"] });
		for (const r of results) {
			console.log(
				`  ${r.error ? c.red("✗") : c.green("←")} ${tildify(r.file)} ${c.dim(r.status)}${r.error ? " " + c.red(r.error) : ""}`,
			);
		}
		if (results.some((r) => r.error)) process.exitCode = 1;
		if (
			!flags["dry-run"] &&
			results.some((r) => r.file === realTarget(paths.context()))
		) {
			console.log(
				c.dim(
					"Your context file changed. Run `tellonce sync` to update your tools.",
				),
			);
		}
	},

	check({ flags }) {
		const { text } = requireContext();
		const config = loadConfig();
		const result = check(text, checkOpts(config));
		if (flags.json) {
			console.log(JSON.stringify(result, null, 2));
		} else {
			console.log(
				c.dim(
					`${tildify(paths.context())}: ${result.renderedLines} lines, about ${result.tokens} tokens reach your AI tools\n`,
				),
			);
			printFindings(result.findings);
		}
		if (result.findings.some((f) => f.level === "error")) process.exitCode = 1;
	},

	add({ args, flags }) {
		const [sectionKey, ...rest] = args;
		// --stdin: the fact comes from stdin, so quotes, backticks and $ need no shell escaping
		const fact = (flags.stdin ? stdinText() : rest.join(" ")).trim();
		if (!sectionKey || !fact)
			throw new UserError(
				`Usage: tellonce add <section> "<fact>"\nSections: ${SECTIONS.map((s) => s.key).join(", ")} (or the title of a section you already have)`,
			);
		if (/\n/.test(fact)) throw new UserError("Add one line at a time.");
		if (/^#{1,6}\s|^\s*<!--/.test(fact))
			throw new UserError("A fact cannot be a heading or a comment.");
		assertNotPrivate(flags);
		const hits = scanLine(fact).filter((h) => h.kind === "secret");
		if (hits.length && !flags.force)
			throw new UserError(
				`That looks like a secret (${hits.map((h) => `${h.name}: ${mask(h.value)}`).join(", ")}). Not saved. Use --force to save it anyway.`,
			);

		const { file, text } = requireContext();
		const doc = parse(text);
		const key = resolveSection(doc, sectionKey);
		if (!key)
			throw new UserError(
				`Unknown section "${sectionKey}". Use one of: ${SECTIONS.map((s) => s.key).join(", ")}, or the exact title of a section in your file.`,
			);
		const n = normFact(fact);
		if (!n) throw new UserError("That fact is empty.");
		const dup = contentLines(text).find((l) => normFact(l.text) === n);
		if (dup) {
			console.log(
				c.dim(`Already in your context (line ${dup.line}). Nothing changed.`),
			);
			return;
		}
		const s = addBullet(doc, key, fact);
		const next = serialize(doc);
		// warn about conflicts the new fact introduces
		const sig = (f) => f.message.replace(/line \d+/g, "");
		const before = new Set(
			check(text)
				.findings.filter((f) => f.type === "conflict")
				.map(sig),
		);
		const added = check(next).findings.filter(
			(f) => f.type === "conflict" && !before.has(sig(f)),
		);
		saveAndSync(file, next, flags, "add");
		console.log(`${c.green("+")} Saved to ${c.bold(s.title)}: ${fact}`);
		for (const f of added) console.log(`${c.yellow("!")} ${f.message}`);
	},

	replace({ args, flags }) {
		const [from, to] = args;
		if (!from || to == null)
			throw new UserError('Usage: tellonce replace "<old text>" "<new text>"');
		assertNotPrivate(flags);
		const { file, text } = requireContext();
		// only change content lines, never headings or comment/marker lines
		let count = 0;
		const touched = [];
		const priv = privateLineSet(text);
		const lines = text.split("\n").map((l, i) => {
			if (!l.includes(from) || /^#{1,6}\s/.test(l) || /^\s*<!--/.test(l))
				return l;
			const k = l.split(from).length - 1;
			count += k;
			const out = l.split(from).join(to);
			touched.push({ line: i + 1, after: out, private: priv.has(i + 1) });
			return out;
		});
		if (!count) {
			const inHeading = text.split("\n").some((l) => l.includes(from));
			throw new UserError(
				inHeading
					? `"${from}" only appears in headings or comments. Edit those with \`tellonce edit\`.`
					: `"${from}" is not in your context.`,
			);
		}
		for (const t of touched)
			console.log(
				`  ${c.dim(`line ${t.line}:`)} ${safeLine(t.after, t.private)}`,
			);
		if (flags["dry-run"]) {
			console.log(
				c.yellow(`Would replace ${count} occurrence(s). Nothing changed.`),
			);
			return;
		}
		saveAndSync(file, lines.join("\n"), flags, "replace");
		console.log(
			`${c.green("✓")} Replaced ${count} occurrence(s) of "${from}" with "${to}"`,
		);
	},

	remove({ args, flags }) {
		const needle = args.join(" ");
		if (!needle)
			throw new UserError('Usage: tellonce remove "<text in the line>"');
		assertNotPrivate(flags);
		const { file, text } = requireContext();
		const lines = text.split("\n");
		const priv = privateLineSet(text);
		// never headings (also indented or underlined ones), and never comment/marker lines
		// (removing "<!-- private -->" or a "(private)" heading would expose what it hides)
		const isHeading = (l, i) =>
			/^ {0,3}#{1,6}\s/.test(l) ||
			/^ {0,3}(=+|-+)\s*$/.test(l) ||
			(lines[i + 1] !== undefined &&
				/^ {0,3}(=+|-+)\s*$/.test(lines[i + 1]) &&
				/\(private\)\s*$/i.test(l));
		const hits = lines
			.map((l, i) => [l, i])
			.filter(
				([l, i]) => l.includes(needle) && !isHeading(l, i) && !/<!--/.test(l),
			);
		if (!hits.length)
			throw new UserError(
				`No removable line contains "${needle}" (headings and comment lines are edited with \`tellonce edit\`).`,
			);
		if (hits.length > 1)
			throw new UserError(
				`${hits.length} lines match. Be more specific:\n${hits.map(([l, i]) => `  line ${i + 1}: ${safeLine(l, priv.has(i + 1))}`).join("\n")}`,
			);
		lines.splice(hits[0][1], 1);
		saveAndSync(file, lines.join("\n"), flags, "remove");
		console.log(
			`${c.green("−")} Removed line ${hits[0][1] + 1}: ${safeLine(hits[0][0], priv.has(hits[0][1] + 1))}`,
		);
	},

	show({ flags }) {
		const { text } = requireContext();
		process.stdout.write(flags.synced ? render(text).text : text);
	},

	export({ flags }) {
		const { text } = requireContext();
		const max = Number(flags.max) || 1500;
		const out = renderShort(text, { max });
		if (flags.copy) {
			if (copyToClipboard(out)) {
				console.log(
					c.green(
						`✓ Copied ${out.length} characters. Paste into ChatGPT → Settings → Personalization → Custom instructions, or Claude.ai → Settings → Profile.`,
					),
				);
				return;
			}
			console.error(
				c.yellow(
					"Could not reach the clipboard here. Copy the text below instead:\n",
				),
			);
		}
		console.log(out);
	},

	private({ args, flags }) {
		const sub = args[0] || "status";
		const session =
			typeof flags.session === "string" ? flags.session : undefined;
		const opts = {
			session,
			all: !!flags.all,
			hours: Number(flags.hours) || 12,
		};
		if (sub === "on") {
			const r = setPrivate(true, opts);
			console.log(
				`${c.yellow("●")} Private mode on ${r.scope === "all" ? "everywhere" : "for this session"} until ${new Date(r.until).toLocaleString()}. Nothing will be saved.`,
			);
		} else if (sub === "off") {
			const r = setPrivate(false, opts);
			if (r.on)
				console.log(
					`${c.yellow("●")} Still private: it is on everywhere until ${new Date(r.until).toLocaleString()}. Use \`tellonce private off --all\`.`,
				);
			else
				console.log(
					`${c.green("○")} Private mode off. Saving works again (always with your yes).`,
				);
		} else if (sub === "status") {
			const s = privateStatus(session);
			console.log(
				s.on
					? `${c.yellow("●")} Private mode on ${s.scope === "all" ? "everywhere" : "for this session"} until ${new Date(s.until).toLocaleString()}`
					: `${c.green("○")} Private mode off`,
			);
		} else
			throw new UserError(
				"Usage: tellonce private on|off|status [--session <id>] [--all] [--hours 12]",
			);
	},

	status({ flags }) {
		const file = paths.context();
		const text = readText(file);
		const config = loadConfig();
		const targets = config.targets.map((t) => {
			const f = targetPath(t);
			return {
				tool: t.tool,
				label: TOOLS[t.tool]?.label || t.tool,
				file: f,
				enabled: !!t.enabled,
				synced: (readText(f) || "").includes("<!-- tellonce:start -->"),
			};
		});
		const ps = privateStatus(
			typeof flags.session === "string" ? flags.session : undefined,
		);
		const health = text == null ? null : check(text, checkOpts(config));
		if (flags.json) {
			console.log(
				JSON.stringify(
					{
						version: VERSION,
						context: file,
						exists: text != null,
						targets,
						projects: config.projects,
						claude: {
							...config.claude,
							viaPlugin: claudeViaPlugin(config),
							onHere: contextOnFor(config, process.cwd()),
						},
						private: ps,
						needsSync: text != null && needsSync(text),
						health: health && {
							tokens: health.tokens,
							lines: health.renderedLines,
							findings: health.findings,
						},
					},
					null,
					2,
				),
			);
			return;
		}
		console.log(
			`${c.bold("Context")}   ${tildify(file)} ${text == null ? c.red("(missing: run tellonce init)") : ""}`,
		);
		for (const t of targets) {
			console.log(
				`  ${t.enabled ? (t.synced ? c.green("✓") : c.yellow("·")) : c.dim("×")} ${t.label.padEnd(12)} ${tildify(t.file)} ${c.dim(t.enabled ? (t.synced ? "synced" : "not synced yet") : "off")}`,
			);
		}
		for (const p of config.projects)
			console.log(
				`  ${exists(p) ? c.green("✓") : c.yellow("!")} ${"Cursor".padEnd(12)} ${tildify(p)}${exists(p) ? "" : c.dim(" (folder missing)")}`,
			);
		if (claudeViaPlugin(config))
			console.log(
				`${c.bold("Claude")}    per project through the plugin, ${contextOnFor(config, process.cwd()) ? c.green("on") : c.yellow("off")} in this folder ${c.dim("(tellonce projects)")}`,
			);
		console.log(
			`${c.bold("Private")}   ${ps.on ? c.yellow(`on (${ps.scope === "all" ? "everywhere" : "this session"})`) : "off"}`,
		);
		if (health) {
			console.log(
				`${c.bold("Sync")}      ${needsSync(text) ? c.yellow("changes not synced yet: run tellonce sync") : c.green("up to date")}`,
			);
			const n = (l) => health.findings.filter((f) => f.level === l).length;
			console.log(
				`${c.bold("Size")}      ${health.renderedLines} lines, about ${health.tokens} tokens per session`,
			);
			console.log(
				`${c.bold("Health")}    ${n("error")} to fix, ${n("warn")} warnings, ${n("info")} notes ${c.dim("(tellonce check)")}`,
			);
		}
	},

	projects({ args }) {
		const config = loadConfig();
		const s = config.claude;
		const [action, dirArg] = args;
		const wasPlugin = claudeViaPlugin(config);
		const here = () => {
			const d = path.resolve(expandHome(dirArg || process.cwd()));
			if (!exists(d) || !fs.statSync(d).isDirectory())
				throw new UserError(`${dirArg || d} is not a folder.`);
			return d;
		};
		if (action === "all" || action === "chosen") {
			s.mode = action;
		} else if (action === "on" || action === "off") {
			const d = here();
			// drop any rule for exactly this folder, then add one only if it changes the answer
			s.on = s.on.filter((p) => !samePath(p, d));
			s.off = s.off.filter((p) => !samePath(p, d));
			if (contextOnFor(config, d) !== (action === "on")) s[action].push(d);
		} else if (action === "reset") {
			config.claude = { mode: "all", on: [], off: [] };
		} else if (action) {
			throw new UserError(
				"Usage: tellonce projects [all | chosen | on [dir] | off [dir] | reset]",
			);
		}
		if (action) {
			saveConfig(config);
			const ctx = readText(paths.context());
			// moving between the global file and per project: apply it now
			if (ctx != null && wasPlugin !== claudeViaPlugin(config))
				doSync(ctx, config, {}, newOpId("projects"));
		}
		const cl = config.claude;
		const viaPlugin = claudeViaPlugin(config);
		const cwd = process.cwd();
		console.log(
			`${c.bold("Claude Code")}  ${cl.mode === "all" ? "every project" : "only chosen projects"}${cl.off.length ? `, except ${cl.off.length} switched off` : ""}`,
		);
		for (const p of cl.on) console.log(`  ${c.green("on ")} ${tildify(p)}`);
		for (const p of cl.off) console.log(`  ${c.dim("off")} ${tildify(p)}`);
		const { rule, folder } = ruleFor(config, cwd);
		console.log(
			`  This folder: ${contextOnFor(config, cwd) ? c.green("on") : c.yellow("off")}${rule ? c.dim(` (rule for ${tildify(folder)})`) : ""}`,
		);
		if (viaPlugin) {
			console.log(
				c.dim(
					"  Claude Code gets your context from the Tell Once plugin at the start of each session, only where it is on.",
				),
			);
			if (pluginInstalled() === false)
				console.log(
					c.yellow(
						"! The Tell Once plugin does not look installed in Claude Code, so Claude sees no context at all now. Install it: /plugin install tellonce@tellonce",
					),
				);
		} else
			console.log(
				c.dim(
					`  Claude Code reads it from ${tildify(targetPath({ tool: "claude" }))}.`,
				),
			);
		console.log(
			c.dim(
				"  Codex and Gemini have no per-project switch: turn them on or off with `tellonce targets`.",
			),
		);
	},

	session({ args, flags }) {
		const action = args[0] || "status";
		const id =
			typeof flags.session === "string" && /^[\w-]{1,100}$/.test(flags.session)
				? flags.session
				: null;
		if (!["on", "off", "status"].includes(action))
			throw new UserError(
				"Usage: tellonce session on|off|status --session <id>",
			);
		if (!id)
			throw new UserError(
				"Pass --session <id> (the Claude Code plugin does this for you with /tellonce:context). To start a session without your context: TELLONCE=off claude",
			);
		if (action !== "status") setSessionOff(id, action === "off");
		const off = sessionOff(id);
		console.log(
			off
				? `Context is off for session ${id}. It will not be loaded again in this session (also after /clear or /compact).`
				: `Context is on for session ${id}.`,
		);
	},

	targets({ args }) {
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
						`Turned off. Its file still has your context; run \`tellonce unsync\` first if you want it removed.`,
					),
				);
		} else if (action)
			throw new UserError("Usage: tellonce targets [enable|disable <tool>]");
		for (const t of config.targets)
			console.log(
				`  ${t.enabled ? c.green("on ") : c.dim("off")} ${t.tool.padEnd(8)} ${tildify(targetPath(t))}`,
			);
	},

	edit() {
		const { file } = requireContext();
		const editor = process.env.VISUAL || process.env.EDITOR;
		let r;
		if (editor)
			r = spawnSync(`${editor} "${file}"`, { stdio: "inherit", shell: true });
		else if (process.platform === "darwin")
			r = spawnSync("open", ["-t", file], { stdio: "inherit" });
		else if (process.platform === "win32")
			r = spawnSync("notepad", [file], { stdio: "inherit" });
		else r = spawnSync("xdg-open", [file], { stdio: "inherit" });
		if (!r || r.error || r.status !== 0)
			console.log(`Open this file in any editor: ${file}`);
	},
};

function copyToClipboard(text) {
	/** @type {Array<[string, string[]]>} */
	const tries =
		process.platform === "darwin"
			? [["pbcopy", []]]
			: process.platform === "win32"
				? [["clip", []]]
				: [
						["wl-copy", []],
						["xclip", ["-selection", "clipboard"]],
						["xsel", ["--clipboard", "--input"]],
					];
	for (const [cmd, a] of tries) {
		const r = spawnSync(cmd, a, { input: text });
		if (!r.error && r.status === 0) return true;
	}
	return false;
}

const MUTATING = new Set([
	"init",
	"import",
	"sync",
	"unsync",
	"restore",
	"add",
	"replace",
	"remove",
	"targets",
	"private",
	"projects",
	"session",
]);

export function main(argv) {
	const { args, flags } = parseArgs(argv);
	let cmd = args.shift() || "help";
	if (flags.help) cmd = "help";
	if (flags.version) cmd = "version";
	if (cmd === "--version") cmd = "version";
	const fn = Object.hasOwn(commands, cmd) ? commands[cmd] : null;
	if (!fn) {
		console.error(
			c.red(`Unknown command "${cmd}".`) + ` Run ${c.bold("tellonce help")}.`,
		);
		process.exitCode = 2;
		return;
	}
	try {
		fs.mkdirSync(tlHome(), { recursive: true, mode: 0o700 });
		if (
			((cmd === "init" || cmd === "import") &&
				[...args, ...(flags.import || [])].includes("-")) ||
			(cmd === "add" && flags.stdin)
		)
			stdinText();
		if (MUTATING.has(cmd)) withLock(() => fn({ args, flags }));
		else fn({ args, flags });
	} catch (e) {
		if (e instanceof UserError) {
			console.error(c.red(e.message));
			process.exitCode = 1;
		} else {
			console.error(c.red(`Unexpected error: ${e.message}`));
			console.error(
				c.dim(
					"Nothing was half-written: Tell Once writes files atomically and backs them up first. Run with TELLONCE_DEBUG=1 for details.",
				),
			);
			if (process.env.TELLONCE_DEBUG) console.error(e.stack);
			process.exitCode = 70;
		}
	}
}
