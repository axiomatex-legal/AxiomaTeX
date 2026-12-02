'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {randomUUID, createHash, webcrypto} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {VaultStore} = require('../desktop/vault-store.cjs');
const {PDFStore} = require('../desktop/pdf-store.cjs');
const {ProjectFileStore} = require('../desktop/project-files.cjs');
const assetsPath = path.resolve(__dirname, '../app/src/main/assets');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-pdf-integrated-v26-')), vault = new VaultStore({userData: path.join(base, 'profile')}), project = new ProjectFileStore({vaultStore: vault, assetsPath});
  const pdfs = new PDFStore({vaultStore: vault, assetsPath, debounceMs: 1, getResources: ({vaultToken, notes}) => {
    const paths = [...new Set(notes.map(note => note.source + '\n' + note.effectivePreamble).join('\n').match(/attachments\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi) || [])];
    return {attachments: vault.readAttachments({vaultToken, paths}).files, projectFiles: project.snapshot(vaultToken).files};
  }}); vault.pdfs = pdfs; pdfs.activate();
  t.after(async () => { await pdfs.close(); fs.rmSync(base, {recursive: true, force: true}); });
  const lib = await import(pathToFileURL(path.join(assetsPath, 'vendor/pdf-lib.mjs')).href), pdf = await lib.PDFDocument.create(); pdf.addPage([400, 500]).drawText('A proof of outer measure', {x: 30, y: 400}); const original = Buffer.from(await pdf.save());
  const exporter = await import(pathToFileURL(path.join(assetsPath, 'pdf-annotation-export.mjs')).href);
  const id = randomUUID(), imported = await pdfs.ensure({vaultToken: vault.token, documentId: id, name: 'External original.pdf', base64: original.toString('base64')});
  const document = {id, kind: 'pdf', title: 'External original', source: '', pdfDocument: {...imported.pdfDocument, annotations: [{id: 'anchor', quote: 'outer measure', color: '#ffe66d', highlight: true, segments: [{page: 1, quads: [[30, 420, 170, 420, 30, 390, 170, 390]]}]}]}};
  const annotation = {id: randomUUID(), kind: 'annotation', title: 'Proof annotation', source: 'First derivation: $m^*(A)$.', pdfAnnotation: {documentId: id, anchorId: 'anchor'}};
  const data = {schemaVersion: 1, notes: [document, annotation], activeId: annotation.id, settings: {preamble: '\\newcommand{\\measure}{m^*}'}};
  const save = next => { assert.equal(vault.save(JSON.stringify(next), vault.token), true, vault.lastError); return next; };
  save(data); assert.equal((await pdfs.flush({vaultToken: vault.token, documentId: id})).state, 'ready');
  return {base, vault, project, pdfs, original, exporter, document, annotation, data, save};
}

test('Vault save refuses orphan PDF annotations before changing files or history', async t => {
  const f = await fixture(t), before = f.vault.read(), metadata = fs.readFileSync(path.join(f.vault.active.path, '.axiom/state.json'));
  assert.equal(f.vault.state.files[f.document.id], undefined, 'PDF nodes should not create empty .tex notes');
  const historyBefore = JSON.stringify(f.vault.history.backup({vaultToken: f.vault.token}));
  assert.equal(f.vault.save(JSON.stringify({...f.data, notes: [f.annotation]}), f.vault.token), false); assert.match(f.vault.lastError, /connected/);
  assert.equal(f.vault.read(), before); assert.deepEqual(fs.readFileSync(path.join(f.vault.active.path, '.axiom/state.json')), metadata); assert.equal(JSON.stringify(f.vault.history.backup({vaultToken: f.vault.token})), historyBefore);
  const altered = {...f.annotation, pdfAnnotation: {...f.annotation.pdfAnnotation, anchorId: 'nonexistent'}};
  assert.equal(f.vault.save(JSON.stringify({...f.data, notes: [f.document, altered]}), f.vault.token), false); assert.equal(f.vault.read(), before);
});

test('Annotation history restores full source and mandatory PDF link through the normal save transaction', async t => {
  const f = await fixture(t), token = f.vault.token, first = f.vault.history.list({vaultToken: token, noteId: f.annotation.id});
  const checkpoint = f.vault.history.checkpoint({vaultToken: token, noteId: f.annotation.id, name: 'Before rewrite', expectedSignature: first.currentSignature});
  const changed = {...f.annotation, source: '\\begin{proof}\nA different proof.\n\\end{proof}'}; f.save({...f.data, notes: [f.document, changed]});
  const history = f.vault.history.list({vaultToken: token, noteId: changed.id}); assert.ok(history.versions.length >= 1);
  const restored = f.vault.history.prepareRestore({vaultToken: token, noteId: changed.id, versionId: checkpoint.entry.id, expectedSignature: history.currentSignature});
  assert.equal(restored.note.source, f.annotation.source); assert.equal(restored.note.preamble, f.data.settings.preamble); assert.deepEqual(restored.note.pdfAnnotation, f.annotation.pdfAnnotation);
  f.save({...f.data, notes: [f.document, restored.note]}); assert.equal((await f.pdfs.flush({vaultToken: token, documentId: f.document.id})).state, 'ready');
  const read = await f.pdfs.read({vaultToken: token, documentId: f.document.id, variant: 'annotated'}), recovered = await f.exporter.extractAnnotatedPDF(Buffer.from(read.base64, 'base64'));
  assert.equal(recovered.notes[0].source, f.annotation.source); assert.deepEqual(recovered.notes[0].pdfAnnotation, f.annotation.pdfAnnotation);
  const final = f.vault.history.list({vaultToken: token, noteId: changed.id}); assert.ok(final.versions.some(row => row.reason === 'recovery'));
});

