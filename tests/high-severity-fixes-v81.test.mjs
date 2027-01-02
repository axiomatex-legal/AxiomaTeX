import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Worker as NodeWorkerThread } from 'node:worker_threads';

import { activeAttachmentPaths, collectActiveAttachmentPaths } from '../app/src/main/assets/active-resources.mjs';
import {
  assignFileToRenderFolder,
  setRenderAttachmentDisplayName,
  resolveRenderAttachmentPlan,
  resolveRenderAttachmentHints,
} from '../app/src/main/assets/render-file-tree.mjs';
import {
  createEmbedResolver,
  embedRanges,
  makeEmbedReference,
  expandEmbedsForPDF,
  expandEmbedsForLive,
} from '../app/src/main/assets/embed-model.mjs';
import { analyzeLiveEmbeds } from '../app/src/main/assets/embed-live.mjs';
import { createEmbedCard } from '../app/src/main/assets/embed-ui.mjs';
import { makeNoteDocument } from '../app/src/main/assets/layout.mjs';
import { fragmentDocument } from '../app/src/main/assets/typesetter.mjs';
import { AxiomTeXEngine } from '../app/src/main/assets/tex/engine.mjs';
import { BusyTexEngineAdapter, destroySharedBusyTexHost } from '../app/src/main/assets/tex/busytex-engine.mjs';

const require = createRequire(import.meta.url);
const { VaultStore } = require('../desktop/vault-store.cjs');
const { PDFStore } = require('../desktop/pdf-store.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readAsset = (...parts) => fs.readFileSync(path.join(ASSETS, ...parts), 'utf8');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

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
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

class NodeTeXWorker {
  constructor(url) {
    this.thread = new NodeWorkerThread(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      { eval: true, workerData: fileURLToPath(url) },
    );
    this.thread.on('message', data => this.onmessage?.({ data }));
    this.thread.on('error', e => this.onerror?.({ message: e.message }));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { this.thread.terminate(); }
}

function makeEmbedDom() {
  const makeEl = tag => {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      dataset: {},
      style: {},
      hidden: false,
      value: '',
      title: '',
      textContent: '',
      children: [],
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...items) { el.children.push(...items); },
      replaceChildren(...items) { el.children = [...items]; },
      remove() {},
      focus() {},
      select() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) || []) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
      },
    };
    return el;
  };
  return {
    head: makeEl('head'),
    querySelector: () => true,
    createElement: makeEl,
  };
}

// ============================================================================
// 81.1 (H-01) — prepareTexExport rewrites ONLY the {argument} of \includegraphics
// ============================================================================

test('81.1 (H-01): prepareTexExport never corrupts \\includegraphics command or [options] when remapped relative path is a substring', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v81-h01-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vaultDir = path.join(root, 'vault');
  const exportDir = path.join(root, 'export');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(exportDir, { recursive: true });

  const store = new VaultStore({ userData: path.join(root, 'profile') });
  store.openFolder(vaultDir);

  const imgGraph = store.importAttachment({ vaultToken: store.token, name: 'graph.png', base64: makeValidPng(2, 2, [200, 10, 10]).toString('base64') });
  const imgWidth = store.importAttachment({ vaultToken: store.token, name: 'width.png', base64: makeValidPng(3, 3, [10, 200, 10]).toString('base64') });
  const imgInclude = store.importAttachment({ vaultToken: store.token, name: 'include.png', base64: makeValidPng(4, 4, [10, 10, 200]).toString('base64') });
  assert.equal(imgGraph.ok && imgWidth.ok && imgInclude.ok, true);

  const vd = JSON.parse(store.read());
  const texSource = [
    '\\documentclass{article}',
    '\\usepackage{graphicx}',
    '\\begin{document}',
    '\\includegraphics{graph}',
    '\\includegraphics[width=\\linewidth]{width}',
    '\\includegraphics*<2>[width=0.5\\linewidth,page=1]{width}',
    '\\includegraphics{include}',
    '\\includegraphics{"graph"}',
    '\\end{document}',
    '',
  ].join('\n');

  vd.notes.push({ id: 'r1', kind: 'render', renderProjectId: 'rp1', title: 'Main', source: texSource });
  vd.settings.renderProjects = {
    rp1: {
      id: 'rp1',
      name: 'Main',
      mainNoteId: 'r1',
      fileTree: {
        folders: [],
        fileFolders: {
          ['attachment:' + imgGraph.path]: '',
          ['attachment:' + imgWidth.path]: '',
          ['attachment:' + imgInclude.path]: '',
        },
        attachmentDisplayNames: {},
        collapsedFolders: [],
      },
      attachments: [imgGraph.path, imgWidth.path, imgInclude.path],
      projectFiles: [],
    },
  };
  assert.equal(store.save(JSON.stringify(vd), store.token), true, store.lastError);

  const dest = path.join(exportDir, 'Main.tex');
  const res = store.exportTex(dest, texSource, store.token);
  assert.equal(res.ok, true);
  assert.equal(res.attachments, 3);

  const exported = fs.readFileSync(dest, 'utf8');
  assert.ok(exported.includes(`\\includegraphics{${imgGraph.path}}`), 'extensionless graph must rewrite only inside braces');
  assert.ok(exported.includes(`\\includegraphics[width=\\linewidth]{${imgWidth.path}}`), 'width option must stay intact');
  assert.ok(exported.includes(`\\includegraphics*<2>[width=0.5\\linewidth,page=1]{${imgWidth.path}}`), 'star, Beamer overlay, and options must stay intact');
  assert.ok(exported.includes(`\\includegraphics{${imgInclude.path}}`), 'include substring must not corrupt \\includegraphics');
  assert.doesNotMatch(exported, /\\includeattachments|\\attachments\/include|\[attachments\/width/, 'command name and options must never be corrupted');
  assert.equal(exported.split(`\\includegraphics{${imgGraph.path}}`).length - 1, 2, 'both bare graph and quoted "graph" remap cleanly');
});

