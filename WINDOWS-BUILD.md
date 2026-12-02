# Build AxiomaTeX 1.21.0 for Windows

The desktop uses Electron **44.2.0**, electron-builder **26.15.3**, and Node.js
**24** for development and builds. Normal release builds use the upstream NSIS
**3.12** compiler bundle selected by the pinned NSIS toolset. Package versions
and integrity hashes are recorded in `package.json` and `package-lock.json`.
`tools/prepare-official-build.py` pins the official release-tool archives.
The application targets Windows 10 or 11 on 64-bit x86 hardware.

## Development and Node checks

Open a terminal in this source folder:

```powershell
npm ci
npm run start
```

`npm ci` installs the locked dependency set. Do not use an unreviewed dependency
update as part of release preparation. The browser-test dependency is pinned
Playwright Core **1.62.1**; its browser is a separate prerequisite described below.
Run the native/pure-module regression tests with:

```powershell
npm run test:node
```

The source and operational limits for Note Taking, Beamer and Render are described
in `README.md`. The verified 1.18.0 and 1.19.0 sources remain separate releases; this source
kit's package version and generated artifact names are 1.21.0.

## Build on Windows

After `npm ci`:

```powershell
npm run build:win
```

The installer is written to `dist/AxiomaTeX-Setup-1.21.0-x64.exe`. The build script
clears the generated `dist` directory first to prevent stale payloads. Keep
personal files outside that directory. Missing npm/runtime/toolchain downloads
require network access unless the exact dependencies and archives are cached.

The installer uses the current Windows user, allows selecting a destination, and
creates Start menu and desktop shortcuts. It retains notes when uninstalled. The
executable carries the AxiomaTeX product name, supplied icon and current version.
By default, `signExecutable` is `false` so local builds succeed without a hardware signing token; Microsoft Store `.appx` builds (`npm run build:msstore`) are signed automatically by Microsoft upon Store certification, while direct commercial `.exe` builds can be signed with Azure Trusted Signing or an Authenticode certificate (see `docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md` and `docs/COMMERCIAL-DISTRIBUTION-GUIDE.md`).

### Upgrade and profile identity

Version 1.21.0 retains the application ID `org.axiomnotes.app`, per-user scope and
NSIS upgrade GUID `79b3cda7-901e-5580-9e51-a30b0a0bf17c`. Close the old app, make a
portable backup, and update under the same Windows account and installation
directory. `desktop/app-identity.cjs` pins both `userData` and Chromium
`sessionData` to the legacy `%APPDATA%\Axiom Notes` directory before applying the
visible application name. Existing vaults, packages, fonts, credentials and
browser settings keep that profile location. No vault files enter the installer.

`desktop/permissions.cjs` permits gesture-driven presentation fullscreen only for
the trusted application window and main frame. The Electron permission handlers
deny automatic fullscreen and unrelated permissions. The retained
`tests/v17-linux-electron/ipc-report.json` is a historical Linux Electron check;
it does not establish a current Windows launch or upgrade.

## Verify a direct build

```powershell
node tools/verify-windows-package.cjs
Get-FileHash dist/AxiomaTeX-Setup-1.21.0-x64.exe -Algorithm SHA256
```

The verifier checks the strict production file allowlist against the packaged
ASAR, explicitly unpacked workers and their dependencies, Windows AMD64 runtime,
product/installer metadata, licenses and upgrade identity. Unexpected ASAR or
runtime members fail verification. Exactly one Electron integrity resource must
contain the correct SHA-256 header hash for each packaged ASAR. Unchanged runtime
files must match `tools/electron-windows-dist-manifest.json`, derived from the
checksum-verified official Electron 44.2.0 Windows x64 archive.

The report is written to `tests/windows-package-verification.json`. To inspect
the actual installer payload as well, extract the NSIS installer with 7-Zip and
then its `$PLUGINSDIR/app-64.7z` archive. Supply both extraction directories:

```powershell
node tools/verify-windows-package.cjs C:\build\payload C:\build\installer-extracted
```

This compares the embedded payload with `dist/win-unpacked` and inspects the
extracted installer material. Running the verifier without those extraction
arguments is not a substitute for the full isolated-release verification below.

## Build on Linux

