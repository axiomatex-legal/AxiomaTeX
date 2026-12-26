import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Worker as NodeWorkerThread } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { AxiomTeXEngine } from '../app/src/main/assets/tex/engine.mjs';
import { BusyTexEngineAdapter } from '../app/src/main/assets/tex/busytex-engine.mjs';
import { Typesetter, fragmentDocument } from '../app/src/main/assets/typesetter.mjs';
import { beamerTexResources } from '../app/src/main/assets/bundled-tex-resources.mjs';
import { compileBeamerDeck, invalidateBeamerCompileCache } from '../app/src/main/assets/beamer-typesetter.mjs';
import { createBeamerDeck } from '../app/src/main/assets/beamer-model.mjs';
import { invalidateNoteResources } from '../app/src/main/assets/note-resources.mjs';
import { createTexyonLivePreview, createPageViewport, computeRasterScale } from '../app/src/main/assets/texyon-live-preview.mjs';
import { compilerError } from '../app/src/main/assets/tex-error.mjs';
import { makeNoteDocument } from '../app/src/main/assets/layout.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = (...parts) => fs.readFileSync(path.join(ASSETS, ...parts), 'utf8');
const sha256File = (...parts) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, ...parts))).digest('hex');

function makeValidPng(r, g, b) {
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
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.from([0, r, g, b]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const VALID_PNG = makeValidPng(255, 0, 0);
const VALID_PNG_2 = makeValidPng(0, 0, 255);

class NodeClassicWorker {
  constructor(url) {
    const filePath = typeof url === 'string' && url.startsWith('file:')
      ? fileURLToPath(url)
      : (url instanceof URL ? fileURLToPath(url) : String(url));
    const code = `
      const { parentPort, workerData } = require('node:worker_threads');
      const fs = require('node:fs');
      const path = require('node:path');
      const { fileURLToPath, pathToFileURL } = require('node:url');
      global.self = global;
      const baseDir = path.dirname(workerData.filePath);
      global.location = { href: pathToFileURL(workerData.filePath).href, origin: 'null' };
      global.importScripts = (...urls) => {
        for (const u of urls) {
          let p;
          if (typeof u === 'string' && u.startsWith('file:')) p = fileURLToPath(u);
          else if (path.isAbsolute(u)) p = u;
          else p = path.resolve(baseDir, u);
          const vm = require('node:vm');
          const src = fs.readFileSync(p, 'utf8');
          vm.runInThisContext(src, { filename: p });
        }
      };
      global.fetch = async (u) => {
        const s = typeof u === 'string' ? u : (u?.href || String(u));
        const p = s.startsWith('file:') ? fileURLToPath(s) : (path.isAbsolute(s) ? s : path.resolve(baseDir, s));
        const buf = await fs.promises.readFile(p);
        return new Response(buf, { status: 200, headers: { 'content-type': p.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } });
      };
      global.XMLHttpRequest = class NodeXHR {
        open(method, url) { this._url = url; }
        send() {
          try {
            const s = String(this._url || '');
            const p = s.startsWith('file:') ? fileURLToPath(s) : (path.isAbsolute(s) ? s : path.resolve(baseDir, s));
            const buf = fs.readFileSync(p);
            this.status = 200;
            this.readyState = 4;
            this.response = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
            this.responseText = this.responseType === 'arraybuffer' ? '' : buf.toString('utf8');
            this.onload?.({ target: this });
          } catch (e) {
            this.status = 404;
            this.onerror?.(e);
          }
        }
      };
      self.postMessage = (msg, transfer) => parentPort.postMessage(msg, transfer);
      parentPort.on('message', data => self.onmessage && self.onmessage({ data }));
      require(workerData.filePath);
    `;
    this.thread = new NodeWorkerThread(code, { eval: true, workerData: { filePath } });
    this.thread.on('message', data => this.onmessage?.({ data }));
    this.thread.on('error', e => this.onerror?.({ message: e.message }));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { return this.thread.terminate(); }
}

async function withNodeWorkerEnv(fn) {
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  const prevLocation = globalThis.location;
  globalThis.Worker = NodeClassicWorker;
  globalThis.fetch = async (u) => {
    const s = typeof u === 'string' ? u : (u?.href || String(u));
    const p = s.startsWith('file:') ? fileURLToPath(s) : s;
    return new Response(await fs.promises.readFile(p), { status: 200 });
  };
  globalThis.location = { origin: 'null', href: pathToFileURL(path.join(ASSETS, 'index.html')).href };
  try {
    return await fn();
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevWorker;
    if (prevFetch === undefined) delete globalThis.fetch; else globalThis.fetch = prevFetch;
    if (prevLocation === undefined) delete globalThis.location; else globalThis.location = prevLocation;
  }
}

// ============================================================================
// 80.1 — BusyTeX priority queue, adaptive AuxiliaryCache, fast fontconfig & Typesetter wiring
// ============================================================================

test('80.1: BusyTeX priority queue preempts low-priority jobs, worker keeps sandbox flags & adaptive 1-pass cache, and Typesetter passes adaptive options', async () => {
  const workerSrc = readAsset('tex', 'busytex', 'axiom-busytex-worker.js');
  assert.match(workerSrc, /--no-shell-escape/, 'BusyTeX worker preserves --no-shell-escape');
  assert.match(workerSrc, /--nosocket/, 'BusyTeX worker preserves --nosocket');
  assert.match(workerSrc, /--interaction=batchmode/, 'BusyTeX worker uses batchmode to avoid stdout flooding');
  assert.doesNotMatch(workerSrc, /-synctex=1/, 'BusyTeX worker omits unused -synctex=1 overhead');
  assert.match(workerSrc, /axiomFullFontsConf/, 'BusyTeX worker retains automatic Type 1 fontconfig fallback');
  assert.match(workerSrc, /isFontNotFoundError/, 'BusyTeX worker detects font-not-found errors for fallback retry');
  assert.match(workerSrc, /executeAdaptiveBusyTexCompile/, 'BusyTeX worker implements adaptive 1-pass AuxiliaryCache');
  assert.match(workerSrc, /axiomMemHeader/, 'BusyTeX worker caches WASM mem_header once at startup');

  // Verify priority queue in BusyTexEngineAdapter preempts 'low' behind 'high'
  const prevGlobalWorker = globalThis.Worker;
  const order = [];
  let releaseFirst;
  const fakeWorker = {
    postMessage(msg) {
      if (msg.cmd === 'init') {
        setTimeout(() => this.onmessage?.({ data: { cmd: 'ready' } }), 0);
        return;
      }
      if (msg.cmd === 'compile') {
        const mainEntry = (msg.files || []).find(f => f.path === 'main.tex');
        const mainText = typeof mainEntry?.contents === 'string'
          ? mainEntry.contents
          : (mainEntry?.contents ? new TextDecoder().decode(mainEntry.contents) : '');
        order.push(mainText);
        if (order.length === 1) {
          releaseFirst = () => this.onmessage?.({ data: { cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), log: '', metrics: { passes: 1 } } });
        } else {
          setTimeout(() => this.onmessage?.({ data: { cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), log: '', metrics: { passes: 1 } } }), 0);
        }
      }
    },
    terminate() {},
  };
  globalThis.Worker = class { constructor() { return fakeWorker; } };
  const adapter = new BusyTexEngineAdapter({ driver: 'xelatex', isolated: true, dataPackageUrl: 'fake://data', bundleProvider: async () => ({ bundle: new ArrayBuffer(0), index: {} }) });
  try {
    await adapter.load();
    const p1 = adapter.compile('FIRST', { priority: 'high' });
    const pLow = adapter.compile('LOW_NAV', { priority: 'low' });
    const pHigh = adapter.compile('HIGH_EDIT', { priority: 'high' });
    await new Promise(r => setTimeout(r, 15));
    releaseFirst();
    await Promise.all([p1, pLow, pHigh]);
    assert.deepEqual(order, ['FIRST', 'HIGH_EDIT', 'LOW_NAV'], 'High-priority edit must preempt queued low-priority navigation compile');
  } finally {
    adapter.close();
    if (prevGlobalWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevGlobalWorker;
  }

  // Verify Typesetter passes adaptive/retainAuxiliary/seedToken for xelatex and lualatex
  const ts = new Typesetter({ lazyEngine: true, usePool: false });
  const seenOpts = [];
  ts.sameTextGeometry = async () => true;
  ts.compilerEngines.set('xelatex', {
    isReady: () => true,
    load: async () => {},
    compile: async (_src, opts) => {
      seenOpts.push(opts);
      return { status: 0, pdf: new Uint8Array([37, 80, 68, 70]), aux: '', log: '', auxiliaryToken: 'tok-xe-1', positions: { '1': { page: 1, x: 0, y: 0 } } };
    },
    close: () => {},
  });
  const docRes = await ts.document(
    { plain: '\\documentclass{article}\n\\begin{document}Hi\\end{document}', tex: '\\documentclass{article}\n\\begin{document}Hi\\end{document}', sourceMap: { entries: [] } },
    { compiler: 'xelatex', incrementalKey: 'v1:n1', includeNavigation: true },
  );
  assert.equal(docRes.status, 0);
  assert.equal(seenOpts.length, 2);
  assert.equal(seenOpts[0].adaptive, true);
  assert.equal(seenOpts[0].retainAuxiliary, true);
  assert.equal(seenOpts[0].priority, 'high');
  assert.equal(seenOpts[1].adaptive, true);
  assert.equal(seenOpts[1].seedToken, 'tok-xe-1');
  assert.equal(seenOpts[1].priority, 'low');
  ts.destroy();

  // Optional live BusyTeX WASM check if TeX Live 2026 pack is installed locally
  const localPack = path.join(process.env.APPDATA || '', 'Axiom Notes', 'tex-engines', 'busytex', 'texlive-recommended.data');
  if (fs.existsSync(localPack)) {
    await withNodeWorkerEnv(async () => {
      const baseUrl = pathToFileURL(path.join(ASSETS, 'tex', 'busytex') + path.sep).href;
      const xe = new BusyTexEngineAdapter({ driver: 'xelatex', baseUrl, dataPackageUrl: localPack, isolated: true, timeoutMs: 120000, initTimeoutMs: 120000 });
      try {
        await xe.load();
        const docRef1 = '\\documentclass{article}\n\\begin{document}\nSee Section~\\ref{sec:a}.\n\\section{Alpha}\\label{sec:a}\nHello.\n\\end{document}';
        const docRef2 = docRef1.replace('Hello.', 'Hello updated.');
        const r1 = await xe.compile(docRef1, { incrementalKey: 'v80:xe', preamble: '\\documentclass{article}', adaptive: true, retainAuxiliary: true });
        assert.equal(r1.status, 0, r1.log);
        assert.equal(r1.metrics?.passes, 2, 'Cold forward-ref doc must converge in 2 passes');
        assert.doesNotMatch(r1.log || '', /There were undefined references/);

        const r2 = await xe.compile(docRef2, { incrementalKey: 'v80:xe', preamble: '\\documentclass{article}', adaptive: true, retainAuxiliary: true });
        assert.equal(r2.status, 0, r2.log);
        assert.equal(r2.metrics?.passes, 1, 'Warm edit with unchanged refs must settle in 1 pass');
        assert.equal(r2.metrics?.reusedAuxiliary, true, 'Warm edit must reuse cached auxiliary');

        // LuaLaTeX batchmode error extraction check
        const luaErrDoc = '\\documentclass{article}\n\\begin{document}\n\\directlua{error("V80LUABOOM")}\n\\end{document}';
        const rLuaErr = await xe.host.compile('lualatex', luaErrDoc, { timeoutMs: 120000 });
        assert.notEqual(rLuaErr.status, 0);
        const parsed = compilerError(rLuaErr.log);
        assert.match(parsed.summary, /V80LUABOOM/, 'batchmode log must preserve Lua runtime error details');
      } finally {
        xe.close();
      }
    });
  }
});

// ============================================================================
// 80.2 — PDFLaTeX /texatt reuse, strict isolation & patch-offline-worker.py parity
// ============================================================================

test('80.2: PDFLaTeX worker reuses cached /texatt attachments across text edits, wipes cleanly on empty/changed files, and stays synchronized with patch-offline-worker.py', async () => {
  const pySrc = fs.readFileSync(path.join(ROOT, 'tools', 'patch-offline-worker.py'), 'utf8');
  const workerSrc = readAsset('tex', 'swiftlatexpdftex.js');
  assert.match(pySrc, /preExtractCoreTexAssets/, 'patch-offline-worker.py contains preExtractCoreTexAssets');
  assert.match(pySrc, /cleanWorkPreservingAttachments/, 'patch-offline-worker.py contains /texatt reuse logic');
  assert.match(workerSrc, /preExtractCoreTexAssets/, 'swiftlatexpdftex.js contains preExtractCoreTexAssets');
  assert.match(workerSrc, /cleanWorkPreservingAttachments/, 'swiftlatexpdftex.js contains /texatt reuse logic');
  assert.match(pySrc, /filesOutOfSync/, 'patch-offline-worker.py handles filesOutOfSync retry');
  assert.match(workerSrc, /filesOutOfSync/, 'swiftlatexpdftex.js handles filesOutOfSync retry');

  await withNodeWorkerEnv(async () => {
    const engine = new AxiomTeXEngine({ timeoutMs: 30000 });
    try {
      await engine.load();
      const docA = makeNoteDocument('First render:\n\\includegraphics[width=2cm]{attachments/fig.png}', { title: 'Att' });
      const docB = makeNoteDocument('Second render (text edit):\n\\includegraphics[width=2cm]{attachments/fig.png}', { title: 'Att' });

      const r1 = await engine.compile(docA, { passes: 1, files: { 'attachments/fig.png': VALID_PNG } });
      assert.equal(r1.status, 0, r1.log);
      assert.equal(r1.metrics?.reusedFiles, false);
      assert.ok(Buffer.from(r1.pdf).includes('/Subtype /Image'), 'First PDF embeds PNG image');

      const r2 = await engine.compile(docB, { passes: 1, files: { 'attachments/fig.png': VALID_PNG } });
      assert.equal(r2.status, 0, r2.log);
      assert.equal(r2.metrics?.reusedFiles, true, 'Text edit with identical attachment must reuse worker /texatt without resending bytes');
      assert.ok(Buffer.from(r2.pdf).includes('/Subtype /Image'), 'Reused attachment still embeds PNG image cleanly');

      // Strict isolation: compile with NO files must NOT see leftover attachments/fig.png
      const rNoFiles = await engine.compile(docA, { passes: 1, files: {} });
      assert.notEqual(rNoFiles.status, 0, 'Compiling without attachments must fail cleanly rather than reading stale /texatt');

      // Changed attachment bytes must bypass reuse and upload fresh bytes
      const rChanged = await engine.compile(docA, { passes: 1, files: { 'attachments/fig.png': VALID_PNG_2 } });
      assert.equal(rChanged.status, 0, rChanged.log);
      assert.equal(rChanged.metrics?.reusedFiles, false, 'Changed attachment bytes must invalidate cached /texatt');
    } finally {
      engine.close();
    }
  });
});

// ============================================================================
// 80.3 — Lean fragmentDocument(), automatic full-package retry & parallel fragmentImages()
// ============================================================================

test('80.3: fragmentDocument emits lean preambles for simple math, keeps all specialized packages on demand, and fragmentImages retries with forceFullPackages & skips unneeded annotations', async () => {
  const simple = fragmentDocument([{ type: 'inline', source: '$x^2 + y^2 = r^2$' }], '');
  assert.match(simple, /\\usepackage\{lmodern\}/);
  assert.doesNotMatch(simple, /\\usepackage\{[^}]*\b(?:xcolor|graphicx|mathtools|amsthm|bm|cancel|braket|slashed|esint|tensor|stmaryrd|amsmath|amssymb)\b/);

  const withAms = fragmentDocument([{ type: 'inline', source: '$x \\in \\mathbb{R}$' }], '');
  assert.match(withAms, /\\usepackage\{amsmath,amssymb\}/);
  assert.doesNotMatch(withAms, /mathtools|graphicx|xcolor/);

  const withBig = fragmentDocument([{ type: 'inline', source: '$\\Big( x \\Big)$' }], '');
  assert.match(withBig, /\\usepackage\{amsmath,amssymb\}/, '\\Big delimiters trigger amsmath for exact 12pt sizing');

  const withMathtools = fragmentDocument([{ type: 'inline', source: '$f \\coloneqq g$' }], '');
  assert.match(withMathtools, /mathtools/);

  const withDarkInk = fragmentDocument([{ type: 'inline', source: '$x^2$' }], '', [], { ink: '#f0eef2' });
  assert.match(withDarkInk, /\\usepackage\{lmodern,xcolor\}/);
  assert.match(withDarkInk, /\\color\[HTML\]\{f0eef2\}/);

  const forcedFull = fragmentDocument([{ type: 'inline', source: '$x^2$' }], '', [], { forceFullPackages: true });
  assert.match(forcedFull, /\\usepackage\{lmodern,xcolor,graphicx\}/);
  assert.match(forcedFull, /stmaryrd/);

  // Verify fragmentImages transparent forceFullPackages fallback retry & conditional getAnnotations
  const prevWin = globalThis.window;
  const createdCanvases = [];
  const makeFakeCanvas = () => {
    const c = {
      width: 0,
      height: 0,
      getContext: () => ({
        font: '',
        measureText: v => ({ width: String(v).length * 6 }),
        getImageData: () => ({ data: new Uint8ClampedArray(16) }),
        drawImage() {},
      }),
      toDataURL: () => 'data:image/png;base64,AAAA',
    };
    createdCanvases.push(c);
    return c;
  };
  globalThis.window = { document: { createElement: () => makeFakeCanvas() } };
  try {
    const ts = new Typesetter({ lazyEngine: true, usePool: false });
    const compiledDocs = [];
    ts.engine = {
      load: async () => {},
      close() {},
      async compile(doc) {
        compiledDocs.push(doc);
        if (compiledDocs.length === 1) {
          return { status: 1, pdf: null, log: '! Undefined control sequence \\obscurecmd' };
        }
        return {
          status: 0,
          pdf: new Uint8Array([37, 80, 68, 70]),
          log: 'AXIOM-FRAGMENT-0\nAXIOM-SIZE-0: 20pt: 10pt: 2pt\nAXIOM-FRAGMENT-1\nAXIOM-SIZE-1: 30pt: 10pt: 2pt\n',
        };
      },
    };
    let annotationCalls = 0;
    ts.openPDF = async () => ({
      numPages: 2,
      async getPage(num) {
        return {
          getViewport: () => ({ width: 40, height: 20, scale: 2.5, convertToViewportPoint: (x, y) => [x, y], convertToViewportRectangle: r => r }),
          render: () => ({ promise: Promise.resolve() }),
          async getAnnotations() { annotationCalls++; return []; },
          async getTextContent() { return { items: [], styles: {} }; },
          commonObjs: { get: () => null },
          cleanup() {},
        };
      },
      async destroy() {},
    });

    const tokens = [
      { type: 'inline', source: '$x^2$', renderKey: 'k1' },
      { type: 'inline', source: 'See [[Target]]', renderKey: 'k2' },
    ];
    const out = await ts.fragmentImages(tokens, '', '');
    assert.equal(compiledDocs.length, 2, 'Failed lean fragment compile must transparently retry with full default packages');
    assert.doesNotMatch(compiledDocs[0], /stmaryrd/, 'Attempt 1 uses lean preamble');
    assert.match(compiledDocs[1], /stmaryrd/, 'Attempt 2 retries with complete DEFAULT_MATH_PACKAGES');
    assert.equal(out.size, 2);
    assert.equal(annotationCalls, 1, 'getAnnotations must run ONLY for tokens containing [[ wiki links');
    assert.ok(createdCanvases.every(c => c.width === 0 && c.height === 0), 'Every temporary canvas must be zeroed after extraction');
    ts.destroy();
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
});

// ============================================================================
// 80.4 — Beamer lazy base64, deck LRU cache & 3-slide preview cache
// ============================================================================

test('80.4: beamerTexResources uses lazy memoized base64 getter, compileBeamerDeck caches identical decks & invalidates cleanly, and beamer-preview caches adjacent slides', async () => {
  await withNodeWorkerEnv(async () => {
    const res = await beamerTexResources();
    assert.ok(res.length >= 400, `Expected 400+ Beamer resources, got ${res.length}`);
    const sample = res[0];
    const desc = Object.getOwnPropertyDescriptor(sample, 'base64');
    assert.equal(typeof desc?.get, 'function', 'Beamer resource .base64 must be a lazy getter to avoid 10.6 MiB eager encoding');
    const b64 = sample.base64;
    assert.equal(b64, Buffer.from(sample.bytes).toString('base64'), 'Lazy .base64 must decode identically to .bytes');
    assert.equal(sample.base64, b64, 'Repeated .base64 access returns memoized string');

    // compileBeamerDeck LRU cache hit & invalidation
    invalidateBeamerCompileCache();
    let docCalls = 0;
    const fakePdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10]);
    const fakeTs = {
      async document(_source, opts) {
        docCalls++;
        const r = { status: 0, pdf: fakePdf, aux: '', log: 'AXIOM-BEAMER-FRAME:frame-1:1', navigation: null, metrics: { passes: 1 } };
        opts?.onDocumentReady?.(r);
        return r;
      },
    };
    const deck = createBeamerDeck({ title: 'Cache Test Deck' });
    const c1 = await compileBeamerDeck(fakeTs, deck, { incrementalKey: 'v80:b', includeNavigation: false });
    assert.equal(c1.status, 0);
    assert.equal(docCalls, 1);

    const c2 = await compileBeamerDeck(fakeTs, deck, { incrementalKey: 'v80:b', includeNavigation: false });
    assert.equal(c2.status, 0);
    assert.equal(c2.metrics?.cacheHit, true, 'Identical Beamer deck must hit compiled-deck LRU cache');
    assert.equal(docCalls, 1, 'Cache hit must not invoke typesetter.document()');

    // Force bypasses cache
    const c3 = await compileBeamerDeck(fakeTs, deck, { incrementalKey: 'v80:b', includeNavigation: false, useCache: false });
    assert.equal(c3.status, 0);
    assert.equal(docCalls, 2);

    // invalidateNoteResources flushes Beamer deck cache automatically
    invalidateNoteResources();
    const c4 = await compileBeamerDeck(fakeTs, deck, { incrementalKey: 'v80:b', includeNavigation: false });
    assert.equal(c4.status, 0);
    assert.equal(docCalls, 3, 'invalidateNoteResources must invalidate compiled Beamer deck cache');
  });

  const bpSrc = readAsset('beamer-preview.mjs');
  assert.match(bpSrc, /slideCache=new Map\(\)/);
  assert.match(bpSrc, /pruneSlideCache/);
  assert.match(bpSrc, /scheduleAdjacentPrerender/);
  assert.match(bpSrc, /clearSlideCache\(\{force:true\}\)/);
});

// ============================================================================
// 80.5 — TeXyoN hydration preservation, paged-pdf-preview parallelism & app.mjs global caches
// ============================================================================

test('80.5: texyon-live-preview preserves hydrated TextLayer on no-op frames, paged-pdf-preview parallelizes dimensions, and app.mjs wires global caches + prewarm', async () => {
  function makeEl(tag, doc) {
    const props = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      hidden: false,
      children,
      ownerDocument: doc,
      parentNode: null,
      width: 0,
      height: 0,
      style: {
        width: '',
        height: '',
        background: '',
        setProperty(k, v) { props[k] = String(v); },
        getPropertyValue(k) { return props[k] || ''; },
        removeProperty(k) { delete props[k]; },
      },
      setAttribute() {},
      removeAttribute() {},
      append(...nodes) { for (const n of nodes) { n.parentNode = el; children.push(n); } },
      replaceChildren(...nodes) { for (const c of children) c.parentNode = null; children.length = 0; el.append(...nodes); },
      remove() { if (el.parentNode) { const i = el.parentNode.children.indexOf(el); if (i >= 0) el.parentNode.children.splice(i, 1); el.parentNode = null; } },
      getBoundingClientRect: () => ({ top: 0, bottom: 600, left: 0, right: 420, width: 420, height: 600 }),
      scrollIntoView() {},
      addEventListener() {},
      removeEventListener() {},
      getContext: () => ({ clearRect() {}, drawImage() {} }),
    };
    return el;
  }
  const fakeWin = { devicePixelRatio: 1, requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: id => clearTimeout(id) };
  const fakeDoc = { defaultView: fakeWin, fonts: { status: 'loaded', ready: Promise.resolve() }, createElement(tag) { return makeEl(tag, fakeDoc); } };
  let destroyedPdfCount = 0;
  class FakeTextLayer {
    constructor({ container }) { this.container = container; this.textDivs = [fakeDoc.createElement('span')]; }
    async render() {}
    update() {}
    cancel() {}
  }
  const typesetter = {
    pdfjs: { TextLayer: FakeTextLayer },
    async rasterTeXyoNPages() { return { status: 0, rasters: [] }; },
    async continueTeXyoNTail() { return { status: 0, result: null }; },
    async openPDF() {
      return {
        numPages: 1,
        async getPage() {
          return {
            getViewport: ({ scale }) => createPageViewport(419.53, 595.28, scale),
            async getTextContent() { return { items: [], styles: {} }; },
            async getOperatorList() { return {}; },
            commonObjs: { get: () => null },
            cleanup() {},
          };
        },
        async destroy() { destroyedPdfCount++; },
      };
    },
  };
  const container = fakeDoc.createElement('div');
  const scrollRoot = fakeDoc.createElement('div');
  const preview = createTexyonLivePreview({ typesetter, container, scrollRoot });
  const scale = computeRasterScale(420, 419.53, 595.28, 1);
  preview.applyPreview({ slotKey: 's1', compileToken: 1, pageCount: 1, pageSizes: [[419.53, 595.28]], changed: [0], removed: [], rasters: [{ index: 0, bitmap: { width: 420, height: 595 }, scale }], scale, tailPending: false }, 420, { noteId: 'n1' });
  await preview.hydratePDFBytes(new Uint8Array([37, 80, 68, 70]), { noteId: 'n1' });
  assert.equal(destroyedPdfCount, 0);

  // No-op incremental frame preserves hydratedPdf (zero PDF.js teardown)
  preview.applyPreview({ slotKey: 's1', compileToken: 2, pageCount: 1, pageSizes: [[419.53, 595.28]], changed: [], removed: [], rasters: [], scale, tailPending: false }, 420, { noteId: 'n1' });
  assert.equal(destroyedPdfCount, 0, 'No-op TeXyoN frame must preserve hydrated PDF.js TextLayer');

  // Real visual change disposes stale hydration
  preview.applyPreview({ slotKey: 's1', compileToken: 3, pageCount: 1, pageSizes: [[419.53, 595.28]], changed: [0], removed: [], rasters: [{ index: 0, bitmap: { width: 420, height: 595 }, scale }], scale, tailPending: false }, 420, { noteId: 'n1' });
  assert.equal(destroyedPdfCount, 1, 'Visual edit frame must dispose stale hydrated PDF.js TextLayer');
  preview.destroy();

  const pagedSrc = readAsset('paged-pdf-preview.mjs');
  assert.match(pagedSrc, /start\+=8[\s\S]*?Promise\.all\(/, 'paged-pdf-preview parallelizes page dimension reads in batches of 8');
  assert.match(pagedSrc, /while\(job\.running<3&&job\.queue\.size\)/, 'paged-pdf-preview renders up to 3 pages concurrently');

  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /DOCUMENT_CACHE_MAX_ENTRIES=32/);
  assert.match(appSrc, /GLOBAL_FRAGMENT_CACHE_MAX=600/);
  assert.match(appSrc, /FRAGMENT_BATCH_SIZE=60/);
  assert.match(appSrc, /bytesFingerprintCache=new WeakMap\(\)/);
  assert.match(appSrc, /immutableTeXDigest\(bytes\)\|\|knownAttachmentDigest\(bytes\)/);
  assert.match(appSrc, /prewarmCompilerEngine/);
  assert.match(appSrc, /invalidateBeamerCompileCache\(\)/);
});

