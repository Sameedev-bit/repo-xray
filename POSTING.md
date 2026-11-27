# Posting drafts

## X thread

1/4. Before opening a new repo with a coding agent, what would run just because the folder became trusted? Bitdefender's November report described 22 malicious GitHub links. Some relied on written instructions. Others used startup hooks.

2/4. I built repo-xray to check that moment. From a trusted checkout, `node bin/repo-xray.js fixtures/session-hook` shows the file, line and command an agent would launch. The scanner only reads the example.

3/4. One AI coding agent worked from a written contract. The Node.js test suite now checks eleven harmless fixture repos. Each has an expected verdict, including an ordinary clean project.

4/4. The most revealing test hides a sentence in Unicode tags. The HTML report shows what the characters decode to. A green result still takes judgment because the rules only cover patterns the scanner can recognize. https://github.com/Sameedev-bit/repo-xray

## r/vibecoding

**Title** — I had one coding agent build a pre-open repo scanner from a written contract

I wanted to answer a concrete question before giving an agent a checkout. Which files could tell it to run something, or cause a tool to launch a process as soon as I open the folder?

I wrote a contract for the scanner's rule format, finding locations, scoring and exit codes. A single AI coding agent built the walker, content rules, configuration parsers, CLI and reports. It used plain Node.js, CommonJS and the built-in test runner. Local scans work offline.

The fixtures made the tradeoffs visible. One normal project asks contributors to confirm expected behavior and scores 100. Another defines a harmless echo command in a session-start hook and scores 80. The second one warrants review because of *when* the command runs. A separate canary test checks that scanning the repository leaves its entry point untouched.

If you're reading the source, try `node bin/repo-xray.js fixtures/invisible-ink --html review.html`. Open the report and compare the escaped Unicode characters with the decoded sentence. The evidence is more useful than the badge when deciding what to trust. [Source and fixtures](https://github.com/Sameedev-bit/repo-xray)

The scanner uses static heuristics and can miss things. I would still use isolation for unfamiliar code. What repository automation would you want to see in a pre-open report?
