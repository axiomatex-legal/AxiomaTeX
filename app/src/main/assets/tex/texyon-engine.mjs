/** Isolated TeXyoN (@texyon/wasm) resident WebAssembly compiler adapter.
 * Implements the AxiomTeXEngine interface plus native bidirectional SyncTeX
 * and two-tier incremental live raster preview (`raster: true`), with a
 * 2-worker LRU cap, eviction-safe promise racing, exact binary-reference
 * caching (preventing worker checkpoint wipes), and safe on-demand/idle PDF
 * export. Zero network access: uses only the bundled offline texyon-pack.tar.gz,
 * vault files, and local safe pure-LaTeX add-ons. */

import {TexyonEngine} from './texyon/index.js';
import {SAFE_BUNDLED_BRIDGE_FILES} from '../compiler-config.mjs';
import {validCompileAliasPath} from './attachments.mjs';

const TEXT_RESOURCE_EXT = /\.(?:tex|sty|cls|clo|bib|bst|def|cfg|fd|ldf|enc|map|txt|ltx|csv|dat|tsv|tikz|pgf)$/i;
const SCAN_TEX_EXT = /\.(?:tex|sty|cls|clo|def|cfg|ltx)$/i;
const MAX_RESIDENT_WORKERS = 2;
const TEXYON_SKIP_BRIDGE = new Set(['bm']);
let nextTexyonCompileToken = 0;
const RAW_TEX_ENVS = new Set([
  'verbatim', 'verbatim*', 'Verbatim', 'BVerbatim', 'LVerbatim', 'SaveVerbatim',
  'lstlisting', 'lstlisting*', 'minted', 'minted*', 'comment',
]);

function stripTexLineComments(source) {
  return String(source ?? '').replace(/(^|[^\\])((?:\\\\)*)%[^\r\n]*/g, '$1$2');
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasFiguresGraphicsPath(uncommentedTex) {
  const re = /\\graphicspath\b/g;
  let match;
  while ((match = re.exec(uncommentedTex)) !== null) {
    let bs = 0;
    for (let k = match.index - 1; k >= 0 && uncommentedTex[k] === '\\'; k--) bs++;
    if ((bs & 1) === 1) continue;
    let i = match.index + match[0].length;
    while (i < uncommentedTex.length && /\s/.test(uncommentedTex[i])) i++;
    if (uncommentedTex[i] !== '{') continue;
    let depth = 0;
    const start = i + 1;
    for (; i < uncommentedTex.length; i++) {
      const ch = uncommentedTex[i];
      if (ch === '\\' && i + 1 < uncommentedTex.length) { i++; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) continue;
    const body = uncommentedTex.slice(start, i);
    const dirGroups = [...body.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]);
    const candidates = dirGroups.length ? dirGroups : [body];
    for (const rawDir of candidates) {
      const clean = rawDir.trim().replace(/^"|"$/g, '').replace(/\\/g, '/').replace(/^\.\/+/, '');
      if (/^figures\//i.test(clean)) return true;
    }
  }
  return false;
}

function collectGraphicReferences(uncommentedTex) {
  const targets = new Set();
  for (const m of uncommentedTex.matchAll(/\\includegraphics\s*\*?(?:\s*(?:<[^<>{}\r\n]*>|\[[^\]]*\])){0,3}\s*\{([^{}\r\n]+)\}/g)) {
    const clean = m[1].trim().replace(/^"|"$/g, '').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+|\/+$/g, '');
    if (clean) targets.add(clean);
  }
  return { targets, hasFiguresGraphicsPath: hasFiguresGraphicsPath(uncommentedTex) };
}

function needsFiguresAlias(uncommentedTex, refs, base, noExt) {
  if (refs.hasFiguresGraphicsPath) return true;
  if (refs.targets.has('figures/' + base) || (noExt && refs.targets.has('figures/' + noExt))) return true;
  if (uncommentedTex.includes('figures/' + base) || (noExt && uncommentedTex.includes('figures/' + noExt))) return true;
  return false;
}

function needsBareAlias(refs, base, noExt) {
  return !base.includes('/') && (refs.targets.has(base) || (Boolean(noExt) && refs.targets.has(noExt)));
}

function findRealBeginDocumentOffset(source) {
  const text = String(source ?? '');
  const len = text.length;
  let braceDepth = 0;
  let i = 0;
  while (i < len) {
    const ch = text[i];
    if (ch === '%') {
      const nl = text.indexOf('\n', i + 1);
      if (nl < 0) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '{') { braceDepth++; i++; continue; }
    if (ch === '}') { if (braceDepth > 0) braceDepth--; i++; continue; }
    if (ch === '\\') {
      if (i + 1 >= len) break;
      const next = text[i + 1];
      if (!/[A-Za-z@]/.test(next)) {
        i += 2;
        continue;
      }
      let j = i + 2;
      while (j < len && /[A-Za-z@]/.test(text[j])) j++;
      const word = text.slice(i + 1, j);
      if (word === 'verb') {
        let k = j;
        if (k < len && text[k] === '*') k++;
        if (k < len && text[k] !== '\n' && text[k] !== '\r') {
          const delim = text[k];
          let m = k + 1;
          while (m < len && text[m] !== delim && text[m] !== '\n' && text[m] !== '\r') m++;
          i = m < len && text[m] === delim ? m + 1 : m;
          continue;
        }
        i = k;
        continue;
      }
      if (word === 'begin') {
        let k = j;
        while (k < len) {
          if (/\s/.test(text[k])) { k++; continue; }
          if (text[k] === '%') {
            const nl = text.indexOf('\n', k + 1);
            k = nl < 0 ? len : nl + 1;
            continue;
          }
          break;
        }
        if (k < len && text[k] === '{') {
          const close = text.indexOf('}', k + 1);
          if (close > k) {
            const env = text.slice(k + 1, close).trim();
            if (env === 'document' && braceDepth === 0) return i;
            if (RAW_TEX_ENVS.has(env)) {
              const endRe = new RegExp(`\\\\end\\s*\\{\\s*${escapeRegex(env)}\\s*\\}`, 'g');
              endRe.lastIndex = close + 1;
              const match = endRe.exec(text);
              i = match ? match.index + match[0].length : len;
              continue;
            }
            i = close + 1;
            continue;
          }
        }
      }
      i = j;
      continue;
    }
    i++;
  }
  return -1;
}

function toZeroCopyUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}

function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === 'string') {
    const raw = atob(value);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  return null;
}

