import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {activeAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {resolveRenderAttachmentHints, createRenderFileTree} from '../app/src/main/assets/render-file-tree.mjs';
import {beamerFragileSource, setBeamerFrameFontSize, createBeamerDeck, parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {createBeamerWorkspace, newBeamerNote, DeckSession} from '../app/src/main/assets/beamer-workspace.mjs';
import {normalizeDrawingProject} from '../app/src/main/assets/drawing-model.mjs';
import {createDrawingPanel, clearDrawingClipboard} from '../app/src/main/assets/drawing-panel.mjs';
import {exportDrawingTikZ} from '../app/src/main/assets/drawing-tikz-export.mjs';
import {buildMathPlotItems} from '../app/src/main/assets/drawing-plotter.mjs';
import {scanLatex, extractLatexContext, wikiLinkRanges, formatLatexTitle} from '../app/src/main/assets/core.mjs';
import {tokenizeLatex, findDelimiterMatches} from '../app/src/main/assets/editor-tools.mjs';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {inferredUsedPackages} from '../app/src/main/assets/package-preamble.mjs';
import {createNoteDiscovery} from '../app/src/main/assets/note-discovery-ui.mjs';
import {DiscoveryWorkerState} from '../app/src/main/assets/note-discovery-worker.mjs';
import {createEmbedWorkflow} from '../app/src/main/assets/embed-ui.mjs';
import {proseWords} from '../app/src/main/assets/language-core.mjs';
import {projectFileUsage, createProjectFilesUI} from '../app/src/main/assets/project-files.mjs';
import {GraphView} from '../app/src/main/assets/graph.mjs';
import {createCraftSelect} from '../app/src/main/assets/craft-select.mjs';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';
import {createNotationWorkflow} from '../app/src/main/assets/notation-workflow.mjs';
import {createPDFWorkspace} from '../app/src/main/assets/pdf-workspace.mjs';
import {createDerivationWorkflow} from '../app/src/main/assets/derivation-workflow.mjs';
import {createReplayAnchor, createReplaySteps, makeDerivationPresentation} from '../app/src/main/assets/derivation-replay.mjs';
import {stripCssComments} from './test-helpers.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');
const readRoot = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

const {VaultStore: DesktopVaultStore} = require('../desktop/vault-store.cjs');
const {isPathInsideRoot, parseStoreAssetsArg} = require('../tools/generate-brand-icons.cjs');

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

/** Flexible lightweight DOM shim supporting innerHTML parsing, focus, selectors, popovers & events. */
function makeRichDom({withPopover = false, innerWidth = 1024, innerHeight = 720} = {}) {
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
    let popoverOpen = false;
    const styleObj = {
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
          el.dataset[camel] = sv;
        }
      },
      setAttributeNS(_ns, k, v) { el.setAttribute(k, v); },
      removeAttribute(k) { attrMap.delete(k); },
      removeAttributeNS(_ns, k) { attrMap.delete(k); },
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
      insertBefore(n, ref) {
        const idx = el.childNodes.indexOf(ref);
        if (idx < 0) { el.append(n); return n; }
        n.parentNode = el;
        el.childNodes.splice(idx, 0, n);
        if (el.tagName === 'SELECT' && n.tagName === 'OPTION') {
          const oIdx = el.options.indexOf(ref);
          if (oIdx < 0) el.options.push(n); else el.options.splice(oIdx, 0, n);
        }
        return n;
      },
      after(...nodes) {
        if (!el.parentNode) return;
        const idx = el.parentNode.childNodes.indexOf(el);
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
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
        if (wasOpen) el.dispatchEvent({type: 'close', target: el, preventDefault() {}, stopPropagation() {}});
      },
      focus() { doc.activeElement = el; },
      select() {},
      scrollIntoView() {},
      getBoundingClientRect() {
        return el._rect || {left: 100, top: 100, right: 100 + el.offsetWidth, bottom: 100 + el.offsetHeight, width: el.offsetWidth, height: el.offsetHeight};
      },
      click() {
        if (el.disabled) return;
        if (el.tagName === 'INPUT' && el.type === 'checkbox') {
          el.checked = !el.checked;
          el.dispatchEvent({type: 'change', target: el, preventDefault() {}, stopPropagation() {}});
        }
        el.dispatchEvent({type: 'click', target: el, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}});
      },
      matches(selector) {
        if (selector === ':popover-open') return popoverOpen;
        return selector.split(',').map(s => s.trim()).filter(Boolean).some(part => {
          // Handle simple compound selectors: tag.cls[attr="val"]:checked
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
            } else if (tok === ':popover-open') {
              if (!popoverOpen) return false;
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

    if (withPopover) {
      el.showPopover = () => { popoverOpen = true; };
      el.hidePopover = () => { popoverOpen = false; };
    }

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
    innerWidth,
    innerHeight,
    navigator: {clipboard: {writes: [], writeText(t) { this.writes.push(t); return Promise.resolve(); }}},
    requestAnimationFrame: cb => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    btoa: globalThis.btoa,
    confirm: () => true,
    matchMedia: () => ({matches: false}),
    getComputedStyle: () => ({getPropertyValue: () => ''}),
    performance: globalThis.performance,
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      opts?.signal?.addEventListener?.('abort', () => win.removeEventListener(type, fn));
    },
    removeEventListener(type, fn) {
      if (winListeners.has(type)) winListeners.set(type, winListeners.get(type).filter(x => x !== fn));
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
  };
  doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    hidden: false,
    documentElement: null,
    head: null,
    body: null,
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
    dispatchEvent(ev) {
      for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
    },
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
      try {
        data = this.state.handle(message);
      } catch (error) {
        data = {id: message.id, token: message.token, revision: message.revision, ok: false, error: error.message};
      }
      this.onmessage?.({data});
    });
  }
  terminate() { this.terminated = true; }
}

function withGlobalDom(dom, fn, {withWorker = false} = {}) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRO = globalThis.ResizeObserver;
  const prevWorker = globalThis.Worker;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  globalThis.ResizeObserver = class StubResizeObserver { observe() {} unobserve() {} disconnect() {} };
  if (withWorker) globalThis.Worker = DiscoveryWorkerFixture;
  const restore = () => {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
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
// 69.1 (Bug 20) — Beamer <overlay> & 2-optional-arg \includegraphics parsers
// ============================================================================

test('69.1 (Bug 20): activeAttachmentPaths, desktop VaultStore portable export, and resolveRenderAttachmentHints recognize Beamer <overlay> and 2-arg bbox \\includegraphics', async t => {
  const source = [
    '\\includegraphics<2->{attachments/overlay-only.png}',
    '\\includegraphics[width=0.6\\linewidth]<2>{attachments/opt-then-overlay.png}',
    '\\includegraphics<1-2>[scale=0.5]{attachments/overlay-then-opt.png}',
    '\\includegraphics[0,0][100,100]{attachments/two-arg-bbox.png}',
    '\\includegraphics[width=\\linewidth]{attachments/normal.png}',
    '$\\alpha < b$ and \\includegraphics{attachments/after-math.png}',
    '% \\includegraphics<2>{attachments/commented.png}',
  ].join('\n');

  const found = new Set(activeAttachmentPaths(source));
  for (const rel of [
    'attachments/overlay-only.png',
    'attachments/opt-then-overlay.png',
    'attachments/overlay-then-opt.png',
    'attachments/two-arg-bbox.png',
    'attachments/normal.png',
    'attachments/after-math.png',
  ]) {
    assert.ok(found.has(rel), `activeAttachmentPaths must include ${rel}`);
  }
  assert.ok(!found.has('attachments/commented.png'), 'commented includegraphics stays excluded');

  // Render attachment hints coupled regex
  const knownAtts = [
    'attachments/overlay-only.png',
    'attachments/opt-then-overlay.png',
    'attachments/overlay-then-opt.png',
    'attachments/two-arg-bbox.png',
    'attachments/normal.png',
    'attachments/after-math.png',
    'attachments/commented.png',
  ];
  const hints = new Set(resolveRenderAttachmentHints(source, knownAtts));
  assert.ok(hints.has('attachments/overlay-only.png'));
  assert.ok(hints.has('attachments/opt-then-overlay.png'));
  assert.ok(hints.has('attachments/overlay-then-opt.png'));
  assert.ok(hints.has('attachments/two-arg-bbox.png'));
  assert.ok(!hints.has('attachments/commented.png'));

  // Desktop VaultStore prepareTexExport copies overlay & 2-arg bbox attachments
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'axiom-v69-b20-'));
  t.after(() => fs.rmSync(tmpDir, {recursive: true, force: true}));
  const vs = new DesktopVaultStore({userData: tmpDir});
  const token = vs.info().token;
  const importedA = vs.importAttachment({vaultToken: token, name: 'ov.png', base64: TINY_PNG.toString('base64')});
  const importedB = vs.importAttachment({vaultToken: token, name: 'bbox.png', base64: TINY_PNG.toString('base64')});
  assert.equal(importedA.ok, true);
  assert.equal(importedB.ok, true);
  const exportDir = path.join(tmpDir, 'export');
  fs.mkdirSync(exportDir, {recursive: true});
  const exportTex = `\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}\n\\includegraphics<2->{${importedA.path}}\n\\includegraphics[0,0][80,80]{${importedB.path}}\n\\end{frame}\n\\end{document}\n`;
  const plan = vs.prepareTexExport(path.join(exportDir, 'deck.tex'), exportTex, token);
  assert.equal(plan.attachmentCount, 2, 'desktop export discovered both Beamer <2-> and 2-arg bbox attachments');
  const copiedPaths = new Set((plan.copies || []).map(a => a.relative));
  assert.ok(copiedPaths.has(importedA.path), 'desktop export copies Beamer <2-> attachment');
  assert.ok(copiedPaths.has(importedB.path), 'desktop export copies 2-optional-arg bbox attachment');
});

