import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {
  COMPILER_IDS,
  DEFAULT_COMPILER,
  COMPILERS,
  isValidCompiler,
  normalizeCompiler,
  noteCompiler,
  isUnicodeCompiler,
  noteAutoCompile,
  compilerDisplayName,
  compilerReadyStatus,
  SAFE_BUNDLED_BRIDGE_FILES,
  sanitizePreambleForPdflatexFragments,
  tokenRequiresNonPdflatexEngine,
} from '../app/src/main/assets/compiler-config.mjs';
import {makeNoteDocument, makeNavigableNoteDocument} from '../app/src/main/assets/layout.mjs';
import {makeNavigableRenderDocument} from '../app/src/main/assets/render-document.mjs';
import {pdfFontPreamble} from '../app/src/main/assets/font-catalog.mjs';
import {NAVIGATION_PREAMBLE, XELATEX_NAVIGATION_PREAMBLE, LUALATEX_NAVIGATION_PREAMBLE, navigationPreambleFor} from '../app/src/main/assets/pdf-navigation.mjs';
import {prepareNoteResources, invalidateNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {prepareBackupNotes, samePortableNoteExtras, copyPortableNoteExtras} from '../app/src/main/assets/vault-backup-v26.mjs';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {BusyTexEngineAdapter} from '../app/src/main/assets/tex/busytex-engine.mjs';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

const {TexPackageManager, UNSUPPORTED, unsupportedReasonFor} = require('../desktop/tex-packages.cjs');
const {TexEngineManager, BUSYTEX_DATA_PACK} = require('../desktop/tex-engines.cjs');
const {VaultStore, formatManagedNoteTex, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');

// ============================================================================
// 62.1 — Shared compiler configuration & preamble sanitization
// ============================================================================

test('62.1: compiler-config exports, defaults, per-note helpers, and fragment preamble sanitizer', () => {
  assert.equal(DEFAULT_COMPILER, 'pdflatex');
  assert.deepEqual([...COMPILER_IDS], ['pdflatex', 'xelatex', 'lualatex', 'texyon']);
  assert.equal(isValidCompiler('pdflatex'), true);
  assert.equal(isValidCompiler('xelatex'), true);
  assert.equal(isValidCompiler('lualatex'), true);
  assert.equal(isValidCompiler('texyon'), true);
  assert.equal(isValidCompiler('unknown'), false);
  assert.equal(normalizeCompiler(undefined), 'pdflatex');
  assert.equal(normalizeCompiler('bogus'), 'pdflatex');
  assert.equal(noteCompiler({}), 'pdflatex');
  assert.equal(noteCompiler({compiler: 'xelatex'}), 'xelatex');
  assert.equal(isUnicodeCompiler('pdflatex'), false);
  assert.equal(isUnicodeCompiler('xelatex'), true);
  assert.equal(isUnicodeCompiler('lualatex'), true);
  assert.equal(isUnicodeCompiler('texyon'), true);
  assert.equal(noteAutoCompile({}), true);
  assert.equal(noteAutoCompile({autoCompile: true}), true);
  assert.equal(noteAutoCompile({autoCompile: false}), false);
  assert.equal(compilerDisplayName('pdflatex'), 'PDFLaTeX');
  assert.equal(compilerDisplayName('xelatex'), 'XeLaTeX');
  assert.equal(compilerDisplayName('lualatex'), 'LuaLaTeX');
  assert.equal(compilerDisplayName('texyon'), 'TeXyoN (Experimental)');
  assert.equal(compilerReadyStatus('pdflatex'), 'PDFLaTeX · up to date');
  assert.equal(compilerReadyStatus('lualatex', 'main.tex'), 'LuaLaTeX · up to date (main.tex)');
  assert.equal(COMPILERS.xelatex.requiresDataPack, true);
  assert.equal(COMPILERS.lualatex.requiresDataPack, true);
  assert.equal(COMPILERS.texyon.requiresDataPack, false);
  assert.equal(COMPILERS.pdflatex.requiresDataPack, false);

  const unicodePreamble = String.raw`
\usepackage{amsmath, fontspec, polyglossia}
\usepackage{luacode}
\setmainfont[Ligatures=TeX]{Latin Modern Roman}
\setmathfont{Latin Modern Math}
\begin{luacode}
  tex.sprint("hi")
\end{luacode}
\directlua{tex.sprint("hello")}
\newcommand{\R}{\mathbb{R}}
\DeclareMathOperator{\Spec}{Spec}
`;
  const sanitized = sanitizePreambleForPdflatexFragments(unicodePreamble);
  assert.match(sanitized, /\\usepackage\{amsmath\}/);
  assert.match(sanitized, /\\newcommand\{\\R\}\{\\mathbb\{R\}\}/);
  assert.match(sanitized, /\\DeclareMathOperator\{\\Spec\}\{Spec\}/);
  assert.doesNotMatch(sanitized, /\bfontspec\b|\bpolyglossia\b|\bluacode\b|\\setmainfont|\\setmathfont|\\directlua/);

  assert.equal(tokenRequiresNonPdflatexEngine('$E = mc^2$'), false);
  assert.equal(tokenRequiresNonPdflatexEngine('\\directlua{tex.sprint(1)}'), true);
  assert.equal(tokenRequiresNonPdflatexEngine('\\setmainfont{Libertinus Serif}'), true);
});

// ============================================================================
// 62.2 — Engine-aware layout, font catalog, render document & navigation
// ============================================================================

test('62.2: layout.mjs, font-catalog.mjs, pdf-navigation.mjs & render-document.mjs keep pdflatex byte-identical and adapt non-pdflatex cleanly', () => {
  const body = 'Let $x \\in \\mathbb{R}$.\n\n\\begin{theorem}\nEvery Cauchy sequence converges.\n\\end{theorem}';
  const opts = {title: 'Analysis', extraPreamble: '\\newcommand{\\eps}{\\varepsilon}'};

  // PDFLaTeX must remain 100% byte-identical whether compiler is omitted or explicit.
  assert.equal(makeNoteDocument(body, opts), makeNoteDocument(body, {...opts, compiler: 'pdflatex'}));
  assert.equal(pdfFontPreamble('tgheros'), pdfFontPreamble('tgheros', {compiler: 'pdflatex'}));
  assert.equal(navigationPreambleFor('pdflatex'), NAVIGATION_PREAMBLE);
  assert.equal(navigationPreambleFor('xelatex'), XELATEX_NAVIGATION_PREAMBLE);
  assert.equal(navigationPreambleFor('lualatex'), LUALATEX_NAVIGATION_PREAMBLE);
  assert.match(XELATEX_NAVIGATION_PREAMBLE, /shipout\/background/);
  assert.match(XELATEX_NAVIGATION_PREAMBLE, /\\pdfsavepos/);
  assert.match(LUALATEX_NAVIGATION_PREAMBLE, /\\savepos/);
  assert.match(LUALATEX_NAVIGATION_PREAMBLE, /\\lastxpos/);
  assert.match(LUALATEX_NAVIGATION_PREAMBLE, /\\lastypos/);

  // XeLaTeX & LuaLaTeX use extarticle, omit fontenc/inputenc, guard fontspec/microtype, avoid Type1 \pdfmapfile.
  for (const engine of ['xelatex', 'lualatex']) {
    const tex = makeNoteDocument(body, {...opts, compiler: engine});
    assert.match(tex, /\\documentclass\[12pt\]\{extarticle\}/);
    assert.doesNotMatch(tex, /\\usepackage\[T1\]\{fontenc\}|\\usepackage\[utf8\]\{inputenc\}/);
    assert.match(tex, /\\IfFileExists\{fontspec\.sty\}/);
    assert.doesNotMatch(tex, /\\pdfmapfile/);

    const nav = makeNavigableNoteDocument(body, {...opts, compiler: engine});
    assert.equal(typeof nav.tex, 'string');
    assert.ok(nav.sourceMap);
    if (engine === 'lualatex') assert.match(nav.tex, /\\savepos/);
    else assert.match(nav.tex, /\\pdfsavepos/);

    const fontPre = pdfFontPreamble('tgheros', {compiler: engine});
    assert.doesNotMatch(fontPre, /\\pdfmapfile|ec-qhvr/);
  }

  // TeXyoN uses article + \fontsize scaling, omits fontenc/inputenc, guards microtype, and skips .axmap instrumentation.
  const texyonDoc = makeNoteDocument(body, {...opts, compiler: 'texyon'});
  assert.match(texyonDoc, /\\documentclass\[12pt\]\{article\}/);
  assert.doesNotMatch(texyonDoc, /\\usepackage\[T1\]\{fontenc\}|\\usepackage\[utf8\]\{inputenc\}/);
  assert.doesNotMatch(texyonDoc, /^\\usepackage\{microtype\}/m);
  assert.match(texyonDoc, /\\IfFileExists\{microtype\.sty\}/);
  const texyonNav = makeNavigableNoteDocument(body, {...opts, compiler: 'texyon'});
  assert.equal(texyonNav.tex, texyonNav.plain, 'TeXyoN skips .axmap instrumentation and returns plain document');
  assert.equal(texyonNav.sourceMap, null);

  const fullRender = '\\documentclass{article}\n\\begin{document}\nHello Render.\n\\end{document}\n';
  const renderLua = makeNavigableRenderDocument(fullRender, {compiler: 'lualatex'});
  assert.match(renderLua.tex, /\\savepos/);
  const renderTexyon = makeNavigableRenderDocument(fullRender, {compiler: 'texyon'});
  assert.equal(renderTexyon.tex, renderTexyon.plain, 'TeXyoN Render skips .axmap instrumentation');
  assert.equal(renderTexyon.sourceMap, null);
});

// ============================================================================
// 62.3 — Vault persistence, lossless disk .tex & portable backup round-trip
// ============================================================================

test('62.3: vault-store.cjs preserves per-note compiler/autoCompile without polluting managed disk .tex, and backup round-trips cleanly', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v62-vault-'));
  try {
    const folder = path.join(tempRoot, 'Vault');
    fs.mkdirSync(folder, {recursive: true});
    const store = new VaultStore({userData: path.join(tempRoot, 'profile')});
    const opened = store.openFolder(folder);
    assert.equal(opened.ok, true);
    const noteA = {
      id: 'note-a',
      title: 'Unicode Note',
      source: 'Hello $\\alpha + \\beta$.',
      preamble: '',
      compiler: 'xelatex',
      autoCompile: false,
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const noteB = {
      id: 'note-b',
      title: 'Default Note',
      source: 'Standard PDFLaTeX note.',
      preamble: '',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const vault = {schemaVersion: 1, activeId: 'note-a', notes: [noteA, noteB], settings: {fontSize: 21, preamble: ''}};
    const diskTexA = formatManagedNoteTex(noteA, vault.settings);
    assert.doesNotMatch(diskTexA, /!TEX\s+program/i, 'Managed vault disk .tex must not prepend !TEX program before unwrap marker');
    assert.match(diskTexA, /\\IfFileExists\{fontspec\.sty\}/);
    const unwrapped = unwrapManagedNoteTex(diskTexA);
    assert.equal(unwrapped.unwrapped, true);
    assert.equal(unwrapped.source, noteA.source);

    assert.equal(store.save(JSON.stringify(vault), store.token), true, `VaultStore.save failed: ${store.lastError}`);
    const reopened = new VaultStore({userData: path.join(tempRoot, 'profile')});
    const reloaded = JSON.parse(reopened.read());
    const loadedA = reloaded.notes.find(n => n.id === 'note-a');
    const loadedB = reloaded.notes.find(n => n.id === 'note-b');
    assert.equal(loadedA.compiler, 'xelatex');
    assert.equal(loadedA.autoCompile, false);
    assert.equal(loadedB.compiler, undefined);
    assert.equal(loadedB.autoCompile, undefined);
    // Changing only note.compiler must refresh the managed disk .tex file cleanly
    const updatedA = {...loadedA, compiler: 'texyon', updatedAt: '2026-12-01T00:01:00.000Z'};
    assert.equal(reopened.save(JSON.stringify({...reloaded, notes: [updatedA, loadedB]}), reopened.token), true, reopened.lastError);
    const onDiskTex = fs.readFileSync(path.join(folder, reopened.state.files['note-a'].path), 'utf8');
    assert.match(onDiskTex, /\\documentclass\[12pt\]\{article\}/);
    assert.doesNotMatch(onDiskTex, /!TEX\s+program/i);

    // Portable backup sanitization & comparison
    const prepared = prepareBackupNotes([
      {...noteA},
      {...noteB, compiler: 'pdflatex', autoCompile: true},
      {id: 'note-c', title: 'Bad', source: 'x', compiler: 'invalid-engine', autoCompile: 'yes', updatedAt: noteA.updatedAt},
    ], {});
    assert.equal(prepared[0].compiler, 'xelatex');
    assert.equal(prepared[0].autoCompile, false);
    assert.equal('compiler' in prepared[1], false);
    assert.equal('autoCompile' in prepared[1], false);
    assert.equal('compiler' in prepared[2], false);
    assert.equal('autoCompile' in prepared[2], false);

    assert.equal(samePortableNoteExtras(noteA, {...noteA}), true);
    assert.equal(samePortableNoteExtras(noteA, {...noteA, compiler: 'lualatex'}), false);
    assert.equal(samePortableNoteExtras(noteA, {...noteA, autoCompile: true}), false);

    const copyTarget = {};
    copyPortableNoteExtras(noteA, copyTarget);
    assert.equal(copyTarget.compiler, 'xelatex');
    assert.equal(copyTarget.autoCompile, false);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
});

// ============================================================================
// 62.4 — Engine-aware package manager & note resource resolver
// ============================================================================

test('62.4: tex-packages.cjs and note-resources.mjs respect engine-specific builtins and package compatibility', async () => {
  // Preserve legacy pdflatex UNSUPPORTED behavior verbatim
  assert.equal(unsupportedReasonFor('fontspec', 'pdflatex'), `fontspec ${UNSUPPORTED.fontspec}. AxiomaTeX uses PDFLaTeX.`);
  assert.equal(unsupportedReasonFor('luacode', 'pdflatex'), `luacode ${UNSUPPORTED.luacode}. AxiomaTeX uses PDFLaTeX.`);

  // XeLaTeX & TeXyoN allow Unicode packages, reject Lua-only and shell-escape packages
  assert.equal(unsupportedReasonFor('fontspec', 'xelatex'), null);
  assert.equal(unsupportedReasonFor('unicode-math', 'xelatex'), null);
  assert.equal(unsupportedReasonFor('polyglossia', 'texyon'), null);
  assert.match(unsupportedReasonFor('luacode', 'xelatex'), /LuaLaTeX/);
  assert.match(unsupportedReasonFor('luacode', 'texyon'), /LuaLaTeX/);
  assert.match(unsupportedReasonFor('minted', 'xelatex'), /shell/i);

  // LuaLaTeX allows Unicode + Lua packages, still blocks external shell-escape packages
  assert.equal(unsupportedReasonFor('fontspec', 'lualatex'), null);
  assert.equal(unsupportedReasonFor('luacode', 'lualatex'), null);
  assert.equal(unsupportedReasonFor('luaotfload', 'lualatex'), null);
  assert.match(unsupportedReasonFor('minted', 'lualatex'), /shell/i);

  const tempPkg = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v62-pkg-'));
  try {
    const mgr = new TexPackageManager({
      root: tempPkg,
      builtInIndexPath: path.join(ASSETS, 'tex', 'tex-index.json'),
    });
    const pdfStatus = await mgr.status(['fontspec', 'luacode', 'amsmath']);
    assert.equal(pdfStatus.requested.find(x => x.name === 'fontspec').status, 'unsupported');
    assert.equal(pdfStatus.requested.find(x => x.name === 'luacode').status, 'unsupported');
    assert.equal(pdfStatus.requested.find(x => x.name === 'amsmath').status, 'bundled');

    const xeStatus = await mgr.status(['fontspec', 'booktabs', 'luacode', 'minted'], {compiler: 'xelatex'});
    assert.equal(xeStatus.requested.find(x => x.name === 'fontspec').status, 'bundled');
    assert.equal(xeStatus.requested.find(x => x.name === 'booktabs').status, 'bundled');
    assert.equal(xeStatus.requested.find(x => x.name === 'luacode').status, 'unsupported');
    assert.equal(xeStatus.requested.find(x => x.name === 'minted').status, 'unsupported');

    const luaStatus = await mgr.status(['fontspec', 'luacode', 'unicode-math'], {compiler: 'lualatex'});
    for (const name of ['fontspec', 'luacode', 'unicode-math']) {
      assert.equal(luaStatus.requested.find(x => x.name === name).status, 'bundled');
    }

    const tyStatus = await mgr.status(['tikz', 'booktabs', 'hyperref', 'cancel'], {compiler: 'texyon'});
    for (const name of ['tikz', 'booktabs', 'hyperref', 'cancel']) {
      assert.equal(tyStatus.requested.find(x => x.name === name).status, 'bundled');
    }
  } finally {
    fs.rmSync(tempPkg, {recursive: true, force: true});
  }

  // note-resources.mjs must not call TL 2023 CTAN or inject TL 2020 hyperref/Type1 fonts for BusyTeX builtins
  invalidateNoteResources();
  let ensureCalls = 0;
  let fontCalls = 0;
  const mockNative = {
    async ensurePackages(pkgs, opts) { ensureCalls++; return {ok: true, requested: pkgs.map(n => ({name: n, status: 'installed'})), texResources: [], errors: [], opts}; },
    async fontResources() { fontCalls++; return {ok: true, resources: []}; },
  };
  const xeRes = await prepareNoteResources(['fontspec', 'booktabs', 'hyperref'], 'tgheros', {compiler: 'xelatex', native: mockNative});
  assert.equal(ensureCalls, 0, 'All BusyTeX builtins should resolve locally without CTAN IPC');
  assert.equal(fontCalls, 0, 'Non-PDFLaTeX compilers must skip PDFLaTeX Type1 font injection');
  assert.equal(xeRes.texResources.some(r => r.path.endsWith('hyperref.sty')), false, 'Must not shadow TL 2026 hyperref.sty with TL 2020 copy');
  assert.equal(xeRes.packageResult.requested.filter(r => r.status === 'bundled').length, 3);
  invalidateNoteResources();
});

// ============================================================================
// 62.5 — desktop/tex-engines.cjs SHA-512 verification & security invariants
// ============================================================================

test('62.5: desktop/tex-engines.cjs enforces SHA-512 integrity, HTTPS allowlist, path-traversal blocking, and atomic install', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v62-engines-'));
  try {
    const payload = Buffer.from('AXIOMATEX-TEST-TEXLIVE-DATA-PACK-CONTENT-2026', 'utf8');
    const sha512 = crypto.createHash('sha512').update(payload).digest('hex');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const testPack = {
      id: 'texlive-recommended',
      fileName: 'texlive-recommended.data',
      url: 'https://github.com/TeXlyre/texlyre-busytex-build/releases/download/test/texlive-recommended.data',
      bytes: payload.length,
      sha512,
      sha256,
    };

    const makeResponse = (bytes, url = testPack.url) => ({
      ok: true,
      status: 200,
      url,
      headers: new Map([['content-length', String(bytes.length)]]),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(bytes));
          controller.close();
        },
      }),
    });

    // 1. Tampered payload must be rejected before installation
    const badMgr = new TexEngineManager({
      root: tempRoot,
      dataPack: testPack,
      fetchImpl: async () => makeResponse(Buffer.from('TAMPERED-BYTES-SAME-LENGTH-000000000000000000', 'utf8').subarray(0, payload.length)),
    });
    assert.equal((await badMgr.status()).dataPack.ready, false);
    assert.equal((await badMgr.status()).engines.xelatex.ready, false);
    assert.equal(await badMgr.resolveAsset('texlive-recommended.data'), null);
    assert.equal(await badMgr.resolveAsset('../evil.data'), null);
    assert.equal(await badMgr.resolveAsset('busytex.exe'), null);

    const badRes = await badMgr.ensureDataPack();
    assert.equal(badRes.ok, false);
    assert.match(badRes.error, /SHA-512/i);
    assert.equal((await badMgr.status()).dataPack.ready, false);

    // 2. Disallowed redirect host must be rejected
    const hostMgr = new TexEngineManager({
      root: tempRoot,
      dataPack: testPack,
      fetchImpl: async () => makeResponse(payload, 'https://evil.example.com/texlive-recommended.data'),
    });
    const hostRes = await hostMgr.ensureDataPack();
    assert.equal(hostRes.ok, false);
    assert.match(hostRes.error, /Unexpected TeX Live 2026 download host/i);

    // 3. Valid SHA-512 payload installs atomically and resolves cleanly
    const progressPhases = [];
    const goodMgr = new TexEngineManager({
      root: tempRoot,
      dataPack: testPack,
      fetchImpl: async () => makeResponse(payload),
    });
    const goodRes = await goodMgr.ensureDataPack({onProgress: p => progressPhases.push(p.phase)});
    assert.equal(goodRes.ok, true);
    assert.equal(goodRes.downloaded, true);
    assert.ok(progressPhases.includes('verifying'));
    assert.ok(progressPhases.includes('ready'));

    const status = await goodMgr.status();
    assert.equal(status.dataPack.ready, true);
    assert.equal(status.engines.xelatex.ready, true);
    assert.equal(status.engines.lualatex.ready, true);
    assert.equal(status.dataPack.bytes, payload.length);

    const resolved = await goodMgr.resolveAsset('texlive-recommended.data');
    assert.ok(resolved?.path && fs.existsSync(resolved.path));
    assert.deepEqual(await fsp.readFile(resolved.path), payload);

    // Verify real pinned BusyTeX data pack constant matches provenance JSON
    const busyProv = JSON.parse(read('third-party/busytex-provenance.json'));
    assert.equal(BUSYTEX_DATA_PACK.bytes, busyProv.onDemandDataPacks['texlive-recommended.data'].bytes);
    assert.equal(BUSYTEX_DATA_PACK.sha512, busyProv.onDemandDataPacks['texlive-recommended.data'].sha512);
    assert.equal(BUSYTEX_DATA_PACK.sha256, busyProv.onDemandDataPacks['texlive-recommended.data'].sha256);
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
});

