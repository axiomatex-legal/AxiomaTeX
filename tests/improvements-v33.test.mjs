import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {DEFAULT_MATH_PACKAGES} from '../app/src/main/assets/core.mjs';
import {
  SUPPORTED_IMAGE_EXTENSIONS,
  isSupportedImageFileName,
  detectLocalImageFormat,
  validLocalImageBytes,
  decodeBaselineTiffToRGBA,
  decodeNetpbmToRGBA,
  decodeTgaToRGBA,
  decodeXbmToRGBA,
  createLocalImageViewer,
} from '../app/src/main/assets/local-image-viewer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createEditorSession(initial = '', {latexSuite = true, caret = initial.length} = {}) {
  let value = initial;
  let selStart = caret;
  let selEnd = caret;
  const assist = createEditorAssist({latexSuite});
  assist.reset(value);

  return {
    assist,
    get value() { return value; },
    get caret() { return selEnd; },
    get selection() { return {start: selStart, end: selEnd}; },
    select(start, end = start) {
      selStart = start;
      selEnd = end;
      return this;
    },
    action(act) {
      const range = {start: selStart, end: selEnd};
      const plan = assist.edit(value, range, act);
      if (plan) {
        if (!plan.navigationOnly) {
          value = value.slice(0, plan.range.start) + plan.text + value.slice(plan.range.end);
        }
        selStart = plan.range.start + plan.selectionStart;
        selEnd = plan.range.start + plan.selectionEnd;
      } else if (act.type === 'insertText') {
        value = value.slice(0, selStart) + act.text + value.slice(selEnd);
        selStart += act.text.length;
        selEnd = selStart;
        assist.sync(value);
      } else if (act.type === 'backspace') {
        if (selStart < selEnd) {
          value = value.slice(0, selStart) + value.slice(selEnd);
          selEnd = selStart;
        } else if (selStart > 0) {
          value = value.slice(0, selStart - 1) + value.slice(selStart);
          selStart--;
          selEnd = selStart;
        }
        assist.sync(value);
      }
      return this;
    },
    type(text) {
      for (const ch of text) this.action({type: 'insertText', text: ch});
      return this;
    },
    tab(outdent = false) {
      return this.action({type: 'tab', outdent});
    },
    backspace() {
      return this.action({type: 'backspace'});
    },
  };
}

// ============================================================================
// (1) Automatic Parenthesis Pairing '(' -> ')' with Cursor in Between
// ============================================================================

test('Task (1): typing "(" automatically closes with ")" and places cursor in between across prose and math', () => {
  for (const latexSuite of [false, true]) {
    // Prose
    const prose = createEditorSession('See ', {latexSuite}).type('(');
    assert.equal(prose.value, 'See ()');
    assert.equal(prose.caret, 5);
    prose.type('eq. 1)');
    assert.equal(prose.value, 'See (eq. 1)');
    assert.equal(prose.caret, 11);

    // Inline math
    const math = createEditorSession('$f$', {latexSuite, caret: 2}).type('(x)');
    assert.equal(math.value, '$f(x)$');
    assert.equal(math.caret, 5);

    // Empty generated pair deleted together on Backspace
    const empty = createEditorSession('f', {latexSuite}).type('(');
    assert.equal(empty.value, 'f()');
    assert.equal(empty.caret, 2);
    empty.backspace();
    assert.equal(empty.value, 'f');
    assert.equal(empty.caret, 1);

    // Nested parentheses step over both generated closers cleanly
    const nested = createEditorSession('', {latexSuite}).type('((a+b))');
    assert.equal(nested.value, '((a+b))');
    assert.equal(nested.caret, 7);

    // Selection wrapping
    const wrap = createEditorSession('x + y', {latexSuite}).select(0, 5).type('(');
    assert.equal(wrap.value, '(x + y)');
    assert.deepEqual(wrap.selection, {start: 1, end: 6});
  }
});

