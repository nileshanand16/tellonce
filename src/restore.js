// Undo: put files back the way they were before a Tell Once operation.
import fs from "node:fs";
import path from "node:path";
import { loadConfig, PROJECT_TOOLS, targetPath } from "./config.js";
import { hasBlock, removeBlock } from "./sync.js";
import {
	backup,
	backupIndex,
	exists,
	newOpId,
	paths,
	readJson,
	readText,
	realTarget,
	samePath,
	writeJson,
	writeText,
} from "./util.js";

/** Operations, newest first: [{ op, time, kind, files: [entry] }] */
export function listOps() {
	const groups = new Map();
	for (const e of backupIndex()) {
		if (!groups.has(e.op))
			groups.set(e.op, {
				op: e.op,
				time: e.time,
				kind: e.op.split("#")[1] || "?",
				files: [],
			});
		groups.get(e.op).files.push(e);
	}
	return [...groups.values()].sort((a, b) => (a.time < b.time ? 1 : -1));
}

/**
 * Restore every file touched by `op` to its state before that operation.
 * The current state is backed up first, so a restore can itself be undone.
 */
/**
 * Files Tell Once writes: context.md, every tool file and Cursor project files. The backup
 * index is only a JSON file, so restore never trusts it to name anything else.
 */
function managedFile(file) {
	const known = [
		paths.context(),
		...loadConfig().targets.map((t) => targetPath(t)),
	];
	if (known.some((k) => samePath(realTarget(k), file) || samePath(k, file)))
		return true;
	const norm = path.normalize(file);
	return Object.values(PROJECT_TOOLS).some((t) =>
		norm.endsWith(path.sep + path.normalize(t.file)),
	);
}

/** True when `backupFile` sits directly in the backups folder. */
function inBackups(backupFile) {
	return (
		typeof backupFile === "string" &&
		samePath(path.dirname(path.resolve(backupFile)), paths.backups())
	);
}

/** Why an index entry cannot be restored, or null when it is safe. */
function refusal(e) {
	if (typeof e.file !== "string" || !managedFile(e.file))
		return "not a file Tell Once manages";
	if (e.existed && e.backup && !inBackups(e.backup))
		return "its backup is outside the backups folder";
	return null;
}

/** A file Tell Once created, as it should be after the undo: gone, or only the user's own text. */
function undoCreate(e, undo, dryRun) {
	const current = readText(e.file) ?? "";
	const own = hasBlock(current) ? removeBlock(current, e.file) : current;
	const keep = own.trim() && own !== current;
	if (!dryRun) {
		backup(e.file, undo);
		if (keep) writeText(e.file, own);
		else fs.unlinkSync(realTarget(e.file));
	}
	return keep
		? "Tell Once block removed (your own text kept)"
		: "deleted (did not exist before)";
}

export function restoreOp(op, { dryRun = false } = {}) {
	const group = listOps().find((g) => g.op === op);
	if (!group) return [];
	const results = [];
	const undo = newOpId("restore");
	// first entry per file is the state before the op
	const firsts = new Map();
	for (const e of group.files) if (!firsts.has(e.file)) firsts.set(e.file, e);
	for (const e of firsts.values()) {
		const refused = refusal(e);
		if (refused) {
			results.push({ file: e.file, status: "skipped", error: refused });
			continue;
		}
		if (e.existed) {
			if (!e.backup || !exists(e.backup)) {
				results.push({
					file: e.file,
					status: "skipped",
					error: "backup file is missing",
				});
				continue;
			}
			if (!dryRun) {
				backup(e.file, undo);
				writeText(e.file, readText(e.backup));
			}
			results.push({ file: e.file, status: "restored" });
		} else {
			if (exists(e.file))
				results.push({ file: e.file, status: undoCreate(e, undo, dryRun) });
			else results.push({ file: e.file, status: "unchanged" });
		}
	}
	if (!dryRun) {
		// after an undo the tools no longer match context.md, so the next sync must run
		const state = readJson(paths.state(), {});
		delete state.lastSyncHash;
		writeJson(paths.state(), state);
	}
	return results;
}
