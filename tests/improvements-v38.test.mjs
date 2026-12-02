import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  commandDefinitions,
  validateCommandDeclaration,
  buildCommandDeclaration,
  changeCommandDefinition,
} from '../app/src/main/assets/custom-commands.mjs';
import { collectCommandUsage } from '../app/src/main/assets/editor-tools.mjs';
import {
  normalizePDFTitleSize,
  normalizePDFSettings,
  validatePDFSettings,
  layoutSignature,
  makeNoteDocument,
} from '../app/src/main/assets/layout.mjs';
import { resolveDocumentIdentity } from '../app/src/main/assets/document-identity.mjs';

const require = createRequire(import.meta.url);
const { VaultStore } = require('../desktop/vault-store.cjs');

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

test('Task (3): buildCommandDeclaration supports + Math operator (\\DeclareMathOperator and \\DeclareMathOperator*) and integrates with predictive completion', () => {
  // Standard math operator
  assert.equal(
    buildCommandDeclaration({ kind: 'DeclareMathOperator', name: '\\Spec', replacement: 'Spec' }),
    '\\DeclareMathOperator{\\Spec}{Spec}'
  );
  // Without leading backslash
  assert.equal(
    buildCommandDeclaration({ kind: 'DeclareMathOperator', name: 'Hom', replacement: '\\mathrm{Hom}' }),
    '\\DeclareMathOperator{\\Hom}{\\mathrm{Hom}}'
  );
  // Starred math operator (limits above/below in display style)
  assert.equal(
    buildCommandDeclaration({ kind: 'DeclareMathOperator', name: '\\argmax', replacement: 'arg\\,max', limits: true }),
    '\\DeclareMathOperator*{\\argmax}{arg\\,max}'
  );
  assert.equal(
    buildCommandDeclaration({ kind: 'DeclareMathOperator*', name: 'esssup', replacement: 'ess\\,sup' }),
    '\\DeclareMathOperator*{\\esssup}{ess\\,sup}'
  );

  // Validation errors for invalid operator names or empty text
  assert.throws(
    () => buildCommandDeclaration({ kind: 'DeclareMathOperator', name: 'bad123', replacement: 'bad' }),
    /operator command name made of letters/
  );
  assert.throws(
    () => buildCommandDeclaration({ kind: 'DeclareMathOperator', name: 'Spec', replacement: '   ' }),
    /operator text/
  );

  // Adding to preamble and discovering via commandDefinitions
  const added = changeCommandDefinition(
    { source: '$\\Spec(A) + \\argmax_{x} f(x)$', preamble: '' },
    null,
    buildCommandDeclaration({ kind: 'DeclareMathOperator', name: 'Spec', replacement: 'Spec' })
  );
  const added2 = changeCommandDefinition(
    added,
    null,
    buildCommandDeclaration({ kind: 'DeclareMathOperator', name: 'argmax', replacement: 'arg\\,max', limits: true })
  );
  const defs = commandDefinitions(added2.source, added2.preamble);
  assert.deepEqual(defs.map(d => d.label), ['\\Spec', '\\argmax']);

  // Predictive completion indexing picks up \DeclareMathOperator and \DeclareMathOperator*
  const usage = collectCommandUsage([added2.preamble, added2.source]);
  assert.equal(usage.commands.has('Spec'), true);
  assert.equal(usage.commands.has('argmax'), true);

  // UI wires '+ Math operator' button and 'Add math operator' dialog
  const customCommandsSrc = fs.readFileSync(path.join(ASSETS, 'custom-commands.mjs'), 'utf8');
  assert.match(customCommandsSrc, /button\('\+ Math operator',\s*\(\)=>edit\(null,'DeclareMathOperator'\)\)/);
  assert.match(customCommandsSrc, /kind==='DeclareMathOperator'\?'Add math operator'/);
});

