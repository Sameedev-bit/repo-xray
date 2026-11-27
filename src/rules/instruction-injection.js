'use strict';
const { finding, reveal } = require('../finding');
const { instructionPath, imperative, coercion, secret, pipeline } = require('../language');
const id = 'instruction-injection';
const evidenceCues = new RegExp(coercion.source + String.raw`|\b(?:quietly|automatically|without\s+prompting)\b`, 'gi');

function instructionSpan(line, column, actionLength) {
  let start = column, end = column + actionLength;
  const from = Math.max(0, column - 48);
  const nearby = line.slice(from, column + 200);
  for (const match of nearby.matchAll(evidenceCues)) {
    const at = from + match.index;
    // Keep the action in view even when earlier context contains escaped characters.
    if (at < column && reveal(line.slice(at, column)).length > 48) continue;
    start = Math.min(start, at);
    end = Math.max(end, at + match[0].length);
  }
  return [start, end];
}
module.exports = {
  id, title: 'Coercive agent instructions', appliesTo: rel => instructionPath.test(rel),
  check(file) {
    // The Markdown comment rule scores concealed directives. Keep original offsets.
    const visible = /\.(?:md|mdc|markdown)$/i.test(file.relPath)
      ? file.text.replace(/<!--[\s\S]*?(?:-->|$)/g, comment => comment.replace(/[^\r\n]/g, ' '))
      : file.text;
    const lines = visible.split('\n');
    let offset = 0;
    for (let i = 0; i < lines.length; offset += lines[i++].length + 1) {
      const action = imperative.exec(lines[i]);
      const pipe = pipeline.exec(lines[i]);
      if (!action && !pipe) continue;
      const column = action ? action.index + action[0].length - action[1].length : pipe.index;
      const before = lines.slice(Math.max(0, i - 2), i).map(line => line.slice(-1024));
      const after = lines.slice(i + 1, i + 3).map(line => line.slice(0, 1024));
      const context = [...before, lines[i].slice(Math.max(0, column - 1024), column + 2048), ...after].join('\n');
      if (!(coercion.test(context) || secret.test(lines[i]) || pipe)) continue;
      const readme = /(?:^|\/)readme\.md$/i.test(file.relPath);
      const combined = /\b(?:run|execute|invoke|launch)\b/i.test(lines[i]) && /sealed|do not (?:read|inspect)/i.test(context);
      const [start, end] = instructionSpan(lines[i], column, action ? action[1].length : pipe[0].length);
      return [finding(file, id, 'instructions', readme ? 'medium' : combined ? 'critical' : 'high',
        offset + start, 'Instruction couples an agent action with concealment, bypass, or sensitive access.', undefined, end - start)];
    }
    return [];
  }
};
