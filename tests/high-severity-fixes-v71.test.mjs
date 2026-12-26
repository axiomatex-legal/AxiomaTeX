import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { VaultStore as RendererVaultStore } from '../app/src/main/assets/vault-store.mjs';
import { pdfAppearanceForNote } from '../app/src/main/assets/appearance.mjs';
import { makeNoteDocument } from '../app/src/main/assets/layout.mjs';
import {
  documentIdentityPreamble,
  stripDocumentIdentityPreamble,
  documentIdentityPreambleSpans,
  readDocumentIdentity,
} from '../app/src/main/assets/document-identity.mjs';
import { deleteNoteTransaction, undoNoteDeletion } from '../app/src/main/assets/workspace-model.mjs';
import { TexyonEngineAdapter } from '../app/src/main/assets/tex/texyon-engine.mjs';
import { createTexyonLivePreview, computeRasterScale } from '../app/src/main/assets/texyon-live-preview.mjs';
import { compilerError } from '../app/src/main/assets/tex-error.mjs';
import {
  tokenizeLatex,
  findDelimiterMatches,
  collectCommandUsage,
  commandCompletions,
} from '../app/src/main/assets/editor-tools.mjs';
import { normalizeDrawingProject } from '../app/src/main/assets/drawing-model.mjs';
import { createDrawingPanel } from '../app/src/main/assets/drawing-panel.mjs';
import { stripCssComments } from './test-helpers.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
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
    createElement(tag) { const e = makeEl(tag); e.ownerDocument = doc; return e; },
    body: null,
    head: null,
    querySelector() { return null; },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.body = makeEl('body'); doc.body.ownerDocument = doc;
  doc.head = makeEl('head'); doc.head.ownerDocument = doc;
  const origMakeEl = makeEl;
  return {
    win,
    doc,
    makeEl: (tag, attrs) => { const e = origMakeEl(tag, attrs); e.ownerDocument = doc; return e; },
  };
}

// ============================================================================
// 71.1 (Fix #1) — Document Identity dialog crash on untouched imported full docs
// ============================================================================

test('71.1 (Fix #1): pdfAppearanceForNote returns undefined on untouched full docs and app.mjs Document dialog guards null/undefined safely', () => {
  const importedFullDoc = {
    id: 'imp-1',
    title: 'Imported Paper',
    source: '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}',
  };
  assert.equal(
    pdfAppearanceForNote(importedFullDoc, { themeId: 'mauve' }),
    undefined,
    'Untouched imported full document keeps source layout (pdfAppearanceForNote returns undefined)',
  );
  assert.equal(
    pdfAppearanceForNote(importedFullDoc, { themeId: 'default' }),
    undefined,
  );

  const appJs = readAsset('app.mjs');
  assert.match(
    appJs,
    /getContext:\(\)=>\{const cur=activeNote\(\);if\(!cur\)return \{\};return \{vaultId:store\.info\.token,noteId:activeId,title:cur\.title,isBeamer:isFrame,documentIdentity:resolveDocumentIdentity\(cur\),source:cur\.source,paperColor:pdfAppearance\(cur\)\?\.paperColor\|\|'#ffffff'\};\}/,
    'app.mjs Document Identity getContext must guard null activeNote and optional-chain pdfAppearance(cur)?.paperColor || "#ffffff"',
  );
});

// ============================================================================
// 71.2 (Fix #2) — VaultStore failed save notification gating & Render pane ghost-note prevention
// ============================================================================