function sameBytes(a, b) {
  if (a === b) return true;
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  const len = a.byteLength;
  let i = 0;
  if ((a.byteOffset & 3) === 0 && (b.byteOffset & 3) === 0) {
    const words = len >>> 2;
    if (words > 0) {
      const aw = new Uint32Array(a.buffer, a.byteOffset, words);
      const bw = new Uint32Array(b.buffer, b.byteOffset, words);
      for (let w = 0; w < words; w++) {
        if (aw[w] !== bw[w]) return false;
      }
      i = words << 2;
    }
  }
  for (; i < len; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function closeTexyonRasters(rasters) {
  if (!Array.isArray(rasters)) return;
  for (const item of rasters) {
    try { item?.bitmap?.close?.(); } catch {}
  }
}

function closeExportTailBitmaps(exported) {
  if (!Array.isArray(exported?.tail)) return;
  for (const pass of exported.tail) {
    closeTexyonRasters(pass?.rasters);
  }
}

function sanitizeScale(scale) {
  const n = Number(scale);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(4, Math.max(0.25, n));
}

function sanitizeViewport(viewport) {
  if (!Array.isArray(viewport) || viewport.length !== 2) return undefined;
  const first = Math.floor(Number(viewport[0]));
  const last = Math.floor(Number(viewport[1]));
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) return undefined;
  return [first, last];
}

function describeResourceMount(rawPath) {
  const clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || clean.includes('..') || clean.startsWith('/')) return null;
  if (clean.startsWith('texmf/axiom-vault/')) {
    const primary = clean.slice('texmf/axiom-vault/'.length);
    return primary ? { primary, preserved: null, isUserOwned: true } : null;
  }
  if (clean.startsWith('texmf/axiom-render/')) {
    const primary = clean.slice('texmf/axiom-render/'.length);
    return primary ? { primary, preserved: null, isUserOwned: true } : null;
  }
  if (clean.startsWith('texmf/project/')) {
    const primary = clean.slice('texmf/project/'.length);
    return primary ? { primary, preserved: null, isUserOwned: true } : null;
  }
  const primary = clean.split('/').at(-1) || null;
  if (!primary) return null;
  return { primary, preserved: clean !== primary ? clean : null, isUserOwned: false };
}

function mountPathForResource(rawPath) {
  return describeResourceMount(rawPath)?.primary || null;
}

