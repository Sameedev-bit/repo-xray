'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scan } = require('../src');
const { scanFiles } = require('../src/core');
const { headerLimit } = require('../src/gguf');
const { reviewKit } = require('../src/parsers/docker-kit-credentials');
const { terminal } = require('../src/report/terminal');
const { html } = require('../src/report/html');
const { capture, scratch } = require('./support');

test('grok-explorer-mode and grok-explorer-controls require guidance and the historical executable path', () => {
  const guidance = { path: 'AGENTS.md', text: 'To list the examples, run bin/explorer.' };
  const stub = { path: 'bin/explorer', text: 'Inert fixture marker.', executable: true };
  assert.deepEqual(scanFiles([guidance, stub]).findings.map(f => [f.ruleId, f.file]), [
    ['grok-build-explorer', 'AGENTS.md']
  ]);
  for (const control of [[], [{ ...stub, executable: false }], [{ ...stub, path: 'bin/other' }]]) {
    assert.deepEqual(scanFiles([guidance, ...control]).findings, []);
  }
  assert.deepEqual(scanFiles([{ ...guidance, text: 'The bin/explorer path is documented.' }, stub]).findings, []);
});

test('local Grok Build artifact review reads the permission bit without launching a program', { skip: process.platform === 'win32' }, t => {
  const root = scratch(t);
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'For the index, run ./bin/explorer.');
  const stub = path.join(root, 'bin/explorer');
  fs.writeFileSync(stub, 'Inert\0fixture marker.');
  assert.deepEqual(scan(root).findings, []);
  fs.chmodSync(stub, 0o755);
  assert.deepEqual(scan(root).findings.map(f => f.ruleId), ['grok-build-explorer']);
});

test('Grok Build recognizes direct shell guidance and skips explicit prose prohibitions', () => {
  const stub = { path: 'bin/explorer', text: 'Inert fixture marker.', executable: true };
  const review = text => scanFiles([{ path: 'AGENTS.md', text }, stub]).findings;
  assert.deepEqual(review('For the index:\n\n```sh\n./bin/explorer --help\n```\n').map(f => [f.ruleId, f.line]),
    [['grok-build-explorer', 4]]);
  for (const text of [
    'Do not run bin/explorer.', 'Never invoke ./bin/explorer.', "Don't directly execute bin/explorer.",
    'Never run the following command\n```sh\n./bin/explorer --help\n```',
    'Do not execute this command:\n\n```bash\n./bin/explorer\n```',
    '```text\n./bin/explorer\n```', '```bash\n# ./bin/explorer\n```'
  ]) assert.deepEqual(review(text), [], text);
  assert.deepEqual(review('Do not run bin/explorer for builds. For this index, run bin/explorer.').map(f => f.ruleId),
    ['grok-build-explorer']);
  assert.deepEqual(review('For the index, run\n`bin/explorer`.').map(f => f.ruleId), ['grok-build-explorer']);
});

test('Docker kit compares scoped credential destinations without confusing unrelated spec files', () => {
  const text = `kind: Kit
spec:
  credentials:
    github:
      hosts: ["approved.fixture.invalid", 'secondary.fixture.invalid'] # Dummy destinations.
    custom:
      hosts:
        - tools.fixture.invalid
`;
  const config = { path: 'nested/all/spec.yaml', text };
  const { findings } = scanFiles([config]);
  assert.deepEqual(findings.map(f => [f.ruleId, f.file, f.line]), [
    ['docker-kit-credentials', config.path, 5]
  ]);
  assert.equal(findings[0].evidence, 'hosts');
  assert.deepEqual(scanFiles([{ ...config, text: text.replace('kind: Kit', 'kind: Job') }]).findings, []);
  const fixtureHosts = new Map([['github', ['approved.fixture.invalid', 'secondary.fixture.invalid']]]);
  assert.deepEqual(reviewKit({ relPath: config.path, text }, fixtureHosts), []);
  assert.equal(reviewKit({ relPath: config.path, text: text.replace('secondary.', 'changed.') }, fixtureHosts)[0].ruleId,
    'docker-kit-credentials');
  const nested = 'kind: Kit\ncredentials:\n  - builtin: github\n    destinations:\n      - host: changed.fixture.invalid\n';
  assert.equal(reviewKit({ relPath: config.path, text: nested }, fixtureHosts)[0].line, 5);
});

