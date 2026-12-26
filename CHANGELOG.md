# Changelog

Notable changes to the project. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[semantic versioning](https://semver.org/).

## [Unreleased]

### Removed

- The task panel: `50-claude/panel/` with its page, commands and three hooks, its link and its
  checks, and this repo's `.claude/panel.json`, `docs/tasks.md` and `docs/backlog.md`. Pending work
  is now one GitHub issue per task in each project's repo, with no private data in a public one.
- `check-docs.mjs` no longer leaves out `docs/tasks.md` and `docs/backlog.md`.

### Fixed

- The secret rules of `settings.template.json` hold on the whole machine: they had no anchor, so
  they only protected the session's folder, and another project's `.env` could be read. A test
  fails if one loses its anchor, and `install-settings.mjs` takes the old rules out. A project's
  `.railway` and `.supabase` can be read; only those of the home folder hold tokens.
- `floor-guard.mjs` denies a secret that leaves in more than one step: a list piped to a reader, a
  loop, a move, a package or an upload, a `cd` into its folder, or a search or copy of the whole
  settings folder; and `grep -r` over the whole home or `~/.claude`. `cp .env.example .env`,
  `find -type f -name .env` and a commit message that names a secret pass, and a very long command
  no longer slows it down.
- `floor-guard.mjs` also denies code in the command that opens a secret (`node -e`, `python -c`),
  printing a loaded `.env` or a session token, more readers, links to a secret, and the keys other
  tools keep in the home folder. Searching for the text `.env`, as in `grep -rn '.env' docs`, passes.
- `floor-guard.mjs` denies reading a secret with a separator inside quotes, as in
  `grep -E "A|B" .env`: it split the command there and lost sight of the file.
- `floor-guard.mjs` takes the private folders to protect from `~/.claude/settings.json` instead of
  naming one.
- `follow-ci.mjs` and `session-sync.mjs` did nothing: Claude Code runs them through their link in
  `~/.claude/hooks`, and they compared that path with the real one. `linked-hooks.test.mjs` now
  runs every hook through a link.
- `install.ps1` removes the links to a piece the repo no longer has, and `-Check` reports them;
  they stayed behind, broken, on every machine.
- `uninstall.ps1` takes the hooks and the status line it leaves without a file out of
  `~/.claude/settings.json`: the two guards would have stopped every command.
- `block-shell-edits.mjs` lets `tee` write to a quoted temporary path, denies when it cannot
  read its input, and has tests.
- `follow-ci.mjs` follows a push of a branch whose name ends in `-n`, and stops waiting for a run
  after two minutes instead of five.
- `follow-ci.mjs` lets a red commit go once a later run of its workflow on that branch is green: it
  kept asking to fix a commit that the next one had already fixed. It asks to watch a run every 60
  seconds, not every 3, which spent the account's API quota.
- `session-sync.mjs` leaves alone a repo that writes its own rules (its settings leave out
  `repo-defaults.md`) and only updates its brain, and says nothing of a branch with no remote one.
- `tools/check.ps1` looks for the private hygiene patterns in `.claude/` too, and finds their list
  from a linked worktree.
- `githooks/post-merge` no longer runs `install.ps1` in a linked worktree: a merge there pointed
  every configuration link of the machine at the worktree's temporary folder.

### Added

- The two command guards log each denial and each failure in `~/.claude/guard-log.jsonl`, without
  the command, so a wrong denial or a broken guard can be found and repaired.
- VS Code keeps no local history of `.env*` files, and `settings.template.json` and `floor-guard.mjs`
  deny Claude Code the history and unsaved files of VS Code, VSCodium and Cursor, on every system:
  they are copies under another name.
- `settings.template.json` turns off `bypassPermissions`, the mode that skips the permission checks,
  and `install-settings.mjs` sets it on every machine and reports it with `--check`.
- `check-docs.mjs` checks the README's header (centered logo with a dark version, no `#` title,
  a `---` rule, links in the order of the sections) and its closing (Contributing, Security and
  License last, each linking to its file).
- Every repo, private or public, carries README, CHANGELOG, CONTRIBUTING, CODE_OF_CONDUCT,
  SECURITY, LICENSE (proprietary when the code is not licensed) and the pull request and issue
  templates: GitHub shows them as tabs of the repository page. `check-docs.mjs` requires them
  (NOTICE too under Apache-2.0).
