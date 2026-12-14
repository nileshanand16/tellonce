import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "tellonce");
const HOOK = path.join(ROOT, "scripts", "session-start.js");

function sandbox({ tools = [".claude", ".codex"], plugin = true } = {}) {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tl-")));
	const home = path.join(root, "home");
	for (const t of tools) fs.mkdirSync(path.join(home, t), { recursive: true });
	// the Tell Once plugin, as Claude Code records it, so per-project mode can be used
	if (plugin && tools.includes(".claude")) {
		fs.mkdirSync(path.join(home, ".claude", "plugins"), { recursive: true });
		fs.writeFileSync(
			path.join(home, ".claude", "plugins", "installed_plugins.json"),
			JSON.stringify({ plugins: { "tellonce@tellonce": [{}] } }),
		);
	}
	/** @type {NodeJS.ProcessEnv} */
	const env = {
		...process.env,
		TELLONCE_HOME: path.join(root, "tl"),
		TELLONCE_USER_HOME: home,
		NO_COLOR: "1",
		TELLONCE_TODAY: "2026-12-13",
	};
	delete env.CLAUDE_CONFIG_DIR;
	delete env.CODEX_HOME;
	delete env.TELLONCE_SESSION;
	const run = (...args) =>
		spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8" });
	const p = (...x) => path.join(home, ...x);
	const read = (...x) => fs.readFileSync(p(...x), "utf8");
	const ctx = () =>
		fs.readFileSync(path.join(root, "tl", "context.md"), "utf8");
	return { root, home, env, run, p, read, ctx };
}

/** A working Solo key on this computer, checked today, so nothing goes online. */
function proKey(s) {
	fs.mkdirSync(path.join(s.root, "tl"), { recursive: true });
	fs.writeFileSync(
		path.join(s.root, "tl", "license.json"),
		JSON.stringify({
			key: "TEST-SOLO-KEY-0001",
			instanceId: "1",
			status: "active",
			plan: "solo",
			checkedAt: new Date().toISOString(),
		}),
	);
}

test("init imports existing files, sync writes every tool, no duplication", () => {
	const s = sandbox();
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
	assert.equal(s.run("init").status, 0);
	const r = s.run("add", "rules", "No semicolons in my writing");
	assert.equal(r.status, 0, r.stderr);
	for (const f of [s.read(".claude/CLAUDE.md"), s.read(".codex/AGENTS.md")]) {
		assert.match(f, /No semicolons in my writing/);
		assert.equal(
			f.split("British spelling").length,
			2,
			"imported text appears exactly once",
		);
	}
	assert.ok(
		!fs.existsSync(s.p(".gemini/GEMINI.md")),
		"tools that are not installed are not touched",
	);
	assert.match(s.run("init").stdout, /Already set up/);
});

test("unsync puts every file back exactly as it was", () => {
	const s = sandbox({ tools: [".claude", ".codex", ".gemini"] });
	const original = "# Style\r\n- British spelling\r\n";
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), original);
	s.run("init");
	fs.writeFileSync(s.p(".codex/AGENTS.md"), "my codex notes\n"); // written after init: not imported
	assert.equal(s.run("sync").status, 0);
	assert.match(s.read(".codex/AGENTS.md"), /my codex notes/);
	assert.ok(fs.existsSync(s.p(".gemini/GEMINI.md")));
	const u = s.run("unsync");
	assert.equal(u.status, 0, u.stderr);
	assert.equal(
		s.read(".claude/CLAUDE.md"),
		original,
		"imported file restored byte for byte",
	);
	assert.equal(
		s.read(".codex/AGENTS.md"),
		"my codex notes\n",
		"user text kept, block removed",
	);
	assert.ok(
		!fs.existsSync(s.p(".gemini/GEMINI.md")),
		"file Tell Once created is deleted",
	);
	assert.match(s.run("unsync").stdout, /Nothing to undo/);
});

test("restore undoes an add, and the undo can be undone", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("add", "rules", "Fact one");
	s.run("add", "rules", "Fact two");
	const ids = () =>
		[...s.run("restore").stdout.matchAll(/^\s+([0-9a-f]{6})\s/gm)].map(
			(m) => m[1],
		);
	const [newest, older] = ids();
	assert.ok(newest && older);
	// undoing the older add would also undo the newer one: refused without --force
	const r = s.run("restore", older);
	assert.equal(r.status, 1);
	assert.match(r.stderr, /also undoes 1 newer change/);
	assert.equal(s.run("restore", newest).status, 0);
	assert.doesNotMatch(s.ctx(), /Fact two/);
	assert.match(s.ctx(), /Fact one/);
	assert.doesNotMatch(
		s.read(".claude/CLAUDE.md"),
		/Fact two/,
		"tool files rolled back too",
	);
	assert.equal(s.run("restore", ids()[0]).status, 0); // undo the undo
	assert.match(s.ctx(), /Fact two/);
	assert.equal(s.run("restore", "zzzzzz").status, 1);
});

test("private mode: per session, and everywhere", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("private", "on", "--session", "A");
	let r = s.run("add", "about", "Secret fact", "--session", "A", "--no-sync");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /Private mode is on for this session/);
	assert.equal(
		s.run("add", "about", "Other session fact", "--session", "B", "--no-sync")
			.status,
		0,
	);
	s.run("private", "on", "--all");
	r = s.run("replace", "Other", "Another", "--session", "B");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /everywhere/);
	s.run("private", "off", "--all");
	assert.equal(
		s.run("add", "about", "Fine fact", "--session", "A", "--no-sync").status,
		0,
	);
	assert.doesNotMatch(s.ctx(), /Secret fact/);
});

