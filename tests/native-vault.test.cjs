'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {VaultStore, unwrapManagedNoteTex} = require('../desktop/vault-store.cjs');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
const fixture = t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v12-vault-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  const userData = path.join(base, 'profile');
  const folder = name => {const full = path.join(base, name); fs.mkdirSync(full); return full;};
  return {base, userData, folder, store: new VaultStore({userData})};
};
const note = (id, title, source) => ({id, title, source, updatedAt: '2026-09-08T12:00:00.000Z'});
const raw = notes => JSON.stringify({schemaVersion: 1, notes, activeId: notes[0]?.id || null, settings: {preamble: ''}});
const state = folder => JSON.parse(fs.readFileSync(path.join(folder, '.axiom', 'state.json'), 'utf8'));

test('legacy vault upgrades in place and retains the old JSON backup and editable .tex', t => {
  const {userData, store: initial} = fixture(t);
  assert.equal(initial.read(), '');
  const legacy = path.join(userData, 'notes'), oldRaw = raw([note('legacy-note', 'Physics', '$E=mc^2$')]);
  fs.writeFileSync(path.join(legacy, 'vault.json'), oldRaw);
  const store = new VaultStore({userData});
  assert.equal(store.info().id, 'legacy');
  assert.deepEqual(JSON.parse(store.read()), JSON.parse(oldRaw));
  assert.equal(fs.existsSync(path.join(legacy, '.axiom')), false);
  assert.equal(store.save(oldRaw, store.info().token), true);
  const mapping = state(legacy).files['legacy-note'];
  const legacyDiskTex = fs.readFileSync(path.join(legacy, mapping.path), 'utf8');
  assert.match(legacyDiskTex, /\\documentclass/);
  assert.equal(unwrapManagedNoteTex(legacyDiskTex).source, '$E=mc^2$');
  const edited = raw([note('legacy-note', 'Physics', '$E^2=p^2c^2+m^2c^4$')]);
  assert.equal(store.save(edited, store.info().token), true);
  assert.equal(fs.readFileSync(path.join(legacy, 'vault.backup.json'), 'utf8'), oldRaw);
  assert.equal(JSON.parse(new VaultStore({userData}).read()).notes[0].source, '$E^2=p^2c^2+m^2c^4$');
});

test('opening a folder reads existing tex and md without modifying originals', t => {
  const {store, folder} = fixture(t), target = folder('Research');
  fs.mkdirSync(path.join(target, 'Mechanics'));
  fs.writeFileSync(path.join(target, 'Mechanics', 'Action.tex'), '\\[S=\\int L\\,dt\\]');
  fs.writeFileSync(path.join(target, 'Field.md'), '# Fields\n$F=dA$');
  const opened = store.openFolder(target), data = JSON.parse(opened.raw);
  assert.equal(data.notes.length, 2);
  assert.equal(fs.existsSync(path.join(target, '.axiom')), false);
  const texNote = data.notes.find(n => n.title === 'Action'); texNote.source += '\nEdited in Axiom.';
  assert.equal(store.save(JSON.stringify(data), opened.vault.token), true);
  assert.equal(fs.readFileSync(path.join(target, 'Mechanics', 'Action.tex'), 'utf8'), '\\[S=\\int L\\,dt\\]');
  assert.equal(fs.readFileSync(path.join(target, 'Field.md'), 'utf8'), '# Fields\n$F=dA$');
  const mapping = state(target).files[texNote.id];
  assert.equal(mapping.path, 'Action.tex');
  const actionDiskTex = fs.readFileSync(path.join(target, mapping.path), 'utf8');
  assert.match(actionDiskTex, /\\documentclass/);
  assert.equal(unwrapManagedNoteTex(actionDiskTex).source, texNote.source);
  assert.equal(JSON.parse(store.reload(opened.vault.token).raw).notes.length, 2);
});

