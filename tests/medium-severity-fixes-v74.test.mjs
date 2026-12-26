import test from 'node:test';
import assert from 'node:assert/strict';

import {inferredUsedPackages, inferredPackagePreamble, explicitPackages} from '../app/src/main/assets/package-preamble.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {analyzeLiveSource, projectLiveSource, replaceLiveProjectionRange} from '../app/src/main/assets/live-source.mjs';
import {fragmentHeadingContentRange, fragmentLinkRegions} from '../app/src/main/assets/fragment-links.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {createRenderFileTree} from '../app/src/main/assets/render-file-tree.mjs';
import {MAX_PROJECT_FILE_BYTES} from '../app/src/main/assets/project-files.mjs';
import {remapCalloutAttachments} from '../app/src/main/assets/callout-transforms.mjs';
import {rewriteBackupResearchText, restoreBackupResearch} from '../app/src/main/assets/research-backup.mjs';
import {addTrackedAssumption, assumptionDependencyStatus, addAssumptionDependency} from '../app/src/main/assets/assumption-tracking.mjs';
import {createReplayAnchor, createReplaySteps, makeDerivationPresentation, getDerivationReplayStatus} from '../app/src/main/assets/derivation-replay.mjs';
import {parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {analyzeNotationMerge, planNotationMerge} from '../app/src/main/assets/notation-checks.mjs';
import {createEmbedResolver, embedRanges, expandEmbedsForPDF} from '../app/src/main/assets/embed-model.mjs';
import {createEmbedWorkflow} from '../app/src/main/assets/embed-ui.mjs';
import {convertMarkdown, prepareMarkdownImport} from '../app/src/main/assets/markdown-import-core.mjs';
import {createNoteHistory} from '../app/src/main/assets/note-history.mjs';

const raw = String.raw;

/** Minimal self-contained DOM shim for deterministic UI tests in Node. */
function makeMockDom() {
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
        removeProperty(k) { this._props.delete(k); delete this[k]; },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      };
      this.classList = new MockClassList(this);
      this._className = '';
      this._listeners = new Map();
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.open = false;
      this._value = '';
      this.type = '';
      this.name = '';
      this.title = '';
      this.id = '';
      this._text = '';
      this._innerHTML = '';
      this.files = [];
      this.selectionStart = 0;
      this.selectionEnd = 0;
    }
    get className() { return this._className; }
    set className(v) { this._className = String(v || ''); this.classList._fromString(this._className); }
    get children() { return this.childNodes.filter(c => c.tagName !== '#TEXT'); }
    get options() { return this.querySelectorAll('option'); }
    get value() {
      if (this.tagName === 'SELECT') {
        if (this._value !== '' || this.options.some(o => o.value === '')) return this._value;
        return this.options[0]?.value ?? '';
      }
      return this._value;
    }
    set value(v) {
      const sv = String(v ?? '');
      if (this.tagName === 'SELECT') {
        const opts = this.options;
        if (opts.length && !opts.some(o => o.value === sv)) {
          this._value = '';
          return;
        }
      }
      this._value = sv;
    }
    get textContent() {
      if (this.tagName === '#TEXT') return this._text;
      if (this.childNodes.length) return this.childNodes.map(c => c.textContent).join('');
      return this._text;
    }
    set textContent(v) { this.childNodes = []; this._text = String(v ?? ''); }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = String(v ?? '');
      this.childNodes = [];
      const stack = [this];
      const voidTags = new Set(['INPUT', 'BR', 'HR', 'IMG', 'LINK']);
      const tokenRe = /<\/?([a-zA-Z0-9-]+)\b([^>]*)>|([^<]+)/g;
      let m;
      while ((m = tokenRe.exec(this._innerHTML)) !== null) {
        const parent = stack[stack.length - 1];
        if (m[3] !== undefined) {
          if (m[3]) {
            const t = this.ownerDocument.createTextNode(m[3]);
            t.parentNode = parent;
            parent.childNodes.push(t);
          }
          continue;
        }
        const tag = m[1].toUpperCase();
        if (m[0].startsWith('</')) {
          for (let k = stack.length - 1; k >= 1; k--) {
            if (stack[k].tagName === tag) { stack.length = k; break; }
          }
          continue;
        }
        const el = new MockNode(this.ownerDocument, tag);
        const attrStr = m[2] || '';
        const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
        let a;
        while ((a = attrRe.exec(attrStr)) !== null) {
          if (a[1] === '/') continue;
          el.setAttribute(a[1], a[2] ?? '');
        }
        el.parentNode = parent;
        parent.childNodes.push(el);
        if (!voidTags.has(tag) && !attrStr.trimEnd().endsWith('/')) stack.push(el);
      }
    }
    setAttribute(k, v) {
      const sv = String(v);
      this.attrs.set(k, sv);
      if (k === 'class') this.className = sv;
      else if (k === 'id') this.id = sv;
      else if (k === 'name') this.name = sv;
      else if (k === 'type') this.type = sv;
      else if (k === 'value') this._value = sv;
      else if (k === 'hidden') this.hidden = true;
      else if (k === 'disabled') this.disabled = true;
      else if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = sv;
      }
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); if (k === 'hidden') this.hidden = false; }
    toggleAttribute(k, force) {
      const has = this.attrs.has(k);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.attrs.set(k, ''); else this.attrs.delete(k);
      return next;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.tagName === '#FRAGMENT') { this.append(...n.childNodes.slice()); n.childNodes = []; continue; }
        if (typeof n === 'string') { const t = this.ownerDocument.createTextNode(n); t.parentNode = this; this.childNodes.push(t); continue; }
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
      if (idx < 0) this.childNodes.push(node); else this.childNodes.splice(idx, 0, node);
    }
    replaceChildren(...nodes) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; this.append(...nodes); }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
    matches(selector) {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (!part) return false;
        const m = part.match(/^([a-z0-9-]*)?(\.[a-z0-9_-]+)?(?:\[([a-z0-9_-]+)(?:="([^"]*)")?\])?$/i);
        if (!m) return false;
        const [, tag, cls, attr, val] = m;
        if (tag && this.tagName !== tag.toUpperCase()) return false;
        if (cls && !this.classList.contains(cls.slice(1))) return false;
        if (attr) {
          const camel = attr.startsWith('data-') ? attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()) : null;
          const got = this.attrs.has(attr) ? this.attrs.get(attr) : (attr === 'name' && this.name ? this.name : (camel && camel in this.dataset ? this.dataset[camel] : null));
          if (got === null || got === undefined) return false;
          if (val !== undefined && String(got) !== val) return false;
        }
        return true;
      });
    }
    closest(selector) { let cur = this; while (cur) { if (cur.matches?.(selector)) return cur; cur = cur.parentNode; } return null; }
    querySelectorAll(selector) {
      const out = [];
      const walk = node => { for (const c of node.children) { if (c.matches(selector)) out.push(c); walk(c); } };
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
      if (signal) signal.addEventListener('abort', () => this.removeEventListener(type, fn), {once: true});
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
      const propHandler = this['on' + event.type];
      if (typeof propHandler === 'function') propHandler.call(this, event);
      let cur = this;
      while (cur && !event.propagationStopped) {
        for (const fn of [...(cur._listeners.get(event.type) || [])]) fn.call(cur, event);
        cur = cur.parentNode;
      }
      return !event.defaultPrevented;
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent({type: 'click'});
    }
    focus() { this.ownerDocument.activeElement = this; }
    select() {}
    reportValidity() { return true; }
    showModal() { this.open = true; }
    close() { if (this.open) { this.open = false; this.dispatchEvent({type: 'close'}); } }
    getBoundingClientRect() { return {left: 40, top: 40, right: 340, bottom: 240, width: 300, height: 200}; }
  }

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: fn => setTimeout(fn, 0),
    cancelAnimationFrame: id => clearTimeout(id),
  };
  const doc = {
    defaultView: win,
    activeElement: null,
    createElement(tag) { return new MockNode(doc, tag); },
    createTextNode(text) { const n = new MockNode(doc, '#TEXT'); n._text = String(text ?? ''); return n; },
    createDocumentFragment() { return new MockNode(doc, '#FRAGMENT'); },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
  };
  doc.documentElement = new MockNode(doc, 'html');
  doc.head = new MockNode(doc, 'head');
  doc.body = new MockNode(doc, 'body');
  doc.documentElement.append(doc.head, doc.body);
  win.document = doc;
  return {doc, win};
}

