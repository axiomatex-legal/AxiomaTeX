import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {activeAttachmentPaths, collectActiveAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {createPortableVaultBackup} from '../app/src/main/assets/vault-backup-v26.mjs';
import {remapCalloutAttachments} from '../app/src/main/assets/callout-transforms.mjs';
import {createEditorGutters} from '../app/src/main/assets/editor-gutters.mjs';

const require = createRequire(import.meta.url);
const {
  VaultStore,
  formatManagedNoteTex,
  unwrapManagedNoteTex,
  safeRelative,
  atomicWrite,
  MAX_NOTE,
  MAX_MANAGED_TEX_BYTES,
} = require('../desktop/vault-store.cjs');
const {PDFStore, readIndex} = require('../desktop/pdf-store.cjs');
const {NoteHistory} = require('../desktop/note-history.cjs');
const {ProjectFileStore} = require('../desktop/project-files.cjs');
const {readMarkdownSelection, imageReferences} = require('../desktop/markdown-import.cjs');
const {FontStore} = require('../desktop/fonts.cjs');
const {runtimePath, extractRuntimeTar} = require('../desktop/tex-archive.cjs');
const {TexPackageManager} = require('../desktop/tex-packages.cjs');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function makeTempDir(t, prefix = 'axioma-v56-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
}

// ============================================================================
// 5A-1: Render File Tree figures/ & folder-aliased images in backups & exports
// ============================================================================

test('5A-1: Render figures/, extensionless & custom-folder images survive portable backup, restore collision remap, and .tex export without false positives', async t => {
  const base = makeTempDir(t, 'axioma-v56-5a1-');
  const vaultDir = path.join(base, 'vault');
  const exportDir = path.join(base, 'export');
  fs.mkdirSync(vaultDir, {recursive: true});
  fs.mkdirSync(exportDir, {recursive: true});

  const store = new VaultStore({userData: path.join(base, 'profile')});
  const opened = store.openFolder(vaultDir);
  const token = opened.vault.token;
  const imgA = store.importAttachment({vaultToken: token, name: 'chart.png', base64: PNG});
  const imgB = store.importAttachment({vaultToken: token, name: 'plot.png', base64: PNG});
  const imgProof = store.importAttachment({vaultToken: token, name: 'proof.png', base64: PNG});
  assert.equal(imgA.path, 'attachments/chart.png');
  assert.equal(imgB.path, 'attachments/plot.png');
  assert.equal(imgProof.path, 'attachments/proof.png');

  // 1. Two-tier alias scoping: image commands resolve figures/, extensionless & custom folders;
  //    non-image commands (\begin{proof}, \color{red}, \textbf{...}, \href{...}) NEVER false-match bare stems;
  //    external template figures/journal-logo.png (not a known vault attachment) does NOT break backup!
  const noteSource = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\includegraphics[width=0.8\\linewidth]{figures/chart.png}',
    '\\includegraphics{plots/plot}',
    '\\includegraphics{figures/journal-logo.png}',
    '\\begin{proof}Should not pull attachments/proof.png by bare stem.\\end{proof}',
    '\\textbf{figures/proof.png}',
    '\\href{https://example.invalid/figures/proof.png}{Web}',
    '\\end{document}',
  ].join('\n');

  const vaultData = {
    schemaVersion: 1,
    activeId: 'render-1',
    notes: [{id: 'render-1', kind: 'render', title: 'main.tex', source: noteSource}],
    settings: {
      renderFileTree: {
        folders: ['figures', 'plots'],
        fileFolders: {
          'attachment:attachments/chart.png': 'figures',
          'attachment:attachments/plot.png': 'plots',
          'attachment:attachments/proof.png': 'figures',
          'attachment:attachments/embed-fakeid.pdf': 'figures',
        },
      },
    },
  };
  const collected = collectActiveAttachmentPaths(vaultData);
  assert.deepEqual(collected.sort(), ['attachments/chart.png', 'attachments/plot.png']);

  // Portable backup includes chart.png & plot.png, ignores external figures/journal-logo.png, and ignores managed PDF
  const mockStore = {
    info: {token},
    current: vaultData,
    attachments: new Map(),
    native: {readAttachments: payload => store.readAttachments(payload)},
  };
  const backup = await createPortableVaultBackup(mockStore);
  assert.deepEqual(backup.attachments.map(a => a.path).sort(), ['attachments/chart.png', 'attachments/plot.png']);

  // Deleting a known Render image on disk still rejects portable backup (missing real image detection preserved)
  fs.unlinkSync(path.join(vaultDir, 'attachments', 'plot.png'));
  await assert.rejects(() => createPortableVaultBackup(mockStore), /ENOENT|no such file|Could not read/i);
  // Restore plot.png for export check
  fs.writeFileSync(path.join(vaultDir, 'attachments', 'plot.png'), Buffer.from(PNG, 'base64'));

  // 2. Collision remapping on portable restore remaps figures/chart.png -> figures/chart-1.png
  const remapped = remapCalloutAttachments(
    {source: '\\includegraphics{figures/chart.png}\n\\includegraphics{attachments/chart.png}'},
    new Map([['attachments/chart.png', 'attachments/chart-1.png']])
  );
  assert.equal(remapped.source, '\\includegraphics{figures/chart-1.png}\n\\includegraphics{attachments/chart-1.png}');

  // 3. exportTex resolves figures/chart.png, deduplicates with attachments/chart.png into 1 copy, skips non-vault figures/journal-logo.png
  const texDest = path.join(exportDir, 'Paper.tex');
  const exportSrc = [
    '\\includegraphics{figures/chart.png}',
    '\\includegraphics{attachments/chart.png}',
    '\\includegraphics{figures/journal-logo.png}',
  ].join('\n');
  const exp = store.exportTex(texDest, exportSrc, token);
  assert.equal(exp.ok, true);
  assert.equal(exp.attachments, 1);
  assert.deepEqual(fs.readdirSync(path.join(exportDir, 'attachments')), ['chart.png']);
  const writtenTex = fs.readFileSync(texDest, 'utf8');
  assert.ok(writtenTex.includes('\\includegraphics{attachments/chart.png}'));
  assert.ok(writtenTex.includes('\\includegraphics{figures/journal-logo.png}'));
  assert.equal(writtenTex.includes('figures/chart.png'), false);

  // listAttachmentPaths enumerates disk attachments read-only
  assert.deepEqual(store.listAttachmentPaths(token).sort(), ['attachments/chart.png', 'attachments/plot.png', 'attachments/proof.png']);
});

