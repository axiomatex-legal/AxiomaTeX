import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  normalizeDocumentIdentity,
  documentIdentityPreamble,
  documentIdentityPreambleSpans,
  stripDocumentIdentityPreamble,
  readDocumentIdentity,
} from '../app/src/main/assets/document-identity.mjs';
import {createDocumentIdentityUI} from '../app/src/main/assets/document-identity-ui.mjs';
import {pdfAppearancePreamble, makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {analyzeCalloutSource} from '../app/src/main/assets/callouts.mjs';
import {NoteDiscoveryIndex, findNoteBacklinks, resolveDiscoveryLink} from '../app/src/main/assets/note-discovery.mjs';
import {createFindReplace, findLatexMatches} from '../app/src/main/assets/editor-tools.mjs';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
import {
  MAX_REPLAY_TITLE,
  sanitizeDerivationTitle,
  validateDerivationTitle,
  uniqueDerivationTitle,
  createReplayAnchor,
  createReplaySteps,
  makeDerivationPresentation,
  normalizeDerivationReplays,
} from '../app/src/main/assets/derivation-replay.mjs';
import {commitDerivationCandidate, createDerivationWorkflow} from '../app/src/main/assets/derivation-workflow.mjs';
import {readResearchTarget} from '../app/src/main/assets/research-context.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

function makeMiniDom({WorkerCtor = null, timers = null} = {}) {
  const docListeners = new Map();
  let doc = null;
  let win = null;

  function makeEl(tag) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const datasetStore = {};
    const dataset = new Proxy(datasetStore, {
      set(t, k, v) {
        const key = String(k), val = String(v);
        t[key] = val;
        attrs.set('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), val);
        return true;
      },
      deleteProperty(t, k) {
        const key = String(k);
        delete t[key];
        attrs.delete('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()));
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
      style: {},
      dataset,
      value: '',
      type: '',
      checked: false,
      disabled: false,
      readOnly: false,
      hidden: false,
      open: false,
      maxLength: -1,
      selectionStart: 0,
      selectionEnd: 0,
      options: [],
      _text: '',
      _html: '',
      classList: {
        add: (...xs) => xs.forEach(x => x && classes.add(x)),
        remove: (...xs) => xs.forEach(x => classes.delete(x)),
        contains: x => classes.has(x),
        toggle: (x, f) => { const on = f === undefined ? !classes.has(x) : !!f; if (on) classes.add(x); else classes.delete(x); return on; },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); },
      get children() { return el.childNodes.filter(c => c.nodeType === 1); },
      get textContent() { return el.childNodes.length ? el.childNodes.map(c => c.textContent ?? '').join('') : el._text; },
      set textContent(v) { el.childNodes = []; el._text = String(v ?? ''); },
      get innerHTML() { return el._html; },
      set innerHTML(v) {
        el._html = String(v || '');
        el.childNodes = [];
        el._text = '';
        const stack = [el];
        const voidTags = new Set(['input', 'br', 'hr', 'img', 'link', 'meta']);
        const re = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
        let m;
        while ((m = re.exec(el._html))) {
          if (m[4]) {
            const t = m[4];
            if (t.trim() && stack.length > 1) stack[stack.length - 1].childNodes.push({nodeType: 3, data: t, textContent: t, parentNode: stack[stack.length - 1]});
            continue;
          }
          const [, closing, tname, attrStr] = m;
          if (closing) { if (stack.length > 1) stack.pop(); continue; }
          const child = makeEl(tname);
          const are = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
          let am;
          while ((am = are.exec(attrStr || ''))) {
            const [, k, val = ''] = am;
            if (k === 'class') child.className = val;
            else if (k === 'type') { child.type = val; child.setAttribute(k, val); }
            else if (k === 'value') { child.value = val; child.setAttribute(k, val); }
            else if (k === 'maxlength') { child.maxLength = Number(val); child.setAttribute(k, val); }
            else if (k === 'hidden') { child.hidden = true; child.setAttribute(k, ''); }
            else if (k === 'disabled') { child.disabled = true; child.setAttribute(k, ''); }
            else if (k === 'readonly') { child.readOnly = true; child.setAttribute(k, ''); }
            else if (k === 'checked') { child.checked = true; child.setAttribute(k, ''); }
            else child.setAttribute(k, val);
          }
          stack[stack.length - 1].append(child);
          if (!voidTags.has(tname.toLowerCase()) && !attrStr.trim().endsWith('/')) stack.push(child);
        }
      },
      setAttribute(k, v) {
        const sv = String(v);
        attrs.set(k, sv);
        if (k === 'class') el.className = sv;
        if (k === 'type') el.type = sv;
        if (k.startsWith('data-')) datasetStore[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = sv;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (n == null) continue;
          if (typeof n === 'string') { el.childNodes.push({nodeType: 3, data: n, textContent: n, parentNode: el}); continue; }
          if (n.nodeType === 11) { el.append(...n.childNodes); n.childNodes = []; continue; }
          if (n.parentNode && n.parentNode !== el) {
            const idx = n.parentNode.childNodes.indexOf(n);
            if (idx >= 0) n.parentNode.childNodes.splice(idx, 1);
          }
          n.parentNode = el;
          el.childNodes.push(n);
          if (el.tagName === 'SELECT' && n.tagName === 'OPTION') {
            el.options.push(n);
            if (el.options.length === 1) el.value = n.value;
          }
        }
      },
      prepend(...nodes) {
        for (const n of [...nodes].reverse()) {
          if (!n) continue;
          n.parentNode = el;
          el.childNodes.unshift(n);
        }
      },
      replaceChildren(...nodes) {
        for (const c of el.childNodes) c.parentNode = null;
        el.childNodes = [];
        if (el.tagName === 'SELECT') { el.options = []; el.value = ''; }
        el.append(...nodes);
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.childNodes.indexOf(el);
        if (idx >= 0) el.parentNode.childNodes.splice(idx, 1);
        el.parentNode = null;
      },
      contains(target) { let c = target; while (c) { if (c === el) return true; c = c.parentNode; } return false; },
      focus() { doc.activeElement = el; },
      blur() {},
      select() {},
      scrollIntoView() {},
      setSelectionRange(s, e) { el.selectionStart = s; el.selectionEnd = e; },
      showModal() { el.open = true; },
      close() { el.open = false; },
      addEventListener(type, fn, opts) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
        opts?.signal?.addEventListener?.('abort', () => el.removeEventListener(type, fn), {once: true});
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(ev) {
        const event = {
          defaultPrevented: false,
          _stopped: false,
          bubbles: true,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this._stopped = true; },
          ...ev,
        };
        event.target = event.target || el;
        let cur = el;
        while (cur) {
          event.currentTarget = cur;
          const propHandler = cur['on' + event.type];
          if (typeof propHandler === 'function') propHandler(event);
          for (const fn of [...(cur._getListeners?.(event.type) || [])]) fn(event);
          if (event._stopped || event.bubbles === false) break;
          cur = cur.parentNode;
        }
        return event;
      },
      _getListeners(type) { return listeners.get(type) || []; },
      click() { return el.dispatchEvent({type: 'click', target: el}); },
      matches(sel) {
        for (const raw of sel.split(',').map(s => s.trim())) {
          if (!raw) continue;
          const parts = raw.split(/\s+/);
          if (parts.length > 1) {
            if (!el.matches(parts[parts.length - 1])) continue;
            let p = el.parentNode, matched = false;
            while (p && p.nodeType === 1) {
              if (p.matches(parts.slice(0, -1).join(' '))) { matched = true; break; }
              p = p.parentNode;
            }
            if (matched) return true;
            continue;
          }
          const attrMatches = [...raw.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)];
          const prefix = attrMatches.length ? raw.slice(0, raw.indexOf('[')) : raw;
          if (prefix) {
            if (prefix.startsWith('.')) {
              if (!classes.has(prefix.slice(1))) continue;
            } else if (prefix.includes('.')) {
              const [t, ...cls] = prefix.split('.');
              if (t && el.tagName !== t.toUpperCase()) continue;
              if (!cls.every(c => classes.has(c))) continue;
            } else if (el.tagName !== prefix.toUpperCase()) {
              continue;
            }
          }
          if (attrMatches.length) {
            const ok = attrMatches.every(([, k, v]) => {
              if (k === 'hidden') return el.hidden;
              let actual = attrs.has(k) ? attrs.get(k) : undefined;
              if (actual === undefined && k.startsWith('data-')) {
                const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                if (Object.hasOwn(datasetStore, camel)) actual = datasetStore[camel];
              }
              return v !== undefined ? actual === v : actual !== undefined;
            });
            if (!ok) continue;
          }
          return true;
        }
        return false;
      },
      closest(sel) { let c = el; while (c && c.nodeType === 1) { if (c.matches(sel)) return c; c = c.parentNode; } return null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const c of node.childNodes || []) {
            if (c.nodeType !== 1) continue;
            if (c.matches(sel)) out.push(c);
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

  win = {
    setTimeout: timers ? timers.setTimeout : globalThis.setTimeout.bind(globalThis),
    clearTimeout: timers ? timers.clearTimeout : globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: fn => setTimeout(fn, 0),
    cancelAnimationFrame: id => clearTimeout(id),
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    Event: class Event { constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; } },
    Worker: WorkerCtor || class DummyWorker { terminate() {} postMessage() {} },
    localStorage: { _m: new Map(), getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }, setItem(k, v) { this._m.set(k, String(v)); } },
    addEventListener() {},
    removeEventListener() {},
  };

  doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    head: null,
    body: null,
    createElement: tag => makeEl(tag),
    createTextNode: data => ({nodeType: 3, data: String(data ?? ''), textContent: String(data ?? ''), parentNode: null}),
    createDocumentFragment: () => ({
      nodeType: 11,
      childNodes: [],
      append(...nodes) { for (const n of nodes) if (n) this.childNodes.push(n); },
    }),
    querySelector: sel => doc.head.querySelector(sel) || doc.body.querySelector(sel),
    querySelectorAll: sel => [...doc.head.querySelectorAll(sel), ...doc.body.querySelectorAll(sel)],
    addEventListener(type, fn, opts) {
      const l = docListeners.get(type) || [];
      l.push(fn);
      docListeners.set(type, l);
      opts?.signal?.addEventListener?.('abort', () => doc.removeEventListener(type, fn), {once: true});
    },
    removeEventListener(type, fn) {
      const l = docListeners.get(type);
      if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
    },
    dispatchEvent(ev) {
      for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
    },
  };
  win.document = doc;
  doc.head = makeEl('head');
  doc.body = makeEl('body');
  return {doc, win, makeEl};
}

// ============================================================================
// 87.1 (L-01): TeXyoN watermark hook label matches axiomatex-paper-bg, all
// engines clear shipout/background, and legacy v1.22.0 blocks strip cleanly
// ============================================================================

test('87.1 (L-01): documentIdentityPreamble uses axiomatex-paper-bg for TeXyoN, clears shipout/background on all engines, and strips legacy v1.22.0 blocks losslessly', () => {
  const identity = normalizeDocumentIdentity({
    watermark: {enabled: true, text: 'DRAFT', colorMode: 'manual', color: '#334455', opacity: 0.18, fontSize: 48, angle: 35, pages: 'all', fontFamily: 'sans'},
  });

  // 1. TeXyoN hook rule label matches layout.mjs pdfAppearancePreamble exactly (axiomatex-paper-bg, NOT axiomatex-pagecolor)
  const bgPre = pdfAppearancePreamble({paperColor: '#1e1e2e'}, {compiler: 'texyon'});
  assert.match(bgPre, /\\AddToHook\{shipout\/background\}\[axiomatex-paper-bg\]/);
  const tyPre = documentIdentityPreamble(identity, {title: 'Doc', paperColor: '#1e1e2e', compiler: 'texyon'});
  assert.match(tyPre, /\\DeclareHookRule\{shipout\/background\}\{axiomatex-paper-bg\}\{before\}\{axiomatex-watermark\}/);
  assert.doesNotMatch(tyPre, /axiomatex-pagecolor/);

  // 2. All 4 engines clear shipout/background[axiomatex-watermark] (enabled AND disabled watermark!)
  const disabledIdentity = normalizeDocumentIdentity({watermark: {enabled: false}});
  for (const engine of ['pdflatex', 'xelatex', 'lualatex', 'texyon']) {
    const enabledPre = documentIdentityPreamble(identity, {title: 'Doc', paperColor: '#ffffff', compiler: engine});
    const disabledPre = documentIdentityPreamble(disabledIdentity, {title: 'Doc', paperColor: '#ffffff', compiler: engine});
    assert.match(enabledPre, /\\RemoveFromHook\{shipout\/background\}\[axiomatex-watermark\]/, `${engine} enabled watermark clears shipout/background`);
    assert.match(disabledPre, /\\RemoveFromHook\{shipout\/background\}\[axiomatex-watermark\]/, `${engine} disabled watermark clears shipout/background`);
  }

  // 3. Unedited legacy v1.22.0 exported blocks (both LF and CRLF) strip cleanly without duplicate DOCUMENT IDENTITY BEGIN
  const pdfCurrent = documentIdentityPreamble(identity, {title: 'Doc', paperColor: '#ffffff', compiler: 'pdflatex'});
  const legacyPdfV1220 = pdfCurrent.replace('\\RemoveFromHook{shipout/background}[axiomatex-watermark]\n', '');
  const legacyTyV1220 = tyPre.replace('axiomatex-paper-bg', 'axiomatex-pagecolor');
  for (const [label, block] of [
    ['legacy pdflatex LF', legacyPdfV1220],
    ['legacy pdflatex CRLF', legacyPdfV1220.replace(/\n/g, '\r\n')],
    ['legacy texyon LF', legacyTyV1220],
    ['legacy texyon CRLF', legacyTyV1220.replace(/\n/g, '\r\n')],
  ]) {
    const sep = label.includes('CRLF') ? '\r\n' : '\n';
    const docSrc = `\\documentclass{article}${sep}${block}${sep}\\begin{document}${sep}Body${sep}\\end{document}`;
    assert.equal(documentIdentityPreambleSpans(docSrc).length, 1, `spans matches ${label}`);
    assert.equal(stripDocumentIdentityPreamble(docSrc).includes('DOCUMENT IDENTITY BEGIN'), false, `strip removes ${label}`);
    assert.equal(readDocumentIdentity(docSrc)?.watermark?.text, 'DRAFT');
    const reexported = makeNoteDocument(docSrc, {title: 'Doc', documentIdentity: identity, compiler: label.includes('texyon') ? 'texyon' : 'pdflatex'});
    assert.equal((reexported.match(/DOCUMENT IDENTITY BEGIN/g) || []).length, 1, `re-export of ${label} does not duplicate block`);
  }

  // 4. User-edited legacy v1.22.0 block is STILL preserved untouched
  const userEditedLegacy = legacyPdfV1220.replace('% AXIOMATEX DOCUMENT IDENTITY END', '\\newcommand{\\KeepMe}{1}\n% AXIOMATEX DOCUMENT IDENTITY END');
  assert.equal(documentIdentityPreambleSpans(userEditedLegacy).length, 0);
  assert.equal(stripDocumentIdentityPreamble(userEditedLegacy), userEditedLegacy);
});

// ============================================================================
// 87.2 (L-02): document-identity-ui preserves specific save-failure messages
// without overwriting them with a generic error toast
// ============================================================================

test('87.2 (L-02): createDocumentIdentityUI surfaces exact apply() failure reason once without generic toast overwrite, and app.mjs / beamer-workspace.mjs throw specific errors after rollback', async () => {
  const prevDoc = globalThis.document;
  const dom = makeMiniDom();
  globalThis.document = dom.doc;
  try {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const errors = [];
    let mode = 'throw';
    const ui = createDocumentIdentityUI({
      root,
      getContext: () => ({vaultId: 'v1', noteId: 'n1', title: 'Paper', source: 'Body', paperColor: '#ffffff'}),
      onError: msg => errors.push(msg),
      apply: async () => {
        if (mode === 'throw') throw new Error('The vault is full. Move some notes before adding more settings.');
        if (mode === 'reported-obj') return {ok: false, error: 'Already toasted reason', reported: true};
        if (mode === 'unreported-obj') return {ok: false, error: 'Object failure detail'};
        return false;
      },
    });
    try {
      ui.open();
      const form = root.querySelector('form');
      const alertEl = root.querySelector('[data-identity-error]');
      const dialog = root.querySelector('dialog');
      const submitBtn = root.querySelector('.document-identity-apply');

      // 1. Thrown specific error -> shown inline AND sent to onError exactly ONCE
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 0));
      assert.deepEqual(errors, ['The vault is full. Move some notes before adding more settings.']);
      assert.equal(alertEl.textContent, 'The vault is full. Move some notes before adding more settings.');
      assert.equal(alertEl.hidden, false);
      assert.equal(dialog.open, true);
      assert.equal(submitBtn.disabled, false);

      // 2. {ok: false, error, reported: true} -> inline alert updated, zero duplicate onError call
      errors.length = 0;
      mode = 'reported-obj';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 0));
      assert.deepEqual(errors, []);
      assert.equal(alertEl.textContent, 'Already toasted reason');

      // 3. {ok: false, error} -> inline alert + single onError call
      errors.length = 0;
      mode = 'unreported-obj';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 0));
      assert.deepEqual(errors, ['Object failure detail']);
      assert.equal(alertEl.textContent, 'Object failure detail');

      // 4. Backward compatibility: returning false still falls back to generic error once
      errors.length = 0;
      mode = 'false';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 0));
      assert.deepEqual(errors, ['The settings could not be saved. Your document is unchanged.']);
      assert.equal(alertEl.textContent, 'The settings could not be saved. Your document is unchanged.');
    } finally {
      ui.dispose();
    }
  } finally {
    globalThis.document = prevDoc;
  }

  // Verify both app.mjs and beamer-workspace.mjs throw specific errors after rollback instead of double-toasting + return false
  const appMjs = readAsset('app.mjs');
  const appBlock = appMjs.slice(appMjs.indexOf('identityUI=createDocumentIdentityUI('), appMjs.indexOf("$('document-details').onclick"));
  assert.match(appBlock, /throw Error\('The note changed\. Reopen Document settings before applying\.'\)/);
  assert.match(appBlock, /throw Error\('The vault is full\. Move some notes before adding more settings\.'\)/);
  assert.match(appBlock, /store\.notify\('document-identity-rollback'\);throw Error\(store\.error\|\|'Could not save document settings\.'\)/);
  assert.doesNotMatch(appBlock, /toast\([^)]*\);return false;/);

  const beamerMjs = readAsset('beamer-workspace.mjs');
  const beamerBlock = beamerMjs.slice(beamerMjs.indexOf('const identityUI=createDocumentIdentityUI('), beamerMjs.indexOf('const preview=createBeamerPreview('));
  assert.match(beamerBlock, /throw Error\('The presentation changed\. Reopen Watermark before applying\.'\)/);
  assert.match(beamerBlock, /throw Error\('The vault is full\. Move some notes before adding more settings\.'\)/);
  assert.match(beamerBlock, /store\.notify\('beamer-identity-rollback'\);throw Error\(store\.error\|\|'Could not save the presentation watermark\.'\)/);
  assert.doesNotMatch(beamerBlock, /onError\([^)]*\);return false;/);
});

