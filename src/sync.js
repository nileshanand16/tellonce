import fs from "node:fs";
import path from "node:path";
import { claudeViaPlugin, PROJECT_TOOLS, TOOLS, targetPath } from "./config.js";
import { render } from "./render.js";
import {
	backup,
	exists,
	hash,
	paths,
	readJson,
	readText,
	realTarget,
	samePath,
	saveOriginal,
	tildify,
	UserError,
	writeJson,
	writeText,
} from "./util.js";

export const START = "<!-- tellonce:start -->";
export const END = "<!-- tellonce:end -->";

/** Whether a tool file already holds a Tell Once block. */
export function hasBlock(text) {
	return text.includes(START);
}
const NOTE =
	"<!-- Managed by Tell Once. Edit ~/.tellonce/context.md and run `tellonce sync`. Changes made here are overwritten. -->";
const CURSOR_FRONT =
	"---\ndescription: Personal context from Tell Once (who I am, my rules, projects, decisions)\nalwaysApply: true\n---\n";

export function block(body) {
	return `${START}\n${NOTE}\n\n${body.trim()}\n\n${END}`;
}

function count(hay, needle) {
	return hay.split(needle).length - 1;
}

/** Throws if a file has a damaged or repeated Tell Once block; never guesses. */
export function assertMarkers(text, file = "file") {
	const s = count(text, START);
	const e = count(text, END);
	if (s === 0 && e === 0) return false;
	if (s === 1 && e === 1 && text.indexOf(START) < text.indexOf(END))
		return true;
	throw new UserError(
		`${tildify(file)} has a damaged Tell Once block (${s} start and ${e} end markers). Nothing was changed. ` +
			`Fix it by hand: keep one "${START}" ... "${END}" pair, or delete both lines and the text between them.`,
	);
}

/** Insert or replace the managed block in an existing file's text. */
export function upsertBlock(existing, body, file) {
	const eol = existing?.includes("\r\n") ? "\r\n" : "\n";
	const b = block(body).replace(/\n/g, eol);
	if (existing == null || !existing.trim()) return b + eol;
	if (assertMarkers(existing, file)) {
		const s = existing.indexOf(START);
		const e = existing.indexOf(END) + END.length;
		return existing.slice(0, s) + b + existing.slice(e);
	}
	// new block goes first; the user's own content stays below it
	return `${b}${eol}${eol}${existing.replace(/^(\r?\n)+/, "")}`;
}

export function removeBlock(existing, file) {
	if (!assertMarkers(existing, file)) return existing;
	const s = existing.indexOf(START);
	const e = existing.indexOf(END) + END.length;
	return (existing.slice(0, s) + existing.slice(e)).replace(/^(\r?\n)+/, "");
}

function cursorFile(body) {
	return `${CURSOR_FRONT}\n${block(body)}\n`;
}

function isLink(p) {
	try {
		return fs.lstatSync(p).isSymbolicLink();
	} catch {
		return false;
	}
}

/**
 * Project files come from repos you may not control, so no symlinks anywhere on the
 * path (.cursor, .cursor/rules, the file, .git/info/exclude): a link could point
 * at any file on the machine.
 */
function linkOnPath(dir, rel) {
	let cur = dir;
	for (const part of rel.split("/")) {
		cur = path.join(cur, part);
		if (isLink(cur)) return cur;
	}
	return null;
}

/** Keep a project-level file out of git without touching the shared .gitignore. */
function gitExclude(projectDir, rel, add = true) {
	const gitDir = path.join(projectDir, ".git");
	try {
		if (isLink(gitDir) || !fs.statSync(gitDir).isDirectory()) return false; // worktree/submodule: .git is a file
	} catch {
		return false;
	}
	if (linkOnPath(projectDir, ".git/info/exclude")) return false;
	const ex = path.join(gitDir, "info", "exclude");
	const cur = readText(ex, "");
	const lines = cur.split(/\r?\n/);
	// the file, and the temp file a crash between write and rename could leave next to it
	const patterns = [rel, `${rel}.tellonce-*.tmp`];
	if (add) {
		const missing = patterns.filter((p) => !lines.includes(p));
		if (!missing.length) return true;
		const sep = cur && !cur.endsWith("\n") ? "\n" : "";
		writeText(ex, `${cur}${sep}${missing.join("\n")}\n`);
	} else if (patterns.some((p) => lines.includes(p))) {
		writeText(ex, lines.filter((l) => !patterns.includes(l)).join("\n"));
	}
	return true;
}

/*
 * state.json
 *   originals: { [realPath]: path in ~/.tellonce/originals | null }  the file before Tell Once first wrote it (null = did not exist)
 *   replaced:  { [realPath]: true }  the whole file was replaced by our block (it had been imported)
 * Saved after every single write, so a failure half way never loses track.
 */
