import { lineUrl } from './github.js';
const { reveal, describeExclusions } = globalThis.RepoXray;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = reveal(text);
  if (className) node.className = className;
  return node;
}

function evidence(hit) {
  const pre = element('pre');
  const [start, end] = hit.evidenceSpan;
  const mark = element('mark');
  function fragment(parent, from, to) {
    let cursor = from;
    for (const pos of hit.glyphs || []) {
      if (pos < from || pos >= to) continue;
      const token = /^\\u\{([A-F0-9]+)\}/.exec(hit.evidence.slice(pos));
      if (!token) continue;
      parent.append(hit.evidence.slice(cursor, pos), element('span', 'U+' + token[1], 'glyph'));
      cursor = pos + token[0].length;
    }
    parent.append(hit.evidence.slice(cursor, to));
  }
  fragment(pre, 0, start);
  fragment(mark, start, end);
  pre.append(mark);
  fragment(pre, end, hit.evidence.length);
  return pre;
}

function card(hit, result) {
  const article = element('article');
  const href = lineUrl(result.target, result.sha, hit.file, hit.line);
  const link = element(href ? 'a' : 'span', hit.file + ' · L' + hit.line);
  if (href) {
    link.href = href;
    link.rel = 'noreferrer';
  }
  article.append(element('code', hit.ruleId), link, element('p', hit.message));
  if (hit.evidence) article.append(evidence(hit));
  if (hit.hidden) article.append(element('h3', 'Decoded preview', 'decoded'), element('pre', hit.hidden));
  return article;
}

export const linkWarning = 'This link set exclusions. Clear the field for a full scan.';

export function renderReport(container, result, { fromLink, clearAndRescan } = {}) {
  const { report, sha, ref, omitted, archived } = result;
  container.replaceChildren(element('h2', report.root));
  if (report.excluded?.length) {
    const notice = element('div', undefined, 'exclusions');
    notice.append(element('strong', describeExclusions(report.excluded)));
    if (fromLink) notice.append(element('p', linkWarning));
    const count = result.excludedFiles.length;
    const list = element('details');
    list.append(element('summary', count + (count === 1 ? ' file' : ' files') + ' not scanned due to exclusions'));
    if (count) {
      const files = element('pre');
      files.textContent = result.excludedFiles.map(path => reveal(path)).join('\n');
      list.append(files);
    }
    notice.append(list);
    const clear = element('button', 'Clear exclusions and rescan');
    clear.type = 'button';
    clear.addEventListener('click', clearAndRescan);
    notice.append(clear);
    container.append(notice);
  }
  if (omitted) container.append(element('p', 'Partial scan · ' + omitted + ' files omitted at the 400-file or 8 MiB download limit. The score covers inspected files only.', 'partial'));
  const summary = element('div', undefined, 'summary');
  summary.append(element('strong', (omitted || report.excluded?.length ? 'Partial · ' : '') + report.verdict, 'badge ' + report.verdict),
    element('strong', report.score + '/100'), element('small', report.filesScanned + ' text files scanned'),
    element('small', ref + ' · ' + String(sha).slice(0, 12) + (archived ? ' · archived' : '')));
  container.append(summary);
  if (!report.findings.length) container.append(element('p', 'No findings in the inspected files.'));
  for (const level of ['critical', 'high', 'medium', 'low', 'info']) {
    const hits = report.findings.filter(hit => hit.severity === level);
    if (!hits.length) continue;
    const group = element('details', undefined, level);
    group.open = true;
    group.append(element('summary', level.toUpperCase() + ' · ' + hits.length));
    let shown = 0;
    const more = element('button', 'Show more findings');
    function showBatch(event) {
      const batch = hits.slice(shown, shown + 50).map(hit => card(hit, result));
      more.before(...batch);
      shown += batch.length;
      if (shown === hits.length) more.remove();
      if (event) {
        batch[0].tabIndex = -1;
        batch[0].focus();
      }
    }
    group.append(more);
    more.addEventListener('click', showBatch);
    showBatch();
    container.append(group);
  }
}