// ============================================================================
// 5A-2: Managed .tex > 8 MiB never bricks vault + > 200 KB gzip lossless round-trip + marker hardening
// ============================================================================

test('5A-2: managed .tex > 8 MiB saves/reloads/deletes cleanly, > 200 KB embeds round-trip via gzip, and marker spoofing is blocked', t => {
  const base = makeTempDir(t, 'axioma-v56-5a2-');
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  const store = new VaultStore({userData: path.join(base, 'profile')});
  store.openFolder(vaultDir);

  assert.equal(MAX_NOTE, 8 * 1024 * 1024);
  assert.equal(MAX_MANAGED_TEX_BYTES, 16 * 1024 * 1024);

  // 1. > 200 KB note with embeds & wiki-links uses gzip marker and round-trips losslessly
  const bigBody = 'See [[TargetNote|alias]] and ![[TargetNote]]{pdf=include}.\n' + 'Mathematics prose line $x^2+y^2=z^2$.\n'.repeat(6500);
  assert.ok(bigBody.length > 220000);
  const targetNote = {id: 't1', title: 'TargetNote', source: 'Target body content.', preamble: ''};
  const bigNote = {id: 'b1', title: 'Big Note', source: bigBody, preamble: ''};
  const formattedBig = formatManagedNoteTex(bigNote, {notes: [targetNote, bigNote], settings: {preamble: ''}});
  assert.match(formattedBig, /^% axiom-raw-source-gz-sha256: [a-f0-9]{64} /m);
  assert.equal(unwrapManagedNoteTex(formattedBig).source, bigBody);
  // External body edit still wins when checksum no longer matches
  const editedBig = formattedBig.replace('Target body content.', 'Externally edited target body.');
  assert.ok(unwrapManagedNoteTex(editedBig).source.includes('Externally edited target body.'));

  // 2. Managed .tex exceeding 8 MiB (valid <= 2M UTF-16 chars using 3-byte UTF-8 CJK chars + 2.7 MB preamble) never bricks vault!
  //    Rendered managed .tex ~8.4 MiB (> MAX_NOTE = 8 MiB, <= MAX_MANAGED_TEX_BYTES = 16 MiB).
  const safeHugeLine = '数'.repeat(1900); // 1900 chars, 5700 bytes
  const validNear8MiB = Array.from({length: 1000}, () => safeHugeLine).join('\n'); // 1,900,999 chars, 5,700,999 bytes UTF-8
  const bigPreamble = Array.from({length: 500}, (_, i) => `% ${'数'.repeat(1800)} ${i}`).join('\n'); // ~2.7 MB preamble -> total managed .tex ~8.4 MiB!
  const nearLimitNote = {id: 'big8', title: 'Near Eight MiB', source: validNear8MiB, preamble: bigPreamble};
  const payload = JSON.stringify({schemaVersion: 1, activeId: 'big8', notes: [nearLimitNote], settings: {preamble: ''}});
  assert.equal(store.save(payload, store.token), true, store.lastError);

  const st = JSON.parse(fs.readFileSync(path.join(vaultDir, '.axiom', 'state.json'), 'utf8'));
  const diskBytes = fs.statSync(path.join(vaultDir, st.files.big8.path)).size;
  assert.ok(diskBytes > MAX_NOTE, `Expected managed .tex > 8 MiB, got ${diskBytes}`);
  assert.ok(diskBytes <= MAX_MANAGED_TEX_BYTES);

  // Subsequent reload, save, and deletionPlan MUST ALL SUCCEED!
  const reloaded = store.reload(store.token);
  assert.equal(reloaded.ok, true);
  assert.equal(store.save(reloaded.raw, reloaded.vault.token), true, store.lastError);
  const plan = store.deletionPlan(store.token);
  assert.equal(plan.managedNoteFiles, 1);

  // 3. Standalone marker spoofing in preamble or inline prose cannot corrupt unwrapManagedNoteTex
  const spoofNote = {
    id: 'spoof',
    title: 'Marker Spoof',
    preamble: '% --- AxiomaTeX Note Body ---\n% axiom-raw-source-sha256: ' + '0'.repeat(64) + ' ZmFrZQ==\n\\newcommand{\\X}{X}',
    source: 'Inline mention of % --- AxiomaTeX Note Body --- in prose.\nActual body line.',
  };
  const spoofTex = formatManagedNoteTex(spoofNote, {notes: [spoofNote], settings: {preamble: ''}});
  const unwrappedSpoof = unwrapManagedNoteTex(spoofTex);
  assert.equal(unwrappedSpoof.source, spoofNote.source);
  assert.equal(unwrappedSpoof.preamble, spoofNote.preamble);
});

