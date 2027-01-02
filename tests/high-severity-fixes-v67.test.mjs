import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TexyonEngineAdapter } from '../app/src/main/assets/tex/texyon-engine.mjs';
import { BusyTexEngineAdapter } from '../app/src/main/assets/tex/busytex-engine.mjs';
import { createTexyonLivePreview, computeRasterScale } from '../app/src/main/assets/texyon-live-preview.mjs';
import { deleteNoteTransaction, undoNoteDeletion } from '../app/src/main/assets/workspace-model.mjs';
import { normalizeDrawingProject } from '../app/src/main/assets/drawing-model.mjs';
import { createDrawingPanel } from '../app/src/main/assets/drawing-panel.mjs';
import { createImageWorkflow } from '../app/src/main/assets/image-workflow.mjs';
import { stripCssComments } from './test-helpers.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

globalThis.DOMMatrix ??= class DOMMatrix {};

function makeFakeBitmap(tag = 'bm', w = 600, h = 800) {
  return {
    tag,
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

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeMockCanvas(width = 400, height = 300) {
  const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const canvas = {
    width,
    height,
    style: {},
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    focus() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height }; },
    setPointerCapture() {},
    releasePointerCapture() {},
    toDataURL() { return 'data:image/png;base64,' + pngB64; },
    toBlob(cb, mime = 'image/png') {
      cb(new Blob([Buffer.from(pngB64, 'base64')], { type: mime }));
    },
    getContext() { return ctx; },
  };
  const ctx = {
    canvas,
    save() {}, restore() {}, setTransform() {}, scale() {}, translate() {}, rotate() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    arc() {}, ellipse() {}, rect() {}, clip() {}, fill() {}, stroke() {},
    clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {}, drawImage() {},
    setLineDash() {},
    measureText(s) {
      const w = String(s || '').length * 8;
      return { width: w, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 16 };
    },
    getImageData(_x, _y, w, h) {
      const data = new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      return { width: w, height: h, data };
    },
    putImageData() {},
  };
  return { canvas, ctx };
}

