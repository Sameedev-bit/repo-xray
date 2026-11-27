'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { finding } = require('../src/finding');
const { html } = require('../src/report/html');
const { scan } = require('../src');

test('long evidence preserves whole code points and complete escapes around the marked span', () => {
  for (const char of ['\u200b','\u{e0061}','\u{1f680}']) {
    const file = { relPath:'example.txt', text:'context ' + char.repeat(99) + 'matched ' + char.repeat(99) };
    const hit = finding(file,'example','unicode','high',file.text.indexOf('matched'),'Example.',undefined,7);
    assert.ok(hit.evidence.length <= 200);
    assert.equal(hit.evidence.slice(...hit.evidenceSpan),'matched');
    assert.doesNotMatch(hit.evidence.replace(/\\u\{[0-9A-F]+\}/g,''),/\\|[\uD800-\uDFFF]/u);
    if (char.length === 1) assert.ok(hit.glyphs.length);
  }
});

test('report separates evidence context from matches and labels only real invisible characters', () => {
  const report = scan('fixtures/startup-hook-script');
  let page = html(report);
  assert.match(page, /&quot;<mark>node scripts\/setup\.js &gt; \/dev\/null 2&gt;&amp;1<\/mark>&quot;/);
  const file = {relPath:'demo',text:'literal \\u{200B} and invisible \u200b'};
  report.findings = [finding(file,'demo','unicode','high',file.text.length - 1,'Example.')];
  page = html(report);
  assert.match(page, /literal \\u\{200B\} and invisible <mark><span class="glyph" title="\\u\{200B\}">U\+200B<\/span><\/mark>/);
  assert.match(page, /prefers-reduced-motion/);
  assert.match(page, /@media print/);
  assert.doesNotMatch(page, /<(?:script|iframe|link|img)\b/);
});