test("add refuses secrets, unknown sections and duplicates", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	let r = s.run("add", "about", "my password: hunter22");
	assert.equal(r.status, 1);
	assert.doesNotMatch(r.stderr + r.stdout, /hunter22/);
	r = s.run("add", "rulez", "x");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /Unknown section/);
	s.run("add", "rules", "No emojis", "--no-sync");
	assert.match(
		s.run("add", "rules", "no emojis!", "--no-sync").stdout,
		/Already in your context/,
	);
});

test("replace only touches content lines; dry-run changes nothing", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("add", "about", "I use Node 18 for the API", "--no-sync");
	const before = s.ctx();
	assert.match(
		s.run("replace", "Node 18", "Node 20", "--dry-run").stdout,
		/Would replace 1/,
	);
	assert.equal(s.ctx(), before);
	assert.equal(s.run("replace", "Node 18", "Node 20").status, 0);
	assert.match(s.read(".claude/CLAUDE.md"), /Node 20 for the API/);
	const r = s.run("replace", "About me", "Bio");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /only appears in headings/);
});

test("remove needs exactly one match", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("add", "rules", "Use tabs", "--no-sync");
	s.run("add", "rules", "Use TypeScript", "--no-sync");
	assert.match(s.run("remove", "Use").stderr, /2 lines match/);
	assert.equal(s.run("remove", "tabs").status, 0);
	assert.doesNotMatch(s.ctx(), /Use tabs/);
});

test("symlinked tool file stays a symlink and its target is updated", {
	skip: process.platform === "win32",
}, () => {
	const s = sandbox();
	const dot = path.join(s.root, "dotfiles");
	fs.mkdirSync(dot);
	fs.writeFileSync(path.join(dot, "CLAUDE.md"), "mine\n");
	fs.symlinkSync(path.join(dot, "CLAUDE.md"), s.p(".claude/CLAUDE.md"));
	s.run("init", "--no-discover");
	s.run("add", "rules", "Linked fact");
	assert.ok(fs.lstatSync(s.p(".claude/CLAUDE.md")).isSymbolicLink());
	assert.match(
		fs.readFileSync(path.join(dot, "CLAUDE.md"), "utf8"),
		/Linked fact[\s\S]*mine/,
	);
});

test("a damaged tool file is skipped and left untouched", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	const broken = "<!-- tellonce:start -->\nhalf a block\n";
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), broken);
	const r = s.run("sync");
	assert.equal(r.status, 1);
	assert.match(r.stdout, /damaged/);
	assert.equal(s.read(".claude/CLAUDE.md"), broken);
	assert.match(
		s.read(".codex/AGENTS.md"),
		/tellonce:start/,
		"other tools still sync",
	);
});

test("Cursor project sync: created, kept out of git, never overwrites foreign files, unsync cleans up", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	proKey(s);
	s.run("add", "rules", "Prefer TypeScript", "--no-sync");
	const proj = path.join(s.root, "proj");
	fs.mkdirSync(path.join(proj, ".git/info"), { recursive: true });
	assert.equal(s.run("sync", "--project", proj).status, 0);
	const rule = path.join(proj, ".cursor/rules/tellonce.mdc");
	assert.match(
		fs.readFileSync(rule, "utf8"),
		/alwaysApply: true[\s\S]*Prefer TypeScript/,
	);
	const ex = path.join(proj, ".git/info/exclude");
	assert.match(fs.readFileSync(ex, "utf8"), /\.cursor\/rules\/tellonce\.mdc/);
	assert.match(
		fs.readFileSync(ex, "utf8"),
		/^\.cursor\/rules\/tellonce\.mdc\.tellonce-\*\.tmp$/m,
		"a temp file left by a crash is kept out of git too",
	);
	s.run("sync"); // remembered project, no duplicate exclude lines
	const exLines = fs.readFileSync(ex, "utf8").split(/\r?\n/).filter(Boolean);
	assert.equal(new Set(exLines).size, exLines.length, "no duplicate lines");
	s.run("unsync");
	assert.ok(!fs.existsSync(rule));
	assert.doesNotMatch(fs.readFileSync(ex, "utf8"), /tellonce/);

	const proj2 = path.join(s.root, "proj2");
	fs.mkdirSync(path.join(proj2, ".cursor/rules"), { recursive: true });
	fs.writeFileSync(
		path.join(proj2, ".cursor/rules/tellonce.mdc"),
		"someone else",
	);
	assert.equal(s.run("sync", "--project", proj2).status, 1);
	assert.equal(
		fs.readFileSync(path.join(proj2, ".cursor/rules/tellonce.mdc"), "utf8"),
		"someone else",
	);
});

test("parallel saves from many sessions all land", async () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	const N = 8;
	await Promise.all(
		Array.from(
			{ length: N },
			(_, i) =>
				new Promise((res) =>
					spawn(process.execPath, [BIN, "add", "rules", `Parallel fact ${i}`], {
						env: s.env,
						stdio: "ignore",
					}).on("exit", res),
				),
		),
	);
	for (let i = 0; i < N; i++)
		assert.match(s.ctx(), new RegExp(`Parallel fact ${i}\\b`));
	assert.match(s.read(".claude/CLAUDE.md"), /Parallel fact 7/);
	assert.ok(!fs.existsSync(path.join(s.root, "tl", ".lock")), "lock released");
});

test("friendly errors: corrupt config, unknown command, no context", () => {
	const s = sandbox();
	let r = s.run("check");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /tellonce init/);
	s.run("init", "--no-discover");
	fs.writeFileSync(path.join(s.root, "tl", "config.json"), "{ nope");
	r = s.run("sync");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /not valid JSON/);
	assert.doesNotMatch(r.stderr, /at .*\.js:\d+/, "no stack traces");
	assert.equal(s.run("frobnicate").status, 2);
});

