import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import { mixHex } from '../app/src/main/assets/appearance-colors.mjs';
import { DEFAULT_APPEARANCE, APPEARANCE_PRESETS, applyAppearance } from '../app/src/main/assets/appearance.mjs';
import { stripCssComments } from './test-helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = name => fs.readFileSync(path.join(ASSETS, name), 'utf8');

test('55.1 (Guardrails): Batch A preserves zero hex leaks, zero transition: all, zero base token overrides, and 100% control parity', () => {
  const craftCss = readAsset('ui-craft.css');
  const craftNoComments = stripCssComments(craftCss);
  const html = readAsset('index.html');

  // Strict theme preservation in ui-craft.css declarations
  assert.doesNotMatch(craftNoComments, /#[0-9a-fA-F]{3,8}\b/, 'ui-craft.css must contain zero hardcoded hex colors');
  const forbiddenBaseDefs = /--(?:bg|paper|ink|muted|line|teal|appearance-toolbar|appearance-graph|appearance-accent-ink|button-ink|live-ink|syntax-[a-z]+)\s*:/;
  assert.doesNotMatch(craftNoComments, forbiddenBaseDefs, 'ui-craft.css must never overwrite base theme or syntax tokens');

  // Zero transition: all across every stylesheet
  for (const file of fs.readdirSync(ASSETS).filter(f => f.endsWith('.css'))) {
    const noComments = stripCssComments(readAsset(file));
    assert.doesNotMatch(noComments, /transition\s*:[^;{}]*\ball\b/i, `${file} must never use transition: all`);
  }

  // New derived tokens defined in both light and dark schemes
  assert.match(craftCss, /--craft-hairline-faint:\s*color-mix\(in srgb,\s*var\(--ink\)\s*4\.5%,\s*transparent\)/);
  assert.match(craftCss, /--craft-toolbar-divider:\s*color-mix\(in srgb,\s*var\(--ink\)\s*9%,\s*transparent\)/);
  assert.match(craftCss, /:root\[data-color-scheme="dark"\][\s\S]*--craft-hairline-faint:\s*color-mix\(in srgb,\s*var\(--ink\)\s*5\.5%,\s*transparent\)/);
  assert.match(craftCss, /:root\[data-color-scheme="dark"\][\s\S]*--craft-toolbar-divider:\s*color-mix\(in srgb,\s*var\(--ink\)\s*10%,\s*transparent\)/);

  // 100% control parity in index.html
  for (const token of [
    'id="vault-button"', 'id="add-note-pane"', 'id="restore-graph"', 'id="layout-button"',
    'data-id="note-menu-trigger"', 'data-id="latex-menu-trigger"', 'data-id="live-tab"', 'data-id="source-tab"', 'data-id="pdf-tab"',
    'data-id="insert-image"', 'data-id="undo-button"', 'data-id="redo-button"',
    'data-id="compile-status"', 'data-id="editor-position"', 'data-id="word-count"',
  ]) {
    assert.ok(html.includes(token), `index.html must retain ${token}`);
  }
});

test('55.2 (Seam #1): Top chrome stack de-sliced with unified paper header, faint intra-pane hairline, and Beamer presenting isolation', () => {
  const craftCss = readAsset('ui-craft.css');

  // Slimmed topbar and pane toolbar with uniform 24px controls (matching craft-select)
  assert.match(craftCss, /html:root body header\.topbar\s*\{[^}]*border-bottom:\s*1px solid var\(--craft-hairline-subtle\);[^}]*min-height:\s*36px;/);
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane \.workspace-pane-toolbar\s*\{[^}]*border-bottom:\s*1px solid var\(--craft-hairline-faint\);[^}]*min-height:\s*28px;/);

  // De-sliced note-header-row in Live/Source, crisp framing hairline preserved in PDF mode
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane \.pane-body \.note-header-row\s*\{[^}]*border-bottom:\s*1px solid transparent;/);
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane \.pane-body\[data-editor-mode="pdf"\] \.note-header-row\s*\{[^}]*border-bottom-color:\s*var\(--craft-hairline-subtle\);/);

  // Formula tools unified on --paper surface with single subtle content-boundary hairline
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane \.pane-body \.formula-tools\s*\{[^}]*background:\s*var\(--paper\);[^}]*border-bottom:\s*1px solid var\(--craft-hairline-subtle\);/);

  // Beamer presentation theater mode strictly excluded from light-paper toolbar/footer overrides
  assert.match(craftCss, /\.beamer-preview:not\(\.presenting\)\s+\.beamer-preview-toolbar/);
  assert.match(craftCss, /\.beamer-preview:not\(\.presenting\)\s+\.beamer-preview-footer/);
  assert.doesNotMatch(craftCss, /\.workspace-pane\s+\.beamer-preview-toolbar\s*\{/);
});

