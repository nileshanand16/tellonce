// Information commands: help, version, path.
import { TOOLS } from "../config.js";
import { paths } from "../util.js";
import { c, VERSION } from "./output.js";

const HELP = `${c.bold("Tell Once")} ${VERSION}: tell your AI once, every tool remembers.

${c.bold("Start")}
  tellonce init [--import <file>...] [--no-discover]   Create ~/.tellonce/context.md (imports CLAUDE.md, AGENTS.md, GEMINI.md if found)
  tellonce import <file>... | -                        Import more context (- reads stdin, e.g. pasted ChatGPT custom instructions)
  tellonce sync [--project [dir]] [--dry-run]          Write your context into every tool's file

${c.bold("Change your context")}
  tellonce add <section> "<fact>" [--stdin]            Sections: about, rules, projects, decisions (or an existing section title)
  tellonce replace "<old>" "<new>" [--dry-run]         Change text everywhere it appears, e.g. "4.7 years" "5 years"
  tellonce remove "<text>"                             Delete the one line containing this text
  tellonce edit                                        Open the file in your editor
  (add, replace and remove sync automatically; pass --no-sync to skip)

${c.bold("Check and see")}
  tellonce check [--json]                              Health check: length, stale dates, conflicts, duplicates, secrets
  tellonce status [--json]                             Where things are, what is synced, what needs attention
  tellonce show [--synced]                             Print the file, or exactly what your AI tools see
  tellonce export --short [--max 1500] [--copy]        Short version for ChatGPT / Claude.ai custom instructions

${c.bold("Choose where Claude Code uses it")}
  tellonce projects                                    Show where your context is on or off
  tellonce projects all | chosen                       Every project (default), or only the ones you switch on
  tellonce projects on | off [dir]                     Switch this folder (or dir) on or off
  tellonce projects reset                              Back to every project, with no folder rules
  tellonce session on | off | status --session <id>    One Claude Code session (the plugin passes the id)
                                                       Or start a session without it: TELLONCE=off claude

${c.bold("Privacy and undo")}
  tellonce private on|off|status [--session <id>] [--all] [--hours 12]
                                                       Off the record: nothing is saved while on
  tellonce restore [<id>] [--dry-run] [--force]        List recent changes, or undo one
  tellonce unsync [--dry-run]                          Take Tell Once out of every tool (puts original files back)
  tellonce targets [enable|disable <tool>]             Choose tools: ${Object.keys(TOOLS).join(", ")}
  tellonce path | version | help

${c.bold("Trial and key")}
  tellonce license                                     Days left in your 30-day trial, or your plan
                                                       Trial and Terminal: Claude Code, Codex, Gemini CLI
                                                       Solo adds Cursor and export --short
  tellonce activate <key>                              Use the key you bought (checked once, then works offline)
  tellonce deactivate                                  Free this computer so the key can move to another one

Your context stays on this computer. Only a licence key check goes online. No account, no telemetry.`;

export const helpCommands = {
	help: { run: () => console.log(HELP) },
	version: { run: () => console.log(VERSION) },
	path: { run: () => console.log(paths.context()) },
};
