import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BIN = path.resolve('bin/onecontext');

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  const env = { ...process.env, ONECONTEXT_HOME: path.join(root, 'oc'), ONECONTEXT_USER_HOME: home, NO_COLOR: '1' };
  const run = (...args) => spawnSync('node', [BIN, ...args], { env, encoding: 'utf8' });
  return { root, home, run };
}

test('init, add, sync to Claude Code and Codex, replace', () => {
  const { home, run } = sandbox();
  fs.writeFileSync(path.join(home, '.claude/CLAUDE.md'), '# Style\n- British spelling\n');
  assert.equal(run('init').status, 0);
  assert.equal(run('add', 'rules', 'No dashes in my writing').status, 0);
  const claude = fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8');
  const codex = fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8');
  for (const f of [claude, codex]) {
    assert.match(f, /No dashes in my writing/);
    assert.match(f, /British spelling/);
  }
  assert.equal(claude.split('British spelling').length, 2, 'imported text must not appear twice');
  run('replace', 'British', 'American');
  assert.match(fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8'), /American spelling/);
});

test('private mode blocks saving', () => {
  const { run } = sandbox();
  run('init', '--no-discover');
  run('private', 'on');
  const r = run('add', 'about', 'Secret fact');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Private mode is on/);
  run('private', 'off');
  assert.equal(run('add', 'about', 'Fine fact', '--no-sync').status, 0);
});

test('add refuses secrets', () => {
  const { run } = sandbox();
  run('init', '--no-discover');
  const r = run('add', 'about', 'my password: hunter22');
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /hunter22/);
});

test('project sync writes a Cursor rule and keeps it out of git', () => {
  const { root, run } = sandbox();
  run('init', '--no-discover');
  run('add', 'rules', 'Prefer TypeScript', '--no-sync');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(path.join(proj, '.git/info'), { recursive: true });
  assert.equal(run('sync', '--project', proj).status, 0);
  const rule = fs.readFileSync(path.join(proj, '.cursor/rules/onecontext.mdc'), 'utf8');
  assert.match(rule, /alwaysApply: true/);
  assert.match(rule, /Prefer TypeScript/);
  assert.match(fs.readFileSync(path.join(proj, '.git/info/exclude'), 'utf8'), /\.cursor\/rules\/onecontext\.mdc/);
});