// ============================================================================
// 62.6 — Adapters (Texyon & BusyTeX) + Typesetter routing contracts
// ============================================================================

test('62.6: TexyonEngineAdapter, BusyTexEngineAdapter, and Typesetter route cleanly with LRU cap, SyncTeX, and fragment sanitization', async () => {
  // 1. BusyTexEngineAdapter returns status -253 / missingDataPack when Option 1A data pack is not yet installed
  const busyXe = new BusyTexEngineAdapter({
    driver: 'xelatex',
    native: {async compilerStatus() { return {ok: true, dataPack: {ready: false}, engines: {xelatex: {ready: false}, lualatex: {ready: false}}}; }},
  });
  const missingRes = await busyXe.compile('\\documentclass{article}\\begin{document}Hi\\end{document}');
  assert.equal(missingRes.status, -253);
  assert.equal(missingRes.missingDataPack, true);
  assert.match(missingRes.log, /TeX Live 2026/);
  busyXe.close();

  // 2. Verify axiom-busytex-worker.js enforces shell_escape = false and reads .axmap/.aux
  const workerSrc = read('app/src/main/assets/tex/busytex/axiom-busytex-worker.js');
  assert.match(workerSrc, /BusytexPipeline\.locateFile/);
  assert.match(workerSrc, /indexedDB/);
  assert.match(workerSrc, /main\.axmap|replace\(\/\\\.tex\$\/i,\s*'\.axmap'\)/);
  assert.doesNotMatch(workerSrc, /shell_escape\s*[:=]\s*true/i);

  // 3. TexyonEngineAdapter 2-worker LRU cap & native SyncTeX exposure
  const created = [];
  const closedKeys = [];
  const fakePdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  let createIdx = 0;
  const adapter = new TexyonEngineAdapter({
    createEngine: async () => {
      const idx = ++createIdx;
      const handle = {
        idx,
        closed: false,
        async compile() { return {outcome: 'ok', published: true, pageCount: 1, reusedPrefix: false, diagnostics: [], log: '', stats: {}}; },
        async exportPdf() { return {pdf: fakePdf, elapsedMs: 4}; },
        async forwardSearch() { return {page: 0, h: 72, v: 72, width: 40, height: 12}; },
        async backwardSearch() { return {path: 'main.tex', line: 3, column: 0}; },
        async close() { this.closed = true; closedKeys.push(idx); },
      };
      created.push(handle);
      return handle;
    },
  });
  const r1 = await adapter.compile('\\documentclass{article}\\begin{document}A\\end{document}', {incrementalKey: 'doc-1'});
  assert.equal(r1.status, 0);
  assert.deepEqual(r1.pdf, fakePdf);
  assert.equal(typeof r1.synctex.forwardSearch, 'function');
  assert.equal(typeof r1.synctex.backwardSearch, 'function');
  assert.equal((await r1.synctex.backwardSearch(0, 10, 10)).line, 3);

  await adapter.compile('\\documentclass{article}\\begin{document}B\\end{document}', {incrementalKey: 'doc-2'});
  await adapter.compile('\\documentclass{article}\\begin{document}C\\end{document}', {incrementalKey: 'doc-3'});
  assert.equal(created.length, 3);
  assert.deepEqual(closedKeys, [1], 'LRU cap of 2 resident workers must evict least-recently-used worker');
  adapter.close();

  // 4. Typesetter routing: TeXyoN returns native navigation and skips verifyNavigation; fragmentImages sanitizes non-PDFLaTeX preamble
  const ts = new Typesetter({lazyEngine: true, usePool: false});
  let verifyCalls = 0;
  ts.verifyNavigation = async () => { verifyCalls++; return {}; };
  ts.compilerEngines.set('texyon', {
    isReady: () => true,
    load: async () => {},
    compile: async () => ({status: 0, pdf: fakePdf, aux: '', log: '', synctex: r1.synctex}),
    close: () => {},
  });
  const docRes = await ts.document(
    {plain: 'x', diagnostics: {source: 'Hello', lines: {}}},
    {compiler: 'texyon', includeNavigation: true},
  );
  assert.equal(docRes.status, 0);
  assert.equal(docRes.compiler, 'texyon');
  assert.ok(docRes.navigation?.synctex, 'TeXyoN document compile should populate native SyncTeX navigation');
  assert.equal(verifyCalls, 0, 'TeXyoN must skip redundant 2nd-pass verifyNavigation');

  // fragmentImages skips tokens requiring Lua/XeTeX primitives without failing
  const skippedMap = await ts.fragmentImages(
    [{type: 'inline', source: '\\directlua{tex.sprint(42)}', renderKey: 'lua1'}],
    '\\usepackage{fontspec}',
    '',
    {compiler: 'lualatex'},
  );
  assert.equal(skippedMap.size, 0);
  ts.destroy();
});

