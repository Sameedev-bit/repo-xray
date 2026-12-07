'use strict';

const atom = /"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[a-zA-Z0-9_.-]+/;
const mapping = new RegExp('^(' + atom.source + '):(?:[ \\t]+|$)');
const flowKey = new RegExp(atom.source, 'y');
const nodeLimit = 4096;
const depthLimit = 32;
const space = ch => ch === ' ' || ch === '\t';
const quote = ch => ch === '"' || ch === "'";
const flowStart = ch => ch === '[' || ch === '{';

function quotedEnd(text, start) {
  const delimiter = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (delimiter === '"' && text[i] === '\\') i++;
    else if (text[i] === delimiter) {
      if (delimiter === "'" && text[i + 1] === "'") i++;
      else return i + 1;
    }
  }
  return -1;
}

function uncomment(text, start) {
  let flow = 0, atNode = true, quotedKey = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '#' && (i === start || space(text[i - 1]))) return text.slice(start, i).trimEnd();
    if (space(ch)) continue;
    if (atNode && quote(ch)) {
      const end = quotedEnd(text, i);
      if (end < 0) break;
      i = end - 1;
      atNode = false;
      quotedKey = true;
      continue;
    }
    if (atNode && flowStart(ch)) { flow++; continue; }
    if (flow && (ch === ']' || ch === '}')) flow--;
    atNode = (ch === ':' && (space(text[i + 1]) || (flow && (quotedKey || flowStart(text[i + 1]))))) ||
      (flow > 0 && ch === ',') || (atNode && ch === '-' && space(text[i + 1]));
    quotedKey = false;
  }
  return text.slice(start).trimEnd();
}

function yamlScalar(value) {
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return; }
  }
  return value;
}

// Flow collections share their node and nesting limits with the block reader.
function flowChildren(text, offset, depth, budget) {
  if (!flowStart(text[0])) return;
  let cursor = 0;
  function skipSpace() {
    while (space(text[cursor])) cursor++;
  }
  function collection(level) {
    if (level > depthLimit) return;
    const item = text[cursor++] === '[';
    const close = item ? ']' : '}';
    const children = [];
    skipSpace();
    while (text[cursor] !== close) {
      if (cursor >= text.length || --budget.nodes < 0) return;
      const node = { value: '', children: [], offset: offset + cursor };
      if (item) node.item = true;
      else {
        flowKey.lastIndex = cursor;
        const key = flowKey.exec(text)?.[0];
        if (!key) return;
        node.key = yamlScalar(key);
        cursor += key.length;
        skipSpace();
        if (text[cursor++] !== ':') return;
        if (!quote(key[0]) && text[cursor] && !/[ \t,\[\]{}]/.test(text[cursor])) return;
        skipSpace();
      }
      if (flowStart(text[cursor])) {
        const nested = collection(level + 1);
        if (!nested) return;
        node.children = nested;
      } else {
        const start = cursor;
        if (quote(text[cursor])) {
          cursor = quotedEnd(text, cursor);
          if (cursor < 0) return;
        } else {
          while (cursor < text.length && !/[,\[\]{}]/.test(text[cursor])) cursor++;
        }
        node.value = text.slice(start, cursor).trimEnd();
      }
      children.push(node);
      skipSpace();
      if (text[cursor] === close) break;
      if (text[cursor++] !== ',') return;
      skipSpace();
    }
    cursor++;
    return children;
  }
  const children = collection(depth);
  if (cursor === text.length) return children;
}

// A bounded reader for block YAML and single-line flow collections. Scalar blocks are opaque.
function yamlBlock(text, offset = 0) {
  const root = { indent: -1, children: [] };
  const stack = [root];
  const budget = { nodes: nodeLimit };
  let block;
  for (const line of text.matchAll(/[^\n]+/g)) {
    const raw = line[0].replace(/\r$/, '');
    const indent = /^ */.exec(raw)[0].length;
    const content = uncomment(raw, indent);
    if (!content || content.startsWith('\t')) continue;
    if (block !== undefined && indent > block) continue;
    block = undefined;
    if (indent === 0 && /^(?:---|\.\.\.)$/.test(content)) {
      if (budget.nodes !== nodeLimit) break;
      continue;
    }
    const item = /^-(?: +|$)/.exec(content);
    while (stack.at(-1).indent > indent ||
      (stack.at(-1).indent === indent && (!item || stack.at(-1).item || stack.at(-1).value))) stack.pop();
    let owner = stack.at(-1);
    if (item) {
      if (--budget.nodes < 0 || stack.length > depthLimit) break;
      owner = { indent, item: true, value: '', children: [], offset: offset + line.index + indent };
      stack.at(-1).children.push(owner);
      stack.push(owner);
    }
    const itemWidth = item?.[0].length ?? 0;
    const rest = content.slice(itemWidth);
    const column = indent + itemWidth;
    const at = offset + line.index + column;
    const key = mapping.exec(rest);
    if (!key) {
      if (item) {
        const flow = flowChildren(rest, at, stack.length, budget);
        if (flow) owner.children = flow;
        else owner.value = rest;
      }
      continue;
    }
    if (--budget.nodes < 0 || stack.length > depthLimit) break;
    const node = { indent: column, key: yamlScalar(key[1]), value: rest.slice(key[0].length),
      children: [], offset: at };
    owner.children.push(node);
    const flow = flowChildren(node.value, at + key[0].length, stack.length + 1, budget);
    if (flow) { node.children = flow; node.value = ''; }
    else if (/^[|>][+-]?\d?[+-]?$/.test(node.value)) block = column;
    else stack.push(node);
  }
  return root;
}

const yamlField = (node, key) => node?.children.findLast(child => child.key === key);
function* yamlValues(node) {
  if (!node) return;
  if (node.value) {
    if (!flowStart(node.value[0])) yield [yamlScalar(node.value), node.offset];
    return;
  }
  for (const item of node.children) if (item.item && item.value) yield [yamlScalar(item.value), item.offset];
}

module.exports = { yamlBlock, yamlField, yamlScalar, yamlValues };
