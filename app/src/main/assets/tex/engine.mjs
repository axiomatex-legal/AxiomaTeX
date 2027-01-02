/* Axiom Notes offline PDFLaTeX adapter. SPDX-License-Identifier: AGPL-3.0-only */
import {normalizeCompileFiles, normalizeCompileFileAliases, knownAttachmentDigest, registerAttachmentDigest} from './attachments.mjs';
import {normalizeTeXResources,immutableTeXDigest,captureByteCanary,matchesByteCanary} from './resources.mjs';
export {normalizeCompileFiles, normalizeCompileFileAliases, validCompileAliasPath, validAttachmentPath, COMPILE_ATTACHMENT_LIMITS, registerAttachmentDigest, knownAttachmentDigest} from './attachments.mjs';
export {normalizeTeXResources, validTeXResourcePath, TEX_RESOURCE_LIMITS, registerImmutableTeXBytes, immutableTeXDigest} from './resources.mjs';

/** Runs actual pdfTeX + LaTeX in a dedicated worker with local resource files. */
export class AxiomTeXEngine {
  constructor(options = {}) {
    this.baseUrl = options.baseUrl || new URL('./', import.meta.url);
    this.timeoutMs = options.timeoutMs || 20000;
    this.initTimeoutMs = options.initTimeoutMs || 30000;
    this.bundleProvider = typeof options.bundleProvider === 'function' ? options.bundleProvider : null;
    this.worker = null;
    this._pending = new Map();
    this._nextId = 1;
    this._loading = null;
    this._jobQueue = [];
    this._draining = false;
    this._boot = null;
    this._generation = 0;
    this._queueEpoch = 0;
    this._syncedResourceSignature = null;
    this._syncedFilesSignature = null;
  }

  isReady() { return !!this.worker && this._ready === true; }

  async load() {
    if (this.isReady()) return this;
    if (this._loading) return this._loading;
    const generation = ++this._generation;
    this._loading = this._start(generation).catch(error => {
      if (generation === this._generation) this._terminate(error);
      throw error;
    }).finally(() => {
      if (generation === this._generation) this._loading = null;
    });
    return this._loading;
  }

  async _start(generation) {
    const worker = new Worker(new URL('swiftlatexpdftex.js', this.baseUrl));
    this.worker = worker;
    this._ready = false;
    this._syncedResourceSignature = null;
    this._syncedFilesSignature = null;
    const boot = new Promise((resolve, reject) => { this._boot = {resolve, reject}; });
    boot.catch(() => {}); // Mark cancellation while fetching assets as handled.
    const timer = setTimeout(() => {
      if (generation === this._generation) this._terminate(new Error('The local PDFLaTeX engine took too long to load.'));
    }, this.initTimeoutMs);
    worker.onmessage = event => {
      if (this.worker !== worker) return;
      const data = event.data || {};
      if (!data.cmd && data.result === 'ok') {
        this._boot?.resolve(); this._boot = null; return;
      }
      if (data.cmd === 'axiom-abort') {
        this._terminate(new Error(data.log || data.reason || 'The local PDFLaTeX engine crashed.'));
        return;
      }
      const pending = this._pending.get(data.id);
      if (!pending) return;
      if(data.cmd==='axiom-progress') {
        try{Promise.resolve(pending.onProgress?.(data.progress)).catch(()=>{});}catch{}
        return;
      }
      if (data.fatal) {
        this._terminate(new Error(data.log || 'The local PDFLaTeX engine crashed.'));
        return;
      }
      this._pending.delete(data.id);
      clearTimeout(pending.timer);
      pending.resolve(data);
    };
    worker.onerror = event => {
      if (this.worker === worker) this._terminate(new Error(event.message || 'The local PDFLaTeX worker could not start.'));
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this._terminate(new Error('The local PDFLaTeX worker returned unreadable data.'));
    };
    try {
      let bundle, index;
      if (this.bundleProvider) {
        const provided = await this.bundleProvider(this.baseUrl);
        bundle = provided.bundle;
        index = provided.index;
      } else {
        const [bundleResponse, indexResponse] = await Promise.all([
          fetch(new URL('tex-bundle.bin', this.baseUrl)),
          fetch(new URL('tex-index.json', this.baseUrl)),
        ]);
        if (!bundleResponse.ok || !indexResponse.ok) throw new Error('The bundled LaTeX files could not be opened.');
        [bundle, index] = await Promise.all([bundleResponse.arrayBuffer(), indexResponse.json()]);
      }
      await boot;
      if (generation !== this._generation || this.worker !== worker) throw new Error('The PDFLaTeX engine was restarted.');
      await this._request('axiom-init', {bundle, index}, this.initTimeoutMs, [bundle]);
      this._ready = true;
      return this;
    } finally { clearTimeout(timer); }
  }

