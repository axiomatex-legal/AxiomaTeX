# AxiomaTeX Software License, Trademark & Distribution Terms

**Effective Date:** December 2026  
**Software:** AxiomaTeX Desktop Application (Version 1.21.2 and official updates)  
**Copyright & Trademark Owner:** Juan Samuel A. Ordonio (`SertackerTex`)  
**Source Code License:** GNU Affero General Public License, Version 3.0 (`AGPL-3.0-only`) — see [`LICENSE`](LICENSE)  
**Trademark & Brand Policy:** [`TRADEMARKS.md`](TRADEMARKS.md) & [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt)  
**Official Public Source Repository:** https://github.com/axiomatex-legal/AxiomaTeX  
**Support & Compliance Email:** `jaordonioaxiomatex@gmail.com`  
**Online Legal & Support Portal:** https://axiomatex-legal.github.io/axiomatex-legal  
**Copyright:** © 2026 Juan Samuel A. Ordonio.

---

## 1. Open-Source Software License (`GNU AGPL-3.0`)

**AxiomaTeX** is free and open-source software licensed under the **GNU Affero General Public License, version 3.0 (`AGPL-3.0-only`)**. The complete verbatim text of GNU AGPL-3.0 is provided in [`LICENSE`](LICENSE) (installed beside the application as `LICENSE.AxiomaTeX.txt`) and inside the in-app **Settings & export → About AxiomaTeX → Third-party notices** dialog.

Under GNU AGPL-3.0, you have the freedom to run, study, inspect, modify, compile, and convey the source code of AxiomaTeX for personal, academic, scientific, or commercial use—subject to all GNU AGPL-3.0 copyleft obligations, including preserving copyright notices, prominently marking modifications (`§5(a)`), licensing derivative works under `GNU AGPL-3.0` (`§5(c)`), preserving Appropriate Legal Notices (`§5(d)`), making complete Corresponding Source available (`§6(d)`), and providing Corresponding Source to remote network users if modified (`§13`).

Nothing in this document imposes any further restriction on your rights to the source code beyond the terms of **GNU AGPL-3.0** and the expressly permitted additional terms under **GNU AGPL-3.0 Section 7(b)–(e)** set forth in Section 2 below and in [`TRADEMARKS.md`](TRADEMARKS.md).

---

## 2. Exclusive Trademarks & Brand Assets (`AGPL-3.0 §7(b)–(e)`)

While the **source code** is licensed under `GNU AGPL-3.0`, **Juan Samuel A. Ordonio** retains exclusive ownership of all trademarks, trade names, logos, icons, and official visual brand assets—including **`AxiomaTeX`**, **`SertackerTex`**, **`Axiom Notes`**, `desktop/icon.*`, `desktop/appx/*.png`, official Microsoft Store artwork, `SertackerTex.AxiomaTeX`, `org.axiomnotes.app`, and NSIS GUID `79b3cda7-901e-5580-9e51-a30b0a0bf17c` (governed by [`TRADEMARKS.md`](TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt), pursuant to **GNU AGPL-3.0 Section 7(b), 7(c), 7(d), and 7(e)**).

- **No Trademark License:** You may **not** distribute, upload, or sell modified or unmodified unofficial builds, installers, or Store listings using the **AxiomaTeX** or **SertackerTex** names, icons, logos, or package identities without prior written permission from Juan Samuel A. Ordonio.
- **Rebranding Required for Forks:** Anyone redistributing a fork or unofficial binary under GNU AGPL-3.0 must completely replace the application name, icons, logos, Store artwork, and package identifiers with their own distinct brand as detailed in [`TRADEMARKS.md`](TRADEMARKS.md).

---

## 3. Official Paid Signed Builds (Microsoft Store & Authorized Direct Storefronts)

As expressly permitted by **GNU AGPL-3.0 Section 4**, official signed and verified binaries of **AxiomaTeX** are offered for purchase by **Juan Samuel A. Ordonio (`SertackerTex`)** through the **Microsoft Store**, **Polar.sh**, **Gumroad**, and authorized official links on **GitHub Releases**:

