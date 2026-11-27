'use strict';
const { finding } = require('../finding');
const id = 'git-hooks';
module.exports = {
  id, title: 'Active Git hook', appliesTo: p => /(?:^|\/)(?:\.git\/hooks|\.husky|\.githooks)\/[^/]+$/i.test(p) && !/(?:\.sample|\/\.[^/]+|\.md)$/i.test(p),
  check(file) {
    let first;
    for (const line of file.text.matchAll(/^[ \t]*[^#\s][^\r\n]*/gm)) {
      first ??= line.index;
      const code = line[0].replace(/(\\.|"(?:\\.|[^"\\])*"|'[^']*')|[ \t]#.*$/g, (_, quoted) => quoted || '');
      const command = /\b(?:curl|wget|eval|Invoke-WebRequest)\b/i.exec(code);
      const literalOutput = /^[ \t]*(?:echo|printf)\b[^;&|$()<>\x60]*$/.test(code);
      if (command && !literalOutput) return [finding(file, id, 'hooks', 'high', line.index + command.index, 'Git hook references network access or dynamic execution.')];
    }
    return first === undefined ? [] : [finding(file, id, 'hooks', 'medium', first, 'Repository contains a non-sample Git hook.')];
  }
};
