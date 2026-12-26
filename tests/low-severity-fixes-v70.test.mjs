import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {moveVisiblePane} from '../app/src/main/assets/workspace-model.mjs';
import {serializeVaultBackup, PORTABLE_BACKUP_LIMIT} from '../app/src/main/assets/vault-backup-v26.mjs';
import {createPDFSync} from '../app/src/main/assets/pdf-sync.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {createTexyonLivePreview} from '../app/src/main/assets/texyon-live-preview.mjs';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
import {bindTextareaPreview} from '../app/src/main/assets/equation-preview.mjs';
import {prepareMarkdownImport} from '../app/src/main/assets/markdown-import-core.mjs';
import {createCommandPanel} from '../app/src/main/assets/custom-commands.mjs';
import {createNoteDiscovery} from '../app/src/main/assets/note-discovery-ui.mjs';
import {DiscoveryWorkerState} from '../app/src/main/assets/note-discovery-worker.mjs';
import {normalizeDrawingProject, shapeGeometry} from '../app/src/main/assets/drawing-model.mjs';
import {createDrawingPanel, clearDrawingClipboard} from '../app/src/main/assets/drawing-panel.mjs';
import {DRAWING_TEMPLATES} from '../app/src/main/assets/drawing-physics-shapes.mjs';
import {exportDrawingTikZ} from '../app/src/main/assets/drawing-tikz-export.mjs';
import {mathVectorSVG} from '../app/src/main/assets/drawing-vector-math.mjs';
import {createLocalPDFViewer} from '../app/src/main/assets/local-pdf-viewer.mjs';
import {createNotationWorkflow} from '../app/src/main/assets/notation-workflow.mjs';
import {createBeamerDeck, parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');
const readRoot = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

const {VaultStore: DesktopVaultStore} = require('../desktop/vault-store.cjs');
const {ProjectFileStore} = require('../desktop/project-files.cjs');

globalThis.DOMMatrix ??= class DOMMatrix {};

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=',
  'base64',
);

