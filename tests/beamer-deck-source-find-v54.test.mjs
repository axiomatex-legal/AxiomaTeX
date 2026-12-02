import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  bindTextareaSyntax,
  createFindReplace,
  createSyntaxToggle,
  findLatexMatches,
  replaceLatexMatches
} from '../app/src/main/assets/editor-tools.mjs';
import {bindTextareaAssist} from '../app/src/main/assets/editor-assist.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

function createMockDOM() {
  const storage = new Map();
  const highlights = new Map();
  const rafQueue = [];
  let nextRaf = 1;

  class MockHighlight {
    constructor() { this._ranges = new Set(); }
    add(r) { this._ranges.add(r); }
    get size() { return this._ranges.size; }
    values() { return this._ranges.values(); }
  }

  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = !!init.bubbles;
      this.cancelable = init.cancelable !== undefined ? !!init.cancelable : true;
      this.defaultPrevented = false;
      this._stopped = false;
      this._immediateStopped = false;
      this.target = null;
      this.currentTarget = null;
      Object.assign(this, init);
    }
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
    stopImmediatePropagation() { this._stopped = true; this._immediateStopped = true; }
  }

  class MockCustomEvent extends MockEvent {
    constructor(type, init = {}) { super(type, init); this.detail = init.detail; }
  }

  class MockInputEvent extends MockEvent {
    constructor(type, init = {}) { super(type, init); this.inputType = init.inputType || ''; this.data = init.data ?? null; }
  }

  class MockStyle {
    constructor() { this._map = new Map(); }
    setProperty(k, v) { this._map.set(k, String(v)); }
    getPropertyValue(k) { return this._map.get(k) || ''; }
    removeProperty(k) { this._map.delete(k); }
    get whiteSpace() { return this._map.get('whiteSpace') || ''; }
    set whiteSpace(v) { this._map.set('whiteSpace', String(v)); }
    get color() { return this._map.get('color') || ''; }
    set color(v) { this._map.set('color', String(v)); }
    get width() { return this._map.get('width') || ''; }
    set width(v) { this._map.set('width', String(v)); }
    get height() { return this._map.get('height') || ''; }
    set height(v) { this._map.set('height', String(v)); }
    get left() { return this._map.get('left') || ''; }
    set left(v) { this._map.set('left', String(v)); }
    get top() { return this._map.get('top') || ''; }
    set top(v) { this._map.set('top', String(v)); }
    get transform() { return this._map.get('transform') || ''; }
    set transform(v) { this._map.set('transform', String(v)); }
    get textIndent() { return this._map.get('textIndent') || ''; }
    set textIndent(v) { this._map.set('textIndent', String(v)); }
    get cssText() { return this._map.get('cssText') || ''; }
    set cssText(v) { this._map.set('cssText', String(v)); }
  }

  class MockNode {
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

  class MockText extends MockNode {
    constructor(data, ownerDocument) { super(3, ownerDocument); this.data = String(data); }
    get textContent() { return this.data; }
    set textContent(v) { this.data = String(v); }
  }

  class MockElement extends MockNode {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument);
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.attributes = new Map();
      this.dataset = {};
      this._listeners = [];
      this._classes = new Set();
      this.style = new MockStyle();
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.value = '';
      this.selectionStart = 0;
      this.selectionEnd = 0;
      this.wrap = 'soft';
      this.type = '';
      this.title = '';
      this.placeholder = '';
      this.autocomplete = '';
      this.spellcheck = false;
      this.offsetLeft = 0;
      this.offsetTop = 0;
      this.clientLeft = 0;
      this.clientTop = 0;
      this.clientWidth = 800;
      this.clientHeight = 400;
      this.scrollLeft = 0;
      this.scrollTop = 0;
      this._computedWhiteSpace = 'pre-wrap';
      this.classList = {
        add: (...names) => names.forEach(n => n && this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: n => this._classes.has(n),
        toggle: (n, force) => {
          const on = force === undefined ? !this._classes.has(n) : !!force;
          if (on) this._classes.add(n); else this._classes.delete(n);
          return on;
        }
      };
    }
    get className() { return [...this._classes].join(' '); }
    set className(v) { this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get textContent() { return this._text ?? this.childNodes.map(c => c.textContent).join(''); }
    set textContent(v) { this._text = String(v); this.childNodes = []; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        const child = typeof n === 'string' ? new MockText(n, this.ownerDocument) : n;
        if (child.parentNode) child.parentNode.childNodes = child.parentNode.childNodes.filter(c => c !== child);
        child.parentNode = this;
        child.parentElement = this;
        this.childNodes.push(child);
      }
    }
    before(...nodes) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      const children = nodes.map(n => typeof n === 'string' ? new MockText(n, this.ownerDocument) : n);
      for (const child of children) {
        if (child.parentNode) child.parentNode.childNodes = child.parentNode.childNodes.filter(c => c !== child);
        child.parentNode = this.parentNode;
        child.parentElement = this.parentNode;
      }
      this.parentNode.childNodes.splice(idx, 0, ...children);
    }
    after(...nodes) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      const children = nodes.map(n => typeof n === 'string' ? new MockText(n, this.ownerDocument) : n);
      for (const child of children) {
        if (child.parentNode) child.parentNode.childNodes = child.parentNode.childNodes.filter(c => c !== child);
        child.parentNode = this.parentNode;
        child.parentElement = this.parentNode;
      }
      this.parentNode.childNodes.splice(idx + 1, 0, ...children);
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.childNodes = this.parentNode.childNodes.filter(c => c !== this);
        this.parentNode = null;
        this.parentElement = null;
      }
    }
    focus() { this.ownerDocument.activeElement = this; }
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
    setRangeText(replacement, start = this.selectionStart, end = this.selectionEnd, mode = 'preserve') {
      const before = this.value;
      this.value = before.slice(0, start) + replacement + before.slice(end);
      if (mode === 'end') {
        this.selectionStart = start + replacement.length;
        this.selectionEnd = start + replacement.length;
      }
    }
    getClientRects() { return this.hidden ? [] : [{top: 0, left: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight}]; }
    getBoundingClientRect() { return {top: 0, left: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight}; }
    addEventListener(type, handler, options = {}) {
      const capture = typeof options === 'boolean' ? options : !!options?.capture;
      const signal = typeof options === 'object' ? options?.signal : null;
      if (signal?.aborted) return;
      const entry = {type, handler, capture};
      this._listeners.push(entry);
      if (signal) signal.addEventListener('abort', () => {
        const i = this._listeners.indexOf(entry);
        if (i >= 0) this._listeners.splice(i, 1);
      }, {once: true});
    }
    dispatchEvent(event) {
      const ev = event instanceof MockEvent ? event : new MockEvent(event.type, event);
      ev.target = this;
      const chain = [];
      for (let cur = this; cur; cur = cur.parentNode) chain.push(cur);
      chain.push(this.ownerDocument);
      // Capture phase (outer -> target)
      for (let i = chain.length - 1; i >= 0; i--) {
        const node = chain[i];
        ev.currentTarget = node;
        for (const entry of [...(node._listeners || [])]) {
          if (entry.type === ev.type && entry.capture) {
            entry.handler(ev);
            if (ev._immediateStopped) return !ev.defaultPrevented;
          }
        }
        if (ev._stopped) return !ev.defaultPrevented;
      }
      // Bubble phase (target -> outer)
      for (let i = 0; i < chain.length; i++) {
        const node = chain[i];
        if (i > 0 && !ev.bubbles) break;
        ev.currentTarget = node;
        for (const entry of [...(node._listeners || [])]) {
          if (entry.type === ev.type && !entry.capture) {
            entry.handler(ev);
            if (ev._immediateStopped) return !ev.defaultPrevented;
          }
        }
        if (ev._stopped) return !ev.defaultPrevented;
      }
      return !ev.defaultPrevented;
    }
    matches(sel) {
      if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
      if (sel === '[hidden]') return !!this.hidden;
      const attrMatch = /^([a-zA-Z0-9_-]*)\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(sel);
      if (attrMatch) {
        const [, tag, attr, val] = attrMatch;
        if (tag && this.tagName !== tag.toUpperCase()) return false;
        if (val !== undefined) return this.getAttribute(attr) === val;
        return this.hasAttribute(attr);
      }
      return this.tagName === sel.toUpperCase();
    }
    closest(sel) {
      for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.matches(sel)) return cur;
      }
      return null;
    }
    querySelectorAll(sel) {
      const parts = String(sel).trim().split(/\s+(?![^\[]*\])/);
      if (parts.length > 1) {
        let roots = [this];
        for (const part of parts) {
          const next = [];
          for (const r of roots) for (const hit of r.querySelectorAll(part)) if (!next.includes(hit)) next.push(hit);
          roots = next;
        }
        return roots;
      }
      const results = [];
      const walk = el => {
        for (const child of el.children) {
          if (child.matches(sel)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  class MockRange {
    setStart(node, offset) { this.startContainer = node; this.startOffset = offset; }
    setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; }
    getBoundingClientRect() { return {top: 10, bottom: 26, left: 10, right: 20, width: 10, height: 16}; }
    getClientRects() { return [this.getBoundingClientRect()]; }
  }

  class MockWorker {
    constructor() { this.terminated = false; }
    postMessage({id, type, source, query, replacement, options}) {
      queueMicrotask(() => {
        if (this.terminated) return;
        const result = type === 'replace'
          ? replaceLatexMatches(source, query, replacement, options)
          : findLatexMatches(source, query, options);
        this.onmessage?.({data: {id, result}});
      });
    }
    terminate() { this.terminated = true; }
  }

  const doc = {
    nodeType: 9,
    activeElement: null,
    _listeners: [],
    head: null,
    body: null,
    defaultView: null,
    createElement(tag) { return new MockElement(tag, doc); },
    createElementNS(_ns, tag) { return new MockElement(tag, doc); },
    createTextNode(text) { return new MockText(text, doc); },
    createRange() { return new MockRange(); },
    querySelector(sel) { return doc.head.querySelector(sel) || doc.body.querySelector(sel); },
    addEventListener(type, handler, options = {}) {
      const capture = typeof options === 'boolean' ? options : !!options?.capture;
      const signal = typeof options === 'object' ? options?.signal : null;
      if (signal?.aborted) return;
      const entry = {type, handler, capture};
      doc._listeners.push(entry);
      if (signal) signal.addEventListener('abort', () => {
        const i = doc._listeners.indexOf(entry);
        if (i >= 0) doc._listeners.splice(i, 1);
      }, {once: true});
    },
    dispatchEvent(ev) {
      for (const entry of [...doc._listeners]) if (entry.type === ev.type) entry.handler(ev);
      return !ev.defaultPrevented;
    }
  };
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);

  const win = {
    document: doc,
    Event: MockEvent,
    CustomEvent: MockCustomEvent,
    InputEvent: MockInputEvent,
    Worker: MockWorker,
    Highlight: MockHighlight,
    CSS: {highlights},
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    localStorage: {
      getItem: k => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v))
    },
    setTimeout,
    clearTimeout,
    requestAnimationFrame(cb) { const id = nextRaf++; rafQueue.push({id, cb}); return id; },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex(item => item.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    getComputedStyle(el) {
      return {
        fontFamily: 'monospace', fontSize: '13px', fontStyle: 'normal', fontWeight: '400',
        fontStretch: 'normal', fontVariant: 'normal', fontFeatureSettings: 'normal',
        fontKerning: 'auto', fontVariationSettings: 'normal', lineHeight: '20.8px',
        letterSpacing: 'normal', wordSpacing: 'normal', textIndent: '0px', textAlign: 'start',
        textTransform: 'none', direction: 'ltr', tabSize: '2', overflowWrap: 'break-word',
        wordBreak: 'normal', paddingTop: '12px', paddingRight: '12px', paddingBottom: '12px',
        paddingLeft: '12px', whiteSpace: el._computedWhiteSpace || 'pre-wrap',
        getPropertyValue: () => ''
      };
    },
    addEventListener() {},
    removeEventListener() {}
  };
  doc.defaultView = win;

  function flushRaf() {
    const items = rafQueue.splice(0, rafQueue.length);
    for (const item of items) item.cb(0);
  }

  return {doc, win, storage, highlights, flushRaf, MockEvent, MockInputEvent};
}

