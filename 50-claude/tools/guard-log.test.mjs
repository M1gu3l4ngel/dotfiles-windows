// Tests for the guard's log: what the guard writes when it denies or fails, that no line holds the
// command, and that a log that cannot be written changes nothing in the answer.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_BYTES, logGuardEvent, nameError } from "./guard-log.mjs";

const guard = fileURLToPath(new URL("../hooks/floor-guard.mjs", import.meta.url));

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

/** @param {string} input @param {NodeJS.ProcessEnv} env */
const runGuard = (input, env) => spawnSync(process.execPath, [guard], { input, env, encoding: "utf8" });

const DENIED = [
	{ command: "cat MARK/.env", rule: "secret-read" },
	{ command: "git push --force origin MARK", rule: "forced-push" },
	{ command: "cd ~ && grep -r MARK .", rule: "home-search" },
	{ command: "echo x > MARK.txt", rule: "redirection" },
	{ command: "sed -i s/a/b/ MARK.txt", rule: "in-place-edit" },
];

for (const { command, rule } of DENIED) {
	test(`logs ${rule} without the command`, (t) => {
		const { env, log } = makeHome(t);
		const input = JSON.stringify({ session_id: "s1", cwd: "/work/app", tool_input: { command } });
		assert.match(runGuard(input, env).stdout, /"deny"/);
		const lines = readLines(log);
		assert.equal(lines.length, 1);
		const { at, ...rest } = lines[0];
		assert.ok(!Number.isNaN(Date.parse(at)));
		assert.deepEqual(rest, { session: "s1", dir: "/work/app", hook: "floor-guard.mjs", rule, kind: "denied" });
		assert.doesNotMatch(readFileSync(log, "utf8"), /MARK/);
	});
}

test("logs nothing when the command passes", (t) => {
	const { env, log } = makeHome(t);
	assert.equal(runGuard(JSON.stringify({ tool_input: { command: "git status" } }), env).stdout, "");
	assert.equal(existsSync(log), false);
});

test("the guard passes a tool without a command", (t) => {
	assert.equal(runGuard(JSON.stringify({ tool_input: {} }), makeHome(t).env).stdout, "");
});

test("the guard denies input it cannot read, says how to go on, and logs the kind of failure", (t) => {
	const { env, log } = makeHome(t);
	const { stdout } = runGuard("MARK is not json", env);
	assert.match(stdout, /"deny"/);
	assert.match(stdout, /repeat the command/);
	assert.deepEqual(
		readLines(log).map(({ hook, kind, error }) => ({ hook, kind, error })),
		[{ hook: "floor-guard.mjs", kind: "failed", error: "SyntaxError" }],
	);
	assert.doesNotMatch(readFileSync(log, "utf8"), /MARK/);
});

test("logs that the guard did not finish in time", async (t) => {
	const { env, log } = makeHome(t);
	const child = spawn(process.execPath, [guard], {
		env: { ...env, CLAUDE_GUARD_DEADLINE_MS: "300" },
		stdio: ["pipe", "ignore", "ignore"],
	});
	await new Promise((resolve) => child.on("exit", resolve));
	assert.deepEqual(readLines(log).map(({ kind, error }) => ({ kind, error })), [{ kind: "failed", error: "timeout" }]);
});

test("the guard denies the same when the log cannot be written", (t) => {
	const { env, log } = makeHome(t);
	mkdirSync(log);
	const { status, stdout } = runGuard(JSON.stringify({ tool_input: { command: "git push --force" } }), env);
	assert.equal(status, 0);
	assert.match(stdout, /"deny"/);
});

test("the guard denies every command while the settings are broken", (t) => {
	const { home, env, log } = makeHome(t);
	writeFileSync(path.join(home, ".claude", "settings.json"), "{");
	assert.match(runGuard(JSON.stringify({ tool_input: { command: "git status" } }), env).stdout, /"deny"/);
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