// ============================================================================
// 69.2 (Bug 21) — Beamer fragile & font-size insertion after overlay specs
// ============================================================================

test('69.2 (Bug 21): beamerFragileSource and setBeamerFrameFontSize place options after <overlay> and [<+->] specs and handle empty [] cleanly', () => {
  const cases = [
    {
      label: 'overlay only',
      src: '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}<1-2>{Title}\n\\begin{verbatim}\ncode\n\\end{verbatim}\n\\end{frame}\n\\end{document}\n',
      fragileRe: /\\begin\{frame\}<1-2>\[fragile\]\{Title\}/,
      fontRe: /\\begin\{frame\}<1-2>\[axiomfontsize=12\]\{Title\}/,
    },
    {
      label: 'default overlay only',
      src: '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}[<+->]{Title}\n\\begin{verbatim}\ncode\n\\end{verbatim}\n\\end{frame}\n\\end{document}\n',
      fragileRe: /\\begin\{frame\}\[<\+->\]\[fragile\]\{Title\}/,
      fontRe: /\\begin\{frame\}\[<\+->\]\[axiomfontsize=12\]\{Title\}/,
    },
    {
      label: 'overlay + default overlay',
      src: '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}<1-2>[<+->]{Title}\n\\begin{verbatim}\ncode\n\\end{verbatim}\n\\end{frame}\n\\end{document}\n',
      fragileRe: /\\begin\{frame\}<1-2>\[<\+->\]\[fragile\]\{Title\}/,
      fontRe: /\\begin\{frame\}<1-2>\[<\+->\]\[axiomfontsize=12\]\{Title\}/,
    },
    {
      label: 'empty option brackets []',
      src: '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}[]{Title}\n\\begin{verbatim}\ncode\n\\end{verbatim}\n\\end{frame}\n\\end{document}\n',
      fragileRe: /\\begin\{frame\}\[fragile\]\{Title\}/,
      fontRe: /\\begin\{frame\}\[axiomfontsize=12\]\{Title\}/,
    },
  ];
  for (const c of cases) {
    const frag = beamerFragileSource(c.src).source;
    assert.match(frag, c.fragileRe, `beamerFragileSource failed for ${c.label}: ${frag}`);
    assert.doesNotMatch(frag, /\[fragile,\]/, `no trailing comma on empty brackets for ${c.label}`);
    const frameId = parseBeamerDeck(c.src).frames[0].id;
    const sized = setBeamerFrameFontSize(c.src, {}, frameId, 12).source;
    assert.match(sized, c.fontRe, `setBeamerFrameFontSize failed for ${c.label}: ${sized}`);
  }
});

// ============================================================================
// 69.3 (Bugs 22 & 23) — Beamer rehearsal frame-body pause & deck title rules
// ============================================================================

test('69.3 (Bugs 22 & 23): rehearsal listens to frame-body fast edits; Beamer paste/create sanitize & deduplicate titles and Slide Appearance allows unchanged legacy titles', async () => {
  const rehearsalSrc = readAsset('beamer-rehearsal.mjs');
  assert.match(rehearsalSrc, /\['source',\s*'frame-body',\s*'status',\s*'compiled'\]/, 'beamer-rehearsal listens for frame-body events');

  // Runtime test of Bug 22 (DeckSession frame-body event) & Bug 23 (newBeamerNote + Slide Appearance unchanged legacy title)
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const legacyDeck = createBeamerDeck({title: 'Legacy [Draft] Deck'});
    const duplicateA = createBeamerDeck({title: 'Talk'});
    const errors = [];
    const store = {
      info: {token: 'tok-b23', name: 'TestVault'},
      current: {
        notes: [
          {id: 'd-legacy', title: 'Legacy [Draft] Deck', kind: 'beamer', source: legacyDeck.source, beamer: legacyDeck.beamer, preamble: '', updatedAt: 1},
          {id: 'd-dup1', title: 'Talk', kind: 'beamer', source: duplicateA.source, beamer: duplicateA.beamer, preamble: '', updatedAt: 1},
        ],
        settings: {},
      },
      save() { return true; },
      subscribe() { return () => {}; },
      notify() {},
    };

    // 1. newBeamerNote strips brackets/pipes/newlines and deduplicates case-insensitively
    const createdSanitized = newBeamerNote(store, 'Demo [v2] | Slide\nLine');
    assert.equal(createdSanitized.title, 'Demo v2 Slide Line');
    const createdDedup = newBeamerNote(store, 'talk');
    assert.equal(createdDedup.title, 'talk (2)');

    // 2. DeckSession emits 'frame-body' with bumped signature on fast frame edit (content slide, not \titlepage)
    const session = new DeckSession({store, noteId: 'd-legacy', onError: m => errors.push(m)});
    const eventsSeen = [];
    session.listeners.add(ev => eventsSeen.push(ev));
    const sigBefore = session.signature;
    const contentFrame = session.parsed.frames.find(f => !f.isTitlePage) || session.parsed.frames.at(-1);
    const staged = session.stageFrameBodyEdit(contentFrame.id, 'Updated body text\n');
    assert.equal(staged, true, 'stageFrameBodyEdit succeeds on ordinary content slide');
    assert.ok(eventsSeen.some(ev => ev.type === 'frame-body'), 'DeckSession emits frame-body event');
    assert.notEqual(session.signature, sigBefore, 'signature advances on frame-body edit so rehearsal pauses');
    session.destroy({discard: true});

    // 3. Slide Appearance submit on legacy bracketed title allows saving settings when title is unchanged
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const ws = createBeamerWorkspace({store, onError: m => errors.push(m)});
    const preview = ws.createPreview({root, noteId: 'd-legacy'});
    try {
      const details = root.querySelector('.beamer-slide-settings');
      assert.ok(details, 'Slide Appearance details mounted in preview');
      details.open = true;
      const form = details.querySelector('form');
      form.dispatchEvent({type: 'submit', preventDefault() {}});
      assert.deepEqual(errors, [], `unchanged legacy bracketed title must not error (got: ${JSON.stringify(errors)})`);
      assert.equal(details.open, false, 'Slide Appearance closed cleanly after valid save');
    } finally {
      preview.destroy?.({discard: true});
      ws.destroy?.({discard: true});
    }
  });
});

// ============================================================================
// 69.4 (Bug 24) — Render file tree folder state, extensionless upload & guards
// ============================================================================