test("check --json, status --json, export --short, show --synced", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("add", "about", "Backend developer", "--no-sync");
	proKey(s);
	s.run("add", "projects", "Invoice service", "--no-sync");
	const j = JSON.parse(s.run("check", "--json").stdout);
	assert.deepEqual(j.findings, []);
	const st = JSON.parse(s.run("status", "--json").stdout);
	assert.equal(st.exists, true);
	assert.equal(st.needsSync, true);
	const ex = s.run("export", "--short").stdout;
	assert.match(ex, /About me:\n- Backend developer/);
	assert.doesNotMatch(ex, /Invoice service/);
	assert.doesNotMatch(
		s.run("show", "--synced").stdout,
		/Tell Once: your one context file/,
	);
});

test("respects CLAUDE_CONFIG_DIR", () => {
	const s = sandbox();
	const alt = path.join(s.root, "alt-claude");
	const env = { ...s.env, CLAUDE_CONFIG_DIR: alt };
	spawnSync(process.execPath, [BIN, "init", "--no-discover"], { env });
	spawnSync(process.execPath, [BIN, "add", "rules", "Alt fact"], { env });
	assert.match(
		fs.readFileSync(path.join(alt, "CLAUDE.md"), "utf8"),
		/Alt fact/,
	);
});

test("session-start hook: session id, private notice, never fails", () => {
	const s = sandbox();
	const hook = (input) =>
		spawnSync(process.execPath, [HOOK], {
			env: s.env,
			input,
			encoding: "utf8",
		});
	let r = hook('{"session_id":"S1"}');
	assert.equal(r.status, 0);
	assert.match(r.stdout, /not set up/);
	s.run("init", "--no-discover");
	r = hook('{"session_id":"S1"}');
	assert.match(r.stdout, /session.s id: S1/);
	assert.match(r.stdout, /plain `tellonce`/);
	assert.match(r.stdout, /Never save without an explicit yes/);
	s.run("private", "on", "--session", "S1");
	assert.match(
		hook('{"session_id":"S1"}').stdout,
		/PRIVATE MODE IS ON \(this session\)/,
	);
	assert.doesNotMatch(hook('{"session_id":"S2"}').stdout, /PRIVATE/);
	r = hook("not json at all");
	assert.equal(r.status, 0);
	assert.doesNotMatch(
		hook('{"session_id":"bad id; rm -rf /"}').stdout,
		/rm -rf/,
	);
	fs.writeFileSync(path.join(s.root, "tl", "config.json"), "{ nope");
	r = hook("{}");
	assert.equal(r.status, 0, "even a broken config must not break the session");
	assert.match(r.stdout, /Tell Once could not load the user's context/);
	assert.match(r.stdout, /config\.json is not valid JSON/);
	assert.match(r.stdout, /tellonce sync/);
});

test("session-start hook: a damaged licence file is reported, not reset", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	const lic = path.join(s.root, "tl", "license.json");
	fs.writeFileSync(lic, "{ damaged");
	const r = spawnSync(process.execPath, [HOOK], {
		env: s.env,
		input: "{}",
		encoding: "utf8",
	});
	assert.equal(r.status, 0);
	assert.match(r.stdout, /license\.json is damaged/);
	assert.match(
		r.stdout,
		/Tell Once is active/,
		"the rest of the hook still runs",
	);
	assert.doesNotMatch(r.stdout, /\.\./, "no double full stop");
	assert.equal(fs.readFileSync(lic, "utf8"), "{ damaged");
	const list = s.run("projects");
	assert.equal(list.status, 0, "listing projects needs no licence");
	assert.match(list.stdout, /every project/);
	assert.match(s.run("sync").stderr, /license\.json is damaged/);
});

const posix = process.platform !== "win32";

test("review #1: a hand edit after unsync is never wiped by a later sync", () => {
	const s = sandbox();
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
	s.run("init");
	s.run("sync");
	s.run("unsync");
	fs.appendFileSync(s.p(".claude/CLAUDE.md"), "- My new hand-written rule\n");
	s.run("sync");
	assert.match(s.read(".claude/CLAUDE.md"), /My new hand-written rule/);
});

test("sync after unsync replaces an untouched imported file again, so nothing is read twice", () => {
	const s = sandbox();
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
	s.run("init");
	s.run("sync");
	assert.equal(s.run("unsync").status, 0);
	assert.equal(s.run("sync").status, 0);
	const f = s.read(".claude/CLAUDE.md");
	assert.equal(f.match(/British spelling/g)?.length, 1, f);
	assert.equal(s.run("unsync").status, 0);
	assert.equal(s.read(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
});

test("projects chosen then all does not leave the imported text in the global Claude file twice", () => {
	const s = sandbox();
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
	s.run("init");
	s.run("sync");
	assert.equal(s.run("projects", "chosen").status, 0);
	assert.equal(s.read(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
	assert.equal(s.run("projects", "all").status, 0);
	const f = s.read(".claude/CLAUDE.md");
	assert.equal(f.match(/British spelling/g)?.length, 1, f);
});

test("review #1b: editing an imported file before the first sync keeps the edit", () => {
	const s = sandbox();
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "# Style\n- British spelling\n");
	s.run("init");
	fs.appendFileSync(s.p(".claude/CLAUDE.md"), "- Added after init\n");
	s.run("sync");
	assert.match(s.read(".claude/CLAUDE.md"), /Added after init/);
});

test("review #2: the original survives backup pruning (25 saves, then unsync)", () => {
	const s = sandbox({ tools: [".claude"] });
	const original = "# Style\n- British spelling\n";
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), original);
	s.run("init");
	for (let i = 0; i < 25; i++) s.run("add", "rules", `Rule number ${i}`);
	s.run("unsync");
	assert.equal(s.read(".claude/CLAUDE.md"), original);
});

test("review #3: a failure half way through sync never loses the original", {
	skip: !posix || process.getuid?.() === 0,
}, () => {
	const s = sandbox();
	const original = "# Style\n- British spelling\n";
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), original);
	s.run("init");
	fs.chmodSync(s.p(".codex"), 0o500); // Codex folder not writable
	const r = s.run("sync");
	fs.chmodSync(s.p(".codex"), 0o700);
	assert.equal(r.status, 1, "sync reports the failed tool");
	assert.match(
		s.read(".claude/CLAUDE.md"),
		/tellonce:start/,
		"the other tool was still synced",
	);
	s.run("unsync");
	assert.equal(s.read(".claude/CLAUDE.md"), original);
});

