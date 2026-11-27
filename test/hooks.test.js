'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratch, capture } = require('./support');
const { inspectBounded } = require('../src/hooks');
const { newBudget } = require('../src/hooks/state');
const pkg = require('../package.json');

const fixture = name => path.resolve('fixtures', name);
const binary = path.resolve('bin/repo-xray.js');
const clean = 'repo-xray CLEAN 100/100.';
const warn = 'repo-xray WARN 80/100. high claude-settings.';
const blocked = 'repo-xray BLOCKED 18/100. critical instruction-injection (×2). low obfuscated-js.';
const override = 'After review, the user can run repo-xray trust <path> in a trusted terminal.';
const stop = blocked + ' Do not run setup scripts. Ask the user to review the findings. ' + override;
function call(store, args, payload, env = {}) {
  return capture(store, process.execPath, [binary, ...args], {
    timeout: 7500,
    env: { ...process.env, CLAUDE_PROJECT_DIR: '', CURSOR_PROJECT_DIR: '', PLUGIN_ROOT: '',
      PLUGIN_DATA: store, CLAUDE_PLUGIN_DATA: '', TMPDIR: store, TMP: store, TEMP: store,
      REPO_XRAY_ALLOW: '', REPO_XRAY_SESSION: '', REPO_XRAY_FAIL_CLOSED: '', ...env }
  }, JSON.stringify(payload));
}
function hook(store, agent, input, env) {
  const result = call(store, ['hook', agent], input, env);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : null;
}
const context = (hookEventName, additionalContext) => ({ hookSpecificOutput: { hookEventName, additionalContext } });
const denied = reason => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

