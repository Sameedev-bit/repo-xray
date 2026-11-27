import './repo-xray.bundle.js';

self.onmessage = ({ data: { entries, options } }) => {
  try {
    self.postMessage({ report: globalThis.RepoXray.scanFiles(entries, options) });
  } catch (error) { self.postMessage({ error: error.message }); }
};
