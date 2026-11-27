'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Discover trusted scanner modules in the same order for local scans and the web build.
module.exports = function rulePaths() {
  return ['rules', 'parsers'].flatMap(dir => fs.readdirSync(path.join(__dirname, dir))
    .filter(name => name.endsWith('.js')).sort().map(name => dir + '/' + name));
};
