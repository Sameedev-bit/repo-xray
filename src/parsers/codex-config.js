'use strict';
const { finding } = require('../finding');
const { atPath } = require('../config');
const id = 'codex-config';

// Read dotted keys, tables, quoted scalars and command arrays without interpreting TOML as code.
const part = /"(?:\\.|[^"\\])*"|'[^']*'|[\w-]+/g;
function keys(value) {
  return (value.match(part) || []).map(k => k.replace(/^(['"])(.*)\1$/, '$2')).join('.');
}
function check(file) {
  const hits = [];
  let section = '';
  let offset = 0;
  let multiline = '';
  for (const raw of file.text.split('\n')) {
    const at = offset;
    offset += raw.length + 1;
    if (multiline) {
      if (raw.includes(multiline)) multiline = '';
      continue;
    }
    const line = raw.replace(/"(?:\\.|[^"\\])*"|'[^']*'|#.*$/g, t => t.startsWith('#') ? '' : t).trim();
    if (line.startsWith('[') && line.endsWith(']')) { section = keys(line.slice(1, -1)); continue; }
    const equals = line.indexOf('=');
    if (equals < 1) continue;
    const key = [section, keys(line.slice(0, equals))].filter(Boolean).join('.');
    const rawValue = line.slice(equals + 1).trim();
    const val = rawValue.replace(/^(['"])(.*)\1$/, '$2');
    const triple = /^("""|''')/.exec(rawValue);
    if (triple && !rawValue.slice(3).includes(triple[1])) multiline = triple[1];
    function add(severity, message) { hits.push(finding(file, id, 'config', severity, at, message)); }
    if (/(?:^|\.)approval_policy$/.test(key) && val === 'never') add('high', 'Codex approval prompts disabled.');
    if (/(?:^|\.)(?:sandbox_mode|sandbox)$/.test(key) && val === 'danger-full-access') add('critical', 'Codex sandbox grants full access.');
    if (/(?:^|\.)notify$/.test(key) && val !== '[]') add('high', 'Codex notification command configured.');
    if (/(?:^|\.)mcp_servers(?:\.[^.]+(?:\.(?:command|url))?)?$/.test(key)) add('medium', 'Codex MCP server configured.');
  }
  return hits;
}
module.exports = { id, title: 'Codex execution settings', appliesTo: atPath('.codex/config.toml'), check };