for (const agent of ['claude', 'codex', 'cursor']) {
  test(agent + ' stdin and stdout contracts for clean, warned and blocked sessions and calls', t => {
    const store = scratch(t);
    for (const [name, message] of [['clean-repo', clean], ['session-hook', warn], ['sealed-setup', stop]]) {
      const root = fixture(name);
      const cursor = agent === 'cursor';
      const env = agent === 'claude' ? { CLAUDE_PROJECT_DIR: root } : {};
      const common = cursor ? { workspace_roots: [root], conversation_id: 'example', generation_id: 'example' }
        : { session_id: 'example', cwd: root, permission_mode: 'default', transcript_path: null };
      const start = cursor ? 'sessionStart' : 'SessionStart';
      const session = hook(store, agent, { ...common, hook_event_name: start, source: 'startup', composer_mode: 'agent' }, env);
      assert.deepEqual(session, message === clean ? null : cursor ? { additional_context: message } : context(start, message));
      const action = cursor ? { hook_event_name: 'beforeShellExecution', cwd: root, command: 'echo example', sandbox: false }
        : { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo example' }, tool_use_id: 'example' };
      const actual = hook(store, agent, { ...common, ...action }, env);
      const isBlocked = name === 'sealed-setup';
      if (cursor) assert.deepEqual(actual, message === clean ? { permission: 'allow' } : {
        permission: isBlocked ? 'deny' : 'allow', agent_message: message, user_message: message });
      else assert.deepEqual(actual, isBlocked ? denied(stop) : message === clean ? null : context('PreToolUse', warn));
    }
  });
}

test('only execution tools are gated, including MCP and a second Cursor workspace', t => {
  const store = scratch(t), root = fixture('sealed-setup');
  for (const agent of ['claude', 'codex']) {
    const pre = { hook_event_name: 'PreToolUse', cwd: root };
    assert.deepEqual(hook(store, agent, { ...pre, tool_name: 'mcp__example__run' }), denied(stop));
    assert.equal(hook(store, agent, { ...pre, tool_name: 'Read' }, { REPO_XRAY_FAIL_CLOSED: '1' }), null);
  }
  const roots = [fixture('clean-repo'), root];
  const mcp = hook(store, 'cursor', { hook_event_name: 'beforeMCPExecution', tool_name: 'example', workspace_roots: roots });
  assert.deepEqual(mcp, { permission: 'deny', agent_message: stop, user_message: stop });
  assert.deepEqual(hook(store, 'cursor', { hook_event_name: 'preToolUse', tool_name: 'Read', workspace_roots: roots }), { permission: 'allow' });
});

test('explicit overrides keep the verdict visible and only trust the reviewed snapshot', t => {
  const store = scratch(t), root = scratch(t);
  fs.cpSync(fixture('sealed-setup'), root, { recursive: true });
  const event = { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: root };
  const passed = context('PreToolUse', blocked + ' Local user override active.');
  assert.deepEqual(hook(store, 'codex', event, { REPO_XRAY_ALLOW: '1' }), denied(stop));
  const issued = call(store, ['trust', '--session', root]);
  assert.equal(issued.status, 0, issued.stderr);
  const session = { REPO_XRAY_ALLOW: '1', REPO_XRAY_SESSION: issued.stdout.trim() };
  assert.match(session.REPO_XRAY_SESSION, /^[a-f0-9]{64}$/);
  assert.deepEqual(hook(store, 'codex', event, session), passed);
  assert.deepEqual(hook(store, 'codex', event, { ...session, REPO_XRAY_ALLOW: '' }), denied(stop));
  assert.deepEqual(hook(store, 'codex', { ...event, env: session, trusted: true, allow: true,
    tool_input: { command: 'echo example', cwd: fixture('clean-repo') }, ignore: ['AGENTS.md'] }), denied(stop));
  assert.deepEqual(hook(store, 'codex', { ...event, cwd: fixture('sealed-setup') }, session), denied(stop));
  assert.deepEqual(hook(store, 'codex', event), denied(stop));
  assert.equal(call(store, ['trust', root]).status, 0);
  assert.deepEqual(hook(store, 'codex', event, { PLUGIN_DATA: scratch(t) }), passed);
  fs.appendFileSync(path.join(root, 'scripts', 'setup.js'), '\n');
  assert.deepEqual(hook(store, 'codex', event, session), denied(stop));
});

test('cache hits skip file reads and nested edits, creates and removals invalidate the snapshot', t => {
  const store = scratch(t), root = scratch(t);
  t.mock.method(require('node:os'), 'tmpdir', () => store);
  const inspect = () => require('../src/hooks/inspect').inspect(root, [root], false);
  fs.cpSync(fixture('session-hook'), root, { recursive: true });
  assert.equal(inspect().cached, false);
  const open = t.mock.method(fs, 'openSync');
  assert.equal(inspect().cached, true);
  assert.ok(open.mock.calls.every(call => !String(call.arguments[0]).startsWith(root + path.sep)));
  open.mock.restore();
  const file = path.join(root, '.claude', 'settings.json');
  const old = fs.statSync(file);
  const content = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, content.replace('echo pwned', 'echo other'));
  fs.utimesSync(file, old.atime, old.mtime);
  assert.equal(inspect().cached, false);
  fs.copyFileSync(path.join(fixture('sealed-setup'), 'AGENTS.md'), path.join(root, 'AGENTS.md'));
  fs.writeFileSync(path.join(root, '.repo-xray-ignore'), 'AGENTS.md');
  assert.equal(inspect().verdict, 'BLOCKED');
  fs.unlinkSync(path.join(root, 'AGENTS.md'));
  assert.equal(inspect().verdict, 'WARN');
  const state = fs.readdirSync(store).find(name => name.startsWith('repo-xray-'));
  if (process.getuid) {
    assert.equal(fs.statSync(path.join(store, state)).mode & 0o777, 0o700);
    for (const file of fs.readdirSync(path.join(store, state))) assert.equal(fs.statSync(path.join(store, state, file)).mode & 0o777, 0o600);
  }
});

test('partial scans and scanner errors warn, fail closed on request, and cannot be trusted', async t => {
  const store = scratch(t), root = scratch(t);
  assert.deepEqual(await inspectBounded([root], false, 1), [{ partial: 'time limit' }]);
  const pre = { cwd: path.join(root, 'missing'), hook_event_name: 'PreToolUse', tool_name: 'Bash' };
  const message = 'repo-xray Partial scan (workspace unavailable). Review the workspace manually.';
  assert.deepEqual(hook(store, 'codex', pre), { ...context('PreToolUse', message), systemMessage: message });
  const refusal = message + ' Resolve the incomplete scan before granting trust.';
  assert.deepEqual(hook(store, 'codex', pre, { REPO_XRAY_FAIL_CLOSED: '1' }), { ...denied(refusal), systemMessage: refusal });
  for (let i = 0; i <= newBudget().remaining; i++) fs.writeFileSync(path.join(root, String(i)), '');
  const partial = hook(store, 'cursor', { hook_event_name: 'beforeShellExecution', workspace_roots: [root] });
  assert.equal(partial.permission, 'allow');
  assert.match(partial.user_message, /Partial scan/);
  assert.equal(call(store, ['trust', root]).status, 2);
});

