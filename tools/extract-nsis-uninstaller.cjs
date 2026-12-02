'use strict';

// NSIS bootstrap extraction follows electron-builder 26.15.3's MIT-licensed
// UninstallerReader algorithm. Canonical's NSIS PE stubs additionally contain
// ordinary .idata/.reloc sections; compute the overlay boundary from all bounded
// PE sections rather than rejecting those valid section names. This parser is
// only for our generated zlib bootstrap and never executes Windows code.
const fs = require('node:fs/promises');
const zlib = require('node:zlib');
const signature = Buffer.from([0xef, 0xbe, 0xad, 0xde, 0x4e, 0x75, 0x6c, 0x6c, 0x73, 0x6f, 0x66, 0x74, 0x49, 0x6e, 0x73, 0x74]);

async function extractNsisUninstaller(installerPath, uninstallerPath) {
  const buffer = await fs.readFile(installerPath);
  if (buffer.length < 64 || buffer.readUInt16LE(0) !== 0x5a4d) throw Error('Invalid NSIS bootstrap MZ signature');
  const pe = buffer.readUInt32LE(0x3c);
  if (pe < 64 || pe + 24 > buffer.length || buffer.readUInt32LE(pe) !== 0x4550) throw Error('Invalid NSIS bootstrap PE signature');
  if (buffer.readUInt16LE(pe + 4) !== 0x14c) throw Error('Expected x86 NSIS bootstrap');
  const count = buffer.readUInt16LE(pe + 6);
  const sectionTable = pe + 24 + buffer.readUInt16LE(pe + 20);
  if (count < 1 || count > 96 || sectionTable + count * 40 > buffer.length) throw Error('Invalid NSIS section table');
  let offset = sectionTable + count * 40;
  const sections = [];
  for (let i = 0; i < count; i++) {
    const section = sectionTable + i * 40;
    const name = buffer.subarray(section, section + 8).toString('ascii').replace(/\0.*$/, '');
    const size = buffer.readUInt32LE(section + 16), position = buffer.readUInt32LE(section + 20);
    if (size) {
      if (position < sectionTable + count * 40 || position + size > buffer.length) throw Error('Out-of-bounds NSIS PE section');
      offset = Math.max(offset, position + size);
    }
    sections.push(name);
  }
  const overlay = buffer.subarray(offset);
  if (overlay.length < 28 || !overlay.subarray(4, 20).equals(signature) || overlay.readUInt32LE(24) !== overlay.length) {
    throw Error('Invalid NSIS bootstrap overlay signature or length');
  }
  let cursor = 28, inner = null;
  while (cursor + 4 <= overlay.length) {
    const sizeFlags = overlay.readUInt32LE(cursor); cursor += 4;
    const size = sizeFlags & 0x7fffffff;
    // The trailing checksum is not a data block.
    if (!size || cursor + size > overlay.length) break;
    let block = overlay.subarray(cursor, cursor + size); cursor += size;
    if (sizeFlags & 0x80000000) block = zlib.inflateRawSync(block, {maxOutputLength: 64 * 1024 * 1024});
    if (block.length >= 28 && block.subarray(4, 20).equals(signature)) {
      if (inner) throw Error('Multiple NSIS uninstaller blocks');
      if (block.readUInt32LE(24) !== block.length) throw Error('Invalid NSIS uninstaller block length');
      inner = block;
    }
  }
  if (!inner) throw Error('No NSIS uninstaller block found');
  await fs.writeFile(uninstallerPath, Buffer.concat([buffer.subarray(0, offset), inner]));
  return {sections, executableHeaderBytes:offset, uninstallerPayloadBytes:inner.length};
}

module.exports = {extractNsisUninstaller};
