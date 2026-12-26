#!/usr/bin/env node
// @ts-check
// Creates or completes ~/.claude/settings.json from 50-claude/settings.template.json: the hooks
// and deny/ask rules it lacks, the guard hooks' onFailure and matcher, the template's
// attribution and its lock on the mode that skips permissions. It also takes out the hooks of
// ~/.claude whose file is gone, such as one this layer stopped shipping, and the secret rules the
// template replaced.
//
// Claude Code only runs a hook registered in that file, and it is local (it holds the user's home
// and whatever Claude Code writes on each machine), so it is merged, never linked. One script for
// every system: install.ps1 here and install.sh in dotfiles-parrot both call it.
//
// Usage: node install-settings.mjs [--check | --uninstall] [--settings <file>] [--template <file>]
//        [--home <dir>]
// --check reports and changes nothing; the exit code is 1 when something is missing. --uninstall
// adds nothing: once the links are gone, it takes out the hooks and status line they served.

import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HOME_PLACEHOLDER = "REPLACE_WITH_HOME";
const BACKUP_SUFFIX = ".pre-dotfiles.bak";

/**
 * The template's text with this machine's home in place of the placeholder. Forward slashes, so
 * the JSON needs no escaping and the hook command works in any shell.
 *
 * @param {string} templateText
 * @param {string} home
 */
export function fillTemplate(templateText, home) {
	return templateText.replaceAll(HOME_PLACEHOLDER, home.replaceAll("\\", "/"));
}

/**
 * The file under `<home>/.claude/` a command runs, when it no longer exists; null for any other
 * command, whatever it runs.
 *
 * @param {unknown} command
 * @param {string} home
 * @returns {string | null}
 */
function findGoneFile(command, home) {
	const text = String(command).replaceAll("\\", "/");
	const base = `${home.replaceAll("\\", "/")}/.claude/`;
	const start = text.indexOf(base);
	if (start === -1) return null;
	const rest = /^[^"']+?\.\w+(?=["'\s]|$)/.exec(text.slice(start + base.length))?.[0];
	return rest && !existsSync(base + rest) ? base + rest : null;
}

/**
 * Takes out of `settings` the hooks whose file under `~/.claude` is gone: each one would fail on
 * every call it listens to, and one with `"onFailure": "block"` would stop them all. A hook the
 * template registers stays, since its link may only be missing. A group left without hooks goes
 * too. Returns what it removed.
 *
 * @param {any} settings Changed in place.
 * @param {any} template
 * @param {string} home
 * @returns {string[]}
 */
export function removeDeadHooks(settings, template, home) {
	const removed = [];
	const shipped = JSON.stringify(template.hooks ?? {});
	for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
		const kept = [];
		for (const group of groups) {
			const hooks = group.hooks ?? [];
			const live = hooks.filter((/** @type {any} */ hook) => {
				const file = findGoneFile(hook.command, home);
				if (!file || shipped.includes(file)) return true;
				removed.push(`${event}: ${path.posix.basename(file)}`);
				return false;
			});
			if (live.length === hooks.length) kept.push(group);
			else if (live.length > 0) kept.push({ ...group, hooks: live });
		}
		settings.hooks[event] = kept;
	}
	return removed;
}

/**
 * Adds to `settings` the template hooks it does not register, compared by event and file
 * ("Stop: x.mjs"): a hook registered for one event can be missing from another the template added
 * later. It goes into the group with the same matcher, or a new one. Returns what it added.
 *
 * @param {any} settings Changed in place.
 * @param {any} template
 * @returns {string[]}
 */
