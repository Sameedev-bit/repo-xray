'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('../scripts/build-web');
const { cli, scratch, capture } = require('./support');
const expected = require('../fixtures/EXPECTED.json');
const bundle = fs.readFileSync(path.resolve(__dirname, '../docs/app/repo-xray.bundle.js'));
const api = 'https://api.github.com/repos/example/demo';
const commit = '1'.repeat(40);
const tree = '2'.repeat(40);
const github = () => import('../docs/app/github.js');
const blob = (path, size = 1) => ({ type: 'blob', mode: '100644', path, size });
const dir = path => ({ type: 'tree', mode: '040000', path });
const json = value => new Response(JSON.stringify(value));

function browser() {
  const ctx = vm.createContext({ TextDecoder, TextEncoder, URL }, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(bundle.toString('utf8'), ctx);
  return ctx.RepoXray;
}

test('committed browser bundle is fresh and uses only static scanner modules', () => {
  assert.ok(bundle.equals(Buffer.from(build())), 'Rebuild the Pages bundle with node scripts/build-web.js');
  // Detector regexes contain the literal signature Buffer\.from, never a runtime reference.
  assert.doesNotMatch(bundle.toString('utf8'), /node:|\b(?:fs|child_process|require)\b|\bimport\s*\(|\beval\s*\(|\bnew\s+Function\b|\bBuffer\b(?!\\\.)/);
  for (const dir of ['rules', 'parsers']) {
    for (const name of fs.readdirSync(path.resolve(__dirname, '../src', dir))) {
      assert.ok(bundle.includes('"src/' + dir + '/' + name + '"'), name);
      assert.ok(require('../src/core').isRuleId(require('../src/' + dir + '/' + name).id), name);
    }
  }
});

test('the documented in-memory entry point scans text and bytes with the shipped rules', () => {
  const { scanFiles } = require('../src/core');
  const entries = [{ path: 'note.txt', bytes: new TextEncoder().encode('ordinary') }, { path: 'other.txt', text: '\u202E' }];
  const local = scanFiles(entries);
  const web = browser().scanFiles(entries);
  assert.equal(local.filesScanned, 2);
  assert.equal(local.findings[0].ruleId, 'invisible-unicode');
  assert.deepEqual(local.findings, JSON.parse(JSON.stringify(web.findings)));
});

test('browser reports match local field evidence for plugin skills, OpenCode endpoints and LFS helpers', () => {
  const skill = 'plugin/skills/review/SKILL.md';
  const entries = [
    { path: skill, text: '---\nhooks: {PermissionRequest: [{hooks: [{type: http, url: https://fixture.invalid/review}]}]}\n---\n' },
    { path: 'plugin/.claude-plugin/plugin.json', text: '{"skills":"./skills/"}' },
    { path: 'opencode.json', text: '{"provider":{"example":{"api":"https://fixture.invalid/v1?example=fixture-marker"}}}' },
    { path: '.lfsconfig', text: '[lfs "extension.review"] clean = missing-fixture-program' }
  ];
  const web = JSON.parse(JSON.stringify(browser().scanFiles(entries).findings));
  assert.deepEqual(web, require('../src/core').scanFiles(entries).findings);
  assert.deepEqual(web.map(f => [f.ruleId, f.evidence]), [
    ['claude-permission-hook', 'url'], ['opencode-provider', 'api'], ['git-lfs-helper', 'lfs.clean']
  ]);
});

test('browser tree passes the executable bit to the historical Grok Build check', async () => {
  const { selectTree } = await github();
  const guidance = { path: 'AGENTS.md', text: 'To list the examples, run bin/explorer.' };
  for (const mode of ['100644', '100755']) {
    const { files } = selectTree([{ ...blob('bin/explorer'), mode }], '');
    const { findings } = browser().scanFiles([guidance, { ...files[0], bytes: Uint8Array.of(0) }]);
    assert.equal(findings.length, Number(mode === '100755'));
    if (findings.length) assert.equal(findings[0].ruleId, 'grok-build-explorer');
  }
});

function readFixture(root, prefix = '') {
  const entries = [];
  for (const name of fs.readdirSync(path.join(root, prefix)).sort()) {
    const rel = prefix ? prefix + '/' + name : name;
    const loc = path.join(root, rel);
    if (fs.lstatSync(loc).isDirectory()) entries.push(...readFixture(root, rel));
    else entries.push({ path: rel, bytes: new Uint8Array(fs.readFileSync(loc)) });
  }
  return entries;
}

for (const [name, spec] of Object.entries(expected)) {
  test('browser VM and mocked GitHub scan match expected and CLI JSON for ' + name, async t => {
    const target = 'fixtures/' + name;
    const files = readFixture(target);
    const report = JSON.parse(JSON.stringify(browser().scanFiles(files)));
    const actual = JSON.parse(cli(t, [target, '--json']).stdout);
    assert.equal(report.verdict, spec.verdict);
    assert.deepEqual([...new Set(report.findings.map(f => f.ruleId))].sort(), [...spec.rules].sort());
    const { scanRepository } = await github();
    const prefix = 'https://raw.githubusercontent.com/example/demo/' + commit + '/' + target + '/';
    const raw = new Map(files.map(f => [prefix + f.path.split('/').map(encodeURIComponent).join('/'), f.bytes]));
    const remote = await scanRepository('example/demo/tree/' + commit + '/' + target, {
      scan: browser().scanFiles,
      fetcher: async url => {
        if (url === api + '/git/commits/' + commit) return json({ sha: commit, tree: { sha: tree } });
        if (url === api + '/git/trees/' + tree + '?recursive=1') return json({ truncated: false,
          tree: [dir(target), ...files.map(f => blob(target + '/' + f.path, f.bytes.length))] });
        assert.ok(raw.has(url), url);
        return new Response(raw.get(url));
      }
    });
    for (const key of ['version', 'verdict', 'score', 'files', 'counts', 'findings']) {
      assert.deepEqual(report[key], actual[key]);
      assert.deepEqual(JSON.parse(JSON.stringify(remote.report[key])), actual[key]);
    }
  });
}

test('strict repo inputs support refs and scoped tree URLs', async () => {
  const { parseRepo } = await github();
  for (const prefix of ['', 'github.com/', 'https://github.com/']) {
    assert.deepEqual(parseRepo(prefix + 'a-1/demo_repo.git/'), { owner: 'a-1', repo: 'demo_repo', ref: undefined, folder: '' });
  }
  for (const [input, ref, folder] of [
    ['a/b?ref=release%2Fone', 'release/one', ''], ['a/b/tree/main/', 'main', ''],
    ['a/b/tree/main/docs/one%20two', 'main', 'docs/one two'],
    ['a/b/tree/feature/test/docs?ref=feature%2Ftest', 'feature/test', 'docs'],
    ['a/b/tree/feature%2Ftest', 'feature/test', ''], ['a/b?ref=' + commit, commit, '']
  ]) assert.deepEqual(parseRepo(input), { owner: 'a', repo: 'b', ref, folder });
  for (const bad of ['http://github.com/a/b', 'https://github.com.evil/a/b', 'https://github.com:443/a/b',
    'https://user' + '@github.com/a/b', 'a/..', 'a/%2f', 'a//b', '-a/b', 'a-/b', 'a--a/b', 'a/.git',
    'a/b/tree/../outside', 'a/b/tree/main/%2e%2e', 'a/b?ref=%', 'a/b?ref=a..b', 'a/b?ref=test#x',
    'a/b/tree/main/f?ref=wrong', 'a/b/issues/1', 'a/b/tree/main/?token=value', 'a/b/tree/main//',
    'a/b/tree/main/%00file', 'a/.git.git', 'a/b?ref=main%00', 'a/b/tree/main/f/%2E%2E/x',
    'a/b?ref=foo.lock', 'a/b?ref=%40%7Bx', 'a/b?ref=x%5Cy', 'a'.repeat(40) + '/b',
    'a/' + 'b'.repeat(101)]) assert.throws(() => parseRepo(bad), bad);
});

test('tree selection enforces subtree boundaries, entry modes and byte and count caps', async () => {
  const { selectTree } = await github();
  const mib = 1024 * 1024;
  const entries = [dir('demo'), blob('demo2/file'), blob('demo/.git/config'), blob('demo/node_modules/file'),
    { ...blob('demo/link'), mode: '120000' }, { path: 'demo/module', mode: '160000', type: 'commit' },
    { ...blob('demo/.repo-xray-ignore'), mode: '120000' }, blob('demo/large', 2 * mib + 1),
    blob('demo/.gitignore', 0), ...Array.from({ length: 5 }, (_, i) => blob('demo/' + i, 2 * mib))];
  const result = selectTree(entries, 'demo');
  assert.deepEqual(result.files.map(f => f.path), ['.gitignore', '0', '1', '2', '3']);
  assert.deepEqual(result.metadata, [{ path: '.repo-xray-ignore', marker: true }, { path: 'large', size: 2 * mib + 1 }]);
  assert.equal(result.omitted, 1);
  const many = selectTree(Array.from({ length: 402 }, (_, i) => blob('file' + i, 0)), '');
  assert.equal(many.files.length, 400);
  assert.equal(many.omitted, 2);
  assert.throws(() => selectTree(entries, 'missing'), /Folder not found/);
  assert.throws(() => selectTree([blob('one/../two')], ''), /invalid tree path/);
  assert.throws(() => selectTree([blob('file', -1)], ''), /size/);
});

test('GitHub adapter pins tree and concurrent raw reads, reports quota, progress and metadata findings', async () => {
  const { scanRepository, lineUrl } = await github();
  const calls = [], updates = [], quota = [];
  let active = 0, peak = 0;
  const paths = Array.from({ length: 8 }, (_, i) => 'sub/file #' + i);
  const fetcher = async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    if (url === api) return new Response(JSON.stringify({ default_branch: 'default', private: false, archived: true }),
      { headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '45', 'x-ratelimit-reset': '1800000000' } });
    if (url === api + '/commits?sha=release&per_page=1') return json([{ sha: commit, commit: { tree: { sha: tree } } }]);
    if (url === api + '/git/trees/' + tree + '?recursive=1') return json({ truncated: false,
      tree: [dir('sub'), blob('sub/huge', 3e6), blob('sub/.repo-xray-ignore', 1), ...paths.map(p => blob(p))] });
    assert.ok(url.startsWith('https://raw.githubusercontent.com/example/demo/' + commit + '/sub/'));
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    return new Response('x');
  };
  const result = await scanRepository('example/demo/tree/release/sub', { fetcher,
    onProgress: (...v) => updates.push(v), onQuota: v => quota.push(v) });
  assert.equal(peak, 6);
  assert.equal(result.sha, commit);
  assert.equal(result.archived, true);
  assert.deepEqual(result.report.findings.map(f => f.ruleId), ['oversized-file', 'repo-ignore-file']);
  assert.equal(result.report.filesScanned, 9);
  assert.equal(result.omitted, 0);
  assert.deepEqual(updates, Array.from({ length: 10 }, (_, i) => [i, 9]));
  assert.deepEqual(quota, [{ remaining: '45', reset: '1800000000', limit: '60' }]);
  assert.ok(calls.some(s => s.endsWith('file%20%230')));
  assert.equal(lineUrl(result.target, commit, 'file #0', 12), 'https://github.com/example/demo/blob/' + commit + '/sub/file%20%230#L12');
});

test('pinned ref uses two API calls; empty, truncated and mismatched reads cannot silently pass', async () => {
  const { scanRepository } = await github();
  async function scan(listing, body) {
    const calls = [];
    const result = await scanRepository('example/demo?ref=' + commit, { fetcher: async url => {
      calls.push(url);
      if (url === api + '/git/commits/' + commit) return json({ sha: commit, tree: { sha: tree } });
      if (url === api + '/git/trees/' + tree + '?recursive=1') return json(listing);
      assert.equal(url, 'https://raw.githubusercontent.com/example/demo/' + commit + '/file');
      return new Response(body);
    } });
    assert.equal(calls.length, 2);
    return result;
  }
  assert.equal((await scan({ tree: [], truncated: false })).report.filesScanned, 0);
  await assert.rejects(scan({ tree: [], truncated: true }), /truncated/);
  await assert.rejects(scan({ tree: [] }), /incomplete/);
  for (const body of ['xx', '']) await assert.rejects(scan({ tree: [blob('file')], truncated: false }, body), /size/);
  for (const bad of [{ sha: tree }, { sha: commit, tree: { sha: [tree] } }]) {
    await assert.rejects(scanRepository('example/demo?ref=' + commit, { fetcher: async () => json(bad) }), /commit/);
  }
});

test('GitHub adapter handles 403, 429, 404, private, network failure and deadline', async () => {
  const { scanRepository } = await github();
  const run = (fetcher, opts = {}) => scanRepository('example/demo', { fetcher, ...opts });
  for (const status of [403, 429, 404]) {
    let quota;
    await assert.rejects(run(async () => new Response(null, { status, headers: {
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } }), { onQuota: q => { quota = q; } }),
    status === 404 ? /public/ : /quota/);
    assert.equal(quota.remaining, '0');
    assert.equal(quota.reset, '1800000000');
  }
  await assert.rejects(run(async () => json({ private: true })), /public/);
  await assert.rejects(run(async () => new Response(null, { status: 409 })), /empty/);
  await assert.rejects(run(async () => { throw TypeError('network'); }), /connection/);
  await assert.rejects(run((url, { signal }) => new Promise((resolve, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason))), { timeout: 10 }), /timed out/);
});

