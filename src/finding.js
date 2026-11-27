'use strict';

const controls = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;
function reveal(value) {
  return String(value).replace(controls, ch => '\\u{' + ch.codePointAt(0).toString(16).toUpperCase() + '}');
}

const lineCache = new WeakMap();
function finding(file, ruleId, category, severity, offset, message, hidden) {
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
  const start = starts[lo];
  const from = Math.max(start, offset - 48);
  const evidence = reveal(file.text.slice(from, from + 200).split(/\r?\n/, 1)[0]).slice(0, 200);
  return { ruleId, severity, file: file.relPath, line: lo + 1,
    column: offset - start + 1, message, evidence, category,
    ...(hidden ? { hidden: hidden.slice(0, 512) } : {}) };
}

module.exports = { finding, reveal };