test('55.3 (Seam #3): Quiet multi-pane inactive chrome receding (150ms), precision tabular-nums footers, compile-error clarity, and slim minimized tray', () => {
  const craftCss = readAsset('ui-craft.css');

  // Multi-pane :has() guard so single-pane workspaces never dim, with hover/focus/open-menu restoration
  assert.match(
    craftCss,
    /html:root body \.modular-workspace:has\(>\s*\.workspace-pane:not\(\[hidden\]\)\s*~\s*\.workspace-pane:not\(\[hidden\]\)\)\s*>\s*\.workspace-pane:not\(\.active-pane\):not\(:hover\):not\(:focus-within\):not\(:has\(details\[open\],\s*\[aria-expanded="true"\]\)\)/
  );
  assert.match(craftCss, /transition:\s*opacity 150ms var\(--craft-ease\);/);
  assert.match(craftCss, /opacity:\s*0\.72;/);

  // Precision footer instrumentation & error visibility
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane \.pane-body \.note-footer\s*\{[^}]*border-top:\s*1px solid var\(--craft-hairline-faint\);[^}]*min-height:\s*22px;/);
  assert.match(craftCss, /\.note-footer \.compile-status\[data-state="error"\]\s*\{[^}]*color:\s*var\(--error-ink\);/);
  for (const sel of ['.note-footer', '.compile-status', '.editor-position', '[data-id="word-count"]', '.backlink-count', '.graph-footer', '.beamer-preview-footer', '.local-pdf-status', '.local-image-status', '.dp-bottom']) {
    assert.ok(craftCss.includes(sel), `tabular-nums selector group must include ${sel}`);
  }

  // Slim anchored minimized tray + custom UI scale safety
  assert.match(craftCss, /html:root body \.minimized-panes\s*\{[^}]*padding:\s*3px 8px;[^}]*min-height:\s*26px;/);
  assert.match(craftCss, /html:root body \.minimized-panes button\s*\{[^}]*min-height:\s*22px;[^}]*height:\s*auto;/);
  assert.match(craftCss, /:root\[data-ui-size="custom"\] body \.minimized-panes button/);
});

