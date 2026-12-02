import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';

import {createEditorGutters} from '../app/src/main/assets/editor-gutters.mjs';
import {commandCompletions, createEditorTools, readClipboardItems} from '../app/src/main/assets/editor-tools.mjs';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {DEFAULT_LATEX_SUITE_SNIPPETS} from '../app/src/main/assets/latex-suite.mjs';
import {normalizeDocumentIdentity, documentIdentityPreamble, documentIdentityPreambleSpans, stripDocumentIdentityPreamble} from '../app/src/main/assets/document-identity.mjs';
import {createDocumentIdentityUI} from '../app/src/main/assets/document-identity-ui.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {proseWords} from '../app/src/main/assets/language-core.mjs';
import {createShortcutManager} from '../app/src/main/assets/shortcut-manager.mjs';
import {inferredUsedPackages, inferredPackagePreamble} from '../app/src/main/assets/package-preamble.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';

const require = createRequire(import.meta.url);
const {formatManagedNoteTex} = require('../desktop/vault-store.cjs');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

class NodeTeXWorker {
  constructor(url) {
    this.thread = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      {eval: true, workerData: fileURLToPath(url)}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { this.thread.terminate(); }
}

async function compileWithWasm(tex) {
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const engine = new AxiomTeXEngine({timeoutMs: 20000});
  try {
    return await engine.compile(tex);
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
}

function createEditorSession(initial = '', {latexSuite = true, caret = initial.length} = {}) {
  let value = initial;
  let selStart = caret;
  let selEnd = caret;
  const assist = createEditorAssist({latexSuite});
  assist.reset(value);
  return {
    get value() { return value; },
    get caret() { return selEnd; },
    get selection() { return {start: selStart, end: selEnd}; },
    select(start, end = start) { selStart = start; selEnd = end; return this; },
    action(act) {
      const range = {start: selStart, end: selEnd};
      const plan = assist.edit(value, range, act);
      if (plan) {
        if (!plan.navigationOnly) value = value.slice(0, plan.range.start) + plan.text + value.slice(plan.range.end);
        selStart = plan.range.start + plan.selectionStart;
        selEnd = plan.range.start + plan.selectionEnd;
      } else if (act.type === 'insertText') {
        value = value.slice(0, selStart) + act.text + value.slice(selEnd);
        selStart += act.text.length; selEnd = selStart;
        assist.sync(value);
      }
      return this;
    },
    type(text) { for (const ch of text) this.action({type: 'insertText', text: ch}); return this; },
    tab(outdent = false) { return this.action({type: 'tab', outdent}); },
  };
}

function createMiniDOM({scale = 1} = {}) {
  const storage = new Map();
  let rafQueue = [];
  let rafId = 0;
  let rafCount = 0;
  const observers = [];

  class MiniStyle {
    constructor(el) { this._el = el; this._map = new Map(); }
    setProperty(k, v) {
      this._map.set(k, String(v));
      this._el._syncStyleAttr();
    }
    getPropertyValue(k) { return this._map.get(k) || ''; }
    removeProperty(k) { this._map.delete(k); this._el._syncStyleAttr(); }
    get top() { return this._map.get('top') || ''; }
    set top(v) { this.setProperty('top', v); }
    get left() { return this._map.get('left') || ''; }
    set left(v) { this.setProperty('left', v); }
    get width() { return this._map.get('width') || ''; }
    set width(v) { this.setProperty('width', v); }
    get height() { return this._map.get('height') || ''; }
    set height(v) { this.setProperty('height', v); }
    get transform() { return this._map.get('transform') || ''; }
    set transform(v) { this.setProperty('transform', v); }
    get color() { return this._map.get('color') || ''; }
    set color(v) { this.setProperty('color', v); }
    get background() { return this._map.get('background') || ''; }
    set background(v) { this.setProperty('background', v); }
    get opacity() { return this._map.get('opacity') || ''; }
    set opacity(v) { this.setProperty('opacity', v); }
    get fontFamily() { return this._map.get('font-family') || ''; }
    set fontFamily(v) { this.setProperty('font-family', v); }
    get fontSize() { return this._map.get('font-size') || ''; }
    set fontSize(v) { this.setProperty('font-size', v); }
    get maxHeight() { return this._map.get('max-height') || ''; }
    set maxHeight(v) { this.setProperty('max-height', v); }
  }

  class MiniNode {
    constructor(nodeType, ownerDocument) {
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.parentElement = null;
      this.childNodes = [];
    }
    get children() { return this.childNodes.filter(c => c.nodeType === 1); }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
  }

  class MiniText extends MiniNode {
    constructor(data, ownerDocument) { super(3, ownerDocument); this.data = String(data); }
    get textContent() { return this.data; }
    set textContent(v) { this.data = String(v); }
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument);
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.attributes = new Map();
      this.dataset = {};
      this.listeners = new Map();
      this._classes = new Set();
      this.style = new MiniStyle(this);
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.value = '';
      this.checked = false;
      this.type = '';
      this.title = '';
      this.id = '';
      this.offsetWidth = 400;
      this.offsetHeight = 300;
      this.offsetTop = 0;
      this.offsetLeft = 0;
      this.clientWidth = 400;
      this.clientHeight = 300;
      this.clientTop = 0;
      this.clientLeft = 0;
      this.scrollTop = 0;
      this.scrollLeft = 0;
      this._popoverOpen = false;
      this._rect = null;
      this.classList = {
        add: (...names) => { names.forEach(n => n && this._classes.add(n)); },
        remove: (...names) => { names.forEach(n => this._classes.delete(n)); },
        contains: n => this._classes.has(n),
        toggle: (n, f) => { const on = f === undefined ? !this._classes.has(n) : !!f; if (on) this._classes.add(n); else this._classes.delete(n); return on; },
      };
    }
    get className() { return [...this._classes].join(' '); }
    set className(v) { this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get innerHTML() { return this._html || ''; }
    set innerHTML(v) {
      this._html = String(v || '');
      this.childNodes = [];
      const stack = [this];
      const re = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>/g;
      const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
      let m;
      while ((m = re.exec(this._html))) {
        const [, closing, tag, attrStr] = m;
        if (closing) { if (stack.length > 1) stack.pop(); continue; }
        const el = new MiniElement(tag, this.ownerDocument);
        const attrRe = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
        let am;
        while ((am = attrRe.exec(attrStr))) {
          const [, k, val = ''] = am;
          if (k === 'class') el.className = val;
          else if (k === 'id') el.id = val;
          else if (k === 'type') el.type = val;
          else if (k === 'hidden') el.hidden = true;
          else if (k.startsWith('data-')) {
            const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
            el.dataset[camel] = val;
            el.attributes.set(k, val);
          } else el.attributes.set(k, val);
        }
        stack[stack.length - 1].append(el);
        if (!voidTags.has(tag.toLowerCase()) && !attrStr.trim().endsWith('/')) stack.push(el);
      }
    }
    get textContent() { return this._text ?? this.childNodes.map(c => c.textContent).join(''); }
    set textContent(v) { this._text = String(v); this.childNodes = []; }
    _syncStyleAttr() {
      const cssText = [...this.style._map.entries()].map(([k, v]) => `${k}:${v}`).join(';');
      this.attributes.set('style', cssText);
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.nodeType === 11) { this.append(...n.childNodes); n.childNodes = []; continue; }
        const child = typeof n === 'string' ? new MiniText(n, this.ownerDocument) : n;
        if (child.parentNode) child.parentNode.childNodes = child.parentNode.childNodes.filter(c => c !== child);
        child.parentNode = this;
        child.parentElement = this;
        this.childNodes.push(child);
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        const child = typeof n === 'string' ? new MiniText(n, this.ownerDocument) : n;
        child.parentNode = this; child.parentElement = this;
        this.childNodes.unshift(child);
      }
    }
    replaceChildren(...nodes) { this.childNodes = []; this._text = undefined; this.append(...nodes); }
    after(...nodes) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].parentNode = this.parentNode; nodes[i].parentElement = this.parentNode;
      }
      this.parentNode.childNodes.splice(idx + 1, 0, ...nodes);
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.childNodes = this.parentNode.childNodes.filter(c => c !== this);
        this.parentNode = null; this.parentElement = null;
      }
    }
    matches(sel) {
      if (sel === ':popover-open') return this._popoverOpen;
      if (sel.includes(':not([readonly])')) {
        const base = sel.replace(':not([readonly])', '').trim();
        return !this.hasAttribute('readonly') && (!base || this.matches(base));
      }
      if (sel.startsWith('.')) return this._classes.has(sel.slice(1));
      if (sel.startsWith('[')) {
        const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(sel);
        if (m) return m[2] !== undefined ? this.getAttribute(m[1]) === m[2] : this.hasAttribute(m[1]);
      }
      return sel.split(',').some(part => part.trim().toUpperCase() === this.tagName);
    }
    closest(sel) {
      let cur = this;
      while (cur) { if (cur.nodeType === 1 && cur.matches(sel)) return cur; cur = cur.parentElement; }
      return null;
    }
    showPopover() { this._popoverOpen = true; this.dispatchEvent({type: 'toggle'}); }
    hidePopover() { this._popoverOpen = false; this.dispatchEvent({type: 'toggle'}); }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent({type: 'close'}); }
    focus() { this.ownerDocument.activeElement = this; }
    select() {}
    scrollIntoView() {}
    getBoundingClientRect() {
      if (this._rect) return this._rect;
      return {top: 100, left: 50, right: 50 + this.offsetWidth * scale, bottom: 100 + this.offsetHeight * scale, width: this.offsetWidth * scale, height: this.offsetHeight * scale};
    }
    getClientRects() { return [this.getBoundingClientRect()]; }
    addEventListener(type, fn, opts = {}) {
      if (opts?.signal?.aborted) return;
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
      opts?.signal?.addEventListener('abort', () => {
        this.listeners.set(type, (this.listeners.get(type) || []).filter(f => f !== fn));
      }, {once: true});
    }
    dispatchEvent(event) {
      const e = {
        type: event.type,
        target: event.target || this,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
        stopImmediatePropagation() {},
        ...event,
      };
      let cur = this;
      while (cur) {
        for (const fn of [...(cur.listeners?.get(e.type) || [])]) fn(e);
        cur = cur.parentNode;
      }
      return !e.defaultPrevented;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const c of node.children || []) {
          if (sel.split(',').some(s => c.matches(s.trim()))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const winListeners = new Map();
  const win = {
    innerWidth: 1200,
    innerHeight: 800,
    localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v))},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    ResizeObserver: class ResizeObserver { observe() {} disconnect() {} },
    MutationObserver: class MutationObserver {
      constructor(cb) { this.cb = cb; observers.push(this); }
      observe() {}
      disconnect() {}
    },
    getComputedStyle: () => ({lineHeight: '24px', fontSize: '16px', paddingTop: '20px', paddingLeft: '50px'}),
    requestAnimationFrame(fn) { rafCount++; const id = ++rafId; rafQueue.push({id, fn}); return id; },
    cancelAnimationFrame(id) { rafQueue = rafQueue.filter(r => r.id !== id); },
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: id => clearTimeout(id),
    addEventListener(type, fn, opts = {}) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      opts?.signal?.addEventListener('abort', () => {
        winListeners.set(type, (winListeners.get(type) || []).filter(f => f !== fn));
      }, {once: true});
    },
    dispatchEvent(e) { for (const fn of [...(winListeners.get(e.type) || [])]) fn(e); },
  };

  const doc = {
    defaultView: win,
    activeElement: null,
    head: null,
    body: null,
    listeners: new Map(),
    createElement: tag => new MiniElement(tag, doc),
    createTextNode: data => new MiniText(data, doc),
    createDocumentFragment: () => ({nodeType: 11, childNodes: [], append(...items) { this.childNodes.push(...items); }}),
    createRange() {
      return {
        _node: null, _start: 0, _end: 0,
        setStart(n, o) { this._node = n; this._start = o; },
        setEnd(n, o) { this._node = n; this._end = o; },
        collapse() { this._end = this._start; },
        getClientRects() { return this._node?._rectsFor ? this._node._rectsFor(this._start, this._end) : []; },
      };
    },
    addEventListener(type, fn, opts = {}) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
      opts?.signal?.addEventListener('abort', () => {
        this.listeners.set(type, (this.listeners.get(type) || []).filter(f => f !== fn));
      }, {once: true});
    },
    dispatchEvent(e) { for (const fn of [...(this.listeners.get(e.type) || [])]) fn(e); },
    querySelector(sel) { return doc.head.querySelector(sel) || doc.body.querySelector(sel); },
  };
  doc.head = new MiniElement('head', doc);
  doc.body = new MiniElement('body', doc);

  return {
    win, doc, observers,
    flushRaf() { const q = rafQueue; rafQueue = []; for (const r of q) r.fn(); },
    get rafCount() { return rafCount; },
  };
}