function makeMiniDom(extraWin = {}) {
  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      parentNode: null,
      style: {
        setProperty() {},
        getPropertyValue() { return ''; },
        removeProperty() {},
      },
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
      isConnected: true,
      classList: {
        add(...xs) { xs.forEach(x => classes.add(x)); },
        remove(...xs) { xs.forEach(x => classes.delete(x)); },
        toggle(x, f) { const on = f === undefined ? !classes.has(x) : Boolean(f); if (on) classes.add(x); else classes.delete(x); return on; },
        contains(x) { return classes.has(x); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'class') { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); }
      },
      removeAttribute(k) { attrMap.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') continue;
          if (n.isFragment) { for (const c of [...n.children]) el.append(c); continue; }
          n.parentNode = el;
          el.children.push(n);
          if (el.tagName === 'SELECT' && n.tagName === 'OPTION') {
            el.options.push(n);
            if (!el.value) el.value = n.value;
          }
        }
      },
      replaceChildren(...nodes) {
        el.children = [];
        if (el.tagName === 'SELECT') el.options = [];
        el.append(...nodes);
      },
      remove() {
        if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el);
        el.parentNode = null;
      },
      showModal() { el.open = true; },
      close() { el.open = false; },
      focus() {},
      click() { el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }); },
      matches(selector) {
        return selector.split(',').map(s => s.trim()).some(part => {
          if (part.startsWith('.')) return classes.has(part.slice(1));
          const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
          if (m) return m[2] === undefined ? attrMap.has(m[1]) : attrMap.get(m[1]) === m[2];
          return el.tagName === part.toUpperCase();
        });
      },
      closest(selector) { let cur = el; while (cur) { if (cur.matches?.(selector)) return cur; cur = cur.parentNode; } return null; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = n => { for (const c of n.children || []) { if (c.matches?.(sel)) out.push(c); walk(c); } };
        walk(el);
        return out;
      },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener(type, fn) { if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(x => x !== fn)); },
      dispatchEvent(ev) { ev.target = ev.target || el; for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev); },
    };
    Object.defineProperty(el, 'innerHTML', {
      set(html) {
        el.children = [];
        const regex = /<(button|input|textarea|select|option|p|div|section|aside|span|label|h2|h3|small|strong|details|summary|canvas|output|img)\b([^>]*)>/gi;
        let m;
        while ((m = regex.exec(html))) {
          const childAttrs = {};
          const attrRe = /([a-z0-9_-]+)(?:="([^"]*)")?/gi;
          let am;
          while ((am = attrRe.exec(m[2]))) {
            if (am[1] === 'checked') childAttrs.checked = true;
            else if (am[1] === 'hidden') childAttrs.hidden = true;
            else if (am[1] === 'disabled') childAttrs.disabled = true;
            else if (am[1] === 'selected') childAttrs.selected = true;
            else if (am[2] !== undefined) childAttrs[am[1]] = am[2];
          }
          const child = makeEl(m[1], childAttrs);
          if (childAttrs.checked) child.checked = true;
          if (childAttrs.hidden) child.hidden = true;
          if (childAttrs.disabled) child.disabled = true;
          if (m[1].toLowerCase() === 'canvas') {
            const mock = makeMockCanvas(960, 640);
            child.width = 960;
            child.height = 640;
            child.getContext = mock.canvas.getContext;
            child.toDataURL = mock.canvas.toDataURL;
            child.toBlob = mock.canvas.toBlob;
            child.getBoundingClientRect = () => ({ left: 0, top: 0, width: child.width || 960, height: child.height || 640 });
            child.setPointerCapture = () => {};
            child.releasePointerCapture = () => {};
          }
          if (childAttrs.value !== undefined) child.value = childAttrs.value;
          for (const [k, v] of Object.entries(childAttrs)) {
            if (typeof v === 'string' && k.startsWith('data-')) {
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
    requestAnimationFrame: cb => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    btoa: globalThis.btoa,
    ...extraWin,
  };
  const doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    createDocumentFragment() { return { isFragment: true, children: [], append(...xs) { this.children.push(...xs); } }; },
    createTextNode(t) { return { nodeType: 3, textContent: String(t) }; },
    createElement(tag) {
      const n = makeEl(tag);
      n.ownerDocument = doc;
      if (tag === 'canvas') {
        const mock = makeMockCanvas(290, 220);
        n.getContext = mock.canvas.getContext;
        n.toDataURL = mock.canvas.toDataURL;
        n.toBlob = mock.canvas.toBlob;
      }
      return n;
    },
  };
  doc.body = makeEl('body');
  doc.body.ownerDocument = doc;
  return { doc, win, makeEl: (tag, attrs) => { const n = makeEl(tag, attrs); n.ownerDocument = doc; return n; } };
}

// ============================================================================
// 67.1 (Bug 1) — TeXyoN wedged worker termination with zero provenance drift
// ============================================================================

test('67.1 (Bug 1): TexyonEngineAdapter forcibly terminates wedged/timed-out/mid-init workers while keeping vendored texyon/index.js unmodified', async () => {
  const prevWorker = globalThis.Worker;
  const prevLocation = globalThis.location;
  const createdWorkers = [];
  let workerMode = 'wedged-compile';

  class FakeTexyonWorker {
    constructor(url, opts) {
      this.url = url;
      this.opts = opts;
      this.terminated = false;
      this.messages = [];
      this.onmessage = null;
      this.onerror = null;
      createdWorkers.push(this);
    }
    postMessage(msg) {
      this.messages.push(msg);
      if (this.terminated) return;
      if (msg.kind === 'init') {
        if (workerMode === 'wedged-init') return; // never replies
        queueMicrotask(() => {
          if (!this.terminated) this.onmessage?.({ data: { id: msg.id, kind: 'ok' } });
        });
        return;
      }
      if (msg.kind === 'compile') {
        if (workerMode === 'wedged-compile') return; // infinite loop: never replies
        queueMicrotask(() => {
          if (!this.terminated) {
            this.onmessage?.({
              data: {
                id: msg.id,
                kind: 'compiled',
                result: { outcome: 'ok', published: true, pageCount: 1, pageSizes: [[400, 600]], changed: [0], removed: [], rasters: [], stats: {}, diagnostics: [], log: '' },
              },
            });
          }
        });
        return;
      }
      if (msg.kind === 'shutdown') {
        if (workerMode === 'wedged-compile') return; // wedged worker cannot answer shutdown!
        queueMicrotask(() => {
          if (!this.terminated) this.onmessage?.({ data: { id: msg.id, kind: 'ok' } });
        });
      }
    }
    terminate() {
      this.terminated = true;
    }
  }

  try {
    globalThis.location = { href: 'http://localhost/index.html', origin: 'http://localhost' };
    globalThis.Worker = FakeTexyonWorker;

    // A. Compile timeout on a wedged WASM worker terminates the Worker IMMEDIATELY
    workerMode = 'wedged-compile';
    const timeoutAdapter = new TexyonEngineAdapter({
      baseUrl: 'http://localhost/tex/texyon/',
      timeoutMs: 40,
      closeGraceMs: 500,
    });
    const resA = await timeoutAdapter.compile('\\def\\x{\\x}\\x', { incrementalKey: 'loop-1', previewOnly: true });
    assert.equal(resA.status, 124, 'Timed-out wedged compile must report status 124');
    assert.equal(createdWorkers.length, 1);
    assert.equal(createdWorkers[0].terminated, true, 'Wedged Worker must be terminated immediately on timeout eviction');
    assert.equal(globalThis.Worker, FakeTexyonWorker, 'globalThis.Worker must be restored cleanly after synchronous capture');
    timeoutAdapter.close();

    // B. adapter.close() on a wedged worker kills the Worker within closeGraceMs instead of leaking forever
    const closeAdapter = new TexyonEngineAdapter({
      baseUrl: 'http://localhost/tex/texyon/',
      timeoutMs: 10000,
      closeGraceMs: 35,
    });
    const pendingCompile = closeAdapter.compile('\\def\\x{\\x}\\x', { incrementalKey: 'loop-2', previewOnly: true });
    await new Promise(r => setTimeout(r, 15));
    const wB = createdWorkers.at(-1);
    assert.equal(wB.terminated, false);
    closeAdapter.close();
    const resB = await pendingCompile;
    assert.equal(resB.status, -255);
    await new Promise(r => setTimeout(r, 70));
    assert.equal(wB.terminated, true, 'Wedged Worker must be forcibly terminated after closeGraceMs when shutdown hangs');

    // C. initTimeoutMs expiration terminates the wedged init Worker immediately
    workerMode = 'wedged-init';
    const initTimeoutAdapter = new TexyonEngineAdapter({
      baseUrl: 'http://localhost/tex/texyon/',
      initTimeoutMs: 40,
    });
    const resC = await initTimeoutAdapter.compile('x', { incrementalKey: 'init-1', previewOnly: true });
    assert.equal(resC.status, 124);
    assert.equal(createdWorkers.at(-1).terminated, true, 'Timed-out init Worker must be terminated immediately');
    initTimeoutAdapter.close();

    // D. adapter.close() during in-flight init terminates the init Worker and settles immediately (never waits 10s)
    const initCloseAdapter = new TexyonEngineAdapter({
      baseUrl: 'http://localhost/tex/texyon/',
      initTimeoutMs: 10000,
    });
    const initCompile = initCloseAdapter.compile('x', { incrementalKey: 'init-2', previewOnly: true });
    await new Promise(r => setTimeout(r, 15));
    const wD = createdWorkers.at(-1);
    const t0 = Date.now();
    initCloseAdapter.close();
    const resD = await initCompile;
    assert.equal(resD.status, -254);
    assert.ok(Date.now() - t0 < 500, 'close() during pending init must settle immediately rather than waiting initTimeoutMs');
    assert.equal(wD.terminated, true, 'close() during pending init must terminate the init Worker');

    // E. Idle worker clean close() resolves gracefully and clears grace timer
    workerMode = 'healthy';
    const healthyAdapter = new TexyonEngineAdapter({
      baseUrl: 'http://localhost/tex/texyon/',
      closeGraceMs: 5000,
    });
    const resE = await healthyAdapter.compile('ok', { incrementalKey: 'ok-1', previewOnly: true });
    assert.equal(resE.status, 0);
    const wE = createdWorkers.at(-1);
    const slotE = healthyAdapter.workers.get('ok-1');
    healthyAdapter.close();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(wE.terminated, true);
    assert.equal(slotE.closeTimer, null, 'Grace timer must be cleared immediately after clean shutdown');

    // F. Vendored tex/texyon/index.js remains 100% byte-identical to provenance manifest
    const prov = JSON.parse(read('third-party/texyon-provenance.json'));
    const indexRel = 'app/src/main/assets/tex/texyon/index.js';
    const indexBytes = fs.readFileSync(path.join(ROOT, indexRel));
    assert.equal(indexBytes.length, prov.runtimeFiles[indexRel].bytes);
    assert.equal(crypto.createHash('sha256').update(indexBytes).digest('hex'), prov.runtimeFiles[indexRel].sha256);
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
    if (prevLocation === undefined) delete globalThis.location;
    else globalThis.location = prevLocation;
  }
});

// ============================================================================
// 67.2 (Bug 2) — TeXyoN live preview cross-note & stale-frame isolation
// ============================================================================

test('67.2 (Bug 2): texyon-live-preview drops & closes stale cross-note rasters/tails, never fires stale onEvicted, clears stale pixels, and never stalls Note B', async () => {
  function makePreviewEl(tag) {
    const attrs = {};
    const props = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      style: {
        width: '', height: '', background: '',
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
      _clears: 0,
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      removeAttribute(k) { delete attrs[k]; },
      append(...nodes) { for (const n of nodes) { n.parentNode = el; children.push(n); } },
      replaceChildren(...nodes) { for (const c of children) c.parentNode = null; children.length = 0; el.append(...nodes); },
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
          clearRect() { el._clears++; },
          drawImage(bm, x, y) { el._draws.push({ tag: bm.tag, bm, x, y }); },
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
    createElement(tag) { const el = makePreviewEl(tag); el.ownerDocument = fakeDoc; return el; },
  };
  const container = fakeDoc.createElement('div');
  const scrollRoot = fakeDoc.createElement('div');

  const rasterCalls = [];
  const tailCalls = [];
  const evictedSlots = [];

  const typesetter = {
    async rasterTeXyoNPages(slotKey, pages, scale) {
      const d = deferred();
      rasterCalls.push({ slotKey, pages: [...pages], scale, deferred: d });
      return d.promise;
    },
    async continueTeXyoNTail(slotKey) {
      const d = deferred();
      tailCalls.push({ slotKey, deferred: d });
      return d.promise;
    },
  };

  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onEvicted: slotKey => evictedSlots.push(slotKey),
  });

  const width = 420;
  const targetScale = computeRasterScale(width, 419.53, 595.28, 2);

  // 1. Mount Note A (2 pages: page 0 painted, page 1 triggers pumpRasters; tailPending triggers scheduleContinueTail)
  const bmA0 = makeFakeBitmap('A-p0', 840, 1190);
  preview.applyPreview({
    slotKey: 'slot-A',
    compileToken: 1,
    pageCount: 2,
    pageSizes: [[419.53, 595.28], [419.53, 595.28]],
    changed: [0, 1],
    removed: [],
    rasters: [{ index: 0, bitmap: bmA0, scale: targetScale }],
    scale: targetScale,
    tailPending: true,
  }, width, { noteId: 'note-A' });

  // Wait for scheduleContinueTail's 80ms timer to launch Note A's continueTail
  await new Promise(r => setTimeout(r, 110));
  assert.equal(rasterCalls.length, 1);
  assert.equal(rasterCalls[0].slotKey, 'slot-A');
  assert.equal(tailCalls.length, 1);
  assert.equal(tailCalls[0].slotKey, 'slot-A');

  const page0Canvas = container.children[0].children[0];
  const page1Canvas = container.children[1].children[0];
  const clearsBeforeSwitch = page0Canvas._clears;

  // 2. Switch to Note B BEFORE Note A's raster & tail resolve!
  const bmB0 = makeFakeBitmap('B-p0', 840, 1190);
  preview.applyPreview({
    slotKey: 'slot-B',
    compileToken: 1,
    pageCount: 2,
    pageSizes: [[419.53, 595.28], [419.53, 595.28]],
    changed: [0, 1],
    removed: [],
    rasters: [{ index: 0, bitmap: bmB0, scale: targetScale }],
    scale: targetScale,
    tailPending: false,
  }, width, { noteId: 'note-B' });

  // Note A's stale canvas pixels were cleared on slot switch, AND Note B started rastering immediately without stalling behind Note A!
  assert.ok(page0Canvas._clears > clearsBeforeSwitch, 'Switching slots must clear stale canvas pixels');
  assert.equal(rasterCalls.length, 2, 'Note B pumpRasters must start immediately without waiting on stale Note A pump');
  assert.equal(rasterCalls[1].slotKey, 'slot-B');

  // 3. Resolve Note A's stale raster (with a bitmap) AND stale tail (with 5 pages + bitmap)
  const staleBmA1 = makeFakeBitmap('A-p1-stale', 840, 1190);
  const staleTailBmA = makeFakeBitmap('A-tail-stale', 840, 1190);
  rasterCalls[0].deferred.resolve({ status: 0, rasters: [{ index: 1, bitmap: staleBmA1, scale: targetScale }] });
  tailCalls[0].deferred.resolve({
    status: 0,
    result: {
      pageCount: 5,
      pageSizes: Array.from({ length: 5 }, () => [419.53, 595.28]),
      changed: [1, 2, 3, 4],
      rasters: [{ index: 1, bitmap: staleTailBmA, scale: targetScale }],
      tailPending: false,
    },
  });
  await new Promise(r => setTimeout(r, 20));

  assert.equal(staleBmA1.closed, true, 'Stale Note A raster bitmap must be closed');
  assert.equal(staleTailBmA.closed, true, 'Stale Note A tail bitmap must be closed');
  assert.equal(container.children.length, 2, 'Note A stale tail must NOT mutate Note B page count/DOM');
  assert.equal(page1Canvas._draws.some(d => d.tag.startsWith('A-')), false, 'Note A bitmaps must NEVER draw onto Note B canvas');

  // 4. Resolve Note B's raster cleanly
  const freshBmB1 = makeFakeBitmap('B-p1', 840, 1190);
  rasterCalls[1].deferred.resolve({ status: 0, rasters: [{ index: 1, bitmap: freshBmB1, scale: targetScale }] });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(page1Canvas._draws.at(-1)?.tag, 'B-p1', 'Note B page 1 must paint cleanly');
  assert.equal(freshBmB1.closed, true);

  // 5. Stale eviction from Note B after switching to Note C must NOT fire onEvicted('slot-B') on Note C
  const bmB2 = makeFakeBitmap('B-t2-p0', 840, 1190);
  preview.applyPreview({
    slotKey: 'slot-B',
    compileToken: 2,
    pageCount: 2,
    pageSizes: [[419.53, 595.28], [419.53, 595.28]],
    changed: [0, 1],
    removed: [],
    rasters: [{ index: 0, bitmap: bmB2, scale: targetScale }],
    scale: targetScale,
    tailPending: false,
  }, width, { noteId: 'note-B' });
  const staleTokenPump = rasterCalls.at(-1);

  // Same-slot compileToken 2 -> 3 before token-2 raster finishes
  const bmB3 = makeFakeBitmap('B-t3-p0', 840, 1190);
  preview.applyPreview({
    slotKey: 'slot-B',
    compileToken: 3,
    pageCount: 2,
    pageSizes: [[419.53, 595.28], [419.53, 595.28]],
    changed: [0, 1],
    removed: [],
    rasters: [{ index: 0, bitmap: bmB3, scale: targetScale }],
    scale: targetScale,
    tailPending: false,
  }, width, { noteId: 'note-B' });

  // Switch to Note C and resolve Note B's stale raster as evicted: true
  preview.applyPreview({
    slotKey: 'slot-C',
    compileToken: 1,
    pageCount: 1,
    pageSizes: [[419.53, 595.28]],
    changed: [0],
    removed: [1],
    rasters: [{ index: 0, bitmap: makeFakeBitmap('C-p0', 840, 1190), scale: targetScale }],
    scale: targetScale,
    tailPending: false,
  }, width, { noteId: 'note-C' });

  const staleTokenBm = makeFakeBitmap('B-t2-stale', 840, 1190);
  staleTokenPump.deferred.resolve({ status: -255, evicted: true, rasters: [{ index: 1, bitmap: staleTokenBm }] });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(staleTokenBm.closed, true);
  assert.deepEqual(evictedSlots, [], 'Stale slot eviction must NEVER fire onEvicted after switching notes');

  preview.destroy();
});

// ============================================================================
// 67.3 (Bug 3) — BusyTeX SharedBusyTexHost lifecycle races
// ============================================================================

test('67.3 (Bug 3): BusyTexEngineAdapter settles mid-load terminate() immediately, isolates restarted workers from stale timers/errors, and handles terminate() during _extractBridgedAddons()', async () => {
  const prevWorker = globalThis.Worker;
  const createdWorkers = [];
  let workerBehavior = 'hang-init';

  class FakeBusyTexWorker {
    constructor(url) {
      this.url = url;
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      this.posts = [];
      createdWorkers.push(this);
    }
    postMessage(msg) {
      this.posts.push(msg);
      if (this.terminated) throw new Error('Worker terminated');
      if (msg.cmd === 'init' && workerBehavior === 'ready') {
        queueMicrotask(() => {
          if (!this.terminated) this.onmessage?.({ data: { cmd: 'ready' } });
        });
      }
    }
    terminate() {
      this.terminated = true;
    }
  }

  try {
    globalThis.Worker = FakeBusyTexWorker;

    // A. terminate()/restart() during in-flight load() settles load() immediately and cancels its init timer
    workerBehavior = 'hang-init';
    const adapterA = new BusyTexEngineAdapter({
      driver: 'xelatex',
      isolated: true,
      dataPackageUrl: 'http://localhost/texlive-recommended.data',
      initTimeoutMs: 60,
    });
    const load1 = adapterA.load();
    await new Promise(r => setTimeout(r, 15));
    const w1 = createdWorkers[0];
    assert.ok(w1 && !w1.terminated);

    workerBehavior = 'ready';
    const restartPromise = adapterA.restart();
    await assert.rejects(() => load1, /Restarting BusyTeX worker/, 'terminate()/restart() must immediately reject an in-flight load()');
    await restartPromise;
    assert.equal(w1.terminated, true);
    assert.equal(createdWorkers.length, 2);
    const w2 = createdWorkers[1];
    assert.equal(adapterA.isReady(), true);

    // Wait past w1's 60ms initTimeoutMs AND invoke any stale error callback on w1 -> w2 must remain untouched!
    await new Promise(r => setTimeout(r, 90));
    w1.onerror?.({ message: 'stale crash from w1' });
    assert.equal(adapterA.isReady(), true, 'Stale init timer or late error from w1 must NEVER terminate restarted w2');
    assert.equal(w2.terminated, false);
    adapterA.close();

    // B. terminate() while compile() is awaiting _extractBridgedAddons() returns clean superseded result (zero TypeError / timer leak)
    const bundleGate = deferred();
    workerBehavior = 'ready';
    const adapterB = new BusyTexEngineAdapter({
      driver: 'lualatex',
      isolated: true,
      dataPackageUrl: 'http://localhost/texlive-recommended.data',
      bundleProvider: () => bundleGate.promise,
      timeoutMs: 5000,
    });
    await adapterB.load();
    // 'physics' is in SAFE_BUNDLED_BRIDGE_FILES and NOT in BUSYTEX_SKIP_BRIDGE, so _extractBridgedAddons awaits bundleProvider
    const compilePromise = adapterB.compile('\\documentclass{article}\\usepackage{physics}\\begin{document}x\\end{document}');
    await new Promise(r => setTimeout(r, 15));
    adapterB.host.terminate('Terminated during bridged addon extraction.');
    bundleGate.resolve({ bundle: new Uint8Array(0), index: {} });

    const resB = await compilePromise;
    assert.equal(resB.status, -254);
    assert.equal(resB.superseded, true, 'Terminating during _extractBridgedAddons must cleanly return superseded: true');
    assert.equal(adapterB.host.pending.size, 0, 'No dangling compile timer may remain in host.pending');
    adapterB.close();
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
});

// ============================================================================
// 67.4 (Bug 4) — Deleting last ordinary note alongside pdf / render / beamer notes
// ============================================================================

test('67.4 (Bug 4): deleteNoteTransaction keeps an ordinary note when pdf/render/beamer notes exist, preserves activeId & MAX_NOTES Undo, and app.mjs/workspace.mjs guard null activeNote', () => {
  // 1. 1 PDF + 1 ordinary note -> deleting ordinary note creates scratch 'Untitled note' and points activeId to scratch
  const vPdf = {
    activeId: 'n1',
    notes: [
      { id: 'pdf1', kind: 'pdf', title: 'Paper.pdf', source: '' },
      { id: 'n1', title: 'Only Note', source: 'Hello' },
    ],
  };
  const txPdf = deleteNoteTransaction(vPdf, 'n1', { emptyId: 'scratch-pdf' });
  assert.equal(txPdf.scratchId, 'scratch-pdf');
  assert.equal(vPdf.activeId, 'scratch-pdf', 'activeId must move to scratch note, never to kind:"pdf"');
  assert.ok(vPdf.notes.some(n => n.id === 'scratch-pdf' && n.title === 'Untitled note'));
  const undoPdf = undoNoteDeletion(vPdf, txPdf);
  assert.deepEqual(undoPdf, { restored: true, skipped: 0 });
  assert.deepEqual(vPdf.notes.map(n => n.id), ['pdf1', 'n1']);
  assert.equal(vPdf.activeId, 'n1');

  // 2. 1 Render + 1 ordinary note -> deleting ordinary note creates scratch
  const vRender = {
    activeId: 'n1',
    notes: [
      { id: 'r1', kind: 'render', title: 'main.tex', source: '\\documentclass{article}' },
      { id: 'n1', title: 'Only Note', source: 'Body' },
    ],
  };
  const txRender = deleteNoteTransaction(vRender, 'n1', { emptyId: 'scratch-render' });
  assert.equal(txRender.scratchId, 'scratch-render');
  assert.equal(vRender.activeId, 'scratch-render');

  // 3. 1 Beamer + 1 ordinary note -> deleting ordinary note creates scratch
  const vBeamer = {
    activeId: 'n1',
    notes: [
      { id: 'b1', kind: 'beamer', title: 'Deck', source: '' },
      { id: 'n1', title: 'Only Note', source: 'Body' },
    ],
  };
  const txBeamer = deleteNoteTransaction(vBeamer, 'n1', { emptyId: 'scratch-beamer' });
  assert.equal(txBeamer.scratchId, 'scratch-beamer');
  assert.equal(vBeamer.activeId, 'scratch-beamer');

  // 4. 1 PDF + 2 ordinary notes -> deleting 1 ordinary note does NOT create scratch and picks the other ordinary note (not PDF!)
  const vTwoOrd = {
    activeId: 'n1',
    notes: [
      { id: 'pdf1', kind: 'pdf', title: 'Paper.pdf', source: '' },
      { id: 'n1', title: 'Note 1', source: 'One' },
      { id: 'n2', title: 'Note 2', source: 'Two' },
    ],
  };
  const txTwo = deleteNoteTransaction(vTwoOrd, 'n1', { emptyId: 'unused' });
  assert.equal(txTwo.scratchId, null);
  assert.equal(vTwoOrd.activeId, 'n2', 'Deleting ordinary note must prefer remaining ordinary note over leading pdf note');

  // 5. Deleting a render note while an ordinary note exists does NOT create a spurious scratch note
  const vDelRender = {
    activeId: 'r1',
    notes: [
      { id: 'n1', title: 'Note 1', source: 'One' },
      { id: 'r1', kind: 'render', title: 'main.tex', source: '' },
    ],
  };
  const txDelRender = deleteNoteTransaction(vDelRender, 'r1', { emptyId: 'unused' });
  assert.equal(txDelRender.scratchId, null);
  assert.equal(vDelRender.notes.length, 1);

  // 6. Missing emptyId throws cleanly when deleting the last ordinary note alongside a pdf note
  assert.throws(
    () => deleteNoteTransaction({ activeId: 'n1', notes: [{ id: 'pdf1', kind: 'pdf', title: 'P', source: '' }, { id: 'n1', title: 'N', source: '' }] }, 'n1'),
    /empty note ID is required/i,
  );

  // 7. MAX_NOTES (10,000) full vault: delete last ordinary note + Undo succeeds without falsely claiming vault is full
  const fullNotes = Array.from({ length: 9999 }, (_, i) => ({ id: `r-${i}`, kind: 'render', title: `Doc ${i}`, source: '' }));
  fullNotes.push({ id: 'only-ord', title: 'Final Note', source: 'Keep me' });
  const vFull = { activeId: 'only-ord', notes: fullNotes };
  const txFull = deleteNoteTransaction(vFull, 'only-ord', { emptyId: 'scratch-full' });
  assert.equal(vFull.notes.length, 10000);
  assert.equal(txFull.scratchId, 'scratch-full');
  const undoFull = undoNoteDeletion(vFull, txFull);
  assert.deepEqual(undoFull, { restored: true, skipped: 0 });
  assert.equal(vFull.notes.length, 10000);
  assert.equal(vFull.notes.at(-1).id, 'only-ord');

  // 8. Defense-in-depth null-safe activeNote() guards in app.mjs & workspace.mjs
  const appJs = readAsset('app.mjs');
  assert.match(appJs, /function flushLiveInput\(\)\{if\(mode==='live'&&activeNote\(\)\)/);
  assert.match(appJs, /const cur=activeNote\(\);\s*if\(!cur\)return;\s*if\(mode==='live'&&!live\.composing\)/);
  assert.match(appJs, /getSource:\(\)=>activeNote\(\)\?\.source\?\?''/);
  const wsJs = readAsset('workspace.mjs');
  assert.match(wsJs, /onChange:id=>\{if\(id==null\)\{queueMicrotask\(\(\)=>\{if\(panes\.includes\(pane\)\)setType\(pane,'graph'\);\}\);return;\}/);
});

// ============================================================================
// 67.5 (Bug 5) — Figure Studio liveStyleBase stale snapshot & cross-drawing safety
// ============================================================================

test('67.5 (Bug 5): Figure Studio clears/finalizes liveStyleBase cleanly across edits, drawing switches, Escape, and flush without data loss or duplicate Undo', () => {
  const { makeEl } = makeMiniDom();
  const root = makeEl('div');
  const savedSnapshots = [];

  const drawingA = normalizeDrawingProject({
    name: 'Drawing A',
    width: 960,
    height: 640,
    items: [
      { id: 'a1', type: 'rectangle', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 40, y1: 40, x2: 140, y2: 120 },
      { id: 'a2', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 220, y1: 40, x2: 320, y2: 120 },
    ],
  });
  const drawingB = normalizeDrawingProject({
    name: 'Drawing B',
    width: 960,
    height: 640,
    items: [
      { id: 'b1', type: 'ellipse', layerId: 'layer-1', color: '#dc2626', thickness: 3, x1: 100, y1: 100, x2: 240, y2: 200 },
    ],
  });

  const panel = createDrawingPanel({
    root,
    project: drawingA,
    drawingId: 'draw-A',
    onChange: proj => savedSnapshots.push(proj),
  });

  try {
    const q = sel => root.querySelector(sel);
    const overlay = q('[data-dp="overlay"]');
    const thickness = q('[data-dp="thickness"]');
    const opacity = q('[data-dp="opacity"]');
    const selectClick = (x, y) => {
      q('[data-dp-slot="select"]').click();
      overlay.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {} });
      overlay.dispatchEvent({ type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {} });
    };

    // A. input-without-change on a1 followed by template insert & opacity edit must NEVER wipe inserted items!
    selectClick(90, 40); // clicks top edge of unfilled rectangle a1
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected', 'a1 perimeter click must select a1');
    thickness.value = '7';
    thickness.dispatchEvent({ type: 'input' }); // captures liveStyleBase, NO change event!
    assert.equal(panel.getProject().items.find(i => i.id === 'a1').thickness, 7);

    // Insert a template (commits new items while liveStyleBase was active)
    q('[data-dp-template="incline-fbd"]').click();
    const afterTplCount = panel.getProject().items.length;
    assert.ok(afterTplCount > 5);

    // Now adjust layer opacity -> must NOT restore stale pre-template liveStyleBase!
    opacity.value = '60';
    opacity.dispatchEvent({ type: 'input' });
    opacity.dispatchEvent({ type: 'change' });
    assert.equal(panel.getProject().items.length, afterTplCount, 'Stale liveStyleBase must never wipe intermediate edits');
    assert.ok(Math.abs(panel.getProject().layers[0].opacity - 0.6) < 0.01, 'Layer opacity commits cleanly');

    // B. input-without-change on Drawing A followed by setProject(Drawing B) must NEVER overwrite Drawing B with Drawing A!
    selectClick(90, 40);
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected');
    thickness.value = '9';
    thickness.dispatchEvent({ type: 'input' }); // liveStyleBase holds Drawing A, NO change!

    panel.setProject(drawingB, { drawingId: 'draw-B' });
    selectClick(170, 100); // clicks top edge of unfilled ellipse b1 in Drawing B
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected', 'b1 perimeter click must select b1');
    opacity.value = '50';
    opacity.dispatchEvent({ type: 'input' });
    opacity.dispatchEvent({ type: 'change' });
    const projB = panel.getProject();
    assert.equal(projB.items.length, 1, 'Drawing B item count must remain intact');
    assert.equal(projB.items[0].id, 'b1', 'Drawing A liveStyleBase must NEVER overwrite Drawing B');
    assert.ok(Math.abs(projB.layers[0].opacity - 0.5) < 0.01, 'Opacity slider applies layer-wide to active layer in Drawing B');

    // C. Escape reverts uncommitted liveStyleBase preview cleanly
    selectClick(170, 100);
    thickness.value = '11';
    thickness.dispatchEvent({ type: 'input' });
    assert.equal(panel.getProject().items[0].thickness, 11);
    q('.drawing-panel').dispatchEvent({ type: 'keydown', key: 'Escape', target: overlay, preventDefault() {}, stopPropagation() {} });
    assert.equal(panel.getProject().items[0].thickness, 3, 'Escape must revert uncommitted live style preview');

    // D. flush() commits pending live style preview once, and delayed change on blur creates zero duplicate Undo step
    selectClick(170, 100);
    thickness.value = '8';
    thickness.dispatchEvent({ type: 'input' });
    savedSnapshots.length = 0;
    panel.flush();
    assert.equal(panel.getProject().items[0].thickness, 8);
    assert.equal(savedSnapshots.length, 1, 'flush() must commit pending live style preview once');
    // Simulate delayed browser change event on blur after flush()
    thickness.dispatchEvent({ type: 'change' });
    assert.equal(savedSnapshots.length, 1, 'Delayed change with unchanged value must be a no-op (no duplicate Undo)');
    q('[data-dp="undo"]').click();
    assert.equal(panel.getProject().items[0].thickness, 3, 'Single Undo must return cleanly to pre-preview thickness 3');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 67.6 (Bug 6) — image-workflow.mjs post-close & cross-dialog drawingId safety
// ============================================================================

test('67.6 (Bug 6): image-workflow commit() captures drawingId before await so closing or reopening dialog never throws or cross-assigns drawingId', async () => {
  const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const pngDataUrl = 'data:image/png;base64,' + pngB64;

  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;

  const importQueue = [];
  const attachmentEvents = [];
  let insertCount = 0;

  const { doc, win, makeEl } = makeMiniDom({
    Native: {
      async importAttachment(payload) {
        const d = deferred();
        importQueue.push({ payload, deferred: d });
        return d.promise;
      },
    },
  });
  const root = makeEl('div');

  try {
    globalThis.createImageBitmap = async () => makeFakeBitmap('decoded', 1, 1);
    URL.createObjectURL = () => 'blob:mock-image';
    URL.revokeObjectURL = () => {};

    const ctx = { noteId: 'n1', vaultToken: 'v1', source: 'Hello', preamble: '', caret: { start: 5, end: 5 }, mode: 'live' };
    const workflow = createImageWorkflow({
      root,
      getContext: () => ({ ...ctx }),
      insertSource: async () => { insertCount++; return true; },
      onAttachmentsChanged: info => { attachmentEvents.push(info); },
      toast: () => {},
    });

    try {
      const dialog = root.querySelector('.image-workflow-dialog');
      const keepBtn = dialog.querySelector('[data-iw="keep"]');
      const closeBtn = dialog.querySelector('[data-iw="close"]');

      // A. Open Drawing A, click Keep, close dialog BEFORE importAttachment resolves
      const openedA = await workflow.openDataURL({ dataUrl: pngDataUrl, name: 'fig-a.png', drawingId: 'draw-A' });
      assert.equal(openedA, true);
      keepBtn.click();
      await new Promise(r => setTimeout(r, 10));
      assert.equal(importQueue.length, 1);

      closeBtn.click(); // sets state = null while importAttachment is still in flight!
      assert.equal(dialog.open, false);

      importQueue[0].deferred.resolve({ ok: true, path: 'attachments/fig-a.png', name: 'fig-a.png' });
      await new Promise(r => setTimeout(r, 20));

      assert.equal(attachmentEvents.length, 1, 'onAttachmentsChanged must still run after closing the dialog');
      assert.equal(attachmentEvents[0].path, 'attachments/fig-a.png');
      assert.equal(attachmentEvents[0].drawingId, 'draw-A', 'Captured drawingId must survive dialog close without TypeError');
      assert.equal(insertCount, 0, 'Closed dialog must NOT insert source into note');

      // B. Open plain image (no drawingId), click Keep, close dialog #1, IMMEDIATELY open dialog #2 with Drawing B
      const openedPlain = await workflow.openDataURL({ dataUrl: pngDataUrl, name: 'photo.png', drawingId: null });
      assert.equal(openedPlain, true);
      keepBtn.click();
      await new Promise(r => setTimeout(r, 10));
      assert.equal(importQueue.length, 2);

      closeBtn.click();
      const openedB = await workflow.openDataURL({ dataUrl: pngDataUrl, name: 'fig-b.png', drawingId: 'draw-B' });
      assert.equal(openedB, true);
      assert.equal(dialog.open, true);

      // Now resolve dialog #1's importAttachment while dialog #2 (draw-B) is open!
      importQueue[1].deferred.resolve({ ok: true, path: 'attachments/photo.png', name: 'photo.png' });
      await new Promise(r => setTimeout(r, 20));

      assert.equal(attachmentEvents.length, 2);
      assert.equal(attachmentEvents[1].path, 'attachments/photo.png');
      assert.equal(attachmentEvents[1].drawingId, undefined, 'Dialog #1 attachment must NEVER inherit Drawing B drawingId');
      assert.equal(dialog.open, true, 'Dialog #2 must remain open and undisturbed');
    } finally {
      workflow.dispose();
    }
  } finally {
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }
});

// ============================================================================
// 67.7 (Bug 7) — CSS Cascade Specificity Audit (Tier 1 vs dynamic CSS sheets)
// ============================================================================

test('67.7 (Bug 7): ui-craft.css Tier 1 specificity (0,1,3) beats all 14 dynamically appended (0,1,1) button rules while protecting dedicated (0,2,x) hovers, close buttons & special controls', () => {
  const craftCss = readAsset('ui-craft.css');
  const craftNoComments = stripCssComments(craftCss);

  // Guardrails: zero hex, zero transition: all
  assert.doesNotMatch(craftNoComments, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css must keep zero hardcoded hex colors');
  for (const file of fs.readdirSync(ASSETS).filter(f => f.endsWith('.css'))) {
    assert.doesNotMatch(stripCssComments(readAsset(file)), /transition\s*:[^;{}]*\ball\b/i, `${file} must never use transition: all`);
  }

  // Tier 1 hover & active elevated to html body :where(...) button:... = specificity (0,1,3)
  assert.match(craftCss, /html body :where\(\s*\.modal,\s*dialog,\s*\.local-pdf-viewer,[\s\S]*?\.pdf-highlights-controls\s*\)\s*button:hover:not\(:where\(/);
  assert.match(craftCss, /html body :where\(\s*\.modal,\s*dialog,\s*\.local-pdf-viewer,[\s\S]*?\.pdf-highlights-controls\s*\)\s*button:active:not\(:where\(/);

  // Tier 1 excludes [aria-current="true"] and all 7 borderless dialog close buttons, which are promoted to Tier 4 wash hover
  for (const closeSel of [
    '.as-close',
    '.dp-plotter-close',
    '.nh-heading > button',
    '.document-identity-dialog header button',
    '.embed-dialog-heading button',
    '.research-menu-heading button',
    '.language-heading button',
  ]) {
    const tier1HoverMatch = craftCss.match(/html body :where\([\s\S]*?\) button:hover:not\(:where\(([\s\S]*?)\)\)/);
    assert.ok(tier1HoverMatch && tier1HoverMatch[1].includes(closeSel), `Tier 1 :hover exclusion must include ${closeSel}`);
    const tier4HoverMatch = craftCss.match(/html:root body :is\(([\s\S]*?\[data-vault-close\][\s\S]*?)\):hover/);
    assert.ok(tier4HoverMatch && tier4HoverMatch[1].includes(closeSel), `Tier 4 close :hover must include ${closeSel}`);
  }
  assert.ok(craftCss.includes('[aria-current="true"]'), 'Tier 1 exclusion must protect [aria-current="true"]');

  // The 3 remaining (0,2,0)/(0,2,1) controls carry explicit hover & active feedback
  const graphJs = readAsset('graph.mjs');
  assert.match(graphJs, /\.axiom-graph \.ag-clear-focus:hover\s*\{[^}]*--craft-hover-accent/);
  assert.match(graphJs, /\.axiom-graph \.ag-clear-focus:active\s*\{[^}]*--craft-active-accent/);

  const assumptionCss = readAsset('assumption-workflow.css');
  assert.match(assumptionCss, /\.assumption-dialog \.as-stale button:hover:not\(:disabled\)\{[^}]*--craft-hover-accent/);
  assert.match(assumptionCss, /\.assumption-dialog \.as-stale button:active:not\(:disabled\)\{[^}]*--craft-active-accent/);

  const beamerCss = readAsset('beamer-workspace.css');
  assert.match(beamerCss, /\.beamer-slide-settings \.beamer-style-preset:hover:not\(\[aria-pressed=true\]\)\{[^}]*--craft-hover-accent/);
  assert.match(beamerCss, /\.beamer-slide-settings \.beamer-style-preset:active:not\(:disabled\)\{[^}]*--craft-active-accent/);
});
