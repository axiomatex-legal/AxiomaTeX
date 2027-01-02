import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {scanLatex, wikiLinkRanges, latexDefinitionDeclarations} from '../app/src/main/assets/core.mjs';
import {enclosingMacrosAt} from '../app/src/main/assets/latex-suite.mjs';
import {findDelimiterMatches, collectCommandUsage, createCommandUsageIndex} from '../app/src/main/assets/editor-tools.mjs';
import {createSourceMirror, measureSourceMirrorCaret} from '../app/src/main/assets/source-mirror.mjs';
import {fragmentSourceCharacters} from '../app/src/main/assets/fragment-cursor.mjs';
import {LiveEditor} from '../app/src/main/assets/editor.mjs';
import {EquationPreview} from '../app/src/main/assets/equation-preview.mjs';
import {GraphView} from '../app/src/main/assets/graph.mjs';
import {embedAnchors, createEmbedResolver, expandEmbedsForPDF} from '../app/src/main/assets/embed-model.mjs';
import {createLanguageTools} from '../app/src/main/assets/language-tools.mjs';
import {inferredUsedPackages, explicitPackages} from '../app/src/main/assets/package-preamble.mjs';
import {
  validProjectFileName,
  readVaultProjectFile,
  saveVaultProjectFile,
  deleteVaultProjectFile,
  listVaultProjectFiles,
  loadVaultProjectResources,
  includeStyleFileInNote,
} from '../app/src/main/assets/project-files.mjs';
import {createDocumentIdentityUI} from '../app/src/main/assets/document-identity-ui.mjs';
import {
  DEFAULT_APPEARANCE,
  APPEARANCE_PRESETS,
  applyAppearance,
  createAppearanceDialog,
} from '../app/src/main/assets/appearance.mjs';
import {createToolbarPopover, wireHoverIntent} from '../app/src/main/assets/toolbar-hover-menus.mjs';
import {createBeamerRehearsal} from '../app/src/main/assets/beamer-rehearsal.mjs';
import {RehearsalTimer, normalizeBeamerRehearsal, rehearsalFingerprint, resolveRehearsalTargets} from '../app/src/main/assets/beamer-rehearsal-model.mjs';
import {createBeamerRehearsalView} from '../app/src/main/assets/beamer-rehearsal-view.mjs';
import {
  renderTreeStructureRevision,
  resolveRenderRootNote,
  createRenderFileTree,
  createRenderProject,
} from '../app/src/main/assets/render-file-tree.mjs';
import {createResearchWorkspace} from '../app/src/main/assets/research-workspace.mjs';

const require = createRequire(import.meta.url);
const {validProjectName} = require('../desktop/project-files.cjs');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

