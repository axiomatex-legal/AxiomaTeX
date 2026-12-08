import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

// ============================================================================
// Group 66.1 — Pure Verbatim GNU AGPL-3.0 & SPDX / Identity Invariants
// ============================================================================

test('66.1: LICENSE is byte-identical to canonical GNU AGPL-3.0 and package/verifier preserve AGPL-3.0-only + exact Store/NSIS identities', () => {
  const rootLicense = fs.readFileSync(path.join(ROOT, 'LICENSE'));
  const canonicalAgpl = fs.readFileSync(path.join(ROOT, 'third-party/texyon/licenses/AGPL-3.0.txt'));
  assert.equal(Buffer.compare(rootLicense, canonicalAgpl), 0, 'LICENSE must be byte-identical to canonical FSF GNU AGPL-3.0 for GitHub licensee detection');

  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.license, 'AGPL-3.0-only');
  assert.equal(lock.packages[''].license, 'AGPL-3.0-only');
  assert.equal(pkg.private, true, 'package.json must keep private: true to prevent accidental npm publish');
  assert.equal(pkg.author, 'Juan Samuel A. Ordonio');
  assert.equal(pkg.repository?.url, 'https://github.com/axiomatex-legal/AxiomaTeX.git');
  assert.match(pkg.description, /PDFLaTeX.*XeLaTeX.*LuaLaTeX.*TeXyoN/);
  assert.ok(pkg.description.length <= 2048);

  // Build files include TRADEMARKS.md & BRANDING-LICENSE.txt alongside LICENSE
  assert.ok(pkg.build.files.includes('LICENSE'));
  assert.ok(pkg.build.files.includes('TRADEMARKS.md'));
  assert.ok(pkg.build.files.includes('BRANDING-LICENSE.txt'));

  // Exact Partner Center & NSIS upgrade identities preserved (GEMINI.md Rule 3)
  assert.equal(pkg.build.appId, 'org.axiomnotes.app');
  assert.equal(pkg.build.productName, 'AxiomaTeX');
  assert.equal(pkg.build.nsis.guid, '79b3cda7-901e-5580-9e51-a30b0a0bf17c');
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.equal(pkg.build.appx.identityName, 'SertackerTex.AxiomaTeX');
  assert.equal(pkg.build.appx.publisher, 'CN=BDBBBD65-3662-4546-80F4-EADFE878B50B');
  assert.equal(pkg.build.appx.publisherDisplayName, 'SertackerTex');

  // Sidecar packaging & verification parity across build/verify scripts
  const buildWin = read('tools/build-windows.cjs');
  const verifyRuntime = read('tools/verify-electron-runtime.cjs');
  const verifyPkg = read('tools/verify-windows-package.cjs');
  assert.match(buildWin, /TRADEMARKS\.AxiomaTeX\.txt/);
  assert.match(verifyRuntime, /TRADEMARKS\.AxiomaTeX\.txt/);
  assert.match(verifyPkg, /metadata\.license!=='AGPL-3\.0-only'/);
  assert.match(verifyPkg, /TRADEMARKS\.AxiomaTeX\.txt/);

  // Static parity check for Python build/package scripts
  const isolatedPy = read('tools/build-windows-isolated.py');
  const testBuildInputsPy = read('tools/test-build-inputs.py');
  const packageSourcePy = read('tools/package-source.py');
  const packageInstallerPy = read('tools/package-installer.py');
  for (const script of [isolatedPy, testBuildInputsPy, packageSourcePy, packageInstallerPy]) {
    assert.ok(script.includes("'TRADEMARKS.md'"), 'Python script missing TRADEMARKS.md');
    assert.ok(script.includes("'BRANDING-LICENSE.txt'"), 'Python script missing BRANDING-LICENSE.txt');
  }
  assert.ok(packageSourcePy.includes("'CONTRIBUTING.md'") && packageSourcePy.includes("'.gitignore'"));
  assert.ok(testBuildInputsPy.includes("'CONTRIBUTING.md'") && testBuildInputsPy.includes("'.gitignore'"));
});

