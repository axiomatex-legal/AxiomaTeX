import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  normalizeDrawingProject,
  shapeGeometry,
  drawingBounds,
  mergeDrawingBackups,
  embedPngDrawingProject,
  readPngDrawingProject,
} from '../app/src/main/assets/drawing-model.mjs';
import {DRAWING_TEMPLATES} from '../app/src/main/assets/drawing-physics-shapes.mjs';
import {createDrawingPanel} from '../app/src/main/assets/drawing-panel.mjs';
import {mathLabelToken} from '../app/src/main/assets/drawing-math-model.mjs';
import {exportDrawingTikZ} from '../app/src/main/assets/drawing-tikz-export.mjs';
import {createPagedPDFPreview} from '../app/src/main/assets/paged-pdf-preview.mjs';
import {
  detectLocalImageFormat,
  validLocalImageBytes,
  decodeTgaToRGBA,
  createLocalImageViewer,
} from '../app/src/main/assets/local-image-viewer.mjs';

// ============================================================================
// Shared Test Helpers
// ============================================================================

function makeRecordingCanvasCtx(canvasEl) {
  const ops = [];
  const ctx = {
    canvas: canvasEl,
    ops,
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save() { ops.push({op: 'save'}); },
    restore() { ops.push({op: 'restore'}); },
    clearRect(x, y, w, h) { ops.push({op: 'clearRect', x, y, w, h}); },
    fillRect(x, y, w, h) { ops.push({op: 'fillRect', fillStyle: ctx.fillStyle, x, y, w, h}); },
    strokeRect(x, y, w, h) { ops.push({op: 'strokeRect', strokeStyle: ctx.strokeStyle, x, y, w, h}); },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    clip() {},
    stroke() { ops.push({op: 'stroke', strokeStyle: ctx.strokeStyle}); },
    fill() { ops.push({op: 'fill', fillStyle: ctx.fillStyle}); },
    setLineDash() {},
    translate() {},
    rotate() {},
    scale() {},
    setTransform() {},
    drawImage() { ops.push({op: 'drawImage'}); },
    fillText(t) { ops.push({op: 'fillText', text: t}); },
    strokeText() {},
    measureText: s => ({width: String(s || '').length * 8}),
    getImageData: () => ({data: new Uint8ClampedArray(4)}),
    putImageData() {},
  };
  return ctx;
}

