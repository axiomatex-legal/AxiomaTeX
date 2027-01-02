const MAX_BYTES = 128 * 1024 * 1024;
const MAX_DIMENSION = 16384;
const MAX_PIXELS = 64 * 1000 * 1000;

export const SUPPORTED_IMAGE_EXTENSIONS = Object.freeze([
  'png', 'apng',
  'jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp',
  'gif',
  'webp',
  'bmp', 'dib',
  'svg',
  'avif',
  'ico', 'cur',
  'tif', 'tiff',
  'ppm', 'pgm', 'pbm', 'pnm',
  'tga',
  'xbm',
  'heic', 'heif',
  'jxl',
]);

const EXTENSION_FORMATS = Object.freeze({
  png: {format: 'png', label: 'PNG', mime: 'image/png', kind: 'native'},
  apng: {format: 'apng', label: 'APNG', mime: 'image/apng', kind: 'native'},
  jpg: {format: 'jpeg', label: 'JPEG', mime: 'image/jpeg', kind: 'native'},
  jpeg: {format: 'jpeg', label: 'JPEG', mime: 'image/jpeg', kind: 'native'},
  jpe: {format: 'jpeg', label: 'JPEG', mime: 'image/jpeg', kind: 'native'},
  jfif: {format: 'jpeg', label: 'JPEG', mime: 'image/jpeg', kind: 'native'},
  pjpeg: {format: 'jpeg', label: 'JPEG', mime: 'image/jpeg', kind: 'native'},
  pjp: {format: 'jpeg', label: 'JPEG', mime: 'image/jpeg', kind: 'native'},
  gif: {format: 'gif', label: 'GIF', mime: 'image/gif', kind: 'native'},
  webp: {format: 'webp', label: 'WebP', mime: 'image/webp', kind: 'native'},
  bmp: {format: 'bmp', label: 'BMP', mime: 'image/bmp', kind: 'native'},
  dib: {format: 'bmp', label: 'BMP', mime: 'image/bmp', kind: 'dib'},
  svg: {format: 'svg', label: 'SVG', mime: 'image/svg+xml', kind: 'native'},
  avif: {format: 'avif', label: 'AVIF', mime: 'image/avif', kind: 'native'},
  ico: {format: 'ico', label: 'ICO', mime: 'image/x-icon', kind: 'native'},
  cur: {format: 'cur', label: 'CUR', mime: 'image/x-icon', kind: 'native'},
  tif: {format: 'tiff', label: 'TIFF', mime: 'image/tiff', kind: 'tiff'},
  tiff: {format: 'tiff', label: 'TIFF', mime: 'image/tiff', kind: 'tiff'},
  ppm: {format: 'pnm', label: 'PPM', mime: 'image/x-portable-pixmap', kind: 'pnm'},
  pgm: {format: 'pnm', label: 'PGM', mime: 'image/x-portable-graymap', kind: 'pnm'},
  pbm: {format: 'pnm', label: 'PBM', mime: 'image/x-portable-bitmap', kind: 'pnm'},
  pnm: {format: 'pnm', label: 'PNM', mime: 'image/x-portable-anymap', kind: 'pnm'},
  tga: {format: 'tga', label: 'TGA', mime: 'image/x-tga', kind: 'tga'},
  xbm: {format: 'xbm', label: 'XBM', mime: 'image/x-xbitmap', kind: 'xbm'},
  heic: {format: 'heic', label: 'HEIC', mime: 'image/heic', kind: 'native'},
  heif: {format: 'heif', label: 'HEIF', mime: 'image/heif', kind: 'native'},
  jxl: {format: 'jxl', label: 'JPEG XL', mime: 'image/jxl', kind: 'native'},
});

function fileExtension(name = '') {
  const clean = String(name || '').trim();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : '';
}

export function isSupportedImageFileName(name = '') {
  const ext = fileExtension(name);
  return Boolean(ext && Object.hasOwn(EXTENSION_FORMATS, ext));
}

function ascii(bytes, start, end) {
  let out = '';
  const limit = Math.min(bytes.length, end);
  for (let i = start; i < limit; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function hasApngSignature(bytes) {
  let offset = 8;
  while (offset + 8 <= Math.min(bytes.length, 4096)) {
    const length = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
    const type = ascii(bytes, offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    offset += 12 + length;
  }
  return false;
}

function looksLikeSvg(bytes) {
  const head = new TextDecoder('utf-8', {fatal: false}).decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const trimmed = head.replace(/^\uFEFF/, '').trimStart();
  if (!trimmed.startsWith('<')) return false;
  return /<svg[\s>/]/i.test(trimmed);
}

function looksLikeXbm(bytes) {
  const head = ascii(bytes, 0, Math.min(bytes.length, 2048));
  return /#define\s+\w+_width\s+\d+/i.test(head) && /#define\s+\w+_height\s+\d+/i.test(head);
}

function validateTgaHeader(bytes) {
  if (bytes.length < 18) return {ok: false, error: 'TGA file is truncated.'};
  const idLength = bytes[0];
  const colorMapType = bytes[1];
  const imageType = bytes[2];
  const cmLength = bytes[5] | (bytes[6] << 8);
  const cmBits = bytes[7];
  const width = bytes[12] | (bytes[13] << 8);
  const height = bytes[14] | (bytes[15] << 8);
  const pixelDepth = bytes[16];
  if (colorMapType > 1) return {ok: false, error: 'Unsupported TGA color map type.'};
  if (![1, 2, 3, 9, 10, 11].includes(imageType)) return {ok: false, error: 'Unsupported TGA image type.'};
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    return {ok: false, error: `Image dimensions (${width} × ${height}) exceed the safe viewer limit.`};
  }
  if (imageType === 1 || imageType === 9) {
    if (colorMapType !== 1) return {ok: false, error: 'Color-mapped TGA is missing a color map.'};
    if (![8, 16].includes(pixelDepth)) return {ok: false, error: 'Unsupported TGA color-mapped pixel depth.'};
    if (cmLength > 0 && ![15, 16, 24, 32].includes(cmBits)) return {ok: false, error: 'Unsupported TGA color map entry size.'};
  } else if (imageType === 3 || imageType === 11) {
    if (![8, 16].includes(pixelDepth)) return {ok: false, error: 'Unsupported TGA grayscale pixel depth.'};
    if (colorMapType === 1 && cmLength > 0 && ![8, 15, 16, 24, 32].includes(cmBits)) {
      return {ok: false, error: 'Unsupported TGA color map entry size.'};
    }
  } else {
    if (![15, 16, 24, 32].includes(pixelDepth)) return {ok: false, error: 'Unsupported TGA truecolor pixel depth.'};
    if (colorMapType === 1 && cmLength > 0 && ![8, 15, 16, 24, 32].includes(cmBits)) {
      return {ok: false, error: 'Unsupported TGA color map entry size.'};
    }
  }
  const cmEntryBytes = colorMapType === 1 ? Math.ceil(cmBits / 8) : 0;
  if (18 + idLength + cmLength * cmEntryBytes > bytes.length) {
    return {ok: false, error: 'TGA file is truncated.'};
  }
  return {ok: true};
}

function looksLikeTga(bytes) {
  return validateTgaHeader(bytes).ok;
}

export function detectLocalImageFormat(value, name = '') {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  const ext = fileExtension(name);
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
    && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A) {
    return hasApngSignature(bytes) ? EXTENSION_FORMATS.apng : EXTENSION_FORMATS.png;
  }
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return EXTENSION_FORMATS.jpeg;
  }
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a')) {
    return EXTENSION_FORMATS.gif;
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return EXTENSION_FORMATS.webp;
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4D) {
    return EXTENSION_FORMATS.bmp;
  }
  if (bytes.length >= 4 && (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2A && bytes[3] === 0x00)
    || (bytes[0] === 0x4D && bytes[1] === 0x4D && bytes[2] === 0x00 && bytes[3] === 0x2A)
  )) {
    return EXTENSION_FORMATS.tiff;
  }
  if (bytes.length >= 22 && bytes[0] === 0x00 && bytes[1] === 0x00 && (bytes[2] === 0x01 || bytes[2] === 0x02) && bytes[3] === 0x00) {
    const count = bytes[4] | (bytes[5] << 8);
    if (count >= 1 && 6 + count * 16 <= bytes.length) {
      return bytes[2] === 0x02 ? EXTENSION_FORMATS.cur : EXTENSION_FORMATS.ico;
    }
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp') {
    const boxLen = Math.min(bytes.length, Math.max(16, ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0));
    const brands = ascii(bytes, 8, Math.min(boxLen, 64));
    if (brands.includes('avif') || brands.includes('avis') || (brands.includes('mif1') && ext === 'avif')) return EXTENSION_FORMATS.avif;
    if (brands.includes('heic') || brands.includes('heix') || brands.includes('hevc') || brands.includes('msf1') || brands.includes('mif1')) return EXTENSION_FORMATS.heic;
  }
  if ((bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0x0A)
    || (bytes.length >= 12 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x00 && bytes[3] === 0x0C && ascii(bytes, 4, 8) === 'JXL ')) {
    return EXTENSION_FORMATS.jxl;
  }
  if (bytes.length >= 3 && bytes[0] === 0x50 && bytes[1] >= 0x31 && bytes[1] <= 0x36
    && (bytes[2] === 0x20 || bytes[2] === 0x09 || bytes[2] === 0x0A || bytes[2] === 0x0D || bytes[2] === 0x23)) {
    const labels = ['PBM', 'PGM', 'PPM', 'PBM', 'PGM', 'PPM'];
    return {format: 'pnm', label: labels[bytes[1] - 0x31], mime: 'image/x-portable-anymap', kind: 'pnm'};
  }
  if (looksLikeSvg(bytes)) {
    return EXTENSION_FORMATS.svg;
  }
  if (looksLikeXbm(bytes)) {
    return EXTENSION_FORMATS.xbm;
  }
  if (ext === 'dib') {
    if (bytes.length >= 12) {
      const headerSize = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
      if ([12, 40, 52, 56, 108, 124].includes(headerSize) && bytes.length >= headerSize) {
        return EXTENSION_FORMATS.dib;
      }
    }
    return null;
  }
  if (ext === 'tga') {
    return looksLikeTga(bytes) ? EXTENSION_FORMATS.tga : null;
  }
  if (ext && Object.hasOwn(EXTENSION_FORMATS, ext)) {
    return EXTENSION_FORMATS[ext];
  }
  return null;
}