test("review #5: symlinks in project folders are never followed", {
	skip: !posix,
}, () => {
	const s = sandbox();
	proKey(s);
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "my precious notes\n");
	s.run("init", "--no-discover");
	const proj = path.join(s.root, "evil");
	fs.mkdirSync(path.join(proj, ".cursor/rules"), { recursive: true });
	fs.symlinkSync(
		s.p(".claude/CLAUDE.md"),
		path.join(proj, ".cursor/rules/tellonce.mdc"),
	);
	s.run("targets", "disable", "claude");
	const r = s.run("sync", "--project", proj);
	assert.equal(r.status, 1);
	assert.match(r.stdout, /symlink/);
	assert.equal(s.read(".claude/CLAUDE.md"), "my precious notes\n");
	s.run("unsync");
	assert.equal(s.read(".claude/CLAUDE.md"), "my precious notes\n");
	const proj2 = path.join(s.root, "evil2");
	fs.mkdirSync(proj2);
	fs.symlinkSync(path.join(s.root, "outside"), path.join(proj2, ".cursor"));
	assert.equal(s.run("sync", "--project", proj2).status, 1);
	assert.ok(
		!fs.existsSync(path.join(s.root, "outside")),
		"nothing created through a dangling link",
	);
});

test("review #6: a stale lock from a dead process is taken over; a slow paste does not block others", async () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	fs.writeFileSync(path.join(s.root, "tl", ".lock"), "999999:dead");
	assert.equal(
		s.run("add", "rules", "After stale lock", "--no-sync").status,
		0,
	);
	// import waits for stdin; meanwhile another session saves
	const imp = spawn(process.execPath, [BIN, "import", "-"], {
		env: s.env,
		stdio: ["pipe", "ignore", "ignore"],
	});
	await new Promise((r) => setTimeout(r, 400));
	assert.equal(
		s.run("add", "rules", "Saved while import waits", "--no-sync").status,
		0,
	);
	imp.stdin.end("# My rules\n- From the slow paste\n");
	await new Promise((r) => imp.on("exit", r));
	const ctx = s.ctx();
	assert.match(ctx, /Saved while import waits/);
	assert.match(ctx, /From the slow paste/);
});

test("review #9: replace and remove never print private lines or secrets", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	fs.appendFileSync(
		path.join(s.root, "tl", "context.md"),
		"\n# Vault (private)\n- bank pin: 4821 at HDFC\n- HDFC netbanking\n",
	);
	let r = s.run("replace", "HDFC", "ICICI", "--dry-run");
	assert.doesNotMatch(r.stdout, /4821|ICICI netbanking/);
	assert.match(r.stdout, /\(private line\)/);
	r = s.run("remove", "ICICI");
	assert.doesNotMatch(r.stdout + r.stderr, /4821/);
});

test("review #10: import - works when the pipe is slow (EAGAIN)", {
	skip: !posix,
}, () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	const r = spawnSync(
		"sh",
		[
			"-c",
			`(sleep 1; printf '# My rules\\n- Piped slowly\\n') | "${process.execPath}" "${BIN}" import -`,
		],
		{ env: s.env, encoding: "utf8" },
	);
	assert.equal(r.status, 0, r.stderr);
	assert.match(s.ctx(), /Piped slowly/);
});

test("review #13: unsync respects text the user deleted and text they added", () => {
	const s = sandbox({ tools: [".claude"] });
	fs.writeFileSync(s.p(".claude/CLAUDE.md"), "old notes I later deleted\n");
	s.run("init", "--no-discover");
	s.run("sync");
	fs.writeFileSync(
		s.p(".claude/CLAUDE.md"),
		s.read(".claude/CLAUDE.md").replace("old notes I later deleted\n", ""),
	);
	s.run("unsync");
	assert.doesNotMatch(
		s.read(".claude/CLAUDE.md"),
		/old notes/,
		"deleted text does not come back",
	);
	proKey(s);
	const proj = path.join(s.root, "p");
	fs.mkdirSync(proj);
	s.run("sync", "--project", proj);
	const mdc = path.join(proj, ".cursor/rules/tellonce.mdc");
	fs.appendFileSync(mdc, "\nmy own cursor rule\n");
	s.run("unsync");
	assert.match(fs.readFileSync(mdc, "utf8"), /my own cursor rule/);
});

test("review #15: facts starting with -- and facts with shell characters", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	assert.equal(
		s.run("add", "rules", "--no-sync", "--", "--no-verify is banned").status,
		0,
	);
	const r = spawnSync(
		process.execPath,
		[BIN, "add", "rules", "--stdin", "--no-sync"],
		{ env: s.env, input: "Always use `bun` not $npm\n", encoding: "utf8" },
	);
	assert.equal(r.status, 0, r.stderr);
	const ctx = s.ctx();
	assert.match(ctx, /- --no-verify is banned/);
	assert.ok(ctx.includes("- Always use `bun` not $npm"));
});

