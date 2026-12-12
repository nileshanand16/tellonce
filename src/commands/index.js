// The command registry. Each entry:
//   run(ctx)          does the work; ctx is { args, flags }
//   mutating          true when it writes state, so main() runs it inside withLock()
//   readsStdin(ctx)   true when it will read stdin, so main() reads it before taking the lock
import { claudeCommands } from "./claude.js";
import { editCommands } from "./edit.js";
import { helpCommands } from "./help.js";
import { inspectCommands } from "./inspect.js";
import { privacyCommands } from "./privacy.js";
import { setupCommands } from "./setup.js";

/**
 * @typedef {{ args: string[], flags: Record<string, any> }} CommandContext
 * @typedef {{
 *   run: (ctx: CommandContext) => void,
 *   mutating?: boolean,
 *   readsStdin?: (ctx: CommandContext) => boolean,
 * }} Command
 */

/** @type {Readonly<Record<string, Command>>} */
export const COMMANDS = Object.freeze({
	...helpCommands,
	...setupCommands,
	...editCommands,
	...inspectCommands,
	...claudeCommands,
	...privacyCommands,
});

/** The command with this name, or null. */
export function findCommand(name) {
	return Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
}
