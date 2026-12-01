#!/usr/bin/env node
// @ts-check
// Global PreToolUse hook for Bash and PowerShell: stops the commands ~/.claude/CLAUDE.md forbids.
//
// CLAUDE.md already states these rules, but an instruction is only guidance: a long session, a
// subagent or auto mode can forget it. A hook always runs, also inside a subagent. The rules live
// in `command-rules.mjs`, the single source each project copies; this file only adds what is
// specific to the global hook: in which repos `main` is protected, and in which ones the project's
// own hook decides the `ask` of `gh api`.
//
// Runs the same on Windows and Linux; only this file's path in settings.json changes per machine.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCommandRules, findCommandRule, runCommandHook } from "./command-rules.mjs";
import { OUTWARD_RULES } from "./outward-rules.mjs";

// The user's repo lists live outside the public repo, in ~/.claude/hooks.local.json (shape in
// 50-claude/hooks.local.example.json). They are matched by remote URL, not by folder, which changes
// from one machine to another. Without the file, no repo is in any list.
// - `mainOnlyRepos`: repos whose only branch is main (no staging, no CI spending minutes): pushing
//   to main is their normal flow.
// - `officeRepos`: repos whose own hook (`.claude/hooks/block-forbidden-commands.mjs`) carries these
//   same rules plus the writes its user approved: there this hook leaves the `ask` of `gh api` to
//   it, so a write the project allows is not asked again here. Every `deny` stays in both hooks.
//   A repo cannot put itself on the list: it is the user's file, not the repo's.
const LOCAL_CONFIG = path.join(os.homedir(), ".claude", "hooks.local.json");
const PROJECT_HOOK = path.join(".claude", "hooks", "block-forbidden-commands.mjs");
const GH_API = String.raw`gh\s+api`;

/**
 * @param {"mainOnlyRepos" | "officeRepos"} key
 * @returns {string[]}
 */
function readRepoList(key) {
	try {
		const repos = JSON.parse(readFileSync(LOCAL_CONFIG, "utf8"))[key];
		return Array.isArray(repos) ? repos.filter((repo) => typeof repo === "string") : [];
	} catch {
		return [];
	}
}

/** @param {string} text */
function escapeRegExp(text) {
	return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/**
 * Whether a remote URL is one of the repos (`owner/repo`), in any case and with or without `.git`.
 *
 * @param {string} url
 * @param {readonly string[]} repos
 */
export function isRepoUrlListed(url, repos) {
	const normalized = url.trim().toLowerCase();
	return repos.some((repo) =>
		new RegExp(`[/:]${escapeRegExp(repo.toLowerCase())}(?:\\.git)?$`).test(normalized),
	);
}

/**
 * @param {string} dir
 * @param {readonly string[]} args
 */
function readGit(dir, args) {
	return execFileSync("git", ["-C", dir, ...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "ignore"],
	}).trim();
}

/**
 * @param {string} dir
 * @param {"mainOnlyRepos" | "officeRepos"} key
 */
function isListedRepo(dir, key) {
	const repos = readRepoList(key);
	if (repos.length === 0) return false;
	try {
		return isRepoUrlListed(readGit(dir, ["remote", "get-url", "origin"]), repos);
	} catch {
		return false;
	}
}

/** @param {string} dir */
function isMainOnlyRepo(dir) {
	return isListedRepo(dir, "mainOnlyRepos");
}

/**
 * A listed office repo that has its own hook: without that hook, this one keeps asking.
 *
 * @param {string} dir
 */
function isOfficeRepo(dir) {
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
 *
 * @param {import("./command-rules.mjs").CommandRule} rule
 * @param {(dir: string) => boolean} isOffice
 * @returns {import("./command-rules.mjs").CommandRule}
 */
function withOfficeRepoAsk(rule, isOffice) {
	if (rule.decision !== "ask" || !rule.pattern.source.includes(GH_API)) return rule;
	const { applies } = rule;
	return { ...rule, applies: (command, dir) => !isOffice(dir) && (applies?.(command, dir) ?? true) };
}

/**
 * The global hook's rules. The repo checks are injected so the tests depend neither on the user's
 * file nor on a real remote.
 *
 * @param {{ isMainOnly?: (dir: string) => boolean, isOffice?: (dir: string) => boolean }} [checks]
 */
export function buildGlobalRules({ isMainOnly = isMainOnlyRepo, isOffice = isOfficeRepo } = {}) {
	return [
		...buildCommandRules({ isMainProtected: (dir) => !isMainOnly(dir) }),
		...OUTWARD_RULES.map((rule) => withOfficeRepoAsk(rule, isOffice)),
	];
}

const RULES = buildGlobalRules();

/**
 * @param {string} command
 * @param {string} cwd
 */
export function findRule(command, cwd) {
	return findCommandRule(RULES, command, cwd);
}

// Read stdin only when run as the hook, not when the tests import it. Compare real paths, because
// `~/.claude/hooks` links here.
const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	await runCommandHook(RULES, "~/.claude/hooks/block-forbidden-commands.mjs");
}
