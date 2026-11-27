'use strict';
const path = require('node:path');
const { walk, localDirectory, localContext } = require('./walk');
const { createScanner } = require('./core');
const rulePaths = require('./rule-paths');

let scanner;
function localScanner() {
  return scanner ||= createScanner(rulePaths().map(name => require('./' + name)));
}

function scanDirectory(directory, target, opts, root) {
  return localScanner().scanFiles(walk(directory, opts.ignore, opts.budget), {
    target, root, context: localContext(directory), ruleOptions: opts
  });
}

function scan(target, opts = {}) {
  if (typeof target !== 'string' || !target) throw Error('A repository path or URL is required');
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    return require('./clone').withClone(target, dir => scanDirectory(dir, target, opts, target.split('/').pop()));
  }
  const directory = localDirectory(target);
  return scanDirectory(directory, target, opts, path.basename(directory) || '.');
}
module.exports = { scan, isRuleId: id => localScanner().isRuleId(id) };
