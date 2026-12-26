// Tests for the guards' log: what each guard writes when it denies or fails, that no line holds the
// command, and that a log that cannot be written changes nothing in the answer.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_BYTES, logGuardEvent, nameError } from "./guard-log.mjs";

const hooksDir = fileURLToPath(new URL("../hooks/", import.meta.url));

/** A home folder of its own, so no test writes to the real log. @param {import("node:test").TestContext} t */
function makeHome(t) {
	const home = mkdtempSync(path.join(tmpdir(), "guard-log-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	mkdirSync(path.join(home, ".claude"));
	const env = { ...process.env, HOME: home, USERPROFILE: home };
	return { home, env, log: path.join(home, ".claude", "guard-log.jsonl") };
}

/** @param {string} log */
const readLines = (log) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

/** @param {string} file @param {string} input @param {NodeJS.ProcessEnv} env */
const runGuard = (file, input, env) => spawnSync(process.execPath, [file], { input, env, encoding: "utf8" });

const DENIED = [
	{ hook: "floor-guard.mjs", command: "cat MARK/.env", rule: "secret-read" },
	{ hook: "floor-guard.mjs", command: "git push --force origin MARK", rule: "forced-push" },
	{ hook: "floor-guard.mjs", command: "cd ~ && grep -r MARK .", rule: "home-search" },
	{ hook: "block-shell-edits.mjs", command: "echo x > MARK.txt", rule: "redirection" },
	{ hook: "block-shell-edits.mjs", command: "sed -i s/a/b/ MARK.txt", rule: "in-place-edit" },
];

for (const { hook, command, rule } of DENIED) {
	test(`${hook} logs ${rule} without the command`, (t) => {
		const { env, log } = makeHome(t);
		const input = JSON.stringify({ session_id: "s1", cwd: "/work/app", tool_input: { command } });
		assert.match(runGuard(path.join(hooksDir, hook), input, env).stdout, /"deny"/);
		const lines = readLines(log);
		assert.equal(lines.length, 1);
		const { at, ...rest } = lines[0];
		assert.ok(!Number.isNaN(Date.parse(at)));
		assert.deepEqual(rest, { session: "s1", dir: "/work/app", hook, rule, kind: "denied" });
		assert.doesNotMatch(readFileSync(log, "utf8"), /MARK/);
	});
}

for (const hook of ["floor-guard.mjs", "block-shell-edits.mjs"]) {
	test(`${hook} logs nothing when the command passes`, (t) => {
		const { env, log } = makeHome(t);
		const { stdout } = runGuard(path.join(hooksDir, hook), JSON.stringify({ tool_input: { command: "git status" } }), env);
		assert.equal(stdout, "");
		assert.equal(existsSync(log), false);
	});

	test(`${hook} passes a tool without a command`, (t) => {
		assert.equal(runGuard(path.join(hooksDir, hook), JSON.stringify({ tool_input: {} }), makeHome(t).env).stdout, "");
	});

	test(`${hook} denies input it cannot read, says how to go on, and logs the kind of failure`, (t) => {
		const { env, log } = makeHome(t);
		const { stdout } = runGuard(path.join(hooksDir, hook), "MARK is not json", env);
		assert.match(stdout, /"deny"/);
		assert.match(stdout, /repeat the command/);
		assert.deepEqual(
			readLines(log).map(({ hook, kind, error }) => ({ hook, kind, error })),
			[{ hook, kind: "failed", error: "SyntaxError" }],
		);
		assert.doesNotMatch(readFileSync(log, "utf8"), /MARK/);
	});

	test(`${hook} logs that it did not finish in time`, async (t) => {
		const { env, log } = makeHome(t);
		const child = spawn(process.execPath, [path.join(hooksDir, hook)], {
			env: { ...env, CLAUDE_GUARD_DEADLINE_MS: "300" },
			stdio: ["pipe", "ignore", "ignore"],
		});
		await new Promise((resolve) => child.on("exit", resolve));
		assert.deepEqual(readLines(log).map(({ kind, error }) => ({ kind, error })), [{ kind: "failed", error: "timeout" }]);
	});

	test(`${hook} denies the same when the log cannot be written`, (t) => {
		const { env, log } = makeHome(t);
		mkdirSync(log);
		const input = JSON.stringify({ tool_input: { command: "git push --force > a.txt" } });
		const { status, stdout } = runGuard(path.join(hooksDir, hook), input, env);
		assert.equal(status, 0);
		assert.match(stdout, /"deny"/);
	});
}

test("floor-guard.mjs denies every command while the settings are broken", (t) => {
	const { home, env, log } = makeHome(t);
	writeFileSync(path.join(home, ".claude", "settings.json"), "{");
	const { stdout } = runGuard(path.join(hooksDir, "floor-guard.mjs"), JSON.stringify({ tool_input: { command: "git status" } }), env);
	assert.match(stdout, /"deny"/);
	assert.equal(readLines(log)[0].error, "SyntaxError");
});

test("starts a new log past its size, and keeps the one before", (t) => {
	const { log } = makeHome(t);
	writeFileSync(log, "x".repeat(MAX_BYTES + 1));
	logGuardEvent({ hook: "a.mjs", kind: "denied", rule: "r" }, "{}", log);
	assert.equal(readLines(log).length, 1);
	assert.equal(statSync(log.replace(".jsonl", ".1.jsonl")).size, MAX_BYTES + 1);
});

test("names an error without its message", () => {
	assert.equal(nameError(new TypeError("secret")), "TypeError");
	assert.equal(nameError(Object.assign(new Error("secret"), { code: "EACCES" })), "EACCES");
	assert.equal(nameError("secret"), "unknown");
});
