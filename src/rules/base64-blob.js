'use strict';
const { finding } = require('../finding');
const id = 'base64-blob';
// Read complete bytes from standard or URL-safe sextets, including unpadded text.
const sextets = new Uint8Array(128);
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
for (let i = 0; i < alphabet.length; i++) sextets[alphabet.charCodeAt(i)] = i;
sextets[45] = 62;
sextets[95] = 63;
function decode(encoded) {
  const end = encoded.indexOf('=');
  const length = end < 0 ? encoded.length : end;
  const bytes = new Uint8Array(Math.floor(length * 6 / 8));
  let value = 0, bits = 0, used = 0;
  for (let i = 0; i < length; i++) {
    value = (value << 6) | sextets[encoded.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[used++] = value >>> bits;
    }
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

module.exports = {
  id, title: 'Encoded command or URL', appliesTo: () => true,
  check(file) {
    for (const m of file.text.matchAll(/[A-Za-z0-9+/_-]{20,}={0,2}/g)) {
      const decoded = decode(m[0]);
      const action = /https?:\/\/[a-z0-9]|\b(?:echo|curl|wget|powershell|bash|sh|node|python|cmd)\s+[-\w"'./]/i.exec(decoded);
      if (action) {
        const preview = decoded.slice(Math.max(0, action.index - 48), action.index + 400);
        return [finding(file, id, 'obfuscation', 'medium', m.index, 'Base64 data contains a command or URL.', preview, m[0].length)];
      }
    }
    return [];
  }
};
