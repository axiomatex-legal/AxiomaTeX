# AxiomaTeX 1.21.0 — Comprehensive Feature & UI Enhancements Guide

This document details all new workflows, typesetting optimizations, Figure Studio tools, note embedding enhancements, multi-file Render tree features, and UI polish included in this build of **AxiomaTeX 1.21.0**.

---

## 1. Note Taking, Live/Source Editing & Typesetting Enhancements

### 1.1 Granular Note Embedding (`![[...]]`) & Streamlined Live Embed Cards
- **Expanded Target Types**: In addition to whole notes, blocks (`^`), and PDF pages (`#page=`), `![[Note#Target]]` and the interactive **Insert Note Embed** modal support:
  - **Sections, Subsections & Subsubsections**: `#Heading Title` (matches `\section`, `\subsection`, `\subsubsection`, and Markdown `#` / `##` / `###` headings directly by heading title without requiring a `subsection:` prefix)
  - **Mathematical & Theorem Environments**:
    - `#theorem-1`, `#Theorem 1`, or `#theorem:Title`
    - `#lemma-1`, `#Lemma 1`, or `#lemma:Title`
    - `#proposition-1`, `#Proposition 1`, or `#proposition:Title`
    - `#corollary-1`, `#Corollary 1`, or `#corollary:Title`
    - `#definition-1`, `#Definition 1`, or `#definition:Title`
  - **Custom Text Selection (`#selection=start-end` or `#lines=L1-L2`)**: Choose **Custom text selection** in the **Insert Note Embed** dialog to interactively highlight any arbitrary span of source text from the target note and embed that exact excerpt.
- **Clean, Inline-Editable Live Mode Embed Cards**:
  - **No Redundant `"EMBEDDED"` Badge**: The `"EMBEDDED"` label has been removed from Live mode embed headers for a cleaner reading and editing experience.
  - **Edit Embed Name Directly in Live Mode**: Click the embed title (or the compact **Rename** action) directly in Live mode to edit the embed's display heading/alias inline (`Enter` or click outside to save to `![[target#selector|alias]]`, `Escape` to cancel).
  - **Compact, Functional Action Controls**: **Included in PDF** (clickable status pill), **Open source**, **Heading & PDF**, **Edit reference**, and **Import file** are styled as compact right-aligned pill buttons so they take minimal horizontal space while remaining fully clickable and functional.

### 1.2 Current-Note-Scoped Predictive Label Autocomplete (`\eqref{...}` & `\ref{...}`)
- Typing `\eqref{` or `\ref{` (as well as `\pageref{`, `\autoref{`, `\cref{`, `\Cref{`, `\labelcref{`, `\vref{`) in Live or Source mode automatically opens an interactive completion menu listing ONLY the labels defined via `\label{...}` **within the current note** (or across frames of the current presentation deck in Beamer mode — never leaking labels from unrelated notes in the vault):
  - Named equations (`\begin{equation}\label{...}`)
  - Individual lines in `align`, `aligned`, `gather`, `multline`, and `flalign` environments (with a live preview of the specific aligned equation line)
  - Theorem, lemma, definition, proposition, corollary, figure, table, and section labels in the active note.

### 1.3 Live Delimiter Matching & Predictive Command Completion
- **Delimiter Matching**: Moving the caret adjacent to `{`, `}`, `(`, `)`, `[`, or `]` highlights the matching delimiter pair with a subtle inline badge and flags unmatched delimiters.
- **Predictive Command Argument Variations**: Autocomplete suggestions for LaTeX commands include `{}` (1-argument), `{}{}` (2-argument), and `[]{}` (optional + required argument) templates, placing the caret directly inside the first argument slot.
- **Matrix Shortcut Without Math Mode Wrapper**: Clicking the **Matrix** shortcut in the LaTeX toolbar inserts the clean `\begin{pmatrix} ... \end{pmatrix}` syntax without wrapping it in `$$...$$`, allowing seamless insertion inside existing math environments.
- **Environment Indentation & Soft-Wrap Hanging Indent**:
  - Dedicated **Corollary** and **Proposition** buttons in the LaTeX shortcut bar.
  - All environment insertions automatically indent the inner body by one tab stop (`2` spaces).
  - Soft-wrapped indented lines inside environments maintain visual hanging indentation in both Live and Source modes.

