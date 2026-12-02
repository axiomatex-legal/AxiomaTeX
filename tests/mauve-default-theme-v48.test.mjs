import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_APPEARANCE,
  APPEARANCE_PRESETS,
  APPEARANCE_PRESET_LABELS,
  normalizeAppearance,
  setAppearancePreset,
  saveAppearancePreset,
  pdfAppearanceForNote,
  applyAppearance,
} from '../app/src/main/assets/appearance.mjs';
import { contrastRatio, readableTextColor } from '../app/src/main/assets/appearance-colors.mjs';

const readAsset = rel => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('Mauve (AxiomaTeX default) is the default UI theme using Tailwind v4.2 mauve tokens with WCAG AA contrast', () => {
  assert.equal(DEFAULT_APPEARANCE.preset, 'mauve');
  assert.deepEqual(DEFAULT_APPEARANCE.colors, {
    background: '#f3f1f3',
    surface: '#fafafa',
    toolbar: '#f3f1f3',
    graph: '#f3f1f3',
    text: '#2a212c',
    muted: '#79697b',
    border: '#d7d0d7',
    accent: '#594c5b',
  });
  assert.equal(DEFAULT_APPEARANCE.liveColor, '#1d161e');
  assert.equal(DEFAULT_APPEARANCE.pdf.paperColor, '#ffffff');
  assert.equal(DEFAULT_APPEARANCE.pdf.textColorMode, 'auto');
  assert.equal(DEFAULT_APPEARANCE.liveTexFont, '');

  for (const surface of ['surface', 'background', 'toolbar', 'graph']) {
    assert.ok(contrastRatio(DEFAULT_APPEARANCE.colors.text, DEFAULT_APPEARANCE.colors[surface]) >= 10, `text on ${surface}`);
    assert.ok(contrastRatio(DEFAULT_APPEARANCE.colors.muted, DEFAULT_APPEARANCE.colors[surface]) >= 4.5, `muted on ${surface}`);
    assert.ok(contrastRatio(DEFAULT_APPEARANCE.colors.accent, DEFAULT_APPEARANCE.colors[surface]) >= 7, `accent on ${surface}`);
  }
  assert.equal(readableTextColor(DEFAULT_APPEARANCE.colors.accent), '#ffffff');
  assert.ok(contrastRatio('#ffffff', DEFAULT_APPEARANCE.colors.accent) >= 7);
  assert.ok(contrastRatio(DEFAULT_APPEARANCE.liveColor, DEFAULT_APPEARANCE.colors.surface) >= 15);
});

test('All six top-level presets are exposed in order and Default 1 stays intact and clickable', () => {
  const topLevel = Object.entries(APPEARANCE_PRESET_LABELS).filter(([id]) => !id.startsWith('study-'));
  assert.deepEqual(topLevel, [
    ['mauve', 'AxiomaTeX default'],
    ['default', 'Default 1'],
    ['default2', 'Default 2'],
    ['dark', 'Dark 1'],
    ['dark2', 'Dark 2'],
    ['light', 'Light'],
  ]);

  // Fresh install (no saved appearance) adopts AxiomaTeX default (mauve)
  assert.deepEqual(normalizeAppearance(undefined), DEFAULT_APPEARANCE);
  assert.deepEqual(normalizeAppearance({}), DEFAULT_APPEARANCE);
  assert.deepEqual(normalizeAppearance({ preset: 'mauve' }), DEFAULT_APPEARANCE);

  // Existing vaults with explicit preset:'default' keep classic Default 1 untouched
  const classic = normalizeAppearance({ preset: 'default' });
  assert.equal(classic.preset, 'default');
  assert.equal(classic.colors.surface, '#fffefa');
  assert.equal(classic.colors.background, '#f4f2eb');
  assert.equal(classic.colors.accent, '#326e61');
  assert.equal(classic.liveColor, '#273b34');
  assert.deepEqual(classic, APPEARANCE_PRESETS.default);

  // Switching between presets works cleanly
  const vault = { settings: {}, notes: [{ source: 'Hello' }] };
  setAppearancePreset(vault, 'default');
  assert.deepEqual(vault.settings.appearance, APPEARANCE_PRESETS.default);
  setAppearancePreset(vault, 'mauve');
  assert.deepEqual(vault.settings.appearance, DEFAULT_APPEARANCE);
});

