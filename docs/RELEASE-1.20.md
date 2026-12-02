# AxiomaTeX 1.20 — Responsiveness and LaTeX workflow repairs

This corrective release addresses editor lag, unnecessary duplicate-pane rendering,
command and theorem definitions, package download fallback, and the indentation of
inserted environments. It retains the existing Note Taking, Beamer, and Render
modes, workspace controllers, editor, parser, PDFLaTeX engine, native bridge,
vault transaction format, and error reporting. The rehearsal and drawing features
from 1.19 remain available; their complete guide is [Release 1.19](RELEASE-1.19.md).

## What the investigation established

The investigation compared preserved 1.18 and 1.19 sources with the corrected
source. Tests were recorded before production fixes. The relevant workloads
included a short note by itself, a short note with long inactive notes, long active
documents, a large active vault, registered inactive vaults, duplicate Live/PDF
panes, and panes retained after switching workspace modes. The detailed test
environment, fixtures, results, and execution limits are in
[Validation](../VALIDATION.md).

There was no single explanation for every reported symptom. Registering 1,000
inactive vaults did not cause reads or writes to those vaults during an edit to the
active vault. A short note was responsive in the controlled isolated tests. Those
results do not disprove a machine-specific slowdown; they rule out those two
candidate causes in the measured workloads. The tests did identify avoidable
work in command completion, save transactions, and cached or duplicate panes.

### Editor work

The largest reproduced typing delay was in a long Live note. Each caret query
cloned and serialized the DOM before the selection, including already rendered
mathematical and formatted fragments. Several existing editing tools ask for
the caret position during one input event, multiplying that work. The correction
calculates the same source offsets by reading the existing nodes. It retains the
editor's source representation, rendering, history, and selection semantics.

For ordinary prose insertion, the editor also keeps unchanged rendered fragments
in place when the parser proves that their source and rendering context still
match. Source offsets and equation-click destinations move with the inserted
text. Structural edits, selected replacements, composition, protected setup,
links, embeds, and changed rendering resources retain the established complete
rendering path.

Caret projection and the visible editor use different analysis contexts. A
single cached context made those callers repeatedly rebuild the same note's
fragment definitions. The existing analysis cache now retains at most four
context variants for the current exact source and clears them when that source
changes. The parser also promotes an equal incoming source on a cache hit, which
avoids repeatedly comparing a reconstructed long string. Declaration order,
lexical scopes, hidden setup, source mapping, and the complete parser remain
unchanged.

Completion previously built frequency indexes even for ordinary prose, selected
text, and escaped command prefixes that could not display a completion. With a
shared workspace index, it also built a local frequency index and immediately
discarded it. The workspace and the editor used the same index key for different
strings: one supplied the note body plus preamble, while the other supplied only
the body. Alternating updates therefore invalidated otherwise reusable results.

The corrected path rejects ineligible completion requests before indexing, avoids
the discarded frequency scan, and gives the note body and preamble separate
cache entries. Empty note preambles do not create a separate zero-count entry,
so a 10,000-note vault without preambles keeps 10,000 body entries instead of
traversing 20,000 entries on each edit. Nonempty preambles keep their own entry;
emptying or deleting them removes their previous contribution. Command and
environment completion, usage ranking, local
declarations, comments, verbatim regions, and input composition retain their
existing semantics.

### Save work

A save of an unchanged large vault previously repeated validation and rewrote its
snapshot and backup. The corrected path remembers only successful validation and
save state. An unchanged save still checks the active vault identity, recovery
state, external modifications, and containment before reusing that state. It does
not silently bypass conflict checks. Changed content continues through the same
native atomic save transaction and existing history path.

The native validator checks the complete encoded envelope once per internal
parse and reuses only exact source strings that already passed validation in a
successful load or save. Public validation entry points still enforce their own
limits. A save acknowledgement compares captured source strings first, followed
by the complete remaining metadata when needed. This avoids serializing every
unchanged note again after the disk transaction. Note order, unknown nested
metadata, and independently edited annotation tracking still participate.

Scheduled typing saves use the native bridge asynchronously so that waiting for
the filesystem transaction does not block the editor thread. The current text is
staged before the save is queued. Save requests carry session and sequence
identities, and an older acknowledgement cannot mark newer edits as saved or
replace a later save. Explicit saves and the close, backup, and vault-switch
flushes retain synchronous barriers for the latest content.

Asynchronous saves use the same transaction as explicit saves. They can yield
between read-only preparation phases so other application work can proceed.
After preparation, the transaction rechecks the current vault, request identity,
metadata, existing files, and planned destinations. History, backups, writes,
verification, and publication then finish without a yield. A save superseded
during preparation is abandoned before it can write or disturb the newer save's
state. This preserves the existing conflict and recovery behavior while reducing
the duration of uninterrupted work on the desktop process.

