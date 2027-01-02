import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {
  normalizeDrawingProject,
  selectOrSliceDrawingItems,
  drawingBounds,
} from '../app/src/main/assets/drawing-model.mjs';
import {createDrawingPanel} from '../app/src/main/assets/drawing-panel.mjs';
import {parseMathExpression, evaluateMathExpression} from '../app/src/main/assets/drawing-plotter.mjs';
import {mathLabelBounds} from '../app/src/main/assets/drawing-math-model.mjs';

const require = createRequire(import.meta.url);
const {buildElectronSpawnEnv} = require('../tools/generate-brand-icons.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMiniCanvasCtx() {
  return {
    canvas: {width: 960, height: 640},
    save() {}, restore() {}, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    arc() {}, ellipse() {}, rect() {}, clip() {}, stroke() {}, fill() {}, setLineDash() {},
    translate() {}, rotate() {}, scale() {}, setTransform() {}, drawImage() {}, fillText() {}, strokeText() {},
    measureText: s => ({width: String(s || '').length * 8}),
    getImageData: () => ({data: new Uint8ClampedArray(4)}),
    putImageData() {},
  };
}

function makeFigureDom() {
  const winListeners = new Map();
  const docListeners = new Map();

  function makeEl(tag, doc) {
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      ownerDocument: doc,
      parentNode: null,
      children: [],
      attributes: new Map(),
      dataset: {},
      style: {},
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
      replaceChildren(...nodes) { el.children = []; el._text = ''; el.append(...nodes); },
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
      getBoundingClientRect() { return {left: 0, top: 0, right: el.width || 960, bottom: el.height || 640, width: el.width || 960, height: el.height || 640}; },
      getContext() { return makeMiniCanvasCtx(); },
      addEventListener(type, fn) {
        const list = el._listeners.get(type) || [];
        list.push(fn);
        el._listeners.set(type, list);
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
    createElement: tag => makeEl(tag, doc),
    createDocumentFragment: () => ({
      nodeType: 11,
      children: [],
      append(...nodes) { for (const n of nodes) if (n) this.children.push(n); },
    }),
    querySelector: sel => doc.head.querySelector(sel) || doc.body.querySelector(sel),
    addEventListener(type, fn) { const l = docListeners.get(type) || []; l.push(fn); docListeners.set(type, l); },
    removeEventListener(type, fn) { const l = docListeners.get(type); if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } },
  };
  doc.head = makeEl('head', doc);
  doc.body = makeEl('body', doc);

  const win = {
    document: doc,
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    addEventListener(type, fn) { const l = winListeners.get(type) || []; l.push(fn); winListeners.set(type, l); },
    removeEventListener(type, fn) { const l = winListeners.get(type); if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } },
    dispatchEvent(ev) { for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev); },
  };
  doc.defaultView = win;
  return {doc, win, makeEl: tag => makeEl(tag, doc)};
}

function makeFakeMathRenderer() {
  const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  return {
    sync() {},
    subscribe() { return () => {}; },
    measuredItem(item) { return item; },
    bounds(item) { return mathLabelBounds(item, null); },
    state() { return {status: 'ready', artifact: {widthEm: 3, heightEm: 1.2, baselineEm: 0.2, image: {width: 80, height: 30}}}; },
    paint() { return true; },
    preview: async () => ({width: 80, height: 30, baseline: 6, artifact: {displayURL: 'data:image/png;base64,' + tinyPng}}),
    prepare: async () => new Map(),
  };
}

// ============================================================================
// 86.1 (M-34): Plotter dialog events never bubble into canvas shortcuts/paste
// ============================================================================