async function withMockDom(dom, fn) {
  const prevDoc = globalThis.document, prevWin = globalThis.window;
  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  try { return await fn(); } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
}

// ============================================================================
// 74.1 (Bug #22) — Beamer enumitem auto-inference guard
// ============================================================================

test('74.1 (Bug #22): Beamer documents and Beamer overlay specs never auto-inject enumitem while article lists still do', () => {
  const beamerDoc = raw`\documentclass[aspectratio=169,11pt]{beamer}
\begin{document}
\begin{frame}{Agenda}
\begin{itemize}[<+->]
  \item First point
  \item Second point
\end{itemize}
\begin{enumerate}[(a)]
  \item Subitem
\end{enumerate}
\begin{description}[Long label]
  \item[Key] Value
\end{description}
\end{frame}
\end{document}`;

  assert.equal(inferredUsedPackages(beamerDoc).includes('enumitem'), false, 'Beamer document must not infer enumitem');
  assert.equal(inferredPackagePreamble(beamerDoc).includes('enumitem'), false, 'Beamer inferred preamble must not include enumitem');

  for (const compiler of ['pdflatex', 'xelatex', 'lualatex', 'texyon']) {
    const built = makeNoteDocument(beamerDoc, {compiler});
    assert.doesNotMatch(built, /\\usepackage(?:\[[^\]]*\])?\{[^{}]*\benumitem\b/, `${compiler} Beamer output must not inject enumitem`);
  }

  // Standalone Beamer overlay snippet (no \documentclass yet) must not infer enumitem either
  const overlaySnippet = raw`\begin{itemize}[<+->]
  \item One
\end{itemize}`;
  assert.equal(inferredUsedPackages(overlaySnippet).includes('enumitem'), false, 'Beamer overlay [<+->] must not infer enumitem');

  // Explicit override suppresses enumitem on fragment body
  const enumFragment = raw`\begin{enumerate}[label=(\alph*)]\item A\end{enumerate}`;
  assert.equal(inferredUsedPackages(enumFragment, '', {isBeamer: true}).includes('enumitem'), false);
  assert.equal(inferredUsedPackages(enumFragment).includes('enumitem'), true, 'Normal fragment with enumitem options still infers enumitem');

  // Commented or verbatim \documentclass{beamer} inside an article must NOT disable enumitem inference
  const articleWithCommentAndVerbatim = raw`% \documentclass{beamer}
\documentclass{article}
\begin{document}
\begin{verbatim}
\documentclass{beamer}
\end{verbatim}
\begin{enumerate}[label=(\roman*)]
  \item First
\end{enumerate}
\end{document}`;
  assert.equal(inferredUsedPackages(articleWithCommentAndVerbatim).includes('enumitem'), true, 'Comment/verbatim beamer inside article still infers enumitem');
  assert.match(makeNoteDocument(articleWithCommentAndVerbatim), /enumitem/);

  // Explicit user \usepackage{enumitem} in Beamer stays untouched without duplicate injection
  const explicitBeamer = raw`\documentclass{beamer}
\usepackage{enumitem}
\begin{document}
\begin{frame}\begin{enumerate}[label=\alph*]\item X\end{enumerate}\end{frame}
\end{document}`;
  assert.deepEqual(explicitPackages(explicitBeamer), ['enumitem']);
  assert.equal(inferredUsedPackages(explicitBeamer).includes('enumitem'), false);
  assert.equal((makeNoteDocument(explicitBeamer).match(/enumitem/g) || []).length, 1);
});