// ============================================================================
// 3.1: Editor Gutters Zoom Coordinate Parity & Self-Mutation Guard
// ============================================================================

test('3.1: editor-gutters normalizes Live coordinates under CSS transform scale and ignores its own --line-indent style mutation', () => {
  const scale = 1.5;
  const dom = createMiniDOM({scale});
  const host = dom.doc.createElement('div');
  const viewport = dom.doc.createElement('div');
  const sourceEl = dom.doc.createElement('textarea');
  sourceEl.hidden = true;
  const liveEl = dom.doc.createElement('div');
  const lineSpan = dom.doc.createElement('span');
  lineSpan.className = 'live-indent-line';
  const textNode = dom.doc.createTextNode('  indented\nsecond');
  lineSpan.append(textNode);
  liveEl.append(lineSpan);
  viewport.append(sourceEl, liveEl);
  host.append(viewport);
  dom.doc.body.append(host);

  // Viewport & LiveElement at screen (50, 100), scale = 1.5
  const vpRect = {top: 100, left: 50, right: 650, bottom: 550, width: 600, height: 450};
  viewport._rect = vpRect;
  liveEl._rect = vpRect;
  // Span sits at local left=50, top=20 -> screen left=50+50*1.5=125, top=100+20*1.5=130, height=24*1.5=36
  lineSpan._rect = {top: 130, left: 125, right: 350, bottom: 166, width: 225, height: 36};
  textNode._rectsFor = (start) => {
    if (start >= 11) {
      // Line 2 at local top=44 (screen 100 + 44*1.5 = 166)
      return [{top: 166, bottom: 202, left: 125, right: 140, width: 15, height: 36}];
    }
    if (start === 2) {
      // First non-space char at local left = 50 + 16 = 66 (screen 50 + 66*1.5 = 149)
      return [{top: 130, bottom: 166, left: 149, right: 164, width: 15, height: 36}];
    }
    // Line 1 start at local top=20, left=50 (screen top=130, left=125)
    return [{top: 130, bottom: 166, left: 125, right: 137, width: 12, height: 36}];
  };

  const gutters = createEditorGutters({
    sourceElement: sourceEl,
    liveEditor: {el: liveEl, source: '  indented\nsecond', selection: () => ({start: 0, end: 0})},
    viewport,
    getSource: () => '  indented\nsecond',
    getMode: () => 'live',
  });

  dom.flushRaf();
  const layer = host.querySelector('.editor-gutter-overlay');
  assert.ok(layer);
  const numbers = layer.querySelectorAll('.editor-gutter-number');
  assert.equal(numbers.length, 2);
  // Local CSS px (20px & 44px), NOT un-divided 30px & 66px!
  assert.equal(numbers[0].style.top, '20px');
  assert.equal(numbers[1].style.top, '44px');

  const guides = layer.querySelectorAll('.editor-indent-guide');
  assert.equal(guides.length, 1);
  // Local x = (149 - 50) / 1.5 + 0 = 66 -> style.left = 65px (NOT 98px!)
  assert.equal(guides[0].style.left, '65px');
  assert.equal(lineSpan.style.getPropertyValue('--line-indent'), '16.00px');

  // Delivering the MutationObserver record caused by our own --line-indent write must NOT trigger another rAF!
  const rafsAfterDraw = dom.rafCount;
  const observer = dom.observers[0];
  observer.cb([{type: 'attributes', attributeName: 'style', target: lineSpan}]);
  assert.equal(dom.rafCount, rafsAfterDraw, 'Own --line-indent write must not re-schedule rAF');

  // An external style mutation on lineSpan MUST still schedule a refresh
  lineSpan.style.setProperty('color', 'red');
  observer.cb([{type: 'attributes', attributeName: 'style', target: lineSpan}]);
  assert.equal(dom.rafCount, rafsAfterDraw + 1, 'External style mutation must trigger refresh');

  gutters.destroy();
});