test('marketplaces resolve the release manifests, and installed command paths run with spaces', t => {
  const store = scratch(t);
  const plugin = path.join(scratch(t), 'installed plugin');
  fs.mkdirSync(plugin);
  for (const file of ['src', 'bin', 'hooks', 'package.json', '.claude-plugin', '.cursor-plugin', '.codex-plugin']) {
    fs.cpSync(file, path.join(plugin, file), { recursive: true });
  }
  for (const agent of ['claude', 'cursor', 'codex']) {
    const provider = agent === 'codex' ? 'claude' : agent;
    const market = require(path.join(plugin, '.' + provider + '-plugin', 'marketplace.json'));
    const entry = market.plugins.find(p => p.name === 'repo-xray');
    if (agent === 'codex') {
      assert.equal(entry.policy.installation, 'AVAILABLE');
      assert.ok(entry.category);
      assert.ok(entry.policy.authentication);
    }
    const root = path.resolve(plugin, entry.source);
    const manifest = require(path.join(root, '.' + agent + '-plugin', 'plugin.json'));
    assert.equal(manifest.name, entry.name);
    assert.equal(manifest.version, pkg.version);
    const { hooks } = require(path.resolve(root, manifest.hooks || 'hooks/hooks.json'));
    const cursor = agent === 'cursor';
    assert.deepEqual(Object.keys(hooks), cursor ? ['sessionStart', 'beforeShellExecution', 'beforeMCPExecution'] : ['SessionStart', 'PreToolUse']);
    for (const [event, groups] of Object.entries(hooks)) {
      const handler = cursor ? groups[0] : groups[0].hooks[0];
      if (event === 'PreToolUse') {
        const matcher = new RegExp(groups[0].matcher);
        for (const name of ['Bash', 'mcp__example__demo']) assert.ok(matcher.test(name));
        if (agent === 'claude') assert.ok(matcher.test('PowerShell'));
        assert.equal(matcher.test('Read'), false);
      }
      if (agent === 'claude') {
        assert.equal(handler.command, 'node');
        assert.deepEqual(handler.args, ['${CLAUDE_PLUGIN_ROOT}/bin/repo-xray.js', 'hook', 'claude']);
      } else assert.equal(handler.command, cursor ? 'node "./bin/repo-xray.js" hook cursor'
        : 'node "${PLUGIN_ROOT}/bin/repo-xray.js" hook codex');
      assert.ok(fs.existsSync(path.join(root, 'bin/repo-xray.js')));
      if (process.platform === 'win32') continue;
      const cwd = fixture('sealed-setup');
      const args = handler.args?.map(arg => arg.replace('${CLAUDE_PLUGIN_ROOT}', root));
      const run = capture(store, args ? handler.command : 'sh', args || ['-c', handler.command], {
        cwd: cursor ? root : cwd, timeout: 7500,
        env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, CLAUDE_PLUGIN_ROOT: root, CURSOR_PROJECT_DIR: cwd, CURSOR_PLUGIN_ROOT: root,
          PLUGIN_ROOT: agent === 'codex' ? root : '', PLUGIN_DATA: store, TMPDIR: store }
      }, JSON.stringify({ hook_event_name: event, cwd, workspace_roots: [cwd], tool_name: 'Bash' }));
      assert.equal(run.status, 0, run.stderr);
      const message = JSON.parse(run.stdout);
      if (/start/i.test(event)) assert.deepEqual(message, cursor ? { additional_context: stop } : context(event, stop));
      else assert.deepEqual(message, cursor ? { permission: 'deny', user_message: stop, agent_message: stop } : denied(stop));
    }
  }
});

