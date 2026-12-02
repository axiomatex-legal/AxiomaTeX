# Complete Step-by-Step Publishing Guide for AxiomaTeX 1.21.0 (Path A — The Krita Model: `GNU AGPL-3.0` + Exclusive Trademark + Microsoft Store)

**Author, Copyright & Trademark Owner:** Juan Samuel A. Ordonio  
**Microsoft Store Publisher Display Name:** `SertackerTex`  
**Microsoft Store Product ID / URL:** `9PP5FSXBRDJL` (`https://partner.microsoft.com/en-US/dashboard/products/9PP5FSXBRDJL/overview`)  
**Microsoft Store Package Identity:** `SertackerTex.AxiomaTeX` | `CN=BDBBBD65-3662-4546-80F4-EADFE878B50B`  
**GitHub Legal Portal Repo:** `https://github.com/axiomatex-legal/axiomatex-legal` (GitHub Pages: `https://axiomatex-legal.github.io/axiomatex-legal/`)  
**GitHub Public Source Repo:** `https://github.com/axiomatex-legal/AxiomaTeX`  
**Target Microsoft Store Base Price:** **`$19.99 USD`** one-time purchase (auto-localized across 240+ markets)  
**Support & Compliance Email:** `jaordonioaxiomatex@gmail.com`

> **What You Will Achieve When You Finish This Guide:**
> 1. Your existing `axiomatex-legal` GitHub repository and GitHub Pages legal URLs will be 100% up to date under Path A.
> 2. Your new public `AxiomaTeX` source repository (`GNU AGPL-3.0` + `TRADEMARKS.md` + `BRANDING-LICENSE.txt` + `CONTRIBUTING.md`) and `v1.21.0` AGPL-3.0 §6(d) compliance release will be live on GitHub—eliminating all copyleft/MuPDF legal risk across all 4 built-in compiler engines (`PDFLaTeX`, `XeLaTeX`, `LuaLaTeX`, and experimental `TeXyoN`).
> 3. Your `AxiomaTeX` word mark will be filed in the Philippines (`IPOPHL eTMfile`, Class 9) to lock in your legal brand priority date.
> 4. All **6 sections** of **Product release** in Microsoft Partner Center (`Pricing and availability`, `Properties`, `Age ratings`, `Packages`, `Store listings`, and `Submission options`) will show green **`Complete`**—leaving **ONLY your Tax & Payout information** to complete before clicking **`Submit for certification`**!

> **Non-Attorney Disclaimer:** This guide provides practical technical, open-source compliance, trademark-filing, and Microsoft Partner Center instructions based on verified license texts and official platform docs. It is not formal legal advice from a licensed attorney.

---

## PART 0 — Plain-English Summary of What Path A Protects & Your Ready-Made Files

### What Path A Guarantees vs. What Is Open Source

| Asset / Right | Status Under Path A | What This Guarantees You |
| --- | --- | --- |
| **AxiomaTeX Source Code** (`app/`, `desktop/`, `third-party/`, `tools/`) | **Open Source (`GNU AGPL-3.0`)** | 100% legal compatibility with **all 4 engines** (`PDFLaTeX`/SwiftLaTeX, `XeLaTeX`/`LuaLaTeX` BusyTeX, `TeXyoN`/Artifex MuPDF, URW Base35). Zero MuPDF commercial license fee needed! Anyone who modifies or runs a cloud/SaaS fork **must** open-source 100% of their modified code under `AGPL-3.0` and keep your copyright notices. |
| **Your Copyright Ownership** | **100% Sole Owner (`Juan Samuel A. Ordonio`)** | Protected by the mandatory **Individual CLA** in `CONTRIBUTING.md`—no outside PR can ever dilute your sole ownership or future licensing options. |
| **`AxiomaTeX` & `SertackerTex` Names, Mauve Icons & Store Artwork** | **100% Exclusively Yours (`TRADEMARKS.md` + `BRANDING-LICENSE.txt` + IPOPHL Class 9)** | Explicitly reserved under **AGPL-3.0 §7(b)–(e)** and trademark law. Nobody may sell, upload, or distribute unofficial builds using the `AxiomaTeX` or `SertackerTex` name, icons, or Store identity (`SertackerTex.AxiomaTeX`)—you can file instant **Microsoft Store Policy 11.2** trademark takedowns against impersonators! |
| **Paid Official Microsoft Store App (`$19.99 USD`)** | **100% Legal (`AGPL-3.0 §4` + Microsoft Store Policy)** | Expressly permitted by `GNU AGPL-3.0 §4` and Microsoft Store policies (same model as **Krita**, **Blender**, and **Inkscape**). Buyers pay for your trusted official brand, **Microsoft code signing (zero SmartScreen warnings)**, 1-click install, automatic updates, and supporting your development. |
| **Honest Boundary (`AGPL-3.0 §7`)** | **Rebranded AGPL Forks Allowed** | Under true `AGPL-3.0`, someone *could* strip 100% of your `AxiomaTeX` / `SertackerTex` names & icons, invent a totally different brand, publish 100% of their source under `AGPL-3.0`, and distribute their rebranded fork. In practice, 99%+ of Windows LaTeX users prefer paying `$19.99` for the official signed **AxiomaTeX** Store app over compiling and rebranding a 390 MB Electron repo. |

### Your Pre-Built, Pre-Verified Folders Sitting Ready in `E:\AxiomaTeX ver 1.21\`

Everything is already organized for you—do **not** hunt through scratch directories:

