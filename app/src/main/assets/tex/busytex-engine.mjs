/** Isolated TeX Live 2026 BusyTeX WebAssembly adapter for XeLaTeX & LuaLaTeX.
 * Shares a single lazy classic Web Worker (axiom-busytex-worker.js) between
 * XeLaTeX (xetex_bibtex8_dvipdfmx) and LuaLaTeX (luahbtex_bibtex8) so switching
 * between them never duplicates the 201 MB TeX Live MEMFS image. */

import {SAFE_BUNDLED_BRIDGE_FILES} from '../compiler-config.mjs';

const TEXT_RESOURCE_EXT = /\.(?:tex|sty|cls|clo|bib|bst|def|cfg|fd|ldf|enc|map|txt)$/i;
// Packages already bundled in TL 2026 texlive-recommended.data must never be
// shadowed by TL 2020 copies from tex-bundle.bin.
const BUSYTEX_SKIP_BRIDGE = new Set(['mathtools', 'bm', 'slashed']);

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

function mountPathForResource(rawPath) {
  const clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || clean.includes('..') || clean.startsWith('/')) return null;
  if (clean.startsWith('texmf/axiom-vault/')) return clean.slice('texmf/axiom-vault/'.length);
  if (clean.startsWith('texmf/axiom-render/')) return clean.slice('texmf/axiom-render/'.length);
  if (clean.startsWith('texmf/project/')) return clean.slice('texmf/project/'.length);
  return clean.split('/').at(-1) || null;
}

class SharedBusyTexHost {
  constructor({
    baseUrl = new URL('./busytex/', import.meta.url).href,
    dataPackageUrl = null,
    initTimeoutMs = 120000,
    bundleProvider = null,
    native = null,
  } = {}) {
    this.baseUrl = baseUrl;
    this.dataPackageUrl = dataPackageUrl;
    this.initTimeoutMs = initTimeoutMs;
    this.bundleProvider = bundleProvider;
    this.native = native;
    this.worker = null;
    this.readyPromise = null;
    this.ready = false;
    this.queue = Promise.resolve();
    this.nextId = 1;
    this.pending = new Map();
    this.bridgeCache = new Map();
    this.bundlePromise = null;
  }

  _resolveNative() {
    return this.native ?? globalThis.Native ?? null;
  }

