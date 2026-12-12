import fs from 'node:fs';
import path from 'node:path';
import { render } from './render.js';
import { TOOLS, PROJECT_TOOLS } from './config.js';
import { expandHome, readText, writeText, backup, exists, hash, paths, readJson, writeJson } from './util.js';

export const START = '<!-- onecontext:start -->';
export const END = '<!-- onecontext:end -->';
const NOTE = '<!-- Managed by onecontext. Edit ~/.onecontext/context.md and run `onecontext sync`. Changes here are overwritten. -->';

export function block(body) {
  return `${START}\n${NOTE}\n\n${body.trim()}\n\n${END}`;
}

/** Insert or replace the managed block in an existing file's text. */
export function upsertBlock(existing, body) {
  const b = block(body);
  if (existing == null || !existing.trim()) return b + '\n';
  const s = existing.indexOf(START);
  const e = existing.indexOf(END);
  if (s !== -1 && e > s) {
    return existing.slice(0, s) + b + existing.slice(e + END.length);
  }
  // new block goes first; the user's own content stays below it
  return `${b}\n\n${existing.replace(/^\n+/, '')}`;
}

export function removeBlock(existing) {
  const s = existing.indexOf(START);
  const e = existing.indexOf(END);
  if (s === -1 || e < s) return existing;
  return (existing.slice(0, s) + existing.slice(e + END.length)).replace(/^\n+/, '');
}

function cursorFile(body) {
  return `---\ndescription: Personal context from onecontext (who I am, my rules, projects, decisions)\nalwaysApply: true\n---\n\n${block(body)}\n`;
}

/** Keep a project-level file out of git without touching the shared .gitignore. */
function gitExclude(projectDir, rel) {
  const gitDir = path.join(projectDir, '.git');
  if (!exists(gitDir) || !fs.statSync(gitDir).isDirectory()) return false;
  const ex = path.join(gitDir, 'info', 'exclude');
  const cur = readText(ex, '');
  if (cur.split('\n').includes(rel)) return true;
  writeText(ex, cur + (cur.endsWith('\n') || !cur ? '' : '\n') + rel + '\n');
  return true;
}

/**
 * Plan (and optionally apply) a sync.
 * @returns {{ results: Array<{tool,label,file,status}>, redactions, lines }}
 */
export function sync(source, config, { dryRun = false, projectDirs = [] } = {}) {
  const { text: body, redactions, lines } = render(source);
  const results = [];

  for (const t of config.targets.filter((x) => x.enabled)) {
    const file = expandHome(t.path);
    const before = readText(file);
    // A file whose content was imported into context.md is replaced on first sync
    // (backed up first), so the AI does not read everything twice.
    const imported = (config.imported || []).includes(file) && before != null && !before.includes(START);
    const after = imported ? block(body) + '\n' : upsertBlock(before, body);
    const label = TOOLS[t.tool]?.label || t.tool;
    if (before === after) {
      results.push({ tool: t.tool, label, file, status: 'unchanged' });
      continue;
    }
    const hadOwnContent = before != null && before.trim() && !before.includes(START);
    if (!dryRun) {
      if (before != null) backup(file);
      writeText(file, after);
    }
    const status = before == null ? 'created' : imported ? 'replaced (it was imported; old copy backed up)' : hadOwnContent ? 'added (your existing text kept below)' : 'updated';
    results.push({ tool: t.tool, label, file, status });
  }

  for (const dir of projectDirs) {
    for (const [tool, t] of Object.entries(PROJECT_TOOLS)) {
      const file = path.join(dir, t.file);
      const before = readText(file);
      const after = cursorFile(body);
      if (before === after) {
        results.push({ tool, label: `${t.label} (${path.basename(dir)})`, file, status: 'unchanged' });
        continue;
      }
      if (!dryRun) {
        if (before != null) backup(file);
        writeText(file, after);
        gitExclude(dir, t.file);
      }
      results.push({ tool, label: `${t.label} (${path.basename(dir)})`, file, status: before == null ? 'created' : 'updated' });
    }
  }

  if (!dryRun) {
    const state = readJson(paths.state(), {});
    state.lastSync = new Date().toISOString();
    state.lastSyncHash = hash(source);
    writeJson(paths.state(), state);
  }
  return { results, redactions, lines };
}

export function needsSync(source) {
  const state = readJson(paths.state(), {});
  return state.lastSyncHash !== hash(source);
}
