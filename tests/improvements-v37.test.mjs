import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { extractHtmlElement, findHtmlTags, hasHtmlClass } from './test-helpers.mjs';

const require = createRequire(import.meta.url);
const { VaultStore } = require('../desktop/vault-store.cjs');

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

test('(1) Locally deleted vault folders and AxiomaTeX-deleted vaults do not appear in the vault list', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiomatex-v37-vaults-'));
  try {
    const userDataPath = path.join(tmpDir, 'userData');
    const store = new VaultStore({ userData: userDataPath });

    // Create three vault folders on disk
    const vaultAPath = path.join(tmpDir, 'Math 126');
    const vaultBPath = path.join(tmpDir, 'testtesttesttest');
    const vaultCPath = path.join(tmpDir, 'Projective Geometry');
    fs.mkdirSync(vaultAPath, { recursive: true });
    fs.mkdirSync(vaultBPath, { recursive: true });
    fs.mkdirSync(vaultCPath, { recursive: true });

    const openA = store.openFolder(vaultAPath);
    const openB = store.openFolder(vaultBPath);
    const openC = store.openFolder(vaultCPath);
    assert.equal(openA.ok, true);
    assert.equal(openB.ok, true);
    assert.equal(openC.ok, true);

    // Verify all 3 folders + Personal vault are in list().recent
    const initialList = store.list();
    assert.equal(initialList.recent.some(v => v.name === 'testtesttesttest'), true);
    assert.equal(initialList.recent.some(v => v.name === 'Math 126'), true);
    assert.equal(initialList.recent.some(v => v.name === 'Projective Geometry'), true);

    // Simulate user deleting 'testtesttesttest' locally in Windows Explorer / shell
    fs.rmSync(vaultBPath, { recursive: true, force: true });
    assert.equal(fs.existsSync(vaultBPath), false);

    // Calling store.list() must automatically prune the locally deleted folder and persist vaults.json
    const afterLocalDeleteList = store.list();
    assert.equal(
      afterLocalDeleteList.recent.some(v => v.name === 'testtesttesttest' || v.id === openB.vault.id),
      false,
      'Locally deleted vault folder testtesttesttest must not appear in store.list().recent'
    );
    const persistedRegistry = JSON.parse(fs.readFileSync(path.join(userDataPath, 'vaults.json'), 'utf8'));
    assert.equal(
      persistedRegistry.recent.some(v => v.name === 'testtesttesttest' || v.id === openB.vault.id),
      false,
      'Locally deleted vault folder must be pruned from persisted vaults.json registry'
    );

    // Now delete the active vault ('Projective Geometry') via AxiomaTeX's deleteVault()
    const plan = store.deletionPlan(store.token);
    const delResult = store.deleteVault(store.token, plan.id);
    assert.equal(delResult.ok, true);
    assert.equal(delResult.deleted, true);

    const afterAxiomaDeleteList = store.list();
    assert.equal(
      afterAxiomaDeleteList.recent.some(v => v.id === openC.vault.id || v.name === 'Projective Geometry'),
      false,
      'Vault deleted via AxiomaTeX must not appear in store.list().recent'
    );
    assert.equal(afterAxiomaDeleteList.recent.some(v => v.name === 'Math 126'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('(1) Switching to a vault deleted while the vault modal was already open prunes it from the registry and refreshes the UI vault list', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiomatex-v37-switch-'));
  try {
    const userDataPath = path.join(tmpDir, 'userData');
    const store = new VaultStore({ userData: userDataPath });

    const ghostPath = path.join(tmpDir, 'DeletedWhileModalOpen');
    fs.mkdirSync(ghostPath, { recursive: true });
    const openedGhost = store.openFolder(ghostPath);
    assert.equal(openedGhost.ok, true);

    // Switch back to Personal vault so ghostPath is not active
    const switchedLegacy = store.switch('legacy');
    assert.equal(switchedLegacy.ok, true);

    // Delete ghostPath locally before clicking it in the open modal
    fs.rmSync(ghostPath, { recursive: true, force: true });

    // Attempting to switch to it throws an informative error, and pruneMissingVaults removes it immediately
    assert.throws(() => store.switch(openedGhost.vault.id), /deleted locally and has been removed from your vault list/);
    assert.equal(
      store.list().recent.some(v => v.id === openedGhost.vault.id || v.name === 'DeletedWhileModalOpen'),
      false,
      'Deleted vault must be pruned immediately when switch() detects it is missing'
    );

    // Verify workspace.mjs refreshes #vault-list when changeVault catches an error while #vault-modal is open
    const workspaceMjs = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
    assert.match(workspaceMjs, /if\s*\(\s*!\$\(\s*['"]vault-modal['"]\s*\)\.hidden\s*&&\s*window\.Native\?\.listVaults\s*\)/);
    assert.match(workspaceMjs, /listedVaults\s*=\s*latest\.recent\s*\|\|\s*\[\]\s*;\s*renderVaultList\s*\(\s*\)\s*;/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('(2) "MATHEMATICS · PHYSICS" and "Saved in [vault name]" (.note-meta) are completely removed from display to give more space to the editing field', () => {
  const indexHtml = fs.readFileSync(path.join(ASSETS, 'index.html'), 'utf8');
  const appMjs = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  const styleCss = fs.readFileSync(path.join(ASSETS, 'style.css'), 'utf8');
  const compactUiCss = fs.readFileSync(path.join(ASSETS, 'compact-ui.css'), 'utf8');
  const workspacePolishCss = fs.readFileSync(path.join(ASSETS, 'workspace-polish.css'), 'utf8');

  assert.equal(
    indexHtml.includes('MATHEMATICS · PHYSICS'),
    false,
    'index.html must not contain MATHEMATICS · PHYSICS'
  );
  const noteMetaEl = extractHtmlElement(indexHtml, 'div', attrs => hasHtmlClass(attrs, 'note-meta'));
  assert.ok(noteMetaEl, 'Expected <div class="note-meta"> in index.html');
  assert.ok(noteMetaEl.attrs.has('hidden'), '.note-meta must have hidden attribute in index.html');
  const tagSpans = findHtmlTags(noteMetaEl.innerHtml, 'span', attrs => hasHtmlClass(attrs, 'tag'));
  assert.equal(tagSpans.length, 1, 'Expected one .tag span inside .note-meta');
  assert.ok(tagSpans[0].attrs.has('hidden'), '.note-meta .tag must have hidden attribute');
  const savedSpans = findHtmlTags(noteMetaEl.innerHtml, 'span', attrs => attrs.get('data-id') === 'saved-status');
  assert.equal(savedSpans.length, 1, 'Expected one [data-id="saved-status"] span inside .note-meta');
  assert.equal(savedSpans[0].attrs.get('role'), 'status', '[data-id="saved-status"] must keep role="status"');
  assert.ok(savedSpans[0].attrs.has('hidden'), '[data-id="saved-status"] must have hidden attribute');
  assert.equal(
    appMjs.includes("textContent='FULL LATEX DOCUMENT'"),
    false,
    'app.mjs must not populate .note-meta .tag with FULL LATEX DOCUMENT'
  );
  assert.match(styleCss, /\.note-meta\{display:none!important\}/);
  assert.match(compactUiCss, /\.pane-body \.note-meta\{display:none!important\}/);
  assert.match(workspacePolishCss, /\.pane-body \.note-meta\{display:none!important\}/);
});
