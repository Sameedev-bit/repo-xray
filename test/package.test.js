'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');

test('npm metadata identifies the public scoped package and the repo-xray executable', () => {
  const repo = 'https://github.com/Sameedev-bit/repo-xray';
  assert.equal(pkg.name, '@sameedev-bit/repo-xray');
  assert.equal(pkg.version, '0.4.1');
  assert.equal(pkg.publishConfig.access, 'public');
  assert.notEqual(pkg.private, true);
  assert.deepEqual(pkg.repository, { type: 'git', url: 'git+' + repo + '.git' });
  assert.equal(pkg.homepage, repo + '#readme');
  assert.equal(pkg.bugs.url, repo + '/issues');
  assert.equal(pkg.author, 'Repo X-ray');
  assert.ok(pkg.description.trim());
  assert.deepEqual(pkg.bin, { 'repo-xray': 'bin/repo-xray.js' });
  assert.equal(pkg.main, 'src/index.js');
  assert.equal(pkg.engines.node, '>=18');
  assert.deepEqual(Object.keys(pkg.dependencies || {}), []);
  for (const keyword of ['ai-agents', 'security', 'prompt-injection', 'claude-code', 'codex',
    'cursor', 'mcp', 'supply-chain', 'static-analysis', 'github-action', 'sarif']) {
    assert.ok(pkg.keywords.includes(keyword), keyword);
  }
});

test('the files whitelist covers the CLI, scanner, Action, dynamic rules and hook examples', () => {
  const root = path.resolve(__dirname, '..');
  const included = new Set(['package.json', 'README.md', 'LICENSE']);
  function include(file) {
    const absolute = path.join(root, file);
    if (fs.statSync(absolute).isDirectory()) {
      for (const name of fs.readdirSync(absolute)) include(path.posix.join(file, name));
    } else {
      included.add(file);
    }
  }
  for (const entry of pkg.files) include(entry);

  // Load all parser and rule modules through a local scan, plus the lazy URL handler.
  require('../src').scan('fixtures/clean-repo');
  const visited = new Set();
  function checkModule(mod) {
    if (visited.has(mod)) return;
    visited.add(mod);
    const file = path.relative(root, mod.filename).split(path.sep).join('/');
    assert.ok(included.has(file), 'Missing runtime file: ' + file);
    for (const dependency of mod.children) checkModule(dependency);
  }
  for (const entry of [pkg.main, pkg.bin['repo-xray'], 'src/action.js', 'src/clone.js', 'src/hooks/index.js', 'src/hooks/inspect.js']) {
    require(path.join(root, entry));
    checkModule(require.cache[require.resolve(path.join(root, entry))]);
  }
  for (const file of ['action.yml', 'examples/hooks/codex-checked.sh', 'examples/hooks/claude-pretool.sh',
    'src/hooks/worker.js', 'hooks/hooks.json', 'hooks/codex.json', 'hooks/cursor.json', 'docs/INTEGRATIONS.md',
    '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.codex-plugin/plugin.json',
    '.cursor-plugin/plugin.json', '.cursor-plugin/marketplace.json']) {
    assert.ok(included.has(file), file);
  }
  for (const file of included) {
    assert.match(file, /^(?:src\/|bin\/|examples\/hooks\/|hooks\/|\.(?:claude|codex|cursor)-plugin\/|docs\/INTEGRATIONS\.md$|(?:action\.yml|package\.json|README\.md|LICENSE)$)/);
  }
});
