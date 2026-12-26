import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {prepareMarkdownImport} from '../app/src/main/assets/markdown-import-core.mjs';
import {extractBalancedBlock} from './test-helpers.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

const {VaultStore, formatManagedNoteTex, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');
const {NoteHistory} = require('../desktop/note-history.cjs');
const {readMarkdownSelection, resolvePath} = require('../desktop/markdown-import.cjs');

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

const PNG_A_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQcJgAAAFEAOFFsrbIAAAAAElFTkSuQmCC';
const PNG_B_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
}

function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = str.charCodeAt(i + 1);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
      i++;
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true;
    }
  }
  return false;
}

function extractMainFunction(fnPattern, signatureHead, sandbox = {}) {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const body = extractBalancedBlock(mainSrc, fnPattern);
  assert.ok(body, `Expected ${signatureHead} in desktop/main.cjs`);
  const script = new vm.Script(`(${signatureHead} ${body})`);
  return script.runInNewContext({path, ...sandbox});
}

// ============================================================================
// 72.1 (Fix #11): External preamble edits on full-document managed .tex notes
// ============================================================================

test('72.1: full-document managed .tex preserves external preamble edits (base64, gzip, legacy v1.21.2, and reload)', t => {
  const notePreamble = '\\newcommand{\\RR}{\\mathbb{R}}';
  const rawSource = [
    '\\documentclass{article}',
    '\\usepackage{amsmath}',
    '',
    '',
    '\\begin{document}',
    'Original body text with $\\RR$.',
    '\\end{document}',
  ].join('\n');

  const formatted = formatManagedNoteTex({id: 'n1', title: 'FullDoc', source: rawSource, preamble: notePreamble});
  assert.ok(formatted.includes('% axiom-raw-source-sha256: '), 'Expected base64 marker for <200KB full-doc note');

  // 1. Untouched full-doc managed .tex round-trips byte-for-byte (preserving extra blank lines before \begin{document})
  const untouched = unwrapManagedNoteTex(formatted);
  assert.equal(untouched.unwrapped, true);
  assert.equal(untouched.source, rawSource);
  assert.equal(untouched.preamble, notePreamble);

  // 2. External edit to ONLY the document preamble is preserved (NOT discarded by stale rawSource marker)
  const editedPreambleDisk = formatted.replace('\\usepackage{amsmath}', '\\usepackage{amsmath}\n\\usepackage{booktabs}');
  const afterPreambleEdit = unwrapManagedNoteTex(editedPreambleDisk);
  assert.equal(afterPreambleEdit.unwrapped, true);
  assert.ok(afterPreambleEdit.source.includes('\\usepackage{booktabs}'), 'External preamble edit must be preserved');
  assert.ok(afterPreambleEdit.source.includes('Original body text with $\\RR$.'));
  assert.equal(afterPreambleEdit.preamble, notePreamble);

  // 3. External edit to ONLY the note preamble keeps exact rawSource and updates preamble
  const editedNotePreambleDisk = formatted.replace('\\newcommand{\\RR}{\\mathbb{R}}', '\\newcommand{\\RR}{\\mathbf{R}}');
  const afterNotePreambleEdit = unwrapManagedNoteTex(editedNotePreambleDisk);
  assert.equal(afterNotePreambleEdit.source, rawSource);
  assert.equal(afterNotePreambleEdit.preamble, '\\newcommand{\\RR}{\\mathbf{R}}');

  // 4. >200KB full-document managed .tex (gzip marker): untouched round-trips AND external preamble edit is preserved
  const largeBody = 'Paragraph line with $\\RR$ and content.\n'.repeat(6000);
  const largeFullDoc = `\\documentclass{article}\n\\usepackage{amsmath}\n\n\\begin{document}\n${largeBody}\\end{document}`;
  const formattedGz = formatManagedNoteTex({id: 'n2', title: 'LargeFull', source: largeFullDoc, preamble: notePreamble});
  assert.ok(formattedGz.includes('% axiom-raw-source-gz-sha256: '), 'Expected gzip marker for >200KB full-doc note');
  assert.equal(unwrapManagedNoteTex(formattedGz).source, largeFullDoc);
  const editedLargePreamble = formattedGz.replace('\\usepackage{amsmath}', '\\usepackage{amsmath}\n\\usepackage{siunitx}');
  const unwrappedLargeEdited = unwrapManagedNoteTex(editedLargePreamble);
  assert.ok(unwrappedLargeEdited.source.includes('\\usepackage{siunitx}'), 'External preamble edit on gzip full-doc must be preserved');

  // 5. Backwards compatibility with pre-existing v1.21.2 body-only-hash markers
  const bodySegment = rawSource.slice(rawSource.indexOf('\\begin{document}'));
  const legacyV1212Disk = formatted.replace(
    /^% axiom-raw-source-sha256: [a-f0-9]{64} ([A-Za-z0-9+/=]+)$/m,
    (_, b64) => `% axiom-raw-source-sha256: ${sha256(bodySegment)} ${b64}`
  );
  // Untouched v1.21.2 file still restores byte-exact rawSource
  assert.equal(unwrapManagedNoteTex(legacyV1212Disk).source, rawSource);
  // External preamble edit on v1.21.2 file rejects stale snapshot and preserves edit!
  const legacyV1212Edited = legacyV1212Disk.replace('\\usepackage{amsmath}', '\\usepackage{amsmath}\n\\usepackage{microtype}');
  const unwrappedLegacyEdited = unwrapManagedNoteTex(legacyV1212Edited);
  assert.ok(unwrappedLegacyEdited.source.includes('\\usepackage{microtype}'), 'External preamble edit on legacy v1.21.2 full-doc must be preserved');

  // 6. Guard: fragment note whose body happens to begin with \begin{document} is NOT misclassified as full-doc
  const fragmentEdge = formatManagedNoteTex({
    id: 'n3',
    title: 'FragEdge',
    source: '\\begin{document}\nEdge snippet [[Other]]',
    preamble: notePreamble,
  });
  assert.equal(unwrapManagedNoteTex(fragmentEdge).source, '\\begin{document}\nEdge snippet [[Other]]');

  // 7. End-to-end VaultStore save -> external disk preamble edit -> reload()
  const base = makeTempDir(t, 'axioma-v72-11-');
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  const store = new VaultStore({userData: path.join(base, 'profile')});
  const opened = store.openFolder(vaultDir);
  assert.equal(opened.ok, true);
  const payload = {
    schemaVersion: 1,
    activeId: 'full-1',
    settings: {fontSize: 21, preamble: ''},
    notes: [{id: 'full-1', title: 'FullDoc', source: rawSource, preamble: notePreamble, updatedAt: new Date().toISOString()}],
  };
  assert.equal(store.save(JSON.stringify(payload), store.token), true, store.lastError);
  const relPath = store.state.files['full-1'].path;
  const fullPath = path.join(vaultDir, ...relPath.split('/'));
  const onDisk = fs.readFileSync(fullPath, 'utf8');
  fs.writeFileSync(fullPath, onDisk.replace('\\usepackage{amsmath}', '\\usepackage{amsmath}\n\\usepackage{tikz}'), 'utf8');
  const reloaded = store.reload(store.token);
  assert.equal(reloaded.ok, true);
  const reloadedNote = JSON.parse(reloaded.raw).notes.find(n => n.id === 'full-1');
  assert.ok(reloadedNote.source.includes('\\usepackage{tikz}'), 'VaultStore.reload() must preserve external preamble edit');
});

