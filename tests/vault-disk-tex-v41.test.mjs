import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';

import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {createNoteTransaction} from '../app/src/main/assets/workspace-model.mjs';
import {newBeamerNote} from '../app/src/main/assets/beamer-workspace.mjs';

const require = createRequire(import.meta.url);
const {VaultStore, formatManagedNoteTex, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

const PNG_1X1_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQcJgAAAFEAOFFsrbIAAAAAElFTkSuQmCC';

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

async function compileWithWasm(tex, options = {}) {
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const engine = new AxiomTeXEngine({timeoutMs: 20000});
  try {
    return await engine.compile(tex, options);
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
}

function makeTempVault(t, prefix = 'axioma-v41-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const folder = path.join(root, 'Vault');
  fs.mkdirSync(folder, {recursive: true});
  const store = new VaultStore({userData: path.join(root, 'profile')});
  const opened = store.openFolder(folder);
  assert.equal(opened.ok, true);
  return {root, folder, store, token: opened.vault.token};
}

// ============================================================================
// 2.1: Image embeds on disk .tex use standard graphicx options & compile cleanly
// ============================================================================

test('2.1: disk .tex image embeds omit adjustbox max width, use standard graphicx keys, and compile cleanly with WASM PDFLaTeX', async t => {
  const {folder, store} = makeTempVault(t, 'axioma-v41-21-');
  const imported = store.importAttachment({vaultToken: store.token, name: 'diagram.png', base64: PNG_1X1_BASE64});
  assert.equal(imported.ok, true);

  const source = [
    'Before image.',
    `![[${imported.path}|Commutative Diagram]]{pdf=include}`,
    `![[${imported.path}|Omitted Copy]]{pdf=omit}`,
    'After image.',
  ].join('\n');

  const payload = {
    schemaVersion: 1,
    activeId: 'img-note',
    settings: {fontSize: 21, preamble: ''},
    notes: [{id: 'img-note', title: 'Diagram Note', source, preamble: '', updatedAt: '2026-11-19T00:00:00.000Z'}],
  };
  assert.equal(store.save(JSON.stringify(payload), store.token), true, store.lastError);

  const state = JSON.parse(fs.readFileSync(path.join(folder, '.axiom', 'state.json'), 'utf8'));
  const diskTex = fs.readFileSync(path.join(folder, state.files['img-note'].path), 'utf8');

  assert.doesNotMatch(diskTex, /max width\s*=/);
  assert.ok(diskTex.includes(`\\includegraphics[width=\\linewidth,height=0.72\\textheight,keepaspectratio]{${imported.path}}`));
  assert.doesNotMatch(diskTex, /Omitted Copy/);
  assert.equal(unwrapManagedNoteTex(diskTex).source, source);

  // Real WASM PDFLaTeX compile of the exact disk .tex file
  const pngBytes = new Uint8Array(fs.readFileSync(path.join(folder, imported.path)));
  const compiled = await compileWithWasm(diskTex, {files: {[imported.path]: pngBytes}});
  assert.equal(compiled.status, 0, `Disk .tex with image embed failed to compile:\n${compiled.log}`);
  assert.ok(compiled.pdf && compiled.pdf.length > 1000);
});

// ============================================================================
// 2.2: Granular embed selectors & comment/verbatim/math-safe parsing on disk .tex
// ============================================================================

test('2.2: disk .tex honors granular embed selectors, preserves comments/verbatim, and keeps embed preambles outside user preamble markers', t => {
  const targetSource = [
    '\\section{Alpha Section}',
    'Alpha body paragraph.',
    '\\begin{theorem}[Compactness]',
    'Every open cover of $K \\subset \\K$ has a finite subcover.',
    '\\end{theorem}',
    '\\section{Beta Section}',
    'Beta secret text that must not leak into theorem or Alpha embeds.',
  ].join('\n');

  const hostSource = [
    'See [[Target|the compactness reference]].',
    '![[Target#theorem-1|Key Result]]{pdf=include}',
    '![[Target#Alpha Section]]{pdf=include}',
    '![[Target#lines=L1-L2]]{pdf=include}',
    '![[Target]]{pdf=omit}',
    '% ![[Target]]{pdf=include} and [[CommentedLink]]',
    '\\begin{verbatim}',
    '![[Target]]{pdf=include}',
    '[[VerbatimLink]]',
    '\\newtheorem{verbonly}{VerbOnly}',
    '\\end{verbatim}',
  ].join('\n');

  const hostPreamble = '\\newcommand{\\HostCmd}{H}';
  const targetPreamble = '\\newcommand{\\K}{\\mathbb{K}}';
  const vaultData = {
    schemaVersion: 1,
    activeId: 'host',
    settings: {fontSize: 21, preamble: ''},
    notes: [
      {id: 'target', title: 'Target', source: targetSource, preamble: targetPreamble, updatedAt: '2026-11-19T00:00:00.000Z'},
      {id: 'host', title: 'Host Note', source: hostSource, preamble: hostPreamble, updatedAt: '2026-11-19T00:00:00.000Z'},
    ],
  };

  const diskTex = formatManagedNoteTex(vaultData.notes[1], vaultData);
  const beginDoc = diskTex.indexOf('\\begin{document}');
  assert.ok(beginDoc > 0);
  const preamblePart = diskTex.slice(0, beginDoc);
  const bodyPart = diskTex.slice(beginDoc);

  // Granular embeds included ONLY targeted excerpts, never Beta Section
  assert.ok(bodyPart.includes('Every open cover of $K \\subset \\K$ has a finite subcover.'));
  assert.ok(bodyPart.includes('Alpha body paragraph.'));
  assert.ok(!bodyPart.includes('Beta secret text'));

  // Prose wiki link rendered, comment & verbatim preserved literally
  assert.ok(bodyPart.includes('\\textit{the compactness reference}'));
  assert.ok(bodyPart.includes('% ![[Target]]{pdf=include} and [[CommentedLink]]'));
  assert.ok(bodyPart.includes('\\begin{verbatim}\n![[Target]]{pdf=include}\n[[VerbatimLink]]\n\\newtheorem{verbonly}{VerbOnly}\n\\end{verbatim}'));
  assert.ok(!preamblePart.includes('\\newtheorem{verbonly}{VerbOnly}'));

  // Lossless round-trip: unwrapManagedNoteTex recovers exact hostSource & ONLY hostPreamble
  const unwrapped = unwrapManagedNoteTex(diskTex);
  assert.equal(unwrapped.source, hostSource);
  assert.equal(unwrapped.preamble, hostPreamble);
});

test('2.2: full-document notes ignore commented \\begin{document} and unwrap cleanly even after external edits', () => {
  const fullSource = [
    '\\documentclass{article}',
    '% Example: \\begin{document} inside comment',
    '\\begin{document}',
    'Actual document body.',
    '\\end{document}',
  ].join('\n');
  const note = {id: 'full', title: 'Full Doc', source: fullSource, preamble: '\\newcommand{\\F}{\\mathbb{F}}'};
  const diskTex = formatManagedNoteTex(note, {notes: [note], settings: {preamble: ''}});

  // Preamble inserted AFTER the commented \begin{document} and BEFORE the real \begin{document}
  const commentIdx = diskTex.indexOf('% Example: \\begin{document}');
  const preIdx = diskTex.indexOf('% --- AxiomaTeX Note Preamble ---');
  const realBeginIdx = diskTex.indexOf('\n\\begin{document}\n');
  assert.ok(commentIdx >= 0 && preIdx > commentIdx && realBeginIdx > preIdx);

  // Untouched unwrap recovers exact fullSource & preamble
  const unwrapped = unwrapManagedNoteTex(diskTex);
  assert.equal(unwrapped.source, fullSource);
  assert.equal(unwrapped.preamble, '\\newcommand{\\F}{\\mathbb{F}}');

  // External body edit preserves \documentclass{article} and comment prefix
  const externallyEdited = diskTex.replace('Actual document body.', 'Externally edited body.');
  const unwrappedEdited = unwrapManagedNoteTex(externallyEdited);
  assert.ok(unwrappedEdited.source.includes('\\documentclass{article}'));
  assert.ok(unwrappedEdited.source.includes('Externally edited body.'));
  assert.equal(unwrappedEdited.preamble, '\\newcommand{\\F}{\\mathbb{F}}');
});

// ============================================================================
// 2.3: Metadata-only & embed-target edits update managed disk .tex without converting unmanaged files
// ============================================================================

test('2.3: metadata-only edits and embedded-target edits refresh managed disk .tex while leaving unmanaged files untouched', t => {
  const {folder, store} = makeTempVault(t, 'axioma-v41-23-');

  // Create an unmanaged external file first
  const externalPath = path.join(folder, 'External.tex');
  fs.writeFileSync(externalPath, 'Original unmanaged source.');
  const reloaded = store.reload(store.token);
  const data = JSON.parse(reloaded.raw);
  const extNote = data.notes.find(n => n.title === 'External');
  assert.ok(extNote);

  // Add managed target + host notes
  data.notes.push(
    {
      id: 'target',
      title: 'Lemma Bank',
      source: '\\begin{lemma}[Initial]\nOld lemma statement.\n\\end{lemma}',
      preamble: '',
      updatedAt: '2026-11-19T00:00:00.000Z',
    },
    {
      id: 'managed',
      title: 'Main Paper',
      source: 'Proof uses:\n![[Lemma Bank#lemma-1]]{pdf=include}',
      preamble: '',
      updatedAt: '2026-11-19T00:00:00.000Z',
    }
  );
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);

  const readManaged = () => {
    const st = JSON.parse(fs.readFileSync(path.join(folder, '.axiom', 'state.json'), 'utf8'));
    return fs.readFileSync(path.join(folder, st.files.managed.path), 'utf8');
  };

  // 1. Metadata-only edit on unmanaged file (title + pdfSettings) must NOT touch or convert it
  extNote.title = 'External Renamed Metadata';
  extNote.pdfSettings = {paper: 'a4', fontSize: 11, lineSpacing: 1.4, orientation: 'portrait', margins: {top: 20, right: 20, bottom: 20, left: 20}};
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  const stAfterExtMeta = JSON.parse(fs.readFileSync(path.join(folder, '.axiom', 'state.json'), 'utf8'));
  assert.equal(stAfterExtMeta.files[extNote.id].managed, false);
  assert.equal(fs.readFileSync(externalPath, 'utf8'), 'Original unmanaged source.');

  // 2. Title edit on managed note refreshes disk .tex
  const managed = data.notes.find(n => n.id === 'managed');
  managed.title = 'Revised Paper Title';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.ok(readManaged().includes('Revised Paper Title'));

  // 3. pdfSettings edit (A4 + hidden title) refreshes disk .tex
  managed.pdfSettings = {paper: 'a4', fontSize: 10, lineSpacing: 1.5, orientation: 'portrait', margins: {top: 25, right: 20, bottom: 25, left: 20}, titleSize: 'none'};
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  let tex = readManaged();
  assert.ok(tex.includes('\\documentclass[10pt]{extarticle}'));
  assert.ok(tex.includes('paperwidth=210mm,paperheight=297mm,top=25mm,right=20mm,bottom=25mm,left=20mm'));
  assert.ok(tex.includes('\\linespread{1.5}'));
  assert.ok(!tex.includes('Revised Paper Title'));

  // 4. pdfAppearance edit refreshes disk .tex
  managed.pdfAppearance = {fontFamily: 'palatino', paperColor: '#faf6ee', textColorMode: 'auto', textColor: '#000000'};
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  assert.ok(readManaged().includes('\\pagecolor[HTML]{FAF6EE}'));

  // 5. documentIdentity edit refreshes disk .tex
  managed.documentIdentity = {
    author: {enabled: true, showAuthor: true, names: 'Ada Lovelace', affiliation: 'Analytical Engine Lab', date: '2026', showTitle: true, align: 'center', titleFont: 'document', titleSize: 22, titleBold: true, titleItalic: false, authorFont: 'document', authorSize: 12, authorBold: false, authorItalic: false, colorMode: 'auto', color: '#000000'},
    watermark: {enabled: true, text: 'DRAFT', colorMode: 'auto', color: '#777777', opacity: 0.12, fontSize: 48, angle: 35, pages: 'all', fontFamily: 'sans'},
  };
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  tex = readManaged();
  assert.ok(tex.includes('\\AxiomaTeXDocumentHeader'));
  assert.ok(tex.includes('Ada Lovelace'));
  assert.ok(tex.includes('DRAFT'));

  // 6. Editing the embedded target note's source refreshes the host note's disk .tex!
  const target = data.notes.find(n => n.id === 'target');
  target.source = '\\begin{lemma}[Updated]\nBrand new lemma statement.\n\\end{lemma}';
  assert.equal(store.save(JSON.stringify(data), store.token), true, store.lastError);
  tex = readManaged();
  assert.ok(tex.includes('Brand new lemma statement.'));
  assert.ok(!tex.includes('Old lemma statement.'));
});

// ============================================================================
// 2.4: Custom geometry, pdfAppearance, documentIdentity, userDefinedNames() & WASM compile
// ============================================================================

test('2.4: disk .tex emits exact A4 landscape geometry, appearance, identity, skips user-defined inferred packages, and compiles with WASM PDFLaTeX', async () => {
  const note = {
    id: 'geo-note',
    title: 'Topology on $X_n$',
    preamble: [
      '\\newcommand{\\bm}[1]{\\mathbf{#1}}',
      '\\newcommand{\\mathscr}[1]{\\mathcal{#1}}',
    ].join('\n'),
    source: 'For $\\bm{v} \\in \\mathscr{F}$, we have $\\cancel{0} = 0$.',
    pdfSettings: {
      paper: 'a4',
      orientation: 'landscape',
      fontSize: 11,
      lineSpacing: 1.35,
      margins: {top: 18, right: 20, bottom: 18, left: 20},
      titleSize: 24,
    },
    pdfAppearance: {
      fontFamily: 'lmodern',
      paperColor: '#f8f4e8',
      textColorMode: 'auto',
      textColor: '#000000',
    },
    documentIdentity: {
      author: {enabled: true, showAuthor: true, names: 'Emmy Noether', affiliation: 'Gottingen', date: '1921', showTitle: true, align: 'center', titleFont: 'document', titleSize: 24, titleBold: true, titleItalic: false, authorFont: 'document', authorSize: 12, authorBold: false, authorItalic: true, colorMode: 'auto', color: '#000000'},
      watermark: {enabled: true, text: 'PREPRINT', colorMode: 'auto', color: '#777777', opacity: 0.1, fontSize: 44, angle: 30, pages: 'all', fontFamily: 'sans'},
    },
  };

  const diskTex = formatManagedNoteTex(note, {notes: [note], settings: {preamble: ''}});
  const beginDoc = diskTex.indexOf('\\begin{document}');
  const preamblePart = diskTex.slice(0, beginDoc);

  // Geometry matches A4 landscape (297 x 210) + custom margins + lineSpacing + fontSize
  assert.ok(preamblePart.includes('\\documentclass[11pt]{extarticle}'));
  assert.ok(preamblePart.includes('paperwidth=297mm,paperheight=210mm,top=18mm,right=20mm,bottom=18mm,left=20mm'));
  assert.ok(preamblePart.includes('\\linespread{1.35}'));

  // pdfAppearance & documentIdentity present
  assert.ok(preamblePart.includes('\\pagecolor[HTML]{F8F4E8}'));
  assert.ok(preamblePart.includes('Emmy Noether'));
  assert.ok(preamblePart.includes('PREPRINT'));
  assert.ok(diskTex.slice(beginDoc).includes('\\AxiomaTeXDocumentHeader'));

  // userDefinedNames() respected: bm & mathrsfs NOT inferred because user defined \bm and \mathscr, while cancel IS inferred
  assert.ok(!preamblePart.includes('\\usepackage{bm}'));
  assert.ok(!preamblePart.includes('\\usepackage{mathrsfs}'));
  assert.ok(preamblePart.includes('\\usepackage{cancel}'));

  // Real WASM PDFLaTeX compile proves generated disk .tex compiles cleanly!
  const compiled = await compileWithWasm(diskTex);
  assert.equal(compiled.status, 0, `Generated disk .tex failed WASM compile:\n${compiled.log}`);
  assert.ok(compiled.pdf && compiled.pdf.length > 2000);
});

// ============================================================================
// 2.5: scan() loads external preambles even when note.preamble was undefined,
//      excludes project-files/, and keeps imported-notes/ working
// ============================================================================

test('2.5: scan() ingests external preamble edits when note.preamble was undefined, skips project-files/, and keeps imported-notes/', t => {
  const {folder, store} = makeTempVault(t, 'axioma-v41-25-');

  // Save a note with preamble === undefined AND a Markdown-imported note
  const initialData = {
    schemaVersion: 1,
    activeId: 'n1',
    settings: {fontSize: 21, preamble: ''},
    notes: [
      {id: 'n1', title: 'Undefined Preamble Note', source: 'Initial body.', updatedAt: '2026-11-19T00:00:00.000Z'},
      {
        id: 'n2',
        title: 'Imported Lecture',
        source: 'Imported content.',
        preamble: '',
        markdownImport: {schemaVersion: 1, path: 'lectures/week1.md'},
        updatedAt: '2026-11-19T00:00:00.000Z',
      },
    ],
  };
  assert.equal(store.save(JSON.stringify(initialData), store.token), true, store.lastError);

  const state = JSON.parse(fs.readFileSync(path.join(folder, '.axiom', 'state.json'), 'utf8'));
  const n1File = path.join(folder, state.files.n1.path);
  assert.equal(state.files.n2.path, 'imported-notes/lectures/week1.tex');

  // 1. Externally inject a note preamble block into n1's managed disk .tex
  const diskTex = fs.readFileSync(n1File, 'utf8');
  const editedDisk = diskTex.replace(
    '\\begin{document}',
    '% --- AxiomaTeX Note Preamble ---\n\\newcommand{\\Z}{\\mathbb{Z}}\n% --- End AxiomaTeX Note Preamble ---\n\\begin{document}'
  ).replace('Initial body.', 'Edited body with $\\Z$.');
  fs.writeFileSync(n1File, editedDisk);

  // 2. Drop companion .tex/.md files inside project-files/ (must be ignored by scan!)
  fs.mkdirSync(path.join(folder, 'project-files'), {recursive: true});
  fs.writeFileSync(path.join(folder, 'project-files', 'helper-doc.tex'), 'Companion doc in project-files');
  fs.writeFileSync(path.join(folder, 'project-files', 'README.md'), '# Project files readme');

  // 3. Drop an extra untracked .md file inside imported-notes/ (must still be scanned!)
  fs.writeFileSync(path.join(folder, 'imported-notes', 'extra-import.md'), 'Extra imported note.');

  const reloaded = store.reload(store.token);
  const reloadedData = JSON.parse(reloaded.raw);

  // External preamble captured even though n1.preamble started as undefined!
  const reloadedN1 = reloadedData.notes.find(n => n.id === 'n1');
  assert.equal(reloadedN1.preamble, '\\newcommand{\\Z}{\\mathbb{Z}}');
  assert.equal(reloadedN1.source, 'Edited body with $\\Z$.');

  // project-files/ contents were NOT imported as notes
  assert.equal(reloadedData.notes.some(n => n.title === 'helper-doc' || n.title === 'README'), false);

  // imported-notes/ tracked note was NOT duplicated, and untracked file inside imported-notes/ WAS discovered
  assert.equal(reloadedData.notes.filter(n => n.title === 'Imported Lecture').length, 1);
  assert.equal(reloadedData.notes.some(n => n.title === 'extra-import'), true);
});

// ============================================================================
// 2.6: Strict preamble isolation for newly created notes + legacy fallback compatibility
// ============================================================================

test('2.6: newly created notes explicitly set preamble: "" and do not inherit legacy vault.settings.preamble, while existing legacy notes retain fallback', () => {
  const legacySettings = {fontSize: 21, preamble: '\\newcommand{\\LegacyOnly}{\\mathbb{L}}'};

  // 1. Backwards compatibility when preamble is omitted in createNoteTransaction
  const compatVault = {notes: [], activeId: ''};
  const compatTx = createNoteTransaction(compatVault, 'Legacy Caller', {id: 'c1', updatedAt: 'fixed'});
  assert.deepEqual(compatTx.note, {id: 'c1', title: 'Legacy Caller', source: '', updatedAt: 'fixed'});

  // 2. New note created with explicit preamble: '' is strictly isolated from legacy vault.settings.preamble
  const vault = {
    schemaVersion: 1,
    activeId: 'legacy-existing',
    settings: legacySettings,
    notes: [
      {id: 'legacy-existing', title: 'Old Note', source: 'Uses $\\LegacyOnly$.', updatedAt: '2026-01-01T00:00:00.000Z'},
    ],
  };
  const tx = createNoteTransaction(vault, 'Brand New Note', {id: 'new-1', preamble: '', updatedAt: '2026-11-19T00:00:00.000Z'});
  assert.equal(tx.note.preamble, '');

  // Existing legacy note still gets fallback; newly created note does NOT
  const legacyTex = formatManagedNoteTex(vault.notes[0], vault);
  const newTex = formatManagedNoteTex(tx.note, vault);
  assert.ok(legacyTex.includes('\\newcommand{\\LegacyOnly}{\\mathbb{L}}'));
  assert.ok(!newTex.includes('\\LegacyOnly'));

  // 3. Render note never inherits vault.settings.preamble even if preamble is undefined
  const renderNote = {id: 'r1', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\n\\begin{document}\nRender\n\\end{document}'};
  const renderTex = formatManagedNoteTex(renderNote, vault);
  assert.ok(!renderTex.includes('\\LegacyOnly'));

  // 4. newBeamerNote sets preamble: '' explicitly
  const mockStore = {current: {notes: [], settings: {fontSize: 21, preamble: legacySettings.preamble}}, save: () => true};
  const deck = newBeamerNote(mockStore, 'Isolated Deck');
  assert.equal(deck.preamble, '');

  // 5. Verify all renderer note-creation sites explicitly isolate new notes with preamble: ''
  const workspaceSrc = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  const beamerSrc = fs.readFileSync(path.join(ASSETS, 'beamer-workspace.mjs'), 'utf8');
  const pdfSrc = fs.readFileSync(path.join(ASSETS, 'pdf-workspace.mjs'), 'utf8');

  assert.match(workspaceSrc, /createNoteTransaction\([\s\S]*?preamble:kind==='render'\?undefined:''/);
  assert.match(appSrc, /isRender\?\{kind:'render'\}:\{preamble:''\}/);
  assert.match(appSrc, /const created=\{id:uid\(\),title,source:'',preamble:'',updatedAt:now\(\)\}/);
  assert.match(beamerSrc, /const note=\{id:uid\(\),title,\.\.\.deck,preamble:'',updatedAt:now\(\)\}/);
  assert.match(pdfSrc, /else if\(note\.preamble===undefined\)note\.preamble=''/);
});
