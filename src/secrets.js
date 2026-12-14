// Finds secrets and personal data in text, so they can be flagged and redacted.
//
// This is pattern matching, not a guarantee. It catches labelled secrets
// ("password: ..."), well-known API key formats, card numbers, connection strings,
// phones, emails and some ID numbers, plus a few common sentence shapes ("the password
// for the vault is: x"). It does NOT understand most secrets written in free sentences,
// street addresses, or formats it has no pattern for.
// Values are never printed in full: use mask() for display.

const ALLOW = /<!--\s*allow\s*-->/i;

// label + separator + value, e.g. "password: x", "DB_PASSWORD=x", "API key -> x", "pin is 1234".
// Env-style names (DB_PASSWORD, AWS_SECRET_ACCESS_KEY) are matched through the prefix/suffix parts.
const LABEL_WORDS =
	"password|passwd|pwd|pw|passcode|passphrase|pass code|pass|pin|otp|secret|secret key|client secret|api[ _-]?key|apikey|access[ _-]?key|access[ _-]?token|auth[ _-]?token|refresh[ _-]?token|token|credentials?|key";
const PASSWORD_LABEL =
	/^(password|passwd|pwd|pw|passcode|passphrase|pass code|pass)$/;
// a value in double, single or back quotes, or a bare word
const VALUE = "(?:\"([^\"]+)\"|'([^']+)'|`([^`]+)`|([^\\s\"'`]+))";
// Prefix/suffix parts are bounded ({1,30}, at most 5) so a long line like "a-a-a-a-..." stays fast:
// unbounded repeats here made scanning quadratic and let one pasted minified line hang sync.
const LABELLED = new RegExp(
	String.raw`(?<![A-Za-z0-9])(?:[A-Za-z0-9]{1,30}[_-]){0,5}(${LABEL_WORDS})(?:[_-][A-Za-z0-9]{1,30}){0,5}(?![A-Za-z0-9])(?:\s*\([^)]{0,80}\))?\s*(?:\bis\b\s*:?|=>|->|:|=|-|–|—|→)\s*` +
		VALUE,
	"gi",
);
// "the password for the vault is: x", "the passcode I use is x": a password label, a few words, then the value.
// Words that describe the password rather than lead to it ("password manager is 1Password") end the match.
const WORDY = new RegExp(
	String.raw`(?<![A-Za-z0-9])(password|passwd|passcode|passphrase)((?:\s+(?!(?:manager|managers|policy|policies|reset|rules|hint|length|requirements?)\b)[A-Za-z']{1,20}){1,5}?)\s*(\bis\b\s*:|\bis\b|:)\s*` +
		VALUE,
	"gi",
);
// "password "correct horse"": a quoted value straight after a password label, no separator
const QUOTED_AFTER =
	/(?<![A-Za-z0-9])(password|passwd|pwd|passcode|passphrase)\s+(?:"([^"]{3,})"|'([^']{3,})'|`([^`]{3,})`)/gi;
// a label with a separator and nothing after it: the value is on the next line
const LABEL_AT_END =
	/(?<![A-Za-z0-9])(?:password|passwd|pwd|passcode|passphrase|pass|secret|api[ _-]?key|token|credentials?)(?:\s*\([^)]{0,80}\))?\s*(?:\bis\b\s*:?|=>|->|:|=)\s*$/i;
// Lines longer than this are redacted whole instead of scanned (fail closed, and bounded time).
const MAX_SCAN_LINE = 4000;
// zero-width and other invisible characters that can be slipped inside a token
const INVISIBLE = /[­​-‏⁠-⁤﻿]/g;

