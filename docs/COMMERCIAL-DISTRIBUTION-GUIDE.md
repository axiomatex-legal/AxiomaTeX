# Distribution & Funding Guide: Microsoft Store, Polar.sh, Gumroad & Open-Source Releases (Path A — The Krita Model)

This guide explains how **Juan Samuel A. Ordonio (`SertackerTex`)** distributes and sells official signed builds of **AxiomaTeX 1.21.0** under **Path A (The Krita Model)**:

- **Source Code:** 100% open-source under **`GNU AGPL-3.0`** (`AGPL-3.0-only`, see [`LICENSE`](../LICENSE)) at `https://github.com/axiomatex-legal/AxiomaTeX`.
- **Trademarks & Brand Identity:** 100% exclusively owned by **Juan Samuel A. Ordonio** (`AxiomaTeX™`, `SertackerTex™`, `desktop/icon.*`, `desktop/appx/*`, `SertackerTex.AxiomaTeX`, Store artwork) governed by [`TRADEMARKS.md`](../TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](../BRANDING-LICENSE.txt) (`AGPL-3.0 §7(b)–(e)`) plus Philippines **IPOPHL Class 9** registration.
- **Solo Copyright Ownership:** Protected by the mandatory **Individual CLA** in [`CONTRIBUTING.md`](../CONTRIBUTING.md).
- **Paid Official Signed Builds:** Sold legally (explicitly permitted by **GNU AGPL-3.0 Section 4**) on the **Microsoft Store** (primary) and optional direct storefronts (**Polar.sh** / **Gumroad**) to fund ongoing AxiomaTeX development while giving users instant 1-click installation, Microsoft code signing with zero SmartScreen warnings, and automatic Store updates.

> **Step-by-Step Publishing Walkthrough:** For a complete click-by-click guide covering GitHub, IPOPHL Class 9 trademark filing, and every Microsoft Partner Center screen, see [`docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md`](PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md).

---

## 1. Two-Repository GitHub Architecture

1. **Public Source Repository (`https://github.com/axiomatex-legal/AxiomaTeX`):**
   - Hosts the complete `GNU AGPL-3.0` source tree (`app/`, `desktop/`, `docs/`, `tests/`, `third-party/`, `tools/`), pure verbatim `LICENSE` (so GitHub automatically shows the green **`AGPL-3.0 license`** badge), `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, `CONTRIBUTING.md`, `EULA.md`, `PRIVACY-POLICY.md`, `SUPPORT.md`, and `.gitignore` (excluding internal workspace files, `node_modules/`, and `dist/`).
   - Hosts GitHub Release `v1.21.0` containing complete **AGPL-3.0 §6(d) & GPL-2.0 §3** Corresponding Source archives (`AxiomaTeX-ThirdParty-TeX-Worker-Sources-1.21.0.zip` plus pinned upstream source tarballs for BusyTeX, TeXyoN/MuPDF, and URW Base35).
   - **Keep Paid Signed Binaries Off Public Free Releases:** Do **not** attach the paid Microsoft Store `.appx` or paid direct `.exe` installer to public free GitHub Releases—route binary downloads cleanly through the **Microsoft Store** (`SertackerTex.AxiomaTeX`) and authorized direct storefronts (the exact Krita / Ardour distribution pattern).
2. **Public Legal & GitHub Pages Portal (`https://github.com/axiomatex-legal/axiomatex-legal`):**
   - Powers live HTTPS endpoints at `https://axiomatex-legal.github.io/axiomatex-legal/`:
     - `/PRIVACY-POLICY`, `/SUPPORT`, `/MICROSOFT-STORE-EULA`, `/TRADEMARKS`, `/THIRD-PARTY-NOTICES.txt`, and `/LICENSE`.
   - Mirrors the `v1.21.0` AGPL-3.0 §6(d) compliance release assets at `https://github.com/axiomatex-legal/axiomatex-legal/releases` so every legacy and in-app link resolves cleanly.

---

## 2. Primary Storefront: Microsoft Store (`SertackerTex.AxiomaTeX`)

- **Why Primary:** Microsoft handles global VAT/sales tax remittance, 240+ local currency price tiers, free Microsoft Store code signing (zero Windows SmartScreen warnings!), automatic background updates, and **Policy 11.2 intellectual-property takedown protection** against unauthorized brand clones.
- **Recommended Launch Pricing:** **`$19.99 USD`** one-time purchase (auto-localized globally; funds ongoing development).
- See [`docs/MICROSOFT-STORE-SUBMISSION-GUIDE.md`](MICROSOFT-STORE-SUBMISSION-GUIDE.md) and [`docs/PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md`](PATH-A-GITHUB-AND-MICROSOFT-STORE-GUIDE.md) for every Partner Center step.

