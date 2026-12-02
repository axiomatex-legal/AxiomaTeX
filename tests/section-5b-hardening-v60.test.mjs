import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {extractBalancedBlock} from './test-helpers.mjs';

import {onNoteResourcesInvalidated, invalidateNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {inferredUsedPackages, inferMissingPackageFromError, inferredPackagePreamble} from '../app/src/main/assets/package-preamble.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {DEFAULT_DOCUMENT_IDENTITY} from '../app/src/main/assets/document-identity.mjs';
import {analyzeNotationMerge, planNotationMerge} from '../app/src/main/assets/notation-checks.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

// ============================================================================
// Group 5B-1 — CSS Dark-Mode Contrast, Stacking & Dead Selectors
// ============================================================================

test('5B-1a: Zero undefined --danger or --error tokens remain across assets CSS; error states use --error-ink', () => {
  const cssFiles = fs.readdirSync(ASSETS).filter(f => f.endsWith('.css'));
  assert.ok(cssFiles.length >= 15);
  for (const file of cssFiles) {
    const css = readAsset(file);
    assert.doesNotMatch(css, /var\(\s*--danger\b/, `${file} must not reference undefined --danger`);
    assert.doesNotMatch(css, /var\(\s*--error\s*[,)]/, `${file} must not reference undefined --error`);
  }
  assert.match(readAsset('project-files.css'), /var\(--error-ink,#9b381e\)/);
  assert.match(readAsset('pdf-workspace.css'), /var\(--error-ink,#a64a33\)/);
  assert.match(readAsset('beamer-workspace.css'), /var\(--error-ink,#b95550\)/);
});

test('5B-1c/1e/1f: Figure Studio z-index trap removed, compact [[ backdrop preserved, and [data-id="license-text"] styled', () => {
  const dpCss = readAsset('drawing-panel.css');
  const toolbarRule = dpCss.match(/\.dp-toolbar\s*\{[^}]*\}/)?.[0] || '';
  const bottomRule = dpCss.match(/\.dp-bottom\s*\{[^}]*\}/)?.[0] || '';
  assert.ok(toolbarRule && bottomRule);
  assert.doesNotMatch(toolbarRule, /z-index\s*:\s*6\b/, '.dp-toolbar must not trap child popovers at z=6');
  assert.doesNotMatch(bottomRule, /z-index\s*:\s*6\b/, '.dp-bottom must not trap child popovers at z=6');
  // Preserve v47:365 & v47:368 locks
  assert.match(toolbarRule, /background:var\(--appearance-toolbar,/);
  assert.match(dpCss, /\.dp-stage\{[^}]*background-color:#fff;/);

  const appCss = readAsset('appearance.css');
  assert.match(appCss, /\.link-workflow-dialog:not\(\.is-compact\)/);
  assert.doesNotMatch(appCss, /,\.link-workflow-dialog\)::backdrop/);

  const styleCss = readAsset('style.css');
  assert.match(styleCss, /#license-text,\[data-id="license-text"\]\{[^}]*white-space:pre-wrap;[^}]*overflow-wrap:anywhere;[^}]*LMMono,monospace/);
});

// ============================================================================
// Group 5B-2 — Top-Layer Toasts, minimizePane Cleanup & #vault-modal Focus Trap
// ============================================================================

test('5B-2: Top-Layer popover toasts, minimizePane dialog/modal cleanup, _axiomClose hooks & #vault-modal Tab trap', () => {
  const wsCss = readAsset('workspace.css');
  const wsJs = readAsset('workspace.mjs');
  const appJs = readAsset('app.mjs');
  const ccJs = readAsset('custom-commands.mjs');

  // Top-Layer toast CSS resets + preserved v44/v58 z-index:350 rule
  assert.match(wsCss, /#workspace-toast,\.pane-body \.toast\{z-index:350\}/);
  assert.match(wsCss, /\.toast\[popover\]\{inset:auto;bottom:25px;left:50%;margin:0;border:0;overflow:visible\}/);
  assert.match(wsCss, /\.workspace-undo:not\(\[hidden\]\)~\.toast\[popover\]\{bottom:70px\}/);

  // Top-Layer toast promotion in workspace.mjs & app.mjs
  assert.match(wsJs, /showPopover/);
  assert.match(wsJs, /setAttribute\('popover',\s*'manual'\)/);
  assert.match(appJs, /showPopover/);
  assert.match(appJs, /setAttribute\('popover',\s*'manual'\)/);

  // minimizePane closes dialog[open] and falls back to modal.hidden=true
  const minimizeBody = extractBalancedBlock(wsJs, /function\s+minimizePane\s*\([^)]*\)/);
  assert.ok(minimizeBody, 'Expected balanced minimizePane(...) body in workspace.mjs');
  assert.match(minimizeBody, /pane\.body\.querySelectorAll\(\s*['"]dialog\[open\]['"]\s*\)\.forEach\(\s*dialog\s*=>\s*dialog\.close\(\s*\)\s*\)\s*;/);
  assert.match(minimizeBody, /if\s*\(\s*typeof\s+modal\._axiomClose\s*===\s*['"]function['"]\s*\)\s*modal\._axiomClose\(\s*\)\s*;\s*else\s+modal\.hidden\s*=\s*true\s*;/);

  // _axiomClose hooks & inert/hidden focus guards in app.mjs & custom-commands.mjs
  assert.match(appJs, /m\._axiomClose\s*=\s*closeModals/);
  assert.match(appJs, /downloadModal\._axiomClose\s*=\s*closeModals/);
  assert.match(appJs, /!target\.closest\(\s*['"]\[inert\],\[hidden\]['"]\s*\)/);
  const appDestroyBody = extractBalancedBlock(appJs, /destroy\s*:\s*\(\s*\{\s*save\s*=\s*true\s*\}\s*=\s*\{\s*\}\s*\)\s*=>/);
  assert.ok(appDestroyBody, 'Expected balanced destroy({save=true}={}) body in app.mjs');
  assert.match(appDestroyBody, /if\s*\(\s*save\s*\)\s*flush\(\s*\)\s*;\s*destroyed\s*=\s*true\s*;\s*closeModals\(\s*\)\s*;/);
  assert.match(ccJs, /backdrop\._axiomClose\s*=\s*close\s*;/);
  assert.match(ccJs, /!prior\.closest\(\s*['"]\[inert\],\[hidden\]['"]\s*\)/);

  // #vault-modal focus capture, Tab trap & restoration without breaking v58:186-187
  const focusDeclIdx = wsJs.search(/(?:let|const|var)\s+[^;\n]*\bfocusMode\b/);
  const vaultFocusDeclIdx = wsJs.search(/(?:let|const|var)\s+[^;\n]*\bvaultReturnFocus\b/);
  const closeModalsIdx = wsJs.search(/function\s+closeWorkspaceModals\s*\(/);
  assert.ok(focusDeclIdx >= 0 && vaultFocusDeclIdx >= 0 && closeModalsIdx > focusDeclIdx && closeModalsIdx > vaultFocusDeclIdx, 'focusMode and vaultReturnFocus must be declared before closeWorkspaceModals');
  assert.match(wsJs, /function\s+restoreVaultFocus\s*\(\s*\)\s*\{/);
  const closeModalsBody = extractBalancedBlock(wsJs, /function\s+closeWorkspaceModals\s*\([^)]*\)/);
  assert.ok(closeModalsBody, 'Expected balanced closeWorkspaceModals() body in workspace.mjs');
  assert.match(closeModalsBody, /if\s*\(\s*wasVaultOpen\s*\)\s*(?:\{\s*)?restoreVaultFocus\(\s*\)/);
  assert.match(closeModalsBody, /if\s*\(\s*focusMode\s*\)\s*(?:\{\s*)?scheduleHideFocusTopbar\(\s*\)/);
  assert.match(wsJs, /if\s*\(\s*event\.key\s*!==\s*['"]Tab['"]\s*\|\|\s*\$\(\s*['"]vault-modal['"]\s*\)\.hidden\s*\)\s*return\s*;/);
});

// ============================================================================
// Group 5B-3 — Core Compile Cache, Option A Packages, layout.mjs & titleSize
// ============================================================================

test('5B-3a: note-resources invalidation subscriber fires and cleanly unsubscribes', () => {
  let hits = 0;
  const unsubscribe = onNoteResourcesInvalidated(() => { hits++; });
  try {
    invalidateNoteResources();
    invalidateNoteResources();
    assert.equal(hits, 2);
  } finally {
    unsubscribe();
  }
  invalidateNoteResources();
  assert.equal(hits, 2);
});

test('5B-3b: package-preamble infers slashed/esint/tensor and Option A reactive error matching skips mathrsfs/mhchem', () => {
  const inferred = inferredUsedPackages('\\slashed{D} + \\oiint_S + \\tensor{T}{^a_b}');
  assert.ok(inferred.includes('slashed'));
  assert.ok(inferred.includes('esint'));
  assert.ok(inferred.includes('tensor'));

  const injected = inferredPackagePreamble('\\slashed{D} + \\fint + \\indices{^a_b}');
  assert.match(injected, /\\IfFileExists\{slashed\.sty\}/);
  assert.match(injected, /\\IfFileExists\{esint\.sty\}/);
  assert.match(injected, /\\IfFileExists\{tensor\.sty\}/);

  // Option A reactive-on-error matching
  assert.equal(
    inferMissingPackageFromError('! Undefined control sequence.\nl.12 \\toprule\n', ['booktabs', 'ulem']),
    'booktabs',
  );
  assert.equal(
    inferMissingPackageFromError('! LaTeX Error: Environment tikzcd undefined.\n', ['tikz-cd']),
    'tikz-cd',
  );
  assert.equal(
    inferMissingPackageFromError('! Undefined control sequence.\nl.5 \\cref\n', ['cleveref']),
    'cleveref',
  );
  assert.equal(
    inferMissingPackageFromError('! Undefined control sequence.\nl.7 \\sout\n', ['ulem']),
    'ulem',
  );
  // Offline fallback packages must NEVER trigger reactive network download
  assert.equal(
    inferMissingPackageFromError('! Undefined control sequence.\nl.3 \\mathscr\n', ['mathrsfs']),
    null,
  );
  assert.equal(
    inferMissingPackageFromError('! Undefined control sequence.\nl.4 \\ce\n', ['mhchem']),
    null,
  );
  // Unlisted candidate is not inferred
  assert.equal(
    inferMissingPackageFromError('! Undefined control sequence.\nl.12 \\toprule\n', ['ulem']),
    null,
  );
});

test('5B-3c: layout.mjs guards full-document titleSize synthesis and unfinished full documents while preserving v38 non-full synthesis', () => {
  // Full document with documentIdentity + pdfSettings.titleSize must NOT synthesize author.enabled=true or inject \AxiomaTeXDocumentHeader in body
  const fullDoc = '\\documentclass{article}\n\\begin{document}\nHello full world.\n\\end{document}';
  const builtFull = makeNoteDocument(fullDoc, {title: 'My Note', pdfSettings: {titleSize: 24}, documentIdentity: DEFAULT_DOCUMENT_IDENTITY});
  const fullBody = builtFull.slice(builtFull.indexOf('\\begin{document}'));
  assert.doesNotMatch(fullBody, /\\AxiomaTeXDocumentHeader/);
  assert.match(fullBody, /Hello full world\./);

  // Non-full note with documentIdentity + pdfSettings.titleSize STILL synthesizes title header (v38 invariant)
  const builtFrag = makeNoteDocument('Hello fragment.', {title: 'My Note', pdfSettings: {titleSize: 24}, documentIdentity: DEFAULT_DOCUMENT_IDENTITY});
  assert.match(builtFrag, /\\AxiomaTeXDocumentHeader/);
  assert.match(builtFrag, /\\fontsize\{24pt\}\{30pt\}/);

  // Unfinished full document (\documentclass without \begin{document}) returns raw source untouched
  const unfinished = '\\documentclass{article}\n\\usepackage{amsmath}\n% still typing preamble';
  const builtUnfinished = makeNoteDocument(unfinished, {title: 'Draft', pdfSettings: {titleSize: 20}, documentIdentity: DEFAULT_DOCUMENT_IDENTITY});
  assert.equal(builtUnfinished, unfinished);
});

test('5B-3d: app.mjs wires shared-compile isolation, assets/resource invalidation, Option A local-cache + error retry, titleSize reset & compile-status restore', () => {
  const appJs = readAsset('app.mjs');
  assert.ok(extractBalancedBlock(appJs, /function\s+getSharedDocumentRenderer\s*\(\s*\)/));
  assert.ok(extractBalancedBlock(appJs, /function\s+invalidateCompiledCaches\s*\([^)]*\)/));
  assert.match(appJs, /onNoteResourcesInvalidated\(\s*\(\s*\)\s*=>\s*invalidateCompiledCaches\(\s*\)\s*\)/);
  assert.match(appJs, /const\s+sharedCurrent\s*=\s*\(\s*\)\s*=>\s*\[\s*\.\.\.sharedEntry\.listeners\s*\]\.some\(\s*l\s*=>\s*l\.isCurrent\(\s*\)\s*\)\s*;/);
  assert.doesNotMatch(appJs, /const\s+sharedCurrent\s*=\s*\(\s*\)\s*=>\s*!destroyed\s*&&/);
  assert.match(appJs, /window\.Native\.packageStatus\(\s*inferredCandidates\s*\)/);
  assert.match(appJs, /inferMissingPackageFromError\(\s*compiled\.log\s*,\s*inferredCandidates\s*\)/);
  assert.match(appJs, /option\[data-custom-title-size="true"\]/);
  assert.match(appJs, /auth\.titleSize\s*=\s*DEFAULT_DOCUMENT_IDENTITY\.author\.titleSize/);
  assert.ok(extractBalancedBlock(appJs, /const\s+handleCompileStatusClick\s*=\s*\(\s*\)\s*=>/));
  assert.match(appJs, /\$\(\s*['"]compile-status['"]\s*\)\.onclick\s*=\s*handleCompileStatusClick\s*;/);
});

// ============================================================================
// Group 5B-4 — Notation Checks & Merge Workflow
// ============================================================================

test('5B-4a: \\href with literal % keeps second argument intact during notation analysis and renaming', () => {
  const incomingSource = 'See \\href{https://example.com/a%20b}{Visible $\\R$} today.';
  const incomingPreamble = '\\newcommand{\\R}{\\mathbb{R}}';
  const targetPreamble = '\\newcommand{\\R}{\\mathbf{R}}';
  const analysis = analyzeNotationMerge({
    incomingSource,
    incomingPreamble,
    targetSource: 'Target note',
    targetPreamble,
  });
  const item = analysis.items.find(x => x.name === 'R');
  assert.ok(item, 'Expected \\R macro to be detected inside \\href display text');
  const plan = planNotationMerge({
    incomingSource,
    incomingPreamble,
    targetSource: 'Target note',
    targetPreamble,
    choices: {[item.id]: {action: 'rename', name: 'Real'}},
  });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.source, 'See \\href{https://example.com/a%20b}{Visible $\\Real$} today.');
});

test('5B-4b: targetBeamer ignores commented/verbatim \\documentclass{beamer} and blocks renames onto Beamer/document reserved envs', () => {
  const commentedInput = {
    incomingSource: '\\begin{thm}A\\end{thm}',
    incomingPreamble: '\\newtheorem{thm}{Theorem}',
    targetSource: '% \\documentclass{beamer}\n\\verb|\\documentclass{beamer}|\nBody text',
    targetPreamble: '',
  };
  const commentedTarget = analyzeNotationMerge(commentedInput);
  assert.equal(commentedTarget.targetBeamer, false);

  const realBeamerInput = {
    incomingSource: '\\begin{thm}A\\end{thm}',
    incomingPreamble: '\\newtheorem{thm}{Theorem}',
    targetSource: '\\documentclass[aspectratio=169]{beamer}\n\\begin{document}\n\\begin{frame}Hi\\end{frame}\n\\end{document}',
    targetPreamble: '',
  };
  const realBeamerTarget = analyzeNotationMerge(realBeamerInput);
  assert.equal(realBeamerTarget.targetBeamer, true);

  const thmItem = realBeamerTarget.items.find(x => x.name === 'thm');
  assert.ok(thmItem);

  for (const reserved of ['lemma', 'theorem', 'proof', 'frame', 'block', 'alertblock', 'exampleblock', 'columns', 'column', 'document']) {
    const plan = planNotationMerge({...realBeamerInput, choices: {[thmItem.id]: {action: 'rename', name: reserved}}});
    assert.ok(plan.errors.length > 0, `Expected Beamer rename onto '${reserved}' to be rejected`);
  }

  const safePlan = planNotationMerge({...realBeamerInput, choices: {[thmItem.id]: {action: 'rename', name: 'myclaim'}}});
  assert.deepEqual(safePlan.errors, []);

  // Even non-Beamer targets must reject renaming onto 'document'
  const nonBeamerDocPlan = planNotationMerge({...commentedInput, choices: {[commentedTarget.items[0].id]: {action: 'rename', name: 'document'}}});
  assert.ok(nonBeamerDocPlan.errors.length > 0, "Expected rename onto 'document' to be rejected");
});

test('5B-4c: notation-workflow injects explicit Choose placeholder when a compatible item has a renamed dependency', () => {
  const wfJs = readAsset('notation-workflow.mjs');
  assert.ok(extractBalancedBlock(wfJs, /function\s+syncExplicitChoiceSelects\s*\(\s*\)/));
  assert.match(wfJs, /data-explicit-choice/);
  assert.match(wfJs, /row\.open\s*=\s*true/);
});

// ============================================================================
// Group 5B-5 — Zero-Flash Local PDF Viewer & Hidden-Pane setVisible()
// ============================================================================

test('5B-5: Zero-flash off-DOM PDF render + setVisible() lifecycle across PDF, Drawing, and Image viewers', () => {
  const pdfJs = readAsset('local-pdf-viewer.mjs');
  const dpJs = readAsset('drawing-panel.mjs');
  const imgJs = readAsset('local-image-viewer.mjs');

  // Zero-flash off-DOM canvas swap + detached canvas cleanup + retained CSS-scaled zoom
  assert.match(pdfJs, /item\.wrapper\.replaceChildren\(\s*canvas\s*,\s*text\s*\)/);
  assert.match(pdfJs, /canvas\.width\s*=\s*canvas\.height\s*=\s*0/);
  assert.match(pdfJs, /item\.canvas\.style\.width\s*=\s*item\.wrapper\.style\.width/);
  // setVisible gating document listeners & ResizeObserver
  assert.ok(extractBalancedBlock(pdfJs, /function\s+setVisible\s*\([^)]*\)/));
  assert.match(pdfJs, /return\s*\{\s*open\s*,\s*setZoom\s*,\s*setVisible\s*,/);

  // Drawing panel hidden-pane & 0x0 guard
  assert.match(dpJs, /if\s*\(\s*disposed\s*\|\|\s*!isVisible\s*\)\s*return\s*;/);
  assert.match(dpJs, /if\s*\(\s*!viewport\.clientWidth\s*\|\|\s*!viewport\.clientHeight\s*\)\s*return\s*;/);
  assert.ok(extractBalancedBlock(dpJs, /function\s+setVisible\s*\([^)]*\)/));

  // Image viewer hidden-pane ResizeObserver & panState guard
  assert.match(imgJs, /if\s*\(\s*!isVisible\s*\|\|\s*destroyed\s*\)\s*return\s*;/);
  assert.ok(extractBalancedBlock(imgJs, /function\s+setVisible\s*\([^)]*\)/));
});

// ============================================================================
// Group 5B-6 — Native Desktop Vault, PDF Store, Win32 Durability & require(esm)
// ============================================================================

test('5B-6a: formatManagedNoteTex emits slashed/esint/tensor, conditional fallback macros, and \\normalsize parity', () => {
  const {formatManagedNoteTex} = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));

  const plainNote = {id: 'n1', title: 'Plain', source: 'Hello world.'};
  const plainTex = formatManagedNoteTex(plainNote, {});
  assert.match(plainTex, /\\let\\AxiomOriginalNormalSize\\normalsize/);
  assert.match(plainTex, /\\renewcommand\{\\normalsize\}/);
  assert.doesNotMatch(plainTex, /\\providecommand\{\\degree\}/);
  assert.doesNotMatch(plainTex, /\\providecommand\{\\ce\}/);

  const mathNote = {
    id: 'n2',
    title: 'Physics',
    source: '$\\slashed{D}\\psi$, $\\oiint_S$, $\\tensor{T}{^a_b}$, $90\\degree$, $\\textlbrackdbl x \\textrbrackdbl$, \\ce{H2O}, \\pu{9.8 m/s^2}',
  };
  const mathTex = formatManagedNoteTex(mathNote, {});
  assert.match(mathTex, /\\IfFileExists\{slashed\.sty\}/);
  assert.match(mathTex, /\\IfFileExists\{esint\.sty\}/);
  assert.match(mathTex, /\\IfFileExists\{tensor\.sty\}/);
  assert.match(mathTex, /\\AtBeginDocument\{[^\n]*\\providecommand\{\\degree\}/);
  assert.match(mathTex, /\\AtBeginDocument\{[^\n]*\\providecommand\{\\textlbrackdbl\}/);
  assert.match(mathTex, /\\AtBeginDocument\{[^\n]*\\providecommand\{\\textrbrackdbl\}/);
  assert.match(mathTex, /\\AtBeginDocument\{[^\n]*\\providecommand\{\\ce\}/);
  assert.match(mathTex, /\\AtBeginDocument\{[^\n]*\\providecommand\{\\pu\}/);
});

test('5B-6b: VaultStore loadState() recovers newer .axiom/state.json after legacy split-commit AND prunes orphan state.files on external overwrite', () => {
  const {VaultStore} = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v60-split-'));
  try {
    const userData = path.join(tmp, 'userData');
    fs.mkdirSync(userData, {recursive: true});

    const store = new VaultStore({userData});
    assert.equal(store.active.legacy, true);
    const legacyPath = store.active.path;
    const rev1Seed = {schemaVersion: 1, settings: {}, notes: [{id: 'note-rev1', title: 'Base Note', source: 'Initial proof.', updatedAt: new Date().toISOString()}]};
    assert.equal(store.save(JSON.stringify(rev1Seed), store.token), true);
    const rev1Legacy = fs.readFileSync(path.join(legacyPath, 'vault.json'));

    // Save rev2 adding a brand-new note so .axiom/state.backup.json holds rev1
    const rev2Note = {id: 'note-rev2', title: 'Surviving Note', source: 'Important new proof.', updatedAt: new Date().toISOString()};
    const rev2Candidate = {...rev1Seed, notes: [...rev1Seed.notes, rev2Note]};
    assert.equal(store.save(JSON.stringify(rev2Candidate), store.token), true);

    // Case A: Simulate interrupted vault.json rename (stale rev1 left in vault.json while .axiom/state.json is rev2)
    fs.writeFileSync(path.join(legacyPath, 'vault.json'), rev1Legacy);
    const reloaded = new VaultStore({userData});
    const recoveredNotes = JSON.parse(reloaded.read()).notes;
    assert.ok(recoveredNotes.some(n => n.id === 'note-rev2' && n.source === 'Important new proof.'),
      'Newer .axiom/state.json revision must survive interrupted vault.json rename');

    // Case B: Legitimate external overwrite of vault.json (does NOT match state.backup.json)
    const externalNote = {id: 'note-ext', title: 'External Edit', source: 'Edited externally.', updatedAt: new Date().toISOString()};
    const externalData = {...rev1Seed, notes: [externalNote]};
    fs.writeFileSync(path.join(legacyPath, 'vault.json'), JSON.stringify(externalData, null, 2));
    const reloadedExt = new VaultStore({userData});
    const extData = JSON.parse(reloadedExt.read());
    assert.ok(extData.notes.some(n => n.id === 'note-ext' && n.source === 'Edited externally.'),
      'External vault.json overwrite must be loaded');
    assert.equal(Object.hasOwn(reloadedExt.state.files, 'note-rev2'), false,
      'Orphan state.files entries must be pruned on external vault.json overwrite');
    assert.ok(extData.notes.some(n => n.source.includes('Important new proof.')),
      'Disk .tex files from pruned orphan state.files must not be hidden by knownPaths');
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
});

test('5B-6c: VaultStore deletionPlan uses 2 GiB cap and streaming deleteVault() creates recovery copy and rolls back cleanly on unlink failure', () => {
  const {VaultStore, MAX_DELETION_BACKUP_BYTES} = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));
  assert.equal(MAX_DELETION_BACKUP_BYTES, 2 * 1024 * 1024 * 1024);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-v60-del-'));
  try {
    const userData = path.join(tmp, 'userData');
    const vaultA = path.join(tmp, 'vault-a');
    const vaultB = path.join(tmp, 'vault-b');
    fs.mkdirSync(userData, {recursive: true});
    fs.mkdirSync(vaultA, {recursive: true});
    fs.mkdirSync(vaultB, {recursive: true});

    const store = new VaultStore({userData});
    store.openFolder(vaultA);
    const seedA = {schemaVersion: 1, settings: {}, notes: [{id: 'a1', title: 'Alpha', source: 'Body A', updatedAt: new Date().toISOString()}]};
    assert.equal(store.save(JSON.stringify(seedA), store.token), true);
    store.openFolder(vaultB);
    const idA = store.list().recent.find(v => v.path === fs.realpathSync(vaultA)).id;

    // Delete inactive vaultA via streaming deleteVault
    const plan = store.deletionPlan(store.token, idA);
    assert.ok(plan.id && plan.fileCount >= 2);
    const result = store.deleteVault(store.token, plan.id);
    assert.equal(result.ok, true);
    assert.equal(result.deleted, true);
    assert.ok(fs.existsSync(path.join(result.backupPath, 'RECOVERY.json')));
    assert.ok(fs.existsSync(path.join(result.backupPath, '.axiom', 'state.json')));
    assert.equal(fs.existsSync(path.join(vaultA, '.axiom', 'state.json')), false);

    // Verify rollback restores deleted files from backupPath if a later unlink fails
    const vaultC = path.join(tmp, 'vault-c');
    fs.mkdirSync(vaultC, {recursive: true});
    store.openFolder(vaultC);
    const seedC = {schemaVersion: 1, settings: {}, notes: [{id: 'c1', title: 'Gamma', source: 'Body C', updatedAt: new Date().toISOString()}]};
    assert.equal(store.save(JSON.stringify(seedC), store.token), true);
    store.openFolder(vaultB);
    const idC = store.list().recent.find(v => v.path === fs.realpathSync(vaultC)).id;
    const planC = store.deletionPlan(store.token, idC);
    assert.ok(planC.fileCount >= 2);
    const firstFile = store.pendingDeletion.files[0].path;
    const vaultCReal = fs.realpathSync(vaultC);
    const originalUnlink = fs.unlinkSync;
    let unlinkCalls = 0;
    fs.unlinkSync = function patchedUnlink(filePath) {
      if (String(filePath).startsWith(vaultCReal)) {
        unlinkCalls++;
        if (unlinkCalls === 2) {
          const err = new Error('Simulated permission failure');
          err.code = 'EACCES';
          throw err;
        }
      }
      return originalUnlink.call(this, filePath);
    };
    try {
      assert.throws(() => store.deleteVault(store.token, planC.id), /EACCES|Simulated permission failure/);
    } finally {
      fs.unlinkSync = originalUnlink;
    }
    // First unlinked file must have been restored from backupPath
    assert.equal(fs.existsSync(path.join(vaultC, ...firstFile.split('/'))), true);
    assert.equal(fs.existsSync(path.join(vaultC, '.axiom', 'state.json')), true);
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
});

test('5B-6d: decodedBytes formats dynamic limit, fsyncSafeSync selectively ignores non-durable codes, and desktop/*.cjs has zero raw unguarded fsync/unlink/open-fd bugs', () => {
  const {fsyncSafeSync} = require(path.join(ROOT, 'desktop', 'vault-store.cjs'));
  const {decodedBytes, PDF_LIMITS} = require(path.join(ROOT, 'desktop', 'pdf-store.cjs'));

  // Dynamic limit formatting in decodedBytes
  const notPdf = Buffer.from('not a pdf at all').toString('base64');
  assert.throws(() => decodedBytes(notPdf), /no larger than 64 MiB\./);
  assert.throws(() => decodedBytes(notPdf, PDF_LIMITS.inputBytes), /no larger than 256 MiB\./);

  // fsyncSafeSync ignores EINVAL / EPERM / ENOTSUP and rethrows EIO / ENOSPC
  const originalFsync = fs.fsyncSync;
  try {
    for (const code of ['EINVAL', 'EPERM', 'ENOTSUP']) {
      fs.fsyncSync = () => { const e = new Error(code); e.code = code; throw e; };
      assert.doesNotThrow(() => fsyncSafeSync(999));
    }
    for (const code of ['EIO', 'ENOSPC', 'EBADF']) {
      fs.fsyncSync = () => { const e = new Error(code); e.code = code; throw e; };
      assert.throws(() => fsyncSafeSync(999), err => err.code === code);
    }
  } finally {
    fs.fsyncSync = originalFsync;
  }

  // Verify pdf-store.cjs closes fd BEFORE unlinking target on write error
  const pdfStoreSrc = read('desktop/pdf-store.cjs');
  const ensureWriteBlock = pdfStoreSrc.match(/let fd = fs\.openSync\(target, 'wx', 0o600\);[\s\S]*?finally \{[\s\S]*?\}/)?.[0] || '';
  assert.ok(ensureWriteBlock, 'Expected safe fd open/write/close/unlink block in pdf-store.cjs');
  const closeIdx = ensureWriteBlock.indexOf('fs.closeSync(fd)');
  const unlinkIdx = ensureWriteBlock.indexOf('unlinkWithRetrySync(target)');
  assert.ok(closeIdx > 0 && unlinkIdx > closeIdx, 'fd must be closed BEFORE unlinking target on Windows');

  // Zero raw fs.fsyncSync / fs.unlinkSync / unguarded handle.sync() across desktop/*.cjs outside helper defs
  const desktopFiles = fs.readdirSync(path.join(ROOT, 'desktop')).filter(f => f.endsWith('.cjs'));
  for (const file of desktopFiles) {
    const lines = read('desktop', file).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes('fs.fsyncSync(')) {
        assert.ok(file === 'vault-store.cjs' || file === 'note-history.cjs', `Unexpected raw fs.fsyncSync in ${file}:${i + 1}`);
      }
      if (line.includes('fs.unlinkSync(')) {
        assert.ok(file === 'vault-store.cjs' || file === 'note-history.cjs', `Unexpected raw fs.unlinkSync in ${file}:${i + 1}`);
      }
      if (line.includes('handle.sync()')) {
        assert.match(line, /handle\.sync\(\)\.catch\(/, `Unguarded handle.sync() in ${file}:${i + 1}`);
      }
    }
  }
});

test('5B-6e: require(esm) invariant guard — all 7 desktop-required .mjs entry points and transitive graph have zero top-level await and remain in asarUnpack', () => {
  const pkg = JSON.parse(read('package.json'));
  const unpacked = new Set(pkg.build.asarUnpack);
  const directEntries = [
    'app/src/main/assets/core.mjs',
    'app/src/main/assets/package-preamble.mjs',
    'app/src/main/assets/embed-model.mjs',
    'app/src/main/assets/layout.mjs',
    'app/src/main/assets/document-identity.mjs',
    'app/src/main/assets/callout-transforms.mjs',
    'app/src/main/assets/research-backup.mjs',
  ];

  // Every direct entry must load synchronously via createRequire (Node throws ERR_REQUIRE_ASYNC_MODULE if any transitive module has top-level await)
  for (const rel of directEntries) {
    const mod = require(path.join(ROOT, rel));
    assert.ok(mod && typeof mod === 'object', `Failed synchronous require(esm) of ${rel}`);
  }

  // Walk entire transitive relative .mjs import closure and verify every module is unpacked and loads synchronously
  const visited = new Set();
  const queue = [...directEntries];
  while (queue.length) {
    const rel = queue.shift();
    if (visited.has(rel)) continue;
    visited.add(rel);
    assert.ok(unpacked.has(rel), `${rel} is transitively required by desktop/*.cjs and must stay in build.asarUnpack`);
    const mod = require(path.join(ROOT, rel));
    assert.ok(mod && typeof mod === 'object', `Transitive module ${rel} must load synchronously via require(esm)`);
    const src = read(rel);
    const dir = path.posix.dirname(rel);
    for (const match of src.matchAll(/(?:import|export)\s+[^'"]*?from\s+['"](\.[^'"]+\.mjs)['"]/g)) {
      const target = path.posix.normalize(path.posix.join(dir, match[1]));
      if (!visited.has(target)) queue.push(target);
    }
  }
  assert.ok(visited.size >= directEntries.length);
});
