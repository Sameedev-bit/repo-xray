import './repo-xray.bundle.js';

const { scanFiles, LIMIT, isMarker, exclusions } = globalThis.RepoXray;
const ownerName = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i;
const repoName = /^[\w.-]{1,100}$/;
const objectId = /^[a-f\d]{40}$/i;
const invalidInput = 'Enter owner/repo or a public github.com repository URL.';
const encodePath = path => path.split('/').map(encodeURIComponent).join('/');
const validPath = path => typeof path === 'string' && !/[\0\uD800-\uDFFF]/u.test(path) &&
  path.split('/').every(p => p && p !== '.' && p !== '..');
const validId = value => typeof value === 'string' && objectId.test(value);

function validRepo(owner, repo) {
  return typeof owner === 'string' && ownerName.test(owner) && !owner.includes('--') &&
    typeof repo === 'string' && repoName.test(repo) && repo !== '.' && repo !== '..' && !/\.git$/i.test(repo);
}

function validateRef(ref) {
  if (!validPath(ref) || ref.length > 255 || /[\s~^:?*\[\\\x00-\x1f\x7f]|\.\.|@\{/.test(ref) ||
      ref === '@' || ref.endsWith('.') || ref.split('/').some(p => p.startsWith('.') || p.endsWith('.lock'))) {
    throw Error('Invalid branch, tag or commit. Use ?ref=feature%2Fname for a branch containing a slash.');
  }
  return ref;
}

export function parseRepo(input) {
  if (typeof input !== 'string') throw Error(invalidInput);
  const match = /^(?:(?:https:\/\/)?github\.com\/)?([^/?#]+)\/([^/?#]+)(?:\/tree\/(.*?))?\/?(?:\?ref=([^&#]+))?$/i.exec(input.trim());
  if (!match) throw Error(invalidInput);
  const repo = match[2].replace(/\.git$/i, '');
  if (!validRepo(match[1], repo)) throw Error(invalidInput);
  let tree, ref;
  try {
    tree = match[3]?.split('/').map(decodeURIComponent);
    ref = match[4] && validateRef(decodeURIComponent(match[4]));
  } catch { throw Error('Invalid ref or path in repository URL.'); }
  let folder = '';
  if (tree) {
    if (/[?#]/.test(match[3])) throw Error(invalidInput);
    // With an explicit ref, an ordinary GitHub URL can disambiguate branch slashes.
    const location = tree.join('/');
    if (!validPath(location)) throw Error('Invalid folder in the repository URL.');
    ref ||= validateRef(tree[0]);
    if (location !== ref && !location.startsWith(ref + '/')) throw Error('The tree URL and explicit ref disagree.');
    folder = location.slice(ref.length + 1);
  }
  return { owner: match[1], repo, ref, folder };
}

export function lineUrl(target, sha, path, line) {
  if (!validRepo(target?.owner, target?.repo) || !validId(sha) || !validPath(path) ||
      (target.folder !== undefined && target.folder !== '' && !validPath(target.folder)) ||
      !Number.isSafeInteger(line) || line < 1) return;
  return 'https://github.com/' + target.owner + '/' + target.repo + '/blob/' + sha + '/' +
    encodePath((target.folder ? target.folder + '/' : '') + path) + '#L' + line;
}

export function selectTree(tree, folder, skip = exclusions()) {
  const files = [], metadata = [], excludedFiles = [];
  let bytes = 0, omitted = 0;
  const prefix = folder ? folder + '/' : '';
  if (folder && !tree.some(e => e.path === folder && e.type === 'tree')) {
    throw Error('Folder not found at this ref. For branches containing a slash, specify ?ref=feature%2Fname.');
  }
  for (const entry of tree) {
    if (!validPath(entry.path)) throw Error('GitHub returned an invalid tree path.');
    if (!entry.path.startsWith(prefix)) continue;
    const path = entry.path.slice(prefix.length);
    if (path.split('/').some(part => /^(?:node_modules|\.git)$/i.test(part))) continue;
    const size = entry.size;
    if (skip.matches(path)) {
      if (entry.type === 'blob' && (['100644', '100755'].includes(entry.mode) || isMarker(path))) excludedFiles.push(path);
      continue;
    }
    if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) {
      if (isMarker(path)) metadata.push({ path, marker: true });
      continue;
    }
    if (!Number.isSafeInteger(size) || size < 0) throw Error('GitHub returned an invalid blob size.');
    const file = { path, size, ...(entry.mode === '100755' && { executable: true }) };
    if (size > LIMIT) metadata.push(file);
    else if (files.length >= 400 || bytes + size > 8 * 1024 * 1024) {
      omitted++;
      if (isMarker(path)) metadata.push({ path, marker: true });
    } else {
      bytes += size;
      files.push(file);
    }
  }
  return { files, metadata, omitted, excludedFiles };
}

async function readBlob(response, size) {
  // Enforce the reserved tree size even if the response omits Content-Length.
  const bytes = new Uint8Array(size);
  let used = 0;
  const reader = response.body?.getReader();
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (used + value.length > size) throw Error('File content exceeded its size in the pinned tree.');
      bytes.set(value, used);
      used += value.length;
    }
  }
  if (used !== size) throw Error('File content did not match its size in the pinned tree.');
  return bytes;
}

export async function scanRepository(input, { ignore = [], fetcher = fetch, scan = scanFiles, onQuota = () => {}, onProgress = () => {}, timeout = 60000 } = {}) {
  const target = parseRepo(input);
  const skip = exclusions(ignore);
  const slug = target.owner + '/' + target.repo;
  const api = 'https://api.github.com/repos/' + slug;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  async function request(url, apiCall = true) {
    const response = await fetcher(url, { signal: controller.signal, credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (apiCall) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining !== null) onQuota({ remaining, limit: response.headers.get('x-ratelimit-limit'),
        reset: response.headers.get('x-ratelimit-reset') });
    }
    if ([403, 429].includes(response.status)) throw Error('GitHub rate-limited or denied the request. Check the quota and reset time before retrying.');
    if (response.status === 404) throw Error('Repository, ref or file unavailable. Check the spelling and confirm the repository is public.');
    if (response.status === 409) throw Error('GitHub could not read this ref. The repository may be empty.');
    if (response.status === 422) throw Error('GitHub could not use this ref. Check the branch, tag or commit SHA.');
    if (!response.ok) throw Error('GitHub returned HTTP ' + response.status + '. Try again later.');
    return response;
  }

  try {
    let ref = target.ref, sha, treeSha, archived;
    if (validId(ref)) {
      // A tree or tag object can also have a 40-hex ID. Verify the object as a commit.
      const commit = await (await request(api + '/git/commits/' + ref)).json();
      sha = commit?.sha;
      treeSha = commit?.tree?.sha;
      if (sha !== ref.toLowerCase()) throw Error('GitHub did not confirm the requested commit.');
    } else {
      const repo = await (await request(api)).json();
      if (repo.private !== false) throw Error('Only public repositories can be scanned.');
      archived = repo.archived === true;
      ref = validateRef(ref || repo.default_branch);
      const commits = await (await request(api + '/commits?sha=' + encodeURIComponent(ref) + '&per_page=1')).json();
      sha = commits?.[0]?.sha;
      treeSha = commits?.[0]?.commit?.tree?.sha;
    }
    if (!validId(sha) || !validId(treeSha)) throw Error('GitHub did not return a valid commit for this ref.');
    const listing = await (await request(api + '/git/trees/' + treeSha + '?recursive=1')).json();
    if (listing.truncated) throw Error('GitHub truncated the repository tree. Scan a local checkout for complete coverage.');
    if (!Array.isArray(listing.tree) || listing.truncated !== false) throw Error('GitHub returned an incomplete tree response.');
    const { files, metadata, omitted, excludedFiles } = selectTree(listing.tree, target.folder, skip);
    let next = 0, fetched = 0;
    onProgress(0, files.length);
    async function worker() {
      while (next < files.length && !controller.signal.aborted) {
        const file = files[next++];
        const path = (target.folder ? target.folder + '/' : '') + file.path;
        const response = await request('https://raw.githubusercontent.com/' + slug + '/' + sha + '/' + encodePath(path), false);
        file.bytes = await readBlob(response, file.size);
        onProgress(++fetched, files.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
    controller.signal.throwIfAborted();
    const root = slug + (target.folder ? '/' + target.folder : '');
    const report = await scan([...metadata, ...files], { target: input, root }, controller.signal);
    controller.signal.throwIfAborted();
    if (skip.paths.length) report.excluded = skip.paths;
    if (skip.paths.length || omitted) report.partial = true;
    return { report, target, sha, ref, omitted, archived, excludedFiles };
  } catch (error) {
    if (controller.signal.aborted) throw Error('Scan timed out. Try a smaller folder or scan a local checkout.');
    if (error instanceof TypeError) throw Error('Could not reach GitHub. Check your connection and try again.');
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
