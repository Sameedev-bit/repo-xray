'use strict';
const json = report => JSON.stringify(report, null, 2);
function sarif(report, prefix = '') {
  const level = { critical: 'error', high: 'error', medium: 'warning', low: 'note', info: 'note' };
  const ids = [...new Set(report.findings.map(f => f.ruleId))];
  return json({ version: '2.1.0', $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [{ tool: { driver: { name: report.tool, version: report.version, rules: ids.map(id => ({ id })) } },
      ...(report.partial && { properties: { partial: true, ...(report.excluded && { excluded: report.excluded }),
        ...(report.limitations && { limitations: report.limitations }) } }),
      results: report.findings.map(f => ({
        ruleId: f.ruleId, level: level[f.severity], message: { text: f.message },
        locations: [{ physicalLocation: { artifactLocation: { uri: (prefix + f.file).split('/').map(encodeURIComponent).join('/') },
          region: { startLine: f.line, startColumn: f.column || 1 } } }],
        properties: { severity: f.severity, category: f.category }
      })) }] });
}
module.exports = { json, sarif };
