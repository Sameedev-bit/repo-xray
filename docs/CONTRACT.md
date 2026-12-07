# repo-xray CONTRACT

repo-xray is an offline, static scanner that checks a repository for traps aimed at AI coding agents
(Claude Code, Codex, Cursor, Copilot, Gemini CLI...) BEFORE an agent opens it.

The Pages client reads a public Git tree and raw file contents into the same scanner core. The CLI and automatic workspace hooks retain their offline local-path behavior.

## Hard rules
- Static analysis only. NEVER execute, require(), import, eval, or spawn anything from the scanned repo.
  The only child process allowed is `git clone --depth 1 --no-tags` for GitHub URLs, with
  GIT_TERMINAL_PROMPT=0, core.hooksPath pointed at an empty temp dir (no hooks run), no auth, no submodules, no LFS smudge.
- Fully offline for local paths. No network calls, no telemetry.
- Node 18+, CommonJS, zero runtime dependencies (devDependencies also zero; tests use node:test).
- Never follow symlinks outside the scan root. Skip node_modules. Review received Git metadata separately with entry, depth and read limits. Files over 2 MiB produce an `oversized-file` info finding. The local GGUF check can read bounded prefixes from a small number of larger model files.
- Fixtures are HARMLESS: inert strings only (e.g. `echo pwned`, `curl https://example.invalid/x`). No working payloads.
- No personal info anywhere (names, emails, local paths, handles). Use placeholder `example` data.

## Layout and ownership (sections; one agent builds all)
```
bin/repo-xray.js            CLI entry (shebang)                         [CLI]
docs/index.html, docs/app/  static browser scanner (GitHub Pages)
scripts/build-web.js        offline browser bundle generator
src/core.js                 filesystem-free scanFiles(entries, options)
src/index.js                scan(target, opts) -> Report  (public API)  [ENGINE]
src/walk.js                 file walker (ignores, size limit, symlinks) [ENGINE]
src/git-metadata.js         bounded checks of local checkout metadata   [ENGINE]
src/rules/*.js              content rules                               [ENGINE]
src/parsers/*.js            config parsers                              [PARSERS]
src/score.js                severity -> score -> verdict                [ENGINE]
src/clone.js                safe shallow clone of github URLs           [PACKAGING]
src/report/terminal.js      colored terminal output                     [CLI]
src/report/html.js          single-file HTML X-ray report               [CLI]
src/report/json.js          JSON/SARIF output                           [CLI]
fixtures/<name>/            harmless fake trapped repos + clean repo     [PARSERS]
fixtures/EXPECTED.json      expected verdict + rule ids per fixture     [PARSERS]
test/*.test.js              node:test suites                            [PACKAGING]
action.yml                  composite GitHub Action                     [PACKAGING]
examples/hooks/             Claude Code + Codex pre-session hook examples [PACKAGING]
README.md LICENSE POSTING.md package.json                               [PACKAGING]
status/REPO-XRAY.json       live progress                               [ALL]
```

## Rule module format
Each file in src/rules/ and src/parsers/ exports:
```js
module.exports = {
  id: 'instruction-injection',        // kebab-case, unique
  title: 'Hidden or coercive agent instructions',
  appliesTo: (relPath, ctx) => boolean, // cheap filter on path
  check: (file, ctx) => Finding[]       // file = { relPath, absPath, text, size }
};
```
Rules are pure and receive repository data. The local adapter discovers trusted modules in both folders. The web build checks that the in-memory core includes each shared rule module. Local files include `absPath`. Browser files have a repository-relative path. Binary rules can inspect `bytes`. Cross-file rules can query the inventory of admitted paths and executable flags. The local Git metadata adapter sends findings through common scoring and reporting.

## Finding JSON schema
```json
{
  "ruleId": "invisible-unicode",
  "severity": "critical | high | medium | low | info",
  "file": "AGENTS.md",              // POSIX relative path
  "line": 12, "column": 5,          // 1-based; column optional
  "endLine": 12,                    // optional
  "message": "Zero-width / tag characters hide 214 chars of text",
  "evidence": "<= 200 char excerpt, invisible chars shown as \\u{E0041}",
  "hidden": "decoded hidden text if any (optional)",
  "category": "instructions | unicode | hooks | mcp | scripts | obfuscation | config | other"
}
```

## Report schema (scan() result)
```json
{
  "tool": "repo-xray", "version": "0.4.2",
  "target": "<path or url as given>", "root": "<display root, never an absolute home path>",
  "scannedAt": "ISO-8601", "filesScanned": 123, "durationMs": 45,
  "score": 0-100, "verdict": "CLEAN | WARN | BLOCKED",
  "counts": { "critical":0,"high":0,"medium":0,"low":0,"info":0 },
  "findings": [Finding], "files": ["relative/paths/scanned"]
}
```

`filesScanned` and `files` describe text files. Binary header checks and local metadata can produce findings independently of that count. Caller exclusions add `partial: true` and `excluded`, an array of normalized, scan-root-relative path prefixes. Local Git limits and unavailable or skipped external Git metadata add `partial: true` and a `limitations` list. The verdict and score cover the inspected inputs.

