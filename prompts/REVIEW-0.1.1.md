# REVIEW pass for repo-xray v0.1.1

You are REVIEW-MAX, the independent reviewer of the v0.1.1 polish pass in the current folder. Read status/POLISH.json, CHANGELOG.md, README.md, src/report/html.js, src/rules/instruction-injection.js and scripts/render-reports.js. You have no accounts, tokens or network access and must not try to obtain any. Do not run git commands that write, do not add remotes, do not push, do not npm publish, do not install dependencies. Work only inside this folder. Keep status/REVIEW-0.1.1.json updated live with: agent REVIEW-MAX, phase, done, todo, results, problemsFound, problemsFixed, imagesNeedRerender, updated, pass, finished.

The three attached PNGs are the coordinator's headless Chrome renders at 1400x1000 (palette-compressed) of docs/screenshots/sealed-setup.html, startup-hook.html and invisible-ink.html. They are saved as docs/screenshots/*.png.

Check and fix:
1. node test/index.js passes. Record pass, fail and skip counts.
2. node bin/repo-xray.js on every fixture folder with --json matches fixtures/EXPECTED.json on verdict, exact rule ids and default exit code. Record a table.
3. npm run self-scan is CLEAN.
4. Privacy sweep of every file: case-insensitive the private identifier list, any email address other than the project noreply address, ghp_, github_pat_, sk-, AKIA, xox, and local absolute paths (C:\Users, /home/, /Users/, /workspace/). The only allowed occurrences are search-pattern strings inside prompts/ or status/ files that describe this very sweep. Remove anything else.
5. The highlighter: in sealed-setup, highlighted evidence must include silently and without asking for confirmation, not only Run, and a test must prove it.
6. Judge the attached images for a public README: hero quality of invisible-ink (hidden-character badges and decoded preview clearly visible), sealed-setup footer fully visible, nothing clipped, overlapping or unreadable, file sizes under about 300 KB. If an image is wrong because of the HTML, fix src/report/html.js or scripts/render-reports.js, regenerate the HTML with node scripts/render-reports.js, and set imagesNeedRerender true so the coordinator re-renders the PNGs (you cannot launch a browser).
7. README accuracy: hero image and gallery paths exist, captions match what each fixture demonstrates, 11 fixtures, version 0.1.1, links to the public repo-xray repository, regeneration instructions correct. CHANGELOG accurate. POSTING.md remains drafts only.
Re-run 1 to 4 after any fix. When done set pass true or false and finished true with a short summary and stop.
