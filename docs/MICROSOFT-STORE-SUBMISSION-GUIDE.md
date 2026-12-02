# Microsoft Store Submission & Selling Guide for AxiomaTeX (Path A — GNU AGPL-3.0 + Exclusive Trademark)

This guide summarizes how to package, certify, and **sell official signed builds of AxiomaTeX** (`SertackerTex.AxiomaTeX`) on the **Microsoft Store** under **Path A (The Krita Model: `GNU AGPL-3.0` open-source code + exclusive `AxiomaTeX™` / `SertackerTex™` trademark protection)**.

> **Need the Ultra-Granular Click-by-Click Walkthrough?** Follow [`docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md`](PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md) for every button, dropdown, checkbox, GitHub upload step, IPOPHL Class 9 trademark step, and Partner Center field!

> **Why MSIX / APPX on Microsoft Store Is Ideal for Path A:**
> - **Free Microsoft Code Signing & Zero SmartScreen Prompts:** Microsoft automatically signs your certified `.appx` / `.msix` package with Microsoft's official Store certificate at zero certificate cost.
> - **Native Paid Checkout, Global Currencies & Automatic Updates:** Microsoft handles 240+ local currencies, VAT/sales tax remittance, CDN hosting, and automatic background updates while allowing original open-source authors to sell official Store builds (and protecting against unauthorized brand clones under Policy 11.2).
> - **Already Configured:** AxiomaTeX 1.21.0 ships with `"build:msstore": "node tools/build-windows.cjs --target=appx"` (clean staging, verified `LICENSE.AxiomaTeX.txt`, `TRADEMARKS.AxiomaTeX.txt`, and `THIRD-PARTY-NOTICES.txt` sidecars, and Electron runtime verification), Electron `44.2.0` (Chromium `146`), Mauve tile background `#f3f1f3`, and all 5 verified Mauve Microsoft Store tile logos in `desktop/appx/`.

---

## Pre-Submission Readiness Checklist

- [ ] **Microsoft Partner Center Account:** Registered under **Juan Samuel A. Ordonio** (Publisher Display Name: **`SertackerTex`**), with **Tax & Payout Profiles** (W-8BEN for Philippines) completed before clicking **Submit for certification**.
- [ ] **Public Legal & GitHub Pages Portal Live (`axiomatex-legal`):**
  - Privacy Policy: `https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY`
  - Support: `https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT`
  - Store License Terms: `https://axiomatex-legal.github.io/axiomatex-legal/MICROSOFT-STORE-EULA`
  - Trademark Policy: `https://axiomatex-legal.github.io/axiomatex-legal/TRADEMARKS`
  - Third-Party Notices: `https://axiomatex-legal.github.io/axiomatex-legal/THIRD-PARTY-NOTICES.txt`
