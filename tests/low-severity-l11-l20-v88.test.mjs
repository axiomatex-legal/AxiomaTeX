import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {createToolbarPopover, wireHoverIntent} from '../app/src/main/assets/toolbar-hover-menus.mjs';
import {newBeamerNote} from '../app/src/main/assets/beamer-workspace.mjs';
import {MAX_NOTES} from '../app/src/main/assets/vault-store.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {createCraftSelect} from '../app/src/main/assets/craft-select.mjs';
import {stripCssComments, extractBalancedBlock} from './test-helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

function createSpySignal(preAborted = false) {
  const listeners = new Set();
  const signal = {
    aborted: preAborted,
    addCalls: 0,
    removeCalls: 0,
    addEventListener(type, fn) {
      if (type !== 'abort') return;
      this.addCalls++;
      listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type !== 'abort') return;
      if (listeners.delete(fn)) this.removeCalls++;
    },
    get listenerCount() {
      return listeners.size;
    },
  };
  return {
    signal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      for (const fn of [...listeners]) {
        listeners.delete(fn);
        fn();
      }
    },
  };
}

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
      this.title = '';
      this.id = '';
      this._text = '';
      this.tabIndex = 0;
      this._popoverOpen = false;
      this.addListenerCalls = 0;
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
    showPopover() { this._popoverOpen = true; }
    hidePopover() { this._popoverOpen = false; }
    matches(selector) {
      if (selector === ':popover-open') return this._popoverOpen;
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
      this.addListenerCalls++;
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
    listenerCount(type) {
      return (this._listeners.get(type) || []).length;
    }
    dispatchEvent(event) {
      event.target ||= this;
      event.preventDefault ||= () => { event.defaultPrevented = true; };
      event.stopPropagation ||= () => { event.propagationStopped = true; };
      event.stopImmediatePropagation ||= () => { event.immediateStopped = true; event.propagationStopped = true; };
      let cur = this;
      while (cur && !event.propagationStopped) {
        for (const fn of [...(cur._listeners.get(event.type) || [])]) {
          fn(event);
          if (event.immediateStopped) break;
        }
        cur = cur.parentNode;
      }
      return !event.defaultPrevented;
    }
    focus() { this.ownerDocument.activeElement = this; }
    getBoundingClientRect() { return {left: 80, top: 48, right: 280, bottom: 72, width: 200, height: 24}; }
  }

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({getPropertyValue: () => '1'}),
    addEventListener() {},
    removeEventListener() {},
  };
  const doc = new MockNode(null, '#DOCUMENT');
  doc.ownerDocument = doc;
  doc.defaultView = win;
  doc.documentElement = new MockNode(doc, 'HTML');
  doc.head = new MockNode(doc, 'HEAD');
  doc.body = new MockNode(doc, 'BODY');
  doc.documentElement.append(doc.head, doc.body);
  doc.activeElement = null;
  doc.createElement = tag => new MockNode(doc, tag);
  doc.createTextNode = txt => { const n = new MockNode(doc, '#TEXT'); n._text = String(txt ?? ''); return n; };
  doc.createDocumentFragment = () => new MockNode(doc, '#FRAGMENT');
  return {doc, win};
}

// ============================================================================
// 88.1 (L-11) — toolbar-hover-menus.mjs external AbortSignal lifecycle fixes
// ============================================================================