test('new notes get unique safe editable filenames and existing files are preserved', t => {
  const {store, folder} = fixture(t), target = folder('Notes');
  store.openFolder(target);
  const data = raw([note('a', '../CON:<x>', 'first'), note('b', '../CON:<x>', 'second')]);
  assert.equal(store.save(data, store.info().token), true);
  const files = Object.values(state(target).files);
  assert.equal(new Set(files.map(f => f.path)).size, 2);
  for (const file of files) assert.match(file.path, /^[A-Za-z0-9][A-Za-z0-9_-]+\.tex$/);
  assert.deepEqual(files.map(f => unwrapManagedNoteTex(fs.readFileSync(path.join(target, f.path), 'utf8')).source).sort(), ['first', 'second']);
});

test('tokens invalidate stale saves even after switching back to the same vault', t => {
  const {store, folder} = fixture(t), first = store.openFolder(folder('First'));
  assert.equal(store.save(raw([note('a', 'First', 'A')]), first.vault.token), true);
  const second = store.openFolder(folder('Second'));
  assert.equal(store.save(raw([note('bad', 'Wrong vault', 'wrong')]), first.vault.token), false);
  assert.equal(JSON.parse(store.read()).notes.length, 0);
  store.switch(first.vault.id);
  assert.notEqual(store.info().token, first.vault.token);
  assert.equal(store.save(raw([note('bad', 'Wrong', 'wrong')]), first.vault.token), false);
  assert.throws(() => store.switch(second.vault.path), /Choose this vault/);
  assert.equal(JSON.parse(store.read()).notes[0].source, 'A');
});

test('external edits stop stale saves; reload brings changes in and rotates token', t => {
  const {store, folder} = fixture(t), target = folder('External');
  store.openFolder(target);
  const original = raw([note('a', 'Quantum', '$H\\psi=E\\psi$')]);
  assert.equal(store.save(original, store.info().token), true);
  const file = path.join(target, state(target).files.a.path), oldToken = store.info().token;
  fs.writeFileSync(file, 'Changed in another editor.');
  assert.equal(store.save(raw([note('a', 'Quantum', 'Stale edit')]), oldToken), false);
  assert.match(store.info().lastError, /outside Axiom/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Changed in another editor.');
  const reloaded = store.reload(oldToken);
  assert.notEqual(reloaded.vault.token, oldToken);
  assert.equal(JSON.parse(reloaded.raw).notes[0].source, 'Changed in another editor.');
  assert.equal(store.save(reloaded.raw, reloaded.vault.token), true);
});

test('another profile cannot silently overwrite vault metadata', t => {
  const {store, folder, base} = fixture(t), target = folder('Shared');
  store.openFolder(target); store.save(raw([note('a', 'Original', 'same source')]), store.info().token);
  const other = new VaultStore({userData: path.join(base, 'other-profile')}); other.openFolder(target);
  store.save(raw([note('a', 'Title edited elsewhere', 'same source')]), store.info().token);
  assert.equal(other.save(raw([note('a', 'Stale title', 'same source')]), other.info().token), false);
  assert.match(other.info().lastError, /another application/);
  assert.equal(state(target).data.notes[0].title, 'Title edited elsewhere');
});

test('removing a note preserves its disk file and does not reimport it on reload', t => {
  const {store, folder} = fixture(t), target = folder('Archive');
  store.openFolder(target); store.save(raw([note('a', 'Archived', 'Keep me')]), store.info().token);
  const file = path.join(target, state(target).files.a.path);
  assert.equal(store.save(raw([]), store.info().token), true);
  assert.equal(unwrapManagedNoteTex(fs.readFileSync(file, 'utf8')).source, 'Keep me');
  assert.equal(JSON.parse(store.reload(store.info().token).raw).notes.length, 0);
});

test('attachments are created on demand, unique, byte-preserving and vault-bound', t => {
  const {store, folder} = fixture(t), target = folder('Images');
  const opened = store.openFolder(target);
  assert.equal(fs.existsSync(path.join(target, 'attachments')), false);
  const first = store.importAttachment({vaultToken: opened.vault.token, name: '../../figure.png', base64: PNG});
  const second = store.importAttachment({vaultToken: opened.vault.token, name: '../../figure.png', base64: PNG});
  assert.equal(first.path, 'attachments/figure.png'); assert.equal(second.path, 'attachments/figure-1.png');
  assert.equal(fs.readFileSync(path.join(target, first.path)).toString('base64'), PNG);
  assert.equal(store.readAttachments({vaultToken: opened.vault.token, paths: [first.path]}).files[0].base64, PNG);
  store.switch('legacy');
  assert.throws(() => store.importAttachment({vaultToken: opened.vault.token, name: 'bad.png', base64: PNG}), /vault changed/);
});

test('attachment reads reject traversal, symbolic links and disguised non-images', t => {
  const {store, folder, base} = fixture(t), target = folder('Bounds');
  store.openFolder(target); const token = store.info().token;
  assert.throws(() => store.importAttachment({vaultToken: token, name: 'text.png', base64: Buffer.from('not an image').toString('base64')}), /Only PNG/);
  store.importAttachment({vaultToken: token, name: 'good.png', base64: PNG});
  for (const relative of ['../outside.png', 'attachments/../outside.png', '/outside.png', 'attachments\\outside.png', 'attachments/file:stream.png']) {
    assert.throws(() => store.readAttachments({vaultToken: token, paths: [relative]}), /Only images/);
  }
  const outside = path.join(base, 'outside.png'); fs.writeFileSync(outside, Buffer.from(PNG, 'base64'));
  try { fs.symlinkSync(outside, path.join(target, 'attachments', 'link.png')); } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') { t.skip('Windows symlink creation requires Developer Mode or elevation'); return; }
    throw err;
  }
  assert.throws(() => store.readAttachments({vaultToken: token, paths: ['attachments/link.png']}), /links/);
});

