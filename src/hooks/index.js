'use strict';
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const override = 'After review, the user can run repo-xray trust <path> in a trusted terminal.';
const timeoutMs = 2500;
const shells = /^(?:Bash|PowerShell|Shell|exec_command|shell_command|shell)$/;
function isExecution(agent, event, tool) {
  if (agent === 'cursor' && (event === 'beforeShellExecution' || event === 'beforeMCPExecution')) return true;
  if (event !== (agent === 'cursor' ? 'preToolUse' : 'PreToolUse')) return false;
  if (typeof tool !== 'string' || !tool.trim()) throw Error('Missing hook tool name');
  return shells.test(tool) || (agent === 'cursor' ? tool.startsWith('MCP:') : tool.startsWith('mcp__'));
}

function targets(agent, input) {
  const cwd = input.cwd || process.cwd();
  if (agent === 'cursor') {
    const roots = input.workspace_roots ?? [];
    const candidates = Array.isArray(roots) ? [...roots] : [null];
    if (process.env.CURSOR_PROJECT_DIR) candidates.unshift(process.env.CURSOR_PROJECT_DIR);
    return [...new Set(candidates)];
  }
  if (agent === 'claude' && process.env.CLAUDE_PROJECT_DIR) {
    // The working directory may have changed via a worktree or a directory link.
    return input.cwd ? [process.env.CLAUDE_PROJECT_DIR, cwd] : [process.env.CLAUDE_PROJECT_DIR];
  }
  return [cwd];
}

function inspectBounded(targets, trust = false, limit = timeoutMs) {
  return new Promise(resolve => {
    const results = [];
    // A worker thread lets the hook deadline interrupt even a synchronous rule.
    const env = {};
    for (const name of ['TMPDIR', 'TMP', 'TEMP', 'SystemRoot', 'windir', 'PLUGIN_DATA', 'CLAUDE_PLUGIN_DATA',
      'REPO_XRAY_ALLOW', 'REPO_XRAY_SESSION']) {
      if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { targets, trust }, execArgv: [], env, resourceLimits: { maxOldGenerationSizeMb: 96 }
    });
    let finished = false;
    function finish(partial) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (partial || !results.length) results.push({ partial: partial || 'no scan result' });
      resolve(results);
    }
    const timer = setTimeout(() => {
      worker.terminate().catch(() => {});
      worker.unref();
      finish('time limit');
    }, limit);
    worker.on('message', result => results.push(result));
    worker.once('error', () => finish('scan or storage error'));
    worker.once('exit', code => finish(code ? 'scan interrupted' : null));
  });
}

function output(agent, event, message, deny = false, warning = false) {
  const session = event === 'sessionStart' || event === 'SessionStart';
  if (agent === 'cursor') {
    if (session) return message ? { additional_context: message } : null;
    if (!['beforeShellExecution', 'beforeMCPExecution', 'preToolUse', 'beforeReadFile', 'beforeTabFileRead'].includes(event)) return null;
    return { permission: deny ? 'deny' : 'allow',
      ...(message && { user_message: message, agent_message: message }) };
  }
  if (!message) return null;
  const details = deny ? { permissionDecision: 'deny', permissionDecisionReason: message } : { additionalContext: message };
  return { ...(warning && { systemMessage: message }), hookSpecificOutput: { hookEventName: event, ...details } };
}

async function handle(agent, input, failClosed) {
  const event = input.hook_event_name;
  const session = event === (agent === 'cursor' ? 'sessionStart' : 'SessionStart');
  if (!session && !isExecution(agent, event, input.tool_name)) return output(agent, event, '');
  let results;
  try {
    const roots = targets(agent, input);
    results = await inspectBounded(roots.length ? roots : [input.cwd || process.cwd()]);
  } catch { results = [{ partial: 'invalid workspace or scanner unavailable' }]; }

  const blocking = results.filter(r => r.verdict === 'BLOCKED' && !r.trusted);
  const partial = results.find(r => r.partial);
  const deny = !session && (blocking.length > 0 || (!!partial && failClosed));
  const rank = { BLOCKED: 2, WARN: 1, CLEAN: 0 };
  const candidates = blocking.length ? blocking : results.filter(r => r.verdict);
  const worst = candidates.sort((a, b) =>
    rank[b.verdict] - rank[a.verdict] || a.score - b.score)[0];
  if (!partial && worst?.verdict === 'CLEAN') return output(agent, event, '');
  const parts = ['repo-xray'];
  if (worst) parts.push(worst.verdict, worst.score + '/100.', ...worst.top.map(hit => hit + '.'));
  if (partial) parts.push('Partial scan (' + partial.partial + '). Review the workspace manually.');
  if (worst?.verdict === 'BLOCKED') {
    if (worst.trusted) parts.push('Local user override active.');
    else parts.push('Do not run setup scripts. Ask the user to review the findings.');
  }
  if (partial && (deny || blocking.length)) parts.push('Resolve the incomplete scan before granting trust.');
  if (blocking.length) parts.push(override);
  return output(agent, event, parts.join(' '), deny, !!partial);
}

async function payload() {
  const chunks = [];
  let size = 0;
  const timer = setTimeout(() => process.stdin.destroy(Error('Hook input timed out')), 1000);
  try {
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 1024 * 1024) throw Error('Hook input too large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { clearTimeout(timer); }
}

async function main([command, arg, ...extra]) {
  if (command === 'trust') {
    const session = arg === '--session';
    const target = session ? extra[0] : arg;
    if (!target || extra.length !== Number(session)) throw Error('Usage: repo-xray trust [--session] <path>');
    const results = await inspectBounded([target], true);
    if (results.length !== 1 || !results[0].fingerprint) throw Error('Trust requires a complete, stable scan.');
    const { root, fingerprint, verdict, score } = results[0];
    const key = require('./state').grant(root, fingerprint, session);
    console.log(session ? key : 'Trusted this workspace fingerprint (' + verdict + ', ' + score + '/100).');
    return 0;
  }
  const agent = arg;
  if (!['claude', 'codex', 'cursor'].includes(agent) ||
      (extra.length && (extra.length !== 1 || extra[0] !== '--fail-closed'))) {
    throw Error('Usage: repo-xray hook claude|codex|cursor [--fail-closed]');
  }
  const failClosed = extra.length > 0 || process.env.REPO_XRAY_FAIL_CLOSED === '1';
  let event, response;
  try {
    const input = await payload();
    event = input?.hook_event_name;
    if (typeof event !== 'string' || !event.trim()) throw Error('Missing hook event');
    response = await handle(agent, input, failClosed);
  } catch {
    const message = 'repo-xray: could not read hook input. Review the workspace manually.';
    console.error(message);
    if (failClosed) return 2;
    // An unreadable Cursor payload has no event to select an output schema.
    // Exit 1 is a non-blocking hook failure under the host's default policy.
    if (agent === 'cursor' && (typeof event !== 'string' || !event.trim())) return 1;
    response = agent === 'cursor' ? output(agent, event, message) : { systemMessage: message };
  }
  if (response) console.log(JSON.stringify(response));
  return 0;
}

module.exports = { main, inspectBounded };
