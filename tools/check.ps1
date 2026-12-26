#Requires -Version 5.1
<#
.SYNOPSIS
  Runs the repo's quality and safety checks, the same ones CI runs.

.DESCRIPTION
  Checks the syntax of every .ps1 and runs PSScriptAnalyzer, validates the pure JSON files and
  that the two app lists do not overlap, scans tracked files for user paths and company data,
  requires LF line endings, checks the English-only docs (50-claude/tools/check-docs.mjs), enforces the
  Claude Code layer's line budget, runs the hook and shared tool tests, fails on a Spanish code
  comment (50-claude/tools/check-comments.mjs, which prints its exemptions), and scans the history
  with gitleaks when it is installed.

  Exits with a non-zero code if any check fails.

.EXAMPLE
  .\tools\check.ps1
#>

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$script:failed = 0

function Pass($m) { Write-Host "[ok]  $m" -ForegroundColor Green }
function Fail($m) { Write-Host "[x]   $m" -ForegroundColor Red; $script:failed = 1 }
function Skip($m) { Write-Host "[-]   $m" -ForegroundColor Yellow }

# Tracked files, through git: leaves out .git and anything ignored.
$tracked = git -C $repo ls-files
$ps1Files = $tracked | Where-Object { $_ -like '*.ps1' } | ForEach-Object { Join-Path $repo $_ }
$binExt = '\.(png|jpg|jpeg|gif|ico|ttf|otf|woff|woff2)$'

$synOk = $true
foreach ($f in $ps1Files) {
	$er = $null
	[void][System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$null, [ref]$er)
	if ($er) { $synOk = $false; Fail "syntax: $(Split-Path $f -Leaf)"; $er | ForEach-Object { Write-Host "       $($_.Message)" } }
}
if ($synOk) { Pass "Syntax of $($ps1Files.Count) scripts" }

if (Get-Module -ListAvailable PSScriptAnalyzer) {
	$settings = Join-Path $repo 'PSScriptAnalyzerSettings.psd1'
	$issues = @()
	foreach ($f in $ps1Files) { $issues += Invoke-ScriptAnalyzer -Path $f -Settings $settings }
	if ($issues.Count -eq 0) { Pass 'PSScriptAnalyzer: no warnings' }
	else {
		Fail "PSScriptAnalyzer: $($issues.Count) warnings"
		$issues | ForEach-Object { Write-Host "       $(Split-Path $_.ScriptName -Leaf):$($_.Line) [$($_.RuleName)]" }
	}
}
else { Skip 'PSScriptAnalyzer not installed (Install-Module PSScriptAnalyzer -Scope CurrentUser)' }

# Pure JSON only: the VS Code files are JSONC, with comments.
$jsonPure = @('60-apps\essential.json', '60-apps\optional.json', '10-shell\oh-my-posh\capr4n.omp.json', '50-claude\settings.template.json', '50-claude\links.json')
$jsonOk = $true
foreach ($rel in $jsonPure) {
	$p = Join-Path $repo $rel
	if (Test-Path $p) {
		try { Get-Content $p -Raw | ConvertFrom-Json -ErrorAction Stop | Out-Null }
		catch { $jsonOk = $false; Fail "Invalid JSON: $rel" }
	}
}
if ($jsonOk) { Pass 'Valid JSON (pure JSON files)' }

# The two app lists split the work: bootstrap.ps1 installs essential.json, and optional.json is
# picked by hand. An app in both would be installed twice or sit in the wrong place.
$appIds = @{}
foreach ($name in 'essential', 'optional') {
	$p = Join-Path $repo "60-apps\$name.json"
	try { $appIds[$name] = @((Get-Content $p -Raw | ConvertFrom-Json).Sources.Packages.PackageIdentifier) }
	catch { $appIds[$name] = @() }
}
$appOverlap = @($appIds['essential'] | Where-Object { $appIds['optional'] -contains $_ })
if ($appIds['essential'].Count -eq 0) { Fail 'Apps: 60-apps/essential.json has no packages' }
elseif ($appOverlap.Count -eq 0) { Pass "Apps: $($appIds['essential'].Count) essential and $($appIds['optional'].Count) optional, no overlap" }
else { Fail "Apps in both essential.json and optional.json: $($appOverlap -join ', ')" }

# Paths with a specific user and company data must not be versioned.
$textFiles = @($tracked | Where-Object { $_ -notmatch $binExt })
# Generic patterns, with no sensitive literal: they can live in the public repo. .claude/ and this
# check.ps1 are left out because they DEFINE these patterns; naming them there is not a leak.
$definingFiles = @($textFiles | Where-Object { $_ -like '.claude/*' -or $_ -eq 'tools/check.ps1' })
$hygieneRules = @(
	@{ Name = 'path with a user (C:\Users\<name>)'; Pattern = 'C:\\Users\\[A-Za-z0-9._-]+\\'; Skip = $definingFiles }
	@{ Name = 'Fabric endpoint'; Pattern = 'fabric\.microsoft'; Skip = $definingFiles }
)
# Sensitive literals (email, company) do NOT go in the public repo: they are read from a local
# file git ignores (tools/hygiene-patterns.local, 'name=pattern' lines) or from the
# DOTFILES_HYGIENE_PATTERNS environment variable. No tracked file defines them, so none is left
# out. A linked worktree has no copy of an ignored file and reads the main checkout's.
$mainCheckout = Split-Path (git -C $repo rev-parse --path-format=absolute --git-common-dir) -Parent
$patternsFile = @($PSScriptRoot, (Join-Path $mainCheckout 'tools')) |
	ForEach-Object { Join-Path $_ 'hygiene-patterns.local' } | Where-Object { Test-Path $_ } | Select-Object -First 1