test('86.1 (M-34): plotter.dialog stays discoverable inside root while isolating Escape, canvas shortcuts, and paste from mutating the canvas', () => {
  const {doc, makeEl} = makeFigureDom();
  const root = makeEl('div');
  doc.body.append(root);
  const initial = normalizeDrawingProject({
    width: 960, height: 640,
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 60, y1: 60, x2: 180, y2: 140},
    ],
  });
  const panel = createDrawingPanel({root, project: initial, onChange: () => true});
  try {
    const q = sel => root.querySelector(sel);
    const panelEl = q('.drawing-panel');
    const overlay = q('[data-dp="overlay"]');

    // Select r1 on canvas
    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 100});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 100});
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected');

    // Open Plotter modal — stays inside root for v50 compatibility
    q('[data-dp="open-plotter"]').click();
    const plotDialog = q('.dp-plotter-dialog');
    assert.ok(plotDialog && plotDialog.open, 'plotter.dialog opens and remains queryable inside root');

    // Focus a button inside plotter.dialog and dispatch Escape, Delete, Ctrl+D, G, and paste
    const presetBtn = plotDialog.querySelector('.dp-plotter-preset-btn') || plotDialog;
    const escEv = presetBtn.dispatchEvent({type: 'keydown', key: 'Escape', ctrlKey: false, metaKey: false, altKey: false});
    assert.equal(escEv.defaultPrevented, false, 'Escape inside plotter.dialog is NOT preventDefault()ed by panel (native <dialog> close preserved)');
    assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected', 'Escape inside plotter does NOT clear canvas selection behind modal');

    presetBtn.dispatchEvent({type: 'keydown', key: 'Delete', ctrlKey: false, metaKey: false, altKey: false});
    assert.equal(panel.getProject().items.length, 1, 'Delete inside plotter does NOT delete canvas object');

    presetBtn.dispatchEvent({type: 'keydown', key: 'd', ctrlKey: true, metaKey: false, altKey: false});
    assert.equal(panel.getProject().items.length, 1, 'Ctrl+D inside plotter does NOT duplicate canvas object');

    assert.equal(q('[data-dp="grid-toggle"]').getAttribute('aria-pressed'), 'false');
    presetBtn.dispatchEvent({type: 'keydown', key: 'g', ctrlKey: false, metaKey: false, altKey: false});
    assert.equal(q('[data-dp="grid-toggle"]').getAttribute('aria-pressed'), 'false', 'G inside plotter does NOT toggle canvas grid');

    // Even direct panel keydown/paste while plotter.dialog.open === true is blocked
    panelEl.dispatchEvent({type: 'keydown', key: 'Delete', target: panelEl});
    assert.equal(panel.getProject().items.length, 1, 'panel-level Delete ignored while plotter modal is open');
    const pasteEv = presetBtn.dispatchEvent({
      type: 'paste',
      clipboardData: {items: [{kind: 'file', type: 'image/png', getAsFile: () => ({type: 'image/png', name: 'x.png'})}]},
    });
    assert.equal(pasteEv.defaultPrevented, false, 'paste inside plotter does not trigger canvas image paste');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 86.2 (M-35): Clicking a layer persists activeLayerId across all non-create commits
// ============================================================================

