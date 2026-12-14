import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export class UserError extends Error {}

export function homeDir() {
	return process.env.TELLONCE_USER_HOME || os.homedir();
}

/** Folder that holds context.md, config.json, state and backups. */
export function tlHome() {
	return process.env.TELLONCE_HOME || path.join(homeDir(), ".tellonce");
}

export const paths = {
	context: () => path.join(tlHome(), "context.md"),
	config: () => path.join(tlHome(), "config.json"),
	state: () => path.join(tlHome(), "state.json"),
	privateFlag: () => path.join(tlHome(), "private.json"),
	lock: () => path.join(tlHome(), ".lock"),
	backups: () => path.join(tlHome(), "backups"),
	originals: () => path.join(tlHome(), "originals"),
	backupIndex: () => path.join(tlHome(), "backups", "index.json"),
	sessions: () => path.join(tlHome(), "sessions.json"),
	claudeContext: () => path.join(tlHome(), "claude-context.md"),
	license: () => path.join(tlHome(), "license.json"),
};

export function expandHome(p) {
	if (!p) return p;
	if (p === "~") return homeDir();
	if (p.startsWith("~/") || p.startsWith("~\\"))
		return path.join(homeDir(), p.slice(2));
	return p;
}

export function tildify(p) {
	const h = homeDir();
	return p === h
		? "~"
		: p.startsWith(h + path.sep)
			? `~${p.slice(h.length)}`
			: p;
}

export function exists(p) {
	try {
		fs.accessSync(p);
		return true;
	} catch {
		return false;
	}
}

export function readText(p, fallback = null) {
	try {
		return fs.readFileSync(p, "utf8");
	} catch (e) {
		if (e.code === "ENOENT" || e.code === "ENOTDIR") return fallback;
		throw new UserError(`Cannot read ${tildify(p)}: ${e.code || e.message}`);
	}
}

/** Follow symlinks so a linked file (e.g. CLAUDE.md in a dotfiles repo) is updated in place. */
export function realTarget(p) {
	try {
		return fs.realpathSync(p);
	} catch {
		// dangling or missing: follow one level of link if it is a link
		try {
			const l = fs.readlinkSync(p);
			return realParent(path.resolve(path.dirname(p), l));
		} catch {
			return realParent(p);
		}
	}
}

/**
 * A file that does not exist yet: resolve the folder it will be created in, so the
 * same file gets the same key before and after it exists (e.g. ~/.codex as a symlink
 * to a dotfiles repo). Otherwise unsync would not recognise a file Tell Once created.
 */
function realParent(p) {
	try {
		return path.join(fs.realpathSync(path.dirname(p)), path.basename(p));
	} catch {
		return p;
	}
}

/**
 * Atomic write: temp file in the same folder, then rename. Follows symlinks, keeps the
 * file mode, refuses read-only files. `secure` creates new files readable only by you.
 */
export function writeText(p, text, { secure = false } = {}) {
	const target = realTarget(p);
	if (path.resolve(p).startsWith(path.resolve(tlHome()) + path.sep))
		secure = true;
	fs.mkdirSync(path.dirname(target), {
		recursive: true,
		...(secure ? { mode: 0o700 } : {}),
	});
	let mode = secure ? 0o600 : undefined;
	try {
		mode = fs.statSync(target).mode & 0o7777;
		fs.accessSync(target, fs.constants.W_OK);
	} catch (e) {
		if (e.code === "EACCES" || e.code === "EPERM")
			throw new UserError(
				`${tildify(p)} is read-only, so Tell Once left it alone.`,
			);
	}
	if (mode !== undefined && !(mode & 0o200))
		throw new UserError(
			`${tildify(p)} is read-only, so Tell Once left it alone.`,
		);
	const tmp = `${target}.tellonce-${process.pid}-${crypto.randomBytes(3).toString("hex")}.tmp`;
	try {
		fs.writeFileSync(tmp, text, mode !== undefined ? { mode } : undefined);
		if (mode !== undefined) fs.chmodSync(tmp, mode); // umask can strip bits on create
		fs.renameSync(tmp, target);
	} catch (e) {
		try {
			fs.unlinkSync(tmp);
		} catch {}
		throw new UserError(`Cannot write ${tildify(p)}: ${e.code || e.message}`);
	}
}

