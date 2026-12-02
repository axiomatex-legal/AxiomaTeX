import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  stripCssComments,
  escapeRegex,
  extractBalancedBlock,
  parseHtmlTagAttrs,
  hasHtmlClass,
  findHtmlTags,
  extractHtmlElement,
} from './test-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TESTS_DIR = path.join(ROOT, 'tests');

test('61.1: stripCssComments removes comments containing #hex / base tokens while keeping real CSS declarations intact', () => {
  const css = [
    '/* Historical note: avoids #fff flash and never sets --bg: #000000 */',
    '.ok { color: var(--ink); }',
    '/* multi-line',
    '   #123456 --paper: #abcdef */',
    '.bad { background: #ff00aa; }',
  ].join('\n');

  const stripped = stripCssComments(css);
  assert.doesNotMatch(stripped, /#fff|#000000|#123456|#abcdef|--bg:|--paper:/);
  assert.match(stripped, /#ff00aa/, 'Real CSS hex color outside comments must still be caught');
  assert.match(stripped, /\.ok\s*\{\s*color:\s*var\(--ink\);\s*\}/);
});

test('61.2: extractBalancedBlock handles nested blocks, regexes with braces, comments, strings, and nested template literals', () => {
  const sample = `
    function closeWorkspaceModals() {
      const re = /\\{nested\\}/g; // comment with } brace
      const str = "not a brace } here";
      const tpl = \`prefix \${a ? {k: 'v'} : ''} suffix\`;
      if (wasVaultOpen) {
        restoreVaultFocus();
      }
      /* block comment } */
      if (focusMode) scheduleHideFocusTopbar();
    }
    function nextFn() { return 42; }
  `;

  const body = extractBalancedBlock(sample, /function\s+closeWorkspaceModals\s*\([^)]*\)/);
  assert.ok(body, 'Must extract complete balanced body');
  assert.match(body, /scheduleHideFocusTopbar\(\)/);
  assert.doesNotMatch(body, /nextFn/, 'Must stop cleanly at closing brace without leaking into next function');

  // Negative case: removing target call inside balanced body fails match cleanly
  const broken = sample.replace('scheduleHideFocusTopbar();', '');
  const brokenBody = extractBalancedBlock(broken, /function\s+closeWorkspaceModals\s*\([^)]*\)/);
  assert.ok(brokenBody);
  assert.doesNotMatch(brokenBody, /scheduleHideFocusTopbar\(\)/);

  // Missing signature returns null
  assert.equal(extractBalancedBlock(sample, /function\s+doesNotExist\s*\([^)]*\)/), null);

  // `all: true` extracts multiple matching functions cleanly
  const multi = `
    async function search({a} = {}) { if (x) { return 1; } }
    async function search({b} = {}) { const y = 10 / 2; if (y > 0) { return 2; } }
  `;
  const blocks = extractBalancedBlock(multi, /async\s+function\s+search\s*\([^)]*\)/, {all: true});
  assert.equal(blocks.length, 2);
  assert.match(blocks[0], /return 1/);
  assert.match(blocks[1], /return 2/);
});

test('61.3: HTML tag & element helpers match attributes order-independently and reject missing required attributes', () => {
  const html = `
    <button
      type="submit"
      class="apply-layout button"
      data-id="pdf-layout-apply"
    >Apply layout</button>
    <div hidden class="note-meta">
      <span hidden class="tag"></span>
      <span role="status" hidden data-id="saved-status"></span>
    </div>
  `;

  const btns = findHtmlTags(html, 'button', attrs => attrs.get('data-id') === 'pdf-layout-apply');
  assert.equal(btns.length, 1);
  assert.equal(btns[0].attrs.get('type'), 'submit');
  assert.equal(hasHtmlClass(btns[0].attrs, 'button'), true);
  assert.equal(hasHtmlClass(btns[0].attrs, 'apply-layout'), true);
  assert.equal(hasHtmlClass(btns[0].attrs, 'missing-cls'), false);

  const meta = extractHtmlElement(html, 'div', attrs => hasHtmlClass(attrs, 'note-meta'));
  assert.ok(meta);
  assert.equal(meta.attrs.has('hidden'), true);
  const tagSpans = findHtmlTags(meta.innerHtml, 'span', attrs => hasHtmlClass(attrs, 'tag'));
  assert.equal(tagSpans.length, 1);
  assert.equal(tagSpans[0].attrs.has('hidden'), true);
  const savedSpans = findHtmlTags(meta.innerHtml, 'span', attrs => attrs.get('data-id') === 'saved-status');
  assert.equal(savedSpans.length, 1);
  assert.equal(savedSpans[0].attrs.get('role'), 'status');
  assert.equal(savedSpans[0].attrs.has('hidden'), true);

  // Negative case: missing hidden attribute is caught
  const badMeta = extractHtmlElement('<div class="note-meta"></div>', 'div', attrs => hasHtmlClass(attrs, 'note-meta'));
  assert.equal(badMeta.attrs.has('hidden'), false);
  assert.equal(parseHtmlTagAttrs('data-id="x" disabled').has('disabled'), true);
  assert.equal(escapeRegex('1.21.0+rc(1)'), '1\\.21\\.0\\+rc\\(1\\)');
});

test('61.4: Zero test files rely on un-decoded import.meta.url .pathname (safe for checkout paths containing spaces)', () => {
  const testFiles = fs.readdirSync(TESTS_DIR).filter(f => /\.test\.[mc]?js$/.test(f));
  assert.ok(testFiles.length >= 150, `Expected full test suite directory, found ${testFiles.length}`);
  for (const file of testFiles) {
    const src = fs.readFileSync(path.join(TESTS_DIR, file), 'utf8');
    assert.doesNotMatch(
      src,
      /new\s+URL\s*\([^)]*import\.meta\.url[^)]*\)\.pathname/,
      `${file} must use fileURLToPath(import.meta.url) instead of un-decoded URL.pathname`,
    );
  }
});
