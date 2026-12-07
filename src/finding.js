'use strict';

const controls = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;
function reveal(value) {
  return String(value).replace(controls, ch => '\\u{' + ch.codePointAt(0).toString(16).toUpperCase() + '}');
}

const lineCache = new WeakMap();
function lineAt(file, offset) {
  let starts = lineCache.get(file);
  if (!starts) {
    starts = [0];
    for (let i = file.text.indexOf('\n'); i >= 0; i = file.text.indexOf('\n', i + 1)) starts.push(i + 1);
    lineCache.set(file, starts);
  }
  let lo = 0, hi = starts.length;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (starts[mid] > offset) hi = mid;
    else lo = mid;
  }
  return { line: lo + 1, start: starts[lo], end: starts[lo + 1] ?? file.text.length };
}

function finding(file, ruleId, category, severity, offset, message, hidden, length) {
  const { line, start, end: lineEnd } = lineAt(file, offset);
  // Bound the encoded prefix as well as the source window, so an invisible
  // prefix cannot consume the space needed for the matched text.
  let from = offset;
  let prefixLength = 0;
  while (from > start && prefixLength < 48) {
    let prev = from - 1;
    if (prev > start && /[\uDC00-\uDFFF]/.test(file.text[prev]) && /[\uD800-\uDBFF]/.test(file.text[prev - 1])) prev--;
    prefixLength += reveal(file.text.slice(prev, from)).length;
    from = prev;
  }
  const end = Math.min(lineEnd, from + 202);
  const matchLength = length ?? (/^[\w.-]+/u.exec(file.text.slice(offset, offset + 200))?.[0].length || 1);
  let evidence = '', markedEnd = prefixLength;
  const glyphs = [];
  for (let pos = from; pos < end;) {
    const ch = String.fromCodePoint(file.text.codePointAt(pos));
    if (ch === '\r' || ch === '\n') break;
    const token = reveal(ch);
    if (evidence.length + token.length > 200) break;
    if (ch !== token) glyphs.push(evidence.length);
    evidence += token;
    if (pos < offset + matchLength) markedEnd = evidence.length;
    pos += ch.length;
  }
  return { ruleId, severity, file: file.relPath, line,
    column: offset - start + 1, message, evidence, evidenceSpan: [prefixLength, markedEnd], category,
    ...(glyphs.length ? { glyphs } : {}),
    ...(hidden ? { hidden: hidden.slice(0, 512).replace(/[\uD800-\uDBFF]$/, '') } : {}) };
}

function fieldFinding(file, ruleId, category, severity, offset, message, field = '') {
  const { line, start } = lineAt(file, offset);
  const evidence = reveal(field).slice(0, 200);
  return { ruleId, severity, file: file.relPath, line, column: offset - start + 1,
    message, evidence, evidenceSpan: [0, evidence.length], category };
}

module.exports = { finding, fieldFinding, reveal };