// ============================================================================
// 80.6 — Provenance-locked upstream files remain 100% untouched
// ============================================================================

test('80.6: Provenance-locked upstream files (LICENSE, busytex_pipeline.js, texyon/{index,splice,worker}.js) remain byte-identical', () => {
  assert.equal(
    sha256File('LICENSE'),
    sha256File('third-party', 'texyon', 'licenses', 'AGPL-3.0.txt'),
    'Root LICENSE must remain byte-identical to canonical AGPL-3.0'
  );
  const busyProv = JSON.parse(fs.readFileSync(path.join(ROOT, 'third-party', 'busytex-provenance.json'), 'utf8'));
  const busyPipeExpected = busyProv.runtimeFiles?.['app/src/main/assets/tex/busytex/busytex_pipeline.js']?.sha256;
  assert.ok(busyPipeExpected);
  assert.equal(sha256File('app', 'src', 'main', 'assets', 'tex', 'busytex', 'busytex_pipeline.js'), busyPipeExpected);

  const tyProv = JSON.parse(fs.readFileSync(path.join(ROOT, 'third-party', 'texyon-provenance.json'), 'utf8'));
  for (const rel of [
    'app/src/main/assets/tex/texyon/index.js',
    'app/src/main/assets/tex/texyon/splice.js',
    'app/src/main/assets/tex/texyon/worker.js',
  ]) {
    const expected = tyProv.runtimeFiles?.[rel]?.sha256;
    assert.ok(expected, `Expected provenance SHA-256 for ${rel}`);
    assert.equal(sha256File(...rel.split('/')), expected, `${rel} must remain byte-identical`);
  }
});