  _request(cmd, data, timeoutMs, transfer = [], onProgress) {
    return new Promise((resolve, reject) => {
      if (!this.worker) { reject(new Error('The PDFLaTeX engine is closed.')); return; }
      const id = this._nextId++;
      const timer = setTimeout(() => {
        const error = new Error(`PDFLaTeX was stopped after ${Math.round(timeoutMs / 1000)} seconds. Check the last command or try a shorter note.`);
        error.code = 'TIMEOUT';
        this._terminate(error);
      }, timeoutMs);
      this._pending.set(id, {resolve, reject, timer,onProgress});
      try {
        this.worker.postMessage({cmd, id, ...data}, transfer);
      } catch (postError) {
        this._pending.delete(id);
        clearTimeout(timer);
        reject(postError);
      }
    });
  }

  /** Compile a complete document; calls serialize and TeX errors return status != 0.
   * options.aux seeds the isolated workspace with full-note labels. Use one pass
   * for a fragment so the seed is not replaced by that fragment's own aux file.
   * options.files is a map/object of safe attachments/... PNG/JPEG paths to
   * Uint8Array or ArrayBuffer bytes; files are wiped before the next document.
   * options.texResources supplies installed resources under texmf/. These are
   * isolated per job and cannot replace immutable bundled formats or files.
   */
  compile(source, options = {}) {
    const epoch = this._queueEpoch;
    const isCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : null;
    const priority = options.priority === 'low' ? 1 : 0;
    let sourceText,files,fileAliases,texResources,attachmentError;
    try { sourceText=String(source);files=normalizeCompileFiles(options.files);fileAliases=normalizeCompileFileAliases(options.fileAliases,files);texResources=normalizeTeXResources(options.texResources); } catch(error) { attachmentError=error; }
    return new Promise(resolve => {
      const entry = {
        priority,
        run: async () => {
          try {
            if(epoch!==this._queueEpoch)throw new Error('The PDFLaTeX engine was closed.');
            if(isCurrent&&!isCurrent())return {pdf: null, aux: '', log: 'Compilation superseded.', status: -254, superseded: true};
            if(attachmentError)throw attachmentError;
            await this.load();
            if(epoch!==this._queueEpoch)throw new Error('The PDFLaTeX engine was closed.');
            if(isCurrent&&!isCurrent())return {pdf: null, aux: '', log: 'Compilation superseded.', status: -254, superseded: true};
            const incrementalKey=typeof options.incrementalKey==='string'&&options.incrementalKey.length<=4096?options.incrementalKey:'';
            const adaptive=options.adaptive===true||!!incrementalKey||!!options.seedToken;
            const [resourceSignature,filesSignature]=await Promise.all([
              compileResourceSignature(texResources),
              compileFilesSignature(files,fileAliases),
            ]);
            if(epoch!==this._queueEpoch)throw new Error('The PDFLaTeX engine was closed.');
            if(isCurrent&&!isCurrent())return {pdf: null, aux: '', log: 'Compilation superseded.', status: -254, superseded: true};
            const fingerprints=adaptive||options.seedToken||options.retainAuxiliary?await compileInputSignatures(files,texResources,typeof options.preamble==='string'?options.preamble:sourceText,fileAliases):null;
            if(epoch!==this._queueEpoch)throw new Error('The PDFLaTeX engine was closed.');
            if(isCurrent&&!isCurrent())return {pdf: null, aux: '', log: 'Compilation superseded.', status: -254, superseded: true};
            const generation = this._generation, worker = this.worker;
            const reuseResources=Boolean(resourceSignature&&resourceSignature===this._syncedResourceSignature);
            const reuseFiles=Boolean(filesSignature&&filesSignature===this._syncedFilesSignature);
            const runCompileRequest = (reuseRes,reuseAtt) => this._request('axiom-compile', {
              source: sourceText,
              passes: options.passes === 1 ? 1 : 2,
              aux: typeof options.aux === 'string' ? options.aux : '',
              ...(reuseAtt?{reuseFiles:true,filesSignature}:{reuseFiles:false,filesSignature:filesSignature||'',files,fileAliases}),
              ...(reuseRes?{reuseResources:true,resourceSignature}:{reuseResources:false,resourceSignature:resourceSignature||'',texResources}),
              ...(fingerprints?{adaptive,incrementalKey,seedToken:typeof options.seedToken==='string'?options.seedToken:'',
                retainAuxiliary:!!incrementalKey||options.retainAuxiliary===true,...fingerprints}:{}),
            }, options.timeoutMs || this.timeoutMs, [], options.onProgress);
            let result;
            try {
              let tryRes = reuseResources, tryAtt = reuseFiles;
              for (let attempt = 0; attempt < 3; attempt++) {
                result = await runCompileRequest(tryRes, tryAtt);
                if (this._generation === generation && this.worker === worker) {
                  this._syncedResourceSignature = typeof result.resourceSignature === 'string' && result.resourceSignature ? result.resourceSignature : null;
                  this._syncedFilesSignature = typeof result.filesSignature === 'string' && result.filesSignature ? result.filesSignature : null;
                }
                const needResRetry = tryRes && Boolean(result.resourceOutOfSync);
                const needAttRetry = tryAtt && Boolean(result.filesOutOfSync);
                if ((!needResRetry && !needAttRetry) || attempt >= 2) break;
                if (epoch !== this._queueEpoch || (isCurrent && !isCurrent()) || this._generation !== generation || this.worker !== worker) break;
                if (needResRetry) tryRes = false;
                if (needAttRetry) tryAtt = false;
              }
            } catch (reqError) {
              if (this._generation === generation && this.worker === worker) {
                this._syncedResourceSignature = null;
                this._syncedFilesSignature = null;
              }
              throw reqError;
            }
            return {pdf: result.pdf ? new Uint8Array(result.pdf) : null, aux: result.aux || '', positions: result.positions || '', log: result.log || '', status: result.status,
              bibliographyLog:result.bibliographyLog||'',bibliographyStatus:result.bibliographyStatus??null,
              ...(result.auxiliaryToken?{auxiliaryToken:result.auxiliaryToken}:{}),...(result.metrics?{metrics:result.metrics}:{})};
          } catch (error) {
            return {pdf: null, aux: '', log: error.message || String(error), status: error.code === 'TIMEOUT' ? 124 : -254};
          }
        },
        resolve,
      };
      // Priority 0 (real document/fragment edits) inserts ahead of priority 1 (background navigation)
      if (priority === 0) {
        const lowIdx = this._jobQueue.findIndex(item => item.priority > 0);
        if (lowIdx >= 0) this._jobQueue.splice(lowIdx, 0, entry);
        else this._jobQueue.push(entry);
      } else {
        this._jobQueue.push(entry);
      }
      this._drainQueue();
    });
  }