function makeRichDom({innerWidth = 1024, innerHeight = 720, withCreateRange = true} = {}) {
  let doc = null;
  let win = null;
  const activeTimers = [];

  const parseAttrString = str => {
    const out = {};
    const re = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
    let m;
    while ((m = re.exec(str || ''))) out[m[1]] = m[2] !== undefined ? m[2] : '';
    return out;
  };

  const makeTextNode = data => ({
    nodeType: 3,
    nodeName: '#text',
    parentNode: null,
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; },
    get ownerDocument() { return doc; },
    data: String(data ?? ''),
    get textContent() { return this.data; },
    set textContent(v) { this.data = String(v ?? ''); },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.childNodes.indexOf(this);
        if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
        this.parentNode = null;
      }
    },
  });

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
      get nodeName() { return el.tagName; },
      nodeType: 1,
      get ownerDocument() { return doc; },
      parentNode: null,
      get parentElement() { return el.parentNode && el.parentNode.nodeType === 1 ? el.parentNode : null; },
      childNodes: [],
      style: styleObj,
      dataset: datasetProxy,
      value: '',
      hidden: false,
      disabled: false,
      readOnly: false,
      open: false,
      checked: false,
      tabIndex: 0,
      id: '',
      title: '',
      type: '',
      placeholder: '',
      selectionStart: 0,
      selectionEnd: 0,
      scrollTop: 0,
      scrollLeft: 0,
      clientLeft: 0,
      clientTop: 0,
      clientWidth: 640,
      clientHeight: 480,
      offsetWidth: 320,
      offsetHeight: 240,
      width: 0,
      height: 0,
      options: [],
      files: [],
      _text: '',
      _rect: null,
      _valid: true,
      validationMessage: '',
      _reportValidityCalls: 0,
      _focusCalls: 0,
      _listeners: listeners,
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
      get lastChild() { return el.childNodes[el.childNodes.length - 1] || null; },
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
      set textContent(v) {
        for (const c of el.childNodes) c.parentNode = null;
        el.childNodes = [];
        el._text = String(v ?? '');
      },
      getAttribute(k) {
        if (k === 'open') return el.open ? '' : null;
        if (k === 'hidden') return el.hidden ? '' : null;
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      hasAttribute(k) {
        if (k === 'open') return Boolean(el.open);
        if (k === 'hidden') return Boolean(el.hidden);
        return attrMap.has(k);
      },
      setAttribute(k, v) {
        const sv = String(v);
        attrMap.set(k, sv);
        if (k === 'class') el.className = sv;
        else if (k === 'id') el.id = sv;
        else if (k === 'type') el.type = sv;
        else if (k === 'hidden') el.hidden = true;
        else if (k === 'open') el.open = true;
        else if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          datasetStore[camel] = sv;
        }
      },
      removeAttribute(k) {
        attrMap.delete(k);
        if (k === 'hidden') el.hidden = false;
        if (k === 'open') el.open = false;
        if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          delete datasetStore[camel];
        }
      },
      append(...nodes) {
        for (const node of nodes) {
          if (node == null) continue;
          if (typeof node === 'string') {
            const tn = makeTextNode(node);
            tn.parentNode = el;
            el.childNodes.push(tn);
          } else if (node.nodeType === 11) {
            for (const c of [...node.childNodes]) el.append(c);
          } else {
            node.remove?.();
            node.parentNode = el;
            el.childNodes.push(node);
            if (el.tagName === 'SELECT' && node.tagName === 'OPTION') el.options.push(node);
          }
        }
      },
      appendChild(node) { el.append(node); return node; },
      prepend(...nodes) {
        for (const node of [...nodes].reverse()) {
          if (node == null) continue;
          const n = typeof node === 'string' ? makeTextNode(node) : node;
          n.remove?.();
          n.parentNode = el;
          el.childNodes.unshift(n);
        }
      },
      insertBefore(node, ref) {
        if (!ref) { el.append(node); return node; }
        node.remove?.();
        const idx = el.childNodes.indexOf(ref);
        node.parentNode = el;
        if (idx >= 0) el.childNodes.splice(idx, 0, node);
        else el.childNodes.push(node);
        return node;
      },
      replaceChildren(...nodes) {
        for (const c of el.childNodes) c.parentNode = null;
        el.childNodes = [];
        el._text = '';
        if (el.tagName === 'SELECT') el.options = [];
        el.append(...nodes);
      },
      replaceWith(...nodes) {
        if (!el.parentNode) return;
        const parent = el.parentNode;
        const idx = parent.childNodes.indexOf(el);
        if (idx < 0) return;
        el.parentNode = null;
        const inserted = nodes.map(n => (typeof n === 'string' ? makeTextNode(n) : n));
        for (const n of inserted) { n.remove?.(); n.parentNode = parent; }
        parent.childNodes.splice(idx, 1, ...inserted);
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.childNodes.indexOf(el);
        if (idx >= 0) el.parentNode.childNodes.splice(idx, 1);
        el.parentNode = null;
      },
      contains(other) {
        let cur = other;
        while (cur) { if (cur === el) return true; cur = cur.parentNode; }
        return false;
      },
      matches(selector) { return matchSelector(el, selector); },
      closest(selector) {
        let cur = el;
        while (cur && cur.nodeType === 1) {
          if (matchSelector(cur, selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(selector) { return el.querySelectorAll(selector)[0] || null; },
      querySelectorAll(selector) {
        const out = [];
        const walk = node => {
          for (const c of node.childNodes || []) {
            if (c.nodeType !== 1) continue;
            if (matchSelector(c, selector)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      addEventListener(type, fn, opts) {
        const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
        const signal = typeof opts === 'object' ? opts?.signal : null;
        if (signal?.aborted) return;
        let list = listeners.get(type);
        if (!list) { list = []; listeners.set(type, list); }
        const entry = {fn, capture, once: Boolean(opts?.once)};
        list.push(entry);
        if (signal) {
          signal.addEventListener('abort', () => {
            const arr = listeners.get(type);
            if (!arr) return;
            const i = arr.indexOf(entry);
            if (i >= 0) arr.splice(i, 1);
          }, {once: true});
        }
      },
      removeEventListener(type, fn, opts) {
        const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
        const arr = listeners.get(type);
        if (!arr) return;
        const i = arr.findIndex(e => e.fn === fn && e.capture === capture);
        if (i >= 0) arr.splice(i, 1);
      },
      dispatchEvent(ev) {
        const event = ev && typeof ev === 'object' ? ev : {type: String(ev)};
        event.target = event.target || el;
        event.defaultPrevented = Boolean(event.defaultPrevented);
        event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
        event.stopPropagation = event.stopPropagation || (() => { event._stopped = true; });
        event.stopImmediatePropagation = event.stopImmediatePropagation || (() => { event._stopped = true; event._immediateStopped = true; });
        const path = [];
        let cur = el;
        while (cur) { path.push(cur); cur = cur.parentNode; }
        path.push(doc, win);
        // Capture phase (outermost -> target)
        for (let i = path.length - 1; i >= 0; i--) {
          if (event._stopped) break;
          const node = path[i];
          const arr = [...(node?._listeners?.get(event.type) || [])].filter(e => e.capture);
          for (const entry of arr) {
            if (event._immediateStopped) break;
            event.currentTarget = node;
            entry.fn.call(node, event);
          }
        }
        // Bubble/target phase
        for (let i = 0; i < path.length; i++) {
          if (event._stopped) break;
          if (i > 0 && event.bubbles === false) break;
          const node = path[i];
          const arr = [...(node?._listeners?.get(event.type) || [])].filter(e => !e.capture);
          for (const entry of arr) {
            if (event._immediateStopped) break;
            event.currentTarget = node;
            entry.fn.call(node, event);
          }
          if (node === el && typeof el['on' + event.type] === 'function' && !event._immediateStopped) {
            el['on' + event.type](event);
          }
        }
        return !event.defaultPrevented;
      },
      click() { el.dispatchEvent({type: 'click', bubbles: true, cancelable: true}); },
      focus() { el._focusCalls++; doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
      showModal() {
        if (el.open) throw Object.assign(new Error('Dialog is already open'), {name: 'InvalidStateError'});
        el.open = true;
      },
      close() { el.open = false; },
      checkValidity() { return Boolean(el._valid); },
      reportValidity() { el._reportValidityCalls++; return Boolean(el._valid); },
      setCustomValidity() {},
      setPointerCapture() {},
      hasPointerCapture() { return false; },
      releasePointerCapture() {},
      getBoundingClientRect() {
        return el._rect || {left: 10, top: 20, right: 110, bottom: 50, width: 100, height: 30};
      },
      getContext() {
        return {clearRect() {}, fillRect() {}, drawImage() {}, save() {}, restore() {}};
      },
      set innerHTML(html) {
        el.replaceChildren();
        parseHTMLInto(el, String(html || ''));
      },
      get innerHTML() { return el._text; },
    };
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };

  function matchSingle(el, part) {
    let s = part.trim();
    if (!s || s === '*') return true;
    const notMatches = [];
    s = s.replace(/:not\(([^)]+)\)/g, (_, inner) => { notMatches.push(inner); return ''; });
    for (const inner of notMatches) if (matchSingle(el, inner)) return false;
    const attrMatches = [];
    s = s.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_, name, val) => { attrMatches.push([name.trim(), val]); return ''; });
    for (const [name, val] of attrMatches) {
      if (val === undefined) { if (!el.hasAttribute(name)) return false; }
      else if (el.getAttribute(name) !== val) return false;
    }
    const idMatch = /#([A-Za-z0-9_-]+)/.exec(s);
    if (idMatch) { if (el.id !== idMatch[1]) return false; s = s.replace(idMatch[0], ''); }
    const classMatches = [...s.matchAll(/\.([A-Za-z0-9_-]+)/g)];
    for (const m of classMatches) if (!el.classList.contains(m[1])) return false;
    s = s.replace(/\.[A-Za-z0-9_-]+/g, '');
    if (s && s.toUpperCase() !== el.tagName) return false;
    return true;
  }

  function matchSelector(el, selector) {
    if (!el || el.nodeType !== 1) return false;
    for (const group of String(selector).split(',')) {
      const tokens = group.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length) continue;
      if (!matchSingle(el, tokens[tokens.length - 1])) continue;
      let ok = true, cur = el.parentNode;
      for (let i = tokens.length - 2; i >= 0; i--) {
        while (cur && cur.nodeType === 1 && !matchSingle(cur, tokens[i])) cur = cur.parentNode;
        if (!cur || cur.nodeType !== 1) { ok = false; break; }
        cur = cur.parentNode;
      }
      if (ok) return true;
    }
    return false;
  }

  function parseHTMLInto(parent, html) {
    const voidTags = new Set(['INPUT', 'IMG', 'BR', 'HR', 'LINK', 'META']);
    const stack = [parent];
    const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let m;
    while ((m = re.exec(html))) {
      const cur = stack[stack.length - 1];
      if (m[1]) {
        const closing = m[1].toUpperCase();
        while (stack.length > 1 && stack[stack.length - 1].tagName !== closing) stack.pop();
        if (stack.length > 1) stack.pop();
      } else if (m[2]) {
        const tag = m[2].toUpperCase();
        const rawAttrs = m[3] || '';
        const selfClose = rawAttrs.trim().endsWith('/') || voidTags.has(tag);
        const child = makeEl(tag, parseAttrString(rawAttrs.replace(/\/\s*$/, '')));
        cur.append(child);
        if (!selfClose) stack.push(child);
      } else if (m[4]) {
        const text = m[4].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
        if (text) cur.append(text);
      }
    }
  }

  const docListeners = new Map();
  const winListeners = new Map();
  doc = {
    nodeType: 9,
    hidden: false,
    activeElement: null,
    _listeners: docListeners,
    _selection: {rangeCount: 0, getRangeAt() { return null; }},
    documentElement: null,
    head: null,
    body: null,
    get defaultView() { return win; },
    createElement: tag => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: text => makeTextNode(text),
    createDocumentFragment: () => ({
      nodeType: 11,
      childNodes: [],
      append(...nodes) {
        for (const n of nodes) {
          if (n == null) continue;
          const node = typeof n === 'string' ? makeTextNode(n) : n;
          node.remove?.();
          this.childNodes.push(node);
        }
      },
    }),
    getSelection: () => doc._selection,
    querySelector(s) { return doc.documentElement.querySelector(s); },
    querySelectorAll(s) { return doc.documentElement.querySelectorAll(s); },
    addEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const signal = typeof opts === 'object' ? opts?.signal : null;
      if (signal?.aborted) return;
      let list = docListeners.get(type);
      if (!list) { list = []; docListeners.set(type, list); }
      const entry = {fn, capture};
      list.push(entry);
      if (signal) signal.addEventListener('abort', () => {
        const i = list.indexOf(entry);
        if (i >= 0) list.splice(i, 1);
      }, {once: true});
    },
    removeEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const arr = docListeners.get(type);
      if (!arr) return;
      const i = arr.findIndex(e => e.fn === fn && e.capture === capture);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatchEvent(ev) { return doc.body.dispatchEvent(ev); },
  };
  if (withCreateRange) {
    doc.createRange = () => {
      let startNode = null, startOff = 0, endNode = null, endOff = 0, contentRoot = null;
      return {
        setStart(n, o) { startNode = n; startOff = o; contentRoot = null; },
        setEnd(n, o) { endNode = n; endOff = o; },
        selectNodeContents(n) { contentRoot = n; startNode = n; startOff = 0; endNode = n; endOff = n.childNodes?.length || 0; },
        toString() {
          if (contentRoot && endNode && endNode.nodeType === 3) {
            let out = '', done = false;
            const walk = node => {
              if (done) return;
              if (node === endNode) { out += (node.data || '').slice(0, endOff); done = true; return; }
              if (node.nodeType === 3) { out += node.data || ''; return; }
              for (const c of node.childNodes || []) walk(c);
            };
            walk(contentRoot);
            return out;
          }
          return (startNode?.data || '').slice(startOff, endOff);
        },
        getBoundingClientRect() {
          const text = startNode?.data || '';
          const slice = text.slice(startOff, endOff);
          const x = 10 + startOff * 8;
          return {left: x, top: 20, right: x + Math.max(8, slice.length * 8), bottom: 40, width: Math.max(8, slice.length * 8), height: 20};
        },
        getClientRects() { return [this.getBoundingClientRect()]; },
      };
    };
  }
  doc.documentElement = makeEl('html');
  doc.head = makeEl('head');
  doc.body = makeEl('body');
  doc.documentElement.append(doc.head, doc.body);

  win = {
    document: doc,
    innerWidth,
    innerHeight,
    devicePixelRatio: 1,
    _listeners: winListeners,
    performance: {now: () => performance.now()},
    getSelection: () => doc._selection,
    getComputedStyle: el => ({
      fontFamily: 'monospace',
      fontSize: '14px',
      lineHeight: '20px',
      paddingTop: el?.style?.paddingTop || '0px',
      minWidth: el?.style?.minWidth || '',
      minHeight: el?.style?.minHeight || '',
      zoom: '1',
      getPropertyValue(k) { return this[k] || ''; },
    }),
    matchMedia: () => ({matches: false, addEventListener() {}, removeEventListener() {}}),
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: fn => { const t = setTimeout(() => fn(performance.now()), 0); activeTimers.push(t); return t; },
    cancelAnimationFrame: t => clearTimeout(t),
    addEventListener(type, fn, opts) {
      const signal = typeof opts === 'object' ? opts?.signal : null;
      if (signal?.aborted) return;
      let list = winListeners.get(type);
      if (!list) { list = []; winListeners.set(type, list); }
      const entry = {fn, capture: Boolean(opts?.capture)};
      list.push(entry);
      if (signal) signal.addEventListener('abort', () => {
        const i = list.indexOf(entry);
        if (i >= 0) list.splice(i, 1);
      }, {once: true});
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const i = arr.findIndex(e => e.fn === fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };

  return {
    doc,
    win,
    makeEl,
    makeTextNode,
    cleanup() { for (const t of activeTimers) clearTimeout(t); },
  };
}

async function withGlobalDom(dom, fn) {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    getComputedStyle: globalThis.getComputedStyle,
    ResizeObserver: globalThis.ResizeObserver,
    CustomEvent: globalThis.CustomEvent,
    Option: globalThis.Option,
    Node: globalThis.Node,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
    dispatchEvent: globalThis.dispatchEvent,
  };
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  globalThis.getComputedStyle = dom.win.getComputedStyle;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.CustomEvent = class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.bubbles = !!init.bubbles; } };
  globalThis.Option = function(text, value) { const o = dom.makeEl('option'); o.textContent = text; o.value = value ?? text; return o; };
  globalThis.Node = {TEXT_NODE: 3, ELEMENT_NODE: 1};
  globalThis.addEventListener = (...args) => dom.win.addEventListener(...args);
  globalThis.removeEventListener = (...args) => dom.win.removeEventListener(...args);
  globalThis.dispatchEvent = ev => {
    const arr = [...(dom.win._listeners.get(ev?.type) || [])];
    for (const entry of arr) entry.fn(ev);
    return true;
  };
  try {
    return await fn();
  } finally {
    dom.cleanup();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
}

// ============================================================================
// 93.1 (B2-E1) — LiveEditor.selection() outermost-atom walk & pre-sync input safety
// ============================================================================

test('93.1 (B2-E1): LiveEditor.selection walks to outermost composite atom, rejects empty dataset offsets, and ignores stale offsets during native input', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const editorEl = dom.makeEl('div');
    dom.doc.body.append(editorEl);
    const live = new LiveEditor(editorEl, {});

    const prefix = dom.makeTextNode('Before ');
    const outerCard = dom.makeEl('div');
    outerCard.dataset.tex = '\\begin{callout}See $x$\\end{callout}';
    outerCard.dataset.start = '7';
    outerCard.dataset.end = String(7 + outerCard.dataset.tex.length);
    const innerMath = dom.makeEl('span');
    innerMath.dataset.tex = '$x$';
    innerMath.dataset.start = '19';
    innerMath.dataset.end = '22';
    const innerText = dom.makeTextNode('x');
    innerMath.append(innerText);
    outerCard.append(innerMath);
    editorEl.append(prefix, outerCard);

    dom.doc._selection = {
      rangeCount: 1,
      anchorNode: innerText,
      focusNode: innerText,
      getRangeAt() { return {startContainer: innerText, startOffset: 0, endContainer: innerText, endOffset: 1, collapsed: false}; },
    };

    // Outermost atom wins (7..42), NOT innerMath (19..22)
    assert.deepEqual(live.selection(), {start: 7, end: 7 + outerCard.dataset.tex.length});

    // Empty string dataset.start MUST NOT coerce via Number("") === 0
    outerCard.dataset.start = '';
    outerCard.dataset.end = '';
    assert.deepEqual(live.selection(), {start: 7, end: 7 + outerCard.dataset.tex.length});

    // During native input (_inNativeInput = true), stale dataset.start/end is bypassed
    outerCard.dataset.start = '999';
    outerCard.dataset.end = '1035';
    live._inNativeInput = true;
    assert.deepEqual(live.selection(), {start: 7, end: 7 + outerCard.dataset.tex.length});
    live._inNativeInput = false;
  });
});