// ============================================================================
// 80.7 — Background navigation deadlock guard & fragment timeout non-retry guard
// ============================================================================

test('80.7: Background navigation tracks bgNavRunningContext cleanly and fragmentImages never retries timeouts or aborts', async () => {
  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /let bgNavTimer=null,bgNavPromise=null,bgNavPendingContext=null,bgNavRunningContext=null;/);
  assert.match(appSrc, /const sameBgNavTarget=\(a,b\)=>Boolean\(/);
  assert.match(appSrc, /if\(sameBgNavTarget\(bgNavRunningContext,ctx\)\)return bgNavPromise;/);
  assert.match(appSrc, /if\(bgNavPromise===promise\)\{bgNavPromise=null;bgNavRunningContext=null;\}/);
  assert.match(appSrc, /if\(!effectiveFragmentsOnly\)\{clearTimeout\(bgNavTimer\);bgNavTimer=null;/);

  // Behavioral proof: fragmentImages must NOT retry forceFullPackages on timeout (124) or closed/aborted (-254)
  for (const [status, label] of [[124, 'timeout'], [-254, 'aborted']]) {
    const ts = new Typesetter({ lazyEngine: true, usePool: false });
    let calls = 0;
    ts.engine = {
      load: async () => {},
      close() {},
      compile: async () => {
        calls++;
        return { status, pdf: null, aux: '', log: `Simulated ${label}` };
      },
    };
    await assert.rejects(
      () => ts.fragmentImages([{ type: 'inline', source: '$x^2$', renderKey: 'k' }], '', ''),
      new RegExp(`Simulated ${label}`)
    );
    assert.equal(calls, 1, `fragmentImages must fail fast without retrying forceFullPackages on ${label} (${status})`);
    ts.destroy();
  }
});
