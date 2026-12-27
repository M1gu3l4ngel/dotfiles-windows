#!/usr/bin/env node
// @ts-check
// Global PostToolUse and Stop hook: a push is not finished until its CI is green.
//
// The rule "after a push, follow the CI until green" was written and still skipped: a template
// release went out red on 2026-11-27 and nobody looked until the user did. So it is enforced:
// - PostToolUse: after a Bash or PowerShell command with `git push` of a branch, it records the
//   repository and the commit pushed, and reminds Claude to watch that run.
// - Stop: while a run that the push started is queued or running, or red with no open issue, the
//   turn does not end. A green run leaves the record, and so does a red one once a later run of its
//   branch is green; a push that started no run (its branch has no CI) leaves it too.
//
// A red CI may wait for someone else, and each block costs one more round of the model. So it stops
// holding when an open issue carries its mark, `CI red: <commit>`: the failure has an owner and is
// not lost with the session. If that issue is closed and the CI is still red, it is told once more.
//
// Only runs of the `push` event count: one started by hand or by a schedule on the same commit
// belongs to someone else.
//
// The record lives in the system's temp folder, one file per session. `stop_hook_active` avoids a
// loop: after three blocks in a row, Claude may stop until the next turn.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// GitHub creates a run 2 to 8 seconds after its push. The hook itself waits this long for one, so
// it never says that a CI runs where there is none. It must fit in the hook's timeout (60 s).
const RUN_APPEARS_MS = 30 * 1000;
const RUN_POLL_MS = 5 * 1000;
const MAX_BLOCKS = 3;
// gh asks every 3 seconds by default, and every session of the account shares one API quota.
const WATCH_COMMAND = "`gh run watch <id> -R <repo> --exit-status --interval 60`";

/**
 * @typedef {{ repo: string; sha: string; pushedAt: number; toldState?: CiState }} Push
 * @typedef {{ status: string; conclusion: string | null; workflowName: string; headBranch: string }} Run
 * @typedef {"running" | "failed" | "tracked" | "closed" | "green" | "none" | "unknown"} CiState
 *   A red CI is "failed" without an issue, "tracked" with an open one, "closed" with a closed one.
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
 * A command without the quoted texts that only mention a push, such as a commit message or a search.
 * What a shell runs (`bash -c "…"`) and the folders of `cd` and `-C` stay.
 * @param {string} command
 */
function dropQuotedMentions(command) {
	return command.replace(/(?<!\bcd\s+|-C\s+|sh\s+-c\s+)(?:"(?:\\.|[^"\\])*"|'[^']*')/g, (text) =>
		/\bpush\b/.test(text) ? '""' : text,
	);
}

/**
 * The folders where a command pushed a branch: the folder of each `git push` is the last `cd`
 * before it, or `git -C <dir>`, or the session's folder. A push that only sends tags or deletes
 * branches starts no branch CI, and one that asks for help or is a dry run sends nothing.
 * @param {string} command
 * @param {string} cwd
 * @returns {string[]}
 */
export function listPushDirs(command, cwd) {
	/** @type {string[]} */
	const dirs = [];
	let current = cwd;
	for (const part of dropQuotedMentions(command).split(/&&|;|\|\||\n/)) {
		const segment = part.trim();
		const cd = /^cd\s+("([^"]+)"|'([^']+)'|(\S+))/.exec(segment);
		if (cd) current = toNativePath(cd[2] ?? cd[3] ?? cd[4] ?? current);
		const push = /\bgit\s+(?:-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+)?push\b(.*)$/.exec(segment);
		if (!push) continue;
		// Up to a pipe or a redirection: `-n` in `| tail -n 1` is not an option of the push.
		const args = (push[4] ?? "").split(/\||\s\d?&?>/)[0];
		if (/--tags\b|\brefs\/tags\/|\s(v?\d+\.\d+\.\d+)\s*$/.test(args) && !/:/.test(args)) continue;
		if (/\s(?:--dry-run|-n|--help|-h)(?=\s|$)/.test(args) || isDeletion(args)) continue;
		const dir = push[1] ?? push[2] ?? push[3];
		dirs.push(dir ? toNativePath(dir) : current);
	}
	return [...new Set(dirs)];
}

/**
 * The state of a commit's CI from its runs.
 * @param {Run[]} runs
 * @returns {CiState}
 */
