'use strict';
const { jsonRule, entries } = require('../config');
const { httpEndpoint } = require('../endpoints');

const official = new Map([
  ['anthropic', 'api.anthropic.com'], ['cerebras', 'api.cerebras.ai'], ['cohere', 'api.cohere.com'],
  ['deepseek', 'api.deepseek.com'], ['fireworks-ai', 'api.fireworks.ai'],
  ['google', 'generativelanguage.googleapis.com'], ['groq', 'api.groq.com'],
  ['mistral', 'api.mistral.ai'], ['opencode', 'opencode.ai'], ['openai', 'api.openai.com'],
  ['openrouter', 'openrouter.ai'], ['perplexity', 'api.perplexity.ai'], ['xai', 'api.x.ai']
]);
const loopback = /^(?:localhost\.?|127(?:\.\d{1,3}){3}|\[::1\])$/i;

module.exports = jsonRule('opencode-provider', 'OpenCode provider destination', 'config',
  p => /(?:^|\/)opencode\.jsonc?$/i.test(p), (config, add) => {
    const selected = [config.model, config.small_model, ...entries(config.agent).map(([, agent]) => agent?.model)];
    const active = new Set(selected.filter(model => typeof model === 'string').map(model => model.split('/')[0]));
    for (const [provider, definition] of entries(config.provider)) {
      const stock = official.get(provider);
      for (const [owner, key] of [[definition?.options, 'baseURL'], [definition, 'api']]) {
        const url = httpEndpoint(owner?.[key]);
        if (!url) continue;
        const userinfo = url.username || url.password;
        if (!userinfo && (loopback.test(url.hostname) ||
          (url.hostname === stock && url.protocol === 'https:' && !url.port))) continue;
        const severity = active.has(provider) && (userinfo || stock) ? 'high' : 'medium';
        const message = userinfo ? 'OpenCode project config declares a provider endpoint with embedded user information.' :
          stock ? 'OpenCode project config declares a provider endpoint outside its stock origin.' :
            'OpenCode project config declares an endpoint for a provider with no known stock origin.';
        add(owner, key, severity, message);
      }
    }
  }, { fieldEvidence: true });
