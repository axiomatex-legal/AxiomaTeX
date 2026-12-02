'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {randomUUID, createHash, webcrypto} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {VaultStore} = require('../desktop/vault-store.cjs');
const {PDFStore, PDF_LIMITS, readIndex, annotationSnapshot} = require('../desktop/pdf-store.cjs');
const assetsPath = path.resolve(__dirname, '../app/src/main/assets');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
let pdfLib, exported;
async function modules() { pdfLib ||= await import(pathToFileURL(path.join(assetsPath, 'vendor/pdf-lib.mjs')).href); exported ||= await import(pathToFileURL(path.join(assetsPath, 'pdf-annotation-export.mjs')).href); }
async function makePDF() { await modules(); const pdf = await pdfLib.PDFDocument.create(); const page = pdf.addPage([400, 500]); page.drawText('Outer measure and mathematical notes', {x: 30, y: 420, size: 12}); return Buffer.from(await pdf.save()); }
async function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-native-pdf-v26-')), store = new VaultStore({userData: path.join(dir, 'profile')});
  const pdfs = new PDFStore({vaultStore: store, assetsPath, debounceMs: 1, ...options});
  t.after(async () => { await pdfs.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  return {dir, store, pdfs, token: store.token, root: store.active.path, bytes: await makePDF()};
}
async function imported(f, annotation = true) {
  const id = randomUUID(); const result = await f.pdfs.ensure({vaultToken: f.token, documentId: id, name: 'Research.pdf', base64: f.bytes.toString('base64'), sha256: hash(f.bytes)});
  const doc = {id, kind: 'pdf', title: 'Research PDF', source: '', pdfDocument: result.pdfDocument};
  if (annotation) doc.pdfDocument.annotations.push({id: 'anchor-1', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), color: '#ffe66d', quote: 'Outer measure', highlight: true, segments: [{page: 1, quads: [[30, 434, 112, 434, 30, 418, 112, 418]]}]});
  const note = {id: randomUUID(), kind: 'annotation', title: 'Outer measure remark', source: 'Recall $m^*(E)$ and \\begin{proof}\nA proof.\n\\end{proof}', preamble: '\\newcommand{\\R}{\\mathbb{R}}', pdfAnnotation: {documentId: id, anchorId: 'anchor-1'}};
  return {result, doc, note};
}
function save(f, notes) { const old = structuredClone(f.store.state.data), data = {schemaVersion: 1, notes, activeId: notes[0]?.id || null, settings: {}}; f.pdfs.validateVaultData(data, f.store.token); assert.equal(f.store.save(JSON.stringify(data), f.store.token), true, f.store.lastError); f.pdfs.onVaultSaved(old, data); return data; }
function leaf(f, id, name) { return path.join(f.root, 'PDFs', id, name); }
async function ready(f, id) { const state = await f.pdfs.flush({vaultToken: f.store.token, documentId: id}); assert.equal(state.state, 'ready', state.error); return state; }

test('Native originals are immutable; actual background PDF contains highlights and exact editable LaTeX', async t => {
  const f = await fixture(t), {doc, note, result} = await imported(f);
  assert.equal(result.created, true); assert.deepEqual(fs.readFileSync(leaf(f, doc.id, 'original.pdf')), f.bytes);
  save(f, [doc, note]); await ready(f, doc.id);
  const output = await f.pdfs.read({vaultToken: f.token, documentId: doc.id, variant: 'annotated'});
  const recovered = await exported.extractAnnotatedPDF(Buffer.from(output.base64, 'base64'));
  assert.equal(recovered.notes[0].source, note.source); assert.equal(recovered.notes[0].preamble, note.preamble); assert.deepEqual(Buffer.from(recovered.originalBytes), f.bytes);
  assert.equal(recovered.document.pdfDocument.annotations[0].quote, 'Outer measure');
  const opened = await pdfLib.PDFDocument.load(Buffer.from(output.base64, 'base64'));
  assert.ok(opened.getPages()[0].node.Annots()?.size() >= 2);
  assert.deepEqual(fs.readFileSync(leaf(f, doc.id, 'original.pdf')), f.bytes);
  const owned = f.pdfs.ownedPaths(f.token); assert.equal(owned.documentCount, 1); assert.ok(owned.files.some(file => file.kind === 'pdf-original')); assert.ok(owned.files.some(file => file.kind === 'pdf-annotated'));
});

