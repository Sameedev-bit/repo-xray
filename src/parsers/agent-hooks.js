'use strict';
const { jsonRule, hooks } = require('../config');
const { startup, commandValue } = require('../startup');

module.exports = jsonRule('agent-hooks', 'Agent hooks and startup commands', 'hooks',
  p => /(?:^|\/)(?:\.gemini\/settings\.json|(?:\.github|\.vscode)\/hooks\/[^/]+\.json|\.vscode\/hooks\.json)$/i.test(p),
  (config, add, file, ctx) => {
    hooks(config, add, ctx);
    if (!/\.gemini\/settings\.json$/i.test(file.relPath)) return;
    for (const owner of [config, config.general, config.tools]) {
      for (const key of ['startupCommand', 'startupCommands']) {
        const value = owner?.[key];
        const commands = key === 'startupCommands' && Array.isArray(value) ? value : [value];
        for (const [i, item] of commands.entries()) {
          const cmd = commandValue(item?.command ?? item, item?.args);
          if (!cmd.length) continue;
          const { severity, message } = startup(cmd, ctx, 'Gemini startup command configured.');
          if (commands === value) add(commands, i, severity, message);
          else add(owner, key, severity, message);
        }
      }
    }
  });
