# Live source navigation evidence

The supplied outer-measure note is 7,653 UTF-16 code units, with SHA-256 `d0110ce240382aad80cb6e8c85d3749fc0cf274e3c82c3c6a5abd3e69fa6b2d9`. The embedded Heine–Borel note is 200 code units, with SHA-256 `5f3e8fa289b107d2bb89dea77d549aa1468e343d402341baad73cf510a00010e`. The fixture files retain the supplied text. All actual browser checks verify unchanged canonical source and exact DOM serialization.

## Independent coordinate oracle

`tools/test-live-navigation-v32.mjs` runs the production PDFLaTeX and PDF.js pipeline. Its click positions come from printed PDF text runs, embedded-font character advances, and the actual raster crop. Expected source offsets come from independently identified literal source words or explicit command occurrences. The oracle does not use cursor-map source offsets to select click coordinates.

The expanded harness has 55 physical click checks: five generated-heading/title/body cases, 14 explicit positions in the supplied note including mathematical commands, and 36 unique literal prose words distributed across rendered fragments. Separate checks verify focusout collapse and subsequent repaint, for 57 checks in total.

## Reproduced defects

- The existing renderer discarded the complete cursor map of an environment containing an embed. Five tested host positions in the final `enumerate` jumped to different source locations, including text before the embed.
- A correct source selection could become invisible when revealing a tall fragment changed its height.
- Generated theorem/proof labels could consume matching literal body characters during alignment.
- The standard `inf` operator and the note's literal zero-argument `eps` alias lacked command-span mappings.
- Collapsing revealed source retained a pixel scroll offset that no longer represented the same passage.
- Restoring source offset zero could select a zero-length text node with no caret rectangle.
- Immediate collapse geometry depended on whether reconstructed images had decoded. The existing `height:auto!important` rule meant that an image without its intrinsic ratio could temporarily measure zero height. The final image-ratio reservation is verified separately by the root scroll workflow and by the final actual navigation run.

The first recorded baseline is `../v32-live-navigation-baseline/report.json`. `report.json` in this directory retains the subsequent image-decode timing failure; it is intentionally not overwritten. The final passing run is recorded in a separate final verification directory.

## Source correspondence limits

The correction preserves the existing bounded alignment. The complete-table path still uses at most four million cells; the long path retains its 60-glyph lookahead and 600-source-character search window. Its string-search positions are translated from UTF-16 into code-point indices, with explicit forward progress. A five-second isolated-process regression protects against a recurrence of the supplementary-character stall found during development.

Generated heading hints are restricted to verified standard environment openers and their supported optional-title forms. User-owned environments, detected counter seeding, changed proof names, and detected language packages withhold the default hint. Literal zero-argument aliases use the existing lexical context scanner, preserve invocation source spans, and have an eight-level/256-character expansion bound. Unsupported definitions invalidate earlier safe meanings. The mapper does not execute arbitrary TeX programs, parameter macros, or diagram construction commands.

The alias cache is keyed by effective definition context. A representative read-only audit with two preamble definitions, one local definition, and 400 invocations in a 2.6 KB source took approximately 9.2 ms and incurred three parser cache misses despite 403 context requests. Synthetic fragments containing 100/200 interleaved redefinitions took approximately 59/159 ms because each distinct definition context displaces the parser's single-source cache. This declaration-heavy limitation remains; the supplied fixture has no such local redefinition pattern. These timings describe diagnostic runs, rather than a cross-device performance guarantee.

## Typesetting and data integrity

`compile-input-integrity.json` confirms that both fragment compilation inputs for the supplied note are byte-identical to the released baseline. Source-to-pixel correspondence is computed after the existing rendering pipeline. No source replacement, compiler-input rewrite, or note-math correction is part of this work.