test('86.2 (M-35): Selected activeLayerId survives all non-create commit paths while layer-add/layer-delete still switch layers cleanly', () => {
  const {doc, makeEl} = makeFigureDom();
  const root = makeEl('div');
  doc.body.append(root);
  const initial = normalizeDrawingProject({
    width: 800, height: 600,
    layers: [
      {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
      {id: 'layer-2', name: 'Layer 2', visible: true, locked: false},
    ],
    activeLayerId: 'layer-1',
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'layer-2', color: '#111827', fill: '#e5e7eb', thickness: 2, x1: 60, y1: 60, x2: 140, y2: 120},
      {id: 'r2', type: 'rectangle', layerId: 'layer-2', color: '#2563eb', fill: '#bfdbfe', thickness: 2, x1: 200, y1: 80, x2: 280, y2: 140},
    ],
  });
  const panel = createDrawingPanel({root, project: initial, onChange: () => true});
  try {
    const q = sel => root.querySelector(sel);
    const selectLayer = id => {
      const btn = root.querySelectorAll('[data-layer-action="select"]').find(b => b.dataset.layerId === id);
      assert.ok(btn, `found select button for ${id}`);
      btn.click();
    };
    const selectR1 = () => {
      const overlay = q('[data-dp="overlay"]');
      q('[data-dp-slot="select"]').click();
      overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 90});
      overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 60, clientY: 90});
      assert.equal(q('[data-dp="selected-count"]').textContent, '1 selected', 'r1 must be selected before action');
    };

    // Click Layer 2 (without creating any item!) -> local activeLayerId becomes layer-2
    selectLayer('layer-2');
    assert.equal(q('[data-dp="layer-name"]').value, 'Layer 2');

    // Run non-create commits: name, dpi, transparent, resize, duplicate, rotate, flip, reorderZ, updateSelected (opacity), delete, clear
    q('[data-dp="name"]').value = 'Renamed Diagram';
    q('[data-dp="name"]').dispatchEvent({type: 'change'});
    assert.equal(panel.getProject().activeLayerId, 'layer-2', 'name commit preserves layer-2');
    assert.equal(panel.getProject().name, 'Renamed Diagram');

    // Re-test starting from stale project.activeLayerId === 'layer-1' via setProject + layer click for each major path
    const checks = [
      ['dpi', () => { q('[data-dp="dpi"]').value = '150'; q('[data-dp="dpi"]').dispatchEvent({type: 'change'}); }, p => assert.equal(p.dpi, 150)],
      ['transparent', () => { q('[data-dp="transparent"]').checked = false; q('[data-dp="transparent"]').dispatchEvent({type: 'change'}); }, p => assert.equal(p.background, 'white')],
      ['resize', () => { q('[data-dp="width"]').value = '820'; q('[data-dp="height"]').value = '600'; q('[data-dp="resize"]').click(); }, p => assert.equal(p.width, 820)],
      ['duplicate', () => { selectR1(); q('[data-dp="duplicate"]').click(); }, p => assert.equal(p.items.length, 3)],
      ['rotate', () => { selectR1(); q('[data-dp="rotate-cw"]').click(); }, p => assert.equal(p.items.find(i => i.id === 'r1').rotation, 15)],
      ['flip', () => { selectR1(); q('[data-dp="flip-h"]').click(); }, p => assert.ok(p.items.find(i => i.id === 'r1'))],
      ['reorderZ', () => { selectR1(); q('[data-dp="order-front"]').click(); }, p => assert.equal(p.items.at(-1).id, 'r1')],
      ['updateSelected', () => { selectR1(); q('[data-dp="thickness"]').value = '6'; q('[data-dp="thickness"]').dispatchEvent({type: 'input'}); q('[data-dp="thickness"]').dispatchEvent({type: 'change'}); }, p => assert.equal(p.items.find(i => i.id === 'r1').thickness, 6)],
      ['layerOpacity', () => { q('[data-dp="opacity"]').value = '50'; q('[data-dp="opacity"]').dispatchEvent({type: 'input'}); q('[data-dp="opacity"]').dispatchEvent({type: 'change'}); }, p => assert.equal(p.layers.find(l => l.id === 'layer-2').opacity, 0.5)],
      ['deleteSelected', () => { selectR1(); q('[data-dp="delete"]').click(); }, p => assert.equal(p.items.length, 1)],
      ['clear', () => { q('[data-dp="clear"]').click(); }, p => assert.equal(p.items.length, 0)],
    ];
    for (const [label, run, verifyMutation] of checks) {
      panel.setProject(initial);
      selectLayer('layer-2');
      run();
      const after = panel.getProject();
      verifyMutation(after);
      assert.equal(after.activeLayerId, 'layer-2', `${label} commit preserves selected activeLayerId 'layer-2'`);
      assert.equal(q('[data-dp="layer-name"]').value, 'Layer 2', `${label} keeps Layer 2 active in UI`);
    }

    // Positive control: editLayer actions (layer-add & layer-delete) still switch activeLayerId cleanly
    panel.setProject(initial);
    selectLayer('layer-2');
    q('[data-dp="layer-add"]').click();
    const addedLayerId = panel.getProject().activeLayerId;
    assert.notEqual(addedLayerId, 'layer-2', 'layer-add switches activeLayerId to the newly created layer');
    q('[data-dp="layer-delete"]').click();
    assert.notEqual(panel.getProject().activeLayerId, addedLayerId, 'layer-delete switches away from the deleted layer');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 86.3 (M-36): commitPolylineDraft enforces ensureEditableLayer()
