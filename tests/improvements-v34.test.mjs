import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';
import {extractBalancedBlock} from './test-helpers.mjs';

import {makeDocument} from '../app/src/main/assets/core.mjs';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';
import {syncPackageNames, explicitPackages} from '../app/src/main/assets/package-preamble.mjs';
import {buildCommandDeclaration, changeCommandDefinition, commandDefinitions} from '../app/src/main/assets/custom-commands.mjs';
import {RENDER_TEMPLATE, makeRenderDocument} from '../app/src/main/assets/render-document.mjs';
import {
  normalizeTreeFolderPath,
  resolveRenderRootNote,
  buildRenderTreeTexResources,
  renderTreeRevision,
} from '../app/src/main/assets/render-file-tree.mjs';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {prepareNoteResources, inferMissingPackage} from '../app/src/main/assets/note-resources.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app/src/main/assets');

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (entry.isFile() && exts.includes(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

// ============================================================================
// (1) Surgical Removal of Cross-Note / Cross-Vault Shared LaTeX & Shared Defaults
// ============================================================================

test('Task (1): shared-latex and compiled-preamble modules are completely removed and unreferenced', () => {
  for (const removed of [
    'shared-latex.mjs',
    'shared-latex-core.mjs',
    'compiled-preamble.mjs',
    'compiled-preamble-editor.mjs',
  ]) {
    assert.equal(
      fs.existsSync(path.join(ASSETS, removed)),
      false,
      `Expected obsolete module ${removed} to be removed`
    );
  }

  const prodCodeFiles = [
    ...walkFiles(ASSETS, ['.mjs', '.html']),
    ...walkFiles(path.join(ROOT, 'desktop'), ['.cjs']),
  ];
  for (const file of prodCodeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    assert.doesNotMatch(
      content,
      /\.\/shared-latex|compiled-preamble|axiom:shared-latex|\brememberDeclarations\b|\bmergeSharedPreamble\b|\bcompiledPreamble\b/,
      `Unexpected shared-LaTeX or dangling declaration reference in ${rel}`
    );
  }
});

test('Task (1): packages and custom commands stay strictly isolated per note while preserving per-note preambles', () => {
  const store = new VaultStore({
    readVault: () => '',
    vaultInfo: () => ({id: 'v1', token: 'v1', name: 'Test Vault', path: '', legacy: false}),
  });
  assert.equal('sharedLatex' in (store.current || {}), false);
  assert.equal('sharedLatex' in (store.current?.settings || {}), false);

  const syncedPkg = syncPackageNames('Value $\\onlyInNoteA$.', '', 'physics');
  const declA = buildCommandDeclaration({
    kind: 'newcommand',
    name: 'onlyInNoteA',
    arguments: 0,
    replacement: '\\mathbb{A}',
  });
  const withCmdA = changeCommandDefinition(
    {source: syncedPkg.source, preamble: syncedPkg.preamble},
    null,
    declA
  );

  const noteA = {
    id: 'note-a',
    title: 'Note A',
    preamble: withCmdA.preamble,
    source: withCmdA.source,
  };
  const noteB = {
    id: 'note-b',
    title: 'Note B',
    preamble: '',
    source: 'Independent note $x^2 + y^2$.',
  };

  const texA = makeDocument(noteA.source, {title: noteA.title, extraPreamble: noteA.preamble});
  const texB = makeDocument(noteB.source, {title: noteB.title, extraPreamble: noteB.preamble});
  assert.match(texA, /\\usepackage\{physics\}/);
  assert.match(texA, /\\newcommand\{\\onlyInNoteA\}\{\\mathbb\{A\}\}/);
  assert.doesNotMatch(texB, /\\usepackage\{physics\}/);
  assert.doesNotMatch(texB, /onlyInNoteA/);

  assert.deepEqual(explicitPackages(noteA.source, noteA.preamble), ['physics']);
  assert.equal(commandDefinitions(noteA.source, noteA.preamble).length, 1);
  assert.deepEqual(explicitPackages(noteB.source, noteB.preamble), []);
  assert.equal(commandDefinitions(noteB.source, noteB.preamble).length, 0);
});

// ============================================================================
// (2) Path A Open-Source (GNU AGPL-3.0) + Exclusive Trademark Docs, Store Readiness & Zero Forbidden Brand Mentions
// ============================================================================

test('Task (2): package metadata, verifier, LICENSE, TRADEMARKS, BRANDING-LICENSE, CONTRIBUTING, EULA, Privacy Policy, Support, and Store guides establish Path A AGPL-3.0 + Exclusive Trademark licensing', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(pkg.license, 'AGPL-3.0-only');
  assert.equal(lock.packages[''].license, 'AGPL-3.0-only');
  assert.equal(typeof pkg.scripts['build:msstore'], 'string');
  assert.ok(pkg.build.appx && pkg.build.appx.applicationId === 'AxiomaTeX');

  const verifierSrc = fs.readFileSync(path.join(ROOT, 'tools/verify-windows-package.cjs'), 'utf8');
  assert.match(verifierSrc, /metadata\.license!=='AGPL-3\.0-only'/);

  for (const requiredDoc of [
    'LICENSE',
    'TRADEMARKS.md',
    'BRANDING-LICENSE.txt',
    'CONTRIBUTING.md',
    'EULA.md',
    'PRIVACY-POLICY.md',
    'SUPPORT.md',
    'docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md',
    'docs/COMMERCIAL-DISTRIBUTION-GUIDE.md',
    'docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md',
  ]) {
    const full = path.join(ROOT, requiredDoc);
    assert.equal(fs.existsSync(full), true, `Missing required Path A doc: ${requiredDoc}`);
    const text = fs.readFileSync(full, 'utf8');
    assert.ok(text.length > 1000, `Expected ${requiredDoc} to be comprehensive`);
  }

  const licenseText = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.match(licenseText, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(licenseText, /Version 3, 19 November 2007/);

  const eulaText = fs.readFileSync(path.join(ROOT, 'EULA.md'), 'utf8');
  assert.match(eulaText, /Microsoft Store/);
  assert.match(eulaText, /Gumroad/);
  assert.match(eulaText, /GitHub Releases/);

  const noticesText = fs.readFileSync(path.join(ASSETS, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  assert.match(noticesText, /GNU\s+Affero General Public License, version 3\.0 \(AGPL-3\.0-only\)/i);
  assert.match(noticesText, /TRADEMARKS\.md/);

  // Verify Microsoft Store appx tile PNG dimensions
  const expectedTiles = [
    ['StoreLogo.png', 50, 50],
    ['Square44x44Logo.png', 44, 44],
    ['Square150x150Logo.png', 150, 150],
    ['Wide310x150Logo.png', 310, 150],
    ['LargeTile.png', 310, 310],
  ];
  for (const [name, width, height] of expectedTiles) {
    const buf = fs.readFileSync(path.join(ROOT, 'desktop/appx', name));
    assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `Invalid PNG header in ${name}`);
    assert.equal(buf.readUInt32BE(16), width, `${name} width mismatch`);
    assert.equal(buf.readUInt32BE(20), height, `${name} height mismatch`);
  }
});

test('Task (2): zero mentions of the forbidden competitor name across all documentation and code', () => {
  const forbidden = new RegExp('obsi' + 'dian', 'i');
  const rootsToCheck = [
    ...fs.readdirSync(ROOT, {withFileTypes: true})
      .filter(e => e.isFile() && ['.md', '.txt', '.json'].includes(path.extname(e.name).toLowerCase()))
      .map(e => path.join(ROOT, e.name)),
    ...walkFiles(path.join(ROOT, 'docs'), ['.md', '.txt']),
    ...walkFiles(ASSETS, ['.mjs', '.css', '.html', '.txt', '.md']),
    ...walkFiles(path.join(ROOT, 'desktop'), ['.cjs', '.md', '.txt']),
    ...walkFiles(path.join(ROOT, 'tools'), ['.cjs', '.mjs', '.py', '.md']),
  ];
  for (const file of rootsToCheck) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      forbidden.test(content),
      false,
      `Forbidden competitor mention found in ${path.relative(ROOT, file)}`
    );
  }
});

// ============================================================================
// (3) Render Mode Usability, Multi-File / T1 Font Fixes, Diagnostics & Speed
// ============================================================================

test('Task (3): Render multi-file path normalization, root resolution, .cls/.bst package detection, and !pdfTeX diagnostics', async () => {
  assert.equal(normalizeTreeFolderPath('1. Introduction/Sub'), '1. Introduction/Sub');
  assert.equal(normalizeTreeFolderPath('\\2. Methods\\Setup\\'), '2. Methods/Setup');

  const mainNote = {
    id: 'render-main',
    kind: 'render',
    title: 'main.tex',
    source: '\\documentclass{article}\n\\begin{document}\n\\input{1. Introduction/overview}\n\\end{document}\n',
  };
  const subNote = {
    id: 'render-sub',
    kind: 'render',
    title: 'overview.tex',
    renderFolder: '1. Introduction',
    source: '\\section{Overview}\nSubfile content $E=mc^2$.\n',
  };
  const mockStore = {
    current: {
      notes: [mainNote, subNote],
      settings: {},
    },
  };
  assert.equal(resolveRenderRootNote(mockStore, subNote)?.id, 'render-main');
  assert.equal(resolveRenderRootNote(mockStore, mainNote)?.id, 'render-main');

  const rev1 = renderTreeRevision(mockStore);
  subNote.source += '\nUpdated line.';
  const rev2 = renderTreeRevision(mockStore);
  assert.notEqual(rev1, rev2, 'Expected renderTreeRevision to update when sibling subfile source changes');

  const treeResources = buildRenderTreeTexResources(mockStore, 'render-main');
  assert.ok(treeResources.length >= 1);
  assert.equal(makeRenderDocument(mainNote.source), mainNote.source);

  // .cls and .bst providedNames in note-resources.mjs
  const {packageResult} = await prepareNoteResources(['myjournal', 'mybibstyle'], 'lmodern', {
    native: {ensurePackages: async pkgs => ({ok: true, requested: pkgs.map(name => ({name, status: 'downloaded'})), texResources: [], errors: []})},
    providedResources: [
      {path: 'texmf/project/myjournal.cls', base64: 'YQ=='},
      {path: 'texmf/project/mybibstyle.bst', base64: 'Yg=='},
    ],
  });
  assert.ok(packageResult.requested.some(r => r.name === 'myjournal' && r.status === 'bundled'));
  assert.ok(packageResult.requested.some(r => r.name === 'mybibstyle' && r.status === 'bundled'));
  assert.equal(inferMissingPackage("! LaTeX Error: File `IEEEtran.cls' not found."), 'IEEEtran');

  // !pdfTeX error extraction
  const err = compilerError('!pdfTeX error: pdflatex (file ecrm1200): Font ecrm1200 at 600 not found\nl.12 \\maketitle\n');
  assert.match(err.summary, /Font ecrm1200/i);
  assert.equal(err.line, 12);

  // .cls and .bst owner lookup in desktop/tex-archive.cjs + desktop/tex-packages.cjs
  const require = createRequire(import.meta.url);
  const {parseTlpdb} = require('../desktop/tex-archive.cjs');
  const {TexPackageManager, literalPackageDependencies} = require('../desktop/tex-packages.cjs');

  const catalog = parseTlpdb([
    'name ieeetran',
    'revision 1',
    'runfiles size=10',
    ' RELOC/tex/latex/ieeetran/IEEEtran.cls',
    ' RELOC/bibtex/bst/ieeetran/IEEEtran.bst',
    '',
  ].join('\n'));
  assert.equal(catalog.owners.get('IEEEtran.cls'), 'ieeetran');
  assert.equal(catalog.owners.get('IEEEtran.bst'), 'ieeetran');

  const deps = literalPackageDependencies([
    {path: 'texmf/tex/latex/custom/mycls.cls', base64: Buffer.from('\\LoadClass{memoir}\\RequirePackage{etoolbox}').toString('base64')},
  ], ['mycls']);
  assert.deepEqual(new Set(deps), new Set(['memoir', 'etoolbox']));

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'axiom-cls-bst-'));
  try {
    const mgr = new TexPackageManager({
      root: path.join(tmpDir, 'pkg'),
      builtInIndexPath: path.join(ASSETS, 'tex/tex-index.json'),
      fetchImpl: () => { throw new Error('offline'); },
    });
    const statusRes = await mgr.status(['article', 'plain', 'amsmath', 'IEEEtran']);
    assert.equal(statusRes.ok, true);
    assert.deepEqual(
      statusRes.requested.map(x => [x.name, x.status]),
      [['article', 'bundled'], ['plain', 'bundled'], ['amsmath', 'bundled'], ['IEEEtran', 'missing']]
    );
  } finally {
    await fs.promises.rm(tmpDir, {recursive: true, force: true});
  }

  // Lazy engine init, class/bst package detection & renderTreeRevision invalidation in app.mjs + typesetter.mjs
  const appSrc = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  const typesetterSrc = fs.readFileSync(path.join(ASSETS, 'typesetter.mjs'), 'utf8');
  assert.match(appSrc, /documentclass/);
  assert.match(appSrc, /bibliographystyle/);
  assert.match(appSrc, /renderTreeRevision/);
  assert.match(appSrc, /lazyEngine:\s*isRender/);
  assert.match(typesetterSrc, /this\.lazyEngine/);
});

