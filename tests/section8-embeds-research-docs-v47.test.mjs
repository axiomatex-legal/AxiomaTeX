import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {escapeRegex} from './test-helpers.mjs';

import {createEmbedResolver, expandEmbedsForPDF} from '../app/src/main/assets/embed-model.mjs';
import {typedWikiCandidate} from '../app/src/main/assets/typed-wiki-links.mjs';
import {primaryCalloutAppearance, syncPrimaryCalloutAppearance, resetPrimaryCalloutCache} from '../app/src/main/assets/callout-defaults.mjs';
import {listVaultProjectFiles, loadVaultProjectResources, saveVaultProjectFile, deleteVaultProjectFile, includeStyleFileInNote} from '../app/src/main/assets/project-files.mjs';
import {convertMarkdown} from '../app/src/main/assets/markdown-import-core.mjs';
import {importMarkdownBundle} from '../app/src/main/assets/markdown-import.mjs';

const require = createRequire(import.meta.url);
const {VaultStore} = require('../desktop/vault-store.cjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app/src/main/assets');
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';

// ============================================================================
// 8.1 — Embed Size-Limit Rollback, \theoremstyle & Long #Anchor Wiki Candidate
// ============================================================================

test('8.1a: oversized embeds roll back leaked files, packages, and hoisted theorems without poisoning subsequent embeds', () => {
  const bigBody = 'A'.repeat(600);
  const notes = [
    {
      id: 'big',
      title: 'BigNote',
      preamble: '\\usepackage{mathrsfs}\n\\theoremstyle{definition}\n\\newtheorem{bigthm}{Big Theorem}',
      source: bigBody + '\n![[attachments/big.png]]{pdf=include}',
    },
    {
      id: 'small',
      title: 'SmallNote',
      preamble: '\\usepackage{bm}',
      source: 'Tiny OK.',
    },
  ];
  const resolver = createEmbedResolver({notes, attachments: ['attachments/big.png', 'attachments/huge.png']});

  // 1) Oversized note embed (~1500 chars with nested image) exceeds 1000, rolls back
  //    package, hoisted theorem, and nested image file; subsequent small embed (~415 chars)
  //    fits comfortably in the remaining budget (placeholder ~448 + small ~415 <= 1000).
  const expanded = expandEmbedsForPDF(
    '![[BigNote]]{pdf=include}\n![[SmallNote]]{pdf=include}',
    {resolver, noteId: 'host', limits: {expanded: 1000}}
  );
  assert.ok(expanded.issues.some(i => i.code === 'size-limit'), 'big note should report size-limit');
  assert.doesNotMatch(expanded.source, /AAAAAAAAAA/, 'oversized content must be replaced with placeholder');
  assert.doesNotMatch(expanded.preamble, /mathrsfs/, 'rejected embed package must not leak');
  assert.doesNotMatch(expanded.preamble, /bigthm/, 'rejected embed hoisted theorem must not leak');
  assert.equal(expanded.files.length, 0, 'rejected nested image file must not leak');
  assert.match(expanded.source, /Tiny OK\./, 'subsequent smaller embed must not be poisoned by rejected size');
  assert.match(expanded.preamble, /\\usepackage\{bm\}/, 'accepted smaller embed package must remain');

  // 2) Oversized image embed must not leak into result.files
  const imgOnly = expandEmbedsForPDF(
    '![[attachments/huge.png]]{pdf=include}',
    {resolver, noteId: 'host', limits: {expanded: 20}}
  );
  assert.ok(imgOnly.issues.some(i => i.code === 'size-limit'));
  assert.equal(imgOnly.files.length, 0, 'rejected image embed must not leak into files');
});

