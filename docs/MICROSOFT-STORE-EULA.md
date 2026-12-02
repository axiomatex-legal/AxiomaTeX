# AxiomaTeX License & Trademark Terms (Microsoft Store Edition — GNU AGPL-3.0)

**Effective Date:** December 2026  
**Software:** AxiomaTeX Desktop Application for Windows (Version 1.21.0 and Store updates)  
**Author, Publisher & Trademark Owner:** Juan Samuel A. Ordonio (`SertackerTex`)  
**Source Code License:** GNU Affero General Public License, Version 3.0 (`AGPL-3.0-only`)  
**Trademark & Brand Policy:** https://axiomatex-legal.github.io/axiomatex-legal/TRADEMARKS  
**Official Public Source Repository:** https://github.com/axiomatex-legal/AxiomaTeX  
**Support & Compliance Email:** `jaordonioaxiomatex@gmail.com`  
**Online Legal & Support Portal:** https://axiomatex-legal.github.io/axiomatex-legal  
**Copyright:** © 2026 Juan Samuel A. Ordonio.

---

## 1. Open-Source License (`GNU AGPL-3.0`) & Relationship to Microsoft Store Terms

**AxiomaTeX** is free and open-source software licensed under the **GNU Affero General Public License, version 3.0 (`AGPL-3.0-only`)**. The complete verbatim text of GNU AGPL-3.0 is installed alongside the application (`LICENSE.AxiomaTeX.txt`), viewable in-app under **Settings & export → About AxiomaTeX → Third-party notices**, and published at https://github.com/axiomatex-legal/AxiomaTeX/blob/main/LICENSE.

Your paid acquisition of the official **AxiomaTeX** package (`SertackerTex.AxiomaTeX`) through the **Microsoft Store** directly funds ongoing development and provides the official Microsoft-signed, auto-updating Windows Store build.

- **Microsoft Store Platform Terms:** Billing, taxes, refunds, Microsoft Store entitlements, and automatic Store package updates are governed by the **Microsoft Store Terms of Sale**, **Microsoft Store Usage Rules**, and **Microsoft Store Standard Application License Terms** strictly as applied to Microsoft's Store platform delivery and services.
- **Open-Source Precedence (`GNU AGPL-3.0`):** With respect to your rights to the software and its source code—including running, inspecting, modifying, compiling, and conveying source code under GNU AGPL-3.0—**GNU AGPL-3.0 governs and supersedes any conflicting restriction in the Microsoft Store Standard Application License Terms**. Nothing in these terms imposes any further restriction on your freedoms under GNU AGPL-3.0 beyond the expressly permitted additional terms under **GNU AGPL-3.0 Section 7(b)–(e)** set forth in Section 2 below.

---

## 2. Exclusive Trademarks & Brand Assets (`AGPL-3.0 §7(b)–(e)`)

While the source code of AxiomaTeX is licensed under `GNU AGPL-3.0`, **Juan Samuel A. Ordonio** retains exclusive trademark and visual brand ownership over **`AxiomaTeX`**, **`SertackerTex`**, **`Axiom Notes`**, the Mauve application icons and Store tiles (`desktop/icon.*`, `desktop/appx/*.png`), `SertackerTex.AxiomaTeX`, and official Store artwork, pursuant to **GNU AGPL-3.0 Section 7(b), 7(c), 7(d), and 7(e)** and https://axiomatex-legal.github.io/axiomatex-legal/TRADEMARKS:

- Nothing in GNU AGPL-3.0 grants any right or license under trademark law to use the **AxiomaTeX** or **SertackerTex** names, logos, icons, or Store identities.
- You may **not** distribute, upload, or sell modified or unmodified unofficial builds, installers, or Store listings using the **AxiomaTeX** or **SertackerTex** names, logos, icons, or package identities without prior written permission from Juan Samuel A. Ordonio.
- Anyone redistributing a fork or unofficial binary under GNU AGPL-3.0 must completely replace all AxiomaTeX/SertackerTex names, icons, logos, Store artwork, and package identifiers with their own distinct brand while retaining copyright notices, modification notices (`§5(a)`), Appropriate Legal Notices (`§5(d)`), and `GNU AGPL-3.0` compliance (`§5(c)`, `§6(d)`).

---

## 3. 100% Ownership of Your Documents, Figures, and Publications

You retain **100% ownership** and all intellectual property rights in all notes, LaTeX documents, Beamer slide decks, Render manuscripts, mathematical drawings, PDF annotations, and exported `.pdf`, `.tex`, `.svg`, `.png`, and `.json` files authored using AxiomaTeX. Neither GNU AGPL-3.0 nor the publisher claims any ownership or royalty interest in content you create.

---

## 4. Bundled Open-Source Components & Corresponding Source (`AGPL-3.0 §6(d)` & `GPL-2.0 §3`)