// ============================================================================
// 74.2 (Bug #23) — Live heading optional short-title wiki-link index & offsets
// ============================================================================

test('74.2 (Bug #23): heading optional short-title links do not shift axiom-wiki indices or break UTF-16 source offsets', () => {
  const source = raw`\section[See [[Alpha]]]{See [[Beta]] and [[Gamma|G]]}`;
  const parsed = analyzeLiveSource(source);
  const heading = parsed.tokens.find(t => t.type === 'heading');
  assert.ok(heading, 'heading token parsed');

  const range = fragmentHeadingContentRange(heading);
  assert.ok(range, 'heading content slice extracted');
  assert.equal(heading.source.slice(range.start, range.end), 'See [[Beta]] and [[Gamma|G]]');

  const tex = fragmentDocument([heading]);
  assert.match(tex, /URI\(axiom-wiki:0\)>>\}\\textit\{Beta\}/, 'axiom-wiki:0 must point to Beta');
  assert.match(tex, /URI\(axiom-wiki:1\)>>\}\\textit\{G\}/, 'axiom-wiki:1 must point to Gamma alias G');
  assert.doesNotMatch(tex, /Alpha/, 'short-title Alpha must not be emitted into Live heading fragment');

  const regions = fragmentLinkRegions([
    {unsafeUrl: 'axiom-wiki:0', rect: [10, 10, 40, 30]},
    {unsafeUrl: 'axiom-wiki:1', rect: [50, 10, 90, 30]},
  ], {convertToViewportRectangle: r => r}, heading.source, {left: 0, top: 0, canvas: {width: 200, height: 60}}, 10, {sliceStart: range.start, sliceEnd: range.end});

  assert.equal(regions.length, 2);
  assert.equal(regions[0].target, 'Beta');
  assert.equal(heading.source.slice(regions[0].start, regions[0].end), '[[Beta]]', 'exact UTF-16 offset for Beta inside token.source');
  assert.equal(regions[1].target, 'Gamma');
  assert.equal(regions[1].alias, 'G');
  assert.equal(heading.source.slice(regions[1].start, regions[1].end), '[[Gamma|G]]', 'exact UTF-16 offset for Gamma inside token.source');

  // Heading with link ONLY in optional short title emits zero Live link regions
  const plainHeading = analyzeLiveSource(raw`\section[See [[Alpha]]]{Plain Title}`).tokens.find(t => t.type === 'heading');
  const plainRange = fragmentHeadingContentRange(plainHeading);
  assert.doesNotMatch(fragmentDocument([plainHeading]), /axiom-wiki:/);
  assert.deepEqual(
    fragmentLinkRegions([{unsafeUrl: 'axiom-wiki:0', rect: [10, 10, 40, 30]}], {convertToViewportRectangle: r => r}, plainHeading.source, {left: 0, top: 0, canvas: {width: 100, height: 40}}, 10, {sliceStart: plainRange.start, sliceEnd: plainRange.end}),
    []
  );
});

// ============================================================================
// 74.3 (Item #24 — Verified Intended Behavior Guardrail) — Live projection
//      idempotency across hidden \usepackage declarations
// ============================================================================

test('74.3 (Item #24 intended invariant): joining or replacing across hidden \\usepackage lines stays idempotent without ghost newlines', () => {
  // Joining two lines across a hidden package line via Backspace must stay joined
  const twoLines = 'First\n\\usepackage{amsmath}\nMiddle';
  const proj = projectLiveSource(twoLines);
  assert.equal(proj.text, 'First\nMiddle');
  const joined = replaceLiveProjectionRange(proj, {start: 5, end: 6}, '');
  assert.equal(joined.source, 'First\\usepackage{amsmath}\nMiddle');
  assert.equal(joined.projection.text, 'FirstMiddle');
  assert.equal(projectLiveSource(joined.source).text, 'FirstMiddle', 're-projecting after Backspace must not resurrect a ghost newline');

  // Selecting all visible text across multiple hidden package lines keeps exact projection idempotency (v14 contract)
  const multi = 'First\n\\usepackage{amsmath}\nMiddle\n\\usepackage{graphicx}\nLast';
  const replaced = replaceLiveProjectionRange(projectLiveSource(multi), {start: 0, end: 17}, 'Replacement');
  assert.equal(replaced.source, 'Replacement\\usepackage{amsmath}\n\\usepackage{graphicx}\n');
  assert.equal(projectLiveSource(replaced.source).text, 'Replacement');

  // Normal package-only lines between paragraphs preserve surrounding line breaks cleanly
  assert.equal(projectLiveSource('Hello \n\\usepackage{amsmath}\nWorld').text, 'Hello \nWorld');
  assert.equal(projectLiveSource('\\usepackage{amsmath}\r\nWorld').text, 'World');
});

