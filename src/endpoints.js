'use strict';

function httpEndpoint(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (url.hostname) return url;
  } catch { /* Invalid endpoints provide no hostname to compare. */ }
}

module.exports = { httpEndpoint };
