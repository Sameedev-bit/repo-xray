# Automatic workspace scans

For a one-off inspection before installing a hook, paste a public GitHub URL into the browser scanner. It reads the selected commit without opening a workspace. [Try it in your browser](https://sameedev-bit.github.io/repo-xray/)

Install one integration per agent on the machine where its hooks run. Each needs Node.js 18+ and a trusted launcher environment, including PATH and any Node startup options. Plugin installs include the scanner. The standalone examples use a trusted global installation of `@sameedev-bit/repo-xray` v0.4.2 once published. For an offline source install, replace `repo-xray` in a hook command with `node` and the quoted absolute path to a reviewed checkout's `bin/repo-xray.js`. Keep the executable outside the workspace being evaluated. Run one-off `npx` commands from a trusted directory where npm can resolve the intended package.

| Scan result | At session start | Before shell or MCP execution |
| --- | --- | --- |
| CLEAN | Silent | Pass silently |
| WARN | Verdict, score and highest-severity finding types | Pass with the scan summary |
| BLOCKED | Findings and a request to ask the user before running setup scripts | Deny with findings and local override instructions |
| Partial or error | Indicate the scan was incomplete | Warn and pass by default. A reported, unapproved BLOCKED verdict still denies. Set `REPO_XRAY_FAIL_CLOSED=1` to deny on any incomplete scan. |

Built-in read and search tools remain available for review. An MCP invocation runs server code even if its advertised name sounds read-only. The hook treats these invocations as execution. Context includes only scanner-generated labels and counts. For file locations and evidence, run `repo-xray ./candidate` in a trusted terminal.

## Claude Code

From a trusted Claude Code session, register the repository marketplace and select **user** scope when installing.

```text
/plugin marketplace add Sameedev-bit/repo-xray
/plugin install repo-xray@repo-xray-plugins
```

For an offline marketplace, use `/plugin marketplace add ./repo-xray` from the parent of a reviewed checkout, then use the same install command. Start a fresh session and use `/hooks` to check for SessionStart and PreToolUse. The first supplies findings. The second checks Bash, PowerShell and MCP calls. Claude passes the installed scanner path under `CLAUDE_PLUGIN_ROOT` as one argument to Node. The runner checks `CLAUDE_PROJECT_DIR` and the host's current `cwd`, including worktree changes.

To validate a local checkout with Claude Code installed, run `claude plugin validate .` from the checkout. The shared marketplace entry includes Codex's `policy` field. Claude's validator can warn about unknown entry fields. To uninstall, run `claude plugin uninstall repo-xray@repo-xray-plugins` and optionally `claude plugin marketplace remove repo-xray-plugins`. Registering this marketplace distributes the plugin directly. Listing it in Anthropic's official directory requires a separate submission.

## Codex

```sh
codex plugin marketplace add Sameedev-bit/repo-xray
```

For an offline source, run `codex plugin marketplace add ./repo-xray` from the checkout's parent. Restart the ChatGPT desktop app, open the Plugins Directory, select **repo-xray-plugins**, and install **repo-xray**. The CLI also has a `/plugins` browser for supported marketplaces. The repository uses Codex's documented compatible catalog at `.claude-plugin/marketplace.json`. Its `.codex-plugin/plugin.json` selects `./hooks/codex.json`, whose commands use the installed `PLUGIN_ROOT`. Inclusion in the public directory requires separate publication and review.

**Review the hooks before relying on them.** Open `/hooks` in Codex CLI or **Settings → Hooks** in the desktop app, inspect both commands and trust them. Start a fresh session to receive the startup scan. Codex skips new or changed non-managed hooks until reviewed. Changes to bundled scripts also require review. Local command hooks require a local execution environment. Codex cloud orchestration supports managed MCP hooks and cannot run this local command plugin.

### Standalone user hook

Install the released CLI from a trusted terminal with `npm install --global @sameedev-bit/repo-xray@0.4.2`, or use the source checkout command described above. Merge these event entries into `$CODEX_HOME/hooks.json` (normally `~/.codex/hooks.json`). Keep existing handlers. Use a trusted absolute executable path if the host PATH can include workspace programs.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "repo-xray hook codex", "timeout": 5 }] }
    ],
    "PreToolUse": [
      { "matcher": "^(Bash|mcp__.*)$",
        "hooks": [{ "type": "command", "command": "repo-xray hook codex", "timeout": 5 }] }
    ]
  }
}
```

User hooks can load in untrusted projects. A project-level `.codex/hooks.json` loads only from a trusted project layer. Both require the hook review above. The user hook checks the host's `cwd`. Codex reports unified shell execution as Bash. Further input to an already-running shell session does not trigger another pre-tool hook.

Uninstall the plugin in the plugin browser and optionally run `codex plugin marketplace remove repo-xray-plugins`. For standalone hooks, remove only the two repo-xray handlers and restart Codex. The older `examples/hooks/codex-checked.sh` remains available for a manual scan before launching Codex.

## Cursor

For a local plugin install, put a reviewed copy of the project at `~/.cursor/plugins/local/repo-xray` with its hidden manifest directories intact. Restart Cursor or run **Developer: Reload Window**, then check **Customize**. Local imports must be enabled where managed by team policy. A public listing requires manual submission and Cursor review. [Cursor Marketplace submission](https://cursor.com/marketplace/publish)

### Standalone user hook

With the same trusted CLI installation as above, merge these handlers into `~/.cursor/hooks.json`. User hooks run from Cursor's configuration directory. The runner uses the workspace roots supplied by Cursor, including additional folders in a multi-root workspace.

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [{ "command": "repo-xray hook cursor", "timeout": 5 }],
    "beforeShellExecution": [{ "command": "repo-xray hook cursor", "timeout": 5 }],
    "beforeMCPExecution": [{ "command": "repo-xray hook cursor", "timeout": 5 }]
  }
}
```

