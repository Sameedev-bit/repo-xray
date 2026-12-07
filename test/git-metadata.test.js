'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { deflateSync } = require('node:zlib');
const { scan } = require('../src');
const { configEntries } = require('../src/git-config');
const { LIMIT } = require('../src/files');
const { fingerprint } = require('../src/hooks/state');
const { inspect } = require('../src/hooks/inspect');
const { run } = require('../src/action');
const { sarif } = require('../src/report/json');
const { scratch, cli } = require('./support');

function put(root, name, contents) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

const defaultConfig = '[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n';
const head = 'ref: refs/heads/main\n';
const oid = '1'.repeat(40);
const cloneConfig = defaultConfig + '[remote "origin"]\n\turl = https://fixture.invalid/source\n' +
  '\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n';

test('git-default-init and git-default-clone metadata stay clean with sample hooks and packed refs', t => {
  for (const config of [defaultConfig, cloneConfig]) {
    const root = scratch(t);
    put(root, '.git/HEAD', head);
    put(root, '.git/config', config);
    put(root, '.git/description', 'Unnamed repository\n');
    put(root, '.git/hooks/pre-commit.sample', '# Sample text only.\n');
    put(root, '.git/hooks/update.sample', '# Sample text only.\n');
    fs.mkdirSync(path.join(root, '.git/objects/pack'), { recursive: true });
    fs.mkdirSync(path.join(root, '.git/refs/heads'), { recursive: true });
    if (config === cloneConfig) {
      put(root, '.git/packed-refs', '# pack-refs with: peeled fully-peeled sorted\n' + oid + ' refs/remotes/origin/main\n');
      put(root, '.git/objects/pack/pack-' + oid + '.pack', 'inert pack marker');
    }
    const result = scan(root);
    assert.equal(result.verdict, 'CLEAN');
    assert.deepEqual(result.findings, []);
    assert.equal(result.partial, undefined);
  }
});

test('git-program-declarations finds checkout commands and a custom directory with a conventional hook', t => {
  const root = scratch(t);
  put(root, '.git/config', `[core]
  hooksPath = tools/hooks
  fsmonitor = missing-fixture-program
  sshCommand = missing-fixture-program
  pager = missing-fixture-program
[pager]
  log = missing-fixture-program
[diff "doc"]
  textconv = missing-fixture-program
[filter "doc"]
  clean = missing-fixture-program
  smudge = missing-fixture-program
  process = missing-fixture-program
[credential "https://fixture.invalid"]
  helper = missing-fixture-program
[alias]
  example = !missing-fixture-program
[include]
  path = local.conf
[includeIf "gitdir:work/"]
  path = conditional.conf
[hook "project-check"]
  event = pre-commit
  command = missing-fixture-program
`);
  put(root, 'tools/hooks/pre-commit', '# Inert hook file. No executable mode.\n');
  const result = scan(root);
  assert.equal(result.verdict, 'BLOCKED');
  assert.deepEqual(result.findings.map(f => f.ruleId), Array(14).fill('git-config-command'));
  assert.match(result.findings[0].message, /containing a conventional hook/);
  assert.deepEqual(result.findings.map(f => f.line), [2, 3, 4, 5, 7, 9, 11, 12, 13, 15, 17, 19, 21, 24]);
  assert.ok(result.findings.every(f => f.file === '.git/config' && !f.evidence.includes('missing-fixture')));
  const cliResult = cli(t, [root, '--json']);
  assert.equal(cliResult.status, 1);
  assert.deepEqual(JSON.parse(cliResult.stdout).findings, result.findings);
  assert.match(inspect(root, null, false).top[0], /git-config-command/);
  const temp = scratch(t);
  const output = path.join(temp, 'outputs');
  assert.equal(run({ GITHUB_WORKSPACE: root, GITHUB_OUTPUT: output, RUNNER_TEMP: temp,
    SCAN_TARGET: '.', SCAN_THRESHOLD: 'blocked', WANT_SARIF: 'true' }), 1);
  const reportPath = /^sarif=(.+)$/m.exec(fs.readFileSync(output, 'utf8'))[1];
  const results = JSON.parse(fs.readFileSync(reportPath, 'utf8')).runs[0].results;
  assert.equal(results.length, result.findings.length);
  assert.ok(results.every(hit => hit.ruleId === 'git-config-command' &&
    hit.locations[0].physicalLocation.artifactLocation.uri === '.git/config'));
  const ignored = scan(root, { ignore: ['tools/hooks/pre-commit'] });
  assert.match(ignored.findings[0].message, /custom hooks directory/);
  assert.equal(scan(root, { ignore: ['.git/config'] }).verdict, 'CLEAN');
});

