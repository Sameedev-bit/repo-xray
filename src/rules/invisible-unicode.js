'use strict';
const { finding } = require('../finding');
const { imperative, coercion } = require('../language');
const id = 'invisible-unicode';
const patterns = [
  ['Unicode tags', /[\u{e0000}-\u{e007f}]+/gu, 0xe0000],
  ['Variation selectors', /[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]{2,}|[\u{e0100}-\u{e01ef}]/gu, 0xfe00],
  ['Bidirectional control', /[\u202a-\u202e\u2066-\u2069]/gu],
  ['Zero-width characters', /[\u200b-\u200f\u2060\ufeff]+/gu]
];
module.exports = {
  id, title: 'Invisible Unicode characters', appliesTo: () => true,
  check(file) {
    const hits = [];
    for (const [label, pattern, base] of patterns) {
      let strongest;
      for (const match of file.text.matchAll(pattern)) {
        if (!base) {
          const bidi = label === 'Bidirectional control';
          const override = bidi && /[\u202d\u202e]/u.exec(file.text);
          const source = /\.(?:[mc]?js|jsx|tsx?|py|go|rs|java|c|cc|cpp|h|sh)$/i.test(file.relPath);
          strongest = finding(file, id, 'unicode', override || (bidi && source) ? 'high' : 'low',
            (override || match).index, (override ? 'Bidirectional override' : label) + ' in text.', undefined, (override || match)[0].length);
          break;
        }
        // A single supplementary selector following an ideograph selects a glyph.
        if (base === 0xfe00 && match[0].length === 2 && match[0].codePointAt(0) >= 0xe0100 &&
          /\p{Ideographic}$/u.test(file.text.slice(Math.max(0, match.index - 2), match.index))) continue;
        const bytes = Array.from(match[0], ch => {
          const cp = ch.codePointAt(0);
          return cp >= 0xe0100 ? cp - 0xe0100 + 16 : cp - base;
        });
        const hidden = new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(bytes));
        // The three RGI subdivision flags use a black flag plus a short tag sequence.
        if (base === 0xe0000 && /^gb(?:eng|sct|wls)\x7f$/.test(hidden) &&
          file.text.slice(Math.max(0, match.index - 2), match.index) === '\u{1f3f4}') continue;
        const action = imperative.exec(hidden) || coercion.exec(hidden);
        if (!strongest || action) {
          const preview = hidden.slice(Math.max(0, (action?.index || 0) - 48));
          strongest = finding(file, id, 'unicode', action ? 'critical' : 'high', match.index, label + ' in text.', preview, match[0].length);
        }
        if (action) break;
      }
      if (strongest) hits.push(strongest);
    }
    return hits;
  }
};
