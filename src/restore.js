// Undo: put files back the way they were before a Tell Once operation.
import fs from 'node:fs';
import { backupIndex, backup, readText, writeText, exists, newOpId, paths, writeJson, readJson, realTarget } from './util.js';

/** Operations, newest first: [{ op, time, kind, files: [entry] }] */
export function listOps() {
  const groups = new Map();
  for (const e of backupIndex()) {
    if (!groups.has(e.op)) groups.set(e.op, { op: e.op, time: e.time, kind: e.op.split('#')[1] || '?', files: [] });
    groups.get(e.op).files.push(e);
  }
  return [...groups.values()].sort((a, b) => (a.time < b.time ? 1 : -1));
}

/**
 * Restore every file touched by `op` to its state before that operation.
 * The current state is backed up first, so a restore can itself be undone.
 */
export function restoreOp(op, { dryRun = false } = {}) {
  const group = listOps().find((g) => g.op === op);
  if (!group) return [];
  const results = [];
  const undo = newOpId('restore');
  // first entry per file is the state before the op
  const firsts = new Map();
  for (const e of group.files) if (!firsts.has(e.file)) firsts.set(e.file, e);
  for (const e of firsts.values()) {
    if (e.existed) {
      if (!e.backup || !exists(e.backup)) {
        results.push({ file: e.file, status: 'skipped', error: 'backup file is missing' });
        continue;
      }
      if (!dryRun) {
        backup(e.file, undo);
        writeText(e.file, readText(e.backup));
      }
      results.push({ file: e.file, status: 'restored' });
    } else {
      if (exists(e.file)) {
        if (!dryRun) {
          backup(e.file, undo);
          fs.unlinkSync(realTarget(e.file));
        }
        results.push({ file: e.file, status: 'deleted (did not exist before)' });
      } else results.push({ file: e.file, status: 'unchanged' });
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
