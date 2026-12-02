# Font support

Axiom Notes includes 23 selectable font families (84 actual browser faces):
Latin Modern Roman/Sans/Mono; TeX Gyre Termes, Pagella, Schola, Bonum, Heros,
Adventor, Cursor and Chorus; Nimbus Roman, Sans, Sans Narrow and Mono PS;
URW Palladio (P052), Bookman, Schoolbook (C059), Gothic and Chancery (Z003);
and DejaVu Serif, Sans and Sans Mono. Latin Modern remains the default Live
font. The default interface continues to use Arial/Helvetica from Windows.

Common Windows font names are offered separately as system fonts; their
availability depends on installed Windows and Office fonts. Proprietary
Windows fonts are not redistributed. The bundled open families work offline.

## Importing and downloading

Appearance → Fonts imports standalone `.ttf` and `.otf` files, including fonts
the user has purchased and licensed. Download & install accepts a direct HTTPS
font-file URL. HTML purchase pages, ZIPs, executables, webfont wrappers and font
collections are rejected. Website buttons open official Google Fonts, MyFonts,
Fontspring and Adobe Fonts pages. The app does not purchase fonts or bypass
vendor logins or licenses.

Imported fonts are stored unchanged in the application's own `fonts` folder
under its application data directory. A content hash gives each a stable ID;
duplicate imports do not create extra copies. Downloads have bounded redirects,
a 30-second request timeout and a 20 MiB file limit. Private network and
non-HTTPS destinations are rejected. SFNT table bounds and metadata are checked
before Chromium's font sanitizer loads the face. Imported collections are
limited to 100 files and 128 MiB to keep startup font loading bounded.

Imported fonts apply to the interface and Live prose. They are application-local,
not system-wide installations for other Windows applications. The font license
continues to govern its use.

## PDFLaTeX fonts

PDF mode offers 11 choices: Latin Modern Roman/Sans/Mono and eight TeX Gyre
families. Under the default PDFLaTeX compiler, these use real font metrics, font
definitions, encoding maps and embedded Type 1 outlines. When a note selects
**XeLaTeX (TL 2026)** or **LuaLaTeX (TL 2026)** under `LaTeX ▾ → Compiler`,
Note Taking's PDF Font Picker maps the eight bundled TeX Gyre families directly
to genuine bundled TeX Gyre OpenType fonts (`fontspec`) while keeping Latin
Modern defaults on `\familydefault` alone so user-authored `\setmainfont`
declarations remain respected. Equation fonts remain controlled by LaTeX and the
note's preamble.

Arbitrary imported TTF/OTF files are not offered as PDF fonts. PDFLaTeX does not
load arbitrary OpenType fonts through `fontspec`; those fonts require compatible
TeX support. The app does not silently substitute an imported PDF font while
claiming to embed it.

`tex-resources.json` records 718 bundled font/support files and SHA256 digests.
Each compile gets isolated resources. `axiom-tex-gyre.map` concatenates the eight
original family maps; built-in `pdftex.map` is preserved. The chosen family is
explicitly reset after loading packages, so Source package order does not
defeat a PDF UI font selection. The custom map loads conditionally, keeping
exported TeX compatible with an ordinary TeX installation's own font maps.

## Sources and licenses

- [TeX Gyre](https://ctan.org/pkg/tex-gyre), GUST Font License. Archive:
  `https://mirrors.ctan.org/install/fonts/tex-gyre.tds.zip`; SHA256
  `5981f5489e1f21ed9ec53f97a8fd7509cfb873ed6b8dfa2953c425bc9117616f`.
- [Latin Modern](https://ctan.org/pkg/lm), GUST Font License.
- [URW Base35](https://github.com/ArtifexSoftware/urw-base35-fonts), AGPL-3.0
  with the supplied font embedding exception.
- [DejaVu](https://dejavu-fonts.github.io/), Bitstream Vera permission notice
  and DejaVu public-domain changes.
- [kvoptions](https://ctan.org/pkg/kvoptions) 3.15 and
  [kvsetkeys](https://ctan.org/pkg/kvsetkeys) 1.19, LPPL-1.3c or later.
- [OpenType SFNT specification](https://learn.microsoft.com/en-us/typography/opentype/spec/otff)
  and [OS/2 metadata](https://learn.microsoft.com/en-us/typography/opentype/spec/os2).

`licenses` retains license texts, TeX Gyre source materials and manifests, and
original documented sources for kvoptions/kvsetkeys. `FONT-PROVENANCE.json`
records original file hashes and input locations. `tools/bundle-fonts-v14.py`
reproduces the payload from pinned archives and the recorded distro font files.

## Verification

`tests/fonts-v14.test.mjs` covers metadata parsing, malformed input, HTTPS
redirects and limits, persistence, duplicate imports, offline failures, resource
integrity and licenses. `tools/test-fonts-tex-v14.mjs` checks all 11 choices
using bundled WASM PDFLaTeX, embedded face names, selectable accented prose,
and three Source font-order overrides. `tools/test-fonts-browser-v14.mjs`
loads all 23 browser families and checks the Font Manager with real file storage
and an explicit network fixture. It does not claim Windows picker execution or
live network download verification.
