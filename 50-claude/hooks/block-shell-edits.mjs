#!/usr/bin/env node
// Global PreToolUse hook for Bash and PowerShell: blocks file edits made through the shell.
//
// ~/.claude/CLAUDE.md asks for Edit or Write. As an instruction it can be overridden mid-session
// (a plugin or auto mode may suggest sed), so this hook enforces the clear cases: in-place
// editors, redirections to a file, heredocs into an interpreter, writing cmdlets and inline code
// that writes.
//
// Output sent to a temp folder (logs, scratchpad, the work folder's scratch, /tmp) or /dev/null passes:
// the rule protects working files, not a command's output. Running a script already written with
// Write (`node scratchpad/sweep.mjs`) passes too. Runs the same on Windows and Linux.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TEMP_TARGET =
	/^(\/dev\/null|\$null|nul)$|\$\{?(env:)?(TEMP|TMP|TMPDIR)\b|(^|[\\/])(tmp|temp)[\\/]|scratchpad|[\\/]dev[\\/]scratch[\\/]/i;

const IN_PLACE = /\bsed\s+(-[a-zA-Z]*i|--in-place)|\bperl\s+-[a-zA-Z]*i|\b(g?awk)\s+-i\s+inplace/;
const HEREDOC_INTERPRETER = /\b(python3?|node|perl|ruby|tsx|deno|bun)\b[^|;&\n]*<<<?/;
const INLINE_CODE = /\b(node|python3?|perl|ruby)\s+(-e|--eval|-c|-p)\b/;
const INLINE_WRITE = /writeFile|appendFile|createWriteStream|WriteAllText|open\([^)]*['"][wa]['"]/;
const PS_WRITERS = /\b(Set-Content|Add-Content|Out-File|Clear-Content)\b|\[(System\.)?IO\.File\]::(Write|Append)/i;

/**
 * Masks quoted text with `_`, keeping the length: a `>` or a `<<` inside a string is not shell,
 * and indexes still point to the same place in the original command.
 */
function unquoted(command) {
	return command.replaceAll(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (m) => `${m[0]}${"_".repeat(m.length - 2)}${m.at(-1)}`);
}

/** The target of each `>` / `>>` outside quotes, ignoring `2>&1` and `>&2`. */
function redirectTargets(command) {
	const targets = [];
	for (const match of unquoted(command).matchAll(/(\d|&)?>>?/g)) {
		// The target is read from the original: in the masked copy, quoted text is gone.
		const rest = command.slice(match.index + match[0].length);
		// No `(` or `)`: in `$(cmd 2>/dev/null)` the `)` closes the substitution, not the name.
		const target = rest.match(/^\s*(&\d|"[^"]*"|'[^']*'|[^\s;|&<>()]+)?/)?.[1] ?? "";
		if (target.startsWith("&")) continue;
		targets.push(target.replaceAll(/^["']|["']$/g, ""));
	}
	return targets;
}

function psWriteTargetIsTemp(command) {
	const path = command.match(/-(?:Path|FilePath|LiteralPath)\s+("[^"]*"|'[^']*'|\S+)/i)?.[1] ?? "";
	return TEMP_TARGET.test(path.replaceAll(/^["']|["']$/g, ""));
}

/**
 * What makes a command an edit through the shell, or null.
 * @param {string} command
 */
export function findViolation(command) {
	const masked = unquoted(command);
	if (IN_PLACE.test(masked)) return "in-place edit (sed -i, perl -i, awk -i inplace)";
	if (HEREDOC_INTERPRETER.test(masked)) return "heredoc into an interpreter";
	if (INLINE_CODE.test(masked) && INLINE_WRITE.test(command)) return "inline code that writes files";
	if (PS_WRITERS.test(masked) && !psWriteTargetIsTemp(command)) return "cmdlet that writes a file";
	const target = redirectTargets(command).find((t) => t && !TEMP_TARGET.test(t));
	if (target) return `redirection to ${target}`;
	const tee = /\|\s*tee\s+(?:-a\s+)?([^\s;|&()]+)/d.exec(masked);
	if (tee?.indices) {
		// Read from the original, like a redirection's target: the mask hides a quoted path.
		const file = command.slice(...tee.indices[1]).replaceAll(/^["']|["']$/g, "");
		if (!TEMP_TARGET.test(file)) return `tee into ${file}`;
	}
	return null;
}

/**
 * Denies the command. It never asks, since an agent that asks waits for the user.
 * @param {string} reason
 */
function writeDenial(reason) {
	process.stdout.write(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: "deny",
				permissionDecisionReason: reason,
			},
		}),
	);
}

const RETRY = "Do not wait for the user: repeat the command, one at a time and shorter.";
// The template gives this hook `"onFailure": "block"` with a 10 s timeout, which would stop the call
// without saying how to go on. Its test shortens the wait.
const GUARD_DEADLINE_MS = Number(process.env.CLAUDE_GUARD_DEADLINE_MS) || 8000;

// Run as the hook, not when a test imports it; by real path, since `~/.claude/hooks` links here.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	setTimeout(() => {
		writeDenial(`~/.claude/hooks/block-shell-edits.mjs did not finish in time. ${RETRY}`);
		process.exit(0);
	}, GUARD_DEADLINE_MS).unref();

	let input = "";
	for await (const chunk of process.stdin) input += chunk;
	try {
		const violation = findViolation(String(JSON.parse(input).tool_input?.command ?? ""));
		if (violation) {
			writeDenial(
				`Blocked by ~/.claude/hooks/block-shell-edits.mjs (${violation}). Files are ` +
					"changed with Edit or Write (see ~/.claude/CLAUDE.md). If the output is a log, " +
					"write it to the scratchpad, the work folder's scratch or $TEMP.",
			);
		}
	} catch (error) {
		writeDenial(`~/.claude/hooks/block-shell-edits.mjs could not read the command (${String(error)}). ${RETRY}`);
	}
}
