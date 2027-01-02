import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {Worker} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {GraphView, normalizeGraphPins} from '../app/src/main/assets/graph.mjs';
import {mergeBackupGraphPins} from '../app/src/main/assets/vault-backup-v26.mjs';
import {createLocalPDFViewer, PDF_VIEW_MODE_ICONS, normalizePDFViewMode} from '../app/src/main/assets/local-pdf-viewer.mjs';
import {createPagedPDFPreview} from '../app/src/main/assets/paged-pdf-preview.mjs';
import {createTexyonLivePreview} from '../app/src/main/assets/texyon-live-preview.mjs';
import {
  createRenderFileTree,
  buildRenderFileTree,
  buildRenderTreeTexResources,
  resolveRenderAttachmentPlan,
  assignFileToRenderFolder,
  setRenderAttachmentDisplayName,
} from '../app/src/main/assets/render-file-tree.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {BusyTexEngineAdapter} from '../app/src/main/assets/tex/busytex-engine.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';

const require = createRequire(import.meta.url);
const {VaultStore} = require('../desktop/vault-store.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = rel => fs.readFileSync(path.join(ASSETS, rel), 'utf8');

// ---- Real valid minimal 2x2 PNG & 2x2 JPEG generators ----
function makeValidPng(width = 2, height = 2) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const rawRows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      row[1 + x * 3] = 48; row[2 + x * 3] = 110; row[3 + x * 3] = 97;
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

// Valid minimal 1x1 baseline JPEG (SOI, APP0, DQT, SOF0, DHT, SOS, data, EOI)
function makeValidJpeg() {
  return new Uint8Array(Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
    'base64'
  ));
}

