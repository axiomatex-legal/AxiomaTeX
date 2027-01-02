import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  instrumentNavigation,
  navigationRegions,
  pdfRunWords,
  bindNavigationWords,
  locatePDFSource,
} from '../app/src/main/assets/pdf-navigation.mjs';
import {
  createPDFSync,
  narrowSynctexLineSpan,
  installPDFTextLayerSelectionGuard,
} from '../app/src/main/assets/pdf-sync.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.resolve(__dirname, '..', 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');
const raw = String.raw;

// ============================================================================
// 96.1 — Knuth Rule (b) italic-correction & wiki-link mark relocation (Item 2)
// ============================================================================

test('96.1a: Closing marks after font commands and wiki links relocate past single-paragraph whitespace before safe inline continuations', () => {
  const cases = [
    [raw`is itself \emph{complete} in the induced metric.`, 'complete', raw`complete} \AxiomNavInternalMark{`, 'in'],
    [raw`with \textit{italicized} remarks here`, 'italicized', raw`italicized} \AxiomNavInternalMark{`, 'remarks'],
    [raw`a \textsl{slanted} (parenthetical) phrase`, 'slanted', raw`slanted} \AxiomNavInternalMark{`, '(parenthetical)'],
    [raw`some \textbf{bold} $x+y$ math`, 'bold', raw`bold} \AxiomNavInternalMark{`, '$'],
    [raw`nested \textbf{\textit{inner}} later`, 'inner', raw`inner}} \AxiomNavInternalMark{`, 'later'],
    [raw`See [[Symplectic Geometry]] for details.`, 'Symplectic Geometry', raw`[[Symplectic Geometry]] \AxiomNavInternalMark{`, 'for'],
    [raw`See [[Noether's Theorem|Noether's symmetry theorem]] for conservation.`, "Noether's symmetry theorem", raw`[[Noether's Theorem|Noether's symmetry theorem]] \AxiomNavInternalMark{`, 'for'],
    [raw`a \emph{term} % inline comment` + '\nnext', 'term', raw`term} % inline comment` + '\n' + raw`\AxiomNavInternalMark{`, 'next'],
  ];

  for (const [src, wanted, prefix, follower] of cases) {
    const nav = instrumentNavigation(src);
    const entry = nav.entries.find(e => e.expected === wanted);
    assert.ok(entry, `Expected entry "${wanted}" in: ${src}`);
    assert.equal(entry.followingFont, true, `Expected followingFont=true for "${wanted}"`);
    assert.ok(
      nav.source.includes(`${prefix}${entry.id}}{1}${follower}`),
      `Expected relocated mark before "${follower}" in:\n${nav.source}`,
    );
  }
});

test('96.1b: Unsafe boundaries (punctuation, paragraph breaks, no-space comments, block commands, embeds) never relocate closing marks', () => {
  const noRelocateCases = [
    [raw`is \emph{complete}. Next`, 'complete'],
    [raw`is \emph{complete}, next`, 'complete'],
    [raw`is \emph{complete}` + '\n\nNext paragraph', 'complete'],
    [raw`is \emph{complete}%nospacecomment` + '\nnext', 'complete'],
    [raw`\begin{itemize}\item \emph{complete} \end{itemize}`, 'complete'],
    [raw`is \emph{complete} \section{Next}`, 'complete'],
    [raw`is \emph{complete} $$x=1$$`, 'complete'],
    [raw`is \emph{complete} ![[Embedded Note]]`, 'complete'],
    [raw`See [[Symplectic Geometry]]. Next`, 'Symplectic Geometry.'],
  ];

  for (const [src, wanted] of noRelocateCases) {
    const nav = instrumentNavigation(src);
    const entry = nav.entries.find(e => e.expected === wanted);
    assert.ok(entry, `Expected entry "${wanted}" in: ${src}`);
    assert.equal(entry.followingFont, undefined, `Must NOT set followingFont for "${wanted}" in: ${src}`);
  }
});

test('96.1c: Inline math tokens are tagged inlineMath=true while display math & environments are not', () => {
  const src = raw`Inline $a+b$ and \(c+d\) plus $$e+f$$ and \begin{equation}g=h\end{equation}`;
  const nav = instrumentNavigation(src);
  const mathEntries = nav.entries.filter(e => e.kind === 'math');
  assert.equal(mathEntries.length, 4);
  assert.equal(mathEntries[0].inlineMath, true);
  assert.equal(mathEntries[1].inlineMath, true);
  assert.equal(mathEntries[2].inlineMath, undefined);
  assert.equal(mathEntries[3].inlineMath, undefined);
});

