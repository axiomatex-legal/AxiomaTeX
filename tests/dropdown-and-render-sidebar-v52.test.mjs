import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';

import {
  filterAndRankItems,
  computeVirtualWindow,
  createCraftSelect,
  closeAllCraftSelects,
} from '../app/src/main/assets/craft-select.mjs';
import {
  normalizeRenderFileTreeState,
  createRenderFileTree,
} from '../app/src/main/assets/render-file-tree.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

/** Minimal in-memory DOM shim sufficient to exercise createCraftSelect & createRenderFileTree deterministically in Node. */
function createMockDom() {
  class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _sync() { this.el._className = [...this.set].join(' '); }
    _fromString(v) { this.set = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    add(...cls) { for (const c of cls) if (c) this.set.add(c); this._sync(); }
    remove(...cls) { for (const c of cls) this.set.delete(c); this._sync(); }
    toggle(c, force) {
      const has = this.set.has(c);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.set.add(c); else this.set.delete(c);
      this._sync();
      return next;
    }
    contains(c) { return this.set.has(c); }
  }

  class MockNode {
    constructor(doc, tagName) {
      this.ownerDocument = doc;
      this.tagName = String(tagName || '').toUpperCase();
      this.parentNode = null;
      this.childNodes = [];
      this.attrs = new Map();
      this.dataset = {};
      this.style = {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); this[k] = String(v); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      };
      this.classList = new MockClassList(this);
      this._className = '';
      this._listeners = new Map();
      this.hidden = false;
      this.disabled = false;
      this.value = '';
      this.scrollTop = 0;
      this.title = '';
      this.id = '';
      this._text = '';
      this._innerHTML = '';
    }
    get className() { return this._className; }
    set className(v) { this._className = String(v || ''); this.classList._fromString(this._className); }
    get children() { return this.childNodes.filter(c => c.tagName !== '#TEXT'); }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body || cur === this.ownerDocument.head) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent() {
      if (this.tagName === '#TEXT') return this._text;
      if (this.childNodes.length) return this.childNodes.map(c => c.textContent).join('');
      return this._text;
    }
    set textContent(v) {
      this.childNodes = [];
      this._text = String(v ?? '');
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = String(v ?? '');
      // Parse minimal data-tree-action / data-tree-panel / class elements for render-file-tree tests
      this.childNodes = [];
      const tagRe = /<(button|div|form|input|span)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(this._innerHTML)) !== null) {
        const el = new MockNode(this.ownerDocument, m[1]);
        const attrStr = m[2] || '';
        const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
        let a;
        while ((a = attrRe.exec(attrStr)) !== null) {
          el.setAttribute(a[1], a[2]);
        }
        el.parentNode = this;
        this.childNodes.push(el);
      }
    }
    setAttribute(k, v) {
      const sv = String(v);
      this.attrs.set(k, sv);
      if (k === 'class') this.className = sv;
      else if (k === 'id') this.id = sv;
      else if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = sv;
      }
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.tagName === '#FRAGMENT') {
          this.append(...n.childNodes.slice());
          n.childNodes = [];
          continue;
        }
        if (typeof n === 'string') {
          const t = this.ownerDocument.createTextNode(n);
          t.parentNode = this;
          this.childNodes.push(t);
          continue;
        }
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.childNodes.push(n);
      }
    }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (!n) continue;
        if (n.parentNode) n.remove();
        n.parentNode = this;
        this.childNodes.unshift(n);
      }
    }
    insertBefore(node, ref) {
      if (node.parentNode) node.remove();
      node.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx < 0) this.childNodes.push(node);
      else this.childNodes.splice(idx, 0, node);
    }
    replaceChildren(...nodes) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(selector) {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (!part) return false;
        if (part === 'dialog') return this.tagName === 'DIALOG';
        if (part === '.modal-backdrop') return this.classList.contains('modal-backdrop');
        const m = part.match(/^([a-z0-9-]*)?(\.[a-z0-9_-]+)?(?:\[([a-z0-9_-]+)(?:="([^"]*)")?\])?$/i);
        if (!m) return false;
        const [, tag, cls, attr, val] = m;
        if (tag && this.tagName !== tag.toUpperCase()) return false;
        if (cls && !this.classList.contains(cls.slice(1))) return false;
        if (attr) {
          const camel = attr.startsWith('data-') ? attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()) : null;
          const got = this.attrs.has(attr) ? this.attrs.get(attr) : (camel && camel in this.dataset ? this.dataset[camel] : null);
          if (got === null || got === undefined) return false;
          if (val !== undefined && String(got) !== val) return false;
        }
        return true;
      });
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = node => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    addEventListener(type, fn, opts) {
      const signal = typeof opts === 'object' ? opts?.signal : null;
      if (signal?.aborted) return;
      const list = this._listeners.get(type) || [];
      list.push(fn);
      this._listeners.set(type, list);
      if (signal) {
        signal.addEventListener('abort', () => this.removeEventListener(type, fn), {once: true});
      }
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(event) {
      event.target ||= this;
      event.preventDefault ||= () => { event.defaultPrevented = true; };
      event.stopPropagation ||= () => { event.propagationStopped = true; };
      // Run document capture listeners first for pointerdown
      if (event.type === 'pointerdown' && this !== this.ownerDocument) {
        for (const fn of [...(this.ownerDocument._listeners.get(event.type) || [])]) fn(event);
      }
      let cur = this;
      while (cur && !event.propagationStopped) {
        for (const fn of [...(cur._listeners.get(event.type) || [])]) fn(event);
        cur = cur.parentNode;
      }
      return !event.defaultPrevented;
    }
    focus() { this.ownerDocument.activeElement = this; }
    getBoundingClientRect() { return {left: 80, top: 48, right: 280, bottom: 72, width: 200, height: 24}; }
  }

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({getPropertyValue: () => '1'}),
    addEventListener() {},
    removeEventListener() {},
  };
  const doc = new MockNode(null, '#DOCUMENT');
  doc.ownerDocument = doc;
  doc.defaultView = win;
  doc.documentElement = new MockNode(doc, 'HTML');
  doc.head = new MockNode(doc, 'HEAD');
  doc.body = new MockNode(doc, 'BODY');
  doc.documentElement.append(doc.head, doc.body);
  doc.activeElement = null;
  doc.createElement = tag => new MockNode(doc, tag);
  doc.createTextNode = txt => {
    const n = new MockNode(doc, '#TEXT');
    n._text = String(txt ?? '');
    return n;
  };
  doc.createDocumentFragment = () => new MockNode(doc, '#FRAGMENT');
  return {doc, win};
}