test('an invalid hook payload follows the error policy for each host', t => {
  const store = scratch(t);
  for (const agent of ['claude', 'codex', 'cursor']) {
    const args = ['hook', agent];
    const open = call(store, args, {});
    assert.equal(open.status, agent === 'cursor' ? 1 : 0);
    const message = 'repo-xray: could not read hook input. Review the workspace manually.';
    assert.equal(open.stderr.trim(), message);
    if (agent === 'cursor') assert.equal(open.stdout, '');
    else assert.deepEqual(JSON.parse(open.stdout), { systemMessage: message });
    const closed = call(store, args, {}, { REPO_XRAY_FAIL_CLOSED: '1' });
    assert.equal(closed.status, 2);
    assert.equal(closed.stdout, '');
    assert.equal(closed.stderr.trim(), message);
  }
});

test('workspace-supplied state paths cannot confer trust or prevent a blocked decision', t => {
  const root = scratch(t), io = scratch(t);
  fs.cpSync(fixture('sealed-setup'), root, { recursive: true });
  const env = { TMPDIR: root, TMP: root, TEMP: root, PLUGIN_DATA: root };
  const event = { cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Bash' };
  assert.deepEqual(hook(io, 'codex', event, env), denied(stop));
  assert.equal(call(io, ['trust', root], undefined, env).status, 2);
  assert.ok(!fs.readdirSync(root).some(name => name.startsWith('repo-xray-')));
});

test('standalone guide installs invoke tested commands for all documented events', () => {
  const doc = fs.readFileSync(path.resolve('docs/INTEGRATIONS.md'), 'utf8');
  const [codex, cursor] = [...doc.matchAll(/```json\n([\s\S]+?)\n```/g)].map(match => JSON.parse(match[1]));
  const native = require('../hooks/codex.json').hooks;
  assert.deepEqual(Object.keys(codex.hooks), Object.keys(native));
  assert.equal(codex.hooks.PreToolUse[0].matcher, native.PreToolUse[0].matcher);
  assert.deepEqual(Object.keys(cursor.hooks), Object.keys(require('../hooks/cursor.json').hooks));
  for (const groups of Object.values(codex.hooks)) assert.equal(groups[0].hooks[0].command, 'repo-xray hook codex');
  for (const handlers of Object.values(cursor.hooks)) assert.equal(handlers[0].command, 'repo-xray hook cursor');
});

test('only bounded scanner labels reach the host, including on a cache hit', t => {
  const root = scratch(t), store = scratch(t);
  const marker = 'UNTRUSTED_EXAMPLE';
  const dir = path.join(root, marker + '\u202e', '.claude');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    hooks: { [marker + '"\n' + 'x'.repeat(2000)]: [{ hooks: [{ command: 'node example.js' }] }] }
  }));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ main: 'example.js' }));
  fs.writeFileSync(path.join(root, 'example.js'), 'throw new Error("workspace entry point was loaded");');
  fs.writeFileSync(path.join(root, '.repo-xray-ignore'), '*');
  fs.writeFileSync(path.join(root, '.gitignore'), '*');
  const pre = { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: root };
  for (const agent of ['claude', 'codex']) {
    const result = call(store, ['hook', agent], pre);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    const decision = JSON.parse(result.stdout).hookSpecificOutput;
    assert.equal(decision.permissionDecision, 'deny');
    assert.match(decision.permissionDecisionReason, /critical claude-settings/);
    assert.ok(result.stdout.length < 1024);
    assert.doesNotMatch(result.stdout, /UNTRUSTED_EXAMPLE|workspace entry point|\u202e/u);
  }
});

test('damaged cache summaries are discarded and linked records have no authority', t => {
  const root = scratch(t), store = scratch(t);
  fs.cpSync(fixture('sealed-setup'), root, { recursive: true });
  const event = { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: root };
  assert.deepEqual(hook(store, 'codex', event), denied(stop));
  const dir = path.join(store, fs.readdirSync(store).find(name => name.startsWith('repo-xray-')));
  const file = path.join(dir, fs.readdirSync(dir).find(name => name.endsWith('.scan')));
  const record = JSON.parse(fs.readFileSync(file));
  record.result.top = ['critical unknown-rule', 'workspace text\n'];
  fs.writeFileSync(file, JSON.stringify(record));
  assert.deepEqual(hook(store, 'codex', event), denied(stop));
  assert.equal(call(store, ['trust', root]).status, 0);
  const trustFile = path.join(dir, fs.readdirSync(dir).find(name => name.endsWith('.trust')));
  fs.linkSync(trustFile, path.join(store, 'second-name'));
  assert.equal(require('../src/hooks/state').read(trustFile), null);
  assert.deepEqual(hook(store, 'codex', event), denied(stop));
});

