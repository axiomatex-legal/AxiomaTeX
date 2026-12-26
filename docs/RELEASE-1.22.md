# AxiomaTeX 1.22.0 — Rendering Speed, Isolated Render Projects, Solo PDF View Modes, Persistent Concept Maps & Deep Audit Hardening

**Release Version:** `1.22.0` (Windows Store MSIX version `1.22.0.0`)  
**License:** `GNU AGPL-3.0` (`AGPL-3.0-only` — see `LICENSE`) + Exclusive Trademarks (`TRADEMARKS.md`, `BRANDING-LICENSE.txt`)

Version `1.22.0` delivers a major rendering-speed overhaul across all three workspace modes (**Note Taking**, **Beamer**, **Render**) and all four local WebAssembly TeX engines (**PDFLaTeX**, **XeLaTeX**, **LuaLaTeX**, **TeXyoN**), introduces six major workflow upgrades plus four pre-release polish additions, and resolves 44 confirmed deep-audit bugs and 8 fragility risks without removing any existing feature or breaking existing vaults.

---

## 1. Cross-Compiler & Cross-Mode Rendering Speed Overhaul (`v80`)

- **BusyTeX XeLaTeX & LuaLaTeX (`app/src/main/assets/tex/busytex/axiom-busytex-worker.js`, `busytex-engine.mjs`):**
  - Replaced unconditional 2-pass XeLaTeX and 3-pass LuaLaTeX pipeline passes with adaptive 1-pass convergence (`AuxiliaryCache`, 16 entries / 32 MiB) that still runs multi-pass convergence automatically whenever forward references, citations, or outlines require it.
  - Added fast OpenType/TrueType fontconfig (`/tmp/fonts.conf`) with automatic one-shot retry to full Type 1 fontconfig on font-not-found errors, cached `mem_header` once at worker init with tail-only heap zeroing, switched to `--interaction=batchmode` (preserving Lua runtime error diagnostics), removed unused `-synctex=1`, and added a priority queue so foreground edits preempt background navigation passes.
- **PDFLaTeX Worker, Engine & Live Math Fragments (`swiftlatexpdftex.js`, `tools/patch-offline-worker.py`, `engine.mjs`, `engine-pool.mjs`, `typesetter.mjs`):**
  - Pre-extracted `swiftlatexpdftex.fmt` and augmented `pdftex.map` during worker initialization and added persistent `/texatt` attachment caching so text edits in figure-heavy documents transfer zero redundant attachment bytes while keeping strict empty/changed isolation.
  - Added conditional lean fragment preambles in `fragmentDocument()` with transparent `forceFullPackages` retry fallback, 4-way parallel PDF.js page extraction, conditional annotation lookups (wiki links only), `60`-token batches, and a lazy secondary `'fragment-2'` worker for large notes.
- **Beamer Mode (`bundled-tex-resources.mjs`, `beamer-typesetter.mjs`, `beamer-workspace.mjs`, `beamer-preview.mjs`):**
  - Parallelized SHA-256 verification and converted eager 10.64 MiB `.base64` strings into lazy memoized getters (`~6×` faster initial Beamer load).
  - Added bounded 12-deck / 24 MiB `beamerDeckCache` (guard-UUID normalized and auto-invalidated on resource changes) and a bounded 3-slide pre-rendered canvas/TextLayer cache (`current`, `prev`, `next`) with background adjacent pre-rendering.
- **App-Wide Caching, TeXyoN & PDF Display (`app.mjs`, `paged-pdf-preview.mjs`, `texyon-live-preview.mjs`):**
  - Added bounded global compiled-document LRU cache (32 entries / 48 MiB) across all 4 compilers and Note/Render modes, bounded cross-note Live fragment LRU cache (600 entries, aux-digest and attachment safe) with synchronous frame-0 pre-hydration on note switches, O(1) WeakMap `bytesFingerprint()`, eager background compiler pre-warming (`prewarmCompilerEngine`), parallelized page dimension reads (`8` per batch) + `3` concurrent page renders in `paged-pdf-preview.mjs`, and faster TeXyoN tail continuation (`24 ms`) with hydration preservation on no-op frames.

---

