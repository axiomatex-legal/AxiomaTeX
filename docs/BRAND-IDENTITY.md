# AxiomaTeX Brand Identity & Logo Concept

**Canonical Vector Master:** [`desktop/icon.svg`](../desktop/icon.svg) (mirrored byte-for-byte in [`app/src/main/assets/brand-icon.svg`](../app/src/main/assets/brand-icon.svg))  
**Owner:** Juan Samuel A. Ordonio (`SertackerTex`)  
**Rights & Trademark Policy:** Source code is licensed under GNU AGPL-3.0 ([`LICENSE`](../LICENSE)); the AxiomaTeX name, logo, and icon assets are exclusive trademarks governed by [`TRADEMARKS.md`](../TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](../BRANDING-LICENSE.txt).

---

## 1. Origin & Philosophy

> *"Before any theorem is typeset in ink, it begins by hand—with a straightedge, a compass, and a sharp pencil on paper. A dashed circular arc sweeps upward to mark where a point must live; two straight lines cross and extend lightly past their bounds to fix the form in place, turning around a single needle point pressed into the page. Built from Euclid's first four postulates in three hand-inked strokes, the AxiomaTeX mark is a quiet reminder to build mathematical ideas that endure: pairing living human intuition with clear, plain-text LaTeX foundations meant to stay readable across decades."*

Mathematics has always balanced two complementary traditions:

1. **Discovery by hand:** Every proof starts as a working sketch—compass arcs locating an intersection, straightedge lines overshooting slightly past their vertices, dashed construction lines distinguishing auxiliary reasoning from the finished claim.
2. **Permanence in plain text:** Once discovered, mathematical thought deserves clean, local, open plain-text `.tex` foundations that compile faithfully offline and remain legible for generations.

The AxiomaTeX mark unites both traditions in an unmistakable, ultra-simple **`A`** that can be sketched from memory in three strokes while revealing deeper mathematical craft on close inspection.

---

## 2. Mathematical Anatomy of the Mark

The emblem is grounded directly in **Euclid's *Elements* (Book I, Postulates 1–4 and Proposition 1)**—the opening construction of classical axiomatic geometry, in which an equilateral form rises from a finite straight line, a straightedge, and a compass.

| Visual Element | Euclidean Principle | Role in the Logo |
| :--- | :--- | :--- |
| **Dashed Left Curve** (`5` tapered dashes) | **Postulate 3** — *To describe a circle with any center and radius* | Represents the auxiliary compass sweep locating the apex. Its dashes taper progressively upward and extend past the crossing, echoing mathematical diagrams where dashed strokes denote construction geometry. |
| **Solid Descending Leg** | **Postulate 1** — *To draw a straight line from any point to any point* | A poised, hand-ruled straightedge stroke anchored from the crossed apex to the baseline, contrasting solidity (the finished edge) against the dashed compass trace. |
| **Rising Extended Crossbar** | **Postulate 2 & 4** — *To extend a finite straight line continuously, in balanced proportion* | A brisk, gently rising (`~3°`) hand-ruled straightedge stroke extending cleanly past both legs—giving the letter **`A`** human momentum and unmistakably handwritten poise. |
| **Compass Pivot Point** (negative-space pinhole at lower-right vertex) | **Proposition I.1** — *Compass centered at the endpoint of the base segment* | A single tiny hand-punched needle pinhole dead-centered at the intersection of the right straightedge leg and crossbar—marking the exact point where the compass needle rested to sweep the dashed left arc. |
| **Drafting Crossing Breaks** (`~5px` gaps) | **Classical geometric drafting convention** | The dashed compass arc stops cleanly short of the solid crossbar and solid right leg, preventing strokes from fusing at intersections and keeping the dashed/solid contrast razor-clear in **1-color Monochrome**. |
| **Hand-Inked Paper-Grain Edges** | **Living pencil & pen craft** | Every solid stroke, dash, and pinhole is authored as a pure deterministic vector contour with fine-grain graphite micro-tooth (`±0.66px` edge variation) and chiseled hand-cut ends—bold and crisp at `16×16px`, unmistakably hand-drawn when zoomed in. |

---

## 3. Official Mauve Color System

The logo stays strictly within AxiomaTeX's default **Tailwind v4.2 Mauve** palette (verified for contrast parity across light, dark, and Windows surfaces):

