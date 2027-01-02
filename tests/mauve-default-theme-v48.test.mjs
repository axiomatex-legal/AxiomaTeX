import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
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

test('Logo vector artwork uses the transparent Editorial Flat Linework Euclidean Compass & Paper-Tooth Pencil Arc A in Mauve colors with PNG/ICO/MSIX parity', () => {
  const desktopSvg = readAsset('desktop/icon.svg');
  const assetSvg = readAsset('app/src/main/assets/brand-icon.svg');
  assert.equal(desktopSvg, assetSvg);

  // Transparent background (no opaque full-bleed rounded-square badge) & strict zero-gradient flat illustration
  assert.doesNotMatch(desktopSvg, /<rect width="256" height="256" rx="56"/);
  assert.doesNotMatch(desktopSvg, /<(?:linear|radial)Gradient\b/i);
  assert.doesNotMatch(desktopSvg, /<ellipse\b/i);

  // Helper to extract a balanced <g id="...">...</g> block accurately even with nested <g> children
  const extractGroup = (svg, id) => {
    const startMatch = new RegExp(`<g id="${id}"[^>]*>`).exec(svg);
    assert.ok(startMatch, `Expected <g id="${id}">`);
    const tagRe = /<\/?g\b[^>]*>/g;
    tagRe.lastIndex = startMatch.index;
    let depth = 0;
    let m;
    while ((m = tagRe.exec(svg))) {
      if (m[0].startsWith('</g')) {
        depth -= 1;
        if (depth === 0) return svg.slice(startMatch.index, tagRe.lastIndex);
      } else if (!m[0].endsWith('/>')) {
        depth += 1;
      }
    }
    assert.fail(`Unbalanced <g id="${id}">`);
  };

  // Canonical editorial flat linework layers, masks, and userSpaceOnUse bounds
  const pencilArcBlock = extractGroup(desktopSvg, 'axiomatex-pencil-arc');
  const shadowBlock = extractGroup(desktopSvg, 'axiomatex-compass-shadow');
  const compassBlock = extractGroup(desktopSvg, 'axiomatex-compass');
  assert.ok(compassBlock.length > 0, 'Expected #axiomatex-compass content');
  assert.match(compassBlock, /fill="#c3b5c6"/, 'Expected luminous silver-mauve vertical compass leg');
  assert.match(compassBlock, /fill="#a393a6"/, 'Expected luminous silver-mauve caliper beam');
  assert.match(compassBlock, /stroke-width="1\.86"/, 'Expected refined 1.86px editorial outer ink contour');
  assert.match(desktopSvg, /<mask id="axiomatex-compass-pivot" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">/);
  assert.match(desktopSvg, /<mask id="axiomatex-compass-bar-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">/);

  // Pencil arc stays strictly crisp zero-blur flat vector; shadow uses solid #463947 layered opacity
  assert.doesNotMatch(pencilArcBlock, /\bfilter=/i, 'Pencil arc must remain zero-blur flat vector');
  assert.match(shadowBlock, /fill="#463947"/);
  assert.match(shadowBlock, /opacity="0\.16"/);
  assert.match(shadowBlock, /opacity="0\.34"/);
  assert.match(shadowBlock, /opacity="0\.22"/);
  const filters = [...desktopSvg.matchAll(/<filter\b[^>]*>/g)].map(m => m[0]);
  assert.ok(filters.length >= 1, 'Expected crisp shadow filter definitions');
  for (const flt of filters) {
    assert.match(flt, /filterUnits="userSpaceOnUse"/);
  }

  // Desktop & app brand PNGs match byte-for-byte at 512x512 32-bit RGBA with transparent top-left corner (alpha === 0)
  const desktopPng = fs.readFileSync(new URL('../desktop/icon.png', import.meta.url));
  const assetPng = fs.readFileSync(new URL('../app/src/main/assets/brand-icon.png', import.meta.url));
  assert.ok(desktopPng.equals(assetPng));
  assert.equal(desktopPng.readUInt32BE(16), 512);
  assert.equal(desktopPng.readUInt32BE(20), 512);
  assert.equal(desktopPng[25], 6);
  const idats = [];
  for (let off = 8; off < desktopPng.length;) {
    const len = desktopPng.readUInt32BE(off);
    const type = desktopPng.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idats.push(desktopPng.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const inflated = zlib.inflateSync(Buffer.concat(idats));
  // First scanline filter byte is inflated[0], first pixel RGBA is inflated[1..4]; alpha must be 0
  assert.equal(inflated[4], 0, 'Expected transparent top-left pixel (alpha === 0) on desktop/icon.png');

  // Windows ICO parses cleanly via resedit with all 7 expected sizes
  const require = createRequire(import.meta.url);
  const { Data } = require('resedit');
  const ico = Data.IconFile.from(fs.readFileSync(new URL('../desktop/icon.ico', import.meta.url)));
  assert.deepEqual(
    ico.icons.map(icon => icon.width || icon.data.width || icon.data.bitmapInfo?.width),
    [16, 24, 32, 48, 64, 128, 256],
  );

  // All 5 Microsoft Store MSIX tiles exist with exact RGBA dimensions
  for (const [name, w, h] of [
    ['StoreLogo.png', 50, 50],
    ['Square44x44Logo.png', 44, 44],
    ['Square150x150Logo.png', 150, 150],
    ['Wide310x150Logo.png', 310, 150],
    ['LargeTile.png', 310, 310],
  ]) {
    const tile = fs.readFileSync(new URL(`../desktop/appx/${name}`, import.meta.url));
    assert.equal(tile.readUInt32BE(16), w, `${name} width`);
    assert.equal(tile.readUInt32BE(20), h, `${name} height`);
    assert.equal(tile[25], 6, `${name} RGBA colorType=6`);
  }

  // Brand identity concept document exists and documents the transparent Editorial Flat Linework Euclidean design
  const brandDoc = readAsset('docs/BRAND-IDENTITY.md');
  assert.match(brandDoc, /Euclid/);
  assert.match(brandDoc, /Editorial Flat Linework/);
  assert.match(brandDoc, /Cold-Press/i);
  assert.match(brandDoc, /#463947/);
});

test('Startup chrome colors in HTML, Electron main, package.json, and app.mjs live math ink match Mauve default', () => {
  assert.match(readAsset('app/src/main/assets/index.html'), /<meta name="theme-color" content="#f3f1f3">/);
  assert.match(readAsset('desktop/main.cjs'), /backgroundColor:'#f3f1f3'/);
  assert.match(readAsset('package.json'), /"backgroundColor": "#f3f1f3"/);
  assert.match(readAsset('app/src/main/assets/app.mjs'), /look\.preset==='default'\|\|look\.preset==='mauve'/);
});