function loadState() {
	const s = readJson(paths.state(), {});
	s.originals = s.originals || {};
	s.replaced = s.replaced || {};
	return s;
}

function importEntry(config, file) {
	return (config.imported || []).find(
		(e) => e && typeof e === "object" && samePath(e.file, file),
	);
}

/**
 * The import list with `file` registered as imported with this exact content.
 * @param {Array<{file: string, hash: string}>} imported
 * @param {string} file
 * @param {string} text
 */
function reimport(imported, file, text) {
	return [
		...(imported || []).filter((e) => !(e && samePath(e.file, file))),
		{ file, hash: hash(text) },
	];
}

/**
 * Plan (and optionally apply) a sync. Mutates config.imported (entries are used up once
 * the file has been replaced); the caller saves the config.
 * @returns {{ results: Array<{tool,label,file,status,error?}>, redactions, lines, text, configChanged }}
 */
export function sync(
	source,
	config,
	{ dryRun = false, projectDirs = [], op = "sync" } = {},
) {
	const { text: body, redactions, lines } = render(source);
	const results = [];
	// Per-project mode: Claude Code reads ~/.claude/CLAUDE.md in every project, so the
	// context leaves that file and the plugin hands it over per project instead.
	const viaPlugin = claudeViaPlugin(config);
	let configChanged = false;
	if (viaPlugin) {
		const cleaned = unsync(config, {
			dryRun,
			op,
			only: ["claude"],
			projects: false,
		});
		const stuck = cleaned.find((r) => r.error);
		// left in the global file, the context would reach every project, also the ones switched off
		if (stuck && !dryRun)
			throw new UserError(
				`Your context is still in ${tildify(stuck.file)}, which Claude Code reads in every project: ${stuck.error} Fix that file, then run the command again.`,
			);
		for (const r of cleaned) results.push({ ...r, tool: "claude" });
		configChanged = cleaned.some((r) => r.restored);
	} else if (!dryRun) removeFullContextCopy();
	const state = loadState();

	const write = (file, after) => {
		const real = realTarget(file);
		try {
			backup(file, op);
			if (!(real in state.originals)) {
				state.originals[real] = saveOriginal(file);
				writeJson(paths.state(), state);
			}
		} catch (e) {
			if (e instanceof UserError) throw e;
			// no backup, no write: this file is reported as skipped and the others still sync
			throw new UserError(
				`Could not back up ${tildify(file)} (${e.code || e.message}), so Tell Once left it alone.`,
			);
		}
		writeText(file, after);
	};

	for (const t of config.targets.filter((x) => x.enabled)) {
		const file = targetPath(t);
		const label = TOOLS[t.tool]?.label || t.tool;
		if (viaPlugin && t.tool === "claude") {
			results.push({
				tool: t.tool,
				label,
				file,
				status: "per project, through the Claude Code plugin",
			});
			continue;
		}
		try {
			const before = readText(file);
			const hasBlock = before != null && assertMarkers(before, file);
			// A file whose content was imported into context.md is replaced on its first sync
			// (the original is kept), so the AI does not read everything twice. Only if the file
			// is still exactly what was imported: anything added since then is kept.
			const entry = importEntry(config, file);
			const replace =
				!!entry && before != null && !hasBlock && hash(before) === entry.hash;
			const after = replace
				? `${block(body)}\n`
				: upsertBlock(before, body, file);
			const status =
				before == null
					? "created"
					: replace
						? "replaced (it was imported; original kept for unsync)"
						: !hasBlock && before.trim()
							? "added (your existing text kept below)"
							: "updated";
			// used up, never replace again; only once the file really has the block, so a
			// write that fails (read-only file, disk full) can still replace it next time
			const usedUp =
				!!entry &&
				!dryRun &&
				(replace || hasBlock || hash(before ?? "") !== entry.hash);
			const useUp = () => {
				if (!usedUp) return;
				config.imported = config.imported.filter((e) => e !== entry);
				configChanged = true;
			};
			if (before === after) {
				useUp();
				results.push({ tool: t.tool, label, file, status: "unchanged" });
				continue;
			}
			if (!dryRun) {
				write(file, after);
				if (replace) state.replaced[realTarget(file)] = true;
				writeJson(paths.state(), state);
			}
			useUp();
			results.push({ tool: t.tool, label, file, status });
		} catch (e) {
			if (!(e instanceof UserError)) throw e;
			results.push({
				tool: t.tool,
				label,
				file,
				status: "skipped",
				error: e.message,
			});
		}
	}

	for (const dir of projectDirs) {
		for (const [tool, t] of Object.entries(PROJECT_TOOLS)) {
			const file = path.join(dir, t.file);
			const label = `${t.label} (${path.basename(dir)})`;
			try {
				const link = linkOnPath(dir, t.file);
				if (link)
					throw new UserError(
						`${tildify(link)} is a symlink. Tell Once does not write through links in project folders.`,
					);
				const before = readText(file);
				if (before != null && !before.includes(START))
					throw new UserError(
						`${tildify(file)} exists and was not made by Tell Once. Nothing was changed.`,
					);
				const after =
					before != null && assertMarkers(before, file)
						? upsertBlock(before, body, file)
						: cursorFile(body);
				if (before === after) {
					results.push({ tool, label, file, status: "unchanged" });
					continue;
				}
				if (!dryRun) {
					write(file, after);
					gitExclude(dir, t.file, true);
					writeJson(paths.state(), state);
				}
				results.push({
					tool,
					label,
					file,
					status: before == null ? "created" : "updated",
				});
			} catch (e) {
				if (!(e instanceof UserError)) throw e;
				results.push({
					tool,
					label,
					file,
					status: "skipped",
					error: e.message,
				});
			}
		}
	}

	if (!dryRun) {
		state.lastSync = new Date().toISOString();
		state.lastSyncHash = results.some((r) => r.status === "skipped")
			? null
			: hash(source);
		writeJson(paths.state(), state);
	}
	return { results, redactions, lines, text: body, configChanged };
}

