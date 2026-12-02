import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  normalizeDrawingProject,
  registerDrawingImageSource,
  resolveDrawingImageSource,
  setDrawingImageScope,
  clearDrawingImageSources,
  renderDrawingExport,
  drawingStrokeStyle,
  drawingBounds,
  rotatedRectBounds,
  selectOrSliceDrawingItems,
  embedPngDPI,
  readPngDPI,
  mergeDrawingBackups,
  mergeDrawingAttachments,
} from '../app/src/main/assets/drawing-model.mjs';
import {exportDrawing} from '../app/src/main/assets/drawing-export.mjs';
import {deleteDrawingLayer} from '../app/src/main/assets/drawing-layers.mjs';
import {createDrawingPanel} from '../app/src/main/assets/drawing-panel.mjs';
import {createImageWorkflow, mathpixMarkdownToLatex} from '../app/src/main/assets/image-workflow.mjs';
import {decodeBaselineTiffToRGBA, createLocalImageViewer} from '../app/src/main/assets/local-image-viewer.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
globalThis.DOMMatrix ??= class DOMMatrix {};

function makeMockCanvas(width = 300, height = 200) {
  const ops = [];
  const canvas = {
    width,
    height,
    style: {},
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    focus() {},
    getBoundingClientRect() { return {left: 0, top: 0, width: this.width, height: this.height}; },
    setPointerCapture() {},
    releasePointerCapture() {},
    toDataURL() { return 'data:image/png;base64,' + makeMinimalPngWithChunks(4, 4).toString('base64'); },
    toBlob(cb, mime = 'image/png') {
      ops.push({op: 'toBlob', mime});
      const bytes = mime === 'image/jpeg' ? makeExifJpeg(1) : makeMinimalPngWithChunks(4, 4);
      cb(new Blob([bytes], {type: mime}));
    },
    getContext() { return ctx; },
  };
  const ctx = {
    canvas,
    ops,
    save() {},
    restore() {},
    setTransform() {},
    scale() {},
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    arc() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    drawImage() {},
    setLineDash() {},
    measureText(s) {
      const width = String(s || '').length * 10;
      return {width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 20};
    },
    getImageData(_x, _y, w, h) {
      const data = new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      return {width: w, height: h, data};
    },
    putImageData() {},
    createImageData(w, h) { return {width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}; },
  };
  return {canvas, ctx, ops};
}

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crc]);
}

function makeMinimalPngWithChunks(width, height, extraBeforeIdat = []) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rawRow = Buffer.alloc(1 + Math.min(width, 16) * 4);
  const idat = zlib.deflateSync(rawRow);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    ...extraBeforeIdat,
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function listPngChunkTypes(bytes) {
  const types = [];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const len = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    types.push(type);
    pos += 12 + len;
    if (type === 'IEND') break;
  }
  return types;
}

function makeExifJpeg(orientation = 6, width = 16, height = 12) {
  // Minimal JPEG: SOI + APP1(Exif Orientation) + SOF0(width,height) + EOI
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);       // 1 IFD entry
  tiff.writeUInt16LE(274, 10);    // Orientation tag
  tiff.writeUInt16LE(3, 12);      // SHORT
  tiff.writeUInt32LE(1, 14);      // count = 1
  tiff.writeUInt16LE(orientation, 18);
  const app1Payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(app1Payload.length + 2, 0);
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xFF; sof0[1] = 0xC0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 1;
  return new Uint8Array(Buffer.concat([
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE1]),
    app1Len,
    app1Payload,
    sof0,
    Buffer.from([0xFF, 0xD9]),
  ]));
}

function make16BitPredictorTiff(little, pixelsRgb16) {
  // pixelsRgb16: array of rows, each row is array of [r16, g16, b16]
  const height = pixelsRgb16.length;
  const width = pixelsRgb16[0].length;
  const raw = new Uint8Array(width * height * 3 * 2);
  const rawView = new DataView(raw.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const cur = pixelsRgb16[y][x][c] & 0xFFFF;
        const prev = x > 0 ? (pixelsRgb16[y][x - 1][c] & 0xFFFF) : 0;
        const diff = (cur - prev) & 0xFFFF;
        const off = ((y * width + x) * 3 + c) * 2;
        rawView.setUint16(off, diff, little);
      }
    }
  }
  const entries = [
    [256, 4, 1, width],     // ImageWidth
    [257, 4, 1, height],    // ImageLength
    [258, 3, 3, 0],         // BitsPerSample -> offset patched below
    [259, 3, 1, 1],         // Compression = 1
    [262, 3, 1, 2],         // Photometric = RGB
    [273, 4, 1, 0],         // StripOffsets -> patched below
    [277, 3, 1, 3],         // SamplesPerPixel = 3
    [278, 4, 1, height],    // RowsPerStrip
    [279, 4, 1, raw.length],// StripByteCounts
    [317, 3, 1, 2],         // Predictor = 2 (Horizontal differencing)
  ];
  const ifdOffset = 8;
  const bpsOffset = ifdOffset + 2 + entries.length * 12 + 4;
  const dataOffset = bpsOffset + 6;
  entries[2][3] = bpsOffset;
  entries[5][3] = dataOffset;

  const buf = new ArrayBuffer(dataOffset + raw.length);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  bytes[0] = little ? 0x49 : 0x4D;
  bytes[1] = little ? 0x49 : 0x4D;
  view.setUint16(2, 42, little);
  view.setUint32(4, ifdOffset, little);
  view.setUint16(ifdOffset, entries.length, little);
  entries.forEach(([tag, type, count, val], idx) => {
    const p = ifdOffset + 2 + idx * 12;
    view.setUint16(p, tag, little);
    view.setUint16(p + 2, type, little);
    view.setUint32(p + 4, count, little);
    if (type === 3 && count === 1) view.setUint16(p + 8, val, little);
    else view.setUint32(p + 8, val, little);
  });
  view.setUint16(bpsOffset, 16, little);
  view.setUint16(bpsOffset + 2, 16, little);
  view.setUint16(bpsOffset + 4, 16, little);
  bytes.set(raw, dataOffset);
  return bytes;
}