test('69.4 (Bug 24): render-file-tree remaps/clears descendant selectedFolder, rejects extensionless/oversized uploads, and aborts on vault token switch', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const notes = [
      {id: 'r1', title: 'main', kind: 'render', source: '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}', preamble: '', updatedAt: 1},
      {id: 'r2', title: 'intro', kind: 'render', source: 'Intro', preamble: '', updatedAt: 1},
    ];
    const renderFileTree = {
      folders: ['chapters', 'chapters/intro'],
      fileFolders: {'note:r2': 'chapters/intro'},
      collapsedFolders: [],
    };
    const toasts = [];
    let token = 'vault-A';
    let projectFileWriteCalls = 0;
    let attachmentImportCalls = 0;
    const store = {
      info: {get token() { return token; }, name: 'VaultA'},
      current: {notes, settings: {renderFileTree}},
      native: {
        async listProjectFiles() { return {ok: true, files: []}; },
        async writeProjectFile(p) { projectFileWriteCalls++; return {ok: true, file: {name: p.name, source: p.source, bytes: p.source.length, hash: 'h'}, revision: 'r1'}; },
      },
      save() { return true; },
      subscribe() { return () => {}; },
      notify() {},
    };
    const root = dom.makeEl('div');
    const editorScroll = dom.makeEl('div', {'data-id': 'editor-scroll'});
    root.append(editorScroll);
    dom.doc.body.append(root);
    const tree = createRenderFileTree({
      root,
      store,
      getMode: () => 'source',
      activeNoteId: () => 'r1',
      importAttachmentFile: async () => { attachmentImportCalls++; return {path: 'attachments/x.pdf'}; },
      onToast(msg) { toasts.push(msg); },
      onSelectNote() {},
    });
    try {
      await tree.refresh();
      // Select descendant folder chapters/intro, then rename ancestor chapters -> sections
      const introRow = root.querySelector('.oft-folder-row[data-folder-path="chapters/intro"]');
      assert.ok(introRow, 'descendant folder chapters/intro rendered');
      introRow.click();
      await new Promise(r => setTimeout(r, 10));
      const chaptersRow = root.querySelector('.oft-folder-row[data-folder-path="chapters"]');
      const renameBtn = chaptersRow.querySelectorAll('button')[1];
      renameBtn.click();
      const inlineForm = root.querySelector('[data-tree-panel="inline-form"]');
      const nameInput = inlineForm.querySelector('input[name="newname"]');
      nameInput.value = 'sections';
      inlineForm.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 15));
      const remappedRow = root.querySelector('.oft-folder-row[data-folder-path="sections/intro"]');
      assert.ok(remappedRow && remappedRow.classList.contains('is-selected-folder'), 'renaming ancestor remapped descendant selectedFolder to sections/intro');

      // Delete ancestor sections -> clears descendant selectedFolder back to root
      const sectionsRow = root.querySelector('.oft-folder-row[data-folder-path="sections"]');
      const deleteBtn = sectionsRow.querySelectorAll('button')[2];
      deleteBtn.click();
      await new Promise(r => setTimeout(r, 15));
      assert.equal(root.querySelector('.oft-folder-row.is-selected-folder'), null, 'deleting ancestor cleared descendant selectedFolder');

      // Verify upload input does NOT misclassify extensionless files named "sty" or "pdf" as .sty/.pdf
      const uploadInput = root.querySelector('input[type="file"]');
      assert.ok(uploadInput, 'upload file input exists');
      uploadInput.files = [
        {name: 'sty', size: 10, async text() { return 'plain text sty'; }},
        {name: 'pdf', size: 10, async text() { return 'plain text pdf'; }},
      ];
      uploadInput.dispatchEvent({type: 'change'});
      await new Promise(r => setTimeout(r, 20));
      assert.equal(projectFileWriteCalls, 0, 'extensionless "sty" is NOT misclassified as a .sty project file');
      assert.equal(attachmentImportCalls, 0, 'extensionless "pdf" is NOT misclassified as a .pdf attachment');

      // Oversized .tex upload rejected without adding note
      const beforeCount = store.current.notes.length;
      uploadInput.files = [{name: 'huge.tex', size: 30_000_000, async text() { return 'x'; }}];
      uploadInput.dispatchEvent({type: 'change'});
      await new Promise(r => setTimeout(r, 15));
      assert.equal(store.current.notes.length, beforeCount, 'oversized .tex file was not added');

      // Vault switch mid-async upload stops before mutating new vault
      let releaseText;
      const slowFile = {name: 'delayed.tex', size: 20, text() { return new Promise(res => { releaseText = () => res('Body'); }); }};
      uploadInput.files = [slowFile];
      uploadInput.dispatchEvent({type: 'change'});
      await new Promise(r => setTimeout(r, 10));
      token = 'vault-B';
      releaseText?.();
      await new Promise(r => setTimeout(r, 20));
      assert.ok(!store.current.notes.some(n => n.title === 'delayed'), 'vault switch aborts in-flight upload cleanly');

      // Source contract verification for descendant selectedFolder remap/clear & dot-guarded extension parsing
      const src = readAsset('render-file-tree.mjs');
      assert.match(src, /selectedFolder\.startsWith\(item\.path\+'\/'\)/, 'descendant folder remap checks prefix with slash');
      assert.match(src, /selectedFolder\.startsWith\(folderNode\.path\+'\/'\)/, 'descendant folder clear checks prefix with slash');
      assert.match(src, /const dot=rawName\.lastIndexOf\('\.'\);[\s\S]{0,60}const ext=dot>0/, 'extension extraction ignores extensionless filenames');
    } finally {
      tree.destroy?.();
    }
  });
});

// ============================================================================
// 69.5 (Bugs 25, 26, 27a, 27b, 27c) — CSS chevrons, sync-flash, dark contrast,
//      compiler buttons & split-pane popovers
// ============================================================================

