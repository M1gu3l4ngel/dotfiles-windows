// Tests for how the command guard fails: the template makes a broken guard stop the call, and one
// that only runs slow denies it before its timeout and says to repeat it. It never asks: an agent
// that asks waits for the user.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Runs the guard with its stdin left open, as a hook whose input never arrives, and returns what it
 * printed and how long it took.
 */
function runStalledGuard() {
	const file = fileURLToPath(new URL("./floor-guard.mjs", import.meta.url));
	const started = Date.now();
	const child = spawn(process.execPath, [file], {
		// A home that does not exist, so the guard does not write to the real log.
		env: { ...process.env, HOME: `${file}.home`, USERPROFILE: `${file}.home`, CLAUDE_GUARD_DEADLINE_MS: "300" },
		stdio: ["pipe", "pipe", "pipe"],
	});
	let stdout = "";
	child.stdout.on("data", (chunk) => (stdout += chunk));
	return new Promise((resolve) => {
		child.on("exit", (code) => resolve({ code, stdout, ms: Date.now() - started }));
	});
}

test("the guard never asks", () => {
	for (const file of ["./floor-guard.mjs", "../tools/command-guard.mjs"]) {
		assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /["']ask["']/, file);
	}
});

test("the guard denies and says how to go on when it does not finish in time", async () => {
	const { code, stdout, ms } = /** @type {{ code: number, stdout: string, ms: number }} */ (await runStalledGuard());
	assert.equal(code, 0);
	const answer = JSON.parse(stdout).hookSpecificOutput;
	assert.equal(answer.permissionDecision, "deny");
	assert.match(answer.permissionDecisionReason, /repeat the command/);
	assert.ok(ms < 5000, `took ${ms} ms`);
});

test("the template makes the guard stop the call when it fails, and see the app's terminal", () => {
	const template = JSON.parse(readFileSync(new URL("../settings.template.json", import.meta.url), "utf8"));
	assert.equal(template.hooks.PreToolUse.length, 1);
	const [{ matcher, hooks }] = template.hooks.PreToolUse;
	assert.deepEqual(matcher.split("|").sort(), ["Bash", "PowerShell", "mcp__terminal__run_in_terminal"]);
	assert.equal(hooks.length, 1);
	assert.match(hooks[0].args[0], /\/floor-guard\.mjs$/);
	assert.equal(hooks[0].onFailure, "block");
	// Claude Code's documentation calls `if` best-effort: a guard with one could miss a command.
	assert.equal(hooks[0].if, undefined);
	// The guard's own deadline (8 s) must end before Claude Code's timeout stops it.
	assert.ok(hooks[0].timeout * 1000 > 8000);
});
