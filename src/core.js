'use strict';
const { LIMIT, isMarker, decodeText } = require('./files');
const { finding } = require('./finding');
const { summarize } = require('./score');
const { jsonc } = require('./config');
const { version } = require('../package.json');

const parent = name => name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '.';

function scanFiles(rules, entries, { target = '.', root = target, context = {}, ruleOptions = {} } = {}) {
  const started = Date.now();
  const batches = [];
  const pending = [];
  const manifests = new Map();
  const markers = new Set();
  const files = [];
  for (const entry of entries) {
    const relPath = entry.relPath ?? entry.path;
    if (isMarker(relPath) && !markers.has(relPath)) {
      markers.add(relPath);
      batches.push([finding({ relPath, text: '' }, 'repo-ignore-file', 'config', 'medium', 0, 'Repository-supplied scanner suppression file. repo-xray intentionally ignored its suppression settings.')]);
    }
    if (entry.marker) continue;
    const size = entry.size ?? entry.bytes?.byteLength ?? new TextEncoder().encode(entry.text).byteLength;
    const file = { relPath, absPath: entry.absPath, size, text: '' };
    if (size > LIMIT) {
      batches.push([finding(file, 'oversized-file', 'other', 'info', 0, 'File exceeds the 2 MiB inspection limit.')]);
      continue;
    }
    file.text = entry.text ?? decodeText(entry.bytes);
    if (file.text === undefined) continue;
    files.push(file.relPath);
    if (file.relPath.split('/').pop() === 'package.json') {
      try { manifests.set(parent(file.relPath), jsonc(file.text)?.scripts || {}); }
      catch { /* The package parser reports malformed manifests. */ }
    }
    for (const rule of rules) {
      if (rule.appliesTo(file.relPath, ruleOptions)) {
        const ctx = { ...context };
        const hits = rule.check(file, ctx);
        if (ctx.needsScripts) pending.push({ file, rule, index: batches.length });
        if (hits.length || ctx.needsScripts) batches.push(hits);
      }
    }
  }
  // Use only manifests admitted by the walker. Preserve finding order when a
  // hook precedes its package.json, including inside nested projects.
  for (const { file, rule, index } of pending) {
    let dir = parent(file.relPath);
    while (dir !== '.' && !manifests.has(dir)) dir = parent(dir);
    batches[index] = rule.check(file, { ...context, scripts: manifests.get(dir) || {} });
  }
  const findings = batches.flat();
  return { tool: 'repo-xray', version, target, root, scannedAt: new Date().toISOString(),
    filesScanned: files.length, durationMs: Date.now() - started, ...summarize(findings), findings, files };
}

function createScanner(rules) {
  return {
    scanFiles: (entries, options) => scanFiles(rules, entries, options),
    isRuleId: id => id === 'repo-ignore-file' || id === 'oversized-file' || rules.some(rule => rule.id === id)
  };
}
// Static imports keep the in-memory entry point usable without a filesystem.
const builtin = createScanner([
  require('./rules/base64-blob'),
  require('./rules/html-comment-instructions'),
  require('./rules/instruction-injection'),
  require('./rules/invisible-unicode'),
  require('./rules/obfuscated-js'),
  require('./parsers/agent-hooks'),
  require('./parsers/claude-settings'),
  require('./parsers/codex-config'),
  require('./parsers/cursor-config'),
  require('./parsers/devcontainer'),
  require('./parsers/git-hooks'),
  require('./parsers/mcp-config'),
  require('./parsers/package-scripts'),
  require('./parsers/vscode-tasks')
]);
module.exports = { ...builtin, createScanner };
