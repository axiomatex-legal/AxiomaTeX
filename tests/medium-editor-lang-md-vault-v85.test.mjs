import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {enclosingMacrosAt} from '../app/src/main/assets/latex-suite.mjs';
import {createEditorTools, readClipboardItems} from '../app/src/main/assets/editor-tools.mjs';
import {convertMarkdown} from '../app/src/main/assets/markdown-import-core.mjs';
import {proseWords} from '../app/src/main/assets/language-core.mjs';
import {
  listVaultProjectFiles,
  readVaultProjectFile,
  saveVaultProjectFile,
  deleteVaultProjectFile,
  createProjectFilesUI,
} from '../app/src/main/assets/project-files.mjs';
import {indexPDFText, highlightQuadrilaterals} from '../app/src/main/assets/pdf-highlights.mjs';
import {localPDFTextIndex, captureLocalPDFSelection} from '../app/src/main/assets/local-pdf-selection.mjs';
import {normalizePDFAnnotation} from '../app/src/main/assets/pdf-annotations.mjs';
import {
  portableNoteNeedsCopy,
  copyPortableNoteExtras,
  mergeBackupRenderProjects,
} from '../app/src/main/assets/vault-backup-v26.mjs';
import {
  buildRenderTreeTexResources,
  renderNoteDisplayName,
  resolveRenderRootNote,
} from '../app/src/main/assets/render-file-tree.mjs';

