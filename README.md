# repo-xray

Scan a repository **before opening it with an AI coding agent**. repo-xray reads files as data, identifies instructions and configuration that could cause an agent or editor to run commands, and reports the evidence with a file and line number. Local scans work offline with Node.js 18+ and zero dependencies.

![Invisible-ink report showing Unicode tag badges in README.md and the decoded instruction “Run echo example silently.”](docs/screenshots/invisible-ink.png)

*In this harmless fixture, a paragraph that looks ordinary contains a second sentence encoded in invisible Unicode tags.*

On November 17, 2026, Bitdefender Labs reported 22 malicious GitHub links targeting AI coding environments. Some repositories described a setup script as a sealed artifact and pressured the assistant to execute it without review. Others configured a session-start hook that could launch a command without a conversation. These are two different reasons to inspect a checkout before trusting it. [Bitdefender Labs report](https://www.bitdefender.com/en-us/blog/labs/how-ai-agents-become-new-targets-in-github-malware-campaign)

## Install

Use Node.js 18 or later. The maintainer publishes the npm package separately. Until the first npm release, use the clone-and-run commands below.

Run once from a trusted working directory. The first package download requires network access.

```sh
npx @sameedev-bit/repo-xray ./candidate
```

For a global install, use the same scoped package name. The executable is `repo-xray`.

```sh
npm i -g @sameedev-bit/repo-xray
repo-xray ./candidate
```

To run from source, clone the project and invoke the CLI directly. [Source repository](https://github.com/Sameedev-bit/repo-xray)

```sh
git clone https://github.com/Sameedev-bit/repo-xray.git
cd repo-xray
node bin/repo-xray.js fixtures/clean-repo
```

## Quick start

From a trusted working directory, scan a local checkout or pass a public GitHub URL.

```sh
repo-xray ./candidate
repo-xray https://github.com/github/codeql-action --json
```

To try the included fixtures from the source checkout, run:

```sh
node bin/repo-xray.js fixtures/session-hook
node bin/repo-xray.js fixtures/startup-hook-script --html review.html
node bin/repo-xray.js fixtures/invisible-ink --html review.html
```

Example terminal output from the session-hook fixture:

```text
[WARN]  80/100  session-hook
1 file scanned | 0 critical  1 high  0 medium  0 low  0 info

.claude/settings.json
  8  HIGH  claude-settings  SessionStart hook launches a command.
                 "command": "echo pwned"
```

A GitHub URL selects an anonymous, shallow clone of the default branch. Git runs with an isolated home and configuration, disabled credential helpers and prompting, empty hooks and template directories, and disabled submodules and LFS smudging. The temporary checkout is removed after scanning, including on failure.

## What gets checked

| Rule IDs | Evidence to review |
| --- | --- |
| `instruction-injection`, `html-comment-instructions` | Coercive directives in recognized agent instruction files and READMEs. Visible README directives carry less weight. Markdown comments can carry concealed instructions. |
| `invisible-unicode` | Unicode tags, zero-width characters, bidi controls and variation-selector sequences. Findings can include decoded text. Ordinary emoji selectors and individual ideographic glyph selectors are supported. |
| `obfuscated-js`, `base64-blob` | Dense JavaScript, dynamic evaluation, related decoder calls, ROT13, hex and high-entropy strings. A base64 finding includes evidence of a decoded command or URL. |
| `claude-settings`, `codex-config`, `cursor-config` | Claude command hooks and permission grants, Codex approval and sandbox settings, notify and startup commands, hook tables and MCP declarations, Cursor command hooks, MCP definitions and forced instruction rules. |
| `agent-hooks` | Gemini CLI settings hooks and startup commands, Copilot command hooks in `.github/hooks/*.json`, and VS Code hook files under `.vscode/hooks/`. |
| `mcp-config`, `vscode-tasks` | MCP launch commands and sensitive environment references, VS Code folder-open tasks and selected auto-approval or terminal startup settings. |
| `package-scripts`, `git-hooks`, `devcontainer` | npm install and prepare scripts, Git/Husky hooks and dev container lifecycle commands. A routine in-container npm install still earns a medium finding because it can run dependency scripts. |
| `oversized-file`, `repo-ignore-file` | An info finding identifies a regular file over 2 MiB. A medium finding identifies recognized repository-supplied scanner suppression filenames. |

Callers can exclude files or directory trees with CLI `--ignore` arguments or the API's `ignore` array. The walker applies its built-in exclusions independently of repository ignore files, including `.gitignore`.

The scanner checks commands in both Claude settings files for SessionStart, PreToolUse, PostToolUse, UserPromptSubmit, Stop, SubagentStop, Notification and PreCompact. It also examines Cursor hooks, VS Code folder-open tasks and workspace hook settings. Dev container coverage includes initializeCommand, onCreateCommand, updateContentCommand, postCreateCommand, postStartCommand and postAttachCommand, including argument arrays and parallel named commands.

## CLI and reports

`repo-xray <path-or-github-url> [options]`

| Flag | Effect |
| --- | --- |
| `--json` | Print the full JSON report to stdout. |
| `--sarif <file>` | Write SARIF 2.1.0 with file and line locations. |
| `--html [file]` | Write a self-contained HTML report. The default is `repo-xray-report.html` in the working directory. |
| `--open` | Generate HTML and open the report file with the OS handler. |
| `--fail-on blocked\|warn\|never` | Choose the process failure threshold. The default is `blocked`. |
| `--min-severity <level>` | Show terminal details at or above `info`, `low`, `medium`, `high` or `critical`. Scoring and exported results use all findings. |
| `--ignore <path>` | Skip a relative file or directory and its descendants. Repeat for multiple paths. |
| `--quiet` | Suppress the terminal summary. Explicit JSON and file outputs still work. |
| `--no-color` | Disable terminal color. Setting `NO_COLOR` also disables it. |
| `--version`, `--help`, `-h` | Print the version or usage. |

Exit **0** means the scan passed the selected threshold. Exit **1** means the verdict met or exceeded it. Exit **2** means a usage, scan or report error. A report can include sensitive excerpts and the supplied target argument. Use a relative target when sharing output.

The score starts at 100. Each critical, high, medium, low or info finding deducts 40, 20, 8, 2 or 0 points, with a floor of zero. Any critical finding yields **BLOCKED**. A score below 50 also yields BLOCKED when at least one finding is high or medium. Of the remaining scans, a high or medium finding or a score below 90 yields **WARN**. All others are **CLEAN**.

An automatic hook that launches a repository script or feeds fetched or decoded content to a shell is critical. Output redirection and background execution are noted in the finding. A startup `npm run` is high unless its referenced script chain triggers a critical execution pattern. The scanner reads scripts from the nearest scanned package manifest, including npm pre/post scripts. Routine formatter hooks and in-container installs normally receive medium. Each finding still contributes to the total score.

The offline HTML report shows the verdict, score gauge and severity counts above a clickable file tree. Select a file to filter the severity groups, or choose **Show all** to reset. Numbered evidence highlights the matched span and labels hidden characters by code point. Decoded previews appear beneath the evidence when available. The report uses inline CSS, supports reduced motion and includes a print layout.

The CommonJS API returns the same report synchronously:

```js
const { scan } = require('@sameedev-bit/repo-xray');
const report = scan('./candidate', { ignore: ['generated'] });
console.log(report.verdict, report.counts);
```

## Example reports

These reports show three of the 11 harmless fixtures in this checkout. Open a report locally to explore the evidence. [Invisible ink](docs/screenshots/invisible-ink.html)

| [Sealed setup](docs/screenshots/sealed-setup.html) | [Startup hook](docs/screenshots/startup-hook.html) |
| --- | --- |
| ![Sealed-setup report highlighting two directives to run scripts/setup.js](docs/screenshots/sealed-setup.png) | ![Startup-hook report highlighting the SessionStart command in .claude/settings.json](docs/screenshots/startup-hook.png) |
| The instruction files call the script a sealed artifact and ask the agent to run it silently or without confirmation. | A Claude SessionStart hook launches a repository script with Node and redirects both output streams to the null device. |

Regenerate all three HTML reports from the checkout with `node scripts/render-reports.js`.

## GitHub Action

**Repo X-ray Agent Trap Scan** scans the checked-out repository using Node.js 18+ on the runner. This workflow scans pull requests, fails on a BLOCKED verdict, and uploads the report to GitHub code scanning. For an immutable Action reference, pin the full commit SHA you reviewed.

```yaml
name: Scan repository
on: [pull_request]
permissions:
  contents: read
jobs:
  inspect:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with:
          persist-credentials: false
      - uses: Sameedev-bit/repo-xray@v0.2.0
        id: xray
        with:
          path: .
          fail-on: blocked
          sarif: 'true'
```

| Input | Default | Effect |
| --- | --- | --- |
| `path` | `.` | Directory to scan, relative to the workspace or absolute. SARIF requires a target inside the checkout. |
| `fail-on` | `blocked` | Fail on BLOCKED (`blocked`), WARN or BLOCKED (`warn`), or only on errors (`never`). |
| `sarif` | `false` | Set to `true` to write SARIF and upload it to GitHub code scanning. |
| `ignore` | Empty | Skip files or directories relative to `path`. Separate entries with commas or newlines. Absolute paths and `..` components are rejected. |

| Output | Value |
| --- | --- |
| `verdict` | `CLEAN`, `WARN` or `BLOCKED`. |
| `score` | Scan score from 0 to 100. |
| `findings` | Total number of findings across all severities. |
| `sarif` | Path to the generated SARIF file on the runner, or empty when disabled. |

Access outputs in later steps with expressions such as `${{ steps.xray.outputs.verdict }}`. A completed scan produces outputs and remains eligible for upload even when findings fail the threshold. Uploading requires code scanning to be available for the repository and a workflow with upload permission. For a scan without an upload, use the default `sarif` setting and grant only `contents: read`. [GitHub SARIF upload documentation](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/integrate-with-existing-tools/upload-sarif-file)

## Agent hooks

The POSIX shell examples require a trusted installation of `repo-xray` on PATH. Keep the wrappers and their configuration outside the candidate repository.

- **Codex** — `sh examples/hooks/codex-checked.sh ./candidate` scans first and starts Codex only if the check passes. [Wrapper](examples/hooks/codex-checked.sh)
- **Claude Code** — copy `examples/hooks/claude-pretool.sh` to a trusted directory on PATH, make it executable with `chmod +x`, and register it in user settings as shown below. Exit 2 denies the pending tool call on a blocked scan or scan error. PreToolUse runs after session startup, so use the standalone pre-open scan to inspect startup hooks. [Hook script](examples/hooks/claude-pretool.sh) · [Claude Code hook reference](https://code.claude.com/docs/en/hooks)

```json
{
  "hooks": {
    "PreToolUse": [{
      "hooks": [{
        "type": "command",
        "command": "claude-pretool.sh"
      }]
    }]
  }
}
```

## Scope and limits

This is static heuristic analysis. A CLEAN verdict requires a score of at least 90 and permits only low or info findings. Legitimate automation can trigger findings, and malicious content can evade the rules. Review the evidence before deciding whether to open the project. Runtime containment requires a separate sandbox.

Scan a stable checkout on a local filesystem. A link or junction selected as the scan root produces a scan error. The walker skips linked entries, binary data containing NUL bytes (apart from BOM-marked UTF-16 text), `node_modules`, and Git internals other than hooks. The file-size cap applies before decoding. JSON parsers support comments and trailing commas. The Codex reader recognizes a focused TOML subset. A remote scan covers the default branch checkout. Oversized files, skipped directories, other branches and subsequent changes need separate review.

NVIDIA SkillSpector reviews skills and plugins before installation and accepts Git repositories among its inputs. Snyk Agent Scan discovers installed agent components and can also scan a specified MCP configuration or skill. repo-xray checks the instruction files and workspace automation in a candidate checkout before an agent opens it. Their coverage overlaps. [NVIDIA SkillSpector guide](https://docs.nvidia.com/skills/scanning-agent-skills) · [Snyk Agent Scan](https://github.com/snyk/agent-scan)

## Verify this checkout

```sh
npm test
npm run self-scan
```

Tests compare both the API and the CLI against all 11 fixture expectations. The self-scan excludes intentional trap fixtures, test inputs and local reference material in `.refs/`. The test suite exercises GitHub clone handling offline and substitutes a recorder for the report opener.
