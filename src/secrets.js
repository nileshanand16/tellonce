// Finds secrets (passwords, API keys) and personal data (phones, emails) in text.
// Values are never printed in full: use mask() for display.

const KEYWORD =
  /\b(password|passwd|pwd|passcode|pass code|pin|secret|api[ _-]?key|access[ _-]?token|auth[ _-]?token|token)\b(\s*\([^)]*\))?\s*(?:is|:|=|-|–)\s*["'`]?([^\s"'`,;)]{3,})/gi;

const TOKENS = [
  { name: 'OpenAI/Anthropic key', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { name: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_CANDIDATE = /(?<![\w.])\+?\d[\d\s().-]{8,17}\d(?![\w.])/g;

const ALLOW = /<!--\s*allow\s*-->/i;

function isPhone(s) {
  const t = s.trim();
  const d = t.replace(/\D/g, '');
  if (d.length < 10 || d.length > 13) return false;
  if (/^\d{4}\s*[-–]\s*\d{4}/.test(t)) return false; // year range like 2019-2023
  if (t.startsWith('+')) return true; // international format
  if (/^[6-9]\d{9}$/.test(d)) return true; // Indian mobile
  if (/^0[6-9]\d{9}$/.test(d)) return true;
  if (/^\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}$/.test(t)) return true; // US style
  return false;
}

/**
 * Scan one line. Returns [{ kind: 'secret'|'personal', name, value, index }]
 */
export function scanLine(line) {
  if (ALLOW.test(line)) return [];
  const hits = [];
  for (const m of line.matchAll(KEYWORD)) {
    const value = m[3];
    if (/^(redacted|\[redacted\]|none|n\/a|xxx+|\*+)$/i.test(value)) continue;
    hits.push({ kind: 'secret', name: m[1].toLowerCase(), value, index: m.index + m[0].lastIndexOf(value) });
  }
  for (const t of TOKENS) {
    for (const m of line.matchAll(t.re)) {
      if (hits.some((h) => h.value.includes(m[0]) || m[0].includes(h.value))) continue;
      hits.push({ kind: 'secret', name: t.name, value: m[0], index: m.index });
    }
  }
  for (const m of line.matchAll(EMAIL)) hits.push({ kind: 'personal', name: 'email', value: m[0], index: m.index });
  for (const m of line.matchAll(PHONE_CANDIDATE)) {
    const v = m[0].trim();
    if (!isPhone(v)) continue;
    if (hits.some((h) => h.value.includes(v))) continue;
    hits.push({ kind: 'personal', name: 'phone', value: v, index: m.index });
  }
  return hits;
}

export function mask(value) {
  if (value.length <= 4) return '****';
  return value.slice(0, 2) + '*'.repeat(Math.min(8, value.length - 2));
}

/** Replace every hit in a line with [redacted]. */
export function redactLine(line) {
  const hits = scanLine(line);
  let out = line;
  for (const h of hits.sort((a, b) => b.value.length - a.value.length)) {
    out = out.split(h.value).join('[redacted]');
  }
  return { text: out, hits };
}
