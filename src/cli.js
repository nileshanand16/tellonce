// Entry point: parse arguments, find the command, run it, turn errors into exit codes.
// The commands themselves live in src/commands/.
import fs from "node:fs";
import { findCommand } from "./commands/index.js";
import { c } from "./commands/output.js";
import { stdinText } from "./commands/shared.js";
import { refreshIfDue } from "./license.js";
import { tlHome, UserError, withLock } from "./util.js";

const VALUE_FLAGS = new Set(["max", "hours", "project", "session"]);

const EXIT_USAGE = 2;
/** Exit code for anything that is not the user's fault (sysexits EX_SOFTWARE). */
const EXIT_UNEXPECTED = 70;

/** Collect the values after --import, up to the next flag ("-" alone means stdin). */
function takeImports(argv, i, list) {
	let j = i;
	while (
		j + 1 < argv.length &&
		(!argv[j + 1].startsWith("-") || argv[j + 1] === "-")
	)
		list.push(argv[++j]);
	return j;
}

/** Split argv into positional args and --flags. */
function parseArgs(argv) {
	const args = [];
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--") {
			args.push(...argv.slice(i + 1));
			break;
		}
		if (a === "-h") flags.help = true;
		else if (a === "-v") flags.version = true;
		// real flags never contain spaces, so "--no-verify is banned" is text, not a flag
		else if (!a.startsWith("--") || a.length <= 2 || /\s/.test(a)) args.push(a);
		else {
			const eq = a.indexOf("=");
			const k = eq === -1 ? a.slice(2) : a.slice(2, eq);
			if (eq !== -1) flags[k] = a.slice(eq + 1);
			else if (k === "import") {
				flags.import = flags.import || [];
				i = takeImports(argv, i, flags.import);
			} else if (
				VALUE_FLAGS.has(k) &&
				i + 1 < argv.length &&
				!argv[i + 1].startsWith("-")
			)
				flags[k] = argv[++i];
			else flags[k] = true;
		}
	}
	return { args, flags };
}

/** The command to run. Takes the first positional arg off `args`. */
function commandName(args, flags) {
	const first = args.shift() || "help";
	if (flags.version || first === "--version") return "version";
	if (flags.help) return "help";
	return first;
}

function reportError(e) {
	if (e instanceof UserError) {
		console.error(c.red(e.message));
		process.exitCode = 1;
		return;
	}
	console.error(c.red(`Unexpected error: ${e.message}`));
	console.error(
		c.dim(
			"Each file is written whole or not at all, and backed up first, but some tools may already be updated. Run tellonce status to see where things are, and tellonce restore to undo. Run with TELLONCE_DEBUG=1 for details.",
		),
	);
	if (process.env.TELLONCE_DEBUG) console.error(e.stack);
	process.exitCode = EXIT_UNEXPECTED;
}

export async function main(argv) {
	const { args, flags } = parseArgs(argv);
	const name = commandName(args, flags);
	const command = findCommand(name);
	if (!command) {
		console.error(
			`${c.red(`Unknown command "${name}".`)} Run ${c.bold("tellonce help")}.`,
		);
		process.exitCode = EXIT_USAGE;
		return;
	}
	const ctx = { args, flags };
	try {
		fs.mkdirSync(tlHome(), { recursive: true, mode: 0o700 });
		// a folder made earlier by hand may be readable by others; it holds backups of your context
		if (process.platform !== "win32") {
			try {
				fs.chmodSync(tlHome(), 0o700);
			} catch {
				// not our folder to change (shared TELLONCE_HOME): the files inside are still 0600
			}
		}
		if (command.readsStdin?.(ctx)) stdinText();
		if (command.syncs) await refreshIfDue();
		if (command.mutating) withLock(() => command.run(ctx));
		else await command.run(ctx);
	} catch (e) {
		reportError(e);
	}
}