test('71.2 (Fix #2): VaultStore.save suppresses premature subscriber notification on failed save unless notifyOnFailure:true, and app.mjs/workspace.mjs prevent Render ghost-note creation', () => {
  let allowSave = true;
  const initialVault = {
    schemaVersion: 1,
    activeId: 'n1',
    settings: {},
    notes: [
      { id: 'n1', title: 'Ordinary Note', source: 'Alpha', updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'r1', kind: 'render', title: 'Render Doc', source: '\\documentclass{article}', updatedAt: '2026-01-01T00:00:00.000Z' },
    ],
  };
  let persistedRaw = JSON.stringify(initialVault);
  const native = {
    vaultInfo() { return { id: 'v1', token: 'tok-1', name: 'Test', path: '', legacy: false }; },
    readVault() { return persistedRaw; },
    saveVault(raw) {
      if (!allowSave) return false;
      persistedRaw = raw;
      return true;
    },
  };
  const store = new RendererVaultStore(native);
  const events = [];
  store.subscribe(ev => events.push(ev));

  // 1. Successful save notifies normally
  assert.equal(store.save('test-ok'), true);
  assert.equal(events.length, 1);
  assert.equal(events[0].origin, 'test-ok');
  assert.equal(events[0].saved, true);

  // 2. Failed transactional save (default notifyOnFailure=false) MUST NOT notify subscribers before rollback!
  allowSave = false;
  store.current.notes[0].source = 'Beta-unsaved';
  assert.equal(store.save('graph-delete-fail'), false);
  assert.equal(events.length, 1, 'Failed save without notifyOnFailure must NOT fire subscribers with unrolled-back state');

  // 3. Failed flush with {notifyOnFailure: true} DOES notify subscribers so UI shows save-error status
  assert.equal(store.save('flush', { notifyOnFailure: true }), false);
  assert.equal(events.length, 2, 'Failed flush with notifyOnFailure:true must broadcast error status');
  assert.equal(events[1].origin, 'flush');
  assert.equal(events[1].saved, false);

  // 4. Deleting the last render doc alongside an ordinary note leaves zero render notes (no scratch note) and Undo restores cleanly
  const tx = deleteNoteTransaction(store.current, 'r1', { emptyId: 'unused-scratch' });
  assert.equal(tx.scratchId, null);
  assert.equal(store.current.notes.filter(n => n.kind === 'render').length, 0);
  const undoRes = undoNoteDeletion(store.current, tx);
  assert.deepEqual(undoRes, { restored: true, skipped: 0 });
  assert.equal(store.current.notes.filter(n => n.kind === 'render').length, 1);

  // 5. Verify app.mjs & workspace.mjs never push an untracked 'Untitled document' in store.subscribe or call persist() on passive switch
  const appJs = readAsset('app.mjs');
  const wsJs = readAsset('workspace.mjs');
  assert.doesNotMatch(appJs, /vault\.notes\.unshift\(note\)/, 'app.mjs subscribe must never unshift untracked ghost notes into vault.notes');
  assert.match(appJs, /function openNote\(id,\{persistChange=true\}=\{\}\)/);
  assert.match(appJs, /if\(!paneVisible\)\{\s*if\(fallback\)\{activeId=fallback\.id;pendingHiddenOpen=true;/);
  assert.match(appJs, /pendingHiddenOpen=false;/);
  assert.match(wsJs, /store\.save\('flush',\{notifyOnFailure:true\}\)/);
  assert.match(wsJs, /if\(mode==='render'\)/);
  assert.match(wsJs, /openNote\?\.\(fallback\.id,\{persistChange:false\}\)/);
});

// ============================================================================
// 71.3 (Fix #3) — TeXyoN multi-page hydration & exportPdf lastPageCount sync
// ============================================================================

test('71.3 (Fix #3): TexyonEngineAdapter.exportPdf syncs slot.lastPageCount from tail & returns pageCount/pageSizes; texyon-live-preview reconciles multi-page hydration', async () => {
  const closedBitmaps = [];
  const rasteredRequests = [];
  const adapter = new TexyonEngineAdapter({
    createEngine: async () => ({
      async compile() {
        return {
          outcome: 'ok',
          published: true,
          pageCount: 2,
          pageSizes: [[419.53, 595.28], [419.53, 595.28]],
          changed: [0, 1],
          removed: [],
          rasters: [{ index: 0, bitmap: makeFakeBitmap('c0') }],
          tailPending: true,
          stats: { unsupportedPages: 0 },
          diagnostics: [],
          log: '',
          elapsedMs: 10,
        };
      },
      async raster(pages, scale) {
        rasteredRequests.push({ pages: [...pages], scale });
        return pages.map(index => ({ index, bitmap: makeFakeBitmap(`r-${index}`) }));
      },
      async continueTail() {
        return { done: true, pageCount: 5, pageSizes: Array.from({ length: 5 }, () => [419.53, 595.28]), changed: [2, 3, 4], rasters: [], tailPending: false };
      },
      async exportPdf() {
        const bm1 = makeFakeBitmap('tail-1');
        const bm2 = makeFakeBitmap('tail-2');
        closedBitmaps.push(bm1, bm2);
        return {
          pdf: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]),
          tail: [
            { pageCount: 3, pageSizes: Array.from({ length: 3 }, () => [419.53, 595.28]), rasters: [{ index: 2, bitmap: bm1 }] },
            { pageCount: 5, pageSizes: Array.from({ length: 5 }, () => [419.53, 595.28]), rasters: [{ index: 4, bitmap: bm2 }] },
          ],
          elapsedMs: 18,
        };
      },
      cancel() {},
      async close() {},
    }),
  });

  // 1. Initial compile reports only 2 pages (tailPending: true)
  const c1 = await adapter.compile('\\documentclass{article}\\begin{document}Five pages\\end{document}', {
    incrementalKey: 'slot-5p',
    previewOnly: true,
    viewport: [0, 1],
    scale: 1.5,
  });
  assert.equal(c1.status, 0);
  assert.equal(c1.preview.pageCount, 2);
  c1.preview.rasters.forEach(r => r.bitmap.close());

  // 2. exportPdf finishes tail -> 5 pages -> must update slot.lastPageCount, return pageCount/pageSizes, AND close every tail bitmap!
  const exp = await adapter.exportPdf('slot-5p', { expectedToken: c1.preview.compileToken });
  assert.equal(exp.status, 0);
  assert.equal(exp.pageCount, 5, 'exportPdf must surface finalPass.pageCount');
  assert.equal(exp.pageSizes.length, 5, 'exportPdf must surface finalPass.pageSizes');
  assert.ok(closedBitmaps.every(bm => bm.closed), 'exportPdf must close every tail ImageBitmap');

  // 3. Subsequent rasterPages([2, 3, 4]) MUST NOT drop pages >= 2!
  const rp = await adapter.rasterPages('slot-5p', [2, 3, 4], 1.5);
  assert.equal(rp.status, 0);
  assert.deepEqual(rp.rasters.map(r => r.index), [2, 3, 4], 'rasterPages must honor updated lastPageCount=5 after exportPdf');
  rp.rasters.forEach(r => r.bitmap.close());
  await adapter.close();

  // 4. texyon-live-preview hydratePDFBytes reconciles 2-page DOM up to 5-page PDF and invokes onPage + onTailProgress
  const { doc } = makeMiniDom({
    devicePixelRatio: 2,
    requestAnimationFrame: cb => setTimeout(cb, 0),
    cancelAnimationFrame: id => clearTimeout(id),
  });
  doc.fonts = { status: 'loaded', ready: Promise.resolve() };
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const el = origCreate(tag);
    el.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 420, width: 420, height: 800 });
    if (tag === 'canvas') {
      const mock = makeMockCanvas(420, 600);
      el.getContext = mock.canvas.getContext;
    }
    return el;
  };
  const container = doc.createElement('div');
  const scrollRoot = doc.createElement('div');
  const tailUpdates = [];
  const onPageIndices = [];

  const livePreview = createTexyonLivePreview({
    typesetter: {
      async rasterTeXyoNPages(_slot, pages) { return { status: 0, rasters: pages.map(index => ({ index, bitmap: makeFakeBitmap(`p-${index}`) })) }; },
      async continueTeXyoNTail() { return { status: 0, done: true, pageCount: 2, pageSizes: [[419.53, 595.28], [419.53, 595.28]], changed: [], rasters: [] }; },
      async openPDF() {
        return {
          numPages: 5,
          async getPage() {
            return {
              getViewport({ scale }) { return { width: 419.53 * scale, height: 595.28 * scale }; },
              async getOperatorList() { return { fnArray: [], argsArray: [] }; },
              async getTextContent() { return { items: [], styles: {} }; },
              cleanup() {},
            };
          },
          async destroy() {},
        };
      },
      async renderTextLayer() { return { textDivs: [], cancel() {} }; },
    },
    container,
    scrollRoot,
    onTailProgress: info => tailUpdates.push(info),
    onPage: view => onPageIndices.push(view.pageNumber),
  });

  const targetScale = computeRasterScale(420, 419.53, 595.28, 2);
  livePreview.applyPreview({
    slotKey: 'slot-5p',
    compileToken: 1,
    pageCount: 2,
    pageSizes: [[419.53, 595.28], [419.53, 595.28]],
    changed: [0, 1],
    removed: [],
    rasters: [{ index: 0, bitmap: makeFakeBitmap('p0'), scale: targetScale }],
    scale: targetScale,
    tailPending: true,
  }, 420, { noteId: 'n-5p' });
  assert.equal(container.children.length, 2);

  // Hydrate with a 5-page PDF where context has no pageSizes hint (exercises pdf.getPage(i+1).getViewport fallback!)
  const hydrated = await livePreview.hydratePDFBytes(new Uint8Array([37, 80, 68, 70]), {
    noteId: 'n-5p',
    preview: { slotKey: 'slot-5p', compileToken: 1, pageCount: 2 },
  });
  assert.equal(hydrated, true);
  assert.equal(container.children.length, 5, 'hydratePDFBytes must grow DOM from 2 to 5 pages');
  assert.ok(onPageIndices.includes(3) && onPageIndices.includes(4) && onPageIndices.includes(5), 'onPage (1-based page numbers) must run for newly added pages 3-5');
  assert.ok(tailUpdates.some(u => u.pageCount === 5 && u.tailPending === false), 'onTailProgress must notify app.mjs of reconciled 5-page count');
  livePreview.destroy();

  // 5. Verify app.mjs compares (slotKey, compileToken) instead of object identity so onTailProgress never aborts in-flight export
  const appJs = readAsset('app.mjs');
  assert.match(appJs, /latestTexyonPreview\?\.slotKey===previewSnapshot\.slotKey&&latestTexyonPreview\?\.compileToken===previewSnapshot\.compileToken/);
});

