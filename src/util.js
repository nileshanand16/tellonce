import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export class UserError extends Error {}

export function homeDir() {
  return process.env.TELLONCE_USER_HOME || os.homedir();
}

/** Folder that holds context.md, config.json, state and backups. */
export function tlHome() {
  return process.env.TELLONCE_HOME || path.join(homeDir(), '.tellonce');
}

export const paths = {
  context: () => path.join(tlHome(), 'context.md'),
  config: () => path.join(tlHome(), 'config.json'),
  state: () => path.join(tlHome(), 'state.json'),
  privateFlag: () => path.join(tlHome(), 'private.json'),
  lock: () => path.join(tlHome(), '.lock'),
  backups: () => path.join(tlHome(), 'backups'),
  backupIndex: () => path.join(tlHome(), 'backups', 'index.json'),
};

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return homeDir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(homeDir(), p.slice(2));
  return p;
}

export function tildify(p) {
  const h = homeDir();
  return p === h ? '~' : p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p;
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function readText(p, fallback = null) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return fallback;
    throw new UserError(`Cannot read ${tildify(p)}: ${e.code || e.message}`);
  }
}

/** Follow symlinks so a linked file (e.g. CLAUDE.md in a dotfiles repo) is updated in place. */
export function realTarget(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    // dangling or missing: follow one level of link if it is a link
    try {
      const l = fs.readlinkSync(p);
      return path.resolve(path.dirname(p), l);
    } catch {
      return p;
    }
  }
}

/** Atomic write: temp file in the same folder, then rename. Keeps the file mode and symlinks. */
export function writeText(p, text) {
  const target = realTarget(p);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let mode;
  try {
    mode = fs.statSync(target).mode;
  } catch {}
  const tmp = `${target}.tellonce-${process.pid}-${crypto.randomBytes(3).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
    fs.renameSync(tmp, target);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw new UserError(`Cannot write ${tildify(p)}: ${e.code || e.message}`);
  }
}

export function readJson(p, fallback) {
  const t = readText(p);
  if (t == null || !t.trim()) return fallback;
  try {
    return JSON.parse(t);
  } catch {
    throw new UserError(`${tildify(p)} is not valid JSON. Fix it by hand or delete it.`);
  }
}

export function writeJson(p, data) {
  writeText(p, JSON.stringify(data, null, 2) + '\n');
}

export function hash(text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Rough token estimate (about 4 characters per token for English text). */
export function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

/** "Today" as a Date at local midnight. TELLONCE_TODAY=YYYY-MM-DD overrides it (tests). */
export function today() {
  const o = process.env.TELLONCE_TODAY;
  if (o && /^\d{4}-\d{2}-\d{2}$/.test(o)) {
    const [y, m, d] = o.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

export function isoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Run fn while holding ~/.tellonce/.lock, so two sessions saving at once cannot
 * overwrite each other. A lock older than 30 seconds is treated as stale.
 */
export function withLock(fn) {
  const lock = paths.lock();
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + 10000;
  let fd;
  for (;;) {
    try {
      fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, String(process.pid));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 30000) {
          fs.unlinkSync(lock);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) throw new UserError(`Another tellonce command is running (lock: ${tildify(lock)}). Try again in a moment.`);
      sleep(50);
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.closeSync(fd);
    } catch {}
    try {
      fs.unlinkSync(lock);
    } catch {}
  }
}

/* ---------- backups ---------- */

const KEEP_PER_FILE = 20;

export function newOpId(kind) {
  return `${new Date().toISOString()}#${kind}#${crypto.randomBytes(2).toString('hex')}`;
}

export function backupIndex() {
  return readJson(paths.backupIndex(), []);
}

/**
 * Copy `file` into the backups folder before it is changed.
 * `existed: false` entries record that the file did not exist, so restore deletes it.
 */
export function backup(file, op) {
  const target = realTarget(file);
  const index = backupIndex();
  const entry = { op, file: target, time: new Date().toISOString(), existed: exists(target), backup: null };
  if (entry.existed) {
    const name = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${path.basename(target)}`;
    const dest = path.join(paths.backups(), name);
    fs.mkdirSync(paths.backups(), { recursive: true });
    fs.copyFileSync(target, dest);
    entry.backup = dest;
  }
  index.push(entry);
  // prune old backups per file
  const byFile = index.filter((e) => e.file === target);
  const drop = byFile.slice(0, Math.max(0, byFile.length - KEEP_PER_FILE));
  for (const d of drop) {
    if (d.backup) {
      try {
        fs.unlinkSync(d.backup);
      } catch {}
    }
  }
  const kept = index.filter((e) => !drop.includes(e));
  writeJson(paths.backupIndex(), kept);
  return entry;
}
