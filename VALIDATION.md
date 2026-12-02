# AxiomaTeX 1.21.0 validation

## 1.21.0 Commercial Release Hardening & Native Windows Verification Addendum (`v33`–`v66`)

Following the baseline 1.21.0 Linux validation recorded below (`v32`), this release completed iterative UI Craft, performance, deep stability, CSS specificity/theme, AGPL-3.0 §6(d) compliance, Microsoft Store readiness, Section 5.B/5.C hardening, per-note multi-compiler (`PDFLaTeX`, `XeLaTeX`, `LuaLaTeX`, experimental `TeXyoN`) plus per-note `Auto compile` integration, TeXyoN two-tier near-instant live raster preview, XeLaTeX/LuaLaTeX stress-test fixes (`v64`), third-party attribution & legal documentation reconciliation (`v65`), and **Path A (`GNU AGPL-3.0` + Exclusive Trademark via `TRADEMARKS.md`/`BRANDING-LICENSE.txt` + Solo-Ownership CLA via `CONTRIBUTING.md`)** governance, packaging, and Microsoft Store readiness (`v66`) with **native Windows verification** on 64-bit Windows (`Node 26.13.0`, `Electron 44.2.0` / `Chromium 146`):

| Verification Gate (`v33`–`v66`) | Verified Scope & Status | Authoritative Evidence |
| --- | --- | --- |
| Full Node.js regression suite | **158 test files** (`v1`–`v66`, including `tests/path-a-agpl-trademark-v66.test.mjs` verifying verbatim FSF `GNU AGPL-3.0` in `LICENSE`, `AGPL-3.0-only` package/verifier metadata, `TRADEMARKS.md` / `BRANDING-LICENSE.txt` / `CONTRIBUTING.md` `§7(b)–(e)` contracts, zero contradictory proprietary clauses, Store-clean `docs/MICROSOFT-STORE-EULA.md` SALT override `< 10,000` chars, `About AxiomaTeX` `§5(d)` legal notices, static Python script parity, and `docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md` coverage): **1,420/1,420 passed, 0 failures, 18 standard non-elevated Windows symlink skips** | `npm run test:node` / `tests/section-6-compliance-store-packaging-v59.test.mjs` / `tests/third-party-docs-and-compliance-v65.test.mjs` / `tests/path-a-agpl-trademark-v66.test.mjs` |
| Native Windows live Electron `44.2.0` & packaged `AxiomaTeX.exe` CDP tests | Executed against both dev Electron `44.2.0` and the actual packaged Path A `dist/win-unpacked/AxiomaTeX.exe` (`app.asar`) using isolated temporary `AXIOM_TEST_DATA` profiles: verified all four compiler engines (`pdflatex`, `xelatex`, `lualatex`, `texyon`), live in-app **Settings & export → About AxiomaTeX** `GNU AGPL-3.0` §5(d) + `TRADEMARKS.md` + 4-engine attributions, full `131,752`-char refreshed Path A `THIRD-PARTY-NOTICES.txt` rendering in **Third-party notices**, **0 renderer exceptions**, and PID-scoped **`leaked=0`** process hygiene | Isolated Windows CDP checks (`v56`–`v66`) |
| Production manifest & Windows installer / Store APPX integrity | Refreshed frozen manifests (`tests/frozen-production-source.json` — **1,342** entries; `tests/frozen-build-inputs.json` — **49** entries; `tests/build-toolchain-integrity.json` `packageLockSha256`), verified Path A NSIS installer (`AxiomaTeX-Setup-1.21.0-x64.exe` — **1,341** matched ASAR production files, `AGPL-3.0-only` metadata, all 3 byte-matched sidecars `LICENSE.AxiomaTeX.txt` + `TRADEMARKS.AxiomaTeX.txt` + `THIRD-PARTY-NOTICES.txt`, `v30` packaged-ASAR check passed), and Store `.appx` (`AxiomaTeX-1.21.0-x64.appx` built via `tools/build-windows.cjs --target=appx` with exact bit-for-bit `app.asar` parity with NSIS, all 3 byte-matched sidecars, 5/5 Mauve tiles, updated 4-engine `AppxManifest.xml` `Description`, `runFullTrust`-only capability, zero `elevate.exe`, `v30` check passed, and Partner Center `SertackerTex.AxiomaTeX` / `CN=BDBBBD65-3662-4546-80F4-EADFE878B50B` / `SertackerTex` identity intact). *(Note: On this Windows host without local `python`, source/installer ZIP packaging and manifest CRC/SHA-256 verification executed natively via Node.js `v26.13.0` and PowerShell `.NET ZipFile` with 100% parity to `tools/package-source.py` and `tools/package-installer.py`; all Python scripts remain synced for Python 3.11+ environments.)* | `INSTALLER-SHA256.txt`, `tests/windows-package-verification.json`, `tests/windows-package-verification-summary.json`, `tests/frozen-production-source.json`, `tests/frozen-build-inputs.json`, and `tests/build-toolchain-integrity.json` |
| Isolated development desktop self-test (`desktop/self-test.cjs`) | Executed directly in Electron `44.2.0` (`AXIOM_SELF_TEST=1`) using an isolated temporary profile and output directory: **22/22 checks passed** (offline PDFLaTeX rendering, live click-caret formula editing, PDF layout popover overrides/reset, exports/imports, reload persistence, and zero stray processes) | `desktop/self-test.cjs` |
| Path A (`GNU AGPL-3.0` + Exclusive Trademark + CLA) & `AGPL-3.0 §6(d)` / `GPL-2.0 §3` compliance | Full application licensed under verbatim `GNU AGPL-3.0` (`LICENSE`) with exclusive `AxiomaTeX` / `SertackerTex` trademark & fork-safe brand-asset protection (`TRADEMARKS.md`, `BRANDING-LICENSE.txt`, `AGPL-3.0 §7(b)–(e)`), solo-ownership CLA (`CONTRIBUTING.md`), Store-clean SALT-overriding `docs/MICROSOFT-STORE-EULA.md` (`8,194` chars), complete third-party verbatim license texts (`AGPL-3.0`, `GPL-2.0`, `LGPL-2.1`, `Apache-2.0`, `GUST`, `LPPL-1.3c`, `MIT`, `XeTeX` MIT/X11, `MPL-2.0`, `FreeType`) covering SwiftLaTeX, TeXlyre BusyTeX (XeLaTeX/LuaLaTeX + `texlive-recommended.data`), experimental TeXyoN (`@texyon/wasm@0.2.1` + Artifex MuPDF + dvipdfmx + TECkit), URW Base35, TeX Gyre, DejaVu, BibTeX, and `xz-decompress`, Microsoft Store Policy 10.2.3 / 10.8 / 11.2 readiness, and zero third-party competitor trademarks | `LICENSE`, `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, `CONTRIBUTING.md`, `EULA.md`, `docs/MICROSOFT-STORE-EULA.md`, `app/src/main/assets/THIRD-PARTY-NOTICES.txt`, `PRIVACY-POLICY.md`, `SUPPORT.md`, `docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md`, `docs/COMMERCIAL-DISTRIBUTION-GUIDE.md`, `docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md` |

The exact live SHA-256 digests for the built installer, executable, ASAR, and release ZIPs are maintained outside this prose file in `INSTALLER-SHA256.txt`, `tests/windows-package-verification.json`, and `AxiomaTeX-1.21.0-SHA256SUMS.txt` so verification manifests remain authoritative and free of circular self-hashing.

---

## Baseline 1.21.0 Linux validation record (`v32` historical evidence)

### Scope and release evidence

This release repairs the two reported navigation and scrolling problems. It
uses the supplied outer-measure note and embedded Heine–Borel theorem as exact
fixtures. The delivered 1.20 source was preserved and exercised read only before
the relevant production code changed. This section records fresh 1.21 results;
the 1.20 and earlier records below remain historical evidence.

The existing editor, parser, PDFLaTeX engine, workspace and pane controllers,
routing, native bridge, vault format, and error handling remain. No production
file or feature was removed. The changes are confined to seven existing editor,
cursor-mapping, typesetter, and stylesheet files, plus release metadata,
documentation, and regression tools. There are no dependency upgrades or data
migrations. `tests/v32-preservation.json` records the final comparison.

The environment is Linux with Node 24.19.0, Electron 44.2.0, pinned Playwright
1.62.1, and the existing bundled PDFLaTeX/PDF.js pipeline. Browser fixtures,
actual Linux Electron execution, and extracted Windows payload checks have
different scopes. Native Windows installation, launch, upgrade, and uninstall
were not executed. The installer remains unsigned.

| Gate | Fresh result | Evidence and scope |
| --- | --- | --- |
| Complete process-isolated Node regression suite | **1,204/1,204 passed**, zero failures, cancellations, skips, or todos; 15.829 s | `tests/v32-node.log`; includes the focused source-provenance cases |
| Final functional editor browser collection | **159/159 passed**, zero browser errors | `tests/v32-editor-regressions-final/final-summary.json`; real DOM/editor/controller behavior with synthetic cached preview images where needed |
| Actual rendered Live navigation | **57/57 passed**, zero browser errors | `tests/v32-live-navigation-verified/report.json`; 55 physical glyph clicks plus collapse and background-repaint checks, using actual PDFLaTeX/PDF.js output |
| Complete workspace navigation and scrolling | **18/18 passed**, zero browser errors or external requests | `tests/v32-workspace-navigation/report.json`; actual note, resolved embed, duplicate PDF pane, ordinary wheel input, constrained layouts, and pane lifecycle |
| Delayed preview-image geometry | **Two deterministic cases passed**, included in the 159 editor checks | Final collection's `focusout-context/report.json`; response held through collapse, zero-height control, reserved geometry, identical final image pixels |
| Build-input and source-package boundary fixtures | **8/8 passed** | `tests/v32-build-inputs.log`; retained strict production/build input rules |
| Static archived ESM checker fixtures | **6/6 passed** | `tests/v32-source-closure-tests.log`; parser-only import/export target checks, including URL-escaped filenames |
| Production Linux Electron startup, IPC, and compiler | **Passed**, zero browser errors; 75,279-byte Note PDF and 718 font resources | `tests/v32-linux-electron/ipc-report.json`; actual main/preload, local PDF compilation, preserved legacy profile/source, and Beamer fullscreen entry/exit |
| Windows installer and extracted payload | **Passed**: 1,313 production files, 41 build inputs, 104 extracted payload files, and 72 unchanged official runtime files | `tests/windows-package-verification.json`; frozen production/build inputs, pinned runtime, metadata, icons, NSIS, uninstaller, and payload hashes |
| Exact extracted-ASAR module loading | **Passed**, eight ESM imports plus the native save gate; 28 packaged files unchanged | `tests/v32-packaged-modules.json`; host Linux Electron loads the actual extracted modules, including the new cursor and embed mapping exports |
| Final source and installer archives | **Verified after documentation freeze; see the delivery receipt** | ZIP CRCs, frozen manifests, embedded executable identity, relative ESM closure, and the separate delivery checksum receipt |

Counts in different rows are not a single additive total. The two delayed-image
cases are included in the functional collection. The 61 selected source-mapping
unit cases are included in the complete Node suite. Actual browser scenario
checks have a different scope from model tests.

## Exact supplied fixtures and actual compilation

The fixture files retain the supplied text, commands, source indentation,
spelling, mathematical statements, and original embed reference. This work did
not revise the proof or flatten the embedded note into the host source.

| Fixture | UTF-16 characters | SHA-256 of retained UTF-8 source |
| --- | ---: | --- |
| `tests/fixtures/v32-navigation/outer-measure.tex` | 7,653 | `d0110ce240382aad80cb6e8c85d3749fc0cf274e3c82c3c6a5abd3e69fa6b2d9` |
| `tests/fixtures/v32-navigation/heine-borel.tex` | 200 | `5f3e8fa289b107d2bb89dea77d549aa1468e343d402341baad73cf510a00010e` |

The fixtures use a separate test preamble containing `relsize` and
`\newcommand{\eps}{\varepsilon}`, corresponding to the sample's commands.
That setup was not inserted into or used to rewrite either supplied source.
The compiler used the already verified offline package cache.

The focused navigation run performed three successful actual fragment batches.
Its two supplied-note compilation inputs are byte-identical to the baseline;
the additional batch exercises generated headings, optional titles, and nested
proof words. The compiler-input hashes are in
`tests/v32-live-navigation-verified/compile-input-integrity.json`.

The complete workspace run completed 24 successful engine jobs, including five
document results and nine fragment batches. The host note produced an actual
six-page, 157,671-byte PDF. Independent PDF text extraction found both the unique
embedded theorem sentence and the last supplied proof sentence. The original
reference and both source strings remained exact in memory and saved storage.

The duplicate pane remained on the same note in PDF mode at `scrollTop = 1100`
throughout the 18 operations. Its initial and final PDF bytes were identical:
`47ac470a7965e683c74091b3953b7313719bac2d57b4428a4bbf2d766a6419cf`.
This is an identity check within the workspace run, not a claim that every PDF
binary from separate compilation sessions must have the same metadata.

## Cursor correspondence findings

### Whole-block map loss around an embed

The existing embed renderer supplies an expanded preview plus a source map back
to the host note. The old editor explicitly discarded the glyph cursor map for
any token with `renderSource`. In the supplied example, one such token is the
entire 5,048-character `enumerate` containing the long proofs and the embedded
theorem. Ordinary host text throughout that block therefore used an approximate
source-line fallback, even when measured PDF glyph positions were available.

The correction reuses the existing expansion provenance. Measured host glyphs
retain their rectangles and map back to their original host offsets. Generated
embedded content maps to the original reference span; it does not become
editable foreign source in the containing note. Standalone embed controls and
source ownership remain unchanged.

| Printed position in the supplied note | Expected source offset | 1.20 result | Final 1.21 result |
| --- | ---: | ---: | ---: |
| Word after the definition's first equation | 401 | 401, visible | 401, visible |
| Word in the second property before its proof | 2051 | 2051, caret below the viewport | 2051, visible |
| First countable-set proof | 2714 | 4157 | 2714, visible |
| `Recall the following` immediately before the embed | 5650 | 5169 | 5650, visible |
| Host prose immediately after the embed | 5790 | 5704 | 5790, visible |
| Last host sentence in the nested proof | 7448 | 7556 | 7448, visible |

The final actual-render gate contains 14 explicit prose/math probes, 36 unique
literal-word probes distributed across the rendered document, five generated
heading/title/nested-word probes, and two collapse/repaint checks. Click
coordinates are derived from independently measured PDF text runs and glyph
advances. Expected source positions come from the original fixture text. The
harness does not pick entries from `cursorMap` and use those same entries as
both the target and expected answer.

All 55 physical clicks restore the expected collapsed source selection, keep
the native caret visible, and leave source serialization unchanged. The two
additional checks concern the visible rendered passage after focus is outside
the editor; an unfocused native caret is not expected to remain visible there.

### Generated headings and mathematical commands

Known generated environment headings previously could consume matching body
text during alignment. A literal body word `Definition` could bind to the
generated heading instead of its own occurrence. The correction adds source
provenance for verified standard headings and punctuation. Optional theorem
titles supplement the heading; optional proof titles replace the default proof
label. The actual first-character case also exposed an empty text-node boundary
that had a zero-sized native caret rectangle. Restoration now prefers the
following nonempty editable text at that same exact source offset.

The map now recognizes named infimum/supremum operators and literal zero-argument
aliases such as the supplied `\eps`. Printed output maps to the command
invocation, never into the preamble. Declaration order, local scopes, aliases
resolved at invocation, unsupported redefinitions, cyclic definitions, bounded
expansion, comments, verbatim content, optional titles, custom theorem ownership,
changed proof labels, and spaced language-package syntax have focused tests.

Supplementary characters retain their complete UTF-16 source spans. String
search offsets in the existing long-fragment matcher are translated back to
character indices, with an explicit forward-progress condition. This closes a
draft-only stall caught by the new Unicode regression before release. The
existing 4,000,000-cell small alignment limit, 60-glyph look-ahead, and 600-source-
character search window remain. The stall regression runs in a child process
with a five-second timeout so a future failure cannot hang the suite.

The complete selected mapping unit run is **61/61 passed**: 46 provenance cases,
six embed/navigation cases, and nine existing callout/cursor cases. These are included
in the full 1,204-test result.

## Scrolling findings

### The line-number overlay preserved obsolete document space

The old gutter lived inside the scrolling viewport and positioned itself at
`scrollTop` with the viewport's height. Its bottom edge could preserve a former
scroll range after Live content contracted or Source replaced it. Removing only
that overlay in the baseline immediately released the empty range, isolating
the cause. The correction places the overlay beside the viewport under its
existing parent. It retains line numbers, current-line/indent guides, wrapping,
zoom, border alignment, detached attachment, reparenting, and cleanup.

| Reproduction | Before | Final corrected behavior |
| --- | --- | --- |
| Isolated deep Live → Source, 418 px viewport | Outer top 6,791 px; scroll height 7,209 px | Outer top 0; scroll height 418 px |
| Long Live content becomes short | Outer top 7,836 px; scroll height 8,254 px | Outer top 0; scroll height equals the 418 px viewport |
| Complete workspace Live → Source, 660 px viewport | Outer top 4,039 px; scroll height 4,699 px; textarea displaced −4,039 px | Outer top 0; scroll height 660 px; textarea displacement 0 |
| Find and Commands open in the complete workspace | Outer top remained 4,039 px | Outer top remains 0 |

### Source had two scrolling owners

The Source textarea retained a 200 px minimum height while its containing
viewport also scrolled. A short pane could therefore contain two independent
scroll ranges. Visible Source now uses `overflow:clip` on the containing
viewport and a bounded native textarea with `min-height:0` and contained wheel
overscroll. Live and PDF retain their existing scrolling owners.

In the 118 px isolated viewport, the old textarea remained 200 px tall and wheel
input at its end moved the outer viewport 82 px. The corrected textarea fits
118 px and the outer viewport remains at 0. In the actual narrow workspace,
the textarea now fits the available 186 px instead of remaining 200 px tall.

### Revealing and collapsing tall blocks changed their height

Restoring an exact source offset was insufficient when the newly editable block
became much taller than its rendered image. Keeping the previous pixel offset
could leave the caret well below the visible editor. The click path now anchors
the restored caret near the pointer and adjusts only the current editor's
viewport. It accounts for pane scaling and horizontal visibility.

On focusout, a visible source caret is related back to its rendered glyph. This
preserves the passage while the block contracts. An offscreen old caret does not
pull the viewport back after deliberate scrolling. Refused paints, composition,
uncommitted native edits, and inactive panes do not apply an unrelated anchor.
Subsequent background paints retain the resulting position.

The actual focused fixture's pre-embed passage returns at approximately
`y = 304.49` in a viewport spanning `13–711`, rather than moving above it.
The complete workspace independently keeps the same passage visible, including
late proof text in a short pane. Minimize/restore preserves a confirmed nonempty
source selection `[7172, 7182)` and the peer PDF's reading position.

### A preview image could briefly have zero height before decoding

A final actual-render repetition exposed an intermittent geometry race.
Responsive display images use `height:auto`. Replacing an image node could
therefore report zero height before its cached data URL decoded, just when the
collapse code measured the glyph position. The editor now reserves the known
`widthEm / heightEm` aspect ratio immediately. No asynchronous scroll correction
or additional compiler pass was added.

The deterministic test holds an HTTP image response through focusout. With only
the reservation disabled as a diagnostic control, the pending image is 0 px
tall; decoding grows it to 588 × 1008 px and moves the target to `y = 759.125`,
outside the `17–475` viewport. With the reservation enabled, the pending image
already occupies 588 × 1008 px while its natural size is still zero. The target
stays at `y = 209.125` both before and after decoding. Loaded dimensions and
rasterized image pixels are identical in both variants.

This control isolates the new layout reservation; it is not mislabeled as an
untouched 1.20 application run. The original three collapse tests also pass at
normal/enlarged text sizes and after deliberate scrolling away from the caret.

## Regression scope and honest test classification

The final 159-check browser collection covers native prose (18), selection (13),
functional completion (7), indentation (14), editor tools (20), gutter/shortcut
UI (14), Live embeds (8), typed links (16), assistance (19), protected preamble
(18), scroll ownership (7), and collapse/image geometry (5). It records all 18
relevant production hashes and confirms they were unchanged during the run.
The same hashes identify the final editor and mapper used in the actual-render
and workspace gates.

The historical completion CPU-profiler/latency case was intentionally excluded
from this functional collection; all seven functional checks remained. The
selection harness's incidental elapsed field was also omitted while retaining
every functional assertion. Canonical historical harnesses remain unchanged.
`tools/test-editor-functional-v32.mjs` records the exact functional execution
copies and their hashes. This release makes no new general performance claim.

An early narrow-window test tried to click at `x = 562.96` when the editor ended
at `555.36`; that hit the divider. Its result was invalid test setup. The final
workspace harness requires visible client-box containment and an independent
`elementFromPoint` ownership check before clicking visible prose in the same
late sentence. It never repairs scroll or selection after the tested action.
The first baseline therefore contains eight valid product reproductions plus
one invalid narrow setup, not nine valid product failures. Earlier reports and
the correction record remain under
`tests/v32-workspace-navigation-initial-candidate/setup-correction.json`.

## Compatibility and remaining limits

The seven modified production files are `editor.mjs`, `fragment-cursor.mjs`,
`embed-live.mjs`, `typesetter.mjs`, `editor-gutters.mjs`, `editor-gutters.css`, and
`style.css`. The typesetter change supplies the already-effective preamble to
the existing cursor mapper; compiler inputs and ownership remain unchanged.
The existing app/workspace controllers, routes, desktop IPC, storage schema,
save behavior, drawing modules, and rehearsal modules remain in use.

The complete `app` and `desktop` source-tree comparison contains 1,316 files in
each version: 1,309 are byte-identical and exactly seven changed. No files in
those trees were added or removed. All 11 drawing-named files and all three
rehearsal-named files are byte-identical. `package.json` differs only in its
release version; the lockfile differs only in its two release-version fields.
All 285 pinned dependency records are unchanged. This source-tree inventory is
broader than the 1,313 production files selected for the Windows payload.

The source is authoritative. Arbitrary macros, graphics, automatic numbering,
or other generated output may not have one unique editable character. Known
provenance is used where available; otherwise the prior bounded fallback
remains. The tests establish the recorded fixtures and regression cases, not
universal character-perfect inversion of all possible LaTeX packages. Large
numbers of interleaved macro redeclarations still require context work; no
new zero-lag guarantee is made for that case or for large vaults.

The existing three workspace modes and the 10,000 logical-line / 2,000,000
UTF-16-character document limits remain. No earlier feature was removed to
obtain these results. The earlier performance measurements, limits, and
workflows remain in the historical sections below.

## Release packaging boundary

The final Windows artifact is cross-built with the pinned official toolchain,
then extracted and compared with frozen production/build inputs. Actual Linux
Electron startup and actual extracted-ASAR imports are execution evidence for
their respective scopes. They do not constitute Windows installation or a
native Windows application run. The build-environment headless/no-sandbox
switches do not change the application's production sandbox preferences.

Source and installer ZIPs are verified after documentation freezes. The source
checker validates ZIP CRCs, ESM syntax, and relative static import/export target
closure. It does not execute the archive or validate dynamic imports and bare
dependencies. The separate delivery receipt records final ZIP hashes and the
embedded executable identity, avoiding a self-referential archive checksum.
The build-phase `v32-release-gates.json` predates ZIP packaging; its archive
flags describe that earlier phase. The final delivery receipt records the
completed archive checks.

---

# AxiomaTeX 1.20.0 validation — historical record

## Scope and release evidence

This corrective release addresses the four reported problems: editor and vault
lag, duplicate Live/PDF rendering, simplified command/theorem/package workflows,
and indentation of inserted environments. The investigation preserved 1.18 and
1.19 sources and recorded failing cases before changing the relevant production
paths. Expected failures in those baseline reports are reproduction evidence,
not successful release gates.

The existing three workspaces, editor, parser, PDFLaTeX engine, pane controllers,
native bridge, vault format, error reporting, and installation identity remain.
The 1.19 rehearsal and drawing additions remain available. There are no feature
removals, dependency upgrades, new document schemas, or replacement storage
services in this release.

The test environment is Linux, with the Node 24.19.0 test runner, Electron
44.2.0 (embedded Node 24.20.0), Chromium 151.0.7922.34, pinned Playwright
1.62.1, and the existing bundled PDFLaTeX engine. Filesystem fixtures use temporary vaults. Browser tests with a controlled
native bridge, real Linux Electron IPC tests, and Windows payload inspection are
distinguished below. Native Windows installation, launch, upgrade, and uninstall
were not executed. The installer is unsigned. The Linux launch uses the
build-environment `--no-sandbox` override; the production context-isolation and
sandbox preferences remain in the source. The startup smoke also skips the
single-instance socket through its existing self-test switch.

| Gate | Result | Evidence and scope |
| --- | --- | --- |
| Complete process-isolated Node regression suite | **1,152/1,152 passed** in 12.873 s; zero failures, skips, cancellations or todos | `tests/v31-node.log`; focused Node counts below overlap this suite |
| Final editor and Live browser regression | **148/148 passed**, zero browser errors | `tests/v31-editor-regressions/final-summary.json`; native prose 18, selection 13, completion 8, indentation 14, editor tools 20, UI 14, embeds 8, typed links 16, assist 19, protected preamble 18 |
| Source mirror layout | **12/12 passed** | `tests/v31-source-mirror-regression/report.json`; this earlier run preceded the final Live-only corrections and is not included in 148 |
| Caret offset equivalence | **13/13 passed**, including 958 differential endpoint comparisons | `tests/v31-live-selection-final/report.json`; this 13-case gate is already included in 148 |
| Context reuse semantics | **7/7 passed** | `tests/v31-live-context-cache/current.log`; independent readonly consumer/preservation review also completed |
| Complete-workspace completion and empty-preamble indexing | **5 new and 5 existing workspace checks passed** | `tests/v31-empty-usage-preambles/report.json`, `tests/v31-workspace-command-index-final/report.json`; later workspace-only correction, separate from 148 |
| Commands and theorems | **11 Note, 5 Beamer, 7 complete-application cases passed** | `tests/v31-command-diagnosis.json` names the actual PDFLaTeX/Live and dialog reports |
| Package workflow | **6/6 complete-application cases passed** in each preserved baseline and corrected version | `tests/v31-packages/comparison.json`; verified native package resources, actual compiler, identical PDF raster output |
| Pane lifecycle | **9/9 passed** | `tests/v31-pane-lifecycle/report.json`; hidden/minimized/restored panes, canonical source and visibility |
| Existing workspace integration and PDF navigation | **13 integration and 9 PDF navigation cases passed** | `tests/v29-workspace-integration/report.json`, `tests/v31-workspace-pdf-navigation/report.json`; final preview ownership corrections have their separate 7-case gate |
| Final Beamer preview request/cancellation ownership | **7/7 passed** | `tests/v31-beamer-paint-order/fixed/report.json`; actual PDF with controlled asynchronous completion order |
| Final Beamer rehearsal | **15/15 passed**, zero page errors | `tests/v31-beamer-rehearsal/report.json`; frozen final preview hash, actual compiler/browser execution |
| Reference-data repair | **Three scenarios passed** | Beamer cross-frame Live references in `tests/v31-beamer-aux-refresh/fixed/report.json`; Note and Render failed-edit/revert cases in `tests/v31-retained-reference/` |
| Native and renderer save regression | **60/60 passed** | `tests/v31-vault-cooperative-green.log`; real temporary filesystem transactions plus controlled renderer/native concurrency |
| Production Linux Electron autosave IPC | **8/8 passed** | `tests/v31-vault-autosave-electron/report.json`; actual main/preload, real disk writes, delayed and already-suspended transaction supersession, error/retry and token/session/sender guards |
| Repeated desktop keyboard responsiveness | **Three alternating pairs completed for both fixtures**, exact source checks passed; mixed timing results below | `tests/v31-vault-typing-corrected-comparison.json`; actual Linux Electron IPC and real filesystem |
| Production Linux Electron startup, IPC and compiler | **Passed**, zero browser errors | `tests/v31-linux-electron/ipc-report.json`; real PDF, Beamer fullscreen, and preserved legacy profile/source |
| Build/source-package fixtures | **8/8 passed** | `tests/v31-build-inputs-final.log`; includes exclusion of rematerialized package work caches |
| Static archived ESM checker fixtures | **6/6 passed** | `tests/v31-source-closure-tests.log`; parser-only checks, including relative URL-escaped filenames; actual archive closure is checked separately |
| Windows installer and extracted payload | **Passed**: 1,313 production files, 41 build inputs, 104 extracted payload files, 72 official runtime files | `tests/windows-package-verification.json`; strict frozen-source/runtime/metadata/icon/NSIS comparison, not native Windows execution |
| Exact packaged ASAR module loading | **Passed**, 28 packaged files unchanged after execution | `tests/v31-packaged-modules.json`; official Linux Electron loads the actual extracted module payload including the save gate |
| Source and installer archive verification | **Required final delivery checks**; the accompanying checksum receipt records the completed archive verification | Frozen manifests, ZIP CRCs, embedded executable hash, and source ESM closure; final checksums accompany delivery |

Counts from different rows are not a single additive total. Some rows are
focused views of the complete Node or editor suite, and scenario checks have
different scopes from individual model tests. Evidence directories with older
version numbers retain their harness naming; the table identifies fresh 1.20
runs versus the historical records below.

## Editor and responsiveness findings

### Short notes and inactive content

The baseline matrix covered a short Note in Source and Live, a short Render
document, a short active note with eight long inactive notes, long active notes,
and a long Render pane cached after switching modes. Settled idle periods had no
syntax/gutter draws, Source mutations, or lexical scans. The isolated short-note
tests did not reproduce a large typing penalty from those inactive notes or the
cached long mode.

Separately, the native filesystem profile compared zero and 1,000 registered
inactive vaults. Editing the active vault caused zero inactive-root accesses.
This rules out automatic scanning of those inactive roots in that fixture. It
does not establish the cause of every machine-specific one-note slowdown.

Evidence: `tests/v31-editor-performance-summary.json`, the baseline/current
matrices named in that file, and `tests/v31-vault-persistence-before.json`.

### Reproduced long Live-note delay

The fixture contains 8,800 lines, 493,889 source characters, and 1,100 formatted
fragments. Seventeen real browser key events are entered at 20-ms pacing after
the initial compiler work has settled. The preserved 1.19 end-of-note sample
took **29,887.5 ms**. Profiling identified repeated `Range.cloneContents()` calls
that cloned the DOM before the caret for selection/source offset calculation.

The correction reads source offsets from existing nodes. A guarded ordinary-prose
path also retains unchanged rendered fragments when their parsed source and
rendering context match; it updates downstream source offsets and fragment token
metadata. The complete original rendering route handles structural edits,
selected replacements, protected setup, IME composition, links, callouts,
embeds, incomplete parsing, changed fragment resources, and ambiguous DOM state.

| Final production position | Time for 17 paced keys | Largest observed input task | Source, caret, all 1,100 widgets and their metadata |
| --- | ---: | ---: | --- |
| Beginning | 2,293.2 ms | 138 ms | Preserved |
| Middle | 3,014.3 ms | 221 ms | Preserved |
| End | 2,686.5 ms | 159 ms | Preserved |

The end comparison is approximately **91.0% less observed time**. These are
individual instrumented observations, not repeated-run medians. Each includes
340 ms of deliberate pacing. The final production run has no behavior-changing
served-source overrides. Its source hashes are retained with the report.
The subsequent workspace-only empty-preamble correction has a separate counted
regression and adoption hash. It was not part of these three timing traces, and
no extra typing-speed gain is inferred from its record-count reduction.

The remaining parser, command index, source projection, garbage collection, and
browser work is distributed across the input and settling profile. The largest
clone/context spikes have been removed, but the fixture still has noticeable
input delays. Cold compilation of 1,100 distinct formatted fragments is outside
this typing comparison. No Source-mode typing speedup is claimed from it.

Evidence: `tests/v31-editor-lag-live-baseline/report.json`,
`tests/v31-editor-lag-final/report.json`,
`tests/v31-editor-lag-final/source-hashes.json`, and
`tests/v31-editor-performance-summary.json`.

### Completion and context reuse

Completion now rejects prose, selected text, and escaped prefixes before building
a frequency index, and does not build a local index that a shared index would
discard. Body and preamble entries have distinct workspace keys. The before-fix
checks reproduce three unnecessary-work failures; the corrected completion gate
has eight cases, with the separate workspace gate checking actual controller
indexing in five cases.

Final review caught a further regression in that initial split: empty note
preambles still received their own index entries. The new counted red test found
20,000 records for 10,000 notes without preambles. The corrected code retains only
the 10,000 body records, while preserving nonempty preambles, inherited commands,
body-cache identity, note deletion, and Beamer entries. Five new checks and the
five existing actual-workspace checks pass. This eliminates demonstrated work;
it does not by itself establish that all large-vault typing delays are resolved.

The source analyzer previously retained only one preamble/layout context for an
exact source. Alternating caret projection and visible-editor queries replaced
one another. It now retains at most four variants for the latest exact source,
clearing the variants when the source changes. Equal-source parser hits promote
the incoming key without changing parser results. A counted warm probe of 20
alternating context pairs reduced fragment-context calls from 44,000 to zero
and elapsed work from 101.25 ms to 8.22 ms. This focused measurement establishes
avoided work; it is not a separate full-application speed guarantee.

The cache regression has seven cases, including context separation and unchanged
semantics. Read-only review and frozen-input tests check that consumers preserve
cached records. A separate candidate that changed native selection restoration
was slower and was not adopted.

Evidence: `tests/v31-completion-baseline/report.json`,
`tests/v31-completion-final/report.json`,
`tests/v31-workspace-command-index/report.json`, and
`tests/v31-live-context-cache/`.

## Vault save correctness and performance

The original save path repeated source validation and snapshot/backup writes even
for an unchanged vault. In the 10,000-note baseline, a no-op save took a median
292.27 ms and wrote approximately 35.9 MB. The first corrected no-op profile
eliminated those writes; that intermediate profile is retained separately from
the final actual-keyboard comparison below. Conflict checks still run when a
successful snapshot is reused.

Only successful exact source strings enter the validation cache. The internal
native parse checks the complete UTF-8 envelope once; public validators still
perform independent checks. Renderer save acknowledgements compare source
strings first and then the ordered remaining metadata, including unknown nested
fields and annotation tracking. The phase profile reduced the 10,000-note
acknowledgement from approximately 32–36 ms before the conservative correction to
3.0–4.2 ms in the final cooperative transaction profile.

Typing autosaves use the existing asynchronous bridge. Explicit save, close,
backup, and vault-switch flushes retain synchronous barriers. Session, sequence,
vault-token, and native save-revision checks prevent a suspended or delayed save
from replacing newer content, even if the newer barrier fails. An older
acknowledgement cannot mark a newer edit as saved.

The same native transaction generator serves both synchronous and asynchronous
callers. Async callers may yield during read-only parsing/planning. The final
phase rechecks vault identity, recovery, metadata, all known files, and new
destinations, then runs history, backups, atomic file writes, verification, and
state publication without yielding. A superseded transaction is closed outside
the failure handler so it cannot clear a newer transaction's caches or errors.

The focused final correctness gate passed **60/60**. It covers unchanged saves,
source and capacity validation, external same-size/restored-mtime edits, removed
files, symlink replacement, new-destination collisions, failed writes/retry,
legacy recovery, delayed acknowledgements, newer successful and failed barriers,
reloads, and save supersession during native preparation.

| Final instrumented native phase fixture | Async native wall time | Longest uninterrupted native slice | Renderer preparation | Renderer acknowledgement |
| --- | ---: | ---: | ---: | ---: |
| 10,000 notes, about 16 million source characters | 194–232 ms | 97–125 ms | 36–37 ms | 3.0–4.2 ms |
| One short note plus eight long notes, about 8 million source characters | 49–63 ms | 17–27 ms | 18–19 ms | 0.06–0.08 ms |

Those phase observations use the exact production native module with in-memory
timing markers, real filesystem transactions, and a bridge that defers dispatch
to emulate IPC. Nested phase measurements overlap; they must not be summed.
The complete Linux Electron measurements below exercise actual production IPC
and real key events instead. The final currency/history/commit phase remains the
largest uninterrupted portion for the 10,000-note fixture.

### Repeated actual desktop keyboard measurements

The final comparison used three alternating, independent runs per version and
per fixture after the empty-preamble indexing correction. One fixture has 10,000
notes and approximately 16 million source characters. The other has one short
active note and eight long background notes, approximately 8 million characters
in total. Initial compiler and search-index work was settled before entering 62
characters at a nominal 55-ms interval. These are injected Electron keyboard
events handled by the real renderer, production main/preload, and filesystem;
they are not physical operating-system keyboard measurements. No V8 CPU profiler
or behavior-changing implementation override was enabled in this final series.

The main typing duration is the interval from the first processed input event to
the last. Driver completion time is retained separately, since its trailing delay
can include a save after the final input. Each cell below is the median of three
run-level values, rounded to milliseconds. The maximum-duration rows summarize
the largest interval or operation within each run, not every keystroke.

| Measurement | 10,000 notes: 1.19 → 1.20 | Eight long notes: 1.19 → 1.20 |
| --- | ---: | ---: |
| First-to-last input time | 4,664 → 4,576 ms | 3,768 → 3,717 ms |
| Largest input-event interval | 372 → 237 ms | 142 → 125 ms |
| Input-event interval p95 | **77 → 182 ms** | 65 → 63 ms |
| Largest synchronous renderer store-call duration | 333 → 88 ms | 151 → 46 ms |
| Longest uninterrupted native save slice | 207 → 141 ms | 72 → 28 ms |
| Largest renderer heartbeat interval | 349 → 95 ms | 158 → 51 ms |

The 10,000-note first-to-last ranges were 4,218–4,846 ms before and 4,143–4,804 ms
after; largest input intervals ranged from 309–421 ms before and 218–356 ms after.
The p95 ranges were 71–107 ms before and 69–194 ms after. The full individual
samples, event intervals, native save counts, and source checks are retained in
`tests/v31-vault-typing-corrected-comparison.json` and its six referenced raw
reports. Exact active renderer and disk source hashes match, as do the ordered
hashes of every disk note source. All runs ended without page errors or pending
saves. The release source identities are recorded in
`tests/v31-vault-persistence-corrected-source-sha256.json`.

**The larger-vault result is mixed.** Worst pauses and renderer blocking improved,
while total typing time changed little and p95 worsened. With only 61 inter-key
intervals, this p95 is the fourth-largest interval. Diagnostic event timelines
show that yielding during save preparation can divide one longer interruption
into two shorter ones. Resumed input can also bring another unchanged autosave
deadline inside the final keystrokes. This is evidence of remaining pauses, not
a claim that 10,000-note interaction is now lag-free. The full active-vault
snapshot preparation/transfer and final currency/history/commit phase remain
substantial. The autosave cadence and existing data checks were retained.

The first three-pair series, before empty-preamble pruning, is explicitly marked
intermediate in `tests/v31-vault-typing-final-comparison.json`. It prompted
further investigation instead of being represented as an improvement. Diagnostic
timelines and `tests/v31-vault-typing-timeline-gap-analysis.json` distinguish the
CPU-profiled runs from unprofiled comparisons. Timelines did not show overlapping
vault transactions or complete-vault search-worker retransmission during these
edits. Timer-yield, forced synchronous scheduled saves, and byte-transport
candidates were measured and rejected; none is in the production release. The
existing string snapshot transport remains.

Evidence: `tests/v31-vault-persistence-before.json`,
`tests/v31-vault-persistence-after.json`,
`tests/v31-vault-conservative-red.json`,
`tests/v31-vault-cooperative-red.log`,
`tests/v31-vault-cooperative-green.log`,
`tests/v31-vault-save-phases-after-cooperative.json`, and the final actual IPC and
keyboard reports named above.

## Duplicate Live/PDF panes

The full-application benchmark uses a Note with 30 distinct formulas and seven
PDF pages, plus a ten-frame Beamer deck with overlays and a reference. Each
version ran one uncontested scenario sequence. Times include simulated typing
and a fixed 1.2-second settling period and are not isolated compiler latency.

| Scenario | 1.19 elapsed | 1.20 elapsed | Relevant work before → after |
| --- | ---: | ---: | --- |
| Note initial preparation | 5.54 s | 5.64 s | Fragment batches 4 → 2; PDF paints 67 → 37 |
| Note edit | 7.97 s | 5.57 s | Document compilations 4 → 2; fragment batches 2 → 0; paints 37 → 7 |
| Beamer initial preparation | 15.88 s | 11.78 s | Document compilations 3 → 2; slide paints 2 → 1 |
| Beamer edit | 11.17 s | 11.84 s | Two document compilations in each; corrected auxiliary reconciliation adds one required fragment batch |
| Update a Note cached in another mode | 4.24 s observation window | 4.24 s observation window | Document/fragment/paint work 2/4/67 → 0/0/0 while hidden |
| Return to the changed cached Note | 1.31 s | 4.89 s | Required replacement compilation is deferred until return; the last successful PDF stays readable |

The visibility and debounce corrections eliminate redundant work, not all
necessary compilation. The return-to-note result records the cost of deferring
that work. Beamer's edit result includes required reference reconciliation that
the baseline omitted. No automatic idle compiler loop occurred in either
version: all four recorded idle phases had zero work.

The corrected reference fixtures also cover a cross-frame Beamer reference
after a local edit and Note/Render exact reverts after a failed compilation.
Reusing a successful PDF now restores its successful auxiliary reference data.
Source navigation remains guarded against a PDF from another source revision.
Controlled actual-PDF lifecycle cases cover out-of-order zoom completion,
visibility changes, a newly visible deck lease, and stale raster/text-layer
operations clearing newer cancellation handles.

Evidence: `tests/v31-duplicate-panes/comparison.json`, its baseline/current
reports, `tests/v31-beamer-aux-refresh/`, `tests/v31-retained-reference/`,
`tests/v31-beamer-paint-order/`, `tests/v31-pane-lifecycle/report.json`, and
`tests/v31-workspace-pdf-navigation/report.json`.

## Commands, theorems, packages, and indentation

The command investigation reproduced creator/renewal ordering, inherited
creator suppression, shared-definition-chain loss, theorem counter prerequisites,
and comment-separated theorem collision errors in both preserved 1.18 and 1.19.
Working kernel-command renewal and optional/starred argument controls passed in
both. The evidence does not establish the earlier release that introduced those
defects and does not identify them as new in 1.19.

The corrected implementation retains ordered top-level declaration chains,
definition scope, argument/default forms, author-owned theorem environments,
and Beamer's source mapping. Render retains its traditional preamble route.
Actual document/Live compiler checks cover 11 Note cases and five Beamer cases;
seven full-application checks cover the existing dialogs and inheritance path.

The package-name parser and native package manager were byte-identical between
1.18 and 1.19. The input `amsmath, hyperref, relsize` passed six full-application
checks in each of the three versions, producing identical rasterized PDF output.
The identified delay was strictly sequential mirror fallback. The corrected
download starts a following configured mirror after 1.5 seconds of pending work,
or immediately after failure, with at most four mirror attempts. Catalog work
uses a body and checksum request per mirror, hence up to eight concurrent HTTP
requests at that stage. The existing 45-second request timeout, repository pins,
SHA-512 verification, limits, dependency handling, and verified cache remain.

A controlled scaled fixture reproduces the serial-wait problem. An actual
official-repository observation installed `relsize` and `type1cm` in 20.964 s;
that probe explicitly used a 12-second diagnostic timeout. Its elapsed time is
not a production download promise. Bundled `amsmath` and verified cached
resources remained available offline.

The first complete Node run exposed a test-accounting error: its aggregate
cancellation count conflated catalogue requests with valid dependency-archive
hedges. Controlled request traces reproduced six catalogue cancellations plus
one archive cancellation, and three archive requests for two packages while a
queued second caller made no extra request. The tests now check identities,
per-mirror bounds, cancellation, verified winners, and cache reuse separately.
Production downloader code did not change for this correction. All ten focused
network cases and the final complete Node suite pass. The retained explanation
and traces are in `tests/v31-packages/network-test-correction.json`.

The supplied alignment image matches the toolbar insertion defect: an indented
opening environment received a column-zero closer. Both 1.18 and 1.19 reproduced
it, while typed begin-plus-Enter already preserved indentation. The fix carries
the exact tabs/spaces through the existing insertion template and retains the
relative indentation of selected content. Existing source is not automatically
reindented. The actual editor regression also checks caret, undo/redo, Unicode,
custom templates, Source/Live behavior, and document limits.

A related Live composition defect is corrected: an Enter event belonging to an
unfinished input-method composition no longer inserts a canonical newline.
This is tested with synthetic composition events, not physical testing of every
Windows keyboard or input method.

Evidence: `tests/v31-command-diagnosis.json`, command browser reports named there,
`tests/v31-packages/VALIDATION.md`, `tests/v31-packages/comparison.json`,
`tests/v31-packages/real-network/report.json`,
`tests/v31-indentation/baseline-comparison.json`, and the final editor aggregate.

## Compatibility, packaging, and evidence boundaries

The existing limits remain: 10,000 logical lines and 2,000,000 UTF-16 characters
per ordinary note, Annotation Note, Render document, or complete Beamer deck;
10,000 note/document records per vault; and 1,000 registered vaults. The existing
vault serialization budgets are unchanged. These are capacity contracts, not
guarantees of constant-time interaction at every combined maximum.

The final production inventory found no removed files. The two additions are
the caret-offset helper and native save gate. All 11 drawing modules/styles and
all three rehearsal modules are byte-identical to 1.19, with their surrounding
integration retained. The current app and documentation terminology scan has no
matches for the prohibited external product name. Exact paths, both-version
hashes, scope, and review limits are in `tests/v31-feature-preservation.json`.

The final Windows installer is checked by extraction against frozen source and
build inputs, including exact runtime, metadata, icon, NSIS, and module payload.
The extracted ASAR has a separate module-loading check under the official Linux
Electron host. The source ZIP checks relative static ESM import/export closure
without executing the archived source. Bare dependencies and conditional dynamic
imports are outside that static check and use their other applicable gates.

After documentation freeze, both ZIPs are CRC-checked, and the installer ZIP's
embedded executable hash is
checked against the verified build. The accompanying checksum receipt identifies
the delivered ZIPs, guide, validation file, and installer executable. Windows
payload inspection and host Linux module loading are not Windows installation or
upgrade execution.

The verified executable is `AxiomaTeX-Setup-1.20.0-x64.exe` (151,706,782 bytes).
Its SHA-256 is:

```text
90094da3c09a7d874ef8086cc003a29e42b3d47c0a8537b2d50dc75c780c7298
```

The full extraction report records the existing application ID, per-user install
identity, version metadata, icons, NSIS payload and uninstaller, exact official
runtime files, and ASAR integrity. The independent Linux smoke compiled a
75,279-byte Note PDF, preserved the previous-profile note, and entered/exited a
real Beamer presentation through the production fullscreen permission handler.
The extracted-module check ran against the actual installer ASAR, including the
new save gate, with its 28 observed packaged files unchanged. These are bounded
execution and payload checks; Windows launch and upgrade are still unexecuted.

Historical validation follows. Its counts and measurements belong to the
versions explicitly identified there and are not fresh 1.20 test results.

---
# AxiomaTeX 1.19.0 validation

## Release status: source and Windows payload verified

This is the operational validation record for 1.19.0. The release implements the
three selected additions—Beamer rehearsal, mathematical drawing labels linked to
notes, and drawing layers/snapping/vector export—plus Render performance work.
The established Note Taking, Beamer and Render workspaces, native bridge, vault
identities and parser/compiler routes remain in use.

The production source and build inputs were frozen before the final Windows
build. The installer was extracted and compared with that frozen source. The
matching source archive also contains the validation tools and evidence.

Windows installation, launch, upgrade and uninstall were **not executed** in
this Linux environment. Browser execution, Linux Electron execution and static
Windows payload inspection are reported separately below. Historical records
beginning with 1.18 remain below for continuity; their counts and measurements
are not fresh 1.19 results.

| Gate | Result | Evidence and scope |
| --- | --- | --- |
| Complete process-isolated Node regression suite | **1,072/1,072 passed** in 11.245 s; zero failures, skips, cancellations or todos | `tests/v30-release-node.txt`; area-specific Node counts overlap this suite and must not be added to it |
| Build-input freezing and source-package fixtures | **8/8 passed** | `tests/v30-build-inputs.txt`; actual temporary source manifests and ZIP fixtures |
| Beamer rehearsal | 21 focused Node tests and 15 actual-compiler/browser checks passed | `tests/beamer-rehearsal-v30.test.mjs`, `tests/v30-beamer-rehearsal/report.json`; timing follows displayed pages, overlays and revisits; source changes, ownership and save failures are covered |
| Drawing model and interaction | 15 browser checks and 8 existing drawing checks passed | `tests/v30-drawing-foundation/report.json`, `tests/v30-drawing-legacy/report.json`; the foundation fixture uses an explicit deterministic math adapter, with real TeX checked separately |
| Mathematical drawing labels | 16 actual-compiler/browser checks passed | `tests/v30-drawing-math/report.json`; actual offline PDFLaTeX, origin macros, cache invalidation, draft errors, stable destinations and vector output |
| Drawing links in the complete application | 8 checks passed | `tests/v30-drawing-links-app/report.json`; existing workspace routing, local filesystem VaultStore bridge, context changes, persistence and backup identity remapping |
| Source layout and existing editor behavior | 12 mirror-layout checks, 8 bulk-input checks, 20 editor-tools checks, 14 gutter checks and 8 Live-embed checks passed | `tests/v30-source-mirror/report.json`, `tests/v30-render-bulk-input/report.json`, `tests/v30-editor-tools-regression/results.json`, `tests/v30-editor-ui-regression/results.json` and `tests/v30-live-embeds-regression/report.json`; source geometry, caret/selection, bulk edits and prior Live behavior |
| Existing typed Source/Live links | 16 browser checks passed | Fresh 1.19 execution in `tests/v28-typed-wiki-links/results.json`; the unchanged harness retains its earlier output directory name |
| Vector rendering and export | 26 SVG/PDF visual comparisons and 3 export guards passed | `tests/v30-drawing-vector/report.json`; measured raster comparisons plus immutable snapshots, cancellation and bounded composition; independent Poppler evidence is recorded in that directory |
| Render compiler convergence | 10 actual-worker checks passed | `tests/v30-render-convergence/report.json`; references, contents, bibliography, changed package bytes, bounded fallback and worker lifecycle |
| Existing Render workspace regression | 12 actual-compiler/browser checks passed | `tests/v30-render-regression/report.json`; complete-source preservation, imports, preambles, Source/Live/PDF modes, navigation, replace/undo and reload |
| Lazy Render PDF lifecycle | 14 controlled lifecycle checks and 5 actual twenty-page application checks passed | `tests/v30-paged-lifecycle/report.json`, `tests/v30-render-paged/report.json`; controlled delays are distinct from actual PDFLaTeX/PDF.js, mouse highlights, eviction/reload and stale-source rejection |
| Adjacent-page source navigation | 16 actual PDF/browser checks passed | `tests/v30-paged-navigation/report.json`; exact boundary-word navigation after direct jumps, eviction and stale rendering |
| Native drawing file export | 6 real Linux Electron checks passed | `tests/v30-linux-electron-export/report.json`; exact SVG/PDF/PNG writes and save filters, cancellation, revoked-token guards before/after the dialog; only dialog choices are stubbed |
| Sparse source-navigation boundaries | 5 focused Node checks passed | `tests/pdf-navigation-sparse-v30.test.mjs`; missing PDF pages cannot create false word or font predecessor chains |
| Large-document performance | 14 compiler timing cases and one final dual-pane cold/replacement application sample completed | `tests/v30-render-performance/summary.json` and named final inputs; full-workspace evidence listed below |
| Production Linux Electron main/preload | **Passed**: IPC, preserved legacy profile/source, real PDF and Beamer fullscreen | `tests/v30-linux-electron/ipc-report.json`; real production Native IPC and bundled compiler; no Windows execution |
| Windows installer and extracted payload | **Passed**: 1,311 ASAR/source files plus package metadata; 104 extracted payload files | `tests/windows-package-verification.json`; strict source, runtime, icon, metadata, NSIS and extracted payload comparisons |
| Exact packaged ASAR module loading | **Passed** in Linux Electron; ASAR and all 27 unpacked files unchanged | `tests/v30-packaged-modules.json`; actual extracted modules imported by official host Electron, including native backup/rehearsal dependency closure |
| Source and installer ZIP contract | Enforced by the release packaging tools before delivery | Packaging enforces both frozen manifests, ZIP CRCs and embedded-EXE hash; final archive checksums accompany the release |

## Behavior and capacity boundaries

The existing 10,000-line and 2,000,000 UTF-16-character document contracts remain
for ordinary notes, Annotation Notes, Render documents and complete Beamer decks.
A CRLF pair is one logical newline and a final line terminator does not add an
extra empty line. The established vault size, note count and registered-vault
limits are unchanged; the new feature suites do not claim a fresh performance
measurement at every combined maximum.

Rehearsal stores targets and bounded history separately from parser-owned Beamer
metadata. A run captures one compiled revision, its notes and its page/frame
mapping. Timing is monotonic, advances at the actual rendered-page boundary,
accumulates overlays and revisits, and excludes pauses. Source changes pause the
run; continuing the captured revision is an explicit choice. Only one preview
per deck owns timing. Failed native saves keep a candidate for retry or backup.

Drawing links preserve IDs and keep the mathematical rendering origin independent
of the destination. Renames follow the identity; deleted targets remain unresolved
instead of selecting a new note with the same title. Current verified mathematical
artifacts drive selection bounds and export. A failed formula remains editable;
its previous preview is visibly stale and is not silently exported as current.
Existing figure insertion still creates a static PNG attachment.

| New operational boundary | Value and behavior |
| --- | --- |
| Rehearsal snapshot | Up to 2,000 logical frames and 20,000 rendered PDF pages |
| Rehearsal targets/history | Up to 200 sections; 1–20 retained runs, default 10; metadata maximum 1,500,000 characters; individual targets up to 86,400 seconds |
| Drawing layers and formula source | Up to 64 layers and 4,000 characters per mathematical label; existing drawing object, stroke and canvas limits remain |
| Mathematical drawing batches | Up to 24 formulas in one compilation, using the drawing-owned engine |
| Mathematical artifact cache | 256-entry LRU target with active previews protected within a 64-MiB accounted artifact budget; this does not bound all browser decoder/GPU memory |
| Final SVG/PDF output | 32 MiB maximum |
| Fill vectorization | Up to 20,000 runs, then explicit cropped-raster fallback for complex fill regions |
| Eraser export composition | 256,000,000 drawing-pixel stages, based on actual cropped extent and composite stages |
| Mathematical SVG adapter | 32-MiB PDF input; 200,000 operations; 2,000,000 outline coordinates; 24,000,000 generated SVG characters |

Ordinary geometric shapes and supported mathematics remain vector artwork in
SVG/PDF. Legacy ordinary text uses a cropped image to retain its exact system
font appearance. Complex fills or source mathematical images can produce mixed
output, identified in the export diagnostics. Unsupported mathematical SVG
painting reports a clear error; PDF retains the original mathematical PDF content.
Small antialiasing differences between Canvas, SVG, PDF.js and Poppler are measured
with explicit tolerances; the vector fixtures are not byte-identical raster claims.

## Render performance and accuracy

The sequential compiler comparison uses the unchanged 1.18 source and the new
source in Chromium 151.0.7922.34 on Linux, Node 24.19.0, and an Intel Xeon Platinum
8573C host. The fixture is a complete traditional LaTeX document with 8,976
logical lines (8,977 split entries including the final empty entry), 498,431
characters, 15 packages, 160 research sections, inline/display mathematics,
cross-references and a contents list. It produces 168 pages.

| Compiler workload | 1.18 | 1.19 | Interpretation |
| --- | ---: | ---: | --- |
| Cold complete PDF and verified navigation | 6.334 s | 7.274 s | Additional correctness pass fixes contents-page references that the fixed two-pass baseline left unsettled |
| Warm identical document, median of 3 | 5.174 s | 3.614 s | 30.2% less elapsed compiler/navigation work |
| Ending-prose edit, median of 3 | 5.266 s | 3.350 s | 36.4% less elapsed compiler/navigation work |
| Authoritative PDF availability, warm/edit medians | Not separately exposed | 0.956 / 0.928 s | Compiler callback availability; not browser first paint |

These timings cover complete unmodified TeX compilation, marked source-navigation
compilation and page-geometry verification. They exclude vault preparation,
Live fragment work and PDF canvas/text painting. Source-map construction was
measured separately in the named final JSON files. All 14 timing cases verified
all 168 pages and source navigation, with no unexpected JavaScript or network
errors. The final full-workspace browser measurement uses the same source in linked
Source and PDF panes, production controllers and browser local storage. It does
not include Electron process startup or native Windows IPC. The measurement is
one quiet sample, rather than a repeat median or a portable performance guarantee.

| Current 1.19 complete-workspace operation | First visible PDF page | Both panes compiled and navigation ready |
| --- | ---: | ---: |
| Cold document open | 7.059 s | 10.609 s |
| Whole-source replacement with body-text changes | 10.020 s | 13.479 s |

The application retained all 168 page placeholders, only three current PDF
canvases and zero hidden Live fragment compilation calls in the recorded sample.
The whole-source operation replaces approximately half a million source
characters through the actual textarea. Its dispatch alone took 8.725 s and
included a recorded 4.982 s main-thread long task. This is a remaining bulk-input
cost, not a measure of one ordinary keystroke. The report, source hashes, PDF and
screenshot are in `tests/v30-render-app-performance/`. Earlier full-workspace
probes are diagnostic evidence and are not used as a clean 1.18 comparison or
included in new pass totals.

Warm auxiliary reuse is scoped to verified source, package/project bytes and
vault identity. Changes that affect labels, page/contents markers, bibliography
or auxiliary dependencies request more passes. Unrecognized auxiliary formats
use an isolated fallback; failure to converge reaches an explicit bounded warning.
The authoritative PDF can become visible while exact source navigation is still
being verified. Pending or stale source links do not guess offsets.

Lazy PDF pages keep placeholder geometry and render nearby content, with bounded
canvas/text-layer retention. Saved highlights reattach after eviction. The last
successful PDF remains readable after a failed source edit, including pages not
previously painted, while navigation to mismatched source is rejected. Hidden
Render Live projections do not need to build thousands of fragments before a
Source/PDF pane is usable; switching to Live rebuilds from the canonical source.

These fixtures do not promise zero lag or a speedup for every document. Heavy
pictures, unusual package programs, very large imported images, different CPUs
and cold resource loading can dominate the cost. Cold convergence can do more
work when accuracy requires additional passes.

## Runtime and package provenance

The exact locked build/test dependencies remain Electron 44.2.0,
electron-builder 26.15.3 and Playwright Core 1.62.1. The Windows Electron ZIP,
NSIS bundle and 7zip package match the existing checksum pins in the official
build-preparation tools. Their final receipt is
`tests/build-toolchain-integrity.json`.

The Linux Electron 44.2.0 archive was independently checked against the official
publisher SHA-256 list, and all 72 installed distribution files matched their
archive members (`tests/v30-linux-electron-provenance.json`). Chromium came from
the official Chrome-for-Testing distribution, with the expected version and ZIP
CRC/hash provenance in `tests/v30-browser-provenance.json`.

The Linux production smoke uses the actual main/preload and `axiom://app`
routing. Context isolation and the sandbox BrowserWindow preference remain true;
Node integration remains false. The headless environment requires `--no-sandbox`,
so this test does not establish OS sandbox effectiveness. `AXIOM_SELF_TEST` skips
only the unsupported single-instance socket. Actual IPC exercised 718 bundled
font resources, produced a 75,279-byte note PDF, and entered/exited Beamer fullscreen through the production permission handler. The seeded legacy
profile, note identity and exact source were preserved; no page errors occurred.

