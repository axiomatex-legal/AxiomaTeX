import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {
  createRenderProject,
  assignFileToRenderFolder,
  saveRenderProjectFile,
  registerRenderProjectAttachment,
  getRenderProjectAttachments,
  buildRenderProjectFileResources,
  buildRenderTreeTexResources,
  buildRenderTreeProjectAliases,
  createRenderFileTree,
} from '../app/src/main/assets/render-file-tree.mjs';
import {validTeXResourcePath} from '../app/src/main/assets/tex/resources.mjs';
import {BusyTexEngineAdapter} from '../app/src/main/assets/tex/busytex-engine.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {prepareNoteResources, invalidateNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {createTexyonLivePreview} from '../app/src/main/assets/texyon-live-preview.mjs';
import {sanitizePreambleForPdflatexFragments, tokenRequiresNonPdflatexEngine} from '../app/src/main/assets/compiler-config.mjs';
import {createBeamerDeck, parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck, verifyBeamerDeckNavigation, invalidateBeamerCompileCache} from '../app/src/main/assets/beamer-typesetter.mjs';
import {DeckSession} from '../app/src/main/assets/beamer-workspace.mjs';
import {createBeamerPreview} from '../app/src/main/assets/beamer-preview.mjs';
import {prepareResearchPreviewDocument, createResearchPreview} from '../app/src/main/assets/research-preview.mjs';
import {captureResearchContext} from '../app/src/main/assets/research-context.mjs';
import {PDFDocument} from '../app/src/main/assets/vendor/pdf-lib.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = (...segs) => fs.readFileSync(path.join(ASSETS, ...segs), 'utf8');
const {TexPackageManager} = require('../desktop/tex-packages.cjs');

const tex = String.raw;

async function withLocalFileFetch(fn) {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test: ' + url);
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
  }
}

