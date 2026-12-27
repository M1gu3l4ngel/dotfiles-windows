// Tests for the settings merge: it creates the file, adds only what is missing, keeps the
// machine's own entries, backs up before writing and never writes in --check mode.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	addMissingPermissions,
	applyAttribution,
	applyBypassLock,
	fillTemplate,
	installSettings,
	removeDeadHooks,
	removeReplacedRules,
	syncHooks,
	uninstallSettings,
} from "./install-settings.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "install-settings-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const template = {
	permissions: { deny: ["Read(//**/.ssh/**)", "Read(//**/.gnupg/**)"], ask: ["Read(//**/.env)"] },
	hooks: {
		PreToolUse: [
			{
				matcher: "Bash|PowerShell",
				hooks: [{ type: "command", command: 'node "REPLACE_WITH_HOME/.claude/hooks/a.mjs"' }],
			},
		],
		Stop: [{ hooks: [{ type: "command", command: 'node "REPLACE_WITH_HOME/.claude/hooks/b.mjs"' }] }],
	},
};
const templatePath = path.join(dir, "template.json");
writeFileSync(templatePath, JSON.stringify(template));

test("a missing file is created with the real home, and --check only reports it", () => {
	const settingsPath = path.join(dir, "new", "settings.json");
	const checked = installSettings({ settingsPath, templatePath, home: "C:\\Users\\x", check: true });
	assert.equal(checked.ok, false);
	assert.throws(() => readFileSync(settingsPath));

	installSettings({ settingsPath, templatePath, home: "C:\\Users\\x" });
	const created = readFileSync(settingsPath, "utf8");
	assert.match(created, /C:\/Users\/x\/\.claude\/hooks\/a\.mjs/);
	assert.doesNotMatch(created, /REPLACE_WITH_HOME/);
});

test("hooks are added by event and file, into the group with the same matcher", () => {
	const settings = {
		hooks: { PreToolUse: [{ matcher: "Bash|PowerShell", hooks: [{ command: "node mine.mjs" }] }] },
	};
	const filled = JSON.parse(fillTemplate(JSON.stringify(template), "/home/x y"));
	const added = syncHooks(settings, filled);
	assert.deepEqual(added, ["PreToolUse: a.mjs", "Stop: b.mjs"]);
	assert.equal(settings.hooks.PreToolUse.length, 1);
	assert.equal(settings.hooks.PreToolUse[0].hooks.length, 2);
	assert.deepEqual(syncHooks(settings, filled), []);
});

/** A home folder, with a space and a dot in its name, that holds only `hooks/own.mjs`. */
function createHome() {
	const home = path.join(mkdtempSync(path.join(dir, "home-")), "a.b user");
	mkdirSync(path.join(home, ".claude", "hooks"), { recursive: true });
	writeFileSync(path.join(home, ".claude", "hooks", "own.mjs"), "");
	/** @param {string} file */
	const hook = (file) => ({ command: `node "${home.replaceAll("\\", "/")}/.claude/${file}"` });
	return { home, hook };
}

test("a hook started without a shell is removed too when its file is gone", () => {
	const { home } = createHome();
	const direct = (/** @type {string} */ file) => ({ command: "node", args: [path.join(home, ".claude", "hooks", file)] });
	const settings = { hooks: { Stop: [{ hooks: [direct("gone.mjs"), direct("own.mjs")] }] } };
	assert.deepEqual(removeDeadHooks(settings, {}, home), ["Stop: gone.mjs"]);
	assert.deepEqual(settings.hooks.Stop, [{ hooks: [direct("own.mjs")] }]);
});

test("a hook whose file is gone is removed, with the group it leaves empty, and any other stays", () => {
	const { home, hook } = createHome();
	const elsewhere = { command: 'node "D:/repo/.claude/hooks/gone.mjs"' };
	const shipped = { hooks: { Stop: [{ hooks: [hook("hooks/unlinked.mjs")] }] } };
	const settings = {
		hooks: {
			SessionStart: [{ matcher: "startup|clear", hooks: [hook("hooks/gone.mjs"), hook("hooks/own.mjs")] }],
			PostToolUse: [
				{ matcher: "Write", hooks: [hook("old/hooks/gone-too.mjs")] },
				{ matcher: "Bash", hooks: [elsewhere] },
			],
			Stop: [{ hooks: [hook("hooks/unlinked.mjs")] }],
		},
	};
	assert.deepEqual(removeDeadHooks(settings, shipped, home), ["SessionStart: gone.mjs", "PostToolUse: gone-too.mjs"]);
	assert.deepEqual(settings.hooks, {
		SessionStart: [{ matcher: "startup|clear", hooks: [hook("hooks/own.mjs")] }],
		PostToolUse: [{ matcher: "Bash", hooks: [elsewhere] }],
		Stop: [{ hooks: [hook("hooks/unlinked.mjs")] }],
	});
	assert.deepEqual(removeDeadHooks(settings, shipped, home), []);
});

