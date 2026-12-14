// Trial and licence key commands: license, activate, deactivate.
import {
	activateKey,
	BUY_URL,
	blockedMessage,
	currentLicense,
	deactivateKey,
	licenseStatus,
	maskKey,
	PLAN_LABELS,
	refreshIfDue,
	TRIAL_DAYS,
} from "../license.js";
import { c } from "./output.js";

const DAY_MS = 86_400_000;

function trialEnd(state) {
	const end = new Date(
		Date.parse(state.trialStartedAt ?? "") + TRIAL_DAYS * DAY_MS,
	);
	return end.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

/** "Solo plan" or "Terminal plan"; keys saved before plans existed count as Terminal. */
function planLabel(state) {
	return `${state.plan === "solo" ? PLAN_LABELS.solo : PLAN_LABELS.terminal} plan`;
}

/** What the plan covers, in one line. */
function coverage(state) {
	if (state.plan === "solo")
		return "Terminal tools, Cursor and the short version for ChatGPT and Claude.ai.";
	const line =
		"Terminal tools: Claude Code, Codex and Gemini CLI. Apps and editors need Solo.";
	// Keys activated before plans existed have no plan saved; activating again reads it.
	return state.plan === "terminal"
		? line
		: `${line} Bought Solo? Run tellonce deactivate, then tellonce activate YOUR-KEY.`;
}

function ago(days) {
	if (!days) return "today";
	return days === 1 ? "yesterday" : `${days} days ago`;
}

async function license() {
	await refreshIfDue();
	const now = new Date();
	const state = currentLicense(now);
	const status = licenseStatus(state, now);
	if (status.kind === "trial") {
		const days = status.daysLeft === 1 ? "1 day" : `${status.daysLeft} days`;
		console.log(`${c.bold("Trial")}: ${days} left (ends ${trialEnd(state)}).`);
		console.log(
			"Covers terminal tools: Claude Code, Codex and Gemini CLI. Apps and editors need Solo.",
		);
		console.log(
			c.dim(`Get a key at ${BUY_URL}, then run: tellonce activate YOUR-KEY`),
		);
		return;
	}
	if (status.kind === "licensed") {
		console.log(
			`${c.green("Licensed")}: ${planLabel(state)}. Key ${maskKey(state.key)}.`,
		);
		console.log(coverage(state));
		console.log(
			c.dim(
				`Last checked ${ago(status.daysSinceCheck)}. Run tellonce deactivate to move it to another computer.`,
			),
		);
		return;
	}
	console.log(c.yellow(blockedMessage(status)));
}

async function activate({ args }) {
	const state = await activateKey(args[0]);
	console.log(
		`${c.green("Activated")}: ${planLabel(state)}. Key ${maskKey(state.key)}. Syncing works again.`,
	);
	console.log(coverage(state));
}

async function deactivate() {
	await deactivateKey();
	console.log(
		"This computer no longer uses your key. You can activate it on another computer now.",
	);
}

export const licenseCommands = {
	license: { run: license },
	activate: { run: activate },
	deactivate: { run: deactivate },
};
