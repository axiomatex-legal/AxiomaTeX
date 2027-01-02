import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

const {VaultStore, formatManagedNoteTex, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');
const {NoteHistory, snapshotOf, noteHistorySignature} = require('../desktop/note-history.cjs');
const {ProjectFileStore, readText} = require('../desktop/project-files.cjs');
const {publicAddress, downloadFontBytes, inspectFont} = require('../desktop/fonts.cjs');
const {TexEngineManager} = require('../desktop/tex-engines.cjs');
const {TexPackageManager} = require('../desktop/tex-packages.cjs');
const {readMarkdownSelection, readMarkdownSelectionAsync} = require('../desktop/markdown-import.cjs');

// Minimal valid 1x1 PNG bytes
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de' +
  '0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex'
);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanupDir(dir) {
  try {
    fs.rmSync(process.platform === 'win32' ? path.toNamespacedPath(dir) : dir, {recursive: true, force: true});
  } catch {}
}

function extractFunctionSource(fileSource, fnSignature) {
  const start = fileSource.indexOf(fnSignature);
  assert.ok(start >= 0, `Could not locate ${fnSignature}`);
  const open = fileSource.indexOf('{', start);
  let depth = 0, inSingle = false, inDouble = false, inTpl = false, escaped = false;
  for (let i = open; i < fileSource.length; i++) {
    const ch = fileSource[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && (inSingle || inDouble || inTpl)) { escaped = true; continue; }
    if (!inDouble && !inTpl && ch === "'") { inSingle = !inSingle; continue; }
    if (!inSingle && !inTpl && ch === '"') { inDouble = !inDouble; continue; }
    if (!inSingle && !inDouble && ch === '`') { inTpl = !inTpl; continue; }
    if (inSingle || inDouble || inTpl) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return fileSource.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function body for ${fnSignature}`);
}

function buildMinimalValidTTF() {
  // Minimal valid SFNT TTF with head, maxp, cmap, name, glyf, loca, hhea, hmtx
  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x5f0f3cf5, 12); // magicNumber
  head.writeUInt16BE(1000, 18);       // unitsPerEm
  const maxp = Buffer.alloc(6);
  maxp.writeUInt16BE(1, 4);           // numGlyphs
  const cmap = Buffer.alloc(16);
  cmap.writeUInt16BE(1, 2);           // numTables
  cmap.writeUInt32BE(12, 8);          // subtable offset
  const name = Buffer.alloc(6);       // 0 name records -> forces fallbackName path!
  name.writeUInt16BE(0, 2);
  name.writeUInt16BE(6, 4);
  const glyf = Buffer.alloc(4);
  const loca = Buffer.alloc(4);
  const hhea = Buffer.alloc(36);
  const hmtx = Buffer.alloc(4);
  const tables = [
    ['cmap', cmap], ['glyf', glyf], ['head', head], ['hhea', hhea],
    ['hmtx', hmtx], ['loca', loca], ['maxp', maxp], ['name', name],
  ];
  const headerLen = 12 + tables.length * 16;
  const totalLen = headerLen + tables.reduce((s, [, b]) => s + b.length, 0);
  const out = Buffer.alloc(totalLen);
  out.writeUInt32BE(0x00010000, 0);
  out.writeUInt16BE(tables.length, 4);
  let offset = headerLen;
  tables.forEach(([tag, buf], i) => {
    const rec = 12 + i * 16;
    out.write(tag, rec, 4, 'ascii');
    out.writeUInt32BE(0, rec + 4);
    out.writeUInt32BE(offset, rec + 8);
    out.writeUInt32BE(buf.length, rec + 12);
    buf.copy(out, offset);
    offset += buf.length;
  });
  return out;
}

function streamFromBytes(bytes, {onCancel} = {}) {
  let sent = false;
  return {
    getReader() {
      return {
        async read() {
          if (sent) return {done: true, value: undefined};
          sent = true;
          return {done: false, value: new Uint8Array(bytes)};
        },
        async cancel() { onCancel?.(); },
        releaseLock() {},
      };
    },
    async cancel() { onCancel?.(); },
  };
}

test('92.1 (B2-D1a/b): allowedSender handles destroyed/throwing frames and post-crash close skips Keep editing', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const fnSrc = extractFunctionSource(mainSrc, 'function allowedSender(event)');
  const ctx = {APP_ORIGIN: 'axiom://app', win: null};
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);

  // Live valid sender -> true
  const mainFrame = {url: 'axiom://app/index.html', isDestroyed: () => false};
  const wc = {mainFrame, isDestroyed: () => false};
  ctx.win = {webContents: wc, isDestroyed: () => false};
  assert.equal(ctx.allowedSender({sender: wc, senderFrame: mainFrame}), true);

  // Wrong origin / subframe -> false
  assert.equal(ctx.allowedSender({sender: wc, senderFrame: {url: 'https://evil.test/', isDestroyed: () => false}}), false);

  // Destroyed window / webContents / frame -> false without throwing
  ctx.win = {webContents: wc, isDestroyed: () => true};
  assert.equal(ctx.allowedSender({sender: wc, senderFrame: mainFrame}), false);

  ctx.win = {webContents: {mainFrame, isDestroyed: () => true}, isDestroyed: () => false};
  assert.equal(ctx.allowedSender({sender: ctx.win.webContents, senderFrame: mainFrame}), false);

  const deadFrame = {url: 'axiom://app/index.html', isDestroyed: () => true};
  const wcDeadFrame = {mainFrame: deadFrame, isDestroyed: () => false};
  ctx.win = {webContents: wcDeadFrame, isDestroyed: () => false};
  assert.equal(ctx.allowedSender({sender: wcDeadFrame, senderFrame: deadFrame}), false);

  // Throwing Electron getters (Object has been destroyed / Render frame was disposed) -> false
  ctx.win = {
    isDestroyed: () => false,
    get webContents() { throw new Error('Object has been destroyed'); },
  };
  assert.equal(ctx.allowedSender({sender: wc, senderFrame: mainFrame}), false);

  const throwingFrame = {
    isDestroyed: () => false,
    get url() { throw new Error('Render frame was disposed'); },
  };
  const wcThrowFrame = {mainFrame: throwingFrame, isDestroyed: () => false};
  ctx.win = {webContents: wcThrowFrame, isDestroyed: () => false};
  assert.equal(ctx.allowedSender({sender: wcThrowFrame, senderFrame: throwingFrame}), false);

  // B2-D1b: verify rendererGone lifecycle & crashed-renderer close fast path
  assert.match(mainSrc, /let\s+[^;]*rendererGone\s*=\s*false/);
  assert.match(mainSrc, /on\('render-process-gone'[\s\S]{0,120}rendererGone\s*=\s*true/);
  assert.match(mainSrc, /on\('did-finish-load'[\s\S]{0,80}rendererGone\s*=\s*false/);
  assert.match(mainSrc, /const\s+rendererDead\s*=\s*rendererGone\s*\|\|[\s\S]{0,160}isCrashed\?\.\(\)/);
  const closeIdx = mainSrc.indexOf("win.on('close'");
  const deadBranchIdx = mainSrc.indexOf('if (rendererDead)', closeIdx) >= 0
    ? mainSrc.indexOf('if (rendererDead)', closeIdx)
    : mainSrc.indexOf('if(rendererDead)', closeIdx);
  const execJsIdx = mainSrc.indexOf('executeJavaScript', closeIdx);
  const keepEditingIdx = mainSrc.indexOf('Keep editing', closeIdx);
  assert.ok(deadBranchIdx > closeIdx && deadBranchIdx < execJsIdx && execJsIdx < keepEditingIdx,
    'rendererDead branch must precede executeJavaScript and Keep editing dialog');
  const deadBranchBody = mainSrc.slice(deadBranchIdx, execJsIdx);
  assert.match(deadBranchBody, /pdfStore\?\.flush/);
  assert.match(deadBranchBody, /shutdownWorkers\(\)/);
  assert.match(deadBranchBody, /win\.destroy\(\)/);
});

test('92.2 (B2-D2a/b/c/d): surrogate-pair safe UTF-16 truncation across all 5 desktop modules', () => {
  // B2-D2a: desktop/main.cjs axiom:pdf-export uses sanitizeExportFilename
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const exportIdx = mainSrc.indexOf("handle('axiom:pdf-export'");
  const exportBlock = mainSrc.slice(exportIdx, exportIdx + 900);
  assert.match(exportBlock, /sanitizeExportFilename\(/);
  assert.doesNotMatch(exportBlock, /\.slice\(0,\s*180\)/);
  const sanitizeMatch = mainSrc.match(/function sanitizeExportFilename\([\s\S]*?\n\}/);
  assert.ok(sanitizeMatch, 'Could not locate sanitizeExportFilename');
  const sanitizeFnSrc = sanitizeMatch[0];
  const ctxMain = {path};
  vm.createContext(ctxMain);
  vm.runInContext(sanitizeFnSrc, ctxMain);
  const exportedPdfName = ctxMain.sanitizeExportFilename('a'.repeat(175) + '😀'.repeat(10) + '.pdf').name;
  assert.equal(exportedPdfName.isWellFormed(), true);
  assert.ok(exportedPdfName.endsWith('.pdf'));

  // B2-D2b: desktop/vault-store.cjs createVaultFolder auto-numbering with astral boundary
  const tmpRoot = makeTempDir('axiom-v92-d2-');
  try {
    const store = new VaultStore({userData: path.join(tmpRoot, 'userData')});
    const vaultsParent = path.join(tmpRoot, 'vaults');
    fs.mkdirSync(vaultsParent, {recursive: true});
    // Length 119: 117 ASCII + 1 astral emoji (indices 117..118).
    // On second creation, suffix=' 2' (len 2) -> max=118 -> lands on high surrogate at index 117!
    const baseAstral = 'a'.repeat(117) + '😀';
    assert.equal(baseAstral.length, 119);
    const first = store.createVaultFolder(vaultsParent, baseAstral, {autoNumber: true});
    assert.equal(first.vault.name.isWellFormed(), true);
    const second = store.createVaultFolder(vaultsParent, baseAstral, {autoNumber: true});
    assert.equal(second.vault.name.isWellFormed(), true, 'auto-numbered vault folder name must not split surrogate pair');
    assert.ok(second.vault.name.length <= 120);
    assert.ok(second.vault.name.endsWith(' 2'));

    // B2-D2c: desktop/note-history.cjs prepareRestore(asNew: true) title truncation at 1978
    const noteTitle = 'b'.repeat(1977) + '😀😀';
    const noteId = 'note-astral-1';
    const data = {
      schemaVersion: 1,
      activeId: noteId,
      notes: [{id: noteId, title: noteTitle, source: 'hello', updatedAt: new Date().toISOString()}],
      settings: {fontSize: 21, preamble: ''},
    };
    assert.equal(store.save(JSON.stringify(data), store.token), true);
    const sig = noteHistorySignature(data.notes[0], data.settings);
    const cp = store.history.checkpoint({vaultToken: store.token, noteId, name: 'v1', expectedSignature: sig});
    assert.equal(cp.ok, true);
    const restored = store.history.prepareRestore({
      vaultToken: store.token,
      noteId,
      versionId: cp.entry.id,
      expectedSignature: sig,
      asNew: true,
    });
    assert.equal(restored.ok, true);
    assert.equal(restored.note.title.isWellFormed(), true, 'recovered copy title must not split surrogate pair');
    assert.ok(restored.note.title.endsWith(' (recovered)'));
    assert.ok(restored.note.title.length <= 2000);
  } finally {
    cleanupDir(tmpRoot);
  }

  // B2-D2d (pdf-store.cjs cleanName)
  const pdfSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'pdf-store.cjs'), 'utf8');
  const cleanNameStart = pdfSrc.indexOf('const cleanName = value => {');
  const cleanNameEnd = pdfSrc.indexOf('};', cleanNameStart) + 2;
  const ctxPdf = {};
  vm.createContext(ctxPdf);
  vm.runInContext(pdfSrc.slice(cleanNameStart, cleanNameEnd) + '\nthis.cleanName = cleanName;', ctxPdf);
  // 200 - 4 = 196; 195 ASCII + '😀' puts high surrogate at index 195!
  const cleanedPdf = ctxPdf.cleanName('c'.repeat(195) + '😀😀.pdf');
  assert.equal(cleanedPdf.isWellFormed(), true, 'PDF cleanName must not split surrogate pair');
  assert.ok(cleanedPdf.length <= 200);
  assert.ok(cleanedPdf.endsWith('.pdf'));

  // B2-D2d sibling (fonts.cjs cleanName via inspectFont fallbackName)
  const ttf = buildMinimalValidTTF();
  const meta = inspectFont(ttf, 'f'.repeat(119) + '😀😀.ttf');
  assert.equal(meta.family.isWellFormed(), true, 'Font family cleanName must not split surrogate pair');
  assert.ok(meta.family.length <= 120);
});

test('92.3 (B2-D3a): legacy vault.json failure after managed .tex commit keeps state & file hashes synchronized for retry self-healing, rollback, and 5B-6b reload', () => {
  const tmpRoot = makeTempDir('axiom-v92-d3a-');
  const origRenameSync = fs.renameSync;
  try {
    // Subcase A: Content-editing save (plans.length > 0) fails at legacy vault.json, then retry self-heals cleanly!
    const storeA = new VaultStore({userData: path.join(tmpRoot, 'userData-a')});
    assert.equal(storeA.active.legacy, true);
    const v1 = {
      schemaVersion: 1,
      activeId: 'n1',
      notes: [{id: 'n1', title: 'Alpha', source: 'version one', updatedAt: new Date().toISOString()}],
      settings: {fontSize: 21, preamble: ''},
    };
    assert.equal(storeA.save(JSON.stringify(v1), storeA.token), true);
    const v1ValidStateBytes = Buffer.from(storeA.validStateBytes);

    let intercepted = 0;
    fs.renameSync = function patchedRename(src, dst) {
      if (String(dst).endsWith(`${path.sep}vault.json`)) {
        intercepted++;
        const err = new Error('Simulated EIO on legacy vault.json');
        err.code = 'EIO';
        throw err;
      }
      return origRenameSync.call(fs, src, dst);
    };

    const v2 = {
      ...v1,
      notes: [{id: 'n1', title: 'Alpha', source: 'version two written to Alpha.tex before vault.json failed', updatedAt: new Date().toISOString()}],
    };
    assert.equal(storeA.save(JSON.stringify(v2), storeA.token), false);
    fs.renameSync = origRenameSync;

    assert.equal(intercepted, 1);
    assert.equal(storeA.committedRaw, null, 'committedRaw must clear so retry performs a real commit');
    assert.equal(Buffer.compare(storeA.validStateBytes, v1ValidStateBytes), 0, 'validStateBytes must stay deferred for 5B-6b crash recovery');
    assert.equal(storeA.stateHash, storeA.diskHash('.axiom/state.json', 64 * 1024 * 1024));
    assert.equal(storeA.state.files.n1.hash, storeA.diskRecord(storeA.state.files.n1.path, 16 * 1024 * 1024).hash,
      'in-memory file hash must match already-committed Alpha.tex so retry does not fail with false outside-edit error');

    // Retry v2 self-heals BOTH .axiom/state.json and vault.json!
    assert.equal(storeA.save(JSON.stringify(v2), storeA.token), true, storeA.lastError);
    const legacyDisk = JSON.parse(fs.readFileSync(path.join(storeA.active.path, 'vault.json'), 'utf8'));
    assert.equal(legacyDisk.notes[0].source, v2.notes[0].source);

    // Subcase B: Failed content-edit at vault.json followed by reverting to v1 rewrites Alpha.tex back to v1 cleanly
    fs.renameSync = function patchedRenameB(src, dst) {
      if (String(dst).endsWith(`${path.sep}vault.json`)) {
        const err = new Error('Simulated EIO on legacy vault.json');
        err.code = 'EIO';
        throw err;
      }
      return origRenameSync.call(fs, src, dst);
    };
    const v3 = {
      ...v1,
      notes: [{id: 'n1', title: 'Alpha', source: 'version three transient', updatedAt: new Date().toISOString()}],
    };
    assert.equal(storeA.save(JSON.stringify(v3), storeA.token), false);
    fs.renameSync = origRenameSync;
    // Revert back to v1: Alpha.tex, .axiom/state.json, and vault.json must all agree on v1!
    assert.equal(storeA.save(JSON.stringify(v1), storeA.token), true, storeA.lastError);
    const texDisk = fs.readFileSync(path.join(storeA.active.path, storeA.state.files.n1.path), 'utf8');
    assert.equal(unwrapManagedNoteTex(texDisk).source, 'version one');

    // Subcase C: Failed content-edit followed by explicit reload() recovers via 5B-6b splitCommitStaleLegacy
    const storeC = new VaultStore({userData: path.join(tmpRoot, 'userData-c')});
    assert.equal(storeC.save(JSON.stringify(v1), storeC.token), true);
    fs.renameSync = function patchedRenameC(src, dst) {
      if (String(dst).endsWith(`${path.sep}vault.json`)) {
        const err = new Error('Simulated EIO on legacy vault.json');
        err.code = 'EIO';
        throw err;
      }
      return origRenameSync.call(fs, src, dst);
    };
    assert.equal(storeC.save(JSON.stringify(v2), storeC.token), false);
    fs.renameSync = origRenameSync;
    const reloaded = storeC.reload(storeC.token);
    assert.equal(JSON.parse(reloaded.raw).notes[0].source, v2.notes[0].source);
  } finally {
    fs.renameSync = origRenameSync;
    cleanupDir(tmpRoot);
  }
});

test('92.4 (B2-D3b Option A): externally modified retiredManaged & attachment-index files block unreloaded deletion, then reload preserves them on disk', () => {
  const tmpRoot = makeTempDir('axiom-v92-d3b-');
  try {
    const store = new VaultStore({userData: path.join(tmpRoot, 'userData')});
    const vaultDir = path.join(tmpRoot, 'vault-a');
    fs.mkdirSync(vaultDir, {recursive: true});
    store.openFolder(vaultDir);
    const vaultId = store.active.id;

    // Import an attachment & create two managed notes
    const imported = store.importAttachment({vaultToken: store.token, name: 'diagram.png', base64: VALID_PNG.toString('base64')});
    assert.equal(imported.ok, true);
    const attRel = imported.path;
    const data1 = {
      schemaVersion: 1,
      activeId: 'n2',
      notes: [
        {id: 'n1', title: 'Retired Note', source: 'retired content', updatedAt: new Date().toISOString()},
        {id: 'n2', title: 'Keep Note', source: `See \\includegraphics{${attRel}}`, updatedAt: new Date().toISOString()},
      ],
      settings: {fontSize: 21, preamble: ''},
    };
    assert.equal(store.save(JSON.stringify(data1), store.token), true);
    const retiredRel = store.state.files.n1.path;
    assert.ok(retiredRel);

    // Delete n1 so retiredRel moves to state.retiredManaged
    const data2 = {...data1, notes: [data1.notes[1]]};
    assert.equal(store.save(JSON.stringify(data2), store.token), true);
    assert.ok(store.state.retiredManaged?.[retiredRel]);

    // Externally edit BOTH the retired .tex file AND the tracked PNG attachment
    const externalTex = '% user external hand edits\nKeep my work!\n';
    const externalPng = Buffer.concat([VALID_PNG, Buffer.from('EXTERNAL-EDIT-MARKER')]);
    fs.writeFileSync(path.join(vaultDir, retiredRel), externalTex, 'utf8');
    fs.writeFileSync(path.join(vaultDir, attRel), externalPng);

    // 1. Unreloaded active deletionPlan MUST still throw /changed outside Axiom/i naming the file
    assert.throws(
      () => store.deletionPlan(store.token),
      err => /changed outside Axiom/i.test(err.message) && err.message.includes(retiredRel)
    );

    // 2. Inactive (readOnly) deletionPlan MUST also throw /changed outside Axiom/i with zero disk writes
    const stateBefore = fs.readFileSync(path.join(vaultDir, '.axiom', 'state.json'));
    const attIndexBefore = fs.readFileSync(path.join(vaultDir, '.axiom', 'attachment-index.json'));
    store.switch('legacy');
    assert.throws(
      () => store.deletionPlan(store.token, vaultId),
      /changed outside Axiom/i
    );
    assert.deepEqual(fs.readFileSync(path.join(vaultDir, '.axiom', 'state.json')), stateBefore);
    assert.deepEqual(fs.readFileSync(path.join(vaultDir, '.axiom', 'attachment-index.json')), attIndexBefore);

    // 3. Switch back and call explicit reload() -> zero disk writes, records observed external hashes in memory
    store.switch(vaultId);
    store.reload(store.token);
    assert.deepEqual(fs.readFileSync(path.join(vaultDir, '.axiom', 'state.json')), stateBefore);
    assert.deepEqual(fs.readFileSync(path.join(vaultDir, '.axiom', 'attachment-index.json')), attIndexBefore);

    // 4. deletionPlan now succeeds and excludes BOTH externally modified files (even from references fallback!)
    const plan1 = store.deletionPlan(store.token);
    assert.ok(plan1.preservedOriginalFiles >= 2, `Expected >=2 preserved files, got ${plan1.preservedOriginalFiles}`);
    const plannedPaths = new Set(store.pendingDeletion.files.map(f => f.path.toLowerCase()));
    assert.equal(plannedPaths.has(retiredRel.toLowerCase()), false, 'externally modified retiredManaged file must not be deleted');
    assert.equal(plannedPaths.has(attRel.toLowerCase()), false, 'externally modified attachment must not be re-added via references fallback');

    // 5. A SECOND external edit after reload MUST re-block deletionPlan until reloaded again
    const externalPng2 = Buffer.concat([VALID_PNG, Buffer.from('SECOND-EXTERNAL-EDIT')]);
    fs.writeFileSync(path.join(vaultDir, attRel), externalPng2);
    assert.throws(
      () => store.deletionPlan(store.token),
      err => /changed outside Axiom/i.test(err.message) && err.message.includes(attRel)
    );

    // 6. Reload again, plan, and deleteVault -> succeeds while preserving BOTH external files untouched!
    store.reload(store.token);
    const plan2 = store.deletionPlan(store.token);
    const deleted = store.deleteVault(store.token, plan2.id);
    assert.equal(deleted.deleted, true);
    assert.equal(fs.readFileSync(path.join(vaultDir, retiredRel), 'utf8'), externalTex);
    assert.deepEqual(fs.readFileSync(path.join(vaultDir, attRel)), externalPng2);
    assert.equal(fs.existsSync(path.join(vaultDir, '.axiom', 'state.json')), false, 'managed vault metadata should be deleted');
  } finally {
    cleanupDir(tmpRoot);
  }
});

test('92.5 (B2-D4a): deep imported-notes paths beyond 260-char Win32 MAX_PATH save, reload, plan, and delete cleanly', () => {
  const tmpRoot = makeTempDir('axiom-v92-d4a-');
  try {
    const store = new VaultStore({userData: path.join(tmpRoot, 'userData')});
    const vaultDir = path.join(tmpRoot, 'vault-longpath');
    fs.mkdirSync(vaultDir, {recursive: true});
    store.openFolder(vaultDir);

    // Build nested Markdown import path so absolute path exceeds 280 chars on Windows
    const deepSegments = Array.from({length: 6}, (_, i) => `nested-chapter-folder-segment-${i + 1}-extra-long`);
    const mdRelPath = `${deepSegments.join('/')}/deep-analysis-note.md`;
    const note = {
      id: 'long-note-1',
      title: 'Deep Analysis',
      source: 'Deeply nested equation $E = mc^2$.',
      updatedAt: new Date().toISOString(),
      markdownImport: {schemaVersion: 1, path: mdRelPath, aliases: []},
    };
    const data = {schemaVersion: 1, activeId: note.id, notes: [note], settings: {fontSize: 21, preamble: ''}};
    assert.equal(store.save(JSON.stringify(data), store.token), true, `Expected save to succeed: ${store.lastError}`);

    const savedRel = store.state.files[note.id].path;
    const absPath = path.join(vaultDir, ...savedRel.split('/'));
    assert.ok(absPath.length > 270, `Expected absolute path > 270 chars, got ${absPath.length}`);
    const fsAbs = process.platform === 'win32' ? path.toNamespacedPath(absPath) : absPath;
    assert.equal(fs.existsSync(fsAbs), true, 'long-path managed .tex file must exist on disk');

    // Reload, deletionPlan, and deleteVault (including deep backup copy under deleted-vaults/)
    const reloaded = store.reload(store.token);
    assert.equal(JSON.parse(reloaded.raw).notes[0].source, note.source);
    const plan = store.deletionPlan(store.token);
    assert.ok(plan.managedNoteFiles >= 1);
    const del = store.deleteVault(store.token, plan.id);
    assert.equal(del.deleted, true);
    assert.equal(fs.existsSync(fsAbs), false, 'long-path managed .tex file should be removed by deleteVault');
  } finally {
    cleanupDir(tmpRoot);
  }
});

test('92.6 (B2-D4b): unwrapManagedNoteTex resists spoofed PREAMBLE_END_MARKER in preamble, body, and both', () => {
  const spoofPreEnd = '% --- End AxiomaTeX Note Preamble ---';
  const spoofBodyBegin = '% --- AxiomaTeX Note Body ---';

  // Case A: spoof PREAMBLE_END_MARKER inside note preamble
  const preambleWithSpoof = `\\newcommand{\\alphaOne}{1}\n${spoofPreEnd}\n\\newcommand{\\betaTwo}{2}`;
  const noteA = {id: 'a', title: 'Spoof A', preamble: preambleWithSpoof, source: 'Body text $a + b$.'};
  const texA = formatManagedNoteTex(noteA, {notes: [noteA], settings: {preamble: ''}});
  const outA = unwrapManagedNoteTex(texA);
  assert.equal(outA.unwrapped, true);
  assert.equal(outA.preamble, preambleWithSpoof);
  assert.equal(outA.source, noteA.source);

  // Case B: spoof PREAMBLE_END_MARKER + \begin{document} + BODY_BEGIN_MARKER inside note body
  const bodyWithSpoof = `Intro\n\\begin{verbatim}\n${spoofPreEnd}\n\\begin{document}\n${spoofBodyBegin}\n\\end{verbatim}\nOutro`;
  const noteB = {id: 'b', title: 'Spoof B', preamble: '\\newcommand{\\realPre}{1}', source: bodyWithSpoof};
  const texB = formatManagedNoteTex(noteB, {notes: [noteB], settings: {preamble: ''}});
  const outB = unwrapManagedNoteTex(texB);
  assert.equal(outB.unwrapped, true);
  assert.equal(outB.preamble, noteB.preamble);
  assert.equal(outB.source, bodyWithSpoof);

  // Case C: spoof in BOTH preamble AND body (with raw marker AND even if raw marker is stripped!)
  const noteC = {id: 'c', title: 'Spoof C', preamble: preambleWithSpoof, source: bodyWithSpoof};
  const texC = formatManagedNoteTex(noteC, {notes: [noteC], settings: {preamble: ''}});
  const outC = unwrapManagedNoteTex(texC);
  assert.equal(outC.unwrapped, true);
  assert.equal(outC.preamble, preambleWithSpoof);
  assert.equal(outC.source, bodyWithSpoof);

  const texCNoRawMarker = texC.replace(/^% axiom-raw-source(?:-gz)?-sha256:[^\r\n]*\r?\n/m, '');
  const outCNoRaw = unwrapManagedNoteTex(texCNoRawMarker);
  assert.equal(outCNoRaw.unwrapped, true);
  assert.equal(outCNoRaw.preamble, preambleWithSpoof);
  assert.equal(outCNoRaw.source, bodyWithSpoof);

  // Case D: Full-document note with spoof PREAMBLE_END_MARKER inside preamble
  const fullDocSource = '\\documentclass{article}\n\\begin{document}\nFull doc body.\n\\end{document}\n';
  const noteD = {id: 'd', title: 'Spoof D', preamble: preambleWithSpoof, source: fullDocSource};
  const texD = formatManagedNoteTex(noteD, {notes: [noteD], settings: {preamble: ''}});
  const outD = unwrapManagedNoteTex(texD);
  assert.equal(outD.unwrapped, true);
  assert.equal(outD.preamble, preambleWithSpoof);
  assert.equal(outD.source, fullDocSource);
});

test('92.7 (B2-D4c): search-index ignores stale error/message events from replaced workers', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'desktop', 'search-index.cjs'), 'utf8');
  const createdWorkers = [];
  class FakeWorker extends EventEmitter {
    constructor() {
      super();
      this.terminated = false;
      createdWorkers.push(this);
    }
    unref() {}
    ref() {}
    postMessage(msg) { this.lastMessage = msg; }
    terminate() { this.terminated = true; }
  }
  const mod = {exports: {}};
  const customRequire = id => {
    if (id === 'node:worker_threads') return {Worker: FakeWorker};
    return require(id);
  };
  const wrapped = new Function('require', 'module', 'exports', '__filename', '__dirname', src);
  wrapped(customRequire, mod, mod.exports, path.join(ROOT, 'desktop', 'search-index.cjs'), path.join(ROOT, 'desktop'));

  const fakeStore = {
    active: {id: 'v1'},
    legacy: {id: 'legacy', name: 'My notes', path: 'C:\\legacy', legacy: true},
    registry: {deletedLegacy: false, recent: []},
    assertToken() {},
  };

  // Start search #1 on worker #1, then close search #1 and start search #2 on worker #2
  const p1 = mod.exports.searchRegisteredVaults(fakeStore, {vaultToken: 'tok', query: 'first'}).catch(e => e);
  assert.equal(createdWorkers.length, 1);
  const staleWorker = createdWorkers[0];
  mod.exports.closeSearchIndex(fakeStore);
  const err1 = await p1;
  assert.ok(err1 instanceof Error);

  // Re-open search #2 on a new worker (same store after closeSearchIndex creates fresh RegisteredVaultSearch,
  // OR even better: test stale worker within the SAME RegisteredVaultSearch instance!)
  const p2 = mod.exports.searchRegisteredVaults(fakeStore, {vaultToken: 'tok', query: 'second'});
  const worker2 = createdWorkers[1];
  // Simulate worker2 exiting cleanly with code 0 after worker3 replaces it inside the same RegisteredVaultSearch:
  // First verify emitting error/message on worker1 cannot affect worker2
  staleWorker.emit('error', new Error('late crash from worker 1'));
  staleWorker.emit('message', {id: worker2.lastMessage.id, ok: false, error: 'spoofed from worker 1'});

  // Now simulate worker2 itself dying via exit(0) so this.worker becomes null, then start worker3 on the SAME instance!
  // Hold p2 while testing stale worker2 error/message after worker3 starts:
  const p2Handled = p2.catch(e => e);
  worker2.emit('exit', 0);
  const p3 = mod.exports.searchRegisteredVaults(fakeStore, {vaultToken: 'tok', query: 'third'});
  assert.equal(createdWorkers.length, 3);
  const worker3 = createdWorkers[2];

  // Stale worker2 fires late 'error' and forged 'message' with worker3's id -> MUST be ignored!
  worker2.emit('error', new Error('stale worker2 late error'));
  worker2.emit('message', {id: worker3.lastMessage.id, ok: false, error: 'stale worker2 message'});
  assert.equal(worker3.terminated, false, 'stale worker error must never terminate active replacement worker');

  // Active worker3 resolves cleanly!
  worker3.emit('message', {id: worker3.lastMessage.id, ok: true, result: {matches: [{id: 'hit'}]}});
  const res3 = await p3;
  assert.deepEqual(res3, {matches: [{id: 'hit'}]});
  mod.exports.closeSearchIndex(fakeStore);
  await p2Handled;
});

test('92.8 (B2-D5a/b): IPv6 special-use blocking + font/engine/package redirect hardening', async () => {
  // B2-D5a: publicAddress IPv6 special-use prefixes
  const blockedIPv6 = [
    '2002:7f00:0001::1',                        // 6to4 -> 127.0.0.1
    '2002:c0a8:0101::1',                        // 6to4 -> 192.168.1.1
    '2001::1',                                  // Teredo compressed
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',     // Teredo full
    '2001:0000::1',                             // Teredo zero-padded
    '2001:0db8::1',                             // Documentation zero-padded
    '2001:db8::1',                              // Documentation compressed
    '2001:2::1',                                // Benchmarking 2001:2::/48
    '2001:0002:0000:ffff::1',                   // Benchmarking full
    '2001:10::1',                               // ORCHIDv1 2001:10::/28
    '2001:1f::1',                               // ORCHIDv1 upper bound
    '2001:20::1',                               // ORCHIDv2 2001:20::/28
    '2001:2f::1',                               // ORCHIDv2 upper bound
    '3fff::1',                                  // RFC 9637 documentation
    'fe80::1%eth0',                             // link-local with zone
    '::ffff:127.0.0.1',                         // IPv4-mapped loopback
    'fc00::1', 'fd12::1', '::1',
  ];
  for (const addr of blockedIPv6) {
    assert.equal(publicAddress(addr), false, `Expected ${addr} to be blocked by publicAddress`);
  }
  const allowedIPv6 = [
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '2001:2:1::1',
    '2001:30::1',
    '2a00:1450:4001::1',
  ];
  for (const addr of allowedIPv6) {
    assert.equal(publicAddress(addr), true, `Expected ${addr} to be allowed by publicAddress`);
  }

  // B2-D5b (desktop/fonts.cjs): shared deadline & child socket abort across redirect hops
  let hop2Started = false, hop2Destroyed = false;
  const timers = [];
  const start = Date.now();
  await assert.rejects(
    downloadFontBytes('https://fonts.example.com/hop1.ttf', {
      timeoutMs: 300,
      requestImpl(url, _opts, cb) {
        const req = new EventEmitter();
        if (url.pathname === '/hop2.ttf') hop2Started = true;
        req.destroy = () => {
          if (url.pathname === '/hop2.ttf') hop2Destroyed = true;
        };
        if (url.pathname === '/hop1.ttf') {
          const t = setTimeout(() => {
            const res = new EventEmitter();
            res.statusCode = 302;
            res.headers = {location: 'https://cdn.example.com/hop2.ttf'};
            res.resume = () => {};
            res.destroy = () => {};
            cb(res);
          }, 80);
          timers.push(t);
        }
        // hop2 intentionally stalls forever until destroyed by the remaining shared deadline (~220ms)
        return req;
      },
    }),
    /timed out/i
  );
  for (const t of timers) clearTimeout(t);
  const elapsed = Date.now() - start;
  assert.equal(hop2Started, true, 'hop 2 must have started before deadline expired');
  assert.equal(hop2Destroyed, true, 'shared deadline timeout must destroy active child redirect hop request');
  assert.ok(elapsed < 600, `expected single shared ~300ms deadline, elapsed ${elapsed}ms`);

  // Fast 2-hop redirect succeeds cleanly within shared deadline
  const fastResult = await downloadFontBytes('https://fonts.example.com/fast1.ttf', {
    timeoutMs: 1000,
    requestImpl(url, _opts, cb) {
      const req = new EventEmitter();
      req.destroy = () => {};
      queueMicrotask(() => {
        const res = new EventEmitter();
        res.resume = () => {};
        res.destroy = () => {};
        if (url.pathname === '/fast1.ttf') {
          res.statusCode = 302;
          res.headers = {location: 'https://cdn.example.com/fast2.ttf'};
          cb(res);
        } else {
          res.statusCode = 200;
          res.headers = {'content-length': '4'};
          cb(res);
          res.emit('data', Buffer.from('FONT'));
          res.emit('end');
        }
      });
      return req;
    },
  });
  assert.equal(fastResult.bytes.toString('utf8'), 'FONT');

  // B2-D5b (desktop/tex-engines.cjs): reject intermediate disallowed redirect hop BEFORE fetching it
  const tmpEngine = makeTempDir('axiom-v92-eng-');
  try {
    const payload = Buffer.from('tiny-verified-data-pack');
    const sha512 = crypto.createHash('sha512').update(payload).digest('hex');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const dataPack = {
      id: 'test-pack',
      fileName: 'texlive-recommended.data',
      url: 'https://github.com/TeXlyre/test/releases/download/v1/texlive-recommended.data',
      bytes: payload.length,
      sha512,
      sha256,
    };

    // 1. Disallowed intermediate hop -> never fetched, intermediate body cancelled
    let badCalls = 0, cancelledBody = false;
    const mgrBad = new TexEngineManager({
      root: path.join(tmpEngine, 'bad'),
      dataPack,
      fetchImpl: async (url, init) => {
        badCalls++;
        assert.equal(init.redirect, 'manual');
        return {
          ok: false,
          status: 302,
          headers: new Map([['Location', 'https://evil.example.com/payload.data']]),
          body: streamFromBytes(Buffer.alloc(0), {onCancel: () => { cancelledBody = true; }}),
        };
      },
    });
    const resBad = await mgrBad.ensureDataPack();
    assert.equal(resBad.ok, false);
    assert.match(resBad.error, /Unexpected TeX Live 2026 download host/i);
    assert.equal(badCalls, 1, 'must reject disallowed redirect target BEFORE fetching it');
    assert.equal(cancelledBody, true);

    // 2. Too many redirects (> 5 hops) -> rejected
    let loopCalls = 0;
    const mgrLoop = new TexEngineManager({
      root: path.join(tmpEngine, 'loop'),
      dataPack,
      fetchImpl: async () => {
        loopCalls++;
        return {
          ok: false,
          status: 302,
          headers: new Map([['location', `https://github.com/hop/${loopCalls}`]]),
          body: streamFromBytes(Buffer.alloc(0)),
        };
      },
    });
    const resLoop = await mgrLoop.ensureDataPack();
    assert.equal(resLoop.ok, false);
    assert.match(resLoop.error, /redirected too many times/i);
    assert.equal(loopCalls, 6);

    // 3. Valid allowlisted hop (github.com -> release-assets.githubusercontent.com) succeeds
    let okCalls = 0;
    const mgrOk = new TexEngineManager({
      root: path.join(tmpEngine, 'ok'),
      dataPack,
      fetchImpl: async (url) => {
        okCalls++;
        if (okCalls === 1) {
          return {
            ok: false,
            status: 302,
            headers: new Map([['location', 'https://release-assets.githubusercontent.com/signed/pack.data']]),
            body: streamFromBytes(Buffer.alloc(0)),
          };
        }
        assert.equal(url, 'https://release-assets.githubusercontent.com/signed/pack.data');
        return {
          ok: true,
          status: 200,
          url,
          headers: new Map([['content-length', String(payload.length)]]),
          body: streamFromBytes(payload),
        };
      },
    });
    const resOk = await mgrOk.ensureDataPack();
    assert.equal(resOk.ok, true);
    assert.equal(resOk.downloaded, true);
    assert.equal(okCalls, 2);
  } finally {
    cleanupDir(tmpEngine);
  }

  // B2-D5b (desktop/tex-packages.cjs): reject private/insecure intermediate redirect hops BEFORE following
  const tmpPkg = makeTempDir('axiom-v92-pkg-');
  try {
    for (const [badTarget, expectedPattern] of [
      ['http://ftp.tug.org/plain.xz', /insecure connection/i],
      ['https://127.0.0.1/internal', /private or invalid host/i],
      ['https://localhost/internal', /private or invalid host/i],
      ['https://[2002:7f00:0001::1]/internal', /private or invalid host/i],
    ]) {
      let calls = 0;
      const pkg = new TexPackageManager({
        root: path.join(tmpPkg, 'cache'),
        builtInIndexPath: path.join(ASSETS, 'tex', 'tex-index.json'),
        fetchImpl: async (_url, init) => {
          calls++;
          assert.equal(init.redirect, 'manual');
          return {
            ok: false,
            status: 302,
            headers: new Map([['location', badTarget]]),
            body: streamFromBytes(Buffer.alloc(0)),
          };
        },
      });
      await assert.rejects(
        pkg._fetch('https://ftp.tug.org/historic/test.xz', 1024),
        expectedPattern
      );
      assert.equal(calls, 1, `TexPackageManager must not fetch disallowed hop ${badTarget}`);
    }

    // Valid public HTTPS redirect succeeds
    let validCalls = 0;
    const pkgValid = new TexPackageManager({
      root: path.join(tmpPkg, 'cache-ok'),
      builtInIndexPath: path.join(ASSETS, 'tex', 'tex-index.json'),
      fetchImpl: async url => {
        validCalls++;
        if (validCalls === 1) {
          return {
            ok: false,
            status: 302,
            headers: new Map([['Location', 'https://mirror.example.org/test.xz']]),
            body: streamFromBytes(Buffer.alloc(0)),
          };
        }
        assert.equal(url, 'https://mirror.example.org/test.xz');
        return {
          ok: true,
          status: 200,
          url,
          headers: new Map([['content-length', '5']]),
          body: streamFromBytes(Buffer.from('hello')),
        };
      },
    });
    const out = await pkgValid._fetch('https://ftp.tug.org/historic/test.xz', 1024);
    assert.equal(out.toString('utf8'), 'hello');
    assert.equal(validCalls, 2);
  } finally {
    cleanupDir(tmpPkg);
  }
});

