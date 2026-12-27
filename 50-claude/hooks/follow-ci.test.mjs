// Tests for the follow-ci hook: which commands pushed a branch and from where, and when a commit's
// CI lets the turn end.

import assert from "node:assert/strict";
import { test } from "node:test";
import { decideCiState, listPushDirs, replaceSuperseded, takeAlerts, toNativePath, trackFailure, waitForCiState } from "./follow-ci.mjs";

test("a Git Bash path is read as a Windows path", () => {
	assert.equal(toNativePath("/d/Dev/projects/core"), "D:/Dev/projects/core");
	assert.equal(toNativePath("C:/Users/x"), "C:/Users/x");
});

test("a push is attributed to the folder of the last cd before it", () => {
	assert.deepEqual(listPushDirs("cd /d/Dev/brain && git commit -m x && git push -q origin main", "C:/x"), [
		"D:/Dev/brain",
	]);
	assert.deepEqual(listPushDirs("git push origin staging", "D:/Dev/core"), ["D:/Dev/core"]);
	assert.deepEqual(listPushDirs('git -C "D:/Dev/core" push origin staging', "C:/x"), ["D:/Dev/core"]);
});

test("a push of tags only, or a dry run, starts no branch CI", () => {
	assert.deepEqual(listPushDirs("git push -q origin v0.3.2", "D:/x"), []);
	assert.deepEqual(listPushDirs("git push --tags", "D:/x"), []);
	assert.deepEqual(listPushDirs("git push --dry-run origin main", "D:/x"), []);
	assert.deepEqual(listPushDirs("git push -n origin main", "D:/x"), []);
});

test("asking for the help of git push is not a push", () => {
	for (const args of ["--help", "-h", "--help 2>&1 | head -20", "origin main -h"]) {
		assert.deepEqual(listPushDirs(`git push ${args}`, "D:/x"), [], args);
	}
	assert.deepEqual(listPushDirs("git push origin fix-h", "D:/x"), ["D:/x"]);
});

test("a quoted text that mentions git push is not a push", () => {
	const mentions = [
		'git commit -m "fix: x" -m "- Explain git push origin main.\n- git push is grouped."',
		"grep -rn 'git push origin' docs",
		'git log --grep="git push" && git status',
		"git commit -m \"$(cat <<'EOF'\nfix: x\n\ngit push origin main\nEOF\n)\"",
	];
	for (const command of mentions) assert.deepEqual(listPushDirs(command, "D:/x"), [], command);
	const pushes = [
		'git commit -m "say git push" && git push origin main',
		'git commit -m "don\'t" && git push origin \'main\'',
		'bash -c "git push origin main"',
		"timeout 60 git push origin main",
	];
	for (const command of pushes) assert.deepEqual(listPushDirs(command, "D:/x"), ["D:/x"], command);
	assert.deepEqual(listPushDirs('cd "D:/push here" && git push', "C:/x"), ["D:/push here"]);
	assert.deepEqual(listPushDirs('git -C "D:/push here" push', "C:/x"), ["D:/push here"]);
});

test("deleting a branch starts no CI, unless the same push sends another", () => {
	for (const args of ["origin --delete old", "--delete origin old", "-d origin old", "-qd origin a b", "origin :old", "origin ':old' :b 2>&1"]) {
		assert.deepEqual(listPushDirs(`git push ${args}`, "D:/x"), [], args);
	}
	assert.deepEqual(listPushDirs("git push origin main :old", "D:/x"), ["D:/x"]);
	assert.deepEqual(listPushDirs("git push origin HEAD:main", "D:/x"), ["D:/x"]);
	assert.deepEqual(listPushDirs("git push origin plan-d", "D:/x"), ["D:/x"]);
	assert.deepEqual(listPushDirs("git push", "D:/x"), ["D:/x"]);
});

test("the options of a command after a pipe are not the push's", () => {
	assert.deepEqual(listPushDirs("git push origin main 2>&1 | tail -n 1", "D:/x"), ["D:/x"]);
	assert.deepEqual(listPushDirs("git push origin main | cut -d x", "D:/x"), ["D:/x"]);
	assert.deepEqual(listPushDirs("git push origin v0.3.2 2>&1 | tail -1", "D:/x"), []);
});

test("a branch whose name ends in -n is a push, and the folder of -C may be in single quotes", () => {
	assert.deepEqual(listPushDirs("git push origin plan-n", "D:/x"), ["D:/x"]);
	assert.deepEqual(listPushDirs("git -C 'D:/My repo' push origin main", "C:/x"), ["D:/My repo"]);
});

test("both pushes of a release count once, by their branch", () => {
	assert.deepEqual(
		listPushDirs("cd /d/Dev/t && git push -q origin main && git push -q origin v0.3.2", "C:/x"),
		["D:/Dev/t"],
	);
});

test("the turn waits while a run is queued or running", () => {
	for (const status of ["queued", "in_progress"]) {
		assert.equal(decideCiState([{ status, conclusion: null, name: "CI" }]), "running");
	}
});

test("a red run blocks, a green or skipped one lets the turn end", () => {
	const run = (conclusion) => ({ status: "completed", conclusion, name: "CI" });
	assert.equal(decideCiState([run("success"), run("failure")]), "failed");
	assert.equal(decideCiState([run("success"), run("skipped")]), "green");
});