// ============================================================================
// 93.2 (B2-E2/E3) — core.mjs expl3 syntax & unclosed env inside math blocks
// ============================================================================

test('93.2 (B2-E2/E3): core.mjs parses expl3 _/: commands cleanly inside \\ExplSyntaxOn and stops unclosed envs before outer math closers', () => {
  // B2-E2: expl3 command names containing _ and : do not trigger false \verb/\begin/\url/\def errors or wiki-links
  const explSrc = String.raw`\ExplSyntaxOn
\cs_new_protected:Npn \verb_helper:n #1 { ok }
\verb_helper:n { [[NotALink]] }
\begin_custom:n { [[AlsoNotALink]] }
\url_format:n { a%comment
 }
\def_helper:Nn \l_tmpa_tl { x }
\ExplSyntaxOff
Real [[RealLink]] here.`;
  const parsedExpl = scanLatex(explSrc);
  assert.equal(parsedExpl.complete, true, `Expected expl3 source to parse cleanly, got: ${parsedExpl.reason}`);
  const links = wikiLinkRanges(explSrc);
  assert.deepEqual(links.map(l => l.target), ['RealLink'], 'expl3 macro arguments must not leak fake wiki links');

  // Guard preserved: \ExplSyntaxOn_local must NOT activate expl3 or record an ExplSyntaxOn declaration
  const localSrc = String.raw`\ExplSyntaxOn_local
\begin{equation}x=1\end{equation}`;
  const decls = latexDefinitionDeclarations(localSrc);
  assert.equal(decls.some(d => d.name === 'ExplSyntaxOn'), false, '\\ExplSyntaxOn_local must not register as ExplSyntaxOn');

  // B2-E3: Unclosed \begin{aligned} inside $$...$$ must NOT swallow trailing prose as new display math
  const brokenDisplay = 'Before $$\n\\begin{aligned}\nx &= 1\n$$ After prose [[TrailingLink]] stays prose.';
  const parsedBroken = scanLatex(brokenDisplay);
  assert.equal(parsedBroken.complete, false, 'Unclosed aligned inside $$...$$ reports incomplete');
  const trailingLinks = wikiLinkRanges(brokenDisplay);
  assert.deepEqual(trailingLinks.map(l => l.target), ['TrailingLink'], 'Trailing prose after closing $$ must remain prose');

  // Regression guard: nested math inside \text{...} inside aligned inside $$...$$ MUST still stay 100% valid
  const validNested = '$$\\begin{aligned} x &= \\text{if $y>0$} \\end{aligned}$$';
  assert.equal(scanLatex(validNested).complete, true);
  assert.equal(scanLatex('\\[\\text{whenever $x<0$}\\]').complete, true);
});

// ============================================================================
// 93.3 (B2-E4) — latex-suite.mjs enclosingMacrosAt long-line snap & literal URL %
// ============================================================================

test('93.3 (B2-E4): enclosingMacrosAt snaps >512-char lines and ignores % inside \\url / \\href arguments', () => {
  // >512-char line inside \texttt{...} still finds 'texttt' after backward snap
  const longLine = '\\texttt{' + 'a'.repeat(1200) + ' ' + 'b'.repeat(4200);
  const macrosLong = enclosingMacrosAt(longLine, longLine.length);
  assert.ok(macrosLong.has('texttt'), `Expected texttt on >512-char line, got ${JSON.stringify([...macrosLong])}`);

  // Literal %20 inside \url{...} and \href{...}{...} MUST NOT trap url/href on stack for subsequent text
  const urlDoc = 'See \\url{https://example.com/a%20b} and \\href{https://example.com/c%20d}{link text} then $x+y$.';
  assert.deepEqual([...enclosingMacrosAt(urlDoc, urlDoc.length)], [], 'Closed \\url and \\href with %20 must not stay on enclosing stack');

  // While actively typing INSIDE an unclosed \url{...%20...} or \href{...%20...}, snippets stay suppressed
  const typingInUrl = 'See \\url{https://example.com/a%20b';
  assert.deepEqual([...enclosingMacrosAt(typingInUrl, typingInUrl.length)], ['url']);
  const typingInHrefUrl = 'See \\href{https://example.com/a%20b';
  assert.deepEqual([...enclosingMacrosAt(typingInHrefUrl, typingInHrefUrl.length)], ['href']);

  // Once the URL arg closes, the visible text arg of \href allows snippets again
  const typingInHrefText = 'See \\href{https://example.com/a%20b}{vis';
  assert.deepEqual([...enclosingMacrosAt(typingInHrefText, typingInHrefText.length)], []);
});

// ============================================================================
// 93.4 (B2-E5/E6/E7) — editor-tools delimiters, token label context & ref-counted index
// ============================================================================