// ============================================================================
// 6.1 Cross-Vault Image Cache Collision & Memory Leak
// ============================================================================
test('6.1: drawing image cache isolates vaults, closes bitmaps on vault switch & LRU eviction, and stays backwards compatible', () => {
  clearDrawingImageSources();
  try {
    setDrawingImageScope('vault-A');
    const bmpA = {id: 'A', closed: false, close() { this.closed = true; }};
    registerDrawingImageSource('attachments/Drawing.png', {drawable: bmpA});
    assert.equal(resolveDrawingImageSource({type: 'image', attachmentPath: 'attachments/Drawing.png'})?.drawable, bmpA);

    // Switching vaults closes prior vault's ImageBitmaps and prevents cross-vault collision
    setDrawingImageScope('vault-B');
    assert.equal(bmpA.closed, true, 'Vault A bitmap must be closed on vault switch');
    assert.equal(resolveDrawingImageSource({type: 'image', attachmentPath: 'attachments/Drawing.png'}), null);

    const bmpB = {id: 'B', closed: false, close() { this.closed = true; }};
    registerDrawingImageSource('attachments/Drawing.png', {drawable: bmpB});
    assert.equal(resolveDrawingImageSource({type: 'image', attachmentPath: 'attachments/Drawing.png'})?.drawable, bmpB);

    // LRU cap (64 entries): fill beyond cap, keep a touched entry alive, close evicted entries
    clearDrawingImageSources();
    const bitmaps = [];
    for (let i = 0; i < 64; i++) {
      const bmp = {id: i, closed: false, close() { this.closed = true; }};
      bitmaps.push(bmp);
      registerDrawingImageSource(`attachments/fig-${i}.png`, {drawable: bmp});
    }
    // Refresh entry 0 so entry 1 becomes the LRU oldest
    assert.equal(resolveDrawingImageSource({type: 'image', attachmentPath: 'attachments/fig-0.png'})?.drawable, bitmaps[0]);
    for (let i = 64; i < 68; i++) {
      const bmp = {id: i, closed: false, close() { this.closed = true; }};
      bitmaps.push(bmp);
      registerDrawingImageSource(`attachments/fig-${i}.png`, {drawable: bmp});
    }
    assert.equal(bitmaps[0].closed, false, 'Recently accessed entry must survive LRU eviction');
    assert.equal(bitmaps[1].closed, true, 'Oldest untouched entry must be evicted and closed');
    assert.equal(bitmaps[2].closed, true);
    assert.equal(bitmaps[3].closed, true);
    assert.equal(bitmaps[4].closed, true);
    assert.equal(resolveDrawingImageSource({type: 'image', attachmentPath: 'attachments/fig-1.png'}), null);
    assert.equal(resolveDrawingImageSource({type: 'image', attachmentPath: 'attachments/fig-0.png'})?.drawable, bitmaps[0]);
  } finally {
    setDrawingImageScope('');
    clearDrawingImageSources();
  }
});

