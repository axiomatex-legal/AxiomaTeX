'use strict';

// A vault owns immutable originals and regenerable annotated copies. No API
// accepts filesystem paths from the renderer. The canonical annotations and
// editable LaTeX remain in the vault's ordinary saved note data.
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {Worker} = require('node:worker_threads');
const {containedPath, atomicWrite, fsyncSafeSync, unlinkWithRetrySync} = require('./vault-store.cjs');

const PDF_LIMITS = Object.freeze({originalBytes: 64 * 1024 * 1024, inputBytes: 256 * 1024 * 1024, annotatedBytes: 256 * 1024 * 1024,
  totalOriginalBytes: 512 * 1024 * 1024, backupBytes: 256 * 1024 * 1024, documents: 500,
  metadataBytes: 16 * 1024 * 1024, workerMilliseconds: 90000});
const INDEX = '.axiom/pdf-index.json';
const RECOVERED_NAMES = Symbol('recovered PDF display names');
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function unpackedPath(value) {
  // Electron's workers use native Node loaders. Prefer explicitly unpacked
  // code when packaged, with no renderer-provided path involved.
  const unpacked = value.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  return unpacked !== value && fs.existsSync(unpacked) ? unpacked : value;
}
const rootName = id => 'PDFs/' + id;
const relative = (id, leaf) => rootName(id) + '/' + leaf;
const cleanName = value => {
  const name = String(value || 'Document.pdf').replace(/[\\/\x00-\x1f]/g, '-').trim();
  const extension = name.match(/\.pdf$/i)?.[0] || '.pdf';
  const stem = (/\.pdf$/i.test(name) ? name.slice(0, -4) : name) || 'Document';
  // The index limit applies to the completed filename, including its extension.
  let cut = Math.min(stem.length, Math.max(1, 200 - extension.length));
  if (cut > 0 && stem.charCodeAt(cut - 1) >= 0xD800 && stem.charCodeAt(cut - 1) <= 0xDBFF) cut--;
  return (stem.slice(0, cut) || 'Document') + extension;
};
function legacyOverlengthName(name) {
  // v1.17 sliced to 200 first, then appended .pdf. Repair only that exact
  // generated shape; arbitrary invalid names and all other invalid fields fail.
  return typeof name === 'string' && name.length > 200 && name.length <= 204 &&
    name.endsWith('.pdf') && !/[\\/\x00-\x1f]/.test(name) &&
    name.trim() === name && !/\.pdf$/i.test(name.slice(0, -4));
}
function decodedBytes(base64, limit = PDF_LIMITS.originalBytes) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(limit / 3) * 4 || base64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(base64) || (base64.includes('=') && !/^={1,2}$/.test(base64.slice(base64.indexOf('='))))) throw Error('The PDF data is invalid or exceeds its size limit.');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > limit || !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    const limitLabel = limit >= 1024 * 1024 && limit % (1024 * 1024) === 0 ? `${limit / (1024 * 1024)} MiB` : `${limit} bytes`;
    throw Error(`Choose a valid PDF document no larger than ${limitLabel}.`);
  }
  return bytes;
}
function readOwned(root, rel, limit, expected) {
  const file = containedPath(root, rel), stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw Error('A vault PDF is unreadable or exceeds its size limit.');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  let bytes;
  try {
    const current = fs.fstatSync(fd);
    if (!current.isFile() || current.size > limit) throw Error('A vault PDF is unreadable or exceeds its size limit.');
    bytes = fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
  if (bytes.length > limit) throw Error('A vault PDF exceeds its size limit.');
  if (expected && digest(bytes) !== expected) throw Error('A vault PDF changed outside AxiomaTeX. The existing copy was preserved.');
  return bytes;
}
function fileInfo(bytes) { return {sha256: digest(bytes), bytes: bytes.length}; }
function safeMeta(value, maxBytes) { return value && sha(value.sha256) && Number.isSafeInteger(value.bytes) && value.bytes >= 0 && value.bytes <= maxBytes; }
function readIndex(root) {
  const file = containedPath(root, INDEX);
  if (!fs.existsSync(file)) return {version: 1, documents: {}};
  let value, bytes;
  try { bytes = readOwned(root, INDEX, 2 * 1024 * 1024); value = JSON.parse(bytes.toString('utf8')); }
  catch { throw Error('The PDF ownership index needs recovery. No PDF files were changed.'); }
  if (!value || value.version !== 1 || !value.documents || typeof value.documents !== 'object' || Array.isArray(value.documents) || Object.keys(value.documents).length > PDF_LIMITS.documents) throw Error('The PDF ownership index is invalid. No PDF files were changed.');
  const recoveredNames = [];
  for (const [id, item] of Object.entries(value.documents)) {
    if (item && legacyOverlengthName(item.name)) { item.name = cleanName(item.name); recoveredNames.push(id); }
    if (!uuid(id) || !item || !safeMeta(item.original, PDF_LIMITS.originalBytes) || typeof item.name !== 'string' || item.name.length > 200 || !Number.isInteger(item.pageCount) || item.pageCount < 1 || item.pageCount > 5000 ||
      (item.annotated && (!safeMeta(item.annotated, PDF_LIMITS.annotatedBytes) || !sha(item.annotated.revision))) || (item.sidecar && (!safeMeta(item.sidecar, PDF_LIMITS.metadataBytes) || (item.sidecar.revision !== undefined && !sha(item.sidecar.revision)))) || (item.pending && (!safeMeta(item.pending.annotated, PDF_LIMITS.annotatedBytes) || !sha(item.pending.annotated.revision) || !safeMeta(item.pending.sidecar, PDF_LIMITS.metadataBytes)))) throw Error('The PDF ownership index is invalid. No PDF files were changed.');
  }
  if (recoveredNames.length) Object.defineProperty(value, RECOVERED_NAMES, {value: {ids: recoveredNames, indexHash: digest(bytes)}});
  return value;
}
// A write-ahead ownership record makes a crash between PDF/sidecar/index
// replacements recoverable. Only a known old or pending checksum is accepted.
function recoverIndex(root, index) {
  let changed = false;
  const recovered = index[RECOVERED_NAMES];
  if (recovered) {
    // A legacy display-name repair has no authority to adopt different bytes or
    // overwrite a concurrently changed index. Existing content stays untouched.
    readOwned(root, INDEX, 2 * 1024 * 1024, recovered.indexHash);
    for (const id of recovered.ids) {
      const owned = index.documents[id].original, original = readOwned(root, relative(id, 'original.pdf'), PDF_LIMITS.originalBytes, owned.sha256);
      if (original.length !== owned.bytes) throw Error('The PDF ownership index does not match its original file size. No PDF files were changed.');
    }
    changed = true;
  }
  for (const [id, item] of Object.entries(index.documents)) if (item.discarding === true) {
    if (!item.staged || item.annotated || item.sidecar || item.pending) throw Error('A PDF staging cleanup record is invalid. No files were removed.');
    const full = containedPath(root, relative(id, 'original.pdf'));
    if (fs.existsSync(full)) { readOwned(root, relative(id, 'original.pdf'), PDF_LIMITS.originalBytes, item.original.sha256); unlinkWithRetrySync(full); }
    delete index.documents[id]; changed = true;
  }
  for (const [id, item] of Object.entries(index.documents)) if (item.pending) {
    for (const [key, leaf, limit] of [['annotated', 'annotated.pdf', PDF_LIMITS.annotatedBytes], ['sidecar', 'annotations.json', PDF_LIMITS.metadataBytes]]) {
      const full = containedPath(root, relative(id, leaf));
      if (!fs.existsSync(full)) { delete item[key]; continue; }
      const bytes = readOwned(root, relative(id, leaf), limit), hash = digest(bytes);
      if (hash === item.pending[key].sha256) item[key] = item.pending[key];
      else if (hash !== item[key]?.sha256) throw Error('An interrupted PDF save contains an externally changed file. No copies were replaced.');
    }
    delete item.pending; changed = true;
  }
  if (changed) {
    if (recovered) readOwned(root, INDEX, 2 * 1024 * 1024, recovered.indexHash);
    writeIndex(root, index);
  }
  return index;
}
function writeIndex(root, index) { atomicWrite(root, INDEX, JSON.stringify(index, null, 2)); }
function annotationContext(data) {
  const documents = new Map(), annotations = new Map();
  for (const note of data?.notes || []) {
    if (note.kind === 'pdf') documents.set(note.id, note);
    else if (note.kind === 'annotation') {
      const id = note.pdfAnnotation?.documentId;
      if (!annotations.has(id)) annotations.set(id, []);
      annotations.get(id).push(note);
    }
  }
  return {data, documents, annotations, resolve: (_source, preamble) => String(preamble ?? '')};
}
function annotationSnapshot(data, documentId, prepared) {
  const context = prepared?.data === data ? prepared : annotationContext(data);
  const document = context.documents.get(documentId);
  if (!document) return null;
  const notes = context.annotations.get(documentId) || [];
  const snapshot = {version: 1, document: clone(document), notes: clone(notes).map(note => {
    const resolvedPreamble = context.resolve(note.source, note.preamble ?? data.settings?.preamble ?? '', note);
    return {...note, effectivePreamble: resolvedPreamble, resolvedPreamble};
  })};
  const text = JSON.stringify(snapshot);
  if (Buffer.byteLength(text) > PDF_LIMITS.metadataBytes) throw Error('The PDF annotations exceed the 16 MiB metadata limit.');
  return {...snapshot, revision: digest(text)};
}

class PDFStore {
  constructor({vaultStore, assetsPath, onStatus, workerFile, getResources, debounceMs = 300} = {}) {
    if (!vaultStore || !assetsPath) throw Error('PDF storage needs an active vault and application assets.');
    this.vaultStore = vaultStore; this.assetsPath = path.resolve(assetsPath);
    this.workerFile = unpackedPath(workerFile || path.join(__dirname, 'pdf-store-worker.cjs'));
    const unpackedAssets = unpackedPath(path.join(this.assetsPath, 'pdf-annotation-export.mjs'));
    this.workerAssetsPath = path.dirname(unpackedAssets);
    this.onStatus = typeof onStatus === 'function' ? onStatus : () => {};
    this.getResources = typeof getResources === 'function' ? getResources : null;
    this.debounceMs = debounceMs; this.jobs = new Map(); this.workers = new Set(); this.terminating = new Set(); this.paused = new Set();
    this.running = null; this.timer = null; this.sequence = 0; this.errors = new Map(); this.closed = false;
  }
  assert(vaultToken) {
    if (this.closed) throw Error('PDF storage is closed.');
    this.vaultStore.assertToken(vaultToken);
    if (this.vaultStore.recoveryRequired) throw Error('Recover this vault before changing its PDF copies.');
    return {token: vaultToken, root: this.vaultStore.active.path};
  }
  current(scope) {
    try { this.assert(scope.token); return this.vaultStore.active.path === scope.root && !this.paused.has(scope.token); }
    catch { return false; }
  }
  assertCurrent(scope) { if (!this.current(scope)) throw Error('The vault changed or closed. This PDF operation was cancelled.'); }
  key(scope, documentId) { return scope.root + '\0' + documentId; }
  notify(documentId) { try { this.onStatus({documentId}); } catch {} }
  async worker(scope, task) {
    this.assertCurrent(scope);
    const input = new Uint8Array(task.bytes), worker = new Worker(this.workerFile, {workerData: {...task, bytes: input, assetsPath: this.workerAssetsPath}, transferList: [input.buffer], resourceLimits: {maxOldGenerationSizeMb: 512}});
    const record = {worker, scope}; this.workers.add(record);
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, result) => { if (done) return; done = true; clearTimeout(timeout); this.workers.delete(record); worker.removeAllListeners(); const term = worker.terminate().catch(() => {}); this.terminating.add(term); term.finally(() => this.terminating.delete(term)); error ? reject(error) : resolve(result); };
      const timeout = setTimeout(() => finish(Error('PDF processing took too long. Your original PDF and annotation sources are safe.')), PDF_LIMITS.workerMilliseconds);
      worker.on('message', result => { if (!result?.ok) finish(Error(result?.error || 'This PDF could not be processed.')); else finish(null, result); });
      worker.on('error', error => finish(error));
      worker.on('exit', () => finish(Error('PDF processing was cancelled. Your original and annotation sources are safe.')));
      record.cancel = () => finish(Error('The vault changed or closed. This PDF operation was cancelled.'));
    });
  }
  index(root) { return recoverIndex(root, readIndex(root)); }
  snapshot(data, documentId, scope, prepared) {
    const snapshot = annotationSnapshot(data, documentId, prepared);
    if (!snapshot || !this.getResources) return snapshot;
    const resources = this.getResources({vaultToken: scope.token, notes: snapshot.notes});
    if (resources?.then) throw Error('PDF annotation resources must be snapshotted before queueing.');
    if (resources && ((resources.attachments?.length || 0) + (resources.projectFiles?.length || 0))) {
      const raw = JSON.stringify(resources);
      if (Buffer.byteLength(raw) > 70 * 1024 * 1024) throw Error('Portable PDF annotation resources exceed their 48 MiB limit.');
      snapshot.resources = JSON.parse(raw); snapshot.sourceRevision = snapshot.revision;
      snapshot.revision = digest(snapshot.revision + '\n' + digest(raw));
    }
    return snapshot;
  }
  metadata(id, item) {
    return {version: 1, fileName: item.name, sha256: item.original.sha256, pageCount: item.pageCount, annotations: []};
  }
  async inspect({vaultToken, base64} = {}) {
    const scope = this.assert(vaultToken); this.assertCurrent(scope);
    const bytes = decodedBytes(base64, PDF_LIMITS.inputBytes);
    const inspected = await this.worker(scope, {task: 'inspect', bytes});
    this.assertCurrent(scope);
    return {ok: true, isAnnotated: !!inspected.recovery, pageCount: inspected.pageCount, sha256: inspected.sha256, recovery: inspected.recovery, warnings: inspected.warnings};
  }
  async ensure({vaultToken, documentId, name, base64, sha256} = {}) {
    const scope = this.assert(vaultToken); this.assertCurrent(scope);
    if (!uuid(documentId)) throw Error('This PDF identifier is invalid.');
    const bytes = decodedBytes(base64, PDF_LIMITS.inputBytes);
    if (sha256 !== undefined && (!sha(sha256) || digest(bytes) !== sha256)) throw Error('The PDF bytes changed during import. Open the PDF again.');
    const inspected = await this.worker(scope, {task: 'inspect', bytes});
    this.assertCurrent(scope);
    const original = Buffer.from(inspected.bytes), actual = digest(original);
    if (actual !== inspected.sha256) throw Error('The PDF verification did not match its bytes.');
    const index = this.index(scope.root), existing = index.documents[documentId];
    if (existing) {
      if (existing.original.sha256 !== actual) throw Error('A different PDF already uses this identifier. No files were replaced.');
      readOwned(scope.root, relative(documentId, 'original.pdf'), PDF_LIMITS.originalBytes, actual);
      return {ok: true, created: false, documentId, pdfDocument: this.metadata(documentId, existing), folder: rootName(documentId), warnings: inspected.warnings, isAnnotated: !!inspected.recovery, recovery: inspected.recovery, imported: inspected.recovery};
    }
    if (Object.keys(index.documents).length >= PDF_LIMITS.documents) throw Error('This vault already contains 500 managed PDFs.');
    if (Object.values(index.documents).reduce((sum, value) => sum + value.original.bytes, 0) + original.length > PDF_LIMITS.totalOriginalBytes) throw Error('PDF originals in this vault exceed the 512 MiB storage limit. Use a separate vault for more PDFs.');
    const folder = containedPath(scope.root, rootName(documentId), {createParents: true, directory: true});
    // Never adopt an unregistered file or a partially recovered directory.
    if (fs.readdirSync(folder).length) throw Error('An unregistered PDF folder already exists. No files were replaced.');
    const target = containedPath(scope.root, relative(documentId, 'original.pdf'), {createParents: true});
    let fd = fs.openSync(target, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, original);
      fsyncSafeSync(fd);
      fs.closeSync(fd);
      fd = undefined;
    } catch (error) {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch {} fd = undefined; }
      try { unlinkWithRetrySync(target); } catch {}
      throw error;
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    }
    const item = {name: cleanName(name || inspected.recovery?.document?.pdfDocument?.fileName), pageCount: inspected.pageCount, createdAt: Date.now(), staged: true, original: fileInfo(original)};
    index.documents[documentId] = item;
    try { writeIndex(scope.root, index); }
    catch (error) { try { if (digest(readOwned(scope.root, relative(documentId, 'original.pdf'), PDF_LIMITS.originalBytes)) === actual) unlinkWithRetrySync(target); } catch {} throw error; }
    return {ok: true, created: true, documentId, pdfDocument: this.metadata(documentId, item), folder: rootName(documentId), warnings: inspected.warnings, isAnnotated: !!inspected.recovery, recovery: inspected.recovery, imported: inspected.recovery};
  }
  /** Call before committing the vault to prevent stranded annotation notes. */
  validateVaultData(data, vaultToken) {
    const scope = this.assert(vaultToken), notes = data?.notes;
    if (!Array.isArray(notes)) throw Error('The vault note list is invalid.');
    if (!notes.some(note => note.kind === 'pdf' || note.kind === 'annotation')) return true;
    const index = this.index(scope.root), documents = new Map();
    for (const note of notes) if (note.kind === 'pdf') {
      const meta = note.pdfDocument, owned = index.documents[note.id];
      if (!uuid(note.id) || !meta || meta.version !== 1 || !sha(meta.sha256) || !Number.isInteger(meta.pageCount) || meta.pageCount < 1 || meta.pageCount > 5000 || typeof meta.fileName !== 'string' || !meta.fileName.trim() || (meta.fileName.length > 200 && !legacyOverlengthName(meta.fileName)) || /[\\/\x00-\x1f]/.test(meta.fileName) || !Array.isArray(meta.annotations) || meta.annotations.length > 2000) throw Error('A PDF note contains invalid document metadata.');
      if (!owned || owned.original.sha256 !== meta.sha256 || owned.pageCount !== meta.pageCount) throw Error('Import this PDF into the vault before saving its annotations.');
      const anchors = new Set();
      for (const anchor of meta.annotations) {
        if (!anchor || typeof anchor.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(anchor.id) || anchors.has(anchor.id) || !Array.isArray(anchor.segments) || !anchor.segments.length || anchor.segments.length > 1000 || typeof anchor.quote !== 'string' || anchor.quote.length > 10000 || !/^#[a-f0-9]{6}$/i.test(anchor.color || '')) throw Error('A PDF annotation anchor is invalid.');
        anchors.add(anchor.id);
        for (const key of ['createdAt', 'updatedAt']) if (anchor[key] !== undefined && !Number.isFinite(typeof anchor[key] === 'number' ? anchor[key] : Date.parse(anchor[key]))) throw Error('A PDF annotation has an invalid date.');
        if (anchor.segments.reduce((sum, segment) => sum + (segment?.quads?.length || 0), 0) > 1000 || (anchor.highlight !== undefined && typeof anchor.highlight !== 'boolean')) throw Error('A PDF annotation contains too many coordinates or an invalid highlight option.');
        for (const segment of anchor.segments) if (!Number.isInteger(segment.page) || segment.page < 1 || segment.page > meta.pageCount || !Array.isArray(segment.quads) || !segment.quads.length || segment.quads.length > 1000 || segment.quads.some(quad => !Array.isArray(quad) || quad.length !== 8 || quad.some(n => !Number.isFinite(n) || Math.abs(n) > 100000))) throw Error('A PDF highlight has invalid page coordinates.');
      }
      for (const anchor of meta.annotations) for (const segment of anchor.segments) for (const quad of segment.quads) {
        const points = [[quad[0],quad[1]],[quad[2],quad[3]],[quad[6],quad[7]],[quad[4],quad[5]]];
        const crosses = points.map((p,i) => { const q=points[(i+1)%4],r=points[(i+2)%4]; return (q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0]); });
        if (crosses.some(n => Math.abs(n) < .0001) || !crosses.every(n => Math.sign(n) === Math.sign(crosses[0]))) throw Error('A PDF annotation has crossed or empty selection coordinates.');
      }
      documents.set(note.id, anchors);
    }
    for (const note of notes) if (note.kind === 'annotation') {
      if (!note.pdfAnnotation || !documents.get(note.pdfAnnotation.documentId)?.has(note.pdfAnnotation.anchorId)) throw Error('Each annotation note must stay connected to its original PDF and text anchor.');
    }
    return true;
  }
  /** The caller has already saved newData. The worker reads immutable copies
   * of exactly that revision; subsequent saves replace its queued successor. */
  onVaultSaved(oldData, newData) {
    const scope = this.assert(this.vaultStore.token); this.assertCurrent(scope);
    const index = this.index(scope.root); let changed = false;
    // One immutable-data index per synchronous batch avoids rescanning the
    // entire vault and reparsing the ownership index for every PDF. Resource
    // callbacks and containment checks still run fresh for each document.
    const prepared = annotationContext(newData), ids = new Set(prepared.documents.keys());
    for (const [id, item] of Object.entries(index.documents)) if (ids.has(id) && item.staged) { item.staged = false; changed = true; }
    if (changed) writeIndex(scope.root, index);
    for (const [key, job] of this.jobs) if (job.scope.root === scope.root && !ids.has(job.documentId)) this.jobs.delete(key);
    for (const id of ids) {
      try { this.queue(scope, this.snapshot(newData, id, scope, prepared), index); }
      catch (error) { this.errors.set(this.key(scope, id), error.message); this.notify(id); }
    }
    this.schedule();
    return {ok: true, queued: this.jobs.size};
  }
  activate() {
    for (const item of this.workers) if (!this.current(item.scope)) item.cancel();
    for (const [key, job] of this.jobs) if (!this.current(job.scope)) this.jobs.delete(key);
    const token = this.vaultStore.token; this.paused.delete(token);
    this.cleanupStaged(token);
    return this.onVaultSaved(null, this.vaultStore.state.data);
  }
  queue(scope, snapshot, preparedIndex) {
    if (!snapshot) return;
    const documentId = snapshot.document.id, key = this.key(scope, documentId), item = (preparedIndex || this.index(scope.root)).documents[documentId];
    if (!item) throw Error('The vault copy of this PDF is missing. Reopen the original PDF to recover it.');
    if (item.original.sha256 !== snapshot.document.pdfDocument.sha256) throw Error('The annotation source does not match its original PDF.');
    if (item.annotated?.revision === snapshot.revision && item.sidecar?.revision === snapshot.revision && fs.existsSync(containedPath(scope.root, relative(documentId, 'annotated.pdf'))) && fs.existsSync(containedPath(scope.root, relative(documentId, 'annotations.json')))) { this.jobs.delete(key); this.errors.delete(key); return; }
    if (this.running?.key === key && this.running.snapshot.revision === snapshot.revision && this.running.scope.token === scope.token) { this.jobs.delete(key); this.errors.delete(key); return; }
    this.jobs.set(key, {key, documentId, scope, snapshot, sequence: ++this.sequence}); this.errors.delete(key); this.notify(documentId);
  }
  schedule(delay = this.debounceMs) {
    if (this.timer || this.running || this.closed || !this.jobs.size) return;
    this.timer = setTimeout(() => { this.timer = null; this.drain().catch(() => {}); }, delay);
    this.timer.unref?.();
  }
  async drain() {
    if (this.running || this.closed) return;
    while (this.jobs.size && !this.closed) {
      const [key, job] = this.jobs.entries().next().value; this.jobs.delete(key);
      if (!this.current(job.scope)) continue;
      this.running = job;
      try {
        const index = this.index(job.scope.root), owned = index.documents[job.documentId];
        if (!owned) continue;
        const original = readOwned(job.scope.root, relative(job.documentId, 'original.pdf'), PDF_LIMITS.originalBytes, owned.original.sha256);
        const result = await this.worker(job.scope, {task: 'export', bytes: original, document: job.snapshot.document, notes: job.snapshot.notes, resources: job.snapshot.resources});
        this.assertCurrent(job.scope);
        // A completion from a previous save must never replace a newer copy.
        const current = this.snapshot(this.vaultStore.state.data, job.documentId, job.scope);
        if (!current || current.revision !== job.snapshot.revision || this.jobs.get(key)?.sequence > job.sequence) continue;
        const updated = this.index(job.scope.root), item = updated.documents[job.documentId];
        if (!item || item.original.sha256 !== owned.original.sha256) continue;
        const output = Buffer.from(result.bytes), sidecar = Buffer.from(JSON.stringify({version: 1, revision: current.revision, document: current.document, notes: current.notes}, null, 2), 'utf8');
        if (output.length > PDF_LIMITS.annotatedBytes || sidecar.length > PDF_LIMITS.metadataBytes) throw Error('The annotated PDF exceeds its storage limit. Your source notes are saved.');
        // Respect manually modified working copies instead of silently replacing
        // them. An immutable source mismatch is always a hard stop as well.
        readOwned(job.scope.root, relative(job.documentId, 'original.pdf'), PDF_LIMITS.originalBytes, item.original.sha256);
        for (const [leaf, meta, limit] of [['annotated.pdf', item.annotated, PDF_LIMITS.annotatedBytes], ['annotations.json', item.sidecar, PDF_LIMITS.metadataBytes]]) {
          const full = containedPath(job.scope.root, relative(job.documentId, leaf));
          if (fs.existsSync(full)) {
            if (!meta) throw Error('An unregistered annotated copy already exists. No files were replaced.');
            readOwned(job.scope.root, relative(job.documentId, leaf), limit, meta.sha256);
          }
        }
        item.pending = {annotated: {...fileInfo(output), revision: current.revision, updatedAt: Date.now()}, sidecar: {...fileInfo(sidecar), revision: current.revision}};
        writeIndex(job.scope.root, updated);
        atomicWrite(job.scope.root, relative(job.documentId, 'annotations.json'), sidecar);
        atomicWrite(job.scope.root, relative(job.documentId, 'annotated.pdf'), output);
        item.annotated = item.pending.annotated; item.sidecar = item.pending.sidecar; item.staged = false; item.warnings = (result.warnings || []).filter(value => typeof value === 'string').slice(0, 20).map(value => value.slice(0, 1000)); delete item.pending;
        writeIndex(job.scope.root, updated); this.errors.delete(key);
      } catch (error) {
        if (this.current(job.scope)) this.errors.set(key, String(error.message || error).slice(0, 1000));
      } finally { this.running = null; this.notify(job.documentId); }
    }
  }
  async flush({vaultToken, documentId} = {}) {
    const scope = this.assert(vaultToken); this.assertCurrent(scope);
    if (documentId && !uuid(documentId)) throw Error('This PDF identifier is invalid.');
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    // Re-derive the requested/current committed revision before waiting.
    const data = this.vaultStore.state.data, prepared = annotationContext(data), index = this.index(scope.root);
    for (const id of prepared.documents.keys()) {
      if (documentId && id !== documentId) continue;
      if (documentId) this.queue(scope, this.snapshot(data, id, scope, prepared), index);
      else {
        try { this.queue(scope, this.snapshot(data, id, scope, prepared), index); }
        catch (error) { this.errors.set(this.key(scope, id), error.message); this.notify(id); }
      }
    }
    if (!this.running) await this.drain();
    while (this.running || [...this.jobs.values()].some(job => job.scope.token === vaultToken && (!documentId || job.documentId === documentId))) {
      await new Promise(resolve => setTimeout(resolve, 20)); this.assertCurrent(scope);
      if (!this.running && this.jobs.size) await this.drain();
    }
    this.assertCurrent(scope);
    return documentId ? this.status({vaultToken, documentId}) : {ok: true};
  }
  status({vaultToken, documentId} = {}) {
    const scope = this.assert(vaultToken); if (!uuid(documentId)) throw Error('This PDF identifier is invalid.');
    const item = this.index(scope.root).documents[documentId], key = this.key(scope, documentId);
    if (!item) return {ok: true, documentId, state: 'unavailable', error: 'The vault copy of this PDF is missing.'};
    const pending = this.jobs.has(key) || this.running?.key === key;
    let error = this.errors.get(key) || '', snapshot = null;
    try { snapshot = this.snapshot(this.vaultStore.state.data, documentId, scope); }
    catch (err) { if (!error) error = String(err?.message || err).slice(0, 1000); }
    const isCurrent = Boolean(snapshot && item.annotated?.revision === snapshot.revision && item.sidecar?.revision === snapshot.revision);
    return {ok: true, documentId, state: error ? 'error' : pending ? 'updating' : item.staged ? 'staged' : isCurrent ? 'ready' : 'pending', error, folder: rootName(documentId), fileName: item.name, pageCount: item.pageCount, originalHash: item.original.sha256, revision: item.annotated?.revision || '', originalBytes: item.original.bytes, annotatedBytes: item.annotated?.bytes || 0, warnings: item.warnings || []};
  }
  async read({vaultToken, documentId, variant = 'original'} = {}) {
    let scope = this.assert(vaultToken); if (!uuid(documentId) || !['original', 'annotated'].includes(variant)) throw Error('Choose an original or annotated vault PDF.');
    if (variant === 'annotated') {
      const status = await this.flush({vaultToken, documentId});
      if (status.state !== 'ready') throw Error(status.error || 'The annotated copy is not ready. Its annotation notes and original PDF are saved.');
      scope = this.assert(vaultToken);
    }
    const item = this.index(scope.root).documents[documentId]; if (!item) throw Error('The vault copy of this PDF is missing.');
    const meta = item[variant]; if (!meta) throw Error('The annotated copy has not been generated yet.');
    const bytes = readOwned(scope.root, relative(documentId, variant + '.pdf'), variant === 'original' ? PDF_LIMITS.originalBytes : PDF_LIMITS.annotatedBytes, meta.sha256);
    return {ok: true, documentId, variant, fileName: item.name, pageCount: item.pageCount, sha256: meta.sha256, base64: bytes.toString('base64'), folder: rootName(documentId)};
  }
  /** Only uncommitted imports may be discarded; deleting a PDF note must be an
   * explicit data operation that also handles every dependent annotation. */
  discard({vaultToken, documentId} = {}) {
    const scope = this.assert(vaultToken); if (!uuid(documentId)) throw Error('This PDF identifier is invalid.');
    const index = this.index(scope.root), item = index.documents[documentId]; if (!item) return {ok: true, removed: false};
    if (!item.staged || this.vaultStore.state.data.notes.some(note => note.id === documentId || note.pdfAnnotation?.documentId === documentId)) throw Error('A saved PDF or annotation note still owns this copy. Delete it through the vault.');
    const target = containedPath(scope.root, relative(documentId, 'original.pdf'));
    readOwned(scope.root, relative(documentId, 'original.pdf'), PDF_LIMITS.originalBytes, item.original.sha256);
    item.discarding = true; writeIndex(scope.root, index);
    unlinkWithRetrySync(target); delete index.documents[documentId]; writeIndex(scope.root, index);
    try { fs.rmdirSync(containedPath(scope.root, rootName(documentId), {directory: true})); } catch {}
    return {ok: true, removed: true};
  }
  cleanupStaged(vaultToken) {
    const scope = this.assert(vaultToken), index = this.index(scope.root), referenced = new Set(this.vaultStore.state.data.notes.flatMap(note => [note.id, note.pdfAnnotation?.documentId]).filter(Boolean));
    const removed = [];
    for (const [id, item] of Object.entries(index.documents)) if (item.staged && !referenced.has(id)) {
      try { if (this.discard({vaultToken, documentId: id}).removed) removed.push(id); }
      catch (error) { this.errors.set(this.key(scope, id), error.message); }
    }
    return {ok: true, removed};
  }
  /** Pause before a vault-deletion confirmation so the exact-file plan remains
   * stable. Resume on cancellation; activate() resumes the newly active vault. */
  async pause(vaultToken) {
    this.assert(vaultToken); this.paused.add(vaultToken);
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    for (const [key, job] of this.jobs) if (job.scope.token === vaultToken) this.jobs.delete(key);
    for (const item of [...this.workers]) if (item.scope.token === vaultToken) item.cancel();
    while (this.running?.scope.token === vaultToken) await new Promise(resolve => setTimeout(resolve, 5));
    return {ok: true};
  }
  resume(vaultToken) { this.assert(vaultToken); this.paused.delete(vaultToken); return this.onVaultSaved(null, this.vaultStore.state.data); }
  ownedPaths(vaultToken) {
    const scope = this.assert(vaultToken), index = readIndex(scope.root), files = [];
    const recoveredIds = new Set(index[RECOVERED_NAMES]?.ids || []);
    for (const [id, item] of Object.entries(index.documents)) {
      if (item.discarding === true) {
        if (!item.staged || item.annotated || item.sidecar || item.pending) throw Error('A PDF staging cleanup record is invalid. No files were removed.');
        const origRel = relative(id, 'original.pdf'), origFull = containedPath(scope.root, origRel);
        if (fs.existsSync(origFull)) {
          const bytes = readOwned(scope.root, origRel, PDF_LIMITS.originalBytes, item.original.sha256);
          if (recoveredIds.has(id) && bytes.length !== item.original.bytes) throw Error('The PDF ownership index does not match its original file size. No PDF files were changed.');
          files.push({path: origRel, hash: item.original.sha256, bytes: bytes.length, kind: 'pdf-original'});
        }
        continue;
      }
      const origRel = relative(id, 'original.pdf');
      const origBytes = readOwned(scope.root, origRel, PDF_LIMITS.originalBytes, item.original.sha256);
      if (recoveredIds.has(id) && origBytes.length !== item.original.bytes) throw Error('The PDF ownership index does not match its original file size. No PDF files were changed.');
      files.push({path: origRel, hash: item.original.sha256, bytes: origBytes.length, kind: 'pdf-original'});
      for (const [key, leaf, kind, limit] of [
        ['annotated', 'annotated.pdf', 'pdf-annotated', PDF_LIMITS.annotatedBytes],
        ['sidecar', 'annotations.json', 'pdf-metadata', PDF_LIMITS.metadataBytes],
      ]) {
        const rel = relative(id, leaf);
        if (item.pending?.[key]) {
          const full = containedPath(scope.root, rel);
          if (!fs.existsSync(full)) continue;
          const bytes = readOwned(scope.root, rel, limit), actualHash = digest(bytes);
          if (actualHash !== item.pending[key].sha256 && actualHash !== item[key]?.sha256) throw Error('An interrupted PDF save contains an externally changed file. No copies were replaced.');
          files.push({path: rel, hash: actualHash, bytes: bytes.length, kind});
          continue;
        }
        const meta = item[key];
        if (!meta) continue;
        const bytes = readOwned(scope.root, rel, limit, meta.sha256);
        files.push({path: rel, hash: meta.sha256, bytes: bytes.length, kind});
      }
    }
    const file = containedPath(scope.root, INDEX);
    if (fs.existsSync(file)) { const bytes = readOwned(scope.root, INDEX, 2 * 1024 * 1024); files.push({path: INDEX, hash: digest(bytes), bytes: bytes.length, kind: 'pdf-index'}); }
    return {ok: true, files, documentCount: Object.keys(index.documents).length, bytes: files.reduce((sum, item) => sum + item.bytes, 0)};
  }
  backup({vaultToken} = {}) {
    const scope = this.assert(vaultToken), index = this.index(scope.root), files = []; let total = 0;
    const ids = new Set(this.vaultStore.state.data.notes.filter(note => note.kind === 'pdf').map(note => note.id));
    for (const id of ids) {
      const item = index.documents[id]; if (!item) throw Error('A PDF original is missing. Restore it before making a complete vault backup.');
      const bytes = readOwned(scope.root, relative(id, 'original.pdf'), PDF_LIMITS.originalBytes, item.original.sha256);
      total += bytes.length; if (total > PDF_LIMITS.backupBytes) throw Error('PDF originals exceed the 256 MiB portable-backup limit. Copy this vault folder to back up all of its PDFs.');
      files.push({documentId: id, name: item.name, sha256: item.original.sha256, pageCount: item.pageCount, base64: bytes.toString('base64')});
    }
    return {ok: true, version: 1, files, bytes: total};
  }
  async restore({vaultToken, files} = {}) {
    const scope = this.assert(vaultToken); this.assertCurrent(scope);
    if (!Array.isArray(files) || files.length > PDF_LIMITS.documents) throw Error('The PDF backup has too many documents.');
    const seen = new Set(), parsed = []; let total = 0;
    for (const file of files) {
      if (!file || !uuid(file.documentId) || seen.has(file.documentId) || !sha(file.sha256)) throw Error('The PDF backup contains invalid or duplicate document identifiers.');
      seen.add(file.documentId); const bytes = decodedBytes(file.base64); total += bytes.length;
      if (total > PDF_LIMITS.backupBytes || digest(bytes) !== file.sha256) throw Error('The PDF backup is too large or its original checksum does not match.');
      parsed.push({...file, bytes});
    }
    const index = this.index(scope.root);
    for (const file of parsed) { const existing = index.documents[file.documentId]; if (existing && existing.original.sha256 !== file.sha256) throw Error('A different PDF with this identifier already exists. Restore the backup into another vault.'); }
    const prepared = [];
    // Validate every file before creating any managed originals.
    for (const file of parsed) {
      const inspected = await this.worker(scope, {task: 'inspect', bytes: file.bytes}); this.assertCurrent(scope);
      if (inspected.sha256 !== file.sha256 || inspected.pageCount !== file.pageCount || inspected.recovery) throw Error('A PDF backup must contain the exact immutable original and matching page count.');
      prepared.push(file);
    }
    const created = [];
    try {
      for (const file of prepared) {
        this.assertCurrent(scope);
        const result = await this.ensure({vaultToken, documentId: file.documentId, name: file.name, base64: file.base64, sha256: file.sha256});
        if (result.created) created.push(file.documentId);
      }
    } catch (error) { if (this.current(scope)) for (const documentId of created) try { this.discard({vaultToken, documentId}); } catch {} throw error; }
    return {ok: true, imported: created.length, stagedDocumentIds: created};
  }
  async close() {
    this.closed = true; if (this.timer) clearTimeout(this.timer); this.timer = null; this.jobs.clear();
    for (const item of [...this.workers]) item.cancel();
    while (this.running) await new Promise(resolve => setTimeout(resolve, 5));
    if (this.terminating.size) {
      let timer;
      await Promise.race([
        Promise.allSettled([...this.terminating]),
        new Promise(resolve => { timer = setTimeout(resolve, 2000); timer.unref?.(); }),
      ]);
      clearTimeout(timer);
    }
  }
}
module.exports = {PDFStore, PDF_LIMITS, decodedBytes, annotationSnapshot, readIndex};
