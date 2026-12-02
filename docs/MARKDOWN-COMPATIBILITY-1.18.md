# Linked Markdown compatibility in AxiomaTeX 1.18

Markdown import creates editable LaTeX notes and keeps the exact original text with each imported note. The original can be downloaded from **Import Markdown → Original Markdown copies**, and it remains in a complete vault backup. Existing notes keep their identities; title collisions receive an import suffix and links between the imported notes follow those new titles.

## Compatibility matrix

The following behaviors are covered by the source, native import, browser and PDFLaTeX tests listed below. “Preserved” means the original Markdown remains available; it does not imply that an external theme, plugin or HTML runtime is reproduced.

| Markdown feature | Behavior in 1.18 | Evidence |
| --- | --- | --- |
| `[[Note]]`, `[[Folder/Note]]`, aliases and normal relative `.md` links | Resolve to canonical imported note titles. Explicit `./` and `../` paths stay relative to the source file; folder-qualified wiki paths are relative to the selected notes folder. Ambiguous basenames remain unresolved with a message. | `markdown-compatibility-v29`, existing `markdown-embeds-v28` |
| `#Heading`, `#^block-id`, URL-encoded selectors | Keep editable heading/block anchors and the original selector. An embed reads the current target section rather than a stored copy. A heading or block must resolve uniquely. | `markdown-compatibility-v29`, existing `markdown-embeds-v28` |
| `![[Note]]` and selected note sections | Remain dynamic references. Imported references start with a pending PDF choice unless they already contain an explicit `{pdf=include}` or `{pdf=omit}` suffix. | `markdown-compatibility-v29`, `embed-corrections-v29` |
| Local PNG/JPEG images | Inline and reference-style Markdown images become figures with captions. Wiki images retain a reference to the canonical copied attachment and require a PDF inclusion choice. The desktop reader finds reference images, encoded names and balanced parentheses. | `markdown-compatibility-v29`, `native-markdown-v29`, PDFLaTeX fixture |
| PDF links and page references | Retain the file reference and `#page=2` selector. Import the PDF as a managed document before resolving or including it. A Markdown folder import does not silently turn its PDF files into managed documents. | `markdown-compatibility-v29`, existing `markdown-embeds-v28` |
| Frontmatter title, aliases and tags | Read common quoted/unquoted scalars, flow lists and indented lists. Quoted commas and doubled apostrophes remain part of a value. The full original frontmatter, including unknown/custom fields, remains available. | `markdown-compatibility-v29` |
| Inline tags | Keep readable literal text such as `#research/topic`. Frontmatter tags remain metadata; inline tags are not converted into a separate tag object or external tag workflow. | `markdown-compatibility-v29` |
| Inline/display mathematics and explicit LaTeX | Keep supported TeX runs intact, including multiline mathematics. Code blocks containing TeX remain literal code. | `markdown-compatibility-v29`, existing `markdown-import-v21`, PDFLaTeX fixture |
| Callouts, nested callouts and folds | Become source-backed callout records. `-` starts folded in Live; `+` and the default start expanded. Nested cards and cards inside lists keep exact source ranges. A fold is a Live view choice, so it does not hide source content from PDF output. | `markdown-compatibility-v29`, PDFLaTeX fixture |
| Named and inline footnotes | Convert to LaTeX footnotes with supported inline emphasis and math. Indented continued definition text is retained. Repeated named references currently produce separate footnotes rather than shared numbering. | `markdown-compatibility-v29`, PDFLaTeX fixture |
| `%% comments %%` and HTML comments | Closed comments become non-typeset LaTeX comments, even across blank lines or apparent headings and reference definitions. Comment markers inside literal code stay literal. Unfinished comments are retained visibly with a warning. | `markdown-compatibility-v29`, `native-markdown-v29`, PDFLaTeX fixture |
| Bold, italic, highlight, code, headings, lists and rules | Convert to editable LaTeX. Highlights use underlining. Inline code and fences preserve literal syntax. Ordered lists retain their starting number. | `markdown-compatibility-v29`, existing `markdown-import-v21`, PDFLaTeX fixture |
| Tables | Preserve left/center/right column alignment, inline formatting and escaped wiki alias pipes. Column widths include cell padding. Extra cells remain in the last column with a warning rather than being dropped. | `markdown-compatibility-v29`, PDFLaTeX fixture |
| Standard task items | `[ ]` and `[x]` become unchecked and checked symbols in lists. Other status marks remain literal text. | `markdown-compatibility-v29`, PDFLaTeX fixture |
| External links and angle-bracket autolinks | Become explicit `hyperref` links, using the application's bundled resources. | `markdown-compatibility-v29`, PDFLaTeX fixture |
| Strikethrough, custom HTML and plugin directives | Exact originals remain available. Strikethrough currently uses italic text with a warning; HTML and plugin directives appear as literal text. Arbitrary plugin code, queries and HTML applications are not executed. | `markdown-compatibility-v29` |
| Unsupported images/media | Missing images remain readable references with import details. GIF, WebP and SVG should be converted to PNG/JPEG before being included. Audio/video players and remote image downloading are not provided by this importer. | Existing native/import suites; preserved-original contract |