test('69.5 (Bugs 25–27): CSS chevrons, sync-flash translucency, dark error contrast, custom-theme compiler buttons & Figure Studio Top-Layer/clamped <details> popovers', () => {
  // Bug 25: ui-craft.css allowlists + zero #hex / zero transition:all + background-color on dynamic CSS
  const uiCraftRaw = readAsset('ui-craft.css');
  const uiCraft = stripCssComments(uiCraftRaw);
  for (const sel of [
    '.local-image-toolbar select',
    '.local-pdf-annotation-toolbar select',
    '.pdf-notebook-filters select',
    '.pdf-highlights-actions select',
    '.language-check-controls select',
    '.dp-menu-inline select',
    '.dp-math-options select',
  ]) {
    assert.ok(uiCraft.includes(sel), `ui-craft.css chevron allowlist includes ${sel}`);
  }
  assert.doesNotMatch(uiCraft, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css stays 100% hex-free');
  assert.doesNotMatch(uiCraft, /transition\s*:\s*all\b/i, 'ui-craft.css has zero transition: all');

  assert.match(readAsset('local-image-viewer.css'), /\.local-image-toolbar button,\.local-image-toolbar select\{[^}]*background-color:/);
  assert.match(readAsset('local-image-viewer.css'), /\.local-image-toolbar button:hover:not\(:disabled\),\.local-image-toolbar select:hover\{[^}]*background-color:/);
  assert.match(readAsset('local-pdf-viewer.css'), /\.local-pdf-annotation-toolbar button,\.local-pdf-annotation-toolbar select,\.local-pdf-annotation-card button\{[^}]*background-color:/);
  assert.match(readAsset('local-pdf-viewer.css'), /\.pdf-notebook-tools input,\.pdf-notebook-tools select\{[^}]*background-color:/);
  assert.match(readAsset('pdf-highlights.css'), /\.pdf-highlights-actions button,\.pdf-highlights-actions select\{[^}]*background-color:/);
  assert.match(readAsset('language-tools.css'), /\.language-check-controls select\{[^}]*background-color:/);
  assert.match(readAsset('drawing-panel.css'), /\.dp-menu-inline select\{[^}]*background-color:/);
  assert.match(readAsset('drawing-panel.css'), /\.dp-math-options select\{[^}]*background-color:/);

  // Bug 26: translucent light & dark sync-source-flash over syntax colors
  const editorToolsCss = readAsset('editor-tools.css');
  assert.match(editorToolsCss, /textarea\.has-syntax-colors\.sync-source-flash::selection\{background:#ffe66a78;color:transparent\}/);
  assert.match(editorToolsCss, /:root\[data-color-scheme="dark"\] textarea\.has-syntax-colors\.sync-source-flash::selection\{background:#f2be5559;color:transparent\}/);

  // Bug 27a: var(--error-ink, ...) contrast & zero var(--danger|error)
  for (const name of ['workspace-polish.css', 'style.css', 'compact-ui.css', 'workspace.css', 'packages.css', 'drawing-panel.css']) {
    const css = readAsset(name);
    assert.doesNotMatch(css, /var\(--(?:danger|error)(?=[,)\s])/, `${name} must never use undefined --danger/--error`);
    assert.doesNotMatch(css, /transition\s*:\s*all\b/i, `${name} must never use transition: all`);
  }
  assert.match(readAsset('workspace-polish.css'), /\.vault-context-menu \.vault-context-item\.danger\{color:var\(--error-ink,#a13525\)\}/);
  assert.match(readAsset('style.css'), /:root\[data-color-scheme="dark"\] \.pdf-layout-toolbar\[data-dirty=true\] #pdf-layout-hint\{color:#e8bf7a\}/);
  assert.match(readAsset('compact-ui.css'), /\.command-dialog \.command-error\{color:var\(--error-ink,#b44735\)/);
  assert.match(readAsset('workspace.css'), /:root\[data-theme-colors="custom"\] \.graph-delete-mode/);
  assert.match(readAsset('workspace.css'), /:root\[data-color-scheme="dark"\] \.pdf-layout-toolbar\[data-dirty=true\] \[data-id=pdf-layout-hint\]\{color:#e8bf7a\}/);

  // Bug 27b: packages.css specificity beats appearance.css:18 without editing appearance.css:18
  const packagesCss = readAsset('packages.css');
  assert.match(packagesCss, /:root\[data-theme-colors="custom"\] \.compiler-texyon-bar \.button\{/);
  assert.match(packagesCss, /:root\[data-theme-colors="custom"\] \.pdf-manual-compile-empty \.button\{/);

  // Bug 27c: CSS rules + runtime Top-Layer & fallback left-clamping
  const dpCss = readAsset('drawing-panel.css');
  assert.match(dpCss, /\.dp-snap-popover\{[^}]*overflow:auto/);
  assert.match(dpCss, /\.dp-settings-popover\{[^}]*overflow:auto/);
  assert.match(dpCss, /\.dp-dimensions\{[^}]*flex-wrap:wrap/);
  assert.match(dpCss, /:is\(\.dp-layers-popover,\.dp-snap-popover,\.dp-settings-popover\)\[popover\]\{position:fixed;inset:auto;margin:0\}/);

  // Runtime test with Popover API supported
  const domTop = makeRichDom({withPopover: true, innerWidth: 640, innerHeight: 480});
  const rootTop = domTop.makeEl('div');
  domTop.doc.body.append(rootTop);
  const panelTop = createDrawingPanel({root: rootTop, project: normalizeDrawingProject({width: 400, height: 300, items: []})});
  try {
    const layers = rootTop.querySelector('[data-dp="layers-details"]');
    const layersPop = rootTop.querySelector('.dp-layers-popover');
    assert.equal(layersPop.getAttribute('popover'), 'manual', 'popover="manual" set when showPopover supported');
    layers.open = true;
    layers.dispatchEvent({type: 'toggle'});
    assert.equal(layersPop.matches(':popover-open'), true, 'Layers popover enters Top Layer on open');
    assert.match(String(layersPop.style.left || ''), /px$/, 'positionFloatingPanel assigns fixed left');
    layers.open = false;
    layers.dispatchEvent({type: 'toggle'});
    assert.equal(layersPop.matches(':popover-open'), false, 'Layers popover exits Top Layer on close');
  } finally {
    panelTop.destroy();
  }

  // Runtime test without Popover API (fallback horizontal clamping in narrow 300px split pane)
  const domFb = makeRichDom({withPopover: false});
  const rootFb = domFb.makeEl('div');
  domFb.doc.body.append(rootFb);
  const panelFb = createDrawingPanel({root: rootFb, project: normalizeDrawingProject({width: 400, height: 300, items: []})});
  try {
    const panelEl = rootFb.querySelector('.drawing-panel');
    const settings = rootFb.querySelector('[data-dp="settings"]');
    const settingsPop = rootFb.querySelector('.dp-settings-popover');
    panelEl._rect = {left: 0, top: 0, right: 300, bottom: 400, width: 300, height: 400};
    settings._rect = {left: 220, top: 370, right: 290, bottom: 396, width: 70, height: 26};
    settingsPop._rect = {left: 220, top: 100, right: 500, bottom: 360, width: 280, height: 260};
    settings.open = true;
    settings.dispatchEvent({type: 'toggle'});
    const clampedLeft = Number.parseFloat(settingsPop.style.left);
    assert.ok(Number.isFinite(clampedLeft) && clampedLeft < 0, `narrow split pane clamps popover left inward (got ${settingsPop.style.left})`);
  } finally {
    panelFb.destroy();
  }
});

// ============================================================================
// 69.6 (Bug 28a–28f) — Figure Studio interaction, paste, grid, polyline,
//      edge-handle shrinking & brushType isolation
// ============================================================================

test('69.6 (Bugs 28a–28f): Figure Studio Ctrl+A excludes erasers, Ctrl+V trusts OS paste, coord-grid has no grid arrows, polyline dblclick preserves vertex, edge resize shrinks math/Shift items & brushType stays on pen', async () => {
  clearDrawingClipboard();
  const dom = makeRichDom();
  const root = dom.makeEl('div');
  dom.doc.body.append(root);
  let bitmapCalls = 0;
  dom.win.createImageBitmap = async () => { bitmapCalls++; return {width: 40, height: 30, close() {}}; };
  dom.win.Image = class FakeImage {
    set src(v) { this._src = v; }
    get src() { return this._src; }
    async decode() {}
  };

  const initial = normalizeDrawingProject({
    width: 960, height: 640,
    items: [
      {id: 'rect-1', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 100, y1: 100, x2: 200, y2: 180},
      {id: 'eraser-1', type: 'eraser', layerId: 'layer-1', color: '#000000', thickness: 10, points: [{x: 110, y: 110}, {x: 150, y: 150}]},
      {id: 'pen-1', type: 'pen', layerId: 'layer-1', color: '#111827', thickness: 2, points: [{x: 300, y: 100}, {x: 360, y: 120}]},
      {id: 'text-1', type: 'text', layerId: 'layer-1', color: '#111827', thickness: 2, x: 400, y: 200, width: 120, height: 40, fontSize: 20, text: 'Hello'},
    ],
  });
  const panel = createDrawingPanel({root, project: initial});
  try {
    const q = sel => root.querySelector(sel);
    const panelEl = q('.drawing-panel');
    const overlay = q('[data-dp="overlay"]');

    // 28a: Ctrl+A must select real items (rect-1, pen-1, text-1) and EXCLUDE eraser-1
    panelEl.dispatchEvent({type: 'keydown', key: 'a', ctrlKey: true, target: overlay});
    assert.equal(q('[data-dp="selected-count"]').textContent, '3 selected', 'Ctrl+A excludes eraser items');

    // 28b: Copy clears OS clipboard best-effort; trusted keydown Ctrl+V does NOT hijack; paste prioritizes OS PNG (including files fallback); synthetic keydown still works!
    panelEl.dispatchEvent({type: 'keydown', key: 'c', ctrlKey: true, target: overlay});
    assert.deepEqual(dom.win.navigator.clipboard.writes, [''], 'copySelectedToClipboard clears stale OS clipboard');
    const countAfterCopy = panel.getProject().items.length;
    const trustedEv = panelEl.dispatchEvent({type: 'keydown', key: 'v', ctrlKey: true, isTrusted: true, target: overlay});
    assert.ok(!trustedEv.defaultPrevented, 'trusted keydown Ctrl+V lets native paste event fire');
    assert.equal(panel.getProject().items.length, countAfterCopy, 'trusted keydown Ctrl+V did not prematurely paste internal items');
    // Dispatch native paste with clipboardData.files fallback (empty items)
    panelEl.dispatchEvent({type: 'paste', target: overlay, clipboardData: {items: [], files: [{type: 'image/png', name: 'shot.png'}]}});
    await new Promise(r => setTimeout(r, 20));
    assert.equal(bitmapCalls, 1, 'native paste event imported OS PNG via files fallback');
    assert.ok(panel.getProject().items.some(i => i.type === 'image'), 'pasted OS image item added to project');
    q('[data-dp="undo"]').click();
    // Synthetic keydown Ctrl+V (unit test compatibility) still pastes synchronously
    panelEl.dispatchEvent({type: 'keydown', key: 'v', ctrlKey: true, target: overlay});
    assert.equal(panel.getProject().items.length, countAfterCopy + 3, 'synthetic Ctrl+V pastes copied items synchronously');
    q('[data-dp="undo"]').click();

    // 28f: brushType does NOT leak onto non-pen shapes and resets to 'pen' when selecting a default pen stroke
    panelEl.dispatchEvent({type: 'keydown', key: 'Escape', target: overlay});
    q('[data-dp="brush-type"]').value = 'calligraphy';
    q('[data-dp="brush-type"]').dispatchEvent({type: 'change'});
    q('[data-dp="line-style"]').value = 'dashed';
    q('[data-dp="line-style"]').dispatchEvent({type: 'change'});
    // Select rect-1 via pointerdown on its stroke border (x=100, y=140) — brush-type change must not attach brushType to rect-1
    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 100, clientY: 140});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 100, clientY: 140});
    assert.equal(q('[data-dp="line-style"]').value, 'solid', 'selecting default solid rectangle resets line-style dropdown');
    q('[data-dp="brush-type"]').value = 'marker';
    q('[data-dp="brush-type"]').dispatchEvent({type: 'change'});
    const rectItem = panel.getProject().items.find(i => i.id === 'rect-1');
    assert.equal(rectItem.brushType, undefined, 'changing brush-type never writes brushType to rectangle');
    // Select pen-1 (no explicit brushType) -> dropdown resets to 'pen'
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 2, clientX: 330, clientY: 110});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 2, clientX: 330, clientY: 110});
    assert.equal(q('[data-dp="brush-type"]').value, 'pen', 'selecting plain pen stroke resets brush-type dropdown to pen');

    // 28c: coord-grid with active arrowheads puts ZERO arrowheads on grid lines
    q('[data-dp="arrow-start"]').value = 'filled';
    q('[data-dp="arrow-start"]').dispatchEvent({type: 'change'});
    q('[data-dp="arrow-end"]').value = 'stealth';
    q('[data-dp="arrow-end"]').dispatchEvent({type: 'change'});
    q('[data-dp="arrow-mid"]').value = 'forward';
    q('[data-dp="arrow-mid"]').dispatchEvent({type: 'change'});
    const gridBtn = root.querySelector('[data-dp-tool="coord-grid"]');
    assert.ok(gridBtn, 'coord-grid button exists');
    gridBtn.click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 3, clientX: 50, clientY: 300, altKey: true});
    overlay.dispatchEvent({type: 'pointermove', button: 0, isPrimary: true, pointerId: 3, clientX: 250, clientY: 460, altKey: true});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 3, clientX: 250, clientY: 460, altKey: true});
    const gridLines = panel.getProject().items.filter(i => /-g[xy]-/.test(i.id));
    assert.ok(gridLines.length >= 4, 'coord-grid created dotted grid lines');
    for (const gl of gridLines) {
      assert.equal(gl.arrowStart, undefined, 'grid line has no arrowStart');
      assert.equal(gl.arrowEnd, undefined, 'grid line has no arrowEnd');
      assert.equal(gl.arrowMid, undefined, 'grid line has no arrowMid');
    }
    const axLines = panel.getProject().items.filter(i => /-a[xy]$/.test(i.id));
    assert.equal(axLines.length, 2);
    for (const ax of axLines) {
      assert.equal(ax.arrowEnd, 'stealth');
      assert.equal(ax.arrowStart, undefined);
      assert.equal(ax.arrowMid, undefined);
    }

    // 28d: Polyline exact dblclick keeps 3rd final vertex; jitter dblclick pops only the 4th stub
    const polyBtn = root.querySelector('[data-dp-tool="polyline"]');
    polyBtn.click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 4, clientX: 600, clientY: 100, altKey: true});
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 4, clientX: 700, clientY: 100, altKey: true});
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 4, clientX: 740, clientY: 200, altKey: true});
    // Exact 2nd click of double-click at same pixel (740, 200) -> no duplicate pushed
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 4, clientX: 740, clientY: 200, altKey: true});
    overlay.dispatchEvent({type: 'dblclick', clientX: 740, clientY: 200});
    const exactPoly = panel.getProject().items.filter(i => i.type === 'polyline').at(-1);
    assert.equal(exactPoly.points.length, 3, 'exact dblclick preserves final 3rd vertex');

    // Jitter dblclick: 2nd click shifts by 3px (<= 6px client distance, > 1.5px canvas distance)
    polyBtn.click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 5, clientX: 600, clientY: 300, altKey: true});
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 5, clientX: 700, clientY: 300, altKey: true});
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 5, clientX: 740, clientY: 400, altKey: true});
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 5, clientX: 743, clientY: 400, altKey: true});
    overlay.dispatchEvent({type: 'dblclick', clientX: 743, clientY: 400});
    const jitterPoly = panel.getProject().items.filter(i => i.type === 'polyline').at(-1);
    assert.equal(jitterPoly.points.length, 3, 'jitter dblclick pops only the 4th jitter stub, keeping 3 vertices');

    // 28e: Dragging east edge handle inward shrinks uniformly scaled text item proportionally!
    q('[data-dp-slot="select"]').click();
    // Click inside text-1 (x: 400..520, y: 200..240)
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 6, clientX: 460, clientY: 220});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 6, clientX: 460, clientY: 220});
    // Grab east edge handle at (520, 220) and drag inward to (460, 220) -> half width!
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 7, clientX: 520, clientY: 220});
    overlay.dispatchEvent({type: 'pointermove', button: 0, isPrimary: true, pointerId: 7, clientX: 460, clientY: 220});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 7, clientX: 460, clientY: 220});
    const shrunkText = panel.getProject().items.find(i => i.id === 'text-1');
    assert.ok(shrunkText.width < 80, `east edge drag inward shrank text width (got ${shrunkText.width})`);
    assert.ok(shrunkText.height < 28, `east edge drag inward shrank text height proportionally (got ${shrunkText.height})`);
    assert.ok(Math.abs((shrunkText.y + shrunkText.height / 2) - 220) < 2, 'passive Y axis stayed centered');
  } finally {
    panel.destroy();
    clearDrawingClipboard();
  }
});