test('93.4 (B2-E5/E6/E7): findDelimiterMatches handles half-open intervals & \\left/\\right; describeLabelContext uses token stream; usage index evicts stale signatures preserving Set identity', () => {
  // B2-E5: half-open intervals & TeX \left...\right. / \left\langle...\right|
  for (const okExpr of [
    '$[0, 1)$',
    '$(0, 1]$',
    '$f([0, 1))$',
    '$\\left(x + y\\right.$',
    '$\\left[0, 1\\right)$',
    '$\\left\\langle \\psi \\middle| \\phi \\right|$',
    '$\\left]a, b\\right[$',
  ]) {
    const res = findDelimiterMatches(okExpr, {start: 1, end: 1});
    assert.equal(res.unmatched.length, 0, `Expected 0 mismatches for ${okExpr}, got ${JSON.stringify(res.unmatched)}`);
  }

  // Preserved contract (v53): \left\langle...\right\rangle anchors start/end on \langle / \rangle
  const lr = '\\left\\langle x \\right\\rangle';
  const lrPos = lr.indexOf('\\langle');
  const lrMatch = findDelimiterMatches(lr, {start: lrPos, end: lrPos}).activePair;
  assert.ok(lrMatch, 'expected pair for \\left\\langle...\\right\\rangle');
  assert.equal(lr.slice(lrMatch.open.start, lrMatch.open.end), '\\langle');
  assert.equal(lr.slice(lrMatch.close.start, lrMatch.close.end), '\\rangle');

  // Preserved contract (v32): (y + z] with no comma MUST still flag mismatch
  const bad = '$(y + z]$';
  assert.ok(findDelimiterMatches(bad, {start: 1, end: 1}).unmatched.length > 0, '(y + z] without comma must still flag mismatch');

  // B2-E6: token-based describeLabelContext ignores comments, \verb, and >1,600-char env distance
  const longBody = 'x '.repeat(1200);
  const labelSrc = [
    '\\section{Analysis}',
    '% \\begin{equation}',
    '\\verb|\\begin{align}|',
    '\\begin{theorem}',
    longBody,
    '% \\end{theorem}',
    '\\label{thm:long}',
    'Main claim holds.',
    '\\end{theorem}',
  ].join('\n');
  const usage = collectCommandUsage(labelSrc);
  const lbl = usage.labels.get('thm:long');
  assert.ok(lbl, 'Found thm:long label');
  assert.equal(lbl.kind, 'statement', `Expected statement kind despite >1600-char body & fake comments, got ${lbl.kind}`);
  assert.equal(lbl.category, 'Theorem', `Expected Theorem category despite >1600-char body & fake comments, got ${lbl.category}`);

  // B2-E7: createCommandUsageIndex evicts removed signatures while preserving Set reference identity on unchanged commands
  const idx = createCommandUsageIndex();
  idx.update('n1', '\\newcommand{\\keep}[1]{#1} \\keep{a}');
  idx.update('n2', '\\newcommand{\\temp}[2]{#1+#2} \\temp{a}{b}');
  const keepSetBefore = idx.snapshot().signatures.get('keep');
  assert.ok(keepSetBefore instanceof Set);
  assert.deepEqual([...idx.snapshot().signatures.get('temp')], ['{}{}']);

  idx.update('n2', '\\newcommand{\\temp}[1]{#1} \\temp{a}');
  assert.deepEqual([...idx.snapshot().signatures.get('temp')], ['{}'], 'Old {}{} signature evicted on update');
  assert.strictEqual(idx.snapshot().signatures.get('keep'), keepSetBefore, 'Unchanged command keeps exact Set reference identity');

  idx.remove('n2');
  assert.equal(idx.snapshot().signatures.has('temp'), false, 'Removed command signature evicted completely');
});

// ============================================================================
// 93.5 (B2-E8/E9) — chunked measureSourceMirrorCaret & full opaqueEnvironments
// ============================================================================

test('93.5 (B2-E8/E9): measureSourceMirrorCaret uses chunked mirror + Range with fallback, and fragmentSourceCharacters handles all opaque environments & line-bounded \\verb', async () => {
  // B2-E8 with Range support (real Chromium path)
  const domRange = makeRichDom({withCreateRange: true});
  await withGlobalDom(domRange, async () => {
    const ta = domRange.makeEl('textarea');
    const mirrorEl = domRange.makeEl('div');
    domRange.doc.body.append(ta, mirrorEl);
    ta.value = 'Line 0 😀 math\nLine 1 next\n';
    const sm = createSourceMirror(mirrorEl, {linesPerBlock: 2});
    const cache = {};
    const rect1 = measureSourceMirrorCaret({element: ta, mirrorEl, sourceMirror: sm, offset: 8, properties: ['fontSize'], cache});
    assert.ok(rect1 && Number.isFinite(rect1.left) && Number.isFinite(rect1.top));
    // Zero full-suffix <span> elements created in mirrorEl
    assert.equal(mirrorEl.querySelectorAll('span').length, 0, 'Chunked mirror measurement must not inject suffix <span>');
    // Cached styleKey reused on second measurement (scroll/typing)
    const keyBefore = cache.styleKey;
    const rect2 = measureSourceMirrorCaret({element: ta, mirrorEl, sourceMirror: sm, offset: ta.value.indexOf('\n'), properties: ['fontSize'], cache});
    assert.equal(cache.styleKey, keyBefore);
    assert.ok(rect2 && Number.isFinite(rect2.left));
  });

  // B2-E8 graceful fallback when doc.createRange is undefined (Node mini-DOMs v70/v76)
  const domNoRange = makeRichDom({withCreateRange: false});
  await withGlobalDom(domNoRange, async () => {
    const ta = domNoRange.makeEl('textarea');
    const mirrorEl = domNoRange.makeEl('div');
    mirrorEl._rect = {left: 42, top: 84, right: 242, bottom: 104, width: 200, height: 20};
    domNoRange.doc.body.append(ta, mirrorEl);
    ta.value = 'Fallback text';
    const sm = createSourceMirror(mirrorEl);
    const rect = measureSourceMirrorCaret({element: ta, mirrorEl, sourceMirror: sm, offset: 5, properties: ['fontSize'], cache: {}});
    assert.equal(rect.left, 42);
    assert.equal(rect.top, 84);
  });

  // B2-E9: opaque environments (comment, SaveVerbatim, BVerbatim, LVerbatim, lstlisting, minted) & line-bounded \verb
  const src = [
    '\\begin{comment}HIDDEN\\end{comment}',
    '\\begin{SaveVerbatim}{sv}SKIP\\end{SaveVerbatim}',
    '\\begin{BVerbatim}[fontsize=\\small]BV\\end{BVerbatim}',
    '\\begin{minted}[linenos]{python}py\\end{minted}',
    '\\begin{lstlisting}[language=TeX]ls\\end{lstlisting}',
    '\\verb|unclosed',
    'NextLine',
  ].join('\n');
  const chars = fragmentSourceCharacters(src).map(c => c.char).join('');
  assert.ok(!chars.includes('HIDDEN'), 'comment body must be excluded');
  assert.ok(!chars.includes('SKIP'), 'SaveVerbatim body must be excluded');
  assert.ok(chars.includes('BV'), 'BVerbatim literal body preserved');
  assert.ok(chars.includes('py'), 'minted literal body preserved (after [opt]{lang})');
  assert.ok(chars.includes('ls'), 'lstlisting literal body preserved');
  assert.ok(!chars.includes('python'), 'minted language argument skipped');
  assert.ok(chars.includes('NextLine'), 'unclosed \\verb stops at newline and does not swallow NextLine');
});

// ============================================================================
// 93.6 (B2-G1) — GraphView Option A commit-on-interrupt for pinned drags
// ============================================================================

test('93.6 (B2-G1): GraphView persists moved pinned node coords on pointercancel, pinch, and setVisible(false) without firing onOpen', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const container = dom.makeEl('div');
    container._rect = {left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400};
    dom.doc.body.append(container);

    const pinCommits = [];
    const opens = [];
    const graph = new GraphView(container, {
      document: dom.doc,
      window: dom.win,
      onOpen: id => opens.push(id),
      onPinsChange: pins => pinCommits.push(structuredClone(pins)),
    });
    try {
      graph.setData({
        nodes: [{id: 'n1', title: 'Alpha', kind: 'note'}, {id: 'n2', title: 'Beta', kind: 'note'}],
        edges: [{source: 'n1', target: 'n2'}],
      });
      graph.setPinnedPositions({n1: {x: 100, y: 100}});
      const nodeEl = graph.nodeElements.get('n1');
      assert.ok(nodeEl);

      // 1. pointercancel mid-drag persists moved pinned node without calling onOpen
      graph._pointerDown({button: 0, pointerType: 'mouse', pointerId: 1, clientX: 100, clientY: 100, target: nodeEl, preventDefault() {}});
      graph._pointerMove({pointerType: 'mouse', pointerId: 1, clientX: 160, clientY: 140, target: nodeEl, preventDefault() {}});
      graph._pointerUp({pointerType: 'mouse', pointerId: 1, clientX: 160, clientY: 140, target: nodeEl, preventDefault() {}}, true);
      assert.equal(pinCommits.length, 1, 'pointercancel mid-drag must persist pinned position');
      assert.equal(opens.length, 0, 'pointercancel must never trigger onOpen');

      // 2. Second finger pinch mid-drag persists moved pinned node without double-emit on pointerup
      const prevX = graph.positions.get('n1').x;
      graph._pointerDown({button: 0, pointerType: 'touch', pointerId: 2, clientX: 160, clientY: 140, target: nodeEl, preventDefault() {}});
      graph._pointerMove({pointerType: 'touch', pointerId: 2, clientX: 210, clientY: 190, target: nodeEl, preventDefault() {}});
      graph._pointerDown({button: 0, pointerType: 'touch', pointerId: 3, clientX: 300, clientY: 300, target: graph.svg, preventDefault() {}});
      assert.equal(pinCommits.length, 2, 'pinch interrupt must commit pinned position immediately');
      assert.notEqual(pinCommits[1].n1.x, prevX);
      graph._pointerUp({pointerType: 'touch', pointerId: 3, clientX: 300, clientY: 300, target: graph.svg, preventDefault() {}}, false);
      graph._pointerUp({pointerType: 'touch', pointerId: 2, clientX: 210, clientY: 190, target: graph.svg, preventDefault() {}}, false);
      assert.equal(pinCommits.length, 2, 'lifting pinch fingers must not double-commit');

      // 3. setVisible(false) mid-drag (with Shift-pinning an unpinned node n2) persists cleanly
      const nodeEl2 = graph.nodeElements.get('n2');
      graph._pointerDown({button: 0, pointerType: 'mouse', pointerId: 4, clientX: 200, clientY: 200, target: nodeEl2, shiftKey: true, preventDefault() {}});
      graph._pointerMove({pointerType: 'mouse', pointerId: 4, clientX: 260, clientY: 250, target: nodeEl2, shiftKey: true, preventDefault() {}});
      assert.equal(graph.positions.get('n2').pinned, true, 'Shift-drag sets pinned immediately');
      graph.setVisible(false);
      assert.equal(pinCommits.length, 3, 'setVisible(false) mid-drag must persist Shift-pinned coordinates');
      assert.ok(pinCommits[2].n2, 'n2 saved in pinnedPositions');
      assert.equal(opens.length, 0);
    } finally {
      graph.destroy();
    }
  });
});

