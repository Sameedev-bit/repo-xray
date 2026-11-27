'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const expected = require('../fixtures/EXPECTED.json');
const { scan } = require('../src');
const { cli } = require('./support');

for (const [name, spec] of Object.entries(expected)) {
  test('API and CLI fixture: ' + name, t => {
    const target = 'fixtures/' + name;
    const report = scan(target);
    assert.equal(report.verdict, spec.verdict);
    assert.deepEqual([...new Set(report.findings.map(f => f.ruleId))].sort(), [...spec.rules].sort());
    if (spec.verdict === 'CLEAN') assert.equal(report.findings.length, 0);
    const result = cli(t, [target, '--json']);
    assert.equal(result.status, Number(spec.verdict === 'BLOCKED'), result.stderr);
    const cliReport = JSON.parse(result.stdout);
    assert.equal(cliReport.verdict, spec.verdict);
    assert.equal(cliReport.version, require('../package.json').version);
    assert.deepEqual(cliReport.findings, report.findings);
    for (const f of report.findings) {
      assert.ok(f.line >= 1 && f.column >= 1 && f.evidence.length <= 200);
      assert.ok(!f.file.includes('\\'));
    }
  });
}
