#!/usr/bin/env node
// @ts-check
// Global PreToolUse hook for Bash and PowerShell: the machine's universal floor, the few things no
// repo and no session may do. It knows no project: each repo carries its own policy in its
// `.claude/`, and every matching hook runs, the most restrictive winning.
// Secret files are denied to the read tool by `permissions.deny` in settings.json; this hook covers
// what a permission pattern cannot express: a command's options, wherever they sit, and the shells
// the read rules do not parse (PowerShell, `type`, a copy). It takes from that file the folders the
// machine denies, so a private folder is named there and never in this public code.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Quoted text: a commit message or a search pattern that names a rule does not run it. */
const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
/** The quoted text of a message option: a commit's, or a pull request's or issue's. */
const MESSAGE = /(\s(?:-[a-z]*m|--(?:message|title|body|notes))[= ]?)(?:"(?:[^"\\]|\\.)*"|'[^']*')/g;
const GIT = String.raw`\bgit\b(?:\s+-{1,2}[\w-]+(?:[= ]\S+)?)*\s+`;
// Readers and copiers: a secret leaves through its content, whatever prints or moves it.
const READER = String.raw`\b(?:cat|type|more|less|head|tail|bat|nl|strings|xxd|od|base64|grep|rg|sed|awk|cut|sort|cp|scp|copy|certutil|Get-Content|gc|Select-String|sls|Copy-Item|Format-Hex)\b`;
// A real `.env` (not an `.example`), after a separator or a path segment (`dir\.env`, `.\.env`,
// `..\.env`, `~\.env`); `'\.env'`, a search pattern, does not count.
const ENV_FILE = String.raw`(?:^|[\s"'=/]|(?<=[\w.~])\\)\.env(?:\.(?!example\b)[\w-]+)*(?=$|[\s"';|&)])`;
// Railway and Supabase keep their tokens in the home folder; a project's `.railway` is its code.
// The token files are denied by name too, wherever the path starts: `../../.railway/config.json`.
const TOKEN_FILE = String.raw`(?:^|[\s"'=\\/])\.(?:railway[\\/]config\.json|supabase[\\/]access-token)\b`;
const HOME = String.raw`(?:~|\$HOME|\$\{HOME\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|[\\/](?:Users|home)[\\/][^\\/"']+)["']?`;
// VS Code and the editors made from it copy what is open, a `.env` too, under another name: the local
// history and the unsaved files. `Backups` counts only among the programs' settings, since a project
// may have a `code/backups`; the history's bare path, a search pattern, does not count.
const EDITOR = String.raw`(?:Code(?: - [a-z]+)?|VSCodium|Cursor)`;
const EDITOR_HISTORY = String.raw`(?:${EDITOR}|\.vscode-server(?:-insiders)?[\\/]data)[\\/]User[\\/]History`;
const PROGRAM_SETTINGS = String.raw`(?:\.config|APPDATA[%}]?|AppData[\\/]Roaming|Library[\\/]Application\\? Support)["']?[\\/]`;
const EDITOR_COPY = String.raw`[\\/]${EDITOR_HISTORY}(?![\w.-])|(?<![\w.-])${EDITOR_HISTORY}[\\/]|${PROGRAM_SETTINGS}${EDITOR}[\\/]Backups(?![\w.-])`;
const SECRET_PATH = String.raw`${EDITOR_COPY}|[\\/]\.ssh[\\/]|[\\/]\.gnupg\b|security-keys|\.credentials\.json|\bid_(?:rsa|ed25519|ecdsa)\b(?!\.pub)|${HOME}[\\/]\.(?:railway|supabase)\b|${TOKEN_FILE}|(?:[\\/]gh|GitHub CLI)[\\/]hosts\.yml|${ENV_FILE}`;
// The root of a drive or the home folder, alone or with a trailing slash or `*`.
const ROOT = String.raw`(?:[a-zA-Z]:|\/(?:mnt\/)?[a-zA-Z]?|~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)[\\/]?\*?(?=$|[\s"'])`;
const RECURSIVE_DELETE = String.raw`(?:\brm\s+(?:-\S+\s+)*-[a-zA-Z]*[rR]\S*(?:\s+-\S+)*|\bRemove-Item\b(?=[^\n]*-Recurse)[^\n]*?|\b(?:rd|rmdir)(?=((?:\s+\/[sq])+))\1)`;