export function addMissingHooks(settings, template) {
	const added = [];
	settings.hooks ??= {};
	for (const [event, groups] of Object.entries(template.hooks ?? {})) {
		settings.hooks[event] ??= [];
		for (const group of groups) {
			for (const hook of group.hooks ?? []) {
				const file = /hooks\/([\w-]+\.mjs)/.exec(String(hook.command))?.[1];
				if (!file) continue;
				const registered = settings.hooks[event].some((/** @type {any} */ g) =>
					(g.hooks ?? []).some((/** @type {any} */ h) => String(h.command).includes(file)),
				);
				if (registered) continue;
				const target = settings.hooks[event].find((/** @type {any} */ g) => g.matcher === group.matcher);
				if (target) target.hooks = [...(target.hooks ?? []), hook];
				else {
					settings.hooks[event].push(
						group.matcher === undefined ? { hooks: [hook] } : { matcher: group.matcher, hooks: [hook] },
					);
				}
				added.push(`${event}: ${file}`);
			}
		}
	}
	return added;
}

/**
 * Gives each template hook the machine already registers the template's `onFailure`, and its group
 * the template's matcher when every hook in that group is one of the template group's. Unlike
 * `addMissingHooks`, it overwrites: these say when a guard stops a call and which tools it sees,
 * and a machine that kept the old values would let a broken guard or the app's terminal through.
 * A group with hooks of its own keeps its matcher. Returns what it set.
 *
 * @param {any} settings Changed in place.
 * @param {any} template
 * @returns {string[]}
 */
export function syncGuardHooks(settings, template) {
	const changed = [];
	/** @param {any} hook */
	const toFile = (hook) => /hooks\/([\w-]+\.mjs)/.exec(String(hook.command))?.[1];
	for (const [event, groups] of Object.entries(template.hooks ?? {})) {
		for (const group of groups) {
			const files = new Set((group.hooks ?? []).map(toFile).filter(Boolean));
			for (const hook of group.hooks ?? []) {
				const file = toFile(hook);
				if (!file || hook.onFailure === undefined) continue;
				for (const g of settings.hooks?.[event] ?? []) {
					const own = (g.hooks ?? []).find((/** @type {any} */ h) => toFile(h) === file);
					if (!own) continue;
					if (own.onFailure !== hook.onFailure) {
						own.onFailure = hook.onFailure;
						changed.push(`${event}: ${file} onFailure ${hook.onFailure}`);
					}
					if (group.matcher === undefined || g.matcher === group.matcher) continue;
					const onlyTemplate = (g.hooks ?? []).every((/** @type {any} */ h) => files.has(toFile(h)));
					if (onlyTemplate) {
						changed.push(`${event}: matcher ${group.matcher}`);
						g.matcher = group.matcher;
					}
				}
			}
		}
	}
	return changed;
}

/**
 * The secret rules earlier templates shipped. Without `//` or `~/` they only held inside the
 * session's folders, and the template's anchored rules replace them.
 */
const REPLACED_RULES = new Set([
	"Read(**/.ssh/**)",
	"Read(**/.gnupg/**)",
	"Read(**/.password-store/**)",
	"Read(**/.local/share/keyrings/**)",
	"Read(**/.credentials.json)",
	"Read(**/security-keys/**)",
	"Read(**/id_rsa)",
	"Read(**/id_ed25519)",
	"Read(**/.railway/**)",
	"Read(**/.supabase/**)",
	"Read(**/gh/hosts.yml)",
	"Read(**/GitHub CLI/hosts.yml)",
	"Read(**/.env)",
	"Read(**/.env.*)",
	"Read(!**/.env.example)",
	"Read(!**/.env.example/**)",
	"Read(!**/*.example)",
	"Read(**/*.pem)",
	"Read(**/*.key)",
]);

/**
 * Takes out of `settings` the `deny` and `ask` rules the template replaced. Returns what it removed.
 *
 * @param {any} settings Changed in place.
 * @returns {string[]}
 */
export function removeReplacedRules(settings) {
	const removed = [];
	for (const kind of ["deny", "ask"]) {
		const current = settings.permissions?.[kind] ?? [];
		const replaced = current.filter((/** @type {string} */ rule) => REPLACED_RULES.has(rule));
		if (replaced.length === 0) continue;
		settings.permissions[kind] = current.filter((/** @type {string} */ rule) => !REPLACED_RULES.has(rule));
		removed.push(...replaced.map((/** @type {string} */ rule) => `${kind}: ${rule}`));
	}
	return removed;
}

