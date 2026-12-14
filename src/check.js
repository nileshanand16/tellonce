// Health check: too long, stale, conflicts, duplicates, secrets, unsorted imports.
import { contentLines, normFact, parse } from "./context.js";
import { render } from "./render.js";
import { mask, scanLine } from "./secrets.js";
import { estimateTokens, isoDate, today } from "./util.js";

const MONTHS = [
	"jan",
	"feb",
	"mar",
	"apr",
	"may",
	"jun",
	"jul",
	"aug",
	"sep",
	"oct",
	"nov",
	"dec",
];
// exact month names or abbreviations only ("decisions" is not December)
const MON =
	"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?(?![a-z])";
const mon = (s) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());

function datePatterns(order) {
	return [
		// 2026-11-27, 2026/11/27
		{
			re: /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g,
			get: (m) => [+m[1], +m[2] - 1, +m[3]],
		},
		// 27/11/2026 or 11/27/2026 (order from config), 27-11-2026, 27.11.2026
		{
			re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g,
			get: (m) => {
				const [a, b] = [+m[1], +m[2]];
				let [d, mo] = order === "mdy" ? [b, a] : [a, b];
				if (mo > 12 && d <= 12) [d, mo] = [mo, d]; // unambiguous the other way round
				return [+m[3], mo - 1, d];
			},
		},
		// 27 Nov, 27th November 2026
		{
			re: new RegExp(
				`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON},?(?:\\s+(\\d{4}))?\\b`,
				"gi",
			),
			get: (m) => [m[3] ? +m[3] : null, mon(m[2]), +m[1]],
		},
		// Nov 27, November 27th, 2026
		{
			re: new RegExp(
				`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\d)(?:,?\\s+(\\d{4}))?`,
				"gi",
			),
			get: (m) => [m[3] ? +m[3] : null, mon(m[1]), +m[2]],
		},
		// Nov 2026 (means the end of that month)
		{
			re: new RegExp(`\\b${MON}\\s+(\\d{4})\\b`, "gi"),
			get: (m) => [
				+m[2],
				mon(m[1]),
				new Date(+m[2], mon(m[1]) + 1, 0).getDate(),
			],
		},
	];
}

const EXPIRY = /\((?:until|expires?:?|valid until|till|through)\s+([^)]+)\)/i;
const EVENT_WORDS =
	/\b(interview|meeting|call|deadline|due|scheduled|appointment|launch|demo|exam|flight|event|round|presentation|submit|submission|reminder|follow[ -]?up|next week|this week|tomorrow|upcoming|pending|booked|trip|travel|visit)\b/i;
const DAY = 86400000;

export function parseDates(text, now = today(), order = "dmy") {
	const found = [];
	const seen = new Set();
	for (const p of datePatterns(order)) {
		for (const m of text.matchAll(p.re)) {
			// skip text already matched by an earlier pattern
			const range = [m.index, m.index + m[0].length];
			if ([...seen].some(([a, b]) => range[0] < b && a < range[1])) continue;
			let [y, mo, d] = p.get(m);
			seen.add(range); // even an invalid date (31 Feb) claims its text
			if (mo < 0 || mo > 11 || d < 1 || d > 31) continue;
			const hasYear = y != null;
			if (!hasYear) {
				y = now.getFullYear();
				// a yearless date far in the past most likely means next year
				if (new Date(y, mo, d) < new Date(now.getTime() - 180 * DAY)) y += 1;
			}
			const date = new Date(y, mo, d);
			if (date.getMonth() !== mo) continue; // 31 Feb etc.
			found.push({ date, raw: m[0], hasYear });
		}
	}
	return found;
}

const STOP = new Set(
	"a an the and or but of to in on at for with my me i is are be it this that as by from your you we our use using always never dont don t do does not no avoid stop without prefer please should must only all any every when while so if then than also into about write writing".split(
		" ",
	),
);
const NEG =
	/\b(never|don'?t|do not|doesn'?t|avoid|no|not|stop|without|skip|ban|banned)\b/i;

function words(line) {
	return new Set(
		line
			.toLowerCase()
			.replace(/<!--.*?-->/g, "")
			.replace(/[^a-z0-9 ]/g, " ")
			.split(/\s+/)
			.filter((w) => w && !STOP.has(w) && !/^\d+$/.test(w))
			.map((w) => (w.length > 4 ? w.replace(/(es|s)$/, "") : w)),
	);
}

function jaccard(a, b) {
	if (!a.size || !b.size) return 0;
	let inter = 0;
	for (const x of a) if (b.has(x)) inter++;
	return inter / (a.size + b.size - inter);
}

/** "A" or "An" before a secret's name, by sound: "An AWS key", "An npm token", "A GitHub token". */
function article(name) {
	return /^(?:[aeiou]|npm\b)/i.test(name) ? "An" : "A";
}

