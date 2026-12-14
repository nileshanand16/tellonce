import assert from "node:assert/strict";
import { test } from "node:test";
import { check, parseDates } from "../src/check.js";
import {
	addBullet,
	contentLines,
	parse,
	resolveSection,
	serialize,
	TEMPLATE,
} from "../src/context.js";
import { mergeImport } from "../src/importer.js";
import { render, renderShort } from "../src/render.js";
import { mask, redactLine, scanLine } from "../src/secrets.js";
import {
	assertMarkers,
	END,
	removeBlock,
	START,
	upsertBlock,
} from "../src/sync.js";

const NOW = new Date(2026, 11, 13);

test("parse and serialize round-trip", () => {
	const t =
		"# About me\n\n- Backend developer\n\n# My rules\n\n- No semicolons\n";
	assert.equal(serialize(parse(t)), t);
	assert.equal(serialize(parse(TEMPLATE)), TEMPLATE);
});

test("headings inside code fences and comments are not sections", () => {
	assert.equal(
		parse("# Projects\n```\n# not a heading\n```\n").sections.length,
		1,
	);
	assert.equal(parse("<!--\n# hidden\n-->\n# Real\n").sections.length, 1);
});

test("addBullet goes to the right section and keeps order", () => {
	const doc = parse(TEMPLATE);
	addBullet(doc, "rules", "No semicolons in my writing");
	addBullet(doc, "rules", "British spelling");
	assert.match(
		serialize(doc),
		/# My rules\n\n- No semicolons in my writing\n- British spelling\n/,
	);
	const d2 = parse("# About me\n- A\n");
	addBullet(d2, "decisions", "X");
	addBullet(d2, "rules", "Y");
	assert.deepEqual(
		d2.sections.map((s) => s.title),
		["About me", "My rules", "Decisions"],
	);
});

test("resolveSection accepts keys, aliases, existing titles; rejects typos", () => {
	const doc = parse("# About me\n# Reading list\n# Notes (private)\n");
	assert.equal(resolveSection(doc, "rules"), "rules");
	assert.equal(resolveSection(doc, "My Rules"), "rules");
	assert.equal(resolveSection(doc, "style"), "rules");
	assert.equal(resolveSection(doc, "reading list"), "Reading list");
	assert.equal(resolveSection(doc, "rulez"), null);
	assert.equal(
		resolveSection(doc, "Notes"),
		null,
		"never add into a private section by accident",
	);
});

test("preamble lines are marked and treated as private", () => {
	const ls = contentLines(TEMPLATE);
	assert.ok(ls.length > 0 && ls.every((l) => l.preamble && l.private));
});

const SECRET = [
	'login with password "correct horse"',
	"the passcode I use is Tr0ub4dor",
	"The password for the vault is: abc",
	"Authorization: Token abcdef1234567890abcdef",
	'client_secret: "abc"',
	"Staging password: Fake@2099pass",
	"my pw is hunter22",
	"password Hunter22!",
	"pin: 4821",
	"token: abcDEF123456",
	"key=Ab3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zz",
	"sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123",
	"sk-proj-abcdefghijklmnopqrstuvwx",
	"sk_live_abcdefghijklmnop1234",
	"ghp_abcdefghijklmnopqrstuvwxyz0123456789",
	"AKIAABCDEFGHIJKLMNOP",
	"postgres://admin:s3cret@db.example.com/app",
	"Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456",
	"Card 4111 1111 1111 1111",
	"-----BEGIN OPENSSH PRIVATE KEY-----",
];
const PERSONAL = [
	"Call +91 98765 43210",
	"Mobile 9876543210",
	"me@example.com",
	"PAN ABCPE1234F",
	"(415) 555-2671",
];
const CLEAN = [
	"Use a password manager",
	"my password manager is 1Password",
	"the password for work is 1Password",
	"the password for the bank is in Bitwarden",
	"the password for wifi is on the fridge",
	"the password policy is strict",
	'shortcut key: "Cmd+K"',
	"Authorization: ask the lead first",
	"password manager is 1Password",
	"API key: in 1Password",
	"Key: always ask first",
	"The key is consistency",
	"pin is the main colour",
	"PIN code 560001",
	"token count is high",
	"Order 1234 5678 9012 3456",
	"Worked there 2019-2023, 3.5 years",
	"20 minutes to under 2 per person, 25-person team",
	"commit 3f2a9c1e4b5d6a7f8e9d0c1b2a3f4e5d6c7b8a9f",
	"https://example.com/aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3",
	"react-server-components-best-practices-guide-v2",
	"Released on 2026-12-01",
	"me@example.com <!-- allow -->",
];

