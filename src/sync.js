import fs from 'node:fs';
import path from 'node:path';
import { render } from './render.js';
import { TOOLS, PROJECT_TOOLS, targetPath } from './config.js';
import { readText, writeText, backup, exists, hash, paths, readJson, writeJson, realTarget, UserError, tildify } from './util.js';

export const START = '<!-- tellonce:start -->';
export const END = '<!-- tellonce:end -->';
const NOTE = '<!-- Managed by Tell Once. Edit ~/.tellonce/context.md and run `tellonce sync`. Changes made here are overwritten. -->';

export function block(body) {
  return `${START}\n${NOTE}\n\n${body.trim()}\n\n${END}`;
}

function count(hay, needle) {
  return hay.split(needle).length - 1;
}

/** Throws if a file has a damaged or repeated tellonce block; never guesses. */
export function assertMarkers(text, file = 'file') {
  const s = count(text, START);
  const e = count(text, END);
  if (s === 0 && e === 0) return false;
  if (s === 1 && e === 1 && text.indexOf(START) < text.indexOf(END)) return true;
  throw new UserError(
    `${tildify(file)} has a damaged Tell Once block (${s} start and ${e} end markers). Nothing was changed. ` +
      `Fix it by hand: keep one "${START}" ... "${END}" pair, or delete both lines and the text between them.`
  );
}

/** Insert or replace the managed block in an existing file's text. */
export function upsertBlock(existing, body, file) {
  const eol = existing && existing.includes('\r\n') ? '\r\n' : '\n';
  const b = block(body).replace(/\n/g, eol);
  if (existing == null || !existing.trim()) return b + eol;
  if (assertMarkers(existing, file)) {
    const s = existing.indexOf(START);
    const e = existing.indexOf(END) + END.length;
    return existing.slice(0, s) + b + existing.slice(e);
  }
  // new block goes first; the user's own content stays below it
  return `${b}${eol}${eol}${existing.replace(/^(\r?\n)+/, '')}`;
}

export function removeBlock(existing, file) {
  if (!assertMarkers(existing, file)) return existing;
  const s = existing.indexOf(START);
  const e = existing.indexOf(END) + END.length;
  return (existing.slice(0, s) + existing.slice(e)).replace(/^(\r?\n)+/, '');
}

function cursorFile(body) {
  return `---\ndescription: Personal context from Tell Once (who I am, my rules, projects, decisions)\nalwaysApply: true\n---\n\n${block(body)}\n`;
}

/** Keep a project-level file out of git without touching the shared .gitignore. */
function gitExclude(projectDir, rel, add = true) {
  const gitDir = path.join(projectDir, '.git');
  try {
    if (!fs.statSync(gitDir).isDirectory()) return false; // worktree or submodule: .git is a file
  } catch {
    return false;
  }
  const ex = path.join(gitDir, 'info', 'exclude');
  const cur = readText(ex, '');
  const lines = cur.split(/\r?\n/);
  if (add) {
    if (lines.includes(rel)) return true;
    writeText(ex, cur + (cur && !cur.endsWith('\n') ? '\n' : '') + rel + '\n');
  } else if (lines.includes(rel)) {
    writeText(ex, lines.filter((l) => l !== rel).join('\n'));
  }
  return true;
}

function loadState() {
  const s = readJson(paths.state(), {});
  s.originals = s.originals || {}; // file -> backup path of the file before Tell Once first touched it (null = did not exist)
  return s;
}

/**
 * Plan (and optionally apply) a sync.
 * @returns {{ results: Array<{tool,label,file,status}>, redactions, lines, text }}
 */
