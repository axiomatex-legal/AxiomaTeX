import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { TexyonEngineAdapter, closeTexyonRasters } from '../app/src/main/assets/tex/texyon-engine.mjs';
import { acquireCompilerEngine, getExistingCompilerEngine, destroyAllPooledEngines } from '../app/src/main/assets/tex/engine-pool.mjs';
import { Typesetter } from '../app/src/main/assets/typesetter.mjs';
import { pdfAppearancePreamble, makeNoteDocument } from '../app/src/main/assets/layout.mjs';
import { createPDFSync } from '../app/src/main/assets/pdf-sync.mjs';
import { createPageViewport, computeRasterScale, createTexyonLivePreview } from '../app/src/main/assets/texyon-live-preview.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeFakeBitmap(w = 600, h = 800) {
  return {
    width: w,
    height: h,
    closed: false,
    close() {
      this.closed = true;
      this.width = 0;
      this.height = 0;
    },
  };
}

// ============================================================================
// 63.1 — TexyonEngineAdapter & engine-pool.mjs (raster: true, eviction, binaryCache)
// ============================================================================

test('63.1: TexyonEngineAdapter two-tier previewOnly, exact binaryCache, pendingSlots dedupe, eviction safety & bitmap cleanup', async () => {
  const seenFiles = [];
  const seenScales = [];
  let exportCalls = 0;
  let createCalls = 0;

  const adapter = new TexyonEngineAdapter({
    createEngine: async () => {
      const id = ++createCalls;
      return {
        id,
        closed: false,
        async compile(files, viewport, scale) {
          seenFiles.push({ id, files: { ...files }, viewport, scale });
          seenScales.push(scale);
          const bm = scale ? makeFakeBitmap(800, 1100) : null;
          return {
            outcome: 'ok',
            published: true,
            pageCount: 2,
            pageSizes: [[419.53, 595.28], [419.53, 595.28]],
            changed: [0],
            removed: [],
            rasters: bm ? [{ index: 0, bitmap: bm }] : [],
            tailPending: false,
            stats: { unsupportedPages: 0 },
            diagnostics: [],
            log: '',
            elapsedMs: 12,
          };
        },
        async raster(pages, _scale) {
          return pages.map(index => ({ index, bitmap: makeFakeBitmap(600, 850) }));
        },
        async continueTail() {
          return { done: true, changed: [1], rasters: [{ index: 1, bitmap: makeFakeBitmap(600, 850) }], tailPending: false };
        },
        async exportPdf() {
          exportCalls++;
          const tailBm = makeFakeBitmap(400, 500);
          return {
            pdf: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, id]),
            tail: [{ rasters: [{ index: 0, bitmap: tailBm }] }],
            _tailBm: tailBm,
            elapsedMs: 15,
          };
        },
        async forwardSearch() {
          return { rect: { pageIndex: 0, hBp: 72, vBp: 100, widthBp: 80, heightBp: 12, depthBp: 4 }, boxes: [] };
        },
        async backwardSearch() {
          return { path: 'main.tex', line: 4, column: 2 };
        },
        cancel() {},
        async close() {
          this.closed = true;
        },
      };
    },
  });

  // 1. previewOnly: true skips exportPdf() and clamps scale to [0.25, 4]
  const imgA1 = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const r1 = await adapter.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {
    incrementalKey: 'slot-a',
    previewOnly: true,
    viewport: [0, 1],
    scale: 99, // clamped to 4
    files: { 'attachments/fig.png': imgA1 },
  });
  assert.equal(r1.status, 0);
  assert.equal(r1.mode, 'texyon-raster');
  assert.equal(r1.pdf, null);
  assert.equal(exportCalls, 0, 'previewOnly must NOT invoke exportPdf()');
  assert.equal(r1.preview.scale, 4, 'scale > 4 must clamp to 4');
  assert.equal(r1.preview.pageCount, 2);
  assert.equal(r1.preview.unsupportedPages, 0);
  assert.equal(r1.preview.rasters.length, 1);
  assert.equal(r1.preview.rasters[0].bitmap.closed, false);
  closeTexyonRasters(r1.preview.rasters);
  assert.equal(r1.preview.rasters[0].bitmap.closed, true);

  // 2. Exact binaryCache: same bytes passed in a NEW Uint8Array must reuse EXACT ref
  const ref1 = seenFiles[0].files['attachments/fig.png'];
  const imgA2Copy = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.notEqual(imgA2Copy, imgA1);
  const r2 = await adapter.compile('\\documentclass{article}\\begin{document}Hi2\\end{document}', {
    incrementalKey: 'slot-a',
    previewOnly: true,
    viewport: [0, 0],
    scale: undefined, // skip raster CPU
    files: { 'attachments/fig.png': imgA2Copy },
  });
  assert.equal(r2.status, 0);
  assert.equal(seenFiles[1].scale, undefined);
  assert.equal(seenFiles[1].files['attachments/fig.png'], ref1, 'Identical binary bytes must keep exact Uint8Array object identity');

  // 3. Same-length overwrite (Figure Studio PNG overwrite) MUST produce a NEW ref with new bytes!
  const imgA3Modified = new Uint8Array([1, 2, 3, 4, 99, 6, 7, 8]);
  const r3 = await adapter.compile('\\documentclass{article}\\begin{document}Hi3\\end{document}', {
    incrementalKey: 'slot-a',
    previewOnly: true,
    viewport: [0, 0],
    scale: 0.05, // clamped to 0.25
    files: { 'attachments/fig.png': imgA3Modified },
  });
  assert.equal(r3.preview.scale, 0.25, 'scale < 0.25 must clamp to 0.25');
  assert.notEqual(seenFiles[2].files['attachments/fig.png'], ref1, 'Same-length byte overwrite must invalidate cached binary ref');
  assert.equal(seenFiles[2].files['attachments/fig.png'][4], 99);
  closeTexyonRasters(r3.preview.rasters);

  // 4. Warm-slot rasterPages filters out-of-bounds indices (>= lastPageCount=2)
  const rp = await adapter.rasterPages('slot-a', [-1, 0, 1, 2, 9], 2.0);
  assert.equal(rp.status, 0);
  assert.deepEqual(rp.rasters.map(x => x.index), [0, 1]);
  closeTexyonRasters(rp.rasters);

  // 5. Warm-slot exportPdf validates expectedToken and closes exported.tail bitmaps
  const staleExp = await adapter.exportPdf('slot-a', { expectedToken: r1.preview.compileToken });
  assert.equal(staleExp.status, -255);
  assert.equal(staleExp.stale, true);

  const okExp = await adapter.exportPdf('slot-a', { expectedToken: r3.preview.compileToken });
  assert.equal(okExp.status, 0);
  assert.equal(okExp.pdf[5], 1);
  assert.equal(exportCalls, 1);

  // 6. Warm-slot methods on unknown/evicted slot return evicted: true WITHOUT calling createEngine
  const beforeCreate = createCalls;
  const miss = await adapter.rasterPages('never-created', [0], 1.5);
  assert.equal(miss.status, -255);
  assert.equal(miss.evicted, true);
  assert.equal(createCalls, beforeCreate, 'Warm-slot miss must NOT lazily create a new worker');

  // 7. Concurrent cold starts on same key dedupe via pendingSlots
  let slowCreateCount = 0;
  let releaseCreate = null;
  const dedupeAdapter = new TexyonEngineAdapter({
    createEngine: async () => {
      slowCreateCount++;
      await new Promise(resolve => { releaseCreate = resolve; });
      return {
        async compile() { return { outcome: 'ok', published: true, pageCount: 1, pageSizes: [[400, 600]], changed: [0], removed: [], rasters: [], stats: { unsupportedPages: 0 }, diagnostics: [], log: '' }; },
        async exportPdf() { return { pdf: new Uint8Array([37, 80, 68, 70]) }; },
        async close() {},
      };
    },
  });
  const pA = dedupeAdapter.compile('doc', { incrementalKey: 'same', previewOnly: true });
  const pB = dedupeAdapter.compile('doc', { incrementalKey: 'same', previewOnly: true });
  await new Promise(r => setTimeout(r, 15));
  releaseCreate();
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(slowCreateCount, 1, 'Concurrent cold starts for the same key must create only 1 worker');
  assert.equal(resA.status, 0);
  assert.equal(resB.status, 0);
  dedupeAdapter.close();

  // 8. LRU eviction rejects hung promises immediately (no Worker.terminate hang!)
  let slotNum = 0;
  const evictAdapter = new TexyonEngineAdapter({
    createEngine: async () => {
      const n = ++slotNum;
      return {
        async compile() {
          if (n === 1) {
            return { outcome: 'ok', published: true, pageCount: 1, pageSizes: [[400, 600]], changed: [0], removed: [], rasters: [], stats: { unsupportedPages: 0 }, diagnostics: [], log: '' };
          }
          return { outcome: 'ok', published: true, pageCount: 1, pageSizes: [[400, 600]], changed: [0], removed: [], rasters: [], stats: { unsupportedPages: 0 }, diagnostics: [], log: '' };
        },
        async forwardSearch() {
          if (n === 1) return new Promise(() => {}); // simulates hung worker promise on terminate
          return null;
        },
        async exportPdf() { return { pdf: new Uint8Array([37, 80, 68, 70]) }; },
        async close() {},
      };
    },
  });
  const s1 = await evictAdapter.compile('1', { incrementalKey: 'k1', previewOnly: true });
  const hungSearch = s1.synctex.forwardSearch('main.tex', 1);
  // Trigger eviction of k1 by filling k2 and k3 (cap = 2)
  await evictAdapter.compile('2', { incrementalKey: 'k2', previewOnly: true });
  await evictAdapter.compile('3', { incrementalKey: 'k3', previewOnly: true });
  const searchResult = await Promise.race([
    hungSearch,
    new Promise((_, rej) => setTimeout(() => rej(new Error('HUNG_PROMISE')), 300)),
  ]);
  assert.equal(searchResult, null, 'Evicted worker SyncTeX call must resolve cleanly to null instead of hanging');
  evictAdapter.close();
  adapter.close();
});