/**
 * One spelling per folder or file, so paths can be compared. Existing paths get the
 * case the disk stores (macOS and Windows disks usually ignore case, so ~/work and
 * ~/Work are the same folder); missing paths fall back to realTarget.
 */
export function canonicalPath(p) {
	const abs = path.resolve(p);
	let real;
	try {
		real = fs.realpathSync.native(abs);
	} catch {
		real = realTarget(abs);
	}
	return process.platform === "win32" ? real.toLowerCase() : real;
}

/** True when two paths point at the same file. */
export function samePath(a, b) {
	return canonicalPath(a) === canonicalPath(b);
}

/** Read all of stdin synchronously; retries when a pipe is not ready yet (EAGAIN). */
export function readStdin({ timeoutMs = 0 } = {}) {
	const chunks = [];
	const buf = Buffer.alloc(65536);
	const deadline = timeoutMs ? Date.now() + timeoutMs : 0;
	for (;;) {
		let n;
		try {
			n = fs.readSync(0, buf, 0, buf.length, null);
		} catch (e) {
			if (e.code === "EAGAIN") {
				if (deadline && Date.now() > deadline) break;
				sleep(10);
				continue;
			}
			if (e.code === "EOF") break;
			throw e;
		}
		if (n === 0) break;
		chunks.push(Buffer.from(buf.subarray(0, n)));
	}
	return Buffer.concat(chunks).toString("utf8");
}

export function readJson(p, fallback) {
	const t = readText(p);
	if (t == null || !t.trim()) return fallback;
	try {
		return JSON.parse(t);
	} catch {
		throw new UserError(
			`${tildify(p)} is not valid JSON. Fix it by hand or delete it.`,
		);
	}
}

export function writeJson(p, data) {
	writeText(p, `${JSON.stringify(data, null, 2)}\n`, { secure: true });
}