function makeFigureDom({manualRaf = false} = {}) {
  const winListeners = new Map();
  const docListeners = new Map();
  let rafSeq = 0;
  const rafQueue = new Map();
  const cancelledRafIds = [];

  function makeEl(tag, doc) {
    let cachedCtx = null;
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      ownerDocument: doc,
      parentNode: null,
      children: [],
      attributes: new Map(),
      dataset: {},
      style: {
        setProperty(k, v) { this[k] = v; },
        getPropertyValue(k) { return this[k] || ''; },
        removeProperty(k) { delete this[k]; },
      },
      _classes: new Set(),
      _listeners: new Map(),
      _text: '',
      _html: '',
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      open: false,
      width: 960,
      height: 640,
      scrollLeft: 0,
      scrollTop: 0,
      clientWidth: 960,
      clientHeight: 640,
      classList: {
        add: (...n) => n.forEach(c => c && el._classes.add(c)),
        remove: (...n) => n.forEach(c => el._classes.delete(c)),
        contains: c => el._classes.has(c),
        toggle: (c, f) => { const on = f === undefined ? !el._classes.has(c) : !!f; if (on) el._classes.add(c); else el._classes.delete(c); return on; },
      },
      get className() { return [...el._classes].join(' '); },
      set className(v) { el._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); },
      get textContent() { return el._text || el.children.map(c => c.textContent).join(''); },
      set textContent(v) { el._text = String(v ?? ''); el.children = []; },
      get innerHTML() { return el._html; },
      set innerHTML(v) {
        el._html = String(v || '');
        el._text = '';
        el.children = [];
        const stack = [el];
        const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'path', 'circle', 'rect', 'line', 'polygon', 'polyline', 'ellipse']);
        const re = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
        let m;
        while ((m = re.exec(el._html))) {
          if (m[4]) {
            const txt = m[4].trim();
            if (txt && stack.length > 1) stack[stack.length - 1]._text += txt;
            continue;
          }
          const [, closing, t, attrStr] = m;
          if (closing) { if (stack.length > 1) stack.pop(); continue; }
          const child = makeEl(t, doc);
          const attrRe = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
          let am;
          while ((am = attrRe.exec(attrStr))) {
            const [, k, val = ''] = am;
            if (k === 'class') child.className = val;
            else if (k === 'value') child.value = val;
            else if (k === 'checked') child.checked = true;
            else if (k === 'hidden') child.hidden = true;
            else if (k === 'disabled') child.disabled = true;
            else if (k === 'open') child.open = true;
            else if (k.startsWith('data-')) {
              const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
              child.dataset[camel] = val;
              child.attributes.set(k, val);
            } else {
              child.attributes.set(k, val);
            }
          }
          stack[stack.length - 1].append(child);
          if (!voidTags.has(t.toLowerCase()) && !attrStr.trim().endsWith('/')) stack.push(child);
        }
      },
      get options() { return el.children.filter(c => c.tagName === 'OPTION'); },
      setAttribute(k, v) {
        el.attributes.set(k, String(v));
        if (k === 'class') el.className = v;
        if (k.startsWith('data-')) el.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
      },
      getAttribute(k) { return el.attributes.has(k) ? el.attributes.get(k) : null; },
      removeAttribute(k) { el.attributes.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (!n || typeof n === 'string') continue;
          if (n.nodeType === 11) { el.append(...n.children); n.children = []; continue; }
          if (n.parentNode) {
            const i = n.parentNode.children.indexOf(n);
            if (i >= 0) n.parentNode.children.splice(i, 1);
          }
          n.parentNode = el;
          el.children.push(n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of el.children) c.parentNode = null;
        el.children = [];
        el._text = '';
        el.append(...nodes);
      },
      remove() {
        if (!el.parentNode) return;
        const i = el.parentNode.children.indexOf(el);
        if (i >= 0) el.parentNode.children.splice(i, 1);
        el.parentNode = null;
      },
      contains(other) { let c = other; while (c) { if (c === el) return true; c = c.parentNode; } return false; },
      focus() { doc.activeElement = el; },
      blur() {},
      select() {},
      setSelectionRange() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      showModal() { el.open = true; },
      close() { el.open = false; },
      scrollIntoView() {},
      getBoundingClientRect() { return {left: 0, top: 0, right: el.width || 960, bottom: el.height || 640, width: el.width || 960, height: el.height || 640}; },
      getContext() {
        if (!cachedCtx) cachedCtx = makeRecordingCanvasCtx(el);
        return cachedCtx;
      },
      addEventListener(type, fn, opts) {
        const list = el._listeners.get(type) || [];
        list.push(fn);
        el._listeners.set(type, list);
        if (opts?.signal) opts.signal.addEventListener('abort', () => el.removeEventListener(type, fn));
      },
      removeEventListener(type, fn) {
        const list = el._listeners.get(type);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      dispatchEvent(ev) {
        const event = {
          defaultPrevented: false,
          _stopped: false,
          bubbles: true,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this._stopped = true; },
          stopImmediatePropagation() { this._stopped = true; },
          ...ev,
        };
        event.target = event.target || el;
        let cur = el;
        while (cur) {
          event.currentTarget = cur;
          for (const fn of [...(cur._listeners?.get(event.type) || [])]) fn(event);
          if (event._stopped || event.bubbles === false) break;
          cur = cur.parentNode;
        }
        return event;
      },
      click() { return el.dispatchEvent({type: 'click', target: el}); },
      matches(sel) {
        for (const part of sel.split(',').map(s => s.trim())) {
          if (!part) continue;
          const attrMatches = [...part.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)];
          if (attrMatches.length) {
            const prefix = part.slice(0, part.indexOf('['));
            if (prefix && prefix.startsWith('.') && !el._classes.has(prefix.slice(1))) continue;
            if (prefix && !prefix.startsWith('.') && el.tagName !== prefix.toUpperCase()) continue;
            const allMatch = attrMatches.every(([, k, v]) => {
              let actual = el.attributes.has(k) ? el.attributes.get(k) : undefined;
              if (actual === undefined && k.startsWith('data-')) {
                const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                if (Object.hasOwn(el.dataset, camel)) actual = String(el.dataset[camel]);
              }
              return v !== undefined ? actual === v : actual !== undefined;
            });
            if (allMatch) return true;
            continue;
          }
          if (part.startsWith('.')) { if (el._classes.has(part.slice(1))) return true; continue; }
          if (el.tagName === part.toUpperCase()) return true;
        }
        return false;
      },
      closest(sel) { let c = el; while (c && c.nodeType === 1) { if (c.matches(sel)) return c; c = c.parentNode; } return null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const c of node.children || []) {
            if (c.matches?.(sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    };
    return el;
  }

  const doc = {
    nodeType: 9,
    hidden: false,
    activeElement: null,
    head: null,
    body: null,
    fonts: {status: 'loaded', ready: Promise.resolve()},
    createElement(t) { return makeEl(t, doc); },
    createDocumentFragment() {
      const frag = {nodeType: 11, children: [], append(...nodes) { for (const n of nodes) if (n) frag.children.push(n); }};
      return frag;
    },
    getSelection() { return {rangeCount: 0, isCollapsed: true}; },
    addEventListener(type, fn, opts) {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
      if (opts?.signal) opts.signal.addEventListener('abort', () => doc.removeEventListener(type, fn));
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
  const win = {
    devicePixelRatio: 1,
    innerWidth: 1200,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(fn) {
      const id = ++rafSeq;
      if (manualRaf) {
        rafQueue.set(id, fn);
      } else {
        fn();
      }
      return id;
    },
    cancelAnimationFrame(id) {
      if (rafQueue.has(id)) {
        rafQueue.delete(id);
        cancelledRafIds.push(id);
      }
    },
    addEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
  doc.defaultView = win;
  doc.head = makeEl('head', doc);
  doc.body = makeEl('body', doc);

  return {
    doc,
    win,
    rafQueue,
    cancelledRafIds,
    flushRaf() {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, fn] of pending) fn();
      return pending.length;
    },
  };
}

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function makePngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([len, typeBytes, data, crc]);
}

