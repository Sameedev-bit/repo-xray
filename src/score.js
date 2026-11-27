'use strict';

const weights = { critical: 40, high: 20, medium: 8, low: 2, info: 0 };
const thresholds = { blocked: ['BLOCKED'], warn: ['WARN', 'BLOCKED'], never: [] };

function failingVerdicts(level) {
  if (!Object.hasOwn(thresholds, level)) throw Error('Invalid --fail-on level');
  return thresholds[level];
}

function summarize(findings) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  let score = 100;
  for (const { severity } of findings) {
    counts[severity]++;
    score -= weights[severity];
  }
  score = Math.max(0, score);
  let verdict = 'CLEAN';
  if (counts.critical || (score < 50 && (counts.medium || counts.high))) verdict = 'BLOCKED';
  else if (counts.medium || counts.high || score < 90) verdict = 'WARN';
  return { counts, score, verdict };
}

module.exports = { summarize, weights, failingVerdicts };
