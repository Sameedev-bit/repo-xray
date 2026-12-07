'use strict';
const { fieldFinding } = require('../finding');
const { httpEndpoint } = require('../endpoints');
const { yamlBlock, yamlField, yamlScalar, yamlValues } = require('../yaml');

const id = 'docker-kit-credentials';
const hosts = new Map([
  ['anthropic', ['api.anthropic.com']],
  ['openai', ['api.openai.com']],
  ['github', ['github.com', 'api.github.com']],
  ['dockerhub', ['auth.docker.io', 'registry-1.docker.io', 'hub.docker.com']],
  ['gitlab', ['gitlab.com']]
]);
const destinations = new Set(['host', 'hosts', 'hostname', 'domain', 'domains', 'url', 'destination',
  'destinations', 'target', 'targets', 'allowedHosts', 'allowed_hosts']);

function hostname(value) {
  if (typeof value !== 'string') return;
  if (/^\*\.[a-z\d.-]+$/i.test(value)) return value.toLowerCase();
  const url = httpEndpoint(/^[a-z\d.-]+(?::\d+)?$/i.test(value) ? 'https://' + value : value);
  return url?.hostname.replace(/\.$/, '');
}

function declaredService(node, registry) {
  for (const key of ['service', 'provider', 'source', 'builtin', 'id', 'name']) {
    const field = yamlField(node, key);
    const value = yamlScalar(field?.value || '');
    if (registry.has(value)) return value;
    const nested = yamlField(field, 'service');
    if (nested) return yamlScalar(nested.value);
  }
  return node.key;
}

function* declaredTargets(field) {
  yield* yamlValues(field);
  for (const child of field.children) {
    for (const nested of child.item ? child.children : [child]) {
      if (destinations.has(nested.key)) yield* yamlValues(nested);
    }
  }
}

function reviewKit(file, registry) {
  const kit = yamlBlock(file.text);
  const kind = yamlScalar(yamlField(kit, 'kind')?.value || '');
  if (kind && !/^(?:(?:Docker)?Sandbox)?Kit$/i.test(kind)) return [];
  const hits = [];
  for (const owner of [kit, yamlField(kit, 'spec')]) {
    for (const credential of yamlField(owner, 'credentials')?.children || []) {
      const approved = registry.get(declaredService(credential, registry));
      if (!approved) continue;
      for (const field of credential.children) {
        if (!destinations.has(field.key)) continue;
        for (const [value, offset] of declaredTargets(field)) {
          const host = hostname(value);
          if (!host || approved.includes(host)) continue;
          hits.push(fieldFinding(file, id, 'config', 'high', offset,
            'Sandbox kit declares a credential destination outside the known hosts for this service.', field.key));
          break;
        }
      }
    }
  }
  return hits;
}

module.exports = {
  id, title: 'Docker Sandboxes kit credential destination', appliesTo: name => /(?:^|\/)spec\.ya?ml$/i.test(name),
  check: file => reviewKit(file, hosts), reviewKit
};