test('88.1 (L-11): createToolbarPopover & wireHoverIntent handle pre-aborted signals, close on external abort, and detach listeners on destroy', async () => {
  const {doc} = createMockDom();
  const root = doc.createElement('section');
  doc.body.append(root);

  // A. Pre-aborted signal on createToolbarPopover attaches 0 listeners, never opens, and does not leak into groupSet
  const preAborted = createSpySignal(true);
  const tPre = doc.createElement('button');
  const pPre = doc.createElement('div');
  root.append(tPre, pPre);
  const popPre = createToolbarPopover({trigger: tPre, panel: pPre, root, group: 'l11-pre', signal: preAborted.signal, hover: true});
  assert.equal(preAborted.signal.addCalls, 0, 'pre-aborted signal must not register an abort listener');
  assert.equal(tPre.addListenerCalls, 0, 'pre-aborted popover must not attach DOM listeners to trigger');
  assert.equal(popPre.open({pin: true}), false, 'pre-aborted popover must reject open()');
  assert.equal(popPre.pin(), false, 'pre-aborted popover must reject pin()');
  assert.equal(popPre.isOpen(), false);
  assert.equal(pPre.hidden, true);
  assert.equal(tPre.getAttribute('aria-expanded'), 'false');

  // B. Aborting external signal while popover is open closes top-layer panel and runs onClose cleanly
  const ext = createSpySignal(false);
  const tOpen = doc.createElement('button');
  const pOpen = doc.createElement('div');
  root.append(tOpen, pOpen);
  let closedCount = 0;
  const popOpen = createToolbarPopover({
    trigger: tOpen, panel: pOpen, root, group: 'l11-ext', signal: ext.signal,
    onClose: () => { closedCount++; },
  });
  assert.equal(popOpen.open({pin: true}), true);
  assert.equal(popOpen.isOpen(), true);
  assert.equal(pOpen._popoverOpen, true);
  assert.equal(pOpen.hidden, false);
  assert.equal(tOpen.getAttribute('aria-expanded'), 'true');
  ext.abort();
  assert.equal(popOpen.isOpen(), false, 'external abort must close open popover');
  assert.equal(pOpen._popoverOpen, false, 'external abort must hide top-layer popover');
  assert.equal(pOpen.hidden, true);
  assert.equal(tOpen.getAttribute('aria-expanded'), 'false');
  assert.equal(closedCount, 1);
  assert.equal(popOpen.open({pin: true}), false, 'aborted popover must not reopen');
  assert.equal(tOpen.listenerCount('click'), 0, 'DOM listeners detached on external abort');

  // C. Even if onClose throws during external abort, DOM listeners are still detached cleanly
  const extThrow = createSpySignal(false);
  const tThrow = doc.createElement('button');
  const pThrow = doc.createElement('div');
  root.append(tThrow, pThrow);
  const popThrow = createToolbarPopover({
    trigger: tThrow, panel: pThrow, root, group: 'l11-throw', signal: extThrow.signal,
    onClose: () => { throw new Error('caller close hook failed'); },
  });
  popThrow.open({pin: true});
  assert.throws(() => extThrow.abort(), /caller close hook failed/);
  assert.equal(tThrow.listenerCount('click'), 0, 'DOM listeners still aborted after throwing onClose');
  assert.equal(popThrow.open({pin: true}), false);

  // D. Manual destroy() removes abort listener from a long-lived external signal (no leak)
  const shared = createSpySignal(false);
  const tManual = doc.createElement('button');
  const pManual = doc.createElement('div');
  root.append(tManual, pManual);
  const popManual = createToolbarPopover({trigger: tManual, panel: pManual, root, group: 'l11-manual', signal: shared.signal});
  assert.equal(shared.signal.listenerCount, 1);
  popManual.open({pin: true});
  popManual.destroy();
  assert.equal(shared.signal.listenerCount, 0, 'destroy() must remove abort listener from long-lived signal');
  assert.equal(shared.signal.removeCalls, 1);
  assert.equal(popManual.isOpen(), false);
  assert.equal(popManual.open({pin: true}), false);
  popManual.destroy(); // idempotent

  // E. wireHoverIntent: pre-aborted signal attaches 0 listeners; external abort closes open menu; destroy() detaches from long-lived signal
  const wPreSig = createSpySignal(true);
  const wtPre = doc.createElement('button');
  const wmPre = doc.createElement('div');
  root.append(wtPre, wmPre);
  let wPreOpen = false;
  wireHoverIntent({
    trigger: wtPre, menu: wmPre, root, group: 'l11-wpre', signal: wPreSig.signal,
    isOpen: () => wPreOpen, open: () => { wPreOpen = true; }, close: () => { wPreOpen = false; },
  });
  assert.equal(wPreSig.signal.addCalls, 0);
  assert.equal(wtPre.addListenerCalls, 0);

  const wExt = createSpySignal(false);
  const wtExt = doc.createElement('button');
  const wmExt = doc.createElement('div');
  root.append(wtExt, wmExt);
  let wExtOpen = true;
  let wCloseCalls = 0;
  wireHoverIntent({
    trigger: wtExt, menu: wmExt, root, group: 'l11-wext', signal: wExt.signal,
    isOpen: () => wExtOpen, open: () => { wExtOpen = true; }, close: () => { wCloseCalls++; wExtOpen = false; },
  });
  wExt.abort();
  assert.equal(wExtOpen, false, 'wireHoverIntent external abort must close open menu');
  assert.equal(wCloseCalls, 1);
  assert.equal(wtExt.listenerCount('pointerenter'), 0);

  const wShared = createSpySignal(false);
  const wtMan = doc.createElement('button');
  const wmMan = doc.createElement('div');
  root.append(wtMan, wmMan);
  let wManOpen = false;
  const wHandle = wireHoverIntent({
    trigger: wtMan, menu: wmMan, root, group: 'l11-wman', signal: wShared.signal,
    hoverOpenMs: 25,
    isOpen: () => wManOpen, open: () => { wManOpen = true; }, close: () => { wManOpen = false; },
  });
  assert.equal(wShared.signal.listenerCount, 1);
  wtMan.dispatchEvent({type: 'pointerenter', pointerType: 'mouse'});
  wHandle.destroy();
  assert.equal(wShared.signal.listenerCount, 0, 'wireHoverIntent destroy() must detach listener from long-lived signal');
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(wManOpen, false, 'pending hover timer must not open after destroy()');
});