// ============================================================================
// 96.2 — bindNavigationWords & locatePDFSource (A5 links, hyphens, tall/wrapped math)
// ============================================================================

test('96.2a: Relocated wiki-link closing mark resolves idempotent boundEnd across line wrap without mutating region.end', () => {
  const words = pdfRunWords([
    {str: 'See also ', width: 45, transform: [12, 0, 0, 12, 34, 480]},
    {str: 'Noether\u2019s symmetry theorem', width: 150, transform: [12, 0, 0, 12, 235, 480]},
    {str: 'for conservation', width: 85, transform: [12, 0, 0, 12, 34, 464]},
  ], 1, (_, s) => s.length * 5);

  const origEnd = {page: 1, x: 34, y: 464};
  const region = {
    entry: {id: 1, start: 9, end: 55, kind: 'link', expected: "Noether's symmetry theorem", exact: false, endOnly: false, followingFont: true},
    start: {page: 1, x: 235, y: 480},
    end: origEnd,
  };

  // Run bindNavigationWords repeatedly (simulating paged virtual scroll re-binds)
  bindNavigationWords([region], words);
  bindNavigationWords([region], words);
  bindNavigationWords([region], words);

  assert.strictEqual(region.end, origEnd, 'region.end must remain immutable');
  assert.ok(region.boundEnd, 'region.boundEnd must be computed');
  assert.equal(region.boundEnd.page, 1);
  assert.equal(region.boundEnd.y, 480);
  assert.ok(Math.abs(region.boundEnd.x - 385) < 1, `Expected boundEnd.x near 385, got ${region.boundEnd.x}`);

  // Clicking on the link on line 1 resolves; clicking "for" on line 2 does NOT hit the link!
  const hitLink = locatePDFSource([region], {page: 1, x: 300, y: 484, text: 'symmetry', fontHeight: 12});
  assert.equal(hitLink?.start, 9);
  assert.equal(hitLink?.end, 55);
  const missNextLine = locatePDFSource([region], {page: 1, x: 40, y: 468, text: 'for', fontHeight: 12});
  assert.equal(missNextLine, null);
});

test('96.2b: Absorbed trailing punctuation after [[Link]]. resolves cleanly while keeping source range on [[Link]]', () => {
  const src = raw`Read [[Topology]].`;
  const nav = instrumentNavigation(src);
  const linkEntry = nav.entries.find(e => e.kind === 'link');
  assert.ok(linkEntry);
  assert.equal(src.slice(linkEntry.start, linkEntry.end), raw`[[Topology]]`);
  assert.equal(linkEntry.expected, 'Topology.');

  const region = {
    entry: linkEntry,
    start: {page: 1, x: 60, y: 500},
    end: {page: 1, x: 115, y: 500},
  };
  const hitDot = locatePDFSource([region], {page: 1, x: 113, y: 504, text: '.', fontHeight: 12});
  assert.equal(hitDot?.start, linkEntry.start);
  assert.equal(hitDot?.end, linkEntry.end);
});

test('96.2c: Unicode discretionary hyphen (U+2010) and cross-page running headers bind accurately', () => {
  // Unicode hyphen U+2010 across wrapped A5 line
  const hypWords = [
    {text: 'quantiza\u2010', page: 1, y: 500, left: 310, right: 385, fontHeight: 12},
    {text: 'tion', page: 1, y: 484, left: 34, right: 60, fontHeight: 12},
  ];
  const hypRegion = {
    entry: {id: 1, start: 0, end: 12, kind: 'text', expected: 'quantization', endOnly: true, exact: true},
    start: {page: 1, x: 60, y: 484},
    end: {page: 1, x: 60, y: 484},
    endOnly: true,
  };
  bindNavigationWords([hypRegion], hypWords);
  assert.equal(hypRegion.boxes?.length, 2, 'U+2010 hyphenated word must bind both halves');

  // Cross-page followingFont skips footer (y < 55) on page 1 and header on page 2
  const pageBreakWords = [
    {text: 'complete', page: 1, y: 80, left: 330, right: 385, fontHeight: 12},
    {text: '1', page: 1, y: 30, left: 205, right: 212, fontHeight: 10}, // page footer
    {text: 'Chapter', page: 2, y: 575, left: 34, right: 80, fontHeight: 10}, // running header
    {text: 'in', page: 2, y: 520, left: 34, right: 48, fontHeight: 12}, // first body word on page 2
  ];
  const fontRegion = {
    entry: {id: 2, start: 20, end: 28, kind: 'text', expected: 'complete', endOnly: true, exact: true, followingFont: true},
    start: {page: 2, x: 34, y: 520},
    end: {page: 2, x: 34, y: 520},
    endOnly: true,
  };
  bindNavigationWords([fontRegion], pageBreakWords);
  assert.equal(fontRegion.boxes?.length, 1);
  assert.equal(fontRegion.boxes[0].text, 'complete');
  assert.equal(fontRegion.boxes[0].page, 1);
});