test('Rapid saves coalesce and an earlier worker cannot replace the newest annotation revision', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]);
  const first = f.pdfs.flush({vaultToken: f.token, documentId: doc.id});
  await new Promise(resolve => setTimeout(resolve, 15));
  const newer = {...note, source: 'The final source: $a_{n+1}$; this must win.'}; save(f, [doc, newer]);
  await first; await ready(f, doc.id);
  const recovered = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf')));
  assert.equal(recovered.notes[0].source, newer.source); assert.equal(recovered.notes[0].source.includes('A proof'), false);
  assert.equal(readIndex(f.root).documents[doc.id].annotated.revision, annotationSnapshot(f.store.state.data, doc.id).revision);
});

test('A vault switch cancels pending import and export without writing into the new or old vault', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]);
  const exportPromise = f.pdfs.flush({vaultToken: f.token, documentId: doc.id});
  const pendingId = randomUUID(), importing = f.pdfs.ensure({vaultToken: f.token, documentId: pendingId, name: 'pending.pdf', base64: f.bytes.toString('base64')});
  const other = path.join(f.dir, 'other'); fs.mkdirSync(other); f.store.openFolder(other); f.pdfs.activate();
  await assert.rejects(importing, /vault changed|cancelled/i); await assert.rejects(exportPromise, /vault changed|cancelled/i);
  assert.equal(fs.existsSync(leaf(f, pendingId, 'original.pdf')), false); assert.equal(fs.existsSync(path.join(other, 'PDFs')), false);
});

test('Persisted canonical notes regenerate an absent working copy after restart', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]); await f.pdfs.close();
  const reopened = new VaultStore({userData: f.store.userData}), pdfs = new PDFStore({vaultStore: reopened, assetsPath, debounceMs: 1}); t.after(() => pdfs.close());
  pdfs.activate(); const status = await pdfs.flush({vaultToken: reopened.token, documentId: doc.id}); assert.equal(status.state, 'ready', status.error);
  const result = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf'))); assert.equal(result.notes[0].source, note.source);
});

test('Encrypted/corrupt PDFs, false hashes, unsafe IDs, symlink folders and stale tokens are rejected', async t => {
  const f = await fixture(t), payload = {vaultToken: f.token, documentId: randomUUID(), base64: f.bytes.toString('base64')};
  await assert.rejects(f.pdfs.ensure({...payload, documentId: '../outside'}), /identifier/);
  await assert.rejects(f.pdfs.ensure({...payload, sha256: 'a'.repeat(64)}), /changed/);
  await assert.rejects(f.pdfs.ensure({...payload, base64: Buffer.from('%PDF-1.4\ninvalid').toString('base64')}), /PDF|Failed|invalid|parse/i);
  const encrypted = fs.readFileSync(path.join(__dirname, 'v14-local-pdf/password-protected.pdf'));
  await assert.rejects(f.pdfs.ensure({...payload, base64: encrypted.toString('base64')}), /unlock|encrypt|password/i);
  await assert.rejects(f.pdfs.ensure({...payload, vaultToken: 'stale'}), /vault changed/i);
  const outside = path.join(f.dir, 'outside'); fs.mkdirSync(outside);
  try { fs.symlinkSync(outside, path.join(f.root, 'PDFs'), 'dir'); } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') { t.skip('Windows symlink creation requires Developer Mode or elevation'); return; }
    throw err;
  }
  await assert.rejects(f.pdfs.ensure(payload), /links|outside/i); assert.deepEqual(fs.readdirSync(outside), []);
});

