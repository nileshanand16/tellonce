// Trial and licence key: 30 days free for everyone, then a key bought through Lemon Squeezy.
// Discounts (Dev Pass, students, contributors) happen at checkout, so this file treats every key the same.
// Plans: the trial and a Terminal key cover terminal tools only. Apps and editors (Cursor, the short
// version for ChatGPT and Claude.ai) need a Solo key. The plan comes from the product the key was bought for.
// Only syncing stops after the trial. Nothing is deleted and unsync always works.
import os from "node:os";
import {
	paths,
	readText,
	tildify,
	UserError,
	withLock,
	writeText,
} from "./util.js";

export const TRIAL_DAYS = 30;
const DAY_MS = 86_400_000;
/** Start reminding this many days before the trial ends. */
const WARN_DAYS = 5;
/** Re-check a key with Lemon Squeezy when the last check is older than this. */
const RECHECK_DAYS = 7;
/** Keep working offline this long after the last successful check. */
const OFFLINE_GRACE_DAYS = 30;
const REQUEST_TIMEOUT_MS = 10_000;
/** After a failed recheck, wait this long before trying the network again. */
const RETRY_AFTER_MS = 6 * 3_600_000;
/** Clock differences smaller than this are not treated as a date in the future. */
const CLOCK_SKEW_MS = DAY_MS;
const KEY_PATTERN = /^[A-Za-z0-9-]{8,100}$/;
const API = "https://api.lemonsqueezy.com/v1/licenses";

/** Our Lemon Squeezy store and one product per plan. Filled in once the store exists; until then keys cannot be activated. */
export const STORE = Object.freeze({
	storeId: null,
	products: Object.freeze({ terminal: null, solo: null }),
});
export const PLAN_LABELS = Object.freeze({
	terminal: "Terminal",
	solo: "Solo",
});
export const BUY_URL = "https://nileshanand16.github.io/tellonce-site/#pricing";

/**
 * @typedef {{
 *   trialStartedAt?: string, key?: string, instanceId?: string, status?: string,
 *   plan?: string, expiresAt?: string | null, checkedAt?: string, lastAttemptAt?: string,
 * }} LicenseState
 * @typedef {{
 *   kind: "trial" | "trial-ended" | "licensed" | "key-inactive" | "offline-too-long",
 *   canSync: boolean, daysLeft?: number, warn?: boolean, needsRecheck?: boolean, daysSinceCheck?: number,
 * }} LicenseStatus
 * @typedef {"terminal" | "solo"} Plan
 * @typedef {{ storeId: number | null, products: { terminal: number | null, solo: number | null } }} StoreIds
 * @typedef {(url: string, init: object) => Promise<{ json: () => Promise<any> }>} FetchLike
 */

/**
 * The saved licence state. A missing or empty file is a fresh start. A damaged file is an
 * error and is never overwritten: treating it as empty would silently drop a paid key.
 * @returns {LicenseState}
 */
export function readLicense() {
	const file = paths.license();
	const raw = readText(file);
	if (raw == null || !raw.trim()) return {};
	let data;
	try {
		data = JSON.parse(raw);
	} catch {
		data = null;
	}
	if (data && typeof data === "object" && !Array.isArray(data)) return data;
	throw new UserError(
		`${tildify(file)} is damaged, so Tell Once cannot tell your trial or key. Fix it by hand, or delete it and run tellonce activate YOUR-KEY again.`,
	);
}

/** @param {LicenseState} state */
function saveLicense(state) {
	withLock(() =>
		writeText(paths.license(), `${JSON.stringify(state, null, 2)}\n`, {
			secure: true,
		}),
	);
}

/** Whole days from an ISO date to now, or Infinity for a missing or broken date. */
function daysSince(iso, now) {
	const t = Date.parse(iso ?? "");
	return Number.isNaN(t) ? Infinity : Math.floor((now.getTime() - t) / DAY_MS);
}

/**
 * Where this computer stands. Pure: reads nothing, writes nothing.
 * @param {LicenseState} state
 * @param {Date} now
 * @returns {LicenseStatus}
 */
export function licenseStatus(state, now) {
	if (state.key) {
		if (state.status !== "active")
			return { kind: "key-inactive", canSync: false };
		const daysSinceCheck = daysSince(state.checkedAt, now);
		if (daysSinceCheck > OFFLINE_GRACE_DAYS)
			return { kind: "offline-too-long", canSync: false, daysSinceCheck };
		return {
			kind: "licensed",
			canSync: true,
			// A check dated in the future means a wrong clock or an edited file: check again.
			needsRecheck: daysSinceCheck >= RECHECK_DAYS || daysSinceCheck < 0,
			daysSinceCheck,
		};
	}
	const used = Math.max(0, daysSince(state.trialStartedAt, now));
	const daysLeft = TRIAL_DAYS - used;
	if (daysLeft <= 0)
		return { kind: "trial-ended", canSync: false, daysLeft: 0 };
	return {
		kind: "trial",
		canSync: true,
		daysLeft,
		warn: daysLeft <= WARN_DAYS,
	};
}