test("a red run counts as the newest run of its workflow on its branch", () => {
	const run = (status, conclusion) => ({ status, conclusion, workflowName: "CI", headBranch: "main" });
	const red = run("completed", "failure");
	const stateWith = (newest) => decideCiState(replaceSuperseded([red], () => newest));
	assert.equal(stateWith(run("completed", "success")), "green");
	assert.equal(stateWith(run("in_progress", null)), "running");
	assert.equal(stateWith(red), "failed");
	assert.equal(stateWith(undefined), "failed");
});

test("a green run is not looked up again", () => {
	const green = { status: "completed", conclusion: "success", workflowName: "CI", headBranch: "main" };
	const lookUp = () => assert.fail("looked up a green run");
	assert.deepEqual(replaceSuperseded([green], lookUp), [green]);
});

/**
 * The state of a push made now, with GitHub's answers in order (the last one repeats) and no real
 * wait; returns also what was asked and how long it would have waited.
 * @param {(any[] | Error)[]} answers
 */
async function followPush(answers) {
	/** @type {string[][]} */
	const asked = [];
	let waitedMs = 0;
	const list = (/** @type {string[]} */ args) => {
		const answer = answers[Math.min(asked.length, answers.length - 1)];
		asked.push(args);
		if (answer instanceof Error) throw answer;
		return answer;
	};
	const wait = async (/** @type {number} */ ms) => void (waitedMs += ms);
	const state = await waitForCiState({ repo: "o/r", sha: "abc", pushedAt: Date.now() }, list, wait);
	return { state, asked, waitedMs };
}

const pushRun = (/** @type {string} */ status, /** @type {string | null} */ conclusion) => ({
	status,
	conclusion,
	workflowName: "CI",
	headBranch: "main",
});

test("only the runs of the push event count, also when looking for a newer one", async () => {
	const { state, asked } = await followPush([[pushRun("completed", "failure")], [pushRun("completed", "success")]]);
	assert.equal(state, "green");
	assert.equal(asked.length, 2);
	for (const args of asked) assert.equal(args[args.indexOf("--event") + 1], "push");
});

test("a push that starts no run lets the turn end, after the time GitHub may take to create one", async () => {
	const { state, waitedMs } = await followPush([[]]);
	assert.equal(state, "none");
	assert.ok(waitedMs >= 25_000 && waitedMs <= 35_000, `waited ${waitedMs} ms`);
});

test("a run that appears seconds after the push is followed", async () => {
	const { state, waitedMs } = await followPush([[], [pushRun("queued", null)]]);
	assert.equal(state, "running");
	assert.ok(waitedMs < 10_000, `waited ${waitedMs} ms`);
});

/** Which of the states of one push, seen at the end of one turn after another, hold it. @param {any[]} states */
function listHeld(states) {
	/** @type {any} */
	let push = { repo: "o/r", sha: "abc", pushedAt: 0 };
	return states.map((ciState) => {
		const held = takeAlerts([{ push, ciState }], 1).length > 0;
		// The record goes through a file between two turns.
		push = JSON.parse(JSON.stringify(push));
		return held;
	});
}

test("a red CI holds every turn until an open issue owns it", () => {
	assert.deepEqual(listHeld(["failed", "failed", "tracked", "tracked"]), [true, true, false, false]);
	assert.deepEqual(listHeld(["tracked", "running", "failed"]), [false, true, true]);
});

test("a red CI whose issue is closed holds once more, and again if the issue was reopened", () => {
	assert.deepEqual(listHeld(["tracked", "closed", "closed"]), [false, true, false]);
	assert.deepEqual(listHeld(["closed", "unknown", "closed"]), [true, false, false]);
	assert.deepEqual(listHeld(["closed", "tracked", "closed"]), [true, false, true]);
});

test("a red CI with an issue does not hide that of another commit", () => {
	const push = (/** @type {string} */ sha) => ({ repo: "o/r", sha, pushedAt: 0 });
	const alerts = takeAlerts([{ push: push("abc"), ciState: "tracked" }, { push: push("def"), ciState: "failed" }], 1);
	assert.deepEqual(alerts.map(({ push: { sha } }) => sha), ["def"]);
});

test("a running or red CI holds up to three times in a row", () => {
	const push = { repo: "o/r", sha: "abc", pushedAt: 0 };
	for (const ciState of /** @type {const} */ (["running", "failed"])) {
		assert.deepEqual([1, 2, 3, 4].map((blocks) => takeAlerts([{ push, ciState }], blocks).length), [1, 1, 1, 0], ciState);
	}
});

test("only an open issue with the mark owns a red CI", () => {
	const push = { repo: "o/r", sha: "abcdef0123", pushedAt: 0 };
	const track = (/** @type {string[]} */ ...states) => trackFailure(push, () => states.map((state) => ({ state })));
	assert.equal(track(), "failed");
	assert.equal(track("open"), "tracked");
	assert.equal(track("closed", "open"), "tracked");
	assert.equal(track("closed"), "closed");
	const offline = () => { throw new Error("offline"); };
	assert.equal(trackFailure(push, offline), "unknown");
});

test("GitHub not answering is not taken for a branch without CI", async () => {
	assert.equal((await followPush([new Error("offline")])).state, "unknown");
});