export function validLocalImageBytes(value, name = '') {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  if (!bytes.length || bytes.length > MAX_BYTES) {
    throw new Error('Choose an image file smaller than 128 MB.');
  }
  const format = detectLocalImageFormat(bytes, name);
  if (!format) {
    throw new Error('This file is not a recognized image format.');
  }
  return bytes;
}

function assertDimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('Invalid image dimensions.');
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    throw new Error(`Image dimensions (${width} × ${height}) exceed the safe viewer limit.`);
  }
}

function normalizeSvgDimensions(width, height) {
  const w = Number(width), h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('Invalid image dimensions.');
  }
  const scale = Math.min(1, MAX_DIMENSION / w, MAX_DIMENSION / h, Math.sqrt(MAX_PIXELS / (w * h)));
  let nw = scale < 1 ? Math.floor(w * scale) : Math.round(w);
  let nh = scale < 1 ? Math.floor(h * scale) : Math.round(h);
  if (nw > MAX_DIMENSION) nw = MAX_DIMENSION;
  if (nh > MAX_DIMENSION) nh = MAX_DIMENSION;
  while (nw * nh > MAX_PIXELS && (nw > 1 || nh > 1)) {
    if (nw >= nh) nw--; else nh--;
  }
  assertDimensions(nw, nh);
  return {width: nw, height: nh};
}

function sniffBasicDimensions(bytes, format) {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if ((format === 'png' || format === 'apng') && bytes.length >= 24 && ascii(bytes, 12, 16) === 'IHDR') {
      return {width: view.getUint32(16, false), height: view.getUint32(20, false)};
    }
    if (format === 'gif' && bytes.length >= 10) {
      return {width: view.getUint16(6, true), height: view.getUint16(8, true)};
    }
    if (format === 'bmp' && bytes.length >= 26) {
      const hs = view.getUint32(14, true);
      if (hs === 12) return {width: view.getUint16(18, true), height: view.getUint16(20, true)};
      if (hs >= 40) {
        const rawW = view.getInt32(18, true), rawH = view.getInt32(22, true);
        return {width: rawW > 0 ? rawW : 0, height: Math.abs(rawH)};
      }
    }
    if (format === 'jpeg') {
      let i = 2;
      while (i + 3 < bytes.length) {
        if (bytes[i] !== 0xFF) { i++; continue; }
        while (i < bytes.length && bytes[i] === 0xFF) i++;
        if (i >= bytes.length) break;
        const marker = bytes[i++];
        if (marker === 0xD8 || marker === 0xD9 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
        if (marker === 0xDA || i + 2 > bytes.length) break;
        const segLen = (bytes[i] << 8) | bytes[i + 1];
        if (segLen < 2 || i + segLen > bytes.length) break;
        if ((marker >= 0xC0 && marker <= 0xCF) && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC && segLen >= 7) {
          return {height: (bytes[i + 3] << 8) | bytes[i + 4], width: (bytes[i + 5] << 8) | bytes[i + 6]};
        }
        i += segLen;
      }
    }
    if ((format === 'ico' || format === 'cur') && bytes.length >= 22) {
      const count = Math.min(view.getUint16(4, true) || 1, 256);
      let maxW = 0, maxH = 0;
      for (let idx = 0; idx < count && 6 + (idx + 1) * 16 <= bytes.length; idx++) {
        const off = 6 + idx * 16;
        let w = bytes[off] || 256;
        let h = bytes[off + 1] || 256;
        const dataOffset = view.getUint32(off + 12, true);
        if (dataOffset + 24 <= bytes.length && bytes[dataOffset] === 0x89 && ascii(bytes, dataOffset + 1, dataOffset + 4) === 'PNG' && ascii(bytes, dataOffset + 12, dataOffset + 16) === 'IHDR') {
          w = view.getUint32(dataOffset + 16, false);
          h = view.getUint32(dataOffset + 20, false);
        }
        if (w > maxW) maxW = w;
        if (h > maxH) maxH = h;
      }
      return {width: maxW, height: maxH};
    }
    if (format === 'webp' && bytes.length >= 30) {
      const chunk = ascii(bytes, 12, 16);
      if (chunk === 'VP8 ' && bytes.length >= 30) {
        return {width: view.getUint16(26, true) & 0x3FFF, height: view.getUint16(28, true) & 0x3FFF};
      }
      if (chunk === 'VP8L' && bytes.length >= 25) {
        const b0 = bytes[21], b1 = bytes[22], b2 = bytes[23], b3 = bytes[24];
        return {width: 1 + (((b1 & 0x3F) << 8) | b0), height: 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))};
      }
      if (chunk === 'VP8X' && bytes.length >= 30) {
        return {
          width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
          height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
        };
      }
    }
  } catch {}
  return {width: 0, height: 0};
}

function wrapDibAsBmp(dibBytes) {
  if (dibBytes.length >= 2 && dibBytes[0] === 0x42 && dibBytes[1] === 0x4D) return dibBytes;
  const view = new DataView(dibBytes.buffer, dibBytes.byteOffset, dibBytes.byteLength);
  const headerSize = view.getUint32(0, true);
  let bitsPerPixel = 32;
  let colorsUsed = 0;
  let compression = 0;
  if (headerSize === 12) {
    bitsPerPixel = view.getUint16(10, true);
  } else if (dibBytes.byteLength >= 36) {
    bitsPerPixel = view.getUint16(14, true);
    compression = view.getUint32(16, true);
    colorsUsed = view.getUint32(32, true);
  }
  let paletteBytes = 0;
  if (bitsPerPixel <= 8) {
    const entries = colorsUsed || (1 << bitsPerPixel);
    paletteBytes = entries * (headerSize === 12 ? 3 : 4);
  } else if (compression === 3 && headerSize === 40) {
    paletteBytes = 12;
  }
  const pixelOffset = 14 + headerSize + paletteBytes;
  const totalSize = 14 + dibBytes.byteLength;
  const out = new Uint8Array(totalSize);
  const outView = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4D;
  outView.setUint32(2, totalSize, true);
  outView.setUint32(10, Math.min(totalSize, pixelOffset), true);
  out.set(dibBytes, 14);
  return out;
}