test('96.2d: Wrapped A5 inline math clips horizontally on both lines; tall display math resolves limits without bleeding into prose or sibling equations', () => {
  // Wrapped A5 inline math: starts mid-line 1 (x=257, y=463.6), ends early line 2 (x=77, y=447.6)
  const wrappedInline = {
    entry: {id: 1, start: 50, end: 100, kind: 'math', inlineMath: true, expected: '', endOnly: false, exact: false},
    start: {page: 1, x: 257, y: 463.6},
    end: {page: 1, x: 77, y: 447.6},
  };
  // Prose BEFORE inline math on line 1 (x=100, y=463.6) must NOT match!
  assert.equal(locatePDFSource([wrappedInline], {page: 1, x: 100, y: 466, text: 'before', fontHeight: 12}), null);
  // Tall \sum INSIDE inline math on line 1 (x=327, y=471.6) MUST match!
  assert.equal(locatePDFSource([wrappedInline], {page: 1, x: 327, y: 471.6, text: '∑', fontHeight: 12})?.start, 50);
  // Math continuation on line 2 (x=55, y=447.6) MUST match!
  assert.equal(locatePDFSource([wrappedInline], {page: 1, x: 55, y: 450, text: 'q', fontHeight: 12})?.start, 50);
  // Prose AFTER inline math on line 2 (x=180, y=447.6) must NOT match!
  assert.equal(locatePDFSource([wrappedInline], {page: 1, x: 180, y: 450, text: 'after', fontHeight: 12}), null);

  // Tall display equation with prose above (y=447.6), sibling display equation below (y=340), and prose below (y=300)
  const proseAbove = {
    entry: {id: 10, start: 0, end: 5, kind: 'text', expected: 'above', endOnly: true, exact: true},
    start: {page: 1, x: 80, y: 447.6},
    end: {page: 1, x: 80, y: 447.6},
    endOnly: true,
  };
  const disp1 = {
    entry: {id: 11, start: 110, end: 170, kind: 'math', expected: '', endOnly: false, exact: false},
    start: {page: 1, x: 141, y: 392.9},
    end: {page: 1, x: 278.5, y: 392.9},
  };
  const disp2 = {
    entry: {id: 12, start: 180, end: 230, kind: 'math', expected: '', endOnly: false, exact: false},
    start: {page: 1, x: 168, y: 340},
    end: {page: 1, x: 251, y: 340},
  };
  const proseBelow = {
    entry: {id: 13, start: 240, end: 245, kind: 'text', expected: 'below', endOnly: true, exact: true},
    start: {page: 1, x: 80, y: 300},
    end: {page: 1, x: 80, y: 300},
    endOnly: true,
  };
  const words = [
    {text: 'above', page: 1, y: 447.6, left: 34, right: 80, fontHeight: 12},
    {text: 'below', page: 1, y: 300, left: 34, right: 80, fontHeight: 12},
  ];
  bindNavigationWords([proseAbove, disp1, disp2, proseBelow], words);

  assert.ok(disp1.mathBounds && disp2.mathBounds);
  assert.ok(disp1.mathBounds.topY <= 443.6, 'disp1 topY must stay below proseAbove');
  assert.ok(disp1.mathBounds.bottomY >= disp2.mathBounds.topY - 0.1, 'Adjacent display equations must not overlap');

  // Clicking tall \int (y=409.2) and lower limit t_1 (y=381.0, small script fontHeight=6) MUST hit disp1!
  assert.equal(locatePDFSource([proseAbove, disp1, disp2, proseBelow], {page: 1, x: 177, y: 409.2, text: '∫', fontHeight: 12})?.start, 110);
  assert.equal(locatePDFSource([proseAbove, disp1, disp2, proseBelow], {page: 1, x: 186, y: 381.0, text: '1', fontHeight: 6})?.start, 110);
  // Clicking disp2 baseline hits disp2, NOT disp1
  assert.equal(locatePDFSource([proseAbove, disp1, disp2, proseBelow], {page: 1, x: 200, y: 342, text: 'L', fontHeight: 12})?.start, 180);
});

