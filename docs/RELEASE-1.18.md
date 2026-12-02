# AxiomaTeX 1.18 — Release guide

This release extends the supplied 1.17 application with a separate traditional LaTeX mode, tighter drawing output, improved embedded content, new slide and research tools, and corrections to the reviewed defects. It retains the existing editor, workspace controllers, native bridge, vault format, transactions, and failure reporting. Existing Note Taking and Beamer capabilities remain available.

The application now has three main modes:

| Mode | Source and purpose | PDF behavior |
| --- | --- | --- |
| **Note Taking** | Connected notes, mathematics, annotations, and the established convenient package and definition tools. | Uses the existing note document builder and appearance controls. |
| **Beamer** | Presentations with managed frames, slide controls, editable LaTeX, and presentation presets. | Uses the established whole-deck compiler and frame/page mapping. |
| **Render** | A complete traditional LaTeX document, including its own document class, preamble, title commands, and document environment. | Compiles the authored document through the bundled PDFLaTeX engine. Its source controls its packages, definitions, and document layout. |

## 1. Drawing output follows the ink

**Draw → Export PNG** and insertion into a note now trim unused canvas space by default. The raster's visible marks determine the result, including the effect of erased strokes. A small 12-pixel margin prevents the outer strokes from touching the image edge. Drawing only in the upper-left corner no longer inserts a large empty region to the right and below.

Cropping affects the exported image. The saved drawing project keeps its original canvas, stroke coordinates, and editing history, so reopening the drawing does not move or rescale its content. White and transparent backgrounds remain supported. The full-canvas option remains available for figures that deliberately use their original dimensions. An empty drawing retains a valid canvas size.

A tested drawing on a 960 × 640 canvas exported as a 604 × 220 content image. This is an example of actual ink bounds, not a fixed output size.

## 2. Linked Markdown import

The importer was checked against common linked Markdown conventions and extended where its behavior was incomplete. It converts imported text into editable LaTeX notes and retains the exact original Markdown for later download and complete-vault backup.

Supported, tested features include ordinary and folder-qualified wiki links, display aliases, relative Markdown links, heading and block references, dynamic note embeds, common frontmatter, inline and display mathematics, nested and folded callouts, named and inline footnotes, lists and task items, tables, comments, code, PNG/JPEG figures, and external links. Reference-style images, quoted commas in aliases, multiline comments, and code containing apparent Markdown definitions received additional regression coverage.

Compatibility is described feature by feature in [Linked Markdown compatibility](MARKDOWN-COMPATIBILITY-1.18.md). An importer cannot reproduce arbitrary third-party plugins, themes, executable queries, or HTML applications. Such material is retained in the original text, and unsupported visible content is preserved with import details. Repeated references to one named footnote currently produce separate footnotes; strikethrough becomes italic text with a warning; pixel-sized wiki image aliases are not reproduced as pixel dimensions. PDF references require the PDF to be imported as a managed document before they can resolve.

The application and its documentation use neutral Markdown terminology.

## 3. Embedded notes: editing and PDF appearance

### Typing after a Live embed

An embedded card can now be followed by an ordinary new line, including when it is the final item in the note. The caret position after the card is a view-only position. It does not insert invisible characters into the saved LaTeX or turn the embedded note into copied text. Keyboard editing, find/replace offsets, line numbers, and source selections still refer to the real note source.

### PDF styling and custom headings

Included content now uses dashed separators and a readable gray default text color. The heading is underlined, can wrap, and has no surrounding box or fixed “Embedded:” prefix. It inherits the surrounding document's typography.

Open an embed's **Heading & PDF** action to edit **Heading / display label**. That label is the existing reference alias, so the source note identity and include/omit decision remain stable. Leaving the alias empty uses the current source label. For example:

```text
![[Energy estimates#Main argument|Estimate used in this proof]]{pdf=include}
```

This displays the selected section under the heading “Estimate used in this proof.” Editing the source note updates the embed. The heading is a label, not a second title stored on the source note.

Unsafe raw delimiters in a manually entered heading are rejected before source changes. Very long headings wrap without an overfull horizontal box in the checked PDF fixtures. Nested theorem declarations now share the correct document-level conflict check, preventing a nested embed from silently redefining another result.

## 4. Beamer improvements

The new layout chooser inserts six starting layouts as ordinary editable LaTeX:

