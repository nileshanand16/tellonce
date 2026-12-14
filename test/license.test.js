// Trial and licence key logic. Network calls use a fake fetch; nothing leaves this machine.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import {
	activateKey,
	allowsApps,
	assertCanSync,
	blockedMessage,
	currentLicense,
	deactivateKey,
	isOurKey,
	licenseStatus,
	maskKey,
	planOfKey,
	readLicense,
	refreshIfDue,
	TRIAL_DAYS,
	trialReminder,
} from "../src/license.js";

const DAY = 86_400_000;
const NOW = new Date("2026-12-13T12:00:00Z");
const IDS = { storeId: 111, products: { terminal: 222, solo: 333 } };
const KEY = "ABCD1234-EF56-7890-GH12-IJKL3456MNOP";
const daysAgo = (n) => new Date(NOW.getTime() - n * DAY).toISOString();

beforeEach(() => {
	process.env.TELLONCE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "tl-lic-"));
});

/** A fake fetch that records calls and answers with the given body. */
function fakeFetch(body) {
	const calls = [];
	const impl = async (url, init) => {
		calls.push({
			url,
			params: Object.fromEntries(new URLSearchParams(init.body)),
		});
		if (body instanceof Error) throw body;
		return { json: async () => body };
	};
	return { impl, calls };
}

const activated = {
	activated: true,
	error: null,
	license_key: { status: "active", expires_at: null },
	instance: { id: "inst-1" },
	meta: { store_id: 111, product_id: 222, variant_name: "Yearly" },
};

test("trial: full access for 30 days, reminder in the last 5, then syncing stops", () => {
	assert.deepEqual(licenseStatus({ trialStartedAt: daysAgo(0) }, NOW), {
		kind: "trial",
		canSync: true,
		daysLeft: TRIAL_DAYS,
		warn: false,
	});
	const late = licenseStatus({ trialStartedAt: daysAgo(26) }, NOW);
	assert.equal(late.daysLeft, 4);
	assert.match(trialReminder(late), /ends in 4 days/);
	assert.equal(
		trialReminder(licenseStatus({ trialStartedAt: daysAgo(3) }, NOW)),
		null,
	);
	assert.equal(
		licenseStatus({ trialStartedAt: daysAgo(30) }, NOW).kind,
		"trial-ended",
	);
	assert.equal(
		licenseStatus({ trialStartedAt: daysAgo(30) }, NOW).canSync,
		false,
	);
});

test("trial starts once, on first check, and is not restarted later", () => {
	const first = currentLicense(NOW);
	assert.equal(first.trialStartedAt, NOW.toISOString());
	const later = currentLicense(new Date(NOW.getTime() + 5 * DAY));
	assert.equal(later.trialStartedAt, NOW.toISOString());
});

test("a key works offline, re-checks weekly, and pauses after 30 days without a check", () => {
	const base = { key: KEY, status: "active" };
	assert.equal(
		licenseStatus({ ...base, checkedAt: daysAgo(2) }, NOW).needsRecheck,
		false,
	);
	assert.equal(
		licenseStatus({ ...base, checkedAt: daysAgo(8) }, NOW).needsRecheck,
		true,
	);
	assert.equal(
		licenseStatus({ ...base, checkedAt: daysAgo(8) }, NOW).canSync,
		true,
	);
	assert.equal(
		licenseStatus({ ...base, checkedAt: daysAgo(31) }, NOW).kind,
		"offline-too-long",
	);
	assert.equal(
		licenseStatus({ ...base, status: "expired", checkedAt: daysAgo(1) }, NOW)
			.kind,
		"key-inactive",
	);
});

test("an ended trial blocks syncing with a clear next step", () => {
	fs.writeFileSync(
		path.join(process.env.TELLONCE_HOME, "license.json"),
		JSON.stringify({ trialStartedAt: daysAgo(40) }),
	);
	assert.throws(() => assertCanSync(NOW), /trial has ended.*tellonce activate/);
});

test("activate saves the key only when it belongs to our store and product", async () => {
	const ok = fakeFetch(activated);
	const state = await activateKey(` ${KEY} `, {
		fetchImpl: ok.impl,
		ids: IDS,
		now: NOW,
	});
	assert.equal(state.key, KEY);
	assert.equal(state.plan, "terminal", "the plan comes from the product id");
	assert.equal(readLicense().instanceId, "inst-1");
	assert.equal(ok.calls[0].params.license_key, KEY);
	assert.doesNotMatch(
		ok.calls[0].params.instance_name,
		new RegExp(os.hostname()),
		"no hostname is sent",
	);

	const foreign = fakeFetch({
		...activated,
		meta: { store_id: 999, product_id: 222 },
	});
	await assert.rejects(
		activateKey(KEY, { fetchImpl: foreign.impl, ids: IDS, now: NOW }),
		/not for Tell Once/,
	);
	assert.equal(
		foreign.calls[1].url.endsWith("/deactivate"),
		true,
		"frees the slot it just took",
	);
});

