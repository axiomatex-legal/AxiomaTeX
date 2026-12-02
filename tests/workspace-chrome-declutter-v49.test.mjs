import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createToolbarPopover, wireHoverIntent, positionFloatingPanel} from '../app/src/main/assets/toolbar-hover-menus.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, '..', 'app', 'src', 'main', 'assets');

function createMockElement(tag, doc, {rect = {left: 100, top: 80, right: 180, bottom: 104, width: 80, height: 24}} = {}) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    ownerDocument: doc,
    parentNode: null,
    children,
    hidden: false,
    disabled: false,
    id: '',
    dataset: {},
    style: {},
    focused: false,
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n)),
      contains: n => classes.has(n),
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    append(...nodes) {
      for (const n of nodes) {
        n.parentNode = el;
        children.push(n);
      }
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return children.some(c => c.contains?.(target));
    },
    closest(selector) {
      const parts = selector.split(',').map(s => s.trim().toLowerCase());
      let cur = el;
      while (cur) {
        const tagLower = cur.tagName?.toLowerCase();
        if (parts.includes(tagLower)) return cur;
        if (parts.some(p => p.startsWith('.') && cur.classList?.contains(p.slice(1)))) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    focus() { el.focused = true; doc.activeElement = el; },
    getBoundingClientRect() { return {...rect}; },
    setRect(next) { rect = {...rect, ...next}; },
    addEventListener(type, fn, opts = {}) {
      if (opts?.signal?.aborted) return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      const set = listeners.get(type);
      set.add(fn);
      opts?.signal?.addEventListener?.('abort', () => set.delete(fn), {once: true});
    },
    dispatch(type, extra = {}) {
      const event = {
        type,
        target: extra.target || el,
        button: 0,
        pointerType: 'mouse',
        defaultPrevented: false,
        stopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; },
        stopImmediatePropagation() { this.stopped = true; },
        ...extra,
      };
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
      return event;
    },
  };
  return el;
}