test('Task (1): escaped \\( pairs as \\), \\left( pairs as \\right), and comments/verbatim stay literal', () => {
  const inlineCmd = createEditorSession('\\').type('(');
  assert.equal(inlineCmd.value, '\\(\\)');
  assert.equal(inlineCmd.caret, 2);

  const leftRight = createEditorSession('$\\left', {caret: 6}).type('(');
  assert.equal(leftRight.value, '$\\left(\\right)');
  assert.equal(leftRight.caret, 7);

  // Existing \right) ahead is not duplicated with an extra ')'
  const repair = createEditorSession('$\\left x\\right)$', {caret: 6}).type('(');
  assert.equal(repair.value, '$\\left( x\\right)$');

  // Comments, verbatim, and macro definitions stay literal
  assert.equal(createEditorSession('% comment ').type('(').value, '% comment (');
  assert.equal(createEditorSession('\\verb|').type('(').value, '\\verb|(');
  assert.equal(createEditorSession('\\begin{verbatim}\n').type('(').value, '\\begin{verbatim}\n(');
  assert.equal(createEditorSession('\\newcommand{\\foo}{').type('(').value, '\\newcommand{\\foo}{(');
});

// ============================================================================
// (2) "Open Image" Local Image Viewer & Multi-Format Decoders
// ============================================================================

function makeMinimalPng(w = 4, h = 3) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, w, false);
  view.setUint32(20, h, false);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

function makeMinimalJpeg(w = 16, h = 12) {
  return new Uint8Array([
    0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10,
    0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xFF, 0xC0, 0x00, 0x0B, 0x08, (h >> 8) & 0xFF, h & 0xFF, (w >> 8) & 0xFF, w & 0xFF, 0x01, 0x01, 0x11, 0x00,
    0xFF, 0xD9,
  ]);
}

function makeMinimalGif(w = 8, h = 6) {
  return new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    w & 0xFF, (w >> 8) & 0xFF,
    h & 0xFF, (h >> 8) & 0xFF,
    0x00, 0x00, 0x00, 0x3B,
  ]);
}

function makeMinimalBmp(w = 2, h = 2) {
  const bytes = new Uint8Array(54 + 16);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x42; bytes[1] = 0x4D;
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  return bytes;
}

function makeMinimalWebp(w = 10, h = 9) {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  bytes[24] = (w - 1) & 0xFF;
  bytes[27] = (h - 1) & 0xFF;
  return bytes;
}

function makeMinimalIco(w = 32, h = 32) {
  const bytes = new Uint8Array(22);
  bytes[2] = 1; // ICO
  bytes[4] = 1; // 1 image
  bytes[6] = w;
  bytes[7] = h;
  return bytes;
}

function makeMinimalAvif() {
  const bytes = new Uint8Array(24);
  bytes[3] = 24;
  bytes.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
  bytes.set([0x61, 0x76, 0x69, 0x66], 8); // avif
  return bytes;
}

function makeUncompressedRgbTiff() {
  // 2x1 RGB TIFF (pixel 0 = red [255,0,0], pixel 1 = green [0,255,0])
  const buf = new ArrayBuffer(128);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  bytes[0] = 0x49; bytes[1] = 0x49; // Little-endian 'II'
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true); // IFD at offset 8
  const entries = [
    [256, 4, 1, 2],   // ImageWidth = 2
    [257, 4, 1, 1],   // ImageLength = 1
    [258, 3, 3, 110], // BitsPerSample -> offset 110 (8, 8, 8)
    [259, 3, 1, 1],   // Compression = 1 (None)
    [262, 3, 1, 2],   // Photometric = 2 (RGB)
    [273, 4, 1, 116], // StripOffsets = 116
    [277, 3, 1, 3],   // SamplesPerPixel = 3
    [278, 4, 1, 1],   // RowsPerStrip = 1
    [279, 4, 1, 6],   // StripByteCounts = 6
  ];
  view.setUint16(8, entries.length, true);
  entries.forEach(([tag, type, count, val], idx) => {
    const p = 10 + idx * 12;
    view.setUint16(p, tag, true);
    view.setUint16(p + 2, type, true);
    view.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(p + 8, val, true);
    else view.setUint32(p + 8, val, true);
  });
  view.setUint16(110, 8, true);
  view.setUint16(112, 8, true);
  view.setUint16(114, 8, true);
  bytes.set([255, 0, 0, 0, 255, 0], 116);
  return bytes;
}