// ============================================================================
// 96.3 — pdf-sync.mjs: narrowSynctexLineSpan, textarea focus trap, captureSelectionAsync, endOfContent guard
// ============================================================================

test('96.3a: narrowSynctexLineSpan narrows unique prose matches while skipping LaTeX commands, comments, and ambiguous repeats', () => {
  const mkSpan = line => ({start: 10, end: 10 + line.length, source: '0123456789' + line + '\nmore', exact: false, kind: 'synctex'});

  // Unique prose word inside \section{...}
  const s1 = mkSpan(raw`\section{Classical Dynamics}`);
  const r1 = narrowSynctexLineSpan(s1, 'Dynamics');
  assert.equal(r1.exact, true);
  assert.equal(r1.source.slice(r1.start, r1.end), 'Dynamics');

  // Prose word matching a command name (\section) must skip \section and match the prose word
  const s2 = mkSpan(raw`\section{The section}`);
  const r2 = narrowSynctexLineSpan(s2, 'section');
  assert.equal(r2.exact, true);
  assert.equal(r2.source.slice(r2.start, r2.end), 'section');
  assert.equal(r2.start, 10 + raw`\section{The `.length);

  // Repeated word on the same line must fall back safely to full line
  const s3 = mkSpan('The map f and another map g');
  const r3 = narrowSynctexLineSpan(s3, 'map');
  assert.equal(r3.start, s3.start);
  assert.equal(r3.end, s3.end);
  assert.equal(r3.exact, false);

  // Whole-word wins over substring ("map" vs "maps")
  const s4 = mkSpan('The map f maps x to y');
  const r4 = narrowSynctexLineSpan(s4, 'map');
  assert.equal(r4.exact, true);
  assert.equal(r4.source.slice(r4.start, r4.end), 'map');

  // Comment text is never matched
  const s5 = mkSpan('Ordinary text % hiddenWord');
  const r5 = narrowSynctexLineSpan(s5, 'hiddenWord');
  assert.equal(r5.start, s5.start);
  assert.equal(r5.end, s5.end);

  // Curly quote & Unicode hyphen normalization preserves exact source offsets
  const s6 = mkSpan("See Noether's symmetry-group result.");
  const r6 = narrowSynctexLineSpan(s6, 'Noether\u2019s symmetry\u2010group');
  assert.equal(r6.exact, true);
  assert.equal(r6.source.slice(r6.start, r6.end), "Noether's symmetry-group");

  // Empty or 1-char candidate falls back cleanly to full line
  assert.equal(narrowSynctexLineSpan(s1, '').start, s1.start);
  assert.equal(narrowSynctexLineSpan(s1, 'a').start, s1.start);
});

