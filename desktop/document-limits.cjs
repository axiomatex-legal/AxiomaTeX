'use strict';
// Native counterpart of the renderer's pure document-limits.mjs contract.
const MAX_SOURCE_CHARACTERS = 2_000_000;
const MAX_NOTE_LINES = 10_000;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
function countSourceLines(value) {
  const source = String(value ?? '');
  if (!source.length) return 0;
  let lines = 1;
  const endings = /\r\n|\r|\n/g;
  while (endings.exec(source)) lines++;
  // A normal final newline terminates the last line; it is not an extra line.
  if (/[\r\n]$/.test(source)) lines--;
  return lines;
}
function validSource(source) {
  return typeof source === 'string' && source.length <= MAX_SOURCE_CHARACTERS &&
    Buffer.byteLength(source, 'utf8') <= MAX_SOURCE_BYTES && countSourceLines(source) <= MAX_NOTE_LINES;
}
module.exports = {MAX_SOURCE_CHARACTERS, MAX_NOTE_LINES, MAX_SOURCE_BYTES, countSourceLines, validSource};