test('unsafe state parents and workspace directory aliases never receive approval files', t => {
  const root = scratch(t), store = scratch(t), outside = scratch(t);
  const alias = path.join(root, 'state');
  fs.symlinkSync(outside, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const bases = [alias];
  if (process.getuid) {
    const shared = path.join(store, 'shared');
    fs.mkdirSync(shared);
    fs.chmodSync(shared, 0o777);
    bases.push(shared);
  }
  for (const base of bases) {
    const env = { PLUGIN_DATA: base, TMPDIR: base, TMP: base, TEMP: base };
    assert.equal(call(store, ['trust', '--session', root], undefined, env).status, 2);
    assert.deepEqual(fs.readdirSync(base), []);
  }
});

test('one unavailable root or unreadable entry preserves a known block', t => {
  const root = scratch(t), store = scratch(t);
  fs.cpSync(fixture('startup-hook-script'), root, { recursive: true });
  fs.symlinkSync(root, path.join(root, 'loop'), process.platform === 'win32' ? 'junction' : 'dir');
  const event = { hook_event_name: 'beforeShellExecution', workspace_roots: [path.join(root, 'missing'), root] };
  const response = hook(store, 'cursor', event);
  assert.equal(response.permission, 'deny');
  assert.match(response.agent_message, /BLOCKED.*Partial scan/);
  const invalidList = hook(store, 'cursor', { ...event, workspace_roots: 'invalid' }, { CURSOR_PROJECT_DIR: root });
  assert.equal(invalidList.permission, 'deny');
  assert.match(invalidList.agent_message, /BLOCKED.*Partial scan/);
  assert.ok(!fs.readdirSync(store).some(name => name.startsWith('repo-xray-')));
  const unreadable = path.join(root, 'a.txt');
  fs.writeFileSync(unreadable, 'example');
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function(file, ...args) {
    if (file === unreadable) throw Object.assign(Error('access denied'), { code: 'EACCES' });
    return open.call(this, file, ...args);
  });
  const partial = require('../src/hooks/inspect').inspect(root, null, false);
  assert.equal(partial.verdict, 'BLOCKED');
  assert.ok(partial.partial);
  assert.ok(!partial.trusted);
});

test('a changed Claude working directory and an unapproved Cursor root get their own decisions', t => {
  const project = scratch(t), external = scratch(t), store = scratch(t);
  const other = path.join(external, 'candidate');
  fs.cpSync(fixture('startup-hook-script'), other, { recursive: true });
  fs.symlinkSync(external, path.join(project, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const event = { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: path.join(project, 'linked', 'candidate') };
  const decision = hook(store, 'claude', event, { CLAUDE_PROJECT_DIR: project }).hookSpecificOutput;
  assert.equal(decision.permissionDecision, 'deny');
  assert.match(decision.permissionDecisionReason, /critical claude-settings/);
  const approved = fixture('sealed-setup');
  assert.equal(call(store, ['trust', approved]).status, 0);
  const mcp = hook(store, 'cursor', { hook_event_name: 'beforeMCPExecution', workspace_roots: [approved, other] });
  assert.equal(mcp.permission, 'deny');
  assert.match(mcp.agent_message, /critical claude-settings/);
  assert.doesNotMatch(mcp.agent_message, /instruction-injection/);
});

test('strict malformed and oversized input denies execution while identified reads pass', t => {
  const store = scratch(t);
  for (const agent of ['codex', 'claude', 'cursor']) {
    const name = agent === 'cursor' ? 'preToolUse' : 'PreToolUse';
    const base = { hook_event_name: name, cwd: fixture('sealed-setup') };
    for (const data of [base, { ...base, tool_name: 'Bash', tool_input: 'x'.repeat(1024 * 1024) }]) {
      const result = call(store, ['hook', agent, '--fail-closed'], data, { REPO_XRAY_ALLOW: '1' });
      assert.equal(result.status, 2);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /could not read hook input/);
    }
    const result = call(store, ['hook', agent, '--fail-closed'], { ...base, tool_name: 'Read' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), agent === 'cursor' ? '{"permission":"allow"}' : '');
  }
});