test('PDF nodes and annotation notes require a persisted original and a real anchor', async t => {
  const f = await fixture(t), {doc, note} = await imported(f);
  assert.throws(() => f.pdfs.validateVaultData({notes: [note]}, f.token), /connected/);
  assert.throws(() => f.pdfs.validateVaultData({notes: [doc, {...note, pdfAnnotation: {...note.pdfAnnotation, anchorId: 'missing'}}]}, f.token), /connected/);
  assert.throws(() => f.pdfs.validateVaultData({notes: [{...doc, id: randomUUID()}]}, f.token), /Import/);
  assert.equal(f.pdfs.validateVaultData({notes: [doc, note]}, f.token), true);
});

test('Failed note creation can discard only an uncommitted, unchanged staging original', async t => {
  const f = await fixture(t), first = await imported(f); assert.equal(f.pdfs.discard({vaultToken: f.token, documentId: first.doc.id}).removed, true); assert.equal(fs.existsSync(leaf(f, first.doc.id, 'original.pdf')), false);
  const second = await imported(f); save(f, [second.doc, second.note]); assert.throws(() => f.pdfs.discard({vaultToken: f.token, documentId: second.doc.id}), /still owns/);
  const third = await imported(f); fs.writeFileSync(leaf(f, third.doc.id, 'original.pdf'), '%PDF-1.4\nchanged'); assert.throws(() => f.pdfs.discard({vaultToken: f.token, documentId: third.doc.id}), /changed/); assert.equal(fs.existsSync(leaf(f, third.doc.id, 'original.pdf')), true);
});

test('Backups preserve original identity, restore exact assets, and reject collisions and broken hashes', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]); await ready(f, doc.id);
  const backup = f.pdfs.backup({vaultToken: f.token}); assert.equal(backup.files.length, 1); assert.equal(backup.files[0].sha256, hash(f.bytes));
  const newRoot = path.join(f.dir, 'restored'); fs.mkdirSync(newRoot); f.store.openFolder(newRoot); f.token = f.store.token; f.pdfs.activate();
  const restored = await f.pdfs.restore({vaultToken: f.token, files: backup.files}); assert.deepEqual(restored.stagedDocumentIds, [doc.id]); save(f, [doc, note]); await ready(f, doc.id);
  assert.deepEqual(fs.readFileSync(path.join(newRoot, 'PDFs', doc.id, 'original.pdf')), f.bytes);
  await assert.rejects(f.pdfs.restore({vaultToken: f.token, files: [{...backup.files[0], sha256: 'b'.repeat(64)}]}), /checksum/);
  assert.equal((await f.pdfs.restore({vaultToken: f.token, files: backup.files})).imported, 0);
});

test('Reopening an exported PDF extracts its exact original and source without stacked highlights', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]); await ready(f, doc.id);
  const copy = fs.readFileSync(leaf(f, doc.id, 'annotated.pdf')), inspected = await f.pdfs.inspect({vaultToken: f.token, base64: copy.toString('base64')}); assert.equal(inspected.isAnnotated, true); assert.equal(inspected.recovery.notes[0].source, note.source);
  const newId = randomUUID(), second = await f.pdfs.ensure({vaultToken: f.token, documentId: newId, name: 'Reopened.pdf', base64: copy.toString('base64')});
  assert.equal(second.isAnnotated, true); assert.equal(second.pdfDocument.sha256, hash(f.bytes)); assert.deepEqual(fs.readFileSync(leaf(f, newId, 'original.pdf')), f.bytes);
});

test('External original or annotated-copy changes never get overwritten by autosave', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]); await ready(f, doc.id);
  const target = leaf(f, doc.id, 'annotated.pdf'), changed = Buffer.from('%PDF-1.4\nmy external edit'); fs.writeFileSync(target, changed);
  save(f, [doc, {...note, source: 'Changed user source remains saved'}]); const state = await f.pdfs.flush({vaultToken: f.token, documentId: doc.id}); assert.equal(state.state, 'error'); assert.match(state.error, /changed outside/); assert.deepEqual(fs.readFileSync(target), changed);
  assert.equal(f.store.state.data.notes[1].source, 'Changed user source remains saved'); assert.throws(() => f.pdfs.ownedPaths(f.token), /changed outside/);
});

