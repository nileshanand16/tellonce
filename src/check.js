// Health check: too long, stale, conflicts, secrets, unsorted imports.
import { contentLines, parse } from './context.js';
import { scanLine, mask } from './secrets.js';
import { render } from './render.js';
import { today, isoDate } from './util.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE_PATTERNS = [
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, get: (m) => [+m[1], +m[2] - 1, +m[3], true] },
  { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON},?(?:\\s+(\\d{4}))?\\b`, 'gi'), get: (m) => [m[3] ? +m[3] : null, MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), +m[1], !!m[3]] },
  { re: new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\d)(?:,?\\s+(\\d{4}))?`, 'gi'), get: (m) => [m[3] ? +m[3] : null, MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), +m[2], !!m[3]] },
];
const EXPIRY = /\((?:until|expires?:?|valid until|till)\s+([^)]+)\)/i;
const EVENT_WORDS =
  /\b(interview|meeting|call|deadline|due|scheduled|appointment|launch|demo|exam|flight|event|round|presentation|submit|submission|reminder|follow[ -]?up|next week|this week|tomorrow|upcoming|on hold|pending)\b/i;

const DAY = 86400000;

export function parseDates(text, now = today()) {
  const found = [];
  for (const p of DATE_PATTERNS) {
    for (const m of text.matchAll(p.re)) {
      let [y, mo, d, hasYear] = p.get(m);
      if (mo < 0 || d < 1 || d > 31) continue;
      if (y == null) {
        y = now.getFullYear();
        // a yearless date far in the past most likely means next year
        if (new Date(y, mo, d) < new Date(now.getTime() - 180 * DAY)) y += 1;
      }
      found.push({ date: new Date(y, mo, d), raw: m[0], hasYear });
    }
  }
  return found;
}

const STOP = new Set(
  'a an the and or but of to in on at for with my me i is are be it this that as by from your you we our use using always never dont don t do does not no avoid stop without prefer please should must only all any every when while so if then than also into about write writing'.split(' ')
);
const NEG = /\b(never|don'?t|do not|doesn'?t|avoid|no|not|stop|without|skip|ban|banned)\b/i;

function words(line) {
  return new Set(
    line
      .toLowerCase()
      .replace(/<!--.*?-->/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w))
      .map((w) => (w.length > 4 ? w.replace(/(es|s)$/, '') : w))
  );
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

const YEARS = /(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/i;

/**
 * @returns {Array<{type, level: 'error'|'warn'|'info', line?: number, message: string}>}
 */
export function check(source, { maxLines = 200, now = today() } = {}) {
  const findings = [];
  const rendered = render(source);
  const lines = contentLines(source);

  // 1. length
  if (rendered.lines > maxLines) {
    findings.push({
      type: 'length',
      level: 'warn',
      message: `Too long: ${rendered.lines} lines reach your AI tools (limit ${maxLines}). Long context files get partly ignored. Move old details into a "(private)" section or delete them.`,
    });
  }

  // 2. stale
  for (const l of lines) {
    const exp = l.text.match(EXPIRY);
    if (exp) {
      const ds = parseDates(exp[1], now);
      if (ds.length && ds[0].date < now) {
        findings.push({ type: 'stale', level: 'warn', line: l.line, message: `Expired on ${isoDate(ds[0].date)}: "${short(l.text)}"` });
        continue;
      }
    }
    if (!EVENT_WORDS.test(l.text)) continue;
    const past = parseDates(l.text, now).filter((d) => d.date < now);
    if (past.length) {
      findings.push({
        type: 'stale',
        level: 'warn',
        line: l.line,
        message: `Date has passed (${past[0].raw.trim()}): "${short(l.text)}". Update or remove it.`,
      });
    }
  }

  // 3. conflicts (only between lines that reach the AI)
  const pub = lines.filter((l) => !l.private && !l.inFence);
  const info = pub.map((l) => ({ ...l, w: words(l.text), neg: NEG.test(l.text), yrs: l.text.match(YEARS) }));
  for (let i = 0; i < info.length; i++) {
    for (let j = i + 1; j < info.length; j++) {
      const a = info[i];
      const b = info[j];
      const sim = jaccard(a.w, b.w);
      if (a.neg !== b.neg && sim >= 0.5 && Math.min(a.w.size, b.w.size) >= 1) {
        findings.push({
          type: 'conflict',
          level: 'warn',
          line: a.line,
          message: `These may contradict each other:\n      line ${a.line}: "${short(a.text)}"\n      line ${b.line}: "${short(b.text)}"`,
        });
      } else if (a.yrs && b.yrs && a.yrs[1] !== b.yrs[1] && sim >= 0.34) {
        findings.push({
          type: 'conflict',
          level: 'warn',
          line: a.line,
          message: `Different numbers for the same thing (${a.yrs[0]} vs ${b.yrs[0]}):\n      line ${a.line}: "${short(a.text)}"\n      line ${b.line}: "${short(b.text)}"`,
        });
      }
    }
  }

  // 4. secrets and personal data
  for (const l of lines) {
    for (const h of scanLine(l.text)) {
      if (h.kind === 'secret') {
        findings.push({
          type: 'secret',
          level: l.private ? 'warn' : 'error',
          line: l.line,
          message: l.private
            ? `A ${h.name} (${mask(h.value)}) is stored in a private part. It never syncs, but a password manager is a safer home.`
            : `A ${h.name} (${mask(h.value)}) is in your context. Sync redacts it, but remove it or wrap it in <!-- private --> ... <!-- /private -->.`,
        });
      } else if (!l.private) {
        findings.push({
          type: 'personal',
          level: 'info',
          line: l.line,
          message: `Personal data: ${h.name} (${mask(h.value)}). Sync redacts it. Add <!-- allow --> to that line if you want your AI tools to see it.`,
        });
      }
    }
  }

  // 5. structure
  const doc = parse(source);
  for (const s of doc.sections) {
    if (/^imported/i.test(s.title) && s.lines.some((x) => x.trim())) {
      findings.push({
        type: 'imported',
        level: 'info',
        line: s.startLine,
        message: `Section "${s.title}" holds imported text that is not sorted yet. Move what matters into About me, My rules, Projects or Decisions.`,
      });
    }
  }

  const order = { error: 0, warn: 1, info: 2 };
  findings.sort((x, y) => order[x.level] - order[y.level] || (x.line || 0) - (y.line || 0));
  return { findings, renderedLines: rendered.lines };
}

function short(t, n = 90) {
  const clean = t.replace(/<!--.*?-->/g, '').replace(/^\s*[-*]\s+/, '').trim();
  const masked = scanLine(clean).reduce((acc, h) => acc.split(h.value).join(mask(h.value)), clean);
  return masked.length > n ? masked.slice(0, n - 1) + '…' : masked;
}
