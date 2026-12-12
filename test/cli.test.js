import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'tellonce');
const HOOK = path.join(ROOT, 'scripts', 'session-start.js');

function sandbox({ tools = ['.claude', '.codex'] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tl-')));
  const home = path.join(root, 'home');
  for (const t of tools) fs.mkdirSync(path.join(home, t), { recursive: true });
  const env = { ...process.env, TELLONCE_HOME: path.join(root, 'tl'), TELLONCE_USER_HOME: home, NO_COLOR: '1', TELLONCE_TODAY: '2026-12-13' };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
  delete env.TELLONCE_SESSION;
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: 'utf8' });
  const p = (...x) => path.join(home, ...x);
  const read = (...x) => fs.readFileSync(p(...x), 'utf8');
  const ctx = () => fs.readFileSync(path.join(root, 'tl', 'context.md'), 'utf8');
  return { root, home, env, run, p, read, ctx };
}

test('init imports existing files, sync writes every tool, no duplication', () => {
  const s = sandbox();
  fs.writeFileSync(s.p('.claude/CLAUDE.md'), '# Style\n- British spelling\n');
  assert.equal(s.run('init').status, 0);
  const r = s.run('add', 'rules', 'No dashes in my writing');
  assert.equal(r.status, 0, r.stderr);
  for (const f of [s.read('.claude/CLAUDE.md'), s.read('.codex/AGENTS.md')]) {
    assert.match(f, /No dashes in my writing/);
    assert.equal(f.split('British spelling').length, 2, 'imported text appears exactly once');
  }
  assert.ok(!fs.existsSync(s.p('.gemini/GEMINI.md')), 'tools that are not installed are not touched');
  assert.match(s.run('init').stdout, /Already set up/);
});

test('unsync puts every file back exactly as it was', () => {
  const s = sandbox({ tools: ['.claude', '.codex', '.gemini'] });
  const original = '# Style\r\n- British spelling\r\n';
  fs.writeFileSync(s.p('.claude/CLAUDE.md'), original);
  s.run('init');
  fs.writeFileSync(s.p('.codex/AGENTS.md'), 'my codex notes\n'); // written after init: not imported
  assert.equal(s.run('sync').status, 0);
  assert.match(s.read('.codex/AGENTS.md'), /my codex notes/);
  assert.ok(fs.existsSync(s.p('.gemini/GEMINI.md')));
  const u = s.run('unsync');
  assert.equal(u.status, 0, u.stderr);
  assert.equal(s.read('.claude/CLAUDE.md'), original, 'imported file restored byte for byte');
  assert.equal(s.read('.codex/AGENTS.md'), 'my codex notes\n', 'user text kept, block removed');
  assert.ok(!fs.existsSync(s.p('.gemini/GEMINI.md')), 'file Tell Once created is deleted');
  assert.match(s.run('unsync').stdout, /Nothing to undo/);
});

test('restore undoes an add, and the undo can be undone', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  s.run('add', 'rules', 'Fact one');
  s.run('add', 'rules', 'Fact two');
  assert.match(s.run('restore').stdout, /1\..*add/);
  assert.equal(s.run('restore', '1').status, 0);
  assert.doesNotMatch(s.ctx(), /Fact two/);
  assert.match(s.ctx(), /Fact one/);
  assert.doesNotMatch(s.read('.claude/CLAUDE.md'), /Fact two/, 'tool files rolled back too');
  assert.equal(s.run('restore', '1').status, 0); // undo the undo
  assert.match(s.ctx(), /Fact two/);
  assert.equal(s.run('restore', '99').status, 1);
});

test('private mode: per session, and everywhere', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  s.run('private', 'on', '--session', 'A');
  let r = s.run('add', 'about', 'Secret fact', '--session', 'A', '--no-sync');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Private mode is on for this session/);
  assert.equal(s.run('add', 'about', 'Other session fact', '--session', 'B', '--no-sync').status, 0);
  s.run('private', 'on', '--all');
  r = s.run('replace', 'Other', 'Another', '--session', 'B');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /everywhere/);
  s.run('private', 'off', '--all');
  assert.equal(s.run('add', 'about', 'Fine fact', '--session', 'A', '--no-sync').status, 0);
  assert.doesNotMatch(s.ctx(), /Secret fact/);
});

