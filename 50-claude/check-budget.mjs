#!/usr/bin/env node
// Line budget for what the global Claude Code layer puts into a session's context: CLAUDE.md, the
// rules and the skill. Exits 0 if every file fits and 1 if one exceeds its budget, so it can run in
// tools/check.ps1 or a pre-commit hook. Runs the same on Windows and Linux.
//
// Usage: node 50-claude/check-budget.mjs

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));

// Only files that load into context are capped: they cost tokens and dilute instructions. Hooks
// and scripts never load, and a cap on them only forces code to be squeezed to fit.
const BUDGETS = [
  { file: 'CLAUDE.md', maxLines: 45 },
  // The rules load in every session, like CLAUDE.md: keep them short. A repo with its own version
  // of global-close-at-the-root.md or repo-defaults.md leaves that file out. The skill loads only
  // when used.
  { file: 'rules/global-close-at-the-root.md', maxLines: 10 },
  { file: 'rules/repo-conventions.md', maxLines: 30 },
  { file: 'rules/repo-defaults.md', maxLines: 45 },
  { file: 'skills/new-repo/SKILL.md', maxLines: 150 },
  { file: 'skills/new-repo/docs-standard.md', maxLines: 170 },
];

let failed = false;
for (const { file, maxLines } of BUDGETS) {
  let lines;
  try {
    lines = readFileSync(join(HERE, file), 'utf8').split(/\r?\n/).length;
  } catch {
    // A watched file that is missing (renamed, moved) would leave its budget silently unwatched.
    failed = true;
    console.log(`  XX  ${file} — not found: update BUDGETS`);
    continue;
  }
  const ok = lines <= maxLines;
  if (!ok) failed = true;
  console.log(`  ${ok ? 'OK ' : 'XX '} ${file} — ${lines}/${maxLines} lines`);
}

console.log(failed
  ? '\nBudget EXCEEDED: trim before committing (the global layer is only universal behavior).'
  : '\nBudget OK.');
process.exit(failed ? 1 : 0);
