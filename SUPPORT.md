# AxiomaTeX Customer Support & Operations Guide

**Product:** AxiomaTeX 1.21.2 (Official Windows x64 Build — GNU AGPL-3.0)  
**Author & Publisher:** Juan Samuel A. Ordonio (`SertackerTex`)  
**Official Public Source Repository:** https://github.com/axiomatex-legal/AxiomaTeX  
**Trademark Policy:** https://axiomatex-legal.github.io/axiomatex-legal/TRADEMARKS  
**Support Email:** `jaordonioaxiomatex@gmail.com`  
**Online Support Portal:** https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT  
**Privacy Policy:** https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY

---

## 1. System Requirements

| Requirement | Specification |
| --- | --- |
| **Operating System** | Windows 10 (64-bit x64) or Windows 11 (64-bit x64) |
| **Processor** | 64-bit x86_64 (Intel or AMD, or Windows on ARM with x64 emulation) |
| **Memory (RAM)** | 4 GB minimum (8 GB or more recommended for multi-pane PDF/Beamer workflows) |
| **Disk Space** | ~650 MB installed application footprint + space for local vaults, cached CTAN packages, and an optional one-time ~192 MiB (~201 MB) TeX Live 2026 data pack if you enable XeLaTeX or LuaLaTeX |
| **External Software** | **None required** — PDFLaTeX, BibTeX, bundled XeLaTeX/LuaLaTeX (BusyTeX) and experimental TeXyoN WebAssembly engines, PDF.js, dictionaries, and 23 font families are built in |
| **Internet Connection** | **Not required** for core editing, default PDFLaTeX, strictly offline experimental TeXyoN, Beamer, Render, or Figure Studio; needed only for optional extra CTAN TeX Live 2023 package downloads, the optional one-time SHA-512-verified TeX Live 2026 data pack download for XeLaTeX/LuaLaTeX, HTTPS font URL imports, or opt-in Mathpix OCR |

---

## 2. Installation, Updating & Storage Behavior

### Microsoft Store Edition (MSIX / APPX)
1. Open the **Microsoft Store** app on Windows 10 or Windows 11 while signed into the Microsoft account used to purchase **AxiomaTeX**.
2. Click **Install** (or **Update**). Packages are automatically signed by Microsoft Store and updates are delivered through the Store.
3. **Local Vault Storage Note (MSIX Sandbox):** Because Microsoft Store apps run inside Windows' MSIX Virtual File System (VFS), app preferences and default profile data live in your per-app MSIX `LocalCache\Roaming\Axiom Notes` folder, while any vault folder you create or open in normal user locations (such as `Documents`) is stored directly on disk.
   - **Switching from the standalone `.exe` installer to Microsoft Store?** Click **Your vaults → Open a folder** and choose your existing vault folder on disk (or restore a portable `.json` backup via **Settings & export → Import notes**).
   - **Before uninstalling the Microsoft Store edition:** Keep vaults in regular user folders (such as `Documents`) and export a portable backup via **Settings & export → Back up all notes**, because Windows clears an MSIX app's private `LocalCache` directory upon uninstall.

### Direct Windows Installer (`AxiomaTeX-Setup-1.21.2-x64.exe`)
1. Extract `AxiomaTeX-Windows-Installer-1.21.2.zip` to a local folder.
2. Close any running AxiomaTeX window.
3. Run `AxiomaTeX-Setup-1.21.2-x64.exe` under your regular Windows user account (no administrator elevation required).
4. Optional integrity check in PowerShell before installing:
   ```powershell
   Get-FileHash .\AxiomaTeX-Setup-1.21.2-x64.exe -Algorithm SHA256
   ```
   Compare the output hash against `SHA256SUMS.txt` included in the installer archive.

### Updating Existing Installations & Data Safety
- Upgrading from an earlier version within the same installation type preserves existing vaults, notes, Beamer presentations, Render projects, custom `.sty` files, imported fonts, and cached TeX packages.
- Uninstalling the standalone `.exe` installer intentionally **retains** your user data and vaults on disk.
- We strongly recommend clicking **Settings & export → Back up all notes** periodically to save a portable `.json` vault backup to an external drive or backup folder.

---

## 3. Frequently Resolved Questions

### Q1: How do packages and custom commands work across notes?
Each note, Annotation Note, and Beamer presentation keeps its own isolated **Packages** list and **Commands** (`\newcommand`, `\renewcommand`, `\newtheorem`, `\DeclareMathOperator`) preamble. Packages or macros added in one note never leak into or break other notes. To reuse a collection of macros or packages across multiple notes or Render documents in a vault, place them in a `.sty` file via **+ Style (.sty)** or **Project files** and load `\usepackage{yourstyle}` in the notes that need it.

