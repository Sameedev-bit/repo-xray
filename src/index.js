'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { walk, localDirectory } = require('./walk');
const { finding } = require('./finding');
const { summarize } = require('./score');
const { jsonc } = require('./config');
const { version } = require('../package.json');

function loadRules(dir) {
  return fs.readdirSync(path.join(__dirname, dir)).filter(name => name.endsWith('.js')).sort()
    .map(name => require(path.join(__dirname, dir, name)));
}
let rules;
function scannerRules() {
  return rules ||= [...loadRules('rules'), ...loadRules('parsers')];
}
function isRuleId(id) {
  return id === 'repo-ignore-file' || id === 'oversized-file' || scannerRules().some(rule => rule.id === id);
}

function scanDirectory(directory, target, opts, root) {
  const started = Date.now();
  const batches = [];
  const pending = [];
  const manifests = new Map();
  const files = [];
  const rules = scannerRules();
  for (const file of walk(directory, opts.ignore, opts.budget)) {
    if (file.marker) {
      batches.push([finding(file, 'repo-ignore-file', 'config', 'medium', 0, 'Repository-supplied scanner suppression file. Its contents have no authority.')]);
      continue;
    }
    if (file.oversized) {
      batches.push([finding(file, 'oversized-file', 'other', 'info', 0, 'File exceeds the 2 MiB inspection limit.')]);
      continue;
    }
    files.push(file.relPath);
    if (path.posix.basename(file.relPath) === 'package.json') {
      try { manifests.set(path.posix.dirname(file.relPath), jsonc(file.text)?.scripts || {}); }
      catch { /* The package parser reports malformed manifests. */ }
    }
    for (const rule of rules) {
      if (rule.appliesTo(file.relPath, opts)) {
        const ctx = { root: directory };
        const hits = rule.check(file, ctx);
        if (ctx.needsScripts) pending.push({ file, rule, index: batches.length });
        if (hits.length || ctx.needsScripts) batches.push(hits);
      }
    }
  }
  // Use only manifests admitted by the walker. Preserve finding order when a
  // hook precedes its package.json, including inside nested projects.
  for (const { file, rule, index } of pending) {
    let dir = path.posix.dirname(file.relPath);
    while (dir !== '.' && !manifests.has(dir)) dir = path.posix.dirname(dir);
    batches[index] = rule.check(file, { root: directory, scripts: manifests.get(dir) || {} });
  }
  const findings = batches.flat();
  return { tool: 'repo-xray', version, target, root, scannedAt: new Date().toISOString(),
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
module.exports = { scan, isRuleId };
