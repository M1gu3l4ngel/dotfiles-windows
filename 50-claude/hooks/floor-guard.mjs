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
// An option is not one: `find -type f`, `git log --grep`.
const READER = String.raw`(?<![\w-])(?:cat|type|more|less|head|tail|bat|nl|strings|xxd|od|base64|grep|rg|sed|awk|cut|sort|certutil|Get-Content|gc|Select-String|sls|Format-Hex)\b`;
// A real `.env` (not an `.example`), or several (`.env*`), after a separator or a path segment
// (`dir\.env`, `.\.env`, `..\.env`, `~\.env`); `'\.env'`, a search pattern, does not count.
const ENV_FILE = String.raw`(?:^|[\s"'=/<]|(?<=[\w.~])\\)\.env(?:\.(?!example\b)[\w-]+)*(?:\.?\*)?(?=$|[\s"';|&)\x60])`;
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
// The folder itself or something in it; `'\.ssh'`, a search pattern, does not count.
const SSH_FOLDER = String.raw`(?:\/|(?<=[\w.~}%])\\)\.ssh(?=[\\/"'\s)]|$)|(?:^|[\s"'=])\.ssh[\\/]`;
const SECRET_PATH = String.raw`${EDITOR_COPY}|${SSH_FOLDER}|[\\/]\.gnupg\b|security-keys|\.credentials\.json|\bid_(?:rsa|ed25519|ecdsa)\b(?!\.pub)|${HOME}[\\/]\.(?:railway|supabase)\b|${TOKEN_FILE}|(?:[\\/]gh|GitHub CLI)[\\/]hosts\.yml|${ENV_FILE}`;
// The root of a drive or the home folder, alone or with a trailing slash or `*`.
const ROOT = String.raw`(?:[a-zA-Z]:|\/(?:mnt\/)?[a-zA-Z]?|~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)[\\/]?\*?(?=$|[\s"'])`;
const RECURSIVE_DELETE = String.raw`(?:\brm\s+(?:-\S+\s+)*-[a-zA-Z]*[rR]\S*(?:\s+-\S+)*|\bRemove-Item\b(?=[^\n]*-Recurse)[^\n]*?|\b(?:rd|rmdir)(?=((?:\s+\/[sq])+))\1)`;

