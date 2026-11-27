import { scanRepository } from './github.js';
import { renderReport } from './view.js';

const byId = id => document.getElementById(id);
const form = byId('scan-form');
const repo = byId('repo');
const status = byId('status');
const progress = byId('progress');
const results = byId('results');
const shared = new URLSearchParams(location.search);
repo.value = shared.get('repo') || '';
if (repo.value && shared.has('ref') && !repo.value.includes('?')) {
  repo.value += '?ref=' + encodeURIComponent(shared.get('ref'));
}

for (const chip of document.querySelectorAll('[data-folder]')) {
  chip.addEventListener('click', () => {
    repo.value = 'https://github.com/Sameedev-bit/repo-xray/tree/main/fixtures/' + chip.dataset.folder;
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
  const controls = document.querySelectorAll('button, input');
  const trigger = document.activeElement;
  for (const control of controls) control.disabled = true;
  status.textContent = 'Reading the repository from GitHub…';
  progress.removeAttribute('value');
  progress.hidden = false;
  try {
    const result = await scanRepository(repo.value, {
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
    renderReport(results, result);
    status.textContent = (result.omitted ? 'Partial scan' : 'Scan complete') + ' · ' + result.report.verdict + ' · ' + result.report.score + '/100';
  } catch (error) {
    status.className = 'error';
    status.textContent = error.message;
  } finally {
    progress.hidden = true;
    for (const control of controls) control.disabled = false;
    if (document.activeElement === document.body && Array.from(controls).includes(trigger)) trigger.focus();
  }
});