// ============================================================================
// 69.7 (Bugs 28g & 28h) — TikZ exporter escaping/math/clip/erasers & tangent
// ============================================================================

test('69.7 (Bugs 28g & 28h): exportDrawingTikZ handles single-pass escapes, math comments/empty/escaped $, clip scopes, vector cutouts & freehand erasers; plotter tangent clips cleanly', () => {
  const proj = normalizeDrawingProject({
    width: 400, height: 300,
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#111827', fill: '#2563eb', thickness: 2, x1: 40, y1: 40, x2: 200, y2: 180, clip: [{x: 50, y: 50}, {x: 190, y: 50}, {x: 190, y: 170}, {x: 50, y: 170}]},
      {id: 'cut', type: 'eraser', layerId: 'layer-1', color: '#000000', thickness: 4, closed: true, points: [{x: 80, y: 80}, {x: 140, y: 80}, {x: 140, y: 140}, {x: 80, y: 140}]},
      {id: 'wipe', type: 'eraser', layerId: 'layer-1', color: '#000000', thickness: 8, points: [{x: 60, y: 160}, {x: 180, y: 160}]},
      {id: 't1', type: 'text', layerId: 'layer-1', color: '#111827', thickness: 2, x: 220, y: 40, width: 100, height: 30, fontSize: 16, text: 'a\\b & 50%\n[opt] line'},
      {id: 'm1', type: 'math', layerId: 'layer-1', color: '#111827', thickness: 2, x: 220, y: 100, width: 80, height: 30, fontSize: 16, latex: '$x^2 % comment\n + 1$'},
      {id: 'm2', type: 'math', layerId: 'layer-1', color: '#111827', thickness: 2, x: 220, y: 150, width: 40, height: 20, fontSize: 16, latex: '  % only comment'},
      {id: 'm3', type: 'math', layerId: 'layer-1', color: '#111827', thickness: 2, x: 220, y: 190, width: 40, height: 20, fontSize: 16, latex: 'a\\'},
    ],
  });
  const res = exportDrawingTikZ(proj, {crop: true});
  assert.ok(res.code.includes('\\textbackslash{}'), 'backslash escaped in single pass');
  assert.ok(!res.code.includes('\\textbackslash\\{\\}'), 'no double-escaped braces after textbackslash');
  assert.ok(res.code.includes('\\\\{}[opt]'), 'newline before [ guarded with {}');
  assert.match(res.code, /\{\$x\^2\s+\+ 1\$\}/, `math comment stripped cleanly (got: ${res.code})`);
  assert.ok(!res.code.includes('{$$}'), 'empty math never emits {$$}');
  assert.ok(res.code.includes('{$a\\ $}'), 'odd trailing backslash padded before closing $');
  assert.ok(res.code.includes('\\clip ('), 'item.clip honored via outer \\clip scope');
  assert.ok(res.code.includes('\\clip[overlay, even odd rule]'), 'closed cutout eraser emits transparent even-odd vector clip');
  assert.ok(res.code.includes('draw=white'), 'freehand eraser emits white knockout stroke');
  assert.ok(res.diagnostics.some(d => /freehand eraser/i.test(d)), 'freehand eraser appends diagnostic');

  // Bug 28h: tangent line clipping inside plot bounds
  const box = {x: 50, y: 50, width: 300, height: 200};
  let plotSeq = 0;
  const idFactory = prefix => `${prefix}-${++plotSeq}`;
  // Shallow slope far above yMax -> ZERO tangent line emitted
  const shallowOut = buildMathPlotItems({
    mode: 'explicit', curves: [{expr: '100 + 1e-7 * x', color: '#2563eb'}], xMin: -5, xMax: 5, yMin: -5, yMax: 5, box,
    tangent: {enabled: true, x0: 0}, idFactory,
  });
  assert.equal(shallowOut.filter(i => i.id.startsWith('tangent-')).length, 0, 'off-box shallow tangent is omitted');
  // Horizontal slope outside yMax -> ZERO tangent line emitted
  const horizOut = buildMathPlotItems({
    mode: 'explicit', curves: [{expr: '10', color: '#2563eb'}], xMin: -5, xMax: 5, yMin: -5, yMax: 5, box,
    tangent: {enabled: true, x0: 0}, idFactory,
  });
  assert.equal(horizOut.filter(i => i.id.startsWith('tangent-')).length, 0, 'off-box horizontal tangent is omitted');
  // Steep negative slope with out-of-box y0 = 8 -> visible segment strictly inside box
  const steepNeg = buildMathPlotItems({
    mode: 'explicit', curves: [{expr: '8 - 4 * x', color: '#2563eb'}], xMin: -5, xMax: 5, yMin: -5, yMax: 5, box,
    tangent: {enabled: true, x0: 0}, idFactory,
  });
  const tanSeg = steepNeg.find(i => i.id.startsWith('tangent-'));
  assert.ok(tanSeg, 'visible segment of out-of-box steep tangent is emitted');
  for (const x of [tanSeg.x1, tanSeg.x2]) {
    assert.ok(x >= box.x - 0.5 && x <= box.x + box.width + 0.5, `tangent x=${x} within box`);
  }
  for (const y of [tanSeg.y1, tanSeg.y2]) {
    assert.ok(y >= box.y - 0.5 && y <= box.y + box.height + 0.5, `tangent y=${y} within box`);
  }
});

// ============================================================================
// 69.8 (Bugs 29a–29d) — Nested \url/\href %, formatLatexTitle, wiki assist &
//      physics vs braket inference
// ============================================================================