export function sync(source, config, { dryRun = false, projectDirs = [], op = 'sync' } = {}) {
  const { text: body, redactions, lines } = render(source);
  const results = [];
  const state = loadState();
  const imported = new Set((config.imported || []).map((f) => realTarget(f)));

  const write = (file, after, before) => {
    if (dryRun) return;
    const real = realTarget(file);
    const b = backup(file, op);
    if (!(real in state.originals)) state.originals[real] = b.backup; // null when the file did not exist
    writeText(file, after);
  };

  for (const t of config.targets.filter((x) => x.enabled)) {
    const file = targetPath(t);
    const label = TOOLS[t.tool]?.label || t.tool;
    const before = readText(file);
    let after;
    let status;
    try {
      const hasBlock = before != null && assertMarkers(before, file);
      // A file whose content was imported into context.md is replaced on first sync
      // (backed up first), so the AI does not read everything twice.
      const replace = imported.has(realTarget(file)) && before != null && !hasBlock;
      after = replace ? block(body) + '\n' : upsertBlock(before, body, file);
      status = before == null ? 'created' : replace ? 'replaced (it was imported; old copy backed up)' : !hasBlock && before.trim() ? 'added (your existing text kept below)' : 'updated';
    } catch (e) {
      if (e instanceof UserError) {
        results.push({ tool: t.tool, label, file, status: 'skipped', error: e.message });
        continue;
      }
      throw e;
    }
    if (before === after) {
      results.push({ tool: t.tool, label, file, status: 'unchanged' });
      continue;
    }
    write(file, after);
    results.push({ tool: t.tool, label, file, status });
  }

  for (const dir of projectDirs) {
    for (const [tool, t] of Object.entries(PROJECT_TOOLS)) {
      const file = path.join(dir, t.file);
      const label = `${t.label} (${path.basename(dir)})`;
      const before = readText(file);
      const after = cursorFile(body);
      if (before === after) {
        results.push({ tool, label, file, status: 'unchanged' });
        continue;
      }
      if (before != null && !before.includes(START)) {
        results.push({ tool, label, file, status: 'skipped', error: `${tildify(file)} exists and was not made by Tell Once. Nothing was changed.` });
        continue;
      }
      write(file, after);
      if (!dryRun) gitExclude(dir, t.file, true);
      results.push({ tool, label, file, status: before == null ? 'created' : 'updated' });
    }
  }

  if (!dryRun) {
    state.lastSync = new Date().toISOString();
    state.lastSyncHash = hash(source);
    writeJson(paths.state(), state);
  }
  return { results, redactions, lines, text: body };
}

/**
 * Take Tell Once out of every tool: remove the managed block, put back files
 * that were replaced on import, delete files Tell Once created.
 */
export function unsync(config, { dryRun = false, op = 'unsync' } = {}) {
  const state = loadState();
  const results = [];
  const files = config.targets.map((t) => ({ file: targetPath(t), label: TOOLS[t.tool]?.label || t.tool, project: false }));
  for (const dir of config.projects) {
    for (const t of Object.values(PROJECT_TOOLS)) files.push({ file: path.join(dir, t.file), label: `${t.label} (${path.basename(dir)})`, project: dir, rel: t.file });
  }
  for (const f of files) {
    const before = readText(f.file);
    if (before == null || !before.includes(START)) continue;
    const real = realTarget(f.file);
    const original = state.originals[real];
    let after;
    let status;
    try {
      after = removeBlock(before, f.file);
    } catch (e) {
      results.push({ label: f.label, file: f.file, status: 'skipped', error: e.message });
      continue;
    }
    if (f.project) {
      if (!dryRun) {
        backup(f.file, op);
        fs.unlinkSync(real);
        gitExclude(f.project, f.rel, false);
      }
      results.push({ label: f.label, file: f.file, status: 'deleted (Tell Once made it)' });
      continue;
    }
    if (!after.trim() && original && exists(original)) {
      // the whole file was ours (it had been replaced on import): bring the original back
      after = readText(original);
      status = 'restored to how it was before Tell Once';
    } else if (!after.trim() && original === null) {
      if (!dryRun) {
        backup(f.file, op);
        fs.unlinkSync(real);
      }
      results.push({ label: f.label, file: f.file, status: 'deleted (Tell Once created it)' });
      continue;
    } else {
      status = 'block removed, your own text kept';
    }
    if (!dryRun) {
      backup(f.file, op);
      writeText(f.file, after);
    }
    results.push({ label: f.label, file: f.file, status });
  }
  if (!dryRun) {
    delete state.lastSyncHash;
    writeJson(paths.state(), state);
  }
  return results;
}

export function needsSync(source) {
  const state = readJson(paths.state(), {});
  return state.lastSyncHash !== hash(source);
}