// ============================================================================
// 3.2 & 3.4: Expression Clipboard Markup, Autocomplete Duplicate }, & Scoped Copy/Cut
// ============================================================================

test('3.2 & 3.4b: expression clipboard renders .editor-clipboard-main/.editor-clipboard-code and copy/cut ignores non-editor inputs', () => {
  const dom = createMiniDOM();
  const pane = dom.doc.createElement('div');
  const toolbarMount = dom.doc.createElement('div');
  const editorEl = dom.doc.createElement('textarea');
  pane.append(toolbarMount, editorEl);
  dom.doc.body.append(pane);

  let currentSource = 'Selected $E = mc^2$ formula';
  let currentSel = {start: 9, end: 19}; // "$E = mc^2$"
  const replaced = [];

  const tools = createEditorTools({
    element: pane,
    mount: toolbarMount,
    adapter: {
      getElement: () => editorEl,
      getSource: () => currentSource,
      getSelection: () => currentSel,
      replaceRange: (range, text) => { replaced.push({range, text}); return true; },
      revealRange: () => {},
      focus: () => {},
    },
  });

  // 3.4b: Copy/cut fired from Find input must NOT save editor's selection into clipboard
  const findInput = pane.querySelector('.editor-find-query');
  assert.ok(findInput);
  const beforeCount = readClipboardItems(dom.win).length;
  findInput.dispatchEvent({type: 'copy'});
  findInput.dispatchEvent({type: 'cut'});
  assert.equal(readClipboardItems(dom.win).length, beforeCount, 'Copy/cut in Find input must not capture editor selection');
  assert.equal(readClipboardItems(dom.win).some(i => i.text === '$E = mc^2$'), false);

  // Copy fired from editorEl itself MUST save "$E = mc^2$"
  editorEl.dispatchEvent({type: 'copy'});
  assert.equal(readClipboardItems(dom.win).some(i => i.text === '$E = mc^2$'), true);

  // 3.2: Clipboard rows render .editor-clipboard-main > (.editor-clipboard-label + .editor-clipboard-code)
  tools.openClipboard();
  const rows = pane.querySelectorAll('.editor-clipboard-item');
  const row = rows.find(r => r.querySelector('.editor-clipboard-code')?.textContent === '$E = mc^2$');
  assert.ok(row, 'Must render row for saved "$E = mc^2$"');
  const mainBtn = row.querySelector('.editor-clipboard-main');
  assert.ok(mainBtn, 'Row must wrap label and code in .editor-clipboard-main');
  assert.equal(mainBtn.tagName, 'BUTTON');
  assert.ok(mainBtn.querySelector('.editor-clipboard-label'), 'Main button must contain .editor-clipboard-label');
  const codeEl = mainBtn.querySelector('.editor-clipboard-code');
  assert.ok(codeEl, 'Main button must contain .editor-clipboard-code');
  assert.equal(codeEl.textContent, '$E = mc^2$');

  // Clicking .editor-clipboard-main inserts the saved expression
  mainBtn.dispatchEvent({type: 'click'});
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].text, '$E = mc^2$');

  // CSS enforces flex truncation with higher specificity than .editor-clipboard-panel button
  const css = fs.readFileSync(path.join(ASSETS, 'editor-tools.css'), 'utf8');
  assert.match(css, /\.editor-clipboard-list\{[^}]*overflow-x:hidden/);
  assert.match(css, /\.editor-clipboard-panel button\.editor-clipboard-main\{[^}]*flex:1 1 0[^}]*min-width:0[^}]*overflow:hidden/);
  assert.match(css, /\.editor-clipboard-item \.editor-clipboard-label\{[^}]*display:block;width:100%;max-width:100%/);
  assert.match(css, /\.editor-clipboard-code\{[^}]*display:block;width:100%;max-width:100%/);

  tools.destroy();
});

