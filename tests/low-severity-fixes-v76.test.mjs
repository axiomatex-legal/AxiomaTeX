import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {wikiLinkRanges} from '../app/src/main/assets/core.mjs';
import {createEmbedResolver, expandEmbedsForPDF} from '../app/src/main/assets/embed-model.mjs';
import {instrumentNavigation} from '../app/src/main/assets/pdf-navigation.mjs';
import {createCommandUsageIndex, createEditorTools} from '../app/src/main/assets/editor-tools.mjs';
import {createDocumentIdentityUI} from '../app/src/main/assets/document-identity-ui.mjs';
import {serializedLivePrefixLength} from '../app/src/main/assets/live-dom-offset.mjs';
import {createImageWorkflow} from '../app/src/main/assets/image-workflow.mjs';
import {GraphView, GRAPH_CSS} from '../app/src/main/assets/graph.mjs';
import {
  replaySelection,
  createReplayAnchor,
  createReplaySteps,
  makeDerivationPresentation,
  planDerivationUpdate,
  remapReplaySteps,
  replayGeneratedRanges,
} from '../app/src/main/assets/derivation-replay.mjs';
import {normalizeDrawingProject} from '../app/src/main/assets/drawing-model.mjs';
import {buildItemArrowheads} from '../app/src/main/assets/drawing-physics-shapes.mjs';
import {exportDrawingTikZ} from '../app/src/main/assets/drawing-tikz-export.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');
const readRoot = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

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
      get nodeName() { return el.tagName; },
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
      clientWidth: 640,
      clientHeight: 480,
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
          if (typeof n === 'string') { el.childNodes.push({nodeType: 3, data: n, textContent: n, parentNode: el}); continue; }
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
      showModal() { el.open = true; },
      close() { el.open = false; },
      focus() { doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
      scrollIntoView() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      hasPointerCapture() { return false; },
      getBoundingClientRect() {
        return el._rect || {left: 0, top: 0, right: el.offsetWidth, bottom: el.offsetHeight, width: el.offsetWidth, height: el.offsetHeight};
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
          const tokens = part.match(/^[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|#[a-zA-Z0-9_-]+/g);
          if (!tokens) return false;
          for (const tok of tokens) {
            if (tok.startsWith('.')) { if (!classes.has(tok.slice(1))) return false; }
            else if (tok.startsWith('#')) { if (el.id !== tok.slice(1)) return false; }
            else if (tok.startsWith('[')) {
              const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(tok);
              if (!m) return false;
              if (m[2] === undefined) { if (!attrMap.has(m[1])) return false; }
              else if (attrMap.get(m[1]) !== m[2]) return false;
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
        else el.setAttribute(k, '');
      } else {
        el.setAttribute(k, v);
      }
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
  const storage = new Map();
  win = {
    innerWidth, innerHeight,
    devicePixelRatio: 1,
    performance: globalThis.performance,
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    localStorage: {
      getItem: k => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    navigator: {clipboard: {writeText: () => Promise.resolve()}},
    getComputedStyle: () => ({getPropertyValue: () => ''}),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    matchMedia: () => ({matches: false}),
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
      opts?.signal?.addEventListener?.('abort', () => win.removeEventListener(type, fn));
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
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: data => ({nodeType: 3, data: String(data), textContent: String(data), parentNode: null}),
    createDocumentFragment() {
      return {isFragment: true, childNodes: [], append(...nodes) { for (const n of nodes) if (n) this.childNodes.push(n); }};
    },
    querySelector: sel => doc.documentElement.querySelector(sel),
    querySelectorAll: sel => doc.documentElement.querySelectorAll(sel),
    addEventListener(type, fn, opts) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
      opts?.signal?.addEventListener?.('abort', () => doc.removeEventListener(type, fn));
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
  doc.head = makeEl('head');
  doc.body = makeEl('body');
  doc.documentElement.append(doc.head, doc.body);
  doc.activeElement = doc.body;
  win.document = doc;
  return {doc, win, makeEl, winListeners, docListeners};
}

async function withGlobalDom(dom, fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  try {
    return await fn();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
}

// ============================================================================
// 76.1 (#36) — embed-model.mjs withoutComments preserves \\ before %
// ============================================================================

test('76.1 (#36): withoutComments preserves \\\\ line breaks before % comments while stripping real comments', () => {
  const src = readAsset('embed-model.mjs');
  assert.ok(
    src.includes(String.raw`const withoutComments=value=>String(value).replace(/(^|[^\\])((?:\\\\)*)%[^\r\n]*/g,'$1$2');`),
    'withoutComments captures and preserves even backslash pairs before %',
  );

  // Behavioral check via expandEmbedsForPDF preamble residue detection:
  // A preamble containing a stray `\\` before `% comment` MUST NOT be erased by withoutComments!
  const runExpand = embeddedPreamble => {
    const notes = [
      {id: 'host', title: 'Host', source: '![[Child]]{pdf=include}', preamble: ''},
      {id: 'child', title: 'Child', source: 'Hello world.', preamble: embeddedPreamble},
    ];
    const resolver = createEmbedResolver({notes});
    return expandEmbedsForPDF(notes[0].source, {resolver, noteId: 'host', preamble: ''});
  };
  const withBreakComment = runExpand('\\\\% stray line break before comment\n');
  assert.ok(
    withBreakComment.issues.some(issue => issue.code === 'unsupported-preamble'),
    'stray \\\\ before % comment is preserved as non-comment residue rather than silently dropped',
  );

  // Pure comments (0 backslashes before %) still strip cleanly with zero unsupported-preamble issue
  const pureComment = runExpand('% pure comment line\n\\newcommand{\\foo}{x} % trailing comment\n');
  assert.deepEqual(pureComment.issues, [], 'pure comments still strip cleanly');

  // Escaped \% remains preserved (not treated as comment)
  const escapedPercent = runExpand('\\% literal percent\n');
  assert.ok(escapedPercent.issues.some(issue => issue.code === 'unsupported-preamble'), 'escaped \\% is preserved');
});

// ============================================================================
// 76.2 (#37) — pdf-navigation.mjs \verb**foo* single-* skip & early return
// ============================================================================

test('76.2 (#37): instrumentNavigation scans \\verb**foo*, \\verb*+bar+, \\verb|baz|, \\verb{brace{ and EOF \\verb* accurately', () => {
  const starDelim = String.raw`Before \verb**foo* after.`;
  const nav1 = instrumentNavigation(starDelim);
  assert.equal(nav1.available, true);
  const verbEntry1 = nav1.entries.find(e => e.kind === 'command');
  assert.ok(verbEntry1, 'found verb entry for \\verb**foo*');
  assert.equal(verbEntry1.expected, 'foo', '\\verb**foo* uses second * as delimiter (not skipping into f)');
  assert.equal(starDelim.slice(verbEntry1.start, verbEntry1.end), String.raw`\verb**foo*`);
  assert.ok(nav1.entries.some(e => e.kind === 'text' && e.expected === 'after.'), 'word after \\verb**foo* is still indexed');

  const plusDelim = String.raw`Before \verb*+bar+ after.`;
  const nav2 = instrumentNavigation(plusDelim);
  const verbEntry2 = nav2.entries.find(e => e.kind === 'command');
  assert.equal(verbEntry2?.expected, 'bar');
  assert.equal(plusDelim.slice(verbEntry2.start, verbEntry2.end), String.raw`\verb*+bar+`);

  const braceDelim = String.raw`Before \verb{brace{ after.`;
  const nav3 = instrumentNavigation(braceDelim);
  const verbEntry3 = nav3.entries.find(e => e.kind === 'command');
  assert.equal(verbEntry3?.expected, 'brace');
  assert.equal(braceDelim.slice(verbEntry3.start, verbEntry3.end), String.raw`\verb{brace{`);
  assert.ok(nav3.entries.some(e => e.kind === 'text' && e.expected === 'after.'));

  const eofStar = String.raw`Before \verb*`;
  const nav4 = instrumentNavigation(eofStar);
  assert.equal(nav4.available, true);
  assert.ok(nav4.entries.some(e => e.kind === 'text' && e.expected === 'Before'));
});

// ============================================================================
// 76.3 (#38) — editor-tools.mjs updateCompletion never mutates shared Sets
// ============================================================================

test('76.3 (#38): updateCompletion merges local preamble signatures without mutating shared Sets in commandUsageIndex', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const pane = dom.makeEl('div');
    const toolbar = dom.makeEl('div');
    const editorEl = dom.makeEl('textarea');
    pane.append(toolbar, editorEl);
    dom.doc.body.append(pane);

    const sharedIndex = createCommandUsageIndex();
    sharedIndex.update('note-other', String.raw`\newcommand{\myop}[1]{#1} \myop{a}`);
    const sharedSetBefore = sharedIndex.snapshot().signatures.get('myop');
    assert.ok(sharedSetBefore instanceof Set, 'shared index has signature Set for \\myop');
    assert.deepEqual([...sharedSetBefore], ['{}']);

    const localNote = String.raw`\myo`;
    const localPreamble = String.raw`\newcommand{\myop}[2]{#1+#2}`;
    editorEl.value = localNote;
    editorEl.selectionStart = editorEl.selectionEnd = localNote.length;
    editorEl.focus();

    const tools = createEditorTools({
      element: pane,
      mount: toolbar,
      commandUsageIndex: sharedIndex,
      getUsageKey: () => 'note-local',
      getCommandSources: () => [localNote, localPreamble],
      adapter: {
        getElement: () => editorEl,
        getSource: () => editorEl.value,
        getSelection: () => ({start: editorEl.selectionStart, end: editorEl.selectionEnd}),
        replaceRange: () => true,
        revealRange: () => {},
        focus: () => editorEl.focus(),
      },
    });
    try {
      pane.dispatchEvent({type: 'input', target: editorEl});
      await new Promise(r => setTimeout(r, 70));

      const popup = dom.doc.querySelector('.editor-command-popup');
      const labels = popup.querySelectorAll('.editor-command-option code').map(el => el.textContent);
      assert.ok(labels.some(l => l.includes('\\myop{}{}')), `local preamble signature merged into completion popup (got: ${JSON.stringify(labels)})`);

      const sharedSetAfter = sharedIndex.snapshot().signatures.get('myop');
      assert.strictEqual(sharedSetAfter, sharedSetBefore, 'shared index retains its Set instance');
      assert.deepEqual([...sharedSetAfter], ['{}'], 'shared commandUsageIndex Set MUST NOT be mutated with local preamble {}{} signature');
    } finally {
      tools.destroy();
    }
  });
});

// ============================================================================
// 76.4 (Item #39 verified intended invariant) — core.mjs wikiLinkRanges
//      rejects same-line nested brackets per core.test.mjs:177-180
// ============================================================================

test('76.4 (Item #39 intended invariant): wikiLinkRanges rejects same-line nested/interrupted links while recovering cleanly across newlines', () => {
  assert.deepEqual(wikiLinkRanges('[[a [[b]] ]]'), [], 'same-line nested brackets stay rejected per core.test.mjs:178');
  assert.deepEqual(wikiLinkRanges('[[a $b$]]'), [], 'math-interrupted link stays rejected');
  assert.deepEqual(wikiLinkRanges('[[a %b]]'), [], 'comment-interrupted link stays rejected');
  const multi = '[[unfinished\n[[Good]]';
  const links = wikiLinkRanges(multi);
  assert.deepEqual(links.map(l => l.target), ['Good'], 'recovery resumes cleanly after a newline per core.test.mjs:180');
  assert.equal(multi.slice(links[0].start, links[0].end), '[[Good]]');
});

// ============================================================================
// 76.5 (#40) — document-identity-ui.mjs lowercases hex for <input type="color">
// ============================================================================

test('76.5 (#40): typing uppercase hex in Document Identity UI assigns lowercase hex to <input type="color">', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const ui = createDocumentIdentityUI({
      root,
      getContext: () => ({
        vaultId: 'v1', noteId: 'n1', title: 'Paper', source: 'Body', paperColor: '#ffffff',
        documentIdentity: {
          author: {enabled: true, colorMode: 'manual', color: '#112233'},
          watermark: {enabled: true, text: 'DRAFT', colorMode: 'manual', color: '#445566'},
        },
      }),
      apply: () => true,
    });
    try {
      ui.open();
      for (const fieldName of ['author.color', 'watermark.color']) {
        const hexInput = root.querySelector(`[data-color-hex="${fieldName}"]`);
        const colorPicker = root.querySelector(`[data-field="${fieldName}"]`);
        hexInput.focus();
        hexInput.value = '#AABBCC';
        hexInput.dispatchEvent({type: 'input', target: hexInput});
        assert.equal(colorPicker.value, '#aabbcc', `<input type="color"> for ${fieldName} receives lowercase #aabbcc`);
      }
    } finally {
      ui.dispose();
    }
  });
});

// ============================================================================
// 76.6 (#41) — live-dom-offset.mjs skips empty-placeholder lone <br>
// ============================================================================

test('76.6 (#41): serializedLivePrefixLength matches LiveEditor.serialize on lone bare <br> placeholder', () => {
  const dom = makeRichDom();
  const atomSource = node => node.getAttribute?.('data-source-hidden') != null ? node.textContent : null;

  // 1. Plain empty editor: <div id="root"><br></div>
  const emptyRoot = dom.makeEl('div');
  emptyRoot.append(dom.makeEl('br'));
  assert.equal(serializedLivePrefixLength(emptyRoot, emptyRoot, 0, {atomSource}), 0);
  assert.equal(serializedLivePrefixLength(emptyRoot, emptyRoot, 1, {atomSource}), 0, 'lone bare <br> returns 0, not 1');

  // 2. Full-document empty body: [hidden PRE][<br>][hidden POST]
  const fullRoot = dom.makeEl('div');
  const pre = dom.makeEl('span', {'data-source-hidden': ''});
  pre.textContent = '\\documentclass{article}\n\\begin{document}\n';
  const br = dom.makeEl('br');
  const post = dom.makeEl('span', {'data-source-hidden': ''});
  post.textContent = '\\end{document}';
  fullRoot.append(pre, br, post);
  assert.equal(serializedLivePrefixLength(fullRoot, fullRoot, 2, {includeHidden: true, atomSource}), pre.textContent.length, 'after placeholder <br> with hidden included equals exact preamble length');
  assert.equal(serializedLivePrefixLength(fullRoot, fullRoot, 2, {includeHidden: false, atomSource}), 0, 'after placeholder <br> with hidden excluded equals 0');
  assert.equal(serializedLivePrefixLength(fullRoot, fullRoot, 3, {includeHidden: true, atomSource}), pre.textContent.length + post.textContent.length, 'end of full empty doc has no phantom +1');

  // 3. Genuine non-empty <br> cases still count as 1 each
  const twoBrRoot = dom.makeEl('div');
  twoBrRoot.append(dom.makeEl('br'), dom.makeEl('br'));
  assert.equal(serializedLivePrefixLength(twoBrRoot, twoBrRoot, 1, {atomSource}), 1, 'first <br> of two counts as newline');
  assert.equal(serializedLivePrefixLength(twoBrRoot, twoBrRoot, 2, {atomSource}), 2, 'both <br> count as newlines');

  const textBrRoot = dom.makeEl('div');
  textBrRoot.append('abc', dom.makeEl('br'));
  assert.equal(serializedLivePrefixLength(textBrRoot, textBrRoot, 2, {atomSource}), 4, 'text + <br> counts as 4');
});

// ============================================================================
// 76.7 (#42) — image-workflow.mjs & app.mjs keep Figure size / Edit figure synced
// ============================================================================

test('76.7 (#42): createImageWorkflow exposes refreshFigureButtons/scheduleFigureRefresh and app.mjs invokes them on note, mode, and source changes', async () => {
  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const root = dom.makeEl('div');
    const preambleTools = dom.makeEl('div', {'data-id': 'preamble-tools'});
    const liveElement = dom.makeEl('div');
    const sourceElement = dom.makeEl('textarea');
    root.append(preambleTools, liveElement, sourceElement);
    dom.doc.body.append(root);

    let currentSource = String.raw`\includegraphics[width=0.9\linewidth]{attachments/fig1.png}`;
    const wf = createImageWorkflow({
      root,
      liveElement,
      sourceElement,
      getContext: () => ({noteId: 'n1', vaultToken: 'tok-1', source: currentSource, preamble: ''}),
      insertSource: () => true,
    });
    try {
      const sizeBtn = root.querySelector('.image-figure-size-button');
      const editBtn = root.querySelector('.image-edit-drawing-button');
      assert.equal(sizeBtn.hidden, false, 'buttons visible on note with figure');
      assert.equal(editBtn.hidden, false);

      // Simulate switching to a figure-free note in Source/Render mode (no liveElement DOM mutation, no input event)
      currentSource = 'Plain text note without any figures.';
      sourceElement.value = currentSource;
      wf.refreshFigureButtons();
      assert.equal(sizeBtn.hidden, true, 'Figure size hidden immediately after note switch');
      assert.equal(editBtn.hidden, true, 'Edit figure hidden immediately after note switch');

      // Switch back to a note with a figure
      currentSource = String.raw`\includegraphics{attachments/fig2.jpg}`;
      sourceElement.value = currentSource;
      wf.refreshFigureButtons();
      assert.equal(sizeBtn.hidden, false, 'Figure size shown immediately when switching to note with figure');
      assert.equal(editBtn.hidden, false, 'Edit figure shown immediately when switching to note with figure');
    } finally {
      wf.dispose();
    }
  });

  // Verify app.mjs wires images hoisting + refresh/schedule calls cleanly
  const app = readAsset('app.mjs');
  assert.match(app, /let destroyed=false,[^\n]*,images=null;/, 'app.mjs hoists let images=null to avoid TDZ');
  assert.match(app, /function updateSource\([\s\S]{0,1400}images\?\.scheduleFigureRefresh\?\.\(\);/, 'updateSource schedules figure button refresh');
  const openNoteIdx = app.indexOf('function openNote(');
  assert.ok(openNoteIdx !== -1 && app.slice(openNoteIdx, openNoteIdx + 2800).includes('images?.refreshFigureButtons?.();'), 'openNote refreshes figure buttons');
  const setModeIdx = app.indexOf('function setMode(');
  assert.ok(setModeIdx !== -1 && app.slice(setModeIdx, setModeIdx + 2800).includes('images?.refreshFigureButtons?.();'), 'setMode refreshes figure buttons');
  assert.match(app, /if\(sourceChanged\|\|frameChanged\)images\?\.refreshFigureButtons\?\.\(\);/, 'store.subscribe refreshes figure buttons on sibling/external source change');
});