test('63.1b: engine-pool.mjs attaches TeXyoN warm-slot lease methods strictly on texyon without lazy instantiation', async () => {
  destroyAllPooledEngines();
  assert.equal(getExistingCompilerEngine('texyon'), null, 'Before any texyon compile, getExistingCompilerEngine must be null');

  const pdfLease = acquireCompilerEngine('pdflatex');
  assert.equal(pdfLease.rasterPages, undefined, 'pdflatex lease must NOT expose TeXyoN warm-slot methods');
  pdfLease.close();

  const tyLease = acquireCompilerEngine('texyon');
  assert.equal(typeof tyLease.rasterPages, 'function');
  assert.equal(typeof tyLease.continueTail, 'function');
  assert.equal(typeof tyLease.exportPdf, 'function');
  assert.equal(typeof tyLease.cancel, 'function');
  // Calling warm-slot methods before load() must NOT instantiate TeXyoN
  const coldRaster = await tyLease.rasterPages('k', [0], 1.5);
  assert.equal(coldRaster.evicted, true);
  assert.equal(getExistingCompilerEngine('texyon'), null);
  tyLease.close();
  destroyAllPooledEngines();
});

test('63.1c: Typesetter.document closes preview.rasters on superseded early return and exposes warm-slot wrappers', async () => {
  const ts = new Typesetter({ lazyEngine: true, usePool: false });
  const bm = makeFakeBitmap(500, 700);
  let alive = true;
  let capturedSlotKey = '';
  ts.compilerEngines.set('texyon', {
    isReady: () => true,
    load: async () => {},
    compile: async () => {
      alive = false; // supersede right before returning
      return {
        status: 0,
        mode: 'texyon-raster',
        pdf: null,
        preview: { slotKey: 'canon-key', compileToken: 3, pageCount: 1, rasters: [{ index: 0, bitmap: bm }] },
        log: '',
      };
    },
    rasterPages: async slotKey => { capturedSlotKey = slotKey; return { status: 0, rasters: [] }; },
    close: () => {},
  });

  const res = await ts.document({ plain: 'x', diagnostics: { source: 'x', lines: {} } }, {
    compiler: 'texyon',
    previewOnly: true,
    isCurrent: () => alive,
  });
  assert.equal(res.superseded, true);
  assert.equal(bm.closed, true, 'Typesetter must close preview.rasters when returning early on superseded compile');

  await ts.rasterTeXyoNPages('canon-key', [0], 2.0);
  assert.equal(capturedSlotKey, 'canon-key', 'slotKey must forward verbatim without double-wrapping');
  ts.destroy();
});

