import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {
  normalizeDrawingProject,
  selectOrSliceDrawingItems,
  readPngDrawingProject,
  readPngDPI,
  embedPngDrawingProject,
} from '../app/src/main/assets/drawing-model.mjs';
import {createDrawingPanel} from '../app/src/main/assets/drawing-panel.mjs';
import {drawingEraseRange, drawingEraseSuffix, checkDrawingVectorComposition, exportDrawing} from '../app/src/main/assets/drawing-export.mjs';
import {createDrawingMathRenderer} from '../app/src/main/assets/drawing-math-renderer.mjs';
import {exportDrawingTikZ} from '../app/src/main/assets/drawing-tikz-export.mjs';
import {buildMathPlotItems} from '../app/src/main/assets/drawing-plotter.mjs';
import {reorderDrawingLayer} from '../app/src/main/assets/drawing-layers.mjs';
import {createDrawingSnapIndex, snapDrawingTranslation} from '../app/src/main/assets/drawing-snapping.mjs';
import {createDrawingContextProvider} from '../app/src/main/assets/drawing-workspace.mjs';
import {createLocalPDFViewer} from '../app/src/main/assets/local-pdf-viewer.mjs';
import {decodeBaselineTiffToRGBA, createLocalImageViewer} from '../app/src/main/assets/local-image-viewer.mjs';
import {exportAnnotatedPDF, pdfBytesSHA256} from '../app/src/main/assets/pdf-annotation-export.mjs';
import {localPDFTextIndex, captureLocalPDFSelection} from '../app/src/main/assets/local-pdf-selection.mjs';
import {createHighlightRecord, highlightTextHash} from '../app/src/main/assets/pdf-highlights.mjs';
import {validatePortableBackup, planPortableRestore, mergeBackupGraphPins} from '../app/src/main/assets/vault-backup-v26.mjs';
import {PDFDocument, StandardFonts, PDFName} from '../app/src/main/assets/vendor/pdf-lib.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readRoot = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

// ============================================================================
// Minimal rich DOM harness (matching v69/v70/v75/v86/v89 shim conventions)
// ============================================================================
function makeRichDom() {
  const attrsMap = new WeakMap();
  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...names) { for (const n of names) if (n) this.set.add(n); this._sync(); }
    remove(...names) { for (const n of names) this.set.delete(n); this._sync(); }
    toggle(name, force) {
      const next = force === undefined ? !this.set.has(name) : Boolean(force);
      if (next) this.set.add(name); else this.set.delete(name);
      this._sync();
      return next;
    }
    contains(name) { return this.set.has(name); }
    _sync() { this.el._className = [...this.set].join(' '); }
    _fromString(s) { this.set = new Set(String(s || '').split(/\s+/).filter(Boolean)); this._sync(); }
  }
  const matchOne = (el, sel) => {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.includes(',')) return sel.split(',').some(part => matchOne(el, part));
    const parts = sel.match(/([#.[]?[^#.[\]]+(?:\]|)?)/g) || [];
    for (const part of parts) {
      if (part.startsWith('#')) { if (el.id !== part.slice(1)) return false; }
      else if (part.startsWith('.')) { if (!el.classList.contains(part.slice(1))) return false; }
      else if (part.startsWith('[')) {
        const m = part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (m[2] !== undefined) { if (val !== m[2]) return false; }
        else if (val === null) return false;
      } else {
        if (el.tagName.toLowerCase() !== part.toLowerCase()) return false;
      }
    }
    return true;
  };
  const makeEl = (tag = 'div') => {
    const tagUpper = String(tag).toUpperCase();
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tagUpper,
      nodeName: tagUpper,
      nodeType: 1,
      get ownerDocument() { return doc; },
      id: '',
      _className: '',
      get className() { return this._className; },
      set className(v) { this.classList._fromString(v); },
      style: {
        setProperty(k, v) { this[k] = String(v); },
        removeProperty(k) { delete this[k]; },
      },
      dataset: new Proxy({}, {
        get(_, prop) {
          const attr = 'data-' + String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase());
          return attrs.get(attr);
        },
        set(_, prop, val) {
          const attr = 'data-' + String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase());
          attrs.set(attr, String(val));
          return true;
        },
      }),
      childNodes: [],
      get children() { return this.childNodes.filter(c => c && c.nodeType === 1); },
      parentNode: null,
      get parentElement() { return this.parentNode; },
      get isConnected() { let cur = this; while (cur) { if (cur === doc.body || cur === doc) return true; cur = cur.parentNode; } return false; },
      hidden: false,
      disabled: false,
      checked: false,
      open: false,
      value: '',
      type: tagUpper === 'INPUT' ? 'text' : '',
      width: 300,
      height: 150,
      clientWidth: 900,
      clientHeight: 600,
      scrollWidth: 900,
      scrollHeight: 600,
      scrollLeft: 0,
      scrollTop: 0,
      offsetTop: 0,
      offsetWidth: 160,
      offsetHeight: 80,
      _text: '',
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v ?? ''); },
      _innerHTML: '',
      get innerHTML() { return this._innerHTML; },
      set innerHTML(html) {
        this._innerHTML = String(html || '');
        this.childNodes = [];
        parseInto(this, this._innerHTML);
      },
      // Deliberately retain appended options like makeRichDom in v69/v70/v75
      _options: [],
      get options() {
        if (this.tagName !== 'SELECT') return undefined;
        const live = this.childNodes.filter(c => c.tagName === 'OPTION');
        for (const o of live) if (!this._options.includes(o)) this._options.push(o);
        return this._options;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
        if (k === 'value') this.value = String(v);
        if (k === 'type') this.type = String(v);
        if (k === 'hidden') this.hidden = true;
        if (k === 'checked') this.checked = true;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); if (k === 'hidden') this.hidden = false; },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') { this._text += n; continue; }
          if (!n) continue;
          if (n.nodeType === 11) { this.append(...n.childNodes.slice()); n.childNodes = []; continue; }
          if (n.parentNode) {
            const idx = n.parentNode.childNodes.indexOf(n);
            if (idx >= 0) n.parentNode.childNodes.splice(idx, 1);
          }
          n.parentNode = this;
          this.childNodes.push(n);
          if (this.tagName === 'SELECT' && n.tagName === 'OPTION' && !this._options.includes(n)) this._options.push(n);
        }
      },
      appendChild(n) { this.append(n); return n; },
      replaceChildren(...nodes) {
        for (const c of this.childNodes) c.parentNode = null;
        this.childNodes = [];
        this.append(...nodes);
      },
      remove() {
        if (!this.parentNode) return;
        const idx = this.parentNode.childNodes.indexOf(this);
        if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
        this.parentNode = null;
      },
      contains(target) {
        let cur = target;
        while (cur) { if (cur === this) return true; cur = cur.parentNode; }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) { if (matchOne(cur, sel)) return cur; cur = cur.parentNode; }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const c of node.childNodes) {
            if (c.nodeType !== 1) continue;
            if (matchOne(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        if (opts && typeof opts === 'object' && opts.signal) {
          opts.signal.addEventListener('abort', () => listeners.get(type)?.delete(fn), {once: true});
        }
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) {
        const e = {type: ev.type, target: ev.target || this, currentTarget: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...ev};
        for (const fn of [...(listeners.get(e.type) || [])]) fn.call(this, e);
        return !e.defaultPrevented;
      },
      click() { if (!this.disabled) { this.onclick?.({target: this, preventDefault() {}, stopPropagation() {}}); this.dispatchEvent({type: 'click', target: this}); } },
      focus() { doc.activeElement = this; },
      showModal() { this.open = true; },
      close() { this.open = false; },
      getBoundingClientRect() {
        return this._rect || {left: 0, top: 0, width: this.clientWidth, height: this.clientHeight, right: this.clientWidth, bottom: this.clientHeight};
      },
      setPointerCapture() {},
      releasePointerCapture() {},
      getContext() {
        if (this.tagName !== 'CANVAS') return null;
        return {
          canvas: this,
          font: '16px serif',
          textBaseline: 'alphabetic',
          fillStyle: '#000',
          strokeStyle: '#000',
          lineWidth: 1,
          globalAlpha: 1,
          globalCompositeOperation: 'source-over',
          save() {}, restore() {}, clearRect() {}, fillRect() {}, strokeRect() {},
          beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, arc() {}, ellipse() {}, rect() {},
          stroke() {}, fill() {}, clip() {}, translate() {}, scale() {}, rotate() {}, setTransform() {}, setLineDash() {},
          drawImage() {}, fillText() {},
          measureText(s) { return {width: String(s || '').length * 8}; },
          getImageData(x, y, w, h) { return {data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4), width: w, height: h}; },
          putImageData() {},
        };
      },
      toDataURL() {
        return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      },
      toBlob(cb) { cb(new Blob([new Uint8Array([137, 80, 78, 71])], {type: 'image/png'})); },
    };
    el.classList = new FakeClassList(el);
    attrsMap.set(el, attrs);
    return el;
  };
  function parseInto(parent, html) {
    const stack = [parent];
    const tokenRe = /<(\/?)([A-Za-z0-9-]+)([^>]*)>|([^<]+)/g;
    const voidTags = new Set(['input', 'img', 'br', 'hr', 'meta', 'link']);
    let m;
    while ((m = tokenRe.exec(html))) {
      if (m[4] !== undefined) {
        const cur = stack.at(-1);
        if (cur && m[4]) cur._text += m[4];
        continue;
      }
      const closing = m[1] === '/', tag = m[2].toLowerCase(), attrStr = m[3] || '';
      if (closing) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tagName.toLowerCase() === tag) { stack.length = i; break; }
        }
        continue;
      }
      const node = makeEl(tag);
      for (const am of attrStr.matchAll(/([A-Za-z0-9_:-]+)(?:\s*=\s*"([^"]*)")?/g)) {
        node.setAttribute(am[1], am[2] ?? '');
      }
      stack.at(-1).append(node);
      if (!voidTags.has(tag) && !attrStr.trim().endsWith('/')) stack.push(node);
    }
    for (const sel of parent.querySelectorAll('select')) {
      const firstOpt = sel.childNodes.find(c => c.tagName === 'OPTION');
      if (firstOpt && !sel.value) sel.value = firstOpt.value;
    }
  }
  const winListeners = new Map();
  const win = {
    devicePixelRatio: 1,
    innerWidth: 1200,
    innerHeight: 800,
    navigator: {clipboard: {async writeText() {}}},
    URL: {createObjectURL: () => 'blob:mock', revokeObjectURL() {}},
    Blob,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: cb => setTimeout(() => cb(performance.now()), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
      if (opts && typeof opts === 'object' && opts.signal) {
        opts.signal.addEventListener('abort', () => winListeners.get(type)?.delete(fn), {once: true});
      }
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
    getComputedStyle: () => ({paddingTop: '0px'}),
  };
  const doc = {
    nodeType: 9,
    hidden: false,
    activeElement: null,
    defaultView: win,
    body: null,
    fonts: {ready: Promise.resolve()},
    createElement: tag => makeEl(tag),
    createDocumentFragment() { return {nodeType: 11, childNodes: [], append(...n) { for (const x of n) if (x) this.childNodes.push(x); }}; },
    addEventListener(type, fn, opts) { win.addEventListener('doc:' + type, fn, opts); },
    removeEventListener(type, fn) { win.removeEventListener('doc:' + type, fn); },
    getSelection() { return {rangeCount: 0, isCollapsed: true}; },
  };
  doc.body = makeEl('body');
  win.document = doc;
  return {doc, win, makeEl};
}

async function withGlobalDom(dom, fn) {
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    IntersectionObserver: globalThis.IntersectionObserver,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.window = dom.win;
  globalThis.document = dom.doc;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
  globalThis.getComputedStyle = dom.win.getComputedStyle;
  globalThis.requestAnimationFrame = dom.win.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.win.cancelAnimationFrame;
  try { return await fn(); }
  finally { Object.assign(globalThis, saved); }
}

// ============================================================================
// 94.1 (B2-F1, B2-F2, B2-F3): Figure Studio draggable card resize re-clamp,
//      bounded custom <option> in syncSelectValue, and finishGesture cursor
// ============================================================================
test('94.1 (B2-F1..F3): Figure Studio re-clamps dragged cards on resize, bounds zoom <option> nodes, and restores tool cursor after pan', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const panel = createDrawingPanel({root, project: normalizeDrawingProject({width: 800, height: 600, items: []})});
    try {
      const workarea = root.querySelector('.dp-workarea');
      let workW = 800, workH = 600;
      workarea.getBoundingClientRect = () => ({left: 0, top: 0, width: workW, height: workH, right: workW, bottom: workH});

      // B2-F1: Drag math card to far right, then shrink pane and trigger layout via setZoom
      const mathWrap = root.querySelector('[data-dp="math-wrap"]');
      const mathDrag = root.querySelector('[data-dp="math-drag"]');
      mathWrap.hidden = false;
      mathWrap.getBoundingClientRect = () => ({left: 500, top: 400, width: 240, height: 150, right: 740, bottom: 550});
      mathDrag.dispatchEvent({type: 'pointerdown', button: 0, pointerId: 1, clientX: 510, clientY: 410});
      assert.equal(mathWrap.style.maxWidth, 'calc(100% - 8px)');
      // Unrelated pointerId 2 must be ignored during active drag
      dom.win.dispatchEvent({type: 'pointermove', pointerId: 2, clientX: 10, clientY: 10});
      assert.equal(mathWrap.style.left, '500px');
      dom.win.dispatchEvent({type: 'pointermove', pointerId: 1, clientX: 550, clientY: 440});
      assert.equal(mathWrap.style.left, '540px');
      dom.win.dispatchEvent({type: 'pointerup', pointerId: 1});
      // Shrink workarea to narrower than previous left and re-layout
      workW = 360; workH = 300;
      panel.setZoom(1);
      assert.ok(parseFloat(mathWrap.style.left) <= 360 - 240 - 4, `dragged card re-clamped horizontally (got ${mathWrap.style.left})`);
      assert.ok(parseFloat(mathWrap.style.top) <= 300 - 150 - 4, `dragged card re-clamped vertically (got ${mathWrap.style.top})`);
      // Narrow-pane clamp non-inversion (workW < cardRect.width)
      workW = 180;
      panel.setZoom(1);
      assert.equal(mathWrap.style.left, '4px', 'narrow pane clamps card left to 4px without negative inversion');

      // B2-F2: Repeated non-preset zoom steps never accumulate unbounded <option> nodes
      const zoomSel = root.querySelector('[data-dp="zoom"]');
      const baselineOptions = zoomSel.childNodes.filter(c => c.tagName === 'OPTION').length;
      for (let i = 0; i < 40; i++) panel.setZoom(0.41 + i * 0.03);
      const afterCustom = zoomSel.childNodes.filter(c => c.tagName === 'OPTION').length;
      assert.equal(afterCustom, baselineOptions + 1, `at most 1 custom option added (got ${afterCustom} vs baseline ${baselineOptions})`);
      panel.setZoom('fit');
      const afterBuiltin = zoomSel.childNodes.filter(c => c.tagName === 'OPTION').length;
      assert.equal(afterBuiltin, baselineOptions, 'returning to built-in preset detaches custom option');

      // B2-F3: Ending Space-pan restores 'copy' for eyedropper and 'text' for math/text tools
      const panelEl = root.querySelector('.drawing-panel');
      const overlay = root.querySelector('[data-dp="overlay"]');
      panelEl.dispatchEvent({type: 'keydown', key: 'i', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: overlay});
      assert.equal(overlay.style.cursor, 'copy');
      panelEl.dispatchEvent({type: 'keydown', key: ' ', code: 'Space', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: overlay});
      overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 5, clientX: 100, clientY: 100});
      assert.equal(overlay.style.cursor, 'grabbing');
      dom.win.dispatchEvent({type: 'keyup', code: 'Space'});
      overlay.dispatchEvent({type: 'pointerup', pointerId: 5, clientX: 120, clientY: 120});
      assert.equal(overlay.style.cursor, 'copy', 'eyedropper cursor restored after panGesture ends');
    } finally {
      panel.destroy();
    }
  });
});

// ============================================================================
// 94.2 (B2-F4, B2-F5): busy guards, applyMath allowBusy, open-polyline fill,
//      group-unit alignment, Ctrl+G/Shift+G/AltGr, cancelled export, linkMathNote
// ============================================================================
test('94.2 (B2-F4..F5): busy guards, applyMath allowBusy, open-polyline fill isolation, rigid group align, Ctrl+G no-op & AltGr, cancelled export', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const errors = [];
    let releaseExport;
    dom.win.Native = {
      exportFile: () => new Promise(resolve => { releaseExport = resolve; }),
    };
    let resolvePreview;
    const mockMath = {
      sync() {},
      state() { return {status: 'ready', artifact: {widthEm: 2, heightEm: 1, baselineEm: 0.8}}; },
      measuredItem(item) { return {...item, width: 40, height: 20, baseline: 16}; },
      bounds(item) { return {x: item.x, y: item.y, width: 40, height: 20}; },
      paint() { return true; },
      subscribe() { return () => {}; },
      async prepare() { return new Map(); },
      preview() { return new Promise(resolve => { resolvePreview = resolve; }); },
    };
    let capturedIsCurrent = null;
    const initial = normalizeDrawingProject({
      width: 800,
      height: 600,
      items: [
        {id: 'open-poly', type: 'polyline', layerId: 'layer-1', color: '#111827', thickness: 2, points: [{x: 10, y: 10}, {x: 80, y: 40}, {x: 120, y: 10}]},
        {id: 'closed-poly', type: 'polyline', layerId: 'layer-1', color: '#111827', thickness: 2, closed: true, fill: '#ff0000', points: [{x: 200, y: 10}, {x: 260, y: 10}, {x: 230, y: 70}]},
        {id: 'g1', type: 'rectangle', layerId: 'layer-1', groupId: 'grp-a', color: '#111827', fill: 'none', thickness: 2, x1: 300, y1: 200, x2: 340, y2: 240},
        {id: 'g2', type: 'rectangle', layerId: 'layer-1', groupId: 'grp-a', color: '#111827', fill: 'none', thickness: 2, x1: 380, y1: 220, x2: 420, y2: 260},
      ],
    });
    const panel = createDrawingPanel({
      root,
      project: initial,
      mathRenderer: mockMath,
      onError: err => errors.push(err),
      chooseNote: async opts => { capturedIsCurrent = opts?.isCurrent; return {noteId: 'n1', noteTitle: 'Target'}; },
    });
    try {
      const panelEl = root.querySelector('.drawing-panel');
      const overlay = root.querySelector('[data-dp="overlay"]');

      // B2-F4: $('fill') never leaks fill onto open polyline when both open & closed are selected
      panelEl.dispatchEvent({type: 'keydown', key: 'a', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: overlay});
      const filledCb = root.querySelector('[data-dp="filled"]');
      filledCb.checked = true;
      filledCb.dispatchEvent({type: 'change'});
      const fillInput = root.querySelector('[data-dp="fill"]');
      fillInput.value = '#00aa55';
      fillInput.dispatchEvent({type: 'change'});
      const afterFill = panel.getProject().items;
      assert.equal(afterFill.find(i => i.id === 'open-poly').fill, undefined, 'open polyline must not receive fill');
      assert.equal(afterFill.find(i => i.id === 'closed-poly').fill, '#00aa55', 'closed polyline receives fill on change-without-input');

      // B2-F5: Ctrl+G with < 2 selected and Ctrl+Shift+G on ungrouped selection cause zero errors and zero undo noise
      panelEl.dispatchEvent({type: 'keydown', key: 'Escape', target: overlay});
      const undoBefore = root.querySelector('[data-dp="undo"]').disabled;
      panelEl.dispatchEvent({type: 'keydown', key: 'g', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: overlay});
      panelEl.dispatchEvent({type: 'keydown', key: 'g', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, target: overlay});
      assert.equal(errors.length, 0, 'Ctrl+G with < 2 items must not emit an error toast');
      assert.equal(root.querySelector('[data-dp="undo"]').disabled, undoBefore);

      // B2-F5: AltGr (ctrlKey && altKey) must NOT trigger Ctrl+A or Ctrl+Z
      panelEl.dispatchEvent({type: 'keydown', key: 'a', ctrlKey: true, altKey: true, metaKey: false, shiftKey: false, target: overlay});
      assert.equal(root.querySelector('[data-dp="selected-count"]').textContent, '0 selected', 'AltGr+A ignored');

      // B2-F4: Rigid group alignment preserves internal offset between g1 & g2 when aligning single group to canvas left
      overlay._rect = {left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600};
      overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 300, clientY: 220});
      overlay.dispatchEvent({type: 'pointerup', pointerId: 1, clientX: 300, clientY: 220});
      assert.equal(root.querySelector('[data-dp="selected-count"]').textContent, '2 selected', 'clicking g1 selects entire grp-a');
      root.querySelector('[data-dp-align="left"]').click();
      const g1 = panel.getProject().items.find(i => i.id === 'g1');
      const g2 = panel.getProject().items.find(i => i.id === 'g2');
      assert.ok(Math.abs(g1.x1 - 0) < 0.5, `g1 aligned to canvas left x=0 (got ${g1.x1})`);
      assert.ok(Math.abs((g2.x1 - g1.x1) - 80) < 0.5, `g2 preserved 80px offset relative to g1 (got ${g2.x1 - g1.x1})`);

      // B2-F4: In-flight exportFile locks secondary mutators (clear/name/delete) and updates status on cancel
      root.querySelector('[data-dp="export-format"]').value = 'tikz';
      root.querySelector('[data-dp="export"]').click();
      await new Promise(r => setTimeout(r, 10));
      const countWhileBusy = panel.getProject().items.length;
      root.querySelector('[data-dp="clear"]').dispatchEvent({type: 'click'});
      root.querySelector('[data-dp="name"]').value = 'MutatedDuringBusy';
      root.querySelector('[data-dp="name"]').dispatchEvent({type: 'change'});
      assert.equal(panel.getProject().items.length, countWhileBusy, 'clear blocked while busy');
      assert.notEqual(panel.getProject().name, 'MutatedDuringBusy', 'name edit blocked while busy');
      releaseExport({ok: false, canceled: true});
      await new Promise(r => setTimeout(r, 10));
      assert.match(root.querySelector('[data-dp="status"]').textContent, /cancelled/i);

      // B2-F4 + B2-F5: applyMath commits cleanly via {allowBusy: true} and linkMathNote passes isCurrent
      panelEl.dispatchEvent({type: 'keydown', key: 'm', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: overlay});
      overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 3, clientX: 150, clientY: 150});
      overlay.dispatchEvent({type: 'pointerup', pointerId: 3, clientX: 150, clientY: 150});
      root.querySelector('[data-dp="math-link"]').click();
      await new Promise(r => setTimeout(r, 10));
      assert.equal(typeof capturedIsCurrent, 'function', 'linkMathNote passes isCurrent predicate to chooseNote');
      root.querySelector('[data-dp="math-latex"]').value = 'E = mc^2';
      root.querySelector('[data-dp="math-apply"]').click();
      await new Promise(r => setTimeout(r, 10));
      resolvePreview({width: 50, height: 22, baseline: 18, artifact: {}});
      await new Promise(r => setTimeout(r, 20));
      assert.ok(panel.getProject().items.some(i => i.type === 'math' && i.latex === 'E = mc^2'), 'applyMath committed while busy === true');
    } finally {
      panel.destroy();
    }
  });
});

// ============================================================================
// 94.3 (B2-F6, B2-F7, B2-F8): drawing-model idempotence, point budget & PNG cap
// ============================================================================
test('94.3 (B2-F6..F8): drawing-model rounding idempotence, null-point guard, slice point-budget fallback, and PNG 4 MB base64 cap', () => {
  // B2-F6: Idempotent normalization without -0 or 0/1 drift
  const raw = {
    width: 800,
    height: 600,
    items: [
      {id: 'r1', type: 'rectangle', color: '#111827', fill: '#ff0000', thickness: 2, x1: 10, y1: 10, x2: 100, y2: 100, rotation: 0.0001, opacity: 0.9999, fillOpacity: 0.9999},
      {id: 'r2', type: 'rectangle', color: '#111827', fill: 'none', thickness: 2, x1: 120, y1: 10, x2: 200, y2: 100, rotation: -0.0001},
    ],
  };
  const pass1 = normalizeDrawingProject(raw);
  const pass2 = normalizeDrawingProject(pass1);
  assert.deepEqual(pass1, pass2, 'normalizeDrawingProject is strictly idempotent');
  assert.equal(pass1.items[0].rotation, undefined);
  assert.equal(pass1.items[0].opacity, undefined);
  assert.equal(pass1.items[0].fillOpacity, undefined);
  assert.equal(pass1.items[1].rotation, undefined);
  assert.throws(() => normalizeDrawingProject({width: 800, height: 600, items: [{id: 'p1', type: 'polyline', color: '#000000', thickness: 2, points: [{x: 0, y: 0}, null]}]}), /drawing point is invalid/i);
  assert.throws(() => normalizeDrawingProject({width: 800, height: 600, items: [{id: 'c1', type: 'rectangle', color: '#000000', fill: 'none', thickness: 2, x1: 0, y1: 0, x2: 50, y2: 50, clip: [{x: 0, y: 0}, null, {x: 10, y: 10}]}]}), /drawing point is invalid/i);

  // B2-F7: selectOrSliceDrawingItems enforces DRAWING_LIMITS.points (120,000) and falls back cleanly
  const bigPts = Array.from({length: 70_000}, (_, idx) => {
    const t = (idx / 70_000) * Math.PI * 2;
    return {x: 300 + Math.cos(t) * 200, y: 300 + Math.sin(t) * 200};
  });
  const bigProj = normalizeDrawingProject({
    width: 800,
    height: 600,
    items: [{id: 'big', type: 'polyline', closed: true, color: '#111827', fill: '#336699', thickness: 2, points: bigPts}],
  });
  const sliced = selectOrSliceDrawingItems(bigProj, {mode: 'rect', rect: {x: 200, y: 200, width: 200, height: 200}});
  assert.equal(sliced.changed, false, 'falls back to whole-item selection instead of exceeding 120,000 points');
  assert.deepEqual(sliced.selectedIds, ['big']);
  assert.doesNotThrow(() => normalizeDrawingProject(sliced.project));

  // Default nextId never collides with an existing `${base}-part-1`
  const repProj = normalizeDrawingProject({
    width: 800,
    height: 600,
    items: [
      {id: 'stroke', type: 'line', color: '#111827', thickness: 2, x1: 10, y1: 50, x2: 200, y2: 50},
      {id: 'stroke-part-1', type: 'line', color: '#111827', thickness: 2, x1: 10, y1: 100, x2: 20, y2: 100},
    ],
  });
  const repSlice = selectOrSliceDrawingItems(repProj, {mode: 'rect', rect: {x: 50, y: 30, width: 100, height: 40}});
  const ids = repSlice.project.items.map(i => i.id);
  assert.equal(new Set(ids).size, ids.length, 'default nextId avoids colliding with pre-existing stroke-part-1');

  // B2-F8: readPngDrawingProject rejects > 4_000_000 base64 tEXt chunk before atob, and readPngDPI returns null on corrupt base64
  const kw = new TextEncoder().encode('AxiomaTeXDrawing');
  const fakePayloadLen = 4_000_010;
  const totalLen = 8 + 12 + kw.length + 1 + fakePayloadLen + 12;
  const hugePng = new Uint8Array(totalLen);
  hugePng.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const view = new DataView(hugePng.buffer);
  const dataLen = kw.length + 1 + fakePayloadLen;
  view.setUint32(8, dataLen, false);
  hugePng.set([116, 69, 88, 116], 12); // tEXt
  hugePng.set(kw, 16);
  hugePng[16 + kw.length] = 0;
  hugePng.fill(65, 17 + kw.length, 16 + dataLen); // 'A'
  assert.equal(readPngDrawingProject(hugePng), null, 'oversized tEXt chunk rejected cleanly before atob');
  assert.equal(readPngDPI('data:image/png;base64,!!!not-valid-base64!!!'), null, 'readPngDPI catches malformed base64');

  // Valid round-trip still works
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const embedded = embedPngDrawingProject(tinyPng, {width: 400, height: 300, items: []}, {drawingId: 'd-ok'});
  const round = readPngDrawingProject(embedded);
  assert.equal(round?.drawingId, 'd-ok');
  assert.equal(round?.project?.width, 400);
});

// ============================================================================
// 94.4 (B2-F9..F12): drawing-export & drawing-math-renderer isolation/staleness
// ============================================================================
test('94.4 (B2-F9..F12): drawing-export text fallback & diagnostics; drawing-math-renderer per-item decode isolation, stale preview, vault-safe invalidate & hidden-layer prepare', async () => {
  // B2-F9 & B2-F10: legacyTextImage fallback when actualBoundingBox* is missing + context save/restore + image diagnostic
  let savedCount = 0, restoredCount = 0;
  const mockCanvasFactory = () => {
    const c = {
      width: 200,
      height: 120,
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      getContext() {
        return {
          canvas: c,
          font: 'initial-font',
          textBaseline: 'alphabetic',
          save() { savedCount++; },
          restore() { restoredCount++; },
          clearRect() {}, fillRect() {}, strokeRect() {},
          beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, rect() {}, stroke() {}, fill() {}, clip() {},
          translate() {}, scale() {}, rotate() {}, setLineDash() {}, drawImage() {}, fillText() {},
          measureText(s) { return {width: Math.max(8, String(s || '').length * 10)}; }, // NO actualBoundingBox*!
          getImageData: () => ({data: new Uint8ClampedArray(200 * 120 * 4), width: 200, height: 120}),
        };
      },
    };
    return c;
  };
  const exp = await exportDrawing({
    width: 200,
    height: 120,
    items: [
      {id: 't1', type: 'text', color: '#111827', thickness: 2, x: 10, y: 10, width: 80, height: 24, fontSize: 18, text: 'Hello'},
      {id: 'img-bad', type: 'image', color: '#111827', thickness: 2, x1: 10, y1: 50, x2: 80, y2: 100, attachmentPath: 'attachments/missing.png'},
    ],
  }, {format: 'svg', crop: false, createCanvas: mockCanvasFactory});
  const svgStr = new TextDecoder().decode(exp.bytes);
  assert.ok(svgStr.includes('<image'), 'legacyTextImage emitted raster text despite missing actualBoundingBox* metrics');
  assert.ok(savedCount > 0 && savedCount === restoredCount, 'canvas save/restore balanced');
  assert.ok(exp.diagnostics.some(d => /embedded image could not be decoded/i.test(d)), 'missing image records export diagnostic');

  // B2-F10: drawingEraseRange guards NaN / inverted range without breaking drawingEraseSuffix
  const fakeTree = {start: 0, end: 2, left: {start: 0, end: 1, reference: 'a'}, right: {start: 1, end: 2, reference: 'b'}, reference: 'ab'};
  assert.deepEqual(drawingEraseRange(fakeTree, NaN, 2), []);
  assert.deepEqual(drawingEraseRange(fakeTree, 2, 1), []);
  assert.deepEqual(drawingEraseSuffix(fakeTree, 1), ['b']);
  assert.equal(checkDrawingVectorComposition([{nodes: [{eraseStart: 0}], erasers: []}], {width: 100, height: 100}).stages, 0);

  // B2-F11: Post-compile loadImage/budget error does NOT trigger O(N log N) TeX recompilation bisection
  let compileCalls = 0;
  let vault = 'v1';
  let holdCompile = null;
  const renderer = createDrawingMathRenderer({
    getVaultToken: () => vault,
    getContext: () => ({preamble: ''}),
    typesetterFactory: () => ({
      async fragmentImages(tokens) {
        compileCalls++;
        if (holdCompile) await holdCompile;
        const map = new Map();
        for (const tk of tokens) {
          map.set(tk.renderKey, {url: tk.source.includes('HUGE') ? 'huge' : 'ok', widthEm: 1, heightEm: 1, baselineEm: 0.8});
        }
        return map;
      },
      destroy() {},
    }),
    loadImage: async row => {
      if (row.url === 'huge') throw new Error('Image decode failed');
      return {image: {width: 10, height: 10}};
    },
  });
  try {
    const a = {id: 'a', type: 'math', layerId: 'l1', latex: 'x', fontSize: 20, color: '#000000', x: 0, y: 0};
    const b = {id: 'b', type: 'math', layerId: 'l1', latex: 'HUGE', fontSize: 20, color: '#000000', x: 0, y: 0};
    const c = {id: 'c', type: 'math', layerId: 'l1', latex: 'z', fontSize: 20, color: '#000000', x: 0, y: 0};
    const res = await renderer.prepare([a, b, c], {strict: false});
    assert.equal(compileCalls, 1, 'post-compile decode failure must not re-run TeX via bisection');
    assert.equal(res.has('a'), true);
    assert.equal(res.has('b'), false);
    assert.equal(res.has('c'), true);

    // B2-F12: prepare(project) excludes hidden layers
    compileCalls = 0;
    const hiddenRes = await renderer.prepare({
      layers: [{id: 'vis', visible: true}, {id: 'hid', visible: false}],
      items: [
        {id: 'v1', type: 'math', layerId: 'vis', latex: 'a+b', fontSize: 20, color: '#000000', x: 0, y: 0},
        {id: 'h1', type: 'math', layerId: 'hid', latex: 'c+d', fontSize: 20, color: '#000000', x: 0, y: 0},
      ],
    });
    assert.equal(hiddenRes.has('v1'), true);
    assert.equal(hiddenRes.has('h1'), false, 'hidden layer math label skipped in prepare(project)');

    // B2-F12: preview() throws DRAWING_STALE (not stale compile error) if invalidated mid-flight
    let releaseHold;
    holdCompile = new Promise(r => { releaseHold = r; });
    const failingPreview = renderer.preview({id: 'p-bad', type: 'math', layerId: 'vis', latex: 'HUGE', fontSize: 20, color: '#000000', x: 0, y: 0});
    await new Promise(r => setTimeout(r, 10));
    renderer.invalidate();
    releaseHold();
    holdCompile = null;
    await assert.rejects(failingPreview, err => err.code === 'DRAWING_STALE', 'invalidated preview rejects with DRAWING_STALE before stale decode error');

    // B2-F12: invalidate() 180ms timer does not compile old-vault labels after vault switch
    compileCalls = 0;
    renderer.sync({items: [{id: 'old-v', type: 'math', layerId: 'vis', latex: 'old+1', fontSize: 20, color: '#000000', x: 0, y: 0}]});
    await new Promise(r => setTimeout(r, 20));
    const beforeSwitch = compileCalls;
    renderer.invalidate();
    vault = 'v2';
    await new Promise(r => setTimeout(r, 230));
    assert.equal(compileCalls, beforeSwitch, '180ms invalidate timer suppressed after vault token switched');
  } finally {
    renderer.destroy();
  }
});