/** Same text as an AI tool would read it: compatibility forms folded (fullwidth ：→ :), invisible characters dropped. */
function normalize(line) {
	return line.normalize("NFKC").replace(INVISIBLE, "");
}
// "password Hunter22!" without a separator: only when the value has a digit or symbol
const LOOSE =
	/(?<![A-Za-z0-9])(password|passwd|pwd|passcode|passphrase)\s+["'`]?([^\s"'`]*[\d@#$%^&*!][^\s"'`]*)/gi;
const AWS_SECRET = /(?<![A-Za-z0-9/+])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/g;

const NOT_VALUES =
	/^(redacted|\[redacted\]|none|n\/?a|null|empty|xxx+|\*+|\.{3}|<.*>|manager|reset|protected|required|less|less\.?|1password|bitwarden|lastpass|dashlane|keepass(?:xc)?|keychain|proton ?pass|nordpass)$/i;

const TOKENS = [
	{ name: "Anthropic key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
	{ name: "OpenAI key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
	{ name: "Stripe key", re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
	{
		name: "GitHub token",
		re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g,
	},
	{ name: "GitLab token", re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
	{ name: "AWS key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
	{ name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
	{ name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
	{ name: "Google OAuth token", re: /\bya29\.[0-9A-Za-z_-]{20,}/g },
	{ name: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/g },
	{ name: "Hugging Face token", re: /\bhf_[A-Za-z0-9]{30,}\b/g },
	{ name: "SendGrid key", re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
	{ name: "Telegram bot token", re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g },
	{
		name: "JWT",
		re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
	},
	{
		name: "private key",
		re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g,
	},
	{ name: "bearer token", re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g },
	{
		name: "authorization token",
		re: /\bAuthorization:\s*(?:Token|token|ApiKey|apikey)\s+[A-Za-z0-9._~+/-]{8,}=*/g,
	},
	// base64 user:password; must contain a digit, + / or = so "Basic understanding" is not a hit
	{
		name: "basic auth",
		re: /\bBasic\s+(?=[A-Za-z0-9+/]{0,200}[0-9+/=])[A-Za-z0-9+/]{12,}={0,2}/g,
	},
	{
		name: "password in URL",
		re: /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/]+:[^\s@/]+@[^\s]+/gi,
	},
];

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_CANDIDATE = /(?<![\w./])\+?\d[\d\s().-]{8,17}\d(?![\w./])/g;
const CARD_CANDIDATE = /(?<![\w.])\d(?:[ -]?\d){12,18}(?![\w.])/g;
const AADHAAR = /(?<![\w.])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\w.])/g;
const PAN = /\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g;
const SSN = /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const LONG_RANDOM = /(?<![\w/.-])[A-Za-z0-9_-]{32,}(?![\w/.-])/g;

function luhn(digits) {
	let sum = 0;
	let alt = false;
	for (let i = digits.length - 1; i >= 0; i--) {
		let n = +digits[i];
		if (alt) {
			n *= 2;
			if (n > 9) n -= 9;
		}
		sum += n;
		alt = !alt;
	}
	return sum % 10 === 0;
}

// Verhoeff checksum, used by Aadhaar numbers
const VD = [
	[0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
	[1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
	[2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
	[3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
	[4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
	[5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
	[6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
	[7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
	[8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
	[9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
	[0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
	[1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
	[5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
	[8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
	[9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
	[4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
	[2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
	[7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
function verhoeff(digits) {
	let c = 0;
	const r = digits.split("").reverse().map(Number);
	for (let i = 0; i < r.length; i++) c = VD[c][VP[i % 8][r[i]]];
	return c === 0;
}

function isPhone(s) {
	const t = s.trim();
	const d = t.replace(/\D/g, "");
	if (d.length < 10 || d.length > 13) return false;
	if (/^\d{4}\s*[-–]\s*\d{4}/.test(t)) return false; // year range like 2019-2023
	if (/^(19|20)\d{2}[-./](0?[1-9]|1[0-2])[-./]/.test(t)) return false; // a date
	if (t.startsWith("+")) return true; // international format
	if (/^[6-9]\d{9}$/.test(d)) return true; // Indian mobile
	if (/^0[6-9]\d{9}$/.test(d)) return true;
	if (/^\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}$/.test(t)) return true; // US style
	return false;
}

function looksRandom(s) {
	if (/^[0-9a-f]+$/i.test(s)) return false; // hex: git hashes, ids
	if (!/[a-z]/.test(s) || !/[A-Z]/.test(s) || !/\d/.test(s)) return false;
	if (
		/[-_]/.test(s) &&
		s.split(/[-_]/).every((w) => /^[A-Za-z]+$|^\d+$/.test(w))
	)
		return false; // kebab/snake words
	return true;
}

/**
 * Scan one line. Returns [{ kind: 'secret'|'personal', name, value, index }]
 */
export function scanLine(raw) {
	if (ALLOW.test(raw)) return [];
	const line = normalize(raw);
	if (line.length > MAX_SCAN_LINE)
		return [
			{
				kind: "secret",
				name: `line over ${MAX_SCAN_LINE} characters (not scanned)`,
				value: line,
				index: 0,
			},
		];
	const hits = [];
	const overlaps = (v) =>
		hits.some((h) => h.value.includes(v) || v.includes(h.value));
	const push = (kind, name, value, index) => {
		if (!value || overlaps(value)) return;
		hits.push({ kind, name, value, index });
	};

	for (const t of TOKENS)
		for (const m of line.matchAll(t.re)) push("secret", t.name, m[0], m.index);
	for (const re of [LABELLED, LOOSE]) {
		for (const m of line.matchAll(re)) {
			// quoted values are taken whole; unquoted ones lose trailing punctuation
			let value = re === LABELLED ? (m[2] ?? m[3] ?? m[4] ?? m[5]) : m[2];
			if (!value) continue;
			if (re === LOOSE || m[5] !== undefined)
				value = value.replace(/[.,;:)\]}>]+$/, "");
			if (value.length < 3) continue;
			if (NOT_VALUES.test(value)) continue;
			// "PIN code 560001" style postcodes and "token count" style words are not secrets
			if (
				/^pin$/i.test(m[1]) &&
				/^\d{6}$/.test(value) &&
				/pin\s*code/i.test(m[0])
			)
				continue;
			const label = m[1].toLowerCase();
			const passwordLike = PASSWORD_LABEL.test(label);
			const pinLike = /^(pin|otp)$/.test(label);
			if (pinLike && !/^\d{4,8}$/.test(value)) continue;
			// generic labels ("token", "key", "secret") need a value that looks like a key, not a word
			// a quoted value under a specific label ("client_secret", "api key") is taken as it is;
			// bare "key", "token" and "credentials" are common words, so they still need a key-like value
			const quoted = m[5] === undefined;
			const specific = !/^(key|token|credentials?)$/.test(label);
			if (
				!passwordLike &&
				!pinLike &&
				!(quoted && specific) &&
				!(value.length >= 8 && /\d/.test(value) && /[A-Za-z]/.test(value))
			)
				continue;
			const index = m.index + m[0].lastIndexOf(value);
			// an unquoted password after its label may be a passphrase with spaces: take the rest of the line
			if (re === LABELLED && passwordLike && m[5] !== undefined)
				value = line.slice(index).replace(/\s+$/, "");
			push("secret", label, value, index);
		}
	}
	for (const m of line.matchAll(CARD_CANDIDATE)) {
		const d = m[0].replace(/\D/g, "");
		if (d.length >= 13 && d.length <= 19 && luhn(d) && !/^(\d)\1+$/.test(d))
			push("secret", "card number", m[0], m.index);
	}
	for (const m of line.matchAll(EMAIL))
		push("personal", "email", m[0], m.index);
	for (const m of line.matchAll(AADHAAR)) {
		const d = m[0].replace(/\D/g, "");
		if (d.length === 12 && verhoeff(d))
			push("personal", "Aadhaar number", m[0], m.index);
	}
	for (const m of line.matchAll(PAN)) push("personal", "PAN", m[0], m.index);
	for (const m of line.matchAll(SSN)) push("personal", "SSN", m[0], m.index);
	for (const m of line.matchAll(PHONE_CANDIDATE)) {
		const v = m[0].trim();
		if (isPhone(v)) push("personal", "phone", v, m.index);
	}
	for (const m of line.matchAll(WORDY)) {
		const value = (m[4] ?? m[5] ?? m[6] ?? m[7] ?? "").replace(
			/[.,;)\]}>]+$/,
			"",
		);
		const quoted = m[7] === undefined;
		// after a plain "is" the value must look like a password, so "is on the fridge" is not a hit
		const plainIs = /^is$/i.test(m[3].trim());
		if (value.length < 3 || NOT_VALUES.test(value)) continue;
		if (plainIs && !quoted && !/[\d@#$%^&*!]/.test(value)) continue;
		push(
			"secret",
			m[1].toLowerCase(),
			value,
			m.index + m[0].lastIndexOf(value),
		);
	}
	for (const m of line.matchAll(QUOTED_AFTER)) {
		const value = m[2] ?? m[3] ?? m[4];
		if (NOT_VALUES.test(value)) continue;
		push(
			"secret",
			m[1].toLowerCase(),
			value,
			m.index + m[0].lastIndexOf(value),
		);
	}
	if (/aws|secret/i.test(line)) {
		for (const m of line.matchAll(AWS_SECRET)) {
			if (/[a-z]/.test(m[0]) && /[A-Z]/.test(m[0]) && /\d/.test(m[0]))
				push("secret", "AWS secret key", m[0], m.index);
		}
	}
	for (const m of line.matchAll(LONG_RANDOM)) {
		if (looksRandom(m[0])) push("secret", "possible key", m[0], m.index);
	}
	return hits.sort((a, b) => a.index - b.index);
}

export function mask(value) {
	if (value.length <= 4) return "****";
	return value.slice(0, 2) + "*".repeat(Math.min(8, value.length - 2));
}

/** True when a line ends with a secret label and separator ("password:"), so the value is on the next line. */
export function labelAtEnd(line) {
	return (
		!ALLOW.test(line) &&
		line.length <= MAX_SCAN_LINE &&
		LABEL_AT_END.test(normalize(line))
	);
}

/** Replace every hit in a line with [redacted]. A line with hits is returned in normalized form. */
export function redactLine(line) {
	const hits = scanLine(line);
	if (!hits.length) return { text: line, hits };
	let out = normalize(line);
	for (const h of [...hits].sort((a, b) => b.value.length - a.value.length)) {
		out = out.split(h.value).join("[redacted]");
	}
	return { text: out, hits };
}
