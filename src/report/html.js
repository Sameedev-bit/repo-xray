'use strict';
const { reveal } = require('../finding');
const { describeExclusions } = require('./exclusions');
const { weights } = require('../score');

const levels = Object.keys(weights);
const meanings = ['Immediate execution or concealed directive','Elevated risk','Review configuration or content','Limited signal','Scan information'];
const escape = value => reveal(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

function excerpt(hit) {
  const { evidence, evidenceSpan = [0, 0], glyphs = [] } = hit;
  const [start, end] = evidenceSpan;
  function fragment(from, to) {
    let result = '', cursor = from;
    for (const pos of glyphs) {
      if (pos < from || pos >= to) continue;
      const token = /^\\u\{([\dA-F]+)\}/.exec(evidence.slice(pos));
      if (!token) continue;
      result += escape(evidence.slice(cursor, pos)) + `<span class="glyph" title="${token[0]}">U+${token[1]}</span>`;
      cursor = pos + token[0].length;
    }
    return result + escape(evidence.slice(cursor, to));
  }
  return fragment(0, start) + (end > start ? '<mark>' + fragment(start, end) + '</mark>' : '') + fragment(end, evidence.length);
}

function card(hit, index) {
  return `<article class="file${index}"><header><code>${escape(hit.ruleId)}</code><span>${escape(hit.file)} · L${escape(hit.line)}</span></header>
<p>${escape(hit.message)}</p>${hit.evidence ? `<pre><small>${escape(hit.line)}</small><samp>${excerpt(hit)}</samp></pre>` : ''}
${hit.hidden ? `<details class="decoded" open><summary>Decoded preview</summary><pre>${escape(hit.hidden)}</pre></details>` : ''}</article>`;
}

function html(report) {
  const files = new Map();
  function add(file) {
    if (!files.has(file)) files.set(file, { index:files.size, hits:[] });
    return files.get(file);
  }
  for (const file of report.files) add(file);
  const cards = new Map(levels.map(level => [level, []]));
  for (const hit of report.findings) {
    const item = add(hit.file);
    item.hits.push(hit);
    cards.get(hit.severity)?.push(card(hit, item.index));
  }
  const tree = { dirs:new Map(), leaves:[] };
  const filters = [];
  for (const [file, { index, hits }] of files) {
    const parts = file.split('/');
    const name = parts.pop();
    let dir = tree;
    for (const part of parts) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { dirs:new Map(), leaves:[] });
      dir = dir.dirs.get(part);
    }
    const present = new Set(hits.map(h => h.severity));
    const tone = levels.find(l => present.has(l)) || 'clear';
    dir.leaves.push(`<a id="f${index}" class="file ${tone}" href="#f${index}" title="${escape(file)}"><i></i><span>${escape(name)}</span><small>${hits.length}</small></a>`);
    if (hits.length) {
      const scope = `main:has(#f${index}:target)`;
      filters.push(`${scope} .file${index}{display:block}`,
        `${[...present].filter(l => levels.includes(l)).map(l => scope + ' .group.' + l).join(',')}{display:block}`);
    }
  }
  function branches(dir) {
    return Array.from(dir.dirs, ([name, child]) =>
      `<details open><summary>${escape(name)}</summary><div class="branch">${branches(child)}</div></details>`).join('') + dir.leaves.join('');
  }
  const verdict = ['BLOCKED','WARN','CLEAN'].includes(report.verdict) ? report.verdict : 'WARN';
  const score = Math.min(100, Math.max(0, Number(report.score) || 0));
  const groups = levels.filter(s => cards.get(s).length).map(s =>
    `<details open class="group ${s}"><summary><i></i>${s}<span>${cards.get(s).length} total</span></summary>${cards.get(s).join('')}</details>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(report.root)} · repo-xray</title><style>${styles}
main:has(.file:target) :is(.group,article){display:none}
${filters.join('\n')}
</style></head><body><div class="wrap">
<header class="mast"><b><span class="reticle" aria-hidden="true"></span>repo-xray</b><span>Repository scan report</span></header>
<section class="film ${verdict}" aria-label="Scan summary"><div class="subject"><span class="eyebrow">Repository</span><h1>${escape(report.root)}</h1>
<div class="verdict"><i></i>${report.partial ? 'Partial · ' : ''}${verdict}</div>
${report.excluded?.length ? '<p>' + escape(describeExclusions(report.excluded)) + '</p>' : ''}
${(report.limitations || []).map(text => '<p>' + escape(text) + '</p>').join('')}</div>
<div class="instrument"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ticks" cx="60" cy="60" r="56"/><circle class="track" cx="60" cy="60" r="48"/><circle class="arc" cx="60" cy="60" r="48" pathLength="100" stroke-dasharray="${score} 100"/></svg>
<div><strong>${score}</strong><span>/100</span></div></div></section>
<div class="metrics"><b>${escape(report.filesScanned)} text ${report.filesScanned === 1 ? 'file' : 'files'} scanned</b>${levels.map(s => `<span class="chip ${s}"><i></i>${Number(report.counts[s]) || 0} ${s}</span>`).join('')}</div>
<main><nav aria-label="Scanned files"><div class="navhead"><h2>File tree</h2><a href="#all">Show all</a></div><div class="tree">${branches(tree) || 'No files to display.'}</div></nav>
<section class="results" id="all"><h2>Findings</h2>${groups || '<p class="empty">No findings in this scan.</p>'}${groups ? '<p class="empty filtered">No findings in this file.</p>' : ''}</section></main>
<section class="legend" aria-label="Severity legend">${levels.map((s,i) => `<div class="${s}"><b><i></i>${s}</b><span>${meanings[i]}</span></div>`).join('')}</section>
<footer>repo-xray <span>Static analysis · Offline report</span></footer></div></body></html>`;
}
const styles = `
*{box-sizing:border-box}html{color-scheme:dark;background:#081019;color:#e2f0f3;font:15px/1.5 system-ui,sans-serif}
body{margin:0;background:radial-gradient(ellipse at 70% 0%,#102335,transparent 60%)}.wrap{max-width:1520px;margin:auto;padding:0 clamp(18px,4vw,64px)}
:root{--cyan:#73e6ee;--muted:#a1b7c3;--border:#29414e;--mono:ui-monospace,Consolas,monospace}
.critical,.BLOCKED{--tone:#ff858d}.high{--tone:#ffac79}.medium,.WARN{--tone:#f2cc73}.low{--tone:#94c2ef}.info{--tone:#9aaebb}.CLEAN,.clear{--tone:#81dfb2}
.mast,footer,.navhead,article header{display:flex;align-items:center;justify-content:space-between;gap:12px}
.mast{padding:14px 0;color:var(--muted);font:12px var(--mono)}.mast b{display:flex;align-items:center;gap:12px;font:bold 20px var(--mono);color:#edfcff;letter-spacing:-1px}
.reticle{width:25px;height:25px;border:1px solid var(--cyan);border-radius:50%;background:linear-gradient(90deg,transparent 47%,var(--cyan) 48% 52%,transparent 53%),linear-gradient(transparent 47%,var(--cyan) 48% 52%,transparent 53%);box-shadow:inset 0 0 9px #5de1ea44}
.film{isolation:isolate;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:18px;padding:14px clamp(20px,4vw,60px);border:1px solid #396271;border-radius:8px 8px 0 0;
background-color:#0e212c;background-image:linear-gradient(#73e6ee0c 1px,transparent 1px),linear-gradient(90deg,#73e6ee0c 1px,transparent 1px),radial-gradient(ellipse at 80% 90%,#124051,transparent 58%);background-size:20px 20px,20px 20px,auto}
.film:after{content:"";position:absolute;inset:0 0 auto;height:1px;background:#79effd55;box-shadow:0 -6px 28px 4px #64dcee17;animation:scan 11s linear infinite;pointer-events:none;z-index:-1}
@keyframes scan{from{top:0}to{top:100%}}@media(prefers-reduced-motion:reduce){.film:after{animation:none}}
.subject{min-width:0}.eyebrow,.verdict,.metrics,.chip,.group>summary,.legend b,footer,.navhead a{font-family:var(--mono)}
.eyebrow{text-transform:uppercase;letter-spacing:.14em;color:var(--cyan);font-size:11px}h1{margin:4px 0 10px;font-size:clamp(24px,3.2vw,50px);letter-spacing:-.045em;line-height:1.12;overflow-wrap:anywhere}
.verdict{display:flex;align-items:center;gap:12px;font-weight:800;font-size:clamp(22px,2.3vw,34px);color:var(--tone);letter-spacing:.06em}i{display:inline-block;width:8px;height:8px;flex:none;border-radius:50%;background:var(--tone)}.verdict i{box-shadow:0 0 14px var(--tone)}
.instrument{flex:none;position:relative;width:clamp(108px,11vw,144px);aspect-ratio:1;color:var(--tone)}svg{display:block;width:100%;fill:none}circle{stroke-width:4}.ticks{stroke:#55818b;stroke-width:3;stroke-dasharray:1 5}.track{stroke:#2b454f}.arc{stroke:currentColor;transform:rotate(-90deg);transform-origin:center}
.instrument div{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font:13px var(--mono);color:var(--muted)}.instrument strong{font:bold clamp(30px,4vw,57px)/1 var(--mono);color:var(--tone)}
.metrics{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 20px;background:#10202b;border:1px solid var(--border);border-top:0;border-radius:0 0 8px 8px;font-size:12px}.metrics b{margin-right:auto}.chip{display:inline-flex;align-items:center;gap:7px;padding:3px 9px;border:1px solid var(--border);border-radius:20px}
main{display:grid;grid-template-columns:minmax(205px,24%) minmax(0,1fr);gap:clamp(20px,3vw,44px);margin:18px 0 20px;align-items:start}nav{overflow:auto;max-height:75vh;padding:16px;background:#0c1822;border:1px solid var(--border);border-radius:6px}
h2{font-size:20px;letter-spacing:-.025em;margin:0 0 10px}.navhead{border-bottom:1px solid var(--border);padding-bottom:10px;margin-bottom:10px}.navhead h2{margin:0;font-size:17px}a{color:var(--cyan)}.navhead a{font-size:12px}
.tree{font:13px/1.6 var(--mono)}.tree summary{color:#cbdee5;padding:4px}.branch{padding-left:11px;margin-left:7px;border-left:1px solid var(--border)}summary{cursor:pointer}.file{display:flex;align-items:center;gap:8px;padding:4px 6px;text-decoration:none;color:var(--tone);border-radius:3px;overflow-wrap:anywhere}.file.clear{color:#b2c3cb}.file small{margin-left:auto;color:var(--muted)}.file:hover,.file:target{background:#193242}.file:target{outline:1px solid #57969e}
.group{margin:0 0 8px}.group>summary{padding:7px 0;color:var(--tone);text-transform:uppercase;letter-spacing:.09em;font-size:12px;font-weight:bold}.group>summary i{margin:0 8px 1px 4px}.group>summary span{color:var(--muted);font-weight:400;margin-left:12px;text-transform:none;letter-spacing:0}
article{margin:4px 0 8px;padding:11px 16px;background:#10212c;border:1px solid var(--border);border-left:3px solid var(--tone);border-radius:4px;break-inside:avoid}article header{flex-wrap:wrap;font:12px var(--mono);overflow-wrap:anywhere;color:var(--muted)}article code{color:var(--tone);font-weight:bold}article p{margin:6px 0 8px;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;padding:8px 12px;background:#08151e;border-radius:3px;font:13px/1.6 var(--mono);color:#bfd1da}article>pre{display:flex;gap:12px}pre small{color:#89a5b6;border-right:1px solid var(--border);padding-right:10px}mark{background:#523039;color:#ffe4dd;border-radius:2px}.glyph{display:inline-block;color:#ffe4e7;background:#742e43;padding:1px 5px;margin:2px;border-radius:3px;font:bold 13px/1.5 var(--mono)}.decoded{margin-top:10px;padding-left:10px;border-left:2px solid var(--cyan)}.decoded summary{color:var(--cyan);font-weight:600;font-size:14px}.decoded pre{margin-top:4px;color:#edfcff;font-size:15px}
.empty{color:var(--muted)}.filtered{display:none}main:has(.clear:target) .filtered{display:block}.legend{display:flex;gap:18px 30px;flex-wrap:wrap;border-top:1px solid var(--border);padding:12px 0}.legend b{display:flex;align-items:center;gap:8px;color:var(--tone);font-size:12px}.legend span{font-size:12px;color:var(--muted)}footer{padding:10px 0 16px;border-top:1px solid var(--border);color:var(--muted);font-size:11px}
@media(max-width:700px){main{grid-template-columns:1fr}nav{max-height:235px}.metrics b{flex-basis:100%}.film{padding:20px 14px}article{padding:12px}}
@media print{html{color-scheme:light;background:white;color:#10212c}body,.film,.metrics,article,pre{background:white;color:#10212c}.wrap{padding:0}.film:after,nav,.navhead{display:none}main{display:block}.group::details-content,.decoded::details-content{content-visibility:visible}.legend span,article header,footer,.eyebrow,.instrument div{color:#374750}.verdict,.instrument strong,.group>summary,article code,.legend b{color:#263942}mark{color:black;text-decoration:underline}.glyph{color:#551327;border:1px solid}.mast{padding:8px 0}.mast b{color:#17232a}}
`;
module.exports = { html };
