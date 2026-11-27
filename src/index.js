'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { walk, localDirectory } = require('./walk');
const { finding } = require('./finding');
const { summarize } = require('./score');

function loadRules(dir) {
  return fs.readdirSync(path.join(__dirname, dir)).filter(name => name.endsWith('.js')).sort()
    .map(name => require(path.join(__dirname, dir, name)));
}
function scanDirectory(directory, target, opts, root) {
  const started = Date.now();
  const findings = [];
  const files = [];
  const rules = [...loadRules('rules'), ...loadRules('parsers')];
  for (const file of walk(directory, opts.ignore)) {
    if (file.marker) {
      findings.push(finding(file, 'repo-ignore-file', 'config', 'medium', 0, 'Repository-supplied scanner suppression file. Its contents have no authority.'));
      continue;
    }
    if (file.oversized) {
      findings.push(finding(file, 'oversized-file', 'other', 'info', 0, 'File exceeds the 2 MiB inspection limit.'));
      continue;
    }
    files.push(file.relPath);
    for (const rule of rules) {
      if (rule.appliesTo(file.relPath, opts)) {
        for (const hit of rule.check(file, opts)) findings.push(hit);
      }
    }
  }
  return { tool: 'repo-xray', version: '0.1.0', target, root, scannedAt: new Date().toISOString(),
    filesScanned: files.length, durationMs: Date.now() - started, ...summarize(findings), findings, files };
}

function scan(target, opts = {}) {
  if (typeof target !== 'string' || !target) throw Error('A repository path or URL is required');
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    return require('./clone').withClone(target, dir => scanDirectory(dir, target, opts, target.split('/').pop()));
  }
  const directory = localDirectory(target);
  return scanDirectory(directory, target, opts, path.basename(directory) || '.');
}
module.exports = { scan };