test("review #17: private files are owner-only; read-only tool files are left alone", {
	skip: !posix,
}, () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("add", "rules", "x");
	const mode = (f) => fs.statSync(f).mode & 0o777;
	assert.equal(mode(path.join(s.root, "tl", "context.md")), 0o600);
	assert.equal(mode(path.join(s.root, "tl", "state.json")), 0o600);
	fs.writeFileSync(s.p(".codex/AGENTS.md"), "locked\n");
	fs.chmodSync(s.p(".codex/AGENTS.md"), 0o444);
	const r = s.run("add", "rules", "y");
	assert.match(r.stdout, /read-only/);
	assert.equal(s.read(".codex/AGENTS.md"), "locked\n");
});

test("security MEDIUM-7: private mode blocks remove, import and init too", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	assert.equal(s.run("add", "about", "Keep me", "--no-sync").status, 0);
	s.run("private", "on", "--all");
	let r = s.run("remove", "Keep me");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /Private mode is on/);
	const extra = path.join(s.root, "extra.md");
	fs.writeFileSync(extra, "# Rules\n- Imported while private\n");
	r = s.run("import", extra);
	assert.equal(r.status, 1);
	assert.match(r.stderr, /Private mode is on/);
	assert.match(s.ctx(), /Keep me/);
	assert.doesNotMatch(s.ctx(), /Imported while private/);
	s.run("private", "off", "--all");
	assert.equal(s.run("remove", "Keep me", "--no-sync").status, 0);
});

test("security MEDIUM-9: files over 1 MB are refused; indented private headings cannot be removed", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	const big = path.join(s.root, "big.md");
	fs.writeFileSync(big, `# Rules\n${"- x\n".repeat(300000)}`);
	const r = s.run("import", big);
	assert.equal(r.status, 1);
	assert.match(r.stderr, /over 1 MB/);
	fs.appendFileSync(
		path.join(s.root, "tl", "context.md"),
		"\n  ## Health (private)\n- hidden note\n",
	);
	assert.equal(s.run("remove", "Health").status, 1);
	assert.match(s.ctx(), /## Health \(private\)/);
});

test("unsync deletes files it created even when the home folder is reached through a symlink", {
	skip: !posix,
}, () => {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tl-")));
	const realHome = path.join(root, "real-home");
	fs.mkdirSync(path.join(realHome, ".claude"), { recursive: true });
	fs.mkdirSync(path.join(realHome, ".codex"), { recursive: true });
	const linkHome = path.join(root, "home-link");
	fs.symlinkSync(realHome, linkHome);
	/** @type {NodeJS.ProcessEnv} */
	const env = {
		...process.env,
		TELLONCE_HOME: path.join(root, "tl"),
		TELLONCE_USER_HOME: linkHome,
		NO_COLOR: "1",
	};
	delete env.CLAUDE_CONFIG_DIR;
	delete env.CODEX_HOME;
	const run = (...args) =>
		spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8" });
	assert.equal(run("init", "--no-discover").status, 0);
	assert.equal(run("add", "rules", "No semicolons in my writing").status, 0);
	assert.ok(fs.existsSync(path.join(realHome, ".codex", "AGENTS.md")));
	assert.equal(run("unsync").status, 0);
	assert.ok(
		!fs.existsSync(path.join(realHome, ".codex", "AGENTS.md")),
		"Codex file created by Tell Once is removed",
	);
	assert.ok(
		!fs.existsSync(path.join(realHome, ".claude", "CLAUDE.md")),
		"Claude file created by Tell Once is removed",
	);
});

// ---- choose where Claude Code uses the context ----

function projectSandbox() {
	const s = sandbox();
	delete s.env.TELLONCE;
	const a = path.join(s.root, "projA");
	const b = path.join(s.root, "projB");
	fs.mkdirSync(path.join(a, "sub"), { recursive: true });
	fs.mkdirSync(b, { recursive: true });
	const hook = (cwd, session = "S1", extraEnv = {}) =>
		spawnSync(process.execPath, [HOOK], {
			env: { ...s.env, ...extraEnv },
			input: JSON.stringify({ session_id: session, cwd }),
			encoding: "utf8",
		}).stdout;
	s.run("init", "--no-discover");
	assert.equal(s.run("add", "rules", "No semicolons in my writing").status, 0);
	return { ...s, a, b, hook, claudeFile: s.p(".claude", "CLAUDE.md") };
}

test("projects chosen: context leaves the global Claude file and reaches only chosen projects", () => {
	const s = projectSandbox();
	assert.match(fs.readFileSync(s.claudeFile, "utf8"), /No semicolons/);
	assert.doesNotMatch(
		s.hook(s.a),
		/No semicolons/,
		"file mode: hook does not repeat it",
	);
	assert.equal(s.run("projects", "chosen").status, 0);
	assert.ok(
		!fs.existsSync(s.claudeFile) ||
			!/No semicolons/.test(fs.readFileSync(s.claudeFile, "utf8")),
		"removed from ~/.claude/CLAUDE.md",
	);
	assert.match(
		s.read(".codex", "AGENTS.md"),
		/No semicolons/,
		"Codex untouched",
	);
	assert.doesNotMatch(s.hook(s.a), /No semicolons/, "nothing chosen yet");
	assert.equal(s.run("projects", "on", s.a).status, 0);
	assert.match(s.hook(s.a), /No semicolons/);
	assert.match(
		s.hook(path.join(s.a, "sub")),
		/No semicolons/,
		"subfolders included",
	);
	const other = s.hook(s.b);
	assert.doesNotMatch(other, /No semicolons/);
	assert.match(other, /off for this project/);
	assert.match(s.run("projects").stdout, /only chosen projects/);
	assert.equal(s.run("projects", "all").status, 0);
	assert.match(
		fs.readFileSync(s.claudeFile, "utf8"),
		/No semicolons/,
		"back in the global file",
	);
});

