// Bring existing context (CLAUDE.md, AGENTS.md, ChatGPT custom instructions) into the context file.
import path from 'node:path';
import { parse, sectionDef, ensureSection, normFact, contentLines } from './context.js';
import { removeBlock } from './sync.js';
import { exists } from './util.js';
import { TOOLS } from './config.js';

export function discover() {
  return Object.values(TOOLS)
    .map((t) => path.join(t.dir(), t.file))
    .filter(exists);
}

function stripManaged(text) {
  try {
    return removeBlock(text);
  } catch {
    // damaged markers: drop just the marker lines, keep the text
    return text.replace(/^.*<!--\s*(tellonce:(start|end)|Managed by Tell Once)[^>]*-->.*$/gim, '');
  }
}

/**
 * Merge `incoming` text into `doc` (parsed context).
 * Top-level and second-level headings that match a standard section go there;
 * the rest lands in "# Imported" under a "## from <label>" heading.
 * Lines already present anywhere are skipped.
 * @returns {{ added: number, skipped: number, sorted: Record<string, number> }}
 */
export function mergeImport(doc, incoming, label) {
  const clean = stripManaged(incoming.replace(/\r\n/g, '\n'));
  const existing = new Set(
    contentLines(doc.preamble.join('\n') + '\n' + doc.sections.map((s) => `# ${s.title}\n${s.lines.join('\n')}`).join('\n')).map((l) => normFact(l.text))
  );

  // split incoming into chunks keyed by the nearest heading (any level)
  const chunks = [];
  let cur = { heading: null, level: 0, lines: [], fence: [] };
  let inFence = false;
  for (const line of clean.split('\n')) {
    const isFenceLine = /^\s*(```|~~~)/.test(line);
    if (isFenceLine) inFence = !inFence;
    const h = !inFence && !isFenceLine && line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) {
      chunks.push(cur);
      cur = { heading: h[2], level: h[1].length, lines: [], fence: [] };
    } else {
      cur.lines.push(line);
      cur.fence.push(inFence || isFenceLine);
    }
  }
  chunks.push(cur);

  let added = 0;
  let skipped = 0;
  const sorted = {};
  let parentDef = null;
  let privLevel = 0;
  for (const c of chunks) {
    // anything under a "(private)" heading stays private: never merged into a public section
    if (c.heading && privLevel && c.level <= privLevel) privLevel = 0;
    if (c.heading && !privLevel && /\(private\)\s*$/i.test(c.heading)) privLevel = c.level;
    const isPriv = privLevel > 0;
    const def = c.heading && !isPriv ? sectionDef(c.heading) : null;
    if (c.level === 1) parentDef = def;
    const target = isPriv ? null : def || (c.level > 1 ? parentDef : null);
    // Only skip bullet points that are already in the context file. Never touch code
    // blocks, and never drop lines just because they repeat inside the incoming text.
    const keep = c.lines.filter((l, i) => {
      if (!l.trim()) return true;
      const bullet = /^\s*([-*+]|\d+\.)\s+/.test(l);
      if (!c.fence[i] && bullet && existing.has(normFact(l))) {
        skipped++;
        return false;
      }
      added++;
      return true;
    });
    while (keep.length && !keep[0].trim()) keep.shift();
    while (keep.length && !keep[keep.length - 1].trim()) keep.pop();
    if (!keep.length) continue;

    let section;
    let sub = null;
    if (target) {
      section = ensureSection(doc, target.key);
      // keep a sub-heading when the chunk was not itself the section heading
      if (c.heading && sectionDef(c.heading) !== target) sub = `## ${c.heading}`;
      else if (c.heading && c.level > 1) sub = `## ${c.heading}`;
      sorted[target.title] = (sorted[target.title] || 0) + keep.filter((l) => l.trim()).length;
    } else {
      section = doc.sections.find((s) => s.title === 'Imported');
      if (!section) {
        section = { title: 'Imported', lines: [''], startLine: null };
        doc.sections.push(section);
      }
      const priv = isPriv;
      sub = c.heading ? `## ${c.heading.replace(/\s*\(private\)\s*$/i, '')} (from ${label})${priv ? ' (private)' : ''}` : `## From ${label}`;
      sorted.Imported = (sorted.Imported || 0) + keep.filter((l) => l.trim()).length;
    }
    while (section.lines.length && !section.lines[section.lines.length - 1].trim()) section.lines.pop();
    if (section.lines.length && section.lines.some((l) => l.trim())) section.lines.push('');
    else section.lines = [''];
    if (sub) section.lines.push(sub, '');
    section.lines.push(...keep, '');
  }
  return { added, skipped, sorted };
}

export function labelFor(file) {
  if (file === '-') return 'pasted text';
  return path.basename(path.dirname(file)) + '/' + path.basename(file);
}

export { parse };