| Layout | Intended use |
| --- | --- |
| **Two columns** | Put related explanations or evidence side by side. |
| **Theorem and proof** | Present a statement followed by its essential argument. |
| **Image and caption** | Reserve a figure area and a clear takeaway. |
| **Comparison** | Compare two methods using the same questions. |
| **Derivation** | Show calculation steps and explain the key step. |
| **Section divider** | Pause between sections and introduce the next question. |

These are editable starting points. Their text, environments, dimensions, and styling remain under the user's control after insertion. Existing themes, font options, aspect ratios, slide ordering, callouts, images, shared definitions, and linked derivation tools remain available.

**Speaker notes** provide a per-slide editor for ordinary `\note{...}` commands. The preview has a collapsed notes area for reference. The notes stay in the LaTeX source and its export. Overlay-specific or multiple complex note commands remain editable in Source rather than being rewritten by a simplified dialog. The tested normal slide compilation does not display the private speaker-note marker; authored Beamer note-output settings remain under the author's control.

Large decks use a bounded strip of up to 60 nearby tabs and a searchable navigator with 80 results per page. Title and body searches still cover the deck. Existing keyboard navigation and reordering remain available. Preamble context is cached by the complete source revision, so changing between slides does not repeatedly parse the same large deck. In the controlled 800-frame test, five slide selections fell from 207.3 ms to 5.8 ms. That measurement concerns selection and context preparation; it is not a claim that initial loading or whole-deck compilation became instantaneous.

## 5. PDF research notebook

The local PDF reader now has a **Research notebook** with title, note-body, and quoted-passage search, an original-page filter, and filters for linked notes or selections without notes. Results are paged in groups of 60. Each entry lets the reader revisit its source passage and open its editable Annotation Note. Several notes can remain connected to the same selected passage.

Four entry templates are available:

| Template | What it helps record |
| --- | --- |
| **Note** | An unrestricted comment or explanation. |
| **Calculation** | The calculation, its assumptions, the result, and the next check. |
| **Question** | What is unclear, why it matters, and what evidence would answer it. |
| **Idea** | An observation, a possible extension, and a concrete next step. |

The templates are editable note text. They do not impose a new classification database or infer a conclusion from highlight color. The original quote and page anchor remain separate from the user's changing reasoning.

A useful research workflow is:

1. Import a paper or textbook into the local PDF workspace.
2. Select the relevant passage and create a Note, Calculation, Question, or Idea.
3. Work through the mathematics in the Annotation Note's Live or Source view.
4. Link it to a concept note with the existing wiki-link and backlink tools.
5. Use a concept map or a synthesis note to connect annotations from several papers.
6. Reopen the notebook entry or origin link whenever the original evidence needs checking.

This provides a connected research record with traceable sources. The ten proposals later in this guide describe possible additions for deeper synthesis; they are separate from the features shipped in this release.

Highlight indexing is now deferred when a newly compiled note PDF is opened, allowing the document to become available before the full preprocessing pass. In the checked 100-page fixture, the deferred call returned in 0.4 ms; explicitly completing the full index took 683.4 ms. This improvement concerns highlight preprocessing. Ordinary note PDF canvas rendering still renders its pages eagerly; the separate local PDF reader continues to use its existing visibility-driven rendering.

An oversized selection is now rejected before its highlight geometry is truncated. Exactly 1,000 text fragments remain supported. More than that produces a clear request for a smaller selection, preserving the correspondence between the saved quote and its actual highlighted regions.

## 6. Render mode: a full traditional document

Choose **Render** in the top mode selector, create a document, and paste the complete source into **Source**. Alternatively, import a `.tex` file while using Render mode. A minimal example is:

```latex
\documentclass[12pt]{article}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{amsmath,amssymb,amsthm,graphicx}
\newcommand{\R}{\mathbb{R}}
\newtheorem{theorem}{Theorem}
\title{My research document}
\author{My name}
\date{}

\begin{document}
\maketitle
\section{A result}
For every $x\in\R$, we have $x^2\geq 0$.
\end{document}
```

Render keeps applicable editor tools: duplicate panes, Source/Live/PDF views, PDF-to-source and source-to-PDF navigation, syntax colors, find and replace all, images and drawing, project resources, note links, embeds, source export, and PDF export. Mode routing and global search recognize Render documents, including a traditional Beamer-class document intentionally kept in Render mode.

