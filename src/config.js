import path from 'node:path';
import { paths, readJson, writeJson, exists, homeDir } from './util.js';

// Global (user-level) files each tool reads on every session.
export const TOOLS = {
  claude: { label: 'Claude Code', file: '~/.claude/CLAUDE.md', detect: '~/.claude' },
  codex: { label: 'Codex', file: '~/.codex/AGENTS.md', detect: '~/.codex' },
  gemini: { label: 'Gemini CLI', file: '~/.gemini/GEMINI.md', detect: '~/.gemini' },
};

// Cursor has no global rules file, so it is synced per project.
export const PROJECT_TOOLS = {
  cursor: { label: 'Cursor', file: '.cursor/rules/onecontext.mdc' },
};

export function defaultConfig() {
  const targets = [];
  for (const [tool, t] of Object.entries(TOOLS)) {
    const dir = t.detect.replace('~', homeDir());
    targets.push({ tool, path: t.file, enabled: exists(dir) || tool === 'claude' });
  }
  return { version: 1, maxLines: 200, targets, projects: [] };
}

export function loadConfig() {
  const c = readJson(paths.config(), null);
  if (!c) return defaultConfig();
  return { ...defaultConfig(), ...c };
}

export function saveConfig(c) {
  writeJson(paths.config(), c);
}

export function addProject(config, dir) {
  const abs = path.resolve(dir);
  if (!config.projects.includes(abs)) config.projects.push(abs);
  return abs;
}