// ============================================================================
// 88.2 (L-12) — workspace.mjs setType() updates pane.element aria-label
// ============================================================================

test('88.2 (L-12): workspace.mjs hoists paneTypeAriaLabel above setType and updates pane.element aria-label on type switch', () => {
  const ws = readAsset('workspace.mjs');
  const helperIdx = ws.indexOf('const paneTypeAriaLabel=');
  const updateIdx = ws.indexOf('function updatePaneAriaLabel(pane)');
  const setTypeIdx = ws.indexOf('function setType(pane,type)');
  assert.ok(helperIdx > 0 && updateIdx > helperIdx && setTypeIdx > updateIdx,
    'paneTypeAriaLabel and updatePaneAriaLabel must be declared before setType (zero TDZ)');
  assert.equal(ws.indexOf('const paneTypeAriaLabel=', helperIdx + 1), -1, 'no duplicate paneTypeAriaLabel declaration');

  const updateBody = extractBalancedBlock(ws, /function\s+updatePaneAriaLabel\s*\(pane\)/);
  assert.ok(updateBody, 'Expected updatePaneAriaLabel body');
  assert.match(updateBody, /panes\.filter\(p=>!p\.state\.minimized\)\.indexOf\(pane\)/);
  assert.match(updateBody, /pane\.element\.setAttribute\('aria-label',visibleIdx>=0\?\(visibleIdx\+1\)\+' · '\+paneTypeAriaLabel\(pane\.state\.type\):paneTypeAriaLabel\(pane\.state\.type\)\)/);

  const setTypeBody = extractBalancedBlock(ws, /function\s+setType\s*\(pane,type\)/);
  assert.ok(setTypeBody, 'Expected setType body');
  const idxDataType = setTypeBody.indexOf('pane.element.dataset.type=type;');
  const idxAriaUpdate = setTypeBody.indexOf('updatePaneAriaLabel(pane);');
  assert.ok(idxDataType > 0 && idxAriaUpdate > idxDataType, 'setType must call updatePaneAriaLabel(pane) after updating pane.state.type & dataset.type');
});