function makeSyncMockEnv() {
  const listeners = new Map();
  const makeNode = (nodeName, parent = null) => {
    const nodeListeners = new Map();
    const classes = new Set();
    const node = {
      nodeName,
      nodeType: nodeName === '#text' ? 3 : 1,
      parentNode: parent,
      childNodes: [],
      textContent: '',
      className: '',
      style: {},
      _rect: {left: 100, top: 200, right: 500, bottom: 800, width: 400, height: 600},
      classList: {
        add(...xs) { xs.forEach(x => classes.add(x)); node.className = [...classes].join(' '); },
        remove(...xs) { xs.forEach(x => classes.delete(x)); node.className = [...classes].join(' '); },
        contains(x) { return classes.has(x); },
      },
      setAttribute() {},
      getBoundingClientRect() { return node._rect; },
      contains(target) {
        let cur = target;
        while (cur) { if (cur === node) return true; cur = cur.parentNode; }
        return false;
      },
      append(...children) {
        for (const c of children) {
          if (c.parentNode) c.parentNode.childNodes = c.parentNode.childNodes.filter(x => x !== c);
          c.parentNode = node;
          node.childNodes.push(c);
        }
      },
      insertBefore(newNode, refNode) {
        if (newNode.parentNode) newNode.parentNode.childNodes = newNode.parentNode.childNodes.filter(x => x !== newNode);
        newNode.parentNode = node;
        const idx = node.childNodes.indexOf(refNode);
        if (idx >= 0) node.childNodes.splice(idx, 0, newNode);
        else node.childNodes.push(newNode);
        return newNode;
      },
      get lastChild() { return node.childNodes[node.childNodes.length - 1] || null; },
      get nextSibling() {
        if (!node.parentNode) return null;
        const idx = node.parentNode.childNodes.indexOf(node);
        return idx >= 0 ? node.parentNode.childNodes[idx + 1] || null : null;
      },
      replaceChildren(...children) {
        for (const c of node.childNodes) c.parentNode = null;
        node.childNodes = [];
        node.append(...children);
      },
      remove() {
        if (node.parentNode) {
          node.parentNode.childNodes = node.parentNode.childNodes.filter(x => x !== node);
          node.parentNode = null;
        }
      },
      querySelector(sel) {
        if (sel === '.endOfContent') return node.childNodes.find(c => c.classList?.contains('endOfContent')) || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'span') return node.childNodes.filter(c => c.nodeName === 'SPAN');
        return [];
      },
      addEventListener(type, fn) {
        const list = nodeListeners.get(type) || [];
        list.push(fn);
        nodeListeners.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = nodeListeners.get(type) || [];
        nodeListeners.set(type, list.filter(x => x !== fn));
      },
      dispatch(type, ev = {}) {
        for (const fn of [...(nodeListeners.get(type) || [])]) fn({type, target: node, ...ev});
      },
    };
    return node;
  };

  let activeSelection = null;
  const winListeners = new Map();
  const win = {
    addEventListener(type, fn) { const l = winListeners.get(type) || []; l.push(fn); winListeners.set(type, l); },
    removeEventListener(type, fn) { const l = winListeners.get(type) || []; winListeners.set(type, l.filter(x => x !== fn)); },
    dispatch(type, ev = {}) { for (const fn of [...(winListeners.get(type) || [])]) fn({type, ...ev}); },
  };
  const doc = {
    defaultView: win,
    activeElement: null,
    head: {append() {}},
    querySelector: () => ({}),
    createElement(tag) {
      if (tag === 'canvas') return {getContext: () => ({font: '', measureText: s => ({width: String(s).length * 6})})};
      const el = makeNode(tag.toUpperCase());
      el.ownerDocument = doc;
      return el;
    },
    createElementNS(_ns, tag) { const el = makeNode(tag.toUpperCase()); el.ownerDocument = doc; return el; },
    createTreeWalker(root) {
      const nodes = [];
      const walk = n => { if (n.nodeType === 3) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
      walk(root);
      let idx = 0;
      return {nextNode: () => nodes[idx++] || null};
    },
    getSelection: () => activeSelection,
    addEventListener(type, fn) { const l = listeners.get(type) || []; l.push(fn); listeners.set(type, l); },
    dispatchDoc(type, ev = {}) { for (const fn of [...(listeners.get(type) || [])]) fn({type, ...ev}); },
  };
  const setSelection = sel => { activeSelection = sel; };
  return {doc, win, makeNode, setSelection};
}

test('96.3b: Explicit captureSelection reads active PDF selection even when paired Source <textarea> is activeElement, while passive selectionchange ignores textarea focus', () => {
  const {doc, makeNode, setSelection} = makeSyncMockEnv();
  const container = makeNode('DIV'); container.ownerDocument = doc;
  const wrapper = makeNode('DIV'); wrapper.ownerDocument = doc;
  const textLayer = makeNode('DIV'); textLayer.ownerDocument = doc;
  const span = makeNode('SPAN'); span.ownerDocument = doc;
  const textNode = makeNode('#text'); textNode.textContent = 'alpha beta';
  span.append(textNode);
  textLayer.append(span);
  wrapper.append(textLayer);
  container.append(wrapper);

  const textarea = makeNode('TEXTAREA'); textarea.ownerDocument = doc;
  doc.activeElement = textarea;

  const source = 'alpha beta';
  const nav = {
    source,
    entries: [
      {id: 0, start: 0, end: 5, kind: 'text', expected: 'alpha', exact: true, endOnly: true},
      {id: 1, start: 6, end: 10, kind: 'text', expected: 'beta', exact: true, endOnly: true},
    ],
    positions: [
      {id: 0, edge: 1, page: 1, x: 64, y: 500},
      {id: 1, edge: 1, page: 1, x: 94, y: 500},
    ],
  };

  const sync = createPDFSync({container, getSource: () => source, getNoteId: () => 'n1'});
  sync.setNavigation(nav, '', 'n1');
  sync.registerPage({
    wrapper,
    textLayer,
    textDivs: [span],
    content: {items: [{str: 'alpha beta', width: 60, height: 12, transform: [12, 0, 0, 12, 34, 500], fontName: 'f1'}], styles: {f1: {fontFamily: 'serif'}}},
    viewport: {width: 400, height: 600, scale: 1, viewBox: [0, 0, 400, 600], convertToPdfPoint: (x, y) => [x, 600 - y], convertToViewportPoint: (x, y) => [x, 600 - y]},
    pageNumber: 1,
  });

  // Set DOM selection strictly inside PDF span for "beta" (offsets 6..10) while Source textarea holds focus!
  const mockRange = {
    collapsed: false,
    startContainer: textNode,
    startOffset: 6,
    endContainer: textNode,
    endOffset: 10,
    intersectsNode: n => n === span || n === textNode,
    comparePoint: () => 0,
    toString: () => 'beta',
  };
  setSelection({rangeCount: 1, getRangeAt: () => mockRange});

  // Passive selectionchange while textarea is focused must NOT thrash
  doc.dispatchDoc('selectionchange', {target: doc});
  // Explicit captureSelection() MUST read the live PDF selection despite textarea being activeElement!
  const hit = sync.captureSelection();
  assert.ok(hit, 'captureSelection() must resolve active PDF selection even when paired Source textarea has focus');
  assert.equal(hit.start, 6);
  assert.equal(hit.end, 10);
  sync.destroy();
});

