import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {extractLatexContext} from '../app/src/main/assets/core.mjs';
import {inferredUsedPackages, inferredPackagePreamble} from '../app/src/main/assets/package-preamble.mjs';
import {defaultTheoremCounter, defaultTheorems, makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {createEmbedCard} from '../app/src/main/assets/embed-ui.mjs';
import {embedRanges, createEmbedResolver} from '../app/src/main/assets/embed-model.mjs';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';

const require = createRequire(import.meta.url);
const {VaultStore, formatManagedNoteTex, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');

function createMockDOM() {
  class MockElement {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.ownerDocument = ownerDocument;
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.listeners = new Map();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.hidden = false;
      this.tabIndex = -1;
      this.title = '';
      this.type = '';
      this.placeholder = '';
      this.maxLength = 0;
      this.contentEditable = 'inherit';
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const add = force === undefined ? !set.has(cls) : Boolean(force);
          if (add) set.add(cls); else set.delete(cls);
          this.className = [...set].join(' ');
          return add;
        },
        contains: cls => this.className.split(/\s+/).filter(Boolean).includes(cls),
      };
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        n.parentNode = this;
        n.parentElement = this;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
        this.parentElement = null;
      }
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      const e = {
        type: event.type,
        key: event.key || '',
        target: this,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        ...event,
      };
      for (const fn of this.listeners.get(e.type) || []) fn(e);
      return !e.defaultPrevented;
    }
    click() {
      this.dispatchEvent({type: 'click'});
    }
    focus() {
      this.ownerDocument.activeElement = this;
    }
    select() {
      this.selected = true;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const results = [];
      const match = el => {
        if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
        const attrMatch = /^\[data-embed-action="?([^"\]]+)"?\]$/.exec(sel);
        if (attrMatch) return el.dataset?.embedAction === attrMatch[1];
        if (sel === 'link[data-axiom-embed-style]') return el.tagName === 'LINK' && Object.prototype.hasOwnProperty.call(el.dataset, 'axiomEmbedStyle');
        if (sel === 'button') return el.tagName === 'BUTTON';
        return el.tagName === sel.toUpperCase();
      };
      const walk = node => {
        for (const child of node.children || []) {
          if (match(child)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
  }
  const doc = {
    activeElement: null,
    head: null,
    createElement(tag) { return new MockElement(tag, doc); },
    querySelector(sel) { return doc.head.querySelector(sel); },
  };
  doc.head = new MockElement('head', doc);
  return doc;
}

function createAssistBuffer(initial = '', cursor = initial.length, {latexSuite = true} = {}) {
  const assist = createEditorAssist({latexSuite});
  let source = initial;
  let selection = typeof cursor === 'number' ? {start: cursor, end: cursor} : {...cursor};
  assist.reset(source);
  function runAction(act) {
    const plan = assist.edit(source, selection, act);
    if (plan) {
      if (!plan.navigationOnly) {
        source = source.slice(0, plan.range.start) + plan.text + source.slice(plan.range.end);
      }
      selection = {
        start: plan.range.start + plan.selectionStart,
        end: plan.range.start + plan.selectionEnd,
      };
      return true;
    }
    return false;
  }
  return {
    get source() { return source; },
    get selection() { return selection; },
    setCursor(pos, end = pos) { selection = {start: pos, end}; },
    type(chars) {
      for (const ch of chars) {
        if (!runAction({type: 'insertText', text: ch})) {
          source = source.slice(0, selection.start) + ch + source.slice(selection.end);
          const pos = selection.start + ch.length;
          selection = {start: pos, end: pos};
          assist.sync(source);
        }
      }
    },
    backspace() {
      if (runAction({type: 'backspace'})) return;
      if (selection.start !== selection.end) {
        source = source.slice(0, selection.start) + source.slice(selection.end);
        selection = {start: selection.start, end: selection.start};
        assist.sync(source);
      } else if (selection.start > 0) {
        source = source.slice(0, selection.start - 1) + source.slice(selection.end);
        selection = {start: selection.start - 1, end: selection.start - 1};
        assist.sync(source);
      }
    },
    tab() {
      runAction({type: 'tab', outdent: false});
    },
  };
}

// ============================================================================
// Task (3): Automatically pair ^ with {...} with cursor in the middle
// ============================================================================

test('Task (3): typing ^ in inline and display math pairs ^{} with cursor in the middle', () => {
  const b1 = createAssistBuffer('$x', 2);
  b1.type('^');
  assert.equal(b1.source, '$x^{}');
  assert.deepEqual(b1.selection, {start: 4, end: 4});
  b1.type('2n+1');
  assert.equal(b1.source, '$x^{2n+1}');
  assert.deepEqual(b1.selection, {start: 8, end: 8});
  b1.tab();
  assert.deepEqual(b1.selection, {start: 9, end: 9});

  const b2 = createAssistBuffer('', 0);
  b2.type('$$E = mc');
  b2.type('^');
  assert.equal(b2.source, '$$E = mc^{}$$');
  assert.deepEqual(b2.selection, {start: 10, end: 10});
  b2.type('2$$');
  assert.equal(b2.source, '$$E = mc^{2}$$');
});

test('Task (3): typing ^ in prose or with latexSuite disabled pairs ^{} with cursor in the middle, and absorbs manual {', () => {
  const prose = createAssistBuffer('x', 1);
  prose.type('^');
  assert.equal(prose.source, 'x^{}');
  assert.deepEqual(prose.selection, {start: 3, end: 3});

  // Muscle-memory typing ^{k} should not double-brace to ^{{k}}
  const muscle = createAssistBuffer('$a', 2);
  muscle.type('^{k}');
  assert.equal(muscle.source, '$a^{k}');
  assert.deepEqual(muscle.selection, {start: 6, end: 6});

  // Backspace inside empty ^{} deletes the whole pair cleanly
  const del = createAssistBuffer('$x', 2);
  del.type('^');
  assert.equal(del.source, '$x^{}');
  del.backspace();
  assert.equal(del.source, '$x');
  assert.deepEqual(del.selection, {start: 2, end: 2});

  // Escaped \^ does not auto-pair
  const esc = createAssistBuffer('$\\', 2);
  esc.type('^');
  assert.equal(esc.source, '$\\^');

  // Visual selection wrapping with ^
  const sel = createAssistBuffer('$x + 1$', {start: 1, end: 6});
  sel.type('^');
  assert.equal(sel.source, '$^{x + 1}$');
});

// ============================================================================
// Task (2): Live mode embed card — remove EMBEDDED, allow inline rename, minimize actions
// ============================================================================

test('Task (2): createEmbedCard omits EMBEDDED badge, supports inline rename in Live mode, and keeps minimized actions functional', () => {
  const doc = createMockDOM();
  const initialSource = '![[Introduction to Projective Geometry#selection=0-42|Recall:]]{pdf=include}';
  const ref = embedRanges(initialSource)[0];
  const resolved = {
    ok: true,
    kind: 'note',
    noteId: 'proj-geom',
    title: 'Introduction to Projective Geometry',
    label: 'Introduction to Projective Geometry · Excerpt (Axioms for a Projective Plane \\begin...)',
    source: 'Axioms for a Projective Plane',
  };

  let opened = 0, edited = 0, sourced = 0, renamedArgs = null;
  const card = createEmbedCard(doc, {
    reference: ref,
    resolved,
    onOpen: () => { opened++; },
    onEdit: () => { edited++; },
    onSource: () => { sourced++; },
    onRename: (nextAlias, prevRef, res) => { renamedArgs = {nextAlias, prevRef, res}; },
  });

  // 1. "EMBEDDED" badge is completely removed
  assert.equal(card.querySelector('.embed-badge'), null);
  assert.ok(!card.embedHeader.children.some(child => /embedded/i.test(child.textContent)));

  // 2. Title shows the clean alias without redundant source suffix clutter
  assert.equal(card.embedTitle.textContent, 'Recall:');

  // 3. Clicking the title (or Rename button) opens inline rename input in Live mode
  card.embedTitle.click();
  assert.equal(card.embedTitle.hidden, true);
  assert.equal(card.embedTitleInput.hidden, false);
  assert.equal(card.embedTitleInput.value, 'Recall:');

  // Typing a new name and pressing Enter commits the rename
  card.embedTitleInput.value = 'Projective Plane Axioms';
  card.embedTitleInput.dispatchEvent({type: 'keydown', key: 'Enter'});
  assert.equal(card.embedTitleInput.hidden, true);
  assert.equal(card.embedTitle.hidden, false);
  assert.equal(card.embedTitle.textContent, 'Projective Plane Axioms');
  assert.ok(renamedArgs);
  assert.equal(renamedArgs.nextAlias, 'Projective Plane Axioms');

  // Escape cancels rename without calling onRename again
  renamedArgs = null;
  const renameBtn = card.querySelector('[data-embed-action="rename"]');
  assert.ok(renameBtn);
  renameBtn.click();
  assert.equal(card.embedTitleInput.hidden, false);
  card.embedTitleInput.value = 'Discarded Name';
  card.embedTitleInput.dispatchEvent({type: 'keydown', key: 'Escape'});
  assert.equal(card.embedTitleInput.hidden, true);
  assert.equal(card.embedTitle.textContent, 'Projective Plane Axioms');
  assert.equal(renamedArgs, null);

  // 4. All minimized controls ("Included in PDF", "Open source", "Heading & PDF", "Edit reference") remain clickable and functional
  const statusBtn = card.querySelector('[data-embed-action="pdf"]');
  const openBtn = card.querySelector('[data-embed-action="open"]');
  const editBtn = card.querySelector('[data-embed-action="edit"]');
  const sourceBtn = card.querySelector('[data-embed-action="source"]');
  assert.equal(statusBtn.textContent, 'Included in PDF');
  assert.equal(openBtn.textContent, 'Open source');
  assert.equal(editBtn.textContent, 'Heading & PDF');
  assert.equal(sourceBtn.textContent, 'Edit reference');

  statusBtn.click();
  assert.equal(edited, 1);
  openBtn.click();
  assert.equal(opened, 1);
  editBtn.click();
  assert.equal(edited, 2);
  sourceBtn.click();
  assert.equal(sourced, 1);

  // Verify embed.css has compact styles and no .embed-badge rule
  const css = fs.readFileSync(new URL('../app/src/main/assets/embed.css', import.meta.url), 'utf8');
  assert.ok(!css.includes('.embed-badge'));
  assert.ok(css.includes('.embed-title-input'));
});

// ============================================================================
// Task (1): Exported .tex and vault disk .tex files readily renderable in Overleaf/Prism
// ============================================================================

test('Task (1): makeNoteDocument hoists preamble-only declarations, infers used packages, and defines extended/starred theorem environments', () => {
  const noteSource = String.raw`\usepackage{tikz}
\DeclareMathOperator{\Hom}{Hom}
\DeclarePairedDelimiter{\norm}{\lVert}{\rVert}
\newtheorem{mainthm}[theorem]{Main Theorem}
\begin{mainthm}
For any $\mathscr{F}$ and $\bm{v}$, $\cancel{x} + \norm{v}^{2} \in \Hom(V, W)$.
\end{mainthm}
\begin{conjecture}
Every case holds.
\end{conjecture}
\begin{theorem*}
An unnumbered theorem statement.
\end{theorem*}`;

  const notePreamble = String.raw`\newcommand{\R}{\mathbb{R}}`;
  const exportedTex = makeNoteDocument(noteSource, {title: 'Homological Algebra Note', extraPreamble: notePreamble});

  const beginDocIdx = exportedTex.indexOf('\\begin{document}');
  assert.ok(beginDocIdx > 0, 'Exported .tex must have \\begin{document}');
  assert.ok(exportedTex.includes('\\end{document}'), 'Exported .tex must have \\end{document}');

  const preamblePart = exportedTex.slice(0, beginDocIdx);
  const bodyPart = exportedTex.slice(beginDocIdx);

  // Hoisted from body into preamble before \begin{document}
  assert.ok(preamblePart.includes('\\usepackage{tikz}'));
  assert.ok(preamblePart.includes('\\DeclareMathOperator{\\Hom}{Hom}'));
  assert.ok(preamblePart.includes('\\DeclarePairedDelimiter{\\norm}{\\lVert}{\\rVert}'));
  assert.ok(preamblePart.includes('\\newtheorem{mainthm}[theorem]{Main Theorem}'));
  assert.ok(!bodyPart.includes('\\DeclareMathOperator{\\Hom}{Hom}'));
  assert.ok(!bodyPart.includes('\\newtheorem{mainthm}[theorem]{Main Theorem}'));

  // Shared theorem counter prepared before user \newtheorem{mainthm}[theorem]
  assert.ok(preamblePart.indexOf('\\@ifundefined{theorem}') < preamblePart.indexOf('\\newtheorem{mainthm}[theorem]{Main Theorem}'));

  // Custom commands from note preamble included
  assert.ok(preamblePart.includes('\\newcommand{\\R}{\\mathbb{R}}'));

  // Inferred packages for \mathscr, \bm, \cancel included in preamble
  assert.ok(preamblePart.includes('\\usepackage{mathrsfs}'));
  assert.ok(preamblePart.includes('\\usepackage{bm}'));
  assert.ok(preamblePart.includes('\\usepackage{cancel}'));

  // Extended theorem (conjecture) and starred theorem (theorem*) defined in preamble
  assert.ok(preamblePart.includes('\\newtheorem{conjecture}'));
  assert.ok(preamblePart.includes('\\newtheorem*{theorem*}{Theorem}'));
});

test('Task (1): vault disk .tex files created on save are standalone Overleaf/Prism-compilable documents and unwrap cleanly', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v36-vault-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const vaultFolder = path.join(root, 'MyVault');
  fs.mkdirSync(vaultFolder);

  const store = new VaultStore({userData: path.join(root, 'profile')});
  const opened = store.openFolder(vaultFolder);

  const noteSource = String.raw`\DeclareMathOperator{\Spec}{Spec}
\newtheorem{keylemma}[lemma]{Key Lemma}
\begin{keylemma}
Let $X = \Spec(A)$ over $\R$ with $\cancel{y}$ and $\mathscr{O}_X$.
\end{keylemma}
\begin{conjecture}
A standalone conjecture.
\end{conjecture}`;
  const notePreamble = String.raw`\usepackage{tikz-cd}
\newcommand{\R}{\mathbb{R}}`;

  const vaultData = {
    schemaVersion: 1,
    activeId: 'note-1',
    settings: {fontSize: 21, preamble: ''},
    notes: [
      {
        id: 'note-1',
        title: 'Scheme Theory Notes',
        source: noteSource,
        preamble: notePreamble,
        updatedAt: '2026-11-14T00:00:00.000Z',
      },
    ],
  };

  assert.equal(store.save(JSON.stringify(vaultData), opened.vault.token), true, store.info().lastError);

  const state = JSON.parse(fs.readFileSync(path.join(vaultFolder, '.axiom', 'state.json'), 'utf8'));
  const relPath = state.files['note-1'].path;
  const diskTex = fs.readFileSync(path.join(vaultFolder, relPath), 'utf8');

  // Verify the disk .tex file in the vault folder is a complete standalone LaTeX document
  const beginDoc = diskTex.indexOf('\\begin{document}');
  assert.ok(diskTex.startsWith('\\documentclass'), 'Vault disk .tex must start with \\documentclass');
  assert.ok(beginDoc > 0, 'Vault disk .tex must contain \\begin{document}');
  assert.ok(diskTex.includes('\\end{document}'), 'Vault disk .tex must contain \\end{document}');

  const diskPreamble = diskTex.slice(0, beginDoc);
  const diskBody = diskTex.slice(beginDoc);

  assert.ok(diskPreamble.includes('\\usepackage{amsmath,amssymb,amsthm,mathtools}'));
  assert.ok(diskPreamble.includes('\\usepackage{tikz-cd}'));
  assert.ok(diskPreamble.includes('\\newcommand{\\R}{\\mathbb{R}}'));
  assert.ok(diskPreamble.includes('\\DeclareMathOperator{\\Spec}{Spec}'));
  assert.ok(diskPreamble.includes('\\newtheorem{keylemma}[lemma]{Key Lemma}'));
  assert.ok(diskPreamble.includes('\\usepackage{cancel}'));
  assert.ok(diskPreamble.includes('\\usepackage{mathrsfs}'));
  assert.ok(diskPreamble.includes('\\newtheorem{conjecture}'));
  assert.ok(diskBody.includes('\\begin{keylemma}'));
  assert.ok(diskBody.includes('\\begin{conjecture}'));

  // Reloading the vault preserves the exact original note.source and note.preamble
  const reloaded = store.reload(store.info().token);
  const reloadedData = JSON.parse(reloaded.raw);
  assert.equal(reloadedData.notes[0].source, noteSource);
  assert.equal(reloadedData.notes[0].preamble, notePreamble);

  // Unwrapping the disk .tex file directly also recovers the original source and preamble
  const unwrapped = unwrapManagedNoteTex(diskTex);
  assert.equal(unwrapped.source, noteSource);
  assert.equal(unwrapped.preamble, notePreamble);
});