test('applyAppearance activates custom theme vars for Mauve and preserves original classic CSS for Default 1', () => {
  const values = new Map();
  const root = { dataset: {}, style: { setProperty: (k, v) => values.set(k, v) } };

  applyAppearance(DEFAULT_APPEARANCE, { root });
  assert.equal(root.dataset.appearance, 'mauve');
  assert.equal(root.dataset.themeColors, 'custom');
  assert.equal(root.dataset.colorScheme, 'light');
  assert.equal(root.style.colorScheme, 'light');
  assert.equal(values.get('--bg'), '#f3f1f3');
  assert.equal(values.get('--paper'), '#fafafa');
  assert.equal(values.get('--teal'), '#594c5b');
  assert.equal(values.get('--live-ink'), '#1d161e');

  applyAppearance(APPEARANCE_PRESETS.default, { root });
  assert.equal(root.dataset.appearance, 'default');
  assert.equal(root.dataset.themeColors, 'original');
  assert.equal(root.dataset.colorScheme, 'light');
  assert.equal(values.get('--paper'), '#fffefa');
  assert.equal(values.get('--teal'), '#326e61');
});

test('Both AxiomaTeX default (mauve) and Default 1 leave untouched imported full LaTeX documents unmodified', () => {
  const fullDoc = { source: '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}' };
  assert.equal(pdfAppearanceForNote(fullDoc, DEFAULT_APPEARANCE), undefined);
  assert.equal(pdfAppearanceForNote(fullDoc, APPEARANCE_PRESETS.default), undefined);
});

test('Saved theme names reserve AxiomaTeX default and mauve alongside existing built-ins', () => {
  const vault = { settings: {}, notes: [] };
  for (const name of ['AxiomaTeX default', 'axiomatex default', 'MAUVE', 'Default 1', 'Default 2', 'Dark 1', 'Dark 2', 'Light']) {
    assert.throws(() => saveAppearancePreset(vault, { name }), /presets are always available/);
  }
});

test('LaTeX source code syntax highlighting colors remain 100% unchanged across light and dark schemes', () => {
  const css = readAsset('app/src/main/assets/editor-tools.css');
  assert.match(css, /::highlight\(axioma-latex-command\)\{color:var\(--syntax-command,#6652a3\)\}/);
  assert.match(css, /::highlight\(axioma-latex-environment\)\{color:var\(--syntax-environment,#946225\)\}/);
  assert.match(css, /::highlight\(axioma-latex-delimiter\)\{color:var\(--syntax-delimiter,#28716d\)\}/);
  assert.match(css, /::highlight\(axioma-latex-comment\)\{color:var\(--syntax-comment,#718575\)\}/);
  assert.match(css, /::highlight\(axioma-latex-parameter\)\{color:var\(--syntax-parameter,#ad536f\)\}/);
  assert.match(css, /::highlight\(axioma-latex-verbatim\)\{color:var\(--syntax-verbatim,#8a725a\)\}/);
  assert.doesNotMatch(css, /data-appearance\s*=\s*"mauve"/);
});

test('Logo vector artwork geometry stays identical while adopting Tailwind v4.2 Mauve colors', () => {
  const desktopSvg = readAsset('desktop/icon.svg');
  const assetSvg = readAsset('app/src/main/assets/brand-icon.svg');
  assert.equal(desktopSvg, assetSvg);
  // Exact unchanged vector geometry
  assert.match(desktopSvg, /<rect width="256" height="256" rx="56" fill="#463947"\/>/);
  assert.match(desktopSvg, /d="M120 53H138L185 182Q188 190 199 190V199H143V190H151Q160 190 157 182L127 92L94 182Q91 190 101 190H108V199H57V190Q73 190 78 177Z" fill="#fafafa"/);
  assert.match(desktopSvg, /<path d="M97 151H153" fill="none" stroke="#d7d0d7" stroke-width="8"\/>/);
  assert.match(desktopSvg, /<circle cx="97" cy="151" r="10"\/>/);
  assert.match(desktopSvg, /<circle cx="153" cy="151" r="10"\/>/);

  // Desktop & app brand PNGs match byte-for-byte
  const desktopPng = fs.readFileSync(new URL('../desktop/icon.png', import.meta.url));
  const assetPng = fs.readFileSync(new URL('../app/src/main/assets/brand-icon.png', import.meta.url));
  assert.ok(desktopPng.equals(assetPng));
});

test('Startup chrome colors in HTML, Electron main, package.json, and app.mjs live math ink match Mauve default', () => {
  assert.match(readAsset('app/src/main/assets/index.html'), /<meta name="theme-color" content="#f3f1f3">/);
  assert.match(readAsset('desktop/main.cjs'), /backgroundColor:'#f3f1f3'/);
  assert.match(readAsset('package.json'), /"backgroundColor": "#f3f1f3"/);
  assert.match(readAsset('app/src/main/assets/app.mjs'), /look\.preset==='default'\|\|look\.preset==='mauve'/);
});