test('8.1b: standard \\theoremstyle is safely paired with hoisted theorems and restored; custom/unsafe declarations stay blocked', () => {
  const notes = [
    {
      id: 'def-note',
      title: 'DefNote',
      preamble: '\\theoremstyle{definition}\n\\newtheorem{mydef}{My Definition}',
      source: '\\begin{mydef}A crisp definition.\\end{mydef}',
    },
    {
      id: 'body-thm',
      title: 'BodyThm',
      preamble: '\\theoremstyle{remark}',
      source: '\\newtheorem{myobs}{Observation}\n\\begin{myobs}Body inherits remark style.\\end{myobs}',
    },
    {
      id: 'conflict-plain',
      title: 'ConflictPlain',
      preamble: '\\theoremstyle{plain}\n\\newtheorem{mydef}{My Definition}',
      source: '\\begin{mydef}Conflicting style.\\end{mydef}',
    },
    {
      id: 'custom-style',
      title: 'CustomStyle',
      preamble: '\\theoremstyle{customstyle}\n\\newtheorem{mycustom}{Custom}',
      source: '\\begin{mycustom}Bad.\\end{mycustom}',
    },
    {
      id: 'unsafe-counter',
      title: 'UnsafeCounter',
      preamble: '\\setcounter{section}{9}',
      source: 'Unsafe.',
    },
  ];
  const resolver = createEmbedResolver({notes});

  // Host ending in plain restores \theoremstyle{plain} after hoisted definition theorem
  const ok1 = expandEmbedsForPDF('![[DefNote]]{pdf=include}', {resolver, noteId: 'host', preamble: ''});
  assert.equal(ok1.ok, true, JSON.stringify(ok1.issues));
  assert.match(ok1.preamble, /\\theoremstyle\{definition\}\n\\newtheorem\{mydef\}\{My Definition\}\n\\theoremstyle\{plain\}/);
  assert.match(ok1.source, /A crisp definition\./);

  // Host ending in remark restores \theoremstyle{remark} and body theorem inherits remark without redundant wrap
  const ok2 = expandEmbedsForPDF('![[DefNote]]{pdf=include}\n![[BodyThm]]{pdf=include}', {
    resolver,
    noteId: 'host',
    preamble: '\\theoremstyle{remark}',
  });
  assert.equal(ok2.ok, true, JSON.stringify(ok2.issues));
  assert.match(ok2.preamble, /\\theoremstyle\{definition\}\n\\newtheorem\{mydef\}\{My Definition\}\n\\theoremstyle\{remark\}/);
  assert.match(ok2.preamble, /\\newtheorem\{myobs\}\{Observation\}/);

  // Same theorem name with different theoremstyle triggers definition-conflict
  const conflict = expandEmbedsForPDF('![[DefNote]]{pdf=include}\n![[ConflictPlain]]{pdf=include}', {resolver, noteId: 'host'});
  assert.equal(conflict.ok, false);
  assert.ok(conflict.issues.some(i => i.code === 'definition-conflict'));
  assert.doesNotMatch(conflict.source, /Conflicting style\./);

  // Non-standard \theoremstyle{customstyle} and \setcounter remain rejected
  const custom = expandEmbedsForPDF('![[CustomStyle]]{pdf=include}', {resolver, noteId: 'host'});
  assert.equal(custom.ok, false);
  assert.ok(custom.issues.some(i => i.code === 'unsupported-definition'));

  const counter = expandEmbedsForPDF('![[UnsafeCounter]]{pdf=include}', {resolver, noteId: 'host'});
  assert.equal(counter.ok, false);
  assert.ok(counter.issues.some(i => /^unsupported-/.test(i.code)));
});

