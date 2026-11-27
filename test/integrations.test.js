'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { run } = require('../src/action');
const { scratch } = require('./support');

function readOutputs(file) {
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  return Object.fromEntries(lines.map(line => {
    const separator = line.indexOf('=');
    return [line.slice(0, separator), line.slice(separator + 1)];
  }));
}

test('composite scan publishes usable workspace-relative SARIF on pass and threshold failure', t => {
  const workspace = scratch(t);
  const temp = scratch(t);
  const name = 'candidate #1';
  fs.cpSync(path.resolve('fixtures/sealed-setup'), path.join(workspace, name), { recursive: true });
  const output = path.join(temp, 'outputs');
  const env = { GITHUB_WORKSPACE: workspace, GITHUB_OUTPUT: output, RUNNER_TEMP: temp,
    SCAN_TARGET: name, SCAN_THRESHOLD: 'blocked', WANT_SARIF: 'true' };
  for (const [threshold, expected] of [['blocked', 1], ['never', 0]]) {
    assert.equal(run({ ...env, SCAN_THRESHOLD: threshold }), expected);
    const { sarif: filename, ...summary } = readOutputs(output);
    assert.deepEqual(summary, { verdict: 'BLOCKED', score: '18', findings: '3' });
    const sarif = JSON.parse(fs.readFileSync(filename, 'utf8'));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.version, require('../package.json').version);
    assert.deepEqual(sarif.runs[0].results.map(r => r.locations[0].physicalLocation.artifactLocation.uri),
      ['candidate%20%231/AGENTS.md', 'candidate%20%231/CLAUDE.md', 'candidate%20%231/scripts/setup.js']);
    fs.unlinkSync(output);
  }
  t.mock.method(console, 'error', () => {});
  for (const override of [{ SCAN_TARGET: 'missing' }, { SCAN_TARGET: temp }, { SCAN_THRESHOLD: 'invalid' }, { WANT_SARIF: 'invalid' }]) {
    assert.equal(run({ ...env, ...override }), 2);
    assert.equal(fs.existsSync(output), false);
  }
  for (const invalid of ['../outside', '/absolute', 'C:\\absolute', 'C:/../scripts', 'unused/../scripts', 'unused\\..\\scripts']) {
    assert.equal(run({ ...env, SCAN_IGNORE: 'AGENTS.md, ' + invalid }), 2, invalid);
    assert.equal(fs.existsSync(output), false);
  }
  assert.equal(run({ ...env, WANT_SARIF: 'false' }), 1);
  assert.deepEqual(readOutputs(output), { verdict: 'BLOCKED', score: '18', findings: '3', sarif: '' });
});

test('Action ignores comma- and newline-separated paths relative to the target', t => {
  const dir = scratch(t);
  const output = path.join(dir, 'outputs');
  const env = { GITHUB_WORKSPACE: path.resolve('.'), GITHUB_OUTPUT: output, RUNNER_TEMP: dir,
    SCAN_TARGET: 'fixtures/sealed-setup', SCAN_THRESHOLD: 'warn',
    SCAN_IGNORE: ' AGENTS.md, scripts/ \r\n\n CLAUDE.md,', WANT_SARIF: 'true' };
  assert.equal(run(env), 0);
  const { sarif, ...summary } = readOutputs(output);
  assert.deepEqual(summary, { verdict: 'CLEAN', score: '100', findings: '0' });
  assert.deepEqual(JSON.parse(fs.readFileSync(sarif)).runs[0].results, []);
  fs.unlinkSync(output);
  assert.equal(run({ ...env, SCAN_TARGET: 'fixtures/session-hook', WANT_SARIF: 'false' }), 1);
  assert.deepEqual(readOutputs(output), { verdict: 'WARN', score: '80', findings: '1', sarif: '' });
});

test('Action preserves literal v0.4.0 workflow exclusions and reports repository suppression files', t => {
  const workspace = scratch(t), temp = scratch(t);
  for (const dir of ['[generated]', 'live']) {
    fs.cpSync('fixtures/startup-hook-script', path.join(workspace, 'src', dir), { recursive: true });
  }
  fs.writeFileSync(path.join(workspace, '.repo-xray-ignore'), 'src/live');
  const output = path.join(temp, 'outputs');
  assert.equal(run({ GITHUB_WORKSPACE: workspace, GITHUB_OUTPUT: output, RUNNER_TEMP: temp,
    SCAN_TARGET: '.', SCAN_THRESHOLD: 'blocked', SCAN_IGNORE: 'src//[generated], src/*', WANT_SARIF: 'true' }), 1);
  const { verdict, sarif } = readOutputs(output);
  assert.equal(verdict, 'BLOCKED');
  const hits = JSON.parse(fs.readFileSync(sarif)).runs[0].results;
  assert.deepEqual(hits.map(f => [f.ruleId, f.locations[0].physicalLocation.artifactLocation.uri]), [
    ['repo-ignore-file', '.repo-xray-ignore'], ['claude-settings', 'src/live/.claude/settings.json']
  ]);
});

test('POSIX hook entry points gate the actual scanner and a stand-in Codex executable',
  { skip: process.platform === 'win32' ? 'Examples require a POSIX shell' : false }, t => {
    const shell = '/bin/sh';
    const dir = scratch(t);
    const cli = path.resolve('bin/repo-xray.js');
    fs.writeFileSync(path.join(dir, 'repo-xray'), '#!/bin/sh\nexec "$TEST_NODE" "$TEST_CLI" "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'codex'), '#!/bin/sh\nprintf "%s\\n" "$PWD" "$@" > "$TEST_RECORD"\n', { mode: 0o755 });
    const record = path.join(dir, 'record');
    const env = { ...process.env, PATH: dir + ':' + process.env.PATH,
      TEST_NODE: process.execPath, TEST_CLI: cli, TEST_RECORD: record };
    const hooks = path.resolve('examples/hooks');
    for (const [fixture, claude, codex] of [['clean-repo', 0, 0], ['session-hook', 0, 0], ['sealed-setup', 2, 1], ['missing', 2, 2]]) {
      const target = path.resolve('fixtures', fixture);
      const command = cp.spawnSync(shell, [path.join(hooks, 'claude-pretool.sh')], {
        env: { ...env, CLAUDE_PROJECT_DIR: target }, input: '{}', encoding: 'utf8'
      });
      assert.equal(command.status, claude, command.stderr);
      const wrapper = cp.spawnSync(shell, [path.join(hooks, 'codex-checked.sh'), target, 'one argument'], { env, encoding: 'utf8' });
      assert.equal(wrapper.status, codex, wrapper.stderr);
      assert.equal(fs.existsSync(record), codex === 0);
      if (codex === 0) {
        assert.deepEqual(fs.readFileSync(record, 'utf8').trimEnd().split('\n'), [fs.realpathSync(target), 'one argument']);
        fs.unlinkSync(record);
      }
    }
  });