// ============================================================================
// 63.2 — layout.mjs labeled shipout/background hook & vault-store round-trip
// ============================================================================

test('63.2: layout.mjs emits labeled shipout/background hook for TeXyoN, preserves legacy \\pagecolor for other engines, and round-trips managed .tex', () => {
  const darkStyle = { fontFamily: 'lmodern', paperColor: '#1e1e2e', textColorMode: 'auto', textColor: '#e4e8f0' };
  const lightCustomInk = { fontFamily: 'lmodern', paperColor: '#ffffff', textColorMode: 'manual', textColor: '#223344' };

  // TeXyoN dark paper: labeled RemoveFromHook + AddToHook, NO \pagecolor, preserves \color[HTML]{ink}
  const tyDark = pdfAppearancePreamble(darkStyle, { compiler: 'texyon' });
  assert.match(tyDark, /\\RemoveFromHook\{shipout\/background\}\[axiomatex-paper-bg\]/);
  assert.match(tyDark, /\\AddToHook\{shipout\/background\}\[axiomatex-paper-bg\]\{\\put\(-2pt,\\dimexpr-\\paperheight-2pt\\relax\)\{\\color\[HTML\]\{1E1E2E\}\\rule\{\\dimexpr\\paperwidth\+4pt\\relax\}\{\\dimexpr\\paperheight\+4pt\\relax\}\}\}/);
  assert.doesNotMatch(tyDark, /\\pagecolor/);
  assert.match(tyDark, /\\AtBeginDocument\{\\color\[HTML\]\{[0-9A-F]{6}\}\\global\\let\\default@color\\current@color\}/);

  // TeXyoN light paper with custom ink: emits RemoveFromHook (clears prior dark hook), omits AddToHook, preserves custom ink!
  const tyLight = pdfAppearancePreamble(lightCustomInk, { compiler: 'texyon' });
  assert.match(tyLight, /\\RemoveFromHook\{shipout\/background\}\[axiomatex-paper-bg\]/);
  assert.doesNotMatch(tyLight, /\\AddToHook\{shipout\/background\}/);
  assert.match(tyLight, /\\color\[HTML\]\{223344\}/);

  // Legacy engines keep \pagecolor (PDFLaTeX keeps lmodern; XeLaTeX & LuaLaTeX match each other)
  const pdfDark = pdfAppearancePreamble(darkStyle, { compiler: 'pdflatex' });
  const xeDark = pdfAppearancePreamble(darkStyle, { compiler: 'xelatex' });
  const luaDark = pdfAppearancePreamble(darkStyle, { compiler: 'lualatex' });
  assert.match(pdfDark, /\\pagecolor\[HTML\]\{1E1E2E\}/);
  assert.match(xeDark, /\\pagecolor\[HTML\]\{1E1E2E\}/);
  assert.doesNotMatch(pdfDark, /shipout\/background/);
  assert.doesNotMatch(xeDark, /shipout\/background/);
  assert.equal(xeDark, luaDark);

  // Managed .tex round-trip in desktop/vault-store.cjs stays intact
  const { formatManagedNoteTex, unwrapManagedNoteTex } = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));
  const note = { id: 'n-ty', title: 'Dark TeXyoN', source: 'Theorem: $E=mc^2$.', compiler: 'texyon', pdfAppearance: darkStyle };
  const tex = formatManagedNoteTex(note, {});
  assert.match(tex, /shipout\/background/);
  const parsed = unwrapManagedNoteTex(tex);
  assert.equal(parsed.source.trim(), note.source);

  // Full note build for TeXyoN stays pure (no browser globals or extra imports)
  const built = makeNoteDocument('Hello $x^2$.', { title: 'Test', compiler: 'texyon', pdfAppearance: darkStyle });
  assert.match(built, /\\AddToHook\{shipout\/background\}\[axiomatex-paper-bg\]/);
});