export function decideCiState(runs) {
	if (runs.length === 0) return "none";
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
 * Asks GitHub for runs; throws when it does not answer.
 * @param {string[]} args
 * @returns {Run[]}
 */
function listRuns(args) {
	return JSON.parse(runText("gh", ["run", "list", ...args], undefined));
}

/**
 * The state of the CI that a push started. Waits for its first run while GitHub may still create
 * it; "unknown" when GitHub does not answer.
 * @param {Push} push
 * @param {(args: string[]) => Run[]} list
 * @param {(ms: number) => Promise<unknown>} wait
 * @returns {Promise<CiState>}
 */
export async function waitForCiState(push, list = listRuns, wait = sleep) {
	/** @param {string[]} filters */
	const listPushRuns = (filters) =>
		list(["-R", push.repo, "--event", "push", ...filters, "--json", "status,conclusion,workflowName,headBranch"]);
	try {
		let runs = listPushRuns(["--commit", push.sha]);
		let ageMs = Date.now() - push.pushedAt;
		while (runs.length === 0 && ageMs < RUN_APPEARS_MS) {
			await wait(RUN_POLL_MS);
			ageMs += RUN_POLL_MS;
			runs = listPushRuns(["--commit", push.sha]);
		}
		return decideCiState(
			replaceSuperseded(
				runs,
				({ workflowName, headBranch }) =>
					listPushRuns(["--workflow", workflowName, "--branch", headBranch, "--limit", "1"])[0],
			),
		);
	} catch {
		return "unknown";
	}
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
				additionalContext: `Pushed ${names}. If the push started a run (\`gh run list -R <repo> --commit <sha> --event push\`), follow it now with ${WATCH_COMMAND} until it is green; a red run is fixed before any other work. The turn cannot end while it runs, or while it is red without an open issue. No run after 30 seconds: that branch has no CI to follow.`,
			},
		}),
	);
}

/** The text that an issue or its comment carries to own a red CI. @param {Push} push */
const getMark = (push) => `CI red: ${push.sha.slice(0, 7)}`;

/**
 * The states of the issues that carry a push's mark, in any repository of its owner: a team may
 * keep the tasks of several repositories in one.
 * @param {Push} push
 * @returns {{ state: string }[]}
 */
function listMarkedIssues(push) {
	const owner = push.repo.split("/")[0];
	// Without the colon, which gh takes for a filter; GitHub ignores it in the text it searches.
	const phrase = `"${getMark(push).replace(":", "")}"`;
	return JSON.parse(runText("gh", ["search", "issues", phrase, "--owner", owner, "--json", "state"], undefined));
}

/**
 * Whether a red CI has an issue; "unknown" when GitHub does not answer.
 * @param {Push} push
 * @param {(push: Push) => { state: string }[]} list
 * @returns {CiState}
 */
export function trackFailure(push, list = listMarkedIssues) {
	try {
		const issues = list(push);
		if (issues.length === 0) return "failed";
		return issues.some(({ state }) => state.toLowerCase() === "open") ? "tracked" : "closed";
	} catch {
		return "unknown";
	}
}

/**
 * The pushes that hold the turn; each keeps the state it was seen in. A running CI, or a red one
 * without an issue, holds up to `MAX_BLOCKS` times in a row; one whose issue was closed, once.
 * @param {{ push: Push; ciState: CiState }[]} open
 * @param {number} blocks
 */
export function takeAlerts(open, blocks) {
	const alerts = open.filter(({ push, ciState }) =>
		ciState === "closed"
			? push.toldState !== "closed"
			: (ciState === "running" || ciState === "failed") && blocks <= MAX_BLOCKS,
	);
	for (const { push, ciState } of open) if (ciState !== "unknown") push.toldState = ciState;
	return alerts;
}

/** What to do about a push that holds the turn. @param {Push} push @param {CiState} ciState */
function describeAlert(push, ciState) {
	if (ciState === "running") return "CI is still running, watch it";
	if (ciState === "closed") return "CI is still red and its issue is closed: run it again until green, or reopen the issue";
	return `CI is red, fix it now. If the fix depends on someone else, find or open the issue of that work and write \`${getMark(push)}\` in it or in a comment: while it is open, this CI no longer holds you`;
}

/** @param {HookInput} input */
async function checkPushes(input) {
	const state = readState(input.session_id);
	if (state.pushes.length === 0) return;
	const checked = await Promise.all(
		state.pushes.map(async (push) => {
			const ciState = await waitForCiState(push);
			return { push, ciState: ciState === "failed" ? trackFailure(push) : ciState };
		}),
	);
	const open = checked.filter(({ ciState }) => ciState !== "green" && ciState !== "none");
	state.pushes = open.map(({ push }) => push);
	if (open.length === 0) {
		rmSync(getStateFile(input.session_id), { force: true });
		return;
	}
	state.blocks = input.stop_hook_active ? state.blocks + 1 : 1;
	const alerts = takeAlerts(open, state.blocks);
	writeState(input.session_id, state);
	if (alerts.length === 0) {
		// One GitHub did not answer for stays recorded for the next turn, and does not hold this one.
		const unread = open.filter(({ ciState }) => ciState === "unknown");
		if (unread.length === 0) return;
		const names = unread.map(({ push }) => `${push.repo}@${push.sha.slice(0, 7)}`).join(", ");
		process.stdout.write(
			JSON.stringify({ systemMessage: `follow-ci: gh did not answer for ${names}; its CI is checked again when the next turn ends.` }),
		);
		return;
	}
	const lines = alerts.map(({ push, ciState }) => `${push.repo}@${push.sha.slice(0, 7)}: ${describeAlert(push, ciState)}`);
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
	if (input.hook_event_name === "Stop") await checkPushes(input);
	else recordPushes(input);
}

// Run as the hook, not when a test imports it. By real path: Claude Code runs the link in
// ~/.claude/hooks, and import.meta.url is the file it points to.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) await main();
