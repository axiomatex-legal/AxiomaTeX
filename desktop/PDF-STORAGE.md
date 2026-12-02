# Vault-owned PDF storage

`PDFStore` keeps each imported original at `PDFs/<document UUID>/original.pdf`.
The latest generated copy is `annotated.pdf`; `annotations.json` contains the
corresponding exact editable note metadata. The external PDF is never written.
The authoritative annotation notes and page anchors remain in the ordinary
vault JSON, so a missing working copy can be regenerated after restart.

## Integration

Construct after the vault and project-file stores are available:

```js
const pdfStore = new PDFStore({
  vaultStore,
  assetsPath,
  getResources: ({vaultToken, notes}) => ({attachments, projectFiles}),
  onStatus: ({documentId}) => { /* optional UI notification */ },
});
vaultStore.pdfs = pdfStore;
pdfStore.activate();
```

The resource callback is synchronous and must return a bounded snapshot. Image
entries are `{path, base64}` and project-file entries are `{name, source}`. The
worker embeds these files. A resource change alters the generation revision;
call `onVaultSaved(currentData, currentData)` after changing project resources.
Annotation snapshots add `effectivePreamble` while retaining an originally
absent or present per-note `preamble` exactly. This preserves inherited macros
when portable annotations are imported into a different vault.

The desktop host uses `collectActiveAttachmentPaths` from `active-resources.mjs`
to collect current source, effective preambles, and project-file references.
Retained original Markdown, comments, and literal code are not image resources.
Resource callbacks still run freshly for each affected document; the ownership
index and annotation grouping can be reused within one save batch.

Before saving vault data, call `validateVaultData(data, vaultToken)`. It checks
that each PDF belongs to this vault and each Annotation Note retains an existing
PDF anchor. After the canonical vault save succeeds, call
`onVaultSaved(previousData, data)`. The call queues the generated working copy
without waiting for PDF parsing or serialization. After switching or reopening
a vault, call `activate()`; it cancels stale work, cleans only uncommitted orphan
imports, and queues recoverable missing/current copies.

## API

All renderer-facing operations require the current `vaultToken`. No operation
accepts a renderer filesystem path. The document ID is a lower-case UUID.

| Method | Behavior |
| --- | --- |
| `inspect({vaultToken, base64})` | Async; read-only PDF validation. Returns page count, original SHA, warnings, and `isAnnotated` plus `recovery` for an exported annotation bundle. |
| `ensure({vaultToken, documentId, name, base64, sha256?})` | Async; persists the immutable original before note creation. Returns `created`, `pdfDocument`, `folder`, warnings, and any recovered document/notes/resources. Existing different bytes are rejected. |
| `discard({vaultToken, documentId})` | Removes only a positively owned, unchanged staging original with no saved PDF or Annotation Note referencing it. Use after failed note creation. |
| `read({vaultToken, documentId, variant})` | Async; `variant` is `original` or `annotated`. Annotated reads wait for a current generated copy and refuse stale or unverified output. |
| `status({vaultToken, documentId})` | Reports `staged`, `pending`, `updating`, `ready`, `error`, or `unavailable`, relative folder, warnings, and sizes. |
| `flush({vaultToken, documentId?})` | Async; waits for the requested current revision or all current PDF jobs. |
| `backup({vaultToken})` | Returns `{version:1, files, bytes}`. Each file contains the exact immutable original, checksum, document ID, filename and page count. |
| `restore({vaultToken, files})` | Async; validates all originals before copying; rejects differing ID collisions. Returns `stagedDocumentIds` for cleanup if the subsequent canonical note import fails. |
| `ownedPaths(vaultToken)` | Exact positive-ownership file list `{path, hash, bytes, kind}` plus document count and total bytes, for guarded vault deletion/recovery. |
| `pause(vaultToken)` / `resume(vaultToken)` | Pause is async and cancels pending/current writes before a deletion confirmation. Resume regenerates from saved data if deletion is cancelled. |
| `close()` | Async; stops workers. For a clean shutdown with completed working copies, await `flush()` before `close()`. |