---

## 3. Optional Direct Storefronts Outside Microsoft Store (Polar.sh & Gumroad)

> **Platform Update:** Lemon Squeezy is sunsetting payment processing in March 2027. For direct Windows installer sales outside the Microsoft Store (with Philippines payout support), use **Polar.sh** or **Gumroad**:

1. **Polar.sh (Recommended Direct Merchant of Record for Open-Source Apps):**
   - Built specifically for open-source developers (native GitHub integration, Merchant of Record handling global VAT/sales tax automatically, ~4% + $0.40 fee, Philippines payout via Stripe Connect Express).
   - Upload `AxiomaTeX-Windows-Installer-1.21.0.zip` (and optionally `AxiomaTeX-Windows-Portable-1.21.0.zip`) as paid supporter/official-build downloads.
2. **Gumroad (Alternative Direct Storefront):**
   - Merchant of Record with direct Philippines bank payouts (10% + $0.50 fee).
   - Upload `AxiomaTeX-Windows-Installer-1.21.0.zip` and `AxiomaTeX-Windows-Portable-1.21.0.zip` as customer deliverables (never upload `AxiomaTeX-Source-1.21.0.zip` as a paid-only secret—full source is already public under `GNU AGPL-3.0` on GitHub!).

---

## 4. Eliminating Windows SmartScreen Warnings on Direct `.exe` Downloads

- **Microsoft Store (`AxiomaTeX-1.21.0-x64.appx`):** Signed **automatically and for free** by Microsoft upon Store certification—zero SmartScreen prompts!
- **Direct Standalone `.exe` (`AxiomaTeX-Setup-1.21.0-x64.exe` via Polar.sh / Gumroad):**
  - Out of the box, `package.json` sets `"signExecutable": false` so anyone can build locally without a hardware token.
  - Before high-volume direct `.exe` sales outside the Microsoft Store, sign `AxiomaTeX.exe`, `Uninstall AxiomaTeX.exe`, and `AxiomaTeX-Setup-1.21.0-x64.exe` using **Microsoft Azure Trusted Signing** (~$9.99/month, immediate Windows SmartScreen reputation) or an **OV/EV Authenticode Code Signing Certificate** with `signtool.exe`:
    ```powershell
    signtool sign /fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 <path-to-exe>
    ```
  - After signing `AxiomaTeX-Setup-1.21.0-x64.exe`, regenerate `SHA256SUMS.txt`:
    ```powershell
    (Get-FileHash .\AxiomaTeX-Setup-1.21.0-x64.exe -Algorithm SHA256).Hash.ToLower() + "  AxiomaTeX-Setup-1.21.0-x64.exe" | Set-Content -NoNewline .\SHA256SUMS.txt
    ```

---

## 5. Complete Open-Source & Copyleft Compliance (`GNU AGPL-3.0 §6(d)` & `GPL-2.0 §3`)

By licensing **AxiomaTeX** itself under **`GNU AGPL-3.0`** (`AGPL-3.0-only`), **every single bundled compiler engine and library** is 100% license-compatible without requiring a separate commercial MuPDF license or relying on an untested proprietary/worker aggregate boundary:

- **Default `PDFLaTeX`:** `SwiftLaTeX` (`AGPL-3.0-only`) + `pdfTeX` (`GPL-2.0-or-later`) + `BibTeX 0.99d`, patched offline via `tools/patch-offline-worker.py` with inlined helpers `attachments.mjs`, `resources.mjs`, and `compile-state.mjs`.
- **Optional `XeLaTeX` & `LuaLaTeX` (TL 2026):** `TeXlyre BusyTeX` (`GNU AGPL-3.0`, based on `MIT` BusyTeX by Vadim Kantorov, linking `XeTeX` `MIT/X11`, `LuaHBTeX` `GPL-2.0-or-later`, `xdvipdfmx` `GPL-2.0-or-later`, `pplib` `GPL-2.0-or-later`, `xpdf` `GPL-2.0/3.0`, `Kpathsea` `LGPL-2.1-or-later`, `Graphite2` `MPL-2.0`, `FreeType`, `HarfBuzz`, `ICU`, `Lua 5.3.6`, `Kepler`, etc.) + optional SHA-512-verified non-executable `texlive-recommended.data` (`LPPL-1.3c` & TeX Live notices).
- **Offline Experimental `TeXyoN` (`@texyon/wasm@0.2.1`):** `TeXyoN` / `Tectonic` / `fflate` (`MIT` source) compiled to `texyon_wasm.wasm` linking **Artifex MuPDF** (`GNU AGPL-3.0-or-later`), **dvipdfmx** (`GPL-2.0-or-later`), **TECkit** (`LGPL-2.1-or-later`), and **Graphite2** (`MPL-2.0`), distributed cleanly under `GNU AGPL-3.0-or-later` alongside 63 bundled TeX Live packages in `texyon-pack.tar.gz`.
- **Fonts, PDF & Runtime Licenses Packaged In-App:**
  - `LICENSE.AxiomaTeX.txt` (verbatim `GNU AGPL-3.0`), `TRADEMARKS.AxiomaTeX.txt`, `THIRD-PARTY-NOTICES.txt`, `LICENSE.electron.txt`, `LICENSES.chromium.html`;
  - `app/src/main/assets/fonts/licenses/tex-gyre/doc/fonts/tex-gyre/GUST-FONT-LICENSE.txt`, `app/src/main/assets/fonts/licenses/URW-Base35-LICENSE.txt`, `app/src/main/assets/fonts/licenses/DejaVu-LICENSE.txt`, `app/src/main/assets/fonts/licenses/Latin-Modern-LICENSE.txt`;
  - `desktop/vendor/XZ-LICENSE.txt`, `desktop/vendor/xz-decompress-provenance.json`, `desktop/vendor/TEX-PACKAGES-NOTICE.txt`, `app/src/main/assets/language/licenses/`, and `app/src/main/assets/beamer/licenses/`.
- **Self-Hosted Corresponding Source Mirror (`AGPL-3.0 §6(d)` & `GPL-2.0 §3`):**
  - Complete AxiomaTeX source tree at `https://github.com/axiomatex-legal/AxiomaTeX`, PLUS `AxiomaTeX-ThirdParty-TeX-Worker-Sources-1.21.0.zip` and exact pinned upstream source tarballs (BusyTeX, TeXyoN + pinned Artifex MuPDF, URW Base35) published at `https://github.com/axiomatex-legal/AxiomaTeX/releases` and mirrored at `https://github.com/axiomatex-legal/axiomatex-legal/releases`.
- **Path A Legal Posture Resolution (Artifex MuPDF & Trademark Protection):**
  - Adopting **Path A (`GNU AGPL-3.0` + Exclusive Trademark via `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, and IPOPHL Class 9 + Solo-Ownership CLA via `CONTRIBUTING.md`)** resolves the Artifex MuPDF (`AGPL-3.0-or-later`) copyleft gate cleanly while keeping all four built-in compiler engines (`PDFLaTeX`, `XeLaTeX`, `LuaLaTeX`, `TeXyoN`) intact. You may still optionally ask a Philippines IP attorney to review your IPOPHL trademark application and `TRADEMARKS.md`.

---

## 6. Overview of Release Deliverables

| Deliverable | Contents | Intended Channel |
| --- | --- | --- |
| `AxiomaTeX-1.21.0-x64.appx` | Official Microsoft Store MSIX/APPX package (`SertackerTex.AxiomaTeX`, 3 legal sidecars, 5 Mauve tiles) | **Microsoft Partner Center** (Paid Official Store App) |
| `AxiomaTeX-Windows-Installer-1.21.0.zip` | `AxiomaTeX-Setup-1.21.0-x64.exe`, `SHA256SUMS.txt`, `READ-ME-FIRST.txt`, `LICENSE`, `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, `EULA.md`, `PRIVACY-POLICY.md`, `SUPPORT.md`, user guides | **Direct Storefronts** (Polar.sh / Gumroad) |
| `AxiomaTeX-Windows-Portable-1.21.0.zip` | Ready-to-run Windows x64 folder + `LICENSE`, `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, and guides | **Direct Storefronts** (Portable convenience build) |
| `AxiomaTeX-Source-1.21.0.zip` + Public Repo | Complete `GNU AGPL-3.0` source, tests, `third-party/`, build scripts, and guides | **Public GitHub (`axiomatex-legal/AxiomaTeX`)** |
| `AxiomaTeX-ThirdParty-TeX-Worker-Sources-1.21.0.zip` + Upstream Tarballs | Complete worker wrappers, patches, provenance, and pinned upstream source mirrors (`AGPL-3.0 §6(d)`) | **Public GitHub Releases** (`AxiomaTeX/releases` & `axiomatex-legal/releases`) |
