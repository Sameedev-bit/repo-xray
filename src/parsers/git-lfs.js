'use strict';
const { configEntries, runsLfs, idLfs } = require('../git-config');
const { fieldFinding } = require('../finding');

module.exports = {
  id: idLfs, title: 'Git LFS helper program', appliesTo: p => /(?:^|\/)\.lfsconfig$/i.test(p),
  check(file) {
    const hits = [];
    for (const field of configEntries(file.text)) {
      if (runsLfs(field)) hits.push(fieldFinding(file, idLfs, 'config', 'high', field.offset,
        'Git LFS configuration declares a helper program.', field.section + '.' + field.key));
    }
    return hits;
  }
};