function decompressPackBits(src, expectedLength) {
  const out = new Uint8Array(expectedLength);
  let si = 0, di = 0;
  while (si < src.length && di < expectedLength) {
    let n = src[si++];
    if (n > 127) n -= 256;
    if (n >= 0) {
      const count = n + 1;
      for (let i = 0; i < count && si < src.length && di < expectedLength; i++) {
        out[di++] = src[si++];
      }
    } else if (n !== -128) {
      const count = 1 - n;
      const val = si < src.length ? src[si++] : 0;
      for (let i = 0; i < count && di < expectedLength; i++) {
        out[di++] = val;
      }
    }
  }
  return out;
}

function decompressTiffLzw(src, expectedLength) {
  const out = new Uint8Array(expectedLength);
  let outPos = 0;
  let bitPos = 0;
  const totalBits = src.length * 8;
  const CLEAR = 256, EOI = 257;
  let codeSize = 9;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  const temp = new Uint8Array(4097);
  let nextCode = 258;
  let oldCode = -1;

  const resetTable = () => {
    length.fill(0, 256);
    for (let i = 0; i < 256; i++) {
      prefix[i] = -1;
      suffix[i] = i;
      length[i] = 1;
    }
    nextCode = 258;
    codeSize = 9;
    oldCode = -1;
  };

  const readCode = () => {
    if (bitPos + codeSize > totalBits) return EOI;
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const b = bitPos + i;
      code = (code << 1) | ((src[b >> 3] >> (7 - (b & 7))) & 1);
    }
    bitPos += codeSize;
    return code;
  };

  const writeString = code => {
    const len = length[code];
    if (!len || len > 4096) return 0;
    let cur = code;
    for (let i = len - 1; i >= 0; i--) {
      if (cur < 0 || cur >= 4096) return 0;
      temp[i] = suffix[cur];
      cur = prefix[cur];
    }
    const first = temp[0];
    const limit = Math.min(len, expectedLength - outPos);
    for (let i = 0; i < limit; i++) out[outPos + i] = temp[i];
    outPos += limit;
    return first;
  };

  resetTable();
  while (outPos < expectedLength) {
    const code = readCode();
    if (code === EOI) break;
    if (code === CLEAR) {
      resetTable();
      let firstCode = readCode();
      while (firstCode === CLEAR) {
        resetTable();
        firstCode = readCode();
      }
      if (firstCode === EOI || firstCode < 0 || firstCode >= 256) break;
      writeString(firstCode);
      oldCode = firstCode;
      continue;
    }
    if (oldCode < 0) {
      if (code >= 0 && code < 256) {
        writeString(code);
        oldCode = code;
        continue;
      }
      break;
    }
    if (code < 0 || code >= 4096) break;
    let firstChar;
    if (code < nextCode) {
      if (!length[code]) break;
      firstChar = writeString(code);
    } else if (code === nextCode) {
      const prevLen = length[oldCode];
      if (!prevLen || prevLen >= 4096) break;
      let cur = oldCode;
      for (let i = prevLen - 1; i >= 0; i--) {
        if (cur < 0 || cur >= 4096) break;
        temp[i] = suffix[cur];
        cur = prefix[cur];
      }
      firstChar = temp[0];
      temp[prevLen] = firstChar;
      const limit = Math.min(prevLen + 1, expectedLength - outPos);
      for (let i = 0; i < limit; i++) out[outPos + i] = temp[i];
      outPos += limit;
    } else {
      break;
    }
    if (nextCode < 4096) {
      if (length[oldCode] >= 4096) break;
      prefix[nextCode] = oldCode;
      suffix[nextCode] = firstChar;
      length[nextCode] = length[oldCode] + 1;
      nextCode++;
      if (nextCode === 511 && codeSize === 9) codeSize = 10;
      else if (nextCode === 1023 && codeSize === 10) codeSize = 11;
      else if (nextCode === 2047 && codeSize === 11) codeSize = 12;
    }
    oldCode = code;
  }
  return out;
}

function applyHorizontalPredictor(chunk, width, rows, samplesPerPixel, bitsPerSample, little = false) {
  if (bitsPerSample === 8) {
    const stride = width * samplesPerPixel;
    for (let r = 0; r < rows; r++) {
      const rowStart = r * stride;
      for (let i = samplesPerPixel; i < stride && rowStart + i < chunk.length; i++) {
        chunk[rowStart + i] = (chunk[rowStart + i] + chunk[rowStart + i - samplesPerPixel]) & 0xFF;
      }
    }
  } else if (bitsPerSample === 16) {
    const stride = width * samplesPerPixel * 2;
    const step = samplesPerPixel * 2;
    for (let r = 0; r < rows; r++) {
      const rowStart = r * stride;
      for (let i = step; i + 1 < stride && rowStart + i + 1 < chunk.length; i += 2) {
        const cur = little
          ? (chunk[rowStart + i] | (chunk[rowStart + i + 1] << 8))
          : ((chunk[rowStart + i] << 8) | chunk[rowStart + i + 1]);
        const prev = little
          ? (chunk[rowStart + i - step] | (chunk[rowStart + i - step + 1] << 8))
          : ((chunk[rowStart + i - step] << 8) | chunk[rowStart + i - step + 1]);
        const sum = (cur + prev) & 0xFFFF;
        if (little) {
          chunk[rowStart + i] = sum & 0xFF;
          chunk[rowStart + i + 1] = (sum >> 8) & 0xFF;
        } else {
          chunk[rowStart + i] = (sum >> 8) & 0xFF;
          chunk[rowStart + i + 1] = sum & 0xFF;
        }
      }
    }
  }
}

const ALLOWED_TIFF_TAGS = new Set([256, 257, 258, 259, 262, 273, 277, 278, 279, 284, 317, 320, 322, 323, 324, 325]);
const TIFF_CHUNK_ARRAY_TAGS = new Set([273, 279, 324, 325]);
const MAX_TIFF_IFD_ENTRIES = 4096;
const MAX_TIFF_CHUNK_BYTES = 64 * 1024 * 1024;
const MAX_TIFF_TOTAL_DECODED_BYTES = 256 * 1024 * 1024;