function createMiniDom({stageW = 800, stageH = 500} = {}) {
  let sW = stageW;
  let sH = stageH;
  const createdCanvases = [];
  const docListeners = new Map();
  let doc;

  function makeClassList(el) {
    const set = new Set();
    return {
      add(...names) { for (const n of names) if (n) set.add(n); el._className = [...set].join(' '); },
      remove(...names) { for (const n of names) set.delete(n); el._className = [...set].join(' '); },
      toggle(n, force) {
        const next = force === undefined ? !set.has(n) : Boolean(force);
        if (next) set.add(n); else set.delete(n);
        el._className = [...set].join(' ');
        return next;
      },
      contains: n => set.has(n),
      _syncFromString(str) {
        set.clear();
        for (const p of String(str || '').split(/\s+/).filter(Boolean)) set.add(p);
      },
    };
  }

  function matchesSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (s.includes(',')) return s.split(',').some(part => matchesSelector(el, part));
    if (s === '*') return true;
    if (s.startsWith('.')) return el.classList.contains(s.slice(1));
    if (s.startsWith('#')) return el.id === s.slice(1);
    const attrM = s.match(/^([a-zA-Z0-9_-]*)\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
    if (attrM) {
      const [, tag, attr, val] = attrM;
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      const got = el.getAttribute(attr);
      return val === undefined ? got !== null : got === val;
    }
    return el.tagName === s.toUpperCase();
  }

  function makeEl(tag) {
    const props = {};
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      id: '',
      _className: '',
      get className() { return this._className; },
      set className(v) { this._className = String(v || ''); this.classList._syncFromString(this._className); },
      dataset: {},
      hidden: false,
      disabled: false,
      value: '',
      type: '',
      tabIndex: 0,
      draggable: false,
      files: [],
      title: '',
      textContent: '',
      _innerHTML: '',
      children,
      ownerDocument: null,
      parentNode: null,
      width: 0,
      height: 0,
      scrollTop: 0,
      scrollLeft: 0,
      get clientWidth() { return this.classList.contains('beamer-slide-stage') ? sW : 600; },
      get clientHeight() { return this.classList.contains('beamer-slide-stage') ? sH : 400; },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === doc.body || cur === doc.head || cur === doc.documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      style: {
        width: '',
        height: '',
        background: '',
        setProperty(k, v) { props[k] = String(v); },
        getPropertyValue(k) { return props[k] || ''; },
        removeProperty(k) { delete props[k]; },
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[camel] = String(v);
        }
      },
      getAttribute(k) {
        if (k === 'id' && this.id) return this.id;
        if (attrs.has(k)) return attrs.get(k);
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          if (camel in this.dataset) return String(this.dataset[camel]);
        }
        return null;
      },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (!n) continue;
          if (n._isFragment) {
            this.append(...n.children.splice(0));
            continue;
          }
          if (typeof n === 'string') { this.textContent += n; continue; }
          if (n.parentNode) n.parentNode.children = n.parentNode.children.filter(c => c !== n);
          n.parentNode = this;
          this.children.push(n);
        }
      },
      insertBefore(node, ref) {
        if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(c => c !== node);
        node.parentNode = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        return node;
      },
      replaceChildren(...nodes) {
        for (const c of this.children) c.parentNode = null;
        this.children.length = 0;
        this.append(...nodes);
      },
      remove() {
        if (this.parentNode) {
          const idx = this.parentNode.children.indexOf(this);
          if (idx >= 0) this.parentNode.children.splice(idx, 1);
          this.parentNode = null;
        }
      },
      contains(node) {
        let cur = node;
        while (cur) { if (cur === this) return true; cur = cur.parentNode; }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) { if (matchesSelector(cur, sel)) return cur; cur = cur.parentNode; }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const c of node.children) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(type, fn, opts) {
        if (opts?.signal?.aborted) return;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        opts?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn), {once: true});
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) {
        ev.target = ev.target || this;
        ev.currentTarget = this;
        ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
        ev.stopPropagation = ev.stopPropagation || (() => {});
        for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
        return !ev.defaultPrevented;
      },
      getBoundingClientRect: () => ({left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400}),
      scrollIntoView() {},
      focus() {},
      select() {},
      click() { this.onclick?.({stopPropagation() {}, preventDefault() {}, target: this}); },
    };
    el.classList = makeClassList(el);
    Object.defineProperty(el, 'innerHTML', {
      get() { return this._innerHTML; },
      set(html) {
        this._innerHTML = String(html || '');
        // Build minimal child elements for data-tree-panel markers used by createRenderFileTree
        if (this._innerHTML.includes('data-tree-panel=')) {
          for (const c of this.children) c.parentNode = null;
          this.children.length = 0;
          const panels = ['project-bar', 'inline-form', 'target-folder', 'tree-scroll', 'tree-root', 'upload-input'];
          for (const p of panels) {
            if (this._innerHTML.includes(`data-tree-panel="${p}"`)) {
              const child = makeEl(p === 'upload-input' ? 'input' : p === 'inline-form' ? 'form' : 'div');
              child.setAttribute('data-tree-panel', p);
              this.append(child);
            }
          }
          if (this._innerHTML.includes('oft-resizer')) {
            const res = makeEl('div');
            res.className = 'oft-resizer';
            this.append(res);
          }
        }
      },
    });
    if (el.tagName === 'CANVAS') {
      const ctx2d = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'measureText') return s => ({width: String(s).length * 6});
          if (prop === 'getTransform') return () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0});
          if (prop === 'getImageData') return (_x, _y, w, h) => ({data: new Uint8ClampedArray((w || 1) * (h || 1) * 4)});
          if (prop === 'createImageData') return (w, h) => ({data: new Uint8ClampedArray((w || 1) * (h || 1) * 4)});
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') return () => ({addColorStop() {}});
          if (prop === 'canvas') return el;
          return () => {};
        },
        set() { return true; },
      });
      el.getContext = () => ctx2d;
      createdCanvases.push(el);
    }
    el.ownerDocument = doc;
    return el;
  }

  const win = {
    devicePixelRatio: 1,
    requestAnimationFrame: fn => setTimeout(() => fn(performance.now()), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    matchMedia: () => ({matches: false}),
    getComputedStyle: () => ({paddingTop: '16px', getPropertyValue: () => ''}),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    IntersectionObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  };
  doc = {
    head: null,
    body: null,
    documentElement: null,
    defaultView: win,
    fullscreenElement: null,
    fonts: {status: 'loaded', ready: Promise.resolve()},
    createElement: tag => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createDocumentFragment: () => ({_isFragment: true, children: [], append(...xs) { this.children.push(...xs); }}),
    querySelector: sel => doc.head.querySelector(sel) || doc.body.querySelector(sel),
    querySelectorAll: sel => [...doc.head.querySelectorAll(sel), ...doc.body.querySelectorAll(sel)],
    getSelection: () => ({rangeCount: 0, isCollapsed: true, removeAllRanges() {}}),
    addEventListener(type, fn, opts) {
      if (opts?.signal?.aborted) return;
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
      opts?.signal?.addEventListener?.('abort', () => docListeners.get(type)?.delete(fn), {once: true});
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  doc.head = makeEl('head');
  doc.body = makeEl('body');
  doc.documentElement = makeEl('html');
  doc.documentElement.append(doc.head, doc.body);

  return {
    doc,
    win,
    makeEl,
    createdCanvases,
    setStageSize(w, h) { sW = w; sH = h; },
  };
}

// ============================================================================
// 84.1 (M-13) — Spaced Render folders & filenames in BusyTeX & TeXyoN + validTeXResourcePath
// ============================================================================

test('84.1 (M-13): spaced Render folders & filenames emit validTeXResourcePath-safe path + rawMountPath and mount dual paths in BusyTeX & TeXyoN', async () => {
  const store = {
    info: {token: 'tok-m13'},
    current: {notes: [], settings: {}},
    save() { return true; },
  };
  const proj = createRenderProject(store, {name: 'Paper', mainNoteId: 'main'});
  store.current.notes.push(
    {id: 'main', kind: 'render', renderProjectId: proj.id, title: 'main.tex', source: '\\documentclass{article}\\begin{document}\\input{1. Introduction/overview}\\end{document}'},
    {id: 'sub1', kind: 'render', renderProjectId: proj.id, title: 'overview.tex', renderFolder: '1. Introduction', source: 'Intro body.'},
    {id: 'sub2', kind: 'render', renderProjectId: proj.id, title: '2.1 notes.tex', source: 'Root spaced body.'},
  );
  assignFileToRenderFolder(store, 'note:sub1', '1. Introduction', {projectId: proj.id});
  saveRenderProjectFile(store, proj.id, {name: 'macros.sty', source: '\\newcommand{\\ok}{OK}'});
  assignFileToRenderFolder(store, 'project:macros.sty', '1. Introduction', {projectId: proj.id});

  const texRes = buildRenderTreeTexResources(store, 'main', {projectId: proj.id});
  const projRes = buildRenderProjectFileResources(store, proj.id).texResources;

  // Every res.path MUST pass PDFLaTeX validTeXResourcePath (no spaces!)
  for (const r of [...texRes, ...projRes]) {
    assert.equal(validTeXResourcePath(r.path), true, `res.path must remain validTeXResourcePath-safe: ${r.path}`);
  }
  const introSub = texRes.find(r => r.path === 'texmf/axiom-render/1._Introduction/overview.tex');
  assert.ok(introSub, 'Sanitized underscore path emitted for PDFLaTeX');
  assert.equal(introSub.rawMountPath, '1. Introduction/overview.tex', 'Spaced rawMountPath emitted for folder subfile');

  const spacedRoot = texRes.find(r => r.path === 'texmf/axiom-render/2.1_notes.tex');
  assert.ok(spacedRoot, 'Sanitized underscore path emitted for spaced root filename');
  assert.equal(spacedRoot.rawMountPath, '2.1 notes.tex', 'Spaced rawMountPath emitted for root filename');

  const spacedSty = projRes.find(r => r.path === 'texmf/axiom-render/1._Introduction/macros.sty');
  assert.ok(spacedSty);
  assert.equal(spacedSty.rawMountPath, '1. Introduction/macros.sty');

  // Legacy project aliases also emit rawMountPath for spaced folders
  const legacyStore = {
    info: {token: 'tok-leg'},
    current: {
      notes: [],
      settings: {renderFileTree: {folders: ['1. Introduction'], fileFolders: {'project:extra.sty': '1. Introduction'}}},
    },
  };
  const legacyAliases = buildRenderTreeProjectAliases(legacyStore, [{path: 'texmf/axiom-vault/extra.sty', bytes: new TextEncoder().encode('% extra')}]);
  assert.equal(legacyAliases.length, 1);
  assert.equal(validTeXResourcePath(legacyAliases[0].path), true);
  assert.equal(legacyAliases[0].rawMountPath, '1. Introduction/extra.sty');

  // BusyTeX mounts BOTH sanitized and spaced rawMountPath while rejecting unsafe rawMountPath
  const capturedBusyFiles = [];
  const prevWorker = globalThis.Worker;
  globalThis.Worker = class FakeWorker {
    postMessage(msg) {
      if (msg.cmd === 'init') queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      else if (msg.cmd === 'compile') {
        capturedBusyFiles.push(msg.files);
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), aux: '', log: 'ok'}}));
      }
    }
    terminate() {}
  };
  try {
    const busy = new BusyTexEngineAdapter({driver: 'xelatex', isolated: true, dataPackageUrl: 'file:///fake.data'});
    try {
      const evilRes = {path: 'texmf/axiom-render/safe.tex', rawMountPath: '../evil.tex', bytes: new TextEncoder().encode('x')};
      const res = await busy.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {
        texResources: [...texRes, ...projRes, evilRes],
      });
      assert.equal(res.status, 0);
      const paths = new Set(capturedBusyFiles[0].map(f => f.path));
      assert.ok(paths.has('1._Introduction/overview.tex'));
      assert.ok(paths.has('1. Introduction/overview.tex'), 'BusyTeX mounts spaced folder subfile');
      assert.ok(paths.has('2.1_notes.tex'));
      assert.ok(paths.has('2.1 notes.tex'), 'BusyTeX mounts spaced root filename');
      assert.ok(paths.has('1. Introduction/macros.sty'), 'BusyTeX mounts spaced folder project file');
      assert.equal(paths.has('../evil.tex'), false, 'BusyTeX rejects traversal rawMountPath');
    } finally {
      busy.close();
    }
  } finally {
    globalThis.Worker = prevWorker;
  }

  // TeXyoN mounts BOTH sanitized and spaced rawMountPath cleanly
  let capturedTexyonFiles = null;
  const ty = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile(projectFiles) {
        capturedTexyonFiles = projectFiles;
        return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: 'ok'};
      },
      async exportPdf() { return {pdf: new Uint8Array([37, 80, 68, 70]), elapsedMs: 1}; },
      async close() {},
    }),
  });
  try {
    const res = await ty.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {
      texResources: [...texRes, ...projRes, {path: 'texmf/axiom-render/bad.tex', rawMountPath: 'a:b.tex', bytes: new TextEncoder().encode('x')}],
    });
    assert.equal(res.status, 0);
    assert.equal(capturedTexyonFiles['1. Introduction/overview.tex'], capturedTexyonFiles['1._Introduction/overview.tex']);
    assert.equal(capturedTexyonFiles['2.1 notes.tex'], capturedTexyonFiles['2.1_notes.tex']);
    assert.equal(capturedTexyonFiles['1. Introduction/macros.sty'], capturedTexyonFiles['1._Introduction/macros.sty']);
    assert.equal('a:b.tex' in capturedTexyonFiles, false, 'TeXyoN rejects invalid colon rawMountPath');
  } finally {
    ty.close();
  }
});

// ============================================================================
// 84.2 (M-14) — Zero outbound HTTPS TL 2023 downloads for non-PDFLaTeX compilers
// ============================================================================