test('add refuses secrets, unknown sections and duplicates', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  let r = s.run('add', 'about', 'my password: hunter22');
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr + r.stdout, /hunter22/);
  r = s.run('add', 'rulez', 'x');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown section/);
  s.run('add', 'rules', 'No emojis', '--no-sync');
  assert.match(s.run('add', 'rules', 'no emojis!', '--no-sync').stdout, /Already in your context/);
});

test('replace only touches content lines; dry-run changes nothing', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  s.run('add', 'about', 'I have 4.7 years of experience', '--no-sync');
  const before = s.ctx();
  assert.match(s.run('replace', '4.7 years', '5 years', '--dry-run').stdout, /Would replace 1/);
  assert.equal(s.ctx(), before);
  assert.equal(s.run('replace', '4.7 years', '5 years').status, 0);
  assert.match(s.read('.claude/CLAUDE.md'), /5 years of experience/);
  const r = s.run('replace', 'About me', 'Bio');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /only appears in headings/);
});

test('remove needs exactly one match', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  s.run('add', 'rules', 'Use tabs', '--no-sync');
  s.run('add', 'rules', 'Use TypeScript', '--no-sync');
  assert.match(s.run('remove', 'Use').stderr, /2 lines match/);
  assert.equal(s.run('remove', 'tabs').status, 0);
  assert.doesNotMatch(s.ctx(), /Use tabs/);
});

test('symlinked tool file stays a symlink and its target is updated', { skip: process.platform === 'win32' }, () => {
  const s = sandbox();
  const dot = path.join(s.root, 'dotfiles');
  fs.mkdirSync(dot);
  fs.writeFileSync(path.join(dot, 'CLAUDE.md'), 'mine\n');
  fs.symlinkSync(path.join(dot, 'CLAUDE.md'), s.p('.claude/CLAUDE.md'));
  s.run('init', '--no-discover');
  s.run('add', 'rules', 'Linked fact');
  assert.ok(fs.lstatSync(s.p('.claude/CLAUDE.md')).isSymbolicLink());
  assert.match(fs.readFileSync(path.join(dot, 'CLAUDE.md'), 'utf8'), /Linked fact[\s\S]*mine/);
});

test('a damaged tool file is skipped and left untouched', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  const broken = '<!-- tellonce:start -->\nhalf a block\n';
  fs.writeFileSync(s.p('.claude/CLAUDE.md'), broken);
  const r = s.run('sync');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /damaged/);
  assert.equal(s.read('.claude/CLAUDE.md'), broken);
  assert.match(s.read('.codex/AGENTS.md'), /tellonce:start/, 'other tools still sync');
});

test('Cursor project sync: created, kept out of git, never overwrites foreign files, unsync cleans up', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  s.run('add', 'rules', 'Prefer TypeScript', '--no-sync');
  const proj = path.join(s.root, 'proj');
  fs.mkdirSync(path.join(proj, '.git/info'), { recursive: true });
  assert.equal(s.run('sync', '--project', proj).status, 0);
  const rule = path.join(proj, '.cursor/rules/tellonce.mdc');
  assert.match(fs.readFileSync(rule, 'utf8'), /alwaysApply: true[\s\S]*Prefer TypeScript/);
  const ex = path.join(proj, '.git/info/exclude');
  assert.match(fs.readFileSync(ex, 'utf8'), /\.cursor\/rules\/tellonce\.mdc/);
  s.run('sync'); // remembered project, no duplicate exclude line
  assert.equal(fs.readFileSync(ex, 'utf8').split('tellonce.mdc').length, 2);
  s.run('unsync');
  assert.ok(!fs.existsSync(rule));
  assert.doesNotMatch(fs.readFileSync(ex, 'utf8'), /tellonce/);

  const proj2 = path.join(s.root, 'proj2');
  fs.mkdirSync(path.join(proj2, '.cursor/rules'), { recursive: true });
  fs.writeFileSync(path.join(proj2, '.cursor/rules/tellonce.mdc'), 'someone else');
  assert.equal(s.run('sync', '--project', proj2).status, 1);
  assert.equal(fs.readFileSync(path.join(proj2, '.cursor/rules/tellonce.mdc'), 'utf8'), 'someone else');
});