// ============================================================================
// 81.2 (H-02) — before-quit defers worker shutdown while window is alive
// ============================================================================

test('81.2 (H-02): desktop/main.cjs defers before-quit PDFStore teardown while win is live, preserves will-quit cleanup, and keeps saves working after Keep editing', async t => {
  const mainSrc = read('desktop/main.cjs');
  const lockIdx = mainSrc.indexOf('if (lock) {');
  assert.ok(lockIdx > 0, 'Expected if (lock) { guard in desktop/main.cjs');
  const afterLock = mainSrc.slice(lockIdx);

  // Structural contract: before-quit stays inside if (lock) and checks !win || win.isDestroyed()
  assert.match(afterLock, /app\.on\('before-quit',\s*\(\)\s*=>\s*\{\s*if\s*\(\s*!win\s*\|\|\s*win\.isDestroyed\(\)\s*\)/);
  assert.match(afterLock, /app\.on\('will-quit',\s*\(\)\s*=>\s*\{[\s\S]*?closeSearchIndex\(vaultStore\)[\s\S]*?pdfStore\?\.close\?\.\(\)/);

  // Behavioral proof with real VaultStore + PDFStore reproducing app.quit() while win is open
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v81-h02-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vaultDir = path.join(root, 'vault');
  fs.mkdirSync(vaultDir, { recursive: true });

  const store = new VaultStore({ userData: path.join(root, 'profile') });
  const pdfStore = new PDFStore({ vaultStore: store, assetsPath: ASSETS, debounceMs: 60000 });
  store.pdfs = pdfStore;
  t.after(() => pdfStore.close());
  store.openFolder(vaultDir);
  pdfStore.activate();

  let fakeWin = { destroyed: false, isDestroyed() { return this.destroyed; } };
  const runBeforeQuit = () => {
    if (!fakeWin || fakeWin.isDestroyed()) {
      pdfStore.close().catch(() => {});
    }
  };
  const runWillQuit = () => pdfStore.close();

  // 1. OS shutdown / app.quit() emits before-quit while window is still live
  runBeforeQuit();
  assert.equal(pdfStore.closed, false, 'before-quit must NOT close PDFStore while window is alive');

  // 2. win.on('close') flushes vault via store.save() -> pdfStore.validateVaultData() must succeed!
  const payload1 = JSON.stringify({ schemaVersion: 1, activeId: 'n1', notes: [{ id: 'n1', title: 'Alpha', source: 'Saved on close', preamble: '' }], settings: {} });
  assert.equal(store.save(payload1, store.token), true, `Flush during win close must succeed: ${store.lastError}`);

  // 3. If user clicked "Keep editing" (win stays alive), subsequent edits still save cleanly
  const payload2 = JSON.stringify({ schemaVersion: 1, activeId: 'n1', notes: [{ id: 'n1', title: 'Alpha', source: 'Saved after Keep editing', preamble: '' }], settings: {} });
  assert.equal(store.save(payload2, store.token), true, `Save after Keep editing must succeed: ${store.lastError}`);

  // 4. Once window is destroyed and will-quit fires, PDFStore closes cleanly and idempotently
  fakeWin.destroyed = true;
  runBeforeQuit();
  await runWillQuit();
  assert.equal(pdfStore.closed, true, 'PDFStore must close once window is destroyed / will-quit runs');
  await runWillQuit(); // idempotent second close must not throw
});

// ============================================================================
// 81.3 (H-03) — Balanced-brace \graphicspath parser & search precedence
// ============================================================================

test('81.3 (H-03): extractGraphicsPaths parses nested/multi-dir/multiline/quoted/detokenize \\graphicspath in both active-resources.mjs and render-file-tree.mjs with proper precedence', () => {
  const known = [
    { path: 'attachments/ch1-fig.png' },
    { path: 'attachments/ch2-fig.png' },
    { path: 'attachments/nested-curve.png' },
    { path: 'attachments/spaced-hero.jpg' },
    { path: 'attachments/detok-chart.png' },
  ];
  const folderMap = {
    'attachment:attachments/ch1-fig.png': 'ch1',
    'attachment:attachments/ch2-fig.png': 'ch2',
    'attachment:attachments/nested-curve.png': 'assets/plots',
    'attachment:attachments/spaced-hero.jpg': 'My Figures',
    'attachment:attachments/detok-chart.png': 'Extra Figs',
  };
  const displayNames = {
    'attachments/ch1-fig.png': 'fig.png',
    'attachments/ch2-fig.png': 'fig.png',
    'attachments/nested-curve.png': 'curve.png',
    'attachments/spaced-hero.jpg': 'hero.jpg',
    'attachments/detok-chart.png': 'chart.png',
  };

  // Multi-dir + multiline + quoted + \detokenize + traversal attempt + escaped \\graphicspath + unclosed tail
  const tex = [
    '\\documentclass{article}',
    '\\usepackage{graphicx}',
    '\\\\graphicspath{{ch1/}}', // escaped line break, NOT a real \graphicspath
    '\\graphicspath{',
    '  {../outside/}',
    '  {ch2/}',
    '  {assets/}',
    '  {"My Figures/"}',
    '  {\\detokenize{Extra Figs/}}',
    '}',
    '\\begin{document}',
    '\\includegraphics{fig}',
    '\\includegraphics{plots/curve}',
    '\\includegraphics{hero}',
    '\\includegraphics{chart}',
    '% unclosed typing guard:',
    '\\graphicspath{{broken/',
    '\\end{document}',
  ].join('\n');

  // 1. active-resources.mjs: exact -> \graphicspath -> fallback selects ch2/fig.png (NOT ch1/fig.png!) + nested plots/curve + quoted + detokenize
  const active = activeAttachmentPaths(tex, { knownAttachments: known, folderMap, displayNames });
  assert.equal(active.includes('attachments/ch2-fig.png'), true, 'active-resources must resolve \\graphicspath{{ch2/}} to ch2/fig.png');
  assert.equal(active.includes('attachments/ch1-fig.png'), false, 'active-resources must NOT let bare fallback shadow \\graphicspath{{ch2/}} with ch1/fig.png');
  assert.equal(active.includes('attachments/nested-curve.png'), true, 'active-resources must resolve assets/ + plots/curve');
  assert.equal(active.includes('attachments/spaced-hero.jpg'), true, 'active-resources must resolve quoted "My Figures/"');
  assert.equal(active.includes('attachments/detok-chart.png'), true, 'active-resources must resolve \\detokenize{Extra Figs/}');

  // Also test collectActiveAttachmentPaths with Render project settings
  const collected = collectActiveAttachmentPaths({
    notes: [{ id: 'r1', kind: 'render', source: tex }],
    settings: { renderFileTree: { folders: ['ch1', 'ch2', 'assets/plots', 'My Figures', 'Extra Figs'], fileFolders: folderMap, attachmentDisplayNames: displayNames } },
  }, { knownAttachments: known.map(k => k.path) });
  assert.equal(collected.includes('attachments/ch2-fig.png'), true);
  assert.equal(collected.includes('attachments/ch1-fig.png'), false);
  assert.equal(collected.includes('attachments/nested-curve.png'), true);

  // 2. render-file-tree.mjs: resolveRenderAttachmentPlan & resolveRenderAttachmentHints agree 100%
  const store = { current: { notes: [{ id: 'r1', kind: 'render', title: 'main.tex', source: tex }], settings: {} } };
  for (const [k, folder] of Object.entries(folderMap)) assignFileToRenderFolder(store, k, folder);
  for (const [k, name] of Object.entries(displayNames)) setRenderAttachmentDisplayName(store, k, name);

  const plan = resolveRenderAttachmentPlan(tex, store, known);
  assert.equal(plan.attachmentPaths.includes('attachments/ch2-fig.png'), true, 'resolveRenderAttachmentPlan must resolve ch2/fig.png via \\graphicspath');
  assert.equal(plan.fileAliases['fig.png'], undefined, 'resolveRenderAttachmentPlan must NOT emit a root fig.png fallback alias shadowing \\graphicspath{{ch2/}}');
  assert.equal(plan.attachmentPaths.includes('attachments/nested-curve.png'), true, 'resolveRenderAttachmentPlan must resolve assets/ + plots/curve');
  assert.equal(plan.attachmentPaths.includes('attachments/spaced-hero.jpg'), true);
  assert.equal(plan.attachmentPaths.includes('attachments/detok-chart.png'), true);
  assert.equal(plan.fileAliases['ch2/fig.png'], 'attachments/ch2-fig.png');
  assert.equal(plan.fileAliases['assets/plots/curve.png'], 'attachments/nested-curve.png');
  assert.equal(plan.fileAliases['My Figures/hero.jpg'], 'attachments/spaced-hero.jpg');
  assert.equal(plan.fileAliases['Extra Figs/chart.png'], 'attachments/detok-chart.png');

  const hints = resolveRenderAttachmentHints(tex, known, store.current.settings.renderFileTree);
  assert.equal(hints.includes('attachments/ch2-fig.png'), true);
  assert.equal(hints.includes('attachments/ch1-fig.png'), false);
  assert.equal(hints.includes('attachments/nested-curve.png'), true);
});

// ============================================================================
// 81.4 (H-04) — Hoist embedded \DeclareMathOperator / \DeclareMathOperator*
// ============================================================================

test('81.4 (H-04): expandEmbedsForPDF hoists \\DeclareMathOperator and \\DeclareMathOperator* to preamble, enforces bidirectional conflicts, and compiles cleanly in REAL PDFLaTeX WASM', async () => {
  // 1. Both preamble and body \DeclareMathOperator + \DeclareMathOperator* hoist to preamble, not \begingroup
  const notes = [
    { id: 'op1', title: 'Algebra', preamble: '\\DeclareMathOperator{\\Spec}{Spec}', source: 'Prime spectrum $\\Spec(R)$.' },
    { id: 'op2', title: 'Optimization', preamble: '', source: '\\DeclareMathOperator*{\\argmax}{arg\\,max}\nMaximizer $\\argmax_{x} f(x)$.' },
    { id: 'op1dup', title: 'Algebra Copy', preamble: '\\DeclareMathOperator{\\Spec}{Spec}', source: 'Again $\\Spec(A)$.' },
  ];
  const resolver = createEmbedResolver({ notes, getPreamble: n => n.preamble || '' });
  const exp = expandEmbedsForPDF('![[Algebra]]{pdf=include}\n![[Optimization]]{pdf=include}\n![[Algebra Copy]]{pdf=include}', { resolver, noteId: 'host' });
  assert.equal(exp.ok, true, JSON.stringify(exp.issues));
  assert.match(exp.preamble, /\\DeclareMathOperator\{\\Spec\}\{Spec\}/);
  assert.match(exp.preamble, /\\DeclareMathOperator\*\{\\argmax\}\{arg\\,max\}/);
  assert.equal(exp.preamble.split('\\DeclareMathOperator{\\Spec}{Spec}').length - 1, 1, 'identical operator hoisted exactly once');
  assert.doesNotMatch(exp.source, /\\DeclareMathOperator/, 'no \\DeclareMathOperator may remain inside body \\begingroup');
  assert.match(exp.preamble, /\\usepackage\{amsmath\}/, 'full-document safety: amsmath ensured when operator hoisted');

  // 2. Host already loading amsmath[fleqn] must NOT get duplicate \usepackage{amsmath}
  const fullHost = '\\documentclass{article}\n\\usepackage[fleqn]{amsmath}\n\\begin{document}\n![[Algebra]]{pdf=include}\n\\end{document}';
  const expWithAms = expandEmbedsForPDF(fullHost, { resolver, noteId: 'host' });
  assert.equal(expWithAms.ok, true);
  assert.doesNotMatch(expWithAms.preamble, /\\usepackage\{amsmath\}/, 'must not emit plain \\usepackage{amsmath} when host already loads amsmath with options');

  // 3. Conflicting sibling/cousin declarations: starred vs unstarred, DeclareMathOperator -> newcommand, AND newcommand -> DeclareMathOperator
  for (const [desc, first, second] of [
    ['unstarred vs starred', '\\DeclareMathOperator{\\Op}{Op}', '\\DeclareMathOperator*{\\Op}{Op}'],
    ['different operator text', '\\DeclareMathOperator{\\Op}{A}', '\\DeclareMathOperator{\\Op}{B}'],
    ['DeclareMathOperator then newcommand', '\\DeclareMathOperator{\\Op}{A}', '\\newcommand{\\Op}{B}'],
    ['newcommand then DeclareMathOperator', '\\newcommand{\\Op}{B}', '\\DeclareMathOperator{\\Op}{A}'],
  ]) {
    const cNotes = [
      { id: 'a', title: 'A', preamble: '', source: '![[Left]]{pdf=include}\n![[Right]]{pdf=include}' },
      { id: 'left', title: 'Left', preamble: '', source: '![[B]]{pdf=include}' },
      { id: 'right', title: 'Right', preamble: '', source: '![[C]]{pdf=include}' },
      { id: 'b', title: 'B', preamble: first, source: 'FIRST_BODY $\\Op$' },
      { id: 'c', title: 'C', preamble: second, source: 'SECOND_BODY $\\Op$' },
    ];
    const r = expandEmbedsForPDF('![[A]]{pdf=include}', { resolver: createEmbedResolver({ notes: cNotes, getPreamble: n => n.preamble }), noteId: 'host' });
    assert.equal(r.ok, false, `Conflict must be detected for: ${desc}`);
    assert.ok(r.issues.some(i => i.code === 'definition-conflict'), `Expected definition-conflict for: ${desc}`);
    assert.match(r.source, /FIRST_BODY/);
    assert.doesNotMatch(r.source, /SECOND_BODY/);
  }

  // 4. Size-limit rollback must NOT leak hoisted \DeclareMathOperator or localDefs
  const bigNotes = [
    { id: 'big', title: 'Big', preamble: '\\DeclareMathOperator{\\Leaked}{Leaked}', source: 'X'.repeat(1200) },
    { id: 'small', title: 'Small', preamble: '\\DeclareMathOperator{\\Leaked}{Clean}', source: 'SMALL_OK $\\Leaked$' },
  ];
  const rb = expandEmbedsForPDF('![[Big]]{pdf=include}\n![[Small]]{pdf=include}', {
    resolver: createEmbedResolver({ notes: bigNotes, getPreamble: n => n.preamble }),
    limits: { expanded: 1200 },
  });
  assert.ok(rb.issues.some(i => i.code === 'size-limit'));
  assert.doesNotMatch(rb.preamble, /\\Leaked\}\{Leaked\}/, 'rolled-back embed must not leak \\DeclareMathOperator');
  assert.match(rb.preamble, /\\Leaked\}\{Clean\}/, 'subsequent embed must not hit false conflict with rolled-back operator');

  // 5. REAL PDFLaTeX WASM compilation: ordinary note, full custom doc WITHOUT amsmath, AND Live embed fragment!
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), { status: 200 });
  };
  const pdfLatex = new AxiomTeXEngine({ timeoutMs: 25000 });
  try {
    // 5a. Ordinary note embedding both \DeclareMathOperator and \DeclareMathOperator*
    const ordTex = makeNoteDocument(exp.source, { title: 'Operator Test', extraPreamble: exp.preamble });
    const ordRes = await pdfLatex.compile(ordTex, { passes: 1 });
    assert.equal(ordRes.status, 0, `Ordinary note compile failed:\n${ordRes.log}`);
    assert.ok(ordRes.pdf && ordRes.pdf.byteLength > 500);

    // 5b. Minimal full custom document without \usepackage{amsmath}
    const bareFull = '\\documentclass{article}\n\\begin{document}\n![[Algebra]]{pdf=include}\n![[Optimization]]{pdf=include}\n\\end{document}';
    const bareExp = expandEmbedsForPDF(bareFull, { resolver, noteId: 'host' });
    const bareTex = makeNoteDocument(bareExp.source, { extraPreamble: bareExp.preamble });
    const bareRes = await pdfLatex.compile(bareTex, { passes: 1 });
    assert.equal(bareRes.status, 0, `Bare full custom document compile failed:\n${bareRes.log}`);
    assert.ok(bareRes.pdf && bareRes.pdf.byteLength > 500);

    // 5c. Live embed preview via analyzeLiveEmbeds + fragmentDocument
    const liveSrc = '![[Algebra]]{pdf=omit}';
    const liveParsed = analyzeLiveEmbeds({ tokens: [{ type: 'text', start: 0, end: liveSrc.length, source: liveSrc }] }, liveSrc, { resolver, noteId: 'host', preamble: '' });
    assert.equal(liveParsed.renderTokens.length, 1);
    const liveTok = liveParsed.renderTokens[0];
    const fragTex = fragmentDocument([liveTok], liveTok.preamble);
    const fragRes = await pdfLatex.compile(fragTex, { passes: 1 });
    assert.equal(fragRes.status, 0, `Live embed fragment compile failed:\n${fragRes.log}`);
    assert.ok(fragRes.pdf && fragRes.pdf.byteLength > 500);
  } finally {
    pdfLatex.close();
    if (prevWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevWorker;
    if (prevFetch === undefined) delete globalThis.fetch; else globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// 81.5 (H-05) — Inline embed rename preserves titles with space before # + no optimistic DOM corruption
// ============================================================================

test('81.5 (H-05): createEmbedCard & app.mjs preserve space before # in inline rename and do not mutate DOM when onRename rejects', () => {
  const doc = makeEmbedDom();
  const resolver = createEmbedResolver({
    notes: [
      { id: 'lec1', title: 'Lecture #1', source: '\\section{Section 2}\nContent' },
    ],
  });

  // 1. Space before # preserved on accepted rename (and resolves back to Lecture #1, NOT missing-note!)
  for (const [initial, nextAlias, expected] of [
    ['![[Lecture #1]]{pdf=omit}', 'Intro', '![[Lecture #1|Intro]]{pdf=omit}'],
    ['![[Lecture #1#Section 2]]{pdf=include}', 'Sec Two', '![[Lecture #1#Section 2|Sec Two]]{pdf=include}'],
    ['![[Lecture #1]]', 'Pending Label', '![[Lecture #1|Pending Label]]'],
    ['![[#LocalHeading]]{pdf=include}', 'Local', '![[#LocalHeading|Local]]{pdf=include}'],
    ['![[Lecture #1|Old Name]]{pdf=omit}', '', '![[Lecture #1]]{pdf=omit}'],
  ]) {
    const ref = embedRanges(initial)[0];
    const calls = [];
    const card = createEmbedCard(doc, {
      reference: ref,
      resolved: { ok: true, kind: 'note', noteId: 'lec1', label: 'Lecture #1', source: 'Content' },
      onRename(alias, origRef) { calls.push({ alias, origRef }); return true; },
    });
    card.startEmbedRename();
    card.embedTitleInput.value = nextAlias;
    card.commitEmbedRename();
    assert.equal(calls.length, 1);
    assert.equal(card.dataset.embedSource, expected, `Expected ${expected} for ${initial}`);
    assert.equal(card.dataset.embedEnd, String(ref.start + expected.length));
    if (initial.startsWith('![[Lecture #1]')) {
      const reparsed = embedRanges(card.dataset.embedSource)[0];
      assert.equal(resolver.resolve(reparsed).ok, true, 'Renamed embed must still resolve to Lecture #1');
    }
  }

  // 2. When onRename returns false, DOM dataset, title.textContent, and currentReference remain 100% untouched!
  const rejSrc = '![[Lecture #1|Keep Me]]{pdf=omit}';
  const rejRef = embedRanges(rejSrc)[0];
  let editedRef = null;
  const rejCard = createEmbedCard(doc, {
    reference: rejRef,
    resolved: { ok: true, kind: 'note', noteId: 'lec1', label: 'Lecture #1', source: 'Content' },
    onRename() { return false; },
    onEdit(cur) { editedRef = cur; },
  });
  rejCard.startEmbedRename();
  rejCard.embedTitleInput.value = 'Should Not Stick';
  rejCard.commitEmbedRename();
  assert.equal(rejCard.dataset.embedSource, rejSrc, 'Rejected rename must not mutate dataset.embedSource');
  assert.equal(rejCard.dataset.embedEnd, String(rejRef.end), 'Rejected rename must not mutate dataset.embedEnd');
  assert.equal(rejCard.embedTitle.textContent, 'Keep Me', 'Rejected rename must not mutate title.textContent');
  rejCard.children[0].children[3].children[2].dispatch('click'); // edit button receives original ref
  assert.equal(editedRef.source, rejSrc, 'currentReference must remain original after rejected rename');

  // 3. If onRename synchronously calls card.updateEmbed({ reference: freshRef }), commitRename must not overwrite it
  const syncSrc = '![[Lecture #1]]{pdf=omit}';
  const syncRef = embedRanges(syncSrc)[0];
  const freshRef = { ...embedRanges('![[Lecture #1|FromEditor]]{pdf=omit}')[0], start: 42, end: 42 + 34 };
  let syncCard;
  syncCard = createEmbedCard(doc, {
    reference: syncRef,
    resolved: { ok: true, kind: 'note', noteId: 'lec1', label: 'Lecture #1', source: 'Content' },
    onRename() {
      syncCard.updateEmbed({ reference: freshRef, preserveContent: true });
      return true;
    },
  });
  syncCard.startEmbedRename();
  syncCard.embedTitleInput.value = 'FromEditor';
  syncCard.commitEmbedRename();
  assert.equal(syncCard.dataset.embedStart, '42', 'Authoritative synchronous updateEmbed must not be clobbered');
  assert.equal(syncCard.dataset.embedEnd, String(42 + 34));

  // 4. Verify app.mjs uses rawRef (ref.reference) and guards stale source ranges before splicing
  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /rawRef=typeof currentRef\?\.reference==='string'\?currentRef\.reference\.trim\(\):''/);
  assert.match(appSrc, /activeNote\(\)\.source\.slice\(currentRef\.start,currentRef\.end\)!==currentRef\.source\)return false/);
});

// ============================================================================
// 81.6 (H-06) — BusyTeX WASM trap poisons worker, emits fatal:true & auto-recovers
// ============================================================================

test('81.6 (H-06): axiom-busytex-worker.js poisons on WASM trap (not on ordinary exit_code=1) and BusyTexEngineAdapter auto-recovers on fatal:true', async () => {
  // Part A: Execute REAL axiom-busytex-worker.js in a sandboxed vm context with a mock Emscripten Module
  const workerCode = readAsset('tex', 'busytex', 'axiom-busytex-worker.js');
  const posted = [];
  const memFiles = new Map();
  let mode = 'syntax-error';
  let pipelineTerminated = false;

  const fakeFS = {
    filesystems: { MEMFS: {} },
    analyzePath(p) { return { exists: memFiles.has(p), object: { mount: { mountpoint: p === '/project' ? '/project' : '/' } } }; },
    unmount() {},
    mount() {},
    chdir() {},
    readFile(p, opts) {
      const val = memFiles.get(p);
      if (val === undefined) throw new Error('ENOENT: ' + p);
      if (opts?.encoding === 'utf8') return typeof val === 'string' ? val : new TextDecoder().decode(val);
      return val instanceof Uint8Array ? val : new TextEncoder().encode(String(val));
    },
    writeFile(p, data) { memFiles.set(p, data); },
    mkdir() {},
    unlink(p) { memFiles.delete(p); },
    readdir(dir) {
      const prefix = dir.endsWith('/') ? dir : dir + '/';
      const out = new Set();
      for (const k of memFiles.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length);
          const seg = rest.split('/')[0];
          if (seg) out.add(seg);
        }
      }
      return [...out];
    },
    stat(p) { return { mode: memFiles.has(p) ? 0o100644 : 0o040755 }; },
    isDir(m) { return (m & 0o040000) === 0o040000; },
    isFile(m) { return (m & 0o100000) === 0o100000; },
  };
  const fakePATH = {
    basename(p) { return String(p).split('/').pop() || ''; },
    dirname(p) { const parts = String(p).split('/'); parts.pop(); return parts.join('/') || '.'; },
    join(...xs) { return xs.filter(x => x && x !== '.').join('/').replace(/\/+/g, '/'); },
  };
  const headerBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const heap = new Uint8Array(16);
  heap.set(headerBytes);

  const fakeModule = {
    FS: fakeFS,
    PATH: fakePATH,
    HEAPU8: heap,
    callMainWithRedirects() {
      // Mutate heap to prove restore happens on non-throwing return
      fakeModule.HEAPU8.fill(0xff);
      if (mode === 'syntax-error') {
        memFiles.set('main.log', '! Undefined control sequence.\nl.1 \\nope\n');
        return { exit_code: 1, stdout: '! Undefined control sequence.', stderr: '' };
      }
      if (mode === 'wasm-trap') {
        throw new WebAssembly.RuntimeError('unreachable');
      }
      if (mode === 'heap-shrunk') {
        fakeModule.HEAPU8 = new Uint8Array(2);
        return { exit_code: 0, stdout: '', stderr: '' };
      }
      memFiles.set('main.pdf', new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]));
      memFiles.set('main.log', 'Output written on main.pdf (1 page).');
      return { exit_code: 0, stdout: 'Output written on main.pdf', stderr: '' };
    },
  };

  class FakeBusytexPipeline {
    constructor() {
      this.project_dir = '/project';
      this.texmflog = '/tmp/texmf.log';
      this.missfontlog = '/tmp/missfont.log';
      this.mem_header_size = headerBytes.byteLength;
      this.fmt = { xetex: 'xelatex.fmt', luahbtex: 'luahblatex.fmt' };
      this.env = {};
      this.preload_data_packages_js = [];
      this.error_messages_fatal = ['Fatal error occurred'];
      this.error_messages_all = ['Fatal error occurred', 'no output PDF file produced'];
      this.Module = Promise.resolve(fakeModule);
    }
    reload_module() { return Promise.resolve(fakeModule); }
    mkdir_p() {}
    remove(_fs, p) { memFiles.delete(p); }
    read_all_text(_fs, p) { return memFiles.has(p) ? fakeFS.readFile(p, { encoding: 'utf8' }) : ''; }
    read_all_bytes(_fs, p) { return memFiles.has(p) ? fakeFS.readFile(p) : null; }
    _needs_rerun() { return false; }
    terminate() { pipelineTerminated = true; this.Module = null; }
  }
  FakeBusytexPipeline.ScriptLoaderWorker = 'worker';

  const sandbox = {
    console,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    Map,
    Set,
    Promise,
    Error,
    WebAssembly,
    performance,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    JSON,
    BusytexPipeline: FakeBusytexPipeline,
    importScripts() {},
    postMessage(msg) { posted.push(msg); },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(workerCode, sandbox);

  // Init worker
  await sandbox.onmessage({ data: { cmd: 'init', dataPackageUrl: 'fake://pack' } });
  assert.equal(posted.at(-1).cmd, 'ready');
  assert.equal(sandbox.axiomWorkerPoisoned, false);

  // 1. Ordinary LaTeX error (exit_code: 1) restores HEAPU8 and does NOT poison worker
  mode = 'syntax-error';
  await sandbox.onmessage({ data: { cmd: 'compile', id: 1, driver: 'luahbtex_bibtex8', mainTexPath: 'main.tex', files: [{ path: 'main.tex', contents: '\\nope' }], bibtex: false } });
  const r1 = posted.at(-1);
  assert.equal(r1.id, 1);
  assert.notEqual(r1.fatal, true, 'Ordinary LaTeX error must NOT mark worker fatal');
  assert.equal(sandbox.axiomWorkerPoisoned, false);
  assert.deepEqual(Array.from(fakeModule.HEAPU8.slice(0, headerBytes.length)), Array.from(headerBytes), 'HEAPU8 header must be restored');
  assert.deepEqual(Array.from(fakeModule.HEAPU8.slice(headerBytes.length)), new Array(8).fill(0), 'HEAPU8 tail must be zeroed');

  // 2. WASM trap inside callMainWithRedirects poisons worker, cleans up state, and emits fatal: true
  mode = 'wasm-trap';
  await sandbox.onmessage({ data: { cmd: 'compile', id: 2, driver: 'luahbtex_bibtex8', mainTexPath: 'main.tex', files: [{ path: 'main.tex', contents: '\\bad' }], bibtex: false } });
  const r2 = posted.at(-1);
  assert.equal(r2.id, 2);
  assert.equal(r2.status, -254);
  assert.equal(r2.fatal, true, 'WASM RuntimeError must post fatal: true');
  assert.match(r2.log, /unreachable/i);
  assert.equal(sandbox.axiomWorkerPoisoned, true);
  assert.equal(pipelineTerminated, true);
  assert.equal(sandbox.pipeline, null);
  assert.equal(sandbox.axiomMemHeader, null);

  // 3. Any follow-up message arriving at the poisoned worker immediately posts fatal: true
  await sandbox.onmessage({ data: { cmd: 'compile', id: 3, driver: 'luahbtex_bibtex8', mainTexPath: 'main.tex', files: [{ path: 'main.tex', contents: 'ok' }], bibtex: false } });
  const r3 = posted.at(-1);
  assert.equal(r3.id, 3);
  assert.equal(r3.status, -254);
  assert.equal(r3.fatal, true);

  // 4. Corrupted/shrunk HEAPU8 during heap reset also poisons worker and emits fatal: true
  pipelineTerminated = false;
  fakeModule.HEAPU8 = new Uint8Array(16);
  fakeModule.HEAPU8.set(headerBytes);
  await sandbox.onmessage({ data: { cmd: 'init', dataPackageUrl: 'fake://pack' } });
  mode = 'heap-shrunk';
  await sandbox.onmessage({ data: { cmd: 'compile', id: 4, driver: 'luahbtex_bibtex8', mainTexPath: 'main.tex', files: [{ path: 'main.tex', contents: 'ok' }], bibtex: false } });
  const r4 = posted.at(-1);
  assert.equal(r4.id, 4);
  assert.equal(r4.status, -254);
  assert.equal(r4.fatal, true);
  assert.equal(sandbox.axiomWorkerPoisoned, true);

  // Part B: SharedBusyTexHost / BusyTexEngineAdapter terminates poisoned worker on fatal:true and auto-recovers for queued + next compile
  const prevWorker = globalThis.Worker;
  const spawned = [];
  class RecoveringWorker {
    constructor() {
      this.index = spawned.length;
      this.terminated = false;
      spawned.push(this);
    }
    postMessage(msg) {
      if (msg.cmd === 'init') {
        queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { cmd: 'ready' } }); });
        return;
      }
      if (msg.cmd === 'compile') {
        queueMicrotask(() => {
          if (this.terminated) return;
          if (this.index === 0) {
            this.onmessage?.({ data: { cmd: 'compile', id: msg.id, status: -254, fatal: true, pdf: null, aux: '', positions: '', log: 'RuntimeError: unreachable' } });
          } else {
            this.onmessage?.({ data: { cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]).buffer, aux: '', positions: '', log: '' } });
          }
        });
      }
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = RecoveringWorker;
  const adapter = new BusyTexEngineAdapter({ driver: 'xelatex', isolated: true, dataPackageUrl: 'fake://data', bundleProvider: async () => ({ bundle: new ArrayBuffer(0), index: {} }) });
  try {
    // Queue Job 1 (traps worker 0) and Job 2 (valid follow-up edit) concurrently
    const p1 = adapter.compile('BAD_TRAP_DOC');
    const p2 = adapter.compile('GOOD_FOLLOWUP_DOC');
    const [res1, res2] = await Promise.all([p1, p2]);
    assert.equal(res1.status, -254);
    assert.match(res1.log, /unreachable/);
    assert.equal(spawned[0].terminated, true, 'Poisoned worker 0 must be terminated immediately on fatal: true');
    assert.equal(res2.status, 0, 'Queued valid Job 2 must cleanly spawn fresh worker 1 and succeed');
    assert.ok(res2.pdf && res2.pdf.byteLength === 4);
    assert.equal(spawned.length, 2);
    assert.equal(spawned[1].terminated, false);
  } finally {
    adapter.close();
    if (prevWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevWorker;
  }
});

