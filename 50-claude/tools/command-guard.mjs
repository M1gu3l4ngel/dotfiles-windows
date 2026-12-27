// @ts-check
// Runs a PreToolUse command guard: reads the hook's input, denies what the guard finds, logs it, and
// answers in time. The guard (hooks/floor-guard.mjs) only says which rule a command breaks.
//
// A guard never asks, since an agent that asks waits for the user: what cannot be read, or takes too
// long, is denied, and the reason says how to go on.

import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logGuardEvent, nameError } from "./guard-log.mjs";

const RETRY = "Do not wait for the user: repeat the command, one at a time and shorter.";

/**
 * How long a guard works before it denies. The template gives it `"onFailure": "block"` with a 10 s
 * timeout, which would stop the call without saying how to go on; a test shortens this wait.
 */
const DEADLINE_MS = Number(process.env.CLAUDE_GUARD_DEADLINE_MS) || 8000;

/** @typedef {{ name: string, reason: string }} BrokenRule The name goes to the log: keep it stable. */

/**
 * @param {string} hook The guard's file.
 * @param {string} reason
 */
function writeDenial(hook, reason) {
	process.stdout.write(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: "deny",
				permissionDecisionReason: `Blocked by ~/.claude/hooks/${hook}: ${reason}`,
			},
		}),
	);
}

/**
 * Runs a guard when its file is the program, and does nothing when a test imports it. The paths are
 * compared once resolved, since `~/.claude/hooks` links to the repo.
 * @param {string} moduleUrl The guard's `import.meta.url`.
 * @param {(command: string) => BrokenRule | null} findBrokenRule It may throw.
 */
export async function runCommandGuard(moduleUrl, findBrokenRule) {
	const file = realpathSync(fileURLToPath(moduleUrl));
	if (!process.argv[1] || realpathSync(process.argv[1]) !== file) return;
	const hook = path.basename(file);
	let raw = "";
	setTimeout(() => {
		writeDenial(hook, `it did not finish in time. ${RETRY}`);
		logGuardEvent({ hook, kind: "failed", error: "timeout" }, raw);
		process.exit(0);
	}, DEADLINE_MS).unref();

	process.stdin.setEncoding("utf8");
	for await (const chunk of process.stdin) raw += chunk;
	try {
		const command = JSON.parse(raw)?.tool_input?.command;
		const rule = typeof command === "string" ? findBrokenRule(command) : null;
		if (!rule) return;
		writeDenial(hook, rule.reason);
		logGuardEvent({ hook, kind: "denied", rule: rule.name }, raw);
	} catch (error) {
		writeDenial(hook, `it could not read the command or its settings (${String(error)}). ${RETRY}`);
		logGuardEvent({ hook, kind: "failed", error: nameError(error) }, raw);
	}
}