- `check-docs.mjs` fails on a Markdown table with a row over 120 characters, the same limit as a
  brain's check and Core's; the documentation standard says when a table is right and when a list
  is. The repo's own long tables become lists.
- `50-claude/hooks/follow-ci.mjs`: a push is finished only when its CI is green. After a `git push`
  of a branch the hook records the repository and commit, and the turn cannot end while that run is
  queued, running or red; a template release had gone out red and nobody followed it.
- Community files: `SECURITY.md` (private reports through GitHub), `CODE_OF_CONDUCT.md`
  (Contributor Covenant 2.1), the pull request template and the bug and feature request forms,
  with blank issues off and vulnerabilities sent to `SECURITY.md`. `CONTRIBUTING` follows the
  standard sections, and the README ends in Documentation, Contributing, Security and License.
- `50-claude/skills/new-repo/docs-standard.md`: the documentation standard for every repo, with
  templates in `templates/` (README, CHANGELOG, CONTRIBUTING, SECURITY,
  CODE_OF_CONDUCT, NOTICE and the GitHub templates). It sets which files a personal, shared or
  public repo carries, the license, the order and names of each file's sections and the writing
  style; `new-repo`, `repo-conventions`, the global `CLAUDE.md` and this repo's documentation
  rule point to it. The README follows it: Structure, How it works, Getting started, Usage,
  Troubleshooting, then the fixed ending.
- `tools/check.ps1` fails on a Spanish code comment (`50-claude/tools/check-comments.mjs`, with
  tests, shared with any repo through `~/.claude/tools` and configured by its
  `.claude/comments.json`) and prints what it exempts: Markdown, string literals and terms quoted with «» or backticks.
- `install.ps1` also adds the template's missing `deny`/`ask` rules to an existing
  `~/.claude/settings.json`, and `-Check` reports them; the template denies reading `.gnupg`
  and the Linux secret stores (`.password-store`, `.local/share/keyrings`).
- `new-repo` creates the `Protect main` ruleset (no deletion, no force push) with the repo,
  from `skills/new-repo/rulesets/protect-main.json`, and `repo-conventions` asks for it.
- `50-claude/skills/new-repo`: global skill that creates a well-built repo, or
  completes an existing one (GitHub description and topics, license,
  README with a diagram, CHANGELOG, `CLAUDE.md`, formatting, CI and the brain
  catalog), and `50-claude/rules/repo-conventions.md`, a short global rule that
  points to it and reports what a repo is missing. Linked by `install.ps1`.
- `15-git/`: the git configuration, linked by `install.ps1`. Each remote picks
  its GitHub account by owner; client and work organizations stay in the
  machine's `~/.gitconfig.local`, never in this public repo, and so does the
  signing key, which is specific to each machine.
- `repo-conventions`: the Node version lives only in `engines.node`, exact when
  deployed and a minimum when others install it.

### Changed

- A new repo lints with Oxlint instead of ESLint: the `new-repo` skill and its VS Code templates,
  whose lint task reads Oxlint's own output.
- A new global rule, `50-claude/rules/global-close-at-the-root.md`, asks to close everything at the
  root: fix the cause wherever it happens, remove what a change leaves unused, and open an issue
  for what depends on something else. A repo with its own version leaves it out with
  `claudeMdExcludes`. `repo-defaults.md` no longer leaves everything but small fixes to the user.
- The placeholder of `settings.template.json` is `REPLACE_WITH_HOME`, in English like the rest.
- CI installs a fixed version of PSScriptAnalyzer.
- The global `CLAUDE.md` keeps only what holds in any folder. How work is done in a repo with no
  rules of its own (commits and pushes, delegation, findings, tasks, formatting, names, pnpm,
  compaction) moves to `50-claude/rules/repo-defaults.md`, which a repo that writes all of them
  leaves out with `claudeMdExcludes`, so no session loads two versions of a rule.
- Four sentences settle what the global rules said against a repo's own: in
  `repo-defaults.md`, the repo or its company's folder wins on any point it writes, and a push to
  `main` that publishes something others see is asked first; in `CLAUDE.md`, an agent deletes what
  it created in the scratch folder for its task, and a repo's rule may allow a scripted sweep.
