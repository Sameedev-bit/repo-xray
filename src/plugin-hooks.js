'use strict';
const { jsonc, list } = require('./config');
const { parent, relativeTo } = require('./repository-path');

const pluginManifest = /(?:^|\/)\.claude-plugin\/plugin\.json$/i;

function collectPluginPaths(file, hooks, skills) {
  let manifest;
  try { manifest = jsonc(file.text); }
  catch { return; }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return;
  const root = parent(parent(file.relPath));
  for (const [value, defaultPath, registry] of [
    [manifest.hooks, 'hooks/hooks.json', hooks], [manifest.skills, 'skills', skills]
  ]) {
    for (const name of [defaultPath, value, ...list(value)]) {
      const target = relativeTo(root, name);
      if (target && (root === '.' || target === root || target.startsWith(root + '/'))) registry.add(target);
    }
  }
}

module.exports = { pluginManifest, collectPluginPaths };
