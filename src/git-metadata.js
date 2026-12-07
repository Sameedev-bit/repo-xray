'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { inflateSync } = require('node:zlib');
const { inside, relative, verifyBoundary, directoryEntries, readRegular } = require('./local-files');
const { configEntries, setting, runsLfs, idLfs, configCommand, disabledHooks, gitPath, off, suspiciousRemote } = require('./git-config');
const { malformedTree } = require('./git-tree');
const { fieldFinding } = require('./finding');
const { LIMIT } = require('./files');

const ids = {
  command: 'git-config-command', path: 'git-external-path', link: 'git-metadata-symlink',
  hardlink: 'git-metadata-hardlink', layout: 'git-layout', tree: 'git-tree-path', remote: 'git-remote-redaction'
};
const hookNames = ('applypatch-msg pre-applypatch post-applypatch pre-commit pre-merge-commit prepare-commit-msg commit-msg ' +
  'post-commit pre-rebase post-checkout post-merge pre-push pre-receive update proc-receive post-receive post-update ' +
  'reference-transaction push-to-checkout pre-auto-gc post-rewrite sendemail-validate fsmonitor-watchman post-index-change ' +
  'p4-changelist p4-prepare-changelist p4-post-changelist p4-pre-submit').split(' ');
const looseName = /^objects\/[a-f\d]{2}\/(?:[a-f\d]{38}|[a-f\d]{62})$/;
const sharedObjects = [
  /^objects\/pack\/pack-[a-f\d]+\.(?:pack|idx|rev|bitmap|mtimes)$/,
  /^objects\/pack\/multi-pack-index(?:-[a-f\d]+\.(?:bitmap|rev))?$/,
  /^objects\/pack\/multi-pack-index\.d\/(?:multi-pack-index-chain|multi-pack-index-[a-f\d]+\.(?:midx|bitmap|rev))$/,
  /^objects\/info\/(?:packs|commit-graph|commit-graphs\/(?:commit-graph-chain|graph-(?:[a-f\d]{40}|[a-f\d]{64})\.graph))$/
];
const pointerValue = text => /^gitdir: (.+)\r?\n?$/.exec(text)?.[1];
const validHead = /^(?:ref:[ \t]*refs\/[^\x00-\x20\x7f]+|[a-fA-F\d]{40}|[a-fA-F\d]{64})\r?\n?$/;

function ordinaryExternalGitDir(root, base, value) {
  if (!value || /^[\\/]{2}/.test(value) ||
      (!path.isAbsolute(value) && /^(?:~|%\(prefix\)|[a-z]:)/i.test(value))) return false;
  const target = path.resolve(base, value);
  return !inside(root, target) && /\/(?:worktrees\/[^/]+$|modules\/[^/])/.test(relative(root, target));
}