test('parallel saves from many sessions all land', async () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  const N = 8;
  await Promise.all(
    Array.from({ length: N }, (_, i) =>
      new Promise((res) => spawn(process.execPath, [BIN, 'add', 'rules', `Parallel fact ${i}`], { env: s.env, stdio: 'ignore' }).on('exit', res))
    )
  );
  for (let i = 0; i < N; i++) assert.match(s.ctx(), new RegExp(`Parallel fact ${i}\\b`));
  assert.match(s.read('.claude/CLAUDE.md'), /Parallel fact 7/);
  assert.ok(!fs.existsSync(path.join(s.root, 'tl', '.lock')), 'lock released');
});

test('friendly errors: corrupt config, unknown command, no context', () => {
  const s = sandbox();
  let r = s.run('check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tellonce init/);
  s.run('init', '--no-discover');
  fs.writeFileSync(path.join(s.root, 'tl', 'config.json'), '{ nope');
  r = s.run('sync');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.doesNotMatch(r.stderr, /at .*\.js:\d+/, 'no stack traces');
  assert.equal(s.run('frobnicate').status, 2);
});

test('check --json, status --json, export --short, show --synced', () => {
  const s = sandbox();
  s.run('init', '--no-discover');
  s.run('add', 'about', 'Designer, 5 years', '--no-sync');
  s.run('add', 'projects', 'Portfolio', '--no-sync');
  const j = JSON.parse(s.run('check', '--json').stdout);
  assert.deepEqual(j.findings, []);
  const st = JSON.parse(s.run('status', '--json').stdout);
  assert.equal(st.exists, true);
  assert.equal(st.needsSync, true);
  const ex = s.run('export', '--short').stdout;
  assert.match(ex, /About me:\n- Designer, 5 years/);
  assert.doesNotMatch(ex, /Portfolio/);
  assert.doesNotMatch(s.run('show', '--synced').stdout, /Tell Once: your one context file/);
});

test('respects CLAUDE_CONFIG_DIR', () => {
  const s = sandbox();
  const alt = path.join(s.root, 'alt-claude');
  const env = { ...s.env, CLAUDE_CONFIG_DIR: alt };
  spawnSync(process.execPath, [BIN, 'init', '--no-discover'], { env });
  spawnSync(process.execPath, [BIN, 'add', 'rules', 'Alt fact'], { env });
  assert.match(fs.readFileSync(path.join(alt, 'CLAUDE.md'), 'utf8'), /Alt fact/);
});

test('session-start hook: session id, private notice, never fails', () => {
  const s = sandbox();
  const hook = (input) => spawnSync(process.execPath, [HOOK], { env: s.env, input, encoding: 'utf8' });
  let r = hook('{"session_id":"S1"}');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /not set up/);
  s.run('init', '--no-discover');
  r = hook('{"session_id":"S1"}');
  assert.match(r.stdout, /session's id: S1/);
  assert.match(r.stdout, /Never save without an explicit yes/);
  s.run('private', 'on', '--session', 'S1');
  assert.match(hook('{"session_id":"S1"}').stdout, /PRIVATE MODE IS ON \(this session\)/);
  assert.doesNotMatch(hook('{"session_id":"S2"}').stdout, /PRIVATE/);
  r = hook('not json at all');
  assert.equal(r.status, 0);
  assert.doesNotMatch(hook('{"session_id":"bad id; rm -rf /"}').stdout, /rm -rf/);
  fs.writeFileSync(path.join(s.root, 'tl', 'config.json'), '{ nope');
  assert.equal(hook('{}').status, 0, 'even a broken config must not break the session');
});