// ============================================================================
// 5A-3: Second-instance startup race guarded in desktop/main.cjs
// ============================================================================

test('5A-3: desktop/main.cjs gates second-instance, whenReady, before-quit, and window-all-closed strictly inside if (lock)', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /const lock = isTest \|\| app\.requestSingleInstanceLock\(\);\s*\r?\nif \(!lock\) app\.quit\(\);/);
  const lockBlockStart = mainSrc.indexOf('if (lock) {');
  assert.ok(lockBlockStart > 0, 'Expected if (lock) { guard block in desktop/main.cjs');
  const beforeLock = mainSrc.slice(0, lockBlockStart);
  assert.equal(beforeLock.includes('app.whenReady('), false);
  assert.equal(beforeLock.includes("app.on('second-instance'"), false);
  assert.equal(beforeLock.includes("app.on('window-all-closed'"), false);
  const afterLock = mainSrc.slice(lockBlockStart);
  assert.ok(afterLock.includes('app.whenReady().then('));
  assert.ok(afterLock.includes("app.on('second-instance'"));
  assert.ok(afterLock.includes("app.on('before-quit'"));
  assert.ok(afterLock.includes("app.on('window-all-closed'"));
});

// ============================================================================
// 5A-4: Active & inactive deletionPlan perform ZERO disk writes pre-confirmation
//       and keep active vault paused
// ============================================================================

