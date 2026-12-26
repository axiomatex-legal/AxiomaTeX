# AxiomaTeX Brand Identity & Logo Concept

**Canonical Vector Master:** [`desktop/icon.svg`](../desktop/icon.svg) (mirrored byte-for-byte in [`app/src/main/assets/brand-icon.svg`](../app/src/main/assets/brand-icon.svg))  
**Owner:** Juan Samuel A. Ordonio (`SertackerTex`)  
**Rights & Trademark Policy:** Source code is licensed under GNU AGPL-3.0 ([`LICENSE`](../LICENSE)); the AxiomaTeX name, logo, and icon assets are exclusive trademarks governed by [`TRADEMARKS.md`](../TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](../BRANDING-LICENSE.txt).

---

## 1. Origin & Philosophy

> *"Before any theorem is typeset in permanence, it begins on textured paper—with a precision compass resting over the sheet, casting a crisp shadow across the draft while graphite sweeps an arc into place. A light broken trial pass feels out the curve across the paper's tooth before the finished stroke commits; a machined caliper arm locks the span around an open circular pivot and grounds its steel needle cleanly on the page. Rendered in zero-gradient editorial flat linework on an open transparent field, the AxiomaTeX mark is a quiet reminder to build mathematical ideas that endure: pairing tactile human intuition with disciplined, plain-text LaTeX foundations meant to stay clear and readable across decades."*

Mathematics has always lived at the intersection of two enduring crafts:

1. **Tactile discovery on paper:** Every proof begins as an active geometric construction—a compass sweeping an arc over cold-press drafting paper, leaving subtle broken dry-lead trial passes and natural paper-grain tooth where graphite catches raised paper fibers and skips recessed valleys.
2. **Precision & permanence in plain text:** Once discovered, mathematical thought deserves a calibrated, local, open plain-text `.tex` instrument that compiles faithfully offline and stays crisp across generations.

The AxiomaTeX mark unites both halves in a single, unmistakable **`A`** on a **100% transparent background**—removing any enclosing badge box so the drafting compass, its hand-drawn pencil arc, and its crisp architectural Mauve shadow sit directly on every light toolbar, dark desktop surface, and Windows Start tile as though laid directly on the workspace itself.

---

## 2. Mathematical & Visual Anatomy of the Mark

The emblem is rooted in **Euclid's *Elements* (Book I, Postulates 1–4 and Proposition 1)**—the opening straightedge-and-compass construction of classical axiomatic geometry—expressed through **Editorial Flat Linework** (flat solid Tailwind v4.2 Mauve color planes framed by crisp `#2a212c` editorial ink contours, with zero gradients):

| Visual Element | Euclidean & Craft Principle | Role in the Logo |
| :--- | :--- | :--- |
| **Hand-Drawn Cold-Press Pencil Arc** (`#axiomatex-pencil-arc`) | **Postulate 3** — *To describe a circle with any center and radius* | Forms the sweeping left leg of the **`A`**. Built from zero-blur flat Mauve graphite planes (`#9b8b9e`, `#6e5e71`, `#463947`, `#2a212c`) masked by woven cold-press cotton-paper grain valleys and flanked by subtle, asymmetrical broken dry-pencil trial passes (`#78687b` / `#6c5c6f`)—reading authentically as real pencil drawn **on** textured paper while matching the compass's crisp flat editorial illustration language. |
| **Machined Drafting Compass Leg & Steel Needle** (`#axiomatex-compass`) | **Postulate 1** — *To draw a straight line from any point to any point* | Forms the crisp descending right leg of the **`A`**. Features flat solid Mauve-700/800 planes (`#594c5b`, `#746477` lit edge strip, `#463947` recessed tapered flute), uniform `#2a212c` editorial ink contours, and a sharp two-tone flat Mist-Mauve conical steel needle (`#e6e0e7` / `#bfb4c1`) terminating in a clean unencumbered tip. |
| **Slotted Horizontal Caliper Beam** (`#axiomatex-compass`) | **Postulate 2 & 4** — *To extend a finite straight line continuously, in calibrated proportion* | Forms the slightly rising crossbar of the **`A`**, extending cleanly past both legs with an open transparent stadium caliper slot (`#axiomatex-compass-bar-mask`) and a crisp flat `#2a212c` overlap cast shadow directly beneath the vertical leg. |
| **Open Circular Pivot Hub** (`#axiomatex-compass-pivot`) | **Proposition I.1** — *Compass anchored around a fixed geometric joint* | Concentric flat Mauve rings (`#79697b` outer, `#463947` inner) with a true masked transparent center bore where the vertical compass leg and slotted caliper beam articulate. |
| **Crisp Architectural Mauve Shadow** (`#axiomatex-compass-shadow`) | **Depth separation: tool above page, arc flat on page** | A realistic, perspective-projected `#463947` Deep Mauve cast shadow falling across the pencil arc beneath the compass—constructed strictly with **zero gradients** via three unified, zero-seam group-opacity silhouettes (`0.16` tight penumbra, `0.34` crisp umbra, `0.22` near contact) with light passing cleanly through both the stadium caliper slot and open pivot bore. |
| **100% Transparent Background** | **Open paper-plane presence** | No rounded-square container badge: the compass, pencil arc, and Mauve cast shadow float cleanly on any UI chrome, document surface, or Windows tile (`corners alpha === 0`). |