Backup files contain `{documentId,name,sha256,pageCount,base64}`. Restore does not
silently rename IDs. A merging importer must remap conflicting PDF IDs, linked
Annotation Note IDs, `pdfAnnotation.documentId`, and corresponding backup file
IDs before restoration. The canonical restored notes regenerate current native
PDF comments and highlights; obsolete generated copies with old IDs are not
silently trusted or installed. Await `flush()` before reporting copy readiness.

An exported annotated PDF may be up to 256 MiB. `inspect` and `ensure` extract
its checksummed embedded original, which must still be no larger than 64 MiB.
The returned `recovery` is `{document, notes, resources}`. The caller remaps
identities before committing recovered notes. Ordinary read-only inspection does
not create a vault copy. Encrypted PDFs can be viewed by the viewer's password
flow; they must be saved unencrypted before an annotated working copy is made.

## Durability and isolation

PDF parsing and writing run in `pdf-store-worker.cjs` with no filesystem paths
from the renderer and no filesystem writes in the worker. Each worker receives
bytes and cloned revision data. Jobs are serialized, coalesced, and checked
against the current vault token and exact saved revision again before writing.
An A→B→undo A edit sequence removes the obsolete queued B revision.

`.axiom/pdf-index.json` owns only fixed UUID-derived paths and checksums.
Symlinks/junctions, changed originals, and manually modified generated files are
rejected rather than followed or overwritten. A write-ahead pending record
covers both generated files: interruption between their atomic replacements
can be recovered from only the known old or pending checksums. Unrelated files
inside the managed folder are not deleted. Discard operations also keep an
ownership marker until cleanup is complete.

These are recoverable copies, not a substitute for a separate disk backup.
Retired managed originals are retained for recovery and whole-vault deletion;
the ordinary portable backup includes currently referenced PDF originals.

## Bounds and packaging

- Original: 64 MiB; imported annotation export/generated copy: 256 MiB.
- All originals in one vault: 512 MiB; at most 500 managed PDFs.
- Portable original assets: 256 MiB; for larger collections, copy the vault folder.
- PDF pages: 5,000. Anchors: 2,000 per PDF; at most 1,000 quads per anchor.
- Annotation metadata: 16 MiB; embedded image/project resources: 48 MiB.
- Editable source per Annotation Note: 2,000,000 UTF-16 characters and 10,000
  logical lines, matching normal notes and native saves. Portable preambles
  retain their separate 250,000-character bound.
- Background parse/export timeout: 90 seconds, with a worker heap limit.

Native worker entry points and their imported modules must be available under
`app.asar.unpacked`. The authoritative complete list is `build.asarUnpack` in
`package.json`; relevant entries include:

- `desktop/pdf-store-worker.cjs`
- `desktop/document-limits.cjs`
- `app/src/main/assets/pdf-annotation-export.mjs`
- `app/src/main/assets/pdf-annotations.mjs`
- `app/src/main/assets/document-limits.mjs`
- `app/src/main/assets/active-resources.mjs`
- `app/src/main/assets/vendor/pdf-lib.mjs`

`PDFStore` selects the unpacked worker and asset locations when present. Its
CJS store itself can remain inside `app.asar`.

## Verification

Run `node --test tests/native-pdf-store-v26.test.cjs`. The tests use real vault
files, Node worker threads, the bundled PDF writer and exported-bundle reader.
They cover exact source/original recovery, stale-save races and undo, cross-vault
cancellation, restart regeneration, corruption/encryption, containment and
external-change guards, attachment/preamble portability, backup/restore,
partial-write recovery, deletion pause, staged cleanup, highlight-only PDFs,
multiple notes per anchor, and the unpacked worker layout.

The 1.18 regressions additionally exercise a 10,000-line CRLF Annotation Note
through native save, history, the actual export worker, and exact source
recovery. `tests/native-pdf-recovery-v29.test.cjs` checks bounded long filenames
and guarded recovery of the precise legacy overflow case. See
`tests/v29-native-validation/` for the current evidence.