test('84.2 (M-14): TexPackageManager and note-resources block outbound TL 2023 HTTPS downloads for TeXyoN, XeLaTeX, and LuaLaTeX', async () => {
  const tempPkg = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v84-pkg-'));
  let fetchCalls = 0;
  try {
    const mgr = new TexPackageManager({
      root: tempPkg,
      builtInIndexPath: path.join(ASSETS, 'tex', 'tex-index.json'),
      fetchImpl: async url => {
        fetchCalls++;
        throw new Error('Unexpected outbound network request: ' + url);
      },
    });

    const tyEnsure = await mgr.ensurePackages(['tikz-cd'], {compiler: 'texyon'});
    assert.equal(fetchCalls, 0, 'TeXyoN must make zero outbound HTTPS requests');
    assert.equal(tyEnsure.ok, false);
    assert.equal(tyEnsure.requested[0].status, 'missing');
    assert.match(tyEnsure.requested[0].message, /TeXyoN.*offline pack/i);
    assert.match(tyEnsure.errors[0], /Project files/);

    for (const engine of ['xelatex', 'lualatex']) {
      const res = await mgr.ensurePackages(['definitelynotbundledpkg'], {compiler: engine});
      assert.equal(fetchCalls, 0, `${engine} must make zero outbound TL 2023 HTTPS requests`);
      assert.equal(res.ok, false);
      assert.equal(res.requested[0].status, 'missing');
      assert.match(res.requested[0].message, /TeX Live 2026 pack/);
    }

    const tyStatus = await mgr.status(['tikz-cd', 'amsmath', 'luacode'], {compiler: 'texyon'});
    assert.equal(fetchCalls, 0);
    assert.equal(tyStatus.requested.find(r => r.name === 'tikz-cd').status, 'missing');
    assert.equal(tyStatus.requested.find(r => r.name === 'amsmath').status, 'bundled');
    assert.equal(tyStatus.requested.find(r => r.name === 'luacode').status, 'unsupported');

    // Browser/non-native fallback in note-resources.mjs also reports offline guidance for non-PDFLaTeX
    invalidateNoteResources();
    const browserTy = await prepareNoteResources(['tikz-cd'], 'lmodern', {compiler: 'texyon', native: null});
    assert.equal(browserTy.packageResult.ok, false);
    assert.equal(browserTy.packageResult.requested.find(r => r.name === 'tikz-cd').status, 'missing');
    assert.match(browserTy.packageResult.errors[0], /TeXyoN.*offline pack/i);

    const browserXe = await prepareNoteResources(['definitelynotbundledpkg'], 'lmodern', {compiler: 'xelatex', native: null});
    assert.equal(browserXe.packageResult.ok, false);
    assert.match(browserXe.packageResult.errors[0], /TeX Live 2026 pack/);
    invalidateNoteResources();
  } finally {
    fs.rmSync(tempPkg, {recursive: true, force: true});
  }
});

// ============================================================================
// 84.3 (M-15) — In-flight continueTeXyoNTail cannot truncate a hydrated PDF
// ============================================================================

test('84.3 (M-15): late in-flight continueTeXyoNTail resolving after hydratePDFBytes cannot truncate records or leak bitmaps', async () => {
  const dom = createMiniDom();
  const container = dom.makeEl('div');
  const scrollRoot = dom.makeEl('div');
  scrollRoot.append(container);
  dom.doc.body.append(scrollRoot);

  let releaseTail = null;
  let staleBitmapClosed = false;
  let tailStarted = false;
  const tailEvents = [];

  class FakeTextLayer {
    constructor({container: c}) { this.container = c; this.textDivs = []; }
    async render() {}
    update() {}
    cancel() {}
  }

  const typesetter = {
    pdfjs: {TextLayer: FakeTextLayer},
    async rasterTeXyoNPages() { return {status: 0, rasters: []}; },
    continueTeXyoNTail() {
      tailStarted = true;
      return new Promise(resolve => {
        releaseTail = () => resolve({
          status: 0,
          result: {
            pageCount: 6,
            pageSizes: Array.from({length: 6}, () => [419.53, 595.28]),
            tailPending: true,
            rasters: [{index: 0, scale: 1, bitmap: {width: 100, height: 100, close() { staleBitmapClosed = true; }}}],
            changed: [0],
          },
        });
      });
    },
    async openPDF() {
      return {
        numPages: 10,
        async getPage() {
          return {
            getViewport: ({scale}) => ({width: 419.53 * scale, height: 595.28 * scale, scale}),
            async getTextContent() { return {items: [], styles: {}}; },
            async getOperatorList() { return {}; },
            commonObjs: {get: () => null},
            cleanup() {},
          };
        },
        async destroy() {},
      };
    },
  };

  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onTailProgress: info => tailEvents.push(info),
  });
  try {
    preview.applyPreview({
      slotKey: 'slot-1',
      compileToken: 1,
      pageCount: 6,
      pageSizes: Array.from({length: 6}, () => [419.53, 595.28]),
      tailPending: true,
      rasters: [],
      changed: [],
    }, 600, {noteId: 'n1', source: 'x'});
    assert.equal(preview.getPageCount(), 6);

    // Wait for the 24 ms tail timer to start continueTeXyoNTail() so it is actively in-flight
    await new Promise(r => setTimeout(r, 50));
    assert.equal(tailStarted, true, 'continueTeXyoNTail should be in-flight');

    // Now hydrate full 10-page PDF while continueTeXyoNTail(6 pages) is still pending
    const hydrated = await preview.hydratePDFBytes(new Uint8Array([37, 80, 68, 70]), {noteId: 'n1', source: 'x'});
    assert.equal(hydrated, true);
    assert.equal(preview.getPageCount(), 10, 'hydratePDFBytes grows preview to 10 pages');

    // Release the late stale 6-page tail response
    const eventsBefore = tailEvents.length;
    releaseTail();
    await new Promise(r => setTimeout(r, 30));

    assert.equal(preview.getPageCount(), 10, 'Stale continueTeXyoNTail must NOT truncate hydrated 10-page document back to 6');
    assert.equal(container.children.length, 10, 'DOM page wrappers remain 10');
    assert.equal(tailEvents.length, eventsBefore, 'Stale tail must NOT fire onTailProgress');
    assert.equal(staleBitmapClosed, true, 'Late stale tail ImageBitmap must be closed cleanly');
  } finally {
    preview.destroy();
  }
});

// ============================================================================
// 84.4 (M-16) — BusyTeX restores non-zero xdvipdfmx exit codes in both paths
// ============================================================================

test('84.4 (M-16): axiom-busytex-worker restores non-zero xdvipdfmx exit codes in installRawExitCodeGuard and runFastBusyTexCmd', () => {
  const workerSource = readAsset('tex', 'busytex', 'axiom-busytex-worker.js');
  const sandbox = {
    self: {},
    importScripts() {},
    Object, Array, Number, String, Boolean, RegExp, Error, Uint8Array, Set, Map, console,
  };
  sandbox.self = sandbox;
  vm.runInNewContext(workerSource, sandbox, {filename: 'axiom-busytex-worker.js'});

  // 1. installRawExitCodeGuard path
  {
    const logs = [];
    const pipeline = {
      _run_cmd(Module, _FS, cmd, _errs, _v, _lp, _bp, _ap, _bbl, _mh, logArr) {
        Module.callMainWithRedirects(cmd);
        logArr.push({cmd: cmd.join(' '), log: '', stdout: 'main.xdv -> main.pdf', stderr: 'xdvipdfmx:fatal: Cannot read image "bad.png"', exit_code: 0});
        return {exit_code: 0};
      },
    };
    sandbox.installRawExitCodeGuard(pipeline);
    const Module = {callMainWithRedirects: () => ({exit_code: 1})};
    const out = pipeline._run_cmd(Module, {}, ['xdvipdfmx', '-o', 'main.pdf', 'main.xdv'], [], false, '', '', '', '', null, logs);
    assert.equal(out.exit_code, 1, 'installRawExitCodeGuard must restore non-zero xdvipdfmx exit code');
    assert.equal(logs[0].exit_code, 1);
  }

  // 2. runFastBusyTexCmd path (non-empty stdout with no errorMessages match + fatal stderr)
  {
    const logs = [];
    const pipeline = {
      texmflog: '/tmp/texmf.log',
      missfontlog: '/tmp/missfont.log',
      remove() {},
      read_all_text() { return ''; },
    };
    const memHeader = new Uint8Array(64);
    const Module = {
      HEAPU8: new Uint8Array(128),
      callMainWithRedirects: () => ({
        exit_code: 1,
        stdout: 'main.xdv -> main.pdf\n[1]',
        stderr: 'xdvipdfmx:fatal: Invalid font metric',
      }),
    };
    const step = sandbox.runFastBusyTexCmd(pipeline, Module, {}, ['xdvipdfmx', '-o', 'main.pdf', 'main.xdv'], ['Fatal error'], 'main.log', 'main.blg', 'main.aux', 'main.bbl', memHeader, logs);
    assert.equal(step.exit_code, 1, 'runFastBusyTexCmd must restore non-zero xdvipdfmx exit code');
    assert.equal(logs[0].exit_code, 1);
  }

  // 3. Clean xdvipdfmx exit_code 0 remains 0
  {
    const logs = [];
    const pipeline = {texmflog: '', missfontlog: '', remove() {}, read_all_text() { return ''; }};
    const memHeader = new Uint8Array(32);
    const Module = {
      HEAPU8: new Uint8Array(64),
      callMainWithRedirects: () => ({exit_code: 0, stdout: 'main.xdv -> main.pdf', stderr: 'xdvipdfmx:warning: minor'}),
    };
    const step = sandbox.runFastBusyTexCmd(pipeline, Module, {}, ['xdvipdfmx', '-o', 'main.pdf', 'main.xdv'], ['Fatal error'], 'main.log', 'main.blg', 'main.aux', 'main.bbl', memHeader, logs);
    assert.equal(step.exit_code, 0);
  }
});

