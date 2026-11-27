# REVIEW pass for repo-xray v0.4.1 (web scanner exclusions)

You are REVIEW-041, the independent reviewer of the v0.4.1 fix in the current folder. Read prompts/FIX-0.4.1.md (requirements), status/FIX-0.4.1.json, the diff of docs/, src/, bin/, scripts/, test/, README.md and CHANGELOG.md. You have no accounts, tokens or network access and must not try to obtain any. Do not run git commands that write, do not push, do not npm publish, do not install dependencies. Work only inside this folder. Keep status/REVIEW-0.4.1.json updated live with: agent REVIEW-041, phase, done, todo, results, problemsFound, problemsFixed, updated, pass, finished.

Check and fix:
1. node test/index.js passes; all fixtures match fixtures/EXPECTED.json; npm run self-scan CLEAN; node scripts/build-web.js reproduces the committed bundle byte for byte.
2. Security property: no surface (CLI, Action, hooks, web) lets a scanned repository exclude or suppress its own files; repo-ignore-file findings still appear. Hostile ignore values (absolute, .., empty, very long, encoded traversal, glob tricks) are rejected identically in CLI and web.
3. Honesty: a scan with any exclusion is labeled partial; the notice says the caller, not the repository, set it, lists and counts excluded paths, and warns when the exclusions came from the URL; the URL never auto-scans; clearing exclusions rescans the full repo; our repo without exclusions still shows BLOCKED. All notice text reaches the DOM via textContent.
4. CLI, JSON and HTML exclusion output (if added) is additive and backward compatible; the Action and hooks behave as in v0.4.0.
5. Version 0.4.1 consistent everywhere; CHANGELOG and README accurate (prefilled link https://sameedev-bit.github.io/repo-xray/?repo=Sameedev-bit/repo-xray&ignore=fixtures,test). Privacy sweep clean (do not write private name lists into any file).
Re-run 1 after any fix. When done set pass true or false and finished true with a short summary and stop.
