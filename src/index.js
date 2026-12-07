'use strict';
const path = require('node:path');
const { walk, localDirectory, localContext } = require('./walk');
const { createScanner } = require('./core');
const { exclusions } = require('./files');
const { gitInspection, isGitRule } = require('./git-metadata');
const { summarize } = require('./score');
const rulePaths = require('./rule-paths');

let scanner;
function localScanner() {
  return scanner ||= createScanner(rulePaths().map(name => require('./' + name)));
}

function scanDirectory(directory, target, opts, root, skip) {
  const started = Date.now();
  const git = gitInspection(directory, skip, opts.budget);
  let metadata;
  function* entries() {
    yield* walk(directory, skip, opts.budget, false, git.checkout);
    metadata = git.finish();
    yield* metadata.hooks;
  }
  const report = localScanner().scanFiles(entries(), {
    target, root, context: localContext(directory), ruleOptions: opts
  });
  if (metadata.findings.length) {
    report.findings.push(...metadata.findings);
    Object.assign(report, summarize(report.findings));
  }
  if (metadata.limitations.length) {
    report.limitations = metadata.limitations;
    report.partial = true;
  }
  if (skip.paths.length) {
    report.excluded = skip.paths;
    report.partial = true;
  }
  report.durationMs = Date.now() - started;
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
module.exports = { scan, isRuleId: id => isGitRule(id) || localScanner().isRuleId(id) };
