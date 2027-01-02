import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readRoot = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

// Mirror of tools/package-installer.py highlight extraction rules so we can
// verify exact output against live docs/RELEASE-*.md and edge-case Markdown
// without requiring a local Python runtime on Windows.
const INTERNAL_REF_RE = /\s*\([a-z0-9_./-]+\.(?:mjs|cjs|js|css|html|py)(?:,\s*[a-z0-9_./-]+\.(?:mjs|cjs|js|css|html|py))*\)/g;

function cleanMarkdown(text) {
  let out = String(text || '');
  out = out.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  out = out.replace(/`([^`]*)`/g, '$1');
  out = out.replace(/\*\*([^*]+)\*\*/g, '$1');
  out = out.replace(/(?<![\\\w/.-])\*(?:[^\s*\\/-]|[^\s*][^*\n]*?[^\s*/\\-])\*(?![\w/.-])/g, m => m.slice(1, -1));
  out = out.replace(INTERNAL_REF_RE, '');
  return out.trim().split(/\s+/).filter(Boolean).join(' ');
}

function wrapBullet(text, width = 78) {
  const words = text.split(' ').filter(Boolean);
  const lines = [];
  let prefix = '* ';
  let cur = prefix;
  for (const w of words) {
    if (cur === prefix) {
      cur += w;
    } else if (cur.length + 1 + w.length <= width) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      prefix = '  ';
      cur = prefix + w;
    }
  }
  if (cur !== prefix) lines.push(cur);
  return lines.join('\n');
}

function extractReleaseHighlightsJS(markdown, maxItems = 12) {
  const lines = String(markdown || '').split(/\r?\n/);
  const items = [];
  let seenSection = false;
  let inIgnoredSection = false;
  let index = 0;
  while (index < lines.length && items.length < maxItems) {
    const raw = lines[index];
    const stripped = raw.trim();
    if (stripped.startsWith('## ')) {
      seenSection = true;
      const heading = cleanMarkdown(stripped.slice(3));
      inIgnoredSection = /^(?:\d+\.\s*)?(?:upgrading|verification|install|checksums?)\b/i.test(heading);
      index++;
      continue;
    }
    if (!seenSection || inIgnoredSection || !stripped) {
      index++;
      continue;
    }
    if (raw.startsWith('- ') || raw.startsWith('* ') || /^\d+\.\s+/.test(raw)) {
      let body = cleanMarkdown(stripped.replace(/^(?:[-*]|\d+\.)\s+/, ''));
      if (body.endsWith(':')) {
        let look = index + 1;
        while (look < lines.length && !lines[look].trim()) look++;
        if (look < lines.length && /^\s+(?:[-*]|\d+\.)\s+/.test(lines[look])) {
          const child = cleanMarkdown(lines[look].replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
          if (child) {
            body = `${body} ${child}`;
            index = look;
          }
        }
      }
      if (body) items.push(wrapBullet(body));
    }
    index++;
  }
  return items;
}

// ============================================================================
// 90.1 (L-31) — tools/package-installer.py dynamic release highlights & v1.22 parity
// ============================================================================

test('90.1 (L-31): tools/package-installer.py dynamically extracts release highlights with refreshed v1.22 fallback, UTF-8 reads, and full Path A / multi-compiler parity', () => {
  const py = readRoot('tools', 'package-installer.py');

  // 1. Structural & UTF-8 checks
  assert.match(py, /^import textwrap$/m, 'imports stdlib textwrap');
  assert.match(py, /def discover_release_docs\(/, 'preserves dynamic release doc discovery');
  assert.match(py, /def extract_release_highlights\(/, 'adds dynamic release highlights extractor');
  assert.match(py, /highlight_lines = extract_release_highlights\(project, latest_release_doc\) or list\(DEFAULT_HIGHLIGHTS\)/);
  assert.match(py, /HIGHLIGHTS IN \{version\}\r?\n\r?\n\{highlights_block\}/);
  assert.match(py, /CORE CAPABILITIES/);

  // Every .read_text(...) call specifies encoding='utf-8'
  const readTextCalls = [...py.matchAll(/\.read_text\(([^)]*)\)/g)];
  assert.ok(readTextCalls.length >= 3, `expected >= 3 read_text calls, got ${readTextCalls.length}`);
  for (const [, args] of readTextCalls) {
    assert.match(args, /encoding\s*=\s*'utf-8'/, `read_text missing encoding='utf-8': (${args})`);
  }

  // Balanced delimiters sanity check (outside string literals/comments)
  let parens = 0, brackets = 0;
  let inSingle = false, inDouble = false, inTripleSingle = false, inTripleDouble = false;
  for (let i = 0; i < py.length; i++) {
    const ch = py[i];
    const tri = py.slice(i, i + 3);
    if (inTripleSingle) { if (tri === "'''") { inTripleSingle = false; i += 2; } continue; }
    if (inTripleDouble) { if (tri === '"""') { inTripleDouble = false; i += 2; } continue; }
    if (inSingle) { if (ch === '\\') { i++; continue; } if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '\\') { i++; continue; } if (ch === '"') inDouble = false; continue; }
    if (ch === '#') { while (i < py.length && py[i] !== '\n') i++; continue; }
    if (tri === "'''") { inTripleSingle = true; i += 2; continue; }
    if (tri === '"""') { inTripleDouble = true; i += 2; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '(') parens++;
    else if (ch === ')') parens--;
    else if (ch === '[') brackets++;
    else if (ch === ']') brackets--;
  }
  assert.equal(parens, 0, 'balanced parentheses in tools/package-installer.py');
  assert.equal(brackets, 0, 'balanced brackets in tools/package-installer.py');
  assert.equal(inSingle || inDouble || inTripleSingle || inTripleDouble, false, 'all string literals closed');

  // 2. Stale v1.21-only highlights removed & v1.22 fallback + multi-compiler / legal invariants preserved
  assert.doesNotMatch(py, /docs\/RELEASE-1\.21\.md/);
  assert.doesNotMatch(py, /Rendered Live text click-caret mapping and Live\/Source scrolling repairs\./);
  assert.match(py, /rendering speed overhaul across PDFLaTeX/i);
  assert.match(py, /Concept Maps clickable across Note Taking, Beamer, and Render modes/);
  assert.match(py, /Solo-pane PDF view modes/);
  assert.match(py, /Isolated Render projects/);
  assert.match(py, /PDFLaTeX/);
  assert.match(py, /XeLaTeX/);
  assert.match(py, /LuaLaTeX/);
  assert.match(py, /TeXyoN/);
  assert.match(py, /Copyright \(c\) 2026 Juan Samuel A\. Ordonio \(SertackerTex\)\./);
  assert.match(py, /GNU AGPL-3\.0/);
  assert.ok(py.includes("'TRADEMARKS.md'") && py.includes("'BRANDING-LICENSE.txt'"));
  assert.doesNotMatch(py, new RegExp('\\b(?:' + ['Over' + 'leaf', 'Pri' + 'sm', 'Obsi' + 'dian'].join('|') + ')\\b', 'i'));

  // 3. Behavioral verification of highlight extraction against live docs/RELEASE-1.22.md & docs/RELEASE-1.21.md
  const rel122 = readRoot('docs', 'RELEASE-1.22.md');
  const items122 = extractReleaseHighlightsJS(rel122);
  assert.equal(items122.length, 12, 'extracts all 12 top-level highlights across sections 1-3 of docs/RELEASE-1.22.md');
  const joined122 = items122.join('\n');
  assert.match(joined122, /BusyTeX XeLaTeX & LuaLaTeX: Replaced unconditional 2-pass/);
  assert.match(joined122, /Concept Maps Across All Modes \+ Vault-Persisted Node Pinning:/);
  assert.match(joined122, /Solo-Pane PDF View Modes:/);
  assert.match(joined122, /Isolated Render Projects & Custom-Folder Figures: Clicking \+ New document/);
  assert.doesNotMatch(joined122, /:\s*$/m, 'no dangling trailing-colon category headers');
  assert.doesNotMatch(joined122, /\*\*|`/m, 'Markdown emphasis/code markers cleanly stripped');
  assert.doesNotMatch(joined122, /axiom-busytex-worker\.js|busytex-engine\.mjs/, 'internal source file lists stripped cleanly');
  assert.doesNotMatch(joined122, /Back up all notes|Settings & export/, 'Upgrading & Verification section skipped');

  // Verify prose parentheticals like (via Mozilla PDF.js) and globs (RELEASE-*.md / \section*{}) are NOT corrupted
  const synthetic = [
    '# AxiomaTeX 1.23.0',
    '',
    '## 1. Highlights',
    '- **Viewer (`foo.mjs`, `bar.js`):**',
    '  - Improved text selection (via Mozilla PDF.js) across `docs/RELEASE-*.md` and `tests/*.mjs` with *clean* output.',
    '- **LaTeX:** Handles `\\section*{Intro}` and `\\subsection*{Details}` cleanly.',
    '',
    '## Upgrading & Verification',
    '1. Close AxiomaTeX before upgrading.',
  ].join('\n');
  const synthItems = extractReleaseHighlightsJS(synthetic);
  assert.equal(synthItems.length, 2);
  assert.match(synthItems[0], /\(via Mozilla PDF\.js\)/, 'prose parenthetical mentioning PDF.js preserved');
  assert.match(synthItems[0], /docs\/RELEASE-\*\.md\s+and\s+tests\/\*\.mjs/, 'wildcard globs preserved');
  assert.match(synthItems[0], /with clean output\./, 'normal markdown italics stripped');
  assert.match(synthItems[1], /\\section\*\{Intro\} and \\subsection\*\{Details\}/, 'LaTeX starred macros preserved');
  assert.doesNotMatch(synthItems.join('\n'), /Close AxiomaTeX/, 'Upgrading section excluded');

  // Verify older docs/RELEASE-1.21.md skips ## Install or update and extracts stability bullets cleanly
  const rel121 = readRoot('docs', 'RELEASE-1.21.md');
  const items121 = extractReleaseHighlightsJS(rel121);
  assert.equal(items121.length, 3);
  assert.doesNotMatch(items121.join('\n'), /Close AxiomaTeX/, 'Install or update section excluded');
});