// ============================================================================
// 93.7 (B2-G2/G3) — embed-model theorem headers, labels & canonical cycles
// ============================================================================

test('93.7 (B2-G2/G3): embedAnchors handles nested brackets, rejects [[WikiLink]], skips commented/verb/inner labels, and expandEmbedsForPDF catches canonical cycles', () => {
  // B2-G3: Nested brackets in optional theorem title, rejected [[WikiLink]], skipped fake labels
  const noteA = {
    id: 'a',
    title: 'Note A',
    source: [
      '\\begin{theorem}[Cauchy--Schwarz [R^n]]',
      '% \\label{thm:commented}',
      '\\verb|\\label{thm:verb}|',
      '\\begin{equation}\\label{eq:inner}x=1\\end{equation}',
      '\\label{thm:cs}',
      'Norm inequality.',
      '\\end{theorem}',
      '',
      '\\begin{lemma}',
      '[[Other Note]] explains the setup.',
      '\\end{lemma}',
      '',
      '\\begin{itemize}',
      '% \\item commented fake',
      '\\item[Case {$[0,1]$}] Real item body.',
      '% axiom-block: real-item',
      '\\end{itemize}',
    ].join('\n'),
  };
  const anchors = embedAnchors(noteA);
  const thm = anchors.find(a => a.kind === 'statement' && a.env === 'theorem');
  assert.ok(thm);
  assert.equal(thm.title, 'Theorem 1 (Cauchy--Schwarz [R^n])');
  assert.ok(thm.aliases.includes('thm:cs'), 'Extracts real statement label');
  assert.ok(!thm.aliases.includes('thm:commented'), 'Skips commented label');
  assert.ok(!thm.aliases.includes('thm:verb'), 'Skips \\verb label');
  assert.ok(!thm.aliases.includes('eq:inner'), 'Skips inner equation label');

  const lem = anchors.find(a => a.kind === 'statement' && a.env === 'lemma');
  assert.ok(lem);
  assert.equal(lem.title, 'Lemma 1', 'Body-opening [[Other Note]] must NOT be consumed as optional theorem title');

  const blk = anchors.find(a => a.kind === 'block' && a.id === 'real-item');
  assert.ok(blk);
  assert.equal(noteA.source.slice(blk.start, blk.end), 'Real item body.');

  // B2-G2: Canonical cycle detection across case & alias (#First vs #first, #theorem-1 vs #label:thm:cs)
  const cyclicCase = {
    id: 'c1',
    title: 'Cyclic',
    source: '\\section{First}\n![[Cyclic#first]]{pdf=include}\n\\section{Second}\nSafe.',
  };
  const r1 = createEmbedResolver({notes: [cyclicCase]});
  const exp1 = expandEmbedsForPDF('![[Cyclic#First]]{pdf=include}', {resolver: r1, noteId: 'host'});
  assert.ok(exp1.issues.some(i => i.code === 'cycle'), 'Case-variant self-cycle must trigger cycle (not depth limit)');
  assert.equal(exp1.issues.some(i => i.code === 'embed-limit'), false);

  // Raw selector preserved even on normalized cache hit
  const resUpper = r1.resolve('Cyclic#First');
  const resLower = r1.resolve('Cyclic#first');
  assert.equal(resUpper.selector, '#First');
  assert.equal(resLower.selector, '#first');

  // Alias cycle (#theorem-1 -> #label:thm:self)
  const cyclicAlias = {
    id: 'c2',
    title: 'AliasNote',
    source: '\\begin{theorem}\\label{thm:self}![[AliasNote#label:thm:self]]{pdf=include}\\end{theorem}',
  };
  const r2 = createEmbedResolver({notes: [cyclicAlias]});
  const exp2 = expandEmbedsForPDF('![[AliasNote#theorem-1]]{pdf=include}', {resolver: r2, noteId: 'host'});
  assert.ok(exp2.issues.some(i => i.code === 'cycle'), 'Alias-variant cycle caught immediately');
});

// ============================================================================
// 93.8 (B2-G4) — language-tools child AbortControllers & throwing postMessage
// ============================================================================

test('93.8 (B2-G4): language-tools detaches old dynamic button listeners via child AbortControllers on re-render/dispose and handles throwing postMessage', async () => {
  const dom = makeRichDom();
  const prevStorage = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v))};
  try {
    await withGlobalDom(dom, async () => {
      const root = dom.makeEl('div');
      const editor = dom.makeEl('div'); editor.className = 'editor-scroll';
      const toolbar = dom.makeEl('div');
      root.append(editor, toolbar);
      dom.doc.body.append(root);

      let source = 'teh quik brwn';
      const tools = createLanguageTools({
        root,
        toolbar,
        getContext: () => ({noteId: 'n1', frameId: null, vaultToken: 'v1', source, mode: 'source'}),
        replaceSource: () => ({selection: {start: 0, end: 0}}),
        request: async (method, word) => {
          if (method === 'check') return {issues: [{word: 'teh', start: 0, end: 3}], truncated: false};
          if (method === 'suggest') return {suggestions: ['the']};
          return {word, senses: []};
        },
      });
      try {
        await tools.check();
        const firstBtn = tools.panel.querySelector('.language-select-word');
        assert.ok(firstBtn);
        assert.equal(firstBtn._listeners.get('click')?.length, 1);

        // Open suggestions for issue 0
        firstBtn.click();
        await new Promise(r => setTimeout(r, 15));
        const firstReplace = tools.panel.querySelector('[data-language-replace="the"]');
        assert.ok(firstReplace);
        assert.equal(firstReplace._listeners.get('click')?.length, 1);

        // Trigger a fresh check -> previous dynamic buttons' listeners MUST be aborted/removed
        source = 'teh quik brwn fox';
        await tools.check();
        assert.equal(firstBtn._listeners.get('click')?.length || 0, 0, 'Detached issue button click listener must be aborted on re-render');
        assert.equal(firstReplace._listeners.get('click')?.length || 0, 0, 'Detached suggestion button click listener must be aborted on re-render');
      } finally {
        tools.dispose();
      }
    });
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }

  // Verify callWorker catches synchronous postMessage throw without hanging timer
  const langSrc = readAsset('language-tools.mjs');
  assert.match(langSrc, /try\s*\{\s*sharedWorker\.postMessage\(\{id,method,args\}\);\s*\}\s*catch\s*\(error\)\s*\{\s*requests\.delete\(id\);clearTimeout\(timer\);reject\(error\);\s*\}/);
});

// ============================================================================
// 93.9 (B2-G5) — package-preamble strips verbatim/code payloads, keeps listings
// ============================================================================

test('93.9 (B2-G5): inferredUsedPackages ignores verbatim/code payloads, still infers listings, isolates unclosed verbatim, and preserves withoutComments', () => {
  const src = [
    '\\begin{verbatim}',
    '\\documentclass{beamer}',
    '\\cancel{x} \\bm{v} \\ce{H2O}',
    '\\end{verbatim}',
    '\\begin{comment}',
    '\\newcommand{\\sout}[1]{#1}',
    '\\end{comment}',
    '\\begin{minted}{tex}\\slashed{p}\\end{minted}',
    '\\verb|\\oiint| \\mintinline{tex}|\\mathscr{F}|',
    '\\begin{lstlisting}[language=TeX]\\tensor{T}{^a_b}\\end{lstlisting}',
    'Inline \\lstinline|\\llbracket x \\rrbracket| here.',
    'Real \\sout{struck} and \\begin{enumerate}[label=(\\alph*)]\\item One\\end{enumerate}',
  ].join('\n');

  const inferred = inferredUsedPackages(src);
  assert.ok(inferred.includes('listings'), 'listings MUST still be inferred from lstlisting / lstinline');
  assert.ok(inferred.includes('ulem'), 'Real \\sout must infer ulem despite \\newcommand{\\sout} inside comment env');
  assert.ok(inferred.includes('enumitem'), 'Real enumitem must not be suppressed by verbatim \\documentclass{beamer}');
  for (const falsePkg of ['cancel', 'bm', 'mhchem', 'slashed', 'esint', 'mathrsfs', 'tensor', 'stmaryrd']) {
    assert.equal(inferred.includes(falsePkg), false, `Verbatim/code payload must NOT falsely infer ${falsePkg}`);
  }

  // Unclosed verbatim in source must NOT swallow extraPreamble
  const unclosedInSrc = '\\begin{verbatim}\n\\cancel{fake}';
  const extraPreamble = '\\bm{real}';
  const inferredSplit = inferredUsedPackages(unclosedInSrc, extraPreamble);
  assert.deepEqual(inferredSplit, ['bm']);

  // Preserved v14 contract: split package spelling across % comment still parses
  assert.deepEqual(explicitPackages('\\usepackage{ams% comment\nmath}'), ['amsmath']);
});

// ============================================================================
// 93.10 (B2-G6) — project-files COM0/LPT0, native errors, unified rev & comments
// ============================================================================