The simplified package controls, shared-default inheritance, custom-command management, and managed theorem/preamble controls are absent from the Render editor. The complete source owns these declarations. Authored `\newcommand`, `\renewcommand`, theorem declarations, geometry, title, author, and document class remain ordinary LaTeX. There is no added note wrapper, automatic title block, or note appearance override. Explicitly reviewed actions such as inserting material from another note still show and apply their proposed source changes through the existing review workflow.

Live remains the established editable projection of prose and supported mathematical fragments. Source is the complete document, and the full PDF compilation is authoritative for advanced TeX. A construct that cannot be safely mapped retains its original source and a conservative navigation fallback. In particular, syntax-changing TeX programming does not receive guessed source mappings.

The engine remains the application's bundled PDFLaTeX. Full-document support does not imply support for every external TeX engine, unbundled class or package, system font interface, bibliography executable, or shell command. Add compatible local project resources through the existing Project files workflow. Documents requiring a different engine still require that engine outside this release.

## 7. Capacity and responsiveness

The new common document contract applies to ordinary notes, Annotation Notes, Beamer source, and Render source:

| Scope | Supported bound |
| --- | --- |
| Source per document | **10,000 logical lines** and **2,000,000 UTF-16 characters** |
| Vault contents | **10,000 note records**, with the existing **24 million serialized text-character** and **32 MiB encoded** native bounds |
| Registered vaults | **1,000** |
| Note chooser | 60 initial results, with further pages and full-note search |
| Header note selector | Up to 80 ordinary choices, the active distant note if needed, and “Search all” |
| Vault chooser | 50 initial entries, further pages, and filtering by name/path |
| Slide navigation | Up to 60 nearby tabs; 80 navigator results per page |
| PDF notebook | 60 results per page |

The limits are independent: 10,000 documents cannot each be two million characters in one vault. Metadata and retained imported originals also consume the vault's serialized capacity. Imported Markdown is checked both before conversion and after conversion to LaTeX.

Line counting treats LF, CRLF, and CR as line endings. A normal final newline terminates the final line instead of adding an extra empty one. One additional blank line does count. Replacement, paste, import, annotation interchange, and native save paths now use the same source contract. A replacement or paste exceeding the source bound is refused with the previous text retained. A native aggregate-size or filesystem save failure remains visible as an unsaved state, with the existing recovery and export actions available.

This release reduces duplicated native file checks, repeated PDF resource/index reads, unchanged slide context analysis, excessive picker DOM, eager highlight preprocessing, and redundant saves from cached panes. A workspace flush stages all editor changes and performs one final native save. Shared-definition history captures obey the established coalescing policy so repeated edits do not create a full set of versions on every save.

The full application was exercised with an open, visible graph, actual Source/Live typing, the bundled compiler, and real native filesystem writes behind an explicit test bridge. The final measurements were:

| Notes and visible graph connections | Editor | Input handler, p95 | Input to paint, p95 |
| --- | --- | ---: | ---: |
| 1,000 notes / 3,000 connections | Source | 3.19 ms | 17.99 ms |
| 1,000 notes / 3,000 connections | Live | 6.95 ms | 20.94 ms |
| 10,000 notes / 30,000 connections | Source | 7.50 ms | 36.72 ms |
| 10,000 notes / 30,000 connections | Live | 9.43 ms | 37.68 ms |

Here p95 is the 95th percentile of the observed events. All nodes and connections remained present. The exact source survived saving and complete reload, with the caret, scroll position, graph identities, and settled positions retained. No graph geometry changed during typing. The graph correction avoids thousands of unnecessary browser transform/effect objects and redundant view-box updates while preserving the same SVG controls and navigation. An earlier run of the same 10,000-note workload before that correction had multi-second paint delays; this comparison describes the optimization experiment, not a general timing claim about every previous release.

Separate native filesystem measurements against the reviewed 1.17 source show median ordinary save times of 128.21 → 96.39 ms at 5,000 notes and 260.08 → 194.89 ms at 10,000 notes. A 10,000-note vault containing 500 managed PDFs changed from 683.29 → 209.23 ms. At 1,000 ordinary notes the median was slightly higher, 18.97 → 21.19 ms. The saved records and required validation were retained. In a 1,000-vault fixture containing 10,000 notes overall, remote-vault search completed in about 1.12 seconds cold and 0.20 seconds warm while the main event loop continued to run. It accounted for all 9,990 notes outside the active vault, with no skipped vaults; the active vault's ten notes remain the responsibility of the existing current-vault search path. Returned result rows stay bounded.