test("projects off: everywhere except one project; a subfolder rule beats its parent", () => {
	const s = projectSandbox();
	assert.equal(s.run("projects", "off", s.a).status, 0);
	assert.ok(
		!fs.existsSync(s.claudeFile) ||
			!/No semicolons/.test(fs.readFileSync(s.claudeFile, "utf8")),
	);
	assert.match(s.hook(s.b), /No semicolons/);
	assert.doesNotMatch(s.hook(s.a), /No semicolons/);
	assert.equal(s.run("projects", "on", path.join(s.a, "sub")).status, 0);
	assert.match(s.hook(path.join(s.a, "sub")), /No semicolons/);
	assert.doesNotMatch(s.hook(s.a), /No semicolons/);
	assert.equal(s.run("projects", "reset").status, 0);
	assert.match(fs.readFileSync(s.claudeFile, "utf8"), /No semicolons/);
});

test("session off: one session without context; TELLONCE=off; other sessions unaffected", () => {
	const s = projectSandbox();
	s.run("projects", "chosen");
	s.run("projects", "on", s.a);
	assert.equal(s.run("session", "off", "--session", "S1").status, 0);
	const off = s.hook(s.a, "S1");
	assert.doesNotMatch(off, /No semicolons/);
	assert.match(off, /OFF for this session/);
	assert.match(s.hook(s.a, "S2"), /No semicolons/);
	assert.doesNotMatch(s.hook(s.a, "S2", { TELLONCE: "off" }), /No semicolons/);
	assert.match(
		s.run("session", "status", "--session", "S1").stdout,
		/off for session S1/,
	);
	s.run("session", "on", "--session", "S1");
	assert.match(s.hook(s.a, "S1"), /No semicolons/);
	assert.equal(s.run("session", "off").status, 1, "needs a session id");
});

test("hook stays under Claude Code's 10,000 character limit and points to the full context", () => {
	const s = projectSandbox();
	s.run("projects", "chosen");
	s.run("projects", "on", s.a);
	const facts = Array.from(
		{ length: 300 },
		(_, i) =>
			`- Project fact ${i}: we ship the reporting service with nightly batch jobs`,
	).join("\n");
	fs.appendFileSync(
		path.join(s.root, "tl", "context.md"),
		`\n# Projects\n\n${facts}\n- LAST-FACT-XYZ\n`,
	);
	const out = s.hook(s.a);
	assert.ok(out.length < 10000, `hook output ${out.length} chars`);
	assert.match(out, /Project fact 0:/);
	assert.match(out, /claude-context\.md/);
	const full = fs.readFileSync(
		path.join(s.root, "tl", "claude-context.md"),
		"utf8",
	);
	assert.match(full, /LAST-FACT-XYZ/);
});

// ---- review findings on per-project mode ----

test("projects off matches the folder whatever its letter case on case-insensitive disks", (t) => {
	const s = projectSandbox();
	const upper = path.join(s.root, "PROJA");
	if (!fs.existsSync(upper)) return t.skip("case-sensitive file system");
	assert.equal(s.run("projects", "off", s.a).status, 0);
	assert.doesNotMatch(s.hook(upper), /No semicolons/);
	assert.match(s.hook(upper), /off for this project/);
});

test("projects chosen fails and keeps the old mode when the global Claude file cannot be cleaned", (t) => {
	if (process.platform === "win32") return t.skip("chmod is not enforced");
	if (process.getuid?.() === 0) return t.skip("root ignores read-only files");
	const s = projectSandbox();
	// the user's own notes sit next to the block, so the file must be rewritten, not deleted
	fs.appendFileSync(s.claudeFile, "\n# Mine\n- my own note\n");
	fs.chmodSync(s.claudeFile, 0o444);
	const r = s.run("projects", "chosen");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /read-only/);
	assert.match(s.run("projects").stdout, /every project/, "mode not switched");
	assert.match(fs.readFileSync(s.claudeFile, "utf8"), /No semicolons/);
});

test("the full context copy is removed once it is no longer needed", () => {
	const s = projectSandbox();
	s.run("projects", "chosen");
	s.run("projects", "on", s.a);
	const copy = path.join(s.root, "tl", "claude-context.md");
	const big = Array.from(
		{ length: 300 },
		(_, i) => `- Big fact ${i} ${"x".repeat(60)}`,
	);
	fs.appendFileSync(
		path.join(s.root, "tl", "context.md"),
		`\n# Projects\n\n${big.join("\n")}\n`,
	);
	s.hook(s.a);
	assert.ok(fs.existsSync(copy), "written while the context is too big");
	assert.equal(s.run("projects", "all").status, 0);
	assert.ok(
		!fs.existsSync(copy),
		"removed when Claude reads the global file again",
	);
	s.run("projects", "chosen");
	s.run("projects", "on", s.a);
	s.hook(s.a);
	assert.ok(fs.existsSync(copy));
	assert.equal(s.run("unsync").status, 0);
	assert.ok(!fs.existsSync(copy), "removed by unsync");
});