/** @typedef {{ pattern: RegExp, quoted?: boolean, reason: string }} FloorRule */

const SECRET_REASON = "it reads or copies a secret (a key, a token file, a real `.env` or an editor's copy of one): the user reads it, never the agent.";

/** @type {FloorRule[]} */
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
		reason: SECRET_REASON,
	},
];

/**
 * The folders the machine's settings deny at any depth: `Read(//**\/keys/**)` gives `keys`. A name
 * with a wildcard is left to the read rule.
 * @param {any} settings
 * @returns {string[]}
 */
export function listDeniedFolders(settings) {
	return (settings?.permissions?.deny ?? []).flatMap((/** @type {unknown} */ rule) => {
		const folder = /^Read\((?:\/\/)?\*\*\/([^*]+)\/\*\*\)$/.exec(String(rule))?.[1];
		return folder ? [folder] : [];
	});
}

/**
 * The rule against reading a folder: its name after a separator, or first in a relative path. The
 * bare word is not a path, so a search for it passes.
 * @param {string} folder
 * @returns {FloorRule}
 */
function createFolderRule(folder) {
	const name = folder.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("/", String.raw`[\\/]`);
	const inPath = String.raw`[\\/]${name}(?=[\\/"'\s]|$)|(?:^|[\s"'=])${name}[\\/]`;
	return { pattern: new RegExp(String.raw`${READER}.*?(?:${inPath})`, "i"), quoted: true, reason: SECRET_REASON };
}

/** @param {string} text */
const splitSteps = (text) => text.split(/[;&|\n]+/);

/**
 * The steps of a command cut only where the shell does: the `|` of `grep -E "a|b" .env` is part of
 * the pattern. A new line always cuts, and the text of a message is left out: a script or a commit
 * that mentions a reader and a secret apart from each other does not read it.
 * @param {string} command
 */
function splitUnquotedSteps(command) {
	const text = command.replace(MESSAGE, '$1""');
	const masked = text.replace(QUOTED, (quoted) => quoted.replace(/[;&|]/g, "_"));
	let start = 0;
	return splitSteps(masked).map((step) => {
		const from = masked.indexOf(step, start);
		start = from + step.length;
		return text.slice(from, start);
	});
}

/**
 * The floor rule a command breaks, or `null`. Each step (split at `;`, `&`, `|` and new lines) is
 * judged alone; quoted text counts only for the rules that look at paths, which are often quoted.
 * Those see the command cut both ways: at every separator, for a command inside quotes
 * (`bash -c "ls; cat .env"`), and only at the unquoted ones.
 * @param {string} command
 * @param {string[]} [deniedFolders]
 */
export function findFloorRule(command, deniedFolders = []) {
	const unquotedSteps = splitSteps(command.replace(QUOTED, '""'));
	const quotedSteps = [...splitSteps(command), ...splitUnquotedSteps(command)];
	return (
		[...FLOOR_RULES, ...deniedFolders.map(createFolderRule)].find((rule) =>
			(rule.quoted ? quotedSteps : unquotedSteps).some((step) => rule.pattern.test(step.trim())),
		) ?? null
	);
}

/**
 * The hook's answer for a PreToolUse input: a `deny` with its reason, `null` to let it pass, or an
 * `ask` when the input or the settings cannot be read, so a broken hook never runs a command
 * without the floor.
 * @param {string} raw
 * @param {string} [settingsPath]
 */
export function decideFloor(raw, settingsPath = path.join(homedir(), ".claude", "settings.json")) {
	try {
		const command = JSON.parse(raw)?.tool_input?.command;
		if (typeof command !== "string") return null;
		const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
		const rule = findFloorRule(command, listDeniedFolders(settings));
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
 * stopping every call; its test shortens it with `CLAUDE_GUARD_DEADLINE_MS`.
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
