// Tests for the shell edit rules: what counts as editing a file through the shell, and what is only
// a command's output or quoted text.

import assert from "node:assert/strict";
import { test } from "node:test";
import { findShellEditRule } from "./shell-edits.mjs";

for (const command of [
	"sed -i s/a/b/ file.txt",
	"perl -pi -e s/a/b/ file.txt",
	"awk -i inplace 1 file.txt",
	"cat > file.txt <<EOF\ntext\nEOF",
	"echo x >> README.md",
	'echo x > "docs/my file.md"',
	"python3 - <<EOF\nprint(1)\nEOF",
	`node -e 'require("fs").writeFileSync("a.txt", "x")'`,
	"Set-Content -Path README.md -Value x",
	"[IO.File]::WriteAllText('a.txt', 'x')",
	"echo x | tee README.md",
	'echo x | tee -a "docs/my file.md"',
]) {
	test(`blocks: ${command.split("\n")[0]}`, () => assert.notEqual(findShellEditRule(command), null));
}

for (const command of [
	"sed -n 1,5p file.txt",
	"git log 2>&1 | head",
	"ls 2>/dev/null",
	"pnpm test > /tmp/test.log",
	'pnpm test > "$TEMP/test.log"',
	'pnpm test | tee "$TEMP/test.log"',
	"pnpm test > D:/Dev/scratch/run/test.log",
	"Get-Date | Out-File -FilePath $env:TEMP\\date.txt",
	'git commit -m "docs: explain a > b and sed -i"',
	`node -e 'console.log(1)'`,
	"node scratchpad/sweep.mjs",
]) {
	test(`lets through: ${command}`, () => assert.equal(findShellEditRule(command), null));
}