export function decodeBaselineTiffToRGBA(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  if (bytes.length < 8) throw new Error('TIFF file is truncated.');
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  const big = bytes[0] === 0x4D && bytes[1] === 0x4D;
  if (!little && !big) throw new Error('Invalid TIFF byte-order header.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, little) !== 42) throw new Error('Unsupported TIFF version.');
  const ifdOffset = view.getUint32(4, little);
  if (ifdOffset + 2 > bytes.byteLength) throw new Error('TIFF directory is out of bounds.');

  const entryCount = view.getUint16(ifdOffset, little);
  if (entryCount > MAX_TIFF_IFD_ENTRIES) throw new Error('TIFF directory exceeds safe entry limit.');
  const TYPE_SIZES = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8};
  const tags = new Map();

  for (let i = 0; i < entryCount; i++) {
    const pos = ifdOffset + 2 + i * 12;
    if (pos + 12 > bytes.byteLength) break;
    const tag = view.getUint16(pos, little);
    if (!ALLOWED_TIFF_TAGS.has(tag)) continue;
    const type = view.getUint16(pos + 2, little);
    const count = view.getUint32(pos + 4, little);
    const unit = TYPE_SIZES[type];
    if (!unit) continue;
    const maxCount = tag === 320 ? 196_608 : TIFF_CHUNK_ARRAY_TAGS.has(tag) ? 262_144 : 64;
    const byteLen = count * unit;
    const valueOffset = byteLen <= 4 ? pos + 8 : view.getUint32(pos + 8, little);
    if (valueOffset > bytes.byteLength || byteLen > bytes.byteLength - valueOffset) continue;
    if (count > maxCount) throw new Error('TIFF tag exceeds safe size limit.');
    const values = [];
    for (let j = 0; j < count; j++) {
      const p = valueOffset + j * unit;
      if (type === 1 || type === 2 || type === 7) values.push(bytes[p]);
      else if (type === 3) values.push(view.getUint16(p, little));
      else if (type === 4) values.push(view.getUint32(p, little));
      else if (type === 5) {
        const num = view.getUint32(p, little), den = view.getUint32(p + 4, little);
        values.push(den ? num / den : 0);
      } else if (type === 8) values.push(view.getInt16(p, little));
      else if (type === 9) values.push(view.getInt32(p, little));
    }
    tags.set(tag, values);
  }

  const num = (tag, fallback) => (tags.get(tag)?.[0] ?? fallback);
  const width = num(256, 0);
  const height = num(257, 0);
  assertDimensions(width, height);

  const compression = num(259, 1);
  if (![1, 5, 32773].includes(compression)) {
    throw new Error(`Unsupported TIFF compression (${compression}). Supported: Uncompressed, LZW, PackBits.`);
  }
  const photometric = num(262, 1);
  const rawBits = tags.get(258);
  const bitsList = rawBits && rawBits.length ? rawBits : [1];
  const bitsPerSample = bitsList[0];
  if (![1, 2, 4, 8, 16].includes(bitsPerSample) || bitsList.some(b => b !== bitsPerSample)) {
    throw new Error(`Unsupported TIFF bit depth (${bitsList.join(',')}).`);
  }
  const samplesPerPixel = num(277, photometric === 2 ? 3 : photometric === 5 ? 4 : 1);
  if (
    !Number.isInteger(samplesPerPixel) || samplesPerPixel < 1 || samplesPerPixel > 8 ||
    (photometric === 2 && samplesPerPixel < 3) ||
    (photometric === 5 && samplesPerPixel < 4)
  ) {
    throw new Error(`Unsupported TIFF channel count (${samplesPerPixel}).`);
  }
  const planar = num(284, 1);
  if (planar !== 1 && samplesPerPixel > 1) {
    throw new Error('Planar TIFF channels are not supported; save with interleaved channels.');
  }
  const predictor = num(317, 1);
  if (![1, 2].includes(predictor) || (predictor === 2 && bitsPerSample < 8)) {
    throw new Error(`Unsupported TIFF predictor (${predictor}).`);
  }
  const colorMap = tags.get(320) || null;
  const rgba = new Uint8ClampedArray(width * height * 4);
  let totalDecodedBytes = 0;

  const decodeChunkBytes = (offset, byteCount, expectedBytes, chunkWidth, chunkRows) => {
    if (!Number.isFinite(expectedBytes) || expectedBytes < 0 || expectedBytes > MAX_TIFF_CHUNK_BYTES) {
      throw new Error('TIFF chunk exceeds the safe viewer limit.');
    }
    totalDecodedBytes += expectedBytes;
    if (totalDecodedBytes > MAX_TIFF_TOTAL_DECODED_BYTES) {
      throw new Error('TIFF decoded pixel data exceeds the safe viewer limit.');
    }
    if (!Number.isInteger(offset) || offset < 0 || offset >= bytes.length) {
      throw new Error('TIFF pixel data offset is out of bounds.');
    }
    const safeCount = Math.max(0, Math.min(Number(byteCount) || 0, bytes.length - offset));
    const slice = bytes.subarray(offset, offset + safeCount);
    let raw;
    if (compression === 1) {
      raw = slice.length >= expectedBytes ? slice.subarray(0, expectedBytes) : (() => {
        const padded = new Uint8Array(expectedBytes);
        padded.set(slice);
        return padded;
      })();
    } else if (compression === 5) {
      raw = decompressTiffLzw(slice, expectedBytes);
    } else {
      raw = decompressPackBits(slice, expectedBytes);
    }
    if (predictor === 2) {
      raw = raw.slice();
      applyHorizontalPredictor(raw, chunkWidth, chunkRows, samplesPerPixel, bitsPerSample, little);
    }
    return raw;
  };

  const readRawSample = (rowBytes, sampleIndex) => {
    if (bitsPerSample === 8) return rowBytes[sampleIndex] ?? 0;
    if (bitsPerSample === 16) {
      const p = sampleIndex * 2;
      return little
        ? ((rowBytes[p] ?? 0) | ((rowBytes[p + 1] ?? 0) << 8))
        : (((rowBytes[p] ?? 0) << 8) | (rowBytes[p + 1] ?? 0));
    }
    const bitOffset = sampleIndex * bitsPerSample;
    const byteIndex = bitOffset >> 3;
    const shift = 8 - bitsPerSample - (bitOffset & 7);
    const mask = (1 << bitsPerSample) - 1;
    return ((rowBytes[byteIndex] ?? 0) >> shift) & mask;
  };
  const readSample = (rowBytes, sampleIndex) => {
    const rawVal = readRawSample(rowBytes, sampleIndex);
    return bitsPerSample === 16 ? (rawVal >> 8) : rawVal;
  };

  const maxSample = bitsPerSample === 16 ? 255 : (1 << bitsPerSample) - 1;
  const scaleSample = v => (maxSample === 255 ? v : Math.round((v * 255) / maxSample));

  const writePixelRow = (rowBytes, destY, destXStart, pixelCount) => {
    for (let x = 0; x < pixelCount; x++) {
      const destX = destXStart + x;
      if (destX >= width) break;
      const base = x * samplesPerPixel;
      const outIdx = (destY * width + destX) * 4;
      let r = 0, g = 0, b = 0, a = 255;
      if (photometric === 0 || photometric === 1) {
        let gray = scaleSample(readSample(rowBytes, base));
        if (photometric === 0) gray = 255 - gray;
        r = g = b = gray;
        if (samplesPerPixel >= 2) a = scaleSample(readSample(rowBytes, base + 1));
      } else if (photometric === 2) {
        r = scaleSample(readSample(rowBytes, base));
        g = scaleSample(readSample(rowBytes, base + 1));
        b = scaleSample(readSample(rowBytes, base + 2));
        if (samplesPerPixel >= 4) a = scaleSample(readSample(rowBytes, base + 3));
      } else if (photometric === 3 && colorMap) {
        const idx = readRawSample(rowBytes, base);
        const mapSize = 1 << bitsPerSample;
        r = (colorMap[idx] ?? 0) >> 8;
        g = (colorMap[idx + mapSize] ?? 0) >> 8;
        b = (colorMap[idx + mapSize * 2] ?? 0) >> 8;
        if (samplesPerPixel >= 2) a = scaleSample(readSample(rowBytes, base + 1));
      } else if (photometric === 5) {
        const c = scaleSample(readSample(rowBytes, base));
        const m = scaleSample(readSample(rowBytes, base + 1));
        const y = scaleSample(readSample(rowBytes, base + 2));
        const k = samplesPerPixel >= 4 ? scaleSample(readSample(rowBytes, base + 3)) : 0;
        r = Math.round(((255 - c) * (255 - k)) / 255);
        g = Math.round(((255 - m) * (255 - k)) / 255);
        b = Math.round(((255 - y) * (255 - k)) / 255);
        if (samplesPerPixel >= 5) a = scaleSample(readSample(rowBytes, base + 4));
      } else {
        const gray = scaleSample(readSample(rowBytes, base));
        r = g = b = gray;
      }
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = a;
    }
  };

  const tileOffsets = tags.get(324);
  if (tileOffsets?.length) {
    const tileWidth = num(322, width);
    const tileLength = num(323, height);
    if (!Number.isInteger(tileWidth) || !Number.isInteger(tileLength) || tileWidth < 1 || tileLength < 1 || tileWidth > MAX_DIMENSION || tileLength > MAX_DIMENSION || tileWidth * tileLength > MAX_PIXELS) {
      throw new Error('Invalid TIFF tile dimensions.');
    }
    const tileCounts = tags.get(325) || [];
    const tileRowBytes = Math.ceil((tileWidth * samplesPerPixel * bitsPerSample) / 8);
    const tilesAcross = Math.ceil(width / tileWidth);
    const tilesDown = Math.ceil(height / tileLength);
    const maxTiles = tilesAcross * tilesDown;
    for (let t = 0; t < tileOffsets.length && t < maxTiles; t++) {
      const tx = (t % tilesAcross) * tileWidth;
      const ty = Math.floor(t / tilesAcross) * tileLength;
      if (ty >= height) break;
      const expected = tileRowBytes * tileLength;
      const chunk = decodeChunkBytes(tileOffsets[t], tileCounts[t] ?? (bytes.length - tileOffsets[t]), expected, tileWidth, tileLength);
      const rowsHere = Math.min(tileLength, height - ty);
      for (let r = 0; r < rowsHere; r++) {
        writePixelRow(chunk.subarray(r * tileRowBytes, (r + 1) * tileRowBytes), ty + r, tx, tileWidth);
      }
    }
  } else {
    const stripOffsets = tags.get(273) || [];
    if (!stripOffsets.length) throw new Error('TIFF image contains no pixel strips.');
    const rawRowsPerStrip = num(278, height);
    if (!Number.isInteger(rawRowsPerStrip) || rawRowsPerStrip < 0) {
      throw new Error('Invalid TIFF strip height.');
    }
    const rowsPerStrip = Math.min(height, rawRowsPerStrip || height);
    const stripCounts = tags.get(279) || [];
    const rowByteLen = Math.ceil((width * samplesPerPixel * bitsPerSample) / 8);
    for (let s = 0; s < stripOffsets.length; s++) {
      const startY = s * rowsPerStrip;
      if (startY >= height) break;
      const rowsHere = Math.min(rowsPerStrip, height - startY);
      const expected = rowByteLen * rowsHere;
      const byteCount = stripCounts[s] ?? (bytes.length - stripOffsets[s]);
      const chunk = decodeChunkBytes(stripOffsets[s], byteCount, expected, width, rowsHere);
      for (let r = 0; r < rowsHere; r++) {
        writePixelRow(chunk.subarray(r * rowByteLen, (r + 1) * rowByteLen), startY + r, 0, width);
      }
    }
  }

  return {width, height, rgba};
}

