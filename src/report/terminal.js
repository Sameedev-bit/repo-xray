'use strict';
const { weights } = require('../score');
const { reveal } = require('../finding');
const { describeExclusions } = require('./exclusions');
function terminal(report, opts = {}) {
  const palette = { critical: 91, high: 31, medium: 33, low: 36, info: 37, CLEAN: 32, WARN: 33, BLOCKED: 91 };
  const color = (key, str) => opts.color && process.env.NO_COLOR === undefined ? '\x1b[' + palette[key] + 'm' + str + '\x1b[0m' : str;
  const lines = [color(report.verdict, '[' + report.verdict + ']') + '  ' + report.score + '/100  ' + reveal(report.root),
    report.filesScanned + (report.filesScanned === 1 ? ' text file scanned | ' : ' text files scanned | ') + Object.entries(report.counts).map(([s,n]) => n + ' ' + s).join('  ')];
  if (report.excluded?.length) lines.push('Partial scan · ' + describeExclusions(report.excluded));
  for (const limitation of report.limitations || []) lines.push('Partial scan · ' + limitation);
  let last;
  for (const f of report.findings) {
    if (weights[f.severity] < weights[opts.minSeverity || 'info']) continue;
    if (last !== f.file) { lines.push('', reveal(f.file)); last = f.file; }
    lines.push('  ' + f.line + '  ' + color(f.severity, f.severity.toUpperCase()) + '  ' + f.ruleId + '  ' + reveal(f.message));
    if (f.evidence) lines.push('     ' + f.evidence);
    if (f.hidden) lines.push('     Decoded: ' + reveal(f.hidden));
  }
  return lines.join('\n');
}
module.exports = { terminal };
