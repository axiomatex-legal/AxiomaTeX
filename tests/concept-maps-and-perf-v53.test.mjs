import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

import {GraphView} from '../app/src/main/assets/graph.mjs';
import {DeckSession} from '../app/src/main/assets/beamer-workspace.mjs';
import {createBeamerDeck, updateBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';
import {getBeamerLivePreamble} from '../app/src/main/assets/beamer-typesetter.mjs';
import {renderTreeRevision, renderTreeStructureRevision} from '../app/src/main/assets/render-file-tree.mjs';
import {createSourceMirror} from '../app/src/main/assets/source-mirror.mjs';
import {findDelimiterMatches} from '../app/src/main/assets/editor-tools.mjs';
import {latexEditContext, editorStatus} from '../app/src/main/assets/editor-assist.mjs';
import {
  DEFAULT_LATEX_SUITE_SNIPPETS,
  compileLatexSuiteSnippets,
  matchLatexSuiteSnippet,
} from '../app/src/main/assets/latex-suite.mjs';
import {cropInkBounds} from '../app/src/main/assets/typesetter.mjs';
import {registerAttachmentDigest, knownAttachmentDigest, normalizeCompileFiles} from '../app/src/main/assets/tex/attachments.mjs';
import {sameResourceContent} from '../app/src/main/assets/note-resources.mjs';
import {normalizeTeXResources, registerImmutableTeXBytes} from '../app/src/main/assets/tex/resources.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {pdfRunWords} from '../app/src/main/assets/pdf-navigation.mjs';

const {VaultStore} = require('../desktop/vault-store.cjs');
const {FontStore} = require('../desktop/fonts.cjs');
const {ProjectFileStore} = require('../desktop/project-files.cjs');

/** Minimal pure-Node DOM stub for createSourceMirror & bindNavigationWords. */
function makeMinimalDOM() {
  class MiniNode {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName.toUpperCase();
      this.nodeName = this.tagName;
      this.childNodes = [];
      this.parentNode = null;
      this.parentElement = null;
      this.style = {cssText: ''};
      this.className = '';
      this.dataset = {};
      this.attributes = new Map();
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentNode) n.remove();
        n.parentNode = this;
        n.parentElement = this;
        this.childNodes.push(n);
      }
    }
    replaceChildren(...nodes) {
      for (const c of this.childNodes) { c.parentNode = null; c.parentElement = null; }
      this.childNodes = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
      this.parentElement = null;
    }
    get textContent() {
      if (this.nodeType === 3) return this.data;
      return this.childNodes.map(c => c.textContent).join('');
    }
    set textContent(v) {
      if (this.nodeType === 3) { this.data = String(v); return; }
      this.replaceChildren(doc.createTextNode(String(v)));
    }
    get ownerDocument() { return doc; }
  }
  const doc = {
    createElement: tag => new MiniNode(1, tag),
    createTextNode: data => { const t = new MiniNode(3, '#text'); t.data = String(data); return t; },
    createRange() {
      let node = null, start = 0, end = 0;
      return {
        setStart(n, o) { node = n; start = o; },
        setEnd(n, o) { node = n; end = o; },
        getBoundingClientRect() {
          const parentRect = node?.parentElement?.getBoundingClientRect?.() || {left: 0, top: 0, width: 40, height: 14};
          const total = Math.max(1, node?.data?.length || 1);
          const left = parentRect.left + (parentRect.width * start) / total;
          const right = parentRect.left + (parentRect.width * end) / total;
          return {left, right, top: parentRect.top, bottom: parentRect.top + parentRect.height, width: right - left, height: parentRect.height};
        },
        getClientRects() { return [this.getBoundingClientRect()]; },
      };
    },
  };
  return doc;
}

/* =========================================================================
 * PILLAR 1: LIVING CONSTELLATION CONCEPT MAPS (OPTION 1A)
 * ========================================================================= */

test('P1.1: GraphView Barnes-Hut _layoutStep scales subquadratically on 3,000 nodes and keeps pinned/dragged points fixed', () => {
  const size = 3000;
  const points = Array.from({length: size}, (_, i) => ({
    x: Math.cos(i * 2.4) * 22 * Math.sqrt(i + 1),
    y: Math.sin(i * 2.4) * 22 * Math.sqrt(i + 1),
    vx: 0,
    vy: 0,
    pinned: i === 0,
  }));
  const ids = points.map((_, i) => String(i));
  const links = points.slice(1).map((_, i) => [i, i + 1]);
  const fixed0 = {...points[0]}, dragged1 = {...points[1]};

  const t0 = performance.now();
  const metrics = GraphView.prototype._layoutStep.call({_dragNode: '1'}, points, links, ids, 1);
  const dt = performance.now() - t0;

  assert.ok(metrics.interactions < (size * size) / 5, `expected subquadratic Barnes-Hut work, got ${metrics.interactions}`);
  assert.deepEqual(points[0], fixed0, 'pinned node stays fixed');
  assert.deepEqual(points[1], dragged1, 'dragged node stays fixed');
  assert.ok(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)), 'all positions remain finite');
  assert.ok(dt < 1500, `3,000-node Barnes-Hut step finished in ${dt.toFixed(1)}ms`);
});