test('3.4a: autocomplete inside \\eqref{foo } or \\begin{align } consumes whitespace before } without duplicating }', () => {
  // \eqref with trailing space before }
  const eqSrc = '\\begin{equation}\\label{eq:one}x=1\\end{equation}\n\\eqref{eq:o }';
  const eqCursor = eqSrc.lastIndexOf('eq:o') + 4;
  const eqItem = commandCompletions(eqSrc, {start: eqCursor, end: eqCursor}).find(i => i.name === 'eq:one');
  assert.ok(eqItem);
  assert.equal(
    eqSrc.slice(0, eqItem.range.start) + eqItem.text + eqSrc.slice(eqItem.range.end),
    '\\begin{equation}\\label{eq:one}x=1\\end{equation}\n\\eqref{eq:one}'
  );

  // \ref with tab + space before }
  const refSrc = '\\label{thm:main}\n\\ref{thm:m\t }';
  const refCursor = refSrc.lastIndexOf('thm:m') + 5;
  const refItem = commandCompletions(refSrc, {start: refCursor, end: refCursor}).find(i => i.name === 'thm:main');
  assert.ok(refItem);
  assert.equal(
    refSrc.slice(0, refItem.range.start) + refItem.text + refSrc.slice(refItem.range.end),
    '\\label{thm:main}\n\\ref{thm:main}'
  );

  // \begin{al } and \end{al  }
  for (const dir of ['begin', 'end']) {
    const envSrc = `\\${dir}{al  }`;
    const envCursor = envSrc.indexOf('al') + 2;
    const envItem = commandCompletions(envSrc, {start: envCursor, end: envCursor}).find(i => i.name === 'align');
    assert.ok(envItem);
    assert.equal(envSrc.slice(0, envItem.range.start) + envItem.text + envSrc.slice(envItem.range.end), `\\${dir}{align}`);
  }

  // Unclosed \begin{al   (no closing }) preserves trailing spaces
  const openSrc = '\\begin{al   ';
  const openItem = commandCompletions(openSrc, {start: 9, end: 9}).find(i => i.name === 'align');
  assert.ok(openItem);
  assert.equal(openSrc.slice(0, openItem.range.start) + openItem.text + openSrc.slice(openItem.range.end), '\\begin{align}   ');
});