## Duplicate Live and PDF panes

PDF and Source panes no longer compile a second set of invisible Live fragments.
An explicit Source preview request still works. Automatic sibling updates wait
for the same typing pause, which avoids repeatedly compiling intermediate text
during one burst of typing. Compatible fragment results remain cached.

Cached panes and minimized panes suspend automatic compilation and painting.
Restoring a pane resumes the work needed for its current source. The last
successful PDF remains readable while its replacement is prepared; source
navigation still checks that the PDF corresponds to the current source before
following a position. Beamer auxiliary-data updates refresh the required Live
context without forcing another unchanged full-document compile.

The retained PDF keeps its own successful reference data. After a failed edit,
reverting to that exact successful source restores Live references and source
navigation while reusing the PDF. A Beamer frame continues to use its deck's
reference data when available, including after a local frame edit.

Beamer page requests also keep explicit ownership of their pending raster and
text-layer tasks. An older zoom or page operation cannot publish over a newer
request or clear its cancellation handle. Hiding a preview cancels the work that
actually belongs to that preview; showing a new view of a changed deck resumes
the required compilation.

Visibility is passed through the existing pane controllers. The workspace keeps
its established mode cache, pane state, selection, navigation, and flush path.
Deferred hidden Live content is distinguished from actual unsaved DOM edits, so
restoring or flushing a cached pane cannot overwrite newer canonical text with
an older hidden view.

## Measured responsiveness

These results describe the recorded fixtures on the test machine. They are not
guarantees for every document or computer. The source kit includes the inputs,
test tools, profiles, and individual results.

| Workload | Preserved 1.19 | Corrected 1.20 | Interpretation |
| --- | ---: | ---: | --- |
| Enter 17 characters at the end of an 8,800-line Live note with 1,100 formatted fragments | 29.89 s | 2.69 s | Approximately 91% less observed typing time; both include 0.34 s of deliberate key pacing |
| Note duplicate Live/PDF pane edit scenario | 7.97 s | 5.57 s | Full document compilations fell from 4 to 2; fragment batches from 2 to 0 |
| Beamer duplicate-pane initial scenario | 15.88 s | 11.78 s | Full document compilations fell from 3 to 2 |
| Update a Note while its panes are cached in another workspace mode | 2 document compilations, 4 fragment batches, 67 PDF paints | 0 of each while hidden | The required replacement PDF is prepared when the Note becomes visible |

The Live typing comparison is one settled observation per version at the end of
the note. The corrected version was also checked at the beginning and middle,
taking 2.29 s and 3.01 s respectively. In all three corrected positions, source
text, caret position, all 1,100 rendered fragments, and their source destinations
were preserved. Individual input tasks still reached 138–221 ms. Extremely long
Live notes therefore remain capable of noticeable delays, especially when an
edit requires the complete renderer or many new fragments must be compiled.

The Live measurements retain their as-measured source hashes. A subsequent
workspace-only correction removed empty preamble index entries and passed its
separate counted regressions; no extra typing-speed gain is attributed to it.

### Large active vaults and long background notes

Three alternating Linux Electron comparisons per fixture used the final source,
including that empty-index correction. Sixty-two injected keyboard events used
a nominal 55-ms interval after the initial compiler and search index had settled.
The table gives medians across three runs. Typing time runs from the first
processed input to the last; it excludes a trailing driver delay that can be
blocked by a save after typing is finished.

| Measurement | 10,000 notes: 1.19 → 1.20 | One short note plus eight long notes: 1.19 → 1.20 |
| --- | ---: | ---: |
| First-to-last input time | 4,664 → 4,576 ms | 3,768 → 3,717 ms |
| Largest input interval within a run | 372 → 237 ms | 142 → 125 ms |
| Input-interval p95 | **77 → 182 ms** | 65 → 63 ms |
| Largest synchronous renderer store-call duration | 333 → 88 ms | 151 → 46 ms |
| Longest uninterrupted native save slice | 207 → 141 ms | 72 → 28 ms |

The 10,000-note fixture contains about 16 million source characters; the eight
long notes contain about 8 million. Exact renderer/disk source checks passed in
every run. The largest pauses became shorter, but the 10,000-note p95 worsened
and total typing duration changed little. Cooperative preparation can split a
long pause into two smaller interruptions, and resumed input can bring another
autosave deadline into the typing interval. Run variation was substantial: the
corrected largest input intervals ranged from 218 to 356 ms in the 10,000-note
fixture. That case still has noticeable pauses. Full snapshot preparation and
transfer, followed by the final file checks and atomic commit, remain material
costs. These results do not establish lag-free operation at the capacity limit.
The validation record retains all samples, adverse results, and rejected
performance experiments.