// ============================================================================
// Group 66.2 — Zero Contradictory Proprietary Clauses (AGPL-3.0 §7 Clean)
// ============================================================================

test('66.2: zero contradictory proprietary or reverse-engineering bans remain across legal, UI, and distribution docs', () => {
  const checkedFiles = [
    'LICENSE',
    'TRADEMARKS.md',
    'BRANDING-LICENSE.txt',
    'CONTRIBUTING.md',
    'EULA.md',
    'docs/MICROSOFT-STORE-EULA.md',
    'PRIVACY-POLICY.md',
    'SUPPORT.md',
    'README.md',
    'WINDOWS-BUILD.md',
    'docs/RELEASE-1.21.md',
    'app/src/main/assets/index.html',
    'app/src/main/assets/THIRD-PARTY-NOTICES.txt',
    'tools/package-installer.py',
  ];

  const forbiddenProprietary = [
    /proprietary commercial/i,
    /not free or open-source/i,
    /Commercial Edition/i,
    /Reverse engineer, decompile, disassemble/i,
    /Unauthorized redistribution, sharing, or resale is prohibited/i,
  ];

  for (const rel of checkedFiles) {
    const content = read(rel);
    for (const re of forbiddenProprietary) {
      assert.doesNotMatch(content, re, `Contradictory proprietary clause (${re}) found in ${rel}`);
    }
    assert.doesNotMatch(content, /\b(?:Overleaf|Prism|Obsidian)\b/i, `Competitor trademark found in ${rel}`);
  }
});

// ============================================================================
// Group 66.3 — Trademark Protection (§7(b)–(e)), Fork-Safe Branding & CLA
// ============================================================================

test('66.3: TRADEMARKS.md, BRANDING-LICENSE.txt, CONTRIBUTING.md, and .gitignore enforce Path A governance cleanly', () => {
  const tm = read('TRADEMARKS.md');
  assert.match(tm, /Juan Samuel A\. Ordonio/);
  assert.match(tm, /SertackerTex/);
  assert.match(tm, /Section 7\(b\)/);
  assert.match(tm, /Section 7\(c\)/);
  assert.match(tm, /Section 7\(d\)/);
  assert.match(tm, /Section 7\(e\)/);
  assert.match(tm, /Republic Act No\. 8293/);
  assert.match(tm, /Mandatory Rebranding Checklist/);
  assert.match(tm, /SertackerTex\.AxiomaTeX/);
  assert.match(tm, /79b3cda7-901e-5580-9e51-a30b0a0bf17c/);

  const brand = read('BRANDING-LICENSE.txt');
  assert.match(brand, /Copyright \(c\) 2026 Juan Samuel A\. Ordonio\. All Rights Reserved\./);
  assert.match(brand, /clone or fork the official AxiomaTeX source repository/i);
  assert.match(brand, /desktop\/icon\.ico/);
  assert.match(brand, /desktop\/appx\/StoreLogo\.png/);
  assert.match(brand, /Section 7\(e\)/);

  const contrib = read('CONTRIBUTING.md');
  assert.match(contrib, /Individual Contributor License Agreement \(CLA\)/);
  assert.match(contrib, /Juan Samuel A\. Ordonio/);
  assert.match(contrib, /relicense, dual-license/);
  assert.match(contrib, /Republic of the Philippines/);

  const gitignore = read('.gitignore');
  assert.match(gitignore, /^node_modules\/$/m);
  assert.match(gitignore, /^dist\/$/m);
  assert.match(gitignore, /^\*\.pfx$/m);
  for (const rule of [
    'GEMINI.md',
    'HANDOFF.md',
    'docs/*-SUBMISSION-GUIDE*.md',
    'docs/*-DISTRIBUTION-GUIDE*.md',
    'docs/*-PUBLISHING-GUIDE*.md',
    'docs/*-UPDATE-GUIDE*.md',
    'docs/*-PUBLISHER-GUIDE*.md',
    'docs/PATH-A-*.md',
  ]) {
    assert.ok(gitignore.split(/\r?\n/).includes(rule), `.gitignore missing private-guide exclusion rule: ${rule}`);
  }
});