// ============================================================================
// 3.3: LaTeX Suite parn exit tabstop, log rule cleanup, and visual bracket wrapping
// ============================================================================

test('3.3: parn advances cleanly through $0->$1->$2->$3 without mirroring, log has no dead shadow rule, and visual brackets wrap cleanly', () => {
  // 3.3a: parn -> $0 (mirrored n), Tab -> $1 (y), Tab -> $2 (x, NOT mirrored!), Tab -> $3 (exit after fraction)
  const s = createEditorSession('$$', {caret: 1})
    .type('parn')
    .type('k')
    .tab()
    .type('f')
    .tab()
    .type('t')
    .tab()
    .type('= 0');
  assert.equal(s.value, '$\\frac{ \\partial^{k} f }{ \\partial t^{k} } = 0$');

  // 3.3b: log expands cleanly to \log and logx -> \log x; dead shadowed {trigger:'log'} duplicate removed
  assert.equal(createEditorSession('$$', {caret: 1}).type('log').value, '$\\log$');
  assert.equal(createEditorSession('$$', {caret: 1}).type('logx').value, '$\\log x$');
  assert.equal(
    DEFAULT_LATEX_SUITE_SNIPPETS.some(sn => sn.trigger === 'log' && sn.replacement === '\\log{$0}$1'),
    false,
    'Shadowed duplicate log snippet must be removed'
  );

  // 3.3c (Intended feature verified): visual selection wrapping for (, [, {, ^, _ in math mode
  const wrapParen = createEditorSession('$x+y$').select(1, 4).type('(');
  assert.equal(wrapParen.value, '$(x+y)$');
  assert.deepEqual(wrapParen.selection, {start: 2, end: 5});

  const wrapBracket = createEditorSession('$x+y$').select(1, 4).type('[');
  assert.equal(wrapBracket.value, '$[x+y]$');
  assert.deepEqual(wrapBracket.selection, {start: 2, end: 5});

  const wrapBrace = createEditorSession('$x+y$').select(1, 4).type('{');
  assert.equal(wrapBrace.value, '${x+y}$');
  assert.deepEqual(wrapBrace.selection, {start: 2, end: 5});

  assert.equal(createEditorSession('$x+y$').select(1, 4).type('^').value, '$^{x+y}$');
  assert.equal(createEditorSession('$x+y$').select(1, 4).type('_').value, '$_{x+y}$');
});