The packaged-module check imports the exact extracted Windows ASAR and its
unpacked siblings using official Linux Electron. Active resources, source limits,
research backup, rehearsal metadata, PDF annotations and the PDF library load and
execute their focused checks. The ASAR and all 27 unpacked files remained
unchanged. The full ASAR SHA-256 is `e1e5384cef1826e06193964e35c939c40eb18729d69de63e308dccade982d141`.

The completed isolated build matched **1,312 frozen production entries** and
**40 build inputs**. Its strict ASAR comparison matched 1,311 source files plus
separately checked package metadata; all 104 extracted payload files matched
the staged application. The application, installer and uninstaller identify
1.19.0, and all seven icon sizes match the source ICO. The Windows application
is AMD64; the NSIS installer and uninstaller launchers are x86.

The isolated builder freezes production source separately from build inputs,
including the package lock, scripts, pin manifests and icon resources. It checks
both the original tree and isolated snapshot before and after the build. The
Windows runtime, application metadata, icon sizes and installer payload are then
extracted and checked against the source and official runtime. The installer is
`AxiomaTeX-Setup-1.19.0-x64.exe`, **151,210,154 bytes**, with
SHA-256 `ac242ab92a6ed6e19bbd6f0e8e4d48b3e770918ca98823f1d2fd9041217c44e4`.

