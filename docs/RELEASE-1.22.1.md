# AxiomaTeX 1.22.1 — Deep Architecture Hardening, Precision PDF Navigation, Concept Map Symbols & TeXyoN Stability

**Release Version:** `1.22.1` (Windows Store MSIX version `1.22.1.0`)  
**License:** `GNU AGPL-3.0` (`AGPL-3.0-only` — see `LICENSE`) + Exclusive Trademarks (`TRADEMARKS.md`, `BRANDING-LICENSE.txt`)

Version `1.22.1` builds on `1.22.0` ([`docs/RELEASE-1.22.md`](RELEASE-1.22.md)) with a complete second-pass codebase-wide architecture audit and fragility hardening (`87` verified bug fixes across High, Medium, and Low severities + `4` dedicated fragility hardening batches, suites `v81`–`v94`) together with targeted authoring and quality-of-life upgrades (`v95`–`v96`)—without removing any existing feature or breaking existing vaults.

---

## 1. Quality-of-Life & Authoring Upgrades (`v95`–`v96`)

1. **Dynamic Local `.tex` Filename Synchronization:** Renaming a note in AxiomaTeX now immediately renames its corresponding local `<Vault>/<Note>.tex` file on disk—including initial notes formerly stuck as `untitled note.tex` and Markdown-imported notes—with collision-safe numeric disambiguation (`<Note>-1.tex`).
2. **Figure Studio Layer Merging & Unified Layer-Wide Opacity:** Added lossless vector layer merging (with safety guards for active erasers/flood fills) and unified the Figure Studio opacity control so opacity applies consistently across the entire layer rather than a single drawing tool.
3. **Streamlined Minimalist PDF View-Mode Icons:** Simplified the solo-pane **Single Page** / **Continuous Scroll** view-mode switcher icons for crisp visual legibility across all built-in and custom themes.
4. **Precision PDF-to-Source & A5/A4 Bidirectional Navigation:** Fixed A5 and A4 coordinate alignment and text-selection highlighting when double-clicking rendered PDF content to jump into either **Source** mode or **Live** mode, restored full `[PDF | Source]` split-pane targeting alongside `[PDF | Live]`, prioritized paired panes cleanly in 3-pane layouts, and added TeXyoN SyncTeX word-level narrowing.
5. **Distinct Concept Map Symbols for Beamer Presentations & Render Documents:** Concept Maps now visually distinguish all 5 document types—**Note** (circle), **Annotation Note** (diamond), **PDF** (folded page), **Beamer** (wide landscape slide with centered play triangle), and **Render** (regular hexagon with centered `<>` code chevrons)—with matching 5-icon legend, inspector pills, custom-theme fills, large-graph (`>= 4,000` nodes) direct-coordinate support, and dynamic footer counts (`Beamer` / `Render` shown when present).
6. **Stable TeXyoN `[Live | PDF]` Scroll Position While Typing:** Eliminated occasional scroll-to-top resets in `[Live | PDF]` mode under experimental TeXyoN by preventing sibling Live/Source panes from falling through into `previewOnly: false` document compiles, deduplicating rapid `cancelTeXyoN` bursts, preserving mounted TeXyoN pages during slot eviction and `tailPending` partial passes, repairing the sibling PDF fast-path, and handing off exact scroll coordinates across `texyonPreview ↔ pagedPDF` transitions.
7. **Math Mode in Note Titles & Headings Under TeXyoN:** Added complete bundled Computer Modern and AMS NFSS font-shape mappings inside TeXyoN's zero-newline `axiomatex-texyon-fonts.tex` (preserving exact SyncTeX line numbers and preloaded math accent skewchars) so inline/display equations, `\mathbb`, `\mathcal`, `\mathfrak`, `\boldsymbol`, fractions, and nested scripts render cleanly in default `\Large` Note titles, custom `titleSize` (`10–36 pt`), Document Identity headers, and `\section`/`\subsection` headings.

---

## 2. Full Second-Pass Architecture Audit & Fragility Hardening (`v81`–`v94`)

- **TeX Engines & Workers:** Hardened PDFLaTeX, BusyTeX (`XeLaTeX`/`LuaLaTeX`), and TeXyoN worker lifecycle, non-vault `texmf/` mounting, immutable `Uint8Array` WeakMap cache safety, `\input` resolution, and adaptive multi-pass diagnostics.
- **Desktop Electron, IPC & Persistence:** Hardened `VaultStore` atomic saves/deletion plans, external-modification preservation for retired managed files and `attachment-index.json`, HTTPS redirect validation across font/package/engine downloaders, and IPC/window lifecycle safety.
- **CSS Cascade, Workspace Shell, Editors, Embeds, Graph, Beamer, Render & Research:** Fixed custom toolbar/control color inheritance vs. UI Craft chrome, interrupted Concept Map pointer drags, partial-diff Render project backup restore atomicity, sibling fallback-save guards, guarded modal presentation, and Beamer last-deck deletion UX.
- **Figure Studio, PDF/Image Viewers & Build/Packaging Tooling:** Fixed polyline commits on locked/hidden layers, math-editor ink/transform isolation, overhanging-margin PDF annotation clipping, large-`viewBox` SVG bounds, dynamic frozen-manifest verification, and automated Microsoft Store `.appx` verification.

---

## Upgrading & Verification

1. Close any running AxiomaTeX window and click **Settings & export → Back up all notes** before upgrading.
2. Install via **Microsoft Store** (auto-updating signed MSIX `1.22.1.0`) or extract `AxiomaTeX-Windows-Installer-1.22.1.zip` and run `AxiomaTeX-Setup-1.22.1-x64.exe` for the same Windows user. All existing vaults, notes, Beamer decks, Render projects, and settings are preserved automatically.
3. Full verification details (`189` Node test suites, `22/22` isolated Electron self-tests, live Electron `44.2.0` CDP checks, and NSIS/APPX package verification) are recorded in `VALIDATION.md`.
