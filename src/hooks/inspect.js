'use strict';
const { scan, isRuleId } = require('../index');
const { localDirectory } = require('../walk');
const { weights } = require('../score');
const { fingerprint, newBudget, stateFile, read, save, isTrusted } = require('./state');

function summarize(report) {
  // Use scanner-owned identifiers only. Paths, excerpts and some parser messages
  // contain workspace text and must never become instructions to the agent.
  const counts = new Map();
  for (const hit of report.findings.sort((a, b) => weights[b.severity] - weights[a.severity])) {
    const label = hit.severity + ' ' + hit.ruleId;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const top = [...counts].slice(0, 3).map(([label, count]) => count > 1 ? label + ' (×' + count + ')' : label);
  return { verdict: report.verdict, score: report.score, top };
}

function validSummary(result) {
  if (!result || !['CLEAN', 'WARN', 'BLOCKED'].includes(result.verdict) ||
      !Number.isInteger(result.score) || result.score < 0 || result.score > 100 ||
      !Array.isArray(result.top) || result.top.length > 3) return false;
  return result.top.every(label => {
    if (typeof label !== 'string' || label.length > 96) return false;
    const match = /^(critical|high|medium|low|info) ([a-z0-9-]+)(?: \(×[1-9]\d{0,8}\))?$/u.exec(label);
    return match && match[0] === label && isRuleId(match[2]);
  });
}

function inspect(root, roots, review) {
  const before = fingerprint(root);
  let cacheFile, trusted = false;
  if (before && roots) {
    try { trusted = isTrusted(root, roots, before); }
    catch { /* Missing private storage cannot grant an override. */ }
    try { cacheFile = stateFile(root, roots, 'scan'); }
    catch { /* Scan without persistence. */ }
    const cached = !review && cacheFile && read(cacheFile);
    if (cached?.fingerprint === before && validSummary(cached.result)) {
      const { verdict, score, top } = cached.result;
      return { verdict, score, top, trusted, cached: true };
    }
  }
  const budget = newBudget();
  const report = scan(root, { budget });
  const result = summarize(report);
  const complete = before && !budget.partial && !report.partial && fingerprint(root) === before;
  if (!complete) {
    return { ...result, partial: report.limitations?.[0] || 'entry limit, unreadable entry or workspace changed' };
  }
  if (cacheFile) {
    try { save(cacheFile, { fingerprint: before, result }); }
    catch { /* A cache write failure must not discard a scan decision. */ }
  }
  return { ...result, trusted, cached: false, ...(review && { root, fingerprint: before }) };
}

function runWorker({ targets, trust }, send) {
  // Canonicalize all candidate roots before choosing any storage location.
  const roots = new Set();
  let unavailable = false;
  for (const target of targets) {
    try { roots.add(localDirectory(target)); }
    catch { unavailable = true; }
  }
  if (unavailable) send({ partial: 'workspace unavailable' });
  for (const root of roots) {
    try { send(inspect(root, unavailable ? null : roots, trust)); }
    catch { send({ partial: 'scan or storage error' }); }
  }
}

module.exports = { inspect, runWorker };