// ============================================================================
// 6.2 renderDrawingExport() Return Type & Metadata Out-Object
// ============================================================================
test('6.2: renderDrawingExport returns ctx.canvas while populating meta with finite logical dimensions and scale', () => {
  const project = normalizeDrawingProject({
    width: 400,
    height: 200,
    dpi: 350,
    items: [{id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#253c33', thickness: 3, x1: 20, y1: 20, x2: 120, y2: 80}],
  });

  for (const cfg of [{crop: false, dpi: 96}, {crop: true, dpi: 96}, {crop: false, dpi: 350}, {crop: true, dpi: 300}]) {
    const {canvas, ctx} = makeMockCanvas(400, 200);
    const meta = {};
    const returned = renderDrawingExport(ctx, project, {...cfg, meta});
    assert.equal(returned, canvas, 'renderDrawingExport must preserve returning ctx.canvas');
    assert.ok(Number.isFinite(meta.logicalWidth) && meta.logicalWidth > 0);
    assert.ok(Number.isFinite(meta.logicalHeight) && meta.logicalHeight > 0);
    assert.ok(Number.isFinite(meta.scale) && meta.scale > 0);
    assert.equal(meta.dpi, cfg.dpi);
    assert.equal(meta.pixelWidth, canvas.width);
    assert.equal(meta.pixelHeight, canvas.height);
    if (cfg.dpi === 350) assert.ok(Math.abs(meta.scale - 350 / 96) < 0.05);
  }
});

// ============================================================================
// 6.3 Live Double-Click Misfires on Math Preview Images, Callouts & Embeds
// ============================================================================
function makeMiniDom() {
  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      parentNode: null,
      style: {},
      dataset: {},
      value: '',
      hidden: false,
      disabled: false,
      open: false,
      checked: false,
      textContent: '',
      options: [],
      clientWidth: 800,
      clientHeight: 600,
      scrollTop: 0,
      scrollLeft: 0,
      classList: {
        add(...xs) { xs.forEach(x => classes.add(x)); },
        remove(...xs) { xs.forEach(x => classes.delete(x)); },
        toggle(x, f) { const on = f === undefined ? !classes.has(x) : Boolean(f); if (on) classes.add(x); else classes.delete(x); return on; },
        contains(x) { return classes.has(x); },
      },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'class') { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); } },
      removeAttribute(k) { attrMap.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') continue;
          if (n.isFragment) {
            for (const c of [...n.children]) el.append(c);
            continue;
          }
          n.parentNode = el;
          el.children.push(n);
          if (el.tagName === 'SELECT' && n.tagName === 'OPTION') {
            el.options.push(n);
            if (!el.value) el.value = n.value;
          }
        }
      },
      replaceChildren(...nodes) { el.children = []; if (el.tagName === 'SELECT') el.options = []; el.append(...nodes); },
      remove() { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el); el.parentNode = null; },
      showModal() { el.open = true; },
      close() { el.open = false; },
      focus() {},
      click() { el.dispatchEvent({type: 'click', target: el, preventDefault() {}, stopImmediatePropagation() {}}); },
      matches(selector) {
        return selector.split(',').map(s => s.trim()).some(part => {
          if (part === 'img') return el.tagName === 'IMG';
          if (part.startsWith('.')) return classes.has(part.slice(1));
          const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
          if (m) return m[2] === undefined ? attrMap.has(m[1]) : attrMap.get(m[1]) === m[2];
          return el.tagName === part.toUpperCase();
        });
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (cur.matches?.(selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) {
        const queue = [...el.children];
        while (queue.length) {
          const cur = queue.shift();
          if (cur.matches?.(sel)) return cur;
          if (cur.children?.length) queue.push(...cur.children);
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = n => {
          for (const c of n.children || []) {
            if (c.matches?.(sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(x => x !== fn));
      },
      dispatchEvent(ev) {
        ev.target = ev.target || el;
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
    };
    Object.defineProperty(el, 'innerHTML', {
      set(html) {
        el.children = [];
        const regex = /<(button|input|textarea|select|option|p|div|section|aside|span|label|h2|h3|small|strong|details|summary|canvas|output|img)\b([^>]*)>/gi;
        let m;
        while ((m = regex.exec(html))) {
          const childAttrs = {};
          const attrRe = /([a-z0-9_-]+)="([^"]*)"/gi;
          let am;
          while ((am = attrRe.exec(m[2]))) childAttrs[am[1]] = am[2];
          const child = m[1].toLowerCase() === 'canvas' ? Object.assign(makeMockCanvas(400, 300).canvas, makeEl('canvas', childAttrs)) : makeEl(m[1], childAttrs);
          if (m[1].toLowerCase() === 'canvas') {
            const mock = makeMockCanvas(400, 300);
            child.getContext = mock.canvas.getContext;
            child.toDataURL = mock.canvas.toDataURL;
            child.toBlob = mock.canvas.toBlob;
            child.getBoundingClientRect = () => ({left: 0, top: 0, width: child.width || 400, height: child.height || 300});
            child.setPointerCapture = () => {};
            child.releasePointerCapture = () => {};
          }
          if (childAttrs.value !== undefined) child.value = childAttrs.value;
          for (const [k, v] of Object.entries(childAttrs)) {
            if (k.startsWith('data-')) {
              const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
              child.dataset[camel] = v;
            }
          }
          el.append(child);
        }
      },
    });
    return el;
  };
  const win = {
    Native: {},
    File: globalThis.File,
    btoa: globalThis.btoa,
    getSelection: () => ({removeAllRanges() {}, addRange() {}}),
  };
  const doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    createDocumentFragment() { return {isFragment: true, children: [], append(...xs) { this.children.push(...xs); }}; },
    createElement(tag) {
      if (tag === 'canvas') return makeMockCanvas(16, 12).canvas;
      return makeEl(tag);
    },
  };
  doc.body = makeEl('body');
  doc.body.ownerDocument = doc;
  const attachOwner = n => { n.ownerDocument = doc; return n; };
  const origCreate = doc.createElement;
  doc.createElement = tag => attachOwner(origCreate(tag));
  return {doc, win, makeEl: (tag, attrs) => attachOwner(makeEl(tag, attrs))};
}

test('6.3: Live dblclick ignores math previews, callout icons & embeds, and opens exact clicked figure occurrence', () => {
  const {doc, makeEl} = makeMiniDom();
  const root = makeEl('div');
  const liveElement = makeEl('div');
  const firstFig = '\\includegraphics[width=0.8\\linewidth]{attachments/fig.png}';
  const secondFig = '\\includegraphics[width=0.4\\linewidth]{attachments/fig.png}';
  const source = `$E=mc^2$\n\n${firstFig}\n\nBetween\n\n${secondFig}\n`;
  const secondStart = source.indexOf(secondFig);

  const edited = [];
  const wf = createImageWorkflow({
    root,
    liveElement,
    getContext: () => ({noteId: 'n1', vaultToken: 't1', source, preamble: ''}),
    insertSource: () => true,
    onEditDrawing: detail => edited.push(detail),
  });

  try {
    // 1. Math preview image must NOT open Figure Studio
    const mathSpan = makeEl('span', {'data-tex': '$E=mc^2$', 'data-start': '0'});
    const mathImg = makeEl('img', {alt: '$E=mc^2$'});
    mathSpan.append(mathImg);
    liveElement.append(mathSpan);
    liveElement.dispatchEvent({type: 'dblclick', target: mathImg, preventDefault() {}});
    assert.equal(edited.length, 0, 'Math preview dblclick must NOT open Figure Studio');

    // 2. Callout icon with empty alt="" must NOT open Figure Studio
    const calloutImg = makeEl('img', {class: 'callout-icon', alt: ''});
    liveElement.append(calloutImg);
    liveElement.dispatchEvent({type: 'dblclick', target: calloutImg, preventDefault() {}});
    assert.equal(edited.length, 0, 'Callout icon dblclick must NOT open Figure Studio');

    // 3. Embedded note figure preview must NOT open Figure Studio for host note
    const embedCard = makeEl('section', {class: 'embed-card', 'data-embed-source': '![[Other]]'});
    const embedSpan = makeEl('span', {'data-tex': firstFig});
    const embedImg = makeEl('img', {alt: firstFig});
    embedSpan.append(embedImg);
    embedCard.append(embedSpan);
    liveElement.append(embedCard);
    liveElement.dispatchEvent({type: 'dblclick', target: embedImg, preventDefault() {}});
    assert.equal(edited.length, 0, 'Embed card image dblclick must NOT open Figure Studio');

    // 4. Actual 2nd figure widget opens the EXACT 2nd figure occurrence
    const figSpan = makeEl('span', {'data-tex': secondFig, 'data-start': String(secondStart)});
    const figImg = makeEl('img', {alt: secondFig});
    figSpan.append(figImg);
    liveElement.append(figSpan);
    let prevented = false;
    liveElement.dispatchEvent({type: 'dblclick', target: figImg, preventDefault() { prevented = true; }});
    assert.equal(prevented, true);
    assert.equal(edited.length, 1);
    assert.equal(edited[0].attachmentPath, 'attachments/fig.png');
    assert.equal(edited[0].figure.start, secondStart);
    assert.equal(edited[0].figure.widthPercent, 40);
  } finally {
    wf.dispose();
  }
});

// ============================================================================
// 6.4 Canvas vs. SVG vs. PDF Export Rendering Parity
// ============================================================================
test('6.4: SVG and PDF exports match Canvas opacity, brush widths/caps/joins, calligraphy, airbrush glow & rotated math', async () => {
  // Verify shared drawingStrokeStyle helper
  const markerStyle = drawingStrokeStyle({type: 'pen', brushType: 'marker', thickness: 5, opacity: 1});
  assert.equal(markerStyle.lineWidth, 8);
  assert.equal(markerStyle.lineCap, 'butt');
  assert.ok(Math.abs(markerStyle.alpha - 0.55) < 1e-6);

  const techStyle = drawingStrokeStyle({type: 'rectangle', brushType: 'technical', thickness: 4, opacity: 0.8});
  assert.ok(Math.abs(techStyle.lineWidth - 3.4) < 1e-6);
  assert.equal(techStyle.lineCap, 'butt');
  assert.equal(techStyle.lineJoin, 'miter');
  assert.ok(Math.abs(techStyle.alpha - 0.8) < 1e-6);

  const project = normalizeDrawingProject({
    width: 300,
    height: 200,
    items: [
      // Translucent coord-grid line
      {id: 'grid1', type: 'line', layerId: 'layer-1', color: '#253c33', thickness: 1, opacity: 0.35, lineStyle: 'dotted', x1: 10, y1: 10, x2: 10, y2: 190},
      // Marker stroke
      {id: 'mark1', type: 'pen', layerId: 'layer-1', color: '#ff0000', thickness: 5, brushType: 'marker', points: [{x: 20, y: 20}, {x: 120, y: 20}]},
      // Technical rectangle
      {id: 'tech1', type: 'rectangle', layerId: 'layer-1', color: '#0000ff', thickness: 4, brushType: 'technical', x1: 20, y1: 40, x2: 80, y2: 80},
      // Calligraphy multi-point stroke
      {id: 'calli1', type: 'pen', layerId: 'layer-1', color: '#111111', thickness: 6, brushType: 'calligraphy', points: [{x: 30, y: 100}, {x: 90, y: 120}, {x: 140, y: 110}]},
      // Airbrush stroke
      {id: 'air1', type: 'pen', layerId: 'layer-1', color: '#00aa00', thickness: 6, brushType: 'airbrush', points: [{x: 40, y: 150}, {x: 150, y: 150}]},
      // Rotated translucent math label
      {id: 'm1', type: 'math', layerId: 'layer-1', color: '#253c33', latex: 'E=mc^2', x: 160, y: 50, width: 60, height: 24, baseline: 18, fontSize: 20, align: 'left', anchor: 'top', rotation: 35, opacity: 0.6},
    ],
  });

  // Real minimal PDF math artifact via pdf-lib (exercising real SVG outlining and real PDF embedding)
  const {PDFDocument, PDFRawStream, PDFDict, PDFName} = await import('../app/src/main/assets/vendor/pdf-lib.mjs');
  const mathDoc = await PDFDocument.create();
  const mathPage = mathDoc.addPage([45, 18]);
  mathPage.drawRectangle({x: 2, y: 2, width: 41, height: 14});
  const mathPdfBytes = await mathDoc.save();
  const mathArtifacts = new Map([['m1', {
    widthEm: 3,
    heightEm: 1.2,
    baselineEm: 0.2,
    image: {width: 60, height: 24},
    vector: {
      pdfBytes: mathPdfBytes,
      pageIndex: 0,
      pageWidthPt: 45,
      pageHeightPt: 18,
      crop: {x: 0, y: 0, width: 45, height: 18},
    },
  }]]);

  const svgOut = await exportDrawing(project, {format: 'svg', crop: false, mathArtifacts, createCanvas: () => makeMockCanvas(300, 200).canvas});
  const svgText = new TextDecoder().decode(svgOut.bytes);
  assert.match(svgText, /opacity="0\.35"/, 'SVG must preserve coord-grid opacity');
  assert.match(svgText, /stroke-width="8"/, 'SVG marker stroke must scale thickness by 1.6x');
  assert.match(svgText, /opacity="0\.55"/, 'SVG marker stroke must apply 0.55x alpha');
  assert.match(svgText, /stroke-linecap="butt"/, 'SVG marker/technical must use butt linecap');
  assert.match(svgText, /stroke-linejoin="miter"/, 'SVG technical brush must use miter linejoin');
  assert.match(svgText, /translate\(/, 'SVG calligraphy must emit parallel nib stroke');
  assert.match(svgText, /<filter id="airbrush-/, 'SVG airbrush must emit Gaussian blur filter');
  assert.match(svgText, /feGaussianBlur/, 'SVG airbrush filter must contain feGaussianBlur');
  assert.match(svgText, /transform="rotate\(35 /, 'SVG math node must emit rotation transform');
  assert.match(svgText, /opacity="0\.6"/, 'SVG math node must emit opacity');

  const pdfOut = await exportDrawing(project, {format: 'pdf', crop: false, mathArtifacts, createCanvas: () => makeMockCanvas(300, 200).canvas});
  const pdfText = new TextDecoder('latin1').decode(pdfOut.bytes);
  // Inflate all FlateDecode Form XObject streams & inspect parsed ExtGState objects!
  const loadedPdf = await PDFDocument.load(pdfOut.bytes);
  let inflatedStreams = '';
  const alphaValues = new Set();
  for (const [, obj] of loadedPdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      try { inflatedStreams += zlib.inflateSync(obj.contents).toString('latin1') + '\n'; } catch {}
    } else if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('ExtGState')) {
      const ca = obj.get(PDFName.of('ca'))?.asNumber?.();
      const CA = obj.get(PDFName.of('CA'))?.asNumber?.();
      assert.equal(ca, CA, 'ExtGState ca and CA must match');
      if (typeof ca === 'number') alphaValues.add(ca);
    }
  }
  assert.match(pdfText, /\/ExtGState/, 'PDF must emit ExtGState dictionary for alpha');
  assert.ok(alphaValues.has(0.35), 'PDF must preserve 0.35 coord-grid opacity');
  assert.ok(alphaValues.has(0.55), 'PDF must preserve 0.55 marker opacity');
  assert.ok(alphaValues.has(0.6), 'PDF must preserve 0.6 math opacity');
  assert.ok(alphaValues.has(0.75), 'PDF must preserve 0.75 airbrush core opacity');
  assert.match(pdfText, /\/S \/Transparency/, 'PDF transparent XObject must declare transparency group');
  assert.match(inflatedStreams, /0 J/, 'PDF must emit butt linecap (0 J)');
  assert.match(inflatedStreams, /0 j/, 'PDF must emit miter linejoin (0 j)');
  assert.match(inflatedStreams, /8 w/, 'PDF marker stroke must use 1.6x line width');
  // Option A airbrush: 3 soft vector halo passes (0.12, 0.2, 0.3 alpha multipliers on 0.75 base -> 0.09, 0.15, 0.225)
  assert.ok(alphaValues.has(0.09), 'PDF airbrush must emit layered soft vector halo pass 1 (0.09)');
  assert.ok(alphaValues.has(0.15), 'PDF airbrush must emit layered soft vector halo pass 2 (0.15)');
  assert.ok(alphaValues.has(0.225), 'PDF airbrush must emit layered soft vector halo pass 3 (0.225)');
  // Rotated math node: cos(35deg) ≈ 0.819152, sin(35deg) ≈ 0.5735764
  assert.match(inflatedStreams, /0\.819152\d* 0\.573576\d* -0\.573576\d* 0\.819152\d*/, 'PDF math node must apply center rotation matrix');

  // Rotated legacy text capture must expand capture canvas to rotated bounds
  const textProject = normalizeDrawingProject({
    width: 300,
    height: 300,
    items: [{id: 't1', type: 'text', layerId: 'layer-1', color: '#111', text: 'Long horizontal text', x: 50, y: 100, width: 160, height: 24, fontSize: 20, rotation: 90}],
  });
  const textSvgOut = await exportDrawing(textProject, {
    format: 'svg',
    crop: false,
    createCanvas: () => makeMockCanvas(10, 10).canvas,
  });
  const textSvg = new TextDecoder().decode(textSvgOut.bytes);
  const imgTag = textSvg.match(/<image\b[^>]*>/);
  assert.ok(imgTag, 'Legacy text must emit raster <image> node');
  const imgW = Number(imgTag[0].match(/\bwidth="([^"]+)"/)?.[1]);
  const imgH = Number(imgTag[0].match(/\bheight="([^"]+)"/)?.[1]);
  assert.ok(imgH > imgW && imgH >= 150, `90°-rotated 160×24 text capture must be taller than wide (got ${imgW}×${imgH})`);
});

// ============================================================================
// 6.5 Slicing, Rotation, Selection & Layer Bugs (a through f)
// ============================================================================
test('6.5a: selectOrSliceDrawingItems preserves chronological order and keeps later erasers after sliced pieces', () => {
  const project = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#253c33', fill: '#b5d8c1', thickness: 3, x1: 20, y1: 20, x2: 200, y2: 120},
      {id: 'e1', type: 'eraser', layerId: 'layer-1', color: '#000', thickness: 14, points: [{x: 60, y: 10}, {x: 60, y: 140}]},
      {id: 'r2', type: 'rectangle', layerId: 'layer-1', color: '#000', thickness: 2, x1: 250, y1: 20, x2: 320, y2: 100},
    ],
  });

  // Non-slicing marquee selecting r1 must keep exact order [r1, e1, r2]
  const selOnly = selectOrSliceDrawingItems(project, {mode: 'rect', rect: {x: 10, y: 10, width: 210, height: 130}, sliceStrokes: false});
  assert.deepEqual(selOnly.selectedIds, ['r1']);
  assert.deepEqual(selOnly.project.items.map(i => i.id), ['r1', 'e1', 'r2'], 'Selection without slicing must preserve Z-order');

  // Partial slice of r1 must place cutout + sliced piece BEFORE e1 so the erased stripe stays erased
  const sliced = selectOrSliceDrawingItems(project, {mode: 'rect', rect: {x: 40, y: 40, width: 80, height: 60}, sliceStrokes: true});
  assert.equal(sliced.changed, true);
  assert.equal(sliced.selectedIds.length, 1);
  const ids = sliced.project.items.map(i => i.id);
  const cutPieceIdx = ids.indexOf(sliced.selectedIds[0]);
  const eraserIdx = ids.indexOf('e1');
  const r2Idx = ids.indexOf('r2');
  assert.ok(cutPieceIdx >= 0 && eraserIdx > cutPieceIdx, 'Existing eraser drawn after r1 must stay after sliced piece');
  assert.ok(r2Idx > eraserIdx, 'Trailing items after sliced shape must keep relative order');
});

