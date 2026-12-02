// Tests for the machine's floor: it denies what no repo may do and lets everyday commands through.
// A safety regex that stops matching gives no warning: it shows only after the damage.

import assert from "node:assert/strict";
import { test } from "node:test";
import { decideFloor, findFloorRule } from "./floor-guard.mjs";

/** @param {string} command */
const decide = (command) => (findFloorRule(command) ? "deny" : "allow");

/** @param {string[]} commands @param {"deny" | "allow"} expected */
function assertAll(commands, expected) {
	for (const command of commands) assert.equal(decide(command), expected, command);
}

test("denies a forced push however it is written", () => {
	assertAll(
		[
			"git push --force origin staging",
			"git push -f",
			"git push -uf origin main",
			"git push --force-with-lease",
			"git push origin +main",
			"git -C ../repo push --force",
			"git --no-pager push origin staging --force",
			"cd x && git push -f",
		],
		"deny",
	);
	assertAll(
		[
			"git push origin staging",
			"git push -u origin feature",
			"git push --follow-tags",
			'git commit -F msg.txt -m "never git push --force"',
			"git fetch --force",
		],
		"allow",
	);
});

test("denies git reset --hard and lets the other resets through", () => {
	assertAll(["git reset --hard", "git reset --hard HEAD~1", "git -P reset --hard origin/main"], "deny");
	assertAll(["git reset HEAD -- file.ts", "git reset --soft HEAD~1", "git restore file.ts"], "allow");
});

test("denies deleting a drive or the home folder, never a named folder", () => {
	assertAll(
		[
			"rm -rf /",
			"rm -rf /*",
			"rm -r -f /c",
			"rm -rf /mnt/d/",
			"rm -rf ~",
			"rm -rf ~/",
			"rm -rf $HOME",
			"Remove-Item -Recurse -Force C:\\",
			'Remove-Item "D:\\" -Recurse',
			"rd /s /q C:\\",
			"format D:",
			"Format-Volume -DriveLetter E",
		],
		"deny",
	);
	assertAll(
		[
			"rm -rf node_modules",
			"rm -rf /tmp/build",
			"rm -rf ~/scratch/run-1",
			"Remove-Item -Recurse D:\\Dev\\scratch\\run-1",
			"rd /s /q build",
			"pnpm format",
		],
		"allow",
	);
});

test("denies reading or copying a secret through the shell", () => {
	assertAll(
		[
			"cat ~/.ssh/id_ed25519",
			"Get-Content $env:USERPROFILE\\.ssh\\config",
			"type C:\\Users\\me\\security-keys\\key.txt",
			"cat .env",
			"Get-Content .env",
			"Get-Content .\\.env",
			"Get-Content ..\\.env",
			"type .\\.env",
			"Get-Content .\\.env.local",
			"Get-Content ~\\.env",
			"cat apps/web/.env.local",
			'Get-Content "D:\\repo\\.env.production"',
			"cp .env /tmp/x",
			"head -5 ~/.railway/config.json",
			"cat ~/.supabase/access-token",
			"cat ~/.config/gh/hosts.yml",
			'gc "$env:APPDATA\\GitHub CLI\\hosts.yml"',
			"base64 ~/.claude/.credentials.json",
		],
		"deny",
	);
	assertAll(
		[
			"cat .env.example",
			"cat .env.example/local.env.example",
			"grep -E '\\.env' docs/x.md",
			"grep -rn '\\.env' docs",
			"Get-Content .\\.env.example\\local.env.example",
			"cat keys/id_ed25519.pub",
			"ls ~/.ssh",
			"git add .env.example",
			"cat README.md",
		],
		"allow",
	);
});

test("asks when the input cannot be read and passes a tool without a command", () => {
	assert.equal(decideFloor("not json")?.decision, "ask");
	assert.equal(decideFloor(JSON.stringify({ tool_input: {} })), null);
	assert.equal(decideFloor(JSON.stringify({ tool_input: { command: "git push -f" } }))?.decision, "deny");
});