test('92.9 (B2-D5c): project-files detects mid-read file mutation without poisoning cache and returns detached binary copies', () => {
  const tmpRoot = makeTempDir('axiom-v92-d5c-');
  const origReadFileSync = fs.readFileSync;
  try {
    const testFile = path.join(tmpRoot, 'mutating.sty');
    fs.writeFileSync(testFile, '\\ProvidesPackage{mutating}\n% v1\n', 'utf8');
    const cache = new Map();

    // Simulate concurrent modification during fs.readFileSync
    let mutated = false;
    fs.readFileSync = function patchedRead(target, ...rest) {
      const data = origReadFileSync.call(fs, target, ...rest);
      if (!mutated && target === testFile) {
        mutated = true;
        fs.writeFileSync(testFile, '\\ProvidesPackage{mutating}\n% v2 changed concurrently on disk!\n', 'utf8');
      }
      return data;
    };
    assert.throws(() => readText(testFile, cache), /changed while it was being read/i);
    fs.readFileSync = origReadFileSync;
    assert.equal(cache.size, 0, 'failed TOCTOU read must not poison _readCache');

    // Verify clean read afterwards caches v2
    const clean = readText(testFile, cache);
    assert.match(clean.source, /v2 changed concurrently/);
    assert.equal(cache.size, 1);

    // Verify resources({binary: true}) returns detached Buffer copies
    const store = new VaultStore({userData: path.join(tmpRoot, 'userData')});
    const pf = new ProjectFileStore({vaultStore: store, assetsPath: ASSETS});
    pf.write({vaultToken: store.token, name: 'custom.sty', source: '% immutable cached bytes\n'});
    const res1 = pf.resources({vaultToken: store.token, binary: true});
    const firstByte = res1.texResources[0].bytes[0];
    res1.texResources[0].bytes[0] = firstByte ^ 0xff; // mutate caller's buffer!

    const res2 = pf.resources({vaultToken: store.token, binary: true});
    assert.equal(res2.texResources[0].bytes[0], firstByte, 'mutating returned binary bytes must not corrupt _readCache');
  } finally {
    fs.readFileSync = origReadFileSync;
    cleanupDir(tmpRoot);
  }
});

