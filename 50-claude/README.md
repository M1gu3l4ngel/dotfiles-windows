# Global Claude Code layer

**Universal** Claude Code behavior, the same on any project, PC and operating
system. What is specific to a project lives in that project's repo; what is
specific to a machine stays local (it is not versioned).

## What is here

Nothing here holds personal data, and everything runs on Windows and Linux. `links.json` lists what
is linked under `~/.claude/`; `lib/links.ps1` here and `lib/links.sh` in dotfiles-parrot read it, so
a new piece reaches both systems with one entry.

| Path | What it is |
|---|---|
| `CLAUDE.md` | The rules that hold in any folder |
| `rules/` | [Global rules](#global-rules) a repo can leave out |
| `skills/new-repo/` | [The skill](#the-new-repo-skill) that creates or completes a repo |
| `hooks/` | [Hooks](#hooks), each with its tests |
| `statusline.mjs` | The status line: model, context in tokens, folder |
| `tools/` | [Scripts](#shared-tools) any repo or installer runs with `node` |
| `settings.template.json` | [The base](#settings) of `settings.json` (not linked) |
| `entorno.template.md` | The sections of the local `entorno.md` (not linked) |
| `check-budget.mjs` | The [line budget](#line-budget) of this layer (not linked) |

### Global rules

They are in Spanish, like `CLAUDE.md`, which also includes the names the user gives to the agents,
from the file Creaskar Office keeps in the home folder.

- **`repo-defaults.md`**: how work is done in a repo with no rules of its own: closing at the root,
  commits and pushes, delegation, findings, tasks, formatting, names, pnpm, compaction.

What every repo has is in [the skill](#the-new-repo-skill), which loads only when a repo is created or
completed.

A repo that writes all of these itself leaves the file out, so no session loads two versions of a
rule. It goes in the repo's `.claude/settings.json`
([memory](https://code.claude.com/docs/en/memory#exclude-specific-claude-md-files)):

```json
{ "claudeMdExcludes": ["**/.claude/rules/repo-defaults.md"] }
```

The exclusion works on whole files, which is why these rules are not in `CLAUDE.md`: what protects any
folder, such as the security rules and how several agents share one PC, stays there and loads also in a
repo that leaves these out. A repo could still name `CLAUDE.md` in the same setting, so read the
`claudeMdExcludes` of a clone you do not know: only a
[managed `CLAUDE.md`](https://code.claude.com/docs/en/memory#deploy-organization-wide-claude-md) cannot
be excluded. The hooks and the permissions do not depend on it.

### The new-repo skill

It creates a well-built repo or completes an existing one: GitHub description and topics, `main`
protection, license, README with a diagram, CHANGELOG, `CLAUDE.md`, formatting, CI and the
organization's brain catalog. Its `docs-standard.md` says which documents every repo carries and how
they are written, with English templates in `templates/`. Company specifics live in each company's
brain.

### Hooks

- **`floor-guard.mjs`** (before a command): the [command guard](#command-guard).
- **`follow-ci.mjs`** (after a git command, and before a turn ends): a push is finished only when its CI is
  green. The turn cannot end while a run that the push started is queued or running; a run
  started by hand, by a schedule or by a pull request does not count. A red one holds every
  turn until a later run on the same branch is green, or until an open issue of the same owner carries
  `CI red: <commit>` (its first 7 characters): so a fix that depends on someone else is not lost and
  does not stop the agent. A push that only sends tags or deletes branches, or that starts no run
  within 30 seconds, is not followed.
- **`reply-in-spanish.mjs`** (after any tool, and before a turn ends): warns Claude when what it last wrote is in English, and
  blocks a turn that ends in English. It ignores code, paths and identifiers.
- **`session-sync.mjs`** (when a session starts): brings the repo and the company brain next to it
  (`../brain`) to their remote's commit, and reports in red the commits due to be pushed and each
  workflow whose last run failed. It only fast-forwards a clean clone; one with local work is
  reported. A repo that leaves out `repo-defaults.md` only gets its brain updated, and a branch that
  follows no remote one is skipped.

Claude Code runs every hook through its link, so `linked-hooks.test.mjs` runs each one that way.

**Each hook costs a process.** With many sessions open, starting them is most of what they cost, so
the template starts each one directly, with `args`, not through a shell
([exec form](https://code.claude.com/docs/en/hooks)), and one process does all that is checked before a
command.

### Command guard

`floor-guard.mjs` reads each command of Bash, PowerShell and the app's terminal before it runs. It
knows no project: each repo adds its own policy in its `.claude/`, and the most restrictive hook wins.

What it denies:

- Editing a file through the shell: `sed -i`, redirections, heredocs into an interpreter and the like.
  Files are changed with Edit or Write. Temporary files pass.
- A forced push, `git reset --hard`, deleting a drive or the home folder, and formatting a disk.
- `git <command> --help` and `git help <command>`, which open a page in the browser on Windows.
  `git <command> -h` prints the options in the terminal and passes.
- Reading, copying, moving, packing or sending a secret: a key, a token file, a real `.env` or an
  editor's copy of one. It follows a list piped to a reader, a loop, a `cd` into the folder and code
  written in the command (`node -e`, `python -c`).
- Printing a session token (`gh auth token`) or the variables of a loaded `.env`.
- Any folder that `~/.claude/settings.json` denies to the read tool.
- `grep -r` over the whole home or `~/.claude`, which prints the hidden session files. `rg` skips them
  and passes.

What passes: `cp .env.example .env`, loading a `.env` to run something (`source .env`,
`--env-file .env`) and searching for the text `.env`.

**Known limits.** A script file that opens a secret by itself passes, and so does a path put together
from pieces. Only an isolated shell closes those, and Claude Code's sandbox does not run on native
Windows.

**When it fails.** The guard never asks, so no agent waits for the user: when it cannot read its input
or the settings, or does not finish in 8 s, it denies and says how to go on. If it does not start,
crashes or passes its 10 s timeout, the call stops, by the template's `"onFailure": "block"` (Claude
Code 2.1.295 or later). It has no `if` filter, which Claude Code applies as best it can: a guard with
one could miss a command.

**To find a wrong denial.** Each denial or failure is one JSON line in `~/.claude/guard-log.jsonl`:
`at`, `session`, `dir`, `hook`, `kind` (`denied` or `failed`) and the `rule` or the kind of `error`. It
never holds the command, which may carry a secret. Past 512 KB it moves to `guard-log.1.jsonl`. A guard
that does not start, or that Claude Code stops, logs nothing.

**To undo a change to it.** Run `git revert <commit>` in this repo: the hooks are links, so it takes
effect at once. If the commit also changed the template, run `.\install.ps1` after it.

### Shared tools

- **`check-comments.mjs`** fails on a Spanish code comment and prints its exemptions; a repo configures
  it with `.claude/comments.json` ([comments](../docs/contributing/comments.md#the-check-in-any-repo)).
- **`check-docs.mjs`** checks a repo's documents: English only, links and anchors that work, tables
  that fit, every community file and the README's header and closing. It leaves out `.claude/` and
  every `CLAUDE.md`; a repo adds its own with `--exclude`.
- **`install-settings.mjs`** merges the template into `~/.claude/settings.json`
  ([settings](#settings)). `--check` only reports, and `--uninstall` only takes out what the removed
  links served.
- **`command-guard.mjs`**, **`shell-edits.mjs`** and **`guard-log.mjs`** are parts of the command
  guard: its answer and deadline, the rules about editing through the shell, and the log.

### Line budget

`check-budget.mjs` counts the lines of what loads into a session's context (`CLAUDE.md`, the rules and
the skill) and fails past their budget. Hooks and scripts never load, so they have no cap.
`tools/check.ps1` and CI run it; on its own, `node 50-claude/check-budget.mjs`.

## What is not versioned

It stays local, on each machine:

- **`~/.claude/entorno.md`**: the machine's physical details (disks, paths, user)
  and private data. It **never** goes into a public repo.
- **`~/.claude/settings.json`**: it has paths with your username, plugins and `autoMode`, which each
  machine generates and Claude Code only reads from the global settings.
- History, sessions, memory (`~/.claude/projects/**`), caches, `file-history`.

## Setting up a new machine

Each system has its own installer: `.\install.ps1` of this repo on Windows (needs
Developer Mode or admin for symlinks), and `./install.sh` of
[dotfiles-parrot](https://github.com/M1gu3l4ngel/dotfiles-parrot) on Linux, which
links this folder from a clone of this repo. Both do the same:

1. **Links.** Each entry of `links.json` becomes a symlink from
   `50-claude/<source>` to `~/.claude/<target>`; folders are linked whole. A real
   file in the way is moved to `<file>.pre-dotfiles.bak` first. A link to something
   this repo no longer has is removed (`.\install.ps1`).
2. **Settings.** `tools/install-settings.mjs` merges the template, as [below](#settings).
3. **Check.** A mode that changes nothing reports the links and the settings
   (`.\install.ps1 -Check` here). The settings part is the same command on any
   system:

    ```bash
    node ~/.claude/tools/install-settings.mjs --check
    ```

4. **After each pull.** A git `post-merge` hook runs the installer again, so a new
   link, hook or rule reaches every machine with the pull.
5. **Local files.** Create your `~/.claude/entorno.md` with that machine's details,
   copying the sections of `entorno.template.md`.

## Settings

`settings.template.json` holds what is the same on any PC: the secret `deny`/`ask` rules, the hooks,
the status line, `skillOverrides` and preferences such as `theme`. `~/.claude/settings.json` is merged
with it, never linked:

- **A machine without one** gets it from the template, with `REPLACE_WITH_HOME` replaced by the real
  home (`C:/Users/<user>` or `/home/<user>`), also one with spaces.
- **A machine that has one** gets the `deny`/`ask` rules it lacks and the template's hooks as the
  template registers them, with a dated `.pre-dotfiles.bak` first. A change to one of those hooks is
  made in the template; a hook of your own stays as it is.
- **What is taken out**: a hook of `~/.claude` whose file is gone, because it would fail on every call,
  and the secret rules the template replaced. Everything else stays as it was.
- **`disableBypassPermissionsMode`** is always set to `"disable"`: it turns off `bypassPermissions`, the
  mode that skips the permission checks
  ([settings](https://code.claude.com/docs/en/settings-reference#permissions-disablebypasspermissionsmode)).
  Auto mode is another one and stays on.
- **To undo the failure mode**, take `"onFailure": "block"` out of the guard in the template and run the
  installer.

### Secret rules

Each rule starts with `//**/`, any folder of the machine, or `~/`, the home folder: without that anchor
it only holds inside the session's folders
([permissions](https://code.claude.com/docs/en/permissions#read-and-edit)), and a test fails if one
loses it.

- `deny` blocks keys, credentials, token files and real `.env` files. The `.env` files are listed by
  name, so `.env.example` stays readable: a `!` exception does not reach an anchored rule.
- `deny` also blocks the copies VS Code keeps under another name, its local history (`User/History`) and
  its unsaved files (`Backups`): on Windows, macOS and Linux, in WSL or over SSH, and in Insiders,
  VSCodium and Cursor.
- `*.pem` and `*.key` stay in `ask`: some are public certificates.
- To protect a private folder, add `Read(//**/<folder>/**)` to the `deny` of your own
  `~/.claude/settings.json`. `floor-guard.mjs` reads it there and denies the folder to the shell too.