function makeMockCanvas(width = 960, height = 640) {
  const ctx = {
    canvas: null,
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 2, globalAlpha: 1,
    lineCap: 'round', lineJoin: 'round', font: '16px Arial', textBaseline: 'top',
    globalCompositeOperation: 'source-over',
    save() {}, restore() {}, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    bezierCurveTo() {}, arc() {}, ellipse() {}, rect() {}, clip() {},
    stroke() {}, fill() {}, translate() {}, rotate() {}, scale() {},
    drawImage() {}, fillText() {}, setLineDash() {},
    measureText(s) {
      const w = String(s || '').length * 8;
      return {width: w, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 16};
    },
    getImageData(_x, _y, w, h) {
      const data = new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      return {width: w, height: h, data};
    },
    putImageData() {},
  };
  const canvas = {
    width, height, style: {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, focus() {},
    setPointerCapture() {}, releasePointerCapture() {},
    getBoundingClientRect() { return {left: 0, top: 0, width: this.width, height: this.height}; },
    getContext() { return ctx; },
    toDataURL() { return 'data:image/png;base64,' + TINY_PNG.toString('base64'); },
  };
  ctx.canvas = canvas;
  return {canvas, ctx};
}

function makeRichDom({innerWidth = 1024, innerHeight = 720} = {}) {
  let doc = null;
  let win = null;

  const parseAttrString = str => {
    const out = {};
    const re = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
    let m;
    while ((m = re.exec(str || ''))) {
      if (m[2] !== undefined) out[m[1]] = m[2];
      else out[m[1]] = true;
    }
    return out;
  };

  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map();
    const classes = new Set();
    const listeners = new Map();
    const styleObj = {
      cssText: '',
      setProperty(k, v) { styleObj[k] = String(v); },
      getPropertyValue(k) { return styleObj[k] || ''; },
      removeProperty(k) { delete styleObj[k]; },
    };
    const datasetStore = {};
    const datasetProxy = new Proxy(datasetStore, {
      set(target, prop, val) {
        const key = String(prop);
        const sv = String(val);
        target[key] = sv;
        const attrName = 'data-' + key.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
        attrMap.set(attrName, sv);
        return true;
      },
      deleteProperty(target, prop) {
        const key = String(prop);
        delete target[key];
        const attrName = 'data-' + key.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
        attrMap.delete(attrName);
        return true;
      },
    });

    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      nodeType: 1,
      ownerDocument: doc,
      parentNode: null,
      childNodes: [],
      style: styleObj,
      dataset: datasetProxy,
      value: '',
      hidden: false,
      disabled: false,
      readOnly: false,
      required: false,
      open: false,
      checked: false,
      tabIndex: 0,
      id: '',
      title: '',
      type: '',
      placeholder: '',
      maxLength: 0,
      selectionStart: 0,
      selectionEnd: 0,
      scrollTop: 0,
      scrollLeft: 0,
      clientWidth: 800,
      clientHeight: 600,
      offsetWidth: 320,
      offsetHeight: 240,
      options: [],
      files: [],
      _text: '',
      _rect: null,
      classList: {
        add(...xs) { for (const x of xs) if (x) classes.add(x); },
        remove(...xs) { for (const x of xs) classes.delete(x); },
        toggle(x, f) { const on = f === undefined ? !classes.has(x) : Boolean(f); if (on) classes.add(x); else classes.delete(x); return on; },
        contains(x) { return classes.has(x); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); },
      get children() { return el.childNodes.filter(c => c.nodeType === 1); },
      get firstChild() { return el.childNodes[0] || null; },
      get isConnected() {
        let cur = el;
        while (cur) {
          if (cur === doc.body || cur === doc.head || cur === doc.documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      get textContent() {
        if (el.childNodes.length) return el.childNodes.map(c => c.textContent ?? '').join('');
        return el._text;
      },
      set textContent(v) { el.childNodes = []; el._text = String(v ?? ''); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      hasAttribute(k) { return attrMap.has(k); },
      setAttribute(k, v) {
        const sv = String(v);
        attrMap.set(k, sv);
        if (k === 'class') el.className = sv;
        else if (k === 'id') el.id = sv;
        else if (k === 'type') el.type = sv;
        else if (k === 'value') el.value = sv;
        else if (k === 'name') el.name = sv;
        else if (k === 'tabindex') el.tabIndex = Number(sv);
        else if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          datasetStore[camel] = sv;
        }
      },
      removeAttribute(k) { attrMap.delete(k); },
      toggleAttribute(k, force) {
        const on = force === undefined ? !attrMap.has(k) : Boolean(force);
        if (on) attrMap.set(k, ''); else attrMap.delete(k);
        return on;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null) continue;
          if (typeof n === 'string') { el.childNodes.push({nodeType: 3, textContent: n, parentNode: el}); continue; }
          if (n.isFragment) { for (const c of [...n.childNodes]) el.append(c); continue; }
          if (n.parentNode && n.parentNode !== el) n.remove?.();
          n.parentNode = el;
          el.childNodes.push(n);
          if (el.tagName === 'SELECT' && n.tagName === 'OPTION') {
            el.options.push(n);
            if (el.options.length === 1 || n._selected) el.value = n.value;
          }
        }
      },
      add(opt) { el.append(opt); },
      appendChild(n) { el.append(n); return n; },
      removeChild(n) { n?.remove?.(); return n; },
      prepend(...nodes) {
        for (const n of [...nodes].reverse()) {
          if (!n) continue;
          if (n.parentNode && n.parentNode !== el) n.remove?.();
          n.parentNode = el;
          el.childNodes.unshift(n);
        }
      },
      after(...nodes) {
        if (!el.parentNode) return;
        const idx = el.parentNode.childNodes.indexOf(el);
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          if (!n) continue;
          if (n.parentNode && n.parentNode !== el.parentNode) n.remove?.();
          n.parentNode = el.parentNode;
          el.parentNode.childNodes.splice(idx + 1 + i, 0, n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of el.childNodes) c.parentNode = null;
        el.childNodes = [];
        if (el.tagName === 'SELECT') { el.options = []; el.value = ''; }
        el.append(...nodes);
      },
      remove() {
        if (el.parentNode) {
          el.parentNode.childNodes = el.parentNode.childNodes.filter(c => c !== el);
          el.parentNode = null;
        }
      },
      cloneNode(deep = false) {
        const copy = makeEl(el.tagName);
        for (const [k, v] of attrMap) copy.setAttribute(k, v);
        copy.value = el.value;
        copy.disabled = el.disabled;
        copy.hidden = el.hidden;
        if (deep) {
          for (const c of el.childNodes) {
            if (c.nodeType === 3) copy.append(c.textContent);
            else copy.append(c.cloneNode(true));
          }
        }
        return copy;
      },
      showModal() { el.open = true; },
      close() {
        const wasOpen = el.open;
        el.open = false;
        if (wasOpen) el.dispatchEvent({type: 'close', target: el});
      },
      focus() { doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
      select() {},
      scrollIntoView() {},
      requestSubmit() { el.dispatchEvent({type: 'submit', target: el}); },
      getBoundingClientRect() {
        return el._rect || {left: 100, top: 100, right: 100 + el.offsetWidth, bottom: 100 + el.offsetHeight, width: el.offsetWidth, height: el.offsetHeight};
      },
      getClientRects() { return [el.getBoundingClientRect()]; },
      click() {
        if (el.disabled) return;
        if (el.tagName === 'INPUT' && el.type === 'checkbox') {
          el.checked = !el.checked;
          el.dispatchEvent({type: 'change', target: el});
        }
        el.dispatchEvent({type: 'click', target: el});
      },
      matches(selector) {
        return selector.split(',').map(s => s.trim()).filter(Boolean).some(part => {
          const tokens = part.match(/^[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|:[a-zA-Z0-9_-]+/g);
          if (!tokens) return false;
          for (const tok of tokens) {
            if (tok.startsWith('.')) { if (!classes.has(tok.slice(1))) return false; }
            else if (tok.startsWith('[')) {
              const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(tok);
              if (!m) return false;
              if (m[2] === undefined) { if (!attrMap.has(m[1])) return false; }
              else if (attrMap.get(m[1]) !== m[2]) return false;
            } else if (tok === ':checked') {
              if (!el.checked) return false;
            } else if (tok === ':hover') {
              if (!el._hover) return false;
            } else if (tok === ':focus-visible') {
              if (!el._focusVisible) return false;
            } else {
              if (el.tagName !== tok.toUpperCase()) return false;
            }
          }
          return true;
        });
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (cur.matches?.(selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map(s => s.trim()).filter(Boolean);
        const matchDescendant = (node, chain) => {
          const steps = chain.trim().split(/\s+/);
          if (!node.matches?.(steps.at(-1))) return false;
          if (steps.length === 1) return true;
          let cur = node.parentNode, idx = steps.length - 2;
          while (cur && idx >= 0) {
            if (cur.matches?.(steps[idx])) idx--;
            cur = cur.parentNode;
          }
          return idx < 0;
        };
        const out = [];
        const walk = n => {
          for (const c of n.children || []) {
            if (parts.some(p => matchDescendant(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
        if (opts && typeof opts === 'object' && opts.signal) {
          opts.signal.addEventListener?.('abort', () => el.removeEventListener(type, fn));
        }
      },
      removeEventListener(type, fn) {
        if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(x => x !== fn));
      },
      dispatchEvent(ev) {
        const event = {preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stopped = true; }, stopImmediatePropagation() { this._stopped = true; }, ...ev};
        if (!event.target) event.target = el;
        const propHandler = el['on' + event.type];
        if (typeof propHandler === 'function') propHandler(event);
        for (const fn of [...(listeners.get(event.type) || [])]) fn(event);
        if (event.bubbles && !event._stopped && el.parentNode && el.parentNode.dispatchEvent) {
          el.parentNode.dispatchEvent(event);
        }
        return event;
      },
    };

    for (const [k, v] of Object.entries(attrs)) {
      if (v === true) {
        if (k === 'checked') el.checked = true;
        else if (k === 'hidden') el.hidden = true;
        else if (k === 'disabled') el.disabled = true;
        else if (k === 'selected') el._selected = true;
        else if (k === 'required') el.required = true;
        else if (k === 'readonly') el.readOnly = true;
        else el.setAttribute(k, '');
      } else {
        el.setAttribute(k, v);
      }
    }

    if (el.tagName === 'CANVAS') {
      const mock = makeMockCanvas(960, 640);
      el.width = 960; el.height = 640;
      el.getContext = mock.canvas.getContext;
      el.toDataURL = mock.canvas.toDataURL;
      el.setPointerCapture = () => {};
      el.releasePointerCapture = () => {};
      el.getBoundingClientRect = () => el._rect || {left: 0, top: 0, right: el.width, bottom: el.height, width: el.width, height: el.height};
    }

    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML || ''; },
      set(html) {
        el._innerHTML = String(html ?? '');
        el.replaceChildren();
        const voidTags = new Set(['input', 'img', 'br', 'hr', 'link', 'meta', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon']);
        const stack = [el];
        const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
        let m;
        while ((m = tokenRe.exec(el._innerHTML))) {
          if (m[4] !== undefined) {
            const parent = stack.at(-1);
            if (parent.tagName === 'OPTION') parent._text += m[4];
            continue;
          }
          const closing = m[1] === '/';
          const tagName = m[2].toLowerCase();
          if (closing) {
            for (let i = stack.length - 1; i > 0; i--) {
              if (stack[i].tagName === tagName.toUpperCase()) { stack.length = i; break; }
            }
            continue;
          }
          const rawAttrs = m[3] || '';
          const selfClosing = rawAttrs.trimEnd().endsWith('/') || voidTags.has(tagName);
          const child = makeEl(tagName, parseAttrString(rawAttrs.replace(/\/\s*$/, '')));
          stack.at(-1).append(child);
          if (!selfClosing) stack.push(child);
        }
      },
    });
    return el;
  };

  const docListeners = new Map();
  const winListeners = new Map();
  win = {
    innerWidth, innerHeight,
    devicePixelRatio: 1,
    navigator: {clipboard: {writes: [], writeText(t) { this.writes.push(t); return Promise.resolve(); }}},
    requestAnimationFrame: cb => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    btoa: globalThis.btoa,
    confirm: () => true,
    matchMedia: () => ({matches: false}),
    getComputedStyle: () => ({
      fontFamily: 'monospace', fontSize: '14px', lineHeight: '20px', paddingTop: '4px', paddingLeft: '4px',
      borderLeftWidth: '1px', borderRightWidth: '1px', getPropertyValue: () => '',
    }),
    performance: globalThis.performance,
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      opts?.signal?.addEventListener?.('abort', () => win.removeEventListener(type, fn));
    },
    removeEventListener(type, fn) {
      if (winListeners.has(type)) winListeners.set(type, winListeners.get(type).filter(x => x !== fn));
    },
    dispatchEvent(ev) { for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev); },
  };
  doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    hidden: false,
    documentElement: null,
    head: null,
    body: null,
    fonts: {ready: Promise.resolve()},
    createDocumentFragment() { return {isFragment: true, childNodes: [], append(...xs) { this.childNodes.push(...xs); }}; },
    createTextNode(t) { return {nodeType: 3, textContent: String(t ?? ''), parentNode: null}; },
    createElement(tag) { return makeEl(tag); },
    createElementNS(_ns, tag) { return makeEl(tag); },
    querySelector(sel) { return doc.body.querySelector(sel) || doc.head.querySelector(sel); },
    querySelectorAll(sel) { return [...doc.head.querySelectorAll(sel), ...doc.body.querySelectorAll(sel)]; },
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
      opts?.signal?.addEventListener?.('abort', () => doc.removeEventListener(type, fn));
    },
    removeEventListener(type, fn) {
      if (docListeners.has(type)) docListeners.set(type, docListeners.get(type).filter(x => x !== fn));
    },
    dispatchEvent(ev) { for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev); },
  };
  doc.documentElement = makeEl('html');
  doc.head = makeEl('head');
  doc.body = makeEl('body');
  doc.documentElement.append(doc.head, doc.body);
  return {doc, win, makeEl};
}

class DiscoveryWorkerFixture {
  constructor() {
    this.state = new DiscoveryWorkerState();
    this.terminated = false;
  }
  postMessage(message) {
    queueMicrotask(() => {
      if (this.terminated) return;
      let data;
      try { data = this.state.handle(message); }
      catch (error) { data = {id: message.id, token: message.token, revision: message.revision, ok: false, error: error.message}; }
      this.onmessage?.({data});
    });
  }
  terminate() { this.terminated = true; }
}

function withGlobalDom(dom, fn, {withWorker = false} = {}) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRO = globalThis.ResizeObserver;
  const prevIO = globalThis.IntersectionObserver;
  const prevOpt = globalThis.Option;
  const prevGetCS = globalThis.getComputedStyle;
  const prevWorker = globalThis.Worker;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  globalThis.ResizeObserver = class StubRO { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class StubIO { observe() {} unobserve() {} disconnect() {} };
  globalThis.Option = function FakeOption(text = '', value = '') {
    const o = dom.makeEl('option');
    o.textContent = String(text);
    o.value = String(value);
    return o;
  };
  globalThis.getComputedStyle = dom.win.getComputedStyle;
  if (withWorker) globalThis.Worker = DiscoveryWorkerFixture;
  const restore = () => {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevIO === undefined) delete globalThis.IntersectionObserver; else globalThis.IntersectionObserver = prevIO;
    if (prevOpt === undefined) delete globalThis.Option; else globalThis.Option = prevOpt;
    if (prevGetCS === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevGetCS;
    if (withWorker) {
      if (prevWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevWorker;
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

// ============================================================================
// 70.1 (L1a + L1b) — moveVisiblePane skips minimized panes; Focus Mode hides
// ============================================================================

test('70.1 (L1a + L1b): moveVisiblePane skips minimized panes & guards missing targets; Focus Mode topbar hides cleanly without sticking', () => {
  const A = {id: 'A', state: {minimized: false}};
  const B = {id: 'B', state: {minimized: true}};
  const C = {id: 'C', state: {minimized: false}};
  const D = {id: 'D', state: {minimized: true}};
  const E = {id: 'E', state: {minimized: false}};
  const panes = [A, B, C, D, E];

  // Moving A right swaps directly with C (skipping minimized B)
  assert.equal(moveVisiblePane(panes, A, 1), true);
  assert.deepEqual(panes.map(p => p.id), ['C', 'B', 'A', 'D', 'E']);

  // Moving A right again swaps directly with E (skipping minimized D)
  assert.equal(moveVisiblePane(panes, A, 1), true);
  assert.deepEqual(panes.map(p => p.id), ['C', 'B', 'E', 'D', 'A']);

  // Past end is a no-op
  assert.equal(moveVisiblePane(panes, A, 1), false);
  assert.deepEqual(panes.map(p => p.id), ['C', 'B', 'E', 'D', 'A']);

  // Round-trip back restores exact original order including minimized slots
  assert.equal(moveVisiblePane(panes, A, -1), true);
  assert.equal(moveVisiblePane(panes, A, -1), true);
  assert.deepEqual(panes.map(p => p.id), ['A', 'B', 'C', 'D', 'E']);

  // Moving at start with leading minimized pane does not swap into minimized slot
  const lead = [B, A, C];
  assert.equal(moveVisiblePane(lead, A, -1), false);
  assert.deepEqual(lead.map(p => p.id), ['B', 'A', 'C']);

  // Minimized pane or missing pane (index === -1, delta === 1) never corrupts panes[0]
  assert.equal(moveVisiblePane(panes, B, 1), false);
  const ghost = {id: 'G', state: {minimized: false}};
  assert.equal(moveVisiblePane(panes, ghost, 1), false);
  assert.equal(panes[0], A, 'missing pane never corrupts panes[0] to undefined');

  // L1a + L1b wiring contracts in workspace.mjs (preserving v58/v60 declaration order & regexes)
  const wsSrc = readAsset('workspace.mjs');
  assert.match(wsSrc, /function movePane\(pane,delta\)\{if\(!moveVisiblePane\(panes,pane,delta\)\)return false;/);
  assert.ok(wsSrc.indexOf('let focusMode=false') < wsSrc.indexOf('function closeWorkspaceModals()'), 'v60 focusMode declaration order preserved');
  assert.match(wsSrc, /focusEdge\.addEventListener\('pointerleave',scheduleHideFocusTopbar\)/);
  assert.match(wsSrc, /topbarEl\?\.addEventListener\('focusin'/);
  assert.match(wsSrc, /topbarEl\?\.addEventListener\('focusout'/);
  assert.match(wsSrc, /:focus-visible/);
  assert.match(wsSrc, /if\(focusMode&&\$\('layout-menu'\)\.hidden\)scheduleHideFocusTopbar\(\)/);
  assert.match(wsSrc, /if\(focusMode&&topbarEl\?\.contains\(document\.activeElement\)\)document\.activeElement\.blur\?\.\(\)/);
});

// ============================================================================
// 70.2 (L1c + L1g) — Duplicate pane single-open & Vault backup serializeVaultBackup
// ============================================================================

test('70.2 (L1c + L1g): Duplicate pane passes shallow-cloned pdfFile into addPane without double-open; Vault backup uses serializeVaultBackup with compact fallback', () => {
  const wsSrc = readAsset('workspace.mjs');
  // L1c: addPane accepts 5th options arg, shallow-clones pdfFile before setType, and guards async pdfWorkspace.read
  assert.match(wsSrc, /function addPane\(type='note',noteId,state,afterId,\{pdfFile=null,imageFile=null\}=\{\}\)/);
  assert.match(wsSrc, /if\(type==='local-pdf'&&pdfFile\)pane\.pdfFile=\{\.\.\.pdfFile\};/);
  assert.match(wsSrc, /pane\.pdfOpenRequest=request;pdfWorkspace\.read\(pane\.state\.pdfDocumentId\)/);
  assert.doesNotMatch(wsSrc, /duplicate\.pdfFile=pane\.pdfFile/, 'no post-addPane shared mutable pdfFile double-open');

  // L1g: Vault modal backup flushes, checks token, calls serializeVaultBackup with compact fallback & supports browser Blob
  assert.match(wsSrc, /\$\('vault-backup'\)\.onclick=async\(\)=>\{[\s\S]{0,600}flushAll\(\);[\s\S]{0,400}serializeVaultBackup\(backup\)[\s\S]{0,120}serializeVaultBackup\(backup,\{pretty:false\}\)/);
  assert.match(wsSrc, /if\(window\.Native\?\.exportFile\)/);

  // Behavioral check: serializeVaultBackup compact fallback rescues backup that exceeds limit only when pretty-printed
  const payload = {schemaVersion: 1, notes: Array.from({length: 60}, (_, i) => ({id: `n${i}`, title: `T${i}`, source: 'x'}))};
  const compactLen = JSON.stringify(payload).length;
  const prettyLen = JSON.stringify(payload, null, 2).length;
  assert.ok(prettyLen > compactLen);
  const tightLimit = compactLen + Math.floor((prettyLen - compactLen) / 2);
  assert.throws(() => serializeVaultBackup(payload, {limit: tightLimit, pretty: true}), /exceeds 256 MiB/);
  const rescued = serializeVaultBackup(payload, {limit: tightLimit, pretty: false});
  assert.equal(rescued.length, compactLen);
  assert.ok(PORTABLE_BACKUP_LIMIT === 256 * 1024 * 1024);
});

// ============================================================================
// 70.3 (L1d + L1e + L1f) — Render subfile PDF nav, Title Enter, unique modal ID
// ============================================================================

test('70.3 (L1d + L1e + L1f): Render subfile PDF navigation binds to main.tex without breaking highlights; Enter on title focuses visible editor; download modal heading IDs are unique', async () => {
  const appSrc = readAsset('app.mjs');
  // L1d: dedicated latestPDFTargetId/Source + navigationNoteId while keeping highlighter on context.noteId/source
  assert.match(appSrc, /const pdfTargetNote=\(n=activeNote\(\)\)=>compilerTargetNote\(n\);/);
  assert.match(appSrc, /pdfSync=createPDFSync\(\{container:\$\('pdf-preview'\),getSource:\(\)=>pdfTargetNote\(\)\?\.source\?\?'',getNoteId:\(\)=>pdfTargetNote\(\)\?\.id\?\?activeId/);
  assert.match(appSrc, /highlighter\?\.setDocument\(\{bytes:context\.data,source:context\.source,id:context\.noteId,defer:true\}\)/);
  assert.match(appSrc, /pdfSync\?\.setNavigation\(context\.navigation,context\.navigationError,context\.navigationNoteId\|\|context\.noteId/);
  assert.match(appSrc, /if\(navDocId!==activeId\)\{openNote\(navDocId\);if\(activeId!==navDocId\)return;\}/);
  assert.match(appSrc, /getSyncIdentity:\(\)=>\{const target=mode==='pdf'\?pdfTargetNote\(\):activeNote\(\);return \{documentId:target\?\.id\|\|activeId/);

  // Behavioral check of createPDFSync when bound to pdfTargetNote (main.tex) vs mismatched subfile
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const container = dom.makeEl('div');
    dom.doc.body.append(container);
    const errors = [];
    const mainSrc = '\\documentclass{article}\n\\begin{document}\n\\input{chapters/intro}\n\\end{document}\n';
    const subSrc = 'Subfile body only';
    const syncMain = createPDFSync({container, getSource: () => mainSrc, getNoteId: () => 'main-id', onUnavailable: m => errors.push(m)});
    syncMain.setNavigation({source: mainSrc, regions: [{id: 'r1', start: 0, end: 10, text: 'hello'}]}, '', 'main-id');
    // Matching target passes current() (only asks to select text, never falsely says "document changed")
    assert.equal(syncMain.captureSelection(), null);
    assert.ok(errors.every(m => !/changed/i.test(m)), `main.tex target produces zero false "document changed" errors (got: ${JSON.stringify(errors)})`);
    syncMain.destroy();

    errors.length = 0;
    const syncSub = createPDFSync({container, getSource: () => subSrc, getNoteId: () => 'sub-id', onUnavailable: m => errors.push(m)});
    syncSub.setNavigation({source: mainSrc, regions: [{id: 'r1', start: 0, end: 10, text: 'hello'}]}, '', 'main-id');
    const highlighted = await syncSub.highlightSourceRange({start: 0, end: 5});
    assert.ok(!highlighted, 'mismatched subfile target cannot highlight main.tex range');
    assert.ok(errors.some(m => /changed|updating/i.test(m)), `mismatched subfile target triggers stale/changed unavailability (got: ${JSON.stringify(errors)})`);
    syncSub.destroy();
  });

  // L1e: IME-safe Enter focusing visible editor only in live/source
  assert.match(appSrc, /\$\('note-title'\)\.onkeydown=e=>\{if\(e\.key==='Enter'&&!e\.isComposing\)\{e\.preventDefault\(\);\$\('note-title'\)\.blur\(\);if\(!destroyed&&\(mode==='live'\|\|mode==='source'\)\)\$\(mode\+'-editor'\)\?\.focus\(\);\}\};/);

  // L1f: Unique per-pane download-name-heading ID
  assert.doesNotMatch(appSrc, /aria-labelledby="download-name-heading"/);
  assert.doesNotMatch(appSrc, /(?<!-)id="download-name-heading"/);
  assert.match(appSrc, /const downloadHeadingId=\(paneId\|\|uid\(\)\)\+'-download-name-heading';/);
});

// ============================================================================
// 70.4 (L2a + L2b + L2c) — TeXyoN font shim, evicted vs superseded & zero-drift
//      ImageBitmap leak closure on aborted exportPdf
// ============================================================================

test('70.4 (L2a + L2b + L2c): TeXyoN skips commented/verbatim/macro \\begin{document}, reports queued eviction as -255 evicted:true (and triggers live-preview onEvicted), and closes exportPdf ImageBitmaps on abort with byte-identical index.js', async () => {
  // L2a: TeXyoN font-shape shim & virtual shim comment safety
  const capturedFiles = [];
  const adapter2a = new TexyonEngineAdapter({
    createEngine: async () => ({
      async compile(files) {
        capturedFiles.push({...files});
        return {published: true, outcome: 'ok', pageCount: 1, pageSizes: [[400, 600]], rasters: [], stats: {}};
      },
      async exportPdf() { return {pdf: new Uint8Array([37, 80, 68, 70]), tail: []}; },
      async close() {},
    }),
  });
  try {
    const trickyDoc = [
      '\\documentclass{article}',
      '% \\usepackage{inputenc}',
      '% \\begin{document}',
      'foo\\\\% \\begin{document}',
      '\\\\begin{document}',
      '\\newcommand{\\fake}{\\begin{document}}',
      '\\verb|\\begin{document}|',
      '\\begin{comment}\\begin{document}\\end{comment}',
      '\\title{100\\%}\\begin{document}',
      'Body',
      '\\end{document}',
    ].join('\n');
    const res = await adapter2a.compile(trickyDoc, {incrementalKey: 'doc-2a', previewOnly: true});
    assert.equal(res.status, 0);
    const sent = capturedFiles[0];
    assert.equal(sent['inputenc.sty'], undefined, 'commented \\usepackage{inputenc} must not mount inputenc.sty');
    assert.ok(sent['axiomatex-texyon-fonts.tex'], 'font shim mounted');
    const lines = sent['main.tex'].split('\n');
    assert.equal(lines.length, trickyDoc.split('\n').length, 'zero newlines added (SyncTeX line numbers preserved)');
    assert.equal(lines[2], '% \\begin{document}', 'commented \\begin{document} untouched');
    assert.equal(lines[4], '\\\\begin{document}', 'escaped \\\\begin{document} untouched');
    assert.equal(lines[5], '\\newcommand{\\fake}{\\begin{document}}', 'macro-body \\begin{document} untouched');
    assert.equal(lines[8], '\\title{100\\%}\\input{axiomatex-texyon-fonts.tex}\\begin{document}', 'injected right before real \\begin{document}');
  } finally {
    await adapter2a.close();
  }

  // L2b Half 1: queued compile on evicted slot returns status:-255, evicted:true (not superseded:-254)
  let releaseCompileA;
  const adapter2b = new TexyonEngineAdapter({
    createEngine: async () => ({
      async compile() {
        await new Promise(res => { releaseCompileA = res; });
        return {published: true, outcome: 'ok', pageCount: 1, pageSizes: [[400, 600]], rasters: [], stats: {}};
      },
      async close() {},
    }),
  });
  try {
    const pA = adapter2b.compile('\\documentclass{article}\\begin{document}A\\end{document}', {incrementalKey: 'slot-1', previewOnly: true});
    await new Promise(r => setTimeout(r, 15));
    const pB = adapter2b.compile('\\documentclass{article}\\begin{document}B\\end{document}', {incrementalKey: 'slot-1', previewOnly: true});
    await adapter2b._evictSlot('slot-1', null, {immediate: true});
    releaseCompileA?.();
    const [resA, resB] = await Promise.all([pA, pB]);
    assert.equal(resA.status, -255);
    assert.equal(resA.evicted, true);
    assert.equal(resB.status, -255, 'queued compile on evicted slot returns -255');
    assert.equal(resB.evicted, true, 'queued compile on evicted slot sets evicted: true');
    assert.equal(resB.superseded, undefined, 'queued compile on evicted slot is not misreported as superseded');
  } finally {
    await adapter2b.close();
  }

  // L2b Half 2: texyon-live-preview scheduleContinueTail invokes onEvicted on active frame, never on stale frame
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const container = dom.makeEl('div');
    const scrollRoot = dom.makeEl('div');
    scrollRoot.append(container);
    dom.doc.body.append(scrollRoot);
    const evictedKeys = [];
    const previewErrors = [];
    let releaseTail;
    const typesetter = {
      async continueTeXyoNTail() {
        await new Promise(res => { releaseTail = res; });
        return {status: -255, evicted: true, result: null};
      },
      async rasterTeXyoNPages() { return {status: 0, rasters: []}; },
    };
    const preview = createTexyonLivePreview({
      typesetter, container, scrollRoot,
      onEvicted: key => evictedKeys.push(key),
      onError: err => previewErrors.push(err),
    });
    try {
      // Active frame eviction fires onEvicted
      preview.applyPreview({
        slotKey: 'note-A', compileToken: 1, pageCount: 2,
        pageSizes: [[400, 600], [400, 600]], rasters: [], tailPending: true,
      }, 600, {});
      await new Promise(r => setTimeout(r, 120));
      releaseTail?.();
      await new Promise(r => setTimeout(r, 25));
      assert.deepEqual(evictedKeys, ['note-A'], 'active frame tail eviction fires onEvicted');

      // Stale frame eviction after switching to note-B MUST NOT fire onEvicted
      evictedKeys.length = 0;
      releaseTail = null;
      preview.applyPreview({
        slotKey: 'note-A', compileToken: 2, pageCount: 2,
        pageSizes: [[400, 600], [400, 600]], rasters: [], tailPending: true,
      }, 600, {});
      await new Promise(r => setTimeout(r, 120));
      preview.applyPreview({
        slotKey: 'note-B', compileToken: 1, pageCount: 1,
        pageSizes: [[400, 600]], rasters: [], tailPending: false,
      }, 600, {});
      releaseTail?.();
      await new Promise(r => setTimeout(r, 25));
      assert.deepEqual(evictedKeys, [], 'stale note-A tail eviction never triggers onEvicted after switching to note-B');
      assert.deepEqual(previewErrors, [], 'createTexyonLivePreview must complete with zero swallowed runtime errors');
    } finally {
      preview.destroy();
    }
  });

  // L2c: Aborted multi-pass TeXyoN exportPdf closes EVERY ImageBitmap from pass 1 & aborted pass 2 with 0 edits to vendored index.js
  const prov = JSON.parse(readRoot('third-party', 'texyon-provenance.json'));
  const indexProv = prov.runtimeFiles?.['app/src/main/assets/tex/texyon/index.js'];
  assert.ok(indexProv?.sha256, 'texyon-provenance.json must record runtimeFiles sha256 for app/src/main/assets/tex/texyon/index.js');
  const actualIndexSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(ASSETS, 'tex', 'texyon', 'index.js'))).digest('hex');
  assert.equal(actualIndexSha, indexProv.sha256, 'vendored tex/texyon/index.js remains 100% byte-identical');

  const closedBitmaps = [];
  const makeFakeBitmap = id => ({id, width: 10, height: 10, closed: false, close() { this.closed = true; closedBitmaps.push(id); }});
  const bmp1 = makeFakeBitmap('p1-a'), bmp2 = makeFakeBitmap('p1-b'), bmp3 = makeFakeBitmap('p2-aborted');
  let fullPassCount = 0;
  const prevWorker = globalThis.Worker;
  const prevLoc = globalThis.location;
  globalThis.location = {href: 'file:///E:/AxiomaTeX/1-Active-Workspace/app/src/main/assets/index.html', origin: 'null'};
  globalThis.Worker = class FakeTexyonWorker {
    constructor() { this.terminated = false; }
    postMessage(msg) {
      queueMicrotask(() => {
        if (this.terminated) return;
        if (msg.kind === 'init' || msg.kind === 'resources' || msg.kind === 'shutdown') {
          this.onmessage?.({data: {kind: 'ok', id: msg.id}});
        } else if (msg.kind === 'compile') {
          this.onmessage?.({data: {kind: 'compiled', id: msg.id, result: {published: true, outcome: 'ok', pageCount: 1, pageSizes: [[400, 600]], rasters: [], stats: {}}}});
        } else if (msg.kind === 'fullPass') {
          fullPassCount++;
          if (fullPassCount === 1) {
            this.onmessage?.({data: {kind: 'passed', id: msg.id, changed: true, result: {aborted: null, rasters: [{index: 0, scale: 1, bitmap: bmp1}, {index: 1, scale: 1, bitmap: bmp2}]}}});
          } else {
            this.onmessage?.({data: {kind: 'passed', id: msg.id, changed: false, result: {aborted: 'max iterations', rasters: [{index: 0, scale: 1, bitmap: bmp3}]}}});
          }
        }
      });
    }
    terminate() { this.terminated = true; }
  };
  const adapter2c = new TexyonEngineAdapter({
    baseUrl: new URL('../app/src/main/assets/tex/texyon/', import.meta.url).href,
  });
  try {
    const compiled = await adapter2c.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {incrementalKey: 'slot-2c', previewOnly: true});
    assert.equal(compiled.status, 0);
    const exported = await adapter2c.exportPdf('slot-2c');
    assert.equal(exported.status, 1, 'aborted multi-pass exportPdf returns failure status');
    assert.equal(bmp1.closed, true, 'pass 1 bitmap 1 closed despite pass 2 abort');
    assert.equal(bmp2.closed, true, 'pass 1 bitmap 2 closed despite pass 2 abort');
    assert.equal(bmp3.closed, true, 'aborted pass 2 bitmap closed');
  } finally {
    await adapter2c.close();
    if (prevWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevWorker;
    if (prevLoc === undefined) delete globalThis.location; else globalThis.location = prevLoc;
  }
});

// ============================================================================
// 70.5 (L2d + L2e) — tex-error extensions/79-col wrap & bindTextareaPreview IME
// ============================================================================

test('70.5 (L2d + L2e): compilerError attributes .ltx/.ldf/.lua/.bbx and 79-col wrapped package paths properly; bindTextareaPreview respects IME composition', async () => {
  // L2d: newly supported extensions
  for (const [ext, fname] of [['.ltx', '/texmf/expl3.ltx'], ['.ldf', '/texmf/english.ldf'], ['.lua', '/texmf/fontspec.lua'], ['.bbx', '/texmf/numeric.bbx']]) {
    const log = `(./main.tex (${fname}\n! Undefined control sequence.\nl.42 \\badmacro\n`;
    const err = compilerError(log);
    assert.equal(err.file, fname, `recognized ${ext}`);
    assert.equal(err.isMain, false, `${ext} error not misattributed to main.tex`);
    assert.equal(err.line, 42);
  }

  // L2d: 79-col wrapped package path
  const wrappedLog = `(./main.tex (/texlive/texmf-dist/tex/latex/fontspec/fontspec-xetex.s\nty\n! Package fontspec Error: Missing font.\nl.108 \\foo\n`;
  const wrappedErr = compilerError(wrappedLog);
  assert.equal(wrappedErr.file, '/texlive/texmf-dist/tex/latex/fontspec/fontspec-xetex.sty');
  assert.equal(wrappedErr.isMain, false);

  // L2d: wrapped path followed by ')' still pops cleanly so later error in main.tex has isMain === true
  const closedWrapLog = `(./main.tex (/texlive/texmf-dist/tex/latex/fontspec/fontspec-xetex.s\nty)\n! Undefined control sequence.\nl.7 \\oops\n`;
  const mainErr = compilerError(closedWrapLog);
  assert.equal(mainErr.file, './main.tex');
  assert.equal(mainErr.isMain, true);
  assert.equal(mainErr.line, 7);

  // L2d: unwrapped (./main.tex\nfoo.sty does NOT merge
  const unwrappedLog = `(./main.tex\nfoo.sty\n! Undefined control sequence.\nl.9 \\bad\n`;
  const unwrappedErr = compilerError(unwrappedLog);
  assert.equal(unwrappedErr.file, './main.tex');
  assert.equal(unwrappedErr.isMain, true);

  // L2e: bindTextareaPreview IME composition handling
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const ta = dom.makeEl('textarea');
    ta.value = '$x+1$';
    ta.selectionStart = 2;
    ta.selectionEnd = 2;
    dom.doc.body.append(ta);
    ta.focus();
    let renderCalls = 0;
    const bound = bindTextareaPreview({
      element: ta,
      onNeedRender: () => { renderCalls++; },
    });
    try {
      // Initial refresh opens preview and requests render
      bound.refresh();
      assert.equal(renderCalls, 1);
      // User dismisses with Escape (sets dismissedStart)
      bound.dismiss();
      assert.equal(bound.preview.panel.hidden, true);
      // IME compositionstart hides without clearing dismissedStart, and suppresses input/refresh
      ta.dispatchEvent({type: 'compositionstart'});
      ta.value = '$x+2$';
      ta.dispatchEvent({type: 'input', isComposing: true});
      bound.refresh();
      await new Promise(r => setTimeout(r, 310));
      assert.equal(renderCalls, 1, 'no preview render requested during IME composition');

      // Moving to a different equation and finishing composition resumes normally
      ta.value = 'abc $y^2$';
      ta.selectionStart = 6;
      ta.selectionEnd = 6;
      ta.dispatchEvent({type: 'compositionend'});
      await new Promise(r => setTimeout(r, 310));
      assert.equal(renderCalls, 2, 'compositionend resumes preview scheduling');

      // Blur mid-composition resets composing so subsequent focus/refresh works
      ta.dispatchEvent({type: 'compositionstart'});
      ta.dispatchEvent({type: 'blur'});
      ta.focus();
      ta.value = 'abc $z^3$';
      ta.selectionStart = 6;
      ta.selectionEnd = 6;
      bound.refresh();
      assert.equal(renderCalls, 3, 'blur mid-composition resets composing state cleanly');
    } finally {
      bound.destroy();
    }
  });
});

// ============================================================================
// 70.6 (L2f + L2g + L2h) — Indented Markdown \end{verbatim}, custom-commands
//      submit error & note-discovery-ui Save search limit 100
// ============================================================================

test('70.6 (L2f + L2g + L2h): indented Markdown code blocks guard \\end{verbatim}, custom-commands preserves specific submit error, and note-discovery keeps Save search disabled at 100', async () => {
  // L2f: indented 4-space & tab code blocks with \end{verbatim} and spaced \end{ verbatim }
  const md1 = 'Intro\n\n    line 1\n    \\end{verbatim}\n    line 3\n';
  const conv1 = prepareMarkdownImport({files: [{path: 'a.md', source: md1}]}).notes[0].source;
  assert.doesNotMatch(conv1, /\\begin\{verbatim\}/, 'indented block with \\end{verbatim} uses texttt fallback');
  assert.match(conv1, /\\noindent\\texttt\{/);

  const md2 = 'Intro\n\n\t\\end{ verbatim }\n';
  const conv2 = prepareMarkdownImport({files: [{path: 'b.md', source: md2}]}).notes[0].source;
  assert.doesNotMatch(conv2, /\\begin\{verbatim\}/, 'tab-indented block with spaced \\end{ verbatim } uses texttt fallback');

  const md3 = 'Intro\n\n    const x = 1;\n';
  const conv3 = prepareMarkdownImport({files: [{path: 'c.md', source: md3}]}).notes[0].source;
  assert.match(conv3, /\\begin\{verbatim\}[\s\S]*const x = 1;[\s\S]*\\end\{verbatim\}/, 'ordinary indented block keeps verbatim');

  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    // L2g: custom-commands preserves specific buildCommandDeclaration error on submit
    const host = dom.makeEl('div');
    dom.doc.body.append(host);
    const ctx = {noteId: 'n1', mode: 'source', source: '', preamble: '', vaultToken: 'tok-cmd'};
    const panel = createCommandPanel({
      root: host,
      container: host,
      getContext: () => ctx,
      apply: () => true,
      onOpenPreamble: () => {},
    });
    try {
      panel.element.open = true;
      panel.refresh();
      const addTheoremBtn = panel.element.querySelectorAll('button').find(b => b.textContent.includes('Theorem'));
      assert.ok(addTheoremBtn, '+ Theorem button exists');
      addTheoremBtn.click();
      const form = host.querySelector('.command-dialog form') || host.querySelector('form');
      assert.ok(form, 'command dialog form opened');
      const inputs = form.querySelectorAll('input');
      inputs[0].value = 'prop'; // valid theorem env name
      inputs[1].value = '';     // missing printed heading -> specific error!
      form.dispatchEvent({type: 'submit'});
      const errText = host.querySelector('.command-error').textContent;
      assert.match(errText, /printed heading/i, `specific validation error preserved (got: "${errText}")`);
      assert.doesNotMatch(errText, /Enter one complete command/, 'generic raw-mode error did not overwrite specific error');
    } finally {
      panel.destroy();
    }

    // L2h: note-discovery-ui keeps Save search disabled at SAVED_SEARCH_LIMIT (100) on open()
    const saved100 = Array.from({length: 100}, (_, i) => ({id: `s${i}`, name: `Search ${i}`, query: `q${i}`, scope: 'all'}));
    const dStore = {
      info: {token: 'tok-100', name: 'Vault100'},
      current: {notes: [{id: 'n1', title: 'Alpha', source: 'hello', updatedAt: 1}], settings: {savedSearches: saved100}},
      subscribe() { return () => {}; },
    };
    const discovery = createNoteDiscovery({store: dStore});
    try {
      const dlg = dom.doc.body.querySelector('.note-search-dialog');
      const searchInput = dlg.querySelectorAll('input').find(i => i.type === 'search');
      const saveBtn = dlg.querySelectorAll('button').find(b => b.textContent.includes('Save search'));
      assert.ok(searchInput && saveBtn);
      searchInput.value = 'alpha';
      discovery.open();
      assert.equal(saveBtn.disabled, true, 'Save search stays disabled on open() at limit 100 even with non-empty query');
    } finally {
      discovery.destroy();
    }
  }, {withWorker: true});
});

// ============================================================================
// 70.7 (L3a + L3b + L3c) — Figure Studio Ctrl+Shift+}/{, layer-scoped reorderZ
//      & spring-mass wall hatching direction
// ============================================================================

test('70.7 (L3a + L3b + L3c): Ctrl+Shift+}/{ triggers Z-order while ignoring AltGr, reorderZ stays within active layer & skips no-ops, and spring-mass wall ticks point left', () => {
  // L3c: spring-mass wall hatching points strictly leftward (< wallX)
  const springTpl = DRAWING_TEMPLATES.find(t => t.id === 'spring-mass');
  assert.ok(springTpl);
  let seq = 0;
  const tplItems = springTpl.build({cx: 480, cy: 320, layerId: 'layer-1', idFactory: p => `${p}-${++seq}`, useMath: false});
  const wall = tplItems.find(i => i.type === 'hatched-plane' && i.x1 === i.x2);
  assert.ok(wall, 'vertical hatched wall found');
  const geom = shapeGeometry(wall);
  const tickTips = (geom.extraPaths?.[0] || []).filter(cmd => cmd.op === 'L');
  assert.ok(tickTips.length >= 3, `wall has hatch ticks (got ${tickTips.length})`);
  for (const tip of tickTips) {
    assert.ok(tip.x < wall.x1 - 5, `wall tick tip x=${tip.x} must point strictly left of wallX=${wall.x1}`);
  }

  // L3a + L3b: Figure Studio runtime Z-order & Ctrl+Shift+}/{ shortcuts
  const dom = makeRichDom();
  const root = dom.makeEl('div');
  dom.doc.body.append(root);
  const initial = normalizeDrawingProject({
    width: 960, height: 640,
    activeLayerId: 'layer-1',
    layers: [
      {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
      {id: 'layer-2', name: 'Layer 2', visible: true, locked: false},
    ],
    items: [
      {id: 'a1', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 60, y1: 60, x2: 140, y2: 120},
      {id: 'b1', type: 'rectangle', layerId: 'layer-2', color: '#dc2626', thickness: 2, x1: 260, y1: 60, x2: 340, y2: 120},
      {id: 'b2', type: 'rectangle', layerId: 'layer-2', color: '#15803d', thickness: 2, x1: 360, y1: 60, x2: 440, y2: 120},
      {id: 'a2', type: 'rectangle', layerId: 'layer-1', color: '#7c3aed', thickness: 2, x1: 160, y1: 60, x2: 240, y2: 120},
    ],
  });
  let changes = 0;
  const panel = createDrawingPanel({root, project: initial, onChange: () => { changes++; }});
  try {
    const q = sel => root.querySelector(sel);
    const panelEl = q('.drawing-panel');
    const overlay = q('[data-dp="overlay"]');

    // Select a1 on layer-1 (border hit at x=60, y=90)
    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 90});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 90});

    // L3b: reorderZ('up') moves a1 past a2 within layer-1 in ONE step without touching layer-2 slots!
    changes = 0;
    q('[data-dp="order-up"]').click();
    assert.deepEqual(panel.getProject().items.map(i => i.id), ['a2', 'b1', 'b2', 'a1'], 'single up moved a1 past a2 within layer-1 only');
    assert.equal(changes, 1);

    // Clicking up again when already top of layer-1 is a no-op (zero spurious undo/commit)
    q('[data-dp="order-up"]').click();
    assert.equal(changes, 1, 'no-op reorderZ does not commit spurious undo entry');

    // L3a: AltGr (ctrlKey + altKey + shiftKey + '}') MUST NOT fire
    panelEl.dispatchEvent({type: 'keydown', ctrlKey: true, altKey: true, shiftKey: true, key: '{', code: 'BracketLeft', target: overlay});
    assert.deepEqual(panel.getProject().items.map(i => i.id), ['a2', 'b1', 'b2', 'a1'], 'AltGr does not trigger Z-order');

    // L3a: Real browser Ctrl+Shift+{ (BracketLeft) sends a1 back within layer-1
    panelEl.dispatchEvent({type: 'keydown', ctrlKey: true, shiftKey: true, key: '{', code: 'BracketLeft', target: overlay});
    assert.deepEqual(panel.getProject().items.map(i => i.id), ['a1', 'b1', 'b2', 'a2'], 'Ctrl+Shift+{ sent a1 to back of layer-1');

    // L3a: Real browser Ctrl+Shift+} (BracketRight) brings a1 to front within layer-1
    panelEl.dispatchEvent({type: 'keydown', ctrlKey: true, shiftKey: true, key: '}', code: 'BracketRight', target: overlay});
    assert.deepEqual(panel.getProject().items.map(i => i.id), ['a2', 'b1', 'b2', 'a1'], 'Ctrl+Shift+} brought a1 to front of layer-1');
  } finally {
    panel.destroy();
    clearDrawingClipboard();
  }
});

// ============================================================================
// 70.8 (L3d + L3e) — TikZ sub-path/arrowhead opacity & drawing-vector-math W n
// ============================================================================

test('70.8 (L3d + L3e): exportDrawingTikZ carries opacity onto pen dots, line arrows/arrowMid, hollow dots, extraPaths/extraFilled & polyline arrows; mathVectorSVG clears pendingClip on empty W n', async () => {
  // L3d: translucent items (opacity: 0.5)
  const translucent = normalizeDrawingProject({
    width: 400, height: 300,
    items: [
      {id: 'p1', type: 'pen', layerId: 'layer-1', color: '#111827', thickness: 3, opacity: 0.5, points: [{x: 20, y: 20}]},
      {id: 'l1', type: 'line', layerId: 'layer-1', color: '#2563eb', thickness: 2, opacity: 0.5, x1: 40, y1: 40, x2: 140, y2: 40, arrowEnd: 'stealth', arrowMid: 'forward'},
      {id: 'd1', type: 'point-dot', layerId: 'layer-1', color: '#dc2626', thickness: 2, opacity: 0.5, hollow: true, x1: 160, y1: 34, x2: 172, y2: 46},
      {id: 'h1', type: 'hatched-plane', layerId: 'layer-1', color: '#334155', thickness: 2, opacity: 0.5, x1: 40, y1: 100, x2: 140, y2: 100},
      {id: 'f1', type: 'field-out', layerId: 'layer-1', color: '#15803d', thickness: 2, opacity: 0.5, x1: 180, y1: 80, x2: 210, y2: 110},
      {id: 'pl1', type: 'polyline', layerId: 'layer-1', color: '#7c3aed', thickness: 2, opacity: 0.5, arrowEnd: 'filled', points: [{x: 40, y: 150}, {x: 100, y: 180}, {x: 160, y: 150}]},
    ],
  });
  const codeHalf = exportDrawingTikZ(translucent, {crop: true}).code;
  const cmdLines = codeHalf.split('\n').filter(l => /^\s*\\(?:draw|fill)\[/.test(l));
  assert.ok(cmdLines.length >= 10, `expected >= 10 TikZ draw/fill lines, got ${cmdLines.length}`);
  for (const line of cmdLines) {
    assert.match(line, /(?:draw opacity|fill opacity|opacity)=0\.5/, `every sub-path/arrowhead line must carry opacity=0.5 (missed: ${line})`);
  }

  // Opaque items emit zero opacity suffixes
  const opaque = normalizeDrawingProject({
    width: 400, height: 300,
    items: [
      {id: 'l2', type: 'line', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 40, y1: 40, x2: 140, y2: 40, arrowEnd: 'stealth'},
      {id: 'h2', type: 'hatched-plane', layerId: 'layer-1', color: '#334155', thickness: 2, x1: 40, y1: 100, x2: 140, y2: 100},
    ],
  });
  const codeFull = exportDrawingTikZ(opaque, {crop: true}).code;
  assert.doesNotMatch(codeFull, /opacity=/, 'opaque items keep zero-diff TikZ output without opacity options');

  // L3e: empty W n (OPS.clip + OPS.endPath) must clear pendingClip so next painted path is NOT clipped
  const OPS = {clip: 10, eoClip: 11, endPath: 12, constructPath: 13, fill: 14, rectangle: 15};
  const fakePdfjs = {OPS};
  const fakeDoc = {
    numPages: 1,
    async getPage() {
      return {
        rotate: 0,
        view: [0, 0, 100, 50],
        getViewport: () => ({width: 100, height: 50}),
        async getOperatorList() {
          return {
            // Empty clip + endPath (W n), then real rectangle + fill
            fnArray: [OPS.clip, OPS.endPath, OPS.rectangle, OPS.fill],
            argsArray: [[], [], [10, 10, 40, 20], []],
          };
        },
      };
    },
  };
  const vector = {
    pdfBytes: new Uint8Array([37, 80, 68, 70]),
    pageIndex: 0,
    pageWidthPt: 100,
    pageHeightPt: 50,
    crop: {x: 0, y: 0, width: 100, height: 50},
  };
  const svgOut = await mathVectorSVG(vector, {prefix: 'test70', pdfjs: fakePdfjs, document: fakeDoc});
  assert.equal(svgOut.pathCount, 1, 'subsequent rectangle painted cleanly');
  assert.doesNotMatch(svgOut.svg, /<clipPath\b/, 'empty W n cleared pendingClip and did NOT turn next painted path into a clipPath');
});

// ============================================================================
// 70.9 (L3f + L3g) — local-pdf-viewer numPages>5000 cleanup & notation-workflow
//      zero-regular-notes vault safety
// ============================================================================

test('70.9 (L3f + L3g): local-pdf-viewer clears pdf & destroys task when numPages > 5000 or open fails; notation-workflow opens safely on a vault with zero regular notes', async () => {
  // L3f: verify source ordering (numPages check BEFORE pdf=loaded + full catch cleanup + v46 asset URLs)
  const pdfViewerSrc = readAsset('local-pdf-viewer.mjs');
  const checkIdx = pdfViewerSrc.indexOf('if(loaded.numPages>5000)');
  const assignIdx = pdfViewerSrc.indexOf('pdf=loaded;');
  assert.ok(checkIdx > 0 && assignIdx > checkIdx, 'loaded.numPages > 5000 checked BEFORE assigning pdf = loaded');
  assert.match(pdfViewerSrc, /catch\(error\)\{[\s\S]{0,400}if\(loading===task\)loading=null;pdf=null;documentId=null;[\s\S]{0,200}if\(task\)await task\.destroy\(\)\.catch\(\(\)=>\{\}\);/);

  // Behavioral check: local-pdf-viewer open() on corrupt PDF cleans up and reports error cleanly
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const errs = [];
    const viewer = createLocalPDFViewer({root, name: 'broken.pdf', onError: m => errs.push(m)});
    try {
      const ok = await viewer.open({name: 'broken.pdf', bytes: new TextEncoder().encode('%PDF-1.4\ncorrupt-body')});
      assert.equal(ok, false);
      assert.ok(errs.length >= 1, 'error surfaced via onError');
      const pageInput = root.querySelectorAll('input').find(i => i.type === 'number');
      assert.ok(pageInput, 'page input exists');
      assert.equal(pageInput.disabled, true, 'page input remains disabled after failed open');
    } finally {
      viewer.destroy();
    }

    // L3g: notation-workflow on Beamer slide in a vault with ZERO regular notes (only Beamer + PDF)
    const deck = createBeamerDeck({title: 'Only Deck'});
    const nStore = {
      info: {token: 'tok-zero', name: 'BeamerOnlyVault'},
      current: {
        notes: [
          {id: 'd1', title: 'Only Deck', kind: 'beamer', source: deck.source, beamer: deck.beamer, preamble: '', updatedAt: 1},
          {id: 'p1', title: 'Paper.pdf', kind: 'pdf', source: '', pdfDocument: {id: 'p1', fileName: 'Paper.pdf', sha256: '0'.repeat(64), pageCount: 1, annotations: []}, updatedAt: 1},
        ],
        settings: {},
      },
    };
    const parsedDeck = parseBeamerDeck(deck.source, deck.beamer);
    const frame = parsedDeck.frames.find(f => !f.isTitlePage) || parsedDeck.frames[0];
    const nw = createNotationWorkflow({store: nStore, root: dom.doc.body});
    try {
      await nw.open({noteId: 'd1', frameId: frame.id, start: 0, end: 0, source: frame.body});
      const q = name => nw.element.querySelector(`[data-notation="${name}"]`);
      assert.equal(q('note').disabled, true, 'note dropdown disabled when vault has zero regular notes');
      assert.equal(q('excerpt').disabled, true, 'excerpt button disabled when incoming is null');
      assert.equal(q('whole').disabled, true, 'whole button disabled when incoming is null');
      assert.match(q('status').textContent, /No source notes are available/i);
      // Dispatching click events directly even bypassing disabled must never throw TypeError
      assert.doesNotThrow(() => {
        q('whole').dispatchEvent({type: 'click'});
        q('excerpt').dispatchEvent({type: 'click'});
      });
    } finally {
      nw.dispose();
    }
  });
});

// ============================================================================
// 70.10 (L3h + L3i + L3j + L3k + L3l) — ProjectFileStore bigint cache, dynamic
//       installer docs, POSIX PDFJS resources, .gitattributes parity & icon 1:1
// ============================================================================

test('70.10 (L3h–L3l): ProjectFileStore detects same-size ctimeNs changes via bigint stat; tools packaging/resource scripts & icon 1-to-1 bijection are hardened', async t => {
  // L3h: ProjectFileStore _readCache uses bigint {mtimeNs, ctimeNs, size, dev, ino} and catches same-size mtime-preserved updates
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'axiom-v70-l3h-'));
  t.after(() => fs.rmSync(tmpDir, {recursive: true, force: true}));
  const vs = new DesktopVaultStore({userData: tmpDir});
  const token = vs.info().token;
  const pfs = new ProjectFileStore({vaultStore: vs, assetsPath: ASSETS});
  const written = pfs.write({vaultToken: token, name: 'macros.sty', source: '\\newcommand{\\foo}{AAA}\n'});
  assert.equal(written.ok, true);
  const read1 = pfs.read({vaultToken: token, name: 'macros.sty'});
  assert.equal(read1.file.source, '\\newcommand{\\foo}{AAA}\n');
  assert.equal(pfs._readCache.size, 1);
  const cachedEntry = [...pfs._readCache.values()][0];
  assert.equal(typeof cachedEntry.mtimeNs, 'bigint', 'cache records BigInt mtimeNs');
  assert.equal(typeof cachedEntry.ctimeNs, 'bigint', 'cache records BigInt ctimeNs');
  assert.equal(typeof cachedEntry.dev, 'bigint', 'cache records BigInt dev');
  assert.equal(typeof cachedEntry.ino, 'bigint', 'cache records BigInt ino');

  // Overwrite with exact same byte length while preserving original mtime via utimesSync -> ctimeNs advances on NTFS!
  const filePath = [...pfs._readCache.keys()][0];
  const origStat = fs.lstatSync(filePath);
  await new Promise(r => setTimeout(r, 25));
  fs.writeFileSync(filePath, '\\newcommand{\\foo}{BBB}\n', 'utf8');
  fs.utimesSync(filePath, origStat.atime, origStat.mtime);
  const read2 = pfs.read({vaultToken: token, name: 'macros.sty'});
  assert.equal(read2.file.source, '\\newcommand{\\foo}{BBB}\n', 'same-size mtime-preserved edit invalidated via ctimeNs');

  // L3i: tools/package-installer.py dynamically discovers docs/RELEASE-*.md and uses UTF-8
  const packInstaller = readRoot('tools', 'package-installer.py');
  assert.match(packInstaller, /def discover_release_docs\(/);
  assert.match(packInstaller, /read_text\(encoding='utf-8'\)/);
  assert.doesNotMatch(packInstaller, /docs\/RELEASE-1\.21\.md/, 'no hardcoded docs/RELEASE-1.21.md in package-installer.py');

  // L3j: tools/prepare-pdf-reader-resources.py emits POSIX '/' and UTF-8 LF
  const prepPdf = readRoot('tools', 'prepare-pdf-reader-resources.py');
  assert.match(prepPdf, /relative\.as_posix\(\)/);
  assert.match(prepPdf, /encoding='utf-8',\s*newline='\\n'/);
  assert.doesNotMatch(prepPdf, /'path':\s*str\(relative\)/);

  // L3k: tools/package-source.py & tools/test-build-inputs.py both include .gitattributes
  const packSrc = readRoot('tools', 'package-source.py');
  const testBuild = readRoot('tools', 'test-build-inputs.py');
  assert.ok(packSrc.includes("'.gitattributes'"), 'package-source.py includes .gitattributes');
  assert.ok(testBuild.includes("'.gitattributes'"), 'test-build-inputs.py includes .gitattributes');
  assert.ok(fs.existsSync(path.join(ROOT, '.gitattributes')), '.gitattributes exists at workspace root');

  // L3l: tools/verify-windows-package.cjs checks sorted 1-to-1 multiset bijection (rejects duplicates!)
  const verifyWin = readRoot('tools', 'verify-windows-package.cjs');
  assert.match(verifyWin, /const expectedIconDigests=expectedIcons\.map\(icon=>icon\.digest\)\.sort\(\);/);
  assert.match(verifyWin, /const actualDigests=items\.map\(iconDigest\)\.sort\(\);/);
  assert.match(verifyWin, /actualDigests\.every\(\(digest,index\)=>digest===expectedIconDigests\[index\]\)/);
  // Behavioral check of the bijection logic
  const bijectionMatch = (expected, actual) => {
    if (actual.length !== expected.length) return false;
    const e = [...expected].sort(), a = [...actual].sort();
    return a.every((d, i) => d === e[i]);
  };
  assert.equal(bijectionMatch(['h1', 'h2', 'h3'], ['h3', 'h1', 'h2']), true, 'reordered 1-to-1 bijection passes');
  assert.equal(bijectionMatch(['h1', 'h2', 'h3'], ['h1', 'h1', 'h1']), false, 'duplicate-frame set is rejected');
});
