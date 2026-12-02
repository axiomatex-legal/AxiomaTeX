'use strict';

// Parsing and serializing large documents happens off the Electron main thread.
// The worker receives bytes, never paths or filesystem write authority.
const {parentPort, workerData} = require('node:worker_threads');
const {pathToFileURL} = require('node:url');
const path = require('node:path');
const {createHash, webcrypto} = require('node:crypto');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

(async () => {
  const {assetsPath, task, bytes} = workerData;
  const exporter = await import(pathToFileURL(path.join(assetsPath, 'pdf-annotation-export.mjs')).href);
  const {PDFDocument} = await import(pathToFileURL(path.join(assetsPath, 'vendor/pdf-lib.mjs')).href);
  if (task === 'inspect') {
    let original = new Uint8Array(bytes), recovery = null, warnings = [];
    const extracted = await exporter.extractAnnotatedPDF(original);
    if (extracted) {
      original = new Uint8Array(extracted.originalBytes);
      recovery = {document: extracted.document, notes: extracted.notes, resources: extracted.resources || {attachments: [], projectFiles: []}};
      warnings = extracted.warnings || [];
    }
    if (original.byteLength > 64 * 1024 * 1024) throw Error('The original PDF must be no larger than 64 MiB.');
    const pdf = await PDFDocument.load(original, {ignoreEncryption: false, updateMetadata: false});
    if (pdf.isEncrypted) throw Error('Unlock this PDF before adding highlights or annotation notes.');
    const pageCount = pdf.getPageCount();
    if (pageCount < 1 || pageCount > 5000) throw Error('Use a PDF with between 1 and 5,000 pages.');
    const output = new Uint8Array(original);
    parentPort.postMessage({ok: true, bytes: output, sha256: digest(output), pageCount, recovery, warnings}, [output.buffer]);
    return;
  }
  if (task === 'export') {
    const result = await exporter.exportAnnotatedPDF({originalBytes: new Uint8Array(bytes), document: workerData.document, notes: workerData.notes, resources: workerData.resources});
    const output = new Uint8Array(result.bytes);
    if (output.byteLength > 256 * 1024 * 1024) throw Error('The annotated copy exceeds the 256 MiB working-copy limit. Export fewer annotations or use a smaller PDF.');
    parentPort.postMessage({ok: true, bytes: output, warnings: result.warnings || []}, [output.buffer]);
    return;
  }
  throw Error('Unknown PDF background operation.');
})().catch(error => {
  const message = /encrypt|password/i.test(String(error?.message))
    ? 'Unlock this PDF before adding highlights or annotation notes.'
    : (error instanceof TypeError || /parse|xref|invalid object/i.test(String(error?.message)))
      ? 'This PDF appears damaged or unsupported. Open a readable PDF and try again.'
      : String(error?.message || 'This PDF could not be processed.').slice(0, 1000);
  parentPort.postMessage({ok: false, error: message});
});