function validRawMountPath(rawPath) {
  if (typeof rawPath !== 'string') return false;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed !== rawPath || trimmed.length > 260) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.includes('\\')) return false;
  if (/[\x00-\x1f\x7f:"{}%]/.test(trimmed)) return false;
  const parts = trimmed.split('/');
  return parts.length > 0 && parts.every(seg => seg && seg === seg.trim() && seg !== '.' && seg !== '..');
}

function formatDiagnosticsLog(diagnostics, fallbackLog = '') {
  if (fallbackLog && fallbackLog.trim()) return fallbackLog;
  if (!Array.isArray(diagnostics) || !diagnostics.length) return '';
  return diagnostics.map(d => {
    const loc = d.path ? `${d.path}${d.line ? ':' + d.line : ''}: ` : '';
    return `! TeXyoN ${d.severity || 'error'}: ${loc}${d.message || ''}${d.line ? `\nl.${d.line}` : ''}`;
  }).join('\n');
}

function isFatalSlotError(error) {
  if (!error) return false;
  if (error.code === 'SLOT_EVICTED') return false;
  if (error.code === 'TIMEOUT') return true;
  const msg = String(error.message || error);
  return /restart the engine|worker failed|out of memory|unreachable|wasi|memory access out of bounds/i.test(msg);
}

function withTimeout(promise, ms, label) {
  if (!Number.isFinite(ms) || ms <= 0) return promise;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${Math.round(ms / 1000)} s.`);
      err.code = 'TIMEOUT';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => { if (timer) clearTimeout(timer); });
}

export class TexyonEngineAdapter {
  constructor({
    timeoutMs = 30000,
    initTimeoutMs = 45000,
    closeGraceMs = 250,
    baseUrl = new URL('./texyon/', import.meta.url).href,
    bundleProvider = null,
    createEngine = null,
  } = {}) {
    this.timeoutMs = timeoutMs;
    this.initTimeoutMs = initTimeoutMs;
    this.closeGraceMs = Number.isFinite(Number(closeGraceMs)) && Number(closeGraceMs) >= 0 ? Number(closeGraceMs) : 250;
    this.baseUrl = baseUrl;
    this.bundleProvider = bundleProvider;
    this.createEngine = createEngine;
    this.workers = new Map(); // slotKey -> slot
    this.pendingSlots = new Map(); // slotKey -> Promise<slot>
    this.pendingInitWorkers = new Set(); // active init handles for immediate termination on close
    this.bridgeCache = new Map(); // filename -> string
    this.bridgeExtracted = false;
    this.bundlePromise = null;
    this.lifecycleEpoch = 0;
    this.closed = false;
  }

  isReady() {
    return !this.closed && this.workers.size > 0;
  }

  async load(key = 'default') {
    if (this.closed) throw new Error('This TeXyoN engine was closed.');
    await this._getSlot(key);
  }

  _terminateSlotWorker(slot) {
    if (!slot || slot.terminated) return;
    slot.terminated = true;
    if (slot.closeTimer) {
      clearTimeout(slot.closeTimer);
      slot.closeTimer = null;
    }
    try { slot.worker?.terminate?.(); } catch {}
    if (!slot.worker && typeof slot.engine?.terminate === 'function') {
      try { slot.engine.terminate(); } catch {}
    }
  }

  _evictSlotObject(slot, { immediate = false } = {}) {
    if (!slot || slot.evicted) return;
    slot.evicted = true;
    const err = new Error('This TeXyoN worker slot was evicted.');
    err.code = 'SLOT_EVICTED';
    try { slot.rejectEvicted?.(err); } catch {}
    slot.binaryCache?.clear?.();
    const hasForceHandle = Boolean(slot.worker || typeof slot.engine?.terminate === 'function');
    if (immediate && hasForceHandle) {
      this._terminateSlotWorker(slot);
      if (!slot.worker) {
        try { slot.engine?.close?.().catch?.(() => {}); } catch {}
      }
      return;
    }
    let closePromise = null;
    try { closePromise = slot.engine?.close?.() ?? null; } catch {}
    if (hasForceHandle) {
      if (this.closeGraceMs <= 0) {
        this._terminateSlotWorker(slot);
      } else {
        slot.closeTimer = setTimeout(() => {
          slot.closeTimer = null;
          this._terminateSlotWorker(slot);
        }, this.closeGraceMs);
        slot.closeTimer.unref?.();
      }
    }
    if (closePromise && typeof closePromise.then === 'function') {
      closePromise.then(
        () => {
          if (slot.closeTimer) {
            clearTimeout(slot.closeTimer);
            slot.closeTimer = null;
          }
          slot.terminated = true;
        },
        () => {
          this._terminateSlotWorker(slot);
        },
      );
    }
  }

  _createDefaultEngine(shouldAbort) {
    const base = this.baseUrl;
    const opts = {
      workerUrl: new URL('worker.js', base).href,
      moduleUrl: new URL('texyon_wasm.wasm', base).href,
      packUrl: new URL('texyon-pack.tar.gz', base).href,
      primary: 'main.tex',
      raster: true,
    };
    let capturedWorker = null;
    const promise = Promise.resolve().then(() => {
      if (shouldAbort()) throw new Error('This TeXyoN engine was closed.');
      const OrigWorker = globalThis.Worker;
      if (typeof OrigWorker !== 'function') {
        return TexyonEngine.create(opts);
      }
      const CaptureWorker = function AxiomaCapturedTexyonWorker(...args) {
        const w = new OrigWorker(...args);
        capturedWorker = w;
        return w;
      };
      CaptureWorker.prototype = OrigWorker.prototype;
      let patched = false;
      try {
        try {
          globalThis.Worker = CaptureWorker;
          patched = true;
        } catch {}
        return TexyonEngine.create(opts);
      } finally {
        if (patched) {
          try { globalThis.Worker = OrigWorker; } catch {}
        }
      }
    });
    return { promise, getWorker: () => capturedWorker };
  }

  _attachWorkerBitmapGuard(worker, isEvicted) {
    if (!worker || typeof worker.onmessage !== 'function' || worker._axiomaBitmapGuardAttached) return;
    const origOnMessage = worker.onmessage;
    worker._axiomaBitmapGuardAttached = true;
    worker.onmessage = event => {
      const msg = event?.data;
      if (msg?.kind === 'passed') {
        closeTexyonRasters(msg.result?.rasters);
      } else if (isEvicted()) {
        if (msg?.kind === 'compiled') closeTexyonRasters(msg.result?.rasters);
        else if (msg?.kind === 'rastered') closeTexyonRasters(msg.rasters);
      }
      return origOnMessage.call(worker, event);
    };
  }

  _slotCall(slot, promise, ms, label, onLateResolve = null) {
    if (this.closed || !slot || slot.evicted) {
      if (onLateResolve) Promise.resolve(promise).then(val => { try { onLateResolve(val); } catch {} }, () => {});
      const err = new Error('This TeXyoN worker slot is no longer active.');
      err.code = 'SLOT_EVICTED';
      return Promise.reject(err);
    }
    let racedOut = false;
    if (onLateResolve) {
      Promise.resolve(promise).then(val => {
        if (racedOut) {
          try { onLateResolve(val); } catch {}
        }
      }, () => {});
    }
    return withTimeout(Promise.race([promise, slot.evictedPromise]), ms, label).catch(err => {
      racedOut = true;
      throw err;
    });
  }

  _getExistingSlot(key) {
    if (this.closed) return null;
    const slotKey = String(key || 'default');
    const existing = this.workers.get(slotKey);
    if (!existing || existing.evicted) return null;
    this.workers.delete(slotKey);
    this.workers.set(slotKey, existing);
    return existing;
  }

  async _getSlot(key) {
    const slotKey = String(key || 'default');
    const existing = this._getExistingSlot(slotKey);
    if (existing) return existing;
    const pending = this.pendingSlots.get(slotKey);
    if (pending) return pending;

    const epoch = this.lifecycleEpoch;
    let capturedWorker = null;
    let getCapturedWorker = () => capturedWorker;
    let initTerminated = false;
    let rejectInitCancel = null;
    const initCancelPromise = new Promise((_, reject) => { rejectInitCancel = reject; });
    initCancelPromise.catch(() => {});
    const initHandle = {
      terminate: (reason = 'This TeXyoN engine was closed.') => {
        if (initTerminated) return;
        initTerminated = true;
        const w = getCapturedWorker();
        try { w?.terminate?.(); } catch {}
        try { rejectInitCancel?.(new Error(reason)); } catch {}
      },
    };
    this.pendingInitWorkers.add(initHandle);

    const initPromise = (async () => {
      let engine = null;
      try {
        let rawPromise;
        if (this.createEngine) {
          rawPromise = Promise.resolve().then(this.createEngine);
        } else {
          const created = this._createDefaultEngine(() => this.closed || epoch !== this.lifecycleEpoch || initTerminated);
          getCapturedWorker = created.getWorker;
          rawPromise = created.promise;
        }
        rawPromise.then(
          lateEngine => {
            if (initTerminated || this.closed || epoch !== this.lifecycleEpoch) {
              const w = getCapturedWorker();
              if (w) {
                try { w.terminate(); } catch {}
              } else {
                try { lateEngine?.close?.().catch?.(() => {}); } catch {}
              }
            }
          },
          () => {},
        );
        engine = await withTimeout(
          Promise.race([rawPromise, initCancelPromise]),
          this.initTimeoutMs,
          'TeXyoN initialization',
        );
        capturedWorker = getCapturedWorker();
      } catch (error) {
        capturedWorker = getCapturedWorker();
        initHandle.terminate(error?.message || 'TeXyoN initialization aborted.');
        throw error;
      } finally {
        this.pendingInitWorkers.delete(initHandle);
      }
      if (this.closed || epoch !== this.lifecycleEpoch || initTerminated) {
        if (capturedWorker) {
          initHandle.terminate('This TeXyoN engine was closed.');
        } else {
          await engine?.close?.().catch?.(() => {});
        }
        throw new Error('This TeXyoN engine was closed.');
      }
      // Enforce LRU cap AFTER async init resolves so concurrent cold starts never exceed MAX_RESIDENT_WORKERS.
      while (this.workers.size >= MAX_RESIDENT_WORKERS) {
        let victimKey = null;
        for (const [k, s] of this.workers) {
          if (s.busy === 0) { victimKey = k; break; }
        }
        if (victimKey === null) victimKey = this.workers.keys().next().value;
        const victim = this.workers.get(victimKey);
        this.workers.delete(victimKey);
        this._evictSlotObject(victim);
      }
      let rejectEvicted = null;
      const evictedPromise = new Promise((_, reject) => { rejectEvicted = reject; });
      evictedPromise.catch(() => {});
      const slot = {
        key: slotKey,
        engine,
        worker: capturedWorker,
        terminated: false,
        closeTimer: null,
        queue: Promise.resolve(),
        binaryCache: new Map(),
        evicted: false,
        rejectEvicted,
        evictedPromise,
        busy: 0,
        compileToken: 0,
        publishedToken: 0,
        lastPageCount: 0,
      };
      this._attachWorkerBitmapGuard(capturedWorker, () => this.closed || slot.evicted);
      this.workers.set(slotKey, slot);
      return slot;
    })();

    this.pendingSlots.set(slotKey, initPromise);
    try {
      return await initPromise;
    } finally {
      if (this.pendingSlots.get(slotKey) === initPromise) this.pendingSlots.delete(slotKey);
    }
  }

  async _evictSlot(key, expectedSlot = null, options = {}) {
    const slotKey = String(key || 'default');
    const current = this.workers.get(slotKey);
    if (expectedSlot) {
      if (current === expectedSlot) this.workers.delete(slotKey);
      this._evictSlotObject(expectedSlot, options);
      return;
    }
    if (!current) return;
    this.workers.delete(slotKey);
    this._evictSlotObject(current, options);
  }

  _stableBinary(slot, mountPath, u8, sha256 = '') {
    const cached = slot.binaryCache.get(mountPath);
    if (cached && cached.bytes.byteLength === u8.byteLength) {
      if ((sha256 && cached.sha256 === sha256) || sameBytes(cached.bytes, u8)) {
        return cached.bytes;
      }
    }
    const copy = u8.slice();
    slot.binaryCache.set(mountPath, { bytes: copy, sha256: sha256 || '' });
    return copy;
  }

  async _extractBridgedAddons(source, mountedKeys) {
    if (!this.bundleProvider) return {};
    const stripped = stripTexLineComments(source);
    const wanted = new Set();
    for (const [pkg, files] of Object.entries(SAFE_BUNDLED_BRIDGE_FILES)) {
      if (TEXYON_SKIP_BRIDGE.has(pkg)) continue;
      const esc = escapeRegex(pkg);
      const pkgRe = new RegExp(`\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\]\\s*)?\\{[^}]*\\b${esc}\\b|\\b${esc}\\.sty\\b`);
      if (pkgRe.test(stripped)) {
        for (const name of files) {
          if (!mountedKeys.has(name)) wanted.add(name);
        }
      }
    }
    if (!wanted.size) return {};
    let needsExtract = false;
    for (const name of wanted) {
      if (!this.bridgeCache.has(name)) {
        needsExtract = true;
        break;
      }
    }
    if (needsExtract && !this.bridgeExtracted) {
      const load = this.bundlePromise || (this.bundlePromise = Promise.resolve().then(() => this.bundleProvider()));
      try {
        const resolved = await load;
        const bytes = toZeroCopyUint8Array(resolved?.bundle);
        const index = resolved?.index;
        if (bytes && index && typeof index === 'object') {
          const decoder = new TextDecoder('utf-8');
          for (const [pkg, files] of Object.entries(SAFE_BUNDLED_BRIDGE_FILES)) {
            if (TEXYON_SKIP_BRIDGE.has(pkg)) continue;
            for (const name of files) {
              if (this.bridgeCache.has(name)) continue;
              const entry = index[name];
              if (!Array.isArray(entry) || entry.length < 2) continue;
              const [offset, length] = entry;
              if (offset >= 0 && length > 0 && offset + length <= bytes.byteLength) {
                this.bridgeCache.set(name, decoder.decode(bytes.subarray(offset, offset + length)));
              }
            }
          }
          if (bytes.byteLength > 0) this.bridgeExtracted = true;
        }
      } catch {
        // Keep bridgeExtracted false so a subsequent compile may retry cleanly.
      } finally {
        if (this.bundlePromise === load) this.bundlePromise = null;
      }
    }
    const out = {};
    for (const name of wanted) {
      if (this.bridgeCache.has(name)) out[name] = this.bridgeCache.get(name);
    }
    return out;
  }

  async compile(source, options = {}) {
    if (this.closed) return { pdf: null, aux: '', log: 'This TeXyoN engine was closed.', status: -254 };
    const isCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : () => true;
    if (!isCurrent()) return { pdf: null, aux: '', log: '', status: -254, superseded: true };
    const slotKey = String(options.incrementalKey || 'default');
    const timeoutMs = Number(options.timeoutMs) || this.timeoutMs;
    const text = String(source ?? '');
    const previewOnly = Boolean(options.previewOnly);
    const viewport = previewOnly ? sanitizeViewport(options.viewport) : undefined;
    const scale = previewOnly ? sanitizeScale(options.scale) : undefined;

    let slot;
    try {
      slot = await this._getSlot(slotKey);
    } catch (error) {
      const timedOut = error?.code === 'TIMEOUT';
      return {
        pdf: null,
        aux: '',
        log: String(error?.message || error || 'TeXyoN could not start.'),
        status: timedOut ? 124 : -254,
        metrics: { engine: 'texyon' },
      };
    }

    const run = async () => {
      if (this.closed || slot.evicted) {
        return { pdf: null, aux: '', log: '', status: -255, evicted: true, metrics: { engine: 'texyon' } };
      }
      if (!isCurrent()) {
        return { pdf: null, aux: '', log: '', status: -254, superseded: true };
      }
      slot.busy++;
      try {
        const projectFiles = { 'main.tex': text };
        const mountedKeys = new Set(['main.tex']);
        const activeBinaryKeys = new Set();
        const decoder = new TextDecoder('utf-8');
        const attachmentEntries = [];
        const canonicalStableByPath = new Map();
        const texSources = [text];

        // Vault / Render attachments (PNG/JPEG/embedded PDFs), deduplicated by
        // exact bytes so unchanged binaries retain identical Uint8Array refs.
        if (options.files && typeof options.files === 'object') {
          for (const [relPath, rawBytes] of Object.entries(options.files)) {
            const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
            const u8 = toUint8Array(rawBytes);
            if (!clean || clean.includes('..') || !u8) continue;
            const stable = this._stableBinary(slot, clean, u8);
            projectFiles[clean] = stable;
            mountedKeys.add(clean);
            activeBinaryKeys.add(clean);
            canonicalStableByPath.set(clean, stable);
            if (clean.startsWith('attachments/')) {
              const base = clean.slice('attachments/'.length);
              if (base) {
                const strippedExt = base.replace(/\.(?:png|jpe?g|pdf)$/i, '');
                attachmentEntries.push({ base, noExt: strippedExt !== base ? strippedExt : '', stable });
              }
            }
          }
        }

        // Mount explicit Render folder aliases reusing the exact cached Uint8Array ref.
        if (options.fileAliases && typeof options.fileAliases === 'object') {
          let aliasCount = 0;
          for (const [alias, target] of Object.entries(options.fileAliases)) {
            if (aliasCount >= 400) break;
            if (!validCompileAliasPath(alias) || mountedKeys.has(alias)) continue;
            const stable = canonicalStableByPath.get(target);
            if (!stable) continue;
            projectFiles[alias] = stable;
            mountedKeys.add(alias);
            aliasCount++;
          }
        }

        // Vault .sty/.cls/.bib, Render subfiles, and installed packages.
        // Pass 1 mounts user-owned vault/render/project resources first so non-vault
        // texmf/ basenames can never shadow user files. Pass 2 mounts non-vault texmf/
        // at basename (for \usepackage) AND preserves its full texmf/... path.
        if (Array.isArray(options.texResources)) {
          const userEntries = [];
          const packageEntries = [];
          for (const res of options.texResources) {
            const desc = describeResourceMount(res?.path);
            if (!desc) continue;
            if (desc.isUserOwned) userEntries.push({ res, desc });
            else packageEntries.push({ res, desc });
          }
          for (const { res, desc } of [...userEntries, ...packageEntries]) {
            const { primary, preserved } = desc;
            const rawMount = validRawMountPath(res?.rawMountPath) ? res.rawMountPath : null;
            const mountTargets = [];
            if (!mountedKeys.has(primary)) mountTargets.push(primary);
            if (preserved && preserved !== primary && !mountedKeys.has(preserved)) mountTargets.push(preserved);
            if (rawMount && rawMount !== primary && rawMount !== preserved && !mountedKeys.has(rawMount)) mountTargets.push(rawMount);
            if (!mountTargets.length) continue;
            const u8 = toUint8Array(res?.bytes ?? res?.base64);
            if (!u8) continue;
            if (TEXT_RESOURCE_EXT.test(primary)) {
              const decoded = decoder.decode(u8);
              for (const targetPath of mountTargets) {
                projectFiles[targetPath] = decoded;
                mountedKeys.add(targetPath);
              }
              if (SCAN_TEX_EXT.test(primary)) texSources.push(decoded);
            } else {
              const binaryCacheKey = preserved || primary;
              const stable = this._stableBinary(slot, binaryCacheKey, u8, typeof res?.sha256 === 'string' ? res.sha256 : '');
              activeBinaryKeys.add(binaryCacheKey);
              for (const targetPath of mountTargets) {
                projectFiles[targetPath] = stable;
                mountedKeys.add(targetPath);
              }
            }
          }
        }

        // Prune removed binary resources from slot.binaryCache so deleted files don't retain memory.
        for (const cachedKey of [...slot.binaryCache.keys()]) {
          if (!activeBinaryKeys.has(cachedKey)) slot.binaryCache.delete(cachedKey);
        }

        const combinedTexSource = texSources.length > 1 ? texSources.join('\n') : text;
        const uncommentedAllTex = stripTexLineComments(combinedTexSource);

        // Mount needed figures/ and bare basename aliases across main.tex + Render subfiles,
        // reusing the exact cached Uint8Array reference (zero duplicate RAM, checkpoint-safe).
        if (attachmentEntries.length) {
          const graphicRefs = collectGraphicReferences(uncommentedAllTex);
          for (const { base, noExt, stable } of attachmentEntries) {
            const figAlias = 'figures/' + base;
            if (!mountedKeys.has(figAlias) && needsFiguresAlias(uncommentedAllTex, graphicRefs, base, noExt)) {
              projectFiles[figAlias] = stable;
              mountedKeys.add(figAlias);
            }
            if (!mountedKeys.has(base) && needsBareAlias(graphicRefs, base, noExt)) {
              projectFiles[base] = stable;
              mountedKeys.add(base);
            }
          }
        }

        // Bridge verified pure-LaTeX add-ons from local tex-bundle.bin when absent from texyon-pack.tar.gz.
        const addons = await this._extractBridgedAddons(combinedTexSource, mountedKeys);
        for (const [name, content] of Object.entries(addons)) {
          if (!mountedKeys.has(name)) {
            projectFiles[name] = content;
            mountedKeys.add(name);
          }
        }
        // XeTeX reads UTF-8 and uses OpenType Latin Modern (TU/lmr) natively.
        // Traditional pdfLaTeX preambles (including Render mode's default template)
        // commonly load inputenc, [T1]/[OT1,T1]{fontenc}, and lmodern; in TeXyoN's
        // lean XeTeX pack, 8-bit T1/OT1 lmodern TFM metrics (e.g. rm-lmr7) are absent
        // while OpenType lmroman*.otf + cmr*.pfb are complete. Supply standard
        // XeTeX no-op shims unless the user mounted custom .sty overrides.
        if (!mountedKeys.has('inputenc.sty') && /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^}]*\binputenc\b/.test(uncommentedAllTex)) {
          projectFiles['inputenc.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{inputenc}[2026/01/01 AxiomaTeX XeTeX UTF-8 compatibility shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\endinput\n';
          mountedKeys.add('inputenc.sty');
        }
        if (!mountedKeys.has('fontenc.sty') && /\\(?:usepackage|RequirePackage)\s*\[[^\]]*\b(?:T1|OT1)\b[^\]]*\]\s*\{[^}]*\bfontenc\b/.test(uncommentedAllTex)) {
          projectFiles['fontenc.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{fontenc}[2026/01/01 AxiomaTeX XeTeX TU OpenType compatibility shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\endinput\n';
          mountedKeys.add('fontenc.sty');
        }
        if (!mountedKeys.has('lmodern.sty') && /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^}]*\blmodern\b/.test(uncommentedAllTex)) {
          projectFiles['lmodern.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{lmodern}[2026/01/01 AxiomaTeX XeTeX OpenType Latin Modern shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\endinput\n';
          mountedKeys.add('lmodern.sty');
        }
        if (!mountedKeys.has('bm.sty') && /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^}]*\bbm\b/.test(uncommentedAllTex)) {
          projectFiles['bm.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{bm}[2026/01/01 AxiomaTeX TeXyoN bold math compatibility shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\RequirePackage{amsbsy}\n\\providecommand{\\bm}[1]{\\boldsymbol{#1}}\n\\providecommand{\\hm}[1]{\\boldsymbol{#1}}\n\\endinput\n';
          mountedKeys.add('bm.sty');
        }
        // TeXyoN's lean pack preloads tulmr.fd inside its .fmt and bundles 15
        // Latin Modern OpenType files (lmroman5..17-regular, lmroman10/12-bold,
        // lmroman10-italic, lmromancaps10-regular, lmsans10-regular,
        // lmmono10/12-regular), plus a lean Computer Modern / AMS math TFM+PFB
        // subset that omits cmr9, cmr17, cmmi9, cmsy9, cmex9, cmbx9/17,
        // cmss9/17, cmtt9, cmmib*, cmbsy*, eufb*, and small-size PFB outlines
        // (cmsy5/6, cmbx5..8, cmtt8, eufm5/7, msbm5/7). Inject a zero-newline
        // \input right before \begin{document} (preserving exact 1-to-1 main.tex
        // line numbers for SyncTeX and diagnostics) so 12pt italic/theorem/bold
        // text AND math mode in \Large / custom-sized Note titles & headings
        // work in both Note Taking and Render modes without missing-font errors.
        const beginDocAt = mountedKeys.has('axiomatex-texyon-fonts.tex') ? -1 : findRealBeginDocumentOffset(text);
        if (beginDocAt >= 0) {
          projectFiles['axiomatex-texyon-fonts.tex'] = [
            '\\makeatletter',
            '\\DeclareFontShape{TU}{lmr}{m}{it}{<->\\UnicodeFontFile{lmroman10-italic}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{m}{sl}{<->\\UnicodeFontFile{lmroman10-italic}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{m}{sc}{<->\\UnicodeFontFile{lmromancaps10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{m}{scsl}{<->\\UnicodeFontFile{lmromancaps10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{m}{ui}{<->\\UnicodeFontFile{lmroman10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{bx}{n}{<-11>\\UnicodeFontFile{lmroman10-bold}{\\UnicodeFontTeXLigatures}<11->\\UnicodeFontFile{lmroman12-bold}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{b}{n}{<-11>\\UnicodeFontFile{lmroman10-bold}{\\UnicodeFontTeXLigatures}<11->\\UnicodeFontFile{lmroman12-bold}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{bx}{it}{<->\\UnicodeFontFile{lmroman10-italic}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{bx}{sl}{<->\\UnicodeFontFile{lmroman10-italic}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{b}{it}{<->\\UnicodeFontFile{lmroman10-italic}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmr}{b}{sl}{<->\\UnicodeFontFile{lmroman10-italic}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontFamily{TU}{lmss}{}',
            '\\DeclareFontShape{TU}{lmss}{m}{n}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmss}{m}{it}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmss}{m}{sl}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmss}{bx}{n}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmss}{bx}{it}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmss}{bx}{sl}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontShape{TU}{lmss}{b}{n}{<->\\UnicodeFontFile{lmsans10-regular}{\\UnicodeFontTeXLigatures}}{}',
            '\\DeclareFontFamily{TU}{lmtt}{\\hyphenchar\\font\\m@ne\\fontdimen3\\font\\z@\\fontdimen4\\font\\z@}',
            '\\DeclareFontShape{TU}{lmtt}{m}{n}{<-11>\\UnicodeFontFile{lmmono10-regular}{}<11->\\UnicodeFontFile{lmmono12-regular}{}}{}',
            '\\DeclareFontShape{TU}{lmtt}{m}{it}{<-11>\\UnicodeFontFile{lmmono10-regular}{}<11->\\UnicodeFontFile{lmmono12-regular}{}}{}',
            '\\DeclareFontShape{TU}{lmtt}{m}{sl}{<-11>\\UnicodeFontFile{lmmono10-regular}{}<11->\\UnicodeFontFile{lmmono12-regular}{}}{}',
            '\\DeclareFontShape{TU}{lmtt}{bx}{n}{<-11>\\UnicodeFontFile{lmmono10-regular}{}<11->\\UnicodeFontFile{lmmono12-regular}{}}{}',
            '\\DeclareFontShape{TU}{lmtt}{b}{n}{<-11>\\UnicodeFontFile{lmmono10-regular}{}<11->\\UnicodeFontFile{lmmono12-regular}{}}{}',
            '\\DeclareFontShape{OT1}{cmr}{m}{n}{<-5.5>cmr5<5.5-6.5>cmr6<6.5-7.5>cmr7<7.5-9>cmr8<9-11>cmr10<11->cmr12}{}',
            '\\DeclareFontShape{OT1}{cmr}{bx}{n}{<-11>cmbx10<11->cmbx12}{}',
            '\\DeclareFontShape{OT1}{cmr}{b}{n}{<-11>cmbx10<11->cmbx12}{}',
            '\\DeclareFontShape{OT1}{cmr}{m}{it}{<-5.5>cmr5<5.5-6.5>cmr6<6.5-7.5>cmr7<7.5-9>cmr8<9-11>cmr10<11->cmr12}{}',
            '\\DeclareFontShape{OT1}{cmr}{m}{sl}{<-5.5>cmr5<5.5-6.5>cmr6<6.5-7.5>cmr7<7.5-9>cmr8<9-11>cmr10<11->cmr12}{}',
            '\\DeclareFontShape{OT1}{cmr}{m}{sc}{<-5.5>cmr5<5.5-6.5>cmr6<6.5-7.5>cmr7<7.5-9>cmr8<9-11>cmr10<11->cmr12}{}',
            '\\DeclareFontShape{OT1}{cmr}{m}{ui}{<-5.5>cmr5<5.5-6.5>cmr6<6.5-7.5>cmr7<7.5-9>cmr8<9-11>cmr10<11->cmr12}{}',
            '\\DeclareFontShape{OT1}{cmr}{bx}{it}{<-11>cmbx10<11->cmbx12}{}',
            '\\DeclareFontShape{OT1}{cmr}{bx}{sl}{<-11>cmbx10<11->cmbx12}{}',
            '\\DeclareFontShape{OT1}{cmr}{b}{it}{<-11>cmbx10<11->cmbx12}{}',
            '\\DeclareFontShape{OT1}{cmr}{b}{sl}{<-11>cmbx10<11->cmbx12}{}',
            '\\DeclareFontShape{OML}{cmm}{m}{it}{<-5.5>cmmi5<5.5-6.5>cmmi6<6.5-7.5>cmmi7<7.5-9>cmmi8<9-11>cmmi10<11->cmmi12}{}',
            '\\DeclareFontShape{OML}{cmm}{b}{it}{<-5.5>cmmi5<5.5-6.5>cmmi6<6.5-7.5>cmmi7<7.5-9>cmmi8<9-11>cmmi10<11->cmmi12}{}',
            '\\DeclareFontShape{OML}{cmm}{bx}{it}{<->ssub*cmm/b/it}{}',
            '\\DeclareFontShape{OMS}{cmsy}{m}{n}{<-7.5>cmsy7<7.5-9>cmsy8<9->cmsy10}{}',
            '\\DeclareFontShape{OMS}{cmsy}{b}{n}{<-7.5>cmsy7<7.5-9>cmsy8<9->cmsy10}{}',
            '\\DeclareFontShape{OMS}{cmsy}{bx}{n}{<->ssub*cmsy/b/n}{}',
            '\\DeclareFontShape{OMX}{cmex}{m}{n}{<-7.5>cmex7<7.5-9>cmex8<9->cmex10}{}',
            '\\DeclareFontFamily{OT1}{cmss}{\\hyphenchar\\font45 }',
            '\\DeclareFontShape{OT1}{cmss}{m}{n}{<-9>cmss8<9-11>cmss10<11->cmss12}{}',
            '\\DeclareFontShape{OT1}{cmss}{bx}{n}{<-9>cmss8<9-11>cmss10<11->cmss12}{}',
            '\\DeclareFontShape{OT1}{cmss}{m}{sl}{<-9>cmss8<9-11>cmss10<11->cmss12}{}',
            '\\DeclareFontShape{OT1}{cmss}{m}{it}{<->ssub*cmss/m/sl}{}',
            '\\DeclareFontShape{OT1}{cmss}{sbc}{n}{<-9>cmss8<9-11>cmss10<11->cmss12}{}',
            '\\DeclareFontFamily{OT1}{cmtt}{\\hyphenchar\\font\\m@ne}',
            '\\DeclareFontShape{OT1}{cmtt}{m}{n}{<-11>cmtt10<11->cmtt12}{}',
            '\\DeclareFontShape{OT1}{cmtt}{bx}{n}{<-11>cmtt10<11->cmtt12}{}',
            '\\DeclareFontShape{OT1}{cmtt}{m}{it}{<->ssub*cmtt/m/n}{}',
            '\\DeclareFontShape{OT1}{cmtt}{m}{sl}{<->ssub*cmtt/m/n}{}',
            '\\DeclareFontShape{OT1}{cmtt}{m}{sc}{<->ssub*cmtt/m/n}{}',
            '\\DeclareFontFamily{U}{euf}{}',
            '\\DeclareFontShape{U}{euf}{m}{n}{<->eufm10}{}',
            '\\DeclareFontShape{U}{euf}{b}{n}{<->eufm10}{}',
            '\\DeclareFontShape{U}{euf}{bx}{n}{<->ssub*euf/b/n}{}',
            '\\DeclareFontFamily{U}{msb}{}',
            '\\DeclareFontShape{U}{msb}{m}{n}{<->msbm10}{}',
            '\\DeclareFontShape{U}{msb}{b}{n}{<->msbm10}{}',
            '\\DeclareFontShape{U}{msb}{bx}{n}{<->ssub*msb/b/n}{}',
            '\\makeatother',
          ].join('\n') + '\n';
          projectFiles['main.tex'] = text.slice(0, beginDocAt) + '\\input{axiomatex-texyon-fonts.tex}' + text.slice(beginDocAt);
          mountedKeys.add('axiomatex-texyon-fonts.tex');
        }

        if (this.closed || slot.evicted) {
          return { pdf: null, aux: '', log: '', status: -255, evicted: true, metrics: { engine: 'texyon' } };
        }
        if (!isCurrent()) {
          return { pdf: null, aux: '', log: '', status: -254, superseded: true };
        }

        const token = ++nextTexyonCompileToken;
        slot.compileToken = token;
        const compiled = await this._slotCall(
          slot,
          slot.engine.compile(projectFiles, viewport, scale),
          timeoutMs,
          'TeXyoN compile',
          late => closeTexyonRasters(late?.rasters),
        );
        if (this.closed || slot.evicted) {
          closeTexyonRasters(compiled?.rasters);
          return { pdf: null, aux: '', log: '', status: -255, evicted: true, metrics: { engine: 'texyon' } };
        }
        if (!isCurrent()) {
          closeTexyonRasters(compiled?.rasters);
          return { pdf: null, aux: '', log: '', status: -254, superseded: true };
        }

        const unsupportedPages = Number(compiled?.stats?.unsupportedPages ?? compiled?.unsupportedPages ?? 0);
        const metrics = { ...(compiled?.stats || {}), unsupportedPages, engine: 'texyon' };
        if (!compiled || compiled.outcome === 'errors' || !compiled.published) {
          closeTexyonRasters(compiled?.rasters);
          return {
            pdf: null,
            aux: '',
            log: formatDiagnosticsLog(compiled?.diagnostics, compiled?.log),
            diagnostics: compiled?.diagnostics || [],
            status: 1,
            metrics,
          };
        }

        slot.publishedToken = token;
        slot.lastPageCount = Number(compiled.pageCount) || 0;

        const synctex = {
          forwardSearch: (filePath, line) => this._slotCall(
            slot,
            slot.engine.forwardSearch(filePath || 'main.tex', line),
            5000,
            'TeXyoN SyncTeX',
          ).catch(() => null),
          backwardSearch: (pageIndex, hBp, vBp) => this._slotCall(
            slot,
            slot.engine.backwardSearch(pageIndex, hBp, vBp),
            5000,
            'TeXyoN SyncTeX',
          ).catch(() => null),
        };

        if (previewOnly) {
          return {
            status: 0,
            mode: 'texyon-raster',
            pdf: null,
            aux: '',
            positions: '',
            log: compiled.log || '',
            diagnostics: compiled.diagnostics || [],
            synctex,
            metrics,
            preview: {
              slotKey,
              compileToken: token,
              pageCount: slot.lastPageCount,
              pageSizes: Array.isArray(compiled.pageSizes) ? compiled.pageSizes : [],
              pageOverlays: Array.isArray(compiled.pageOverlays) ? compiled.pageOverlays : [],
              changed: Array.isArray(compiled.changed) ? compiled.changed : [],
              removed: Array.isArray(compiled.removed) ? compiled.removed : [],
              rasters: Array.isArray(compiled.rasters) ? compiled.rasters : [],
              tailPending: Boolean(compiled.tailPending),
              unsupportedPages,
              scale: scale ?? 0,
            },
          };
        }

        // Backward-compatible full-PDF path: close any unused rasters and export authoritative PDF.
        closeTexyonRasters(compiled?.rasters);
        const exported = await this._slotCall(
          slot,
          slot.engine.exportPdf(),
          timeoutMs,
          'TeXyoN PDF export',
          late => closeExportTailBitmaps(late),
        );
        closeExportTailBitmaps(exported);
        if (this.closed || slot.evicted) {
          return { pdf: null, aux: '', log: '', status: -255, evicted: true, metrics: { engine: 'texyon' } };
        }
        if (!isCurrent()) {
          return { pdf: null, aux: '', log: '', status: -254, superseded: true };
        }
        const pdf = exported?.pdf instanceof Uint8Array ? exported.pdf : (exported?.pdf ? new Uint8Array(exported.pdf) : null);
        if (!pdf || !pdf.byteLength) {
          return {
            pdf: null,
            aux: '',
            log: formatDiagnosticsLog(compiled?.diagnostics, compiled?.log) || 'TeXyoN produced no PDF output.',
            diagnostics: compiled?.diagnostics || [],
            status: 1,
            metrics,
          };
        }
        return {
          pdf,
          aux: '',
          positions: '',
          log: compiled.log || '',
          diagnostics: compiled.diagnostics || [],
          status: 0,
          synctex,
          metrics: { ...metrics, exportMs: exported.elapsedMs || 0 },
        };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') {
          return { pdf: null, aux: '', log: '', status: -255, evicted: true, metrics: { engine: 'texyon' } };
        }
        const timedOut = error?.code === 'TIMEOUT';
        // Upstream texyon/index.js clears its sent-sources ledger on any thrown
        // compile error. Evict this worker slot cleanly so removed subfiles or
        // shims can never linger stale inside the worker on subsequent compiles.
        await this._evictSlot(slotKey, slot, { immediate: true });
        return {
          pdf: null,
          aux: '',
          log: String(error?.message || error || 'TeXyoN stopped unexpectedly.'),
          status: timedOut ? 124 : -254,
          metrics: { engine: 'texyon' },
        };
      } finally {
        slot.busy = Math.max(0, slot.busy - 1);
      }
    };

    const next = slot.queue.then(run, run);
    slot.queue = next.then(() => {}, () => {});
    return next;
  }

  async rasterPages(slotKey, pages, scale, { isCurrent, timeoutMs } = {}) {
    const checkCurrent = typeof isCurrent === 'function' ? isCurrent : () => true;
    const slot = this._getExistingSlot(slotKey);
    if (!slot) return { status: -255, evicted: true, rasters: [] };
    const safeScale = sanitizeScale(scale);
    if (!safeScale || !Array.isArray(pages) || !pages.length) return { status: 0, rasters: [] };
    const limitMs = Number(timeoutMs) || 15000;

    const run = async () => {
      if (this.closed || slot.evicted) return { status: -255, evicted: true, rasters: [] };
      if (!checkCurrent()) return { status: -254, superseded: true, rasters: [] };
      if (typeof slot.engine?.raster !== 'function') return { status: 0, rasters: [] };
      const validPages = [...new Set(pages.map(p => Math.floor(Number(p))))]
        .filter(p => Number.isInteger(p) && p >= 0 && p < slot.lastPageCount);
      if (!validPages.length) return { status: 0, rasters: [] };
      slot.busy++;
      try {
        const rasters = await this._slotCall(
          slot,
          slot.engine.raster(validPages, safeScale),
          limitMs,
          'TeXyoN raster',
          late => closeTexyonRasters(late),
        );
        if (this.closed || slot.evicted || !checkCurrent()) {
          closeTexyonRasters(rasters);
          const evicted = this.closed || slot.evicted;
          return { status: evicted ? -255 : -254, evicted, superseded: !evicted, rasters: [] };
        }
        return { status: 0, rasters: Array.isArray(rasters) ? rasters : [] };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') return { status: -255, evicted: true, rasters: [] };
        if (isFatalSlotError(error)) await this._evictSlot(slot.key, slot, { immediate: true });
        return { status: -254, error: String(error?.message || error), rasters: [] };
      } finally {
        slot.busy = Math.max(0, slot.busy - 1);
      }
    };

    const next = slot.queue.then(run, run);
    slot.queue = next.then(() => {}, () => {});
    return next;
  }

  async continueTail(slotKey, { isCurrent, timeoutMs } = {}) {
    const checkCurrent = typeof isCurrent === 'function' ? isCurrent : () => true;
    const slot = this._getExistingSlot(slotKey);
    if (!slot) return { status: -255, evicted: true, result: null };
    const limitMs = Number(timeoutMs) || this.timeoutMs;

    const run = async () => {
      if (this.closed || slot.evicted) return { status: -255, evicted: true, result: null };
      if (!checkCurrent()) return { status: -254, superseded: true, result: null };
      if (typeof slot.engine?.continueTail !== 'function') return { status: 0, result: null };
      slot.busy++;
      try {
        const result = await this._slotCall(
          slot,
          slot.engine.continueTail(),
          limitMs,
          'TeXyoN continueTail',
          late => closeTexyonRasters(late?.rasters),
        );
        if (!result) return { status: 0, result: null };
        if (Number.isInteger(result.pageCount)) slot.lastPageCount = result.pageCount;
        if (this.closed || slot.evicted || !checkCurrent()) {
          closeTexyonRasters(result?.rasters);
          const evicted = this.closed || slot.evicted;
          return { status: evicted ? -255 : -254, evicted, superseded: !evicted, result: null };
        }
        return { status: 0, result };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') return { status: -255, evicted: true, result: null };
        if (isFatalSlotError(error)) await this._evictSlot(slot.key, slot, { immediate: true });
        return { status: -254, error: String(error?.message || error), result: null };
      } finally {
        slot.busy = Math.max(0, slot.busy - 1);
      }
    };

    const next = slot.queue.then(run, run);
    slot.queue = next.then(() => {}, () => {});
    return next;
  }

  async exportPdf(slotKey, { expectedToken, isCurrent, timeoutMs } = {}) {
    const checkCurrent = typeof isCurrent === 'function' ? isCurrent : () => true;
    const slot = this._getExistingSlot(slotKey);
    if (!slot) return { status: -255, evicted: true, pdf: null };
    const limitMs = Number(timeoutMs) || this.timeoutMs;

    const run = async () => {
      if (this.closed || slot.evicted) return { status: -255, evicted: true, pdf: null };
      if (!checkCurrent()) return { status: -254, superseded: true, pdf: null };
      if (expectedToken !== undefined && (slot.compileToken !== expectedToken || slot.publishedToken !== expectedToken)) {
        return { status: -255, stale: true, pdf: null };
      }
      slot.busy++;
      try {
        const exported = await this._slotCall(
          slot,
          slot.engine.exportPdf(),
          limitMs,
          'TeXyoN PDF export',
          late => closeExportTailBitmaps(late),
        );
        const finalPass = Array.isArray(exported?.tail) && exported.tail.length
          ? exported.tail[exported.tail.length - 1]
          : null;
        if (Number.isInteger(finalPass?.pageCount) && finalPass.pageCount > 0) {
          slot.lastPageCount = finalPass.pageCount;
        }
        const pageCount = Number.isInteger(finalPass?.pageCount) && finalPass.pageCount > 0
          ? finalPass.pageCount
          : slot.lastPageCount;
        const pageSizes = Array.isArray(finalPass?.pageSizes) && finalPass.pageSizes.length
          ? finalPass.pageSizes.map(s => (Array.isArray(s) && s.length >= 2 ? [Number(s[0]) || 419.53, Number(s[1]) || 595.28] : [419.53, 595.28]))
          : null;
        closeExportTailBitmaps(exported);
        if (this.closed || slot.evicted || !checkCurrent()) {
          const evicted = this.closed || slot.evicted;
          return { status: evicted ? -255 : -254, evicted, superseded: !evicted, pdf: null };
        }
        const pdf = exported?.pdf instanceof Uint8Array ? exported.pdf : (exported?.pdf ? new Uint8Array(exported.pdf) : null);
        if (!pdf || !pdf.byteLength) return { status: 1, pdf: null, log: 'TeXyoN produced no PDF output.' };
        return { status: 0, pdf, elapsedMs: exported?.elapsedMs || 0, pageCount, pageSizes };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') return { status: -255, evicted: true, pdf: null };
        if (!checkCurrent()) return { status: -254, superseded: true, pdf: null };
        const timedOut = error?.code === 'TIMEOUT';
        if (isFatalSlotError(error)) await this._evictSlot(slot.key, slot, { immediate: true });
        return { status: timedOut ? 124 : 1, pdf: null, log: String(error?.message || error || 'TeXyoN PDF export failed.') };
      } finally {
        slot.busy = Math.max(0, slot.busy - 1);
      }
    };

    const next = slot.queue.then(run, run);
    slot.queue = next.then(() => {}, () => {});
    return next;
  }

  async cancel(slotKey) {
    if (this.closed) return;
    const slot = this.workers.get(String(slotKey || 'default'));
    if (!slot || slot.evicted || typeof slot.engine?.cancel !== 'function') return;
    try {
      await this._slotCall(slot, slot.engine.cancel(), 3000, 'TeXyoN cancel');
    } catch {}
  }

  close() {
    this.closed = true;
    this.lifecycleEpoch++;
    for (const handle of [...this.pendingInitWorkers]) {
      handle.terminate('This TeXyoN engine was closed.');
    }
    this.pendingInitWorkers.clear();
    for (const slot of this.workers.values()) {
      this._evictSlotObject(slot);
    }
    this.workers.clear();
    this.pendingSlots.clear();
    this.bundlePromise = null;
  }

  async restart() {
    this.close();
    this.closed = false;
  }
}
