'use strict';
const { finding } = require('../finding');
const id = 'obfuscated-js';
function entropy(token) {
  const freq = new Map();
  for (const char of token) freq.set(char, (freq.get(char) || 0) + 1);
  let bits = 0;
  for (const n of freq.values()) { const p = n / token.length; bits -= p * Math.log2(p); }
  return bits;
}
module.exports = {
  id, title: 'Obscured JavaScript', appliesTo: p => /\.(?:[mc]?js|jsx)$/i.test(p),
  check(file) {
    const text = file.text;
    const dynamic = /\b(?:eval|new\s+Function)\s*\(/.exec(text);
    const decode = /\batob\s*\(|\bBuffer\.from\s*\([^)\n]{0,1024},\s*['"](?:base64|hex)['"]\s*\)/.exec(text);
    const rotation = /\brot13\s*\(|\bcharCodeAt\([^\n)]{0,128}\)[^;\n]{0,80}\+\s*13\b/i.exec(text);
    const hex = /(?:\\x[\da-f]{2}){16,}|['"][\da-f]{128,}['"]/i.exec(text);
    let signal = dynamic || rotation || hex;
    if (!signal && text.length >= 8192) {
      for (const line of text.matchAll(/[^\r\n]+/g)) {
        if (line[0].length >= 8192) { signal = line; break; }
      }
    }
    if (!signal) {
      for (const match of text.matchAll(/[A-Za-z0-9+/=]{128,}/g)) {
        if (entropy(match[0].slice(0, 2048)) >= 5.3) { signal = match; break; }
      }
    }
    if (!signal && !decode) return [];
    // Require a connection between the operations. Bundles often contain both independently.
    const nested = /\b(?:eval|new\s+Function|rot13)\s*\(\s*(?:atob|Buffer\.from)\s*\(|\b(?:atob|Buffer\.from)\s*\(\s*rot13\s*\(/i;
    const assigned = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:atob|Buffer\.from)\s*\([^;\n]{0,1024}\)\s*;?\s*(?:eval|new\s+Function|rot13)\s*\(\s*\1\s*\)/i;
    const severe = decode && (dynamic || rotation) && (nested.exec(text) || assigned.exec(text));
    return [finding(file, id, 'obfuscation', severe ? 'high' : dynamic || hex || rotation ? 'medium' : 'low',
      (severe || signal || decode).index, severe ? 'Decoding combined with dynamic execution or string rotation.' : 'Review dynamic code, encoded data, or unusually dense JavaScript.')];
  }
};
