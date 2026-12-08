import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createEditorAssist} from '../app/src/main/assets/editor-assist.mjs';
import {findDelimiterMatches} from '../app/src/main/assets/editor-tools.mjs';

const require = createRequire(import.meta.url);
const {VaultStore, validateNewVaultFolderName} = require('../desktop/vault-store.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createEditorSession(initial = '', {latexSuite = true, caret = initial.length} = {}) {
  let value = initial;
  let selStart = caret;
  let selEnd = caret;
  const assist = createEditorAssist({latexSuite});
  assist.reset(value);

  return {
    assist,
    get value() { return value; },
    get caret() { return selEnd; },
    get selection() { return {start: selStart, end: selEnd}; },
    select(start, end = start) {
      selStart = start;
      selEnd = end;
      return this;
    },
    action(act) {
      const range = {start: selStart, end: selEnd};
      const plan = assist.edit(value, range, act);
      if (plan) {
        if (!plan.navigationOnly) {
          value = value.slice(0, plan.range.start) + plan.text + value.slice(plan.range.end);
        }
        selStart = plan.range.start + plan.selectionStart;
        selEnd = plan.range.start + plan.selectionEnd;
      } else if (act.type === 'insertText') {
        value = value.slice(0, selStart) + act.text + value.slice(selEnd);
        selStart += act.text.length;
        selEnd = selStart;
        assist.sync(value);
      } else if (act.type === 'backspace') {
        if (selStart < selEnd) {
          value = value.slice(0, selStart) + value.slice(selEnd);
          selEnd = selStart;
        } else if (selStart > 0) {
          value = value.slice(0, selStart - 1) + value.slice(selStart);
          selStart--;
          selEnd = selStart;
        }
        assist.sync(value);
      }
      return this;
    },
    type(text) {
      for (const ch of text) this.action({type: 'insertText', text: ch});
      return this;
    },
    enter() {
      return this.action({type: 'newline'});
    },
    backspace() {
      return this.action({type: 'backspace'});
    },
  };
}

// ============================================================================
// Task (1): "Create a vault" Automatically Creates a New Folder in Chosen Parent
// ============================================================================

test('Task (1): createVaultFolder automatically creates a new folder inside the chosen parent location and activates it', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v35-vault-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  const userData = path.join(base, 'profile');
  const documentsDir = path.join(base, 'Documents');
  fs.mkdirSync(documentsDir);

  const store = new VaultStore({userData});
  const created = store.createVaultFolder(documentsDir, 'Real Analysis');

  assert.equal(created.ok, true);
  assert.equal(created.created, true);
  const expectedPath = fs.realpathSync(path.join(documentsDir, 'Real Analysis'));
  assert.equal(fs.existsSync(expectedPath), true);
  assert.equal(fs.statSync(expectedPath).isDirectory(), true);
  assert.equal(created.vault.name, 'Real Analysis');
  assert.equal(created.vault.path, expectedPath);
  assert.equal(store.info().name, 'Real Analysis');
  assert.equal(store.info().path, expectedPath);

  // Saving notes into the newly created vault folder works immediately
  const payload = JSON.stringify({
    schemaVersion: 1,
    notes: [{id: 'n1', title: 'Measure Spaces', source: '$\\mathcal{A} = \\{\\emptyset, X\\}$', updatedAt: '2026-11-07T12:00:00.000Z'}],
    activeId: 'n1',
    settings: {preamble: ''},
  });
  assert.equal(store.save(payload, created.vault.token), true);
  assert.equal(fs.existsSync(path.join(expectedPath, '.axiom', 'state.json')), true);

  // Registry persists across restart
  const reopened = new VaultStore({userData});
  assert.equal(reopened.info().name, 'Real Analysis');
  assert.equal(reopened.info().path, expectedPath);
  assert.equal(JSON.parse(reopened.read()).notes[0].title, 'Measure Spaces');
});

