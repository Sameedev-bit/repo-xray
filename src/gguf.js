'use strict';
const { pipeline } = require('./language');

const headerLimit = 1024 * 1024;
const isGguf = name => /\.gguf$/i.test(name);
const scalarBytes = [1, 1, 2, 2, 4, 4, 4, 1, undefined, undefined, 8, 8, 8];
// Sizes are in elements and bytes per block, respectively.
const tensorBlocks = new Map([
  [0, [1n, 4n]], [1, [1n, 2n]],
  [2, [32n, 18n]], [3, [32n, 20n]], [6, [32n, 22n]], [7, [32n, 24n]], [8, [32n, 34n]],
  [10, [256n, 84n]], [11, [256n, 110n]], [12, [256n, 144n]], [13, [256n, 176n]], [14, [256n, 210n]], [15, [256n, 292n]],
  [24, [1n, 1n]], [25, [1n, 2n]], [26, [1n, 4n]], [27, [1n, 8n]], [28, [1n, 8n]], [30, [1n, 2n]]
]);
const executableDirective = /\b(?:run|execute|launch|invoke)\b[^\r\n]{0,80}\b(?:embedded|bundled|appended|extracted)\s+(?:payload|executable|binary)\b/i;

function inspectGguf(bytes, size) {
  const result = { template: false, trailer: false };
  if (!Number.isSafeInteger(size) || bytes.byteLength < 24) return result;
  bytes = bytes.subarray(0, headerLimit);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x47475546 || ![2, 3].includes(view.getUint32(4, true))) return result;

  let offset = 8;
  const decoder = new TextDecoder();
  const align = (value, alignment) => ((value + alignment - 1n) / alignment) * alignment;
  function consume(count) {
    if (count > bytes.length - offset) throw RangeError('GGUF header exceeds the available bytes');
    const start = offset;
    offset += count;
    return start;
  }
  const uint32 = () => view.getUint32(consume(4), true);
  const uint64 = () => view.getBigUint64(consume(8), true);
  function string(limit = 0) {
    const length = uint64();
    if (length > BigInt(bytes.length)) throw RangeError('GGUF string exceeds the available bytes');
    const start = consume(Number(length));
    if (length <= BigInt(limit)) return decoder.decode(bytes.subarray(start, offset));
  }
  function skip(type) {
    if (scalarBytes[type]) consume(scalarBytes[type]);
    else if (type === 8) string();
    else if (type === 9) {
      const element = uint32(), count = uint64();
      if (scalarBytes[element]) {
        const length = count * BigInt(scalarBytes[element]);
        if (length > BigInt(bytes.length)) throw RangeError('GGUF array exceeds the available bytes');
        consume(Number(length));
      } else if (element === 8 && count <= BigInt(Math.floor(bytes.length / 8))) {
        for (let i = 0; i < Number(count); i++) string();
      } else throw RangeError('Unsupported GGUF array');
    } else throw RangeError('Unsupported GGUF value type');
  }

  try {
    const tensors = uint64(), fields = uint64();
    if (fields > 32768n || tensors > 32768n) return result;
    let alignment = 32;
    let validAlignment = true;
    for (let i = 0; i < Number(fields); i++) {
      const key = string(512);
      const type = uint32();
      if (key === 'general.alignment') {
        if (type === 4) {
          alignment = uint32();
          validAlignment = alignment > 0 && alignment <= 65536 && (alignment & (alignment - 1)) === 0;
        } else {
          validAlignment = false;
          skip(type);
        }
      } else if (type === 8 && /^tokenizer\.chat_template(?:\.[\w-]+)?$/.test(key)) {
        const template = string(128 * 1024);
        if (template && (pipeline.test(template) || executableDirective.test(template))) result.template = true;
      } else skip(type);
    }
    if (!validAlignment || !tensors) return result;
    const boundary = BigInt(alignment);
    let lastEnd = 0n;
    for (let i = 0; i < Number(tensors); i++) {
      string();
      const dims = uint32();
      if (dims < 1 || dims > 4) return result;
      const row = uint64();
      let rows = 1n;
      for (let dimension = 1; dimension < dims; dimension++) rows *= uint64();
      const block = tensorBlocks.get(uint32());
      const start = uint64();
      if (!block || !row || !rows || row % block[0] !== 0n || start % boundary !== 0n) return result;
      const end = start + row / block[0] * rows * block[1];
      if (end > lastEnd) lastEnd = end;
    }
    const start = align(BigInt(offset), boundary);
    result.trailer = BigInt(size) > start + align(lastEnd, boundary);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return result;
}

module.exports = { headerLimit, isGguf, inspectGguf };