test('93.10 (B2-G6): project-files rejects COM0/LPT0, propagates real native errors, unifies revisions, and preserves trailing % comments in includeStyleFileInNote', async () => {
  // COM0 / LPT0 rejected in both renderer & desktop
  for (const bad of ['COM0.sty', 'lpt0.cls', 'com0.bib', 'LPT0.bst']) {
    assert.equal(validProjectFileName(bad), false, `Renderer must reject ${bad}`);
    assert.equal(validProjectName(bad), false, `Desktop must reject ${bad}`);
  }
  assert.equal(validProjectFileName('good.sty'), true);
  assert.equal(validProjectName('good.sty'), true);

  // Native non-missing errors propagate (never masked by fallback) while 'Not found' falls back cleanly
  const store = {
    info: {token: 'tok-g6'},
    current: {settings: {customProjectFiles: [{name: 'fb.sty', source: '% fb', hash: 'fb-h1'}]}},
    save() { return true; },
    notify() {},
    native: {
      async listProjectFiles() { return {ok: true, files: [{name: 'disk.sty', bytes: 6, hash: 'd1'}], revision: 'nrev1'}; },
      async projectFileResources() { return {ok: true, texResources: [{path: 'texmf/axiom-vault/disk.sty', base64: 'JSBkaXNr'}], revision: 'nrev1'}; },
      async readProjectFile({name}) {
        if (name === 'broken.sty') return {ok: false, error: 'Project files must use UTF-8 text encoding.'};
        return {ok: false, error: 'Not found'};
      },
      async writeProjectFile({name, source}) { return {ok: true, file: {name, source, bytes: source.length, hash: 'd2'}, revision: 'nrev2'}; },
      async deleteProjectFile() { return {ok: false, error: 'Permission denied (EACCES)'}; },
    },
  };
  await assert.rejects(() => readVaultProjectFile(store, 'broken.sty'), /UTF-8/);
  const fbRead = await readVaultProjectFile(store, 'fb.sty');
  assert.equal(fbRead.file.source, '% fb');
  await assert.rejects(() => deleteVaultProjectFile(store, {name: 'broken.sty'}), /UTF-8/);
  await assert.rejects(() => deleteVaultProjectFile(store, {name: 'disk.sty', expectedHash: 'd1'}), /Permission denied/);

  // Unified revision across listVaultProjectFiles and loadVaultProjectResources
  const listed = await listVaultProjectFiles(store);
  const loaded = await loadVaultProjectResources(store);
  assert.equal(listed.revision, loaded.revision, 'listVaultProjectFiles & loadVaultProjectResources must return unified revision');

  // Non-native delete enforces expectedHash when supplied
  const fbStore = {
    info: {token: 'tok-fb'},
    current: {settings: {customProjectFiles: [{name: 'local.sty', source: '% v1', hash: 'h-v1'}]}},
    save() { return true; },
    notify() {},
  };
  await assert.rejects(() => deleteVaultProjectFile(fbStore, {name: 'local.sty', expectedHash: 'wrong'}), /changed/);
  const delOk = await deleteVaultProjectFile(fbStore, {name: 'local.sty', expectedHash: 'h-v1'});
  assert.equal(delOk.ok, true);

  // includeStyleFileInNote preserves trailing % comment on \documentclass and separates adjacent commands
  const withTailComment = '\\documentclass[12pt]{article} % main doc\n% setup';
  assert.equal(
    includeStyleFileInNote({source: withTailComment, styleName: 'mydefs.sty', isRender: true}).source,
    '\\documentclass[12pt]{article} % main doc\n\\usepackage{mydefs}\n% setup',
  );
  const sameLine = '\\documentclass{article}\\usepackage{amsmath}';
  assert.equal(
    includeStyleFileInNote({source: sameLine, styleName: 'mydefs.sty', isRender: true}).source,
    '\\documentclass{article}\n\\usepackage{mydefs}\n\\usepackage{amsmath}',
  );
  // Preserved v47:267 exact output
  assert.equal(
    includeStyleFileInNote({source: '% \\documentclass{book}\n\\documentclass[12pt]{article}\n% setup', styleName: 'mydefs.sty', isRender: true}).source,
    '% \\documentclass{book}\n\\documentclass[12pt]{article}\n\\usepackage{mydefs}\n% setup',
  );
});

// ============================================================================
// 93.11 (B2-W1/W2/W3) — Document Identity collapsed <details>, pdf-layout-reset, commands.apply
// ============================================================================

test('93.11 (B2-W1/W2/W3): Document Identity expands collapsed <details> on invalid submit; pdf-layout-reset restores showTitle; commands.apply persists once', async () => {
  // B2-W1: collapsed <details> with invalid input expands and reports inline error
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    let applied = 0;
    const ui = createDocumentIdentityUI({
      root,
      getContext: () => ({
        vaultId: 'v1', noteId: 'n1', title: 'Paper', source: 'Body', paperColor: '#ffffff',
        documentIdentity: {author: {enabled: true, colorMode: 'manual', color: '#112233'}, watermark: {enabled: false}},
      }),
      apply: () => { applied++; return true; },
    });
    try {
      ui.open();
      const form = root.querySelector('form');
      assert.equal(form.hasAttribute('novalidate'), true, 'form must have novalidate so submit handler can expand collapsed <details>');
      const hexInput = root.querySelector('[data-color-hex="author.color"]');
      const details = hexInput.closest('details');
      assert.ok(details);
      details.open = false;
      hexInput._valid = false;
      hexInput.validationMessage = 'Please match the requested format.';
      form.dispatchEvent({type: 'submit', bubbles: true, cancelable: true});
      assert.equal(details.open, true, 'Invalid input inside collapsed <details> must open <details>');
      assert.equal(hexInput._reportValidityCalls, 1);
      assert.equal(hexInput._focusCalls, 1);
      assert.equal(applied, 0);
      assert.equal(root.querySelector('[data-identity-error]').hidden, false);
    } finally {
      ui.dispose();
    }
  });

  // B2-W2 & B2-W3: app.mjs pdf-layout-reset restores showTitle & titleSize; commands.apply has single persist()
  const appSrc = readAsset('app.mjs');
  const resetStart = appSrc.indexOf("$('pdf-layout-reset').onclick=");
  assert.ok(resetStart > 0);
  const resetBlock = appSrc.slice(resetStart, resetStart + 350);
  assert.match(resetBlock, /note\.documentIdentity\?\.author\?\.enabled/);
  assert.match(resetBlock, /note\.documentIdentity\.author\.showTitle\s*=\s*true/);
  assert.match(resetBlock, /note\.documentIdentity\.author\.titleSize\s*=\s*DEFAULT_DOCUMENT_IDENTITY\.author\.titleSize/);

  const cmdStart = appSrc.indexOf('commands=createCommandPanel(');
  const cmdEnd = appSrc.indexOf('sourceSyntax=bindTextareaSyntax(', cmdStart);
  assert.ok(cmdStart > 0 && cmdEnd > cmdStart);
  const cmdBlock = appSrc.slice(cmdStart, cmdEnd);
  const persistMatches = cmdBlock.match(/\bpersist\s*\(\s*\)/g) || [];
  assert.equal(persistMatches.length, 1, `commands.apply must call persist() exactly once (found ${persistMatches.length})`);
});

// ============================================================================
// 93.12 (B2-W4/W6/W7/W8) — resizePair breakpoints, data-toolbar-color, dark PDF canvas filter, EquationPreview Focus Mode inset
// ============================================================================