// ============================================================================
// 72.2 (Fix #12): In-place history restore for 104–120 char named checkpoints
// ============================================================================

test('72.2: NoteHistory.prepareRestore succeeds in-place for valid 103–120 char checkpoints (including surrogate boundary)', t => {
  const base = makeTempDir(t, 'axioma-v72-12-');
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  const store = new VaultStore({userData: path.join(base, 'profile')});
  store.openFolder(vaultDir);

  const note = {id: 'hist-1', title: 'Long Checkpoint Note', source: 'Version 1', preamble: '', updatedAt: new Date().toISOString()};
  const data = {schemaVersion: 1, activeId: 'hist-1', settings: {preamble: ''}, notes: [note]};
  assert.equal(store.save(JSON.stringify(data), store.token), true);

  let now = Date.now();
  const history = new NoteHistory({
    getVault: () => store.info(),
    assertToken: tok => store.assertToken(tok),
    getData: () => store.state.data,
    clock: () => (now += 1000),
  });

  // User-facing checkpoint() must STILL reject >120 character names
  const sig0 = history.list({vaultToken: store.token, noteId: 'hist-1'}).currentSignature;
  assert.throws(
    () => history.checkpoint({vaultToken: store.token, noteId: 'hist-1', name: 'x'.repeat(121), expectedSignature: sig0}),
    /at most 120 characters/i
  );

  // Test 103 (exact fit), 104 (overflow by 1), 119, 120, and 120 with a surrogate pair right across the 119-char truncation cut
  // 'Before restoring ' is 17 chars, so cut=119 maps to index 102 inside entry.name (char at index 101 of entry.name -> index 118 of prefixed name)
  const surrogateBoundaryName = 'S'.repeat(101) + '𝜋' + 'Z'.repeat(17); // 101 + 2 + 17 = 120 UTF-16 code units
  assert.equal(surrogateBoundaryName.length, 120);

  const names = [
    'A'.repeat(103),
    'B'.repeat(104),
    'C'.repeat(119),
    'D'.repeat(120),
    surrogateBoundaryName,
  ];

  for (let i = 0; i < names.length; i++) {
    const cpName = names[i];
    const sig = history.list({vaultToken: store.token, noteId: 'hist-1'}).currentSignature;
    const created = history.checkpoint({vaultToken: store.token, noteId: 'hist-1', name: cpName, expectedSignature: sig});
    assert.equal(created.ok, true);
    assert.equal(created.entry.name, cpName);

    // Edit the note so in-place restore creates a recovery checkpoint
    data.notes[0].source = `Modified body #${i + 1}`;
    assert.equal(store.save(JSON.stringify(data), store.token), true);

    const beforeRestoreSig = history.list({vaultToken: store.token, noteId: 'hist-1'}).currentSignature;
    const prepared = history.prepareRestore({
      vaultToken: store.token,
      noteId: 'hist-1',
      versionId: created.entry.id,
      expectedSignature: beforeRestoreSig,
      asNew: false,
    });
    assert.equal(prepared.ok, true);
    assert.equal(prepared.asNew, false);

    const listed = history.list({vaultToken: store.token, noteId: 'hist-1'});
    const recovery = listed.versions[0];
    assert.equal(recovery.reason, 'recovery');
    assert.ok(recovery.name.startsWith('Before restoring '), `Expected recovery prefix, got: ${recovery.name}`);
    assert.ok(recovery.name.length <= 120, `Recovery name exceeded 120 chars: ${recovery.name.length}`);
    assert.equal(hasLoneSurrogate(recovery.name), false, 'Recovery name must not contain lone UTF-16 surrogates');
    if (cpName.length === 103) {
      assert.equal(recovery.name, 'Before restoring ' + cpName);
    } else {
      assert.ok(recovery.name.endsWith('…'));
    }
  }

  // Backup and importBackup validation must accept all generated recovery checkpoints cleanly
  const backed = history.backup({vaultToken: store.token});
  assert.equal(backed.ok, true);
  const validated = history.importBackup({vaultToken: store.token, archive: backed.archive, validateOnly: true});
  assert.equal(validated.ok, true);
  assert.equal(validated.validated, true);
});