- [ ] **Public `GNU AGPL-3.0` Source Repository & `v1.21.0` Release Live:**
  - Complete source code published at `https://github.com/axiomatex-legal/AxiomaTeX` (with green **`AGPL-3.0 license`** badge, `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, and `CONTRIBUTING.md`).
  - AGPL-3.0 §6(d) compliance release (`AxiomaTeX-ThirdParty-TeX-Worker-Sources-1.21.0.zip` + pinned upstream tarballs; never paid `.appx`/`.exe` binaries) published at `https://github.com/axiomatex-legal/AxiomaTeX/releases` and mirrored at `https://github.com/axiomatex-legal/axiomatex-legal/releases`.
- [ ] **Partner Center Product Identity Matched in `package.json`:**
  - `Package/Identity/Name`: `SertackerTex.AxiomaTeX`
  - `Package/Identity/Publisher`: `CN=BDBBBD65-3662-4546-80F4-EADFE878B50B`
  - `Package/Properties/PublisherDisplayName`: `SertackerTex`
- [ ] **Optional Local WACK Verification:** Optionally run Microsoft's free **Windows App Certification Kit (WACK)** (from Windows SDK) locally on `AxiomaTeX-1.21.0-x64.appx`.

---

## Step 1: Build & Verify the Microsoft Store `.appx` Package

```powershell
npm ci
npm run build:msstore
```

This runs `node tools/build-windows.cjs --target=appx` and builds `dist/AxiomaTeX-1.21.0-x64.appx` (`x64`, `minVersion 10.0.17763.0`, `maxVersionTested 10.0.26100.0`, Mauve `#f3f1f3` background, all 5 Mauve tiles in `desktop/appx/`, `LICENSE.AxiomaTeX.txt`, `TRADEMARKS.AxiomaTeX.txt`, and `THIRD-PARTY-NOTICES.txt`). Do **not** buy a third-party certificate for Microsoft Store submission—Microsoft signs your package for free upon certification.

---

## Step 2: Configure Partner Center Sections (Accurate Page Locations)

1. **`Pricing and availability`:**
   - **Markets:** All markets (default).
   - **Visibility:** **Public audience** — Discoverable in the Microsoft Store.
   - **Base price:** **`$19.99 USD`** one-time purchase (auto-localized across 240+ markets; funds ongoing AxiomaTeX development).
   - **Free trial:** **No free trial** (recommended; or optional 7-day trial).
2. **`Properties`:**
   - **Category:** **Productivity** (Subcategory: **Office** or **Utilities & tools**).
   - **Privacy policy URL:** `https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY` *(required for MSIX `runFullTrust` desktop apps even with zero telemetry)*.
   - **Website:** `https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT`
   - **Support contact info:** `jaordonioaxiomatex@gmail.com`
   - **System requirements:** Keyboard (Recommended), Mouse (Recommended), Memory `4 GB`, Processor `64-bit (x64)`, Storage `1 GB`.
3. **`Age ratings` (IARC Questionnaire):**
   - Select **Utility, productivity, communication, or other** (or **Reference, news, or educational**).
   - Answer **No** to violence, fear, sexuality, gambling, profanity, controlled substances, user-to-user chat/social sharing, location sharing, unrestricted web browsing, and digital in-app purchases.
   - Expected rating: **ESRB Everyone (E) / PEGI 3 / IARC 3+**.
4. **`Packages`:**
   - Remove any stale draft `.appx` and upload the freshly built `AxiomaTeX-1.21.0-x64.appx`.
   - Check **Windows 10/11 Desktop** only (uncheck Xbox, HoloLens, and Surface Hub).
5. **`Store listings → English (United States)`:**
   - Enter the verified copy below (`Description`, `Product features`, `Desktop` `1920 × 1080` screenshots, `1:1 Box art` `1080 × 1080`, `2:3 Poster art` `720 × 1080`).
   - Scroll to **Additional information** inside the same Store listing page:
     - **Short description:** paste block below (`≤ 270` chars).
     - **Search terms:** enter the 7 terms below.
     - **Copyright and trademark info (`≤ 200` chars):** `© 2026 Juan Samuel A. Ordonio. Source code: GNU AGPL-3.0. AxiomaTeX™ name & logo are exclusive trademarks of Juan Samuel A. Ordonio (see TRADEMARKS.md).`
     - **Additional license terms:** Copy and paste the full text of **`docs/MICROSOFT-STORE-EULA.md`** (Store-clean `GNU AGPL-3.0` + Exclusive Trademark terms, ~8,200 chars — cleanly under the 10,000-char limit and overriding conflicting default SALT restrictions for open-source code freedoms with zero outside payment links!).
     - **Developed by:** `Juan Samuel A. Ordonio`
6. **`Submission options`:** Paste the verified **Notes for certification** block below (leave `Supplemental info → Additional Testing Information` blank).

---

## Step 3: Ready-to-Paste Microsoft Store Listing Copy (`English (United States)`)

*(Trademark-clean copy—zero third-party competitor brand names.)*

### Description (Full Store Description)
```text
AxiomaTeX is an offline-first, open-source (GNU AGPL-3.0) LaTeX authoring studio for Windows that unifies connected mathematical notes, Beamer slide presentations, multi-file LaTeX manuscripts, PDF reading with typeset Annotation Notes, and a vector mathematical Figure Studio—powered by a real local PDFLaTeX & BibTeX engine plus per-note XeLaTeX (TL 2026), LuaLaTeX (TL 2026), and experimental TeXyoN live preview with zero external setup.

Purchasing the official AxiomaTeX edition on the Microsoft Store directly supports independent development by creator Juan Samuel A. Ordonio and provides Microsoft-signed security, one-click installation, and automatic Store updates. No separate TeX Live, MiKTeX, Python, or Java installation is needed. Everything required to write, preview, draw, and export publication-grade PDFs works out of the box on your computer with zero telemetry.

THREE DEDICATED WORKSPACE MODES
• Note Taking Mode: Write connected mathematical notes in Live, Source, or PDF view. Completed equations, theorem environments, and derivations typeset inline automatically while keeping exact editable LaTeX underneath. Connect concepts with [[wiki links]], granular ![[embeds]] (theorems, lemmas, definitions, headings, or custom excerpts), interactive Living Constellation Concept Maps, and PDF Annotation Notes.
• Beamer Mode: Build academic and technical presentations slide by slide with live frame tabs, 12 one-click Beamer themes, speaker notes, full-screen rehearsal mode, and instant slide-to-source navigation.
• Render Mode: Author complete multi-file LaTeX manuscripts with a collapsible, resizable project folder and file tree (\input, \include, .sty, .cls, .bib, .bst, and figure folders), automatic MAIN root document resolution, and fast single-pass convergence caching.

HIGH-SPEED MATHEMATICAL AUTHORING, MULTI-COMPILER ENGINE & FIGURE STUDIO
• Per-Note Compiler & Auto Compile Control: Default offline PDFLaTeX works immediately for every note; switch individual notes or Render documents to XeLaTeX (TL 2026) or LuaLaTeX (TL 2026) for Unicode/OpenType fonts and Lua scripting (via a one-time SHA-512-verified non-executable TeX Live 2026 data pack), or experimental TeXyoN for strictly offline near-instant live PDF preview as you type—with per-note Auto compile control.
• Built-In LaTeX Suite Snippets & Smart Pairing: Rapid automatic and Tab-triggered math hotkeys (mk, dm, //, Greek shortcuts, postfix accents, matrices, auto-subscripts, and mirrored tabstops), smart parenthesis/delimiter pairing, and current-note-scoped \eqref / \ref autocomplete.
• Strict Per-Note Preamble Isolation: Each note and presentation manages its own Packages and custom Commands (\newcommand, \newtheorem, \DeclareMathOperator) without cross-note macro collisions, plus reusable .sty style files across your vault.
• Integrated Figure Studio: Draw publication-ready 2D/3D geometric diagrams, 2D function/parametric/polar plots, physics symbols, freehand strokes, layers, and linked LaTeX math labels, edit any placed figure directly in place, slice geometry with rectangular/lasso cut-out tools, and export to cropped PDF, SVG, TikZ (.tex), or high-DPI PNG (96 to 350 DPI).
• Flexible Multi-Pane PDF & Image Workspace: Arrange up to 12 panes (up to 5 visible side-by-side or stacked simultaneously) including local PDFs (with persistent text highlights and portable annotated PDF export) and multi-format Open Image reference panes, tailored with Focus Mode, 6 built-in themes (Mauve default, Default 1, Default 2, Dark 1, Dark 2, Light), 4 Reading Presets, and 23 bundled scientific font families.
```

### Short Description (Up to 270 characters)
```text
Offline LaTeX studio for Windows combining connected math notes, Beamer slides, multi-file Render manuscripts, PDF annotations, and a vector Figure Studio—with built-in PDFLaTeX plus per-note XeLaTeX, LuaLaTeX, and experimental TeXyoN live preview.
```

### Key Features (Up to 20 bullets, 200 chars each — enter without manual bullet characters)
- Real local PDFLaTeX & BibTeX built in—plus per-note XeLaTeX (TL 2026), LuaLaTeX (TL 2026), and experimental TeXyoN near-instant live preview with zero external TeX installation
- Three unified workspaces: connected Note Taking, Beamer presentations, and multi-file Render manuscripts
- Live hybrid math editor that renders equations and theorems inline while keeping exact LaTeX source editable
- Built-in LaTeX Suite automatic & Tab-triggered math hotkeys, smart delimiter pairing, and scoped label completion
- Vector Figure Studio with LaTeX math labels, 2D function plotter, 2D/3D shapes, in-place figure editing, and 350 DPI / SVG / PDF / TikZ export
- Multi-file Render project tree supporting nested folders, \input / \include, .sty / .cls / .bib files, and MAIN root resolution
- Local PDF reader with persistent highlights, typeset Annotation Notes, and multi-format Open Image viewer panes
- 23 bundled scientific typefaces, Mauve & dark themes, Reading Presets, Focus Mode, and 100% local private storage

### Search Terms / Keywords (Up to 7 terms, max 30 chars each)
1. `LaTeX editor`
2. `PDFLaTeX`
3. `math notes`
4. `Beamer slides`
5. `scientific writing`
6. `typesetting`
7. `academic PDF`

---

## Step 4: Notes for Certification (`Submission options`)

Paste the following verbatim into **Submission options → Notes for certification**:

```text
AxiomaTeX is a standalone offline desktop LaTeX authoring application for Windows x64 built with Electron 44.2.0.

1. Original Author & Open-Source Ownership Verification (Policy 11.2):
   I (Juan Samuel A. Ordonio, Partner Center publisher display name: SertackerTex) am the sole original creator, copyright owner, and trademark owner of AxiomaTeX. The official open-source repository (GNU AGPL-3.0) is owned and published directly by me at https://github.com/axiomatex-legal/AxiomaTeX (matching this Partner Center account and jaordonioaxiomatex@gmail.com). This paid official Microsoft Store release funds ongoing development and provides Microsoft-signed automatic updates, while the AxiomaTeX and SertackerTex names and brand assets remain my exclusive trademarks (TRADEMARKS.md).

2. Justification for runFullTrust restricted capability:
   AxiomaTeX is an Electron desktop application packaged as MSIX/APPX, which requires the standard `runFullTrust` capability to run the local Electron/Node.js desktop runtime, manage user-selected local vault folders (.tex, .pdf, images, .sty/.bib project files) through native Windows file pickers, open exported files in the default viewer, and execute its local WebAssembly TeX compiler workers (default PDFLaTeX, XeLaTeX/LuaLaTeX BusyTeX, and experimental TeXyoN) offline. No additional restricted capabilities (such as broadFileSystemAccess) are requested.

3. Offline testing without accounts or external tools:
   - No sign-in, external account, or third-party TeX installation (such as TeX Live or MiKTeX) is required to test any core feature.
   - Launch the app to test all three workspace modes in the top header: Note Taking (Live / Source / PDF editing + Concept Map), Beamer (slide deck editing + PDF slide preview), and Render (multi-file LaTeX manuscript tree + PDF compilation).
   - Default PDFLaTeX/BibTeX and experimental TeXyoN run completely offline out of the box inside isolated WebAssembly Web Workers; optional XeLaTeX and LuaLaTeX (TL 2026) run offline inside an isolated WebAssembly Web Worker once their optional non-executable TeX Live 2026 data pack is cached.

4. Optional user-initiated network features (zero executables downloaded):
   - All WebAssembly compiler binaries (default PDFLaTeX, XeLaTeX/LuaLaTeX BusyTeX, and experimental TeXyoN) are bundled statically inside the signed MSIX package.
   - Optional CTAN TeX Live 2023 package downloads and the optional one-time TeX Live 2026 data pack for XeLaTeX/LuaLaTeX (`texlive-recommended.data`, fetched over HTTPS from `github.com`, `objects.githubusercontent.com`, and `release-assets.githubusercontent.com`) fetch strictly non-executable TeX data files (.sty, .cls, .tfm, .pfb, .fmt, etc.) verified locally against pinned SHA-512 checksums; zero binaries or scripts are ever downloaded or executed.
   - Optional HTTPS font import fetches only user-supplied .ttf/.otf files.
   - Optional Mathpix OCR requires the user's own API credentials and explicit per-image confirmation; no account or API key is needed to review or use the application.

5. Privacy, Licensing & Third-Party Compliance:
   - Zero telemetry, zero analytics, zero external purchase links inside the application.
   - Privacy Policy: https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY
   - Support: https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT (jaordonioaxiomatex@gmail.com)
   - Store License Terms (GNU AGPL-3.0 + Exclusive Trademarks): https://axiomatex-legal.github.io/axiomatex-legal/MICROSOFT-STORE-EULA
   - Official Source Repository & Corresponding Source (AGPL-3.0 §6(d)): https://github.com/axiomatex-legal/AxiomaTeX and https://github.com/axiomatex-legal/axiomatex-legal/releases
```

Once your Tax & Payout profile is verified, click **Submit for certification**. Certification typically completes within **24–72 hours**.