test('5A-4: active and inactive deletionPlan perform zero disk writes pre-confirmation and keep active PDFStore paused', async t => {
  const base = makeTempDir(t, 'axioma-v56-5a4-');
  const {PDFDocument} = await import('../app/src/main/assets/vendor/pdf-lib.mjs');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.addPage([200, 200]);
  const pdfBytes = Buffer.from(await pdfDoc.save());

  const userData = path.join(base, 'profile');
  const vaultA = path.join(base, 'VaultA');
  const vaultB = path.join(base, 'VaultB');
  fs.mkdirSync(vaultA, {recursive: true});
  fs.mkdirSync(vaultB, {recursive: true});

  const store = new VaultStore({userData});
  const pdfs = new PDFStore({vaultStore: store, assetsPath: ASSETS, debounceMs: 60000});
  store.pdfs = pdfs;
  t.after(() => pdfs.close());

  // Set up VaultA with a committed PDF, a staged PDF, a 204-char legacy display name, and an external edit
  const openA = store.openFolder(vaultA);
  const docId = randomUUID();
  const ensured = await pdfs.ensure({vaultToken: openA.vault.token, documentId: docId, name: 'Paper.pdf', base64: pdfBytes.toString('base64')});
  const pdfNote = {id: docId, kind: 'pdf', title: 'Paper', source: '', pdfDocument: ensured.pdfDocument};
  const textNote = {id: 'n1', title: 'Alpha', source: 'Initial alpha', preamble: ''};
  assert.equal(store.save(JSON.stringify({schemaVersion: 1, activeId: 'n1', notes: [pdfNote, textNote], settings: {}}), store.token), true);
  // Stage a second uncommitted PDF in VaultA
  const stagedId = randomUUID();
  await pdfs.ensure({vaultToken: store.token, documentId: stagedId, name: 'Staged.pdf', base64: pdfBytes.toString('base64')});
  // Write a legacy 204-char display name into VaultA's pdf-index.json
  const idxPathA = path.join(vaultA, '.axiom', 'pdf-index.json');
  const idxObj = JSON.parse(fs.readFileSync(idxPathA, 'utf8'));
  idxObj.documents[docId].name = 'x'.repeat(200) + '.pdf';
  fs.writeFileSync(idxPathA, JSON.stringify(idxObj, null, 2));

  // Snapshot all files + hashes inside a directory tree
  const treeSnapshot = dir => {
    const out = {};
    const walk = cur => {
      for (const ent of fs.readdirSync(cur, {withFileTypes: true})) {
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) walk(full);
        else out[path.relative(dir, full).replaceAll('\\', '/')] = digest(fs.readFileSync(full));
      }
    };
    walk(dir);
    return out;
  };

  // 1. Active deletionPlan must NOT rewrite pdf-index.json or unlink staged PDFs
  const snapActiveBefore = treeSnapshot(vaultA);
  await pdfs.pause(store.token);
  const activePlan = store.deletionPlan(store.token);
  assert.equal(activePlan.pdfDocumentCount, 2);
  assert.deepEqual(treeSnapshot(vaultA), snapActiveBefore, 'Active deletionPlan mutated disk before confirmation!');
  assert.equal(pdfs.paused.has(store.token), true);
  pdfs.resume(store.token);

  // 2. Switch to VaultB, make an external edit in VaultA, and call inactive deletionPlan(tokenB, idA)
  const openB = store.openFolder(vaultB);
  assert.equal(store.save(JSON.stringify({schemaVersion: 1, activeId: 'b1', notes: [{id: 'b1', title: 'Beta', source: 'Beta body', preamble: ''}], settings: {}}), openB.vault.token), true);
  // Edit VaultA's managed note externally AND restore legacy 204-char index in VaultA (since resume ran recoverIndex on A earlier)
  const stateA = JSON.parse(fs.readFileSync(path.join(vaultA, '.axiom', 'state.json'), 'utf8'));
  fs.writeFileSync(path.join(vaultA, stateA.files.n1.path), 'Externally edited in VaultA');
  fs.writeFileSync(idxPathA, JSON.stringify(idxObj, null, 2));
  // Ensure staged PDF file is also present in VaultA
  const stagedFileA = path.join(vaultA, 'PDFs', stagedId, 'original.pdf');
  if (!fs.existsSync(stagedFileA)) {
    fs.mkdirSync(path.dirname(stagedFileA), {recursive: true});
    fs.writeFileSync(stagedFileA, pdfBytes);
  }

  const snapInactiveBefore = treeSnapshot(vaultA);
  const renderedCacheBefore = store.renderedManagedCache;
  await pdfs.pause(store.token);
  assert.equal(pdfs.paused.has(store.token), true);

  const inactivePlan = store.deletionPlan(store.token, openA.vault.id);
  assert.equal(inactivePlan.name, 'VaultA');
  assert.deepEqual(treeSnapshot(vaultA), snapInactiveBefore, 'Inactive deletionPlan mutated target vault disk before confirmation!');
  assert.equal(pdfs.paused.has(store.token), true, 'Inactive deletionPlan prematurely un-paused active PDFStore!');
  assert.equal(store.renderedManagedCache, renderedCacheBefore, 'Inactive deletionPlan clobbered active renderedManagedCache!');
});

// ============================================================================
// 5A-5: Deleting last vault (legacy) keeps active legacy visible & revealable
// ============================================================================

test('5A-5: deleting legacy when it is the only vault keeps deletedLegacy false, notes empty, list() & resolveVaultPath() working', t => {
  const base = makeTempDir(t, 'axioma-v56-5a5-');
  const userData = path.join(base, 'profile');
  const store = new VaultStore({userData});
  assert.equal(store.info().id, 'legacy');
  assert.equal(store.save(JSON.stringify({schemaVersion: 1, activeId: 'n1', notes: [{id: 'n1', title: 'Only Note', source: 'Hi', preamble: ''}], settings: {}}), store.token), true);

  const plan = store.deletionPlan(store.token);
  const del = store.deleteVault(store.token, plan.id);
  assert.equal(del.ok, true);
  assert.equal(del.deleted, true);
  assert.equal(store.info().id, 'legacy');
  assert.equal(store.registry.deletedLegacy, false);
  assert.equal(JSON.parse(store.read()).notes.length, 0, 'Must not resurrect starter samples');
  assert.equal(store.list().recent.some(v => v.id === 'legacy'), true);
  assert.equal(store.resolveVaultPath('legacy').ok, true);

  // External-deletion restart fallback: if legacy was deleted while Vault2 existed, then Vault2 is deleted in Explorer,
  // restarting must activate legacy with deletedLegacy: false (not hidden/broken!)
  const other = path.join(base, 'OtherVault');
  fs.mkdirSync(other, {recursive: true});
  store.openFolder(other);
  store.switch('legacy');
  const plan2 = store.deletionPlan(store.token);
  store.deleteVault(store.token, plan2.id);
  assert.equal(store.registry.deletedLegacy, true, 'With OtherVault still present, deletedLegacy stays true');
  fs.rmSync(other, {recursive: true, force: true});

  const restarted = new VaultStore({userData});
  assert.equal(restarted.info().id, 'legacy');
  assert.equal(restarted.registry.deletedLegacy, false);
  assert.equal(restarted.list().recent.some(v => v.id === 'legacy'), true);
  assert.equal(restarted.resolveVaultPath('legacy').ok, true);
});