// ============================================================================

test('86.3 (M-36): commitPolylineDraft refuses locked or hidden layers, preserves vertices on in-tool Enter until unlocked, and discards on tool switch', () => {
  const {doc, makeEl} = makeFigureDom();
  const root = makeEl('div');
  doc.body.append(root);
  const initial = normalizeDrawingProject({width: 800, height: 600, items: []});
  const panel = createDrawingPanel({root, project: initial, onChange: () => true});
  try {
    const q = sel => root.querySelector(sel);
    const panelEl = q('.drawing-panel');
    const overlay = q('[data-dp="overlay"]');
    const toggleLayerProp = prop => {
      const btn = root.querySelectorAll(`[data-layer-action="${prop}"]`)[0];
      assert.ok(btn, `found ${prop} toggle button`);
      btn.click();
    };
    const drawThreeVertices = () => {
      q('[data-dp-from-slot="line"][data-dp-tool="polyline"]').click();
      for (const [x, y] of [[100, 100], [200, 100], [200, 200]]) {
        overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y});
      }
    };

    // 1. Lock layer mid-draw -> Enter refuses commit onto locked layer, warns, preserves vertices -> unlock + Enter commits!
    drawThreeVertices();
    toggleLayerProp('locked');
    panelEl.dispatchEvent({type: 'keydown', key: 'Enter', target: overlay});
    assert.equal(panel.getProject().items.length, 0, 'Enter does NOT commit polyline onto locked layer');
    assert.match(q('[data-dp="status"]').textContent, /locked/i);

    // Double-click on locked layer also refuses without popping vertices
    overlay.dispatchEvent({type: 'dblclick', clientX: 200, clientY: 200});
    assert.equal(panel.getProject().items.length, 0, 'dblclick does NOT commit polyline onto locked layer');

    // Unlocking layer and pressing Enter commits the preserved 3-vertex polyline cleanly!
    toggleLayerProp('locked');
    panelEl.dispatchEvent({type: 'keydown', key: 'Enter', target: overlay});
    assert.equal(panel.getProject().items.length, 1, 'unlocking and pressing Enter commits preserved polyline draft');
    assert.equal(panel.getProject().items[0].points.length, 3, 'all 3 vertices preserved without loss');

    // 2. Hide layer mid-draw -> switching tools refuses commit AND discards blocked draft cleanly
    drawThreeVertices();
    toggleLayerProp('visible');
    q('[data-dp-slot="select"]').click();
    assert.equal(panel.getProject().items.length, 1, 'tool switch does NOT commit polyline onto hidden layer');
    assert.match(q('[data-dp="status"]').textContent, /hidden/i);

    // Unhide layer and press Enter -> draft was discarded by tool switch, so nothing phantom commits
    toggleLayerProp('visible');
    panelEl.dispatchEvent({type: 'keydown', key: 'Enter', target: overlay});
    assert.equal(panel.getProject().items.length, 1, 'discarded blocked draft does not phantom-commit later');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 86.4 (M-37): Custom ink picker, opacity, rotate, flip & nudge preserve open Math Editor LaTeX
// ============================================================================

test('86.4 (M-37): Custom ink picker, opacity, rotate, flip, and nudge preserve unsaved LaTeX in open Math Editor and retain transforms on Apply', async () => {
  const {doc, makeEl} = makeFigureDom();
  const root = makeEl('div');
  doc.body.append(root);
  const mathItem = {
    id: 'm1', type: 'math', layerId: 'layer-1', latex: 'x^2',
    x: 120, y: 120, width: 80, height: 30, baseline: 6, fontSize: 24,
    color: '#111827', align: 'left', anchor: 'top',
  };
  const panel = createDrawingPanel({
    root,
    project: normalizeDrawingProject({width: 800, height: 600, items: [mathItem]}),
    mathRenderer: makeFakeMathRenderer(),
    onChange: () => true,
  });
  try {
    const q = sel => root.querySelector(sel);
    const panelEl = q('.drawing-panel');
    const overlay = q('[data-dp="overlay"]');

    // Select math item with Math Editor CLOSED -> $('stroke') recolors immediately
    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 140, clientY: 130});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 140, clientY: 130});
    assert.equal(q('[data-dp="math-wrap"]').hidden, true);
    q('[data-dp="stroke"]').value = '#b91c1c';
    q('[data-dp="stroke"]').dispatchEvent({type: 'input'});
    q('[data-dp="stroke"]').dispatchEvent({type: 'change'});
    assert.equal(panel.getProject().items[0].color, '#b91c1c', 'closed Math Editor allows direct $(' + "'stroke'" + ') recolor');

    // Open Math Editor via dblclick and enter unsaved LaTeX
    overlay.dispatchEvent({type: 'dblclick', clientX: 140, clientY: 130});
    assert.equal(q('[data-dp="math-wrap"]').hidden, false);
    const latexInput = q('[data-dp="math-latex"]');
    const mathColor = q('[data-dp="math-color"]');
    latexInput.value = '\\int_0^1 x^2\\,dx';

    // 1. Custom ink picker $('stroke') updates math-color and waits for Apply without wiping LaTeX
    q('[data-dp="stroke"]').value = '#7c3aed';
    q('[data-dp="stroke"]').dispatchEvent({type: 'input'});
    q('[data-dp="stroke"]').dispatchEvent({type: 'change'});
    assert.equal(latexInput.value, '\\int_0^1 x^2\\,dx', '$("stroke") preserves unsaved LaTeX');
    assert.equal(mathColor.value, '#7c3aed', '$("stroke") updates math-color');
    assert.equal(panel.getProject().items[0].color, '#b91c1c', 'saved item color waits for Apply');

    // 2. Layer opacity slider commits active layer opacity without wiping LaTeX
    q('[data-dp="opacity"]').value = '60';
    q('[data-dp="opacity"]').dispatchEvent({type: 'input'});
    q('[data-dp="opacity"]').dispatchEvent({type: 'change'});
    assert.equal(latexInput.value, '\\int_0^1 x^2\\,dx', 'opacity slider preserves unsaved LaTeX');
    assert.ok(Math.abs(panel.getProject().layers[0].opacity - 0.6) < 0.01);

    // 3. Rotate CW commits rotation without wiping LaTeX
    q('[data-dp="rotate-cw"]').click();
    assert.equal(latexInput.value, '\\int_0^1 x^2\\,dx', 'rotate CW preserves unsaved LaTeX');
    assert.equal(panel.getProject().items[0].rotation, 15);

    // 4. Flip H commits flip without wiping LaTeX
    q('[data-dp="flip-h"]').click();
    assert.equal(latexInput.value, '\\int_0^1 x^2\\,dx', 'flip H preserves unsaved LaTeX');

    // 5. ArrowRight nudge commits x translation without wiping LaTeX
    const xBeforeNudge = panel.getProject().items[0].x;
    panelEl.dispatchEvent({type: 'keydown', key: 'ArrowRight', target: overlay});
    assert.equal(latexInput.value, '\\int_0^1 x^2\\,dx', 'arrow nudge preserves unsaved LaTeX');
    assert.equal(panel.getProject().items[0].x, xBeforeNudge + 1);

    // 6. Clicking Apply commits unsaved LaTeX & color AND keeps layer opacity, rotation, and nudged x!
    q('[data-dp="math-apply"]').click();
    await new Promise(r => setTimeout(r, 25));
    const saved = panel.getProject().items[0];
    assert.equal(saved.latex, '\\int_0^1 x^2\\,dx');
    assert.equal(saved.color, '#7c3aed');
    assert.ok(Math.abs(panel.getProject().layers[0].opacity - 0.6) < 0.01, 'Apply preserves committed layer opacity');
    assert.equal(saved.rotation, 15, 'Apply preserves committed rotation');
    assert.equal(saved.x, xBeforeNudge + 1, 'Apply preserves nudged x position');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 86.5 (M-38): Padded cutCopy.clip + exact polygon intersection on repeat cuts