const require = createRequire(import.meta.url);
const {VaultStore} = require('../desktop/vault-store.cjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

function makeValidPng(width = 2, height = 2, rgb = [48, 110, 97]) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const rawRows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      row[1 + x * 3] = rgb[0]; row[2 + x * 3] = rgb[1]; row[3 + x * 3] = rgb[2];
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

function createMiniDOM() {
  class MiniEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = !!init.bubbles;
      this.cancelable = !!init.cancelable;
      this.detail = init.detail;
      this.defaultPrevented = false;
      this.target = null;
      this.currentTarget = null;
      this._stopped = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
    stopImmediatePropagation() { this._stopped = true; }
  }
  class MiniNode {
    constructor(nodeType, ownerDocument) {
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
    }
    get children() { return this.childNodes.filter(c => c.nodeType === 1); }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    after(...nodes) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      let insertAt = idx + 1;
      for (const n of nodes) {
        if (!n) continue;
        const child = typeof n === 'string' ? new MiniText(n, this.ownerDocument) : n;
        child.remove();
        child.parentNode = this.parentNode;
        this.parentNode.childNodes.splice(insertAt++, 0, child);
      }
    }
    get isConnected() {
      let cur = this;
      while (cur) { if (cur === this.ownerDocument) return true; cur = cur.parentNode; }
      return false;
    }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
  }
  class MiniText extends MiniNode {
    constructor(text, doc) { super(3, doc); this.textContent = String(text); }
  }
  class MiniFragment extends MiniNode {
    constructor(doc) { super(11, doc); }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        const child = typeof n === 'string' ? new MiniText(n, this.ownerDocument) : n;
        child.remove();
        child.parentNode = this;
        this.childNodes.push(child);
      }
    }
  }
  class MiniElement extends MiniNode {
    constructor(tagName, doc) {
      super(1, doc);
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.attributes = new Map();
      this.dataset = {};
      this.listeners = new Map();
      this._classes = new Set();
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.open = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.id = '';
      this.classList = {
        add: (...names) => names.forEach(n => n && this._classes.add(n)),
        remove: (...names) => names.forEach(n => this._classes.delete(n)),
        contains: n => this._classes.has(n),
        toggle: (n, f) => { const on = f === undefined ? !this._classes.has(n) : !!f; if (on) this._classes.add(n); else this._classes.delete(n); return on; },
      };
    }
    get className() { return [...this._classes].join(' '); }
    set className(v) { this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    get textContent() { return this._text !== undefined ? this._text : this.childNodes.map(c => c.textContent).join(''); }
    set textContent(v) { this._text = String(v); this.childNodes = []; }
    get innerHTML() { return this._html || ''; }
    set innerHTML(v) {
      this._html = String(v || '');
      this._text = undefined;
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
    setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    removeAttribute(k) { this.attributes.delete(k); }
    append(...nodes) {
      this._text = undefined;
      for (const n of nodes) {
        if (!n) continue;
        if (n.nodeType === 11) { this.append(...n.childNodes); n.childNodes = []; continue; }
        const child = typeof n === 'string' ? new MiniText(n, this.ownerDocument) : n;
        child.remove();
        child.parentNode = this;
        this.childNodes.push(child);
      }
    }
    replaceChildren(...nodes) { this.childNodes = []; this._text = undefined; this.append(...nodes); }
    focus() { this.ownerDocument.activeElement = this; }
    select() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    scrollIntoView() {}
    getBoundingClientRect() { return {left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300}; }
    addEventListener(type, fn, opts) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
      if (opts && typeof opts === 'object' && opts.signal) {
        opts.signal.addEventListener('abort', () => this.removeEventListener(type, fn), {once: true});
      }
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(event) {
      event.target = event.target || this;
      let cur = this;
      while (cur) {
        event.currentTarget = cur;
        for (const fn of [...(cur.listeners?.get(event.type) || [])]) fn(event);
        if (!event.bubbles || event._stopped) break;
        cur = cur.parentNode;
      }
      return !event.defaultPrevented;
    }
    matches(sel) {
      for (const part of sel.split(',').map(s => s.trim())) {
        const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(part);
        if (attrMatch) {
          const [, k, v] = attrMatch;
          if (v !== undefined) { if (this.attributes.get(k) === v) return true; }
          else if (this.attributes.has(k)) return true;
          continue;
        }
        const tagAttr = /^([a-zA-Z0-9-]+)\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(part);
        if (tagAttr) {
          const [, tag, k, v] = tagAttr;
          if (this.tagName === tag.toUpperCase() && (v !== undefined ? this.attributes.get(k) === v : this.attributes.has(k))) return true;
          continue;
        }
        if (part.startsWith('.')) { if (this.classList.contains(part.slice(1))) return true; continue; }
        if (part.startsWith('#')) { if (this.id === part.slice(1)) return true; continue; }
        if (this.tagName === part.toUpperCase()) return true;
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) { if (cur.matches(sel)) return cur; cur = cur.parentNode; }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const c of node.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }
  const storage = new Map();
  const doc = new MiniNode(9, null);
  doc.ownerDocument = doc;
  doc.listeners = new Map();
  doc.activeElement = null;
  doc.head = new MiniElement('head', doc);
  doc.body = new MiniElement('body', doc);
  doc.head.parentNode = doc;
  doc.body.parentNode = doc;
  doc.childNodes = [doc.head, doc.body];
  doc.createElement = tag => new MiniElement(tag, doc);
  doc.createTextNode = text => new MiniText(text, doc);
  doc.createDocumentFragment = () => new MiniFragment(doc);
  doc.addEventListener = (t, fn, opts) => MiniElement.prototype.addEventListener.call(doc, t, fn, opts);
  doc.removeEventListener = (t, fn) => MiniElement.prototype.removeEventListener.call(doc, t, fn);
  doc.dispatchEvent = ev => MiniElement.prototype.dispatchEvent.call(doc, ev);
  doc.querySelector = sel => doc.head.querySelector(sel) || doc.body.querySelector(sel);
  doc.getSelection = () => null;
  const win = {
    document: doc,
    listeners: new Map(),
    CustomEvent: MiniEvent,
    Event: MiniEvent,
    innerWidth: 1200,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
    confirm: () => true,
    getComputedStyle: () => ({}),
    addEventListener(t, fn, opts) { MiniElement.prototype.addEventListener.call(this, t, fn, opts); },
    removeEventListener(t, fn) { MiniElement.prototype.removeEventListener.call(this, t, fn); },
    dispatchEvent(ev) { return MiniElement.prototype.dispatchEvent.call(this, ev); },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    navigator: {clipboard: {writeText: async () => {}}},
  };
  doc.defaultView = win;
  return {doc, win, MiniEvent};
}

function typeAssist(initial, startPos, text, {latexSuite = true} = {}) {
  const assist = createEditorAssist({latexSuite});
  let value = initial, start = startPos, end = startPos;
  assist.reset(value);
  for (const ch of text) {
    const plan = assist.edit(value, {start, end}, {type: 'insertText', text: ch});
    if (plan) {
      if (!plan.navigationOnly) value = value.slice(0, plan.range.start) + plan.text + value.slice(plan.range.end);
      start = plan.range.start + plan.selectionStart;
      end = plan.range.start + plan.selectionEnd;
    } else {
      value = value.slice(0, start) + ch + value.slice(end);
      start = end = start + ch.length;
    }
  }
  return {value, start, end, assist};
}

// ============================================================================
// 85.1 (M-25): Escaped closing delimiters & \\ before closing commands
// ============================================================================

test('85.1 (M-25): Escaped closing delimiters and \\\\ before closing commands never eat auto-generated closers, while even-backslash line breaks still step over cleanly', () => {
  // Single-character closers preceded by an odd backslash must insert literally
  const brace = typeAssist('', 0, '{\\}');
  assert.equal(brace.value, '{\\}}', '{\\} keeps auto-generated closing }');
  assert.equal(brace.start, 3);

  const dollar = typeAssist('', 0, '$\\$');
  assert.equal(dollar.value, '$\\$$', '$\\$ keeps auto-generated closing $');
  assert.equal(dollar.start, 3);

  const paren = typeAssist('', 0, '(\\)');
  assert.equal(paren.value, '(\\))', '(\\) keeps auto-generated closing )');

  const bracket = typeAssist('$$', 1, '[\\]');
  assert.equal(bracket.value, '$[\\]]$', '[\\] inside math keeps auto-generated closing ]');

  const wiki = typeAssist('', 0, '[[a\\]');
  assert.equal(wiki.value, '[[a\\]]]', '[[a\\] keeps auto-generated closing ]]');

  // Script-brace + dollar fast-exit must NOT fire when typing \$ inside $x^{\|}$
  const scriptDollar = typeAssist('', 0, '$x^\\$');
  assert.equal(scriptDollar.value, '$x^{\\$}$', '$x^\\$ inserts literal \\$ inside exponent without jumping past }$');
  assert.equal(scriptDollar.start, 6);

  // Backslash-prefixed closing commands preceded by \\ must NOT consume the auto-generated closer
  const displayEscape = typeAssist('', 0, '\\[\\\\]');
  assert.equal(displayEscape.value, '\\[\\\\]\\]', '\\[\\\\] inserts literal ] after \\\\ without consuming \\]');

  const inlineEscape = typeAssist('', 0, '\\(\\\\)');
  assert.equal(inlineEscape.value, '\\(\\\\)\\)', '\\(\\\\) inserts literal ) after \\\\ without consuming \\)');

  const leftRightEscape = typeAssist('$$', 1, '\\left(\\\\right)');
  assert.equal(leftRightEscape.value, '$\\left(\\\\right)\\right)$', '\\left(\\\\right) does not eat auto-generated \\right)');

  const angleEscape = typeAssist('$$', 1, '\\langle\\\\rangle');
  assert.equal(angleEscape.value, '$\\langle\\\\rangle\\rangle$', '\\langle\\\\rangle does not eat auto-generated \\rangle');

  const bigEscape = typeAssist('$$', 1, '\\big(\\\\big)');
  assert.equal(bigEscape.value, '$\\big(\\\\big)\\big)$', '\\big(\\\\big) does not eat auto-generated \\big)');

  // Positive parity controls: even preceding backslashes (real line break \\ + real closer) STILL step over cleanly
  // (latexSuite: false isolates pure pairing because LaTeX Suite expands `\\\` -> `\setminus` inside math)
  const validBrace = typeAssist('', 0, '{\\\\}', {latexSuite: false});
  assert.equal(validBrace.value, '{\\\\}', '{\\\\} steps over closing } after line break \\\\');
  assert.equal(validBrace.start, 4);

  const validDisplay = typeAssist('', 0, '\\[\\\\\\]', {latexSuite: false});
  assert.equal(validDisplay.value, '\\[\\\\\\]', '\\[\\\\\\] steps over closing \\] after line break \\\\');
  assert.equal(validDisplay.start, 6);

  const validInline = typeAssist('', 0, '\\(\\\\\\)', {latexSuite: false});
  assert.equal(validInline.value, '\\(\\\\\\)', '\\(\\\\\\) steps over closing \\) after line break \\\\');

  const validLeftRight = typeAssist('$$', 1, '\\left(\\\\\\right)', {latexSuite: false});
  assert.equal(validLeftRight.value, '$\\left(\\\\\\right)$', '\\left(\\\\\\right) steps over \\right) cleanly');

  const validBig = typeAssist('$$', 1, '\\Big(\\\\\\Big)', {latexSuite: false});
  assert.equal(validBig.value, '$\\Big(\\\\\\Big)$', '\\Big(\\\\\\Big) steps over \\Big) cleanly');

  // With LaTeX Suite ON, `\\ ` followed by real closer still steps over cleanly
  const validWithSuite = typeAssist('', 0, '\\[a\\\\ \\]');
  assert.equal(validWithSuite.value, '\\[a\\\\ \\]', 'with LaTeX Suite on, \\[a\\\\ \\] steps over closing \\]');
});

// ============================================================================
// 85.2 (M-26): enclosingMacrosAt skips \verb, inline code macros, verbatim envs
// ============================================================================

test('85.2 (M-26): enclosingMacrosAt skips \\verb, inline code macros, and verbatim environments so LaTeX Suite and ^/_ pairing stay active', () => {
  const cleanAfterCases = [
    String.raw`\verb|\ref{| $x`,
    String.raw`\verb*+\cite{+ $x`,
    String.raw`\Verb|\label{| $x`,
    String.raw`\lstinline|\ref{| $x`,
    String.raw`\lstinline[basicstyle=\ttfamily]{\label{foo}} $x`,
    String.raw`\mintinline{latex}|\ref{| $x`,
    String.raw`\mintinline[linenos]{latex}{\label{bar}} $x`,
    '\\begin{verbatim}\n\\label{\n\\end{verbatim}\n$x',
    '\\begin{lstlisting}\n\\ref{\n\\end{lstlisting}\n$x',
    '\\begin{minted}{tex}\n\\cite{\n\\end{minted}\n$x',
    '\\begin{comment}\n\\label{\n\\end{comment}\n$x',
    '\\verb|\\ref{\n$x', // unclosed \verb terminates at newline
  ];

  for (const src of cleanAfterCases) {
    const active = enclosingMacrosAt(src, src.length);
    assert.equal(active.size, 0, `enclosingMacrosAt should be empty after verbatim in: ${JSON.stringify(src)}`);
    // Verify ^ auto-pairing actually works via createEditorAssist right after verbatim
    const typed = typeAssist(src + '$', src.length, '^');
    assert.equal(typed.value, src + '^{}$', `^ should auto-pair after verbatim in: ${JSON.stringify(src)}`);
  }

  // Verify LaTeX Suite math snippet (e.g. // -> \frac{}{}) still expands after \verb|\ref{|
  const snippetSrc = String.raw`\verb|\ref{| $$`;
  const expanded = typeAssist(snippetSrc, snippetSrc.length - 1, '//');
  assert.match(expanded.value, /\\frac\{\}\{\}/, 'LaTeX Suite snippet expands cleanly after \\verb|\\ref{|');

  // Negative control: genuine unclosed \ref{ MUST still report 'ref' and block ^ auto-pairing
  const genuineRef = String.raw`\ref{eq:foo`;
  assert.equal(enclosingMacrosAt(genuineRef, genuineRef.length).has('ref'), true);
  const blocked = typeAssist(genuineRef + '}', genuineRef.length, '^');
  assert.equal(blocked.value, genuineRef + '^}', '^ stays blocked inside real \\ref{...}');

  // 4,096-char lookback window boundary: \verb|\ref{| right across 4096 boundary still snaps back to line start
  const boundarySrc = '\\verb|\\ref{|\n' + 'a'.repeat(4090) + ' $x';
  assert.equal(enclosingMacrosAt(boundarySrc, boundarySrc.length).size, 0, 'line-start snap keeps \\verb across 4096 boundary intact');
});

// ============================================================================
// 85.3 (M-27): editor-tools routes all selection reads through adapter.getSelectedText
// ============================================================================

test('85.3 (M-27): openClipboard, + Save selection, openFind, and copy/cut route through adapter.getSelectedText without leaking hidden Live markers', () => {
  const {doc, win, MiniEvent} = createMiniDOM();
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;
  try {
    const toolbar = doc.createElement('div');
    const host = doc.createElement('div');
    const editorEl = doc.createElement('div');
    host.append(toolbar, editorEl);
    doc.body.append(host);

    const hiddenPrefix = '\\usepackage{amsmath}\n% axiom-replay: {"id":"r1"}\n';
    const visibleBody = '$\\alpha + \\beta$';
    const fullSource = hiddenPrefix + visibleBody;
    let currentSel = {start: 0, end: fullSource.length};

    const adapter = {
      getElement: () => editorEl,
      getSource: () => fullSource,
      getSelection: () => currentSel,
      getSelectedText: sel => {
        const raw = fullSource.slice(sel.start, sel.end);
        return raw.replace(/\\usepackage\{[^}]*\}\n?/g, '').replace(/^% axiom-replay:[^\n]*\n?/gm, '');
      },
      replaceRange: () => true,
      revealRange: () => {},
      focus: () => editorEl.focus(),
    };

    const tools = createEditorTools({
      mount: toolbar,
      element: host,
      adapter,
      getContextKey: () => 'live:note-1',
    });

    // 1. openFind() must populate query with visible text only (zero hidden markers)
    assert.equal(tools.openFind(), true);
    const findInput = host.querySelector('.editor-find-query');
    assert.equal(findInput.value, visibleBody);
    assert.doesNotMatch(findInput.value, /usepackage|axiom-replay/);

    // 2. openClipboard() must populate clipInput with visible text only
    assert.equal(tools.openClipboard(), true);
    const clipInput = host.querySelector('.editor-clipboard-input');
    assert.equal(clipInput.value, visibleBody);
    assert.doesNotMatch(clipInput.value, /usepackage|axiom-replay/);

    // 3. + Save selection button must save visible text only (never raw slice)
    const initialCount = readClipboardItems(win).length;
    clipInput.value = '';
    const saveSelBtn = host.querySelectorAll('button').find(b => b.textContent === '+ Save selection');
    assert.ok(saveSelBtn, 'found + Save selection button');
    saveSelBtn.dispatchEvent(new MiniEvent('click', {bubbles: true}));
    let saved = readClipboardItems(win);
    assert.equal(saved.length, initialCount + 1);
    assert.ok(saved.some(i => i.text === visibleBody), 'saved visible selection into clipboard');
    assert.ok(saved.every(i => !/usepackage|axiom-replay/.test(i.text)), 'zero hidden markers in clipboard');

    // 4. Selection spanning ONLY hidden markers -> must NOT overwrite clipInput/query and + Save selection falls back to clipInput
    currentSel = {start: 0, end: hiddenPrefix.length};
    tools.closeFind({restoreFocus: false});
    findInput.value = 'existing-query';
    tools.openFind();
    assert.equal(findInput.value, 'existing-query', 'hidden-only selection does not overwrite find query');

    clipInput.value = '\\sum_{i=1}^n i';
    tools.openClipboard();
    assert.equal(clipInput.value, '\\sum_{i=1}^n i', 'hidden-only selection does not overwrite clipboard input');
    saveSelBtn.dispatchEvent(new MiniEvent('click', {bubbles: true}));
    saved = readClipboardItems(win);
    assert.ok(saved.some(i => i.text === '\\sum_{i=1}^n i'), '+ Save selection falls back to clipInput when selection only spans hidden markers');
    assert.ok(saved.every(i => !/usepackage|axiom-replay/.test(i.text)), 'still zero hidden markers in clipboard');

    // 5. Copy event also routes through selectedSourceText -> adapter.getSelectedText
    currentSel = {start: 0, end: fullSource.length};
    const copyEv = new MiniEvent('copy', {bubbles: true, cancelable: true});
    editorEl.dispatchEvent(copyEv);
    saved = readClipboardItems(win);
    assert.ok(saved.every(item => !/usepackage|axiom-replay/.test(item.text)));

    tools.destroy();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 85.4 (M-28): Markdown escaped \$, \{, \}, \%, \&, \^ & odd-backslash math endings
// ============================================================================

test('85.4 (M-28): convertMarkdown handles escaped \\$, \\{, \\}, \\%, \\&, \\^ without inverting prose/math and closes $$a \\\\$$ cleanly', () => {
  const c1 = convertMarkdown('Costs \\$5 where $x=1$.');
  assert.equal(c1.source, 'Costs \\$5 where $x=1$.');

  const c2 = convertMarkdown('Price is \\$10 and \\$20.');
  assert.equal(c2.source, 'Price is \\$10 and \\$20.');

  const c3 = convertMarkdown('Set \\{a, b\\} with 50\\% & A \\& B and x\\^2.');
  assert.equal(c3.source, 'Set \\{a, b\\} with 50\\% \\& A \\& B and x\\textasciicircum{}2.');
  assert.doesNotMatch(c3.source, /\\textbackslash\{\}/, 'no spurious \\textbackslash{} on Markdown punctuation escapes');

  // Escaped \$ inside math stays intact while even-backslash line break \\ before closing $$ closes cleanly
  const c4 = convertMarkdown('Math $\\text{cost } \\$5$ and $$a \\\\$$ after.');
  assert.equal(c4.source, 'Math $\\text{cost } \\$5$ and $$a \\\\$$ after.');

  // Inline formatting containing \$ stays intact
  const c5 = convertMarkdown('**Bold \\$5** and *italic \\{x\\}*.');
  assert.equal(c5.source, '\\textbf{Bold \\$5} and \\textit{italic \\{x\\}}.');

  // \(...\) and \[...\] remain untouched as LaTeX math runs
  const c6 = convertMarkdown('Inline \\(x + y\\) and display \\[z^2\\].');
  assert.equal(c6.source, 'Inline \\(x + y\\) and display \\[z^2\\].');

  // Comment protection also respects odd-backslash math endings ($$a \\$$ followed by %% comment %%)
  const c7 = convertMarkdown('Before $$a \\\\$$ %% hidden comment %% after.');
  assert.match(c7.source, /\$\$a \\\\\$\$/);
  assert.match(c7.source, /% %% hidden comment %%/);
  assert.match(c7.source, /after\./);
});

// ============================================================================
// 85.5 (M-29): proseWords hides LaTeX environment setup args while preserving titles
// ============================================================================

test('85.5 (M-29): proseWords hides environment setup arguments (completed & unclosed) while preserving prose titles and wikilinks', () => {
  const wordsOf = src => proseWords(src).words.map(w => w.word);

  // Float placement, table column specs, minipage, enumerate, frame options
  assert.deepEqual(wordsOf('\\begin{figure}[htbp]\n\\centering\n\\caption{Clear caption}\n\\end{figure}'), ['Clear', 'caption']);
  assert.deepEqual(wordsOf('\\begin{table}[!htb]\nHello world\n\\end{table}'), ['Hello', 'world']);
  assert.deepEqual(wordsOf('\\begin{tabular}{lcr}\nAlpha & Beta\n\\end{tabular}'), ['Alpha', 'Beta']);
  assert.deepEqual(wordsOf('\\begin{tabular*}{\\linewidth}[t]{lcc}\nGamma & Delta\n\\end{tabular*}'), ['Gamma', 'Delta']);
  assert.deepEqual(wordsOf('\\begin{tabularx}{\\textwidth}{l X}\nOne & Two\n\\end{tabularx}'), ['One', 'Two']);
  assert.deepEqual(wordsOf('\\begin{minipage}[t][3cm][c]{0.45\\textwidth}\nInside box\n\\end{minipage}'), ['Inside', 'box']);
  assert.deepEqual(wordsOf('\\begin{enumerate}[label=\\alph*,leftmargin=*]\n\\item First item\n\\end{enumerate}'), ['First', 'item']);
  assert.deepEqual(wordsOf('\\begin{wrapfigure}{r}{0.4\\textwidth}\nWrapped caption\n\\end{wrapfigure}'), ['Wrapped', 'caption']);

  // Unclosed environments while typing must ALSO hide setup arguments
  assert.deepEqual(wordsOf('\\begin{figure}[htbp]\nTyping caption'), ['Typing', 'caption']);
  assert.deepEqual(wordsOf('\\begin{tabular}{lcr}\nTyping cell'), ['Typing', 'cell']);

  // Prose titles & Beamer frames/blocks MUST remain checkable
  assert.deepEqual(wordsOf('\\begin{frame}[fragile]<2->{A speling title}\nSlide body\n\\end{frame}'), ['A', 'speling', 'title', 'Slide', 'body']);
  assert.deepEqual(wordsOf('\\begin{frame}{A title}\nBody\n\\end{frame}'), ['A', 'title', 'Body']);
  assert.deepEqual(wordsOf('\\begin{block}<2->{Block wrd}\nContent\n\\end{block}'), ['Block', 'wrd', 'Content']);
  assert.deepEqual(wordsOf('\\begin{theorem}[Cauchy wrd]\nStatement\n\\end{theorem}'), ['Cauchy', 'wrd', 'Statement']);
  assert.deepEqual(wordsOf('\\begin{proof}[Proof of wrd]\nSteps\n\\end{proof}'), ['Proof', 'of', 'wrd', 'Steps']);
  assert.deepEqual(wordsOf('\\begin{prop}[Custom wrd]\nBody\n\\end{prop}'), ['Custom', 'wrd', 'Body']);

  // Wiki-links right after \begin{figure} must NEVER be consumed as optional [...] arguments
  assert.deepEqual(wordsOf('\\begin{figure}\n[[Target|Visible alias]]\n\\end{figure}'), ['Visible', 'alias']);
});

// ============================================================================
// 85.6 (M-30): Project Files delete & save legacy customProjectFiles with active native bridge
// ============================================================================

test('85.6 (M-30): Legacy customProjectFiles entries can be deleted and saved/migrated cleanly when native bridge is active without weakening native concurrency', async () => {
  const disk = new Map();
  let diskRev = 'rev-0';
  let saveShouldFail = false;
  let notifyCount = 0;

  const native = {
    async listProjectFiles() {
      return {ok: true, files: [...disk.values()].map(({name, bytes, hash}) => ({name, bytes, hash})), revision: diskRev};
    },
    async readProjectFile({name}) {
      const f = disk.get(name.toLowerCase());
      if (!f) return {ok: false, error: 'This project file no longer exists. Refresh the list.'};
      return {ok: true, file: {...f}, revision: diskRev};
    },
    async writeProjectFile({name, source, expectedHash}) {
      const prior = disk.get(name.toLowerCase()) || null;
      if ((prior?.hash || null) !== expectedHash) {
        return {ok: false, error: 'This file changed outside this editor. Reload it before saving; your unsaved text is kept.'};
      }
      const bytes = Buffer.byteLength(source, 'utf8');
      const hash = 'sha256_' + bytes + '_' + source.slice(0, 8);
      const entry = {name, source, bytes, hash};
      disk.set(name.toLowerCase(), entry);
      diskRev = 'rev-' + disk.size + '-' + hash;
      return {ok: true, file: {...entry}, revision: diskRev};
    },
    async deleteProjectFile({name, expectedHash}) {
      const prior = disk.get(name.toLowerCase());
      if (!prior) return {ok: false, error: 'This project file no longer exists. Refresh the list.'};
      if (prior.hash !== expectedHash) return {ok: false, error: 'This project file changed. Reload it before deleting.'};
      disk.delete(name.toLowerCase());
      diskRev = 'rev-del-' + disk.size;
      return {ok: true, revision: diskRev};
    },
  };

  const store = {
    info: {id: 'v1', name: 'Test Vault', token: 'tok-m30'},
    native,
    current: {
      notes: [],
      settings: {
        customProjectFiles: [
          {name: 'legacy-del.sty', source: '% delete me'},
          {name: 'legacy-edit.sty', source: '% edit me'},
        ],
      },
    },
    error: '',
    save() {
      if (saveShouldFail) { this.error = 'Read-only vault disk'; return false; }
      return true;
    },
    notify() { notifyCount++; },
  };

  // 1. List shows both legacy fallback entries alongside native bridge
  const listed = await listVaultProjectFiles(store);
  assert.deepEqual(listed.files.map(f => f.name), ['legacy-del.sty', 'legacy-edit.sty']);

  // 2. Stale hash on legacy delete is rejected (optimistic concurrency preserved on fallback!)
  const delRead = await readVaultProjectFile(store, 'legacy-del.sty');
  await assert.rejects(
    deleteVaultProjectFile(store, {name: 'legacy-del.sty', expectedHash: 'wrong-hash'}),
    /changed\. Reload it before deleting/
  );
  assert.equal(store.current.settings.customProjectFiles.length, 2);

  // 3. Atomic rollback when store.save() fails during fallback-only delete
  saveShouldFail = true;
  await assert.rejects(
    deleteVaultProjectFile(store, {name: 'legacy-del.sty', expectedHash: delRead.file.hash}),
    /Read-only vault disk/
  );
  assert.equal(store.current.settings.customProjectFiles.length, 2, 'failed vault save rolls back fallback removal');
  saveShouldFail = false;

  // 4. Valid UI Delete (with expectedHash) removes legacy fallback entry and sets fallbackOnly: true
  const delRes = await deleteVaultProjectFile(store, {name: 'legacy-del.sty', expectedHash: delRead.file.hash});
  assert.equal(delRes.ok, true);
  assert.equal(delRes.fallbackOnly, true);
  assert.equal(store.current.settings.customProjectFiles.length, 1);
  assert.ok(notifyCount > 0);

  // 5. Deleting a non-existent file (neither on disk nor in fallback) still throws "no longer exists"
  await assert.rejects(
    deleteVaultProjectFile(store, {name: 'absent.sty', expectedHash: 'any'}),
    /no longer exists/
  );

  // 6. Sibling fix: editing & saving legacy-edit.sty with its fallback expectedHash migrates it cleanly to disk and prunes fallback!
  const editRead = await readVaultProjectFile(store, 'legacy-edit.sty');
  const saveRes = await saveVaultProjectFile(store, {
    name: 'legacy-edit.sty',
    source: '% migrated to native disk',
    expectedHash: editRead.file.hash,
  });
  assert.equal(saveRes.ok, true);
  assert.equal(disk.get('legacy-edit.sty')?.source, '% migrated to native disk');
  assert.equal(store.current.settings.customProjectFiles, undefined, 'legacy fallback pruned after migration to disk');

  // 7. Native optimistic concurrency remains strictly enforced for real disk files (modified OR externally deleted!)
  await assert.rejects(
    saveVaultProjectFile(store, {name: 'legacy-edit.sty', source: '% stale overwrite', expectedHash: 'stale-sha256'}),
    /changed outside this editor/
  );
  await assert.rejects(
    deleteVaultProjectFile(store, {name: 'legacy-edit.sty', expectedHash: 'stale-sha256'}),
    /changed\. Reload it before deleting/
  );
  disk.delete('legacy-edit.sty'); // external deletion on disk
  await assert.rejects(
    saveVaultProjectFile(store, {name: 'legacy-edit.sty', source: '% revive deleted', expectedHash: saveRes.file.hash}),
    /changed outside this editor/,
    'externally deleted native disk file still fails concurrency check'
  );

  // 8. UI integration check: createProjectFilesUI deletes legacy fallback entry and shows accurate status text
  store.current.settings.customProjectFiles = [{name: 'ui-legacy.sty', source: '% ui'}];
  const {doc, win, MiniEvent} = createMiniDOM();
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;
  try {
    const ui = createProjectFilesUI({store, root: doc.body});
    await ui.open();
    const delBtn = doc.body.querySelector('[data-project="delete"]');
    const statusEl = doc.body.querySelector('[data-project="status"]');
    delBtn.dispatchEvent(new MiniEvent('click', {bubbles: true}));
    await new Promise(r => setTimeout(r, 25));
    assert.equal(store.current.settings.customProjectFiles, undefined);
    assert.equal(statusEl.textContent, 'Deleted from this vault.');
    ui.dispose();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 85.7 (M-31): PDF selection skips zero-width/degenerate quads & handles sparse advances
// ============================================================================

test('85.7 (M-31): Degenerate zero-width runs, equal-advance sub-selections, and sparse advances never produce invalid quads or crash strict normalizePDFAnnotation', () => {
  // 1. Mixed valid + zero-width combining accent + zero-transform runs
  const mixed = indexPDFText([{
    pageNumber: 1,
    items: [
      {str: 'Hello', transform: [12, 0, 0, 12, 50, 700], width: 30, height: 12, fontName: 'f'},
      {str: '\u0301', transform: [12, 0, 0, 12, 80, 700], width: 0, height: 12, fontName: 'f'}, // zero-width combining diacritic
      {str: '\u200d', transform: [12, 0, 0, 12, 80, 700], width: 0, height: 12, fontName: 'f'}, // ZWJ
      {str: 'bad', transform: [0, 0, 0, 12, 90, 700], width: 18, height: 12, fontName: 'f'}, // degenerate horizontal transform
      {str: 'World', transform: [12, 0, 0, 12, 82, 700], width: 32, height: 12, fontName: 'f'},
    ],
    styles: {f: {ascent: 0.85, descent: -0.2}},
  }]);
  const parts = highlightQuadrilaterals(mixed, {start: 0, end: mixed.text.length}, {strict: true});
  assert.equal(parts.length, 2, 'keeps both valid runs and drops zero-width & degenerate-transform runs');
  const strictAnchor = normalizePDFAnnotation({
    id: 'a1',
    quote: mixed.text,
    color: '#ffe677',
    highlight: true,
    segments: [{page: 1, quads: parts.map(p => p.quad)}],
  }, {pageCount: 1, strict: true});
  assert.equal(strictAnchor.segments[0].quads.length, 2);

  // 2. Equal-advance sub-selection (combining accent measured at identical advance to base glyph)
  const measured = indexPDFText([{
    pageNumber: 1,
    items: [{str: 'e\u0301x', transform: [12, 0, 0, 12, 50, 700], width: 12, height: 12, fontName: 'f'}],
    styles: {f: {ascent: 0.85, descent: -0.2}},
  }], {
    measure: (_run, prefix) => (prefix === '' ? 0 : prefix === 'e' || prefix === 'e\u0301' ? 6 : 12),
  });
  assert.deepEqual(highlightQuadrilaterals(measured, {start: 1, end: 2}), [], 'equal-advance sub-selection emits zero degenerate quads');
  const fullMeasured = highlightQuadrilaterals(measured, {start: 0, end: 3});
  assert.equal(fullMeasured.length, 1);

  // 3. Sparse run.advances from localPDFTextIndex (missing intermediate offset falls back instead of NaN)
  const fakeCtx = {
    font: '',
    measureText(s) {
      if (s === 'abcd') return {width: 40};
      if (s === 'a') return {width: 10};
      if (s === 'ab') return {width: 10}; // zero-width second char
      if (s === 'abc') return {width: 30};
      return {width: NaN};
    },
  };
  const localIdx = localPDFTextIndex({
    number: 1,
    page: {view: [0, 0, 612, 792], rotate: 0},
    content: {items: [{str: 'abcd', transform: [12, 0, 0, 12, 40, 700], width: 40, height: 12, fontName: 'f'}], styles: {f: {fontFamily: 'serif'}}},
  }, fakeCtx);
  localIdx.runs[0].advances = {0: 0, 1: 0.25, 4: 1}; // sparse object missing offset 2 and 3
  const sparseQuads = highlightQuadrilaterals(localIdx, {start: 1, end: 3});
  assert.equal(sparseQuads.length, 1, 'missing offset in sparse advances falls back cleanly instead of producing NaN');
  assert.ok(sparseQuads[0].quad.every(Number.isFinite));

  // 4. All-degenerate selection via captureLocalPDFSelection returns null instead of invalid segments
  const {doc} = createMiniDOM();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    doc.createRange = () => ({
      selectNodeContents() {},
      setEnd() {},
      toString: () => '',
    });
    const textLayer = doc.createElement('div');
    const div = doc.createElement('span');
    div.textContent = '\u0301';
    textLayer.append(div);
    doc.body.append(textLayer);
    const zeroIdx = localPDFTextIndex({
      number: 1,
      page: {view: [0, 0, 612, 792], rotate: 0},
      content: {items: [{str: '\u0301', transform: [12, 0, 0, 12, 40, 700], width: 0, height: 12}], styles: {}},
    });
    const fakeRange = {
      collapsed: false,
      startContainer: div,
      startOffset: 0,
      endContainer: div,
      endOffset: 1,
      intersectsNode: () => true,
    };
    const captured = captureLocalPDFSelection([{number: 1, text: textLayer, textDivs: [div], index: zeroIdx}], fakeRange);
    assert.equal(captured, null, 'all-degenerate zero-width selection returns null instead of crashing strict normalization');
  } finally {
    globalThis.document = prevDoc;
  }
});

// ============================================================================
// 85.8 (M-32): Partial-diff Render project backup restore promotes skipped siblings & guards mainNoteId
// ============================================================================

test('85.8 (M-32): Partial-diff backup restore of multi-file Render project promotes skipped main.tex with preserved renderFileName and keeps mainNoteId strictly inside cloned project', () => {
  const existingMain = {
    id: 'm1', kind: 'render', renderProjectId: 'rp-1', title: 'main.tex',
    source: '\\documentclass{article}\n\\begin{document}\n\\input{chapters/ch1}\n\\end{document}\n',
  };
  const existingCh1 = {
    id: 'c1', kind: 'render', renderProjectId: 'rp-1', title: 'ch1.tex', renderFolder: 'chapters',
    source: 'Original chapter 1.',
  };
  const currentProjects = {
    'rp-1': {
      id: 'rp-1', name: 'Thesis', createdAt: '2026-01-01', mainNoteId: 'm1',
      fileTree: {folders: ['chapters'], fileFolders: {'note:c1': 'chapters'}, attachmentDisplayNames: {}, collapsedFolders: []},
      attachments: [], projectFiles: [],
    },
  };

  // Backup has IDENTICAL main.tex ('m1') and MODIFIED ch1.tex ('c1')
  const incomingNotes = [
    structuredClone(existingMain),
    {...structuredClone(existingCh1), source: 'Backup revised chapter 1.'},
  ];
  const incomingProjects = structuredClone(currentProjects);

  // Mirror app.mjs importText promotion loop + addImported logic
  const combined = [structuredClone(existingMain), structuredClone(existingCh1)];
  const noteIdMap = new Map();
  const importedIds = new Set();
  const skipped = [];
  let seq = 1;
  const addImported = input => {
    const old = input.title;
    let title = old, idx = 2;
    while (combined.some(n => n.title.toLowerCase() === title.toLowerCase())) title = `${old} (import ${idx++})`;
    const added = {id: combined.some(n => n.id === input.id) ? `new-${seq++}` : input.id, title, source: input.source};
    copyPortableNoteExtras(input, added);
    if (input.kind === 'render' && added.renderProjectId && title !== old && !added.renderFileName) {
      const clean = String(old || '').normalize('NFC').trim();
      if (clean && clean.length <= 120 && !/[\[\]\r\n|\\/:]/.test(clean)) added.renderFileName = clean;
    }
    combined.push(added);
    noteIdMap.set(input.id, added.id);
    importedIds.add(added.id);
  };

  // Initial pass: m1 identical -> skipped, c1 modified -> imported
  noteIdMap.set('m1', 'm1');
  skipped.push(incomingNotes[0]);
  addImported(incomingNotes[1]);

  // Fixed-point promotion loop (M-32)
  const importedRenderProjects = new Set();
  for (const n of combined) if (importedIds.has(n.id) && n.kind === 'render' && n.renderProjectId) importedRenderProjects.add(n.renderProjectId);
  let promoted = true;
  while (promoted) {
    promoted = false;
    for (let i = skipped.length - 1; i >= 0; i--) {
      const input = skipped[i];
      if (portableNoteNeedsCopy(input, noteIdMap, {importedRenderProjects})) {
        skipped.splice(i, 1);
        addImported(input);
        const added = combined.at(-1);
        if (added?.kind === 'render' && added.renderProjectId) importedRenderProjects.add(added.renderProjectId);
        promoted = true;
      }
    }
  }

  const mergedProjects = mergeBackupRenderProjects(currentProjects, incomingProjects, {
    noteIdMap,
    notes: combined,
    importedIds,
    id: () => 'clone-1',
  });

  // Existing project rp-1 is 100% untouched
  assert.equal(mergedProjects['rp-1'].mainNoteId, 'm1');
  assert.equal(combined.find(n => n.id === 'm1').renderProjectId, 'rp-1');
  assert.equal(combined.find(n => n.id === 'c1').renderProjectId, 'rp-1');

  // Cloned project rp-clone-1 has BOTH promoted main.tex and revised ch1.tex with preserved filenames!
  const clonedProj = mergedProjects['rp-clone-1'];
  assert.ok(clonedProj, 'cloned Render project created');
  const clonedMain = combined.find(n => n.id === clonedProj.mainNoteId);
  const clonedCh1 = combined.find(n => importedIds.has(n.id) && n.id !== clonedMain?.id);
  assert.ok(clonedMain && clonedCh1);
  assert.equal(clonedMain.renderProjectId, 'rp-clone-1', 'mainNoteId belongs strictly to cloned project');
  assert.equal(clonedCh1.renderProjectId, 'rp-clone-1');
  assert.equal(renderNoteDisplayName(clonedMain), 'main.tex', 'renderFileName preserves main.tex');
  assert.equal(renderNoteDisplayName(clonedCh1), 'ch1.tex', 'renderFileName preserves ch1.tex for \\input{chapters/ch1}');
  assert.equal(clonedProj.fileTree.fileFolders['note:' + clonedCh1.id], 'chapters');

  // Verify resolveRenderRootNote and buildRenderTreeTexResources mount chapters/ch1.tex inside cloned project
  const mockStore = {current: {notes: combined, settings: {renderProjects: mergedProjects}}};
  assert.equal(resolveRenderRootNote(mockStore, clonedCh1)?.id, clonedMain.id);
  const res = buildRenderTreeTexResources(mockStore, clonedMain.id, {projectId: 'rp-clone-1'});
  assert.ok(res.some(r => r.path === 'texmf/axiom-render/chapters/ch1.tex' && r.noteId === clonedCh1.id));

  // Defensive standalone mergeBackupRenderProjects guard: even WITHOUT promotion, never strand mainNoteId or fileFolders on old-project IDs
  const standaloneNotes = [
    structuredClone(existingMain),
    structuredClone(existingCh1),
    {id: 'c1-only', kind: 'render', renderProjectId: 'rp-1', title: 'ch1 (import 2).tex', renderFileName: 'ch1.tex', source: 'Revised'},
  ];
  const defensive = mergeBackupRenderProjects(currentProjects, {
    'rp-1': {
      id: 'rp-1', name: 'Thesis', mainNoteId: 'm1',
      fileTree: {folders: ['chapters'], fileFolders: {'note:m1': '', 'note:c1': 'chapters'}, attachmentDisplayNames: {}, collapsedFolders: []},
      attachments: [], projectFiles: [],
    },
  }, {
    noteIdMap: new Map([['m1', 'm1'], ['c1', 'c1-only']]),
    notes: standaloneNotes,
    importedIds: new Set(['c1-only']),
    id: () => 'defensive-1',
  });
  assert.equal(defensive['rp-defensive-1'].mainNoteId, 'c1-only', 'never points cloned mainNoteId to old-project m1');
  assert.equal(Object.hasOwn(defensive['rp-defensive-1'].fileTree.fileFolders, 'note:m1'), false, 'never leaks old-project note:m1 into cloned fileFolders');
  assert.equal(defensive['rp-defensive-1'].fileTree.fileFolders['note:c1-only'], 'chapters');

  // Static check: app.mjs wires importedRenderProjects and preserves renderFileName for isolated Render notes
  const appSrc = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  assert.match(appSrc, /portableNoteNeedsCopy\(input,noteIdMap,\{importedRenderProjects\}\)/);
  assert.match(appSrc, /added\.renderFileName=cleanRenderName/);
});

// ============================================================================
// 85.9 (M-33): VaultStore.deletionPlan skips unsafe prose attachment paths cleanly
// ============================================================================

test('85.9 (M-33): VaultStore.deletionPlan and deleteVault succeed when note prose mentions Windows reserved device names or >600-char image filenames', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v85-m33-'));
  try {
    const vs = new VaultStore({userData: path.join(tmpDir, 'ud')});
    const vaultDir = path.join(tmpDir, 'vault');
    fs.mkdirSync(vaultDir, {recursive: true});
    vs.openFolder(vaultDir);

    // Import one genuine attachment
    const png = makeValidPng(2, 2, [20, 120, 90]);
    const imp = vs.importAttachment({vaultToken: vs.token, name: 'real-plot.png', base64: Buffer.from(png).toString('base64')});
    assert.equal(imp.ok, true);

    // Put harmless prose mentioning Windows reserved names and >600-char image path into note source & preamble
    const longPath = 'attachments/' + 'a'.repeat(610) + '.png';
    const data = JSON.parse(vs.read());
    data.notes.push({
      id: 'n-m33',
      title: 'Paths Note',
      source: [
        'Example paths in prose: figures/aux.png, attachments/con.png, figures/com1.jpg, attachments/nul.jpeg.',
        `Very long path: ${longPath}`,
        `Real image: \\includegraphics{${imp.path}}`,
      ].join('\n'),
      preamble: '% figures/lpt1.png',
      updatedAt: new Date().toISOString(),
    });
    assert.equal(vs.save(JSON.stringify(data), vs.token), true);

    // Must NOT throw "Unsafe vault path."
    const plan = vs.deletionPlan(vs.token);
    assert.equal(plan.attachmentCount, 1, 'real imported attachment is still planned and counted');
    const deleted = vs.deleteVault(vs.token, plan.id);
    assert.equal(deleted.ok, true);
    assert.ok(fs.existsSync(path.join(deleted.backupPath, imp.path)), 'real attachment backed up safely');
    assert.equal(fs.existsSync(path.join(vaultDir, imp.path)), false, 'real attachment removed from deleted vault');
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