// ============================================================================
// 74.4 (Bug #25) — Render file tree rename links, validation, rollback & size cap
// ============================================================================

test('74.4 (Bug #25): Render file tree renames wiki links, rejects invalid/duplicate names, rolls back failed saves, and caps project upload size before file.text()', async () => {
  const dom = makeMockDom();
  await withMockDom(dom, async () => {
    const introBody = 'Intro body.';
    const mainSource = '\\documentclass{article}\n\\begin{document}\nSee [[intro.tex]] and [[intro.tex|Introduction]].\n\\begin{quote}Recall [[intro.tex]].\\end{quote}\n\\end{document}';
    const calloutStart = mainSource.indexOf('\\begin{quote}');
    const calloutEnd = mainSource.indexOf('\\end{quote}') + '\\end{quote}'.length;
    const notes = [
      {
        id: 'r-main',
        title: 'main.tex',
        kind: 'render',
        source: mainSource,
        callouts: [{id: 'c1', start: calloutStart, end: calloutEnd, source: mainSource.slice(calloutStart, calloutEnd), title: 'Note'}],
        updatedAt: 1,
      },
      {id: 'r-intro', title: 'intro.tex', kind: 'render', source: introBody, renderFolder: 'chapters', updatedAt: 1},
    ];
    let allowSave = true;
    const toasts = [];
    const opened = [];
    const notifications = [];
    const store = {
      info: {token: 'vault-rft', name: 'RenderVault'},
      error: 'Disk full',
      current: {
        activeId: 'r-main',
        notes,
        settings: {
          renderMainNoteId: 'r-main',
          renderFileTree: {folders: ['chapters'], fileFolders: {'note:r-intro': 'chapters'}, collapsedFolders: []},
        },
      },
      native: {
        async listProjectFiles() { return {ok: true, files: []}; },
        async writeProjectFile(p) { return {ok: true, file: {name: p.name, source: p.source, bytes: p.source.length, hash: 'h1'}, revision: 'rev1'}; },
      },
      save() { return allowSave; },
      notify(origin) { notifications.push(origin); },
      subscribe() { return () => {}; },
    };

    const root = dom.doc.createElement('div');
    const editorScroll = dom.doc.createElement('div');
    editorScroll.setAttribute('data-id', 'editor-scroll');
    root.append(editorScroll);
    dom.doc.body.append(root);

    const tree = createRenderFileTree({
      root,
      store,
      getActiveNoteId: () => store.current.activeId,
      getMode: () => 'source',
      onOpenNote: id => opened.push(id),
      onPersist: () => store.save(),
      onToast: msg => toasts.push(msg),
    });

    try {
      await tree.refresh();

      // 1) Duplicate & invalid rename names surface toast and keep state unchanged
      const openRenameForIntro = () => {
        const row = root.querySelector('.oft-file-row[data-item-key="note:r-intro"]');
        assert.ok(row, 'intro.tex row exists');
        const moveBtn = [...row.querySelectorAll('button')].find(b => b.textContent === '✎');
        assert.ok(moveBtn, 'move/rename button exists');
        moveBtn.click();
        return root.querySelector('[data-tree-panel="inline-form"]');
      };

      let form = openRenameForIntro();
      form.querySelector('input[name="newname"]').value = 'main.tex';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 10));
      assert.equal(notes[1].title, 'intro.tex', 'duplicate rename rejected');
      assert.equal(form.hidden, false, 'inline form stays open on duplicate rename');
      assert.ok(toasts.at(-1).includes('already exists'));

      form.querySelector('input[name="newname"]').value = 'bad|title.tex';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 10));
      assert.equal(notes[1].title, 'intro.tex', 'invalid character rename rejected');
      assert.ok(toasts.at(-1).includes('valid file name'));

      // 2) Failed save rolls back .tex rename AND rewritten vault wiki links
      allowSave = false;
      form.querySelector('input[name="newname"]').value = 'background.tex';
      form.querySelector('select[name="folder"]').value = '';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 10));
      assert.equal(notes[1].title, 'intro.tex', 'failed save rolled back note title');
      assert.equal(notes[1].renderFolder, 'chapters', 'failed save rolled back note renderFolder');
      assert.equal(notes[0].source, mainSource, 'failed save rolled back sibling wiki links');
      assert.equal(notes[0].callouts[0].source, mainSource.slice(calloutStart, calloutEnd), 'failed save rolled back sibling callout');
      assert.equal(store.current.settings.renderFileTree.fileFolders['note:r-intro'], 'chapters');

      // 3) Successful rename rewrites wiki links and callouts across the vault
      allowSave = true;
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 15));
      assert.equal(notes[1].title, 'background.tex');
      assert.match(notes[0].source, /\[\[background\.tex\]\]/);
      assert.match(notes[0].source, /\[\[background\.tex\|Introduction\]\]/);
      assert.doesNotMatch(notes[0].source, /\[\[intro\.tex/);
      assert.match(notes[0].callouts[0].source, /\[\[background\.tex\]\]/);
      assert.equal(notes[0].source.slice(notes[0].callouts[0].start, notes[0].callouts[0].end), notes[0].callouts[0].source);

      // 4) Failed save rolls back .tex creation
      allowSave = false;
      tree.openNewFile('', 'subtex');
      form = root.querySelector('[data-tree-panel="inline-form"]');
      form.querySelector('input[name="filename"]').value = 'newsec.tex';
      form.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 15));
      assert.equal(notes.length, 2, 'failed save rolled back newly created .tex note');
      assert.equal(opened.length, 0, 'rolled-back created note must not be opened');

      // 5) Failed save rolls back .tex deletion (including unlinked references and main-note/folder metadata)
      await tree.refresh();
      const bgRow = root.querySelector('.oft-file-row[data-item-key="note:r-intro"]');
      const delBtn = [...bgRow.querySelectorAll('button')].find(b => b.textContent === '×');
      assert.ok(delBtn, 'delete button exists');
      const sourceBeforeDelete = notes[0].source;
      delBtn.click();
      await new Promise(r => setTimeout(r, 15));
      assert.equal(notes.length, 2, 'failed save rolled back deleted .tex note');
      assert.equal(notes[1].id, 'r-intro');
      assert.equal(notes[0].source, sourceBeforeDelete, 'failed save restored unlinked wiki references in sibling note');
      assert.equal(store.current.settings.renderMainNoteId, 'r-main');
      assert.equal(store.current.activeId, 'r-main');

      // 6) Oversized .sty/.bib upload rejected BEFORE calling file.text()
      allowSave = true;
      let textCalls = 0;
      const uploadInput = root.querySelector('input[type="file"]');
      uploadInput.files = [
        {name: 'giant.sty', size: MAX_PROJECT_FILE_BYTES + 1, async text() { textCalls++; return 'x'; }},
        {name: 'giant.bib', size: MAX_PROJECT_FILE_BYTES + 100, async text() { textCalls++; return 'y'; }},
      ];
      uploadInput.dispatchEvent({type: 'change'});
      await new Promise(r => setTimeout(r, 15));
      assert.equal(textCalls, 0, 'oversized .sty/.bib upload must reject before invoking file.text()');
      assert.ok(toasts.some(t => t.includes('2 MiB')));

      // 7) Failed save rolls back uploaded .tex note and does not open it
      allowSave = false;
      uploadInput.files = [{name: 'uploaded.tex', size: 32, async text() { return '\\section{Uploaded}'; }}];
      uploadInput.dispatchEvent({type: 'change'});
      await new Promise(r => setTimeout(r, 15));
      assert.equal(notes.length, 2, 'failed save rolled back uploaded .tex note');
      assert.equal(opened.length, 0, 'rolled-back uploaded note must not be opened');
    } finally {
      tree.destroy();
    }
  });
});