// ============================================================================
// 5A-6a..6j: Windows filesystem, atomicity, shutdown, flush & history fixes
// ============================================================================

test('5A-6a: markdown-import skips corrupt images from 60 MB budget and handles blockquote fences without backtracking', t => {
  const base = makeTempDir(t, 'axioma-v56-6a-');
  const folder = path.join(base, 'md');
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(path.join(folder, 'bad.png'), 'not-a-real-png');
  fs.writeFileSync(path.join(folder, 'good.png'), Buffer.from(PNG, 'base64'));
  fs.writeFileSync(path.join(folder, 'Note.md'), '![bad](bad.png)\n![good](good.png)\n');
  const res = readMarkdownSelection({folder});
  assert.equal(res.attachments.length, 1);
  assert.equal(res.attachments[0].path, 'good.png');
  assert.ok(res.warnings.some(w => w.includes('bad.png')));

  // Fast fence scan on pathological blockquote/whitespace line
  const pathological = '> '.repeat(120) + '   '.repeat(120) + 'not-a-fence\n![ok](good.png)';
  const t0 = Date.now();
  const refs = imageReferences(pathological);
  assert.ok(Date.now() - t0 < 500, 'imageReferences took too long on blockquote whitespace');
  assert.deepEqual(refs, ['good.png']);
});

test('5A-6b: NTFS case-only rename does not duplicate notes and interrupted legacy vault.json self-heals on retry', t => {
  const base = makeTempDir(t, 'axioma-v56-6bc-');
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  const store = new VaultStore({userData: path.join(base, 'profile')});
  store.openFolder(vaultDir);
  assert.equal(store.save(JSON.stringify({schemaVersion: 1, activeId: 'a', notes: [{id: 'a', title: 'AlphaNote', source: 'Hello', preamble: ''}], settings: {}}), store.token), true);
  if (process.platform === 'win32') {
    // Case-only rename on NTFS
    fs.renameSync(path.join(vaultDir, 'AlphaNote.tex'), path.join(vaultDir, 'alphanote.tex'));
    const reloaded = store.reload(store.token);
    assert.equal(JSON.parse(reloaded.raw).notes.length, 1, 'Case-only rename on NTFS must not duplicate note');
  }

  // Preserved legacy self-healing invariant (verified alongside vault-noop-v31):
  // when .axiom/state.json commits and vault.json fails transiently, stateHash reflects
  // on-disk state.json while committedRaw clears so the next save repairs both files cleanly.
  const legacyStore = new VaultStore({userData: path.join(base, 'legacy-profile')});
  const v1Raw = JSON.stringify({schemaVersion: 1, activeId: 'a', notes: [{id: 'a', title: 'One', source: 'v1', preamble: ''}], settings: {}});
  assert.equal(legacyStore.save(v1Raw, legacyStore.token), true);
  const origRename = fs.renameSync;
  fs.renameSync = function (src, dest) {
    if (path.basename(dest) === 'vault.json') throw new Error('Simulated vault.json failure');
    return origRename.call(fs, src, dest);
  };
  try {
    const v2MetaRaw = JSON.stringify({schemaVersion: 1, activeId: 'a', notes: [{id: 'a', title: 'One', source: 'v1', preamble: ''}], settings: {extra: 'meta'}});
    assert.equal(legacyStore.save(v2MetaRaw, legacyStore.token), false);
    assert.equal(legacyStore.committedRaw, null);
  } finally {
    fs.renameSync = origRename;
  }
  assert.equal(legacyStore.save(v1Raw, legacyStore.token), true, legacyStore.lastError);
});

