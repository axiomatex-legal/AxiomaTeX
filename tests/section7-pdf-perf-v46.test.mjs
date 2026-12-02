import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

import {
  PDF_FILENAME_MAX,
  validPDFDocumentUUID,
  isLegacyOverlengthPDFName,
  cleanPDFFileName,
  normalizePDFDocumentMetadata,
  normalizePDFAnnotationLink,
  isPDFDocumentNote,
  isPDFAnnotationNote,
} from '../app/src/main/assets/pdf-annotations.mjs';
import {instrumentNavigation, bindNavigationWords} from '../app/src/main/assets/pdf-navigation.mjs';
import {selectedDivOffsets} from '../app/src/main/assets/pdf-highlights.mjs';
import {createPDFSync} from '../app/src/main/assets/pdf-sync.mjs';
import {createPDFWorkspace, validatePDFOrigins} from '../app/src/main/assets/pdf-workspace.mjs';
import {createPDFNoteOrigin} from '../app/src/main/assets/pdf-note-origin.mjs';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';
import {AxiomTeXEngine, compileResourceSignature} from '../app/src/main/assets/tex/engine.mjs';
import {beamerTexResources} from '../app/src/main/assets/bundled-tex-resources.mjs';
import {compileBeamerDeck} from '../app/src/main/assets/beamer-typesetter.mjs';
import {createBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {analyzeLiveSource, parseLiveSource, liveTokensAtSelection, projectLiveSource} from '../app/src/main/assets/live-source.mjs';
import {latexEditContext} from '../app/src/main/assets/editor-assist.mjs';

const require = createRequire(import.meta.url);
const pdfStoreMod = require('../desktop/pdf-store.cjs');
const vaultStoreMod = require('../desktop/vault-store.cjs');

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ASSETS = path.join(ROOT, 'app/src/main/assets');
const VALID_UUID = '11111111-2222-4333-8aaa-55555555555f';
const VALID_SHA = 'a'.repeat(64);
const MINIMAL_PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const MINIMAL_PDF_B64 = Buffer.from(MINIMAL_PDF).toString('base64');

// ============================================================================
// 7.1: documentId & fileName Validation Alignment (Option B1 = 200 chars)
// ============================================================================

test('7.1: PDF_FILENAME_MAX=200, strict UUID validation, legacy 204-char recovery, and desktop parity', () => {
  assert.equal(PDF_FILENAME_MAX, 200);
  assert.equal(validPDFDocumentUUID(VALID_UUID), true);
  assert.equal(validPDFDocumentUUID(VALID_UUID.toUpperCase()), false);
  assert.equal(validPDFDocumentUUID('document-a'), false);
  assert.equal(validPDFDocumentUUID('../escape'), false);

  // cleanPDFFileName strips directories/control chars and budgets .pdf inside 200 chars
  const longRaw = 'folder/sub/' + 'x'.repeat(240) + '.pdf';
  const cleaned = cleanPDFFileName(longRaw);
  assert.equal(cleaned.length, 200);
  assert.ok(cleaned.endsWith('.pdf'));
  assert.equal(cleaned.includes('/'), false);

  // Legacy 204-char name (v1.17 stem200 + '.pdf') accepted only with allowLegacyName and auto-healed to <=200
  const legacy204 = 'a'.repeat(200) + '.pdf';
  const baseMeta = fileName => ({version: 1, sha256: VALID_SHA, fileName, pageCount: 2, annotations: []});
  assert.equal(isLegacyOverlengthPDFName(legacy204), true);
  assert.equal(isLegacyOverlengthPDFName('a'.repeat(201) + '.pdf'), false);
  assert.equal(normalizePDFDocumentMetadata(baseMeta(legacy204), {strict: false, allowLegacyName: false}), null);
  assert.throws(() => normalizePDFDocumentMetadata(baseMeta(legacy204), {strict: true, allowLegacyName: false}), /invalid file name/i);
  const healed = normalizePDFDocumentMetadata(baseMeta(legacy204), {strict: true, allowLegacyName: true});
  assert.ok(healed);
  assert.equal(healed.fileName.length, 200);
  assert.ok(healed.fileName.endsWith('.pdf'));

  // Overlength 205..260 names rejected in both renderer and desktop pdf-store validateVaultData
  const over210 = 'b'.repeat(206) + '.pdf';
  assert.equal(normalizePDFDocumentMetadata(baseMeta(over210), {strict: false, allowLegacyName: true}), null);
  assert.throws(() => normalizePDFDocumentMetadata(baseMeta(over210), {strict: true, allowLegacyName: true}), /invalid file name/i);
  const makeVaultWithName = (id, fileName) => ({
    schemaVersion: 1,
    notes: [{id, kind: 'pdf', title: 'Doc', source: '', pdfDocument: {version: 1, sha256: VALID_SHA, fileName, pageCount: 1, annotations: []}}],
  });
  const pdfStoreStub = {
    assert: () => ({root: '/fake'}),
    index: () => ({documents: {[VALID_UUID]: {original: {sha256: VALID_SHA}, pageCount: 1}}}),
  };
  assert.throws(() => pdfStoreMod.PDFStore.prototype.validateVaultData.call(pdfStoreStub, makeVaultWithName(VALID_UUID, over210), 'tok'), /invalid document metadata/i);
  assert.doesNotThrow(() => pdfStoreMod.PDFStore.prototype.validateVaultData.call(pdfStoreStub, makeVaultWithName(VALID_UUID, legacy204), 'tok'));
  assert.doesNotThrow(() => pdfStoreMod.PDFStore.prototype.validateVaultData.call(pdfStoreStub, makeVaultWithName(VALID_UUID, cleaned), 'tok'));

  // Portable synthetic IDs still allowed when requireUUID=false, rejected when requireUUID=true
  const syntheticVault = makeVaultWithName('document-a', 'paper.pdf');
  assert.equal(isPDFDocumentNote(syntheticVault.notes[0], {requireUUID: false}), true);
  assert.equal(isPDFDocumentNote(syntheticVault.notes[0], {requireUUID: true}), false);
  assert.equal(isPDFDocumentNote(makeVaultWithName(VALID_UUID, 'paper.pdf').notes[0], {requireUUID: true}), true);
  assert.doesNotThrow(() => validatePDFOrigins(syntheticVault, {requireUUID: false}));
  assert.throws(() => validatePDFOrigins(syntheticVault, {requireUUID: true}), /invalid document identifier/i);
  assert.throws(() => validatePDFOrigins(makeVaultWithName(VALID_UUID.toUpperCase(), 'paper.pdf'), {requireUUID: true}), /invalid document identifier/i);
  assert.equal(normalizePDFAnnotationLink({documentId: 'document-a', anchorId: 'a1'}, {requireUUID: false})?.documentId, 'document-a');
  assert.equal(normalizePDFAnnotationLink({documentId: 'document-a', anchorId: 'a1'}, {requireUUID: true}), null);
  assert.equal(isPDFAnnotationNote({id: 'n1', kind: 'annotation', source: '', pdfAnnotation: {documentId: VALID_UUID, anchorId: 'a1'}}, {requireUUID: true}), true);
  assert.equal(isPDFAnnotationNote({id: 'n1', kind: 'annotation', source: '', pdfAnnotation: {documentId: 'document-a', anchorId: 'a1'}}, {requireUUID: true}), false);
});

// ============================================================================
// 7.2: Unified PDF.js Options Across Typesetter, Highlights, Beamer & Local PDF
// ============================================================================

test('7.2: Typesetter.openPDF, pdf-highlights, beamer-preview and local-pdf-viewer pass unified offline PDF.js options', () => {
  const requiredKeys = ['cMapUrl', 'cMapPacked', 'standardFontDataUrl', 'wasmUrl', 'iccUrl'];
  for (const rel of ['typesetter.mjs', 'pdf-highlights.mjs', 'beamer-preview.mjs', 'local-pdf-viewer.mjs']) {
    const src = fs.readFileSync(path.join(ASSETS, rel), 'utf8');
    for (const key of requiredKeys) {
      assert.ok(src.includes(key), `${rel} must pass ${key} to PDF.js getDocument`);
    }
  }
});

// ============================================================================
// 7.3: Rotation CSS, Unclosed \verb, Running Headers/Footers, Edge Highlight Spans & pdf-sync
// ============================================================================

test('7.3a: pdf-navigation.css defines rotation rules for 90, 180 and 270 degrees', () => {
  const css = fs.readFileSync(path.join(ASSETS, 'pdf-navigation.css'), 'utf8');
  assert.match(css, /\.pdf-text-layer\[data-main-rotation="90"\]/);
  assert.match(css, /\.pdf-text-layer\[data-main-rotation="180"\]/);
  assert.match(css, /\.pdf-text-layer\[data-main-rotation="270"\]/);
});

test('7.3b: instrumentNavigation handles unclosed \\verb without slicing to -1', () => {
  const unclosed = 'Before \\verb|unterminated verbatim\nNext line word';
  const res = instrumentNavigation(unclosed);
  const verbEntry = res.entries.find(e => e.expected === 'unterminated verbatim');
  assert.ok(verbEntry, 'unclosed \\verb captures content up to newline');
  assert.equal(unclosed.slice(verbEntry.start, verbEntry.end), '\\verb|unterminated verbatim');
  const nextWord = res.entries.find(e => e.expected === 'Next');
  assert.ok(nextWord, 'words on the following line are still instrumented');

  const eofUnclosed = 'Start \\verb|tail';
  const res2 = instrumentNavigation(eofUnclosed);
  const tailEntry = res2.entries.find(e => e.expected === 'tail');
  assert.ok(tailEntry);
  assert.equal(eofUnclosed.slice(tailEntry.start, tailEntry.end), '\\verb|tail');
});

test('7.3c: bindNavigationWords joins cross-page hyphenated words across running headers and footers', () => {
  const regions = [{
    entry: {id: 0, start: 0, end: 11, kind: 'text', exact: true, expected: 'mathematics'},
    endOnly: true,
    start: {page: 1, x: 400, y: 72},
    end: {page: 2, x: 110, y: 700},
  }];
  const words = [
    // Page 1 body line with hyphenated prefix
    {page: 1, text: 'mathe-', x: 400, y: 72, left: 400, right: 445, top: 60, bottom: 74, fontHeight: 10},
    // Page 1 bottom running footer (y < 55)
    {page: 1, text: 'Chapter', x: 260, y: 36, left: 260, right: 300, top: 26, bottom: 38, fontHeight: 9},
    {page: 1, text: '1', x: 305, y: 36, left: 305, right: 312, top: 26, bottom: 38, fontHeight: 9},
    // Page 2 top running header (higher y than top body line)
    {page: 2, text: 'Section', x: 72, y: 748, left: 72, right: 112, top: 738, bottom: 750, fontHeight: 9},
    {page: 2, text: 'Two', x: 116, y: 748, left: 116, right: 138, top: 738, bottom: 750, fontHeight: 9},
    {page: 2, text: '2', x: 520, y: 748, left: 520, right: 528, top: 738, bottom: 750, fontHeight: 9},
    // Page 2 top body line continuation
    {page: 2, text: 'matics', x: 72, y: 700, left: 72, right: 110, top: 690, bottom: 702, fontHeight: 10},
  ];
  const bound = bindNavigationWords(regions, words);
  assert.ok(Array.isArray(bound[0].boxes), 'region must bind boxes');
  assert.equal(bound[0].boxes.length, 2, 'must bind both hyphenated halves across footer + header');
  assert.equal(bound[0].boxes[0].text, 'mathe-');
  assert.equal(bound[0].boxes[1].text, 'matics');
});

test('7.3d: selectedDivOffsets preserves element-anchored edge spans via TreeWalker+comparePoint AND fallback', () => {
  const t0 = {nodeType: 3, textContent: 'Alpha ', nodeValue: 'Alpha '};
  const t1 = {nodeType: 3, textContent: 'Beta', nodeValue: 'Beta'};
  const doc = {
    createTreeWalker(root) {
      const list = root.childNodes;
      let i = -1;
      return {nextNode: () => (++i < list.length ? list[i] : null)};
    },
  };
  const div = {
    nodeType: 1,
    ownerDocument: doc,
    textContent: 'Alpha Beta',
    childNodes: [t0, t1],
    firstChild: t0,
    contains(n) { return n === this || n === t0 || n === t1; },
  };

  // Case 1: TreeWalker + comparePoint selecting entire element-anchored div (startContainer=div, startOffset=0, endOffset=2)
  const fullRange = {
    startContainer: div,
    startOffset: 0,
    endContainer: div,
    endOffset: 2,
    intersectsNode: () => true,
    comparePoint: () => 0,
  };
  assert.deepEqual(selectedDivOffsets(fullRange, div), {from: 0, to: 10});

  // Case 2: TreeWalker + comparePoint starting at child index 1 (t1 only: t0 is strictly before range -> comparePoint(t0, len) === -1)
  const secondNodeRange = {
    startContainer: div,
    startOffset: 1,
    endContainer: div,
    endOffset: 2,
    intersectsNode: n => n === div || n === t1,
    comparePoint: (node) => (node === t0 ? -1 : 0),
  };
  assert.deepEqual(selectedDivOffsets(secondNodeRange, div), {from: 6, to: 10});

  // Case 3: Fallback path (no comparePoint) with element-anchored startContainer === div, startOffset=1, endOffset=2
  const fallbackRange = {
    startContainer: div,
    startOffset: 1,
    endContainer: div,
    endOffset: 2,
    intersectsNode: () => true,
  };
  assert.deepEqual(selectedDivOffsets(fallbackRange, div), {from: 6, to: 10});
});

test('7.3e: pdf-sync enforces noteId isolation, ignores editor selectionchange, and defers word measurement', async () => {
  const listeners = new Map();
  let getSourceCalls = 0;
  let canvasCreations = 0;
  let unavailableCount = 0;
  const fakeEditor = {nodeName: 'DIV', isContentEditable: true};
  const makeOverlay = () => ({
    classList: {add() {}},
    setAttribute() {},
    replaceChildren() {},
    append() {},
    remove() {},
  });
  const doc = {
    activeElement: fakeEditor,
    head: {append() {}},
    querySelector: () => ({}),
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    createElementNS() { return makeOverlay(); },
    createElement(tag) {
      if (tag === 'canvas') {
        canvasCreations++;
        return {getContext: () => ({font: '', measureText: s => ({width: s.length * 6})})};
      }
      return {dataset: {}};
    },
    getSelection() { throw new Error('getSelection must not be called during editor selectionchange'); },
  };
  const container = {
    ownerDocument: doc,
    contains: () => false,
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
  };
  let currentNoteId = 'note-A';
  const sync = createPDFSync({
    container,
    getSource: () => { getSourceCalls++; return 'Hello world'; },
    getNoteId: () => currentNoteId,
    onUnavailable: () => { unavailableCount++; },
  });

  const makePageView = pageNumber => ({
    pageNumber,
    content: {items: [{str: 'Hello world', width: 60, height: 12, transform: [12, 0, 0, 12, 10, 700]}]},
    viewport: {width: 612, height: 792, scale: 1, convertToViewportPoint: (x, y) => [x, 792 - y]},
    textLayer: {contains: () => false, querySelectorAll: () => []},
    textDivs: [],
    wrapper: {querySelector: () => null, append() {}},
  });

  // Registering 3 pages before navigation arrives allocates 0 measuring canvases
  for (let p = 1; p <= 3; p++) sync.registerPage(makePageView(p));
  assert.equal(canvasCreations, 0, 'lazy measuring canvas is not allocated until navigation binds words');

  // Set navigation for note-A and register all 3 pages -> shared measuring canvas allocated ONCE!
  const xEndSp = Math.round((10 + 60 * 5 / 11) * 65536 * 72.27 / 72);
  const ySp = Math.round(700 * 65536 * 72.27 / 72);
  sync.setNavigation({
    source: 'Hello world',
    entries: [{id: 0, start: 0, end: 5, kind: 'text', exact: true, expected: 'Hello', endOnly: true}],
    positions: `0,1,1,${xEndSp},${ySp}\n`,
  }, '', 'note-A');
  for (let p = 1; p <= 3; p++) sync.registerPage(makePageView(p), {defer: true});
  sync.finalize();
  assert.equal(canvasCreations, 1, 'shared measuring canvas allocated exactly once across all 3 pages');

  // highlightSourceRange succeeds for note-A
  const hitA = await sync.highlightSourceRange({start: 0, end: 5});
  assert.ok(hitA && hitA.count >= 1, 'highlightSourceRange succeeds for matching note-A');

  // Switch to note-B with IDENTICAL source -> must NOT cross-match note-A's navigation!
  currentNoteId = 'note-B';
  unavailableCount = 0;
  const hitB = await sync.highlightSourceRange({start: 0, end: 5});
  assert.equal(hitB, null, 'noteId isolation prevents cross-note navigation reuse');
  assert.equal(unavailableCount, 1);

  // Switch back to note-A and fire selectionchange while editor has focus -> zero getSource/getSelection work!
  currentNoteId = 'note-A';
  getSourceCalls = 0;
  listeners.get('selectionchange')?.({target: fakeEditor});
  listeners.get('selectionchange')?.({target: {nodeName: 'TEXTAREA'}});
  assert.equal(getSourceCalls, 0, 'selectionchange in Live/Source editor exits immediately without reading source');
  sync.destroy();
});

// ============================================================================
// 7.4: Non-Blocking Annotate, Export Abort, Atomic Rollback, Instant Viewer & IPC Gating
// ============================================================================

test('7.4a & 7.4b & 7.4c: non-blocking checkCopy, AbortSignal export cancellation, and atomic prepareOpen rollback', async () => {
  let flushStarted = false;
  let releaseFlush;
  const discardedPDFs = [];
  const makeStore = native => ({
    info: {token: 'tok-1'},
    native,
    current: {schemaVersion: 1, notes: [], activeId: null, settings: {}},
    saveCalls: 0,
    save() { this.saveCalls++; return true; },
    notify() {},
  });

  // (a) Non-blocking annotate(): resolves immediately while flushPDFDocuments is still pending
  const nativeA = {
    async ensurePDFDocument({documentId}) {
      return {
        ok: true,
        created: true,
        pdfDocument: {version: 1, sha256: VALID_SHA, fileName: 'paper.pdf', pageCount: 2, annotations: []},
        documentId,
      };
    },
    async flushPDFDocuments() { flushStarted = true; await new Promise(r => { releaseFlush = r; }); return {ok: true, state: 'ready'}; },
    async readPDFDocument() { return {ok: true, base64: MINIMAL_PDF_B64, fileName: 'paper.pdf', sha256: VALID_SHA}; },
  };
  const wsA = createPDFWorkspace({store: makeStore(nativeA)});
  const t0 = performance.now();
  const annResult = await wsA.annotate({
    kind: 'highlight',
    file: {name: 'paper.pdf', bytes: MINIMAL_PDF},
    selection: {
      quote: 'Important theorem',
      segments: [{page: 1, quads: [[10, 20, 50, 20, 10, 10, 50, 10]]}],
    },
    color: '#ffe66d',
  });
  const elapsed = performance.now() - t0;
  assert.ok(annResult?.annotationId, 'annotation saved');
  assert.ok(elapsed < 500, `annotate() must not block on slow flushPDFDocuments (took ${elapsed.toFixed(1)}ms)`);
  assert.equal(flushStarted, true, 'background checkCopy still kicked off');
  releaseFlush?.();

  // (b) exportPDF respects pre-aborted AbortSignal and returns {ok:false, cancelled:true}
  const ac = new AbortController();
  ac.abort();
  const exportRes = await wsA.exportPDF(annResult.documentId, {signal: ac.signal, onProgress: () => {}});
  assert.deepEqual(exportRes, {ok: false, cancelled: true});

  // (c) prepareOpen pre-validates, reads before commit, and rolls back BOTH created project files AND discardPDF when commit fails
  let stagedId = null;
  const deletedProjectFiles = [];
  const callOrder = [];
  const nativeC = {
    async inspectPDFDocument() { return {ok: true, isAnnotated: true, sha256: VALID_SHA}; },
    async ensurePDFDocument({documentId}) {
      stagedId = documentId;
      return {
        ok: true,
        created: true,
        pdfDocument: {version: 1, sha256: VALID_SHA, fileName: 'paper.pdf', pageCount: 1, annotations: []},
        recovery: {
          document: {id: 'orig-doc', title: 'Paper', pdfDocument: {version: 1, sha256: VALID_SHA, fileName: 'paper.pdf', pageCount: 1, annotations: []}},
          notes: [],
          resources: {
            projectFiles: [{name: 'rollback-pkg.sty', content: '\\ProvidesPackage{rollback-pkg}\\endinput'}],
            attachments: [],
          },
        },
      };
    },
    async readPDFDocument() { callOrder.push('read'); return {ok: true, base64: MINIMAL_PDF_B64, fileName: 'paper.pdf', sha256: VALID_SHA}; },
    async discardPDF(payload) { callOrder.push('discard'); discardedPDFs.push(payload); return {ok: true}; },
    async listProjectFiles() { return {ok: true, files: []}; },
    async restoreProjectFiles({files}) { callOrder.push('restore-project'); return {ok: true, imported: files.length, revision: 'rev-1'}; },
    async deleteProjectFile(payload) { callOrder.push('delete-project:' + payload.name); deletedProjectFiles.push(payload.name); return {ok: true}; },
  };
  const storeC = makeStore(nativeC);
  storeC.save = () => { callOrder.push('save'); return false; }; // Force commit failure after resource staging
  const wsC = createPDFWorkspace({store: storeC});
  await assert.rejects(() => wsC.prepareOpen({name: 'paper.pdf', bytes: MINIMAL_PDF}), /could not be saved/i);
  assert.equal(discardedPDFs.length, 1, 'newly staged PDF is discarded when commit fails');
  assert.equal(discardedPDFs[0].documentId, stagedId);
  assert.ok(callOrder.indexOf('read') >= 0 && callOrder.indexOf('read') < callOrder.indexOf('save'), 'readPDFDocument runs BEFORE commit()');
  assert.deepEqual(deletedProjectFiles, ['rollback-pkg.sty'], 'newly created project files are cleaned up on rollback');
});

test('7.4e: pdf-note-origin stops polling axiom:pdf-status IPC on unrelated vault saves', async () => {
  const prevDoc = globalThis.document;
  const makeEl = () => ({className: '', textContent: '', title: '', type: '', hidden: false, dataset: {}, setAttribute() {}, append() {}, replaceChildren() {}, after() {}, remove() {}, querySelector: () => null});
  globalThis.document = {createElement: () => makeEl()};
  try {
    let statusCalls = 0;
    const store = {
      info: {token: 'tok-1'},
      native: {
        async pdfDocumentStatus() {
          statusCalls++;
          return {ok: true, state: 'ready'};
        },
      },
      current: {
        schemaVersion: 1,
        notes: [
          {id: VALID_UUID, kind: 'pdf', title: 'Paper', source: '', updatedAt: '2026-01-01T00:00:00Z', pdfDocument: {sha256: VALID_SHA, fileName: 'paper.pdf', pageCount: 3, byteLength: 100}},
          {id: 'ann-1', kind: 'annotation', title: 'Note 1', source: 'Hi', updatedAt: '2026-01-01T00:00:00Z', pdfAnnotation: {documentId: VALID_UUID, anchorId: 'a1'}},
          {id: 'other-1', kind: 'note', title: 'Other', source: 'Unrelated', updatedAt: '2026-01-01T00:00:00Z'},
        ],
        settings: {},
      },
    };
    const root = {querySelector: () => makeEl(), dispatchEvent() {}};
    const origin = createPDFNoteOrigin({root, store, getNote: () => store.current.notes[1]});
    origin.refresh();
    // Wait for initial single status poll (600ms debounce)
    await new Promise(r => setTimeout(r, 700));
    assert.equal(statusCalls, 1, 'initial status poll runs once');

    // Simulate 5 unrelated note edits calling origin.refresh()
    for (let i = 0; i < 5; i++) {
      store.current.notes[2].source += 'a';
      store.current.notes[2].updatedAt = `2026-01-01T00:00:0${i + 1}Z`;
      origin.refresh();
    }
    await new Promise(r => setTimeout(r, 700));
    assert.equal(statusCalls, 1, 'unrelated vault saves trigger ZERO additional axiom:pdf-status IPC polls');
    origin.destroy();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('7.4d: local-pdf-viewer source initializes lastWidth, mounts from page 1, has Cancel button, and guards item?.viewport', () => {
  const src = fs.readFileSync(path.join(ASSETS, 'local-pdf-viewer.mjs'), 'utf8');
  assert.ok(src.includes('cleanPDFFileName'), 'uses 200-char cleanPDFFileName');
  assert.ok(src.includes('discoverPageDimensions'), 'defers pages 2..N dimension scan off startup');
  assert.ok(src.includes('lastWidth=scroll.clientWidth'), 'initializes lastWidth to prevent post-mount ResizeObserver double-render');
  assert.ok(src.includes('activeExportController'), 'wires AbortController for export cancellation');
  assert.ok(src.includes('if(!target?.viewport)return'), 'guards missing item?.viewport in showAnnotation');
});

// ============================================================================
// P1 & P2: Live WASM PDFLaTeX Beamer + /texres Cache + 1-Pass Adaptive + Isolation
// ============================================================================

class NodeTeXWorker {
  constructor(url) {
    this.postedMessages = [];
    this.thread = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      {eval: true, workerData: fileURLToPath(url)}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) {
    this.postedMessages.push(data);
    this.thread.postMessage(data, transfer);
  }
  terminate() { this.thread.terminate(); }
}

test('P1 & P2: Live WASM Beamer compiles with /texres reuse, 1-pass convergence, early onDocumentReady, and strict job isolation', async () => {
  const prevFetch = globalThis.fetch;
  const prevWorker = globalThis.Worker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  globalThis.Worker = NodeTeXWorker;

  const engine = new AxiomTeXEngine({timeoutMs: 30000});
  const renderer = new Typesetter();
  renderer.engine = engine;
  renderer.sameTextGeometry = async () => true;

  try {
    const beamerRes = await beamerTexResources();
    assert.ok(beamerRes.length > 500, `expected >500 bundled Beamer files, got ${beamerRes.length}`);
    assert.ok(beamerRes[0].bytes instanceof Uint8Array, 'bundled Beamer resources carry pre-decoded Uint8Array');
    assert.match(beamerRes[0].sha256, /^[a-f0-9]{64}$/, 'bundled Beamer resources carry verified sha256');

    const sigStart = performance.now();
    const sig1 = await compileResourceSignature(beamerRes);
    const sigMs = performance.now() - sigStart;
    assert.match(sig1, /^[a-f0-9]{64}$/);
    assert.ok(sigMs < 500, `compileResourceSignature over ${beamerRes.length} files took ${sigMs.toFixed(1)}ms`);

    const deck = createBeamerDeck({title: 'Fast Slides'});
    const earlyEvents = [];
    const tFirst = performance.now();
    const first = await compileBeamerDeck(renderer, deck, {
      incrementalKey: 'vault-test:deck-1:beamer',
      onDocumentReady(ready) {
        earlyEvents.push({run: 1, ms: performance.now() - tFirst, hasPdf: ready.pdf?.length > 1000});
      },
    });
    const firstTotalMs = performance.now() - tFirst;
    assert.equal(first.status, 0, `First Beamer compile failed:\n${first.log}`);
    assert.ok(first.pdf?.length > 1000);
    assert.equal(earlyEvents.length, 1, 'onDocumentReady fired before navigation finished');
    assert.ok(earlyEvents[0].hasPdf);

    // Edit slide body and recompile: must reuse /texres (0 bytes resent!) AND converge in 1 adaptive pass!
    const deckEdited = {
      ...deck,
      source: deck.source.replace('\\end{frame}', '\nUpdated slide remark $a^2 + b^2 = c^2$.\n\\end{frame}'),
    };
    const msgCountBefore = engine.worker.postedMessages.length;
    const tSecond = performance.now();
    const second = await compileBeamerDeck(renderer, deckEdited, {
      incrementalKey: 'vault-test:deck-1:beamer',
      onDocumentReady(ready) {
        earlyEvents.push({
          run: 2,
          ms: performance.now() - tSecond,
          reusedResources: ready.metrics?.reusedResources,
          reusedAuxiliary: ready.metrics?.reusedAuxiliary,
          passes: ready.metrics?.passes,
        });
      },
    });
    const secondTotalMs = performance.now() - tSecond;
    assert.equal(second.status, 0, `Second Beamer compile failed:\n${second.log}`);
    const sentOnSecond = engine.worker.postedMessages.slice(msgCountBefore).filter(m => m.cmd === 'axiom-compile');
    assert.ok(sentOnSecond.length >= 1);
    for (const msg of sentOnSecond) {
      assert.equal(msg.reuseResources, true, 'unchanged 10.64 MiB Beamer resources must be reused without resending');
      assert.equal(msg.texResources, undefined, 'texResources array omitted on cache hit (0 bytes transferred)');
    }
    const run2Early = earlyEvents.find(e => e.run === 2);
    assert.ok(run2Early, 'second compile fired early onDocumentReady');
    assert.equal(run2Early.reusedResources, true, 'worker confirmed /texres reuse');
    assert.equal(run2Early.reusedAuxiliary, true, 'worker confirmed incremental auxiliary reuse');
    assert.equal(run2Early.passes, 1, 'edited slide converged in 1 adaptive pass');
    console.log(`[Benchmark] Beamer compile #1: early=${earlyEvents[0].ms.toFixed(0)}ms total=${firstTotalMs.toFixed(0)}ms | compile #2 (edit): early=${run2Early.ms.toFixed(0)}ms total=${secondTotalMs.toFixed(0)}ms passes=${run2Early.passes}`);

    // Isolation check: compiling a job with a different custom .sty MUST wipe /texres so old custom .sty cannot leak!
    const customStyBytes = new TextEncoder().encode('\\ProvidesPackage{axiomleaktest}\\newcommand{\\LeakTestWord}{PRESENT}\\endinput\n');
    const withSty = await engine.compile(
      '\\documentclass{article}\\usepackage{axiomleaktest}\\begin{document}\\LeakTestWord\\end{document}\n',
      {texResources: [{path: 'texmf/tex/axiomleaktest.sty', bytes: customStyBytes}]}
    );
    assert.equal(withSty.status, 0, 'custom .sty mounts and compiles in /texres');

    const withoutSty = await engine.compile(
      '\\documentclass{article}\\usepackage{axiomleaktest}\\begin{document}\\LeakTestWord\\end{document}\n',
      {texResources: []}
    );
    assert.notEqual(withoutSty.status, 0, 'omitting custom .sty MUST cleanly wipe /texres with zero stale leakage');
  } finally {
    renderer.destroy();
    engine.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
});

test('P1: Typesetter.document supports includeNavigation=false and on-demand verifyNavigation without rerunning plain', async () => {
  const t = new Typesetter();
  const calls = [];
  t.engine.compile = async (source, options) => {
    calls.push({source, options});
    return {status: 0, pdf: new Uint8Array([1, 2, 3]), aux: 'labels', positions: 'positions', log: '', auxiliaryToken: 'aux-seed'};
  };
  t.sameTextGeometry = async () => true;
  t.engine.close = () => {};

  const mapped = {plain: '\\documentclass{article}\\begin{document}hello\\end{document}', tex: 'marked-tex', sourceMap: {source: 'hello', entries: []}};
  const plainRes = await t.document(mapped, {incrementalKey: 'v:n1', includeNavigation: false});
  assert.equal(plainRes.status, 0);
  assert.equal(plainRes.navigation, null);
  assert.equal(calls.length, 1, 'includeNavigation=false compiles ONLY plain');

  const navRes = await t.verifyNavigation(mapped, plainRes, {incrementalKey: 'v:n1'});
  assert.equal(calls.length, 2, 'verifyNavigation runs ONLY the seeded marked pass');
  assert.equal(calls[1].options.seedToken, 'aux-seed');
  assert.ok(navRes.navigation);
  t.destroy();

  // Confirm app.mjs enables pagedPDF for Note Taking mode (!isFrame) and Option A1 split scheduling
  const appSrc = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  assert.match(appSrc, /const pagedPDF\s*=\s*!isFrame\s*\?\s*createPagedPDFPreview/);
  assert.match(appSrc, /includeNavigation:\s*wantNavigation/);
  assert.match(appSrc, /renderer\.verifyNavigation\(/);
});

// ============================================================================
// P3: Live Mode Typing Lag & Responsiveness Benchmarks
// ============================================================================

test('P3: live-source parseLiveSource preserves memoSource and projectLiveSource WeakMap caches projections', () => {
  const source = '\\begin{theorem}\nLet $x > 0$. \\textbf{Bold text} inside.\n\\end{theorem}\nPlain tail.';
  const a1 = analyzeLiveSource(source);
  const pos = source.indexOf('Bold') + 2;
  const atBold = liveTokensAtSelection(source, {start: pos, end: pos});
  assert.ok(atBold.length >= 2, 'descended through theorem and \\textbf without evicting memoSource');
  const a2 = analyzeLiveSource(source);
  assert.strictEqual(a1, a2, 'inner substring recursion must not evict memoSource');

  parseLiveSource('Some temporary callout substring');
  const a3 = analyzeLiveSource(source);
  assert.strictEqual(a1, a3, 'parseLiveSource must not evict memoSource');

  const p1 = projectLiveSource(source);
  const p2 = projectLiveSource(source);
  assert.strictEqual(p1, p2, 'projectLiveSource WeakMap reuses projection without rebuilding strings');
});

test('P3: sticky-regex latexEditContext scales linearly on a 5,000-line LaTeX document', () => {
  const makeDoc = count => {
    const lines = [];
    for (let i = 0; i < count; i++) {
      lines.push(`Line ${i}: Consider \\alpha + \\beta = \\frac{1}{2} and \\newcommand{\\foo${i}}{x}.`);
    }
    return lines.join('\n') + '\n\\begin{align}\n  x &= \\al';
  };
  const small = makeDoc(1000);
  const big = makeDoc(5000);
  // Warm up JIT
  latexEditContext(small, small.length);
  const tSmall0 = performance.now();
  for (let k = 0; k < 5; k++) {
    const ctx = latexEditContext(small, small.length);
    assert.equal(ctx.math, 'environment');
    assert.equal(ctx.opaque, null);
  }
  const smallPerCallMs = (performance.now() - tSmall0) / 5;

  const tBig0 = performance.now();
  for (let k = 0; k < 5; k++) {
    const ctx = latexEditContext(big, big.length);
    assert.equal(ctx.math, 'environment');
    assert.equal(ctx.opaque, null);
  }
  const bigPerCallMs = (performance.now() - tBig0) / 5;
  console.log(`[Benchmark] latexEditContext: 1,000 lines=${smallPerCallMs.toFixed(2)}ms/call | 5,000 lines=${bigPerCallMs.toFixed(2)}ms/call (ratio=${(bigPerCallMs / Math.max(0.1, smallPerCallMs)).toFixed(2)}x)`);
  assert.ok(bigPerCallMs < 250, `expected <250ms per call on 5,000-line note, got ${bigPerCallMs.toFixed(2)}ms`);
  assert.ok(bigPerCallMs <= Math.max(smallPerCallMs * 12, 20), `expected linear O(N) scaling (5x lines -> ~5x time, not 25x quadratic): small=${smallPerCallMs.toFixed(2)}ms, big=${bigPerCallMs.toFixed(2)}ms`);
});

test('P3: desktop/vault-store caches prior managed render and skips unrelated embed notes on autosave', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v46-perf-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const folder = path.join(root, 'vault');
  fs.mkdirSync(folder);
  const store = new vaultStoreMod.VaultStore({userData: path.join(root, 'profile')});
  store.openFolder(folder);

  const data = {
    schemaVersion: 1,
    notes: [
      {id: 'n-edited', title: 'Active Note', source: 'Typing here: '},
      {id: 'n-target', title: 'Target Note', source: 'Target content.'},
      {id: 'n-related', title: 'Related Embed', source: 'Includes ![[Active Note]]{pdf=include}.'},
      {id: 'n-unrelated', title: 'Unrelated Embed', source: 'Includes ![[Target Note]]{pdf=include}.'},
    ],
    activeId: 'n-edited',
    settings: {preamble: ''},
  };
  assert.equal(store.save(JSON.stringify(data), store.info().token), true, store.info().lastError);

  const activePath = store.state.files['n-edited'].path;
  assert.ok(store.renderedManagedCache.has(activePath), 'renderedManagedCache populated after commit');
  assert.equal(store.renderedManagedCache.get(activePath).hash, store.state.files['n-edited'].hash);

  // Edit Active Note and save -> Related Embed updates on disk, Unrelated Embed untouched, cache updated!
  const unrelatedPath = path.join(folder, store.state.files['n-unrelated'].path);
  const relatedPath = path.join(folder, store.state.files['n-related'].path);
  const unrelatedStatBefore = fs.statSync(unrelatedPath);
  data.notes[0].source += 'new word';
  assert.equal(store.save(JSON.stringify(data), store.info().token), true, store.info().lastError);
  assert.equal(store.renderedManagedCache.get(activePath).hash, store.state.files['n-edited'].hash);
  assert.match(fs.readFileSync(relatedPath, 'utf8'), /new word/, 'dependent embed note still updates on disk');
  assert.equal(fs.statSync(unrelatedPath).mtimeMs, unrelatedStatBefore.mtimeMs, 'unrelated embed note was not rewritten');
});

test('P3: editor.mjs retainNativeProse supports placeholders, callouts, and plain-prose Backspace; gutters batch writes', () => {
  const editorSrc = fs.readFileSync(path.join(ASSETS, 'editor.mjs'), 'utf8');
  assert.ok(editorSrc.includes('this.calloutViews=new WeakMap()'), 'dynamic callout view map avoids stale closures');
  assert.ok(editorSrc.includes("const isDelete=pending.text===''&&removedText.length>0"), 'retainNativeProse supports safe plain-prose Backspace/Delete');
  assert.ok(editorSrc.includes('this.serialize()!==source'), 'retainNativeProse validates DOM serialization ground truth');

  const guttersSrc = fs.readFileSync(path.join(ASSETS, 'editor-gutters.mjs'), 'utf8');
  assert.ok(guttersSrc.includes('pendingIndentWrites'), 'editor-gutters batches style writes after read loop');

  const toolsSrc = fs.readFileSync(path.join(ASSETS, 'editor-tools.mjs'), 'utf8');
  assert.ok(toolsSrc.includes('lastPaintEmpty'), 'editor-tools skips redundant empty find events on keystrokes');

  const imgSrc = fs.readFileSync(path.join(ASSETS, 'image-workflow.mjs'), 'utf8');
  assert.ok(imgSrc.includes("source.includes('attachments/')") && imgSrc.includes('scheduleFigureRefresh'), 'image-workflow debounces and fast-paths figure scanning');

  // Verify tools/patch-offline-worker.py stays synchronized with swiftlatexpdftex.js on /texres & reuseResources
  const workerSrc = fs.readFileSync(path.join(ASSETS, 'tex/swiftlatexpdftex.js'), 'utf8');
  const patchSrc = fs.readFileSync(path.join(ROOT, 'tools/patch-offline-worker.py'), 'utf8');
  for (const marker of ['TEXRESOURCEROOT', 'axiomResourceSignature', 'reusedResources']) {
    assert.ok(workerSrc.includes(marker), `swiftlatexpdftex.js contains ${marker}`);
    assert.ok(patchSrc.includes(marker), `patch-offline-worker.py contains ${marker}`);
  }
});
