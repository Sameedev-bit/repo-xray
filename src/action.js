'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { main, errorMessage } = require('../bin/repo-xray');
const { localDirectory } = require('./walk');

function run(env) {
  try {
    const workspace = fs.realpathSync(env.GITHUB_WORKSPACE);
    const target = localDirectory(path.resolve(workspace, env.SCAN_TARGET));
    const args = [target, '--quiet', '--fail-on', env.SCAN_THRESHOLD];
    if (env.WANT_SARIF === 'false') return main(args);
    if (env.WANT_SARIF !== 'true') throw Error('The sarif input must be true or false');

    const relative = path.relative(workspace, target);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw Error('SARIF locations require a target inside the checked-out workspace');
    }
    const prefix = relative ? relative.split(path.sep).join('/') + '/' : '';
    const output = path.join(env.RUNNER_TEMP, 'repo-xray-' + randomUUID() + '.sarif');
    const code = main([...args, '--sarif', output], prefix);
    // Both passing and threshold-failing scans produce a complete report.
    fs.appendFileSync(env.GITHUB_OUTPUT, 'sarif=' + output + '\n');
    return code;
  } catch (error) {
    console.error(errorMessage(error));
    return 2;
  }
}
module.exports = { run };
