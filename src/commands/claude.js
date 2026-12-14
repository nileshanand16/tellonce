// Where Claude Code uses the context: projects, session.
import fs from "node:fs";
import path from "node:path";
import {
	claudeViaPlugin,
	contextOnFor,
	loadConfig,
	pluginInstalled,
	ruleFor,
	saveConfig,
	targetPath,
} from "../config.js";
import { SESSION_ID, sessionOff, setSessionOff } from "../sessions.js";
import {
	exists,
	expandHome,
	newOpId,
	paths,
	readText,
	samePath,
	tildify,
	UserError,
} from "../util.js";
import { c } from "./output.js";
import { doSync } from "./shared.js";

function folderArg(dirArg) {
	const d = path.resolve(expandHome(dirArg || process.cwd()));
	if (!exists(d) || !fs.statSync(d).isDirectory())
		throw new UserError(`${dirArg || d} is not a folder.`);
	return d;
}

/** Apply a `projects` action to config.claude. Returns false when there was no action. */
function applyProjectsAction(config, action, dirArg) {
	const s = config.claude;
	if (action === "all" || action === "chosen") {
		s.mode = action;
	} else if (action === "on" || action === "off") {
		const d = folderArg(dirArg);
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
	return !!action;
}

function printProjects(config) {
	const cl = config.claude;
	const cwd = process.cwd();
	const except = cl.off.length ? `, except ${cl.off.length} switched off` : "";
	console.log(
		`${c.bold("Claude Code")}  ${cl.mode === "all" ? "every project" : "only chosen projects"}${except}`,
	);
	for (const p of cl.on) console.log(`  ${c.green("on ")} ${tildify(p)}`);
	for (const p of cl.off) console.log(`  ${c.dim("off")} ${tildify(p)}`);
	const { rule, folder } = ruleFor(config, cwd);
	console.log(
		`  This folder: ${contextOnFor(config, cwd) ? c.green("on") : c.yellow("off")}${rule ? c.dim(` (rule for ${tildify(folder)})`) : ""}`,
	);
	if (claudeViaPlugin(config)) {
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
}

function projects({ args }) {
	const config = loadConfig();
	const [action, dirArg] = args;
	const wasPlugin = claudeViaPlugin(config);
	if (applyProjectsAction(config, action, dirArg)) {
		// without the plugin nothing would hand the context over per project, so Claude
		// would lose it everywhere, not only in the folder being switched off
		if (!wasPlugin && claudeViaPlugin(config) && pluginInstalled() === false)
			throw new UserError(
				"Choosing projects for Claude Code needs the Tell Once plugin, which does not look installed. Without it Claude would get your context in no project at all. In Claude Code run /plugin marketplace add nileshanand16/tellonce and /plugin install tellonce@tellonce, then run this again. Nothing was changed.",
			);
		const ctx = readText(paths.context());
		// moving between the global file and per project: apply it first, and save the
		// new mode only when that worked
		if (ctx != null && wasPlugin !== claudeViaPlugin(config))
			doSync(ctx, config, {}, newOpId("projects"));
		saveConfig(config);
	}
	printProjects(config);
}

function session({ args, flags }) {
	const action = args[0] || "status";
	const id =
		typeof flags.session === "string" && SESSION_ID.test(flags.session)
			? flags.session
			: null;
	if (!["on", "off", "status"].includes(action))
		throw new UserError("Usage: tellonce session on|off|status --session <id>");
	if (!id)
		throw new UserError(
			"Pass --session <id> (the Claude Code plugin does this for you with /tellonce:context). To start a session without your context: TELLONCE=off claude",
		);
	if (action !== "status") setSessionOff(id, action === "off");
	console.log(
		sessionOff(id)
			? `Context is off for session ${id}. It will not be loaded again in this session (also after /clear or /compact).`
			: `Context is on for session ${id}.`,
	);
}

export const claudeCommands = {
	projects: { run: projects, mutating: true, syncs: true },
	session: { run: session, mutating: true },
};