// ============================================================================
// 74.5 (Bug #26) — Backup research restore figures/ path remapping parity
// ============================================================================

test('74.5 (Bug #26): backup research restore remaps figures/ paths identically to callout/app restore so assumptions stay resolved and replays stay current', () => {
  const source = 'Intro.\n\\includegraphics{figures/plot.png}\n\\includegraphics{Figures/plot.png}\nAssume $x > 0$.\n';
  const note = {id: 'render-1', title: 'paper.tex', kind: 'render', source, preamble: ''};
  const anchor = createReplayAnchor(source, 0, source.length, {wholeBody: true});
  const steps = createReplaySteps(source);
  const deck = makeDerivationPresentation({sourceTarget: {noteId: note.id}, anchor, steps, sourcePreamble: '', label: 'Paper replay'});
  const hypStart = source.indexOf('$x > 0$'), hypEnd = hypStart + '$x > 0$'.length;
  let tracking = addTrackedAssumption(undefined, {noteId: note.id, source, start: hypStart, end: hypEnd}, 'Positivity').tracking;
  const frame = parseBeamerDeck(deck.source, deck.beamer).frames.at(-1);
  tracking = addAssumptionDependency(tracking, tracking.assumptions[0].id, {noteId: deck.id, frameId: frame.id, source: frame.body, start: 0, end: 0}, {wholeFrame: true, label: 'Slide'}).tracking;

  const attachmentMap = new Map([['attachments/plot.png', 'attachments/plot-restored-long.png']]);
  assert.equal(
    rewriteBackupResearchText('\\includegraphics{figures/plot.png} \\includegraphics{Figures/plot.png}', attachmentMap),
    '\\includegraphics{figures/plot-restored-long.png} \\includegraphics{Figures/plot-restored-long.png}'
  );

  // Destination notes transformed using the real app callout/attachment remapper
  const copiedNote = {...remapCalloutAttachments(structuredClone(note), attachmentMap), id: 'render-1-copy'};
  const copiedDeck = {...remapCalloutAttachments(structuredClone(deck), attachmentMap), id: 'deck-copy'};
  const noteIdMap = new Map([[note.id, copiedNote.id], [deck.id, copiedDeck.id]]);
  const restoredTracking = restoreBackupResearch({
    originalNotes: [note, deck],
    notes: [copiedNote, copiedDeck],
    noteIdMap,
    importedIds: new Set([copiedNote.id, copiedDeck.id]),
    tracking,
    attachmentMap,
  });

  const hyp = restoredTracking.assumptions[0];
  assert.equal(hyp.anchor.status, 'resolved', 'Render assumption anchor after figures/ must remain resolved');
  assert.equal(copiedNote.source.slice(hyp.anchor.start, hyp.anchor.end), '$x > 0$');
  assert.equal(assumptionDependencyStatus(restoredTracking, restoredTracking.dependencies[0]), 'reviewed');

  const replayRecord = copiedDeck.derivationReplays[0];
  assert.equal(getDerivationReplayStatus({notes: [copiedNote, copiedDeck], settings: {}}, copiedDeck, replayRecord).state, 'current');
  assert.match(replayRecord.anchor.text, /figures\/plot-restored-long\.png/);
  assert.match(replayRecord.anchor.text, /Figures\/plot-restored-long\.png/);

  // Partial filename selection crossing figures/plot.png still safely marks unresolved
  const cutStart = source.indexOf('plot.png');
  const cutTracking = addTrackedAssumption(undefined, {noteId: note.id, source, start: cutStart, end: cutStart + 4}, 'Cut figure').tracking;
  const cutRestored = restoreBackupResearch({
    originalNotes: [note],
    notes: [copiedNote],
    noteIdMap: new Map([[note.id, copiedNote.id]]),
    importedIds: new Set([copiedNote.id]),
    tracking: cutTracking,
    attachmentMap,
  });
  assert.equal(cutRestored.assumptions[0].anchor.status, 'unresolved');
});