// ============================================================================
// Group 66.4 — Microsoft Store EULA (<10,000 chars, SALT override) & About §5(d)
// ============================================================================

test('66.4: docs/MICROSOFT-STORE-EULA.md fits Partner Center 10,000-char box, overrides SALT for AGPL-3.0, and index.html meets AGPL-3.0 §5(d)', () => {
  const storeEula = read('docs/MICROSOFT-STORE-EULA.md');
  assert.ok(storeEula.length < 10000, `MICROSOFT-STORE-EULA.md exceeds Partner Center 10,000-char limit (${storeEula.length})`);
  assert.match(storeEula, /GNU AGPL-3\.0/);
  assert.match(storeEula, /supersedes any conflicting restriction in the Microsoft Store Standard Application License Terms/i);
  assert.match(storeEula, /https:\/\/github\.com\/axiomatex-legal\/AxiomaTeX/);
  assert.match(storeEula, /https:\/\/axiomatex-legal\.github\.io\/axiomatex-legal\/TRADEMARKS/);
  assert.doesNotMatch(storeEula, /Gumroad|Polar\.sh|Lemon Squeezy/i, 'Store EULA must never mention external payment processors');

  const indexHtml = read('app/src/main/assets/index.html');
  assert.match(indexHtml, /Copyright © 2026 Juan Samuel A\. Ordonio/);
  assert.match(indexHtml, /GNU AGPL-3\.0 \(no warranty/);
  assert.match(indexHtml, /https:\/\/github\.com\/axiomatex-legal\/AxiomaTeX/);
  assert.match(indexHtml, /TRADEMARKS\.md/);
  assert.match(indexHtml, /data-id="licenses-button"/);
});

// ============================================================================
// Group 66.5 — Private Publisher Guide Exclusion & Public Repo Hygiene
// ============================================================================

test('66.5: internal publisher/submission/distribution guides stay outside public docs/, public links, and source packaging', () => {
  const privateGuides = [
    'docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md',
    'docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md',
    'docs/COMMERCIAL-DISTRIBUTION-GUIDE.md',
  ];
  for (const rel of privateGuides) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `Internal publisher guide must not live in public workspace: ${rel}`);
  }

  // Public Store EULA must remain in docs/, while no internal publisher/walkthrough guide pattern may enter docs/
  assert.equal(fs.existsSync(path.join(ROOT, 'docs/MICROSOFT-STORE-EULA.md')), true, 'Public docs/MICROSOFT-STORE-EULA.md must remain in docs/');
  const internalGuidePattern = /^(?:PATH-A-.*|.*-(?:SUBMISSION|DISTRIBUTION|PUBLISHING|UPDATE|PUBLISHER)-GUIDE.*)\.md$/i;
  const walkDocs = dir => {
    const out = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkDocs(full));
      else if (entry.isFile()) out.push(full);
    }
    return out;
  };
  for (const file of walkDocs(path.join(ROOT, 'docs'))) {
    const base = path.basename(file);
    assert.equal(
      internalGuidePattern.test(base),
      false,
      `Internal publisher guide must stay in private local E:\\AxiomaTeX\\Publisher-Guides\\, not public docs/: ${path.relative(ROOT, file)}`
    );
  }

  // Public docs must not contain dangling references to moved private guides
  for (const rel of ['README.md', 'WINDOWS-BUILD.md', 'VALIDATION.md', 'docs/RELEASE-1.21.md']) {
    const text = read(rel);
    for (const moved of privateGuides) {
      assert.equal(text.includes(moved), false, `Dangling private guide reference (${moved}) found in public doc ${rel}`);
    }
  }

  // Source packaging script also defends against sweeping up internal publisher guides
  const packageSourcePy = read('tools/package-source.py');
  assert.match(packageSourcePy, /internal_publisher_guide/);
});
