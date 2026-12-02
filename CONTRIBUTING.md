# Contributing to AxiomaTeX & Individual Contributor License Agreement (CLA)

Thank you for your interest in **AxiomaTeX**!

**AxiomaTeX** is an open-source offline LaTeX authoring studio created and solely maintained by **Juan Samuel A. Ordonio (`SertackerTex`)**. Its source code is licensed under **`GNU AGPL-3.0`** ([`LICENSE`](LICENSE)), while the **`AxiomaTeX`** and **`SertackerTex`** names, logos, icons, and official Store listings are exclusively owned trademarks governed by [`TRADEMARKS.md`](TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt).

Official signed, auto-updating builds are published on the **Microsoft Store** (`SertackerTex.AxiomaTeX`) and authorized official channels to fund ongoing maintenance and development.

---

## 1. Reporting Bugs & Suggesting Improvements

You do **not** need to sign a CLA to report bugs, ask questions, or suggest features:

1. Open an issue at https://github.com/axiomatex-legal/AxiomaTeX/issues (or email `jaordonioaxiomatex@gmail.com`).
2. Include your **AxiomaTeX version** (found under **Settings & export → About AxiomaTeX**), **Windows version**, **workspace mode** (**Note Taking**, **Beamer**, or **Render**), **active compiler** (**PDFLaTeX**, **XeLaTeX**, **LuaLaTeX**, or **TeXyoN**), and exact reproduction steps.
3. Never attach private notes containing sensitive personal data; small synthetic `.tex` examples work best.

---

## 2. Building & Testing Locally From Source

Requirements: **Node.js 24+** on 64-bit Windows 10/11 (see [`WINDOWS-BUILD.md`](WINDOWS-BUILD.md) for full cross-build details).

```powershell
npm ci
npm run test:node
npm run start
```

> **Note on `"private": true` in `package.json`:** In npm, `"private": true` simply prevents accidental `npm publish` of this Electron desktop application to the npm registry. The source code itself is publicly licensed under **`AGPL-3.0-only`** (`LICENSE`).

> **Note on Unofficial Builds & Forks:** You are welcome to build and run AxiomaTeX privately on your own machine for study or testing. If you ever distribute compiled binaries or publish a fork, you **must** strip and replace all AxiomaTeX/SertackerTex names, icons, logos, and package identifiers per [`TRADEMARKS.md`](TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](BRANDING-LICENSE.txt), and comply with all `GNU AGPL-3.0` obligations.

---

## 3. Code Contributions & Solo-Ownership Governance (Mandatory Individual CLA)

To protect the long-term sustainability, legal clarity, trademark integrity, and licensing flexibility of official **AxiomaTeX** releases, **Juan Samuel A. Ordonio** retains **100% sole ownership and full licensing rights** over the official AxiomaTeX codebase.

- External pull requests are reviewed strictly at the maintainer's discretion.
- **No external code pull request will be merged** into the official repository unless the contributor explicitly agrees to the **AxiomaTeX Individual Contributor License Agreement (CLA)** below in their pull request description or a signed comment.

### How to Sign the Individual CLA on a Pull Request

Include the following exact confirmation statement in your pull request description (or as a standalone comment from your GitHub account on the pull request):

> `I have read and agree to the AxiomaTeX Individual Contributor License Agreement (CLA) in CONTRIBUTING.md, and I represent that I am legally entitled to grant the copyright and patent licenses therein for this contribution.`

---

## 4. AxiomaTeX Individual Contributor License Agreement (CLA)

By submitting a Contribution (any original work of authorship, code, documentation, test, or patch intentionally submitted for inclusion in AxiomaTeX) to **Juan Samuel A. Ordonio** ("Maintainer") and posting the confirmation statement above, you ("You") agree to the following terms:

1. **Definitions.** *"Contribution"* means any original work of authorship, including any modifications or additions to an existing work, that is intentionally submitted by You to the Maintainer for inclusion in, or documentation of, AxiomaTeX. *"Submit"* means any form of electronic, verbal, or written communication sent to the Maintainer or its repositories (including GitHub pull requests, patches, issues, or emails), excluding communications conspicuously marked *"Not a Contribution."*
2. **Grant of Copyright License.** Subject to the terms of this Agreement, You hereby grant to **Juan Samuel A. Ordonio** and to recipients of software distributed by **Juan Samuel A. Ordonio** a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare derivative works of, publicly display, publicly perform, sublicense, relicense, dual-license, and distribute Your Contributions and such derivative works—under **`GNU AGPL-3.0`** and/or any other open-source or commercial license terms chosen by **Juan Samuel A. Ordonio** now or in the future. You retain copyright ownership in Your own Contribution and remain free to use it elsewhere.
3. **Grant of Patent License.** Subject to the terms of this Agreement, You hereby grant to **Juan Samuel A. Ordonio** and to recipients of software distributed by **Juan Samuel A. Ordonio** a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable (except as stated in this section) patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work, where such license applies only to those patent claims licensable by You that are necessarily infringed by Your Contribution(s) alone or by combination of Your Contribution(s) with the Work to which such Contribution(s) was submitted. If any entity institutes patent litigation against You or any other entity alleging that the Work or a Contribution incorporated within the Work constitutes direct or contributory patent infringement, then any patent licenses granted to that entity under this Agreement for that Work shall terminate as of the date such litigation is filed.
4. **Representations of Originality & Authority.** You represent that: (a) You are legally entitled to grant the above licenses; (b) if Your employer(s) has rights to intellectual property that You create that includes Your Contributions, You have received permission to make Contributions on behalf of that employer, or Your employer has waived such rights for Your Contributions; (c) each of Your Contributions is Your original creation; and (d) Your Contributions include complete details of any third-party license or other restriction associated with any part of Your Contributions.
5. **No Support Obligation & As-Is Contribution.** You are not expected to provide support for Your Contributions, except to the extent You desire to provide support. Unless required by applicable law or agreed to in writing, You provide Your Contributions on an **"AS IS"** BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied, including, without limitation, any warranties or conditions of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A PARTICULAR PURPOSE.
6. **Governing Law.** This CLA is governed by the laws of the **Republic of the Philippines**, without regard to conflict-of-laws principles.