test('96.3c: TeXyoN captureSelectionAsync resolves single-word narrowing, multi-line ranges, and rejects non-main.tex subfiles', async () => {
  const {doc, makeNode, setSelection} = makeSyncMockEnv();
  const container = makeNode('DIV'); container.ownerDocument = doc;
  const wrapper = makeNode('DIV'); wrapper.ownerDocument = doc;
  wrapper._rect = {left: 100, top: 200, right: 500, bottom: 800, width: 400, height: 600};
  const textLayer = makeNode('DIV'); textLayer.ownerDocument = doc;
  const span = makeNode('SPAN'); span.ownerDocument = doc;
  const textNode = makeNode('#text'); textNode.textContent = 'uniqueWordAlpha';
  span.append(textNode); textLayer.append(span); wrapper.append(textLayer); container.append(wrapper);

  const source = 'Line one alpha\nLine two uniqueWordAlpha tail\nLine three closing';
  const errors = [];
  let hitsToReturn = [{path: 'main.tex', line: 12}];
  const calls = [];
  const nav = {
    source,
    entries: [],
    diagnostics: {
      source,
      lines: {
        11: {kind: 'source', line: 1},
        12: {kind: 'source', line: 2},
        13: {kind: 'source', line: 3},
      },
    },
    synctex: {
      async backwardSearch(pageIndex, hBp, vBp) {
        calls.push({pageIndex, hBp, vBp});
        return hitsToReturn.shift() || {path: 'main.tex', line: 12};
      },
    },
  };

  const sync = createPDFSync({container, getSource: () => source, getNoteId: () => 'n1', onUnavailable: m => errors.push(m)});
  sync.setNavigation(nav, '', 'n1');
  sync.registerPage({
    wrapper,
    textLayer,
    textDivs: [span],
    content: null,
    viewport: {width: 400, height: 600, scale: 1, viewBox: [0, 0, 400, 600], convertToPdfPoint: (x, y) => [x, 600 - y], convertToViewportPoint: (x, y) => [x, 600 - y]},
    pageNumber: 1,
  });

  // 1. Single-word selection in TeXyoN narrows accurately to uniqueWordAlpha
  setSelection({
    rangeCount: 1,
    getRangeAt: () => ({
      collapsed: false,
      startContainer: textNode,
      endContainer: textNode,
      getClientRects: () => [{left: 160, top: 294, width: 80, height: 12}],
      toString: () => 'uniqueWordAlpha',
    }),
  });
  const single = await sync.captureSelectionAsync();
  assert.ok(single);
  assert.equal(source.slice(single.start, single.end), 'uniqueWordAlpha');
  assert.equal(single.exact, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pageIndex, 0);
  assert.ok(Math.abs(calls[0].hBp - 100) < 1 && Math.abs(calls[0].vBp - 100) < 1);

  // 2. Multi-line selection combines line 2 and line 3 cleanly
  hitsToReturn = [{path: 'main.tex', line: 12}, {path: 'main.tex', line: 13}];
  setSelection({
    rangeCount: 1,
    getRangeAt: () => ({
      collapsed: false,
      startContainer: textNode,
      endContainer: textNode,
      getClientRects: () => [
        {left: 160, top: 294, width: 80, height: 12},
        {left: 120, top: 320, width: 90, height: 12},
      ],
      toString: () => 'uniqueWordAlpha tail\nLine three',
    }),
  });
  const multi = await sync.captureSelectionAsync();
  assert.ok(multi);
  assert.equal(source.slice(multi.start, multi.end), 'Line two uniqueWordAlpha tail\nLine three closing');
  assert.equal(multi.exact, false);

  // 3. Non-main.tex subfile hit is rejected cleanly without mis-mapping
  hitsToReturn = [{path: 'chapters/sub.tex', line: 5}];
  setSelection({
    rangeCount: 1,
    getRangeAt: () => ({
      collapsed: false,
      startContainer: textNode,
      endContainer: textNode,
      getClientRects: () => [{left: 160, top: 294, width: 80, height: 12}],
      toString: () => 'subfile text',
    }),
  });
  const sub = await sync.captureSelectionAsync();
  assert.equal(sub, null);
  assert.ok(errors.some(m => /chapters\/sub\.tex/.test(m)));

  // 4. TeXyoN selection snapshotted on selectionchange survives focus moving to paired Source <textarea>
  hitsToReturn = [{path: 'main.tex', line: 12}];
  setSelection({
    rangeCount: 1,
    getRangeAt: () => ({
      collapsed: false,
      startContainer: textNode,
      endContainer: textNode,
      getClientRects: () => [{left: 160, top: 294, width: 80, height: 12}],
      toString: () => 'uniqueWordAlpha',
    }),
  });
  doc.dispatchDoc('selectionchange', {type: 'selectionchange', target: doc});
  // Now move DOM selection away into an external <textarea>
  const ta = makeNode('TEXTAREA');
  doc.activeElement = ta;
  setSelection({rangeCount: 0, getRangeAt: () => null});
  const afterFocus = await sync.captureSelectionAsync();
  assert.ok(afterFocus);
  assert.equal(source.slice(afterFocus.start, afterFocus.end), 'uniqueWordAlpha');
  sync.destroy();
});