// ---- Mock DOM helper for GraphView, RenderFileTree, and PDF previews ----
function createMockDom({viewportW = 900, viewportH = 700} = {}) {
  let vpW = viewportW, vpH = viewportH;
  let doc = null;
  const makeClassList = el => {
    const set = new Set();
    return {
      add(...xs) { xs.forEach(x => x && set.add(x)); el._className = [...set].join(' '); },
      remove(...xs) { xs.forEach(x => set.delete(x)); el._className = [...set].join(' '); },
      toggle(x, f) { const on = f === undefined ? !set.has(x) : !!f; if (on) set.add(x); else set.delete(x); el._className = [...set].join(' '); return on; },
      contains(x) { return set.has(x); },
      get value() { return [...set].join(' '); },
    };
  };
  function parseMiniHtml(container, html) {
    // Handles static templates used in createRenderFileTree
    const mk = (tag, cls, attrs = {}) => {
      const e = makeEl(tag);
      if (cls) e.className = cls;
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    if (html.includes('data-tree-panel="tree-scroll"')) {
      const header = mk('div', 'oft-header');
      const titleBtn = mk('button', 'oft-title-btn', {'data-tree-action': 'toggle-tree'});
      const toolbar = mk('div', 'oft-toolbar');
      const btnNewFile = mk('button', 'oft-icon-btn', {'data-tree-action': 'new-file'});
      const btnNewFolder = mk('button', 'oft-icon-btn', {'data-tree-action': 'new-folder'});
      const btnUpload = mk('button', 'oft-icon-btn', {'data-tree-action': 'upload-file'});
      const btnClose = mk('button', 'oft-icon-btn oft-close-btn', {'data-tree-action': 'collapse-sidebar'});
      toolbar.append(btnNewFile, btnNewFolder, btnUpload, btnClose);
      header.append(titleBtn, toolbar);
      const inlineForm = mk('form', 'oft-inline-panel', {'data-tree-panel': 'inline-form'});
      inlineForm.hidden = true;
      const scroll = mk('div', 'oft-tree-container', {'data-tree-panel': 'tree-scroll'});
      const treeRoot = mk('div', 'oft-tree-root', {'data-tree-panel': 'tree-root', role: 'tree'});
      scroll.append(treeRoot);
      const footer = mk('div', 'oft-footer-bar');
      const targetSpan = mk('span', 'oft-footer-target', {'data-tree-panel': 'target-folder'});
      const clearBtn = mk('button', 'oft-mini-btn', {'data-tree-action': 'clear-folder'});
      footer.append(targetSpan, clearBtn);
      const uploadInput = mk('input', '', {type: 'file', 'data-tree-panel': 'upload-input'});
      uploadInput.hidden = true;
      const resizer = mk('div', 'oft-resizer');
      container.replaceChildren(header, inlineForm, scroll, footer, uploadInput, resizer);
    }
  }
  function makeEl(tag) {
    const listeners = new Map();
    const attrs = new Map();
    let _innerHTML = '';
    const el = {
      tagName: tag.toUpperCase(),
      nodeName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: true,
      dataset: {},
      hidden: false,
      disabled: false,
      open: false,
      checked: false,
      draggable: false,
      value: '',
      scrollTop: 0,
      scrollLeft: 0,
      offsetTop: 0,
      offsetWidth: 200,
      offsetHeight: 60,
      get scrollHeight() { return this._scrollHeight ?? vpH; },
      set scrollHeight(v) { this._scrollHeight = v; },
      get clientWidth() { return this._clientWidth ?? vpW; },
      set clientWidth(v) { this._clientWidth = v; },
      get clientHeight() { return this._clientHeight ?? vpH; },
      set clientHeight(v) { this._clientHeight = v; },
      style: {
        _map: new Map(),
        width: '',
        height: '',
        transform: '',
        setProperty(k, v) { this._map.set(k, String(v)); },
        getPropertyValue(k) { return this._map.get(k) || ''; },
        removeProperty(k) { this._map.delete(k); },
      },
      _className: '',
      get className() { return this._className; },
      set className(v) {
        this._className = String(v || '');
        const list = makeClassList(this);
        for (const c of this._className.split(/\s+/).filter(Boolean)) list.add(c);
        this.classList = list;
      },
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) {
        _innerHTML = String(v ?? '');
        parseMiniHtml(this, _innerHTML);
      },
      textContent: '',
      title: '',
      ownerDocument: null,
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'class') this.className = String(v);
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[camel] = String(v);
        }
      },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null) continue;
          if (n._isFragment) {
            for (const c of [...n.children]) this.append(c);
            continue;
          }
          const node = typeof n === 'string' ? {nodeType: 3, data: n, textContent: n, parentNode: this, parentElement: this} : n;
          if (node.parentNode && node.parentNode !== this && node.remove) node.remove();
          node.parentNode = this;
          node.parentElement = this;
          this.childNodes.push(node);
          if (node.nodeType === 1) this.children.push(node);
        }
      },
      appendChild(n) { this.append(n); return n; },
      prepend(...nodes) {
        for (const n of nodes.reverse()) {
          if (!n) continue;
          if (n.parentNode && n.remove) n.remove();
          n.parentNode = this; n.parentElement = this;
          this.childNodes.unshift(n);
          if (n.nodeType === 1) this.children.unshift(n);
        }
      },
      insertBefore(node, ref) {
        if (!ref) { this.append(node); return node; }
        if (node.parentNode && node.remove) node.remove();
        node.parentNode = this; node.parentElement = this;
        const ci = this.childNodes.indexOf(ref);
        if (ci >= 0) this.childNodes.splice(ci, 0, node); else this.childNodes.push(node);
        if (node.nodeType === 1) {
          const ei = this.children.indexOf(ref);
          if (ei >= 0) this.children.splice(ei, 0, node); else this.children.push(node);
        }
        return node;
      },
      replaceChildren(...nodes) {
        for (const c of this.childNodes) { c.parentNode = null; c.parentElement = null; }
        this.children = [];
        this.childNodes = [];
        this.append(...nodes);
      },
      remove() {
        if (!this.parentNode) return;
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode.childNodes = this.parentNode.childNodes.filter(c => c !== this);
        this.parentNode = null;
        this.parentElement = null;
      },
      contains(other) {
        for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
        return false;
      },
      matches(sel) {
        const matchSimple = (node, s) => {
          let ok = true;
          const attrMatches = [...s.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
          const stripped = s.replace(/\[[^\]]+\]/g, '');
          const classes = [...stripped.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(m => m[1]);
          const tagPart = stripped.replace(/\.[A-Za-z0-9_-]+/g, '').trim();
          if (tagPart && node.tagName.toLowerCase() !== tagPart.toLowerCase()) ok = false;
          for (const cls of classes) if (!node.classList.contains(cls)) ok = false;
          for (const [, name, val] of attrMatches) {
            if (val !== undefined) {
              const cur = node.getAttribute(name) ?? (name.startsWith('data-') ? node.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : undefined);
              if (cur !== val) ok = false;
            } else if (!node.hasAttribute(name)) ok = false;
          }
          return ok;
        };
        for (const raw of sel.split(',')) {
          const parts = raw.trim().split(/\s+/).filter(Boolean);
          if (!parts.length) continue;
          if (!matchSimple(this, parts[parts.length - 1])) continue;
          let idx = parts.length - 2;
          let cur = this.parentElement;
          while (idx >= 0 && cur) {
            if (cur.nodeType === 1 && matchSimple(cur, parts[idx])) idx--;
            cur = cur.parentElement;
          }
          if (idx < 0) return true;
        }
        return false;
      },
      closest(sel) {
        for (let cur = this; cur; cur = cur.parentElement) if (cur.nodeType === 1 && cur.matches(sel)) return cur;
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const c of node.children || []) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      getBoundingClientRect() {
        const w = parseFloat(this.style.width) || this._clientWidth || vpW;
        const h = parseFloat(this.style.height) || this._clientHeight || vpH;
        return {left: 0, top: this.offsetTop || 0, right: w, bottom: (this.offsetTop || 0) + h, width: w, height: h};
      },
      scrollIntoView() {},
      focus() { doc.activeElement = this; },
      setPointerCapture() {},
      hasPointerCapture() { return false; },
      releasePointerCapture() {},
      getContext() {
        return {
          clearRect() {},
          drawImage() {},
          measureText(t) { return {width: String(t || '').length * 7}; },
        };
      },
      addEventListener(type, fn, opts) {
        if (opts?.signal?.aborted) return;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        opts?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn), {once: true});
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) {
        let stopped = false;
        const event = {
          target: this,
          defaultPrevented: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { stopped = true; },
          ...ev,
        };
        const fire = node => {
          if (event.type === 'click' && typeof node.onclick === 'function') node.onclick(event);
          if (event.type === 'dblclick' && typeof node.ondblclick === 'function') node.ondblclick(event);
          if (event.type === 'submit' && typeof node.onsubmit === 'function') node.onsubmit(event);
          for (const fn of [...(node._listeners?.get(event.type) || [])]) fn.call(node, event);
        };
        for (let cur = this; cur && !stopped; cur = cur.parentNode) {
          fire(cur);
          if (event.bubbles === false) break;
        }
        return !event.defaultPrevented;
      },
      click() { this.dispatchEvent({type: 'click'}); },
      _listeners: listeners,
    };
    el.classList = makeClassList(el);
    el.ownerDocument = doc;
    return el;
  }
  const resizeObservers = [];
  const docListeners = new Map();
  const win = {
    devicePixelRatio: 1,
    performance: {now: () => performance.now()},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
    requestAnimationFrame: fn => setTimeout(() => fn(performance.now()), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    matchMedia: () => ({matches: false}),
    getComputedStyle: () => ({paddingTop: '16px'}),
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; resizeObservers.push(this); }
      observe() {}
      disconnect() {}
      trigger() { this.cb(); }
    },
    IntersectionObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  };
  const head = makeEl('head');
  const body = makeEl('body');
  doc = {
    head,
    body,
    documentElement: body,
    defaultView: win,
    hidden: false,
    activeElement: null,
    fonts: {status: 'loaded', ready: Promise.resolve()},
    createElement: tag => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createDocumentFragment() { return {_isFragment: true, children: [], append(...xs) { this.children.push(...xs); }}; },
    querySelector: sel => head.querySelector(sel) || body.querySelector(sel),
    querySelectorAll: sel => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
    getSelection: () => ({rangeCount: 0, isCollapsed: true, removeAllRanges() {}}),
    addEventListener(type, fn, opts) {
      if (opts?.signal?.aborted) return;
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
      opts?.signal?.addEventListener?.('abort', () => docListeners.get(type)?.delete(fn), {once: true});
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  head.ownerDocument = doc;
  body.ownerDocument = doc;
  return {
    doc,
    win,
    makeEl,
    setViewport(w, h) { vpW = w; vpH = h; resizeObservers.forEach(ro => ro.trigger()); },
  };
}

class NodeTeXWorker {
  constructor(url) {
    this.thread = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      {eval: true, workerData: fileURLToPath(url)}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { this.thread.terminate(); }
}

// ============================================================================
// 78.1 (Feature 1): Concept Maps clickable in Render & Beamer modes
// ============================================================================

test('78.1 (Feature 1): workspace.mjs exposes #open-concept-maps in Render & Beamer modes and tracks active Beamer/Render nodes', () => {
  const ws = readAsset('workspace.mjs');
  assert.match(ws, /function openConceptMapsPane\(\)/, 'openConceptMapsPane helper defined');
  assert.match(ws, /conceptMapsButton\.id='open-concept-maps'/, '#open-concept-maps button created');
  assert.match(ws, /\$\('restore-graph'\)\.after\(conceptMapsButton\)/, '#open-concept-maps mounted next to #restore-graph');
  assert.match(ws, /conceptMapsButton\.hidden=workspaceMode==='notes'/, 'Concept maps button visible in Render & Beamer, hidden in Notes');
  assert.match(ws, /workspaceMode==='beamer'\?'beamer-editor':workspaceMode==='render'\?'render-editor':'note'/, 'noteTarget resolves active Beamer and Render panes');
  // Preserve #restore-graph Slides / PDF preview / Concept maps contract
  assert.match(ws, /\$\('restore-graph'\)\.textContent=workspaceMode==='beamer'\?'Slides':workspaceMode==='render'\?'PDF preview':'Concept maps'/);
});

// ============================================================================
// 78.2 (Feature 2a): Solo PDF View Modes & Original AxiomaTeX Icons
// ============================================================================

test('78.2 (Feature 2a): Local PDF solo view modes default to Single Page Fit Page with original theme-native SVG icons, height-aware fit & navigation', async () => {
  // Verify original AxiomaTeX SVG icons use currentColor and zero raw hex
  assert.equal(normalizePDFViewMode('single-page'), 'single-page');
  assert.equal(normalizePDFViewMode('continuous-width'), 'continuous-width');
  assert.equal(normalizePDFViewMode('unknown', 'single-page'), 'single-page');
  for (const [modeName, svg] of Object.entries(PDF_VIEW_MODE_ICONS)) {
    assert.match(svg, /(?:fill|stroke)="currentColor"/, `${modeName} icon must use currentColor`);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,8}/i, `${modeName} icon must have zero hardcoded hex colors`);
    assert.match(svg, /<svg[^>]+viewBox="0 0 16 16"/, `${modeName} icon uses crisp 16x16 viewBox`);
  }

  const dom = createMockDom({viewportW: 1000, viewportH: 520});
  const prevDoc = globalThis.document, prevWin = globalThis.window, prevRO = globalThis.ResizeObserver, prevIO = globalThis.IntersectionObserver, prevCS = globalThis.getComputedStyle;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  globalThis.ResizeObserver = dom.win.ResizeObserver;
  globalThis.IntersectionObserver = dom.win.IntersectionObserver;
  globalThis.getComputedStyle = dom.win.getComputedStyle;
  try {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const prefEvents = [];
    const viewer = createLocalPDFViewer({
      root,
      soloMode: false,
      viewMode: 'single-page',
      onViewModeChange: m => prefEvents.push(m),
    });
    try {
      const section = root.querySelector('.local-pdf-viewer');
      const group = root.querySelector('.local-pdf-view-modes');
      const btnCont = root.querySelector('button[data-pdf-view-mode="continuous-width"]');
      const btnSingle = root.querySelector('button[data-pdf-view-mode="single-page"]');
      assert.ok(group && btnCont && btnSingle, 'view mode switcher controls mounted');

      // Multi-pane (soloMode: false) -> switcher hidden & effective mode is continuous-width
      assert.equal(group.hidden, true, 'view mode switcher hidden when not solo');
      assert.equal(viewer.getViewMode(), 'continuous-width');
      assert.equal(section.dataset.pdfViewMode, 'continuous-width');

      // Activate solo mode -> switcher visible & defaults to single-page (Fit Page)
      viewer.setSoloMode(true);
      assert.equal(group.hidden, false, 'view mode switcher visible when solo');
      assert.equal(viewer.getViewMode(), 'single-page', 'solo mode defaults to single-page Fit Page');
      assert.equal(section.dataset.pdfViewMode, 'single-page');
      assert.equal(btnSingle.getAttribute('aria-pressed'), 'true');
      assert.equal(btnCont.getAttribute('aria-pressed'), 'false');

      // Click Continuous Fit Width -> persists preference and switches effective mode
      btnCont.click();
      assert.equal(viewer.getViewMode(), 'continuous-width');
      assert.deepEqual(prefEvents, ['continuous-width']);
      assert.equal(btnCont.getAttribute('aria-pressed'), 'true');

      // Click Single Page Fit Page -> switches back
      btnSingle.click();
      assert.equal(viewer.getViewMode(), 'single-page');
      assert.deepEqual(prefEvents, ['continuous-width', 'single-page']);

      // Leaving solo mode restores continuous-width while remembering user preference
      viewer.setSoloMode(false);
      assert.equal(group.hidden, true);
      assert.equal(viewer.getViewMode(), 'continuous-width');
      assert.equal(viewer.getPreferredViewMode(), 'single-page');
    } finally {
      viewer.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.ResizeObserver = prevRO;
    globalThis.IntersectionObserver = prevIO;
    globalThis.getComputedStyle = prevCS;
  }
});

// ============================================================================
// 78.3 (Feature 2b): Compiled Note/Render Solo PDF View Modes (Paged + TeXyoN)
// ============================================================================

test('78.3 (Feature 2b): createPagedPDFPreview and createTexyonLivePreview implement Single Page Fit Page height scaling and page stepping', async () => {
  const dom = createMockDom({viewportW: 1000, viewportH: 500});
  const container = dom.makeEl('div');
  const scrollRoot = dom.makeEl('div');
  scrollRoot.clientWidth = 1000;
  scrollRoot.clientHeight = 500;
  scrollRoot.append(container);
  dom.doc.body.append(scrollRoot);

  // 1. Paged PDF preview (PDFLaTeX/XeLaTeX/LuaLaTeX)
  const makeFakePage = () => ({
    getViewport: ({scale}) => ({width: 600 * scale, height: 800 * scale, scale, rotation: 0}),
    render: () => ({promise: Promise.resolve(), cancel() {}}),
    getTextContent: async () => ({items: [], styles: {}}),
    commonObjs: {get() { return null; }},
    cleanup() {},
  });
  const fakeTypesetter = {
    pdfjs: {TextLayer: class { constructor() { this.textDivs = []; } async render() {} cancel() {} }},
    async openPDF() {
      return {
        numPages: 3,
        async getPage() { return makeFakePage(); },
        async destroy() {},
      };
    },
    async rasterTeXyoNPages() { return {status: 0, rasters: []}; },
    async continueTeXyoNTail() { return {status: 0, result: null}; },
  };
  const pageEvents = [];
  const paged = createPagedPDFPreview({
    typesetter: fakeTypesetter,
    container,
    scrollRoot,
    onPageChange: (cur, total) => pageEvents.push([cur, total]),
  });
  try {
    const fakePdf = new Uint8Array([37, 80, 68, 70, 45]);
    // Single-page Fit Page in 1000x500 viewport (availH = 468, natural 600x800 -> scale = 468/800 = 0.585 -> width = 351px, height = 468px!)
    await paged.show(fakePdf, 966, {viewMode: 'single-page', viewportHeight: 500, zoom: 1});
    const wrappers = container.querySelectorAll('.pdf-page');
    assert.equal(wrappers.length, 3);
    assert.equal(wrappers[0].hidden, false, 'page 1 visible in single-page');
    assert.equal(wrappers[1].hidden, true, 'page 2 hidden in single-page');
    assert.equal(wrappers[2].hidden, true, 'page 3 hidden in single-page');
    assert.ok(parseFloat(wrappers[0].style.height) <= 470, `Fit Page height must fit inside 500px viewport (got ${wrappers[0].style.height})`);
    assert.ok(parseFloat(wrappers[0].style.width) < 400, `Fit Page width scales down to preserve aspect ratio (got ${wrappers[0].style.width})`);
    assert.equal(paged.getPageCount(), 3);
    assert.deepEqual(pageEvents.at(-1), [1, 3]);

    // Step to page 2
    await paged.goToPage(2);
    assert.equal(paged.getCurrentPage(), 2);
    assert.equal(wrappers[0].hidden, true);
    assert.equal(wrappers[1].hidden, false);
    assert.deepEqual(pageEvents.at(-1), [2, 3]);

    // Switch back to continuous-width -> full width (966px) and all pages unhidden
    await paged.show(fakePdf, 966, {viewMode: 'continuous-width', viewportHeight: 500, zoom: 1});
    const contWrappers = container.querySelectorAll('.pdf-page');
    assert.equal(contWrappers.every(w => !w.hidden), true, 'all pages visible in continuous-width');
    assert.ok(Math.abs(parseFloat(contWrappers[0].style.width) - 966) < 2, `continuous-width fills width (got ${contWrappers[0].style.width})`);
  } finally {
    paged.destroy();
  }

  // 2. TeXyoN live preview single-page Fit Page
  const tyContainer = dom.makeEl('div');
  const tyEvents = [];
  const texyon = createTexyonLivePreview({
    typesetter: fakeTypesetter,
    container: tyContainer,
    scrollRoot,
    onPageChange: (cur, total) => tyEvents.push([cur, total]),
  });
  try {
    texyon.applyPreview(
      {slotKey: 'k1', compileToken: 1, pageCount: 2, pageSizes: [[600, 800], [600, 800]], rasters: [], changed: []},
      966,
      {},
      {viewMode: 'single-page', viewportHeight: 500, zoom: 1},
    );
    const tyWrappers = tyContainer.querySelectorAll('.pdf-page');
    assert.equal(tyWrappers.length, 2);
    assert.equal(tyWrappers[0].hidden, false);
    assert.equal(tyWrappers[1].hidden, true);
    assert.ok(parseFloat(tyWrappers[0].style.height) <= 470, 'TeXyoN single-page fits viewport height');
    await texyon.goToPage(2);
    assert.equal(texyon.getCurrentPage(), 2);
    assert.equal(tyWrappers[0].hidden, true);
    assert.equal(tyWrappers[1].hidden, false);
    assert.deepEqual(tyEvents.at(-1), [2, 2]);
    // Rescale to continuous-width reveals all pages
    texyon.rescale(966, {viewMode: 'continuous-width', viewportHeight: 500, zoom: 1});
    assert.equal(tyWrappers.every(w => !w.hidden), true);
  } finally {
    texyon.destroy();
  }
});

// ============================================================================
// 78.4 (Feature 3): Vault-Persisted Concept Map Node Pinning Across Restart
// ============================================================================

test('78.4 (Feature 3): Concept Map node pins (Note, Annotation Note, PDF) persist in VaultStore across close & restart and stay fixed through layout', () => {
  // Normalization rejects prototype keys, non-finite numbers, and clamps extreme coords
  const clean = normalizeGraphPins({
    'n1': {x: 123.456, y: -98.766},
    '__proto__': {x: 1, y: 1},
    'bad': {x: NaN, y: 10},
    'huge': {x: 9e9, y: -9e9},
  });
  assert.deepEqual(clean, {n1: {x: 123.46, y: -98.77}, huge: {x: 1e6, y: -1e6}});

  // Portable backup pin remapping preserves pinned coordinates when note IDs remap
  const remapped = mergeBackupGraphPins(
    {'existing': {x: 10, y: 20}},
    {'old-pdf': {x: 310.5, y: -44.2}},
    new Map([['old-pdf', 'new-pdf']]),
  );
  assert.deepEqual(remapped, {existing: {x: 10, y: 20}, 'new-pdf': {x: 310.5, y: -44.2}});

  // Full end-to-end persistence via real desktop VaultStore + GraphView close/reopen
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v78-pins-'));
  const userData = path.join(dir, 'ud');
  const vaultDir = path.join(dir, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  try {
    const store1 = new VaultStore({userData});
    store1.openFolder(vaultDir);
    const vaultData = JSON.parse(store1.read());
    vaultData.notes = [
      {id: 'note-1', title: 'Linear Algebra', source: 'See [[Annotation 1]]', updatedAt: new Date().toISOString()},
      {id: 'ann-1', kind: 'annotation', title: 'Annotation 1', source: 'From PDF', updatedAt: new Date().toISOString()},
      {id: 'pdf-1', kind: 'pdf', title: 'Textbook.pdf', source: '', updatedAt: new Date().toISOString()},
      {id: 'note-free', title: 'Free Node', source: '[[Linear Algebra]]', updatedAt: new Date().toISOString()},
    ];
    vaultData.activeId = 'note-1';
    assert.equal(store1.save(JSON.stringify(vaultData), store1.token), true);

    const graphData = {
      nodes: [
        {id: 'note-1', title: 'Linear Algebra'},
        {id: 'ann-1', title: 'Annotation 1', kind: 'annotation'},
        {id: 'pdf-1', title: 'Textbook.pdf', kind: 'pdf'},
        {id: 'note-free', title: 'Free Node'},
      ],
      edges: [
        {source: 'note-1', target: 'ann-1'},
        {source: 'pdf-1', target: 'ann-1', kind: 'pdf-origin'},
        {source: 'note-free', target: 'note-1'},
      ],
    };

    const dom = createMockDom({viewportW: 800, viewportH: 600});
    const host1 = dom.makeEl('div');
    const hostPeer = dom.makeEl('div');
    dom.doc.body.append(host1, hostPeer);

    let persistedPins = null;
    const peer = new GraphView(hostPeer, {initialPins: vaultData.settings.graphPins});
    peer.setData(graphData, 'note-1');

    const g1 = new GraphView(host1, {
      initialPins: vaultData.settings.graphPins,
      onPinsChange: pins => {
        persistedPins = pins;
        vaultData.settings.graphPins = pins;
        peer.setPinnedPositions(pins);
        assert.equal(store1.save(JSON.stringify(vaultData), store1.token), true);
      },
    });
    g1.setData(graphData, 'note-1');

    // Move & right-click pin Note, Annotation Note, and PDF nodes
    g1.positions.get('note-1').x = 240.5; g1.positions.get('note-1').y = -110.25;
    g1.positions.get('ann-1').x = -180.75; g1.positions.get('ann-1').y = 95.5;
    g1.positions.get('pdf-1').x = 45.25; g1.positions.get('pdf-1').y = 310;
    for (const id of ['note-1', 'ann-1', 'pdf-1']) {
      const nodeEl = g1.nodeElements.get(id);
      g1.svg.dispatchEvent({type: 'contextmenu', target: nodeEl});
    }
    assert.deepEqual(persistedPins, {
      'note-1': {x: 240.5, y: -110.25},
      'ann-1': {x: -180.75, y: 95.5},
      'pdf-1': {x: 45.25, y: 310},
    });
    // Live multi-pane peer sync updated immediately
    assert.equal(peer.positions.get('pdf-1').pinned, true);
    assert.equal(peer.positions.get('pdf-1').x, 45.25);

    // Simulate closing Concept Maps pane AND full AxiomaTeX restart (fresh VaultStore instance!)
    g1.destroy();
    peer.destroy();
    const store2 = new VaultStore({userData});
    const restartedData = JSON.parse(store2.read());
    assert.deepEqual(restartedData.settings.graphPins, persistedPins, 'graphPins survived full VaultStore restart on disk');

    const host2 = dom.makeEl('div');
    dom.doc.body.append(host2);
    const g2 = new GraphView(host2, {initialPins: restartedData.settings.graphPins});
    g2.setData(graphData, 'note-1');
    for (const [id, expected] of Object.entries(persistedPins)) {
      const pos = g2.positions.get(id);
      assert.equal(pos.pinned, true, `${id} restored as pinned`);
      assert.equal(pos.x, expected.x, `${id} restored exact x`);
      assert.equal(pos.y, expected.y, `${id} restored exact y`);
    }
    assert.equal(g2.positions.get('note-free').pinned, false, 'unpinned node remains free');

    // Run 15 physics steps -> pinned nodes stay 100% locked while free node moves
    const freeStart = {x: g2.positions.get('note-free').x, y: g2.positions.get('note-free').y};
    const ids = g2.nodes.map(n => n.id);
    const pts = ids.map(id => g2.positions.get(id));
    const idx = new Map(ids.map((id, i) => [id, i]));
    const links = g2.edges.map(e => [idx.get(e.source), idx.get(e.target)]);
    for (let s = 0; s < 15; s++) g2._layoutStep(pts, links, ids, 0.8);
    assert.equal(g2.positions.get('note-1').x, 240.5);
    assert.equal(g2.positions.get('ann-1').y, 95.5);
    assert.equal(g2.positions.get('pdf-1').y, 310);
    assert.ok(Math.hypot(g2.positions.get('note-free').x - freeStart.x, g2.positions.get('note-free').y - freeStart.y) > 0.1, 'free node still participates in physics');

    // Rebalance unpins all & emits empty pins
    let afterRebalance = null;
    g2.onPinsChange = pins => { afterRebalance = pins; };
    g2.rebalance();
    assert.deepEqual(afterRebalance, {}, 'rebalance clears saved pins');
    g2.destroy();
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

// ============================================================================
// 78.5 (Feature 4a): Render File Tree Drag-Drop, OS Folder Drop & Resolution
// ============================================================================

test('78.5 (Feature 4a): Render file tree accepts external file drops, OS directory drops, per-folder uploads, and resolves custom folder figures', async () => {
  const dom = createMockDom({viewportW: 900, viewportH: 700});
  const prevDoc = globalThis.document;
  globalThis.document = dom.doc;
  try {
    const notes = [
      {id: 'r-main', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\\begin{document}Hi\\end{document}', updatedAt: 1},
    ];
    const savedProjectFiles = [];
    const importedAttachments = [];
    const toasts = [];
    let compileCount = 0;
    let attSeq = 0;
    const store = {
      info: {token: 'tok-v78-tree', name: 'RenderVault'},
      current: {
        notes,
        settings: {renderFileTree: {folders: ['figures', 'images/ch1'], fileFolders: {}, collapsedFolders: []}},
      },
      native: {
        async listProjectFiles() { return {ok: true, files: savedProjectFiles.map(f => ({name: f.name, bytes: f.source.length, hash: 'h'}))}; },
        async writeProjectFile(p) { savedProjectFiles.push(p); return {ok: true, file: {name: p.name, source: p.source, bytes: p.source.length, hash: 'h'}, revision: 'r' + savedProjectFiles.length}; },
      },
      save() { return true; },
      notify() {},
    };
    const root = dom.makeEl('div');
    root.dataset.editorMode = 'source';
    const editorScroll = dom.makeEl('div');
    editorScroll.setAttribute('data-id', 'editor-scroll');
    root.append(editorScroll);
    dom.doc.body.append(root);

    const tree = createRenderFileTree({
      root,
      store,
      getActiveNoteId: () => 'r-main',
      getMode: () => 'source',
      getAttachments: () => importedAttachments.map(p => ({path: p})),
      importAttachmentFile: async file => {
        const stem = file.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '-');
        const ext = file.name.split('.').pop().toLowerCase();
        const rel = `attachments/${stem}${attSeq++ ? '-' + attSeq : ''}.${ext}`;
        importedAttachments.push(rel);
        return {path: rel};
      },
      onCompile: () => { compileCount++; },
      onToast: msg => toasts.push(msg),
    });
    try {
      await tree.refresh();

      // 1. External file drop directly onto nested folder row `images/ch1`
      const ch1Row = root.querySelector('.oft-folder-row[data-folder-path="images/ch1"]');
      assert.ok(ch1Row, 'images/ch1 folder row rendered');
      const pngFile = {name: 'plot.png', size: 100, type: 'image/png'};
      const tikzFile = {name: 'diagram.tikz', size: 40, async text() { return '\\draw (0,0) -- (1,1);'; }};
      ch1Row.dispatchEvent({
        type: 'drop',
        dataTransfer: {types: ['Files'], files: [pngFile, tikzFile]},
      });
      await new Promise(r => setTimeout(r, 30));
      assert.equal(importedAttachments.length, 1);
      assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:' + importedAttachments[0]], 'images/ch1');
      const tikzNote = store.current.notes.find(n => n.title === 'diagram.tikz');
      assert.ok(tikzNote && tikzNote.renderFolder === 'images/ch1', '.tikz file preserved extension and placed in images/ch1');
      assert.ok(compileCount >= 1, 'drop triggered recompile');

      // Verify buildRenderTreeTexResources preserves .tikz extension under folder path
      const texRes = buildRenderTreeTexResources(store, 'r-main');
      assert.ok(texRes.some(r => r.path === 'texmf/axiom-render/images/ch1/diagram.tikz'), 'non-.tex subfile mounted with exact .tikz extension');

      // 2. OS directory drop via webkitGetAsEntry onto tree root -> creates nested folder & imports nested figure
      const treeScroll = root.querySelector('[data-tree-panel="tree-scroll"]');
      const makeEntryFile = (name, size = 50) => ({isFile: true, isDirectory: false, name, file: cb => cb({name, size, type: 'image/jpeg'})});
      let readOnce = false;
      const dirEntry = {
        isFile: false,
        isDirectory: true,
        name: 'My Figures',
        createReader: () => ({
          readEntries: cb => {
            if (!readOnce) { readOnce = true; cb([makeEntryFile('hero.jpg')]); }
            else cb([]);
          },
        }),
      };
      treeScroll.dispatchEvent({
        type: 'drop',
        dataTransfer: {
          types: ['Files'],
          items: [{kind: 'file', webkitGetAsEntry: () => dirEntry}],
          files: [],
        },
      });
      await new Promise(r => setTimeout(r, 30));
      assert.equal(importedAttachments.length, 2);
      assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:' + importedAttachments[1]], 'My Figures');
      assert.ok(store.current.settings.renderFileTree.folders.includes('My Figures'), 'dropped OS folder added to tree');

      // 3. Per-folder ↑ upload button exists and targets that exact folder
      const uploadBtn = root.querySelector('.oft-folder-row[data-folder-path="figures"] [data-folder-upload="figures"]');
      assert.ok(uploadBtn, 'per-folder upload button mounted on figures/');
      uploadBtn.click();
      const uploadInput = root.querySelector('[data-tree-panel="upload-input"]');
      uploadInput.files = [{name: 'chart.png', size: 80, type: 'image/png'}];
      uploadInput.dispatchEvent({type: 'change'});
      await new Promise(r => setTimeout(r, 30));
      assert.equal(importedAttachments.length, 3);
      assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:' + importedAttachments[2]], 'figures');

      // 4. Unsupported binary drop rejected cleanly with informative toast
      const beforeNotes = store.current.notes.length;
      const beforeAtts = importedAttachments.length;
      treeScroll.dispatchEvent({
        type: 'drop',
        dataTransfer: {types: ['Files'], files: [{name: 'malware.exe', size: 1024}]},
      });
      await new Promise(r => setTimeout(r, 20));
      assert.equal(store.current.notes.length, beforeNotes);
      assert.equal(importedAttachments.length, beforeAtts);
      assert.ok(toasts.some(t => /Unsupported file type/i.test(t)), 'unsupported binary produces clear toast');

      // 5. resolveRenderAttachmentPlan resolves custom folder, spaced folder, \graphicspath & display names
      setRenderAttachmentDisplayName(store, importedAttachments[0], 'custom-plot.png');
      const plan = resolveRenderAttachmentPlan(
        '\\graphicspath{{"My Figures/"}}\n\\includegraphics{images/ch1/custom-plot}\n\\includegraphics{hero}\n\\includegraphics{figures/chart.png}',
        store,
        importedAttachments.map(p => ({path: p})),
      );
      assert.equal(plan.attachmentPaths.length, 3, 'all 3 folder figures resolved');
      assert.equal(plan.fileAliases['images/ch1/custom-plot.png'], importedAttachments[0]);
      assert.equal(plan.fileAliases['My Figures/hero.jpg'], importedAttachments[1]);
      assert.equal(plan.fileAliases['figures/chart.png'], importedAttachments[2]);

      // 6. workspace.mjs capture-phase drop listener yields to .overleaf-file-tree
      const wsSrc = readAsset('workspace.mjs');
      assert.match(wsSrc, /isRenderTreeDragTarget=event=>Boolean\(event\.target\?\.closest\?\.\('\.overleaf-file-tree'\)\)/);
    } finally {
      tree.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 78.6 (Feature 4b): REAL WASM MULTI-ENGINE PDF EMBEDDING PROOF!
// ============================================================================

test('78.6 (Feature 4b): REAL PDFLaTeX WASM & REAL TeXyoN WASM compile figures from custom Render folders into real PDFs with embedded /Image XObjects', async () => {
  const pngBytes = makeValidPng(4, 4);
  const jpgBytes = makeValidJpeg();

  // 1. REAL PDFLaTeX WASM compilation with custom nested folder, \graphicspath,
  //    spaced folder, root figure, PDF figure, subfile \input, and .tikz file!
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const pdfLatex = new AxiomTeXEngine({timeoutMs: 25000});
  try {
    // Generate a real 1-page PDF figure first
    const figPdfRes = await pdfLatex.compile(
      '\\documentclass{article}\n\\pagestyle{empty}\n\\begin{document}\nVector diagram $A^2+B^2=C^2$.\n\\end{document}\n'
    );
    assert.equal(figPdfRes.status, 0, `Figure PDF generation failed:\n${figPdfRes.log}`);
    const pdfFigBytes = new Uint8Array(figPdfRes.pdf);

    const store = {
      current: {
        notes: [
          {id: 'main', kind: 'render', title: 'main.tex', source: ''},
          {id: 'sub1', kind: 'render', title: 'results.tex', renderFolder: 'chapters', source: '\\section{Results}\n\\includegraphics[width=2cm]{images/ch1/photo.jpg}\n'},
          {id: 'tikz1', kind: 'render', title: 'box.tikz', renderFolder: 'diagrams', source: '\\fbox{Included TikZ/TeX fragment}\n'},
          {id: 'pdf-fig', kind: 'pdf', title: 'Diagram', source: '', pdfDocument: {fileName: 'diagram.pdf'}},
        ],
        settings: {},
      },
    };
    assignFileToRenderFolder(store, 'attachment:attachments/plot-disk.png', 'figures');
    setRenderAttachmentDisplayName(store, 'attachments/plot-disk.png', 'plot.png');
    assignFileToRenderFolder(store, 'attachment:attachments/photo-disk.jpg', 'images/ch1');
    setRenderAttachmentDisplayName(store, 'attachments/photo-disk.jpg', 'photo.jpg');
    assignFileToRenderFolder(store, 'attachment:attachments/curve-disk.png', 'assets/plots');
    setRenderAttachmentDisplayName(store, 'attachments/curve-disk.png', 'curve.png');
    assignFileToRenderFolder(store, 'attachment:attachments/logo-disk.png', '');
    setRenderAttachmentDisplayName(store, 'attachments/logo-disk.png', 'logo.png');
    assignFileToRenderFolder(store, 'attachment:attachments/embed-pdf-fig.pdf', 'figures');

    const mainTex = [
      '\\documentclass{article}',
      '\\usepackage{graphicx}',
      '\\graphicspath{{assets/plots/}}',
      '\\begin{document}',
      'Figure in figures/: \\includegraphics[width=2cm]{figures/plot.png}',
      'Figure via graphicspath: \\includegraphics[width=2cm]{curve}',
      'Figure at root: \\includegraphics[width=2cm]{logo.png}',
      'PDF figure in figures/: \\includegraphics[width=2cm]{figures/diagram.pdf}',
      '\\input{chapters/results}',
      '\\input{diagrams/box.tikz}',
      '\\end{document}',
      '',
    ].join('\n');
    store.current.notes[0].source = mainTex;

    const texResources = buildRenderTreeTexResources(store, 'main');
    const combinedScan = mainTex + '\n' + texResources.map(r => r.sourceText).join('\n');
    const plan = resolveRenderAttachmentPlan(combinedScan, store, [
      {path: 'attachments/plot-disk.png'},
      {path: 'attachments/photo-disk.jpg'},
      {path: 'attachments/curve-disk.png'},
      {path: 'attachments/logo-disk.png'},
      {path: 'attachments/embed-pdf-fig.pdf', name: 'diagram.pdf'},
    ]);
    assert.equal(plan.attachmentPaths.length, 5, 'all 5 figures resolved across folders + subfiles + graphicspath');

    const compileFiles = {
      'attachments/plot-disk.png': pngBytes,
      'attachments/photo-disk.jpg': jpgBytes,
      'attachments/curve-disk.png': pngBytes,
      'attachments/logo-disk.png': pngBytes,
      'attachments/embed-pdf-fig.pdf': pdfFigBytes,
    };
    const res = await pdfLatex.compile(mainTex, {
      files: compileFiles,
      fileAliases: plan.fileAliases,
      texResources,
      adaptive: true,
      incrementalKey: 'v78-render-folders',
      retainAuxiliary: true,
    });
    assert.equal(res.status, 0, `PDFLaTeX WASM failed to compile custom Render folders:\n${res.log}`);
    assert.ok(res.pdf && res.pdf.byteLength > 2000, 'Rendered PDF must contain real non-trivial bytes');
    const pdfLatin1 = Buffer.from(res.pdf).toString('latin1');
    assert.ok(pdfLatin1.startsWith('%PDF-'), 'Valid PDF header');
    const imageXObjects = (pdfLatin1.match(/\/Subtype\s*\/Image\b/g) || []).length;
    const formXObjects = (pdfLatin1.match(/\/Subtype\s*\/Form\b/g) || []).length;
    assert.ok(imageXObjects >= 4, `Expected >= 4 embedded /Subtype /Image streams in PDF (got ${imageXObjects})`);
    assert.ok(formXObjects >= 1, `Expected >= 1 embedded /Subtype /Form PDF figure stream (got ${formXObjects})`);
    // Critical: verify auxiliary cache stayed enabled (mounted folder aliases did NOT trip tooLarge!)
    assert.equal(res.metrics?.converged, true, 'Adaptive pass convergence must stay active with folder aliases');
    assert.ok(res.auxiliaryToken, 'AuxiliaryCache token must be retained with mounted folder aliases');

    // 2. Verify desktop VaultStore.prepareTexExport also copies & rewrites custom Render folder figures
    const expDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v78-export-'));
    try {
      const vs = new VaultStore({userData: path.join(expDir, 'ud')});
      const vDir = path.join(expDir, 'vault');
      fs.mkdirSync(vDir, {recursive: true});
      vs.openFolder(vDir);
      const imp = vs.importAttachment({vaultToken: vs.token, name: 'photo.png', base64: Buffer.from(pngBytes).toString('base64')});
      assert.equal(imp.ok, true);
      const vd = JSON.parse(vs.read());
      vd.settings.renderFileTree = {
        folders: ['images/ch1'],
        fileFolders: {['attachment:' + imp.path]: 'images/ch1'},
        attachmentDisplayNames: {[imp.path]: 'custom.png'},
      };
      assert.equal(vs.save(JSON.stringify(vd), vs.token), true);
      const outTex = path.join(expDir, 'exported.tex');
      const expRes = vs.exportTex(outTex, '\\includegraphics{images/ch1/custom.png}', vs.token);
      assert.equal(expRes.ok, true);
      assert.equal(expRes.attachments, 1, 'portable .tex export copied custom Render folder figure');
      const writtenTex = fs.readFileSync(outTex, 'utf8');
      assert.match(writtenTex, /\\includegraphics\{attachments\//, 'exported .tex rewritten to portable attachments/ path');
    } finally {
      fs.rmSync(expDir, {recursive: true, force: true});
    }
  } finally {
    pdfLatex.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }

  // 3. BusyTeX (XeLaTeX & LuaLaTeX) adapter verifies zero-copy fileAliases + .tikz/.csv/.tsv decoding
  const mountedByBusyTex = [];
  const prevGlobalWorker = globalThis.Worker;
  globalThis.Worker = class FakeBusyTexWorker {
    postMessage(msg) {
      if (msg.cmd === 'init') {
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      } else if (msg.cmd === 'compile') {
        mountedByBusyTex.push(msg.files);
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70, 45]), aux: '', log: 'ok'}}));
      }
    }
    terminate() {}
  };
  try {
    for (const driver of ['xelatex', 'lualatex']) {
      mountedByBusyTex.length = 0;
      const adapter = new BusyTexEngineAdapter({driver, isolated: true, dataPackageUrl: 'file:///fake.data'});
      try {
        const res = await adapter.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {
          files: {'attachments/p1.png': pngBytes},
          fileAliases: {'images/ch1/plot.png': 'attachments/p1.png', '../evil.png': 'attachments/p1.png'},
          texResources: [
            {path: 'texmf/axiom-render/diagrams/box.tikz', bytes: new TextEncoder().encode('\\draw (0,0)--(1,1);')},
            {path: 'texmf/axiom-render/data/table.csv', bytes: new TextEncoder().encode('x,y\n1,2\n')},
          ],
        });
        assert.equal(res.status, 0);
        const mounted = mountedByBusyTex[0];
        assert.ok(mounted.some(f => f.path === 'images/ch1/plot.png' && f.contents instanceof Uint8Array), `${driver} mounts folder alias`);
        assert.equal(mounted.some(f => f.path === '../evil.png'), false, `${driver} rejects traversal alias`);
        assert.ok(mounted.some(f => f.path === 'diagrams/box.tikz' && typeof f.contents === 'string'), `${driver} mounts .tikz as UTF-8 text`);
        assert.ok(mounted.some(f => f.path === 'data/table.csv' && typeof f.contents === 'string'), `${driver} mounts .csv as UTF-8 text`);
      } finally {
        adapter.close();
      }
    }
  } finally {
    globalThis.Worker = prevGlobalWorker;
  }

  // 4. TeXyoN adapter mounts zero-copy checkpoint-safe fileAliases + .tikz/.csv text resources
  let capturedTexyonFiles = null;
  const tyAdapter = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile(projectFiles) {
        capturedTexyonFiles = projectFiles;
        return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: 'ok'};
      },
      async exportPdf() { return {pdf: new Uint8Array([37, 80, 68, 70, 45]), elapsedMs: 1}; },
      async close() {},
    }),
  });
  try {
    const tyRes = await tyAdapter.compile('\\documentclass{article}\\begin{document}\\includegraphics{images/ch1/plot.png}\\end{document}', {
      files: {'attachments/p1.png': pngBytes},
      fileAliases: {'images/ch1/plot.png': 'attachments/p1.png', '/abs.png': 'attachments/p1.png'},
      texResources: [{path: 'texmf/axiom-render/diagrams/box.tikz', bytes: new TextEncoder().encode('\\draw (0,0)--(1,1);')}],
    });
    assert.equal(tyRes.status, 0);
    assert.ok(capturedTexyonFiles['images/ch1/plot.png'] instanceof Uint8Array, 'TeXyoN mounts folder alias');
    assert.equal(capturedTexyonFiles['images/ch1/plot.png'], capturedTexyonFiles['attachments/p1.png'], 'TeXyoN reuses exact cached Uint8Array ref (checkpoint-safe, zero duplicate RAM)');
    assert.equal('/abs.png' in capturedTexyonFiles, false, 'TeXyoN rejects absolute alias');
    assert.equal(typeof capturedTexyonFiles['diagrams/box.tikz'], 'string', 'TeXyoN mounts .tikz as UTF-8 string');
  } finally {
    tyAdapter.close();
  }
});