  _drainQueue() {
    if (this._draining) return;
    const next = this._jobQueue.shift();
    if (!next) return;
    this._draining = true;
    next.run().then(
      result => { next.resolve(result); },
      error => { next.resolve({pdf: null, aux: '', log: error?.message || String(error), status: -254}); }
    ).finally(() => {
      this._draining = false;
      this._drainQueue();
    });
  }

  _terminate(error = new Error('The PDFLaTeX engine was closed.')) {
    ++this._generation;
    this.worker?.terminate();
    this.worker = null;
    this._ready = false;
    this._syncedResourceSignature = null;
    this._syncedFilesSignature = null;
    this._loading = null;
    this._boot?.reject(error);
    this._boot = null;
    for (const pending of this._pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this._pending.clear();
  }

  /** Cancels running and already queued jobs. New calls may start a fresh worker. */
  close() { ++this._queueEpoch; this._terminate(); }

  /** Cancels the current job and reloads the offline engine. */
  async restart() { this.close(); return this.load(); }
}

const byteDigestCache=new WeakMap(),stringDigestCache=new Map();
function cacheStringDigest(key,value) {
  if(stringDigestCache.size>=64)stringDigestCache.delete(stringDigestCache.keys().next().value);
  stringDigestCache.set(key,value);return value;
}
/** SHA-256 bytes with O(1) canary-validated WeakMap caching; callers must not mutate cached Uint8Arrays in place. */
async function digestBytesShared(bytes) {
  const immutable=immutableTeXDigest(bytes);
  if(immutable)return immutable;
  const knownAtt=knownAttachmentDigest(bytes);
  if(knownAtt)return knownAtt;
  if(bytes instanceof Uint8Array){
    const cached=byteDigestCache.get(bytes);
    if(cached){
      if(matchesByteCanary(bytes,cached))return cached.digest;
      byteDigestCache.delete(bytes);
    }
  }
  const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('');
  if(bytes instanceof Uint8Array){byteDigestCache.set(bytes,{digest:hex,...captureByteCanary(bytes)});registerAttachmentDigest(bytes,hex);}
  return hex;
}
async function digestTextShared(text) {
  const key=String(text);
  if(stringDigestCache.has(key)){const hit=stringDigestCache.get(key);stringDigestCache.delete(key);stringDigestCache.set(key,hit);return hit;}
  return cacheStringDigest(key,await digestBytesShared(new TextEncoder().encode(key)));
}

const frozenResourceSigCache=new WeakMap();
/** Content-addressed fingerprint for a worker's mounted /texres resource set. */
export async function compileResourceSignature(resources=[]) {
  if(!resources?.length)return 'empty';
  if(!globalThis.crypto?.subtle)return null;
  if(Object.isFrozen(resources)&&frozenResourceSigCache.has(resources))return frozenResourceSigCache.get(resources);
  const rows=resources.map(({path,bytes})=>({path,bytes})).sort((a,b)=>a.path.localeCompare(b.path));
  const inputs=[];
  for(let start=0;start<rows.length;start+=64)inputs.push(...await Promise.all(rows.slice(start,start+64).map(async row=>[row.path,await digestBytesShared(row.bytes)])));
  const sig=await digestTextShared(JSON.stringify(inputs));
  if(Object.isFrozen(resources))frozenResourceSigCache.set(resources,sig);
  return sig;
}

/** Content-addressed fingerprint for a worker's preserved attachment & alias set. */
export async function compileFilesSignature(files={},fileAliases=null) {
  const entries=Object.entries(files||{});
  const aliasEntries=fileAliases&&typeof fileAliases==='object'?Object.entries(fileAliases):[];
  if(!entries.length&&!aliasEntries.length)return 'empty';
  if(!globalThis.crypto?.subtle)return null;
  entries.sort((a,b)=>a[0].localeCompare(b[0]));
  const inputs=[];
  for(let start=0;start<entries.length;start+=32){
    inputs.push(...await Promise.all(entries.slice(start,start+32).map(async ([path,bytes])=>['f:'+path,await digestBytesShared(bytes)])));
  }
  if(aliasEntries.length){
    aliasEntries.sort((a,b)=>a[0].localeCompare(b[0]));
    for(const [alias,target] of aliasEntries)inputs.push(['a:'+alias,String(target)]);
  }
  return digestTextShared(JSON.stringify(inputs));
}

/** Hash the immutable job snapshots, including contents rather than filenames
 * or object identity. A package, bibliography, font, or image change invalidates
 * auxiliary reuse even if its path and byte length stay the same. If WebCrypto
 * is unavailable the original isolated multipass path remains available.
 */
export async function compileInputSignatures(files,resources,preamble='',fileAliases=null) {
  if(!globalThis.crypto?.subtle)return null;
  const rows=[...Object.entries(files).map(([path,bytes])=>({path:'attachment:'+path,bytes})),...resources.map(({path,bytes})=>({path:'resource:'+path,bytes}))].sort((a,b)=>a.path.localeCompare(b.path));
  const inputs=[];
  // Bound outstanding native digest allocations when a project provides many
  // small resource files. The job snapshots themselves remain immutable.
  for(let start=0;start<rows.length;start+=64)inputs.push(...await Promise.all(rows.slice(start,start+64).map(async row=>[row.path,await digestBytesShared(row.bytes)])));
  if(fileAliases&&typeof fileAliases==='object'){
    const aliasEntries=Object.entries(fileAliases).sort((a,b)=>a[0].localeCompare(b[0]));
    for(const [alias,target] of aliasEntries)inputs.push(['alias:'+alias,String(target)]);
  }
  const assets=await digestTextShared(JSON.stringify(inputs));
  return {assetsSignature:assets,inputSignature:await digestTextShared(JSON.stringify([String(preamble),assets]))};
}

export default AxiomTeXEngine;