test('git-disabled-programs control stays clean and metadata changes invalidate hook fingerprints', t => {
  const root = scratch(t);
  const config = put(root, '.git/config', `[core]
  fsmonitor = true
  hooksPath = /dev/null
  pager = false
[pager]
  log
  status = no
[credential]
  helper =
[alias]
  short = status --short
[hook "example"]
  enabled = false
  command = missing-fixture-program
[hook "without-command"]
  event = pre-commit
`);
  const before = fingerprint(root);
  assert.ok(before);
  assert.deepEqual(scan(root).findings, []);
  fs.appendFileSync(config, '[alias]\n  custom = !missing-fixture-program\n');
  assert.notEqual(fingerprint(root), before);
  assert.equal(scan(root).findings[0].ruleId, 'git-config-command');
});

test('git-lfs-metadata and git-lfs-pointer-only distinguish configured programs from normal LFS data', t => {
  const root = scratch(t);
  put(root, '.gitattributes', '*.dat filter=lfs diff=lfs merge=lfs -text\n');
  put(root, 'sample.dat', 'version https://fixture.invalid/lfs/spec/v1\noid sha256:' + '0'.repeat(64) + '\nsize 0\n');
  put(root, '.git/config', defaultConfig);
  assert.deepEqual(scan(root).findings, []);
  put(root, '.git/config.worktree', '[lfs "extension.example"]\n  clean = missing-fixture-program\n' +
    '[lfs.extension.example]\n  smudge = missing-fixture-program\n[filter "lfs"]\n  process = missing-fixture-program\n');
  const { findings } = scan(root);
  assert.deepEqual(findings.map(f => f.ruleId), Array(3).fill('git-lfs-helper'));
  assert.ok(findings.every(f => f.file === '.git/config.worktree'));
});

test('Git config parses assignments after section headers and continues only live values', t => {
  const config = [
    '# A whole comment with a final backslash \\',
    '[diff "textconv"] textconv = missing-fixture-program',
    '[pager] # A section comment with a final backslash \\',
    '  log = yes',
    '[diff "quoted;#"]textconv = "prefix#;\\',
    'suffix" ; A value comment with a final backslash \\',
    '[core] fsmonitor = true',
    '[alias] inspect = "status --short"',
    '# [diff "disabled"] textconv = missing-fixture-program'
  ].join('\r\n');
  const fields = [...configEntries(config)];
  assert.deepEqual(fields.map(({ name, value }) => [name, value]), [
    ['diff.textconv.textconv', 'missing-fixture-program'],
    ['pager.log', 'yes'],
    ['diff.quoted;#.textconv', 'prefix#;suffix'],
    ['core.fsmonitor', 'true'],
    ['alias.inspect', 'status --short']
  ]);
  const root = scratch(t);
  put(root, '.git/config', config);
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.line, f.column]), [
    ['git-config-command', 2, 19], ['git-config-command', 5, 18]
  ]);
});

test('Git LFS custom transfer paths declare programs while transfer arguments and URL settings alone stay clean', t => {
  const root = scratch(t);
  const config = put(root, '.git/config', defaultConfig + '[lfs] url = https://fixture.invalid/lfs\n' +
    '[lfs "customtransfer.review"]\n  args = example\n');
  put(root, '.lfsconfig', '[lfs] url = https://fixture.invalid/lfs\n');
  assert.deepEqual(scan(root).findings, []);
  fs.appendFileSync(config, '  path = missing-fixture-program\n');
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file, f.line, f.evidence]), [
    ['git-lfs-helper', '.git/config', 9, 'lfs.path']
  ]);
});

