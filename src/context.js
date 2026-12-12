// The context file: plain markdown, split into top-level "# " sections.

export const SECTIONS = [
	{
		key: "about",
		title: "About me",
		aliases: [
			"about",
			"about me",
			"me",
			"profile",
			"bio",
			"who i am",
			"who he is",
			"who she is",
			"who they are",
			"identity",
			"background",
			"roles",
			"experience",
			"resume",
			"career",
		],
	},
	{
		key: "rules",
		title: "My rules",
		aliases: [
			"rules",
			"my rules",
			"style",
			"writing",
			"preferences",
			"tools",
			"how i work",
			"instructions",
			"guidelines",
			"conventions",
			"tone",
		],
	},
	{
		key: "projects",
		title: "Projects",
		aliases: [
			"projects",
			"project",
			"work",
			"current work",
			"case studies",
			"portfolio",
		],
	},
	{
		key: "decisions",
		title: "Decisions",
		aliases: ["decisions", "decision", "decision log"],
	},
];

export const TEMPLATE = `Tell Once: your one context file. Plain markdown, you own it.
Edit it, then run \`tellonce sync\` to update every AI tool. Text above the first "# " heading is never synced.

- A section titled like "# Job search (private)" is never synced.
- Lines between \`<!-- private -->\` and \`<!-- /private -->\` are never synced.
- Passwords, keys, phone numbers and emails are redacted on sync. Add \`<!-- allow -->\` to a line to share it anyway.
- Add "(until 31 Dec 2026)" to a line that should expire. \`tellonce check\` flags it after that date.

# About me


# My rules


# Projects


# Decisions

`;

const FENCE = /^\s*(```|~~~)/;
const H1 = /^# (.+?)\s*#*\s*$/;
// Markdown allows up to 3 spaces before a heading's #.
const HEADING = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
// A "(private)" heading always counts as a heading, even inside a code block that
// was never closed: when in doubt, keep things private (fail closed).
export const PRIVATE_HEADING = /^ {0,3}(#{1,6})\s+.*\(private\)\s*#*\s*$/i;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)\s*$/;

/**
 * Underlined ("setext") headings: "Health (private)" over "====" or "----".
 * Rewrites them as "# Health (private)" / "## Health (private)" and blanks the underline,
 * keeping the line count. Code fences are ignored on purpose (fail closed).
 */
export function markPrivateSetext(lines) {
	const out = lines.slice();
	for (let i = 0; i + 1 < out.length; i++) {
		const u = out[i + 1].match(SETEXT_UNDERLINE);
		if (
			u &&
			out[i].trim() &&
			/\(private\)\s*$/i.test(out[i]) &&
			!PRIVATE_HEADING.test(out[i])
		) {
			out[i] =
				`${u[1][0] === "=" ? "#" : "##"} ${out[i].trim().replace(/^[-*+]\s+/, "")}`;
			out[i + 1] = "";
		}
	}
	return out;
}

/** Parse into { preamble: string[], sections: [{ title, lines: string[], startLine }] } */
export function parse(text) {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const doc = { preamble: [], sections: [] };
	let cur = null;
	let inFence = false;
	let inComment = false;
	lines.forEach((line, i) => {
		if (!inFence && line.includes("<!--") && !line.includes("-->"))
			inComment = true;
		else if (inComment && line.includes("-->")) {
			inComment = false;
			(cur ? cur.lines : doc.preamble).push(line);
			return;
		}
		if (FENCE.test(line)) inFence = !inFence;
		if (inFence && /^# /.test(line) && PRIVATE_HEADING.test(line))
			inFence = false;
		const m = !inFence && !inComment ? line.match(H1) : null;
		if (m) {
			cur = { title: m[1].trim(), lines: [], startLine: i + 1 };
			doc.sections.push(cur);
		} else {
			(cur ? cur.lines : doc.preamble).push(line);
		}
	});
	return doc;
}

export function serialize(doc) {
	const out = [...doc.preamble];
	for (const s of doc.sections) {
		out.push(`# ${s.title}`);
		out.push(...s.lines);
	}
	let text = out.join("\n");
	if (!text.endsWith("\n")) text += "\n";
	return text;
}

