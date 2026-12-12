import path from "node:path";
import {
	paths,
	readJson,
	writeJson,
	exists,
	homeDir,
	expandHome,
	UserError,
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
	return merged;
}

export function saveConfig(c) {
	writeJson(paths.config(), c);
}

export function addProject(config, dir) {
	const abs = path.resolve(dir);
	if (!config.projects.includes(abs)) config.projects.push(abs);
	return abs;
}