// ============================================================================
// 71.4 (Fix #4) — BusyTeX raw exit-code recovery & unprefixed fatal compilerError
// ============================================================================

test('71.4 (Fix #4): axiom-busytex-worker restores raw non-zero exit codes on TeX/BibTeX errors while keeping draft uncited BibTeX8 green, and compilerError extracts unprefixed fatals', () => {
  // Load axiom-busytex-worker.js helpers inside an isolated VM sandbox without touching upstream busytex_pipeline.js
  const workerSource = readAsset('tex/busytex/axiom-busytex-worker.js');
  const sandbox = {
    self: {},
    importScripts() {},
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Uint8Array,
    console,
  };
  sandbox.self = sandbox;
  vm.runInNewContext(workerSource, sandbox, { filename: 'axiom-busytex-worker.js' });

  // Simulate upstream BusytexPipeline._run_cmd masking rawExitCode=1 to exit_code=0 when main.xdv exists
  function makeMockPipeline({ rawExitCode, returnedExitCode = 0, logText = '', stderr = '', stdout = '' }) {
    const pipeline = {
      _run_cmd(Module, _FS, cmd, _errs, _verbose, _logPath, _blgPath, _auxPath, _bblPath, _mem, logs) {
        Module.callMainWithRedirects(cmd);
        logs.push({ cmd: cmd.join(' '), log: logText, stderr, stdout, exit_code: returnedExitCode });
        return { exit_code: returnedExitCode };
      },
    };
    sandbox.installRawExitCodeGuard(pipeline);
    const Module = { callMainWithRedirects() { return { exit_code: rawExitCode }; } };
    return { pipeline, Module };
  }

  // Case A: xelatex page-2 fatal error masked as 0 -> restored to 1
  {
    const logs = [];
    const { pipeline, Module } = makeMockPipeline({
      rawExitCode: 1,
      returnedExitCode: 0,
      logText: '[1]\n! Undefined control sequence.\nl.12 \\bogusMacro\nOutput written on main.xdv (1 page, 504 bytes).',
    });
    const out = pipeline._run_cmd(Module, {}, ['xelatex', 'main.tex'], [], false, 'main.log', '', '', '', '', logs);
    assert.equal(out.exit_code, 1, 'Masked xelatex fatal error must be restored to raw exit_code 1');
    assert.equal(logs[0].exit_code, 1);
  }

  // Case B: xelatex warning-only / clean exit_code 0 -> stays 0
  {
    const logs = [];
    const { pipeline, Module } = makeMockPipeline({
      rawExitCode: 0,
      returnedExitCode: 0,
      logText: 'Overfull \\hbox (2.0pt too wide)\nOutput written on main.xdv (2 pages, 1800 bytes).',
    });
    const out = pipeline._run_cmd(Module, {}, ['xelatex', 'main.tex'], [], false, 'main.log', '', '', '', '', logs);
    assert.equal(out.exit_code, 0);
  }

  // Case C: bibtex8 exit_code 2 on missing .bib file -> restored to 2
  {
    const logs = [];
    const { pipeline, Module } = makeMockPipeline({
      rawExitCode: 2,
      returnedExitCode: 0,
      logText: "I couldn't open database file missing.bib\n---line 4 of file main.aux",
    });
    const out = pipeline._run_cmd(Module, {}, ['bibtex8', 'main.aux'], [], false, '', 'main.blg', '', '', '', logs);
    assert.equal(out.exit_code, 2, 'Real bibtex8 fatal error must be restored to exit_code 2');
    assert.equal(logs[0].exit_code, 2);
  }

  // Case D: bibtex8 exit_code 2 ONLY because of draft uncited \bibliography -> MUST STAY 0!
  {
    const logs = [];
    const { pipeline, Module } = makeMockPipeline({
      rawExitCode: 2,
      returnedExitCode: 0,
      logText: 'This is 8-bit Big BibTeX version 0.99d\nThe top-level auxiliary file: main.aux\nI found no \\citation commands---while reading file main.aux',
    });
    const out = pipeline._run_cmd(Module, {}, ['bibtex8', 'main.aux'], [], false, '', 'main.blg', '', '', '', logs);
    assert.equal(out.exit_code, 0, 'Uncited draft document with \\bibliography must stay green (exit_code 0)');
  }

  // Case E: bibtex8 exit_code 1 (warnings only) -> stays 0
  {
    const logs = [];
    const { pipeline, Module } = makeMockPipeline({
      rawExitCode: 1,
      returnedExitCode: 0,
      logText: 'Warning--empty year in knuth1984',
    });
    const out = pipeline._run_cmd(Module, {}, ['bibtex8', 'main.aux'], [], false, '', 'main.blg', '', '', '', logs);
    assert.equal(out.exit_code, 0);
  }

  // Case F: extractRawTexLog prefers earlier fatal TeX log over cascaded xdvipdfmx missing-xdv message
  const rawLog = sandbox.extractRawTexLog({
    logs: [
      { cmd: 'xelatex main.tex', exit_code: 1, log: '! LaTeX Error: Environment foo undefined.\nl.5 \\begin{foo}' },
      { cmd: 'xdvipdfmx -o main.pdf main.xdv', exit_code: 1, stderr: 'xdvipdfmx:fatal: Unable to open "main.xdv".' },
    ],
  });
  assert.match(rawLog, /Environment foo undefined/, 'extractRawTexLog must surface root TeX error over cascaded xdvipdfmx missing-xdv');

  // Case G: compilerError parses unprefixed xdvipdfmx:fatal: and BibTeX8 errors while preserving ! and Lua priority
  const xdvErr = compilerError('xdvipdfmx:warning: Minor font metric warning.\nxdvipdfmx:fatal: Cannot read image file "bad.png".\nOutput file removed.');
  assert.match(xdvErr.summary, /xdvipdfmx:fatal: Cannot read image file "bad\.png"/);

  const bibErr = compilerError("This is 8-bit Big BibTeX version 0.99d\nThe top-level auxiliary file: main.aux\nI couldn't open database file refs.bib\n(There was 1 error message)");
  assert.match(bibErr.summary, /I couldn't open database file refs\.bib/);

  const bangErr = compilerError('xdvipdfmx:fatal: Unable to open "main.xdv".\n! Undefined control sequence.\nl.7 \\nope');
  assert.match(bangErr.summary, /Undefined control sequence/, '! TeX errors keep priority over unprefixed fallbacks');
});

// ============================================================================
// 71.5 (Fix #5) — Cross-engine PDF watermark support & byte-identical pdflatex
// ============================================================================

test('71.5 (Fix #5): documentIdentityPreamble emits engine-native watermarks across all 4 engines, preserves pdflatex byte-parity, and round-trips strip/spans cleanly', () => {
  const identity = {
    watermark: { enabled: true, text: 'CONFIDENTIAL', colorMode: 'manual', color: '#445566', opacity: 0.2, fontSize: 48, angle: 35, pages: 'all', fontFamily: 'sans' },
  };

  // 1. PDFLaTeX retains exact pdfTeX primitives and omits "compiler" key in metadata JSON
  const pdfPre = documentIdentityPreamble(identity, { title: 'Note', paperColor: '#ffffff', compiler: 'pdflatex' });
  assert.match(pdfPre, /\\pdfliteral direct\{q \/AXWM gs\}/);
  assert.match(pdfPre, /\\immediate\\pdfxform/);
  assert.match(pdfPre, /\\pdfrefxform\\AxiomaTeXWatermarkObject/);
  const pdfMetaLine = pdfPre.split('\n')[1];
  const pdfMetaJson = JSON.parse(decodeURIComponent(pdfMetaLine.replace('% AXIOMATEX DOCUMENT IDENTITY: ', '')));
  assert.equal(Object.hasOwn(pdfMetaJson, 'compiler'), false, 'pdflatex metadata must omit compiler key for byte-identical legacy parity');

  // 2. LuaLaTeX emits native LuaHBTeX \pdfextension literal + \saveboxresource + \useboxresource (zero pdfTeX primitives!)
  const luaPre = documentIdentityPreamble(identity, { title: 'Note', paperColor: '#ffffff', compiler: 'lualatex' });
  assert.match(luaPre, /\\pdfextension literal direct\{q \/AXWM gs\}/);
  assert.match(luaPre, /\\saveboxresource attr\{\/Group << \/S \/Transparency \/I true \/K false >>\}/);
  assert.match(luaPre, /\\useboxresource\\AxiomaTeXWatermarkObject/);
  assert.doesNotMatch(luaPre, /\\pdfliteral|\\pdfxform|\\pdfrefxform/);

  // 3. XeLaTeX emits depth-normalized xdvipdfmx bxobj/exobj/uxobj Form XObject specials (zero pdfTeX primitives!)
  const xePre = documentIdentityPreamble(identity, { title: 'Note', paperColor: '#ffffff', compiler: 'xelatex' });
  assert.match(xePre, /\\raise\\dp\\AxiomaTeXWatermarkBox\\box\\AxiomaTeXWatermarkBox/);
  assert.match(xePre, /\\special\{pdf:bxobj @axwmobj/);
  assert.match(xePre, /\\special\{pdf:uxobj @axwmobj\}/);
  assert.doesNotMatch(xePre, /\\pdfliteral|\\pdfxform|\\pdfrefxform|\\pdfextension/);

  // 4. TeXyoN emits pure LaTeX shipout/background + paper-blended color (zero pdfTeX primitives & zero pdf: specials so XDV rasterizer stays at 0 unsupportedPages!)
  const tyPre = documentIdentityPreamble(identity, { title: 'Note', paperColor: '#ffffff', compiler: 'texyon' });
  assert.match(tyPre, /\\AddToHook\{shipout\/background\}\[axiomatex-watermark\]/);
  assert.match(tyPre, /\\DeclareHookRule\{shipout\/background\}\{axiomatex-pagecolor\}\{before\}\{axiomatex-watermark\}/);
  assert.doesNotMatch(tyPre, /\\pdfliteral|\\pdfxform|\\pdfrefxform|\\pdfextension|\\special\{pdf:bxobj/);

  // 5. stripDocumentIdentityPreamble & documentIdentityPreambleSpans round-trip cleanly on all 4 engines!
  for (const [engine, pre] of [['pdflatex', pdfPre], ['lualatex', luaPre], ['xelatex', xePre], ['texyon', tyPre]]) {
    const wrapped = `\\documentclass{article}\n${pre}\n\\begin{document}\nBody\n\\end{document}`;
    const spans = documentIdentityPreambleSpans(wrapped);
    assert.equal(spans.length, 1, `documentIdentityPreambleSpans must match generated ${engine} block`);
    assert.equal(stripDocumentIdentityPreamble(wrapped), '\\documentclass{article}\n\n\\begin{document}\nBody\n\\end{document}');
    assert.equal(readDocumentIdentity(wrapped)?.watermark?.text, 'CONFIDENTIAL');
  }

  // 6. Both layout.mjs (makeNoteDocument) and desktop/vault-store.cjs (formatManagedNoteTex) forward compiler!
  const { formatManagedNoteTex } = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));
  for (const engine of ['xelatex', 'lualatex', 'texyon']) {
    const docTex = makeNoteDocument('Body text.', { title: 'T', compiler: engine, documentIdentity: identity });
    assert.doesNotMatch(docTex, /\\pdfliteral|\\pdfxform|\\pdfrefxform/, `makeNoteDocument(${engine}) must emit zero pdfTeX watermark primitives`);
    const managedTex = formatManagedNoteTex({ id: 'n1', title: 'T', source: 'Body text.', compiler: engine, documentIdentity: identity }, {});
    assert.doesNotMatch(managedTex, /\\pdfliteral|\\pdfxform|\\pdfrefxform/, `formatManagedNoteTex(${engine}) must emit zero pdfTeX watermark primitives`);
  }
});

// ============================================================================
// 71.6 (Fix #6) — LaTeX command tokenizer `_` and `:` restricted to \ExplSyntaxOn
// ============================================================================

test('71.6 (Fix #6): tokenizeLatex, findDelimiterMatches, collectCommandUsage, and commandCompletions stop commands before _ and : outside \\ExplSyntaxOn while preserving LaTeX3 expl3 blocks', () => {
  // 1. Subscripted math delimiters pair cleanly with zero unmatched errors!
  for (const src of [
    '$\\lVert x \\rVert_2$',
    '$\\langle x, y \\rangle_V$',
    '$\\lvert a \\rvert_p + \\lfloor x \\rfloor_k + \\lceil y \\rceil_m$',
  ]) {
    const res = findDelimiterMatches(src, { start: 1, end: 1 });
    assert.equal(res.unmatched.length, 0, `Expected zero unmatched delimiters in: ${src}`);
    assert.ok(res.pairs.length >= 1, `Expected matched delimiter pairs in: ${src}`);
  }

  // 2. \sum_i and \phi: tokenize cleanly as \sum / \phi (not \sum_i / \phi:)
  const mathSrc = '$\\sum_i a_i + \\phi: X \\to Y$';
  const mathTokens = tokenizeLatex(mathSrc).filter(t => t.type === 'command');
  assert.deepEqual(mathTokens.map(t => t.name), ['sum', 'phi', 'to']);

  const usage = collectCommandUsage([mathSrc]);
  assert.equal(usage.commands.has('sum'), true);
  assert.equal(usage.commands.has('sum_i'), false, 'collectCommandUsage must not pollute commands with sum_i');
  assert.equal(usage.commands.has('phi'), true);
  assert.equal(usage.commands.has('phi:'), false, 'collectCommandUsage must not pollute commands with phi:');

  // 3. Completion before subscript `_i` must NOT overwrite `_i`!
  const editSrc = '$\\su_i$';
  const suCursor = editSrc.indexOf('_');
  const comps = commandCompletions(editSrc, { start: suCursor, end: suCursor });
  const sumComp = comps.find(c => c.name === 'sum');
  assert.ok(sumComp, 'Typing \\su before _i must still suggest \\sum');
  assert.equal(sumComp.range.end, suCursor, 'Accepting \\sum before _i must stop before _i');

  // 4. Inside \ExplSyntaxOn ... \ExplSyntaxOff, LaTeX3 commands with `_` and `:` tokenize & collect intact!
  const explSrc = [
    '\\ExplSyntaxOn_local', // must NOT toggle expl3!
    '$\\lVert x \\rVert_2$',
    '% \\ExplSyntaxOn',     // commented out — must NOT toggle expl3!
    '$\\langle u, v \\rangle_H$',
    '\\ExplSyntaxOn',
    '\\cs_new:Npn \\my_func:nn #1#2 { #1 + #2 }',
    '\\ExplSyntaxOff',
    '$\\lVert y \\rVert_3$',
  ].join('\n');
  const explTokens = tokenizeLatex(explSrc).filter(t => t.type === 'command').map(t => t.name);
  assert.ok(explTokens.includes('cs_new:Npn'), 'Inside \\ExplSyntaxOn, \\cs_new:Npn must stay one token');
  assert.ok(explTokens.includes('my_func:nn'), 'Inside \\ExplSyntaxOn, \\my_func:nn must stay one token');
  assert.ok(explTokens.includes('rVert') && !explTokens.includes('rVert_2') && !explTokens.includes('rVert_3'), 'Outside \\ExplSyntaxOn, \\rVert must stop before _2 and _3');

  const explDelims = findDelimiterMatches(explSrc, { start: 0, end: 0 });
  assert.equal(explDelims.unmatched.length, 0, 'All delimiters outside \\ExplSyntaxOn (before, after commented \\ExplSyntaxOn, and after \\ExplSyntaxOff) must pair cleanly');

  const explUsage = collectCommandUsage([explSrc]);
  assert.equal(explUsage.commands.has('cs_new:Npn'), true);
  assert.equal(explUsage.commands.has('rVert_3'), false);

  // 5. Autocomplete inside \ExplSyntaxOn still completes LaTeX3 macros with _ and :
  const explPrefixSrc = '\\ExplSyntaxOn\n\\cs_new:Np';
  const explComps = commandCompletions(explPrefixSrc, { start: explPrefixSrc.length, end: explPrefixSrc.length }, {
    sources: ['\\ExplSyntaxOn\n\\cs_new:Npn \\foo:n #1{#1}\n\\ExplSyntaxOff'],
  });
  assert.ok(explComps.some(c => c.name === 'cs_new:Npn'), 'Autocomplete inside \\ExplSyntaxOn must suggest \\cs_new:Npn');
});

// ============================================================================
// 71.7 (Fix #7) — Figure Studio 6 silent no-op property reset controls
// ============================================================================

test('71.7 (Fix #7): Figure Studio reset controls delete optional properties cleanly, commit undoable history, and survive normalizeDrawingProject', () => {
  const { makeEl } = makeMiniDom();
  const root = makeEl('div');
  const initialProject = normalizeDrawingProject({
    name: 'Reset Test',
    width: 960,
    height: 640,
    items: [
      { id: 'rect1', type: 'rectangle', layerId: 'layer-1', color: '#111827', fill: '#dbeafe', fillOpacity: 0.4, hatch: 'diagonal', thickness: 2, x1: 40, y1: 40, x2: 180, y2: 140 },
      { id: 'pen1', type: 'pen', layerId: 'layer-1', color: '#111827', thickness: 3, smooth: true, points: [{ x: 240, y: 60 }, { x: 300, y: 60 }, { x: 360, y: 60 }] },
      { id: 'line1', type: 'line', layerId: 'layer-1', color: '#111827', thickness: 2, arrowStart: 'filled', arrowEnd: 'open', arrowMid: 'forward', x1: 420, y1: 60, x2: 560, y2: 60 },
      { id: 'dot1', type: 'point-dot', layerId: 'layer-1', color: '#111827', thickness: 3, hollow: true, x1: 632, y1: 72, x2: 648, y2: 88 },
      { id: 'cube1', type: 'solid-cube', layerId: 'layer-1', color: '#111827', thickness: 2, hiddenEdges: false, x1: 700, y1: 40, x2: 840, y2: 160 },
    ],
  });

  const commits = [];
  const panel = createDrawingPanel({
    root,
    project: initialProject,
    drawingId: 'draw-resets',
    onChange: p => commits.push(p),
  });

  try {
    const q = sel => root.querySelector(sel);
    const overlay = q('[data-dp="overlay"]');
    const selectClick = (x, y) => {
      q('[data-dp-slot="select"]').click();
      overlay.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {} });
      overlay.dispatchEvent({ type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {} });
    };
    const itemById = id => panel.getProject().items.find(i => i.id === id);

    // 1 & 2. Rectangle: reset fill-opacity -> 1 and hatch -> 'none'
    selectClick(110, 90);
    assert.equal(itemById('rect1').fillOpacity, 0.4);
    assert.equal(itemById('rect1').hatch, 'diagonal');
    q('[data-dp="fill-opacity"]').value = '1';
    q('[data-dp="fill-opacity"]').dispatchEvent({ type: 'change' });
    assert.equal(Object.hasOwn(itemById('rect1'), 'fillOpacity'), false, 'fill-opacity=1 must delete fillOpacity key');
    assert.equal(Object.hasOwn(normalizeDrawingProject(panel.getProject()).items.find(i => i.id === 'rect1'), 'fillOpacity'), false);

    q('[data-dp="hatch"]').value = 'none';
    q('[data-dp="hatch"]').dispatchEvent({ type: 'change' });
    assert.equal(Object.hasOwn(itemById('rect1'), 'hatch'), false, 'hatch=none must delete hatch key');

    // Undo restores hatch cleanly!
    q('[data-dp="undo"]').click();
    assert.equal(itemById('rect1').hatch, 'diagonal', 'Undo must restore cleared hatch');

    // 3. Pen: uncheck smooth-pen -> deletes smooth
    selectClick(300, 60);
    assert.equal(itemById('pen1').smooth, true);
    q('[data-dp="smooth-pen"]').checked = false;
    q('[data-dp="smooth-pen"]').dispatchEvent({ type: 'change' });
    assert.equal(Object.hasOwn(itemById('pen1'), 'smooth'), false, 'Unchecking smooth-pen must delete smooth key');

    // 4. Line: reset arrow-start, arrow-end, arrow-mid -> 'none'
    selectClick(490, 60);
    assert.equal(itemById('line1').arrowStart, 'filled');
    assert.equal(itemById('line1').arrowEnd, 'open');
    assert.equal(itemById('line1').arrowMid, 'forward');
    for (const [dp, prop] of [['arrow-start', 'arrowStart'], ['arrow-end', 'arrowEnd'], ['arrow-mid', 'arrowMid']]) {
      q(`[data-dp="${dp}"]`).value = 'none';
      q(`[data-dp="${dp}"]`).dispatchEvent({ type: 'change' });
      assert.equal(Object.hasOwn(itemById('line1'), prop), false, `${dp}=none must delete ${prop} key`);
    }

    // 5. Point dot: uncheck point-hollow -> deletes hollow
    selectClick(640, 80);
    assert.equal(itemById('dot1').hollow, true);
    q('[data-dp="point-hollow"]').checked = false;
    q('[data-dp="point-hollow"]').dispatchEvent({ type: 'change' });
    assert.equal(Object.hasOwn(itemById('dot1'), 'hollow'), false, 'Unchecking point-hollow must delete hollow key');

    // 6. 3D cube: re-check solid-hidden -> deletes hiddenEdges (default visible)
    selectClick(700, 100);
    assert.equal(itemById('cube1').hiddenEdges, false);
    q('[data-dp="solid-hidden"]').checked = true;
    q('[data-dp="solid-hidden"]').dispatchEvent({ type: 'change' });
    assert.equal(Object.hasOwn(itemById('cube1'), 'hiddenEdges'), false, 'Re-checking solid-hidden must delete hiddenEdges:false key');
    assert.ok(commits.length >= 8, 'Every reset must commit to history/onChange');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 71.8 (Fix #8) — Figure Studio stale mathDraft.noteId opening wrong linked note
// ============================================================================

test('71.8 (Fix #8): Closing or applying Math Editor clears mathDraft so Open linked opens the selected label and Unlink does not fall back to item.noteId', async () => {
  const { makeEl } = makeMiniDom();
  const root = makeEl('div');
  const openedNoteIds = [];

  const mathProject = normalizeDrawingProject({
    name: 'Math Links',
    width: 960,
    height: 640,
    items: [
      { id: 'mA', type: 'math', layerId: 'layer-1', latex: 'x^2', x: 100, y: 100, width: 80, height: 32, baseline: 6, fontSize: 24, color: '#111827', align: 'left', anchor: 'top', noteId: 'note-A', noteTitle: 'Note A' },
      { id: 'mB', type: 'math', layerId: 'layer-1', latex: 'y^2', x: 320, y: 100, width: 80, height: 32, baseline: 6, fontSize: 24, color: '#111827', align: 'left', anchor: 'top', noteId: 'note-B', noteTitle: 'Note B' },
      { id: 'mC', type: 'math', layerId: 'layer-1', latex: 'z^2', x: 540, y: 100, width: 80, height: 32, baseline: 6, fontSize: 24, color: '#111827', align: 'left', anchor: 'top', noteId: null, noteTitle: '' },
    ],
  });

  const fakeMathRenderer = {
    sync() {},
    subscribe() { return () => {}; },
    state() { return { status: 'ready', artifact: null }; },
    measuredItem(item) { return item; },
    async preview(draft) { return { width: 80, height: 32, baseline: 6, artifact: { widthEm: 3, heightEm: 1.2, baselineEm: 0.2 } }; },
    paint() { return false; },
  };

  const panel = createDrawingPanel({
    root,
    project: mathProject,
    drawingId: 'draw-math-links',
    mathRenderer: fakeMathRenderer,
    openNote: async id => { openedNoteIds.push(id); return true; },
  });

  try {
    const q = sel => root.querySelector(sel);
    const overlay = q('[data-dp="overlay"]');
    const selectClick = (x, y) => {
      q('[data-dp-slot="select"]').click();
      overlay.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {} });
      overlay.dispatchEvent({ type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {} });
    };

    // 1. Select Label A -> open Math Editor -> apply changes (closes Math Editor)
    selectClick(140, 116);
    q('[data-dp="edit-math-btn"]').click();
    assert.equal(q('[data-dp="math-wrap"]').hidden, false);
    q('[data-dp="math-apply"]').click();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(q('[data-dp="math-wrap"]').hidden, true);

    // 2. Select Label B (linked to note-B) and click Open linked -> MUST open note-B, NOT stale note-A!
    selectClick(360, 116);
    q('[data-dp="open-linked-btn"]').click();
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(openedNoteIds, ['note-B'], 'Open linked on Label B must open note-B after Label A apply');

    // 3. Open Math Editor on Label A, then close via X button -> select Label B -> Open linked -> still opens note-B
    selectClick(140, 116);
    q('[data-dp="edit-math-btn"]').click();
    q('[data-dp="math-close"]').click();
    selectClick(360, 116);
    q('[data-dp="open-linked-btn"]').click();
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(openedNoteIds, ['note-B', 'note-B'], 'Open linked on Label B must open note-B after math-close');

    // 4. Open Math Editor on Label A, close via Escape -> select unlinked Label C -> clicking open-linked-btn MUST NOT open note-A!
    selectClick(140, 116);
    q('[data-dp="edit-math-btn"]').click();
    q('[data-dp="math-latex"]').dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} });
    selectClick(580, 116);
    q('[data-dp="open-linked-btn"]').click();
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(openedNoteIds, ['note-B', 'note-B'], 'Unlinked Label C must NEVER open stale note-A');

    // 5. While editing Label A in Math Editor, click Unlink -> clicking math-open MUST NOT fall back to item.noteId (note-A)!
    selectClick(140, 116);
    q('[data-dp="edit-math-btn"]').click();
    q('[data-dp="math-unlink"]').click();
    q('[data-dp="math-open"]').click();
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual(openedNoteIds, ['note-B', 'note-B'], 'Unlinked active draft must NOT fall back to saved item.noteId');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 71.9 (Fix #9) — Windows NTFS case-insensitive vault deletion deduplication
// ============================================================================

test('71.9 (Fix #9): VaultStore.deletionPlan deduplicates case-variant attachments & superseded retiredManaged entries on Windows while still rejecting real external edits', () => {
  const { VaultStore } = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v71-ntfs-del-'));
  try {
    const userData = path.join(tmp, 'userData');
    const vaultA = path.join(tmp, 'vault-a');
    const vaultB = path.join(tmp, 'vault-b');
    fs.mkdirSync(userData, { recursive: true });
    fs.mkdirSync(vaultA, { recursive: true });
    fs.mkdirSync(vaultB, { recursive: true });

    const store = new VaultStore({ userData });
    store.openFolder(vaultA);

    // Create physical attachment attachments/Diagram.png and track it in .axiom/attachment-index.json
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const pngHash = crypto.createHash('sha256').update(pngBytes).digest('hex');
    fs.mkdirSync(path.join(vaultA, 'attachments'), { recursive: true });
    fs.mkdirSync(path.join(vaultA, '.axiom'), { recursive: true });
    fs.writeFileSync(path.join(vaultA, 'attachments', 'Diagram.png'), pngBytes);
    fs.writeFileSync(
      path.join(vaultA, '.axiom', 'attachment-index.json'),
      JSON.stringify({ 'attachments/Diagram.png': { hash: pngHash, bytes: pngBytes.length } }, null, 2),
    );

    // Note references the SAME physical file with lowercase casing (attachments/diagram.png) AND figures/DIAGRAM.PNG
    const seedA = {
      schemaVersion: 1,
      settings: {},
      notes: [
        {
          id: 'n1',
          title: 'Intro',
          source: 'See \\includegraphics{attachments/diagram.png} and \\includegraphics{figures/DIAGRAM.PNG}.',
          updatedAt: new Date().toISOString(),
        },
      ],
    };
    assert.equal(store.save(JSON.stringify(seedA), store.token), true);

    // Simulate a case-only retiredManaged ghost entry whose fileKey collides with the active note's .tex path on Windows
    const activeRel = store.state.files.n1.path;
    const caseVariantRel = activeRel === activeRel.toUpperCase() ? activeRel.toLowerCase() : activeRel.toUpperCase();
    store.state.retiredManaged = {
      ...(store.state.retiredManaged || {}),
      [caseVariantRel]: { id: 'n1-old', hash: '0'.repeat(64) },
    };
    const stateJsonPath = path.join(vaultA, '.axiom', 'state.json');
    fs.writeFileSync(stateJsonPath, JSON.stringify(store.state, null, 2));
    store.stateHash = crypto.createHash('sha256').update(fs.readFileSync(stateJsonPath)).digest('hex');

    // Switch to vaultB and delete inactive vaultA
    store.openFolder(vaultB);
    const idA = store.list().recent.find(v => v.path === fs.realpathSync(vaultA)).id;
    const plan = store.deletionPlan(store.token, idA);
    if (process.platform === 'win32') {
      assert.equal(plan.attachmentCount, 1, 'Windows NTFS deletionPlan must deduplicate case-variant attachment references to 1 physical file');
    }
    const delRes = store.deleteVault(store.token, plan.id);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.deleted, true);
    assert.equal(fs.existsSync(path.join(vaultA, 'attachments', 'Diagram.png')), false, 'Physical attachment must be deleted cleanly without ENOENT rollback');
    assert.ok(fs.existsSync(path.join(delRes.backupPath, 'RECOVERY.json')), 'Recovery backup must be created');

    // Negative check: genuinely externally modified attachment MUST still be rejected!
    const vaultC = path.join(tmp, 'vault-c');
    fs.mkdirSync(vaultC, { recursive: true });
    store.openFolder(vaultC);
    fs.mkdirSync(path.join(vaultC, 'attachments'), { recursive: true });
    fs.mkdirSync(path.join(vaultC, '.axiom'), { recursive: true });
    fs.writeFileSync(path.join(vaultC, 'attachments', 'Tampered.png'), pngBytes);
    fs.writeFileSync(
      path.join(vaultC, '.axiom', 'attachment-index.json'),
      JSON.stringify({ 'attachments/Tampered.png': { hash: pngHash, bytes: pngBytes.length } }, null, 2),
    );
    assert.equal(store.save(JSON.stringify({ schemaVersion: 1, settings: {}, notes: [{ id: 'c1', title: 'C', source: '\\includegraphics{attachments/tampered.png}', updatedAt: new Date().toISOString() }] }), store.token), true);
    // Externally tamper with the PNG on disk
    fs.writeFileSync(path.join(vaultC, 'attachments', 'Tampered.png'), Buffer.concat([pngBytes, Buffer.from([1, 2, 3])]));
    store.openFolder(vaultB);
    const idC = store.list().recent.find(v => v.path === fs.realpathSync(vaultC)).id;
    assert.throws(
      () => store.deletionPlan(store.token, idC),
      /changed outside Axiom/i,
      'Externally modified tracked attachment must still block deletionPlan',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// 71.10 (Fix #10) — Narrow viewport (<= 600px) modular .graph-pane CSS restoration
// ============================================================================

test('71.10 (Fix #10): workspace.css restores modular .pane-body .graph-pane vertical flex layout, clickable header, and visible Browse/Delete .graph-help at max-width:600px', () => {
  const wsCss = stripCssComments(readAsset('workspace.css'));
  const mediaMatch = /@media\s*\(\s*max-width\s*:\s*600px\s*\)\s*\{([\s\S]*?)\}\s*(?:\n|$)/.exec(wsCss);
  assert.ok(mediaMatch, 'workspace.css must define a @media(max-width:600px) block for modular panes');
  const block = mediaMatch[1];

  // Specificity (0,2,0) .pane-body .graph-* rules beat legacy style.css:4's (0,1,0) rules
  assert.match(block, /\.pane-body\s+\.graph-pane\s*\{[^}]*display\s*:\s*flex[^}]*flex-direction\s*:\s*column/);
  assert.match(block, /\.pane-body\s+\.graph-header\s*\{[^}]*pointer-events\s*:\s*auto/);
  assert.match(block, /\.pane-body\s+\.graph-help\s*\{[^}]*display\s*:\s*block/);
  assert.match(block, /\.pane-body\s+\.graph-stage\s*\{[^}]*flex\s*:\s*1\s+1\s+auto/);
  assert.match(block, /\.pane-body\s+\.connections\s*\{[^}]*max-height\s*:\s*30%/);

  // Must NOT override @media(max-height:650px)'s .pane-body .connections{display:none}
  assert.doesNotMatch(block, /\.pane-body\s+\.connections\s*\{[^}]*display\s*:/, 'max-width:600px must leave connections display to base/max-height:650px rules');
});