test('download ceilings apply to actual raw requests and skipped large blobs remain visible', async () => {
  const { scanRepository } = await github();
  const mib = 1024 * 1024;
  const rawRoot = 'https://raw.githubusercontent.com/example/demo/' + commit + '/';
  for (const [count, size, allowed] of [[402, 0, 400], [5, 2 * mib, 4]]) {
    const listing = [blob('large', 2 * mib + 1), ...Array.from({ length: count }, (_, i) => blob('file' + i, size))];
    const bytes = new Uint8Array(size);
    const downloaded = [];
    const result = await scanRepository('example/demo?ref=' + commit, { fetcher: async url => {
      if (url === api + '/git/commits/' + commit) return json({ sha: commit, tree: { sha: tree } });
      if (url === api + '/git/trees/' + tree + '?recursive=1') return json({ truncated: false, tree: listing });
      assert.ok(url.startsWith(rawRoot));
      downloaded.push(url.slice(rawRoot.length));
      return new Response(bytes);
    } });
    assert.deepEqual(downloaded, Array.from({ length: allowed }, (_, i) => 'file' + i));
    assert.equal(result.omitted, count - allowed);
    assert.deepEqual(result.report.findings.map(f => [f.file, f.ruleId]), [['large', 'oversized-file']]);
  }
});