test('5A-6d & 5A-6e: atomicWrite handles 580-char paths, win32 EPERM retry, deep imported-notes clamp, and Windows reserved names', async t => {
  const base = makeTempDir(t, 'axioma-v56-6de-');
  const root = fs.realpathSync(base);

  // 6e: reserved Windows device names rejected in safeRelative, runtimePath, and _safePath
  for (const bad of ['CON', 'con.tex', 'NUL.md', 'dir/AUX.sty', 'LPT1', 'com3.txt']) {
    assert.equal(safeRelative(bad), false, `safeRelative should reject ${bad}`);
  }
  assert.equal(runtimePath('texmf-dist/tex/latex/pkg/aux.sty'), null);
  assert.equal(runtimePath('texmf-dist/tex/latex/pkg/con.def'), null);
  assert.equal(runtimePath('texmf-dist/tex/latex/pkg/trailing./foo.sty'), null);
  assert.equal(runtimePath('texmf-dist/tex/latex/pkg/valid.sty'), 'texmf/tex/latex/pkg/valid.sty');

  // TAR containing an ignored doc/pkg/aux.txt alongside valid runtime file MUST NOT fail extraction!
  const makeTarEntry = (name, body) => {
    const h = Buffer.alloc(512);
    h.write(name);
    h.write(body.length.toString(8).padStart(11, '0'), 124);
    h[156] = 48;
    h.fill(32, 148, 156);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += h[i];
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
    return Buffer.concat([h, body, pad]);
  };
  const tarBuf = Buffer.concat([
    makeTarEntry('texmf-dist/doc/latex/demo/aux.txt', Buffer.from('doc file')),
    makeTarEntry('texmf-dist/tex/latex/demo/demo.sty', Buffer.from('\\ProvidesPackage{demo}')),
    Buffer.alloc(1024),
  ]);
  const extracted = extractRuntimeTar(tarBuf, ['texmf-dist/tex/latex/demo/demo.sty']);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].path, 'texmf/tex/latex/demo/demo.sty');

  const pkgDir = path.join(root, 'pkg-cache');
  fs.mkdirSync(pkgDir, {recursive: true});
  const idxPath = path.join(root, 'builtins.json');
  fs.writeFileSync(idxPath, '{}');
  const mgr = new TexPackageManager({root: pkgDir, builtInIndexPath: idxPath});
  await assert.rejects(() => mgr._safePath('installed/aux.sty'), /Invalid package storage path/);
  await assert.rejects(() => mgr._safePath('installed/con/file.sty'), /Invalid package storage path/);

  // 6d: deep imported-notes/ folder prefix (> 450 chars) clamps whole segments cleanly & saves without throwing
  const vaultDir = path.join(root, 'deep-vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  const store = new VaultStore({userData: path.join(root, 'profile')});
  store.openFolder(vaultDir);
  const deepMdPath = Array.from({length: 12}, (_, i) => `folder-${i}-` + 'a'.repeat(35)).join('/') + '/topic.md';
  assert.ok(deepMdPath.length > 500 && deepMdPath.length <= 600);
  const deepPayload = JSON.stringify({
    schemaVersion: 1,
    activeId: 'd1',
    notes: [{id: 'd1', title: 'Deep', source: 'Deep note', preamble: '', markdownImport: {schemaVersion: 1, path: deepMdPath}}],
    settings: {},
  });
  assert.equal(store.save(deepPayload, store.token), true, store.lastError);
  const st = JSON.parse(fs.readFileSync(path.join(vaultDir, '.axiom', 'state.json'), 'utf8'));
  assert.ok(st.files.d1.path.startsWith('imported-notes/'));
  assert.ok(st.files.d1.path.length <= 500);

  // 6d: atomicWrite recovers from transient win32 EPERM rename lock (and does NOT delay on uncoded errors)
  const targetFile = 'retry-test.txt';
  const origRename = fs.renameSync;
  let attempts = 0;
  fs.renameSync = function (src, dest) {
    attempts++;
    if (process.platform === 'win32' && attempts === 1) {
      const err = new Error('Transient lock');
      err.code = 'EPERM';
      throw err;
    }
    return origRename.call(fs, src, dest);
  };
  try {
    atomicWrite(root, targetFile, 'ok-bytes');
    assert.equal(fs.readFileSync(path.join(root, targetFile), 'utf8'), 'ok-bytes');
    if (process.platform === 'win32') assert.equal(attempts, 2);
  } finally {
    fs.renameSync = origRename;
  }
});