test('8.1c: typedWikiCandidate accepts long #Anchor links/embeds while bounding title (120) and selector (1000)', () => {
  const longHeading = 'Very Long Section Heading '.repeat(10).trim(); // > 250 chars
  const linkSource = `See [[Short Note#${longHeading}|Display]] here.`;
  const linkCaret = linkSource.indexOf('Short Note') + 5;
  const candidate = typedWikiCandidate(linkSource, {start: linkCaret, end: linkCaret});
  assert.ok(candidate, 'long #Anchor wiki link must be detected');
  assert.equal(candidate.target, `Short Note#${longHeading}`);
  assert.equal(candidate.alias, 'Display');
  assert.equal(candidate.embed, false);

  const embedSource = `![[Short Note#${longHeading}]]{pdf=include}`;
  const embedCandidate = typedWikiCandidate(embedSource, {start: 10, end: 10});
  assert.ok(embedCandidate, 'long #Anchor embed must be detected');
  assert.equal(embedCandidate.embed, true);
  assert.equal(embedCandidate.source, embedSource);

  // Still rejects note title > 120 chars and selector > 1000 chars
  const tooLongTitle = `[[${'T'.repeat(121)}#Heading]]`;
  assert.equal(typedWikiCandidate(tooLongTitle, {start: 5, end: 5}), null);
  const tooLongSelector = `[[Note#${'S'.repeat(1001)}]]`;
  assert.equal(typedWikiCandidate(tooLongSelector, {start: 5, end: 5}), null);
});

// ============================================================================
// 8.2 — Research, Discovery, Callouts, Project Files & Markdown Import
// ============================================================================

test('8.2a-8.2c: notation-workflow excludes PDF records, research-workspace short-circuits & resets on vault change, discovery enforces SAVED_SEARCH_LIMIT', () => {
  const notationSrc = fs.readFileSync(path.join(ASSETS, 'notation-workflow.mjs'), 'utf8');
  assert.match(notationSrc, /record\.note\.kind==='beamer'\|\|record\.note\.kind==='pdf'/);
  assert.match(notationSrc, /note=>note\.kind!=='beamer'&&note\.kind!=='pdf'/);

  const researchSrc = fs.readFileSync(path.join(ASSETS, 'research-workspace.mjs'), 'utf8');
  assert.match(researchSrc, /if\(token!==lastToken\)\{lastToken=token;lastInputs=null;lastPending=-1;\}/);
  assert.match(researchSrc, /if\(!force&&sameInputs\(inputs\)\)return;/);

  const discoverySrc = fs.readFileSync(path.join(ASSETS, 'note-discovery-ui.mjs'), 'utf8');
  assert.doesNotMatch(discoverySrc, /saveNew\.disabled=false;/, 'saved search row click must never unconditionally enable Save search');
  assert.match(discoverySrc, /saveNew\.disabled=!parseNoteSearchQuery\(input\.value\)\.length\|\|savedSearches\(store\.current\.settings\.savedSearches\)\.length>=SAVED_SEARCH_LIMIT;/);
});

test('8.2d: callout-defaults uses Vault-First with Global Fallback (Option A1) and refreshes on vault switch', () => {
  const prevStorage = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k),
  };
  try {
    resetPrimaryCalloutCache();
    mem.set('axiom-primary-callout-look-v1', JSON.stringify({background: '#f5f0e1'}));

    // Vault without explicit calloutDefaults falls back to localStorage
    const vaultNoDefaults = {current: {settings: {}}, info: {token: 'v1'}};
    assert.equal(syncPrimaryCalloutAppearance(vaultNoDefaults).background, '#f5f0e1');
    assert.equal(primaryCalloutAppearance().background, '#f5f0e1');

    // Switching to a vault with explicit calloutDefaults overrides stale cache immediately
    const vaultWithDefaults = {current: {settings: {calloutDefaults: {background: '#e6f4ea'}}}, info: {token: 'v2'}};
    assert.equal(syncPrimaryCalloutAppearance(vaultWithDefaults).background, '#e6f4ea');
    assert.equal(primaryCalloutAppearance().background, '#e6f4ea');

    // Switching back to a vault without explicit calloutDefaults restores global fallback
    assert.equal(syncPrimaryCalloutAppearance(vaultNoDefaults).background, '#f5f0e1');
    assert.equal(primaryCalloutAppearance().background, '#f5f0e1');

    // Verify workspace.mjs calls calloutSettings.refresh() on vault switch
    const workspaceSrc = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
    assert.match(workspaceSrc, /store\.replace\(result\);calloutSettings\.refresh\(\);/);
  } finally {
    resetPrimaryCalloutCache();
    globalThis.localStorage = prevStorage;
  }
});