/**
 * Adds to `settings` the template `deny` and `ask` rules it lacks. Each machine's own rules stay,
 * and a new safety rule in the template reaches every machine.
 *
 * @param {any} settings Changed in place.
 * @param {any} template
 * @returns {string[]}
 */
export function addMissingPermissions(settings, template) {
	const added = [];
	settings.permissions ??= {};
	for (const kind of ["deny", "ask"]) {
		const current = settings.permissions[kind] ?? [];
		const missing = (template.permissions?.[kind] ?? []).filter(
			(/** @type {string} */ rule) => !current.includes(rule),
		);
		if (missing.length === 0) continue;
		settings.permissions[kind] = [...current, ...missing];
		added.push(...missing.map((/** @type {string} */ rule) => `${kind}: ${rule}`));
	}
	return added;
}

/**
 * Sets the template's `attribution` when the machine's differs. Unlike the hooks and rules, it is
 * overwritten: commits and PRs carry no attribution lines, and Claude Code adds them by default.
 *
 * @param {any} settings Changed in place.
 * @param {any} template
 * @returns {string[]}
 */
export function applyAttribution(settings, template) {
	if (template.attribution === undefined) return [];
	if (JSON.stringify(settings.attribution) === JSON.stringify(template.attribution)) return [];
	settings.attribution = template.attribution;
	return ["attribution"];
}

/**
 * Sets the template's lock on the mode that skips every permission check, when the machine lacks it
 * or changed it. Returns what it set.
 *
 * @param {any} settings Changed in place.
 * @param {any} template
 * @returns {string[]}
 */
export function applyBypassLock(settings, template) {
	const lock = template.permissions?.disableBypassPermissionsMode;
	if (lock === undefined || settings.permissions?.disableBypassPermissionsMode === lock) return [];
	settings.permissions = { ...settings.permissions, disableBypassPermissionsMode: lock };
	return ["disableBypassPermissionsMode"];
}

