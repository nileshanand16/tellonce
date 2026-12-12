import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, serialize, addBullet, TEMPLATE } from '../src/context.js';
import { scanLine, redactLine } from '../src/secrets.js';
import { render, renderShort } from '../src/render.js';
import { check, parseDates } from '../src/check.js';
import { upsertBlock, removeBlock, START, END } from '../src/sync.js';
import { mergeImport } from '../src/importer.js';

const NOW = new Date(2026, 11, 13);

test('parse and serialize round-trip', () => {
  const t = '# About me\n\n- Designer\n\n# My rules\n\n- No dashes\n';
  assert.equal(serialize(parse(t)), t);
});

test('headings inside code fences are not sections', () => {
  const doc = parse('# Projects\n```\n# not a heading\n```\n');
  assert.equal(doc.sections.length, 1);
});

test('addBullet goes to the right section', () => {
  const doc = parse(TEMPLATE);
  addBullet(doc, 'rules', 'No dashes in my writing');
  const out = serialize(doc);
  assert.match(out, /# My rules\n\n- No dashes in my writing\n/);
});

test('secrets: passwords, keys, phones, emails', () => {
  assert.equal(scanLine('Portfolio password: hunter22')[0].kind, 'secret');
  assert.equal(scanLine('key sk-ant-abcdefghijklmnopqrstuvwxyz123')[0].kind, 'secret');
  assert.equal(scanLine('Call +91 98765 43210')[0].name, 'phone');
  assert.equal(scanLine('Mobile 9876543210')[0].name, 'phone');
  assert.equal(scanLine('me@example.com')[0].name, 'email');
  assert.equal(scanLine('Worked there 2019-2023').length, 0);
  assert.equal(scanLine('20 minutes to under 2 per person, 25-person team').length, 0);
  assert.equal(scanLine('me@example.com <!-- allow -->').length, 0);
  assert.equal(redactLine('password: hunter22').text, 'password: [redacted]');
});

test('render drops private blocks, private sections and comments', () => {
  const src = '# About me\n- Public\n<!-- private -->\n- Secret plan\n<!-- /private -->\n<!-- note -->\n# Job hunt (private)\n- Applying to X\n';
  const { text } = render(src);
  assert.match(text, /Public/);
  assert.doesNotMatch(text, /Secret plan|Applying|note/);
});

test('short export fits the limit and only has about + rules', () => {
  const src = '# About me\n- A\n# My rules\n- B\n# Projects\n- C\n';
  const out = renderShort(src, { max: 100 });
  assert.match(out, /About me:\n- A\nMy rules:\n- B/);
  assert.doesNotMatch(out, /C/);
});

test('dates: yearless past date this year, far-past yearless means next year', () => {
  assert.equal(parseDates('on 27 Nov', NOW)[0].date.getFullYear(), 2026);
  assert.equal(parseDates('on 27 Jan', NOW)[0].date.getFullYear(), 2027);
  assert.equal(parseDates('Mar 2023', NOW).length, 0);
});

test('check: stale, conflict, numbers, secrets, length', () => {
  const src = [
    '# About me',
    '- Okta interview on 27 Nov',
    '- Worked at Acme from 12 Jan 2020',
    '- I have 4.7 years of design experience',
    '- 5 years of design experience',
    '- Portfolio password: hunter22',
    '- Hackathon (until 2026-12-01)',
    '# My rules',
    '- No dashes in my writing',
    '- Use dashes in my writing',
    '- No emojis',
  ].join('\n');
  const { findings } = check(src, { now: NOW, maxLines: 5 });
  const types = findings.map((f) => f.type);
  assert.equal(findings.filter((f) => f.type === 'stale').length, 2); // interview + expired; not the job start date
  assert.equal(findings.filter((f) => f.type === 'conflict').length, 2);
  assert.ok(types.includes('secret'));
  assert.ok(types.includes('length'));
  assert.ok(!findings.some((f) => f.message.includes('hunter22')), 'secret value must be masked');
});

test('sync block: insert, replace, keep user text, remove', () => {
  const first = upsertBlock('# My own notes\n', 'A');
  assert.ok(first.startsWith(START));
  assert.match(first, /# My own notes/);
  const second = upsertBlock(first, 'B');
  assert.match(second, /\nB\n/);
  assert.doesNotMatch(second, /\nA\n/);
  assert.equal(second.split(START).length, 2);
  assert.equal(removeBlock(second).trim(), '# My own notes');
  assert.ok(upsertBlock(null, 'X').includes(END));
});

test('import sorts headings and skips duplicates and managed blocks', () => {
  const doc = parse(TEMPLATE);
  const incoming = `${START}\n- managed line\n${END}\n# Writing style\n- No dashes\n## Who I am\n- Designer\n# Random notes\n- Something\n`;
  const r = mergeImport(doc, incoming, 'test');
  const out = serialize(doc);
  assert.match(out, /# My rules[\s\S]*- No dashes/);
  assert.match(out, /# Imported[\s\S]*- Something/);
  assert.doesNotMatch(out, /managed line/);
  const again = mergeImport(doc, '- No dashes\n', 'test');
  assert.equal(again.added, 0);
  assert.ok(r.added >= 3);
});
