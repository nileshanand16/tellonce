// "Off the record" mode: while on, nothing gets saved to the context file.
// It can cover one Claude Code session (by session id) or everything.
import fs from "node:fs";
import { paths, readJson, writeJson } from "./util.js";

/** How long private mode lasts when no --hours is given. */
export const DEFAULT_PRIVATE_HOURS = 12;

function load() {
	const p = readJson(paths.privateFlag(), {});
	const now = Date.now();
	const live = (u) => u && new Date(u).getTime() > now;
	// null prototype: a session id like "constructor" must not find Object methods
	const clean = {
		all: live(p.all) ? p.all : null,
		sessions: Object.create(null),
	};
	for (const [id, until] of Object.entries(p.sessions || {}))
		if (live(until)) clean.sessions[id] = until;
	return clean;
}

function store(p) {
	if (!p.all && !Object.keys(p.sessions).length) {
		try {
			fs.unlinkSync(paths.privateFlag());
		} catch {}
		return;
	}
	writeJson(paths.privateFlag(), p);
}

/** @returns {{ on: boolean, scope?: 'all'|'session', until?: string }} */
export function privateStatus(session = process.env.TELLONCE_SESSION) {
	const p = load();
	if (p.all) return { on: true, scope: "all", until: p.all };
	if (session && Object.hasOwn(p.sessions, session))
		return { on: true, scope: "session", until: p.sessions[session] };
	return { on: false };
}

export function setPrivate(
	on,
	{
		session = process.env.TELLONCE_SESSION,
		hours = DEFAULT_PRIVATE_HOURS,
		all = false,
	} = {},
) {
	const p = load();
	const until = new Date(Date.now() + hours * 3600000).toISOString();
	if (on) {
		if (all || !session) p.all = until;
		else p.sessions[session] = until;
		store(p);
		return { on: true, scope: all || !session ? "all" : "session", until };
	}
	if (all || !session) {
		p.all = null;
		if (all) p.sessions = Object.create(null);
	} else delete p.sessions[session];
	store(p);
	return privateStatus(session);
}