// ============================================================================

test('86.5 (M-38): selectOrSliceDrawingItems pads outer edges of cutCopy.clip and intersects existing item.clip across repeat rect, convex lasso, and concave lasso cuts', () => {
  // 1. Thick rectangle cut by right-half rect preserves full outer stroke padding on top/right/bottom while cutting strictly at x=120
  const proj1 = normalizeDrawingProject({
    width: 400, height: 300,
    items: [{id: 'r1', type: 'rectangle', color: '#111827', fill: '#e5e7eb', thickness: 10, x1: 40, y1: 40, x2: 200, y2: 160}],
  });
  const cut1 = selectOrSliceDrawingItems(proj1, {mode: 'rect', rect: {x: 120, y: 20, width: 120, height: 180}, sliceStrokes: true});
  assert.equal(cut1.sliced, true);
  const shard1 = cut1.items.find(i => i.id === cut1.selectedIds[0]);
  assert.ok(shard1 && Array.isArray(shard1.clip));
  const xs1 = shard1.clip.map(p => p.x), ys1 = shard1.clip.map(p => p.y);
  assert.equal(Math.min(...xs1), 120, 'cut edge stays razor-sharp at x=120');
  assert.ok(Math.max(...xs1) >= 205, `uncut right edge retains half-stroke padding (>= 205, got ${Math.max(...xs1)})`);
  assert.ok(Math.min(...ys1) <= 35 && Math.max(...ys1) >= 165, 'uncut top & bottom edges retain full stroke padding');

  // 2. Repeat CONVEX LASSO cut overlapping cut-away left region (x: 80..170) MUST NOT resurrect x < 120!
  const proj2 = normalizeDrawingProject({width: 400, height: 300, items: [shard1]});
  const convexLasso = [{x: 80, y: 60}, {x: 170, y: 60}, {x: 170, y: 140}, {x: 80, y: 140}];
  const cut2 = selectOrSliceDrawingItems(proj2, {mode: 'lasso', polygon: convexLasso, sliceStrokes: true});
  assert.equal(cut2.sliced, true);
  const shard2 = cut2.items.find(i => i.id === cut2.selectedIds[0]);
  assert.ok(shard2 && Array.isArray(shard2.clip));
  assert.ok(shard2.clip.every(p => p.x >= 119.9 && p.x <= 170.1), `repeat convex lasso stays inside prior clip [120..170] (got x=[${Math.min(...shard2.clip.map(p => p.x))}, ${Math.max(...shard2.clip.map(p => p.x))}])`);
  const eraser2 = cut2.items.find(i => i.type === 'eraser' && i.closed);
  assert.ok(eraser2 && eraser2.points.every(p => p.x >= 119.9), 'cutout eraser stays within prior clip');

  // 3. Repeat CONCAVE LASSO cut on top of an already CONCAVE L-shaped clip MUST NOT resurrect notched-out geometry!
  const concaveClipA = [
    {x: 40, y: 40}, {x: 200, y: 40}, {x: 200, y: 100},
    {x: 100, y: 100}, {x: 100, y: 200}, {x: 40, y: 200},
  ];
  const concaveItem = {
    id: 'c1', type: 'rectangle', layerId: 'layer-1', color: '#111827', fill: '#93c5fd',
    thickness: 2, x1: 40, y1: 40, x2: 200, y2: 200, clip: concaveClipA,
  };
  const proj3 = normalizeDrawingProject({width: 400, height: 300, items: [concaveItem]});
  // Second concave L-shape overlaps x:60..180, y:50..180 with notch at x>130, y>120 (which also spans A's already-removed notch x>100, y>100!)
  const concaveLassoB = [
    {x: 60, y: 50}, {x: 180, y: 50}, {x: 180, y: 120},
    {x: 130, y: 120}, {x: 130, y: 180}, {x: 60, y: 180},
  ];
  const cut3 = selectOrSliceDrawingItems(proj3, {mode: 'lasso', polygon: concaveLassoB, sliceStrokes: true});
  assert.equal(cut3.sliced, true);
  const shard3 = cut3.items.find(i => i.id === cut3.selectedIds[0]);
  assert.ok(shard3 && Array.isArray(shard3.clip) && shard3.clip.length >= 4);
  // No vertex of shard3.clip may enter the already-excluded notch region (x > 100.5 && y > 100.5)!
  assert.equal(
    shard3.clip.some(p => p.x > 100.5 && p.y > 100.5),
    false,
    `concave x concave repeat cut must not resurrect A's excluded notch (x>100, y>100), got: ${JSON.stringify(shard3.clip)}`
  );
  // Every vertex must also stay within B's bounds [60..180] x [50..180]
  assert.ok(shard3.clip.every(p => p.x >= 59.5 && p.x <= 180.5 && p.y >= 49.5 && p.y <= 180.5));
});