test('5A-6f, 5A-6g, 5A-6h, 5A-6i, 5A-6j: atomic fonts, export rollback, flush isolation, and NoteHistory safety', async t => {
  const base = makeTempDir(t, 'axioma-v56-6fj-');

  // 6f: FontStore atomic import leaves zero .tmp- files and rejects tampered existing file
  const ttf = fs.readFileSync(path.join(ASSETS, 'fonts/bundled/DejaVuSans.ttf'));
  const fontStore = new FontStore({userDataPath: path.join(base, 'font-user'), assetsPath: ASSETS});
  const importedFont = await fontStore.importBytes({bytes: ttf, name: 'DejaVuSans.ttf'});
  assert.equal(importedFont.ok, true);
  assert.equal(fs.readdirSync(fontStore.directory).some(f => f.includes('.tmp-')), false);
  fs.writeFileSync(path.join(fontStore.directory, importedFont.font.id + '.ttf'), 'tampered');
  await assert.rejects(() => fontStore.importBytes({bytes: ttf, name: 'DejaVuSans.ttf'}), /damaged/);

  // 6g: exportPlan destination collision & rollbackExport removes only newly created hash-matched files
  const store = new VaultStore({userData: path.join(base, 'profile-6g')});
  const pf = new ProjectFileStore({vaultStore: store, assetsPath: ASSETS});
  pf.write({vaultToken: store.token, name: 'custom.sty', source: '\\ProvidesPackage{custom}'});
  const outDir = path.join(base, 'exp-out');
  fs.mkdirSync(outDir, {recursive: true});
  assert.throws(() => pf.exportPlan(path.join(outDir, 'custom.sty'), store.token), /collides/);
  const plan = pf.exportPlan(path.join(outDir, 'main.tex'), store.token);
  const created = [];
  assert.equal(pf.copyForExport(plan, store.token, created), 1);
  assert.equal(fs.existsSync(path.join(outDir, 'custom.sty')), true);
  pf.rollbackExport(plan, created);
  assert.equal(fs.existsSync(path.join(outDir, 'custom.sty')), false);

  // Verify main.cjs guards superseded lastError, !stat.isFile(), and closeSearchIndex
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /!result\.ok&&!result\.superseded&&result\.error/);
  assert.match(mainSrc, /!stat\.isFile\(\)\|\|stat\.size>limit/);
  assert.match(mainSrc, /closeSearchIndex\(vaultStore\)/);
  assert.match(mainSrc, /await shutdownWorkers\(\)/);

  // 6i: PDFStore.flush() (flush-all) isolates one failing PDF and still flushes healthy PDF #2
  const {PDFDocument} = await import('../app/src/main/assets/vendor/pdf-lib.mjs');
  const d1 = await PDFDocument.create(); d1.addPage([200, 200]);
  const bytes1 = Buffer.from(await d1.save());
  const d2 = await PDFDocument.create(); d2.addPage([220, 220]);
  const bytes2 = Buffer.from(await d2.save());
  const flushStore = new VaultStore({userData: path.join(base, 'profile-6i')});
  const id1 = randomUUID(), id2 = randomUUID();
  let failDoc1 = false;
  const pdfs = new PDFStore({
    vaultStore: flushStore,
    assetsPath: ASSETS,
    debounceMs: 60000,
    getResources: ({notes}) => {
      if (failDoc1 && notes.some(n => n.pdfAnnotation?.documentId === id1)) throw new Error('Simulated PDF #1 resource error');
      return {};
    },
  });
  flushStore.pdfs = pdfs;
  t.after(() => pdfs.close());
  const e1 = await pdfs.ensure({vaultToken: flushStore.token, documentId: id1, name: 'One.pdf', base64: bytes1.toString('base64')});
  const e2 = await pdfs.ensure({vaultToken: flushStore.token, documentId: id2, name: 'Two.pdf', base64: bytes2.toString('base64')});
  e1.pdfDocument.annotations.push({id: 'a1', quote: 'q', color: '#ffe66d', segments: [{page: 1, quads: [[10, 30, 50, 30, 10, 20, 50, 20]]}]});
  e2.pdfDocument.annotations.push({id: 'a2', quote: 'q', color: '#ffe66d', segments: [{page: 1, quads: [[10, 30, 50, 30, 10, 20, 50, 20]]}]});
  const notes = [
    {id: id1, kind: 'pdf', title: 'One', source: '', pdfDocument: e1.pdfDocument},
    {id: id2, kind: 'pdf', title: 'Two', source: '', pdfDocument: e2.pdfDocument},
    {id: randomUUID(), kind: 'annotation', title: 'Ann1', source: 'Note 1', preamble: '', pdfAnnotation: {documentId: id1, anchorId: 'a1'}},
    {id: randomUUID(), kind: 'annotation', title: 'Ann2', source: 'Note 2', preamble: '', pdfAnnotation: {documentId: id2, anchorId: 'a2'}},
  ];
  assert.equal(flushStore.save(JSON.stringify({schemaVersion: 1, activeId: id1, notes, settings: {}}), flushStore.token), true);
  failDoc1 = true;
  const flushRes = await pdfs.flush({vaultToken: flushStore.token});
  assert.equal(flushRes.ok, true);
  assert.equal(pdfs.status({vaultToken: flushStore.token, documentId: id1}).state, 'error');
  assert.equal(pdfs.status({vaultToken: flushStore.token, documentId: id2}).state, 'ready');

  // 6j: NoteHistory.importBackup prototype safety & single-pass pathMap swap without double-remapping
  const hRoot1 = path.join(base, 'h1'), hRoot2 = path.join(base, 'h2');
  fs.mkdirSync(hRoot1, {recursive: true});
  fs.mkdirSync(hRoot2, {recursive: true});
  const data1 = {
    schemaVersion: 1,
    notes: [{id: 'toString', title: 'ProtoNote', source: '\\includegraphics{attachments/a.png} \\includegraphics{attachments/b.png} \\includegraphics{figures/a.png}', preamble: ''}],
    settings: {preamble: ''},
  };
  const h1 = new NoteHistory({getVault: () => ({path: fs.realpathSync(hRoot1), token: 't1'}), assertToken: () => {}, getData: () => data1});
  h1.capture(data1.notes[0], data1.settings, {vaultToken: 't1', reason: 'checkpoint', name: 'SwapTest', force: true});
  const archive = h1.backup({vaultToken: 't1'}).archive;
  const h2 = new NoteHistory({getVault: () => ({path: fs.realpathSync(hRoot2), token: 't2'}), assertToken: () => {}, getData: () => ({notes: [], settings: {}})});
  // Empty noteIdMap must NOT resolve record.noteId === 'toString' to Object.prototype.toString!
  h2.importBackup({
    vaultToken: 't2',
    archive,
    noteIdMap: {},
    pathMap: {'attachments/a.png': 'attachments/b.png', 'attachments/b.png': 'attachments/a.png'},
  });
  const importedList = h2.list({vaultToken: 't2', noteId: 'toString'});
  assert.equal(importedList.versions.length, 1);
  const restoredSnap = h2.read({vaultToken: 't2', noteId: 'toString', versionId: importedList.versions[0].id}).snapshot;
  assert.equal(restoredSnap.note.id, 'toString');
  assert.equal(restoredSnap.note.source, '\\includegraphics{attachments/b.png} \\includegraphics{attachments/a.png} \\includegraphics{figures/b.png}');
});

