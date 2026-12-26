import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  normalizeDrawingProject,
  paintDrawingItem,
  renderDrawing,
  renderDrawingExport,
} from '../app/src/main/assets/drawing-model.mjs';
import {exportDrawing} from '../app/src/main/assets/drawing-export.mjs';
import {mathLabelBounds} from '../app/src/main/assets/drawing-math-model.mjs';
import {createDrawingPanel, clearDrawingClipboard} from '../app/src/main/assets/drawing-panel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');
const readRoot = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

globalThis.DOMMatrix ??= class DOMMatrix {};

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=',
  'base64',
);

function makeRecordingCanvas(width = 640, height = 480) {
  const ops = [];
  const ctx = {
    canvas: null,
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 2, globalAlpha: 1,
    lineCap: 'round', lineJoin: 'round', font: '16px Arial', textBaseline: 'top',
    globalCompositeOperation: 'source-over', shadowColor: '', shadowBlur: 0,
    save() { ops.push({op: 'save'}); },
    restore() { ops.push({op: 'restore'}); },
    clearRect(x, y, w, h) { ops.push({op: 'clearRect', x, y, w, h}); },
    fillRect(x, y, w, h) { ops.push({op: 'fillRect', x, y, w, h}); },
    strokeRect(x, y, w, h) { ops.push({op: 'strokeRect', x, y, w, h}); },
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    bezierCurveTo() {}, arc() {}, ellipse() {}, rect() {}, clip() {},
    stroke() {}, fill() {}, setLineDash() {}, fillText() {}, setTransform() {},
    translate(x, y) { ops.push({op: 'translate', x, y}); },
    rotate(rad) { ops.push({op: 'rotate', rad}); },
    scale(sx, sy) { ops.push({op: 'scale', sx, sy}); },
    drawImage(img, x, y, w, h) { ops.push({op: 'drawImage', img, x, y, w, h}); },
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
  return {canvas, ctx, ops};
}

function makeRichDom({innerWidth = 1024, innerHeight = 720, createImageBitmap = null, ImageClass = null} = {}) {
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
      focus() { doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
      getBoundingClientRect() {
        return el._rect || {left: 100, top: 100, right: 100 + el.offsetWidth, bottom: 100 + el.offsetHeight, width: el.offsetWidth, height: el.offsetHeight};
      },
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
        return event;
      },
    };

    for (const [k, v] of Object.entries(attrs)) {
      if (v === true) {
        if (k === 'checked') el.checked = true;
        else if (k === 'hidden') el.hidden = true;
        else if (k === 'disabled') el.disabled = true;
        else if (k === 'selected') el._selected = true;
        else el.setAttribute(k, '');
      } else {
        el.setAttribute(k, v);
      }
    }

    if (el.tagName === 'CANVAS') {
      const mock = makeRecordingCanvas(960, 640);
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
  class DefaultMockImage {
    constructor() { this.src = ''; this.width = 64; this.height = 48; }
    decode() { return Promise.resolve(); }
  }
  win = {
    innerWidth, innerHeight,
    devicePixelRatio: 1,
    navigator: {clipboard: {writes: [], writeText(t) { this.writes.push(t); return Promise.resolve(); }}},
    requestAnimationFrame: cb => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    btoa: globalThis.btoa,
    confirm: () => true,
    matchMedia: () => ({matches: false}),
    Image: ImageClass || DefaultMockImage,
    ...(createImageBitmap ? {createImageBitmap} : {}),
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      if (opts && typeof opts === 'object' && opts.signal) {
        opts.signal.addEventListener?.('abort', () => win.removeEventListener(type, fn));
      }
    },
    removeEventListener(type, fn) {
      if (winListeners.has(type)) winListeners.set(type, winListeners.get(type).filter(x => x !== fn));
    },
    dispatchEvent(ev) {
      const event = {preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stopped = true; }, ...ev};
      for (const fn of [...(winListeners.get(event.type) || [])]) fn(event);
      return event;
    },
  };
  doc = {
    hidden: false,
    defaultView: win,
    activeElement: null,
    createElement: tag => makeEl(tag),
    createDocumentFragment() {
      const frag = {isFragment: true, childNodes: [], append(...nodes) { for (const n of nodes) if (n) this.childNodes.push(n); }};
      return frag;
    },
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
      if (opts && typeof opts === 'object' && opts.signal) {
        opts.signal.addEventListener?.('abort', () => doc.removeEventListener(type, fn));
      }
    },
    removeEventListener(type, fn) {
      if (docListeners.has(type)) docListeners.set(type, docListeners.get(type).filter(x => x !== fn));
    },
    dispatchEvent(ev) {
      const event = {preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stopped = true; }, ...ev};
      for (const fn of [...(docListeners.get(event.type) || [])]) fn(event);
      return event;
    },
  };
  doc.documentElement = makeEl('html');
  doc.body = makeEl('body');
  doc.documentElement.append(doc.body);
  doc.activeElement = doc.body;
  win.document = doc;
  return {doc, win, makeEl, winListeners, docListeners};
}

