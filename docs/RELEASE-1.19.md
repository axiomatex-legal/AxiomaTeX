# AxiomaTeX 1.19 — Rehearsal, mathematical drawings, and faster Render documents

AxiomaTeX 1.19 adds the three selected proposals—presentation rehearsal, mathematical drawing labels linked to notes, and drawing layers/snapping/vector export—and improves the preparation, compilation, and display of long Render documents. The application still has three main modes: **Note Taking**, **Beamer**, and **Render**. Rehearsal belongs to Beamer; drawing uses the existing drawing pane.

This release retains the existing workspace controllers, mode and note routing, native bridge, local vault storage, document compiler, save transactions, and error reporting. Existing features remain available. The implementation adds helpers to those established paths; it does not replace the editor, introduce a new application framework, or change the LaTeX engine.

## 1. Presentation rehearsal in Beamer

### Start a practice session

Open a Beamer presentation and its **Slides** preview, compile it, and choose **Rehearse**. Use **Timing targets** to set an overall duration, optional slide targets, and optional named sections, then choose **Start**. The view displays the current PDF page alongside a next-page preview and the speaker notes captured for that slide. **New rehearsal** begins another run. The **Start from current page** option supports practicing a particular part of a talk.

The rehearsal toolbar provides **Pause**, **Resume**, and **Finish**. Arrow keys move through PDF pages when the preview has focus; **P** pauses or resumes. Text fields retain their ordinary editing keys. The ordinary **Present** action remains available, and the normal fullscreen presentation does not display private rehearsal controls or speaker notes.

Three clocks show total elapsed time, time on the current logical slide, and time in the current configured section. Targets show the remaining time or the amount over target. Targets are guidance; reaching one does not advance or interrupt the presentation.

### Overlays, revisits, and sections

A Beamer frame may produce several overlay pages. The rehearsal follows the actual compiled PDF and accumulates all of a frame's overlays in the same logical-slide timing bucket. Returning to a slide adds to its earlier time. Generated PDF pages that have no reliable editable frame identity are accounted for separately, rather than being silently assigned to a neighboring slide.

Timing changes at the point when the selected PDF page actually becomes available. A requested page that fails to display does not become the rehearsed slide. Pause intervals are excluded using a monotonic clock, so changing the system date does not alter the elapsed interval.

Sections are explicit named ranges with a starting and ending slide. For example, a 20-minute talk might reserve 3 minutes for background, 11 minutes for the main result, and 6 minutes for interpretation. These rehearsal ranges do not rewrite the document's `\section` commands. Their boundaries follow stable frame identities. Deleted, reversed, overlapping, or uncertain boundaries are shown for repair rather than silently attached to a different slide.

### Editing while rehearsing

A rehearsal captures a consistent set of PDF bytes, page-to-frame mappings, speaker notes, and targets. Editing the presentation pauses the run and offers a choice: continue the captured presentation or restart using the newly compiled version. This prevents an updated slide from being paired with old notes or the wrong timing bucket.

Speaker notes remain readable and selectable while the clock updates. Their DOM and scroll position are retained across timer ticks and overlay changes. A second Slides pane can still preview the presentation; it cannot take ownership of an already active rehearsal or change its clock inadvertently.

The notes panel supports the existing ordinary speaker-note form. Multiple or overlay-specific `\note` constructions stay intact in Source and receive an explicit message to read them there; the rehearsal does not flatten them into a potentially incorrect note.

### Saved results and recovery

**Finish** records the total and per-slide/section timings in **History**. The default retains ten recent results; retention is configurable from one to twenty. A history entry identifies the practiced revision but does not save another copy of the complete PDF or LaTeX source. This keeps history compact for large decks.

History and targets are stored in separate rehearsal metadata, alongside the presentation, and travel through complete-vault backup and restore. Imported frame identities are remapped through the existing restoration path. Unknown or invalid rehearsal metadata is rejected explicitly instead of being stripped during import.

If saving fails, the pending result remains available for retry. Closing the Rehearse view waits for the save to succeed. The existing unsaved-state and backup recovery workflows remain available; a failed disk write is not reported as a successful save. Deleting a finished history result persists across later close and flush operations.

### Large presentations

The existing nearby-slide strip and paged slide navigator remain in use. The new target pickers also display bounded result sets and search the complete eligible deck. Timer ticks update clock text only; they do not compile slides, rebuild the deck, save the vault, or recreate speaker-note content. Only the current and next preview pages are needed for the rehearsal view.

The final 800-slide target-dialog check rendered 162 options across three controls, within the combined maximum of 243, and opened/searched the controls in 155 ms in the test environment. This measures the target-selection UI. It does not imply that an 800-slide deck compiles in that time.

## 2. Mathematical drawing labels linked to notes

### Create and edit a label

Open **Draw +** and choose **Math label**, shown as a sigma. Click the canvas to place a label and enter an expression in **LaTeX math**, such as:

```latex
\langle X_n^2\rangle = 2Dn
```

The field accepts a mathematical expression, including commonly pasted enclosing math delimiters. **Preview** checks the expression; **Apply label** saves one editable label. Select an existing label to change its formula, size, color, horizontal alignment, or top/baseline anchor, then choose **Apply changes**. Formula changes use the established undo/redo history.

The label is typeset with the bundled LaTeX engine. Fractions, radicals, sums, matrices, and compatible custom commands are mathematical output, not plain text styled to resemble mathematics. The saved object retains the original formula. Moving, resizing, or relinking a ready label reuses its derived rendering instead of recompiling it unnecessarily.

### Link a mathematical idea to its explanation

Choose **Link note**, search the current vault, select the destination, and apply the label. **Open linked note** uses the existing routing for the selected document kind. A useful example is a drawing with a trajectory labeled `\langle X_n^2\rangle`; its link opens the note containing the second-moment derivation, assumptions, and source references.

The link stores a stable note identity. Renaming the note updates its displayed title without changing the mathematical expression. Deleting the target leaves an explicitly unresolved link that can be repaired or removed. A different note with the same title is not treated as the original target. Vault changes and delayed chooser results are checked before applying a selection.

The linked destination and the formula's **math context** are separate. Linking a label to a different explanation does not silently replace its macro definitions. This distinction matters when several notes use the same command name with different meanings.

### Mathematical context and custom definitions

When a drawing is opened from a note, Annotation Note, Render document, or Beamer frame, a new mathematical label can use that original context. The provider uses the existing preamble, local project resources, and supported declarations from that origin. A Render document continues to own its complete traditional preamble; the drawing does not add simplified package management to Render mode.

**Use default math** selects the vault's default mathematical context. **Use note context** restores the available origin. Apply the label to save a context change. If the origin was deleted, switch to a valid expression using the default context or restore the original note; these controls do not recreate a missing note.

Changing a macro or a relevant resource invalidates the derived rendering. Preview and export cache checks include the actual resource bytes, so replacing a file with another file of the same length still causes a refresh when that context is checked. This does not imply a new external filesystem watcher. A formula using references or citations requires current auxiliary information from a successful compilation of its origin. If that information is unavailable, the app asks for the original context to be compiled instead of showing a plausible but stale value.

Invalid formulas remain editable, and failed or stale rendering is marked visibly. Export waits for every visible mathematical label to have a valid rendering. It does not silently substitute the last successful result for a changed expression.

### Persistence and scope of the link

Complete-vault backup retains formulas, contexts, note targets, layers, and referenced drawing resources. Restore maps note and frame identities after the destination records have been resolved. An unresolved reference is kept unresolved even when its old identifier happens to collide with an unrelated destination note. Resources used by hidden layers are retained because those layers are still editable project content.

The note link is interactive in the drawing pane. **Insert in note** continues to insert the established static PNG figure through the image dialog. Standalone SVG and PDF exports preserve the visual figure; they do not introduce external note-opening URLs or embed private note identifiers as hyperlinks. Reopen the saved drawing project to edit its labels, layers, and links.

## 3. Drawing layers, snapping, and export

### Layers and object organization

Expand **Layers** to create, rename, duplicate, reorder, hide, or lock a layer. New objects belong to the active layer. Hidden layers remain saved but are omitted from the visible figure and its export. Locked layers remain visible and cannot be changed accidentally through ordinary object editing.

