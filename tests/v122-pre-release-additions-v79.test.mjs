import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {Worker} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {formatLatexTitle, hasLatexInTitle, plainFilenameFromTitle} from '../app/src/main/assets/core.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {collectActiveAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {storeEmbedAttachments} from '../app/src/main/assets/embed-integration.mjs';
import {
  samePortableNoteExtras,
  copyPortableNoteExtras,
  mergeBackupRenderProjects,
} from '../app/src/main/assets/vault-backup-v26.mjs';
import {
  createRenderProject,
  getRenderProject,
  getNoteRenderProjectId,
  renderNoteDisplayName,
  registerRenderProjectAttachment,
  getRenderProjectAttachments,
  listRenderProjectFiles,
  readRenderProjectFile,
  saveRenderProjectFile,
  deleteRenderProjectFile,
  buildRenderProjectFileResources,
  renderProjectFilesScope,
  buildRenderFileTree,
  buildRenderTreeTexResources,
  resolveRenderAttachmentPlan,
  resolveRenderRootNote,
  resolveRenderSubfileByInput,
  setRenderMainNoteId,
  createRenderFolder,
  renameRenderFolder,
  deleteRenderFolder,
  assignFileToRenderFolder,
  setRenderAttachmentDisplayName,
  renderTreeRevision,
  renderTreeStructureRevision,
} from '../app/src/main/assets/render-file-tree.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';