// ============================================================================
// 86.6 (M-39): Slicing arrowed line / open polyline preserves single start/mid/end arrows
// ============================================================================

test('86.6 (M-39): Slicing an arrowed line or open polyline keeps arrowStart on first piece, arrowEnd on last piece, and arrowMid on the single midpoint piece', () => {
  const proj = normalizeDrawingProject({
    width: 400, height: 300,
    items: [
      {
        id: 'arr-line', type: 'line', color: '#111827', thickness: 2,
        x1: 20, y1: 100, x2: 320, y2: 100,
        arrowStart: 'open', arrowEnd: 'stealth', arrowMid: 'forward',
      },
      {
        id: 'arr-poly', type: 'polyline', color: '#2563eb', thickness: 2,
        points: [{x: 20, y: 200}, {x: 120, y: 200}, {x: 220, y: 200}, {x: 320, y: 200}],
        arrowStart: 'filled', arrowEnd: 'stealth', arrowMid: 'backward',
      },
    ],
  });

  // Cut middle section [120..220] -> splits BOTH items into 3 pieces (left, middle, right)
  const sliced = selectOrSliceDrawingItems(proj, {mode: 'rect', rect: {x: 120, y: 50, width: 100, height: 200}, sliceStrokes: true});
  assert.equal(sliced.sliced, true);

  const linePieces = sliced.items.filter(i => i.type === 'line');
  assert.equal(linePieces.length, 3, 'line sliced into 3 fragments');
  assert.equal(linePieces[0].arrowStart, 'open');
  assert.equal(linePieces[0].arrowEnd, undefined);
  assert.equal(linePieces[0].arrowMid, undefined);
  assert.equal(linePieces[1].arrowStart, undefined);
  assert.equal(linePieces[1].arrowEnd, undefined);
  assert.equal(linePieces[1].arrowMid, 'forward', 'middle fragment holds the single arrowMid');
  assert.equal(linePieces[2].arrowStart, undefined);
  assert.equal(linePieces[2].arrowEnd, 'stealth');
  assert.equal(linePieces[2].arrowMid, undefined);

  const polyPieces = sliced.items.filter(i => i.type === 'polyline');
  assert.equal(polyPieces.length, 3, 'open polyline sliced into 3 fragments');
  assert.equal(polyPieces.filter(p => p.arrowStart).length, 1);
  assert.equal(polyPieces.filter(p => p.arrowEnd).length, 1);
  assert.equal(polyPieces.filter(p => p.arrowMid).length, 1);
  assert.equal(polyPieces[0].arrowStart, 'filled');
  assert.equal(polyPieces[1].arrowMid, 'backward');
  assert.equal(polyPieces[2].arrowEnd, 'stealth');
});

