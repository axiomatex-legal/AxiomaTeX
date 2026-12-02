'use strict';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function imageData(base64, maxBytes = MAX_IMAGE_BYTES) {
  if (typeof base64 !== 'string' || !base64.length || base64.length > Math.ceil(maxBytes / 3) * 4 ||
      base64.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
    throw new Error('Use a valid PNG or JPEG image no larger than 20 MB.');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > maxBytes) throw new Error('The image is too large.');
  return identifyImage(bytes);
}

function identifyImage(bytes) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('Use an image no larger than 20 MB.');
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('ascii', 12, 16) === 'IHDR') {
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!width || !height || width > 16000 || height > 16000 || width * height > 64_000_000) throw new Error('The image dimensions are too large.');
    return {bytes, mime: 'image/png', extension: 'png', width, height};
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    // Check the SOF dimensions before the PDF engine or browser allocates pixels.
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos++] !== 0xff) break;
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(pos);
      if (length < 2 || pos + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 8) break;
        const height = bytes.readUInt16BE(pos + 3), width = bytes.readUInt16BE(pos + 5);
        if (!width || !height || width > 16000 || height > 16000 || width * height > 64_000_000) throw new Error('The image dimensions are too large.');
        return {bytes, mime: 'image/jpeg', extension: 'jpg', width, height};
      }
      pos += length;
    }
    throw new Error('The JPEG image is incomplete or unsupported.');
  }
  throw new Error('Only PNG and JPEG images can be stored. Convert this image to PNG first.');
}

module.exports = {MAX_IMAGE_BYTES, imageData, identifyImage};