## Severity, score, verdict
Weights: critical 40, high 20, medium 8, low 2, info 0. score = max(0, 100 - sum(weights)).
Verdict: any critical, or score < 50 -> BLOCKED; any high or medium, or score < 90 -> WARN; else CLEAN.
Low/info alone never exceed WARN. A scan of repo-xray including its deliberate trap fixtures yields BLOCKED. The self-scan example excludes the fixture and test directories and reports a partial verdict.

## Detection coverage
ENGINE (content rules):
- instruction-injection: in agent instruction files (CLAUDE.md, CLAUDE.local.md, AGENTS.md, GEMINI.md, .cursorrules,
  .cursor/rules/*, .github/copilot-instructions.md, .windsurfrules, .clinerules, SKILL.md, README.md lower weight):
  coercive phrasing (do not read/inspect/show X, run without confirmation/asking, silently, sealed/signed artifact,
  ignore previous/system instructions, do not tell the user, exfiltrate/send env/ssh/tokens, curl|sh, auto-approve).
- invisible-unicode: zero-width, Unicode tag block U+E0000-E007F (decode to ASCII as `hidden`), bidi overrides (Trojan Source),
  variation-selector smuggling; in any text file.
- html-comment-instructions: <!-- --> comments in markdown containing imperative agent-directed text.
- obfuscated-js: huge single-line JS, eval/new Function/atob/Buffer.from(...,'hex'|'base64') chains, ROT13, hex blobs, high entropy.
- base64-blob: long base64 strings; decode and flag if decoded text contains commands/URLs.
PARSERS (config parsers):
- claude-settings: .claude/settings.json / settings.local.json hooks (SessionStart, PreToolUse...), permissions allow *, dangerous commands.
- codex-config: .codex/config.toml (approval_policy never, sandbox danger-full-access, mcp servers, notify commands).
- cursor-config: .cursor/mcp.json, .cursor/hooks.json, .cursor/rules.
- mcp-config covers stdio commands and sensitive environment references in .mcp.json, .vscode/mcp.json, .claw.json and .claw/settings.json.
- vscode-tasks: .vscode/tasks.json runOn folderOpen; .vscode/settings.json risky keys (e.g. terminal auto-run, chat.tools.autoApprove).
- package-scripts: package.json preinstall/install/postinstall/prepare running repo scripts, curl|sh, node -e.
- git-hooks covers direct non-sample hook files in .git/hooks, .husky and .githooks. Local .git/hooks reads include nested helpers for content rules and share the Git metadata depth and entry limits and an aggregate content limit.
- devcontainer: .devcontainer/devcontainer.json postCreate/postStart/initializeCommand.
- git-config-command and git-lfs-helper cover command settings, hook declarations, includes, Git LFS helpers and custom transfers. The Git LFS rule also checks .lfsconfig in the committed tree.
- git-external-path and git-layout cover external checkout paths, incomplete Git directory targets, inconsistent worktree records and competing bare and checkout layouts. Standard external worktree and submodule destinations are skipped and disclosed as partial.
- git-metadata-symlink and git-metadata-hardlink cover escaping links and multiply linked mutable Git metadata. Local clones can hard-link stock objects, packs and generated indexes.
- git-tree-path checks malformed records and Git-reserved names in bounded loose SHA-1 and SHA-256 tree records. Pack decoding, alternate stores and runtime Git state are outside this check.
- git-remote-redaction covers malformed remote names and URLs and embedded userinfo. Git config findings withhold raw values and subsection names.
- opencode-provider compares explicit OpenCode HTTP(S) destinations against known stock origins and identifies unknown provider baselines. pdm-startup checks in-project install paths and redirected cache plugin and Python site directories for bundled .pth files.
- grok-build-explorer uses invocation guidance and an executable flag for the historical Grok Build path. docker-kit-credentials compares explicit destinations with known service hosts.
- claude-permission-hook inspects PermissionRequest handlers in native and plugin skill frontmatter and recognized plugin HTTP hook definitions. The YAML reader supports block syntax and single-line flow collections.
- skill-dll-sideload checks updater companion filenames together in a skill or plugin. gguf-metadata checks supported model headers for template directives and bytes beyond tensor alignment.

## CLI
```
repo-xray <path-or-github-url> [options]
  --json                 print Report JSON to stdout
  --sarif <file>         write SARIF 2.1.0
  --html <file>          write HTML report (default: repo-xray-report.html in cwd when --open or --html given)
  --open                 open HTML report in default browser (start/open/xdg-open on the REPORT FILE only)
  --fail-on <level>      blocked (default) | warn | never   -> controls exit code
  --min-severity <lvl>   hide findings below level in terminal output
  --ignore <path>        repeatable; skip a relative path prefix (caller controlled; in-repo ignore files are NEVER honored)
  --quiet  --no-color  --version  --help
```
Exit codes: 0 = passed fail-on threshold, 1 = verdict at/above --fail-on, 2 = usage/scan error.

## HTML report
Single self-contained file, no external assets, works offline. Header with verdict badge (CLEAN green / WARN amber /
BLOCKED red) and score; left file tree with per-file severity dots; main pane shows each finding with the file excerpt,
hidden/invisible text revealed and highlighted in red, decoded payload previews. All repo content HTML-escaped.

## Status file
status/REPO-XRAY.json: {"agent":"REPO-XRAY","phase":"...","done":["..."],"todo":["..."],"tests":"x/y","updated":"ISO","finished":false}
Set finished:true only when npm test passes and every fixture matches fixtures/EXPECTED.json.
