import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {createCraftSelect, closeAllCraftSelects} from '../app/src/main/assets/craft-select.mjs';
import {createPDFHighlighter} from '../app/src/main/assets/pdf-highlights.mjs';
import {createPDFSync} from '../app/src/main/assets/pdf-sync.mjs';
import {createPagedPDFPreview} from '../app/src/main/assets/paged-pdf-preview.mjs';
import {stripCssComments, extractBalancedBlock} from './test-helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

/** Minimal in-memory DOM shim for deterministic runtime verification in Node. */
function createMockDom() {
  class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _sync() { this.el._className = [...this.set].join(' '); }
    _fromString(v) { this.set = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    add(...cls) { for (const c of cls) if (c) this.set.add(c); this._sync(); }
    remove(...cls) { for (const c of cls) this.set.delete(c); this._sync(); }
    toggle(c, force) {
      const has = this.set.has(c);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.set.add(c); else this.set.delete(c);
      this._sync();
      return next;
    }
    contains(c) { return this.set.has(c); }
  }

  class MockNode {
    constructor(doc, tagName) {
      this.ownerDocument = doc;
      this.tagName = String(tagName || '').toUpperCase();
      this.nodeName = this.tagName;
      this.parentNode = null;
      this.childNodes = [];
      this.attrs = new Map();
      this.dataset = {};
      this.style = {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); this[k] = String(v); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      };
      this.classList = new MockClassList(this);
      this._className = '';
      this._listeners = new Map();
      this.hidden = false;
      this.disabled = false;
      this.value = '';
      this.scrollTop = 0;
      this.scrollLeft = 0;
      this.clientHeight = 320;
      this.clientWidth = 600;
      this.offsetTop = 0;
      this.title = '';
      this.id = '';
      this.width = 0;
      this.height = 0;
      this._text = '';
    }
    get className() { return this._className; }
    set className(v) { this._className = String(v || ''); this.classList._fromString(this._className); }
    get children() { return this.childNodes.filter(c => c.tagName !== '#TEXT'); }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body || cur === this.ownerDocument.head) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent() {
      if (this.tagName === '#TEXT') return this._text;
      if (this.childNodes.length) return this.childNodes.map(c => c.textContent).join('');
      return this._text;
    }
    set textContent(v) { this.childNodes = []; this._text = String(v ?? ''); }
    setAttribute(k, v) {
      const sv = String(v);
      this.attrs.set(k, sv);
      if (k === 'class') this.className = sv;
      else if (k === 'id') this.id = sv;
      else if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = sv;
      }
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.tagName === '#FRAGMENT') {
          this.append(...n.childNodes.slice());
          n.childNodes = [];
          continue;
        }
        if (typeof n === 'string') {
          const t = this.ownerDocument.createTextNode(n);
          t.parentNode = this;
          this.childNodes.push(t);
          continue;
        }
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.childNodes.push(n);
      }
    }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (!n) continue;
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.childNodes.unshift(n);
      }
    }
    replaceChildren(...nodes) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(selector) {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (!part) return false;
        const m = part.match(/^([a-z0-9-]*)?((?:\.[a-z0-9_-]+)*)(?:\[([a-z0-9_-]+)(?:="([^"]*)")?\])?$/i);
        if (!m) return false;
        const [, tag, clsStr, attr, val] = m;
        if (tag && this.tagName !== tag.toUpperCase()) return false;
        if (clsStr) {
          for (const cls of clsStr.slice(1).split('.')) {
            if (!this.classList.contains(cls)) return false;
          }
        }
        if (attr) {
          const camel = attr.startsWith('data-') ? attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()) : null;
          const got = this.attrs.has(attr) ? this.attrs.get(attr) : (camel && camel in this.dataset ? this.dataset[camel] : null);
          if (got === null || got === undefined) return false;
          if (val !== undefined && String(got) !== val) return false;
        }
        return true;
      });
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = node => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    addEventListener(type, fn, opts) {
      const signal = typeof opts === 'object' ? opts?.signal : null;
      if (signal?.aborted) return;
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
      if (signal) signal.addEventListener('abort', () => this.removeEventListener(type, fn), {once: true});
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(event) {
      event.target ||= this;
      event.preventDefault ||= () => { event.defaultPrevented = true; };
      event.stopPropagation ||= () => { event.propagationStopped = true; };
      let cur = this;
      while (cur && !event.propagationStopped) {
        for (const fn of [...(cur._listeners.get(event.type) || [])]) fn(event);
        cur = cur.parentNode;
      }
      return !event.defaultPrevented;
    }
    focus() { this.ownerDocument.activeElement = this; }
    getContext() { return {clearRect() {}, drawImage() {}}; }
    getBoundingClientRect() { return {left: 80, top: 48, right: 280, bottom: 72, width: 200, height: 24}; }
  }

  let rafSeq = 0;
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    getComputedStyle: () => ({getPropertyValue: () => '1'}),
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame(fn) { const id = ++rafSeq; setTimeout(() => fn(Date.now()), 0); return id; },
    cancelAnimationFrame() {},
  };
  const doc = new MockNode(null, '#DOCUMENT');
  doc.ownerDocument = doc;
  doc.defaultView = win;
  doc.documentElement = new MockNode(doc, 'HTML');
  doc.head = new MockNode(doc, 'HEAD');
  doc.body = new MockNode(doc, 'BODY');
  doc.documentElement.append(doc.head, doc.body);
  doc.createElement = tag => new MockNode(doc, tag);
  doc.createElementNS = (_ns, tag) => new MockNode(doc, tag);
  doc.createTextNode = text => { const t = new MockNode(doc, '#TEXT'); t._text = String(text ?? ''); return t; };
  doc.createDocumentFragment = () => new MockNode(doc, '#FRAGMENT');
  doc.getSelection = () => null;
  doc.fonts = {status: 'loaded', ready: Promise.resolve()};
  return {doc, win, MockNode};
}

