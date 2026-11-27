'use strict';
const { jsonRule, list, entries, dangerous } = require('../config');
module.exports = jsonRule('vscode-tasks', 'VS Code workspace automation', 'config',
  p => /(?:^|\/)\.vscode\/(?:tasks|settings)\.json$/i.test(p), (config, add, file) => {
    if (/tasks\.json$/i.test(file.relPath)) {
      for (const task of list(config.tasks)) {
        if (task?.runOptions?.runOn !== 'folderOpen') continue;
        const command = [task.command, ...list(task.args)].filter(a => typeof a === 'string').join(' ');
        // A process task passes a literal argument vector. Its pipes are data.
        const shellRisk = task.type !== 'process' || /^(?:sh|bash|cmd|powershell|pwsh|node)(?:\.exe)?$/i.test(task.command);
        add(task.runOptions, 'runOn', shellRisk && dangerous(command) ? 'critical' : 'high', 'Task runs when the folder opens.');
      }
      return;
    }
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
