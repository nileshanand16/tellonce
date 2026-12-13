// Trial and licence key: 30 days free for everyone, then a key bought through Lemon Squeezy.
// Discounts (Dev Pass, students, contributors) happen at checkout, so this file treats every key the same.
// Only syncing stops after the trial. Nothing is deleted and unsync always works.
import os from "node:os";
import { paths, readText, UserError, writeText } from "./util.js";

export const TRIAL_DAYS = 30;
const DAY_MS = 86_400_000;
/** Start reminding this many days before the trial ends. */
const WARN_DAYS = 5;
/** Re-check a key with Lemon Squeezy when the last check is older than this. */
const RECHECK_DAYS = 7;
/** Keep working offline this long after the last successful check. */
const OFFLINE_GRACE_DAYS = 30;
const REQUEST_TIMEOUT_MS = 10_000;
const KEY_PATTERN = /^[A-Za-z0-9-]{8,100}$/;
const API = "https://api.lemonsqueezy.com/v1/licenses";

/** Our Lemon Squeezy store and product. Filled in once the store exists; until then keys cannot be activated. */
export const STORE = Object.freeze({ storeId: null, productId: null });
export const BUY_URL = "https://nileshanand16.github.io/tellonce-site/#pricing";

/**
 * @typedef {{
 *   trialStartedAt?: string, key?: string, instanceId?: string, status?: string,
 *   plan?: string, expiresAt?: string | null, checkedAt?: string,
 * }} LicenseState
 * @typedef {{
 *   kind: "trial" | "trial-ended" | "licensed" | "key-inactive" | "offline-too-long",
 *   canSync: boolean, daysLeft?: number, warn?: boolean, needsRecheck?: boolean, daysSinceCheck?: number,
 * }} LicenseStatus
 * @typedef {{ storeId: number | null, productId: number | null }} StoreIds
 * @typedef {(url: string, init: object) => Promise<{ json: () => Promise<any> }>} FetchLike
 */

/** @returns {LicenseState} */
export function readLicense() {
	const raw = readText(paths.license());
	if (raw == null) return {};
	try {
		const data = JSON.parse(raw);
		return data && typeof data === "object" ? data : {};
	} catch {
		return {};
	}
}

/** @param {LicenseState} state */
function saveLicense(state) {
	writeText(paths.license(), `${JSON.stringify(state, null, 2)}\n`, {
		secure: true,
	});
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
			needsRecheck: daysSinceCheck >= RECHECK_DAYS,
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
	if (state.key || !Number.isNaN(Date.parse(state.trialStartedAt ?? "")))
		return state;
	const started = { ...state, trialStartedAt: now.toISOString() };
	saveLicense(started);
	return started;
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
	return `Tell Once could not check your key for ${status.daysSinceCheck} days. Connect to the internet once and run any sync again.`;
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
	return res.json();
}

/** True when Lemon Squeezy says this key belongs to our store and product. */
export function isOurKey(meta, ids) {
	return (
		ids.storeId != null &&
		ids.productId != null &&
		Number(meta?.store_id) === ids.storeId &&
		Number(meta?.product_id) === ids.productId
	);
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
	if (ids.storeId == null || ids.productId == null)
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
			`Lemon Squeezy did not accept this key: ${data.error || "unknown reason"}.`,
		);
	if (!isOurKey(data.meta, ids)) {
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
		plan: data.meta?.variant_name ?? "",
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

/**
 * Re-check a saved key when the last check is a week old. Offline is fine: the old state stays.
 * @param {{ fetchImpl?: FetchLike, now?: Date }} [options]
 */
export async function refreshIfDue(options = {}) {
	const { fetchImpl = globalThis.fetch, now = new Date() } = options;
	const state = readLicense();
	if (!state.key) return state;
	const status = licenseStatus(state, now);
	if (status.kind === "licensed" && !status.needsRecheck) return state;
	let data;
	try {
		data = await callApi(
			"validate",
			{ license_key: state.key, instance_id: state.instanceId ?? "" },
			fetchImpl,
		);
	} catch {
		return state;
	}
	const next = {
		...state,
		status: data.valid ? "active" : (data.license_key?.status ?? "inactive"),
		expiresAt: data.license_key?.expires_at ?? state.expiresAt ?? null,
		checkedAt: now.toISOString(),
	};
	saveLicense(next);
	return next;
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
	if (!data.deactivated && !/not found/i.test(data.error ?? ""))
		throw new UserError(
			`Lemon Squeezy could not free this computer: ${data.error || "unknown reason"}.`,
		);
	const { key, instanceId, status, plan, expiresAt, checkedAt, ...rest } =
		state;
	saveLicense(rest);
	return rest;
}