test('92.10 (B2-D5d): NoteHistory isolates Render notes from vault.settings.preamble', () => {
  const tmpRoot = makeTempDir('axiom-v92-d5d-');
  try {
    const store = new VaultStore({userData: path.join(tmpRoot, 'userData')});
    const renderNote = {id: 'render-1', kind: 'render', title: 'Main Paper', source: '\\documentclass{article}\\begin{document}Hi\\end{document}', updatedAt: new Date().toISOString()};
    const ordinaryNote = {id: 'note-1', title: 'Ordinary Legacy Note', source: 'Hello $x$', updatedAt: new Date().toISOString()};
    const settings1 = {fontSize: 21, preamble: '\\newcommand{\\vA}{1}'};
    const settings2 = {fontSize: 21, preamble: '\\newcommand{\\vA}{2}'};

    // snapshotOf & signature isolation
    assert.equal(snapshotOf(renderNote, settings1).effectivePreamble, '');
    assert.equal(snapshotOf(ordinaryNote, settings1).effectivePreamble, settings1.preamble);
    assert.equal(noteHistorySignature(renderNote, settings1), noteHistorySignature(renderNote, settings2));
    assert.notEqual(noteHistorySignature(ordinaryNote, settings1), noteHistorySignature(ordinaryNote, settings2));

    // captureChanges must capture ONLY ordinaryNote when vault.settings.preamble changes
    const prevData = {schemaVersion: 1, activeId: 'render-1', notes: [renderNote, ordinaryNote], settings: settings1};
    const nextData = {schemaVersion: 1, activeId: 'render-1', notes: [renderNote, ordinaryNote], settings: settings2};
    assert.equal(store.save(JSON.stringify(prevData), store.token), true);
    const captured = store.history.captureChanges({previous: prevData, next: nextData, vaultToken: store.token});
    assert.equal(captured.captured, 1, 'vault preamble change must not capture spurious history for Render notes');
    assert.equal(store.history.list({vaultToken: store.token, noteId: 'render-1'}).versions.length, 0);
    assert.equal(store.history.list({vaultToken: store.token, noteId: 'note-1'}).versions.length, 1);

    // Checkpoint & prepareRestore on Render note must NOT inject preamble onto candidate
    const sig = noteHistorySignature(renderNote, settings1);
    const cp = store.history.checkpoint({vaultToken: store.token, noteId: 'render-1', name: 'Render snap', expectedSignature: sig});
    assert.equal(cp.ok, true);
    const restored = store.history.prepareRestore({vaultToken: store.token, noteId: 'render-1', versionId: cp.entry.id, expectedSignature: sig});
    assert.equal(restored.ok, true);
    assert.equal(Object.hasOwn(restored.note, 'preamble'), false, 'Render note restore must not attach vault preamble');
  } finally {
    cleanupDir(tmpRoot);
  }
});