test('6.5b: drawingBounds returns true rotated world AABB for rotated items', () => {
  const rect = {id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#000', thickness: 2, x1: 100, y1: 80, x2: 300, y2: 120, rotation: 90};
  const b = drawingBounds(rect);
  assert.ok(Math.abs(b.width - 40) < 0.01, `expected width ~40, got ${b.width}`);
  assert.ok(Math.abs(b.height - 200) < 0.01, `expected height ~200, got ${b.height}`);
  assert.ok(Math.abs((b.x + b.width / 2) - 200) < 0.01);
  assert.ok(Math.abs((b.y + b.height / 2) - 100) < 0.01);

  const b45 = rotatedRectBounds({x: 0, y: 0, width: 100, height: 40}, 45);
  const expected = Math.SQRT1_2 * 140;
  assert.ok(Math.abs(b45.width - expected) < 0.01);
  assert.ok(Math.abs(b45.height - expected) < 0.01);
});

test('6.5c, 6.5d, 6.5e: Angle input cumulative multi-select, Shift+drag additive marquee, locked layer deletion & exportImage meta', () => {
  // 6.5e model layer check
  const twoLayers = normalizeDrawingProject({
    layers: [
      {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
      {id: 'layer-2', name: 'Layer 2', visible: true, locked: true},
    ],
    activeLayerId: 'layer-2',
  });
  assert.throws(() => deleteDrawingLayer(twoLayers, 'layer-2'), /Unlock the layer before deleting it/);
  const oneLockedLayer = normalizeDrawingProject({
    layers: [{id: 'layer-1', name: 'Layer 1', visible: true, locked: true}],
    activeLayerId: 'layer-1',
  });
  assert.throws(() => deleteDrawingLayer(oneLockedLayer, 'layer-1'), /at least one/);

  // Interactive drawing-panel tests using minimal DOM
  const {doc, win, makeEl} = makeMiniDom();
  win.requestAnimationFrame = cb => { cb(); return 1; };
  win.cancelAnimationFrame = () => {};
  const root = makeEl('div');
  const initialProject = normalizeDrawingProject({
    width: 400,
    height: 300,
    layers: [
      {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
      {id: 'layer-2', name: 'Layer 2', visible: true, locked: true},
    ],
    activeLayerId: 'layer-1',
    items: [
      {id: 'a', type: 'rectangle', layerId: 'layer-1', color: '#253c33', fill: '#b5d8c1', thickness: 3, x1: 20, y1: 20, x2: 100, y2: 80},
      {id: 'b', type: 'rectangle', layerId: 'layer-1', color: '#253c33', fill: '#b5d8c1', thickness: 3, x1: 200, y1: 20, x2: 280, y2: 80},
    ],
  });
  const panel = createDrawingPanel({root, project: initialProject});
  try {
    const q = sel => root.querySelector(sel);
    const overlay = q('[data-dp="overlay"]');
    // Switch to select tool
    q('[data-dp-tool="select"]').click();

    // Select item 'a' by clicking inside it
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: 50, shiftKey: false, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: 50, shiftKey: false, altKey: false, preventDefault() {}});
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected');

    // 6.5d: Shift+drag on empty space (150,10) -> (310,100) must additively marquee-select 'b' too!
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 2, clientX: 150, clientY: 10, shiftKey: true, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointermove', button: 0, isPrimary: true, pointerId: 2, clientX: 310, clientY: 100, shiftKey: true, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 2, clientX: 310, clientY: 100, shiftKey: true, altKey: false, preventDefault() {}});
    assert.equal(q('[data-dp="selected-count"]').textContent, '2 selected', 'Shift+drag on empty space must additively select item b');

    // 6.5c: Angle input on multi-select: set 30 then 45 -> net rotation must be 45°, NOT 75°!
    const angleInput = q('[data-dp="rotation-angle"]');
    angleInput.value = '30';
    angleInput.dispatchEvent({type: 'change', target: angleInput});
    assert.equal(panel.getProject().items.find(i => i.id === 'a').rotation, 30);
    assert.equal(panel.getProject().items.find(i => i.id === 'b').rotation, 30);

    angleInput.value = '45';
    angleInput.dispatchEvent({type: 'change', target: angleInput});
    assert.equal(panel.getProject().items.find(i => i.id === 'a').rotation, 45, 'Typing 30 then 45 must yield 45 deg, not 75 deg');
    assert.equal(panel.getProject().items.find(i => i.id === 'b').rotation, 45);

    // Rotating back to 0° must cleanly clear rotation property (not keep stale rotation)
    angleInput.value = '0';
    angleInput.dispatchEvent({type: 'change', target: angleInput});
    assert.equal(panel.getProject().items.find(i => i.id === 'a').rotation, undefined);

    // 6.5b Option A: Single rotated object oriented resize pins opposite edge in world space
    // Click empty space first to clear multi-selection, then select only item 'a'
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 30, clientX: 350, clientY: 250, shiftKey: false, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 30, clientX: 350, clientY: 250, shiftKey: false, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 3, clientX: 50, clientY: 50, shiftKey: false, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 3, clientX: 50, clientY: 50, shiftKey: false, altKey: false, preventDefault() {}});
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected');
    angleInput.value = '90';
    angleInput.dispatchEvent({type: 'change', target: angleInput});
    const beforeItem = panel.getProject().items.find(i => i.id === 'a');
    assert.equal(beforeItem.rotation, 90);
    // At 90° clockwise, original box (20..100, 20..80) center=(60,50) width=80 height=60:
    // Local east edge (100,50) rotates to world (60, 50 + 40) = (60, 90); local west edge rotates to world (60, 10).
    // Dragging world east handle (60, 90) down by +20 to (60, 110) must increase local width from 80 to 100 while keeping top world edge at y=10!
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 4, clientX: 60, clientY: 90, shiftKey: false, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointermove', button: 0, isPrimary: true, pointerId: 4, clientX: 60, clientY: 110, shiftKey: false, altKey: false, preventDefault() {}});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 4, clientX: 60, clientY: 110, shiftKey: false, altKey: false, preventDefault() {}});
    const afterItem = panel.getProject().items.find(i => i.id === 'a');
    assert.equal(afterItem.rotation, 90);
    assert.ok(Math.abs((afterItem.x2 - afterItem.x1) - 100) < 0.5, `Expected rotated local width ~100, got ${afterItem.x2 - afterItem.x1}`);
    const afterWorld = drawingBounds(afterItem);
    assert.ok(Math.abs(afterWorld.y - 10) < 0.5, `Opposite world top edge must stay pinned at y=10, got ${afterWorld.y}`);

    // 6.2: exportImage returns finite logical width, height, and scale
    const exported = panel.exportImage({crop: false, dpi: 350});
    assert.equal(exported.width, 400);
    assert.equal(exported.height, 300);
    assert.ok(Number.isFinite(exported.scale) && exported.scale > 3);

    // 6.5e UI check: Delete layer button disables when active layer is locked
    panel.setProject({...initialProject, activeLayerId: 'layer-2'});
    assert.equal(q('[data-dp="layer-delete"]').disabled, true, 'Delete layer button must disable on locked active layer');
  } finally {
    panel.destroy();
  }
});

