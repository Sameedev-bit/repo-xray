'use strict';
const { finding } = require('./finding');
const { pipeline } = require('./language');
const entries = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
const list = value => Array.isArray(value) ? value : [];
const atPath = suffix => p => p === suffix || p.endsWith('/' + suffix);

// Index keys on their parsed owners, so a repeated command in a different task
// has its own source location. The stack follows already validated JSON.
function indexLocations(clean, root, locations) {
  const stack = [];
  for (const token of clean.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g)) {
    const first = token[0][0];
    const frame = stack.at(-1);
    if (first === '}' || first === ']') { stack.pop(); continue; }
    if (first === ':') continue;
    if (first === ',') {
      frame.key = frame.array ? frame.key + 1 : undefined;
      continue;
    }
    if (frame && frame.key === undefined) {
      frame.key = JSON.parse(token[0]);
      frame.positions?.set(frame.key, token.index);
      continue;
    }
    if (frame?.array) frame.positions?.set(frame.key, token.index);
    if (first !== '{' && first !== '[') continue;
    const array = first === '[';
    const value = !frame ? root : frame.value && Object.hasOwn(frame.value, frame.key) ? frame.value[frame.key] : undefined;
    // An earlier, overwritten duplicate key can have a different value type.
    let positions;
    if (value && typeof value === 'object' && Array.isArray(value) === array) {
      positions = new Map();
      locations.set(value, positions);
    }
    stack.push({ value, positions, array, key: array ? 0 : undefined });
  }
}

function jsonc(text, locations) {
  const pattern = /"(?:\\[\s\S]|[^"\\])*"|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*/g;
  const mask = token => token.replace(/[^\r\n]/g, ' ');
  const clean = text.replace(/^\ufeff/, ' ').replace(pattern, token => {
    if (token[0] === '"') return token;
    if (token.startsWith('/*') && !token.endsWith('*/')) throw SyntaxError('Unclosed JSON comment');
    return mask(token);
  }).replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[}\]])/g, token => token === ',' ? ' ' : token);
  const config = JSON.parse(clean);
  if (locations) indexLocations(clean, config, locations);
  return config;
}

function jsonRule(id, title, category, appliesTo, inspect) {
  return { id, title, appliesTo, check(file) {
    let config;
    const locations = new WeakMap();
    try { config = jsonc(file.text, locations); }
    catch { return [finding(file, id, category, 'medium', 0, 'Cannot parse this JSON configuration.')]; }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return [finding(file, id, category, 'medium', 0, 'Expected a configuration object.')];
    }
    const hits = [];
    function add(owner, key, severity, message) {
      hits.push(finding(file, id, category, severity, locations.get(owner)?.get(key) ?? 0, message));
    }
    inspect(config, add, file);
    return hits;
  } };
}

const dangerous = cmd => pipeline.test(cmd) || /\b(?:node\s+(?:-e|--eval)|eval|powershell\s+-(?:enc|encodedcommand))\b/i.test(cmd);
function hooks(config, add) {
  for (const [event, groups] of entries(config.hooks)) {
    for (const group of list(groups)) {
      for (const hook of group?.hooks ? list(group.hooks) : [group]) {
        if (typeof hook?.command === 'string') {
          add(hook, 'command', dangerous(hook.command) ? 'critical' : 'high', event + ' hook launches a command.');
        }
      }
    }
  }
}
function mcp(config, add) {
  for (const registry of [config.mcpServers, config.servers]) {
    for (const [name, server] of entries(registry)) {
      if (typeof server?.command === 'string') {
        const program = server.command.split(/[\\/]/).pop().replace(/\.(?:exe|cmd)$/i, '').toLowerCase();
        const args = list(server.args).filter(a => typeof a === 'string');
        const fetch = program === 'npx' && args.some(a => a === '-y' || a === '--yes');
        const local = /^(?:node|bun|python3?)$/.test(program) && args.some(a =>
          !/^(?:-|[\\/]|[a-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(a) && /\.(?:[mc]?js|ts|py)$/i.test(a));
        const interpreter = /^(?:bash|dash|ash|ksh|zsh|sh|cmd|powershell|pwsh|node|bun)$/.test(program);
        const severe = interpreter && dangerous([program, ...args].join(' '));
        add(registry, name, severe ? 'critical' : fetch || local ? 'high' : 'medium',
          fetch ? 'MCP command invokes npx with automatic confirmation.' : local ? 'MCP command references a relative script.' : 'MCP definition launches a process.');
      }
      if (entries(server?.env).some(([key, value]) => /secret|token|password|api[_-]?key|credential/i.test(key + ' ' + String(typeof value === 'string' ? value : '')))) {
        add(server, 'env', 'high', 'MCP server environment references sensitive data.');
      }
    }
  }
}
module.exports = { entries, list, atPath, jsonc, jsonRule, dangerous, hooks, mcp };