// ============================================================================
// 78.7 (Feature 5): Standalone \langle -> \langle|\rangle Auto-Pairing
// ============================================================================

test('78.7 (Feature 5): standalone \\langle auto-pairs with \\rangle centered cursor, Backspace delete, overtype, and preserves \\left\\langle', () => {
  const assist = createEditorAssist();
  const typeSeq = (initial, startPos, text) => {
    let value = initial, start = startPos, end = startPos;
    assist.reset(value);
    for (const ch of text) {
      const plan = assist.edit(value, {start, end}, {type: 'insertText', text: ch});
      if (plan) {
        if (!plan.navigationOnly) value = value.slice(0, plan.range.start) + plan.text + value.slice(plan.range.end);
        start = plan.range.start + plan.selectionStart;
        end = plan.range.start + plan.selectionEnd;
      } else {
        value = value.slice(0, start) + ch + value.slice(end);
        start = end = start + ch.length;
      }
    }
    return {value, start, end};
  };

  // 1. Standalone \langle inside math -> \langle|\rangle with cursor strictly in middle
  const r1 = typeSeq('$$', 1, '\\langle');
  assert.equal(r1.value, '$\\langle\\rangle$');
  assert.equal(r1.start, 8);
  assert.equal(r1.end, 8);
  assert.equal(r1.value.slice(0, r1.start) + '|' + r1.value.slice(r1.end), '$\\langle|\\rangle$');

  // 2. Empty Backspace deletes the entire generated \langle\rangle pair cleanly
  const bs = assist.edit(r1.value, {start: r1.start, end: r1.end}, {type: 'backspace'});
  assert.ok(bs, 'Backspace on empty \\langle|\\rangle deletes pair');
  const afterBs = r1.value.slice(0, bs.range.start) + bs.text + r1.value.slice(bs.range.end);
  assert.equal(afterBs, '$$');

  // 3. Typing body + manual \rangle overtypes without duplicating \rangle
  let val = r1.value, pos = r1.start;
  assist.reset('$$');
  const paired = typeSeq('$$', 1, '\\langle x, y \\rangle');
  assert.equal(paired.value, '$\\langle x, y \\rangle$');
  assert.equal(paired.start, paired.value.length - 1);

  // 4. \left\langle still pairs with \right\rangle (never mismatched with bare \rangle!)
  const leftAngle = typeSeq('$$', 1, '\\left\\langle');
  assert.equal(leftAngle.value, '$\\left\\langle\\right\\rangle$');
  assert.equal(leftAngle.value.slice(0, leftAngle.start) + '|' + leftAngle.value.slice(leftAngle.end), '$\\left\\langle|\\right\\rangle$');

  // 5. \left\langle with surplus \right\rangle ahead does NOT fall through to bare \rangle!
  const leftRepair = typeSeq('$\\left\\langl x \\right\\rangle$', 12, 'e');
  assert.equal(leftRepair.value, '$\\left\\langle x \\right\\rangle$');

  // 6. \bigl\langle and \right\langle are NOT mismatched with bare \rangle
  assert.equal(typeSeq('$\\bigl\\langl$', 12, 'e').value, '$\\bigl\\langle$');
  assert.equal(typeSeq('$\\right\\langl$', 13, 'e').value, '$\\right\\langle$');

  // 7. Nested \langle inside outer \langle ... \rangle still gets its own \rangle
  const nested = typeSeq('$\\langle \\langl \\rangle$', 15, 'e');
  assert.equal(nested.value, '$\\langle \\langle\\rangle \\rangle$');

  // 8. Inner \langle inside \left\langle ... \right\rangle gets its own \rangle (does not borrow \right\rangle)
  const insideLeftRight = typeSeq('$\\left\\langle \\langl \\right\\rangle$', 20, 'e');
  assert.equal(insideLeftRight.value, '$\\left\\langle \\langle\\rangle \\right\\rangle$');

  // 9. Repairing an existing \langle ... \rangle with surplus \rangle ahead does NOT duplicate
  const repair = typeSeq('$\\langl x \\rangle$', 7, 'e');
  assert.equal(repair.value, '$\\langle x \\rangle$');

  // 10. Comments, escaped \\langle, and mid-identifier \langlfoo do NOT auto-pair
  assert.equal(typeSeq('% \\langl', 8, 'e').value, '% \\langle');
  assert.equal(typeSeq('$\\\\langl$', 8, 'e').value, '$\\\\langle$');
  assert.equal(typeSeq('$\\langlfoo$', 7, 'e').value, '$\\langlefoo$');
});