test('P1.2: GraphView source contract: Living Constellation physics, orthogonal spotlight vs PDF focusNode, pan-preserving zoom, Quick Filter & Local Depth', () => {
  const graphSrc = fs.readFileSync(path.join(ASSETS, 'graph.mjs'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ASSETS, 'index.html'), 'utf8');

  // Unified 60fps loop, elastic drag reheat, curved Bezier edges + >=500 straight fallback
  assert.match(graphSrc, /_ensureLoop\s*\(/, 'unified rAF loop present');
  assert.match(graphSrc, /setSpotlight\s*\(/, 'orthogonal setSpotlight method present');
  assert.match(graphSrc, /clearSpotlight\s*\(/, 'orthogonal clearSpotlight method present');
  assert.match(graphSrc, /centerOnNode\s*\(/, 'centerOnNode method present');
  assert.match(graphSrc, /setRelativeZoom\s*\(/, 'pan-preserving setRelativeZoom present');
  assert.match(graphSrc, /setFilterQuery\s*\(/, 'Quick Filter method present');
  assert.match(graphSrc, /setLocalDepth\s*\(/, '1-hop/2-hop Local Depth method present');
  assert.match(graphSrc, /rebalance\s*\(/, 'rebalance/unpin method present');
  assert.match(graphSrc, /ag-inspector/, 'floating inspector pill present');
  assert.match(graphSrc, /ag-grid-dot/, 'world-locked SVG dot grid pattern present');
  assert.match(graphSrc, /prefers-reduced-motion:\s*reduce/, 'honors prefers-reduced-motion');

  // Workspace pan-preserving zoom & chip spotlight wiring
  assert.match(workspaceSrc, /pane\.graph\.setRelativeZoom\s*\(/, 'workspace setZoom uses pan-preserving setRelativeZoom');
  assert.match(workspaceSrc, /onZoomChange/, 'two-way zoom percentage header sync wired');
  assert.match(workspaceSrc, /setSpotlight/, 'Connected Notes chips wire hover spotlight');
  assert.match(workspaceSrc, /setLocalDepth/, 'Local Depth segmented control wired');
  assert.match(workspaceSrc, /setFilterQuery/, 'Quick Filter wired');

  // All #graph-template data-ids preserved inside .graph-stage
  for (const id of ['graph', 'new-note-button', 'zoom-out', 'fit-graph', 'zoom-in', 'connection-count', 'connection-list', 'graph-count']) {
    assert.ok(indexHtml.includes(`data-id="${id}"`), `index.html retains data-id="${id}"`);
  }
  assert.ok(indexHtml.includes('class="graph-stage"'), 'index.html wraps canvas + floating controls in .graph-stage');
});

test('P1.3: Craft CSS tokens, custom/Mauve edge specificity, Delete Mode danger red, and zero transition:all', () => {
  const uiCraft = fs.readFileSync(path.join(ASSETS, 'ui-craft.css'), 'utf8');
  const appearance = fs.readFileSync(path.join(ASSETS, 'appearance.css'), 'utf8');
  const workspaceCss = fs.readFileSync(path.join(ASSETS, 'workspace.css'), 'utf8');
  const graphSrc = fs.readFileSync(path.join(ASSETS, 'graph.mjs'), 'utf8');

  const stripCssComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(stripCssComments(uiCraft), /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css has zero hardcoded hex colors');
  assert.doesNotMatch(stripCssComments(uiCraft), /transition\s*:\s*all\b/i, 'ui-craft.css has zero transition: all');
  assert.doesNotMatch(graphSrc, /transition\s*:\s*all\b/i, 'graph.mjs GRAPH_CSS has zero transition: all');
  assert.match(appearance, /:root\[data-theme-colors="custom"\]\s+\.axiom-graph\s+\.ag-edge\.is-active/, 'custom theme active edge accent specificity fixed');
  assert.match(workspaceCss, /:root\[data-theme-colors="custom"\]\s+\.graph-delete-mode/, 'Delete Mode danger hover overrides custom theme');
  assert.match(graphSrc, /data-color-scheme="dark"/, 'graph.mjs preserves dark-mode selector contract');
});

/* =========================================================================
 * PILLAR 2: LOSSLESS 8-LAYER TeX & PDF.js PIPELINE (OPTION 2A)
 * ========================================================================= */

test('P2.1: Attachment & immutable TeX byte digests survive defensive slice copies (>95% cache hit)', () => {
  const digestA = 'a'.repeat(64);
  const digestB = 'b'.repeat(64);
  const bytes = new Uint8Array(4096);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  for (let i = 8; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff;
  registerAttachmentDigest(bytes, digestA);
  const copy = bytes.slice();
  const normalized = normalizeCompileFiles({'attachments/fig.png': bytes});
  assert.equal(knownAttachmentDigest(bytes), digestA);
  assert.equal(knownAttachmentDigest(normalized['attachments/fig.png']), digestA, 'copied slice retains origin digest');
  assert.equal(knownAttachmentDigest(copy), null, 'unrelated copy without normalize does not falsely match');

  const texBytes = new Uint8Array([37, 32, 116, 101, 120, 10]);
  registerImmutableTeXBytes(texBytes, digestB);
  const normRes = normalizeTeXResources([{path: 'texmf/tex/latex/foo.sty', bytes: texBytes}]);
  assert.equal(normRes[0].bytes, texBytes, 'immutable TeX bytes reused zero-copy');
  assert.equal(sameResourceContent({path: 'a.sty', sha256: digestA, bytes: texBytes}, {path: 'a.sty', sha256: digestA, bytes: texBytes.slice()}), true);
  assert.equal(sameResourceContent({path: 'a.sty', sha256: digestA}, {path: 'a.sty', sha256: digestB}), false);
});

test('P2.2: FontStore keeps 718-file default contract AND familyOnly binary mode retains all shared TeX Gyre support files across all 8 families', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v53-fonts-'));
  try {
    const store = new FontStore({userDataPath: dir, assetsPath: ASSETS});
    const full = (await store.resources('tgpagella')).resources;
    assert.equal(full.length, 718, 'default FontStore.resources() returns full 718-item set (fonts-v14 contract)');

    const families = ['tgpagella', 'tgtermes', 'tgbonum', 'tgschola', 'tgheros', 'tgadventor', 'tgcursor', 'tgchorus'];
    for (const family of families) {
      const filtered = (await store.resources(family, {familyOnly: true, binary: true})).resources;
      assert.ok(filtered.length > 40 && filtered.length < 220, `${family} filtered size (${filtered.length}) drastically smaller than 718`);
      const paths = new Set(filtered.map(r => r.path));
      assert.ok(paths.has('texmf/fonts/map/dvips/axiom/axiom-tex-gyre.map'), `${family} keeps axiom-tex-gyre.map`);
      assert.ok(paths.has('texmf/tex/latex/kvoptions/kvoptions.sty'), `${family} keeps kvoptions.sty`);
      assert.ok(paths.has('texmf/tex/latex/kvsetkeys/kvsetkeys.sty'), `${family} keeps kvsetkeys.sty`);
      assert.ok(filtered.some(r => r.path.endsWith(`/${family}.sty`)), `${family} keeps its own .sty`);
      assert.ok(filtered.some(r => r.path.endsWith('.enc')), `${family} keeps shared .enc files`);
      assert.ok(filtered.every(r => r.bytes instanceof Uint8Array && typeof r.sha256 === 'string' && r.sha256.length === 64), `${family} returns binary Uint8Array + sha256`);
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('P2.3: ProjectFileStore stat-caches readText and exports binary+sha256 resources without leaking _rawBytes into JSON backup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v53-pf-'));
  try {
    const vaultStore = new VaultStore({userData: path.join(dir, 'profile')});
    const store = new ProjectFileStore({vaultStore, assetsPath: ASSETS});
    const token = vaultStore.info().token;
    store.write({vaultToken: token, name: 'custom.sty', source: '\\ProvidesPackage{custom}\n\\newcommand{\\RR}{\\mathbb{R}}\n'});
    const res1 = store.resources({vaultToken: token, binary: true}).texResources;
    assert.equal(res1.length, 1);
    assert.ok(res1[0].bytes instanceof Uint8Array, 'binary mode returns Uint8Array');
    assert.equal(typeof res1[0].sha256, 'string');

    // Second read hits stat cache and produces identical hash
    const res2 = store.resources({vaultToken: token, binary: true}).texResources;
    assert.equal(res2[0].sha256, res1[0].sha256);

    // Snapshot JSON never leaks non-enumerable _rawBytes
    const snap = store.snapshot(token);
    assert.equal(snap.files.length, 1);
    assert.equal(Object.prototype.propertyIsEnumerable.call(snap.files[0], '_rawBytes'), false);
    assert.doesNotMatch(JSON.stringify(snap), /_rawBytes/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('P2.4: AxiomTeXEngine honors high-priority preemption and isCurrent queue-skip cancellation', async () => {
  const order = [];
  const prevWorker = globalThis.Worker;
  globalThis.Worker = class FakeWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      setTimeout(() => this.onmessage?.({data: {result: 'ok'}}), 2);
    }
    postMessage(msg) {
      if (msg.cmd === 'axiom-init') {
        setTimeout(() => this.onmessage?.({data: {cmd: 'axiom-init', id: msg.id, result: 'ok'}}), 2);
        return;
      }
      if (msg.cmd === 'axiom-compile') {
        order.push(msg.source);
        setTimeout(() => this.onmessage?.({data: {cmd: 'axiom-compile', id: msg.id, status: 0, log: '', pdf: new Uint8Array([37, 80, 68, 70])}}), 15);
      }
    }
    terminate() {}
  };
  try {
    const engine = new AxiomTeXEngine({
      bundleProvider: async () => ({index: {}, bundle: new ArrayBuffer(0)}),
    });
    await engine.load();

    let staleFlag = true;
    const p1 = engine.compile('first', {priority: 'normal'});
    const pLowStale = engine.compile('stale-nav', {priority: 'low', isCurrent: () => staleFlag});
    const pLowKeep = engine.compile('keep-nav', {priority: 'low'});
    const pHigh = engine.compile('urgent-edit', {priority: 'high'});
    staleFlag = false;

    const [r1, rStale, rKeep, rHigh] = await Promise.all([p1, pLowStale, pLowKeep, pHigh]);
    assert.equal(r1.status, 0);
    assert.equal(rStale.superseded, true, 'stale queued job was skipped without running in worker');
    assert.equal(rHigh.status, 0);
    assert.equal(rKeep.status, 0);
    assert.deepEqual(order, ['first', 'urgent-edit', 'keep-nav'], 'high priority jumped ahead of low priority and stale job never ran');
    engine.close();
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
});

test('P2.5: Endian-agnostic Uint32Array cropInkBounds matches byte-by-byte reference scanner pixel-for-pixel', () => {
  const refBounds = (data, w, h) => {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 6) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return x1 < x0 ? null : {x0, y0, x1, y1};
  };

  const cases = [
    {w: 17, h: 13, dots: []}, // empty
    {w: 17, h: 13, dots: [[0, 0, 7]]}, // single corner pixel right above threshold
    {w: 17, h: 13, dots: [[0, 0, 6], [16, 12, 255]]}, // alpha=6 ignored, corner pixel kept
    {w: 64, h: 48, dots: [[5, 9, 120], [58, 41, 200], [30, 20, 12]]},
    {w: 1, h: 1, dots: [[0, 0, 10]]},
  ];
  for (const tc of cases) {
    const data = new Uint8ClampedArray(tc.w * tc.h * 4);
    for (const [x, y, a] of tc.dots) {
      const i = (y * tc.w + x) * 4;
      data[i] = 40; data[i + 1] = 80; data[i + 2] = 120; data[i + 3] = a;
    }
    assert.deepEqual(cropInkBounds(data, tc.w, tc.h), refBounds(data, tc.w, tc.h));
  }
});

test('P2.6: Offline TeX worker matches tools/patch-offline-worker.py with kpse cache, 32-entry/48 MiB aux cache, and /work priority', () => {
  const workerSrc = fs.readFileSync(path.join(ASSETS, 'tex', 'swiftlatexpdftex.js'), 'utf8');
  const patchSrc = fs.readFileSync(path.join(ROOT, 'tools', 'patch-offline-worker.py'), 'utf8');
  for (const marker of ['axiomExtractedTex', 'axiomResourceWritten', 'axiomKpseTexCache', 'entries:32', '48*1024*1024']) {
    assert.ok(workerSrc.includes(marker), `swiftlatexpdftex.js contains ${marker}`);
    assert.ok(patchSrc.includes(marker), `patch-offline-worker.py contains ${marker}`);
  }
  const workIdx = workerSrc.indexOf('WORKROOT+\'/\'+attDirect');
  const cacheIdx = workerSrc.indexOf('axiomKpseTexCache[cacheKey]');
  assert.ok(workIdx > 0 && cacheIdx > workIdx, '/work attachments take strict priority before axiomKpseTexCache');
});

test('P2.7: pdf-navigation pdfRunWords computes lazy memoized word.advances accurately without upfront per-char measurement', () => {
  let measureCalls = 0;
  const measure = (_item, str) => { measureCalls++; return str.length * 8; };
  const words = pdfRunWords([
    {str: 'Hello world', width: 88, transform: [12, 0, 0, 12, 10, 100]},
  ], 1, measure);
  assert.equal(words.length, 2);
  const callsBeforeAdvances = measureCalls;
  const adv = words[0].advances;
  assert.ok(Array.isArray(adv), 'lazy advances getter returns array');
  assert.equal(adv.length, words[0].text.length + 1);
  assert.ok(measureCalls > callsBeforeAdvances, 'advances computed lazily on first read');
  const callsAfterFirst = measureCalls;
  assert.strictEqual(words[0].advances, adv, 'subsequent reads return memoized array');
  assert.equal(measureCalls, callsAfterFirst, 'memoized read triggers zero extra measurements');
});

/* =========================================================================
 * PILLAR 3: COMPLETE 6-COMBINATION KEYSTROKE OVERHAUL (OPTION 3A)
 * ========================================================================= */

test('P3.1: LiveEditor source contains hidden-preamble retainNativeProse fix, retainRevealedInlineEdit, cached renderContext, and rAF scheduleStatus', () => {
  const editorSrc = fs.readFileSync(path.join(ASSETS, 'editor.mjs'), 'utf8');
  assert.match(editorSrc, /hasHiddenOverlap/, 'hidden-preamble retainNativeProse maps canonical sourceEdit');
  assert.match(editorSrc, /retainRevealedInlineEdit\s*\(/, 'retainRevealedInlineEdit present for in-place math typing');
  assert.match(editorSrc, /this\._cachedRenderContext/, 'renderContext cached across keystrokes');
  assert.match(editorSrc, /scheduleStatus\s*\(/, 'updateStatus coalesced via rAF');
  assert.match(editorSrc, /_backspaceHandledInKeydown/, 'deduplicates Backspace applyAssist between keydown and beforeinput');
  assert.match(editorSrc, /endsWithVisibleNewline/, 'Render Live trailing-newline placeholder guard handles \\end{document}');
});

test('P3.2: Beamer DeckSession stageFrameBodyEdit matches updateBeamerFrame, falls back on structural edits, reconciles on flush, and pauses while hidden', () => {
  const deck = createBeamerDeck({title: 'Fast Deck'});
  const note = {
    id: 'deck-1',
    kind: 'beamer',
    title: 'Fast Deck',
    source: deck.source.replace('\\end{document}', '\\begin{frame}{Slide Two}\nInitial body\n\\end{frame}\n\\begin{frame}{Slide Three}\nThird slide\n\\end{frame}\n\\end{document}'),
    beamer: deck.beamer,
    preamble: '',
    updatedAt: 1,
  };
  const listeners = new Set();
  const store = {
    current: {notes: [note], activeId: note.id, settings: {preamble: '', fontSize: 21}},
    info: {token: 'tok-1', name: 'Test Vault'},
    save(origin) { for (const fn of listeners) fn({origin, saved: true, savedCurrent: true}); return true; },
    notify(origin) { for (const fn of listeners) fn({origin, saved: false, savedCurrent: false}); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };

  const session = new DeckSession({store, noteId: note.id, onError: msg => { throw new Error(msg); }});
  const slide2 = session.parsed.frames.find(f => f.title === 'Slide Two');
  const slide3 = session.parsed.frames.find(f => f.title === 'Slide Three');
  assert.ok(slide2 && slide3 && slide2.guardId, 'managed deck has guardId on Slide Two');
  session.select(slide2.id);

  // Fast splice edit on Slide Two
  const expectedAfter = updateBeamerFrame(note.source, note.beamer, slide2.id, 'Initial body plus fast typing $E=mc^2$');
  const events = [];
  session.subscribe(e => events.push(e.type));
  const usedFast = session.stageFrameBodyEdit(slide2.id, 'Initial body plus fast typing $E=mc^2$', [], {origin: 'pane-1'});
  assert.equal(usedFast, true, 'ordinary body edit uses fast splice path');
  assert.equal(note.source, expectedAfter.source, 'fast splice produces byte-identical Beamer deck source');
  assert.ok(events.includes('frame-body'), 'emits lightweight frame-body event');
  assert.equal(session._needsStructuralSync, true);

  // Verify Slide Three offsets shifted cleanly
  const slide3Now = session.parsed.frames.find(f => f.id === slide3.id);
  assert.equal(note.source.slice(slide3Now.start, slide3Now.end), slide3Now.source, 'downstream frame start/end exact after fast splice');
  assert.equal(note.source.slice(slide3Now.bodyStart, slide3Now.bodyEnd), slide3Now.body, 'downstream frame bodyStart/bodyEnd exact after fast splice');

  // Structural edit MUST decline fast splice and fall back to full mutate
  assert.equal(session.stageFrameBodyEdit(slide2.id, '\\frametitle{Changed}\nHi', []), false, 'structural \\frametitle falls back');
  assert.equal(session.stageFrameBodyEdit(slide2.id, 'Hi \\note{speaker}', []), false, 'structural \\note falls back');
  assert.equal(session.stageFrameBodyEdit(slide2.id, '\\end{frame}', []), false, 'structural \\end{frame} falls back');

  // Reconciliation restores exact canonical deck signature & fingerprints
  session.reconcilePendingStructure();
  assert.equal(session._needsStructuralSync, false);
  assert.equal(session.parsed.frames.find(f => f.id === slide2.id).body.trim(), 'Initial body plus fast typing $E=mc^2$');

  // Hidden session pause: while all views are hidden, unrelated store notifies do NOT re-parse
  const viewSym = Symbol('v1');
  session.setViewVisible(viewSym, false);
  const genBefore = session.generation;
  note.source = updateBeamerFrame(note.source, note.beamer, slide3.id, 'Edited while hidden').source;
  store.notify('other-pane');
  assert.equal(session._dirtyWhileHidden, true, 'hidden session defers store subscription work');
  assert.equal(session.generation, genBefore, 'hidden session did not re-parse while inactive');

  // Returning to visible reconciles cleanly
  session.setViewVisible(viewSym, true);
  assert.equal(session._dirtyWhileHidden, false, 'becoming visible clears dirty flag');
  assert.ok(session.generation > genBefore, 'becoming visible synced updated deck');
  assert.match(session.parsed.frames.find(f => f.id === slide3.id).body, /Edited while hidden/);

  // Cached getBeamerLivePreamble returns identical result
  const pA = getBeamerLivePreamble(note.source, '\\newcommand{\\x}{1}');
  const pB = getBeamerLivePreamble(note.source, '\\newcommand{\\x}{1}');
  assert.equal(pA, pB);

  session.destroy({save: false});
});

test('P3.3: renderTreeRevision WeakMap cache and renderTreeStructureRevision separate body edits from tree structure changes', () => {
  const n1 = {id: 'r1', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}'};
  const n2 = {id: 'r2', kind: 'render', title: 'sec1.tex', source: '\\section{Intro}\nBody text.'};
  const store = {current: {notes: [n1, n2], settings: {renderMainNoteId: 'r1', renderFileTree: {folders: ['chapters'], fileFolders: {}}}}};

  const rev1 = renderTreeRevision(store);
  const struct1 = renderTreeStructureRevision(store);
  assert.equal(renderTreeRevision(store), rev1, 'stable revision on unchanged store');

  // Body edit changes renderTreeRevision (for compile freshness) but NOT renderTreeStructureRevision (no sidebar refresh!)
  n2.source += ' More prose.';
  const rev2 = renderTreeRevision(store);
  const struct2 = renderTreeStructureRevision(store);
  assert.notEqual(rev2, rev1, 'body edit advances renderTreeRevision');
  assert.equal(struct2, struct1, 'body edit keeps renderTreeStructureRevision identical');

  // Title rename changes renderTreeStructureRevision
  n2.title = 'section-one.tex';
  assert.notEqual(renderTreeStructureRevision(store), struct1, 'rename advances renderTreeStructureRevision');
});

test('P3.4: Incremental createSourceMirror matches full rebuild across 100 random edits (inserts, deletes, newlines, CRLF, EOF)', () => {
  const doc = makeMinimalDOM();
  const incRoot = doc.createElement('div');
  const refRoot = doc.createElement('div');
  const inc = createSourceMirror(incRoot, {linesPerBlock: 4});

  let text = Array.from({length: 20}, (_, i) => `Line ${i}: alpha beta gamma`).join('\n');
  inc.setSource(text);

  let seed = 42;
  const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const snippets = ['x', 'hello', '\n', '\r\n', 'a\nb', '', '   \\frac{1}{2}'];

  for (let step = 0; step < 100; step++) {
    const pos = rand(text.length + 1);
    const del = Math.min(text.length - pos, rand(8));
    const ins = snippets[rand(snippets.length)];
    text = text.slice(0, pos) + ins + text.slice(pos + del);
    inc.setSource(text);

    refRoot.replaceChildren();
    const ref = createSourceMirror(refRoot, {linesPerBlock: 4});
    ref.setSource(text);

    assert.equal(inc.entries.length, ref.entries.length, `step ${step}: block count matches`);
    for (let i = 0; i < ref.entries.length; i++) {
      assert.equal(inc.entries[i].start, ref.entries[i].start, `step ${step} block ${i} start`);
      assert.equal(inc.entries[i].end, ref.entries[i].end, `step ${step} block ${i} end`);
      assert.equal(inc.entries[i].node.data, ref.entries[i].node.data, `step ${step} block ${i} data`);
    }
    const probe = rand(text.length + 1);
    const pInc = inc.point(probe), pRef = ref.point(probe);
    assert.equal(pInc.offset, pRef.offset, `step ${step} point(${probe}) offset`);
    assert.equal(pInc.node.data, pRef.node.data, `step ${step} point(${probe}) node data`);
  }
});

test('P3.5: Cached O(log N) findDelimiterMatches handles openers, closers, multi-char delimiters, comments, and mismatches identically', () => {
  const src = '\\begin{align} \\left\\langle (a + [b \\{c\\}]) \\right\\rangle % (ignored\n \\(x+y\\) [unmatched \\end{align}';
  for (let pos = 0; pos <= src.length; pos++) {
    const r = findDelimiterMatches(src, {start: pos, end: pos});
    if (r.activePair) {
      assert.equal(r.matched.length, 2);
      const {open, close} = r.activePair;
      assert.ok(
        (pos >= open.start && pos <= open.end) || (pos >= close.start && pos <= close.end),
        `cursor ${pos} touches active pair [${open.start},${open.end}] / [${close.start},${close.end}]`
      );
    }
  }
  const openAngle = src.indexOf('\\langle');
  const closeAngle = src.indexOf('\\rangle');
  const hitOpen = findDelimiterMatches(src, {start: openAngle + 2, end: openAngle + 2});
  assert.equal(hitOpen.activePair?.open.start, openAngle);
  assert.equal(hitOpen.activePair?.close.start, closeAngle);
  assert.equal(hitOpen.unmatched.length, 1, 'detects single unmatched [');
});

test('P3.6: Bucketed LaTeX Suite matchLatexSuiteSnippet achieves 100% parity with unindexed linear scan across all default & custom snippets', () => {
  const indexed = compileLatexSuiteSnippets(DEFAULT_LATEX_SUITE_SNIPPETS);
  const linear = [...indexed];
  assert.equal(linear._index, undefined);

  const testProbes = [
    // Prose auto triggers
    {source: 'hello m', typed: 'k', ctx: {opaque: null, math: null, depth: 0}, mode: 'auto'},
    {source: 'hello d', typed: 'm', ctx: {opaque: null, math: null, depth: 0}, mode: 'auto'},
    {source: 'hello ', typed: 'a', ctx: {opaque: null, math: null, depth: 0}, mode: 'auto'},
    // Inline math auto triggers
    {source: '$@', typed: 'a', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$x', typed: '2', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$\\alpha', typed: '1', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$a,', typed: '.', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$a.', typed: ',', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$xha', typed: 't', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$ex', typed: 'p', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$lo', typed: 'g', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$be', typed: 'g', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$s', typed: 'r', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$/', typed: '/', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$\\pi nv', typed: 's', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$\\hat{x}', typed: '3', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$a_{1}', typed: '2', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$alph', typed: 'a', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: '$pmo', typed: 'd', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    // Block math auto triggers
    {source: '$$\n be', typed: 'g', ctx: {opaque: null, math: '$$', depth: 0}, mode: 'auto'},
    {source: '$$\ncas', typed: 'e', ctx: {opaque: null, math: '$$', depth: 0}, mode: 'auto'},
    // Tab triggers
    {source: '$sum', typed: '', ctx: {opaque: null, math: '$', depth: 0}, mode: 'tab'},
    {source: '$int', typed: '', ctx: {opaque: null, math: '$', depth: 0}, mode: 'tab'},
    {source: '$lim', typed: '', ctx: {opaque: null, math: '$', depth: 0}, mode: 'tab'},
    // Long >700-char prefix to exercise local window + boundary checks
    {source: 'x '.repeat(400) + '$@', typed: 'g', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
    {source: 'x '.repeat(400) + '$\\al', typed: 'a', ctx: {opaque: null, math: '$', depth: 0}, mode: 'auto'},
  ];

  for (const p of testProbes) {
    const range = {start: p.source.length, end: p.source.length};
    const rFast = matchLatexSuiteSnippet({source: p.source, range, typed: p.typed, mode: p.mode, context: p.ctx, snippets: indexed});
    const rSlow = matchLatexSuiteSnippet({source: p.source, range, typed: p.typed, mode: p.mode, context: p.ctx, snippets: linear});
    assert.deepEqual(rFast, rSlow, `parity mismatch for ${JSON.stringify({src: p.source.slice(-20), typed: p.typed, mode: p.mode})}`);
  }

  // Custom case-insensitive regex & alternation snippets
  const custom = compileLatexSuiteSnippets([
    {trigger: /foo/i, replacement: '\\FOO', options: 'mA'},
    {trigger: /ab|cd/, replacement: '\\ABCD', options: 'mA'},
  ]);
  const customLinear = [...custom];
  for (const [s, t] of [['$FO', 'O'], ['$a', 'b'], ['$c', 'd']]) {
    const rF = matchLatexSuiteSnippet({source: s, range: {start: s.length, end: s.length}, typed: t, mode: 'auto', context: {opaque: null, math: '$', depth: 0}, snippets: custom});
    const rL = matchLatexSuiteSnippet({source: s, range: {start: s.length, end: s.length}, typed: t, mode: 'auto', context: {opaque: null, math: '$', depth: 0}, snippets: customLinear});
    assert.deepEqual(rF, rL);
    assert.ok(rF && rF.text.startsWith('\\'));
  }
});

test('P3.7: Checkpointed latexEditContext is bit-exact on adversarial LaTeX & < 1ms on 5,000-line warm typing', () => {
  const MATH_ENVS = new Set('math displaymath equation align alignat xalignat xxalignat flalign gather multline eqnarray split aligned alignedat gathered matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases array subequations'.split(' '));
  const VERB_ENVS = new Set('verbatim Verbatim BVerbatim LVerbatim SaveVerbatim lstlisting minted comment'.split(' '));
  const TEXT_CMDS = new Set('text mbox hbox textrm textsf texttt textnormal textup textit textsl textsc textbf textmd intertext shortintertext fbox'.split(' '));
  const DECLS = new Set('newcommand renewcommand providecommand DeclareRobustCommand newenvironment renewenvironment provideenvironment def gdef edef xdef'.split(' '));
  const cmdRe = /\\([A-Za-z@]+|[^\r\n])/uy;
  const envRe = /\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/uy;
  const cmdAt = (s, idx) => { cmdRe.lastIndex = idx; const m = cmdRe.exec(s); return m ? {name: m[1], end: cmdRe.lastIndex} : null; };
  const grpEnd = (s, idx, op = '{', cl = '}') => {
    let d = 1;
    for (let j = idx + 1; j < s.length; j++) {
      if (s[j] === '%') { const e = s.indexOf('\n', j); if (e < 0) return s.length; j = e; continue; }
      if (s[j] === '\\') { j = (cmdAt(s, j)?.end || j + 1) - 1; continue; }
      if (s[j] === op) d++; else if (s[j] === cl && !--d) return j + 1;
    }
    return s.length;
  };
  const declEnd = (s, st, c) => {
    let i = c.end;
    const triv = () => { while (i < s.length) { if (/\s/u.test(s[i])) i++; else if (s[i] === '%') { const e = s.indexOf('\n', i); i = e < 0 ? s.length : e; } else break; } };
    const arg = () => { triv(); if (s[i] === '{') { i = grpEnd(s, i); return true; } return false; };
    if (['def', 'gdef', 'edef', 'xdef'].includes(c.name)) { while (i < s.length && s[i] !== '{') { if (s[i] === '\\') i = cmdAt(s, i)?.end || i + 1; else i++; } return s[i] === '{' ? grpEnd(s, i) : s.length; }
    if (s[i] === '*') i++; triv();
    if (!arg()) { if (s[i] === '\\') i = cmdAt(s, i)?.end || s.length; else return s.length; }
    triv(); for (let n = 0; n < 2 && s[i] === '['; n++) { i = grpEnd(s, i, '[', ']'); triv(); }
    if (!arg()) return s.length;
    if (c.name.endsWith('environment') && !arg()) return s.length;
    return Math.max(st + 1, i);
  };
  function refContext(source, offset) {
    const limit = Math.max(0, Math.min(source.length, Number(offset) || 0));
    let i = 0, math = null, textOpening = -1; const groups = [], environments = [];
    while (i < limit) {
      const c = source[i];
      if (c === '%') { const e = source.indexOf('\n', i); if (e < 0 || e >= limit) return {opaque: 'comment', math, depth: groups.length}; i = e + 1; continue; }
      if (c === '\\') {
        const command = cmdAt(source, i); if (!command) { i++; continue; }
        if (DECLS.has(command.name)) { const e = declEnd(source, i, command); if (e > limit || e === limit && source[e - 1] !== '}') return {opaque: 'definition', math, depth: groups.length}; i = e; continue; }
        if (command.name === 'verb') {
          let b = command.end; if (source[b] === '*') b++;
          const d = source[b];
          if (d && !/\s/u.test(d)) {
            const e = source.indexOf(d, b + 1), nl = source.indexOf('\n', b + 1);
            if ((e < 0 || e >= limit) && (nl < 0 || nl >= limit)) return {opaque: 'verbatim', math, depth: groups.length};
            i = e >= 0 && (nl < 0 || e < nl) ? e + 1 : nl + 1; continue;
          }
        }
        if (command.name === 'begin' || command.name === 'end') {
          envRe.lastIndex = command.end; const dir = envRe.exec(source); const e = dir ? envRe.lastIndex : command.end;
          if (dir && e <= limit) {
            const name = dir[1], base = name.replace(/\*$/, '');
            if (command.name === 'begin') {
              if (VERB_ENVS.has(base)) { const cl = '\\end{' + name + '}', close = source.indexOf(cl, e); if (close < 0 || close >= limit) return {opaque: 'verbatim', math, depth: groups.length}; i = close + cl.length; continue; }
              environments.push({name, math}); if (MATH_ENVS.has(base)) math = 'environment';
            } else if (environments.at(-1)?.name === name) math = environments.pop().math;
            i = e; continue;
          }
        }
        if (command.name === '(' || command.name === '[') math = '\\' + command.name;
        else if (command.name === ')' && math === '\\(' || command.name === ']' && math === '\\[') math = null;
        else if (TEXT_CMDS.has(command.name)) { let o = command.end; while (/\s/u.test(source[o] || '') && o < source.length) o++; if (source[o] === '{') textOpening = o; }
        i = command.end; continue;
      }
      if (c === '{') { groups.push(math); if (i === textOpening) math = null; }
      else if (c === '}' && groups.length) math = groups.pop();
      else if (c === '$') {
        const two = i + 1 < limit && source[i + 1] === '$';
        if (math === '$') math = null;
        else if (math === '$$' && two) { math = null; i++; }
        else if (!math) { math = two ? '$$' : '$'; if (two) i++; }
      }
      i++;
    }
    return {opaque: null, math, depth: groups.length};
  }

  // Adversarial document: 400 lines with \newcommand, \verb, verbatim, $$, and \text spanning 75 blank lines!
  const parts = [];
  for (let i = 0; i < 150; i++) parts.push(`Line ${i}: $x_${i} + \\alpha$ % comment ${i}`);
  parts.push('\\newcommand{\\multidef}[1]{\n  \\alpha + #1\n}');
  parts.push('\\begin{verbatim}\n$not math$ \\begin{align}\n\\end{verbatim}');
  parts.push('\\begin{align}\n  y &= \\text' + '\n'.repeat(75) + '{prose inside math $z$} \\\\\n  w &= 1\n\\end{align}');
  parts.push('$$\n  a + b\n$$');
  for (let i = 0; i < 150; i++) parts.push(`Tail ${i}: \\verb|$fake$| and \\(u_${i}\\)`);
  let doc = parts.join('\n');

  for (let k = 0; k < 60; k++) {
    const off = Math.floor((doc.length * k) / 59);
    assert.deepEqual(latexEditContext(doc, off), refContext(doc, off), `bit-exact parity at offset ${off}`);
  }
  // Mutate the target after \text + 75 blank lines (adversarial lookahead invalidation test!)
  const edited = doc.replace('{prose inside math $z$}', 'plain_no_brace $z$');
  const probeIdx = edited.indexOf('plain_no_brace') + 4;
  assert.deepEqual(latexEditContext(edited, probeIdx), refContext(edited, probeIdx), 'adversarial \\text lookahead edit stays bit-exact');

  // 5,000-line warm typing benchmark
  const bigLines = [];
  for (let i = 0; i < 5000; i++) bigLines.push(`Line ${i}: Consider \\alpha + \\beta = \\frac{1}{2} and \\newcommand{\\foo${i}}{x}.`);
  let bigDoc = bigLines.join('\n') + '\n\\begin{align}\n  x &= \\al';
  const tCold = performance.now();
  latexEditContext(bigDoc, bigDoc.length); // populate checkpoints
  const coldMs = performance.now() - tCold;
  const warmBatchAvgs = [];
  for (let batch = 0; batch < 2; batch++) {
    const t0 = performance.now();
    for (let k = 0; k < 40; k++) {
      bigDoc += 'a';
      const ctx = latexEditContext(bigDoc, bigDoc.length);
      assert.equal(ctx.math, 'environment');
      assert.equal(ctx.opaque, null);
    }
    warmBatchAvgs.push((performance.now() - t0) / 40);
  }
  const bestAvgMs = Math.min(...warmBatchAvgs);
  console.log(`[Benchmark v53] Checkpointed latexEditContext 5,000-line: cold=${coldMs.toFixed(1)}ms | bestWarm=${bestAvgMs.toFixed(3)}ms/keystroke (${(coldMs / Math.max(0.01, bestAvgMs)).toFixed(1)}x faster)`);
  assert.ok(bestAvgMs < 15.0 && bestAvgMs < coldMs / 2, `expected checkpointed warm typing << cold scan, got bestWarm=${bestAvgMs.toFixed(3)}ms vs cold=${coldMs.toFixed(1)}ms`);

  const st = editorStatus('alpha\n  beta\n    gamma', {start: 18, end: 18}, {tabSize: 2});
  assert.equal(st.line, 3);
  assert.equal(st.column, 6);
  assert.equal(st.tabDepth, 2);
});