// ============================================================================
// 63.3 — pdf-sync.mjs baseline vBp multi-box, backwardSearch & preservePages
// ============================================================================

test('63.3: pdf-sync.mjs handles TeXyoN baseline vBp boxes, backwardSearch top-left + subfile guard, content:null & preservePages', async () => {
  const appendedOverlays = [];
  const fakeDoc = {
    createElementNS: (_ns, tag) => {
      const attrs = {};
      const children = [];
      return {
        tagName: tag,
        classList: { add() {}, remove() {} },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return attrs[k]; },
        append(...nodes) { children.push(...nodes); },
        replaceChildren(...nodes) { children.length = 0; children.push(...nodes); },
        remove() {},
        children,
        attrs,
      };
    },
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) { return { tagName: tag, id: '', textContent: '', style: {}, dataset: {} }; },
    head: { append() {} },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getSelection() { return null; },
  };
  const fakeWrapper = {
    ownerDocument: fakeDoc,
    append(node) { appendedOverlays.push(node); },
    getBoundingClientRect() { return { left: 100, top: 200, width: 419.53, height: 595.28 }; },
    scrollIntoView() {},
  };
  const fakeContainer = {
    ownerDocument: fakeDoc,
    contains: el => el === fakeWrapper,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeTextLayer = { contains: () => false };

  let lastBackwardArgs = null;
  let nextBackwardHit = { path: 'main.tex', line: 12, column: 0 };
  const sync = createPDFSync({
    container: fakeContainer,
    getSource: () => 'Line 1\nLine 2\nLine 3',
    getNoteId: () => 'note-1',
    onUnavailable: () => {},
  });

  const vp = createPageViewport(419.53, 595.28, 1);
  const nav = {
    source: 'Line 1\nLine 2\nLine 3',
    diagnostics: { lines: [null, null, null, null, null, null, null, null, null, null, { kind: 'source', line: 1 }, { kind: 'source', line: 2 }, { kind: 'source', line: 3 }] },
    synctex: {
      async forwardSearch() {
        return {
          rect: { pageIndex: 0, hBp: 72, vBp: 100, widthBp: 80, heightBp: 12, depthBp: 4 },
          boxes: [{ pageIndex: 0, hBp: 72, vBp: 100, widthBp: 80, heightBp: 12, depthBp: 4 }],
        };
      },
      async backwardSearch(pageIndex, hBp, vBp) {
        lastBackwardArgs = { pageIndex, hBp, vBp };
        return nextBackwardHit;
      },
    },
  };

  sync.setNavigation(nav, '', 'note-1');
  // Must accept content: null cleanly!
  sync.registerPage({ pageNumber: 1, wrapper: fakeWrapper, textLayer: fakeTextLayer, viewport: vp, content: null });

  // preservePages: true must keep page 1 registered across incremental updates!
  sync.setNavigation({ ...nav }, '', 'note-1', { preservePages: true });

  // forwardSearch baseline geometry: topBp = 100 - 12 = 88, bottomBp = 100 + 4 = 104
  const ok = await sync.highlightSourceRange({ start: 7, end: 13, source: nav.source });
  assert.equal(ok?.count, 1, 'forwardSearch must highlight using preserved page 1');
  assert.ok(appendedOverlays.length >= 1);
  const polyEl = appendedOverlays.at(-1).children[0];
  const pts = String(polyEl.attrs.points || '').split(' ').map(pair => pair.split(',').map(Number));
  assert.equal(pts.length, 4);
  assert.ok(Math.abs(pts[0][0] - 72) < 0.5 && Math.abs(pts[0][1] - 88) < 0.5, `Expected top-left (72,88), got ${polyEl.attrs.points}`);
  assert.ok(Math.abs(pts[2][0] - 152) < 0.5 && Math.abs(pts[2][1] - 104) < 0.5, `Expected bottom-right (152,104), got ${polyEl.attrs.points}`);

  // backwardSearch top-left coordinate conversion: clientX=172 => hBp=72, clientY=300 => vBp=100
  const hit = await sync.resolveDoubleClickAsync(
    { clientX: 172, clientY: 300, target: fakeTextLayer, preventDefault() {} },
    { textLayer: fakeTextLayer, pageNumber: 1 },
  );
  assert.ok(lastBackwardArgs);
  assert.equal(lastBackwardArgs.pageIndex, 0);
  assert.ok(Math.abs(lastBackwardArgs.hBp - 72) < 0.5);
  assert.ok(Math.abs(lastBackwardArgs.vBp - 100) < 0.5);
  assert.equal(hit.start, 14, 'Compiled line 12 maps to source line 3 (offset 14)');

  // Subfile hit guard: non-main.tex path must NOT mis-map onto main.tex lines!
  nextBackwardHit = { path: 'sections/ch2.tex', line: 12, column: 0 };
  const subHit = await sync.resolveDoubleClickAsync(
    { clientX: 172, clientY: 300, target: fakeTextLayer, preventDefault() {} },
    { textLayer: fakeTextLayer, pageNumber: 1 },
  );
  assert.equal(subHit, null, 'Subfile SyncTeX hit must not be mis-mapped onto main.tex');
  sync.destroy();
});