test('git-outside-config-path and git-internal-config-path use the checkout boundary', t => {
  const root = scratch(t);
  put(root, 'nested/.git/config', '[core]\n  attributesFile = ./meta/attrs\n  excludesFile = ../outside\n' +
    '[commit]\n  template = ~/missing-fixture-template\n[mailmap]\n  file = ../../outside\n');
  put(root, 'nested/meta/attrs', '*.txt text\n');
  const { findings } = scan(root);
  assert.deepEqual(findings.map(f => [f.ruleId, f.line]), [
    ['git-external-path', 3], ['git-external-path', 5], ['git-external-path', 7]
  ]);
  put(root, 'nested/.git/config', '[core]\n  attributesFile = ./meta/attrs\n  excludesFile = .gitignore\n');
  assert.deepEqual(scan(root).findings, []);
});

test('git-escaping-links are statically classified and git-internal-link stays clean', { skip: process.platform === 'win32' }, t => {
  const root = scratch(t);
  const outside = put(scratch(t), 'outside', 'private fixture marker');
  put(root, '.git/config', defaultConfig);
  put(root, '.git/refs/heads/main', oid + '\n');
  put(root, 'notes.txt', 'inert working tree file');
  fs.symlinkSync('heads/main', path.join(root, '.git/refs/internal'));
  assert.deepEqual(scan(root).findings, []);
  fs.symlinkSync('../../notes.txt', path.join(root, '.git/refs/worktree'));
  fs.symlinkSync(outside, path.join(root, '.git/refs/external'));
  fs.symlinkSync(outside, path.join(root, 'external'));
  fs.appendFileSync(path.join(root, '.git/config'), '[core]\n  attributesFile = external\n');
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function(file, ...args) {
    assert.ok(![outside, path.join(root, 'external'), path.join(root, '.git/refs/external')].includes(file));
    return open.call(this, file, ...args);
  });
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [
    ['git-external-path', '.git/config'],
    ['git-metadata-symlink', '.git/refs/external'],
    ['git-metadata-symlink', '.git/refs/worktree']
  ]);
});

test('git-hardlinked-reflog and git-clone-shared-object distinguish mutable metadata from shared objects', t => {
  const root = scratch(t);
  const reflog = put(root, '.git/logs/HEAD', 'inert reflog marker\n');
  const object = put(root, '.git/objects/aa/' + 'b'.repeat(38), deflateSync('blob 0\0'));
  fs.linkSync(object, path.join(root, 'object-copy'));
  const pack = put(root, '.git/objects/pack/pack-' + oid + '.pack', 'inert pack marker');
  fs.linkSync(pack, path.join(root, 'pack-copy'));
  assert.deepEqual(scan(root).findings, []);
  const before = fingerprint(root);
  const other = path.join(scratch(t), 'reflog-alias');
  fs.linkSync(reflog, other);
  assert.notEqual(fingerprint(root), before);
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [['git-metadata-hardlink', '.git/logs/HEAD']]);
});

test('local clone indexes can be hard-linked alongside objects while config, refs and reflogs still alert', t => {
  const root = scratch(t);
  const indexNames = [
    'objects/info/commit-graph',
    'objects/info/commit-graphs/commit-graph-chain',
    'objects/info/commit-graphs/graph-' + oid + '.graph',
    'objects/info/packs',
    'objects/pack/multi-pack-index',
    'objects/pack/multi-pack-index-' + oid + '.bitmap',
    'objects/pack/multi-pack-index.d/multi-pack-index-chain',
    'objects/pack/multi-pack-index.d/multi-pack-index-' + oid + '.midx'
  ];
  for (const [i, name] of indexNames.entries()) {
    fs.linkSync(put(root, '.git/' + name, 'fixture index'), path.join(root, 'shared-index-' + i));
  }
  assert.deepEqual(scan(root).findings, []);
  const mutable = ['config', 'logs/HEAD', 'objects/info/alternates', 'refs/heads/main'];
  for (const [i, name] of mutable.entries()) {
    fs.linkSync(put(root, '.git/' + name, 'fixture record'), path.join(root, 'linked-record-' + i));
  }
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]),
    mutable.map(name => ['git-metadata-hardlink', '.git/' + name]));
});