/**
 * Take Tell Once out of every tool: remove the managed block, put back files that
 * were replaced on import, delete files Tell Once created. Never writes an empty
 * file over content it cannot account for.
 */
export function unsync(
	config,
	{ dryRun = false, op = "unsync", only = null, projects = true } = {},
) {
	const state = loadState();
	const results = [];
	const files = config.targets
		.filter((t) => !only || only.includes(t.tool))
		.map((t) => ({
			file: targetPath(t),
			label: TOOLS[t.tool]?.label || t.tool,
		}));
	for (const dir of projects ? config.projects : []) {
		for (const t of Object.values(PROJECT_TOOLS))
			files.push({
				file: path.join(dir, t.file),
				label: `${t.label} (${path.basename(dir)})`,
				project: dir,
				rel: t.file,
			});
	}
	for (const f of files) {
		try {
			if (f.project && linkOnPath(f.project, f.rel)) continue; // never follow links in project folders
			const before = readText(f.file);
			if (before == null || !before.includes(START)) continue;
			const real = realTarget(f.file);
			const after = removeBlock(before, f.file);
			const original = state.originals[real];
			let status;
			let next = after;
			let del = false;

			if (f.project) {
				const rest = after
					.replace(/\r\n/g, "\n")
					.replace(CURSOR_FRONT, "")
					.trim();
				if (!rest) {
					del = true;
					status = "deleted (Tell Once made it)";
				} else status = "block removed, your own text kept";
			} else if (state.replaced[real] && !after.trim()) {
				if (!original || !exists(original)) {
					results.push({
						label: f.label,
						file: f.file,
						status: "skipped",
						error:
							"the original copy is missing, so the file was left as it is. Look in ~/.tellonce/backups.",
					});
					continue;
				}
				next = readText(original);
				status = "restored to how it was before Tell Once";
				// its text is still in context.md: the next sync replaces it again while it is untouched
				if (!dryRun) config.imported = reimport(config.imported, f.file, next);
			} else if (original === null && !after.trim()) {
				del = true;
				status = "deleted (Tell Once created it)";
			} else {
				status = after.trim()
					? "block removed, your own text kept"
					: "block removed (file is now empty)";
			}

			if (!dryRun) {
				backup(f.file, op);
				if (del) {
					fs.unlinkSync(f.project ? f.file : real);
					if (f.project) gitExclude(f.project, f.rel, false);
				} else writeText(f.file, next);
				delete state.replaced[real];
				delete state.originals[real];
				writeJson(paths.state(), state);
			}
			// restored: the import list changed, so the caller saves the config
			results.push({
				label: f.label,
				file: f.file,
				status,
				restored: next !== after,
			});
		} catch (e) {
			if (!(e instanceof UserError)) throw e;
			results.push({
				label: f.label,
				file: f.file,
				status: "skipped",
				error: e.message,
			});
		}
	}
	if (!dryRun) {
		delete state.lastSyncHash;
		writeJson(paths.state(), state);
		if (!only) removeFullContextCopy();
	}
	return results;
}

/**
 * Delete the full context copy the plugin hook writes when the context is too long
 * for a session start. It holds personal context, so it must not outlive its use.
 */
export function removeFullContextCopy() {
	try {
		fs.rmSync(paths.claudeContext(), { force: true });
	} catch {
		// best effort (a Windows lock, say): never fail a sync or an undo over it
	}
}

export function needsSync(source) {
	const state = readJson(paths.state(), {});
	return state.lastSyncHash !== hash(source);
}
