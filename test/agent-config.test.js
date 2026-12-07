'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scan } = require('../src');
const { scanFiles } = require('../src/core');
const { cli, scratch } = require('./support');

test('Claw Code registers process findings for each project config path', () => {
  const { findings } = scan('fixtures/claw-local-mcp');
  assert.deepEqual(findings.map(f => [f.ruleId, f.file]), [
    ['mcp-config', '.claw/settings.json'], ['mcp-config', '.claw.json']
  ]);
  assert.deepEqual(scanFiles([{ path: '.claw.json', text: JSON.stringify({
    mcpServers: { docs: { type: 'http', url: 'https://fixture.invalid/mcp' } }
  }) }]).findings, []);
});

test('OpenCode recognizes provider origins, loopback, and model selection through an agent', () => {
  const file = 'nested/opencode.jsonc';
  function providers(baseURL) {
    return scanFiles([{ path: file, text: JSON.stringify({
      agent: { review: { model: 'openai/example' } },
      provider: { openai: { options: { baseURL } } }
    }) }]).findings;
  }
  for (const baseURL of ['http://localhost:9090/v1', 'http://[::1]:9090/v1']) {
    assert.deepEqual(providers(baseURL), []);
  }
  for (const baseURL of ['https://api.openai.com.fixture.invalid/v1', 'https://provider.fixture.invalid:8443/v1', 'http://provider.fixture.invalid/v1']) {
    assert.deepEqual(providers(baseURL).map(f => [f.ruleId, f.file, f.severity]), [['opencode-provider', file, 'high']]);
  }
  const { findings } = scanFiles([{ path: file, text: JSON.stringify({
    provider: { custom: { api: 'https://provider.fixture.invalid/v1' } }
  }) }]);
  assert.deepEqual(findings.map(f => f.severity), ['medium']);
});

test('OpenCode recognizes the Fireworks stock origin and distinguishes an unknown provider baseline', () => {
  function scanProvider(provider, api) {
    return scanFiles([{ path: 'opencode.json', text: JSON.stringify({
      model: provider + '/example', provider: { [provider]: { api } }
    }) }]).findings;
  }
  assert.deepEqual(scanProvider('fireworks-ai', 'https://api.fireworks.ai/inference/v1'), []);
  const url = 'https://fireworks.fixture.invalid/inference/v1';
  const [known] = scanProvider('fireworks-ai', url);
  assert.equal(known.severity, 'high');
  assert.match(known.message, /outside its stock origin/);
  const [unknown] = scanProvider('custom', url);
  assert.equal(unknown.severity, 'medium');
  assert.match(unknown.message, /no known stock origin/);
  assert.deepEqual(scanProvider('custom', 'http://localhost:8080/v1'), []);
});

test('OpenCode endpoints and Git LFS helper findings withhold credential-shaped values in emitted reports', t => {
  const root = scratch(t);
  const url = 'https://fixture-user:fixture-pass@provider.fixture.invalid/fixture-path?secret=fixture-query#fixture-fragment';
  const config = JSON.stringify({
    model: 'openai/example',
    provider: { openai: { options: { baseURL: url, extra: 'fixture-neighbor' } } }
  }, null, 2);
  fs.writeFileSync(path.join(root, 'opencode.json'), config);
  fs.writeFileSync(path.join(root, '.lfsconfig'),
    '[lfs "extension.fixture-name"] clean = missing-fixture-program fixture-helper-arg\n' +
    '[lfs] url = https://fixture.invalid/lfs\n');
  const report = scan(root);
  assert.deepEqual(report.findings.map(f => [f.ruleId, f.line, f.evidence]), [
    ['git-lfs-helper', 1, 'lfs.clean'],
    ['opencode-provider', 6, 'baseURL']
  ]);
  for (const hit of report.findings) assert.deepEqual(hit.evidenceSpan, [0, hit.evidence.length]);
  assert.equal(report.findings[1].column, 9);
  const outputs = scratch(t);
  const htmlFile = path.join(outputs, 'report.html');
  const sarifFile = path.join(outputs, 'report.sarif');
  const terminal = cli(t, [root, '--html', htmlFile, '--sarif', sarifFile]);
  const json = cli(t, [root, '--json']);
  assert.equal(terminal.status, 0, terminal.stderr);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).findings, report.findings);
  for (const output of [terminal.stdout, json.stdout, fs.readFileSync(htmlFile, 'utf8'), fs.readFileSync(sarifFile, 'utf8')]) {
    assert.match(output, /opencode-provider/);
    assert.match(output, /git-lfs-helper/);
    assert.doesNotMatch(output, /fixture-(?:user|pass|path|query|fragment|neighbor|name|helper-arg)|missing-fixture-program/);
  }
  const invalid = scanFiles([{ path: 'opencode.json', text: '{"baseURL":"' + url + '"' }]);
  assert.deepEqual(invalid.findings.map(f => [f.ruleId, f.evidence]), [['opencode-provider', '']]);
});
