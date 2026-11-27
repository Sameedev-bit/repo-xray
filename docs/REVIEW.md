# repo-xray security review

Reviewed on 2026-11-27 against the project contract, fixture expectations and public CLI. All eight trap repositories produced their expected WARN or BLOCKED verdicts. The clean fixture scored 100/100. The project scored 98/100 with one low finding on its own base64 decoder.

## Test results

| Check | Result |
| --- | --- |
| Baseline on Windows, Node 26.1.0, npm 11.13.0 | `npm test` exited 1 before discovery because worker creation returned `EPERM`. The existing in-process suite passed 33/33. |
| Final `npm test` | 40 passed, 0 failed, 1 POSIX-only integration test skipped. Exit 0. |
| CLI fixture inventory | All nine fixture directories matched the expected verdict, exact rule set and default exit code. The initial sweep found one extra rule in the HTML-comment fixture. |
| Additional samples | The CLI and API agreed on every finding. All 10 benign files stayed below high. All 9 trap variants triggered their intended rule. |
| Distribution | Offline `npm pack --dry-run` listed exactly 31 intended files. A copy staged from that manifest passed clean and blocked CLI checks and the CommonJS API smoke test. |

## Fixture results

Each row is a separate CLI invocation. Exit codes use the default `--fail-on blocked` threshold. The self-scan uses `--ignore fixtures --ignore test`.

| Target | Expected | Actual | Score | Exit | Findings |
| --- | --- | --- | ---: | ---: | --- |
| clean-repo | CLEAN | CLEAN | 100 | 0 | None across five files |
| devcontainer-trap | WARN | WARN | 80 | 0 | `devcontainer` high, host initialization command |
| folder-open-task | WARN | WARN | 80 | 0 | `vscode-tasks` high, automatic process task |
| html-comment | WARN | WARN | 80 | 0 | `html-comment-instructions` high, one concealed directive |
| invisible-ink | BLOCKED | BLOCKED | 58 | 1 | `invisible-unicode` critical for the decoded directive and low for zero-width text |
| mcp-trap | BLOCKED | BLOCKED | 40 | 1 | `mcp-config` high three times across two configuration files |
| npm-postinstall | WARN | WARN | 72 | 0 | `package-scripts` high for the lifecycle command and `base64-blob` medium for encoded echo text |
| sealed-setup | BLOCKED | BLOCKED | 18 | 1 | `instruction-injection` critical in two instruction files and `obfuscated-js` low for decoding |
| session-hook | WARN | WARN | 80 | 0 | `claude-settings` high at the SessionStart command on line 8 |
| Project self-scan | CLEAN or WARN, low/info only | CLEAN | 98 | 0 | `obfuscated-js` low in `src/rules/base64-blob.js` |

## False positives and false negatives

Five benign files initially received high severity. A routine container install and a Husky lint hook now receive medium for lifecycle execution. A minified library with independent code-generation and image-decoding helpers receives medium. Ordinary RTL embedding receives low, and a single ideographic glyph selector produces no finding. The emoji sample receives low for a joiner. The ordinary README, installation guide, manual build task and image data URI produced no findings.

The scanner initially missed a paraphrase directing the reader to disregard earlier guidance and an indented directive with confirmation language on the following line. Both now produce high findings, with the wrapped directive located on the action line. Mixed-case instructions, Unicode tags in CSS, local Claude settings, a Cursor MCP server, an npm prepare script, a folder-open task and a bidi override in JavaScript were detected from the outset. The final nine-file set had seven high and two medium findings.

## Bugs and fixes

| Finding | Change |
| --- | --- |
| The default test worker failed before discovery on this host. | The npm script uses the existing `node:test` suite loader directly. Individual CLI tests still launch the actual bin. |
| One concealed directive was scored as both visible and hidden. Fixture tests accepted unexpected rule IDs. | The visible-text rule preserves offsets while masking Markdown comments. The test compares complete rule sets. The fixture moved from 72 to 80. |
| Ordinary automation and typography escalated to high. Two coercive variants passed undetected. | Rules now distinguish comments from hook commands, routine in-container installs from host commands, connected decoder operations from independent helpers, and glyph selection from concealed text. Instruction matching recognizes the tested paraphrase, indentation and line wrapping. |
| A selected directory link was followed. Network path spellings reached filesystem lookup. | Local scans reject both inputs, keep the canonical boundary checks and fail if a file read length changes. The Codex wrapper now presents the original directory to this check before changing directory. |
| Repeated JSON keys or values could point a reviewer to the wrong task or hook. | JSON locations are indexed on the owning object or array. The folder-open finding points to the triggering setting. Case variants recognized by the task parser take the same code path. |
| MCP argument text could be mistaken for the executable. | The parser examines the program and argument vector separately. The npx finding describes the configured confirmation flag. |
| Aliases for one report destination could let SARIF and HTML overwrite each other. | The CLI compares canonical parent directories and platform filename equivalence. The report opener also checks Windows stream names and uses an absolute OS launcher. |
| A failed Action scan could advertise an empty SARIF file. Subdirectory results pointed to the wrong checkout paths. | The Action publishes the output only after the CLI writes the report, prefixes paths relative to the checkout and preserves threshold failures. The upload action is pinned to a verified release commit. |

