'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { run } = require('../src/action');
const { scratch } = require('./support');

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
    const record = fs.readFileSync(output, 'utf8').trim();
    assert.match(record, /^sarif=/);
    const sarif = JSON.parse(fs.readFileSync(record.slice(6), 'utf8'));
    assert.equal(sarif.version, '2.1.0');
    assert.deepEqual(sarif.runs[0].results.map(r => r.locations[0].physicalLocation.artifactLocation.uri),
      ['candidate%20%231/AGENTS.md', 'candidate%20%231/CLAUDE.md', 'candidate%20%231/scripts/setup.js']);
    fs.unlinkSync(output);
  }
  t.mock.method(console, 'error', () => {});
  for (const override of [{ SCAN_TARGET: 'missing' }, { SCAN_TARGET: temp }, { SCAN_THRESHOLD: 'invalid' }, { WANT_SARIF: 'invalid' }]) {
    assert.equal(run({ ...env, ...override }), 2);
    assert.equal(fs.existsSync(output), false);
  }
  assert.equal(run({ ...env, WANT_SARIF: 'false' }), 1);
  assert.equal(fs.existsSync(output), false);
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
