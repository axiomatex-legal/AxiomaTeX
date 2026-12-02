# Axiom Notes 1.4.0 validation

This release adds synchronized package controls and package installation,
appearance presets and custom fonts/colors, PDF appearance settings, draggable
and minimizable panes, a local PDF reader, graph deletion with Undo, and
confirmed vault deletion. It retains the application ID, NSIS upgrade GUID,
per-user installation scope and Personal vault data location.

## Completed checks on this release source

All **201 Node tests** pass in `tests/v14-node-suite.txt`. The suite covers
scanner and source fidelity, layouts and colors, protected package preambles,
workspace deletion/reordering, real temporary-file vault operations, font
validation, and package installation/security behavior. These focused tests
are included in the overall count; they are not added again to it.

The following actual browser and compiler suites passed on the reconstructed
version 1.4 source:

| Scope | Passed | Evidence |
| --- | ---: | --- |
| Integrated new application workflows | 13 | `tests/v14-browser/runtime-results.json` |
| Existing links, aliases and toolbar workflows | 27 | `tests/v14-legacy-browser/runtime-results.json` |
| Existing PDF selection, source navigation and editing | 17 | `tests/v14-legacy-pdf-editing/runtime-results.json` |
| Protected Live source and package preambles | 18 | `tests/v14-editor-packages/results.json` |
| Focused existing editor-link behavior | 12 | `tests/v14-editor-links-regression/results.json` |
| Appearance dialog and responsive controls | 8 | `tests/v14-appearance-browser/report.json` |
| Independent local PDF reader | 7 | `tests/v14-local-pdf/verification.json` |
| Bundled and imported browser fonts | 6 | `tests/v14-fonts-browser/report.json` |
| Actual PDFLaTeX font compilations | 14 | `tests/v14-fonts-tex/report.json` |
| Actual PDF colors, geometry, text and footers | 6 | `tests/v14-pdf-appearance/report.json` |
| Actual downloaded package compilations | 10 | `tests/v14-packages/engine-results.json` |

The integrated suite verifies synchronized Packages/Source fields without
putting declarations into prose or PDFs; exact pane restore and drag ordering;
local PDF selection without creating a TeX worker; deletion and Undo; typography
presets; actual dark PDF paper; manual identical paper/ink colors; responsive
controls; and vault-cancellation behavior. All served JS/CSS/HTML hashes match
the production files used for the final run. No missing assets, page errors or
external requests were recorded in that fixture-based run. Default, expanded
Packages, Source preamble, dark PDF controls and narrow Appearance screenshots
were inspected visually.

Dark Live equations have transparent backgrounds and light actual glyph pixels.
The editing hover instead contains black actual glyph pixels on an opaque white
panel, while preserving the source. Dark exported PDF paper was measured as
RGB (34, 40, 39); manual paper and ink both set to RGB (24, 64, 48) are accepted,
and the resulting invisible text is still present in the selectable PDF.
Independent PDF fixtures also verify automatic ink on headings and footers.

All 23 bundled browser font families were loaded. The 14 real TeX fixtures
cover all 11 PDF choices and font overrides in complete Source documents.
Font import uses actual licensed font bytes. Font-download transport and error
validation use deterministic responses; no successful live native HTTPS font
download is claimed for this release.

Package fixtures use real downloaded `csquotes`, TikZ/PGF and `hyperref`,
including custom Source options, navigation markers, Live proof links, isolated
jobs and the unchanged TeX kernel. Installation verifies real archive hashes
and dependencies; annotation evidence is in `tests/v14-packages`.

The local reader's seven standalone workflows cover a 25-page external PDF
with unembedded standard fonts, mouse selection, zoom and narrow resizing,
lazy rendering, dark/original colors, encrypted-PDF passwords, and cancellation
when closing/reopening. PDF.js cMaps, standard fonts, image decoders and color
profiles are bundled, with official provenance in the vendor resources.

The actual Linux Electron main/preload smoke passed: the application loaded
at `axiom://app/index.html`; `listFonts`, `ensurePackages(['amsmath','graphicx'])`
and 718 bundled font resources crossed the production IPC bridge; the initial
note compiled successfully to a 107,485-byte PDF. Its report is
`tests/v14-linux-electron/ipc-report.json`. It is not a Windows execution test.

Historical version 1.1–1.3 reports remain historical and are not counted as
checks of this release. The locked build dependencies were installed with
`npm ci --ignore-scripts --no-audit --no-fund`. Chromium 149.0.7827.0 passed
actual Playwright startup. The Linux Electron 44.2.0 archive matched SHA256
`574f7d8cd2a82d77812849729a282b86639b050de120d58b138a126d16b48692`.

## Meaningful verification scopes

`tools/test-browser-v14.mjs` exercises the integrated application with the real
bundled PDFLaTeX worker and PDF.js renderer. Native OS dialogs and filesystem
operations are explicit local test fixtures. The legacy browser link and PDF
editing suites remain regression gates for source fidelity and navigation.
Served source hashes identify the exact code used by browser runs.

`tools/test-electron-ipc-v14.mjs` uses the actual production main process,
preload and origin checks under Linux Electron. The documented AXIOM_SELF_TEST
mode skips single-instance Unix socket locking, which the environment blocks.
Its historical test callback is replaced by the narrow test harness. Renderer
context isolation and sandbox preferences remain enabled and Node integration
remains off; the environment requires the runtime's `--no-sandbox` argument,
so this check does not establish operating-system sandbox execution.

Native filesystem tests use real temporary files. Package tests validate
archive paths, hashes, dependencies, caching and TeX resource isolation. Font
tests cover file formats, limits, paths and response validation. Actual PDF
fixtures check output, not merely generated LaTeX strings. Optional Mathpix
recognition uses mocked responses during development; no user API key or live
image upload is required.

## Windows installer verification

`tools/build-windows-isolated.py --download-official` takes a frozen production
snapshot and downloads checksum-pinned upstream Electron and NSIS tools within
the same isolated build. `tools/verify-windows-package.cjs` compares every
production file in the ASAR and every extracted NSIS payload file against the
build snapshot. Unchanged Electron runtime files must match the official
archive manifest. Windows AMD64 headers, executable version resources,
installation scope, upgrade identity and ASAR integrity resources are checked.

The final evidence is written to `tests/windows-package-verification.json`,
`tests/frozen-production-source.json`, `tests/build-toolchain-integrity.json`
and `INSTALLER-SHA256.txt`. The installer ZIP is then reopened; its CRC and the
embedded EXE checksum must match the extracted-package verification report.
Reports from a previous version are not evidence of a completed v1.4 build.

This is an unsigned Windows x64 installer cross-built in Linux. It is not
installed or executed on a Windows machine in this environment. Chromium and
Linux Electron checks do not establish Windows installation, upgrade behavior,
file dialogs or a certificate-backed publisher identity.

## User-visible limits

Core editing and bundled TeX assets work offline. Extra packages need a
compatible TeX Live 2023 package or an existing cache; external executables,
shell execution and arbitrary XeLaTeX/LuaLaTeX projects are unsupported. A
network or package failure keeps editable source and reports the problem.

Imported TTF/OTF files support UI and Live. PDF uses the bundled PDFLaTeX font
choices; it does not convert arbitrary desktop fonts. Paid fonts require a
license obtained from their vendor. Local PDFs keep their original bytes;
their files must be reopened after restarting. Vault deletion preserves
unrelated files and imported originals while backing up managed data first.

See README.md for these controls, exact limits and storage behavior.
