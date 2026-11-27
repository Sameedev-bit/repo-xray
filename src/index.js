'use strict';
const path = require('node:path');
const { walk, localDirectory, localContext } = require('./walk');
const { createScanner } = require('./core');
const { exclusions } = require('./files');
const rulePaths = require('./rule-paths');

let scanner;
function localScanner() {
  return scanner ||= createScanner(rulePaths().map(name => require('./' + name)));
}

function scanDirectory(directory, target, opts, root, skip) {
  const report = localScanner().scanFiles(walk(directory, skip, opts.budget), {
    target, root, context: localContext(directory), ruleOptions: opts
  });
  if (skip.paths.length) {
    report.excluded = skip.paths;
    report.partial = true;
  }
  return report;
}

function scan(target, opts = {}, normalizeIgnore) {
  if (typeof target !== 'string' || !target) throw Error('A repository path or URL is required');
  const skip = exclusions(opts.ignore, normalizeIgnore);
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    return require('./clone').withClone(target, dir => scanDirectory(dir, target, opts, target.split('/').pop(), skip));
  }
  const directory = localDirectory(target);
  return scanDirectory(directory, target, opts, path.basename(directory) || '.', skip);
}
module.exports = { scan, isRuleId: id => localScanner().isRuleId(id) };
