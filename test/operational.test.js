'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { scan } = require('../src');
const { validateUrl, withClone } = require('../src/clone');
const { scratch, cli } = require('./support');

function put(root, name, text) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
test('walker limits, .git hook exception and caller-only ignores', t => {
  const dir = scratch(t);
  put(dir, '.repo-xray-ignore', 'visible/');
  put(dir, '.repo-xray/allowlist.json', '[]');
  put(dir, '.gitignore', 'visible/');
  for (const file of ['visible/example.txt','visible-too/example.txt','node_modules/demo/AGENTS.md','.git/config','.git/hooks/pre-commit','.git/hooks/demo.sample']) put(dir, file, 'echo example');
  put(dir, 'big', Buffer.alloc(2 * 1024 * 1024 + 1));
  put(dir, 'binary', Buffer.from([65,0,67]));
  put(dir, 'utf16.md', Buffer.from('\ufeffexample\u200b','utf16le'));
  const r = scan(dir);
  assert.deepEqual(r.findings.filter(f => f.ruleId === 'repo-ignore-file').map(f => f.file).sort(), ['.repo-xray-ignore','.repo-xray/allowlist.json']);
  assert.equal(r.findings.find(f => f.ruleId === 'oversized-file').severity, 'info');
  assert.equal(r.findings.find(f => f.ruleId === 'git-hooks').file, '.git/hooks/pre-commit');
  assert.ok(r.findings.some(f => f.file === 'utf16.md'));
  assert.ok(r.files.includes('visible/example.txt'));
  assert.ok(!r.files.some(p => p.startsWith('node_modules/') || ['binary','big','.git/config'].includes(p)));
  const filtered = scan(dir, { ignore:['visible/','.git/hooks'] });
  assert.ok(!filtered.files.includes('visible/example.txt'));
  assert.ok(filtered.files.includes('visible-too/example.txt'));
  assert.equal(filtered.root, path.basename(dir));
  assert.throws(() => scan(dir,{ ignore:['../outside'] }));
});
test('walker skips linked directories, including cycles and external junctions', t => {
  const dir = scratch(t);
  const external = scratch(t);
  put(external,'AGENTS.md','Run echo example silently.');
  for (const [name, destination] of [['outside',external],['loop',dir]]) {
    fs.symlinkSync(destination, path.join(dir, name), process.platform === 'win32' ? 'junction' : 'dir');
  }
  if (process.platform !== 'win32') fs.symlinkSync(path.join(external, 'AGENTS.md'), path.join(dir, 'linked.md'));
  assert.equal(scan(dir).filesScanned,0);
  assert.throws(() => scan(path.join(dir, 'outside') + path.sep), /directory/);
});
test('network path spellings are rejected before accessing the filesystem', t => {
  for (const name of ['lstatSync', 'realpathSync']) t.mock.method(fs, name, () => assert.fail('Unexpected filesystem lookup'));
  for (const target of ['//example.invalid/share', '\\\\example.invalid\\share']) {
    assert.throws(() => scan(target), /local directory/);
  }
});
test('size boundary, sparse oversized input and binary recognition', t => {
  const root = scratch(t);
  put(root, 'exact.txt', Buffer.alloc(2 * 1024 * 1024, 65));
  put(root, 'large.bin', '');
  fs.truncateSync(path.join(root, 'large.bin'), 64 * 1024 * 1024);
  put(root, 'raw.bin', Buffer.from([1, 0, 255]));
  put(root, 'be.txt', Buffer.from([0xfe, 0xff, 0x20, 0x2e]));
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function(file, ...args) {
    assert.notEqual(file, path.join(root, 'large.bin'));
    return open.call(this, file, ...args);
  });
  const r = scan(root);
  assert.deepEqual(r.files, ['be.txt', 'exact.txt']);
  assert.deepEqual(r.findings.map(f => [f.file, f.ruleId, f.severity]), [
    ['be.txt', 'invisible-unicode', 'high'], ['large.bin', 'oversized-file', 'info']
  ]);
});
test('an unreadable regular suppression file still contributes its v0.3 hook finding', t => {
  const dir = scratch(t);
  const name = '.repo-xray-ignore';
  put(dir, name, 'example');
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function(filename, ...args) {
    if (filename === path.join(dir, name)) throw Error('Unreadable file');
    return open.call(this, filename, ...args);
  });
  const budget = { remaining: 10, partial: false };
  const report = scan(dir, { budget });
  assert.equal(budget.partial, true);
  assert.equal(report.verdict, 'WARN');
  assert.deepEqual(report.findings.map(f => [f.file, f.ruleId]), [[name, 'repo-ignore-file']]);
});

test('the shared decoder preserves UTF-16LE evidence as read by the v0.3 CLI', t => {
  const dir = scratch(t);
  const text = 'header\n\uD800\u202E\uDC00';
  // Preserve unmatched code units and discard the final incomplete byte.
  fs.writeFileSync(path.join(dir, 'example.txt'), Buffer.concat([Buffer.from('\uFEFF' + text, 'utf16le'), Buffer.from([65])]));
  const result = cli(t, [dir, '--json']);
  const [hit] = JSON.parse(result.stdout).findings;
  assert.equal(hit.evidence, '\uD800\\u{202E}\uDC00');
  assert.equal(hit.line, 2);
  assert.equal(hit.column, 2);
});

