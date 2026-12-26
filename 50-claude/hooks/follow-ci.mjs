#!/usr/bin/env node
// @ts-check
// Global PostToolUse and Stop hook: a push is not finished until its CI is green.
//
// The rule "after a push, follow the CI until green" was written and still skipped: a template
// release went out red on 2026-11-27 and nobody looked until the user did. So it is enforced:
// - PostToolUse: after a Bash or PowerShell command with `git push` of a branch, it records the
//   repository and the commit pushed, and reminds Claude to watch that run.
// - Stop: while a recorded run is queued, running or red, the turn does not end. A green run
//   leaves the record, and so does a red one once a later run of its branch is green; a commit with
//   no run after a few minutes (a repository without CI for that branch) leaves it too.
//
// The record lives in the system's temp folder, one file per session. `stop_hook_active` avoids a
// loop: after three blocks in a row for the same commits, Claude may stop, and says why.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// GitHub lists a run seconds after the push; a longer wait only holds the turns of a branch with
// no CI.
const NO_RUN_GRACE_MS = 2 * 60 * 1000;
const MAX_BLOCKS = 3;
// gh asks every 3 seconds by default, and every session of the account shares one API quota.
const WATCH_COMMAND = "`gh run watch <id> -R <repo> --exit-status --interval 60`";

/**
 * @typedef {{ repo: string; sha: string; pushedAt: number }} Push
 * @typedef {{ status: string; conclusion: string | null; workflowName: string; headBranch: string }} Run
 * @typedef {"running" | "failed" | "green" | "none"} CiState
 */

/**
 * A Git Bash path (`/d/Dev/x`) as Windows reads it (`D:/Dev/x`); any other path as is.
 * @param {string} dir
 */
export function toNativePath(dir) {
	const drive = /^\/([a-z])(\/.*)?$/i.exec(dir);
	return drive ? `${drive[1].toUpperCase()}:${drive[2] ?? "/"}` : dir;
}

/**
 * Whether the arguments of a `git push` only delete branches: `--delete`, `-d`, or nothing but
 * `:branch` after the remote.
 * @param {string} args
 */
function isDeletion(args) {
	if (/\s(?:--delete|-[a-zA-Z]*d)(?=\s|$)/.test(args)) return true;
	const [, ...refs] = args.split(/\s+/).filter((word) => word && !word.startsWith("-"));
	return refs.length > 0 && refs.every((ref) => /^["']?:[^"']/.test(ref));
}

/**
 * The folders where a command pushed a branch: the folder of each `git push` is the last `cd`
 * before it, or `git -C <dir>`, or the session's folder. A push that only sends tags or deletes
 * branches starts no branch CI.
 * @param {string} command
 * @param {string} cwd
 * @returns {string[]}
 */
export function listPushDirs(command, cwd) {
	/** @type {string[]} */
	const dirs = [];
	let current = cwd;
	for (const part of command.split(/&&|;|\|\||\n/)) {
		const segment = part.trim();
		const cd = /^cd\s+("([^"]+)"|'([^']+)'|(\S+))/.exec(segment);
		if (cd) current = toNativePath(cd[2] ?? cd[3] ?? cd[4] ?? current);
		const push = /\bgit\s+(?:-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+)?push\b(.*)$/.exec(segment);
		if (!push) continue;
		// Up to a pipe or a redirection: `-n` in `| tail -n 1` is not an option of the push.
		const args = (push[4] ?? "").split(/\||\s\d?&?>/)[0];
		if (/--tags\b|\brefs\/tags\/|\s(v?\d+\.\d+\.\d+)\s*$/.test(args) && !/:/.test(args)) continue;
		if (/\s(?:--dry-run|-n)(?=\s|$)/.test(args) || isDeletion(args)) continue;
		const dir = push[1] ?? push[2] ?? push[3];
		dirs.push(dir ? toNativePath(dir) : current);
	}
	return [...new Set(dirs)];
}

/**
 * The state of a commit's CI from its runs; `ageMs` is the time since the push.
 * @param {Run[]} runs
 * @param {number} ageMs
 * @returns {CiState}
 */
export function decideCiState(runs, ageMs) {
	if (runs.length === 0) return ageMs > NO_RUN_GRACE_MS ? "none" : "running";
	if (runs.some((run) => run.status !== "completed")) return "running";
	return runs.some(isFailed) ? "failed" : "green";
}

/** @param {Run} run */
function isFailed(run) {
	return run.status === "completed" && !["success", "skipped", "neutral"].includes(run.conclusion ?? "");
}

/**
 * The runs of a commit, with each failed one replaced by the newest run of its workflow on its
 * branch: a red run is fixed by a later commit, and its own result never changes.
 * @param {Run[]} runs
 * @param {(run: Run) => Run | undefined} findNewestRun
 * @returns {Run[]}
 */
export function replaceSuperseded(runs, findNewestRun) {
	return runs.map((run) => (isFailed(run) ? (findNewestRun(run) ?? run) : run));
}

/**
 * @typedef {{ pushes: Push[]; blocks: number }} State
 * @typedef {{ hook_event_name?: string; session_id?: string; cwd?: string; stop_hook_active?: boolean; tool_input?: { command?: unknown } }} HookInput
 */

/** @param {string | undefined} sessionId */
function getStateFile(sessionId) {
	return path.join(tmpdir(), `claude-follow-ci-${sessionId || "default"}.json`);
}

/**
 * @param {string | undefined} sessionId
 * @returns {State}
 */
function readState(sessionId) {
	const file = getStateFile(sessionId);
	if (!existsSync(file)) return { pushes: [], blocks: 0 };
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return { pushes: [], blocks: 0 };
	}
}

