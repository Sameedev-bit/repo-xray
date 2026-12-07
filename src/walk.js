'use strict';
const fs = require('node:fs');
const path = require('node:path');

const { LIMIT, isMarker, exclusions, prefix } = require('./files');
const { headerLimit, isGguf } = require('./gguf');
const { inside, relative, verifyBoundary, directoryEntries, readRegular } = require('./local-files');

function localDirectory(target) {
  const requested = path.resolve(target);
  if (/^[\\/]{2}/.test(target) || /^[\\/]{2}/.test(requested)) throw Error('Target must be a local directory or a public GitHub URL');
  if (!fs.lstatSync(requested).isDirectory()) throw Error('Target must be a directory, not a symbolic link');
  const directory = fs.realpathSync(requested);
  if (/^[\\/]{2}/.test(directory)) throw Error('Target must resolve to a local directory');
  return directory;
}

function localContext(directory) {
  return { root: directory, isLocalAbsolute(candidate) {
    return path.relative(directory, candidate) !== '' && inside(directory, candidate);
  }, relativeLocalPath(candidate) {
    if (typeof candidate === 'string' && path.isAbsolute(candidate) && !/^[\\/]{2}/.test(candidate) && inside(directory, candidate)) {
      return relative(directory, candidate) || '.';
    }
  } };
}

function* walk(root, ignores = [], budget, metadataOnly = false, checkout) {
  const skip = Array.isArray(ignores) ? exclusions(ignores) : ignores;
  let modelHeaders = 4;
  function* visitEntry(dir, parent, entry) {
    const name = entry.name;
    const relPath = parent ? parent + '/' + name : name;
    if (name.toLowerCase() === 'node_modules' || skip.matches(relPath)) return;
    const absPath = path.join(dir, name);
    if (name.toLowerCase() === '.git') {
      checkout?.(absPath);
      return;
    }
    const marker = isMarker(relPath);
    if (marker) yield { relPath, absPath, marker, text: '', size: 0 };
    if (entry.isSymbolicLink()) {
      if (metadataOnly) yield { relPath, stat: fs.lstatSync(absPath, { bigint: true }) };
      return;
    }
    if (entry.isDirectory()) {
      if (budget?.remaining === 0) { budget.partial = true; return; }
      yield* visit(absPath, relPath);
      return;
    }
    if (!entry.isFile()) return;
    verifyBoundary(root, dir);
    if (metadataOnly) {
      const stat = fs.lstatSync(absPath, { bigint: true });
      if (stat.isFile()) yield { relPath, stat };
      return;
    }
    const original = fs.lstatSync(absPath);
    if (!original.isFile()) return;
    const size = original.size;
    const executable = process.platform !== 'win32' && (original.mode & 0o111) !== 0;
    if (size > LIMIT) {
      let bytes;
      if (modelHeaders > 0 && isGguf(relPath)) {
        modelHeaders--;
        bytes = readRegular(root, absPath, original, headerLimit);
      }
      yield { relPath, absPath, size, bytes, executable };
      return;
    }
    yield { relPath, absPath, size, bytes: readRegular(root, absPath, original), executable };
  }
  function* visit(dir, parent) {
    verifyBoundary(root, dir);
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

module.exports = { walk, prefix, localDirectory, localContext };