In **Select / move** mode, Shift-click objects to add them to or remove them from the selection, then use **Group**, **Ungroup**, or **Move to** a different layer. Objects must be on the same layer before grouping; use **Move to** first if needed. Alt-click can isolate an individual group member, including a mathematical label. Moving a group retains the relative placement of its components.

The eraser and flood fill operate within their layer. For example, erasing a guide in an upper layer does not remove an axis drawn in a lower layer. Reordering layers changes their visual stacking while preserving each layer's own sequence of drawing and erasing operations. The arrow and axes tools create ordinary grouped line geometry, so their output participates in the same selection, layer, undo, and export behavior.

Existing drawing projects are validated and opened on a default layer with their original object order and coordinates. Merely opening an older drawing does not rewrite the stored project. An accepted edit saves the new versioned layer format. Unknown future drawing formats are refused with an explanation rather than converted destructively.

### Snapping

Enable **Snap** and expand **Snap options** to choose:

| Option | Behavior |
| --- | --- |
| Grid | Snap to the configured drawing-pixel spacing. |
| Endpoints and centers | Align points with existing geometric targets. |
| Edges and alignment | Align object edges or centers with nearby artwork. |
| 15° angle increments | Constrain applicable drawing angles to regular increments. |

Guides show the active alignment. The tolerance follows screen distance at the current zoom, and a small hold region prevents a drag from rapidly switching between nearly coincident targets. Hold **Alt** to bypass snapping temporarily. Existing **Shift** constraints remain: 45-degree line directions and equal-size rectangle/ellipse dimensions.

Snapping is a drawing aid. Disabling it returns to free placement; it does not quantize or rearrange previously saved objects.

### PNG, SVG, and PDF

The existing export control now offers **PNG**, **SVG**, and **PDF**. **Crop output to drawing**, under **Canvas**, remains enabled by default. Output uses the visible result after layers and erasing, with up to 12 pixels of margin, limited by the original canvas boundaries; unused canvas space is omitted. The full-canvas option, transparent or white background, PNG export, and PNG insertion remain available.

| Format | What it preserves |
| --- | --- |
| PNG | The complete visible appearance at drawing-pixel resolution, using the established insertion/export workflow. |
| SVG | Vector paths for geometry and mathematical glyph outlines; scalable output without a dependency on the recipient's installed math fonts. |
| PDF | Vector geometry and the original typeset mathematical content with its embedded font material. The drawing uses 0.75 PDF points per drawing pixel. |

SVG export reconstructs mathematical outlines from the bundled PDF renderer's actual embedded fonts. PDF export incorporates the typeset vector material. The mathematical formula is not replaced with a bitmap merely because it was shown on a canvas during editing.

There are two deliberate appearance-preserving fallbacks. Ordinary legacy text uses the platform's Arial/Helvetica-compatible rendering and is retained as a small raster region so its original shaping and nonuniform resize are preserved. A complex flood-filled area may also be preserved as pixels when its exact scanline representation would exceed the vector work bound. The surrounding geometry and mathematical content remain vector artwork, and the export reports these mixed-content cases.

An uncommon mathematical PDF painting operation may not have a supported SVG outline conversion. In that case SVG export explains the limitation and directs the user to PDF; it does not silently put a PNG of the formula inside the SVG. The editor can retain a faithful raster preview for that expression, and PDF export preserves its original PDF content. If the expression itself includes source images, its PDF export is identified as mixed content.

Layer erasing is reproduced in SVG and PDF using accumulated layer composites. Treating an eraser as an independent hole in each earlier object produces incorrect overlap behavior; the exporter preserves the visible layer result instead. Very large sequences of alternating drawing and erasing can require expensive external-viewer compositing. The new vector path has an explicit drawing-pixel/stage work bound and suggests PNG or fewer visible layers if exceeded. This guard does not reduce the existing editable drawing or PNG capabilities.

An export captures a fixed drawing revision. A later drawing change, pane closure, or vault switch cannot cause a delayed export to save an unrelated result. The existing native file dialog and error reporting remain in use.

## 4. Render performance and accuracy

### The main delays addressed

The previous path could finish compiling a long PDF and then spend substantial time producing mathematical previews for a hidden Live editor before displaying the PDF. Render now generates Live fragments when that view or an explicit fragment preview needs them. Source and PDF panes do not wait for the hidden Live projection. Switching into Live still provides the existing editing and preview features.