// ============================================================================
// 72.3 (Fix #13): Guarded pdfStore.resume(token) in axiom:vault-delete finally
// ============================================================================

test('72.3: runVaultDelete preserves inactive delete result, rollback backupPath error, and cancel when pdfStore.resume throws', async () => {
  const runVaultDelete = extractMainFunction(
    /async\s+function\s+runVaultDelete\s*\([^)]*\)/,
    'async function runVaultDelete({vaultStore, pdfStore, confirmDelete, token, targetId, closeSearch = closeSearchIndex})',
    {closeSearchIndex: () => {}}
  );

  // Case 1: Inactive vault deletion succeeds, token stays unchanged, pdfStore.resume throws -> result preserved + warning attached
  {
    let paused = 0, resumed = 0, closed = 0;
    const mockVault = {
      lastError: '',
      info: () => ({token: 'tok-active'}),
      deletionPlan: (tok, id) => ({id: 'plan-inactive', name: 'Old Vault', targetId: id, token: tok}),
      assertToken: () => {},
      deleteVault: () => ({
        ok: true,
        deleted: true,
        deletedInactive: true,
        deletedVaultId: 'v-old',
        backupPath: 'C:\\backups\\old-vault',
      }),
    };
    const mockPdf = {
      pause: async () => { paused++; },
      resume: () => { resumed++; throw new Error('Worker offline'); },
    };
    const res = await runVaultDelete({
      vaultStore: mockVault,
      pdfStore: mockPdf,
      confirmDelete: async () => true,
      token: 'tok-active',
      targetId: 'v-old',
      closeSearch: () => { closed++; },
    });
    assert.equal(closed, 1);
    assert.equal(paused, 1);
    assert.equal(resumed, 1);
    assert.equal(res.ok, true);
    assert.equal(res.deleted, true);
    assert.equal(res.deletedInactive, true);
    assert.equal(res.backupPath, 'C:\\backups\\old-vault');
    assert.match(res.warning, /PDF copies need attention: Worker offline/);
    assert.equal(mockVault.lastError, res.warning);
  }

  // Case 2: deleteVault throws rollback error with backupPath AND pdfStore.resume throws -> original rollback error propagates unmasked!
  {
    const mockVault = {
      lastError: '',
      info: () => ({token: 'tok-active'}),
      deletionPlan: () => ({id: 'plan-fail', name: 'Active Vault'}),
      assertToken: () => {},
      deleteVault: () => {
        throw new Error('Deletion stopped and the removed files were restored. Recovery copy: C:\\backups\\rec-123. EACCES');
      },
    };
    const mockPdf = {
      pause: async () => {},
      resume: () => { throw new Error('Secondary resume crash'); },
    };
    await assert.rejects(
      runVaultDelete({
        vaultStore: mockVault,
        pdfStore: mockPdf,
        confirmDelete: async () => true,
        token: 'tok-active',
        targetId: undefined,
        closeSearch: () => {},
      }),
      /Recovery copy: C:\\backups\\rec-123\. EACCES/
    );
    assert.match(mockVault.lastError, /Secondary resume crash/);
  }

  // Case 3: User cancels confirmation AND pdfStore.resume throws -> clean {ok:false, cancelled:true}
  {
    const mockVault = {
      lastError: '',
      info: () => ({token: 'tok-active'}),
      deletionPlan: () => ({id: 'plan-cancel', name: 'Active Vault'}),
      assertToken: () => {},
      deleteVault: () => { throw new Error('Must not delete on cancel'); },
    };
    const mockPdf = {
      pause: async () => {},
      resume: () => { throw new Error('Resume warning on cancel'); },
    };
    const res = await runVaultDelete({
      vaultStore: mockVault,
      pdfStore: mockPdf,
      confirmDelete: async () => false,
      token: 'tok-active',
      closeSearch: () => {},
    });
    assert.deepEqual({...res}, {ok: false, cancelled: true});
    assert.match(mockVault.lastError, /Resume warning on cancel/);
  }

  // Case 4: Active vault deletion switches token -> pdfStore.resume(oldToken) is skipped
  {
    let currentToken = 'tok-1', resumed = 0;
    const mockVault = {
      lastError: '',
      info: () => ({token: currentToken}),
      deletionPlan: () => ({id: 'plan-active', name: 'Active Vault'}),
      assertToken: () => {},
      deleteVault: () => {
        currentToken = 'tok-2';
        return {ok: true, deleted: true, backupPath: 'C:\\backups\\active'};
      },
    };
    const mockPdf = {
      pause: async () => {},
      resume: () => { resumed++; },
    };
    const res = await runVaultDelete({
      vaultStore: mockVault,
      pdfStore: mockPdf,
      confirmDelete: async () => true,
      token: 'tok-1',
      closeSearch: () => {},
    });
    assert.equal(resumed, 0);
    assert.equal(res.ok, true);
    assert.equal(res.warning, undefined);
  }
});