// ============================================================================
// 3.5: Watermark Preview Rotation & CRLF Document Identity Deduplication
// ============================================================================

test('3.5: watermark preview negates angle to match LaTeX \\rotatebox and CRLF files avoid duplicate identity blocks', () => {
  // 3.5a: Runtime check of createDocumentIdentityUI watermark preview rotation
  const prevDoc = globalThis.document;
  const dom = createMiniDOM();
  globalThis.document = dom.doc;
  try {
    const root = dom.doc.createElement('div');
    dom.doc.body.append(root);
    let angleValue = 35;
    const ui = createDocumentIdentityUI({
      root,
      getContext: () => ({
        vaultId: 'v1', noteId: 'n1', title: 'Test', source: 'Body', paperColor: '#ffffff',
        documentIdentity: {watermark: {enabled: true, text: 'DRAFT', angle: angleValue, opacity: 0.2}},
      }),
      apply: () => true,
    });
    const mark = () => root.querySelector('[data-identity-preview-watermark]');
    ui.open();
    assert.equal(mark().style.transform, 'translate(-50%,-50%) rotate(-35deg)');
    angleValue = 0;
    ui.open();
    assert.equal(mark().style.transform, 'translate(-50%,-50%) rotate(0deg)');
    angleValue = -20;
    ui.open();
    assert.equal(mark().style.transform, 'translate(-50%,-50%) rotate(20deg)');
    ui.dispose();
  } finally {
    globalThis.document = prevDoc;
  }

  // 3.5b: CRLF identity spans match unmodified CRLF blocks cleanly without duplicating on re-export
  const identity = normalizeDocumentIdentity({
    author: {enabled: true, names: 'Carl Gauss', affiliation: 'Gottingen', date: '1801', align: 'center'},
    watermark: {enabled: true, text: 'DRAFT', opacity: 0.15, angle: 35},
  });
  const lfDoc = makeNoteDocument('Body text.', {title: 'Disquisitiones', documentIdentity: identity});
  const crlfDoc = lfDoc.replace(/\n/g, '\r\n');

  const spans = documentIdentityPreambleSpans(crlfDoc);
  assert.equal(spans.length, 1, 'Must detect exact unmodified CRLF identity block');
  assert.equal(stripDocumentIdentityPreamble(crlfDoc).includes('DOCUMENT IDENTITY BEGIN'), false);

  const reexported = makeNoteDocument(crlfDoc, {title: 'Disquisitiones', documentIdentity: identity});
  assert.equal((reexported.match(/DOCUMENT IDENTITY BEGIN/g) || []).length, 1, 'Re-exporting CRLF doc must not duplicate identity block');

  // User-edited CRLF block must still be preserved untouched
  const editedCrlf = crlfDoc.replace('% AXIOMATEX DOCUMENT IDENTITY END', '\\newcommand{\\KeepMe}{1}\r\n% AXIOMATEX DOCUMENT IDENTITY END');
  assert.equal(documentIdentityPreambleSpans(editedCrlf).length, 0);
  assert.ok(makeNoteDocument(editedCrlf, {title: 'Disquisitiones', documentIdentity: identity}).includes('\\newcommand{\\KeepMe}{1}'));
});