test('8.2e & 8.2f: project-files prunes legacy customProjectFiles on native save/delete and includeStyleFileInNote ignores comments/verbatim', async () => {
  // 8.2e: Native delete & save prune same-named legacy customProjectFiles fallback
  const disk = new Map([['mystyle.sty', {name: 'mystyle.sty', source: '% native', bytes: 8, hash: 'h1'}]]);
  let savedCount = 0;
  const store = {
    info: {token: 'tok-1'},
    current: {
      settings: {
        customProjectFiles: [
          {name: 'mystyle.sty', source: '% legacy fallback', hash: 'legacy-h1'},
          {name: 'fallback-only.sty', source: '% only fallback', hash: 'legacy-h2'},
        ],
      },
    },
    save() { savedCount++; return true; },
    notify() {},
    native: {
      async listProjectFiles() { return {ok: true, files: [...disk.values()], revision: 'r1'}; },
      async readProjectFile({name}) { const f = disk.get(name); return f ? {ok: true, file: f, revision: 'r1'} : {ok: false, error: 'Not found'}; },
      async writeProjectFile({name, source}) { const f = {name, source, bytes: source.length, hash: 'h2'}; disk.set(name, f); return {ok: true, file: f, revision: 'r2'}; },
      async deleteProjectFile({name}) { disk.delete(name); return {ok: true, revision: 'r3'}; },
      async projectFileResources() { return {ok: true, texResources: [...disk.values()].map(f => ({path: 'texmf/axiom-vault/' + f.name, base64: Buffer.from(f.source).toString('base64')})), revision: 'r3'}; },
    },
  };

  await deleteVaultProjectFile(store, {name: 'mystyle.sty'});
  const afterDelete = await listVaultProjectFiles(store);
  assert.deepEqual(afterDelete.files.map(f => f.name), ['fallback-only.sty'], 'deleted native file must not reappear from customProjectFiles');
  const resources = await loadVaultProjectResources(store);
  assert.ok(!resources.texResources.some(r => r.path.endsWith('/mystyle.sty')));

  // Deleting a fallback-only file in native mode also cleans it cleanly
  await deleteVaultProjectFile(store, {name: 'fallback-only.sty'});
  assert.deepEqual((await listVaultProjectFiles(store)).files, []);
  assert.equal(store.current.settings.customProjectFiles, undefined);

  // Saving natively also prunes a stale fallback entry
  store.current.settings.customProjectFiles = [{name: 'fresh.sty', source: '% stale', hash: 'old'}];
  await saveVaultProjectFile(store, {name: 'fresh.sty', source: '% updated native'});
  assert.equal(store.current.settings.customProjectFiles, undefined);
  assert.ok(savedCount >= 3);

  // 8.2f: includeStyleFileInNote skips commented/verbatim \begin{document} and \documentclass
  const commentedBegin = '% \\begin{document}\n\\documentclass{article}\n\\begin{document}\nHello\\end{document}';
  const inc1 = includeStyleFileInNote({source: commentedBegin, styleName: 'mydefs.sty', isRender: true});
  assert.equal(inc1.added, true);
  assert.equal(
    inc1.source,
    '% \\begin{document}\n\\documentclass{article}\n\\usepackage{mydefs}\n\\begin{document}\nHello\\end{document}'
  );

  const verbatimBegin = '\\begin{verbatim}\n\\begin{document}\n\\end{verbatim}\nBody';
  const inc2 = includeStyleFileInNote({source: verbatimBegin, styleName: 'mydefs.sty', isRender: true});
  assert.ok(inc2.source.startsWith('\\usepackage{mydefs}\n\\begin{verbatim}'));

  const commentedClass = '% \\documentclass{book}\n\\documentclass[12pt]{article}\n% setup';
  const inc3 = includeStyleFileInNote({source: commentedClass, styleName: 'mydefs.sty', isRender: true});
  assert.equal(
    inc3.source,
    '% \\documentclass{book}\n\\documentclass[12pt]{article}\n\\usepackage{mydefs}\n% setup'
  );
});