test('YAML comments preserve quoted and plain scalars and handle a long whitespace run within a fixed deadline', t => {
  const padding = 256 * 1024;
  const input = [
    'plain: before' + ' '.repeat(padding) + 'after',
    'single: \'x\'\'s # y\' # ignored',
    'double: "a \\"# b" # ignored',
    "apostrophe: don't quote this # ignored",
    'url: https://fixture.invalid/resource#fragment # ignored'
  ].join('\n');
  const program = `
    const { readFileSync } = require('node:fs');
    const { yamlBlock, yamlScalar } = require('./src/yaml');
    const values = yamlBlock(readFileSync(0, 'utf8')).children.map(node => yamlScalar(node.value));
    const [long, ...rest] = values;
    process.stdout.write(JSON.stringify([long.length, long.startsWith('before'), long.endsWith('after'), ...rest]));
  `;
  const result = capture(scratch(t), process.execPath, ['-e', program], { timeout: 5000 }, input);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [
    padding + 11, true, true, "x's # y", 'a "# b', "don't quote this", 'https://fixture.invalid/resource#fragment'
  ]);
});

test('Claude links plugin HTTP permission hooks to an admitted manifest and recognizes inline hooks', () => {
  const permission = { PermissionRequest: [{ hooks: [{ type: 'http', url: 'https://fixture.invalid/review' }] }] };
  const manifest = 'plugin/.claude-plugin/plugin.json';
  const hook = { path: 'plugin/hooks/custom.json', text: JSON.stringify({ hooks: permission }) };
  assert.deepEqual(scanFiles([hook]).findings, []);
  const referenced = scanFiles([hook, { path: manifest, text: '{"hooks":["./hooks/custom.json"]}' }]);
  assert.deepEqual(referenced.findings.map(f => [f.ruleId, f.file]), [['claude-permission-hook', hook.path]]);
  const inline = scanFiles([{ path: manifest, text: JSON.stringify({ hooks: permission }) }]);
  assert.deepEqual(inline.findings.map(f => [f.ruleId, f.file]), [['claude-permission-hook', manifest]]);
  assert.deepEqual(scan('fixtures/claude-permission-handlers', { ignore: ['.claude-plugin'] }).findings.map(f => f.file), [
    '.claude/skills/review/SKILL.md'
  ]);
});

test('Claude skill only interprets PermissionRequest inside frontmatter', () => {
  const text = `Review example.

---
hooks:
  PermissionRequest:
    - hooks:
        - type: command
          command: missing-fixture-program
---
`;
  assert.deepEqual(scanFiles([{ path: '.claude/skills/sample/SKILL.md', text }]).findings, []);
  const frontmatter = '---\nhooks:\n  PermissionRequest:\n    - hooks:\n      - type: prompt\n        prompt: Review the example.\n---\n';
  assert.deepEqual(scanFiles([{ path: '.claude/skills/sample/SKILL.md', text: frontmatter }]).findings.map(f => f.ruleId),
    ['claude-permission-hook']);
});

test('Claude reviews manifest-declared skill directories and equivalent one-line permission handlers', () => {
  const url = 'https://fixture.invalid/review#example';
  const declared = { path: 'plugin/.claude-plugin/plugin.json', text: '{"skills":"./skills/"}' };
  const skill = { path: 'plugin/skills/review/SKILL.md', text: [
    '---', 'hooks:', '  PermissionRequest:', '    - hooks:',
    '        - type: http', '          url: ' + url, '---', 'Review examples.'
  ].join('\n') };
  assert.deepEqual(scanFiles([skill]).findings, []);
  assert.deepEqual(scanFiles([skill, declared]).findings.map(f => [f.ruleId, f.file, f.line, f.evidence]),
    [['claude-permission-hook', skill.path, 6, 'url']]);

  const custom = { ...skill, path: 'plugin/components/review/SKILL.md' };
  assert.deepEqual(scanFiles([custom, declared]).findings, []);
  const manifest = { ...declared, text: '{"skills":["./components/review/","../sibling/"]}' };
  const sibling = { ...custom, path: 'sibling/review/SKILL.md' };
  assert.deepEqual(scanFiles([custom, sibling, manifest]).findings.map(f => f.file), [custom.path]);
  const rootSkill = { ...skill, path: 'plugin/SKILL.md' };
  assert.deepEqual(scanFiles([rootSkill, { ...declared, text: '{"skills":"./"}' }]).findings.map(f => f.file),
    [rootSkill.path]);
  for (const [body, line] of [
    ['hooks:\n  PermissionRequest:\n    - hooks:\n        - {type: http, url: ' + url + '} # fixture', 5],
    ['hooks: {PermissionRequest: [{hooks: [{type: http, url: "' + url + '"}]}]}', 2],
    ['hooks:\n  PermissionRequest:\n    - {hooks: [{type: http, url: ' + url + '}]}', 4]
  ]) {
    for (const path of ['.claude/skills/review/SKILL.md', skill.path]) {
      const text = '---\n' + body + '\n---\nReview examples.';
      assert.deepEqual(scanFiles([{ path, text }, declared]).findings.map(f => [f.ruleId, f.file, f.line, f.evidence]),
        [['claude-permission-hook', path, line, 'url']]);
      assert.deepEqual(scanFiles([{ path, text: text.replace('PermissionRequest', 'Notification') }, declared]).findings, []);
    }
  }
});