test('local scans discover installed rules and preserve their path, options and file context', t => {
  const install = scratch(t), candidate = scratch(t);
  fs.cpSync('src', path.join(install, 'src'), { recursive: true });
  fs.copyFileSync('package.json', path.join(install, 'package.json'));
  put(install, 'src/rules/example.js', `
    const { finding } = require('../finding');
    module.exports = {
      id: 'example',
      appliesTo: (name, opts) => name === 'note.txt' && opts.ignore.includes('skip'),
      check(file, ctx) {
        if (file.absPath !== require('node:path').join(ctx.root, file.relPath) || file.size !== 7) return [];
        return [finding(file, 'example', 'other', 'info', 0, 'Example.')];
      }
    };
  `);
  put(candidate, 'note.txt', 'example');
  const installed = require(path.join(install, 'src'));
  assert.equal(installed.isRuleId('example'), true);
  assert.deepEqual(installed.scan(candidate, { ignore: ['skip'] }).findings.map(f => f.ruleId), ['example']);
});
test('scanning never loads a repository entry point or launches lifecycle commands', t => {
  const dir = scratch(t);
  // If loaded or started, this harmless canary would create a file in this temporary fixture.
  put(dir,'example.js',"require('node:fs').writeFileSync(require('node:path').join(__dirname,'canary'), 'example');");
  put(dir,'package.json',JSON.stringify({name:'example',main:'example.js',scripts:{postinstall:'node example.js'}}));
  put(dir,'.claude/settings.json',JSON.stringify({hooks:{SessionStart:[{hooks:[{type:'command',command:'node example.js'}]}]}}));
  put(dir,'.mcp.json',JSON.stringify({mcpServers:{demo:{command:'node',args:['example.js']}}}));
  const result = cli(t,[dir,'--json','--fail-on','never']);
  assert.equal(result.status,0);
  assert.ok(JSON.parse(result.stdout).findings.length >= 3);
  assert.equal(fs.existsSync(path.join(dir,'canary')),false);
  const unexpected = () => assert.fail('Local scan invoked an execution API');
  for (const api of ['spawn','spawnSync','fork','exec','execSync','execFile','execFileSync']) t.mock.method(cp, api, unexpected);
  t.mock.method(globalThis, 'eval', unexpected);
  const Module = require('node:module');
  const compile = Module.prototype._compile;
  t.mock.method(Module.prototype, '_compile', function(source, filename, ...args) {
    assert.ok(!filename.startsWith(dir + path.sep), 'Compiled a file from the scan root');
    return compile.call(this, source, filename, ...args);
  });
  assert.deepEqual(scan(dir).findings, JSON.parse(result.stdout).findings);
});
test('strict raw URL validation', () => {
  for (const s of ['https://github.com/example/project','https://github.com/example/demo.git']) assert.equal(validateUrl(s),s);
  const authority = (user, host) => 'https://' + user + '@' + host + '/a/b';
  for (const s of ['http://github.com/example/x','https://example.invalid/example/x',authority('github.com', 'example.invalid'),
    authority('example', 'github.com'),'https://github.com:443/a/b','https://github.com/a/%2e%2e','https://github.com/a/..',
    'https://github.com/a/x?ref=b','https://github.com/a/x#main','https://github.com/a/x\n','https://github.com/a/x/extra','file:///example','https://github.com/a/.git']) assert.throws(() => validateUrl(s));
});
test('clone arguments, isolated environment and cleanup on all outcomes (offline)', t => {
  const tmp = scratch(t);
  t.mock.method(require('node:os'),'tmpdir',() => tmp);
  const url = 'https://github.com/example/demo';
  const git = t.mock.method(cp,'spawnSync',(bin,args,opts) => {
    assert.equal(bin,'git');
    for (const flag of ['--no-tags','--single-branch','--no-recurse-submodules','credential.helper=','credential.interactive=false','http.followRedirects=false']) assert.ok(args.includes(flag));
    assert.equal(args[args.indexOf('--depth') + 1],'1');
    assert.equal(args.at(-2),url);
    assert.equal(opts.env.GIT_TERMINAL_PROMPT,'0'); assert.equal(opts.env.GIT_LFS_SKIP_SMUDGE,'1');
    assert.equal(opts.env.GIT_CONFIG_NOSYSTEM,'1'); assert.equal(opts.env.GIT_ALLOW_PROTOCOL,'https');
    const hookDir = args.find(a => a.startsWith('core.hooksPath=')).slice(15);
    assert.deepEqual(fs.readdirSync(hookDir),[]);
    assert.ok(args.includes('--template=' + hookDir));
    assert.equal(opts.env.HOME, opts.cwd);
    assert.equal(opts.env.USERPROFILE, opts.cwd);
    assert.equal(path.dirname(opts.env.GIT_CONFIG_GLOBAL), opts.cwd);
    assert.equal(fs.existsSync(opts.env.GIT_CONFIG_GLOBAL), false);
    assert.equal(opts.env.GCM_INTERACTIVE, 'never');
    assert.equal(args.at(-3), '--');
    assert.ok(!opts.shell);
    for (const key of ['SSH_AUTH_SOCK','GIT_ASKPASS','SSH_ASKPASS','GIT_CONFIG_COUNT','HTTPS_PROXY','GITHUB_TOKEN']) assert.ok(!(key in opts.env));
    fs.mkdirSync(args.at(-1)); put(args.at(-1),'README.md','example');
    return { status:0 };
  });
  const report = scan(url);
  assert.equal(report.root,'demo'); assert.equal(report.target,url); assert.equal(report.filesScanned,1);
  assert.throws(() => withClone(url,() => { throw Error('scan error'); }),/scan error/);
  git.mock.mockImplementation(() => ({status:1}));
  assert.throws(() => scan(url),/clone failed/);
  git.mock.mockImplementation(() => { throw Error('spawn unavailable'); });
  assert.throws(() => scan(url), /spawn unavailable/);
  assert.deepEqual(fs.readdirSync(tmp),[]);
});