// ============================================================================
// 63.4 — texyon-live-preview.mjs DOM reuse, shrink, rescale & Tier 2 ordering
// ============================================================================

test('63.4: texyon-live-preview.mjs reuses .pdf-page DOM, never closes shared bitmaps, handles shrink/rescale & Tier 2 ordering', async () => {
  function makeElement(tag) {
    const attrs = {};
    const props = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      style: {
        width: '',
        height: '',
        background: '',
        setProperty(k, v) { props[k] = String(v); },
        getPropertyValue(k) { return props[k] || ''; },
        removeProperty(k) { delete props[k]; },
      },
      children,
      ownerDocument: null,
      parentNode: null,
      width: 0,
      height: 0,
      _draws: [],
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      removeAttribute(k) { delete attrs[k]; },
      append(...nodes) {
        for (const n of nodes) {
          n.parentNode = el;
          children.push(n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of children) c.parentNode = null;
        children.length = 0;
        el.append(...nodes);
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      },
      getBoundingClientRect() { return { top: 0, bottom: 600, left: 0, right: 420, width: 420, height: 600 }; },
      scrollIntoView() {},
      addEventListener() {},
      removeEventListener() {},
      getContext() {
        return {
          clearRect() {},
          drawImage(bm, x, y) { el._draws.push({ bm, x, y }); },
        };
      },
    };
    return el;
  }

  const fakeWin = {
    devicePixelRatio: 2,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    cancelAnimationFrame: id => clearTimeout(id),
  };
  const fakeDoc = {
    defaultView: fakeWin,
    fonts: { status: 'loaded', ready: Promise.resolve() },
    createElement(tag) {
      const el = makeElement(tag);
      el.ownerDocument = fakeDoc;
      return el;
    },
  };
  const container = fakeDoc.createElement('div');
  const scrollRoot = fakeDoc.createElement('div');

  const events = [];
  const rasterRequests = [];
  let layerUpdates = 0;

  class FakeTextLayer {
    constructor({ container: c }) {
      this.container = c;
      this.textDivs = [fakeDoc.createElement('span')];
    }
    async render() {
      events.push('textLayer.render');
    }
    update() {
      layerUpdates++;
    }
    cancel() {}
  }

  const typesetter = {
    pdfjs: { TextLayer: FakeTextLayer },
    async rasterTeXyoNPages(slotKey, pages, scale) {
      rasterRequests.push({ slotKey, pages: [...pages], scale });
      return { status: 0, rasters: pages.map(index => ({ index, bitmap: makeFakeBitmap(840, 1190) })), scale };
    },
    async continueTeXyoNTail() { return { status: 0, done: true, rasters: [] }; },
    async openPDF() {
      return {
        numPages: 2,
        async getPage(num) {
          return {
            getViewport: ({ scale }) => createPageViewport(419.53, 595.28, scale),
            async getTextContent() { events.push(`getTextContent:${num}`); return { items: [], styles: {} }; },
            async getOperatorList() { events.push(`getOperatorList:${num}`); return {}; },
            commonObjs: { get() { return null; } },
            cleanup() {},
          };
        },
        async destroy() {},
      };
    },
  };

  const released = [];
  const viewportChanges = [];
  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onDocument: (_ctx, opts) => events.push(`onDocument:preserve=${opts?.preservePages}`),
    onHydratedDocument: async () => { events.push('onHydratedDocument'); },
    onPage: p => events.push(`onPage:${p.pageNumber}`),
    onPageHydrated: p => events.push(`onPageHydrated:${p.pageNumber}:divs=${p.textDivs.length}`),
    onPageViewportChange: num => viewportChanges.push(num),
    onPageRelease: num => released.push(num),
  });

  const width = 420;
  const targetScale = computeRasterScale(width, 419.53, 595.28, 2);
  const bm0 = makeFakeBitmap(840, 1190);
  const bm1 = makeFakeBitmap(840, 1190);

  // 1. Initial 5-page mount draws matching bitmaps synchronously without closing them
  preview.applyPreview({
    slotKey: 'k1',
    compileToken: 1,
    pageCount: 5,
    pageSizes: Array.from({ length: 5 }, () => [419.53, 595.28]),
    changed: [0, 1, 2, 3, 4],
    removed: [],
    rasters: [{ index: 0, bitmap: bm0 }, { index: 1, bitmap: bm1 }],
    scale: targetScale,
    tailPending: false,
  }, width, { noteId: 'n1' });

  assert.equal(container.children.length, 5);
  const page1Wrapper = container.children[0];
  const page1Canvas = page1Wrapper.children[0];
  assert.equal(page1Canvas._draws.length, 1, 'Page 1 must draw synchronously on applyPreview');
  assert.equal(page1Canvas.style.background, 'transparent');
  assert.equal(page1Canvas.style.width, page1Wrapper.style.width);
  assert.equal(bm0.closed, false, 'applyPreview must NOT close caller-owned shared ImageBitmaps');
  assert.equal(bm1.closed, false);

  // 2. Incremental shrink 5 -> 2 reuses exact same DOM wrapper for page 1 and calls onPageRelease(5, 4, 3)
  const bm0Next = makeFakeBitmap(840, 1190);
  preview.applyPreview({
    slotKey: 'k1',
    compileToken: 2,
    pageCount: 2,
    pageSizes: [[419.53, 595.28], [419.53, 595.28]],
    changed: [0],
    removed: [2, 3, 4],
    rasters: [{ index: 0, bitmap: bm0Next }],
    scale: targetScale,
    tailPending: false,
  }, width, { noteId: 'n1' });

  assert.equal(container.children.length, 2);
  assert.equal(container.children[0], page1Wrapper, 'Incremental update MUST reuse persistent .pdf-page DOM wrapper');
  assert.deepEqual(released, [5, 4, 3]);
  assert.ok(events.includes('onDocument:preserve=true'));

  // 3. Tier 2 hydration runs onHydratedDocument BEFORE getOperatorList + onPageHydrated with layer.textDivs
  events.length = 0;
  const hydrated = await preview.hydratePDFBytes(new Uint8Array([37, 80, 68, 70]), { noteId: 'n1' });
  assert.equal(hydrated, true);
  const docIdx = events.indexOf('onHydratedDocument');
  const opIdx = events.indexOf('getOperatorList:1');
  const pgIdx = events.indexOf('onPageHydrated:1:divs=1');
  assert.ok(docIdx >= 0 && opIdx > docIdx && pgIdx > opIdx, `Expected strict Tier 2 ordering, got: ${events.join(', ')}`);

  // 4. rescale() updates hydrated TextLayer + onPageViewportChange + requests sharper rasters
  rasterRequests.length = 0;
  preview.rescale(630);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(layerUpdates >= 1, 'rescale() must update hydrated TextLayer viewports');
  assert.ok(viewportChanges.includes(1), 'rescale() must notify onPageViewportChange');
  assert.ok(rasterRequests.length >= 1, 'rescale() must request sharpened rasters for visible pages');

  preview.destroy();
});