test('55.4 (Seam #4): Formatting toolbar clusters separated by uniform 13px vertical hairlines with zero hidden controls and narrow-wrap cleanup', () => {
  const craftCss = readAsset('ui-craft.css');

  // Natural left-to-right flow (no wide-pane chasm before More)
  assert.match(craftCss, /\.formula-tools\.custom-shortcut-toolbar\s*>\s*\.shortcut-toolbar-group\s*\{[^}]*flex:\s*0 1 auto;/);
  assert.match(craftCss, /\.formula-tools \.shortcut-primary\s*\{[^}]*flex:\s*0 1 auto;[^}]*border-right:\s*0;/);
  assert.match(craftCss, /\.formula-tools \.editor-tool-buttons\s*\{[^}]*border-left:\s*0;/);

  // All 5 logical cluster dividers use uniform 13px x 1px --craft-toolbar-divider hairlines
  assert.match(craftCss, /\[data-shortcut-id="textbf"\],\s*\[data-shortcut-id="textit"\]/);
  assert.match(craftCss, /\[data-id="insert-image"\],\s*\[data-id="undo-button"\],\s*\[data-language-open\],\s*\.editor-tool-buttons[\s\S]*height:\s*13px;[\s\S]*background:\s*var\(--craft-toolbar-divider\);/);

  // Narrow-pane @container (max-width: 680px) wraps cleanly and suppresses stray leading hairline on row 2
  assert.match(craftCss, /@container\s*\(max-width:\s*680px\)\s*\{[\s\S]*flex-wrap:\s*wrap;[\s\S]*\[data-id="insert-image"\]::before\s*\{\s*display:\s*none;/);
});

test('55.5 (Seam #5): Tightened outer frame, 8px machined divider with 1px->2px accent hover rail, and concentric anchored sync pill (horizontal & stacked)', () => {
  const craftCss = readAsset('ui-craft.css');

  // Tightened outer margin & crisp single-hairline pane shell (10px concentric with inner viewers)
  assert.match(craftCss, /html:root body \.modular-workspace\s*\{\s*padding:\s*4px 5px 5px;\s*\}/);
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane\s*\{[^}]*border-radius:\s*var\(--craft-r-lg\);/);
  assert.match(craftCss, /html:root body \.modular-workspace \.workspace-pane\.active-pane\s*\{[^}]*border-color:\s*var\(--craft-border-active\);[^}]*box-shadow:\s*none;/);

  // 8px standard divider, 1px resting translucent seam -> 2px accent on hover/resizing
  assert.match(craftCss, /html:root body \.modular-workspace \.pane-divider\s*\{[^}]*width:\s*8px;/);
  assert.match(craftCss, /html:root body \.modular-workspace\.stacked \.pane-divider\s*\{[^}]*height:\s*8px;/);
  assert.match(craftCss, /\.pane-divider\.has-pdf-sync::before\s*\{[^}]*left:\s*50%;[^}]*width:\s*1px;/);
  assert.match(craftCss, /\.pane-divider:hover::before[\s\S]*width:\s*2px;\s*background:\s*var\(--teal\);/);

  // 24px sync divider (0px scrollbar overlap) + dead-center concentric pill (8px / 2px pad / 6px buttons + 2-layer shadow)
  assert.match(craftCss, /html:root body \.modular-workspace \.pane-divider\.has-pdf-sync\s*\{[^}]*width:\s*24px;/);
  assert.match(craftCss, /html:root body \.modular-workspace\.stacked \.pane-divider\.has-pdf-sync\s*\{[^}]*height:\s*24px;/);
  assert.match(craftCss, /\.pane-divider \.pane-sync-controls\s*\{[^}]*left:\s*50%;\s*top:\s*50%;\s*transform:\s*translate\(-50%,\s*-50%\);[^}]*padding:\s*2px;[^}]*border-radius:\s*8px;[^}]*box-shadow:\s*var\(--craft-shadow-float\);/);
  assert.match(craftCss, /\.pane-divider \.pane-sync-controls button\s*\{[^}]*width:\s*20px;\s*height:\s*20px;[^}]*border-radius:\s*6px;/);
});