// ============================================================================
// 81.7 (H-07) — SharedBusyTexHost.terminate() drains _jobQueue & prevents orphaned worker respawn
// ============================================================================

test('81.7 (H-07): terminate(), adapter.close(), and destroySharedBusyTexHost() drain queued jobs immediately and never respawn orphaned BusyTeX workers', async () => {
  const prevWorker = globalThis.Worker;
  const spawned = [];
  let holdNextCompile = true;
  let releaseFirst = null;

  class QueuedTestWorker {
    constructor() {
      this.terminated = false;
      this.compiles = [];
      spawned.push(this);
    }
    postMessage(msg) {
      if (msg.cmd === 'init') {
        queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { cmd: 'ready' } }); });
        return;
      }
      if (msg.cmd === 'compile') {
        this.compiles.push(msg);
        if (holdNextCompile) {
          holdNextCompile = false;
          releaseFirst = () => {
            if (!this.terminated) {
              this.onmessage?.({ data: { cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]).buffer, log: '' } });
            }
          };
        } else {
          queueMicrotask(() => {
            if (!this.terminated) {
              this.onmessage?.({ data: { cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]).buffer, log: '' } });
            }
          });
        }
      }
    }
    terminate() { this.terminated = true; }
  }

  globalThis.Worker = QueuedTestWorker;
  try {
    // 1. Isolated adapter.close() while 2 jobs are queued must cancel all queued jobs and spawn ZERO new workers
    const iso = new BusyTexEngineAdapter({ driver: 'xelatex', isolated: true, dataPackageUrl: 'fake://data', bundleProvider: async () => ({ bundle: new ArrayBuffer(0), index: {} }) });
    await iso.load();
    assert.equal(spawned.length, 1);
    const j1 = iso.compile('ACTIVE');
    const j2 = iso.compile('QUEUED_A');
    const j3 = iso.compile('QUEUED_B');
    await new Promise(r => setTimeout(r, 10));
    iso.close();
    const [r1, r2, r3] = await Promise.all([j1, j2, j3]);
    assert.equal(r1.status, -254);
    assert.equal(r2.status, -254);
    assert.equal(r2.superseded, true);
    assert.equal(r3.status, -254);
    assert.equal(r3.superseded, true);
    await new Promise(r => setTimeout(r, 25));
    assert.equal(spawned.length, 1, 'adapter.close() must NEVER respawn a second worker from queued jobs');
    assert.equal(spawned[0].terminated, true);

    // 2. Shared host: closing ONLY xelatex cancels queued xelatex jobs without breaking lualatex;
    //    then destroySharedBusyTexHost() permanently disposes the shared host with zero worker respawn!
    destroySharedBusyTexHost();
    spawned.length = 0;
    holdNextCompile = true;
    releaseFirst = null;
    const prevLocation = globalThis.location;
    globalThis.location = { origin: 'http://localhost' };
    try {
      const xe = new BusyTexEngineAdapter({ driver: 'xelatex', bundleProvider: async () => ({ bundle: new ArrayBuffer(0), index: {} }) });
      const lua = new BusyTexEngineAdapter({ driver: 'lualatex', bundleProvider: async () => ({ bundle: new ArrayBuffer(0), index: {} }) });
      assert.strictEqual(xe.host, lua.host, 'non-isolated xelatex and lualatex share defaultSharedHost');
      const sharedHostRef = xe.host;

      const luaRunning = lua.compile('LUA_ACTIVE');
      const xeQueued = xe.compile('XE_QUEUED');
      const luaQueued = lua.compile('LUA_QUEUED');
      await new Promise(r => setTimeout(r, 15));
      assert.equal(spawned.length, 1);

      // Closing only xe cancels xeQueued without killing shared host for lua
      xe.close();
      releaseFirst();
      const [lr1, xr1, lr2] = await Promise.all([luaRunning, xeQueued, luaQueued]);
      assert.equal(lr1.status, 0);
      assert.equal(xr1.status, -254);
      assert.equal(xr1.superseded, true);
      assert.equal(lr2.status, 0, 'lualatex must keep working after xelatex adapter closes');
      assert.equal(spawned.length, 1);

      // Now queue jobs on lua and call destroySharedBusyTexHost()
      holdNextCompile = true;
      releaseFirst = null;
      const luaActive2 = lua.compile('LUA_SHUTDOWN_1');
      const luaQueued2 = lua.compile('LUA_SHUTDOWN_2');
      await new Promise(r => setTimeout(r, 10));
      destroySharedBusyTexHost();
      const [s1, s2] = await Promise.all([luaActive2, luaQueued2]);
      assert.equal(s1.status, -254);
      assert.equal(s2.status, -254);
      assert.equal(s2.superseded, true);
      await new Promise(r => setTimeout(r, 25));
      assert.equal(spawned.length, 1, 'destroySharedBusyTexHost() must NEVER spawn an orphaned worker');
      assert.equal(spawned[0].terminated, true);

      // Permanently disposed host refuses subsequent load() and compile() without spawning
      await assert.rejects(() => sharedHostRef.load(), /shut down/i);
      const afterDispose = await sharedHostRef.compile('lualatex', 'POST_SHUTDOWN');
      assert.equal(afterDispose.status, -254);
      assert.equal(afterDispose.superseded, true);
      assert.equal(spawned.length, 1, 'Disposed host must never spawn a worker on late load/compile');

      // A brand-new BusyTexEngineAdapter allocates a fresh shared host cleanly
      const fresh = new BusyTexEngineAdapter({ driver: 'xelatex', bundleProvider: async () => ({ bundle: new ArrayBuffer(0), index: {} }) });
      assert.notStrictEqual(fresh.host, sharedHostRef);
      destroySharedBusyTexHost();
    } finally {
      if (prevLocation === undefined) delete globalThis.location; else globalThis.location = prevLocation;
    }
  } finally {
    destroySharedBusyTexHost();
    if (prevWorker === undefined) delete globalThis.Worker; else globalThis.Worker = prevWorker;
  }
});