// ============================================================================
// 87.3 (L-03): compileCurrent & isCurrent guard missing/deleted activeNote()
// ============================================================================

test('87.3 (L-03): app.mjs guards null activeNote() at compileCurrent entry, in isCurrent(), in finally retry, and in setMode()', () => {
  const appMjs = readAsset('app.mjs');
  const ccStart = appMjs.indexOf('async function compileCurrent(');
  const ccEnd = appMjs.indexOf('const isBgNavContextCurrent=');
  const cc = appMjs.slice(ccStart, ccEnd);
  assert.match(cc, /const note=activeNote\(\);\r?\n\s*if\(!note\)return;/, 'compileCurrent exits cleanly when activeNote() is undefined');
  assert.match(cc, /isCurrent=\(\)=>!destroyed && store\.info\.token===vaultToken && generation===job && activeNote\(\)\?\.id===note\.id;/, 'isCurrent uses optional chaining activeNote()?.id');
  assert.match(cc, /else if\(!isCurrent\(\)&&activeNote\(\)\)\{/, 'finally avoids scheduling retry when active note is deleted');
  const setModeStart = appMjs.indexOf('function setMode(');
  const setModeBody = appMjs.slice(setModeStart, setModeStart + 1800);
  assert.match(setModeBody, /const curNote=activeNote\(\);/, 'setMode guards activeNote() before reading .source');
});

// ============================================================================
// 87.4 (L-04): setMode('live') inspects renderTokens || tokens for callout fragments
// ============================================================================

test('87.4 (L-04): callout titleToken/nested fragments live in renderTokens (not top-level tokens) and setMode("live") checks (analyzed.renderTokens || analyzed.tokens)', () => {
  // 1. Live proof that a callout with math in its title puts the renderable fragment in renderTokens rather than top-level tokens
  const src = '\\begin{theorem}\nLet $x > 0$.\n\\end{theorem}';
  const card = {id: 'c1', start: 0, end: src.length, source: src, title: 'Energy $E=mc^2$', collapsed: false, appearance: {}};
  const parsed = analyzeCalloutSource(src, '', {widthEm: 40, lineHeight: 1.65, key: 'k'}, [card], {baseFont: 21, zoom: 1, defaults: {}});
  const topRenderKeys = new Set(parsed.tokens.filter(t => t.type !== 'text' && t.complete).map(t => t.renderKey));
  const nestedRenderTokens = (parsed.renderTokens || []).filter(t => t.type !== 'text' && t.complete && !topRenderKeys.has(t.renderKey));
  assert.ok(nestedRenderTokens.length >= 1, 'callout produces nested/title renderTokens absent from top-level tokens');

  // 2. Verify setMode('live') checks (analyzed.renderTokens || analyzed.tokens)
  const appMjs = readAsset('app.mjs');
  const setModeStart = appMjs.indexOf('function setMode(');
  const setModeBody = appMjs.slice(setModeStart, setModeStart + 2000);
  assert.match(setModeBody, /const analyzed=live\.analyzeSource\(\);\r?\n\s*if\(\(analyzed\.renderTokens\|\|analyzed\.tokens\)\.some\(token=>token\.type!=='text'&&token\.complete&&!live\.cache\.has\(token\.renderKey\)\)\)scheduleCompile\(0\);/);
});

// ============================================================================
// 87.5 (L-05): TeXyoN unsupported-page escalation caches under post-retry keys
// ============================================================================

test('87.5 (L-05): app.mjs TeXyoN unsupported-page escalation updates sharedDocumentCompiles and documentOutputCache using post-retry finalSharedSig & finalDocCacheKey', () => {
  const appMjs = readAsset('app.mjs');
  const escIdx = appMjs.indexOf('// Automatic PDF.js escalation when TeXyoN encounters an unsupported page primitive.');
  assert.ok(escIdx > 0);
  const sigIdx = appMjs.indexOf('const sharedSig=');
  assert.ok(sigIdx > 0 && escIdx > sigIdx);
  const preEsc = appMjs.slice(sigIdx, escIdx);
  assert.match(preEsc, /let finalSharedSig=sharedSig,finalDocCacheKey=docCacheKey;/, 'hoists finalSharedSig and finalDocCacheKey');
  assert.match(preEsc, /sharedEntry\.assetsSig=assetsSig;/, 'tracks post-retry assetsSig on sharedEntry for follower reuse');
  assert.match(preEsc, /finalSharedSig=sharedEntry\.sig;/, 'updates finalSharedSig after sharedEntry.promise resolves');

  const escBlock = appMjs.slice(escIdx, escIdx + 1200);
  assert.match(escBlock, /if\(cachedEntry&&cachedEntry\.sig===finalSharedSig\)cachedEntry\.result=result;/, 'matches post-retry finalSharedSig when updating sharedDocumentCompiles');
  assert.match(escBlock, /setCachedDocumentOutput\(finalDocCacheKey,vaultToken,result,lastDiagnostics\);/, 'caches escalated PDF under post-retry finalDocCacheKey');
});

// ============================================================================
// 87.6 (L-06): Retry package download triggers explicit compileCurrent(true)
// ============================================================================

test('87.6 (L-06): package-retry invokes explicit compileCurrent(true) so Retry works in Source/Render modes with Auto compile OFF, while online & Option 3B stay intact', () => {
  const appMjs = readAsset('app.mjs');
  assert.match(appMjs, /\$\('package-retry'\)\.onclick=\(\)=>\{invalidateNoteResources\(\);latestPDFSource='';void compileCurrent\(true\);\};/);
  assert.match(appMjs, /window\.addEventListener\('online',\(\)=>\{invalidateNoteResources\(\);latestPDFSource='';scheduleCompile\(0\);\}/, 'passive online event still respects Auto compile Off via scheduleCompile(0)');
});

// ============================================================================
// 87.7 (L-07): Multi-# note titles resolve longest prefix in backlinks & discovery
// ============================================================================

test('87.7 (L-07): backlinks() and resolveDiscoveryLink() resolve [[C# Guide#Intro]] to "C# Guide" without false-positive backlinks on "C"', () => {
  const notes = [
    {id: 'c', title: 'C', source: 'Language C.'},
    {id: 'cs', title: 'C# Guide', source: '# Intro\n# Part 1#Sub\nBasics.'},
    {id: 'src', title: 'Study Notes', source: 'Read [[C# Guide#Intro]], [[C# Guide#Part 1#Sub]], [[C# Guide]], [[#Local Section]], and [[C#Pointers]].'},
  ];
  const vault = {notes};
  const index = new NoteDiscoveryIndex().update(notes);

  // Backlinks: C# Guide gets 3 references; C gets ONLY [[C#Pointers]] (1 reference, NOT the C# Guide links!)
  const csBacklinks = index.backlinks('cs');
  assert.equal(csBacklinks.references, 3, 'C# Guide matches [[C# Guide#Intro]], [[C# Guide#Part 1#Sub]], and [[C# Guide]]');
  const cBacklinks = index.backlinks('c');
  assert.equal(cBacklinks.references, 1, 'C receives only [[C#Pointers]], zero false positives from [[C# Guide#Intro]]');
  assert.equal(cBacklinks.groups[0].matches[0].matchText, '[[C#Pointers]]');

  // Self-anchor still resolves to src itself
  const selfBacklinks = index.backlinks('src');
  assert.equal(selfBacklinks.references, 1);
  assert.equal(selfBacklinks.groups[0].self, true);
  assert.equal(selfBacklinks.groups[0].matches[0].matchText, '[[#Local Section]]');

  // resolveDiscoveryLink matches longest prefix for both strings and link objects
  assert.equal(resolveDiscoveryLink(notes, 'C# Guide#Intro')?.id, 'cs');
  assert.equal(resolveDiscoveryLink(notes, 'C# Guide#Part 1#Sub')?.id, 'cs');
  assert.equal(resolveDiscoveryLink(notes, {reference: 'C# Guide#Intro', target: 'C'})?.id, 'cs');
  assert.equal(resolveDiscoveryLink(notes, 'C# Guide')?.id, 'cs');
  assert.equal(resolveDiscoveryLink(notes, 'C#Pointers')?.id, 'c');
  assert.equal(resolveDiscoveryLink(notes, '#Local Section', {fromNoteId: 'src'})?.id, 'src');
  assert.equal(resolveDiscoveryLink(notes, '#^block-1', {fromNoteId: 'src'})?.id, 'src');
  assert.equal(resolveDiscoveryLink(notes, '#', {fromNoteId: 'src'}), null);

  // Ambiguous duplicate "C# Guide" returns null and NEVER silently falls back to "C"!
  const dupNotes = [...notes, {id: 'cs-dup', title: 'C# Guide', source: 'Duplicate.'}];
  assert.equal(resolveDiscoveryLink(dupNotes, 'C# Guide#Intro'), null, 'ambiguous duplicate longer title does not fall through to C');
  assert.equal(findNoteBacklinks({notes: dupNotes}, 'c').references, 1, 'C still gets zero false positives when C# Guide is duplicated');
  assert.equal(findNoteBacklinks({notes: dupNotes}, 'cs').references, 0, 'duplicate C# Guide is ambiguous');
});

// ============================================================================
// 87.8 (L-08): workerSearch timeout kills only timed-out/older requests and
// replays newer valid queued regexes on a fresh worker
// ============================================================================

test('87.8 (L-08): workerSearch 1200ms timeout cancels only the stalled regex and replays a newer valid regex on a fresh worker', async () => {
  const timers = new Map();
  let nextTimerId = 1;
  const fakeTimers = {
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, {id, fn, ms});
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  const workers = [];
  class MockWorker {
    constructor() {
      this.id = workers.length + 1;
      this.messages = [];
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      workers.push(this);
    }
    postMessage(msg) {
      this.messages.push(msg);
      // Worker 1 stalls on '(a+)+$' (blocking everything behind it on worker 1!).
      // Worker 2 (spawned after Worker 1 times out) executes 'alpha' cleanly!
      if (this.id >= 2 && msg.query === 'alpha') {
        const res = findLatexMatches(msg.source, msg.query, msg.options);
        queueMicrotask(() => { if (!this.terminated) this.onmessage?.({data: {id: msg.id, result: res}}); });
      }
    }
    terminate() { this.terminated = true; }
  }

  const dom = makeMiniDom({WorkerCtor: MockWorker, timers: fakeTimers});
  const root = dom.makeEl('div');
  const mount = dom.makeEl('div');
  const ta = dom.makeEl('textarea');
  ta.value = 'alpha beta alpha';
  root.append(mount, ta);
  dom.doc.body.append(root);

  const finder = createFindReplace({
    element: root,
    mount,
    panelHost: root,
    adapter: {
      getElement: () => ta,
      getSource: () => ta.value,
      getSelection: () => ({start: 0, end: 0}),
      replaceRange: () => true,
      revealRange: () => {},
      focus: () => ta.focus(),
    },
  });
  try {
    finder.open();
    const regexToggle = root.querySelectorAll('button').find(b => b.getAttribute('aria-label') === 'Use regular expression');
    const queryInput = root.querySelector('.editor-find-query');
    const countEl = root.querySelector('.editor-find-count');
    assert.ok(regexToggle && queryInput && countEl);

    // Enable regex mode
    regexToggle.click();

    // 1. Trigger stalled catastrophic regex request #1 on Worker #1
    queryInput.value = '(a+)+$';
    queryInput.dispatchEvent({type: 'input'});
    // Fire debounce timer (70ms) so search #1 posts to Worker #1
    const debounce1 = [...timers.values()].find(t => t.ms === 70);
    assert.ok(debounce1, 'debounce timer scheduled for query #1');
    timers.delete(debounce1.id);
    debounce1.fn();
    assert.equal(workers.length, 1);
    assert.equal(workers[0].messages.length, 1);
    assert.equal(workers[0].messages[0].query, '(a+)+$');
    const timeout1 = [...timers.values()].find(t => t.ms === 1200);
    assert.ok(timeout1, '1200ms timeout registered for stalled request #1');

    // 2. Before request #1 times out, user changes query to valid regex 'alpha' (queued behind #1 on Worker #1)
    queryInput.value = 'alpha';
    queryInput.dispatchEvent({type: 'input'});
    const debounce2 = [...timers.values()].find(t => t.ms === 70);
    assert.ok(debounce2, 'debounce timer scheduled for query #2');
    timers.delete(debounce2.id);
    debounce2.fn();
    assert.equal(workers[0].messages.length, 2, 'request #2 queued onto wedged Worker #1');
    assert.equal(workers[0].messages[1].query, 'alpha');

    // 3. Request #1 hits its 1200ms timeout -> Worker #1 terminated, Worker #2 spawned, ONLY request #2 replayed!
    timers.delete(timeout1.id);
    timeout1.fn();
    assert.equal(workers[0].terminated, true, 'wedged Worker #1 terminated');
    assert.equal(workers.length, 2, 'fresh Worker #2 spawned for surviving newer request #2');
    assert.equal(workers[1].messages.length, 1);
    assert.equal(workers[1].messages[0].query, 'alpha');

    // Wait for Worker #2 microtask response + search() continuation
    await new Promise(r => setTimeout(r, 10));
    assert.match(countEl.textContent, /1 \/ 2/, `valid queued regex succeeded on fresh worker (got: ${countEl.textContent})`);
    assert.doesNotMatch(countEl.textContent, /Invalid search|too long/i);

    // 4. Destroy cleans up worker and prevents any late respawn
    finder.destroy();
    assert.equal(workers[1].terminated, true, 'destroy terminates active worker');
    assert.equal(timers.size, 0, 'destroy clears all pending timers');
  } finally {
    finder.destroy();
  }
});

// ============================================================================
// 87.9 (L-09): compilerError() detects raw bibtex8 / bibtex error patterns
// ============================================================================

test('87.9 (L-09): compilerError() extracts raw bibtex8 errors instead of returning the banner or benign Warning-- lines', () => {
  const banner = [
    'This is 8-bit Big BibTeX version 0.99d',
    'The top-level auxiliary file: main.aux',
    'The style file: plain.bst',
    'Database file #1: refs.bib',
    'Warning--empty year in knuth1984',
  ].join('\n');

  const cases = [
    ["You're missing a field name---line 4 of file refs.bib", /You're missing a field name---line 4 of file refs\.bib/],
    ['Repeated entry---line 12 of file refs.bib', /Repeated entry---line 12 of file refs\.bib/],
    ["Sorry---you've exceeded BibTeX's buffer size 5000", /Sorry---you've exceeded BibTeX's buffer size 5000/],
    ["I was expecting a `,' or a `}'---line 7 of file refs.bib", /I was expecting a/],
    ['Unbalanced braces---line 9 of file refs.bib', /Unbalanced braces---line 9 of file refs\.bib/],
    ['A bad cross reference---entry "a"\nrefers to entry "b", which doesn\'t exist', /A bad cross reference---entry "a"/],
    ['Illegal end of database file---line 14 of file refs.bib', /Illegal end of database file---line 14 of file refs\.bib/],
    ['White space in argument---line 3 of file main.aux', /White space in argument---line 3 of file main\.aux/],
  ];
  for (const [errLine, expectedRe] of cases) {
    const parsed = compilerError(`${banner}\n${errLine}\n(There was 1 error message)\n`);
    assert.match(parsed.summary, expectedRe, `summary matched ${errLine}`);
    assert.doesNotMatch(parsed.summary, /This is 8-bit Big BibTeX|Warning--empty year/);
    assert.equal(parsed.isMain, false, 'BibTeX error never claims a main.tex line');
    assert.equal(parsed.file, null);
  }

  // Regular TeX ! error still takes precedence when present
  const texLog = '(./main.tex\n! Undefined control sequence.\nl.5 \\badcmd\n';
  const texParsed = compilerError(texLog);
  assert.equal(texParsed.summary, 'Undefined control sequence.');
  assert.equal(texParsed.isMain, true);
  assert.equal(texParsed.line, 5);
});

// ============================================================================
// 87.10 (L-10): Linked Derivation Replay enforces 120-char cap, forbids []|,
// auto-disambiguates defaults/updated copies, and rejects user-typed duplicates
// ============================================================================

test('87.10 (L-10): Linked Derivation Replay enforces 120-char cap, rejects []| and manual duplicates (Option A), auto-disambiguates defaults & updated copies, and preserves legacy >120-char replay records', async () => {
  // 1. Pure title helpers
  assert.equal(MAX_REPLAY_TITLE, 120);
  assert.equal(sanitizeDerivationTitle('  A [bad]|name\nline  '), 'A bad name line');
  assert.throws(() => validateDerivationTitle('   '), /presentation a name/i);
  assert.throws(() => validateDerivationTitle('a'.repeat(121)), /at most 120/i);
  assert.throws(() => validateDerivationTitle('Bad [Title]'), /without brackets/i);
  assert.throws(() => validateDerivationTitle('Bad|Title'), /without brackets/i);
  assert.throws(() => validateDerivationTitle('Line1\nLine2'), /without brackets/i);
  assert.equal(validateDerivationTitle('  Clean Title  '), 'Clean Title');

  const longTitle = 'A'.repeat(118);
  const auto1 = uniqueDerivationTitle([], longTitle, 'Derivation', {suffix: ' — derivation'});
  assert.ok(auto1.length <= 120 && auto1.endsWith(' — derivation'), `long default capped <= 120 (${auto1.length})`);
  const auto2 = uniqueDerivationTitle([{title: auto1}], longTitle, 'Derivation', {suffix: ' — derivation'});
  assert.ok(auto2.length <= 120 && auto2.endsWith(' (2)'), `duplicate default disambiguated <= 120 (${auto2})`);

  // 2. makeDerivationPresentation rejects >120 chars and []| directly
  const src = 'Step one $x>0$.\n\nStep two $x^2>0$.\n';
  const anchor = createReplayAnchor(src, 0, src.length, {wholeBody: true});
  const steps = createReplaySteps(src);
  assert.throws(() => makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: 'Bad [Name]|Here'}), /without brackets/i);
  assert.throws(() => makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: 'x'.repeat(121)}), /at most 120/i);

  // 3. commitDerivationCandidate enforces uniqueness & title validity for new decks, while allowing in-place updates on existing decks
  const existingNote = {id: 'n1', title: 'Harmonic oscillator', source: src, preamble: ''};
  const makeStore = extraNotes => ({
    current: {schemaVersion: 1, notes: [structuredClone(existingNote), ...extraNotes.map(n => structuredClone(n))], activeId: 'n1', settings: {preamble: ''}},
    info: {token: 'vault-1'},
    projectFilesRevision: 'r1',
    save() { return true; },
    notify() {},
    subscribe() { return () => {}; },
  });
  const target = readResearchTarget(makeStore([]).current, {noteId: 'n1'});
  const sourceSig = JSON.stringify([target.source, target.effectivePreamble, target.noteSource]);

  const dupCandidate = makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: 'harmonic oscillator'});
  const storeDup = makeStore([]);
  assert.throws(() => commitDerivationCandidate(storeDup, {token: 'vault-1', candidate: dupCandidate, sourceTarget: {noteId: 'n1'}, sourceSignature: sourceSig, projectRevision: 'r1'}), /already exists/i);
  assert.equal(storeDup.current.notes.length, 1, 'duplicate candidate rejected without mutating vault');

  // Legacy >120-char replay record still loads via normalizeDerivationReplays AND updates in place cleanly
  const validDeck = makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: 'Valid deck'});
  const legacyRecord = {...structuredClone(validDeck.derivationReplays[0]), label: 'L'.repeat(180)};
  assert.equal(normalizeDerivationReplays([legacyRecord]).length, 1, 'legacy >120-char replay records stay readable');
  const legacyDeck = {...structuredClone(validDeck), title: 'L'.repeat(180), derivationReplays: [legacyRecord]};
  const storeLegacy = makeStore([legacyDeck]);
  const updatedLegacy = {...structuredClone(legacyDeck), updatedAt: new Date().toISOString()};
  const savedLegacy = commitDerivationCandidate(storeLegacy, {
    token: 'vault-1',
    candidate: updatedLegacy,
    sourceTarget: {noteId: 'n1'},
    sourceSignature: sourceSig,
    existingId: legacyDeck.id,
    existingSignature: JSON.stringify(legacyDeck),
    projectRevision: 'r1',
  });
  assert.equal(savedLegacy.id, legacyDeck.id, 'existing legacy deck can still update in place');

  // 4. End-to-end UI workflow checks (maxlength=120, auto-disambiguation, Option A manual duplicate rejection, recursive updated copy naming)
  const prevDoc = globalThis.document;
  const dom = makeMiniDom();
  globalThis.document = dom.doc;
  try {
    const root = dom.makeEl('div');
    dom.doc.body.append(root);
    const firstDefaultTitle = 'Harmonic oscillator — derivation';
    const preExistingDeck = makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: firstDefaultTitle});
    const store = makeStore([preExistingDeck]);
    const previewedNotes = [];
    const uiErrors = [];
    const wf = createDerivationWorkflow({
      store,
      root,
      onError: msg => uiErrors.push(msg),
      onPreview: async ({note}) => { previewedNotes.push(note); return {ok: true, dispose() {}}; },
    });
    try {
      const labelInput = dom.doc.querySelector('[data-replay="label"]');
      assert.equal(labelInput.getAttribute('maxlength'), '120', 'Presentation name input enforces maxlength=120');

      await wf.open({noteId: 'n1', start: 0, end: 0});
      assert.equal(labelInput.value, 'Harmonic oscillator — derivation (2)', 'newDraft auto-disambiguates when default title already exists');

      // Option A: Manually typing existing note title (case-insensitive) rejects at Preview with clear error!
      labelInput.value = 'HARMONIC OSCILLATOR';
      labelInput.dispatchEvent({type: 'input'});
      dom.doc.querySelector('[data-replay="preview"]').click();
      await new Promise(r => setTimeout(r, 0));
      assert.equal(previewedNotes.length, 0, 'duplicate manual title blocked before compiling preview');
      assert.match(uiErrors.at(-1) || '', /already exists/i);

      // Manually typing brackets/pipe also rejects cleanly!
      labelInput.value = 'My [New]|Deck';
      labelInput.dispatchEvent({type: 'input'});
      dom.doc.querySelector('[data-replay="preview"]').click();
      await new Promise(r => setTimeout(r, 0));
      assert.equal(previewedNotes.length, 0);
      assert.match(uiErrors.at(-1) || '', /without brackets/i);

      // Updated copy on an existing deck already named "... — updated copy (2)" produces "... — updated copy (3)" (NOT "(2) (2)")!
      const copy1 = makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: 'Alpha — updated copy'});
      const copy2 = makeDerivationPresentation({sourceTarget: {noteId: 'n1'}, anchor, steps, label: 'Alpha — updated copy (2)'});
      store.current.notes.push(copy1, copy2);
      dom.doc.querySelector('[data-replay="manage"]').click();
      const reviewBtns = dom.doc.querySelectorAll('.derivation-linked-item button').filter(b => b.textContent === 'Review update');
      assert.ok(reviewBtns.length >= 3);
      // Click Review update on copy2 (the 3rd deck)
      reviewBtns[2].click();
      dom.doc.querySelector('[data-replay="preview-copy"]').click();
      await new Promise(r => setTimeout(r, 0));
      assert.equal(previewedNotes.length, 1);
      assert.equal(previewedNotes[0].title, 'Alpha — updated copy (3)', 'recursive updated copy increments cleanly to (3) without stacking suffixes');
      assert.ok(previewedNotes[0].title.length <= 120);
    } finally {
      wf.dispose();
    }
  } finally {
    globalThis.document = prevDoc;
  }
});