test("activate explains bad keys, refused keys, no network, and a store that is not set up", async () => {
	await assert.rejects(
		activateKey("short", { ids: IDS }),
		/does not look like a licence key/,
	);
	await assert.rejects(
		activateKey(KEY, {
			ids: { storeId: null, products: { terminal: null, solo: null } },
		}),
		/sales open at launch/,
	);
	const refused = fakeFetch({
		activated: false,
		error: "This license key has reached the activation limit.",
	});
	await assert.rejects(
		activateKey(KEY, { fetchImpl: refused.impl, ids: IDS }),
		/activation limit/,
	);
	const offline = fakeFetch(new Error("ENOTFOUND"));
	await assert.rejects(
		activateKey(KEY, { fetchImpl: offline.impl, ids: IDS }),
		/Could not reach the licence server/,
	);
	assert.equal(readLicense().key, undefined);
});

test("weekly re-check updates a cancelled key and keeps the old state when offline", async () => {
	const file = path.join(process.env.TELLONCE_HOME, "license.json");
	const saved = {
		key: KEY,
		instanceId: "inst-1",
		status: "active",
		checkedAt: daysAgo(10),
	};
	fs.writeFileSync(file, JSON.stringify(saved));

	const offline = fakeFetch(new Error("offline"));
	const afterOffline = await refreshIfDue({
		fetchImpl: offline.impl,
		now: NOW,
	});
	assert.equal(afterOffline.status, "active");
	assert.equal(afterOffline.checkedAt, saved.checkedAt);

	fs.writeFileSync(file, JSON.stringify(saved));
	const expired = fakeFetch({
		valid: false,
		license_key: { status: "expired" },
	});
	const next = await refreshIfDue({ fetchImpl: expired.impl, now: NOW });
	assert.equal(next.status, "expired");
	assert.equal(licenseStatus(next, NOW).canSync, false);

	fs.writeFileSync(file, JSON.stringify({ ...saved, checkedAt: daysAgo(1) }));
	const notDue = fakeFetch(new Error("should not be called"));
	await refreshIfDue({ fetchImpl: notDue.impl, now: NOW });
	assert.equal(
		notDue.calls.length,
		0,
		"no network call when a check is recent",
	);
});

test("deactivate frees the computer and forgets the key but keeps the trial date", async () => {
	const file = path.join(process.env.TELLONCE_HOME, "license.json");
	fs.writeFileSync(
		file,
		JSON.stringify({
			trialStartedAt: daysAgo(40),
			key: KEY,
			instanceId: "inst-1",
			status: "active",
		}),
	);
	const ok = fakeFetch({ deactivated: true });
	await deactivateKey({ fetchImpl: ok.impl });
	assert.deepEqual(readLicense(), { trialStartedAt: daysAgo(40) });
	await assert.rejects(
		deactivateKey({ fetchImpl: ok.impl }),
		/no key on this computer/,
	);
});

test("keys are masked, ownership needs both ids, and the product decides the plan", () => {
	assert.equal(maskKey(KEY), "ABCD…MNOP");
	assert.equal(maskKey("abc"), "****");
	assert.equal(isOurKey({ store_id: "111", product_id: "222" }, IDS), true);
	assert.equal(isOurKey({ store_id: 111, product_id: 223 }, IDS), false);
	assert.equal(
		isOurKey(
			{ store_id: 111, product_id: 222 },
			{ storeId: null, products: { terminal: null, solo: null } },
		),
		false,
	);
	assert.equal(planOfKey({ store_id: 111, product_id: 222 }, IDS), "terminal");
	assert.equal(planOfKey({ store_id: "111", product_id: "333" }, IDS), "solo");
	assert.equal(planOfKey({ store_id: 999, product_id: 333 }, IDS), null);
	/** @type {import("../src/license.js").LicenseStatus} */
	const licensed = { kind: "licensed", canSync: true };
	assert.equal(allowsApps({ plan: "solo" }, licensed), true);
	assert.equal(allowsApps({ plan: "terminal" }, licensed), false);
	assert.equal(
		allowsApps({ plan: "Yearly" }, licensed),
		false,
		"old keys count as Terminal",
	);
	assert.equal(
		allowsApps({ plan: "solo" }, { kind: "key-inactive", canSync: false }),
		false,
	);
	assert.equal(
		allowsApps({}, { kind: "trial", canSync: true, daysLeft: 9 }),
		false,
	);
});