The source wrapper verifies every frozen production and build-input file inside
the ZIP. The installer wrapper verifies the included EXE against the extracted
payload report. Both wrappers check all ZIP member CRCs. Copies are hash-verified
before delivery. Final archive receipts accompany the downloads.

## Qualifications and historical evidence

The browser feature suites use explicit Native fixtures or a local filesystem
bridge where stated. Those tests exercise real workspace/controller and bundled
compiler behavior, but they do not execute Windows dialogs or native Windows IPC.
Windows install/upgrade/uninstall and Windows OS behavior remain untested here.

One older math-atom caret assertion fails identically on the untouched
1.18 baseline and 1.19 under Chromium 151 before chooser checks. It is excluded
from the new pass totals; it was not reported as a new regression or silently
counted as a pass. The independent existing typed-link regression and new drawing
chooser/routing suites passed. The fresh 16-check typed-link result is
`tests/v28-typed-wiki-links/results.json`; its unchanged harness uses that older
output directory name. The paired diagnostic reports are in
`tests/v30-baseline-source-link-regression/` and `tests/v30-source-link-regression/`.

## Historical record: AxiomaTeX 1.18.0

The following record is retained from the previous release. Its counts, timings,
installer hash and statements describe 1.18.0, not fresh 1.19 execution. Generic
receipt filenames in this historical text identify the original release files;
check the recorded version, or the matching original source kit, before using
such a receipt. The current operational results are the 1.19 sections above.

### Release status: source and Windows payload verified

This is the operational validation record for 1.18.0. Implementation is complete,
the production source and build inputs are frozen, and the isolated Windows
installer has been built, extracted and compared with that source. The complete
Node regression suite passed **991 tests**, with zero failures, cancellations,
skips or todos, in 8.88 seconds (`tests/v29-release-node.txt`).

The checks below distinguish actual compiler/filesystem/Electron execution from
browser host fixtures and from static Windows payload verification. Native Windows
installation, launch, upgrade and uninstall were not available in this environment.
The archive tools enforce the CRC, manifest and embedded-EXE checks described
below before either ZIP is delivered. Final archive hashes accompany the downloads.

The versioned records below 1.18 are retained historical evidence. Their test
counts, timings and package counts do not describe a fresh run of this release.
Generic packaging filenames inside those historical sections are the names used
by their corresponding release; the current files must be checked for their
recorded version before they are used as evidence.

| Gate or checkpoint | Current status | Evidence/scope |
| --- | --- | --- |
| Final process-isolated Node regression suite | **991/991 passed** | `tests/v29-release-node.txt`; earlier per-area Node counts below overlap this suite and are not additional tests to sum |
| Native persistence and source/capacity boundaries | 146 focused tests passed | `tests/v29-native-validation/native-v29-final-gates.txt`; actual filesystem checks, annotation round-trip and 1,000-vault capacity evidence |
| Full Render workspace and source limits | 12 actual-compiler browser checks and 9 browser limit checks passed | `tests/v29-render-validation/`; exact source/PDF/import/reload, native clipboard limits, article geometry and traditional Beamer navigation; final context-guard tests also recorded there |
| Drawing, editor atoms, Live embeds and Figure size | All recorded checks passed | `tests/v29-editor-drawing-validation/HANDOFF.txt`; 9 crop, 8 drawing regression, 10 full-app drawing, 8 Live embed, 4 Figure size, 20 editor-tools and 11 callout checks |
| Markdown, embed PDF styling and active resource collection | 3 focused embed UI checks and 7 actual PDF fixtures passed; pure regressions included above | `tests/v29-embed-ui/HANDOFF.txt`, `tests/v29-embed-engine/report.json`; editable headings, gray/dashed output, nested declarations and Markdown conversion |
| Research review and preview parity | 7 new browser checks and 7 actual compiler fixtures passed, with legacy notation/derivation checks retained | `tests/v29-research-ui/report.json`, `tests/v29-research-context/`; normal notes, shared context, embeds, Beamer and Render |
| Beamer layouts, notes, PDF notebook and engine lifecycle | 9 focused browser checks, real seven-page layout PDF and actual queue-close checks passed | `tests/v118-rendering/HANDOFF.txt`; 11 focused pure tests are included in the final suite; legacy PDF interaction/highlight checks recorded separately |
| Workspace routing, discovery, pickers and flush integration | 13 checks passed | `tests/v29-workspace-integration/report.json`; actual application modules/discovery worker, in-memory Native fixture and deliberately suspended compiler |
| Light/dark and narrow/wide appearance | 32 scenes and 30 functional checks passed | `tests/v29-workspace-appearance/`; zero JavaScript errors or measured control clipping; compiler suspended only in this appearance fixture |
| Graph interaction and full-application performance | 8 existing browser behaviors, 9 new browser regressions and 6 full-app correctness cases passed | `tests/v29-graph-resize/HANDOFF.txt`, `tests/v29-fullapp-performance-final/report.json`; graph and all source/persistence identities retained |
| Offline language data and terminology | 19 focused Node checks and 12 browser checks passed | `tests/v29-language-terminology/`; original sense identity/licenses retained, deterministic adapted resources, unchanged aggregate term/sense counts |
| Portable browser dependency/executable resolution | 8 checks passed | `tests/v29-browser-runtime/report.json`, `runtime-tests.txt`; setup boundary checks and identified browser smoke |
| Build-input freezing and source packaging fixtures | 8 checks passed | `tests/v29-build-inputs/report.json`, `results.txt`; temporary fixtures, including actual source-ZIP generation |
| Linux Electron production main/preload | Passed | `tests/v29-linux-electron/`; actual Native IPC, preserved legacy profile, real PDF and Beamer fullscreen; explicit Linux cache provenance and test sandbox limitation |
| Windows installer and extracted payload | Passed | `tests/windows-package-verification.json`; 1,297 ASAR/source files plus separately checked package metadata; 103 extracted payload files matched; 1,298 production entries and 40 separate build inputs frozen |
| Exact packaged ASAR module loading | Passed in Linux Electron | `tests/v29-linux-electron-asar/`; active resources and native/renderer limits imported, ASAR and all 26 unpacked files unchanged |
| Source and installer archive contract | Enforced by release packaging | Both frozen manifests, ZIP CRCs, embedded EXE hash and final archive hashes are checked by the packaging tools; final archive receipts accompany the release |
| Native Windows installation, launch, upgrade and uninstall | Not performed in this environment | Linux/browser checks and extracted binary inspection do not establish Windows execution |