There are still expensive maximum-size operations. The 10,000-node graph and initial PDF reached a fully settled/ready state in 62.8 seconds, compared with 52.1 seconds in the earlier experiment. Direct shape coordinates increase drawing work during settling while reducing steady-state compositing. First editor usability was not separately timed, and typing during that initial settling interval was not part of this benchmark. The final typing test still observed isolated synchronous-save gaps up to about 0.56 seconds through its test bridge. A first shared-definition change that must create 10,000 durable prior-context history checkpoints took 5.76 seconds; the immediately coalesced follow-up took 0.89 seconds. Those history versions remain available. Ordinary note PDF canvases also retain eager rendering, as distinguished from the deferred highlight index and the visibility-driven local PDF reader.

These are measured Linux/Chromium workloads, not a promise of zero latency on every Windows computer or every document. [Validation](../VALIDATION.md) records the fixtures and distinguishes event handling, paint, pre-dispatch delay, the synchronous test bridge, filesystem work, graph settling, and full compilation.

## 8. Interface refinement

The main mode selector now groups Note Taking, Beamer, and Render consistently. Workspace frames, controls, spacing, focus outlines, menus, and active-pane styling follow the existing appearance palette. The general search control is a conventional magnifying-glass icon with an accessible label; its existing shortcut and search functions remain intact.

Render has a small source-ownership strip explaining where its document class, packages, and layout are defined. The design keeps the existing reading presets and typography choices. It does not replace those settings with a fixed global reading font or remove toolbar functions.

Light and dark appearances were inspected at wide and narrow window sizes. At narrow pane widths, editor tools wrap and the research notebook's longer filters/help collapse behind an accessible disclosure. The first notebook result and its page/note actions stay visible. The final appearance checks covered 32 scenes and 30 interactions without JavaScript errors or measured control clipping; saved reading settings remained unchanged.

## 9. Reviewed defect corrections

The earlier audit identifiers are retained here for traceability.

| Finding | Correction and result |
| --- | --- |
| **AXT-01 — inherited notation conflicts** | Notation analysis includes effective target and incoming shared definitions. A changed shared context invalidates a stale review. |
| **AXT-02 — long managed PDF names** | Filename budgeting includes the extension. A guarded repair recognizes the exact legacy overflow shape and verifies original bytes and index freshness before changing metadata. |
| **AXT-03 — stale embed resolver after restore** | Replacing a note object within the same array now invalidates the cached resolver; Live and PDF use the restored source immediately. |
| **AXT-04 — false missing attachment requirements** | Resource collection follows active source, relevant preambles, history, and project resources. Original Markdown metadata, comments, and literal examples do not create imaginary missing files. |
| **AXT-05 — nested theorem conflict** | Nested embeds share one declaration registry; conflicts produce an actionable error rather than silently changing earlier content. |
| **AXT-06 — theorem counter renames** | Renaming carries supported counter operations and printed/link aliases with it. Ambiguous or dynamic cases remain explicit review errors. |
| **AXT-07 — research preview mismatch** | Preview uses the same effective definitions, expanded embeds, resources, appearance, managed slide source, or source-owned Render document as the intended result. |
| **AXT-08 — context-only history changes** | Effective context participates in history, with existing coalescing and new-editing-run rules. Named and other forced checkpoints keep their established behavior. |
| **AXT-09 — embed/editor offset mismatch** | Tools and gutters count the embed's saved source instead of its rendered label. |
| **AXT-10 — invalid embed heading construction** | The completed source token is validated before committing. Invalid input leaves the chooser and original source intact. |
| **AXT-11 — figure detection inside literal code** | Inline literal forms such as `\lstinline`, `\mintinline`, and `\Verb` do not become real figures or size controls. |
| **AXT-12 — truncated PDF highlight geometry** | The fragment limit is checked before geometry truncation so quote and highlight remain consistent. |
| **AXT-13 — compile queue survives disposal** | Closing an engine invalidates previously queued jobs and terminates the worker without starting the queued document. |
| **AXT-14 — machine-specific browser test setup** | A pinned browser automation dependency and a portable runtime resolver replace hard-coded local paths. Setup instructions and resolver tests ship with the source. |
| **AXT-15 — stale operating documentation** | Current version, modes, capacity, PDF persistence, slide controls, and build instructions are updated. Older results remain labelled as historical evidence. |