test("secrets: catches labelled secrets and known key formats", () => {
	for (const s of SECRET) assert.equal(scanLine(s)[0]?.kind, "secret", s);
});
test("secrets: catches personal data", () => {
	for (const s of PERSONAL) assert.equal(scanLine(s)[0]?.kind, "personal", s);
});
test("secrets: no false alarms on ordinary text", () => {
	for (const s of CLEAN) assert.deepEqual(scanLine(s), [], s);
});
test("redaction and masking never leak the value", () => {
	assert.equal(redactLine("password: hunter22").text, "password: [redacted]");
	assert.equal(
		redactLine("a me@x.io b me@x.io").text,
		"a [redacted] b [redacted]",
	);
	assert.equal(mask("hunter22"), "hu******");
	assert.equal(mask("abc"), "****");
});

test("render drops private blocks, private sections, comments and stray markers", () => {
	const src = `intro text\n# About me\n- Public\n<!-- private -->\n- Secret plan\n<!-- /private -->\n<!-- note -->\n- multi <!-- a\nb --> end\n${START}\n# Health (private)\n- Doctor notes\n# Empty\n\n`;
	const { text } = render(src);
	assert.match(text, /Public/);
	assert.match(text, /- multi\s*\n?\s*end/);
	assert.doesNotMatch(
		text,
		/Secret plan|Doctor notes|note|intro|tellonce:start|# Empty/,
	);
});

test("render redacts and handles CRLF files", () => {
	const { text, redactions } = render(
		"# About me\r\n- password: hunter22\r\n- ok\r\n",
	);
	assert.equal(redactions, 1);
	assert.doesNotMatch(text, /hunter22|\r/);
});

test("short export fits the limit and only has about + rules", () => {
	const src = "# About me\n- A\n# My rules\n- B\n# Projects\n- C\n";
	assert.match(
		renderShort(src, { max: 100 }),
		/^About me:\n- A\nMy rules:\n- B$/,
	);
	assert.ok(
		renderShort(`# About me\n${"- long line here\n".repeat(200)}`, { max: 300 })
			.length <= 300,
	);
});

test("dates: formats, yearless, numeric order, invalid", () => {
	const y = (s, o) => parseDates(s, NOW, o).map((d) => d.date.toDateString());
	assert.deepEqual(y("on 27 Nov"), [new Date(2026, 10, 27).toDateString()]);
	assert.deepEqual(y("on 27 Jan"), [new Date(2027, 0, 27).toDateString()]);
	assert.deepEqual(y("Nov 27th, 2025"), [
		new Date(2025, 10, 27).toDateString(),
	]);
	assert.deepEqual(y("2026-11-27"), [new Date(2026, 10, 27).toDateString()]);
	assert.deepEqual(y("03/04/2026"), [new Date(2026, 3, 3).toDateString()]);
	assert.deepEqual(y("03/04/2026", "mdy"), [
		new Date(2026, 2, 4).toDateString(),
	]);
	assert.deepEqual(
		y("27/11/2026", "mdy"),
		[new Date(2026, 10, 27).toDateString()],
		"unambiguous wins",
	);
	assert.deepEqual(y("31 Feb 2026"), []);
	assert.deepEqual(
		y("Mar 2023"),
		[new Date(2023, 2, 31).toDateString()],
		"month-year means end of month",
	);
	assert.deepEqual(
		y("Demo round 2 decisions pending"),
		[],
		'"decisions" is not December',
	);
	assert.deepEqual(y("marketing and junior roles may follow"), []);
});

