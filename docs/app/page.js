import { scanRepository } from './github.js';
import { renderReport, linkWarning } from './view.js';
const { exclusions, describeExclusions } = globalThis.RepoXray;

const byId = id => document.getElementById(id);
const form = byId('scan-form');
const repo = byId('repo');
const ignore = byId('ignore');
const preview = byId('exclusion-preview');
const status = byId('status');
const progress = byId('progress');
const results = byId('results');
const shared = new URLSearchParams(location.search);
repo.value = shared.get('repo') || '';
if (repo.value && shared.has('ref') && !repo.value.includes('?')) {
  repo.value += '?ref=' + encodeURIComponent(shared.get('ref'));
}

const linkedPaths = shared.getAll('ignore').flatMap(value => value.split(','));
ignore.value = linkedPaths.join('\n');
const prefilled = ignore.value;
let untouched = true;
let fromLink = linkedPaths.length > 0;
function fieldPaths() {
  // Validate original URL entries before a textarea can turn embedded CR/LF into separators.
  if (untouched && fromLink && ignore.value === prefilled) return linkedPaths;
  return ignore.value ? ignore.value.split('\n') : [];
}
function updatePreview() {
  const entries = fieldPaths();
  preview.hidden = entries.length === 0;
  try {
    const { paths } = exclusions(entries);
    preview.textContent = paths.length ? 'Partial scan · ' + describeExclusions(paths) : '';
    ignore.setCustomValidity('');
  } catch (error) {
    preview.textContent = error.message;
    if (!ignore.value && fromLink) preview.textContent += ' Remove the empty ignore parameter from the URL or enter a path.';
    ignore.setCustomValidity(error.message);
  }
  if (fromLink) preview.textContent += ' ' + linkWarning;
}
updatePreview();
// Keep the link warning when a caller edits another line or only changes a path's spelling.
function comparisonPath(path) {
  try { return exclusions([path]).paths[0]; }
  catch { return path; }
}
const linkedNames = new Set(prefilled.split('\n').map(comparisonPath));
ignore.addEventListener('input', () => {
  untouched = false;
  fromLink = fromLink && fieldPaths().some(path => linkedNames.has(comparisonPath(path)));
  updatePreview();
});
function setExclusions(value) {
  ignore.value = value;
  untouched = false;
  fromLink = false;
  updatePreview();
}
byId('self-scan').addEventListener('click', () => {
  repo.value = 'Sameedev-bit/repo-xray';
  setExclusions('fixtures\ntest');
  byId('scan').focus();
});
for (const chip of document.querySelectorAll('[data-folder]')) {
  chip.addEventListener('click', () => {
    repo.value = 'https://github.com/Sameedev-bit/repo-xray/tree/main/fixtures/' + chip.dataset.folder;
    setExclusions('');
    form.requestSubmit();
  });
}

// Keep GitHub fetches in the document, where the Pages meta CSP applies.
// Transfer the bounded file buffers to a worker for the synchronous scanner.
function scanInWorker(entries, options, signal) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', credentials: 'omit' });
  let onAbort;
  return new Promise((resolve, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = worker.onmessageerror = () => reject(Error('The scanner could not finish. Reload the page and try again.'));
    worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.report);
    worker.postMessage({ entries, options }, entries.filter(file => file.bytes).map(file => file.bytes.buffer));
  }).finally(() => {
    signal.removeEventListener('abort', onAbort);
    worker.terminate();
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (repo.disabled) return;
  results.replaceChildren();
  status.className = '';
  const controls = document.querySelectorAll('button, input, textarea');
  const trigger = document.activeElement;
  for (const control of controls) control.disabled = true;
  status.textContent = 'Reading the repository from GitHub…';
  progress.removeAttribute('value');
  progress.hidden = false;
  try {
    const result = await scanRepository(repo.value, {
      ignore: fieldPaths(),
      scan: scanInWorker,
      onQuota({ remaining, limit, reset }) {
        const time = reset && new Date(Number(reset) * 1000).toLocaleString();
        byId('quota').textContent = 'GitHub last reported ' + remaining + ' of ' + (limit || 60) + ' requests remaining' + (time ? ' · Resets ' + time : '');
      },
      onProgress(fetched, total) {
        progress.max = total || 1;
        progress.value = fetched;
        status.textContent = fetched + ' of ' + total + ' files fetched' + (fetched === total ? ' · Checking patterns…' : '');
      }
    });
    renderReport(results, result, { fromLink, clearAndRescan() {
      repo.value = result.report.target;
      setExclusions('');
      byId('scan').focus();
      form.requestSubmit();
    } });
    status.textContent = (result.report.partial ? 'Partial scan' : 'Scan complete') + ' · ' + result.report.verdict + ' · ' + result.report.score + '/100';
  } catch (error) {
    status.className = 'error';
    status.textContent = error.message;
  } finally {
    progress.hidden = true;
    for (const control of controls) control.disabled = false;
    if (document.activeElement === document.body && Array.from(controls).includes(trigger)) trigger.focus();
  }
});
