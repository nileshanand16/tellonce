# Contributing to Tell Once

Thanks for helping. Tell Once is small on purpose: plain JavaScript, Node 18 or newer, no
runtime dependencies, no build step. Please keep it that way.

## Set up

```sh
git clone https://github.com/nileshanand16/tellonce && cd tellonce
npm install      # dev tools only: Biome and TypeScript
npm run check    # typecheck, lint and all tests; must pass before a pull request
node bin/tellonce help
```

Tests never touch your real home folder. They set `TELLONCE_HOME` and `TELLONCE_USER_HOME`
to temporary folders. Do the same when you try things by hand:

```sh
TELLONCE_HOME=/tmp/tl TELLONCE_USER_HOME=/tmp/home node bin/tellonce init
```

## How the code is laid out

```
bin/tellonce              launcher: checks the Node version, then runs src/cli.js
src/cli.js                parses arguments and dispatches to a command
src/commands/             the CLI commands, one file per group, registered in index.js
src/context.js            reads and writes the context markdown (sections, private parts)
src/render.js             what AI tools get to see (private parts dropped, secrets redacted)
src/secrets.js            secret detection and masking
src/check.js              the health check
src/sync.js               writes the managed block into each tool's file, and takes it out again
src/config.js             which tools and projects are on
src/importer.js           brings existing CLAUDE.md, AGENTS.md and GEMINI.md files in
src/privacy.js            private mode
src/sessions.js           sessions with the context switched off
src/restore.js            undo from backups
src/license.js            the 30-day trial and licence keys (the only network call)
src/util.js               paths, atomic writes, backups, the lock
scripts/session-start.js  the Claude Code plugin's session start hook
commands/ skills/ hooks/ .claude-plugin/   the Claude Code plugin
test/core.test.js         module tests
test/cli.test.js          end to end runs of the real CLI
test/license.test.js      trial and licence key logic, with a fake fetch
```

Modules directly under `src/` hold the logic and return plain data. Files in `src/commands/`
turn that data into terminal output. Keep printing out of the core modules.

## Rules every change follows

- **Errors.** Throw `UserError` for anything the user can fix (exit code 1, message only).
  Anything else is a bug and exits with 70.
- **Writes.** A command that writes state is registered with `mutating: true`, so it runs
  under the lock. Tool files are written through `backup()`, `saveOriginal()` and
  `writeText()`, which is atomic. Never write a tool file another way.
- **Privacy.** Nothing in a private section and no detected secret may reach a tool file,
  hook output or terminal output. Use `render()` for what tools see and `safeLine()` for
  what you print.
- **Text.** User-facing messages are plain, short sentences with no dashes as punctuation.
- **Windows.** CI runs on Linux, macOS and Windows with Node 18, 20 and 22. Mind path
  separators, CRLF line endings and file locks.

## Adding a command

1. Write the function in the matching file in `src/commands/` (or a new file for a new group).
2. Add it to that file's exported map: `{ run, mutating: true }` if it writes anything,
   `syncs: true` if it may sync (so the licence key is re-checked first), plus `readsStdin`
   if it reads from stdin.
3. Add a line to the help text in `src/commands/help.js` and to the command list in `README.md`.
4. Add an end to end test in `test/cli.test.js`.

## Pull requests

- One change per branch and per pull request.
- A bug fix comes with a test that fails without the fix.
- Commit messages have a short title (at most 72 characters, no full stop), a blank line,
  then a bullet list of what changed and why. For example:

  ```
  Never lose a licence key to a damaged license.json

  - Report a damaged license.json instead of starting a new trial over it
  - Write the licence file under the lock
  ```
- `npm run check` passes locally, and CI is green.

Security problems: please report them privately, see [SECURITY.md](SECURITY.md).