test('52.1: filterAndRankItems O(N) 4-bucket multi-token ranking and 50,000-note latency stress', () => {
  const sample = [
    {value: '1', label: 'Subconnectedness Theory', searchKey: 'subconnectedness theory'},
    {value: '2', label: 'Path connectedness and Homotopy (16)', searchKey: 'path connectedness and homotopy (16)'},
    {value: '3', label: 'Connectedness (7)', searchKey: 'connectedness (7)'},
    {value: '4', label: 'connectedness', searchKey: 'connectedness'},
    {value: '5', label: 'Connected Subspaces of the Real Number Line (9)', searchKey: 'connected subspaces of the real number line (9)'},
  ];
  const ranked = filterAndRankItems(sample, 'connectedness');
  assert.deepEqual(
    ranked.items.map(i => i.value),
    ['4', '3', '2', '1'],
    'ranking must prioritize exact > prefix > word-boundary > substring',
  );

  const multi = filterAndRankItems(sample, 'real line');
  assert.deepEqual(multi.items.map(i => i.value), ['5'], 'multi-token AND filter must match all tokens in any order');

  // 10,000-note & 50,000-note scale stress tests
  const big50k = Array.from({length: 50000}, (_, i) => {
    const label = i === 37412 ? 'Topological Compactness Theorem' : `Lecture Note ${i} — Analysis Chapter ${i % 40}`;
    return {value: `n-${i}`, label, searchKey: label.toLocaleLowerCase()};
  });
  // Warm up JIT once before measuring so parallel-runner cold-start GC does not flake
  filterAndRankItems(big50k, 'compactness theorem');
  const t0 = performance.now();
  const hit = filterAndRankItems(big50k, 'compactness theorem');
  const elapsedMs = performance.now() - t0;
  assert.equal(hit.items.length, 1);
  assert.equal(hit.items[0].value, 'n-37412');
  assert.ok(elapsedMs < 500, `50,000-note search took ${elapsedMs.toFixed(1)}ms (expected < 500ms)`);
});