Additional integration corrections cover exact legacy titles containing `#`, same-note/heading/block link routing, Render and Beamer search destinations, numeric `\catcode` navigation guards, mode preservation during import, and staged multi-pane saves. Build verification now freezes package metadata and other build inputs separately from the production payload manifest.

## 10. Ten proposed future features

The following are proposals, not controls already implemented in 1.18.

1. **Research questions with review states — Note Taking.** Let a question carry an explicit state such as open, partially answered, or resolved, with links to the evidence that changed it. A “needs review” list could surface questions affected by a changed assumption or source. This would turn a collection of comments into a visible research agenda without inventing answers.

2. **Evidence comparison tables — Note Taking and Annotation Notes.** Build a table whose rows are claims and whose columns are papers, textbook passages, assumptions, and your assessment. Each evidence cell would open its original quoted passage. For example, two apparently inconsistent estimates could be compared against their different boundary conditions before forming a conclusion.

3. **Typed concept relationships — Note Taking.** Extend ordinary links with optional meanings such as “depends on,” “generalizes,” “supports,” or “contradicts.” A graph filter could then show a chain of prerequisites or competing explanations. Ordinary links would remain valid, and relation types would be deliberate user choices.

4. **Paper versions and anchor comparison — Annotation Notes.** When a revised paper replaces an earlier copy, compare the old and new quoted passages and propose anchor matches for review. Keep the original page and PDF identity in history. This would make a long-lived research notebook more dependable when preprints and published versions differ.

5. **Presentation rehearsal — Beamer.** Combine the existing speaker notes with a private timer, per-section targets, and a rehearsal history. The presenter could see where a talk consistently overruns and shorten the relevant slides. The audience PDF would remain separate from rehearsal information.

6. **Slide alignment and safe-area guides — Beamer.** Add optional editing guides for margins, baselines, column widths, and image alignment. The user could choose consistent spacing and compare two slide layouts visually while retaining editable LaTeX. Such guides would help a polished deck feel consistent without forcing one theme.

7. **Dependency-aware preview reuse — Beamer.** Reuse previews only when the slide and all relevant shared definitions, counters, references, resources, and theme inputs are unchanged. An explicit dependency check is essential: compiling frames independently without context can give incorrect numbering or references. This could improve iteration on very large decks while preserving the whole-deck PDF as the final authority.

8. **Layers, snapping, and vector export — Drawing.** Build on the existing editable lines, rectangles, ellipses, and text with named layers, grouping, arrowheads, axes, and grid/angle snapping. Keep freehand strokes and PNG insertion available. SVG or PDF export would produce sharp diagrams at presentation and publication sizes.

9. **Mathematical labels linked to notes — Drawing.** Allow a diagram label to contain typeset LaTeX and an optional link to the note defining that symbol or result. A phase-space sketch could connect its axes and equilibria to the relevant derivation. Label edits would remain separate from the underlying drawing strokes.

10. **Explicit build profiles — Render.** Let a document record its engine, compilation passes, bibliography steps, and required project resources, with clear availability checks. A later native-engine integration could then support documents requiring additional TeX tooling. Profiles should be explicit and reproducible rather than silently changing the meaning of the source.

## 11. Verification, packaging, and maintenance

[Validation](../VALIDATION.md) records the final checks and their scope. [Windows build instructions](../WINDOWS-BUILD.md) describe the isolated official-toolchain build and package verification. [Browser test setup](../tools/BROWSER-TESTS.md) explains how to rerun the browser suites without relying on the development machine's paths.

The release checks include pure and native regression tests, real Chromium editing and navigation, actual bundled PDFLaTeX output, native filesystem operations, and source-versus-installer payload comparison. Browser fixtures identify when an in-memory host replaces native storage or when compilation is deliberately suspended. A Linux cross-build and extracted Windows payload verification do not constitute running the installer on Windows.

For future changes, extend the existing factory/controller APIs, shared source-offset conventions, store transactions, vault-token checks, cancellation/disposal guards, and structured native error responses. Keep complete source authoritative. Cache by actual source/context revision, invalidate on object replacement and relevant resource changes, and apply edits only after checking the captured document and vault still match.