test('69.8 (Bugs 29a–29d): nested URLs ignore % across core & tokenizer, formatLatexTitle handles scripts & snake_case safely, wiki assist stops at line/opaque boundaries, and physics supersedes braket', () => {
  // 29a: core.mjs + editor-tools.mjs
  const nestedUrl = '\\textbf{\\url{https://example.com/a%20b}} [[Linked]]';
  assert.equal(scanLatex(nestedUrl).complete, true);
  assert.equal(wikiLinkRanges(nestedUrl).length, 1);
  const declUrl = '\\newcommand{\\myurl}{\\url{https://example.com/a%20b}}\nText [[Target]]';
  assert.equal(extractLatexContext(declUrl).declarationSpans.length, 1);
  assert.equal(wikiLinkRanges(declUrl).length, 1);
  const pipeUrl = '\\textbf{\\url|https://example.com/a%20b|} [[AfterPipe]]';
  assert.equal(scanLatex(pipeUrl).complete, true);
  assert.equal(wikiLinkRanges(pipeUrl).length, 1);

  const hrefSrc = '\\textbf{\\href{https://example.com/a%20b}{Click % real comment\nHere}}';
  const toks = tokenizeLatex(hrefSrc);
  const urlComments = toks.filter(t => t.type === 'comment' && hrefSrc.slice(t.start, t.end).includes('%20b'));
  assert.equal(urlComments.length, 0, 'tokenizeLatex never marks %20b inside \\href URL as comment');
  const labelComments = toks.filter(t => t.type === 'comment' && hrefSrc.slice(t.start, t.end).includes('real comment'));
  assert.equal(labelComments.length, 1, 'tokenizeLatex keeps real % comment inside \\href 2nd label argument');
  const match = findDelimiterMatches(hrefSrc, 7, toks); // opening { of \textbf
  assert.ok(match && match.matched, 'nested \\textbf{\\href{...}{...}} braces balance in delimiter index');

  // 29b: formatLatexTitle
  assert.equal(formatLatexTitle('C_0^\\infty'), '\\ensuremath{C_0^\\infty}');
  assert.equal(formatLatexTitle('C_0^{\\infty}'), '\\ensuremath{C_0^{\\infty}}');
  assert.equal(formatLatexTitle('x_{n+1}^2'), '\\ensuremath{x_{n+1}^2}');
  assert.equal(formatLatexTitle('x_'), 'x\\_');
  assert.equal(formatLatexTitle('hello_world'), 'hello\\_world');
  assert.equal(formatLatexTitle('my_note_v1'), 'my\\_note\\_v1');
  assert.equal(formatLatexTitle('a_1_2'), 'a\\_1\\_2');
  assert.equal(formatLatexTitle('x^2^3'), 'x\\textasciicircum{}2\\textasciicircum{}3');
  assert.equal(formatLatexTitle('\\textbf{hello_world}'), '\\textbf{hello\\_world}');
  assert.equal(formatLatexTitle('\\textbf{C_0^\\infty}'), '\\textbf{\\ensuremath{C_0^\\infty}}');
  assert.equal(
    formatLatexTitle('Lecture on $L^2(\\mathbb{R}^n)$ & \\textbf{Sobolev} Spaces'),
    'Lecture on $L^2(\\mathbb{R}^n)$ \\& \\textbf{Sobolev} Spaces',
  );

  // 29c: unclosedWikiBefore() stops at line/math/verbatim/escaped boundaries while preserving [[x[
  const typeOpenBracket = initial => {
    const assist = createEditorAssist();
    assist.reset(initial);
    const plan = assist.edit(initial, {start: initial.length, end: initial.length}, {type: 'insertText', text: '['});
    if (!plan) return initial + '[';
    return initial.slice(0, plan.range.start) + plan.text + initial.slice(plan.range.end);
  };
  assert.equal(typeOpenBracket('[[old\n['), '[[old\n[[]]', 'previous-line unclosed [[ does not block new line');
  assert.equal(typeOpenBracket('$[[a$ ['), '$[[a$ [[]]', 'math [[ does not block prose wiki link');
  assert.equal(typeOpenBracket('\\verb|[[| ['), '\\verb|[[| [[]]', 'verbatim [[ does not block prose wiki link');
  assert.equal(typeOpenBracket('\\\\['), '\\\\[[]]', 'escaped \\\\ before [ still pairs prose wiki link');
  assert.equal(typeOpenBracket('\\[a\\] ['), '\\[a\\] [[]]', 'closed display math before [ still pairs prose wiki link');
  assert.equal(typeOpenBracket('\\[['), '\\[[[', 'unclosed display math \\[ stays unpaired');
  assert.equal(typeOpenBracket('[[x['), '[[x[[', 'same-line unclosed [[x[ stays unpaired (v28 contract)');

  // 29d: physics supersedes braket when both commands appear; braket still inferred if \dv is user-defined
  assert.deepEqual(inferredUsedPackages('\\bra{\\psi} \\dv{f}{t}'), ['physics']);
  assert.deepEqual(inferredUsedPackages('\\newcommand{\\dv}[2]{#1/#2}\n\\bra{\\psi} \\dv{f}{t}'), ['braket']);
});

// ============================================================================
// 69.9 (Bugs 29e–29h) — Backlinks epoch, same-note embeds, language inline
//      code & project-files defaultExt preservation
// ============================================================================

test('69.9 (Bugs 29e–29h): backlinks update via monotonic indexEpoch, embed dialog preserves same-note #Section targets, proseWords handles lstinline/mintinline/unclosed verb, and project-files keeps activeExt', async () => {
  // 29g: proseWords
  const words1 = proseWords('\\lstinline[language=Python]|badword_xyz| VisibleAfter').words.map(w => w.word);
  assert.ok(words1.includes('VisibleAfter') && !words1.includes('badword'));
  const words2 = proseWords('\\lstinline{x % 2} VisibleAfterPercent').words.map(w => w.word);
  assert.ok(words2.includes('VisibleAfterPercent'));
  const words3 = proseWords('\\mintinline[fontsize=\\small]{python}{a % b} VisibleMint').words.map(w => w.word);
  assert.ok(words3.includes('VisibleMint'));
  const words4 = proseWords('\\verb|unclosed_inline\nVisibleNextLine').words.map(w => w.word);
  assert.ok(words4.includes('VisibleNextLine'), 'unclosed \\verb stops at newline and never masks rest of document');

  // 29h: projectFileUsage + createProjectFilesUI defaultExt
  assert.equal(projectFileUsage('thesis', 'cls').code, '\\documentclass{thesis}');
  assert.equal(projectFileUsage('thesis.', 'cls').code, '\\documentclass{thesis}');
  assert.equal(projectFileUsage('custom.sty').code, '\\usepackage{custom}');

  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const savedNames = [];
    const pfStore = {
      info: {token: 'tok-pf', name: 'VaultPF'},
      current: {notes: [], settings: {}},
      native: {
        async listProjectFiles() { return {ok: true, files: [], totalBytes: 0, revision: 'r0'}; },
        async writeProjectFile({name, source}) {
          savedNames.push(name);
          return {ok: true, file: {name, source, bytes: source.length, hash: 'h1'}, revision: 'r1'};
        },
      },
      subscribe() { return () => {}; },
    };
    const pf = createProjectFilesUI({store: pfStore, root: dom.doc.body});
    try {
      await pf.open({kind: 'cls', createNew: true});
      const dlg = dom.doc.body.querySelector('.project-files-dialog');
      const nameEl = dlg.querySelector('[data-project="name"]');
      const srcEl = dlg.querySelector('[data-project="source"]');
      const usageEl = dlg.querySelector('[data-project="usage"]');
      nameEl.value = 'thesis';
      nameEl.dispatchEvent({type: 'input'});
      assert.match(srcEl.value, /\\ProvidesClass\{thesis\}/, 'bare stem retains .cls template instead of flipping to BibTeX');
      assert.equal(usageEl.textContent, '\\documentclass{thesis}', 'bare stem retains \\documentclass usage');
      dlg.querySelector('[data-project="form"]').dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 15));
      assert.deepEqual(savedNames, ['thesis.cls'], 'bare stem saves with activeExt (.cls) rather than .sty');
    } finally {
      pf.dispose();
    }

    // 29f: createEmbedDialog same-note #Section editing & legacy A#Part / #Roadmap preservation
    const notes = [
      {id: 'n1', title: 'Main Note', source: '\\section{Section 1}\nBody 1\n\\section{Section 2}\nBody 2\n![[#Section 1]]{pdf=omit}', preamble: ''},
      {id: 'n2', title: 'A#Part', source: 'Legacy hash title', preamble: ''},
      {id: 'n3', title: '#Roadmap', source: 'Leading hash title', preamble: ''},
    ];
    let replacedText = '';
    const embedSrc = notes[0].source;
    const embedStart = embedSrc.indexOf('![[');
    let currentCtx = {noteId: 'n1', source: embedSrc, vaultToken: 'tok-emb', selection: {start: embedStart, end: embedSrc.length}};
    const embDlg = createEmbedWorkflow({
      root: dom.doc.body,
      getNotes: () => notes,
      getAttachments: () => [],
      getContext: () => currentCtx,
      async replaceSource(_range, text) { replacedText = text; return {selection: {start: 0, end: 0}}; },
    });
    try {
      assert.equal(embDlg.open(), true);
      const targetEl = embDlg.dialog.querySelector('[data-embed-target]');
      const selEl = embDlg.dialog.querySelector('[data-embed-section]');
      assert.equal(targetEl.value, '', 'same-note embed keeps target input empty');
      assert.equal(targetEl.required, false, 'same-note embed clears target.required');
      assert.ok([...selEl.options].some(o => o.value === '#Section 2'), 'current note headings populate selector');
      selEl.value = '#Section 2';
      selEl.dispatchEvent({type: 'change'});
      embDlg.dialog.querySelector('form').dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 15));
      assert.equal(replacedText, '![[#Section 2]]{pdf=omit}', 'saving produces clean ![[#Section 2]] without doubling #');

      // Legacy #Roadmap title still resolves intact
      const roadSrc = '![[#Roadmap]]{pdf=include}';
      currentCtx = {noteId: 'n1', source: roadSrc, vaultToken: 'tok-emb', selection: {start: 0, end: roadSrc.length}};
      assert.equal(embDlg.open(), true);
      assert.equal(targetEl.value, '#Roadmap', 'exact legacy #Roadmap title preserved');
      embDlg.close();
    } finally {
      embDlg.dispose();
    }

    // 29e: note-discovery-ui monotonic indexEpoch catches updates indexed before 180ms timer
    const subs = new Set();
    const dNotes = [
      {id: 'a', title: 'Alpha', source: 'Intro', updatedAt: 1},
      {id: 'b', title: 'Beta', source: 'Target note', updatedAt: 1},
    ];
    const dStore = {
      info: {token: 'tok-disc', name: 'VaultDisc'},
      current: {notes: dNotes, settings: {}},
      subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    };
    const pane = dom.makeEl('div');
    const notePane = dom.makeEl('div', {class: 'note-pane'});
    const footer = dom.makeEl('div', {class: 'note-footer'});
    notePane.append(footer);
    pane.append(notePane);
    dom.doc.body.append(pane);
    const discovery = createNoteDiscovery({store: dStore});
    const bp = discovery.mountBacklinks(pane, () => 'b');
    try {
      await new Promise(r => setTimeout(r, 40));
      const countEl = pane.querySelector('.backlink-count');
      assert.equal(countEl.textContent, '0 notes');
      // Mutate Alpha to link to Beta, then call discovery.open() BEFORE the 180ms timer fires!
      dNotes[0] = {...dNotes[0], source: 'See [[Beta]] now', updatedAt: 2};
      for (const fn of subs) fn();
      discovery.open(); // Calls updateIndex() early!
      discovery.close();
      // Wait for 180ms debounced subscription timer + backlinks query
      await new Promise(r => setTimeout(r, 260));
      assert.equal(countEl.textContent, '1 note', 'backlinks panel still refreshed via monotonic indexEpoch');
    } finally {
      bp.destroy();
      discovery.destroy();
    }
  }, {withWorker: true});
});

