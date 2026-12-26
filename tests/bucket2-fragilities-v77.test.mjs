import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {requestsAnotherPass} from '../app/src/main/assets/tex/compile-state.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {createPDFHighlighter} from '../app/src/main/assets/pdf-highlights.mjs';
import {LiveEditor} from '../app/src/main/assets/editor.mjs';
import {latexEditContext} from '../app/src/main/assets/editor-assist.mjs';
import {createPDFNoteOrigin} from '../app/src/main/assets/pdf-note-origin.mjs';
import {createPDFWorkspace} from '../app/src/main/assets/pdf-workspace.mjs';

const require = createRequire(import.meta.url);
const {VaultStore} = require('../desktop/vault-store.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = rel => fs.readFileSync(path.join(ASSETS, rel), 'utf8');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makeMiniDom() {
  const makeClassList = el => {
    const set = new Set();
    return {
      add(...xs) { xs.forEach(x => x && set.add(x)); el.className = [...set].join(' '); },
      remove(...xs) { xs.forEach(x => set.delete(x)); el.className = [...set].join(' '); },
      toggle(x, f) { const on = f === undefined ? !set.has(x) : !!f; if (on) set.add(x); else set.delete(x); el.className = [...set].join(' '); return on; },
      contains(x) { return set.has(x); },
    };
  };
  function makeEl(tag, attrs = {}) {
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      childNodes: [],
      parentNode: null,
      parentElement: null,
      dataset: {},
      style: {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      },
      attributes: new Map(),
      hidden: false,
      disabled: false,
      open: false,
      value: '',
      className: '',
      textContent: '',
      ownerDocument: null,
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
        if (k === 'class') this.className = String(v);
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[camel] = String(v);
        }
      },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      hasAttribute(k) { return this.attributes.has(k); },
      removeAttribute(k) { this.attributes.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null) continue;
          const node = typeof n === 'string' ? {nodeType: 3, data: n, textContent: n, parentNode: this, parentElement: this} : n;
          if (node.parentNode && node.parentNode !== this && node.remove) node.remove();
          node.parentNode = this;
          node.parentElement = this;
          this.childNodes.push(node);
          if (node.nodeType === 1) this.children.push(node);
        }
      },
      replaceChildren(...nodes) {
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
      closest(sel) {
        const match = node => {
          if (!node || node.nodeType !== 1) return false;
          for (const part of sel.split(',').map(s => s.trim())) {
            if (part.startsWith('.') && node.classList.contains(part.slice(1))) return true;
            if (part.startsWith('[') && part.endsWith(']')) {
              const attr = part.slice(1, -1);
              if (node.hasAttribute(attr)) return true;
            }
            if (node.tagName.toLowerCase() === part.toLowerCase()) return true;
          }
          return false;
        };
        for (let cur = this; cur; cur = cur.parentElement) if (match(cur)) return cur;
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const match = node => {
          if (!node || node.nodeType !== 1) return false;
          for (const part of sel.split(',').map(s => s.trim())) {
            if (part.startsWith('.') && node.classList.contains(part.slice(1))) return true;
            if (part.startsWith('[data-highlight-id]') && node.dataset.highlightId !== undefined) return true;
            if (part.startsWith('[data-id="') && node.dataset.id === part.slice(10, -2)) return true;
            if (node.tagName.toLowerCase() === part.toLowerCase()) return true;
          }
          return false;
        };
        const walk = node => {
          for (const c of node.children || []) {
            if (match(c)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      addEventListener(type, fn, opts) {
        if (opts?.signal?.aborted) return;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        opts?.signal?.addEventListener?.('abort', () => listeners.get(type)?.delete(fn), {once: true});
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) {
        const event = {target: this, preventDefault() {}, stopPropagation() {}, ...ev};
        for (const fn of [...(listeners.get(event.type) || [])]) fn.call(this, event);
        return true;
      },
      click() { this.onclick?.({target: this, preventDefault() {}, stopPropagation() {}}); this.dispatchEvent({type: 'click'}); },
    };
    el.classList = makeClassList(el);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.ownerDocument = doc;
    return el;
  }
  const docListeners = new Map();
  const head = {children: [], childNodes: [], append(...xs) { this.children.push(...xs); }};
  const body = {children: [], childNodes: [], append(...xs) { this.children.push(...xs); }};
  const doc = {
    head,
    body,
    activeElement: null,
    _selection: {rangeCount: 0, isCollapsed: true, anchorNode: null, getRangeAt() { return null; }, removeAllRanges() {}},
    createElement: tag => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    querySelector: sel => {
      if (sel.includes('pdf-highlights')) return {rel: 'stylesheet'};
      return null;
    },
    getSelection() { return this._selection; },
    addEventListener(type, fn, opts) {
      if (opts?.signal?.aborted) return;
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
      opts?.signal?.addEventListener?.('abort', () => docListeners.get(type)?.delete(fn), {once: true});
    },
    dispatchEvent(ev) {
      const event = {target: body, preventDefault() {}, ...ev};
      for (const fn of [...(docListeners.get(event.type) || [])]) fn.call(doc, event);
    },
  };
  return {doc, makeEl};
}

// ============================================================================
// 77.1 (B2-1): v65 VALIDATION.md ceiling relaxed with >= v65 floor preserved
// ============================================================================

test('77.1 (B2-1): v65 VALIDATION.md version matcher accepts v65..v999 and rejects pre-v65 regressions', () => {
  const v65Src = fs.readFileSync(path.join(ROOT, 'tests', 'third-party-docs-and-compliance-v65.test.mjs'), 'utf8');
  const match = v65Src.match(/assert\.match\(validation,\s*(\/[^/]+\/)\)/);
  assert.ok(match, 'Expected VALIDATION.md regex assertion in v65 test');
  const re = new RegExp(match[1].slice(1, -1));
  for (const good of ['`v33`–`v65`', '`v33`–`v66`', '`v33`–`v70`', '`v33`–`v78`', '`v33`–`v120`']) {
    assert.match(good, re, `Expected matcher to accept ${good}`);
  }
  for (const bad of ['`v33`–`v64`', '`v33`–`v59`', '`v33`–`v40`']) {
    assert.doesNotMatch(bad, re, `Expected matcher to reject pre-v65 baseline ${bad}`);
  }
});

// ============================================================================
// 77.2 (B2-2): Broadened adaptive rerun detection + .lol secondary aux
// ============================================================================

test('77.2 (B2-2): requestsAnotherPass detects longtable, hyperref /PageLabels, tikz/zref positions, natbib, and keeps unresolved refs false', () => {
  const mustRerunLogs = [
    'Package longtable Warning: Table widths have changed. Rerun LaTeX.',
    'Package hyperref Warning: Rerun to get /PageLabels entry.',
    'Package hyperref Warning: Rerun to get outlines right.',
    'Package hyperref Warning: Rerun to get bookmarks right.',
    'Package tikz Warning: Rerun to get picture positions right.',
    'Package zref Warning: Rerun to get page labels right.',
    'Package natbib Warning: Citation(s) may have changed. Rerun to get citations correct.',
    'Package rerunfilecheck Warning: File `main.out` has changed.',
    'Please rerun pdfLaTeX.',
  ];
  for (const log of mustRerunLogs) {
    assert.equal(requestsAnotherPass(log), true, `Expected rerun for log: ${log}`);
  }
  // Contract preserved: unresolved references must never loop extra passes
  assert.equal(requestsAnotherPass('LaTeX Warning: There were undefined references.'), false);
  assert.equal(requestsAnotherPass('LaTeX Warning: Reference `sec:missing` on page 1 undefined.'), false);

  const patchPy = fs.readFileSync(path.join(ROOT, 'tools', 'patch-offline-worker.py'), 'utf8');
  const workerJs = readAsset('tex/swiftlatexpdftex.js');
  assert.match(patchPy, /toc\|lof\|lot\|nav\|snm\|out\|thm\|loa\|loe\|lol/, 'patch-offline-worker.py tracks .lol');
  assert.match(workerJs, /toc\|lof\|lot\|nav\|snm\|out\|thm\|loa\|loe\|lol/, 'swiftlatexpdftex.js tracks .lol');
  assert.equal(workerJs.includes('\r\n'), false, 'swiftlatexpdftex.js strictly uses LF');
});

// ============================================================================
// 77.3 (B2-3): TeXyoN worker slot eviction on any thrown compile() error
// ============================================================================

test('77.3 (B2-3): TexyonEngineAdapter evicts worker slot on any thrown compile() error while keeping normal syntax errors resident', async () => {
  let spawnCount = 0;
  let closedCount = 0;
  let nextBehavior = 'syntax-error';
  const adapter = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => {
      const id = ++spawnCount;
      return {
        async compile() {
          if (nextBehavior === 'syntax-error') {
            return {outcome: 'errors', published: false, diagnostics: [{severity: 'error', message: 'Undefined control sequence', line: 3}], log: '! Undefined control sequence.'};
          }
          if (nextBehavior === 'throw-transient') {
            throw new Error('Unexpected compiler bridge exception');
          }
          return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: `ok-worker-${id}`};
        },
        async exportPdf() {
          return {pdf: new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10]), elapsedMs: 1};
        },
        async close() { closedCount++; },
      };
    },
  });
  try {
    // 1. Normal LaTeX syntax error returns status 1 WITHOUT evicting worker slot
    const r1 = await adapter.compile('\\documentclass{article}\\begin{document}\\bogus\\end{document}', {incrementalKey: 'doc-1'});
    assert.equal(r1.status, 1);
    assert.equal(spawnCount, 1);
    assert.equal(closedCount, 0, 'normal syntax error keeps worker resident');

    // 2. Non-fatal thrown compile() error MUST evict slot (because upstream clears #sentSources)
    nextBehavior = 'throw-transient';
    const r2 = await adapter.compile('\\documentclass{article}\\begin{document}x\\end{document}', {incrementalKey: 'doc-1'});
    assert.equal(r2.status, -254);
    assert.equal(closedCount, 1, 'thrown compile() error must evict worker slot immediately');
    assert.equal(adapter.workers.size, 0, 'evicted slot removed from active workers map');

    // 3. Subsequent compile spawns a clean fresh worker without stale state
    nextBehavior = 'ok';
    const r3 = await adapter.compile('\\documentclass{article}\\begin{document}clean\\end{document}', {incrementalKey: 'doc-1'});
    assert.equal(r3.status, 0);
    assert.equal(spawnCount, 2, 'fresh worker spawned after eviction');
    assert.match(r3.log, /ok-worker-2/);
  } finally {
    adapter.close();
  }

  // Provenance-locked files must remain 100% untouched vs v1.21.2 backup if present
  const backupRoot = path.resolve(ROOT, '..', '2-Older-Workspace-Backups', 'v1.21.2');
  if (fs.existsSync(backupRoot)) {
    for (const rel of [
      'app/src/main/assets/tex/busytex/busytex_pipeline.js',
      'app/src/main/assets/tex/texyon/index.js',
      'app/src/main/assets/tex/texyon/splice.js',
      'app/src/main/assets/tex/texyon/worker.js',
    ]) {
      assert.equal(sha256File(path.join(ROOT, rel)), sha256File(path.join(backupRoot, rel)), `Provenance-locked file altered: ${rel}`);
    }
  }
});

