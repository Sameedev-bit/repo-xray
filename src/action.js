'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writeReport, errorMessage } = require('../bin/repo-xray');
const { scan } = require('./index');
const { sarif } = require('./report/json');
const { failingVerdicts } = require('./score');
const { localDirectory } = require('./walk');

// Workflow inputs retain the v0.4.0 literal-prefix grammar, including bracketed names.
function actionPrefix(value) {
  const input = value.replace(/\\/g, '/');
  const prefix = path.posix.normalize(input).replace(/\/$/, '');
  if (!prefix || prefix === '.' || input.split('/').includes('..') || /^(?:\/|[A-Za-z]:)/.test(prefix)) {
    throw Error('Ignore paths must name a relative file or directory');
  }
  return prefix;
}

function run(env) {
  try {
    const workspace = fs.realpathSync(env.GITHUB_WORKSPACE);
    const target = localDirectory(path.resolve(workspace, env.SCAN_TARGET));
    const failures = failingVerdicts(env.SCAN_THRESHOLD);
    const ignore = (env.SCAN_IGNORE || '').split(/[,\n]/).map(item => item.trim()).filter(Boolean);
    if (!['true', 'false'].includes(env.WANT_SARIF)) throw Error('The sarif input must be true or false');

    let output = '';
    let prefix = '';
    if (env.WANT_SARIF === 'true') {
      const relative = path.relative(workspace, target);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw Error('SARIF locations require a target inside the checked-out workspace');
      }
      if (relative) prefix = relative.split(path.sep).join('/') + '/';
      output = path.join(env.RUNNER_TEMP, 'repo-xray-' + randomUUID() + '.sarif');
    }
    const report = scan(target, { ignore }, actionPrefix);
    if (output) writeReport(output, sarif(report, prefix));
    fs.appendFileSync(env.GITHUB_OUTPUT, [
      'verdict=' + report.verdict, 'score=' + report.score,
      'findings=' + report.findings.length, 'sarif=' + output
    ].join('\n') + '\n');
    return Number(failures.includes(report.verdict));
  } catch (error) {
    console.error(errorMessage(error));
    return 2;
  }
}
module.exports = { run };
