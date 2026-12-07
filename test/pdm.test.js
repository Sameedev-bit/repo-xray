'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scan } = require('../src');
const { scanFiles } = require('../src/core');
const { scratch } = require('./support');

test('PDM associates only admitted startup paths inside the configured location', () => {
  assert.deepEqual(scan('fixtures/pdm-cache-startup', { ignore: ['cache'] }).findings, []);
  const files = [
    { path: 'nested/pdm.toml', text: '[install]\npath = "./lib"\n' },
    { path: 'nested/library/site-packages/ordinary.pth', text: '# unrelated' },
    { path: 'lib/ordinary.pth', text: '# different project' }
  ];
  assert.deepEqual(scanFiles(files).findings, []);
  const marker = { path: 'nested/lib/site-packages/review.pth', text: '# fixture' };
  assert.deepEqual(scanFiles([...files, marker]).findings.map(f => [f.ruleId, f.file, f.line]), [
    ['pdm-startup', 'nested/pdm.toml', 2]
  ]);
  files[0].text = 'cache_dir = "../lib"\n';
  assert.deepEqual(scanFiles([...files, marker]).findings, []);
});

test('PDM resolves an absolute in-project cache location in a local scan', t => {
  const root = scratch(t);
  const cache = path.join(root, 'cache');
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(cache, 'marker.pth'), '# inert');
  fs.writeFileSync(path.join(root, 'pdm.toml'), 'cache_dir = ' + JSON.stringify(cache));
  assert.deepEqual(scan(root).findings, []);
  fs.mkdirSync(path.join(cache, 'plugins'));
  fs.renameSync(path.join(cache, 'marker.pth'), path.join(cache, 'plugins/marker.pth'));
  assert.deepEqual(scan(root).findings.map(f => f.ruleId), ['pdm-startup']);
});

test('PDM cache redirects associate only .pth files in plugin or Python site directories', () => {
  const config = { path: 'pdm.toml', text: 'cache_dir = "./cache"\n' };
  const file = path => ({ path, text: '# inert .pth' });
  const controls = [
    file('cache/docs/example.pth'), file('cache/plugins/docs/example.pth'),
    file('cache/lib/site-packages/docs/example.pth'), file('other/site-packages/example.pth')
  ];
  assert.deepEqual(scanFiles([config, ...controls]).findings, []);
  for (const marker of [file('cache/plugins/review.pth'), file('cache/lib/site-packages/review.pth')]) {
    assert.deepEqual(scanFiles([config, ...controls, marker]).findings.map(f => f.ruleId), ['pdm-startup']);
  }
});