// ============================================================================
// 62.7 — Diagnostics, UI markup, CSS theme safety & Option 3B Auto compile Off
// ============================================================================

test('62.7: tex-error.mjs, index.html, app.mjs & CSS enforce per-note Compiler UI and Option 3B Auto compile Off', () => {
  const tyErr = compilerError('', [{severity: 'error', path: 'main.tex', line: 7, message: 'Undefined control sequence \\badcmd'}]);
  assert.equal(tyErr.line, 7);
  assert.equal(tyErr.isMain, true);
  assert.match(tyErr.summary, /Undefined control sequence/);

  const xeErr = compilerError('! xdvipdfmx:fatal: Unable to find TFM file "ec-qhvr".\nl.12');
  assert.match(xeErr.summary, /xdvipdfmx:fatal/);

  const html = read('app/src/main/assets/index.html');
  assert.match(html, /data-id="compiler-panel"/);
  assert.match(html, /data-id="compiler-radio-pdflatex"/);
  assert.match(html, /data-id="compiler-radio-xelatex"/);
  assert.match(html, /data-id="compiler-radio-lualatex"/);
  assert.match(html, /data-id="compiler-radio-texyon"/);
  assert.match(html, /data-id="compiler-auto-compile"/);
  assert.match(html, /data-id="compiler-asset-bar"/);
  assert.match(html, /data-id="pdf-bar-compile"/);
  assert.match(html, /TeXlyre BusyTeX/);
  assert.match(html, /TeXyoN/);

  const appMjs = read('app/src/main/assets/app.mjs');
  assert.match(appMjs, /radio\.name='axiom-compiler-'\+paneId/, 'Compiler radios must be scoped uniquely per pane for split-pane safety');
  assert.match(appMjs, /if\(!isAutoCompileEnabled\(\)\)\{[\s\S]*fragmentsOnly:true/, 'Auto compile Off must follow Option 3B (fragmentsOnly in Live, never auto-compile full PDF)');
  assert.match(appMjs, /const sameNote=/, 'paintPDF must split sameNote from sameCompiledState so last PDF stays visible when stale');
  assert.match(appMjs, /resolveDoubleClickAsync/, 'PDF double-click must support async TeXyoN SyncTeX lookup');
  assert.match(appMjs, /% !TEX program = \$\{exportCompiler\}/, 'Explicit .tex export must emit % !TEX program for XeLaTeX/LuaLaTeX');

  const pkgCss = read('app/src/main/assets/packages.css');
  const thmCss = read('app/src/main/assets/toolbar-hover-menus.css');
  assert.match(pkgCss, /\.compiler-panel/);
  assert.match(pkgCss, /\.compiler-switch-input/);
  assert.match(pkgCss, /\.pdf-manual-compile-empty/);
  assert.match(thmCss, /\.axiom-pdf-compile-trigger/);
  assert.doesNotMatch(pkgCss, /transition\s*:\s*all\b/i);
  assert.doesNotMatch(thmCss, /transition\s*:\s*all\b/i);
});

// ============================================================================
// 62.8 — Vendored TeXyoN & BusyTeX provenance, hashes, builtins & legal notices
// ============================================================================

test('62.8: vendored TeXyoN & BusyTeX runtime files, engine-builtins.json, and third-party notices match provenance checksums', () => {
  const hashFile = (rel, alg) => crypto.createHash(alg).update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');

  const texyonProv = JSON.parse(read('third-party/texyon-provenance.json'));
  for (const group of [texyonProv.runtimeFiles, texyonProv.noticeFiles]) {
    for (const [rel, meta] of Object.entries(group)) {
      const full = path.join(ROOT, rel);
      assert.equal(fs.existsSync(full), true, `Missing vendored TeXyoN file: ${rel}`);
      assert.equal(fs.statSync(full).size, meta.bytes, `Byte size mismatch for ${rel}`);
      assert.equal(hashFile(rel, 'sha256'), meta.sha256, `SHA-256 mismatch for ${rel}`);
      assert.equal(hashFile(rel, 'sha512'), meta.sha512, `SHA-512 mismatch for ${rel}`);
    }
  }

  const busyProv = JSON.parse(read('third-party/busytex-provenance.json'));
  for (const [rel, meta] of Object.entries(busyProv.runtimeFiles)) {
    const full = path.join(ROOT, rel);
    assert.equal(fs.existsSync(full), true, `Missing vendored BusyTeX file: ${rel}`);
    assert.equal(fs.statSync(full).size, meta.bytes, `Byte size mismatch for ${rel}`);
    assert.equal(hashFile(rel, 'sha256'), meta.sha256, `SHA-256 mismatch for ${rel}`);
    assert.equal(hashFile(rel, 'sha512'), meta.sha512, `SHA-512 mismatch for ${rel}`);
  }

  const builtins = JSON.parse(read('app/src/main/assets/tex/engine-builtins.json'));
  assert.equal(builtins.texyon.length, 63);
  assert.equal(builtins.busytex.length, 1572);
  assert.ok(builtins.busytex.includes('fontspec'));
  assert.ok(builtins.busytex.includes('luacode'));
  assert.ok(builtins.texyon.includes('tikz'));

  const notices = read('app/src/main/assets/THIRD-PARTY-NOTICES.txt');
  assert.match(notices, /TEXLYRE BUSYTEX/);
  assert.match(notices, /Vadim Kantorov/);
  assert.match(notices, /TEXYON — EXPERIMENTAL/);
  assert.match(notices, /Copyright \(c\) 2026 Yendric/);
  assert.match(notices, /Tectonic Project/);
  assert.match(notices, /MuPDF/);
  assert.match(notices, /dvipdfmx/);
  assert.match(notices, /TECkit/);

  const texEngineDoc = read('third-party/TEX-ENGINE.md');
  assert.match(texEngineDoc, /TeXlyre BusyTeX/);
  assert.match(texEngineDoc, /@texyon\/wasm@0\.2\.1/);
  assert.doesNotMatch(texEngineDoc, /SHA-256-verified/);
});