// ============================================================================
// 74.6 (Bug #27) — Notation Checks inherits initialTheoremStyle for targetBody
// ============================================================================

test('74.6 (Bug #27): Notation Checks passes targetInfo.lastTheoremStyle into targetBody while preserving preamble style restore', () => {
  const targetPreamble = raw`\theoremstyle{definition}`;
  const targetSource = raw`\newtheorem{obs}{Observation}
\begin{obs}Target observation.\end{obs}`;

  // Matching definition style -> compatible (zero false conflict!)
  const sameStyle = analyzeNotationMerge({
    incomingSource: raw`\begin{obs}Incoming observation.\end{obs}`,
    incomingPreamble: raw`\theoremstyle{definition}
\newtheorem{obs}{Observation}`,
    targetPreamble,
    targetSource,
  });
  assert.equal(sameStyle.conflicts.length, 0, 'identical theorem style inherited by targetBody must not falsely conflict');
  assert.equal(sameStyle.items.find(i => i.id === 'environment:obs')?.status, 'compatible');

  // Mismatched plain vs definition style -> conflict (zero false match!)
  const diffStyle = analyzeNotationMerge({
    incomingSource: raw`\begin{obs}Incoming plain observation.\end{obs}`,
    incomingPreamble: raw`\newtheorem{obs}{Observation}`,
    targetPreamble,
    targetSource,
  });
  assert.equal(diffStyle.conflicts.length, 1, 'plain incoming vs definition targetBody must trigger conflict');
  assert.equal(diffStyle.conflicts[0].existing.theoremStyle, 'definition');

  // Importing a new theorem into target whose body later switches style still restores preamble-end style
  const plan = planNotationMerge({
    incomingSource: raw`\begin{rem}Note.\end{rem}`,
    incomingPreamble: raw`\theoremstyle{remark}
\newtheorem{rem}{Remark}`,
    targetPreamble: raw`\theoremstyle{definition}`,
    targetSource: raw`\newtheorem{obs}{Observation}
\theoremstyle{plain}
\begin{obs}Body.\end{obs}`,
  });
  assert.equal(plan.ok, true);
  assert.match(plan.preamble, /\\theoremstyle\{remark\}\n\\newtheorem\{rem\}\{Remark\}\n\\theoremstyle\{definition\}\s*$/);
});

// ============================================================================
// 74.7 (Bug #28) — Embeds on notes and PDFs with '#' in their title
// ============================================================================