| Role | Token / Name | Hex | Usage |
| :--- | :--- | :--- | :--- |
| **App Badge Surface** | Deep Mauve (`mauve-800`) | `#463947` | Rounded-square app icon container (`rx="56"` on `256×256`) and Dark Store Box Art canvas. |
| **Solid Straightedge Strokes** | Soft White (`mauve-50`) | `#fafafa` | Descending right leg and rising extended crossbar on the dark badge. |
| **Dashed Compass Arc** | Mist Mauve (`mauve-300`) | `#d7d0d7` | Five progressively tapered compass construction dashes on the dark badge. |
| **Windows Store Tile Background** | Paper Mauve (`mauve-100`) | `#f3f1f3` | `package.json` `build.appx.backgroundColor`, light in-app chrome, and Light Store Box Art canvas. |
| **Standalone Light Variant** | Deep Mauve + Muted Mauve | `#463947` / `#8b788e` | Optional unbadged mark on light `#f3f1f3` or white editorial backgrounds. |
| **1-Color Monochrome Ink** | Deep Mauve-Ink (`mauve-950`) | `#1d161e` (or `#000000` / `#ffffff`) | Single-color print, documentation, and high-contrast stamps. Because of the `~5px` drafting crossing breaks and masked compass pivot pinhole, every structural detail remains legible in pure monochrome. |

---

## 4. Technical Design Rules & Asset Pipeline

### Pure Deterministic Vector Geometry (No SVG Filters)
Rather than relying on SVG noise filters (`<feTurbulence>` / `<feDisplacementMap>`), which render inconsistently across SVG engines and can soften small icon sizes, the fine-grain pencil edge texture is baked directly into clean closed `<path>` contours inside [`desktop/icon.svg`](../desktop/icon.svg). The compass pivot pinhole uses a crisp `<mask>` (`id="axiomatex-compass-pivot"`) so it punches true negative space through the straightedge intersection.

### Canonical Brand Assets & Regeneration
All derived raster icons, the 7-size Windows `.ico`, and all five Microsoft Store MSIX tiles are generated deterministically from [`desktop/icon.svg`](../desktop/icon.svg):

| Asset Path | Format & Dimensions | Purpose |
| :--- | :--- | :--- |
| `desktop/icon.svg` | `256×256` SVG | Canonical vector master. |
| `app/src/main/assets/brand-icon.svg` | `256×256` SVG | Byte-identical renderer mirror. |
| `desktop/icon.png` | `512×512` 32-bit RGBA PNG | Electron `BrowserWindow` window icon. |
| `app/src/main/assets/brand-icon.png` | `512×512` 32-bit RGBA PNG | Byte-identical in-app topbar `.brand-mark` (`21×21px` desktop) & favicon. |
| `desktop/icon.ico` | Multi-size 32-bit PNG-in-ICO (`16, 24, 32, 48, 64, 128, 256`) | Windows executable (`AxiomaTeX.exe`), NSIS installer, and uninstaller icon. |
| `desktop/appx/StoreLogo.png` | `50×50` RGBA PNG (`42×42` centered mark) | Microsoft Store app list & package logo. |
| `desktop/appx/Square44x44Logo.png` | `44×44` RGBA PNG (`40×40` centered mark) | Windows taskbar / small app list tile. |
| `desktop/appx/Square150x150Logo.png` | `150×150` RGBA PNG (`120×120` centered mark) | Windows Start medium tile. |
| `desktop/appx/Wide310x150Logo.png` | `310×150` RGBA PNG (`120×120` centered mark) | Windows Start wide tile (`#f3f1f3` package background). |
| `desktop/appx/LargeTile.png` | `310×310` RGBA PNG (`220×220` centered mark) | Windows Start large tile. |

To rebuild and self-verify every derived binary asset natively on Windows (with zero external Python or Inkscape dependencies):

```powershell
node tools/generate-brand-icons.cjs
```

*(On Linux/macOS with Inkscape and Pillow installed, `python3 tools/generate-brand-icons.py` provides the equivalent fallback pipeline.)*

---

## 5. Brand Integrity & Fork Notice

Under AxiomaTeX's Path A licensing model (see [`TRADEMARKS.md`](../TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](../BRANDING-LICENSE.txt)), anyone is welcome to study, modify, and compile the open-source codebase under GNU AGPL-3.0, while the **AxiomaTeX** word mark and this **Hand-Constructed Euclidean Compass & Straightedge `"A"`** logo remain exclusive brand assets of **Juan Samuel A. Ordonio (`SertackerTex`)**. Redistributed forks or unofficial builds must replace all icon files listed above with their own original artwork.