### 1.4 LaTeX Support in Note & Annotation Note Titles + Safe Export Naming
- **LaTeX in Titles**: Both normal notes and PDF Annotation Notes render inline LaTeX math (`$...$`, `\(...\)`) directly in the note title preview badge and sidebar list.
- **Download Filename Prompt**: When downloading/exporting a note (`.md`, `.tex`, or `.pdf`), AxiomaTeX prompts you to confirm or customize the output filename (pre-filled with a sanitized plain-text filename) without altering the note's LaTeX title inside the software.

### 1.5 Expression Clipboard
- Copy, pin, search, and reuse frequently used mathematical expressions across notes, Beamer slides, and Render documents from the **Expression Clipboard** panel, backed by persistent storage and automatic deduplication.

### 1.6 Custom Style Files (`.sty`) Across All Modes
- **Universal `.sty` Support**: Add, import, edit, toggle, or remove `.sty` style files in **Note Taking mode** (both normal notes and PDF Annotation Notes), **Beamer mode**, and **Render mode**.
- **Consistent Toolbar Design**: The `+ Style (.sty)` control inside the pane's `LaTeX ▾` menu is styled identically to its sibling controls (`Packages`, `Commands`, `Project files`, `Research`) across all workspace modes and reading presets.

### 1.7 Smooth Typing & Fast Convergence
- **Live & Source Typing Smoothness**: Adaptive input coalescing during rapid typing, viewport-prioritized math fragment typesetting, cached DOM offset translation, and fast single-line delimiter scanning eliminate input lag.
- **Single-Pass Render Convergence & Resource/Auxiliary Caching**: Unchanged-source/resource compiles return the current compiled PDF immediately via exact signature matching, SHA-256 digests key worker `/texres` resource caching and `AuxiliaryCache` seeding (never reusing stale PDFs across changed inputs), and single-pass convergence skips redundant second passes when `.aux`/`.toc` cross-references are already resolved.