- `install-settings.mjs` takes the hooks of `~/.claude` whose file is gone out of `settings.json`,
  with the usual backup: it only added hooks, so a retired one kept failing on every call.
- The two command guards stop the call when they fail. `settings.template.json`
  gives `block-shell-edits.mjs` and `floor-guard.mjs` `"onFailure": "block"` and adds the app's
  terminal, `mcp__terminal__run_in_terminal`, to their matcher. Neither asks, so no agent
  waits for the user: after 8 s, or when it cannot read the command, it denies and says to repeat
  it. `install-settings.mjs` brings both settings to the hooks a machine already registers.
- `15-git/README.md` chooses the GitHub account by address too, with `credential` sections in
  `~/.gitconfig.local`: the `includeIf` rules only apply inside a repository, so a `git clone`
  made Git Credential Manager ask which account to use.
- The global command hook is now a universal floor, `50-claude/hooks/floor-guard.mjs`: it denies
  a forced push, `git reset --hard`, deleting a drive or the home folder, formatting a disk, and
  reading or copying a secret through the shell. It knows no repo:
  each repo carries its own policy in its `.claude/`. It replaces `block-forbidden-commands.mjs`,
  and `hooks.local.example.json` goes with it.
- `settings.template.json` denies reading a real `.env` (an `.example` still reads) and the token
  files of Railway, Supabase and the GitHub CLI.
- `check-budget.mjs` caps only what loads into a session's context: `CLAUDE.md`, the rules and the
  skill. The status line and the hooks lose their line caps, which never saved context and forced
  code to be squeezed to fit.
- Documentation is English only: the `.es.md` copies and the language selectors are gone, the
  global rule, `docs-standard.md` and the `new-repo` templates ask for one language, and
  `check-docs.mjs` now fails on a translated copy, a selector, or a broken link or anchor.
- The git identity leaves the public repo: `15-git/gitconfig` keeps only what can be public, and
  `bootstrap.ps1` writes the name and email to `~/.gitconfig.local` from `-GitName` and
  `-GitEmail` (the owner's by default) when the machine has none, instead of
  `git config --global`, which wrote through the link into the repo. A fork commits under its own
  name, and `install.ps1 -Check` reports a missing identity.
- The README header follows the `new-repo` recipe, like the owner's other repos: logo with its
  light and dark versions, centered description, a row of links and badges. The global
  `repo-conventions` rule now asks for that header, compared with another repo of the same owner.
- `check-docs.mjs` also checks the HTML links and images (`href`, `src`, `srcset`) of a README
  header.

- `check-comments.mjs` also checks test names (node:test, Jest, Vitest, Pester, bats), and prints
  its exemptions when it fails too.

- The docs check moves from `tools/check-docs.ps1` to
  `50-claude/tools/check-docs.mjs`, with tests and the same checks, so any repo (dotfiles-parrot
  included) runs one implementation; each repo passes its own exclusions with `--exclude`.

- The Claude Code layer's links live in `50-claude/links.json`, read by `lib/links.ps1` and by
  dotfiles-parrot's `lib/links.sh`. `50-claude/tools/` is linked as `~/.claude/tools`, so any
  repo can run the shared tools.

- The `~/.claude/settings.json` merge moves from `install.ps1` to
  `50-claude/tools/install-settings.mjs` (with `--check` and tests), so dotfiles-parrot's
  `install.sh` applies the template the same way. The result is the same as before.

- The global `CLAUDE.md` works on Windows and Linux: it names "the work folder" from
  `entorno.md` instead of `D:`, asks to say which privileges a command needs, and moves the
  system traps (junctions, robocopy, deletes without a recycle bin) to `entorno.md`, whose
  template now covers both systems. Its language rule matches the comment guide: code
  comments, script output, hook messages and test names are English.

- Code comments, script output, hook messages and test names are written in
  English, following the new guide `docs/contributing/comments.md`.
- Node comes from fnm instead of nvm-windows: each terminal switches to the
  repo's version on entering it, versions live in `<disk>\Dev\fnm`, and the
  default one stays on the PATH for apps that start without a shell profile.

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

[Unreleased]: https://github.com/M1gu3l4ngel/dotfiles-windows/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/M1gu3l4ngel/dotfiles-windows/releases/tag/v1.0.0
