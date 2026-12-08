# AxiomaTeX 1.21 — Live navigation and scrolling repairs

This release concentrates on two reported problems: clicking rendered Live
content sometimes revealed the wrong source position, and the editor could jump
to a distant or apparently blank part of the document. The supplied outer-measure
note and its embedded Heine–Borel theorem are retained as regression fixtures.
Their text, LaTeX, spelling, mathematical statements, and embed reference were
not rewritten.

The existing editor, parser, PDFLaTeX engine, workspace and pane controllers,
routing, native bridge, error handling, and vault format remain in use. This
guide covers the core `1.21` Live navigation and scrolling repairs; subsequent
`1.21.x` commercial enhancements—including the intentional retirement of
cross-note shared LaTeX preamble inheritance in favor of per-note isolation and
vault `.sty` files, multi-file Render trees, LaTeX Suite snippets, Open Image,
UI Craft hardening, and per-note multi-compiler selection (`PDFLaTeX`,
`XeLaTeX`, `LuaLaTeX`, experimental `TeXyoN` near-instant live preview) plus
per-note `Auto compile`—are documented in `docs/ENHANCEMENTS-GUIDE.md`.

## What changes when you use Live

Click a word or mathematical symbol in a rendered fragment. Its LaTeX becomes
editable, with the caret placed at the corresponding source position. The editor
keeps that caret near the vertical position you clicked, subject to the normal
limits at the beginning and end of the scrollable document. A tall proof or list
can therefore expand without leaving the caret several screens below the view.

When you leave the editable block and it returns to rendered content, the editor
also keeps the visible passage in place. This adjustment uses a caret that is
actually visible. If you deliberately scroll away from the caret before leaving
the editor, the old selection does not pull the view back. Background repaints
retain the resulting scroll position.

These adjustments affect the editor pane where the action occurred. A duplicate
PDF pane keeps its own reading position.

### Headings, repeated words, and mathematical commands

The cursor map now distinguishes a known generated heading such as
**Definition** or **Proof** from an identical word written in the body. Generated
heading text points to its environment opener; an optional title and a repeated
body word retain their own source positions. Restoring a caret at the very first
source character also chooses an editable text node with a visible caret, rather
than an empty boundary placeholder.

The map recognizes the named infimum/supremum operators and literal
zero-argument command aliases, including the `\eps` alias used in the supplied
note's Commands context. A printed symbol maps to the invocation in the note,
not to its definition in the preamble. Declaration order and local scopes are
respected. Unsupported redefinitions, cyclic aliases, and excessive expansion
retain a bounded fallback; the mapper does not execute arbitrary author macros.
Custom theorem declarations and changed proof headings are treated
conservatively instead of assuming the default generated label.

### Content around embedded notes

The existing embed renderer expands a reference into a generated preview while
retaining the original host source and a record of that expansion. Previously,
the editor discarded the entire measured cursor map of any fragment containing
an expanded embed. In the supplied example, that affected a whole long
`enumerate` containing several proofs, including ordinary host text far before
and after the embedded theorem.

The correction translates the measured preview positions back through that
existing expansion record. Host text before and after the embed keeps its exact
source position. Generated embedded content belongs to the original reference
in the containing note; revealing it does not insert the other note's text into
the host source. The existing controls for opening an embedded note and editing
its reference remain available.

## What changes when you scroll

### Obsolete blank scroll space

Line numbers were drawn by an overlay inside the scrollable editor. Its position
followed the scroll offset, so its own lower edge could preserve an old, much
taller scroll range after the visible content became shorter. This explained
the large blank area after Live content contracted or a deeply scrolled Live
pane switched to Source.

The line-number overlay now uses the viewport's existing parent and remains
outside the document's scrollable content. It still follows the viewport,
wrapping, font size, and layout. Its position cannot manufacture a blank tail.
Line numbers and current-line indicators remain available.

### Preview images becoming ready

A second layout effect could occur during a repaint: a newly created preview
image could briefly have zero height before decoding, even when its image data
was already cached. That temporary height could mislead a scroll adjustment.
The editor now reserves the known image proportions immediately. A deliberately
delayed-image regression verifies that the pending and decoded image occupy the
same space, with identical final image pixels.

### One Source scrolling area

Source previously combined a scrollable parent with a textarea that could not
shrink below 200 pixels. Opening Find and Commands, using a short window, or
changing pane layout could make the available area smaller than that minimum.
Both elements could then scroll.

The Source textarea now fits the available pane height and owns Source scrolling.
The containing viewport does not create a second Source scroll range. Wheel
input at the end of the textarea also stays within that editing area. Live and
PDF retain their own established scrolling behavior.

## Reproductions and verification

The investigation preserved the delivered 1.20 source and recorded its failures
before applying the corrections. Two kinds of browser tests are distinguished:
actual PDFLaTeX/PDF.js navigation tests, and tests that isolate editor layout
without a TeX worker. The full workspace test uses the supplied note beside its
actual compiled PDF, with its embedded theorem resolved.

