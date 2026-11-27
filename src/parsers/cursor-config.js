'use strict';
const { jsonRule, hooks, mcp } = require('../config');
const instructions = require('../rules/instruction-injection');
const json = jsonRule('cursor-config', 'Cursor workspace configuration', 'config',
  p => /(?:^|\/)\.cursor\/(?:mcp|hooks)\.json$/i.test(p), (config, add, file, ctx) => { hooks(config, add, ctx); mcp(config, add); });
module.exports = {
  ...json,
  appliesTo: p => json.appliesTo(p) || /(?:^|\/)\.cursor\/rules(?:\/|$)/i.test(p),
  check(file, ctx) {
    if (json.appliesTo(file.relPath)) return json.check(file, ctx);
    // The instruction rule owns the content finding; flag forced inclusion separately.
    if (/^alwaysApply:\s*true\s*$/im.test(file.text) && instructions.check(file).length) {
      const { finding } = require('../finding');
      return [finding(file, json.id, 'config', 'medium', file.text.search(/^alwaysApply:/im), 'Cursor automatically includes this coercive rule.')];
    }
    return [];
  }
};