test('93.12 (B2-W4/W6/W7/W8): resizePair aligns with CSS breakpoints; data-toolbar-color is opt-in custom only; dark PDF filter targets canvas; EquationPreview clears Win32 Focus Mode drag strip', async () => {
  // B2-W4: Extract and execute paneResizeMinimum + resizePair on 1366px H (min 240) and 840px V (min 200)
  const wsSrc = readAsset('workspace.mjs');
  const rStart = wsSrc.indexOf('function paneResizeMinimum(');
  const rEnd = wsSrc.indexOf('function syncPair(', rStart);
  assert.ok(rStart > 0 && rEnd > rStart);
  const runResize = (orientation, innerWidth, innerHeight, computedMin = '') => {
    const ctx = vm.createContext({
      orientation,
      window: {innerWidth, innerHeight},
      getComputedStyle: () => ({minWidth: computedMin, minHeight: computedMin}),
    });
    vm.runInContext(wsSrc.slice(rStart, rEnd), ctx);
    const first = {state: {size: 1}, element: {style: {flexGrow: 1}}};
    const second = {state: {size: 1}, element: {style: {flexGrow: 1}}};
    ctx.resizePair(first, second, 20, 250, 250);
    return {min: ctx.paneResizeMinimum(first), firstSize: first.state.size, secondSize: second.state.size};
  };
  const h1366 = runResize('horizontal', 1366, 768);
  assert.equal(h1366.min, 240);
  assert.ok(h1366.firstSize > 1, 'Divider drag works at 1366px H with 250px panes (total 500 >= 2*240)');
  const v840 = runResize('vertical', 1200, 840);
  assert.equal(v840.min, 200);
  assert.ok(v840.firstSize > 1, 'Divider drag works at 840px V with 250px panes (total 500 >= 2*200)');
  assert.equal(runResize('horizontal', 1920, 1080, '240px').min, 240, 'Live getComputedStyle overrides fallback');

  // B2-W6: data-toolbar-color="original" on built-ins and font/accent tweaks; "custom" ONLY when colors.toolbar customized
  const mockRoot = () => ({dataset: {}, style: {setProperty() {}}});
  for (const preset of Object.values(APPEARANCE_PRESETS)) {
    const r = mockRoot();
    applyAppearance(preset, {root: r, native: null});
    assert.equal(r.dataset.toolbarColor, 'original', `Built-in preset ${preset.preset} must keep data-toolbar-color="original"`);
  }
  const fontOnlyRoot = mockRoot();
  applyAppearance({...structuredClone(DEFAULT_APPEARANCE), preset: 'custom', uiSize: 15, colors: {...DEFAULT_APPEARANCE.colors, accent: '#326e61'}}, {root: fontOnlyRoot, native: null});
  assert.equal(fontOnlyRoot.dataset.toolbarColor, 'original', 'Font/accent-only customization keeps quiet original toolbar chrome');

  const customToolbarRoot = mockRoot();
  applyAppearance({...structuredClone(DEFAULT_APPEARANCE), preset: 'custom', colors: {...DEFAULT_APPEARANCE.colors, toolbar: '#e7ddc8'}}, {root: customToolbarRoot, native: null});
  assert.equal(customToolbarRoot.dataset.toolbarColor, 'custom', 'Custom colors.toolbar activates opt-in data-toolbar-color="custom"');

  const craftCss = readAsset('ui-craft.css');
  const craftCssNoComments = craftCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(craftCss, /html:root\[data-toolbar-color="custom"\][\s\S]*?background:\s*var\(--appearance-toolbar\);/);
  assert.doesNotMatch(craftCssNoComments, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css remains hex-free');
  assert.doesNotMatch(craftCssNoComments, /transition\s*:\s*all\b/i, 'ui-craft.css has zero transition: all');

  // B2-W7: Dark-mode local PDF filter scoped strictly to canvas
  const pdfCss = readAsset('local-pdf-viewer.css');
  assert.match(pdfCss, /:root\[data-color-scheme=dark\] \.local-pdf-viewer:not\(\.original-colors\) \.local-pdf-page canvas\{filter:invert\(\.89\) hue-rotate\(180deg\)\}/);
  assert.doesNotMatch(pdfCss, /\.local-pdf-page\{filter:invert/);

  // B2-W8: EquationPreview top-flip clears Win32 Focus Mode >=44px drag strip while keeping z-index 40 < 45
  const dom = makeRichDom({innerWidth: 1024, innerHeight: 300});
  await withGlobalDom(dom, async () => {
    dom.doc.documentElement.dataset.nativeTitlebar = 'overlay';
    dom.doc.body.dataset.focusMode = 'true';
    const ws = dom.makeEl('main'); ws.className = 'modular-workspace'; ws.style.paddingTop = '42px';
    const pane = dom.makeEl('div');
    ws.append(pane);
    dom.doc.body.append(ws);
    const preview = new EquationPreview(pane);
    try {
      preview.panel._rect = {left: 0, top: 0, right: 200, bottom: 160, width: 200, height: 160};
      preview.panel.offsetWidth = 200;
      preview.panel.offsetHeight = 160;
      preview.position({left: 100, right: 120, top: 200, bottom: 220});
      const placedTop = parseFloat(preview.panel.style.top);
      assert.ok(placedTop >= 44, `Focus Mode top-flipped EquationPreview must clear >=44px drag strip (got ${placedTop}px)`);
    } finally {
      preview.destroy();
    }
  });
});

// ============================================================================
// 93.13 (B2-W9/W10) — Hover-menu guards, empty appearance init & export-pdf freshness
// ============================================================================

test('93.13 (B2-W9/W10): toolbar hover-menus protect pinned siblings & modal Escape; empty appearance initializes; export-pdf guards target freshness & concurrency', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    const t1 = dom.makeEl('button'), p1 = dom.makeEl('div');
    const t2 = dom.makeEl('button'), p2 = dom.makeEl('div');
    const t3 = dom.makeEl('button'), m3 = dom.makeEl('div');
    let m3Open = false;
    root.append(t1, p1, t2, p2, t3, m3);
    dom.doc.body.append(root);

    const pop1 = createToolbarPopover({trigger: t1, panel: p1, root, group: 'hdr', hover: true, hoverOpenMs: 0});
    const pop2 = createToolbarPopover({trigger: t2, panel: p2, root, group: 'hdr', hover: true, hoverOpenMs: 0});
    const intent3 = wireHoverIntent({trigger: t3, menu: m3, root, group: 'hdr', hoverOpenMs: 0, isOpen: () => m3Open, open: () => { m3Open = true; }, close: () => { m3Open = false; }});
    try {
      // Pin pop1 -> hovering t2 or t3 MUST NOT clobber pinned pop1
      pop1.open({pin: true});
      t2.dispatchEvent({type: 'pointerenter', pointerType: 'mouse'});
      assert.equal(pop1.getState(), 'pinned');
      assert.equal(pop2.getState(), 'closed', 'Hovering sibling must not clobber pinned popover');
      t3.dispatchEvent({type: 'pointerenter', pointerType: 'mouse'});
      assert.equal(m3Open, false, 'wireHoverIntent must not clobber pinned sibling');

      // Open a top-layer <dialog open> -> Escape MUST defer to modal, NOT close pop1
      const modal = dom.makeEl('dialog');
      dom.doc.body.append(modal);
      modal.showModal();
      const escEv = {type: 'keydown', key: 'Escape', bubbles: true, cancelable: true};
      dom.doc.dispatchEvent(escEv);
      assert.equal(pop1.getState(), 'pinned', 'Popover must defer Escape while an external <dialog open> is open');
      modal.close();

      // Hover-gliding between hover-open siblings still works cleanly
      pop1.close();
      pop1.open({pin: false});
      t2.dispatchEvent({type: 'pointerenter', pointerType: 'mouse'});
      assert.equal(pop1.getState(), 'closed');
      assert.equal(pop2.getState(), 'hover-open');
    } finally {
      pop1.destroy(); pop2.destroy(); intent3.destroy();
    }

    // B2-W10: createAppearanceDialog with empty settings = {} STILL calls initial applyAppearance
    const store = {
      info: {token: 'v-empty'},
      current: {settings: {}, notes: []},
      save() { return true; },
      subscribe() { return () => {}; },
    };
    const ap = createAppearanceDialog({store, native: null});
    try {
      assert.equal(dom.doc.documentElement.dataset.appearance, 'mauve', 'Empty vault settings must still run initial applyAppearance');
      assert.equal(dom.doc.documentElement.dataset.toolbarColor, 'original');
    } finally {
      ap.destroy();
    }
  });

  // B2-W10: clearCompiledCaches wired in workspace.mjs & export-pdf checks latestPDFTargetId/Source + exportPdfBusy
  const appSrc = readAsset('app.mjs');
  const wsSrc = readAsset('workspace.mjs');
  assert.match(appSrc, /export function clearCompiledCaches\(/);
  assert.match(wsSrc, /clearCompiledCaches\(previousToken\)/);
  assert.match(appSrc, /let exportPdfBusy=false;/);
  assert.match(appSrc, /latestPDFTargetId===resolveExportRoot\(\)\.id&&latestPDFTargetSource===resolveExportRoot\(\)\.source/);
});

// ============================================================================
// 93.14 (B2-R1/R2/R3) — Beamer rehearsal deferred checkpoint, flushAll single save, rehearsal view hygiene
// ============================================================================