function createMockDoc({width = 1280, height = 720} = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const win = {
    innerWidth: width,
    innerHeight: height,
    addEventListener(type, fn, opts = {}) {
      if (opts?.signal?.aborted) return;
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      const set = winListeners.get(type);
      set.add(fn);
      opts?.signal?.addEventListener?.('abort', () => set.delete(fn), {once: true});
    },
  };
  const doc = {
    defaultView: win,
    activeElement: null,
    addEventListener(type, fn, opts = {}) {
      if (opts?.signal?.aborted) return;
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      const set = docListeners.get(type);
      set.add(fn);
      opts?.signal?.addEventListener?.('abort', () => set.delete(fn), {once: true});
    },
    dispatch(type, extra = {}) {
      const event = {
        type,
        target: extra.target || null,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
        ...extra,
      };
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
      return event;
    },
  };
  return {doc, win};
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('hover-intent popover avoids flicker, opens after delay, bridges diagonally, and auto-pins on click or input focus', async () => {
  const {doc} = createMockDoc();
  const root = createMockElement('section', doc);
  const trigger = createMockElement('button', doc);
  const panel = createMockElement('div', doc, {rect: {left: 100, top: 109, right: 320, bottom: 260, width: 220, height: 151}});
  const input = createMockElement('input', doc);
  panel.append(input);
  root.append(trigger, panel);

  const ac = new AbortController();
  const pop = createToolbarPopover({
    trigger, panel, root, group: 'test-hover', signal: ac.signal,
    hover: true, hoverOpenMs: 35, hoverCloseMs: 45,
  });

  // Brief stray cursor pass-through (< 35 ms) must NOT open popover
  trigger.dispatch('pointerenter');
  await wait(12);
  trigger.dispatch('pointerleave');
  await wait(35);
  assert.equal(pop.isOpen(), false);

  // Sustained hover opens popover in hover-open state
  trigger.dispatch('pointerenter');
  await wait(50);
  assert.equal(pop.isOpen(), true);
  assert.equal(pop.getState(), 'hover-open');
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');

  // Diagonal reach from trigger to panel within grace window keeps it open
  trigger.dispatch('pointerleave');
  await wait(15);
  panel.dispatch('pointerenter');
  await wait(55);
  assert.equal(pop.isOpen(), true);

  // Focusing an input inside the panel auto-pins it so leaving panel does not close it
  panel.dispatch('focusin', {target: input});
  assert.equal(pop.getState(), 'pinned');
  panel.dispatch('pointerleave');
  await wait(60);
  assert.equal(pop.isOpen(), true);

  // Clicking outside closes pinned popover
  const outside = createMockElement('div', doc);
  doc.dispatch('pointerdown', {target: outside});
  assert.equal(pop.isOpen(), false);

  // Clicking a hover-opened trigger pins it instead of immediately snapping shut
  trigger.dispatch('pointerenter');
  await wait(50);
  assert.equal(pop.getState(), 'hover-open');
  trigger.dispatch('click');
  assert.equal(pop.isOpen(), true);
  assert.equal(pop.getState(), 'pinned');

  // Escape closes and restores focus when focus was inside panel
  input.focus();
  doc.dispatch('keydown', {key: 'Escape'});
  assert.equal(pop.isOpen(), false);
  assert.equal(trigger.focused, true);

  ac.abort();
});

test('sibling hover popovers glide immediately (0 ms) and close previous sibling', async () => {
  const {doc} = createMockDoc();
  const root = createMockElement('section', doc);
  const t1 = createMockElement('button', doc);
  const p1 = createMockElement('div', doc);
  const t2 = createMockElement('button', doc, {rect: {left: 190, top: 80, right: 270, bottom: 104, width: 80, height: 24}});
  const p2 = createMockElement('div', doc);
  root.append(t1, p1, t2, p2);

  const ac = new AbortController();
  const pop1 = createToolbarPopover({trigger: t1, panel: p1, root, group: 'glide', signal: ac.signal, hover: true, hoverOpenMs: 40, hoverCloseMs: 50});
  const pop2 = createToolbarPopover({trigger: t2, panel: p2, root, group: 'glide', signal: ac.signal, hover: true, hoverOpenMs: 40, hoverCloseMs: 50});

  t1.dispatch('pointerenter');
  await wait(55);
  assert.equal(pop1.isOpen(), true);

  // Gliding onto adjacent trigger opens sibling immediately without waiting 40 ms
  t2.dispatch('pointerenter');
  assert.equal(pop2.isOpen(), true);
  assert.equal(pop1.isOpen(), false);

  ac.abort();
});

test('click-only form panels (Page layout, Highlights) NEVER open on hover and preserve selection on trigger pointerdown', async () => {
  const {doc} = createMockDoc();
  const root = createMockElement('section', doc);
  const trigger = createMockElement('button', doc);
  const panel = createMockElement('div', doc);
  const input = createMockElement('input', doc);
  const actionBtn = createMockElement('button', doc);
  panel.append(input, actionBtn);
  root.append(trigger, panel);

  const ac = new AbortController();
  const pop = createToolbarPopover({
    trigger, panel, root, group: 'forms', signal: ac.signal,
    hover: false, preserveSelection: true,
  });

  trigger.dispatch('pointerenter');
  await wait(60);
  assert.equal(pop.isOpen(), false, 'click-only form must never auto-open on hover');

  const pdTrigger = trigger.dispatch('pointerdown', {button: 0});
  assert.equal(pdTrigger.defaultPrevented, true, 'trigger pointerdown prevents focus/selection loss');

  trigger.dispatch('click');
  assert.equal(pop.isOpen(), true);
  assert.equal(pop.getState(), 'pinned');

  // Action button preserves selection, while form input allows normal native focus
  const pdAction = panel.dispatch('pointerdown', {button: 0, target: actionBtn});
  assert.equal(pdAction.defaultPrevented, true);
  const pdInput = panel.dispatch('pointerdown', {button: 0, target: input});
  assert.equal(pdInput.defaultPrevented, false);

  trigger.dispatch('click');
  assert.equal(pop.isOpen(), false);
  ac.abort();
});

test('wireHoverIntent upgrades existing popover trigger (More ▾) with hover-open and click-to-pin', async () => {
  const {doc} = createMockDoc();
  const root = createMockElement('section', doc);
  const trigger = createMockElement('button', doc);
  const menu = createMockElement('div', doc);
  root.append(trigger, menu);

  let openState = false;
  const ac = new AbortController();
  wireHoverIntent({
    trigger, menu, root, group: 'more-test', signal: ac.signal,
    hoverOpenMs: 30, hoverCloseMs: 40,
    isOpen: () => openState,
    open: () => { openState = true; },
    close: () => { openState = false; },
  });

  trigger.dispatch('pointerenter');
  await wait(45);
  assert.equal(openState, true);

  // Clicking while hover-opened pins it open instead of closing
  const clickEv = trigger.dispatch('click');
  assert.equal(clickEv.defaultPrevented, true);
  assert.equal(openState, true);

  // Leaving after pinning must NOT close it
  trigger.dispatch('pointerleave');
  await wait(60);
  assert.equal(openState, true);

  ac.abort();
});

test('positionFloatingPanel flips upward for footer backlinks and clamps within viewport', () => {
  const {doc} = createMockDoc({width: 800, height: 600});
  const trigger = createMockElement('button', doc, {rect: {left: 700, top: 572, right: 790, bottom: 594, width: 90, height: 22}});
  const panel = createMockElement('div', doc, {rect: {left: 0, top: 0, right: 320, bottom: 200, width: 320, height: 200}});

  positionFloatingPanel(trigger, panel, {placement: 'top-start', gap: 6, margin: 8, maxWidth: 380});
  assert.equal(panel.dataset.placement, 'top');
  assert.ok(parseInt(panel.style.left, 10) <= 800 - 320 - 8, 'clamped inside right viewport edge');
  assert.ok(parseInt(panel.style.top, 10) < 572, 'positioned cleanly above footer trigger');
});

test('v2 audited chrome declutter invariants across HTML, JS, CSS, and preserved shortcuts/syntax colors', () => {
  const html = fs.readFileSync(path.join(ASSETS, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  const workspaceJs = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
  const discoveryJs = fs.readFileSync(path.join(ASSETS, 'note-discovery-ui.mjs'), 'utf8');
  const originJs = fs.readFileSync(path.join(ASSETS, 'pdf-note-origin.mjs'), 'utf8');
  const shortcutJs = fs.readFileSync(path.join(ASSETS, 'shortcut-manager.mjs'), 'utf8');
  const menuCss = fs.readFileSync(path.join(ASSETS, 'toolbar-hover-menus.css'), 'utf8');

  // 1. HTML loads toolbar-hover-menus.css and keeps all legacy data-ids intact
  assert.match(html, /toolbar-hover-menus\.css/);
  for (const id of [
    'note-header-row', 'note-menu-trigger', 'latex-menu-trigger',
    'pdf-layout-trigger', 'render-pdf-trigger', 'pdf-highlights-trigger', 'pdf-bar-export', 'pdf-tip-trigger',
    'note-title', 'notes-button', 'menu-button', 'document-details',
    'live-tab', 'source-tab', 'pdf-tab', 'insert-image', 'undo-button', 'redo-button',
    'preamble-tools', 'packages-panel', 'pdf-layout-toolbar', 'pdf-highlight-tools', 'pdf-navigation-hint',
  ]) {
    assert.ok(html.includes(`data-id="${id}"`), `Missing data-id="${id}" in index.html`);
  }

  // 2. Primary editing tools are NOT hidden inside Insert ▾ or Tools ▾ dropdowns
  assert.doesNotMatch(html, /Insert ▾|Tools ▾/);
  assert.match(appJs, /\$\('insert-image'\)\.after\(drawButton\)/);
  assert.match(appJs, /drawButton\.after\(embedButton\)/);

  // 3. Heavy form panels (Page layout, Highlights) are click-only (hover:false) while compact menus use hover:true
  assert.match(appJs, /pdfLayoutPopover=createToolbarPopover\(\{[\s\S]*?hover:false/);
  assert.match(appJs, /pdfHighlightsPopover=createToolbarPopover\(\{[\s\S]*?hover:false/);
  assert.match(appJs, /noteMenuPopover=createToolbarPopover\(\{[\s\S]*?hover:true,\s*hoverOpenMs:150/);
  assert.match(appJs, /latexMenuPopover=createToolbarPopover\(\{[\s\S]*?hover:true,\s*hoverOpenMs:150/);
  assert.match(appJs, /openLatexPopover\(\{pin:true\}\)/);

  // 4. Annotation Note mounts after .note-header-row
  assert.match(originJs, /querySelector\('\.note-header-row'\)/);

  // 5. More ▾ shortcut menu wires smooth hover-intent
  assert.match(shortcutJs, /wireHoverIntent\(/);

  // 6. Backlinks fold cleanly into .note-footer with upward popover
  assert.match(discoveryJs, /note-backlinks-inline/);
  assert.match(discoveryJs, /backlink-results-popover/);
  assert.match(discoveryJs, /placement:'top-start'/);

  // 7. Focus mode lives inside #layout-menu with zero extra .topbar buttons and conflict-free Alt+Shift+Z (preserving Ctrl+Shift+Z Redo)
  assert.match(workspaceJs, /toggle-focus-mode/);
  assert.match(workspaceJs, /Alt\+Shift\+Z/);
  assert.match(workspaceJs, /event\.altKey&&event\.shiftKey&&!event\.ctrlKey&&!event\.metaKey&&event\.key\.toLowerCase\(\)==='z'/);
  assert.match(appJs, /if\(\(e\.ctrlKey\|\|e\.metaKey\)&&e\.key\.toLowerCase\(\)==='z'\)\{e\.preventDefault\(\);undo\(e\.shiftKey\);\}/);
  assert.doesNotMatch(html, /id="focus-mode-toggle"/);

  // 8. CSS does not override LaTeX syntax highlighting classes
  assert.doesNotMatch(menuCss, /\.tok-|\.latex-syntax|\.syntax-/);
});
