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
/**
 * The quoted text of a message option: a commit's, a pull request's or issue's, or a field of
 * `gh api` (`-f "title=…"`). A field that starts with `@` names a file.
 */
const MESSAGE = /(\s(?:(?:-[a-z]*m|--(?:message|title|body|notes))[= ]?|(?:-[fF]|--(?:raw-)?field)[= ]?(?=["'][\w[\]-]+=(?![@<]))))(?:"(?:[^"\\]|\\.)*"|'[^']*')/g;
const GIT = String.raw`\bgit\b(?:\s+-{1,2}[\w-]+(?:[= ]\S+)?)*\s+`;
// An option is not one: `find -type f`, `git log --grep`.
const READER = String.raw`(?<![\w-])(?:cat|type|more|less|head|tail|bat|nl|strings|xxd|od|base64|[efz]?grep|rg|ag|findstr|sed|awk|cut|sort|tac|rev|fold|paste|dd|diff|cmp|comm|hexdump|jq|yq|vim?|nano|certutil|Get-Content|gc|Select-String|sls|Format-Hex|ReadAll(?:Text|Lines|Bytes)|OpenRead|OpenText|StreamReader)\b`;
// A real `.env` (not an `.example`), or several (`.env*`, `.en?`), after a separator or a path
// segment (`dir\.env`, `.\.env`, `..\.env`, `~\.env`); `'\.env'`, a search pattern, does not count.
const ENV_FILE = String.raw`(?:^|[\s"'=/<]|(?<=[\w.~])\\)\.(?:env(?:\.(?!example\b)[\w-]+)*(?:\.?\*)?|en[?*]|e\*)(?=$|[\s"';|&)\x60])`;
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
// The keys and sessions other tools keep in the home folder. A project may have an `.npmrc` or a
// `.docker` of its own, with no secret.
const HOME_SECRET = String.raw`${HOME}[\\/]\.(?:railway|supabase|aws|azure|kube|cloudflared|terraform\.d|wrangler|npmrc|[._]?netrc|git-credentials|pypirc|password-store|docker[\\/]config\.json|codex[\\/]auth\.json|cargo[\\/]credentials)\b|${PROGRAM_SETTINGS}(?:gcloud|stripe|\.?wrangler)(?![\w.-])`;
const SECRET_PATH = String.raw`${EDITOR_COPY}|${SSH_FOLDER}|[\\/]\.gnupg\b|security-keys|\.credentials\.json|\bid_(?:rsa|ed25519|ecdsa)\b(?!\.pub)|${HOME_SECRET}|${TOKEN_FILE}|(?:[\\/]gh|GitHub CLI)[\\/]hosts\.yml|${ENV_FILE}`;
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
const THEN_TARGET = String.raw`[^\s"']*["']?(?:\s+-[\w=:$-]+)*?\s+(?:-Dest|(?!\d?>)[^\s|&)}#-])`;
const TARGET_FIRST = String.raw`\s(?:-t|--target-directory|-Destination)[\s=]+(?:"[^"]*"|'[^']*'|[^\s"']+)`;
const COPIER = String.raw`\b(?:cp|scp|copy|Copy-Item)(?=\s)`;
const MOVER = String.raw`\b(?:mv|Move-Item|robocopy|xcopy|rsync)(?=\s)`;
// A link gives a secret a name no rule knows; one that is still called `.env` stays guarded.
const LINKER = String.raw`\bln(?=\s(?!.*[\s/\\]\.env(?:\.[\w-]+)*["']?\s*$))`;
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
/**
 * The quoted pattern of a search: `grep -rn '.env' docs` looks for the word. It leaves the command
 * before the judgment, so it counts only when it cannot be a file: the search is the step's program,
 * every option before it is a known one that takes no other text, and no `-e`, `-f`, `--regexp` or
 * `--file`, before or after, gives the pattern instead.
 */
const SEARCH_PROGRAM = String.raw`(?<=(?:^|(?<![\\\x60])[\n;|&(])[ \t]*(?:git[ \t]+)?)(?:[efz]?grep|rg)`;
const SEARCH_OPTION = String.raw`-(?:[abchHiIlLnopqrRsSuUvwxzEFP]*[ABCm][ \t]*\d+|[abchHiIlLnopqrRsSuUvwxzEFP]+|\d+|-(?:line-number|ignore-case|recursive|files-with-matches|count|word-regexp|fixed-strings|only-matching|hidden|no-heading|(?:color|include|exclude|exclude-dir|glob)=(?:[^\s"']+|"[^"$\x60]*"|'[^']*')))`;
const PATTERN_ELSEWHERE = String.raw`(?:[^\n\\\x60]|[\\\x60][\s\S])*?\s["'\\]?-(?:[a-zA-Z0-9]*[ef]|-(?:reg|fi))`;
const SEARCH_PATTERN = new RegExp(
	String.raw`(${SEARCH_PROGRAM}(?:[ \t]+${SEARCH_OPTION})*)[ \t]+(?:"(?:[^"\\$\x60]|\\.)*"|'[^']*')(?=[ \t]+[^\s|;&>])(?!${PATTERN_ELSEWHERE})`,
	"g",
);
/** A file fed to a program: `tee x < .env`. A heredoc's `<<` is not one. */
const INPUT_FILE = /(?<!<)<\s*("[^"]*"|'[^']*'|[^\s"'<>|;&)]+)/g;
/** `cp .env{,.bak}` names the source and the target at once; `.env{.example,}` starts at the example. */
const BRACE_COPY = String.raw`\.env\{(?!\.example)[^\s}]*,`;
// Code in the command itself, what opens a file in it, and a quoted text it only compares with.
const PROGRAM = String.raw`(?<![\w.-])(?:node|bun|deno|tsx|python3?|py|ruby|perl|php)(?:\.exe)?(?=\s)`;
const INLINE_CODE = String.raw`\s(?:-[a-z]*[ecpr]|--eval|--print|eval|-)(?=[\s"']|$)`;
const OPENS_FILE = String.raw`read_?(?:file|text|bytes|lines)|createReadStream|copy_?file|cpSync|renameSync|openSync|\bopen\s*\(|\bFile\.(?:read|open)|file_get_contents|Bun\.file|\bshutil\.`;
const COMPARED_TEXT = /(?:\b(?:includes|startsWith|endsWith|indexOf|match|test|has|replace|replaceAll|split|startswith|endswith)\s*\(|[=!]==?)\s*(?:"[^"\n]*"|'[^'\n]*')/g;
// A `.env` loaded to run something is fine; printing the variables it leaves is not.
const LOADS_ENV = String.raw`(?:(?:^|[\s({])(?:source|\.)(?=\s)|--env-file(?:-if-exists)?(?=[\s=]))`;
const PRINTS_ENV = /^[\s({]*(?:env|printenv(?:\s+\w+)?|export\s+-p|declare\s+-x|set|(?:Get-ChildItem|gci|dir|ls)\s+env:\S*)[\s)}]*$/i;
/** `echo $DATABASE_URL`; `${KEY:+set}` and `${#KEY}` only say whether it is there. */
const PRINTS_SECRET_VARIABLE = /\b(?:echo|printf)\b.*\$(?:\{\w*(?:KEY|TOKEN|SECRET|PASS|_URL|DSN)\w*(?!\w|:?\+)|\w*(?:KEY|TOKEN|SECRET|PASS|_URL|DSN))/;
const KEEPS_TOKEN = /^\s*(?:export\s+|\$env:)\w+\s*=\s*["']?\$?\(\s*gh(?:\.exe)?\s+auth\s+token\b/i;
const RUNS_PRINT_ENV = String.raw`\s(?:env|printenv)(?=\s|$)|\s-(?:p|pe|-print)\s[^\n]*?process\.env|console\.\w+\(\s*(?:JSON\.stringify\(\s*)?process\.env`;
/** What an option leaves out of a copy or a list is not read; `-ErrorAction` takes a value. */
const EXCLUSION = /\s(?:--exclude(?:-dir)?[= ]|\/X[FD]\s+|(?:-not|!)\s+-\w+\s+|-(?:ErrorAction|EA)\s+)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi;
/** Options that mean it only in one program: what `zip` leaves out, and the key `ssh` signs in with. */
const PROGRAM_EXCLUSIONS = /** @type {const} */ ([
	[/(?<![\w./\\-])zip\s/, /\s-x\s+(?:"[^"]*"|'[^']*'|[^\s"']+)/g],
	[/(?<![\w./\\-])(?:ssh|scp|sftp)\s/, /\s-i\s+(?:"[^"]*"|'[^']*'|[^\s"']+)/g],
]);
const CHANGE_FOLDER = /^[\s({]*(?:cd|pushd|Set-Location|sl|Push-Location)(?:\s+(?:\/d|-(?:Literal)?Path))?\s+(.+)$/i;

/** @typedef {{ name: string, reason: string }} BrokenRule The name goes to the log: keep it stable. */
/** @typedef {BrokenRule & { pattern: RegExp, quoted?: boolean }} FloorRule */

/** @type {BrokenRule} */
const SECRET_READ = {
	name: "secret-read",
	reason: "it reads or copies a secret (a key, a token file, a real `.env` or an editor's copy of one): the user reads it, never the agent. Do not wait: `.env.example` has the names, `test -f` says whether a file exists, and `--env-file` or `source` loads it to run something. If the value matters, go on with the rest and report it.",
};
const TOKEN_REASON = "it prints a key or a session token: the user reads it, never the agent. To hand a token to a program, `GH_TOKEN=$(gh auth token) <command>` passes.";
const RETRY = "Do not wait for the user: repeat the command, one at a time and shorter.";
/** @type {BrokenRule} */
const HOME_SEARCH = {
	name: "home-search",
	reason: "`grep -r` over the whole home or `~/.claude` also prints the hidden session files: use `rg`, which skips them, or name a subfolder.",
};

/** @type {FloorRule[]} */
export const FLOOR_RULES = [
	{
		name: "forced-push",
		pattern: new RegExp(String.raw`${GIT}push\b.*?(?:\s-[a-zA-Z]*f[a-zA-Z]*\b|\s--force\b|\s--force-with-lease\b|\s--force-if-includes\b|\s\+\S)`),
		reason: "forced push: never, in any repo. Integrate the remote change and push again.",
	},
	{
		name: "hard-reset",
		pattern: new RegExp(String.raw`${GIT}reset\b.*?\s--hard\b`),
		reason: "git reset --hard discards uncommitted work: commit it, or use `git switch` or `git restore` on named paths.",
	},
	{
		name: "root-delete",
		pattern: new RegExp(String.raw`${RECURSIVE_DELETE}\s+["']?${ROOT}`, "i"),
		quoted: true,
		reason: "deleting a whole drive or the home folder: never. Name the folder to delete in full.",
	},
	{
		name: "disk-format",
		pattern: /\bformat\s+[a-z]:|\b(?:Format-Volume|Clear-Disk|Initialize-Disk)\b|\bdiskpart\b/i,
		reason: "formatting or wiping a disk is the user's, by hand.",
	},
	{
		name: "token-print",
		pattern: /\b(?:echo|printf|Write-(?:Output|Host))\b.*\$(?:env:)?(?:\{(?:env:)?(?:GH|GITHUB)_TOKEN(?!\w|:?\+)|(?:GH|GITHUB)_TOKEN\b)|\bprintenv\s+(?:GH|GITHUB)_TOKEN\b|^\$env:(?:GH|GITHUB)_TOKEN$/i,
		quoted: true,
		reason: TOKEN_REASON,
	},
	{
		name: "token-print",
		// Between quotes only a print or a shell shows it; `curl -H "… $(gh auth token)"` sends it.
		pattern: /\b(?:echo|printf|Write-(?:Output|Host))\b.*\(\s*gh(?:\.exe)?\s+auth\s+token\b|\b(?:bash|sh|zsh|pwsh|powershell)(?:\.exe)?\s(?:.*\s)?-\w*c\w*\s+["']\s*gh(?:\.exe)?\s+auth\s+token\b/i,
		quoted: true,
		reason: TOKEN_REASON,
	},
	{
		name: "token-print",
		// `GH_TOKEN=$(gh auth token) <command>` hands the token to a program and prints nothing.
		// So does keeping it in `GH_TOKEN` or `GITHUB_TOKEN`, whose print a rule above denies.
		pattern: /(?<!\b\w+=\$\(\s*(?=[^)]{0,200}\)\s+(?!(?:env|printenv|set|echo|printf)\b)\S))(?<!(?:^|\bexport\s+|\$env:)(?:GH|GITHUB)_TOKEN\s*=\s*\$?\(\s*(?=[^)]{0,200}\)\s*$))\bgh(?:\.exe)?\s+auth\s+token\b|\bgh(?:\.exe)?\s+auth\s+status\b.*\s(?:-[a-z]*t|--show-token)\b|\bgit\b.*\scredential(?:-[\w-]+)?\s+(?:fill|get)\b|\bgpg2?(?:\.exe)?\b.*\s--export-secret-(?:sub)?keys?\b|\bsecurity\s+(?:find-[\w-]+-password|dump-keychain)\b|\bsecret-tool\s+(?:lookup|search)\b/i,
		reason: TOKEN_REASON,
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
 * Whether code written in the command (`node -e`, `python -c`, a heredoc) opens a secret it names
 * between quotes. A script that opens it by itself is out of sight.
 * @param {string} command
 * @param {string} secret The pattern of a secret's path.
 */
function isReadByInlineCode(command, secret) {
	const code = command.replace(/\\(["'])/g, "$1").replace(COMPARED_TEXT, " ");
	return hasInOrder(code, PROGRAM, INLINE_CODE, OPENS_FILE) && hasInOrder(code, PROGRAM, String.raw`(?:${secret})[^\s"'\x60]*["'\x60]`);
}

/**
 * Whether a command prints its variables after loading a `.env` or keeping a session token in one.
 * @param {string[]} steps
 * @param {string} secret The pattern of a secret's path.
 */
function isLoadedAndPrinted(steps, secret) {
	const loaded = steps.findIndex((step) => KEEPS_TOKEN.test(step) || hasInOrder(step, LOADS_ENV, secret));
	if (loaded === -1) return false;
	return (
		steps.slice(loaded + 1).some((step) => PRINTS_ENV.test(step) || PRINTS_SECRET_VARIABLE.test(step)) ||
		steps.some((step) => hasInOrder(step, LOADS_ENV, secret, RUNS_PRINT_ENV))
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
	const isSecret = new RegExp(secret, "i");
	return (
		[...step.matchAll(INPUT_FILE)].some(([, file = ""]) => isSecret.test(` ${file}`)) ||
		hasInOrder(step, `${COPIER}|${MOVER}`, BRACE_COPY) ||
		hasInOrder(step, LINKER, `(?:${secret})${THEN_TARGET}`) ||
		hasInOrder(step, COPIER, `${copied}${THEN_TARGET}`) ||
		hasInOrder(step, MOVER, `${either}${THEN_TARGET}`) ||
		hasInOrder(step, `${COPIER}|${MOVER}`, TARGET_FIRST, copied) ||
		hasInOrder(step, PACKER, either) ||
		hasInOrder(step, LOOP, secret, TAKER) ||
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

/** A path that starts at a drive, the home or a variable; any other hangs from the current folder. */
const FULL_PATH = /^(?:[~$%/\\]|[a-z]:)/i;
/** A path in a command, quoted or not, but not an option; a quoted pattern of a search is not one. */
const PATH_WORD = /(?<=\s)(?:"([^"|;()^[\]\n]+)"|'([^'|;()^[\]\n]+)'|((?:\$\{\w+\})?(?!-)[^\s"'|;&<>(){}]+))(?=[\s)]|$)/g;

/**
 * A path as the shell follows it from a folder: whole, and without its `..`.
 * @param {string} folder Empty when no `cd` said it.
 * @param {string} name
 */
function resolvePath(folder, name) {
	const whole = folder === "" || FULL_PATH.test(name) ? name : `${folder}/${name}`;
	// The `\` of `Application\ Support` or of a pattern (`.*\.env`) separates nothing.
	const resolved = path.posix.normalize(whole.replace(/(?<=[\w.~}%:])\\(?! )/g, "/"));
	return resolved.length > 1 ? resolved.replace(/\/$/, "") : resolved;
}

/**
 * A pipeline with the paths that are secret from its folder written whole: after
 * `cd ~/.config/Code`, `cp -r Backups x` does not say whose `Backups` it is, and in a project that
 * name is nobody's secret.
 * @param {string} pipeline @param {string} folder @param {(path: string) => boolean} isSecret
 */
function writeSecretPaths(pipeline, folder, isSecret) {
	return pipeline.trim().replace(PATH_WORD, (text, double, single, bare) => {
		const name = double ?? single ?? bare;
		const isWhole = folder === "" || FULL_PATH.test(name);
		if (isWhole && !/[\\/]\.{0,2}[\\/]/.test(name)) return text;
		const whole = `"${resolvePath(folder, name)}"`;
		return isSecret(whole) ? whole : text;
	});
}

/**
 * Whether a pipeline searches the whole home because it runs there and names no path: `grep -r x`.
 * An `rg` after a `|` reads what it receives.
 * @param {string} pipeline @param {string} folder
 */
function isHomeSearchWithoutPath(pipeline, folder) {
	return pipeline.replace(QUOTED, '""').split("|").some((step, index) => {
		const [, program, rest = ""] = /^[\s({]*([ef]?grep|rg)(?=\s)([^<>]*)/.exec(step) ?? [];
		if (!program || (program === "rg" && index > 0)) return false;
		const isPatternInOption = /\s(?:-[a-zA-Z]*[ef]|--(?:regexp|file))(?=[\s=]|$)/.test(rest);
		const operands = rest.replace(/\s-(?:[a-zA-Z]*[ABCmefgt]\s+\S+|\S+)/g, " ").trim().split(/\s+/).filter(Boolean);
		return operands.length <= (isPatternInOption ? 0 : 1) && isHiddenHomeSearch(`${program}${rest} "${folder}"`);
	});
}

/**
 * The rule a command breaks when it takes a secret out in more than one step, from inside its
 * folder after a `cd`, or in a loop over its files; or when it searches the whole home from inside
 * it. The readers that name the secret are a rule of their own.
 * @param {string} command
 * @param {string} secret The pattern of a secret's path.
 * @returns {BrokenRule | null}
 */
function findIndirectRule(command, secret) {
	const isSecretFolder = new RegExp(secret, "i");
	const watched = new RegExp(`${secret}|${WHOLE_FOLDER}|${HOME_FOLDER}`, "i");
	// A long script repeats its paths, and most of its lines could take nothing out.
	/** @type {Map<string, boolean>} */
	const judged = new Map();
	const isWatched = (/** @type {string} */ whole) => {
		const known = judged.get(whole) ?? watched.test(` ${whole}`);
		judged.set(whole, known);
		return known;
	};
	const canTake = new RegExp(String.raw`${TAKER}|${PACKER}|${LISTER}|\b(?:ln|curl|wget|irm|iwr|Invoke-\w+|gh|git)\s|<`, "i");
	const startsTaking = new RegExp(String.raw`^[\s({]*(?:${TAKER}|${PACKER})`, "i");
	let search = null;
	for (const pipelines of splitBothWays(command, PIPELINE_END)) {
		let folder = "";
		let isLooping = false;
		for (const pipeline of pipelines) {
			if (isLooping && hasInOrder(pipeline, TAKER, String.raw`\$`)) return SECRET_READ;
			if (/^\s*done\b/.test(pipeline)) isLooping = false;
			if (hasInOrder(pipeline, String.raw`^\s*for\s+\w+\s+in\b`, secret)) isLooping = true;
			const target = CHANGE_FOLDER.exec(pipeline)?.[1]?.trim();
			if (target !== undefined) {
				folder = resolvePath(folder, target.replace(/["']/g, ""));
				continue;
			}
			if (isSecretFolder.test(folder)) {
				if (startsTaking.test(pipeline) || hasInOrder(pipeline, LISTER, OPENS_LISTED)) return SECRET_READ;
				if (hasInOrder(pipeline, LISTER, RUNS_ON_LISTED, TAKER)) return SECRET_READ;
			} else if (canTake.test(pipeline)) {
				const whole = writeSecretPaths(pipeline, folder, isWatched);
				if (whole !== pipeline.trim()) {
					if (whole.split("|").some((step) => hasInOrder(step, READER, secret)) || isIndirectSecretRead(whole, secret)) return SECRET_READ;
					if (isHiddenHomeSearch(whole)) search = HOME_SEARCH;
				}
				if (folder !== "" && isHomeSearchWithoutPath(pipeline, folder)) search = HOME_SEARCH;
			}
			if (isIndirectSecretRead(pipeline, secret)) return SECRET_READ;
		}
	}
	return search;
}

/**
 * The floor rule a command breaks, or `null`. Each step (split at `;`, `&`, `|` and new lines) is
 * judged alone; quoted text counts only for the rules that look at paths, which are often quoted.
 * @param {string} command
 * @param {string[]} [deniedFolders]
 * @returns {BrokenRule | null}
 */
export function findFloorRule(command, deniedFolders = []) {
	return judge(command.replace(SEARCH_PATTERN, '$1 ""'), deniedFolders);
}

/**
 * @param {string} command Without the patterns of its searches.
 * @param {string[]} deniedFolders
 * @returns {BrokenRule | null}
 */
function judge(command, deniedFolders) {
	const secret = [SECRET_PATH, ...deniedFolders.map(toFolderPattern)].join("|");
	const unquotedSteps = command.replace(QUOTED, '""').split(STEP_END);
	const quotedSteps = splitBothWays(command, STEP_END).flat();
	const rule = FLOOR_RULES.find(({ quoted, pattern }) =>
		(quoted ? quotedSteps : unquotedSteps).some((step) => pattern.test(step.trim())),
	);
	if (rule) return rule;
	const isRead =
		quotedSteps.some((step) => hasInOrder(step.trim(), READER, secret)) ||
		isLoadedAndPrinted(quotedSteps, secret) ||
		isReadByInlineCode(command, secret);
	if (isRead) return SECRET_READ;
	return findIndirectRule(command, secret) ?? (quotedSteps.some(isHiddenHomeSearch) ? HOME_SEARCH : null);
}

/**
 * The hook's answer for a PreToolUse input: a `deny` with its reason, or `null` to let it pass. It
 * never asks, since an agent that asks waits for the user: what cannot be read is denied, and the
 * reason says how to go on.
 * @param {string} raw
 * @param {string} [settingsPath]
 * @returns {{ decision: "deny", reason: string, rule?: string, error?: unknown } | null}
 */
export function decideFloor(raw, settingsPath = path.join(homedir(), ".claude", "settings.json")) {
	try {
		const command = JSON.parse(raw)?.tool_input?.command;
		if (typeof command !== "string") return null;
		const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
		const rule = findFloorRule(command, listDeniedFolders(settings));
		return rule && { decision: "deny", reason: rule.reason, rule: rule.name };
	} catch (error) {
		return { decision: "deny", error, reason: `it could not read the command or ~/.claude/settings.json (${String(error)}). ${RETRY}` };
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
 * How long the hook works before it denies the command and says to repeat it. The template gives it
 * `"onFailure": "block"` with a 10 s timeout, which would stop the call without saying how to go on;
 * its test shortens it with `CLAUDE_GUARD_DEADLINE_MS`.
 */
export const GUARD_DEADLINE_MS = Number(process.env.CLAUDE_GUARD_DEADLINE_MS) || 8000;

// Run as the hook, not when a test imports it; by real path, since `~/.claude/hooks` links here.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	let raw = "";
	/** @param {{ rule?: string, error?: unknown }} answer */
	const log = async ({ rule, error }) => {
		try {
			// Loaded only here: a guard whose log is missing must still deny.
			const { logGuardEvent, nameError } = await import("../tools/guard-log.mjs");
			const outcome = rule ? { kind: /** @type {const} */ ("denied"), rule } : { kind: /** @type {const} */ ("failed"), error: nameError(error) };
			logGuardEvent({ hook: "floor-guard.mjs", ...outcome }, raw);
		} catch {
			// The answer is already written.
		}
	};
	setTimeout(async () => {
		process.stdout.write(formatAnswer({ decision: "deny", reason: `it did not finish in time. ${RETRY}` }));
		await log({ error: "timeout" });
		process.exit(0);
	}, GUARD_DEADLINE_MS).unref();
	process.stdin.setEncoding("utf8");
	for await (const chunk of process.stdin) raw += chunk;
	const answer = decideFloor(raw);
	if (answer) {
		process.stdout.write(formatAnswer(answer));
		await log(answer);
	}
}
