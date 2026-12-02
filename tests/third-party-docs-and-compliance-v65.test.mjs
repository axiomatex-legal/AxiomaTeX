import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

// ============================================================================
// Group 65.1 — Verbatim License & Notice Completeness (THIRD-PARTY-NOTICES.txt)
// ============================================================================

test('65.1: THIRD-PARTY-NOTICES.txt reproduces verbatim GPL-2.0, LGPL-2.1, AGPL-3.0, MIT, XeTeX, MPL-2.0, and empirically verified engine constituents', () => {
  const notices = read('app/src/main/assets/THIRD-PARTY-NOTICES.txt');
  const gpl2 = read('third-party/texyon/licenses/GPL-2.0.txt').trimEnd();
  const lgpl21 = read('third-party/texyon/licenses/LGPL-2.1.txt').trimEnd();
  const texyonMit = read('third-party/texyon/LICENSE').trimEnd();

  // Verbatim full license text inclusions
  assert.ok(notices.includes(gpl2), 'THIRD-PARTY-NOTICES.txt must include verbatim GPL-2.0 text');
  assert.ok(notices.includes(lgpl21), 'THIRD-PARTY-NOTICES.txt must include verbatim LGPL-2.1 text');
  assert.ok(notices.includes(texyonMit), 'THIRD-PARTY-NOTICES.txt must include verbatim TeXyoN/Tectonic MIT text');
  assert.match(notices, /GNU Affero General Public License v3\.0 \(SwiftLaTeX, TeXlyre BusyTeX, TeXyoN \/ MuPDF & URW Base35 with Font Exception\)/);
  assert.match(notices, /GNU AFFERO GENERAL PUBLIC LICENSE/);

  // XeTeX MIT/X11 non-endorsement clause
  assert.match(notices, /Except as contained in this notice, the name of the copyright holders shall\s+not be used in advertising/i);

  // Empirically verified BusyTeX & TeXyoN constituents
  for (const token of [
    'TeXlyre BusyTeX',
    'Vadim Kantorov',
    'LuaHBTeX',
    'Taco Hoekwater and the LuaTeX Team',
    'Lua 5.3.6',
    'Lua.org, PUC-Rio',
    'Kepler Project',
    'pplib',
    'xpdf',
    'BibTeX8',
    'Web2C',
    'Kpathsea',
    'makeindex',
    'potrace',
    'MetaPost',
    'Emscripten',
    'fflate',
    'Arjun Barrett',
    'Artifex Software, Inc.',
    'Google Noto Fonts',
    'Charis SIL',
    'SIL Open Font License 1.1',
    'Thomas G. Lane',
    'Graphite2',
    'Mozilla Public License, version 2.0',
    'https://github.com/silnrsi/graphite',
    'www.freetype.org). All rights reserved.',
  ]) {
    assert.ok(notices.includes(token), `THIRD-PARTY-NOTICES.txt missing verified attribution token: ${token}`);
  }

  // Zero false claims of Poppler/GMP/MPFR in BusyTeX or TeXyoN
  assert.doesNotMatch(notices, /\bPoppler\b/i, 'THIRD-PARTY-NOTICES.txt must not falsely list Poppler');
  assert.doesNotMatch(notices, /\bGMP,\s*MPFR\b/, 'THIRD-PARTY-NOTICES.txt must not falsely list GMP/MPFR in BusyTeX');
});

// ============================================================================
// Group 65.2 — Legal Agreements, Privacy Host Parity & Publisher Identity
// ============================================================================