### Validated behavior and capacity contracts

AxiomaTeX 1.18.0 provides **Note Taking**, **Beamer**, and **Render** workspaces.
Render keeps a complete LaTeX source and its own class/preamble; ordinary notes
and Beamer continue through their established editor, routing and error paths.
Compiler-backed tests exercise these paths separately from interaction fixtures
that suspend the compiler; a fixture of the latter kind is not PDFLaTeX evidence.

| Contract | 1.18.0 value and source |
| --- | --- |
| Source per ordinary/Annotation Note, Render document or complete Beamer deck | 2,000,000 UTF-16 characters and 10,000 logical lines; `document-limits.mjs` and `desktop/document-limits.cjs` |
| Annotation source import/export | Same document contract; `pdf-annotations.mjs` and `pdf-annotation-export.mjs` |
| Vault capacity | 10,000 note/document records; 24,000,000 serialized UTF-16 characters and 32 MiB native UTF-8 limit; renderer/native VaultStore |
| Registered vault capacity | 1,000; `desktop/vault-store.cjs` |
| Note/document selection | Chooser initially 60 rows with additional 60-row batches; long header first 80 plus active item if needed and Search all, at most 82 options |
| Registered vault selection | Initially 50 rows, additional 50-row batches, filter over all registered names/paths |
| Beamer navigation and content | 60 visible frame tabs, 80 All slides results per page, six editable layouts, standard speaker-note editing, twelve style presets |
| Local PDF viewing | 256 MiB and 5,000 pages; `local-pdf-viewer.mjs` and native open-file validation |
| Managed PDF annotation | 64 MiB original, 256 MiB annotated/export PDF; same note source limits, plus existing aggregate/resource/appendix limits |
| PDF reopening | Managed copies can reopen from the vault after restart; an unmanaged local file is memory-only and must be reopened |