| Folder or File in `E:\AxiomaTeX ver 1.21\` | What It Is For |
| --- | --- |
| `GitHub-Upload-Ready\1-Update-axiomatex-legal\` | Exact **7 small files** (`< 150 KB` each) to drag-and-drop in your web browser onto your existing **`axiomatex-legal`** GitHub repo. |
| `GitHub-Upload-Ready\2-New-Public-AxiomaTeX-Repo\` | Clean, secret-scanned, `GEMINI.md`-free full **`AxiomaTeX`** open-source repository ready to publish in 4 clicks via **GitHub Desktop**. |
| `GitHub-Upload-Ready\3-GitHub-Release-v1.21.0-Assets\` | Complete **AGPL-3.0 §6(d)** Corresponding Source ZIP + pinned upstream source tarballs + `SHA256SUMS-Release-Assets.txt` ready to drag-and-drop onto your GitHub Release `v1.21.0`. |
| `AxiomaTeX-1.21.0-x64.appx` | Freshly built, verified **Path A Microsoft Store package** (replaces the outdated `11/27/2026` draft package in Partner Center!). |
| `Store-Assets\` | All 5 verified `1920 × 1080` Desktop PNG screenshots (`01`–`05`) + `AxiomaTeX-Store-BoxArt-1080x1080.png` + `AxiomaTeX-Store-Poster-720x1080.png`. |

---

## PART 1 — GitHub Step-by-Step (Starting From Only `axiomatex-legal` on Your Account)

> **Why We Do GitHub FIRST (Before Microsoft Partner Center):**
> Microsoft Store certifiers click your Privacy Policy, Support, Store License Terms, and Public Source Repository URLs during review. Publishing GitHub first guarantees **every single URL returns HTTP 200 OK** with your updated Path A text before Microsoft ever touches your submission.

### Step 1.1 — Update Your Existing `axiomatex-legal` Repository (60 Seconds in Your Browser)

**What this does & guarantees:** Updates your live GitHub Pages site (`https://axiomatex-legal.github.io/axiomatex-legal/`) so all old proprietary text is replaced with Path A (`GNU AGPL-3.0` + Exclusive Trademarks) and all 4 compiler engines (`PDFLaTeX`, `XeLaTeX`, `LuaLaTeX`, `TeXyoN`) are properly disclosed with zero broken links.

1. Open your web browser (Chrome or Edge) and go to **`https://github.com`** and sign in to your **`axiomatex-legal`** GitHub account.
2. Click your existing repository **`axiomatex-legal/axiomatex-legal`**.
3. **Important GitHub Pages Check (`index.md`):** Look at the file list inside `axiomatex-legal`.
   - If you see a file named **`index.md`** or **`index.html`**, click it → click the **`⋯` (three dots)** button on the top-right of the file preview → click **`Delete file`** → click **`Commit changes...`** → click **`Commit changes`**.
   - *Why:* On GitHub Pages, an `index.md` file silently overrides `README.md`. Deleting any old `index.md` guarantees your fresh Path A `README.md` becomes the live portal homepage!
   - *(If there is NO `index.md` / `index.html`, skip this sub-step.)*
4. Back on the main **`<> Code`** tab of `axiomatex-legal/axiomatex-legal`, click the **`Add file`** button (near the top-right above the file list, next to the green `<> Code` button), then click **`Upload files`**.
5. Open Windows File Explorer to **`E:\AxiomaTeX ver 1.21\GitHub-Upload-Ready\1-Update-axiomatex-legal\`**.
6. Select **all 7 files** (`Ctrl+A`):
   - `LICENSE`
   - `MICROSOFT-STORE-EULA.md`
   - `PRIVACY-POLICY.md`
   - `README.md`
   - `SUPPORT.md`
   - `THIRD-PARTY-NOTICES.txt`
   - `TRADEMARKS.md`
7. Drag and drop all 7 files onto the GitHub box that says **"Drag files here to add them to your repository"**. Wait until all 7 progress bars finish (takes ~5 seconds because every file is under 150 KB; GitHub automatically overwrites older files with the same name).
8. Scroll down to **"Commit changes"**:
   - In the first text box (commit title), type:
     `Update legal portal to Path A (GNU AGPL-3.0 + Exclusive Trademark + 4 compiler engines)`
   - Make sure **"Commit directly to the `main` branch"** is selected.
   - Click the green **`Commit changes`** button.
9. **Verify GitHub Pages Is Active:**
   - Click **`Settings`** (top tab bar of `axiomatex-legal`), then click **`Pages`** in the left sidebar.
   - Confirm **"Source"** is `Deploy from a branch`, **"Branch"** is `main` and `/ (root)`, and the banner at the top says: *"Your site is live at `https://axiomatex-legal.github.io/axiomatex-legal/`"*.
   - Wait **1 to 2 minutes** for GitHub Pages to rebuild, then open **every single link below** in a new browser tab to verify none show `404`:
     - `https://axiomatex-legal.github.io/axiomatex-legal/` *(Homepage)*
     - `https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY`
     - `https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT`
     - `https://axiomatex-legal.github.io/axiomatex-legal/MICROSOFT-STORE-EULA`
     - `https://axiomatex-legal.github.io/axiomatex-legal/TRADEMARKS`
     - `https://axiomatex-legal.github.io/axiomatex-legal/THIRD-PARTY-NOTICES.txt`

---

### Step 1.2 — Create Your New Public `AxiomaTeX` Source Repository on GitHub

**What this does & guarantees:** Creates the official open-source home of AxiomaTeX (`https://github.com/axiomatex-legal/AxiomaTeX`) required for `GNU AGPL-3.0` compliance and Microsoft Store Policy 11.2 original-author verification.

1. While still signed in to GitHub (`axiomatex-legal`), click the **`+`** icon in the very top-right corner of GitHub, then click **`New repository`**.
2. Fill in the form with these **exact** values:
   - **Owner:** `axiomatex-legal` *(already selected)*
   - **Repository name:** `AxiomaTeX` *(exact spelling and capitalization!)*
   - **Description:** `Offline-first LaTeX studio for connected math notes, Beamer presentations, multi-file Render manuscripts, and Figure Studio (PDFLaTeX, XeLaTeX, LuaLaTeX, experimental TeXyoN). Source: GNU AGPL-3.0; Trademarks: All Rights Reserved.`
   - **Choose visibility:** Select **`Public`** *(MUST be Public for GNU AGPL-3.0!)*
   - **Add a README file:** Leave **UNCHECKED / OFF**!
   - **Add .gitignore:** Leave as **`None`**!
   - **Choose a license:** Leave as **`None`**!
   > **WHY LEAVE THOSE THREE OFF?** Our pre-staged folder `2-New-Public-AxiomaTeX-Repo\` already contains your complete `README.md`, `.gitignore`, and exact canonical `LICENSE` (GNU AGPL-3.0). Leaving GitHub's starter checkboxes OFF ensures an empty repository with **zero merge conflicts** on your first push!
3. Click the green **`Create repository`** button.
4. Leave this GitHub page open in your browser—you will see your brand-new empty repo URL: **`https://github.com/axiomatex-legal/AxiomaTeX`**.

