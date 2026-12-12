// Turns the context file into the text an AI tool sees:
// private parts removed, comments stripped, secrets redacted.
import { markPrivateSetext, PRIVATE_HEADING, sectionDef } from "./context.js";
import { labelAtEnd, redactLine } from "./secrets.js";

const FENCE = /^\s*(```|~~~)/;
// Markdown allows up to 3 spaces before a heading's #.
const HEADING = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const OUR_MARKERS =
	/<!--\s*(tellonce:(start|end)|Managed by Tell Once)[\s\S]*?-->/gi;

/**
 * @param {string} source
 * @param {{ redact?: boolean, sections?: string[]|null }} opts  sections: only these standard keys
 * @returns {{ text: string, redactions: number, lines: number }}
 */
export function render(source, { redact = true, sections = null } = {}) {
	let redactions = 0;
	let src = source.replace(/\r\n/g, "\n");
	if (redact) {
		// a private key block goes as one piece, never line by line
		// (PGP armor says "PRIVATE KEY BLOCK"; without an END line everything after BEGIN goes)
		src = src.replace(
			/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$(?![\s\S]))/g,
			() => {
				redactions++;
				return "[redacted private key]";
			},
		);
	}
	const lines = markPrivateSetext(src.split("\n"));
	const out = []; // [{ h1: title } | { line }]
	let inFence = false;
	let inComment = false;
	let inPrivateBlock = false;
	let redactNext = false; // previous line was "password:" with the value on this line
	let privLevel = 0;
	let started = false; // preamble is never synced
	let skipSection = false;

	const clean = (line) => {
		if (!redact) return line;
		const r = redactLine(line);
		redactions += r.hits.length;
		return r.text;
	};

	for (const raw of lines) {
		let line = raw.replace(OUR_MARKERS, "");
		// Private blocks count everywhere, also inside code fences: a stray unclosed ``` must
		// never expose a private block further down (fail closed).
		if (inPrivateBlock) {
			const end = line.search(/<!--\s*\/private\s*-->/i);
			if (end === -1) continue;
			inPrivateBlock = false;
			line = line.slice(end).replace(/<!--\s*\/private\s*-->/i, "");
		}
		// same-line private block, possibly several
		line = line.replace(
			/<!--\s*private\s*-->[\s\S]*?<!--\s*\/private\s*-->/gi,
			"",
		);
		const open = line.search(/<!--\s*private\s*-->/i);
		if (open !== -1) {
			inPrivateBlock = true;
			line = line.slice(0, open);
		}
		if (FENCE.test(line)) inFence = !inFence;
		if (inFence && PRIVATE_HEADING.test(line)) inFence = false; // fail closed
		const h = !inFence && !inComment ? line.match(HEADING) : null;
		if (h) {
			redactNext = false;
			const level = h[1].length;
			if (privLevel && level <= privLevel) privLevel = 0;
			if (level === 1) {
				started = true;
				privLevel = 0;
				skipSection = false;
				if (sections) {
					const def = sectionDef(h[2]);
					skipSection = !def || !sections.includes(def.key);
				}
			}
			if (!privLevel && PRIVATE_HEADING.test(line)) {
				privLevel = level;
				continue;
			}
			if (privLevel || skipSection || !started) continue;
			if (level === 1) out.push({ h1: clean(h[2].trim()) });
			else out.push({ line: clean(line.replace(/\s+$/, "")) });
			continue;
		}
		if (!started || privLevel || skipSection) {
			// still track comments so a comment opened in a skipped part is closed properly
			if (!inFence) {
				if (inComment && line.includes("-->")) inComment = false;
				else if (
					!inComment &&
					line.includes("<!--") &&
					!line.slice(line.lastIndexOf("<!--")).includes("-->")
				)
					inComment = true;
			}
			continue;
		}
		if (redactNext && line.trim()) {
			redactNext = false;
			redactions++;
			out.push({ line: "[redacted]" });
			continue;
		}
		if (line.trim()) redactNext = redact && labelAtEnd(line);
		if (!inFence) {
			if (inComment) {
				const end = line.indexOf("-->");
				if (end === -1) continue;
				inComment = false;
				line = line.slice(end + 3);
			}
			line = clean(line).replace(/<!--[\s\S]*?-->/g, "");
			const open = line.indexOf("<!--");
			if (open !== -1) {
				inComment = true;
				line = line.slice(0, open);
			}
			line = line.replace(/\s+$/, "");
		} else {
			line = clean(line);
		}
		out.push({ line });
	}

	// assemble: drop empty sections, trim and collapse blank lines
	const blocks = [];
	for (const item of out) {
		if (item.h1 !== undefined) blocks.push({ title: item.h1, body: [] });
		else if (blocks.length) blocks[blocks.length - 1].body.push(item.line);
	}
	const parts = [];
	for (const b of blocks) {
		const body = b.body;
		while (body.length && !body[0].trim()) body.shift();
		while (body.length && !body[body.length - 1].trim()) body.pop();
		if (!body.length) continue;
		const collapsed = [];
		for (const l of body) {
			if (
				!l.trim() &&
				collapsed.length &&
				!collapsed[collapsed.length - 1].trim()
			)
				continue;
			collapsed.push(l);
		}
		// a loop, not push(...collapsed): spreading a huge section overflows the call stack
		parts.push(`# ${b.title}`, "");
		for (const l of collapsed) parts.push(l);
		parts.push("");
	}
	const text = parts.join("\n").trim() + "\n";
	return {
		text,
		redactions,
		lines: text.trim() ? text.trim().split("\n").length : 0,
	};
}

/** A short plain-text version for chat apps (ChatGPT custom instructions, Claude.ai). */
export function renderShort(source, { max = 1500 } = {}) {
	const { text } = render(source, { sections: ["about", "rules"] });
	const out = [];
	for (const l of text.split("\n")) {
		if (!l.trim()) continue;
		const h = l.match(/^#+\s*(.+)/);
		out.push(
			h ? `${h[1]}:` : l.replace(/^\s*[-*]\s+/, "- ").replace(/^\s{2,}/, "  "),
		);
	}
	let result = "";
	for (const l of out) {
		if ((result + l + "\n").length > max) break;
		result += l + "\n";
	}
	return result.trim();
}
