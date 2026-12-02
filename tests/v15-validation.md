# AxiomaTeX 1.5.0 validation

The version 1.5 application passed the checks below on the release source.
The reports contain the individual assertions, scope, and failures rather than
only a completion count. The browser suites use the actual bundled PDFLaTeX
worker and PDF.js; exported PDFs are also inspected independently.

## Completed release checks

| Check | Result | Evidence |
| --- | --- | --- |
| Complete Node suite, 25 test files | 274 passed; none failed or skipped | `tests/v15-node-suite.txt` |
| Integrated application workflows | 20 passed; no page errors, console errors, missing assets, or external requests | `tests/v15-browser/runtime-results.json` |
| Editor indentation, pairing and selected-text shortcuts | 15 browser workflows passed | `tests/v15-editor-assist/results.json` |
| Protected editor/package regressions | 18 browser workflows passed | `tests/v15-editor-packages-regression/results.json` |
| Note-link editor regressions | 12 browser workflows passed | `tests/v15-editor-links-regression/results.json` |
| Offline English dictionary and spelling | 12 browser workflows passed | `tests/v15-language-browser/report.json` |
| PDF highlights, including dark exported paper | 10 browser/PDF/Poppler workflows passed | `tests/v15-pdf-highlights/report.json` |
| Offline Beamer compiler fixtures | 11 passed | `tests/v15-beamer/report.json` |
| Beamer interface, shared editor features and recovery | 18 browser workflows passed | `tests/v15-beamer-ui/report.json` |
| Production Linux Electron main/preload and presentation fullscreen | Passed | `tests/v15-linux-electron/ipc-report.json` |

The component Node tests are included in the 274 total, not additional tests.
Browser reports retain source hashes where supported. Screenshots, PDFs and
compiler logs are beside their respective reports. The final integrated run
completed its 20 named workflows in approximately 65 seconds.

The integrated workflows exercise branding and compact Concept maps wording;
actual mouse selection before bold/italic/enumerate wrapping; Source and Live
pairing and tab depth; right-click dictionary lookup and a real spelling
correction; PDF mouse selection, exported highlight annotations and double-click
navigation back to Live; package/preamble synchronization; pane minimization,
size restoration and drag reorder; selectable local PDFs and PDF file drops;
linked-note deletion and undo; dark/default/custom appearance; vault deletion
cancellation; and Beamer frame editing, drag order, search, export, presentation
and persistence. Beamer PDF double-click selects the corresponding Live word.
Note Taking is again the first workspace after reopening the saved vault.

The exported note and Beamer PDFs contain actual printable `/Highlight`
annotations with appearance streams and text quadrilaterals. They retain
selectable text. The Beamer export verifies the actual reordered page text,
4:3 size and selected appearance; the complete `.tex` export carries its
compilation settings. Focused highlight checks also cover reflow, zoom,
stale/deleted anchors and visible highlight fill on pure black paper.

The focused Beamer fixtures cover overlays and exact physical-page/frame
mapping, backward overlay navigation, `\allowframebreaks`, fragile/verbatim
content, nested blocks/lists, cross-frame references, several fonts/themes,
16:9/4:3/16:10 geometry, and offline compilation. Interface checks also cover
real image upload/caption/PDF inclusion, package and preamble synchronization,
shared Live widgets and note links, theme-following versus custom colors,
ambiguous/stale PDF navigation, and an 80-frame searchable list. A failed-save
fixture verifies that unsaved frame body and preamble edits remain in the
backup, workspace changes are blocked, and a subsequent retry saves them.

## Native identity and fullscreen

The prior application startup sequence was run with Electron 44.2.0. It resolves
`userData` to the app-data directory plus `Axiom Notes`.
`desktop/app-identity.cjs` preserves that exact directory and Chromium
`sessionData` before setting the visible name to AxiomaTeX. Its focused tests
also restrict profile redirection to explicit self-test mode.

The Linux Electron integration test seeds that legacy directory with a real
saved vault, launches the production main process and preload, and verifies
the original note ID and source. Native package/font calls work, including 718
bundled TeX font resources. A real note compilation produces a 75,279-byte PDF.
Context isolation and the sandbox preference remain enabled, and Node
integration remains disabled in the renderer.

The same native test opens a real Beamer deck and invokes its actual Present
button with `executeJavaScript(..., true)` to provide a user gesture. The
production permission handlers deny `automatic-fullscreen`, grant ordinary
`fullscreen` only to the application main frame, and emit both native
`enter-html-full-screen` and `leave-html-full-screen` events. The preview becomes
`document.fullscreenElement` and exits successfully. Observed unrelated
permissions remain denied. The permission tests additionally reject foreign
origins, other webContents, subframes, missing details, and destroyed windows.

## Installer release gate

`tools/build-windows-isolated.py --download-official` snapshots the production
source into an isolated build directory and verifies pinned official tool
archives. An optional cache is accepted only after exact checksum checks before
and after copying. The build extracts the actual NSIS installer payload and
compares it with the generated application. It checks all allowlisted ASAR
content, PE architecture and branded metadata, ASAR integrity, unchanged
Electron runtime files, uninstaller metadata, and the existing upgrade identity.
Source changes during the build or mismatched output bytes reject the release.

The installer-specific results and exact checksum are recorded in:

- `tests/windows-package-verification.json`: application and installer metadata,
  matched source/runtime/payload files, and preserved upgrade identity.
- `tests/frozen-production-source.json`: hashes of the production source used.
- `tests/build-toolchain-integrity.json`: official toolchain provenance and hashes.
- `INSTALLER-SHA256.txt`: the hash of `AxiomaTeX-Setup-1.5.0-x64.exe`.

Use the 1.5.0 metadata in those reports when checking this release. The installer
ZIP helper checks both the verified installer hash and the extracted ZIP member;
the source ZIP helper checks archive CRCs. Packaging is performed after source
freeze and installer verification, so the source archive includes current
release evidence. The app ID remains `org.axiomnotes.app`, the NSIS GUID remains
`79b3cda7-901e-5580-9e51-a30b0a0bf17c`, and uninstall preserves application data.

## Scope and limits

The browser harness substitutes explicit fixtures for native dialogs/filesystem
operations and optional OCR responses. It does not establish live Mathpix
service behavior, internet package/font acquisition, or native Windows dialogs.
The Linux Electron test uses the production main/preload and real vault storage;
its documented `AXIOM_SELF_TEST` mode skips the unsupported single-instance Unix
socket, and this environment requires CLI `--no-sandbox`. Checking application
sandbox preferences does not establish operating-system sandbox effectiveness.

The Windows installer is cross-built and statically/extractively verified.
It has not been installed or executed on Windows in this environment, so an
actual Windows upgrade has not been exercised. The installer is unsigned.

The historical version 1.4 validation record is retained as
`tests/v14-validation.md`; its results are not counted as new 1.5 results.
README.md describes supported package/font behavior, imported Beamer source
limits, dictionary scope, and highlight anchoring behavior.