test('Whole-vault deletion recovers exact PDF originals, comments, annotation notes and history together', async t => {
  const f = await fixture(t), token = f.vault.token, originalRoot = f.vault.active.path;
  const external = path.join(f.base, 'Unmanaged original.pdf'); fs.writeFileSync(external, f.original);
  const unrelated = path.join(originalRoot, 'PDFs', 'Unrelated.pdf'); fs.writeFileSync(unrelated, f.original);
  const list = f.vault.history.list({vaultToken: token, noteId: f.annotation.id}); f.vault.history.checkpoint({vaultToken: token, noteId: f.annotation.id, name: 'Keep this proof', expectedSignature: list.currentSignature});
  await f.pdfs.pause(token); const plan = f.vault.deletionPlan(token); assert.equal(plan.pdfDocumentCount, 1); assert.ok(plan.fileCount > 5);
  const deleted = f.vault.deleteVault(token, plan.id); assert.equal(deleted.deleted, true); assert.notEqual(f.vault.token, token);
  assert.deepEqual(fs.readFileSync(external), f.original); assert.deepEqual(fs.readFileSync(unrelated), f.original);
  const recoveryOriginal = path.join(deleted.backupPath, 'PDFs', f.document.id, 'original.pdf'); assert.deepEqual(fs.readFileSync(recoveryOriginal), f.original);
  assert.equal(fs.existsSync(path.join(originalRoot, 'PDFs', f.document.id, 'original.pdf')), false);
  f.vault.openFolder(deleted.backupPath); assert.ok(f.vault.state.data.notes.some(note => note.id === f.annotation.id && note.kind === 'annotation'));
  const recoveredHistory = f.vault.history.list({vaultToken: f.vault.token, noteId: f.annotation.id}); assert.ok(recoveredHistory.versions.some(row => row.name === 'Keep this proof'));
  assert.equal((await f.pdfs.flush({vaultToken: f.vault.token, documentId: f.document.id})).state, 'ready');
  const restored = await f.pdfs.read({vaultToken: f.vault.token, documentId: f.document.id, variant: 'annotated'}), metadata = await f.exporter.extractAnnotatedPDF(Buffer.from(restored.base64, 'base64'));
  assert.equal(metadata.notes[0].source, f.annotation.source); assert.deepEqual(Buffer.from(metadata.originalBytes), f.original);
});

test('Background PDF failure never reports failure of the already committed note save', async t => {
  const f = await fixture(t), changed = {...f.annotation, source: '\\input{missing-local-resource}\nThe exact source still saves.'};
  const pathToCopy = path.join(f.vault.active.path, 'PDFs', f.document.id, 'annotated.pdf'); fs.writeFileSync(pathToCopy, '%PDF-1.4\nexternal change');
  assert.equal(f.vault.save(JSON.stringify({...f.data, notes: [f.document, changed]}), f.vault.token), true);
  const status = await f.pdfs.flush({vaultToken: f.vault.token, documentId: f.document.id}); assert.equal(status.state, 'error'); assert.match(status.error, /changed outside/);
  assert.equal(f.vault.state.data.notes.find(note => note.id === changed.id).source, changed.source);
  assert.equal(JSON.parse(f.vault.read()).notes.find(note => note.id === changed.id).source, changed.source);
  assert.equal(fs.readFileSync(pathToCopy, 'utf8'), '%PDF-1.4\nexternal change');
});

test('An unrelated damaged retired-PDF index does not prevent saving ordinary notes', async t => {
  const f = await fixture(t), ordinary = {id: randomUUID(), title: 'Unrelated note', source: 'My work must continue saving.'};
  f.save({...f.data, notes: [ordinary], activeId: ordinary.id});
  fs.writeFileSync(path.join(f.vault.active.path, '.axiom/pdf-index.json'), '{damaged index');
  const next = {...ordinary, source: 'My edited work still saves exactly.'};
  assert.equal(f.vault.save(JSON.stringify({...f.data, notes: [next], activeId: next.id}), f.vault.token), true);
  assert.equal(f.vault.state.data.notes[0].source, next.source); assert.match(f.vault.lastError, /PDF copy needs attention/);
});