test('55.6 (Seam #2 / Batch B): mixHex and applyAppearance sync Windows titleBarOverlay across themes and stay pure without Native', () => {
  // Exact linear sRGB color-mix parity with CSS color-mix(in srgb, var(--paper) 42%, var(--bg))
  assert.equal(mixHex('#fafafa', '#f3f1f3', 0.42), '#f6f5f6');
  assert.equal(mixHex('#222827', '#171b1b', 0.42), '#1c2020');
  assert.equal(mixHex('#ffffff', '#000000', 0.5), '#808080');

  // Without Native (Node/browser/Linux), applyAppearance stays pure and never sets data-native-titlebar
  const values = new Map();
  const root = { dataset: {}, style: { setProperty: (k, v) => values.set(k, v) } };
  applyAppearance(DEFAULT_APPEARANCE, { root, native: null });
  assert.equal(root.dataset.nativeTitlebar, undefined);

  // With Native overlay active (Windows desktop), applyAppearance sets data-native-titlebar and syncs overlay live
  const calls = [];
  const mockNative = {
    hasTitleBarOverlay: () => true,
    setTitleBarOverlay: payload => { calls.push(payload); return Promise.resolve({ ok: true }); },
  };
  applyAppearance(DEFAULT_APPEARANCE, { root, native: mockNative });
  assert.equal(root.dataset.nativeTitlebar, 'overlay');
  assert.deepEqual(calls.at(-1), { color: '#f6f5f6', symbolColor: '#2a212c', height: 36 });

  applyAppearance(APPEARANCE_PRESETS.dark, { root, native: mockNative });
  assert.deepEqual(calls.at(-1), { color: '#1c2020', symbolColor: '#e5e9e4', height: 36 });

  // Custom UI scale scales overlay height cleanly within [36, 44]
  applyAppearance({ ...structuredClone(APPEARANCE_PRESETS.dark2), uiSize: 16 }, { root, native: mockNative });
  assert.equal(calls.at(-1).symbolColor, '#d7c0a3');
  assert.equal(calls.at(-1).height, 44);

  // Turning off overlay cleans up dataset flag cleanly
  applyAppearance(DEFAULT_APPEARANCE, { root, native: { hasTitleBarOverlay: () => false } });
  assert.equal(root.dataset.nativeTitlebar, undefined);
});

test('55.7 (Seam #2 / Batch B): Electron main.cjs, preload.cjs, and ui-craft.css wire native Windows titleBarOverlay safely', () => {
  const mainCjs = fs.readFileSync(path.join(ROOT, 'desktop', 'main.cjs'), 'utf8');
  const preloadCjs = fs.readFileSync(path.join(ROOT, 'desktop', 'preload.cjs'), 'utf8');
  const craftCss = readAsset('ui-craft.css');

  // Electron main preserves all existing test-gated substrings + safe win32 overlay & validated IPC
  assert.match(mainCjs, /backgroundColor:'#f3f1f3'/);
  assert.match(mainCjs, /minWidth:640,minHeight:460/);
  assert.match(mainCjs, /USE_WIN_TITLEBAR_OVERLAY\s*=\s*process\.platform\s*===\s*'win32'/);
  assert.match(mainCjs, /titleBarStyle:'hidden',titleBarOverlay:\{color:'#f6f5f6',symbolColor:'#2a212c',height:36\}/);
  assert.match(mainCjs, /ipcMain\.on\('axiom:titlebar-overlay-active'/);
  assert.match(mainCjs, /handle\('axiom:titlebar-overlay'/);
  assert.match(mainCjs, /try\{win\.setTitleBarOverlay\(\{color,symbolColor,height\}\);return \{ok:true\};\}/);

  // Preload exposes narrow single-source-of-truth helpers
  assert.match(preloadCjs, /hasTitleBarOverlay:\(\)=>!!ipcRenderer\.sendSync\('axiom:titlebar-overlay-active'\)/);
  assert.match(preloadCjs, /setTitleBarOverlay:payload=>ipcRenderer\.invoke\('axiom:titlebar-overlay',payload\)/);

  // Scoped CSS drag/no-drag, Focus Mode no-drag trigger & Beamer presentation-window safety
  assert.match(craftCss, /html:root\[data-native-titlebar="overlay"\] body header\.topbar\s*\{[^}]*-webkit-app-region:\s*drag;[^}]*min-height:\s*max\(36px,\s*env\(titlebar-area-height,\s*36px\)\);/);
  assert.match(craftCss, /html:root\[data-native-titlebar="overlay"\] body header\.topbar :is\([\s\S]*?\.workspace-mode-switch,[\s\S]*?\.top-actions,[\s\S]*?button,[\s\S]*?\)\s*\{[^}]*-webkit-app-region:\s*no-drag;/);
  assert.match(craftCss, /html:root\[data-native-titlebar="overlay"\] body\[data-focus-mode="true"\] \.focus-edge-trigger\s*\{[^}]*-webkit-app-region:\s*no-drag;/);
  assert.match(craftCss, /html:root\[data-native-titlebar="overlay"\] body \.beamer-preview\.presentation-window \.beamer-preview-toolbar\s*\{[^}]*-webkit-app-region:\s*drag;/);
});
