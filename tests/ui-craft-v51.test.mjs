import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {stripCssComments, findHtmlTags} from './test-helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

test('51.1: ui-craft.css is wired last in index.html, derives purely from existing theme tokens, and never overwrites base palettes', () => {
  const html = readAsset('index.html');
  const craftCss = readAsset('ui-craft.css');

  const hoverIdx = html.indexOf('toolbar-hover-menus.css');
  const craftIdx = html.indexOf('ui-craft.css');
  assert.ok(hoverIdx > 0 && craftIdx > hoverIdx, 'ui-craft.css must load immediately after toolbar-hover-menus.css');

  // Must define reusable craft tokens for both light and dark schemes
  for (const token of [
    '--craft-r-sm:', '--craft-r-md:', '--craft-r-lg:', '--craft-r-xl:', '--craft-r-2xl:',
    '--craft-hairline:', '--craft-border:', '--craft-border-hover:', '--craft-border-active:',
    '--craft-surface-recessed:', '--craft-surface-bar:', '--craft-ghost-ink:', '--craft-accent-ink:', '--craft-chevron:',
    '--craft-hover-wash:', '--craft-hover-accent:', '--craft-active-accent:',
    '--craft-shadow-xs:', '--craft-shadow-paper:', '--craft-shadow-float:', '--craft-shadow-modal:',
    '--craft-backdrop:', '--craft-focus-ring:', '--craft-scroll-thumb:', '--craft-ease:', '--craft-fast:',
  ]) {
    assert.ok(craftCss.includes(token), `ui-craft.css must define ${token}`);
  }
  assert.match(craftCss, /:root\[data-color-scheme="dark"\]\s*\{/, 'dark-mode craft token overrides must exist');

  // Guardrail #2: NEVER redefine base theme tokens or leak hardcoded hex colors in ui-craft.css declarations
  const craftNoComments = stripCssComments(craftCss);
  const forbiddenBaseDefs = /--(?:bg|paper|ink|muted|line|teal|appearance-toolbar|appearance-graph|appearance-accent-ink|button-ink|live-ink|syntax-[a-z]+)\s*:/;
  assert.doesNotMatch(craftNoComments, forbiddenBaseDefs, 'ui-craft.css must never overwrite base theme or syntax highlight tokens');
  assert.doesNotMatch(craftNoComments, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css must contain zero hardcoded hex colors');
});

test('51.2: Zero transition: all across all stylesheets, reduced-motion fallback present, and blunt brightness filters removed', () => {
  const html = readAsset('index.html');
  const cssFiles = fs.readdirSync(ASSETS).filter(f => f.endsWith('.css'));
  const cssSet = new Set(cssFiles);
  const linkedCss = findHtmlTags(html, 'link', attrs => attrs.get('rel') === 'stylesheet' && Boolean(attrs.get('href')))
    .map(t => path.posix.basename(t.attrs.get('href').split('?')[0]));
  assert.ok(linkedCss.length >= 10, `expected linked stylesheets in index.html, found ${linkedCss.length}`);
  for (const required of new Set([...linkedCss, 'ui-craft.css', 'style.css', 'workspace.css', 'appearance.css'])) {
    assert.ok(cssSet.has(required), `expected stylesheet ${required} to exist and be scanned`);
  }

  for (const file of cssFiles) {
    const cssNoComments = stripCssComments(readAsset(file));
    assert.doesNotMatch(cssNoComments, /transition\s*:[^;{}]*\ball\b/i, `${file} must never use transition: all`);
  }

  const craftCss = readAsset('ui-craft.css');
  assert.match(craftCss, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/, 'prefers-reduced-motion fallback required');
  assert.match(craftCss, /button:hover\s*\{\s*filter:\s*none;/, 'global blunt brightness filter must be neutralized');
  assert.doesNotMatch(readAsset('toolbar-hover-menus.css'), /filter\s*:\s*brightness/);
  assert.doesNotMatch(readAsset('drawing-panel.css'), /filter\s*:\s*brightness/);
  assert.doesNotMatch(readAsset('render-file-tree.css'), /filter\s*:\s*brightness/);
});

test('51.3: Concentric radii, 2-layer shadows, pill scrollbars, tabular-nums, and zero horizontal active font-weight shifts', () => {
  const craftCss = readAsset('ui-craft.css');
  const appearanceCss = readAsset('appearance.css');
  const drawingCss = readAsset('drawing-panel.css');
  const beamerCss = readAsset('beamer-workspace.css');
  const localImgCss = readAsset('local-image-viewer.css');
  const hoverCss = readAsset('toolbar-hover-menus.css');

  // Pill scrollbars & preserved hidden scrollbar on .shortcut-primary
  assert.match(craftCss, /\*::-webkit-scrollbar-thumb\s*\{[^}]*border-radius:\s*999px/);
  assert.match(craftCss, /\*::-webkit-scrollbar-button\s*\{[^}]*display:\s*none/);
  assert.match(craftCss, /\.shortcut-primary\s*\{\s*scrollbar-width:\s*none\s*!important;/);
  assert.doesNotMatch(appearanceCss, /scrollbar-color:var\(--line\)/, 'hardcoded scrollbar-color must not disable pill scrollbars');

  // Dynamic numeric stability
  for (const sel of ['.editor-position', '[data-id="word-count"]', '.backlink-count', '.zoom-reset', '.graph-footer', '.ap-contrast', '.local-pdf-status', '.local-image-status']) {
    assert.ok(craftCss.includes(sel), `ui-craft.css tabular-nums group must include ${sel}`);
  }
  assert.match(craftCss, /font-variant-numeric:\s*tabular-nums/);

  // Zero horizontal active font-weight shift hazards
  assert.doesNotMatch(appearanceCss, /\.ap-tabs button\[aria-selected=true\]\{[^}]*font-weight:\s*(600|700|bold)/);
  assert.doesNotMatch(drawingCss, /\.dp-footer-toggle\.dp-active-toggle\{[^}]*font-weight:\s*(600|700|bold)/);
  assert.doesNotMatch(drawingCss, /\.dp-flyout-item\[aria-pressed=true\]\{[^}]*font-weight:\s*(600|700|bold)/);
  assert.doesNotMatch(drawingCss, /\.dp-plotter-tabs button\[aria-selected=true\]\{[^}]*font-weight:\s*(600|700|bold)/);
  assert.doesNotMatch(localImgCss, /\.local-image-toolbar button\[aria-pressed="true"\]\{[^}]*font-weight:\s*(600|700|bold)/);

  // Concentric popover & menu pairings
  assert.match(hoverCss, /\.axiom-note-popover\s*\{[^}]*padding:\s*4px;/);
  assert.match(hoverCss, /\.axiom-note-popover \.note-access button\s*\{[^}]*calc\(var\(--craft-r-lg,\s*10px\)\s*-\s*4px\)/);
  assert.match(craftCss, /\.vault-context-menu\s*\{[^}]*padding:\s*4px;[^}]*border-radius:\s*var\(--craft-r-lg\)/);
  assert.match(craftCss, /\.pane-options > div\s*\{[^}]*padding:\s*4px;[^}]*border-radius:\s*var\(--craft-r-lg\)/);
  assert.match(beamerCss, /\.beamer-frame-actions>div\{[^}]*padding:4px;[^}]*border-radius:var\(--craft-r-lg,10px\)/);
  assert.match(appearanceCss, /\.ap-reading-card\{[^}]*padding:8px;[^}]*border-radius:var\(--craft-r-xl,12px\)/);
  assert.match(appearanceCss, /\.ap-reading-sample\{[^}]*border-radius:var\(--craft-r-xs,4px\)/);
});

test('51.4: Custom theme border declarations consume translucent hairline tokens without altering base palette colors', () => {
  const appearanceCss = readAsset('appearance.css');
  assert.match(appearanceCss, /:root\[data-theme-colors="custom"\] :is\(\.button,\.icon-button,[^{]+\{background:var\(--appearance-toolbar\);color:var\(--ink\);border-color:var\(--craft-border,var\(--line\)\)\}/);
  assert.match(appearanceCss, /:root\[data-theme-colors="custom"\] :is\(\.workspace-pane-toolbar,\.formula-tools,[^{]+\{background:var\(--appearance-toolbar\);border-color:var\(--craft-hairline,var\(--line\)\)\}/);
  assert.match(appearanceCss, /:root\[data-theme-colors="custom"\] \.workspace-pane\.active-pane\{border-color:var\(--craft-border-active,var\(--teal\)\)\}/);
});
