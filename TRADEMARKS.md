# AxiomaTeX Trademark & Brand Guidelines

**Effective Date:** December 2026  
**Owner:** Juan Samuel A. Ordonio  
**Official Publisher Display Name:** `SertackerTex`  
**Official Source Repository:** https://github.com/axiomatex-legal/AxiomaTeX  
**Official Legal & Support Portal:** https://axiomatex-legal.github.io/axiomatex-legal  
**Trademark & Licensing Inquiries:** `jaordonioaxiomatex@gmail.com`

---

## 1. Purpose & Relationship to GNU AGPL-3.0

The source code of **AxiomaTeX** is free and open-source software licensed under the **GNU Affero General Public License, version 3.0 (`AGPL-3.0-only`)** (see [`LICENSE`](LICENSE)).

Under **GNU AGPL-3.0 Section 7**, the following additional non-permissive terms permitted by Section 7(b), 7(c), 7(d), and 7(e) apply to all original AxiomaTeX material authored by **Juan Samuel A. Ordonio**:

- **Section 7(b) — Legal Notices & Author Attribution:** Reasonable legal notices, copyright notices (`Copyright (c) 2026 Juan Samuel A. Ordonio`), and Appropriate Legal Notices displayed in the application interface and documentation must be preserved.
- **Section 7(c) — Origin Integrity:** Misrepresenting the origin of this software is prohibited; modified versions and unofficial builds must be clearly and reasonably marked as different from official AxiomaTeX releases.
- **Section 7(d) — Publicity Restriction:** The name of the author (**Juan Samuel A. Ordonio**) or publisher (**SertackerTex**) may not be used for advertising, marketing, or endorsement of third-party products without prior written permission.
- **Section 7(e) — No Trademark Grant:** Nothing in `LICENSE` (GNU AGPL-3.0) grants any right, license, or permission under trademark law to use any of the protected names, logos, icons, or trade dress listed below.

While you have full legal freedom under GNU AGPL-3.0 to inspect, modify, compile, and redistribute the **source code**, you may **not** use the **AxiomaTeX** or **SertackerTex** trademarks, logos, icons, or Store identities to distribute, publish, or sell unofficial builds or derivative works.

---

## 2. Protected Marks & Brand Assets

The following names, logos, identifiers, and brand assets (collectively, the **"AxiomaTeX Marks"**) are the exclusive property of **Juan Samuel A. Ordonio**, protected under applicable trademark and unfair-competition laws including **Philippines Republic Act No. 8293 (Intellectual Property Code of the Philippines)** and international trademark law:

1. **Word Marks & Trade Names:**
   - **`AxiomaTeX`**
   - **`SertackerTex`**
   - **`Axiom Notes`** (legacy product name)
   - Any confusingly similar variations, misspellings, or compound names implying official affiliation (such as *"AxiomaTeX Pro"*, *"AxiomaTeX Plus"*, *"AxiomaTeX Official"*, or *"SertackerTex Studio"*).
2. **Logos, Application Icons & Store Artwork** (also governed by [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt)):
   - `desktop/icon.ico`, `desktop/icon.png`, `desktop/icon.svg`
   - `app/src/main/assets/brand-icon.svg`, `app/src/main/assets/brand-icon.png` (shipped in-app topbar marks)
   - All Microsoft Store tile assets in `desktop/appx/` (`StoreLogo.png`, `Square44x44Logo.png`, `Square150x150Logo.png`, `Wide310x150Logo.png`, `LargeTile.png`)
   - Official Store promotional artwork, Box Art, Poster Art, and official marketing screenshots.
3. **Official Package & Platform Identities:**
   - Microsoft Store Package Identity Name: `SertackerTex.AxiomaTeX`
   - Microsoft Store Publisher Identity: `CN=BDBBBD65-3662-4546-80F4-EADFE878B50B`
   - Microsoft Store Publisher Display Name: `SertackerTex`
   - Desktop Application ID: `org.axiomnotes.app`
   - Windows NSIS Upgrade GUID: `79b3cda7-901e-5580-9e51-a30b0a0bf17c`

---

## 3. Prohibited Uses Without Prior Written Permission

Without explicit prior written authorization from **Juan Samuel A. Ordonio**, you may **not**:

1. **Distribute or Sell Unofficial Binaries Under the AxiomaTeX Brand:** Compile, package, upload, host, distribute, or sell any **modified or unmodified** executable, installer (`.exe`, `.msi`), Store package (`.appx`, `.msix`), portable archive, or web/cloud service using the **AxiomaTeX** or **SertackerTex** names, logos, icons, or Store identities—whether on the Microsoft Store, Steam, Apple App Store, Mac App Store, Google Play, Polar.sh, Gumroad, itch.io, GitHub Releases, or any other storefront or download site.
2. **Impersonate Official Releases or Imply Endorsement:** Publish listings, websites, domains, social-media accounts, or advertisements that could reasonably confuse users into believing an unofficial build, fork, plugin, or service is built, verified, endorsed, or supported by Juan Samuel A. Ordonio or SertackerTex.
3. **Reuse Official Brand Assets in Third-Party Products:** Include `desktop/icon.*`, `app/src/main/assets/brand-icon.*`, `desktop/appx/*`, or official Store artwork inside any redistributed third-party software package or listing.
4. **Register Conflicting Marks or Domains:** Register trademarks, company names, package IDs, or domain names incorporating `AxiomaTeX` or `SertackerTex`.

---

## 4. Mandatory Rebranding Checklist for Forks & Unofficial Builds

If you exercise your rights under **GNU AGPL-3.0** to build and redistribute a fork or unofficial version of the software, you **must** complete **every** item below before distributing binaries or publishing a store listing:

- [ ] **Change Product Name:** Replace `"productName": "AxiomaTeX"`, `"name": "axiomatex"`, window titles, shortcuts, and visible UI/About titles with your own completely distinct brand name that does not include *"AxiomaTeX"*, *"SertackerTex"*, or *"Axiom Notes"*.
- [ ] **Replace All Icons & Artwork:** Replace `desktop/icon.ico`, `desktop/icon.png`, `desktop/icon.svg`, `app/src/main/assets/brand-icon.svg`, `app/src/main/assets/brand-icon.png`, every PNG inside `desktop/appx/`, and all Store screenshots/artwork with your own original graphics.
- [ ] **Change All Package & Upgrade Identifiers:** Replace `build.appId` (`org.axiomnotes.app`), `build.nsis.guid` (`79b3cda7-901e-5580-9e51-a30b0a0bf17c`), `build.appx.identityName` (`SertackerTex.AxiomaTeX`), `build.appx.publisher`, `build.appx.publisherDisplayName` (`SertackerTex`), and `%APPDATA%\Axiom Notes` profile isolation paths so your fork never overwrites or collides with official AxiomaTeX installations.
- [ ] **Update Support & Privacy Contacts:** Replace `jaordonioaxiomatex@gmail.com` and `axiomatex-legal.github.io` with your own support contact and privacy policy so users know who operates your build.
- [ ] **Satisfy All GNU AGPL-3.0 Obligations:** Retain all existing copyright notices (`Copyright (c) 2026 Juan Samuel A. Ordonio`), prominently mark your modifications and dates (`AGPL-3.0 §5(a)`), license your entire work under `GNU AGPL-3.0` (`AGPL-3.0 §5(c)`), display Appropriate Legal Notices (`AGPL-3.0 §5(d)`), and provide complete Corresponding Source (`AGPL-3.0 §6(d)` and `§13` if hosted over a network).

---

## 5. Permitted Nominative Fair Use

You do **not** need special written permission for truthful, non-misleading descriptive references, including:

- Truthfully stating *"Based on AxiomaTeX"* or *"Forked from AxiomaTeX source code"* in documentation or about screens (provided your product's own primary name and icon are completely distinct and clearly do not imply official endorsement);
- Truthfully stating *"Compatible with AxiomaTeX vaults"* or *"Exports `.tex` files for AxiomaTeX"*;
- Referencing **AxiomaTeX** in academic papers, reviews, tutorials, blog posts, videos, or educational courses;
- Cloning or forking the official GitHub repository strictly for personal study, local private testing, or preparing pull requests to the official repository (see [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt)).

---

## 6. Enforcement & Reporting Infringement

Official, signed, supported releases of **AxiomaTeX** are distributed solely by **Juan Samuel A. Ordonio (`SertackerTex`)** through the **Microsoft Store** (`SertackerTex.AxiomaTeX`) and authorized official channels linked from https://github.com/axiomatex-legal/AxiomaTeX and https://axiomatex-legal.github.io/axiomatex-legal.

Unauthorized use of the AxiomaTeX Marks—including counterfeit or impersonating store listings—is subject to platform trademark takedown notices (including Microsoft Store Policy 11.2 intellectual property complaints) and legal enforcement.

To request written permission or report trademark misuse, email **`jaordonioaxiomatex@gmail.com`**.