// ============================================================================
// 94.5 (B2-F13..F15): TikZ \maxdimen clamp, Plotter Infinity/tiny/piMode/asymptote/
//      Riemann, plus layers/snapping/drawing-workspace edges
// ============================================================================
test('94.5 (B2-F13..F15): TikZ cutout stays under TeX \\maxdimen; Plotter handles Infinity/tiny/piMode/asymptotes/Riemann; layers/snapping/workspace edges', async () => {
  // B2-F13: 4096x2929 canvas at pixelsPerCm=10 with closed cutout eraser stays safely below TeX \maxdimen (~575.83 cm)
  const tikz = exportDrawingTikZ({
    width: 4096,
    height: 2929,
    items: [
      {id: 'rect', type: 'rectangle', layerId: 'layer-1', color: '#111827', fill: '#336699', thickness: 2, x1: 100, y1: 100, x2: 300, y2: 300},
      {id: 'cut', type: 'eraser', closed: true, layerId: 'layer-1', color: '#000000', thickness: 1, points: [{x: 150, y: 150}, {x: 250, y: 150}, {x: 250, y: 250}, {x: 150, y: 250}]},
    ],
  }, {crop: true, pixelsPerCm: 10});
  const clipLine = tikz.code.split('\n').find(l => l.includes('\\clip[overlay, even odd rule]'));
  assert.ok(clipLine, 'cutout clip emitted');
  const coords = [...clipLine.matchAll(/\((-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\)/g)].flatMap(m => [Number(m[1]), Number(m[2])]);
  assert.ok(coords.every(c => Math.abs(c) <= 540), `all cutout clip coordinates within ±540 cm (< TeX \\maxdimen), got ${clipLine}`);

  // B2-F14: Infinity spans rejected cleanly
  assert.throws(() => buildMathPlotItems({xMin: '-1e308', xMax: '1e308', yMin: '-1', yMax: '1', expr: 'x'}), /valid x range/i);
  assert.throws(() => buildMathPlotItems({xMin: '-1', xMax: '1', yMin: '-1e308', yMax: '1e308', expr: 'x'}), /valid y range/i);
  assert.throws(() => buildMathPlotItems({mode: 'parametric', tMin: '-1e308', tMax: '1e308', xMin: '-2', xMax: '2', yMin: '-2', yMax: '2'}), /valid parameter range/i);

  // B2-F14: Micro-scale [0, 1e-10] produces distinct in-range ticks (not off-canvas '0's!)
  const tinyItems = buildMathPlotItems({xMin: '0', xMax: '1e-10', yMin: '0', yMax: '1e-10', expr: 'x', tickMode: 'text'});
  const xTickLabels = tinyItems.filter(i => i.type === 'text' && !['x', 'y'].includes(i.text)).map(i => i.text);
  assert.ok(xTickLabels.length >= 2, 'micro-scale ticks generated');
  assert.ok(xTickLabels.every(t => t !== '0'), `micro-scale ticks are non-zero scientific labels: ${xTickLabels.join(', ')}`);
  const xTickLines = tinyItems.filter(i => i.id.startsWith('plot-') && i.type === 'line' && i.x1 === i.x2 && Math.abs(i.y2 - i.y1) === 8);
  assert.ok(xTickLines.every(t => t.x1 >= 159 && t.x1 <= 801), 'micro-scale ticks lie strictly inside plot box');

  // B2-F14 CRITICAL BONUS: piMode: true at [1e20, 1e20 + 16384] must terminate immediately without hanging!
  const t0 = performance.now();
  const hugePi = buildMathPlotItems({xMin: '1e20', xMax: '100000000000000016384', yMin: '-2', yMax: '2', expr: 'sin(x)', piTicks: true, tickMode: 'text'});
  assert.ok(performance.now() - t0 < 500, 'huge-offset piMode completed rapidly without infinite loop');
  assert.ok(hugePi.length > 0);

  // B2-F14: 1/x and sqrt(x^2-1) integrals split across asymptotes/domain gaps instead of bridging!
  const invPlot = buildMathPlotItems({
    xMin: '-2', xMax: '2', yMin: '-5', yMax: '5', expr: '1/x',
    integral: {enabled: true, a: '-2', b: '2'},
    tickMode: 'none',
  });
  const invShades = invPlot.filter(i => i.type === 'polyline' && i.closed);
  assert.ok(invShades.length >= 2, `1/x integral splits across x=0 asymptote into >= 2 polygons (got ${invShades.length})`);

  const gapPlot = buildMathPlotItems({
    xMin: '-2', xMax: '2', yMin: '-2', yMax: '3', expr: 'sqrt(x^2 - 1)',
    integral: {enabled: true, a: '-2', b: '2'},
    tickMode: 'none',
  });
  const gapShades = gapPlot.filter(i => i.type === 'polyline' && i.closed);
  assert.ok(gapShades.length >= 2, `sqrt(x^2-1) integral splits across (-1, 1) NaN gap (got ${gapShades.length})`);

  // B2-F14: Off-viewport Riemann bars emit 0 degenerate slivers
  const offRiemann = buildMathPlotItems({
    xMin: '0', xMax: '4', yMin: '-2', yMax: '2', expr: '1',
    riemann: {enabled: true, a: '10', b: '20', n: 5},
    tickMode: 'none',
  });
  assert.equal(offRiemann.filter(i => i.type === 'rectangle').length, 0, 'off-viewport Riemann bars are skipped');

  // B2-F15: drawing-layers NaN direction, drawing-snapping clipped line + 4 corners, drawing-workspace commented \ref
  const layered = normalizeDrawingProject({
    width: 400, height: 300,
    layers: [{id: 'l1', name: 'One', visible: true, locked: false}, {id: 'l2', name: 'Two', visible: true, locked: false}],
    activeLayerId: 'l2',
    items: [],
  });
  const reordered = reorderDrawingLayer(layered, 'l2', NaN);
  assert.deepEqual(reordered.layers.map(l => l.id), ['l1', 'l2'], 'NaN direction is a no-op');

  const snapProj = normalizeDrawingProject({
    width: 500, height: 500,
    items: [
      {id: 'target', type: 'rectangle', color: '#000000', fill: 'none', thickness: 2, x1: 200, y1: 100, x2: 240, y2: 140},
      {id: 'clipped-line', type: 'line', color: '#000000', thickness: 2, x1: 0, y1: 0, x2: 400, y2: 0, clip: [{x: 10, y: -5}, {x: 50, y: -5}, {x: 50, y: 5}, {x: 10, y: 5}]},
    ],
  });
  const idx = createDrawingSnapIndex(snapProj);
  assert.ok(idx.x.some(row => row.id === 'clipped-line' && Math.abs(row.value - 50) < 1), 'clipped line uses clipped boundsFor');
  // Top-right corner of moving box (100+100=200, y=102) snaps cleanly to target top-left (200, 100)
  const snapped = snapDrawingTranslation({x: 100, y: 102, width: 100, height: 80}, {x: -2, y: 0}, idx, {tolerance: 8});
  assert.equal(snapped.delta.x, 0, 'top-right corner snapped to target x=200');
  assert.equal(snapped.delta.y, -2, 'top-right corner snapped to target y=100');

  const fakeStore = {
    info: {token: 'tok-1'},
    current: {notes: [{id: 'n1', title: 'Note', source: 'Hello', preamble: ''}], settings: {preamble: ''}},
    projectFilesRevision: 0,
    filesFor: () => ({}),
    attachments: new Map(),
  };
  const provider = createDrawingContextProvider({store: fakeStore, getAux: () => ''});
  const ctx = await provider({noteId: 'n1', frameId: null}, {sources: ['$x^2$ % see \\ref{eq:1}']});
  assert.equal(ctx.aux, '', 'commented \\ref does not falsely block rendering when aux is empty');
  await assert.rejects(() => provider({noteId: 'n1', frameId: null}, {sources: ['$x^2$ \\ref{eq:1}']}), /Compile the original context/);
});

// ============================================================================
// 94.6 (B2-P1, B2-P2): local-pdf-viewer & local-image-viewer hardening
// ============================================================================
test('94.6 (B2-P1..P2): local-pdf-viewer canvas zeroing/password reset/dimension guard/single-page keys; local-image-viewer TIFF guards, 16-bit palette & closeImage', async () => {
  // B2-P1 source & runtime checks on local-pdf-viewer.mjs
  const pdfSrc = readRoot('app', 'src', 'main', 'assets', 'local-pdf-viewer.mjs');
  assert.match(pdfSrc, /if\(item\.canvas\)\{item\.canvas\.width=item\.canvas\.height=0;item\.canvas\.remove\(\);\}/);
  assert.match(pdfSrc, /password\.hidden=true;password\.onsubmit=null;passwordInput\.value='';/);
  assert.match(pdfSrc, /natW=Math\.max\(1,Number\(item\.natural\?\.width\)\|\|0\),natH=Math\.max\(1,Number\(item\.natural\?\.height\)\|\|0\)/);
  assert.match(pdfSrc, /item\.page=null;item\.viewport=null;/);
  assert.match(pdfSrc, /if\(!measureContext\)\{measureCanvas=document\.createElement\('canvas'\);measureCanvas\.width=1;measureCanvas\.height=1;/);

  // B2-P2: Helper to build minimal uncompressed baseline TIFF buffers
  const makeTiff = ({width = 2, height = 1, photometric = 2, bits = [8, 8, 8], spp = 3, predictor = 1, colorMap = null, pixelBytes}) => {
    const entries = [
      [256, 4, 1, width],
      [257, 4, 1, height],
      [258, 3, bits.length, bits],
      [259, 3, 1, 1],
      [262, 3, 1, photometric],
      [273, 4, 1, 0], // StripOffsets patched below
      [277, 3, 1, spp],
      [278, 4, 1, height],
      [279, 4, 1, pixelBytes.length],
      [317, 3, 1, predictor],
    ];
    if (colorMap) entries.push([320, 3, colorMap.length, colorMap]);
    entries.sort((a, b) => a[0] - b[0]);
    const ifdOffset = 8;
    const ifdSize = 2 + entries.length * 12 + 4;
    let extraOffset = ifdOffset + ifdSize;
    const extraParts = [];
    const encodedEntries = [];
    let stripOffsetPos = -1;
    for (const [tag, type, count, val] of entries) {
      const unitSize = type === 3 ? 2 : 4;
      const total = count * unitSize;
      if (tag === 273) {
        stripOffsetPos = encodedEntries.length;
        encodedEntries.push({tag, type, count, inline: 0});
      } else if (Array.isArray(val)) {
        if (total <= 4) {
          let packed = 0;
          for (let i = 0; i < val.length; i++) packed |= (val[i] & 0xffff) << (i * 16);
          encodedEntries.push({tag, type, count, inline: packed});
        } else {
          const buf = new Uint8Array(total);
          const dv = new DataView(buf.buffer);
          for (let i = 0; i < val.length; i++) dv.setUint16(i * 2, val[i], true);
          encodedEntries.push({tag, type, count, inline: extraOffset});
          extraParts.push(buf);
          extraOffset += total;
        }
      } else {
        encodedEntries.push({tag, type, count, inline: val});
      }
    }
    const stripOffset = extraOffset;
    encodedEntries[stripOffsetPos].inline = stripOffset;
    const totalBytes = stripOffset + pixelBytes.length;
    const out = new Uint8Array(totalBytes);
    const dv = new DataView(out.buffer);
    out[0] = 0x49; out[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifdOffset, true);
    dv.setUint16(ifdOffset, encodedEntries.length, true);
    let pos = ifdOffset + 2;
    for (const e of encodedEntries) {
      dv.setUint16(pos, e.tag, true);
      dv.setUint16(pos + 2, e.type, true);
      dv.setUint32(pos + 4, e.count, true);
      dv.setUint32(pos + 8, e.inline, true);
      pos += 12;
    }
    dv.setUint32(pos, 0, true);
    let cur = ifdOffset + ifdSize;
    for (const part of extraParts) { out.set(part, cur); cur += part.length; }
    out.set(pixelBytes, stripOffset);
    return out;
  };

  assert.throws(() => decodeBaselineTiffToRGBA(makeTiff({bits: [0, 0, 0], pixelBytes: new Uint8Array(6)})), /Unsupported TIFF bit depth/i);
  assert.throws(() => decodeBaselineTiffToRGBA(makeTiff({bits: [8, 16, 8], pixelBytes: new Uint8Array(8)})), /Unsupported TIFF bit depth/i);
  assert.throws(() => decodeBaselineTiffToRGBA(makeTiff({photometric: 2, spp: 2, bits: [8, 8], pixelBytes: new Uint8Array(4)})), /Unsupported TIFF channel count/i);
  assert.throws(() => decodeBaselineTiffToRGBA(makeTiff({photometric: 5, spp: 3, bits: [8, 8, 8], pixelBytes: new Uint8Array(6)})), /Unsupported TIFF channel count/i);
  assert.throws(() => decodeBaselineTiffToRGBA(makeTiff({predictor: 3, pixelBytes: new Uint8Array(6)})), /Unsupported TIFF predictor/i);
  assert.throws(() => decodeBaselineTiffToRGBA(makeTiff({photometric: 1, spp: 1, bits: [4], predictor: 2, pixelBytes: new Uint8Array(2)})), /Unsupported TIFF predictor/i);

  // 16-bit palette TIFF reads full 16-bit index (index 300, NOT 300 >> 8 === 1!)
  const mapSize = 65536;
  const colorMap = new Uint16Array(mapSize * 3);
  colorMap[300] = 0xab00;
  colorMap[300 + mapSize] = 0xcd00;
  colorMap[300 + mapSize * 2] = 0xef00;
  const pix16 = new Uint8Array([300 & 0xff, (300 >> 8) & 0xff]);
  const decodedPal = decodeBaselineTiffToRGBA(makeTiff({width: 1, height: 1, photometric: 3, spp: 1, bits: [16], colorMap: Array.from(colorMap), pixelBytes: pix16}));
  assert.deepEqual([...decodedPal.rgba], [0xab, 0xcd, 0xef, 255], '16-bit palette TIFF uses full 16-bit index without >> 8 truncation');

  // closeImage zeroes canvas backing store and clears IMG src cleanly even on minimal mock DOM
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const viewer = createLocalImageViewer({root});
    const rgbTiff = makeTiff({width: 2, height: 2, photometric: 2, spp: 3, bits: [8, 8, 8], pixelBytes: new Uint8Array(12).fill(128)});
    const ok = await viewer.open({name: 'sample.tiff', bytes: rgbTiff});
    assert.equal(ok, true);
    const canvas = root.querySelector('canvas');
    assert.equal(canvas.width, 2);
    viewer.destroy();
    assert.equal(canvas.width, 0, 'closeImage zeroes canvas width on destroy');
    assert.equal(canvas.height, 0, 'closeImage zeroes canvas height on destroy');
  });
});