test('65.2: LICENSE, EULA, MICROSOFT-STORE-EULA, and PRIVACY-POLICY cover all four compilers, exact hosts, and verified publisher/Store identity', () => {
  const pkg = JSON.parse(read('package.json'));
  const license = read('LICENSE');
  const eula = read('EULA.md');
  const storeEula = read('docs/MICROSOFT-STORE-EULA.md');
  const privacy = read('PRIVACY-POLICY.md');
  const texEnginesSrc = read('desktop/tex-engines.cjs');

  // Exact publisher & Microsoft Partner Center Store identity
  assert.equal(pkg.author, 'Juan Samuel A. Ordonio');
  assert.equal(pkg.build.appx.identityName, 'SertackerTex.AxiomaTeX');
  assert.equal(pkg.build.appx.publisher, 'CN=BDBBBD65-3662-4546-80F4-EADFE878B50B');
  assert.equal(pkg.build.appx.publisherDisplayName, 'SertackerTex');

  // LICENSE is pure verbatim FSF GNU AGPL-3.0 (GitHub licensee auto-detection)
  assert.equal(license, read('third-party/texyon/licenses/AGPL-3.0.txt'), 'LICENSE must match canonical verbatim GNU AGPL-3.0');

  for (const [name, content] of [
    ['EULA.md', eula],
    ['docs/MICROSOFT-STORE-EULA.md', storeEula],
    ['app/src/main/assets/THIRD-PARTY-NOTICES.txt', read('app/src/main/assets/THIRD-PARTY-NOTICES.txt')],
  ]) {
    assert.match(content, /Juan Samuel A\. Ordonio/, `${name} missing developer name`);
    assert.match(content, /SwiftLaTeX/, `${name} missing SwiftLaTeX`);
    assert.match(content, /TeXlyre BusyTeX/, `${name} missing TeXlyre BusyTeX`);
    assert.match(content, /Vadim Kantorov/, `${name} missing BusyTeX upstream author`);
    assert.match(content, /TeXyoN/, `${name} missing TeXyoN`);
    assert.match(content, /MuPDF/, `${name} missing MuPDF`);
    assert.match(content, /dvipdfmx/, `${name} missing dvipdfmx`);
    assert.match(content, /TECkit/, `${name} missing TECkit`);
    assert.match(content, /texlive-recommended\.data/, `${name} missing optional TL 2026 data pack disclosure`);
    assert.match(content, /GPL-2\.0 Section 3/, `${name} missing GPL-2.0 Section 3 source disclosure`);
  }

  // Microsoft Store EULA stays 100% Store-clean
  assert.doesNotMatch(storeEula, /Gumroad/i, 'docs/MICROSOFT-STORE-EULA.md must never mention Gumroad');

  // Every host allowed in desktop/tex-engines.cjs is disclosed in PRIVACY-POLICY.md
  const hostMatch = texEnginesSrc.match(/ALLOWED_DOWNLOAD_HOSTS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(hostMatch, 'Expected ALLOWED_DOWNLOAD_HOSTS in desktop/tex-engines.cjs');
  const hosts = [...hostMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.ok(hosts.length >= 3, 'Expected at least 3 allowed GitHub download hosts');
  for (const host of hosts) {
    assert.ok(privacy.includes(host), `PRIVACY-POLICY.md missing allowed download host: ${host}`);
  }
  assert.match(privacy, /tex-engines\/busytex\/texlive-recommended\.data/);
  assert.match(privacy, /XeLaTeX.*LuaLaTeX|LuaLaTeX.*XeLaTeX/);
  assert.match(privacy, /TeXyoN/);
});

// ============================================================================
// Group 65.3 — User, Support, Engine, Store & Validation Docs Reconciliation
// ============================================================================

test('65.3: README, SUPPORT, ENHANCEMENTS-GUIDE, RELEASE-1.21, TEX-ENGINE, TEX-PACKAGES-V11, fonts/README, TEX-PACKAGES-NOTICE, Store/Commercial guides, package-installer, and VALIDATION are reconciled and trademark-clean', () => {
  const readme = read('README.md');
  const support = read('SUPPORT.md');
  const guide = read('docs/ENHANCEMENTS-GUIDE.md');
  const release121 = read('docs/RELEASE-1.21.md');
  const texEngine = read('third-party/TEX-ENGINE.md');
  const texV11 = read('third-party/TEX-PACKAGES-V11.md');
  const fontsReadme = read('app/src/main/assets/fonts/README.md');
  const pkgNotice = read('desktop/vendor/TEX-PACKAGES-NOTICE.txt');
  const storeGuide = read('docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md');
  const distGuide = read('docs/COMMERCIAL-DISTRIBUTION-GUIDE.md');
  const packInstaller = read('tools/package-installer.py');
  const validation = read('VALIDATION.md');

  // Publisher & Store identity consistency in Store guide & Validation
  for (const doc of [storeGuide, validation]) {
    assert.ok(doc.includes('SertackerTex.AxiomaTeX'), 'Missing Partner Center Identity Name');
    assert.ok(doc.includes('CN=BDBBBD65-3662-4546-80F4-EADFE878B50B'), 'Missing Partner Center Publisher');
    assert.ok(doc.includes('SertackerTex'), 'Missing Partner Center PublisherDisplayName');
  }
  assert.match(storeGuide, /Juan Samuel A\. Ordonio/);
  assert.match(packInstaller, /Juan Samuel A\. Ordonio/);

  // Multi-compiler presence across all user & operations docs
  for (const [name, doc] of [
    ['README.md', readme],
    ['SUPPORT.md', support],
    ['docs/ENHANCEMENTS-GUIDE.md', guide],
    ['docs/RELEASE-1.21.md', release121],
    ['third-party/TEX-ENGINE.md', texEngine],
    ['third-party/TEX-PACKAGES-V11.md', texV11],
    ['desktop/vendor/TEX-PACKAGES-NOTICE.txt', pkgNotice],
    ['docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md', storeGuide],
    ['docs/COMMERCIAL-DISTRIBUTION-GUIDE.md', distGuide],
    ['tools/package-installer.py', packInstaller],
    ['VALIDATION.md', validation],
  ]) {
    assert.match(doc, /XeLaTeX/, `${name} missing XeLaTeX`);
    assert.match(doc, /LuaLaTeX/, `${name} missing LuaLaTeX`);
    assert.match(doc, /TeXyoN/, `${name} missing TeXyoN`);
  }

  // Specific corrections verified
  assert.match(readme, /TeXlyre BusyTeX/);
  assert.match(readme, /Vadim Kantorov/);
  assert.match(readme, /MuPDF/);
  assert.match(support, /### Q5:/);
  assert.match(support, /Download TeX Live 2026 pack/);
  assert.doesNotMatch(texV11, /LuaLaTeX\/XeLaTeX and shell escape remain\s+unsupported/i);
  assert.match(fontsReadme, /XeLaTeX \(TL 2026\)/);
  assert.match(fontsReadme, /LuaLaTeX \(TL 2026\)/);
  assert.match(pkgNotice, /desktop\/tex-engines\.cjs/);
  assert.match(texEngine, /pplib/);
  assert.match(texEngine, /fflate/);
  assert.match(distGuide, /Path A Legal Posture Resolution/);
  assert.match(validation, /v33`–`v6[56]/);
  assert.doesNotMatch(validation, /TeXyoN[^|\n]*Poppler/i, 'VALIDATION.md must not list Poppler under TeXyoN');

  // Microsoft Store listing character limits enforced
  const shortDescMatch = storeGuide.match(/### Short Description[^\n]*\r?\n```text\r?\n([\s\S]*?)\r?\n```/);
  assert.ok(shortDescMatch, 'Expected Short Description block in Store submission guide');
  assert.ok(shortDescMatch[1].trim().length <= 270, `Short Description exceeds 270 chars (${shortDescMatch[1].trim().length})`);

  const featuresMatch = storeGuide.match(/### Key Features[^\n]*\r?\n([\s\S]*?)\r?\n### Search Terms/);
  assert.ok(featuresMatch, 'Expected Key Features section in Store submission guide');
  const featureLines = featuresMatch[1].split(/\r?\n/).filter(l => l.startsWith('- '));
  assert.ok(featureLines.length >= 5 && featureLines.length <= 20);
  for (const line of featureLines) {
    const bulletText = line.slice(2).trim();
    assert.ok(bulletText.length <= 200, `Store Key Feature exceeds 200 chars (${bulletText.length}): ${bulletText}`);
  }

  // Zero competitor trademarks across all docs
  for (const [name, doc] of [
    ['README.md', readme],
    ['SUPPORT.md', support],
    ['docs/ENHANCEMENTS-GUIDE.md', guide],
    ['docs/RELEASE-1.21.md', release121],
    ['third-party/TEX-ENGINE.md', texEngine],
    ['docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md', storeGuide],
    ['docs/COMMERCIAL-DISTRIBUTION-GUIDE.md', distGuide],
    ['tools/package-installer.py', packInstaller],
  ]) {
    assert.doesNotMatch(doc, /\b(?:Overleaf|Prism|Obsidian)\b/i, `Prohibited competitor name found in ${name}`);
  }
});

// ============================================================================
// Group 65.4 — In-App About AxiomaTeX Attribution (index.html)
// ============================================================================

test('65.4: index.html About AxiomaTeX dialog credits all bundled engines and retains Third-party notices control', () => {
  const indexHtml = read('app/src/main/assets/index.html');
  assert.match(indexHtml, /Juan Samuel A\. Ordonio/);
  assert.match(indexHtml, /SwiftLaTeX \/ pdfTeX/);
  assert.match(indexHtml, /TeXlyre BusyTeX \(XeLaTeX &amp; LuaLaTeX\)/);
  assert.match(indexHtml, /TeXyoN \(Tectonic \/ MuPDF \/ dvipdfmx\)/);
  assert.match(indexHtml, /Mozilla PDF\.js/);
  assert.match(indexHtml, /pdf-lib/);
  assert.match(indexHtml, /Princeton WordNet 3\.0/);
  assert.match(indexHtml, /data-id="licenses-button"/);
});