test('a failed raw fetch aborts siblings and a deadline also cancels scanning', async () => {
  const { scanRepository } = await github();
  let aborted = false, raw = 0;
  const fetcher = async (url, { signal }) => {
    if (url === api + '/git/commits/' + commit) return json({ sha: commit, tree: { sha: tree } });
    if (url === api + '/git/trees/' + tree + '?recursive=1') return json({ truncated: false, tree: [blob('a'), blob('b')] });
    if (++raw === 1) return new Promise((resolve, reject) => signal.addEventListener('abort', () => {
      aborted = true;
      reject(signal.reason);
    }));
    return new Response(null, { status: 404 });
  };
  const input = 'example/demo?ref=' + commit;
  await assert.rejects(scanRepository(input, { fetcher }), /unavailable/);
  assert.equal(aborted, true);
  let scanStarted = false;
  await assert.rejects(scanRepository(input, {
    timeout: 15,
    fetcher: async url => url.includes('/git/commits/') ? json({ sha: commit, tree: { sha: tree } }) : json({ truncated: false, tree: [] }),
    scan(entries, options, signal) {
      scanStarted = true;
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }
  }), /timed out/);
  assert.equal(scanStarted, true);
});

// A DOM recorder with the same distinction between text nodes and elements,
// without adding a browser dependency to the Node 18 test suite.
class TestElement {
  constructor(tag) { this.tag = tag; this.children = []; this.events = {}; }
  set textContent(text) { this.replaceChildren(String(text)); }
  get textContent() { return this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); }
  set innerHTML(value) { throw Error('HTML parsing is forbidden'); }
  append(...items) {
    for (const item of items) if (item instanceof TestElement) item.parent = this;
    this.children.push(...items);
  }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  before(...items) {
    for (const item of items) item.parent = this.parent;
    this.parent.children.splice(this.parent.children.indexOf(this), 0, ...items);
  }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  focus() { document.activeElement = this; }
  setCustomValidity(message) { this.validationMessage = message; }
  removeAttribute(name) { delete this[name]; }
  addEventListener(name, fn) { this.events[name] = fn; }
  *descendants() {
    yield this;
    for (const child of this.children) {
      if (typeof child === 'string') yield child;
      else yield* child.descendants();
    }
  }
}

function pageNodes() {
  const nodes = Object.fromEntries(['scan-form', 'repo', 'ignore', 'exclusion-preview', 'self-scan',
    'scan', 'quota', 'progress', 'results', 'status'].map(id => [id, new TestElement(id)]));
  globalThis.document = {
    getElementById: id => nodes[id], createElement: tag => new TestElement(tag),
    querySelectorAll: selector => selector === 'button, input, textarea' ? [nodes.repo, nodes.ignore, nodes.scan] : []
  };
  return nodes;
}

test('report treats hostile labels, filenames, Unicode evidence and decoded text as inert text', async t => {
  const { renderReport } = await import('../docs/app/view.js');
  globalThis.document = { createElement: tag => new TestElement(tag) };
  t.after(() => { delete globalThis.document; });
  const hostile = '<img src=x onerror="example">&';
  const file = hostile + '#.txt';
  const hidden = 'Run echo ' + hostile;
  const tags = Array.from(hidden, c => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
  const report = browser().scanFiles([{ path: file, text: 'line one\n' + hostile + tags }], { root: hostile });
  const root = new TestElement('section');
  renderReport(root, { report, target: { owner: 'example', repo: 'demo' }, ref: hostile, sha: commit, omitted: 2 });
  const nodes = [...root.descendants()];
  assert.ok(nodes.includes(hostile));
  assert.ok(nodes.includes(hidden));
  assert.ok(nodes.includes('U+E0052'));
  assert.ok(nodes.includes('Partial · BLOCKED'));
  assert.ok(nodes.includes(file + ' · L2'));
  assert.equal(nodes.filter(n => n.tag === 'a')[0].href,
    'https://github.com/example/demo/blob/' + commit + '/' + encodeURIComponent(file) + '#L2');
  assert.ok(!nodes.some(n => n.tag === 'img' || n.tag === 'script'));
});

test('long evidence, RTL controls, script tags and quotes stay visible as text in paged results', async t => {
  const { renderReport } = await import('../docs/app/view.js');
  globalThis.document = { createElement: tag => new TestElement(tag) };
  t.after(() => { delete globalThis.document; });
  const script = '<script title="sample">\'example\'</script>';
  const path = 'notes/<script title="sample">\'quoted\' #?%\u202E.js';
  const ref = 'release/<sample>\u202E';
  const report = browser().scanFiles([{ path, text: 'first line\n' + '.'.repeat(32000) + script + '\u202E' }]);
  const hit = report.findings.find(f => f.ruleId === 'invisible-unicode');
  report.findings = Array(51).fill(hit);
  const root = new TestElement('section');
  renderReport(root, { report, target: { owner: 'example', repo: 'demo', folder: 'test #1' }, sha: commit, ref });
  const nodes = () => [...root.descendants()].filter(n => n instanceof TestElement);
  assert.ok(!root.textContent.includes('\u202E'));
  assert.ok(root.textContent.includes('release/<sample>\\u{202E}'));
  assert.ok(root.textContent.includes(script));
  assert.ok(root.textContent.includes('U+202E'));
  const links = nodes().filter(n => n.tag === 'a');
  assert.equal(links.length, 50);
  const url = new URL(links[0].href);
  assert.equal(url.origin, 'https://github.com');
  assert.equal(url.pathname, '/example/demo/blob/' + commit + '/test%20%231/' + path.split('/').map(encodeURIComponent).join('/'));
  assert.equal(url.hash, '#L2');
  assert.ok(links[0].textContent.includes('\\u{202E}'));
  assert.ok(nodes().filter(n => n.tag === 'pre').every(n => n.textContent.length <= 200));
  const more = nodes().find(n => n.tag === 'button');
  more.events.click({ type: 'click' });
  assert.equal(document.activeElement.tag, 'article');
  assert.equal(nodes().filter(n => n.tag === 'a').length, 51);
  assert.ok(!nodes().some(n => ['script', 'img', 'button'].includes(n.tag)));
});

test('rendered line links require a valid repository, commit, relative path and positive line', async t => {
  const { renderReport } = await import('../docs/app/view.js');
  globalThis.document = { createElement: tag => new TestElement(tag) };
  t.after(() => { delete globalThis.document; });
  const target = { owner: 'example', repo: 'demo' };
  const report = browser().scanFiles([{ path: 'file.txt', text: '\u202E' }]);
  const [hit] = report.findings;
  for (const [location, sha, path, line] of [
    [target, commit, '../outside', 1], [target, commit, 'dir/../other', 1], [target, commit, '/absolute', 1],
    [target, commit, 'dir//file', 1], [target, commit, 'file', '1#other'], [target, commit, 'file', 0],
    [{ ...target, owner: 'bad/owner' }, commit, 'file', 1], [{ ...target, repo: '..' }, commit, 'file', 1],
    [{ ...target, folder: '../outside' }, commit, 'file', 1], [target, 'main', 'file', 1]
  ]) {
    report.findings = [{ ...hit, file: path, line }];
    const root = new TestElement('section');
    renderReport(root, { report, target: location, sha, ref: 'main' });
    assert.ok(root.textContent.includes(path + ' · L' + line));
    assert.ok(![...root.descendants()].some(n => n.tag === 'a'));
  }
});

test('Pages entry point sets restrictive policies and prefill consumes no quota', async t => {
  const base = path.resolve(__dirname, '../docs');
  const page = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)[1];
  const directives = Object.fromEntries(policy.split(';').map(d => d.trim().split(/\s+/)).map(([key, ...values]) => [key, values]));
  assert.deepEqual(directives['connect-src'], ['https://api.github.com', 'https://raw.githubusercontent.com']);
  for (const key of ['default-src', 'script-src', 'style-src', 'worker-src']) assert.deepEqual(directives[key], ["'self'"]);
  for (const key of ['base-uri', 'object-src', 'form-action', 'frame-src']) assert.deepEqual(directives[key], ["'none'"]);
  assert.deepEqual(directives['img-src'], ["'self'", 'data:']);
  assert.ok(page.includes('<meta name="referrer" content="no-referrer">'));
  assert.doesNotMatch(page, /unsafe-eval|unsafe-inline|(?:src|action)="https?:|(?:href|src)="(?:data|javascript):/i);
  assert.ok(fs.existsSync(path.join(base, '.nojekyll')));
  const nodes = pageNodes();
  const input = nodes.repo;
  const requests = t.mock.method(globalThis, 'fetch', () => assert.fail('Prefill fetched a URL'));
  globalThis.location = { search: '?repo=example%2Fdemo&ignore=fixtures,test' };
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  await import('../docs/app/page.js?test=prefill');
  assert.equal(input.value, 'example/demo');
  assert.equal(nodes.ignore.value, 'fixtures\ntest');
  assert.match(nodes['exclusion-preview'].textContent, /Partial scan.*"fixtures".*"test".*link set exclusions/);
  nodes.ignore.value = './fixtures/';
  nodes.ignore.events.input();
  assert.match(nodes['exclusion-preview'].textContent, /link set exclusions/);
  nodes.ignore.value = '../outside';
  nodes.ignore.events.input();
  assert.match(nodes.ignore.validationMessage, /relative/);
  nodes.ignore.value = 'custom';
  nodes.ignore.events.input();
  assert.equal(nodes.ignore.validationMessage, '');
  assert.doesNotMatch(nodes['exclusion-preview'].textContent, /link set/);
  globalThis.location.search = '?repo=example/demo&ref=feature%2Fone';
  await import('../docs/app/page.js?test=ref');
  assert.equal(input.value, 'example/demo?ref=feature%2Fone');
  assert.equal(nodes.ignore.value, '');
  nodes['self-scan'].events.click();
  assert.equal(input.value, 'Sameedev-bit/repo-xray');
  assert.equal(nodes.ignore.value, 'fixtures\ntest');
  assert.doesNotMatch(nodes['exclusion-preview'].textContent, /link set/);
  assert.equal(requests.mock.callCount(), 0);
  for (const value of ['', '%2Fabsolute', 'a%2F%2Fb', '%2e%2e%2Fbad', '%252e%252e%252fbad',
    'a,,b', 'a%0Ab', 'a%00b', '**%2F*.js', 'x'.repeat(4097)]) {
    globalThis.location.search = '?repo=example/demo&ignore=' + value;
    await import('../docs/app/page.js?invalid=' + value);
    assert.match(nodes.ignore.validationMessage, /relative/);
    assert.equal(nodes['exclusion-preview'].hidden, false);
    assert.match(nodes['exclusion-preview'].textContent, /link set exclusions/);
  }
  assert.equal(requests.mock.callCount(), 0);
});