test('Task (2): case-insensitive image extension and magic-byte detection covers all common image formats', () => {
  for (const name of [
    'photo.jpg', 'PHOTO.JPG', 'figure.JPEG', 'diagram.png', 'PLOT.PNG',
    'anim.gif', 'poster.WEBP', 'scan.bmp', 'icon.ICO', 'cursor.CUR',
    'vector.SVG', 'modern.AVIF', 'microscopy.TIF', 'archive.tiff',
    'matrix.ppm', 'gray.PGM', 'mask.pbm', 'texture.TGA', 'glyph.xbm',
  ]) {
    assert.equal(isSupportedImageFileName(name), true, name);
  }
  assert.equal(isSupportedImageFileName('notes.tex'), false);
  assert.equal(isSupportedImageFileName('paper.pdf'), false);
  assert.ok(SUPPORTED_IMAGE_EXTENSIONS.length >= 20);

  assert.equal(detectLocalImageFormat(makeMinimalPng(), 'FIG.PNG')?.format, 'png');
  assert.equal(detectLocalImageFormat(makeMinimalJpeg(), 'PHOTO.JPEG')?.format, 'jpeg');
  assert.equal(detectLocalImageFormat(makeMinimalGif(), 'clip.GIF')?.format, 'gif');
  assert.equal(detectLocalImageFormat(makeMinimalBmp(), 'win.BMP')?.format, 'bmp');
  assert.equal(detectLocalImageFormat(makeMinimalWebp(), 'hero.WEBP')?.format, 'webp');
  assert.equal(detectLocalImageFormat(makeMinimalIco(), 'app.ICO')?.format, 'ico');
  assert.equal(detectLocalImageFormat(makeMinimalAvif(), 'hdr.AVIF')?.format, 'avif');
  assert.equal(detectLocalImageFormat(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>'), 'plot.SVG')?.format, 'svg');
  assert.equal(detectLocalImageFormat(makeUncompressedRgbTiff(), 'PAGE.TIFF')?.format, 'tiff');

  assert.throws(() => validLocalImageBytes(new Uint8Array(0), 'empty.png'), /smaller than 128 MB/);
  assert.throws(() => validLocalImageBytes(new TextEncoder().encode('not an image'), 'notes.txt'), /not a recognized image format/);
});

test('Task (2): pure-JS TIFF, Netpbm (PPM/PGM/PBM), TGA, and XBM decoders produce exact RGBA pixels', () => {
  // TIFF
  const tiff = decodeBaselineTiffToRGBA(makeUncompressedRgbTiff());
  assert.equal(tiff.width, 2);
  assert.equal(tiff.height, 1);
  assert.deepEqual([...tiff.rgba], [255, 0, 0, 255, 0, 255, 0, 255]);

  // ASCII PPM (P3) with comments
  const ppmBytes = new TextEncoder().encode('P3\n# comment line\n2 1\n255\n10 20 30  200 150 100\n');
  const ppm = decodeNetpbmToRGBA(ppmBytes);
  assert.equal(ppm.width, 2);
  assert.equal(ppm.height, 1);
  assert.deepEqual([...ppm.rgba], [10, 20, 30, 255, 200, 150, 100, 255]);

  // Binary PGM (P5)
  const pgmBytes = new Uint8Array([...new TextEncoder().encode('P5 2 1 255\n'), 64, 192]);
  const pgm = decodeNetpbmToRGBA(pgmBytes);
  assert.deepEqual([...pgm.rgba], [64, 64, 64, 255, 192, 192, 192, 255]);

  // TGA (2x1 24-bit top-left origin, BGR pixels)
  const tgaBytes = new Uint8Array(18 + 6);
  tgaBytes[2] = 2; // uncompressed truecolor
  tgaBytes[12] = 2; // width = 2
  tgaBytes[14] = 1; // height = 1
  tgaBytes[16] = 24; // 24-bit
  tgaBytes[17] = 0x20; // top-left origin
  tgaBytes.set([30, 20, 10, 90, 80, 70], 18); // BGR
  const tga = decodeTgaToRGBA(tgaBytes);
  assert.deepEqual([...tga.rgba], [10, 20, 30, 255, 70, 80, 90, 255]);

  // XBM (2x1 bitmap, byte 0x01 -> pixel 0 black, pixel 1 white)
  const xbmBytes = new TextEncoder().encode('#define icon_width 2\n#define icon_height 1\nstatic unsigned char icon_bits[] = { 0x01 };');
  const xbm = decodeXbmToRGBA(xbmBytes);
  assert.deepEqual([...xbm.rgba], [0, 0, 0, 255, 255, 255, 255, 255]);
});

function installMockViewerDom() {
  const prevDoc = globalThis.document;
  const makeNode = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      className: '',
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      clientWidth: 800,
      clientHeight: 600,
      scrollTop: 0,
      scrollLeft: 0,
      classList: {
        add(...names) { names.forEach(n => classes.add(n)); node.className = [...classes].join(' '); },
        remove(...names) { names.forEach(n => classes.delete(n)); node.className = [...classes].join(' '); },
        toggle(name, force) {
          const on = force === undefined ? !classes.has(name) : Boolean(force);
          if (on) classes.add(name); else classes.delete(name);
          node.className = [...classes].join(' ');
          return on;
        },
        contains(name) { return classes.has(name); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...items) {
        for (const item of items) {
          const child = typeof item === 'string' ? {nodeType: 3, textContent: item} : item;
          child.parentNode = node;
          node.children.push(child);
          if (node.tagName === 'SELECT' && child.tagName === 'OPTION' && !node.value) node.value = child.value;
        }
      },
      replaceChildren(...items) { node.children = []; node.append(...items); },
      remove() {
        if (node.parentNode) {
          node.parentNode.children = node.parentNode.children.filter(c => c !== node);
          node.parentNode = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      getContext() {
        return {
          createImageData: (w, h) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}),
          putImageData: () => {},
        };
      },
    };
    return node;
  };
  globalThis.document = {createElement: makeNode};
  return () => { globalThis.document = prevDoc; };
}

test('Task (2): createLocalImageViewer opens native & decoded images, rotates layout accurately, and cleans up', async () => {
  const restore = installMockViewerDom();
  try {
    const root = globalThis.document.createElement('div');
    const opened = [];
    const errors = [];
    const viewer = createLocalImageViewer({
      root,
      zoom: 1,
      onImage: info => opened.push(info),
      onError: msg => errors.push(msg),
    });

    // Open PNG (400 x 200)
    const okPng = await viewer.open({name: 'diagram.PNG', bytes: makeMinimalPng(400, 200)});
    assert.equal(okPng, true);
    assert.equal(errors.length, 0);
    assert.equal(viewer.getName(), 'diagram.PNG');
    assert.equal(viewer.getFormat(), 'PNG');
    assert.deepEqual(viewer.getDimensions(), {width: 400, height: 200});
    assert.equal(opened.at(-1).name, 'diagram.PNG');

    // Rotate 90 degrees clockwise and verify frame dimensions swap cleanly
    const section = root.children[0];
    const toolbar = section.children[0];
    const scroll = section.children[1];
    const frame = scroll.children[0];
    assert.equal(frame.style.width, '400px');
    assert.equal(frame.style.height, '200px');

    const rotateRightBtn = toolbar.children.find(b => b.textContent === '↻');
    rotateRightBtn.onclick();
    assert.equal(frame.style.width, '200px');
    assert.equal(frame.style.height, '400px');

    // Zoom to 1.5x
    viewer.setZoom(1.5);
    assert.equal(frame.style.width, '300px');
    assert.equal(frame.style.height, '600px');

    // Capture & restore view state
    const snapshot = viewer.captureViewState();
    assert.equal(snapshot.rotation, 90);
    const resetBtn = toolbar.children.find(b => b.textContent === 'Reset');
    resetBtn.onclick();
    assert.equal(viewer.captureViewState().rotation, 0);
    viewer.restoreViewState(snapshot);
    assert.equal(viewer.captureViewState().rotation, 90);

    // Open TIFF image in the same viewer pane
    const okTiff = await viewer.open({name: 'scan.TIFF', bytes: makeUncompressedRgbTiff()});
    assert.equal(okTiff, true);
    assert.equal(viewer.getFormat(), 'TIFF');
    assert.deepEqual(viewer.getDimensions(), {width: 2, height: 1});

    viewer.destroy();
    assert.equal(root.children.length, 0);
  } finally {
    restore();
  }
});

test('Task (2): workspace and desktop bridge wire "Open Image" pane type alongside Note, Render, Graph, PDF file, Drawing', () => {
  const workspaceSrc = fs.readFileSync(path.join(ROOT, 'app/src/main/assets/workspace.mjs'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop/main.cjs'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'desktop/preload.cjs'), 'utf8');

  assert.match(workspaceSrc, /\['note','Note'\],\['render-editor','Render'\],\['graph','Graph'\],\['local-pdf','PDF file'\],\['drawing','Drawing'\],\['local-image','Open Image'\]/);
  assert.match(workspaceSrc, /add-local-image-pane/);
  assert.match(workspaceSrc, /openImageFile/);
  assert.match(workspaceSrc, /chooseLocalImage/);
  assert.match(mainSrc, /handle\('axiom:image-choose'/);
  assert.match(preloadSrc, /chooseLocalImage:\(\)=>ipcRenderer\.invoke\('axiom:image-choose'\)/);
});

// ============================================================================
// (3) Built-In LaTeX Suite Automatic & Tab-Triggered Snippets
// ============================================================================

test('Task (3): text-mode math triggers mk, dm, inline dm, and list dm work with strict word-boundary protection', () => {
  // mk -> $|$ with dollar step-over and empty Backspace
  const mk = createEditorSession('Let ').type('mk');
  assert.equal(mk.value, 'Let $$');
  assert.equal(mk.caret, 5);
  mk.type('x$');
  assert.equal(mk.value, 'Let $x$');
  assert.equal(mk.caret, 7);

  const mkBackspace = createEditorSession('').type('mk').backspace();
  assert.equal(mkBackspace.value, '');

  // Standalone dm
  const dm = createEditorSession('').type('dm');
  assert.equal(dm.value, '$$\n\n$$');
  assert.equal(dm.caret, 3);

  // dm after word on same line: /(\S\s*)dm/
  const afterWord = createEditorSession('Consider ').type('dm');
  assert.equal(afterWord.value, 'Consider \n$$\n\n$$');

  // Word-boundary protection: English words ending in "dm" must NEVER trigger display math!
  for (const word of ['admin', 'edm', 'cadmium']) {
    assert.equal(createEditorSession('').type(word).value, word);
    assert.equal(createEditorSession('- ').type(word).value, '- ' + word);
  }

  // Display math in a bulleted or numbered list
  const listDm = createEditorSession('- Compute ').type('dm');
  assert.equal(listDm.value, '- Compute \n  $$\n  \n  $$');
});

test('Task (3): beg and matrix/cases/align/array environments adapt to inline (nA) vs display (MA) math with live mirrored tabstops', () => {
  // Display math beg: mirrored $0 updates both \begin{...} and \end{...} live, Tab jumps to body $1!
  const dispBeg = createEditorSession('$$\n\n$$', {caret: 3}).type('beg');
  assert.equal(dispBeg.value, '$$\n\\begin{}\n\n\\end{}\n$$');
  dispBeg.type('pmatrix');
  assert.equal(dispBeg.value, '$$\n\\begin{pmatrix}\n\n\\end{pmatrix}\n$$');
  dispBeg.tab();
  assert.equal(dispBeg.caret, '$$\n\\begin{pmatrix}\n'.length);

  // Inline math beg
  const inlineBeg = createEditorSession('$$', {caret: 1}).type('beg').type('cases').tab().type('1');
  assert.equal(inlineBeg.value, '$\\begin{cases} 1 \\end{cases}$');

  // Direct environment triggers in block math vs inline math
  assert.equal(createEditorSession('$$\n\n$$', {caret: 3}).type('bmat').value, '$$\n\\begin{bmatrix}\n\n\\end{bmatrix}\n$$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('pmat').value, '$\\begin{pmatrix}\\end{pmatrix}$');
  assert.equal(createEditorSession('$$\n\n$$', {caret: 3}).type('cases').value, '$$\n\\begin{cases}\n\n\\end{cases}\n$$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('align').value, '$\\begin{align}\\end{align}$');
});

test('Task (3): Greek letter shortcuts (@a..@O, :e, :t, ome, Ome), bare Greek names, space insertion, and manual macro guard', () => {
  const pairs = [
    ['@a', '\\alpha'], ['@b', '\\beta'], ['@g', '\\gamma'], ['@G', '\\Gamma'],
    ['@d', '\\delta'], ['@D', '\\Delta'], ['@e', '\\epsilon'], [':e', '\\varepsilon'],
    ['@z', '\\zeta'], ['@t', '\\theta'], ['@T', '\\Theta'], [':t', '\\vartheta'],
    ['@i', '\\iota'], ['@k', '\\kappa'], ['@l', '\\lambda'], ['@L', '\\Lambda'],
    ['@s', '\\sigma'], ['@S', '\\Sigma'], ['@u', '\\upsilon'], ['@U', '\\Upsilon'],
    ['@o', '\\omega'], ['@O', '\\Omega'], ['ome', '\\omega'], ['Ome', '\\Omega'],
    ['alpha', '\\alpha'], ['theta', '\\theta'], ['vartheta', '\\vartheta'],
    ['varphi', '\\varphi'], ['epsilon', '\\epsilon'], ['varepsilon', '\\varepsilon'],
    ['upsilon', '\\upsilon'], ['Upsilon', '\\Upsilon'], ['psi', '\\psi'],
  ];
  for (const [input, expected] of pairs) {
    const s = createEditorSession('$$', {caret: 1}).type(input);
    assert.equal(s.value, `$${expected}$`, `${input} -> ${expected}`);
  }

  // Space after Greek letter when followed by a letter
  assert.equal(createEditorSession('$$', {caret: 1}).type('alphax').value, '$\\alpha x$');

  // Typing \theta manually with a leading backslash stays intact without double backslashes or premature splits
  assert.equal(createEditorSession('$$', {caret: 1}).type('\\theta').value, '$\\theta$');
});

test('Task (3): operations, fractions, multi-stop Tab navigation, accents, and Greek postfix modifiers', () => {
  assert.equal(createEditorSession('$x$', {caret: 2}).type('sr').value, '$x^{2}$');
  assert.equal(createEditorSession('$x$', {caret: 2}).type('cb').value, '$x^{3}$');
  assert.equal(createEditorSession('$x$', {caret: 2}).type('invs').value, '$x^{-1}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('pinvs').value, '$p^{-1}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('piinvs').value, '$\\pi ^{-1}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('mund').value, '$\\underline{m}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('nund').value, '$\\underline{n}$');
  assert.equal(createEditorSession('$z$', {caret: 2}).type('conj').value, '$z^{*}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('disp').value, '$\\displaystyle$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('Re').value, '$\\mathrm{Re}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('Im').value, '$\\mathrm{Im}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('trace').value, '$\\mathrm{Tr}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('top').value, '$\\top$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('det').value, '$\\det$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('exp').value, '$\\exp$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('ln').value, '$\\ln$');

  // Multi-stop fraction '//' -> \frac{$0}{$1}$2
  const frac = createEditorSession('$$', {caret: 1}).type('//').type('a+1').tab().type('b-1').tab().type('+c');
  assert.equal(frac.value, '$\\frac{a+1}{b-1}+c$');

  // rd, _, sts, sq, ee, text, ", bf, rm, gif, pmod
  assert.equal(createEditorSession('$x$', {caret: 2}).type('rd').type('k').tab().type('+1').value, '$x^{k}+1$');
  assert.equal(createEditorSession('$x$', {caret: 2}).type('_').type('0').value, '$x_{0}$');
  assert.equal(createEditorSession('$x$', {caret: 2}).type('sts').type('max').value, '$x_\\text{max}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('sq').type('2').value, '$\\sqrt{ 2 }$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('ee').type('ix').value, '$e^{ ix }$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('"').type('if ').value, '$\\text{if }$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('pmod').value, '$\\pmod{n}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('gif').type('x').value, '$\\textlbrackdbl x \\textrbrackdbl $');

  // Postfix letter & Greek accents
  assert.equal(createEditorSession('$$', {caret: 1}).type('xhat').value, '$\\hat{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xbar').value, '$\\bar{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xdot').value, '$\\dot{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xddot').value, '$\\ddot{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xtilde').value, '$\\tilde{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xund').value, '$\\underline{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xvec').value, '$\\vec{x}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('v,.').value, '$\\mathbf{v}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('v.,').value, '$\\mathbf{v}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('@a,.').value, '$\\boldsymbol{\\alpha}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('@a sr').value, '$\\alpha^{2}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('@a hat').value, '$\\hat{\\alpha}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('@a vec').value, '$\\vec{\\alpha}$');
});

test('Task (3): auto-subscripts, xii/exists disambiguation, chemistry excludedMacros, and \\label/\\eqref protection', () => {
  assert.equal(createEditorSession('$$', {caret: 1}).type('x3').value, '$x_{3}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('x34').value, '$x_{34}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('@a34').value, '$\\alpha_{34}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xdot34').value, '$\\dot{x}_{34}$');
  assert.equal(createEditorSession('$\\dot{\\vec{a}}$', {caret: 14}).type('34').value, '$\\dot{\\vec{a}}_{34}$');

  assert.equal(createEditorSession('$$', {caret: 1}).type('xnn').value, '$x_{n}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xii').value, '$x_{i}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xjj').value, '$x_{j}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('xp1').value, '$x_{n+1}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('ynn').value, '$y_{n}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('yii').value, '$y_{i}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('yjj').value, '$y_{j}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('exists').value, '$\\exists$');

  // Symbol followed by digit inserts a space instead of subscript
  assert.equal(createEditorSession('$$', {caret: 1}).type('ooo2').value, '$\\infty 2$');

  // Chemistry excludedMacros: \ce{ H2O -> CO2 } and \pu{ m3 } suppress auto-subscripts and ->
  const ce = createEditorSession('$$', {caret: 1}).type('cee').type('H2O -> CO2');
  assert.equal(ce.value, '$\\ce{ H2O -> CO2 }$');
  const pu = createEditorSession('$$', {caret: 1}).type('pu').type('m3');
  assert.equal(pu.value, '$\\pu{ m3 }$');

  // Structural LaTeX commands (\label, \eqref, \ref) inside math never corrupt identifiers
  const eqLabel = createEditorSession('$$\\label{}$$', {caret: 9}).type('eq:x1_sr');
  assert.equal(eqLabel.value, '$$\\label{eq:x1_sr}$$');
  const eqRef = createEditorSession('$\\eqref{}$', {caret: 8}).type('thm:alpha2');
  assert.equal(eqRef.value, '$\\eqref{thm:alpha2}$');
});

