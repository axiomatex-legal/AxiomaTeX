import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createGraphBuilder, graphFromNotes } from '../app/src/main/assets/core.mjs';
import { GraphView } from '../app/src/main/assets/graph.mjs';
import { createTexyonLivePreview } from '../app/src/main/assets/texyon-live-preview.mjs';
import { createPagedPDFPreview } from '../app/src/main/assets/paged-pdf-preview.mjs';
import { TexyonEngineAdapter } from '../app/src/main/assets/tex/texyon-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = rel => fs.readFileSync(path.join(ASSETS, rel), 'utf8');

function listTarEntries(tarGzPath) {
  const buf = zlib.gunzipSync(fs.readFileSync(tarGzPath));
  const entries = new Set();
  let off = 0;
  while (off + 512 <= buf.length) {
    const hdr = buf.subarray(off, off + 512);
    if (hdr.every(b => b === 0)) break;
    const nameRaw = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefixRaw = hdr.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeOct = hdr.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = sizeOct ? parseInt(sizeOct, 8) : 0;
    const full = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw;
    if (full) entries.add(full.replace(/^\.\//, ''));
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function makeLightDom() {
  const makeEl = tag => {
    const attrs = new Map();
    const props = new Map();
    const classes = new Set();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      dataset: {},
      hidden: false,
      children,
      childNodes: children,
      ownerDocument: null,
      parentNode: null,
      parentElement: null,
      width: 0,
      height: 0,
      clientWidth: 640,
      clientHeight: 748,
      scrollTop: 0,
      scrollLeft: 0,
      offsetTop: 0,
      _textContent: '',
      _replaceCalls: [],
      _draws: [],
      style: {
        width: '',
        height: '',
        background: '',
        left: '',
        top: '',
        display: '',
        setProperty(k, v) { props.set(k, String(v)); },
        getPropertyValue(k) { return props.get(k) || ''; },
        removeProperty(k) { props.delete(k); },
      },
      classList: {
        add(...cs) { for (const c of cs) if (c) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
        contains(c) { return classes.has(c); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      get textContent() { return this._textContent; },
      set textContent(v) { this._textContent = String(v ?? ''); },
      setAttribute(k, v) {
        const str = String(v);
        attrs.set(k, str);
        if (k === 'class') this.className = str;
        if (k.startsWith('data-')) {
          const prop = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[prop] = str;
        }
      },
      getAttribute(k) {
        if (k === 'class') return this.className;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) { return k === 'class' ? classes.size > 0 : attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (!n) continue;
          if (n.nodeType === 11) {
            for (const c of [...n.children]) this.append(c);
            continue;
          }
          if (n.parentNode && n.remove) n.remove();
          n.parentNode = el;
          n.parentElement = el;
          children.push(n);
        }
      },
      appendChild(n) { this.append(n); return n; },
      replaceChildren(...nodes) {
        for (const c of children) { c.parentNode = null; c.parentElement = null; }
        children.length = 0;
        el.append(...nodes);
        el._replaceCalls.push(children.length);
      },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.children;
        const idx = arr.indexOf(this);
        if (idx >= 0) arr.splice(idx, 1);
        this.parentNode = null;
        this.parentElement = null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      getBoundingClientRect() {
        const w = parseFloat(this.style.width) || this.clientWidth || 640;
        const h = parseFloat(this.style.height) || this.clientHeight || 748;
        const idx = Number(this.dataset.page) || 0;
        const top = idx > 0 ? (idx - 1) * (h + 12) - (scrollRoot?.scrollTop || 0) : 0;
        return { left: 0, top, right: w, bottom: top + h, width: w, height: h };
      },
      scrollIntoView() {
        const idx = Number(this.dataset.page) || 1;
        const h = parseFloat(this.style.height) || 820;
        if (scrollRoot) scrollRoot.scrollTop = Math.max(0, (idx - 1) * (h + 12));
      },
      getContext() {
        return {
          clearRect() {},
          drawImage(bm) { el._draws.push(bm); },
        };
      },
    };
    return el;
  };
  let scrollRoot = null;
  const win = {
    devicePixelRatio: 1,
    requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    IntersectionObserver: null,
  };
  const headEl = makeEl('head');
  const doc = {
    defaultView: win,
    head: headEl,
    documentElement: headEl,
    fonts: { status: 'loaded', ready: Promise.resolve() },
    getSelection: () => null,
    createElement(tag) { const el = makeEl(tag); el.ownerDocument = doc; return el; },
    createElementNS(_ns, tag) { const el = makeEl(tag); el.ownerDocument = doc; return el; },
    createDocumentFragment() {
      const frag = makeEl('#fragment');
      frag.nodeType = 11;
      frag.ownerDocument = doc;
      return frag;
    },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  scrollRoot = doc.createElement('div');
  const container = doc.createElement('div');
  scrollRoot.append(container);
  return { doc, win, scrollRoot, container };
}

// ============================================================================
// 96.1 — Item 1: core.mjs preserves Beamer & Render node kinds
// ============================================================================

test('96.1 (Item 1): createGraphBuilder and graphFromNotes preserve beamer & render node kinds alongside pdf & annotation', () => {
  const vault = [
    { id: 'n1', title: 'Ordinary Note', source: '[[Deck One]] [[Paper Main]] [[Source Paper]] [[Ann One]]' },
    { id: 'a1', title: 'Ann One', kind: 'annotation', pdfAnnotation: { documentId: 'p1' }, source: '' },
    { id: 'p1', title: 'Source Paper', kind: 'pdf', source: '' },
    { id: 'b1', title: 'Deck One', kind: 'beamer', source: '\\begin{frame}[[Ordinary Note]]\\end{frame}' },
    { id: 'r1', title: 'Paper Main', kind: 'render', source: '\\section{Intro} [[Deck One]]' },
  ];
  const builder = createGraphBuilder();
  const graph = builder.update(vault);
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  assert.equal(byId.get('n1').kind, undefined, 'Ordinary note omits kind');
  assert.equal(byId.get('a1').kind, 'annotation');
  assert.equal(byId.get('p1').kind, 'pdf');
  assert.equal(byId.get('b1').kind, 'beamer');
  assert.equal(byId.get('r1').kind, 'render');
  assert.deepEqual(graph, graphFromNotes(vault));
  assert.strictEqual(builder.update(structuredClone(vault)), graph, 'Stable vault keeps memoized graph identity');

  // Changing note.kind must invalidate graph cache and reflect new kind
  vault[4].kind = undefined;
  const updated = builder.update(vault);
  assert.notStrictEqual(updated, graph);
  assert.equal(updated.nodes.find(n => n.id === 'r1').kind, undefined);
});

// ============================================================================
// 96.2 — Item 1: GraphView renders Beamer slide & Render hexagon in normal & >=4000 direct modes
// ============================================================================

test('96.2 (Item 1): GraphView renders distinct Beamer & Render SVG paths, details, inspector labels, aria-labels, direct mode & revert, and keeps focusNode PDF-only', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc, win } = makeLightDom();
  doc.head.appendChild = node => doc.head.append(node);
  globalThis.document = doc;
  globalThis.window = win;
  try {
    const mount = doc.createElement('div');
    mount.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 });
    const view = new GraphView(mount, { onOpen: () => {} });
    try {
      view.setData({
        nodes: [
          { id: 'n1', title: 'Regular Note', missing: false },
          { id: 'a1', title: 'Margin Note', kind: 'annotation', missing: false },
          { id: 'p1', title: 'Reference PDF', kind: 'pdf', missing: false },
          { id: 'b1', title: 'Seminar Slides', kind: 'beamer', missing: false },
          { id: 'r1', title: 'Main Paper', kind: 'render', missing: false },
          { id: 'm1', title: 'Ghost Link', missing: true },
        ],
        edges: [
          { source: 'a1', target: 'p1', kind: 'pdf-origin' },
          { source: 'b1', target: 'n1' },
          { source: 'r1', target: 'b1' },
        ],
      });

      const nPart = view._nodeParts.get('n1');
      const aPart = view._nodeParts.get('a1');
      const pPart = view._nodeParts.get('p1');
      const bPart = view._nodeParts.get('b1');
      const rPart = view._nodeParts.get('r1');

      // Core elements & classes
      assert.equal(nPart.core.tagName, 'CIRCLE');
      assert.equal(aPart.core.tagName, 'PATH');
      assert.equal(aPart.fold, null);
      assert.ok(aPart.group.classList.contains('ag-annotation'));

      assert.equal(pPart.core.tagName, 'PATH');
      assert.ok(pPart.fold, 'PDF keeps fold detail path');
      assert.ok(pPart.group.classList.contains('ag-pdf'));

      assert.equal(bPart.core.tagName, 'PATH');
      assert.equal(bPart.core.getAttribute('d'), 'M-10 -7 H10 V7 H-10 Z');
      assert.ok(bPart.fold, 'Beamer renders centered play triangle detail path');
      assert.equal(bPart.fold.getAttribute('d'), 'M-2.5 -3.4 L4 0 L-2.5 3.4 Z');
      assert.ok(bPart.group.classList.contains('ag-beamer'));

      assert.equal(rPart.core.tagName, 'PATH');
      assert.equal(rPart.core.getAttribute('d'), 'M0 -10 L8.7 -5 V5 L0 10 L-8.7 5 V-5 Z');
      assert.ok(rPart.fold, 'Render renders centered <> code chevron detail path');
      assert.equal(rPart.fold.getAttribute('d'), 'M-2.2 -2.6 L-4.8 0 L-2.2 2.6 M2.2 -2.6 L4.8 0 L2.2 2.6');
      assert.ok(rPart.group.classList.contains('ag-render'));

      // Node radii
      for (const id of ['a1', 'p1', 'b1', 'r1']) {
        assert.equal(view._nodeRadius(view.nodeById.get(id)), 10, `${id} radius is 10`);
      }

      // aria-label strings
      assert.match(bPart.group.getAttribute('aria-label') || '', /open Beamer presentation/);
      assert.match(rPart.group.getAttribute('aria-label') || '', /open Render document/);

      // Inspector kindText labels
      view.width = 800;
      view.height = 600;
      view._positionInspector('b1');
      assert.equal(view._inspKind.textContent, 'Beamer');
      view._positionInspector('r1');
      assert.equal(view._inspKind.textContent, 'Render');

      // focusNode remains strictly PDF-only (preserves v53 contract)
      assert.equal(view.focusNode('b1'), false);
      assert.equal(view.focusNode('r1'), false);
      assert.equal(view.focusNode('p1'), true);
      view.clearFocus();

      // Direct-coordinate mode (>=4000 nodes path) & revert back to transform mode
      const savedNodes = view.nodes;
      view.positions.set('b1', { x: 120, y: 80, vx: 0, vy: 0 });
      view.positions.set('r1', { x: 200, y: 150, vx: 0, vy: 0 });
      view.nodes = { length: 4000 };
      view._drawNode('b1');
      assert.equal(bPart.directCoordinates, true);
      assert.equal(bPart.group.getAttribute('transform'), null);
      assert.equal(bPart.core.getAttribute('d'), 'M110 73 H130 V87 H110 Z');
      assert.equal(bPart.fold.getAttribute('d'), 'M117.5 76.6 L124 80 L117.5 83.4 Z');

      view._drawNode('r1');
      assert.equal(rPart.directCoordinates, true);
      assert.equal(rPart.core.getAttribute('d'), 'M200 140 L208.7 145 V155 L200 160 L191.3 155 V145 Z');
      assert.equal(rPart.fold.getAttribute('d'), 'M197.8 147.4 L195.2 150 L197.8 152.6 M202.2 147.4 L204.8 150 L202.2 152.6');

      // Revert from direct back to transform mode must restore local (0,0) paths!
      view.nodes = savedNodes;
      view._drawNode('b1');
      assert.equal(bPart.directCoordinates, false);
      assert.equal(bPart.core.getAttribute('d'), 'M-10 -7 H10 V7 H-10 Z');
      assert.equal(bPart.fold.getAttribute('d'), 'M-2.5 -3.4 L4 0 L-2.5 3.4 Z');
      assert.equal(bPart.group.getAttribute('transform'), 'translate(120.00 80.00)');

      view._drawNode('r1');
      assert.equal(rPart.directCoordinates, false);
      assert.equal(rPart.core.getAttribute('d'), 'M0 -10 L8.7 -5 V5 L0 10 L-8.7 5 V-5 Z');
      assert.equal(rPart.fold.getAttribute('d'), 'M-2.2 -2.6 L-4.8 0 L-2.2 2.6 M2.2 -2.6 L4.8 0 L2.2 2.6');
    } finally {
      view.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

// ============================================================================
// 96.3 — Item 1: appearance.css specificity ordering, legend SVGs & dynamic graph-count
// ============================================================================

test('96.3 (Item 1): appearance.css, graph.mjs, workspace.mjs & pdf-workspace.css wire all 5 Concept Map symbols with intact specificity', () => {
  const appearanceCss = readAsset('appearance.css');
  const idxNth = appearanceCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node:nth-of-type(3n):where(:not(.ag-annotation):not(.ag-pdf)) .ag-core{');
  const idxPdf = appearanceCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.ag-pdf .ag-core{');
  const idxBeamer = appearanceCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.ag-beamer .ag-core{');
  const idxRender = appearanceCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.ag-render .ag-core{');
  const idxMissing = appearanceCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.is-missing .ag-core{');
  const idxActive = appearanceCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.is-active .ag-core{');
  assert.ok(idxNth > 0 && idxPdf > idxNth, 'Existing :nth-of-type(3n) and .ag-pdf rules preserved');
  assert.ok(idxBeamer > idxPdf && idxRender > idxBeamer, '.ag-beamer & .ag-render follow .ag-pdf');
  assert.ok(idxMissing > idxRender && idxActive > idxMissing, '.is-missing and .is-active stay after .ag-beamer/.ag-render');

  const graphSrc = readAsset('graph.mjs');
  assert.match(graphSrc, /\.axiom-graph \.ag-node\.ag-beamer \.ag-core/);
  assert.match(graphSrc, /\.axiom-graph \.ag-node\.ag-render \.ag-core/);
  assert.match(graphSrc, /\.axiom-graph \.ag-document-fold[^}]*stroke-linecap:round/);

  const wsSrc = readAsset('workspace.mjs');
  assert.match(wsSrc, /legend\.className='graph-kind-legend';legend\.innerHTML=[\s\S]*?>Note<\/span>[\s\S]*?>Annotation Note<\/span>[\s\S]*?>PDF<\/span>[\s\S]*?>Beamer<\/span>[\s\S]*?>Render<\/span>/);
  assert.match(wsSrc, /if\(beamerCount\)countParts\.push\(`\$\{beamerCount\} Beamer`\)/);
  assert.match(wsSrc, /if\(renderCount\)countParts\.push\(`\$\{renderCount\} Render`\)/);

  const pdfWsCss = readAsset('pdf-workspace.css');
  assert.match(pdfWsCss, /\.graph-kind-legend svg\{width:14px;height:14px;/);
  assert.match(pdfWsCss, /\.graph-kind-legend svg \.graph-legend-detail\{fill:none;stroke:var\(--paper\);/);
});

// ============================================================================
// 96.4 — Item 2: texyon-live-preview.mjs deferred shrink & scroll-preserving fresh mount
// ============================================================================

test('96.4 (Item 2): texyon-live-preview.mjs defers shrink while tailPending=true and restores scroll/page in single-swap fresh mount', async () => {
  const { container, scrollRoot } = makeLightDom();
  const released = [];
  const pageChanges = [];
  let continueRes = null;
  const typesetter = {
    async renderTeXyoNPages() { return { rasters: [] }; },
    async continueTeXyoNTail() { return continueRes; },
    async openPDF() { return { numPages: 0, async destroy() {} }; },
    pdfjs: {},
  };

  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onPageRelease: num => released.push(num),
    onPageChange: (cur, total) => pageChanges.push([cur, total]),
  });

  // 1. Fresh mount with initialScrollTop + single atomic replaceChildren (never empty!)
  const sizes10 = Array.from({ length: 10 }, () => [419.53, 595.28]);
  const mountedOk = preview.applyPreview(
    { slotKey: 'slot-1', compileToken: 1, pageCount: 10, pageSizes: sizes10, changed: [], rasters: [], tailPending: false },
    600,
    { noteId: 'n1', source: 'v1' },
    { viewMode: 'continuous-width', initialPage: 7, initialScrollTop: 5200, initialScrollLeft: 18 },
  );
  assert.equal(mountedOk, true);
  assert.deepEqual(container._replaceCalls, [10], 'Fresh mount swaps all 10 page wrappers in ONE replaceChildren call (never 0)');
  assert.equal(scrollRoot.scrollTop, 5200, 'Fresh mount restores exact initialScrollTop');
  assert.equal(scrollRoot.scrollLeft, 18, 'Fresh mount restores exact initialScrollLeft');
  assert.equal(preview.getPageCount(), 10);

  // 2. Partial incremental update (tailPending: true, pageCount: 3) MUST NOT shrink 10 -> 3!
  preview.applyPreview(
    { slotKey: 'slot-1', compileToken: 2, pageCount: 3, pageSizes: sizes10.slice(0, 3), changed: [0, 1, 2], rasters: [], tailPending: true },
    600,
    { noteId: 'n1', source: 'v2' },
    { viewMode: 'continuous-width' },
  );
  assert.equal(preview.getPageCount(), 10, 'Partial tailPending pass must preserve existing 10 wrappers');
  assert.equal(released.length, 0, 'Zero pages released during tailPending partial pass');
  assert.equal(scrollRoot.scrollTop, 5200, 'scrollTop stays locked during partial pass');

  // 3. Intermediate tail chunk with tailPending: true (pageCount: 6) still does NOT shrink!
  continueRes = { result: { pageCount: 6, pageSizes: sizes10.slice(0, 6), tailPending: true, rasters: [], changed: [] } };
  await new Promise(r => setTimeout(r, 45));
  assert.equal(preview.getPageCount(), 10, 'Intermediate tailPending=true chunk must not shrink wrappers');
  assert.equal(released.length, 0);

  // 4. Authoritative final tail chunk (tailPending: false, pageCount: 8) shrinks 10 -> 8 cleanly!
  continueRes = { result: { pageCount: 8, pageSizes: sizes10.slice(0, 8), tailPending: false, rasters: [], changed: [] } };
  await new Promise(r => setTimeout(r, 45));
  assert.equal(preview.getPageCount(), 8, 'Final tailPending=false chunk shrinks 10 -> 8');
  assert.deepEqual(released, [10, 9], 'Trailing pages 10 and 9 released cleanly');

  // 5. Fresh mount in single-page mode honors initialPage immediately!
  preview.cancel();
  pageChanges.length = 0;
  preview.applyPreview(
    { slotKey: 'slot-2', compileToken: 3, pageCount: 5, pageSizes: sizes10.slice(0, 5), changed: [], rasters: [], tailPending: false },
    600,
    { noteId: 'n1', source: 'v3' },
    { viewMode: 'single-page', viewportHeight: 748, zoom: 1, initialPage: 4 },
  );
  assert.equal(preview.getCurrentPage(), 4, 'Fresh single-page mount starts on initialPage=4');
  assert.deepEqual(pageChanges.at(-1), [4, 5]);
  preview.destroy();
});

// ============================================================================
// 96.5 — Item 2: paged-pdf-preview.mjs onBeforeCommit & initialScrollTop handoff
// ============================================================================

test('96.5 (Item 2): paged-pdf-preview.mjs invokes onBeforeCommit synchronously at commit and preserves exact initialScrollTop', async () => {
  const { container, scrollRoot } = makeLightDom();
  const events = [];
  const fakePage = {
    getViewport: ({ scale }) => ({ width: 419.53 * scale, height: 595.28 * scale, scale }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }),
    getTextContent: async () => ({ items: [], styles: {} }),
    cleanup() {},
  };
  const typesetter = {
    async openPDF() {
      events.push('openPDF');
      return { numPages: 12, async getPage() { return fakePage; }, async destroy() {} };
    },
    pdfjs: {
      TextLayer: class {
        constructor() { this.textDivs = []; }
        async render() {}
        cancel() {}
      },
    },
  };

  const paged = createPagedPDFPreview({
    typesetter,
    container,
    scrollRoot,
    onDocument: () => events.push('onDocument'),
  });
  const ok = await paged.show(new Uint8Array([1, 2, 3]), 600, {
    viewMode: 'continuous-width',
    initialPage: 9,
    initialScrollTop: 7544,
    initialScrollLeft: 24,
    onBeforeCommit: () => events.push('onBeforeCommit'),
    context: { noteId: 'n1' },
  });
  assert.equal(ok, true);
  assert.deepEqual(events, ['openPDF', 'onBeforeCommit', 'onDocument'], 'onBeforeCommit runs AFTER openPDF/pre-render and immediately BEFORE onDocument + DOM swap');
  assert.equal(scrollRoot.scrollTop, 7544, 'Exact continuous-width initialScrollTop restored on handoff');
  assert.equal(scrollRoot.scrollLeft, 24, 'Exact continuous-width initialScrollLeft restored on handoff');
  assert.equal(paged.getPageCount(), 12);
  paged.destroy();
});

// ============================================================================
// 96.6 — Item 2: app.mjs primary scroll-reset root-cause & secondary guard contracts
// ============================================================================

test('96.6 (Item 2): app.mjs prevents texyonSiblingPdf full-doc fall-through, deduplicates cancelTeXyoN, preserves eviction DOM & repairs Sibling PDF fast-path', () => {
  const appSrc = readAsset('app.mjs');
  // Primary root cause: texyonSiblingPdf declaration, Live fragment skipRefs:false, and early return before docRenderer.document
  assert.match(appSrc, /const texyonSiblingPdf=!isFrame&&compiler==='texyon'&&mode!=='pdf'&&hasSiblingPDFPane\(vaultToken,compileTargetNote\.id\);/);
  assert.match(appSrc, /if\(!\(texyonSiblingPdf&&effectiveFragmentsOnly\)\)status\('working',workingText\);/);
  assert.match(appSrc, /if\(paneVisible&&effectiveFragmentsOnly&&\(!autoOn\|\|texyonSiblingPdf\)\)await renderFragmentBatch\(getLiveAux\?\.\(\)\|\|latestLiveAux,\{skipRefs:false\}\);/);
  assert.match(appSrc, /if\(effectiveFragmentsOnly&&!force&&\(!autoOn\|\|texyonSiblingPdf\|\|\(mode==='live'&&!needsPDFNavigation\(vaultToken,compileTargetNote\.id\)\)\)\)\{/);

  // Deduplicate cancelTeXyoN on rapid bursts & do not reuse cancelling export promise
  assert.match(appSrc, /if\(texyonExportPromise&&!texyonExportPromise\.cancelRequested&&texyonExportPromise\.slotKey===previewSnapshot\.slotKey/);
  assert.match(appSrc, /if\(texyonExportPromise&&!texyonExportPromise\.forced&&!texyonExportPromise\.cancelRequested&&texyonExportPromise\.slotKey\)\{\s*texyonExportPromise\.cancelRequested=true;\s*renderer\.cancelTeXyoN\(texyonExportPromise\.slotKey\);/);

  // Eviction recovery preserves mounted TeXyoN DOM instead of calling texyonPreview.cancel()
  assert.match(appSrc, /if\(compiler==='texyon'&&!latestTexyonUnsupported&&!latestTexyonPreview&&texyonPreview\?\.isMounted\(\)\)\{\s*const width=pdfRenderWidth\(\);\s*texyonPreview\.rescale\(width,previewOpts\);/);

  // Zero-blank escalation: no premature texyonPreview?.cancel() before exportTeXyoNPDF; paintPDF passes onBeforeCommit + initialScrollTop
  assert.doesNotMatch(appSrc, /unsupportedPages\|\|0\)>0&&!result\.pdf\)\{\s*latestTexyonUnsupported=true;\s*latestTexyonPreview=null;\s*texyonPreview\?\.cancel\(\);/);
  assert.match(appSrc, /onBeforeCommit:\(\)=>\{if\(texyonPreview\?\.isMounted\(\)\)texyonPreview\.cancel\(\);\}/);

  // pagedPDF -> texyonPreview handoff captures scroll state BEFORE pagedPDF.cancel()
  assert.match(appSrc, /if\(!texyonPreview\.isMounted\(\)&&pagedPDF\?\.getPageCount\?\.\(\)>0\)\{\s*handoffOpts=\{\.\.\.(?:handoffOpts|previewOpts),initialPage:pagedPDF\.getCurrentPage\(\),initialScrollTop:\$\('editor-scroll'\)\.scrollTop,initialScrollLeft:\$\('editor-scroll'\)\.scrollLeft\};/);

  // Sibling PDF fast-path empty callouts ref reuse
  assert.match(appSrc, /const emptyCallouts=Array\.isArray\(note\.callouts\)&&note\.callouts\.length===0\?note\.callouts:\[\];/);
  assert.match(appSrc, /const calloutsUnchanged=curNote\.callouts===observedNoteCalloutsRef\|\|\(!curNote\.callouts\?\.length&&!observedNoteCalloutsRef\?\.length\);/);
});

// ============================================================================
// 96.7 — Item 3: texyon-engine.mjs CM/AMS NFSS font shapes & real texyon-pack.tar.gz audit
// ============================================================================

test('96.7 (Item 3): axiomatex-texyon-fonts.tex maps all CM/AMS math & title shapes strictly to bundled texyon-pack.tar.gz assets with zero-newline SyncTeX parity', async () => {
  let capturedFiles = null;
  const adapter = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile(projectFiles) {
        capturedFiles = projectFiles;
        return { outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: 'ok' };
      },
      async exportPdf() { return { pdf: new Uint8Array([37, 80, 68, 70, 45]), elapsedMs: 1 }; },
      async close() {},
    }),
  });

  const inputTex = [
    '\\documentclass[12pt]{extarticle}',
    '\\usepackage{amsmath,amssymb,amsfonts}',
    '\\begin{document}',
    '{\\Large\\bfseries Energy $E = mc^2$ and $\\mathbb{R}^n$}',
    '\\end{document}',
    '',
  ].join('\n');

  try {
    const res = await adapter.compile(inputTex);
    assert.equal(res.status, 0);
  } finally {
    adapter.close();
  }

  assert.ok(capturedFiles && typeof capturedFiles['axiomatex-texyon-fonts.tex'] === 'string');
  const mainTex = capturedFiles['main.tex'];
  const fontTex = capturedFiles['axiomatex-texyon-fonts.tex'];

  // Exact line-count parity for SyncTeX & compiler diagnostics
  assert.equal(mainTex.split('\n').length, inputTex.split('\n').length, 'Zero-newline \\input preserves exact main.tex line numbers');
  assert.ok(mainTex.includes('\\input{axiomatex-texyon-fonts.tex}\\begin{document}'));

  // Required CM/AMS families covered
  for (const needle of [
    '\\DeclareFontShape{OT1}{cmr}{m}{n}',
    '\\DeclareFontShape{OT1}{cmr}{bx}{n}',
    '\\DeclareFontShape{OML}{cmm}{m}{it}',
    '\\DeclareFontShape{OML}{cmm}{b}{it}',
    '\\DeclareFontShape{OMS}{cmsy}{m}{n}',
    '\\DeclareFontShape{OMS}{cmsy}{b}{n}',
    '\\DeclareFontShape{OMX}{cmex}{m}{n}',
    '\\DeclareFontShape{OT1}{cmss}{m}{n}',
    '\\DeclareFontShape{OT1}{cmtt}{m}{n}',
    '\\DeclareFontShape{U}{euf}{m}{n}',
    '\\DeclareFontShape{U}{msb}{m}{n}',
  ]) {
    assert.ok(fontTex.includes(needle), `Missing required font shape declaration: ${needle}`);
  }

  // Must NOT redeclare \DeclareFontFamily on preloaded CM math families (preserves \skewchar!)
  for (const forbidden of [
    '\\DeclareFontFamily{OT1}{cmr}',
    '\\DeclareFontFamily{OML}{cmm}',
    '\\DeclareFontFamily{OMS}{cmsy}',
    '\\DeclareFontFamily{OMX}{cmex}',
  ]) {
    assert.equal(fontTex.includes(forbidden), false, `Must not override preloaded skewchar family: ${forbidden}`);
  }

  // Independently verify every referenced font file exists in real texyon-pack.tar.gz!
  const packEntries = listTarEntries(path.join(ASSETS, 'tex', 'texyon', 'texyon-pack.tar.gz'));
  const baseNames = new Set([...packEntries].map(e => path.posix.basename(e)));

  // 1. OpenType \UnicodeFontFile{<name>}
  const otfRefs = [...fontTex.matchAll(/\\UnicodeFontFile\{([^}]+)\}/g)].map(m => m[1]);
  assert.ok(otfRefs.length > 0);
  for (const name of new Set(otfRefs)) {
    assert.ok(baseNames.has(`${name}.otf`), `OpenType font ${name}.otf must exist in texyon-pack.tar.gz`);
  }

  // 2. Type1 / TFM CM & AMS font targets in <...>fontname
  const tfmRefs = [...fontTex.matchAll(/<[^>]+>([a-z]+[0-9]+)/g)].map(m => m[1]);
  assert.ok(tfmRefs.length > 0);
  for (const name of new Set(tfmRefs)) {
    assert.ok(baseNames.has(`${name}.tfm`), `TFM ${name}.tfm must exist in texyon-pack.tar.gz`);
    assert.ok(baseNames.has(`${name}.pfb`), `PFB outline ${name}.pfb must exist in texyon-pack.tar.gz`);
  }
});
