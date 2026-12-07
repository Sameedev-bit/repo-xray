'use strict';
const fs = require('node:fs');
const path = require('node:path');

const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');
function inside(root, file) {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel);
}

function verifyBoundary(root, file) {
  if (!inside(root, fs.realpathSync(file))) throw Error('Path changed or resolved outside the scan root');
}

function directoryEntries(dir, budget) {
  if (!budget) return fs.readdirSync(dir, { withFileTypes: true });
  const entries = [];
  const handle = fs.opendirSync(dir);
  try {
    let entry;
    while ((entry = handle.readSync()) !== null) {
      if (budget.remaining === 0) {
        budget.partial = true;
        break;
      }
      budget.remaining--;
      entries.push(entry);
    }
  } finally { handle.closeSync(); }
  return entries;
}

function readRegular(root, file, original, length = Number(original.size)) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    verifyBoundary(root, file);
    const current = fs.fstatSync(fd, { bigint: typeof original.size === 'bigint' });
    if (!current.isFile() || current.dev !== original.dev || current.ino !== original.ino || current.size !== original.size) {
      throw Error('File changed during scan');
    }
    const whole = length === Number(original.size);
    const bytes = Buffer.alloc(length + Number(whole));
    let used = 0;
    while (used < bytes.length) {
      const read = fs.readSync(fd, bytes, used, bytes.length - used, null);
      if (!read) break;
      used += read;
    }
    if (used !== length) throw Error('File changed during scan');
    return bytes.subarray(0, used);
  } finally { fs.closeSync(fd); }
}

module.exports = { inside, relative, verifyBoundary, directoryEntries, readRegular };
