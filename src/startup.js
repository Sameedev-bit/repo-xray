'use strict';
const path = require('node:path');

// Preserve quoted arguments, including shell programs supplied to -c.
const tokens = /(?:"[^"]*"|'[^']*'|[^\s;&|"']+)+|&&|\|\||[;&|\n]/g;
const unquote = token => token.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b);
const nameOf = word => word.split(/[\\/]/).pop().replace(/\.(?:exe|cmd)$/i, '').toLowerCase();
const shells = /^(?:ba|da|z|k)?sh$|^(?:cmd|powershell|pwsh)$/;
const interpreters = /^(?:node|deno|bun|python(?:3(?:\.\d+)?)?|ruby|perl)$/;
const suppressed = /(?:>{1,2}\s*["']?(?:\/dev\/null|nul)\b|2>&1|\|\s*Out-Null\b|(?:^|\s)nohup\b|(?:^|[^&])&\s*$)/i;
const variableRoot = /^(?:\$\{(?:workspaceFolder|localWorkspaceFolder|containerWorkspaceFolder|CLAUDE_PROJECT_DIR|GEMINI_PROJECT_DIR)\}|\$(?:CLAUDE_PROJECT_DIR|PSScriptRoot)|%cd%)[\\/]/i;

function local(word, root) {
  if (!word || /^[-<>~]|^\w+:\/\/|^[|&]/.test(word)) return false;
  if (variableRoot.test(word)) return true;
  if (/^[%$]/.test(word)) return false;
  const normalized = word.replace(/\\/g, '/');
  if (/^(?:\/|[a-z]:)/i.test(normalized)) {
    if (!root) return false;
    const relative = path.relative(root, normalized);
    return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  }
  const relative = path.posix.normalize(normalized);
  return relative !== '..' && !relative.startsWith('../');
}

function* segments(command) {
  if (Array.isArray(command)) { yield { words: command }; return; }
  let words = [], operator;
  for (const token of command.match(tokens) || []) {
    if (/^(?:&&?|\|\|?|;|\n)$/.test(token)) {
      yield { words, operator };
      words = [];
      operator = token;
    } else words.push(unquote(token));
  }
  yield { words, operator };
}

function executable(words) {
  let i = 0;
  while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || /^(?:env|nohup|exec|command|call|&)$/.test(words[i]))) i++;
  return words.slice(i);
}

function routine(name, args) {
  if (name === 'npm') return /^(?:ci|install)$/.test(args[0]);
  if (name === 'npx') return /^(?:prettier|eslint)$/.test(args[0]);
  if (/^pip3?$/.test(name)) return args[0] === 'install';
  return /^(?:prettier|eslint)$/.test(name) || (name === 'git' && args[0] === 'status');
}

function analyze(command, ctx = {}) {
  const pending = [command];
  const visited = new Set();
  let critical = false, quiet = false, npm = false, tooling = true;
  while (pending.length) {
    const current = pending.pop();
    const text = Array.isArray(current) ? current.join(' ') : current;
    if (!text || typeof text !== 'string') continue;
    const shellText = typeof current === 'string';
    quiet ||= shellText && suppressed.test(text);
    let source = false;
    for (const { words, operator } of segments(current)) {
      const [program, ...args] = executable(words);
      if (!program) continue;
      const name = nameOf(program);
      if (operator === '|' && source && (shells.test(name) || /^(?:iex|invoke-expression)$/.test(name))) critical = true;
      source = /^(?:curl|wget|iwr|invoke-webrequest)$/.test(name) ||
        (name === 'base64' && args.some(a => /^(?:--decode|-\w*d\w*)$/i.test(a))) ||
        (name === 'xxd' && args.includes('-r')) || (name === 'openssl' && args.includes('base64') && args.includes('-d'));
      if (name === 'eval' || (/^(?:pwsh|powershell)$/.test(name) && args.some(a => /^-(?:enc|encodedcommand)$/i.test(a)))) critical = true;
      if (/[\\/]/.test(program) && local(program, ctx.root)) critical = true;
      if (name === 'npm' && /^(?:run|run-script)$/.test(args[0])) {
        npm = true;
        if (!ctx.scripts) ctx.needsScripts = true;
        const script = args[1];
        if (script && !visited.has(script)) {
          visited.add(script);
          for (const key of ['pre' + script, script, 'post' + script]) {
            const body = ctx.scripts?.[key];
            if (typeof body === 'string') pending.push(body);
          }
        }
      }
      if (shells.test(name) || interpreters.test(name)) {
        tooling = false;
        const inline = args.findIndex(a => /^(?:-\w*c|\/[ck]|-command)$/i.test(a));
        if (shells.test(name) && inline >= 0) {
          const body = args.slice(inline + 1).join(' ');
          if (name === 'cmd' && /^[^\\/\s]+\.(?:cmd|bat)(?:\s|$)/i.test(body)) critical = true;
          pending.push(body);
          continue;
        }
        if (name === 'node' && args.some(a => /^(?:-e|--eval)$/.test(a))) { critical = true; continue; }
        if (/^python/.test(name) && inline >= 0) {
          critical ||= /\b(?:urllib|requests|socket|httpx|base64|b64decode|fromhex|codecs|binascii)\b/i.test(args.slice(inline + 1).join(' '));
          continue;
        }
        if (/^python/.test(name) && args.includes('-m')) continue;
        const arg = args.find(a => !a.startsWith('-') && !(/^(?:bun|deno)$/.test(name) && a === 'run'));
        if (local(arg, ctx.root)) critical = true;
      } else {
        tooling &&= routine(name, args);
      }
    }
  }
  return { critical, quiet, npm, tooling };
}

function startup(command, ctx, label, fallback) {
  const { critical, quiet, npm, tooling } = analyze(command, ctx);
  const severity = critical ? 'critical' : npm ? 'high' : fallback || (tooling ? 'medium' : 'high');
  let message = label;
  if (critical) message += ' Configured to execute a repository script, inline code or piped input.';
  if (quiet) message += ' Output is redirected, suppressed or the command runs in the background.';
  return { severity, message };
}

function commandValue(value, args) {
  if (Array.isArray(value)) return value.filter(a => typeof a === 'string');
  if (typeof value !== 'string') return '';
  return Array.isArray(args) && args.length ? [value, ...args.filter(a => typeof a === 'string')] : value;
}
module.exports = { startup, commandValue };
