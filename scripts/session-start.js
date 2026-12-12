#!/usr/bin/env node
// SessionStart hook: tells Claude that onecontext is active and how to save facts.
// Must never fail or block a session, so every error is swallowed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'bin', 'onecontext');

try {
  const { paths, readText } = await import('../src/util.js');
  const { privateStatus } = await import('../src/privacy.js');
  const { needsSync } = await import('../src/sync.js');
  const { check } = await import('../src/check.js');
  const { loadConfig } = await import('../src/config.js');

  const text = readText(paths.context());
  const lines = [];
  if (text == null) {
    lines.push(`onecontext plugin is installed but has no context file yet. If the user asks about it, suggest running: "${cli}" init`);
  } else {
    const ps = privateStatus();
    lines.push('onecontext is active: the user keeps one context file that syncs to all their AI tools.');
    lines.push(`CLI: "${cli}" (also on PATH as \`onecontext\`).`);
    if (ps.on) {
      lines.push(`PRIVATE MODE IS ON until ${ps.until}. This session is off the record: do not offer to save anything to the context.`);
    } else {
      lines.push(
        'When the user states a lasting fact or preference about themselves, how they work, a project, or a decision (for example "no dashes in my writing"), use the onecontext:capture skill: ask "Save to your context?" with Yes / No / Edit before saving. Never save without a yes. Do not offer for one-off task details.'
      );
    }
    const config = loadConfig();
    const { findings } = check(text, { maxLines: config.maxLines });
    const n = (t) => findings.filter((f) => f.type === t).length;
    const issues = [];
    if (n('secret')) issues.push(`${n('secret')} secret(s)`);
    if (n('stale')) issues.push(`${n('stale')} stale item(s)`);
    if (n('conflict')) issues.push(`${n('conflict')} possible conflict(s)`);
    if (n('length')) issues.push('file too long');
    if (issues.length) lines.push(`Context health: ${issues.join(', ')}. Mention this once, briefly, only if relevant; \`onecontext check\` shows details.`);
    if (needsSync(text)) lines.push('The context file has changes that are not synced yet (`onecontext sync`).');
  }
  process.stdout.write(lines.join('\n') + '\n');
} catch {
  // stay silent
}