// ============================================================================
// 90.2 (L-32) — WINDOWS-BUILD.md stale 1.21 reference removed
// ============================================================================

test('90.2 (L-32): WINDOWS-BUILD.md removes stale "completed 1.21 regression and performance checks" while preserving intentional historical provenance', () => {
  const doc = readRoot('WINDOWS-BUILD.md');
  assert.doesNotMatch(doc, /completed 1\.21 regression and performance checks/i, 'stale 1.21 check reference removed');
  assert.doesNotMatch(doc, /\b1\.21\b/, 'zero stale 1.21 references remain in WINDOWS-BUILD.md');
  assert.match(doc, /`VALIDATION\.md` records the completed release regression and performance checks,/);

  // Intentional historical provenance lines preserved
  assert.match(doc, /verified 1\.18\.0 and 1\.19\.0 sources remain separate releases/);
  assert.match(doc, /Axiom\s+Notes \*\*1\.1\.0\*\* installer ZIP/);

  // Root-file Path A trademark & private-guide hygiene preserved
  assert.doesNotMatch(doc, new RegExp('\\b(?:' + ['Over' + 'leaf', 'Pri' + 'sm', 'Obsi' + 'dian'].join('|') + ')\\b', 'i'));
  assert.doesNotMatch(doc, /PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE|MICROSOFT-STORE-SUBMISSION-GUIDE|COMMERCIAL-DISTRIBUTION-GUIDE/);
});
