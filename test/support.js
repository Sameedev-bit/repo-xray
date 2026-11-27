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
function capture(dir, program, args, opts = {}, input) {
  let stdin = 'ignore';
  if (input !== undefined) {
    const file = path.join(dir, 'in');
    fs.writeFileSync(file, input);
    stdin = fs.openSync(file, 'r');
  }
  const out = path.join(dir, 'out');
  const err = path.join(dir, 'err');
  const stdout = fs.openSync(out, 'w');
  const stderr = fs.openSync(err, 'w');
  let result;
  try {
    result = cp.spawnSync(program, args, { ...opts, stdio: [stdin, stdout, stderr] });
    if (result.error) throw result.error;
  } finally {
    if (stdin !== 'ignore') fs.closeSync(stdin);
    fs.closeSync(stdout);
    fs.closeSync(stderr);
  }
  return { status: result.status, stdout: fs.readFileSync(out, 'utf8'), stderr: fs.readFileSync(err, 'utf8') };
}
function cli(t, args, opts = {}) {
  return capture(scratch(t), process.execPath, [path.resolve(__dirname, '../bin/repo-xray.js'), ...args], opts);
}
module.exports = { scratch, cli, capture };