test('52.2: computeVirtualWindow bounds DOM nodes to O(1) across 3 to 500,000 items with extreme-scale compression', () => {
  // Small vault (3 notes): shrink-wraps cleanly
  const small = computeVirtualWindow({count: 3, rowHeight: 32, viewportHeight: 96, scrollTop: 0});
  assert.equal(small.start, 0);
  assert.equal(small.end, 3);
  assert.equal(small.spacerHeight, 96);
  assert.equal(small.scale, 1);

  // 10,000 notes scrolled midway
  const mid = computeVirtualWindow({count: 10000, rowHeight: 32, viewportHeight: 320, scrollTop: 160000});
  assert.ok(mid.end - mid.start <= 20, `expected <= 20 mounted rows, got ${mid.end - mid.start}`);
  assert.equal(mid.firstIndex, 5000);
  assert.equal(mid.rowTop(5000), 160000);

  // 500,000 notes (16,000,000px raw > MAX_SPACER_PX = 8,000,000px) scrolled to the very bottom
  const extreme = computeVirtualWindow({
    count: 500000,
    rowHeight: 32,
    viewportHeight: 320,
    scrollTop: 8000000 - 320,
  });
  assert.equal(extreme.spacerHeight, 8000000);
  assert.equal(extreme.scale, 0.5);
  assert.equal(extreme.end, 500000);
  assert.ok(extreme.end - extreme.start <= 20, `extreme scale must keep <= 20 rows, got ${extreme.end - extreme.start}`);
  assert.ok(Number.isFinite(extreme.rowTop(499999)));
});

test('52.3: createCraftSelect WAI-ARIA, 10,000-note DOM virtualization, XSS-safe highlighting, Escape & destroy lifecycle', () => {
  const {doc} = createMockDom();
  const big10k = Array.from({length: 10000}, (_, i) => {
    const label = i === 9999 ? 'Zeta <script>alert(1)</script> Note' : `Math Note ${i}`;
    return {value: `id-${i}`, label, searchKey: label.toLocaleLowerCase()};
  });
  const changes = [];
  const cs = createCraftSelect({
    doc,
    className: 'pane-note-select',
    ariaLabel: 'Note in this pane',
    searchable: true,
    searchPlaceholder: 'Filter notes…',
    getItems: () => big10k,
    onChange: ev => changes.push(ev),
  });
  doc.body.append(cs.element);
  cs.setValue('id-0', 'Math Note 0');
  assert.equal(cs.value, 'id-0');
  assert.equal(cs.selectedOptions[0].textContent, 'Math Note 0');
  assert.equal(cs.element.getAttribute('role'), 'combobox');
  assert.equal(cs.element.getAttribute('aria-haspopup'), 'listbox');
  assert.equal(cs.element.getAttribute('aria-expanded'), 'false');

  // Open on 10,000 items -> mounted option nodes strictly O(1) (<= 24)
  cs.element.dispatchEvent({type: 'click'});
  assert.equal(cs.isOpen(), true);
  assert.equal(cs.element.getAttribute('aria-expanded'), 'true');
  const mountedOptions = cs.popover.querySelectorAll('.cs-option');
  assert.ok(mountedOptions.length > 0 && mountedOptions.length <= 24, `expected 1..24 mounted options for 10k items, got ${mountedOptions.length}`);

  // Clicking trigger while open closes cleanly (no reopen race)
  cs.element.dispatchEvent({type: 'pointerdown', target: cs.element});
  assert.equal(cs.isOpen(), true, 'pointerdown on trigger must not pre-close before click');
  cs.element.dispatchEvent({type: 'click'});
  assert.equal(cs.isOpen(), false, 'trigger click while open must close');

  // Reopen, filter to XSS-laden note #9999, verify safe textContent & mark highlight, select via Enter
  cs.open();
  const input = cs.popover.querySelector('.cs-search-input');
  input.value = 'zeta';
  input.dispatchEvent({type: 'input'});
  // Because 10,000 > DEBOUNCE_THRESHOLD, wait or test immediate small select; wait 65ms for debounce
  return new Promise(resolve => setTimeout(resolve, 70)).then(() => {
    const filteredRows = cs.popover.querySelectorAll('.cs-option');
    assert.equal(filteredRows.length, 1);
    const mark = filteredRows[0].querySelector('.cs-match');
    assert.ok(mark, 'matching token must be wrapped in <mark class="cs-match">');
    assert.equal(mark.textContent, 'Zeta');
    assert.ok(filteredRows[0].textContent.includes('<script>alert(1)</script>'), 'HTML characters must render literally as safe text nodes');

    // Escape stops propagation & restores focus to trigger
    const escEv = {type: 'keydown', key: 'Escape'};
    cs.popover.dispatchEvent(escEv);
    assert.equal(cs.isOpen(), false);
    assert.equal(escEv.propagationStopped, true);
    assert.equal(doc.activeElement, cs.element);

    // Reopen, filter & select via click -> fires trusted onChange
    cs.open();
    const row0 = cs.popover.querySelector('.cs-option');
    row0.dispatchEvent({type: 'click', target: row0});
    assert.equal(cs.isOpen(), false);
    assert.equal(changes.length, 0, 'selecting already-selected value should not fire duplicate change');

    // Selecting a different value fires {isTrusted: true, value}
    cs.open();
    const rows = cs.popover.querySelectorAll('.cs-option');
    assert.ok(rows.length >= 2);
    rows[1].dispatchEvent({type: 'click', target: rows[1]});
    assert.equal(changes.length, 1);
    assert.equal(changes[0].isTrusted, true);
    assert.equal(changes[0].value, 'id-1');
    assert.equal(cs.value, 'id-1');

    // closeAllCraftSelects & destroy cleanup
    cs.open();
    assert.equal(cs.isOpen(), true);
    closeAllCraftSelects();
    assert.equal(cs.isOpen(), false);
    cs.destroy();
    assert.equal(cs.popover.isConnected, false, 'destroy() must remove popover from document.body');
  });
});