  async _resolveDataPackageUrl() {
    if (this.dataPackageUrl) return this.dataPackageUrl;
    const nat = this._resolveNative();
    if (nat?.compilerStatus) {
      const st = await nat.compilerStatus();
      const ready = st?.engines?.xelatex?.ready === true;
      if (!ready) {
        const err = new Error('The TeX Live 2026 data pack is required for XeLaTeX and LuaLaTeX. Open LaTeX -> Compiler to download it once (SHA-512 verified, works offline afterward).');
        err.code = 'MISSING_DATA_PACK';
        throw err;
      }
      if (st.dataPackUrl) return st.dataPackUrl;
    }
    if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
      return new URL('/__tex-engines__/texlive-recommended.data', location.origin).href;
    }
    return new URL('texlive-recommended.data', this.baseUrl).href;
  }

  isReady() {
    return this.ready && !!this.worker;
  }

  async load() {
    if (this.ready && this.worker) return;
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const dataUrl = await this._resolveDataPackageUrl();
      const workerUrl = new URL('axiom-busytex-worker.js', this.baseUrl).href;
      const busytexJs = new URL('busytex.js', this.baseUrl).href;
      const busytexWasm = new URL('busytex.wasm', this.baseUrl).href;
      const dataPackageJs = new URL('texlive-recommended.js', this.baseUrl).href;

      const worker = new Worker(workerUrl);
      this.worker = worker;

      await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          this.terminate('BusyTeX initialization timed out.');
          reject(new Error('BusyTeX initialization timed out.'));
        }, this.initTimeoutMs);

        worker.onmessage = (event) => {
          const msg = event.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.cmd === 'ready') {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              this.ready = true;
              resolve();
            }
            return;
          }
          if (msg.cmd === 'init-error') {
            const err = new Error(msg.error || 'BusyTeX failed to initialize.');
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              this.terminate(err.message);
              reject(err);
            }
            return;
          }
          if (msg.cmd === 'compile') {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            entry.resolve(msg);
          }
        };

        worker.onerror = (event) => {
          const message = event?.message || 'BusyTeX worker crashed unexpectedly.';
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this.terminate(message);
            reject(new Error(message));
          } else {
            this.terminate(message);
          }
        };

        worker.postMessage({
          cmd: 'init',
          busytexJs,
          busytexWasm,
          dataPackageJs,
          dataPackageUrl: dataUrl,
        });
      });
    })().catch(error => {
      this.readyPromise = null;
      throw error;
    });
    return this.readyPromise;
  }

  terminate(reason = 'BusyTeX worker terminated.') {
    const w = this.worker;
    this.worker = null;
    this.ready = false;
    this.readyPromise = null;
    if (w) {
      try { w.terminate(); } catch {}
    }
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ cmd: 'compile', id, status: -254, pdf: null, aux: '', positions: '', log: reason });
    }
    this.pending.clear();
  }

  async _extractBridgedAddons(source, mountedKeys) {
    if (!this.bundleProvider) return [];
    const wanted = new Set();
    for (const [pkg, files] of Object.entries(SAFE_BUNDLED_BRIDGE_FILES)) {
      if (BUSYTEX_SKIP_BRIDGE.has(pkg)) continue;
      if (source.includes(pkg) || source.includes(pkg + '.sty')) {
        for (const name of files) {
          if (!mountedKeys.has(name)) wanted.add(name);
        }
      }
    }
    if (!wanted.size) return [];
    const out = [];
    const missing = [];
    for (const name of wanted) {
      if (this.bridgeCache.has(name)) out.push({ path: name, contents: this.bridgeCache.get(name) });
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
          out.push({ path: name, contents: text });
        }
      }
    } catch {}
    return out;
  }

  compile(driverName, source, options = {}) {
    const isCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : () => true;
    const driver = driverName === 'lualatex' ? 'luahbtex_bibtex8' : 'xetex_bibtex8_dvipdfmx';
    const timeoutMs = Number(options.timeoutMs) || (driverName === 'lualatex' ? 60000 : 45000);

    const run = async () => {
      if (!isCurrent()) return { pdf: null, aux: '', positions: '', log: '', status: -254, superseded: true };
      try {
        await this.load();
      } catch (error) {
        if (error?.code === 'MISSING_DATA_PACK') {
          return {
            pdf: null,
            aux: '',
            positions: '',
            log: error.message,
            status: -253,
            missingDataPack: true,
            metrics: { engine: driverName },
          };
        }
        return {
          pdf: null,
          aux: '',
          positions: '',
          log: String(error?.message || error || 'BusyTeX could not start.'),
          status: -254,
          metrics: { engine: driverName },
        };
      }
      if (!isCurrent() || !this.worker) return { pdf: null, aux: '', positions: '', log: '', status: -254, superseded: true };

      const text = String(source ?? '');
      const files = [{ path: 'main.tex', contents: text }];
      const mountedKeys = new Set(['main.tex']);
      const decoder = new TextDecoder('utf-8');

      if (options.files && typeof options.files === 'object') {
        for (const [relPath, rawBytes] of Object.entries(options.files)) {
          const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
          const u8 = toUint8Array(rawBytes);
          if (!clean || clean.includes('..') || !u8) continue;
          files.push({ path: clean, contents: u8 });
          mountedKeys.add(clean);
          if (clean.startsWith('attachments/')) {
            const base = clean.slice('attachments/'.length);
            if (text.includes('figures/' + base) && !mountedKeys.has('figures/' + base)) {
              files.push({ path: 'figures/' + base, contents: u8 });
              mountedKeys.add('figures/' + base);
            }
          }
        }
      }

      let hasBibFile = false;
      if (Array.isArray(options.texResources)) {
        for (const res of options.texResources) {
          const mountPath = mountPathForResource(res?.path);
          if (!mountPath || mountedKeys.has(mountPath)) continue;
          const u8 = toUint8Array(res?.bytes ?? res?.base64);
          if (!u8) continue;
          if (/\.bib$/i.test(mountPath)) hasBibFile = true;
          files.push({
            path: mountPath,
            contents: TEXT_RESOURCE_EXT.test(mountPath) ? decoder.decode(u8) : u8,
          });
          mountedKeys.add(mountPath);
        }
      }

      const addons = await this._extractBridgedAddons(text, mountedKeys);
      for (const item of addons) {
        if (!mountedKeys.has(item.path)) {
          files.push(item);
          mountedKeys.add(item.path);
        }
      }

      const id = this.nextId++;
      const startedAt = Date.now();
      const response = await new Promise(resolve => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          this.terminate(`${driverName === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'} timed out after ${Math.round(timeoutMs / 1000)} s.`);
          resolve({
            status: 124,
            pdf: null,
            aux: '',
            positions: '',
            log: `${driverName === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'} stopped after ${Math.round(timeoutMs / 1000)} s.`,
          });
        }, timeoutMs);
        this.pending.set(id, { resolve, timer });
        this.worker.postMessage({
          cmd: 'compile',
          id,
          files,
          mainTexPath: 'main.tex',
          driver,
          bibtex: hasBibFile ? null : false,
        });
      });

      const pdf = response?.pdf ? new Uint8Array(response.pdf) : null;
      return {
        pdf: pdf && pdf.byteLength ? pdf : null,
        aux: String(response?.aux || ''),
        positions: String(response?.positions || ''),
        log: String(response?.log || ''),
        status: Number.isInteger(response?.status) ? response.status : (pdf ? 0 : 1),
        metrics: { engine: driverName, elapsedMs: Date.now() - startedAt },
      };
    };

    const next = this.queue.then(run, run);
    this.queue = next.then(() => {}, () => {});
    return next;
  }
}