AxiomaTeX bundles compatible open-source compiler engines, fonts, dictionaries, and TeX packages, including:

- **SwiftLaTeX / pdfTeX WebAssembly Worker** (`AGPL-3.0-only`; pdfTeX `GPL-2.0-or-later`; BibTeX 0.99d; patched offline via `tools/patch-offline-worker.py` with `attachments.mjs`, `resources.mjs`, and `compile-state.mjs`);
- **TeXlyre BusyTeX (`XeLaTeX` & `LuaLaTeX`, TeX Live 2026) WebAssembly Worker** (`GNU AGPL-3.0`, based on `MIT` upstream BusyTeX by Vadim Kantorov, linking XeTeX `MIT/X11`, LuaHBTeX `GPL-2.0-or-later`, xdvipdfmx `GPL-2.0-or-later`, pplib `GPL-2.0-or-later`, xpdf `GPL-2.0/GPL-3.0`, bibtex8 `GPL-2.0-or-later`, Kpathsea `LGPL-2.1-or-later`, MetaPost `LGPL-3.0+`, potrace `GPL-2.0+`, HarfBuzz, FreeType, Graphite2 `MPL-2.0`, ICU, Fontconfig, Lua 5.3.6 `MIT`, Kepler `MIT`, libpng, zlib, Emscripten; optional user-initiated SHA-512-verified non-executable data pack `texlive-recommended.data` under `LPPL-1.3c` & TeX Live notices);
- **TeXyoN Experimental (`@texyon/wasm@0.2.1`) WebAssembly Worker** (TeXyoN `Copyright (c) 2026 Yendric`, Tectonic Project `Copyright (c) 2016-2026`, `fflate` `MIT`; compiled `texyon_wasm.wasm` linking **Artifex MuPDF** `GNU AGPL-3.0-or-later` with Noto & Charis SIL `OFL-1.1` fonts, URW Base35 `AGPL-3.0 + Font Exception`, libjpeg `IJG`, **dvipdfmx** `GPL-2.0-or-later`, **TECkit** `LGPL-2.1-or-later / CPL`, **Graphite2** `MPL-2.0`, HarfBuzz, FreeType, ICU, Fontconfig, libpng, zlib; distributed under `GNU AGPL-3.0-or-later` with 63 bundled TeX Live packages in `texyon-pack.tar.gz`);
- **URW Base35 Fonts** (`AGPL-3.0 with Font Exception`, https://github.com/ArtifexSoftware/urw-base35-fonts), **Latin Modern & TeX Gyre** (`GUST Font License`), **DejaVu** (`Bitstream Vera / DejaVu`), **LaTeX2e / LaTeX3 / Beamer / PGF / cm-super / BibTeX styles** (`LPPL-1.3c`), **XZ Decompression** (`MIT` / Public Domain), **Mozilla PDF.js** (`Apache-2.0`), **pdf-lib** (`MIT`), **Electron / Chromium** (`MIT` / `BSD`), and **Princeton WordNet 3.0 / SCOWL / nspell**.

Complete third-party notices and verbatim license texts are viewable in-app (**Settings & export → About AxiomaTeX → Third-party notices**) and at https://axiomatex-legal.github.io/axiomatex-legal/THIRD-PARTY-NOTICES.txt.

In compliance with **AGPL-3.0 Section 6(d)** and **GPL-2.0 Section 3**, complete machine-readable Corresponding Source for AxiomaTeX and all bundled compiler workers and fonts is available free of charge at:

- https://github.com/axiomatex-legal/AxiomaTeX (and https://github.com/axiomatex-legal/AxiomaTeX/releases)
- https://github.com/axiomatex-legal/axiomatex-legal/releases

For at least three (3) years from your acquisition of this version, you may also request Corresponding Source by emailing `jaordonioaxiomatex@gmail.com`.

---

## 5. Privacy, Support, Warranty Disclaimer & Governing Law

AxiomaTeX collects **zero telemetry, analytics, or advertising data**. Core editing, PDFLaTeX, experimental TeXyoN, and (once `texlive-recommended.data` is cached) XeLaTeX and LuaLaTeX run locally on your device. See https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY for full privacy details and https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT (`jaordonioaxiomatex@gmail.com`) for official support.

IN ACCORDANCE WITH **GNU AGPL-3.0 SECTIONS 15–17** AND TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE SOFTWARE IS PROVIDED **"AS IS"** WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED (INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TYPESET ACCURACY, AND NON-INFRINGEMENT), AND THE AUTHOR SHALL NOT BE LIABLE FOR ANY GENERAL, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES ARISING FROM USE OF THE SOFTWARE. Matters outside GNU AGPL-3.0 (including trademark protection) are governed by the laws of the **Republic of the Philippines**, subject to non-waivable consumer protection laws and mandatory Microsoft Store terms.