// ============================================================================
// 77.4 (B2-4): pdf-highlights clears failed indexPromise without passive loop
// ============================================================================

test('77.4 (B2-4): createPDFHighlighter clears failed indexPromise for deliberate retry while passive selectionchange never loops', async () => {
  const {doc, makeEl} = makeMiniDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const container = makeEl('div');
    const toolbar = makeEl('div');
    const pageWrap = makeEl('div');
    const textSpan = makeEl('span');
    textSpan.textContent = 'Hello';
    pageWrap.append(textSpan);
    container.append(pageWrap);
    const errors = [];
    const hl = createPDFHighlighter({
      container,
      toolbar,
      getState: () => ({id: 'n1', source: 'Hello', highlights: []}),
      onError: msg => errors.push(msg),
    });
    try {
      hl.setVisible(true);
      hl.registerPage({wrapper: pageWrap, textLayer: pageWrap, textDivs: [textSpan], content: {items: []}, viewport: {width: 400, height: 600}, pageNumber: 1});
      // Pass invalid bytes (>0 bytes, corrupt PDF header -> buildPDFHighlightIndex rejects)
      await hl.setDocument({bytes: new Uint8Array([1, 2, 3, 4]), source: 'Hello', id: 'n1', defer: false});
      assert.equal(errors.length, 1, 'initial failure reported once');

      // Passive selectionchange with active non-collapsed selection inside container MUST NOT loop retries
      doc._selection = {
        rangeCount: 1,
        isCollapsed: false,
        anchorNode: textSpan,
        getRangeAt: () => ({startContainer: textSpan, endContainer: textSpan}),
        removeAllRanges() {},
      };
      for (let i = 0; i < 5; i++) doc.dispatchEvent({type: 'selectionchange'});
      await new Promise(r => setTimeout(r, 20));
      assert.equal(errors.length, 1, 'passive selectionchange must NOT retry a failed index');

      // Deliberate action (opening Highlights <details>) MUST retry cleanly (indexPromise was cleared!)
      const details = toolbar.querySelector('details');
      details.open = true;
      details.dispatchEvent({type: 'toggle'});
      await new Promise(r => setTimeout(r, 20));
      assert.equal(errors.length, 2, 'deliberate Highlights open retried indexing after failure');
    } finally {
      hl.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 77.5 (B2-5): VaultStore.scan() preserves vault-preamble inheritance
// ============================================================================

test('77.5 (B2-5): VaultStore.scan() preserves note.preamble === undefined on external body-only edits and imports explicit preamble edits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v77-b25-'));
  const userData = path.join(dir, 'ud');
  const vaultDir = path.join(dir, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  try {
    const store = new VaultStore({userData});
    store.openFolder(vaultDir);
    const data = JSON.parse(store.read());
    data.settings.preamble = '\\newcommand{\\RR}{\\mathbb{R}}';
    data.notes = [{id: 'note-inherit', title: 'Analysis', source: 'Original body $\\RR$.', updatedAt: new Date().toISOString()}];
    data.activeId = 'note-inherit';
    assert.equal(store.save(JSON.stringify(data), store.token), true);

    const managedPath = path.join(vaultDir, store.state.files['note-inherit'].path);
    const disk1 = fs.readFileSync(managedPath, 'utf8');
    assert.ok(disk1.includes('\\newcommand{\\RR}{\\mathbb{R}}'), 'managed .tex includes inherited vault preamble');

    // 1. External body-only edit (preamble block unchanged) -> must preserve note.preamble === undefined!
    const editedBody = disk1.replace('Original body $\\RR$.', 'Externally edited body $\\RR$.');
    fs.writeFileSync(managedPath, editedBody, 'utf8');
    const reloaded1 = JSON.parse(store.reload(store.token).raw);
    const n1 = reloaded1.notes.find(n => n.id === 'note-inherit');
    assert.equal(n1.source, 'Externally edited body $\\RR$.');
    assert.equal(n1.preamble, undefined, 'body-only external edit must keep vault-preamble inheritance (preamble === undefined)');

    // 2. Deliberate external preamble edit -> MUST materialize note.preamble!
    const editedPreamble = editedBody.replace('\\newcommand{\\RR}{\\mathbb{R}}', '\\newcommand{\\RR}{\\mathbb{R}}\n\\newcommand{\\CC}{\\mathbb{C}}');
    fs.writeFileSync(managedPath, editedPreamble, 'utf8');
    const reloaded2 = JSON.parse(store.reload(store.token).raw);
    const n2 = reloaded2.notes.find(n => n.id === 'note-inherit');
    assert.match(n2.preamble || '', /\\newcommand\{\\CC\}\{\\mathbb\{C\}\}/, 'deliberate external preamble edit is imported');
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

// ============================================================================
// 77.6 (B2-6): PDF recovery rewrites #heading, #^block, #page= & C# titles
// ============================================================================

test('77.6 (B2-6): pdf-workspace recovery rewrites fragment links (#heading, #^block, #page=) and titles containing # on collision', async () => {
  const sha = 'a'.repeat(64);
  const rawPdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);
  const rawB64 = Buffer.from(rawPdf).toString('base64');
  const docId = '11111111-1111-4111-8111-111111111111';
  const store = {
    info: {token: 'tok-b26', name: 'Test Vault'},
    native: {
      async inspectPDFDocument() {
        return {ok: true, isAnnotated: true, sha256: sha};
      },
      async ensurePDFDocument({documentId}) {
        return {
          ok: true,
          isAnnotated: true,
          pdfDocument: {version: 1, fileName: 'C# Guide.pdf', sha256: sha, pageCount: 5, annotations: []},
          recovery: {
            document: {
              id: docId,
              title: 'C# Guide',
              pdfDocument: {
                version: 1,
                fileName: 'C# Guide.pdf',
                sha256: sha,
                pageCount: 5,
                annotations: [{id: 'a1', color: '#ffe66d', highlight: true, quote: 'Intro', segments: [{page: 1, quads: [[0, 0, 10, 0, 0, 10, 10, 10]]}]}],
              },
            },
            notes: [{
              id: 'ann-1',
              title: 'C# Guide',
              source: 'See [[C# Guide#Intro]], [[C# Guide#^blk1|Block]], ![[C# Guide#page=2]], and [[Paper#Theorem 1]].',
              preamble: '',
              pdfAnnotation: {documentId: docId, anchorId: 'a1'},
            }],
          },
        };
      },
      async readPDFDocument() { return {ok: true, base64: rawB64}; },
      async flushPDFDocuments() { return {ok: true, state: 'ready'}; },
    },
    current: {
      schemaVersion: 1,
      notes: [
        // Colliding existing note titles force recovery to rename both recovered PDF & annotation titles!
        {id: 'existing-1', title: 'C# Guide', source: 'Existing', updatedAt: '2026-01-01T00:00:00Z'},
      ],
      settings: {},
    },
    save() { return true; },
    notify() {},
  };
  const ws = createPDFWorkspace({store});
  const res = await ws.prepareOpen({name: 'C# Guide.pdf', bytes: rawPdf});
  assert.ok(res?.documentId, 'recovered PDF returned documentId');
  const recoveredDoc = store.current.notes.find(n => n.kind === 'pdf');
  const recoveredNote = store.current.notes.find(n => n.kind === 'annotation');
  assert.ok(recoveredDoc && recoveredNote, 'PDF and annotation note recovered');
  assert.notEqual(recoveredDoc.title, 'C# Guide', 'colliding PDF title was disambiguated');
  assert.notEqual(recoveredNote.title, 'C# Guide', 'colliding annotation title was disambiguated');
  // Recovery titleMap maps original 'C# Guide' to the last renamed collision target (annotation note)
  const expectedTarget = recoveredNote.title;
  assert.ok(recoveredNote.source.includes(`[[${expectedTarget}#Intro]]`), `Expected #Intro rewritten: ${recoveredNote.source}`);
  assert.ok(recoveredNote.source.includes(`[[${expectedTarget}#^blk1|Block]]`), `Expected #^blk1|Block rewritten: ${recoveredNote.source}`);
  assert.ok(recoveredNote.source.includes(`![[${expectedTarget}#page=2]]`), `Expected #page=2 rewritten: ${recoveredNote.source}`);
  assert.ok(recoveredNote.source.includes('[[Paper#Theorem 1]]'), 'Unrelated link preserved');
});

// ============================================================================
// 77.7 (B2-7a–d): Live indent guard, checkpoint lookahead, modal zoom & poll
// ============================================================================

test('77.7 (B2-7a–d): Live indent prefix guard, checkpoint multiline \\begin lookahead, modal zoom block, and error poll stop', async () => {
  // B2-7a: indentPrefixChanged catches mid-indent delete/insert & whitespace-only collapse
  const indentWrap = {nodeType: 1, closest(sel) { return sel === '.live-indent-line' ? this : null; }};
  const textInWrap = {nodeType: 3, parentElement: indentWrap};
  const plainText = {nodeType: 3, parentElement: {closest() { return null; }}};
  const check = LiveEditor.prototype.indentPrefixChanged;
  assert.equal(check('    hello', '    hello!', 9, textInWrap), false, 'ordinary edit inside indented line stays fast');
  assert.equal(check('hello', 'hello!', 5, plainText), false, 'ordinary edit on unindented line stays fast');
  assert.equal(check('    hello', '   hello', 2, textInWrap), true, 'deleting space inside indent forces re-render');
  assert.equal(check('    hello', '     hello', 2, textInWrap), true, 'inserting space inside indent forces re-render');
  assert.equal(check('  a', '  ', 2, textInWrap), true, 'deleting last non-space char in .live-indent-line forces re-render');
  assert.equal(check('  ', '  a', 2, plainText), true, 'adding non-space char to whitespace line forces indent wrap');

  // B2-7b: multiline \begin\n {align} right across a 64-line checkpoint boundary
  const prefixLines = Array.from({length: 63}, (_, i) => `Line ${i + 1} prose text with plenty of characters to cross 2048 bytes ${'x'.repeat(35)}`).join('\n');
  const beforeDoc = prefixLines + '\n\\begin\n   text after';
  // Warm the checkpoint cache on beforeDoc
  const ctxBefore = latexEditContext(beforeDoc, beforeDoc.length);
  assert.equal(ctxBefore.math, null);
  // Now edit line 65 to complete {align} after \begin\n
  const afterDoc = prefixLines + '\n\\begin\n   {align}\n x + y = z';
  const warmCtx = latexEditContext(afterDoc, afterDoc.length);
  // Compare against a fresh uncached string with unique prefix length
  const coldCtx = latexEditContext(' ' + afterDoc, afterDoc.length + 1);
  assert.equal(warmCtx.math, 'environment', 'multiline \\begin\\n {align} enters math environment across checkpoint');
  assert.equal(warmCtx.math, coldCtx.math, 'warm checkpoint result matches cold parse identically');

  // B2-7c: workspace.mjs blocks Ctrl/Cmd zoom behind open modals and on AltGr
  const wsSrc = readAsset('workspace.mjs');
  assert.match(wsSrc, /!event\.altKey&&\['\+','=','-','0'\]\.includes\(event\.key\)&&activePane\)\{if\(document\.querySelector\('dialog\[open\],\.modal-backdrop:not\(\[hidden\]\)'\)\)return;/);

  // B2-7d: pdf-note-origin stops 600 ms re-polling on unchanged error state, resumes on change
  const {doc, makeEl} = makeMiniDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const root = makeEl('div');
    const heading = makeEl('div'); heading.className = 'note-heading';
    root.append(heading);
    let statusCalls = 0;
    let currentState = 'error';
    const note = {id: 'ann-1', kind: 'annotation', title: 'Ann', source: 'Note', pdfAnnotation: {documentId: 'pdf-1', anchorId: 'a1'}};
    const pdfNote = {id: 'pdf-1', kind: 'pdf', title: 'Book', pdfDocument: {fileName: 'Book.pdf', annotations: [{id: 'a1', quote: 'Q', segments: [{page: 1}]}]}};
    const store = {
      info: {token: 'tok-b27d'},
      native: {
        async pdfDocumentStatus() {
          statusCalls++;
          return {ok: true, state: currentState, error: currentState === 'error' ? 'Disk full' : ''};
        },
      },
      current: {notes: [note, pdfNote], settings: {}},
    };
    const origin = createPDFNoteOrigin({root, store, getNote: () => note});
    try {
      origin.refresh();
      await new Promise(r => setTimeout(r, 700));
      assert.equal(statusCalls, 1, 'initial error status fetched once');
      // Calling refresh() repeatedly while unchanged in error state must NOT re-poll
      origin.refresh();
      origin.refresh();
      await new Promise(r => setTimeout(r, 700));
      assert.equal(statusCalls, 1, 'error state must NOT re-poll every 600 ms on unchanged note');

      // Changing note source changes pollSignature -> triggers fresh poll after 600 ms debounce
      currentState = 'ready';
      note.source = 'Updated note';
      origin.refresh();
      await new Promise(r => setTimeout(r, 700));
      assert.equal(statusCalls, 2, 'changed note state re-polls status');
    } finally {
      origin.destroy();
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 77.8 (B2-8): Secondary Beamer dialog buttons & <select> themed cleanly
// ============================================================================

test('77.8 (B2-8): Beamer secondary dialogs style action buttons and <select> with theme tokens and zero transition:all', () => {
  const css = readAsset('beamer-workspace.css');
  const js = readAsset('beamer-workspace.mjs');
  assert.match(js, /beamer-font-size-dialog/, 'openFrameFontSize tags dialog with semantic class');
  assert.match(css, /\.beamer-modal\s+\.modal\s*>\s*button/, 'secondary Beamer modal direct buttons styled');
  assert.match(css, /\.beamer-modal\s+\.modal\s+select/, 'secondary Beamer modal selects styled');
  assert.match(css, /\.beamer-font-size-dialog/, 'Slide Font Size dialog layout styled');
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i, 'zero transition: all in beamer-workspace.css');
});
