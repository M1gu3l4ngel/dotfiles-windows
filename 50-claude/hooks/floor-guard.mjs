#!/usr/bin/env node
// @ts-check
// Global PreToolUse hook for Bash and PowerShell: the machine's universal floor, the few things no
// repo and no session may do. It knows no project and reads no configuration: each repo carries
// its own policy in its `.claude/`, and every matching hook runs, the most restrictive winning.
// Secret files are denied to the read tool by `permissions.deny` in settings.json; this hook covers
// what a permission pattern cannot express: a command's options, wherever they sit, and the shells
// the read rules do not parse (PowerShell, `type`, a copy).

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Quoted text: a commit message or a search pattern that names a rule does not run it. */
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
const GIT = String.raw`\bgit\b(?:\s+-{1,2}[\w-]+(?:[= ]\S+)?)*\s+`;
// Readers and copiers: a secret leaves through its content, whatever prints or moves it.
const READER = String.raw`\b(?:cat|type|more|less|head|tail|bat|nl|strings|xxd|od|base64|grep|rg|sed|awk|cut|sort|cp|scp|copy|certutil|Get-Content|gc|Select-String|sls|Copy-Item|Format-Hex)\b`;
// A real `.env` (not an `.example`), after a separator or a path segment (`dir\.env`, `.\.env`,
// `..\.env`, `~\.env`); `'\.env'`, a search pattern, does not count.
const ENV_FILE = String.raw`(?:^|[\s"'=/]|(?<=[\w.~])\\)\.env(?:\.(?!example\b)[\w-]+)*(?=$|[\s"';|&)])`;
const SECRET_PATH = String.raw`[\\/]\.ssh[\\/]|[\\/]\.gnupg\b|security-keys|[\\/]Llaves\b|\.credentials\.json|\bid_(?:rsa|ed25519|ecdsa)\b(?!\.pub)|[\\/]\.railway\b|[\\/]\.supabase\b|(?:[\\/]gh|GitHub CLI)[\\/]hosts\.yml|${ENV_FILE}`;
// The root of a drive or the home folder, alone or with a trailing slash or `*`.
const ROOT = String.raw`(?:[a-zA-Z]:|\/(?:mnt\/)?[a-zA-Z]?|~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)[\\/]?\*?(?=$|[\s"'])`;
const RECURSIVE_DELETE = String.raw`(?:\brm\s+(?:-\S+\s+)*-[a-zA-Z]*[rR]\S*(?:\s+-\S+)*|\bRemove-Item\b(?=[^\n]*-Recurse)[^\n]*?|\b(?:rd|rmdir)(?=((?:\s+\/[sq])+))\1)`;

/** @type {{ pattern: RegExp, quoted?: boolean, reason: string }[]} */
export const FLOOR_RULES = [
	{
		pattern: new RegExp(String.raw`${GIT}push\b.*?(?:\s-[a-zA-Z]*f[a-zA-Z]*\b|\s--force\b|\s--force-with-lease\b|\s--force-if-includes\b|\s\+\S)`),
		reason: "forced push: never, in any repo. Integrate the remote change and push again.",
	},
	{
		pattern: new RegExp(String.raw`${GIT}reset\b.*?\s--hard\b`),
		reason: "git reset --hard discards uncommitted work: commit it, or use `git switch` or `git restore` on named paths.",
	},
	{
		pattern: new RegExp(String.raw`${RECURSIVE_DELETE}\s+["']?${ROOT}`, "i"),
		quoted: true,
		reason: "deleting a whole drive or the home folder: never. Name the folder to delete in full.",
	},
	{
		pattern: /\bformat\s+[a-z]:|\b(?:Format-Volume|Clear-Disk|Initialize-Disk)\b|\bdiskpart\b/i,
		reason: "formatting or wiping a disk is the user's, by hand.",
	},
	{
		pattern: new RegExp(String.raw`${READER}.*?(?:${SECRET_PATH})`, "i"),
		quoted: true,
		reason: "it reads or copies a secret (a key, a token file or a real `.env`): the user reads it, never the agent.",
	},
];

/**
 * The floor rule a command breaks, or `null`. Each step (split at `;`, `&`, `|` and new lines) is
 * judged alone; quoted text counts only for the rules that look at paths, which are often quoted.
 * @param {string} command
 */
export function findFloorRule(command) {
	const unquoted = command.replace(QUOTED, '""');
	const steps = (/** @type {string} */ text) => text.split(/[;&|\n]+/);
	return (
		FLOOR_RULES.find((rule) =>
			steps(rule.quoted ? command : unquoted).some((step) => rule.pattern.test(step.trim())),
		) ?? null
	);
}

/**
 * The hook's answer for a PreToolUse input: a `deny` with its reason, `null` to let it pass, or an
 * `ask` when the input cannot be read, so a broken hook never runs a command without the floor.
 * @param {string} raw
 */
export function decideFloor(raw) {
	try {
		const command = JSON.parse(raw)?.tool_input?.command;
		if (typeof command !== "string") return null;
		const rule = findFloorRule(command);
		return rule && { decision: "deny", reason: rule.reason };
	} catch (error) {
		return { decision: "ask", reason: `the floor hook could not read the command (${String(error)}).` };
	}
}

/** @param {{ decision: string, reason: string }} answer */
function formatAnswer({ decision, reason }) {
	return JSON.stringify({
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: decision,
			permissionDecisionReason: `Blocked by ~/.claude/hooks/floor-guard.mjs: ${reason}`,
		},
	});
}

/**
 * How long the hook waits for its input before it answers `ask`. The template gives it
 * `"onFailure": "block"` with a 10 s timeout, so a hook that only runs slow asks instead of
 * stopping every call (Core #1348); its test shortens it with `CLAUDE_GUARD_DEADLINE_MS`.
 */
export const GUARD_DEADLINE_MS = Number(process.env.CLAUDE_GUARD_DEADLINE_MS) || 8000;

// Run as the hook, not when a test imports it; by real path, since `~/.claude/hooks` links here.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	setTimeout(() => {
		process.stdout.write(formatAnswer({ decision: "ask", reason: "the floor hook did not finish in time." }));
		process.exit(0);
	}, GUARD_DEADLINE_MS).unref();
	let raw = "";
	process.stdin.setEncoding("utf8");
	for await (const chunk of process.stdin) raw += chunk;
	const answer = decideFloor(raw);
	if (answer) process.stdout.write(formatAnswer(answer));
}
