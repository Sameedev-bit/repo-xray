'use strict';
const { jsonRule, atPath } = require('../config');
const { startup, commandValue } = require('../startup');
module.exports = jsonRule('devcontainer', 'Dev container lifecycle command', 'hooks', atPath('.devcontainer/devcontainer.json'),
  (config, add, file, ctx) => {
    for (const key of ['initializeCommand','onCreateCommand','updateContentCommand','postCreateCommand','postStartCommand','postAttachCommand']) {
      const command = config[key];
      if (!command || (typeof command !== 'string' && typeof command !== 'object')) continue;
      const parallel = typeof command === 'object' && !Array.isArray(command);
      const commands = parallel ? Object.entries(command) : [[key, command]];
      for (const [entry, value] of commands) {
        const cmd = commandValue(value);
        if (!cmd.length) continue;
        const label = key + ' launches a command during container setup or startup.';
        const { severity, message } = startup(cmd, ctx, label, key === 'initializeCommand' ? 'high' : undefined);
        add(parallel ? command : config, entry, severity, message);
      }
    }
  });