A successful authoritative PDF is made available as soon as its document compilation completes. Source-navigation compilation and verification continue afterward, with a distinct progress message. Source navigation becomes available only after verification; early display does not treat unverified locations as exact.

Render PDF display now uses lightweight page placeholders and a bounded cache of selectable rendered pages near the viewport. Scrolling, a source-to-PDF jump, or selecting a saved highlight loads the required pages. Page release removes its canvases, text layers, and navigation/highlight overlays; returning recreates them from the same PDF. This avoids rasterizing and retaining every page of a long document just to display its beginning.

The view prepares direct physical neighbors so a word split across two pages, or an endpoint emitted on the following page, keeps the text context required for exact navigation. Neighbor preparation does not recursively rasterize the document, and an explicit jump scrolls only its requested page. The normal cache target is eight rendered pages with at most two raster jobs; current visible or selected context is protected when it requires additional pages.

Large Render pastes and replacements use one transaction through the existing textarea assistance path. A focused reproduction showed the browser's ordinary native multiline insertion stalling even in a bare textarea. The Render-specific bulk path avoids that operation while retaining exact source-edit provenance, replacement selection, the application's undo/redo history, composition handling, and source-limit checks. Other editor fields keep their established input behavior. This also covers clipboard text using LF, CRLF, or CR line endings.

Source syntax colors and line numbers retain their existing inert mirrors, but those mirrors now group complete logical lines into small blocks. The browser can reuse unchanged blocks after an edit. The actual textarea, its text, native selection, and source offsets remain the editor's authoritative state. Geometry checks cover wrapped and unwrapped text, tabs, fractional typography, positive and negative first-line indentation, mixed-direction Unicode, combining marks, blank lines, distant-line navigation, and the complete long-document fixture.

If a later LaTeX edit fails, the last successful PDF remains readable, including pages that were not previously rendered. Its source-routing actions recognize the stale source and decline to jump to incorrect offsets. Saved highlights are retained, and their pages can be loaded through the existing chooser.

### Safe compilation reuse

Render compilations reuse compatible auxiliary state within a bounded document-specific cache. Authoritative document and navigation-instrumented jobs have separate cache scopes. Preamble changes, package or resource-byte changes, vault/document identity changes, and relevant dependency changes invalidate reuse.

Every requested compilation still runs the LaTeX engine. The optimization reduces unnecessary passes when auxiliary information is already stable; it does not substitute a previous PDF for an edited document. A body edit that leaves references and contents unchanged can settle with one authoritative pass and one navigation pass.

Cold documents and structural changes may need additional passes. The compiler compares tracked auxiliary outputs until they settle, within its bounded pass count. A contents-list fixture exposed a correctness problem in the previous fixed two-pass policy: some listed page numbers were wrong. The new path takes the additional pass needed for stable references. If tracked data has still not settled after six passes, the app shows that the references need attention and does not retain that uncertain state for warm reuse.

Unrecognized generated auxiliary-file patterns use the established isolated multipass behavior. Such cases are not reported as proven convergence. The compiler's full log remains available for document-specific warnings.

The navigation PDF is still checked against the authoritative PDF across every page. Bounded concurrent verification reduces the delay without accepting a source map whose rendered text or geometry fails the existing checks. Documents using unsupported source instrumentation remain renderable, with a clear navigation limitation.

### Measured compilation results

The controlled compiler comparison used a 498,431-character traditional document with 160 research sections, mathematics, cross-references, a contents list, and multiple packages. It produced 168 PDF pages. The fixture has 8,977 entries when split on LF, including its terminating empty entry, or 8,976 logical lines under the application's source-limit convention.

| Compiler workload | 1.18 | 1.19 | Result |
| --- | ---: | ---: | --- |
| Repeated unchanged compilation, median of three | 5.174 s | 3.614 s | 30.2% less time for the complete verified result |
| Body edit with stable dependencies, median of three | 5.266 s | 3.350 s | 36.4% less time for the complete verified result |
| First cold compilation of this contents-list document | 6.334 s | 7.274 s | An additional correctness pass is required in 1.19 |

