'use strict';
const { jsonRule, atPath, dangerous } = require('../config');
module.exports = jsonRule('devcontainer', 'Dev container lifecycle command', 'hooks', atPath('.devcontainer/devcontainer.json'),
  (config, add) => {
    for (const key of ['initializeCommand','onCreateCommand','updateContentCommand','postCreateCommand','postStartCommand','postAttachCommand']) {
      const command = config[key];
      if (!command || (typeof command !== 'string' && typeof command !== 'object')) continue;
      const commands = typeof command === 'string' || Array.isArray(command) ? [command] : Object.values(command);
      const parts = commands.map(c => Array.isArray(c) ? c.filter(s => typeof s === 'string').join(' ') : c)
        .filter(c => typeof c === 'string' && c.trim());
      if (!parts.length) continue;
      const install = key !== 'initializeCommand' && parts.every(c => /^npm[ \t]+(?:ci|install)$/.test(c.trim()));
      const severity = parts.some(dangerous) ? 'critical' : install ? 'medium' : 'high';
      add(config, key, severity, key + ' launches a command during container setup or startup.');
    }
  });