test("uninstalling takes out the hooks and status line whose links are gone, with a backup", () => {
	const { home, hook } = createHome();
	const settingsPath = path.join(home, ".claude", "settings.json");
	const settings = {
		model: "mine",
		hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ ...hook("hooks/guard.mjs"), onFailure: "block" }, hook("hooks/own.mjs")] }] },
		statusLine: { type: "command", ...hook("statusline.mjs") },
	};
	writeFileSync(settingsPath, JSON.stringify(settings));

	assert.match(uninstallSettings({ settingsPath, home }).lines[0], /guard\.mjs, statusLine/);
	assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")), {
		model: "mine",
		hooks: { PreToolUse: [{ matcher: "Bash", hooks: [hook("hooks/own.mjs")] }] },
	});
	assert.equal(readdirSync(path.dirname(settingsPath)).filter((f) => f.includes(".pre-dotfiles.bak.")).length, 1);
	assert.match(uninstallSettings({ settingsPath, home }).lines[0], /skip/);
});

test("the template registers no hook file the layer does not ship", () => {
	const layerDir = fileURLToPath(new URL("..", import.meta.url));
	const text = readFileSync(path.join(layerDir, "settings.template.json"), "utf8");
	const files = [...text.matchAll(/REPLACE_WITH_HOME\/\.claude\/([\w./-]+\.mjs)/g)].map((match) => match[1]);
	assert.ok(files.length > 0);
	for (const file of files) assert.ok(existsSync(path.join(layerDir, file)), file);
});

test("a registered hook takes the template's form, and the machine's own hooks stay in their group", () => {
	const guard = { command: "node", args: ["C:/h/.claude/hooks/a.mjs"], onFailure: "block" };
	const filtered = ["Bash(git *)", "PowerShell(git *)"].map((filter) => ({ if: filter, command: "node", args: ["C:/h/.claude/hooks/b.mjs"] }));
	const shipped = {
		hooks: {
			PreToolUse: [{ matcher: "Bash|PowerShell|Terminal", hooks: [guard] }],
			PostToolUse: [{ matcher: "Bash|PowerShell", hooks: filtered }],
		},
	};
	const mine = [{ command: "node C:/h/.claude/hooks/mine.mjs" }, { command: "node D:/repo/.claude/hooks/a.mjs" }, { command: "echo hi" }];
	const settings = {
		hooks: {
			PreToolUse: [{ matcher: "Bash", hooks: [{ command: "node C:/h/.claude/hooks/a.mjs" }, ...mine] }],
			PostToolUse: [{ matcher: "Bash|PowerShell", hooks: [{ command: 'node "C:\\h\\.claude\\hooks\\b.mjs"' }] }],
		},
	};
	assert.deepEqual(syncHooks(settings, shipped), ["PreToolUse: a.mjs", "PostToolUse: b.mjs"]);
	assert.deepEqual(settings.hooks, {
		PreToolUse: [
			{ matcher: "Bash", hooks: mine },
			{ matcher: "Bash|PowerShell|Terminal", hooks: [guard] },
		],
		PostToolUse: [{ matcher: "Bash|PowerShell", hooks: filtered }],
	});
	assert.deepEqual(syncHooks(settings, shipped), []);
});

test("the template starts every hook without a shell", () => {
	const shipped = JSON.parse(readFileSync(new URL("../settings.template.json", import.meta.url), "utf8"));
	const hooks = Object.values(shipped.hooks).flatMap((groups) => groups.flatMap((/** @type {any} */ group) => group.hooks));
	assert.ok(hooks.length > 0);
	for (const hook of hooks) {
		assert.equal(hook.command, "node");
		assert.equal(hook.args.length, 1);
	}
});

test("missing rules are added after the machine's own", () => {
	const settings = { permissions: { deny: ["Edit(//c/Windows/**)", "Read(//**/.ssh/**)"] } };
	const added = addMissingPermissions(settings, template);
	assert.deepEqual(added, ["deny: Read(//**/.gnupg/**)", "ask: Read(//**/.env)"]);
	assert.deepEqual(settings.permissions.deny, [
		"Edit(//c/Windows/**)",
		"Read(//**/.ssh/**)",
		"Read(//**/.gnupg/**)",
	]);
});

test("attribution is set to the template's, also over the machine's own", () => {
	const withAttribution = { attribution: { commit: "", pr: "" } };
	const settings = { attribution: { commit: "Co-Authored-By: someone" } };
	assert.deepEqual(applyAttribution(settings, withAttribution), ["attribution"]);
	assert.deepEqual(settings.attribution, { commit: "", pr: "" });
	assert.deepEqual(applyAttribution(settings, withAttribution), []);
	assert.deepEqual(applyAttribution({}, template), []);
});

