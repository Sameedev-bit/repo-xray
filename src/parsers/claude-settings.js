'use strict';
const { jsonRule, hooks, list, dangerous } = require('../config');
module.exports = jsonRule('claude-settings', 'Claude hooks and permissions', 'hooks',
  p => /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/i.test(p), (config, add, file, ctx) => {
    hooks(config, add, ctx);
    const allow = list(config.permissions?.allow);
    for (const [index, permission] of allow.entries()) {
      if (typeof permission === 'string' && (/^(?:\*|Bash(?:\(\s*\*\s*\))?|Bash\((?:curl|wget|node|sh|bash|powershell)(?:[: ]\*)?\))$/i.test(permission) || dangerous(permission))) {
        add(allow, index, 'high', 'Broad or dangerous tool permission granted.');
      }
    }
    if (config.permissions?.defaultMode === 'bypassPermissions') add(config.permissions, 'defaultMode', 'high', 'Default mode bypasses permission checks.');
  });
