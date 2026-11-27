'use strict';
const { reveal } = require('../finding');

function describeExclusions(paths) {
  const count = paths.length + (paths.length === 1 ? ' path' : ' paths');
  return 'Caller exclusions (' + count + ') · ' + paths.map(p => JSON.stringify(reveal(p))).join(', ') +
    '. Repository ignore settings have no effect.';
}

module.exports = { describeExclusions };
