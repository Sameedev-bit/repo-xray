# Changelog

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