The source reference grammar requires plain-text targets and labels. The embed chooser rejects a result that would become a TeX comment or math run, such as a label containing a raw percent sign or dollar delimiter. It keeps the chooser and current source intact so the label can be corrected. Import conversion may simplify source delimiters in labels while retaining their exact original Markdown.

## Embedded content in PDFs

Included content appears between dashed separators, with readable gray text that inherits the surrounding font family, size and style. The heading is unboxed and underlined. **Heading / display label** edits the existing reference alias; an empty alias uses the current source label. Live still displays the source identity and offers its existing navigation and editing actions.

Use the Live card's **Heading & PDF** button to edit that heading and its inclusion choice. Numeric image aliases such as `200` or `200x100` remain in source, but do not replace the filename heading; this version fits embedded images to the available PDF region rather than reproducing pixel dimensions from another Markdown renderer.

Long headings can wrap, including an uninterrupted 400-character label. Generated headings escape TeX punctuation. Their generated PDF positions map back to the complete editable reference; they do not become a second editable copy of the source note. The include/omit choice remains explicit and unchanged when a heading is edited.

Nested theorem declarations share one document-level registry. Conflicting definitions of the same environment produce an actionable error for the affected embed instead of silently changing an earlier theorem's name. Identical declarations are emitted once. Ordinary local command definitions retain their local scope.

## Resources, history and limits

Portable backups collect resources from current source, real preambles and shared declarations, historical note snapshots and captured effective preambles, and project files. Retained original Markdown, prose filename examples, comments and literal code do not create false image requirements. A missing image that is actually used by current or historical content still prevents a purported complete backup. Backup failure does not rewrite note source, original Markdown or existing image bytes.

A history restore that replaces a note record inside the same vault array now refreshes the shared embed resolver immediately. The current Live card, dependency signature and PDF expansion use the restored source and preamble without a restart.

The shared document limits are **2,000,000 UTF-16 characters and 10,000 lines per note**, checked on both the original Markdown and its converted source. A normal final newline terminates the last line. An import batch is limited to 2,000 notes and 12 million original characters before conversion; the final notes, originals and existing vault must still fit the vault's serialized size limit. Images keep the existing 300-file, 20 MB per-image and 60 MB total limits. Unsafe paths and symlinks retain the existing rejection rules.

## Reproducing the checks

Run the Node regression files with `node --test`:

- `tests/embed-corrections-v29.test.mjs`
- `tests/active-resources-v29.test.mjs`
- `tests/markdown-compatibility-v29.test.mjs`
- `tests/native-markdown-v29.test.cjs`

Run `node tools/test-embed-engine-v29.mjs` for seven real bundled PDFLaTeX cases. It writes PDFs, logs, extracted text and a report under `tests/v29-embed-engine/`. The cases cover inherited font and color, long headings, literal title punctuation, nested theorem conflicts and identical declarations, a custom full document, and a combined Markdown document. The successful checked outputs contain no overfull horizontal boxes.

Run `node tools/test-embed-ui-v29.mjs` for the real browser workflow checks. It verifies that invalid headings leave source untouched, editing a heading preserves the source identity and PDF decision, and same-array history replacement refreshes the rendered card and generated PDF source. See `tools/BROWSER-TESTS.md` for browser setup. The original import, embed, source-map and rollback suites remain part of regression verification.
