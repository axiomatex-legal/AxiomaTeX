# AxiomaTeX 1.22.1 for Windows (`GNU AGPL-3.0`)

AxiomaTeX (formerly Axiom Notes) is an open-source (`GNU AGPL-3.0`), offline-first LaTeX desktop studio created by **Juan Samuel A. Ordonio (`SertackerTex`)** with three
workspace modes: **Note Taking**, **Beamer**, and **Render**. Notes, presentations,
complete LaTeX documents, mathematical drawings, linked-note graphs, local PDF panes, and multi-format image panes share a vault.
Actual PDFLaTeX runs locally by default through the bundled WebAssembly engine with zero telemetry, and individual notes or Render documents can also select per-note **XeLaTeX (TL 2026)**, **LuaLaTeX (TL 2026)**, or experimental **TeXyoN** (with near-instant live PDF preview as you type when **Auto compile** is enabled)—plus per-note **Auto compile** control—from `LaTeX ▾ → Compiler`.

| Mode | What you edit | Default workspace |
| --- | --- | --- |
| Note Taking | Connected notes and Annotation Notes, with an optional separate preamble | Note editor and concept map |
| Beamer | Individual frames, their shared preamble, and the assembled deck source | Frame editor and slides preview |
| Render | A complete traditional LaTeX document, including its own class, preamble and document environment | Source editor and PDF preview |

Use the three mode buttons in the header. Each mode keeps its own pane layout;
the selected mode and layouts are saved with the vault.

## Install, Official Builds & Licensing

**AxiomaTeX** follows the open-source + exclusive-trademark model:

- **Source Code License:** Free and open-source under the **GNU Affero General Public License, version 3.0 (`AGPL-3.0-only`)** — see [`LICENSE`](LICENSE), [`EULA.md`](EULA.md), [`PRIVACY-POLICY.md`](PRIVACY-POLICY.md), [`SUPPORT.md`](SUPPORT.md), and [`CONTRIBUTING.md`](CONTRIBUTING.md). *(Note: `"private": true` in `package.json` is standard npm hygiene preventing accidental publication to npmjs.com and does not restrict your `GNU AGPL-3.0` rights.)*
- **Exclusive Trademarks & Brand Assets (`AGPL-3.0 §7(b)–(e)`):** The **`AxiomaTeX`**, **`SertackerTex`**, and **`Axiom Notes`** names, Mauve logos/icons (`desktop/icon.*`, `desktop/appx/*`), Store identities (`SertackerTex.AxiomaTeX`), and Store artwork are **exclusive trademarks and brand assets of Juan Samuel A. Ordonio** governed by [`TRADEMARKS.md`](TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt). Unofficial builds or forks distributed to others must completely rebrand per `TRADEMARKS.md`.
- **Official Microsoft Store Edition (Recommended — Funds Development):** Purchase and install official signed **AxiomaTeX** directly from the **Microsoft Store** on 64-bit Windows 10 or Windows 11. Your purchase directly funds ongoing maintenance and provides **Microsoft Store code signing (zero SmartScreen warnings)**, one-click installation, and automatic background updates.
- **Building From Source:** You may inspect, modify, and build locally from https://github.com/axiomatex-legal/AxiomaTeX (`npm ci && npm run start`; see [`WINDOWS-BUILD.md`](WINDOWS-BUILD.md)).
- **Direct Windows Installer (`AxiomaTeX-Windows-Installer-1.22.1.zip`):** Extract the ZIP archive, then run the included
`AxiomaTeX-Setup-1.22.1-x64.exe` on 64-bit Windows 10 or Windows 11.
The installer installs for your Windows user and offers Start menu and desktop
shortcuts. It includes the desktop runtime, default PDFLaTeX engine, bundled
XeLaTeX/LuaLaTeX (BusyTeX) WebAssembly runtime, strictly offline experimental
TeXyoN engine, fonts, and supported TeX packages. No separate Java, Python, TeX
Live or MiKTeX is needed. Editing, default PDFLaTeX, experimental TeXyoN, and
the bundled TeX packages work offline. Additional CTAN package/font downloads,
the optional one-time SHA-512-verified TeX Live 2026 non-executable data pack
(~192 MiB, 1,572 packages) when opting a note into XeLaTeX or LuaLaTeX, and
optional image-to-LaTeX recognition require internet.

To update Axiom Notes or AxiomaTeX version 1.0–1.20, close the app and run the new installer
for the same Windows user. Earlier Axiom Notes installations adopt **AxiomaTeX**;
the application ID, upgrade identity and note-data location are unchanged.
Use **Back up all notes** before upgrading to keep a portable copy.

If installing an un-notarized standalone `.exe` build outside the Microsoft Store prior to Authenticode signing, Windows SmartScreen may display an unknown-publisher prompt; verify the installer SHA-256 checksum against `AxiomaTeX-1.22.1-SHA256SUMS.txt` before running (see `WINDOWS-BUILD.md`).

## What's New in 1.22.1 & 1.22.0

See the [1.22.1 release guide](docs/RELEASE-1.22.1.md) (and [1.22.0 release guide](docs/RELEASE-1.22.md)) for the complete changelog. Highlights in **`1.22.1`** include:

- **Comprehensive Architecture Audit & Fragility Hardening (`87` Verified Bug Fixes + `4` Full Fragility Hardening Batches, suites `v81`–`v94`):** Resolved every confirmed High, Medium, and Low audit finding plus edge-case fragilities across all 4 TeX engines & workers, Electron desktop IPC / vault persistence / redirect hardening, CSS cascade & workspace shell, Live/Source editors, embeds, Concept Maps, Beamer, Render, Research, Figure Studio, local PDF/image viewers, and Windows Store `.appx` / build tooling.
- **Note Filename Sync, Figure Studio Layer Merging & Unified Layer Opacity, and Minimalist PDF Icons (`v95`):** Renamed notes immediately synchronize their managed local `<Vault>/<Note>.tex` filenames on disk (including previously renamed `untitled note.tex` files); Figure Studio now supports merging layers safely and applies opacity uniformly layer-wide for reproducible diagrams; and solo PDF view-mode buttons use streamlined minimalist vector icons.
- **Precision PDF-to-Source & A5/A4 Bidirectional Navigation (`v96`):** Repaired word-level highlighting when navigating from PDF to Source or Live mode across both A5 and A4 layouts, enabled seamless `[PDF | Source]` split-pane jump targeting alongside `[PDF | Live]`, and added TeXyoN SyncTeX word-level narrowing.
- **Concept Map Symbols for Beamer & Render, Stable TeXyoN `[Live | PDF]` Scrolling & TeXyoN Note-Title Math Mode (`v96`):** Concept Maps now distinguish **Beamer** presentations (wide landscape slide with play triangle) and **Render** documents (regular hexagon with `<>` chevrons) alongside Note, Annotation Note, and PDF nodes, with matching 5-icon legend and dynamic footer counts; fixed occasional PDF scroll-to-top resets while typing in `[Live | PDF]` under experimental TeXyoN; and added complete bundled Computer Modern / AMS font-shape coverage so math mode renders cleanly in Note titles and large headings under TeXyoN.

Foundation highlights from **`1.22.0`**:

- **Cross-Compiler & Cross-Mode Rendering Speed Overhaul (`PDFLaTeX`, `XeLaTeX`, `LuaLaTeX`, `TeXyoN`):** Adaptive 1-pass BusyTeX `AuxiliaryCache` with fast OpenType/TrueType fontconfig (and automatic Type 1 fallback), priority-queue preemption, PDFLaTeX `/texatt` persistent attachment reuse and lean conditional Live fragment preambles (with 60-token batching and lazy dual fragment workers), lazy Beamer `.base64` loading + compiled-deck LRU cache + 3-slide pre-rendered canvas cache, bounded global compiled-document and cross-note Live fragment LRU caches, and eager background compiler pre-warming.
- **Isolated Render Projects & Custom-Folder Figure Support:** Clicking **`+ New document`** in Render mode creates an isolated project with its own independent File Tree, styles, figures, and `MAIN` root; custom folders in the file tree resolve via `.tex` commands (`\includegraphics{figures/...}`, `\graphicspath{{figures/}}`) across all 4 engines, support external file and OS folder drag-and-drop plus per-folder uploads, and double-clicking any `.tex` file compiles and shows the PDF on the right.
- **Concept Maps Everywhere + Vault-Persisted Node Pinning:** Concept Maps are now directly accessible in **Render** and **Beamer** modes as well as **Note Taking**, and pinned Note, Annotation Note, PDF, Beamer, and Render node coordinates persist cleanly across pane close and app restarts.
- **Solo-Pane PDF View Modes & Streamlined Editor Chrome:** Opening a PDF (or viewing a compiled Note/Render PDF tab) as the sole open pane activates theme-native **Single Page · Fit Page** (default) and **Continuous Scroll · Fit Width** view modes; automatic delimiter pairing now includes `\langle` → `\langle|\rangle` and sized `\big`/`\Big`/`\bigg`/`\Bigg` (plus directional `l`/`r`) pairs for `()`, `[]`, and `\{\}`; removed the redundant `"MINIMIZED"` tray label and `"LaTeX Title"` header preview row while keeping full LaTeX title typesetting in PDFs.
- **Full Deep-Audit Hardening (`v71`–`v77`):** 44 confirmed audit bug fixes and 8 fragility hardenings across all 4 compilers (including cross-engine PDF watermarks), Live/Source editors, Beamer, Render, Figure Studio, embeds, Markdown import, desktop IPC/vault durability, and CSS cascade.

## Commercial & Workflow Enhancements in 1.21

In addition to the Live click-caret and scrolling repairs below, version 1.22.1 builds on the 1.21 enhancements:

