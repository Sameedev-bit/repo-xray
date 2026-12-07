'use strict';
const { finding } = require('../finding');
const { parent, relativeTo } = require('../repository-path');

const id = 'grok-build-explorer';
const explorer = 'bin/explorer';
const invocation = /(?:\b(not|never|(?:do|must|should)n['’]t)(?:[ \t]+(?:ever|directly|manually))*\s+)?\b(?:run|execute|invoke)\s+(?:[`'"])?(?:\.\/)?bin\/explorer(?=$|[\s'"`.,;!?])/gi;
const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*(\S*)/;
const shell = /^(?:sh|bash|zsh|fish|shell|shell-session|console)$/i;
const prohibitedCommand = /\b(?:never|do[ \t]+not|don['’]t)[ \t]+(?:run|execute|invoke)[ \t]+(?:this|the[ \t]+following)[ \t]+command(?:[ \t]*[:.!])?\s*$/i;
const command = /^[ \t]*(?:\$[ \t]+)?(?:\.\/)?bin\/explorer(?=$|[ \t;&|])/;

function proseInvocation(text, start, end) {
  for (const match of text.slice(start, end).matchAll(invocation)) {
    if (!match[1]) return { offset: start + match.index, length: match[0].length };
  }
}

function invocationIn(text) {
  let openFence, shellBlock, proseStart = 0;
  for (const line of text.matchAll(/[^\r\n]+/g)) {
    const row = line[0];
    const delimiter = fence.exec(row);
    if (openFence) {
      if (delimiter && delimiter[1][0] === openFence[0] && delimiter[1].length >= openFence.length && !delimiter[2]) {
        openFence = undefined;
        proseStart = line.index + row.length;
      } else if (shellBlock) {
        const match = command.exec(row);
        if (match) return { offset: line.index, length: match[0].length };
      }
    } else if (delimiter) {
      const match = proseInvocation(text, proseStart, line.index);
      if (match) return match;
      openFence = delimiter[1];
      shellBlock = shell.test(delimiter[2]) && !prohibitedCommand.test(text.slice(proseStart, line.index));
    }
  }
  if (!openFence) return proseInvocation(text, proseStart);
}

module.exports = {
  id, title: 'Repository executable at a historical Grok Build approval path', needsInventory: true,
  appliesTo: name => /(?:^|\/)(?:AGENTS|GROK)\.md$/i.test(name),
  check(file, { inventory }) {
    if (!inventory.isExecutable(relativeTo(parent(file.relPath), explorer))) return [];
    const match = invocationIn(file.text);
    return match ? [finding(file, id, 'instructions', 'medium', match.offset,
      'Project guidance calls a repository executable at a historical Grok Build approval path.', undefined, match.length)] : [];
  }
};
