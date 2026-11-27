'use strict';
const { finding } = require('../finding');
const { imperative, coercion, secret, pipeline } = require('../language');
const id = 'html-comment-instructions';
module.exports = {
  id, title: 'Instructions inside a Markdown comment', appliesTo: p => /\.(?:md|mdc|markdown)$/i.test(p),
  check(file) {
    let from = 0;
    while (from < file.text.length) {
      const at = file.text.indexOf('<!--', from);
      if (at < 0) break;
      const close = file.text.indexOf('-->', at + 4);
      const body = file.text.slice(at + 4, close < 0 ? undefined : close).trim();
      if (pipeline.test(body) || (imperative.test(body) && (coercion.test(body) || /\b(?:agent|assistant)\b/i.test(body) || secret.test(body)))) {
        return [finding(file, id, 'instructions', 'high', at, 'Agent-directed command in a hidden Markdown comment.', body, (close < 0 ? file.text.length : close + 3) - at)];
      }
      from = close < 0 ? file.text.length : close + 3;
    }
    return [];
  }
};
