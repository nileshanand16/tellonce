// Looking at the context: check, status, show, export.
import { spawnSync } from "node:child_process";
import { check } from "../check.js";
import {
	claudeViaPlugin,
	contextOnFor,
	loadConfig,
	TOOLS,
	targetPath,
} from "../config.js";
import { needsSoloMessage } from "../license.js";
import { privateStatus } from "../privacy.js";
import { render, renderShort } from "../render.js";
import { hasBlock, needsSync } from "../sync.js";
import { exists, paths, readText, tildify, UserError } from "../util.js";
import { c, countLevels, printFindings, VERSION } from "./output.js";
import {
	appsAllowed,
	checkOpts,
	requireContext,
	sessionFlag,
} from "./shared.js";

const DEFAULT_EXPORT_CHARS = 1500;

function runCheck({ flags }) {
	const { text } = requireContext();
	const result = check(text, checkOpts(loadConfig()));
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
}

/** Everything `status` reports, as plain data. */
function gatherStatus(flags) {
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
			synced: hasBlock(readText(f) || ""),
		};
	});
	return {
		file,
		text,
		config,
		targets,
		privacy: privateStatus(sessionFlag(flags)),
		health: text == null ? null : check(text, checkOpts(config)),
	};
}

function statusJson(s) {
	const { file, text, config, targets, privacy, health } = s;
	return {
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
		private: privacy,
		needsSync: text != null && needsSync(text),
		health: health && {
			tokens: health.tokens,
			lines: health.renderedLines,
			findings: health.findings,
		},
	};
}

function targetLine(t) {
	if (!t.enabled)
		return `  ${c.dim("×")} ${t.label.padEnd(12)} ${tildify(t.file)} ${c.dim("off")}`;
	const mark = t.synced ? c.green("✓") : c.yellow("·");
	const state = t.synced ? "synced" : "not synced yet";
	return `  ${mark} ${t.label.padEnd(12)} ${tildify(t.file)} ${c.dim(state)}`;
}

function printHealth(text, health) {
	console.log(
		`${c.bold("Sync")}      ${needsSync(text) ? c.yellow("changes not synced yet: run tellonce sync") : c.green("up to date")}`,
	);
	console.log(
		`${c.bold("Size")}      ${health.renderedLines} lines, about ${health.tokens} tokens per session`,
	);
	const n = countLevels(health.findings);
	console.log(
		`${c.bold("Health")}    ${n.error} to fix, ${n.warn} warnings, ${n.info} notes ${c.dim("(tellonce check)")}`,
	);
}

function printStatus(s) {
	const { file, text, config, targets, privacy, health } = s;
	console.log(
		`${c.bold("Context")}   ${tildify(file)} ${text == null ? c.red("(missing: run tellonce init)") : ""}`,
	);
	for (const t of targets) console.log(targetLine(t));
	for (const p of config.projects) {
		const ok = exists(p);
		console.log(
			`  ${ok ? c.green("✓") : c.yellow("!")} ${"Cursor".padEnd(12)} ${tildify(p)}${ok ? "" : c.dim(" (folder missing)")}`,
		);
	}
	if (claudeViaPlugin(config))
		console.log(
			`${c.bold("Claude")}    per project through the plugin, ${contextOnFor(config, process.cwd()) ? c.green("on") : c.yellow("off")} in this folder ${c.dim("(tellonce projects)")}`,
		);
	const scope = privacy.scope === "all" ? "everywhere" : "this session";
	console.log(
		`${c.bold("Private")}   ${privacy.on ? c.yellow(`on (${scope})`) : "off"}`,
	);
	if (health) printHealth(text, health);
}

function status({ flags }) {
	const s = gatherStatus(flags);
	if (flags.json) console.log(JSON.stringify(statusJson(s), null, 2));
	else printStatus(s);
}

function show({ flags }) {
	const { text } = requireContext();
	process.stdout.write(flags.synced ? render(text).text : text);
}

/**
 * Clipboard commands to try, in order, for this platform.
 * @returns {Array<[string, string[]]>}
 */
function clipboardCommands() {
	if (process.platform === "darwin") return [["pbcopy", []]];
	if (process.platform === "win32") return [["clip", []]];
	return [
		["wl-copy", []],
		["xclip", ["-selection", "clipboard"]],
		["xsel", ["--clipboard", "--input"]],
	];
}

function copyToClipboard(text) {
	return clipboardCommands().some(([cmd, a]) => {
		const r = spawnSync(cmd, a, { input: text });
		return !r.error && r.status === 0;
	});
}

function exportShort({ flags }) {
	const { text } = requireContext();
	if (!appsAllowed())
		throw new UserError(
			needsSoloMessage("The short version for ChatGPT and Claude.ai"),
		);
	const max = Number(flags.max) || DEFAULT_EXPORT_CHARS;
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
}

export const inspectCommands = {
	check: { run: runCheck },
	status: { run: status },
	show: { run: show },
	export: { run: exportShort },
};