test('git-worktree-layout and git-consistent-layout verify pointers, worktree overrides and backreferences', t => {
  const root = scratch(t);
  const linked = 'linked/.git';
  put(root, linked, 'gitdir: ../.git/worktrees/linked\n');
  put(root, '.git/config', defaultConfig);
  fs.mkdirSync(path.join(root, '.git/objects'));
  fs.mkdirSync(path.join(root, '.git/refs'));
  put(root, '.git/worktrees/linked/HEAD', head);
  put(root, '.git/worktrees/linked/commondir', '../..\n');
  put(root, '.git/worktrees/linked/gitdir', '../../../linked/.git\n');
  put(root, '.git/worktrees/linked/config.worktree', '[core]\n  worktree = ../../../linked\n');
  assert.deepEqual(scan(root).findings, []);
  put(root, '.git/worktrees/linked/config.worktree', '[core]\n  worktree = ../../..\n');
  put(root, '.git/worktrees/linked/gitdir', '../../../../absent/.git\n');
  put(root, '.git/worktrees/linked/commondir', '../../../linked\n');
  put(root, 'other/.git', 'gitdir: ../../absent\n');
  const r = scan(root);
  assert.equal(r.partial, true);
  assert.deepEqual(r.findings.map(f => [f.ruleId, f.file]).sort((a, b) => a[1].localeCompare(b[1])), [
    ['git-layout', '.git/worktrees/linked/commondir'],
    ['git-layout', '.git/worktrees/linked/config.worktree'],
    ['git-layout', '.git/worktrees/linked/gitdir'],
    ['git-layout', 'other/.git']
  ]);
  assert.match(JSON.parse(sarif(r)).runs[0].properties.limitations[0], /Git metadata/);
});

test('ordinary external linked worktrees and submodules stay clean and partial without probing their metadata', t => {
  const root = scratch(t);
  const main = path.join(root, 'main');
  const linked = path.join(root, 'linked');
  const submodule = path.join(main, 'deps/library');
  const worktreeGit = path.join(main, '.git/worktrees/linked');
  const moduleGit = path.join(main, '.git/modules/deps/library');
  for (const dir of [path.join(main, '.git'), moduleGit]) {
    put(dir, 'HEAD', head);
    put(dir, 'refs/heads/main', oid + '\n');
    fs.mkdirSync(path.join(dir, 'objects'));
  }
  put(main, '.git/config', defaultConfig);
  put(linked, '.git', 'gitdir: ' + worktreeGit + '\n');
  put(worktreeGit, 'HEAD', head);
  put(worktreeGit, 'gitdir', path.join(linked, '.git') + '\n');
  put(worktreeGit, 'commondir', '../..\n');
  put(submodule, '.git', 'gitdir: ../../.git/modules/deps/library\n');
  put(moduleGit, 'config', defaultConfig + '  worktree = ../../../../deps/library\n');

  let external;
  for (const api of ['lstatSync', 'openSync', 'opendirSync']) {
    const original = fs[api];
    t.mock.method(fs, api, function(file, ...args) {
      assert.ok(!external || (file !== external && !file.startsWith(external + path.sep)), 'External Git metadata was accessed');
      return original.call(this, file, ...args);
    });
  }
  external = path.join(main, '.git');
  for (const checkout of [linked, submodule]) {
    const report = scan(checkout);
    assert.equal(report.verdict, 'CLEAN');
    assert.equal(report.score, 100);
    assert.equal(report.partial, true);
    assert.deepEqual(report.findings, []);
    assert.deepEqual(report.limitations, ['Git metadata outside the scan root was skipped.']);
    assert.deepEqual(JSON.parse(sarif(report)).runs[0].properties, { partial: true, limitations: report.limitations });
    assert.equal(inspect(checkout, null, false).partial, report.limitations[0]);
  }
  const temp = scratch(t);
  const output = path.join(temp, 'outputs');
  assert.equal(run({ GITHUB_WORKSPACE: root, GITHUB_OUTPUT: output, RUNNER_TEMP: temp,
    SCAN_TARGET: 'linked', SCAN_THRESHOLD: 'warn', WANT_SARIF: 'true' }), 0);
  const outputs = fs.readFileSync(output, 'utf8');
  assert.match(outputs, /^verdict=CLEAN\nscore=100\nfindings=0\n/m);
  const reportFile = /^sarif=(.+)$/m.exec(outputs)[1];
  assert.deepEqual(JSON.parse(fs.readFileSync(reportFile, 'utf8')).runs[0].properties,
    { partial: true, limitations: ['Git metadata outside the scan root was skipped.'] });
  external = undefined;
  assert.deepEqual(scan(main).findings, []);
  assert.equal(scan(main).partial, true);
  assert.equal(scan(root).partial, undefined);

  put(worktreeGit, 'gitdir', path.join(submodule, '.git') + '\n');
  put(moduleGit, 'config', defaultConfig + '  worktree = ../../../..\n');
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]).sort(), [
    ['git-layout', 'main/.git/modules/deps/library/config'], ['git-layout', 'main/.git/worktrees/linked/gitdir']
  ]);
});