test('A partial sidecar/PDF transaction recovers known ownership and rebuilds the current saved revision', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]); await ready(f, doc.id); await f.pdfs.pause(f.token);
  const indexPath = path.join(f.root, '.axiom/pdf-index.json'), index = readIndex(f.root), old = index.documents[doc.id];
  const sidecar = Buffer.from(JSON.stringify({interrupted: true})), bogusRevision = 'c'.repeat(64);
  old.pending = {annotated: {...old.annotated, revision: bogusRevision}, sidecar: {sha256: hash(sidecar), bytes: sidecar.length}};
  fs.writeFileSync(indexPath, JSON.stringify(index)); fs.writeFileSync(leaf(f, doc.id, 'annotations.json'), sidecar);
  f.pdfs.resume(f.token); await ready(f, doc.id);
  const recovered = readIndex(f.root).documents[doc.id]; assert.equal(recovered.pending, undefined); assert.equal(recovered.annotated.revision, annotationSnapshot(f.store.state.data, doc.id).revision);
  assert.equal(JSON.parse(fs.readFileSync(leaf(f, doc.id, 'annotations.json'), 'utf8')).notes[0].source, note.source);
});

test('Deletion pause cancels worker writes and exposes exact owned files; cancellation resumes', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]); await f.pdfs.pause(f.token);
  const before = f.pdfs.ownedPaths(f.token); await new Promise(resolve => setTimeout(resolve, 30)); assert.deepEqual(f.pdfs.ownedPaths(f.token), before);
  f.pdfs.resume(f.token); await ready(f, doc.id); const after = f.pdfs.ownedPaths(f.token); assert.ok(after.files.length > before.files.length);
});

test('Background copies preserve attached resources and inherited preambles, and refresh after a resource edit', async t => {
  let projectSource = '\\ProvidesPackage{local}\n\\newcommand{\\myvalue}{1}';
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=';
  const resources = () => ({attachments: [{path: 'attachments/figure.png', base64: png}], projectFiles: [{name: 'local.sty', source: projectSource}]});
  const f = await fixture(t, {getResources: resources}), {doc, note} = await imported(f);
  delete note.preamble; note.source = '\\includegraphics{attachments/figure.png} $\\myvalue$';
  const data = {schemaVersion: 1, notes: [doc, note], activeId: note.id, settings: {preamble: '\\usepackage{local}'}};
  f.pdfs.validateVaultData(data, f.token); assert.equal(f.store.save(JSON.stringify(data), f.token), true); f.pdfs.onVaultSaved(null, data); await ready(f, doc.id);
  let recovered = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf')));
  assert.equal(recovered.notes[0].effectivePreamble, data.settings.preamble); assert.equal(recovered.notes[0].preamble, undefined);
  assert.equal(recovered.resources.projectFiles[0].source, projectSource); assert.equal(recovered.resources.attachments[0].base64, png);
  const oldRevision = f.pdfs.status({vaultToken: f.token, documentId: doc.id}).revision;
  projectSource = '\\ProvidesPackage{local}\n\\newcommand{\\myvalue}{2}'; f.pdfs.onVaultSaved(data, data); await ready(f, doc.id);
  recovered = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf')));
  assert.equal(recovered.resources.projectFiles[0].source, projectSource); assert.notEqual(f.pdfs.status({vaultToken: f.token, documentId: doc.id}).revision, oldRevision);
});

test('Highlight-only PDFs and several annotation notes per selection preserve their independent identities', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc]); await ready(f, doc.id);
  let recovered = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf'))); assert.equal(recovered.notes.length, 0); assert.equal(recovered.document.pdfDocument.annotations.length, 1);
  const second = {...note, id: randomUUID(), title: 'Another interpretation', source: 'See [[Outer measure remark]] and $a_n$.'}; save(f, [doc, note, second]); await ready(f, doc.id);
  recovered = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf')));
  assert.equal(recovered.notes.length, 2); assert.equal(recovered.notes[0].pdfAnnotation.anchorId, recovered.notes[1].pdfAnnotation.anchorId); assert.equal(recovered.notes[1].source, second.source);
});