test('96.3d: installPDFTextLayerSelectionGuard anchors margin drags on nearest row boundary without DOM reordering and survives TeXyoN TextLayer re-hydration', () => {
  const {doc, win, makeNode, setSelection} = makeSyncMockEnv();
  const textLayer = makeNode('DIV'); textLayer.ownerDocument = doc;
  const span1 = makeNode('SPAN'); span1.ownerDocument = doc; span1.textContent = 'Line one';
  const t1 = {nodeType: 3, nodeValue: 'Line one', parentNode: span1, isConnected: true};
  span1.childNodes.push(t1);
  span1._rect = {left: 100, top: 100, right: 200, bottom: 114, width: 100, height: 14};
  const span2 = makeNode('SPAN'); span2.ownerDocument = doc; span2.textContent = 'tokenBeta5';
  const t2 = {nodeType: 3, nodeValue: 'tokenBeta5', parentNode: span2, isConnected: true};
  span2.childNodes.push(t2);
  span2._rect = {left: 100, top: 130, right: 220, bottom: 144, width: 120, height: 14};
  textLayer.append(span1, span2);

  const selOps = [];
  setSelection({
    collapse: (node, offset) => selOps.push({op: 'collapse', node, offset}),
    setBaseAndExtent: (aNode, aOff, fNode, fOff) => selOps.push({op: 'extend', aNode, aOff, fNode, fOff}),
  });
  doc.caretPositionFromPoint = (x, y) => (x >= 100 && y >= 130 && y <= 144 ? {offsetNode: t2, offset: 10} : null);

  const eoc = installPDFTextLayerSelectionGuard(textLayer);
  assert.ok(eoc);
  assert.equal(textLayer.lastChild, eoc);

  // 1. Left-margin mousedown (4px left of span2 directly on textLayer) anchors at (t2, 0) & extends on mousemove without moving eoc
  let prevented = false;
  textLayer.dispatch('mousedown', {button: 0, shiftKey: false, target: textLayer, clientX: 96, clientY: 137, preventDefault: () => { prevented = true; }});
  assert.equal(prevented, true);
  assert.equal(textLayer.lastChild, eoc, 'endOfContent must NOT be reordered in DOM during margin drag');
  assert.deepEqual(selOps[0], {op: 'collapse', node: t2, offset: 0});

  win.dispatch('mousemove', {clientX: 215, clientY: 137, buttons: 1});
  assert.deepEqual(selOps[1], {op: 'extend', aNode: t2, aOff: 0, fNode: t2, fOff: 10});
  win.dispatch('mouseup');
  win.dispatch('mousemove', {clientX: 150, clientY: 137, buttons: 1});
  assert.equal(selOps.length, 2, 'mousemove listener must detach cleanly after mouseup');

  // 2. Right-margin mousedown (right of span2) anchors at end of t2 (offset 10)
  textLayer.dispatch('mousedown', {button: 0, shiftKey: false, target: textLayer, clientX: 230, clientY: 137, preventDefault: () => {}});
  assert.deepEqual(selOps[2], {op: 'collapse', node: t2, offset: 10});
  win.dispatch('mouseup');

  // 3. Normal span mousedown activates endOfContent.active and clears it on mouseup
  let spanPrevented = false;
  textLayer.dispatch('mousedown', {button: 0, shiftKey: false, target: span2, clientX: 120, clientY: 137, preventDefault: () => { spanPrevented = true; }});
  assert.equal(spanPrevented, false, 'Normal span drags must stay 100% native');
  assert.equal(eoc.classList.contains('active'), true);
  win.dispatch('mouseup');
  assert.equal(eoc.classList.contains('active'), false);
  assert.equal(textLayer.lastChild, eoc);

  // 4. Simulate TeXyoN clearTextLayer -> replaceChildren() + re-hydration on the same textLayer element
  textLayer.replaceChildren(span1, span2);
  assert.equal(textLayer.querySelector('.endOfContent'), null);
  const reattached = installPDFTextLayerSelectionGuard(textLayer);
  assert.strictEqual(reattached, eoc, 'Re-installing on reused textLayer re-attaches existing endOfContent without duplicating listeners');
  assert.equal(textLayer.lastChild, eoc);
});

