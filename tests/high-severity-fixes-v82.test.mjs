import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {createTexyonLivePreview} from '../app/src/main/assets/texyon-live-preview.mjs';
import {
  isValidTreeItemKey,
  normalizeRenderFileTreeState,
  assignFileToRenderFolder,
  createRenderProject,
  createRenderFileTree,
} from '../app/src/main/assets/render-file-tree.mjs';
import {
  createDrawingContextProvider,
  drawingContextRevision,
} from '../app/src/main/assets/drawing-workspace.mjs';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';
import {
  snapDrawingPoint,
  snapDrawingTranslation,
} from '../app/src/main/assets/drawing-snapping.mjs';
import {
  normalizeDrawingProject,
  renderDrawing,
  selectOrSliceDrawingItems,
  drawingStrokeStyle,
} from '../app/src/main/assets/drawing-model.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

function createMinimalDom() {
  class MockStyle {
    constructor() {
      this._props = new Map();
    }
    setProperty(k, v) { this._props.set(k, String(v)); }
    getPropertyValue(k) { return this._props.get(k) || ''; }
    removeProperty(k) { this._props.delete(k); }
  }
  class MockNode {
    constructor(doc, tag = 'div') {
      this.ownerDocument = doc;
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.dataset = {};
      this.style = new MockStyle();
      this.attrs = new Map();
      this.listeners = new Map();
      this.hidden = false;
      this.draggable = false;
      this.scrollTop = 0;
      this.scrollLeft = 0;
      this.clientHeight = 600;
      this.clientWidth = 800;
      this.width = 0;
      this.height = 0;
      this.textContent = '';
      this.value = '';
      this._classes = new Set();
      this.classList = {
        add: (...cls) => cls.forEach(c => this._classes.add(c)),
        remove: (...cls) => cls.forEach(c => this._classes.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !this._classes.has(c) : Boolean(force);
          if (on) this._classes.add(c);
          else this._classes.delete(c);
          return on;
        },
        contains: c => this._classes.has(c),
      };
    }
    set className(v) {
      this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
    get className() {
      return [...this._classes].join(' ');
    }
    setAttribute(k, v) {
      const s = String(v);
      this.attrs.set(k, s);
      if (k === 'class') this.className = s;
      if (k.startsWith('data-')) {
        const key = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[key] = s;
      }
    }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    removeAttribute(k) { this.attrs.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.tagName === '#FRAGMENT') {
          this.append(...n.children);
          n.children = [];
          continue;
        }
        if (typeof n === 'string') {
          this.textContent += n;
          continue;
        }
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.children.push(n);
      }
    }
    prepend(...nodes) {
      for (const n of nodes.reverse()) {
        if (!n || typeof n === 'string') continue;
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.children.unshift(n);
      }
    }
    insertBefore(node, ref) {
      if (node.parentNode) node.remove();
      const idx = this.children.indexOf(ref);
      node.parentNode = this;
      if (idx < 0) this.children.push(node);
      else this.children.splice(idx, 0, node);
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    contains(other) {
      if (other === this) return true;
      for (const c of this.children) if (c.contains?.(other)) return true;
      return false;
    }
    addEventListener(type, fn, opts) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
      opts?.signal?.addEventListener?.('abort', () => this.removeEventListener(type, fn));
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    async dispatchEvent(ev) {
      const event = {
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        target: this,
        currentTarget: this,
        ...ev,
      };
      const list = [...(this.listeners.get(event.type) || [])];
      for (const fn of list) await fn(event);
      return event;
    }
    getBoundingClientRect() {
      return {top: 0, left: 0, bottom: 600, right: 800, width: 800, height: 600};
    }
    scrollIntoView() {}
    getContext() {
      return {
        clearRect() {},
        drawImage() {},
      };
    }
    matches(sel) {
      if (sel.startsWith('.')) return this._classes.has(sel.slice(1));
      const m = sel.match(/^\[data-([a-z0-9-]+)="([^"]+)"\]$/);
      if (m) {
        const key = m[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return this.dataset[key] === m[2];
      }
      const m2 = sel.match(/^\[data-([a-z0-9-]+)\]$/);
      if (m2) {
        const key = m2[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return this.dataset[key] !== undefined;
      }
      return this.tagName === sel.toUpperCase();
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const ch of node.children) {
          if (ch.matches?.(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    set innerHTML(html) {
      this.replaceChildren();
      const s = String(html || '');
      for (const m of s.matchAll(/data-(id|tree-panel)="([^"]+)"/g)) {
        const attr = 'data-' + m[1];
        const val = m[2];
        const el = this.ownerDocument.createElement(val.includes('input') ? 'input' : 'div');
        el.setAttribute(attr, val);
        this.append(el);
      }
    }
  }
  const doc = {
    defaultView: {
      devicePixelRatio: 1,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      cancelAnimationFrame: id => clearTimeout(id),
    },
    createElement: tag => new MockNode(doc, tag),
    createTextNode: txt => {
      const n = new MockNode(doc, '#TEXT');
      n.textContent = String(txt ?? '');
      return n;
    },
    createDocumentFragment: () => new MockNode(doc, '#FRAGMENT'),
    querySelector: sel => doc.body.querySelector(sel),
    querySelectorAll: sel => doc.body.querySelectorAll(sel),
  };
  doc.head = new MockNode(doc, 'head');
  doc.body = new MockNode(doc, 'body');
  return {doc};
}

test('82.1 (H-08): TeXyoN preserveHydration preserves highlights, calls TextLayer.update() on layout/zoom/mode changes, and re-syncs comment-only reused bytes', async () => {
  const {doc} = createMinimalDom();
  const scrollRoot = doc.createElement('div');
  const container = doc.createElement('div');
  scrollRoot.append(container);

  let destroyedPdfCount = 0;
  let openPdfCount = 0;
  const layerUpdates = [];
  const docEvents = [];
  const hydratedDocEvents = [];
  const pageHydratedEvents = [];
  const viewportChangeEvents = [];

  const typesetter = {
    pdfjs: {
      TextLayer: class MockTextLayer {
        constructor({viewport}) {
          this.viewport = viewport;
          this.textDivs = [doc.createElement('span')];
        }
        async render() {}
        update(arg) { layerUpdates.push(arg); }
        cancel() {}
      },
    },
    async openPDF() {
      openPdfCount++;
      return {
        numPages: 1,
        async getPage() {
          return {
            getViewport({scale}) { return {width: 400 * scale, height: 600 * scale, scale, rotation: 0}; },
            async getTextContent() { return {items: [{str: 'Theorem 1'}], styles: {}}; },
            async getOperatorList() { return {fnArray: [], argsArray: []}; },
            commonObjs: {get() { return null; }},
            cleanup() {},
          };
        },
        async destroy() { destroyedPdfCount++; },
      };
    },
    async rasterTeXyoNPages() { return {rasters: []}; },
  };

  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onDocument: (ctx, opts) => docEvents.push({ctx, opts}),
    onHydratedDocument: ctx => hydratedDocEvents.push(ctx),
    onPageHydrated: view => pageHydratedEvents.push(view),
    onPageViewportChange: (num, vp, view, hydrated) => viewportChangeEvents.push({num, scale: vp.scale, hydrated}),
  });

  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
  const ctx1 = {data: pdfBytes, source: 'Theorem 1', noteId: 'n1'};
  preview.applyPreview(
    {slotKey: 'slot-1', compileToken: 1, pageCount: 1, pageSizes: [[400, 600]], changed: [0], removed: [], rasters: []},
    600,
    ctx1,
    {viewMode: 'continuous-width', viewportHeight: 500, zoom: 1},
  );
  assert.equal(docEvents.at(-1).opts.preserveHydration, false, 'initial mount must not claim preserveHydration');

  const ok1 = await preview.hydratePDFBytes(pdfBytes, ctx1);
  assert.equal(ok1, true);
  assert.equal(openPdfCount, 1);
  assert.equal(destroyedPdfCount, 0);
  assert.equal(hydratedDocEvents.length, 1);
  assert.equal(pageHydratedEvents.length, 1);

  // Comment-only edit (same visual output, changed: [], rasters: []) + simultaneous zoom/mode change!
  const ctx2 = {data: pdfBytes, source: 'Theorem 1\n% comment', noteId: 'n1'};
  preview.applyPreview(
    {slotKey: 'slot-1', compileToken: 2, pageCount: 1, pageSizes: [[400, 600]], changed: [], removed: [], rasters: []},
    760,
    ctx2,
    {viewMode: 'single-page', viewportHeight: 520, zoom: 1.5},
  );
  assert.equal(docEvents.at(-1).opts.preservePages, true);
  assert.equal(docEvents.at(-1).opts.preserveHydration, true, 'no-visual-change frame must report preserveHydration: true so highlights stay mounted');
  assert.equal(destroyedPdfCount, 0, 'layout/mode/zoom change on no-visual-change frame must not destroy hydratedPdf');
  assert.equal(layerUpdates.length, 1, 'TextLayer.update({ viewport }) must be called when preserved page changes scale');
  assert.ok(viewportChangeEvents.some(ev => ev.hydrated === true && Math.abs(ev.scale - layerUpdates[0].viewport.scale) < 1e-6), 'onPageViewportChange must sync updated viewport to hydrated page');

  // Reused pdfBytes with updated comment source must re-sync highlighter document & re-register hydrated pages without destroying pdf!
  const ok2 = await preview.hydratePDFBytes(pdfBytes, ctx2);
  assert.equal(ok2, true);
  assert.equal(openPdfCount, 1, 'reused pdfBytes must not reopen PDF.js document');
  assert.equal(destroyedPdfCount, 0);
  assert.equal(hydratedDocEvents.length, 2, 'comment-only source change must refresh onHydratedDocument');
  assert.equal(hydratedDocEvents[1].source, ctx2.source);
  assert.equal(pageHydratedEvents.length, 2, 'already-hydrated pages must be re-registered after onHydratedDocument');

  // Calling hydratePDFBytes again with identical ctx2 must be a pure no-op
  await preview.hydratePDFBytes(pdfBytes, ctx2);
  assert.equal(hydratedDocEvents.length, 2);
  assert.equal(pageHydratedEvents.length, 2);

  preview.destroy();

  // Static contract: app.mjs gates highlighter.clearPages() on !preserveHydration
  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /onDocument:\(context,\{preservePages,preserveHydration\}=\{\}\)=>\{\s*if\(!preserveHydration\)highlighter\?\.clearPages\(\);/);
});

test('82.2 (H-09): Render file tree rejects plain-text drops, isolates cross-project drags, validates keys, and rolls back failed saves', async () => {
  // Key validator & state normalizer contract
  assert.equal(isValidTreeItemKey('note:a-sub'), true);
  assert.equal(isValidTreeItemKey('project:custom.sty'), true);
  assert.equal(isValidTreeItemKey('attachment:attachments/fig1.png'), true);
  assert.equal(isValidTreeItemKey('attachment:attachments/embed-doc1.pdf'), true);
  for (const bad of ['', 'Hello world', '\\section{Intro}', '__proto__', 'constructor', 'note:__proto__', 'note:bad\nline', 'project:../evil.sty', 'project:bad.exe', 'attachment:../secret.png', 'attachment:foo/bar.png']) {
    assert.equal(isValidTreeItemKey(bad), false, `must reject invalid key ${JSON.stringify(bad)}`);
  }

  const norm = normalizeRenderFileTreeState({
    fileFolders: {
      'note:valid-1': 'chapters',
      'Hello dragged text': 'chapters',
      '__proto__': 'chapters',
      'attachment:../evil.png': 'figures',
    },
  });
  assert.deepEqual(norm.fileFolders, {'note:valid-1': 'chapters'});

  // Multi-project store with Project A and Project B
  const store = {
    info: {token: 'vault-token-1'},
    error: 'Disk full',
    current: {
      notes: [
        {id: 'a-main', title: 'main.tex', kind: 'render', source: '\\documentclass{article}', renderProjectId: 'proj-a'},
        {id: 'a-sub', title: 'sec1.tex', kind: 'render', source: 'Sec 1', renderProjectId: 'proj-a'},
        {id: 'b-main', title: 'main.tex', kind: 'render', source: '\\documentclass{article}', renderProjectId: 'proj-b'},
        {id: 'b-sub', title: 'sec2.tex', kind: 'render', source: 'Sec 2', renderProjectId: 'proj-b'},
        {id: 'plain-note', title: 'Ordinary Note', kind: 'note', source: 'Hello'},
      ],
      settings: {renderFileTree: {}, renderProjects: {}},
    },
  };
  createRenderProject(store, {id: 'proj-a', name: 'Project A', mainNoteId: 'a-main'});
  createRenderProject(store, {id: 'proj-b', name: 'Project B', mainNoteId: 'b-main'});
  store.current.settings.renderProjects['proj-a'].fileTree.folders = ['chapters'];
  store.current.settings.renderProjects['proj-b'].fileTree.folders = ['chapters'];

  // Direct API rejects cross-project & non-render notes & invalid keys
  assert.equal(assignFileToRenderFolder(store, 'Hello world', 'chapters', {projectId: 'proj-a'}), false);
  assert.equal(assignFileToRenderFolder(store, 'note:plain-note', 'chapters', {projectId: 'proj-a'}), false);
  assert.equal(assignFileToRenderFolder(store, 'note:a-sub', 'chapters', {projectId: 'proj-b'}), false);
  assert.equal(store.current.notes.find(n => n.id === 'a-sub').renderFolder, undefined);
  assert.equal(store.current.settings.renderProjects['proj-b'].fileTree.fileFolders['note:a-sub'], undefined);

  // Live mock-DOM split-pane drag-and-drop test
  const {doc} = createMinimalDom();
  let allowSave = true;
  let compileCalls = 0;
  const toasts = [];
  const mountPane = activeNoteId => {
    const root = doc.createElement('div');
    root.dataset.editorMode = 'source';
    const editorScroll = doc.createElement('div');
    editorScroll.setAttribute('data-id', 'editor-scroll');
    root.append(editorScroll);
    doc.body.append(root);
    const ctrl = createRenderFileTree({
      root,
      store,
      getActiveNoteId: () => activeNoteId,
      getMode: () => 'source',
      onPersist: () => allowSave,
      onCompile: () => { compileCalls++; },
      onToast: msg => toasts.push(msg),
    });
    return {root, ctrl};
  };

  const paneA = mountPane('a-main');
  const paneB = mountPane('b-main');
  await paneA.ctrl.refresh();
  await paneB.ctrl.refresh();

  // 1. dragstart on Pane A's a-sub sets custom MIME + scope and NEVER text/plain
  const rowASub = paneA.root.querySelector('[data-item-key="note:a-sub"]');
  assert.ok(rowASub, 'a-sub row must render in Pane A');
  const dragBag = new Map();
  const makeDT = (bag, extraTypes = []) => ({
    effectAllowed: '',
    dropEffect: '',
    get types() { return [...new Set([...bag.keys(), ...extraTypes])]; },
    setData(k, v) { bag.set(k, String(v)); },
    getData(k) { return bag.get(k) || ''; },
  });
  const dtA = makeDT(dragBag);
  await rowASub.dispatchEvent({type: 'dragstart', dataTransfer: dtA});
  assert.equal(dragBag.get('application/x-axiom-tree-item'), 'note:a-sub');
  assert.equal(dragBag.has('text/plain'), false, 'dragstart must NOT set text/plain payload');
  assert.deepEqual(JSON.parse(dragBag.get('application/x-axiom-tree-scope')), {token: 'vault-token-1', projectId: 'proj-a'});

  // 2. Dropping Pane A's item onto Pane B's folder is blocked (both dragover and drop!)
  const folderB = paneB.root.querySelector('.oft-folder-row');
  assert.ok(folderB, 'chapters folder must render in Pane B');
  const overB = await folderB.dispatchEvent({type: 'dragover', dataTransfer: dtA});
  assert.equal(overB.defaultPrevented, undefined, 'cross-project dragover must not advertise valid drop');
  assert.equal(folderB.classList.contains('is-drag-over'), false);
  await folderB.dispatchEvent({type: 'drop', dataTransfer: dtA});
  assert.equal(store.current.notes.find(n => n.id === 'a-sub').renderFolder, undefined);
  assert.equal(store.current.settings.renderProjects['proj-b'].fileTree.fileFolders['note:a-sub'], undefined);
  assert.equal(compileCalls, 0);

  // 3. Dropping arbitrary text/plain (even disguised as 'note:a-sub') onto Pane A's folder is ignored
  const folderA = paneA.root.querySelector('.oft-folder-row');
  const plainDT = makeDT(new Map([['text/plain', 'note:a-sub']]));
  const overPlain = await folderA.dispatchEvent({type: 'dragover', dataTransfer: plainDT});
  assert.equal(overPlain.defaultPrevented, undefined, 'plain-text dragover must not highlight folder');
  await folderA.dispatchEvent({type: 'drop', dataTransfer: plainDT});
  assert.equal(store.current.notes.find(n => n.id === 'a-sub').renderFolder, undefined);
  assert.equal(store.current.settings.renderProjects['proj-a'].fileTree.fileFolders['note:a-sub'], undefined);
  assert.equal(compileCalls, 0);

  // 4. Valid same-project drop rolls back cleanly when saveTreeState() returns false
  allowSave = false;
  await rowASub.dispatchEvent({type: 'dragstart', dataTransfer: dtA});
  await folderA.dispatchEvent({type: 'drop', dataTransfer: dtA});
  assert.equal(store.current.notes.find(n => n.id === 'a-sub').renderFolder, undefined, 'failed save must roll back note.renderFolder');
  assert.equal(store.current.settings.renderProjects['proj-a'].fileTree.fileFolders['note:a-sub'], undefined, 'failed save must roll back fileFolders');
  assert.equal(compileCalls, 0, 'failed save must not trigger compile');
  assert.ok(toasts.length >= 1, 'failed save must notify user via toast');

  // 5. Valid same-project drop succeeds when saveTreeState() returns true
  allowSave = true;
  const freshFolderA = paneA.root.querySelector('.oft-folder-row');
  await paneA.root.querySelector('[data-item-key="note:a-sub"]').dispatchEvent({type: 'dragstart', dataTransfer: dtA});
  await freshFolderA.dispatchEvent({type: 'drop', dataTransfer: dtA});
  assert.equal(store.current.notes.find(n => n.id === 'a-sub').renderFolder, 'chapters');
  assert.equal(store.current.settings.renderProjects['proj-a'].fileTree.fileFolders['note:a-sub'], 'chapters');
  assert.equal(compileCalls, 1);

  paneA.ctrl.destroy();
  paneB.ctrl.destroy();
});

test('82.3 (H-10): createDrawingContextProvider succeeds on first load & external project-file edits, detects concurrent edits, and VaultStore.replace resets projectFilesRevision', async () => {
  let diskRev = 'disk-rev-1';
  let onNativeRead = null;
  const store = {
    info: {token: 'vault-A'},
    projectFilesRevision: '',
    current: {
      notes: [{id: 'n1', title: 'Calc', kind: 'note', source: 'Hello $x$', preamble: ''}],
      settings: {preamble: ''},
    },
    native: {
      async projectFileResources() {
        if (onNativeRead) await onNativeRead();
        return {
          ok: true,
          revision: diskRev,
          texResources: [{path: 'texmf/axiom-vault/mystyle.sty', bytes: new TextEncoder().encode('\\newcommand{\\mycmd}{42}')}],
        };
      },
    },
    async filesFor() { return {}; },
  };

  const getContext = createDrawingContextProvider({store});

  // First call on fresh vault (projectFilesRevision === '') must SUCCEED
  const first = await getContext({noteId: 'n1'}, {sources: ['\\mycmd']});
  assert.equal(store.projectFilesRevision, 'disk-rev-1');
  assert.ok(first.texResources.some(r => r.path === 'texmf/axiom-vault/mystyle.sty'));
  assert.equal(first.signature, drawingContextRevision(store, {noteId: 'n1'}));

  // External disk edit changes revision -> next call must SUCCEED with new revision
  diskRev = 'disk-rev-2';
  const second = await getContext({noteId: 'n1'}, {sources: ['\\mycmd']});
  assert.equal(store.projectFilesRevision, 'disk-rev-2');
  assert.equal(second.signature, drawingContextRevision(store, {noteId: 'n1'}));

  // Concurrent note source edit while loading project files must STILL throw!
  onNativeRead = () => { store.current.notes[0].source = 'Edited mid-load'; };
  await assert.rejects(
    () => getContext({noteId: 'n1'}, {sources: ['x']}),
    /LaTeX context changed/,
  );
  onNativeRead = null;

  // Concurrent projectFilesRevision mutation after loadVaultProjectResources (during loadEmbeddedFiles) must STILL throw!
  store.filesFor = async () => {
    store.projectFilesRevision = 'disk-rev-3-concurrent';
    return {};
  };
  await assert.rejects(
    () => getContext({noteId: 'n1'}, {sources: ['\\includegraphics{attachments/fig.png}']}),
    /LaTeX context changed/,
  );

  // VaultStore.replace() must clear stale projectFilesRevision across vault switches
  const realNative = {
    vaultInfo: () => ({id: 'v1', token: 'tok-1', name: 'V1', path: 'C:\\fake\\v1', legacy: false}),
    readVault: () => JSON.stringify({schemaVersion: 1, notes: [{id: 'a', title: 'A', source: ''}], settings: {}}),
  };
  const vs = new VaultStore(realNative);
  assert.equal(vs.projectFilesRevision, '');
  vs.projectFilesRevision = 'stale-vault-1-rev';
  vs.replace({
    ok: true,
    vault: {id: 'v2', token: 'tok-2', name: 'V2', path: 'C:\\fake\\v2', legacy: false},
    raw: JSON.stringify({schemaVersion: 1, notes: [{id: 'b', title: 'B', source: ''}], settings: {}}),
  });
  assert.equal(vs.projectFilesRevision, '', 'VaultStore.replace() must reset projectFilesRevision');
});

test('82.4 (H-11): drawing-snapping handles null index safely and drawing-panel rebuilds snapIndex mid-drag with selection excluded + pointerup try/finally', () => {
  // Null-index safety in drawing-snapping.mjs
  const pt = snapDrawingPoint({x: 19, y: 41}, null, {enabled: true, gridEnabled: true, grid: 20, scale: 1});
  assert.deepEqual(pt.point, {x: 20, y: 40});

  const tr = snapDrawingTranslation({x: 10, y: 10, width: 20, height: 20}, {x: 9, y: 11}, null, {enabled: true, gridEnabled: true, grid: 20, scale: 1});
  assert.deepEqual(tr.delta, {x: 10, y: 10});

  // Static contract on drawing-panel.mjs ensuring all 3 H-11 defenses are wired
  const panelSrc = readAsset('drawing-panel.mjs');
  assert.match(panelSrc, /function ensureSnapIndex\(exclude = selection, \{ resetHeld = true \} = \{\}\)/);
  assert.match(panelSrc, /if \(!snapIndex\) ensureSnapIndex\(gesture\?\.kind === 'transform' \? selection : new Set\(\), \{ resetHeld: false \}\);/);
  assert.match(panelSrc, /if \(!g\.handle\) \{\s*if \(!snapIndex\) ensureSnapIndex\(selection, \{ resetHeld: false \}\);\s*const snapped = snapDrawingTranslation/);
  assert.match(panelSrc, /try \{ pointerMove\(event\); \} finally \{ finishGesture\(\); \}/);
});

test('82.5 (H-12): primitiveLayerBounds covers pulley mount, click-placed point-dot, battery +, technical miter spikes, marker & calligraphy without clipping or ghost ink', () => {
  function runMultiLayerTrace(layer1Item) {
    const project = normalizeDrawingProject({
      width: 600,
      height: 500,
      layers: [
        {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
        {id: 'layer-2', name: 'Layer 2', visible: true, locked: false},
      ],
      items: [
        {...layer1Item, layerId: 'layer-1'},
        {id: 'l2-line', type: 'line', layerId: 'layer-2', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 40, y2: 10},
      ],
    });

    const scratchLog = {inkLayers: [], clearRects: []};
    let currentLayerInk = null;
    const expandInk = (x, y, pad = 0) => {
      if (!currentLayerInk) return;
      currentLayerInk.left = Math.min(currentLayerInk.left, x - pad);
      currentLayerInk.top = Math.min(currentLayerInk.top, y - pad);
      currentLayerInk.right = Math.max(currentLayerInk.right, x + pad);
      currentLayerInk.bottom = Math.max(currentLayerInk.bottom, y + pad);
    };

    const makeMockCanvas = (w, h, isScratch) => {
      const stateStack = [];
      let state = {lineWidth: 1, lineJoin: 'round', tx: 0, ty: 0};
      const canvas = {width: w, height: h};
      const drawImages = [];
      const ctx = {
        canvas,
        drawImages,
        globalCompositeOperation: 'source-over',
        globalAlpha: 1,
        strokeStyle: '#000',
        fillStyle: '#000',
        get lineWidth() { return state.lineWidth; },
        set lineWidth(v) { state.lineWidth = Number(v) || 1; },
        get lineJoin() { return state.lineJoin; },
        set lineJoin(v) { state.lineJoin = v; },
        lineCap: 'round',
        save() { stateStack.push({...state}); },
        restore() { if (stateStack.length) state = stateStack.pop(); },
        setTransform() { state.tx = 0; state.ty = 0; },
        translate(dx, dy) { state.tx += dx; state.ty += dy; },
        scale() {},
        rotate() {},
        setLineDash() {},
        beginPath() {},
        closePath() {},
        moveTo(x, y) {
          if (!isScratch) return;
          const pad = state.lineJoin === 'miter' ? state.lineWidth * 5 : state.lineWidth / 2;
          expandInk(x + state.tx, y + state.ty, pad);
        },
        lineTo(x, y) {
          if (!isScratch) return;
          const pad = state.lineJoin === 'miter' ? state.lineWidth * 5 : state.lineWidth / 2;
          expandInk(x + state.tx, y + state.ty, pad);
        },
        bezierCurveTo(x1, y1, x2, y2, x, y) {
          if (!isScratch) return;
          const pad = state.lineWidth / 2;
          expandInk(x + state.tx, y + state.ty, pad);
        },
        arc(cx, cy, r) {
          if (!isScratch) return;
          expandInk(cx + state.tx - r, cy + state.ty - r, state.lineWidth / 2);
          expandInk(cx + state.tx + r, cy + state.ty + r, state.lineWidth / 2);
        },
        rect(x, y, rw, rh) {
          if (!isScratch) return;
          expandInk(x + state.tx, y + state.ty, state.lineWidth / 2);
          expandInk(x + state.tx + rw, y + state.ty + rh, state.lineWidth / 2);
        },
        ellipse(cx, cy, rx, ry) {
          if (!isScratch) return;
          expandInk(cx + state.tx - rx, cy + state.ty - ry, state.lineWidth / 2);
          expandInk(cx + state.tx + rx, cy + state.ty + ry, state.lineWidth / 2);
        },
        stroke() {},
        fill() {},
        fillRect() {},
        strokeRect() {},
        clearRect(x, y, cw, ch) {
          if (isScratch) {
            scratchLog.clearRects.push({x, y, width: cw, height: ch});
            currentLayerInk = {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};
            scratchLog.inkLayers.push(currentLayerInk);
          }
        },
        drawImage(_src, sx, sy, sw, sh) {
          drawImages.push({x: sx, y: sy, width: sw, height: sh});
        },
      };
      canvas.getContext = () => ctx;
      return {canvas, ctx};
    };

    const main = makeMockCanvas(600, 500, false);
    renderDrawing(main.ctx, project, {
      background: false,
      createCanvas: (w, h) => makeMockCanvas(w, h, true).canvas,
    });

    assert.equal(main.ctx.drawImages.length, 2, 'must composite both layers');
    const layer1Crop = main.ctx.drawImages[0];
    const layer1Ink = scratchLog.inkLayers[0];
    const layer2Clear = scratchLog.clearRects[1];

    // Zero clipping: drawImage crop must completely enclose painted ink
    assert.ok(layer1Crop.x <= layer1Ink.left, `left clipped: crop.x=${layer1Crop.x} > ink.left=${layer1Ink.left}`);
    assert.ok(layer1Crop.y <= layer1Ink.top, `top clipped: crop.y=${layer1Crop.y} > ink.top=${layer1Ink.top}`);
    assert.ok(layer1Crop.x + layer1Crop.width >= layer1Ink.right, `right clipped: crop.right=${layer1Crop.x + layer1Crop.width} < ink.right=${layer1Ink.right}`);
    assert.ok(layer1Crop.y + layer1Crop.height >= layer1Ink.bottom, `bottom clipped: crop.bottom=${layer1Crop.y + layer1Crop.height} < ink.bottom=${layer1Ink.bottom}`);

    // Zero cross-layer ghost ink: clearRect before Layer 2 must completely erase Layer 1's painted ink
    assert.ok(layer2Clear.x <= layer1Ink.left && layer2Clear.y <= layer1Ink.top
      && layer2Clear.x + layer2Clear.width >= layer1Ink.right
      && layer2Clear.y + layer2Clear.height >= layer1Ink.bottom,
      'Layer 2 clearRect must cover 100% of Layer 1 painted ink (no ghost ink)');
  }

  // 1. Pulley with tall ceiling mount (cy - r * 1.28 = 260 - 76.8 = 183.2)
  runMultiLayerTrace({id: 'pulley-1', type: 'pulley', color: '#111827', thickness: 3, x1: 200, y1: 200, x2: 320, y2: 320});
  // 2. Click-placed point-dot (x1 === x2, y1 === y2, thickness = 10 -> r = 18)
  runMultiLayerTrace({id: 'dot-1', type: 'point-dot', color: '#111827', thickness: 10, x1: 200, y1: 200, x2: 200, y2: 200});
  // 3. Battery with '+' sign in extraPaths
  runMultiLayerTrace({id: 'bat-1', type: 'battery', color: '#111827', thickness: 3, x1: 120, y1: 240, x2: 280, y2: 240});
  // 4. Technical brush sharp acute corner (lineJoin = 'miter', miterLimit = 10)
  const techPoly = {id: 'tech-1', type: 'polyline', brushType: 'technical', color: '#111827', thickness: 10, points: [{x: 150, y: 200}, {x: 260, y: 210}, {x: 150, y: 220}]};
  assert.equal(drawingStrokeStyle(techPoly).lineJoin, 'miter');
  runMultiLayerTrace(techPoly);
  // 5. Marker (1.6x width) & calligraphy offset strokes
  runMultiLayerTrace({id: 'mark-1', type: 'pen', brushType: 'marker', color: '#2563eb', thickness: 14, points: [{x: 120, y: 120}, {x: 220, y: 140}]});
  runMultiLayerTrace({id: 'cal-1', type: 'pen', brushType: 'calligraphy', color: '#111827', thickness: 12, points: [{x: 120, y: 120}, {x: 220, y: 140}]});
});

test('82.6 (H-13): selectOrSliceDrawingItems preserves eraser and fill barriers and clips lasso cutouts to each sliced item bounds', () => {
  // Case A: [r1_selected, e1_eraser, r2_cut] -> r1 MUST stay BEFORE e1 so e1 is never un-erased!
  const projA = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [
      {id: 'r1', type: 'rectangle', color: '#111827', fill: '#ef4444', thickness: 2, x1: 20, y1: 20, x2: 80, y2: 80},
      {id: 'e1', type: 'eraser', color: '#000000', thickness: 16, points: [{x: 30, y: 50}, {x: 70, y: 50}]},
      {id: 'r2', type: 'rectangle', color: '#111827', fill: '#3b82f6', thickness: 2, x1: 120, y1: 20, x2: 260, y2: 120},
    ],
  });
  const resA = selectOrSliceDrawingItems(projA, {mode: 'rect', rect: {x: 10, y: 10, width: 170, height: 120}, sliceStrokes: true});
  assert.equal(resA.sliced, true);
  const idxA = id => resA.items.findIndex(it => it.id === id);
  const cutoutA = resA.items.findIndex(it => it.type === 'eraser' && it.closed);
  const copyA = resA.items.findIndex(it => it.type === 'rectangle' && Array.isArray(it.clip));
  assert.ok(idxA('r1') < idxA('e1'), 'r1 must stay BEFORE eraser e1 (no un-erasing)');
  assert.ok(idxA('e1') < idxA('r2'), 'e1 must stay BEFORE r2');
  assert.ok(idxA('r2') < cutoutA && cutoutA < copyA, 'r2 cutout must sit between r2 and r2 copy');
  assert.ok(resA.selectedIds.includes('r1') && resA.selectedIds.includes(resA.items[copyA].id));

  // Case B: [r1_selected, f1_fill, r2_cut] in LASSO mode -> r1 stays BEFORE f1 (wall preserved) AND cutout is clipped to r2 (never punches holes in f1!)
  const projB = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [
      {id: 'r1', type: 'rectangle', color: '#111827', fill: 'none', thickness: 2, x1: 20, y1: 20, x2: 80, y2: 80},
      {id: 'f1', type: 'fill', color: '#22c55e', thickness: 1, x: 50, y: 50},
      {id: 'r2', type: 'rectangle', color: '#111827', fill: '#3b82f6', thickness: 2, x1: 160, y1: 20, x2: 280, y2: 120},
    ],
  });
  const lasso = [{x: 10, y: 10}, {x: 210, y: 10}, {x: 210, y: 130}, {x: 10, y: 130}];
  const resB = selectOrSliceDrawingItems(projB, {mode: 'lasso', polygon: lasso, sliceStrokes: true});
  assert.equal(resB.sliced, true);
  const idxB = id => resB.items.findIndex(it => it.id === id);
  const cutoutB = resB.items.find(it => it.type === 'eraser' && it.closed);
  assert.ok(cutoutB, 'must emit cutout for r2');
  assert.ok(idxB('r1') < idxB('f1'), 'r1 boundary wall must stay BEFORE flood fill f1');
  assert.ok(idxB('f1') < idxB('r2'), 'f1 must stay BEFORE r2');
  assert.ok(cutoutB.points.every(p => p.x >= 150), `lasso cutout must be clipped to r2 padded bounds (min x >= 150), got min x=${Math.min(...cutoutB.points.map(p => p.x))}`);

  // Case C: [r1_cut, e1_eraser, r2_cut] -> two isolated cut runs on opposite sides of e1
  const projC = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [
      {id: 'r1', type: 'rectangle', color: '#111827', fill: '#ef4444', thickness: 2, x1: 20, y1: 20, x2: 120, y2: 100},
      {id: 'e1', type: 'eraser', color: '#000000', thickness: 10, points: [{x: 60, y: 40}, {x: 90, y: 40}]},
      {id: 'r2', type: 'rectangle', color: '#111827', fill: '#3b82f6', thickness: 2, x1: 160, y1: 20, x2: 260, y2: 100},
    ],
  });
  const resC = selectOrSliceDrawingItems(projC, {mode: 'rect', rect: {x: 70, y: 10, width: 140, height: 100}, sliceStrokes: true});
  assert.equal(resC.sliced, true);
  const e1IdxC = resC.items.findIndex(it => it.id === 'e1');
  const r1CopyIdxC = resC.items.findIndex(it => it.type === 'rectangle' && Array.isArray(it.clip) && it.x1 === 20);
  const r2IdxC = resC.items.findIndex(it => it.id === 'r2');
  const r2CopyIdxC = resC.items.findIndex(it => it.type === 'rectangle' && Array.isArray(it.clip) && it.x1 === 160);
  assert.ok(r1CopyIdxC >= 0 && r1CopyIdxC < e1IdxC, 'r1 cut copy must stay BEFORE e1');
  assert.ok(e1IdxC < r2IdxC && r2IdxC < r2CopyIdxC, 'r2 and r2 cut copy must stay AFTER e1');

  // Case D: [stroke1_partial, e1_eraser, r2_cut] -> inside segment of stroke1 must stay BEFORE e1
  const projD = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [
      {id: 's1', type: 'pen', color: '#111827', thickness: 3, points: [{x: 10, y: 50}, {x: 50, y: 50}, {x: 100, y: 50}]},
      {id: 'e1', type: 'eraser', color: '#000000', thickness: 10, points: [{x: 50, y: 40}, {x: 50, y: 60}]},
      {id: 'r2', type: 'rectangle', color: '#111827', fill: '#3b82f6', thickness: 2, x1: 120, y1: 20, x2: 220, y2: 100},
    ],
  });
  const resD = selectOrSliceDrawingItems(projD, {mode: 'rect', rect: {x: 40, y: 10, width: 120, height: 100}, sliceStrokes: true});
  assert.equal(resD.sliced, true);
  const e1IdxD = resD.items.findIndex(it => it.id === 'e1');
  const penIndices = resD.items.map((it, idx) => it.type === 'pen' ? idx : -1).filter(i => i >= 0);
  assert.ok(penIndices.length >= 2, 'stroke must be sliced into multiple pieces');
  assert.ok(penIndices.every(i => i < e1IdxD), 'all sliced pieces of stroke s1 must stay BEFORE eraser e1');
});