$privateLines = @(if ($patternsFile) { Get-Content $patternsFile } elseif ($env:DOTFILES_HYGIENE_PATTERNS) { $env:DOTFILES_HYGIENE_PATTERNS -split "`n" })
$privateRules = @(foreach ($line in $privateLines) {
		$name, $pattern = $line.Trim() -split '=', 2
		if ($name -and $pattern -and -not $name.StartsWith('#')) { @{ Name = $name.Trim(); Pattern = $pattern.Trim(); Skip = @() } }
	})
if ($privateRules.Count -eq 0) {
	Skip 'hygiene: sensitive patterns not loaded (create tools/hygiene-patterns.local or set DOTFILES_HYGIENE_PATTERNS)'
}
$hygieneOk = $true
foreach ($rule in $hygieneRules + $privateRules) {
	$files = $textFiles | Where-Object { $rule.Skip -notcontains $_ } | ForEach-Object { Join-Path $repo $_ }
	$hits = Select-String -LiteralPath $files -Pattern $rule.Pattern -ErrorAction SilentlyContinue
	if ($hits) {
		$hygieneOk = $false
		Fail "hygiene - $($rule.Name) :"
		$hits | ForEach-Object { Write-Host "       $(Split-Path $_.Path -Leaf):$($_.LineNumber)" }
	}
}
if ($hygieneOk) { Pass 'Hygiene: no user paths or company data' }

$crlf = @()
foreach ($rel in $textFiles) {
	$bytes = [IO.File]::ReadAllBytes((Join-Path $repo $rel))
	if ($bytes -contains 13) { $crlf += $rel }
}
if ($crlf.Count -eq 0) { Pass 'LF line endings' }
else { Fail "CRLF found in: $($crlf -join ', ')" }

# Runs every test in a folder, not a list: a new file is run the day it lands. TAP output is ASCII
# only, with 'not ok' on each failure, easy to filter here.
function Test-NodeSuite($label, $folder) {
	$files = @(Get-ChildItem (Join-Path $repo $folder) -Filter '*.test.mjs' | ForEach-Object FullName)
	$out = node --test --test-reporter=tap @files 2>&1
	if ($LASTEXITCODE -eq 0) { Pass "${label}: $((($out | Select-String '^# pass ') -replace '^# pass ', '')) tests" }
	else {
		Fail "${label}: failed tests"
		$out | Select-String 'not ok' | ForEach-Object { Write-Host "       $_" }
	}
}

if (Get-Command node -ErrorAction SilentlyContinue) {
	# Documents are English only, links, anchors and tables are fine, and every community file is
	# present (50-claude/tools/check-docs.mjs). Besides its defaults (CLAUDE.md, .claude/), the
	# global rules, the skill and the entorno.md template are Spanish by design, like the agent
	# instructions they are.
	$docsOut = node (Join-Path $repo '50-claude\tools\check-docs.mjs') $repo --exclude 50-claude/rules/ --exclude 50-claude/skills/ --exclude 50-claude/entorno.template.md 2>&1
	if ($LASTEXITCODE -eq 0) { Pass ($docsOut -join ' ') }
	else {
		Fail 'Docs check failed:'
		$docsOut | ForEach-Object { Write-Host "       $_" }
	}
	# CLAUDE.md loads in every session: growing without a cap costs context in all of them.
	$budgetOut = node (Join-Path $repo '50-claude\check-budget.mjs') 2>&1
	if ($LASTEXITCODE -eq 0) { Pass 'Claude Code layer budget' }
	else {
		Fail 'Claude Code layer budget exceeded:'
		$budgetOut | Where-Object { $_ -match 'XX' } | ForEach-Object { Write-Host "       $_" }
	}
	Test-NodeSuite 'Hooks' '50-claude\hooks'
	# The shared tools other repos and dotfiles-parrot run: their tests are the contract.
	Test-NodeSuite 'Shared tools' '50-claude\tools'
	# Comments are English (docs/contributing/comments.md); a session that loads an older
	# Spanish-only rule would write them in Spanish again. The exemptions print on every run, the
	# shared ones and this repo's (.claude/comments.json).
	$commentOut = @(node (Join-Path $repo '50-claude\tools\check-comments.mjs') $repo 2>&1)
	if ($LASTEXITCODE -eq 0) {
		Pass $commentOut[0]
		$commentOut | Select-Object -Skip 1 | ForEach-Object { Write-Host "       $_" -ForegroundColor Gray }
	}
	else {
		Fail 'Spanish comments found:'
		$commentOut | ForEach-Object { Write-Host "       $_" }
	}
}
else { Skip 'node not installed: docs, budget, hooks, shared tools and comments not checked' }

if (Get-Command gitleaks -ErrorAction SilentlyContinue) {
	gitleaks git --no-banner --redact $repo 2>&1 | Out-Null
	if ($LASTEXITCODE -eq 0) { Pass 'gitleaks: no secrets in the history' }
	else { Fail 'gitleaks: possible secrets (review them)' }
}
else { Skip 'gitleaks not installed (CI runs it on every push)' }

Write-Host ''
if ($script:failed -eq 0) { Write-Host 'All checks passed.' -ForegroundColor Green }
else { Write-Host 'Some checks failed.' -ForegroundColor Red }
exit $script:failed
