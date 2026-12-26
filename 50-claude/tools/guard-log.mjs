// @ts-check
// The log of the two command guards: one JSON line in ~/.claude/guard-log.jsonl for each command
// they deny and each time they fail, so whoever maintains them learns of it and can repair it.
//
// It never holds the command, which may carry a secret, nor an error's message, which may quote it:
// the session and the time are enough to find it in that session's own log. Writing it never stops
// a guard: what cannot be written is lost, and the guard answers the same.

import { appendFileSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Past this size the log becomes `guard-log.1.jsonl`, in the place of the one before. */
export const MAX_BYTES = 512 * 1024;

/**
 * @typedef {object} GuardEvent
 * @property {string} hook The guard's file.
 * @property {"denied" | "failed"} kind A command the guard judged, or one it could not judge.
 * @property {string} [rule] The rule's short name, when it denied.
 * @property {string} [error] The kind of error, when it failed.
 */

/** @param {string} raw The hook's input, which may be what failed. */
function readOrigin(raw) {
	try {
		const { session_id: session, cwd: dir } = JSON.parse(raw);
		return { session, dir };
	} catch {
		return {};
	}
}

/**
 * An error's kind (`SyntaxError`, `EACCES`), without its message; `timeout`, for a guard that did
 * not finish.
 * @param {unknown} error
 */
export function nameError(error) {
	if (!(error instanceof Error)) return error === "timeout" ? error : "unknown";
	return "code" in error && typeof error.code === "string" ? error.code : error.name;
}

/**
 * @param {GuardEvent} event
 * @param {string} raw The hook's input.
 * @param {string} [file]
 */
export function logGuardEvent(event, raw, file = path.join(homedir(), ".claude", "guard-log.jsonl")) {
	const { hook, rule, kind, error } = event;
	const line = JSON.stringify({ at: new Date().toISOString(), ...readOrigin(raw), hook, rule, kind, error });
	try {
		if (statSync(file).size > MAX_BYTES) renameSync(file, file.replace(/\.jsonl$/, ".1.jsonl"));
	} catch {
		// There is no log yet, or another guard is moving it at this moment.
	}
	try {
		appendFileSync(file, `${line}\n`, { mode: 0o600 });
	} catch {
		// A disk that is full or a folder that is missing must not stop the guard.
	}
}