| Reproduced layout case | Before the correction | After the correction |
| --- | --- | --- |
| Deep Live → Source in the isolated editor | Outer scroll offset 6,791 px; scroll height 7,209 px in a 418 px viewport | Outer offset 0; scroll height equals the 418 px viewport |
| Long Live content becomes short | Outer offset 7,836 px; scroll height 8,254 px despite the short content | Outer offset 0; no obsolete blank tail |
| Source in a 118 px pane | Textarea remained 200 px tall; wheel input moved the outer viewport 82 px | Textarea fits 118 px; the outer viewport stays at 0 |
| A visible source caret collapses back to a rendered passage | The corresponding passage moved above the visible pane | The passage remains at its previous vertical position, within normal rounding |

The full workspace baseline separately reproduced an outer Source offset of
4,039 pixels and wrong click destinations on both sides of the embedded theorem.
The exact before-and-after reports, current release gates, and execution limits
are recorded in `VALIDATION.md` in the installer and source packages. Baseline
reports that contain failures are retained as diagnosis evidence.

The source kit includes the supplied fixtures under
`tests/fixtures/v32-navigation/`, the actual-compiler click harness, the complete
workspace harness, and the isolated scroll/collapse regressions under `tools/`.
Expected click positions come from independently inspected printed PDF text and
its measured glyph positions, rather than from choosing successful entries in
the cursor map being tested. Every navigation check also verifies that the
original source survives the transition.

## Existing behavior and limits

The correction reuses the current rendering and source-mapping pipeline. It does
not add a second compilation to handle a click. It preserves exact source text,
the existing edit/history behavior, note links, embeds, callout controls, source
syntax coloring, and line numbers. The previous command/theorem/package repairs,
indentation behavior, Beamer rehearsal, linked mathematical drawing labels,
layers, snapping, and PNG/SVG/PDF drawing export remain available.

The three workspace modes remain Note Taking, Beamer, and Render. The existing
10,000 logical-line and 2,000,000 UTF-16-character document limits remain. The
release does not make a new claim about worst-case typing speed in large vaults
or the compilation time of arbitrary long documents; the earlier measured
performance results and their limits remain in the historical validation record.

A rendered document can contain generated material without a unique editable
character: an automatic heading, numbering, embedded source, a graphic, or output
produced by a complex macro. Navigation follows available source provenance and
retains the existing fallback where exact glyph correspondence is unavailable.
The tests establish the behavior of the supplied example and the recorded
regressions; they are not a proof of exact per-glyph correspondence for every
possible LaTeX package and macro.

## Stability & reliability fixes in 1.21.2

Version `1.21.2` delivers a full-codebase architecture audit hardening pass (`v67`–`v70`) across all workspace modes, compilers, and packaging pipelines without breaking existing user workflows or vaults:

- **TeX compilers & live preview:** Eliminated wedged TeXyoN worker hangs, cross-note live raster corruption, aborted-pass `ImageBitmap` retention, and BusyTeX worker lifecycle races / 50–100 MB bundle buffer retention; fixed TeX Live 2026 download status/cancel state, `xdvipdfmx`/`bibtex8` error surfacing, multi-line `fontspec`/Lua/`polyglossia` preamble sanitization for Live previews, and TeX 79-column wrapped error paths.
- **Workspace, editor & UI polish:** Fixed deleting the last ordinary note alongside PDF/Render/Beamer documents, Focus Mode reveal/dismiss & mouse-click focus cleanup, multi-pane movement skipping minimized panes, local PDF pane duplication & Render subfile PDF synchronization, IME-safe title `Enter` & equation preview handling, vault backup compact fallback, `CraftSelect` keyboard/resize behavior, `GraphView` reduced-motion/zoom convergence, and CSS Tier 1 hover specificity & dark-mode error contrast.
- **Beamer, Render, Figure Studio, PDF & desktop persistence:** Hardened Beamer `<overlay>`/`fragile`/Rehearsal/deck-title handling, Render file-tree folder remapping & async vault-token guards, Figure Studio `liveStyleBase` scoping, layer-scoped Z-ordering, `Ctrl+A`/clipboard/polyline/uniform resize/TikZ opacity & eraser cutout export, local image/PDF viewer concurrent-open cleanup, desktop preamble inheritance sync, symlink/junction `.md` imports, and `ctimeNs`-aware project-file stat caching.

## Install or update

1. Close AxiomaTeX. The existing **Back up all notes** command can save a portable
   copy before updating.
2. Extract `AxiomaTeX-Windows-Installer-1.21.2.zip`.
3. Run `AxiomaTeX-Setup-1.21.2-x64.exe` for the same Windows user as the existing
   installation.
4. Reopen the note and use Live normally. No source conversion or special option
   is required for the repairs.

The application ID, upgrade identity, and note-data location remain unchanged.
AxiomaTeX source code is licensed under **GNU AGPL-3.0** (`LICENSE`), while the `AxiomaTeX` and `SertackerTex` names, icons, and brand assets remain exclusive trademarks governed by `TRADEMARKS.md` and `BRANDING-LICENSE.txt` (see also `EULA.md`, `PRIVACY-POLICY.md`, and `SUPPORT.md`).

For Microsoft Store installations, packages are signed and updated automatically by Microsoft Store. Standalone `.exe` builds built prior to Authenticode signing are extracted and checked
against the frozen production inputs and pinned runtime; see `VALIDATION.md` and `WINDOWS-BUILD.md`.
