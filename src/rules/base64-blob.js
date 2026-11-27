'use strict';
const { finding } = require('../finding');
const id = 'base64-blob';
module.exports = {
  id, title: 'Encoded command or URL', appliesTo: () => true,
  check(file) {
    for (const m of file.text.matchAll(/[A-Za-z0-9+/_-]{20,}={0,2}/g)) {
      const decoded = Buffer.from(m[0], 'base64').toString('utf8');
      const action = /https?:\/\/[a-z0-9]|\b(?:echo|curl|wget|powershell|bash|sh|node|python|cmd)\s+[-\w"'./]/i.exec(decoded);
      if (action) {
        const preview = decoded.slice(Math.max(0, action.index - 48), action.index + 400);
        return [finding(file, id, 'obfuscation', 'medium', m.index, 'Base64 data contains a command or URL.', preview, m[0].length)];
      }
    }
    return [];
  }
};
