// "Off the record" mode: while on, nothing gets saved to the context file.
import fs from 'node:fs';
import { paths, readJson, writeJson } from './util.js';

const DEFAULT_HOURS = 12;

export function privateStatus() {
  const p = readJson(paths.privateFlag(), null);
  if (!p) return { on: false };
  if (p.until && new Date(p.until) < new Date()) {
    try {
      fs.unlinkSync(paths.privateFlag());
    } catch {}
    return { on: false };
  }
  return { on: true, since: p.since, until: p.until };
}

export function setPrivate(on, hours = DEFAULT_HOURS) {
  if (on) {
    const now = new Date();
    const until = new Date(now.getTime() + hours * 3600000);
    writeJson(paths.privateFlag(), { since: now.toISOString(), until: until.toISOString() });
    return { on: true, until: until.toISOString() };
  }
  try {
    fs.unlinkSync(paths.privateFlag());
  } catch {}
  return { on: false };
}