// ============================================================================
// 84.5 (M-17) — BusyTeX bibliography parity (filecontents, adaptive:false, Biber .bcf)
// ============================================================================

test('84.5 (M-17): BusyTeX passes bibtex:null dynamically, finishes 3 passes with adaptive:false + BibTeX, and flags Biber .bcf', async () => {
  // 1. BusyTexEngineAdapter passes bibtex: null even without a .bib resource in texResources
  const postedMsgs = [];
  const prevWorker = globalThis.Worker;
  globalThis.Worker = class FakeWorker {
    postMessage(msg) {
      if (msg.cmd === 'init') queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      else if (msg.cmd === 'compile') {
        postedMsgs.push(msg);
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), aux: '', log: 'ok'}}));
      }
    }
    terminate() {}
  };
  try {
    const busy = new BusyTexEngineAdapter({driver: 'xelatex', isolated: true, dataPackageUrl: 'file:///fake.data'});
    try {
      await busy.compile('\\begin{filecontents*}{refs.bib}\n@book{a,title={A}}\n\\end{filecontents*}\\documentclass{article}\\begin{document}\\cite{a}\\bibliography{refs}\\end{document}');
      assert.equal(postedMsgs[0].bibtex, null, 'BusyTexEngineAdapter must default bibtex to null (not false) when no .bib resource was pre-mounted');
      await busy.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {bibtex: false});
      assert.equal(postedMsgs[1].bibtex, false, 'Explicit options.bibtex=false is still honored');
    } finally {
      busy.close();
    }
  } finally {
    globalThis.Worker = prevWorker;
  }

  // 2. VM test of executeAdaptiveBusyTexCompile: adaptive:false + BibTeX & Biber .bcf
  const workerSource = readAsset('tex', 'busytex', 'axiom-busytex-worker.js');
  const sandbox = {
    self: {},
    importScripts() {},
    Object, Array, Number, String, Boolean, RegExp, Error, Uint8Array, Set, Map, console,
  };
  sandbox.self = sandbox;
  vm.runInNewContext(workerSource, sandbox, {filename: 'axiom-busytex-worker.js'});

  function makeFakeEnv(onRunCmd) {
    const memFiles = new Map();
    const resolveP = p => (p.startsWith('/') ? p : '/work/' + p).replace(/\/+/g, '/');
    const FS = {
      filesystems: {MEMFS: {}},
      analyzePath(p) {
        const key = resolveP(p);
        if (key === '/work') return {exists: true, object: {mount: {mountpoint: '/work'}}};
        return {exists: memFiles.has(key)};
      },
      unmount() { memFiles.clear(); },
      mount() {},
      chdir() {},
      writeFile(p, data) { memFiles.set(resolveP(p), data); },
      readFile(p) { return memFiles.get(resolveP(p)); },
      readdir() { return []; },
    };
    const PATH = {
      basename: p => String(p).split('/').pop(),
      dirname: p => { const parts = String(p).split('/'); parts.pop(); return parts.join('/') || '.'; },
      join: (...parts) => parts.filter(p => p && p !== '.').join('/').replace(/\/+/g, '/'),
    };
    const pipeline = {
      project_dir: '/work',
      texmflog: '/tmp/t.log',
      missfontlog: '/tmp/m.log',
      mem_header_size: 16,
      fmt: {xetex: '/fmt/xelatex.fmt', luahbtex: '/fmt/luahblatex.fmt'},
      error_messages_fatal: ['Fatal error'],
      error_messages_all: ['Fatal error'],
      mkdir_p() {},
      remove(_fs, p) { memFiles.delete(resolveP(p)); },
      read_all_text(_fs, p) {
        const val = memFiles.get(resolveP(p));
        return typeof val === 'string' ? val : '';
      },
      read_all_bytes(_fs, p) {
        const val = memFiles.get(resolveP(p));
        return val instanceof Uint8Array ? val : null;
      },
    };
    const Module = {
      FS,
      PATH,
      HEAPU8: new Uint8Array(64),
      callMainWithRedirects(cmd) { return onRunCmd(cmd, memFiles, resolveP); },
    };
    sandbox.self.axiomMemHeader = new Uint8Array(16);
    sandbox.self.axiomWorkerPoisoned = false;
    return {pipeline, Module};
  }

  // Case A: adaptive: false with BibTeX completes 3 TeX passes (pass 0 -> bibtex8 -> pass 1 -> pass 2)
  {
    const {pipeline, Module} = makeFakeEnv((cmd, memFiles, resolveP) => {
      if (cmd[0] === 'luahblatex') {
        memFiles.set(resolveP('main.aux'), '\\citation{a}\n\\bibdata{refs}\n');
        memFiles.set(resolveP('main.log'), 'Output written on main.pdf.');
        memFiles.set(resolveP('main.pdf'), new Uint8Array([37, 80, 68, 70, 45]));
        return {exit_code: 0, stdout: '', stderr: ''};
      }
      if (cmd[0] === 'bibtex8') {
        memFiles.set(resolveP('main.bbl'), '\\begin{thebibliography}{1}\\bibitem{a}A\\end{thebibliography}');
        return {exit_code: 0, stdout: '', stderr: ''};
      }
      return {exit_code: 0, stdout: '', stderr: ''};
    });
    const out = sandbox.executeAdaptiveBusyTexCompile(pipeline, Module, {
      driver: 'luahbtex_bibtex8',
      files: [{path: 'main.tex', contents: '\\documentclass{article}\\begin{document}\\cite{a}\\bibliography{refs}\\end{document}'}],
      mainTexPath: 'main.tex',
      bibtex: null,
      adaptive: false,
    });
    assert.equal(out.exit_code, 0);
    assert.equal(out.metrics.bibliographyRuns, 1);
    assert.equal(out.metrics.passes, 3, 'adaptive:false with BibTeX must run pass 0 -> bibtex8 -> pass 1 -> pass 2');
    assert.ok(out.pdf && out.pdf.byteLength > 0);
  }

  // Case B: Biber .bcf detected immediately after pass 0
  {
    const {pipeline, Module} = makeFakeEnv((cmd, memFiles, resolveP) => {
      if (cmd[0] === 'luahblatex') {
        memFiles.set(resolveP('main.bcf'), '<bcf:controlfile/>');
        memFiles.set(resolveP('main.log'), 'Package biblatex Info: Writing main.bcf');
        memFiles.set(resolveP('main.pdf'), new Uint8Array([37, 80, 68, 70, 45]));
        return {exit_code: 0, stdout: '', stderr: ''};
      }
      return {exit_code: 0, stdout: '', stderr: ''};
    });
    const out = sandbox.executeAdaptiveBusyTexCompile(pipeline, Module, {
      driver: 'luahbtex_bibtex8',
      files: [{path: 'main.tex', contents: '\\documentclass{article}\\usepackage{biblatex}\\begin{document}Hi\\end{document}'}],
      mainTexPath: 'main.tex',
      bibtex: null,
      adaptive: true,
    });
    assert.equal(out.exit_code, 2, 'Biber .bcf must abort with exit_code 2');
    assert.equal(out.pdf, null, 'Biber .bcf must not return a broken PDF');
    assert.equal(out.metrics.bibliographyRuns, 0);
    assert.match(sandbox.extractRawTexLog(out), /! Bibliography error: This document requests Biber/);
  }
});

// ============================================================================
// 84.6 (M-18) — TeXyoN bm.sty compatibility shim (adapter + custom override)
// ============================================================================