The same `npm ci` and `npm run build:win` commands cross-build the Windows package.
With the upstream NSIS toolchain, `tools/build-windows.cjs` uses electron-builder's
`UninstallerReader` to read the uninstaller bootstrap, following its macOS path.
It does not need Wine to execute a Windows bootstrap. Other platforms retain
electron-builder's ordinary execution path.

`AXIOM_ELECTRON_DIST` can point to a checksum-verified official Windows x64 ZIP or
a freshly extracted distribution. The ZIP is preferable. The usual
electron-builder caches and supported NSIS/7-Zip environment overrides can also
be used. Extracted Electron overrides must contain no unexpected files. The
helper checks them before staging, then verifies runtime contents again before
creating the installer. An Electron update requires a newly verified upstream
archive and regenerated distribution manifest.

## Isolated release build and input freezing

Use Python **3.11 or newer** and `tools/build-windows-isolated.py` for the release
path, especially on a synchronized workspace. Complete the application changes
and release tests before invoking it. The script snapshots source and installed
build dependencies into a new temporary directory and keeps two separate hashes:

| Manifest | What it fixes |
| --- | --- |
| `tests/frozen-production-source.json` | The strict `build.files` production allowlist, including the application asset tree and explicitly packaged native modules |
| `tests/frozen-build-inputs.json` | Package metadata and lockfile, license, participating build/preparation/verification scripts and pin manifests, plus all configured build resources, including `desktop/icon.ico` |

The builder checks both the original source and isolated snapshot after copying,
immediately before building, and after installer extraction/package verification.
A changed, missing or added covered input stops release. Generated outputs and
evidence are excluded from the build-input manifest, so it has no self-reference.
The additional manifest does not broaden or weaken the production ASAR allowlist.

The preferred route prepares checksum-pinned official Electron, NSIS and Ubuntu
7-Zip archives inside that isolated process. It extracts tools locally and does
not install system packages:

```bash
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/build-windows-isolated.py \
  --output /path/to/release \
  --download-official
```

`--ignore-scripts` is suitable for this cross-build route because it supplies the
Windows Electron archive directly. Use ordinary `npm ci` when you also need the
host Electron executable for development or Electron interaction tests.

`tools/prepare-official-build.py` records URLs, byte counts and SHA-256 hashes.
Archives are verified again from disk before extraction. To reuse an existing
cache, add:

```bash
python3 tools/build-windows-isolated.py \
  --output /path/to/release \
  --download-official \
  --official-cache /path/to/toolchain/downloads
```

Every cached archive must match its pin before and after copying. With all exact
archives present, this route needs no toolchain download. Missing or invalid cache
entries cause the pinned download to be attempted; an unavailable network then
fails explicitly. The new isolated directory always receives fresh extractions.

The script also accepts an already verified official Electron ZIP, extracted NSIS
bundle and complete 7-Zip directory through `--electron-zip`, `--nsis-dir`, and
`--seven-zip`. See `--help`. The preferred pinned-archive route records the complete
archive provenance automatically.

### Package the source and installer archives

After a successful isolated build and final documentation/evidence review:

```bash
python3 tools/package-source.py \
  --output /path/to/release/AxiomaTeX-Source-1.21.0.zip
python3 tools/package-installer.py \
  --installer /path/to/release/AxiomaTeX-Setup-1.21.0-x64.exe \
  --output /path/to/release/AxiomaTeX-Windows-Installer-1.21.0.zip
```

The source packager includes application source/assets, `docs/`, tools, licenses,
corresponding third-party source and selected test evidence. It checks ZIP CRCs
and every source-archive member covered by **both** frozen manifests. Changing an
icon, lockfile or covered build script after building therefore invalidates the
source ZIP even when its application files still match. The installer packager
requires the current versioned EXE and matching extraction report, then verifies
the actual EXE bytes stored inside its ZIP.

## Portable browser test prerequisites

`npm ci` installs Playwright Core from the lockfile. Install its managed Chromium
separately, then check resolution:

```powershell
npx playwright-core install chromium
node tools/browser-test-runtime.cjs
```

To use an existing Chromium/Chrome installation instead:

```powershell
$env:AXIOM_TEST_CHROMIUM = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node tools/browser-test-runtime.cjs
```

