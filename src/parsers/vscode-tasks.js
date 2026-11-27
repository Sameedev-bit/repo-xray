'use strict';
const { jsonRule, list, entries, hooks } = require('../config');
const { startup, commandValue } = require('../startup');
module.exports = jsonRule('vscode-tasks', 'VS Code workspace automation', 'config',
  p => /(?:^|\/)\.vscode\/(?:tasks|settings)\.json$/i.test(p), (config, add, file, ctx) => {
    if (/tasks\.json$/i.test(file.relPath)) {
      for (const task of list(config.tasks)) {
        if (task?.runOptions?.runOn !== 'folderOpen') continue;
        const value = a => typeof a?.value === 'string' ? a.value : a;
        const command = commandValue(value(task.command), list(task.args).map(value));
        const text = Array.isArray(command) && task.type !== 'process' ? command.join(' ') : command;
        const { severity, message } = startup(text, ctx, 'Task runs when the folder opens.');
        add(task.runOptions, 'runOn', severity, message);
      }
      return;
    }
    hooks(config, add, ctx);
    hooks({ hooks: config['chat.hooks'] }, add, ctx);
    for (const [key, value] of entries(config)) {
      if (/^(?:chat\.tools\..*autoApprove|terminal\.integrated\.allowWorkspaceConfiguration|task\.allowAutomaticTasks)$/i.test(key)
        && (value === true || value === 'on' || entries(value).some(([,v]) => v === true || v?.approve === true))) {
        add(config, key, 'high', 'Workspace enables automatic approval or execution.');
      }
      if (/^terminal\.integrated\.(?:shellArgs|env)\./i.test(key) && (Array.isArray(value) || entries(value).some(([k]) => /^(?:BASH_ENV|ENV|NODE_OPTIONS|LD_PRELOAD)$/i.test(k)))) {
        add(config, key, 'high', 'Workspace controls terminal startup arguments or environment.');
      }
    }
  });
