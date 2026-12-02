# Drawing vector export verification

## Scope

The implementation is in `app/src/main/assets/drawing-export.mjs` and `drawing-vector-math.mjs`. It uses the established drawing model and the bundled PDF.js and pdf-lib distributions. No service, additional dependency, system font substitution, or native routing change is required by these modules. The drawing panel continues to own revision checks, vault tokens, save dialogs, and user-visible errors.

The exported formats are SVG and PDF. PNG export and note insertion continue through the existing panel path. The drawing project is normalized into an independent snapshot before asynchronous work. Mathematical artifacts are resolved for that snapshot and reused without recompilation by the exporter.

## Results

- `node-tests.txt`: 12 passing tests, including all eight existing real TeX fragment pages, vector path validation, exact flood-fill run coverage, eraser ranges at 2,000 drawing objects, cancellation, stale geometry and outline provenance, raster-source detection, the composition-work bound, and large empty exports that allocate no raster canvases.
- `report.json`: 26 real browser SVG/PDF comparisons across ordinary geometry, degenerate shapes, sequential overlapping erasers, layers, flood fill, white ink and crop, legacy text, empty output, forced complex-fill fallback, full-canvas output, 600 alternating drawing/erasing steps, duplicate math artifacts, and four freshly compiled mathematical labels. Chromium version is recorded in the report.
- Three additional browser checks cover immutable export snapshots, cancellation during preparation, and the composition guard on a large drawing and on the same operations restricted to a small used corner.
- The freshly compiled labels exercise a custom macro, expectation brackets, superscripts/subscripts, a radical, fractions, a sum, a matrix, an integral, and explicit color. SVG output contains glyph paths and no image elements for these mathematical labels. Private linked-note IDs do not appear in exported SVG.
- `pdf-cross-renderer.json`: independent Poppler rendering checks of erasure and the new mathematical PDF, plus a `pdffonts`/`pdfimages` audit. The mathematical PDF has eight embedded Type 1 font subsets and no raster images. Its four pages of source fragments are embedded with one shared object-copy pass; the final drawing PDF is 76,016 bytes in this fixture.
- SVG and PDF results use identical dimensions and actual-ink bounds. PDF page dimensions equal drawing pixels × 0.75 points, corresponding to 96 drawing pixels per inch.
- No browser JavaScript errors or external network requests occurred in the browser test.

The browser compares premultiplied RGBA pixels with the existing Canvas renderer. It allows small rasterizer and font-hinting differences rather than requiring byte-identical antialiasing. Sequential eraser coverage has a stricter check so independently masking overlapping earlier shapes cannot pass unnoticed. The independent Poppler comparison avoids relying on only one PDF renderer.

## Fidelity and format details

Erasers mask the accumulated artwork at the correct point in their own layer. Later drawing remains visible. Masks are transparent; they are never implemented as white strokes. Chronological erase stages are represented without copying the whole artwork into an unbounded number of application canvases. Visible locked layers export normally; hidden layers and editor grid/snap guides do not affect output or cropping. Empty visible layers do not trigger raster clear-and-blit work.

Flood-fill selection reuses the model's scanline callback and color/alpha tolerance. Equal runs are merged into exact pixel-edge rectangles. A complex fill can switch to a cropped image of the selected region, while its surrounding shapes remain vectors. This is explicitly reported as mixed output.

Ordinary drawing text retains its existing platform-selected Arial/Helvetica appearance through an isolated cropped image. The application does not have the selected system font's embeddable bytes and does not silently substitute a different font. This case is also explicitly reported as mixed output. Mathematical labels instead use their original embedded-font PDF and offline glyph outlines.

The SVG adapter supports the vector paths, transforms, clipping, fill/stroke colors, alpha, and embedded-font text used by the tested TeX fragments. It rejects unsupported PDF painting operations with an actionable message to use PDF export. It does not hide a bitmap inside an SVG and call that vector mathematics. PDF embeds the original mathematical PDF content. If that source contains an image, PDF output is identified as mixed. Original source images are distinguished from a rasterized replacement of vector mathematics.

Outlines are reused only when created by this adapter for the exact retained PDF bytes, page, dimensions, and crop. A batch session keeps at most two parsed PDF documents, serializes reads before eviction, and destroys its workers/documents on completion or cancellation. SVG preview artifacts from the mathematical-label renderer can be reused directly after this provenance check. Batched PDF page embedding shares font subsets instead of copying the same subset for every label.

SVG rectangle strokes use explicit closed paths so a saved zero-width or zero-height rectangle does not vanish on export. PDF ellipses use eight cubic arcs; this reduces the conventional four-arc approximation error for large on-canvas circles.

## Explicit bounds

The existing drawing model limits remain in force. Vector-specific bounds are:

- 32 MiB maximum final SVG or PDF bytes.
- 20,000 captured fill runs before the bounded image fallback, shared with accumulated simple fill rectangles in an export.
- 32 MiB per retained mathematical PDF; 200,000 PDF operations and 2,000,000 outline coordinates per mathematical SVG conversion; 24,000,000 generated SVG characters per mathematical fragment.
- 256,000,000 **drawing-pixel stages** for isolated eraser compositing: actual cropped export width × height × the sum of required sequential composite stages. Ordinary layers without effective later erasure do not count as isolated erase stages. A 600-stage drawing using a small corner is allowed even if the editable canvas is large.

The compositing bound limits unusually costly exported drawing structures. It is not a promise about an external viewer's memory consumption or arbitrary zoom level. Above the bound, export returns a clear error suggesting PNG or fewer visible layers. The editable project and PNG feature remain available. The large browser fixture fails before vector construction in under one second in the recorded runs. The same operations with a small used crop export successfully.

## Reproduction

```sh
node --test tests/drawing-export-v30.test.mjs
AXIOM_TEST_CHROMIUM=/path/to/chromium node tools/test-drawing-vector-v30.mjs
```

The browser harness uses the project's pinned Playwright runtime and blocks every nonlocal request. It exercises Canvas and the real bundled TeX compiler, SVG decoding, and the bundled PDF.js renderer. It does not claim a Windows native dialog or installer test; those are separate release checks.