---

## 3. Official Mauve Color System

Every fill, editorial ink line, dry-pencil fiber, and shadow layer stays strictly within AxiomaTeX's default **Tailwind v4.2 Mauve** palette (verified across AxiomaTeX default `#f6f5f6` / `#f3f1f3`, Pure White `#ffffff`, Dark 1 `#29312e`, and Dark Mode `#1d161e`):

| Role | Token / Name | Hex | Usage |
| :--- | :--- | :--- | :--- |
| **Editorial Ink Contour** | Mauve Ink (`mauve-900`) | `#2a212c` | Crisp uniform editorial outlines on the compass hands, overlap cast shadow, and primary graphite spine. |
| **Caliper Beam, Flute & Shadow** | Deep Mauve (`mauve-800`) | `#463947` | Horizontal slotted caliper beam, recessed leg flute, inner hub ring, deep pencil strokes, and all three unified layered-opacity perspective shadow passes. |
| **Compass Leg Body** | Accent Mauve (`mauve-700`) | `#594c5b` | Primary flat fill of the vertical drafting compass leg (matches AxiomaTeX's default UI `--accent`). |
| **Lit Compass Planes & Hub** | Muted / Mid Mauve (`mauve-500`–`600`) | `#746477` / `#79697b` / `#5d4f60` | Flat lit edge strips on the compass leg and caliper beam, outer pivot ring, and mid-tone broken dry-pencil trial passes (`#78687b` / `#6c5c6f`). |
| **Cold-Press Graphite Band** | Soft Mauve (`mauve-400`) | `#9b8b9e` / `#a494a7` | Flat cold-press pencil underlay and dry-tooth shoulder flakes—maintaining clear arc legibility on dark surfaces (`#29312e` and `#1d161e`). |
| **Conical Steel Needle** | Mist Mauve (`mauve-200`–`300`) | `#e6e0e7` / `#bfb4c1` | Crisp two-tone flat lit/shaded facets of the precision needle tip. |
| **Windows Store Tile / Dark Box Canvas** | Paper Mauve / Deep Ink (`mauve-100` / `mauve-950`) | `#f3f1f3` / `#1d161e` | `package.json` `build.appx.backgroundColor` and Light Store artwork (`#f3f1f3`); Dark Store marketing artwork canvas (`#1d161e`). |

---

## 4. Technical Design Rules & Asset Pipeline

### Strict Zero-Gradient, Zero-Arc-Blur Flat SVG Architecture
- **Zero Gradients (`0` `<linearGradient>`, `0` `<radialGradient>`):** Every visual surface on the compass, pencil arc, and shadow uses pure solid Mauve fills and explicit SVG compositing.
- **Zero Blur on the Pencil Arc:** `#axiomatex-pencil-arc` uses zero `<feGaussianBlur>` filters; its cold-press paper texture is carved cleanly with deterministic vector grain masks (`#axiomatex-arc-band-grain`, `#axiomatex-arc-ink-grain`, `#axiomatex-arc-trial-grain`), keeping edges crisp at every zoom level.
- **Unified Zero-Seam Perspective Shadow:** `#axiomatex-compass-shadow` composites the caliper bar, vertical leg, and pivot hub inside unified group-level `opacity` layers (`0.16`, `0.34`, `0.22`) with `filterUnits="userSpaceOnUse"` and `maskUnits="userSpaceOnUse"` (`0 0 256 256`), guaranteeing zero overlap darkening at the pivot joint and zero bounding-box clipping.

### Canonical Brand Assets & Regeneration
All derived raster icons, the 7-size Windows `.ico`, and all five Microsoft Store MSIX tiles are generated deterministically from [`desktop/icon.svg`](../desktop/icon.svg):

| Asset Path | Format & Dimensions | Purpose |
| :--- | :--- | :--- |
| `desktop/icon.svg` | `256×256` SVG | Canonical zero-gradient editorial flat vector master. |
| `app/src/main/assets/brand-icon.svg` | `256×256` SVG | Byte-identical renderer mirror. |
| `desktop/icon.png` | `512×512` 32-bit RGBA PNG (transparent) | Electron `BrowserWindow` window icon. |
| `app/src/main/assets/brand-icon.png` | `512×512` 32-bit RGBA PNG (transparent) | Byte-identical in-app topbar `.brand-mark` (`21×21px` desktop) & favicon. |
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

Under AxiomaTeX's Path A licensing model (see [`TRADEMARKS.md`](../TRADEMARKS.md) and [`BRANDING-LICENSE.txt`](../BRANDING-LICENSE.txt)), anyone is welcome to study, modify, and compile the open-source codebase under GNU AGPL-3.0, while the **AxiomaTeX** word mark and this **Editorial Flat Linework Euclidean Compass & Hand-Drawn Pencil Arc `"A"`** logo remain exclusive brand assets of **Juan Samuel A. Ordonio (`SertackerTex`)**. Redistributed forks or unofficial builds must replace all icon files listed above with their own original artwork.