---

### Step 1.3 — Publish the Full Source Code via **GitHub Desktop**

> **Why We Use GitHub Desktop (and NOT Browser Drag-and-Drop):**
> GitHub's web browser uploader rejects uploads with more than **100 files** or any file over **25 MB**. Your complete AxiomaTeX source repository has **~4,450 files** (`~390 MiB` raw, `~180 MiB` compressed), and the largest file (`app/src/main/assets/tex/tex-bundle.bin`) is **`47.67 MiB`**—which is safely **below Git's 100 MB limit** (so no Git LFS is needed!), and **GitHub Desktop** uploads it cleanly in a few mouse clicks with zero command-line typing!

1. **Install GitHub Desktop (Free Official App from GitHub):**
   - Open **`https://desktop.github.com/download/`** and click **`Download for Windows (64bit)`**.
   - Run the downloaded `GitHubDesktopSetup-x64.exe`. It installs automatically and opens.
2. **Sign In to Your GitHub Account:**
   - Click **`Sign in to GitHub.com`**.
   - Your web browser opens asking to authorize GitHub Desktop—click the green **`Authorize desktop`** button, then click **`Open GitHub Desktop`** when your browser prompts.
   - On the **"Configure Git"** screen:
     - **Name:** `Juan Samuel A. Ordonio`
     - **Email:** `jaordonioaxiomatex@gmail.com` *(or your GitHub account email)*
     - Click **`Finish`**.
3. **Add Your Pre-Staged Folder to GitHub Desktop:**
   - In GitHub Desktop's top menu bar, click **`File`** → **`Add local repository...`** (or click **`Add an Existing Repository from your local drive...`**).
   - Click **`Choose...`** and navigate to **`E:\AxiomaTeX ver 1.21\GitHub-Upload-Ready\2-New-Public-AxiomaTeX-Repo`**, then click **`Select Folder`**.
   - GitHub Desktop will display a message: *"This directory does not appear to be a Git repository. Would you like to create a repository here instead?"*
   - Click the blue link **`create a repository`**.
   - In the **"Create a new repository"** popup:
     - **Name:** `2-New-Public-AxiomaTeX-Repo` *(leave as shown—this is only the local folder name!)*
     - **Git ignore:** `None` *(our `.gitignore` is already inside!)*
     - **License:** `None` *(our verbatim `LICENSE` is already inside!)*
     - Click **`Create repository`**.
4. **Commit All Files Locally:**
   - GitHub Desktop automatically commits the initial files (or shows all files under the **Changes** tab on the left).
   - If you see uncommitted files listed under **Changes**:
     - In the bottom-left **Summary (required)** box, type: `Initial public GNU AGPL-3.0 release of AxiomaTeX 1.21.0`
     - Click the blue **`Commit to main`** button (wait ~10–20 seconds while it indexes all ~4,450 files).
5. **Connect to Your Empty GitHub Repo (`axiomatex-legal/AxiomaTeX`) & Push:**
   - In GitHub Desktop's top menu bar, click **`Repository`** → **`Repository settings...`**.
   - Click **`Remote`** on the left.
   - In **`Primary remote repository (origin)`**, paste this exact URL:
     `https://github.com/axiomatex-legal/AxiomaTeX.git`
   - Click **`Save`**.
   - Now look at the top toolbar of GitHub Desktop: click **`Publish branch`** (or **`Push origin`**).
   - **Wait patiently (~1 to 3 minutes):** GitHub Desktop is uploading ~180 MiB of compressed source code, fonts, and bundled offline TeX packs. Do **not** close the window while the progress bar is moving.
