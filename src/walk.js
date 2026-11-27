'use strict';
const fs = require('node:fs');
const path = require('node:path');

const LIMIT = 2 * 1024 * 1024;
const ignoreMarker = /^(?:\.?repo[-_.]?xray[-_.]?(?:ignore|allowlist)(?:\..*)?|\.repo[-_.]?xray(?:rc|\.ya?ml|\.json|\.toml)|(?:ignore|allowlist)(?:\..*)?)$/i;
function isMarker(rel) {
  const name = path.posix.basename(rel);
  return ignoreMarker.test(name) && (/repo[-_.]?xray/i.test(name) || /(?:^|\/)\.repo-xray\//i.test(rel));
}
function prefix(value) {
  const input = value.replace(/\\/g, '/');
  const p = path.posix.normalize(input).replace(/\/$/, '');
  if (!p || p === '.' || input.split('/').includes('..') || /^(?:\/|[A-Za-z]:)/.test(p)) {
    throw Error('Ignore paths must name a relative file or directory');
  }
  return p;
}

function localDirectory(target) {
  const requested = path.resolve(target);
  if (/^[\\/]{2}/.test(target) || /^[\\/]{2}/.test(requested)) throw Error('Target must be a local directory or a public GitHub URL');
  if (!fs.lstatSync(requested).isDirectory()) throw Error('Target must be a directory, not a symbolic link');
  const directory = fs.realpathSync(requested);
  if (/^[\\/]{2}/.test(directory)) throw Error('Target must resolve to a local directory');
  return directory;
}

// Hook walks also cap directory enumeration, including a single very wide directory.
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

function* walk(root, ignores = [], budget, metadataOnly = false) {
  const skip = ignores.map(prefix);
  function verifyBoundary(candidate) {
    const relative = path.relative(root, fs.realpathSync(candidate));
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw Error('Path changed or resolved outside the scan root');
    }
  }
  function* visitEntry(dir, parent, entry) {
    const name = entry.name;
    const relPath = parent ? parent + '/' + name : name;
    if (name.toLowerCase() === 'node_modules' || skip.some(p => relPath === p || relPath.startsWith(p + '/'))) return;
    if (path.posix.basename(parent).toLowerCase() === '.git' && name !== 'hooks') return;
    const absPath = path.join(dir, name);
    const marker = isMarker(relPath);
    if (marker) yield { relPath, absPath, marker, text: '', size: 0 };
    if (entry.isSymbolicLink()) return;
    if (entry.isDirectory()) {
      if (budget?.remaining === 0) { budget.partial = true; return; }
      yield* visit(absPath, relPath);
      return;
    }
    if (!entry.isFile() || name === '.git') return;
    verifyBoundary(dir);
    if (metadataOnly) {
      const stat = fs.lstatSync(absPath, { bigint: true });
      if (stat.isFile()) yield { relPath, stat };
      return;
    }
    const original = fs.lstatSync(absPath);
    if (!original.isFile()) return;
    const size = original.size;
    if (size > LIMIT) {
      yield { relPath, absPath, size, oversized: true, text: '' };
      return;
    }
    const fd = fs.openSync(absPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    try {
      verifyBoundary(absPath);
      const current = fs.fstatSync(fd);
      if (!current.isFile() || current.dev !== original.dev || current.ino !== original.ino) throw Error('File changed during scan');
      const buffer = Buffer.alloc(size + 1);
      let used = 0;
      while (used < buffer.length) {
        const n = fs.readSync(fd, buffer, used, buffer.length - used, null);
        if (!n) break;
        used += n;
      }
      if (used !== size) throw Error('File changed during scan');
      const bytes = buffer.subarray(0, used);
      let text;
      if (bytes[0] === 255 && bytes[1] === 254) text = bytes.subarray(2).toString('utf16le');
      else if (bytes[0] === 254 && bytes[1] === 255) text = new TextDecoder('utf-16be').decode(bytes);
      else if (!bytes.includes(0)) text = bytes.toString('utf8');
      if (text !== undefined) yield { relPath, absPath, size, text };
    } finally { fs.closeSync(fd); }
  }
  function* visit(dir, parent) {
    verifyBoundary(dir);
    const entries = directoryEntries(dir, budget).sort((a,b) => a.name < b.name ? -1 : 1);
    for (const entry of entries) {
      try { yield* visitEntry(dir, parent, entry); }
      catch (error) {
        if (!budget) throw error;
        // A hook can still report other files when one entry disappears or cannot be read.
        budget.partial = true;
      }
    }
  }
  yield* visit(root, '');
}

module.exports = { walk, prefix, localDirectory };
