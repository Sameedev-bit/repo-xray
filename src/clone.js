'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

function validateUrl(url) {
  const match = /^https:\/\/github\.com\/([A-Za-z\d](?:[A-Za-z\d-]{0,37}[A-Za-z\d])?)\/([A-Za-z\d._-]{1,104})$/.exec(url);
  const repo = match?.[2].replace(/\.git$/, '');
  if (!match || match[0] !== url || !repo || repo === '.' || repo === '..' || repo.length > 100) {
    throw Error('Expected a public https://github.com/owner/repo URL');
  }
  return url;
}

function withClone(input, inspect) {
  const url = validateUrl(input);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-xray-'));
  try {
    const hooks = path.join(scratch, 'empty');
    const checkout = path.join(scratch, 'checkout');
    fs.mkdirSync(hooks);
    // Start with a new environment. Inherited config, SSH agents, HTTP headers,
    // credential helpers, proxy credentials and user filters must stay outside.
    const env = {
      PATH: (process.env.PATH || '').split(path.delimiter).filter(p => path.isAbsolute(p)).join(path.delimiter),
      HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: scratch,
      TMPDIR: scratch, TMP: scratch, TEMP: scratch, GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(scratch, 'unused'), GIT_ATTR_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_LFS_SKIP_SMUDGE: '1',
      GIT_ALLOW_PROTOCOL: 'https', GIT_CEILING_DIRECTORIES: path.dirname(scratch)
    };
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
    const args = ['-c', 'core.hooksPath=' + hooks, '-c', 'credential.helper=',
      '-c', 'credential.interactive=false', '-c', 'http.followRedirects=false',
      'clone', '--depth', '1', '--no-tags', '--single-branch', '--no-recurse-submodules',
      '--template=' + hooks, '--', url, checkout];
    const result = cp.spawnSync('git', args, { cwd: scratch, env, stdio: 'ignore', timeout: 120000, windowsHide: true });
    if (result.error || result.status !== 0) throw Error('Anonymous GitHub clone failed');
    return inspect(checkout);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
module.exports = { withClone, validateUrl };