test('6.5f: embedPngDPI strips existing pHYs chunks at any offset and writes strictly one pHYs chunk', () => {
  const srgb = pngChunk('sRGB', Buffer.from([0]));
  const oldPhys = Buffer.alloc(9);
  oldPhys.writeUInt32BE(2835, 0); // 72 DPI
  oldPhys.writeUInt32BE(2835, 4);
  oldPhys[8] = 1;
  const pngWithSrgbAndPhys = makeMinimalPngWithChunks(10, 10, [srgb, pngChunk('pHYs', oldPhys)]);
  const dataUrl = 'data:image/png;base64,' + pngWithSrgbAndPhys.toString('base64');

  const updatedUrl = embedPngDPI(dataUrl, 350);
  const outBytes = Buffer.from(updatedUrl.split(',')[1], 'base64');
  const types = listPngChunkTypes(outBytes);
  assert.equal(types.filter(t => t === 'pHYs').length, 1, `Expected strictly 1 pHYs chunk, got: ${types.join(',')}`);
  assert.equal(types[0], 'IHDR');
  assert.equal(types[1], 'pHYs');
  assert.ok(types.includes('sRGB'), 'Non-pHYs chunks like sRGB must be preserved');
  assert.equal(readPngDPI(outBytes), 350);
});

// ============================================================================
// 6.6 Backup Restore Preserves & Remaps settings.drawingAttachments
// ============================================================================
test('6.6: mergeDrawingBackups idMap + mergeDrawingAttachments remap collisions and reject unsafe paths', () => {
  const projA = normalizeDrawingProject({name: 'A', items: [{id: 'i1', type: 'line', layerId: 'layer-1', color: '#000', thickness: 2, x1: 0, y1: 0, x2: 10, y2: 10}]});
  const projB = normalizeDrawingProject({name: 'B', items: [{id: 'i2', type: 'line', layerId: 'layer-1', color: '#000', thickness: 2, x1: 0, y1: 0, x2: 20, y2: 20}]});

  const currentDrawings = [{id: 'd-1', project: projA}];
  const incomingDrawings = [
    {id: 'd-dup', project: projA},  // identical content -> deduplicates to 'd-1'
    {id: 'd-1', project: projB},    // colliding ID with different content -> renamed to 'd-new'
  ];
  const idMap = new Map();
  let seq = 0;
  const mergedDrawings = mergeDrawingBackups(currentDrawings, incomingDrawings, {
    id: () => `d-renamed-${++seq}`,
    idMap,
  });
  assert.equal(idMap.get('d-dup'), 'd-1');
  assert.equal(idMap.get('d-1'), 'd-renamed-1');

  const mergedAttachments = mergeDrawingAttachments(
    {'attachments/fig.png': 'd-1'},
    {
      'attachments/fig.png': 'd-1',      // collides with existing file -> remapped via attachmentMap
      'attachments/same.png': 'd-dup',   // deduplicated drawing -> maps to 'd-1'
      'attachments/orphan.png': 'd-missing', // unknown drawing -> dropped
    },
    {
      attachmentMap: new Map([['attachments/fig.png', 'attachments/fig-2.png']]),
      drawingIdMap: idMap,
      drawings: mergedDrawings,
    },
  );
  assert.deepEqual(mergedAttachments, {
    'attachments/fig.png': 'd-1',
    'attachments/fig-2.png': 'd-renamed-1',
    'attachments/same.png': 'd-1',
  });

  // Safety checks: reject traversal, prototype keys, invalid drawing IDs, non-objects
  assert.throws(() => mergeDrawingAttachments({}, {'attachments/../evil.png': 'd-1'}, {drawings: mergedDrawings}), /invalid path/);
  assert.throws(() => mergeDrawingAttachments({}, JSON.parse('{"__proto__":"d-1"}'), {drawings: mergedDrawings}), /invalid path/);
  assert.throws(() => mergeDrawingAttachments({}, {'attachments/ok.png': 'bad id with spaces'}, {drawings: mergedDrawings}), /invalid drawing identity/);
  assert.throws(() => mergeDrawingAttachments({}, 'not-an-object', {drawings: mergedDrawings}), /must be an object/);

  // Verify app.mjs wires mergeDrawingAttachments into backup restore settings
  const appSrc = fs.readFileSync(path.join(ROOT, 'app/src/main/assets/app.mjs'), 'utf8');
  assert.match(appSrc, /mergeDrawingAttachments/);
  assert.match(appSrc, /drawingAttachments:\s*incomingDrawingAttachments/);
});