// ============================================================================
// 75.1 (#31) — Workspace lifecycle, popover cleanup, drag-drop, backup & reader
// ============================================================================

test('75.1 (#31): workspace.mjs & app.mjs harden openVaultPDF, setType media buffers, #layout-menu dismissal/positioning, drag-drop liveness, Settings backup, reading size & popover cleanup', () => {
  const ws = readAsset('workspace.mjs');
  const app = readAsset('app.mjs');
  const beamerWs = readAsset('beamer-workspace.mjs');

  // 31a: openVaultPDF checks token, opened, panes.includes(pane), and pane.controller on both branches
  const openVaultPdfIdx = ws.indexOf('async function openVaultPDF(');
  assert.ok(openVaultPdfIdx !== -1, 'openVaultPDF exists');
  const openVaultPdfBody = ws.slice(openVaultPdfIdx, openVaultPdfIdx + 1200);
  assert.match(openVaultPdfBody, /const token=store\.info\.token;/, 'openVaultPDF captures vault token upfront');
  assert.match(openVaultPdfBody, /const opened=await openPDFFile\(file,pane,\{prepared:true\}\);\s*if\(!opened\|\|token!==store\.info\.token\|\|!panes\.includes\(pane\)\)return null;/, '!pane branch checks opened + token + pane liveness');
  assert.match(openVaultPdfBody, /else if\(!pane\.pdfFile\)\{[\s\S]*const controller=pane\.controller,file=await pdfWorkspace\.read\(id\);[\s\S]*if\(token!==store\.info\.token\|\|!panes\.includes\(pane\)\|\|pane\.controller!==controller\)return null;[\s\S]*const opened=await openPDFFile\(file,pane,\{prepared:true\}\);\s*if\(!opened\|\|token!==store\.info\.token\|\|!panes\.includes\(pane\)\)return null;/, 'existing pane branch checks controller/token/liveness and delegates to openPDFFile');

  // 31b: setVisible(false) closes Top-Layer header popovers (and Beamer forwards setVisible into app.mjs)
  assert.match(app, /function setVisible\(value\)\{[\s\S]{0,600}if\(!visible\)\{[\s\S]{0,600}closeHeaderPopovers\(\);/, 'app.mjs setVisible(false) calls closeHeaderPopovers()');
  assert.match(beamerWs, /setVisible\(value\)\{viewVisible=!!value;editor\.setVisible\(viewVisible\);/, 'beamer-workspace.mjs forwards setVisible into frame editor');

  // 31c: #layout-menu dynamic positioning + outside pointerdown dismissal + Focus mode topbar contract preserved
  assert.match(ws, /function positionLayoutMenu\(\)/, 'workspace.mjs defines positionLayoutMenu()');
  assert.match(ws, /--workspace-menu-top/, 'positionLayoutMenu sets --workspace-menu-top CSS custom property');
  assert.match(ws, /if\(focusMode&&\$\('layout-menu'\)\.hidden\)scheduleHideFocusTopbar\(\)/, 'v70:600 Focus mode contract preserved verbatim');
  assert.match(ws, /document\.addEventListener\('pointerdown',[\s\S]{0,360}layout-menu[\s\S]{0,360}if\(focusMode\)scheduleHideFocusTopbar\(\)/, 'outside pointerdown dismisses #layout-menu and releases Focus mode topbar');
  assert.match(ws, /window\.addEventListener\('resize',[\s\S]{0,180}positionLayoutMenu\(\)/, 'window resize updates #layout-menu top offset when open');

  // 31d: setType frees pdfFile/imageFile ONLY when switching away, preserving addPane Duplicate Pane flow
  assert.match(ws, /function setType\(pane,type\)\{[\s\S]{0,160}destroyContents\(pane\);\s*if\(type!=='local-pdf'\)\{pane\.pdfFile=null;pane\.pdfOpenRequest=null;\}\s*if\(type!=='local-image'\)\{pane\.imageFile=null;pane\.imageOpenRequest=null;\}/, 'setType frees stale media buffers when switching away');
  assert.match(ws, /if\(type==='local-pdf'&&pdfFile\)pane\.pdfFile=\{\.\.\.pdfFile\};/, 'addPane Duplicate Pane pdfFile handoff stays intact');

  // 31e: Drag-drop PDF & Image loops check vault token & targetImagePane liveness across await file.arrayBuffer()
  const dropIdx = ws.indexOf("document.addEventListener('drop'");
  assert.ok(dropIdx !== -1, 'drop handler exists');
  const dropBody = ws.slice(dropIdx, dropIdx + 3600);
  assert.match(dropBody, /const token=store\.info\.token;/, 'drop handler captures vault token');
  assert.match(dropBody, /validPDFBytes\(new Uint8Array\(await file\.arrayBuffer\(\)\)\);if\(token!==store\.info\.token\)\{toast\('The vault changed while reading the dropped PDF\./, 'PDF drop loop checks vault token after arrayBuffer');
  assert.match(dropBody, /validLocalImageBytes\(new Uint8Array\(await file\.arrayBuffer\(\)\),file\.name\);\s*if\(token!==store\.info\.token\)\{toast\('The vault changed while reading the dropped image\./, 'Image drop loop checks vault token after arrayBuffer');
  assert.match(dropBody, /const liveTarget=targetImagePane&&panes\.includes\(targetImagePane\)&&targetImagePane\.state\.type==='local-image'\?targetImagePane:null;/, 'Image drop loop re-checks targetImagePane liveness after arrayBuffer');

  // 31f: Settings Back up all notes flushes all workspace panes, prevents re-entry, checks token/destroyed, falls back to compact JSON
  assert.match(ws, /createNotePane\([\s\S]{0,950}onFlushAll:flushAll/, 'workspace.mjs passes onFlushAll:flushAll into createNotePane');
  assert.match(app, /export function createNotePane\(\{[\s\S]{0,220}\bonFlushAll\b/, 'createNotePane accepts onFlushAll');
  const backupIdx = app.indexOf("$('export-backup').onclick=");
  assert.ok(backupIdx !== -1, 'export-backup onclick exists');
  const backupBody = app.slice(backupIdx, backupIdx + 1200);
  assert.match(backupBody, /if\(exportBackupBusy\|\|destroyed\)return;/, 'export-backup guards re-entry and destroyed state');
  assert.match(backupBody, /if\(typeof onFlushAll==='function'\)onFlushAll\(\);else flush\(\);/, 'export-backup flushes all open workspace panes');
  assert.match(backupBody, /const token=store\.info\.token;/, 'export-backup captures vault token');
  assert.match(backupBody, /if\(destroyed\|\|token!==store\.info\.token\)throw Error\(/, 'export-backup checks !destroyed and vault token after async backup');
  assert.match(backupBody, /serializeVaultBackup\(backup,\{pretty:false\}\)/, 'export-backup falls back to compact JSON serialization on oversized vaults');
  assert.match(backupBody, /finally\{exportBackupBusy=false;\}/, 'export-backup resets busy guard in finally');

  // 31g: applyReadingSize writes :root --reader and removes inline shadow from pane.body; #font-size oninput uses schedulePersist + onchange persists
  assert.match(app, /function applyReadingSize\(\)\{[\s\S]{0,260}document\.documentElement\.style\.setProperty\('--reader',size\+'px'\);[\s\S]{0,120}root\.style\.removeProperty\('--reader'\);/, 'applyReadingSize writes :root --reader and clears inline root shadow');
  assert.match(app, /\$\('font-size'\)\.oninput=\(\)=>\{[^\n]{0,240}schedulePersist\(\);\};/, '#font-size oninput uses debounced schedulePersist()');
  assert.match(app, /\$\('font-size'\)\.onchange=\(\)=>\{persist\(\);\};/, '#font-size onchange commits synchronously via persist()');
});

// ============================================================================
// 75.2 (#32) — CSS specificity & layout polish regressions
// ============================================================================

test('75.2 (#32): CSS rules restore amber spelling-issues border, dynamic .workspace-menu top offset, and Search modal close button hover washes', () => {
  const uiCraft = readAsset('ui-craft.css');
  const langCss = readAsset('language-tools.css');
  const wsCss = readAsset('workspace.css');
  const discCss = readAsset('note-discovery.css');

  // 32a: Amber #bf926a border token defined in language-tools.css and applied in ui-craft.css AFTER .formula-tools :hover reset (keeping ui-craft.css 100% hex-free!)
  assert.match(langCss, /\.formula-tools \[data-language-open\]\[data-language-state=issues\]\{[^}]*--language-issues-border:#bf926a;border-color:#bf926a/, 'language-tools.css defines --language-issues-border:#bf926a');
  const hoverResetIdx = uiCraft.indexOf('.formula-tools :is(button, .latex-extra-tools > summary):hover:not(:disabled)');
  const amberIdx = uiCraft.indexOf('button[data-language-open][data-language-state="issues"]');
  assert.ok(hoverResetIdx !== -1 && amberIdx !== -1, 'both .formula-tools hover rule and language issues rule exist');
  assert.ok(amberIdx > hoverResetIdx, 'language issues amber border rule is placed AFTER .formula-tools :hover reset');
  const amberBlock = uiCraft.slice(amberIdx, amberIdx + 360);
  assert.match(amberBlock, /button\[data-language-open\]\[data-language-state="issues"\]:hover:not\(:disabled\)/, 'amber border covers :hover state too');
  assert.match(amberBlock, /border-color:\s*var\(--language-issues-border,\s*var\(--error-ink\)\);/, 'ui-craft.css restores amber border via --language-issues-border token without hardcoded hex');

  // 32b: .workspace-menu uses var(--workspace-menu-top, 42px) while preserving z-index:70 in workspace.css
  assert.match(uiCraft, /\.workspace-menu\s*\{[\s\S]{0,220}top:\s*var\(--workspace-menu-top,\s*42px\);/, '.workspace-menu uses dynamic --workspace-menu-top with 42px fallback');
  assert.match(wsCss, /\.workspace-menu\{[^}]*z-index:70/, 'workspace.css preserves .workspace-menu z-index:70');

  // 32c: .discovery-heading>button drops background:none!important so hover/active washes paint
  assert.doesNotMatch(discCss, /\.discovery-heading>button\{[^}]*background\s*:\s*[^;}]*!important/i, 'note-discovery.css has no background:!important on .discovery-heading>button');
  assert.match(discCss, /\.note-search-dialog \.discovery-heading>button\{[^}]*background:transparent/, 'note-discovery.css uses .note-search-dialog .discovery-heading>button with background:transparent');
  assert.match(discCss, /\.note-search-dialog \.discovery-heading>button:hover\{/, 'note-discovery.css keeps hover background fallback');
});

// ============================================================================
// 75.3 (#33) — Figure Studio rotated math pivot, SVG airbrush userSpaceOnUse,
//              card drag cleanup, Space pan lifecycle, paste stale-guard & swatch safety
// ============================================================================

test('75.3a (#33): rotated math labels pivot around live mathBounds across paintDrawingItem, renderDrawing (single & multi-layer), renderDrawingExport, and captureScene', () => {
  // Stored item dimensions are intentionally stale (40x20) vs live rendered artifact (widthEm=4, heightEm=1 at fontSize=30 => 120x30)
  const mathItem = {
    id: 'm1', type: 'math', layerId: 'layer-1', latex: '\\int_0^1 f(x)\\,dx',
    x: 100, y: 100, width: 40, height: 20, baseline: 4, fontSize: 30,
    color: '#111827', align: 'left', anchor: 'top', rotation: 90,
  };
  const liveArtifact = {widthEm: 4, heightEm: 1, baselineEm: 0.2, image: {width: 120, height: 30}};
  const liveBox = mathLabelBounds(mathItem, liveArtifact);
  assert.deepEqual(liveBox, {x: 100, y: 100, width: 120, height: 30});
  const expectedCx = liveBox.x + liveBox.width / 2; // 160 (NOT stale 120!)
  const expectedCy = liveBox.y + liveBox.height / 2; // 115 (NOT stale 110!)

  const paintMath = (ctx, item) => {
    const b = mathLabelBounds(item, liveArtifact);
    ctx.drawImage(liveArtifact.image, b.x, b.y, b.width, b.height);
    return true;
  };
  const mathBounds = item => item.type === 'math' ? mathLabelBounds(item, liveArtifact) : null;

  // 1. Direct paintDrawingItem
  const r1 = makeRecordingCanvas(640, 480);
  paintDrawingItem(r1.ctx, mathItem, {paintMath, mathBounds});
  const t1 = r1.ops.find(op => op.op === 'translate' && op.x > 0);
  assert.ok(t1, 'paintDrawingItem translated to rotation pivot');
  assert.equal(t1.x, expectedCx, `paintDrawingItem pivot cx=${t1.x} matches live mathBounds (${expectedCx})`);
  assert.equal(t1.y, expectedCy, `paintDrawingItem pivot cy=${t1.y} matches live mathBounds (${expectedCy})`);

  // 2. renderDrawing (single-layer)
  const singleProject = normalizeDrawingProject({width: 640, height: 480, items: [mathItem]});
  const r2 = makeRecordingCanvas(640, 480);
  renderDrawing(r2.ctx, singleProject, {paintMath, mathBounds});
  const t2 = r2.ops.find(op => op.op === 'translate' && op.x > 0);
  assert.deepEqual({x: t2?.x, y: t2?.y}, {x: expectedCx, y: expectedCy}, 'single-layer renderDrawing pivots around live mathBounds');

  // 3. renderDrawing (multi-layer with custom createCanvas)
  const multiProject = normalizeDrawingProject({
    width: 640, height: 480,
    layers: [
      {id: 'layer-1', name: 'Layer 1', visible: true, locked: false},
      {id: 'layer-2', name: 'Layer 2', visible: true, locked: false},
    ],
    activeLayerId: 'layer-1',
    items: [
      mathItem,
      {id: 'r1', type: 'rectangle', layerId: 'layer-2', color: '#2563eb', thickness: 2, x1: 10, y1: 10, x2: 50, y2: 50},
    ],
  });
  const scratchOps = [];
  const r3 = makeRecordingCanvas(640, 480);
  renderDrawing(r3.ctx, multiProject, {
    paintMath,
    mathBounds,
    createCanvas: () => {
      const s = makeRecordingCanvas(640, 480);
      scratchOps.push(s.ops);
      return s.canvas;
    },
  });
  const allMultiTranslates = scratchOps.flat().filter(op => op.op === 'translate' && op.x > 0);
  assert.ok(allMultiTranslates.some(t => t.x === expectedCx && t.y === expectedCy), 'multi-layer renderDrawing pivots rotated math around live mathBounds');

  // 4. renderDrawingExport (crop: false, 96 DPI)
  const r4 = makeRecordingCanvas(640, 480);
  renderDrawingExport(r4.ctx, singleProject, {crop: false, dpi: 96, paintMath, mathBounds});
  const t4 = r4.ops.find(op => op.op === 'translate' && op.x > 0);
  assert.deepEqual({x: t4?.x, y: t4?.y}, {x: expectedCx, y: expectedCy}, 'renderDrawingExport pivots rotated math around live mathBounds');

  // 5. drawing-export.mjs captureScene passes mathBounds into paintDrawingItem
  const exportSrc = readAsset('drawing-export.mjs');
  assert.match(exportSrc, /const mathBounds=item=>\{const row=math\.get\(item\.id\);return row\?mathLabelBounds\(item,row\):null;\};/, 'captureScene computes mathBounds via mathLabelBounds');
  assert.match(exportSrc, /paintDrawingItem\(work\.context,item,\{paintMath,paintImage,mathBounds\}\);/, 'captureScene threads mathBounds into paintDrawingItem');
});

test('75.3b (#33): SVG export emits filterUnits="userSpaceOnUse" with explicit canvas+margin bounds for horizontal and vertical airbrush strokes', async () => {
  const project = normalizeDrawingProject({
    width: 400, height: 300, background: 'white',
    items: [
      {id: 'h1', type: 'pen', layerId: 'layer-1', color: '#2563eb', thickness: 4, brushType: 'airbrush', points: [{x: 20, y: 100}, {x: 220, y: 100}]},
      {id: 'v1', type: 'pen', layerId: 'layer-1', color: '#dc2626', thickness: 6, brushType: 'airbrush', points: [{x: 150, y: 30}, {x: 150, y: 230}]},
    ],
  });
  const result = await exportDrawing(project, {
    format: 'svg',
    crop: false,
    createCanvas: () => makeRecordingCanvas(400, 300).canvas,
  });
  const svg = new TextDecoder().decode(result.bytes);
  const filters = [...svg.matchAll(/<filter\b([^>]*)>/g)].map(m => m[1]);
  assert.equal(filters.length, 2, `expected 2 airbrush filter defs, got ${filters.length}`);
  for (const attrs of filters) {
    assert.match(attrs, /filterUnits="userSpaceOnUse"/, `airbrush filter must use userSpaceOnUse (got: ${attrs})`);
    const x = Number(/x="([^"]+)"/.exec(attrs)?.[1]);
    const y = Number(/y="([^"]+)"/.exec(attrs)?.[1]);
    const w = Number(/width="([^"]+)"/.exec(attrs)?.[1]);
    const h = Number(/height="([^"]+)"/.exec(attrs)?.[1]);
    assert.ok(x < 0 && y < 0, `filter x=${x}, y=${y} must include negative blur margin`);
    assert.ok(w > 400 && h > 300, `filter width=${w}, height=${h} must exceed canvas size 400x300`);
  }
  assert.doesNotMatch(svg, /x="-35%"/, 'no objectBoundingBox percentage filter bounds remain');
});

test('75.3c–e (#33): Figure Studio cleans up card drag listeners, keeps Space native on buttons & resets stuck Space pan, guards stale clipboard paste & preserves Math Editor LaTeX on swatch clicks', async () => {
  // 1. makeCardDraggable cleanup + Space pan lifecycle + Swatch click preserving Math Editor LaTeX
  const dom = makeRichDom();
  const root = dom.makeEl('div');
  dom.doc.body.append(root);
  const mathItem = {
    id: 'm1', type: 'math', layerId: 'layer-1', latex: 'x^2',
    x: 100, y: 100, width: 80, height: 30, baseline: 6, fontSize: 24,
    color: '#111827', align: 'left', anchor: 'top',
  };
  const fakeMathRenderer = {
    sync() {},
    subscribe() { return () => {}; },
    measuredItem(item) { return item; },
    bounds(item) { return mathLabelBounds(item, null); },
    state() { return {status: 'ready', artifact: {widthEm: 3, heightEm: 1.2, baselineEm: 0.2, image: {width: 80, height: 30}}}; },
    paint() { return true; },
    preview: async () => ({width: 80, height: 30, baseline: 6, artifact: {displayURL: 'data:image/png;base64,' + TINY_PNG.toString('base64')}}),
    prepare: async () => new Map(),
  };
  const initial = normalizeDrawingProject({width: 960, height: 640, items: [mathItem]});
  const errors = [];
  const panel = createDrawingPanel({
    root,
    project: initial,
    mathRenderer: fakeMathRenderer,
    onChange: () => true,
    onError: msg => errors.push(msg),
  });
  try {
    const q = sel => root.querySelector(sel);
    const panelEl = q('.drawing-panel');
    const overlay = q('[data-dp="overlay"]');
    const mathDrag = q('[data-dp="math-drag"]');
    const mathWrap = q('[data-dp="math-wrap"]');
    const workarea = q('.dp-workarea');
    workarea._rect = {left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600};
    mathWrap._rect = {left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200};

    const winCount = type => (dom.winListeners.get(type) || []).length;
    const baseMove = winCount('pointermove');
    const baseUp = winCount('pointerup');
    const baseCancel = winCount('pointercancel');
    const baseBlur = winCount('blur');

    // 33c: makeCardDraggable cleans up on pointercancel, blur, re-entrant drag, and destroy
    mathDrag.dispatchEvent({type: 'pointerdown', button: 0, clientX: 120, clientY: 110, target: mathDrag});
    assert.equal(winCount('pointermove'), baseMove + 1);
    assert.equal(winCount('pointerup'), baseUp + 1);
    assert.equal(winCount('pointercancel'), baseCancel + 1);
    assert.equal(winCount('blur'), baseBlur + 1);

    dom.win.dispatchEvent({type: 'pointercancel'});
    assert.equal(winCount('pointermove'), baseMove, 'pointercancel removes pointermove');
    assert.equal(winCount('pointerup'), baseUp, 'pointercancel removes pointerup');
    assert.equal(winCount('pointercancel'), baseCancel, 'pointercancel removes pointercancel');
    assert.equal(winCount('blur'), baseBlur, 'pointercancel removes blur');

    // Re-start drag -> blur cleans up
    mathDrag.dispatchEvent({type: 'pointerdown', button: 0, clientX: 120, clientY: 110, target: mathDrag});
    dom.win.dispatchEvent({type: 'blur'});
    assert.equal(winCount('pointermove'), baseMove, 'window blur removes drag pointermove');
    assert.equal(winCount('blur'), baseBlur, 'window blur removes drag blur');

    // Re-entrant drag never stacks listeners
    mathDrag.dispatchEvent({type: 'pointerdown', button: 0, clientX: 120, clientY: 110, target: mathDrag});
    mathDrag.dispatchEvent({type: 'pointerdown', button: 0, clientX: 130, clientY: 120, target: mathDrag});
    assert.equal(winCount('pointermove'), baseMove + 1, 're-entrant drag replaces previous listeners without stacking');
    dom.win.dispatchEvent({type: 'pointerup'});
    assert.equal(winCount('pointermove'), baseMove, 'pointerup cleans up drag listeners');

    // 33d: Space on focused button/summary is NOT intercepted; Space on overlay activates & resets across all exit paths
    const undoBtn = q('[data-dp="undo"]');
    const settingsSummary = q('[data-dp="dimensions"]');
    const btnSpace = panelEl.dispatchEvent({type: 'keydown', code: 'Space', key: ' ', target: undoBtn});
    assert.ok(!btnSpace.defaultPrevented, 'Space on focused <button> is not prevented');
    assert.notEqual(overlay.style.cursor, 'grab', 'Space on focused <button> does not engage spacePanActive');

    const sumSpace = panelEl.dispatchEvent({type: 'keydown', code: 'Space', key: ' ', target: settingsSummary});
    assert.ok(!sumSpace.defaultPrevented, 'Space on focused <summary> is not prevented');
    assert.notEqual(overlay.style.cursor, 'grab', 'Space on focused <summary> does not engage spacePanActive');

    const activateSpacePan = () => {
      const ev = panelEl.dispatchEvent({type: 'keydown', code: 'Space', key: ' ', target: overlay});
      assert.equal(ev.defaultPrevented, true, 'Space on overlay engages space pan');
      assert.equal(overlay.style.cursor, 'grab', 'cursor becomes grab while Space is held');
    };

    activateSpacePan();
    dom.win.dispatchEvent({type: 'keyup', code: 'Space'});
    assert.notEqual(overlay.style.cursor, 'grab', 'window keyup releases space pan');

    activateSpacePan();
    dom.win.dispatchEvent({type: 'blur'});
    assert.notEqual(overlay.style.cursor, 'grab', 'window blur releases space pan');

    activateSpacePan();
    panelEl.dispatchEvent({type: 'focusout', relatedTarget: null});
    assert.notEqual(overlay.style.cursor, 'grab', 'panel focusout leaving panel releases space pan');

    activateSpacePan();
    dom.doc.hidden = true;
    dom.doc.dispatchEvent({type: 'visibilitychange'});
    dom.doc.hidden = false;
    assert.notEqual(overlay.style.cursor, 'grab', 'document visibilitychange hidden releases space pan');

    activateSpacePan();
    panelEl.dispatchEvent({type: 'keydown', key: 'Escape', target: overlay});
    assert.notEqual(overlay.style.cursor, 'grab', 'Escape releases space pan');

    activateSpacePan();
    panel.setVisible(false);
    assert.notEqual(overlay.style.cursor, 'grab', 'setVisible(false) releases space pan');
    panel.setVisible(true);

    activateSpacePan();
    panel.setProject(initial);
    assert.notEqual(overlay.style.cursor, 'grab', 'setProject() releases space pan');

    // 33e (part 2): Color swatch click recolors math when editor is CLOSED, but preserves unsaved LaTeX when editor is OPEN
    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 120, clientY: 110});
    overlay.dispatchEvent({type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 120, clientY: 110});
    assert.equal(mathWrap.hidden, true, 'math editor starts closed on single-click select');

    const redSwatch = q('[data-dp-swatch="#dc2626"]');
    const blueSwatch = q('[data-dp-swatch="#2563eb"]');
    redSwatch.click();
    assert.equal(panel.getProject().items[0].color, '#dc2626', 'clicking swatch with math editor closed still recolors selected math label');

    // Open math editor via dblclick and type unsaved formula edits
    overlay.dispatchEvent({type: 'dblclick', clientX: 120, clientY: 110});
    assert.equal(mathWrap.hidden, false, 'dblclick opens math editor');
    const latexInput = q('[data-dp="math-latex"]');
    const mathColor = q('[data-dp="math-color"]');
    latexInput.value = 'E = mc^2 + \\Delta';
    blueSwatch.click();
    assert.equal(latexInput.value, 'E = mc^2 + \\Delta', 'clicking color swatch while Math Editor is open MUST NOT wipe unsaved LaTeX edits');
    assert.equal(mathColor.value, '#2563eb', 'clicking color swatch updates Math Editor color picker');
    assert.equal(panel.getProject().items[0].color, '#dc2626', 'project item waits for Apply instead of calling updateSelected/updateMathInspector(true)');

    // Leave a drag open to prove destroy() detaches everything on win
    mathDrag.dispatchEvent({type: 'pointerdown', button: 0, clientX: 120, clientY: 110, target: mathDrag});
    activateSpacePan();
  } finally {
    panel.destroy();
  }
  for (const [type, list] of dom.winListeners.entries()) {
    assert.equal(list.length, 0, `destroy() detached all window '${type}' listeners (remaining: ${list.length})`);
  }
  assert.deepEqual(errors, [], 'zero unexpected panel errors');

  // 2. 33e (part 1): pasteClipboardImage stale-guards + guaranteed bitmap.close() across drawing switch, decode race, and happy path
  let resolveBitmap = null;
  let resolveDecode = null;
  const createdBitmaps = [];
  class DeferredImage {
    constructor() { this.src = ''; this.width = 100; this.height = 80; }
    decode() {
      return new Promise(res => { resolveDecode = res; });
    }
  }
  const domPaste = makeRichDom({
    createImageBitmap: () => new Promise(res => { resolveBitmap = res; }),
    ImageClass: DeferredImage,
  });
  const pasteRoot = domPaste.makeEl('div');
  domPaste.doc.body.append(pasteRoot);
  let vaultToken = 'tok-1';
  const pasteErrors = [];
  const pastePanel = createDrawingPanel({
    root: pasteRoot,
    drawingId: 'draw-A',
    getVaultToken: () => vaultToken,
    project: normalizeDrawingProject({width: 640, height: 480, items: []}),
    onChange: () => true,
    onError: msg => pasteErrors.push(msg),
  });
  try {
    const pastePanelEl = pasteRoot.querySelector('.drawing-panel');
    const dispatchPngPaste = () => pastePanelEl.dispatchEvent({
      type: 'paste',
      target: pastePanelEl,
      clipboardData: {
        items: [{kind: 'file', type: 'image/png', getAsFile: () => ({type: 'image/png', name: 'clip.png'})}],
      },
    });
    const makeBitmap = () => {
      const b = {width: 120, height: 90, closed: false, close() { this.closed = true; }};
      createdBitmaps.push(b);
      return b;
    };

    // Case A: Drawing changes while createImageBitmap is pending -> bitmap closed & NOT committed
    dispatchPngPaste();
    pastePanel.setDrawingId('draw-B');
    const bmpA = makeBitmap();
    resolveBitmap(bmpA);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(bmpA.closed, true, 'stale createImageBitmap still closes ImageBitmap in finally');
    assert.equal(pastePanel.getProject().items.length, 0, 'stale paste after setDrawingId is aborted');

    // Case B: Vault token changes while img.decode() is pending -> NOT committed
    resolveBitmap = null; resolveDecode = null;
    dispatchPngPaste();
    const bmpB = makeBitmap();
    resolveBitmap(bmpB);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(bmpB.closed, true, 'bitmap closed before img.decode');
    assert.ok(resolveDecode, 'paste reached img.decode()');
    vaultToken = 'tok-2';
    resolveDecode();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(pastePanel.getProject().items.length, 0, 'stale paste after vault token switch is aborted');

    // Case C: Happy path with unchanged drawingId/generation/vaultToken commits cleanly
    resolveBitmap = null; resolveDecode = null;
    dispatchPngPaste();
    const bmpC = makeBitmap();
    resolveBitmap(bmpC);
    await new Promise(r => setTimeout(r, 20));
    resolveDecode();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(bmpC.closed, true, 'happy path closes bitmap');
    assert.equal(pastePanel.getProject().items.length, 1, 'valid clipboard paste inserts image item');
    assert.equal(pastePanel.getProject().items[0].type, 'image');
    assert.deepEqual(pasteErrors, [], 'zero unexpected paste errors');
  } finally {
    pastePanel.destroy();
    clearDrawingClipboard();
  }
});

// ============================================================================
// 75.4 (#34) — Legal & Privacy documentation reconciliation
// ============================================================================

test('75.4 (#34): EULA, TEX-ENGINE, BRANDING-LICENSE, TRADEMARKS & PRIVACY-POLICY match active version, brand-icon assets, and all pinned TeX Live fallback mirrors', () => {
  const pkg = JSON.parse(readRoot('package.json'));
  const ver = pkg.version;
  const eula = readRoot('EULA.md');
  const texEngine = readRoot('third-party', 'TEX-ENGINE.md');
  const branding = readRoot('BRANDING-LICENSE.txt');
  const trademarks = readRoot('TRADEMARKS.md');
  const privacy = readRoot('PRIVACY-POLICY.md');

  // 34a: Zero stale 1.21.0 installer or worker-source zip filenames
  assert.doesNotMatch(eula, /AxiomaTeX-Setup-1\.21\.0-x64\.exe/, 'EULA.md no longer references stale 1.21.0 installer');
  assert.ok(eula.includes(`AxiomaTeX-Setup-${ver}-x64.exe`), `EULA.md references current AxiomaTeX-Setup-${ver}-x64.exe`);
  assert.ok(eula.includes(`Version ${ver}`), `EULA.md header matches Version ${ver}`);

  assert.doesNotMatch(texEngine, /AxiomaTeX-ThirdParty-TeX-Worker-Sources-1\.21\.0\.zip/, 'third-party/TEX-ENGINE.md no longer references stale 1.21.0 archive');
  const matches = texEngine.match(new RegExp(`AxiomaTeX-ThirdParty-TeX-Worker-Sources-${ver.replace(/\./g, '\\.')}\\.zip`, 'g')) || [];
  assert.equal(matches.length, 3, `third-party/TEX-ENGINE.md updates all 3 archive references to ${ver}`);

  // 34b: Shipped brand-icon.{svg,png} assets exist on disk AND are listed in BRANDING-LICENSE.txt and TRADEMARKS.md
  assert.ok(fs.existsSync(path.join(ASSETS, 'brand-icon.svg')), 'app/src/main/assets/brand-icon.svg exists on disk');
  assert.ok(fs.existsSync(path.join(ASSETS, 'brand-icon.png')), 'app/src/main/assets/brand-icon.png exists on disk');
  for (const [name, docText] of [['BRANDING-LICENSE.txt', branding], ['TRADEMARKS.md', trademarks]]) {
    assert.ok(docText.includes('app/src/main/assets/brand-icon.svg'), `${name} lists app/src/main/assets/brand-icon.svg`);
    assert.ok(docText.includes('app/src/main/assets/brand-icon.png'), `${name} lists app/src/main/assets/brand-icon.png`);
  }

  // 34c: PRIVACY-POLICY.md discloses EVERY pinned TeX Live mirror hostname defined in desktop/tex-packages.cjs
  const texPkgSrc = readRoot('desktop', 'tex-packages.cjs');
  const repoBlock = /const REPOSITORIES=Object\.freeze\(\[([\s\S]*?)\]\);/.exec(texPkgSrc)?.[1];
  assert.ok(repoBlock, 'REPOSITORIES block found in desktop/tex-packages.cjs');
  const urls = [...repoBlock.matchAll(/'(https:\/\/[^']+)'/g)].map(m => m[1]);
  assert.equal(urls.length, 4, 'desktop/tex-packages.cjs defines 4 pinned TeX Live fallback mirrors');
  for (const u of urls) {
    const host = new URL(u).hostname;
    assert.ok(privacy.includes(host), `PRIVACY-POLICY.md discloses pinned TeX Live fallback mirror host "${host}"`);
  }
});

// ============================================================================
// 75.5 (#35) — v70 test suite dead & misspelled assertion fixes
// ============================================================================

test('75.5 (#35): low-severity-fixes-v70.test.mjs mocks rasterTeXyoNPages with loud onError capture and unconditionally verifies runtimeFiles index.js sha256', () => {
  const v70 = readRoot('tests', 'low-severity-fixes-v70.test.mjs');
  assert.doesNotMatch(v70, /\brasterTeXyoN\s*\(/, 'misspelled rasterTeXyoN() mock removed from v70');
  assert.match(v70, /async rasterTeXyoNPages\(\)/, 'v70 mocks exact method name rasterTeXyoNPages()');
  assert.match(v70, /onError:\s*err\s*=>\s*previewErrors\.push\(err\)/, 'v70 attaches loud onError listener to createTexyonLivePreview');
  assert.match(v70, /assert\.deepEqual\(previewErrors,\s*\[\]/, 'v70 asserts zero swallowed preview errors');

  assert.doesNotMatch(v70, /prov\.files\s*\|\|/, 'dead prov.files lookup removed from v70');
  assert.match(v70, /prov\.runtimeFiles\?\.\['app\/src\/main\/assets\/tex\/texyon\/index\.js'\]/, 'v70 reads actual prov.runtimeFiles map');
  assert.match(v70, /assert\.ok\(indexProv\?\.sha256,/, 'v70 unconditionally asserts indexProv.sha256 exists');
});
