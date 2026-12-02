import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { VaultStore, unwrapManagedNoteTex } = require('../desktop/vault-store.cjs');

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const DESKTOP = path.join(ROOT, 'desktop');

test('Task (1): Managed .tex files in the vault use clean note names without random hex suffixes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiomatex-v39-texnames-'));
  try {
    const userDataPath = path.join(tmpDir, 'userData');
    const vaultFolder = path.join(tmpDir, 'Measure Theory');
    fs.mkdirSync(vaultFolder, { recursive: true });

    const store = new VaultStore({ userData: userDataPath });
    const opened = store.openFolder(vaultFolder);
    assert.equal(opened.ok, true);

    const payload = {
      schemaVersion: 1,
      activeId: 'n1',
      settings: { fontSize: 21, preamble: '' },
      notes: [
        {
          id: 'n1',
          title: 'Lebesgue Outer Measure',
          source: 'Let $m^*(A)$ denote the outer measure of $A$.',
          preamble: '',
          updatedAt: '2026-11-18T00:00:00.000Z',
        },
        {
          id: 'n2',
          title: 'The principle of least action',
          source: '$$S[q] = \\int_{t_0}^{t_1} L(q, \\dot{q}, t)\\,dt$$',
          preamble: '',
          updatedAt: '2026-11-18T00:00:00.000Z',
        },
        {
          id: 'n3',
          title: 'main.tex',
          kind: 'render',
          source: '\\documentclass{article}\n\\begin{document}\nHello Render\n\\end{document}',
          preamble: '',
          updatedAt: '2026-11-18T00:00:00.000Z',
        },
      ],
    };

    assert.equal(store.save(JSON.stringify(payload), store.token), true, store.lastError);

    const state = JSON.parse(fs.readFileSync(path.join(vaultFolder, '.axiom', 'state.json'), 'utf8'));
    assert.equal(state.files.n1.path, 'Lebesgue-Outer-Measure.tex');
    assert.equal(state.files.n2.path, 'The-principle-of-least-action.tex');
    assert.equal(state.files.n3.path, 'main.tex');

    // Verify no random 8-character hex suffix is appended
    for (const file of Object.values(state.files)) {
      assert.doesNotMatch(file.path, /-[a-f0-9]{8}\.tex$/i);
      assert.equal(fs.existsSync(path.join(vaultFolder, file.path)), true);
    }

    // Verify collision handling appends -1 cleanly when two notes share a title stem
    payload.notes.push({
      id: 'n4',
      title: 'Lebesgue Outer Measure',
      source: 'Second note with the same title.',
      preamble: '',
      updatedAt: '2026-11-18T00:00:00.000Z',
    });
    assert.equal(store.save(JSON.stringify(payload), store.token), true, store.lastError);
    const stateAfterCollision = JSON.parse(fs.readFileSync(path.join(vaultFolder, '.axiom', 'state.json'), 'utf8'));
    assert.equal(stateAfterCollision.files.n1.path, 'Lebesgue-Outer-Measure.tex');
    assert.equal(stateAfterCollision.files.n4.path, 'Lebesgue-Outer-Measure-1.tex');
    assert.equal(
      unwrapManagedNoteTex(fs.readFileSync(path.join(vaultFolder, 'Lebesgue-Outer-Measure.tex'), 'utf8')).source,
      'Let $m^*(A)$ denote the outer measure of $A$.'
    );
    assert.equal(
      unwrapManagedNoteTex(fs.readFileSync(path.join(vaultFolder, 'Lebesgue-Outer-Measure-1.tex'), 'utf8')).source,
      'Second note with the same title.'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Task (2): Deleting the active vault redirects to the latest non-deleted vault and never creates "New vault"', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiomatex-v39-del-active-'));
  try {
    const userDataPath = path.join(tmpDir, 'userData');
    const store = new VaultStore({ userData: userDataPath });

    const vaultAPath = path.join(tmpDir, 'Math 126');
    const vaultBPath = path.join(tmpDir, 'Real Analysis');
    const vaultCPath = path.join(tmpDir, 'Temporary Vault');
    fs.mkdirSync(vaultAPath, { recursive: true });
    fs.mkdirSync(vaultBPath, { recursive: true });
    fs.mkdirSync(vaultCPath, { recursive: true });

    // User works on Math 126, then Real Analysis, then Temporary Vault
    const openA = store.openFolder(vaultAPath);
    assert.equal(
      store.save(
        JSON.stringify({
          schemaVersion: 1,
          activeId: 'a1',
          settings: { fontSize: 21, preamble: '' },
          notes: [{ id: 'a1', title: 'Calculus III', source: '$\\nabla f$', updatedAt: '2026-11-18T00:00:00.000Z' }],
        }),
        openA.vault.token
      ),
      true
    );

    const openB = store.openFolder(vaultBPath);
    assert.equal(
      store.save(
        JSON.stringify({
          schemaVersion: 1,
          activeId: 'b1',
          settings: { fontSize: 21, preamble: '' },
          notes: [{ id: 'b1', title: 'Borel Sets', source: '$\\mathcal{B}(\\mathbb{R})$', updatedAt: '2026-11-18T00:00:00.000Z' }],
        }),
        openB.vault.token
      ),
      true
    );

    const openC = store.openFolder(vaultCPath);
    assert.equal(
      store.save(
        JSON.stringify({
          schemaVersion: 1,
          activeId: 'c1',
          settings: { fontSize: 21, preamble: '' },
          notes: [{ id: 'c1', title: 'Scratch', source: '$x+y$', updatedAt: '2026-11-18T00:00:00.000Z' }],
        }),
        openC.vault.token
      ),
      true
    );

    // Delete 'Temporary Vault' (currently active)
    const planC = store.deletionPlan(store.token);
    const delC = store.deleteVault(store.token, planC.id);
    assert.equal(delC.ok, true);
    assert.equal(delC.deleted, true);

    // Must redirect to 'Real Analysis' (the vault worked on right before 'Temporary Vault')
    assert.equal(delC.vault.id, openB.vault.id);
    assert.equal(delC.vault.name, 'Real Analysis');
    assert.equal(store.info().id, openB.vault.id);
    assert.equal(JSON.parse(delC.raw).notes[0].title, 'Borel Sets');

    // Verify NO "New vault" was created in the vault list or on disk
    const listAfterC = store.list();
    assert.equal(listAfterC.recent.some(v => /new[- ]vault/i.test(v.name)), false, 'Must not create a "New vault" entry');
    assert.equal(listAfterC.recent.some(v => v.id === openC.vault.id), false, 'Deleted vault must be removed from list');
    assert.equal(fs.existsSync(path.join(userDataPath, 'vaults')), false, 'Must not create userData/vaults/New-vault-* folders');

    // Now delete 'Real Analysis' (currently active) -> must redirect to 'Math 126'
    const planB = store.deletionPlan(store.token);
    const delB = store.deleteVault(store.token, planB.id);
    assert.equal(delB.ok, true);
    assert.equal(delB.vault.id, openA.vault.id);
    assert.equal(delB.vault.name, 'Math 126');
    assert.equal(JSON.parse(delB.raw).notes[0].title, 'Calculus III');

    // Now delete 'Math 126' (currently active) -> must redirect to 'legacy' ('My notes')
    const planA = store.deletionPlan(store.token);
    const delA = store.deleteVault(store.token, planA.id);
    assert.equal(delA.ok, true);
    assert.equal(delA.vault.id, 'legacy');
    assert.equal(store.list().recent.some(v => /new[- ]vault/i.test(v.name)), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Task (2): Right-click deleting an inactive vault in the vault list deletes that vault while keeping the active vault open, and resolveVaultPath supports Reveal vault location', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiomatex-v39-context-'));
  try {
    const userDataPath = path.join(tmpDir, 'userData');
    const store = new VaultStore({ userData: userDataPath });

    const vault1Path = path.join(tmpDir, 'Projective Geometry');
    const vault2Path = path.join(tmpDir, 'Active Research');
    fs.mkdirSync(vault1Path, { recursive: true });
    fs.mkdirSync(vault2Path, { recursive: true });

    const open1 = store.openFolder(vault1Path);
    assert.equal(
      store.save(
        JSON.stringify({
          schemaVersion: 1,
          activeId: 'p1',
          settings: { fontSize: 21, preamble: '' },
          notes: [{ id: 'p1', title: 'Desargues Theorem', source: 'Two triangles in perspective.', updatedAt: '2026-11-18T00:00:00.000Z' }],
        }),
        open1.vault.token
      ),
      true
    );
    assert.equal(fs.existsSync(path.join(vault1Path, 'Desargues-Theorem.tex')), true);

    const open2 = store.openFolder(vault2Path);
    assert.equal(
      store.save(
        JSON.stringify({
          schemaVersion: 1,
          activeId: 'r1',
          settings: { fontSize: 21, preamble: '' },
          notes: [{ id: 'r1', title: 'Current Work', source: 'Staying open.', updatedAt: '2026-11-18T00:00:00.000Z' }],
        }),
        open2.vault.token
      ),
      true
    );

    // Reveal vault location for both vaults
    const resolved1 = store.resolveVaultPath(open1.vault.id);
    assert.equal(resolved1.ok, true);
    assert.equal(resolved1.path, fs.realpathSync(vault1Path));
    const resolved2 = store.resolveVaultPath(open2.vault.id);
    assert.equal(resolved2.ok, true);
    assert.equal(resolved2.path, fs.realpathSync(vault2Path));

    // Delete inactive vault1 ('Projective Geometry') while vault2 ('Active Research') remains open
    const activeTokenBefore = store.token;
    const plan1 = store.deletionPlan(store.token, open1.vault.id);
    assert.equal(plan1.name, 'Projective Geometry');
    assert.equal(plan1.noteCount, 1);
    assert.equal(plan1.managedNoteFiles, 1);

    const del1 = store.deleteVault(store.token, plan1.id);
    assert.equal(del1.ok, true);
    assert.equal(del1.deleted, true);
    assert.equal(del1.deletedInactive, true);
    assert.equal(del1.deletedVaultId, open1.vault.id);

    // Managed .tex in vault1 was removed and backed up
    assert.equal(fs.existsSync(path.join(vault1Path, 'Desargues-Theorem.tex')), false);
    assert.equal(fs.existsSync(path.join(del1.backupPath, 'Desargues-Theorem.tex')), true);

    // User stays in vault2 ('Active Research') with the same token and notes intact
    assert.equal(store.info().id, open2.vault.id);
    assert.equal(store.token, activeTokenBefore);
    assert.equal(JSON.parse(store.read()).notes[0].title, 'Current Work');

    // vault1 is gone from the vault list, and no "New vault" was created
    const list = store.list();
    assert.equal(list.recent.some(v => v.id === open1.vault.id), false);
    assert.equal(list.recent.some(v => v.id === open2.vault.id), true);
    assert.equal(list.recent.some(v => /new[- ]vault/i.test(v.name)), false);

    // Verify UI wiring for right-click context menu in workspace.mjs, main.cjs, preload.cjs, and workspace-polish.css
    const workspaceMjs = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
    const mainCjs = fs.readFileSync(path.join(DESKTOP, 'main.cjs'), 'utf8');
    const preloadCjs = fs.readFileSync(path.join(DESKTOP, 'preload.cjs'), 'utf8');
    const polishCss = fs.readFileSync(path.join(ASSETS, 'workspace-polish.css'), 'utf8');

    assert.match(workspaceMjs, /id='vault-context-menu'/);
    assert.match(workspaceMjs, /button\('Delete this vault'/);
    assert.match(workspaceMjs, /button\('Reveal vault location'/);
    assert.match(workspaceMjs, /row\.addEventListener\('contextmenu'/);
    assert.match(mainCjs, /handle\('axiom:vault-reveal'/);
    assert.match(mainCjs, /shell\.openPath\(resolved\.path\)/);
    assert.match(preloadCjs, /revealVault:/);
    assert.match(polishCss, /\.vault-context-menu\{/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