const YEARS = /(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/i;

const MAX_COMPARE_LINES = 1500;

/**
 * @returns {{ findings: Array<{type, level: 'error'|'warn'|'info', line?: number, message: string}>, renderedLines: number, tokens: number }}
 */
export function check(
	source,
	{ maxLines = 200, maxTokens = 4000, now = today(), dateOrder = "dmy" } = {},
) {
	const findings = [];
	const rendered = render(source);
	const tokens = estimateTokens(rendered.text);
	const lines = contentLines(source);

	// 1. length
	if (rendered.lines > maxLines || tokens > maxTokens) {
		findings.push({
			type: "length",
			level: "warn",
			message: `Too long: ${rendered.lines} lines, about ${tokens} tokens reach your AI tools (limits: ${maxLines} lines, ${maxTokens} tokens). Long context gets partly ignored and costs tokens in every session. Move old details into a "(private)" section or delete them.`,
		});
	}

	// 2. stale
	for (const l of lines) {
		if (l.inFence || l.preamble) continue;
		const exp = l.text.match(EXPIRY);
		if (exp) {
			const ds = parseDates(exp[1], now, dateOrder);
			if (ds.length && ds[0].date < now) {
				findings.push({
					type: "stale",
					level: "warn",
					line: l.line,
					message: l.private
						? `Expired on ${isoDate(ds[0].date)} (private line).`
						: `Expired on ${isoDate(ds[0].date)}: "${short(l.text)}"`,
				});
			}
			continue;
		}
		if (!EVENT_WORDS.test(l.text)) continue;
		const past = parseDates(l.text, now, dateOrder).filter((d) => d.date < now);
		if (past.length) {
			findings.push({
				type: "stale",
				level: "warn",
				line: l.line,
				message: l.private
					? `Date has passed (${past[0].raw.trim()}) in a private line. Update or remove it.`
					: `Date has passed (${past[0].raw.trim()}): "${short(l.text)}". Update or remove it.`,
			});
		}
	}

	// 3. conflicts and duplicates (only between lines that reach the AI)
	// Every line is compared with every other one, so a huge file would take minutes
	// (and the SessionStart hook runs this). Skip the comparison past a sane size.
	let pub = lines.filter((l) => !l.private && !l.inFence);
	if (pub.length > MAX_COMPARE_LINES) {
		findings.push({
			type: "length",
			level: "info",
			message: `Over ${MAX_COMPARE_LINES} lines reach your AI tools, so duplicates and conflicts were not checked.`,
		});
		pub = [];
	}
	const info = pub.map((l) => ({
		...l,
		w: words(l.text),
		n: normFact(l.text),
		neg: NEG.test(l.text),
		yrs: l.text.match(YEARS),
	}));
	for (let i = 0; i < info.length; i++) {
		for (let j = i + 1; j < info.length; j++) {
			const a = info[i];
			const b = info[j];
			if (a.n && a.n === b.n) {
				findings.push({
					type: "duplicate",
					level: "info",
					line: b.line,
					message: `Duplicate of line ${a.line}: "${short(b.text)}"`,
				});
				continue;
			}
			const sim = jaccard(a.w, b.w);
			if (a.neg !== b.neg && sim >= 0.5) {
				findings.push({
					type: "conflict",
					level: "warn",
					line: a.line,
					message: `These may contradict each other:\n      line ${a.line}: "${short(a.text)}"\n      line ${b.line}: "${short(b.text)}"`,
				});
			} else if (
				a.yrs &&
				b.yrs &&
				parseFloat(a.yrs[1]) !== parseFloat(b.yrs[1]) &&
				sim >= 0.34
			) {
				findings.push({
					type: "conflict",
					level: "warn",
					line: a.line,
					message: `Different numbers for the same thing (${a.yrs[0]} vs ${b.yrs[0]}):\n      line ${a.line}: "${short(a.text)}"\n      line ${b.line}: "${short(b.text)}"`,
				});
			}
		}
	}

	// 4. secrets and personal data
	for (const l of lines) {
		for (const h of scanLine(l.text)) {
			if (h.kind === "secret") {
				findings.push({
					type: "secret",
					level: l.private ? "warn" : "error",
					line: l.line,
					message: l.private
						? `${article(h.name)} ${h.name} (${mask(h.value)}) is stored in a private part. It never syncs, but a password manager is a safer home.`
						: `${article(h.name)} ${h.name} (${mask(h.value)}) is in your context. Sync redacts it, but remove it or wrap it in <!-- private --> ... <!-- /private -->.`,
				});
			} else if (!l.private) {
				findings.push({
					type: "personal",
					level: "info",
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
				type: "imported",
				level: "info",
				line: s.startLine,
				message: `Section "${s.title}" holds imported text that is not sorted yet. Move what matters into About me, My rules, Projects or Decisions.`,
			});
		}
	}
	if (/<!--\s*tellonce:(start|end)\s*-->/.test(source)) {
		findings.push({
			type: "markers",
			level: "warn",
			message:
				"Your context file contains tellonce sync markers, probably pasted from a synced file. Remove the <!-- tellonce:start/end --> lines.",
		});
	}

	const order = { error: 0, warn: 1, info: 2 };
	findings.sort(
		(x, y) => order[x.level] - order[y.level] || (x.line || 0) - (y.line || 0),
	);
	return { findings, renderedLines: rendered.lines, tokens };
}

function short(t, n = 90) {
	const clean = t
		.replace(/<!--.*?-->/g, "")
		.replace(/^\s*[-*]\s+/, "")
		.trim();
	const masked = scanLine(clean).reduce(
		(acc, h) => acc.split(h.value).join(mask(h.value)),
		clean,
	);
	return masked.length > n ? `${masked.slice(0, n - 1)}…` : masked;
}