CRLF is one logical line ending. A final terminator closes the final line rather
than adding an empty one. Character offsets use UTF-16, matching the editor and
saved navigation anchors. Capacity limits do not imply a responsiveness guarantee
at every simultaneous maximum.

The workspace checkpoint verifies exact legacy `#` titles; section, block and
same-note offsets; Beamer/Render pane kinds; and Render search selection. It also
checks last-item access in a 194-ordinary-note chooser and 1,000-vault picker.
All 196 fixture note sources remained identical through routing/selection.
Before/after JSON snapshots are in `tests/v29-workspace-integration/`.

The same checkpoint staged dirty content across three ordinary and two Render
panes in both active/cached directions. Each explicit workspace flush made one
instrumented Native save, preserving the dirty text and Render preamble. This
measures save coalescing at the browser bridge; it does not measure Windows IPC
or native disk latency. Separate performance measurements follow.

### Performance measurements and remaining costs

The final full-application run uses actual Chromium on Linux, production
`index.html` and controllers, real Source/Live keyboard events, the visible graph,
bundled PDFLaTeX and actual native VaultStore/history filesystem writes through a
local synchronous HTTP bridge. It does not measure Windows Electron IPC. The
test machine was not CPU-pinned or cache-isolated. The complete scope and raw
events are in `tests/v29-fullapp-performance-final/report.json`.

| Notes / visible connections | Mode | Input-handler p95 | Input-to-paint p95 | Native filesystem save p95 |
| --- | --- | ---: | ---: | ---: |
| 1,000 / 3,000 | Source | 3.19 ms | 17.99 ms | 16.80 ms |
| 1,000 / 3,000 | Live | 6.95 ms | 20.94 ms | 17.65 ms |
| 10,000 / 30,000 | Source | 7.50 ms | 36.72 ms | 168.05 ms |
| 10,000 / 30,000 | Live | 9.43 ms | 37.68 ms | 137.39 ms |

Each workload typed 82 characters. The test retained all SVG nodes and edges,
their identities and settled positions, the exact source, native saved text,
focus, caret and scroll position, and verified a complete application reload.
Typing caused zero graph geometry mutations and zero graph simulation frames.
The earlier same-workload run before the final graph correction recorded paint
p95 of 8,581.83/9,296.79 ms at 10,000 notes. That is an optimization experiment
within this work, not a claim that every previous release had those timings.

Input-to-paint begins at event capture, excluding pre-dispatch queue delay.
Isolated synchronous-save stalls remain: the 10,000-note Source/Live heartbeat
maxima were 560.27/472.20 ms, and complete typing wall times were 8.31/6.52 seconds.
The test bridge contributes overhead beyond native filesystem work. These p95
values must not be presented as uniformly smooth 60 fps or zero-latency behavior.

The 10,000-node graph and initial PDF reached a fully settled/ready state in
62.83 seconds, compared with 52.1 seconds in the earlier experiment. Direct shape
coordinates increase drawing work during settling while reducing steady-state
browser compositing. First editor usability and typing during the entire initial
settling interval were not separately timed. The corresponding 1,000-note
settled/compiled measurement was 3.08 seconds. No first-load speedup is claimed.

Separate serial Node 24.19/Linux filesystem fixtures compare the untouched 1.17
source with 1.18. Evidence and exact fixture definitions are in
`tests/v29-native-validation/native-v29-implementation.txt` and its JSON reports.

| Native workload | 1.17 median save | 1.18 median save |
| --- | ---: | ---: |
| 1,000 ordinary notes, 1,600 source characters each | 18.97 ms | 21.19 ms |
| 5,000 ordinary notes | 128.21 ms | 96.39 ms |
| 10,000 ordinary notes | 260.08 ms | 194.89 ms |
| 10,000 total notes, including 500 managed one-page PDFs | 683.29 ms | 209.23 ms |

The 1,000-note median is slightly higher; no universal save speedup is claimed.
The 10,000 ordinary-note save retains the same 36,956,846 bytes written per sample.
Repeated stat checks fall from 20,052 to 10,050. In the 500-PDF fixture, ownership
index reads fall from 502 to 2 while all 500 fresh resource callbacks remain.
That fixture measures save/queue work with empty attachment payloads, not PDF export.

At the registered-vault capacity, 1,000 vaults contain ten notes each. The native
search worker accounts for all 9,990 notes outside the active vault, with zero
skipped vaults, in 1,119.98 ms cold and 201.31 ms warm; results remain bounded to
50 rows. The active ten notes are handled by the existing current-vault path.
Main-loop ticks continue during worker search. Its aggregate scan budgets are
100,000 notes and 50,000,000 source characters, with explicit skipped-scope reports.

A first eligible shared-definition edit affecting 10,000 notes creates 10,000
durable prior-context history versions and takes 5,760.81 ms synchronously. The
immediately coalesced edit creates no additional versions and takes 893.83 ms.
Batch quota reservation preserves history while avoiding per-note full quota
scans: the controlled 500-note comparison was 6,963.56 → 581.90 ms. The first
large capture remains expensive; it is not a background operation.

For Beamer, five selections in an 800-frame fixture changed from 207.3 to 5.8 ms,
and the tab strip is bounded to 60 elements. Initial creation was 303.9 versus
328.4 ms, so this is a selection/context improvement, not a deck-load claim.
For a 100-page PDF fixture, deferred highlight setup returned in 0.4 ms and
explicitly completing its index took 683.4 ms. Ordinary note PDF canvas rendering
remains eager; the local PDF reader retains visibility-driven page rendering.

Capacity limits remain independent of timing. The implementation does not promise
zero lag at every simultaneous maximum or with every external class/package.

### Desktop runtime checks

The Linux Electron smoke loads the production main/preload through `axiom://app`,
passes the awaited active-resource module import, exercises real font/package IPC
(718 bundled font resources), compiles a 75,279-byte note PDF, preserves the exact
seeded legacy note/profile identity, and compiles/presents Beamer with successful
fullscreen entry and exit. No unexpected page errors occurred.

