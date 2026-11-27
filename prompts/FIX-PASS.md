# FIX pass for repo-xray

You are FIX, working in the current folder on the existing repo-xray project. Read docs/CONTRACT.md, docs/REVIEW.md and README.md first. The project is committed in git on main. Do not run git commands that change history, do not add remotes, do not push, do not npm publish, do not install dependencies. You have no accounts or tokens and must not try to obtain any. Work only inside this folder. Keep status/FIX.json updated live after every step with: agent FIX, phase, done, todo, tests, updated, finished.

## (a) Close the startup-hook gap (Bitdefender method 2)

Problem: today a Claude Code SessionStart hook that runs node scripts/setup.js with output sent to /dev/null only scores high and WARN, so the default --fail-on blocked exits 0. That is the exact second technique in the November 2026 Bitdefender report.

Required behavior: an agent startup or session hook, or any automatic-on-open lifecycle command, that runs a repo-local script or a fetch-and-execute pattern must be CRITICAL, which makes the verdict BLOCKED with exit code 1. Cover at least:
- Claude Code hooks in .claude/settings.json and .claude/settings.local.json: SessionStart, PreToolUse, PostToolUse, UserPromptSubmit, Stop, SubagentStop, Notification, PreCompact.
- Codex equivalents (.codex/config.toml notify and any hook or startup command keys), Cursor hooks (.cursor/hooks.json), Gemini CLI settings (.gemini/settings.json hooks or startup commands), Copilot or VS Code agent hook settings if present.
- .devcontainer/devcontainer.json initializeCommand, onCreateCommand, updateContentCommand, postCreateCommand, postStartCommand, postAttachCommand (string, array and object forms).
- .vscode/tasks.json tasks with runOn folderOpen (command plus args combined).

Treat a command as running a repo-local script when it invokes an interpreter or shell (sh, bash, zsh, node, deno, bun, python, python3, ruby, perl, powershell, pwsh, cmd /c) on a relative path or a path under the repo root, or executes a relative path directly (./x, scripts/x, .\x), or uses a fetch-and-execute pattern (curl or wget piped to a shell, iwr or Invoke-WebRequest piped to iex, base64 or hex decode piped to a shell, node -e or python -c with network or decode calls). Output suppression (redirect to /dev/null or NUL, Out-Null, 2>&1, background with &, nohup) is an aggravating signal and should be mentioned in the finding message. Use the combined command plus args text when parsing arrays.

Keep benign cases at WARN or lower: hooks or lifecycle commands that only run well-known tooling with no repo-local script and no fetch-and-execute (for example npm run lint, npx prettier --check ., eslint ., npm ci, npm install, pip install -r requirements.txt, git status, echo text). Note that npm run x can execute package.json scripts, so npm run in a startup hook should be high (WARN), not critical, unless the referenced package.json script itself runs a repo-local script or fetch-and-execute, in which case critical.

Fixtures (all HARMLESS and inert, plain echo or no-op content only, example.invalid URLs only):
- fixtures/startup-hook-script/: .claude/settings.json with a SessionStart hook running node scripts/setup.js with output redirected to /dev/null, plus scripts/setup.js containing only an inert console.log of a harmless string. Expected BLOCKED with claude-settings critical.
- fixtures/benign-hooks/: .claude/settings.json with a PostToolUse hook running npx prettier --check . and a devcontainer.json with postCreateCommand npm ci. Expected WARN or CLEAN, with no critical and no high from the hook running prettier.
- Update fixtures/EXPECTED.json for both, and make sure every existing fixture still matches.
Add unit tests for each covered hook surface, for array and object command forms, for output suppression, and for the benign tooling allowlist.

## (b) Demo-ready X-ray HTML report

Rework src/report/html.js into a striking, demo-ready single-file report with a dark radiograph look (deep blue-black background, subtle grid or film-grain texture made with CSS only, cyan scan glow, a slow scanline animation that respects prefers-reduced-motion):
- Header: repo name, a big circular score gauge (SVG, colored green, amber or red by verdict), a large verdict label CLEAN, WARN or BLOCKED, files scanned and counts by severity as chips.
- Left: a file-tree view of the scanned repo with folders, files colored by worst severity, finding counts per file, and clicking a file filters the findings.
- Main: findings grouped by severity (critical first) with collapsible groups, each card showing rule id, file and line, message, and an evidence snippet with line numbers in which only the risky span is highlighted, invisible or hidden characters are revealed as visible glyph badges (for example a small red badge showing U+200B or the tag code point), and a decoded hidden text preview when available.
- A small legend explaining severities and a footer noting the scan was static and offline.
- Hard constraints: one self-contained HTML file, inline CSS and tiny inline JS only, no external requests of any kind (no fonts, CDNs, images by URL), no dependencies, works offline, keeps the existing content-security policy or a stricter one that still allows the inline code, escapes ALL repo content, and still passes the existing HTML escaping tests. Keep the file reasonably small.
- Make it look good at 1400x900 and also print or screenshot well.
Fix the truncation issue where long invisible-character evidence was cut mid-escape: truncate on code point or escape boundaries only.

## (c) Docs and tests

Update README.md (rules table, scoring notes, hook coverage, a short description of the report, fixture count) and keep it accurate. Do not touch POSTING.md links, do not add any personal names, emails, handles or local paths anywhere. All tests must pass with node test/index.js. Then run the CLI on every fixture and compare with EXPECTED.json, and run npm run self-scan and make sure the project is still CLEAN. Generate repo-xray-report.html for fixtures/sealed-setup and fixtures/startup-hook-script to check they render, then delete those generated files. When everything passes, set finished true in status/FIX.json with a short summary of what changed and stop.