// ============================================================================
// 94.7 (B2-P3..P6): PDF margin quads & inverted CropBox, overlapping highlights,
//      portable backup security/orphan pins, and JPEG 0xFF/RST orientation
// ============================================================================
test('94.7 (B2-P3..P6): overhanging margin PDF quads, inverted CropBox, com0/lpt0, overlapping highlights, backup graphPins & JPEG fill bytes', async () => {
  // B2-P3: Zero top-level await & zero new static imports in pdf-annotation-export.mjs
  const exportSrc = readRoot('app', 'src', 'main', 'assets', 'pdf-annotation-export.mjs');
  const staticImports = [...exportSrc.matchAll(/^\s*import\s+[^;]+from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.deepEqual(staticImports, ['./document-limits.mjs', './pdf-annotations.mjs'], 'worker closure static import set unchanged');

  // B2-P3: Overhanging margin quad within MediaBox/24pt envelope passes, inverted CropBox works, disjoint out-of-page STILL rejected, com0/lpt0 rejected
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([600, 800]);
  // Set inverted CropBox [550, 750, 50, 50] (PDF 1.7 §7.9.5)
  page.node.set(PDFName.of('CropBox'), pdf.context.obj([550, 750, 50, 50]));
  page.drawText('Margin text overhang', {x: 480, y: 400, size: 14, font});
  const origBytes = await pdf.save();
  const origSha = await pdfBytesSHA256(origBytes);
  const makeDoc = quads => ({
    id: 'doc-margin',
    title: 'Margin.pdf',
    kind: 'pdf',
    source: '',
    pdfDocument: {
      version: 1,
      fileName: 'Margin.pdf',
      sha256: origSha,
      pageCount: 1,
      annotations: [{id: 'a1', color: '#ffe66d', quote: 'Margin text', highlight: true, segments: [{page: 1, quads}]}],
    },
  });
  // Overhangs CropBox right edge (550) to x=568 (inside MediaBox 600 and CropBox+24=574) with interior overlap [480..550]
  const overhangResult = await exportAnnotatedPDF({originalBytes: origBytes, document: makeDoc([[480, 415, 568, 415, 480, 398, 568, 398]]), notes: []});
  assert.ok(overhangResult.bytes.length > 0, 'overhanging margin quad with interior overlap exports cleanly on inverted CropBox');
  // Disjoint out-of-page quad STILL rejects with /outside.*page/i
  await assert.rejects(() => exportAnnotatedPDF({originalBytes: origBytes, document: makeDoc([[555, 760, 620, 760, 555, 740, 620, 740]]), notes: []}), /outside.*page/i);
  // com0.sty / lpt0.sty rejected
  await assert.rejects(() => exportAnnotatedPDF({
    originalBytes: origBytes,
    document: makeDoc([[100, 415, 200, 415, 100, 398, 200, 398]]),
    notes: [],
    resources: {projectFiles: [{name: 'com0.sty', source: '%'}]},
  }), /unsafe/i);

  // B2-P3 capture-side clamping in local-pdf-selection.mjs
  const idx = localPDFTextIndex({
    number: 1,
    page: {view: [0, 0, 500, 500], rotate: 0},
    content: {items: [{str: 'EdgeWord', transform: [12, 0, 0, 12, 460, 400], width: 52, height: 12, fontName: 'f1'}], styles: {f1: {ascent: 0.8, descent: -0.2}}},
  });
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const textLayer = dom.makeEl('div');
    const div = dom.makeEl('span');
    div.textContent = 'EdgeWord';
    textLayer.append(div);
    dom.doc.body.append(textLayer);
    const fakeRange = {
      collapsed: false,
      startContainer: div,
      startOffset: 0,
      endContainer: div,
      endOffset: 1,
      intersectsNode: node => node === textLayer || node === div,
    };
    dom.doc.createRange = () => ({selectNodeContents() {}, setEnd(_, off) { this._o = off; }, toString() { return this._o ? 'EdgeWord' : ''; }});
    const captured = captureLocalPDFSelection([{number: 1, text: textLayer, textDivs: [div], index: idx}], fakeRange);
    assert.ok(captured && captured.segments[0].quads.length === 1);
    const q = captured.segments[0].quads[0];
    assert.ok(Math.max(q[0], q[2], q[4], q[6]) <= 500, `captured overhang clamped to page.view max x=500 (got ${q.join(',')})`);
  });

  // B2-P4: pdf-highlights overlapping occurrences detect ambiguity and refuse false unique sourceAnchor
  const overlapText = 'aaa';
  const overlapIdx = {text: overlapText, hash: highlightTextHash(overlapText)};
  const recOverlap = createHighlightRecord(overlapIdx, 0, 2, '#ffe66d', 'aaa');
  assert.equal(recOverlap.sourceAnchor, undefined, 'overlapping "aa" in "aaa" (2 matches) must not create false unique sourceAnchor');
  const repeatedText = 'a'.repeat(200);
  const repeatedIdx = {text: repeatedText, hash: highlightTextHash(repeatedText)};
  const recAmb = createHighlightRecord(repeatedIdx, 100, 103);
  assert.equal(recAmb.ambiguous, true, 'overlapping repeated "aaa" detected as ambiguous');

  // B2-P5: vault-backup-v26 prototype-key guard, duplicate PDF id rejection, O(1) restore, orphan pin pruning + missing:* preservation/remap
  assert.throws(() => validatePortableBackup({notes: [], settings: {graphPins: JSON.parse('{"__proto__":{"x":1,"y":2}}')}}), /unsafe graph pin/i);
  const dupId = '11111111-1111-4111-8111-111111111111';
  const dupMeta = {version: 1, fileName: 'a.pdf', sha256: 'a'.repeat(64), pageCount: 1, annotations: []};
  assert.throws(() => validatePortableBackup({
    notes: [{id: dupId, kind: 'pdf', pdfDocument: dupMeta}, {id: dupId, kind: 'pdf', pdfDocument: dupMeta}],
  }), /duplicate PDF/i);
  const manyHist = {
    notes: [],
    noteHistory: {schemaVersion: 1, notes: Array.from({length: 500}, (_, i) => ({noteId: `h-${i}`, versions: []})), snapshots: {}},
  };
  let seq = 0;
  const planned = planPortableRestore(manyHist, {noteIdMap: new Map(), notes: [], id: () => `u-${++seq}`});
  assert.equal(Object.keys(planned.noteIdMap).length, 500);
  const mergedPins = mergeBackupGraphPins(
    {kept: {x: 1, y: 2}},
    {restored: {x: 10, y: 20}, orphanDeleted: {x: 30, y: 40}, 'missing:Old Link': {x: 50, y: 60}},
    new Map([['restored', 'restored-new']]),
    {renames: new Map([['Old Link', 'Renamed Link']])},
  );
  assert.deepEqual(mergedPins, {
    kept: {x: 1, y: 2},
    'restored-new': {x: 10, y: 20},
    'missing:Renamed Link': {x: 50, y: 60},
  }, 'orphan note pin dropped while missing:* placeholder pin preserved and remapped');

  // B2-P6: image-workflow.mjs JPEG 0xFF fill/RST skip + finally canvas release
  const imgWfSrc = readRoot('app', 'src', 'main', 'assets', 'image-workflow.mjs');
  assert.match(imgWfSrc, /while \(offset < b\.length && b\[offset\] === 255\) offset\+\+;/);
  assert.match(imgWfSrc, /finally \{ canvas\.width = canvas\.height = 1; bitmap\.close\(\); \}/);
});