// ============================================================================
// 72.4 (Fix #14): Extension-preserving export filename truncation & cancel flag
// ============================================================================

test('72.4: sanitizeExportFilename preserves extensions on long names and cancel flags work across IPC & UI callers', () => {
  const sanitizeExportFilename = extractMainFunction(
    /function\s+sanitizeExportFilename\s*\([^)]*\)/,
    'function sanitizeExportFilename(rawFilename)'
  );

  // Long filenames across all export formats keep length <= 180 and exact extension
  for (const ext of ['tex', 'pdf', 'json', 'svg', 'png', 'md']) {
    const longTitle = 'A'.repeat(220) + '.' + ext;
    const res = sanitizeExportFilename(longTitle);
    assert.ok(res.name.length <= 180, `${ext} filename exceeded 180 chars (${res.name.length})`);
    assert.equal(res.extension, ext);
    assert.ok(res.name.endsWith('.' + ext), `Expected .${ext} suffix on ${res.name}`);
  }

  // Embedded dots in long titles preserve final .tex (never misidentified as .v2)
  const dotted = 'Draft.v2.' + 'B'.repeat(200) + '.tex';
  const resDotted = sanitizeExportFilename(dotted);
  assert.ok(resDotted.name.length <= 180);
  assert.equal(resDotted.extension, 'tex');
  assert.ok(resDotted.name.endsWith('.tex'));

  // Trailing spaces/dots on stem before extension are trimmed cleanly
  const trailing = 'Title' + ' '.repeat(175) + '. . .tex';
  const resTrailing = sanitizeExportFilename(trailing);
  assert.equal(resTrailing.extension, 'tex');
  assert.equal(resTrailing.name, 'Title.tex');

  // Surrogate pair right at the 176-char stem boundary for .tex does not split a surrogate pair
  const surrogateTitle = 'X'.repeat(175) + '𝜋' + 'Y'.repeat(30) + '.tex';
  const resSurrogate = sanitizeExportFilename(surrogateTitle);
  assert.ok(resSurrogate.name.length <= 180);
  assert.equal(resSurrogate.extension, 'tex');
  assert.equal(hasLoneSurrogate(resSurrogate.name), false, 'Truncated export filename must not have lone surrogates');

  // Trailing whitespace after .json still classifies as json
  assert.deepEqual({...sanitizeExportFilename('vault-backup.json   ')}, {name: 'vault-backup.json', extension: 'json'});

  // Invalid/control characters replaced without losing extension
  assert.deepEqual({...sanitizeExportFilename('Notes: Ch<1>/Part*.tex')}, {name: 'Notes_ Ch_1__Part_.tex', extension: 'tex'});

  // Verify main.cjs axiom:export uses sanitizeExportFilename and returns both cancelled:true & canceled:true
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const exportBody = extractBalancedBlock(mainSrc, /ipcMain\.handle\(\s*['"]axiom:export['"]\s*,\s*async\s*\([^)]*\)\s*=>/);
  assert.ok(exportBody);
  assert.match(exportBody, /sanitizeExportFilename\(payload\?\.filename\)/);
  assert.match(exportBody, /cancelled\s*:\s*true\s*,\s*canceled\s*:\s*true\s*,\s*error\s*:\s*['"]Export cancelled\.['"]/);

  // Verify coupled renderer callers accept both canceled and cancelled without throwing error banners
  const drawingSrc = fs.readFileSync(path.join(ASSETS, 'drawing-panel.mjs'), 'utf8');
  const saveOutputBody = extractBalancedBlock(drawingSrc, /async\s+function\s+saveOutput\s*\([^)]*\)/);
  assert.ok(saveOutputBody);
  assert.match(saveOutputBody, /result\?\.canceled\s*\|\|\s*result\?\.cancelled/);

  const mdImportSrc = fs.readFileSync(path.join(ASSETS, 'markdown-import.mjs'), 'utf8');
  const originalsBody = extractBalancedBlock(mdImportSrc, /async\s+function\s+originals\s*\([^)]*\)/);
  assert.ok(originalsBody);
  assert.match(originalsBody, /if\s*\(\s*result\?\.cancelled\s*\|\|\s*result\?\.canceled\s*\)\s*return\s*;/);
});

// ============================================================================
// 72.5 (Fix #15): Legacy validStateBytes deferral, safe manifest & hash-verified discard
// ============================================================================

test('72.5a: legacy save defers validStateBytes until vault.json commits, preserving 5B-6b split-commit recovery', t => {
  const base = makeTempDir(t, 'axioma-v72-15a-');
  const store = new VaultStore({userData: base});
  const updatedAt = new Date().toISOString();
  const rev1 = {schemaVersion: 1, activeId: 'n1', settings: {extra: 'Rev 1'}, notes: [{id: 'n1', title: 'One', source: 'Body', updatedAt}]};
  assert.equal(store.save(JSON.stringify(rev1), store.token), true, store.lastError);
  const rev1ValidStateBytes = Buffer.from(store.validStateBytes);

  // Simulate TWO consecutive metadata saves whose vault.json commit fails (rev2 then rev3).
  // Before our fix, rev2 prematurely mutated this.validStateBytes, causing rev3's L1234 write
  // to overwrite .axiom/state.backup.json with uncommitted rev2 and breaking 5B-6b split-commit recovery!
  const vaultJsonPath = path.join(store.active.path, 'vault.json');
  const origRename = fs.renameSync;
  fs.renameSync = function patchedRename(src, dst) {
    if (path.resolve(dst) === path.resolve(vaultJsonPath)) {
      const err = new Error('Simulated legacy vault.json failure');
      err.code = 'EIO';
      throw err;
    }
    return origRename.call(this, src, dst);
  };
  const rev2 = {schemaVersion: 1, activeId: 'n1', settings: {extra: 'Rev 2'}, notes: [{id: 'n1', title: 'One', source: 'Body', updatedAt}]};
  const rev3 = {schemaVersion: 1, activeId: 'n1', settings: {extra: 'Rev 3'}, notes: [{id: 'n1', title: 'One', source: 'Body', updatedAt}]};
  try {
    assert.equal(store.save(JSON.stringify(rev2), store.token), false);
    // validStateBytes must still hold rev1 (last fully committed legacy snapshot!), while stateHash tracks on-disk rev2
    assert.equal(Buffer.compare(store.validStateBytes, rev1ValidStateBytes), 0, 'validStateBytes must not advance before vault.json commits');
    assert.equal(store.stateHash, store.diskHash('.axiom/state.json', 64 * 1024 * 1024));

    assert.equal(store.save(JSON.stringify(rev3), store.token), false);
    assert.equal(Buffer.compare(store.validStateBytes, rev1ValidStateBytes), 0, 'validStateBytes must still hold rev1 after second failed vault.json');
  } finally {
    fs.renameSync = origRename;
  }

  // .axiom/state.backup.json MUST still equal rev1 (matching vault.json), NOT poisoned with rev2!
  const backupData = JSON.parse(fs.readFileSync(path.join(store.active.path, '.axiom', 'state.backup.json'), 'utf8')).data;
  const legacyData = JSON.parse(fs.readFileSync(vaultJsonPath, 'utf8'));
  assert.equal(JSON.stringify(backupData), JSON.stringify(legacyData), 'state.backup.json must match last committed vault.json');

  // Reopening a fresh VaultStore must detect split-commit via 5B-6b and keep the newest rev3 .axiom/state.json!
  const reopened = new VaultStore({userData: base});
  assert.equal(reopened.recoveryRequired, false);
  const loadedExtra = JSON.parse(reopened.read()).settings.extra;
  assert.equal(loadedExtra, 'Rev 3', 'Split-commit recovery must preserve newest .axiom/state.json (Rev 3)');

  // Also verify transient-failure retry self-heals on the original store instance (v31/v56 invariant)
  assert.equal(store.save(JSON.stringify(rev3), store.token), true, store.lastError);
  assert.equal(JSON.parse(fs.readFileSync(vaultJsonPath, 'utf8')).settings.extra, 'Rev 3');
});

test('72.5b/c: importAttachment preserves corrupt manifest & cleans up on failure; discardAttachments verifies SHA-256 before unlink', t => {
  const base = makeTempDir(t, 'axioma-v72-15bc-');
  const vaultDir = path.join(base, 'vault');
  fs.mkdirSync(vaultDir, {recursive: true});
  const store = new VaultStore({userData: path.join(base, 'profile')});
  store.openFolder(vaultDir);

  // Import two attachments normally
  const attKeep = store.importAttachment({vaultToken: store.token, name: 'keep.png', base64: PNG_A_B64});
  const attEdit = store.importAttachment({vaultToken: store.token, name: 'edited.png', base64: PNG_A_B64});
  const attRemove = store.importAttachment({vaultToken: store.token, name: 'remove.png', base64: PNG_A_B64});
  const attMissing = store.importAttachment({vaultToken: store.token, name: 'gone.png', base64: PNG_A_B64});

  const manifestPath = path.join(vaultDir, '.axiom', 'attachment-index.json');
  const editFilePath = path.join(vaultDir, ...attEdit.path.split('/'));
  const removeFilePath = path.join(vaultDir, ...attRemove.path.split('/'));
  const missingFilePath = path.join(vaultDir, ...attMissing.path.split('/'));

  // Externally modify attEdit bytes (user replaced image with new diagram!) and externally remove attMissing
  const modifiedBytes = Buffer.from(PNG_B_B64, 'base64');
  fs.writeFileSync(editFilePath, modifiedBytes);
  fs.rmSync(missingFilePath);

  // discardAttachments:
  // - attRemove (hash matches) -> unlinked + removed from manifest
  // - attEdit (hash mismatch!) -> NOT unlinked, modified bytes preserved, manifest entry kept
  // - attMissing (ENOENT) -> stale manifest entry cleaned cleanly
  const discarded = store.discardAttachments({
    vaultToken: store.token,
    paths: [attRemove.path, attEdit.path, attMissing.path],
  });
  assert.equal(discarded.ok, true);
  assert.equal(discarded.removed, 1);
  assert.equal(fs.existsSync(removeFilePath), false, 'Hash-matched attachment must be unlinked');
  assert.equal(fs.existsSync(editFilePath), true, 'Externally modified attachment must NOT be unlinked');
  assert.equal(Buffer.compare(fs.readFileSync(editFilePath), modifiedBytes), 0, 'Externally modified bytes must stay intact');

  const manifestAfterDiscard = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(Object.hasOwn(manifestAfterDiscard, attKeep.path));
  assert.ok(Object.hasOwn(manifestAfterDiscard, attEdit.path), 'Modified attachment must remain tracked in manifest');
  assert.equal(Object.hasOwn(manifestAfterDiscard, attRemove.path), false);
  assert.equal(Object.hasOwn(manifestAfterDiscard, attMissing.path), false);

  // Simulate atomicWrite failure when persisting attachment-index.json -> newly created image must be cleaned up!
  const beforeFiles = new Set(fs.readdirSync(path.join(vaultDir, 'attachments')));
  const origRename = fs.renameSync;
  fs.renameSync = function failManifestRename(src, dst) {
    if (path.resolve(dst) === path.resolve(manifestPath)) {
      const err = new Error('Simulated manifest write error');
      err.code = 'EIO';
      throw err;
    }
    return origRename.call(this, src, dst);
  };
  try {
    assert.throws(
      () => store.importAttachment({vaultToken: store.token, name: 'orphan-check.png', base64: PNG_B_B64}),
      /Simulated manifest write error/
    );
  } finally {
    fs.renameSync = origRename;
  }
  const afterFailFiles = new Set(fs.readdirSync(path.join(vaultDir, 'attachments')));
  assert.deepEqual([...afterFailFiles].sort(), [...beforeFiles].sort(), 'Failed manifest write must clean up newly created attachment');

  // Corrupt .axiom/attachment-index.json -> BOTH importAttachment and discardAttachments throw and preserve disk file + zero orphans!
  const corruptRaw = '{not-valid-json';
  fs.writeFileSync(manifestPath, corruptRaw, 'utf8');
  assert.throws(
    () => store.importAttachment({vaultToken: store.token, name: 'should-abort.png', base64: PNG_B_B64}),
    /unreadable or corrupt/i
  );
  assert.equal(fs.readFileSync(manifestPath, 'utf8'), corruptRaw, 'Corrupt manifest must NOT be overwritten');
  assert.deepEqual(
    fs.readdirSync(path.join(vaultDir, 'attachments')).sort(),
    [...beforeFiles].sort(),
    'Aborted importAttachment on corrupt manifest must leave zero orphan images'
  );
  assert.throws(
    () => store.discardAttachments({vaultToken: store.token, paths: [attKeep.path]}),
    /unreadable or corrupt/i
  );
  assert.equal(fs.readFileSync(manifestPath, 'utf8'), corruptRaw);

  // Invalid non-object manifest ("[]") also rejected without wiping
  fs.writeFileSync(manifestPath, '[]', 'utf8');
  assert.throws(
    () => store.importAttachment({vaultToken: store.token, name: 'array-manifest.png', base64: PNG_B_B64}),
    /ownership index is invalid/i
  );
  assert.equal(fs.readFileSync(manifestPath, 'utf8'), '[]');
});

// ============================================================================
// 72.6 (Fix #16): Normalized Markdown image basename fallback (native + renderer)
// ============================================================================

test('72.6: Markdown image basename fallback resolves URL-encoded, fragment, query, and %23 names end-to-end while blocking traversal/folder misses', t => {
  const base = makeTempDir(t, 'axioma-v72-16-');
  const root = path.join(base, 'md-vault');
  fs.mkdirSync(path.join(root, 'notes'), {recursive: true});
  fs.mkdirSync(path.join(root, 'assets'), {recursive: true});

  const pngBytes = Buffer.from(PNG_A_B64, 'base64');
  fs.writeFileSync(path.join(root, 'assets', 'my fig.png'), pngBytes);
  fs.writeFileSync(path.join(root, 'assets', 'fig.png'), pngBytes);
  fs.writeFileSync(path.join(root, 'assets', 'C#-plot.png'), pngBytes);
  fs.writeFileSync(path.join(base, 'outside.png'), pngBytes);

  const mdContent = [
    '# Image Resolution',
    '![Space](my%20fig.png)',
    '![Frag](fig.png#center)',
    '![SlashFrag](fig.png#sec/1)',
    '![QueryFrag](my%20fig.png?raw=1#dark)',
    '![HashEncoded](C%23-plot.png#center)',
    '![[my%20fig.png#center]]',
  ].join('\n\n');
  const noteFile = path.join(root, 'notes', 'doc.md');
  fs.writeFileSync(noteFile, mdContent, 'utf8');

  // Verify resolvePath strips #fragment BEFORE decodeURIComponent
  assert.equal(resolvePath('C%23-plot.png#center', 'notes/doc.md'), 'notes/C#-plot.png');
  assert.equal(resolvePath('C%23-plot.png#center', 'root.md'), 'C#-plot.png');
  assert.equal(resolvePath('fig.png#sec/1', 'root.md'), 'fig.png');

  // 1. Folder mode
  const folderSelection = readMarkdownSelection({folder: root});
  assert.equal(folderSelection.ok, true);
  assert.deepEqual(folderSelection.warnings, []);
  const folderAttPaths = folderSelection.attachments.map(a => a.path).sort();
  assert.deepEqual(folderAttPaths, ['assets/C#-plot.png', 'assets/fig.png', 'assets/my fig.png']);

  // End-to-end renderer conversion via prepareMarkdownImport
  const attachmentPaths = {
    'assets/C#-plot.png': 'attachments/c-plot.png',
    'assets/fig.png': 'attachments/fig.png',
    'assets/my fig.png': 'attachments/my-fig.png',
  };
  let seq = 0;
  const prepared = prepareMarkdownImport({
    files: folderSelection.files,
    attachments: folderSelection.attachments,
    attachmentPaths,
    id: () => 'id-' + ++seq,
  });
  assert.deepEqual(prepared.warnings, [], `Expected zero renderer warnings, got: ${prepared.warnings.join('; ')}`);
  const tex = prepared.notes[0].source;
  assert.ok(tex.includes('\\includegraphics[width=0.9\\linewidth,keepaspectratio]{attachments/my-fig.png}'));
  assert.ok(tex.includes('\\includegraphics[width=0.9\\linewidth,keepaspectratio]{attachments/fig.png}'));
  assert.ok(tex.includes('\\includegraphics[width=0.9\\linewidth,keepaspectratio]{attachments/c-plot.png}'));
  assert.ok(tex.includes('![[attachments/my-fig.png#center]]'));

  // 2. Single-file (!folder) mode: note in root with subfolder assets/ (triggers needsSearch + walk)
  const rootNoteFile = path.join(root, 'index.md');
  fs.writeFileSync(rootNoteFile, mdContent, 'utf8');
  const fileSelection = readMarkdownSelection({files: [rootNoteFile]});
  assert.equal(fileSelection.ok, true);
  assert.deepEqual(fileSelection.warnings, []);
  assert.deepEqual(
    fileSelection.attachments.map(a => a.path).sort(),
    ['assets/C#-plot.png', 'assets/fig.png', 'assets/my fig.png']
  );

  // 3. Negative security & folder-qualification checks: escaping paths, schemes, and explicit wrong-folder misses must NOT copy unrelated images
  const negRoot = path.join(base, 'neg-vault');
  fs.mkdirSync(path.join(negRoot, 'notes'), {recursive: true});
  fs.mkdirSync(path.join(negRoot, 'assets'), {recursive: true});
  fs.writeFileSync(path.join(negRoot, 'assets', 'fig.png'), pngBytes);
  fs.writeFileSync(path.join(negRoot, 'notes', 'neg.md'), [
    '![Escape1](../outside.png)',
    '![Escape2](%2e%2e/outside.png)',
    '![Scheme](file%3A///c:/outside.png)',
    '![WrongDir](wrong-folder/fig.png)',
    '![EncodedSlash](sub%2Ffig.png)',
  ].join('\n\n'), 'utf8');
  const negSelection = readMarkdownSelection({folder: negRoot});
  assert.equal(negSelection.ok, true);
  assert.deepEqual(negSelection.attachments, [], 'Escaping, schemed, and explicit wrong-folder references must not copy assets/fig.png');
  assert.ok(negSelection.warnings.length >= 4);
});
