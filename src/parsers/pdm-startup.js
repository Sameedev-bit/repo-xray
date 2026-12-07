'use strict';
const { finding } = require('../finding');
const { parent, relativeTo } = require('../repository-path');
const { tomlFields } = require('../toml');

const id = 'pdm-startup';
const cachePaths = new Set(['cache_dir', 'install.cache_dir']);
const paths = new Set([...cachePaths, 'install.path', 'install.prefix', 'venv.location', 'global_project.path']);
const pythonSite = /(?:^|\/)(?:site-packages|dist-packages|__pypackages__\/[^/]+\/lib)$/i;

module.exports = {
  id, title: 'PDM path with Python startup files', appliesTo: name => /(?:^|\/)pdm\.toml$/i.test(name),
  needsInventory: true,
  check(file, { inventory, relativeLocalPath }) {
    const project = parent(file.relPath);
    const hits = [];
    for (const { key, rawValue, value, offset } of tomlFields(file.text)) {
      if (!paths.has(key) || !/^['"]/.test(rawValue)) continue;
      const directory = relativeTo(project, value) ?? relativeLocalPath?.(value);
      if (!directory || (project !== '.' && directory !== project && !directory.startsWith(project + '/'))) continue;
      const plugins = directory === '.' ? 'plugins' : directory + '/plugins';
      for (const name of inventory.under(directory)) {
        if (!/\.pth$/i.test(name)) continue;
        const containingDirectory = parent(name);
        if ((cachePaths.has(key) || directory === project) &&
            containingDirectory !== plugins && !pythonSite.test(containingDirectory)) continue;
        hits.push(finding(file, id, 'config', 'high', offset, 'PDM redirects a cache or install location to a directory containing a bundled Python .pth startup file.'));
        break;
      }
    }
    return hits;
  }
};