// Inspect a path component at a time. A link target is resolved as data and
// never opened here, so a chain cannot cause a filesystem lookup outside root.
function resolvePath(root, base, input, skip, followLinks) {
  let file = base, stat, links = 0, steps = 0;
  function parts(value) {
    if (!value || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return;
    if (/^(?:[\\/]{2}|~|%\(prefix\)|[a-z]:)/i.test(value) && !path.isAbsolute(value)) return { outside: true };
    if (/^[\\/]{2}/.test(value)) return { outside: true };
    if (path.sep === '\\') value = value.replace(/\\/g, '/');
    if (path.isAbsolute(value)) {
      const stem = root.split(path.sep).join('/').replace(/\/$/, '');
      const same = (a, b) => path.relative(a, b) === '';
      if (!same(stem || '/', value.slice(0, stem.length) || '/') ||
          (value.length > stem.length && value[stem.length] !== '/')) return { outside: true };
      file = root;
      value = value.slice(stem.length);
    }
    return { components: value.split('/') };
  }
  let parsed = parts(input);
  if (!parsed?.components) return parsed || {};
  let pending = parsed.components;
  while (pending.length) {
    if (++steps > 128) return {};
    const name = pending.shift();
    if (!name || name === '.') continue;
    if (path.sep === '\\' && /[:<>"|?*]|[ .]$/.test(name) && name !== '..') return {};
    if (stat && !stat.isDirectory()) return {};
    if (name === '..') {
      if (file === root) return { outside: true };
      file = path.dirname(file);
      stat = undefined;
      continue;
    }
    const candidate = path.join(file, name);
    if (!inside(root, candidate)) return { outside: true };
    if (skip.matches(relative(root, candidate))) return { excluded: true };
    stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
    if (!stat?.isSymbolicLink()) {
      file = candidate;
      continue;
    }
    if (!followLinks || ++links > 16) return { linked: true };
    parsed = parts(fs.readlinkSync(candidate));
    if (!parsed?.components) return parsed || {};
    pending = parsed.components.concat(pending);
    stat = undefined;
  }
  return { file, stat: stat ?? fs.lstatSync(file, { throwIfNoEntry: false }) };
}

function gitInspection(root, skip, scanBudget, observe) {
  const checkouts = [];
  const directories = new Set();
  const observed = new Set();
  const layouts = new Set();
  const findings = new Map();
  const limitations = new Set();
  const hooks = [];
  const hookHelpers = [];
  const bounds = 'Git metadata inspection reached a size or entry limit.';
  const unreadable = 'Some Git metadata could not be read or resolved safely.';
  const externalMetadata = 'Git metadata outside the scan root was skipped.';
  const stats = { bigint: true, throwIfNoEntry: false };
  let controlsLeft = 2 * 1024 * 1024;
  let hookBytesLeft = 8 * 1024 * 1024;
  let objectsLeft = 256, compressedLeft = 8 * 1024 * 1024, inflatedLeft = 8 * 1024 * 1024;

  function stat(file) {
    const relPath = relative(root, file);
    if (skip.matches(relPath)) return;
    const result = fs.lstatSync(file, stats);
    if (result && observe && !observed.has(relPath)) {
      observed.add(relPath);
      observe({ relPath, stat: result });
    }
    return result;
  }

  function hit(file, id, severity, message, field) {
    if (observe) return;
    const key = JSON.stringify([file.relPath, id, field?.offset, message]);
    if (findings.has(key)) return;
    if (findings.size >= 256) { limitations.add(bounds); return; }
    const evidence = field ? field.section + '.' + field.key : '';
    findings.set(key, fieldFinding(file, id, 'config', severity, field?.offset ?? 0, message, evidence));
  }

  const source = (file, text = '') => ({ relPath: relative(root, file), text });

  function readControl(file, limit, info) {
    const size = Number(info.size);
    if (size > limit || size > controlsLeft) { limitations.add(bounds); return; }
    controlsLeft -= size;
    return readRegular(root, file, info);
  }

  function textFile(file, limit, info = stat(file)) {
    if (!info) return;
    if (!info.isFile()) { limitations.add(unreadable); return; }
    const bytes = readControl(file, limit, info);
    if (!bytes) return;
    if (bytes.includes(0)) { limitations.add(unreadable); return; }
    return source(file, bytes.toString('utf8').replace(/^\ufeff/, ' '));
  }

  function layoutPath(file, base, value, kind, accept, { field, allowExternal = false } = {}) {
    const result = resolvePath(root, base, value, skip, false);
    if (result.excluded) return;
    if (result.outside) {
      if (!allowExternal) hit(file, ids.layout, 'medium', kind + ' points outside the scan root.', field);
      limitations.add(field ? unreadable : externalMetadata);
      return;
    }
    if (!accept(result)) {
      hit(file, ids.layout, 'medium', kind + ' does not match the repository layout.', field);
      limitations.add(unreadable);
      return;
    }
    return result.file;
  }

  function storePresent(metadata) {
    return ['objects', 'refs'].every(name => {
      const dir = path.join(metadata, name);
      return skip.matches(relative(root, dir)) || stat(dir)?.isDirectory();
    });
  }

  function layout(metadata, dotGit, pointer) {
    layouts.add(metadata);
    const worktrees = path.dirname(metadata);
    const expectedCommon = path.basename(worktrees) === 'worktrees' ? path.dirname(worktrees) : undefined;
    const worktree = dotGit && path.dirname(dotGit);
    const commonPath = path.join(metadata, 'commondir');
    const commonInfo = stat(commonPath);
    const commonFile = commonInfo && textFile(commonPath, 4096, commonInfo);
    const common = commonFile && layoutPath(commonFile, metadata, commonFile.text.replace(/\r?\n$/, ''), 'Git commondir', result =>
      result.stat?.isDirectory() && result.file !== metadata && (!worktree || !inside(result.file, worktree)) &&
      (!expectedCommon || path.relative(expectedCommon, result.file) === '') && storePresent(result.file));
    const backlinkPath = path.join(metadata, 'gitdir');
    const backlinkInfo = stat(backlinkPath);
    const backlink = backlinkInfo && textFile(backlinkPath, 4096, backlinkInfo);
    if (backlink) {
      const value = backlink.text.replace(/\r?\n$/, '');
      layoutPath(backlink, metadata, value, 'Git gitdir', result => {
        if (!result.stat?.isFile() || (dotGit && path.relative(dotGit, result.file) !== '') ||
            path.basename(result.file).toLowerCase() !== '.git') return false;
        const recorded = textFile(result.file, 4096);
        const target = recorded && pointerValue(recorded.text);
        const resolved = target && resolvePath(root, path.dirname(result.file), target, skip, false);
        return !!resolved?.file && path.relative(metadata, resolved.file) === '';
      }, { allowExternal: !dotGit && path.basename(value).toLowerCase() === '.git' });
    }
    if (pointer && !commonInfo && !skip.matches(relative(root, commonPath)) && (backlinkInfo || !storePresent(metadata))) {
      const needsCommon = backlinkInfo || (expectedCommon && inside(root, expectedCommon) &&
        stat(path.join(expectedCommon, 'objects'))?.isDirectory());
      hit(pointer, ids.layout, 'medium', needsCommon ? 'Linked Git directory has no commondir.' :
        'Git directory pointer lacks an object or ref store.');
      limitations.add(unreadable);
    }
    if (pointer && expectedCommon && common && !backlinkInfo && !skip.matches(relative(root, backlinkPath))) {
      hit(pointer, ids.layout, 'medium', 'Linked Git directory has no gitdir backlink.');
      limitations.add(unreadable);
    }
    return common;
  }

  function inspectConfig(metadata, configPath, worktree) {
    const file = textFile(configPath, 128 * 1024);
    if (!file) return;
    const config = [...configEntries(file.text)];
    const hookEnabled = new Map(config.filter(f => f.section === 'hook' && f.key === 'enabled').map(f => [f.subsection, f.value]));
    for (const field of config) {
      const { name, value } = field;
      if (runsLfs(field)) hit(file, idLfs, 'high', 'Git LFS configuration declares a helper program.', field);
      else {
        const command = configCommand(field, hookEnabled);
        if (command) hit(file, ids.command, 'high', command, field);
      }
      if (suspiciousRemote(field)) hit(file, ids.remote, 'high', 'Git remote has embedded userinfo or a malformed field. The remote data was withheld.', field);
      if (!value?.trim() || !gitPath.test(name) || (name === 'core.hookspath' && disabledHooks(value, process.platform === 'win32'))) continue;
      const result = resolvePath(root, worktree, value, skip, true);
      if (result.excluded) continue;
      if (result.outside || (result.file && !inside(worktree, result.file))) {
        hit(file, ids.path, 'high', 'Git config declares a path outside the checkout.', field);
      }
      if (name === 'core.hookspath') {
        const hasHook = result.stat?.isDirectory() && hookNames.some(hook => {
          const info = stat(path.join(result.file, hook));
          return info?.isFile() || info?.isSymbolicLink();
        });
        hit(file, ids.command, hasHook ? 'high' : 'medium', hasHook ?
          'Git config selects a hooks directory containing a conventional hook.' : 'Git config selects a custom hooks directory.', field);
      }
    }
    const bare = setting(config, 'core.bare');
    if (bare && !off(bare.value)) hit(file, ids.layout, 'medium', 'Git config declares a bare repository inside a checkout.', bare);
    const configured = setting(config, 'core.worktree');
    if (configured) layoutPath(file, metadata, configured.value, 'Git core.worktree',
      result => result.stat?.isDirectory() && path.relative(worktree, result.file) === '', { field: configured });
  }

  function checkout(dotGit) {
    if (checkouts.length < 64) checkouts.push(dotGit);
    else limitations.add(bounds);
  }

  function checkCheckout(dotGit) {
    const worktree = path.dirname(dotGit);
    verifyBoundary(root, worktree);
    const entry = stat(dotGit);
    if (entry?.isSymbolicLink()) { checkLink(dotGit, dotGit); return; }
    let metadata = dotGit;
    let pointer;
    if (!entry?.isDirectory()) {
      pointer = textFile(dotGit, 4096);
      if (!pointer) return;
      const value = pointerValue(pointer.text);
      metadata = layoutPath(pointer, worktree, value, 'Git directory pointer',
        result => result.stat?.isDirectory() && !inside(result.file, worktree),
        { allowExternal: ordinaryExternalGitDir(root, worktree, value) });
      if (!metadata) return;
      const head = path.join(metadata, 'HEAD');
      if (!skip.matches(relative(root, head))) {
        const info = stat(head);
        let valid = false;
        if (info?.isFile()) {
          const bytes = readControl(head, 4096, info);
          if (!bytes) return;
          valid = validHead.test(bytes.toString('utf8'));
        }
        if (!valid) {
          hit(pointer, ids.layout, 'medium', 'Git directory pointer has no valid regular HEAD at its destination.');
          limitations.add(unreadable);
          return;
        }
      }
    }
    directories.add(metadata);
    const common = layout(metadata, dotGit, pointer);
    if (common) directories.add(common);
    if (common) inspectConfig(metadata, path.join(common, 'config'), worktree);
    inspectConfig(metadata, path.join(metadata, 'config'), worktree);
    inspectConfig(metadata, path.join(metadata, 'config.worktree'), worktree);
    if (stat(path.join(worktree, 'HEAD'))?.isFile() && stat(path.join(worktree, 'objects'))?.isDirectory() &&
        (stat(path.join(worktree, 'refs'))?.isDirectory() || stat(path.join(worktree, 'packed-refs'))?.isFile())) {
      const competing = textFile(path.join(worktree, 'config'), 128 * 1024);
      const bare = competing && setting([...configEntries(competing.text)], 'core.bare');
      if (bare && !off(bare.value)) hit(competing, ids.layout, 'medium', 'A bare Git layout and a checkout share the same directory.', bare);
    }
  }

  function checkLink(file, metadata) {
    const result = resolvePath(root, path.dirname(file), fs.readlinkSync(file), skip, true);
    if (result.outside || (result.file && !inside(metadata, result.file))) {
      hit(source(file), ids.link, 'high', result.outside ? 'Git metadata link points outside the scan root.' :
        'Git metadata link points outside the Git directory into the scanned tree.');
    } else if (!result.file && !result.excluded) {
      hit(source(file), ids.link, 'medium', 'Git metadata link could not be resolved within the Git directory.');
    }
  }

  function checkLoose(file, info, objectName) {
    if (observe) return;
    const size = Number(info.size);
    if (objectsLeft <= 0 || size > 256 * 1024 || size > compressedLeft || inflatedLeft <= 0) {
      limitations.add(bounds);
      return;
    }
    objectsLeft--;
    compressedLeft -= size;
    const encoded = readRegular(root, file, info);
    let decoded;
    const maxOutputLength = Math.min(512 * 1024, inflatedLeft);
    try { decoded = inflateSync(encoded, { maxOutputLength }); }
    catch (error) {
      inflatedLeft -= maxOutputLength;
      limitations.add(error.code === 'ERR_BUFFER_TOO_LARGE' ? bounds : unreadable);
      return;
    }
    inflatedLeft -= decoded.length;
    if (malformedTree(decoded, objectName.length === 38 ? 20 : 32)) {
      hit(source(file), ids.tree, 'high', 'A loose Git tree object contains an invalid path component or record.');
    }
  }

  function readHook(file, info) {
    const size = Number(info.size);
    let bytes;
    if (size > LIMIT) limitations.add(bounds);
    else {
      if (size > hookBytesLeft) { limitations.add(bounds); return; }
      hookBytesLeft -= size;
      try { bytes = readRegular(root, file, info); }
      catch { limitations.add(unreadable); return; }
    }
    hooks.push({ relPath: relative(root, file), absPath: file, size, bytes,
      executable: process.platform !== 'win32' && (info.mode & 0o111n) !== 0n });
  }

  function inspectDirectory(metadata, boundary, dir, budget, depth = 0) {
    if (budget.remaining === 0 || depth > 16) { limitations.add(bounds); return; }
    verifyBoundary(root, dir);
    const children = directoryEntries(dir, budget).sort((a, b) => a.name < b.name ? -1 : 1);
    for (const child of children) {
      const file = path.join(dir, child.name);
      try {
        const info = stat(file);
        if (!info) continue;
        const local = relative(metadata, file);
        const inHooks = path.basename(metadata).toLowerCase() === '.git' && local.startsWith('hooks/');
        if (info.isSymbolicLink()) checkLink(file, boundary);
        else if (info.isDirectory()) {
          if (inHooks && child.name.toLowerCase() === 'node_modules') continue;
          if (/^worktrees\/[^/]+$/.test(local) && !layouts.has(file)) layout(file);
          inspectDirectory(directories.has(file) ? file : metadata, boundary, file, budget, depth + 1);
        } else if (info.isFile()) {
          const loose = looseName.test(local);
          if (info.nlink > 1n && !loose && !sharedObjects.some(pattern => pattern.test(local))) {
            hit(source(file), ids.hardlink, 'high', 'Git metadata has multiple hard links. Other link locations are unknown.');
          }
          if (loose) checkLoose(file, info, child.name);
          if (inHooks && !observe) {
            if (path.dirname(local) === 'hooks') readHook(file, info);
            else hookHelpers.push({ file, info });
          }
        }
      } catch { limitations.add(unreadable); }
    }
  }

  function finish() {
    for (const dotGit of checkouts) {
      try { checkCheckout(dotGit); }
      catch { limitations.add(unreadable); }
    }
    const budget = { remaining: Math.min(scanBudget?.remaining ?? 8192, 8192), partial: false };
    const visited = [];
    for (const dir of [...directories].sort((a, b) => a.length - b.length)) {
      if (visited.some(parent => inside(parent, dir))) continue;
      visited.push(dir);
      try { inspectDirectory(dir, dir, dir, budget); }
      catch { limitations.add(unreadable); }
    }
    // Wait until every checkout has had first use of the shared budget for its direct hooks.
    for (const { file, info } of hookHelpers) readHook(file, info);
    if (budget.partial) limitations.add(bounds);
    return { findings: [...findings.values()], limitations: [...limitations], hooks };
  }

  return { checkout, finish };
}

module.exports = { gitInspection, isGitRule: id => Object.values(ids).includes(id) };
