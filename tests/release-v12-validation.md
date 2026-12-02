# Axiom Notes 1.2.0 validation

This release adds modular panes, vault folders, editing previews, PDF line
spacing, and image workflows. It preserves the existing application ID,
per-user installation scope, upgrade GUID, and Personal vault location.

## Automated source and native checks

**109 Node tests passed.** `tests/node-v12-results.txt` records the combined
suite: the previous scanner, context, package, layout and graph cases; six new
spacing/attachment/hover/float cases; nine image-source and validation cases;
and 27 native vault, attachment, export, OCR authorization and credential cases.

Native filesystem tests use real temporary directories and files. They cover
legacy migration, folder scanning without overwriting imported originals,
managed `.tex` writes and backups, external edit conflicts, stale vault tokens,
image signatures/dimensions, path containment, attachment filename collisions,
source export with adjacent images, and oversized folder rejection. OCR tests
inject responses and an encryption adapter; they do not send images or use a
real API key. See `tests/native-v12-results.txt` and the corresponding test files.

## Real PDFLaTeX checks

The actual bundled WebAssembly PDFLaTeX engine passed the 17 previous compiler
cases again, including mathematics/physics packages, font sizes, source-order
contexts and full-document references. Eleven new cases passed in
`tests/v12-tex/verification.json`, with inspectable PDF/TeX/log evidence:

- Line spacing 1.0, 1.12, 1.5 and 2.0 changes actual body baselines. At 12 TeX
  points, measured adjacent-line distances are 14.346 PDF points at 1.0 and
  28.693 PDF points at 2.0. Full documents keep their own layout until an
  explicit override is applied.
- PNG and JPEG images embed in full PDFs and Live figure fragments. Captions
  survive. Extracted image centers agree with the paper center within 0.002
  PDF points in the compiler fixture.
- Attachment files are cleared between jobs. A later job that omits a needed
  image fails rather than reusing another note's image. Traversal paths are
  rejected and the engine recovers for the next valid job.

The offline TeX bundle remains the previously verified 2,202-file bundle.
Fonts, matching sources, and package notices remain included. The transparency
implementation from 1.1 remains in place: Live equations use alpha canvases,
while explicitly requested white/color boxes keep their colors.

## Browser workflow checks

**All 20 integrated workflow checks passed**, with zero page errors, console errors, or external requests. `tests/v12-browser/runtime-results.json` records the final integrated browser
run. The hashes of all 22 served JavaScript/CSS/HTML assets match the final source. It uses a real Chromium 149 browser and the real offline PDFLaTeX assets,
with a filesystem-backed test adapter for native dialogs/operations. It checks
pane replacement, a third pane, independent notes/modes, same-note edits and
Undo, pointer/keyboard resize, zoom/reset, scientific shortcuts, Live/Source
editing previews, exported line spacing, image upload and paste, captions,
centered figures, attachment backups, vault switching and layout persistence,
and protection against unfinished or obsolete work.

`tests/image-workflow-browser/results.json` records 12 additional image-dialog
browser checks, including explicit conversion consent, editable review,
cancellation, stale note/source/vault contexts, ordinary versus image paste,
WebP conversion, OCR payload resizing, local validation, and service-error
fallback. These tests use simulated recognition responses; the live Mathpix
service was not called. Selected screenshots and exported PDFs were visually
reviewed. Test notes and runtime profiles are excluded from the source archive.

## Windows package verification

`tests/windows-package-verification.json` records the final extracted installer
checks: all 39 production files and all 77 extracted payload files match, and all 72 unchanged runtime members match the official manifest. `INSTALLER-SHA256.txt` identifies the final installer. Production files
inside the ASAR are compared byte for byte with the source, and the extracted
NSIS payload is compared with the staged application. Unexpected archive and
runtime files are rejected. Version resources, the unchanged upgrade GUID,
per-user scope, note retention, and Electron ASAR integrity metadata are checked.

The release uses Electron 44.2.0 and electron-builder 26.15.3. A fresh official
runtime download was unavailable in this environment, so the verified previous
installer supplies the unchanged runtime and custom NSIS plugins. All unchanged
runtime members match the official Electron distribution manifest. The prior
customized executable is verified before its application version and ASAR
integrity resources are updated. Canonical's verified NSIS 3.09 compiler builds
the English-language installer. `WINDOWS-BUILD.md` and toolchain reports document
this recovery route as well as the normal upstream build route.

This is an unsigned Windows x64 installer. It was **not executed on Windows**.
Version 1.2 browser tests are not Electron/Windows operating-system tests;
Windows dialogs, OS credential encryption, and installation behavior were not
exercised on a Windows machine here. Historical 1.1 Electron runtime evidence
is retained in `tests/desktop-v11` and is not presented as a new 1.2 test run.

## Scope

LaTeX compiles locally using a finite package set. This is not universal CTAN,
XeLaTeX/LuaLaTeX, arbitrary external-tool, or multi-file project support. Full
PDF typesetting remains authoritative for numbering and page layout. Failed
Live previews retain editable source and an explanation.

Image recognition is optional and requires user-provided Mathpix API credentials
and an internet connection. The app requests explicit consent per image and
requires source review before insertion. Recognition can require corrections;
arbitrary visual diagrams are not reconstructed as editable LaTeX drawings.