/** The saved state, starting the trial clock the first time it is asked for. */
export function currentLicense(now = new Date()) {
	const state = readLicense();
	if (state.key || isPlausibleStart(state.trialStartedAt, now)) return state;
	const started = { ...state, trialStartedAt: now.toISOString() };
	saveLicense(started);
	return started;
}

/** A trial start that is a real date and not in the future. */
function isPlausibleStart(iso, now) {
	const t = Date.parse(iso ?? "");
	return !Number.isNaN(t) && t <= now.getTime() + CLOCK_SKEW_MS;
}

/** Server text with control characters removed, so it cannot restyle the terminal. */
function cleanText(value) {
	return Array.from(String(value ?? ""))
		.filter((ch) => {
			const code = ch.charCodeAt(0);
			return code >= 0x20 && (code < 0x7f || code > 0x9f);
		})
		.join("")
		.slice(0, 200);
}

/** A key with only its first and last four characters showing. */
export function maskKey(key) {
	if (!key || key.length <= 8) return "****";
	return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

/** Why syncing is paused, in plain words, with what to do next. */
export function blockedMessage(status) {
	const activate = "tellonce activate YOUR-KEY";
	if (status.kind === "trial-ended")
		return `Your ${TRIAL_DAYS}-day trial has ended. Your file is safe and your tools keep what they already have. To sync again, get a key at ${BUY_URL} and run: ${activate}`;
	if (status.kind === "key-inactive")
		return `Your key is no longer active (expired, cancelled or disabled). Your file is safe. Renew at ${BUY_URL}, then run: ${activate}`;
	return `Tell Once could not check your key for over ${OFFLINE_GRACE_DAYS} days. Connect to the internet once and run any sync again.`;
}

/** Throw if this computer may not sync right now. */
export function assertCanSync(now = new Date()) {
	const status = licenseStatus(currentLicense(now), now);
	if (!status.canSync) throw new UserError(blockedMessage(status));
	return status;
}

/** A quiet reminder near the end of the trial, or null. */
export function trialReminder(status) {
	if (status.kind !== "trial" || !status.warn) return null;
	const days = status.daysLeft === 1 ? "1 day" : `${status.daysLeft} days`;
	return `Your trial ends in ${days}. Get a key at ${BUY_URL}`;
}

/**
 * One call to the Lemon Squeezy License API. Sends only the key, a computer label and the instance id.
 * @param {"activate" | "validate" | "deactivate"} action
 * @param {Record<string, string>} params
 * @param {FetchLike} fetchImpl
 */
async function callApi(action, params, fetchImpl) {
	const res = await fetchImpl(`${API}/${action}`, {
		method: "POST",
		headers: {
			Accept: "application/json",
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: new URLSearchParams(params).toString(),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	const data = await res.json().catch(() => null);
	// Anything that is not a JSON object (null, text, a list) counts as no answer.
	return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

/**
 * The plan a key was bought for, or null when it is not one of our products.
 * @param {any} meta Lemon Squeezy's `meta` object
 * @param {StoreIds} ids
 * @returns {Plan | null}
 */
export function planOfKey(meta, ids) {
	if (ids.storeId == null || Number(meta?.store_id) !== ids.storeId)
		return null;
	for (const plan of /** @type {Plan[]} */ (["terminal", "solo"])) {
		const id = ids.products[plan];
		if (id != null && Number(meta?.product_id) === id) return plan;
	}
	return null;
}

/** True when Lemon Squeezy says this key belongs to our store and one of our products. */
export function isOurKey(meta, ids) {
	return planOfKey(meta, ids) != null;
}

/** True when no product id is filled in yet, so keys cannot be activated. */
function salesClosed(ids) {
	return (
		ids.storeId == null ||
		(ids.products.terminal == null && ids.products.solo == null)
	);
}

/**
 * True when this computer may sync apps and editors: only with a working Solo key.
 * The trial and Terminal cover terminal tools only.
 * @param {LicenseState} state
 * @param {LicenseStatus} status
 */
export function allowsApps(state, status) {
	return status.kind === "licensed" && state.plan === "solo";
}

/** The plain line shown when an app or editor is skipped because it needs Solo. */
export function needsSoloMessage(what) {
	return `${what} needs the Solo plan. Your trial and the Terminal plan cover Claude Code, Codex and Gemini CLI. See ${BUY_URL}`;
}

/** The label this computer gets in the Lemon Squeezy dashboard. No hostname or user name. */
function instanceName() {
	return `Tell Once CLI (${os.platform()})`;
}

/**
 * Activate a key on this computer and save it.
 * @param {string} rawKey
 * @param {{ fetchImpl?: FetchLike, ids?: StoreIds, now?: Date }} [options]
 */
export async function activateKey(rawKey, options = {}) {
	const {
		fetchImpl = globalThis.fetch,
		ids = STORE,
		now = new Date(),
	} = options;
	const key = String(rawKey ?? "").trim();
	if (!KEY_PATTERN.test(key))
		throw new UserError(
			"That does not look like a licence key. Copy it from the email you got after buying.",
		);
	if (salesClosed(ids))
		throw new UserError(
			`Keys cannot be activated yet: sales open at launch. Your trial keeps working. See ${BUY_URL}`,
		);
	const data = await request(
		"activate",
		{ license_key: key, instance_name: instanceName() },
		fetchImpl,
	);
	if (!data.activated)
		throw new UserError(
			`Lemon Squeezy did not accept this key: ${cleanText(data.error) || "unknown reason"}.`,
		);
	const plan = planOfKey(data.meta, ids);
	if (!plan) {
		await request(
			"deactivate",
			{ license_key: key, instance_id: data.instance?.id ?? "" },
			fetchImpl,
		).catch(() => {});
		throw new UserError("This key is not for Tell Once.");
	}
	const state = {
		...readLicense(),
		key,
		instanceId: String(data.instance?.id ?? ""),
		status: data.license_key?.status ?? "active",
		plan,
		expiresAt: data.license_key?.expires_at ?? null,
		checkedAt: now.toISOString(),
	};
	saveLicense(state);
	return state;
}

/** A network call that turns connection problems into a plain message. */
async function request(action, params, fetchImpl) {
	try {
		return await callApi(action, params, fetchImpl);
	} catch {
		throw new UserError(
			"Could not reach the licence server. Check your internet connection and try again.",
		);
	}
}

/** True when a recheck failed recently, so the network is not tried on every command. */
function triedRecently(state, now) {
	const t = Date.parse(state.lastAttemptAt ?? "");
	return (
		!Number.isNaN(t) && t <= now.getTime() && now.getTime() - t < RETRY_AFTER_MS
	);
}

/**
 * Save a recheck result, unless the key changed while the request was in flight
 * (for example a deactivate in another terminal). Re-reads the file so nothing newer is lost.
 * @param {LicenseState} before
 * @param {Partial<LicenseState>} changes
 */
function saveRecheck(before, changes) {
	return withLock(() => {
		const latest = readLicense();
		if (latest.key !== before.key || latest.instanceId !== before.instanceId)
			return latest;
		const next = { ...latest, ...changes };
		saveLicense(next);
		return next;
	});
}

/**
 * Re-check a saved key when the last check is a week old. Offline is fine: the old state stays.
 * Only a clear answer from Lemon Squeezy changes the key's status; errors and odd replies do not.
 * @param {{ fetchImpl?: FetchLike, now?: Date }} [options]
 */
export async function refreshIfDue(options = {}) {
	const { fetchImpl = globalThis.fetch, now = new Date() } = options;
	let state;
	try {
		state = readLicense();
	} catch (e) {
		// a damaged file is reported by the sync that needs it; commands that only read go on
		if (e instanceof UserError) return {};
		throw e;
	}
	if (!state.key) return state;
	const status = licenseStatus(state, now);
	if (status.kind === "licensed" && !status.needsRecheck) return state;
	if (triedRecently(state, now)) return state;
	let data;
	try {
		data = await callApi(
			"validate",
			{ license_key: state.key, instance_id: state.instanceId ?? "" },
			fetchImpl,
		);
	} catch {
		data = {};
	}
	if (typeof data.valid !== "boolean")
		return saveRecheck(state, { lastAttemptAt: now.toISOString() });
	const { lastAttemptAt, ...rest } = state;
	return saveRecheck(rest, {
		status: data.valid ? "active" : (data.license_key?.status ?? "inactive"),
		expiresAt: data.license_key?.expires_at ?? state.expiresAt ?? null,
		checkedAt: now.toISOString(),
		lastAttemptAt: undefined,
	});
}

/**
 * Free this computer's slot so the key can be used on another one, and forget the key here.
 * @param {{ fetchImpl?: FetchLike }} [options]
 */
export async function deactivateKey(options = {}) {
	const { fetchImpl = globalThis.fetch } = options;
	const state = readLicense();
	if (!state.key) throw new UserError("There is no key on this computer.");
	const data = await request(
		"deactivate",
		{ license_key: state.key, instance_id: state.instanceId ?? "" },
		fetchImpl,
	);
	if (!data.deactivated && !/not found/i.test(cleanText(data.error)))
		throw new UserError(
			`Lemon Squeezy could not free this computer: ${cleanText(data.error) || "unknown reason"}.`,
		);
	const {
		key,
		instanceId,
		status,
		plan,
		expiresAt,
		checkedAt,
		lastAttemptAt,
		...rest
	} = state;
	saveLicense(rest);
	return rest;
}