/** A licensed state whose weekly check is due. */
function dueState() {
	const file = path.join(process.env.TELLONCE_HOME, "license.json");
	const saved = {
		key: KEY,
		instanceId: "inst-1",
		status: "active",
		checkedAt: daysAgo(10),
	};
	fs.writeFileSync(file, JSON.stringify(saved));
	return { file, saved };
}

test("a server error reply during a recheck keeps the key active", async () => {
	const { saved } = dueState();
	for (const body of [{ error: "Too many requests" }, null, "oops", []]) {
		const reply = fakeFetch(body);
		const next = await refreshIfDue({ fetchImpl: reply.impl, now: NOW });
		assert.equal(next.status, "active", `reply ${JSON.stringify(body)}`);
		assert.equal(next.checkedAt, saved.checkedAt);
		assert.equal(licenseStatus(next, NOW).canSync, true);
		dueState();
	}
});

test("a failed recheck is not retried on every command", async () => {
	dueState();
	const offline = fakeFetch(new Error("offline"));
	await refreshIfDue({ fetchImpl: offline.impl, now: NOW });
	await refreshIfDue({ fetchImpl: offline.impl, now: NOW });
	assert.equal(offline.calls.length, 1);
	const later = new Date(NOW.getTime() + DAY);
	await refreshIfDue({ fetchImpl: offline.impl, now: later });
	assert.equal(offline.calls.length, 2, "tries again a day later");
});

test("a recheck does not bring back a key removed while it was waiting", async () => {
	const { file } = dueState();
	const slow = {
		impl: async () => {
			fs.writeFileSync(file, JSON.stringify({ trialStartedAt: daysAgo(40) }));
			return {
				json: async () => ({ valid: true, license_key: { status: "active" } }),
			};
		},
	};
	await refreshIfDue({ fetchImpl: slow.impl, now: NOW });
	assert.equal(readLicense().key, undefined);
});

test("activation and deactivation survive a null or non-object reply", async () => {
	await assert.rejects(
		activateKey(KEY, { fetchImpl: fakeFetch(null).impl, ids: IDS, now: NOW }),
		/did not accept/,
	);
	dueState();
	await assert.rejects(
		deactivateKey({ fetchImpl: fakeFetch(null).impl }),
		/could not free/,
	);
});

test("server error text is shown without control characters", async () => {
	await assert.rejects(
		activateKey(KEY, {
			fetchImpl: fakeFetch({ activated: false, error: "bad\u001b[31m key" })
				.impl,
			ids: IDS,
			now: NOW,
		}),
		(/** @type {any} */ e) =>
			!e.message.includes("\u001b") && /bad\[31m key/.test(e.message),
	);
});

test("dates in the future do not stretch the trial or the offline grace", () => {
	const future = new Date(NOW.getTime() + 400 * DAY).toISOString();
	assert.equal(
		licenseStatus({ key: KEY, status: "active", checkedAt: future }, NOW)
			.needsRecheck,
		true,
	);
	const file = path.join(process.env.TELLONCE_HOME, "license.json");
	fs.writeFileSync(file, JSON.stringify({ trialStartedAt: future }));
	assert.equal(currentLicense(NOW).trialStartedAt, NOW.toISOString());
});

test("the offline message never says Infinity days", () => {
	const status = licenseStatus({ key: KEY, status: "active" }, NOW);
	assert.equal(status.canSync, false);
	assert.doesNotMatch(blockedMessage(status), /Infinity/);
});

test("a damaged licence file is reported and never replaced by a new trial", () => {
	const file = path.join(process.env.TELLONCE_HOME, "license.json");
	for (const bad of ["{ not json", "[1, 2]", "null", '"text"']) {
		fs.writeFileSync(file, bad);
		assert.throws(() => readLicense(), /license\.json is damaged/);
		assert.throws(() => currentLicense(NOW), /license\.json is damaged/);
		assert.throws(() => assertCanSync(NOW), /license\.json is damaged/);
		assert.equal(
			fs.readFileSync(file, "utf8"),
			bad,
			"the file is left as it was",
		);
	}
});

test("an empty licence file starts the trial like a missing one", () => {
	const file = path.join(process.env.TELLONCE_HOME, "license.json");
	fs.writeFileSync(file, "  \n");
	assert.deepEqual(readLicense(), {});
	assert.equal(currentLicense(NOW).trialStartedAt, NOW.toISOString());
});