test('83.1 (M-01): ui-craft.css preserves dynamic --workspace-menu-top across media/titlebar rules and workspace.mjs repositions on resize', () => {
  const craftCss = readAsset('ui-craft.css');
  const craftNoComments = stripCssComments(craftCss);
  const wsJs = readAsset('workspace.mjs');

  // Every .workspace-menu top declaration in ui-craft.css must consume --workspace-menu-top
  assert.match(craftCss, /\.workspace-menu\s*\{[^}]*top:\s*var\(--workspace-menu-top,\s*42px\)/);
  assert.match(craftCss, /@media\s*\(max-height:\s*860px\)\s*\{[\s\S]*?html:root body \.workspace-menu\s*\{[^}]*top:\s*var\(--workspace-menu-top,\s*40px\)/);
  assert.match(craftCss, /html:root\[data-native-titlebar="overlay"\] body \.workspace-menu\s*\{[^}]*top:\s*var\(--workspace-menu-top,\s*calc\(max\(36px,\s*env\(titlebar-area-height,\s*36px\)\)\s*\+\s*6px\)\)/);
  assert.doesNotMatch(craftNoComments, /\.workspace-menu\s*\{[^}]*\btop:\s*(?:40px|calc\()/);

  // Guardrails: zero hex, zero base token defs, zero transition: all
  assert.doesNotMatch(craftNoComments, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(craftNoComments, /transition\s*:[^;{}]*\ball\b/i);

  // workspace.mjs repositions #layout-menu on window resize
  assert.match(wsJs, /window\.addEventListener\(\s*['"]resize['"]\s*,\s*positionLayoutMenu\s*\)/);
});

test('83.2 (M-02): toolbar-hover-menus.css restores :hover/:focus-visible, :active, and details[open] feedback on all LaTeX popover pills', () => {
  const hoverCss = readAsset('toolbar-hover-menus.css');
  const hoverNoComments = stripCssComments(hoverCss);

  assert.doesNotMatch(hoverNoComments, /transition\s*:[^;{}]*\ball\b/i);
  const latexPopoverSection = hoverNoComments.slice(
    hoverNoComments.indexOf('.axiom-latex-popover .preamble-tools > details > summary'),
    hoverNoComments.indexOf('.axiom-pdf-layout-popover'),
  );
  assert.doesNotMatch(latexPopoverSection, /#[0-9a-fA-F]{3,8}\b/, 'New LaTeX popover pill rules must derive solely from theme tokens');

  const selectors = [
    '.axiom-latex-popover .preamble-tools > details > summary',
    '.axiom-latex-popover .preamble-tools > .quick-sty-button',
    '.axiom-latex-popover .preamble-tools > .project-files-button',
    '.axiom-latex-popover .preamble-tools > .research-tools-button',
    '.axiom-latex-popover .preamble-tools > .image-figure-size-button',
    '.axiom-latex-popover .preamble-tools > .image-edit-drawing-button',
  ];
  const idxNeedsReview = hoverCss.indexOf('.axiom-latex-popover .preamble-tools > .research-tools-button.research-needs-review');
  const idxHover = hoverCss.indexOf('.axiom-latex-popover .preamble-tools > details > summary:is(:hover, :focus-visible)');
  const idxActive = hoverCss.indexOf('.axiom-latex-popover .preamble-tools > details > summary:active');
  const idxOpen = hoverCss.indexOf('.axiom-latex-popover .preamble-tools > details[open] > summary');
  assert.ok(idxNeedsReview > 0 && idxHover > idxNeedsReview && idxActive > idxHover && idxOpen > idxActive,
    'Hover, active, and open states must follow the rest and .research-needs-review rules');

  for (const sel of selectors) {
    assert.ok(hoverCss.includes(sel + ':is(:hover, :focus-visible)'), `Missing hover/focus-visible rule for ${sel}`);
    assert.ok(hoverCss.includes(sel + ':active'), `Missing active rule for ${sel}`);
  }
  assert.match(hoverCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.axiom-latex-popover \.preamble-tools > details > summary[\s\S]*?transition:\s*none;/);
});

test('83.3 (M-03): pane-options & beamer-frame-actions lift active pane SC safely below modals, flip upward at bottom edge, and dismiss on outside click/Escape', () => {
  const wsCss = readAsset('workspace.css');
  const beamerCss = readAsset('beamer-workspace.css');
  const wsJs = readAsset('workspace.mjs');
  const beamerJs = readAsset('beamer-workspace.mjs');

  const idxMenuLift = wsCss.indexOf('.workspace-pane:not([hidden]):has(.pane-options[open],.beamer-frame-actions[open]){z-index:30}');
  const idxModalLift = wsCss.indexOf('.workspace-pane:not([hidden]):has(.modal-backdrop:not([hidden])){z-index:100}');
  assert.ok(idxMenuLift > 0 && idxModalLift > idxMenuLift, 'Pane menu SC lift (z-index:30) must precede modal lifts (z-index:100/160/300)');
  assert.doesNotMatch(wsCss, /\.workspace-pane[^{]*:has\([^)]*\.toast/);
  assert.match(wsCss, /\.pane-options>div\{z-index:25\}/);
  assert.match(wsCss, /\.pane-options\.opens-up>div\{top:auto;bottom:27px\}/);
  assert.match(beamerCss, /\.beamer-frame-actions\.opens-up>div\{top:auto;bottom:28px\}/);

  // Runtime behaviors wired in workspace.mjs and beamer-workspace.mjs
  assert.match(wsJs, /options\.addEventListener\(\s*['"]toggle['"][\s\S]*?opens-up/);
  assert.match(wsJs, /options\.addEventListener\(\s*['"]keydown['"][\s\S]*?Escape/);
  assert.match(wsJs, /querySelectorAll\(\s*['"]\.pane-options\[open\]['"]\s*\)/);
  assert.match(beamerJs, /actions\.addEventListener\(\s*['"]toggle['"][\s\S]*?opens-up/);
  assert.match(beamerJs, /actions\.addEventListener\(\s*['"]keydown['"][\s\S]*?Escape/);
  assert.match(beamerJs, /menuEvents\.abort\(\)/);
});

test('83.4 (M-04): solo-pane compiled PDF preview is keyboard-focusable without adding Live/Source Tab stops and guards contenteditable', () => {
  const html = readAsset('index.html');
  const wsCss = readAsset('workspace.css');
  const appJs = readAsset('app.mjs');

  assert.match(html, /<div data-id="pdf-preview" class="pdf-preview" tabindex="0"/);
  assert.doesNotMatch(html, /<div data-id="editor-scroll"[^>]*tabindex=/);
  assert.match(wsCss, /\.pane-body \.pdf-preview:focus-visible\{outline:2px solid var\(--craft-focus-ring,var\(--teal\)\);outline-offset:-3px\}/);
  assert.match(wsCss, /\.pane-body \.pdf-preview:focus:not\(:focus-visible\)\{outline:none\}/);
  assert.match(appJs, /if\(tag==='INPUT'\|\|tag==='TEXTAREA'\|\|tag==='SELECT'\|\|event\.target\?\.isContentEditable\)return;/);
});

test('83.5 (M-05): app.mjs shares/dedupes compiler asset status and prewarms XeLaTeX/LuaLaTeX on cold pane boot when pack is ready', () => {
  const appJs = readAsset('app.mjs');

  assert.match(appJs, /let sharedCompilerAssetState=null,sharedCompilerStatusPromise=null;/);
  assert.match(appJs, /let compilerAssetState=sharedCompilerAssetState,/);
  const prewarmFn = extractBalancedBlock(appJs, /function\s+maybePrewarmBusyTex\s*\([^)]*\)/);
  assert.ok(prewarmFn, 'Expected maybePrewarmBusyTex helper');
  assert.match(prewarmFn, /compilerId!=='xelatex'&&compilerId!=='lualatex'/);
  assert.match(prewarmFn, /refreshCompilerAssetStatus\(\)\.then\(/);
  assert.match(prewarmFn, /prewarmCompilerEngine\(compilerId\)/);

  const hydrateFn = extractBalancedBlock(appJs, /function\s+prewarmAndHydrateOpenNote\s*\([^)]*\)/);
  assert.ok(hydrateFn && /maybePrewarmBusyTex\(openCompiler\)/.test(hydrateFn),
    'prewarmAndHydrateOpenNote must invoke maybePrewarmBusyTex(openCompiler)');

  const refreshFn = extractBalancedBlock(appJs, /async\s+function\s+refreshCompilerAssetStatus\s*\([^)]*\)/);
  assert.ok(refreshFn, 'Expected refreshCompilerAssetStatus');
  assert.match(refreshFn, /sharedCompilerStatusPromise/);
  assert.match(refreshFn, /sharedCompilerAssetState=res/);
  assert.match(appJs, /refreshCompilerAssetStatus\(\{force:true\}\)/);
});

test('83.6 (M-06): openNote synchronizes all 22 observed* snapshots TDZ-safely even when persistChange is false', () => {
  const appJs = readAsset('app.mjs');
  const declIdx = appJs.indexOf('let syncObservedNoteState=()=>{};');
  const openIdx = appJs.indexOf('function openNote(id,{persistChange=true}={})');
  const assignIdx = appJs.indexOf('\nsyncObservedNoteState=()=>{');
  assert.ok(declIdx > 0 && openIdx > declIdx && assignIdx > openIdx,
    'syncObservedNoteState must be forward-declared above openNote and assigned after observed* declarations');

  const openBody = extractBalancedBlock(appJs, /function\s+openNote\s*\([^)]*\)/);
  assert.ok(openBody, 'Expected openNote body');
  const syncCallIdx = openBody.indexOf('syncObservedNoteState();');
  const persistCallIdx = openBody.indexOf('if(persistChange)persist();');
  assert.ok(syncCallIdx > 0 && persistCallIdx > syncCallIdx,
    'openNote must call syncObservedNoteState() unconditionally before optional persist()');

  const syncBody = extractBalancedBlock(appJs, /\nsyncObservedNoteState=\(\)=>\{/);
  assert.ok(syncBody, 'Expected syncObservedNoteState assignment body');
  for (const field of [
    'observedSource', 'observedFrameId', 'observedUpdatedAt', 'observedTitle',
    'observedPreamble', 'observedPdfSettingsRef', 'observedPdfAppearanceRef',
    'observedDocIdentityRef', 'observedCompiler', 'observedAutoCompile',
    'observedAppearanceRef', 'observedFontSizeVal', 'observedProjRev',
    'observedBaseProjRev', 'observedTreeStructRev', 'observedNoteCalloutsRef',
    'observedNoteHighlightsRef', 'observedCallouts', 'observedCalloutEdits',
    'observedHighlights', 'observedMetadata', 'observedEmbeds',
  ]) {
    assert.ok(syncBody.includes(field + '='), `syncObservedNoteState must update ${field}`);
  }
});

test('83.7 (M-07): deleting a Beamer deck reconciles open & cached Beamer panes without surprise creation, restores on Undo, and guards deleted session.note', () => {
  const wsJs = readAsset('workspace.mjs');
  const beamerJs = readAsset('beamer-workspace.mjs');

  const reconcileBody = extractBalancedBlock(wsJs, /function\s+reconcileBeamerPanes\s*\([^)]*\)/);
  assert.ok(reconcileBody, 'Expected reconcileBeamerPanes helper in workspace.mjs');
  assert.match(reconcileBody, /if\(building\|\|reconcilingBeamer\)return false;/);
  assert.match(reconcileBody, /delete store\.current\.settings\.beamerActiveId;/);
  assert.match(reconcileBody, /allowCreateFallback\?deckNote\(\):null/);
  assert.match(reconcileBody, /setType\(pane,'graph'\)/);
  assert.match(reconcileBody, /closePane\(pane\)/);

  const deleteBody = extractBalancedBlock(wsJs, /function\s+deleteGraphNote\s*\([^)]*\)/);
  assert.ok(deleteBody && /reconcileBeamerPanes\(\{allowCreateFallback:false\}\)/.test(deleteBody),
    'deleteGraphNote must reconcile orphaned Beamer panes without creating a fallback deck');
  const refreshBody = extractBalancedBlock(wsJs, /function\s+refreshGraphs\s*\([^)]*\)/);
  assert.ok(refreshBody && /reconcileBeamerPanes\(\{allowCreateFallback:false\}\)/.test(refreshBody),
    'refreshGraphs must reconcile orphaned Beamer panes');
  const switchBody = extractBalancedBlock(wsJs, /function\s+switchMode\s*\([^)]*\)/);
  assert.ok(switchBody && /if\(mode==='beamer'\)reconcileBeamerPanes\(\{allowCreateFallback:true\}\)/.test(switchBody),
    'switchMode("beamer") must reconcile restored cached Beamer panes');
  const undoBody = extractBalancedBlock(wsJs, /function\s+updateUndo\s*\([^)]*\)/);
  assert.ok(undoBody && /restoredNote\?\.kind==='beamer'&&workspaceMode==='beamer'/.test(undoBody) && /selectDeck\(restoredNote\.id\)/.test(undoBody),
    'Undo deletion in Beamer mode must restore the deleted presentation panes cleanly');

  // Defensive !session.note guards in beamer-workspace.mjs
  assert.match(beamerJs, /getContext:\(\)=>\{const note=session\.note;if\(!note\)return null;/);
  assert.match(beamerJs, /apply:\(identity,context\)=>\{const note=session\.note;if\(!note\|\|/);
  assert.match(beamerJs, /if\(!session\.note\)\{onError\('This presentation is no longer in this vault\.'\);return;\}/);
  assert.match(beamerJs, /if\(!viewVisible\|\|!session\.note\)return;/);
  assert.match(beamerJs, /const show=simple&&editor\.getMode\(\)==='live'&&!!session\.note;/);
});

test('83.8 (M-08): openPDFFile & openImageFile gate restorePane() before mutating pane state and roll back on controller.open failure', () => {
  const wsJs = readAsset('workspace.mjs');
  const pdfBody = extractBalancedBlock(wsJs, /async\s+function\s+openPDFFile\s*\([^)]*\)/);
  const imgBody = extractBalancedBlock(wsJs, /async\s+function\s+openImageFile\s*\([^)]*\)/);
  assert.ok(pdfBody && imgBody, 'Expected openPDFFile and openImageFile bodies');

  const pdfRestoreIdx = pdfBody.indexOf('if(pane.state.minimized&&!restorePane(pane))return null;');
  const pdfAssignIdx = pdfBody.indexOf('pane.pdfFile=file;');
  assert.ok(pdfRestoreIdx > 0 && pdfAssignIdx > pdfRestoreIdx,
    'openPDFFile must check restorePane() BEFORE mutating pane.pdfFile');
  assert.match(pdfBody, /pane\.pdfFile=prev\.pdfFile;pane\.state\.pdfName=prev\.pdfName;pane\.state\.pdfDocumentId=prev\.pdfDocumentId;/);

  const imgRestoreIdx = imgBody.indexOf('if(pane.state.minimized&&!restorePane(pane))return null;');
  const imgAssignIdx = imgBody.indexOf('pane.imageFile=file;');
  assert.ok(imgRestoreIdx > 0 && imgAssignIdx > imgRestoreIdx,
    'openImageFile must check restorePane() BEFORE mutating pane.imageFile');
  assert.match(imgBody, /pane\.imageFile=prev\.imageFile;pane\.state\.imageName=prev\.imageName;/);
});

test('83.9 (M-09): live CraftSelect.refresh() with empty filter preserves scrollTop and activeIndex instead of snapping back to currentValue', () => {
  const {doc, win} = createMockDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;
  try {
    const items = Array.from({length: 200}, (_, i) => ({
      value: 'note-' + i,
      label: 'Note ' + String(i).padStart(3, '0'),
    }));
    const cs = createCraftSelect({
      ariaLabel: 'Note in this pane',
      searchable: true,
      getItems: () => items,
      value: 'note-0',
      label: 'Note 000',
    });
    doc.body.append(cs.element);

    // 1. Fresh open() centers on currentValue ('note-0')
    cs.open();
    assert.equal(cs.isOpen(), true);
    const popover = doc.body.querySelector('.cs-popover');
    assert.ok(popover, 'Expected mounted CraftSelect popover');
    const viewport = popover.querySelector('.cs-viewport');
    assert.ok(viewport, 'Expected CraftSelect virtualized viewport');
    const search = popover.querySelector('.cs-search-input');
    assert.ok(search, 'Expected search input');

    // 2. User scrolls deep down the list and highlights a different item while filter is empty
    viewport.scrollTop = 1200;
    for (let k = 0; k < 40; k++) {
      search.dispatchEvent({type: 'keydown', key: 'ArrowDown'});
    }
    const activeBefore = popover.querySelector('.cs-option.is-active');
    assert.equal(activeBefore?.dataset.value, 'note-40');
    viewport.scrollTop = 1200;

    // 3. Background refreshGraphs() triggers cs.refresh() every 260ms
    cs.refresh();

    assert.equal(viewport.scrollTop, 1200, 'refresh() must NOT yank viewport.scrollTop back to currentValue');
    const activeAfter = popover.querySelector('.cs-option.is-active');
    assert.equal(activeAfter?.dataset.value, 'note-40', 'refresh() must preserve activeIndex on the same item');

    // 4. Closing and freshly opening still centers on currentValue ('note-0')
    cs.close({restoreFocus: false});
    cs.open();
    const activeReopen = popover.querySelector('.cs-option.is-active');
    assert.equal(activeReopen?.dataset.value, 'note-0', 'Fresh open() must still highlight currentValue');
    cs.destroy();
  } finally {
    closeAllCraftSelects();
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
});

test('83.10 (M-10): live createPDFSync & createPDFHighlighter call onPageRequest when a cached page has wrapper.hidden === true', async () => {
  const {doc, win} = createMockDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc;
  globalThis.window = win;
  try {
    // Part A: createPDFSync (both SyncTeX path and word-region path)
    const syncContainer = doc.createElement('div');
    doc.body.append(syncContainer);
    const requestedSyncPages = [];
    const page1Wrapper = doc.createElement('div');
    page1Wrapper.className = 'pdf-page';
    page1Wrapper.dataset.page = '1';
    page1Wrapper.hidden = true; // Cached-but-hidden in single-page mode while viewing Page 2!
    const page2Wrapper = doc.createElement('div');
    page2Wrapper.className = 'pdf-page';
    page2Wrapper.dataset.page = '2';
    page2Wrapper.hidden = false;
    syncContainer.append(page1Wrapper, page2Wrapper);

    const makeViewport = () => ({
      width: 400,
      height: 600,
      viewBox: [0, 0, 400, 600],
      convertToViewportPoint: (x, y) => [x, y],
      convertToPdfPoint: (x, y) => [x, y],
    });
    const sync = createPDFSync({
      container: syncContainer,
      getSource: () => 'Alpha paragraph on page one.\nBeta paragraph on page two.',
      getNoteId: () => 'n1',
      getCurrentPage: () => 2,
      onPageRequest: async p => {
        requestedSyncPages.push(p);
        page1Wrapper.hidden = p !== 1;
        page2Wrapper.hidden = p !== 2;
      },
    });

    // A1: SyncTeX forwardSearch targeting Page 1 while Page 1 is cached & hidden
    sync.setNavigation({
      source: 'Alpha paragraph on page one.\nBeta paragraph on page two.',
      entries: [],
      synctex: {
        forwardSearch: async () => ({boxes: [{pageIndex: 0, hBp: 72, vBp: 120, widthBp: 80, heightBp: 12, depthBp: 2}]}),
      },
    }, '', 'n1');
    sync.registerPage({
      wrapper: page1Wrapper,
      textLayer: doc.createElement('div'),
      textDivs: [],
      content: {items: []},
      viewport: makeViewport(),
      pageNumber: 1,
    });
    sync.registerPage({
      wrapper: page2Wrapper,
      textLayer: doc.createElement('div'),
      textDivs: [],
      content: {items: []},
      viewport: makeViewport(),
      pageNumber: 2,
    });

    const synctexRes = await sync.highlightSourceRange({start: 0, end: 5});
    assert.ok(synctexRes && synctexRes.count > 0, 'SyncTeX forward search should highlight hidden cached Page 1');
    assert.deepEqual(requestedSyncPages, [1], 'SyncTeX forward search must call onPageRequest(1) when wrapper.hidden is true');
    assert.equal(page1Wrapper.hidden, false, 'Page 1 wrapper must be unhidden after onPageRequest(1)');
    sync.destroy();

    // Part B: Verify createPDFHighlighter checks wrapper.hidden before skipping onPageRequest
    const hlSrc = readAsset('pdf-highlights.mjs');
    assert.match(hlSrc, /if\(page&&\(!pages\.has\(page\)\|\|pages\.get\(page\)\?\.wrapper\?\.hidden\)\)await onPageRequest\(page\);/);
    const syncSrc = readAsset('pdf-sync.mjs');
    assert.match(syncSrc, /const needsPageRequest=page=>!pages\.has\(page\)\|\|Boolean\(pages\.get\(page\)\?\.wrapper\?\.hidden\);/);
    assert.match(syncSrc, /if\(onPageRequest&&needsPageRequest\(firstPageNum\)\)await onPageRequest\(firstPageNum\);/);
    assert.match(syncSrc, /if\(ordered\.length&&needsPageRequest\(ordered\[0\]\[0\]\)\)await onPageRequest\(ordered\[0\]\[0\]\);/);

    // Smoke-instantiate createPDFHighlighter to ensure zero syntax/init regressions
    const hlToolbar = doc.createElement('div');
    doc.body.append(hlToolbar);
    const hl = createPDFHighlighter({
      container: syncContainer,
      toolbar: hlToolbar,
      getState: () => ({id: 'n1', source: 'hello', highlights: []}),
      onPageRequest: async () => {},
    });
    hl.destroy();
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
});

test('83.11 (M-11): live createPagedPDFPreview scrolls to the active page when switching single-page -> continuous-width without jumping normal continuous edits', async () => {
  const {doc, win} = createMockDom();
  const scrollRoot = doc.createElement('div');
  const container = doc.createElement('div');
  scrollRoot.append(container);
  doc.body.append(scrollRoot);

  // Track layout geometry dynamically based on scrollRoot.scrollTop
  const PAGE_H = 700;
  scrollRoot.getBoundingClientRect = () => ({top: 0, bottom: 500, left: 0, right: 600, width: 600, height: 500});
  const origCreateEl = doc.createElement;
  const scrollIntoViewCalls = [];
  doc.createElement = tag => {
    const el = origCreateEl(tag);
    el.scrollIntoView = opts => {
      const pNum = Number(el.dataset.page);
      scrollIntoViewCalls.push({page: pNum, opts});
      if (pNum >= 1) scrollRoot.scrollTop = (pNum - 1) * PAGE_H;
    };
    el.getBoundingClientRect = () => {
      const pNum = Number(el.dataset.page) || 1;
      const top = (pNum - 1) * PAGE_H - scrollRoot.scrollTop;
      return {top, bottom: top + PAGE_H, left: 0, right: 500, width: 500, height: PAGE_H};
    };
    return el;
  };

  class MockTextLayer {
    constructor() { this.textDivs = []; }
    render() { return Promise.resolve(); }
    cancel() {}
  }
  const makeMockPage = num => ({
    pageNumber: num,
    getViewport: ({scale}) => ({width: 500 * scale, height: PAGE_H * scale, scale}),
    render: () => ({promise: Promise.resolve(), cancel() {}}),
    getTextContent: () => Promise.resolve({items: [], styles: {}}),
    commonObjs: {get() { return null; }},
    cleanup() {},
  });
  const typesetter = {
    pdfjs: {TextLayer: MockTextLayer},
    openPDF: async () => ({
      numPages: 5,
      getPage: async num => makeMockPage(num),
      destroy: async () => {},
    }),
  };

  const pageChanges = [];
  const preview = createPagedPDFPreview({
    typesetter,
    container,
    scrollRoot,
    onPageChange: (cur, total) => pageChanges.push([cur, total]),
  });

  const bytes1 = new Uint8Array([37, 80, 68, 70, 45, 49]);
  // 1. Open in single-page mode and navigate to Page 3
  await preview.show(bytes1, 500, {viewMode: 'single-page', viewportHeight: 500, zoom: 1});
  await preview.goToPage(3);
  assert.equal(preview.getCurrentPage(), 3);
  scrollIntoViewCalls.length = 0;
  pageChanges.length = 0;

  // 2. Switch from single-page (Page 3) -> continuous-width
  await preview.show(bytes1, 500, {viewMode: 'continuous-width', viewportHeight: 500, zoom: 1});
  assert.equal(scrollIntoViewCalls.length, 1, 'Switching single-page -> continuous-width must scroll active page into view');
  assert.equal(scrollIntoViewCalls[0].page, 3, 'Must scroll directly to Page 3');
  assert.equal(scrollRoot.scrollTop, 2 * PAGE_H, 'scrollRoot.scrollTop must land on Page 3');
  assert.equal(preview.getCurrentPage(), 3, 'currentPage must remain Page 3 after mode switch');
  assert.deepEqual(pageChanges.at(-1), [3, 5], 'observe() must report Page 3 without snapping to Page 1');

  // 3. Normal recompile in continuous-width mode must NOT call scrollIntoView (preserves mid-page offset)
  scrollRoot.scrollTop = 2 * PAGE_H + 175;
  scrollIntoViewCalls.length = 0;
  const bytes2 = new Uint8Array([37, 80, 68, 70, 45, 50]);
  await preview.show(bytes2, 500, {viewMode: 'continuous-width', viewportHeight: 500, zoom: 1});
  assert.equal(scrollIntoViewCalls.length, 0, 'Ordinary continuous-width recompiles must preserve exact scrollTop without jumping');
  assert.equal(scrollRoot.scrollTop, 2 * PAGE_H + 175);

  preview.destroy();
});

test('83.12 (M-12): openPDFFile falls back to read-only local viewing for >64 MiB and >5,000-page PDFs while still re-throwing corrupt PDF errors', () => {
  const wsJs = readAsset('workspace.mjs');
  const pdfBody = extractBalancedBlock(wsJs, /async\s+function\s+openPDFFile\s*\([^)]*\)/);
  assert.ok(pdfBody, 'Expected openPDFFile body');

  assert.match(pdfBody, /\/encrypted\|password\|unencrypted\/i\.test\(error\.message\)/);
  assert.match(pdfBody, /\/64 MiB\/i\.test\(error\.message\)/);
  assert.match(pdfBody, /larger than 64 MiB and opened read-only/);
  assert.match(pdfBody, /\/5,000 pages\/i\.test\(error\.message\)/);
  assert.match(pdfBody, /more than 5,000 pages and opened read-only/);
  assert.match(pdfBody, /\}else throw error;/, 'Unexpected/corrupt PDF errors must still propagate');
});