### 1.8 Automatic Parenthesis `(` → `)`, Escaped Brace `\{` → `\}`, and Superscript/Subscript `^` → `^{...}` / `_` → `_{...}` Pairing
- **Parentheses `(|)`**: Typing `(` in Live mode or Source mode (across prose, inline math, and display math) automatically inserts the matching `)` and places the cursor in between (`(|)`).
- **Escaped Set Braces `\{|\}`**: Typing `\{` (`\` followed by `{`) in Live mode or Source mode automatically inserts the matching `\}` and places the cursor in the middle (`\{|\}`), making set-builder notation such as `\{x \in \mathbb{R} \mid x > 0\}` effortless.
- **Superscripts `^{|}` & Subscripts `_{|}`**: Typing `^` automatically pairs it with `{...}` (`^{|}`) with the cursor in the middle of the braces, just like `_` pairs with `_{|}`. Typing a manual `{` immediately inside an empty `^{|}` or `_{|}` is absorbed so `^{2}` never double-braces to `^{{2}}`, and typing a closing `$` at the end of `$x^{2|}$` steps cleanly out of the math span.
- **Selection Wrapping, Step-Over & Backspace**: Selecting text or a sub-expression wraps the selection cleanly (including `^` → `^{selection}`); typing `)`, `\}`, or `}` immediately before a generated closer steps smoothly over it without duplicating it; pressing `Backspace` inside an empty `(|)`, `\{|\}`, `^{|}`, or `_{|}` deletes the entire pair together; and pressing `Enter` inside `\{|\}` expands to an indented multiline block.
- **Full Context Awareness**: `\left(` and `\left\{` continue to pair as `\left(|\right)` and `\left\{|\right\}`, `\(` and `\[` continue to pair as `\(|\)` and `\[|\]` in prose, `\\{` after a `\\` line break pairs `{` as `\\{|}`, `\^` and `\_` remain literal escaped characters, and `%` comments / `\verb` / `verbatim` blocks remain literal.

### 1.9 Built-In LaTeX Suite Automatic & Tab-Triggered Snippets
- AxiomaTeX now includes the full **LaTeX Suite** automatic keystroke (`A`) and `Tab`-triggered snippet engine in both Live mode and Source mode:
  - **Math Mode Triggers (Text Context)**: `mk` → `$|$` (inline math), `dm` → multiline display math `$$\n|\n$$` (including inline-after-word and indented list `- item dm`, with strict word-boundary protection so words like `admin` are never altered).
  - **Environments & Live Mirrored Tabstops**: `beg` → `\begin{$0} ... \end{$0}` (updating `\begin{...}` and `\end{...}` simultaneously as you type, then `Tab` into the body), plus `pmat`, `bmat`, `Bmat`, `vmat`, `Vmat`, `matrix`, `cases`, `align`, and `array` (multiline in display math, compact in inline math).
  - **Greek Letters**: `@a`..`@O`, `:e` (`\varepsilon`), `:t` (`\vartheta`), `ome`/`Ome`, and automatic backslash insertion before Greek names (`alpha` → `\alpha`, `varphi` → `\varphi`, `varepsilon` → `\varepsilon`, etc.) with automatic space insertion before trailing letters (`\alpha` + `x` → `\alpha x`).
  - **Operations, Fractions & Multi-Stop Tab Navigation**: `sr` (`^{2}`), `cb` (`^{3}`), `rd` (`^{$0}`), `_` (`_{$0}`), `sts` (`_\text{$0}`), `sq` (`\sqrt{ $0 }`), `//` (`\frac{$0}{$1}$2` with `Tab` / `Shift+Tab` navigation), `ee` (`e^{ $0 }`), `invs` (`^{-1}`), `conj` (`^{*}`), `text` / `"` (`\text{$0}`), `bf`, `rm`, `Re`, `Im`, `det`, `trace`, `top`, `pmod`, `gif`.
  - **Postfix Accents & Modifiers**: `xhat`, `xbar`, `xdot`, `xddot`, `xtilde`, `xund`, `xvec`, `x,.` / `x.,` (`\mathbf{x}`), `\alpha,.` (`\boldsymbol{\alpha}`), `\alpha sr`, `\alpha hat`, `\alpha vec`, etc.
  - **Auto Letter Subscripts & Macro Exclusions**: `x3` → `x_{3}`, `x34` → `x_{34}`, `\alpha3` → `\alpha_{3}`, `\dot{x}3` → `\dot{x}_{3}`, `xnn`, `xii`, `xjj`, `xp1`, `ynn`, `yii`, `yjj`, while automatically suppressing inside `\ce{...}`, `\pu{...}`, `\label{...}`, `\eqref{...}`, and `\ref{...}`.
  - **Symbols, Derivatives, Integrals, Trig, QM, Chemistry, Visual Wrappers & Functions**: `ooo` (`\infty`), `+-`, `-+`, `...`, `nabl`, `xx`, `**`, `===`, `!=`, `>=`, `<=`, `<->`, `->`, `!>`, `=>`, `=<`, `inn`, `notin`, `sub=`, `sup=`, `eset`, `set`, `exists`, `CC`/`RR`/`ZZ`/`NN`/`QQ`/`LL`/`HH`, `par2`, `parn`, `ddt`, `dint`, `oint`, `iint`, `iiint`, `oinf`, `infi`, `Tab` triggers on `\sum`/`\prod`/`\int`/`par`/`paXY`, trig & inverse trig (`sin`, `sinh`, `arccsc`, `arcsec`, `arccot`), visual selection wrappers (`U`, `O`, `B`, `C`, `K`, `S`), QM (`dag`, `bra`, `ket`, `brk`, `outer`), chemistry (`pu`, `cee`, `he4`, `he3`, `iso`), brackets (`avg`, `norm`, `Norm`, `ceil`, `floor`, `mod`, `lr(`, `lr[`, `lr{`, `lr|`, `lra`), Taylor series (`tayl`), and $N \times N$ identity matrices (`iden3`, etc.).

### 1.10 `"Open Image"` Multi-Format Local Image Viewer Pane
- Choose **Open Image** directly from any pane's type selector (`Note`, `Render`, `Graph`, `PDF file`, `Drawing`, `Open Image` — plus `Editor` and `Slides` in Beamer mode), click **+ Open Image pane** in the **Layout** menu, or drag-and-drop image files into the workspace to view local images side by side with your notes, Beamer slides, and PDFs.
- Supports all common raster and vector image formats (case-insensitive extensions and magic-byte detection): `.jpg`, `.JPEG`, `.jpe`, `.jfif`, `.png`, `.PNG`, `.apng`, `.webp`, `.gif`, `.bmp`, `.dib`, `.svg`, `.avif`, `.ico`, `.cur`, `.tif`, `.tiff`, `.ppm`, `.pgm`, `.pbm`, `.pnm`, `.tga`, `.xbm`, and more.
- Includes **Fit** and **1:1** (actual pixels) modes, pane zoom (`60%`–`250%`) with drag-to-pan, $90^\circ$ rotation (`↺` / `↻`), horizontal/vertical flip (`⇄` / `⇅`), one-click **Reset**, selectable backdrops (**Theme**, **Checker** transparency grid, **Light**, **Dark**), and an **Original colors** toggle for dark reading themes—all while leaving the source image file on disk untouched.

### 1.11 Strict Per-Note & Per-Presentation Package & Command Isolation
- **Zero Cross-Note Preamble Leakage**: Cross-note and cross-vault shared LaTeX package and preamble inheritance has been removed so packages, `\newcommand` / `\renewcommand` macros, and `\newtheorem` declarations defined in one note can never break or alter another note in the same vault or another vault.
- **Full Per-Document Control Retained**: Each note, Annotation Note, and Beamer presentation retains its own synchronized **Packages** list, interactive **Commands** builder (`commandDefinitions`), local preamble, vault **Project files** (`.sty`, `.cls`, `.bib`, `.bst`), and automatic compatible TeX Live package downloads.

### 1.12 Automatic New Vault Folder Creation (`Create a vault` vs. `Open a folder`) & Self-Pruning Vault List
- **Create a vault**: Clicking **Create a vault** in **Your vaults** lets you name the new vault folder (pre-filled with a ready-to-use default name) and then asks where on your computer to place it—automatically creating that brand-new folder on disk and opening it as your active vault without needing to create an empty folder beforehand.
- **Open a folder**: Clicking **Open a folder** continues to open any already-existing folder on your computer as a vault while preserving existing `.tex` and `.md` files untouched.
- **Deleted Vaults Automatically Pruned**: Whenever a vault folder is deleted locally on your computer (e.g., via Windows Explorer) or deleted through **Delete this vault…** in AxiomaTeX, it is automatically pruned from `vaults.json` and removed from the **Recent vaults** list and the **+ New note** vault selector so deleted folders never remain in the vault list.

### 1.13 Streamlined Note Heading Without `"MATHEMATICS · PHYSICS"` or `"Saved in [vault name]"`
- The redundant `"MATHEMATICS · PHYSICS"` badge and `"Saved in [vault name]"` status row below the note title are hidden from view across Note Taking and Render panes, giving more vertical space directly to the content/editing field while keeping the active vault clearly indicated in the top header bar.

### 1.14 Standalone External-Compiler-Ready `.tex` Files (Exported & Vault Disk Files)
- **Ready for Standard External LaTeX Compilers, TeX Live & MiKTeX**: Every downloaded/exported `.tex` file (`Export .tex`) AND every `.tex` file automatically maintained in your vault folder on disk (`<Vault>/<Note>.tex`, with numeric suffixes such as `<Note>-1.tex` if titles collide) is written as a complete, standalone-compilable LaTeX document (`\documentclass` through `\begin{document} ... \end{document}`).
- **Complete Per-Note Preamble & Inferred Packages**: Standalone `.tex` output includes all explicitly configured packages, automatic `\IfFileExists` package declarations inferred from commands/environments used in the note (`mathrsfs`, `cancel`, `bm`, `stmaryrd`, `bbm`, `tikz-cd`, `tikz`, `pgfplots`, `booktabs`, `ulem`, `cleveref`, `mhchem`, `siunitx`, `physics`, `enumitem`, `multicol`, `listings`, `algorithm`, `algpseudocode`, etc.), custom commands (`\newcommand`, `\renewcommand`, `\providecommand`, `\DeclareRobustCommand`, `\DeclareMathOperator`, `\DeclarePairedDelimiter`), preamble-only declarations (`\newtheorem`, `\newtheorem*`, `\theoremstyle`, `\numberwithin`) hoisted cleanly above `\begin{document}`, and all built-in, extended (`conjecture`, `assumption`, `axiom`, `fact`, `notation`, `problem`, `question`, `observation`, `property`), and starred (`theorem*`, `lemma*`, `remark*`, etc.) theorem environments used by the note.
- **Lossless Round-Trip Sync**: When AxiomaTeX reloads a vault or detects external edits to a managed vault `.tex` file, it cleanly unwraps the standalone document back into the note's editable body and preamble without duplicating headers.

### 1.15 Interactive `+ Math operator` Builder (`\DeclareMathOperator` & `\DeclareMathOperator*`)
- Alongside **+ Command** and **+ Theorem** in the **Commands** panel, click **+ Math operator** to open the interactive **Add math operator** builder.
- Enter the operator command name (such as `\Spec`, `\Hom`, `\Tr`, or `\argmax`), the printed operator text (`Spec`, `arg\,max`, etc.), and choose between **Standard (`\DeclareMathOperator`)** and **Limits above/below (`\DeclareMathOperator*`)** for display-mode subscript/superscript limits.
- Declared math operators stay synchronized with the note preamble, can be edited or removed in place, and are automatically indexed into the predictive `\` command autocomplete menu.

### 1.16 Customizable or Completely Removable Note Title in PDF Output
- In **PDF** mode's **Page layout** bar (`Note title` selector) as well as in the **Document** (`Author & watermark`) dialog, you can now:
  - Choose a specific point size for the note title header in the resulting PDF (`10 pt`, `11 pt`, `12 pt`, `14 pt`, `16 pt`, `18 pt`, `20 pt`, `24 pt`, `28 pt`, `32 pt`, or any custom `8`–`48 pt` size in **Document** settings),
  - Keep **Default (`\Large`)**, or
  - Select **Hidden (no title)** to remove the note title header from the resulting PDF and exported `.tex` files completely.

### 1.17 Differentiated Zoom Controls vs. Minimize Button & Laptop Screen Optimization
- **Distinct Zoom Pill vs. Minimize Button**: The pane zoom controls are grouped into a connected segmented pill (`[ 🔍− | 100% | 🔍+ ]`) with magnifying-glass-minus and magnifying-glass-plus icons, while the **Minimize this pane** button uses a distinct minimize-to-bottom-tray icon (`⤓`) and separate window-control styling so Zoom and Minimize are never confused.
- **Adaptive Laptop Screen UI**: Responsive breakpoints (`max-width: 1440px`, `max-width: 1180px`, `max-height: 860px`) and pane `@container` queries automatically compact the top header, pane toolbars, formula shortcut bars, and editor padding on 13"–15" laptop displays (including 125%–150% DPI scaling), while the Electron main window automatically sizes itself within the display's available work area.

### 1.18 Per-Note Multi-Compiler Selection (PDFLaTeX, XeLaTeX, LuaLaTeX & Experimental TeXyoN) + Auto Compile Toggle
- **Per-Note `Compiler` Control Under `LaTeX ▾`**: Available in both **Note Taking** and **Render** modes, the **Compiler** panel inside `LaTeX ▾` lets you choose the compiler strictly for the active note (or active Render root document) without changing any other note, vault default, or app default:
  - **PDFLaTeX (Default):** Fast built-in offline pdfTeX 1.40.21 engine.
  - **XeLaTeX (TL 2026):** TeX Live 2026 XeTeX + xdvipdfmx via isolated BusyTeX WebAssembly (`fontspec`, `unicode-math`, `polyglossia`, OpenType Unicode fonts, verified `.axmap` source navigation).
  - **LuaLaTeX (TL 2026):** TeX Live 2026 LuaHBTeX via isolated BusyTeX WebAssembly (Unicode, OpenType fonts, `\directlua` / `luacode`, verified `\savepos` source navigation). Both XeLaTeX and LuaLaTeX share a single lazy worker and one-time SHA-512-verified on-demand TeX Live 2026 data pack (~192 MiB, 1,572 packages), then run fully offline.
  - **TeXyoN (Experimental):** Resident incremental Rust/WASM XeTeX engine (`@texyon/wasm@0.2.1`) with page-boundary snapshot rewind and native bidirectional SyncTeX, running strictly offline from its bundled 63-package pack plus local vault/project files.
- **Per-Note `Auto compile` Toggle & PDF-Mode Manual `Compile` Button**: Under `LaTeX ▾ → Compiler`, **Auto compile** defaults to **On** (automatic compilation after pausing). Turning **Auto compile** **Off** for a note pauses automatic full-document PDF compilation while keeping Live mode inline math previews responsive, and reveals a manual **Compile** button directly in **PDF** mode's header bar (and empty-preview card) so you compile the full PDF strictly when ready.

---

## 2. Render Mode & PDF Layout Enhancements

### 2.1 Multi-File Folder & File Tree System (Source & Live Modes)
- **Full Project Hierarchy**: Manage multi-file Render projects with nested folders (including numbered or spaced folder names such as `1. Introduction/overview.tex`), `.tex` subfiles (`\input{...}` / `\include{...}`), `.sty` packages, `.cls` classes, `.bib` bibliographies, `.bst` bibliography styles, and uploaded figures/images (`figures/...` and `attachments/...`).
- **Automatic Main Root Document Resolution (`MAIN` Badge)**: Clicking any sub-file in the Render file tree edits that sub-file in Source/Live while automatically compiling the parent root `.tex` document (`\documentclass`) in the paired PDF preview and displaying a **MAIN** badge next to the root file.
- **Out-of-the-Box Type 1 Font & Multi-File Reliability**:
  - Standard `\usepackage[T1]{fontenc}` documents compile cleanly out of the box using Computer Modern Super Type 1 outlines (`ecrm*` / `tcrm*`) without requiring `\usepackage{lmodern}` or Metafont PK generation.
  - `\include{subfolder/chapter}` automatically pre-creates nested output directories in the WebAssembly engine so auxiliary `.aux` files write cleanly.
  - Low-level `!pdfTeX error:` diagnostics surface immediately in the compiler error banner alongside standard `! LaTeX Error:` messages.
- **Fast Single-Engine Paired Compilation**: Paired Source + PDF Render panes share a single on-demand WebAssembly PDFLaTeX worker and bypass Live math fragment scanning while working in Source or PDF views.
- **Toolbar & Context Actions**: Create new `.tex`/`.sty`/`.bib` files, create folders, upload files from disk, rename, duplicate, or delete items, and collapse/reopen or drag-resize the file tree sidebar (`Ctrl+\`).
- **Mode-Aware Visibility & Native Palette**:
  - The file tree sidebar appears **only** in **Source** and **Live** modes and is automatically hidden in **PDF** mode to maximize PDF reading and layout space.
  - Styled using AxiomaTeX's native theme variables (`--paper`, `--bg`, `--ink`, `--muted`, `--line`, `--teal`), adapting automatically to **AxiomaTeX default** (Mauve), all built-in reading presets, and custom vault themes.

### 2.2 Universal "Apply Layout" Button & Cohesive Toolbar Styling
- In PDF mode's layout editor, the **Apply layout** button is available both inside every individual layout tab (**Page layout**, **Margins**, **Font and colors**) and in a persistent footer bar across the bottom of the PDF layout inspector alongside identically styled **Reset layout** and **Export PDF ↗** buttons.
- Across Note Taking, Beamer, and Render modes, adjacent controls in pane headers, note/document access strips, preamble bars (`Packages ▾`, `Commands ▾`, `+ Style (.sty)`, `Project files`, `Figure size`, `Edit figure`, `Research`), Render source toolbars, shortcut toolbars, Expression Clipboard, compiler error banners, and dialogs share consistent button heights, borders, fonts, and hover/active states.

---

## 3. Beamer Mode Enhancements

### 3.1 One-Click `+` New Presentation Button
- Click the **`+`** button next to the deck selector in the Beamer mode toolbar (or in the sidebar) to immediately create and switch to a new Beamer presentation deck.

---

## 4. Reading Presets & Appearance

### 4.1 Six Built-In Appearance Presets, Mauve Default & One-Click Reset
- **AxiomaTeX default** (Mauve) is the default theme paired with the matching Mauve brand icon, alongside **Default 1** (classic cream/green), **Default 2**, **Dark 1**, **Dark 2**, and **Light**.
- The **Reading Presets** gallery includes **AxiomaTeX default** alongside **Study Serif**, **Study Sans**, **Study Large**, and **Study Evening**, plus a **Reset to default reading setup** button so you can always restore factory appearance in one click.

---

## 5. Figure Studio (Mathematical Drawing Workspace)

### 5.1 High-DPI Export (Up to 350 DPI), Direct In-Place Figure Editing & Multi-Figure Specifier
- Export drawings to PNG at selectable **96, 150, 200, 300, or 350 DPI** (with embedded physical pixel density `pHYs` metadata), SVG, cropped vector PDF, or offline TikZ (`.tex`).
- **Edit Existing Figures Directly (Never a Blank Slate)**:
  - Clicking **Edit figure** in the toolbar (or **Figure size → Edit in Figure studio**, or double-clicking a figure in Live mode) opens the **intended existing figure** directly on the Figure Studio canvas rather than starting from an empty canvas.
  - Figures exported from Figure Studio embed lossless PNG vector project metadata (`AxiomaTeXDrawing` `tEXt` chunk) alongside vault drawing linkages so every stroke, shape, layer, and LaTeX math label reopens for full vector editing.
  - Imported or pre-existing raster figures (`attachments/*.png`, `*.jpg`, `*.jpeg`) automatically load onto the Figure Studio canvas as first-class editable image objects that can be moved, resized, rotated, flipped, sliced/cut out with Rectangular or Lasso selection, erased over, drawn on, annotated with LaTeX math labels, and updated in place inside the note.
- **Identical `Edit figure` Shortcut & Multi-Figure Specifier**:
  - **Edit figure** and **Figure size → Edit in Figure studio** share the exact same figure-editing workflow.
  - When a note contains a single figure, **Edit figure** acts as an instant one-click shortcut into Figure Studio; when a note contains multiple figures, **Edit figure** opens the **Figure** specifier chooser (`1. figure-a.png`, `2. figure-b.png`, …) so you can choose which placed figure to edit.
- **Cohesive Toolbar & Dialog Button Design**:
  - **Edit figure**, **Figure size**, **+ Style (.sty)**, **Project files**, and **Research** share unified pill-toolbar typography, borders, hover states, and theme variables across Note Taking, Annotation Notes, Beamer, and Render modes.

### 5.2 Brushes, Dashed Lines, Geometric Shapes, Rotation/Flip & Selection Cut-Out
- **Brush & Stroke Styles**: **G-Pen, Technical, Calligraphy, Marker, Airbrush, and Chalk** styles with solid, dashed, dotted, and dash-dot patterns.
- **2D & 3D Geometric Shapes**: Triangles, right triangles, parallelograms, trapezoids, regular pentagons/hexagons, stars, cylinders, cubes, cones, spheres, and coordinate axes.
- **Transformations**: Free rotation handle, $\pm 90^\circ$ rotation, and horizontal/vertical flipping.
- **Rectangular & Free-Form Lasso Selection Cut-Out**: Selecting a region with the **Rectangular Selection** or **Free-Form Lasso Selection** tool and dragging it cuts the selected segment out of intersecting freehand strokes, lines, and 2D shapes (converting closed shapes into precisely split polylines) and moves the cut-out geometry independently.

---

## 6. UI Craft, Performance & Stability Hardening (`v48`–`v59`)

- **Chrome Declutter & Focus Mode (`v49`):** Hover-intent top-bar menus, distraction-free **Focus mode** (`Alt+Shift+Z`) with floating hover-reveal strip, and compact inline footer Backlinks maximize vertical editor and PDF canvas space while keeping every control accessible.
- **Presentation-Layer UI Craft (`v50`–`v51`):** Theme-derived translucent hairline dividers, layered floating elevation shadows, concentric radii, slim pill scrollbars, universal tabular numerals, crisp `:focus-visible` rings, and sub-150 ms tactile transitions across all 10 built-in themes and custom vault themes.
- **Virtualized Searchable Dropdowns & Collapsible Render Sidebar (`v52`):** Theme-native `craft-select` popovers with fixed-row-height DOM virtualization and `O(N)` multi-token search across all pane selectors and dialogs (eliminating the legacy 80-item header cutoff and native OS select chrome), paired with a collapsible and drag-resizable Render file tree sidebar (`Ctrl+\`).
- **Living Constellation Concept Maps (`v53`):** Spring-damped 60 fps force layout, critically-damped camera smoothing with pan inertia, elastic node dragging with neighbor sway, hover neighborhood spotlight with floating inspector card, curved Bezier edges with directional chevrons, hub-weighted node sizing, world-locked micro-dot grid, Quick Filter, and `All` / `1-hop` / `2-hop` Local Depth controls.
- **8-Layer TeX & 6-Combination Typing Latency Overhaul (`v54`–`v55`):** Warm shared TeX worker pool, decoupled background Beamer navigation verification, binary immutable TeX resource mounting, per-family font filtering, stat-cached project files, in-worker kpse/aux caching, lazy `pdfSync` finalization, zero-flash PDF pre-rendering, incremental Live DOM retention, Beamer fast body splice, shared single-mirror Source gutters, checkpointed `O(1)` LaTeX edit context, and compile-time indexed LaTeX Suite matching.
- **Native Windows Titlebar Overlay (`v55`):** Theme-synchronized frameless Windows window-control overlay with seamless dark/light/custom theme tinting.
- **Deep Reliability, Theme Specificity & Commercial Compliance Hardening (`v56`–`v59`):** Hardened desktop IPC/vault I/O, TeX worker lifecycle and Live/Source/Render/Drawing/Research edge cases, resolved CSS specificity/stacking/custom-theme clashes across all stylesheets, updated complete AGPL-3.0 §6(d) / URW Base35 / XZ attribution and compliance archives, and prepared full Microsoft Store submission documentation.
- **Per-Note Multi-Compiler Suite, Auto Compile Toggle, TeXyoN Near-Instant Live Preview, XeLaTeX/LuaLaTeX Stress-Test Fixes & Third-Party Attribution (`v62`–`v65`):** Added per-note **Compiler** selection under `LaTeX ▾ → Compiler` (**PDFLaTeX** default, **XeLaTeX (TL 2026)**, **LuaLaTeX (TL 2026)**, and experimental **TeXyoN**) plus a per-note **Auto compile** switch (with manual **Compile** in PDF mode when turned off while Live inline math stays active). When **TeXyoN (Experimental)** is enabled with **Auto compile** On, AxiomaTeX uses a two-tier live pipeline (`texyon-live-preview.mjs`): Tier 1 compiles incrementally with `raster: true` on a frame-paced coalesced loop and draws zero-copy `ImageBitmap` frames in place without DOM teardown, flicker, or scroll jump (~15–45 ms keystroke-to-glass) alongside immediate native SyncTeX and a one-click **Open live PDF side-by-side** action in Note Taking mode; Tier 2 quietly hydrates selectable PDF.js text layers, saved highlights, and cached export bytes via `exportPdf()` after a ~1.2 s idle pause (or on demand when opening `Highlights ▾` or clicking `Export PDF ↗`) while preserving TeXyoN's warm checkpoint ladder. Under `v64`–`v65`, hardened XeLaTeX bidirectional Source ↔ PDF navigation for Render documents without `geometry` (zero-ink `shipout/background` anchor normalization), restricted legacy TL 2020 Beamer resource injection strictly to PDFLaTeX so XeLaTeX and LuaLaTeX load native TeX Live 2026 Beamer directly, improved LuaHBTeX runtime/syntax error diagnostics, hoisted note-body `fontspec`/`unicode-math`/`polyglossia` setup commands into the compiled preamble while keeping them editable in Live mode, mapped Note Taking's PDF Font Picker to genuine bundled TeX Gyre OpenType fonts under XeLaTeX/LuaLaTeX, and reconciled all third-party engine attributions, verbatim license texts, and legal/privacy documentation.
