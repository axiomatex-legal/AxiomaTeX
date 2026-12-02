import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  DEFAULT_APPEARANCE,
  APPEARANCE_PRESETS,
  applyAppearance,
  syncNativeTitleBarOverlay,
} from '../app/src/main/assets/appearance.mjs';
import { mixHex } from '../app/src/main/assets/appearance-colors.mjs';
import { createPDFSync } from '../app/src/main/assets/pdf-sync.mjs';
import { createPDFHighlighter } from '../app/src/main/assets/pdf-highlights.mjs';
import { stripCssComments, extractBalancedBlock } from './test-helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

test('5C-1: ui-craft.css eliminates the (0,12,1) chained :not() bomb while preserving zero hex, zero base defs, zero transition:all, and 4-tier CTA/close cascade', () => {
  const craftCss = readAsset('ui-craft.css');
  const craftNoComments = stripCssComments(craftCss);

  // Strict guardrails preserved across all CSS declarations
  assert.doesNotMatch(craftNoComments, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css must contain zero hardcoded hex colors');
  const forbiddenBaseDefs = /--(?:bg|paper|ink|muted|line|teal|appearance-toolbar|appearance-graph|appearance-accent-ink|button-ink|live-ink|syntax-[a-z]+)\s*:/;
  assert.doesNotMatch(craftNoComments, forbiddenBaseDefs, 'ui-craft.css must never redefine base theme tokens');
  for (const file of fs.readdirSync(ASSETS).filter(f => f.endsWith('.css'))) {
    const noComments = stripCssComments(readAsset(file));
    assert.doesNotMatch(noComments, /transition\s*:[^;{}]*\ball\b/i, `${file} must never use transition: all`);
  }

  // No 11-chained :not() bomb anywhere in ui-craft.css
  assert.doesNotMatch(
    craftCss,
    /button(?::not\([^)]+\)){4,}/,
    'ui-craft.css must not chain 4+ :not() pseudo-classes on button fallbacks',
  );

  // Dead typo .language-panel removed; blanket containers narrowed cleanly
  assert.doesNotMatch(craftCss, /\.language-panel\b/, 'dead .language-panel typo must be removed');
  assert.match(craftCss, /\.beamer-preview:not\(\.presenting\)\s+\.beamer-slide-settings/);
  assert.match(craftCss, /\.ag-focus-bar/);
  assert.match(craftCss, /\.pdf-highlights-controls[\s\S]*button:active:not\(:where\(/);

  // Tier 1 :not(:where(...)) protects primary/active/dark/close buttons
  for (const protectedSel of [
    '.ap-done', '.primary', '.callout-save', '.nh-primary', '.danger-button',
    '.ap-close', '.iw-close', '.lw-close', '[data-close]', '[data-vault-close]',
    '[data-replay="apply"]', '[data-notation="apply"]', '[data-project="save"]',
    '[type="submit"]', '[aria-pressed="true"]', '[aria-selected="true"]',
    '.embed-picker-bar button', '.font-download-form > button',
  ]) {
    assert.ok(craftCss.includes(protectedSel), `Tier 1 fallback exclusion must protect ${protectedSel}`);
  }

  // Tier 2 secondary modal/dialog button hover/active over custom theme toolbar fill
  assert.match(craftCss, /html:root body :where\(\.modal,\s*dialog,\s*\.packages-panel\)\s*:is\(\.button,\s*\.iw-button\):hover:not\(:where\(/);
  assert.match(craftCss, /html:root body :where\(\.modal,\s*dialog,\s*\.packages-panel\)\s*:is\(\.button,\s*\.iw-button\):active:not\(:where\(/);

  // Tier 3 expanded primary CTAs + theme-derived danger hover/active + minimized-panes active
  assert.match(craftCss, /html:root body :where\([\s\S]*?\.callout-save[\s\S]*?\[data-replay="apply"\][\s\S]*?\.nh-primary[\s\S]*?\[data-project="save"\][\s\S]*?\):hover:not\(:disabled\)/);
  assert.match(craftCss, /html:root body \.modal \.button\.danger-button:hover:not\(:disabled\)\s*\{[^}]*var\(--error-ink/);
  assert.match(craftCss, /html:root body \.minimized-panes button:active:not\(:disabled\)/);

  // Tier 4 elevated close buttons guard non-close Beamer header tool buttons
  assert.match(craftCss, /\.modal-heading button:not\(\.beamer-source-tool-button\)/);
  assert.match(craftCss, /html:root body :is\([\s\S]*?\[data-close\],[\s\S]*?\[data-vault-close\][\s\S]*?\):hover/);
});

test('5C-2: appearance.css drops custom-theme specificity clashes, restores Note/Layout/Pane-Options/Danger/ImageWorkflow/Graph/MathPreview rules, and keeps v51 & v34 regex gates', () => {
  const appearCss = readAsset('appearance.css');
  const craftCss = readAsset('ui-craft.css');

  // Preserve ui-craft-v51.test.mjs:93 and improvements-v34.test.mjs:418 verbatim
  assert.match(
    appearCss,
    /:root\[data-theme-colors="custom"\] :is\(\.button,\.icon-button,[^{]+\{background:var\(--appearance-toolbar\);color:var\(--ink\);border-color:var\(--craft-border,var\(--line\)\)\}/,
  );
  assert.match(appearCss, /\.render-source-tools button/);

  // Line 18 lowers compound selectors via :where() and excludes Note popover & pane-options rows
  assert.match(appearCss, /:root\[data-theme-colors="custom"\] :is\(\.button,\.icon-button,:where\(/);
  assert.match(appearCss, /\.workspace-pane-toolbar button:not\(\.pane-drag-handle\):not\(\.pane-options > div button\)/);
  assert.match(appearCss, /\.pane-body \.note-access:not\(\.axiom-note-popover \*\) button/);

  // Line 20 & 21 protect pane-options rows and Note popover focus color
  assert.doesNotMatch(appearCss, /\.pane-options>div button/);
  assert.match(appearCss, /\.note-access:not\(\.axiom-note-popover \*\) button/);

  // ui-craft.css elevates .pane-options > div button above workspace-pane-toolbar ghost rule
  assert.match(
    craftCss,
    /html:root body \.modular-workspace \.workspace-pane \.workspace-pane-toolbar \.pane-options > div button\s*\{[^}]*justify-content:\s*flex-start;/,
  );
  assert.match(
    craftCss,
    /html:root body \.modular-workspace \.workspace-pane \.workspace-pane-toolbar \.pane-options > div button:hover:not\(:disabled\)/,
  );

  // Primary CTA hover/active + download-name-modal + danger button custom rules
  assert.match(appearCss, /\[data-id="download-name-modal"\] \.button\.primary\)\{background:var\(--teal\)/);
  assert.match(appearCss, /\[data-id="download-name-modal"\] \.button\.primary\):hover:not\(:disabled\)/);
  assert.match(appearCss, /:root\[data-theme-colors="custom"\] \.button\.danger-button\{[^}]*var\(--error-ink/);
  assert.match(appearCss, /:root\[data-theme-colors="custom"\] \.button\.danger-button:hover:not\(:disabled\)/);

  // Option 1A: Image/Link workflow self-clobber & error status guards
  assert.doesNotMatch(appearCss, /:root\[data-theme-colors="custom"\][^\n]*\.(?:lw-close|iw-close)/);
  assert.match(appearCss, /\.image-workflow-dialog \.iw-button:not\(\.iw-primary\)/);
  assert.match(appearCss, /\.image-workflow-dialog \.iw-status:not\(\[data-error=true\]\)/);
  assert.match(appearCss, /:root\[data-theme-colors="custom"\] \.image-workflow-dialog \.iw-primary:hover:not\(:disabled\)/);

  // Graph node nth-of-type(3n) preserves exact (0,6,0) and distinct .ag-annotation / .ag-pdf BEFORE .is-missing / .is-active
  const idxNth = appearCss.indexOf('.ag-node:nth-of-type(3n):where(:not(.ag-annotation):not(.ag-pdf)) .ag-core');
  const idxAnnot = appearCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.ag-annotation .ag-core');
  const idxPdf = appearCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.ag-pdf .ag-core');
  const idxMissing = appearCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.is-missing .ag-core');
  const idxActive = appearCss.indexOf(':root[data-theme-colors="custom"] .axiom-graph .ag-node.is-active .ag-core');
  assert.ok(idxNth > 0 && idxAnnot > idxNth && idxPdf > idxAnnot && idxMissing > idxPdf && idxActive > idxMissing);

  // Dark-mode low-contrast [data-dp=math-preview] override removed
  assert.doesNotMatch(appearCss, /\[data-dp=math-preview\]/);
});

test('5C-3a..3c: Colors active pill, open craft-select hover preservation, and live .equation-edit-preview styling', () => {
  const craftCss = readAsset('ui-craft.css');
  const selectCss = readAsset('craft-select.css');

  // 5C-3a: Formatting bar Colors [aria-pressed="true"] + hover guard
  assert.match(
    craftCss,
    /\.formula-tools :is\(button,\s*\.latex-extra-tools > summary\):hover:not\(:disabled\):not\(:where\(\[aria-expanded="true"\],\s*\[aria-pressed="true"\]\)\)/,
  );
  assert.match(craftCss, /\.formula-tools button\[aria-pressed="true"\]\s*\{/);

  // 5C-3b: Open .cs-trigger hover protected in BOTH ui-craft.css (via :where keeping (0,6,2)) and craft-select.css
  assert.match(
    craftCss,
    /\.workspace-pane-toolbar :where\(button:not\(\.pane-drag-handle\):not\(\[aria-expanded="true"\]\),\s*select,\s*\.pane-options > summary\):hover:not\(:disabled\)/,
  );
  assert.match(
    selectCss,
    /\.cs-trigger:hover:not\(:disabled\):not\(\[aria-expanded="true"\]\)/,
  );
  assert.doesNotMatch(selectCss.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-fA-F]{3,8}\b/);

  // 5C-3c: Dead .equation-preview replaced with live .equation-edit-preview
  assert.doesNotMatch(craftCss, /\.equation-preview\s*\{/);
  assert.match(craftCss, /\.equation-edit-preview\s*\{[^}]*border-color:\s*var\(--craft-border\);[^}]*box-shadow:\s*var\(--craft-shadow-float\);/);
});

test('5C-3d & 5C-3e: Unified monotonic z-index stack, workspace-pane modal SC lifts (never toasts), and Focus Mode menu auto-hide', () => {
  const eqCss = readAsset('equation-preview.css');
  const craftCss = readAsset('ui-craft.css');
  const hoverCss = readAsset('toolbar-hover-menus.css');
  const wsCss = readAsset('workspace.css');
  const beamerCss = readAsset('beamer-workspace.css');
  const wsJs = readAsset('workspace.mjs');

  const eqZ = Number(eqCss.match(/\.equation-edit-preview\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const focusStripZ = Number(craftCss.match(/body\[data-focus-mode="true"\]::before\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const focusEdgeZ = Number(hoverCss.match(/body\[data-focus-mode="true"\] \.focus-edge-trigger\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const focusTopbarZ = Number(hoverCss.match(/body\[data-focus-mode="true"\] \.topbar\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const layoutMenuZ = Number(wsCss.match(/\.workspace-menu\{[^}]*z-index:(\d+)/)?.[1]);
  const popoverZ = Number(hoverCss.match(/\.axiom-popover-card\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const backlinkPopoverZ = Number(hoverCss.match(/\.backlink-results\.backlink-results-popover\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  const modalZ = Number(wsCss.match(/\.modal-backdrop\{z-index:(\d+)\}/)?.[1]);
  const beamerModalZ = Number(beamerCss.match(/\.beamer-modal\{[^}]*z-index:(\d+)/)?.[1]);
  const presentZ = Number(beamerCss.match(/\.presentation-window\{[^}]*z-index:(\d+)/)?.[1]);
  const toastZ = Number(wsCss.match(/#workspace-toast,\.pane-body \.toast\{z-index:(\d+)\}/)?.[1]);

  const zValues = [eqZ, focusStripZ, focusEdgeZ, focusTopbarZ, layoutMenuZ, popoverZ, backlinkPopoverZ, modalZ, beamerModalZ, presentZ, toastZ];
  assert.ok(zValues.every(z => Number.isInteger(z) && z > 0), `All 11 z-index layers must be positive integers: ${JSON.stringify(zValues)}`);
  assert.equal(popoverZ, backlinkPopoverZ, 'Popover and backlink popover layers must share the same z-index tier');
  assert.ok(eqZ < focusStripZ && focusStripZ < focusEdgeZ && focusEdgeZ < focusTopbarZ && focusTopbarZ < layoutMenuZ);
  assert.ok(layoutMenuZ < popoverZ && popoverZ < modalZ && modalZ < beamerModalZ && beamerModalZ < presentZ && presentZ < toastZ);

  // Option 1A: .workspace-pane stacking-context lifts match modal/presentation tiers (never .toast)
  const paneModalLiftZ = Number(wsCss.match(/\.workspace-pane:not\(\[hidden\]\):has\(\.modal-backdrop:not\(\[hidden\]\)\)\s*\{\s*z-index:\s*(\d+)/)?.[1]);
  const paneBeamerLiftZ = Number(wsCss.match(/\.workspace-pane:not\(\[hidden\]\):has\(\.modal-backdrop\.beamer-modal:not\(\[hidden\]\)\)\s*\{\s*z-index:\s*(\d+)/)?.[1]);
  const panePresentLiftZ = Number(wsCss.match(/\.workspace-pane:not\(\[hidden\]\):has\(\.beamer-preview\.presentation-window\)\s*\{\s*z-index:\s*(\d+)/)?.[1]);
  assert.equal(paneModalLiftZ, modalZ, '.workspace-pane modal lift must match .modal-backdrop z-index');
  assert.equal(paneBeamerLiftZ, beamerModalZ, '.workspace-pane Beamer modal lift must match .beamer-modal z-index');
  assert.equal(panePresentLiftZ, presentZ, '.workspace-pane presentation lift must match .presentation-window z-index');
  assert.doesNotMatch(wsCss, /\.workspace-pane[^{]*:has\([^)]*\.toast/);

  // Option 1A: closeWorkspaceModals schedules Focus Mode topbar hide with zero TDZ
  const focusDeclMatch = wsJs.match(/(?:let|const|var)\s+[^;\n]*\bfocusMode\b/);
  const closeModalsMatch = wsJs.match(/function\s+closeWorkspaceModals\s*\([^)]*\)/);
  assert.ok(focusDeclMatch && closeModalsMatch && closeModalsMatch.index > focusDeclMatch.index, 'focusMode must be declared before closeWorkspaceModals');
  const closeModalsBody = extractBalancedBlock(wsJs, /function\s+closeWorkspaceModals\s*\([^)]*\)/);
  assert.ok(closeModalsBody, 'Expected balanced closeWorkspaceModals() function body');
  assert.match(closeModalsBody, /if\s*\(\s*focusMode\s*\)\s*(?:\{\s*)?scheduleHideFocusTopbar\s*\(\s*\)/);
});

test('5C-3f: syncNativeTitleBarOverlay & beamer-preview.mjs keep Windows titlebar overlay dark during .presentation-window and cleanly restore theme colors', () => {
  const calls = [];
  const mockNative = {
    hasTitleBarOverlay: () => true,
    setTitleBarOverlay: payload => { calls.push(payload); return Promise.resolve({ ok: true }); },
  };

  // Live DOM-like mock supporting multiple Beamer panes and hidden/cached ancestors
  const presentations = [];
  const doc = {
    querySelectorAll(sel) {
      return sel === '.beamer-preview.presentation-window' ? presentations.filter(p => p.presenting) : [];
    },
  };
  const root = { dataset: {}, style: { setProperty() {} }, ownerDocument: doc };

  // 1. Default Mauve theme at rest
  applyAppearance(DEFAULT_APPEARANCE, { root, native: mockNative });
  assert.deepEqual(calls.at(-1), { color: '#f6f5f6', symbolColor: '#2a212c', height: 36 });

  // 2. Entering .presentation-window on custom (Mauve) switches overlay to dark theater #0c090c
  const paneA = { presenting: true, hidden: false, closest(sel) { return this.hidden && sel.includes('[hidden]') ? {} : null; } };
  presentations.push(paneA);
  assert.equal(syncNativeTitleBarOverlay({ root, native: mockNative }), true);
  assert.deepEqual(calls.at(-1), { color: '#0c090c', symbolColor: '#e7e4e7', height: 36 });

  // 3. Switching theme to Classic Default 1 while presenting updates theater palette to #101513
  applyAppearance(APPEARANCE_PRESETS.default, { root, native: mockNative });
  assert.deepEqual(calls.at(-1), { color: '#101513', symbolColor: '#dbe5e0', height: 36 });

  // 4. Two simultaneous presenting panes: exiting one keeps dark overlay until both exit
  const paneB = { presenting: true, hidden: false, closest(sel) { return this.hidden && sel.includes('.workspace-cached-pane') ? {} : null; } };
  presentations.push(paneB);
  paneA.presenting = false;
  syncNativeTitleBarOverlay({ root, native: mockNative });
  assert.deepEqual(calls.at(-1), { color: '#101513', symbolColor: '#dbe5e0', height: 36 });

  // 5. Hiding second pane (e.g. workspace mode switch -> .workspace-cached-pane) immediately restores Classic Default 1 overlay
  paneB.hidden = true;
  syncNativeTitleBarOverlay({ root, native: mockNative });
  assert.deepEqual(calls.at(-1), {
    color: mixHex(APPEARANCE_PRESETS.default.colors.surface, APPEARANCE_PRESETS.default.colors.background, 0.42),
    symbolColor: APPEARANCE_PRESETS.default.colors.text,
    height: 36,
  });

  // 6. Verify beamer-preview.mjs wires syncNativeTitleBarOverlay across enter, exit, hide, and destroy (preserving v44 & v57 contracts)
  const previewSrc = readAsset('beamer-preview.mjs');
  assert.match(previewSrc, /import\s*\{\s*syncNativeTitleBarOverlay\s*\}\s*from\s*['"]\.\/appearance\.mjs['"];?/);
  assert.match(previewSrc, /section\.classList\.add\(\s*['"]presentation-window['"]\s*\)\s*;\s*syncOverlay\(\s*\)/);
  const exitBody = extractBalancedBlock(previewSrc, /async\s+function\s+exitPresentation\s*\([^)]*\)/);
  const setVisBody = extractBalancedBlock(previewSrc, /\bsetVisible\s*\([^)]*\)/);
  const destroyBody = extractBalancedBlock(previewSrc, /\bdestroy\s*\(\s*options\s*\)/);
  assert.ok(exitBody && /syncOverlay\s*\(\s*\)/.test(exitBody), 'exitPresentation() must invoke syncOverlay()');
  assert.ok(setVisBody && /syncOverlay\s*\(\s*\)/.test(setVisBody), 'setVisible() must invoke syncOverlay()');
  assert.ok(destroyBody, 'Expected balanced destroy(options) method in beamer-preview.mjs');
  const idxRehearsalDestroy = destroyBody.search(/rehearsal\.destroy\s*\(\s*options\s*\)/);
  const idxSectionRemove = destroyBody.search(/section\.remove\s*\(\s*\)/);
  const idxDestroySync = destroyBody.search(/syncOverlay\s*\(\s*\)/);
  assert.ok(idxRehearsalDestroy >= 0 && idxSectionRemove > idxRehearsalDestroy && idxDestroySync > idxSectionRemove,
    'destroy(options) must run rehearsal.destroy(options), then section.remove(), then syncOverlay()');
});

test('5C-3g..3i: PDF dark paper token, responsive Live padding restoration, and runtime link deduplication for pdf-highlights & pdf-sync', () => {
  const pdfNavCss = readAsset('pdf-navigation.css');
  const liveCss = readAsset('live-layout.css');

  // 5C-3g: PDF page background follows --pdf-paper with #fff fallback
  assert.match(pdfNavCss, /\.pdf-preview \.pdf-page\{[^}]*background:var\(--pdf-paper,#fff\);/);
  assert.doesNotMatch(pdfNavCss, /\.pdf-preview \.pdf-page\{[^}]*background:#fff;/);

  // 5C-3h: live-layout.css stops clobbering workspace-polish.css responsive padding while preserving typography & hanging indent
  assert.match(liveCss, /\.pane-body \.live-editor,\.live-editor\{line-height:1\.65;text-rendering:optimizeLegibility\}/);
  assert.doesNotMatch(liveCss, /padding-top:\s*20px|padding-bottom:\s*64px|padding-right:\s*18px/);
  assert.match(liveCss, /\.live-editor \.live-indent-line/);

  // 5C-3i: Runtime test of createPDFSync & createPDFHighlighter link dedupe vs standalone fallback
  function makeMockDoc(existingHrefs = []) {
    const appendedLinks = [];
    const makeEl = tag => ({
      tagName: tag.toUpperCase(),
      dataset: {},
      className: '',
      style: {},
      children: [],
      setAttribute() {},
      addEventListener() {},
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      remove() {},
      querySelectorAll() { return []; },
    });
    const doc = {
      head: { append(node) { appendedLinks.push(node); } },
      querySelector(sel) {
        for (const href of existingHrefs) {
          const m = sel.match(/href\$="([^"]+)"/);
          if (m && href.endsWith(m[1])) return { href };
        }
        return null;
      },
      createElement: makeEl,
      addEventListener() {},
      getSelection() { return null; },
    };
    return { doc, appendedLinks, makeEl };
  }

  // Case A: Static index.html <link> already present -> 0 duplicate links injected
  const staticSync = makeMockDoc(['pdf-sync.css']);
  const syncA = createPDFSync({
    container: { ownerDocument: staticSync.doc, addEventListener() {} },
    getSource: () => '',
  });
  assert.equal(staticSync.appendedLinks.length, 0, 'createPDFSync must not duplicate static pdf-sync.css link');
  syncA.destroy();

  // Case B: Standalone DOM without static <link> -> fallback injects link cleanly
  const standaloneSync = makeMockDoc([]);
  const syncB = createPDFSync({
    container: { ownerDocument: standaloneSync.doc, addEventListener() {} },
    getSource: () => '',
  });
  assert.equal(standaloneSync.appendedLinks.length, 1, 'createPDFSync must inject pdf-sync.css when absent');
  assert.equal(standaloneSync.appendedLinks[0].dataset.pdfSync, 'true');
  syncB.destroy();

  // Case C & D: createPDFHighlighter (uses globalThis.document)
  const prevDoc = globalThis.document;
  try {
    const staticHl = makeMockDoc(['pdf-highlights.css']);
    globalThis.document = staticHl.doc;
    const hlA = createPDFHighlighter({
      container: staticHl.makeEl('div'),
      toolbar: staticHl.makeEl('div'),
      getState: () => ({ id: 'n1', source: '', highlights: [] }),
    });
    assert.equal(staticHl.appendedLinks.length, 0, 'createPDFHighlighter must not duplicate static pdf-highlights.css link');
    hlA.destroy();

    const standaloneHl = makeMockDoc([]);
    globalThis.document = standaloneHl.doc;
    const hlB = createPDFHighlighter({
      container: standaloneHl.makeEl('div'),
      toolbar: standaloneHl.makeEl('div'),
      getState: () => ({ id: 'n1', source: '', highlights: [] }),
    });
    assert.equal(standaloneHl.appendedLinks.length, 1, 'createPDFHighlighter must inject pdf-highlights.css when absent');
    assert.equal(standaloneHl.appendedLinks[0].dataset.pdfHighlights, 'true');
    hlB.destroy();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
