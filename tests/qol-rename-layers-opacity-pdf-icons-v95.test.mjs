import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';

import {
  normalizeDrawingProject,
  mergeDrawingBackups,
  embedPngDrawingProject,
  readPngDrawingProject,
  renderDrawing,
  orderedDrawingItems,
} from '../app/src/main/assets/drawing-model.mjs';
import {
  createDrawingLayer,
  updateDrawingLayer,
  duplicateDrawingLayer,
  mergeDrawingLayerDown,
  mergeVisibleDrawingLayers,
  groupDrawingSelection,
} from '../app/src/main/assets/drawing-layers.mjs';
import {exportDrawing} from '../app/src/main/assets/drawing-export.mjs';
import {exportDrawingTikZ} from '../app/src/main/assets/drawing-tikz-export.mjs';
import {createDrawingPanel} from '../app/src/main/assets/drawing-panel.mjs';
import {PDF_VIEW_MODE_ICONS} from '../app/src/main/assets/local-pdf-viewer.mjs';

const require = createRequire(import.meta.url);
const {VaultStore, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';

function makeTempVault(t, prefix = 'axioma-v95-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const folder = path.join(root, 'vault');
  fs.mkdirSync(folder, {recursive: true});
  const store = new VaultStore({userData: path.join(root, 'profile')});
  store.openFolder(folder);
  return {root, folder, store};
}

function makeRecordingCanvas(width = 300, height = 200) {
  const draws = [];
  const canvas = {width, height};
  const stack = [];
  let globalAlpha = 1;
  let globalCompositeOperation = 'source-over';
  const ctx = {
    canvas,
    get globalAlpha() { return globalAlpha; },
    set globalAlpha(v) { globalAlpha = Number(v); },
    get globalCompositeOperation() { return globalCompositeOperation; },
    set globalCompositeOperation(v) { globalCompositeOperation = String(v); },
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    font: '12px Arial',
    textBaseline: 'top',
    shadowColor: 'transparent',
    shadowBlur: 0,
    save() { stack.push({globalAlpha, globalCompositeOperation}); },
    restore() {
      const prev = stack.pop();
      if (prev) { globalAlpha = prev.globalAlpha; globalCompositeOperation = prev.globalCompositeOperation; }
    },
    clearRect() {},
    fillRect(x, y, w, h) { draws.push({op: 'fillRect', alpha: globalAlpha, composite: globalCompositeOperation, x, y, w, h}); },
    strokeRect(x, y, w, h) { draws.push({op: 'strokeRect', alpha: globalAlpha, x, y, w, h}); },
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
    stroke() { draws.push({op: 'stroke', alpha: globalAlpha, composite: globalCompositeOperation}); },
    fill() { draws.push({op: 'fill', alpha: globalAlpha, composite: globalCompositeOperation}); },
    setLineDash() {},
    translate() {},
    rotate() {},
    scale() {},
    setTransform() {},
    drawImage(src, ...args) { draws.push({op: 'drawImage', alpha: globalAlpha, composite: globalCompositeOperation, src, args}); },
    fillText() {},
    strokeText() {},
    measureText: s => ({width: String(s || '').length * 8}),
    getImageData: () => ({width: canvas.width, height: canvas.height, data: new Uint8ClampedArray(canvas.width * canvas.height * 4)}),
    putImageData() {},
  };
  canvas.getContext = () => ctx;
  canvas.toDataURL = () => PNG_1X1;
  return {canvas, ctx, draws};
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
      getAttribute(k) { return el.attributes.get(k) ?? null; },
      hasAttribute(k) { return el.attributes.has(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (!n || typeof n === 'string') { if (typeof n === 'string') el._text += n; continue; }
          if (n.isFragment) { for (const c of n.children) { c.parentNode = el; el.children.push(c); } continue; }
          n.parentNode = el; el.children.push(n);
        }
      },
      replaceChildren(...nodes) { el.children = []; el._text = ''; el.append(...nodes); },
      remove() {
        if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el);
        el.parentNode = null;
      },
      contains(target) {
        let cur = target;
        while (cur) { if (cur === el) return true; cur = cur.parentNode; }
        return false;
      },
      matches(sel) {
        if (!sel) return false;
        return sel.split(',').some(part => {
          const s = part.trim();
          if (s.startsWith('.')) return el.classList.contains(s.slice(1));
          if (s.startsWith('[')) {
            const m = s.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
            if (!m) return false;
            const attrKey = m[1];
            const camel = attrKey.startsWith('data-') ? attrKey.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()) : null;
            const has = el.attributes.has(attrKey) || (camel !== null && Object.hasOwn(el.dataset, camel));
            if (m[2] === undefined) return has;
            const val = el.attributes.has(attrKey) ? el.attributes.get(attrKey) : (camel !== null ? el.dataset[camel] : undefined);
            return val === m[2];
          }
          return el.tagName === s.toUpperCase();
        });
      },
      closest(sel) {
        let cur = el;
        while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentNode; }
        return null;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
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
      addEventListener(type, fn) {
        if (!el._listeners.has(type)) el._listeners.set(type, new Set());
        el._listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { el._listeners.get(type)?.delete(fn); },
      dispatchEvent(ev) {
        const event = {target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, ...ev};
        let cur = el;
        while (cur) {
          event.currentTarget = cur;
          for (const fn of [...(cur._listeners?.get(event.type) || [])]) fn(event);
          if (event.type === 'click' || event.type === 'keydown' || event.type === 'pointerdown') cur = cur.parentNode;
          else break;
        }
        return true;
      },
      click() { if (!el.disabled) el.dispatchEvent({type: 'click'}); },
      focus() {},
      blur() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      getBoundingClientRect() { return {left: 0, top: 0, right: el.width || 960, bottom: el.height || 640, width: el.width || 960, height: el.height || 640}; },
      getContext() { return makeRecordingCanvas(el.width || 960, el.height || 640).ctx; },
      toDataURL() { return PNG_1X1; },
      get options() { return el.children.filter(c => c.tagName === 'OPTION'); },
    };
    return el;
  }

  const win = {
    requestAnimationFrame(fn) { fn(0); return 1; },
    cancelAnimationFrame() {},
    setTimeout, clearTimeout,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, new Set()); winListeners.get(type).add(fn); },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
  };
  const doc = {
    defaultView: win,
    hidden: false,
    body: null,
    createElement: tag => makeEl(tag, doc),
    createDocumentFragment: () => ({isFragment: true, children: [], append(...n) { for (const x of n) if (x) this.children.push(x); }}),
    addEventListener(type, fn) { if (!docListeners.has(type)) docListeners.set(type, new Set()); docListeners.get(type).add(fn); },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  doc.body = makeEl('body', doc);
  return {doc, win, makeEl: tag => makeEl(tag, doc)};
}

