'use strict';

const idLfs = 'git-lfs-helper';
const lfsKeys = /^(?:lfs\.extension\..+\.(?:clean|smudge|process)|lfs\.customtransfer\..+\.path|filter\.lfs\.(?:clean|smudge|process))$/;
const gitProgram = /^(?:core\.(?:sshcommand|pager|editor|askpass)|sequence\.editor|pager\..+|diff\.(?:external|.+\.(?:command|textconv))|filter\..+\.(?:clean|smudge|process)|credential\.(?:.+\.)?helper|interactive\.difffilter|(?:gpg|gpg\.(?:openpgp|ssh|x509))\.program|merge\..+\.driver)$/;
const gitPath = /^(?:core\.(?:attributesfile|excludesfile|hookspath)|commit\.template|mailmap\.file|blame\.ignorerevsfile)$/;
const boolean = /^(?:true|false|yes|no|on|off|[+-]?\d+)$/i;
const header = /^[\t \ufeff]*\[([\w-]+)(?:\.([\w.-]+)|[ \t]+"((?:[^"\\]|\\.)*)")?\]/;
const declaration = /^([ \t]*)([a-z][a-z0-9-]*)[ \t]*(=|(?=[#;]|$))/i;

// Only a value can continue onto the next physical line. A comment ends
// the value before any backslash in the comment can consume the next line.
function valueOf(raw, lines) {
  let value = '', quoted = false, end = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') { quoted = !quoted; continue; }
    if (!quoted && (ch === '#' || ch === ';')) break;
    if (ch === '\\') {
      if (++i === raw.length) {
        raw = lines.next().value?.[1] ?? '';
        i = -1;
        continue;
      }
      const escaped = { t: '\t', b: '\b', n: '\n', '"': '"', '\\': '\\' }[raw[i]];
      if (escaped === undefined) return;
      value += escaped;
    } else {
      if (!(quoted || end || (ch !== ' ' && ch !== '\t'))) continue;
      value += ch;
    }
    if (quoted || ch === '\\' || (ch !== ' ' && ch !== '\t')) end = value.length;
  }
  if (!quoted) return value.slice(0, end);
}

function* configEntries(text) {
  let section, subsection;
  const lines = text.matchAll(/([^\r\n]*)(?:\r?\n|$)/g);
  for (const line of lines) {
    const row = line[1];
    const heading = header.exec(row);
    const start = heading?.[0].length ?? 0;
    if (heading) {
      section = heading[1].toLowerCase();
      subsection = heading[3]?.replace(/\\(.)/g, '$1') ?? heading[2]?.toLowerCase();
      if (heading[3] && /\\[tbn]/.test(heading[3]) && section === 'remote') {
        // Keep the spelling available for the remote redaction check.
        subsection = heading[3];
      }
    } else if (/^[\t \ufeff]*\[/.test(row)) {
      section = undefined;
      continue;
    }
    const field = declaration.exec(row.slice(start));
    if (!section || !field) continue;
    const value = field[3] ? valueOf(row.slice(start + field[0].length), lines) : null;
    if (value === undefined) continue;
    const key = field[2].toLowerCase();
    const name = [section, subsection?.toLowerCase(), key].filter(part => part !== undefined).join('.');
    yield { section, subsection, key, name, value, offset: line.index + start + field[1].length };
  }
}

const setting = (config, name) => config.findLast(field => field.name === name);
const off = value => /^(?:false|no|off|0|)$/i.test(value);
const runsLfs = ({ name, value }) => !!value?.trim() && lfsKeys.test(name);

function configCommand(field, hookEnabled) {
  const { name, value, section, subsection, key } = field;
  if (!value?.trim()) return;
  if ((section === 'include' || section === 'includeif') && key === 'path') return 'Git config includes another configuration file.';
  if (section === 'hook' && subsection && key === 'command') {
    if (!off(hookEnabled.get(subsection))) return 'Git config declares a named hook command.';
    return;
  }
  if ((name === 'core.fsmonitor' || name.startsWith('pager.')) && boolean.test(value.trim())) return;
  if ((name === 'core.pager' && off(value.trim()))) return;
  if (name === 'core.fsmonitor' || gitProgram.test(name) || (section === 'alias' && value.trimStart().startsWith('!'))) {
    return 'Git config declares a command-capable setting.';
  }
}

const disabledHooks = (value, windows) => value === '/dev/null' || (windows && /^(?:\\\\\.\\)?nul$/i.test(value));

function suspiciousRemote({ section, subsection, key, value }) {
  if (section !== 'remote' || !subsection || !['url', 'pushurl'].includes(key) || value === null) return false;
  if (/[\s\x00-\x1f\x7f]|\\[tbn]/u.test(subsection) || /^\s|[\x00-\x1f\x7f]/.test(value)) return true;
  const match = /^([a-z][a-z\d+.-]*):\/\/([^/?#]*)/i.exec(value);
  if (!match) return /^https?:/i.test(value);
  const [, scheme, authority] = match;
  if (scheme.toLowerCase() === 'file') return false;
  if (!authority || /[\s\\]|%(?:0[0-9a-f]|1[0-9a-f]|7f|40|2f|5c|3f|23)/i.test(authority)) return true;
  if (authority.includes('@') && !(/^(?:ssh|git\+ssh|ssh\+git)$/i.test(scheme) && /^[^:@]+@[^@]+$/.test(authority))) return true;
  try { return !new URL(value).hostname; }
  catch { return true; }
}

module.exports = { configEntries, setting, runsLfs, idLfs, configCommand, disabledHooks, gitPath, off, suspiciousRemote };
