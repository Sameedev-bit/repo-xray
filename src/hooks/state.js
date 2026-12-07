'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { walk } = require('../walk');
const { exclusions } = require('../files');
const { gitInspection } = require('../git-metadata');
const { inside } = require('../local-files');
const { version } = require('../../package.json');

const entryLimit = 4000;
const newBudget = () => ({ remaining: entryLimit, partial: false });
const hash = value => createHash('sha256').update(value).digest('hex');

function fingerprint(root) {
  const budget = newBudget();
  const digest = createHash('sha256').update('hook-state-v2\0' + version);
  function observe({ relPath, stat }) {
    // Include ctime and inode so a same-size rewrite with restored mtime invalidates trust.
    digest.update(JSON.stringify([relPath, ...(stat
      ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.mode, stat.nlink].map(String) : ['marker'])]));
  }
  const skip = exclusions();
  const git = gitInspection(root, skip, budget, observe);
  for (const entry of walk(root, skip, budget, true, git.checkout)) observe(entry);
  const { limitations } = git.finish();
  return budget.partial || limitations.length ? null : digest.digest('hex');
}

function privateEntry(stat) {
  return !process.getuid || (stat.uid === process.getuid() && (stat.mode & 0o077) === 0);
}

function stateDir(base, roots) {
  if (!path.isAbsolute(base) || /^[\\/]{2}/.test(base)) throw Error('State directory must be local and absolute.');
  const parent = fs.realpathSync(base);
  if (/^[\\/]{2}/.test(parent)) throw Error('State directory must resolve locally.');
  const name = 'repo-xray-' + (process.getuid?.() ?? 'user');
  const dir = path.join(parent, name);
  // Check both the configured path and its destination before creating or reading state.
  for (const root of roots) {
    if (inside(root, path.join(base, name)) || inside(root, dir)) {
      throw Error('State directory overlaps the workspace.');
    }
  }
  if (process.getuid) {
    const volume = path.parse(parent).root;
    const owners = new Set([0, process.getuid(), fs.statSync(volume).uid]);
    for (let ancestor = parent; ; ancestor = path.dirname(ancestor)) {
      const stat = fs.statSync(ancestor);
      if (!owners.has(stat.uid) || ((stat.mode & 0o022) && !(stat.mode & 0o1000))) {
        throw Error('Unsafe state directory parent.');
      }
      if (ancestor === volume) break;
    }
  }
  try { fs.mkdirSync(dir, { mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || !privateEntry(stat)) throw Error('Unsafe state directory.');
  return dir;
}

function stateFile(root, roots, kind) {
  // Trust is shared with a manual CLI invocation outside the plugin environment.
  const name = hash(root) + '.' + kind;
  const pluginData = process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA;
  if (kind === 'scan' && pluginData) {
    try { return path.join(stateDir(pluginData, roots), name); }
    catch { /* Use private temporary storage if the host has no usable plugin data directory. */ }
  }
  return path.join(stateDir(os.tmpdir(), roots), name);
}

function read(file) {
  let fd;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || !privateEntry(stat) || stat.size > 4096) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const current = fs.fstatSync(fd);
    if (!current.isFile() || current.nlink !== 1 || !privateEntry(current) ||
        current.ino !== stat.ino || current.dev !== stat.dev || current.size !== stat.size) return null;
    const bytes = Buffer.alloc(current.size + 1);
    if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== current.size) return null;
    return JSON.parse(bytes.toString('utf8', 0, current.size));
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function save(file, value) {
  const temp = file + '.' + randomUUID();
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, JSON.stringify(value)); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
  }
  finally { fs.rmSync(temp, { force: true }); }
}

function isTrusted(root, roots, fingerprint) {
  if (read(stateFile(root, roots, 'trust')) === fingerprint) return true;
  const key = process.env.REPO_XRAY_SESSION;
  return process.env.REPO_XRAY_ALLOW === '1' && /^[a-f0-9]{64}$/.test(key || '') &&
    read(stateFile(root, roots, 'session')) === hash(fingerprint + key);
}

function grant(root, fingerprint, session) {
  if (session) {
    const key = randomBytes(32).toString('hex');
    save(stateFile(root, [root], 'session'), hash(fingerprint + key));
    return key;
  }
  save(stateFile(root, [root], 'trust'), fingerprint);
}

module.exports = { fingerprint, newBudget, stateFile, read, save, isTrusted, grant };