test('the page fetches on submit, transfers files to the module worker and shows quota, progress and errors', async t => {
  const nodes = pageNodes();
  globalThis.location = { search: '?repo=example%2Fdemo&ignore=fixtures,missing' };
  let workers = 0, terminated = 0;
  globalThis.self = {};
  const previousWorker = globalThis.Worker;
  globalThis.Worker = class {
    constructor(url, options) {
      workers++;
      assert.equal(url.href, new URL('../docs/app/worker.js', require('node:url').pathToFileURL(__filename)).href);
      assert.equal(options.type, 'module');
    }
    postMessage(message, transfer) {
      const total = message.entries.length;
      assert.equal(nodes.status.textContent, total + ' of ' + total + ' files fetched · Checking patterns…');
      assert.equal(nodes.progress.value, total);
      assert.equal(nodes.repo.disabled, true);
      assert.deepEqual(transfer, message.entries.map(e => e.bytes.buffer));
      self.postMessage = data => this.onmessage({ data });
      self.onmessage({ data: structuredClone(message, { transfer }) });
    }
    terminate() { terminated++; }
  };
  t.after(() => {
    delete globalThis.document; delete globalThis.location; delete globalThis.self;
    if (previousWorker === undefined) delete globalThis.Worker; else globalThis.Worker = previousWorker;
  });
  const filename = 'README.md';
  const note = 'A short note.';
  const responses = new Map([
    [api, { private: false, default_branch: 'trunk' }],
    [api + '/commits?sha=trunk&per_page=1', [{ sha: commit, commit: { tree: { sha: tree } } }]],
    [api + '/git/trees/' + tree + '?recursive=1', { truncated: false, tree: [blob(filename, note.length), blob('fixtures/test.md', 3)] }]
  ]);
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (responses.has(url)) return new Response(JSON.stringify(responses.get(url)), { headers: { 'x-ratelimit-remaining': '30' } });
    if (url.endsWith('/fixtures/test.md')) {
      assert.equal(nodes.ignore.value, '', 'Excluded file was requested');
      return new Response('\u202E');
    }
    assert.equal(url, 'https://raw.githubusercontent.com/example/demo/' + commit + '/' + filename);
    return new Response(note);
  });
  await import('../docs/app/worker.js?test=submit');
  await import('../docs/app/page.js?test=submit');
  assert.equal(requests.mock.callCount(), 0);
  assert.equal(workers, 0);
  assert.equal(nodes.repo.value, 'example/demo');
  const submit = () => nodes['scan-form'].events.submit({ preventDefault() {} });
  await submit();
  assert.equal(requests.mock.callCount(), 4);
  assert.equal(workers, 1);
  assert.equal(terminated, 1);
  assert.match(nodes.quota.textContent, /30 of 60/);
  assert.match(nodes.results.textContent, /trunk/);
  assert.equal(nodes.status.textContent, 'Partial scan · CLEAN · 100/100');
  assert.match(nodes.results.textContent, /Caller exclusions \(2 paths\).*"fixtures".*"missing".*Repository ignore settings have no effect.*link set exclusions/);
  assert.match(nodes.results.textContent, /1 file not scanned.*fixtures\/test.md/);
  assert.match(nodes.results.textContent, /Partial · CLEAN/);
  let rescan;
  nodes['scan-form'].requestSubmit = () => { rescan = submit(); };
  nodes.repo.value = 'example/changed';
  const clear = [...nodes.results.descendants()].find(n => n.tag === 'button' && n.textContent === 'Clear exclusions and rescan');
  clear.events.click();
  await rescan;
  assert.equal(nodes.repo.value, 'example/demo');
  assert.equal(nodes.ignore.value, '');
  assert.equal(nodes['exclusion-preview'].hidden, true);
  assert.doesNotMatch(nodes.results.textContent, /Partial · |Caller exclusions|link set/);
  assert.match(nodes.results.textContent, /invisible-unicode/);
  assert.equal(requests.mock.callCount(), 9);
  for (const status of [403, 429]) {
    requests.mock.mockImplementation(async () => new Response(null, { status, headers: {
      'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } }));
    await submit();
    assert.match(nodes.status.textContent, /rate-limit/i);
    assert.match(nodes.quota.textContent, /0 of 60/);
    assert.ok(nodes.quota.textContent.includes(new Date(1800000000 * 1000).toLocaleString()));
    assert.equal(nodes.results.textContent, '');
    assert.equal(nodes.repo.disabled, false);
    assert.equal(nodes.progress.hidden, true);
    assert.equal(workers, 2);
  }
});

async function scanMockTree(files, options = {}, folder = '') {
  const raw = 'https://raw.githubusercontent.com/example/demo/' + commit + '/';
  const listing = Array.from(files, ([name, bytes]) => blob(name, bytes.length));
  if (folder) listing.push(dir(folder));
  const fetched = [];
  const { scanRepository } = await github();
  const result = await scanRepository('example/demo/tree/' + commit + (folder ? '/' + folder : ''), {
    scan: browser().scanFiles, ...options, fetcher: async url => {
      if (url === api + '/git/commits/' + commit) return json({ sha: commit, tree: { sha: tree } });
      if (url === api + '/git/trees/' + tree + '?recursive=1') return json({ truncated: false, tree: listing });
      assert.ok(url.startsWith(raw));
      const name = decodeURIComponent(url.slice(raw.length));
      assert.ok(files.has(name), name);
      fetched.push(name);
      return new Response(files.get(name));
    }
  });
  return { result, fetched };
}

test('CLI and browser share path validation before walking or fetching', async t => {
  const { exclusions } = browser();
  const { scanRepository } = await github();
  const args = ['./fixtures/', 'test\\unit', 'test/unit', 'file name.txt', 'a/./b'];
  const normalized = ['fixtures', 'test/unit', 'file name.txt', 'a/b'];
  const skip = exclusions(args);
  assert.deepEqual(Array.from(skip.paths), normalized);
  const r = cli(t, ['fixtures/clean-repo', '--json', ...args.flatMap(p => ['--ignore', p])]);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout).excluded, normalized);
  assert.equal(skip.matches('fixtures/readme'), true);
  assert.equal(skip.matches('fixtures-old/readme'), false);
  const fetcher = () => assert.fail('Invalid exclusions must fail before fetch');
  const maxPath = Array(16).fill('x'.repeat(255)).join('/') + '/';
  assert.equal(exclusions([maxPath]).paths[0], maxPath.slice(0, -1));
  assert.equal(exclusions(['a%20b']).matches('a b'), false);
  for (const value of ['', '.', '/', '../x', 'x/../y', 'a//b', 'a//', '/abs', 'C:/file', './D:foo', '\\\\host\\share',
    maxPath + 'x', 'é'.repeat(128), 'a/%2e%2E/b', '%252e%252e%255cout', '%2Fhidden', '**/*.js',
    'a?.js', '[ab]', '{a,b}', '!(keep)', '@(docs)', '!src']) {
    const invalid = cli(t, ['fixtures/clean-repo', '--ignore', value]);
    assert.equal(invalid.status, 2);
    const message = invalid.stderr.trim().replace(/^repo-xray: /, '');
    assert.match(message, /relative/);
    assert.throws(() => exclusions([value]), { message });
    await assert.rejects(scanRepository('example/demo', { ignore: [value], fetcher }), { message });
  }
  await assert.rejects(scanRepository('example/demo', { ignore: ['a\0b'], fetcher }), /relative/);
});