class NodeTeXWorker {
  constructor(url) {
    this.thread = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      {eval: true, workerData: fileURLToPath(url)}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) {
    this.thread.postMessage(data, transfer);
  }
  terminate() {
    this.thread.terminate();
  }
}

test('Task (3): real AxiomTeXEngine WASM PDFLaTeX compiles RENDER_TEMPLATE, T1 fontenc without lmodern (ecrm1200), and spaced multi-file \\input/\\include', async () => {
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const engine = new AxiomTeXEngine({timeoutMs: 20000});
  try {
    // 1. Default RENDER_TEMPLATE
    const resTemplate = await engine.compile(RENDER_TEMPLATE);
    assert.equal(resTemplate.status, 0, `RENDER_TEMPLATE failed:\n${resTemplate.log}`);
    assert.ok(resTemplate.pdf && resTemplate.pdf.length > 1000);

    // 2. T1 fontenc WITHOUT lmodern (tests ecrm1200 Type1 mapping in pdftex.map)
    const t1Tex = [
      '\\documentclass[12pt]{article}',
      '\\usepackage[T1]{fontenc}',
      '\\usepackage[utf8]{inputenc}',
      '\\usepackage{amsmath,amssymb}',
      '\\title{T1 Font Mapping Check}',
      '\\author{AxiomaTeX}',
      '\\begin{document}',
      '\\maketitle',
      '\\section{Introduction}',
      'Testing T1 EC fonts without lmodern: $\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$.',
      '\\end{document}',
    ].join('\n');
    const resT1 = await engine.compile(t1Tex);
    assert.equal(resT1.status, 0, `T1 fontenc without lmodern failed:\n${resT1.log}`);
    assert.ok(resT1.pdf && resT1.pdf.length > 2000);

    // 3. Multi-file Render document with spaced folder \input and nested \include
    const mainMulti = {
      id: 'main-doc',
      kind: 'render',
      title: 'main.tex',
      source: [
        '\\documentclass{article}',
        '\\usepackage[T1]{fontenc}',
        '\\usepackage{amsmath}',
        '\\begin{document}',
        '\\input{1. Introduction/overview}',
        '\\include{chapters/methods}',
        '\\end{document}',
      ].join('\n'),
    };
    const subOverview = {
      id: 'sub-overview',
      kind: 'render',
      title: 'overview.tex',
      renderFolder: '1. Introduction',
      source: '\\section{Overview}\nFrom spaced folder $a^2+b^2=c^2$.\n',
    };
    const subMethods = {
      id: 'sub-methods',
      kind: 'render',
      title: 'methods.tex',
      renderFolder: 'chapters',
      source: '\\section{Methods}\nIncluded subdirectory chapter.\n',
    };
    const texResources = buildRenderTreeTexResources(
      {current: {notes: [mainMulti, subOverview, subMethods], settings: {}}},
      'main-doc'
    );
    const resMulti = await engine.compile(mainMulti.source, {texResources});
    assert.equal(resMulti.status, 0, `Multi-file Render compile failed:\n${resMulti.log}`);
    assert.ok(resMulti.pdf && resMulti.pdf.length > 2000);
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// (4) Consistent Adjacent Button Designs Across All Modes & Themes
// ============================================================================

test('Task (4): adjacent toolbar, header, preamble, clipboard, error, and modal buttons share unified CSS rules', () => {
  const compactCss = fs.readFileSync(path.join(ASSETS, 'compact-ui.css'), 'utf8');
  const polishCss = fs.readFileSync(path.join(ASSETS, 'workspace-polish.css'), 'utf8');
  const toolsCss = fs.readFileSync(path.join(ASSETS, 'editor-tools.css'), 'utf8');
  const langCss = fs.readFileSync(path.join(ASSETS, 'language-tools.css'), 'utf8');
  const beamerCss = fs.readFileSync(path.join(ASSETS, 'beamer-workspace.css'), 'utf8');
  const appearCss = fs.readFileSync(path.join(ASSETS, 'appearance.css'), 'utf8');

  assert.match(compactCss, /\.preamble-tools>details>summary/);
  assert.match(compactCss, /\.command-dialog \.command-save-button/);
  assert.match(polishCss, /\.pane-body \.note-access button/);
  assert.match(polishCss, /\.render-source-tools button/);
  assert.match(polishCss, /\.pane-body \.pdf-layout-footer button:not\(\.apply-layout\)/);
  assert.match(toolsCss, /\.editor-tool-buttons button\[aria-expanded=true\]/);
  assert.match(toolsCss, /\.editor-clipboard-row/);
  assert.doesNotMatch(langCss, /height:\s*auto\s*!important/);
  assert.match(beamerCss, /\.beamer-frame-actions>summary/);
  assert.match(appearCss, /\.render-source-tools button/);
});

// ============================================================================
// (5) PDFLaTeX Pane Initialization Regression Guard (No Dangling Calls in app.mjs)
// ============================================================================

test('Regression guard: createNotePane initializes cleanly to renderer.load() with zero dangling rememberDeclarations calls', () => {
  const appSrc = fs.readFileSync(path.join(ASSETS, 'app.mjs'), 'utf8');
  assert.doesNotMatch(appSrc, /\brememberDeclarations\b/);
  const createNotePaneBody = extractBalancedBlock(appSrc, /export\s+function\s+createNotePane\s*\([\s\S]*?\)/);
  assert.ok(createNotePaneBody, 'Expected balanced createNotePane(...) function body in app.mjs');
  assert.match(createNotePaneBody, /applyReadingSize\s*\(\s*\)\s*;\s*openNote\s*\(\s*activeId\s*\)\s*;[\s\S]*renderer\.load\s*\(\s*\)\.then\s*\(/);
  assert.match(createNotePaneBody, /\breturn\s+api\s*;/);
});