export function normTitle(t) {
	return t
		.toLowerCase()
		.replace(/\(private\)/g, "")
		.replace(/[^a-z ]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function isPrivateSection(title) {
	return /\(private\)\s*$/i.test(title);
}

/** Map a free-form key or heading to one of the 4 standard sections, or null. */
export function sectionDef(keyOrTitle) {
	const n = normTitle(keyOrTitle);
	for (const s of SECTIONS) {
		if (s.key === n || normTitle(s.title) === n || s.aliases.includes(n))
			return s;
	}
	// looser: heading contains an alias word
	for (const s of SECTIONS) {
		if (s.aliases.some((a) => a.length > 3 && new RegExp(`\\b${a}\\b`).test(n)))
			return s;
	}
	return null;
}

export function findSection(doc, key) {
	const def = sectionDef(key);
	if (def) {
		const hit = doc.sections.find(
			(s) =>
				normTitle(s.title) === normTitle(def.title) &&
				!isPrivateSection(s.title),
		);
		if (hit) return hit;
		const loose = doc.sections.find(
			(s) => sectionDef(s.title) === def && !isPrivateSection(s.title),
		);
		if (loose) return loose;
	}
	return (
		doc.sections.find(
			(s) =>
				normTitle(s.title) === normTitle(key) && !isPrivateSection(s.title),
		) || null
	);
}

/** Ensure a standard section exists; returns it. */
export function ensureSection(doc, key) {
	let s = findSection(doc, key);
	if (s) return s;
	const def = sectionDef(key);
	const title = def ? def.title : key;
	s = { title, lines: [""], startLine: null };
	// keep standard order
	if (def) {
		const order = SECTIONS.map((x) => x.key);
		const idx = order.indexOf(def.key);
		let insertAt = doc.sections.length;
		for (let i = 0; i < doc.sections.length; i++) {
			const d = sectionDef(doc.sections[i].title);
			if (d && order.indexOf(d.key) > idx) {
				insertAt = i;
				break;
			}
		}
		doc.sections.splice(insertAt, 0, s);
	} else {
		doc.sections.push(s);
	}
	return s;
}

/** Append a bullet to a section, after its last non-blank line. */
export function addBullet(doc, key, text) {
	const s = ensureSection(doc, key);
	const bullet = /^\s*([-*]|\d+\.)\s/.test(text) ? text : `- ${text}`;
	let last = s.lines.length - 1;
	while (last >= 0 && s.lines[last].trim() === "") last--;
	if (last < 0) {
		s.lines = ["", bullet, ""];
	} else {
		s.lines.splice(last + 1, 0, bullet);
		if (s.lines[s.lines.length - 1].trim() !== "") s.lines.push("");
	}
	return s;
}

export function normFact(t) {
	return t
		.toLowerCase()
		.replace(/<!--.*?-->/g, "")
		.replace(/^\s*([-*]|\d+\.)\s+/, "")
		.replace(/[^\p{L}\p{N} ]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * All text lines with their 1-based line numbers and whether they are private.
 * Private = preamble, inside <!-- private --> blocks, or under a "(private)" heading
 * of any level (until the next heading of the same or higher level).
 */
export function contentLines(text) {
	const out = [];
	let inFence = false;
	let inComment = false;
	let inPrivate = false;
	let section = null;
	let privLevel = 0; // level of the "(private)" heading we are under, 0 = none
	let preamble = true;
	markPrivateSetext(text.replace(/\r\n/g, "\n").split("\n")).forEach(
		(line, i) => {
			if (FENCE.test(line)) inFence = !inFence;
			if (inFence && PRIVATE_HEADING.test(line)) inFence = false;
			if (/<!--\s*private\s*-->/i.test(line)) inPrivate = true;
			const wasPrivate = inPrivate;
			if (/<!--\s*\/private\s*-->/i.test(line)) inPrivate = false;
			if (
				!inFence &&
				!inComment &&
				line.includes("<!--") &&
				!line.includes("-->")
			) {
				inComment = true;
				return;
			}
			if (inComment) {
				if (line.includes("-->")) inComment = false;
				return;
			}
			const h = !inFence && line.match(HEADING);
			if (h) {
				const level = h[1].length;
				if (level === 1) {
					section = h[2].trim();
					preamble = false;
				}
				if (privLevel && level <= privLevel) privLevel = 0;
				if (!privLevel && PRIVATE_HEADING.test(line)) privLevel = level;
				return;
			}
			if (!line.trim()) return;
			out.push({
				line: i + 1,
				text: line,
				section,
				private: wasPrivate || privLevel > 0 || preamble,
				preamble,
				inFence,
			});
		},
	);
	return out;
}

/**
 * Resolve the section a fact should go to: a standard key/alias, or the exact
 * title of a section that already exists. Returns null when unknown, so a typo
 * does not silently create a new section.
 */
export function resolveSection(doc, key) {
	const def = SECTIONS.find(
		(s) =>
			s.key === normTitle(key) ||
			normTitle(s.title) === normTitle(key) ||
			s.aliases.includes(normTitle(key)),
	);
	if (def) return def.key;
	const existing = doc.sections.find(
		(s) => normTitle(s.title) === normTitle(key) && !isPrivateSection(s.title),
	);
	return existing ? existing.title : null;
}
