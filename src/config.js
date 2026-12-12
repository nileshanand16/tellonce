import path from "node:path";
import {
	paths,
	readJson,
	writeJson,
	exists,
	homeDir,
	expandHome,
	UserError,
	readText,
	realTarget,
} from "./util.js";

// Global (user-level) files each tool reads in every session.
// Each tool's config folder can be moved with its own env var.
export const TOOLS = {
	claude: {
		label: "Claude Code",
		dir: () => process.env.CLAUDE_CONFIG_DIR || path.join(homeDir(), ".claude"),
		file: "CLAUDE.md",
	},
	codex: {
		label: "Codex",
		dir: () => process.env.CODEX_HOME || path.join(homeDir(), ".codex"),
		file: "AGENTS.md",
	},
	gemini: {
		label: "Gemini CLI",
		dir: () => path.join(homeDir(), ".gemini"),
		file: "GEMINI.md",
	},
};

// Cursor has no global rules file, so it is synced per project.
export const PROJECT_TOOLS = {
	cursor: { label: "Cursor", file: ".cursor/rules/tellonce.mdc" },
};

export function targetPath(t) {
	if (t.path) return path.resolve(expandHome(t.path));
	const def = TOOLS[t.tool];
	return path.join(def.dir(), def.file);
}

export function defaultConfig() {
	const targets = Object.entries(TOOLS).map(([tool, t]) => ({
		tool,
		enabled: tool === "claude" || exists(t.dir()),
	}));
	return {
		version: 1,
		maxLines: 200,
		maxTokens: 4000,
		dateOrder: "dmy",
		targets,
		projects: [],
		imported: [],
		// Where Claude Code gets the context: "all" projects, or only "chosen" ones.
		// on/off: folders switched on or off by hand (a subfolder rule beats its parent's).
		claude: { mode: "all", on: [], off: [] },
	};
}

export function loadConfig() {
	const c = readJson(paths.config(), null);
	const d = defaultConfig();
	if (!c) return d;
	if (typeof c !== "object" || Array.isArray(c))
		throw new UserError(`${paths.config()} must be a JSON object.`);
	const merged = { ...d, ...c };
	// keep targets for tools added in newer versions
	const have = new Set((merged.targets || []).map((t) => t.tool));
	for (const t of d.targets)
		if (!have.has(t.tool)) merged.targets.push({ ...t, enabled: false });
	merged.targets = merged.targets.filter((t) => t && (TOOLS[t.tool] || t.path));
	merged.projects = Array.isArray(merged.projects) ? merged.projects : [];
	merged.imported = Array.isArray(merged.imported) ? merged.imported : [];
	if (!["dmy", "mdy"].includes(merged.dateOrder)) merged.dateOrder = "dmy";
	const cl =
		merged.claude && typeof merged.claude === "object" ? merged.claude : {};
	const list = (x) =>
		Array.isArray(x) ? x.filter((p) => typeof p === "string" && p) : [];
	merged.claude = {
		mode: cl.mode === "chosen" ? "chosen" : "all",
		on: list(cl.on),
		off: list(cl.off),
	};
	return merged;
}

/**
 * True when Claude Code gets the context through the plugin's SessionStart hook
 * (per project and per session) instead of the global ~/.claude/CLAUDE.md, which
 * Claude Code reads in every project and so cannot be switched per project.
 */
export function claudeViaPlugin(config) {
	return config.claude.mode === "chosen" || config.claude.off.length > 0;
}

function norm(p) {
	const r = realTarget(path.resolve(expandHome(p)));
	return process.platform === "win32" ? r.toLowerCase() : r;
}

function inside(dir, parent) {
	const rel = path.relative(parent, dir);
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Most specific on/off rule for a folder: { rule: "on"|"off"|null, folder } */
export function ruleFor(config, dir) {
	const d = norm(dir);
	let best = { rule: null, folder: null, len: -1 };
	for (const rule of ["on", "off"]) {
		for (const f of config.claude[rule]) {
			const nf = norm(f);
			if (inside(d, nf) && nf.length > best.len)
				best = { rule, folder: f, len: nf.length };
		}
	}
	return { rule: best.rule, folder: best.folder };
}

/** Should a Claude Code session started in `dir` get the context? */
export function contextOnFor(config, dir) {
	const { rule } = ruleFor(config, dir);
	if (rule) return rule === "on";
	return config.claude.mode === "all";
}

/** Best effort: is the Tell Once plugin installed in Claude Code? (null = cannot tell) */
export function pluginInstalled() {
	const file = path.join(
		TOOLS.claude.dir(),
		"plugins",
		"installed_plugins.json",
	);
	const t = readText(file);
	if (t == null) return false;
	try {
		const d = JSON.parse(t);
		return Object.keys(d.plugins || d).some((k) => k.startsWith("tellonce@"));
	} catch {
		return null;
	}
}

export function saveConfig(c) {
	writeJson(paths.config(), c);
}

export function addProject(config, dir) {
	const abs = path.resolve(dir);
	if (!config.projects.includes(abs)) config.projects.push(abs);
	return abs;
}