function makeFakeMathRenderer() {
  const ready = new Map();
  return {
    sync() {},
    subscribe() { return () => {}; },
    measuredItem: item => item,
    state: item => ready.get(item.id) || {status: 'ready', artifact: {widthEm: 3, heightEm: 1.2, baselineEm: 0.2}},
    bounds: item => ({x: item.x, y: item.y, width: item.width, height: item.height}),
    paint: () => true,
    async preview(draft) {
      const artifact = {widthEm: 3, heightEm: 1.2, baselineEm: 0.2, url: PNG_1X1};
      if (draft.id) ready.set(draft.id, {status: 'ready', artifact});
      return {width: draft.width || 60, height: draft.height || 24, baseline: draft.baseline || 6, artifact};
    },
    async prepare(items) {
      const out = new Map();
      for (const item of items) out.set(item.id, {widthEm: 3, heightEm: 1.2, baselineEm: 0.2, image: {width: item.width, height: item.height}});
      return out;
    },
  };
}

// ============================================================================
// 95.1 (Item 1 — Option A): Managed Disk .tex Filename Sync on Note Rename
// ============================================================================

test('95.1 (Item 1): First Untitled note & managed notes rename their disk .tex file cleanly with self-heal, case-only rename, collision stability, markdown-import safety & crash guards', t => {
  const {folder, store} = makeTempVault(t, 'axioma-v95-item1-');

  // 1. First note starts as "Untitled note" -> writes Untitled-note.tex
  const data = {
    schemaVersion: 1,
    activeId: 'n1',
    settings: {fontSize: 21, preamble: ''},
    notes: [
      {id: 'n1', title: 'Untitled note', source: 'Initial physics body.', preamble: '', updatedAt: '2026-12-29T00:00:00.000Z'},
      {id: 'r1', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\n\\begin{document}\nRender doc.\n\\end{document}', updatedAt: '2026-12-29T00:00:00.000Z'},
      {id: 'b1', kind: 'beamer', title: 'Untitled presentation', source: '\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Intro}Hi\\end{frame}\n\\end{document}', updatedAt: '2026-12-29T00:00:00.000Z'},
      {id: 'md1', title: 'Imported Lecture', source: 'Imported markdown body.', preamble: '', markdownImport: {schemaVersion: 1, path: 'lectures/week1.md'}, updatedAt: '2026-12-29T00:00:00.000Z'},
    ],
  };
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.n1.path, 'Untitled-note.tex');
  assert.equal(fs.existsSync(path.join(folder, 'Untitled-note.tex')), true);
  assert.equal(store.state.files.r1.path, 'main.tex');
  assert.equal(store.state.files.b1.path, 'Untitled-presentation.tex');
  assert.equal(store.state.files.md1.path, 'imported-notes/lectures/week1.tex');

  // 2. Rename "Untitled note" -> "Classical Mechanics" (and Render/Beamer with identical content hash!)
  data.notes[0].title = 'Classical Mechanics';
  data.notes[1].title = 'thesis.tex';
  data.notes[2].title = 'Defense Slides';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);

  assert.equal(store.state.files.n1.path, 'Classical-Mechanics.tex');
  assert.equal(fs.existsSync(path.join(folder, 'Classical-Mechanics.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'Untitled-note.tex')), false, 'old Untitled-note.tex removed after verified commit');
  assert.equal(unwrapManagedNoteTex(fs.readFileSync(path.join(folder, 'Classical-Mechanics.tex'), 'utf8')).source, 'Initial physics body.');

  // Render & Beamer renamed on disk even though full-document .tex bytes had identical hash!
  assert.equal(store.state.files.r1.path, 'thesis.tex');
  assert.equal(fs.existsSync(path.join(folder, 'thesis.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'main.tex')), false);
  assert.equal(store.state.files.b1.path, 'Defense-Slides.tex');
  assert.equal(fs.existsSync(path.join(folder, 'Defense-Slides.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'Untitled-presentation.tex')), false);

  // Markdown-imported note stays at imported-notes/lectures/week1.tex on body edit without title rename
  data.notes[3].source = 'Updated markdown body.';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.md1.path, 'imported-notes/lectures/week1.tex');

  // Explicit title rename on Markdown-imported note keeps imported-notes/lectures/ directory prefix
  data.notes[3].title = 'Week 1 Measure Theory';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.md1.path, 'imported-notes/lectures/Week-1-Measure-Theory.tex');
  assert.equal(fs.existsSync(path.join(folder, 'imported-notes', 'lectures', 'Week-1-Measure-Theory.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'imported-notes', 'lectures', 'week1.tex')), false);

  // 3. Same-note case-only rename ("Classical Mechanics" -> "classical mechanics") without spurious -1 suffix!
  data.notes[0].title = 'classical mechanics';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.n1.path, 'classical-mechanics.tex');
  const rootNames = fs.readdirSync(folder);
  assert.ok(rootNames.includes('classical-mechanics.tex'), `expected exact casing classical-mechanics.tex in ${JSON.stringify(rootNames)}`);
  assert.ok(!rootNames.includes('classical-mechanics-1.tex'), 'case-only rename must never produce -1 suffix');

  // 4. Collision sibling stays stable at -1.tex on body edits (no -2, -3 churn!)
  data.notes.push({id: 'n2', title: 'classical mechanics', source: 'Duplicate title note.', preamble: '', updatedAt: '2026-12-29T00:00:00.000Z'});
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.n2.path, 'classical-mechanics-1.tex');
  data.notes[4].source = 'Duplicate title note edited.';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.n2.path, 'classical-mechanics-1.tex', 'collided note must not churn to -2 on body edit');

  // 5. Note with titleSize: 'none' still renames on disk even when rendered bytes are unchanged
  data.notes.push({id: 'n3', title: 'Hidden Header Old', source: 'Body.', preamble: '', pdfSettings: {paper: 'letter', fontSize: 11, lineSpacing: 1.2, orientation: 'portrait', margins: {top: 25, right: 25, bottom: 25, left: 25}, titleSize: 'none'}, updatedAt: '2026-12-29T00:00:00.000Z'});
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.n3.path, 'Hidden-Header-Old.tex');
  data.notes[5].title = 'Hidden Header New';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.equal(store.state.files.n3.path, 'Hidden-Header-New.tex');
  assert.equal(fs.existsSync(path.join(folder, 'Hidden-Header-New.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'Hidden-Header-Old.tex')), false);

  // 6. Unmanaged external file is NEVER renamed or modified on title change
  const extFile = path.join(folder, 'UserOwned.tex');
  fs.writeFileSync(extFile, 'External original content.');
  const reloaded = JSON.parse(store.reload(store.token).raw);
  const extNote = reloaded.notes.find(n => n.title === 'UserOwned');
  assert.ok(extNote);
  assert.equal(store.state.files[extNote.id].managed, false);
  extNote.title = 'Renamed In UI Only';
  assert.equal(store.save(JSON.stringify(reloaded), store.token), true, store.lastError);
  assert.equal(store.state.files[extNote.id].managed, false);
  assert.equal(store.state.files[extNote.id].path, 'UserOwned.tex');
  assert.equal(fs.readFileSync(extFile, 'utf8'), 'External original content.');

  // 7. Reloading vault after renames produces zero duplicate notes & deletionPlan succeeds cleanly
  const afterReload = JSON.parse(store.reload(store.token).raw);
  assert.equal(afterReload.notes.length, reloaded.notes.length, 'reload must not duplicate any renamed note');
  const delPlan = store.deletionPlan(store.token);
  assert.equal(delPlan.managedNoteFiles, 6);
  assert.equal(delPlan.preservedOriginalFiles, 1);
});

test('95.1b (Item 1 — Option A): Legacy pre-renamed note stuck at Untitled-note.tex self-heals on edit, and pre-commit/locked-unlink failures stay crash-safe', t => {
  const {folder, store} = makeTempVault(t, 'axioma-v95-item1b-');

  // Seed initial vault with Untitled-note.tex and an unrelated note
  const initial = {
    schemaVersion: 1,
    activeId: 'n1',
    settings: {fontSize: 21, preamble: ''},
    notes: [
      {id: 'n1', title: 'Untitled note', source: 'Draft body.', preamble: '', updatedAt: '2026-12-29T00:00:00.000Z'},
      {id: 'n2', title: 'Unrelated Note', source: 'Stay untouched.', preamble: '', updatedAt: '2026-12-29T00:00:00.000Z'},
    ],
  };
  assert.equal(store.save(JSON.stringify(initial), store.token), true, store.lastError);

  // Simulate a pre-v1.22.1 vault where n1.title was ALREADY changed to "Topology" in state.json while file stayed Untitled-note.tex
  const stateFile = path.join(folder, '.axiom', 'state.json');
  const rawState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  rawState.data.notes[0].title = 'Topology';
  fs.writeFileSync(stateFile, JSON.stringify(rawState));
  const reopened = JSON.parse(store.reload(store.token).raw);
  assert.equal(store.state.files.n1.path, 'Untitled-note.tex');
  assert.equal(reopened.notes[0].title, 'Topology');

  // Editing n1 self-heals Untitled-note.tex -> Topology.tex while leaving Unrelated-Note.tex untouched!
  const unrelatedMtime = fs.statSync(path.join(folder, 'Unrelated-Note.tex')).mtimeMs;
  reopened.notes[0].source = 'Draft body with open sets.';
  assert.equal(store.save(JSON.stringify(reopened), store.token), true, store.lastError);
  assert.equal(store.state.files.n1.path, 'Topology.tex');
  assert.equal(fs.existsSync(path.join(folder, 'Topology.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'Untitled-note.tex')), false);
  assert.equal(fs.statSync(path.join(folder, 'Unrelated-Note.tex')).mtimeMs, unrelatedMtime, 'unrelated note must not be rewritten');

  // Pre-commit state.json failure leaves old Topology.tex intact and cleans up newly written rename target
  const origRename = fs.renameSync;
  reopened.notes[0].title = 'Algebraic Topology';
  fs.renameSync = function(from, to) {
    if (to === stateFile) throw new Error('Simulated metadata failure');
    return origRename.call(this, from, to);
  };
  try {
    assert.equal(store.save(JSON.stringify(reopened), store.token), false);
  } finally {
    fs.renameSync = origRename;
  }
  assert.equal(fs.existsSync(path.join(folder, 'Topology.tex')), true, 'old managed .tex preserved on pre-commit failure');
  assert.equal(fs.existsSync(path.join(folder, 'Algebraic-Topology.tex')), false, 'newly written rename target rolled back on pre-commit failure');
  assert.equal(store.state.files.n1.path, 'Topology.tex');

  // Post-commit locked unlink fallback (EBUSY on old file) keeps commit valid and prevents duplicate scan import on reload
  const origUnlink = fs.unlinkSync;
  const lockedPath = path.join(folder, 'Topology.tex').toLowerCase();
  fs.unlinkSync = function(target) {
    if (String(target).toLowerCase().endsWith('topology.tex') && String(target).toLowerCase().includes(lockedPath.slice(-16))) {
      const err = new Error('EBUSY locked by viewer');
      err.code = 'EBUSY';
      throw err;
    }
    return origUnlink.call(this, target);
  };
  try {
    assert.equal(store.save(JSON.stringify(reopened), store.token), true, store.lastError);
  } finally {
    fs.unlinkSync = origUnlink;
  }
  assert.equal(store.state.files.n1.path, 'Algebraic-Topology.tex');
  assert.equal(fs.existsSync(path.join(folder, 'Algebraic-Topology.tex')), true);
  assert.equal(fs.existsSync(path.join(folder, 'Topology.tex')), true, 'simulated locked old file remained on disk');
  assert.ok(store.state.ignored.includes('Topology.tex'), 'locked old file recorded in ignored');
  assert.ok(store.state.retiredManaged?.['Topology.tex'], 'locked old file recorded in retiredManaged');
  const afterLockedReload = JSON.parse(store.reload(store.token).raw);
  assert.equal(afterLockedReload.notes.length, 2, 'reload must not duplicate locked old .tex file');
});

// ============================================================================
// 95.2 (Item 2 — Option A): Figure Studio Layer Merging
// ============================================================================

test('95.2 (Item 2): mergeDrawingLayerDown & mergeVisibleDrawingLayers preserve Z-order, groups, hidden layers, opacity reconciliation, and eraser/fill safety guards', () => {
  // Interleaved items across 3 layers: [L1_a, L2_x, L1_b, L3_p, L2_y]
  let project = normalizeDrawingProject({
    width: 600,
    height: 400,
    layers: [
      {id: 'l1', name: 'Base', visible: true, locked: false},
      {id: 'l2', name: 'Overlay', visible: true, locked: false},
      {id: 'l3', name: 'Hidden Notes', visible: false, locked: false},
    ],
    activeLayerId: 'l2',
    items: [
      {id: 'l1-a', type: 'rectangle', layerId: 'l1', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 80, y2: 80},
      {id: 'l2-x', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 2, groupId: 'g-l2', x1: 20, y1: 20, x2: 120, y2: 20},
      {id: 'l1-b', type: 'ellipse', layerId: 'l1', color: '#111827', thickness: 2, x1: 30, y1: 30, x2: 90, y2: 90},
      {id: 'l3-p', type: 'line', layerId: 'l3', color: '#15803d', thickness: 2, x1: 50, y1: 50, x2: 150, y2: 50},
      {id: 'l2-y', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 2, groupId: 'g-l2', x1: 20, y1: 40, x2: 120, y2: 40},
    ],
  });

  // Merge Down l2 -> l1 preserves exact visual paint order [l1-a, l1-b, l2-x, l2-y] and keeps g-l2 & hidden l3 intact!
  const beforeOrder = orderedDrawingItems(project).map(i => i.id);
  const merged = mergeDrawingLayerDown(project, 'l2');
  assert.deepEqual(merged.layers.map(l => l.id), ['l1', 'l3']);
  assert.equal(merged.activeLayerId, 'l1');
  assert.deepEqual(orderedDrawingItems(merged).map(i => i.id), beforeOrder, 'interleaved items must keep exact visual Z-order after merge');
  assert.deepEqual(merged.items.filter(i => i.layerId === 'l1').map(i => i.id), ['l1-a', 'l1-b', 'l2-x', 'l2-y']);
  assert.equal(merged.items.find(i => i.id === 'l2-x').groupId, 'g-l2');
  assert.equal(merged.items.find(i => i.id === 'l2-y').groupId, 'g-l2');
  assert.equal(merged.items.find(i => i.id === 'l3-p').layerId, 'l3', 'hidden layer untouched');

  // Guard checks on Merge Down
  assert.throws(() => mergeDrawingLayerDown(project, 'l1'), /bottom layer/i);
  assert.throws(() => mergeDrawingLayerDown(project, 'l3'), /Show both layers/i);
  assert.throws(() => mergeDrawingLayerDown(updateDrawingLayer(project, 'l1', {locked: true}), 'l2'), /Unlock both layers/i);
  assert.throws(() => mergeDrawingLayerDown(updateDrawingLayer(project, 'l2', {locked: true}), 'l2'), /Unlock both layers/i);

  // Merge Visible merges all visible layers (l1, l2, l4) while leaving hidden l3 untouched!
  const fourLayers = createDrawingLayer(project, {name: 'Top Visible', id: () => 'l4'});
  fourLayers.items.push({id: 'l4-z', type: 'line', layerId: 'l4', color: '#dc2626', thickness: 2, x1: 60, y1: 60, x2: 160, y2: 60});
  const mergedVis = mergeVisibleDrawingLayers(fourLayers);
  assert.deepEqual(mergedVis.layers.map(l => l.id), ['l1', 'l3']);
  assert.equal(mergedVis.activeLayerId, 'l1');
  assert.deepEqual(mergedVis.items.filter(i => i.layerId === 'l1').map(i => i.id), ['l1-a', 'l1-b', 'l2-x', 'l2-y', 'l4-z']);
  assert.equal(mergedVis.items.find(i => i.id === 'l3-p').layerId, 'l3');
  assert.throws(() => mergeVisibleDrawingLayers(mergedVis), /at least two visible layers/i);
  assert.throws(() => mergeVisibleDrawingLayers(updateDrawingLayer(fourLayers, 'l4', {locked: true})), /Unlock all visible layers/i);

  // Eraser & Flood-Fill Safety Guard (Option A)
  const lowerEraserOk = normalizeDrawingProject({
    width: 400, height: 300,
    layers: [{id: 'l1', name: 'Lower', visible: true, locked: false}, {id: 'l2', name: 'Upper', visible: true, locked: false}],
    activeLayerId: 'l2',
    items: [
      {id: 'a', type: 'rectangle', layerId: 'l1', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 100, y2: 100},
      {id: 'e1', type: 'eraser', layerId: 'l1', color: '#000000', thickness: 8, points: [{x: 20, y: 20}, {x: 60, y: 60}]},
      // Dead leading eraser on upper layer is stripped cleanly!
      {id: 'e-noop', type: 'eraser', layerId: 'l2', color: '#000000', thickness: 8, points: [{x: 1, y: 1}, {x: 5, y: 5}]},
      {id: 'b', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 2, x1: 10, y1: 10, x2: 90, y2: 90},
    ],
  });
  const okMerged = mergeDrawingLayerDown(lowerEraserOk, 'l2');
  assert.deepEqual(okMerged.items.map(i => i.id), ['a', 'e1', 'b'], 'lower eraser kept and dead leading upper eraser stripped');

  const upperActiveEraser = normalizeDrawingProject({
    ...lowerEraserOk,
    items: [
      {id: 'a', type: 'rectangle', layerId: 'l1', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 100, y2: 100},
      {id: 'b', type: 'rectangle', layerId: 'l2', color: '#dc2626', thickness: 2, x1: 20, y1: 20, x2: 90, y2: 90},
      {id: 'e2', type: 'eraser', layerId: 'l2', color: '#000000', thickness: 8, points: [{x: 30, y: 30}, {x: 70, y: 70}]},
    ],
  });
  assert.throws(() => mergeDrawingLayerDown(upperActiveEraser, 'l2'), /eraser strokes or cutouts/i);

  // Upper active eraser onto an EMPTY lower layer is lossless and succeeds!
  const emptyLower = normalizeDrawingProject({
    ...upperActiveEraser,
    items: upperActiveEraser.items.filter(i => i.layerId === 'l2'),
  });
  assert.equal(mergeDrawingLayerDown(emptyLower, 'l2').items.length, 2);

  // Upper flood fill onto non-empty lower layer refused cleanly
  const upperFill = normalizeDrawingProject({
    ...lowerEraserOk,
    items: [
      {id: 'a', type: 'rectangle', layerId: 'l1', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 100, y2: 100},
      {id: 'f2', type: 'fill', layerId: 'l2', color: '#2563eb', thickness: 2, x: 50, y: 50},
    ],
  });
  assert.throws(() => mergeDrawingLayerDown(upperFill, 'l2'), /flood fill/i);

  // Opacity reconciliation on merge: matching opacities preserved on layer; differing opacities baked & clamped >= 0.05!
  const sameOp = normalizeDrawingProject({
    width: 400, height: 300,
    layers: [
      {id: 'l1', name: 'L1', visible: true, locked: false, opacity: 0.6},
      {id: 'l2', name: 'L2', visible: true, locked: false, opacity: 0.6},
    ],
    activeLayerId: 'l2',
    items: [
      {id: 'a', type: 'line', layerId: 'l1', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 50, y2: 50},
      {id: 'b', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 2, x1: 20, y1: 20, x2: 60, y2: 60},
    ],
  });
  const mergedSameOp = mergeDrawingLayerDown(sameOp, 'l2');
  assert.equal(mergedSameOp.layers[0].opacity, 0.6);
  assert.equal(mergedSameOp.items[0].opacity, undefined);
  assert.equal(mergedSameOp.items[1].opacity, undefined);

  const diffOp = normalizeDrawingProject({
    width: 400, height: 300,
    layers: [
      {id: 'l1', name: 'L1', visible: true, locked: false},
      {id: 'l2', name: 'L2', visible: true, locked: false, opacity: 0.4},
    ],
    activeLayerId: 'l2',
    items: [
      {id: 'a', type: 'line', layerId: 'l1', color: '#111827', thickness: 2, x1: 10, y1: 10, x2: 50, y2: 50},
      {id: 'b', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 2, x1: 20, y1: 20, x2: 60, y2: 60},
      {id: 'c', type: 'line', layerId: 'l2', color: '#64748b', thickness: 1, opacity: 0.1, x1: 30, y1: 30, x2: 70, y2: 70},
    ],
  });
  const mergedDiffOp = mergeDrawingLayerDown(diffOp, 'l2');
  assert.equal(mergedDiffOp.layers[0].opacity, undefined, 'target layer resets to 100% when baking differing opacities');
  assert.equal(mergedDiffOp.items.find(i => i.id === 'a').opacity, undefined);
  assert.equal(mergedDiffOp.items.find(i => i.id === 'b').opacity, 0.4);
  assert.equal(mergedDiffOp.items.find(i => i.id === 'c').opacity, 0.05, '0.1 * 0.4 = 0.04 clamped safely to min 0.05');
});

// ============================================================================
// 95.3 (Item 3 — Option A): Figure Studio Layer-Wide Opacity (Schema, Render,
// Export Parity Across Canvas/PNG/SVG/PDF/TikZ, and UI Integration)
// ============================================================================

test('95.3a (Item 3): layer.opacity normalizes idempotently, passes strict backup & PNG chunk round-trips, composites isolated on Canvas, and achieves SVG/PDF/TikZ parity', async () => {
  const proj = normalizeDrawingProject({
    name: 'Layered Diagram',
    width: 320,
    height: 220,
    layers: [
      {id: 'l1', name: 'Base', visible: true, locked: false, opacity: 0.9999},
      {id: 'l2', name: 'Sketch', visible: true, locked: false, opacity: 0.45},
    ],
    activeLayerId: 'l2',
    items: [
      {id: 's1', type: 'rectangle', layerId: 'l1', color: '#111827', thickness: 2, x1: 20, y1: 20, x2: 120, y2: 120},
      {id: 's2', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 4, x1: 40, y1: 40, x2: 180, y2: 140},
      {id: 's3', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 4, x1: 40, y1: 140, x2: 180, y2: 40},
    ],
  });

  // 0.9999 rounds to 1 and is elided (zero diff with legacy projects!)
  assert.equal(Object.hasOwn(proj.layers[0], 'opacity'), false);
  assert.equal(proj.layers[1].opacity, 0.45);
  assert.deepEqual(normalizeDrawingProject(proj), proj);

  // Invalid layer opacities rejected strictly
  assert.throws(() => normalizeDrawingProject({...proj, layers: [{id: 'l1', name: 'Bad', visible: true, locked: false, opacity: 0}]}), /invalid layer opacity/i);
  assert.throws(() => normalizeDrawingProject({...proj, layers: [{id: 'l1', name: 'Bad', visible: true, locked: false, opacity: 1.5}]}), /invalid layer opacity/i);
  assert.throws(() => updateDrawingLayer(proj, 'l2', {opacity: NaN}), /invalid layer opacity/i);

  // duplicateDrawingLayer preserves layer opacity
  const dup = duplicateDrawingLayer(proj, 'l2');
  assert.equal(dup.layers.find(l => l.name === 'Sketch copy').opacity, 0.45);

  // Strict backup merge & PNG embedded chunk round-trip preserve layer.opacity losslessly
  const mergedBackups = mergeDrawingBackups([], [{id: 'd-layer-op', project: proj}]);
  assert.equal(mergedBackups[0].project.layers[1].opacity, 0.45);
  const embeddedPng = embedPngDrawingProject(PNG_1X1, proj, {drawingId: 'd-layer-op'});
  const unpacked = readPngDrawingProject(embeddedPng);
  assert.equal(unpacked.project.layers[1].opacity, 0.45);

  // Canvas isolated layer compositing: even a SINGLE translucent layer routes through scratch canvas and composites ONCE at globalAlpha = 0.45!
  const singleTranslucent = normalizeDrawingProject({
    width: 320, height: 220,
    layers: [{id: 'l2', name: 'Sketch', visible: true, locked: false, opacity: 0.45}],
    activeLayerId: 'l2',
    items: [
      {id: 's2', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 4, x1: 40, y1: 40, x2: 180, y2: 140},
      {id: 's3', type: 'line', layerId: 'l2', color: '#2563eb', thickness: 4, x1: 40, y1: 140, x2: 180, y2: 40},
    ],
  });
  const outSurface = makeRecordingCanvas(320, 220);
  const scratchCreated = [];
  renderDrawing(outSurface.ctx, singleTranslucent, {
    createCanvas: (w, h) => { const s = makeRecordingCanvas(w, h); scratchCreated.push(s); return s.canvas; },
  });
  assert.equal(scratchCreated.length, 1, 'single translucent layer must use isolated scratch canvas (no overlap double-darkening)');
  assert.equal(scratchCreated[0].draws.filter(d => d.op === 'stroke' && d.alpha === 1).length, 2, 'both strokes painted at 100% inside isolated scratch layer');
  assert.ok(outSurface.draws.some(d => d.op === 'drawImage' && Math.abs(d.alpha - 0.45) < 1e-6), 'scratch layer composited once onto main canvas at globalAlpha=0.45');

  // Vector SVG export emits isolated group <g opacity="0.45"> for translucent layer and clean <g> for 100% layer
  const svgOut = await exportDrawing(proj, {format: 'svg', crop: false, createCanvas: (w, h) => makeRecordingCanvas(w, h).canvas});
  const svgText = new TextDecoder().decode(svgOut.bytes);
  assert.match(svgText, /<g><title>Base<\/title>/, 'opaque layer emits clean <g> without redundant opacity');
  assert.match(svgText, /<g opacity="0\.45"><title>Sketch<\/title>/, 'translucent layer emits isolated <g opacity="0.45">');

  // Vector PDF export emits isolated transparency group (I=true) + ExtGState with ca === CA === 0.45
  const {PDFDocument, PDFDict, PDFName, PDFRawStream, PDFBool} = await import('../app/src/main/assets/vendor/pdf-lib.mjs');
  const pdfOut = await exportDrawing(proj, {format: 'pdf', crop: false, createCanvas: (w, h) => makeRecordingCanvas(w, h).canvas});
  const loadedPdf = await PDFDocument.load(pdfOut.bytes);
  const pdfAlphas = new Set();
  let hasIsolatedTransparencyGroup = false;
  for (const [, obj] of loadedPdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('ExtGState')) {
      const ca = obj.get(PDFName.of('ca'))?.asNumber?.();
      const CA = obj.get(PDFName.of('CA'))?.asNumber?.();
      assert.equal(ca, CA, 'PDF layer ExtGState ca must equal CA');
      if (typeof ca === 'number') pdfAlphas.add(ca);
    }
    if (obj instanceof PDFRawStream) {
      const group = obj.dict?.get(PDFName.of('Group'));
      if (group instanceof PDFDict && group.get(PDFName.of('S')) === PDFName.of('Transparency') && group.get(PDFName.of('I')) === PDFBool.True) {
        hasIsolatedTransparencyGroup = true;
      }
    }
  }
  assert.ok(hasIsolatedTransparencyGroup, 'PDF translucent layer uses isolated Transparency Group (/S /Transparency /I true)');
  assert.ok(pdfAlphas.has(0.45), 'PDF emits layer alpha 0.45');

  // TikZ export wraps translucent layer in \begin{scope}[opacity=0.45, transparency group] and keeps opaque layers clean
  const tikz = exportDrawingTikZ(proj, {crop: false});
  assert.match(tikz.code, /\\begin\{scope\}\[opacity=0\.45, transparency group\]/, 'TikZ emits isolated transparency group scope for translucent layer');
  const opaqueOnly = normalizeDrawingProject({
    width: 320, height: 220,
    items: [{id: 's1', type: 'rectangle', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 20, y1: 20, x2: 120, y2: 120}],
  });
  assert.doesNotMatch(exportDrawingTikZ(opaqueOnly, {crop: false}).code, /transparency group|opacity=/, 'opaque layer keeps zero-diff TikZ output');
});

test('95.3b (Item 2 + Item 3 UI): Always-visible synced Layer opacity sliders, locked reference dimming, Merge Down / Merge Visible UI, Undo & open Math Editor safety', async () => {
  const {doc, makeEl} = makeFigureDom();
  const root = makeEl('div');
  doc.body.append(root);
  const initial = normalizeDrawingProject({
    width: 800,
    height: 600,
    layers: [
      {id: 'l1', name: 'Reference', visible: true, locked: true},
      {id: 'l2', name: 'Annotations', visible: true, locked: false},
    ],
    activeLayerId: 'l2',
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'l1', color: '#111827', thickness: 2, x1: 40, y1: 40, x2: 160, y2: 140},
      {id: 'm1', type: 'math', layerId: 'l2', latex: 'x^2', x: 200, y: 120, width: 80, height: 30, baseline: 6, fontSize: 22, color: '#2563eb', align: 'left', anchor: 'top'},
    ],
  });
  const panel = createDrawingPanel({root, project: initial, mathRenderer: makeFakeMathRenderer(), onChange: () => true});
  try {
    const q = sel => root.querySelector(sel);
    const overlay = q('[data-dp="overlay"]');

    // 1. Opacity control stays visible even on select (no selection), eraser, and fill tools!
    for (const slot of ['select', 'eraser', 'fill']) {
      q(`[data-dp-slot="${slot}"]`).click();
      assert.equal(q('[data-dp="opacity-wrap"]').hidden, false, `Layer opacity stays visible on ${slot} tool`);
    }

    // 2. Dimming a LOCKED reference layer works cleanly and syncs both sliders + layer list badge
    const selectLayer = id => {
      const btn = root.querySelectorAll('[data-layer-action="select"]').find(b => b.dataset.layerId === id);
      assert.ok(btn, `layer select button ${id} found`);
      btn.click();
    };
    selectLayer('l1');
    q('[data-dp="layer-opacity"]').value = '35';
    q('[data-dp="layer-opacity"]').dispatchEvent({type: 'input'});
    assert.equal(q('[data-dp="opacity"]').value, '35', 'Row 2 slider stays live-synced with Layers popover slider');
    assert.equal(q('[data-dp="opacity-label"]').value, '35%');
    q('[data-dp="layer-opacity"]').dispatchEvent({type: 'change'});
    assert.equal(panel.getProject().layers[0].opacity, 0.35, 'locked reference layer can be dimmed cleanly');
    assert.match(root.querySelectorAll('[data-layer-action="select"]').find(b => b.dataset.layerId === 'l1').textContent, /35%/);

    // 3. Switching back to l2 restores slider to 100% and drawing a new line does NOT stamp item.opacity
    selectLayer('l2');
    assert.equal(q('[data-dp="opacity"]').value, '100');
    q('[data-dp="opacity"]').value = '70';
    q('[data-dp="opacity"]').dispatchEvent({type: 'input'});
    q('[data-dp="opacity"]').dispatchEvent({type: 'change'});
    assert.equal(panel.getProject().layers[1].opacity, 0.7);
    q('[data-dp-slot="line"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 50, clientY: 50});
    overlay.dispatchEvent({type: 'pointermove', button: 0, isPrimary: true, pointerId: 1, clientX: 150, clientY: 50});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 150, clientY: 50});
    const drawnLine = panel.getProject().items.at(-1);
    assert.equal(drawnLine.layerId, 'l2');
    assert.equal(drawnLine.opacity, undefined, 'new strokes on translucent layer must not double-stamp item.opacity');

    // 4. Escape cancels uncommitted layer opacity live preview
    q('[data-dp="opacity"]').value = '20';
    q('[data-dp="opacity"]').dispatchEvent({type: 'input'});
    assert.equal(panel.getProject().layers[1].opacity, 0.2);
    q('.drawing-panel').dispatchEvent({type: 'keydown', key: 'Escape', target: overlay});
    assert.equal(panel.getProject().layers[1].opacity, 0.7, 'Escape reverts uncommitted layer opacity preview');
    assert.equal(q('[data-dp="opacity"]').value, '70');

    // 5. Merge down disabled while l1 is locked -> unlock l1 -> open Math Editor on m1 -> Merge down -> Apply succeeds!
    assert.equal(q('[data-dp="layer-merge-down"]').disabled, true, 'Merge down disabled while lower layer locked');
    root.querySelectorAll('[data-layer-action="locked"]').find(b => b.dataset.layerId === 'l1').click();
    assert.equal(q('[data-dp="layer-merge-down"]').disabled, false, 'Merge down enabled once both layers unlocked');

    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 220, clientY: 130});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 220, clientY: 130});
    overlay.dispatchEvent({type: 'dblclick', clientX: 220, clientY: 130});
    assert.equal(q('[data-dp="math-wrap"]').hidden, false);
    q('[data-dp="math-latex"]').value = 'E = mc^2';

    q('[data-dp="layer-merge-down"]').click();
    assert.equal(panel.getProject().layers.length, 1, 'Merge down combined l2 into l1');
    assert.equal(panel.getProject().activeLayerId, 'l1');

    // Clicking Apply on the open Math Editor succeeds cleanly (mathDraft.layerId updated to l1!)
    q('[data-dp="math-apply"]').click();
    await new Promise(r => setTimeout(r, 25));
    const updatedMath = panel.getProject().items.find(i => i.id === 'm1');
    assert.equal(updatedMath.layerId, 'l1');
    assert.equal(updatedMath.latex, 'E = mc^2');

    // Undo restores math edit, then second Undo restores both original layers!
    q('[data-dp="undo"]').click();
    q('[data-dp="undo"]').click();
    assert.equal(panel.getProject().layers.length, 2, 'Undo restores both layers atomically after merge');
  } finally {
    panel.destroy();
  }
});

// ============================================================================
// 95.4 (Item 4 — Option A): Minimalist Rounded-Rectangle PDF View-Mode Icons
// ============================================================================

test('95.4 (Item 4): PDF_VIEW_MODE_ICONS renders minimalist theme-native horizontal (Fit Width) and vertical (Fit Page) solid rounded rectangles', () => {
  const contSvg = PDF_VIEW_MODE_ICONS['continuous-width'];
  const singleSvg = PDF_VIEW_MODE_ICONS['single-page'];

  for (const [name, svg] of Object.entries(PDF_VIEW_MODE_ICONS)) {
    assert.match(svg, /^<svg\b[^>]*viewBox="0 0 16 16"[^>]*fill="currentColor"[^>]*aria-hidden="true">/, `${name} uses clean 16x16 fill=currentColor SVG`);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,8}/i, `${name} contains zero hardcoded hex colors`);
    assert.equal((svg.match(/<rect\b/g) || []).length, 1, `${name} contains a single minimalist rounded rectangle`);
    assert.equal((svg.match(/<(?:line|path|circle|polygon)\b/g) || []).length, 0, `${name} omits cluttered lines/brackets`);
  }

  const contRect = contSvg.match(/<rect[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"[^>]*rx="([\d.]+)"/);
  const singleRect = singleSvg.match(/<rect[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"[^>]*rx="([\d.]+)"/);
  assert.ok(contRect && singleRect, 'both icons define rounded rect geometry');
  assert.ok(Number(contRect[1]) > Number(contRect[2]), 'continuous-width icon is horizontal (width > height)');
  assert.ok(Number(singleRect[2]) > Number(singleRect[1]), 'single-page icon is vertical (height > width)');
  assert.ok(Number(contRect[3]) >= 1.5 && Number(singleRect[3]) >= 1.5, 'both icons have smooth rounded corners');
});