/**
 * @param {string | undefined} sessionId
 * @param {State} state
 */
function writeState(sessionId, state) {
	writeFileSync(getStateFile(sessionId), JSON.stringify(state));
}

/**
 * @param {string} file
 * @param {string[]} args
 * @param {string | undefined} cwd
 */
function runText(file, args, cwd) {
	return execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/**
 * The repository and commit a folder pushed, or null when it is not a GitHub repository.
 * @param {string} dir
 * @returns {Push | null}
 */
function findPush(dir) {
	try {
		const sha = runText("git", ["rev-parse", "HEAD"], dir);
		const repo = runText("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], dir);
		return repo ? { repo, sha, pushedAt: Date.now() } : null;
	} catch {
		return null;
	}
}

/**
 * @param {string} repo
 * @param {string[]} filters
 * @returns {Run[]}
 */
function listRuns(repo, filters) {
	const fields = "status,conclusion,workflowName,headBranch";
	try {
		return JSON.parse(runText("gh", ["run", "list", "-R", repo, ...filters, "--json", fields], undefined));
	} catch {
		return [];
	}
}

/**
 * @param {Push} push
 * @returns {CiState}
 */
function getCiState(push) {
	const runs = replaceSuperseded(
		listRuns(push.repo, ["--commit", push.sha]),
		({ workflowName, headBranch }) =>
			listRuns(push.repo, ["--workflow", workflowName, "--branch", headBranch, "--limit", "1"])[0],
	);
	return decideCiState(runs, Date.now() - push.pushedAt);
}

/** @param {HookInput} input */
function recordPushes(input) {
	const command = String(input.tool_input?.command ?? "");
	if (!/\bgit\b[^\n]*\bpush\b/.test(command)) return;
	const pushes = listPushDirs(command, input.cwd ?? process.cwd())
		.map(findPush)
		.filter(/** @returns {push is Push} */ (push) => push !== null);
	if (pushes.length === 0) return;
	const state = readState(input.session_id);
	const known = new Set(state.pushes.map((push) => `${push.repo}@${push.sha}`));
	state.pushes.push(...pushes.filter((push) => !known.has(`${push.repo}@${push.sha}`)));
	state.blocks = 0;
	writeState(input.session_id, state);
	const names = pushes.map((push) => `${push.repo}@${push.sha.slice(0, 7)}`).join(", ");
	process.stdout.write(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: "PostToolUse",
				additionalContext: `Pushed ${names}. Follow its CI now with ${WATCH_COMMAND} until it is green; a red run is fixed before any other work. The turn cannot end while it runs or is red.`,
			},
		}),
	);
}

/** @param {HookInput} input */
function checkPushes(input) {
	const state = readState(input.session_id);
	if (state.pushes.length === 0) return;
	const pending = [];
	for (const push of state.pushes) {
		const ciState = getCiState(push);
		if (ciState === "running" || ciState === "failed") pending.push({ push, ciState });
	}
	state.pushes = pending.map((item) => item.push);
	if (pending.length === 0) {
		rmSync(getStateFile(input.session_id), { force: true });
		return;
	}
	state.blocks = input.stop_hook_active ? state.blocks + 1 : 1;
	writeState(input.session_id, state);
	if (state.blocks > MAX_BLOCKS) return;
	const lines = pending.map(
		({ push, ciState }) =>
			`${push.repo}@${push.sha.slice(0, 7)}: ${ciState === "failed" ? "CI is red, fix it" : "CI is still running, watch it"}`,
	);
	process.stdout.write(
		JSON.stringify({
			decision: "block",
			reason: `A push is not finished until its CI is green.\n${lines.join("\n")}\nUse ${WATCH_COMMAND}, and \`gh run view <id> -R <repo> --log-failed\` for a red one.`,
		}),
	);
}

async function main() {
	let raw = "";
	for await (const chunk of process.stdin) raw += chunk;
	const input = JSON.parse(raw || "{}");
	if (input.hook_event_name === "Stop") checkPushes(input);
	else recordPushes(input);
}

// Run as the hook, not when a test imports it. By real path: Claude Code runs the link in
// ~/.claude/hooks, and import.meta.url is the file it points to.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) await main();
