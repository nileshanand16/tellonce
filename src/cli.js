import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TEMPLATE, parse, serialize, addBullet, findSection, normFact, contentLines, SECTIONS, sectionDef } from './context.js';
import { check } from './check.js';
import { render, renderShort } from './render.js';
import { sync, needsSync } from './sync.js';
import { loadConfig, saveConfig, addProject, TOOLS } from './config.js';
import { discover, mergeImport, labelFor } from './importer.js';
import { privateStatus, setPrivate } from './privacy.js';
import { scanLine, mask } from './secrets.js';
import { paths, readText, writeText, exists, tildify, expandHome, backup, ocHome } from './util.js';

const VERSION = '0.1.0';
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = {
  bold: (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s) => (tty ? `\x1b[2m${s}\x1b[0m` : s),
  red: (s) => (tty ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s) => (tty ? `\x1b[33m${s}\x1b[0m` : s),
  green: (s) => (tty ? `\x1b[32m${s}\x1b[0m` : s),
  cyan: (s) => (tty ? `\x1b[36m${s}\x1b[0m` : s),
};

const HELP = `${c.bold('onecontext')} ${VERSION}: one context file, synced to every AI tool.

${c.bold('Usage')}
  onecontext init [--import <file>...] [--no-discover]   Create ~/.onecontext/context.md (imports CLAUDE.md, AGENTS.md if found)
  onecontext import <file>... | -                        Import more context (use - to paste, e.g. ChatGPT custom instructions)
  onecontext sync [--project [dir]] [--dry-run]          Write your context into every tool's file
  onecontext check                                       Health check: length, stale dates, conflicts, secrets
  onecontext add <section> "<fact>" [--no-sync]          Add a fact. Sections: about, rules, projects, decisions
  onecontext replace "<old>" "<new>" [--no-sync]         Change text everywhere it appears (e.g. "4.7 years" "5 years")
  onecontext remove "<text>" [--no-sync]                 Delete the line containing this text
  onecontext show [--synced]                             Print the file (or exactly what your AI tools see)
  onecontext export --short [--max 1500] [--copy]        Short version for ChatGPT / Claude.ai custom instructions
  onecontext private on|off|status [--hours 12]          Off the record: nothing gets saved while on
  onecontext status                                      Where things are, what is synced, what needs attention
  onecontext targets [enable|disable <tool>]             Choose which tools to sync (${Object.keys(TOOLS).join(', ')})
  onecontext edit                                        Open the file in $EDITOR
  onecontext path                                        Print the context file path

${c.bold('Everything stays on this computer.')} No server, no account.`;

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      args.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      const next = argv[i + 1];
      if (v !== undefined) flags[k] = v;
      else if (['import', 'max', 'hours', 'project'].includes(k) && next && !next.startsWith('-')) {
        if (k === 'import') {
          flags.import = flags.import || [];
          while (argv[i + 1] && !argv[i + 1].startsWith('--')) flags.import.push(argv[++i]);
        } else flags[k] = argv[++i];
      } else flags[k] = true;
    } else args.push(a);
  }
  return { args, flags };
}

class UserError extends Error {}

function requireContext() {
  const file = paths.context();
  const text = readText(file);
  if (text == null) throw new UserError(`No context file yet. Run ${c.bold('onecontext init')} first.`);
  return { file, text };
}

function readInput(src) {
  if (src === '-') return fs.readFileSync(0, 'utf8');
  const p = path.resolve(expandHome(src));
  const t = readText(p);
  if (t == null) throw new UserError(`Cannot read ${src}`);
  return t;
}

function printFindings(findings) {
  if (!findings.length) {
    console.log(c.green('✓ Healthy. Nothing to fix.'));
    return;
  }
  const icon = { error: c.red('✗'), warn: c.yellow('!'), info: c.cyan('i') };
  for (const f of findings) {
    console.log(`${icon[f.level]} ${f.line ? c.dim(`line ${f.line}: `) : ''}${f.message}`);
  }
  const n = (l) => findings.filter((f) => f.level === l).length;
  console.log(c.dim(`\n${n('error')} to fix, ${n('warn')} warnings, ${n('info')} notes`));
}

