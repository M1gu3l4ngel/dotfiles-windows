// Tests for how the two command guards fail: the template makes a broken guard stop
// the call, and a guard that only runs slow denies it before its timeout and says to repeat it. None
// asks: an agent that asks waits for the user.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const GUARDS = ["block-shell-edits.mjs", "floor-guard.mjs"];

/**
 * Runs a guard with its stdin left open, as a hook whose input never arrives, and returns what it
 * printed and how long it took.
 * @param {string} name
 */
function runStalledGuard(name) {
	const file = fileURLToPath(new URL(name, import.meta.url));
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

for (const name of GUARDS) {
	test(`${name} never asks`, () => {
		const source = readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
		assert.doesNotMatch(source, /["']ask["']/);
	});

	test(`${name} denies and says how to go on when it does not finish in time`, async () => {
		const { code, stdout, ms } = /** @type {{ code: number, stdout: string, ms: number }} */ (
			await runStalledGuard(name)
		);
		assert.equal(code, 0);
		const answer = JSON.parse(stdout).hookSpecificOutput;
		assert.equal(answer.permissionDecision, "deny");
		assert.match(answer.permissionDecisionReason, /repeat the command/);
		assert.ok(ms < 5000, `took ${ms} ms`);
	});
}

test("the template makes both guards stop the call when they fail, and see the app's terminal", () => {
	const template = JSON.parse(
		readFileSync(fileURLToPath(new URL("../settings.template.json", import.meta.url)), "utf8"),
	);
	const group = template.hooks.PreToolUse.find((/** @type {any} */ g) =>
		g.hooks.some((/** @type {any} */ h) => h.command.includes("floor-guard.mjs")),
	);
	assert.deepEqual(group.matcher.split("|").sort(), ["Bash", "PowerShell", "mcp__terminal__run_in_terminal"]);
	for (const name of GUARDS) {
		const hook = group.hooks.find((/** @type {any} */ h) => h.command.includes(name));
		assert.equal(hook.onFailure, "block", name);
		// The guard's own deadline (8 s) must end before Claude Code's timeout stops it.
		assert.ok(hook.timeout * 1000 > 8000, name);
	}
});