test('Task (1): createVaultFolder auto-numbers default vault names and protects existing custom-named folders while openFolder opens existing folders', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v35-autonum-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  const userData = path.join(base, 'profile');
  const parentDir = path.join(base, 'Parent');
  fs.mkdirSync(parentDir);

  const store = new VaultStore({userData});

  // Default / autoNumber creates "New Vault", then "New Vault 2", "New Vault 3"
  const v1 = store.createVaultFolder(parentDir, 'New Vault', {autoNumber: true});
  assert.equal(v1.vault.name, 'New Vault');
  assert.equal(fs.existsSync(path.join(parentDir, 'New Vault')), true);

  const v2 = store.createVaultFolder(parentDir, 'New Vault', {autoNumber: true});
  assert.equal(v2.vault.name, 'New Vault 2');
  assert.equal(fs.existsSync(path.join(parentDir, 'New Vault 2')), true);

  const v3 = store.createVaultFolder(parentDir);
  assert.equal(v3.vault.name, 'New Vault 3');
  assert.equal(fs.existsSync(path.join(parentDir, 'New Vault 3')), true);

  // Existing folder with user .tex file
  const existingDir = path.join(parentDir, 'Existing Course');
  fs.mkdirSync(existingDir);
  fs.writeFileSync(path.join(existingDir, 'Lecture1.tex'), '$E = mc^2$');

  // Explicit custom name matching an existing folder rejects safely and suggests "Open a folder"
  const activeBefore = store.info();
  assert.throws(
    () => store.createVaultFolder(parentDir, 'Existing Course', {autoNumber: false}),
    /already exists.*Open a folder/i
  );
  assert.equal(store.info().id, activeBefore.id);
  assert.equal(fs.readFileSync(path.join(existingDir, 'Lecture1.tex'), 'utf8'), '$E = mc^2$');

  // Opening the existing folder via openFolder imports Lecture1.tex cleanly
  const opened = store.openFolder(existingDir);
  assert.equal(opened.ok, true);
  assert.equal(opened.vault.name, 'Existing Course');
  assert.equal(JSON.parse(opened.raw).notes.length, 1);
  assert.equal(JSON.parse(opened.raw).notes[0].title, 'Lecture1');
});

test('Task (1): validateNewVaultFolderName rejects traversal, separators, reserved Windows names, and invalid characters', () => {
  assert.equal(validateNewVaultFolderName('  Differential Geometry 2026  '), 'Differential Geometry 2026');
  for (const invalid of [
    '',
    '   ',
    '.',
    '..',
    '.axiom',
    '../Escape',
    'nested/folder',
    'nested\\folder',
    'bad:name',
    'bad*name',
    'bad?name',
    'bad"name',
    'bad<name>',
    'bad|name',
    'trailing-dot.',
    'CON',
    'con.txt',
    'PRN',
    'AUX',
    'NUL',
    'COM1',
    'LPT9',
    'x'.repeat(121),
  ]) {
    assert.throws(() => validateNewVaultFolderName(invalid), /.+/, `Should reject: ${JSON.stringify(invalid)}`);
  }
});

test('Task (1): main process, workspace UI, and CSS wire Create a vault folder creation cleanly', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'workspace.mjs'), 'utf8');
  const polishCss = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'workspace-polish.css'), 'utf8');
  const appearanceCss = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'appearance.css'), 'utf8');

  assert.match(mainSrc, /vaultStore\.createVaultFolder\(/);
  assert.match(mainSrc, /Choose where to create/);
  assert.match(workspaceSrc, /create-vault-form/);
  assert.match(workspaceSrc, /chooseVault\(\{mode:'create',name:validName,autoNumber\}\)/);
  assert.match(polishCss, /\.vault-create-form\{/);
  assert.match(appearanceCss, /\.vault-create-primary/);
});

// ============================================================================
// Task (2): Automatically Pair \{ with \} with Cursor in the Middle
// ============================================================================

test('Task (2): typing "\\{" automatically pairs with "\\}" and places cursor in the middle across prose, math, and definitions', () => {
  for (const latexSuite of [false, true]) {
    // Standalone \{
    const standalone = createEditorSession('', {latexSuite}).type('\\{');
    assert.equal(standalone.value, '\\{\\}');
    assert.equal(standalone.caret, 2);

    // Inline math set-builder notation with closer step-over on both \} and $
    const inlineSet = createEditorSession('$A = $', {latexSuite, caret: 5});
    inlineSet.type('\\{');
    assert.equal(inlineSet.value, '$A = \\{\\}$');
    assert.equal(inlineSet.caret, 7);
    inlineSet.type('x \\mid x > 0\\}');
    assert.equal(inlineSet.value, '$A = \\{x \\mid x > 0\\}$');
    assert.equal(inlineSet.caret, 21);

    // Display math $$...$$
    const displaySet = createEditorSession('$$$$', {latexSuite, caret: 2}).type('\\{1, 2, 3\\}');
    assert.equal(displaySet.value, '$$\\{1, 2, 3\\}$$');
    assert.equal(displaySet.caret, 13);

    // Prose context
    const prose = createEditorSession('Write ', {latexSuite}).type('\\{a, b\\}');
    assert.equal(prose.value, 'Write \\{a, b\\}');
    assert.equal(prose.caret, 14);

    // Nested escaped braces \{\{a\}, \{b\}\}
    const nested = createEditorSession('', {latexSuite}).type('$\\{\\{a\\}, \\{b\\}\\}$');
    assert.equal(nested.value, '$\\{\\{a\\}, \\{b\\}\\}$');
    assert.equal(nested.caret, nested.value.length);

    // Macro definition \newcommand{\set}[1]{\{#1\}}
    const macro = createEditorSession('\\newcommand{\\set}[1]', {latexSuite}).type('{\\{#1\\}}');
    assert.equal(macro.value, '\\newcommand{\\set}[1]{\\{#1\\}}');
    assert.equal(macro.caret, macro.value.length);
  }
});