let defaultSharedHost = null;

export class BusyTexEngineAdapter {
  constructor({
    driver = 'xelatex',
    timeoutMs = 45000,
    initTimeoutMs = 120000,
    baseUrl = new URL('./busytex/', import.meta.url).href,
    dataPackageUrl = null,
    bundleProvider = null,
    native = null,
    isolated = false,
  } = {}) {
    this.driver = driver === 'lualatex' ? 'lualatex' : 'xelatex';
    this.timeoutMs = timeoutMs;
    this.closed = false;
    if (isolated || dataPackageUrl || native) {
      this.host = new SharedBusyTexHost({ baseUrl, dataPackageUrl, initTimeoutMs, bundleProvider, native });
      this.ownsHost = true;
    } else {
      if (!defaultSharedHost) {
        defaultSharedHost = new SharedBusyTexHost({ baseUrl, initTimeoutMs, bundleProvider });
      }
      this.host = defaultSharedHost;
      this.ownsHost = false;
    }
  }

  isReady() {
    return !this.closed && this.host.isReady();
  }

  async load() {
    if (this.closed) throw new Error('This BusyTeX engine was closed.');
    return this.host.load();
  }

  compile(source, options = {}) {
    if (this.closed) return Promise.resolve({ pdf: null, aux: '', positions: '', log: 'This BusyTeX engine was closed.', status: -254 });
    return this.host.compile(this.driver, source, { timeoutMs: this.timeoutMs, ...options });
  }

  close() {
    this.closed = true;
    if (this.ownsHost) this.host.terminate('BusyTeX adapter closed.');
  }

  async restart() {
    this.closed = false;
    this.host.terminate('Restarting BusyTeX worker.');
    return this.host.load();
  }
}

export function destroySharedBusyTexHost() {
  if (defaultSharedHost) {
    defaultSharedHost.terminate('Shutting down shared BusyTeX host.');
    defaultSharedHost = null;
  }
}
