// Per-session switch for loading the context in Claude Code ("context off for this session").
// Different from private mode: private mode stops saving; this stops loading.
import fs from "node:fs";
import { paths, readJson, writeJson } from "./util.js";

const DEFAULT_HOURS = 24;
/** A Claude Code session id as Tell Once accepts it: letters, digits, _ and -, at most 100. */
export const SESSION_ID = /^[\w-]{1,100}$/;

function load() {
	const p = readJson(paths.sessions(), {});
	const now = Date.now();
	/** @type {Record<string, string>} */
	const off = Object.create(null);
	const src = p && typeof p.off === "object" && p.off ? p.off : {};
	for (const [id, until] of Object.entries(src)) {
		if (typeof until === "string" && new Date(until).getTime() > now)
			off[id] = until;
	}
	return { off };
}

function store(s) {
	if (!Object.keys(s.off).length) {
		try {
			fs.unlinkSync(paths.sessions());
		} catch {}
		return;
	}
	writeJson(paths.sessions(), { off: { ...s.off } });
}

/** Is the context switched off for this Claude Code session? */
export function sessionOff(session) {
	if (!session) return false;
	return Object.hasOwn(load().off, session);
}

export function setSessionOff(session, off, { hours = DEFAULT_HOURS } = {}) {
	const s = load();
	if (off)
		s.off[session] = new Date(Date.now() + hours * 3600000).toISOString();
	else delete s.off[session];
	store(s);
	return sessionOff(session);
}
