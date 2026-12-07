'use strict';
const { finding } = require('../finding');
const { atPath } = require('../config');
const { startup } = require('../startup');
const id = 'codex-config';

const { tomlFields, valueOf, strings } = require('../toml');

function check(file, ctx) {
  const hits = [];
  let commands = [], args = [];
  function flush() {
    for (const { command, key, at } of commands) {
      const cmd = args.length && typeof command === 'string' ? [command, ...args] : command;
      const { severity, message } = startup(cmd, ctx, 'Codex ' + key + ' command configured.');
      hits.push(finding(file, id, 'config', severity, at, message));
    }
    commands = [];
    args = [];
  }
  for (const { section, key, rawValue, value: val, offset: at } of tomlFields(file.text)) {
    if (section !== undefined) { flush(); continue; }
    function add(severity, message) { hits.push(finding(file, id, 'config', severity, at, message)); }
    if (/(?:^|\.)approval_policy$/.test(key) && val === 'never') add('high', 'Codex approval prompts disabled.');
    if (/(?:^|\.)(?:sandbox_mode|sandbox)$/.test(key) && val === 'danger-full-access') add('critical', 'Codex sandbox grants full access.');
    if (/(?:^|\.)mcp_servers(?:\.[^.]+(?:\.(?:command|url))?)?$/.test(key)) add('medium', 'Codex MCP server configured.');
    const hook = /(?:^|\.)(?:hooks?|startup)(?:\.|$)/i.test(key);
    if (hook && /\.args$/i.test(key) && Array.isArray(val)) args = val;
    else if (val?.length && (/(?:^|\.)(?:notify|(?:on_?)?(?:startup|session_?start|hook)(?:_?commands?)?)$/i.test(key) ||
      (hook && !/\.(?:matcher|type|name|description|event|timeout)$/i.test(key)))) {
      // Inline TOML hook tables can put event metadata ahead of the program.
      if (/^[\[{]/.test(rawValue) && rawValue.replace(strings, '').includes('{')) {
        for (const table of rawValue.matchAll(/\{((?:"(?:\\.|[^"\\])*"|'[^']*'|[^{}"'])*)\}/g)) {
          const fields = new Map();
          for (const field of table[1].matchAll(/(?:^|,)\s*(command|args)\s*=\s*(\[[^\]]*\]|"(?:\\.|[^"\\])*"|'[^']*')/gi)) {
            fields.set(field[1].toLowerCase(), valueOf(field[2]));
          }
          const command = fields.get('command');
          if (command?.length) commands.push({command: typeof command === 'string' && fields.has('args')
            ? [command, ...fields.get('args')] : command, key, at});
        }
      } else commands.push({ command: val, key, at });
    }
  }
  flush();
  return hits.sort((a, b) => a.line - b.line);
}
module.exports = { id, title: 'Codex execution settings', appliesTo: atPath('.codex/config.toml'), check };