function makePngWithTextChunk(keyword, textValue) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(Buffer.alloc(1 + 2 * 4));
  const textPayload = Buffer.concat([Buffer.from(keyword, 'ascii'), Buffer.from([0]), Buffer.from(textValue, 'ascii')]);
  return new Uint8Array(Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('tEXt', textPayload),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]));
}

function makeMinimalPngBytes(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

// ============================================================================
// 89.1 (L-21) — drawing-panel move-layer disabled state, busy guard & no-op skip
// ============================================================================

test('89.1 (L-21): move-layer select disables on empty selection/busy, skips no-op moves, resets value, and moves grouped selection cleanly', () => {
  const dom = makeFigureDom();
  const root = dom.doc.createElement('div');
  dom.doc.body.append(root);

  const initial = normalizeDrawingProject({
    width: 600,
    height: 400,
    activeLayerId: 'layer-1',
    layers: [
      {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
      {id: 'layer-2', name: 'Layer 2', visible: true, locked: false},
    ],
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'layer-1', groupId: 'g1', color: '#2563eb', thickness: 2, x1: 60, y1: 60, x2: 140, y2: 120},
      {id: 'r2', type: 'rectangle', layerId: 'layer-1', groupId: 'g1', color: '#dc2626', thickness: 2, x1: 180, y1: 60, x2: 260, y2: 120},
    ],
  });

  let changes = 0;
  const panel = createDrawingPanel({root, project: initial, onChange: () => { changes++; }});
  try {
    const moveSel = root.querySelector('[data-dp="move-layer"]');
    const undoBtn = root.querySelector('[data-dp="undo"]');
    const overlay = root.querySelector('[data-dp="overlay"]');

    // 1. Empty selection -> disabled, and programmatic change does NOT commit or push undo
    assert.equal(moveSel.disabled, true, 'move-layer must be disabled when selection is empty');
    assert.equal(moveSel.value, '');
    moveSel.value = 'layer-2';
    moveSel.dispatchEvent({type: 'change', target: moveSel});
    assert.equal(changes, 0, 'empty-selection change must not commit a no-op edit');
    assert.equal(undoBtn.disabled, true, 'empty-selection change must not create an undo entry');
    assert.equal(moveSel.value, '', 'move-layer resets back to placeholder value');

    // 2. Select r1 (which expands to group g1 = {r1, r2}) -> move-layer enabled
    root.querySelector('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 90});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 90});
    assert.equal(moveSel.disabled, false, 'move-layer enables when selection is non-empty');

    // 3. Choosing the exact same active layer the selection is already on -> no-op, zero undo entry
    moveSel.value = 'layer-1';
    moveSel.dispatchEvent({type: 'change', target: moveSel});
    assert.equal(changes, 0, 'moving selection to its own active layer must not commit spurious undo entry');
    assert.equal(undoBtn.disabled, true);
    assert.equal(moveSel.value, '');

    // 4. Choosing layer-2 moves the entire group cleanly and resets move-layer value
    moveSel.value = 'layer-2';
    moveSel.dispatchEvent({type: 'change', target: moveSel});
    assert.equal(changes, 1);
    assert.equal(undoBtn.disabled, false);
    assert.equal(moveSel.value, '');
    const moved = panel.getProject();
    assert.equal(moved.activeLayerId, 'layer-2');
    assert.deepEqual(moved.items.map(i => i.layerId), ['layer-2', 'layer-2']);
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 89.2 (L-22) — drawing-panel setVisible(false) preserves cancelled rAF paint
// ============================================================================

test('89.2 (L-22): setVisible(false) sets pendingPaint when cancelling a queued rAF paint so setVisible(true) repaints main canvas', () => {
  const dom = makeFigureDom({manualRaf: true});
  const root = dom.doc.createElement('div');
  dom.doc.body.append(root);

  const initial = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [{id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 20, y1: 20, x2: 120, y2: 90}],
  });

  const panel = createDrawingPanel({root, project: initial});
  try {
    const mainCanvas = root.querySelector('[data-dp="canvas"]');
    const mainCtx = mainCanvas.getContext('2d');
    dom.flushRaf();
    mainCtx.ops.length = 0;

    // Queue an rAF paint while visible (rAF has NOT run yet)
    panel.refreshMath();
    assert.equal(dom.rafQueue.size, 1, 'refreshMath queued an rAF paint');
    assert.equal(mainCtx.ops.length, 0, 'main canvas has not repainted yet');

    // Hide panel BEFORE rAF runs -> cancels queued frame and must record pendingPaint = true
    panel.setVisible(false);
    assert.equal(dom.rafQueue.size, 0, 'queued rAF was cancelled on hide');
    assert.equal(dom.cancelledRafIds.length, 1);

    // Restore panel visibility -> must automatically reschedule and repaint main canvas!
    panel.setVisible(true);
    assert.equal(dom.rafQueue.size, 1, 'setVisible(true) rescheduled the deferred paint');
    dom.flushRaf();
    assert.ok(mainCtx.ops.some(op => op.op === 'clearRect'), 'main canvas repainted cleanly after restore');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 89.3 (L-23) — drawing-panel clears snapGuides before drawSelection on text & math clicks
// ============================================================================

test('89.3 (L-23): placing text or math clears orange snap guides before painting the overlay canvas', () => {
  const dom = makeFigureDom();
  const root = dom.doc.createElement('div');
  dom.doc.body.append(root);

  const initial = normalizeDrawingProject({
    width: 600,
    height: 400,
    items: [{id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 100, y1: 100, x2: 200, y2: 180}],
  });

  const panel = createDrawingPanel({root, project: initial});
  try {
    const overlay = root.querySelector('[data-dp="overlay"]');
    const overlayCtx = overlay.getContext('2d');
    const textInput = root.querySelector('[data-dp="text"]');

    // Enable snap alignment
    const snapCheckbox = root.querySelector('[data-dp="snap"]');
    snapCheckbox.checked = true;
    snapCheckbox.dispatchEvent({type: 'change', target: snapCheckbox});

    // 1. Place text aligned to x=100 of r1 (triggers alignment snap guides)
    root.querySelector('[data-dp-slot="text"]').click();
    textInput.value = 'Label A';
    overlayCtx.ops.length = 0;
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 101, clientY: 240});
    const textOrangeStrokes = overlayCtx.ops.filter(o => o.op === 'stroke' && o.strokeStyle === '#d97706');
    assert.equal(textOrangeStrokes.length, 0, 'text placement must not leave orange snap guides on overlay');

    // 2. Empty text placement click also leaves zero orange snap guides
    root.querySelector('[data-dp-slot="text"]').click();
    textInput.value = '';
    overlayCtx.ops.length = 0;
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 2, clientX: 101, clientY: 260});
    const emptyTextOrangeStrokes = overlayCtx.ops.filter(o => o.op === 'stroke' && o.strokeStyle === '#d97706');
    assert.equal(emptyTextOrangeStrokes.length, 0, 'empty text click must clear snap guides on overlay');

    // 3. Math placement click aligned to x=100 of r1 leaves zero orange snap guides
    root.querySelector('[data-dp-slot="math"]').click();
    overlayCtx.ops.length = 0;
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 3, clientX: 101, clientY: 280});
    const mathOrangeStrokes = overlayCtx.ops.filter(o => o.op === 'stroke' && o.strokeStyle === '#d97706');
    assert.equal(mathOrangeStrokes.length, 0, 'math placement must not leave orange snap guides painted on overlay');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 89.4 (L-24) — unit-circle starter template right-angle mark geometry
// ============================================================================

test('89.4 (L-24): unit-circle starter template draws interior right-angle square touching both cos and sin legs', () => {
  const tpl = DRAWING_TEMPLATES.find(t => t.id === 'unit-circle');
  assert.ok(tpl, 'unit-circle template exists');
  let seq = 0;
  const cx = 480, cy = 320;
  const items = tpl.build({cx, cy, layerId: 'layer-1', idFactory: p => `${p}-${++seq}`, useMath: true});
  const norm = normalizeDrawingProject({width: 960, height: 640, items});

  // Strict backup round-trip preserves y1 > y2 verbatim
  const merged = mergeDrawingBackups([], [{id: 'uc-1', project: norm}]);
  assert.deepEqual(merged[0].project, norm);

  const cosLeg = norm.items.find(i => i.type === 'line' && i.color === '#2563eb');
  const sinLeg = norm.items.find(i => i.type === 'line' && i.color === '#dc2626');
  const rightAngle = norm.items.find(i => i.type === 'right-angle');
  assert.ok(cosLeg && sinLeg && rightAngle);

  const px = cosLeg.x2;
  const py = sinLeg.y2;
  assert.ok(px > cx && py < cy, 'first-quadrant triangle has px > cx and py < cy');

  const geom = shapeGeometry(rightAngle);
  assert.equal(geom.closed, false);
  assert.equal(geom.polyline.length, 3);
  const [v0, v1, v2] = geom.polyline;

  // v0 sits on horizontal cos leg (cx..px, cy)
  assert.ok(Math.abs(v0.x - (px - 14)) < 1e-6);
  assert.ok(Math.abs(v0.y - cy) < 1e-6);
  // v1 is the interior 90-degree square corner (px - 14, cy - 14)
  assert.ok(Math.abs(v1.x - (px - 14)) < 1e-6);
  assert.ok(Math.abs(v1.y - (cy - 14)) < 1e-6);
  // v2 sits on vertical sin leg (px, py..cy)
  assert.ok(Math.abs(v2.x - px) < 1e-6);
  assert.ok(Math.abs(v2.y - (cy - 14)) < 1e-6);

  const b = drawingBounds(rightAngle);
  assert.ok(Math.abs(b.width - 14) < 1e-6 && Math.abs(b.height - 14) < 1e-6);
});

// ============================================================================
// 89.5 (L-25) — readPngDrawingProject rejects malformed/empty AxiomaTeXDrawing JSON
// ============================================================================

test('89.5 (L-25): readPngDrawingProject returns null for malformed or empty AxiomaTeXDrawing tEXt JSON while preserving valid v1/v2 round-trips', () => {
  const malformedPayloads = [
    '{}',
    'null',
    '123',
    '"not-an-object"',
    '[]',
    '{"project":null}',
    '{"project":[]}',
    '{"project":"bad"}',
    '{"project":{}}',
    '{"v":2,"project":{"version":2,"width":640,"height":480,"items":[]}}', // v2 missing layers
    '{"v":99,"project":{"version":2,"width":640,"height":480,"layers":[{"id":"layer-1","name":"Layer 1","visible":true,"locked":false}],"activeLayerId":"layer-1","items":[]}}',
    '{"v":2,"project":{"version":2,"width":"640","height":480,"layers":[{"id":"layer-1","name":"Layer 1","visible":true,"locked":false}],"activeLayerId":"layer-1","items":[]}}',
    '{"v":2,"project":{"version":2,"width":640,"height":480,"layers":[{"id":"layer-1","name":"Layer 1","visible":true,"locked":false}],"activeLayerId":"layer-1","items":"nope"}}',
  ];
  for (const json of malformedPayloads) {
    const b64 = Buffer.from(json, 'utf8').toString('base64');
    const png = makePngWithTextChunk('AxiomaTeXDrawing', b64);
    assert.equal(readPngDrawingProject(png), null, `malformed chunk must return null: ${json}`);
  }

  // Valid v2 project (including an intentionally blank drawing with items: []) round-trips cleanly
  const minimalPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const validV2 = normalizeDrawingProject({width: 500, height: 320, items: []});
  const embedded = embedPngDrawingProject(minimalPng, validV2, {drawingId: 'empty-ok'});
  const restoredV2 = readPngDrawingProject(embedded);
  assert.ok(restoredV2);
  assert.equal(restoredV2.drawingId, 'empty-ok');
  assert.deepEqual(restoredV2.project, validV2);

  // Valid legacy v1 project still migrates cleanly
  const legacyPayload = JSON.stringify({
    v: 1,
    id: 'legacy-1',
    project: {version: 1, name: 'Legacy', width: 400, height: 300, background: 'transparent', items: []},
  });
  const legacyPng = makePngWithTextChunk('AxiomaTeXDrawing', Buffer.from(legacyPayload, 'utf8').toString('base64'));
  const restoredV1 = readPngDrawingProject(legacyPng);
  assert.ok(restoredV1);
  assert.equal(restoredV1.drawingId, 'legacy-1');
  assert.equal(restoredV1.project.width, 400);
  assert.equal(restoredV1.project.height, 300);
});

// ============================================================================
// 89.6 (L-26) — mathLabelToken comments, escaped delimiters & empty delimiter rejection
// ============================================================================

test('89.6 (L-26): mathLabelToken strips unescaped % comments, guards escaped closing delimiters without $$->$ fallthrough, rejects empty delimiters, and preserves item.latex', () => {
  const mk = latex => ({id: 'm1', type: 'math', latex, color: '#253c33'});

  // Canonical delimiter pairs unchanged & item.latex never mutated
  for (const [latex, expected] of [
    ['x^2', '\\(x^2\\)'],
    ['$x^2$', '\\(x^2\\)'],
    ['\\(x^2\\)', '\\(x^2\\)'],
    ['$$x^2$$', '\\(\\displaystyle x^2\\)'],
    ['\\[x^2\\]', '\\(\\displaystyle x^2\\)'],
  ]) {
    const item = mk(latex);
    assert.equal(mathLabelToken(item).source, expected);
    assert.equal(item.latex, latex);
  }

  // Trailing and multi-line unescaped % comments stripped; escaped \% preserved
  assert.equal(mathLabelToken(mk('x^2 % trailing comment')).source, '\\(x^2\\)');
  assert.equal(mathLabelToken(mk('50\\% + x % comment')).source, '\\(50\\% + x\\)');
  assert.equal(mathLabelToken(mk('$$x^2 % note\n$$')).source, '\\(\\displaystyle x^2\\)');
  assert.equal(mathLabelToken(mk('a\\\\% comment')).source, '\\(a\\\\\\)');

  // Empty comment-only and delimiter-only inputs rejected
  for (const empty of ['% only a comment', '$$$$', '$$  $$', '\\[\\]', '\\[  \\]', '\\(\\)', '\\(  \\)', '$$', '$ $']) {
    assert.throws(() => mathLabelToken(mk(empty)), /Enter a LaTeX expression/, `must reject empty input: ${empty}`);
  }

  // Escaped closing delimiters NOT stripped (and $$a + \$$ MUST NOT fall through to single-$!)
  assert.equal(mathLabelToken(mk('$$a + \\$$')).source, '\\($$a + \\$$\\)');
  assert.equal(mathLabelToken(mk('\\[a + \\\\]')).source, '\\(\\[a + \\\\]\\)');
  assert.equal(mathLabelToken(mk('\\(a + \\\\)')).source, '\\(\\(a + \\\\)\\)');
  assert.equal(mathLabelToken(mk('$\\$')).source, '\\($\\$\\)');

  // Valid escaped dollar inside single-$ delimiters + trailing odd backslash safety
  assert.equal(mathLabelToken(mk('$\\$$')).source, '\\(\\$\\)');
  assert.equal(mathLabelToken(mk('x\\')).source, '\\(x\\ \\)');
  assert.equal(mathLabelToken(mk('$$a + \\\\$$')).source, '\\(\\displaystyle a + \\\\\\)');

  // TikZ exporter parity: $$a + \$$ does not get mangled by single-$ fallback
  const tikzProj = normalizeDrawingProject({
    width: 300,
    height: 150,
    items: [{id: 'm1', type: 'math', layerId: 'layer-1', color: '#111827', thickness: 2, latex: '$$a + \\$$', x: 40, y: 40, fontSize: 20, width: 60, height: 24, baseline: 18, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: null}],
  });
  const tikz = exportDrawingTikZ(tikzProj).code;
  assert.ok(tikz.includes('$$a + \\$$'), 'TikZ exporter preserves escaped $$ without single-$ fallthrough');
});

// ============================================================================
// 89.7 (L-27) — drawing-tikz-export escapeTexText whitespace before [ and *
// ============================================================================

test('89.7 (L-27): exportDrawingTikZ protects \\\\ followed by spaces/tabs and [ or * in multiline text nodes', () => {
  const proj = normalizeDrawingProject({
    width: 400,
    height: 240,
    items: [
      {id: 't1', type: 'text', layerId: 'layer-1', color: '#111827', thickness: 2, text: 'Line 1\n  [a, b]\n\t[c, d]\n* star\n  * indented star\nNormal', x: 20, y: 30, fontSize: 16, width: 140, height: 120},
    ],
  });
  const code = exportDrawingTikZ(proj).code;
  assert.ok(code.includes('Line 1\\\\{}  [a, b]\\\\{}\t[c, d]\\\\{}* star\\\\{}  * indented star\\\\Normal'), `unexpected TikZ text node:\n${code}`);
});

// ============================================================================
// 89.8 (L-28) — paged-pdf-preview post-raster failure re-attaches placeholder & zeroes canvas
// ============================================================================

test('89.8 (L-28): paged-pdf-preview zeroes canvas, re-attaches placeholder with retry text on post-raster getTextContent/TextLayer failure, and recovers cleanly on click retry', async () => {
  const dom = makeFigureDom();
  const container = dom.doc.createElement('div');
  const scrollRoot = dom.doc.createElement('div');
  scrollRoot.clientWidth = 600;
  scrollRoot.clientHeight = 500;
  scrollRoot.append(container);
  dom.doc.body.append(scrollRoot);

  let failTextContentOnPage2 = true;
  let failTextLayerOnPage2 = false;
  let failRenderAndTextOnPage4 = false;
  const createdCanvases = [];
  const origCreateElement = dom.doc.createElement.bind(dom.doc);
  dom.doc.createElement = tag => {
    const el = origCreateElement(tag);
    if (String(tag).toLowerCase() === 'canvas') createdCanvases.push(el);
    return el;
  };

  class MockTextLayer {
    constructor({container: c, textContentSource}) {
      this.container = c;
      this.textContentSource = textContentSource;
      this.textDivs = [];
    }
    async render() {
      if (this.textContentSource.pageNumber === 2 && failTextLayerOnPage2) {
        throw new Error('TextLayer boom');
      }
    }
    cancel() {}
  }

  const makePage = number => ({
    getViewport: ({scale}) => ({width: 400 * scale, height: 600 * scale}),
    render: () => ({
      promise: (number === 4 && failRenderAndTextOnPage4)
        ? Promise.reject(new Error('Raster boom'))
        : Promise.resolve(),
      cancel() {},
    }),
    getTextContent: () => {
      if (number === 2 && failTextContentOnPage2) return Promise.reject(new Error('TextContent boom'));
      if (number === 4 && failRenderAndTextOnPage4) return Promise.reject(new Error('Secondary text boom'));
      return Promise.resolve({pageNumber: number, items: [], styles: {}});
    },
    commonObjs: {get() { return null; }},
    cleanup() {},
  });

  const pdf = {
    numPages: 4,
    getPage: async number => makePage(number),
    destroy: async () => {},
  };

  const errors = [];
  const preview = createPagedPDFPreview({
    typesetter: {openPDF: async () => pdf, pdfjs: {TextLayer: MockTextLayer}},
    container,
    scrollRoot,
    onError: err => errors.push(err?.message || String(err)),
  });

  try {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const ok = await preview.show(bytes, 400, {viewMode: 'single-page', viewportHeight: 500, initialPage: 1});
    assert.equal(ok, true);

    // 1. Navigate to Page 2: raster succeeds (progressive paint detaches placeholder), getTextContent fails!
    createdCanvases.length = 0;
    const okP2a = await preview.goToPage(2);
    assert.equal(okP2a, false);
    const page2Wrapper = container.children[1];
    assert.equal(createdCanvases.length, 1);
    assert.equal(createdCanvases[0].width, 0, 'orphaned progressive canvas width must be zeroed on failure');
    assert.equal(createdCanvases[0].height, 0, 'orphaned progressive canvas height must be zeroed on failure');
    assert.equal(page2Wrapper.dataset.rendered, 'false');
    assert.equal(page2Wrapper.getAttribute('aria-busy'), 'true');
    assert.equal(page2Wrapper.children.length, 1, 'wrapper must re-attach placeholder instead of keeping orphaned canvas/textLayer');
    assert.equal(page2Wrapper.children[0].className, 'pdf-page-placeholder');
    assert.match(page2Wrapper.children[0].textContent, /Page 2 could not display\. Click to retry\./);
    assert.ok(errors.includes('TextContent boom'));

    // 2. Fail inside TextLayer.render() after progressive paint
    failTextContentOnPage2 = false;
    failTextLayerOnPage2 = true;
    createdCanvases.length = 0;
    const okP2b = await preview.goToPage(2);
    assert.equal(okP2b, false);
    assert.equal(createdCanvases[0].width, 0);
    assert.equal(createdCanvases[0].height, 0);
    assert.equal(page2Wrapper.children[0].className, 'pdf-page-placeholder');
    assert.match(page2Wrapper.children[0].textContent, /Page 2 could not display\. Click to retry\./);
    assert.ok(errors.includes('TextLayer boom'));

    // 3. Click wrapper to retry once healthy -> succeeds and resets placeholder text cleanly
    failTextLayerOnPage2 = false;
    page2Wrapper.click();
    await new Promise(r => setTimeout(r, 25));
    assert.equal(page2Wrapper.dataset.rendered, 'true');
    assert.equal(page2Wrapper.getAttribute('aria-busy'), 'false');

    // 4. Simultaneous task.promise + textPromise rejection on Page 4 produces zero unhandled rejections
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on('unhandledRejection', onUnhandled);
    try {
      failRenderAndTextOnPage4 = true;
      const okP4 = await preview.goToPage(4);
      assert.equal(okP4, false);
      await new Promise(r => setTimeout(r, 25));
      assert.equal(unhandled, 0, 'simultaneous task + textPromise failure must not emit unhandledRejection');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  } finally {
    preview.destroy();
  }
});

// ============================================================================
// 89.9 (L-29) — local-image-viewer strict .dib/.tga detection & TGA pixelDepth validation
// ============================================================================

test('89.9 (L-29): detectLocalImageFormat blocks corrupt .tga/.dib instead of falling through, and decodeTgaToRGBA validates colorMapType/pixelDepth/cmBits/bounds', () => {
  // Corrupt plain-text files with .tga or .dib extensions must return null (not bypass validation!)
  const garbage = new TextEncoder().encode('not a real tga or dib image payload');
  assert.equal(detectLocalImageFormat(garbage, 'fake.tga'), null);
  assert.equal(detectLocalImageFormat(garbage, 'fake.dib'), null);
  assert.equal(detectLocalImageFormat(new Uint8Array([1, 2]), 'tiny.dib'), null);
  assert.throws(() => validLocalImageBytes(garbage, 'fake.tga'), /not a recognized image format/);
  assert.throws(() => validLocalImageBytes(new Uint8Array([1, 2]), 'tiny.dib'), /not a recognized image format/);

  // Valid 12-byte OS/2 DIB and 40-byte DIB are accepted
  const dib12 = new Uint8Array(12);
  new DataView(dib12.buffer).setUint32(0, 12, true);
  assert.equal(detectLocalImageFormat(dib12, 'os2.dib')?.kind, 'dib');
  const dib40 = new Uint8Array(40);
  new DataView(dib40.buffer).setUint32(0, 40, true);
  assert.equal(detectLocalImageFormat(dib40, 'win.dib')?.kind, 'dib');

  // Helper to build a minimal TGA header
  const makeTga = ({idLen = 0, cmType = 0, imgType = 2, cmLen = 0, cmBits = 0, w = 2, h = 1, depth = 24, payload = [10, 20, 30, 40, 50, 60]} = {}) => {
    const out = new Uint8Array(18 + payload.length);
    out[0] = idLen;
    out[1] = cmType;
    out[2] = imgType;
    out[5] = cmLen & 0xFF;
    out[6] = (cmLen >> 8) & 0xFF;
    out[7] = cmBits;
    out[12] = w & 0xFF;
    out[13] = (w >> 8) & 0xFF;
    out[14] = h & 0xFF;
    out[15] = (h >> 8) & 0xFF;
    out[16] = depth;
    out[17] = 0x20; // top-left
    out.set(payload, 18);
    return out;
  };

  // Invalid TGA pixelDepth / colorMapType / truncated header rejected in both detection & decode
  const badDepth0 = makeTga({depth: 0});
  const badDepth4 = makeTga({depth: 4});
  const badTruecolor8 = makeTga({imgType: 2, depth: 8});
  const badGray24 = makeTga({imgType: 3, depth: 24});
  const badCmType2 = makeTga({cmType: 2, depth: 24});
  const badMissingCm = makeTga({imgType: 1, cmType: 0, depth: 8});
  const badTruncatedId = makeTga({idLen: 100, payload: [1, 2]});

  for (const [label, buf] of [
    ['depth=0', badDepth0],
    ['depth=4', badDepth4],
    ['truecolor depth=8', badTruecolor8],
    ['grayscale depth=24', badGray24],
    ['colorMapType=2', badCmType2],
    ['color-mapped missing colormap', badMissingCm],
    ['truncated idLength', badTruncatedId],
  ]) {
    assert.equal(detectLocalImageFormat(buf, 'bad.tga'), null, `detectLocalImageFormat must reject ${label}`);
    assert.throws(() => decodeTgaToRGBA(buf), /Unsupported TGA|missing a color map|truncated/i, `decodeTgaToRGBA must throw for ${label}`);
  }

  // Valid 24-bit TGA and 8-bit grayscale TGA still detect and decode accurately
  const validRgb = makeTga({imgType: 2, depth: 24, payload: [30, 20, 10, 90, 80, 70]});
  assert.equal(detectLocalImageFormat(validRgb, 'ok.tga')?.kind, 'tga');
  assert.deepEqual([...decodeTgaToRGBA(validRgb).rgba], [10, 20, 30, 255, 70, 80, 90, 255]);

  const validGray = makeTga({imgType: 3, depth: 8, payload: [42, 200]});
  assert.equal(detectLocalImageFormat(validGray, 'gray.tga')?.kind, 'tga');
  assert.deepEqual([...decodeTgaToRGBA(validGray).rgba], [42, 42, 42, 255, 200, 200, 200, 255]);
});

// ============================================================================
// 89.10 (L-30 Option A) — local-image-viewer SVG dimension normalization & Fit floor
// ============================================================================

test('89.10 (L-30 Option A): large-viewBox SVGs normalize into safe bounds preserving aspect ratio, stroke-width does not spoof width, and Fit mode fits inside narrow panes', async () => {
  const dom = makeFigureDom();
  const prevDoc = globalThis.document;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  globalThis.document = dom.doc;
  URL.createObjectURL = () => 'blob:axioma-v89';
  URL.revokeObjectURL = () => {};

  try {
    const root = dom.doc.createElement('div');
    const errors = [];
    const viewer = createLocalImageViewer({root, zoom: 1, onError: m => errors.push(m)});
    const section = root.children[0];
    const scroll = section.children[1];
    scroll.clientWidth = 800;
    scroll.clientHeight = 600;

    // 1. Large-viewBox SVG (100000 x 100000) opens cleanly, normalizes to safe 8000 x 8000, and fits cleanly inside 800x600
    const hugeSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100000 100000"><rect width="100000" height="100000"/></svg>');
    assert.equal(await viewer.open({name: 'map.svg', bytes: hugeSvg}), true);
    assert.equal(errors.length, 0);
    assert.deepEqual(viewer.getDimensions(), {width: 8000, height: 8000});
    const frame1 = scroll.children[0];
    assert.ok(parseInt(frame1.style.width, 10) <= 768, `Fit width ${frame1.style.width} must fit within 768px`);
    assert.ok(parseInt(frame1.style.height, 10) <= 568, `Fit height ${frame1.style.height} must fit within 568px`);

    // 2. Narrow split pane (200x200) -> Fit mode scales below 0.02 so both normalized 8000x8000 SVG and 12000x4000 PNG fit with zero overflow!
    scroll.clientWidth = 200;
    scroll.clientHeight = 200;
    const fitBtn = section.children[0].children.find(b => b.textContent === 'Fit');
    fitBtn.onclick();
    assert.ok(parseInt(frame1.style.width, 10) <= 168, `narrow-pane SVG Fit width ${frame1.style.width} must be <= 168px`);
    assert.ok(parseInt(frame1.style.height, 10) <= 168, `narrow-pane SVG Fit height ${frame1.style.height} must be <= 168px`);

    const widePng = makeMinimalPngBytes(12000, 4000);
    assert.equal(await viewer.open({name: 'panorama.png', bytes: widePng}), true);
    const frame2 = scroll.children[0];
    assert.ok(parseInt(frame2.style.width, 10) <= 168, `narrow-pane 12000x4000 PNG Fit width ${frame2.style.width} must be <= 168px`);

    // 3. stroke-width attribute on <svg> MUST NOT be misread as width!
    const strokeWidthSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" stroke-width="2" viewBox="0,0,1000,500"></svg>');
    assert.equal(await viewer.open({name: 'comma-vb.svg', bytes: strokeWidthSvg}), true);
    assert.deepEqual(viewer.getDimensions(), {width: 1000, height: 500});

    // 4. Degenerate extreme-aspect SVG bomb (100000000 x 1) is rejected cleanly via assertDimensions
    const bombSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100000000 1"></svg>');
    assert.equal(await viewer.open({name: 'bomb.svg', bytes: bombSvg}), false);
    assert.match(errors.at(-1), /Invalid image dimensions/);

    viewer.destroy();
  } finally {
    globalThis.document = prevDoc;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
});