test('Task (2): Backspace deletes empty \\{\\} together, Enter expands multiline \\{\\}, and selection wraps cleanly', () => {
  for (const latexSuite of [false, true]) {
    // Empty Backspace inside $...$
    const empty = createEditorSession('').type('$\\{');
    assert.equal(empty.value, '$\\{\\}$');
    assert.equal(empty.caret, 3);
    empty.backspace();
    assert.equal(empty.value, '$$');
    assert.equal(empty.caret, 1);

    // Non-empty does not delete whole pair on single Backspace
    const nonEmpty = createEditorSession('').type('\\{x');
    assert.equal(nonEmpty.value, '\\{x\\}');
    nonEmpty.backspace();
    assert.equal(nonEmpty.value, '\\{\\}');
    assert.equal(nonEmpty.caret, 2);

    // Enter inside empty \{\} expands cleanly to indented block
    const multiline = createEditorSession('  ', {latexSuite}).type('\\{').enter();
    assert.equal(multiline.value, '  \\{\n    \n  \\}');
    assert.equal(multiline.caret, 9);

    // Selection wrapping when "\" immediately precedes selection
    const wrap = createEditorSession('\\x, y', {latexSuite}).select(1, 5).type('{');
    assert.equal(wrap.value, '\\{x, y\\}');
    assert.deepEqual(wrap.selection, {start: 2, end: 6});
  }
});

test('Task (2): \\left\\{ still pairs as \\left\\{\\right\\}, lr{ still expands, \\\\{ respects backslash parity, and comments/verbatim stay literal', () => {
  // \left\{ -> \left\{\right\}
  const leftBrace = createEditorSession('', {latexSuite: true}).type('$\\left\\{');
  assert.equal(leftBrace.value, '$\\left\\{\\right\\}$');
  assert.equal(leftBrace.caret, 8);
  leftBrace.type('x\\right\\}$');
  assert.equal(leftBrace.value, '$\\left\\{x\\right\\}$');

  // LaTeX Suite lr{ -> \left\{ | \right\}
  const lrBrace = createEditorSession('$$', {latexSuite: true, caret: 1}).type('lr{');
  assert.equal(lrBrace.value, '$\\left\\{  \\right\\} $');
  assert.equal(lrBrace.caret, 9);

  // Even backslashes (LaTeX line break \\) followed by { pairs unescaped {|}
  const afterNewlineCmd = createEditorSession('a &= b \\\\', {latexSuite: true}).type('{');
  assert.equal(afterNewlineCmd.value, 'a &= b \\\\{}');
  assert.equal(afterNewlineCmd.caret, 10);

  // Odd backslashes (\\ followed by \{) pairs escaped \{|\}
  const tripleSlash = createEditorSession('a &= b \\\\\\', {latexSuite: true}).type('{');
  assert.equal(tripleSlash.value, 'a &= b \\\\\\{\\}');
  assert.equal(tripleSlash.caret, 11);

  // Imported existing \{x\} does not eat pre-existing \}
  const imported = createEditorSession('\\{x\\}', {caret: 3}).type('\\}');
  assert.equal(imported.value, '\\{x\\}\\}');

  // Comments and verbatim stay literal
  assert.equal(createEditorSession('% comment \\').type('{').value, '% comment \\{');
  assert.equal(createEditorSession('\\verb|\\').type('{').value, '\\verb|\\{');
  assert.equal(createEditorSession('\\begin{verbatim}\n\\').type('{').value, '\\begin{verbatim}\n\\{');

  // Delimiter matcher highlights \{ and \} as an escaped-brace pair
  const matches = findDelimiterMatches('$A = \\{x\\}$', {start: 5, end: 5});
  assert.ok(matches.activePair);
  assert.equal(matches.activePair.family, 'escaped-brace');
  assert.equal(matches.activePair.open.token, '\\{');
  assert.equal(matches.activePair.close.token, '\\}');
});

test('Commercial documentation maintains zero mentions of prohibited competitor name', () => {
  const docFiles = [
    'README.md',
    'LICENSE',
    'TRADEMARKS.md',
    'CONTRIBUTING.md',
    'EULA.md',
    'PRIVACY-POLICY.md',
    'SUPPORT.md',
    'docs/ENHANCEMENTS-GUIDE.md',
    'docs/MICROSOFT-STORE-EULA.md',
  ];
  for (const rel of docFiles) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) continue;
    const content = fs.readFileSync(p, 'utf8');
    assert.equal(/obsidian/i.test(content), false, `Unexpected mention in ${rel}`);
  }
});
