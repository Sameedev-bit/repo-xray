'use strict';
// node:test runs these suites in this process, including on hosts that restrict worker pipes.
for (const name of require('node:fs').readdirSync(__dirname).filter(n => n.endsWith('.test.js')).sort()) {
  require('./' + name);
}