const tick = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));

test('createFindReplace: literal, Aa, Word, regex, Replace, Replace All (preserveScroll), and undo re-search', async () => {
  const {doc, win, MockEvent, MockInputEvent} = createMockDOM();
  const backdrop = doc.createElement('div');
  const modalPanel = doc.createElement('section');
  const textarea = doc.createElement('textarea');
  textarea.value = [
    '\\begin{frame}{Slide 1}',
    'Alpha alpha alpha2 $\\alpha_1$ and alpha.',
    '\\end{frame}',
    '\\begin{frame}{Slide 2}',
    'Second alpha and \\alpha_2 in slide 2.',
    '\\end{frame}'
  ].join('\n');
  modalPanel.append(textarea);
  backdrop.append(modalPanel);
  doc.body.append(backdrop);

  const reveals = [];
  const replaceCalls = [];
  const findEvents = [];
  textarea.addEventListener('axioma-editor-find', e => findEvents.push(e.detail));

  const ctrl = createFindReplace({
    element: modalPanel,
    label: 'Find and replace in deck source',
    findLabel: 'Find in deck source',
    panelHost: modalPanel,
    adapter: {
      getElement: () => textarea,
      getSource: () => textarea.value,
      getSelection: () => ({start: textarea.selectionStart, end: textarea.selectionEnd}),
      focus: () => textarea.focus(),
      revealRange: r => { reveals.push(r); textarea.setSelectionRange(r.start, r.end); },
      replaceRange: (range, text, opts) => {
        replaceCalls.push({range, text, opts});
        textarea.setRangeText(text, range.start, range.end, 'end');
        return true;
      }
    }
  });

  // Selection pre-fill (<= 500 chars) on open
  const firstAlpha = textarea.value.indexOf('alpha');
  textarea.setSelectionRange(firstAlpha, firstAlpha + 5);
  textarea.focus();
  ctrl.open();
  await tick();

  const query = ctrl.panel.querySelector('.editor-find-query');
  const replacement = ctrl.panel.querySelector('.editor-find-replacement');
  const count = ctrl.panel.querySelector('.editor-find-count');
  const [aaBtn, wordBtn, regexBtn] = ctrl.panel.querySelectorAll('.editor-find-flags button');
  const nextBtn = ctrl.panel.querySelector('button[aria-label="Next match"]');
  const prevBtn = ctrl.panel.querySelector('button[aria-label="Previous match"]');
  const replaceToggle = ctrl.panel.querySelector('button[aria-expanded]');
  const replaceRow = ctrl.panel.querySelector('.editor-replace-row');
  const allBtn = ctrl.panel.querySelector('button[aria-label="Replace all matches"]');

  assert.equal(query.value, 'alpha');
  assert.equal(count.textContent, '2 / 7', 'Case-insensitive literal search finds all 7 alpha occurrences across both slides');
  assert.ok(findEvents.at(-1).matches.length === 7, 'Dispatches axioma-editor-find highlights');

  // Toggle Aa (Match case) -> excludes 'Alpha' (6 remaining)
  aaBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  await tick();
  assert.equal(count.textContent, '1 / 6');

  // Toggle Word (Whole word) -> excludes 'alpha2' (still matches alpha, \alpha_1? wait _ is word char, matches alpha, alpha, alpha = 3)
  wordBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  await tick();
  assert.equal(count.textContent, '1 / 3');

  // Wrap-around navigation Next / Previous
  prevBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  assert.equal(count.textContent, '3 / 3', 'Previous from first match wraps to last match');
  nextBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  assert.equal(count.textContent, '1 / 3', 'Next from last match wraps to first match');

  // Regex capture substitution across both slides via worker
  aaBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  wordBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  regexBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  query.value = String.raw`\\alpha_(\d+)`;
  query.dispatchEvent(new MockInputEvent('input', {bubbles: true}));
  await tick(120);
  assert.equal(count.textContent, '1 / 2');

  // Open Replace via toggle -> focuses replacement because query is non-empty
  replaceToggle.dispatchEvent(new MockEvent('click', {bubbles: true}));
  assert.equal(replaceRow.hidden, false);
  assert.equal(replaceToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(doc.activeElement, replacement);

  replacement.value = String.raw`\beta_{$1}`;
  allBtn.focus();
  allBtn.dispatchEvent(new MockEvent('click', {bubbles: true}));
  await tick(40);

  assert.equal(replaceCalls.at(-1).opts.preserveScroll, true, 'Replace All passes preserveScroll: true');
  assert.ok(textarea.value.includes(String.raw`\beta_{1}`) && textarea.value.includes(String.raw`\beta_{2}`));
  assert.equal(count.textContent, 'Replaced 2');
  assert.equal(allBtn.disabled, true);
  assert.equal(doc.activeElement, replacement, 'Focus moves cleanly from disabled All button back to replacement input');

  // Simulate Ctrl+Z undo inside textarea -> input event triggers live re-search
  textarea.value = textarea.value.replace(String.raw`\beta_{1}`, String.raw`\alpha_1`).replace(String.raw`\beta_{2}`, String.raw`\alpha_2`);
  textarea.dispatchEvent(new MockInputEvent('input', {bubbles: true}));
  await tick(120);
  assert.equal(count.textContent, '1 / 2', 'Live re-search updates immediately after textarea input/undo');

  ctrl.destroy();
  assert.deepEqual(findEvents.at(-1), {matches: [], current: -1}, 'Destroy clears find highlights');
});

test('createFindReplace: modal-safe Escape, Ctrl+F/Ctrl+H, non-interception of Ctrl+Shift+F, and native button Enter', async () => {
  const {doc, MockEvent} = createMockDOM();
  const backdrop = doc.createElement('div');
  const modalPanel = doc.createElement('section');
  const textarea = doc.createElement('textarea');
  const applyBtn = doc.createElement('button');
  textarea.value = 'Slide A foo\nSlide B foo';
  modalPanel.append(textarea, applyBtn);
  backdrop.append(modalPanel);
  doc.body.append(backdrop);

  let modalClosed = 0;
  backdrop.addEventListener('keydown', e => {
    if (e.key === 'Escape') modalClosed++;
  });

  const ctrl = createFindReplace({
    element: modalPanel,
    panelHost: modalPanel,
    adapter: {
      getElement: () => textarea,
      getSource: () => textarea.value,
      getSelection: () => ({start: textarea.selectionStart, end: textarea.selectionEnd}),
      focus: () => textarea.focus(),
      revealRange: r => textarea.setSelectionRange(r.start, r.end),
      replaceRange: () => true
    }
  });

  // Ctrl+Shift+F must NOT be intercepted (reserved for global vault discovery)
  const shiftF = new MockEvent('keydown', {bubbles: true, key: 'F', ctrlKey: true, shiftKey: true});
  textarea.dispatchEvent(shiftF);
  assert.equal(shiftF.defaultPrevented, false);
  assert.equal(ctrl.isOpen(), false);

  // Ctrl+F opens Find
  const ctrlF = new MockEvent('keydown', {bubbles: true, key: 'f', ctrlKey: true});
  textarea.dispatchEvent(ctrlF);
  assert.equal(ctrlF.defaultPrevented, true);
  assert.equal(ctrl.isOpen(), true);
  assert.equal(ctrl.panel.querySelector('.editor-replace-row').hidden, true);

  // Ctrl+H while open with non-empty query expands Replace and focuses replacement
  const query = ctrl.panel.querySelector('.editor-find-query');
  const replacement = ctrl.panel.querySelector('.editor-find-replacement');
  query.value = 'foo';
  const ctrlH = new MockEvent('keydown', {bubbles: true, key: 'h', ctrlKey: true});
  query.dispatchEvent(ctrlH);
  assert.equal(ctrl.panel.querySelector('.editor-replace-row').hidden, false);
  assert.equal(doc.activeElement, replacement);

  // Enter on a flag button inside panel must NOT be preventDefault'd (preserves native button activation)
  const aaBtn = ctrl.panel.querySelector('.editor-find-flags button');
  const enterOnBtn = new MockEvent('keydown', {bubbles: true, key: 'Enter'});
  aaBtn.dispatchEvent(enterOnBtn);
  assert.equal(enterOnBtn.defaultPrevented, false, 'Enter on button inside find panel is not hijacked');

  // Escape from Apply button while Find is OPEN closes ONLY Find and does NOT close modal
  applyBtn.focus();
  const esc1 = new MockEvent('keydown', {bubbles: true, key: 'Escape'});
  applyBtn.dispatchEvent(esc1);
  assert.equal(ctrl.isOpen(), false, 'First Escape closes Find bar');
  assert.equal(modalClosed, 0, 'First Escape must NOT close Deck Source modal');
  assert.equal(doc.activeElement, textarea, 'Closing Find returns focus to textarea');

  // Second Escape while Find is CLOSED bubbles to backdrop and closes modal
  const esc2 = new MockEvent('keydown', {bubbles: true, key: 'Escape'});
  textarea.dispatchEvent(esc2);
  assert.equal(modalClosed, 1, 'Second Escape closes Deck Source modal normally');

  ctrl.destroy();
});

test('createSyntaxToggle synchronizes preference across instances and bindTextareaSyntax respects white-space: pre and skips tokenization when disabled', () => {
  const {doc, win, highlights, flushRaf, MockEvent} = createMockDOM();
  const wrap = doc.createElement('div');
  const textarea = doc.createElement('textarea');
  textarea.value = '\\begin{frame}{Title}\nHello \\alpha world\n\\end{frame}';
  textarea._computedWhiteSpace = 'pre';
  wrap.append(textarea);
  doc.body.append(wrap);

  const callsA = [], callsB = [];
  const toggleA = createSyntaxToggle({document: doc, onChange: v => callsA.push(v)});
  const toggleB = createSyntaxToggle({document: doc, onChange: v => callsB.push(v)});
  assert.equal(toggleA.enabled, true);
  assert.equal(toggleA.button.getAttribute('aria-pressed'), 'true');

  // Toggle OFF from A -> syncs B immediately
  toggleA.button.dispatchEvent(new MockEvent('click', {bubbles: true}));
  assert.equal(toggleA.enabled, false);
  assert.equal(toggleB.enabled, false);
  assert.equal(toggleB.button.getAttribute('aria-pressed'), 'false');
  assert.equal(win.localStorage.getItem('axioma.editor.syntax-colors.v27'), 'off');

  // Attach bindTextareaSyntax with enabled: false (Colors off)
  const syntax = bindTextareaSyntax(textarea, {enabled: false});
  flushRaf();
  const content = wrap.querySelector('.editor-syntax-content');
  assert.equal(wrap.querySelector('.editor-syntax-overlay').hidden, true, 'Overlay stays hidden when Colors off and no find matches');

  // Dispatch find matches -> paints golden find highlight with white-space: pre and NO syntax command highlights
  textarea.dispatchEvent(new win.CustomEvent('axioma-editor-find', {detail: {matches: [{start: 27, end: 33}], current: 0}}));
  flushRaf();
  assert.equal(content.style.whiteSpace, 'pre', 'Mirror matches computed white-space: pre even when wrap attr is default');
  assert.equal(highlights.has('axioma-latex-find-current'), true, 'Paints current match highlight when Colors is off');
  assert.equal(highlights.has('axioma-latex-command'), false, 'Skips syntax command highlights when Colors is off');

  // Enable Colors -> immediately tokenizes and paints command highlights too
  syntax.setEnabled(true);
  flushRaf();
  assert.equal(highlights.has('axioma-latex-command'), true, 'Turning Colors on immediately paints LaTeX syntax highlights');

  syntax.destroy();
  assert.equal(highlights.has('axioma-latex-find-current'), false, 'Destroy clears Deck Source highlights from document registry');
  assert.equal(highlights.has('axioma-latex-command'), false);
  toggleA.destroy();
  toggleB.destroy();
});

test('applyingReplace capture-phase beforeinput shield prevents bindTextareaAssist from corrupting $/{/dm replacements', () => {
  const {doc, MockInputEvent} = createMockDOM();
  const prevInputEvent = globalThis.InputEvent;
  globalThis.InputEvent = MockInputEvent;
  try {
    const textarea = doc.createElement('textarea');
    textarea.value = 'replace x here';
    textarea.setSelectionRange(8, 9);
    doc.body.append(textarea);

    let applyingReplace = false;
    textarea.addEventListener('beforeinput', e => {
      if (applyingReplace) e.stopImmediatePropagation();
    }, {capture: true});

    const assist = bindTextareaAssist(textarea, {tabSize: 2, latexSuite: true});

    // Programmatic replace with '$' must NOT be intercepted/auto-paired by bindTextareaAssist
    applyingReplace = true;
    const shielded = new MockInputEvent('beforeinput', {bubbles: true, cancelable: true, inputType: 'insertText', data: '$'});
    textarea.dispatchEvent(shielded);
    applyingReplace = false;
    assert.equal(shielded.defaultPrevented, false, 'Shielded replacement beforeinput must NOT be prevented by bindTextareaAssist');
    assert.equal(textarea.value, 'replace x here', 'bindTextareaAssist must NOT auto-pair $$ during programmatic replace');

    // Normal user typing '$' STILL auto-pairs cleanly
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    const normal = new MockInputEvent('beforeinput', {bubbles: true, cancelable: true, inputType: 'insertText', data: '$'});
    textarea.dispatchEvent(normal);
    assert.equal(normal.defaultPrevented, true, 'Normal user typing $ still triggers bindTextareaAssist auto-pairing');
    assert.ok(textarea.value.endsWith('$$'), 'Normal user typing $ still auto-pairs $$');

    assist.destroy();
  } finally {
    globalThis.InputEvent = prevInputEvent;
  }
});

test('CSS & modal isolation: editor-tools.css untouched, Speaker notes textarea untouched, scoped high-specificity rules present', () => {
  const beamerCss = fs.readFileSync(path.join(ASSETS, 'beamer-workspace.css'), 'utf8');
  const beamerJs = fs.readFileSync(path.join(ASSETS, 'beamer-workspace.mjs'), 'utf8');
  const toolsCss = fs.readFileSync(path.join(ASSETS, 'editor-tools.css'), 'utf8');

  // Speaker notes rule remains untouched
  assert.match(beamerCss, /\.beamer-source-dialog textarea\{height:55vh;min-height:180px;resize:vertical;white-space:pre/);
  // Scoped high-specificity rules beating appearance.css:23 (0,4,1) and ui-craft.css:1378
  assert.match(beamerCss, /:root \.beamer-modal \.beamer-source-dialog \.beamer-source-editor-wrap>textarea\{[^}]*transition:none/);
  assert.match(beamerCss, /:root \.beamer-modal \.beamer-source-dialog \.editor-find-panel\[data-error="true"\] \.editor-find-row input\.editor-find-query/);
  assert.match(beamerCss, /:root \.beamer-modal \.beamer-source-dialog \.modal-heading button\.beamer-source-tool-button/);
  assert.match(beamerCss, /\.beamer-source-editor-wrap\{[^}]*flex:1 1 55vh/);
  assert.match(beamerCss, /\.beamer-source-position\{[^}]*font-variant-numeric:tabular-nums/);

  // Existing editor-tools.css error rules untouched
  assert.match(toolsCss, /\.editor-find-panel\[data-error=true\] \.editor-find-count\{color:var\(--error-ink,#a14d3e\)\}/);
  assert.match(toolsCss, /\.editor-find-panel\[data-error=true\] \.editor-find-query\{border-color:var\(--error-ink,#a14d3e\)\}/);

  // Modal hidden-ancestor tab trap fix & pane destroy modal teardown present
  assert.match(beamerJs, /!el\.closest\('\[hidden\]'\)/);
  assert.ok((beamerJs.match(/modal\._axiomClose\?\.\(\)/g) || []).length >= 2, 'Both editor and preview destroy close open modals');
});