export function hash(text) {
	return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** Rough token estimate (about 4 characters per token for English text). */
export function estimateTokens(text) {
	return Math.ceil(text.length / 4);
}

/** "Today" as a Date at local midnight. TELLONCE_TODAY=YYYY-MM-DD overrides it (tests). */
export function today() {
	const o = process.env.TELLONCE_TODAY;
	if (o && /^\d{4}-\d{2}-\d{2}$/.test(o)) {
		const [y, m, d] = o.split("-").map(Number);
		return new Date(y, m - 1, d);
	}
	const n = new Date();
	return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

export function isoDate(d) {
	const p = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function sleep(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function alive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return e.code === "EPERM"; // exists but belongs to someone else
	}
}

/**
 * Run fn while holding ~/.tellonce/.lock, so two sessions saving at once cannot
 * overwrite each other. A lock is only taken over when the process that holds it
 * is gone (or it is over 10 minutes old), and only our own lock is ever released.
 */
let lockHeld = false;

export function withLock(fn) {
	// Re-entrant: code that already runs under the lock (a sync starting the trial clock) just runs.
	if (lockHeld) return fn();
	const lock = paths.lock();
	fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
	const me = `${process.pid}:${crypto.randomBytes(4).toString("hex")}`;
	const deadline = Date.now() + 15000;
	// Windows: a lock that is being deleted cannot be opened for a moment (EPERM/EBUSY).
	// Every retry therefore pauses and counts against the deadline; never spin.
	// Elsewhere EACCES means a folder Tell Once may not write to, which waiting cannot fix.
	const BUSY = new Set(
		process.platform === "win32"
			? ["EEXIST", "EPERM", "EBUSY", "EACCES"]
			: ["EEXIST", "EBUSY"],
	);
	for (;;) {
		try {
			fs.writeFileSync(lock, me, { flag: "wx", mode: 0o600 });
			break;
		} catch (e) {
			if (e.code === "EACCES" || e.code === "EPERM") {
				if (!BUSY.has(e.code))
					throw new UserError(
						`Tell Once may not write to ${tildify(path.dirname(lock))}. Check the folder's permissions.`,
					);
			} else if (!BUSY.has(e.code)) throw e;
		}
		let holder = null;
		let age = 0;
		try {
			holder = fs.readFileSync(lock, "utf8");
			age = Date.now() - fs.statSync(lock).mtimeMs;
		} catch {
			holder = null; // being released or busy: just wait and retry
		}
		if (holder !== null) {
			const pid = parseInt(holder.split(":")[0], 10);
			if ((holder && !alive(pid)) || age > 600000) {
				// move the stale lock aside; only one waiter wins the rename
				const aside = `${lock}.stale-${me.replace(":", "-")}`;
				try {
					fs.renameSync(lock, aside);
					if (fs.readFileSync(aside, "utf8") !== holder) {
						// we grabbed a fresh lock someone just took: put it back
						try {
							fs.linkSync(aside, lock);
						} catch {}
					}
					fs.unlinkSync(aside);
				} catch {}
			}
		}
		if (Date.now() > deadline)
			throw new UserError(
				`Another tellonce command is running (lock: ${tildify(lock)}). Try again in a moment.`,
			);
		sleep(20 + Math.floor(Math.random() * 40));
	}
	lockHeld = true;
	try {
		return fn();
	} finally {
		lockHeld = false;
		try {
			if (fs.readFileSync(lock, "utf8") === me) fs.unlinkSync(lock);
		} catch {}
	}
}

/* ---------- backups ---------- */

const KEEP_PER_FILE = 20;

export function newOpId(kind) {
	return `${new Date().toISOString()}#${kind}#${crypto.randomBytes(3).toString("hex")}`;
}

/** The short id people type: the last part of an op id. */
export function shortId(op) {
	return op.split("#")[2] || op;
}

export function backupIndex() {
	return readJson(paths.backupIndex(), []);
}

/**
 * True when the file exists. Only "not found" counts as missing: a file that cannot be read
 * must not be recorded as absent, or restore would later delete it.
 */
function existsForBackup(file) {
	try {
		fs.statSync(file);
		return true;
	} catch (e) {
		if (e.code === "ENOENT" || e.code === "ENOTDIR") return false;
		throw e;
	}
}

/**
 * Copy `file` into the backups folder before it is changed.
 * `existed: false` entries record that the file did not exist, so restore deletes it.
 */
export function backup(file, op) {
	const target = realTarget(file);
	const index = backupIndex();
	const entry = {
		op,
		file: target,
		time: new Date().toISOString(),
		existed: existsForBackup(target),
		backup: null,
	};
	if (entry.existed) {
		const name = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}-${path.basename(target)}`;
		const dest = path.join(paths.backups(), name);
		fs.mkdirSync(paths.backups(), { recursive: true, mode: 0o700 });
		fs.copyFileSync(target, dest);
		fs.chmodSync(dest, 0o600);
		entry.backup = dest;
	}
	index.push(entry);
	// prune old backups per file
	const byFile = index.filter((e) => e.file === target);
	const drop = byFile.slice(0, Math.max(0, byFile.length - KEEP_PER_FILE));
	for (const d of drop) {
		if (d.backup) {
			try {
				fs.unlinkSync(d.backup);
			} catch {}
		}
	}
	const kept = index.filter((e) => !drop.includes(e));
	writeJson(paths.backupIndex(), kept);
	return entry;
}

/**
 * Keep a copy of a tool file as it was before Tell Once ever touched it.
 * Stored apart from backups, so pruning can never delete it.
 */
export function saveOriginal(file) {
	const target = realTarget(file);
	if (!exists(target)) return null;
	fs.mkdirSync(paths.originals(), { recursive: true, mode: 0o700 });
	const dest = path.join(
		paths.originals(),
		`${Date.now()}-${crypto.randomBytes(3).toString("hex")}-${path.basename(target)}`,
	);
	fs.copyFileSync(target, dest);
	fs.chmodSync(dest, 0o600);
	return dest;
}
