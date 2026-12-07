'use strict';

const strings = /"(?:\\.|[^"\\])*"|'[^']*'/g;
const part = /"(?:\\.|[^"\\])*"|'[^']*'|[\w-]+/g;
function keys(value) {
  return (value.match(part) || []).map(k => k.replace(/^(['"])(.*)\1$/, '$2')).join('.');
}
function literal(quoted) {
  if (quoted.startsWith('"')) {
    try { return JSON.parse(quoted); } catch { /* Keep unrecognized TOML escapes literal. */ }
  }
  return quoted.slice(1, -1);
}
function valueOf(raw) {
  if (raw.startsWith('"""') || raw.startsWith("'''")) return raw.slice(3, -3);
  const values = (raw.match(strings) || []).map(literal);
  return raw.startsWith('[') ? values : values[0];
}
// Read the assignment forms used by the workspace config rules.
function* tomlFields(text) {
  let section = '', offset = 0;
  const lines = text.split('\n');
  const strip = raw => raw.replace(/"(?:\\.|[^"\\])*"|'[^']*'|#.*$/g, t => t.startsWith('#') ? '' : t).trim();
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], at = offset;
    offset += raw.length + 1;
    const line = strip(raw);
    if (line.startsWith('[') && line.endsWith(']')) { section = keys(line); yield { section }; continue; }
    const equals = line.indexOf('=');
    if (equals < 1) continue;
    const key = [section, keys(line.slice(0, equals))].filter(Boolean).join('.');
    let rawValue = line.slice(equals + 1).trim();
    const triple = /^("""|''')/.exec(rawValue);
    if (triple) {
      const parts = [rawValue.slice(3)];
      while (!parts.at(-1).includes(triple[1]) && i + 1 < lines.length) {
        parts.push(lines[++i]);
        offset += lines[i].length + 1;
      }
      rawValue = triple[1] + parts.join('\n').split(triple[1])[0] + triple[1];
    } else if (rawValue.startsWith('[')) {
      const parts = [rawValue];
      while (!parts.at(-1).endsWith(']') && i + 1 < lines.length) {
        parts.push(strip(lines[++i]));
        offset += lines[i].length + 1;
      }
      rawValue = parts.join(' ');
    }
    yield { key, rawValue, value: valueOf(rawValue), offset: at };
  }

}

module.exports = { tomlFields, valueOf, strings };