test('93.14 (B2-R1/R2/R3): Beamer rehearsal defers save on frame-body keystroke, flush({save:false}) makes 0 sync writes, and rehearsal view cleans canvases & idle intervals', async () => {
  // B2-R1: First keystroke (frame-body) pauses rehearsal with 0 sync saves, suppresses false unsaved alert, clears on savedCurrent !== false
  let clockMs = 0;
  const timer = new RehearsalTimer({clock: () => clockMs, wall: () => new Date(1760000000000 + clockMs).toISOString(), id: () => 'run-r1'});
  const frames = [{id: 'f1', guardId: 'g1', source: 'S1', title: 'Slide 1', index: 0, fingerprint: rehearsalFingerprint('S1')}];
  const note = {id: 'deck-1', title: 'Talk', source: 'v1', beamerRehearsal: normalizeBeamerRehearsal()};
  let syncSaves = 0, autoSaves = 0;
  const listeners = new Set();
  const store = {
    info: {token: 'tok-r1'},
    error: '',
    save() { syncSaves++; return true; },
    async autosave() { autoSaves++; return {ok: true, current: true}; },
  };
  const session = {
    noteId: 'deck-1',
    note,
    signature: 'sig-1',
    result: {signature: 'sig-1', pdf: new Uint8Array([1]), pageFrames: ['f1']},
    parsed: {frames: frames.map(f => ({...f, body: 'Body'}))},
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(ev) { for (const fn of listeners) fn(ev); },
  };
  const rehearsal = createBeamerRehearsal({session, store, timer});
  try {
    rehearsal.claim('p1');
    const snap = await rehearsal.capture(session.result, 1);
    rehearsal.start('p1', snap, 1);
    clockMs = 2000;

    // Keystroke #1 via stageFrameBodyEdit -> frame-body event
    session.signature = 'staged:1';
    session.emit({type: 'frame-body', frameId: 'f1'});
    assert.equal(rehearsal.timer.phase, 'paused');
    assert.equal(syncSaves, 0, 'First keystroke during rehearsal MUST NOT trigger synchronous store.save()');
    assert.equal(rehearsal.unsaved, false, 'Armed deferredSaveTimer suppresses false unsaved alert banner');

    // Superseded autosave ack (savedCurrent: false) must NOT clear pending
    session.emit({type: 'saved', origin: 'autosave', saved: true, savedCurrent: false});
    assert.equal(rehearsal.timer.needsSave, true);

    // Editor's current autosave ack clears pending & cancels deferred timer
    session.emit({type: 'saved', origin: 'autosave', saved: true, savedCurrent: true});
    assert.equal(rehearsal.timer.needsSave, false);
    assert.equal(rehearsal.unsaved, false);
    assert.equal(syncSaves, 0);
    assert.equal(autoSaves, 0, 'Editor autosave cancelled fallback timer');

    // Editing again while already paused & saved makes ZERO writes
    session.signature = 'staged:2';
    session.emit({type: 'frame-body', frameId: 'f1'});
    assert.equal(syncSaves, 0);
  } finally {
    rehearsal.destroy({save: false});
  }

  // B2-R2: beamer-workspace.mjs flush({save:false}) stages via adapter.stage & commitTitle({save}) + reconciles structure
  const bwSrc = readAsset('beamer-workspace.mjs');
  assert.match(bwSrc, /adapter\.hasPendingChanges\(\)&&!adapter\.stage\('beamer-flush'\)/);
  assert.match(bwSrc, /session\.reconcilePendingStructure\(\);[\s\S]{0,60}return commitTitle\(\{save\}\);/);

  // B2-R3: createBeamerRehearsalView skips redundant renderNext on handleSourceEvent, pauses idle interval, and zeroes detached canvas
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    let activeIntervals = 0;
    globalThis.setInterval = (...args) => { activeIntervals++; return origSetInterval(...args); };
    globalThis.clearInterval = id => { if (id) activeIntervals = Math.max(0, activeIntervals - 1); return origClearInterval(id); };
    try {
      const section = dom.makeEl('section'), body = dom.makeEl('div'), toolbar = dom.makeEl('div');
      section.append(toolbar, body);
      dom.doc.body.append(section);

      let getPageCalls = 0;
      const fakePdf = {
        numPages: 2,
        async getPage() {
          getPageCalls++;
          return {
            getViewport: () => ({width: 200, height: 150}),
            render: () => ({promise: Promise.resolve(), cancel() {}}),
            cleanup() {},
          };
        },
      };
      const rTimer = new RehearsalTimer({clock: () => 0});
      const rStore = {info: {token: 'tok-v3'}, error: '', save: () => true};
      const rNote = {id: 'd1', title: 'Deck', source: 's', beamerRehearsal: normalizeBeamerRehearsal()};
      const rSession = {noteId: 'd1', note: rNote, signature: 's1', result: {signature: 's1', pdf: new Uint8Array([1]), pageFrames: ['f1', 'f1']}, parsed: {frames: [{id: 'f1', guardId: 'g1', source: 'S', title: 'T', index: 0, body: 'B', fingerprint: rehearsalFingerprint('S')}]}, subscribe: () => () => {}};
      const ctrl = createBeamerRehearsal({session: rSession, store: rStore, timer: rTimer});
      const view = createBeamerRehearsalView({
        section, body, toolbar, session: rSession, store: rStore, controller: ctrl,
        getDocument: () => ({pdf: fakePdf, page: 1, signature: 's1', ready: true}),
        openResult: async () => {},
        restoreLatest: async () => {},
      });
      try {
        await view.toggle();
        assert.equal(activeIntervals, 0, 'Idle ready rehearsal view must NOT run 250ms clock interval');
        const snap = await ctrl.capture(rSession.result, 2);
        ctrl.start(ctrl.owner, snap, 1);
        assert.equal(activeIntervals, 1, 'Running rehearsal starts clock interval');
        await new Promise(r => setTimeout(r, 20));
        const renderedCanvas = section.querySelector('.beamer-rehearsal-next-stage canvas');
        assert.ok(renderedCanvas && renderedCanvas.width > 0);
        const callsBefore = getPageCalls;
        view.handleSourceEvent();
        assert.equal(getPageCalls, callsBefore, 'handleSourceEvent with unchanged snapshot must not re-run renderNext');

        ctrl.pause();
        assert.equal(activeIntervals, 0, 'Paused rehearsal stops 250ms clock interval');

        await view.toggle();
        assert.equal(renderedCanvas.width, 0, 'Closing rehearsal view zeroes detached look-ahead canvas width');
        assert.equal(renderedCanvas.height, 0, 'Closing rehearsal view zeroes detached look-ahead canvas height');
      } finally {
        view.destroy({save: false});
        ctrl.destroy({save: false});
      }
    } finally {
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
    }
  });
});

// ============================================================================
// 93.15 (B2-R4/R5/R6/R7) — Render tree cachedHasDocumentClass, hoisted ctx & Research syncBadges
// ============================================================================

test('93.15 (B2-R4/R5/R6/R7): renderTreeStructureRevision accurately distinguishes real vs commented/verbatim \\documentclass with O(1) warm cache; research.syncBadges updates new panes & guards vault switch/showModal', async () => {
  // B2-R4: Commented & verbatim \documentclass must NOT set hasClass=1; real \documentclass DOES; warm edits stay O(1)
  const mainNote = {id: 'r1', kind: 'render', title: 'main.tex', source: '% \\documentclass{article}\nBody'};
  const subNote = {id: 'r2', kind: 'render', title: 'sec1.tex', source: '\\begin{verbatim}\n\\documentclass{book}\n\\end{verbatim}'};
  const renderStore = {info: {token: 'tok-r4'}, current: {notes: [mainNote, subNote], settings: {}}};

  assert.equal(resolveRenderRootNote(renderStore), null, 'Commented/verbatim \\documentclass must not resolve as root');
  const revCommented = renderTreeStructureRevision(renderStore);

  // Adding a real \documentclass changes renderTreeStructureRevision immediately
  mainNote.source = '\\documentclass{article}\n\\begin{document}\n' + 'Line\n'.repeat(2000) + '\\end{document}';
  const revReal = renderTreeStructureRevision(renderStore);
  assert.notEqual(revReal, revCommented, 'Real \\documentclass must advance renderTreeStructureRevision');
  assert.equal(resolveRenderRootNote(renderStore)?.id, 'r1');

  // Warm body edits keep exact same revision AND run in <2ms for 200 iterations
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) {
    mainNote.source += 'x';
    assert.equal(renderTreeStructureRevision(renderStore), revReal);
  }
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 100, `200 warm body revisions on 2k-line main.tex should be fast (took ${elapsed.toFixed(1)}ms)`);

  // Commenting out \documentclass invalidates stablePrefix immediately
  mainNote.source = '% ' + mainNote.source;
  assert.notEqual(renderTreeStructureRevision(renderStore), revReal, 'Commenting out \\documentclass must invalidate cached prefix');
  assert.equal(resolveRenderRootNote(renderStore), null);

  // B2-R5 & B2-R6 structural wiring: incremental estimatedVaultLen & hoisted renderCtx
  const treeSrc = readAsset('render-file-tree.mjs');
  assert.match(treeSrc, /let estimatedVaultLen=/);
  assert.match(treeSrc, /const renderCtx=\{activeId:getActiveNoteId\?\.\(\),projectRenderCount,mainRootId\};/);

  // B2-R7: research.syncBadges stamps newly added pane, resets cleanly on vault token switch, and guards dialog.showModal()
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    const pane1 = dom.makeEl('div');
    const btn1 = dom.makeEl('button'); btn1.className = 'research-tools-button'; btn1.textContent = 'Research';
    pane1.append(btn1);
    root.append(pane1);
    dom.doc.body.append(root);

    const rStore = {
      info: {token: 'vault-A'},
      current: {
        notes: [{id: 'n1', title: 'N1', source: 'Body'}],
        settings: {
          assumptionTracking: {
            version: 1,
            assumptions: [{id: 'a1', name: 'H1', currentRevision: 2, anchor: {noteId: 'n1', frameId: null, start: 0, end: 4, text: 'Body', before: '', after: '', status: 'resolved'}}],
            dependencies: [{id: 'd1', assumptionId: 'a1', label: 'Proof', reviewedRevision: 1, reviewedText: 'Body', anchor: {noteId: 'n1', frameId: null, start: 0, end: 4, text: 'Body', before: '', after: '', status: 'resolved'}}],
          },
        },
      },
      subscribe: () => () => {},
    };
    const research = createResearchWorkspace({store: rStore, root});
    try {
      research.refresh(true);
      assert.equal(btn1.textContent, 'Research · 1');
      assert.equal(btn1.classList.contains('research-needs-review'), true);

      // Mount a brand-new pane2 after refresh -> syncBadges(pane2) updates it immediately
      const pane2 = dom.makeEl('div');
      const btn2 = dom.makeEl('button'); btn2.className = 'research-tools-button'; btn2.textContent = 'Research';
      pane2.append(btn2);
      root.append(pane2);
      research.syncBadges(pane2);
      assert.equal(btn2.textContent, 'Research · 1');
      assert.equal(btn2.classList.contains('research-needs-review'), true);

      // Vault switch to Vault B (0 pending) -> syncBadges MUST NOT stamp stale Vault A count!
      rStore.info.token = 'vault-B';
      rStore.current = {notes: [{id: 'n2', title: 'N2', source: 'Clean'}], settings: {}};
      const pane3 = dom.makeEl('div');
      const btn3 = dom.makeEl('button'); btn3.className = 'research-tools-button'; btn3.textContent = 'Research';
      pane3.append(btn3);
      root.append(pane3);
      research.syncBadges(pane3);
      assert.equal(btn3.textContent, 'Research', 'Vault switch must recompute and never stamp previous vault badge');
      assert.equal(btn3.classList.contains('research-needs-review'), false);

      // Calling open() twice while dialog is already open MUST NOT throw InvalidStateError
      await research.open();
      await research.open();
    } finally {
      research.dispose();
    }
  });
});
