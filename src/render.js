// Turns the context file into the text an AI tool sees:
// private parts removed, comments stripped, secrets redacted.
import { parse, isPrivateSection, sectionDef } from './context.js';
import { redactLine } from './secrets.js';

const FENCE = /^\s*(```|~~~)/;

/**
 * @returns {{ text: string, redactions: number, lines: number }}
 */
export function render(source, { redact = true, sections = null } = {}) {
  // 1. drop private blocks
  let text = source
    .replace(/\r\n/g, '\n')
    .replace(/<!--\s*private\s*-->[\s\S]*?(<!--\s*\/private\s*-->|$)/gi, '')
    // never nest our own markers if someone pasted a synced file in
    .replace(/^.*<!--\s*(tellonce:(start|end)|Managed by Tell Once)[\s\S]*?-->.*$/gim, '');
  const doc = parse(text);
  const out = [];
  let redactions = 0;
  for (const s of doc.sections) {
    if (isPrivateSection(s.title)) continue;
    if (sections) {
      const def = sectionDef(s.title);
      if (!def || !sections.includes(def.key)) continue;
    }
    const body = [];
    let inFence = false;
    let inComment = false;
    for (let line of s.lines) {
      if (FENCE.test(line)) inFence = !inFence;
      if (!inFence) {
        // multi-line comments
        if (inComment) {
          if (line.includes('-->')) {
            inComment = false;
            line = line.slice(line.indexOf('-->') + 3);
          } else continue;
        }
        if (redact) {
          const r = redactLine(line);
          redactions += r.hits.length;
          line = r.text;
        }
        line = line.replace(/<!--[\s\S]*?-->/g, '');
        if (line.includes('<!--')) {
          inComment = true;
          line = line.slice(0, line.indexOf('<!--'));
        }
        line = line.replace(/\s+$/, '');
      } else if (redact) {
        const r = redactLine(line);
        redactions += r.hits.length;
        line = r.text;
      }
      body.push(line);
    }
    // trim blank edges, collapse 3+ blank lines
    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    if (!body.length) continue;
    const collapsed = [];
    for (const l of body) {
      if (!l.trim() && collapsed.length && !collapsed[collapsed.length - 1].trim()) continue;
      collapsed.push(l);
    }
    out.push(`# ${s.title}`, '', ...collapsed, '');
  }
  const result = out.join('\n').trim() + '\n';
  return { text: result, redactions, lines: result.trim() ? result.trim().split('\n').length : 0 };
}

/** A short plain-text version for chat apps (ChatGPT custom instructions, Claude.ai). */
export function renderShort(source, { max = 1500 } = {}) {
  const { text } = render(source, { sections: ['about', 'rules'] });
  // headings become "About me:" style labels
  const out = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    const h = l.match(/^#+\s*(.+)/);
    out.push(h ? `${h[1]}:` : l.replace(/^\s*[-*]\s+/, '- ').replace(/^\s{2,}/, '  '));
  }
  let result = '';
  for (const l of out) {
    if ((result + l + '\n').length > max) break;
    result += l + '\n';
  }
  return result.trim();
}