### Q2: How do multi-file projects work in Render mode?
Switch to **Render** mode and open **Source** or **Live** view to use the collapsible, resizable **Project files** sidebar on the left (`Ctrl+\` toggles collapse):
- Create folders, `.tex` subfiles, `.sty` styles, `.bib` bibliographies, and upload figures (`figures/...` or `attachments/...`).
- Reference subfiles from your root `.tex` file using `\input{folder/section}` or `\include{folder/chapter}`.
- When you select a subfile (without `\documentclass`) in the file tree, AxiomaTeX edits that subfile while automatically compiling the parent **MAIN** root document in the PDF preview.

### Q3: A LaTeX package is missing when offline. How do I install it?
Connect to the internet and compile the PDFLaTeX note or document once. AxiomaTeX automatically downloads compatible TeX Live 2023 packages and their dependencies from the verified historical CTAN archive (verifying SHA-512 checksums locally, without downloading or running any executables) and caches them permanently for offline use. For packages requiring Unicode/OpenType fonts (`fontspec`, `unicode-math`, `polyglossia`) or Lua scripting (`\directlua`, `luacode`), switch that individual note or Render document to **XeLaTeX (TL 2026)** or **LuaLaTeX (TL 2026)** via **LaTeX ▾ → Compiler** (see Q5 below). Packages requiring external `--shell-escape` binaries (such as `minted`, `pythontex`, or `sagetex`) remain disabled for security across all sandboxed engines.

### Q4: Windows SmartScreen shows "Windows protected your PC" on a direct `.exe` download.
Microsoft Store MSIX builds are signed directly by Microsoft Store certification with zero SmartScreen warnings. For standalone `.exe` builds downloaded directly prior to Authenticode signing, verify the SHA-256 hash against `SHA256SUMS.txt`, then click **More info → Run anyway**.

### Q5: How do I switch compilers (XeLaTeX, LuaLaTeX, TeXyoN) or turn off Auto compile?
Open **LaTeX ▾ → Compiler** in **Note Taking** or **Render** mode to select the compiler strictly for the active note (or Render root document) without changing any other note or app defaults:
- **PDFLaTeX (Default):** Fast built-in offline engine.
- **XeLaTeX (TL 2026) & LuaLaTeX (TL 2026):** Powered by bundled TeXlyre BusyTeX WebAssembly; click **Download TeX Live 2026 pack** once (~192 MiB / 201 MB non-executable data pack with 1,572 packages, verified locally against its pinned SHA-512 checksum), after which both engines run fully offline.
- **TeXyoN (Experimental):** Runs strictly offline out of the box (63 built-in packages + vault files) with near-instant live PDF preview as you type when **Auto compile** is **On** (click **Open live PDF side-by-side** in Note Taking mode to view live updates alongside your editor).
- **Auto compile:** Toggle **Auto compile** off per note under **LaTeX ▾ → Compiler** to pause automatic full-PDF compilation while keeping Live inline math previews active and exposing a manual **Compile** button in **PDF** mode.

---

## 4. Contacting Customer Support

For technical support on official builds published by Juan Samuel A. Ordonio (`SertackerTex`), licensing or trademark inquiries, or AGPL-3.0 corresponding-source requests, contact the author directly (unofficial third-party forks are supported solely by their respective maintainers):

- **Author & Publisher:** Juan Samuel A. Ordonio (`SertackerTex`)
- **Support Email:** `jaordonioaxiomatex@gmail.com`
- **Support Portal:** https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT
- **Official Source Repository & Issues:** https://github.com/axiomatex-legal/AxiomaTeX
- **Corresponding Source & Compliance Releases (AGPL-3.0 §6(d)):** https://github.com/axiomatex-legal/AxiomaTeX/releases and https://github.com/axiomatex-legal/axiomatex-legal/releases

To help us resolve technical issues quickly, please include:
1. Your AxiomaTeX version (`1.21.2`, shown under **Settings & export → About AxiomaTeX**) and edition (**Microsoft Store** or **Standalone Installer**).
2. Your Windows 10 or Windows 11 build version.
3. The workspace mode (**Note Taking**, **Beamer**, or **Render**), the active compiler (**PDFLaTeX**, **XeLaTeX**, **LuaLaTeX**, or **TeXyoN**), and, if compilation-related, the text shown under **Details** in the compiler banner (you never need to send private notes).