The local Linux Electron 44.2.0 binary and all 72 distribution files matched the
prepared cache; its ELF dependencies resolved. An independent upstream Linux ZIP
was not available for a fresh archive/member recheck. BrowserWindow preferences
remain `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, but the
headless test requires `--no-sandbox`; it does not establish OS sandbox effectiveness.
`AXIOM_SELF_TEST` skips only the single-instance socket. Scope, runtime hashes,
screenshots and results are in `tests/v29-linux-electron/`.

The separate packaged-ASAR smoke imports the exact extracted
`resources/app.asar/app/src/main/assets/active-resources.mjs` through a file URL,
with the original `app.asar.unpacked` sibling present. It verifies nine expected
current/preamble/shared/history/project resource roots, literal/comment exclusions,
fixture-source preservation, and both native and renderer limit modules. The ASAR
and all 26 unpacked files remain byte-identical afterward. Results and before/after
hash manifests are in `tests/v29-linux-electron-asar/`. This verifies that import
path in Linux Electron; it is not Windows execution.

### Build provenance and archive contract

Release preparation uses locked npm dependencies, including Playwright Core
1.62.1 for tests, and the pinned official Electron 44.2.0/NSIS archive route.
`tools/BROWSER-TESTS.md` and `WINDOWS-BUILD.md` document normal `npm ci` setup,
managed Chromium installation, explicit executable overrides and additional PDF/
Electron prerequisites. The tests require no fixed temporary Chromium directory
or hosted-runtime path. A prerequisite smoke is not an application pass.

The isolated builder records a strict production manifest and a **separate
build-input manifest**. The latter adds the lockfile, actual build/preparation/
verification scripts, pin manifests and configured build resources, including
the ICO. Both the original source and isolated snapshot are checked after copying,
before building and after package verification. Generated evidence and outputs
are excluded to avoid self-reference; the production ASAR allowlist remains strict.

The completed isolated build records current evidence in:

- `tests/frozen-production-source.json` and `tests/frozen-build-inputs.json`;
- `tests/windows-package-verification.json` and its summary;
- `tests/build-toolchain-integrity.json` and `INSTALLER-SHA256.txt`;
- `tests/v29-windows-release-handoff.json` and the isolated build log.

The installer is `AxiomaTeX-Setup-1.18.0-x64.exe`, **151,246,081 bytes**, with
SHA-256 `66531616e70125edca0ca0a7eb27c78e1bff178a1cb61343f93c3ac23e263036`.
It contains the Windows AMD64 application; the NSIS installer and uninstaller
wrappers are x86 and use `asInvoker`. Application, installer and uninstaller
metadata all identify 1.18.0. All seven embedded icon sizes match the source ICO.
The application, installer and uninstaller remain unsigned.

The official-cache build checks 73 Windows Electron archive members and 72
unchanged runtime files, rejects unexpected runtime/payload files, compares all
103 extracted installer payload files, and checks the ASAR integrity resource.
The app ID, installer GUID, per-user installation and retained app-data policy
remain unchanged. Neither extraction nor those identity checks establish that a
Windows upgrade was executed.

The strict frozen production manifest contains 1,298 entries, including
`package.json`; the ASAR verifier compares 1,297 source files and separately
normalizes/checks packaged metadata. Forty additional build-input entries freeze
the recipe and configured resources. The original and isolated snapshot match
both manifests after the build and after the packed-ASAR smoke.

`tools/package-source.py` includes `docs/` recursively and verifies ZIP members
against both frozen manifests. Its focused fixture covers a release guide and a
nested compatibility guide. The installer wrapper checks the exact versioned
EXE against the extracted-package report and verifies its bytes inside the ZIP.
The source archive's own final hash is recorded outside that archive to avoid a
self-referential checksum. The final ZIP receipts and `SHA256SUMS.txt` identify
the delivered archives; the installer ZIP also contains the verified EXE checksum.

### Reading preset documentation

`READING-PRESETS.md` records the reasoning and original sources for the four study
presets. The current interface contains the short reading-choice introduction
and existing customization controls; it has no separate evidence panel. No new
reading/memory efficacy claim or UI is introduced by this documentation change.

---

## Historical record: AxiomaTeX 1.17.0

This retained 1.17.0 record describes its seven fixes and additions and their
Note Taking/Beamer integration. Its test counts and measurements belong to that
release, not to the current 1.18.0 changes.

### Automated and application checks recorded for 1.17

The complete process-isolated Node suite passed **877 tests**, with zero failures,
skips or cancellations (`tests/v28-node-suite.txt`). This includes native vault,
PDF storage, history, package safety, source/selection mapping, Markdown imports,
callout transforms, exact edit provenance, and managed-PDF export tests.

| Area | Current evidence |
| --- | --- |
| Replace/All, regex, nested identities/styles, Undo/Redo, exact whitespace, save/reload | `tests/v28-callouts-app/report.json` (11 browser checks) |
| Typed wiki pairing/chooser, explicit creation, aliases, IME/paste/literal/stale guards | `tests/v28-typed-wiki-links/results.json` (16 browser checks) |
| Embed consent, selectors, themes, narrow layout and file import UI | `tests/v28-embed-ui/report.json` (9 browser checks) |
| Complete note app: dynamic embeds, source edits, rename, files, export choices, navigation and reload | `tests/v28-embeds-app/report.json` (11 browser checks) |
| Annotation rename, graph/link/history/PDF updates; compiled preamble Apply/Revert/retry/restart | `tests/v28-compiled-preamble/report.json` (8 browser checks) |
| Beamer context isolation, failed-save recovery, dependency refresh, verified host navigation and export guards | `tests/v28-beamer-context/report.json` (10 browser checks) |
| Actual article PDFLaTeX embeds, macro scopes, PNG/PDF, captions/labels and multipage notes | `tests/v28-embed-engine/report.json` (7 PDF fixtures) |
| Actual Beamer PDFLaTeX embeds, fragile content, managed PDFs and figure/table captions | `tests/v28-beamer-embeds/report.json` (6 PDF fixtures) |
| Full application, graph and native saves with 1,000/2,500 notes | `tests/v28-fullapp-performance/report.json` |

The full-app embed run recorded 16 document compilations with no source-navigation
verification errors, no browser errors, and no external requests. It checks the
actual exported TeX/PDF bytes, not just a button response. Generated embed regions
are excluded from navigation instrumentation; surrounding host prose keeps its
verified original offsets. Embedded material is edited through **Open source**.

The browser gates run real Chromium, production modules and bundled PDFLaTeX/PDF.js.
Where identified, an explicit loopback Native bridge calls real filesystem VaultStore,
PDFStore and history code. This replaces Electron IPC/OS dialogs for the harness; it
does not imply a Windows installation. Native file-import tests additionally exercise
actual PDF workers, annotated-note recovery, image validation and rollback cleanup.

The old v13 link harness contains two expectations that also fail on unchanged 1.16:
center-click caret placement on a synthetic one-pixel math image and legacy theorem
link overlays. An adapted fixture checks the current behavior; all 11 remaining
link/editing checks pass. The original historical fixture remains unchanged.

### Large-vault measurements recorded for 1.17

The complete app exercised both Source and Live with the graph open. Exact source,
caret, scroll position, filesystem data and reload were checked. All four workloads
kept a zero scroll delta and exact persisted content; browser errors/missing assets
were empty. Measurements are from this Linux/Chromium test machine, not Windows
hardware promises.

| Notes | Mode | Input handler p95 | Paint p95 | Filesystem save p95 |
| --- | --- | ---: | ---: | ---: |
| 1,000 | Source | 2.89 ms | 18.08 ms | 20.84 ms |
| 1,000 | Live | 6.02 ms | 22.00 ms | 16.69 ms |
| 2,500 | Source | 3.40 ms | 21.35 ms | 38.62 ms |
| 2,500 | Live | 7.31 ms | 33.13 ms | 34.60 ms |

Input-to-paint starts at event capture; separate heartbeat measurements in the report
include blocking between events (maximum 166.8 ms in these workloads). These are
bounded test workloads, not a guarantee for every vault, device or LaTeX package.

### Release packaging

Final installer extraction, production hash matching, ZIP CRC checks and toolchain
provenance are recorded by the isolated build in `tests/windows-package-verification.json`,
`tests/build-toolchain-integrity.json`, and `tests/frozen-production-source.json`.
The installer is unsigned. The Windows executable is cross-built and inspected;
no actual Windows installation or execution is claimed.

### Operational bounds

Embed framing uses already bundled LaTeX facilities. PNG/JPEG and managed PDF pages
are supported; arbitrary file formats and a full presentation as an embedded note
are not. PDFs use their immutable stored originals. Include/omit choice is explicit
and source-visible; unresolved choices or conflicting content block exports while
previews retain actionable placeholders. Advanced macro programming may need a
shared preamble or simpler embedded section. Depth/count/size limits and the managed
PDF resource budget are described in README.md. Existing raster limits remain intact.

---

## Historical record: AxiomaTeX 1.16.0

This release implements the fourteen requested improvements. Prior functionality
remains in the source and regression suite. The historical results below are
retained as historical evidence, not represented as fresh tests.

### Checks recorded for 1.16

The combined Node regression suite passed **762 tests**, with no failures,
cancellations or skips (`tests/v27-node-suite.txt`). Focused browser evidence
includes:

| Area | Evidence |
| --- | --- |
| Nested callouts, LaTeX titles, child styling/folding, exact edits and scroll | `tests/v27-callouts/report.json`, `tests/v27-callouts-app/report.json` |
| Retained callout appearance and Beamer behavior | `tests/v27-callouts-legacy/report.json` |
| Drawing canvas, transparent export and figure sizing | `tests/v27-drawing/report.json`, `tests/v27-drawing-app/report.json` |
| Existing image paste/upload/recognition choices | `tests/v27-image-workflow-browser/results.json` |
| Syntax colors, find/replace, safe regex, predictive completion | `tests/v27-editor-tools/results.json`, `tests/v27-editor-assist-provenance/results.json` |
| Graph focus, incremental parsing, hidden layout, 1k/3k performance | `tests/v27-graph/behavior-report.json`, `tests/v27-graph/report.json` |
| Full workspace with native filesystem vault persistence, 1k/2.5k notes | `tests/v27-fullapp-performance/report.json` |
| Native vault save/load/cache correctness and timings | `tests/v27-vault-performance.json` |
| Shared definitions and Beamer projection/save-failure preservation | `tests/v27-shared-beamer/report.json` |
| Local PDF highlight click, overlap chooser, native selection | `tests/v27-local-pdf-highlight-click/report.json` |
| Existing PDF/editor routing and pane behavior | `tests/v27-workspace-navigation-qa/report.json` |

The tests use real Chromium, the application's bundled PDFLaTeX and PDF.js for
rendered checks, and actual native VaultStore filesystem writes where identified.
Browser Native bridge fixtures are explicit. No OCR requests, external AI calls,
font purchases or Windows execution are implied by these checks.

### Large-vault measurements

Full-app tests used real key events with the graph open and two rendered math
fragments in Live. Each workload entered 82 characters and checked exact source,
caret, scroll, graph node identity/positions, saved `.tex` bytes, and reload.

| Notes | Mode | Input-handler p95 | Event-capture-to-paint p95 |
| ---: | --- | ---: | ---: |
| 1,000 | Source | 2.46 ms | 21.76 ms |
| 1,000 | Live | 7.43 ms | 22.30 ms |
| 2,500 | Source | 3.99 ms | 26.53 ms |
| 2,500 | Live | 7.43 ms | 34.27 ms |

Typing triggered no graph rebuilds. This Linux Chromium benchmark is not a
Windows IPC or user-hardware guarantee. Capture-to-paint excludes queueing before
the captured event. At 2,500 notes, periodic synchronous save work took about
47 ms on disk, and the test HTTP bridge added overhead; heartbeat gaps reached
about 158 ms. The app therefore still can pause during persistence. The 10,000-note
capacity and 24-million-character metadata budget are bounds, not a claim that
all maximum-size vaults have these timings. Oversized input is rejected explicitly.

### Preservation and behavior

- Callout anchors consume exact known source edits. Independent edits around an
  inner card are replayed in order; title/style-only changes preserve children.
  Nesting has no three-level cap; pure checks cover 100 levels. Crossing ranges
  are invalid. Child cards do not inherit outermost global appearance overrides.
- Rendered Live position mapping uses measured fragment glyphs, then conservative
  source fallbacks when glyphs cannot map reliably. It does not invent a word
  position for arbitrary generated package output.
- The editor retains its scroll offset through repaint/selection restoration.
  Explicit source/PDF navigation intentionally scrolls to the selected range.
- Saved drawing projects are separate from exported PNGs. Backup imports preserve
  their editable geometry, safely remap ID collisions and deduplicate repeated
  project imports; invalid or oversized project data is rejected. Shared panes
  synchronize changes and discard stale peer undo histories. Generated PNGs have
  an alpha channel; actual PDFLaTeX export verifies embedded image transparency.
- PDF highlight clicks do not put pointer-catching layers over selectable text.
  Overlapping annotations use a chooser; links always point to saved note IDs.
- Shared LaTeX remains a separately stored declaration collection, with local
  overrides. Storage errors cannot stop saving a note. Backups and annotated PDF
  exports preserve resolved preambles without changing the original note source.
- Search/replace has bounded worker execution and output-size checks. Completions
  and syntax colors operate locally and preserve IME, comments, and verbatim text.

### Windows delivery

The installer uses the unchanged application ID, per-user data location and
upgrade GUID. The isolated builder freezes production source, extracts the actual
NSIS installer and application payload, and checks hashes, PE metadata, runtime,
ASAR contents, unpacked native dependencies, icon and license material. Source ZIP
files are compared with the frozen manifest, and the installer ZIP's EXE is
byte-compared with the verified installer.

The final 1.16.0 build matched all **1,281 production files** and **100 extracted
installer payload files**. The ZIP and source-archive checks compare their actual
bytes with this verified build. Evidence is in `tests/windows-package-verification.json`,
`tests/build-toolchain-integrity.json`, and `tests/frozen-production-source.json`.

The Windows installer is unsigned. It is cross-built and inspected, but cannot
be installed or executed on a native Windows desktop in this environment.

## Historical record: AxiomaTeX 1.15.0

This release extends the shipped 1.14.0 source archive, SHA-256
`01fedb32aadc142aedd15893fe5e04dbbb590ea2431762f88ef9cde47bdb2939`.

It adds background indexing, named saved searches, recoverable note history,
local PDF highlights, full-feature Annotation Notes, mandatory graph provenance,
portable LaTeX/PDF exports and backup recovery. The reading preset Evidence panel
and research disclaimer sentence are removed as requested.

### Verification recorded for that release

| Check | Result | Evidence |
| --- | --- | --- |
| Combined Node regression suite | 686 passed; no failures, cancellations or skips | `tests/v26-node-suite.txt` |
| Incremental search and saved searches, real Web Worker | 8 workflows passed; 2,000-note responsiveness fixture | `tests/v26-note-discovery/report.json` |
| Retained full-app search and backlinks | 8 passed | `tests/v26-note-discovery-regression/report.json` |
| History comparison, checkpointing, rollback and persistence | 7 passed | `tests/v26-note-history/report.json` |
| History entry points, restoration and Beamer session integration | 4 passed | `tests/v26-note-history-app/report.json` |
| Local PDF annotations, selection geometry and rotation | 14 passed | `tests/v26-local-pdf-annotations/report.json` |
| Existing local reader regressions including password flow | 7 passed | `tests/v26-local-pdf-reader-regression/verification.json` |
| Full-app Annotation Note, vault copy, graph, export and reimport | 8 passed | `tests/v26-pdf-workspace/report.json` |
| Exact LaTeX/original/resources, existing PDF content and appendices | 16 Node + 5 independent browser/PDF checks passed | `tests/v26-pdf-annotations/` |
| Shared compiler, custom resources/layout, PDF highlights and export worker | 5 passed | `tests/v26-pdf-annotation-compile/report.json` |
| Native PDF storage, races, recovery journals and unpacked worker | 18 passed | `tests/v26-native-pdf-store.txt` |
| Native PDF/history/deletion and save behavior | 5 passed | `tests/v26-native-pdf-integration.txt` |
| Full portable backup, ID/title collisions, history and rollback | 8 passed | `tests/v26-vault-backup/report.json` |
| Retained PDF-to-editor navigation, mode and pane behavior | 8 passed | `tests/v26-workspace-navigation-regression/report.json` |
| Retained callout appearance, folding and full-app workflows | 18 passed | `tests/v26-callouts-regression/report.json` |
| Retained research/replay/assumption backup behavior | 6 passed | `tests/v26-backup-research-regression/report.json` |

The browser tests use actual Chromium, bundled PDF.js and PDFLaTeX. Native-backed
fixtures use the actual filesystem VaultStore, PDFStore worker and NoteHistory,
with local bridge adapters in place of Windows dialogs. No native Windows
execution is claimed. Rendered PDFs were inspected through PDF.js and Poppler.
Screenshots include narrow panels, graph types, history differences, selectable
rotated PDFs and typeset annotation appendices. Final reports record no unexpected
browser errors or external requests.

### Persistence and export boundaries

- The external PDF remains byte-for-byte unchanged. Managed originals are checked
  against their SHA-256 hash before reuse. A saved vault record is authoritative;
  background PDF generation can recover from interrupted or superseded writes.
- Native saves reject dangling Annotation Note origins before changing sources or
  history. Removing highlight ink preserves attached notes and their selected
  passage. Individual PDF deletion is blocked while Annotation Notes depend on it.
- PDF exports retain native Highlight/Text annotations and their appearances;
  they do not rasterize the source document. Exact LaTeX, preambles, resources,
  settings and original PDF are attached. The default export additionally appends
  actual typeset note pages. Raw-source export is an explicit fallback when a
  note cannot compile. Original forms, annotations and attachments are retained.
- Only current PDF/source snapshots can export. Races, failed saves, changed
  vaults, external file changes and stale selections do not overwrite newer work.
- Portable backup restores new/remapped identities for colliding data, validates
  history before committing imported notes, and retains historical image files.
  A failed note commit removes newly staged, uncommitted PDF originals.
- Managed annotation originals are limited to 64 MiB each and 512 MiB per vault;
  generated/viewer PDFs and complete portable JSON backups are limited to 256 MiB.
  Annotation resources and compiled appendices have 48 MiB and 64 MiB limits.
  History is bounded to 512 MiB per vault with 128 MiB portable history archives.
  Oversize operations fail explicitly; folder copies preserve larger vaults.
- Protected PDFs remain readable through the existing password flow. Annotation
  requires an unencrypted copy and selectable text. Existing PDF signatures are
  preserved in the exact embedded original; a changed annotated copy is not
  claimed to retain the original signature's validity.

### Windows packaging

The release uses the pinned official Electron 44.2.0 x64 runtime and NSIS tools.
The installer is extracted; every packaged production file, unpacked worker
resource, runtime member, icon and executable version is checked. The matching
source ZIP is compared with the frozen production manifest. The installer ZIP
contains the actual EXE. See `tests/windows-package-verification.json` and
`tests/build-toolchain-integrity.json` for final package evidence.

The installer is unsigned. It was cross-built and inspected, not installed or
executed on a Windows machine in this environment. Existing application ID,
installer identity, per-user scope and data location remain unchanged.

## Historical record: AxiomaTeX 1.14.0

This release extends the shipped 1.13.0 source archive, SHA-256
`d3c6045eceb5c4cccbdc33e23110d9ef8d9d45466d6a32a243093ddb97c9ec75`.
It adds standalone Live references, local note search, backlinks, five Beamer
presets and four reading presets, and repairs PDF/source navigation.

### Verification recorded for that release

| Check | Result | Evidence |
| --- | --- | --- |
| Combined Node regression suite | 594 passed; no failures, cancellations or skips | `tests/v25-node-suite.txt` |
| Actual PDFLaTeX reference rendering and exact-source editing | 9 passed | `tests/v25-live-references/report.json` |
| Search, backlinks, native vault data and full-app navigation | 8 passed | `tests/v25-note-discovery/report.json` |
| Twelve Beamer styles and standalone export | 13 passed | `tests/v25-beamer-presets/report.json` |
| Full-app Beamer presets, source preservation and failed-save handling | 17 passed | `tests/v25-beamer-presets-ui/report.json` |
| Reading presets, contrast, fonts and rendering | 9 passed | `tests/v25-reading-presets/report.json` |
| Reading presets in the complete app, save/reload and reset | 6 passed | `tests/v25-reading-app/report.json` |
| Retained appearance controls and custom themes | 15 passed | `tests/v25-appearance-regression/report.json` |
| PDF navigation with real PDF text layers | 9 fixtures passed: 535 forward and 525 inverse positions | `tests/v25-pdf-navigation/report.json` |
| Adjacent/nested font groups, tiny text, URLs and footnote selection | 8 passed: 286 forward and 286 inverse positions | `tests/v25-pdf-navigation-groups/report.json` |
| Retained PDF-to-editor routing, resize, minimized peers and Beamer | 8 passed | `tests/v25-workspace-pdf-navigation/report.json` |
| Retained callout appearance, folding, editing and Beamer workflows | 18 passed | `tests/v25-callouts-regression/report.json` |

Browser reports record unexpected page errors. The final reports have none.
Visual review includes rendered references, narrow search and appearance dialogs,
backlinks, all twelve Beamer previews, Live prose/math, and existing callouts.
Historical v14–v24 evidence remains in the source archive; it is not represented
as freshly rerun evidence.

### References and PDF navigation

- Complete standalone reference, citation, URL and supported prose commands become
  editable rendering atoms. Full document/deck auxiliary data supplies real values,
  including forward and cross-slide references. Missing labels/citations remain
  editable with diagnostics; no fake number or cached question mark is substituted.
- Existing math delimiters and environments retain their single math context.
  Comments, literal URL punctuation, nested arguments and incomplete commands have
  focused parsing checks. Source round trips preserve the original LaTeX.
- Appropriate LaTeX packages still apply. Nonprinting setup declarations and
  standalone labels are retained as editable source in Live. Arbitrary package
  commands are not claimed to have an automatic prose renderer.
- Position mapping uses the current compilation's source anchors and measured PDF
  glyph positions. It handles typographic quotes/dashes, TeX accents, adjacent
  rendered arguments, nested font changes and footnote markers. It does not search
  for a similarly worded passage elsewhere in the document.
- The original, uninstrumented PDF remains the displayed/exported PDF. Comparing
  the instrumented copy requires identical page geometry, extracted text and order;
  vertical position, font transforms and heights remain tightly bounded. Horizontal
  run origin/width may differ by at most 0.5 PDF points because marker nodes can
  affect microtype protrusion. Final highlights bind to the original PDF's measured
  words, including substring boundaries inside merged runs.
- Stale PDFs, generated titles/page numbers, unsupported rotated text, or custom
  macros that change layout or consume instrumentation decline navigation. Selection
  checks require the complete selected printable range to resolve, rather than
  silently dropping an unmapped part. The reason is shown without losing content.

### Local discovery

- Search indexes note titles and current source, including individual Beamer frames.
  Matching ignores case and diacritics while retaining original source offsets.
  Multiple words, quoted phrases, safe excerpts and keyboard navigation are tested.
- Current-vault results use in-memory notes. All opened vaults adds saved notes in
  previously registered vaults through a read-only native bridge. It does not scan
  arbitrary disk folders. Unavailable vaults, size limits and stale results are
  reported. No search content is sent to an external service.
- Cross-vault navigation verifies the target vault token and current source before
  selecting a result. A local PDF pane is preserved. Matching Live/Source editors,
  minimized panes and Beamer frames are exercised by the application tests.
- Backlinks follow actual wiki-link targets, including aliases and imported canonical
  folder paths. Comments and verbatim code are excluded. Ambiguous duplicate titles
  are not guessed. The collapsed panel groups incoming occurrences with excerpts
  and line/slide navigation.

### Presets and reading evidence

All twelve Beamer presets are compiled with the bundled PDFLaTeX engine. Applying
a style preserves frames, custom declarations, geometry and individual slide font
sizes. Copenhagen's native footer is used without a duplicated slide counter.

Study Serif, Study Sans, Study Large and Study Evening include UI/Live fonts,
sizes and colors, plus a corresponding bundled PDF prose font. Live-only font
selection does not overwrite the document's mathematics family or exported layout.
Original presets, custom named themes, callout styles and manual settings remain.

The reading presets are design choices informed by legibility and accessibility
research, not clinically or experimentally validated interventions for retention.
There is no supported claim that one font is best for learning mathematics or
physics. `READING-PRESETS.md` records the reasoning and original source studies.
The evidence panel mentioned in the original 1.14 interface was removed in 1.15
and is not part of the current reading-preset interface.

### Windows package verification

The isolated build uses checksum-pinned official Electron 44.2.0 Windows x64 and
NSIS tools. It freezes production source, builds the installer, extracts its actual
payload, and compares all production and payload files. It checks PE metadata,
runtime hashes, ASAR integrity, licenses, per-user installation and the unchanged
upgrade identity. Embedded icon images are compared with the supplied logo.

Evidence: `tests/windows-package-verification.json`,
`tests/windows-package-verification-summary.json`,
`tests/build-toolchain-integrity.json`, `tests/frozen-production-source.json`, and
`INSTALLER-SHA256.txt`. Packaging verifies ZIP CRCs, hashes the actual EXE inside
the installer ZIP, and compares the source archive against the frozen production
manifest. The installer ZIP contains the EXE and install/use instructions.

### Scope and limits

UI and compiler checks ran in Linux Chromium using the real application modules,
bundled PDFLaTeX and PDF.js. Native vault-search tests use temporary filesystem
vaults; browser integration uses an explicit bridge fixture. No external OCR, AI
service or font purchase is involved.

The Windows installer was built, extracted and inspected; it was not executed on
a native Windows desktop in that earlier cross-build environment. Local pre-signing builds leave Authenticode signing disabled until signed for commercial release or certified via Microsoft Store.
Existing LaTeX/package compatibility limits remain. Broader optimization and
additional-feature proposals beyond the authorized items await the user's approval.
