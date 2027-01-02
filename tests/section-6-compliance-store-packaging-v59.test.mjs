import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import cp from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {escapeRegex} from './test-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');

const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');
const pkgVersion = JSON.parse(read('package.json')).version;
const texBundleFiles = Object.keys(JSON.parse(read('app/src/main/assets/tex/tex-index.json'))).length.toLocaleString('en-US');
const texBundleBytes = fs.statSync(path.join(ASSETS, 'tex', 'tex-bundle.bin')).size.toLocaleString('en-US');

// ============================================================================
// Group 6A — AGPL-3.0 §6(d), URW Base35, Third-Party Attribution & Publisher Identity
// ============================================================================

test('6A.1: THIRD-PARTY-NOTICES.txt covers all bundled fonts, BibTeX, XZ runtime, and AGPL-3.0 §6(d) corresponding source', () => {
  const notices = read('app/src/main/assets/THIRD-PARTY-NOTICES.txt');

  // Path A AGPL-3.0 + Exclusive Trademark header contract
  assert.match(notices, /GNU\s+Affero General Public License, version 3\.0 \(AGPL-3\.0-only\)/i);
  assert.match(notices, /TRADEMARKS\.md/);
  assert.doesNotMatch(notices, /proprietary commercial desktop software/i);

  // Real publisher identity & public AGPL-3.0 §6(d) source URL + written offer
  assert.match(notices, /Juan Samuel A\. Ordonio/);
  assert.match(notices, /jaordonioaxiomatex@gmail\.com/);
  assert.match(notices, /https:\/\/github\.com\/axiomatex-legal\/axiomatex-legal\/releases/);
  assert.match(notices, new RegExp(`AxiomaTeX-ThirdParty-TeX-Worker-Sources-${escapeRegex(pkgVersion)}\\.zip`));
  assert.match(notices, /attachments\.mjs/);
  assert.match(notices, /resources\.mjs/);
  assert.match(notices, /compile-state\.mjs/);
  assert.match(notices, /patch-offline-worker\.py/);
  assert.match(notices, /three years/i);
  assert.doesNotMatch(notices, /provided under third-party\//i);

  // Previously omitted bundled fonts & components
  for (const family of ['Adventor', 'Bonum', 'Chorus', 'Cursor', 'Heros', 'Pagella', 'Schola', 'Termes']) {
    assert.match(notices, new RegExp(family), `Missing TeX Gyre family ${family}`);
  }
  assert.match(notices, /URW Base35/i);
  assert.match(notices, /AGPL-3\.0/i);
  assert.match(notices, /Font Exception/i);
  assert.match(notices, /https:\/\/github\.com\/ArtifexSoftware\/urw-base35-fonts/);
  assert.match(notices, /URW-Base35-LICENSE\.txt/);
  assert.match(notices, /DejaVu/i);
  assert.match(notices, /DejaVu-LICENSE\.txt/);
  assert.match(notices, /cm-super|Computer Modern Super/i);
  assert.match(notices, /BibTeX 0\.99d/i);
  assert.match(notices, /natbib\.sty/);
  assert.match(notices, /plainnat\.bst/);
  assert.match(notices, /xz-decompress 0\.2\.3/i);
  assert.match(notices, /xzwasm/i);
  assert.match(notices, /xz-embedded/i);
  assert.match(notices, /walloc/i);
  assert.match(notices, /XZ-LICENSE\.txt/);
});

test('6A.2: LICENSE, TRADEMARKS, EULA, PRIVACY-POLICY, SUPPORT, package.json, and index.html embed real publisher identity, Path A AGPL-3.0, and MSIX details', () => {
  const license = read('LICENSE');
  const trademarks = read('TRADEMARKS.md');
  const eula = read('EULA.md');
  const privacy = read('PRIVACY-POLICY.md');
  const support = read('SUPPORT.md');
  const indexHtml = read('app/src/main/assets/index.html');
  const pkg = JSON.parse(read('package.json'));

  // Verbatim canonical FSF GNU AGPL-3.0 in LICENSE (for GitHub licensee auto-detection)
  assert.match(license, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(license, /Version 3, 19 November 2007/);

  for (const [name, content] of [
    ['TRADEMARKS.md', trademarks],
    ['EULA.md', eula],
    ['PRIVACY-POLICY.md', privacy],
    ['SUPPORT.md', support],
  ]) {
    assert.match(content, /Juan Samuel A\. Ordonio/, `${name} missing publisher legal name`);
    assert.match(content, /jaordonioaxiomatex@gmail\.com/, `${name} missing support email`);
    assert.match(content, /https:\/\/axiomatex-legal\.github\.io\/axiomatex-legal/, `${name} missing public HTTPS base URL`);
  }

  assert.match(eula, /Republic of the Philippines/, 'EULA.md missing governing law jurisdiction');
  assert.match(eula, /https:\/\/github\.com\/axiomatex-legal\/axiomatex-legal\/releases/, 'EULA.md missing AGPL §6(d) mirror URL');
  assert.match(eula, /https:\/\/github\.com\/axiomatex-legal\/AxiomaTeX/, 'EULA.md missing public source repo URL');
  assert.match(eula, /attachments\.mjs/, 'EULA.md missing inlined worker helper disclosure');
  assert.match(eula, /URW Base35/i, 'EULA.md missing URW Base35 notice');
  assert.match(eula, /Microsoft Store/);
  assert.match(eula, /Gumroad/);
  assert.match(eula, /GitHub Releases/);

  // MSIX VFS AppData storage documented
  assert.match(privacy, /LocalCache\\Roaming\\Axiom Notes/);
  assert.match(support, /LocalCache\\Roaming\\Axiom Notes/);

  // Package & About dialog metadata
  assert.equal(pkg.license, 'AGPL-3.0-only');
  assert.equal(pkg.author, 'Juan Samuel A. Ordonio');
  assert.equal(pkg.build.appx.identityName, 'SertackerTex.AxiomaTeX');
  assert.equal(pkg.build.appx.publisher, 'CN=BDBBBD65-3662-4546-80F4-EADFE878B50B');
  assert.equal(pkg.build.appx.publisherDisplayName, 'SertackerTex');
  assert.match(indexHtml, /Juan Samuel A\. Ordonio/);
  assert.match(indexHtml, /jaordonioaxiomatex@gmail\.com/);
  assert.match(indexHtml, /GNU AGPL-3\.0/);
  assert.match(indexHtml, /TRADEMARKS\.md/);
  assert.match(indexHtml, /URW Base35/);
});

test('6A.3: Microsoft Store EULA, public legal docs, and Render tooltip are Store-clean and trademark-safe', () => {
  const pkg = JSON.parse(read('package.json'));
  const storeEula = read('docs/MICROSOFT-STORE-EULA.md');
  const fileTree = read('app/src/main/assets/render-file-tree.mjs');

  // Store-clean EULA: zero Gumroad / outside billing mentions
  assert.ok(storeEula.length > 1500);
  assert.match(storeEula, /Juan Samuel A\. Ordonio/);
  assert.match(storeEula, /jaordonioaxiomatex@gmail\.com/);
  assert.match(storeEula, /Standard Application License Terms/i);
  assert.match(storeEula, /https:\/\/github\.com\/axiomatex-legal\/axiomatex-legal\/releases/);
  assert.match(storeEula, /Republic of the Philippines/);
  assert.doesNotMatch(storeEula, /Gumroad/i, 'Microsoft Store EULA must not reference external payment processors');

  // Mauve Store tile background preserved in package.json
  assert.equal(pkg.build.appx.backgroundColor.toLowerCase(), '#f3f1f3');

  // Zero competitor trademarks (Overleaf / Prism) in Store-facing docs & user-visible tooltip
  for (const rel of [
    'README.md',
    'LICENSE',
    'TRADEMARKS.md',
    'CONTRIBUTING.md',
    'EULA.md',
    'PRIVACY-POLICY.md',
    'SUPPORT.md',
    'docs/ENHANCEMENTS-GUIDE.md',
    'docs/MICROSOFT-STORE-EULA.md',
  ]) {
    const text = read(rel);
    assert.doesNotMatch(text, /\bOverleaf\b/i, `Competitor trademark 'Overleaf' found in ${rel}`);
    assert.doesNotMatch(text, /\bPrism\b/i, `Competitor trademark 'Prism' found in ${rel}`);
  }

  // Tooltip updated cleanly while keeping internal CSS/data-id hooks intact for v32/v52 tests
  assert.match(fileTree, /Create standard LaTeX paper folders/);
  assert.doesNotMatch(fileTree, /Create standard Overleaf paper folders/);
  assert.match(fileTree, /className='overleaf-file-tree'/);
  assert.match(fileTree, /dataset\.id='overleaf-file-tree'/);
});

// ============================================================================
// Group 6B — Build Toolchain Manifest & Build-Input Script Parity
// ============================================================================

test('6B: build-toolchain-integrity.json matches package-lock.json and test-build-inputs.py matches package-source.py', () => {
  const lockSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'package-lock.json'))).digest('hex');
  const toolchain = JSON.parse(read('tests/build-toolchain-integrity.json'));
  assert.equal(toolchain.npm.packageLockSha256, lockSha, 'build-toolchain-integrity.json packageLockSha256 is stale');

  const testBuildInputs = read('tools/test-build-inputs.py');
  const packageSource = read('tools/package-source.py');
  for (const required of ['TRADEMARKS.md', 'BRANDING-LICENSE.txt', 'CONTRIBUTING.md', 'EULA.md', 'PRIVACY-POLICY.md', 'SUPPORT.md']) {
    assert.ok(packageSource.includes(`'${required}'`), `package-source.py missing ${required}`);
    assert.ok(testBuildInputs.includes(`'${required}'`), `test-build-inputs.py missing ${required}`);
  }

  // All 3 helper modules inlined by patch-offline-worker.py exist
  const patchScript = read('tools/patch-offline-worker.py');
  for (const helper of ['attachments.mjs', 'resources.mjs', 'compile-state.mjs']) {
    assert.ok(patchScript.includes(`app/src/main/assets/tex/${helper}`), `patch-offline-worker.py expected to inline ${helper}`);
    const full = path.join(ASSETS, 'tex', helper);
    assert.equal(fs.existsSync(full), true, `Missing inlined worker helper ${helper}`);
    assert.ok(fs.statSync(full).size > 200, `Expected non-empty helper ${helper}`);
  }
});