const require = createRequire(import.meta.url);
const {VaultStore} = require('../desktop/vault-store.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = rel => fs.readFileSync(path.join(ASSETS, rel), 'utf8');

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
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

class NodeTeXWorker {
  constructor(url) {
    this.thread = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      {eval: true, workerData: fileURLToPath(url)}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { this.thread.terminate(); }
}

// ============================================================================
// 79.1 (Item 1): Sized Delimiter Auto-Pairing (\big, \Big, \bigg, \Bigg + l/r)
// ============================================================================

test('79.1 (Item 1): \\big/\\Big/\\bigg/\\Bigg (and directional l->r) auto-pair (), [], \\{\\} with centered cursor, Backspace, overtype, and scope checks', () => {
  const assist = createEditorAssist();
  const typeSeq = (initial, startPos, text) => {
    let value = initial, start = startPos, end = startPos;
    assist.reset(value);
    for (const ch of text) {
      const plan = assist.edit(value, {start, end}, {type: 'insertText', text: ch});
      if (plan) {
        if (!plan.navigationOnly) value = value.slice(0, plan.range.start) + plan.text + value.slice(plan.range.end);
        start = plan.range.start + plan.selectionStart;
        end = plan.range.start + plan.selectionEnd;
      } else {
        value = value.slice(0, start) + ch + value.slice(end);
        start = end = start + ch.length;
      }
    }
    return {value, start, end};
  };

  // 1. All 24 symmetric & directional combinations
  const pairs = [
    ['big', 'big'], ['Big', 'Big'], ['bigg', 'bigg'], ['Bigg', 'Bigg'],
    ['bigl', 'bigr'], ['Bigl', 'Bigr'], ['biggl', 'biggr'], ['Biggl', 'Biggr'],
  ];
  const delims = [
    ['(', ')'],
    ['[', ']'],
    ['\\{', '\\}'],
  ];
  for (const [openCmd, closeCmd] of pairs) {
    for (const [openDelim, closeDelim] of delims) {
      const openFull = `\\${openCmd}${openDelim}`;
      const closeFull = `\\${closeCmd}${closeDelim}`;
      const r = typeSeq('$$', 1, openFull);
      assert.equal(r.value, `$${openFull}${closeFull}$`, `pairing for ${openFull}`);
      assert.equal(r.start, 1 + openFull.length, `cursor centered after ${openFull}`);
      assert.equal(r.end, r.start);
      assert.equal(r.value.slice(0, r.start) + '|' + r.value.slice(r.end), `$${openFull}|${closeFull}$`);

      // Empty Backspace deletes the full opening + closing command pair
      const bs = assist.edit(r.value, {start: r.start, end: r.end}, {type: 'backspace'});
      assert.ok(bs, `Backspace deletes empty pair for ${openFull}`);
      assert.equal(r.value.slice(0, bs.range.start) + bs.text + r.value.slice(bs.range.end), '$$');
    }
  }

  // 2. Typing content then closing command absorbs/overtypes without duplicating closer
  const ot1 = typeSeq('$$', 1, '\\Big(x+y\\Big)');
  assert.equal(ot1.value, '$\\Big(x+y\\Big)$');
  assert.equal(ot1.start, ot1.value.length - 1);

  const ot2 = typeSeq('$$', 1, '\\bigg\\{a,b\\bigg\\}');
  assert.equal(ot2.value, '$\\bigg\\{a,b\\bigg\\}$');
  assert.equal(ot2.start, ot2.value.length - 1);

  const ot3 = typeSeq('$$', 1, '\\Bigl[k\\Bigr]');
  assert.equal(ot3.value, '$\\Bigl[k\\Bigr]$');
  assert.equal(ot3.start, ot3.value.length - 1);

  // 3. Repairing an opener before an already-written surplus closer does NOT duplicate closer OR fall through to () / [] / \{\}
  const repParen = typeSeq('$\\Big x \\Big)$', 5, '(');
  assert.equal(repParen.value, '$\\Big( x \\Big)$');
  const repBracket = typeSeq('$\\Bigl x \\Bigr]$', 6, '[');
  assert.equal(repBracket.value, '$\\Bigl[ x \\Bigr]$');
  const repBrace = typeSeq('$\\bigg\\ x \\bigg\\}$', 7, '{');
  assert.equal(repBrace.value, '$\\bigg\\{ x \\bigg\\}$');

  // 4. Outer-scope closer does NOT prevent inner nesting from pairing cleanly
  const nested = typeSeq('$\\Big(  \\Big)$', 7, '\\Big(');
  assert.equal(nested.value, '$\\Big( \\Big(\\Big) \\Big)$');

  // 5. Negative cases: unescaped \Big{ stays ordinary {}, \\Big( is escaped, \big\( is not sized, \bigskip( is unrelated, comment is opaque, \bigl\langle unchanged
  const rawBrace = typeSeq('$$', 1, '\\Big{');
  assert.equal(rawBrace.value, '$\\Big{}$', 'unescaped \\Big{ uses normal {} grouping, not \\Big\\}');
  assert.equal(typeSeq('$$', 1, '\\\\Big(').value, '$\\\\Big()$');
  assert.equal(typeSeq('$$', 1, '\\big\\(').value, '$\\big\\($', 'escaped \\( after \\big inside math is not sized-paired');
  assert.equal(typeSeq('$$', 1, '\\bigskip(').value, '$\\bigskip()$');
  assert.equal(typeSeq('% \\Big', 6, '(').value, '% \\Big(');
  assert.equal(typeSeq('$\\bigl\\langl$', 12, 'e').value, '$\\bigl\\langle$');
});

// ============================================================================
// 79.2 (Item 2): Isolated Render Projects & Independent File Trees
// ============================================================================

test('79.2 (Item 2): Isolated Render projects maintain separate file trees, identically named subfiles/styles/figures, and zero legacy leakage', async () => {
  const store = {
    info: {id: 'v1', name: 'Research Vault', token: 'tok-v79'},
    current: {
      notes: [
        {id: 'note-ordinary', title: 'Ordinary Note', source: '![](attachments/note-pic.png)', preamble: ''},
        {id: 'legacy-main', kind: 'render', title: 'Legacy Main', source: '\\documentclass{article}\\begin{document}Legacy\\end{document}'},
      ],
      settings: {
        renderFileTree: {
          folders: ['legacy-figs'],
          fileFolders: {'attachment:attachments/legacy-pic.png': 'legacy-figs'},
          attachmentDisplayNames: {'attachments/legacy-pic.png': 'plot.png'},
        },
      },
    },
    attachments: new Map(),
    save() { return true; },
  };

  // Create two isolated Render projects (simulating "+ New document" twice)
  const projA = createRenderProject(store, {name: 'Paper Alpha', mainNoteId: 'a-main'});
  const projB = createRenderProject(store, {name: 'Paper Beta', mainNoteId: 'b-main'});
  assert.notEqual(projA.id, projB.id);

  store.current.notes.push(
    {id: 'a-main', kind: 'render', renderProjectId: projA.id, title: 'Paper Alpha', source: '\\documentclass{article}\\usepackage{macros}\\begin{document}\\input{chapters/intro}\\includegraphics{figures/plot.png}\\end{document}'},
    {id: 'a-sub', kind: 'render', renderProjectId: projA.id, title: 'intro.tex', renderFolder: 'chapters', source: 'Alpha intro body'},
    {id: 'b-main', kind: 'render', renderProjectId: projB.id, title: 'Paper Beta', source: '\\documentclass{article}\\usepackage{macros}\\begin{document}\\input{chapters/intro}\\includegraphics{figures/plot.png}\\end{document}'},
    {id: 'b-sub', kind: 'render', renderProjectId: projB.id, title: 'intro (Paper Beta).tex', renderFileName: 'intro.tex', renderFolder: 'chapters', source: 'Beta intro body'},
  );
  assignFileToRenderFolder(store, 'note:a-sub', 'chapters', {projectId: projA.id});
  assignFileToRenderFolder(store, 'note:b-sub', 'chapters', {projectId: projB.id});

  // Save identically named macros.sty and refs.bib into Project A and Project B
  saveRenderProjectFile(store, projA.id, {name: 'macros.sty', source: '\\newcommand{\\projtag}{ALPHA-ONLY}'});
  saveRenderProjectFile(store, projA.id, {name: 'refs.bib', source: '@article{alpha2026,title={Alpha}}'});
  saveRenderProjectFile(store, projB.id, {name: 'macros.sty', source: '\\newcommand{\\projtag}{BETA-ONLY}'});
  saveRenderProjectFile(store, projB.id, {name: 'refs.bib', source: '@article{beta2026,title={Beta}}'});

  // Register identically named figures/plot.png (backed by distinct vault attachments) in each project
  registerRenderProjectAttachment(store, projA.id, 'attachments/plot-a.png', {folder: 'figures', displayName: 'plot.png'});
  registerRenderProjectAttachment(store, projB.id, 'attachments/plot-b.png', {folder: 'figures', displayName: 'plot.png'});

  const allVaultAtts = storeEmbedAttachments(store);
  const attPaths = allVaultAtts.map(a => a.path);
  assert.ok(attPaths.includes('attachments/plot-a.png') && attPaths.includes('attachments/plot-b.png'));

  // Build File Trees for Project A, Project B, and Legacy ('')
  const treeA = buildRenderFileTree({
    notes: store.current.notes,
    projectFiles: listRenderProjectFiles(store, projA.id).files,
    attachments: getRenderProjectAttachments(store, projA.id, allVaultAtts),
    treeState: getRenderProject(store, projA.id).fileTree,
    projectId: projA.id,
  });
  const treeB = buildRenderFileTree({
    notes: store.current.notes,
    projectFiles: listRenderProjectFiles(store, projB.id).files,
    attachments: getRenderProjectAttachments(store, projB.id, allVaultAtts),
    treeState: getRenderProject(store, projB.id).fileTree,
    projectId: projB.id,
  });
  const treeLegacy = buildRenderFileTree({
    notes: store.current.notes,
    projectFiles: [],
    attachments: getRenderProjectAttachments(store, '', allVaultAtts),
    treeState: store.current.settings.renderFileTree,
    projectId: '',
  });

  const collectKeys = node => {
    const out = node.files.map(f => `${f.folder ? f.folder + '/' : ''}${f.name}[${f.key}]`);
    for (const sub of node.folders) out.push(...collectKeys(sub));
    return out;
  };
  const keysA = collectKeys(treeA.root);
  const keysB = collectKeys(treeB.root);
  const keysLegacy = collectKeys(treeLegacy.root);

  assert.ok(keysA.includes('Paper Alpha.tex[note:a-main]'));
  assert.ok(keysA.includes('chapters/intro.tex[note:a-sub]'));
  assert.ok(keysA.includes('macros.sty[project:macros.sty]'));
  assert.ok(keysA.includes('figures/plot.png[attachment:attachments/plot-a.png]'));
  assert.equal(keysA.some(k => k.includes('b-main') || k.includes('b-sub') || k.includes('plot-b') || k.includes('legacy-main') || k.includes('note-pic')), false, 'Project A has zero bleed from Project B, Legacy, or Notes');

  assert.ok(keysB.includes('Paper Beta.tex[note:b-main]'));
  assert.ok(keysB.includes('chapters/intro.tex[note:b-sub]'), 'Project B displays clean intro.tex via renderFileName despite vault-unique note.title');
  assert.ok(keysB.includes('macros.sty[project:macros.sty]'));
  assert.ok(keysB.includes('figures/plot.png[attachment:attachments/plot-b.png]'));
  assert.equal(keysB.some(k => k.includes('a-main') || k.includes('a-sub') || k.includes('plot-a') || k.includes('legacy-main') || k.includes('note-pic')), false, 'Project B has zero bleed from Project A, Legacy, or Notes');

  assert.ok(keysLegacy.includes('Legacy Main.tex[note:legacy-main]'));
  assert.ok(keysLegacy.includes('legacy-figs/plot.png[attachment:attachments/legacy-pic.png]'));
  assert.equal(keysLegacy.some(k => k.includes('plot-a') || k.includes('plot-b') || k.includes('a-main') || k.includes('b-main')), false, 'Legacy tree excludes isolated Render projects');

  // Verify resolveRenderRootNote, resolveRenderSubfileByInput, and renderNoteDisplayName stay strictly scoped
  assert.equal(resolveRenderRootNote(store, store.current.notes.find(n => n.id === 'a-sub'))?.id, 'a-main');
  assert.equal(resolveRenderRootNote(store, store.current.notes.find(n => n.id === 'b-sub'))?.id, 'b-main');
  assert.equal(resolveRenderSubfileByInput('chapters/intro.tex', store, 'a-main')?.id, 'a-sub');
  assert.equal(resolveRenderSubfileByInput('chapters/intro.tex', store, 'b-main')?.id, 'b-sub');
  assert.equal(renderNoteDisplayName(store.current.notes.find(n => n.id === 'b-sub')), 'intro.tex');
  assert.equal(getNoteRenderProjectId(store.current.notes.find(n => n.id === 'legacy-main')), '');

  // Folder CRUD in Project B never touches Project A or Legacy
  const revABefore = renderTreeRevision(store, projA.id);
  const structABefore = renderTreeStructureRevision(store, projA.id);
  createRenderFolder(store, 'appendices', {projectId: projB.id});
  renameRenderFolder(store, 'chapters', 'sections', {projectId: projB.id});
  assert.equal(renderTreeRevision(store, projA.id), revABefore, 'Project A revision untouched by Project B folder edits');
  assert.equal(renderTreeStructureRevision(store, projA.id), structABefore, 'Project A structure untouched by Project B folder edits');
  assert.equal(store.current.notes.find(n => n.id === 'a-sub').renderFolder, 'chapters');
  assert.equal(store.current.notes.find(n => n.id === 'b-sub').renderFolder, 'sections');
  deleteRenderFolder(store, 'appendices', {projectId: projB.id});

  // setRenderMainNoteId scopes cleanly per project
  setRenderMainNoteId(store, 'b-main', {projectId: projB.id});
  assert.equal(getRenderProject(store, projB.id).mainNoteId, 'b-main');
  assert.equal(getRenderProject(store, projA.id).mainNoteId, 'a-main');
  assert.equal(store.current.settings.renderMainNoteId, undefined);

  // Project files UI scope adapter operates strictly on Project A
  const scopeA = renderProjectFilesScope(store, projA.id);
  assert.match(scopeA.subtitle, /Paper Alpha/);
  assert.equal((await scopeA.read('macros.sty')).file.source, '\\newcommand{\\projtag}{ALPHA-ONLY}');
  assert.equal((await readRenderProjectFile(store, projB.id, 'macros.sty')).file.source, '\\newcommand{\\projtag}{BETA-ONLY}');
  assert.throws(() => saveRenderProjectFile(store, projA.id, {name: 'main.tex', source: 'x'}), /\.sty.*\.cls.*\.bib/i);
  assert.throws(() => saveRenderProjectFile(store, projA.id, {name: 'main.bib', source: 'x'}), /protected LaTeX filename/i);
  await scopeA.remove({name: 'refs.bib'});
  assert.equal(listRenderProjectFiles(store, projA.id).files.some(f => f.name === 'refs.bib'), false);
  assert.equal(listRenderProjectFiles(store, projB.id).files.some(f => f.name === 'refs.bib'), true, 'Deleting refs.bib from Project A keeps Project B refs.bib intact');

  // Rollback safety when store.save() fails on isolated project file save
  store.save = () => false;
  store.error = 'Simulated read-only disk';
  assert.throws(() => saveRenderProjectFile(store, projA.id, {name: 'extra.sty', source: '% test'}), /Simulated read-only disk/);
  assert.equal(listRenderProjectFiles(store, projA.id).files.some(f => f.name === 'extra.sty'), false);
});

// ============================================================================
// 79.3 (Item 2): REAL PDFLaTeX WASM Cross-Project Isolation Proof
// ============================================================================

test('79.3 (Item 2): REAL PDFLaTeX WASM compiles Project A and Project B with identically named macros.sty, chapters/intro.tex, and figures/plot.png with zero bleed', async () => {
  const pngA = makeValidPng(2, 2, [220, 40, 40]); // 2x2 red PNG for Project A
  const pngB = makeValidPng(6, 6, [40, 80, 220]); // 6x6 blue PNG for Project B

  const store = {
    info: {id: 'v1', name: 'WASM Vault', token: 'tok-wasm'},
    current: {notes: [], settings: {}},
    save() { return true; },
  };
  const projA = createRenderProject(store, {name: 'Paper A', mainNoteId: 'a-main'});
  const projB = createRenderProject(store, {name: 'Paper B', mainNoteId: 'b-main'});

  const sharedMain = [
    '\\documentclass{article}',
    '\\usepackage{graphicx}',
    '\\usepackage{macros}',
    '\\begin{document}',
    'Tag: \\projtag.',
    '\\input{chapters/intro}',
    '\\includegraphics[width=2cm]{figures/plot.png}',
    '\\end{document}',
    '',
  ].join('\n');

  store.current.notes.push(
    {id: 'a-main', kind: 'render', renderProjectId: projA.id, title: 'Paper A', source: sharedMain},
    {id: 'a-sub', kind: 'render', renderProjectId: projA.id, title: 'intro.tex', renderFolder: 'chapters', source: 'Subfile from Alpha.'},
    {id: 'b-main', kind: 'render', renderProjectId: projB.id, title: 'Paper B', source: sharedMain},
    {id: 'b-sub', kind: 'render', renderProjectId: projB.id, title: 'intro (Paper B).tex', renderFileName: 'intro.tex', renderFolder: 'chapters', source: 'Subfile from Beta.'},
  );
  assignFileToRenderFolder(store, 'note:a-sub', 'chapters', {projectId: projA.id});
  assignFileToRenderFolder(store, 'note:b-sub', 'chapters', {projectId: projB.id});
  saveRenderProjectFile(store, projA.id, {name: 'macros.sty', source: '\\ProvidesPackage{macros}\n\\newcommand{\\projtag}{ALPHA-MACRO-OK}\n'});
  saveRenderProjectFile(store, projB.id, {name: 'macros.sty', source: '\\ProvidesPackage{macros}\n\\newcommand{\\projtag}{BETA-MACRO-OK}\n'});
  registerRenderProjectAttachment(store, projA.id, 'attachments/plot-a.png', {folder: 'figures', displayName: 'plot.png'});
  registerRenderProjectAttachment(store, projB.id, 'attachments/plot-b.png', {folder: 'figures', displayName: 'plot.png'});

  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const pdfLatex = new AxiomTeXEngine({timeoutMs: 25000});
  try {
    const allBytes = {'attachments/plot-a.png': pngA, 'attachments/plot-b.png': pngB};
    const allKnown = [{path: 'attachments/plot-a.png'}, {path: 'attachments/plot-b.png'}];

    const compileProject = async (mainId, pid) => {
      const pf = buildRenderProjectFileResources(store, pid);
      const subRes = buildRenderTreeTexResources(store, mainId, {projectId: pid});
      const plan = resolveRenderAttachmentPlan(sharedMain, store, allKnown, {projectId: pid});
      const files = {};
      for (const p of plan.attachmentPaths) files[p] = allBytes[p];
      const res = await pdfLatex.compile(sharedMain, {
        files,
        fileAliases: plan.fileAliases,
        texResources: [...subRes, ...pf.texResources],
      });
      return {res, plan, subRes, pf};
    };

    const runA = await compileProject('a-main', projA.id);
    const runB = await compileProject('b-main', projB.id);

    assert.equal(runA.res.status, 0, `Project A compile failed:\n${runA.res.log}`);
    assert.equal(runB.res.status, 0, `Project B compile failed:\n${runB.res.log}`);
    assert.deepEqual(runA.plan.attachmentPaths, ['attachments/plot-a.png']);
    assert.deepEqual(runB.plan.attachmentPaths, ['attachments/plot-b.png']);
    assert.equal(runA.subRes.every(r => r.noteId === 'a-sub'), true, 'Project A mounts ONLY a-sub');
    assert.equal(runB.subRes.every(r => r.noteId === 'b-sub'), true, 'Project B mounts ONLY b-sub');

    const pdfA = Buffer.from(runA.res.pdf).toString('latin1');
    const pdfB = Buffer.from(runB.res.pdf).toString('latin1');
    assert.match(pdfA, /\/Subtype\s*\/Image[\s\S]{0,160}\/Width\s+2\b[\s\S]{0,80}\/Height\s+2\b/, 'Project A PDF embeds 2x2 PNG (plot-a.png)');
    assert.doesNotMatch(pdfA, /\/Subtype\s*\/Image[\s\S]{0,160}\/Width\s+6\b/, 'Project A PDF never embeds Project B 6x6 PNG');
    assert.match(pdfB, /\/Subtype\s*\/Image[\s\S]{0,160}\/Width\s+6\b[\s\S]{0,80}\/Height\s+6\b/, 'Project B PDF embeds 6x6 PNG (plot-b.png)');
    assert.doesNotMatch(pdfB, /\/Subtype\s*\/Image[\s\S]{0,160}\/Width\s+2\b/, 'Project B PDF never embeds Project A 2x2 PNG');
  } finally {
    pdfLatex.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// 79.4 (Item 2): Portable Backup, Active Attachments & .tex Export Isolation
// ============================================================================

test('79.4 (Item 2): Portable backup, collectActiveAttachmentPaths, and VaultStore.exportTex preserve isolated Render projects accurately', () => {
  // 1. copyPortableNoteExtras & samePortableNoteExtras preserve Render project metadata
  const n1 = {kind: 'render', renderProjectId: 'rp-1', renderFolder: 'chapters', renderFileName: 'intro.tex'};
  const n2 = {kind: 'render', renderProjectId: 'rp-2', renderFolder: 'chapters', renderFileName: 'intro.tex'};
  assert.equal(samePortableNoteExtras(n1, n2), false);
  const copied = copyPortableNoteExtras(n1, {});
  assert.equal(copied.renderProjectId, 'rp-1');
  assert.equal(copied.renderFolder, 'chapters');
  assert.equal(copied.renderFileName, 'intro.tex');
  assert.equal(samePortableNoteExtras(n1, copied), true);

  // 2. collectActiveAttachmentPaths resolves per-project custom folders + .sty references while skipping unreferenced files
  const vaultSnap = {
    notes: [
      {id: 'a1', kind: 'render', renderProjectId: 'rp-A', title: 'A', source: '\\includegraphics{figsA/curve.png}'},
      {id: 'b1', kind: 'render', renderProjectId: 'rp-B', title: 'B', source: '\\includegraphics{figsB/curve.png}'},
    ],
    settings: {
      renderProjects: {
        'rp-A': {
          id: 'rp-A', name: 'A', mainNoteId: 'a1',
          fileTree: {folders: ['figsA'], fileFolders: {'attachment:attachments/a-curve.png': 'figsA', 'attachment:attachments/unused-a.png': 'figsA'}, attachmentDisplayNames: {'attachments/a-curve.png': 'curve.png'}, collapsedFolders: []},
          attachments: ['attachments/a-curve.png', 'attachments/unused-a.png'],
          projectFiles: [{name: 'brand.sty', source: '\\newcommand{\\mylogo}{\\includegraphics{figsA/logo.png}}', hash: 'h1'}],
        },
        'rp-B': {
          id: 'rp-B', name: 'B', mainNoteId: 'b1',
          fileTree: {folders: ['figsB'], fileFolders: {'attachment:attachments/b-curve.png': 'figsB'}, attachmentDisplayNames: {'attachments/b-curve.png': 'curve.png'}, collapsedFolders: []},
          attachments: ['attachments/b-curve.png'],
          projectFiles: [],
        },
      },
    },
  };
  vaultSnap.settings.renderProjects['rp-A'].fileTree.fileFolders['attachment:attachments/a-logo.png'] = 'figsA';
  vaultSnap.settings.renderProjects['rp-A'].fileTree.attachmentDisplayNames['attachments/a-logo.png'] = 'logo.png';
  vaultSnap.settings.renderProjects['rp-A'].attachments.push('attachments/a-logo.png');

  const activeAtts = collectActiveAttachmentPaths(vaultSnap).sort();
  assert.deepEqual(activeAtts, ['attachments/a-curve.png', 'attachments/a-logo.png', 'attachments/b-curve.png']);

  // 3. mergeBackupRenderProjects handles project ID collisions, noteIdMap, and attachmentMap remaps cleanly
  const currentProjects = {
    'rp-1': {
      id: 'rp-1', name: 'Existing Project', mainNoteId: 'orig-1',
      fileTree: {folders: ['figs'], fileFolders: {'note:orig-1': 'figs'}, attachmentDisplayNames: {}, collapsedFolders: []},
      attachments: ['attachments/orig.png'],
      projectFiles: [{name: 'orig.sty', source: '% orig', hash: 'ho'}],
    },
  };
  const incomingProjects = {
    'rp-1': {
      id: 'rp-1', name: 'Imported Project', mainNoteId: 'inc-1',
      fileTree: {folders: ['ch'], fileFolders: {'note:inc-1': 'ch', 'attachment:attachments/inc.png': 'ch'}, attachmentDisplayNames: {'attachments/inc.png': 'diagram.png'}, collapsedFolders: []},
      attachments: ['attachments/inc.png'],
      projectFiles: [{name: 'inc.sty', source: '% inc', hash: 'hi'}],
    },
  };
  const combinedNotes = [
    {id: 'orig-1', kind: 'render', renderProjectId: 'rp-1', title: 'Existing'},
    {id: 'new-1', kind: 'render', renderProjectId: 'rp-1', title: 'Imported'},
  ];
  const merged = mergeBackupRenderProjects(currentProjects, incomingProjects, {
    noteIdMap: new Map([['inc-1', 'new-1']]),
    attachmentMap: new Map([['attachments/inc.png', 'attachments/inc-remapped.png']]),
    notes: combinedNotes,
    importedIds: new Set(['new-1']),
    id: () => 'remapped-id',
  });
  assert.ok(merged['rp-1'], 'existing project preserved untouched');
  assert.equal(merged['rp-1'].name, 'Existing Project');
  const newPid = combinedNotes[1].renderProjectId;
  assert.equal(newPid, 'rp-remapped-id', 'colliding imported project receives new ID and updates imported note');
  assert.equal(merged[newPid].mainNoteId, 'new-1');
  assert.equal(merged[newPid].fileTree.fileFolders['note:new-1'], 'ch');
  assert.equal(merged[newPid].fileTree.fileFolders['attachment:attachments/inc-remapped.png'], 'ch');
  assert.equal(merged[newPid].fileTree.attachmentDisplayNames['attachments/inc-remapped.png'], 'diagram.png');
  assert.deepEqual(merged[newPid].attachments, ['attachments/inc-remapped.png']);

  // 4. Desktop VaultStore.exportTex resolves figures/plot.png strictly to Project B's attachment even when attachments/plot.png (Project A) exists on disk
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v79-export-'));
  try {
    const vs = new VaultStore({userData: path.join(tmpDir, 'ud')});
    const vDir = path.join(tmpDir, 'vault');
    fs.mkdirSync(vDir, {recursive: true});
    vs.openFolder(vDir);
    const pngA = makeValidPng(2, 2, [200, 10, 10]);
    const pngB = makeValidPng(5, 5, [10, 10, 200]);
    const impA = vs.importAttachment({vaultToken: vs.token, name: 'plot.png', base64: Buffer.from(pngA).toString('base64')});
    const impB = vs.importAttachment({vaultToken: vs.token, name: 'plot-b.png', base64: Buffer.from(pngB).toString('base64')});
    assert.equal(impA.ok && impB.ok, true);
    const vd = JSON.parse(vs.read());
    const srcB = '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{figures/plot.png}\n\\end{document}\n';
    vd.notes.push(
      {id: 'proj-a-doc', kind: 'render', renderProjectId: 'rp-A', title: 'Doc A', source: '\\documentclass{article}\\begin{document}\\includegraphics{figures/plot.png}\\end{document}'},
      {id: 'proj-b-doc', kind: 'render', renderProjectId: 'rp-B', title: 'Doc B', source: srcB},
    );
    vd.settings.renderProjects = {
      'rp-A': {id: 'rp-A', name: 'Doc A', mainNoteId: 'proj-a-doc', fileTree: {folders: ['figures'], fileFolders: {['attachment:' + impA.path]: 'figures'}, attachmentDisplayNames: {[impA.path]: 'plot.png'}, collapsedFolders: []}, attachments: [impA.path], projectFiles: []},
      'rp-B': {id: 'rp-B', name: 'Doc B', mainNoteId: 'proj-b-doc', fileTree: {folders: ['figures'], fileFolders: {['attachment:' + impB.path]: 'figures'}, attachmentDisplayNames: {[impB.path]: 'plot.png'}, collapsedFolders: []}, attachments: [impB.path], projectFiles: []},
    };
    assert.equal(vs.save(JSON.stringify(vd), vs.token), true);
    const outTex = path.join(tmpDir, 'doc-b-export.tex');
    const expRes = vs.exportTex(outTex, srcB, vs.token);
    assert.equal(expRes.ok, true);
    assert.equal(expRes.attachments, 1);
    const exportedAttPath = path.join(tmpDir, 'attachments', path.basename(impB.path));
    assert.ok(fs.existsSync(exportedAttPath), 'Exported Project B exact figure (plot-b.png), not Project A plot.png');
    assert.deepEqual(new Uint8Array(fs.readFileSync(exportedAttPath)), pngB);
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

// ============================================================================
// 79.5 (Item 3): MINIMIZED Label Removed From Minimized-Panes Tray
// ============================================================================

test('79.5 (Item 3): workspace.mjs refreshTray() omits MINIMIZED text label while keeping aria-label and restore chips', () => {
  const ws = readAsset('workspace.mjs');
  const wsCss = readAsset('workspace.css');
  const craftCss = readAsset('ui-craft.css');

  assert.match(ws, /tray\.setAttribute\('aria-label','Minimized panes'\)/, 'Accessible tray label preserved');
  assert.doesNotMatch(ws, /minimized-label/, 'minimized-label span removed from workspace.mjs');
  assert.doesNotMatch(ws, /textContent='Minimized'/, 'MINIMIZED label text removed from refreshTray()');
  assert.match(ws, /function refreshTray\(\)\{tray\.replaceChildren\(\);const hidden=panes\.filter\(pane=>pane\.state\.minimized\);tray\.hidden=!hidden\.length;if\(!hidden\.length\)return;for\(const pane of hidden\)/, 'refreshTray populates restore buttons directly');
  assert.doesNotMatch(wsCss, /\.minimized-label\b/, 'unused .minimized-label rule removed from workspace.css');
  assert.doesNotMatch(craftCss, /\.minimized-label\b/, 'unused .minimized-label rule removed from ui-craft.css');
  assert.match(wsCss, /\.minimized-panes button\b/, 'restore chip styles preserved in workspace.css');
  assert.match(craftCss, /\.minimized-panes button\b/, 'restore chip styles preserved in ui-craft.css');
});

// ============================================================================
// 79.6 (Item 4B): LaTeX Title Preview Row Surgically Removed; PDF Title Intact
// ============================================================================

test('79.6 (Item 4B): Header .note-title-preview row removed while PDF LaTeX title typesetting and export filename prompt stay 100% intact', () => {
  const appSrc = readAsset('app.mjs');
  const styleCss = readAsset('style.css');
  const hoverCss = readAsset('toolbar-hover-menus.css');

  assert.doesNotMatch(appSrc, /note-title-preview/, 'Entire .note-title-preview row removed from app.mjs');
  assert.doesNotMatch(appSrc, /LaTeX title/, 'LaTeX title badge text removed from app.mjs');
  assert.doesNotMatch(styleCss, /note-title-preview/, 'Unused .note-title-preview CSS removed from style.css');
  assert.doesNotMatch(hoverCss, /note-title-preview/, 'Unused .note-title-preview CSS removed from toolbar-hover-menus.css');

  // Verify PDF LaTeX title rendering & filename sanitization remain 100% intact
  const rawTitle = 'Lebesgue Spaces or $L^{p}$ spaces (Nov 4)';
  assert.equal(hasLatexInTitle(rawTitle), true);
  const formatted = formatLatexTitle(rawTitle);
  assert.match(formatted, /\$L\^\{p\}\$/, 'formatLatexTitle preserves LaTeX math for PDF');
  const docTex = makeNoteDocument('Body text', {title: rawTitle});
  assert.match(docTex, /Lebesgue Spaces or \$L\^\{p\}\$ spaces \(Nov 4\)/, 'PDF document still typesets LaTeX title');
  assert.equal(plainFilenameFromTitle(rawTitle), 'Lebesgue-Spaces-or-spaces-Nov-4');
  assert.match(appSrc, /download-name-modal/, 'Download filename modal preserved');
  assert.match(appSrc, /promptDownloadFilename/, 'Download filename prompt preserved');
});