// ============================================================================
// 86.7 (M-40): drawing-plotter blocks Object.prototype symbols cleanly
// ============================================================================

test('86.7 (M-40): parseMathExpression rejects Object.prototype symbols with Unknown symbol while preserving math functions and implicit multiplication', () => {
  for (const bad of ['constructor(1)', 'toString(1)', 'valueOf(1)', 'hasOwnProperty(1)', 'x__proto__', 'xconstructor', 'xtoString']) {
    assert.throws(() => parseMathExpression(bad), /Unknown symbol/, `must reject prototype symbol "${bad}"`);
  }
  assert.ok(Math.abs(evaluateMathExpression(parseMathExpression('sin(pi/2)'), {}) - 1) < 1e-9);
  assert.ok(Math.abs(evaluateMathExpression(parseMathExpression('xsin(x)'), {x: Math.PI / 2}) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(evaluateMathExpression(parseMathExpression('max(2e, 5)'), {}) - 2 * Math.E) < 1e-9);
  assert.ok(Math.abs(evaluateMathExpression(parseMathExpression('min(x, 3)'), {x: 1.5}) - 1.5) < 1e-9);
});

// ============================================================================
// 86.8 (M-41): tools/package-source.py excludes signing/ dirs and secret/binary suffixes
// ============================================================================

test('86.8 (M-41): tools/package-source.py excludes signing/ directories and secret/installer binary extensions in walked source dirs', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'package-source.py'), 'utf8');
  assert.match(src, /EXCLUDED_WALK_DIRS\s*=\s*frozenset\(\{[^}]*'signing'[^}]*\}\)/, 'signing dir excluded');
  for (const ext of ['.pfx', '.p12', '.key', '.pem', '.exe', '.appx', '.msix']) {
    assert.ok(src.includes(`'${ext}'`), `package-source.py excludes ${ext}`);
  }
  assert.match(src, /d\.lower\(\)\s+not\s+in\s+EXCLUDED_WALK_DIRS/, 'case-insensitive directory exclusion');
  assert.match(src, /name\.lower\(\)\.endswith\(EXCLUDED_FILE_SUFFIXES\)/, 'case-insensitive suffix exclusion');
  assert.match(src, /internal_publisher_guide/, 'preserves internal_publisher_guide filter');
  assert.match(src, /temporary_package_probe/, 'preserves temporary_package_probe filter');
});

