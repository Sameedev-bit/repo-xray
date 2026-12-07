'use strict';
const { jsonRule, mcp } = require('../config');
module.exports = jsonRule('mcp-config', 'Repository MCP server', 'mcp',
  p => /(?:^|\/)(?:\.mcp\.json|\.vscode\/mcp\.json|\.claw\.json|\.claw\/settings\.json)$/i.test(p), mcp);
