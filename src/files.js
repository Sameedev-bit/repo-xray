'use strict';
const LIMIT = 2 * 1024 * 1024;
const invalidPrefix = 'Ignore paths must name a literal relative file or directory without parent or empty segments, control characters or glob patterns.';
const encoder = new TextEncoder();

function literalPrefix(value) {
  if (/[\x00-\x1f\x7f]/.test(value)) throw Error(invalidPrefix);
  // A single trailing separator names a directory. Accept ./ as in the CLI.
  const parts = value.replace(/\\/g, '/').replace(/\/$/, '').split('/');
  const path = parts.filter(part => part !== '.').join('/');
  if (!path.trim() || parts.includes('') || parts.includes('..') || /^[A-Za-z]:/.test(path) ||
      /[*?[\]{}]|(?:^|\/)!|[!+@]\(/.test(path)) throw Error(invalidPrefix);
  return path;
}

function prefix(value) {
  if (typeof value !== 'string') throw Error(invalidPrefix);
  if (value.length > 4096 || encoder.encode(value).length > 4096 ||
      value.split(/[\\/]/).some(part => encoder.encode(part).length > 255)) {
    throw Error('Ignore paths must be relative and fit within 4096 UTF-8 bytes, with at most 255 bytes per component.');
  }
  const path = literalPrefix(value);
  // Inspect URL-escaped ASCII syntax even if a shared link encoded it repeatedly.
  // Match the original literal spelling so a percent escape cannot change the target.
  let spelling = value;
  while (/%[\da-f]{2}/i.test(spelling)) {
    spelling = spelling.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    literalPrefix(spelling);
  }
  return path;
}

function exclusions(values = [], normalize = prefix) {
  const paths = [...new Set(values.map(normalize))];
  return { paths, matches: path => paths.some(p => path === p || path.startsWith(p + '/')) };
}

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

module.exports = { LIMIT, isMarker, decodeText, prefix, exclusions };