## 2. New Workflow Features & Editor Additions (`v78`–`v79`)

1. **Concept Maps Across All Modes + Vault-Persisted Node Pinning:** Concept Maps are now clickable directly from **Render** and **Beamer** modes as well as **Note Taking**, and pinned node coordinates (Note, Annotation Note, PDF, Beamer, and Render nodes) persist in the vault across pane close and app restarts.
2. **Solo-Pane PDF View Modes:** Whenever a local PDF file or a compiled Note/Render `PDF` preview tab is the sole open pane, AxiomaTeX exposes theme-native **Single Page · Fit Page** (initial default) and **Continuous Scroll · Fit Width** controls with original AxiomaTeX vector icons and page-stepping navigation.
3. **Isolated Render Projects & Custom-Folder Figures:**
   - Clicking **`+ New document`** in Render mode creates a brand-new isolated Render project with its own independent File Tree, `.sty`/`.cls`/`.bib`/`.bst` files, figures, and `MAIN` root (while preserving full backward compatibility with legacy Render documents).
   - Folders in the Render File Tree (e.g., `figures/`, `images/ch1/`) resolve directly in `.tex` commands (`\includegraphics`, `\graphicspath`) across all 4 TeX engines, support external file and OS folder drag-and-drop plus per-folder uploads, and double-left-clicking any `.tex` file automatically compiles and shows the rendered PDF on the right.
4. **Expanded Automatic LaTeX Delimiter Pairing:** Standalone `\langle` pairs with `\rangle`, and sized delimiters `\big`, `\Big`, `\bigg`, `\Bigg` (plus directional `\bigl`/`\Bigl`/`\biggl`/`\Biggl`) pair cleanly for `()`, `[]`, and `\{\}` with centered cursor, atomic Backspace pair delete, and closing-command overtype absorption.
5. **Streamlined Workspace Chrome:** Removed the `"MINIMIZED"` label from the bottom minimized-panes tray for extra tab room and removed the redundant `"LaTeX Title"` preview row from the note header while retaining full LaTeX title typesetting in compiled and exported PDFs.

---

## 3. Deep Architecture Audit & Fragility Hardening (`v71`–`v77`)

- **TeX Engines & Cross-Engine Parity:** Native PDF watermark support across all 4 engines (PDFLaTeX, XeLaTeX, LuaLaTeX, and TeXyoN with `0 unsupportedPages`), BusyTeX raw exit-code guard for fatal TeX/`bibtex8` errors, unified Render subfile figure/resource mounting across all 4 engines, TeXyoN multi-page hydration reconciliation and automatic recovery from `unsupportedPages`, safe stateful `luacode` preamble sanitization, and Beamer `enumitem` auto-inference guard.
- **Editors, Embeds, Markdown & Figure Studio:** Exact `\ExplSyntaxOn`/`\ExplSyntaxOff` tokenizer scoping, Live heading optional-title wiki-link alignment, `#`-containing title embed resolution, Setext heading block precedence, CRLF Derivation Replay matching, Figure Studio property resets, rotated math pivot bounds, SVG `userSpaceOnUse` airbrush filters, mid-arrow TikZ styles, and keyboard/pan listener cleanup.
- **Desktop IPC, Persistence & Packaging:** External preamble preservation for full-document managed `.tex` notes, surrogate-pair-safe history/export filenames, NTFS case-insensitive vault deletion fix, atomic save rollback guards, UTF-8 explicit encoding across Python packaging scripts, and updated legal/privacy disclosures.

---

## Upgrading & Verification

1. Close any running AxiomaTeX window and click **Settings & export → Back up all notes** before upgrading.
2. Install via **Microsoft Store** (auto-updating signed MSIX `1.22.0.0`) or extract `AxiomaTeX-Windows-Installer-1.22.0.zip` and run `AxiomaTeX-Setup-1.22.0-x64.exe` for the same Windows user. All existing vaults, notes, Beamer decks, Render projects, and settings are preserved automatically.
3. Full verification details (`172` Node test suites, `22/22` isolated Electron self-tests, live Electron `44.2.0` CDP checks, and NSIS/APPX package verification) are recorded in `VALIDATION.md`.
