# Axiom Notes 1.2 browser integration evidence

The final run passed **20 integration checks** in Chromium 149.0.7827.0 on Linux,
with no page errors, console errors, or external network requests. The actual
bundled PDFLaTeX worker compiled all Live fragments, preview pages, and PDFs.

`runtime-results.json` records each check, measurements, and SHA256 fingerprints
of the 22 JavaScript, CSS, and HTML assets actually served. Those fingerprints
were compared with the final production files and matched.

The browser Native bridge was an explicit filesystem-backed test fixture. It
exercised renderer workflows against temporary vault JSON and image files. This
run does **not** establish Windows installation, Electron execution, native OS
dialog behavior, or real Mathpix recognition. The independent native tests and
image-workflow tests cover those components' implemented logic separately.

| Workflow | Evidence |
| --- | --- |
| Pane replacement, third pane, graph restoration, independent notes/modes, shared edits, Undo protection | `runtime-results.json`, `12-three-pane-1680x980.png` |
| Horizontal dragging, keyboard resizing, source/Live/PDF/graph zoom and reset | `runtime-results.json` |
| Clickable definition, theorem, align*, and equation environments | `02-shortcut-environments.pdf` |
| Source and Live equation editing hovers, actual re-render after typing, Escape | `03-source-hover.png`, `04-live-hover.png` |
| PDF spacing 1.0 and 2.0, pending 1.5 export, range validation, persistence | `05-export-spacing-1.pdf`, `06-export-spacing-2.pdf`, `06-export-spacing-2.tex` |
| PNG upload and JPEG clipboard paste, Keep/Convert prompt, caption, file-picker cancellation, actual Live/PDF figures | `07-image-choice-caption.png`, `08-live-figure.png`, `09-export-png-jpeg-figures.pdf`, `10-pdf-figures.png` |
| Backup attachment bytes, vault switch/return, layout and zoom restoration, reload | `11-export-vault-backup.json`, `runtime-results.json` |
| Closing/replacing panes during worker startup and asynchronous attachment import | `runtime-results.json` |
| Failed saves in a graph-only workspace; backup before explicitly discarding unsaved edits | `13-unsaved-recovery-backup.json`, `runtime-results.json` |

The measured PDF baseline separation was 14.347 PDF points at 1.0 spacing and
28.692 PDF points at 2.0. Exported PDF bytes matched the current preview's compiled
bytes. PNG and JPEG centers measured 306.0009 and 306.0008 points on a
612-point-wide Letter page. The editing hover had an opaque white background,
measured 116 × 92.17 pixels for the tested aligned expression, and remained
9 pixels above its caret line.

To repeat the run, supply a compatible Chromium executable and a node_modules
directory containing `playwright-core`, with Node, `pdftotext`, Python, and
PyMuPDF available:

```bash
AXIOM_TEST_CHROMIUM=/absolute/path/to/chromium \
CODEX_PRIMARY_RUNTIME_NODE_MODULES=/absolute/path/to/node_modules \
node tools/test-browser-v12.mjs
```

The harness creates local HTTP and Native fixtures. Temporary `native-stub/` and
`exports/` directories are excluded from the distributed source archive;
retained proofs above are sufficient to inspect the final result. The harness
does not call a recognition service.