// A folder that holds secrets among other things: the programs' settings, or the editor's own in
// them. A file named inside it, such as the editor's `settings.json`, is free.
const SETTINGS_FOLDER = String.raw`(?:${HOME}[\\/](?:\.config|AppData(?:[\\/]Roaming)?|Library(?:[\\/]Application\\? Support)?)|\$env:APPDATA|\$\{?APPDATA\}?|%APPDATA%)["']?`;
const WHOLE_FOLDER = String.raw`${SETTINGS_FOLDER}(?:[\\/]${EDITOR}(?:[\\/]User)?)?[\\/]?\*?(?=["']?(?:[\s)]|$))`;
// The home, or Claude's folder in it, whole: agents search there daily, and `rg` skips the hidden
// files, where the sessions are. `grep -r` does not, so only that one is denied. It counts from the
// start of a path: a project has a `src/users/list.ts`, and the `~` that ends a text is not one.
const HOME_FOLDER = String.raw`(?<=[\s"'=])(?:(?<!\s)~|~(?!["'])|\$HOME|\$\{HOME\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|(?:[a-z]:|\/(?:mnt\/)?[a-z])?[\\/](?:Users|home)[\\/][^\\/"'\s]+)["']?(?:[\\/]\.claude)?["']?[\\/]?(?=["']?(?:[\s)]|$))`;
const SEARCHES_CONTENT = /\s(?:-[a-z]*r[a-z]*|--(?:dereference-)?recursive)(?=\s|$)/i;
const SEARCHES_HIDDEN = /\s(?:--hidden|--no-ignore|-[a-z]*u[a-z]*|-\.)(?=\s|$)/;
// A secret as the source of a copy: another argument follows it, or the target went first. As the
// target, `cp .env.example .env`, nothing leaves.
const THEN_TARGET = String.raw`[^\s"']*["']?(?:\s+-[\w=-]+)*?\s+(?:-Dest|(?!\d?>)[^\s|&)}#-])`;
const TARGET_FIRST = String.raw`\s(?:-t|--target-directory|-Destination)[\s=]+(?:"[^"]*"|'[^']*'|[^\s"']+)`;
const COPIER = String.raw`\b(?:cp|scp|copy|Copy-Item)(?=\s)`;
const MOVER = String.raw`\b(?:mv|Move-Item|robocopy|xcopy|rsync)(?=\s)`;
const TAKER = String.raw`${READER}|${COPIER}|${MOVER}`;
// `tar` whose first option has an `x` or a `t` takes files out or lists them.
const PACKER = String.raw`\btar(?=\s+(?!-{0,2}[a-z]*[xt][a-z]*\s))|\b(?:zip|Compress-Archive)(?=\s)|\b7z\s+a(?=\s)`;
const LISTER = String.raw`\b(?:Get-ChildItem|gci|dir|ls|Get-Item|gi|find|fd)(?=\s)`;
// What opens the files a list hands it: directly, or by running a reader on each one.
// `ls ~/.ssh | grep x` only reads their names.
const OPENS_LISTED = String.raw`\|\s*(?:Get-Content|gc|cat|type|Select-String|sls|Copy-Item|Move-Item|Format-Hex|Compress-Archive)\b`;
const RUNS_ON_LISTED = String.raw`\|\s*(?:xargs|ForEach-Object|foreach|%)(?=[\s{])|\s-(?:exec|execdir|ok)(?=\s)`;
// A list of public keys, or of GPG's settings to find out why a signature fails, has no secret.
const LISTS_PUBLIC = /\s-(?:Filter|Include|i?name)\s+["']?(?:\*\.pub|gpg(?:-agent)?\.conf)\b/i;
const LISTS_BY_NAME = /\s-(?:Filter|Include|i?name|i?path)\s/i;
/** A filter by name; `'*'` and an exclusion, `'!dist'`, leave the secrets in. */
const SEARCHES_BY_NAME = /\s(?:--files\b|(?:-g|--glob|--include|-t|--type)[\s=]*(?!["']?(?:\*+["']?(?:\s|$)|!))["'\w*.])/;
const IS_RECURSIVE = /\s(?:-[a-z]*[ra][a-z]*|--recursive|--archive)(?=\s|$)/i;
// What sends a file, and the options that name it: `curl -F f=@.env`, `gh issue create --body-file`.
const SENDER = /\b(?:curl|wget|Invoke-RestMethod|irm|Invoke-WebRequest|iwr)\s/i;
const SENT_FILE = /(?:@|=<|\s-T[\s=]*|\s(?:--upload-file|--post-file|--body-file|-InFile)[\s=]+)("[^"]*"|'[^']*'|[^\s"',;]+)/gi;
const PUBLISHER = /\bgh\s|\bgit\s[^\n]*?\b(?:commit|tag)\s/;
const PUBLISHED_FILE = /\s(?:-F|-f|--field|--file|--env-file|--body-file|--notes-file|--input)[\s=]*("[^"]*"|'[^']*'|[^\s"',;]+)/g;
const UPLOAD = String.raw`\bgh\s+(?:gist\s+(?:create|edit)|release\s+(?:create|upload))\b`;
const LOOP = String.raw`\bfor(?:each)?\s*\(?\s*\$?\w+\s+in\b`;
/** What an option leaves out of a copy or a list is not read; `-ErrorAction` takes a value. */
const EXCLUSION = /\s(?:--exclude(?:-dir)?[= ]|\/X[FD]\s+|(?:-not|!)\s+-\w+\s+|-(?:ErrorAction|EA)\s+)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi;
/** Options that mean it only in one program: what `zip` leaves out, and the key `ssh` signs in with. */
const PROGRAM_EXCLUSIONS = /** @type {const} */ ([
	[/(?<![\w./\\-])zip\s/, /\s-x\s+(?:"[^"]*"|'[^']*'|[^\s"']+)/g],
	[/(?<![\w./\\-])(?:ssh|scp|sftp)\s/, /\s-i\s+(?:"[^"]*"|'[^']*'|[^\s"']+)/g],
]);
const CHANGE_FOLDER = /^[\s({]*(?:cd|pushd|Set-Location|sl|Push-Location)(?:\s+(?:\/d|-(?:Literal)?Path))?\s+(.+)$/i;

/** @typedef {{ pattern: RegExp, quoted?: boolean, reason: string }} FloorRule */

const SECRET_REASON = "it reads or copies a secret (a key, a token file, a real `.env` or an editor's copy of one): the user reads it, never the agent.";
const SEARCH_REASON = "`grep -r` over the whole home or `~/.claude` also prints the hidden session files: use `rg`, which skips them, or name a subfolder.";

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
 * A folder as a path names it: after a separator, or first in a relative path. The bare word is not
 * a path, so a search for it passes.
 * @param {string} folder
 */
function toFolderPattern(folder) {
	const name = folder.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("/", String.raw`[\\/]`);
	return String.raw`[\\/]${name}(?=[\\/"'\s)]|$)|(?:^|[\s"'=])${name}[\\/]`;
}

const STEP_END = /[;&|\n]+/;
/** A pipeline keeps its `|`; `2>&1` does not end it, and a line that ends in `|` goes on. */
const PIPELINE_END = /;|(?<!>)&+|\|\||(?<!\|\s*)\n/;

/**
 * The parts of a command, cut both ways: at every separator, for a command inside quotes
 * (`bash -c "ls; cat .env"`), and only where the shell does, since the `|` of
 * `grep -E "a|b" .env` is part of the pattern. A new line always cuts. The text of a message is left
 * out, since a commit that mentions a secret does not read it; the first cut keeps the one that may
 * run a command, `-m "$(cat .env)"`.
 * @param {string} command
 * @param {RegExp} end
 */
function splitBothWays(command, end) {
	const program = command.search(/\b(?:git|gh)\b/);
	const dropMessages = (/** @type {RegExp} */ kept) =>
		command.replace(MESSAGE, (whole, option, offset) =>
			program === -1 || offset < program || (whole.endsWith('"') && kept.test(whole)) ? whole : `${option}""`,
		);
	const plain = dropMessages(/\$\(|`/);
	const text = dropMessages(/(?!)/);
	const masked = text.replace(QUOTED, (quoted) => quoted.replace(/[;&|]/g, "_"));
	let start = 0;
	const unquoted = masked.split(end).map((part) => {
		const from = masked.indexOf(part, start);
		start = from + part.length;
		return text.slice(from, start);
	});
	return [plain.split(end), unquoted];
}

/**
 * Whether the patterns match one after another. Each is searched once from where the last one ended,
 * so a long command takes no longer than its length: a single `a.*?b.*?c` retries every start.
 * @param {string} text
 * @param {string[]} patterns
 */
function hasInOrder(text, ...patterns) {
	let from = 0;
	return patterns.every((source) => {
		const pattern = new RegExp(source, "gi");
		pattern.lastIndex = from;
		const isFound = pattern.test(text);
		from = pattern.lastIndex;
		return isFound;
	});
}

/**
 * A pipeline without what its options leave out.
 * @param {string} pipeline
 */
function dropExclusions(pipeline) {
	let step = pipeline.replace(EXCLUSION, " ");
	for (const [program, option] of PROGRAM_EXCLUSIONS) {
		const start = step.search(program);
		if (start !== -1) step = step.slice(0, start) + step.slice(start).replace(option, " ");
	}
	return step.trim();
}

/**
 * Whether a command sends a file that is a secret: only the options that name a file count, since a
 * text may mention one.
 * @param {string} step
 * @param {string} secret The pattern of a secret's path.
 */
function isSecretSent(step, secret) {
	const isSecret = new RegExp(secret, "i");
	const options = [SENDER.test(step) ? SENT_FILE : null, PUBLISHER.test(step) ? PUBLISHED_FILE : null];
	const files = options.flatMap((option) => (option ? [...step.matchAll(option)] : []));
	// `-f "body=<text>"` is a text; only `body=@<file>` reads a file.
	const isText = (/** @type {string} */ value) => /^["']?[\w[\]-]+=["']?(?![@<])/.test(value);
	return (
		hasInOrder(step, UPLOAD, secret) ||
		files.some(([, file = ""]) => !isText(file) && isSecret.test(` ${file.split("@").pop()}`))
	);
}

/**
 * Whether a pipeline takes a secret out without naming it to a reader: a copy, a move, a package or
 * an upload, a list whose files the next command opens, or a search of a whole folder that holds one.
 * @param {string} pipeline
 * @param {string} secret The pattern of a secret's path.
 */
function isIndirectSecretRead(pipeline, secret) {
	const step = dropExclusions(pipeline);
	const either = `(?:${secret}|${WHOLE_FOLDER})`;
	const copied = IS_RECURSIVE.test(step) ? either : `(?:${secret})`;
	const listed = LISTS_BY_NAME.test(step) ? secret : either;
	const search = SEARCHES_CONTENT.test(step) ? String.raw`\b(?:rg|[ef]?grep)(?=\s)` : String.raw`\brg(?=\s)`;
	return (
		hasInOrder(step, COPIER, `${copied}${THEN_TARGET}`) ||
		hasInOrder(step, MOVER, `${either}${THEN_TARGET}`) ||
		hasInOrder(step, `${COPIER}|${MOVER}`, TARGET_FIRST, copied) ||
		hasInOrder(step, PACKER, either) ||
		hasInOrder(step, LOOP, secret, TAKER) ||
		hasInOrder(step, String.raw`\bdone\s*(?=<)`, secret) ||
		(!LISTS_PUBLIC.test(step) &&
			(hasInOrder(step, LISTER, listed, OPENS_LISTED) || hasInOrder(step, LISTER, listed, RUNS_ON_LISTED, TAKER))) ||
		(!SEARCHES_BY_NAME.test(step) && hasInOrder(step, search, WHOLE_FOLDER)) ||
		isSecretSent(step, secret)
	);
}

/**
 * Whether a step searches the content of the whole home, or of `~/.claude`, hidden files included.
 * @param {string} step
 */
function isHiddenHomeSearch(step) {
	if (SEARCHES_BY_NAME.test(step)) return false;
	return (
		(SEARCHES_CONTENT.test(step) && hasInOrder(step, String.raw`\b[ef]?grep(?=\s)`, HOME_FOLDER)) ||
		(SEARCHES_HIDDEN.test(step) && hasInOrder(step, String.raw`\brg(?=\s)`, HOME_FOLDER))
	);
}

/**
 * Whether a command takes a secret out in more than one step, from inside its folder after a `cd`,
 * or in a loop over its files. The readers that name the secret are a rule of their own.
 * @param {string} command
 * @param {string} secret The pattern of a secret's path.
 */
function hasIndirectSecretRead(command, secret) {
	const isSecretFolder = new RegExp(secret, "i");
	const isWholeFolder = new RegExp(String.raw`^["']?${WHOLE_FOLDER}["']?$`, "i");
	const startsTaking = new RegExp(String.raw`^[\s({]*(?:${TAKER}|${PACKER})`, "i");
	return splitBothWays(command, PIPELINE_END).some((pipelines) => {
		let folder = "";
		let isLooping = false;
		return pipelines.some((pipeline) => {
			if (isLooping && hasInOrder(pipeline, TAKER, String.raw`\$`)) return true;
			if (/^\s*done\b/.test(pipeline)) isLooping = false;
			if (hasInOrder(pipeline, String.raw`^\s*for\s+\w+\s+in\b`, secret)) isLooping = true;
			const target = CHANGE_FOLDER.exec(pipeline)?.[1]?.trim();
			if (target !== undefined) {
				folder = target;
				return false;
			}
			if (isSecretFolder.test(folder)) {
				if (startsTaking.test(pipeline) || hasInOrder(pipeline, LISTER, OPENS_LISTED)) return true;
				if (hasInOrder(pipeline, LISTER, RUNS_ON_LISTED, TAKER)) return true;
			}
			if (isWholeFolder.test(folder) && hasInOrder(pipeline, READER, String.raw`[\s"'\\/](?:History|Backups)[\\/]`)) return true;
			return isIndirectSecretRead(pipeline, secret);
		});
	});
}

/**
 * The floor rule a command breaks, or `null`. Each step (split at `;`, `&`, `|` and new lines) is
 * judged alone; quoted text counts only for the rules that look at paths, which are often quoted.
 * @param {string} command
 * @param {string[]} [deniedFolders]
 * @returns {{ reason: string } | null}
 */
export function findFloorRule(command, deniedFolders = []) {
	const secret = [SECRET_PATH, ...deniedFolders.map(toFolderPattern)].join("|");
	const unquotedSteps = command.replace(QUOTED, '""').split(STEP_END);
	const quotedSteps = splitBothWays(command, STEP_END).flat();
	const rule = FLOOR_RULES.find(({ quoted, pattern }) =>
		(quoted ? quotedSteps : unquotedSteps).some((step) => pattern.test(step.trim())),
	);
	if (rule) return rule;
	const isRead = quotedSteps.some((step) => hasInOrder(step.trim(), READER, secret)) || hasIndirectSecretRead(command, secret);
	if (isRead) return { reason: SECRET_REASON };
	return quotedSteps.some(isHiddenHomeSearch) ? { reason: SEARCH_REASON } : null;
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