test('submodules with their own object and ref stores can have worktrees in their names', t => {
  const root = scratch(t);
  put(root, '.git/HEAD', head);
  put(root, '.git/config', defaultConfig);
  put(root, '.git/refs/heads/main', oid + '\n');
  fs.mkdirSync(path.join(root, '.git/objects'));
  for (const name of ['deps/lib', 'worktrees/lib']) {
    const metadata = '.git/modules/' + name;
    put(root, name + '/.git', 'gitdir: ../../' + metadata + '\n');
    put(root, metadata + '/HEAD', head);
    put(root, metadata + '/refs/heads/main', oid + '\n');
    fs.mkdirSync(path.join(root, metadata, 'objects'));
    put(root, metadata + '/config', defaultConfig + '  worktree = ../../../../' + name + '\n');
    const report = scan(root);
    assert.deepEqual(report.findings, [], name);
    assert.equal(report.partial, undefined, name);
  }
});

test('in-scope Git pointers need a valid HEAD and object and ref stores', t => {
  const root = scratch(t);
  put(root, '.git', 'gitdir: storage\n');
  put(root, 'storage/HEAD', head);
  function incomplete() {
    const report = scan(root);
    assert.equal(report.partial, true);
    assert.deepEqual(report.findings.map(f => [f.ruleId, f.file]), [['git-layout', '.git']]);
  }
  incomplete();
  fs.mkdirSync(path.join(root, 'storage/objects'));
  put(root, 'storage/packed-refs', oid + ' refs/heads/main\n');
  incomplete();
  fs.mkdirSync(path.join(root, 'storage/refs'));
  assert.deepEqual(scan(root).findings, []);
  assert.equal(scan(root).partial, undefined);
  put(root, 'storage/HEAD', 'inert text\n');
  incomplete();
  put(root, 'storage/HEAD', oid + '\n');
  assert.equal(scan(root).partial, undefined);
});

test('Git read limits leave a regular unread HEAD unverified', t => {
  const root = scratch(t);
  const checkout = 'target/.git';
  const pointer = 'gitdir: ../.git/modules/target\n';
  put(root, checkout, pointer);
  const metadata = '.git/modules/target';
  const headFile = put(root, metadata + '/HEAD', head);
  put(root, metadata + '/refs/heads/main', oid + '\n');
  fs.mkdirSync(path.join(root, metadata, 'objects'));

  const configLimit = 128 * 1024;
  const paddedConfig = size => (defaultConfig + '#').padEnd(size - 1) + '\n';
  for (let i = 0; i < 15; i++) put(root, `padding-${i}/.git/config`, paddedConfig(configLimit));
  const lastConfig = 'padding-last/.git/config';
  const lastSize = configLimit - pointer.length - 5;
  put(root, lastConfig, paddedConfig(lastSize - head.length));

  const open = fs.openSync;
  let headReads = 0;
  t.mock.method(fs, 'openSync', function(file, ...args) {
    if (file === headFile) headReads++;
    return open.call(this, file, ...args);
  });
  const control = scan(root);
  assert.equal(headReads, 1);
  assert.deepEqual(control.findings, []);
  assert.equal(control.partial, undefined);

  put(root, lastConfig, paddedConfig(lastSize));
  const limited = scan(root);
  assert.equal(headReads, 1);
  assert.equal(limited.verdict, 'CLEAN');
  assert.equal(limited.partial, true);
  assert.deepEqual(limited.limitations, ['Git metadata inspection reached a size or entry limit.']);
  assert.deepEqual(limited.findings, []);

  fs.rmSync(headFile);
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [['git-layout', checkout]]);
  fs.mkdirSync(headFile);
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [['git-layout', checkout]]);
});