test('8.2g: markdown-import-core preserves nested same-name TeX environments and ignores commented/verb \\end{env}', () => {
  const nestedItemize = [
    '\\begin{itemize}',
    '  \\item Outer 1',
    '  \\begin{itemize}',
    '    \\item Inner $a_1$',
    '  \\end{itemize}',
    '  \\item Outer 2 with $x_1 + y_2$',
    '\\end{itemize}',
  ].join('\n');
  const converted = convertMarkdown(nestedItemize).source;
  assert.equal(converted, nestedItemize, 'nested same-name TeX environment must survive verbatim without premature termination');

  const commentedEnd = [
    '\\begin{align}',
    '  x &= 1 % \\end{align}',
    '  \\\\ y &= 2 \\verb|\\end{align}|',
    '\\end{align}',
  ].join('\n');
  const convertedAlign = convertMarkdown(commentedEnd).source;
  assert.equal(convertedAlign, commentedEnd, 'commented and \\verb \\end{align} must not close the align block early');
});

test('8.2h: failed Markdown import rolls back newly copied attachments and manifest entries while keeping pre-existing attachments', async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-s8-md-rollback-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  const vaultStore = new VaultStore({userData: path.join(base, 'profile')});
  const token = vaultStore.info().token;
  const root = vaultStore.info().path;

  // Pre-existing attachment that must NEVER be touched
  const existing = vaultStore.importAttachment({vaultToken: token, name: 'keep-me.png', base64: PNG_1X1});
  assert.equal(existing.ok, true);
  assert.equal(fs.existsSync(path.join(root, existing.path)), true);

  // Create a renderer store backed by real VaultStore attachment methods, where save() fails
  const store = {
    current: {schemaVersion: 1, notes: [{id: 'n1', title: 'Existing', source: 'Keep'}], activeId: 'n1', settings: {}},
    info: {token, name: 'Test Vault'},
    attachments: new Map(),
    error: 'Disk full during save',
    save() { return false; },
    notify() {},
    native: {
      importAttachment: async payload => vaultStore.importAttachment(payload),
      discardAttachments: async payload => vaultStore.discardAttachments(payload),
    },
  };

  await assert.rejects(
    importMarkdownBundle(store, {
      files: [{path: 'Note.md', source: '![A](a.png)\n![B](b.png)'}],
      attachments: [
        {path: 'a.png', base64: PNG_1X1},
        {path: 'b.png', base64: PNG_1X1},
      ],
    }),
    /Disk full during save/
  );

  // Only keep-me.png should remain on disk and in .axiom/attachment-index.json
  const onDisk = fs.readdirSync(path.join(root, 'attachments'));
  assert.deepEqual(onDisk, [path.basename(existing.path)], 'orphaned attachments must be rolled back on failed save');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.axiom/attachment-index.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest), [existing.path], 'attachment-index.json must be cleaned on failed save');

  // VaultStore.discardAttachments security checks: rejects stale token & ignores traversal/untracked files
  fs.writeFileSync(path.join(root, 'attachments/untracked.png'), Buffer.from(PNG_1X1, 'base64'));
  const ignored = vaultStore.discardAttachments({vaultToken: token, paths: ['../vault.json', 'attachments/untracked.png']});
  assert.equal(ignored.removed, 0);
  assert.equal(fs.existsSync(path.join(root, 'attachments/untracked.png')), true);
  assert.throws(() => vaultStore.discardAttachments({vaultToken: 'stale-token', paths: [existing.path]}), /vault changed/i);
});