test('a linked attachments directory cannot redirect imported files', t => {
  const {store, folder} = fixture(t), target = folder('Linked'), outside = folder('Outside');
  store.openFolder(target);
  try { fs.symlinkSync(outside, path.join(target, 'attachments'), 'dir'); } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') { t.skip('Windows symlink creation requires Developer Mode or elevation'); return; }
    throw err;
  }
  assert.throws(() => store.importAttachment({vaultToken: store.info().token, name: 'image.png', base64: PNG}), /links/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('backup recovery keeps the valid backup when the current metadata is corrupt', t => {
  const {store, folder, userData} = fixture(t), target = folder('Recovery');
  store.openFolder(target); store.save(raw([note('a', 'Recovered', 'first')]), store.info().token);
  store.save(raw([note('a', 'Recovered', 'second')]), store.info().token);
  fs.writeFileSync(path.join(target, '.axiom', 'state.json'), '{broken');
  const recovered = new VaultStore({userData});
  assert.equal(JSON.parse(recovered.read()).notes[0].source, 'second');
  assert.equal(recovered.save(recovered.read(), recovered.info().token), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, '.axiom', 'state.backup.json'), 'utf8')).data.notes[0].source, 'first');
});

test('missing managed files recover under a new name, preserving note text', t => {
  const {store, folder} = fixture(t), target = folder('Moved');
  store.openFolder(target); store.save(raw([note('a', 'Recovered', 'text remains')]), store.info().token);
  const oldPath = state(target).files.a.path;
  fs.unlinkSync(path.join(target, oldPath));
  const reloaded = store.reload(store.info().token);
  assert.equal(store.save(reloaded.raw, reloaded.vault.token), true);
  assert.equal(unwrapManagedNoteTex(fs.readFileSync(path.join(target, state(target).files.a.path), 'utf8')).source, 'text remains');
});

test('invalid duplicate IDs cannot replace any valid saved note', t => {
  const {store} = fixture(t), token = store.info().token;
  assert.equal(store.save(raw([note('a', 'Valid', 'retain')]), token), true);
  const before = store.read();
  assert.equal(store.save(raw([note('same', 'One', '1'), note('same', 'Two', '2')]), token), false);
  assert.equal(store.read(), before);
});