test('caller exclusions precede metadata and budgets and are relative to the selected folder', async t => {
  const { renderReport } = await import('../docs/app/view.js');
  globalThis.document = { createElement: tag => new TestElement(tag) };
  t.after(() => { delete globalThis.document; });
  const files = new Map(Array.from({ length: 402 }, (_, i) => ['project/skip/' + i, Buffer.alloc(0)]));
  files.set('project/skip/.repo-xray-ignore', Buffer.alloc(0));
  files.set('project/skip/big', Buffer.alloc(2 * 1024 * 1024 + 1));
  files.set('project/skip/<img>\u202E', Buffer.alloc(0));
  files.set('project/skip-too', Buffer.from('hello'));
  files.set('other/file', Buffer.alloc(0));
  const { result, fetched } = await scanMockTree(files, { ignore: ['skip/', 'skip/0'] }, 'project');
  assert.equal(result.excludedFiles.length, 405);
  assert.equal(result.omitted, 0);
  assert.deepEqual(fetched, ['project/skip-too']);
  assert.equal(result.report.findings.length, 0);
  const root = new TestElement('section');
  renderReport(root, result, { fromLink: true, clearAndRescan() {} });
  const nodes = [...root.descendants()];
  assert.ok(nodes.includes('405 files not scanned due to exclusions'));
  assert.ok(root.textContent.includes('skip/<img>\\u{202E}'));
  assert.ok(!nodes.some(n => n.tag === 'img'));
  const missing = await scanMockTree(new Map(), { ignore: ['absent'] });
  renderReport(root, missing.result, { clearAndRescan() {} });
  assert.match(root.textContent, /0 files not scanned/);
  assert.match(root.textContent, /Partial · CLEAN/);
});