// ============================================================================
// 69.10 (Bugs 30a–30c) — GraphView physics/zoom, CraftSelect keyboard & resize,
//       VaultStore single JSON.stringify
// ============================================================================

test('69.10 (Bugs 30a–30c): GraphView reduced-motion decay & zoom notifications, CraftSelect Tab/Arrow/Space/reposition, and VaultStore single JSON.stringify', async () => {
  // 30a: GraphView reduced-motion alpha decay, _reheat remainingLarge, and onZoomChange
  const dom = makeRichDom();
  dom.win.matchMedia = q => ({matches: q.includes('reduced-motion')});
  dom.win.requestAnimationFrame = () => 1;
  dom.win.cancelAnimationFrame = () => {};
  const zoomEvents = [];
  const container = dom.makeEl('div');
  container._rect = {left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400};
  container.clientWidth = 600; container.clientHeight = 400;
  dom.doc.body.append(container);
  await withGlobalDom(dom, async () => {
    const graph = new GraphView(container, {onZoomChange: r => zoomEvents.push(r)});
    try {
      // Empty startup setLocalDepth must NOT emit onZoomChange
      graph.setLocalDepth(1);
      assert.equal(zoomEvents.length, 0, 'empty startup setLocalDepth stays silent on zoom');
      // Load small 3-node graph in reduced-motion mode
      graph.setData({
        nodes: [{id: 'a', title: 'A'}, {id: 'b', title: 'B'}, {id: 'c', title: 'C'}],
        edges: [{source: 'a', target: 'b'}, {source: 'b', target: 'c'}],
      }, 'a');
      assert.equal(zoomEvents.length, 0, 'initial setData keeps saved zoom untouched');
      const alphaBefore = graph._alpha;
      // _reheat replenishes remainingLarge when a job already exists
      assert.ok(graph._layoutJob, 'layout job created for new graph');
      graph._layoutJob.remainingLarge = 2;
      graph._reheat(0.88, {fitOnSettle: true});
      assert.ok(graph._layoutJob.remainingLarge >= 70, `reheat replenished remainingLarge (got ${graph._layoutJob.remainingLarge})`);
      // Reduced-motion < 400 graph decays alpha smoothly to completion
      graph._tick(16);
      assert.ok(graph._alpha < alphaBefore, `reduced-motion < 400 graph decays alpha (${alphaBefore} -> ${graph._alpha})`);
      // Non-empty setLocalDepth notifies zoom
      graph.setLocalDepth(2);
      assert.ok(zoomEvents.length >= 1, 'non-empty setLocalDepth notifies onZoomChange');
    } finally {
      graph.destroy();
    }

    // 30b: CraftSelect keyboard traversal (Tab/Shift+Tab/Arrow/Space) & reposition renderWindow
    const host = dom.makeEl('div');
    dom.doc.body.append(host);
    let footerClicked = 0;
    let selectedVal = null;
    const cs = createCraftSelect({
      doc: dom.doc,
      searchable: true,
      options: Array.from({length: 40}, (_, i) => ({value: `v${i}`, label: `Item ${i}`})),
      pinnedTopItem: {value: '', label: 'All items'},
      footerAction: {label: 'Manage…', onClick: () => { footerClicked++; }},
      onChange: e => { selectedVal = e.value; },
    });
    host.append(cs.element);
    try {
      cs.open();
      const pop = cs.popover;
      const searchInput = pop.querySelector('.cs-search-input');
      const pinnedRow = pop.querySelector('.cs-pinned-option');
      const footerBtn = pop.querySelector('.cs-footer-action');
      const firstRow = pop.querySelector('.cs-spacer .cs-option');
      assert.equal(firstRow.tabIndex, -1, 'virtualized option rows have tabIndex = -1');
      assert.equal(dom.doc.activeElement, searchInput);

      // Tab from searchInput -> pinnedRow (popover stays OPEN!)
      pop.dispatchEvent({type: 'keydown', key: 'Tab', target: searchInput});
      assert.equal(cs.isOpen(), true, 'Tab to pinnedRow keeps popover open');
      assert.equal(dom.doc.activeElement, pinnedRow, 'Tab moved focus to pinnedRow');

      // Tab from pinnedRow -> footerBtn
      pop.dispatchEvent({type: 'keydown', key: 'Tab', target: pinnedRow});
      assert.equal(cs.isOpen(), true);
      assert.equal(dom.doc.activeElement, footerBtn, 'Tab moved focus to footerBtn');

      // Shift+Tab back -> pinnedRow, then Space activates pinnedRow
      pop.dispatchEvent({type: 'keydown', key: 'Tab', shiftKey: true, target: footerBtn});
      assert.equal(dom.doc.activeElement, pinnedRow);
      pop.dispatchEvent({type: 'keydown', key: ' ', target: pinnedRow});
      assert.equal(selectedVal, '', 'Space on pinnedRow selects pinnedTopItem');
      assert.equal(cs.isOpen(), false);

      // Reopen, navigate ArrowUp from index 0 -> pinnedRow, then Tab past footerBtn closes
      cs.open();
      pop.dispatchEvent({type: 'keydown', key: 'Enter', target: footerBtn});
      assert.equal(footerClicked, 1, 'Enter on footerBtn invokes footerAction');

      // Reposition updates mounted window when viewport shrinks on window resize
      cs.open();
      const rowsBefore = pop.querySelector('.cs-spacer').children.length;
      dom.win.innerHeight = 260;
      dom.win.dispatchEvent({type: 'resize'});
      const rowsAfter = pop.querySelector('.cs-spacer').children.length;
      assert.ok(rowsAfter <= rowsBefore, `resize reposition synced virtualized window (${rowsBefore} -> ${rowsAfter})`);
    } finally {
      cs.destroy();
    }
  });

  // 30c: VaultStore.runAutosave performs strictly 1 full-vault JSON.stringify when assumptionTracking is active
  const origStringify = JSON.stringify;
  let fullVaultStringifies = 0;
  try {
    const store = new VaultStore({
      vaultInfo: () => ({id: 'v1', name: 'V1', token: 'tok-30c', legacy: false}),
      readVault: () => '',
      saveVaultAsync: async () => ({ok: true}),
      saveVault: () => true,
    });
    store.current = {
      schemaVersion: 1,
      notes: [{id: 'n1', title: 'Alpha', source: 'A'.repeat(2000), preamble: '', updatedAt: 1}],
      settings: {
        assumptionTracking: {version: 1, assumptions: [], dependencies: []},
      },
      savedAt: 1,
    };
    store.info = {id: 'v1', name: 'V1', token: 'tok-30c'};
    JSON.stringify = function countedStringify(val, ...rest) {
      if (val && typeof val === 'object' && Array.isArray(val.notes) && val.notes[0]?.source?.length === 2000) {
        fullVaultStringifies++;
      }
      return origStringify.call(JSON, val, ...rest);
    };
    const res = await store.autosave('test');
    assert.equal(res.ok, true);
    assert.equal(fullVaultStringifies, 1, `expected strictly 1 full-vault JSON.stringify, got ${fullVaultStringifies}`);
  } finally {
    JSON.stringify = origStringify;
  }
});

// ============================================================================
// 69.11 (Bugs 30d–30h) — Notation preview disposal, PDF prepareOpen rollback,
//       Derivation retained selects, generate-brand-icons guard & Python UTF-8
// ============================================================================