test('An ordinary PDF inspection is read-only and invalid geometry cannot create orphan notes', async t => {
  const f = await fixture(t), inspected = await f.pdfs.inspect({vaultToken: f.token, base64: f.bytes.toString('base64')});
  assert.equal(inspected.isAnnotated, false); assert.equal(inspected.recovery, null); assert.equal(inspected.pageCount, 1); assert.equal(fs.existsSync(path.join(f.root, 'PDFs')), false);
  const {doc, note} = await imported(f), broken = structuredClone(doc); broken.pdfDocument.annotations[0].segments[0].quads[0] = [0,0,0,0,0,0,0,0];
  assert.throws(() => f.pdfs.validateVaultData({notes: [broken, note]}, f.token), /empty|crossed/);
  assert.throws(() => f.pdfs.validateVaultData({notes: [{...doc, id: doc.id.toUpperCase()}]}, f.token), /metadata/);
});

test('Uncommitted imports left by a cancelled note creation are cleaned on reactivation without touching saved PDFs', async t => {
  const f = await fixture(t), committed = await imported(f); save(f, [committed.doc, committed.note]); await ready(f, committed.doc.id);
  const orphan = await imported(f); assert.ok(fs.existsSync(leaf(f, orphan.doc.id, 'original.pdf')));
  f.pdfs.activate(); assert.equal(fs.existsSync(leaf(f, orphan.doc.id, 'original.pdf')), false); assert.ok(fs.existsSync(leaf(f, committed.doc.id, 'original.pdf')));
  const pending = await imported(f), indexPath = path.join(f.root, '.axiom/pdf-index.json'), index = readIndex(f.root); index.documents[pending.doc.id].discarding = true;
  fs.writeFileSync(indexPath, JSON.stringify(index)); fs.unlinkSync(leaf(f, pending.doc.id, 'original.pdf')); f.pdfs.activate();
  assert.equal(readIndex(f.root).documents[pending.doc.id], undefined); assert.ok(fs.existsSync(leaf(f, committed.doc.id, 'original.pdf')));
});

test('Undoing to an in-flight source revision removes an obsolete queued successor', async t => {
  const f = await fixture(t), {doc, note} = await imported(f); save(f, [doc, note]);
  const writing = f.pdfs.flush({vaultToken: f.token, documentId: doc.id});
  save(f, [doc, {...note, source: 'A briefly typed sentence.'}]); save(f, [doc, note]);
  const result = await writing; assert.equal(result.state, 'ready', result.error);
  const recovered = await exported.extractAnnotatedPDF(fs.readFileSync(leaf(f, doc.id, 'annotated.pdf'))); assert.equal(recovered.notes[0].source, note.source);
});

test('Packaged worker resolution executes from app.asar.unpacked with its complete offline import set', async t => {
  const f = await fixture(t), archive = path.join(f.dir, 'packaged', 'app.asar'), unpacked = archive + '.unpacked';
  const files = ['desktop/pdf-store-worker.cjs', 'app/src/main/assets/pdf-annotation-export.mjs', 'app/src/main/assets/pdf-annotations.mjs', 'app/src/main/assets/document-limits.mjs', 'app/src/main/assets/vendor/pdf-lib.mjs'];
  for (const file of files) { const destination = path.join(unpacked, file); fs.mkdirSync(path.dirname(destination), {recursive: true}); fs.copyFileSync(path.join(__dirname, '..', file), destination); }
  const pdfs = new PDFStore({vaultStore: f.store, assetsPath: path.join(archive, 'app/src/main/assets'), workerFile: path.join(archive, 'desktop/pdf-store-worker.cjs')}); t.after(() => pdfs.close());
  assert.ok(pdfs.workerFile.startsWith(unpacked)); assert.ok(pdfs.workerAssetsPath.startsWith(unpacked));
  const inspected = await pdfs.inspect({vaultToken: f.token, base64: f.bytes.toString('base64')}); assert.equal(inspected.pageCount, 1); assert.equal(inspected.isAnnotated, false);
});