// ============================================================================
// 88.3 (L-13) — workspace.mjs newNoteForm PDF toast & Render PDF saveLayout()
// ============================================================================

test('88.3 (L-13): newNoteForm opens existing managed PDF without false Close-a-pane toast and persists sibling Render PDF noteId', () => {
  const ws = readAsset('workspace.mjs');

  const openNoteBody = extractBalancedBlock(ws, /function\s+openNote\s*\(id,missingTitle\)/);
  assert.ok(openNoteBody, 'Expected openNote body');
  assert.match(openNoteBody, /if\(note\?\.kind==='pdf'\)return openVaultPDF\(id\)\.catch\(error=>\{toast\(error\.message\);return null;\}\);/);

  const submitSlice = extractBalancedBlock(ws, /newNoteForm\.addEventListener\('submit',async event=>/);
  assert.ok(submitSlice, 'Expected newNoteForm submit handler body');
  assert.match(
    submitSlice,
    /if\(transaction\.note\.kind==='pdf'\)\{\s*openVaultPDF\(transaction\.note\.id\)\.then\(pane=>\{if\(pane\)toast\('Opened the existing PDF\.'\);\}\)\.catch\(error=>toast\(error\.message\)\);\s*return;\s*\}/,
    'Existing managed PDF must open via openVaultPDF and toast only when pane opens cleanly',
  );
  assert.match(
    submitSlice,
    /let syncedRenderPdf=false;[\s\S]*?peer\.state\.noteId=transaction\.note\.id;[\s\S]*?syncedRenderPdf=true;[\s\S]*?if\(syncedRenderPdf\)saveLayout\(\);/,
    'Updating sibling Render PDF panes in newNoteForm must follow with saveLayout()',
  );
  assert.match(
    submitSlice,
    /!opened\?\(transaction\.existing\?'“'\+transaction\.note\.title\+'” already exists in '/,
    'When existing non-PDF note cannot open due to pane limit, toast must not falsely say Saved',
  );
});

// ============================================================================
// 88.4 (L-14) — newBeamerNote MAX_NOTES & save rollback + workspace null guards
// ============================================================================

test('88.4 (L-14): newBeamerNote enforces MAX_NOTES and rolls back failed saves; workspace.mjs guards all null deckNote/newBeamerNote callers', () => {
  // 1. MAX_NOTES limit blocks creation without mutating notes or invoking save()
  let saveCalls = 0;
  const errors = [];
  const fullNotes = Array.from({length: MAX_NOTES}, (_, i) => ({id: `n-${i}`, title: `N${i}`, source: ''}));
  const fullStore = {
    current: {notes: fullNotes, settings: {}},
    save() { saveCalls++; return true; },
    notify() {},
  };
  const blocked = newBeamerNote(fullStore, 'Overflow Deck', {onError: msg => errors.push(msg)});
  assert.equal(blocked, null, 'newBeamerNote must return null at MAX_NOTES');
  assert.equal(fullStore.current.notes.length, MAX_NOTES);
  assert.equal(saveCalls, 0, 'store.save must not be called when already at MAX_NOTES');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /10,000/);

  // 2. Failed store.save() === false rolls back notes, notifies subscribers, and reports error
  const rollbackEvents = [];
  const rollbackErrors = [];
  const failStore = {
    error: 'Disk full while saving vault.',
    current: {notes: [{id: 'keep-1', title: 'Existing', source: ''}], settings: {}},
    save() { return false; },
    notify(origin) { rollbackEvents.push(origin); },
  };
  const failed = newBeamerNote(failStore, 'Failed Deck', {onError: msg => rollbackErrors.push(msg)});
  assert.equal(failed, null, 'newBeamerNote must return null when store.save returns false');
  assert.deepEqual(failStore.current.notes.map(n => n.id), ['keep-1'], 'failed save must roll back pushed note');
  assert.deepEqual(rollbackEvents, ['beamer-create-rollback']);
  assert.deepEqual(rollbackErrors, ['Disk full while saving vault.']);

  // 3. Successful save (true or legacy undefined mock) creates isolated deck cleanly
  const okStore = {current: {notes: [], settings: {}}, save() { return true; }, notify() {}};
  const created = newBeamerNote(okStore, 'Algebra Seminar');
  assert.ok(created && created.kind === 'beamer' && created.preamble === '');
  assert.equal(okStore.current.notes.length, 1);

  const undefSaveStore = {current: {notes: [], settings: {}}, save() {}};
  const createdUndef = newBeamerNote(undefSaveStore, 'Legacy Mock');
  assert.ok(createdUndef && createdUndef.kind === 'beamer');

  // 4. All 6 workspace.mjs call sites safely handle null deckNote / newBeamerNote
  const ws = readAsset('workspace.mjs');
  assert.match(ws, /function deckNote\(id\)\{[^\n]*newBeamerNote\(store,'Untitled presentation',\{onError:toast\}\);\}/);
  assert.match(ws, /if\(workspaceMode==='beamer'\)\{const note=deckNote\(\);return \{orientation:'horizontal',panes:note\?\[\{id:uid\(\),type:'beamer-editor',noteId:note\.id/);
  assert.match(ws, /if\(type==='beamer-editor'\|\|type==='beamer-slides'\)\{\s*const note=deckNote\(pane\.state\.noteId\);\s*if\(!note\)\{setType\(pane,'graph'\);return;\}/);
  assert.match(ws, /\$\('add-note-pane'\)\.onclick=\(\)=>\{if\(workspaceMode==='beamer'\)\{const deck=deckNote\(\);if\(!deck\)return;addPane\('beamer-editor',deck\.id\);return;\}/);
  assert.match(ws, /const targetNoteId=workspaceMode==='beamer'\?deckNote\(\)\?\.id:[\s\S]{0,160}if\(workspaceMode==='beamer'&&!targetNoteId\)return;/);
  assert.match(ws, /const note=newBeamerNote\(store,'Untitled presentation',\{onError:toast\}\);if\(note\)selectDeck\(note\.id\);/);
});

// ============================================================================
// 88.5 (L-15) — layout.mjs full-document branch emits packageOptionPreamble before amsthmLine
// ============================================================================

test('88.5 (L-15): makeNoteDocument full-document branch emits PassOptionsToPackage before amsthmLine across all compilers without mutating untouched docs', () => {
  const fullDocWithTheorem = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\begin{theorem}',
    'Every finite integral domain is a field.',
    '\\end{theorem}',
    '\\end{document}',
    '',
  ].join('\n');

  // 1. extraPreamble passing [fleqn]{amsmath} & [centercolon]{mathtools} must precede amsthmLine on all 4 compilers
  for (const compiler of ['pdflatex', 'xelatex', 'lualatex', 'texyon']) {
    const out = makeNoteDocument(fullDocWithTheorem, {
      extraPreamble: '\\usepackage[fleqn]{amsmath}\n\\usepackage[centercolon]{mathtools}\n% \\usepackage[ignored]{amssymb}',
      compiler,
    });
    const idxPassAms = out.indexOf('\\PassOptionsToPackage{fleqn}{amsmath}');
    const idxPassMath = out.indexOf('\\PassOptionsToPackage{centercolon}{mathtools}');
    const idxAmsthmLine = out.indexOf('\\usepackage{amsmath,amssymb,amsthm');
    const idxExtra = out.indexOf('\\usepackage[fleqn]{amsmath}');
    assert.ok(idxPassAms > 0, `${compiler}: PassOptionsToPackage for amsmath missing`);
    assert.ok(idxPassMath > 0, `${compiler}: PassOptionsToPackage for mathtools missing`);
    assert.ok(idxAmsthmLine > idxPassAms && idxAmsthmLine > idxPassMath,
      `${compiler}: PassOptionsToPackage must precede injected amsthmLine`);
    assert.ok(idxExtra > idxAmsthmLine, `${compiler}: extraPreamble follows amsthmLine`);
    assert.equal(out.includes('\\PassOptionsToPackage{ignored}'), false, `${compiler}: commented package options must not be passed`);
  }

  // 2. Hoisted body \usepackage[tbtags]{amsmath} also emits PassOptionsToPackage before amsthmLine
  const fullDocWithHoistedPkg = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\usepackage[tbtags]{amsmath}',
    '\\begin{theorem}',
    'Hoisted package option test.',
    '\\end{theorem}',
    '\\end{document}',
    '',
  ].join('\n');
  const outHoisted = makeNoteDocument(fullDocWithHoistedPkg, {compiler: 'pdflatex'});
  const idxPassTb = outHoisted.indexOf('\\PassOptionsToPackage{tbtags}{amsmath}');
  const idxAmsthm = outHoisted.indexOf('\\usepackage{amsmath,amssymb,amsthm,mathtools}');
  assert.ok(idxPassTb > 0 && idxAmsthm > idxPassTb, 'hoisted body package options must precede amsthmLine');

  // 3. Untouched full document (no needsAmsthm) stays 100% byte-identical
  const plainFullDoc = '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nHello.\n\\end{document}\n';
  assert.equal(makeNoteDocument(plainFullDoc, {compiler: 'pdflatex'}), plainFullDoc);
});

// ============================================================================
// 88.6 (L-16) — craft-select.mjs ARIA activedescendant host & Space selection
// ============================================================================

test('88.6 (L-16): non-searchable CraftSelect sets aria-activedescendant on focused viewport and selects active option on Space while searchable keeps Space for filtering', () => {
  const {doc} = createMockDom();

  // A. Non-searchable CraftSelect (e.g. pane-type-select)
  const changes = [];
  const cs = createCraftSelect({
    doc,
    className: 'pane-type-select',
    ariaLabel: 'Pane type',
    searchable: false,
    options: [
      {value: 'note', label: 'Note'},
      {value: 'render-editor', label: 'Render'},
      {value: 'graph', label: 'Graph'},
      {value: 'drawing', label: 'Drawing'},
    ],
    onChange: ev => changes.push(ev),
  });
  doc.body.append(cs.element);
  cs.open();

  const viewport = cs.popover.querySelector('.cs-viewport');
  assert.equal(viewport.getAttribute('role'), 'listbox');
  assert.equal(doc.activeElement, viewport, 'non-searchable select focuses viewport');
  assert.equal(cs.element.getAttribute('aria-activedescendant'), null, 'unfocused trigger must NOT hold aria-activedescendant');
  const initialActiveId = viewport.getAttribute('aria-activedescendant');
  assert.ok(initialActiveId && initialActiveId.endsWith('-opt-0'), `expected viewport aria-activedescendant ending in -opt-0, got ${initialActiveId}`);

  // ArrowDown updates aria-activedescendant on viewport
  viewport.dispatchEvent({type: 'keydown', key: 'ArrowDown'});
  assert.ok(viewport.getAttribute('aria-activedescendant')?.endsWith('-opt-1'));
  assert.equal(cs.element.getAttribute('aria-activedescendant'), null);

  // Space selects active option ('render-editor'), prevents default, closes, restores focus to trigger
  const spaceEv = {type: 'keydown', key: ' ', target: viewport};
  viewport.dispatchEvent(spaceEv);
  assert.equal(spaceEv.defaultPrevented, true, 'Space on non-searchable listbox must preventDefault');
  assert.equal(spaceEv.propagationStopped, true);
  assert.equal(cs.isOpen(), false);
  assert.equal(cs.value, 'render-editor');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].isTrusted, true);
  assert.equal(changes[0].value, 'render-editor');
  assert.equal(doc.activeElement, cs.element, 'focus restored to trigger after Space select');
  assert.equal(viewport.getAttribute('aria-activedescendant'), null, 'close() clears aria-activedescendant from viewport');

  // Reopen: printable type-ahead ('g') still works, then Space confirms 'graph'
  cs.open();
  viewport.dispatchEvent({type: 'keydown', key: 'g', target: viewport});
  assert.ok(viewport.getAttribute('aria-activedescendant')?.endsWith('-opt-2'));
  viewport.dispatchEvent({type: 'keydown', key: ' ', target: viewport});
  assert.equal(cs.value, 'graph');
  assert.equal(changes.length, 2);
  cs.destroy();

  // B. Searchable CraftSelect keeps aria-activedescendant on searchInput and lets Space type into searchInput
  const searchChanges = [];
  const csSearch = createCraftSelect({
    doc,
    className: 'pane-note-select',
    ariaLabel: 'Note in this pane',
    searchable: true,
    options: [
      {value: 'n1', label: 'Real Analysis'},
      {value: 'n2', label: 'Linear Algebra'},
    ],
    onChange: ev => searchChanges.push(ev),
  });
  doc.body.append(csSearch.element);
  csSearch.open();
  const searchInput = csSearch.popover.querySelector('.cs-search-input');
  const searchViewport = csSearch.popover.querySelector('.cs-viewport');
  assert.equal(doc.activeElement, searchInput);
  assert.ok(searchInput.getAttribute('aria-activedescendant')?.endsWith('-opt-0'));
  assert.equal(searchViewport.getAttribute('aria-activedescendant'), null);
  assert.equal(csSearch.element.getAttribute('aria-activedescendant'), null);

  const searchSpace = {type: 'keydown', key: ' ', target: searchInput};
  searchInput.dispatchEvent(searchSpace);
  assert.equal(searchSpace.defaultPrevented, undefined, 'Space inside searchInput must not be intercepted');
  assert.equal(csSearch.isOpen(), true, 'Space inside searchInput must not close searchable popover');
  assert.equal(searchChanges.length, 0);
  csSearch.destroy();
});

// ============================================================================
// 88.7 (L-17) — ui-craft.css hover/active feedback on PDF appearance reset
// ============================================================================

test('88.7 (L-17): ui-craft.css adds theme-derived (0,3,2) hover & active feedback for .pdf-appearance-actions .button with zero hex and v58 intact', () => {
  const craftCss = readAsset('ui-craft.css');
  const craftNoComments = stripCssComments(craftCss);

  assert.match(
    craftCss,
    /html:root body :where\(\.pdf-appearance-actions\) \.button:hover:not\(:where\(:disabled,\s*\.apply-layout\)\)\s*\{[^}]*background-color:\s*var\(--craft-hover-accent\);[^}]*border-color:\s*var\(--craft-border-hover\);[^}]*color:\s*var\(--teal\);/,
  );
  assert.match(
    craftCss,
    /html:root body :where\(\.pdf-appearance-actions\) \.button:active:not\(:where\(:disabled,\s*\.apply-layout\)\)\s*\{[^}]*background-color:\s*var\(--craft-active-accent\);[^}]*border-color:\s*var\(--craft-border-active\);[^}]*color:\s*var\(--teal\);/,
  );
  assert.doesNotMatch(craftNoComments, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css must keep zero hardcoded hex');
  assert.doesNotMatch(craftNoComments, /transition\s*:[^;{}]*\ball\b/i, 'ui-craft.css must never use transition: all');
  assert.match(craftCss, /html:root body :where\(\.modal,\s*dialog,\s*\.packages-panel\)\s*:is\(\.button,\s*\.iw-button\):hover:not\(:where\(/);
});

// ============================================================================
// 88.8 (L-18) — language-tools.css removes !important from font-size
// ============================================================================

test('88.8 (L-18): language-tools.css omits !important on [data-language-open] font-size so narrow-pane @container shrink applies', () => {
  const langCss = readAsset('language-tools.css');
  const hoverCss = readAsset('toolbar-hover-menus.css');

  assert.match(
    langCss,
    /\.formula-tools \[data-language-open\]\{font-family:var\(--ui-font,Arial,Helvetica,sans-serif\)!important;font-size:calc\(11px \* var\(--ui-scale,1\)\);height:26px;min-height:26px\}/,
  );
  assert.doesNotMatch(langCss, /font-size:[^;}]*!important/i, 'language-tools.css must not lock font-size with !important');
  assert.match(hoverCss, /@container\s*\(max-width:\s*760px\)\s*\{[\s\S]*?\[data-language-open\][\s\S]*?font-size:\s*calc\(10\.5px \* var\(--ui-scale,\s*1\)\);/);
});

// ============================================================================
// 88.9 (L-19) — packages.css custom-theme parity preserves hover ink & compiler asset pills
// ============================================================================

test('88.9 (L-19): packages.css restores hover ink & .compiler-asset-actions .button rest/hover/active under data-theme-colors="custom" without breaking v32/v51/v58', () => {
  const packagesCss = readAsset('packages.css');
  const appearCss = readAsset('appearance.css');

  // Locked contract rules preserved verbatim
  assert.match(packagesCss, /\.packages-panel \.button,\.style-files-actions \.button\{/);
  assert.match(appearCss, /:root\[data-theme-colors="custom"\] :is\(\.button,\.icon-button,:where\(/);

  // packages.css:15 custom-theme parity restores teal hover ink over appearance.css:18 (0,3,0)
  assert.match(
    packagesCss,
    /\.packages-panel \.button:hover:not\(:disabled\),\.style-files-actions \.button:hover:not\(:disabled\),:root\[data-theme-colors="custom"\] :is\(\.packages-panel,\.style-files-actions\) \.button:hover:not\(:disabled\)\{border-color:var\(--craft-border-hover,var\(--teal,#326e61\)\);color:var\(--teal,#326e61\)\}/,
  );

  // packages.css:56-58 custom-theme parity restores paper pill background + hover/active states
  assert.match(
    packagesCss,
    /\.compiler-asset-actions \.button,:root\[data-theme-colors="custom"\] \.compiler-asset-actions \.button\{[^}]*background:var\(--paper\);/,
  );
  assert.match(
    packagesCss,
    /\.compiler-asset-actions \.button:hover:not\(:disabled\),:root\[data-theme-colors="custom"\] \.compiler-asset-actions \.button:hover:not\(:disabled\)\{[^}]*color:var\(--teal\)\}/,
  );
  assert.match(
    packagesCss,
    /\.compiler-asset-actions \.button:active:not\(:disabled\),:root\[data-theme-colors="custom"\] \.compiler-asset-actions \.button:active:not\(:disabled\)\{[^}]*color:var\(--teal\)\}/,
  );
  assert.doesNotMatch(stripCssComments(packagesCss), /transition\s*:[^;{}]*\ball\b/i);
});

// ============================================================================
// 88.10 (L-20) — embed.css replaces hardcoded cool-blue rgba() with theme tokens
// ============================================================================

test('88.10 (L-20): embed.css replaces hardcoded cool-blue rgba() on .embed-results and .embed-selection-picker with theme-derived craft tokens', () => {
  const embedCss = readAsset('embed.css');

  assert.doesNotMatch(embedCss, /rgba\(\s*90\s*,\s*116\s*,\s*181/);
  assert.doesNotMatch(embedCss, /\.embed-selection-picker\{[^}]*rgba\(\s*116\s*,\s*132\s*,\s*169/);
  assert.match(embedCss, /\.embed-results button:hover\{background:var\(--craft-hover-accent,color-mix\(in srgb,var\(--teal,#526bbc\) 10%,transparent\)\)\}/);
  assert.match(embedCss, /\.embed-results \[aria-selected=true\]\{background:var\(--craft-active-accent,color-mix\(in srgb,var\(--teal,#526bbc\) 15%,transparent\)\)\}/);
  assert.match(embedCss, /\.embed-selection-picker\{[^}]*background:var\(--craft-surface-recessed,color-mix\(in srgb,var\(--ink,#2a212c\) 5%,transparent\)\)/);
  assert.doesNotMatch(stripCssComments(embedCss), /transition\s*:[^;{}]*\ball\b/i);
});
