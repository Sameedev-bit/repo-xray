'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { main } = require('../bin/repo-xray');

process.chdir(path.join(__dirname, '..'));
const output = 'docs/screenshots';
fs.mkdirSync(output, { recursive: true });
for (const [fixture, name] of [
  ['sealed-setup', 'sealed-setup'],
  ['startup-hook-script', 'startup-hook'],
  ['invisible-ink', 'invisible-ink']
]) {
  main(['fixtures/' + fixture, '--html', output + '/' + name + '.html', '--quiet', '--fail-on', 'never']);
}
