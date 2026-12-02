# AxiomaTeX 1.7.0 validation

## What was corrected

The previous tab editor projected slide bodies from a full source document,
but document/frame completeness could still lock its controls. Version 1.7
owns those envelopes. Old saved decks and advanced-source fragments receive
missing document/frame wrappers automatically. The regular Source preamble
exposes user packages, macros and title fields without the generated class or
appearance block. No manual Restore endings action is required.

Each slide has protected body boundaries. Incomplete expressions remain editable
without disabling add, delete or reorder. Incomplete macros and code examples
cannot absorb later slides, including after reopening unprotected older source.
Recovery preserves the original source as a downloadable vault metadata record.

Pasting a single frame inserts its body at the selection. Pasting a whole deck
or multiple frames offers a separate presentation, keeping the current one.
Verbatim content automatically gets Beamer's fragile option in the compilation
and export copy. Errors carry a frame identifier when possible, and Edit slide
opens that frame's Source view. Deleting the last slide clears stale preview
content and leaves the add control available.

A long-deck check exposed repeated parsing during import: 200 frames took about
2 seconds locally. Batch protection reduced the measured time to about 39 ms.
A 500-frame fixture verifies all content and idempotent saved-source recovery.

## Checks on this release

| Check | Result | Evidence |
| --- | --- | --- |
| Node suite, 27 files | 300 passed, zero failures or skips | `tests/v17-node-suite.txt` |
| New managed-slide application workflows | 11 passed | `tests/v17-managed-ui/report.json` |
| Title page, blocks, rendering and compact UI | 14 passed | `tests/v17-beamer-ui/report.json` |
| Existing Beamer editor, image, highlight and persistence workflows | 18 passed | `tests/v17-beamer-regression/report.json` |
| Integrated Note Taking and Beamer workflows | 20 passed | `tests/v17-browser/runtime-results.json` |
| Existing offline PDFLaTeX fixtures | 12 passed | `tests/v17-beamer/report.json` |
| New wrapper-free compilation, code and error recovery fixtures | 8 passed | `tests/v17-managed-engine/report.json` |
| Production Linux Electron startup, legacy vault and native fullscreen | Passed | `tests/v17-linux-electron/ipc-report.json` |

The 63 browser workflows use the actual offline PDFLaTeX worker and PDF.js.
They check rendered text and physical PDF page order, not a mock rendering
result. Native dialogs/storage and optional OCR use explicit local fixtures.
Page/console errors and missing application assets are absent from the reports;
served production hashes are compared with the source used for the installer.
Screenshots and exported PDF/TeX files accompany the reports.

The focused tests include opening a persisted incomplete deck without clicking
a repair button, downloading its original source, editing packages/macros
without a class declaration, body-only Source and Live edits, pasting frame
wrappers, editing an incomplete slide while adding and dragging other tabs,
error navigation, automatic fragile code, applying a body-only advanced-source
fragment, deleting the final tab, importing pasted presentations, PDF/TeX export
and restart persistence. Existing tests cover title pages, block variants,
80-tab search, two-pane synchronization, failed saves and retry, images with
captions, wiki links, PDF highlights and source navigation, themes, pane
resize/reorder/minimize, fullscreen, overlays and cross-frame references.

The topbar remains 54 pixels and note title 23 pixels at the tested desktop
viewport. More and Packages expand in normal flow. Title metadata and paste
import use dialogs opened only when needed. Narrow workspace screenshots
verify that the slide page fits its pane and content remains available.

## Native desktop and installer

The production main/preload ran under Linux Electron 44.2.0 with a real legacy
Axiom Notes profile. Note identity/content survived, real PDFLaTeX produced a
75,279-byte note PDF, font/package IPC worked, and 718 bundled font resources
crossed the native boundary. The production permission handlers allowed the
user-triggered Beamer fullscreen flow and denied unrelated permissions.

Upgrade identity remains `org.axiomnotes.app`, with NSIS GUID
`79b3cda7-901e-5580-9e51-a30b0a0bf17c`. userData and sessionData continue to use
the legacy Axiom Notes directory. The installer contains no user vault, uninstall
retains application data, and startup remains Note Taking mode.

The Windows build snapshots production source and verifies cached official
Electron, NSIS and 7zip tools. It extracts the actual installer and application
payload, then matches every production ASAR and runtime file. PE architecture,
version, product name, icon, ASAR integrity, licenses, embedded uninstaller and
upgrade identity are checked. A source/payload mismatch fails the release gate.

Release evidence: `tests/windows-package-verification.json`,
`tests/frozen-production-source.json`, `tests/build-toolchain-integrity.json`,
and `INSTALLER-SHA256.txt`. The installer ZIP contains the EXE and installation
instructions; embedded EXE hash and ZIP CRC are verified. The complete source
ZIP is CRC-tested and includes these reports.

## Scope limits

The Windows installer is cross-built and inspected; it has not been installed
or executed on Windows here. It is unsigned. The Linux Electron test requires
`--no-sandbox` in this environment and uses the documented self-test switch to
skip its unsupported single-instance socket. This does not establish OS sandbox
effectiveness or live OCR/internet service behavior.

Coverage is representative mathematics/physics editing, not arbitrary TeX
programs. Imported generated, conditional, included or grouped frames remain
in advanced source with restructuring disabled when their ordering cannot be
determined safely. A genuine error inside slide content or user macros still
needs editing; the app supplies structural wrappers rather than guessing the
intended mathematics. Existing limits remain 2,000 frames subject to 250,000
source characters per presentation and 5 MB of vault text. Earlier-version
reports remain in the archive; only the checks above count toward this release.
