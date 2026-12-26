import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {Worker} from 'node:worker_threads';
import {fileURLToPath, pathToFileURL} from 'node:url';

import {BusyTexEngineAdapter} from '../app/src/main/assets/tex/busytex-engine.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {createTexyonLivePreview, computeRasterScale} from '../app/src/main/assets/texyon-live-preview.mjs';
import {sanitizePreambleForPdflatexFragments} from '../app/src/main/assets/compiler-config.mjs';
import {sameResourceContent, prepareNoteResources, invalidateNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {extractBalancedBlock} from './test-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

const PNG_1X1_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_1X1_BYTES = new Uint8Array(Buffer.from(PNG_1X1_B64, 'base64'));

function makeMockBundle() {
  const enc = new TextEncoder();
  const physicsSty = '\\ProvidesPackage{physics}\n';
  const cancelSty = '\\ProvidesPackage{cancel}\n';
  const b1 = enc.encode(physicsSty);
  const b2 = enc.encode(cancelSty);
  const combined = new Uint8Array(b1.length + b2.length);
  combined.set(b1, 0);
  combined.set(b2, b1.length);
  const index = {
    'physics.sty': [0, b1.length],
    'cancel.sty': [b1.length, b2.length],
  };
  return {bundle: combined.buffer, index, physicsSty, cancelSty};
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

function makeFakeBitmap(tag, width = 840, height = 1190) {
  return {
    tag,
    width,
    height,
    closed: false,
    close() {
      this.closed = true;
      this.width = 0;
      this.height = 0;
    },
  };
}

function createFakeDom(dpr = 2) {
  function makeElement(tagName) {
    const styleProps = new Map();
    const attrs = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      className: '',
      dataset: {},
      children: [],
      parentNode: null,
      width: 0,
      height: 0,
      _draws: [],
      _clears: 0,
      style: {
        width: '',
        height: '',
        background: '',
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        removeProperty(k) { styleProps.delete(k); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          n.parentNode = el;
          el.children.push(n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of el.children) c.parentNode = null;
        el.children = [];
        el.append(...nodes);
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      },
      getBoundingClientRect() {
        return {top: 0, bottom: 600, left: 0, right: 600, width: 600, height: 600};
      },
      addEventListener() {},
      removeEventListener() {},
      getContext() {
        return {
          clearRect() { el._clears++; },
          drawImage(bitmap) { el._draws.push({tag: bitmap.tag, width: bitmap.width, height: bitmap.height}); },
        };
      },
    };
    return el;
  }

  const win = {
    devicePixelRatio: dpr,
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
  };
  const doc = {
    defaultView: win,
    createElement: makeElement,
    fonts: {status: 'loaded', ready: Promise.resolve()},
  };
  const container = makeElement('div');
  const scrollRoot = makeElement('div');
  container.ownerDocument = doc;
  scrollRoot.ownerDocument = doc;
  return {doc, win, container, scrollRoot};
}

class NodeTexyonModuleWorker {
  constructor(url) {
    const filePath = new URL(url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const code = `
      import { parentPort, workerData } from 'node:worker_threads';
      import fs from 'node:fs';
      import { fileURLToPath } from 'node:url';
      globalThis.self = globalThis;
      globalThis.location = { href: workerData.url, origin: 'null' };
      globalThis.postMessage = (msg) => parentPort.postMessage(msg);
      globalThis.createImageBitmap = async (data) => ({ width: data?.width || 100, height: data?.height || 100 });
      globalThis.ImageData = class ImageData { constructor(arr, w, h) { this.data = arr; this.width = w; this.height = h; } };
      globalThis.fetch = async (u) => {
        const p = fileURLToPath(typeof u === 'string' ? u : u.href);
        return new Response(fs.readFileSync(p), { status: 200 });
      };
      const queue = [];
      let ready = false;
      parentPort.on('message', data => {
        if (ready && typeof globalThis.onmessage === 'function') globalThis.onmessage({ data });
        else queue.push(data);
      });
      await import(workerData.url);
      ready = true;
      while (queue.length) globalThis.onmessage?.({ data: queue.shift() });
    `;
    this.thread = new Worker(code, {eval: true, workerData: {url: pathToFileURL(filePath).href}});
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(msg) { this.thread.postMessage(msg); }
  terminate() { this.thread.terminate(); }
}

// ============================================================================
// 73.1 (Fix #17): BusyTeX & TeXyoN resource parity (Render subfiles,
// extensionless figures/, bare basenames, bridging, and [OT1,T1]{fontenc})
// ============================================================================

test('73.1a: BusyTeX mounts extensionless figures/, bare basenames, graphicspath aliases, and bridges packages from Render subfiles without scanning .bib', async () => {
  const {bundle, index, physicsSty, cancelSty} = makeMockBundle();
  const prevWorker = globalThis.Worker;
  const capturedMessages = [];
  globalThis.Worker = class MockBusyTexWorker {
    constructor() { this.onmessage = null; this.onerror = null; }
    postMessage(msg) {
      capturedMessages.push(msg);
      if (msg.cmd === 'init') {
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      } else if (msg.cmd === 'compile') {
        queueMicrotask(() => this.onmessage?.({
          data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70, 45]).buffer, aux: '', positions: '', log: 'ok'},
        }));
      }
    }
    terminate() {}
  };

  let providerCalls = 0;
  const adapter = new BusyTexEngineAdapter({
    driver: 'xelatex',
    isolated: true,
    dataPackageUrl: 'https://example.invalid/texlive.data',
    bundleProvider: async () => { providerCalls++; return {bundle, index}; },
  });

  try {
    const enc = new TextEncoder();
    const mainTex = '\\documentclass{article}\n\\input{sections/preamble}\n\\begin{document}\n\\input{sections/ch1}\n\\end{document}';
    const subPreamble = '\\usepackage{physics}\n\\RequirePackage{cancel}\n\\graphicspath{{figures/}}';
    const subChapter = '\\includegraphics[width=0.8\\linewidth]{figures/diagram}\n\\includegraphics{barefig}\n\\includegraphics{pathfig}';
    const bibFile = '@article{k, title={Using \\usepackage{tensor} and figures/ignored}}';

    const res = await adapter.compile(mainTex, {
      files: {
        'attachments/diagram.png': PNG_1X1_BYTES,
        'attachments/barefig.png': PNG_1X1_BYTES,
        'attachments/pathfig.png': PNG_1X1_BYTES,
      },
      texResources: [
        {path: 'texmf/axiom-render/sections/preamble.tex', bytes: enc.encode(subPreamble)},
        {path: 'texmf/axiom-render/sections/ch1.tex', bytes: enc.encode(subChapter)},
        {path: 'texmf/project/refs.bib', bytes: enc.encode(bibFile)},
      ],
    });
    assert.equal(res.status, 0);
    assert.equal(providerCalls, 1);

    const compileMsg = capturedMessages.find(m => m.cmd === 'compile');
    assert.ok(compileMsg);
    const byPath = new Map(compileMsg.files.map(f => [f.path, f.contents]));
    assert.ok(byPath.has('attachments/diagram.png'));
    assert.ok(byPath.has('figures/diagram.png'), 'Extensionless figures/diagram in Render subfile must mount figures/diagram.png');
    assert.ok(byPath.has('barefig.png'), 'Bare \\includegraphics{barefig} in Render subfile must mount barefig.png');
    assert.ok(byPath.has('figures/pathfig.png'), '\\graphicspath{{figures/}} must mount figures/pathfig.png');
    assert.equal(byPath.get('physics.sty'), physicsSty, 'Subfile \\usepackage{physics} must be bridged');
    assert.equal(byPath.get('cancel.sty'), cancelSty, 'Subfile \\RequirePackage{cancel} must be bridged');
    assert.equal(byPath.has('tensor.sty'), false, 'BibTeX .bib text must NOT trigger bridged add-ons');
  } finally {
    adapter.close();
    globalThis.Worker = prevWorker;
  }
});

test('73.1b: TeXyoN shares zero-copy binary refs for aliases, bridges subfile packages, and shims multi-encoding [OT1,T1]{fontenc} while respecting overrides', async () => {
  const {bundle, index, physicsSty} = makeMockBundle();
  const compiledProjects = [];
  const adapter = new TexyonEngineAdapter({
    bundleProvider: async () => ({bundle, index}),
    createEngine: async () => ({
      async compile(projectFiles) {
        compiledProjects.push(projectFiles);
        return {
          outcome: 'ok',
          published: true,
          pageCount: 1,
          pageSizes: [[419.53, 595.28]],
          changed: [0],
          removed: [],
          rasters: [],
          tailPending: false,
          stats: {unsupportedPages: 0},
          log: '',
        };
      },
      async exportPdf() {
        return {pdf: new Uint8Array([37, 80, 68, 70, 45]), elapsedMs: 1};
      },
      async close() {},
    }),
  });

  try {
    const enc = new TextEncoder();
    const mainTex = '\\documentclass{article}\n\\input{sections/setup}\n\\begin{document}\n\\input{sections/body}\n\\end{document}';
    const setupTex = '\\usepackage[utf8]{inputenc}\n\\usepackage[OT1,T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage{physics}';
    const bodyTex = '\\includegraphics{figures/diagram}\n\\includegraphics{bareplot}';

    const r1 = await adapter.compile(mainTex, {
      incrementalKey: 'slot-17',
      previewOnly: true,
      files: {
        'attachments/diagram.png': PNG_1X1_BYTES,
        'attachments/bareplot.png': PNG_1X1_BYTES,
      },
      texResources: [
        {path: 'texmf/axiom-render/sections/setup.tex', bytes: enc.encode(setupTex)},
        {path: 'texmf/axiom-render/sections/body.tex', bytes: enc.encode(bodyTex)},
      ],
    });
    assert.equal(r1.status, 0);
    const p1 = compiledProjects[0];
    assert.ok(p1['figures/diagram.png'] instanceof Uint8Array);
    assert.equal(p1['figures/diagram.png'], p1['attachments/diagram.png'], 'figures/ alias must share exact stable Uint8Array reference');
    assert.equal(p1['bareplot.png'], p1['attachments/bareplot.png'], 'bare alias must share exact stable Uint8Array reference');
    assert.equal(p1['physics.sty'], physicsSty, 'Subfile \\usepackage{physics} must be bridged into TeXyoN');
    assert.match(p1['inputenc.sty'], /AxiomaTeX XeTeX UTF-8 compatibility shim/);
    assert.match(p1['fontenc.sty'], /AxiomaTeX XeTeX TU OpenType compatibility shim/);
    assert.match(p1['lmodern.sty'], /AxiomaTeX XeTeX OpenType Latin Modern shim/);

    // Second compile with identical PNG bytes must preserve exact Uint8Array object identity across compiles (checkpoint safety!)
    await adapter.compile(mainTex + '\n', {
      incrementalKey: 'slot-17',
      previewOnly: true,
      files: {
        'attachments/diagram.png': PNG_1X1_BYTES.slice(),
        'attachments/bareplot.png': PNG_1X1_BYTES.slice(),
      },
      texResources: [
        {path: 'texmf/axiom-render/sections/setup.tex', bytes: enc.encode(setupTex)},
        {path: 'texmf/axiom-render/sections/body.tex', bytes: enc.encode(bodyTex)},
      ],
    });
    const p2 = compiledProjects[1];
    assert.equal(p2['figures/diagram.png'], p1['figures/diagram.png'], 'Unchanged alias must retain identical Uint8Array ref across compiles');

    // Guard: explicit [TU]{fontenc} does NOT inject fontenc.sty shim, and user-provided fontenc.sty is never overwritten
    const tuDoc = '\\documentclass{article}\n\\usepackage[TU]{fontenc}\n\\begin{document}Hi\\end{document}';
    await adapter.compile(tuDoc, {incrementalKey: 'slot-tu', previewOnly: true});
    assert.equal(compiledProjects[2]['fontenc.sty'], undefined, 'Explicit [TU]{fontenc} must not inject T1/OT1 shim');

    const customFontenc = '% custom user fontenc override';
    await adapter.compile('\\documentclass{article}\n\\usepackage[OT1,T1]{fontenc}\n\\begin{document}Hi\\end{document}', {
      incrementalKey: 'slot-override',
      previewOnly: true,
      texResources: [{path: 'texmf/project/fontenc.sty', bytes: enc.encode(customFontenc)}],
    });
    assert.equal(compiledProjects[3]['fontenc.sty'], customFontenc, 'User-mounted fontenc.sty override must be preserved');
  } finally {
    adapter.close();
  }
});

test('73.1c & 73.2b: Live texyon_wasm.wasm compiles Render subfile with [OT1,T1]{fontenc} + extensionless figures/diagram AND reports unsupportedPages 1 -> 0 recovery', async () => {
  const prevWorker = globalThis.Worker;
  const prevLocation = globalThis.location;
  globalThis.Worker = NodeTexyonModuleWorker;
  globalThis.location = {origin: 'null', href: pathToFileURL(path.join(ASSETS, 'index.html')).href};

  const adapter = new TexyonEngineAdapter({
    baseUrl: pathToFileURL(path.join(ASSETS, 'tex', 'texyon') + path.sep).href,
  });

  try {
    const enc = new TextEncoder();
    const renderMain = '\\documentclass{article}\n\\usepackage[OT1,T1]{fontenc}\n\\usepackage{graphicx}\n\\begin{document}\n\\input{sections/ch1}\n\\end{document}\n';
    const renderSub = 'Figure in subfile:\n\\includegraphics[width=20pt]{figures/diagram}\n';
    const compiledRender = await adapter.compile(renderMain, {
      incrementalKey: 'live-render-17',
      previewOnly: false,
      files: {'attachments/diagram.png': PNG_1X1_BYTES},
      texResources: [{path: 'texmf/axiom-render/sections/ch1.tex', bytes: enc.encode(renderSub)}],
    });
    assert.equal(compiledRender.status, 0, `Live TeXyoN Render compile failed:\n${compiledRender.log}`);
    assert.ok(compiledRender.pdf && compiledRender.pdf.byteLength > 500, 'Expected valid PDF bytes');
    assert.equal(compiledRender.metrics?.unsupportedPages, 0);

    // Real WASM recovery check for Fix #18: unsupported primitive -> unsupportedPages: 1 -> removed -> unsupportedPages: 0!
    const unsupportedDoc = [
      '\\documentclass{article}',
      '\\begin{document}',
      '\\special{pdf:bxobj @test width 10pt height 10pt depth 0pt}X\\special{pdf:exobj}',
      '\\special{pdf:uxobj @test}',
      '\\end{document}',
    ].join('\n');
    const cleanDoc = '\\documentclass{article}\n\\begin{document}\nClean document.\n\\end{document}\n';

    const rUnsupported = await adapter.compile(unsupportedDoc, {incrementalKey: 'live-recover-18', previewOnly: false});
    assert.equal(rUnsupported.status, 0);
    assert.ok(rUnsupported.metrics.unsupportedPages > 0, `Expected unsupportedPages > 0, got ${rUnsupported.metrics?.unsupportedPages}`);

    const rClean = await adapter.compile(cleanDoc, {incrementalKey: 'live-recover-18', previewOnly: false});
    assert.equal(rClean.status, 0);
    assert.equal(rClean.metrics.unsupportedPages, 0, 'Removing unsupported primitive must report metrics.unsupportedPages === 0');
  } finally {
    adapter.close();
    globalThis.Worker = prevWorker;
    globalThis.location = prevLocation;
  }
});

// ============================================================================
// 73.2 (Fix #18): nextTexyonUnsupportedState transitions & app.mjs wiring
// ============================================================================

test('73.2a: app.mjs nextTexyonUnsupportedState recovers automatically when unsupportedPages returns to 0', () => {
  const appSrc = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  const body = extractBalancedBlock(appSrc, /function\s+nextTexyonUnsupportedState\s*\([^)]*\)/);
  assert.ok(body, 'Expected nextTexyonUnsupportedState in app.mjs');
  const nextTexyonUnsupportedState = new vm.Script(`(function nextTexyonUnsupportedState(currentUnsupported, compiler, result) ${body})`).runInNewContext({});

  // Initial clean preview stays false
  assert.equal(nextTexyonUnsupportedState(false, 'texyon', {status: 0, preview: {unsupportedPages: 0}}), false);
  // Encountering unsupported page latches true
  assert.equal(nextTexyonUnsupportedState(false, 'texyon', {status: 0, preview: {unsupportedPages: 2}}), true);
  // Fallback PDF compile while primitive remains stays latched true
  assert.equal(nextTexyonUnsupportedState(true, 'texyon', {status: 0, pdf: new Uint8Array([1]), metrics: {unsupportedPages: 1}}), true);
  // Fallback PDF compile after removing primitive unlatches back to false!
  assert.equal(nextTexyonUnsupportedState(true, 'texyon', {status: 0, pdf: new Uint8Array([1]), metrics: {unsupportedPages: 0}}), false);
  // Syntax error during fallback must not prematurely flip state
  assert.equal(nextTexyonUnsupportedState(true, 'texyon', {status: 1, metrics: {unsupportedPages: 0}}), true);
  // Reused shared clean preview unlatches back to false!
  assert.equal(nextTexyonUnsupportedState(true, 'texyon', {status: 0, preview: {unsupportedPages: 0}}), false);
  // Non-TeXyoN compiler leaves state untouched
  assert.equal(nextTexyonUnsupportedState(true, 'pdflatex', {status: 0, metrics: {unsupportedPages: 0}}), true);
  // Legacy mock missing unsupportedPages leaves state untouched
  assert.equal(nextTexyonUnsupportedState(true, 'texyon', {status: 0, pdf: new Uint8Array([1]), metrics: {engine: 'texyon'}}), true);

  // Verify app.mjs wires nextTexyonUnsupportedState in both handleDocumentReady and final commit
  const calls = appSrc.match(/nextTexyonUnsupportedState\s*\(/g) || [];
  assert.ok(calls.length >= 3, 'Expected definition + at least 2 call sites of nextTexyonUnsupportedState in app.mjs');
});

// ============================================================================
// 73.3 (Fix #19): pumpRasters() SCALE_TOLERANCE guard on quick zoom cycles
// ============================================================================

test('73.3: createTexyonLivePreview pumpRasters discards stale-scale bitmaps on quick zoom-out-then-back-in without overwriting sharp canvas', async () => {
  const {container, scrollRoot} = createFakeDom(2);
  const rasterCalls = [];
  const typesetter = {
    rasterTeXyoNPages(slotKey, pages, scale) {
      const d = deferred();
      rasterCalls.push({slotKey, pages: [...pages], scale, deferred: d});
      return d.promise;
    },
    continueTeXyoNTail() { return Promise.resolve({status: 0, result: null}); },
  };

  const preview = createTexyonLivePreview({typesetter, container, scrollRoot});
  const sharpWidth = 420;
  const smallWidth = 210;
  const thirdWidth = 315;
  const sharpScale = computeRasterScale(sharpWidth, 419.53, 595.28, 2);
  const smallScale = computeRasterScale(smallWidth, 419.53, 595.28, 2);
  const thirdScale = computeRasterScale(thirdWidth, 419.53, 595.28, 2);

  // 1. Mount page 0 already painted sharp at sharpScale (2.0x)
  const bmSharp = makeFakeBitmap('sharp-2x', 840, 1190);
  preview.applyPreview({
    slotKey: 'slot-zoom',
    compileToken: 1,
    pageCount: 1,
    pageSizes: [[419.53, 595.28]],
    changed: [0],
    removed: [],
    rasters: [{index: 0, bitmap: bmSharp, scale: sharpScale}],
    scale: sharpScale,
    tailPending: false,
  }, sharpWidth, {noteId: 'n1'});

  const canvas = container.children[0].children[0];
  assert.equal(canvas._draws.length, 1);
  assert.equal(canvas._draws[0].tag, 'sharp-2x');
  assert.equal(rasterCalls.length, 0);

  // 2. Quick zoom OUT to smallWidth -> dispatches 1.0x raster
  preview.rescale(smallWidth);
  assert.equal(rasterCalls.length, 1);
  assert.ok(Math.abs(rasterCalls[0].scale - smallScale) < 1e-4);

  // 3. Before 1.0x resolves, quickly zoom BACK IN to sharpWidth!
  preview.rescale(sharpWidth);

  // 4. Resolve stale 1.0x raster -> must NOT overwrite sharp 2.0x canvas, MUST close stale bitmap, MUST NOT re-raster 2.0x!
  const bmStaleSmall = makeFakeBitmap('stale-1x', 420, 595);
  rasterCalls[0].deferred.resolve({status: 0, rasters: [{index: 0, bitmap: bmStaleSmall, scale: smallScale}]});
  await new Promise(r => setTimeout(r, 20));

  assert.equal(bmStaleSmall.closed, true, 'Stale-scale bitmap must be closed');
  assert.equal(canvas._draws.length, 1, 'Sharp 2.0x canvas must NOT be overwritten by stale 1.0x bitmap');
  assert.equal(canvas.width, 840);
  assert.equal(rasterCalls.length, 1, 'Already-sharp 2.0x page must not trigger redundant re-raster');

  // 5. Zoom from sharp -> small -> thirdWidth (1.5x) while small is in flight -> stale small skipped & closed, thirdWidth rastered!
  preview.rescale(smallWidth);
  assert.equal(rasterCalls.length, 2);
  preview.rescale(thirdWidth);
  const bmStale2 = makeFakeBitmap('stale-1x-b', 420, 595);
  rasterCalls[1].deferred.resolve({status: 0, rasters: [{index: 0, bitmap: bmStale2, scale: smallScale}]});
  await new Promise(r => setTimeout(r, 20));

  assert.equal(bmStale2.closed, true);
  assert.equal(canvas._draws.length, 1, 'Stale small bitmap must not paint when target is thirdScale');
  assert.equal(rasterCalls.length, 3, 'Page needing thirdScale must automatically queue and run thirdScale raster');
  assert.ok(Math.abs(rasterCalls[2].scale - thirdScale) < 1e-4);

  const bmThird = makeFakeBitmap('fresh-1.5x', 630, 892);
  rasterCalls[2].deferred.resolve({status: 0, rasters: [{index: 0, bitmap: bmThird, scale: thirdScale}]});
  await new Promise(r => setTimeout(r, 20));
  assert.equal(canvas._draws.length, 2);
  assert.equal(canvas._draws[1].tag, 'fresh-1.5x');
  assert.equal(bmThird.closed, true);

  preview.destroy();
});

// ============================================================================
// 73.4 (Fix #20): Comment-safe luacode stripping in sanitizePreambleForPdflatexFragments
// ============================================================================

test('73.4: sanitizePreambleForPdflatexFragments preserves active macros between commented luacode lines and strips real luacode safely', () => {
  // 1. Commented % \begin{luacode} ... active macro ... % \end{luacode}
  const commentedWrap = [
    '% \\begin{luacode}',
    '\\newcommand{\\RR}{\\mathbb{R}}',
    '\\DeclareMathOperator{\\Hom}{Hom}',
    '% \\end{luacode}',
  ].join('\n');
  const out1 = sanitizePreambleForPdflatexFragments(commentedWrap);
  assert.match(out1, /\\newcommand\{\\RR\}\{\\mathbb\{R\}\}/);
  assert.match(out1, /\\DeclareMathOperator\{\\Hom\}\{Hom\}/);

  // 2. Commented % \begin{luacode} followed by active macro followed by REAL \begin{luacode}...\end{luacode}
  const commentedThenReal = [
    '% \\begin{luacode}',
    '\\newcommand{\\KeepMe}{K}',
    '\\begin{luacode}',
    '  tex.sprint("strip-me")',
    '\\end{luacode}',
    '\\newcommand{\\AlsoKeep}{A}',
  ].join('\n');
  const out2 = sanitizePreambleForPdflatexFragments(commentedThenReal);
  assert.match(out2, /\\newcommand\{\\KeepMe\}\{K\}/);
  assert.match(out2, /\\newcommand\{\\AlsoKeep\}\{A\}/);
  assert.doesNotMatch(out2, /strip-me/);

  // 3. Real \begin{luacode} containing commented % \end{luacode} inside before real \end{luacode}
  const commentedEndInside = [
    '\\begin{luacode}',
    '% \\end{luacode}',
    'tex.sprint("must-not-leak")',
    '\\end{luacode}',
    '\\newcommand{\\After}{1}',
  ].join('\n');
  const out3 = sanitizePreambleForPdflatexFragments(commentedEndInside);
  assert.doesNotMatch(out3, /must-not-leak/);
  assert.match(out3, /\\newcommand\{\\After\}\{1\}/);

  // 4. Real \begin{luacode*} with Lua % modulo operator strips cleanly
  const starredLua = [
    '\\begin{luacode*}',
    'local x = 5 % 2',
    'tex.sprint(x)',
    '\\end{luacode*}',
    '\\newcommand{\\StarKeep}{2}',
  ].join('\n');
  const out4 = sanitizePreambleForPdflatexFragments(starredLua);
  assert.doesNotMatch(out4, /local x = 5/);
  assert.match(out4, /\\newcommand\{\\StarKeep\}\{2\}/);

  // 5. Mismatched \end{luacode*} inside \begin{luacode} does not terminate early; unclosed \begin{luacode} preserves trailing text
  const mismatch = [
    '\\begin{luacode}',
    'local s = "\\end{luacode*}"',
    'tex.sprint("still-inside")',
    '\\end{luacode}',
    '\\newcommand{\\PostMismatch}{3}',
  ].join('\n');
  const out5 = sanitizePreambleForPdflatexFragments(mismatch);
  assert.doesNotMatch(out5, /still-inside/);
  assert.match(out5, /\\newcommand\{\\PostMismatch\}\{3\}/);

  const unclosed = '\\begin{luacode}\n\\newcommand{\\Draft}{4}';
  const out6 = sanitizePreambleForPdflatexFragments(unclosed);
  assert.match(out6, /\\newcommand\{\\Draft\}\{4\}/);
});

// ============================================================================
// 73.5 (Fix #21): Cross-representation sameResourceContent & mergeResources
// ============================================================================

test('73.5: sameResourceContent compares {bytes} vs {base64} accurately and prepareNoteResources avoids false conflicts', async () => {
  const bytesA = new TextEncoder().encode('\\ProvidesPackage{shared}\n');
  const b64A = Buffer.from(bytesA).toString('base64');
  const bytesB = new TextEncoder().encode('\\ProvidesPackage{different}\n');
  const b64B = Buffer.from(bytesB).toString('base64');
  const validHashA = 'a'.repeat(64);
  const validHashB = 'b'.repeat(64);

  // Cross-representation identical content (no sha256 on either, or only on one side)
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: bytesA}, {path: 'texmf/project/shared.sty', base64: b64A}), true);
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: bytesA, sha256: validHashA}, {path: 'texmf/project/shared.sty', base64: b64A}), true);
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: bytesA.buffer}, {path: 'texmf/project/shared.sty', base64: b64A}), true);
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: new Uint8Array(0)}, {path: 'texmf/project/shared.sty', base64: ''}), true);

  // Cross-representation differing content must STILL return false
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: bytesA}, {path: 'texmf/project/shared.sty', base64: b64B}), false);

  // Empty/malformed sha256 must NOT falsely equate differing resources
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: bytesA, sha256: ''}, {path: 'texmf/project/shared.sty', bytes: bytesB, sha256: ''}), false);

  // Malformed base64 must return false without throwing DOMException
  assert.equal(sameResourceContent({path: 'texmf/project/shared.sty', bytes: bytesA}, {path: 'texmf/project/shared.sty', base64: '!!!not-valid-base64!!!'}), false);

  // Valid 64-hex sha256 fast path (case-insensitive) preserved
  assert.equal(sameResourceContent({path: 'a.sty', sha256: validHashA}, {path: 'a.sty', sha256: validHashA.toUpperCase()}), true);
  assert.equal(sameResourceContent({path: 'a.sty', sha256: validHashA}, {path: 'a.sty', sha256: validHashB}), false);

  // End-to-end prepareNoteResources: identical {bytes} vs {base64} across groups merges without false error and preserves zero-copy Uint8Array
  invalidateNoteResources();
  let ensureCalls = 0;
  const mockNative = {
    async ensurePackages(pkgs) {
      ensureCalls++;
      return {
        ok: true,
        requested: pkgs.map(name => ({name, status: 'installed'})),
        texResources: [{path: 'texmf/project/shared.sty', bytes: bytesA}],
        errors: [],
      };
    },
  };
  const merged = await prepareNoteResources(['custompkg'], 'lmodern', {
    compiler: 'xelatex',
    native: mockNative,
    providedResources: [{path: 'texmf/project/shared.sty', base64: b64A}],
  });
  assert.equal(ensureCalls, 1, 'Expected ensurePackages to supply the {bytes} group');
  const sharedEntry = merged.texResources.find(r => r.path === 'texmf/project/shared.sty');
  assert.ok(sharedEntry);
  assert.ok(sharedEntry.bytes instanceof Uint8Array, 'mergeResources should keep zero-copy Uint8Array over base64-only duplicate');

  // Reverse direction: {base64} first, {bytes} second -> still merges cleanly and upgrades to zero-copy Uint8Array
  const mergedReverse = await prepareNoteResources(['custompkg'], 'lmodern', {
    compiler: 'xelatex',
    native: {
      async ensurePackages(pkgs) {
        return {
          ok: true,
          requested: pkgs.map(name => ({name, status: 'installed'})),
          texResources: [{path: 'texmf/project/shared.sty', base64: b64A}],
          errors: [],
        };
      },
    },
    providedResources: [{path: 'texmf/project/shared.sty', bytes: bytesA}],
  });
  const sharedRev = mergedReverse.texResources.find(r => r.path === 'texmf/project/shared.sty');
  assert.ok(sharedRev?.bytes instanceof Uint8Array);

  // End-to-end prepareNoteResources: genuinely conflicting {bytes} vs {base64} still throws!
  await assert.rejects(
    prepareNoteResources(['custompkg'], 'lmodern', {
      compiler: 'xelatex',
      native: mockNative,
      providedResources: [{path: 'texmf/project/shared.sty', base64: b64B}],
    }),
    /Conflicting TeX resource: texmf\/project\/shared\.sty/
  );
  invalidateNoteResources();
});