// ============================================================================
// 8.3 — Dark-Mode Theme & Contrast Gaps (All 9 Files + Option B1)
// ============================================================================

test('8.3: all 9 theme/contrast stylesheets and Option B1 equation preview use valid theme tokens & dark-mode overrides', () => {
  const read = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

  // 8.3a: shortcut-manager.css
  const shortcutCss = read('shortcut-manager.css');
  assert.doesNotMatch(shortcutCss, /var\(--surface\b/, 'undefined --surface token must be removed');
  assert.match(shortcutCss, /\[data-current=true\]\{[^}]*var\(--appearance-toolbar/);
  assert.match(shortcutCss, /textarea\[readonly\]\{[^}]*var\(--appearance-toolbar/);
  assert.match(shortcutCss, /\.shortcut-save\{[^}]*color:var\(--appearance-accent-ink,#fff\)/);

  // 8.3b: drawing-panel.css
  const drawingCss = read('drawing-panel.css');
  assert.match(drawingCss, /\.drawing-panel\{[^}]*color:var\(--ink,[^)]+\);background:var\(--bg,/);
  assert.match(drawingCss, /\.dp-toolbar\{[^}]*background:var\(--appearance-toolbar,/);
  assert.match(drawingCss, /\.dp-tool-rail\{[^}]*background:var\(--appearance-toolbar,/);
  assert.match(drawingCss, /button\.dp-primary\{[^}]*color:var\(--appearance-accent-ink,#fff\)/);
  assert.match(drawingCss, /\.dp-stage\{[^}]*background-color:#fff;/, 'canvas paper remains intentionally light');

  // 8.3c: graph.mjs & appearance.css
  const graphMjs = read('graph.mjs');
  const appearanceCss = read('appearance.css');
  assert.match(graphMjs, /:root\[data-color-scheme="dark"\] \.axiom-graph \.ag-node\.is-focus-origin \.ag-label/);
  assert.match(graphMjs, /:root\[data-color-scheme="dark"\] \.axiom-graph \.ag-node:focus-visible \.ag-core/);
  assert.match(appearanceCss, /:root\[data-theme-colors="custom"\] \.axiom-graph \.ag-node\.is-focus-origin \.ag-label/);

  // 8.3d: wiki-links.css
  const wikiCss = read('wiki-links.css');
  assert.match(wikiCss, /\.live-editor \.wiki-link\s*\{[^}]*color:\s*var\(--teal,/);
  assert.match(wikiCss, /\.live-editor \.wiki-link:focus-visible\s*\{[^}]*var\(--teal,/);
  assert.match(wikiCss, /\.live-editor \.wiki-link-overlay:hover\s*\{[^}]*var\(--teal,/);

  // 8.3e: image-workflow.css
  const iwCss = read('image-workflow.css');
  assert.match(iwCss, /\.iw-status\[data-error=true\]\{[^}]*var\(--error-ink,/);
  assert.match(iwCss, /:root\[data-color-scheme="dark"\] \.image-workflow-dialog \.iw-review-warning/);
  assert.match(iwCss, /\.iw-primary\{[^}]*color:var\(--appearance-accent-ink,#fff\)/);

  // 8.3f (Option B1): equation-preview.css, equation-preview.mjs, app.mjs
  const eqCss = read('equation-preview.css');
  assert.doesNotMatch(eqCss, /background:\s*#fff\s*!important/, 'hardcoded !important white background removed');
  assert.match(eqCss, /background:\s*var\(--paper,\s*#fff\)/);
  const eqMjs = read('equation-preview.mjs');
  assert.match(eqMjs, /this\.image\.src=cached\.url;/);
  const appMjs = read('app.mjs');
  assert.doesNotMatch(appMjs, /value\.previewUrl=preview\.url/, 'redundant second #000000 fragment render pass removed');

  // 8.3g: document-identity-ui.css
  const docIdCss = read('document-identity-ui.css');
  assert.match(docIdCss, /\.document-identity-apply\{[^}]*color:var\(--appearance-accent-ink,#fff\)/);

  // 8.3h: editor-tools.css
  const toolsCss = read('editor-tools.css');
  assert.match(toolsCss, /\.editor-find-panel\[data-error=true\] \.editor-find-count\{color:var\(--error-ink,#a14d3e\)\}/);
  assert.match(toolsCss, /\.editor-find-panel\[data-error=true\] \.editor-find-query\{border-color:var\(--error-ink,#a14d3e\)\}/);
  assert.match(toolsCss, /:root\[data-color-scheme="dark"\] ::highlight\(axioma-latex-find-current\)/);

  // 8.3i: render-file-tree.css
  const rftCss = read('render-file-tree.css');
  assert.match(rftCss, /:root\[data-color-scheme="dark"\] \.oft-file-row\[data-file-ext="sty"\] \.oft-icon/);
  assert.match(rftCss, /:root\[data-color-scheme="dark"\] \.oft-file-row\[data-file-ext="bib"\] \.oft-icon/);
});

// ============================================================================
// 8.4 — Stale Self-Test & Documentation / Attribution Drift
// ============================================================================

test('8.4: self-test.cjs uses multi-pane data-id selectors and docs/attribution reflect v1.21 reality', () => {
  const selfTest = fs.readFileSync(path.join(ROOT, 'desktop/self-test.cjs'), 'utf8');
  assert.match(selfTest, /\[data-id="/, 'self-test resolves pane elements via data-id');
  assert.doesNotMatch(selfTest, /getElementById\('(?:source-editor|compile-status|compile-label|error-log|new-note-button|new-title|create-note|live-editor|settings-modal)'\)/);
  assert.match(selfTest, /\.workspace-new-note-dialog/);

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.doesNotMatch(readme, /6, including minimized panes/);
  assert.doesNotMatch(readme, /Up to six panes may be open/);
  assert.doesNotMatch(readme, /<Vault>\/<Note>-<hash>\.tex/);
  assert.match(readme, /12 total \(including minimized\), up to 5 active visible panes/);
  assert.match(readme, /<Vault>\/<Note>\.tex/);
  assert.match(readme, /opaque, theme-matched editing preview/);

  const guide = fs.readFileSync(path.join(ROOT, 'docs/ENHANCEMENTS-GUIDE.md'), 'utf8');
  assert.doesNotMatch(guide, /<Vault>\/<Note>-<hash>\.tex/);
  assert.match(guide, /<Vault>\/<Note>\.tex/);

  const texEngine = fs.readFileSync(path.join(ROOT, 'third-party/TEX-ENGINE.md'), 'utf8');
  const expectedFiles = Object.keys(JSON.parse(fs.readFileSync(path.join(ASSETS, 'tex/tex-index.json'), 'utf8'))).length.toLocaleString('en-US');
  const expectedBytes = fs.statSync(path.join(ASSETS, 'tex/tex-bundle.bin')).size.toLocaleString('en-US');
  assert.match(texEngine, new RegExp(`${escapeRegex(expectedFiles)} files in a ${escapeRegex(expectedBytes)}-byte archive`));
  assert.doesNotMatch(texEngine, /the app does not fetch them/);
  assert.doesNotMatch(texEngine, /remove automatic BibTeX invocation/);
  assert.match(texEngine, /_compileBibtex/);
  assert.match(texEngine, /desktop\/tex-packages\.cjs/);

  const texV11 = fs.readFileSync(path.join(ROOT, 'third-party/TEX-PACKAGES-V11.md'), 'utf8');
  assert.match(texV11, /Current Version Note \(AxiomaTeX 1\.21\+\)/);

  const langTools = fs.readFileSync(path.join(ASSETS, 'language-tools.mjs'), 'utf8');
  assert.doesNotMatch(langTools, /retain the original wording/);
  assert.match(langTools, /minor local terminology adaptations noted in provenance/);
});