test('exported tex copies referenced images and renames collisions without overwriting', t => {
  const {store, folder} = fixture(t), target = folder('ExportSource'), output = folder('Exported');
  store.openFolder(target); const token = store.info().token;
  const image = store.importAttachment({vaultToken: token, name: 'diagram.png', base64: PNG});
  fs.mkdirSync(path.join(output, 'attachments'));
  const unrelated = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from('\n')]);
  fs.writeFileSync(path.join(output, 'attachments', 'diagram.png'), unrelated);
  const source = '\\begin{figure}\n\\centering\n\\includegraphics[width=.8\\linewidth]{' + image.path + '}\n\\caption{A diagram}\n\\end{figure}';
  const destination = path.join(output, 'Physics.tex');
  assert.equal(store.exportTex(destination, source, token).attachments, 1);
  assert.match(fs.readFileSync(destination, 'utf8'), /attachments\/diagram-1\.png/);
  assert.deepEqual(fs.readFileSync(path.join(output, 'attachments', 'diagram.png')), unrelated);
  assert.equal(fs.readFileSync(path.join(output, 'attachments', 'diagram-1.png')).toString('base64'), PNG);
  // Export again: an identical existing image is reused, avoiding duplicates.
  store.exportTex(destination, source, token);
  assert.equal(fs.readdirSync(path.join(output, 'attachments')).length, 2);
});

test('export cannot follow a linked attachment destination or modify a prior tex on failure', t => {
  const {store, folder} = fixture(t), target = folder('ExportBounds'), output = folder('OutputBounds'), outside = folder('OutsideExport');
  store.openFolder(target); const token = store.info().token;
  const image = store.importAttachment({vaultToken: token, name: 'image.png', base64: PNG});
  try { fs.symlinkSync(outside, path.join(output, 'attachments'), 'dir'); } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') { t.skip('Windows symlink creation requires Developer Mode or elevation'); return; }
    throw err;
  }
  const destination = path.join(output, 'Note.tex'); fs.writeFileSync(destination, 'Retain previous export');
  assert.throws(() => store.exportTex(destination, '\\includegraphics{' + image.path + '}', token), /links/);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'Retain previous export');
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('an oversized imported source fails with an actionable message before switching vaults', t => {
  const {store, folder} = fixture(t), target = folder('Large'), before = store.info();
  fs.writeFileSync(path.join(target, 'Too-long.tex'), 'x'.repeat(2000001));
  assert.throws(() => store.openFolder(target), /2,000,000 characters/);
  assert.equal(store.info().id, before.id); assert.equal(store.info().token, before.token);
  assert.equal(fs.existsSync(path.join(target, '.axiom')), false);
});

test('existing attachment names with internal dots remain readable and exportable', t => {
  const {store, folder} = fixture(t), target = folder('Dots'), output = folder('DotsOutput');
  store.openFolder(target); fs.mkdirSync(path.join(target, 'attachments'));
  fs.writeFileSync(path.join(target, 'attachments', 'photo.v2.png'), Buffer.from(PNG, 'base64'));
  const token = store.info().token, relative = 'attachments/photo.v2.png';
  assert.equal(store.readAttachments({vaultToken: token, paths: [relative]}).files[0].base64, PNG);
  assert.equal(store.exportTex(path.join(output, 'Note.tex'), '\\includegraphics{' + relative + '}', token).ok, true);
  assert.equal(fs.readFileSync(path.join(output, relative)).toString('base64'), PNG);
});

test('legacy recovery prefers the latest v1.2 snapshot over an older rolling JSON backup', t => {
  const {store, userData} = fixture(t), token = store.info().token;
  store.save(raw([note('a', 'Legacy', 'older')]), token);
  store.save(raw([note('a', 'Legacy', 'latest')]), token);
  fs.writeFileSync(path.join(userData, 'notes', 'vault.json'), '{interrupted');
  const restored = new VaultStore({userData});
  assert.equal(JSON.parse(restored.read()).notes[0].source, 'latest');
  assert.equal(restored.save(restored.read(), restored.info().token), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'notes', 'vault.backup.json'), 'utf8')).notes[0].source, 'older');
});
