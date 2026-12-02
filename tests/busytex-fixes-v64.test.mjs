import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {
  NAVIGATION_PREAMBLE,
  XELATEX_NAVIGATION_PREAMBLE,
  LUALATEX_NAVIGATION_PREAMBLE,
  navigationPreambleFor,
  parseNavigationPositions,
  parseNavigationPageAnchors,
} from '../app/src/main/assets/pdf-navigation.mjs';
import {createPDFSync} from '../app/src/main/assets/pdf-sync.mjs';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
import {scanLatex, extractLatexContext, maskLatexDeclarations} from '../app/src/main/assets/core.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {sanitizePreambleForPdflatexFragments} from '../app/src/main/assets/compiler-config.mjs';
import {PDF_FONTS, pdfFontPreamble} from '../app/src/main/assets/font-catalog.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');
const {formatManagedNoteTex, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');

const SP_PER_BP = (72.27 * 65536) / 72;
const bpToSp = bp => Math.round(bp * SP_PER_BP);

function createMiniDom() {
  class MiniElement {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = doc;
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.classList = {
        _set: new Set(),
        add(...names) { for (const n of names) this._set.add(n); },
        contains(n) { return this._set.has(n); },
      };
      this._rect = {left: 0, top: 0, width: 600, height: 842};
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentNode) n.parentNode.children = n.parentNode.children.filter(c => c !== n);
        n.parentNode = this;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      }
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    getBoundingClientRect() { return this._rect; }
    contains(node) {
      let cur = node;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = el => {
        for (const c of el.children) {
          if (sel === 'polygon' && c.tagName === 'POLYGON') out.push(c);
          else if (sel === 'span' && c.tagName === 'SPAN') out.push(c);
          else if (sel === '.pdf-sync-overlay' && c.classList.contains('pdf-sync-overlay')) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener() {}
    removeEventListener() {}
  }

  const doc = {
    head: null,
    activeElement: null,
    createElement(tag) {
      const el = new MiniElement(tag, doc);
      if (tag === 'canvas') {
        el.getContext = () => ({ font: '', measureText: text => ({ width: String(text).length * 6 }) });
      }
      return el;
    },
    createElementNS(_ns, tag) { return new MiniElement(tag, doc); },
    querySelector() { return true; },
    addEventListener() {},
    removeEventListener() {},
    getSelection() { return null; },
  };
  doc.head = new MiniElement('head', doc);
  return {doc, container: new MiniElement('div', doc)};
}

// ============================================================================
// 64.1 — Bug 1: XeLaTeX navigation preamble, page anchors & idempotent Y sync
// ============================================================================

test('64.1: XeLaTeX navigation preamble emits zero-ink page anchor and pdf-sync normalizes Y idempotently under zoom', async () => {
  // PDFLaTeX & LuaLaTeX preambles remain untouched; XeLaTeX emits shipout/background anchor
  assert.equal(navigationPreambleFor('pdflatex'), NAVIGATION_PREAMBLE);
  assert.doesNotMatch(NAVIGATION_PREAMBLE, /shipout\/background/);
  assert.equal(navigationPreambleFor('lualatex'), LUALATEX_NAVIGATION_PREAMBLE);
  assert.equal(navigationPreambleFor('xelatex'), XELATEX_NAVIGATION_PREAMBLE);
  assert.match(XELATEX_NAVIGATION_PREAMBLE, /\\AddToHook\{shipout\/background\}\[axiomatex-nav\]/);
  assert.match(XELATEX_NAVIGATION_PREAMBLE, /\\pdfsavepos/);
  assert.equal(navigationPreambleFor('texyon'), '');

  // parseNavigationPositions ignores P,... lines while parseNavigationPageAnchors extracts them
  const axmap = [
    `P,1,0,${bpToSp(774.14)}`,
    `0,1,1,${bpToSp(150)},${bpToSp(636.39)}`, // raw Y shifted down by 67.75 bp vs actual 704.14 bp
    `1,0,1,${bpToSp(90)},${bpToSp(580.00)}`,  // math span start (non-endOnly)
    `1,1,1,${bpToSp(220)},${bpToSp(580.00)}`, // math span end
    `P,2,0,${bpToSp(774.14)}`,
    `2,1,2,${bpToSp(160)},${bpToSp(492.25)}`, // page 2 raw Y shifted down by 67.75 bp vs actual 560.00 bp
  ].join('\n');

  const positions = parseNavigationPositions(axmap);
  assert.equal(positions.length, 4, 'parseNavigationPositions must ignore P,... anchor rows');
  const anchors = parseNavigationPageAnchors(axmap);
  assert.equal(anchors.size, 2);
  assert.ok(Math.abs(anchors.get(1).y - 774.14) < 0.02);
  assert.ok(Math.abs(anchors.get(2).y - 774.14) < 0.02);

  // PDFLaTeX/LuaLaTeX outputs (no P,... lines) yield empty anchor map
  assert.equal(parseNavigationPageAnchors(`0,1,1,${bpToSp(150)},${bpToSp(704.14)}\n`).size, 0);

  // Full createPDFSync test under zoomed viewport (scale=1.5, viewBox height = 841.89 bp)
  const source = 'Hello TARGETWORD and $E=mc^2$ next PAGETWO';
  const targetStart = source.indexOf('TARGETWORD');
  const mathStart = source.indexOf('$E=mc^2$');
  const p2Start = source.indexOf('PAGETWO');

  const {doc, container} = createMiniDom();
  const wrapper1 = doc.createElement('div');
  const textLayer1 = doc.createElement('div');
  wrapper1.append(textLayer1);
  container.append(wrapper1);

  const wrapper2 = doc.createElement('div');
  const textLayer2 = doc.createElement('div');
  wrapper2.append(textLayer2);
  container.append(wrapper2);

  const makeViewport = (scale = 1.5, pdfH = 841.89) => ({
    scale,
    width: 595.28 * scale,
    height: pdfH * scale,
    viewBox: [0, 0, 595.28, pdfH],
    convertToViewportPoint: (x, y) => [x * scale, (pdfH - y) * scale],
    convertToPdfPoint: (vx, vy) => [vx / scale, pdfH - vy / scale],
  });

  const sync = createPDFSync({container, getSource: () => source, getNoteId: () => 'n1'});
  const navPayload = {
    source,
    positions: axmap,
    entries: [
      {id: 0, start: targetStart, end: targetStart + 10, kind: 'text', expected: 'TARGETWORD', endOnly: true, exact: true},
      {id: 1, start: mathStart, end: mathStart + 8, kind: 'math', expected: 'E=mc2', endOnly: false, exact: true},
      {id: 2, start: p2Start, end: p2Start + 7, kind: 'text', expected: 'PAGETWO', endOnly: true, exact: true},
    ],
  };

  sync.setNavigation(navPayload, '', 'n1');
  const content1 = {
    items: [
      {str: 'TARGETWORD', width: 60, height: 12, transform: [12, 0, 0, 12, 90, 704.14], fontName: 'f1'},
      {str: 'E=mc2', width: 100, height: 12, transform: [12, 0, 0, 12, 100, 647.75], fontName: 'f1'},
    ],
    styles: {f1: {fontFamily: 'serif'}},
  };
  const content2 = {
    items: [
      {str: 'PAGETWO', width: 60, height: 12, transform: [12, 0, 0, 12, 100, 560.00], fontName: 'f1'},
    ],
    styles: {f1: {fontFamily: 'serif'}},
  };

  // Register zoomed page 1 (scale 1.5) and re-register again at scale 2.0 to verify idempotency!
  sync.registerPage({wrapper: wrapper1, textLayer: textLayer1, content: content1, viewport: makeViewport(1.5), pageNumber: 1}, {defer: false});
  sync.registerPage({wrapper: wrapper1, textLayer: textLayer1, content: content1, viewport: makeViewport(2.0), pageNumber: 1}, {defer: false});
  sync.updatePageViewport(1, makeViewport(1.75));
  sync.registerPage({wrapper: wrapper2, textLayer: textLayer2, content: content2, viewport: makeViewport(1.5), pageNumber: 2}, {defer: false});

  // Forward search on page 1 prose word (endOnly) -> must highlight!
  const hit1 = await sync.highlightSourceRange({start: targetStart, end: targetStart + 10, source});
  assert.ok(hit1 && hit1.count >= 1, 'XeLaTeX prose word forward search must bind after anchor normalization');

  // Forward search on page 1 math block (non-endOnly) -> must highlight!
  const hitMath = await sync.highlightSourceRange({start: mathStart, end: mathStart + 8, source});
  assert.ok(hitMath && hitMath.count >= 1, 'XeLaTeX math region forward search must bind after anchor normalization');

  // Forward search on page 2 prose word -> must highlight!
  const hit2 = await sync.highlightSourceRange({start: p2Start, end: p2Start + 7, source});
  assert.ok(hit2 && hit2.count >= 1, 'XeLaTeX page 2 prose word forward search must bind');

  // Backward search (PDF double-click) on page 1 TARGETWORD (y=704.14 bp, x=115 bp)
  const vp1 = makeViewport(1.75);
  wrapper1._rect = {left: 0, top: 0, width: vp1.width, height: vp1.height};
  const [clickX, clickY] = vp1.convertToViewportPoint(115, 707);
  const backHit = sync.resolveDoubleClick({clientX: clickX, clientY: clickY, target: textLayer1, preventDefault() {}}, {textLayer: textLayer1, pageNumber: 1});
  assert.ok(backHit, 'XeLaTeX PDF double-click backward search must resolve');
  assert.equal(backHit.start, targetStart);
  assert.equal(backHit.end, targetStart + 10);

  // preservePages=true re-applies anchors cleanly without losing page registry
  sync.setNavigation(navPayload, '', 'n1', {preservePages: true});
  const hitAfterPreserve = await sync.highlightSourceRange({start: targetStart, end: targetStart + 10, source});
  assert.ok(hitAfterPreserve && hitAfterPreserve.count >= 1, 'preservePages=true must re-apply XeLaTeX page anchors');

  sync.destroy();
});

// ============================================================================
// 64.2 — Bug 2: Render-mode Beamer guards TL 2020 beamerTexResources to PDFLaTeX
// ============================================================================

test('64.2: app.mjs restricts TL 2020 beamerTexResources to pdflatex while keeping Presentations & Research Preview intact', () => {
  const appSrc = read('app', 'src', 'main', 'assets', 'app.mjs');
  assert.match(
    appSrc,
    /const renderResources=isRender&&compiler==='pdflatex'&&parseBeamerDeck\(compileTargetSource\)\.isBeamer\?await beamerTexResources\(\):\[\];/,
    'Render-mode beamerTexResources must only load for PDFLaTeX so TL 2020 does not shadow BusyTeX TL 2026 Beamer',
  );
  // Presentation mode and Research Preview always compile with PDFLaTeX and keep their Beamer resources intact.
  const beamerTsSrc = read('app', 'src', 'main', 'assets', 'beamer-typesetter.mjs');
  const researchSrc = read('app', 'src', 'main', 'assets', 'research-preview.mjs');
  assert.match(beamerTsSrc, /beamerTexResources/);
  assert.match(researchSrc, /parseBeamerDeck\(note\.source\)\.isBeamer\?await beamerTexResources\(\):\[\]/);
});

// ============================================================================
// 64.3 — Bug 3a: LuaHBTeX runtime & syntax errors in tex-error.mjs
// ============================================================================

test('64.3: compilerError extracts LuaHBTeX runtime & syntax error lines while keeping PDFLaTeX/XeLaTeX/TeXyoN intact', () => {
  const luaRuntimeLog = [
    'This is LuaHBTeX, Version 1.24.0',
    '(./main.tex',
    'luaotfload | init : Loading fontloader "fontloader-2023-12-28.lua" from kpse-resolved path "/texlive/fontloader-2023-12-28.lua".',
    '[\\directlua]:1: INTENTIONALLUABOOM',
    'stack traceback:',
    '\t[C]: in function \'error\'',
    '\t[\\directlua]:1: in main chunk.',
    'l.4 \\directlua{ error("INTENTIONALLUABOOM") }',
    '!  ==> Fatal error occurred, no output PDF file produced!',
  ].join('\n');
  const r1 = compilerError(luaRuntimeLog);
  assert.equal(r1.file, './main.tex');
  assert.equal(r1.isMain, true);
  assert.equal(r1.line, 4);
  assert.equal(r1.summary, '[\\directlua]:1: INTENTIONALLUABOOM');

  const luaSyntaxLog = [
    '(./main.tex',
    '[\\directlua]:1: unexpected symbol near <eof>.',
    'l.4 \\directlua{ local x = }',
    '!  ==> Fatal error occurred, no output PDF file produced!',
  ].join('\n');
  const r2 = compilerError(luaSyntaxLog);
  assert.equal(r2.isMain, true);
  assert.equal(r2.line, 4);
  assert.equal(r2.summary, '[\\directlua]:1: unexpected symbol near <eof>.');

  const luacodeLog = [
    '(./main.tex',
    '[\\directlua]:2: LUACODE_BOOM',
    'stack traceback:',
    '\t[C]: in function \'error\'',
    '\t[\\directlua]:2: in main chunk.',
    '\\luacode@dbg@exec ...',
    'l.7 \\end{luacode*}',
    '!  ==> Fatal error occurred, no output PDF file produced!',
  ].join('\n');
  const r3 = compilerError(luacodeLog);
  assert.equal(r3.isMain, true);
  assert.equal(r3.line, 7);
  assert.equal(r3.summary, '[\\directlua]:2: LUACODE_BOOM');

  // Wrapped 79-column traceback fragment must NOT hijack error summary before a real error
  const wrappedTracebackLog = [
    '(./main.tex',
    'e/texmf-dist/tex/luatex/luamplib/luamplib.lua:345: in upvalue \'process\'',
    'l.28 \\end{mplibcode}',
    '!  ==> Fatal error occurred, no output PDF file produced!',
  ].join('\n');
  const r4 = compilerError(wrappedTracebackLog);
  assert.equal(r4.summary, '==> Fatal error occurred, no output PDF file produced!');

  // Non-regression: normal PDFLaTeX & XeLaTeX errors remain unchanged
  const pdflatexErr = compilerError('(./main.tex\n! Undefined control sequence.\nl.9 \\badcmd\n');
  assert.equal(pdflatexErr.isMain, true);
  assert.equal(pdflatexErr.line, 9);
  assert.equal(pdflatexErr.summary, 'Undefined control sequence.');

  const xetexErr = compilerError('(./main.tex\n! Package fontspec Error: The font "Nope" cannot be found.\nl.3 \\setmainfont{Nope}\n');
  assert.equal(xetexErr.isMain, true);
  assert.equal(xetexErr.line, 3);
  assert.match(xetexErr.summary, /Package fontspec Error/);
});

// ============================================================================
// 64.4 — Bug 3b: fontspec / unicode-math / polyglossia preamble hoisting
// ============================================================================

test('64.4: core.mjs hoists fontspec/unicode-math/polyglossia declarations cleanly and compiler-config sanitizes bare control sequences', () => {
  const noteSource = [
    '\\usepackage{unicode-math}',
    '\\usepackage{polyglossia}',
    '\\defaultfontfeatures+{Ligatures=TeX}',
    '\\setmainfont[Numbers=OldStyle]{TeX Gyre Pagella}[Scale=1.0]',
    '\\setsansfont{TeX Gyre Heros}',
    '\\setmonofont{TeX Gyre Cursor}',
    '\\setmathfont[range=\\mathcal]{TeX Gyre Pagella Math}',
    '\\newfontfamily\\myfont[Scale=1.1]{TeX Gyre Heros}',
    '\\setmainlanguage[variant=british]{english}',
    '\\setotherlanguages{french,german}',
    '\\newcommand{\\RR}{\\mathbb{R}}',
    'Let $x \\in \\RR$.',
  ].join('\n');

  assert.equal(scanLatex(noteSource).complete, true);
  const ctx = extractLatexContext(noteSource);
  assert.equal(ctx.packageSpans.length, 2);
  assert.equal(ctx.preambleOnlySpans.length, 8, 'All 8 fontspec/unicode-math/polyglossia declarations should be preamble-only spans');

  // makeNoteDocument hoists them BEFORE \begin{document} (and therefore before the Note Title!)
  const doc = makeNoteDocument(noteSource, {title: 'Font Hoist Note', compiler: 'xelatex'});
  const beginDocAt = doc.indexOf('\\begin{document}');
  assert.ok(beginDocAt > 0);
  for (const snippet of [
    '\\defaultfontfeatures+{Ligatures=TeX}',
    '\\setmainfont[Numbers=OldStyle]{TeX Gyre Pagella}[Scale=1.0]',
    '\\setmathfont[range=\\mathcal]{TeX Gyre Pagella Math}',
    '\\newfontfamily\\myfont[Scale=1.1]{TeX Gyre Heros}',
    '\\setmainlanguage[variant=british]{english}',
  ]) {
    const pos = doc.indexOf(snippet);
    assert.ok(pos > 0 && pos < beginDocAt, `Expected ${snippet} to be hoisted before \\begin{document}`);
  }
  const bodyAfterBegin = doc.slice(beginDocAt);
  assert.doesNotMatch(bodyAfterBegin, /\\setmainfont|\\setmathfont|\\newfontfamily|\\defaultfontfeatures|\\setmainlanguage/);
  assert.match(bodyAfterBegin, /Let \$x \\in \\RR\$\./);

  // Incomplete typing must NOT be hoisted
  const typing = '\\setmainfont{TeX Gyre\nLet $x$.';
  assert.equal(extractLatexContext(typing).preambleOnlySpans.length, 0);

  // Commented, verbatim, and nested-macro occurrences remain ignored
  const dormant = '% \\setmainfont{A}\n\\verb|\\setmathfont{B}|\n\\newcommand{\\demo}{\\setmainfont{C}}\nLet $x$.';
  assert.equal(extractLatexContext(dormant).preambleOnlySpans.length, 0);

  // sanitizePreambleForPdflatexFragments strips bare \newfontfamily\myfont[...] and \defaultfontfeatures+{...} while preserving \newcommand{\RR}
  const sanitized = sanitizePreambleForPdflatexFragments(ctx.preamble + '\n' + ctx.definitions);
  assert.match(sanitized, /\\newcommand\{\\RR\}\{\\mathbb\{R\}\}/);
  assert.doesNotMatch(sanitized, /\\setmainfont|\\setsansfont|\\setmonofont|\\setmathfont|\\newfontfamily|\\myfont|\\defaultfontfeatures|\\setmainlanguage|\\setotherlanguages|TeX Gyre/);

  // VaultStore disk .tex lossless round-trip preserves raw source cleanly
  const note = {id: 'n-hoist', title: 'Font Hoist Note', source: noteSource, preamble: '', compiler: 'xelatex'};
  const diskTex = formatManagedNoteTex(note, {settings: {fontSize: 21, preamble: ''}});
  const unwrapped = unwrapManagedNoteTex(diskTex);
  assert.equal(unwrapped.unwrapped, true);
  assert.equal(unwrapped.source, noteSource);
});

// ============================================================================
// 64.5 — Bug 3c: Genuine bundled TeX Gyre OTF fonts for XeLaTeX & LuaLaTeX
// ============================================================================

test('64.5: pdfFontPreamble applies native TeX Gyre OTF fonts for XeLaTeX/LuaLaTeX while keeping PDFLaTeX & TeXyoN untouched', () => {
  // PDFLaTeX remains 100% byte-identical across all 11 fonts
  for (const f of PDF_FONTS) {
    assert.equal(pdfFontPreamble(f.id), f.preamble);
    assert.equal(pdfFontPreamble(f.id, {compiler: 'pdflatex'}), f.preamble);
  }

  // XeLaTeX & LuaLaTeX emit guarded fontspec setters for all 8 TeX Gyre families
  const expected = {
    tgtermes: ['setmainfont', 'TeX Gyre Termes', '\\rmdefault'],
    tgpagella: ['setmainfont', 'TeX Gyre Pagella', '\\rmdefault'],
    tgschola: ['setmainfont', 'TeX Gyre Schola', '\\rmdefault'],
    tgbonum: ['setmainfont', 'TeX Gyre Bonum', '\\rmdefault'],
    tgheros: ['setsansfont', 'TeX Gyre Heros', '\\sfdefault'],
    tgadventor: ['setsansfont', 'TeX Gyre Adventor', '\\sfdefault'],
    tgcursor: ['setmonofont', 'TeX Gyre Cursor', '\\ttdefault'],
    tgchorus: ['setmainfont', 'TeX Gyre Chorus', '\\rmdefault'],
  };
  for (const engine of ['xelatex', 'lualatex']) {
    // Default lmodern never emits \setmainfont so user-written \setmainfont stays intact
    assert.equal(pdfFontPreamble('lmodern', {compiler: engine}), '\\renewcommand{\\familydefault}{\\rmdefault}');
    assert.equal(pdfFontPreamble('lm-sans', {compiler: engine}), '\\renewcommand{\\familydefault}{\\sfdefault}');
    assert.equal(pdfFontPreamble('lm-mono', {compiler: engine}), '\\renewcommand{\\familydefault}{\\ttdefault}');
    for (const [id, [setter, family, def]] of Object.entries(expected)) {
      const pre = pdfFontPreamble(id, {compiler: engine});
      assert.equal(pre, `\\ifdefined\\${setter}\\${setter}{${family}}\\fi\n\\renewcommand{\\familydefault}{${def}}`);
      assert.doesNotMatch(pre, /\\pdfmapfile|ec-qhvr/);
    }
  }

  // TeXyoN keeps safe Latin Modern fallback (never emits TeX Gyre \setmainfont)
  for (const id of Object.keys(expected)) {
    const ty = pdfFontPreamble(id, {compiler: 'texyon'});
    assert.doesNotMatch(ty, /\\setmainfont|\\setsansfont|\\setmonofont|TeX Gyre/);
  }
});
