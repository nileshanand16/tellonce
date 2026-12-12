#!/usr/bin/env node
// SessionStart hook: tells Claude that Tell Once is active, gives it this session's id
// (needed for per-session private mode), and flags health issues.
// It must never fail or block a session, so every error is swallowed and it exits 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'bin', 'tellonce');

function readStdin() {
  try {
    if (process.stdin.isTTY) return {};
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

try {
  const input = readStdin();
  const session = typeof input.session_id === 'string' && /^[\w-]{1,100}$/.test(input.session_id) ? input.session_id : null;
  const { paths, readText } = await import('../src/util.js');
  const { privateStatus } = await import('../src/privacy.js');
  const { needsSync } = await import('../src/sync.js');
  const { check } = await import('../src/check.js');
  const { loadConfig } = await import('../src/config.js');

  const text = readText(paths.context());
  const out = [];
  if (text == null) {
    out.push(`Tell Once plugin is installed but not set up. If the user asks about it, suggest running: tellonce init`);
  } else {
    out.push('Tell Once is active: the user keeps one context file (~/.tellonce/context.md) that syncs to all their AI tools.');
    out.push(`CLI: \`tellonce\` (if not on PATH: "${cli}").${session ? ` This session's id: ${session}. Always pass --session ${session} to tellonce add, replace and private.` : ''}`);
    const ps = privateStatus(session || undefined);
    if (ps.on) {
      out.push(`PRIVATE MODE IS ON (${ps.scope === 'all' ? 'everywhere' : 'this session'}) until ${ps.until}. This session is off the record: do not offer to save anything.`);
    } else {
      out.push(
        'When the user states a lasting fact or preference about themselves, how they work, a project, or a decision, use the tellonce:capture skill: ask "Save to your context?" (Yes / No / Edit) before saving. Never save without an explicit yes. Do not offer for one-off task details.'
      );
    }
    const config = loadConfig();
    const { findings } = check(text, { maxLines: config.maxLines, maxTokens: config.maxTokens, dateOrder: config.dateOrder });
    const n = (t) => findings.filter((f) => f.type === t).length;
    const issues = [];
    if (n('secret')) issues.push(`${n('secret')} secret(s)`);
    if (n('stale')) issues.push(`${n('stale')} stale item(s)`);
    if (n('conflict')) issues.push(`${n('conflict')} possible conflict(s)`);
    if (n('length')) issues.push('file too long');
    if (issues.length) out.push(`Context health: ${issues.join(', ')}. Mention it once, briefly, only if relevant (\`tellonce check\` shows details).`);
    if (needsSync(text)) out.push('The context file has changes that are not synced to the tools yet (`tellonce sync`).');
  }
  process.stdout.write(out.join('\n') + '\n');
} catch {
  // stay silent: a broken hook must never break the session
}
process.exit(0);
