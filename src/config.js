'use strict';
const { finding, fieldFinding } = require('./finding');
const { pipeline } = require('./language');
const { startup, commandValue } = require('./startup');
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

function jsonRule(id, title, category, appliesTo, inspect, { fieldEvidence = false } = {}) {
  return { id, title, appliesTo, check(file, ctx) {
    const problem = message => [(fieldEvidence ? fieldFinding : finding)(file, id, category, 'medium', 0, message)];
    let config;
    const locations = new WeakMap();
    try { config = jsonc(file.text, locations); }
    catch { return problem('Cannot parse this JSON configuration.'); }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return problem('Expected a configuration object.');
    }
    const hits = [];
    function add(owner, key, severity, message) {
      const keyOffset = locations.get(owner)?.get(key) ?? 0;
      if (fieldEvidence) {
        hits.push(fieldFinding(file, id, category, severity, keyOffset, message, key));
        return;
      }
      const entry = /^"(?:\\.|[^"\\])*"\s*:\s*("((?:\\.|[^"\\])*)"|\[|\{)/.exec(file.text.slice(keyOffset, keyOffset + 4096));
      // Point at the configured string, or the owning key for a structured value.
      const offset = entry?.[2] ? keyOffset + entry[0].length - entry[1].length + 1 : keyOffset;
      const length = entry?.[2]?.length || (typeof key === 'string' ? JSON.stringify(key).length : undefined);
      hits.push(finding(file, id, category, severity, offset, message, undefined, length));
    }
    inspect(config, add, file, ctx);
    return hits;
  } };
}

const dangerous = cmd => pipeline.test(cmd) || /\b(?:node\s+(?:-e|--eval)|eval|powershell\s+-(?:enc|encodedcommand))\b/i.test(cmd);
function hooks(config, add, ctx) {
  for (const [event, groups] of entries(config.hooks)) {
    for (const group of Array.isArray(groups) ? groups : [groups]) {
      for (const hook of group?.hooks ? list(group.hooks) : [group]) {
        for (const key of ['command','bash','powershell','windows','linux','osx']) {
          const command = commandValue(hook?.[key], hook?.args);
          if (!command.length) continue;
          const { severity, message } = startup(command, ctx, event + ' hook launches a command.');
          add(hook, key, severity, message);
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
