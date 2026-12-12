// Terminal output shared by every command: version, colors, findings, safe line printing.
import fs from "node:fs";
import { mask, scanLine } from "../secrets.js";

export const VERSION = JSON.parse(
	fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).version;

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));

/** ANSI colors, off when stdout is not a terminal or NO_COLOR is set. */
export const c = {
	bold: paint(1),
	dim: paint(2),
	red: paint(31),
	yellow: paint(33),
	green: paint(32),
	cyan: paint(36),
};

/** Count findings by level: { error, warn, info }. */
export function countLevels(findings) {
	const n = (level) => findings.filter((f) => f.level === level).length;
	return { error: n("error"), warn: n("warn"), info: n("info") };
}

/** Print health check findings followed by a one line summary. */
export function printFindings(findings) {
	if (!findings.length) {
		console.log(c.green("✓ Healthy. Nothing to fix."));
		return;
	}
	const icon = { error: c.red("✗"), warn: c.yellow("!"), info: c.cyan("i") };
	for (const f of findings)
		console.log(
			`${icon[f.level]} ${f.line ? c.dim(`line ${f.line}: `) : ""}${f.message}`,
		);
	const n = countLevels(findings);
	console.log(
		c.dim(`\n${n.error} to fix, ${n.warn} warnings, ${n.info} notes`),
	);
}

/** Text safe to print: private lines hidden, secrets masked. */
export function safeLine(text, isPrivate) {
	if (isPrivate) return c.dim("(private line)");
	return scanLine(text).reduce(
		(acc, h) => acc.split(h.value).join(mask(h.value)),
		text.trim(),
	);
}

/** Local date and time for an epoch or ISO value. */
export function when(time) {
	return new Date(time).toLocaleString();
}