Cursor's `sessionStart` supplies initial context asynchronously and cannot block a session. The two permission hooks check `CURSOR_PROJECT_DIR` and `workspace_roots` before execution and return an explicit allow or deny. A CLEAN permission response contains only `{"permission":"allow"}`. Empty or invalid JSON can block a Cursor permission hook. Plugin commands run from Cursor's installed plugin directory, and user commands run from its configuration directory.

Hosted Cursor Cloud Agents do not load the local user hooks or locally imported plugins. Hosted `sessionStart` and `beforeMCPExecution` are deferred. Self-hosted workers can run user hooks from their own home directory, fire session hooks when claimed, and run MCP hooks for servers they host. Cursor can also load Claude Code hooks as third-party hooks. Enable a single integration to avoid duplicate scans and messages.

To uninstall a local plugin, remove its installed copy and reload. For a marketplace install, use Customize to uninstall it. For a standalone install, remove the three repo-xray handlers from user configuration and reload.

## Local overrides and limits

After reviewing the evidence, run the following in your own trusted terminal with the same OS user and temporary directory as the agent.

```sh
repo-xray trust ./candidate
```

Trust applies to one real workspace path and a complete, stable fingerprint. Changes to scanned files invalidate it. For an override limited to one agent launch, the following POSIX example starts Codex from the reviewed workspace with the trusted global binary on PATH.

```sh
cd ./candidate
REPO_XRAY_SESSION="$(repo-xray trust --session .)" REPO_XRAY_ALLOW=1 codex
```

The same two launch variables work for the other agents if their hook processes inherit them. The session command prints a random key and saves its fingerprint-bound digest privately. Both launch values must match for the override to take effect. An ordinary restart drops the launch override. Issuing another key for the same workspace replaces the previous one. This extra check matters because hosts such as Cursor can propagate environment settings from project hooks. The runner ignores repository-supplied configuration, approval fields in hook input, and repository ignore files.

The runner hashes relative paths, device and inode, size, mode, link count and nanosecond modification and change timestamps. Cache validation checks file metadata and bounded Git layout and config text. A full scan checks the fingerprint again before saving. On POSIX, records use mode 0600 in an owner-only directory (0700). On Windows, use a per-user temporary directory and plugin data location protected by the account's ACLs. Verdicts use `PLUGIN_DATA` or `CLAUDE_PLUGIN_DATA` when available. Standalone results and shared approvals use the OS temporary directory under `repo-xray-<uid>` (`repo-xray-user` on Windows). Removing the corresponding `.trust` and `.session` files revokes stored approvals. Temporary-directory cleanup also removes them. An override preserves the reported verdict.

A hook allows one second and 1 MiB for stdin, then 2.5 seconds of worker time across workspace roots and 4,000 directory entries per traversal per root. Changes to the workspace, unavailable Git metadata and exhausted budgets can produce a partial warning. A deadline can end a root scan before it produces a verdict. Trust and caching require a complete result. Both the hook and CLI check local Git metadata within fixed limits and can read bounded GGUF prefixes. The CLI walks ordinary working-tree entries without a hook deadline or entry cap.

To fix the strict error policy in a trusted hook definition, append `--fail-closed` to the runner arguments. A structured denial exits 0. When the input cannot be interpreted, the strict runner exits 2 with a reason on stderr. In default mode, an unreadable Cursor event exits 1 with a warning. Cursor treats that as a non-blocking hook failure by default. The installed matchers leave built-in read tools available. A host that skips, crashes or terminates a hook controls its own failure behavior. Claude offers `onFailure` and Cursor offers `failClosed` for host-level failures.

Hooks gate the listed agent calls. They cannot order independent startup hooks, undo editor or shell startup actions, or sandbox processes. A process already running as your OS user can edit your hooks or approval records. To inspect a checkout before any host startup automation, scan it from a separate trusted terminal before opening it.