test('92.11 (B2-D5e): readMarkdownSelectionAsync matches sync implementation with cooperative event-loop yields', async () => {
  const tmpRoot = makeTempDir('axiom-v92-d5e-');
  try {
    const mdRoot = path.join(tmpRoot, 'notes-pack');
    fs.mkdirSync(path.join(mdRoot, 'assets'), {recursive: true});
    fs.mkdirSync(path.join(mdRoot, '.hidden'), {recursive: true});
    fs.mkdirSync(path.join(mdRoot, 'node_modules', 'pkg'), {recursive: true});
    fs.writeFileSync(path.join(mdRoot, 'assets', 'pic.png'), VALID_PNG);
    fs.writeFileSync(path.join(mdRoot, 'assets', 'vector.svg'), '<svg></svg>');
    fs.writeFileSync(path.join(mdRoot, '.hidden', 'ignored.md'), '# Hidden');
    fs.writeFileSync(path.join(mdRoot, 'node_modules', 'pkg', 'ignored.md'), '# Ignored');

    // Create 72 nested Markdown notes to cross multiple 32-item yield boundaries
    for (let i = 0; i < 72; i++) {
      const sub = path.join(mdRoot, `group-${Math.floor(i / 12)}`);
      fs.mkdirSync(sub, {recursive: true});
      const extra = i === 0 ? '\n![Diagram](../assets/pic.png)\n![Vec](../assets/vector.svg)\n' : '';
      fs.writeFileSync(path.join(sub, `note-${String(i).padStart(2, '0')}.md`), `# Note ${i}\nContent ${i}.${extra}`, 'utf8');
    }

    const syncFolder = readMarkdownSelection({folder: mdRoot});

    // Measure cooperative event-loop ticks during async import
    let ticks = 0;
    let running = true;
    const ticker = () => {
      if (!running) return;
      ticks++;
      setImmediate(ticker);
    };
    setImmediate(ticker);
    const asyncFolder = await readMarkdownSelectionAsync({folder: mdRoot});
    running = false;

    assert.deepEqual(asyncFolder, syncFolder, 'async folder selection must match sync output identically');
    assert.ok(ticks >= 2, `Expected cooperative event-loop yields during 72-file async import, got ${ticks} ticks`);

    // File-selection mode parity
    const pickFiles = [
      path.join(mdRoot, 'group-0', 'note-00.md'),
      path.join(mdRoot, 'group-1', 'note-12.md'),
    ];
    const syncFiles = readMarkdownSelection({files: pickFiles});
    const asyncFiles = await readMarkdownSelectionAsync({files: pickFiles});
    assert.deepEqual(asyncFiles, syncFiles, 'async file selection must match sync output identically');
  } finally {
    cleanupDir(tmpRoot);
  }
});