- **Strict per-note & per-presentation preamble isolation:** Cross-note and cross-vault shared LaTeX package and preamble inheritance has been retired so packages and custom commands defined in one note never cause errors in other notes. Each note and presentation keeps its own synchronized **Packages** and **Commands**, while vault `.sty` style files (`+ Style (.sty)` / **Project files**) allow explicit opt-in sharing.
- **Multi-file Render mode & out-of-the-box Type 1 T1 fonts:** Integrated multi-file folder and file tree in Render mode (Source and Live views) with nested folders, `\input`/`\include` subdirectory support, `figures/` and `attachments/` image resolution, automatic **MAIN** root document compilation when editing sub-files, Type 1 Computer Modern Super (`ec*`/`tc*`) font mappings so `\usepackage[T1]{fontenc}` works without requiring `lmodern`, and fast single-engine paired compilation.
- **Standalone external-compiler-ready exported & vault `.tex` files:** Downloaded/exported `.tex` files and the `.tex` files automatically saved in the vault folder on disk (`<Vault>/<Note>.tex`, with numeric suffixes such as `<Note>-1.tex` if titles collide) are complete, standalone-compilable LaTeX documents compatible with standard external LaTeX compilers (TeX Live, MiKTeX, and hosted LaTeX services), containing all used and inferred packages, custom commands (`\newcommand`, `\renewcommand`, `\DeclareMathOperator`, `\DeclarePairedDelimiter`, etc.), newly defined and extended/starred theorem environments (`\newtheorem`, `\newtheorem*`), and note preambles—while unwrapping cleanly back into the note editor when reopened or edited externally.
- **Built-in LaTeX Suite snippets, `(` → `)`, `\{` → `\}`, `^` → `^{...}` & `_` → `_{...}` pairing, `+ Math operator` builder, customizable/removable PDF note title, differentiated Zoom vs. Minimize controls, laptop-optimized responsive UI, inline-editable Live embeds, automatic vault folder creation & self-pruning vault list:** Automatic and `Tab`-triggered math hotkeys, automatic parenthesis `(|)`, escaped-brace `\{|\}`, superscript `^{|}`, and subscript `_{|}` pairing, interactive **+ Math operator** (`\DeclareMathOperator` / `\DeclareMathOperator*`) builder alongside **+ Command** and **+ Theorem**, customizable or completely removable note title header in PDF mode (`Note title` size selector in **Page layout** and **Document** settings), visually distinct magnifying-glass **Pane Zoom** pill vs. **Minimize to bottom tray** button, responsive layout optimization for compact laptop screens, one-step **Create a vault** folder creation inside any chosen parent directory on disk, automatic pruning of locally deleted or AxiomaTeX-deleted vault folders from the vault list, removal of the redundant `"MATHEMATICS · PHYSICS"` / `"Saved in [vault]"` metadata strip below note titles for increased vertical editing space, streamlined `![[...]]` Live embed cards (without the redundant `"EMBEDDED"` badge, with direct inline embed title renaming in Live mode and compact clickable `Included in PDF`, `Open source`, `Heading & PDF`, and `Edit reference` controls), **Open Image** multi-format viewer panes, direct in-place Figure Studio editing, and unified toolbar/button styling across all modes.
- **UI Craft, Performance & Stability Hardening (`v48`–`v59`):**
  - **Mauve Default Theme & Six Built-In Presets:** **AxiomaTeX default** (Mauve) with matching Mauve brand icon is now the default appearance alongside **Default 1**, **Default 2**, **Dark 1**, **Dark 2**, **Light**, and the 4 **Reading presets** (`Study Serif`, `Study Sans`, `Study Large`, `Study Evening`), with presentation-layer UI Craft hairline dividers, layered shadows, concentric radii, slim scrollbars, tabular numerals, and crisp `:focus-visible` rings across all themes.
  - **Chrome Declutter, Focus Mode & Native Windows Titlebar Overlay:** Hover-intent top-bar menus, distraction-free **Focus mode** (`Alt+Shift+Z`), inline footer Backlinks, and theme-matched native Windows titlebar window controls.
  - **Virtualized Searchable Dropdowns & Collapsible Render Sidebar:** Theme-native `craft-select` dropdowns with fixed-row-height DOM virtualization and instant search across all pane selectors and dialogs (eliminating the legacy 80-item header dropdown cutoff), plus a collapsible & resizable Render file tree sidebar (`Ctrl+\`).
  - **Living Constellation Concept Maps:** 60 fps spring-damped physics, critically-damped camera panning/zooming, elastic node drag, hover neighborhood spotlight with floating inspector card, curved Bezier edges with directional chevrons, hub-weighted node sizing, Quick Filter, and Local Depth (`All` / `1-hop` / `2-hop`).
  - **8-Layer TeX & Typing Latency Overhaul:** Warm shared TeX worker pool, decoupled background Beamer navigation verification, binary immutable TeX resource mounting, per-family font filtering, stat-cached project files, in-worker kpse/aux caching, lazy `pdfSync` finalization, zero-flash PDF pre-rendering, incremental Live DOM retention, shared single-mirror Source gutters, checkpointed `O(1)` LaTeX edit context, and compile-time indexed LaTeX Suite matching.
  - **Comprehensive Stability, Theme-Contrast & Commercial Compliance Hardening (`v59`–`v70`):** End-to-end reliability fixes across desktop IPC, TeX worker lifecycle (TeXyoN wedged-worker cleanup & cross-note raster isolation, BusyTeX host lifecycle & memory-retention elimination, XeLaTeX/LuaLaTeX download-state & pipeline error surfacing, multi-line preamble sanitization), Beamer & Render workflows, Figure Studio selection/clipboard/TikZ/plotter accuracy, PDF/image viewer cleanup, CSS specificity/stacking/theme overrides, complete AGPL-3.0 §6(d) / URW Base35 / XZ attribution, and Microsoft Store readiness. See [`docs/ENHANCEMENTS-GUIDE.md`](docs/ENHANCEMENTS-GUIDE.md) and [`docs/RELEASE-1.21.md`](docs/RELEASE-1.21.md) for complete details.

## Corrected in 1.21

This release repairs rendered Live content clicks that revealed an incorrect
source position, including long nested blocks containing an embedded note. The
editor preserves the existing source correspondence through embed expansion
and keeps the revealed caret in view. It also repairs obsolete blank scroll
ranges after Live content contracts or the pane switches to Source. Source uses
its native textarea for scrolling, including when Find, Commands, or a small
window leave little vertical space. Line numbers remain available.

The [1.21 release guide](docs/RELEASE-1.21.md) explains the changes and navigation
behavior. [Validation](VALIDATION.md) records reproductions using the supplied
outer-measure note and embedded theorem, the release checks, and their limits.
The existing editor, workspace modes, rendering pipeline, routing, vault format,
and error handling remain in use; cross-note shared LaTeX inheritance was retired as noted above so note preambles stay isolated.

## Corrected in 1.20

This release repairs measured editor and save delays, unnecessary rendering in
duplicate or cached panes, command-renewal and theorem-counter ordering,
package-download fallback, and the indentation of inserted environments.
The existing editor, three workspace modes, vault storage, compiler, routing,
and earlier features remain in use.

The [1.20 release guide](docs/RELEASE-1.20.md) explains the causes and corrections.
[Validation](VALIDATION.md) records the before-and-after evidence, regression
coverage, and the distinction between executed tests and Windows payload checks.
The source kit retains the failing baselines and reproducible test tools. Large-vault
worst-case pauses improved in the measured fixtures, but the 10,000-note case
still has pauses and mixed input-interval results. The release guide includes
those limits and slower duplicate-pane cases.

## Features added in 1.19

This release adds presentation rehearsal, linked mathematical drawing labels,
and drawing layers, snapping and vector export. Render document work focuses on
compilation and preview efficiency for long traditional LaTeX sources.
The three main workspace modes remain Note Taking, Beamer and Render.

The [1.19 release guide](docs/RELEASE-1.19.md) describes the controls, workflows,
compatibility details and measured results. `VALIDATION.md` distinguishes actual
compiler and desktop checks from model or browser fixtures and records the
remaining performance costs. The previous release's detailed import guide is
still applicable to linked Markdown files.

## Features added in 1.18

- **Render** provides a dedicated workspace for complete LaTeX source. Its class,
  packages, macros, title and page layout are edited directly in Source. Live
  displays the document body, and PDF displays the complete compilation.
- **Larger documents:** ordinary notes, Annotation Notes, Render documents and
  complete Beamer decks use the same source limits: 2,000,000 UTF-16 characters
  and 10,000 logical lines. Source is checked before an oversized edit or import
  can replace accepted content.
- **Bounded & virtualized lists:** in 1.18, note and document choosers introduced 60-row paging and bounded 80-item header lists; in 1.21, pane header selectors were upgraded to virtualized searchable `craft-select` dropdowns supporting arbitrary vault sizes without an 80-item cutoff. The vault chooser starts with 50 rows and filters every registered name or folder. These display mechanisms never remove saved items.
- **Beamer layouts and notes:** **Layouts** inserts one of six editable starting
  points after the current slide. **Slide → Speaker notes…** edits standard
  Beamer notes. The tab strip displays up to 60 frames around the selection;
  **All slides** searches the complete deck and pages through 80 results at a time.
- **Consistent navigation:** wiki links preserve exact legacy titles containing
  `#`, support section and block targets, and open the appropriate note, Render
  or Beamer editor. Global search includes full Render source.

The [1.18 release guide](docs/RELEASE-1.18.md) is retained as a historical record
of that release and its original proposals. Use the 1.19 guide for the workflows
of the three selected proposals, the 1.20 guide for responsiveness and LaTeX
workflow repairs, and the 1.21 guide for navigation and scrolling. Earlier release notes
at the end of this file also describe their own release versions.

## Current limits

| Item | 1.22.1 limit |
| --- | --- |
| Source for one note, Annotation Note, Render document or complete Beamer deck | 2,000,000 UTF-16 characters and 10,000 logical lines |
| Notes/documents in one vault | 10,000 records across document kinds |
| Serialized notes and settings in one vault | 24,000,000 UTF-16 characters; the native save also enforces 32 MiB of UTF-8 data |
| Registered vaults | 1,000 |
| Panes in the current mode | 12 total (including minimized), up to 5 active visible panes simultaneously |
| Editable Beamer frames | 2,000, within the complete-deck source limits |
| Local PDF viewer | 256 MiB and 5,000 pages |
| Original PDF copied into managed annotation storage | 64 MiB per original |
| Generated annotated PDF or portable annotated-PDF export | 256 MiB and 5,000 pages, including appended notes |
| Complete portable JSON backup | 256 MiB |

Character counts use the editor's UTF-16 offsets; some Unicode characters occupy
two units. CRLF counts as one line ending, and a final newline closes the last
logical line rather than adding an extra empty line. The vault budget includes
serialized settings and metadata, so it is independent of the per-document limit.
These are capacity bounds. Responsiveness depends on document structure, active
previews and hardware; final measured workloads and remaining costs are recorded
in `VALIDATION.md`.

Pane header selectors (Note, Render, Beamer, Drawing, Graph, PDF, and Open Image)
and native form selectors use virtualized, searchable `craft-select` dropdowns
with fixed-row-height DOM windowing and instant multi-token filtering, supporting
arbitrary vault sizes without an 80-item header cutoff. The dedicated full
note/document chooser (**Choose note** / **Choose document**) displays 60 matching
rows initially and adds another 60 with **Show 60 more**, while registered vaults
use batches of 50. Searching always considers the complete eligible list before
limiting what is displayed.

## Write and connect

- Use a pane’s note selector or **Choose note** to open/search a note. In Render,
  use **Choose document**. **Search all** in a long header selector opens the full
  chooser; search titles/content or use **Show 60 more**. Use **+ New note** or
  Render’s **+ New document**, or press **Ctrl+N**, to create one and choose its vault.
- **Live** is an editable page. Closing `$...$`, `$$...$$`, `\(...\)`,
  `\[...\]` or a supported `\begin{name}...\end{name}` environment triggers
  PDFLaTeX after a short pause. Click a rendered expression to edit its source.
- **Source** exposes the exact LaTeX. **PDF** shows the complete typeset note,
  with selectable text and double-click navigation to a matching open Live/Source editor, or Live in the same pane when no matching editor exists.
- Use `[[Note title]]` or `[[Note title|display text]]` to connect notes.
  Closing `]]` in Live turns the link into its clickable display text. Clicking
  opens the target immediately after your current pane, preserving the current
  note. An already adjacent target is reused; a missing title opens a new-note
  dialog in the added pane. Links inside rendered proof/theorem blocks work too.
  Use `[[Note#Heading]]`, `[[Note#^block-id]]`, or `[[#Heading]]` for a section,
  named block, or an anchor in the same note. An exact existing title containing
  `#` takes precedence over splitting it into a title and anchor. A Beamer target
  opens its presentation workspace; a Render target opens a Render editor.
- Click the header’s **Search** icon or press **Ctrl+Shift+F** to search note
  titles and source, full Render documents, and Beamer frames. Matching snippets
  navigate to the current source range. **All opened vaults** also searches saved
  records in registered vaults without changing their files.
- Right-click a Live link, or focus it and press Alt+Enter, to edit its target
  and display text independently. The **[[link]]** button / Ctrl+K can create a
  link from selected prose or edit the link at the caret. For example, use
  `[[Outer measure and its properties|(Lebesgue) Outer Measure]]` for a shorter
  label. Renaming the target note preserves an explicit label.
- Select text before clicking a simple toolbar shortcut to wrap it in inline
  math, display math, a fraction numerator, or a LaTeX environment. Both Live
  and Source support this. Inline math starts with an empty pair of dollar
  delimiters, with the caret between them; fractions start as `\frac{}{}`.
  The $…$ button produces `$word$`, and the $$ button produces `$$word$$`
  on separate lines. Proof uses distinct `\begin{proof}` / `\end{proof}`
  commands. Matrix, cases, and Image + keep their own insertion workflows.
  Ctrl+Z and Ctrl+Shift+Z undo and redo text edits.
- In graph **Browse** mode, click nodes to navigate. Dashed nodes represent
  notes you can create. **Delete notes** mode makes a left-click delete that
  note. Incoming wiki links become their plain display words; other notes are
  kept. **Undo deletion** restores the note and links. Drag nodes or the graph;
  use the zoom and Reset controls.
- Rename a note by changing its title and leaving the title field. Existing
  wiki links are updated to the new title.

Start with a note and graph together; change the layout as described below. Notes are saved locally
after each accepted edit. A failed compile preserves the source and the most
recent successful PDF; export requires a successfully compiled current note.

## Flexible panes

- Drag the divider between panes horizontally to change their widths. Dividers
  also support arrow keys; Home equalizes the adjacent pair.
- **+ Note pane**, or **+ Editor pane** in Beamer/Render, adds an editor for that mode. Each pane has its
  own note selector, mode, and zoom. Two panes can show the same note; edits
  synchronize through the shared vault.
- Choose **Note**, **Render**, **Graph**, **PDF file**, **Drawing** or **Open Image** in a pane’s
  top bar to replace its view. Beamer layouts also offer **Editor** and **Slides**.
  The header’s concept-map/preview control restores or focuses the mode’s companion view.
- Drag the six-dot handle in a pane’s header to move it. A marker shows the
  destination; releasing snaps the pane into the layout. A focused handle also
  supports arrow keys. The **⋮** menu retains keyboard-accessible move actions.
- Minimize a pane from its header; its button appears in the bottom tray. Click
  that button to restore its previous mode, size and zoom. Closing a pane keeps
  its notes. Up to 12 panes may be open (including minimized panes), with up to
  5 visible active panes side by side at once.
- **Layout** offers side-by-side or stacked arrangements and a reset to the
  current mode’s default pair. Drag horizontal dividers in stacked layouts to
  change pane heights.
- Use **− / percentage / +** to zoom a pane. The percentage button resets to
  100%. Ctrl+mouse wheel or Ctrl+plus/minus/0 changes the active pane’s zoom.
  Preview zoom never changes the printed PDF. Layout and pane selections are
  saved with the vault.

The shortcut bar includes bold (`\textbf{}`), italic (`\textit{}`), enumerate,
definition, theorem, lemma, proof, align, align*, equation, matrix, cases,
inline/display math, fractions, and note links. Bold and italic wrap the exact
selected text. Enumerate wraps it as the first `\item` in a list.
Click inside a completed mathematical expression in Live or Source to see a
small, opaque, theme-matched editing preview. It updates after a pause, stays away from
the caret, and can be dismissed with Escape or its close button. Prose commands
and theorem/proof containers do not trigger a hover by themselves. A saved Live
callout suppresses the hover only within that card's source range.

## Indentation and paired typing

These editing controls apply in **Live** and **Source** across Note Taking,
Render and Beamer frame editing. The position indicator shows **Ln**, **Col**, and indentation
**Depth**. A tab stop is two spaces; existing literal tabs count by their visual
width.

- Press **Tab** to indent to the next stop. Select several lines, then press
  **Tab** or **Shift+Tab** to indent or outdent those lines together.
- **Enter** carries the line's indentation. In an empty grouped or display-math
  pair, it creates an indented line for the contents. Backspace in leading
  indentation removes one tab stop.
- Typing `$` inserts a paired `$` with the caret inside. Typing a second `$`
  immediately promotes this to a `$$…$$` pair. Parentheses `(...)`, brackets `[...]`, braces `{...}`, `\(…\)`, `\[…\]`, and
  common `\left…\right` delimiters also pair automatically.
- Pressing Enter after a literal `\begin{name}` opening line inserts a matching
  `\end{name}` with an indented empty line between them. The caret moves to that
  empty line. An existing matching end is retained.
  Left/right delimiter pairs stay on the same line.
- Typing an automatically inserted closing delimiter moves over it instead of
  adding a duplicate. Backspace between an empty generated pair removes both
  sides. Pasted and IME-composed text is kept as entered.
- Auto-completion avoids comments, verbatim content and escaped delimiters.
  Structural completion is suppressed inside macro replacement definitions.
- To move keyboard focus out of the editor, press **Escape**, then **Tab**.

## English dictionary and spelling

Select a word in **Live** or **Source**, then right-click it or choose
**English** to see its definition. You can also type a word in the dictionary's
search box. Princeton WordNet 3.0 definitions are bundled, so lookup stays on
this device and works offline.

The **Spelling** tab offers US English and UK English (-ise). **Check as I type**
is enabled by default; the English button indicates possible issues without
inserting markup into the note. Open an issue to see suggested replacements,
then choose a correction. Only that captured word is replaced. LaTeX commands,
mathematics and code are excluded from the prose check. Use **Remember this
word** for a person's name or a specialist term. The personal dictionary and
English variant are shared across panes.

The English panel is closed by default. It shares the editor's space rather
than covering prose, and moves below the editor when a pane is narrow. The same
tools work while editing Beamer frames.

## PDF text highlights

In a note's **PDF** view, select text with the mouse, open **Highlights**, choose
a color and press **Highlight**. Choose an entry in **Saved PDF highlights**
to locate it, recolor it or remove it. Exporting the PDF includes actual PDF
highlight annotations and their appearance streams; text remains selectable.
The highlight controls are also available in the Beamer slide preview.

Highlights belong to the note or presentation and are saved in vault metadata.
They follow identifiable text after recompilation. When an edit removes the
text or makes its location ambiguous, its entry says **Needs review**. Such an
entry is omitted from the export until it can be resolved or recreated, so a
highlight is never silently moved to an unrelated sentence. A document supports
up to 500 highlights. Highlighting does not add commands to the LaTeX source.

## Beamer presentations

Choose **Beamer** in the app header to switch to its frame editor and
slide-preview layout. Note Taking, Beamer and Render layouts and the last selected
mode are saved with the vault. Presentations are saved in the same vault;
**Layout → + New presentation** creates another, and the presentation selector
in either Beamer pane switches the linked editor and preview together.

The editor has **Live** and **Source**. Its tabs represent actual Beamer frames
in presentation order. Write only the content of the selected slide: the app
supplies `\begin{frame}`, `\end{frame}`, the document class and document
opening/ending automatically. The separate preview shows the compiled PDF, so there
is no PDF tab competing for space inside the frame editor.

- New decks start with a title slide and a content slide. **Title page** edits
  title, subtitle, author, institution and date in a dialog; these LaTeX fields
  synchronize with the preamble. For an older deck it adds a title frame only
  if one is missing. The opening title uses `plain,noframenumbering`.
- Edit a frame's title above the editor, and its body in Live or Source.
  Titles accept LaTeX directly, including `$E=mc^2$`, `\(x\in\mathbb{R}\)`
  and your preamble macros. Press Enter or leave the field to apply. Escape
  special text characters, such as `\&`. Unclosed title math stays in the field
  for correction and cannot break the saved deck.
  **+** adds a frame after the selected one. **Slide ▾** contains duplicate,
  delete and **Export .tex** actions. **Deck source** is directly above the editor. A deletion can
  be undone while the presentation has not changed further.
- **Layouts** inserts **Two columns**, **Theorem and proof**, **Image and caption**,
  **Comparison**, **Derivation**, or **Section divider** after the selected frame.
  Each is ordinary editable LaTeX using the deck’s current theme. Replace the
  figure placeholder through the existing image tools or Source.
- **Slide → Speaker notes…** edits rehearsal text stored as a standard `\note{...}`
  command in that slide. Normal Beamer output hides notes unless the source
  preamble enables them. The dialog accepts up to 20,000 characters within the
  deck’s source budget. Multiple or overlay-specific notes stay editable in Source.
- The Beamer-only **block** shortcut wraps selected text in
  `\begin{block}{}...\end{block}`. The title belongs in the empty braces.
  Typing `\begin{block}` also supplies its title braces and closing command.
  **bullets** inserts a list. **More** reveals alert/example blocks, pause and
  the remaining mathematical shortcuts without permanently expanding the toolbar.
- During editing, incomplete math or a trailing backslash/comment cannot consume
  a hidden frame ending or later slides. Adding, deleting and reordering tabs
  stay available even when a slide contains an unfinished expression. Old decks
  missing document/frame endings are completed automatically on opening;
  **Slide → Download original source** retains the source before recovery.
- **Packages** in Live and **Packages and macros** in Source share the
  presentation's user preamble. No document class, document wrapper or generated
  appearance settings need to be entered or kept in these fields. Custom
  `\newcommand`, `\renewcommand`, `\newtheorem` and other declarations
  entered in Deck source survive appearance changes, including declarations
  inserted inside the settings section of older releases. Live previews
  support theorem environments that share Beamer's `theorem` counter.
- Pasting a single frame into Live or Source inserts its contents into the current
  tab, removing the outer frame wrapper. Pasting a whole document or multiple
  frames offers to open a new presentation, preserving the current one. Comments,
  macro replacements and completed verbatim examples are kept as literal content.
- Verbatim code automatically gets the required Beamer `fragile` option in the
  compiled/exported source. It does not need a frame wrapper in the editor.
- Errors identify the affected slide when possible. **Edit slide** opens its
  Source view. The last good PDF is retained while you edit; stale export is
  blocked. Deleting the final slide gives a clear empty state with an active +.
  Compile becomes available again when a job finishes.
- Drag frame tabs to reorder them. **Alt+Shift+Left/Right** moves the focused
  tab, while ordinary arrow keys select a frame. Home and End reach the first
  and last frames even when their tabs are outside the current window. The compiled slide order
  follows the frame order automatically after the editing pause.
- Tabs stay in one horizontally scrolling row with up to **60** tabs around
  the selected frame. **All slides** searches the complete deck by title, body,
  or both and displays **80** results per page. Previous/next result controls
  reach the remaining matches. Selecting a distant frame updates the tab window.
- The preview has previous/next controls and a page-number field. Arrow keys,
  Space, Page Up/Down, Home and End also navigate when the preview is focused.
  Beamer overlays and `\allowframebreaks` can give one frame several physical
  PDF pages; page navigation and frame selection preserve that distinction.
  Double-click prose in the preview to select its verified source in a matching Live/Source frame editor. A matching editor is restored or created when needed.
  A repeated or otherwise ambiguous word opens the correct frame with an
  explanation instead of selecting a guessed source location.
- **Present** enters full screen, and **Escape** exits. The presentation view
  hides editing controls. **Download PDF** saves the current compiled slides,
  including any PDF text highlights.
- **Slide appearance** stays collapsed until needed. It offers twelve clickable
  theme presets as well as individual theme and color controls; 16:9, 4:3 and
  16:10; base sizes from 8 to 20 pt; the 11 bundled PDF font families; side margins; slide numbers;
  and accent, background and text colors. Automatic text contrast and an
  unrestricted manual text color are both available. Apply the controls to
  recompile; the choices are included in PDF and complete .tex exports.
- **Slide → Font size for this slide…** overrides only the selected slide,
  including its overlays. Choose a base size from 8 to 32 pt; titles and smaller
  text scale with it. **Use presentation default** removes the override. The
  setting stays with duplicated/reordered frames and is included in PDF and
  standalone .tex exports. A small `Slide · 17 pt` indicator identifies an override.
  Live retains your reading preferences; preview zoom remains independent.
  Explicit LaTeX font commands and `shrink` can further alter the output.
- New presentations use **Use theme colors**, so switching the app's preset
  can supply dark slide paper. Changing a presentation's colors disables that
  link. Imported source keeps its own appearance until you choose to apply
  the appearance controls or link it to the app theme.

Shared features remain available where they apply: package/preamble
synchronization, text-wrapping shortcuts, indentation and paired typing,
equation previews, dictionary/spelling, note links, images/captions, font and
color preferences, backups, and resizable/reorderable/minimizable panes.
You can add ordinary note, concept-map or local-PDF panes to the Beamer layout.

**Deck source** is an optional advanced view of the assembled LaTeX document.
It also accepts body-only content or a list of frames and supplies missing
wrappers automatically when applied. Regular editing needs only each tab's
content and the shared packages/macros section. The tabs safely edit literal top-level
`\begin{frame}…\end{frame}` environments, including normal frame options,
titles, subtitles, fragile frames and nested content. Generated, conditional,
command-style, externally included or specially grouped frames remain
intact and editable in Deck source, with restructuring disabled and an explanation when
their ordering cannot be determined safely. Unknown generated PDF pages are
not assigned a guessed frame. The limit is 2,000 editable frames, subject to
the complete deck's 2,000,000-character and 10,000-line source limits.

## Render documents

Choose **Render** in the header to create or open a complete traditional LaTeX
document. The default pair shows Source beside PDF. Use **Choose document** to
switch among saved Render documents or **+ New document** to start from an article
template. Import a `.tex` file through this mode’s **Settings & export** to keep
it as a Render document.

The source owns its `\documentclass`, packages, commands, environments, title,
page dimensions, fonts and colors. Edit the complete preamble in Source or use
**Edit full source**. In **Source** and **Live** views, the collapsible **Project files** tree sidebar manages multi-file Render projects with nested folders, `.tex` subfiles (`\input{...}` / `\include{...}`), `.sty`, `.cls`, `.bib`, `.bst`, and uploaded figures (`figures/...` and `attachments/...`). Selecting a sub-file edits that file while automatically compiling its parent **MAIN** root document in the PDF preview. Vault **Project
files** can also supply `.sty`, `.cls`, `.bib` and `.bst` resources through the same
local compiler and file-validation paths as notes and presentations.

**Live** displays and edits the document body while retaining the complete source
and preamble. **PDF** shows the full compiled document. Find/Replace All, syntax
colors, links, image insertion, drawings and source/PDF navigation remain
available. Search results identify the Render document and select its actual
source. Reading preferences control the on-screen view; the source controls
exported typography and page layout.

An incomplete document or compiler error keeps the source and last successful
PDF available. Export requires a successfully compiled current document. Render
documents default to PDFLaTeX and can switch per document to **XeLaTeX (TL 2026)**,
**LuaLaTeX (TL 2026)**, or **TeXyoN (Experimental)** (with per-document **Auto
compile** control) under `LaTeX ▾ → Compiler`, and the complete source must fit
2,000,000 UTF-16 characters and 10,000 logical lines.

## Typography and LaTeX

The **AxiomaTeX default** (Mauve) and **Default 1** presets use **Latin Modern** prose and equations, with
complementary text and math designs. Live text can be sized from 12 to 48 px.
Exported PDFs use a 12-point A5 article layout by default. These are legibility
choices, not a claim that any font guarantees better comprehension or memory.

Generated notes load AMS math, symbols and theorem tools, `mathtools`, `bm`,
`cancel`, `braket`, `slashed`, `esint`, `tensor`, and `stmaryrd`, plus `geometry`,
`graphicx`, `xcolor`, `microtype`, and Latin Modern. This covers aligned systems,
matrices, cases, theorems/proofs, bold symbols, bra-kets, tensor indices,
cancellations, slashed operators, and extended integrals.

`physics` and `siunitx` are also bundled. Enable them in Live’s **Packages**
section, or enter their declarations in the Source preamble:

```latex
\usepackage{physics}
\usepackage{siunitx}
```

With both loaded, `\qty` retains physics' parentheses meaning. Use
`\SI{9.81}{\metre\per\second\squared}` for values with units. With siunitx
alone, its usual `\qty{9.81}{\metre\per\second\squared}` works. These packages
remain optional because they define overlapping commands.

```latex
For a particle with mass $m$, the energy is

$$E = \frac12 m v^2.$$

\begin{align}
\frac{d}{dt}\frac{\partial L}{\partial\dot q}
-\frac{\partial L}{\partial q} &= 0.
\end{align}
```

Live expressions are individually typeset PDF fragments with transparent
backgrounds, so the active theme's page surface remains visible. Explicit LaTeX colorboxes and
colored or white glyphs retain their requested colors. Automatic equation
numbers are omitted in Live; explicit `\tag{...}` is retained. **PDF** resolves
document numbering and references with two PDFLaTeX passes. Live formulas then
use the compiled document's labels, including forward references. Missing
labels leave the expression as editable source with an explanation.

Live carries earlier `\newcommand`, `\renewcommand`, `\def`, operator,
theorem/environment, and related declarations into each expression. Redefining
a macro midway through a note does not change an earlier formula's preview.
Definitions containing `\begin`/`\end` are scanned as definitions, not active
environments. Standalone `\textbf{...}`, `\textit{...}`, `\emph{...}` and standard
section/subsection commands also render in Live. Click their output to edit the
exact original command; no math wrapper is added to stored source.

Full LaTeX documents containing `\documentclass` also get Live math previews
inside their document bodies, with their own preamble and body definitions.
Source and PDF remain useful for editing and reviewing full documents. **PDFLaTeX**
is the fast built-in default offline compiler for every note and Render document.
For notes or Render documents that need Unicode/OpenType fonts (`fontspec`,
`unicode-math`, `polyglossia`), embedded Lua scripting (`\directlua`, `luacode`),
or experimental incremental XeTeX compilation with native SyncTeX, open
**LaTeX ▾ → Compiler** (available in both **Note Taking** and **Render** modes)
to switch just that single note or document to **XeLaTeX (TL 2026)**,
**LuaLaTeX (TL 2026)**, or **TeXyoN (Experimental)** without affecting any other
notes or vault defaults. XeLaTeX and LuaLaTeX use a one-time SHA-512-verified
TeX Live 2026 data pack (~192 MiB) downloaded on demand and then run fully offline;
TeXyoN runs strictly offline out of the box. Under the same **Compiler** panel,
toggle **Auto compile** (default: **On**) off for a note to pause automatic full-PDF
compilation while keeping Live inline math previews active and exposing a manual
**Compile** button in **PDF** mode. Packages requiring external shell programs
(`minted`, `pythontex`, `sagetex`) remain disabled across all sandboxed engines.
Compatible missing packages are downloaded as described below.
PNG/JPEG images in the vault’s attachments folder and the vault-local project
files described below are supported. General multi-file projects with arbitrary
external paths are not imported. This does not support every CTAN
package or arbitrary TeX macro programming in Live.
Document floats, page-level layouts, and unusual expansion/counter dependencies
may require the complete PDF view. See `third-party/TEX-PACKAGES-V11.md`.

## Vault-local styles, classes and bibliographies

Open **Project files** beside Packages and Commands. Create a file, or import
UTF-8 `.sty`, `.cls`, `.bib` or `.bst` files. Edit, save, and refresh them in the
dialog; every note and presentation in that vault can use them. Files are kept
in `project-files/` inside the vault. Styles/classes cannot replace bundled core
files. Conflicting external edits are reported before a save can overwrite them.

For `mystyle.sty`, enter `mystyle` under **Packages**, or add
`\usepackage{mystyle}` to the Source preamble. Missing online packages and local
project packages remain separate. For a custom class, use
`\documentclass{myclass}` in a complete Source document; a presentation class
must itself load Beamer. The project-file dialog provides class templates.
Class-specific page layout is applied to the complete PDF. Live uses its
article/beamerarticle fragment context; put reusable definitions needed in both
Live and PDF in a shared `.sty` rather than only in a custom class.

For a bibliography named `references.bib`, use normal BibTeX source:

```latex
A useful result is discussed in \cite{sample2026}.

\bibliographystyle{plain}
\bibliography{references}
```

Replace the citation key with a key in your database. The compiler runs BibTeX
and the necessary PDFLaTeX passes automatically. Built-in styles include plain,
unsrt, alpha, abbrv and apalike; natbib styles are included too. In Beamer, put
the bibliography commands in a references frame (use `allowframebreaks` in Deck
source if it needs multiple pages). Biber is not bundled.

Vault JSON backups include project-file contents. Restoration rejects differing
same-name files instead of replacing them. Exporting `.tex` copies the vault's
project files beside it; a conflicting existing destination file is reported
without overwriting it. PDF export embeds the typeset result and does not need
these supporting files to be read.

## Packages and synchronized preambles

For Note Taking and Beamer, expand **Packages** above the Live editor. Enter package names only,
separated by commas or newlines, such as `amsmath, graphicx, hyperref`, then
apply them. The section is separate from editable prose. **Source** provides
an additional preamble field; imported complete documents may also contain a
preamble before `\begin{document}`. Adding `\usepackage{amsmath}` in Source
updates Live’s list, and adding a name in Live inserts its declaration in the
Source preamble. Existing package options and other preamble commands are
preserved. Declarations are hidden from Live prose, and the package controls
never appear in PDF or PDF export.

When a PDFLaTeX document requests a missing package, the desktop checks the
bundled files and its package cache. Missing compatible files and dependencies
are fetched and checksum-verified from the official [TeX Live historical
archive](https://tug.org/historic/). The compatible catalog is TeX Live 2023
final, matching the bundled PDFLaTeX engine’s generation. Downloads live in a
dedicated `tex-packages` folder under app data, separate from notes. Installed
packages remain available offline. Notes or Render documents switched to
**XeLaTeX (TL 2026)** or **LuaLaTeX (TL 2026)** use the separate one-time
SHA-512-verified TeX Live 2026 non-executable data pack (1,572 built-in packages
cached under `tex-engines/busytex`), while **TeXyoN (Experimental)** compiles
strictly offline using its bundled 63-package pack (`texyon-pack.tar.gz`) plus
vault `.sty`/`.cls`/`.bib` project files. The status area reports unavailable
packages or network errors and offers retry; reconnect before retrying a missing
download. Source is retained if compilation fails.

Render documents keep package and macro declarations directly in their complete
source. Every note, Annotation Note, Beamer presentation, and Render document maintains its own isolated package and preamble context; packages and macros are never implicitly shared across notes or vaults. To share reusable styles across notes, create or import a `.sty` file via **+ Style (.sty)** or **Project files**.

## Appearance and fonts

Use **Appearance** in the app header. **AxiomaTeX default** (Mauve, paired with
the Mauve brand icon), **Default 1**, **Default 2**, **Dark 1**, **Dark 2**, and
**Light** are six one-click standard presets covering colors and typography (in
addition to the four **Reading presets**: **Study Serif**, **Study Sans**,
**Study Large**, and **Study Evening**). **AxiomaTeX default** restores the
default Mauve appearance; **Default 1** restores the classic cream page, Arial UI
at 12 px, Latin Modern Live at 21 px, and Latin Modern PDF text. Presets also
clear note-specific PDF appearance overrides; they preserve note content and
paper-size, margin and spacing settings. Both dark presets use dark PDF paper.

The dialog keeps controls under **Interface**, **Live**, **PDF** and **Fonts**
tabs. Choose colors with a native color picker, palette, or hexadecimal code.
Change UI font, size (10–24 px) and ink independently from Live’s font, size
(12–48 px) and ink. Settings are saved with the vault. The note itself stays
clear of these controls when the dialog is closed.

The app bundles 23 licensed font families from Latin Modern, TeX Gyre, Nimbus /
URW and DejaVu. Their license notices ship with the fonts. Windows font choices
use those already installed on the computer; proprietary Windows fonts are
not redistributed. PDFLaTeX includes 11 supported prose font choices and their
actual TeX resources. When a note selects **XeLaTeX (TL 2026)** or **LuaLaTeX
(TL 2026)**, Note Taking's PDF Font Picker maps the 8 bundled TeX Gyre families
directly to genuine bundled TeX Gyre OpenType fonts (`fontspec`) while keeping
Latin Modern defaults on `\familydefault` alone so user-authored `\setmainfont`
declarations stay intact. Changing a prose family keeps the normal LaTeX math
font unless the note preamble explicitly changes it. Font choices support
personal reading preferences; no font is claimed to guarantee better retention.

In **Fonts**, import a licensed `.ttf` or `.otf` file or supply a direct HTTPS
font-file URL. Files are stored in a dedicated app-data `fonts` folder (20 MB
per file, up to 100 imported files and 128 MB total). The font browser provides links to vendors;
purchase a paid font from its vendor, then import the licensed file. The app
does not bypass payment or licensing. ZIP archives and font collections are
not accepted. Imported fonts are available for UI and Live; arbitrary desktop
fonts are not automatically converted into PDFLaTeX fonts. Font files are not
included in a vault JSON backup, so retain the original licensed files.

## Select PDF text and edit its source

Drag across PDF text to select it, then use Ctrl+C to copy. Double-click a word
to select its source in an open matching editor: Live is preferred, then Source.
With no matching editor, the same note pane switches to Live. Repeated
words are matched using their printed positions. Formulas, macro output, and
link labels can select their enclosing LaTeX expression, command, or wiki link
so you can edit the actual source.

Navigation is an editing aid, not a modification of the exported PDF. The app
always displays and exports the ordinary compiled document. Under PDFLaTeX,
XeLaTeX (with zero-ink `shipout/background` anchor normalization even in Render
documents without `geometry`), and LuaLaTeX (`\savepos`), a separate pass
records physical source positions trusted only when the printed text and layout
agree; under experimental TeXyoN, native incremental SyncTeX provides direct
source/PDF navigation. Generated page numbers/titles and unusual macro or
layout output can have no reliable source correspondence. Those PDFs remain
selectable, and the app reports unavailable navigation instead of selecting
an unrelated word. A stale preview cannot jump into a newer source revision.

## PDF page layout

For Note Taking and Annotation Notes, open **PDF** mode to set **Paper**, **Base font**, **Orientation**, and **Line spacing** (1.0–2.0, including hundredths). Expand
**Margins** for independent top, right, bottom, and left margins in millimetres,
then click **Apply layout**. Supported papers are A4, A5, A6, ISO B5, Letter,
and Legal; base font sizes are 8, 9, 10, 11, 12, 14, 17, and 20 TeX points.

These controls change the compiled PDF itself. Preview, PDF export, and .tex
export use the same settings. They are saved per note and included in JSON
backups. Explicit source font commands (such as `\Huge` or `\small`) still
apply; the control sets the normal body size. The Live reading-size slider is
independent of the PDF's printed size.

Expand **Font and colors** to choose the PDF prose family, paper color and ink.
**Automatic** ink compares black and white using linearized sRGB luminance and
chooses the higher contrast against the paper. This follows the [WCAG contrast
calculation](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html).
**Custom** ink accepts your exact color, including a deliberately low-contrast
or invisible combination. **Use theme font and colors** removes a note’s
override. These settings change the actual exported PDF, including page
background and normal running text; explicit LaTeX color commands still apply.

Existing notes retain the A5 / 12 pt / 12 mm / 1.12 line-spacing default until changed. Line spacing is a multiplier of the normal body baseline; explicit source-level spacing commands still apply. Complete
imported documents retain their own source layout until you click Apply.
**Use source layout** removes the override for those documents; **Reset layout**
restores the defaults for ordinary notes. Exports apply pending valid layout
controls, so changed settings cannot accidentally produce the previous layout.

Render documents define PDF layout, title, font and colors in their own source;
use Source to change those settings.

## Local PDF files

Drop a PDF anywhere in the app to open a new **PDF file** pane, or choose
**Layout → PDF file**. It supports text selection, page navigation, zoom/reset,
password-protected files and lazy page rendering, up to **256 MiB and 5,000 pages**.
In a dark theme, the reader can adapt its preview; **Original colors** shows the
file’s own colors. The external file is never recolored or edited.

A local PDF that has only been opened is held in memory. Its pane title and
layout are remembered, but it must be reopened from the local file after the app
restarts. When highlighting, creating an Annotation Note, or importing a PDF
reference creates a managed copy, the original is stored inside the vault as
`PDFs/<document-id>/original.pdf`. Managed originals are limited to **64 MiB**
each. They can reopen from that stored copy after restart, from a restored
managed PDF pane, its concept-map node, or an Annotation Note’s **Open source PDF**.

**Annotation Notes** use the same editor and 2,000,000-character/10,000-line source
limits as ordinary notes. They retain their PDF origin, page and quote. The
external PDF remains intact; generated annotation copies and portable exports
can be up to **256 MiB**. **PDF + typeset notes** appends compiled notes and embeds
editable source for recovery; **PDF + source comments** keeps an export path for
unfinished LaTeX. Reopening a portable annotated export restores a managed copy
and editable notes after validation. The total PDF, including appendices, must
remain within 5,000 pages.

PDF-to-source navigation applies to PDFs compiled from application documents.
For an unrelated local PDF, its Annotation Notes provide the editable connection;
there is no invented mapping from the original PDF text to LaTeX source.

## Vault folders and images

The **Personal vault** menu opens the vault manager. Existing notes remain in
that vault on upgrade. **Create a vault** lets you choose or create a folder;
**Open a folder** opens a vault or scans an existing notes folder. Recent vaults
are available in the same menu. Up to **1,000** vaults can be registered. The
chooser initially shows **50**, offers **Show 50 more**, and filters all registered
names and folders as you type.

**Delete vault** clearly identifies the active vault and asks for confirmation.
It backs up managed data under app data’s `deleted-vaults` folder, then removes
AxiomaTeX-managed note files, metadata and managed attachments. The selected folder
itself, imported originals and unrelated files are preserved. Other vaults
are kept. Read the confirmation’s listed scope before proceeding.

A vault stores editable `.tex` files, layout/note metadata and recovery snapshots,
and an `attachments` folder created on the first image insertion. Notes imported
from an existing `.tex` or `.md` folder are left intact; editing an imported
original creates a managed `.tex` copy. Markdown folder imports preserve relative
paths in the managed copies. Plugin execution and cloud sync are not provided.

If files change outside AxiomaTeX, saving stops before overwriting those changes.
Use **Reload files from disk** to read the external version. If your current
edits cannot be saved, the vault manager lets you export a backup before
explicitly discarding those unsaved edits and continuing.

Click **Image +**, paste an image, or drop it into Live/Source. The dialog asks
whether to **Keep image** or **Convert to LaTeX**, and asks for an optional figure
caption. Keeping the image inserts a centered LaTeX figure that appears in Live,
Source, and the exported PDF. PNG/JPEG are stored directly; supported WebP, GIF,
and BMP files are converted to a still PNG. Image limits are 15 MiB, 36 million
pixels, and 12,000 pixels per side. A single compiled note supports up to 100
images with a combined 50 MiB.

Image-to-LaTeX uses the [Mathpix image API](https://docs.mathpix.com/reference/post-v3-text).
Configure your own Mathpix API application ID/key under **Settings & export →
Image-to-LaTeX settings** or within the image dialog. This optional service
requires internet access and may charge for use. No credentials are bundled.
Pressing **Convert to LaTeX** alone does not send anything: a separate **Send
image to Mathpix** button authorizes that image. You review and can edit the
returned code before inserting it. Symbols, subscripts, tables, and handwritten
content can require correction; arbitrary diagrams are not reconstructed into
editable LaTeX drawings. The original image remains in the attachments folder,
referenced by a source comment. A caption for converted text becomes a plain
text paragraph beneath the code.

Remembered credentials use operating-system encryption when available;
otherwise they are kept for the app session. Credentials are never included
in vault files, notes, or backups. PDFLaTeX, experimental TeXyoN, and (once its
optional data pack is cached) XeLaTeX and LuaLaTeX run locally on your device.
The desktop makes network requests only when initiated by you for missing
PDFLaTeX packages, the optional one-time SHA-512-verified TeX Live 2026 data
pack for XeLaTeX/LuaLaTeX, requested HTTPS font downloads, and explicitly
authorized Mathpix recognition. No image is sent for recognition automatically.

## Files and backups

Settings provides **Export PDF**, **Export .tex**, **Back up all notes**, and
**Import notes**. Windows file dialogs let you choose locations.

JSON backups contain all note sources, their preambles, PDF layouts, settings, and referenced image attachments. A .tex export also copies referenced images into an adjacent attachments folder; existing differing images receive unique names rather than being overwritten. Import merges notes while
preserving existing notes; conflicting titles receive an import suffix, and
their imported links are adjusted. Imported preambles stay with their notes;
the current reading-size preference is retained. `.tex` and `.txt` files are imported
as source text; `.md` files go through Markdown-to-LaTeX conversion. Callouts and
original Markdown metadata are included in backups. Imported note embeds remain dynamic references, including heading/block selectors.
Their PDF inclusion is pending until explicitly chosen. Advanced plugin syntax
and unsupported HTML are kept as literal content with diagnostics. Import a
whole folder when related notes and attachments need to be resolved together.
See `docs/MARKDOWN-COMPATIBILITY-1.18.md` for supported import syntax and
compatibility boundaries.

The Personal vault remains in `%APPDATA%\Axiom Notes\notes`. AxiomaTeX
explicitly preserves the previous `Axiom Notes` profile folder for existing
vaults, packages, fonts, credentials and settings; the visible rename does not
move or reset user data. Use the
in-app backup button to make a portable copy. There is no cloud sync or
telemetry. Each document supports 2,000,000 UTF-16 characters and 10,000 logical
lines. A vault holds up to 10,000 note/document records within 24 million
serialized UTF-16 characters across notes and settings, with a 32 MiB native
UTF-8 limit. Oversized edits are rejected without replacing the previous text.
See **Current limits** for the separate PDF, backup and registered-vault budgets.

## Verification and limits

`VALIDATION.md` records both the 1.22.1 Commercial Release Hardening & Native
Windows Verification Addendum (`v33`–`v66` baseline + `v67`–`v96` architecture
audit, features, rendering speed & quality-of-life verification, including full Node regression suites and isolated native Windows
packaged `AxiomaTeX.exe` CDP smoke tests across themes and all four compilers) and
the retained historical Linux validation records beneath it. It identifies which
checks exercise actual PDFLaTeX, XeLaTeX, LuaLaTeX, TeXyoN, and PDF.js, native
filesystem code, Electron IPC, or explicit model fixtures. The live Mathpix
service is not called by these regression checks.

`INSTALLER-SHA256.txt`, `tests/windows-package-verification.json`, and
`AxiomaTeX-1.22.1-SHA256SUMS.txt` record the exact current installer, ASAR,
and release-archive hashes alongside frozen source manifests and ZIP CRC checks.

## Build and source

The source archive contains this application, its offline runtime assets,
matching SwiftLaTeX/LaTeX sources, TeXlyre BusyTeX and TeXyoN provenance and
license notices, test programs, and build guidance.
The desktop uses Electron 44.2.0 with Node.js 24 for development/builds. Run
`npm ci` to install the locked dependencies, then `npm run start` to launch the
development app. `npm run test:node` runs the Node tests. Follow `WINDOWS-BUILD.md`
for Windows packaging and exact-cache/offline toolchain options.

Browser tests use pinned **Playwright Core 1.62.1**. After `npm ci`, install its
managed browser with `npx playwright-core install chromium`, or set
`AXIOM_TEST_CHROMIUM` to an existing Chromium/Chrome executable. Run
`node tools/browser-test-runtime.cjs` to check prerequisites. No fixed temporary
browser or hosted-runtime path is required; see `tools/BROWSER-TESTS.md` for
portable setup and additional PDF/Electron test prerequisites.

The isolated release build freezes a strict production manifest and a separate
build-input manifest covering the lockfile, build/verification scripts and build
resources. Source ZIP verification checks both. The source kit includes `docs/`
with release and import guidance. Missing build dependencies/browser archives
require network access unless their exact verified caches are available; the
installed app’s core editing and bundled TeX assets work offline.

**AxiomaTeX is free and open-source software (`GNU AGPL-3.0`) — Copyright © 2026 Juan Samuel A. Ordonio (`SertackerTex`).**
Its source code is licensed under **GNU AGPL-3.0** (`LICENSE`), while the **`AxiomaTeX`** and **`SertackerTex`** names, logos, icons, and Store identities remain exclusive trademarks governed by `TRADEMARKS.md` and `BRANDING-LICENSE.txt` (`AGPL-3.0 §7(b)–(e)`); see also `CONTRIBUTING.md`, `EULA.md`, `docs/MICROSOFT-STORE-EULA.md`, `PRIVACY-POLICY.md`, and `SUPPORT.md` (legal portal at `https://axiomatex-legal.github.io/axiomatex-legal`; source repository at `https://github.com/axiomatex-legal/AxiomaTeX`). Bundled third-party open-source runtime components—including the isolated SwiftLaTeX WebAssembly PDFLaTeX worker (`AGPL-3.0-only`), TeXlyre BusyTeX WebAssembly XeLaTeX & LuaLaTeX worker (`AGPL-3.0`, based on MIT-licensed BusyTeX by Vadim Kantorov and TeX Live 2026 engines/libraries), experimental TeXyoN WebAssembly worker (`@texyon/wasm@0.2.1`, MIT source by Yendric / Tectonic Project + `fflate`, compiled WASM under `AGPL-3.0-or-later` linking Artifex MuPDF, dvipdfmx, and TECkit), TeX Live packages, Latin Modern / TeX Gyre / URW Base35 / DejaVu fonts, PDF.js, pdf-lib, Electron, `xz-decompress`, and Princeton WordNet 3.0 / SCOWL dictionaries—retain their respective compatible open-source licenses; see `app/src/main/assets/THIRD-PARTY-NOTICES.txt`, the in-app third-party notices dialog, `third-party/TEX-ENGINE.md`, and the AGPL-3.0 §6(d) corresponding-source releases published at `https://github.com/axiomatex-legal/AxiomaTeX/releases` and `https://github.com/axiomatex-legal/axiomatex-legal/releases`.

Beamer syntax reference: [official Beamer user guide](https://texdoc.org/serve/beamer/0).


## Historical release notes: 1.17 and earlier

The following records describe earlier releases. Their historical test workloads,
source limits and counts belong to those versions. Use the current instructions
and **Current limits** above for 1.22.1. Existing features remain available where
they apply; old measurements are not fresh 1.21 results.

### 1.17: reliable callouts and dynamic embedded content

- **Find and replace preserves callouts:** Replace and All apply exact source edits,
  retaining card identities, nested cards, folding and appearance. One Undo restores
  the replacement operation. Editing incomplete LaTeX keeps the card editable.
- **Compact nesting:** invisible trailing source whitespace no longer adds blank
  space below the final nested card. Intentional paragraph gaps and `\vspace` remain.
- **Annotation titles:** use **Rename note** beside the PDF origin, or edit the note
  title normally. Links, the graph, history and saved PDF comments follow the rename.
- **Automatic link chooser:** `[[` closes with `]]` and opens a compact target/label
  chooser in Live or Source, including slide editors. **Create new linked note** saves
  the new note in the current vault and links it in one operation. Empty `[[]]`
  placeholders in imported notes can be clicked to choose their target.
- **Dynamic embeds:** click **Embed** or type `![[`. Select a whole note, heading,
  named block, image attachment or managed PDF page. The source remains a reference;
  editing the original updates the open embedded view and its next PDF compilation.
  Examples: `![[Note]]`, `![[Note#Heading]]`, `![[Note#^block-id]]`,
  `![[Paper#page=2]]`. **Open source** opens the original; **Edit reference** reveals
  the host syntax. Imported Markdown heading/block anchors remain editable in Source.
- **Explicit PDF choice:** the embed dialog requires Yes or No, with no initial
  selection. The choice is saved as `{pdf=include}` or `{pdf=omit}` beside the reference.
  Included content receives a source-labeled region in the exported document or slides;
  omitted content remains visible in Live. Imported references without a choice show a
  placeholder in PDF previews and ask for a choice before export. Missing sources,
  cycles or conflicting declarations remain editable and require attention before export.
- **File embeds:** **Import a file…** in the embed dialog copies a selected PNG/JPEG
  or PDF into the current vault. It does not insert content or choose PDF inclusion
  for you. Images use `attachments`; PDF originals use the existing managed PDF store.
  Managed page embeds use the stored original PDF. TeX exports copy needed images
  and managed PDFs beside the exported source without overwriting different files.
- **Editable compiled preamble *(retired in 1.21 in favor of direct per-note preambles)*:** in 1.17, Source offered **Packages → Compiled preamble** to override shared defaults locally. Beginning in 1.21, cross-note shared inheritance is removed so each note's **Packages** and **Commands** directly define its complete isolated preamble.

An embedded view is read-only; edit its original note. Surrounding host prose retains
verified PDF/source navigation. To keep recursive references responsive, embeds are
bounded to four reference levels, 64 references per expansion, and 100,000 characters
per selected fragment; choose a section or block for larger notes. Up to four distinct
managed PDFs (64 MiB each, 128 MiB combined) can participate in one compilation.
Existing raster limits are unchanged. No new TeX package is required for embed framing.

### 1.16: nested callouts, drawing, and faster editing

- **Nested callouts:** create a callout for an outer environment, then select a
  complete inner environment and choose **Keep as callout?** again. Each level
  retains its own Edit button and collapse control. Three levels are arranged
  compactly; nesting is not restricted to three. The exact LaTeX remains editable.
- **Stable callouts:** typing, pasting, adding blank lines or deleting content
  before a saved card now moves its source anchors with the edit. Editing a
  parent's introduction and conclusion keeps untouched child cards in between.
- **Callout appearance:** **Appearance → Callout defaults** controls outermost
  cards across notes. Each card's **Edit → Appearance** can override title and
  body font, size, style, colors and spacing. Nested cards have independent
  defaults. Titles accept LaTeX, including math; folding retains the title/label.
  This presentation does not change the LaTeX PDF's formatting or counters.
- **Draw +:** beside **Image +**, opens a separate drawing pane. Use pen, eraser,
  line, rectangle, ellipse, text, fill, selection/movement and corner resizing,
  plus undo/redo, canvas size and PNG export. The checkerboard represents
  transparency and is not exported. Drawings are saved as editable projects in
  the current vault. Open one again from the drawing pane's selector; two panes
  showing the same project synchronize their edits. Vault backups restore the
  editable projects as well as their inserted PNG figures.
- **Insert figures:** **Insert in note** asks for caption and width, creates a
  PNG under `attachments`, and inserts a centered LaTeX figure. The origin note
  or Beamer slide is retained even if focus changes. Select an existing figure
  and use **Figure size** to change its width without reimporting the file.
- **PDF connections:** click a managed PDF's concept-map node to emphasize its
  Annotation Notes and connected concepts, including connections beyond two
  levels. Unrelated components dim. **Clear focus**, Escape, or empty background
  restores the full map. The original graph navigation and delete mode remain.
- **Clickable PDF highlights:** clicking a highlight opens its Annotation Note.
  If several notes or overlapping highlights share that position, choose from a
  small keyboard-accessible list. Dragging still selects PDF text normally.
- **Syntax colors:** the editor's **Colors** button toggles LaTeX syntax colors
  in Live and Source. Turning colors off leaves source and existing themes intact.
- **Find and replace:** click **Find**, press **Ctrl+F**, or **Ctrl+H** for replace.
  Use next/previous, case matching, whole words or regular expressions, then
  **Replace** or **All**. These controls operate on the note/slide source, not the
  rendered HTML. Regex execution is bounded; an unresponsive expression stops
  with an explanation. Selection and source-based callout remapping are retained.
- **Command completion:** start typing a backslash command or environment. The
  small completion menu ranks your locally used commands, including custom
  commands, by frequency. Use arrows and Enter/Tab, or Escape to dismiss. Comments,
  verbatim regions and IME composition are not interrupted.
- **Shared LaTeX *(retired in 1.21)*:** in 1.16, **Packages → Shared LaTeX · all vaults** remembered declarations across notes and vaults. Beginning in 1.21, this cross-note/cross-vault sharing was surgically removed to prevent macro and package collisions across notes; reusable multi-note macros should be placed in vault `.sty` files via **+ Style (.sty)** or **Project files**.
- **Click to edit:** Live rendered fragments use their measured text positions
  to place the editing caret near the clicked word. Unsupported generated TeX
  retains a conservative source fallback. Callouts keep their explicit Edit UI.
- **Scroll stability:** rendering, source reveals and edits preserve the current
  editor scroll offset; intentional source navigation still reveals its target.
- **Large vaults:** link parsing is incremental, unchanged graph topology is
  retained, graph layout uses a bounded spatial calculation, hidden graphs pause,
  and disk writes are coalesced while typing. The note-count limit is now 10,000,
  within the 24-million-character vault metadata budget and 250,000-character
  per-note limit. Actual full-app tests covered 1,000 and 2,500 notes; graph-only
  tests covered 3,000. These are measured workloads, not a promise of zero lag on
  every computer. Occasional synchronous-save pauses remain.

### 1.15: search, recovery, and annotated PDFs

- **Background indexing:** the current vault's search and backlinks update in a
  Web Worker. Only changed notes are sent after the initial index. Searching
  other opened vaults uses a separate native worker and never changes their files.
- **Named saved searches:** open **Search**, enter a query and scope, then expand
  **Saved searches**. Save a name, rerun it, edit it, change its order, or delete it
  with Undo. Saved searches belong to the current vault and travel in its backup.
- **Version history:** use a note's **Settings & export → Version history**, or
  the vault menu's **Version history** to include deleted notes. Compare source,
  preamble and settings; recover a separate note or restore an earlier version.
  Restoration first checkpoints the current version. You can name checkpoints
  and adjust retention in the same dialog. Beamer history covers the whole deck.
  Automatic editing versions keep the start of a typing run, regular checkpoints,
  and the version before a substantial rewrite. Deletion/restore recovery remains
  active if automatic editing history is disabled. This does not replace a backup.
- **PDF highlights:** open/drop a local PDF, select its text and click **Highlight**.
  Choose a color. Expand **Annotations** to find, recolor or remove a selection.
- **Annotation Notes:** select PDF text and click **Annotation Note**, or choose
  **Add another note** for a saved passage. The full Live/Source/PDF editor opens
  beside the PDF, with packages, commands, callouts, images, themes, links, search,
  document layout, highlights and history. A small origin strip retains the PDF
  name, page and original quote. **Open source PDF** returns to that passage even
  after the PDF pane was closed. Annotation Notes remain normal editable notes
  when their PDF is not open.
- **Concept maps:** ordinary notes use circles, Annotation Notes use diamonds,
  and PDFs use document shapes. Each Annotation Note has a mandatory dashed edge
  to its source PDF. Wiki links can connect Annotation Notes to any other note or
  PDF. A PDF with attached Annotation Notes cannot be removed until those notes
  are removed; accidental loss of their source connection is prevented.
- **Vault PDF copies:** the first highlight/comment copies the original into
  `PDFs/<document-id>/original.pdf`. The external file is never changed. A separate
  `annotated.pdf` and metadata are updated automatically from saved notes. These
  copies retain highlights and comments containing exact editable LaTeX. The note
  origin strip reports when its PDF is saved, updating, or needs attention.
- **Portable PDF export:** choose **Export → PDF + typeset notes** in the local
  PDF pane. It preserves selectable original text and highlights, adds standard
  PDF comment annotations, and appends the notes' actual PDFLaTeX output with
  links back to source pages. Editable note sources, effective preambles, settings,
  images, project files, and the exact original PDF are embedded for recovery.
  Other PDF viewers can read the comments and typeset pages; they do not execute
  LaTeX inside a comment popup. Reopening this export in AxiomaTeX restores a new
  managed copy and editable Annotation Notes. **PDF + source comments** remains
  available while LaTeX is unfinished; it does not add typeset note pages.
- **Backups:** portable vault backups include PDF originals, saved anchors,
  Annotation Notes, saved searches, and version history, including historical
  images. Imported identifiers and colliding titles are remapped without changing
  existing notes. Fresh annotated PDFs are reconstructed after restoring.
- **Reading presets:** the introductory text is now only “Choose what is easiest
  for you to read.” The Evidence and limits section is removed. The four presets
  and all customization controls remain available.

PDF annotation positions use original page coordinates and remain aligned after
zooming, cropping and page rotation. The existing rotated-PDF text selection
alignment bug is fixed. Password-protected PDFs can still be viewed; annotating
requires an unencrypted copy. Scanned pages need a selectable text layer for text
annotations. Original PDFs can be up to 64 MiB for managed annotation; the viewer
and annotated exports accept up to 256 MiB. Portable JSON backups have a 256 MiB
complete-file limit. For larger vaults, copy the entire vault folder, including
its `.axiom`, `PDFs`, `attachments` and `project-files` directories.

### 1.14: references, discovery and reading presets

- **Live references:** complete `\ref{...}`, `\eqref{...}`, `\pageref{...}`
  and supported reference, citation, URL and prose commands render without math
  delimiters. Matching package declarations still apply: for example, load
  `hyperref` for its commands or `natbib` for its citation commands. Notes use
  the full document auxiliary labels; Beamer uses the deck labels, including
  references to another slide. Missing labels/citations stay editable and show
  a diagnostic. Existing math is never wrapped in a second math environment.
- **Search:** click **Search** at the top or press **Ctrl+Shift+F**. Search titles,
  note content and Beamer frames. Words can occur in any order; put consecutive
  words in double quotes. Search ignores case and accents. Matching snippets
  open the precise current source range. Choose **All opened vaults** to include
  saved notes in previously opened vaults. Search is entirely local. An unavailable
  vault or stale result is reported; searching never changes a vault's files.
- **Backlinks:** expand **Backlinks** below a note or frame editor. Incoming
  references are grouped by note, with a context excerpt and source line/slide.
  Click an occurrence to open it. Display aliases and imported canonical folder
  links retain their targets; comments and verbatim code are not counted.
- **Beamer:** choose a one-click preset in **Slide appearance**. **Berlin,
  Copenhagen, Darmstadt, Frankfurt and Montpellier** join the existing seven.
  Frames, custom declarations and individual slide sizes remain intact.
- **Appearance → Reading presets:** **Study Serif, Study Sans, Study Large,
  Study Evening** include fonts, sizes and colors. Bundled prose fonts work in
  both typed and rendered Live content; math retains the document's mathematical
  family. These are research-informed legibility choices, not proven memory
  treatments. `READING-PRESETS.md` records the supporting references.
  All presets remain editable and can be saved under a custom name.
- **PDF navigation:** improved ordinary punctuation, accented words, adjacent
  command output and nested formatting. Position matching stays tied to the
  current compilation and physical PDF locations, not a search for a repeated
  phrase. Layout-only declarations and unsupported custom TeX may still have
  no editable position. The original PDF remains the displayed/exported PDF.

### 1.13: collapsible, customizable callouts

In **Live** (Notes or Beamer), click a completed rendered expression or environment,
then **Keep as callout?** in the shortcut bar. Existing cards can be edited directly.

- Click a card's **header or chevron** to collapse or expand it. The title and an
  optional custom label/number remain visible. Use **Tab**, **Enter** and **Space**
  for keyboard access. Folding is saved with the card, including across restarts,
  frame changes and vault backups. It does not edit source or invalidate the PDF.
- Click **Edit → Appearance · colors, font and spacing** to customize only that
  card. Choose an accent, background and text color with the pickers or hex codes;
  choose one of 11 bundled LaTeX prose fonts, content size (12–48 px), line spacing,
  padding and a subtle shadow. A small preview shows the style before saving.
  Fonts are rendered by PDFLaTeX, and larger prose reflows within the card.
- Custom backgrounds automatically select black or white text for contrast unless
  you choose your own text color. The displayed contrast estimate does not restrict
  manual choices. **Reset to theme** removes only appearance overrides.
- **Title** and **Label / number** are optional. For example, use title
  "Positivity" and label "Theorem 2.3", or just the label. This is a card label;
  it does not set, infer or change the document's LaTeX counters.
- **Edit** stays available when a card is collapsed. Source editing, icon upload
  and cropping, Remove callout, links, and local hover suppression remain available.
  The complete LaTeX stays in Source; copying or editing a card does not serialize
  its controls or preview labels into the note.

Callout styling and folding affect **Live only**. Exported PDFs retain the note or
presentation's original LaTeX and document settings. Explicit colors and formatting
inside the LaTeX remain authoritative. Existing cards follow the current theme until
customized. Expanding/collapsing is animated briefly and respects reduced motion.

### 1.12.1

The Appearance Live preview now uses the requested Paul Dirac quotation, with
his name on a separate line. The preview is shared across all theme presets.

### 1.12

The compact **Research** button beside Packages, Commands and Project files opens
three tools in both note and Beamer editors. Select a passage first to act on it;
**Layout → Research tools…** also opens the vault-wide lists.

- **Notation checks:** choose material from another note, inspect conflicting
  macro, theorem or package definitions, then reuse the destination definition
  or rename the incoming command/environment. The original note is kept. Review
  the changed source and an actual PDFLaTeX preview before applying the insertion.
  A selected destination is kept unless you explicitly choose to replace it.
  Unsupported dynamic or ambiguous TeX stops the automatic merge for manual review.
- **Linked derivation replay:** select a derivation, choose its coherent steps and
  optional explanations, and preview a presentation with progressive reveals or
  separate frames. The saved presentation links to the original passage. Source
  edits show **Update available**; updates need a reviewed preview. Titles,
  explanations and slide appearance remain editable. Pin a version when you want
  to keep a fixed presentation. Missing source locations or edited generated
  material require an explicit resolution rather than an automatic overwrite.
- **Assumption tracking:** select a hypothesis, name it, and explicitly link proof
  passages or whole Beamer slides that depend on it. Changing the hypothesis marks
  dependencies **Needs review**, with its current text and the text at the previous
  review shown together. Open the original content, mark it reviewed, or relink an
  unresolved location. This records your dependencies; it does not verify proofs
  or infer that a changed mathematical statement is correct.
- **Updated logo:** the supplied green A artwork is used by the app, executable,
  installer and Windows shortcuts. The compact header size is retained.

Research records are local to the current vault and travel with vault backups.
Notation checks and linked presentations use the existing LaTeX engine and need
no external AI service. Package downloads still require internet when needed.

### 1.11

- **Seven Beamer presets:** open **Slide appearance** and click Madrid, Cambridge US, Boadilla, Berkeley, Ann Arbor, Singapore, or Warsaw. Each card previews the actual bundled theme. Presets keep your frames, preamble commands, slide order, font choices and geometry. You can still customize the presentation afterward.
- **Editable Live callouts:** when a completed block is rendered, the shortcut bar offers **Keep as callout?** for the active block. Nothing is converted without your choice. Give the card an optional title, edit its exact LaTeX, and optionally upload a PNG/JPEG/WebP icon. The crop preview shows the square area that will appear at a consistent size; choose the left or right side. There is no icon by default. Cards follow the current theme with a subtle tint and shadow. **Edit callout → Remove callout** removes only the card styling. Callout styling is local to Live; PDF output and the underlying LaTeX remain unchanged.
- **Focused math previews:** editing previews appear only for mathematical expressions, including math nested inside prose or a theorem. Saved callouts suppress the hover for that local block; other expressions retain it. The preview is opaque, dismissible, and uses the expression's own macro context.
- **Nested delimiter completion:** `\left(...\right)`, `\left[...\right]`, and `\left\{...\right\}` pair correctly inside existing pairs. An outer closing delimiter is not consumed by a newly typed inner opening.
- **Markdown import:** use the vault menu's **Import Markdown…**, **Settings & export → Import notes**, or drop `.md` files into the app. Import a folder to preserve relative paths and relationships across notes. The conversion supports headings, emphasis, math, lists, tables, code, footnotes, wiki links, callouts and local PNG/JPEG images. The import report explains unsupported syntax and lets you download each exact original. Existing files are not overwritten.
- **Appearance presets:** the previous defaults are now **Default 1** and **Dark 1**. **Default 2** and **Dark 2** add warm neutral palettes; **Light** remains available. Existing typography and named custom presets are preserved.
- **Smoother workspace:** opening, closing, minimizing, restoring and reordering panes use short, interruptible transitions. The actual editor stays connected, retaining its reading position and selection. The system's reduced-motion preference is respected.

### 1.10

- **Reliable PDF navigation:** double-click selects the corresponding verified source range, including repeated words, multi-span text, proof bodies and custom theorem environments. An open matching Live pane is preferred, then Source; the PDF stays open. Without a matching editor, the same pane switches to Live. Stale PDFs and generated output without a reliable location show an explanation instead of selecting unrelated text.
- **Consistent Live sizing:** long prose environments reflow to the pane width using the same reading size and line spacing as surrounding text. Very wide equations scroll horizontally instead of becoming tiny. Inline formulas use their measured baseline. Spacing is more compact; existing colors and font-family preferences are retained.
- **Text commands in Live:** standalone `\textbf{...}`, `\textit{...}`, `\emph{...}`, and standard section/subsection commands render without extra math delimiters. Nested math is handled once. LaTeX headings use `\section{Title}` / `\subsection{Title}`, not `\begin{section}` environments.
- **Named themes:** open **Appearance → Saved themes** to save, apply, update, rename or delete your own presets. They include interface, Live and PDF appearance, and travel with vault backups. Import merges saved themes without replacing the active appearance.
- **Persistent panes:** local PDFs keep their page and reading position across Note Taking / Beamer switches. Minimizing, restoring and rearranging panes keep other editors' scroll and selection. Every pane now has a visible **×** close button.
- **New note** is available in the app header, via **Ctrl+N**, and from the graph **+**. The dialog defaults to the current vault and lets you choose another. It also works when only a local PDF and graph are open.
- **Enter completion:** after typing a complete `\begin{environment}` opening line, press Enter. A matching closing command is inserted after one indented empty line, with the caret on that line. Existing matching endings are preserved. The **cases** shortcut inserts a bare environment for use inside an existing math region; it does not add `$$`.
- **Compact errors:** a small summary offers **Details**, a source-line action when available, and **Dismiss**. Details retains the complete compiler log. Dismissed errors stay out of the way until the source/error changes; click the compile status to reopen details.
- **Project files**, beside Packages and Commands, creates/imports/edits vault-local `.sty`, `.cls`, `.bib`, and imported `.bst` files. They work with actual PDFLaTeX and BibTeX, are included in backups, and accompany exported `.tex` files. See the project-file examples below.

### Earlier additions retained

- **Line numbers and indentation guides** appear in Live and Source. The footer
  gives the current line, column, and tab depth. Use Tab / Shift+Tab to indent
  or outdent selected lines. Numbered ranges beside rendered blocks refer to
  their underlying source lines. Compiler errors with a reliable source line
  offer a **Go to line** button; generated or package code is kept distinct.
- **Locate source ↔ PDF:** duplicate a note pane and set one copy to PDF. For
  adjacent copies of the same note, divider arrows temporarily mark the PDF
  corresponding to selected Live/Source text, or select the source corresponding
  to selected PDF text. Beamer editor/slide pairs have the same arrows. Marks fade
  and are never exported as annotations. Navigation uses verified positions from
  the current compilation, not matching words elsewhere. Generated text,
  unsupported constructs, stale PDFs, or layout-changing source instrumentation
  may have no reliable location; the app explains when a selection is unavailable.
- **More → Customize shortcuts** adds, edits, reorders, hides and restores
  shortcuts. Keep favorites on the toolbar. Choose an opening/closing wrapper,
  an environment, or a template with `{{selection}}` / `{{cursor}}` markers.
  Scope a shortcut to Notes, Beamer or both; choices are saved in the vault.
  **equation*** and **Footnote** are available under More. The footnote dialog
  keeps selected prose and adds a numbered footnote immediately after it.
- **Commands**, beside Packages, adds reusable macros and theorem definitions.
  A simple builder supports arguments, replacement text and shared theorem
  counters. Edit a declaration directly when more control is needed. These
  settings stay in the Source preamble and never print as note prose.
- **Document** opens optional author/title formatting and watermark settings.
  Author names, affiliation, date, alignment, size and font styling are saved
  per note. Watermarks allow text, opacity, angle, font, color and first/all pages.
  Beamer has **Slide appearance → Watermark…**; its existing title-page author
  controls remain separate. These settings are in exported PDFs and `.tex`.
- PDF **Page layout**, **Margins** and **Font and colors** are collapsed by
  default. Opening them expands controls in the pane rather than over the text.
