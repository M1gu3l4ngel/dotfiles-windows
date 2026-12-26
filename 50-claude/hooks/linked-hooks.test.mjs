// Tests that each hook works the way Claude Code runs it: through its link in ~/.claude/hooks, not
// by its real path. A hook that compares the two paths wrongly exits 0 and does nothing, and a test
// that only imports it never notices.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const hooksDir = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "linked-hooks-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const linkedDir = path.join(dir, "hooks");
symlinkSync(hooksDir, linkedDir, "junction");

const project = path.join(dir, "project");
mkdirSync(path.join(project, ".git"), { recursive: true });
writeFileSync(
	path.join(dir, "claude-follow-ci-linked.json"),
	JSON.stringify({ pushes: [{ repo: "o/r", sha: "0123456789", pushedAt: Date.now() }], blocks: 0 }),
);
const transcript = path.join(dir, "transcript.jsonl");
writeFileSync(transcript, "");

const ENGLISH = "This is the end of the turn and it is in English, so it should have been written for the user in the other language.";

/** An input each hook must answer. No PATH: git and gh are not found, so no test uses the network. */
const INPUTS = {
	"block-shell-edits.mjs": { tool_input: { command: "sed -i s/a/b/ file.txt" } },
	"floor-guard.mjs": { tool_input: { command: "git push --force" } },
	"follow-ci.mjs": { hook_event_name: "Stop", session_id: "linked" },
	"reply-in-spanish.mjs": { hook_event_name: "Stop", transcript_path: transcript, last_assistant_message: ENGLISH },
	"session-sync.mjs": { hook_event_name: "SessionStart" },
};

test("every hook of the layer has an input here", () => {
	const hooks = readdirSync(hooksDir).filter((file) => file.endsWith(".mjs") && !file.endsWith(".test.mjs"));
	assert.deepEqual(Object.keys(INPUTS).sort(), hooks.sort());
});

for (const [file, input] of Object.entries(INPUTS)) {
	test(`${file} answers when it runs through its link`, () => {
		// Its own home, so the guards do not write to the real log.
		const env = { ...process.env, HOME: dir, USERPROFILE: dir, PATH: "", Path: "", TEMP: dir, TMP: dir, TMPDIR: dir, CLAUDE_PROJECT_DIR: project };
		const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(linkedDir, file)], {
			env,
			input: JSON.stringify(input),
			encoding: "utf8",
		});
		assert.equal(status, 0, stderr);
		assert.notEqual(stdout.trim(), "");
	});
}
