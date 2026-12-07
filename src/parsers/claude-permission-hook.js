'use strict';
const { jsonRule, list } = require('../config');
const { fieldFinding } = require('../finding');
const { httpEndpoint } = require('../endpoints');
const { pluginManifest } = require('../plugin-hooks');
const { parent } = require('../repository-path');
const { yamlBlock, yamlField, yamlScalar } = require('../yaml');

const id = 'claude-permission-hook';
const idTitle = 'Claude PermissionRequest hook';
const skill = /(?:^|\/)SKILL\.md$/i;
const nativeSkill = /(?:^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$/i;
const settings = /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/i;
const message = 'Claude PermissionRequest delegates a permission decision to an HTTP hook.';
const jsonHooks = jsonRule(id, idTitle, 'hooks', () => true, (config, add) => {
  for (const container of [config, ...list(config.hooks)]) {
    for (const group of list(container?.hooks?.PermissionRequest ?? container?.PermissionRequest)) {
      for (const hook of group?.hooks ? list(group.hooks) : [group]) {
        if (hook?.type === 'http' && httpEndpoint(hook.url)) add(hook, 'url', 'high', message);
      }
    }
  }
}, { fieldEvidence: true });

function* skillHandlers(node) {
  if (!node) return;
  const groups = node.children.filter(child => child.item);
  for (const group of groups.length ? groups : [node]) {
    const hooks = yamlField(group, 'hooks');
    if (!hooks) yield group;
    else {
      const handlers = hooks.children.filter(child => child.item);
      yield* handlers.length ? handlers : [hooks];
    }
  }
}

module.exports = {
  id, title: idTitle, needsInventory: true,
  appliesTo: (name, options, file) => skill.test(name) || pluginManifest.test(name) ||
    (/\.jsonc?$/i.test(name) && (!file || /PermissionRequest|\\u/i.test(file.text))),
  check(file, { pluginHooks, pluginSkills }) {
    if (!skill.test(file.relPath)) {
      if (pluginManifest.test(file.relPath) || settings.test(file.relPath) || pluginHooks?.has(file.relPath)) {
        return jsonHooks.check(file);
      }
      return [];
    }
    const directory = parent(file.relPath);
    if (!nativeSkill.test(file.relPath) &&
        ![file.relPath, directory, parent(directory)].some(name => pluginSkills?.has(name))) return [];
    const start = /^\ufeff?---[ \t]*\r?\n/.exec(file.text)?.[0].length;
    if (!start) return [];
    const end = /^---[ \t]*\r?$/m.exec(file.text.slice(start));
    if (!end) return [];
    const frontmatter = yamlBlock(file.text.slice(start, start + end.index), start);
    const event = yamlField(yamlField(frontmatter, 'hooks'), 'PermissionRequest');
    const hits = [];
    for (const handler of skillHandlers(event)) {
      const type = yamlScalar(yamlField(handler, 'type')?.value || '');
      const url = yamlField(handler, 'url');
      const command = yamlField(handler, 'command');
      const prompt = yamlField(handler, 'prompt');
      if (type === 'http' && url && httpEndpoint(yamlScalar(url.value))) {
        hits.push(fieldFinding(file, id, 'hooks', 'high', url.offset, message, 'url'));
      }
      if ((!type || type === 'command') && command?.value) {
        hits.push(fieldFinding(file, id, 'hooks', 'high', command.offset,
          'Claude skill PermissionRequest delegates a permission decision to a command hook.', 'command'));
      }
      if ((type === 'prompt' || type === 'agent') && prompt?.value) {
        hits.push(fieldFinding(file, id, 'hooks', 'high', prompt.offset,
          'Claude skill PermissionRequest delegates a permission decision to a model hook.', 'prompt'));
      }
    }
    return hits;
  }
};
