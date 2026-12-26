# Global Claude Code layer

**Universal** Claude Code behavior, the same on any project, PC and operating
system. What is specific to a project lives in that project's repo; what is
specific to a machine stays local (it is not versioned).

## What is here (generic, no personal data)

Each file is linked to the same path under `~/.claude/` unless it says otherwise. "Portable"
means it runs on Windows and Linux.

- **`CLAUDE.md`**: universal rules: English-only repos, work folder, editing with Edit/Write, confirming before deleting, no private data in a public repo, interaction. It also includes the names the user gives to the agents, from the file Creaskar Office keeps in the home folder.
- **`rules/global-close-at-the-root.md`**: global rule (Spanish): fix the cause everywhere it happens, remove what a change leaves unused, and open an issue for what has to wait. A repo with its own version leaves this file out the same way as `repo-defaults.md`; the `global-` prefix keeps that exclusion from matching the repo's own `close-at-the-root.md`.
- **`rules/repo-conventions.md`**: global rule (Spanish, loaded in every project): what every repo has, and to report what is missing as a finding.
- **`rules/repo-defaults.md`**: global rule (Spanish): how work is done in a repo with no rules of its own: commits and pushes, delegation, findings, tasks, formatting, names, pnpm, compaction. A repo that writes all of these in its `CLAUDE.md` or `.claude/rules/` leaves this file out, so no session loads two versions of a rule:

    ```json
    { "claudeMdExcludes": ["**/.claude/rules/repo-defaults.md"] }
    ```

    That goes in the repo's `.claude/settings.json` ([memory](https://code.claude.com/docs/en/memory#exclude-specific-claude-md-files)). It leaves out whole files, which is why these rules are not in `CLAUDE.md`: what protects any folder stays there and always loads.