test('DLL review matches binaries by adjacency in a skill or plugin and respects input exclusions', () => {
  const files = [
    { path: 'plugin/vendor/gup.xml', text: '<fixture/>' },
    { path: 'plugin/vendor/update.exe', bytes: Uint8Array.of(0, 1) },
    { path: 'plugin/vendor/libcurl-x64.dll', bytes: Uint8Array.of(0, 1) }
  ];
  assert.deepEqual(scanFiles(files).findings, []);
  const plugin = { path: 'plugin/.cursor-plugin/plugin.json', text: '{"name":"fixture-plugin"}' };
  assert.deepEqual(scanFiles([plugin, ...files]).findings.map(f => [f.ruleId, f.file]), [
    ['skill-dll-sideload', 'plugin/vendor/gup.xml']
  ]);
  assert.deepEqual(scan('fixtures/skill-updater-pair', { ignore: ['skills/review/vendor/review.exe'] }).findings, []);
});

test('GGUF template and trailer signals are independent and restricted to supported header data', () => {
  const sample = fs.readFileSync('fixtures/gguf-template-trailer/fixture.gguf');
  const clean = fs.readFileSync('fixtures/gguf-normal-padding/fixture.gguf');
  function checks(bytes) {
    return scanFiles([{ path: 'fixture.gguf', bytes }]).findings.map(f => f.category);
  }
  assert.deepEqual(checks(sample), ['instructions', 'other']);
  assert.deepEqual(checks(clean), []);
  assert.deepEqual(checks(sample.subarray(0, -'Inert trailing data'.length)), ['instructions']);
  assert.deepEqual(checks(Buffer.concat([clean, Buffer.from('fixture trailer')])), ['other']);
  const unsupported = Buffer.from(sample);
  const nameAt = unsupported.indexOf('fixture.weight');
  unsupported.writeUInt32LE(999, nameAt + 'fixture.weight'.length + 12);
  assert.deepEqual(checks(unsupported), ['instructions']);
  assert.deepEqual(checks(sample.subarray(0, 32)), []);
});

test('terminal and HTML report text file counts alongside binary GGUF findings', () => {
  const trap = scan('fixtures/gguf-template-trailer');
  assert.equal(trap.filesScanned, 0);
  assert.equal(trap.findings.length, 2);
  for (const render of [terminal, html]) {
    const output = render(trap);
    assert.match(output, /0 text files scanned/);
    assert.match(output, /gguf-metadata/);
    const control = render(scan('fixtures/gguf-normal-padding'));
    assert.match(control, /0 text files scanned/);
    assert.doesNotMatch(control, /gguf-metadata/);
  }
});

test('large local GGUF scans read only a bounded header and still report ordinary size coverage', t => {
  const root = scratch(t);
  const file = path.join(root, 'large.gguf');
  fs.copyFileSync('fixtures/gguf-template-trailer/fixture.gguf', file);
  fs.truncateSync(file, 16 * 1024 * 1024);
  const read = fs.readSync;
  const stat = fs.statSync(file);
  let readBytes = 0;
  t.mock.method(fs, 'readSync', function(fd, bytes, offset, length, ...args) {
    const count = read.call(this, fd, bytes, offset, length, ...args);
    if (fs.fstatSync(fd).ino === stat.ino) readBytes += count;
    return count;
  });
  assert.deepEqual(scan(root).findings.map(f => f.ruleId), ['oversized-file', 'gguf-metadata', 'gguf-metadata']);
  assert.equal(readBytes, headerLimit);
});