// ============================================================================
// 96.4 — Source wiring contracts across app.mjs, workspace.mjs, beamer-preview.mjs, CSS & renderers
// ============================================================================

test('96.4: app.mjs, workspace.mjs, beamer-preview.mjs, CSS and all 4 TextLayer renderers wire async PDF sync, centered Source reveal, lastEditMode, and endOfContent guard', () => {
  const appSrc = readAsset('app.mjs');
  const wsSrc = readAsset('workspace.mjs');
  const beamerSrc = readAsset('beamer-preview.mjs');
  const pagedSrc = readAsset('paged-pdf-preview.mjs');
  const texyonSrc = readAsset('texyon-live-preview.mjs');
  const typesetterSrc = readAsset('typesetter.mjs');
  const navCss = readAsset('pdf-navigation.css');

  // Async getPDFSelection awaiting ensureNavigationNow + captureSelectionAsync
  assert.match(appSrc, /getPDFSelection:async\(\)=>\{[\s\S]*?await ensureNavigationNow\(\);[\s\S]*?await pdfSync\.captureSelectionAsync\(\);/);
  assert.match(wsSrc, /const selection=await from\.controller\.getPDFSelection\?\.\(\);/);
  assert.match(wsSrc, /!panes\.includes\(to\)\|\|to\.state\.minimized\|\|to\.controller\?\.getSyncIdentity\?\.\(\)\?\.role!=='editor'/);
  assert.match(beamerSrc, /getPDFSelection:async\(\)=>\{[\s\S]*?await session\.ensureNavigationNow\(\);[\s\S]*?await pdfSync\.captureSelectionAsync\(\);/);

  // Centered Source reveal + preventScroll focus + syntax refresh + lastEditMode
  assert.match(appSrc, /let lastEditMode=initialMode==='source'\?'source':defaultEditMode\(\);/);
  assert.match(appSrc, /if\(next==='live'\|\|next==='source'\)lastEditMode=next;/);
  assert.match(appSrc, /setMode\(lastEditMode\);showSourceSelection\(detail\);/);
  assert.match(appSrc, /el\.focus\(\{preventScroll:true\}\);el\.setSelectionRange\(range\.start,range\.end\);/);
  assert.match(appSrc, /if\(mode==='source'\)\{gutters\?\.revealOffset\?\.\(selection\.start,\{center:true\}\);sourceSyntax\?\.refresh\?\.\(\);\}/);

  // endOfContent CSS & all 4 preview TextLayer renderers
  assert.match(navCss, /\.pdf-text-layer \.endOfContent\{/);
  assert.match(navCss, /\.pdf-text-layer \.endOfContent\.active\{top:0;\}/);
  assert.match(pagedSrc, /installPDFTextLayerSelectionGuard\(textLayer\)/);
  assert.match(texyonSrc, /installPDFTextLayerSelectionGuard\(record\.textLayer\)/);
  assert.match(typesetterSrc, /installPDFTextLayerSelectionGuard\(textContainer\)/);
  assert.match(beamerSrc, /installPDFTextLayerSelectionGuard\(text\)/);
});
