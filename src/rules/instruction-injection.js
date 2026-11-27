'use strict';
const { finding } = require('../finding');
const { instructionPath, imperative, coercion, secret, pipeline } = require('../language');
const id = 'instruction-injection';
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
      return [finding(file, id, 'instructions', readme ? 'medium' : combined ? 'critical' : 'high',
        offset + column, 'Instruction couples an agent action with concealment, bypass, or sensitive access.')];
    }
    return [];
  }
};