function doSync(text, config, flags = {}) {
  const projectDirs = [...config.projects];
  if (flags.project) {
    const dir = flags.project === true ? process.cwd() : path.resolve(flags.project);
    projectDirs.push(addProject(config, dir));
    if (!flags['dry-run']) saveConfig(config);
  }
  const uniq = [...new Set(projectDirs)].filter(exists);
  const r = sync(text, config, { dryRun: !!flags['dry-run'], projectDirs: uniq });
  const verb = flags['dry-run'] ? c.yellow('would sync') : c.green('synced');
  for (const x of r.results) console.log(`  ${x.status === 'unchanged' ? c.dim('=') : c.green('→')} ${x.label.padEnd(18)} ${tildify(x.file)} ${c.dim(x.status)}`);
  console.log(`${verb} ${r.lines} lines${r.redactions ? `, ${c.yellow(`${r.redactions} secret/personal value(s) redacted`)}` : ''}`);
  return r;
}

const commands = {
  help() {
    console.log(HELP);
  },

  version() {
    console.log(VERSION);
  },

  path() {
    console.log(paths.context());
  },

  init({ flags }) {
    const file = paths.context();
    const config = loadConfig();
    let text = readText(file);
    const fresh = text == null;
    if (fresh) text = TEMPLATE;
    const doc = parse(text);

    const sources = [...(flags.import || [])].map((f) => (f === '-' ? f : path.resolve(expandHome(f))));
    if (!flags['no-discover']) for (const f of discover()) if (!sources.includes(f)) sources.push(f);

    config.imported = config.imported || [];
    for (const src of sources) {
      const incoming = readInput(src);
      const r = mergeImport(doc, incoming, labelFor(src));
      const where = Object.entries(r.sorted).map(([k, v]) => `${v} → ${k}`).join(', ');
      console.log(`${c.green('+')} imported ${src === '-' ? 'pasted text' : tildify(src)}: ${r.added} lines${r.skipped ? `, ${r.skipped} duplicates skipped` : ''}${where ? c.dim(` (${where})`) : ''}`);
      if (src !== '-' && config.targets.some((t) => expandHome(t.path) === src) && !config.imported.includes(src)) config.imported.push(src);
    }
    writeText(file, serialize(doc));
    saveConfig(config);
    console.log(`${fresh ? 'Created' : 'Updated'} ${c.bold(tildify(file))}`);
    const enabled = config.targets.filter((t) => t.enabled).map((t) => TOOLS[t.tool]?.label || t.tool);
    console.log(`Sync targets: ${enabled.join(', ') || 'none'} ${c.dim('(change with `onecontext targets`)')}`);
    const { findings } = check(serialize(doc), { maxLines: config.maxLines });
    if (findings.length) {
      console.log(`\n${c.bold('Health check')}`);
      printFindings(findings);
    }
    console.log(`\nNext: review the file (${c.bold('onecontext edit')}), then run ${c.bold('onecontext sync')}.`);
  },

  import({ args, flags }) {
    if (!args.length) throw new UserError('Usage: onecontext import <file>... (or - to paste from stdin)');
    return commands.init({ flags: { ...flags, import: args, 'no-discover': true } });
  },

  sync({ flags }) {
    const { text } = requireContext();
    const config = loadConfig();
    const { findings } = check(text, { maxLines: config.maxLines });
    const secrets = findings.filter((f) => f.type === 'secret' && f.level === 'error');
    if (secrets.length) console.log(c.yellow(`! ${secrets.length} secret(s) found. They will be redacted. Run \`onecontext check\` to see where.`));
    doSync(text, config, flags);
  },

  check() {
    const { text } = requireContext();
    const config = loadConfig();
    const { findings, renderedLines } = check(text, { maxLines: config.maxLines });
    console.log(c.dim(`${tildify(paths.context())}: ${renderedLines} lines reach your AI tools\n`));
    printFindings(findings);
    if (findings.some((f) => f.level === 'error')) process.exitCode = 1;
  },

  add({ args, flags }) {
    const [sectionKey, ...rest] = args;
    const fact = rest.join(' ').trim();
    if (!sectionKey || !fact) throw new UserError(`Usage: onecontext add <section> "<fact>"\nSections: ${SECTIONS.map((s) => s.key).join(', ')} (or any section title)`);
    const ps = privateStatus();
    if (ps.on) throw new UserError(`Private mode is on until ${new Date(ps.until).toLocaleString()}. Nothing was saved. Turn it off with \`onecontext private off\`.`);
    const hits = scanLine(fact).filter((h) => h.kind === 'secret');
    if (hits.length && !flags.force) throw new UserError(`That looks like a secret (${hits.map((h) => `${h.name}: ${mask(h.value)}`).join(', ')}). Not saved. Use --force to save it anyway.`);

    const { file, text } = requireContext();
    const n = normFact(fact);
    const dup = contentLines(text).find((l) => normFact(l.text) === n);
    if (dup) {
      console.log(c.dim(`Already in your context (line ${dup.line}). Nothing changed.`));
      return;
    }
    const doc = parse(text);
    const s = addBullet(doc, sectionDef(sectionKey) ? sectionKey : sectionKey, fact);
    const next = serialize(doc);
    writeText(file, next);
    console.log(`${c.green('+')} Saved to ${c.bold(s.title)}: ${fact}`);
    // warn about new conflicts the fact introduced
    const before = new Set(check(text).findings.filter((f) => f.type === 'conflict').map((f) => f.message.replace(/line \d+/g, '')));
    const added = check(next).findings.filter((f) => f.type === 'conflict' && !before.has(f.message.replace(/line \d+/g, '')));
    for (const f of added) console.log(`${c.yellow('!')} ${f.message}`);
    if (!flags['no-sync']) doSync(next, loadConfig());
  },

  replace({ args, flags }) {
    const [from, to] = args;
    if (from == null || to == null) throw new UserError('Usage: onecontext replace "<old text>" "<new text>"');
    const ps = privateStatus();
    if (ps.on) throw new UserError('Private mode is on. Nothing was changed.');
    const { file, text } = requireContext();
    const count = text.split(from).length - 1;
    if (!count) throw new UserError(`"${from}" is not in your context.`);
    backup(file);
    const next = text.split(from).join(to);
    writeText(file, next);
    console.log(`${c.green('✓')} Replaced ${count} occurrence(s) of "${from}" with "${to}"`);
    if (!flags['no-sync']) doSync(next, loadConfig());
  },

  remove({ args, flags }) {
    const needle = args.join(' ');
    if (!needle) throw new UserError('Usage: onecontext remove "<text in the line>"');
    const { file, text } = requireContext();
    const lines = text.split('\n');
    const hits = lines.map((l, i) => [l, i]).filter(([l]) => l.includes(needle) && !/^#\s/.test(l));
    if (!hits.length) throw new UserError(`No line contains "${needle}".`);
    if (hits.length > 1) {
      throw new UserError(`${hits.length} lines match. Be more specific:\n${hits.map(([l, i]) => `  line ${i + 1}: ${l.trim()}`).join('\n')}`);
    }
    backup(file);
    lines.splice(hits[0][1], 1);
    const next = lines.join('\n');
    writeText(file, next);
    console.log(`${c.green('−')} Removed: ${hits[0][0].trim()}`);
    if (!flags['no-sync']) doSync(next, loadConfig());
  },

  show({ flags }) {
    const { text } = requireContext();
    process.stdout.write(flags.synced ? render(text).text : text);
  },

  export({ flags }) {
    const { text } = requireContext();
    const max = Number(flags.max) || 1500;
    const out = renderShort(text, { max });
    if (flags.copy) {
      const r = spawnSync('pbcopy', { input: out });
      if (r.status === 0) {
        console.log(c.green(`✓ Copied ${out.length} characters. Paste into ChatGPT → Settings → Personalization → Custom instructions.`));
        return;
      }
    }
    console.log(out);
  },

  private({ args, flags }) {
    const sub = args[0] || 'status';
    if (sub === 'on') {
      const r = setPrivate(true, Number(flags.hours) || 12);
      console.log(`${c.yellow('●')} Private mode on until ${new Date(r.until).toLocaleString()}. Nothing will be saved.`);
    } else if (sub === 'off') {
      setPrivate(false);
      console.log(`${c.green('○')} Private mode off. Saving works again (always with your yes).`);
    } else {
      const s = privateStatus();
      console.log(s.on ? `${c.yellow('●')} Private mode on until ${new Date(s.until).toLocaleString()}` : `${c.green('○')} Private mode off`);
    }
  },

  status() {
    const file = paths.context();
    const text = readText(file);
    console.log(`${c.bold('Context')}   ${tildify(file)} ${text == null ? c.red('(missing: run onecontext init)') : ''}`);
    const config = loadConfig();
    for (const t of config.targets) {
      const f = expandHome(t.path);
      const synced = (readText(f) || '').includes('<!-- onecontext:start -->');
      console.log(`  ${t.enabled ? (synced ? c.green('✓') : c.yellow('·')) : c.dim('×')} ${(TOOLS[t.tool]?.label || t.tool).padEnd(12)} ${tildify(f)} ${c.dim(t.enabled ? (synced ? 'synced' : 'not synced yet') : 'disabled')}`);
    }
    for (const p of config.projects) console.log(`  ${c.green('✓')} ${'Cursor'.padEnd(12)} ${tildify(p)}`);
    const ps = privateStatus();
    console.log(`${c.bold('Private')}   ${ps.on ? c.yellow('on') : 'off'}`);
    if (text != null) {
      console.log(`${c.bold('Sync')}      ${needsSync(text) ? c.yellow('changes not synced yet: run onecontext sync') : c.green('up to date')}`);
      const { findings } = check(text, { maxLines: config.maxLines });
      const n = (l) => findings.filter((f) => f.level === l).length;
      console.log(`${c.bold('Health')}    ${n('error')} to fix, ${n('warn')} warnings, ${n('info')} notes ${c.dim('(onecontext check)')}`);
    }
  },

  targets({ args }) {
    const config = loadConfig();
    const [action, tool] = args;
    if (action === 'enable' || action === 'disable') {
      const t = config.targets.find((x) => x.tool === tool);
      if (!t) throw new UserError(`Unknown tool "${tool}". Choose from: ${config.targets.map((x) => x.tool).join(', ')}`);
      t.enabled = action === 'enable';
      saveConfig(config);
    }
    for (const t of config.targets) console.log(`  ${t.enabled ? c.green('on ') : c.dim('off')} ${t.tool.padEnd(8)} ${t.path}`);
  },

  edit() {
    const { file } = requireContext();
    const editor = process.env.VISUAL || process.env.EDITOR;
    if (editor) spawnSync(editor, [file], { stdio: 'inherit', shell: true });
    else spawnSync('open', ['-t', file], { stdio: 'inherit' });
  },
};

export function main(argv) {
  const { args, flags } = parseArgs(argv);
  let cmd = args.shift() || 'help';
  if (flags.help || flags.h || cmd === '-h') cmd = 'help';
  if (flags.version || cmd === '-v') cmd = 'version';
  const fn = commands[cmd];
  if (!fn) {
    console.error(`Unknown command "${cmd}".\n`);
    console.log(HELP);
    process.exitCode = 2;
    return;
  }
  try {
    fs.mkdirSync(ocHome(), { recursive: true });
    fn({ args, flags });
  } catch (e) {
    if (e instanceof UserError) {
      console.error(c.red(e.message));
      process.exitCode = 1;
    } else throw e;
  }
}

export { findSection };