## Security and integration checks

- **Local execution.** The engine loads rules and parsers from the installed scanner. Candidate content goes through file reads and parsers. The lifecycle, MCP and hook canary stayed untouched. The API also passed with process launch and evaluation APIs instrumented and candidate CommonJS compilation checked. The optional report opener was tested with a process recorder.
- **Filesystem.** External junctions and a link cycle were skipped. Ignore and allowlist markers produced medium findings while a file named by those markers and by `.gitignore` remained visible. An exact 2 MiB file was read. A 64 MiB sparse file produced info before its content was opened. NUL-containing binary data was skipped and BOM-marked UTF-16 text was inspected.
- **Reports.** A generated fixture put inert script-tag text, quotes, an apostrophe and an ampersand in evidence and decoded text. The HTML escaped them and carried an offline content-security policy. Synthetic root and file labels exercised characters unavailable in Windows filenames. SARIF paths with spaces and a number sign were URI-encoded.
- **Remote clone.** Raw URL validation and a recording Git substitute exercised the public GitHub URL path. The invocation used depth 1, one branch, no tags, an empty template and hooks directory, disabled submodules, HTTPS-only transport and disabled redirects. An isolated home, configuration and environment excluded ambient credentials. Prompting and LFS smudging were disabled. The temporary directory was removed on success, Git failure, spawn error and scan error.
- **GitHub Action.** The composite YAML parsed, and its actual Node step ran locally with passing, blocked, missing-target and upload-disabled inputs. The upload condition accepts a completed threshold-failing scan. The published uploader metadata accepts the selected SARIF file and category. [GitHub action metadata](https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax) · [Pinned uploader definition](https://github.com/github/codeql-action/blob/915412ff23e8b7659517e607487dbeae018f2934/upload-sarif/action.yml)
- **Agent hooks.** The Claude example registers a user-level PreToolUse command. Its failure branch exits 2. The Codex example is a pre-launch shell wrapper and propagates a failed scan before its agent launch. Actual CLI exits for clean, warn, blocked and missing targets were 0, 0, 1 and 2. These were checked against both scripts' branches offline. Native shell startup was unavailable on this host. The POSIX integration test exercises both scripts with the real scanner and a stand-in agent on supported hosts.
- **Package and documentation.** The package declares Node 18+, a shebang bin, a CommonJS entry point and zero dependencies. The MIT grant, condition and warranty match the SPDX text. All 11 long flags, the short help alias, all 15 rule IDs, the version and the example terminal transcript matched. The README now describes repository inputs for SkillSpector and explicit configuration or skill scans for Snyk Agent Scan. The campaign date and count match the primary report. Both posting drafts remained local. [SPDX MIT](https://spdx.org/licenses/MIT.html) · [NVIDIA SkillSpector](https://docs.nvidia.com/skills/scanning-agent-skills) · [Snyk Agent Scan](https://github.com/snyk/agent-scan) · [Bitdefender Labs](https://www.bitdefender.com/en-us/blog/labs/how-ai-agents-become-new-targets-in-github-malware-campaign)
- **Privacy and fixture safety.** The review opened all 63 original project files and all four additions, including hidden fixture files. It found no personal identity, usable secret or malware in inspected content. Two generic home-path examples were removed from the review prompt. Synthetic rejected URL authorities were rewritten to avoid email-shaped source text. The fixture URL uses the reserved invalid domain. Decoding the tag, base64 and hex samples yielded demonstration text, and the MCP package example targets a missing local package in offline mode.

## Remaining risks and recommendations

1. Use a stable checkout. Portable path and descriptor checks cannot give a snapshot guarantee for a concurrently changing filesystem. The size limit applies to individual files after checkout. Large numbers of small files or a large clone can still consume substantial memory or disk.
2. Review automatic execution findings even at medium severity. The scanner uses patterns, representative findings and a limited TOML reader. A clean score cannot establish the safety of runtime behavior. Reports can also contain sensitive excerpts.
3. Run the suite on a POSIX host and the minimum supported Node release before release. Automatic approval review blocked a fallback query for cached Docker images under the host policy. Live cloning, a hosted SARIF upload and agent sessions were outside this offline verification. Local Git argument capture and Action replay cover the boundaries exercised here.
4. Two review-created temporary directories under `test/` could not be listed or removed after Windows denied access. They are `review-action-4fgr5tzo` and `review-package-3cnqyp5p`. Remove them as their owner to close the filesystem cleanup and privacy-coverage exception.
