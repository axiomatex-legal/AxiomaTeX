# AxiomaTeX 1.6.0 validation

This release fixes a reproduced frame-boundary corruption bug: appending an
unfinished backslash or a comment to the frame body could consume its hidden
closing command. Subsequent edits could then remove structural endings.
Frame/document envelopes are now tracked independently of unfinished inner
math, macro definitions and verbatim environments. The editable body has protected boundary whitespace
and paired TeX comment markers and a guard so incomplete macro/verbatim text cannot consume the envelope, and a leading brace group is not mistaken for a subtitle.
A recovery action adds missing frame/document endings, with an Undo.

The compile session also now broadcasts its final idle state on both success
and failure. This fixes the Compile button remaining disabled after an error.
The last successful PDF is preserved, stale export is blocked, and the first
error or structural diagnostic is visible without opening the entire log.

## Checks run on this release

| Check | Result | Evidence |
| --- | --- | --- |
| Node suite, 26 files | 284 passed, zero failures/skips | `tests/v16-node-suite.txt` |
| New title-page, rendering, recovery and compact UI workflows | 14 passed | `tests/v16-beamer-ui/report.json` |
| Existing Beamer editing, image, highlight and persistence workflows | 18 passed | `tests/v16-beamer-regression/report.json` |
| Integrated Note Taking and Beamer workflows | 20 passed | `tests/v16-browser/runtime-results.json` |
| Actual offline PDFLaTeX compiler fixtures | 12 passed | `tests/v16-beamer/report.json` |
| Production Linux Electron startup, legacy vault and native fullscreen | Passed | `tests/v16-linux-electron/ipc-report.json` |

The 52 browser workflows use the actual offline PDFLaTeX worker and PDF.js.
The browser reports contain no page/console errors or missing assets. Served
application hashes were compared with the final source. Screenshots and PDF
exports accompany the reports. The new UI checks cover real title-page text,
metadata/preamble synchronization, block/alert/example previews, selection
wrapping, character-by-character environment entry, missing-ending recovery,
compile-error recovery, physical page order, dark 4:3 export, native browser
fullscreen, and fit after narrowing the workspace to 900 pixels.

The topbar measured 54 pixels at the tested desktop viewport; the note title
measured 23 pixels. The Beamer toolbar expands More in document flow, reserving
space instead of covering the editor. Title metadata uses a modal dialog and a
separate Live title card; Source retains the actual title-page command.

The regression suite covers images/captions/attachments, selectable PDF text,
exported highlight annotations, PDF-to-Live navigation, overlay page mapping,
package/preamble synchronization, tab and pane dragging, 80-frame search,
minimize/restore, theme changes, and failed-save retention/retry. The earlier
single-frame fixtures explicitly remove the new optional title page. The new
suite separately verifies the default title page and its persistence.

Offline compiler fixtures include nested blocks, fragile/verbatim frames,
overlays, frame breaks, cross-frame references, and multiple themes, fonts and
aspect ratios. This is coverage of representative workflows, not a claim that
arbitrary TeX programs or all external packages have been tested.

## Native desktop and upgrade identity

The production main/preload ran under Linux Electron 44.2.0, with a real legacy
vault seeded in the Axiom Notes profile. The note ID and content survived;
real PDFLaTeX produced a 75,279-byte note PDF. Font/package IPC worked and 718
bundled TeX font resources crossed the native boundary. Beamer entered and
exited native HTML fullscreen through the production permission handlers.
Unrelated and automatic-fullscreen permissions remained denied.

The application ID remains `org.axiomnotes.app`, the explicit NSIS GUID remains
`79b3cda7-901e-5580-9e51-a30b0a0bf17c`, and both userData and sessionData continue
to use the legacy Axiom Notes directory. The installer contains no user vault.
Uninstall retains application data. Startup remains Note Taking.

## Installer verification

The release build snapshots the production source, checks exact hashes of
cached official Electron/NSIS/7zip tools, and builds in an isolated directory.
It extracts the actual NSIS installer and embedded application payload, then
matches all production ASAR files and runtime files. PE architecture, version,
product name, icon, ASAR integrity, license sidecars, embedded uninstaller and
upgrade identity are checked. A changed source or mismatched payload fails the
release gate. Final evidence is included in:

- `tests/windows-package-verification.json`
- `tests/frozen-production-source.json`
- `tests/build-toolchain-integrity.json`
- `INSTALLER-SHA256.txt`

The installer ZIP contains the EXE and installation instructions; its embedded
EXE hash and ZIP CRC are checked. The source ZIP is CRC-tested and includes the
current release verification reports.

## Scope limits

The Windows EXE is cross-built and inspected, but has not been installed or
executed on Windows here. It is unsigned. Browser harnesses use explicit local
fixtures for native dialogs/storage and optional OCR, so they do not establish
live Mathpix or internet download service behavior. The Linux Electron test
uses the production main/preload with the documented self-test switch to skip
the unsupported single-instance socket, and requires `--no-sandbox` in this
build environment. Its sandbox preference check is not an operating-system
sandbox effectiveness test. Historical results remain in the source archive;
only the checks listed above count toward this release.