test('52.4: workspace.mjs eliminates 80-note cutoff & typing-time JSON.stringify thrash while preserving all pane dropdowns', () => {
  const ws = readAsset('workspace.mjs');
  assert.match(ws, /import\s*\{createCraftSelect,\s*closeAllCraftSelects\}\s*from\s*'\.\/craft-select\.mjs'/);
  assert.match(ws, /noteSearchKeyCache\s*=\s*new WeakMap/);
  assert.doesNotMatch(ws, /\.slice\(0,80\)/, 'hard 80-item truncation in pane note selector must be removed');
  assert.doesNotMatch(ws, /JSON\.stringify\(list\.map/, 'typing-time JSON.stringify loop in refreshGraphs must be removed');
  assert.match(ws, /pane\.typeSelect\s*=\s*createCraftSelect\(/);
  assert.match(ws, /pane\.noteSelect\s*=\s*select/);
  assert.match(ws, /pane\.drawingSelect\s*=\s*createCraftSelect\(/);
  assert.match(ws, /closeAllCraftSelects\(\)/);
});

test('52.5: Render Mode file tree sidebar collapse (Option 2A), width clamping, AltGr-safe Ctrl+\\, PDF hiding & independent panes', () => {
  // normalizeRenderFileTreeState clamps sidebarWidth cleanly
  assert.equal(normalizeRenderFileTreeState({}).sidebarWidth, 226);
  assert.equal(normalizeRenderFileTreeState({sidebarWidth: 40}).sidebarWidth, 160);
  assert.equal(normalizeRenderFileTreeState({sidebarWidth: 999}).sidebarWidth, 340);
  assert.equal(normalizeRenderFileTreeState({sidebarCollapsed: true}).sidebarCollapsed, true);

  const {doc} = createMockDom();
  const makeRenderPane = (mode = 'source', store) => {
    const root = doc.createElement('div');
    root.dataset.editorMode = mode;
    const headerRow = doc.createElement('div');
    headerRow.className = 'note-header-row';
    headerRow.dataset.id = 'note-header-row';
    const editorScroll = doc.createElement('div');
    editorScroll.dataset.id = 'editor-scroll';
    root.append(headerRow, editorScroll);
    doc.body.append(root);
    let currentMode = mode;
    let persistCount = 0;
    const ctrl = createRenderFileTree({
      root,
      store,
      getActiveNoteId: () => 'r1',
      getMode: () => currentMode,
      onPersist: () => { persistCount++; },
    });
    return {root, headerRow, editorScroll, ctrl, setMode: m => { currentMode = m; root.dataset.editorMode = m; ctrl.setMode(m); }, getPersistCount: () => persistCount};
  };

  const store = {
    current: {
      notes: [{id: 'r1', title: 'main.tex', kind: 'render', source: ''}],
      settings: {renderFileTree: {sidebarCollapsed: false, sidebarWidth: 226}},
    },
  };

  const p1 = makeRenderPane('source', store);
  const toggleBtn = p1.headerRow.querySelector('[data-id="render-sidebar-toggle"]');
  const sidebar = p1.root.querySelector('[data-id="overleaf-file-tree"]');
  const reopenBar = p1.root.querySelector('[data-id="oft-reopen-bar"]');
  assert.ok(toggleBtn, 'header sidebar toggle must mount in .note-header-row');
  assert.equal(p1.headerRow.children[0], toggleBtn, 'toggle must be prepended at leading left edge of .note-header-row');
  assert.equal(sidebar.hidden, false);
  assert.equal(reopenBar.hidden, true);
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');

  // Collapse via header toggle -> 0px dead rail (both sidebar AND reopenBar hidden!)
  toggleBtn.dispatchEvent({type: 'click'});
  assert.equal(sidebar.hidden, true);
  assert.equal(reopenBar.hidden, true, 'Option 2A: reopenBar must stay hidden (0px dead rail) when header toggle is mounted');
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(store.current.settings.renderFileTree.sidebarCollapsed, true);

  // Expand via Ctrl+\
  p1.root.dispatchEvent({type: 'keydown', ctrlKey: true, altKey: false, shiftKey: false, code: 'Backslash'});
  assert.equal(sidebar.hidden, false);
  assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');

  // AltGr (ctrlKey + altKey) MUST be ignored
  p1.root.dispatchEvent({type: 'keydown', ctrlKey: true, altKey: true, shiftKey: false, code: 'Backslash'});
  assert.equal(sidebar.hidden, false, 'AltGr (ctrlKey+altKey) must never toggle sidebar');

  // Shift+Ctrl+\ MUST be ignored
  p1.root.dispatchEvent({type: 'keydown', ctrlKey: true, altKey: false, shiftKey: true, code: 'Backslash'});
  assert.equal(sidebar.hidden, false, 'Shift+Ctrl+\\ must never toggle sidebar');

  // PDF mode hides sidebar, reopenBar, AND headerToggleBtn, and ignores Ctrl+\
  p1.setMode('pdf');
  assert.equal(sidebar.hidden, true);
  assert.equal(reopenBar.hidden, true);
  assert.equal(toggleBtn.hidden, true);
  p1.root.dispatchEvent({type: 'keydown', ctrlKey: true, altKey: false, shiftKey: false, code: 'Backslash'});
  assert.equal(sidebar.hidden, true, 'Ctrl+\\ must be ignored in PDF mode');

  // Switching back to Live mode restores expanded state cleanly
  p1.setMode('live');
  assert.equal(sidebar.hidden, false);
  assert.equal(toggleBtn.hidden, false);

  // Independent second Render pane
  const p2 = makeRenderPane('source', store);
  p1.ctrl.setSidebarCollapsed(true);
  assert.equal(p1.ctrl.isSidebarCollapsed(), true);
  assert.equal(p2.ctrl.isSidebarCollapsed(), false, 'collapsing pane 1 must not mutate already-open pane 2');

  // Destroy cleans up header toggle button & unwraps editorScroll
  p1.ctrl.destroy();
  p2.ctrl.destroy();
  assert.equal(p1.headerRow.querySelector('[data-id="render-sidebar-toggle"]'), null);
  assert.equal(p1.editorScroll.parentNode, p1.root);
});

test('52.6: Craft presentation guardrails across craft-select.css, ui-craft.css, render-file-tree.css & index.html', () => {
  const html = readAsset('index.html');
  const csCss = readAsset('craft-select.css');
  const craftCss = readAsset('ui-craft.css');
  const rftCss = readAsset('render-file-tree.css');

  // Load order: toolbar-hover-menus.css < craft-select.css < ui-craft.css
  const iHover = html.indexOf('toolbar-hover-menus.css');
  const iCs = html.indexOf('craft-select.css');
  const iCraft = html.indexOf('ui-craft.css');
  assert.ok(iHover > 0 && iCs > iHover && iCraft > iCs, 'craft-select.css must load after toolbar-hover-menus.css and before ui-craft.css');

  // Zero hardcoded hex colors & zero transition: all in craft-select.css
  const csNoComments = csCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(csNoComments, /#[0-9a-fA-F]{3,8}\b/, 'craft-select.css must derive 100% of colors from theme tokens');
  assert.doesNotMatch(csNoComments, /transition\s*:[^;{}]*\ball\b/i, 'craft-select.css must never use transition: all');
  assert.match(csCss, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);

  // Tier 2 base-select rules in ui-craft.css (height-safe, no double chevron)
  assert.match(craftCss, /@supports\s*\(\s*appearance:\s*base-select\s*\)/);
  assert.match(craftCss, /::picker\(select\)/);
  assert.match(craftCss, /::picker-icon\s*\{\s*display:\s*none;/);
  assert.match(craftCss, /option::checkmark/);

  // Render file tree CSS invariants
  assert.match(rftCss, /\[data-editor-mode="pdf"\]\s+\.oft-header-toggle/);
  assert.match(rftCss, /var\(--oft-width,\s*226px\)/);
  assert.match(rftCss, /\.oft-resizer/);
  assert.match(rftCss, /\.oft-inline-panel select[\s\S]*background-color:/);
});