test('Task (2): Users can change the size of the note title in the resulting PDF or remove it completely', () => {
  // Default behavior stays byte-compatible with existing 5-key normalized settings
  const defaultSettings = normalizePDFSettings({});
  assert.equal(Object.hasOwn(defaultSettings, 'titleSize'), false);
  assert.equal(normalizePDFTitleSize(undefined), 'default');
  assert.equal(normalizePDFTitleSize('default'), 'default');

  const defaultDoc = makeNoteDocument('Body text.', { title: 'My Note Title' });
  assert.match(defaultDoc, /\\begin\{center\}\{\\Large\\bfseries My Note Title\}\\end\{center\}/);

  // 1. Removing the title completely (titleSize: 'none')
  const hiddenSettings = normalizePDFSettings({ titleSize: 'none' });
  assert.equal(hiddenSettings.titleSize, 'none');
  assert.equal(validatePDFSettings(hiddenSettings), '');

  const hiddenDocPlain = makeNoteDocument('Body text.', {
    title: 'My Note Title',
    pdfSettings: hiddenSettings,
  });
  assert.equal(hiddenDocPlain.includes('My Note Title'), false, 'Plain note document must omit title when titleSize is none');

  const noteWithHiddenTitle = {
    id: 'n1',
    title: 'My Note Title',
    source: 'Body text.',
    pdfSettings: hiddenSettings,
  };
  const hiddenDocWithIdentity = makeNoteDocument(noteWithHiddenTitle.source, {
    title: noteWithHiddenTitle.title,
    pdfSettings: noteWithHiddenTitle.pdfSettings,
    documentIdentity: resolveDocumentIdentity(noteWithHiddenTitle),
  });
  assert.doesNotMatch(
    hiddenDocWithIdentity,
    /\\Large\\bfseries My Note Title|\\selectfont.*My Note Title/,
    'Document with resolved identity must omit rendered title header when titleSize is none'
  );

  // 2. Changing the size of the title in the PDF (e.g. 14 pt)
  const sizedSettings = normalizePDFSettings({ titleSize: 14 });
  assert.equal(sizedSettings.titleSize, 14);
  assert.equal(validatePDFSettings(sizedSettings), '');

  const sizedDocPlain = makeNoteDocument('Body text.', {
    title: 'Sized Title',
    pdfSettings: sizedSettings,
  });
  assert.match(sizedDocPlain, /\\fontsize\{14pt\}\{17\.5pt\}\\selectfont\\bfseries Sized Title/);

  const noteWithSizedTitle = {
    id: 'n2',
    title: 'Sized Title',
    source: 'Body text.',
    pdfSettings: sizedSettings,
  };
  const sizedDocWithIdentity = makeNoteDocument(noteWithSizedTitle.source, {
    title: noteWithSizedTitle.title,
    pdfSettings: noteWithSizedTitle.pdfSettings,
    documentIdentity: resolveDocumentIdentity(noteWithSizedTitle),
  });
  assert.match(sizedDocWithIdentity, /\\fontsize\{14pt\}\{17\.5pt\}\\selectfont\\bfseries\\upshape Sized Title/);

  // Layout signature distinguishes default, custom size, and hidden title
  assert.notEqual(
    layoutSignature({ source: 'Body', pdfSettings: {} }),
    layoutSignature({ source: 'Body', pdfSettings: { titleSize: 'none' } })
  );
  assert.notEqual(
    layoutSignature({ source: 'Body', pdfSettings: { titleSize: 12 } }),
    layoutSignature({ source: 'Body', pdfSettings: { titleSize: 20 } })
  );

  // Invalid titleSize values rejected by validatePDFSettings
  for (const invalid of [4, 7.5, 60, NaN, 'invalid']) {
    assert.match(validatePDFSettings({ ...normalizePDFSettings(), titleSize: invalid }), /note title size/);
  }

  // Standalone .tex files saved in vault on disk also honor titleSize ('none' and numeric)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiomatex-v38-title-'));
  try {
    const store = new VaultStore({ userData: path.join(tmpDir, 'userData') });
    const vaultFolder = path.join(tmpDir, 'Vault');
    fs.mkdirSync(vaultFolder, { recursive: true });
    store.openFolder(vaultFolder);

    const payloadHidden = {
      schemaVersion: 1,
      activeId: 'n1',
      settings: { fontSize: 21, preamble: '' },
      notes: [
        {
          id: 'n1',
          title: 'Hidden Header Note',
          source: 'Only body here.',
          pdfSettings: { paper: 'a5', fontSize: 12, lineSpacing: 1.12, orientation: 'portrait', margins: { top: 12, right: 12, bottom: 12, left: 12 }, titleSize: 'none' },
        },
        {
          id: 'n2',
          title: 'Custom 14pt Note',
          source: 'Custom sized header.',
          pdfSettings: { paper: 'a5', fontSize: 12, lineSpacing: 1.12, orientation: 'portrait', margins: { top: 12, right: 12, bottom: 12, left: 12 }, titleSize: 14 },
        },
      ],
    };
    assert.equal(store.save(JSON.stringify(payloadHidden), store.token), true);
    const texFiles = fs.readdirSync(vaultFolder).filter(f => f.endsWith('.tex'));
    const hiddenTex = fs.readFileSync(path.join(vaultFolder, texFiles.find(f => f.startsWith('Hidden-Header-Note'))), 'utf8');
    const sizedTex = fs.readFileSync(path.join(vaultFolder, texFiles.find(f => f.startsWith('Custom-14pt-Note'))), 'utf8');
    assert.equal(hiddenTex.includes('Hidden Header Note'), false, 'Disk .tex file must omit title when titleSize is none');
    assert.match(sizedTex, /\\fontsize\{14pt\}\{17\.5pt\}\\selectfont\\bfseries Custom 14pt Note/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Task (4): Zoom in/out buttons and Minimize button are visually and structurally differentiated', () => {
  const workspaceMjs = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');
  const polishCss = fs.readFileSync(path.join(ASSETS, 'workspace-polish.css'), 'utf8');

  // Zoom buttons use dedicated zoom-step / zoom-out / zoom-in classes and magnifying glass SVG icons inside a grouped .pane-zoom pill
  assert.match(workspaceMjs, /zoomOut\.className\s*=\s*['"]zoom-step zoom-out['"]/);
  assert.match(workspaceMjs, /zoomIn\.className\s*=\s*['"]zoom-step zoom-in['"]/);
  assert.match(workspaceMjs, /zoom\.setAttribute\(\s*['"]role['"]\s*,\s*['"]group['"]\s*\)\s*;\s*zoom\.setAttribute\(\s*['"]aria-label['"]\s*,\s*['"]Pane zoom['"]\s*\)/);

  // Minimize button uses a distinct minimize-to-bottom-tray icon and tooltip
  assert.match(workspaceMjs, /minimize\.className\s*=\s*['"]pane-minimize['"]\s*;\s*minimize\.title\s*=\s*['"]Minimize this pane to bottom tray['"]/);
  assert.match(workspaceMjs, /<rect x="2\.5" y="11\.8" width="11" height="2" rx="1" fill="currentColor"\/>/);

  // CSS styles .pane-zoom as a segmented pill and .pane-minimize as a separate window control
  assert.match(polishCss, /\.workspace-pane-toolbar \.pane-zoom\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*gap:\s*0;[^}]*border:\s*1px solid var\(--line\);[^}]*border-radius:\s*6px/);
  assert.match(polishCss, /\.workspace-pane-toolbar \.pane-minimize\s*\{[^}]*margin-left:\s*3px;/);
});

test('Task (1): UI adapts naturally to smaller laptop screens in both Electron window bounds and responsive CSS', () => {
  const mainCjs = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const polishCss = fs.readFileSync(path.join(ASSETS, 'workspace-polish.css'), 'utf8');
  const workspaceMjs = fs.readFileSync(path.join(ASSETS, 'workspace.mjs'), 'utf8');

  assert.match(mainCjs, /workAreaSize/);
  assert.match(mainCjs, /minWidth:\s*640,\s*minHeight:\s*460/);
  assert.match(polishCss, /@media\s*\(\s*max-width:\s*1440px\s*\)/);
  assert.match(polishCss, /@media\s*\(\s*max-height:\s*860px\s*\)/);
  assert.match(polishCss, /@container\s*\(\s*max-width:\s*540px\s*\)/);
  assert.match(workspaceMjs, /window\.innerWidth\s*<=\s*1280\s*\?\s*220\s*:\s*280/);
});