test("check: stale, expiry, conflicts, numbers, duplicates, secrets, length, markers", () => {
	const src = [
		"Template text with (until 2020-01-01) is ignored",
		"# About me",
		"- Client demo on 27 Nov",
		"- Worked at Acme from 12 Jan 2020",
		"- I have 3.5 years of Go experience",
		"- 4 years of Go experience",
		"- Staging password: hunter22",
		"- Hackathon (until 2026-12-01)",
		"- Conference (until 2027-03-01)",
		"# My rules",
		"- No semicolons in my writing",
		"- Use semicolons in my writing",
		"- No emojis",
		"- British spelling",
		"- british spelling.",
		"<!-- tellonce:start -->",
	].join("\n");
	const { findings, tokens } = check(src, { now: NOW, maxLines: 5 });
	const n = (t) => findings.filter((f) => f.type === t).length;
	assert.equal(
		n("stale"),
		2,
		"demo + expired; not the job start date, not the future one, not the template",
	);
	assert.equal(n("conflict"), 2);
	assert.equal(n("duplicate"), 1);
	assert.equal(n("secret"), 1);
	assert.equal(n("length"), 1);
	assert.equal(n("markers"), 1);
	assert.ok(tokens > 0);
	assert.ok(
		!JSON.stringify(findings).includes("hunter22"),
		"secret value must be masked",
	);
	assert.equal(findings[0].level, "error", "errors sort first");
});

test("check: clean file is healthy, secrets in private parts are only warnings", () => {
	assert.deepEqual(
		check("# About me\n- Backend developer\n", { now: NOW }).findings,
		[],
	);
	const f = check("# Vault (private)\n- password: hunter22\n", {
		now: NOW,
	}).findings;
	assert.equal(f.length, 1);
	assert.equal(f[0].level, "warn");
});