// ============================================================================
// 6.7 Local Image Viewer & OCR Edge Cases (a through f)
// ============================================================================
test('6.7a: 16-bit little-endian (II) and big-endian (MM) TIFFs with horizontal predictor=2 decode identically', () => {
  const pixels = [
    [
      [0x4000, 0x2000, 0x1000],
      [0x9000, 0x7000, 0x5000],
      [0x2000, 0xF000, 0x0500], // wraparound check!
    ],
  ];
  const le = decodeBaselineTiffToRGBA(make16BitPredictorTiff(true, pixels));
  const be = decodeBaselineTiffToRGBA(make16BitPredictorTiff(false, pixels));
  const expected = [
    0x40, 0x20, 0x10, 255,
    0x90, 0x70, 0x50, 255,
    0x20, 0xF0, 0x05, 255,
  ];
  assert.deepEqual([...le.rgba], expected, '16-bit LE predictor=2 TIFF must decode exact pixels');
  assert.deepEqual([...be.rgba], expected, '16-bit BE predictor=2 TIFF must decode exact pixels');
});

test('6.7b & 6.7d: Local image viewer rejects PNG/JPEG dimension bombs before URL.createObjectURL and syncs Reset zoom', async () => {
  const prevDoc = globalThis.document;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  let createObjectUrlCalls = 0;

  const {doc, makeEl} = makeMiniDom();
  globalThis.document = doc;
  URL.createObjectURL = () => { createObjectUrlCalls++; return 'blob:mock'; };
  URL.revokeObjectURL = () => {};

  try {
    const root = makeEl('div');
    const errors = [];
    const zoomChanges = [];
    const viewer = createLocalImageViewer({
      root,
      zoom: 1,
      onError: msg => errors.push(msg),
      onZoomChange: z => zoomChanges.push(z),
    });

    // 20000x20000 PNG dimension bomb (tiny byte array)
    const pngBomb = makeMinimalPngWithChunks(20000, 20000);
    const okBombPng = await viewer.open({name: 'bomb.png', bytes: pngBomb});
    assert.equal(okBombPng, false);
    assert.match(errors.at(-1), /exceed the safe viewer limit/);
    assert.equal(createObjectUrlCalls, 0, 'PNG dimension bomb must be rejected BEFORE URL.createObjectURL');

    // 20000x20000 JPEG dimension bomb
    const jpegBomb = makeExifJpeg(1, 20000, 20000);
    const okBombJpeg = await viewer.open({name: 'bomb.jpg', bytes: jpegBomb});
    assert.equal(okBombJpeg, false);
    assert.match(errors.at(-1), /exceed the safe viewer limit/);
    assert.equal(createObjectUrlCalls, 0, 'JPEG dimension bomb must be rejected BEFORE URL.createObjectURL');

    // Open a valid small PNG and verify Reset invokes onZoomChange(1)
    const okValid = await viewer.open({name: 'small.png', bytes: makeMinimalPngWithChunks(64, 48)});
    assert.equal(okValid, true);
    viewer.setZoom(1.5);
    const resetBtn = root.querySelectorAll('button').find(b => b.textContent === 'Reset');
    assert.ok(resetBtn);
    resetBtn.onclick();
    assert.deepEqual(zoomChanges, [1], 'Reset button must invoke onZoomChange(1)');
    viewer.destroy();
  } finally {
    globalThis.document = prevDoc;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }
});