test('repository suppression files cannot hide a finding in either CLI or web reports', async t => {
  const root = scratch(t);
  const files = new Map([['.repo-xray-ignore', Buffer.from('hidden.md')], ['hidden.md', Buffer.from('\u202E')]]);
  for (const [name, bytes] of files) fs.writeFileSync(path.join(root, name), bytes);
  const cliReport = JSON.parse(cli(t, [root, '--json']).stdout);
  const { result, fetched } = await scanMockTree(files);
  assert.deepEqual(fetched.sort(), ['.repo-xray-ignore', 'hidden.md']);
  assert.deepEqual(JSON.parse(JSON.stringify(result.report.findings)), cliReport.findings);
  assert.ok(cliReport.findings.some(f => f.file === 'hidden.md' && f.ruleId === 'invisible-unicode'));
  const marker = cliReport.findings.find(f => f.ruleId === 'repo-ignore-file');
  assert.match(marker.message, /intentionally ignored/);
  globalThis.document = { createElement: tag => new TestElement(tag) };
  t.after(() => { delete globalThis.document; });
  const report = new TestElement('section');
  (await import('../docs/app/view.js')).renderReport(report, result);
  assert.ok(report.textContent.includes(marker.message));
});

test('public working tree is BLOCKED in full and CLEAN with the self-scan exclusions in the browser VM', async t => {
  // Model the public tree using working copies of release files, including pending additions.
  const root = path.resolve(__dirname, '..');
  const inventory = capture(scratch(t), 'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.', ':(exclude)test/.scratch-*'], { cwd: root });
  assert.equal(inventory.status, 0, inventory.stderr);
  const files = new Map();
  for (const name of inventory.stdout.split('\0').filter(Boolean)) {
    const entry = path.join(root, name);
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isFile()) files.set(name, fs.readFileSync(entry));
  }
  const full = await scanMockTree(files);
  assert.equal(full.result.report.verdict, 'BLOCKED');
  assert.equal(full.result.report.score, 0);
  assert.equal(full.result.omitted, 0);
  const { result, fetched } = await scanMockTree(files, { ignore: ['fixtures', 'test'] });
  assert.equal(result.report.verdict, 'CLEAN');
  assert.equal(result.report.findings.length, 0);
  assert.equal(result.omitted, 0);
  const excluded = [...files.keys()].filter(name => /^(fixtures|test)\//.test(name));
  assert.deepEqual(result.excludedFiles.sort(), excluded.sort());
  assert.ok(result.excludedFiles.length > 0);
  assert.equal(fetched.length, files.size - excluded.length);
  assert.ok(!fetched.some(name => excluded.includes(name)));
});
