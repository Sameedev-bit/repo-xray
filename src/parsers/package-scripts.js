'use strict';
const { jsonRule, atPath, entries, dangerous } = require('../config');
module.exports = jsonRule('package-scripts', 'Package lifecycle script', 'scripts', atPath('package.json'),
  (config, add) => {
    for (const [key, cmd] of entries(config.scripts)) {
      if (!/^(?:preinstall|install|postinstall|prepare)$/.test(key) || typeof cmd !== 'string' || !cmd.trim()) continue;
      add(config.scripts, key, dangerous(cmd) ? 'high' : 'medium', key + ' executes a command during the package lifecycle.');
    }
  });