test('69.11 (Bugs 30d–30h): notation disposes leaked preview on assertCurrent failure, pdf-workspace rolls back mid-restoreResources with expectedHash & attachments, derivation refreshes retained selects, brand-icon guard blocks Windows mixed-case/junctions, and closure tool uses UTF-8', async t => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    // 30d: notation-workflow disposes preview result when assertCurrent() throws post-onPreview
    let disposedCount = 0;
    const nStore = {
      info: {token: 'tok-not', name: 'V'},
      current: {
        notes: [
          {id: 'dst', title: 'Dest', source: 'Target body', preamble: '', updatedAt: 1},
          {id: 'src', title: 'Src', source: 'Incoming $\\alpha$', preamble: '', updatedAt: 1},
        ],
        settings: {},
      },
    };
    const nw = createNotationWorkflow({
      store: nStore,
      root: dom.doc.body,
      async onPreview() {
        // Simulate vault token changing mid-compile so post-await assertCurrent() throws!
        nStore.info.token = 'tok-changed';
        return {ok: true, dispose() { disposedCount++; }};
      },
    });
    try {
      await nw.open({noteId: 'dst', start: 0, end: 0, source: 'Target body'});
      nw.element.querySelector('[data-notation="preview-button"]').click();
      await new Promise(r => setTimeout(r, 25));
      assert.equal(disposedCount, 1, 'Typesetter preview result disposed exact-once when assertCurrent() throws');
    } finally {
      nw.dispose();
    }

    // 30e: pdf-workspace rolls back created project file (with expectedHash) + imported attachment #1 when attachment #2 fails, AND never deletes pre-existing files when listProjectFiles fails
    const validSha = 'a'.repeat(64);
    const pdfB64 = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
    const deletedPayloads = [];
    const discardedAtts = [];
    const discardedPdfs = [];
    let attCalls = 0;
    const nativeFailMid = {
      async inspectPDFDocument() { return {ok: true, isAnnotated: true, sha256: validSha}; },
      async ensurePDFDocument({documentId}) {
        return {
          ok: true, created: true,
          pdfDocument: {version: 1, sha256: validSha, fileName: 'paper.pdf', pageCount: 1, annotations: []},
          recovery: {
            document: {id: 'orig', title: 'Paper', pdfDocument: {version: 1, sha256: validSha, fileName: 'paper.pdf', pageCount: 1, annotations: []}},
            notes: [],
            resources: {
              projectFiles: [{name: 'newpkg.sty', source: '\\ProvidesPackage{newpkg}'}],
              attachments: [
                {path: 'attachments/a1.png', base64: TINY_PNG.toString('base64')},
                {path: 'attachments/a2.png', base64: TINY_PNG.toString('base64')},
              ],
            },
          },
        };
      },
      async readPDFDocument() { return {ok: true, base64: pdfB64, fileName: 'paper.pdf', sha256: validSha}; },
      async listProjectFiles() { return {ok: true, files: [{name: 'existing.sty', hash: 'h-existing'}]}; },
      async restoreProjectFiles() { return {ok: true, imported: 1, files: [{name: 'newpkg.sty', hash: 'sha-newpkg'}], revision: 'rev-2'}; },
      async importAttachment({name}) {
        attCalls++;
        if (attCalls === 1) return {ok: true, path: 'attachments/' + name};
        return {ok: false, error: 'disk full'};
      },
      async deleteProjectFile(p) { deletedPayloads.push(p); return {ok: true}; },
      async discardAttachments(p) { discardedAtts.push(...p.paths); return {ok: true}; },
      async discardPDF(p) { discardedPdfs.push(p.documentId); return {ok: true}; },
    };
    const wsMid = createPDFWorkspace({
      store: {info: {token: 'tok-pdf', name: 'V'}, native: nativeFailMid, current: {schemaVersion: 1, notes: [], settings: {}}, save: () => true, notify() {}},
    });
    await assert.rejects(() => wsMid.prepareOpen({name: 'paper.pdf', bytes: Buffer.from('%PDF-1.4\n%%EOF\n')}), /disk full/i);
    assert.deepEqual(deletedPayloads, [{vaultToken: 'tok-pdf', name: 'newpkg.sty', expectedHash: 'sha-newpkg'}], 'newly created .sty rolled back WITH expectedHash on mid-restoreResources failure');
    assert.deepEqual(discardedAtts, ['attachments/a1.png'], 'partially imported attachment #1 discarded on rollback');
    assert.equal(discardedPdfs.length, 1, 'staged PDF discarded on rollback');

    // When listProjectFiles fails, pre-existing files must NEVER be deleted on rollback
    const deletedWhenListFailed = [];
    const nativeListFail = {
      ...nativeFailMid,
      async listProjectFiles() { throw new Error('temporary IO error'); },
      async importAttachment() { return {ok: false, error: 'boom'}; },
      async deleteProjectFile(p) { deletedWhenListFailed.push(p); return {ok: true}; },
    };
    const wsListFail = createPDFWorkspace({
      store: {info: {token: 'tok-pdf2', name: 'V'}, native: nativeListFail, current: {schemaVersion: 1, notes: [], settings: {}}, save: () => true, notify() {}},
    });
    await assert.rejects(() => wsListFail.prepareOpen({name: 'paper.pdf', bytes: Buffer.from('%PDF-1.4\n%%EOF\n')}), /boom/i);
    assert.deepEqual(deletedWhenListFailed, [], 'failed listProjectFiles prevents accidental deletion of pre-existing project files');

    // 30f: derivation-workflow refreshes retained explanation <select> options on rebuildSteps()
    const oldDerivSrc = 'Old original passage.\n\nSecond old passage.';
    const newDerivSrc = 'Completely rewritten block one.\n\nCompletely rewritten block two.\n\nCompletely rewritten block three.';
    const oldAnchor = createReplayAnchor(oldDerivSrc, 0, oldDerivSrc.length, {wholeBody: true});
    const oldSteps = createReplaySteps(oldDerivSrc);
    oldSteps[0].title = 'Saved Step Title';
    oldSteps[0].explanation = 'Keep me!';
    const linkedDeck = makeDerivationPresentation({
      id: 'deck1',
      sourceTarget: {noteId: 'src1', frameId: null},
      anchor: oldAnchor,
      label: 'Linked Deck',
      mode: 'frames',
      steps: oldSteps,
    });
    const dStore = {
      info: {token: 'tok-drv', name: 'V'},
      current: {
        notes: [
          {id: 'src1', title: 'Derivation Note', source: newDerivSrc, preamble: '', updatedAt: 2},
          linkedDeck,
        ],
        settings: {},
      },
      save: () => true,
      notify() {},
    };
    const dw = createDerivationWorkflow({store: dStore, root: dom.doc.body});
    try {
      await dw.open({noteId: 'src1', start: 0, end: 0, source: newDerivSrc});
      const dlg = dom.doc.body.querySelector('.derivation-dialog');
      // Switch to Linked presentations list and open Review update (forces unmapped retained explanations!)
      dlg.querySelector('[data-replay="manage"]').click();
      const reviewBtn = [...dlg.querySelectorAll('button')].find(b => b.textContent === 'Review update');
      assert.ok(reviewBtn, 'Review update button rendered');
      reviewBtn.click();
      const retainedDetails = dlg.querySelector('[data-replay="retained"]');
      assert.equal(retainedDetails.hidden, false, 'retained explanations shown for unmapped review');
      const selectBefore = dlg.querySelector('[data-replay="retained-content"] select');
      const optsBefore = selectBefore.options.length; // placeholder + 3 steps = 4
      assert.equal(optsBefore, 4);
      // Uncheck a block boundary checkbox -> rebuildSteps() merges steps from 3 to 2!
      const blockCheckbox = dlg.querySelector('[data-replay="blocks"] input');
      blockCheckbox.checked = false;
      blockCheckbox.dispatchEvent({type: 'change'});
      const selectAfter = dlg.querySelector('[data-replay="retained-content"] select');
      assert.equal(selectAfter.options.length, 3, 'rebuildSteps() refreshed retained <select> options to 2 steps (+ placeholder)');
      // Pick Step 2 -> copies retained title/explanation and resets select value back to ''
      selectAfter.value = selectAfter.options[2].value;
      selectAfter.dispatchEvent({type: 'change'});
      assert.equal(selectAfter.value, '', 'retained select resets to placeholder after copying');
      const stepInputs = dlg.querySelectorAll('[data-replay="steps"] input');
      assert.equal(stepInputs[1].value, 'Saved Step Title', 'retained title copied into rebuilt Step 2');
    } finally {
      dw.close({force: true});
      dw.dispose();
    }
  });

  // 30g: generate-brand-icons.cjs case-insensitive Windows & sibling/junction path guard
  assert.equal(isPathInsideRoot('e:\\axiomatex\\1-active-workspace\\out', 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'), true);
  assert.equal(isPathInsideRoot('e:\\axiomatex\\1-active-workspace', 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'), true);
  assert.equal(isPathInsideRoot('E:\\AxiomaTeX\\1-Active-Workspace\\..foo', 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'), true);
  assert.equal(isPathInsideRoot('E:\\AxiomaTeX\\1-Active-Workspace-Backup\\Store', 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'), false);
  assert.equal(isPathInsideRoot('C:\\Outside\\Store', 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'), false);
  assert.throws(
    () => parseStoreAssetsArg(['node', 'gen.cjs', '--store-assets', 'e:\\axiomatex\\1-active-workspace\\art'], 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'),
    /Refusing to emit Store marketing artwork inside 1-Active-Workspace/,
  );
  assert.equal(
    parseStoreAssetsArg(['node', 'gen.cjs', '--store-assets', 'E:\\AxiomaTeX\\4-Microsoft-Store-Releases\\v1.21.2\\Store-Assets'], 'E:\\AxiomaTeX\\1-Active-Workspace', 'win32'),
    'E:\\AxiomaTeX\\4-Microsoft-Store-Releases\\v1.21.2\\Store-Assets',
  );
  // Real junction test on Windows (falls back gracefully if creation unavailable)
  const jTmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'axiom-v69-junc-'));
  t.after(() => fs.rmSync(jTmp, {recursive: true, force: true}));
  const linkDir = path.join(jTmp, 'ws-junction');
  let junctionCreated = false;
  try { fs.symlinkSync(ROOT, linkDir, 'junction'); junctionCreated = true; } catch {}
  if (junctionCreated) {
    assert.equal(isPathInsideRoot(path.join(linkDir, 'nested-out'), ROOT, process.platform), true, 'junction resolving inside workspace is blocked');
  }

  // 30h: verify-source-module-closure.py specifies encoding='utf-8' on all 3 I/O calls
  const pySrc = readRoot('tools', 'verify-source-module-closure.py');
  assert.match(pySrc, /read_text\(encoding='utf-8'\)/, 'read_text specifies encoding=utf-8');
  assert.match(pySrc, /subprocess\.run\([\s\S]*?text=True,\s*encoding='utf-8'/, 'subprocess.run specifies encoding=utf-8');
  assert.match(pySrc, /write_text\(output,\s*encoding='utf-8'\)/, 'write_text specifies encoding=utf-8');
  const pyTestSrc = readRoot('tools', 'test-source-module-closure.py');
  assert.match(pyTestSrc, /def test_directory_scan_reads_utf8_modules\b/, 'Python unit test covers UTF-8 directory scan');
});