test('Task (3): symbols, arrows, sets, derivatives, integrals, Tab triggers, trig, visual selections, QM, brackets, Taylor & idenN', () => {
  const symbolPairs = [
    ['ooo', '\\infty'], ['+-', '\\pm'], ['-+', '\\mp'], ['...', '\\dots'],
    ['nabl', '\\nabla'], ['xx', '\\times'], ['**', '\\cdot'], ['para', '\\parallel'],
    ['deg', '\\degree'], ['===', '\\equiv'], ['!=', '\\neq'], ['>=', '\\geq'],
    ['<=', '\\leq'], ['>>', '\\gg'], ['<<', '\\ll'], ['simm', '\\sim'],
    ['sim=', '\\simeq'], ['prop', '\\propto'], ['<->', '\\leftrightarrow '],
    ['->', '\\to'], ['!>', '\\mapsto'], ['=>', '\\implies'], ['=<', '\\impliedby'],
    ['and', '\\cap'], ['orr', '\\cup'], ['inn', '\\in'], ['notin', '\\not\\in'],
    ['bslash', '\\, \\backslash \\,'], ['\\\\\\', '\\setminus'], ['sub=', '\\subseteq'],
    ['sup=', '\\supseteq'], ['eset', '\\emptyset'],
    ['LL', '\\mathcal{L}'], ['HH', '\\mathcal{H}'], ['CC', '\\mathbb{C}'],
    ['RR', '\\mathbb{R}'], ['ZZ', '\\mathbb{Z}'], ['NN', '\\mathbb{N}'], ['QQ', '\\mathbb{Q}'],
    ['ddt', '\\frac{d}{dt} '], ['oint', '\\oint'], ['iint', '\\iint'], ['iiint', '\\iiint'],
    ['kbt', 'k_{B}T'], ['msun', 'M_{\\odot}'], ['dag', '^{\\dagger}'],
    ['o+', '\\oplus '], ['ox', '\\otimes '], ['he4', '{}^{4}_{2}He '], ['he3', '{}^{3}_{2}He '],
  ];
  for (const [input, expected] of symbolPairs) {
    assert.equal(createEditorSession('$$', {caret: 1}).type(input).value, `$${expected}$`, input);
  }

  // Tab-triggered snippets (\sum, \prod, \int, par, paXY)
  assert.equal(createEditorSession('$$', {caret: 1}).type('sum').tab().value, '$\\sum_{i=1}^{N} $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('prod').tab().value, '$\\prod_{i=1}^{N} $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('int').tab().value, '$\\int  \\, dx $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('par').tab().value, '$\\frac{ \\partial y }{ \\partial x } $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('pafg').tab().value, '$\\frac{ \\partial f }{ \\partial g } $');

  // Auto derivatives & integrals
  assert.equal(createEditorSession('$$', {caret: 1}).type('par2').value, '$\\frac{ \\partial^{2} y }{ \\partial x^{2} } $');
  const parn = createEditorSession('$$', {caret: 1}).type('parn').type('k');
  assert.equal(parn.value, '$\\frac{ \\partial^{k} y }{ \\partial x^{k} } $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('dint').value, '$\\int_{0}^{1}  \\, dx $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('oinf').value, '$\\int_{0}^{\\infty}  \\, dx $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('infi').value, '$\\int_{-\\infty}^{\\infty}  \\, dx $');

  // Trigonometry (including hyperbolic h-skipping and inverse trig operators)
  assert.equal(createEditorSession('$$', {caret: 1}).type('sinx').value, '$\\sin x$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('sinhx').value, '$\\sinh x$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('arccsc').value, '$\\operatorname{arccsc}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('arcsec').value, '$\\operatorname{arcsec}$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('arccot').value, '$\\operatorname{arccot}$');

  // Visual selection operations: U, O, B, C, K, S
  assert.equal(createEditorSession('$a+b$', {caret: 1}).select(1, 4).type('U').value, '$\\underbrace{ a+b }_{  }$');
  assert.equal(createEditorSession('$a+b$', {caret: 1}).select(1, 4).type('O').value, '$\\overbrace{ a+b }^{  }$');
  assert.equal(createEditorSession('$a+b$', {caret: 1}).select(1, 4).type('B').value, '$\\underset{  }{ a+b }$');
  assert.equal(createEditorSession('$a+b$', {caret: 1}).select(1, 4).type('C').value, '$\\cancel{ a+b }$');
  assert.equal(createEditorSession('$a+b$', {caret: 1}).select(1, 4).type('K').value, '$\\cancelto{  }{ a+b }$');
  assert.equal(createEditorSession('$a+b$', {caret: 1}).select(1, 4).type('S').value, '$\\sqrt{ a+b }$');
  // Collapsed typing of U, O, B, C, K, S remains ordinary capital letters!
  assert.equal(createEditorSession('$$', {caret: 1}).type('UOBCKS').value, '$UOBCKS$');

  // Quantum mechanics & Brackets
  const outer = createEditorSession('$$', {caret: 1}).type('outer').type('\\phi');
  assert.equal(outer.value, '$\\ket{\\phi} \\bra{\\phi} $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('avg').type('H').value, '$\\langle H \\rangle $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('norm').type('v').value, '$\\lvert v \\rvert $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('Norm').type('A').value, '$\\lVert A \\rVert $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('ceil').type('x').value, '$\\lceil x \\rceil $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('floor').type('x').value, '$\\lfloor x \\rfloor $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('lr(').type('x').value, '$\\left( x \\right) $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('lr[').type('x').value, '$\\left[ x \\right] $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('lr{').type('x').value, '$\\left\\{ x \\right\\} $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('lr|').type('x').value, '$\\left| x \\right| $');
  assert.equal(createEditorSession('$$', {caret: 1}).type('lra').type('x').value, '$\\left< x \\right> $');

  // Taylor expansion with live mirrored function name ${0:f} -> g
  const tayl = createEditorSession('$$', {caret: 1}).type('tayl').type('g');
  assert.equal(tayl.value, '$g(x + h) = g(x) + g\'(x)h + g\'\'(x) \\frac{h^{2}}{2!} + \\dots$');

  // Dynamic JS function replacement: iden3 -> 3x3 identity matrix
  assert.equal(
    createEditorSession('$$', {caret: 1}).type('iden3').value,
    '$\\begin{pmatrix}\n1 & 0 & 0 \\\\\n0 & 1 & 0 \\\\\n0 & 0 & 1\n\\end{pmatrix}$',
  );

  // Built-in default math preamble provides fallbacks for LaTeX Suite macros (\degree, \textlbrackdbl, \ce, \pu)
  for (const cmd of ['\\degree', '\\textlbrackdbl', '\\textrbrackdbl', '\\ce', '\\pu']) {
    assert.ok(DEFAULT_MATH_PACKAGES.includes(cmd), `DEFAULT_MATH_PACKAGES provides ${cmd}`);
  }
});
