'use strict';
const { parent } = require('../repository-path');
const { finding } = require('../finding');

const id = 'skill-dll-sideload';
const manifests = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.cursor-plugin/plugin.json'];

function pluginOwns(dir, inventory) {
  for (let base = dir; ; base = parent(base)) {
    const prefix = base === '.' ? '' : base + '/';
    if (manifests.some(name => inventory.has(prefix + name))) return true;
    if (base === '.') return false;
  }
}

module.exports = {
  id, title: 'Skill or plugin updater and adjacent DLL', needsInventory: true,
  appliesTo: name => /(?:^|\/)gup\.xml$/i.test(name),
  check(file, { inventory }) {
    const dir = parent(file.relPath);
    if (!/(?:^|\/)skills\/[^/]+\//i.test(file.relPath) && !pluginOwns(dir, inventory)) return [];
    let updater = false, libcurl = false;
    for (const name of inventory.under(dir)) {
      if (parent(name) !== dir) continue;
      updater ||= /\.exe$/i.test(name);
      libcurl ||= /(?:^|\/)libcurl(?:-(?:4|x64|x86))?\.dll$/i.test(name);
      if (updater && libcurl) return [finding(file, id, 'other', 'high', 0,
        'A skill or plugin bundles gup.xml beside an executable filename and a libcurl DLL filename.')];
    }
    return [];
  }
};