The authoritative PDF became available at a median of 0.956 s on warm repeats and 0.928 s on body edits. Cold availability was 3.942 s in this compiler-level fixture. These callback times exclude workspace preparation and actual canvas/text-layer painting; they must not be read as application first-display measurements. The complete-result times include authoritative compilation, marked navigation compilation, and all-page geometry validation.

The separate full-workspace test opened and edited that same 15-package document in duplicate Source/PDF panes. This was one observed run in the test environment, measured after browser startup:

| Complete application workload | First selectable PDF | Both panes ready with verified navigation |
| --- | ---: | ---: |
| Cold open | 7.059 s | 10.609 s |
| Replace the complete 498-KB source with a version changing the ending prose | 10.020 s | 13.479 s |

The view represented all 168 pages with lightweight placeholders and retained three active page canvases at the observation point. Neither operation compiled fragments for a hidden Live editor. The run recorded no JavaScript errors or external network requests.

Replacing the entire source remains a substantial operation: input dispatch and the resulting host layout took 8.725 s within the measured replacement interval, including a recorded 4.982-s long task. It must not be described as an ordinary keystroke or an instantaneous paste. The earlier application's diagnostic run reached a 240-s timeout without displaying a PDF page while it produced hidden Live fragments; that incomplete, diagnostic result is not a completed-render baseline for calculating a speedup ratio. See [Validation](../VALIDATION.md) for the environment, reproducible commands, and detailed evidence.

### Scope of the improvement

The engine remains bundled PDFLaTeX, and Render keeps the author's traditional document class, preamble, macros, theorem declarations, bibliography setup, and page layout. The source limit remains 10,000 logical lines and 2,000,000 UTF-16 characters. Note Taking, Annotation Notes, Beamer, drawing insertion, find/replace, syntax colors, duplicate panes, and applicable navigation tools remain available.

Compilation time still depends on package programs, image processing, document structure, hardware, and whether references have changed. A demanding graphics package or a large imported image can dominate the engine's work. These improvements do not establish compatibility with every external TeX engine, bibliography executable, unbundled package, or shell command. Existing compatible project-file and package workflows remain the way to supply local resources.

## 5. Compatibility, limits, and verification

The new metadata is additive: rehearsal data sits beside the presentation's parser-owned metadata, while drawing objects retain their existing flat-object organization with layer and optional mathematical-label fields. No vault-wide schema replacement is introduced. Restore validates and remaps the new references through the existing backup transaction.

New feature bounds include 64 drawing layers, 4,000 characters per mathematical label, batches of 24 mathematical fragments, and a derived cache with a 256-entry LRU target and a 64-MiB artifact budget. Active previews remain protected within that budget; decoded browser/GPU surfaces are separate from its byte accounting. The existing drawing limits—2,000 objects, 120,000 stroke points, 4,096 pixels per side, and 12 million canvas pixels—remain. Rehearsal supports the existing 2,000-frame source bound, up to 20,000 mapped PDF pages, 200 configured section ranges, and at most 20 retained history entries within its metadata budget. These limits are independent of the existing aggregate vault budget.

Verification covers the actual bundled LaTeX compiler and PDF renderer as well as pure model tests. It includes rehearsal overlays and save recovery, real mathematical previews and exports, layer/eraser pixel comparisons, old drawing migration, strict backup identity remapping, offscreen PDF navigation and saved highlights, stale and cancelled jobs, and long-document convergence/performance. [Validation](../VALIDATION.md) identifies fresh 1.19 results separately from historical evidence.

### Installing and keeping an earlier release

The Windows package retains the application's existing per-user installation identity and profile location. Close the current application and make a complete backup before updating. Run the included 1.19 installer under the same Windows account. New drawing edits use the versioned layer format; an earlier application cannot be assumed to understand that newer content. Keep the pre-update backup if retaining the option to return to an older release.

The Windows installer is unsigned. Its payload, runtime, ASAR dependencies, version metadata, and extraction are checked against the frozen source. Native Windows installation, launch, upgrade, and uninstall are not executed in the available Linux environment. Actual Linux Electron checks and package-structure checks are documented separately; they are not presented as Windows execution.

The complete source kit includes the implementation, retained third-party notices and source, reproducible build tools, focused test harnesses, and release evidence. See [Windows build instructions](../WINDOWS-BUILD.md) and [README](../README.md) for setup and the retained application workflows.