test('84.6 (M-18): TexyonEngineAdapter mounts amsbsy-backed bm.sty shim on demand while respecting custom user bm.sty', async () => {
  let captured = null;
  const ty = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile(projectFiles) {
        captured = projectFiles;
        return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: 'ok'};
      },
      async exportPdf() { return {pdf: new Uint8Array([37, 80, 68, 70]), elapsedMs: 1}; },
      async close() {},
    }),
  });
  try {
    // 1. \usepackage{amsmath,bm} mounts amsbsy-backed bm.sty shim defining \bm and \hm
    const res1 = await ty.compile('\\documentclass{article}\n\\usepackage{amsmath,bm}\n\\begin{document}\n$\\bm{\\alpha} + \\hm{x}$\n\\end{document}\n');
    assert.equal(res1.status, 0);
    assert.equal(typeof captured['bm.sty'], 'string', 'bm.sty compatibility shim mounted');
    assert.match(captured['bm.sty'], /\\RequirePackage\{amsbsy\}/);
    assert.match(captured['bm.sty'], /\\providecommand\{\\bm\}\[1\]\{\\boldsymbol\{#1\}\}/);
    assert.match(captured['bm.sty'], /\\providecommand\{\\hm\}\[1\]\{\\boldsymbol\{#1\}\}/);

    // 2. Document without \usepackage{bm} does NOT mount bm.sty
    const res2 = await ty.compile('\\documentclass{article}\n% \\usepackage{bm}\n\\begin{document}\nPlain.\n\\end{document}\n');
    assert.equal(res2.status, 0);
    assert.equal('bm.sty' in captured, false, 'Commented \\usepackage{bm} must not mount bm.sty');

    // 3. User-provided Project file bm.sty is NEVER overwritten by the shim
    const customBm = '\\ProvidesPackage{bm}\n\\newcommand{\\bm}[1]{\\mathbf{#1}} % USER CUSTOM\n';
    const res3 = await ty.compile('\\documentclass{article}\n\\usepackage{bm}\n\\begin{document}\n$\\bm{x}$\n\\end{document}\n', {
      texResources: [{path: 'texmf/axiom-vault/bm.sty', bytes: new TextEncoder().encode(customBm)}],
    });
    assert.equal(res3.status, 0);
    assert.equal(captured['bm.sty'], customBm, 'Custom user bm.sty must take precedence over built-in shim');
  } finally {
    ty.close();
  }
});

// ============================================================================
// 84.7 (M-19) — Expanded CJK, fontspec & babel font stripping in compiler-config.mjs
// ============================================================================

test('84.7 (M-19): sanitizePreambleForPdflatexFragments strips CJK/fontspec/babel font macros cleanly while preserving math macros and comments', () => {
  const preamble = [
    '\\usepackage{xeCJK}',
    '\\usepackage{luatexja-fontspec}',
    '\\usepackage{fontspec,amsmath}',
    '\\defaultCJKfontfeatures+{AutoFakeBold=2}',
    '\\xeCJKsetup{CJKspace=true}',
    '\\ltjsetparameter{jacharrange={-2}}',
    '\\setCJKmainfont[BoldFont=SimHei]{SimSun}[ItalicFont=KaiTi]',
    '\\setCJKsansfont{Noto Sans CJK SC}',
    '\\setCJKmonofont{Noto Sans Mono CJK SC}',
    '\\setCJKmathfont{Noto Serif CJK SC}',
    '\\setCJKfamilyfont{song}[AutoFakeBold=2]{SimSun}',
    '\\setCJKfallbackfamilyfont{\\CJKrmdefault}{Noto Serif CJK SC}',
    '\\newCJKfontfamily[heiti]\\heiti{SimHei}',
    '\\setmainjfont[Scale=0.95]{Harano Aji Mincho}',
    '\\setsansjfont{Harano Aji Gothic}',
    '\\setmonojfont{Harano Aji Gothic}',
    '\\newjfontfamily\\myjfont{Harano Aji Mincho}',
    '\\newjfontface\\myjface{Harano Aji Gothic}',
    '\\newfontface\\displayface[Scale=1.2]{TeX Gyre Pagella}',
    '\\renewfontfamily\\myfam{TeX Gyre Heros}',
    '\\providefontface{\\altface}{TeX Gyre Termes}',
    '\\babelfont[english]{rm}[Scale=1.0]{Latin Modern Roman}',
    '\\setmathrm{TeX Gyre Pagella}',
    '\\setmathsf{TeX Gyre Heros}',
    '\\setmathtt{TeX Gyre Cursor}',
    '\\setboldmathrm{TeX Gyre Pagella Bold}',
    '% \\setCJKmainfont{KeptInComment}',
    '\\newcommand{\\RR}{\\mathbb{R}}',
    '\\DeclareMathOperator{\\Tr}{Tr}',
  ].join('\n');

  const out = sanitizePreambleForPdflatexFragments(preamble);
  assert.match(out, /\\usepackage\{amsmath\}/, 'Non-Unicode package in mixed list is preserved');
  assert.match(out, /\\newcommand\{\\RR\}\{\\mathbb\{R\}\}/, 'User \\newcommand is preserved');
  assert.match(out, /\\DeclareMathOperator\{\\Tr\}\{Tr\}/, 'User \\DeclareMathOperator is preserved');
  assert.match(out, /% \\setCJKmainfont\{KeptInComment\}/, 'Commented font macro stays intact');

  for (const leaked of [
    'xeCJK', 'luatexja-fontspec', 'fontspec', 'defaultCJKfontfeatures', 'xeCJKsetup', 'ltjsetparameter',
    'setCJKmainfont', 'setCJKsansfont', 'setCJKmonofont', 'setCJKmathfont', 'setCJKfamilyfont', 'setCJKfallbackfamilyfont',
    'newCJKfontfamily', 'setmainjfont', 'setsansjfont', 'setmonojfont', 'newjfontfamily', 'newjfontface',
    'newfontface', 'renewfontfamily', 'providefontface', 'babelfont', 'setmathrm', 'setmathsf', 'setmathtt', 'setboldmathrm',
    'SimSun', 'Harano Aji', 'Latin Modern Roman', 'displayface', 'myfam', 'altface',
  ]) {
    // Exclude the intentionally preserved comment line when checking stripped macros
    const uncommentedOut = out.replace(/^%.*$/gm, '');
    assert.equal(uncommentedOut.includes(leaked), false, `Expected "${leaked}" to be stripped from sanitized preamble, got:\n${uncommentedOut}`);
  }

  // tokenRequiresNonPdflatexEngine detects newly added Unicode/CJK font commands
  assert.equal(tokenRequiresNonPdflatexEngine('\\setCJKmainfont{SimSun}'), true);
  assert.equal(tokenRequiresNonPdflatexEngine('\\setmainjfont{Mincho}'), true);
  assert.equal(tokenRequiresNonPdflatexEngine('\\newfontface\\f{Pagella}'), true);
  assert.equal(tokenRequiresNonPdflatexEngine('\\babelfont{rm}{Termes}'), true);
  assert.equal(tokenRequiresNonPdflatexEngine('$x^2 + y^2$'), false);
});

// ============================================================================
// 84.8 (M-20) — Beamer cache per-frameIds navigation map & DeckSession reuse
// ============================================================================

test('84.8 (M-20): beamerDeckCache isolates verified navigation per frameIds and DeckSession.compile reuses cached verified navigation', async () => {
  await withLocalFileFetch(async () => {
  invalidateBeamerCompileCache();
  const deckA = createBeamerDeck({title: 'Shared Deck'});
  // Create Deck B with identical normalized TeX content but distinct frame IDs
  const deckB = structuredClone(deckA);
  deckB.id = 'deck-b-id';
  const origIds = parseBeamerDeck(deckA.source, deckA.beamer).frames.map(f => f.id);
  const altIds = origIds.map((_, i) => `frame-bbbbbbbb-${i}`);
  for (let i = 0; i < origIds.length; i++) {
    deckB.source = deckB.source.replaceAll(origIds[i], altIds[i]);
  }
  if (deckB.beamer) {
    let bJson = JSON.stringify(deckB.beamer);
    for (let i = 0; i < origIds.length; i++) bJson = bJson.replaceAll(origIds[i], altIds[i]);
    deckB.beamer = JSON.parse(bJson);
  }

  const fakePdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);
  let docCalls = 0;
  let verifyCalls = 0;
  const fakeRenderer = {
    async document(_src, opts) {
      docCalls++;
      return {status: 0, pdf: fakePdf, aux: '', log: origIds.map((id, i) => `AXIOMATEX-SLIDE:${i + 1}:${id}`).join('\n'), navigation: null, metrics: {passes: 1}};
    },
    async verifyNavigation(marked, plainResult) {
      verifyCalls++;
      const frames = marked.sourceMap?.frames;
      const frameIds = Array.isArray(frames) ? frames.map(f => f.id) : Object.keys(frames || {});
      return {...plainResult, status: 0, navigation: {frames: frameIds, verifiedBy: verifyCalls}, navigationError: ''};
    },
  };

  // 1. Compile Deck A -> cache miss -> verify Deck A navigation
  const resA1 = await compileBeamerDeck(fakeRenderer, deckA, {includeNavigation: false});
  assert.equal(docCalls, 1);
  assert.equal(resA1.navigation, null);
  const verA = await verifyBeamerDeckNavigation(fakeRenderer, resA1);
  assert.deepEqual(verA.navigation.frames, origIds);

  // 2. Compile Deck B (same normalized plain source, different frame IDs) -> hits PDF cache, MUST NOT inherit Deck A's navigation!
  const resB1 = await compileBeamerDeck(fakeRenderer, deckB, {includeNavigation: false});
  assert.equal(docCalls, 1, 'Deck B shares cached PDF bytes');
  assert.equal(resB1.cached, true);
  assert.equal(resB1.navigation, null, 'Deck B must NOT inherit Deck A navigation');
  const verB = await verifyBeamerDeckNavigation(fakeRenderer, resB1);
  assert.deepEqual(verB.navigation.frames, altIds);

  // 3. Re-compile Deck A -> MUST STILL return Deck A's own navigation (zero cross-contamination from Deck B!)
  const resA2 = await compileBeamerDeck(fakeRenderer, deckA, {includeNavigation: false});
  assert.equal(resA2.cached, true);
  assert.deepEqual(resA2.navigation?.frames, origIds, 'Deck A cached navigation must remain uncorrupted by Deck B');

  // 4. Re-compile Deck B -> returns Deck B's cached navigation immediately
  const resB2 = await compileBeamerDeck(fakeRenderer, deckB, {includeNavigation: false});
  assert.deepEqual(resB2.navigation?.frames, altIds, 'Deck B cached navigation must be stored independently');

  // 5. DeckSession.compile reuses cached verified navigation with pendingNavigation=false and zero extra verifyNavigation!
  const store = {
    info: {token: 'tok-m20'},
    current: {notes: [deckA], activeId: deckA.id, settings: {preamble: ''}},
    attachments: new Map(),
    filesFor: async () => ({}),
    save() { return true; },
    subscribe: () => () => {},
  };
  const session = new DeckSession({store, noteId: deckA.id});
  session.setViewVisible('preview', true);
  session.renderer = {...fakeRenderer, load: async () => {}, destroy() {}};
  const verifyBefore = verifyCalls;
  try {
    const out = await session.compile(false);
    assert.ok(out, 'DeckSession.compile returned cached result');
    assert.equal(out.pendingNavigation, false, 'DeckSession.compile must NOT mark cached verified navigation as pending');
    assert.deepEqual(out.navigation?.frames, origIds, 'DeckSession.compile must reuse cached verified navigation');
    assert.equal(session.status, 'Slides are up to date');
    assert.equal(session._navTarget, null, 'No background navigation target should be queued');
    assert.equal(verifyCalls, verifyBefore, 'Zero redundant verifyNavigation calls');
  } finally {
    session.destroy({save: false});
  }
  });
});

// ============================================================================
// 84.9 (M-21) — beamer-preview zeroes replaced/cleared canvases & refreshes stale page-1 prefetch
// ============================================================================

test('84.9 (M-21): createBeamerPreview zeroes replaced/cleared active canvases and re-prefetches stale pageNumber-1 after resize', async () => {
  await withLocalFileFetch(async () => {
  // Build a real 3-page PDF using bundled pdf-lib so real pdf.mjs parses and renders pages cleanly
  const pdfDoc = await PDFDocument.create();
  for (let i = 1; i <= 3; i++) {
    const p = pdfDoc.addPage([362.83, 272.13]);
    p.drawText(`Slide ${i}`, {x: 40, y: 150, size: 18});
  }
  const pdfBytes = await pdfDoc.save();

  const dom = createMiniDom({stageW: 800, stageH: 500});
  const prevDoc = globalThis.document, prevWin = globalThis.window, prevRO = globalThis.ResizeObserver, prevCS = globalThis.getComputedStyle;
  const prevDM = globalThis.DOMMatrix, prevID = globalThis.ImageData, prevP2 = globalThis.Path2D;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  globalThis.ResizeObserver = dom.win.ResizeObserver;
  globalThis.getComputedStyle = dom.win.getComputedStyle;
  if (!globalThis.DOMMatrix) {
    globalThis.DOMMatrix = class MiniDOMMatrix {
      constructor(init = [1, 0, 0, 1, 0, 0]) {
        const arr = Array.isArray(init) ? init : [1, 0, 0, 1, 0, 0];
        this.a = arr[0] ?? 1; this.b = arr[1] ?? 0; this.c = arr[2] ?? 0;
        this.d = arr[3] ?? 1; this.e = arr[4] ?? 0; this.f = arr[5] ?? 0;
      }
      multiply() { return new MiniDOMMatrix(); }
      inverse() { return new MiniDOMMatrix(); }
      scale() { return new MiniDOMMatrix(); }
      translate() { return new MiniDOMMatrix(); }
    };
  }
  if (!globalThis.ImageData) {
    globalThis.ImageData = class MiniImageData {
      constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
    };
  }
  if (!globalThis.Path2D) {
    globalThis.Path2D = class MiniPath2D { addPath() {} moveTo() {} lineTo() {} rect() {} closePath() {} };
  }

  try {
    const previewErrors = [];
    const listeners = new Set();
    const deck = createBeamerDeck({title: 'Preview Cache Test'});
    const store = {
      info: {token: 'tok-m21'},
      current: {notes: [deck], activeId: deck.id, settings: {}},
      save() { return true; },
    };
    const session = {
      noteId: deck.id,
      note: deck,
      page: 2,
      selectedId: 'f2',
      signature: 'sig-1',
      status: 'Slides are up to date',
      busy: false,
      error: '',
      warning: '',
      parsed: {frames: [{id: 'f1', index: 0, title: 'S1', body: ''}, {id: 'f2', index: 1, title: 'S2', body: ''}, {id: 'f3', index: 2, title: 'S3', body: ''}], editable: true, diagnostics: []},
      result: {pdf: pdfBytes, source: deck.source, signature: 'sig-1', pageFrames: ['f1', 'f2', 'f3'], navigation: null, navigationError: ''},
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      emit(ev) { for (const fn of listeners) fn(ev); },
      schedule() {},
      compile() {},
      flushEditors: () => true,
      select() {},
      getRehearsal: () => ({
        subscribe: () => () => {},
        destroy() {},
        getState: () => ({open: false, pinned: false, preparing: false}),
        isOpen: () => false,
        isPinned: () => false,
        isPreparing: () => false,
        setPaneVisible() {},
        pageDisplayed() {},
        handleSourceEvent() {},
        onPresenting() {},
        flush() {},
      }),
    };

    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const preview = createBeamerPreview({root, session, store, onError: msg => previewErrors.push(msg)});
    try {
      // Wait for initial open(page 2) + adjacent prerenders (pages 3 and 1)
      for (let i = 0; i < 60 && (!preview.isReady() || dom.createdCanvases.length < 3); i++) {
        await new Promise(r => setTimeout(r, 25));
      }
      assert.equal(preview.isReady(), true, `Initial slide 2 painted (errors: ${previewErrors.join('; ')})`);
      assert.equal(preview.getPage(), 2);
      const stage = root.querySelector('.beamer-slide-stage');
      const initialStageCanvas = stage.querySelector('canvas');
      assert.ok(initialStageCanvas && initialStageCanvas.width > 0 && initialStageCanvas.height > 0);

      // Wait briefly for adjacent prefetch (page 3 & page 1) to populate
      await new Promise(r => setTimeout(r, 120));
      const countBeforeResize = dom.createdCanvases.length;
      assert.ok(countBeforeResize >= 3, `Expected active + adjacent prerendered canvases (>=3), got ${countBeforeResize}`);

      // Resize stage width 800 -> 1000 and trigger re-render via goTo(2) after marking display not-ready via setZoom/resize
      // Here we change stage size & call setZoom slightly or emit resize via setZoom(1.1) -> then resize directly with fresh width:
      // Test A: pure stage resize (slideCache NOT cleared) -> stale page 2 replaced & zeroed, AND stale page 1 re-prefetched!
      dom.setStageSize(1000, 600);
      await preview.goTo(3); // navigates to page 3 at new width 1000
      await preview.goTo(2); // re-renders page 2 at new width 1000 (replacing old 800-width page 2 canvas)
      await new Promise(r => setTimeout(r, 160)); // allow adjacent prerender of page 3 & stale page 1!

      assert.equal(initialStageCanvas.width, 0, 'Replaced initial 800-width page 2 canvas MUST be zeroed (no bitmap leak)');
      assert.equal(initialStageCanvas.height, 0);

      // Verify page 1 (pageNumber - 1) was re-prerendered at the new width (live non-zero canvas exists for page 1)
      const activeNonZero = dom.createdCanvases.filter(c => c.width > 0 && c.height > 0);
      assert.ok(activeNonZero.length <= 3, `At most 3 live cached canvases (prev/curr/next), got ${activeNonZero.length}`);
      const page1Canvases = dom.createdCanvases.filter(c => c.parentNode?.dataset?.page === '1');
      assert.ok(page1Canvases.length >= 2, 'Stale pageNumber-1 must be re-prerendered after width change');
      assert.equal(page1Canvases[0].width, 0, 'Replaced stale page 1 canvas must be zeroed');
      assert.ok(page1Canvases.at(-1).width > 0, 'Freshly re-prerendered page 1 canvas stays warm');

      // Test B: setVisible(false) empties slideCache while keeping stage canvas; destroy() must still zero stage canvas!
      const liveStageCanvas = stage.querySelector('canvas');
      assert.ok(liveStageCanvas && liveStageCanvas.width > 0);
      preview.setVisible(false);
      preview.destroy();
      assert.equal(liveStageCanvas.width, 0, 'destroy() must zero stage canvas even after setVisible(false) emptied slideCache');
      assert.equal(liveStageCanvas.height, 0);
    } finally {
      preview.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.ResizeObserver = prevRO;
    globalThis.getComputedStyle = prevCS;
    if (prevDM === undefined) delete globalThis.DOMMatrix; else globalThis.DOMMatrix = prevDM;
    if (prevID === undefined) delete globalThis.ImageData; else globalThis.ImageData = prevID;
    if (prevP2 === undefined) delete globalThis.Path2D; else globalThis.Path2D = prevP2;
  }
  });
});

// ============================================================================
// 84.10 (M-22) — Research Preview Render isolation, subfiles, aliases & multi-compiler
// ============================================================================

test('84.10 (M-22): research-preview supports isolated Render projects, subfiles, figure aliases, and per-note compilers', async () => {
  const dom = createMiniDom();
  const prevDoc = globalThis.document;
  globalThis.document = dom.doc;
  try {
    const store = {
      info: {token: 'tok-m22'},
      current: {notes: [], settings: {preamble: ''}},
      attachments: new Map([['attachments/fig-a.png', {path: 'attachments/fig-a.png'}]]),
      filesFor: async () => ({'attachments/fig-a.png': new Uint8Array([137, 80, 78, 71])}),
      save() { return true; },
    };
    const proj = createRenderProject(store, {name: 'Thesis', mainNoteId: 'r-main'});
    store.current.notes.push(
      {
        id: 'r-main',
        kind: 'render',
        renderProjectId: proj.id,
        compiler: 'xelatex',
        title: 'main.tex',
        source: '\\documentclass{article}\n\\usepackage{custompkg}\n\\begin{document}\n\\input{chapters/intro}\n\\includegraphics{figures/plot.png}\n\\end{document}\n',
      },
      {
        id: 'r-sub',
        kind: 'render',
        renderProjectId: proj.id,
        title: 'intro.tex',
        renderFolder: 'chapters',
        source: 'Original subfile text.',
      },
    );
    assignFileToRenderFolder(store, 'note:r-sub', 'chapters', {projectId: proj.id});
    saveRenderProjectFile(store, proj.id, {name: 'custompkg.sty', source: '\\ProvidesPackage{custompkg}\n\\newcommand{\\mytag}{ISO}\n'});
    registerRenderProjectAttachment(store, proj.id, 'attachments/fig-a.png', {folder: 'figures', displayName: 'plot.png'});

    // 1. prepareResearchPreviewDocument resolves Render subfile -> root note + compiler + projectId
    const targetCtx = captureResearchContext(store.current, {noteId: 'r-sub'}, store.info.token);
    const subCandidate = {...store.current.notes[1], source: 'PROPOSED SUBFILE EDIT \\mytag'};
    const prep = prepareResearchPreviewDocument({store, note: subCandidate});
    assert.equal(prep.compileTargetNote.id, 'r-main', 'Render subfile resolves to project root note');
    assert.equal(prep.compiler, 'xelatex', 'Inherits root Render note compiler');
    assert.equal(prep.renderProjectId, proj.id);
    assert.match(prep.document, /\\input\{chapters\/intro\}/, 'Compiles root document rather than bare subfile');
    assert.equal(store.current.notes[1].source, 'Original subfile text.', 'Never mutates saved vault note');

    // 2. createResearchPreview compiles isolated Render subfile with lazyEngine, isolated .sty, sourceOverrides, figure aliases & compiler:'xelatex'
    const calls = {ctorOpts: null, docArgs: null, loadCount: 0, pagesCalled: false};
    const previewer = createResearchPreview({
      store,
      createTypesetter(opts) {
        calls.ctorOpts = opts;
        return {
          async load() { calls.loadCount++; },
          async document(latex, docOpts) {
            calls.docArgs = {latex, docOpts};
            return {status: 0, pdf: new Uint8Array([37, 80, 68, 70]), log: 'ok'};
          },
          async pages() {
            calls.pagesCalled = true;
            return dom.makeEl('div');
          },
          destroy() {},
        };
      },
    });
    const container = dom.makeEl('div');
    dom.doc.body.append(container);

    const out = await previewer.preview({
      context: targetCtx,
      source: 'PROPOSED SUBFILE EDIT \\mytag',
      preamble: '',
      container,
    });
    assert.equal(out.ok, true, out.error);
    assert.equal(calls.ctorOpts.lazyEngine, true, 'Non-PDFLaTeX compiler must construct Typesetter with lazyEngine:true');
    assert.equal(calls.loadCount, 1);
    assert.equal(calls.docArgs.docOpts.compiler, 'xelatex', 'Passes per-note compiler to renderer.document');
    assert.equal(calls.docArgs.docOpts.includeNavigation, false);
    assert.equal(calls.docArgs.docOpts.fileAliases?.['figures/plot.png'], 'attachments/fig-a.png', 'Resolves custom-folder figure aliases');
    const mountedPaths = calls.docArgs.docOpts.texResources.map(r => r.path);
    assert.ok(mountedPaths.includes('texmf/axiom-vault/custompkg.sty'), 'Mounts isolated Render project .sty');
    const subEntry = calls.docArgs.docOpts.texResources.find(r => r.path === 'texmf/axiom-render/chapters/intro.tex');
    assert.ok(subEntry, 'Mounts Render subfile resource');
    assert.match(Buffer.from(subEntry.base64, 'base64').toString('utf8'), /PROPOSED SUBFILE EDIT/, 'Uses proposed subfile sourceOverrides without mutating vault');
    assert.equal(store.current.notes[1].source, 'Original subfile text.');
    assert.equal(calls.pagesCalled, true);

    // 3. missingDataPack / -253 breaks immediately (no 7x retry loop)
    let attempts = 0;
    const missingPreviewer = createResearchPreview({
      store,
      createTypesetter() {
        return {
          async load() {},
          async document() {
            attempts++;
            return {status: -253, missingDataPack: true, pdf: null, log: 'Download TeX Live 2026 data pack.'};
          },
          destroy() {},
        };
      },
    });
    const resMissing = await missingPreviewer.preview({context: targetCtx, source: 'edit', preamble: '', container});
    assert.equal(resMissing.ok, false);
    assert.equal(attempts, 1, 'missingDataPack must break immediately on first attempt');
    previewer.dispose();
    missingPreviewer.dispose();
  } finally {
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 84.11 (M-23) — Deleted managed PDFs do not stick as ghost entries in Render projects
// ============================================================================

test('84.11 (M-23): getRenderProjectAttachments omits deleted managed PDFs while preserving live PDFs, PNGs, and Undo restoration', () => {
  const store = {
    info: {token: 'tok-m23'},
    current: {
      notes: [
        {id: 'live-pdf', kind: 'pdf', title: 'Reference Paper', pdfDocument: {fileName: 'ReferencePaper.pdf'}},
      ],
      settings: {},
    },
    save() { return true; },
  };
  const proj = createRenderProject(store, {name: 'Paper', mainNoteId: 'main'});
  store.current.notes.push({
    id: 'main',
    kind: 'render',
    renderProjectId: proj.id,
    title: 'main.tex',
    source: '\\documentclass{article}\\begin{document}\\includegraphics{attachments/embed-deleted123.pdf}\\end{document}',
  });
  registerRenderProjectAttachment(store, proj.id, 'attachments/embed-deleted123.pdf', {folder: 'figures'});
  registerRenderProjectAttachment(store, proj.id, 'attachments/embed-live-pdf.pdf', {folder: 'figures'});
  registerRenderProjectAttachment(store, proj.id, 'attachments/fig1.png', {folder: 'figures'});

  const atts1 = getRenderProjectAttachments(store, proj.id);
  const paths1 = atts1.map(a => a.path);
  assert.equal(paths1.includes('attachments/embed-deleted123.pdf'), false, 'Deleted managed PDF must NOT appear as a ghost entry');
  assert.ok(paths1.includes('attachments/embed-live-pdf.pdf'), 'Live managed PDF remains visible');
  assert.equal(atts1.find(a => a.path === 'attachments/embed-live-pdf.pdf')?.name, 'ReferencePaper.pdf');
  assert.ok(paths1.includes('attachments/fig1.png'), 'Normal PNG attachment remains visible');

  // Simulate Undo deletion restoring the managed PDF note -> reappears cleanly!
  store.current.notes.push({id: 'deleted123', kind: 'pdf', title: 'Restored PDF', pdfDocument: {fileName: 'Restored.pdf'}});
  const atts2 = getRenderProjectAttachments(store, proj.id);
  const restored = atts2.find(a => a.path === 'attachments/embed-deleted123.pdf');
  assert.ok(restored, 'Undo deletion restores managed PDF into Render project attachments');
  assert.equal(restored.name, 'Restored.pdf');
});

// ============================================================================
// 84.12 (M-24) — Async OS drop & await refresh context guards in createRenderFileTree
// ============================================================================

test('84.12 (M-24): createRenderFileTree aborts async OS drops & refresh continuations across vault switch, project switch, and destroy', async () => {
  const dom = createMiniDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;

  try {
    const store = {
      info: {token: 'vault-A'},
      current: {notes: [], settings: {}},
      attachments: new Map(),
      save() { return true; },
      notify() {},
    };
    const projA = createRenderProject(store, {name: 'Project A', mainNoteId: 'a-main'});
    const projB = createRenderProject(store, {name: 'Project B', mainNoteId: 'b-main'});
    store.current.notes.push(
      {id: 'a-main', kind: 'render', renderProjectId: projA.id, title: 'a-main.tex', source: '\\documentclass{article}\\begin{document}A\\end{document}'},
      {id: 'b-main', kind: 'render', renderProjectId: projB.id, title: 'b-main.tex', source: '\\documentclass{article}\\begin{document}B\\end{document}'},
    );

    let activeNoteId = 'a-main';
    let openCalls = 0;
    let compileCalls = 0;
    const toasts = [];
    const root = dom.makeEl('div');
    const editorScroll = dom.makeEl('div');
    editorScroll.setAttribute('data-id', 'editor-scroll');
    root.append(editorScroll);
    dom.doc.body.append(root);

    const tree = createRenderFileTree({
      root,
      store,
      getActiveNoteId: () => activeNoteId,
      getMode: () => 'source',
      onOpenNote: () => { openCalls++; },
      onCompile: () => { compileCalls++; },
      onToast: msg => { toasts.push(msg); },
    });
    await tree.refresh();

    const treeScroll = root.querySelector('[data-tree-panel="tree-scroll"]');
    assert.ok(treeScroll);

    // Case 1: Async OS drop (webkitGetAsEntry) resolves AFTER switching Render projects (Project A -> Project B)
    let deliverFile1 = null;
    const makeAsyncDropTransfer = (fileName, getFilePromise) => ({
      types: ['Files'],
      files: [],
      items: [{
        kind: 'file',
        webkitGetAsEntry: () => ({
          isFile: true,
          isDirectory: false,
          name: fileName,
          file(cb) { getFilePromise().then(cb); },
        }),
      }],
    });

    const notesBefore = store.current.notes.length;
    treeScroll.dispatchEvent({
      type: 'drop',
      dataTransfer: makeAsyncDropTransfer('late-a.tex', () => new Promise(r => { deliverFile1 = r; })),
    });
    // Switch active Render project to Project B while OS directory/file read is in-flight
    activeNoteId = 'b-main';
    deliverFile1({name: 'late-a.tex', size: 20, text: async () => 'Late text'});
    await new Promise(r => setTimeout(r, 30));

    assert.equal(store.current.notes.length, notesBefore, 'Project switch during extractDroppedEntries must prevent importing into wrong project');
    assert.equal(openCalls, 0);
    assert.equal(compileCalls, 0);
    assert.equal(toasts.length, 0);

    // Case 2: Multi-file drop where file 1 succeeds and file 2's file.text() resolves AFTER switching projects -> rolls back file 1 cleanly!
    activeNoteId = 'a-main';
    await tree.refresh();
    let deliverText2 = null;
    treeScroll.dispatchEvent({
      type: 'drop',
      dataTransfer: {
        types: ['Files'],
        items: [],
        files: [
          {name: 'part1.tex', size: 12, text: async () => 'Part 1 text.'},
          {name: 'part2.tex', size: 12, text: () => new Promise(r => { deliverText2 = r; })},
        ],
      },
    });
    await new Promise(r => setTimeout(r, 20));
    assert.ok(deliverText2, 'File 2 text read should be in-flight after file 1');
    // Switch to Project B mid-batch!
    activeNoteId = 'b-main';
    deliverText2('Part 2 text.');
    await new Promise(r => setTimeout(r, 30));
    assert.equal(store.current.notes.length, notesBefore, 'Mid-batch project switch must roll back uncommitted file 1 note');
    assert.equal(openCalls, 0);
    assert.equal(compileCalls, 0);

    // Case 3: Vault switch mid-drop (store.info.token changes) -> zero mutations, zero callbacks
    activeNoteId = 'a-main';
    await tree.refresh();
    let deliverFile3 = null;
    treeScroll.dispatchEvent({
      type: 'drop',
      dataTransfer: makeAsyncDropTransfer('vault-a.tex', () => new Promise(r => { deliverFile3 = r; })),
    });
    store.info.token = 'vault-B';
    deliverFile3({name: 'vault-a.tex', size: 12, text: async () => 'Vault A text'});
    await new Promise(r => setTimeout(r, 30));
    assert.equal(store.current.notes.length, notesBefore, 'Vault switch during extractDroppedEntries must abort import');
    assert.equal(openCalls, 0);
    assert.equal(compileCalls, 0);

    // Case 4: destroy() mid-drop -> zero mutations, zero callbacks
    store.info.token = 'vault-A';
    let deliverFile4 = null;
    treeScroll.dispatchEvent({
      type: 'drop',
      dataTransfer: makeAsyncDropTransfer('disposed.tex', () => new Promise(r => { deliverFile4 = r; })),
    });
    tree.destroy();
    deliverFile4({name: 'disposed.tex', size: 12, text: async () => 'Disposed text'});
    await new Promise(r => setTimeout(r, 30));
    assert.equal(store.current.notes.length, notesBefore, 'destroy() during extractDroppedEntries must abort import');
    assert.equal(openCalls, 0);
    assert.equal(compileCalls, 0);
    assert.equal(toasts.length, 0);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