On Linux/macOS, set `AXIOM_TEST_CHROMIUM=/absolute/path/to/chromium`. An invalid
explicit path fails immediately. Without an override, the helper checks
Playwright's standard managed executable. It never starts a browser download.
An isolated runner can set `AXIOM_TEST_NODE_MODULES` to a dependency directory;
normal development uses this project's installed dependency. No fixed temporary
Chromium path or hosted-runtime environment variable is required.

`tools/BROWSER-TESTS.md` describes the retained harness commands, optional runner
fallbacks, Poppler prerequisites for PDF checks, and Electron/display prerequisites
for host IPC tests. Some fixtures intentionally replace Native or suspend TeX;
each report's scope must be read before treating it as runtime/compiler evidence.

## Historical offline recovery route

The fallback in `tools/prepare-offline-build.py` uses Canonical's NSIS **3.09**
compiler and verified plugins/runtime material recovered from the exact Axiom
Notes **1.1.0** installer ZIP. This is a compatibility route, separate from the
preferred official NSIS 3.12 build. Obtain that exact ZIP and its three pinned
Canonical packages: `7zip.deb`, `nsis.deb`, and `nsis-common.deb`. The script records
the required URLs and hashes. After installing the locked build dependencies:

```bash
python3 tools/build-windows-isolated.py \
  --output /path/to/release \
  --downloads /path/to/canonical-packages \
  --installer-zip /path/to/Axiom-Notes-Windows-Installer-1.1.0.zip
```

The entire prior installer must match its pinned hash before extraction. All 72
unchanged Electron members must match the official member manifest, and the
inherited customized executable must match its exact prior-release hash. Product
resources and ASAR integrity hashes are regenerated for 1.21.0. The route retains
the existing installer templates and identity and uses English to match the older
compiler's language tables while preserving fatal warnings. The bounded reader
in `tools/extract-nsis-uninstaller.cjs` supports Canonical's NSIS PE sections. No
system packages are installed by preparation.

## Verification scope and notices

`VALIDATION.md` records the completed 1.21 regression and performance checks,
Linux desktop/packaged-module execution, and the verified Windows installer hash.
Historical reports are retained separately and are not fresh results. Archive
receipts and checksums identify the final source and installer ZIPs.
The release process extracts and inspects Windows binaries. Native Windows
installation, launch, upgrade, dialogs and uninstall have not been executed in
this environment. No test fixture or Linux run establishes those results.

AxiomaTeX source code is free and open-source software licensed under **GNU AGPL-3.0** (`LICENSE`); see also `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, `CONTRIBUTING.md`, `EULA.md`, `PRIVACY-POLICY.md`, and `SUPPORT.md`. Note that `"private": true` in `package.json` is standard npm hygiene preventing accidental publication to the npm registry and does not restrict your `GNU AGPL-3.0` rights. While anyone may build AxiomaTeX locally from source for personal use, unofficial binaries or forks distributed to others **must** strip and replace all `AxiomaTeX`/`SertackerTex` names, icons, logos, Store tiles, and package identifiers per `TRADEMARKS.md` and `BRANDING-LICENSE.txt` (`AGPL-3.0 §7(b)–(e)`). Official signed builds are distributed by Juan Samuel A. Ordonio (`SertackerTex`) via Microsoft Store and authorized storefronts (see `docs/COMMERCIAL-DISTRIBUTION-GUIDE.md`). Third-party open-source component notices are in
`app/src/main/assets/THIRD-PARTY-NOTICES.txt`, the in-app notices dialog and the
installed license material (`LICENSE.AxiomaTeX.txt`, `TRADEMARKS.AxiomaTeX.txt`, and `THIRD-PARTY-NOTICES.txt`). Corresponding third-party worker/package source and licenses are under `third-party` and published on GitHub Releases (`https://github.com/axiomatex-legal/AxiomaTeX/releases` and `https://github.com/axiomatex-legal/axiomatex-legal/releases`).
Official dependency references: [Electron releases](https://releases.electronjs.org/),
[Electron 44.2.0](https://github.com/electron/electron/releases/tag/v44.2.0),
[electron-builder](https://www.electron.build/), and
[NSIS toolset](https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis%401.2.1).
The profile-path setup follows Electron's [userData and sessionData API](https://electronjs.org/docs/latest/api/app).
