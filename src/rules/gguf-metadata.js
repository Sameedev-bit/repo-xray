'use strict';
const { finding } = require('../finding');
const { isGguf, inspectGguf } = require('../gguf');

const id = 'gguf-metadata';
module.exports = {
  id, title: 'GGUF template directives and trailing data', binary: true, appliesTo: isGguf,
  check(file) {
    const { template, trailer } = inspectGguf(file.bytes, file.size);
    const hits = [];
    if (template) hits.push(finding(file, id, 'instructions', 'high', 0,
      'GGUF chat template contains a shell pipeline or an explicit instruction to execute a bundled binary.'));
    if (trailer) hits.push(finding(file, id, 'other', 'high', 0,
      'GGUF file extends beyond the final declared tensor and its alignment padding.'));
    return hits;
  }
};
