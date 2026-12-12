import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export function homeDir() {
  return process.env.ONECONTEXT_USER_HOME || os.homedir();
}

/** Folder that holds context.md, config.json and state. */
export function ocHome() {
  return process.env.ONECONTEXT_HOME || path.join(homeDir(), '.onecontext');
}

export const paths = {
  context: () => path.join(ocHome(), 'context.md'),
  config: () => path.join(ocHome(), 'config.json'),
  state: () => path.join(ocHome(), 'state.json'),
  privateFlag: () => path.join(ocHome(), 'private.json'),
  backups: () => path.join(ocHome(), 'backups'),
};

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return homeDir();
  if (p.startsWith('~/')) return path.join(homeDir(), p.slice(2));
  return p;
}

export function tildify(p) {
  const h = homeDir();
  return p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p;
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
  } catch {
    return fallback;
  }
}

export function writeText(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}

export function readJson(p, fallback) {
  const t = readText(p);
  if (t == null) return fallback;
  try {
    return JSON.parse(t);
  } catch {
    return fallback;
  }
}

export function writeJson(p, data) {
  writeText(p, JSON.stringify(data, null, 2) + '\n');
}

export function hash(text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** "Today" as a Date at local midnight. ONECONTEXT_TODAY=YYYY-MM-DD overrides it (tests). */
export function today() {
  const o = process.env.ONECONTEXT_TODAY;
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

export function backup(file) {
  if (!exists(file)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = file.replace(homeDir(), '').replace(/[\\/]/g, '_').replace(/^_+/, '');
  const dest = path.join(paths.backups(), `${stamp}__${name}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
  return dest;
}