1. **Microsoft Store Purchases (`SertackerTex.AxiomaTeX`):** Your purchase funds ongoing development and provides the official Microsoft-signed, auto-updating Windows Store package with zero SmartScreen prompts. See [`docs/MICROSOFT-STORE-EULA.md`](docs/MICROSOFT-STORE-EULA.md) (live at https://axiomatex-legal.github.io/axiomatex-legal/MICROSOFT-STORE-EULA) for Store-specific terms harmonizing GNU AGPL-3.0 with the Microsoft Store Standard Application License Terms.
2. **Direct Storefront Purchases (Polar.sh, Gumroad & Authorized Direct Channels):** Your purchase funds ongoing development and delivers the official signed/verified standalone Windows installer (`AxiomaTeX-Setup-1.21.0-x64.exe`), SHA-256 verification sums, and direct publisher support. Payments, taxes, and refunds are handled by the authorized storefront where you purchased your copy.
3. **Zero Restriction on AGPL-3.0 Freedoms:** Purchasing an official build never limits or diminishes your rights under GNU AGPL-3.0 to inspect, modify, or build from the public source repository at https://github.com/axiomatex-legal/AxiomaTeX.

---

## 4. 100% Ownership of Your Notes, Figures, and Publications

You retain **100% ownership** and all intellectual property rights in all notes, LaTeX documents, Beamer slide decks, Render manuscripts, mathematical figures, PDF annotations, and exported `.pdf`, `.tex`, `.svg`, `.png`, and `.json` files that you create or edit using AxiomaTeX. Neither GNU AGPL-3.0 nor the publisher claims any ownership, copyleft, or royalty interest in content you author.

---

## 5. Third-Party Open-Source Components & Corresponding Source (`AGPL-3.0 §6(d)` & `GPL-2.0 §3`)

AxiomaTeX bundles and interoperates with open-source compiler engines, fonts, dictionaries, and TeX Live packages—all fully compatible with `GNU AGPL-3.0`—including:

- **SwiftLaTeX / pdfTeX WebAssembly Worker** (`AGPL-3.0-only`; pdfTeX under `GPL-2.0-or-later`; BibTeX 0.99d; patched offline via `tools/patch-offline-worker.py` with inlined worker helper modules `attachments.mjs`, `resources.mjs`, and `compile-state.mjs`);
- **TeXlyre BusyTeX (`XeLaTeX` & `LuaLaTeX`, TeX Live 2026) WebAssembly Worker** (`GNU AGPL-3.0`, based on `MIT`-licensed upstream BusyTeX by Vadim Kantorov, statically linking TeX Live 2026 engines and libraries including XeTeX `MIT/X11`, LuaHBTeX `GPL-2.0-or-later`, xdvipdfmx `GPL-2.0-or-later`, pplib `GPL-2.0-or-later`, xpdf `GPL-2.0/GPL-3.0`, bibtex8 `GPL-2.0-or-later`, Kpathsea `LGPL-2.1-or-later`, MetaPost `LGPL-3.0+`, potrace `GPL-2.0+`, HarfBuzz `Old MIT`, FreeType `FTL`, Graphite2 `MPL-2.0`, ICU `Unicode v3`, Fontconfig `MIT`, Lua 5.3.6 `MIT`, Kepler Project `MIT`, libpng, zlib, and Emscripten; wrapped by `axiom-busytex-worker.js` with an optional user-initiated SHA-512-verified non-executable TeX Live 2026 data pack `texlive-recommended.data` retaining individual `LPPL-1.3c` and TeX Live notices);
- **TeXyoN Experimental (`@texyon/wasm@0.2.1`) WebAssembly Worker** (TeXyoN `Copyright (c) 2026 Yendric`, Tectonic Project `Copyright (c) 2016-2026`, and `fflate` `Copyright (c) 2023 Arjun Barrett` under `MIT License`; compiled `texyon_wasm.wasm` linking **Artifex MuPDF** `GNU AGPL-3.0-or-later` with embedded Google Noto and Charis SIL `SIL OFL-1.1` fonts, URW Base35 `AGPL-3.0 + Font Exception`, and libjpeg `IJG`, plus **dvipdfmx** `GNU GPL-2.0-or-later`, **TECkit** `GNU LGPL-2.1-or-later / CPL`, **Graphite2** `MPL-2.0`, HarfBuzz, FreeType, ICU, Fontconfig, libpng, and zlib, distributed under `GNU AGPL-3.0-or-later` alongside 63 bundled TeX Live packages in `texyon-pack.tar.gz`);
- **LaTeX2e, LaTeX3, Beamer, PGF, cm-super, BibTeX styles (`natbib`, `plain`, `unsrt`, `alpha`, `abbrv`, `apalike`), and TeX Live Packages** (`LPPL-1.3c`, `GPL-2.0-or-later`, and individual package notices);
- **Bundled Typefaces** (Latin Modern and TeX Gyre under `GUST Font License` / `LPPL-1.3c`; **URW Base35** under `AGPL-3.0 with Font Exception`, upstream source https://github.com/ArtifexSoftware/urw-base35-fonts; DejaVu under `Bitstream Vera / DejaVu` license);
- **XZ Decompression Runtime** (`xz-decompress 0.2.3`, `xzwasm`, `walloc` under `MIT`; `xz-embedded` in the Public Domain);
- **Mozilla PDF.js** (`Apache-2.0`), **pdf-lib** (`MIT`), **Electron / Chromium** (`MIT` / `BSD`), and **Princeton WordNet 3.0 / SCOWL / nspell** (`WordNet` / `MIT` / `BSD`).

Complete third-party attributions and verbatim license texts are viewable inside AxiomaTeX under **Settings & export → About AxiomaTeX → Third-party notices**, installed beside the application as `THIRD-PARTY-NOTICES.txt`, and hosted online at https://axiomatex-legal.github.io/axiomatex-legal/THIRD-PARTY-NOTICES.txt.

In full compliance with **AGPL-3.0 Section 6(d)** and **GPL-2.0 Section 3**, the complete machine-readable Corresponding Source for **all of AxiomaTeX** and for the bundled SwiftLaTeX, TeXlyre BusyTeX, TeXyoN/MuPDF/dvipdfmx/TECkit, and URW Base35 components is available free of charge at:

- **Complete AxiomaTeX Source Repository & Releases:** https://github.com/axiomatex-legal/AxiomaTeX and https://github.com/axiomatex-legal/AxiomaTeX/releases
- **Third-Party Compliance Mirror Archive:** https://github.com/axiomatex-legal/axiomatex-legal/releases

Alternatively, for at least three (3) years from your receipt of this version, you may request a copy of the complete Corresponding Source by emailing `jaordonioaxiomatex@gmail.com`.

---

## 6. Privacy & Offline Operation

AxiomaTeX is an offline-first desktop application with **zero telemetry, zero analytics, and zero advertising SDKs**. Core editing, PDFLaTeX, experimental TeXyoN, and (once its optional non-executable TeX Live 2026 data pack `texlive-recommended.data` is cached) XeLaTeX and LuaLaTeX execute locally on your device. Optional user-initiated network features (CTAN TeX Live 2023 package downloads, the optional one-time SHA-512-verified non-executable TeX Live 2026 data pack `texlive-recommended.data`, direct HTTPS font URL imports, and opt-in Mathpix OCR using your own credentials) are detailed in [`PRIVACY-POLICY.md`](PRIVACY-POLICY.md) and at https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY.

---

## 7. Disclaimer of Warranties, Limitation of Liability & Governing Law

In accordance with **GNU AGPL-3.0 Sections 15, 16, and 17** and to the maximum extent permitted by applicable law:

- **NO WARRANTY:** THE SOFTWARE IS PROVIDED **"AS IS"** WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESSED OR IMPLIED, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY OF TYPESET OUTPUT, AND NON-INFRINGEMENT. YOU ARE RESPONSIBLE FOR VERIFYING YOUR TYPESET DOCUMENTS AND MAINTAINING BACKUPS OF YOUR VAULTS.
- **LIMITATION OF LIABILITY:** IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW OR AGREED TO IN WRITING WILL THE COPYRIGHT HOLDER OR ANY OTHER PARTY WHO MODIFIES AND/OR CONVEYS THE PROGRAM BE LIABLE TO YOU FOR DAMAGES, INCLUDING ANY GENERAL, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES ARISING OUT OF THE USE OR INABILITY TO USE THE PROGRAM (INCLUDING LOSS OF DATA OR NOTES).
- **GOVERNING LAW:** Matters outside the statutory scope of GNU AGPL-3.0—including trademark protection (`TRADEMARKS.md`) and direct storefront transactions—are governed by the laws of the **Republic of the Philippines**, without regard to conflict-of-laws principles, except to the extent mandatory consumer protection laws of your jurisdiction apply and cannot be waived.