// ============================================================================
// 63.5 — UI, workspace.mjs, app.mjs, CSS & documentation contracts
// ============================================================================

test('63.5: app.mjs, workspace.mjs, index.html, packages.css & docs preserve all v60/v62/Option 1A/2A contracts', () => {
  const html = read('app/src/main/assets/index.html');
  assert.match(html, /data-id="compiler-texyon-bar"/);
  assert.match(html, /data-id="texyon-open-split-pdf"/);
  // Option 2A button MUST sit outside <label class="compiler-choice">
  const choicesMatch = html.match(/<div class="compiler-choices"[\s\S]*?<\/div>\s*<div class="compiler-texyon-bar"/);
  assert.ok(choicesMatch, 'Option 2A bar must be a clean sibling after .compiler-choices (never nested inside <label>)');

  const pkgCss = read('app/src/main/assets/packages.css');
  assert.match(pkgCss, /\.compiler-texyon-bar/);
  assert.doesNotMatch(pkgCss, /transition\s*:\s*all\b/i);
  assert.doesNotMatch(pkgCss, /var\(--(?:danger|error)\)/);
  assert.doesNotMatch(pkgCss, /filter\s*:\s*brightness/i);

  const wsJs = read('app/src/main/assets/workspace.mjs');
  assert.match(wsJs, /host\.addEventListener\(\s*['"]axiom-open-live-pdf-pane['"]/);
  assert.match(wsJs, /addPane\(\s*['"]note['"]\s*,\s*noteId\s*,\s*\{\s*mode\s*:\s*['"]pdf['"]\s*\}\s*,\s*origin\.state\.id\s*\)/);

  const appJs = read('app/src/main/assets/app.mjs');
  assert.match(appJs, /createTexyonLivePreview/);
  assert.match(appJs, /globalTexyonCompileSeq/);
  assert.match(appJs, /wiredPDFTextLayers/);
  assert.match(appJs, /materializeTeXyoNPDF/);
  assert.match(appJs, /scheduleTexyonIdleExport/);
  assert.match(appJs, /loadCachedProjectResources/);
  // Verify v60 5B-3d & 5B-2 & v62.7 critical invariants remain intact
  assert.match(appJs, /const\s+sharedCurrent\s*=\s*\(\s*\)\s*=>\s*\[\s*\.\.\.sharedEntry\.listeners\s*\]\.some\(\s*l\s*=>\s*l\.isCurrent\(\s*\)\s*\)\s*;/);
  assert.match(appJs, /window\.Native\.packageStatus\(\s*inferredCandidates\s*\)/);
  assert.match(appJs, /destroy:\(\{save=true\}=\{\}\)=>\{if\(save\)flush\(\);destroyed=true;closeModals\(\);/);

  // Zero competitor names in updated docs
  for (const docPath of ['README.md', 'docs/ENHANCEMENTS-GUIDE.md', 'third-party/TEX-ENGINE.md']) {
    const doc = read(docPath);
    assert.doesNotMatch(doc, /\b(?:Overleaf|Prism|Obsidian)\b/i, `${docPath} must not contain competitor names`);
  }
});