// ============================================================================
// 86.9 (M-42): tools/generate-brand-icons.cjs strips ELECTRON_RUN_AS_NODE before spawning Electron
// ============================================================================

test('86.9 (M-42): buildElectronSpawnEnv strips ELECTRON_RUN_AS_NODE case-insensitively and allows real Electron spawn when parent sets ELECTRON_RUN_AS_NODE=1', () => {
  const cleaned = buildElectronSpawnEnv(
    {PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', electron_run_as_node: '1', KEEP: 'yes'},
    {GEN_TEMP: 'C:\\temp'}
  );
  assert.equal(Object.keys(cleaned).some(k => k.toUpperCase() === 'ELECTRON_RUN_AS_NODE'), false);
  assert.equal(cleaned.KEEP, 'yes');
  assert.equal(cleaned.GEN_TEMP, 'C:\\temp');

  const src = fs.readFileSync(path.join(ROOT, 'tools', 'generate-brand-icons.cjs'), 'utf8');
  assert.match(src, /env:\s*buildElectronSpawnEnv\(process\.env,/);

  // Real isolated Electron probe launched from a simulated ELECTRON_RUN_AS_NODE=1 environment
  const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  assert.ok(fs.existsSync(electronExe), 'bundled Electron binary present');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v86-m42-'));
  try {
    const probeMain = path.join(tmpDir, 'probe.cjs');
    const probeOut = path.join(tmpDir, 'out.json');
    fs.writeFileSync(probeMain, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const electron = require('electron');
fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify({
  isObject: typeof electron === 'object' && electron !== null,
  hasApp: typeof electron.app === 'object' && electron.app !== null,
  hasRunAsNode: Object.keys(process.env).some(k => k.toUpperCase() === 'ELECTRON_RUN_AS_NODE'),
}));
if (electron && electron.app) {
  electron.app.setPath('userData', path.join(process.env.PROBE_TMP, 'ud'));
  electron.app.exit(0);
} else {
  process.exit(2);
}
`);
    const pollutedEnv = {...process.env, ELECTRON_RUN_AS_NODE: '1'};
    const res = cp.spawnSync(electronExe, [probeMain], {
      env: buildElectronSpawnEnv(pollutedEnv, {PROBE_OUT: probeOut, PROBE_TMP: tmpDir}),
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(res.status, 0, `Electron probe failed: ${res.stderr || res.stdout}`);
    const out = JSON.parse(fs.readFileSync(probeOut, 'utf8'));
    assert.deepEqual(out, {isObject: true, hasApp: true, hasRunAsNode: false});
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