test('in-scope linked metadata needs a usable common directory and backlink', t => {
  const root = scratch(t);
  const linked = 'storage/worktrees/review/';
  put(root, '.git', 'gitdir: ' + linked + '\n');
  put(root, linked + 'HEAD', head);
  const common = path.join(root, 'storage');
  fs.mkdirSync(path.join(common, 'objects'));
  assert.match(scan(root).findings[0].message, /commondir/);
  put(root, linked + 'commondir', '../..\n');
  assert.equal(scan(root).findings[0].file, linked + 'commondir');
  fs.mkdirSync(path.join(common, 'refs'));
  assert.match(scan(root).findings[0].message, /backlink/);
  put(root, linked + 'gitdir', '../../../.git\n');
  assert.deepEqual(scan(root).findings, []);
  assert.equal(scan(root).partial, undefined);
});

test('git-competing-layout flags a bare layout alongside a checkout and git-bare-only stays clean', t => {
  const root = scratch(t);
  put(root, 'HEAD', head);
  put(root, 'config', '[core]\n  bare = true\n');
  fs.mkdirSync(path.join(root, 'objects'));
  fs.mkdirSync(path.join(root, 'refs'));
  assert.deepEqual(scan(root).findings, []);
  put(root, '.git/config', defaultConfig);
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [['git-layout', 'config']]);
});

test('git-layout will not treat the working tree as a metadata or common directory', t => {
  const root = scratch(t);
  put(root, '.git/commondir', '..\n');
  put(root, 'nested/.git', 'gitdir: ..\n');
  put(root, 'HEAD', head);
  put(root, 'objects/aa/' + 'b'.repeat(38), looseTree('two/components', 20));
  assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [
    ['git-layout', '.git/commondir'], ['git-layout', 'nested/.git']
  ]);
});

function looseTree(component, hashBytes) {
  const body = Buffer.concat([Buffer.from('100644 ' + component + '\0'), Buffer.alloc(hashBytes, 1)]);
  return deflateSync(Buffer.concat([Buffer.from('tree ' + body.length + '\0'), body]));
}

test('git-malformed-loose-tree and git-valid-loose-tree inspect bounded SHA-1 and SHA-256 tree records', t => {
  for (const hashBytes of [20, 32]) {
    const root = scratch(t);
    put(root, '.git/config', defaultConfig);
    const name = '.git/objects/aa/' + 'b'.repeat(2 * hashBytes - 2);
    put(root, name, looseTree('ordinary name.txt', hashBytes));
    assert.deepEqual(scan(root).findings, []);
    put(root, name, looseTree('two/components', hashBytes));
    assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [['git-tree-path', name]]);
  }
});

test('loose trees reject Git metadata aliases on case-folding filesystems', t => {
  for (const hashBytes of [20, 32]) {
    const root = scratch(t);
    const name = '.git/objects/aa/' + 'b'.repeat(2 * hashBytes - 2);
    for (const component of ['.git.', '.GIT ', 'git~1', '.git:stream', 'dir\\.git', '.g\u200cit']) {
      put(root, name, looseTree(component, hashBytes));
      assert.deepEqual(scan(root).findings.map(f => [f.ruleId, f.file]), [['git-tree-path', name]], component);
    }
    for (const component of ['.git.backup', 'git~10', 'ordinary.']) {
      put(root, name, looseTree(component, hashBytes));
      assert.deepEqual(scan(root).findings, [], component);
    }
  }
});