test("sync block: insert, replace, keep user text, CRLF, remove", () => {
	const first = upsertBlock("# My own notes\n", "A");
	assert.ok(first.startsWith(START));
	assert.match(first, /# My own notes/);
	const second = upsertBlock(first, "B");
	assert.match(second, /\nB\n/);
	assert.doesNotMatch(second, /\nA\n/);
	assert.equal(second.split(START).length, 2);
	assert.equal(removeBlock(second).trim(), "# My own notes");
	assert.ok(upsertBlock(null, "X").includes(END));
	const crlf = upsertBlock("mine\r\nmore\r\n", "A\nB");
	assert.ok(!/[^\r]\n/.test(crlf), "all line endings stay CRLF");
});

test("damaged markers are refused, never guessed", () => {
	assert.throws(() => upsertBlock(`${START}\nhalf`, "X"), /damaged/);
	assert.throws(() => upsertBlock(`${END}\n${START}`, "X"), /damaged/);
	assert.throws(
		() => upsertBlock(`${START}${END}${START}${END}`, "X"),
		/damaged/,
	);
	assert.equal(assertMarkers("plain"), false);
});

test("import sorts headings, skips duplicates and managed blocks", () => {
	const doc = parse(TEMPLATE);
	const incoming = `${START}\n- managed line\n${END}\n# Writing style\n- No semicolons\n## Who I am\n- Backend developer\n# Random notes\n- Something\n`;
	const r = mergeImport(doc, incoming, "test");
	const out = serialize(doc);
	assert.match(out, /# My rules[\s\S]*- No semicolons/);
	assert.match(out, /# Imported[\s\S]*- Something/);
	assert.doesNotMatch(out, /managed line/);
	assert.equal(mergeImport(doc, "- No semicolons\n", "test").added, 0);
	assert.ok(r.added >= 3);
});

test("import survives damaged markers", () => {
	const doc = parse(TEMPLATE);
	mergeImport(doc, `${START}\n# My rules\n- Keep me\n`, "broken");
	const out = serialize(doc);
	assert.match(out, /Keep me/);
	assert.doesNotMatch(out, /tellonce:start/);
});

test("review #7: env-style names, separators and quoted values are fully redacted", () => {
	const cases = {
		"DB_PASSWORD=hunter22x": "DB_PASSWORD=[redacted]",
		"MYSQL_PWD=Tr0ub4dor&3": "MYSQL_PWD=[redacted]",
		"AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY":
			"AWS_SECRET_ACCESS_KEY=[redacted]",
		"My password is: hunter22": "My password is: [redacted]",
		"Password -> s3cr3t!!": "Password -> [redacted]",
		'password: "correct horse battery"': 'password: "[redacted]"',
		"password: abc,def123": "password: [redacted]",
	};
	for (const [input, want] of Object.entries(cases))
		assert.equal(redactLine(input).text, want, input);
});

test("review #8: private at any heading level, fail closed on open fences, titles redacted", () => {
	const src =
		"# About me\n- pub\n## Health (private)\n- secret note\n### deeper\n- deeper secret\n## Next\n- pub again\n```\nnever closed\n# Vault (private)\n- vault secret\n# Contact me@example.com\n- x\n";
	const { text } = render(src);
	assert.match(text, /pub again/);
	assert.doesNotMatch(text, /secret|me@example\.com/);
	assert.match(text, /# Contact \[redacted\]/);
});

test("review #12: add never lands in a private section", () => {
	const doc = parse("# About me (private)\n- hidden\n");
	addBullet(doc, "about", "Public fact");
	const out = serialize(doc);
	assert.match(render(out).text, /Public fact/);
});

test("review #4: import keeps code blocks and repeated lines intact", () => {
	const doc = parse(TEMPLATE);
	const code = "```js\nif (a) {\n  return x;\n}\nif (b) {\n  return x;\n}\n```";
	mergeImport(
		doc,
		`# My rules\n${code}\n## Team A\n- Review PRs\n## Team B\n- Review PRs\n`,
		"t",
	);
	const out = serialize(doc);
	assert.ok(out.includes(code), "code block unchanged");
	assert.equal(
		out.split("- Review PRs").length,
		3,
		"repeated bullets under different headings kept",
	);
});

test("review #4b: imported private headings stay private", () => {
	const doc = parse(TEMPLATE);
	mergeImport(
		doc,
		"# About me (private)\n- secret bio\n## sub\n- deeper\n# Random (private)\n- r\n# My rules\n- pub\n",
		"t",
	);
	const { text } = render(serialize(doc));
	assert.match(text, /pub/);
	assert.doesNotMatch(text, /secret bio|deeper|- r\b/);
});

test("private key blocks are redacted whole", () => {
	const { text } = render(
		"# About me\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3Blbn+NzaC1/rZXk\nQyNTUxOQ+AAAA\n-----END OPENSSH PRIVATE KEY-----\n- after\n",
	);
	assert.match(text, /\[redacted private key\]\n- after/);
	assert.doesNotMatch(text, /b3Blbn|QyNTUx|END OPENSSH|\+/);
});

// ---- security review regressions ----

test("security HIGH-1: PGP private key blocks are redacted whole", () => {
	const { text } = render(
		"# About me\n-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBGZfakePGPbody\n=abcd\n-----END PGP PRIVATE KEY BLOCK-----\n- after\n",
	);
	assert.match(text, /\[redacted private key\]\n- after/);
	assert.doesNotMatch(text, /lQOYBGZ|PGP/);
	assert.equal(
		scanLine("-----BEGIN PGP PRIVATE KEY BLOCK-----")[0].name,
		"private key",
	);
});

test("security HIGH-2: indented and underlined (private) headings stay private", () => {
	for (const src of [
		"# About me\n- ok\n  ## Health (private)\n- HIDDEN-1\n# My rules\n- shown\n",
		"# About me\n- ok\n   # Vault (private)\n- HIDDEN-1\n# My rules\n- shown\n",
		"# About me\n- ok\n\nHealth (private)\n----------------\n- HIDDEN-1\n# My rules\n- shown\n",
		"Vault (private)\n===\n- HIDDEN-1\n# My rules\n- shown\n",
	]) {
		const { text } = render(src);
		assert.doesNotMatch(text, /HIDDEN-1|\(private\)/, src);
		assert.match(text, /- shown/);
	}
	const lines = contentLines(
		"# About me\n  ## Health (private)\n- x\n\nMore (private)\n===\n- y\n",
	);
	assert.ok(
		lines.filter((l) => /^- [xy]$/.test(l.text)).every((l) => l.private),
	);
});

test("security HIGH-3: an unclosed code fence never exposes a private block", () => {
	const { text } = render(
		"# About me\n- ok\n```\n- code\n<!-- private -->\n- HIDDEN-2\n<!-- /private -->\n",
	);
	assert.doesNotMatch(text, /HIDDEN-2/);
	const fenced = render(
		"# About me\n```\n<!-- private -->secret-in-fence<!-- /private -->\n```\n- after\n",
	).text;
	assert.doesNotMatch(fenced, /secret-in-fence/);
	assert.match(fenced, /- after/);
});

test("security HIGH-4: long lines scan in bounded time and are redacted whole past the limit", () => {
	for (const unit of ["a-", "ab-", "a.", "a_"]) {
		const near = unit.repeat(Math.floor(3990 / unit.length));
		let t = Date.now();
		scanLine(near);
		assert.ok(
			Date.now() - t < 500,
			`${unit} near the limit took ${Date.now() - t}ms`,
		);
		t = Date.now();
		const huge = unit.repeat(50000);
		const r = redactLine(huge);
		assert.ok(Date.now() - t < 500, `${unit} x50000 took ${Date.now() - t}ms`);
		assert.equal(r.text, "[redacted]");
	}
});

test("security MEDIUM-5: wider redaction (pass:, passphrases, invisible chars, fullwidth, next line, Basic auth)", () => {
	const r = (l) => redactLine(l).text;
	assert.equal(r("- pass: hunter2xyz"), "- pass: [redacted]");
	assert.equal(
		r("My password is correct horse battery staple"),
		"My password is [redacted]",
	);
	assert.doesNotMatch(
		r("Anthropic sk-ant​-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123"),
		/AbCdEfGh/,
	);
	assert.doesNotMatch(r("PASSWORD：hunter2xyz"), /hunter2/);
	assert.doesNotMatch(
		r("Authorization: Basic dXNlcjpodW50ZXIyMTIz"),
		/dXNlcjpo/,
	);
	assert.equal(
		r("Basic understanding of React and Postgres"),
		"Basic understanding of React and Postgres",
	);
	assert.equal(
		r("Password is required for the staging box"),
		"Password is required for the staging box",
	);
	const { text } = render(
		"# About me\n- wifi password:\n  sunflower77\n- next line kept\n",
	);
	assert.doesNotMatch(text, /sunflower/);
	assert.match(text, /- next line kept/);
});

test("security MEDIUM-9: big files stay fast and never overflow the stack", () => {
	const many =
		"# About me\n" +
		Array.from(
			{ length: 3000 },
			(_, i) => `- fact number ${i} about thing ${i * 7}`,
		).join("\n") +
		"\n";
	let t = Date.now();
	const { findings } = check(many, { now: NOW });
	assert.ok(Date.now() - t < 3000, `check took ${Date.now() - t}ms`);
	assert.ok(findings.some((f) => /were not checked/.test(f.message)));
	const huge = `# About me\n${"- x\n".repeat(200000)}`;
	t = Date.now();
	assert.doesNotThrow(() => render(huge));
	assert.ok(Date.now() - t < 5000);
});

test("secret findings use 'an' before names that start with a vowel sound", () => {
	const aws = check(
		"# My rules\n- AWS key AKIAIOSFODNN7EXAMPLE\n",
	).findings.find((f) => f.type === "secret");
	assert.match(aws.message, /^An AWS key /);
	const github = check(
		"# My rules\n- token ghp_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ\n",
	).findings.find((f) => f.type === "secret");
	assert.match(github.message, /^A GitHub token /);
});