test('6.7c: Crafted TIFFs with huge samplesPerPixel, tile dimensions, entryCount, or invalid LZW fail fast without OOM', () => {
  const buildTiff = entries => {
    const buf = new ArrayBuffer(16 + entries.length * 12 + 32);
    const bytes = new Uint8Array(buf);
    const view = new DataView(buf);
    bytes[0] = 0x49; bytes[1] = 0x49;
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true);
    view.setUint16(8, entries.length, true);
    entries.forEach(([tag, type, count, val], i) => {
      const p = 10 + i * 12;
      view.setUint16(p, tag, true);
      view.setUint16(p + 2, type, true);
      view.setUint32(p + 4, count, true);
      if (type === 3 && count === 1) view.setUint16(p + 8, val, true);
      else view.setUint32(p + 8, val, true);
    });
    return bytes;
  };

  // Huge samplesPerPixel
  const badSamples = buildTiff([
    [256, 4, 1, 2], [257, 4, 1, 2], [258, 3, 1, 8], [277, 3, 1, 65535], [273, 4, 1, 80], [279, 4, 1, 4],
  ]);
  assert.throws(() => decodeBaselineTiffToRGBA(badSamples), /Unsupported TIFF channel count/);

  // Huge tileWidth/tileLength
  const badTile = buildTiff([
    [256, 4, 1, 16], [257, 4, 1, 16], [258, 3, 1, 8], [277, 3, 1, 3], [322, 4, 1, 30000], [323, 4, 1, 30000], [324, 4, 1, 100], [325, 4, 1, 4],
  ]);
  assert.throws(() => decodeBaselineTiffToRGBA(badTile), /Invalid TIFF tile dimensions/);

  // Huge IFD entryCount
  const badIfd = new Uint8Array(16);
  const dv = new DataView(badIfd.buffer);
  badIfd[0] = 0x49; badIfd[1] = 0x49;
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, 50000, true);
  assert.throws(() => decodeBaselineTiffToRGBA(badIfd), /exceeds safe entry limit/);

  // Malformed LZW stream with CLEAR (256) followed by out-of-range firstCode (500) must terminate safely
  const badLzw = buildTiff([
    [256, 4, 1, 4], [257, 4, 1, 4], [258, 3, 1, 8], [259, 3, 1, 5], [277, 3, 1, 1], [273, 4, 1, 96], [279, 4, 1, 8],
  ]);
  // 9-bit CLEAR (0x100 = 100000000) + 9-bit code 500 (111110100)
  badLzw.set([0x80, 0x7D, 0x00, 0x00], 96);
  const res = decodeBaselineTiffToRGBA(badLzw);
  assert.equal(res.width, 4);
  assert.equal(res.height, 4);
});

