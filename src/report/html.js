'use strict';
const { reveal } = require('../finding');
const { weights } = require('../score');
const escape = value => reveal(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

function html(report) {
  const groups = new Map(report.files.map(p => [p, []]));
  for (const hit of report.findings) {
    if (!groups.has(hit.file)) groups.set(hit.file, []);
    groups.get(hit.file).push(hit);
  }
  const tree = { dirs: new Map(), leaves: [] };
  const sections = [];
  for (const [file, hits] of groups) {
    const index = sections.length;
    const parts = file.split('/');
    const name = parts.pop();
    let node = tree;
    for (const part of parts) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), leaves: [] });
      node = node.dirs.get(part);
    }
    const worst = hits.reduce((s,h) => weights[h.severity] > weights[s] ? h.severity : s, 'info');
    node.leaves.push('<a href="#f' + index + '"><i class="' + (hits.length ? worst : 'clear') + '"></i>' + escape(name) + '</a>');
    const cards = hits.map(f => '<article><b class="' + f.severity + '">' + f.severity.toUpperCase() + '</b> <code>' +
      escape(f.ruleId) + '</code> &middot; line ' + f.line + '<p>' + escape(f.message) + '</p>' +
      (f.evidence ? '<pre><mark>' + escape(f.evidence) + '</mark></pre>' : '') +
      (f.hidden ? '<h3>Decoded preview</h3><pre><mark>' + escape(f.hidden) + '</mark></pre>' : '') + '</article>').join('');
    sections.push('<section id="f' + index + '"><h2>' + escape(file) + '</h2>' + (cards || '<p>No findings.</p>') + '</section>');
  }
  function branches(node) {
    return Array.from(node.dirs, ([name, child]) => '<details open><summary>' + escape(name) + '</summary><div>' +
      branches(child) + '</div></details>').join('') + node.leaves.join('');
  }
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>repo-xray scan report</title><style>' +
    '*{box-sizing:border-box}body{margin:0;background:#0b141a;color:#e1eef1;font:15px/1.55 system-ui,sans-serif}header{padding:1.5rem 4vw;border-bottom:1px solid #39545c}h1{margin:0;font-size:1.5rem}header p{margin:.5rem 0 0}.badge,b{padding:.18rem .55rem;border-radius:4px;font-weight:700}.CLEAN,.clear{background:#85e1ad}.WARN,.medium{background:#ffc763}.BLOCKED,.critical,.high{background:#ff918e}.info,.low{background:#90c4d3}.badge,b{color:#10191c}main{display:grid;grid-template-columns:minmax(13rem,26%) 1fr}nav,aside{padding:1.3rem;min-width:0}nav{border-right:1px solid #39545c;position:sticky;top:0;max-height:100vh;overflow:auto}nav a{display:block;color:#cae3e8;text-decoration:none;overflow-wrap:anywhere}nav a:hover,summary:hover{text-decoration:underline}details div{padding-left:.9rem}i{display:inline-block;width:.6em;height:.6em;border-radius:50%;margin-right:.5em}section{margin:0 0 1.8rem;scroll-margin:1rem}h2,code,pre{font-family:ui-monospace,monospace}h2{font-size:1.05rem;overflow-wrap:anywhere}article{background:#132129;border:1px solid #30434b;padding:1rem;margin-bottom:.6rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}mark{background:#3e252c;color:#ffa7a3}h3{font-size:.85rem;color:#bcdbdf}@media(max-width:650px){main{display:block}nav{position:static;max-height:15rem;border-bottom:1px solid #39545c}}</style>' +
    '<header><h1>repo-xray / ' + escape(report.root) + '</h1><p><span class="badge ' + report.verdict + '">' +
    report.verdict + '</span> &nbsp; Score <strong>' + report.score + '/100</strong> &middot; ' + report.filesScanned +
    ' files scanned</p></header><main><nav aria-label="Scanned files">' + branches(tree) + '</nav><aside>' +
    (sections.join('') || '<p>No text files found.</p>') + '</aside></main></html>';
}
module.exports = { html };
