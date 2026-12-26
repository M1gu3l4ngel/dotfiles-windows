// Tests for the session sync hook: it only moves a clone when nothing local can be lost, and it
// reports a workflow by its last finished run.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decideSync, findBrainDir, hasOwnRules, listFailedWorkflows } from "./session-sync.mjs";

const hook = fileURLToPath(new URL("./session-sync.mjs", import.meta.url));
// No user or system git configuration: no signing, no hooks. Git reads /dev/null on Windows too.
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** @param {string} cwd */
const commit = (cwd) => git(cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "x");

/**
 * A folder with a project and its brain, both one commit behind their remote.
 * @param {import("node:test").TestContext} t
 */
function createBehindClones(t) {
	const root = mkdtempSync(path.join(tmpdir(), "session-sync-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const remote = path.join(root, "remote");
	git(root, "init", "-q", "-b", "main", remote);
	commit(remote);
	const [project, brain] = ["app", "brain"].map((name) => path.join(root, name));
	for (const dir of [project, brain]) git(root, "clone", "-q", remote, dir);
	commit(remote);
	const isUpdated = (/** @type {string} */ dir) => git(dir, "rev-parse", "HEAD") === git(remote, "rev-parse", "HEAD");
	const runHook = () => execFileSync(process.execPath, [hook], { env: { ...env, CLAUDE_PROJECT_DIR: project }, encoding: "utf8" });
	return { project, brain, isUpdated, runHook };
}

/** @param {string} project @param {unknown} settings */
function writeSettings(project, settings) {
	mkdirSync(path.join(project, ".claude"), { recursive: true });
	writeFileSync(path.join(project, ".claude", "settings.json"), JSON.stringify(settings));
}

test("a repo that follows the default rules is updated with its brain", (t) => {
	const { project, brain, isUpdated, runHook } = createBehindClones(t);
	assert.match(runHook(), /Repo \(main\): updated 1[\s\S]*Brain \(main\): updated 1/);
	assert.ok(isUpdated(project) && isUpdated(brain));
});

test("a repo with its own rules is not touched or reported, and its brain is updated", (t) => {
	const { project, brain, isUpdated, runHook } = createBehindClones(t);
	writeSettings(project, { claudeMdExcludes: ["**/.claude/rules/repo-defaults.md"] });
	assert.doesNotMatch(runHook(), /Repo|CI:/);
	assert.ok(!isUpdated(project) && isUpdated(brain));
});

test("a branch that follows no remote one says nothing", (t) => {
	const { project, brain, runHook } = createBehindClones(t);
	for (const dir of [project, brain]) git(dir, "switch", "-q", "-c", "local");
	assert.equal(runHook(), "");
});

test("only settings that leave out repo-defaults.md mean own rules", (t) => {
	const { project } = createBehindClones(t);
	assert.equal(hasOwnRules(project), false);
	writeSettings(project, { claudeMdExcludes: ["**/other.md"] });
	assert.equal(hasOwnRules(project), false);
	writeSettings(project, { claudeMdExcludes: ["**/.claude/rules/repo-defaults.md"] });
	assert.equal(hasOwnRules(project), true);
});

test("a clone at its remote's commit is left alone", () => {
	assert.equal(decideSync({ behind: 0, ahead: 0, dirty: false }), "none");
	assert.equal(decideSync({ behind: 0, ahead: 2, dirty: true }), "none");
});

test("a clean clone behind its remote is fast-forwarded", () => {
	assert.equal(decideSync({ behind: 2, ahead: 0, dirty: false }), "fast-forward");
});

test("a clone behind with local work is reported, never moved", () => {
	assert.equal(decideSync({ behind: 2, ahead: 0, dirty: true }), "report");
	assert.equal(decideSync({ behind: 2, ahead: 1, dirty: false }), "report");
});

test("the brain is the sibling clone, and not the brain itself", () => {
	const root = mkdtempSync(path.join(tmpdir(), "session-sync-"));
	mkdirSync(path.join(root, "brain", ".git"), { recursive: true });
	mkdirSync(path.join(root, "core"));
	assert.equal(findBrainDir(path.join(root, "core")), path.join(root, "brain"));
	assert.equal(findBrainDir(path.join(root, "brain")), null);
});

test("a project with no brain next to it gets nothing", () => {
	const root = mkdtempSync(path.join(tmpdir(), "session-sync-"));
	mkdirSync(path.join(root, "app"));
	assert.equal(findBrainDir(path.join(root, "app")), null);
});

/** @param {string} workflowName @param {string} conclusion @param {string} [status] */
const runOf = (workflowName, conclusion, status = "completed") => ({ workflowName, conclusion, status, url: `u/${workflowName}/${conclusion}` });

test("a workflow is judged by its newest finished run", () => {
	const failed = listFailedWorkflows([runOf("CI", "success"), runOf("CI", "failure"), runOf("Presets", "cancelled"), runOf("Presets", "success")]);
	assert.deepEqual(failed.map((run) => run.workflowName), ["Presets"]);
});

test("a run still going does not hide the last finished one", () => {
	const failed = listFailedWorkflows([runOf("CI", "", "in_progress"), runOf("CI", "failure")]);
	assert.deepEqual(failed.map((run) => run.conclusion), ["failure"]);
});

test("skipped and neutral runs are not failures", () => {
	assert.deepEqual(listFailedWorkflows([runOf("A", "skipped"), runOf("B", "neutral")]), []);
});