// ============================================================================
// 94.8 (B2-B1..B2-B5): Packaging, Tooling & v59 manifest verification
// ============================================================================
test('94.8 (B2-B1..B2-B5): verify-windows-package signed PE/NSIS/APPX/parity helpers, asar-integrity, Python tools & v59 live-set checks', () => {
  const {
    inspectPE,
    verifyNsisUninstallerOverlay,
    verifyExtractedPayloadParity,
    verifyAppxManifestXml,
    parseCliArgs,
  } = require(path.join(ROOT, 'tools', 'verify-windows-package.cjs'));

  // B2-B1: asar-integrity applies {ignoreCert: true} strictly on verifyAsarIntegrity, NEVER on refreshRecoveredAsarIntegrity
  const asarIntSrc = readRoot('tools', 'asar-integrity.cjs');
  const refreshBody = asarIntSrc.slice(asarIntSrc.indexOf('function refreshRecoveredAsarIntegrity'), asarIntSrc.indexOf('function verifyAsarIntegrity'));
  const verifyBody = asarIntSrc.slice(asarIntSrc.indexOf('function verifyAsarIntegrity'));
  assert.doesNotMatch(refreshBody, /ignoreCert/, 'write path refreshRecoveredAsarIntegrity must NOT pass ignoreCert');
  assert.match(verifyBody, /NtExecutable\.from\([\s\S]*?,\s*\{ignoreCert:\s*true\}\)/, 'read-only verifyAsarIntegrity passes ignoreCert: true');

  // B2-B1: Synthetic PE + NSIS overlay helper (unsigned valid, unsigned trailing junk, signed with 0..7 0x00 pad, signed bad pad, signed bad cert EOF)
  const makeSyntheticNsisPe = ({nsisPayloadLen = 64, trailingJunk = 0, certSize = 0, padBytes = []}) => {
    const peOffset = 0x80;
    const optHeaderSize = 0xe0; // PE32
    const sectionTable = peOffset + 24 + optHeaderSize;
    const overlay = 0x200; // 512 bytes
    const nsisEnd = overlay + nsisPayloadLen;
    const certOffset = certSize > 0 ? nsisEnd + padBytes.length : 0;
    const totalLen = certSize > 0 ? certOffset + certSize : nsisEnd + trailingJunk;
    const buf = Buffer.alloc(totalLen, 0);
    buf.writeUInt16LE(0x5a4d, 0); // MZ
    buf.writeUInt32LE(peOffset, 0x3c);
    buf.writeUInt32LE(0x4550, peOffset); // PE\0\0
    buf.writeUInt16LE(0x014c, peOffset + 4); // x86
    buf.writeUInt16LE(1, peOffset + 6); // 1 section
    buf.writeUInt16LE(optHeaderSize, peOffset + 20);
    const opt = peOffset + 24;
    buf.writeUInt16LE(0x10b, opt); // PE32
    buf.writeUInt16LE(2, opt + 68); // GUI subsystem
    buf.writeUInt32LE(16, opt + 92); // NumberOfRvaAndSizes
    if (certSize > 0) {
      buf.writeUInt32LE(certOffset, opt + 96 + 32);
      buf.writeUInt32LE(certSize, opt + 96 + 36);
    }
    // Single section occupying up to overlay
    buf.writeUInt32LE(overlay - sectionTable - 40, sectionTable + 16); // SizeOfRawData
    buf.writeUInt32LE(sectionTable + 40, sectionTable + 20); // PointerToRawData
    // NSIS header at overlay
    buf.writeUInt32LE(0xdeadbeef, overlay + 4);
    buf.write('NullsoftInst', overlay + 8, 'ascii');
    buf.writeUInt32LE(nsisPayloadLen, overlay + 24);
    for (let i = 0; i < padBytes.length; i++) buf[nsisEnd + i] = padBytes[i];
    return buf;
  };

  const unsignedOk = verifyNsisUninstallerOverlay(makeSyntheticNsisPe({nsisPayloadLen: 64}));
  assert.equal(unsignedOk.signed, false);
  assert.equal(unsignedOk.nsisPayloadBytes, 64);
  assert.throws(() => verifyNsisUninstallerOverlay(makeSyntheticNsisPe({nsisPayloadLen: 64, trailingJunk: 4})), /NSIS payload mismatch/);

  const signedOk = verifyNsisUninstallerOverlay(makeSyntheticNsisPe({nsisPayloadLen: 61, padBytes: [0, 0, 0], certSize: 128}));
  assert.equal(signedOk.signed, true);
  assert.equal(signedOk.nsisPayloadBytes, 61);
  assert.equal(signedOk.paddingBytes, 3);
  assert.equal(inspectPE(makeSyntheticNsisPe({nsisPayloadLen: 61, padBytes: [0, 0, 0], certSize: 128})).certificateTableBytes, 128);

  assert.throws(() => verifyNsisUninstallerOverlay(makeSyntheticNsisPe({nsisPayloadLen: 61, padBytes: [0, 1, 0], certSize: 128})), /non-zero bytes/);
  assert.throws(() => verifyNsisUninstallerOverlay(makeSyntheticNsisPe({nsisPayloadLen: 61, padBytes: [0, 0, 0, 0, 0, 0, 0, 0], certSize: 128})), /signature bounds mismatch/);

  // B2-B1: verifyExtractedPayloadParity detects extra files, missing files, and hash mismatches
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v94-parity-'));
  try {
    const dirA = path.join(tmpDir, 'unpacked'), dirB = path.join(tmpDir, 'extracted');
    fs.mkdirSync(path.join(dirA, 'resources'), {recursive: true});
    fs.mkdirSync(path.join(dirB, 'resources'), {recursive: true});
    fs.writeFileSync(path.join(dirA, 'resources', 'app.asar'), 'same');
    fs.writeFileSync(path.join(dirB, 'resources', 'app.asar'), 'same');
    const matched = verifyExtractedPayloadParity(dirA, dirB);
    assert.equal(matched.length, 1);
    fs.writeFileSync(path.join(dirB, 'resources', 'elevate.exe'), 'rogue');
    assert.throws(() => verifyExtractedPayloadParity(dirA, dirB), /extra=\[resources\/elevate\.exe\]/);
    fs.unlinkSync(path.join(dirB, 'resources', 'elevate.exe'));
    fs.writeFileSync(path.join(dirB, 'resources', 'app.asar'), 'tampered');
    assert.throws(() => verifyExtractedPayloadParity(dirA, dirB), /Installer payload mismatch/);
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }

  // B2-B1: verifyAppxManifestXml supports both double-quoted and single-quoted Publisher (real electron-builder output!)
  const validXml = `<?xml version="1.0" encoding="utf-8"?>
<Package>
  <Identity Name="SertackerTex.AxiomaTeX"
    ProcessorArchitecture="x64"
    Publisher='CN=BDBBBD65-3662-4546-80F4-EADFE878B50B'
    Version="1.22.1.0" />
  <Properties><DisplayName>AxiomaTeX</DisplayName><PublisherDisplayName>SertackerTex</PublisherDisplayName></Properties>
  <Applications><Application Id="AxiomaTeX" Executable="app\\AxiomaTeX.exe"><uap:VisualElements BackgroundColor="#f3f1f3" /></Application></Applications>
  <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>`;
  const parsedManifest = verifyAppxManifestXml(validXml, {expectedVersion: '1.22.1'});
  assert.equal(parsedManifest.version, '1.22.1.0');
  assert.deepEqual(parsedManifest.capabilities, ['rescap:runFullTrust']);
  assert.throws(() => verifyAppxManifestXml(validXml.replace('1.22.1.0', '1.22.1.1')), /4th MSIX digit/);
  assert.throws(() => verifyAppxManifestXml(validXml.replace('</Capabilities>', '<Capability Name="internetClient"/></Capabilities>')), /strictly one capability/);
  assert.throws(() => verifyAppxManifestXml(validXml.replace('x64', 'arm64')), /ProcessorArchitecture/);
  assert.deepEqual(parseCliArgs(['--target=appx', '--expect-asar-sha256=abc']), {
    target: 'appx', appxPath: null, unpackedAppxDir: null, expectAsarSha256: 'abc', reportPath: null, extractedDir: null, uninstallerDir: null,
  });
  assert.deepEqual(parseCliArgs(['extDir', 'uninstDir']), {
    target: 'nsis', appxPath: null, unpackedAppxDir: null, expectAsarSha256: null, reportPath: null, extractedDir: 'extDir', uninstallerDir: 'uninstDir',
  });
  assert.throws(() => parseCliArgs(['--bogus']), /Unknown verify-windows-package flag/);

  // B2-B2: tools/tex-bundle.py UTF-8, zero assert, ".tex" preserved, atomic writes & symlink guard
  const texBundlePy = readRoot('tools', 'tex-bundle.py');
  assert.doesNotMatch(texBundlePy, /^\s*assert\b/m, 'tex-bundle.py must not use assert (stripped under python -O)');
  assert.match(texBundlePy, /encoding='utf-8'/);
  assert.match(texBundlePy, /newline='\\n'/);
  assert.match(texBundlePy, /not x\.is_symlink\(\)/);
  assert.match(texBundlePy, /seen != set\(index\.keys\(\)\)/);
  assert.match(texBundlePy, /os\.replace/);
  // Verify ".tex" still passes the exact Python validate_entry_name rules
  const jsMirrorValidateName = name => {
    if (typeof name !== 'string' || !name || name === '.' || name === '..') return false;
    if (['/', '\\', ':', '\x00'].some(ch => name.includes(ch))) return false;
    return path.posix.basename(name) === name;
  };
  assert.equal(jsMirrorValidateName('.tex'), true, '".tex" entry 0 of tex-index.json stays valid');
  for (const bad of ['', '.', '..', '../evil', 'a\\b', 'C:a', 'a:b', 'a\x00b']) {
    assert.equal(jsMirrorValidateName(bad), false, `unsafe archive entry ${JSON.stringify(bad)} rejected`);
  }

  // B2-B3: tools/build-windows-isolated.py cross-platform symlinks & 7-Zip resolver
  const isoPy = readRoot('tools', 'build-windows-isolated.py');
  assert.match(isoPy, /symlinks=\(os\.name != 'nt'\)/);
  assert.match(isoPy, /def resolve_seven_zip\(/);
  assert.match(isoPy, /7za\.exe/);

  // B2-B4: tools/verify-source-module-closure.py os.walk prunes dist & node_modules
  const closurePy = readRoot('tools', 'verify-source-module-closure.py');
  assert.match(closurePy, /os\.walk\(source\)/);
  assert.match(closurePy, /EXCLUDED_SOURCE_DIRS/);
  assert.ok(closurePy.includes("'dist'") && closurePy.includes("'node_modules'") && closurePy.includes("'signing'"));
  assert.equal((closurePy.match(/encoding='utf-8'/g) || []).length >= 3, true);

  // B2-B5: v59 Group 6F derives live sets instead of hardcoded 1342/49/1341
  const v59Src = readRoot('tests', 'section-6-compliance-store-packaging-v59.test.mjs');
  const group6F = v59Src.slice(v59Src.indexOf("test('6F:"));
  assert.doesNotMatch(group6F, /\b1342\b|\b1341\b/, 'v59 Group 6F has no hardcoded 1342/1341 counts');
  assert.match(group6F, /BUILD_TOOL_INPUTS/);
  assert.match(group6F, /assert\.deepEqual\(prodKeys,\s*expectedProdKeys/);
  assert.match(group6F, /assert\.deepEqual\(inputKeys,\s*expectedInputKeys/);
});