// ============================================================================
// 76.8 (#43) — graph.mjs clears .is-dragging on pinch/hide & uses --error-ink
// ============================================================================

test('76.8 (#43): GraphView clears .is-dragging when a node drag converts to pinch or hides, and uses var(--error-ink,#b23d36) for delete hover hint', async () => {
  assert.match(GRAPH_CSS, /\.ag-inspector\.is-delete \.ag-inspector-hint \{ color:var\(--error-ink,#b23d36\);/, 'delete inspector hint uses theme-aware --error-ink');

  const dom = makeRichDom();
  await withGlobalDom(dom, async () => {
    const container = dom.makeEl('div');
    container._rect = {left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400};
    container.clientWidth = 600;
    container.clientHeight = 400;
    dom.doc.body.append(container);
    const graph = new GraphView(container);
    try {
      graph.setData({nodes: [{id: 'n1', title: 'Alpha'}, {id: 'n2', title: 'Beta'}], edges: [{source: 'n1', target: 'n2'}]}, 'n1');
      const nodeGroup = graph.nodeElements.get('n1');
      assert.ok(nodeGroup, 'node n1 rendered');

      // Finger 1 starts dragging n1 -> .is-dragging added
      graph._pointerDown({button: 0, pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 100, target: nodeGroup, preventDefault() {}});
      assert.equal(graph._dragNode, 'n1');
      assert.ok(nodeGroup.getAttribute('class').includes('is-dragging'), 'finger 1 drag applies .is-dragging');

      // Finger 2 touches down -> transitions to pinch -> .is-dragging cleared IMMEDIATELY!
      graph._pointerDown({button: 0, pointerType: 'touch', pointerId: 2, clientX: 250, clientY: 200, target: graph.svg, preventDefault() {}});
      assert.equal(graph._dragNode, null);
      assert.ok(!nodeGroup.getAttribute('class').includes('is-dragging'), '_beginPinch immediately clears .is-dragging on previously dragged node');

      // Lift both fingers -> stays clean
      graph._pointerUp({pointerId: 2}, false);
      graph._pointerUp({pointerId: 1}, false);
      assert.ok(!nodeGroup.getAttribute('class').includes('is-dragging'), '.is-dragging stays cleared after pinch ends');

      // Mid-drag setVisible(false) also clears .is-dragging and .is-moving
      graph._pointerDown({button: 0, pointerType: 'touch', pointerId: 3, clientX: 100, clientY: 100, target: nodeGroup, preventDefault() {}});
      assert.ok(nodeGroup.getAttribute('class').includes('is-dragging'));
      graph.setVisible(false);
      assert.equal(graph._dragNode, null);
      assert.ok(!nodeGroup.getAttribute('class').includes('is-dragging'), 'setVisible(false) clears .is-dragging');
      assert.equal(graph.svg.classList.contains('is-moving'), false, 'setVisible(false) clears .is-moving');
    } finally {
      graph.destroy();
    }
  });
});

// ============================================================================
// 76.9 (#44) — derivation-replay.mjs handles CRLF markers without false conflict
// ============================================================================

test('76.9 (#44): Derivation Replay matches CRLF BEGIN/END markers cleanly and avoids false CRLF conflicts while detecting real edits', () => {
  const src = 'Step one $x > 0$.\n\nStep two $x^2 > 0$.\n';
  const sel = replaySelection(src);
  const anchor = createReplayAnchor(src, sel.start, sel.end, sel);
  const steps = createReplaySteps(src);
  const deck = makeDerivationPresentation({sourceTarget: {noteId: 'orig'}, anchor, steps, mode: 'frames', label: 'CRLF Test'});
  const record = deck.derivationReplays[0];

  // Convert deck source to Windows CRLF line endings (simulating external Windows editor save)
  const crlfDeck = {...deck, source: deck.source.replace(/\r?\n/g, '\r\n')};

  // replayGeneratedRanges finds every step marker under CRLF
  const crlfRanges = replayGeneratedRanges(crlfDeck.source, record);
  assert.equal(crlfRanges.length, 2, 'replayGeneratedRanges matches all CRLF BEGIN/END markers');

  // Updating source updates the CRLF deck cleanly with ZERO false conflicts!
  const nextSrc = src.replace('Step two', 'Step 2');
  const nextAnchor = createReplayAnchor(nextSrc, 0, nextSrc.length, {wholeBody: true});
  const plan = planDerivationUpdate(crlfDeck, record, {anchor: nextAnchor, steps: remapReplaySteps(record, nextSrc)});
  assert.equal(plan.ok, true, `CRLF deck updates cleanly without marker or EOL failure (got: ${plan.error})`);
  assert.match(plan.note.source, /Step 2/);

  // Real manual edit inside CRLF body MUST still be flagged for review!
  const manuallyEditedCrlf = {...crlfDeck, source: crlfDeck.source.replace('Step two', 'Hand-edited two')};
  const conflictPlan = planDerivationUpdate(manuallyEditedCrlf, record, {anchor: nextAnchor, steps: remapReplaySteps(record, nextSrc)});
  assert.equal(conflictPlan.ok, false);
  assert.equal(conflictPlan.requiresReview, true, 'real edit inside CRLF generated range still triggers review');
});

// ============================================================================
// 76.10 (#45) — TikZ line arrowMid honors arrowEnd style (open/filled/stealth)
// ============================================================================

test('76.10 (#45): buildItemArrowheads({onlyMid}) and exportDrawingTikZ preserve open/filled/stealth midpoint arrowhead styles on line items', () => {
  const baseLine = {id: 'l1', type: 'line', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 20, y1: 60, x2: 220, y2: 60, arrowMid: 'forward'};

  // Direct buildItemArrowheads({onlyMid: true}) checks
  const openMid = buildItemArrowheads({...baseLine, arrowEnd: 'open'}, [{x: 20, y: 60}, {x: 220, y: 60}], 2, {onlyMid: true});
  assert.equal(openMid.filled.length, 0, 'open mid-arrow is stroked, not filled');
  assert.equal(openMid.stroked.length, 1, 'open mid-arrow emits 1 stroked chevron');

  const filledMid = buildItemArrowheads({...baseLine, arrowEnd: 'filled'}, [{x: 20, y: 60}, {x: 220, y: 60}], 2, {onlyMid: true});
  assert.equal(filledMid.filled.length, 1);
  assert.equal(filledMid.filled[0].length, 4, 'filled triangle has M, L, L, Z (4 cmds — no stealth notch)');

  const stealthMid = buildItemArrowheads({...baseLine, arrowEnd: 'stealth'}, [{x: 20, y: 60}, {x: 220, y: 60}], 2, {onlyMid: true});
  assert.equal(stealthMid.filled.length, 1);
  assert.equal(stealthMid.filled[0].length, 5, 'stealth dart has M, L, L, L, Z (5 cmds with notch)');

  // End-to-end exportDrawingTikZ checks
  const openTikz = exportDrawingTikZ(normalizeDrawingProject({width: 300, height: 120, items: [{...baseLine, arrowEnd: 'open'}]})).code;
  assert.doesNotMatch(openTikz, /\\fill\[/, 'line with arrowEnd: open + arrowMid emits stroked open mid-arrow, NOT \\fill stealth');
  assert.equal((openTikz.match(/\\draw\[/g) || []).length, 2, '1 main line \\draw + 1 stroked open mid-arrow \\draw');

  const filledTikz = exportDrawingTikZ(normalizeDrawingProject({width: 300, height: 120, items: [{...baseLine, arrowEnd: 'filled', arrowMid: 'backward'}]})).code;
  const fillMatch = /\\fill\[[^\]]+\]\s*([^;]+);/.exec(filledTikz);
  assert.ok(fillMatch, 'filled mid-arrow emits \\fill');
  assert.equal((fillMatch[1].match(/--/g) || []).length, 3, 'filled triangle has 3 segments (v0 -- v1 -- v2 -- cycle), not 4-segment stealth');

  const stealthTikz = exportDrawingTikZ(normalizeDrawingProject({width: 300, height: 120, items: [{...baseLine, arrowEnd: 'stealth'}]})).code;
  const stealthMatch = /\\fill\[[^\]]+\]\s*([^;]+);/.exec(stealthTikz);
  assert.ok(stealthMatch, 'stealth mid-arrow emits \\fill');
  assert.equal((stealthMatch[1].match(/--/g) || []).length, 4, 'stealth mid-arrow keeps 4 segments (v0 -- v1 -- notch -- v2 -- cycle)');
});

// ============================================================================
// 76.11 (#46) — Python packaging & build-input scripts explicit UTF-8 encoding
// ============================================================================

test('76.11 (#46): Python packaging & build-input scripts specify encoding="utf-8" on every read_text, write_text, and text subprocess.run call', () => {
  function extractCalls(src, pattern) {
    const out = [];
    for (const m of src.matchAll(pattern)) {
      const openIdx = m.index + m[0].length - 1;
      let depth = 1, i = openIdx + 1, quote = '';
      while (i < src.length && depth > 0) {
        const ch = src[i];
        if (quote) {
          if (ch === '\\') { i += 2; continue; }
          if (ch === quote) quote = '';
        } else if (ch === "'" || ch === '"') {
          quote = ch;
        } else if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          depth--;
        }
        i++;
      }
      out.push({name: m[1], full: src.slice(m.index, i), args: src.slice(openIdx + 1, i - 1)});
    }
    return out;
  }

  const scripts = [
    'package-source.py',
    'build-windows-isolated.py',
    'prepare-offline-build.py',
    'prepare-official-build.py',
    'test-build-inputs.py',
  ];
  for (const name of scripts) {
    const src = readRoot('tools', name);
    const rwCalls = extractCalls(src, /\.(read_text|write_text)\(/g);
    assert.ok(rwCalls.length > 0, `${name} has read_text/write_text calls`);
    for (const call of rwCalls) {
      assert.match(call.args, /encoding\s*=\s*['"]utf-8['"]/, `${name}: ${call.name}() missing encoding='utf-8': ${call.full}`);
    }
    const subprocCalls = extractCalls(src, /(subprocess\.run)\(/g);
    for (const call of subprocCalls) {
      if (/\btext\s*=\s*True\b/.test(call.args)) {
        assert.match(call.args, /encoding\s*=\s*['"]utf-8['"]/, `${name}: subprocess.run(text=True) missing encoding='utf-8': ${call.full}`);
      }
    }
  }
});
