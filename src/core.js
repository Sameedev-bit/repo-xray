'use strict';
const { LIMIT, isMarker, decodeText } = require('./files');
const { finding } = require('./finding');
const { summarize } = require('./score');
const { jsonc } = require('./config');
const { parent, fileInventory } = require('./repository-path');
const { pluginManifest, collectPluginPaths } = require('./plugin-hooks');
const { version } = require('../package.json');

function scanFiles(rules, entries, { target = '.', root = target, context = {}, ruleOptions = {} } = {}) {
  const started = Date.now();
  const batches = [];
  const pending = [];
  const deferred = [];
  const paths = new Set();
  const executables = new Set();
  const pluginHooks = new Set();
  const pluginSkills = new Set();
  const manifests = new Map();
  const markers = new Set();
  const files = [];
  const binaryRules = rules.filter(rule => rule.binary);
  const textRules = rules.filter(rule => !rule.binary);
  for (const entry of entries) {
    const relPath = entry.relPath ?? entry.path;
    if (isMarker(relPath) && !markers.has(relPath)) {
      markers.add(relPath);
      batches.push([finding({ relPath, text: '' }, 'repo-ignore-file', 'config', 'medium', 0, 'Repository-supplied scanner suppression file. repo-xray intentionally ignored its suppression settings.')]);
    }
    if (entry.marker) continue;
    paths.add(relPath);
    if (entry.executable) executables.add(relPath);
    const size = entry.size ?? entry.bytes?.byteLength ?? new TextEncoder().encode(entry.text).byteLength;
    const file = { relPath, absPath: entry.absPath, size, text: '' };
    if (size > LIMIT) {
      batches.push([finding(file, 'oversized-file', 'other', 'info', 0, 'File exceeds the 2 MiB inspection limit.')]);
    }
    if (entry.bytes) {
      for (const rule of binaryRules) {
        if (rule.appliesTo(relPath, ruleOptions)) batches.push(rule.check({ ...file, bytes: entry.bytes }));
      }
    }
    if (size > LIMIT) continue;
    file.text = entry.text ?? decodeText(entry.bytes);
    if (file.text === undefined) continue;
    files.push(file.relPath);
    if (pluginManifest.test(file.relPath)) collectPluginPaths(file, pluginHooks, pluginSkills);
    if (file.relPath.split('/').pop() === 'package.json') {
      try { manifests.set(parent(file.relPath), jsonc(file.text)?.scripts || {}); }
      catch { /* The package parser reports malformed manifests. */ }
    }
    for (const rule of textRules) {
      if (rule.appliesTo(file.relPath, ruleOptions, file)) {
        if (rule.needsInventory) {
          deferred.push({ file, rule, index: batches.length });
          batches.push([]);
          continue;
        }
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
  const inventory = fileInventory(paths, executables);
  for (const { file, rule, index } of deferred) {
    batches[index] = rule.check(file, { ...context, inventory, pluginHooks, pluginSkills });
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
  require('./rules/gguf-metadata'),
  require('./rules/grok-build-explorer'),
  require('./rules/html-comment-instructions'),
  require('./rules/instruction-injection'),
  require('./rules/invisible-unicode'),
  require('./rules/obfuscated-js'),
  require('./rules/skill-dll-sideload'),
  require('./parsers/agent-hooks'),
  require('./parsers/claude-permission-hook'),
  require('./parsers/claude-settings'),
  require('./parsers/codex-config'),
  require('./parsers/cursor-config'),
  require('./parsers/devcontainer'),
  require('./parsers/docker-kit-credentials'),
  require('./parsers/git-hooks'),
  require('./parsers/git-lfs'),
  require('./parsers/mcp-config'),
  require('./parsers/opencode-provider'),
  require('./parsers/package-scripts'),
  require('./parsers/pdm-startup'),
  require('./parsers/vscode-tasks')
]);
module.exports = { ...builtin, createScanner };