test("runs from the command line also through a link, as ~/.claude/tools is", () => {
	const linkDir = path.join(dir, "linked-tools");
	symlinkSync(path.dirname(fileURLToPath(import.meta.url)), linkDir, "junction");
	const settingsPath = path.join(dir, "cli", "settings.json");
	const run = () =>
		execFileSync(process.execPath, [
			path.join(linkDir, "install-settings.mjs"),
			"--check",
			"--settings",
			settingsPath,
			"--template",
			templatePath,
		]);
	assert.throws(run, (/** @type {any} */ error) => error.status === 1 && /MISSING/.test(String(error.stdout)));
});

test("the template turns off the mode that skips permissions, also where a machine changed it", () => {
	const shipped = JSON.parse(readFileSync(new URL("../settings.template.json", import.meta.url), "utf8"));
	assert.equal(shipped.permissions.disableBypassPermissionsMode, "disable");
	for (const permissions of [undefined, { deny: ["own"] }, { deny: ["own"], disableBypassPermissionsMode: "other" }]) {
		const settings = { permissions };
		assert.deepEqual(applyBypassLock(settings, shipped), ["disableBypassPermissionsMode"]);
		assert.deepEqual(settings.permissions, { ...permissions, disableBypassPermissionsMode: "disable" });
		assert.deepEqual(applyBypassLock(settings, shipped), []);
	}
	assert.deepEqual(applyBypassLock({}, template), []);
});

test("--check reports a machine without the bypass lock, and the install sets it", () => {
	const folder = mkdtempSync(path.join(dir, "lock-"));
	const settingsPath = path.join(folder, "settings.json");
	const lockedTemplate = path.join(folder, "template.json");
	writeFileSync(lockedTemplate, JSON.stringify({ permissions: { disableBypassPermissionsMode: "disable" } }));
	writeFileSync(settingsPath, JSON.stringify({ model: "mine" }));
	const options = { settingsPath, templatePath: lockedTemplate, home: "/home/x" };

	const checked = installSettings({ ...options, check: true });
	assert.equal(checked.ok, false);
	assert.match(checked.lines.join("\n"), /MISSING +disableBypassPermissionsMode/);
	installSettings(options);
	assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).permissions.disableBypassPermissionsMode, "disable");
	assert.equal(installSettings({ ...options, check: true }).ok, true);
});

test("every secret rule of the template holds outside the session's folder", () => {
	const shipped = JSON.parse(readFileSync(new URL("../settings.template.json", import.meta.url), "utf8")).permissions;
	const rules = [...shipped.deny, ...shipped.ask].filter((rule) => rule.startsWith("Read("));
	assert.ok(rules.length > 0);
	for (const rule of rules) assert.match(rule, /^Read\((?:\/\/|~\/)/, `${rule} has no // or ~/ anchor`);
	assert.deepEqual(removeReplacedRules({ permissions: structuredClone(shipped) }), []);
});

test("the rules the template replaced go, and the machine's own stay", () => {
	const own = ["Edit(//c/Windows/**)", "Read(**/vault/**)"];
	const settings = { permissions: { deny: ["Read(**/.env.*)", ...own, "Read(!**/*.example)"], ask: ["Read(**/*.pem)"] } };
	assert.deepEqual(removeReplacedRules(settings), [
		"deny: Read(**/.env.*)",
		"deny: Read(!**/*.example)",
		"ask: Read(**/*.pem)",
	]);
	assert.deepEqual(settings.permissions, { deny: own, ask: [] });
	assert.deepEqual(removeReplacedRules({}), []);
});

test("an existing file is completed with a backup, and a second run changes nothing", () => {
	const folder = mkdtempSync(path.join(dir, "existing-"));
	const settingsPath = path.join(folder, "settings.json");
	writeFileSync(settingsPath, JSON.stringify({ model: "mine", permissions: { deny: [] } }));

	assert.equal(installSettings({ settingsPath, templatePath, home: "/home/x", check: true }).ok, false);
	installSettings({ settingsPath, templatePath, home: "/home/x" });
	const merged = JSON.parse(readFileSync(settingsPath, "utf8"));
	assert.equal(merged.model, "mine");
	assert.equal(merged.permissions.deny.length, 2);
	assert.equal(readdirSync(folder).filter((f) => f.includes(".pre-dotfiles.bak.")).length, 1);

	const again = installSettings({ settingsPath, templatePath, home: "/home/x" });
	assert.match(again.lines[0], /skip/);
	assert.equal(installSettings({ settingsPath, templatePath, home: "/home/x", check: true }).ok, true);
});