// ============================================================================
// 3.6: Spellchecker {pdf=include}/{pdf=omit}, 2M Limit, & Worker Timeout Cleanup
// ============================================================================

test('3.6: proseWords masks embed {pdf=include}/{pdf=omit}, scans up to 2,000,000 chars, and language-tools terminates timed-out workers', () => {
  const src = 'Intro ![[Theorem Note]]{pdf=include} and ![[Other Note|custom alias]]{pdf=omit} plus ![[Third]] {pdf=include} outro.';
  const extracted = proseWords(src).words.map(w => w.word);
  assert.deepEqual(extracted, ['Intro', 'and', 'custom', 'alias', 'plus', 'outro']);

  // Scans beyond old 1,000,000 cap up to MAX_SOURCE (2,000,000)
  const past1M = ' '.repeat(1_050_000) + 'hello';
  const res1M = proseWords(past1M);
  assert.equal(res1M.truncated, false);
  assert.deepEqual(res1M.words, [{word: 'hello', start: 1_050_000, end: 1_050_005}]);

  const past2M = ' '.repeat(2_000_005) + 'tail';
  const res2M = proseWords(past2M);
  assert.equal(res2M.truncated, true);
  assert.equal(res2M.scannedCharacters, 2_000_000);
  assert.equal(res2M.words.length, 0);

  // Worker timeout invokes failedWorker(...) to terminate wedged worker, and copy says 2,000,000
  const langToolsSrc = fs.readFileSync(path.join(ASSETS, 'language-tools.mjs'), 'utf8');
  assert.match(langToolsSrc, /setTimeout\(\(\)=>\{failedWorker\(new Error\('English tools took too long/);
  assert.match(langToolsSrc, /2,000,000 characters/);
});

// ============================================================================
// 3.7: Shortcut Manager Stale captured Context Cleanup
// ============================================================================

test('3.7: shortcut-manager clears captured context when More popover closes or pointer gesture cancels, while preserving mouse menu clicks', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const dom = createMiniDOM();
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  try {
    const root = dom.doc.createElement('div');
    const toolbar = dom.doc.createElement('div');
    root.append(toolbar);
    dom.doc.body.append(root);

    let sourceText = 'initial text';
    const errors = [];
    const insertions = [];
    const mgr = createShortcutManager({
      root,
      toolbar,
      store: {current: {settings: {}}, subscribe: () => () => {}},
      paneId: 'pane-1',
      getContext: () => ({noteId: 'n1', frameId: null, vaultToken: 'tok', source: sourceText, mode: 'live', selection: {start: 0, end: 0}}),
      applyInsertion: (ctx, plan) => { insertions.push({source: ctx.source, text: plan.text}); return true; },
      onError: msg => errors.push(msg),
    });

    const moreBtn = toolbar.querySelector('.shortcut-more');
    const firstPrimary = toolbar.querySelector('.shortcut-primary').children[0];
    const menu = root.querySelector('.shortcut-menu');
    assert.ok(moreBtn && firstPrimary && menu);

    // 1. Click More ▾, then dismiss via Escape/toggle, then edit note, then activate toolbar button via keyboard (click without pointerdown)
    moreBtn.dispatchEvent({type: 'pointerdown'});
    moreBtn.dispatchEvent({type: 'click'});
    assert.equal(menu._popoverOpen, true);
    menu.hidePopover(); // triggers 'toggle' -> must clear captured!
    sourceText = 'edited after closing More';
    firstPrimary.dispatchEvent({type: 'click'});
    assert.equal(errors.length, 0, 'Keyboard click after closing More must not fail with stale context');
    assert.equal(insertions.at(-1).source, 'edited after closing More');

    // 2. Pointerdown on primary button, then drag off (pointerup with NO click), then edit note, then keyboard click
    firstPrimary.dispatchEvent({type: 'pointerdown'});
    dom.win.dispatchEvent({type: 'pointerup'});
    await new Promise(resolve => setTimeout(resolve, 10));
    sourceText = 'edited after aborted click';
    firstPrimary.dispatchEvent({type: 'click'});
    assert.equal(errors.length, 0, 'Keyboard click after aborted pointer gesture must not fail');
    assert.equal(insertions.at(-1).source, 'edited after aborted click');

    // 3. Normal mouse click inside More ▾ menu still captures and executes cleanly
    moreBtn.dispatchEvent({type: 'pointerdown'});
    moreBtn.dispatchEvent({type: 'click'});
    const firstMenuItem = menu.querySelector('.shortcut-menu-items').children[0];
    firstMenuItem.dispatchEvent({type: 'pointerdown'});
    firstMenuItem.dispatchEvent({type: 'click'});
    assert.equal(errors.length, 0);
    assert.equal(insertions.length, 3);

    mgr.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

// ============================================================================
// 3.8 (Bonus): Per-Match userDefinedNames() in package-preamble.mjs & WASM Compile
// ============================================================================

test('3.8: package inference checks only actually matched commands/environments against userDefinedNames() and compiles cleanly in WASM PDFLaTeX', async () => {
  // Defining \set alone suppresses braket
  assert.deepEqual(
    inferredUsedPackages('$\\set{x \\mid x > 0}$', '\\newcommand{\\set}[1]{\\{#1\\}}'),
    []
  );

  // Defining \va and \vb suppresses physics when no other physics macros are used
  assert.deepEqual(
    inferredUsedPackages('$\\va{v} + \\vb{w}$', '\\newcommand{\\va}[1]{\\mathbf{#1}}\n\\newcommand{\\vb}[1]{\\mathbf{#1}}'),
    []
  );

  // Defining \va alone STILL infers physics if undefined \pdv is also used
  assert.deepEqual(
    inferredUsedPackages('$\\va{v} + \\pdv{f}{x}$', '\\newcommand{\\va}[1]{\\mathbf{#1}}'),
    ['physics']
  );

  // Defining a custom subfigure environment suppresses subcaption
  assert.deepEqual(
    inferredUsedPackages('\\begin{subfigure}A\\end{subfigure}', '\\newenvironment{subfigure}{}{}'),
    []
  );

  // Both makeNoteDocument and disk formatManagedNoteTex omit \usepackage{braket}
  const note = {
    id: 'custom-set',
    title: 'Custom Set Macro',
    preamble: '\\newcommand{\\set}[1]{\\{#1\\}}',
    source: 'Define $A = \\set{x \\in \\mathbb{R} \\mid x > 0}$.',
  };
  const diskTex = formatManagedNoteTex(note, {notes: [note], settings: {preamble: ''}});
  assert.equal(diskTex.includes('\\usepackage{braket}'), false);
  assert.equal(inferredPackagePreamble(note.source, note.preamble), '');

  const exportedTex = makeNoteDocument(note.source, {title: note.title, extraPreamble: note.preamble});
  assert.equal(exportedTex.includes('\\usepackage{braket}'), false);

  // Compile standalone disk .tex with real AxiomTeXEngine WASM PDFLaTeX!
  const compiled = await compileWithWasm(diskTex);
  assert.equal(compiled.status, 0, `Custom \\set disk .tex failed WASM compile:\n${compiled.log}`);
  assert.ok(compiled.pdf && compiled.pdf.length > 1000);
});
