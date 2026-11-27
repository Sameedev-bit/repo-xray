'use strict';
const LIMIT = 2 * 1024 * 1024;
const ignoreMarker = /^(?:\.?repo[-_.]?xray[-_.]?(?:ignore|allowlist)(?:\..*)?|\.repo[-_.]?xray(?:rc|\.ya?ml|\.json|\.toml)|(?:ignore|allowlist)(?:\..*)?)$/i;
function isMarker(rel) {
  const name = rel.split('/').pop();
  return ignoreMarker.test(name) && (/repo[-_.]?xray/i.test(name) || /(?:^|\/)\.repo-xray\//i.test(rel));
}

function decodeText(bytes) {
  // Keep a UTF-8 BOM visible to the Unicode rule, as in the local walker.
  if (bytes[0] === 255 && bytes[1] === 254) {
    // The local scanner preserves UTF-16LE code units, including lone surrogates.
    // Decode in chunks to bound the argument count for a 2 MiB file.
    let text = '';
    const units = [];
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      units.push(bytes[i] | (bytes[i + 1] << 8));
      if (units.length === 8192) {
        text += String.fromCharCode(...units);
        units.length = 0;
      }
    }
    return text + String.fromCharCode(...units);
  }
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes);
  if (!bytes.includes(0)) return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

module.exports = { LIMIT, isMarker, decodeText };