test('74.7 (Bug #28): notes and managed PDFs with # in their title resolve all selectors and round-trip in embed-ui while preserving legacy exact titles', async () => {
  const csSource = 'First line.\nSecond line.\n\\section{Introduction}\nHello C#.\n% axiom-block: blk1\n\\section{Section #1}\nSharp heading body.\n\\begin{theorem}A theorem.\\end{theorem}';
  const notes = [
    {id: 'c', title: 'C', source: 'Plain C note.'},
    {id: 'cs', title: 'C# Guide', source: csSource},
    {id: 'legacy', title: 'A#Part', source: 'Exact legacy title.'},
    {id: 'a', title: 'A', source: '\\section{Part}\nSection part.'},
    {id: 'pdf-sharp', kind: 'pdf', title: 'C# Spec', pdfDocument: {fileName: 'Spec #2.pdf', pageCount: 6, sha256: 'deadbeef'}, source: ''},
  ];
  const resolver = createEmbedResolver({notes});

  assert.equal(resolver.resolve('C# Guide').noteId, 'cs');
  assert.equal(resolver.resolve('A#Part').noteId, 'legacy', 'legacy exact title still wins');

  const intro = resolver.resolve('C# Guide#Introduction');
  assert.equal(intro.ok, true);
  assert.equal(intro.noteId, 'cs');
  assert.equal(intro.reference.target, 'C# Guide');
  assert.equal(intro.selector, '#Introduction');
  assert.match(intro.source, /Hello C#\./);

  const blk = resolver.resolve('C# Guide#^blk1');
  assert.equal(blk.ok, true);
  assert.equal(blk.noteId, 'cs');
  assert.equal(blk.source, 'Hello C#.');

  const sel = resolver.resolve('C# Guide#selection=0-11');
  assert.equal(sel.ok, true);
  assert.equal(sel.source, 'First line.');

  const lines = resolver.resolve('C# Guide#lines=L1-L2');
  assert.equal(lines.ok, true);
  assert.equal(lines.source, 'First line.\nSecond line.');

  const stmt = resolver.resolve('C# Guide#theorem-1');
  assert.equal(stmt.ok, true);
  assert.equal(stmt.source, '\\begin{theorem}A theorem.\\end{theorem}');

  const sharpHeading = resolver.resolve('C# Guide#Section #1');
  assert.equal(sharpHeading.ok, true);
  assert.equal(sharpHeading.noteId, 'cs');
  assert.match(sharpHeading.source, /Sharp heading body\./);

  const selfSharp = resolver.resolve('#Section #1', {fromNoteId: 'cs'});
  assert.equal(selfSharp.ok, true);
  assert.match(selfSharp.source, /Sharp heading body\./);

  const pdfByFile = resolver.resolve('Spec #2.pdf#page=3');
  assert.equal(pdfByFile.ok, true);
  assert.equal(pdfByFile.kind, 'pdf');
  assert.equal(pdfByFile.page, 3);

  const pdfByTitle = resolver.resolve('C# Spec#page=4');
  assert.equal(pdfByTitle.ok, true);
  assert.equal(pdfByTitle.page, 4);

  const expanded = expandEmbedsForPDF('![[C# Guide#Introduction]]{pdf=include} ![[C# Guide#^blk1]]{pdf=include} ![[Spec #2.pdf#page=2]]{pdf=include}', {resolver, noteId: 'host'});
  assert.equal(expanded.ok, true, JSON.stringify(expanded.issues));
  assert.match(expanded.source, /\\underline\{C\\#\} \\underline\{Guide\} \\underline\{·\} \\underline\{Introduction\}/);
  assert.match(expanded.source, /Hello C#\./);
  assert.match(expanded.source, /includegraphics\[page=2/);

  // Verify embed-ui Edit dialog opens on ![[C# Guide#Introduction]]{pdf=include} without truncating to "C"
  const dom = makeMockDom();
  await withMockDom(dom, async () => {
    const hostSource = 'Before ![[C# Guide#Introduction]]{pdf=include} after';
    const ref = embedRanges(hostSource)[0];
    const hostRoot = dom.doc.createElement('div');
    dom.doc.body.append(hostRoot);
    const wf = createEmbedWorkflow({
      root: hostRoot,
      getContext: () => ({noteId: 'host', frameId: null, vaultToken: 'v1', source: hostSource, selection: {start: ref.start, end: ref.end}}),
      getNotes: () => notes,
      getAttachments: () => [],
      replaceSource: () => ({source: hostSource, selection: {start: 0, end: 0}}),
    });
    try {
      assert.equal(wf.open(ref), true);
      assert.equal(wf.dialog.querySelector('[data-embed-target]').value, 'C# Guide');
      assert.equal(wf.dialog.querySelector('[data-embed-section]').value, '#Introduction');
    } finally {
      wf.dispose();
    }
  });
});

// ============================================================================
// 74.8 (Bug #29) — Markdown Setext heading block precedence
// ============================================================================

test('74.8 (Bug #29): Markdown Setext heading check runs after callout, quote, HR, list, table, indented code, and block ID', () => {
  // Callout followed immediately by HR
  const calloutRes = prepareMarkdownImport({files: [{path: 'Callout.md', source: '> [!note] Summary\n---'}], id: () => 'md-callout'});
  const calloutNote = calloutRes.notes[0];
  assert.doesNotMatch(calloutNote.source, /\\subsection\*/);
  assert.match(calloutNote.source, /\\begin\{quote\}\n\\textbf\{Summary\}\\par/);
  assert.match(calloutNote.source, /\\rule\{\\linewidth\}\{0\.4pt\}/);
  assert.equal(calloutNote.callouts.length, 1);

  // Plain blockquote followed immediately by HR
  const quoteRes = convertMarkdown('> Quoted line\n---').source;
  assert.doesNotMatch(quoteRes, /\\subsection\*/);
  assert.match(quoteRes, /\\begin\{quote\}\nQuoted line\n\\end\{quote\}\n\\par\\noindent\\rule/);

  // Two consecutive HRs
  const hrRes = convertMarkdown('---\n---').source;
  assert.doesNotMatch(hrRes, /\\subsection\*/);
  assert.equal((hrRes.match(/\\rule\{\\linewidth\}\{0\.4pt\}/g) || []).length, 2);

  // Bullet list followed immediately by HR
  const listRes = convertMarkdown('- Item one\n---').source;
  assert.doesNotMatch(listRes, /\\subsection\*/);
  assert.match(listRes, /\\begin\{itemize\}\n  \\item Item one\n\\end\{itemize\}\n\\par\\noindent\\rule/);

  // Indented code followed immediately by HR
  const codeRes = convertMarkdown('    const x = 1;\n---').source;
  assert.doesNotMatch(codeRes, /\\subsection\*/);
  assert.match(codeRes, /\\begin\{verbatim\}\nconst x = 1;\n\\end\{verbatim\}\n\\par\\noindent\\rule/);

  // Standalone block ID followed immediately by HR
  const blkRes = convertMarkdown('^myblock\n---').source;
  assert.doesNotMatch(blkRes, /\\subsection\*/);
  assert.match(blkRes, /% axiom-block: myblock\n\\par\\noindent\\rule/);

  // Paragraph followed by 4-space indented --- stays paragraph + verbatim, NOT Setext heading
  const indentedDash = convertMarkdown('Regular text\n    ---').source;
  assert.doesNotMatch(indentedDash, /\\subsection\*/);
  assert.match(indentedDash, /Regular text\n\\begin\{verbatim\}\n---\n\\end\{verbatim\}/);

  // Genuine Setext headings still convert cleanly (top-level and inside blockquotes)
  const validSetext = convertMarkdown('Main Heading\n===\n\nSub Heading ^sub\n---\n\n> Quoted Heading\n> ===').source;
  assert.match(validSetext, /\\section\*\{Main Heading\}/);
  assert.match(validSetext, /\\subsection\*\{Sub Heading\}\n% axiom-block: sub/);
  assert.match(validSetext, /\\begin\{quote\}[\s\S]*\\section\*\{Quoted Heading\}[\s\S]*\\end\{quote\}/);
});

// ============================================================================
// 74.9 (Bug #30) — Version History null listing guard
// ============================================================================

test('74.9 (Bug #30): Version History disables Save settings while listing is null and guards savePolicy/checkpoint against TypeError', async () => {
  const dom = makeMockDom();
  await withMockDom(dom, async () => {
    let failLoad = false;
    let deferredResolve = null;
    let settingsCalls = 0;
    let checkpointCalls = 0;
    const errors = [];
    const store = {
      info: {token: 'vault-hist', name: 'HistoryVault'},
      current: {
        activeId: 'n1',
        notes: [{id: 'n1', title: 'Note 1', source: 'Hello', preamble: ''}],
        settings: {preamble: ''},
      },
      native: {
        historyList: async ({noteId}) => {
          if (deferredResolve) return await new Promise(resolve => { deferredResolve.push(resolve); });
          if (failLoad) return {ok: false, error: 'Simulated history load failure.'};
          return {
            ok: true,
            current: noteId === 'n1' ? {note: {id: 'n1', title: 'Note 1', source: 'Hello'}, effectivePreamble: ''} : null,
            currentSignature: 'sig-cur',
            settingsSignature: 'sig-set-1',
            settings: {enabled: true, intervalMinutes: 5, maxAutomatic: 50, maxAgeDays: 90, maxMegabytes: 64},
            versions: [],
          };
        },
        historyCatalog: async () => failLoad ? {ok: false, error: 'Catalog failed.'} : {ok: true, notes: [{noteId: 'deleted-1', title: 'Deleted Note', deleted: true}], warnings: []},
        historySettings: async payload => { settingsCalls++; return {ok: true, settings: payload.settings, settingsSignature: 'sig-set-2'}; },
        historyCheckpoint: async () => { checkpointCalls++; return {ok: true}; },
      },
      subscribe() { return () => {}; },
    };

    const history = createNoteHistory({store, onError: msg => errors.push(msg)});
    const dialog = dom.doc.querySelector('dialog');
    const saveSettingsBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Save history settings');
    const checkpointForm = dialog.querySelector('form');
    const statusEl = dialog.querySelector('.nh-status');
    const refreshBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Refresh');

    try {
      // 1) Load failure on initial open -> saveSettings disabled, synthetic invoke throws zero TypeError
      failLoad = true;
      await history.open('n1');
      assert.equal(saveSettingsBtn.disabled, true, 'Save history settings must be disabled after load failure');
      await saveSettingsBtn.onclick();
      assert.equal(settingsCalls, 0);
      assert.match(statusEl.textContent, /has not loaded yet/i);
      assert.doesNotMatch(statusEl.textContent, /TypeError|Cannot read/i);

      // 2) Load succeeds once (populating originalFingerprint), then Refresh fails -> listing becomes null while current() stays true!
      failLoad = false;
      refreshBtn.click();
      await new Promise(r => setTimeout(r, 15));
      assert.equal(saveSettingsBtn.disabled, false, 'Save history settings enabled once listing loaded');

      failLoad = true;
      refreshBtn.click();
      await new Promise(r => setTimeout(r, 15));
      assert.equal(saveSettingsBtn.disabled, true, 'Save history settings re-disabled when refresh fails');
      await saveSettingsBtn.onclick();
      assert.equal(settingsCalls, 0);
      assert.match(statusEl.textContent, /has not loaded yet/i);
      assert.doesNotMatch(statusEl.textContent, /TypeError|Cannot read/i);

      // Synthetic checkpoint form submit while listing is null also throws zero TypeError
      checkpointForm.dispatchEvent({type: 'submit'});
      await new Promise(r => setTimeout(r, 10));
      assert.equal(checkpointCalls, 0);
      assert.match(statusEl.textContent, /has not loaded yet/i);

      // 3) While load is in-flight -> saveSettings is disabled and synthetic invoke throws zero TypeError
      failLoad = false;
      deferredResolve = [];
      refreshBtn.click();
      await new Promise(r => setTimeout(r, 5));
      assert.equal(saveSettingsBtn.disabled, true, 'Save history settings disabled while load is in flight');
      await saveSettingsBtn.onclick();
      assert.equal(settingsCalls, 0);
      assert.match(statusEl.textContent, /has not loaded yet/i);
      // Resolve pending load cleanly
      const pending = deferredResolve;
      deferredResolve = null;
      for (const resolve of pending) {
        resolve({
          ok: true,
          current: null,
          currentSignature: 'sig-del',
          settingsSignature: 'sig-set-deleted',
          settings: {enabled: true, intervalMinutes: 5, maxAutomatic: 50, maxAgeDays: 90, maxMegabytes: 64},
          versions: [],
        });
      }
      await new Promise(r => setTimeout(r, 15));

      // 4) Deleted note with loaded listing: checkpoint disabled, saveSettings enabled and succeeds
      assert.equal(saveSettingsBtn.disabled, false, 'Vault-wide settings stay savable when viewing a deleted note');
      await saveSettingsBtn.onclick();
      assert.equal(settingsCalls, 1, 'valid Save history settings succeeds once listing is loaded');
    } finally {
      history.destroy();
    }
  });
});