// ============================================================================
// 5A-7: editor-gutters.mjs revealOffset works without ReferenceError in own & shared mirrors
// ============================================================================

test('5A-7: createEditorGutters().revealOffset() succeeds in both own-mirror and shared-mirror modes without ReferenceError', () => {
  function makeNode(tag) {
    const classes = new Set();
    const styles = new Map();
    const node = {
      ownerDocument: null,
      nodeType: 1,
      nodeName: tag.toUpperCase(),
      className: '',
      dataset: {},
      children: [],
      childNodes: [],
      parentElement: null,
      hidden: false,
      isConnected: true,
      clientHeight: 200,
      clientWidth: 400,
      clientTop: 0,
      clientLeft: 0,
      offsetWidth: 400,
      offsetTop: 0,
      offsetLeft: 0,
      scrollTop: 0,
      scrollLeft: 0,
      value: '',
      wrap: 'soft',
      selectionStart: 0,
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        contains: c => classes.has(c),
      },
      style: {
        setProperty: (k, v) => styles.set(k, v),
        getPropertyValue: k => styles.get(k) || '',
        removeProperty: k => styles.delete(k),
      },
      setAttribute() {},
      getAttribute() { return ''; },
      addEventListener() {},
      removeEventListener() {},
      contains() { return false; },
      append(...items) {
        for (const it of items) {
          it.parentElement = node;
          node.children.push(it);
          node.childNodes.push(it);
        }
      },
      prepend(it) { it.parentElement = node; node.children.unshift(it); node.childNodes.unshift(it); },
      remove() { node.isConnected = false; },
      getClientRects() { return node.hidden ? [] : [{top: 0, bottom: 200, left: 0, right: 400, width: 400, height: 200}]; },
      getBoundingClientRect() {
        return node.hidden
          ? {top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0}
          : {top: 100, bottom: 300, left: 20, right: 420, width: 400, height: 200};
      },
    };
    return node;
  }

  let sharedMode = false;
  const win = {
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    getComputedStyle: () => ({lineHeight: '20px', fontSize: '14px', paddingTop: '10px', paddingLeft: '10px'}),
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
  };
  let lastRangeOffset = 0;
  const doc = {
    defaultView: win,
    body: null,
    activeElement: null,
    createElement: tag => { const el = makeNode(tag); el.ownerDocument = doc; return el; },
    createTextNode: text => ({nodeType: 3, data: String(text), ownerDocument: doc}),
    createDocumentFragment: () => { const el = makeNode('fragment'); el.ownerDocument = doc; return el; },
    createRange: () => ({
      setStart(_node, off) { lastRangeOffset = off; },
      setEnd() {},
      collapse() {},
      getClientRects: () => {
        const y = 100 + lastRangeOffset * 20;
        return [{top: y, bottom: y + 20, left: 20, right: 80, width: 60, height: 20}];
      },
    }),
    addEventListener() {},
  };
  doc.body = doc.createElement('body');

  const host = doc.createElement('div');
  const viewport = doc.createElement('div');
  host.append(viewport);
  const sourceElement = doc.createElement('textarea');
  sourceElement.value = Array.from({length: 40}, (_, i) => `Line ${i}`).join('\n');
  const liveEl = doc.createElement('div');
  liveEl.hidden = true;

  const sharedEl = doc.createElement('div');
  const sharedTextNode = {nodeType: 3, data: sourceElement.value};
  const sharedMirror = {
    point: offset => ({node: sharedTextNode, offset}),
  };

  const gutters = createEditorGutters({
    sourceElement,
    liveEditor: {el: liveEl, source: sourceElement.value},
    viewport,
    sourceSyntax: {
      getMirror: () => (sharedMode ? {element: sharedEl, mirror: sharedMirror, changed: false} : null),
    },
    getMode: () => 'source',
  });

  // 1. Own mirror mode
  assert.equal(gutters.revealOffset(30), true);
  assert.ok(sourceElement.scrollTop > 0, `Expected positive scrollTop in own-mirror mode, got ${sourceElement.scrollTop}`);

  // 2. Shared syntax mirror mode (internal mirror.hidden === true)
  sourceElement.scrollTop = 0;
  sharedMode = true;
  assert.equal(gutters.revealOffset(35, {center: true}), true);
  assert.ok(sourceElement.scrollTop > 0, `Expected positive scrollTop in shared-mirror mode, got ${sourceElement.scrollTop}`);

  gutters.destroy();
});