- **`skills/new-repo/`**: global skill (Spanish) that creates a well-built repo or completes an existing one: GitHub description and topics, `main` protection, license, README with a diagram, CHANGELOG, `CLAUDE.md`, formatting, CI and the organization's brain catalog. Its `docs-standard.md` is the documentation standard of every repo (which files each kind of repo carries, their section order and how they are written), with English templates in `templates/`. Company specifics live in each company's brain.
- **`statusline.mjs`**: the status line (model, context in tokens, folder).
- **`hooks/block-shell-edits.mjs`**: `PreToolUse` hook that enforces editing with Edit/Write: it blocks `sed -i`, redirections and heredocs, and lets temporary files through. Portable.
- **`hooks/floor-guard.mjs`**: `PreToolUse` hook with the machine's universal floor: it denies a forced push, `git reset --hard`, deleting a drive or the home folder, formatting a disk, and reading, copying, moving, packing or sending a secret (a key, a token file, a real `.env`, an editor's copy of one) through the shell, also through a list piped to a reader, a loop, from inside its folder after a `cd`, or in a search of the whole settings folder. `cp .env.example .env` passes. `grep -r` over the whole home or `~/.claude` is denied too, since it prints the hidden session files; `rg` skips them and passes. It also denies the shell the folders that `~/.claude/settings.json` denies to the read tool. Code in the command that opens a secret (`node -e`, `python -c`, `ReadAllText`), printing the variables of a loaded `.env`, and printing a session token (`gh auth token`) are denied; loading a `.env` to run something (`source .env`, `--env-file .env`) and searching for the text `.env` pass. Known limits, which pass: a script file that opens the secret by itself, and a path put together from pieces. Only an isolated shell closes those, and Claude Code's sandbox does not run on native Windows. It knows no repo; each repo carries its own policy in its `.claude/`, and since every matching hook runs and the most restrictive wins, a repo can only add to the floor. It never asks, so no agent waits for the user: when it cannot read its input or those settings, or does not finish in 8 s, it denies and says how to go on. To undo a change to it, `git revert <commit>` in this repo: the hook is a link, so it takes effect at once. Portable.
- **`hooks/follow-ci.mjs`**: `PostToolUse` and `Stop` hook that finishes a push only when its CI is green: after a `git push` of a branch it records the repository and commit, and the turn cannot end while that run is queued, running or red. A later green run on the same branch settles a red one. A tag push, or a commit with no run after two minutes, is not followed. Portable.
- **`hooks/reply-in-spanish.mjs`**: `PostToolUse` and `Stop` hook that keeps replies in Spanish: after each tool it warns Claude if what it last wrote is in English, and it blocks a turn that ends in English. It ignores code, paths and identifiers. Portable.
- **`hooks/session-sync.mjs`**: `SessionStart` hook that puts the repo and the company brain next to it (`../brain`) at their remote's commit (a fast-forward of a clean clone; one with local work is only reported), and reports in red the commits due to be pushed and each workflow whose last run failed. In a repo whose settings leave `repo-defaults.md` out with `claudeMdExcludes`, it only updates the brain. A branch that follows no remote one is skipped. Portable.
- **`settings.template.json`** (a template, not linked): the portable base for `settings.json`, with generic secret `deny`/`ask` rules, the hooks and status line, `skillOverrides` and the preferences that hold on any PC (`theme`, `tui`, `autoUpdatesChannel`). The two command guards (`block-shell-edits` and `floor-guard`) see Bash, PowerShell and the app's terminal (`mcp__terminal__run_in_terminal`), and carry `"onFailure": "block"` (Claude Code 2.1.295 or later): a guard that does not start, crashes or outlives its 10 s timeout stops the call instead of letting it through unguarded. Each guard answers `ask` after 8 s of its own, so one that only runs slow asks instead of stopping every call; `hooks/guard-deadline.test.mjs` tests both. Claude Code runs every hook through its link, so `hooks/linked-hooks.test.mjs` runs each one that way.
- **`check-budget.mjs`** (a script, not linked): counts the lines of what loads into a session's context (`CLAUDE.md`, the rules and the skill) and fails if they exceed their budget. Hooks and scripts never load, so they have no cap. Run by `tools/check.ps1` and CI; on its own, `node 50-claude/check-budget.mjs`. Portable.
- **`links.json`** (data, not linked): the layer's links, with `source` relative to `50-claude/`, `target` relative to `~/.claude/`, and a `label`. `lib/links.ps1` here and `lib/links.sh` in dotfiles-parrot read it, so a new piece reaches both systems with one entry.
- **`tools/`**: shared scripts any repo or installer runs with `node`, each with its tests.
  - **`command-guard.mjs`** runs both command guards: it reads the command, denies what the guard
    finds, logs it and answers in time. Each guard only says which rule a command breaks.
  - **`guard-log.mjs`** keeps the log of `floor-guard.mjs` and `block-shell-edits.mjs`, so a wrong
    denial or a guard that fails can be found and repaired: one JSON line in
    `~/.claude/guard-log.jsonl` per event, with `at`, `session`, `dir`, `hook`, `kind` (`denied` or
    `failed`) and the `rule` or the kind of `error`. It never holds the command, which may carry a
    secret. Past 512 KB it moves to `guard-log.1.jsonl`. A log that cannot be written changes
    nothing in the answer. A guard that does not start, or that Claude Code stops, logs nothing.
  - **`check-comments.mjs`** fails on a Spanish code comment and prints its exemptions; a repo configures it with `.claude/comments.json` ([comments](../docs/contributing/comments.md#the-check-in-any-repo)). Portable.
  - **`check-docs.mjs`** fails on a translated copy (`X.es.md`), a language selector, a broken link or anchor, or a table row over 120 characters. It leaves out every `CLAUDE.md` and `.claude/`; a repo adds its own with `--exclude`. Portable.
  - **`install-settings.mjs`** creates `~/.claude/settings.json` from the template, or adds the hooks and `deny`/`ask` rules it lacks, gives the guard hooks the template's `onFailure` and matcher, turns off the mode that skips permissions, and takes out the hooks of `~/.claude` whose file is gone and the secret rules the template replaced, with a dated backup; `--check` only reports, and `--uninstall` only takes out what the removed links served. The installer of each system calls it (`install.ps1` here, `install.sh` in dotfiles-parrot). Portable.
- **`entorno.template.md`** (a template, not linked): the sections of the local `~/.claude/entorno.md` (Spanish, like `CLAUDE.md`), valid on Windows and Linux, with no data from any machine.

## What is NOT versioned (stays local, per machine)

- **`~/.claude/entorno.md`**: the machine's physical details (disks, paths, user)
  and private data. Each PC has its own. It **never** goes into a public repo.
- **`~/.claude/settings.json`**: it has paths with your username, `autoMode` (which
  each machine generates and which is only read from the global settings) and
  plugins. It stays local.
- History, sessions, memory (`~/.claude/projects/**`), caches, `file-history`.

## Setting up a new machine (Windows or Linux)

Each system has its own installer: `.\install.ps1` of this repo on Windows (needs
Developer Mode or admin for symlinks), and `./install.sh` of
[dotfiles-parrot](https://github.com/M1gu3l4ngel/dotfiles-parrot) on Linux, which
links this folder from a clone of this repo. Both meet the same contract, so the
layer is the same on every machine:

1. **Links.** Each entry of `links.json` becomes a symlink from
   `50-claude/<source>` to `~/.claude/<target>`; folders are linked whole. A real
   file in the way is moved to `<file>.pre-dotfiles.bak` first. A link to something
   this repo no longer has is removed (`.\install.ps1`).
2. **Settings.** `~/.claude/settings.json` is merged, never linked, by
   `tools/install-settings.mjs`:
    - If the machine has none, it is created from `settings.template.json` with
      `REPLACE_WITH_HOME` replaced by the real home (`C:/Users/<user>` or
      `/home/<user>`). The hook paths are quoted, so a home with spaces works.
    - If it exists, only the template hooks and `deny`/`ask` rules it lacks are
      added (a linked hook does not run until it is registered here, and a new
      security rule has to reach every machine), with a dated `.pre-dotfiles.bak`
      backup first. A template hook already registered takes the template's
      `onFailure`, and its group the template's matcher when every hook in it is
      the template's. A hook of `~/.claude` whose file is gone is taken out,
      because it would fail on every call; everything else in the file stays as it
      was.
    - To undo the failure mode, take `"onFailure": "block"` out of the two guards
      in `~/.claude/settings.json` (or restore the `.pre-dotfiles.bak` the
      installer left), and out of the template, or the next install puts it back.
    - `disableBypassPermissionsMode` is set to `"disable"` even where a machine
      changed it: it turns off `bypassPermissions`, the mode that skips the
      permission checks
      ([settings](https://code.claude.com/docs/en/settings-reference#permissions-disablebypasspermissionsmode)).
      Auto mode is another one and stays on.
3. **Check.** A mode that changes nothing reports the links and the settings
   (`.\install.ps1 -Check` here). The settings part is the same command on any
   system:

    ```bash
    node ~/.claude/tools/install-settings.mjs --check
    ```

4. **After each pull.** A git `post-merge` hook runs the installer again, so a new
   link, hook or rule reaches every machine with the pull.
5. **Local files.** Create your `~/.claude/entorno.md` with that machine's details
   (not versioned), copying the sections of `entorno.template.md`.

The secret patterns contain no personal data and work on Windows and Linux. Each one starts with
`//**/`, any folder of the machine, or `~/`, the home folder: without that anchor a rule only holds
inside the session's folders ([permissions](https://code.claude.com/docs/en/permissions#read-and-edit)),
and a test fails if one loses it.

- `deny` blocks keys, credentials, token files and real `.env` files. The `.env` files are listed by
  name, so `.env.example` stays readable: a `!` exception does not reach an anchored rule.
- `deny` also blocks the copies VS Code keeps under another name, its local history (`User/History`) and
  its unsaved files (`Backups`): on Windows, macOS and Linux, in WSL or over SSH, and in Insiders,
  VSCodium and Cursor. `floor-guard.mjs` denies the same folders to the shell.
- `*.pem` and `*.key` stay in `ask`: some are public certificates.
- To protect a private folder, add `Read(//**/<folder>/**)` to the `deny` of your own
  `~/.claude/settings.json`. `floor-guard.mjs` reads it there and denies the folder to the shell too.