test('6.7e: EXIF-rotated JPEG is re-encoded as image/jpeg (not PNG) and retains .jpg extension', async () => {
  const {doc, win, makeEl} = makeMiniDom();
  const root = makeEl('div');
  const toBlobMimes = [];
  const origCreateElement = doc.createElement;
  doc.createElement = tag => {
    const el = origCreateElement(tag);
    if (tag === 'canvas') {
      const origToBlob = el.toBlob.bind(el);
      el.toBlob = (cb, mime, q) => { toBlobMimes.push({mime, q}); origToBlob(cb, mime, q); };
    }
    return el;
  };
  const imported = [];
  win.Native = {
    importAttachment: async payload => { imported.push(payload); return {ok: true, path: 'attachments/' + payload.name, name: payload.name}; },
  };
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  globalThis.createImageBitmap = async () => ({width: 12, height: 16, close() {}});
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => {};

  const wf = createImageWorkflow({
    root,
    getContext: () => ({noteId: 'n1', vaultToken: 't1', source: 'hello', preamble: ''}),
    insertSource: () => true,
  });

  try {
    const rotatedJpeg = makeExifJpeg(6, 16, 12);
    const file = new File([rotatedJpeg], 'phone-photo.jpg', {type: 'image/jpeg'});
    wf.open(file);
    // Wait for async acceptFile to complete
    await new Promise(r => setTimeout(r, 30));
    assert.equal(toBlobMimes.length, 1);
    assert.equal(toBlobMimes[0].mime, 'image/jpeg', 'EXIF-rotated JPEG must re-encode as image/jpeg, not image/png');
    assert.equal(toBlobMimes[0].q, 0.92);

    // Click Keep image and confirm attachment stays .jpg
    const keepBtn = root.querySelector('[data-iw="keep"]');
    keepBtn.click();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(imported.length, 1);
    assert.equal(imported[0].name, 'phone-photo.jpg');
  } finally {
    wf.dispose();
    globalThis.createImageBitmap = prevCreateImageBitmap;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }
});

test('6.7f: mathpixMarkdownToLatex protects snake_case_identifiers and double-underscore names while keeping emphasis', () => {
  assert.equal(mathpixMarkdownToLatex('snake_case_identifier'), 'snake\\_case\\_identifier');
  assert.equal(mathpixMarkdownToLatex('foo__bar__baz'), 'foo\\_\\_bar\\_\\_baz');
  assert.equal(mathpixMarkdownToLatex('a_1_b and x_y_z'), 'a\\_1\\_b and x\\_y\\_z');
  assert.equal(mathpixMarkdownToLatex('`my_var_name` and `a _b_ c`'), '\\texttt{my\\_var\\_name} and \\texttt{a \\_b\\_ c}');
  assert.equal(mathpixMarkdownToLatex('(_italic_) and __bold__ and _word_.'), '(\\emph{italic}) and \\textbf{bold} and \\emph{word}.');
  assert.equal(mathpixMarkdownToLatex('Value $x_1$ and my_var_name'), 'Value $x_1$ and my\\_var\\_name');
});