### Duplicate-pane measurements

Duplicate-pane timings include simulated typing and a fixed 1.2-second settling
period. They measure the complete scenario, not isolated compiler latency. The
Note fixture has 30 formulas and 7 PDF pages; the Beamer fixture has 10 frames,
overlays, and a reference. Note initial preparation was essentially unchanged
(5.54 s versus 5.64 s). The Beamer edit scenario took 11.17 s versus 11.84 s: its
corrected reference reconciliation performs an additional necessary fragment
batch. Returning to the Note edited while hidden took 1.31 s versus 4.89 s because
the replacement compilation had been deferred; the previous PDF remained
readable. These tradeoffs are included so that reduced redundant work is not
mistaken for a speed improvement in every operation.

No automatic idle compilation loop was reproduced in either version, and no
Source-mode typing speedup is claimed from the Live measurements.

## Commands and theorem definitions

### Renewing a command

The Commands workflow now retains the declaration needed by a subsequent
renewal. For example, a source declaration followed by a renewal remains an
ordered pair:

```latex
\newcommand{\resultname}{Initial result}
\renewcommand{\resultname}{Refined result}
```

Shared defaults also retain an ordered definition-and-renewal chain. A note that
renews an inherited command receives the original definition first. A note with
its own creating definition continues to override the shared default. Starred
forms, argument counts, optional defaults, declaration scope, and the difference
between creating and renewing a command are preserved.

The repair does not turn every definition into `\providecommand` or move scoped
declarations into a global preamble. Render mode continues to compile the
author's traditional document and preamble without the simplified Note Taking
declaration workflow.

### Theorem counters

The default theorem setup now respects user declarations separated by comments
and prepares referenced built-in counters before a custom theorem or numbering
renewal needs them. This repairs cases such as a custom environment sharing an
application-provided theorem counter and a renewal of `\thetheorem`.

Existing numbered, unnumbered, and section-numbered theorem declarations remain
supported. A user-defined theorem is not silently replaced by an application
default.

The command and theorem failures reproduced in both preserved 1.18 and 1.19
sources. The evidence therefore does not identify them as changes first
introduced in 1.19, nor establish when an earlier version introduced them.

## Package names and downloads

The Packages field continues to accept a comma-separated list such as:

```text
amsmath, hyperref, relsize
```

Already bundled or verified cached packages remain usable offline. A package that
requires a download uses the existing compatible, pinned repository and package
manager. Package availability still depends on that repository and the user's
connection.

The previous fallback tried mirrors strictly in sequence. A healthy fourth
mirror could not start until the preceding three had each reached their
45-second timeout. The corrected downloader begins the next configured mirror
after 1.5 seconds while an earlier attempt is still pending, with at most four
attempts. A failure advances fallback immediately. The first complete verified
result wins, and the remaining requests are cancelled.

Repository pins, HTTPS endpoints, SHA-512 verification, archive limits,
dependency handling, verified offline cache, and error/retry behavior remain in
place. An unverified response cannot win the race or enter the cache. The
1.5-second interval is a fallback-start interval, not a promised package download
time.

## Environment indentation

An environment inserted at an indented caret now carries that exact leading
whitespace through to its closing command. Tabs remain tabs, and mixed tabs and
spaces remain intact. Nested selected text retains its relative indentation.

```latex
    \begin{equation*}
        E = mc^2
    \end{equation*}
```

The correction is in the existing shortcut insertion path. It preserves the
current Source and Live editors, typed-Enter behavior, selection, undo/redo, and
the document length guard. Existing notes are not reindented automatically.

The editor checks also exposed a Live input-composition error: an Enter event
belonging to an unfinished input-method composition could insert a newline into
the canonical source. Live now leaves that event to the active composition,
consistent with Source. The regression uses a synthetic composition event; it
does not claim physical testing of every operating-system input method.

## Updating

Close AxiomaTeX before running the matching 1.20 Windows installer under the same
Windows account. The installation identity and existing vault locations remain
the same. The in-app backup command continues to create a portable complete
backup. The previous [1.19 feature guide](RELEASE-1.19.md) remains included for
rehearsal, mathematical drawing labels, layers, snapping, and vector export.

The installer is unsigned. Its extraction and payload are checked against frozen
source and build inputs. Native Windows installation, launch, upgrade, and
uninstall are not executed in the available Linux environment. The validation
record distinguishes real browser and Linux Electron execution from Windows
payload inspection.