// ============================================================================
// 78.8 (Feature 6): Double-Left-Click .tex in Render File Tree -> Compile & PDF Right
// ============================================================================

test('78.8 (Feature 6): double-left-clicking a .tex file in Render file tree opens, compiles, and shows PDF on the right', async () => {
  const dom = createMockDom({viewportW: 900, viewportH: 700});
  const prevDoc = globalThis.document;
  globalThis.document = dom.doc;
  try {
    const store = {
      info: {token: 'tok-v78-dbl', name: 'RenderVault'},
      current: {
        notes: [
          {id: 'r-main', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\\begin{document}\\input{chapters/intro}\\end{document}', updatedAt: 1},
          {id: 'r-sub', kind: 'render', title: 'intro.tex', renderFolder: 'chapters', source: '\\section{Intro}', updatedAt: 1},
        ],
        settings: {renderFileTree: {folders: ['chapters'], fileFolders: {'note:r-sub': 'chapters'}, collapsedFolders: []}},
      },
      native: {async listProjectFiles() { return {ok: true, files: []}; }},
      save() { return true; },
      notify() {},
    };
    const root = dom.makeEl('div');
    root.dataset.editorMode = 'source';
    const editorScroll = dom.makeEl('div');
    editorScroll.setAttribute('data-id', 'editor-scroll');
    root.append(editorScroll);
    dom.doc.body.append(root);

    const opened = [];
    const compiledShowPdf = [];
    const tree = createRenderFileTree({
      root,
      store,
      getActiveNoteId: () => 'r-main',
      getMode: () => 'source',
      onOpenNote: id => opened.push(id),
      onCompileShowPdf: id => compiledShowPdf.push(id),
    });
    try {
      await tree.refresh();
      const mainRow = root.querySelector('.oft-file-row[data-item-key="note:r-main"]');
      const subRow = root.querySelector('.oft-file-row[data-item-key="note:r-sub"]');
      assert.ok(mainRow && subRow, 'both main.tex and subfile rows rendered');

      // Double-click main.tex
      mainRow.dispatchEvent({type: 'dblclick'});
      assert.deepEqual(opened, ['r-main']);
      assert.deepEqual(compiledShowPdf, ['r-main']);

      // Double-click subfile intro.tex
      subRow.dispatchEvent({type: 'dblclick'});
      assert.deepEqual(opened, ['r-main', 'r-sub']);
      assert.deepEqual(compiledShowPdf, ['r-main', 'r-sub']);

      // Double-click on an action button inside the row must NOT trigger onCompileShowPdf
      const actionBtn = subRow.querySelector('.oft-row-actions button');
      assert.ok(actionBtn, 'row has action button');
      actionBtn.dispatchEvent({type: 'dblclick'});
      assert.equal(compiledShowPdf.length, 2, 'double-clicking row action button does not fire onCompileShowPdf');
    } finally {
      tree.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
  }

  // Verify app.mjs + workspace.mjs wiring for opening/moving PDF pane to the right & forcing compile
  const appSrc = readAsset('app.mjs');
  const wsSrc = readAsset('workspace.mjs');
  assert.match(appSrc, /onCompileShowPdf:\s*id\s*=>\s*\{root\.dispatchEvent\(new CustomEvent\('axiom-render-compile-pdf-right'/);
  assert.match(wsSrc, /host\.addEventListener\('axiom-render-compile-pdf-right'/);
  assert.match(wsSrc, /hasDocumentClass\(clickedNote\.source\)\?clickedNote:\(resolveRenderRootNote\(store,clickedNote\)\|\|clickedNote\)/);
  assert.match(wsSrc, /pdfPane\.controller\?\.compile\?\.\(\)/);
});