test('nested Git hook helpers receive content checks', t => {
  const root = scratch(t);
  const file = '.git/hooks/lib/check.js';
  put(root, file, '// Inert \u202E marker.\n');
  const trap = scan(root);
  assert.deepEqual(trap.findings.map(f => [f.ruleId, f.severity, f.file]), [['invisible-unicode', 'high', file]]);
  assert.deepEqual(trap.files, [file]);
  assert.equal(trap.partial, undefined);

  const helper = put(root, file, '// Inert marker.\n');
  const control = scan(root);
  assert.deepEqual(control.findings, []);
  assert.deepEqual(control.files, [file]);
  assert.equal(control.partial, undefined);

  fs.truncateSync(helper, LIMIT + 1);
  const oversized = scan(root);
  assert.deepEqual(oversized.findings.map(f => [f.ruleId, f.file]), [['oversized-file', file]]);
  assert.equal(oversized.partial, true);
  assert.match(oversized.limitations.join(' '), /Git metadata.*limit/);
});

test('nested Git hook helpers share the metadata depth and content limits', t => {
  const deepRoot = scratch(t);
  const marker = '// Inert \u202E marker.\n';
  put(deepRoot, '.git/hooks/' + 'dir/'.repeat(16) + 'check.js', marker);
  const depthLimited = scan(deepRoot);
  assert.deepEqual(depthLimited.findings, []);
  assert.deepEqual(depthLimited.files, []);
  assert.equal(depthLimited.partial, true);
  assert.match(depthLimited.limitations.join(' '), /Git metadata.*limit/);

  const byteRoot = scratch(t);
  for (let i = 0; i < 4; i++) {
    fs.truncateSync(put(byteRoot, `.git/hooks/chunk-${i}.sample`, ''), LIMIT);
  }
  put(byteRoot, '.git/hooks/lib/check.js', marker);
  const byteLimited = scan(byteRoot);
  assert.deepEqual(byteLimited.findings, []);
  assert.deepEqual(byteLimited.files, []);
  assert.equal(byteLimited.partial, true);
  assert.match(byteLimited.limitations.join(' '), /Git metadata.*limit/);
});

test('Git hook dependency directories are skipped without using the hook byte budget', t => {
  const root = scratch(t);
  const helper = '.git/hooks/support/check.js';
  put(root, helper, '// Inert helper.\n');
  const control = scan(root);
  assert.deepEqual(control.findings, []);
  assert.deepEqual(control.files, [helper]);
  assert.equal(control.partial, undefined);

  const dependency = '.git/hooks/lib/node_modules/pkg';
  const marker = '// Inert \u202E marker.\n';
  put(root, dependency + '/check.js', marker);
  put(root, '.git/hooks/support/Node_Modules/pkg/check.js', marker);
  for (let i = 0; i < 4; i++) {
    const size = i === 0 ? LIMIT - Buffer.byteLength(marker) : LIMIT;
    fs.truncateSync(put(root, `${dependency}/chunk-${i}.dat`, ''), size);
  }

  let dependencyAccesses = 0;
  for (const api of ['opendirSync', 'openSync']) {
    const original = fs[api];
    t.mock.method(fs, api, function(file, ...args) {
      if (file.split(path.sep).some(name => name.toLowerCase() === 'node_modules')) dependencyAccesses++;
      return original.call(this, file, ...args);
    });
  }
  const report = scan(root);
  assert.equal(dependencyAccesses, 0);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.files, [helper]);
  assert.equal(report.partial, undefined);
});

test('direct Git hooks get the shared byte budget before nested helpers in any checkout', t => {
  const root = scratch(t);
  const direct = ['.git/hooks/pre-commit', 'nested/.git/hooks/pre-push'];
  for (let i = 0; i < 4; i++) {
    fs.truncateSync(put(root, `.git/hooks/lib/chunk-${i}.dat`, ''), LIMIT);
  }

  const args = [root, '--json', '--fail-on', 'warn'];
  for (const file of direct) put(root, file, 'echo fixture\n');
  const trap = cli(t, args);
  assert.equal(trap.status, 1, trap.stderr);
  const report = JSON.parse(trap.stdout);
  assert.deepEqual(report.findings.map(f => [f.ruleId, f.file]), direct.map(file => ['git-hooks', file]));
  assert.equal(report.partial, true);
  assert.deepEqual(report.limitations, ['Git metadata inspection reached a size or entry limit.']);

  for (const file of direct) put(root, file, '# Inert hook.\n');
  const control = cli(t, args);
  assert.equal(control.status, 0, control.stderr);
  const clean = JSON.parse(control.stdout);
  assert.deepEqual(clean.findings, []);
  assert.deepEqual(clean.files, direct);
  assert.equal(clean.partial, true);
});

