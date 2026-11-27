'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, '.scratch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// Regular file descriptors also work in environments without named pipes.
function cli(t, args, opts = {}) {
  const dir = scratch(t);
  const out = path.join(dir, 'out');
  const err = path.join(dir, 'err');
  const stdout = fs.openSync(out, 'w');
  const stderr = fs.openSync(err, 'w');
  let result;
  try {
    result = cp.spawnSync(process.execPath, [path.resolve(__dirname, '../bin/repo-xray.js'), ...args],
      { ...opts, stdio: ['ignore', stdout, stderr] });
    if (result.error) throw result.error;
  } finally { fs.closeSync(stdout); fs.closeSync(stderr); }
  return { status: result.status, stdout: fs.readFileSync(out, 'utf8'), stderr: fs.readFileSync(err, 'utf8') };
}
module.exports = { scratch, cli };