export function decodeNetpbmToRGBA(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  if (bytes.length < 7 || bytes[0] !== 0x50 || bytes[1] < 0x31 || bytes[1] > 0x36) {
    throw new Error('Invalid Netpbm header.');
  }
  const magic = bytes[1] - 0x30;
  let pos = 2;
  const isSpace = b => b === 0x20 || b === 0x09 || b === 0x0A || b === 0x0D;
  const skipSpaceAndComments = () => {
    while (pos < bytes.length) {
      if (isSpace(bytes[pos])) {
        pos++;
      } else if (bytes[pos] === 0x23) {
        while (pos < bytes.length && bytes[pos] !== 0x0A && bytes[pos] !== 0x0D) pos++;
      } else {
        break;
      }
    }
  };
  const readInt = () => {
    skipSpaceAndComments();
    if (pos >= bytes.length) throw new Error('Unexpected end of Netpbm file.');
    let n = 0, digits = 0;
    while (pos < bytes.length && bytes[pos] >= 0x30 && bytes[pos] <= 0x39) {
      n = n * 10 + (bytes[pos++] - 0x30);
      digits++;
    }
    if (!digits) throw new Error('Malformed Netpbm numeric value.');
    return n;
  };

  const width = readInt();
  const height = readInt();
  assertDimensions(width, height);
  const maxVal = (magic === 1 || magic === 4) ? 1 : readInt();
  if (maxVal < 1 || maxVal > 65535) throw new Error('Invalid Netpbm maxval.');
  if (magic >= 4 && pos < bytes.length && isSpace(bytes[pos])) pos++;

  const rgba = new Uint8ClampedArray(width * height * 4);
  const pixels = width * height;

  if (magic === 1) {
    for (let i = 0; i < pixels; i++) {
      skipSpaceAndComments();
      while (pos < bytes.length && bytes[pos] !== 0x30 && bytes[pos] !== 0x31) {
        if (bytes[pos] === 0x23) skipSpaceAndComments();
        else pos++;
      }
      const bit = pos < bytes.length ? bytes[pos++] - 0x30 : 0;
      const v = bit ? 0 : 255;
      const o = i * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  } else if (magic === 2) {
    for (let i = 0; i < pixels; i++) {
      const v = Math.round((readInt() * 255) / maxVal);
      const o = i * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  } else if (magic === 3) {
    for (let i = 0; i < pixels; i++) {
      const o = i * 4;
      rgba[o] = Math.round((readInt() * 255) / maxVal);
      rgba[o + 1] = Math.round((readInt() * 255) / maxVal);
      rgba[o + 2] = Math.round((readInt() * 255) / maxVal);
      rgba[o + 3] = 255;
    }
  } else if (magic === 4) {
    const rowBytes = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const b = bytes[pos + (x >> 3)] ?? 0;
        const bit = (b >> (7 - (x & 7))) & 1;
        const v = bit ? 0 : 255;
        const o = (y * width + x) * 4;
        rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
        rgba[o + 3] = 255;
      }
      pos += rowBytes;
    }
  } else if (magic === 5) {
    const twoByte = maxVal > 255;
    for (let i = 0; i < pixels; i++) {
      const raw = twoByte ? (((bytes[pos++] ?? 0) << 8) | (bytes[pos++] ?? 0)) : (bytes[pos++] ?? 0);
      const v = maxVal === 255 ? raw : Math.round((raw * 255) / maxVal);
      const o = i * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  } else if (magic === 6) {
    const twoByte = maxVal > 255;
    const readSample = () => {
      const raw = twoByte ? (((bytes[pos++] ?? 0) << 8) | (bytes[pos++] ?? 0)) : (bytes[pos++] ?? 0);
      return maxVal === 255 ? raw : Math.round((raw * 255) / maxVal);
    };
    for (let i = 0; i < pixels; i++) {
      const o = i * 4;
      rgba[o] = readSample();
      rgba[o + 1] = readSample();
      rgba[o + 2] = readSample();
      rgba[o + 3] = 255;
    }
  }

  return {width, height, rgba};
}

export function decodeTgaToRGBA(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  if (bytes.length < 18) throw new Error('TGA file is truncated.');
  const idLength = bytes[0];
  const colorMapType = bytes[1];
  const imageType = bytes[2];
  const cmFirst = bytes[3] | (bytes[4] << 8);
  const cmLength = bytes[5] | (bytes[6] << 8);
  const cmBits = bytes[7];
  const width = bytes[12] | (bytes[13] << 8);
  const height = bytes[14] | (bytes[15] << 8);
  const pixelDepth = bytes[16];
  const descriptor = bytes[17];
  assertDimensions(width, height);
  const headerCheck = validateTgaHeader(bytes);
  if (!headerCheck.ok) throw new Error(headerCheck.error);

  let pos = 18 + idLength;
  const cmEntryBytes = colorMapType === 1 ? Math.ceil(cmBits / 8) : 0;
  const colorMapOffset = pos;
  if (colorMapType === 1) pos += cmLength * cmEntryBytes;

  const readColorSample = (offset, bits) => {
    if (bits === 8) {
      const g = bytes[offset] ?? 0;
      return [g, g, g, 255];
    }
    if (bits === 15 || bits === 16) {
      const v = (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
      const r = Math.round(((v >> 10) & 0x1F) * 255 / 31);
      const g = Math.round(((v >> 5) & 0x1F) * 255 / 31);
      const b = Math.round((v & 0x1F) * 255 / 31);
      const a = bits === 16 && (descriptor & 0x0F) ? ((v & 0x8000) ? 255 : 0) : 255;
      return [r, g, b, a];
    }
    if (bits === 24) {
      return [bytes[offset + 2] ?? 0, bytes[offset + 1] ?? 0, bytes[offset] ?? 0, 255];
    }
    return [bytes[offset + 2] ?? 0, bytes[offset + 1] ?? 0, bytes[offset] ?? 0, bytes[offset + 3] ?? 255];
  };

  const bpp = Math.ceil(pixelDepth / 8);
  const readPixelAt = offset => {
    if (imageType === 1 || imageType === 9) {
      const index = (pixelDepth === 16 ? ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)) : (bytes[offset] ?? 0)) - cmFirst;
      if (index < 0 || index >= cmLength) return [0, 0, 0, 255];
      return readColorSample(colorMapOffset + index * cmEntryBytes, cmBits || 24);
    }
    if (imageType === 3 || imageType === 11) {
      const g = bytes[offset] ?? 0;
      const a = pixelDepth === 16 ? (bytes[offset + 1] ?? 255) : 255;
      return [g, g, g, a];
    }
    return readColorSample(offset, pixelDepth);
  };

  const totalPixels = width * height;
  const rawPixels = new Uint8ClampedArray(totalPixels * 4);
  if (imageType >= 9) {
    let p = 0;
    while (p < totalPixels && pos < bytes.length) {
      const header = bytes[pos++];
      const count = (header & 0x7F) + 1;
      if (header & 0x80) {
        const color = readPixelAt(pos);
        pos += bpp;
        for (let i = 0; i < count && p < totalPixels; i++, p++) {
          rawPixels.set(color, p * 4);
        }
      } else {
        for (let i = 0; i < count && p < totalPixels; i++, p++) {
          rawPixels.set(readPixelAt(pos), p * 4);
          pos += bpp;
        }
      }
    }
  } else {
    for (let p = 0; p < totalPixels; p++) {
      rawPixels.set(readPixelAt(pos), p * 4);
      pos += bpp;
    }
  }

  const topOrigin = Boolean(descriptor & 0x20);
  const rightOrigin = Boolean(descriptor & 0x10);
  if (topOrigin && !rightOrigin) return {width, height, rgba: rawPixels};

  const rgba = new Uint8ClampedArray(totalPixels * 4);
  for (let y = 0; y < height; y++) {
    const sy = topOrigin ? y : (height - 1 - y);
    for (let x = 0; x < width; x++) {
      const sx = rightOrigin ? (width - 1 - x) : x;
      const srcIdx = (sy * width + sx) * 4;
      const dstIdx = (y * width + x) * 4;
      rgba[dstIdx] = rawPixels[srcIdx];
      rgba[dstIdx + 1] = rawPixels[srcIdx + 1];
      rgba[dstIdx + 2] = rawPixels[srcIdx + 2];
      rgba[dstIdx + 3] = rawPixels[srcIdx + 3];
    }
  }
  return {width, height, rgba};
}

