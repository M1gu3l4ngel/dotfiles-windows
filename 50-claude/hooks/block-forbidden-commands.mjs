#!/usr/bin/env node
// @ts-check
// Global PreToolUse hook for Bash and PowerShell: stops the commands ~/.claude/CLAUDE.md forbids,
// which a long session, a subagent or auto mode can forget; a hook always runs. The rules live in
// `command-rules.mjs`, the single source each project copies; this file only adds which repos
// protect `main` and in which ones the project's own hook decides the `ask` of `gh api`. Runs the
// same on Windows and Linux; only this file's path in settings.json changes per machine.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCommandRules, findCommandRule, runCommandHook } from "./command-rules.mjs";
import { OUTWARD_RULES } from "./outward-rules.mjs";

// The user's repo lists, in ~/.claude/hooks.local.json (shape in 50-claude/hooks.local.example.json),
// matched by remote URL, which unlike the folder is the same on every machine. Without the file, no
// repo is in any list. `mainOnlyRepos`: their only branch is main, so pushing to it is their normal
// flow. `officeRepos`: their own hook (`PROJECT_HOOK`) carries these rules plus the writes its user
// approved, so this hook leaves it the `ask` of `gh api`; every `deny` stays in both. A repo cannot
// put itself on a list: the file is the user's, not the repo's.
const LOCAL_CONFIG = path.join(os.homedir(), ".claude", "hooks.local.json");
const PROJECT_HOOK = path.join(".claude", "hooks", "block-forbidden-commands.mjs");
const GH_API = String.raw`gh\s+api`;

/**
 * Whether a remote URL is one of the repos (`owner/repo`), in any case and with or without `.git`.
 *
 * @param {string} url
 * @param {readonly string[]} repos
 */
export function isRepoUrlListed(url, repos) {
	const bare = url.trim().toLowerCase().replace(/\.git$/, "");
	return repos.some((repo) => ["/", ":"].some((sep) => bare.endsWith(sep + repo.toLowerCase())));
}

/** @param {string} dir @param {readonly string[]} args */
function readGit(dir, args) {
	/** @type {import("node:child_process").StdioOptions} */
	const stdio = ["ignore", "pipe", "ignore"];
	return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio }).trim();
}

/** @param {string} dir @param {"mainOnlyRepos" | "officeRepos"} key */
function isListedRepo(dir, key) {
	try {
		const listed = JSON.parse(readFileSync(LOCAL_CONFIG, "utf8"))[key];
		const repos = Array.isArray(listed) ? listed.filter((repo) => typeof repo === "string") : [];
		return repos.length > 0 && isRepoUrlListed(readGit(dir, ["remote", "get-url", "origin"]), repos);
	} catch {
		return false;
	}
}

/** A listed office repo with its own hook: without that hook, this one keeps asking. */
function isOfficeRepo(/** @type {string} */ dir) {
	if (!isListedRepo(dir, "officeRepos")) return false;
	try {
		return existsSync(path.join(readGit(dir, ["rev-parse", "--show-toplevel"]), PROJECT_HOOK));
	} catch {
		return false;
	}
}

/**
 * The rule as this hook applies it: an `ask` of `gh api` steps aside in an office repo, whose own
 * hook decides it. A `deny`, and every other rule, is left as it is.
 * @param {import("./command-rules.mjs").CommandRule} rule @param {(dir: string) => boolean} isOffice
 * @returns {import("./command-rules.mjs").CommandRule}
 */
function withOfficeRepoAsk(rule, isOffice) {
	if (rule.decision !== "ask" || !rule.pattern.source.includes(GH_API)) return rule;
	const { applies } = rule;
	return { ...rule, applies: (command, dir) => !isOffice(dir) && (applies?.(command, dir) ?? true) };
}

/**
 * The global hook's rules, with the repo checks injected so the tests need no file and no remote.
 * @param {{ isMainOnly?: (dir: string) => boolean, isOffice?: (dir: string) => boolean }} [checks]
 */
export function buildGlobalRules({ isMainOnly, isOffice = isOfficeRepo } = {}) {
	const mainOnly = isMainOnly ?? ((/** @type {string} */ dir) => isListedRepo(dir, "mainOnlyRepos"));
	return [
		...buildCommandRules({ isMainProtected: (dir) => !mainOnly(dir) }),
		...OUTWARD_RULES.map((rule) => withOfficeRepoAsk(rule, isOffice)),
	];
}

const RULES = buildGlobalRules();

/** @param {string} command @param {string} cwd */
export const findRule = (command, cwd) => findCommandRule(RULES, command, cwd);

// Run as the hook, not when a test imports it; by real path, since `~/.claude/hooks` links here.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	await runCommandHook(RULES, "~/.claude/hooks/block-forbidden-commands.mjs");
}
