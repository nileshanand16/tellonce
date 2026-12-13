// Changing the context file: add, replace, remove, edit.
import { spawnSync } from "node:child_process";
import { check } from "../check.js";
import {
	addBullet,
	contentLines,
	normFact,
	parse,
	resolveSection,
	SECTIONS,
	serialize,
} from "../context.js";
import { mask, scanLine } from "../secrets.js";
import { UserError } from "../util.js";
import { c, safeLine } from "./output.js";
import {
	assertNotPrivate,
	privateLineSet,
	requireContext,
	saveAndSync,
	stdinText,
} from "./shared.js";

const SECTION_KEYS = SECTIONS.map((s) => s.key).join(", ");
const HEADING = /^#{1,6}\s/;
const COMMENT = /^\s*<!--/;

function validateFact(fact, flags) {
	if (/\n/.test(fact)) throw new UserError("Add one line at a time.");
	if (HEADING.test(fact) || COMMENT.test(fact))
		throw new UserError("A fact cannot be a heading or a comment.");
	assertNotPrivate(flags);
	const hits = scanLine(fact).filter((h) => h.kind === "secret");
	if (hits.length && !flags.force)
		throw new UserError(
			`That looks like a secret (${hits.map((h) => `${h.name}: ${mask(h.value)}`).join(", ")}). Not saved. Use --force to save it anyway.`,
		);
}

/** Conflict warnings that `next` has and `before` did not. */
function newConflicts(before, next) {
	const sig = (f) => f.message.replace(/line \d+/g, "");
	const conflicts = (text) =>
		check(text).findings.filter((f) => f.type === "conflict");
	const old = new Set(conflicts(before).map(sig));
	return conflicts(next).filter((f) => !old.has(sig(f)));
}

function add({ args, flags }) {
	const [sectionKey, ...rest] = args;
	// --stdin: the fact comes from stdin, so quotes, backticks and $ need no shell escaping
	const fact = (flags.stdin ? stdinText() : rest.join(" ")).trim();
	if (!sectionKey || !fact)
		throw new UserError(
			`Usage: tellonce add <section> "<fact>"\nSections: ${SECTION_KEYS} (or the title of a section you already have)`,
		);
	validateFact(fact, flags);

	const { file, text } = requireContext();
	const doc = parse(text);
	const key = resolveSection(doc, sectionKey);
	if (!key)
		throw new UserError(
			`Unknown section "${sectionKey}". Use one of: ${SECTION_KEYS}, or the exact title of a section in your file.`,
		);
	const n = normFact(fact);
	if (!n) throw new UserError("That fact is empty.");
	const dup = contentLines(text).find((l) => normFact(l.text) === n);
	if (dup) {
		console.log(
			c.dim(`Already in your context (line ${dup.line}). Nothing changed.`),
		);
		return;
	}
	const section = addBullet(doc, key, fact);
	const next = serialize(doc);
	const conflicts = newConflicts(text, next);
	saveAndSync(file, next, flags, "add");
	console.log(`${c.green("+")} Saved to ${c.bold(section.title)}: ${fact}`);
	for (const f of conflicts) console.log(`${c.yellow("!")} ${f.message}`);
}

/** Replace `from` with `to` in content lines only, never headings or comment/marker lines. */
function replaceInContent(text, from, to) {
	const priv = privateLineSet(text);
	const touched = [];
	let count = 0;
	const lines = text.split("\n").map((l, i) => {
		if (!l.includes(from) || HEADING.test(l) || COMMENT.test(l)) return l;
		count += l.split(from).length - 1;
		const out = l.split(from).join(to);
		touched.push({ line: i + 1, after: out, private: priv.has(i + 1) });
		return out;
	});
	return { next: lines.join("\n"), count, touched };
}

function replace({ args, flags }) {
	const [from, to] = args;
	if (!from || to == null)
		throw new UserError('Usage: tellonce replace "<old text>" "<new text>"');
	assertNotPrivate(flags);
	const { file, text } = requireContext();
	const { next, count, touched } = replaceInContent(text, from, to);
	if (!count) {
		const inHeading = text.split("\n").some((l) => l.includes(from));
		throw new UserError(
			inHeading
				? `"${from}" only appears in headings or comments. Edit those with \`tellonce edit\`.`
				: `"${from}" is not in your context.`,
		);
	}
	for (const t of touched)
		console.log(
			`  ${c.dim(`line ${t.line}:`)} ${safeLine(t.after, t.private)}`,
		);
	if (flags["dry-run"]) {
		console.log(
			c.yellow(`Would replace ${count} occurrence(s). Nothing changed.`),
		);
		return;
	}
	saveAndSync(file, next, flags, "replace");
	console.log(
		`${c.green("✓")} Replaced ${count} occurrence(s) of "${from}" with "${to}"`,
	);
}

const UNDERLINE = /^ {0,3}(=+|-+)\s*$/;

/**
 * Headings (also indented or underlined ones) can never be removed: removing a
 * "(private)" heading would expose what it hides.
 */
function isHeadingAt(lines, i) {
	const l = lines[i];
	if (/^ {0,3}#{1,6}\s/.test(l) || UNDERLINE.test(l)) return true;
	const next = lines[i + 1];
	return (
		next !== undefined && UNDERLINE.test(next) && /\(private\)\s*$/i.test(l)
	);
}

function remove({ args, flags }) {
	const needle = args.join(" ");
	if (!needle)
		throw new UserError('Usage: tellonce remove "<text in the line>"');
	assertNotPrivate(flags);
	const { file, text } = requireContext();
	const lines = text.split("\n");
	const priv = privateLineSet(text);
	const show = (i) => safeLine(lines[i], priv.has(i + 1));
	// never headings, and never comment/marker lines like "<!-- private -->"
	const hits = lines
		.map((_, i) => i)
		.filter(
			(i) =>
				lines[i].includes(needle) &&
				!isHeadingAt(lines, i) &&
				!/<!--/.test(lines[i]),
		);
	if (!hits.length)
		throw new UserError(
			`No removable line contains "${needle}" (headings and comment lines are edited with \`tellonce edit\`).`,
		);
	if (hits.length > 1)
		throw new UserError(
			`${hits.length} lines match. Be more specific:\n${hits.map((i) => `  line ${i + 1}: ${show(i)}`).join("\n")}`,
		);
	const [i] = hits;
	const removed = show(i);
	const next = lines.filter((_, j) => j !== i).join("\n");
	saveAndSync(file, next, flags, "remove");
	console.log(`${c.green("−")} Removed line ${i + 1}: ${removed}`);
}

function editorCommand(file) {
	const editor = process.env.VISUAL || process.env.EDITOR;
	if (editor)
		return spawnSync(`${editor} "${file}"`, { stdio: "inherit", shell: true });
	if (process.platform === "darwin")
		return spawnSync("open", ["-t", file], { stdio: "inherit" });
	if (process.platform === "win32")
		return spawnSync("notepad", [file], { stdio: "inherit" });
	return spawnSync("xdg-open", [file], { stdio: "inherit" });
}

function edit() {
	const { file } = requireContext();
	const r = editorCommand(file);
	if (!r || r.error || r.status !== 0)
		console.log(`Open this file in any editor: ${file}`);
}

export const editCommands = {
	add: {
		run: add,
		mutating: true,
		syncs: true,
		readsStdin: ({ flags }) => !!flags.stdin,
	},
	replace: { run: replace, mutating: true, syncs: true },
	remove: { run: remove, mutating: true, syncs: true },
	edit: { run: edit },
};
