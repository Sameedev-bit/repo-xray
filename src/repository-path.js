'use strict';
const parent = name => name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '.';

function relativeTo(dir, name) {
  if (typeof name !== 'string' || !name || /^(?:[\\/~$%]|[a-z]:)|[\x00-\x1f\x7f]/i.test(name)) return;
  const parts = dir === '.' ? [] : dir.split('/');
  for (const part of name.split(/[\\/]/)) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/') || '.';
}

function fileInventory(paths, executables) {
  let sorted;
  return {
    has: name => paths.has(name),
    isExecutable: name => executables.has(name),
    *under(dir) {
      sorted ||= [...paths].sort();
      const prefix = dir === '.' ? '' : dir + '/';
      let first = 0, end = sorted.length;
      while (first < end) {
        const middle = Math.floor((first + end) / 2);
        if (sorted[middle] < prefix) first = middle + 1;
        else end = middle;
      }
      for (let i = first; i < sorted.length && sorted[i].startsWith(prefix); i++) yield sorted[i];
    }
  };
}

module.exports = { parent, relativeTo, fileInventory };