/** A sortable local timestamp for the backup name, like 20261125121954. */
function timestamp() {
	const d = new Date();
	const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * Writes the settings, after a dated backup of the file they replace. Returns the backup's path.
 *
 * @param {string} settingsPath
 * @param {any} settings
 */
function writeWithBackup(settingsPath, settings) {
	const backup = `${settingsPath}${BACKUP_SUFFIX}.${timestamp()}`;
	copyFileSync(settingsPath, backup);
	// UTF-8 without a BOM: Claude Code does not read the file if it starts with one.
	writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
	return backup;
}

/**
 * Takes out what the layer's links served, once they are gone: the hooks and the status line whose
 * file no longer exists. A file the uninstaller restored from its backup keeps its entry.
 *
 * @param {{ settingsPath: string, home: string }} options
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function uninstallSettings({ settingsPath, home }) {
	if (!existsSync(settingsPath)) return { ok: true, lines: ["No settings.json - skip"] };
	const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
	const removed = removeDeadHooks(settings, {}, home);
	if (findGoneFile(settings.statusLine?.command, home)) {
		delete settings.statusLine;
		removed.push("statusLine");
	}
	if (removed.length === 0) return { ok: true, lines: ["No hook without its file - skip"] };
	const backup = writeWithBackup(settingsPath, settings);
	return {
		ok: true,
		lines: [`Hooks without their file removed: ${removed.join(", ")}`, `Backup of the previous file: ${backup}`],
	};
}

/**
 * Creates or completes the settings file. With `check`, only reports.
 *
 * @param {{ settingsPath: string, templatePath: string, home: string, check?: boolean }} options
 * @returns {{ ok: boolean, lines: string[] }} `ok` is false when `check` finds something missing.
 */
export function installSettings({ settingsPath, templatePath, home, check = false }) {
	const templateText = fillTemplate(readFileSync(templatePath, "utf8"), home);
	if (!existsSync(settingsPath)) {
		if (check) return { ok: false, lines: [`MISSING     ${settingsPath}`] };
		mkdirSync(path.dirname(settingsPath), { recursive: true });
		writeFileSync(settingsPath, templateText);
		return { ok: true, lines: [`Created from the template: ${settingsPath}`] };
	}

	const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
	const template = JSON.parse(templateText);
	const dead = removeDeadHooks(settings, template, home);
	const hooks = addMissingHooks(settings, template);
	const guards = syncGuardHooks(settings, template);
	const replaced = removeReplacedRules(settings);
	const rules = addMissingPermissions(settings, template);
	const attribution = applyAttribution(settings, template);
	const lock = applyBypassLock(settings, template);
	const changes = [dead, hooks, guards, replaced, rules, attribution, lock].flat().length;

	if (check) {
		return {
			ok: changes === 0,
			lines: [
				hooks.length === 0
					? "ok          Claude Code hooks registered"
					: `MISSING     unregistered hooks: ${hooks.join(", ")}`,
				dead.length === 0
					? "ok          every hook has its file"
					: `DEAD        hooks whose file is gone: ${dead.join(", ")}`,
				guards.length === 0
					? "ok          guard hooks stop on failure and see the template's tools"
					: `MISSING     guard hook settings: ${guards.join(", ")}`,
				rules.length === 0
					? "ok          template deny/ask rules"
					: `MISSING     template rules: ${rules.join(", ")}`,
				replaced.length === 0
					? "ok          no rule the template replaced"
					: `OLD         rules the template replaced: ${replaced.join(", ")}`,
				attribution.length === 0
					? "ok          no attribution lines in commits and PRs"
					: "MISSING     attribution differs from the template",
				lock.length === 0
					? "ok          the mode that skips permissions is off"
					: "MISSING     disableBypassPermissionsMode: the mode that skips permissions is on",
			],
		};
	}
	if (changes === 0) {
		return {
			ok: true,
			lines: ["Already has the template's hooks, guard settings, rules, attribution and bypass lock - skip"],
		};
	}

	const backup = writeWithBackup(settingsPath, settings);
	return {
		ok: true,
		lines: [
			...(dead.length > 0 ? [`Hooks without their file removed: ${dead.join(", ")}`] : []),
			...(hooks.length > 0 ? [`Hooks registered: ${hooks.join(", ")}`] : []),
			...(guards.length > 0 ? [`Guard hooks set: ${guards.join(", ")}`] : []),
			...(replaced.length > 0 ? [`Old rules removed: ${replaced.join(", ")}`] : []),
			...(rules.length > 0 ? [`Rules added: ${rules.join(", ")}`] : []),
			...(attribution.length > 0 ? ["Attribution set: no lines in commits and PRs"] : []),
			...(lock.length > 0 ? ["Mode that skips permissions turned off"] : []),
			`Backup of the previous file: ${backup}`,
		],
	};
}

// Runs only from the command line, not when the test imports it. Both sides are real paths: run
// through the ~/.claude/tools link, argv holds the link and import.meta.url the file it points to.
const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked === realpathSync(fileURLToPath(import.meta.url))) {
	const { values } = parseArgs({
		options: {
			check: { type: "boolean", default: false },
			uninstall: { type: "boolean", default: false },
			settings: { type: "string", default: path.join(homedir(), ".claude", "settings.json") },
			template: {
				type: "string",
				default: fileURLToPath(new URL("../settings.template.json", import.meta.url)),
			},
			home: { type: "string", default: homedir() },
		},
	});
	const result = values.uninstall
		? uninstallSettings({ settingsPath: values.settings, home: values.home })
		: installSettings({
				settingsPath: values.settings,
				templatePath: values.template,
				home: values.home,
				check: values.check,
			});
	for (const line of result.lines) console.log(`  ${line}`);
	process.exitCode = result.ok ? 0 : 1;
}