test("hook still prints the session id when the full context copy cannot be written", () => {
	const s = projectSandbox();
	s.run("projects", "chosen");
	s.run("projects", "on", s.a);
	fs.mkdirSync(path.join(s.root, "tl", "claude-context.md")); // a folder blocks the write
	const big = Array.from(
		{ length: 300 },
		(_, i) => `- Big fact ${i} ${"x".repeat(60)}`,
	);
	fs.appendFileSync(
		path.join(s.root, "tl", "context.md"),
		`\n# Projects\n\n${big.join("\n")}\n`,
	);
	const out = s.hook(s.a);
	assert.match(out, /This session's id: S1/);
	assert.match(out, /Big fact 0/);
	assert.doesNotMatch(
		out,
		/claude-context\.md/,
		"no pointer to a file that is not there",
	);
});

test("a session id that names an object property never turns private mode on", () => {
	const s = sandbox();
	for (const id of ["constructor", "toString", "__proto__"])
		assert.match(
			s.run("private", "status", "--session", id).stdout,
			/Private mode off/,
			id,
		);
});

/** Pretend the trial started `days` days ago. */
function trialStarted(s, days) {
	const started = new Date(Date.now() - days * 86_400_000).toISOString();
	fs.mkdirSync(path.join(s.root, "tl"), { recursive: true });
	fs.writeFileSync(
		path.join(s.root, "tl", "license.json"),
		JSON.stringify({ trialStartedAt: started }),
	);
}

test("during the trial everything syncs and license shows the days left", () => {
	const s = sandbox();
	assert.equal(s.run("init").status, 0);
	assert.equal(s.run("sync").status, 0);
	const r = s.run("license");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /Trial: 30 days left/);
	assert.match(s.run("help").stdout, /tellonce activate <key>/);
});

test("after the trial: sync stops, edits are still saved, unsync still works", () => {
	const s = sandbox();
	assert.equal(s.run("init").status, 0);
	assert.equal(s.run("add", "rules", "British spelling").status, 0);
	trialStarted(s, 31);

	const blocked = s.run("sync");
	assert.equal(blocked.status, 1);
	assert.match(blocked.stderr, /30-day trial has ended/);

	const added = s.run("add", "rules", "No semicolons in my writing");
	assert.equal(added.status, 0, added.stderr);
	assert.match(added.stdout, /Not synced/);
	assert.match(s.ctx(), /No semicolons in my writing/, "the edit is saved");
	assert.doesNotMatch(
		s.read(".claude/CLAUDE.md"),
		/No semicolons/,
		"but not synced",
	);
	assert.match(
		s.read(".claude/CLAUDE.md"),
		/British spelling/,
		"what was synced stays",
	);

	assert.equal(
		s.run("unsync").status,
		0,
		"removing Tell Once is never blocked",
	);
	assert.match(s.run("license").stdout, /trial has ended/);
});

test("activate refuses a malformed key and explains when sales are not open", () => {
	const s = sandbox();
	const bad = s.run("activate", "nope");
	assert.equal(bad.status, 1);
	assert.match(bad.stderr, /does not look like a licence key/);
	const early = s.run("activate", "ABCD1234-EF56-7890-GH12-IJKL3456MNOP");
	assert.equal(early.status, 1);
	assert.match(early.stderr, /sales open at launch/);
});

test("after the trial the session hook stops handing over the context and says why", () => {
	const s = projectSandbox();
	assert.equal(s.run("projects", "all").status, 0);
	assert.equal(s.run("projects", "chosen").status, 0);
	assert.equal(s.run("projects", "on", s.a).status, 0);
	assert.match(s.hook(s.a), /No semicolons/);
	trialStarted(s, 31);
	const out = s.hook(s.a);
	assert.doesNotMatch(out, /No semicolons/);
	assert.match(out, /syncing is paused/);
});

test("trial and Terminal cover terminal tools only: Cursor and the short version need Solo", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	s.run("add", "rules", "Prefer TypeScript", "--no-sync");
	const proj = path.join(s.root, "proj");
	fs.mkdirSync(proj);
	const r = s.run("sync", "--project", proj);
	assert.equal(r.status, 1, "an explicit project that was skipped is an error");
	assert.match(r.stdout, /Cursor \(proj\): Cursor needs the Solo plan/);
	assert.match(
		s.read(".claude/CLAUDE.md"),
		/Prefer TypeScript/,
		"terminal tools still sync",
	);
	assert.ok(
		!fs.existsSync(path.join(proj, ".cursor")),
		"nothing written for Cursor",
	);
	const ex = s.run("export", "--short");
	assert.equal(ex.status, 1);
	assert.match(
		ex.stderr,
		/short version for ChatGPT and Claude\.ai needs the Solo plan/,
	);
	assert.match(s.run("license").stdout, /Apps and editors need Solo/);

	// A Terminal key behaves the same; a Solo key unlocks both.
	fs.writeFileSync(
		path.join(s.root, "tl", "license.json"),
		JSON.stringify({
			key: "TEST-PERS-KEY-0001",
			instanceId: "1",
			status: "active",
			plan: "terminal",
			checkedAt: new Date().toISOString(),
		}),
	);
	assert.equal(s.run("export", "--short").status, 1);
	assert.match(s.run("license").stdout, /Licensed: Terminal plan/);
	proKey(s);
	assert.equal(s.run("sync", "--project", proj).status, 0);
	assert.ok(fs.existsSync(path.join(proj, ".cursor/rules/tellonce.mdc")));
	assert.equal(s.run("export", "--short").status, 0);
	assert.match(s.run("license").stdout, /Licensed: Solo plan/);

	// Back to Terminal: the project stays remembered but is skipped; unsync still cleans it up.
	fs.writeFileSync(
		path.join(s.root, "tl", "license.json"),
		JSON.stringify({
			key: "TEST-PERS-KEY-0001",
			instanceId: "1",
			status: "active",
			plan: "terminal",
			checkedAt: new Date().toISOString(),
		}),
	);
	const again = s.run("sync");
	assert.equal(
		again.status,
		0,
		"remembered projects are skipped quietly, not an error",
	);
	assert.match(again.stdout, /needs the Solo plan/);
	assert.match(
		again.stdout,
		/no longer updated\. tellonce unsync removes them/,
	);
	assert.equal(s.run("unsync").status, 0);
	assert.ok(!fs.existsSync(path.join(proj, ".cursor/rules/tellonce.mdc")));
});