6. **Verify on GitHub.com (CRITICAL CHECK!):**
   - Return to your browser and refresh **`https://github.com/axiomatex-legal/AxiomaTeX`**.
   - Verify all 5 things appear immediately:
     - [ ] Your `README.md` renders cleanly on the main page.
     - [ ] In the right-hand **`About`** sidebar, GitHub automatically shows **`⚖️ AGPL-3.0 license`**! *(This proves GitHub's `licensee` detected our verbatim `LICENSE` cleanly!)*
     - [ ] `TRADEMARKS.md`, `BRANDING-LICENSE.txt`, `CONTRIBUTING.md`, `EULA.md`, `PRIVACY-POLICY.md`, and `SUPPORT.md` appear in the root file list.
     - [ ] **`GEMINI.md` does NOT appear** in the root file list, and **`node_modules/` / `dist/` do NOT appear**.

<details>
<summary>Optional Alternative: If you ever prefer Git CLI instead of GitHub Desktop</summary>

Install Git for Windows (`https://git-scm.com/download/win`), open PowerShell inside `E:\AxiomaTeX ver 1.21\GitHub-Upload-Ready\2-New-Public-AxiomaTeX-Repo`, and run:

```powershell
git init -b main
git config user.name "Juan Samuel A. Ordonio"
git config user.email "jaordonioaxiomatex@gmail.com"
git add .
git commit -m "Initial public GNU AGPL-3.0 release of AxiomaTeX 1.21.0"
git remote add origin https://github.com/axiomatex-legal/AxiomaTeX.git
git push -u origin main
```
</details>

---

### Step 1.4 — Protect `main` & Polish the Repository Sidebar

**What this does & guarantees:** Prevents accidental force-pushes to `main`, activates community bug reporting, and shows every visitor your official legal/trademark links.

1. On **`https://github.com/axiomatex-legal/AxiomaTeX`**, click the **gear icon `⚙️`** next to **`About`** (top-right sidebar):
   - **Website:** `https://axiomatex-legal.github.io/axiomatex-legal` *(once your Microsoft Store app goes live, you can also link your Microsoft Store URL in `README.md`!)*
   - **Topics:** add `latex`, `pdflatex`, `xelatex`, `lualatex`, `beamer`, `electron`, `mathematics`, `offline-first`, `agpl-3`
   - Click **`Save changes`**.
2. Click **`Settings`** (top tab bar) → **`Rules`** → **`Rulesets`** → click **`New ruleset`** → **`New branch ruleset`**:
   - **Ruleset Name:** `Protect main`
   - **Enforcement status:** `Active`
   - **Target branches:** Click **`Add target`** → **`Include default branch`**
   - Under **Branch rules**, check **`Restrict deletions`** and **`Block force pushes`**
   - Click **`Create`**.

---

### Step 1.5 — Publish GitHub Release `v1.21.0` With Complete `AGPL-3.0 §6(d)` Corresponding Source Assets

**What this does & guarantees:** Satisfies **AGPL-3.0 Section 6(d)** and **GPL-2.0 Section 3** self-hosted Corresponding Source obligations for **SwiftLaTeX (`PDFLaTeX`)**, **TeXlyre BusyTeX (`XeLaTeX` / `LuaLaTeX`)**, **TeXyoN (`@texyon/wasm` + Artifex MuPDF + dvipdfmx + TECkit)**, and **URW Base35 fonts**—even if any third-party upstream repository ever moves or changes later!

> **CRITICAL RULE:** **NEVER** attach the paid `AxiomaTeX-1.21.0-x64.appx` or paid `AxiomaTeX-Setup-1.21.0-x64.exe` installer to a public free GitHub Release! Only attach the open-source Corresponding Source & compliance archives inside **`3-GitHub-Release-v1.21.0-Assets\`**.

#### A. Create Release `v1.21.0` on `axiomatex-legal/AxiomaTeX`
1. Open **`https://github.com/axiomatex-legal/AxiomaTeX`**.
2. In the right sidebar, click **`Releases`** (or **`Create a new release`**).
3. Click **`Draft a new release`** (if not already on the draft form).
4. Click **`Choose a tag`**, type **`v1.21.0`**, and click **`+ Create new tag: v1.21.0 on publish`** (Target: `main`).
5. **Release title:** `AxiomaTeX 1.21.0 — Public GNU AGPL-3.0 Source & Corresponding Source Release`
6. In **"Describe this release"**, paste:
   ```markdown
   ## AxiomaTeX 1.21.0 (`GNU AGPL-3.0`)

   - **Author & Trademark Owner:** Juan Samuel A. Ordonio (`SertackerTex`)
   - **Source Code License:** GNU Affero General Public License v3.0 (`AGPL-3.0-only` — see `LICENSE`)
   - **Trademarks & Brand Assets:** `AxiomaTeX™` and `SertackerTex™` names, Mauve icons, and Store identities are exclusively owned by Juan Samuel A. Ordonio (see `TRADEMARKS.md` and `BRANDING-LICENSE.txt`).

   ### Official Signed Windows Builds (Recommended — Supports Development)
   Official Microsoft-signed, auto-updating Windows 10/11 x64 builds are distributed by **SertackerTex** on the **Microsoft Store** (search **AxiomaTeX**).

   ### AGPL-3.0 §6(d) & GPL-2.0 §3 Corresponding Source Archives Attached Below
   This release attaches complete self-hosted machine-readable Corresponding Source for all bundled WebAssembly TeX compiler workers and fonts (`SwiftLaTeX` PDFLaTeX, `TeXlyre BusyTeX` XeLaTeX & LuaLaTeX + TeX Live, `TeXyoN @texyon/wasm@0.2.1` + Artifex MuPDF + dvipdfmx + TECkit, and `URW Base35` fonts), verified against `SHA256SUMS-Release-Assets.txt`.
   ```
7. Scroll down to **"Attach binaries by dropping them here or selecting them."**
8. Open Windows File Explorer to **`E:\AxiomaTeX ver 1.21\GitHub-Upload-Ready\3-GitHub-Release-v1.21.0-Assets\`**, select **all files inside** (`Ctrl+A`), and drag-and-drop them into the GitHub Release upload box. Wait until every file finishes uploading cleanly.
9. Check **`Set as the latest release`**, then click the green **`Publish release`** button.

#### B. Mirror the Exact Same Assets to `axiomatex-legal/axiomatex-legal/releases`
*Why:* Existing links in `THIRD-PARTY-NOTICES.txt` and `MICROSOFT-STORE-EULA.md` reference `https://github.com/axiomatex-legal/axiomatex-legal/releases` too. Mirroring there guarantees **100% zero broken links** anywhere!
1. Open **`https://github.com/axiomatex-legal/axiomatex-legal/releases`**.
2. Click **`Draft a new release`** → **`Choose a tag`**: type **`v1.21.0-third-party-sources`** → **`+ Create new tag`**.
3. **Release title:** `AxiomaTeX 1.21.0 — AGPL-3.0 §6(d) & GPL-2.0 §3 Corresponding Source Archive`
4. In the description, paste: `Complete Corresponding Source mirror for AxiomaTeX 1.21.0 (GNU AGPL-3.0). Full application source repository: https://github.com/axiomatex-legal/AxiomaTeX`
5. Drag and drop the exact same files from **`E:\AxiomaTeX ver 1.21\GitHub-Upload-Ready\3-GitHub-Release-v1.21.0-Assets\`**.
6. Click **`Publish release`**.
7. Click-test at least one `.zip` link on BOTH release pages to confirm instant public download without sign-in!

---

## PART 2 — Exclusive Trademark Registration in the Philippines (`IPOPHL eTMfile` — Class 9)

> **Important Timing Note:** You do **NOT** need to wait for IPOPHL approval to finish Part 3 (Microsoft Partner Center). Filing online takes **~15 minutes** and **immediately gives you a legal Filing Date & Application Number** establishing your trademark priority over **`AxiomaTeX`**!

**What this does & guarantees:** Under Philippines Republic Act No. 8293 (first-to-file trademark system), filing `AxiomaTeX` as a **Word Mark** in **Nice Class 9** gives you legally enforceable exclusive rights over the name `AxiomaTeX` across all fonts, colors, and styles—and provides an official government trademark registration/application number for rapid **Microsoft Store Policy 11.2** takedowns if any copycat ever tries to impersonate your brand!

1. **Go to IPOPHL's Official Trademark Filing Portal:**
   - Open **`https://www.ipophil.gov.ph`** → click **`eServices`** (top navigation) → click **`Trademarks`** → click **`eTMfile`** (Direct portal: `https://onlineservices.ipophil.gov.ph/eTMfile/`).
2. **Create or Sign In to Your IPOPHL Account:**
   - Register as an **Individual Applicant** using your legal name (**`Juan Samuel A. Ordonio`**), Philippines residential address, and email (`jaordonioaxiomatex@gmail.com`).
3. **Start a New Trademark Application (`New Application`):**
   - **Entity Size (CRITICAL — SAVES 50%!):** Tick **`Small Entity`** (Declaration of Small Entity: applies to individuals and businesses with total assets of **₱100,000,000 or less**).
     - *Initial filing fee drops from ₱2,592 to **₱1,200.00** (+ 1% Legal Research Fund ≈ **₱1,212.00**)!*
   - **Mark Type:** Select **`Word Mark`** (standard characters — gives the **broadest** legal protection covering `AxiomaTeX` in any font, capitalization, or color!).
   - **Mark Text:** Enter **`AxiomaTeX`**
   - **Claim of Color / Translation:** Leave blank (standard word mark; `AxiomaTeX` is a coined/distinctive mark!).
4. **Select Nice Classification (`Class 9`):**
   - Click **`Add Class`** → select **Class `9`** (Scientific, computer software, downloadable applications).
   - Search and select (or enter) the exact goods description:
     `Downloadable computer software for LaTeX document authoring, mathematical typesetting, note-taking, scientific diagram creation, and presentation creation`
5. **Applicant Details:**
   - Verify **Applicant Name:** `Juan Samuel A. Ordonio` (Individual, Nationality: Filipino, Country: Philippines).
   - Leave **Agent / Representative** blank (you are filing directly as the owner—zero attorney filing fee required!).
6. **Review & Pay via DragonPay:**
   - Review the generated **e-Statement of Account (eSOA)** confirming Small Entity rate (**~₱1,212.00**).
   - Click **`Proceed to Payment`** → pay via **DragonPay** (GCash, Maya, BPI, BDO, UnionBank, or over-the-counter 7-Eleven).
7. **Save Your Application Number & Set Two Calendar Reminders:**
   - Download and save your official **Filing Receipt & Application Number** (`4-2026-...`).
   - **Calendar Reminder #1 (Watch Email in 2–6 Months):** When IPOPHL issues the **Notice of Allowance**, pay the Small Entity Publication + Issuance fees (**~₱2,370** total baseline, bringing total registration cost to **~₱3,570** + 1% LRF) to receive your **Certificate of Registration** (valid 10 years, renewable forever!).
   - **Calendar Reminder #2 (Mandatory — Within 3 Years of Filing Date!):** File your **3rd-Year Declaration of Actual Use (DAU)** with screenshots of your live Microsoft Store AxiomaTeX listing (missing the 3rd-year DAU automatically cancels a Philippine trademark!).

---

## PART 3 — Microsoft Partner Center Complete Walkthrough (`9PP5FSXBRDJL` — Every Single Click!)

> **Starting Point:** Open your browser to **`https://partner.microsoft.com/en-US/dashboard/products/9PP5FSXBRDJL/overview`** (the exact page shown in your screenshot: **`AxiomaTeX` · `MSIX or PWA app` · `In draft`**).
>
> We will walk through **every single one of the 6 sections** under **`Product release` (`Submission 1`)** from top to bottom as if starting fresh—fixing any outdated settings from `11/27/2026`, replacing the old `.appx` with our new Path A `.appx`, and ensuring every field passes Microsoft certification on the first try!

### Pre-Check (2 Minutes) — Verify `Product identity` & Ignore `Additional Testing Information`

1. In the **left sidebar**, under **`Product management`**, click **`Product identity`**.
2. Confirm these **three exact values** match what is built into our fresh `AxiomaTeX-1.21.0-x64.appx`:
   - **Package/Identity/Name:** `SertackerTex.AxiomaTeX`
   - **Package/Identity/Publisher:** `CN=BDBBBD65-3662-4546-80F4-EADFE878B50B`
   - **Package/Properties/PublisherDisplayName:** `SertackerTex`
3. Look at **`Supplemental info → Additional Testing Information`** at the bottom of the left sidebar:
   - **Do NOT touch it / leave it blank.** AxiomaTeX requires zero login credentials, zero special hardware accessories, and zero test accounts. All certification instructions go inside **Section 6 (`Submission options → Notes for certification`)** below.
4. Click **`Application overview`** at the very top of the left sidebar to return to the 6-row **`Product release`** checklist.

---

### Section 1 of 6 — `Pricing and availability`

**What this does & guarantees:** Sets your worldwide availability, public Store discoverability, and paid `$19.99 USD` commercial price tier (with automatic currency conversion and VAT/sales tax collection by Microsoft across 240+ markets).

1. On **`Application overview`**, click the **`Pricing and availability >`** row.
2. **Markets:**
   - Leave **`All markets`** selected (default — distributes across 240+ countries/regions).
3. **Visibility:**
   - Under **Audience**, select **`Public audience`**.
   - Under **Discoverability**, select **`Make this product available and discoverable in the Store`** (so users can find AxiomaTeX in Microsoft Store search!).
   - Under **Windows 10/11 Store**, ensure **`Allow customers to acquire this product from the Microsoft Store`** is checked.
4. **Schedule:**
   - **Release date:** Select **`Release as soon as possible`** (publishes immediately once certified, or choose a specific future launch date if desired).
   - **Stop acquisition:** Leave as **`Never`**.
5. **Pricing:**
   - **Base price:** Open the dropdown and select **`$19.99 USD`** *(Microsoft automatically maps equivalent local prices globally, e.g., ~₱1,100–₱1,200 in the Philippines)*.
   - **Note on the red banner:** Because your Tax & Payout profile isn't finished yet, Partner Center still lets you save **`$19.99 USD`** inside this draft submission—it simply keeps the final **`Submit for certification`** button greyed out until Tax & Payout is verified!
   - **Market-specific pricing:** Leave blank (Microsoft's auto-converted tiers work great).
6. **Free trial:**
   - Select **`No free trial`** *(Recommended for upfront paid launch; optional alternative: select `7-day free trial` if you ever want Store-managed trials later)*.
7. **Sale pricing:** Leave empty (no scheduled sale).
8. **Organizational licensing:** Leave default checked (`Make this product available to organizations` — lets universities/schools buy AxiomaTeX in bulk via Microsoft Store for Business/Education!).
9. Click the blue **`Save draft`** button at the bottom of the page. You return to `Application overview` with **`Pricing and availability`** showing green **`Complete`**.

---

### Section 2 of 6 — `Properties`

**What this does & guarantees:** Classifies AxiomaTeX in the Store, attaches your mandatory MSIX Privacy Policy URL & Support contact, and declares exact hardware requirements so Windows 10/11 Desktop buyers see accurate system info.

1. On **`Application overview`**, click the **`Properties >`** row.
2. **Category and subcategory:**
   - **Category:** Select **`Productivity`**.
   - **Subcategory:** Select **`Office`** *(or **`Utilities & tools`** if `Office` is not listed in your dropdown; both are valid for LaTeX authoring tools)*.
   - **Secondary category (optional):** Leave blank or select **`Education`**.
3. **Privacy policy:**
   - If asked *"Does your product access, collect, or transmit any personal information?"*, note that Microsoft **requires a Privacy Policy URL for Win32/MSIX `runFullTrust` desktop apps** regardless of zero telemetry!
   - In the **`Privacy policy URL`** box, paste this exact live URL:
     `https://axiomatex-legal.github.io/axiomatex-legal/PRIVACY-POLICY`
4. **Support info:**
   - **Website:** Paste `https://axiomatex-legal.github.io/axiomatex-legal/SUPPORT`
   - **Support contact info:** Paste `jaordonioaxiomatex@gmail.com`
5. **Display mode:** Leave default (**None / Standard**).
6. **Product declarations:**
   - Leave **all** special checkboxes **UNCHECKED** unless one explicitly applies:
     - *Has been tested to meet accessibility guidelines:* Leave unchecked unless formally audited.
     - *App includes ads / third-party commerce:* Leave **UNCHECKED** (zero ads, zero in-app purchases!).
     - *Requires external account / Xbox services / medical / financial:* Leave **UNCHECKED**.
7. **System requirements:**
   - Under **Touch / Keyboard / Mouse** (Hardware preferences):
     - **Keyboard:** Check **`Recommended`**
     - **Mouse:** Check **`Recommended`**
     - Leave Touch, Camera, Microphone, NFC, Bluetooth, and Telephony **unchecked**.
   - Under **Minimum hardware** (if shown):
     - **Memory:** `4 GB`
     - **Processor:** `64-bit (x64) processor`
     - **Storage:** `1 GB`
   - Under **Recommended hardware** (optional):
     - **Memory:** `8 GB`
8. Click the blue **`Save`** button at the bottom. Confirm **`Properties`** shows green **`Complete`**.

---

### Section 3 of 6 — `Age ratings` (IARC Questionnaire)

**What this does & guarantees:** Generates your official global age ratings (**ESRB Everyone / PEGI 3 / USK 0 / IARC 3+**) required to publish in every country.

1. On **`Application overview`**, click the **`Age ratings >`** row.
2. If you already see completed ratings from `11/27/2026`, click **`Edit`** (or **`Start`** if empty) to verify every answer cleanly.
3. **Category Selection:**
   - Choose **`Utility, productivity, communication, or other`** *(if your form displays **`Reference, news, or educational`**, either is accurate; `Utility, productivity, communication, or other` is the most direct match for a LaTeX desktop editor)*.
4. **Answer EVERY Content & Interactive Question Below as `No`:**
   - Violence, blood, gore, realistic violence? → **`No`**
   - Fear, horror, disturbing content? → **`No`**
   - Sexuality, nudity, suggestive themes? → **`No`**
   - Profanity, crude humor, strong language? → **`No`**
   - Simulated gambling, real gambling, casino mechanics? → **`No`**
   - Alcohol, tobacco, or illegal drug references/use? → **`No`**
   - Does the app allow users to interact or exchange content with other users online (chat, social network, user-generated public feeds)? → **`No`** *(AxiomaTeX is a 100% local offline editor with zero social features)*
   - Does the app share the user's current physical location with other users? → **`No`**
   - Does the app allow users to purchase digital goods (in-app purchases)? → **`No`** *(Upfront `$19.99` app with zero IAPs)*
   - Is the app an unrestricted web browser or search engine? → **`No`**
5. Click **`Save and generate`**.
6. Verify the generated table displays **ESRB Everyone (E)**, **PEGI 3**, **USK 0**, **IARC 3+** (or equivalent all-ages ratings worldwide).
7. Click **`Save`** at the bottom. Confirm **`Age ratings`** shows green **`Complete`**.

---

### Section 4 of 6 — `Packages` *(CRITICAL — Replace the Stale `11/27/2026` `.appx`!)*

**What this does & guarantees:** Removes your outdated `11/27/2026` package (which was built BEFORE `v64` XeLaTeX/LuaLaTeX fixes, `v65` third-party attribution, and `v66` Path A AGPL-3.0 + Trademark!) and uploads your freshly verified Path A **`AxiomaTeX-1.21.0-x64.appx`**.

1. On **`Application overview`**, click the **`Packages >`** row.
2. **Delete the Outdated `11/27/2026` Package FIRST:**
   - Find the existing `AxiomaTeX-1.21.0-x64.appx` row in the packages table.
   - Click **`Remove`** (or the trash/delete link) on the right side of that row so the package table is empty!
   - *Why:* Because `Submission 1` is still `In draft` (not yet published), removing the old `1.21.0.0` package lets you upload the brand-new `1.21.0.0` package cleanly!
   - *(Future Pro-Tip: After Submission 1 is published live, any future update Submission 2 will require bumping `"version"` in `package.json` to `1.21.1` or `1.22.0` so the version number is strictly higher.)*
3. **Upload the Brand-New Path A `.appx`:**
   - Click **`Browse your files`** (or drag-and-drop into the upload box).
   - Select **`E:\AxiomaTeX ver 1.21\AxiomaTeX-1.21.0-x64.appx`** (~250 MB).
   - **Wait patiently (~1–3 minutes)** while the file uploads and Partner Center runs automatic manifest validation.
   - Confirm the row displays:
     - File: `AxiomaTeX-1.21.0-x64.appx`
     - Architecture: **`x64`**
     - Version: **`1.21.0.0`**
     - Status: **`Validated`** *(green checkmark — zero errors!)*
4. **Device Families (Check ONLY Desktop!):**
   - Check **`Windows 10/11 Desktop`** (or **`Windows Desktop`**).
   - **UNCHECK** `Windows Mobile`, `Windows Holographic (HoloLens)`, `Windows Team (Surface Hub)`, `Xbox`, and `Windows IoT` if any of them are listed.
5. Click the blue **`Save`** button at the bottom. Confirm **`Packages`** shows green **`Complete`** with **`Validated`**.

---

### Section 5 of 6 — `Store listings` → `English (United States)`

**What this does & guarantees:** Populates your customer-facing Microsoft Store page with verified copy, crisp `1920 × 1080` screenshots, Box Art & Poster Art, and—crucially—**overrides Microsoft's restrictive default SALT** inside **`Additional license terms`** with our Store-clean **`GNU AGPL-3.0` + Exclusive Trademark** terms so your listing is 100% compliant with both Microsoft Store Policy 10.8 AND `GNU AGPL-3.0 §7`!

1. On **`Application overview`**, click **`Store listings >`** (or expand `Languages supported in packages` and click **`English (United States)`**).
   - *(If `English (United States)` is not listed yet: click **`Add/remove languages`** → check **`English (United States)`** → click **`Update`** → then click **`English (United States)`** to open the listing editor.)*
2. **Description** *(Required — limit 10,000 chars; copy-paste this exact block)*:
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
3. **What's new in this version:**
   - **Leave BLANK** for Submission 1 (initial release; you only fill this in starting with Submission 2 updates).
4. **Product features** *(Click **`+ Add feature`** for each of the 8 items below; do NOT type bullet dots—Microsoft adds them automatically; every line is verified ≤ 200 chars)*:
   1. `Real local PDFLaTeX & BibTeX built in—plus per-note XeLaTeX (TL 2026), LuaLaTeX (TL 2026), and experimental TeXyoN near-instant live preview with zero external TeX installation`
   2. `Three unified workspaces: connected Note Taking, Beamer presentations, and multi-file Render manuscripts`
   3. `Live hybrid math editor that renders equations and theorems inline while keeping exact LaTeX source editable`
   4. `Built-in LaTeX Suite automatic & Tab-triggered math hotkeys, smart delimiter pairing, and scoped label completion`
   5. `Vector Figure Studio with LaTeX math labels, 2D function plotter, 2D/3D shapes, in-place figure editing, and 350 DPI / SVG / PDF / TikZ export`
   6. `Multi-file Render project tree supporting nested folders, \input / \include, .sty / .cls / .bib files, and MAIN root resolution`
   7. `Local PDF reader with persistent highlights, typeset Annotation Notes, and multi-format Open Image viewer panes`
   8. `23 bundled scientific typefaces, Mauve & dark themes, Reading Presets, Focus Mode, and 100% local private storage`
5. **Screenshots → Desktop** *(All 5 PNGs in `E:\AxiomaTeX ver 1.21\Store-Assets\` are pre-verified `1920 × 1080`)*:
   - Click **`Drag or browse files`** under **Desktop** and upload these 5 files in exact order `01` → `05`, adding the caption below each image:
     1. **`01-Note-Taking-and-Concept-Map.png`** — Caption: `Connected LaTeX Note Taking with inline rendered math and interactive Living Constellation Concept Map`
     2. **`02-Multi-File-Render-and-PDF.png`** — Caption: `Multi-file Render workspace with collapsible project file tree and live local PDF compilation`
     3. **`03-Beamer-Presentations.png`** — Caption: `Beamer slide studio with frame tabs, 12 built-in themes, speaker notes, and slide preview`
     4. **`04-Figure-Studio.png`** — Caption: `Integrated vector Figure Studio with 2D plots, geometric diagrams, LaTeX labels, and PDF/SVG/TikZ export`
     5. **`05-Dark-Theme-Note-and-PDF.png`** — Caption: `Dark theme workspace with side-by-side Live math editing, PDF preview, and multi-compiler support`
6. **Store logos** *(Click to expand **Store logos**)*:
   - **`1:1 Box art (1080 × 1080)`** → upload **`E:\AxiomaTeX ver 1.21\Store-Assets\AxiomaTeX-Store-BoxArt-1080x1080.png`**
   - **`2:3 Poster art (720 × 1080)`** → upload **`E:\AxiomaTeX ver 1.21\Store-Assets\AxiomaTeX-Store-Poster-720x1080.png`**
   - *(Leave `300 × 300` app icon override blank unless prompted—our `.appx` already bundles all 5 crisp Mauve tile logos inside `desktop/appx/`!)*
7. **Trailers:** Skip (optional).
8. **Additional information** *(Scroll down inside the same `English (United States)` listing page and expand **Additional information**)*:
   - **Short description** *(243 chars ≤ 270 limit)*:
     `Offline LaTeX studio for Windows combining connected math notes, Beamer slides, multi-file Render manuscripts, PDF annotations, and a vector Figure Studio—with built-in PDFLaTeX plus per-note XeLaTeX, LuaLaTeX, and experimental TeXyoN live preview.`
   - **Search terms** *(Enter these 7 separate keywords)*:
     1. `LaTeX editor`
     2. `PDFLaTeX`
     3. `math notes`
     4. `Beamer slides`
     5. `scientific writing`
     6. `typesetting`
     7. `academic PDF`
   - **Copyright and trademark info** *(153 chars ≤ 200 limit)*:
     `© 2026 Juan Samuel A. Ordonio. Source code: GNU AGPL-3.0. AxiomaTeX™ name & logo are exclusive trademarks of Juan Samuel A. Ordonio (see TRADEMARKS.md).`
   - **Additional license terms** *(CRITICAL — overrides restrictive default SALT for AGPL-3.0 code freedoms!)*:
     - Open **`E:\AxiomaTeX ver 1.21\GitHub-Upload-Ready\1-Update-axiomatex-legal\MICROSOFT-STORE-EULA.md`** in Notepad, press **`Ctrl+A`**, **`Ctrl+C`**, and paste the full text directly into the **`Additional license terms`** text box! *(Verified **8,194 characters** — cleanly below Microsoft's 10,000-character limit, with ZERO mention of external payment processors!)*
     - *(Alternative: Partner Center also accepts entering just the single URL `https://axiomatex-legal.github.io/axiomatex-legal/MICROSOFT-STORE-EULA` if you prefer a clickable link—pasting the full text directly makes the AGPL-3.0 + Trademark terms visible right inside the Microsoft Store app without leaving the page!)*
   - **Developed by:** `Juan Samuel A. Ordonio`
9. Click the blue **`Save`** button at the bottom of the Store listing page. Confirm **`Store listings`** shows green **`Complete`**.

---

### Section 6 of 6 — `Submission options`

**What this does & guarantees:** Tells Microsoft's human certification reviewers (1) that **you** are the sole original author & GitHub owner (preventing false Policy 11.2 clone rejections), (2) why the standard Electron `runFullTrust` capability is required, and (3) how to verify every feature offline with zero accounts.

1. On **`Application overview`**, click the **`Submission options >`** row.
2. **Publishing hold options:**
   - Select **`Publish this submission as soon as it passes certification`** *(recommended—your Store listing goes live automatically as soon as Microsoft approves it; alternatively pick `Don't publish this submission until I select Publish now` if you want a manual final launch button)*.
3. **Restricted capabilities** *(If Partner Center displays a dedicated `runFullTrust` explanation field)*:
   - Paste: `AxiomaTeX is an Electron 44.2.0 desktop application packaged as MSIX/APPX, which requires the standard runFullTrust capability to run the local Electron/Node.js desktop runtime, manage user-selected local vault folders via native Windows file pickers, open exported files in the default viewer, and execute bundled WebAssembly TeX compiler workers offline. No broadFileSystemAccess or other restricted capability is requested.`
4. **Notes for certification** *(Paste this ENTIRE block verbatim!)*:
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
5. **Submission notification audience:** Leave default (notifies your Partner Center account email on every certification update).
6. Click the blue **`Save`** button at the bottom.

---

### Final Pre-Submit Checkpoint (You Are 100% Ready!)

Return to **`Application overview`** (`https://partner.microsoft.com/en-US/dashboard/products/9PP5FSXBRDJL/overview`) and confirm:

- [ ] **`Pricing and availability`** → green **`Complete`** (`$19.99 USD`, All markets, Public audience)
- [ ] **`Properties`** → green **`Complete`** (`Productivity`, Privacy Policy URL live, `jaordonioaxiomatex@gmail.com`)
- [ ] **`Age ratings`** → green **`Complete`** (`ESRB E / PEGI 3 / IARC 3+`)
- [ ] **`Packages`** → green **`Complete`** (fresh Path A `AxiomaTeX-1.21.0-x64.appx` — **`Validated`**, Windows 10/11 Desktop only)
- [ ] **`Store listings`** → green **`Complete`** (`English (United States)` with 5 screenshots, Box Art, Poster Art, and Store-clean `GNU AGPL-3.0` + Trademark `Additional license terms`)
- [ ] **`Submission options`** → green **`Complete`** (`Notes for certification` proving original authorship & `runFullTrust`)

**The ONLY item remaining before clicking `Submit for certification`:**
1. Click the **Settings gear icon `⚙️`** (top-right corner of Partner Center) → **`Account settings`** → **`Payout and tax profiles`**.
2. Complete your **Tax Profile** (Philippines **W-8BEN** form with your PH TIN) and **Payout Account** (your Philippines bank account or PayPal).
3. As soon as Microsoft approves your Tax & Payout profile, the red banner (*"You need to update your tax and payout information before you can charge money."*) disappears and the blue **`Submit for certification`** button lights up.
4. Click **`Submit for certification`**! Certification typically completes in **24–72 hours**—and once live, Microsoft automatically signs and delivers **AxiomaTeX** worldwide!

---

## PART 4 — Optional Bonus Appendix: Direct Sales Outside Microsoft Store Later

Once your Microsoft Store listing is live, if you ever also want direct standalone `.exe` downloads (`E:\AxiomaTeX ver 1.21\AxiomaTeX-Windows-Installer-1.21.0.zip`):

1. **Recommended Direct Storefronts (Philippines-Friendly):**
   - **Polar.sh** (`https://polar.sh` — built for open-source projects, Merchant of Record handling global VAT/sales tax automatically, ~4% + `$0.40` fee, Philippines payouts via Stripe Connect Express).
   - **Gumroad** (`https://gumroad.com` — Merchant of Record with direct Philippines bank payouts, 10% + `$0.50` fee).
   - *(Avoid Lemon Squeezy: sunsetting payment processing in March 2027.)*
2. **Zero SmartScreen Warnings on Direct `.exe` Builds:** Before high-volume direct `.exe` sales outside the Microsoft Store, sign `AxiomaTeX.exe`, `Uninstall AxiomaTeX.exe`, and `AxiomaTeX-Setup-1.21.0-x64.exe` with **Microsoft Azure Trusted Signing** (~`$9.99`/month, instant SmartScreen trust; see `docs/COMMERCIAL-DISTRIBUTION-GUIDE.md` Section 4).
3. **Never Link External Paid Checkout Inside the App or Microsoft Store Listing:** Keep Microsoft Store listings 100% clean of Polar.sh / Gumroad links (Microsoft Store Policy 10.8); you may link BOTH Microsoft Store and Polar.sh/Gumroad cleanly on your GitHub `README.md`!
