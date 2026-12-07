'use strict';

const ntfsDotGit = /(?:^|\\)(?:\.git|git~1)[ .]*(?:$|[:\\])/i;
const hfsDotGit = /(?:^|\\)\.git(?:$|\\)/i;
const hfsIgnored = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;

// Loose tree records are a mode, one path component, and a binary object ID.
function malformedTree(bytes, hashBytes) {
  if (bytes.subarray(0, 5).toString() !== 'tree ') return false;
  const end = bytes.indexOf(0, 5);
  const size = end < 0 ? '' : bytes.toString('latin1', 5, end);
  if (!/^\d+$/.test(size) || Number(size) !== bytes.length - end - 1) return true;
  for (let offset = end + 1; offset < bytes.length;) {
    const space = bytes.indexOf(32, offset);
    const nul = bytes.indexOf(0, offset);
    if (space < 0 || nul < space || nul + 1 + hashBytes > bytes.length ||
        !/^[0-7]{5,6}$/.test(bytes.toString('latin1', offset, space))) return true;
    const name = bytes.toString('utf8', space + 1, nul);
    if (!name || name.includes('/') || name === '.' || name === '..' ||
        ntfsDotGit.test(name) || hfsDotGit.test(name.replace(hfsIgnored, ''))) return true;
    offset = nul + 1 + hashBytes;
  }
  return false;
}

module.exports = { malformedTree };
