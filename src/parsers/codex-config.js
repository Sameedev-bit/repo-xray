'use strict';
const { finding } = require('../finding');
const { atPath } = require('../config');
const { startup } = require('../startup');
const id = 'codex-config';

const strings = /"(?:\\.|[^"\\])*"|'[^']*'/g;
const part = /"(?:\\.|[^"\\])*"|'[^']*'|[\w-]+/g;
function keys(value) {
  return (value.match(part) || []).map(k => k.replace(/^(['"])(.*)\1$/, '$2')).join('.');
}
function literal(quoted) {
  if (quoted.startsWith('"')) {
    try { return JSON.parse(quoted); } catch { /* Keep unrecognized TOML escapes literal. */ }
  }
  return quoted.slice(1, -1);
}
function valueOf(raw) {
  if (raw.startsWith('"""') || raw.startsWith("'''")) return raw.slice(3, -3);
  const values = (raw.match(strings) || []).map(literal);
  return raw.startsWith('[') ? values : values[0];
}
function check(file, ctx) {
  const hits = [];
  let section = '', offset = 0;
  const lines = file.text.split('\n');
  const strip = raw => raw.replace(/"(?:\\.|[^"\\])*"|'[^']*'|#.*$/g, t => t.startsWith('#') ? '' : t).trim();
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
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], at = offset;
    offset += raw.length + 1;
    const line = strip(raw);
    if (line.startsWith('[') && line.endsWith(']')) { flush(); section = keys(line); continue; }
    const equals = line.indexOf('=');
    if (equals < 1) continue;
    const key = [section, keys(line.slice(0, equals))].filter(Boolean).join('.');
    let rawValue = line.slice(equals + 1).trim();
    const triple = /^("""|''')/.exec(rawValue);
    if (triple) {
      const parts = [rawValue.slice(3)];
      while (!parts.at(-1).includes(triple[1]) && i + 1 < lines.length) {
        parts.push(lines[++i]);
        offset += lines[i].length + 1;
      }
      rawValue = triple[1] + parts.join('\n').split(triple[1])[0] + triple[1];
    } else if (rawValue.startsWith('[')) {
      const parts = [rawValue];
      while (!parts.at(-1).endsWith(']') && i + 1 < lines.length) {
        parts.push(strip(lines[++i]));
        offset += lines[i].length + 1;
      }
      rawValue = parts.join(' ');
    }
    const val = valueOf(rawValue);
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