// ============================================================================
// Group 6C — Documentation Drift Reconciliation
// ============================================================================

test('6C: root docs, ENHANCEMENTS-GUIDE, TEX-ENGINE, language README, and VALIDATION match live implementation', () => {
  const readme = read('README.md');
  assert.match(readme, /AxiomaTeX default/i);
  assert.match(readme, /six one-click standard presets|Six Built-In Presets/i);
  assert.match(readme, /craft-select/);
  assert.match(readme, /<Note>-1\.tex/);
  assert.doesNotMatch(readme, /<Note>-2\.tex/);
  assert.match(readme, /12 total \(including minimized\), up to 5 active visible panes/);
  assert.match(readme, /<Vault>\/<Note>\.tex/);
  assert.match(readme, /opaque, theme-matched editing preview/);

  const presetsDoc = read('READING-PRESETS.md');
  assert.match(presetsDoc, /six standard appearance presets/i);
  assert.doesNotMatch(presetsDoc, /five standard appearance presets/i);
  assert.match(presetsDoc, /AxiomaTeX default/);

  const guide = read('docs/ENHANCEMENTS-GUIDE.md');
  assert.match(guide, /#Heading Title/);
  assert.doesNotMatch(guide, /#subsection:Title/);
  assert.match(guide, /#theorem-1/);
  assert.match(guide, /#selection=start-end/);
  assert.match(guide, /`2` spaces/);
  assert.doesNotMatch(guide, /one tab stop \(`\\t`\)/);
  assert.match(guide, /<Note>-1\.tex/);
  assert.doesNotMatch(guide, /<Note>-2\.tex/);
  assert.match(guide, /96, 150, 200, 300, or 350 DPI/);
  assert.doesNotMatch(guide, /150, 220, 300, or 350 DPI/);
  assert.match(guide, /G-Pen, Technical, Calligraphy, Marker, Airbrush, and Chalk/);
  assert.doesNotMatch(guide, /Pen, marker, calligraphy, highlighter, and airbrush/i);
  assert.match(guide, /## 6\. UI Craft, Performance & Stability Hardening/);

  const texEngine = read('third-party/TEX-ENGINE.md');
  assert.match(texEngine, /SHA-512-verified/);
  assert.doesNotMatch(texEngine, /SHA-256-verified/);
  assert.match(texEngine, new RegExp(`${escapeRegex(texBundleFiles)} files in a ${escapeRegex(texBundleBytes)}-byte archive`));
  assert.match(texEngine, /_compileBibtex/);
  assert.match(texEngine, /desktop\/tex-packages\.cjs/);
  assert.match(texEngine, /attachments\.mjs/);

  const langReadme = read('app/src/main/assets/language/README.md');
  assert.match(langReadme, /2,000,000 source characters/);
  assert.doesNotMatch(langReadme, /1,000,000 source characters/);

  const validation = read('VALIDATION.md');
  assert.match(validation, new RegExp(`${escapeRegex(pkgVersion)} Commercial Release Hardening & Native Windows Verification Addendum`));
  assert.match(validation, new RegExp(`Baseline ${escapeRegex(pkgVersion)} Linux validation record`));
});

// ============================================================================
// Group 6D — Repo-Write Isolation Check for pdf-annotations-v26.test.mjs
// ============================================================================

test('6D: pdf-annotations-v26.test.mjs isolates generated PDFs in os.tmpdir() without mutating tests/v26-pdf-annotations/', () => {
  const testSrc = read('tests/pdf-annotations-v26.test.mjs');
  assert.match(testSrc, /os\.tmpdir\(\)/);
  assert.match(testSrc, /AXIOM_UPDATE_FIXTURES/);

  const fixtureDir = path.join(ROOT, 'tests', 'v26-pdf-annotations');
  const snapshot = dir =>
    fs.existsSync(dir)
      ? fs.readdirSync(dir).sort().map(name => {
          const st = fs.statSync(path.join(dir, name));
          return {name, size: st.size, mtimeMs: st.mtimeMs};
        })
      : [];

  const before = snapshot(fixtureDir);
  const run = cp.spawnSync(process.execPath, ['--test', path.join(ROOT, 'tests/pdf-annotations-v26.test.mjs')], {
    cwd: ROOT,
    env: {...process.env, AXIOM_UPDATE_FIXTURES: ''},
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.equal(run.status, 0, `pdf-annotations-v26.test.mjs failed:\n${run.stdout}\n${run.stderr}`);
  const after = snapshot(fixtureDir);
  assert.deepEqual(after, before, 'Running pdf-annotations-v26.test.mjs mutated tracked tests/v26-pdf-annotations/');
});

// ============================================================================
// Group 6E — Section 5.A Packaging, Compliance, Self-Test & Doc Drift Guards
// ============================================================================

test('6E: build:msstore wrapper, installer ZIP packaging, font license paths, docs, and self-test popover stay reconciled', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['build:msstore'], 'node tools/build-windows.cjs --target=appx');

  const buildWin = read('tools/build-windows.cjs');
  assert.match(buildWin, /--target=/);
  assert.match(buildWin, /const isAppx = buildTarget === 'appx'/);
  assert.match(buildWin, /LICENSE\.AxiomaTeX\.txt/);
  assert.match(buildWin, /TRADEMARKS\.AxiomaTeX\.txt/);
  assert.match(buildWin, /THIRD-PARTY-NOTICES\.txt/);
  assert.match(buildWin, /allowElevate:\s*!isAppx/);

  const packInstaller = read('tools/package-installer.py');
  assert.match(packInstaller, /Copyright \(c\) 2026 Juan Samuel A\. Ordonio \(SertackerTex\)\./);
  assert.match(packInstaller, /GNU AGPL-3\.0/);
  assert.match(packInstaller, /TRADEMARKS\.md/);
  assert.doesNotMatch(packInstaller, /\bOverleaf\b/i);

  const notices = read('app/src/main/assets/THIRD-PARTY-NOTICES.txt');
  const gustRel = 'app/src/main/assets/fonts/licenses/tex-gyre/doc/fonts/tex-gyre/GUST-FONT-LICENSE.txt';
  assert.ok(notices.includes('GUST-FONT-LICENSE.txt'), 'THIRD-PARTY-NOTICES.txt must cite GUST-FONT-LICENSE.txt');
  for (const rel of [
    gustRel,
    'app/src/main/assets/fonts/licenses/URW-Base35-LICENSE.txt',
    'app/src/main/assets/fonts/licenses/DejaVu-LICENSE.txt',
    'app/src/main/assets/fonts/licenses/Latin-Modern-LICENSE.txt',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), true, `Cited font license file missing on disk: ${rel}`);
  }

  const readme = read('README.md');
  assert.match(readme, /Focus mode[^\n]*Alt\+Shift\+Z/i);
  assert.doesNotMatch(readme, /Focus mode[^\n]*(?:Ctrl\+Shift\+Z|F11)/i);

  const guide = read('docs/ENHANCEMENTS-GUIDE.md');
  assert.match(guide, /Focus mode[^\n]*Alt\+Shift\+Z/i);
  assert.doesNotMatch(guide, /Focus mode[^\n]*(?:Ctrl\+Shift\+Z|F11)/i);
  assert.match(guide, /\\labelcref\{/);
  assert.match(guide, /`Packages`, `Commands`, `Project files`, `Research`/);
  assert.match(guide, /Editor.*Slides.*Beamer/i);
  assert.match(guide, /Reset to default reading setup/);
  assert.doesNotMatch(guide, /Default \(Original\)|Reset to Default \(Original\)/);

  const release121 = read('docs/RELEASE-1.21.md');
  assert.doesNotMatch(release121, /No feature\s+has been removed/i);
  assert.match(release121, /docs\/ENHANCEMENTS-GUIDE\.md/);

  const presetsDoc = read('READING-PRESETS.md');
  assert.match(presetsDoc, new RegExp(`for ${escapeRegex(pkgVersion)}`));
  assert.match(presetsDoc, /Reset to default reading setup/);

  const texEngine = read('third-party/TEX-ENGINE.md');
  assert.match(texEngine, /\{pdf,\s*aux,\s*positions,\s*log,\s*status,\s*bibliographyLog,\s*bibliographyStatus/);

  const selfTest = read('desktop/self-test.cjs');
  assert.match(selfTest, /pdf-layout-popover/);
  assert.match(selfTest, /pdf-layout-trigger/);
  assert.match(selfTest, /pdf-footer-apply/);
});

// ============================================================================
// Group 6F — Frozen Production/Build-Input Manifest & Verification Parity
// ============================================================================

test('6F: frozen-production-source.json, frozen-build-inputs.json, and installer verification summaries match on-disk files', () => {
  const pkg = JSON.parse(read('package.json'));
  const sha = rel => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
  const walkRel = (dir, {skipPycache = false} = {}) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
      if (skipPycache && (ent.name === '__pycache__' || ent.name.endsWith('.pyc'))) continue;
      const full = path.join(dir, ent.name);
      assert.equal(ent.isSymbolicLink(), false, `Unexpected symlink in build/production tree: ${full}`);
      if (ent.isDirectory()) out.push(...walkRel(full, {skipPycache}));
      else if (ent.isFile()) out.push(path.relative(ROOT, full).replaceAll('\\', '/'));
    }
    return out;
  };

  // Derive expected production file set live from package.json build.files
  const expectedProdSet = new Set();
  for (const entry of pkg.build.files) {
    if (entry === 'app/src/main/assets/**/*') {
      for (const rel of walkRel(path.join(ROOT, 'app/src/main/assets'))) expectedProdSet.add(rel);
    } else {
      assert.equal(typeof entry, 'string');
      assert.doesNotMatch(entry, /[*?!{}]/, `Unsupported build.files pattern: ${entry}`);
      expectedProdSet.add(entry);
    }
  }
  const expectedProdKeys = [...expectedProdSet].sort();
  assert.ok(expectedProdKeys.length >= 1000, `Production allowlist sanity floor failed (${expectedProdKeys.length})`);
  for (const sentinel of ['package.json', 'LICENSE', 'TRADEMARKS.md', 'BRANDING-LICENSE.txt', 'desktop/main.cjs', 'app/src/main/assets/index.html']) {
    assert.ok(expectedProdSet.has(sentinel), `Missing core production sentinel: ${sentinel}`);
  }

  const frozenProd = JSON.parse(read('tests/frozen-production-source.json'));
  const prodKeys = Object.keys(frozenProd).sort();
  assert.deepEqual(prodKeys, expectedProdKeys, 'frozen-production-source.json key set must match live package.json build.files');
  for (const rel of prodKeys) {
    assert.equal(sha(rel), frozenProd[rel], `Frozen production source drift detected in ${rel}`);
  }

  // Derive expected build-input file set live from build-windows-isolated.py + buildResources
  const isoPy = read('tools/build-windows-isolated.py');
  const tupleMatch = isoPy.match(/BUILD_TOOL_INPUTS\s*=\s*\(([\s\S]*?)\)/);
  assert.ok(tupleMatch, 'Could not locate BUILD_TOOL_INPUTS in tools/build-windows-isolated.py');
  const toolInputs = [...tupleMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.ok(toolInputs.length >= 8, `Expected BUILD_TOOL_INPUTS entries, got ${toolInputs.length}`);
  const buildResourcesDir = pkg.build?.directories?.buildResources || 'build';
  const expectedInputSet = new Set([
    'package.json',
    'package-lock.json',
    'LICENSE',
    'TRADEMARKS.md',
    'BRANDING-LICENSE.txt',
    ...toolInputs,
    ...walkRel(path.join(ROOT, buildResourcesDir), {skipPycache: true}),
  ]);
  const expectedInputKeys = [...expectedInputSet].sort();
  assert.ok(expectedInputKeys.length >= 40, `Build inputs sanity floor failed (${expectedInputKeys.length})`);
  for (const sentinel of ['package-lock.json', 'tools/verify-windows-package.cjs', 'desktop/icon.ico']) {
    assert.ok(expectedInputSet.has(sentinel), `Missing core build-input sentinel: ${sentinel}`);
  }

  const frozenInputs = JSON.parse(read('tests/frozen-build-inputs.json'));
  const inputKeys = Object.keys(frozenInputs).sort();
  assert.deepEqual(inputKeys, expectedInputKeys, 'frozen-build-inputs.json key set must match live build inputs');
  for (const rel of inputKeys) {
    assert.equal(sha(rel), frozenInputs[rel], `Frozen build input drift detected in ${rel}`);
  }

  const installerShaLine = read('INSTALLER-SHA256.txt').trim();
  const verification = JSON.parse(read('tests/windows-package-verification.json'));
  const summary = JSON.parse(read('tests/windows-package-verification-summary.json'));
  assert.equal(verification.installer.sha256, summary.installer.sha256);
  assert.equal(installerShaLine, `${verification.installer.sha256}  AxiomaTeX-Setup-${pkgVersion}-x64.exe`);
  assert.equal(verification.matchedProductionFiles, expectedProdKeys.length - (expectedProdSet.has('package.json') ? 1 : 0));
  assert.equal(verification.developmentFilesExcluded, true);
});
