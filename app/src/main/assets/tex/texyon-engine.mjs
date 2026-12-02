/** Isolated TeXyoN (@texyon/wasm) resident WebAssembly compiler adapter.
 * Implements the AxiomTeXEngine interface plus native bidirectional SyncTeX
 * and two-tier incremental live raster preview (`raster: true`), with a
 * 2-worker LRU cap, eviction-safe promise racing, exact binary-reference
 * caching (preventing worker checkpoint wipes), and safe on-demand/idle PDF
 * export. Zero network access: uses only the bundled offline texyon-pack.tar.gz,
 * vault files, and local safe pure-LaTeX add-ons. */

import {TexyonEngine} from './texyon/index.js';
import {SAFE_BUNDLED_BRIDGE_FILES} from '../compiler-config.mjs';

const TEXT_RESOURCE_EXT = /\.(?:tex|sty|cls|clo|bib|bst|def|cfg|fd|ldf|enc|map|txt)$/i;
const MAX_RESIDENT_WORKERS = 2;
const TEXYON_SKIP_BRIDGE = new Set(['bm']);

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

function mountPathForResource(rawPath) {
  const clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || clean.includes('..') || clean.startsWith('/')) return null;
  if (clean.startsWith('texmf/axiom-vault/')) return clean.slice('texmf/axiom-vault/'.length);
  if (clean.startsWith('texmf/axiom-render/')) return clean.slice('texmf/axiom-render/'.length);
  if (clean.startsWith('texmf/project/')) return clean.slice('texmf/project/'.length);
  return clean.split('/').at(-1) || null;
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
    baseUrl = new URL('./texyon/', import.meta.url).href,
    bundleProvider = null,
    createEngine = null,
  } = {}) {
    this.timeoutMs = timeoutMs;
    this.initTimeoutMs = initTimeoutMs;
    this.baseUrl = baseUrl;
    this.bundleProvider = bundleProvider;
    this.createEngine = createEngine;
    this.workers = new Map(); // slotKey -> slot
    this.pendingSlots = new Map(); // slotKey -> Promise<slot>
    this.bridgeCache = new Map(); // filename -> string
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

  _evictSlotObject(slot) {
    if (!slot || slot.evicted) return;
    slot.evicted = true;
    const err = new Error('This TeXyoN worker slot was evicted.');
    err.code = 'SLOT_EVICTED';
    try { slot.rejectEvicted?.(err); } catch {}
    slot.binaryCache?.clear?.();
    slot.engine?.close?.().catch?.(() => {});
  }

  _slotCall(slot, promise, ms, label) {
    if (this.closed || !slot || slot.evicted) {
      const err = new Error('This TeXyoN worker slot is no longer active.');
      err.code = 'SLOT_EVICTED';
      return Promise.reject(err);
    }
    return withTimeout(Promise.race([promise, slot.evictedPromise]), ms, label);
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
    const base = this.baseUrl;
    const factory = this.createEngine || (() => TexyonEngine.create({
      workerUrl: new URL('worker.js', base).href,
      moduleUrl: new URL('texyon_wasm.wasm', base).href,
      packUrl: new URL('texyon-pack.tar.gz', base).href,
      primary: 'main.tex',
      raster: true,
    }));

    const initPromise = (async () => {
      const engine = await withTimeout(Promise.resolve().then(factory), this.initTimeoutMs, 'TeXyoN initialization');
      if (this.closed || epoch !== this.lifecycleEpoch) {
        await engine?.close?.().catch?.(() => {});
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

  async _evictSlot(key, expectedSlot = null) {
    const slotKey = String(key || 'default');
    const current = this.workers.get(slotKey);
    if (expectedSlot) {
      if (current === expectedSlot) this.workers.delete(slotKey);
      this._evictSlotObject(expectedSlot);
      return;
    }
    if (!current) return;
    this.workers.delete(slotKey);
    this._evictSlotObject(current);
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
    const wanted = new Set();
    for (const [pkg, files] of Object.entries(SAFE_BUNDLED_BRIDGE_FILES)) {
      if (TEXYON_SKIP_BRIDGE.has(pkg)) continue;
      const pkgRe = new RegExp(`\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\]\\s*)?\\{[^}]*\\b${pkg}\\b|\\b${pkg}\\.sty\\b`);
      if (pkgRe.test(source)) {
        for (const name of files) {
          if (!mountedKeys.has(name)) wanted.add(name);
        }
      }
    }
    if (!wanted.size) return {};
    const out = {};
    const missing = [];
    for (const name of wanted) {
      if (this.bridgeCache.has(name)) out[name] = this.bridgeCache.get(name);
      else missing.push(name);
    }
    if (!missing.length) return out;
    try {
      if (!this.bundlePromise) {
        this.bundlePromise = Promise.resolve(this.bundleProvider()).catch(err => {
          this.bundlePromise = null;
          throw err;
        });
      }
      const { bundle, index } = await this.bundlePromise;
      const bytes = new Uint8Array(bundle);
      const decoder = new TextDecoder('utf-8');
      for (const name of missing) {
        const entry = index?.[name];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [offset, length] = entry;
        if (offset >= 0 && length > 0 && offset + length <= bytes.byteLength) {
          const text = decoder.decode(bytes.subarray(offset, offset + length));
          this.bridgeCache.set(name, text);
          out[name] = text;
        }
      }
    } catch {}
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
      if (this.closed || slot.evicted || !isCurrent()) {
        return { pdf: null, aux: '', log: '', status: -254, superseded: true };
      }
      slot.busy++;
      try {
        const projectFiles = { 'main.tex': text };
        const mountedKeys = new Set(['main.tex']);
        const activeBinaryKeys = new Set();
        const decoder = new TextDecoder('utf-8');

        // Vault / Render attachments (PNG/JPEG/embedded PDFs) + figures/ aliases,
        // deduplicated by exact bytes so unchanged binaries retain identical Uint8Array refs.
        if (options.files && typeof options.files === 'object') {
          for (const [relPath, rawBytes] of Object.entries(options.files)) {
            const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
            const u8 = toUint8Array(rawBytes);
            if (!clean || clean.includes('..') || !u8) continue;
            const stable = this._stableBinary(slot, clean, u8);
            projectFiles[clean] = stable;
            mountedKeys.add(clean);
            activeBinaryKeys.add(clean);
            if (clean.startsWith('attachments/')) {
              const base = clean.slice('attachments/'.length);
              const alias = 'figures/' + base;
              if (text.includes(alias) && !mountedKeys.has(alias)) {
                const aliasStable = this._stableBinary(slot, alias, u8);
                projectFiles[alias] = aliasStable;
                mountedKeys.add(alias);
                activeBinaryKeys.add(alias);
              }
            }
          }
        }

        // Vault .sty/.cls/.bib, Render subfiles, and installed packages.
        if (Array.isArray(options.texResources)) {
          for (const res of options.texResources) {
            const mountPath = mountPathForResource(res?.path);
            if (!mountPath || mountedKeys.has(mountPath)) continue;
            const u8 = toUint8Array(res?.bytes ?? res?.base64);
            if (!u8) continue;
            if (TEXT_RESOURCE_EXT.test(mountPath)) {
              projectFiles[mountPath] = decoder.decode(u8);
            } else {
              projectFiles[mountPath] = this._stableBinary(slot, mountPath, u8, typeof res?.sha256 === 'string' ? res.sha256 : '');
              activeBinaryKeys.add(mountPath);
            }
            mountedKeys.add(mountPath);
          }
        }

        // Prune removed binary resources from slot.binaryCache so deleted files don't retain memory.
        for (const cachedKey of [...slot.binaryCache.keys()]) {
          if (!activeBinaryKeys.has(cachedKey)) slot.binaryCache.delete(cachedKey);
        }

        // Bridge verified pure-LaTeX add-ons from local tex-bundle.bin when absent from texyon-pack.tar.gz.
        const addons = await this._extractBridgedAddons(text, mountedKeys);
        for (const [name, content] of Object.entries(addons)) {
          if (!mountedKeys.has(name)) {
            projectFiles[name] = content;
            mountedKeys.add(name);
          }
        }
        // XeTeX reads UTF-8 and uses OpenType Latin Modern (TU/lmr) natively.
        // Traditional pdfLaTeX preambles (including Render mode's default template)
        // commonly load inputenc, [T1]{fontenc}, and lmodern; in TeXyoN's lean
        // XeTeX pack, 8-bit T1/OT1 lmodern TFM metrics (e.g. rm-lmr7) are absent
        // while OpenType lmroman*.otf + cmr*.pfb are complete. Supply standard
        // XeTeX no-op shims unless the user mounted custom .sty overrides.
        if (!mountedKeys.has('inputenc.sty') && /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^}]*\binputenc\b/.test(text)) {
          projectFiles['inputenc.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{inputenc}[2026/01/01 AxiomaTeX XeTeX UTF-8 compatibility shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\endinput\n';
          mountedKeys.add('inputenc.sty');
        }
        if (!mountedKeys.has('fontenc.sty') && /\\(?:usepackage|RequirePackage)\s*\[\s*T1\s*\]\s*\{fontenc\}/.test(text)) {
          projectFiles['fontenc.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{fontenc}[2026/01/01 AxiomaTeX XeTeX TU OpenType compatibility shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\endinput\n';
          mountedKeys.add('fontenc.sty');
        }
        if (!mountedKeys.has('lmodern.sty') && /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^}]*\blmodern\b/.test(text)) {
          projectFiles['lmodern.sty'] = '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{lmodern}[2026/01/01 AxiomaTeX XeTeX OpenType Latin Modern shim]\n\\DeclareOption*{}\n\\ProcessOptions\\relax\n\\endinput\n';
          mountedKeys.add('lmodern.sty');
        }
        // TeXyoN's lean pack preloads tulmr.fd inside its .fmt and bundles 15
        // Latin Modern OpenType files (lmroman5..17-regular, lmroman10/12-bold,
        // lmroman10-italic, lmromancaps10-regular, lmsans10-regular,
        // lmmono10/12-regular), omitting e.g. lmroman12-italic.otf and
        // lmroman8-bold.otf. Inject a zero-newline \input right before
        // \begin{document} (preserving exact 1-to-1 main.tex line numbers for
        // SyncTeX and diagnostics) so 12pt italic/theorem/bold/sans/mono work
        // in both Note Taking and Render modes without missing-font errors.
        if (!mountedKeys.has('axiomatex-texyon-fonts.tex') && /\\begin\s*\{document\}/.test(text)) {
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
            '\\makeatother',
          ].join('\n') + '\n';
          projectFiles['main.tex'] = text.replace(/\\begin\s*\{document\}/, '\\input{axiomatex-texyon-fonts.tex}$&');
          mountedKeys.add('axiomatex-texyon-fonts.tex');
        }

        if (this.closed || slot.evicted || !isCurrent()) {
          return { pdf: null, aux: '', log: '', status: -254, superseded: true };
        }

        const token = ++slot.compileToken;
        const compiled = await this._slotCall(
          slot,
          slot.engine.compile(projectFiles, viewport, scale),
          timeoutMs,
          'TeXyoN compile',
        );
        if (this.closed || slot.evicted || !isCurrent()) {
          closeTexyonRasters(compiled?.rasters);
          return { pdf: null, aux: '', log: '', status: -254, superseded: true };
        }

        const metrics = { ...(compiled?.stats || {}), engine: 'texyon' };
        const unsupportedPages = Number(compiled?.stats?.unsupportedPages ?? compiled?.unsupportedPages ?? 0);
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
        const exported = await this._slotCall(slot, slot.engine.exportPdf(), timeoutMs, 'TeXyoN PDF export');
        closeExportTailBitmaps(exported);
        if (this.closed || slot.evicted || !isCurrent()) {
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
        if (isFatalSlotError(error)) {
          await this._evictSlot(slotKey, slot);
        }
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
        const rasters = await this._slotCall(slot, slot.engine.raster(validPages, safeScale), limitMs, 'TeXyoN raster');
        if (this.closed || slot.evicted || !checkCurrent()) {
          closeTexyonRasters(rasters);
          return { status: slot.evicted ? -255 : -254, evicted: slot.evicted, superseded: !slot.evicted, rasters: [] };
        }
        return { status: 0, rasters: Array.isArray(rasters) ? rasters : [] };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') return { status: -255, evicted: true, rasters: [] };
        if (isFatalSlotError(error)) await this._evictSlot(slot.key, slot);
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
        const result = await this._slotCall(slot, slot.engine.continueTail(), limitMs, 'TeXyoN continueTail');
        if (!result) return { status: 0, result: null };
        if (Number.isInteger(result.pageCount)) slot.lastPageCount = result.pageCount;
        if (this.closed || slot.evicted || !checkCurrent()) {
          closeTexyonRasters(result?.rasters);
          return { status: slot.evicted ? -255 : -254, evicted: slot.evicted, superseded: !slot.evicted, result: null };
        }
        return { status: 0, result };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') return { status: -255, evicted: true, result: null };
        if (isFatalSlotError(error)) await this._evictSlot(slot.key, slot);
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
        const exported = await this._slotCall(slot, slot.engine.exportPdf(), limitMs, 'TeXyoN PDF export');
        closeExportTailBitmaps(exported);
        if (this.closed || slot.evicted || !checkCurrent()) {
          return { status: slot.evicted ? -255 : -254, evicted: slot.evicted, superseded: !slot.evicted, pdf: null };
        }
        const pdf = exported?.pdf instanceof Uint8Array ? exported.pdf : (exported?.pdf ? new Uint8Array(exported.pdf) : null);
        if (!pdf || !pdf.byteLength) return { status: 1, pdf: null, log: 'TeXyoN produced no PDF output.' };
        return { status: 0, pdf, elapsedMs: exported?.elapsedMs || 0 };
      } catch (error) {
        if (error?.code === 'SLOT_EVICTED') return { status: -255, evicted: true, pdf: null };
        if (!checkCurrent()) return { status: -254, superseded: true, pdf: null };
        const timedOut = error?.code === 'TIMEOUT';
        if (isFatalSlotError(error)) await this._evictSlot(slot.key, slot);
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
    for (const slot of this.workers.values()) {
      this._evictSlotObject(slot);
    }
    this.workers.clear();
    this.pendingSlots.clear();
  }

  async restart() {
    this.close();
    this.closed = false;
  }
}