test("a lapsed Solo key is told to renew, not that it needs Solo", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	proKey(s);
	const file = path.join(s.root, "tl", "license.json");
	const saved = JSON.parse(fs.readFileSync(file, "utf8"));
	fs.writeFileSync(file, JSON.stringify({ ...saved, status: "expired" }));
	const r = s.run("export", "--short");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /no longer active/);
	assert.doesNotMatch(r.stderr, /needs the Solo plan/);
});

test("a key saved before plans existed is told how to pick up Solo", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	proKey(s);
	const file = path.join(s.root, "tl", "license.json");
	const { plan, ...old } = JSON.parse(fs.readFileSync(file, "utf8"));
	fs.writeFileSync(file, JSON.stringify(old));
	assert.match(
		s.run("license").stdout,
		/Bought Solo\? Run tellonce deactivate/,
	);
});

test("a read-only imported file is skipped and still replaced once it can be written", (t) => {
	if (process.platform === "win32") return t.skip("chmod is not enforced");
	if (process.getuid?.() === 0) return t.skip("root ignores read-only files");
	const s = sandbox();
	const file = s.p(".claude/CLAUDE.md");
	fs.writeFileSync(file, "# Style\n- British spelling\n");
	s.run("init");
	fs.chmodSync(file, 0o444);
	const first = s.run("sync");
	assert.equal(first.status, 1);
	assert.match(first.stdout + first.stderr, /read-only/);
	fs.chmodSync(file, 0o644);
	const second = s.run("sync");
	assert.equal(second.status, 0, second.stderr);
	assert.match(second.stdout, /replaced \(it was imported/);
	const f = s.read(".claude/CLAUDE.md");
	assert.equal(f.match(/British spelling/g)?.length, 1, f);
});

test("restore only touches Tell Once files and backups, even with an edited index", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	const victim = path.join(s.root, "victim.txt");
	fs.writeFileSync(victim, "keep me");
	const outsideBackup = path.join(s.root, "evil-backup.md");
	fs.writeFileSync(outsideBackup, "evil");
	const index = path.join(s.root, "tl", "backups", "index.json");
	fs.mkdirSync(path.dirname(index), { recursive: true });
	const op = "2026-12-13T00:00:00.000Z#sync#abcdef";
	fs.writeFileSync(
		index,
		JSON.stringify([
			{
				op,
				file: victim,
				time: "2026-12-13T00:00:00.000Z",
				existed: false,
				backup: null,
			},
			{
				op,
				file: s.p(".claude/CLAUDE.md"),
				time: "2026-12-13T00:00:00.000Z",
				existed: true,
				backup: outsideBackup,
			},
		]),
	);
	const r = s.run("restore", "abcdef", "--force");
	assert.equal(
		fs.readFileSync(victim, "utf8"),
		"keep me",
		"a file Tell Once never managed is not deleted",
	);
	assert.doesNotMatch(
		fs.existsSync(s.p(".claude/CLAUDE.md")) ? s.read(".claude/CLAUDE.md") : "",
		/evil/,
		"a backup outside the backups folder is never used",
	);
	assert.match(r.stdout, /not a file Tell Once manages/);
	assert.match(r.stdout, /outside the backups folder/);
});

test("restore of a file Tell Once created keeps text the user added since", () => {
	const s = sandbox({ tools: [".claude", ".gemini"] });
	s.run("init", "--no-discover");
	s.run("targets", "enable", "gemini");
	s.run("sync");
	const gemini = s.p(".gemini/GEMINI.md");
	assert.ok(fs.existsSync(gemini));
	fs.appendFileSync(gemini, "\n# Mine\n- my own note\n");
	const op = [
		...s
			.run("restore")
			.stdout.matchAll(/^\s+([0-9a-f]{6})\s+\S+\s+\S+\s+(\w+)\s+(.*)$/gm),
	].find((m) => m[2] === "sync" || /GEMINI/.test(m[3]));
	assert.ok(op, "the sync that created GEMINI.md is listed");
	assert.equal(s.run("restore", op[1], "--force").status, 0);
	assert.ok(
		fs.existsSync(gemini),
		"the file is kept because the user wrote in it",
	);
	const left = fs.readFileSync(gemini, "utf8");
	assert.match(left, /my own note/);
	assert.doesNotMatch(left, /tellonce:start/);
});

test("private --hours must be a sensible number of hours", () => {
	const s = sandbox();
	s.run("init", "--no-discover");
	for (const bad of ["-5", "0", "abc", "100000"]) {
		const r = s.run("private", "on", "--hours", bad);
		assert.equal(r.status, 1, bad);
		assert.match(r.stderr, /--hours must be a number above 0/, bad);
	}
	assert.equal(s.run("private", "on", "--hours", "2").status, 0);
	assert.match(s.run("private", "status").stdout, /on/i);
});

test("projects off and chosen are refused without the Claude Code plugin, so Claude never loses the context everywhere", () => {
	const s = sandbox({ plugin: false });
	s.run("init", "--no-discover");
	s.run("add", "rules", "Prefer short answers");
	const proj = path.join(s.root, "proj");
	fs.mkdirSync(proj);
	for (const args of [["off", proj], ["chosen"]]) {
		const r = s.run("projects", ...args);
		assert.equal(r.status, 1, args.join(" "));
		assert.match(r.stderr, /needs the Tell Once plugin/);
		assert.match(r.stderr, /Nothing was changed/);
	}
	assert.match(s.read(".claude/CLAUDE.md"), /Prefer short answers/);
	assert.match(s.run("projects").stdout, /every project$/m);
});
