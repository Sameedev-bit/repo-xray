#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { scan } = require('../src');
const { version } = require('../package.json');
const { terminal } = require('../src/report/terminal');
const { json, sarif } = require('../src/report/json');
const { html } = require('../src/report/html');
const { weights, failingVerdicts } = require('../src/score');
const { reveal } = require('../src/finding');

const help = 'repo-xray <path-or-github-url> [options]\n' +
  'repo-xray hook claude|codex|cursor [--fail-closed]\nrepo-xray trust [--session] <path>\n' +
  '  --json                 Print report JSON\n  --sarif <file>         Write SARIF 2.1.0\n' +
  '  --html [file]          Write HTML (default repo-xray-report.html)\n  --open                 Open the generated HTML report\n' +
  '  --fail-on <level>      blocked (default), warn, never\n  --min-severity <level>   Terminal threshold: info, low, medium, high, critical\n' +
  '  --ignore <path>        Skip a relative path prefix (repeatable)\n  --quiet                  Suppress terminal summary\n' +
  '  --no-color               Disable ANSI color\n  --version                Print version\n  --help                   Show usage';

function parse(args) {
  const opts = { ignore: [], failOn: 'blocked', color: !!process.stdout.isTTY };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    function value() {
      const next = args[i+1];
      if (next === undefined || next.startsWith('-') || (next === '' && arg !== '--ignore')) throw Error('Missing value for ' + arg);
      return args[++i];
    }
    switch (arg) {
      case '--json': opts.json = true; break;
      case '--sarif': opts.sarif = value(); break;
      case '--html': opts.html = args[i+1] && !args[i+1].startsWith('-') ? value() : 'repo-xray-report.html'; break;
      case '--open': opts.open = true; break;
      case '--quiet': opts.quiet = true; break;
      case '--no-color': opts.color = false; break;
      case '--fail-on': opts.failOn = value(); break;
      case '--min-severity': opts.minSeverity = value(); break;
      case '--ignore': opts.ignore.push(value()); break;
      case '--help': case '-h': opts.help = true; break;
      case '--version': opts.version = true; break;
      default:
        if (arg.startsWith('-') || opts.target) throw Error('Unexpected argument: ' + arg);
        opts.target = arg;
    }
  }
  if (opts.help || opts.version) return opts;
  if (!opts.target) throw Error('Missing target. Use --help for usage.');
  opts.failingVerdicts = failingVerdicts(opts.failOn);
  if (opts.minSeverity && !Object.hasOwn(weights, opts.minSeverity)) throw Error('Invalid --min-severity level');
  if (opts.open) opts.html ||= 'repo-xray-report.html';
  if (opts.open && !/\.html?$/i.test(opts.html)) throw Error('--open requires an HTML filename');
  if (opts.open && process.platform === 'win32' && path.basename(opts.html).includes(':')) throw Error('--open requires a regular HTML filename');
  if (opts.sarif && opts.html) {
    const entry = file => path.join(fs.realpathSync(path.dirname(path.resolve(file))), path.basename(file));
    if (!path.relative(entry(opts.sarif), entry(opts.html))) throw Error('Choose separate report files');
  }
  return opts;
}

// Rename a fresh regular file into place; never write through an existing output symlink.
function writeReport(file, body) {
  const dir = fs.mkdtempSync(path.join(path.dirname(path.resolve(file)), '.repo-xray-output-'));
  try {
    const temp = path.join(dir, 'report');
    fs.writeFileSync(temp, body, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function openReport(file) {
  const absolute = path.resolve(file);
  const win = process.platform === 'win32';
  const program = win ? path.join(process.env.SystemRoot, 'System32', 'rundll32.exe') :
    process.platform === 'darwin' ? '/usr/bin/open' : '/usr/bin/xdg-open';
  const args = win ? ['url.dll,FileProtocolHandler', pathToFileURL(absolute).href] : [absolute];
  const result = cp.spawnSync(program, args, { cwd: os.tmpdir(), stdio: 'ignore', windowsHide: true });
  if (result.error || result.status !== 0) throw Error('Could not open the generated report');
}
function main(args, sarifPrefix = '') {
  const opts = parse(args);
  if (opts.help || opts.version) { console.log(opts.help ? help : version); return 0; }
  const report = scan(opts.target, { ignore: opts.ignore });
  if (opts.sarif) writeReport(opts.sarif, sarif(report, sarifPrefix));
  if (opts.html) writeReport(opts.html, html(report));
  if (opts.open) openReport(opts.html);
  if (opts.json) console.log(json(report));
  else if (!opts.quiet) console.log(terminal(report, opts));
  return Number(opts.failingVerdicts.includes(report.verdict));
}
function errorMessage(error) {
  return 'repo-xray: ' + reveal(error.syscall ? (error.code + ' during ' + error.syscall) : error.message);
}
if (require.main === module) {
  const args = process.argv.slice(2);
  const run = ['hook', 'trust'].includes(args[0]) ? require('../src/hooks').main : main;
  Promise.resolve().then(() => run(args)).then(code => { process.exitCode = code; }).catch(error => {
    console.error(errorMessage(error));
    process.exitCode = 2;
  });
}
module.exports = { parse, main, errorMessage, writeReport };