export function decodeXbmToRGBA(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
  const text = new TextDecoder('ascii').decode(bytes);
  const wMatch = text.match(/#define\s+\w+_width\s+(\d+)/i);
  const hMatch = text.match(/#define\s+\w+_height\s+(\d+)/i);
  if (!wMatch || !hMatch) throw new Error('Invalid XBM header.');
  const width = Number(wMatch[1]), height = Number(hMatch[1]);
  assertDimensions(width, height);
  const bodyStart = text.indexOf('{');
  const bodyEnd = text.lastIndexOf('}');
  if (bodyStart < 0 || bodyEnd <= bodyStart) throw new Error('Invalid XBM bitmap array.');
  const tokens = text.slice(bodyStart + 1, bodyEnd).match(/0x[0-9a-fA-F]+|\d+/g) || [];
  const data = new Uint8Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) data[i] = Number(tokens[i]) & 0xFF;
  const rowBytes = Math.ceil(width / 8);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const b = data[y * rowBytes + (x >> 3)] ?? 0;
      const bit = (b >> (x & 7)) & 1;
      const v = bit ? 0 : 255;
      const o = (y * width + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  }
  return {width, height, rgba};
}

function parseSvgIntrinsicSize(bytes) {
  const head = new TextDecoder('utf-8', {fatal: false}).decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
  const svgTag = head.match(/<svg\b[^>]*>/i)?.[0] || '';
  const viewBox = svgTag.match(/(?<![\w:-])viewBox\s*=\s*["']\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[\s,]+[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[\s,]+\+?((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)[\s,]+\+?((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i);
  const wAttr = svgTag.match(/(?<![\w:-])width\s*=\s*["']\s*\+?((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(?:px)?\s*["']/i);
  const hAttr = svgTag.match(/(?<![\w:-])height\s*=\s*["']\s*\+?((?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(?:px)?\s*["']/i);
  const rawW = wAttr ? Number(wAttr[1]) : NaN;
  const rawH = hAttr ? Number(hAttr[1]) : NaN;
  const vbW = viewBox ? Number(viewBox[1]) : NaN;
  const vbH = viewBox ? Number(viewBox[2]) : NaN;
  if ((wAttr && !Number.isFinite(rawW)) || (hAttr && !Number.isFinite(rawH)) || (viewBox && (!Number.isFinite(vbW) || !Number.isFinite(vbH)))) {
    return {width: Infinity, height: Infinity};
  }
  const hasVb = vbW > 0 && vbH > 0;
  let w = rawW > 0 ? rawW : 0;
  let h = rawH > 0 ? rawH : 0;
  if (w > 0 && !h && hasVb) h = w * (vbH / vbW);
  else if (h > 0 && !w && hasVb) w = h * (vbW / vbH);
  else {
    if (!w && hasVb) w = vbW;
    if (!h && hasVb) h = vbH;
  }
  return {
    width: w > 0 ? w : 640,
    height: h > 0 ? h : 480,
  };
}

function formatByteSize(byteLength) {
  if (byteLength < 1024) return byteLength + ' B';
  if (byteLength < 1024 * 1024) return (byteLength / 1024).toFixed(byteLength < 10 * 1024 ? 1 : 0) + ' KB';
  return (byteLength / (1024 * 1024)).toFixed(1) + ' MB';
}

const control = (label, text, callback) => {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = text;
  node.setAttribute('aria-label', label);
  node.title = label;
  node.onclick = callback;
  return node;
};

/**
 * Standalone local image viewer pane supporting all common raster & vector
 * formats (.jpg, .JPEG, .png, .PNG, .webp, .gif, .bmp, .svg, .avif, .ico,
 * .tif, .tiff, .ppm, .pgm, .pbm, .tga, .xbm, etc.).
 * Never modifies the original file on disk.
 */
export function createLocalImageViewer({
  root,
  name = '',
  zoom = 1,
  onChoose = () => {},
  onImage = () => {},
  onError = () => {},
  onZoomChange = null,
} = {}) {
  let destroyed = false;
  let generation = 0;
  let imageName = name;
  let imageFormat = '';
  let byteLength = 0;
  let naturalWidth = 0;
  let naturalHeight = 0;
  let zoomFactor = Math.max(0.6, Math.min(2.5, Number(zoom) || 1));
  let fitMode = 'fit'; // 'fit' | 'actual'
  let rotation = 0;    // 0 | 90 | 180 | 270
  let flipX = false;
  let flipY = false;
  let backdrop = 'theme';
  let objectUrl = null;
  let mediaNode = null;
  let frameNode = null;
  let panState = null;
  let isVisible = true;
  let resizeTimer = null;
  let lastWidth = 0;
  let lastHeight = 0;

  const abort = new AbortController();
  const section = document.createElement('section');
  section.className = 'local-image-viewer original-colors';
  section.dataset.backdrop = backdrop;
  section.setAttribute('aria-label', 'Local image viewer');

  const toolbar = document.createElement('div');
  toolbar.className = 'local-image-toolbar';

  const chooseBtn = control('Open a local image file', 'Open image', onChoose);
  const fitBtn = control('Fit image within pane', 'Fit', () => { fitMode = 'fit'; updateLayout(); });
  const actualBtn = control('View image at actual pixel size (1:1)', '1:1', () => { fitMode = 'actual'; updateLayout(); });
  const rotateLeftBtn = control('Rotate 90° counterclockwise', '↺', () => { rotation = (rotation + 270) % 360; [flipX, flipY] = [flipY, flipX]; updateLayout(); });
  const rotateRightBtn = control('Rotate 90° clockwise', '↻', () => { rotation = (rotation + 90) % 360; [flipX, flipY] = [flipY, flipX]; updateLayout(); });
  const flipHBtn = control('Flip image horizontally', '⇄', () => { flipX = !flipX; updateLayout(); });
  const flipVBtn = control('Flip image vertically', '⇅', () => { flipY = !flipY; updateLayout(); });
  const resetBtn = control('Reset image orientation and fit', 'Reset', () => {
    fitMode = 'fit';
    rotation = 0;
    flipX = false;
    flipY = false;
    zoomFactor = 1;
    updateLayout();
    onZoomChange?.(1);
  });

  const backdropSelect = document.createElement('select');
  backdropSelect.setAttribute('aria-label', 'Image backdrop');
  backdropSelect.title = 'Background behind transparent or framed images';
  for (const [val, text] of [['theme', 'Theme'], ['checker', 'Checker'], ['light', 'Light'], ['dark', 'Dark']]) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = text;
    backdropSelect.append(opt);
  }
  backdropSelect.addEventListener('change', () => {
    backdrop = backdropSelect.value;
    section.dataset.backdrop = backdrop;
  }, {signal: abort.signal});

  const originalLabel = document.createElement('label');
  originalLabel.className = 'image-original-colors';
  const colorsCheckbox = document.createElement('input');
  colorsCheckbox.type = 'checkbox';
  colorsCheckbox.checked = true;
  colorsCheckbox.addEventListener('change', () => {
    section.classList.toggle('original-colors', colorsCheckbox.checked);
  }, {signal: abort.signal});
  originalLabel.append(colorsCheckbox, 'Original colors');
  originalLabel.title = 'Keep original image colors in a dark theme. Uncheck to invert light diagrams.';

  toolbar.append(
    chooseBtn,
    fitBtn,
    actualBtn,
    rotateLeftBtn,
    rotateRightBtn,
    flipHBtn,
    flipVBtn,
    resetBtn,
    backdropSelect,
    originalLabel,
  );

  const scroll = document.createElement('div');
  scroll.className = 'local-image-scroll image-viewer-empty';
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label', 'Image viewport');

  const status = document.createElement('p');
  status.className = 'local-image-status';
  status.setAttribute('role', 'status');

  section.append(toolbar, scroll, status);
  root.append(section);

  function message(text) {
    status.textContent = text;
  }

  function renderEmptyState() {
    scroll.replaceChildren();
    scroll.classList.add('image-viewer-empty');
    const card = document.createElement('div');
    card.className = 'local-image-empty-card';
    const lead = document.createElement('p');
    lead.className = 'local-image-empty-lead';
    lead.textContent = imageName
      ? 'Open “' + imageName + '” again to view it, or drop another image here.'
      : 'Open or drop an image here (.jpg, .JPEG, .png, .PNG, .webp, .gif, .bmp, .svg, .avif, .tif, .ico, and more).';
    const sub = document.createElement('p');
    sub.className = 'local-image-empty-sub';
    sub.textContent = 'Images open in their own pane for side-by-side reference. The original file stays unchanged.';
    const pick = control('Choose a local image file', 'Choose image…', onChoose);
    pick.className = 'local-image-empty-button';
    card.append(lead, sub, pick);
    scroll.append(card);
  }

  function revokeObjectUrl() {
    if (objectUrl && typeof URL?.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(objectUrl); } catch {}
    }
    objectUrl = null;
  }

  function closeImage() {
    generation++;
    revokeObjectUrl();
    if (mediaNode) {
      const tag = String(mediaNode.tagName || mediaNode.nodeName || '').toUpperCase();
      if (tag === 'CANVAS') {
        try { mediaNode.width = 0; mediaNode.height = 0; } catch {}
      } else if (tag === 'IMG') {
        try { mediaNode.removeAttribute?.('src'); } catch {}
      }
    }
    mediaNode = null;
    frameNode = null;
    naturalWidth = 0;
    naturalHeight = 0;
    imageFormat = '';
    byteLength = 0;
  }

  function syncToolbarState() {
    const loaded = Boolean(mediaNode && naturalWidth > 0 && naturalHeight > 0);
    for (const btn of [fitBtn, actualBtn, rotateLeftBtn, rotateRightBtn, flipHBtn, flipVBtn, resetBtn]) {
      btn.disabled = !loaded;
    }
    fitBtn.setAttribute('aria-pressed', String(loaded && fitMode === 'fit'));
    actualBtn.setAttribute('aria-pressed', String(loaded && fitMode === 'actual'));
    flipHBtn.setAttribute('aria-pressed', String(loaded && flipX));
    flipVBtn.setAttribute('aria-pressed', String(loaded && flipY));
  }

  function updateStatusLine(scale = 1) {
    if (!mediaNode || !naturalWidth || !naturalHeight) {
      message('Images open in their own pane.');
      return;
    }
    const rawPct = scale * 100;
    const pct = rawPct >= 1 ? Math.round(rawPct) : Math.max(0.1, Number(rawPct.toFixed(1)));
    const rotPart = rotation ? ` · ${rotation}°` : '';
    const flipPart = flipX && flipY ? ' · Flipped H+V' : flipX ? ' · Flipped H' : flipY ? ' · Flipped V' : '';
    message(`${imageName} · ${imageFormat} · ${naturalWidth} × ${naturalHeight} px · ${pct}%${rotPart}${flipPart} · ${formatByteSize(byteLength)} · Original file stays unchanged`);
  }

  function updateLayout() {
    syncToolbarState();
    if (destroyed || !mediaNode || !frameNode || !naturalWidth || !naturalHeight) return;
    const swapped = rotation === 90 || rotation === 270;
    const orientedW = swapped ? naturalHeight : naturalWidth;
    const orientedH = swapped ? naturalWidth : naturalHeight;

    const availW = Math.max(120, (scroll.clientWidth || 640) - 32);
    const availH = Math.max(120, (scroll.clientHeight || 480) - 32);

    let baseScale = 1;
    if (fitMode === 'fit') {
      baseScale = Math.min(1, availW / orientedW, availH / orientedH);
    }
    const minScale = fitMode === 'fit' ? Math.max(1e-4, Math.min(0.02, baseScale * 0.6)) : 0.02;
    const scale = Math.max(minScale, Math.min(32, baseScale * zoomFactor));
    const drawW = Math.max(1, Math.round(naturalWidth * scale));
    const drawH = Math.max(1, Math.round(naturalHeight * scale));
    const boxW = swapped ? drawH : drawW;
    const boxH = swapped ? drawW : drawH;

    frameNode.style.width = boxW + 'px';
    frameNode.style.height = boxH + 'px';
    mediaNode.style.width = drawW + 'px';
    mediaNode.style.height = drawH + 'px';

    const transforms = ['translate(-50%, -50%)'];
    if (flipX || flipY) transforms.push(`scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`);
    if (rotation) transforms.push(`rotate(${rotation}deg)`);
    mediaNode.style.transform = transforms.join(' ');

    const pannable = boxW > (scroll.clientWidth || 0) - 8 || boxH > (scroll.clientHeight || 0) - 8;
    scroll.classList.toggle('is-pannable', pannable);
    updateStatusLine(scale);
  }

  function renderDecodedRGBA({width, height, rgba}) {
    const canvas = document.createElement('canvas');
    canvas.className = 'local-image-media';
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', imageName || 'Opened image');
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx) {
      if (typeof ImageData === 'function') {
        ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
      } else if (typeof ctx.createImageData === 'function') {
        const imgData = ctx.createImageData(width, height);
        imgData.data.set(rgba);
        ctx.putImageData(imgData, 0, 0);
      }
    }
    return canvas;
  }

  async function loadNativeImageElement(bytes, info, token) {
    const payload = info.kind === 'dib' ? wrapDibAsBmp(bytes) : bytes;
    if (info.format !== 'svg') {
      const preDims = sniffBasicDimensions(payload, info.format);
      if (preDims.width > 0 || preDims.height > 0) {
        assertDimensions(preDims.width, preDims.height);
      }
    }
    const img = document.createElement('img');
    img.className = 'local-image-media';
    img.alt = imageName || 'Opened image';
    img.draggable = false;

    let url;
    let isBlobUrl = false;
    if (typeof URL?.createObjectURL === 'function' && typeof Blob === 'function') {
      url = URL.createObjectURL(new Blob([payload], {type: info.mime}));
      objectUrl = url;
      isBlobUrl = true;
    } else {
      let binary = '';
      for (let i = 0; i < payload.length; i++) binary += String.fromCharCode(payload[i]);
      url = `data:${info.mime};base64,${btoa(binary)}`;
    }
    const releaseOwnMedia = () => {
      img.onload = null;
      img.onerror = null;
      img.removeAttribute?.('src');
      if (isBlobUrl && url) {
        if (objectUrl === url) objectUrl = null;
        try { URL.revokeObjectURL(url); } catch {}
        url = '';
      }
    };

    const loaded = new Promise((resolve, reject) => {
      let settled = false;
      const done = value => { if (!settled) { settled = true; resolve(value); } };
      const fail = err => { if (!settled) { settled = true; reject(err); } };
      img.onload = () => done(true);
      img.onerror = () => fail(new Error(`Could not decode ${info.label} image.`));
      img.src = url;
      if (typeof img.decode === 'function') {
        img.decode().then(() => done(true)).catch(err => {
          // Wait for onload/onerror if decode rejects only due to mock or SVG quirk;
          // if complete and naturalWidth === 0 (and not SVG), fail immediately.
          if (img.complete && !img.naturalWidth && info.format !== 'svg') {
            fail(new Error(err?.message || `Could not decode ${info.label} image.`));
          }
        });
      } else if (!('complete' in img)) {
        // Minimal mock DOM environment without native image decoding pipeline.
        queueMicrotask(() => done(true));
      }
    });

    try {
      await loaded;
    } catch (err) {
      releaseOwnMedia();
      if (destroyed || token !== generation) return null;
      throw err;
    }
    img.onload = null;
    img.onerror = null;
    if (destroyed || token !== generation) {
      releaseOwnMedia();
      return null;
    }

    let w = Number(img.naturalWidth) || 0;
    let h = Number(img.naturalHeight) || 0;
    if ((!w || !h) && info.format === 'svg') {
      const intrinsic = parseSvgIntrinsicSize(payload);
      w = intrinsic.width;
      h = intrinsic.height;
    }
    if (!w || !h) {
      // Fallback dimensions for minimal non-browser test harnesses
      const dims = sniffBasicDimensions(payload, info.format);
      w = dims.width;
      h = dims.height;
    }
    if (!w || !h) {
      releaseOwnMedia();
      if (destroyed || token !== generation) return null;
      throw new Error(`Could not determine dimensions of ${info.label} image.`);
    }
    try {
      if (info.format === 'svg') {
        const bounded = normalizeSvgDimensions(w, h);
        w = bounded.width;
        h = bounded.height;
      } else {
        assertDimensions(w, h);
      }
    } catch (err) {
      releaseOwnMedia();
      if (destroyed || token !== generation) return null;
      throw err;
    }
    return {node: img, width: w, height: h};
  }

  async function open(value) {
    let token = null;
    try {
      const fileName = String(value?.name || 'Local image').slice(0, 260);
      const bytes = validLocalImageBytes(value?.bytes, fileName);
      const info = detectLocalImageFormat(bytes, fileName);
      closeImage();
      token = generation;
      imageName = fileName;
      byteLength = bytes.byteLength;
      message('Opening ' + imageName + '…');

      let rendered;
      if (info.kind === 'tiff') {
        const decoded = decodeBaselineTiffToRGBA(bytes);
        rendered = {node: renderDecodedRGBA(decoded), width: decoded.width, height: decoded.height};
      } else if (info.kind === 'pnm') {
        const decoded = decodeNetpbmToRGBA(bytes);
        rendered = {node: renderDecodedRGBA(decoded), width: decoded.width, height: decoded.height};
      } else if (info.kind === 'tga') {
        const decoded = decodeTgaToRGBA(bytes);
        rendered = {node: renderDecodedRGBA(decoded), width: decoded.width, height: decoded.height};
      } else if (info.kind === 'xbm') {
        const decoded = decodeXbmToRGBA(bytes);
        rendered = {node: renderDecodedRGBA(decoded), width: decoded.width, height: decoded.height};
      } else {
        rendered = await loadNativeImageElement(bytes, info, token);
      }

      if (destroyed || token !== generation || !rendered) return false;
      naturalWidth = rendered.width;
      naturalHeight = rendered.height;
      imageFormat = info.label;
      rotation = 0;
      flipX = false;
      flipY = false;

      const frame = document.createElement('div');
      frame.className = 'local-image-frame';
      frame.append(rendered.node);
      frameNode = frame;
      mediaNode = rendered.node;

      scroll.classList.remove('image-viewer-empty');
      scroll.replaceChildren(frame);
      updateLayout();
      onImage({
        name: imageName,
        format: imageFormat,
        width: naturalWidth,
        height: naturalHeight,
        bytes: byteLength,
      });
      return true;
    } catch (error) {
      if (!destroyed && (token === null || token === generation)) {
        const msg = error?.message || String(error);
        if (!mediaNode) renderEmptyState();
        syncToolbarState();
        message('Could not open image: ' + msg);
        onError(msg);
      }
      return false;
    }
  }

  scroll.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !mediaNode || event.target?.closest?.('button')) return;
    if (!scroll.classList.contains('is-pannable')) return;
    event.preventDefault();
    panState = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: scroll.scrollLeft,
      top: scroll.scrollTop,
    };
    scroll.classList.add('is-panning');
    scroll.setPointerCapture?.(event.pointerId);
  }, {signal: abort.signal});

  scroll.addEventListener('pointermove', event => {
    if (!panState || event.pointerId !== panState.id) return;
    scroll.scrollLeft = panState.left - (event.clientX - panState.x);
    scroll.scrollTop = panState.top - (event.clientY - panState.y);
  }, {signal: abort.signal});

  const endPan = event => {
    if (!panState || (event.pointerId !== undefined && event.pointerId !== panState.id)) return;
    panState = null;
    scroll.classList.remove('is-panning');
  };
  scroll.addEventListener('pointerup', endPan, {signal: abort.signal});
  scroll.addEventListener('pointercancel', endPan, {signal: abort.signal});

  function captureViewState() {
    return {
      generation,
      name: imageName,
      fitMode,
      rotation,
      flipX,
      flipY,
      backdrop,
      originalColors: colorsCheckbox.checked,
      scrollTop: scroll.scrollTop,
      scrollLeft: scroll.scrollLeft,
    };
  }

  function restoreViewState(state) {
    if (destroyed || !state || state.name !== imageName) return false;
    if (state.fitMode === 'fit' || state.fitMode === 'actual') fitMode = state.fitMode;
    if ([0, 90, 180, 270].includes(state.rotation)) rotation = state.rotation;
    flipX = Boolean(state.flipX);
    flipY = Boolean(state.flipY);
    if (['theme', 'checker', 'light', 'dark'].includes(state.backdrop)) {
      backdrop = state.backdrop;
      backdropSelect.value = backdrop;
      section.dataset.backdrop = backdrop;
    }
    colorsCheckbox.checked = state.originalColors !== false;
    section.classList.toggle('original-colors', colorsCheckbox.checked);
    updateLayout();
    scroll.scrollTop = Number(state.scrollTop) || 0;
    scroll.scrollLeft = Number(state.scrollLeft) || 0;
    return true;
  }

  function setZoom(value) {
    zoomFactor = Math.max(0.6, Math.min(2.5, Number(value) || 1));
    updateLayout();
  }

  function setVisible(value) {
    const next = !!value;
    if (destroyed || next === isVisible) return;
    isVisible = next;
    if (!isVisible) {
      clearTimeout(resizeTimer);
      if (panState) { panState = null; scroll.classList.remove('is-panning'); }
      return;
    }
    const w = scroll.clientWidth || 0;
    const h = scroll.clientHeight || 0;
    if ((w && Math.abs(w - lastWidth) > 1) || (h && Math.abs(h - lastHeight) > 1)) {
      lastWidth = w;
      lastHeight = h;
      updateLayout();
    }
  }

  const resize = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
        if (!isVisible || destroyed) return;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (destroyed || !isVisible) return;
          const w = scroll.clientWidth || 0;
          const h = scroll.clientHeight || 0;
          if ((w && Math.abs(w - lastWidth) > 1) || (h && Math.abs(h - lastHeight) > 1)) {
            lastWidth = w;
            lastHeight = h;
            updateLayout();
          }
        }, 100);
      })
    : null;
  resize?.observe(scroll);

  renderEmptyState();
  syncToolbarState();
  message('Images open in their own pane.');

  return {
    open,
    setZoom,
    setVisible,
    getName: () => imageName,
    getFormat: () => imageFormat,
    getDimensions: () => (naturalWidth && naturalHeight ? {width: naturalWidth, height: naturalHeight} : null),
    captureViewState,
    restoreViewState,
    destroy: () => {
      destroyed = true;
      isVisible = false;
      abort.abort();
      resize?.disconnect();
      clearTimeout(resizeTimer);
      closeImage();
      section.remove();
    },
  };
}
