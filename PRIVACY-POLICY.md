# AxiomaTeX Privacy Policy

**Last Updated:** December 2026  
**Author & Publisher:** Juan Samuel A. Ordonio (`SertackerTex`)  
**Privacy & Support Contact:** `jaordonioaxiomatex@gmail.com`  
**Official Privacy Policy URL:** https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY  
**Official Source Repository (GNU AGPL-3.0):** https://github.com/axiomatex-legal/AxiomaTeX  
**Applies To:** AxiomaTeX Desktop Application for Windows (official Microsoft Store MSIX/APPX builds, official direct installer builds, and builds compiled from the official source repository)

---

## 1. Summary

**AxiomaTeX does not collect, transmit, store, rent, or sell your personal data, notes, LaTeX documents, drawings, or PDFs.**

- **Zero Telemetry & Zero Analytics:** AxiomaTeX contains no analytics trackers, crash-reporting beacons, behavioral telemetry, or advertising frameworks.
- **100% Local Vault Storage:** All notes, Beamer presentations, Render documents, mathematical drawings, PDF highlights, Annotation Notes, search indexes, and backups are stored locally on your own computer in folders you control.
- **Local Offline Compilation:** PDFLaTeX, experimental TeXyoN, and (once its optional non-executable TeX Live 2026 data pack is cached) XeLaTeX and LuaLaTeX typesetting, BibTeX processing, PDF rendering, English dictionary lookup, and spellchecking execute locally on your device.

---

## 2. Information Stored Locally on Your Device

To operate as a desktop authoring workspace, AxiomaTeX stores application state locally under your Windows user profile and stores your vaults in folders you choose on disk:

- **Microsoft Store Edition (MSIX / APPX):** Windows runs Store packages inside the MSIX Virtual File System (VFS). Application profile data written to `%APPDATA%\Axiom Notes` is automatically stored inside your per-app local package directory (`%LOCALAPPDATA%\Packages\<PackageFamilyName>\LocalCache\Roaming\Axiom Notes`). Vault folders that you create or open in regular user directories (such as `Documents` or `Desktop`) are stored directly in those folders on disk.
- **Direct Windows Installer Edition:** Application profile data is stored under `%APPDATA%\Axiom Notes` (preserved for seamless upgrade compatibility).

Local data consists solely of:

1. **Vault Content:** Your `.tex` sources, attachments, drawings, project files (`.sty`, `.cls`, `.bib`, `.bst`), managed PDF copies, and revision history snapshots.
2. **Application Preferences:** Window layout, reading preset selections, appearance settings, personal spelling dictionary words, and expression clipboard entries.
3. **Cached Fonts, TeX Packages & Optional TeX Engine Data Packs:** Licensed `.ttf`/`.otf` fonts you import, compatible TeX Live 2023 packages downloaded at your request (`tex-packages`), and—if you explicitly opt into XeLaTeX or LuaLaTeX—the optional one-time SHA-512-verified non-executable TeX Live 2026 data pack (`<userData>/tex-engines/busytex/texlive-recommended.data`).
4. **Optional Third-Party API Credentials:** If you choose to configure your own Mathpix API Application ID and API Key for optional Image-to-LaTeX OCR and select "Remember credentials", AxiomaTeX encrypts those credentials locally using Windows Data Protection API (`safeStorage` OS encryption) when available, or holds them in memory for the current session only. Credentials are never written into vault files, notes, or portable JSON backups.

You can back up, move, inspect, or delete your local vault files and local application data at any time. Uninstalling the direct installer leaves your existing vaults and notes intact; for Microsoft Store MSIX installations, always export a portable JSON backup or keep your vaults in regular folders such as `Documents` before uninstalling, as Windows removes the isolated MSIX `LocalCache` package folder upon app removal.

---

## 3. Optional User-Initiated Network Connections

AxiomaTeX works offline out of the box and makes **no background network connections** on its own. Network requests occur **only** in the following three user-initiated situations:

### 3.1 On-Demand TeX Live Package & Data Pack Downloads
All WebAssembly compiler binaries (default PDFLaTeX, XeLaTeX/LuaLaTeX BusyTeX, and experimental TeXyoN with its 63-package offline pack) are bundled statically inside the installed application with zero background downloads. When a PDFLaTeX document requests a LaTeX package that is not in the bundled core set or your local package cache, AxiomaTeX queries and downloads compatible TeX Live 2023 archive packages over HTTPS from public CTAN / TeX Users Group historical mirrors (`ftp.tu-chemnitz.de`, `texlive.texjp.org`, `ftp.tug.org`, and `ftp.math.utah.edu`) and verifies package SHA-512 checksums locally. Likewise, if you explicitly opt into **XeLaTeX** or **LuaLaTeX** for a note and click **Download TeX Live 2026 pack**, AxiomaTeX downloads the pinned `texlive-recommended.data` non-executable TeX data pack over HTTPS from GitHub Releases (`github.com`, `objects.githubusercontent.com`, and `release-assets.githubusercontent.com`) and verifies its SHA-512 digest locally before caching it for offline use (experimental **TeXyoN** runs strictly offline with zero network downloads). Only standard HTTPS file requests for static TeX data files are sent; no executable scripts or binaries are downloaded or executed, and none of your note text or personal information is transmitted.

### 3.2 Direct HTTPS Font Import
If you explicitly paste an `https://` font URL into **Appearance → Fonts → Import font from URL**, AxiomaTeX downloads that specific `.ttf` or `.otf` font file directly from the URL you supplied.

### 3.3 Optional Image-to-LaTeX Recognition (Mathpix API)
AxiomaTeX includes an optional integration with the [Mathpix OCR API](https://mathpix.com/) (`api.mathpix.com`) for converting mathematical images into LaTeX:
- No Mathpix account or API key is bundled or enabled by default.
- Even after you enter your own Mathpix API credentials, **no image is ever sent automatically**.
- Every single image conversion requires you to explicitly click **Send image to Mathpix**. Only that single approved image and your API headers are sent over HTTPS directly to Mathpix, subject to Mathpix's own Privacy Policy and Terms of Service.

---

## 4. Storefront & Purchase Processing

When you purchase an official signed build of AxiomaTeX through an authorized platform—such as the **Microsoft Store** or an authorized direct storefront—billing, payment processing, tax calculation, and order receipts are handled directly by that platform under its respective privacy policy:

- **Microsoft Store:** Governed by the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement). Publisher does not receive your payment card numbers or personal billing details from Microsoft; Partner Center provides only aggregated sales/payout reporting and standard Store entitlement status.
- **Direct Official Storefronts:** Governed by the authorized checkout provider's privacy policy. Order contact details are used solely to deliver your download, receipt, product updates, and customer support responses.

---

## 5. Children's Privacy

AxiomaTeX is a general-audience scientific, academic, and professional authoring desktop application and does not knowingly collect personal information from anyone, including children under the age of 13.

---

## 6. Changes to This Privacy Policy

If future versions of AxiomaTeX introduce new optional online features, this Privacy Policy will be updated accordingly with a revised "Last Updated" date and published at https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY.

---

## 7. Contact

For privacy questions, data-protection inquiries, or customer support regarding AxiomaTeX, please contact:

- **Publisher:** Juan Samuel A. Ordonio
- **Email:** `jaordonioaxiomatex@gmail.com`
- **Support Page:** https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT
