# Changelog

Notable changes to the project. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[semantic versioning](https://semver.org/).

## [Unreleased]

**To update:** the pull runs the installer by itself (`githooks/post-merge`). If Claude Code then stops
every command because it cannot find `block-shell-edits.mjs`, the installer did not run: run
`.\install.ps1` in the repo folder from a normal PowerShell window, outside Claude Code.

### Added

- `new-repo` brings a Playwright configuration for the repos with a web interface.
- The Oxc extension of VS Code, which shows what Oxlint finds while you edit.
- `floor-guard.mjs` denies the git help that opens a page in the browser, and names `git <command> -h`.

### Changed

- Every session loads two global files instead of four: `repo-defaults.md` takes in
  `global-close-at-the-root.md`, and what `repo-conventions.md` listed is in the `new-repo` skill. The
  installer removes the links of the two files that are gone.
- The global `CLAUDE.md` also asks who could misuse a change that touches access, data or keys, takes
  what comes from outside as data, and says how several agents share one PC. A repo that leaves out
  `repo-defaults.md` keeps them.
- `new-repo` asks every repo with JavaScript or TypeScript to lint with Oxlint.
- The Claude Code hooks start fewer processes: each one runs without a shell, `floor-guard.mjs` also
  denies editing files through the shell in the place of `block-shell-edits.mjs`, and `follow-ci.mjs`
  runs only after a git command. `install-settings.mjs` registers the template's hooks as the
  template does, also where a machine changed them.
- `docs/gpg-signing.md` caches the signing passphrase for 24 hours, and says that reloading the agent
  forgets it.

### Fixed

- `follow-ci.mjs` no longer waits for a run after a push that only deletes branches, and follows one
  whose output goes to a command with `-n`, as in `git push origin main | tail -n 1`.
- `follow-ci.mjs` holds a turn only for the runs that its own push started: not after
  `git push --help` or a commit message that mentions a push, not for runs started by hand or by a
  schedule on the same commit, and not for a branch whose push starts no run.
- `follow-ci.mjs` no longer holds every turn for a red CI that waits for someone else: an open issue
  with `CI red: <commit>` owns it.
- `extensions.txt` installs the native TypeScript extension, which the VS Code settings turn on.

## [2.0.0] - 2026-12-26

The Claude Code layer protects the whole machine, any repo can use its tools, and the
documentation is in one language.

**To update from 1.0.0:** `git pull` and run `.\install.ps1`. It links the new pieces, removes the
links to the retired ones and updates `~/.claude/settings.json` with a backup. Node now comes from
fnm: run `.\bootstrap.ps1` to install it.

### Added

- **Protection of secrets and of the machine.**
    - `floor-guard.mjs`: a hook that denies a forced push, `git reset --hard`, deleting a drive or the
      home folder, formatting a disk, and reading or sending a secret through the shell. It knows no
      project; each repo adds its own policy.
    - A log of what the two command guards deny and of their failures, without the command, in
      `~/.claude/guard-log.jsonl`.
    - Rules that deny Claude Code the token files of Railway, Supabase and the GitHub CLI, `.gnupg`,
      the Linux secret stores, and the history and unsaved files of VS Code, VSCodium and Cursor.
    - `settings.template.json` turns off `bypassPermissions`, the mode that skips the permission checks.
    - VS Code keeps no local history of `.env*` files.
- **Hooks for the work with git.**
    - `follow-ci.mjs`: a push is finished only when its CI is green.
    - `session-sync.mjs`: a session starts with the repo and its company brain up to date, and reports
      the workflows whose last run failed.
- **Global rules**, in `50-claude/rules/`: what every repo has, how work is done in a repo with no rules
  of its own, and closing everything at the root. A repo with its own version leaves a file out with
  `claudeMdExcludes`.
- **`new-repo`**: a skill that creates a well-built repo or completes an existing one, with a
  documentation standard, English templates and the ruleset that protects `main`.
- **Tools any repo can run**, in `50-claude/tools/`, linked as `~/.claude/tools`: `check-comments.mjs`
  fails on a Spanish code comment or test name, `check-docs.mjs` checks the documents, and
  `install-settings.mjs` merges the settings template.
- **`15-git/`**: the git configuration, linked by `install.ps1`. Each remote picks its GitHub account by
  owner; the identity, the signing key and the work organizations stay in `~/.gitconfig.local`.
- **Community files**: `SECURITY.md`, `CODE_OF_CONDUCT.md`, and the pull request and issue templates.

### Changed

- **Breaking:** Node comes from fnm instead of nvm-windows. Each terminal switches to the repo's
  version on entering it, and the default one stays on the PATH for apps that start without a profile.
- **Breaking:** the documentation is English only, and so are code comments, script output and test
  names, following `docs/contributing/comments.md`.
- `bootstrap.ps1` writes the git identity to `~/.gitconfig.local`, from `-GitName` and `-GitEmail`,
  instead of using `git config --global`. `install.ps1 -Check` reports a missing one.
- The global `CLAUDE.md` keeps only what holds in any folder, on Windows and Linux.
- The links of the Claude Code layer live in `50-claude/links.json`, which dotfiles-parrot also reads.
- A command guard that does not start, crashes or runs out of time stops the command instead of
  letting it through, and it also sees the app's terminal. None asks, so no agent waits for the user.
- `check-docs.mjs` replaces `tools/check-docs.ps1`. It also checks the table width, the community files
  and the README's header and closing.
- `check-budget.mjs` caps only what loads into a session's context.
- VS Code uses the native TypeScript server.
- The placeholder of `settings.template.json` is `REPLACE_WITH_HOME`.
- CI installs a fixed version of PSScriptAnalyzer.

### Removed

- **Breaking:** the task panel, `50-claude/panel/`, with its hooks and each repo's `.claude/panel.json`.
  Pending work is one GitHub issue per task, in its project's repo.
- **Breaking:** `block-forbidden-commands.mjs` and `hooks.local.example.json`: `floor-guard.mjs` takes
  their place, with no list of repos.
- The `.es.md` copies and the language selectors.

### Fixed

- The secret rules of `settings.template.json` hold on the whole machine: without an anchor they only
  protected the session's folder.
- `install.ps1` removes the links to a piece the repo no longer has, and takes out of
  `~/.claude/settings.json` the hooks whose file is gone. `uninstall.ps1` takes out those it leaves
  without a file.
- `install.ps1` also adds the template's missing `deny` and `ask` rules to existing settings.
- `githooks/post-merge` does not run in a linked worktree: a merge there pointed every link of the
  machine at a temporary folder.
- `block-shell-edits.mjs` lets `tee` write to a quoted temporary path, and denies when it cannot read
  its input.
- `tools/check.ps1` looks for the private hygiene patterns in `.claude/` too, and finds their list from
  a linked worktree.

## [1.0.0] - 2026-11-24

First release: the full Windows 11 environment, reproducible on a new PC with
one command.

### Added

- **Installation.**
    - `bootstrap.ps1`: idempotent install with a `-DryRun` mode. It sets the
      environment variables on the work disk (`D:`, or `C:` on a single-disk
      PC), installs the essential apps, the Nerd font, Node with pnpm and
      Claude Code, WSL with Ubuntu 26.04, the git identity, the links and the
      VS Code extensions.
    - `install.ps1`: the configuration symlinks from `lib/links.ps1`, with a
      `.pre-dotfiles.bak` backup of each existing file; `-Check` reports their
      state without changing anything. It replaces links to old repo paths,
      creates `~/.claude/settings.json` from the template when missing and
      registers new hooks in an existing one.
    - `uninstall.ps1`: reverts the links and restores the backups (`-DryRun`).
    - `githooks/post-merge`: re-runs `install.ps1` after each `git pull`, so a
      new link or hook reaches the other PCs with the pull alone.
- **`10-shell/`**: PowerShell 7 and Git Bash profiles with the oh-my-posh
  `capr4n` prompt, shared with dotfiles-parrot. Terminal-Icons loads lazily,
  and `tools/set-prompt-name.ps1` changes the name shown (`POSH_NAME`).
- **`20-terminal/`**: Windows Terminal with PowerShell 7 by default, Monokai,
  CaskaydiaCove Nerd Font (Nerd Fonts v3.5.1, verified by SHA-256) and copy on
  select.
- **`30-vscode/`**: settings, key bindings and 39 extensions; formatting on
  save with Prettier, PowerShell, shfmt and SQLTools, reading `.editorconfig`.
- **`40-format/`**: global Prettier and EditorConfig style for projects
  without their own, identical to the one in dotfiles-parrot.
- **`50-claude/`**: global Claude Code layer. A universal `CLAUDE.md` with a
  line budget, a status line, hooks that enforce editing with Edit/Write,
  block write git and risky commands and keep replies in Spanish, a
  `settings.json` template, the template of the local `entorno.md` and a task
  panel that any repo turns on with `.claude/panel.json`.
- **`60-apps/`**: `essential.json`, which `bootstrap.ps1` installs, and
  `optional.json`, picked on each PC, both in the `winget export` format.
- **Quality.** `tools/check.ps1` runs the same checks as CI: PowerShell syntax
  and PSScriptAnalyzer, JSON, no overlap between the app lists, public repo
  hygiene, LF line endings, bilingual documentation, the Claude Code layer
  budget, the panel tests and gitleaks. CI on GitHub Actions with actions
  pinned by commit SHA, and Dependabot to update them monthly.
- **Documentation** in English and Spanish, with a language selector: README as
  an index with a diagram, a new PC guide (`docs/getting-started`), commit
  signing, formatting, `CONTRIBUTING` and the README of each folder.

### Security

- History purged with `git-filter-repo`: a leaked API key and company
  connection data (Fabric server, corporate email, Azure IDs) that had been
  public since the initial commit were removed from **every** commit,
  authorship included. `30-vscode/vscode/settings.json` was sanitized and
  `*.local.json` added to `.gitignore`.
- `tools/check.ps1` does not keep the sensitive literals it looks for in the
  repo: it reads them from `tools/hygiene-patterns.local` (ignored by git) or
  from the `DOTFILES_HYGIENE_PATTERNS` variable.
- `block-forbidden-commands.mjs` names no repo: the repos where pushing to
  `main` is allowed come from the unversioned `~/.claude/hooks.local.json`
  (shape in `50-claude/hooks.local.example.json`).

[Unreleased]: https://github.com/M1gu3l4ngel/dotfiles-windows/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/M1gu3l4ngel/dotfiles-windows/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/M1gu3l4ngel/dotfiles-windows/releases/tag/v1.0.0
