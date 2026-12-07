# Changelog

## 0.4.2

- Added `git-config-command` for command-capable checkout settings, named hooks, custom hook directories and config include declarations. The config reader handles assignments on section-header lines and continuations in values.
- Added `git-lfs-helper` for LFS extension programs, filter commands and custom transfer executables. Both checkout config and `.lfsconfig` findings withhold configured values.
- Added `git-external-path` for checkout-local attributes, excludes, hooks, commit template, mailmap and blame ignore paths that leave the checkout.
- Added `git-metadata-symlink` and `git-metadata-hardlink` for escaping Git metadata links and multiple links to mutable Git metadata. Local clones can share objects, packs and generated object-store indexes.
- Added `git-layout` for incomplete Git directory targets, inconsistent worktree and common-directory declarations, and competing bare and checkout layouts. Self-contained submodule directories can use `worktrees` in their names. A HEAD read skipped at the Git size limit and ordinary external worktree or submodule pointers are disclosed as partial coverage.
- Added `git-tree-path` for malformed loose tree records and Git-reserved path spellings. Added `git-remote-redaction` for remote userinfo and malformed fields with redacted evidence.
- Extended `mcp-config` to Claw Code project settings and added `opencode-provider`. The OpenCode rule recognizes the Fireworks stock HTTPS origin, reports unknown provider baselines separately and withholds endpoint values.
- Added `pdm-startup` for bundled Python `.pth` files under in-project install paths or under plugin and Python site directories in a redirected cache.
- Added `grok-build-explorer` for guidance that calls an executable `bin/explorer` at a historical Grok Build approval path, including direct commands in shell code blocks. The rule recognizes explicit prohibitions that introduce shell blocks. Current approval decisions and the installed host version require runtime context.
- Added `docker-kit-credentials` for credential destinations outside known service hosts. The YAML reader handles block declarations with nested single-line flow collections and scans comments in linear time. Approval history and credential delivery require Docker Sandbox runtime state.
- Added `claude-permission-hook` for native and manifest-declared plugin skill frontmatter and plugin HTTP permission hooks. Hook replies and resulting policy changes require running the agent.
- Added `skill-dll-sideload` for the `gup.xml`, executable filename and libcurl DLL pattern in skills and plugins. Signatures, library imports and loading behavior require separate binary analysis.
- Added `gguf-metadata` for explicit execution directives in supported chat template headers and bytes beyond supported tensor boundaries. Unsupported layouts, weight analysis, Jinja execution and trailer classification are out of scope. Larger local models use a bounded prefix and larger web inputs receive an oversized-file notice. Terminal and HTML reports label the counter as text files scanned.
- Local Git inspection bounds directory entries, recursive hook content reads and loose object reads. Pack decoding, external object stores, ref reachability and host Git configuration are out of scope. Link counts depend on filesystem support and cannot locate another hard-link name. The committed-tree browser view has no received checkout metadata.

## 0.4.1

- Added caller-controlled exclusions to the Pages scanner and a shareable repo-xray self-scan. The page discloses link-supplied exclusions before scanning and lists skipped files with a one-click rescan in the partial report.
- Shared path validation and prefix matching across browser and local scans. Exclusions apply before downloads. Overlong paths, encoded traversal and glob patterns are rejected. Recognized repository suppression files produce a finding explaining that their settings were ignored.
- Terminal and HTML reports identify caller exclusions. JSON reports with exclusions include `partial: true` and an `excluded` array of caller-supplied path prefixes.

## 0.4.0

- Added a client-side GitHub Pages scanner for public repositories, with commit-pinned evidence links, three fixture examples and visible API quota.
- Shared file decoding, rules and scoring between the CLI and the browser. Browser scans bound downloads, report coverage limits and render repository text as inert evidence.
- Added offline fetch, report rendering, bundle freshness and browser-to-CLI fixture parity tests.

## 0.3.0

- Added Claude Code, Codex and Cursor plugins plus standalone user hook configurations. Session hooks report scan findings and pre-execution hooks can deny shell and MCP calls.
- Added a bounded offline hook runner, a private fingerprinted verdict cache, persistent and launch-scoped approvals, and configurable handling of incomplete scans. CLEAN decisions are silent.
- Updated the workflow checkout and Node setup actions to v7.

## 0.2.0

- Prepared the public npm package `@sameedev-bit/repo-xray` with the `repo-xray` executable and hook examples.
- Added the Repo X-ray Agent Trap Scan Action metadata, an `ignore` input, and verdict, score, finding count and SARIF path outputs.
- Added a repository self-scan with code scanning uploads and a test matrix for Node.js 18 and 22.

## 0.1.1

- Instruction evidence highlights the action together with wording that conceals it or bypasses confirmation.
- HTML reports use tighter vertical spacing, larger Unicode badges and a more prominent decoded preview.
- Added a local script to regenerate the three reports featured in the README.

## 0.1.0

- Initial release of the offline repository scanner, with terminal, JSON, SARIF and HTML reports, a GitHub Action and 11 harmless example fixtures.