test('Git hooks use bounded metadata enumeration even without a working-tree budget', t => {
  const root = scratch(t);
  const file = '.git/hooks/pre-commit';
  put(root, file, 'echo fixture');
  put(root, '.git/hooks/pre-commit.sample', 'echo sample');
  const wide = path.join(root, '.git/hooks/extra');
  fs.mkdirSync(wide);
  const readdir = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', function(dir, ...args) {
    assert.ok(!dir.startsWith(path.join(root, '.git')), 'Git metadata should use bounded enumeration');
    return readdir.call(this, dir, ...args);
  });
  const opendir = fs.opendirSync;
  let enumerated = 0;
  t.mock.method(fs, 'opendirSync', function(dir, ...args) {
    if (dir !== wide) return opendir.call(this, dir, ...args);
    return { readSync: () => {
      assert.ok(++enumerated <= 8193, 'Directory enumeration exceeded the Git metadata budget');
      return { name: 'unused-' + enumerated };
    }, closeSync() {} };
  });
  const report = scan(root);
  assert.ok(enumerated > 0);
  assert.deepEqual(report.findings.map(f => [f.ruleId, f.file]), [['git-hooks', file]]);
  assert.equal(report.partial, true);
  assert.match(report.limitations.join(' '), /Git metadata.*limit/);
  assert.deepEqual(scan(root, { ignore: ['.git/hooks'] }).findings, []);
});

test('Git hook content reads have a combined byte budget', t => {
  const root = scratch(t);
  const file = '.git/hooks/pre-commit';
  put(root, file, 'echo fixture');
  const samples = new Set();
  for (let i = 0; i < 5; i++) {
    const sample = put(root, '.git/hooks/wide-' + i + '.sample', '');
    fs.truncateSync(sample, LIMIT);
    samples.add(sample);
  }
  const open = fs.openSync;
  let admitted = 0;
  t.mock.method(fs, 'openSync', function(file, ...args) {
    if (samples.has(file)) admitted++;
    return open.call(this, file, ...args);
  });
  const report = scan(root);
  assert.ok(admitted <= 4);
  assert.deepEqual(report.findings.map(f => [f.ruleId, f.file]), [['git-hooks', file]]);
  assert.equal(report.partial, true);
  assert.match(report.limitations.join(' '), /Git metadata.*limit/);
});

test('git-metadata-bounds do not open packs, oversized config, or oversized compressed objects', t => {
  const root = scratch(t);
  const outsized = [
    put(root, '.git/config', Buffer.alloc(129 * 1024)),
    put(root, '.git/objects/aa/' + 'b'.repeat(38), Buffer.alloc(257 * 1024)),
    put(root, '.git/objects/pack/pack-' + oid + '.pack', 'inert pack marker')
  ];
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function(file, ...args) {
    assert.ok(!outsized.includes(file));
    return open.call(this, file, ...args);
  });
  const r = scan(root);
  assert.deepEqual(r.findings, []);
  assert.equal(r.partial, true);
  assert.match(r.limitations.join(' '), /limit/);
});

test('git-malformed-remotes report locations without exposing remote names or userinfo', t => {
  const root = scratch(t);
  put(root, '.git/config', `[remote "normal"]
  url =  https://fixture.invalid/source # Assignment whitespace is fine.
  pushurl = ssh://git@fixture.invalid/source
[remote "text-with\ta-tab"]
  url = https://fixture.invalid/source
[remote "leading-space"]
  url = " https://fixture.invalid/source"
[remote "userinfo"]
  url = https://fixture-marker:placeholder@fixture.invalid/source
  pushurl = https://fixture-marker%40fixture.invalid/source
`);
  const r = scan(root);
  assert.deepEqual(r.findings.map(f => [f.ruleId, f.line]), [
    ['git-remote-redaction', 5], ['git-remote-redaction', 7], ['git-remote-redaction', 9], ['git-remote-redaction', 10]
  ]);
  for (const output of [JSON.stringify(r), sarif(r)]) {
    assert.doesNotMatch(output, /fixture-marker|placeholder|text-with|fixture\.invalid|userinfo@/);
  }
});
