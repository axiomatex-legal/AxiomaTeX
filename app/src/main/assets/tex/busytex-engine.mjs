/** Isolated TeX Live 2026 BusyTeX WebAssembly adapter for XeLaTeX & LuaLaTeX.
 * Shares a single lazy classic Web Worker (axiom-busytex-worker.js) between
 * XeLaTeX (xetex_bibtex8_dvipdfmx) and LuaLaTeX (luahbtex_bibtex8) so switching
 * between them never duplicates the 201 MB TeX Live MEMFS image. */

import {SAFE_BUNDLED_BRIDGE_FILES} from '../compiler-config.mjs';
import {validCompileAliasPath, knownAttachmentDigest} from './attachments.mjs';
import {immutableTeXDigest, captureByteCanary, matchesByteCanary} from './resources.mjs';

const TEXT_RESOURCE_EXT = /\.(?:tex|sty|cls|clo|bib|bst|def|cfg|fd|ldf|enc|map|txt|ltx|csv|dat|tsv|tikz|pgf)$/i;
const SCAN_TEX_EXT = /\.(?:tex|sty|cls|clo|def|cfg|ltx)$/i;
// Packages already bundled in TL 2026 texlive-recommended.data must never be
// shadowed by TL 2020 copies from tex-bundle.bin.
const BUSYTEX_SKIP_BRIDGE = new Set(['mathtools', 'bm', 'slashed']);
const fastByteHashCache = new WeakMap();

function fastHashString(text) {
  const s = String(text ?? '');
  let h1 = 2166136261, h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return 's:' + s.length + ':' + (h1 >>> 0).toString(16) + ':' + (h2 >>> 0).toString(16);
}

/** Hash caller-immutable bytes with O(1) canary-validated WeakMap caching. */
function fastHashBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) return '0';
  const known = immutableTeXDigest(bytes) || knownAttachmentDigest(bytes);
  if (known) return known;
  const cached = fastByteHashCache.get(bytes);
  if (cached) {
    if (matchesByteCanary(bytes, cached)) return cached.digest;
    fastByteHashCache.delete(bytes);
  }
  let h1 = 2166136261, h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 16777619);
    h2 = Math.imul(h2 ^ b, 2246822519);
  }
  const digest = 'b:' + bytes.length + ':' + (h1 >>> 0).toString(16) + ':' + (h2 >>> 0).toString(16);
  fastByteHashCache.set(bytes, { digest, ...captureByteCanary(bytes) });
  return digest;
}

function computeBusyTexSignatures(files, preamble = '') {
  const parts = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f || f.path === 'main.tex') continue;
    const hash = typeof f.contents === 'string'
      ? fastHashString(f.contents)
      : fastHashBytes(f.contents instanceof Uint8Array ? f.contents : null);
    parts.push(f.path + '=' + hash);
  }
  parts.sort();
  const assetsSignature = fastHashString(parts.join('\n'));
  const inputSignature = fastHashString(String(preamble ?? '') + '\0' + assetsSignature);
  return { assetsSignature, inputSignature };
}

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
    this.workerGen = 0;
    this._activeInit = null;
    this.readyPromise = null;
    this.ready = false;
    this._jobQueue = [];
    this._draining = false;
    this._queueEpoch = 0;
    this.disposed = false;
    this.nextId = 1;
    this.pending = new Map();
    this.bridgeCache = new Map();
    this.bridgeExtracted = false;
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
    return !this.disposed && this.ready && !!this.worker;
  }

  async load() {
    if (this.disposed) throw new Error('BusyTeX host has been shut down.');
    if (this.ready && this.worker) return;
    if (this.readyPromise) return this.readyPromise;
    const gen = ++this.workerGen;
    const initState = { gen, timer: null, reject: null };
    this._activeInit = initState;
    let loadPromise = null;
    loadPromise = (async () => {
      try {
        const dataUrl = await this._resolveDataPackageUrl();
        if (this.disposed || gen !== this.workerGen) throw new Error('BusyTeX worker terminated.');
        const workerUrl = new URL('axiom-busytex-worker.js', this.baseUrl).href;
        const busytexJs = new URL('busytex.js', this.baseUrl).href;
        const busytexWasm = new URL('busytex.wasm', this.baseUrl).href;
        const dataPackageJs = new URL('texlive-recommended.js', this.baseUrl).href;

        const worker = new Worker(workerUrl);
        if (this.disposed || gen !== this.workerGen) {
          try { worker.terminate(); } catch {}
          throw new Error('BusyTeX worker terminated.');
        }
        this.worker = worker;

        await new Promise((resolve, reject) => {
          let settled = false;
          const finishError = (err, shouldTerminate) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (this._activeInit === initState) this._activeInit = null;
            if (shouldTerminate && gen === this.workerGen && this.worker === worker) {
              this.terminate(err.message, { cancelQueued: false });
            }
            reject(err);
          };

          const timer = setTimeout(() => {
            if (settled || gen !== this.workerGen || this.worker !== worker) return;
            finishError(new Error('BusyTeX initialization timed out.'), true);
          }, this.initTimeoutMs);
          initState.timer = timer;
          initState.reject = (err) => finishError(err, false);

          worker.onmessage = (event) => {
            if (gen !== this.workerGen || this.worker !== worker) return;
            const msg = event.data;
            if (!msg || typeof msg !== 'object') return;
            if (msg.cmd === 'ready') {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                if (this._activeInit === initState) this._activeInit = null;
                this.ready = true;
                resolve();
              }
              return;
            }
            if (msg.cmd === 'init-error') {
              const err = new Error(msg.error || 'BusyTeX failed to initialize.');
              finishError(err, true);
              return;
            }
            if (msg.cmd === 'compile') {
              const entry = this.pending.get(msg.id);
              if (!entry) {
                if (msg.fatal) this.terminate(msg.log || 'BusyTeX worker crashed.', { cancelQueued: false });
                return;
              }
              this.pending.delete(msg.id);
              clearTimeout(entry.timer);
              if (msg.fatal) {
                this.terminate(msg.log || 'BusyTeX worker crashed.', { cancelQueued: false });
              }
              entry.resolve(msg);
            }
          };

          worker.onerror = (event) => {
            if (gen !== this.workerGen || this.worker !== worker) return;
            const message = event?.message || 'BusyTeX worker crashed unexpectedly.';
            if (!settled) {
              finishError(new Error(message), true);
            } else {
              this.terminate(message, { cancelQueued: false });
            }
          };

          worker.onmessageerror = () => {
            if (gen !== this.workerGen || this.worker !== worker) return;
            const message = 'BusyTeX worker returned unreadable data.';
            if (!settled) {
              finishError(new Error(message), true);
            } else {
              this.terminate(message, { cancelQueued: false });
            }
          };

          try {
            worker.postMessage({
              cmd: 'init',
              busytexJs,
              busytexWasm,
              dataPackageJs,
              dataPackageUrl: dataUrl,
            });
          } catch (postErr) {
            finishError(postErr instanceof Error ? postErr : new Error(String(postErr || 'BusyTeX failed to start.')), true);
          }
        });
      } finally {
        if (this._activeInit === initState) this._activeInit = null;
      }
    })().catch(error => {
      if (this.readyPromise === loadPromise) this.readyPromise = null;
      throw error;
    });
    this.readyPromise = loadPromise;
    return loadPromise;
  }

  terminate(reason = 'BusyTeX worker terminated.', { cancelQueued = true, dispose = false } = {}) {
    if (dispose) this.disposed = true;
    if (cancelQueued || dispose) {
      this._queueEpoch++;
      const queued = this._jobQueue.splice(0);
      for (const item of queued) {
        try {
          item.resolve({ pdf: null, aux: '', positions: '', log: reason, status: -254, superseded: true });
        } catch {}
      }
    }
    this.workerGen++;
    const init = this._activeInit;
    this._activeInit = null;
    const w = this.worker;
    this.worker = null;
    this.ready = false;
    this.readyPromise = null;
    this.bundlePromise = null;
    if (w) {
      try { w.onmessage = null; w.onerror = null; w.onmessageerror = null; } catch {}
      try { w.terminate(); } catch {}
    }
    if (init) {
      clearTimeout(init.timer);
      try { init.reject?.(new Error(reason)); } catch {}
    }
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ cmd: 'compile', id, status: -254, pdf: null, aux: '', positions: '', log: reason });
    }
    this.pending.clear();
  }

  async _extractBridgedAddons(source, mountedKeys) {
    if (!this.bundleProvider) return [];
    const stripped = stripTexLineComments(source);
    const wanted = new Set();
    for (const [pkg, files] of Object.entries(SAFE_BUNDLED_BRIDGE_FILES)) {
      if (BUSYTEX_SKIP_BRIDGE.has(pkg)) continue;
      const esc = escapeRegex(pkg);
      const pkgRe = new RegExp(`\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\]\\s*)?\\{[^}]*\\b${esc}\\b|\\b${esc}\\.sty\\b`);
      if (pkgRe.test(stripped)) {
        for (const name of files) {
          if (!mountedKeys.has(name)) wanted.add(name);
        }
      }
    }
    if (!wanted.size) return [];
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
            if (BUSYTEX_SKIP_BRIDGE.has(pkg)) continue;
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
    const out = [];
    for (const name of wanted) {
      if (this.bridgeCache.has(name)) out.push({ path: name, contents: this.bridgeCache.get(name) });
    }
    return out;
  }

  compile(driverName, source, options = {}) {
    if (this.disposed) {
      return Promise.resolve({ pdf: null, aux: '', positions: '', log: 'BusyTeX host has been shut down.', status: -254, superseded: true });
    }
    const epoch = this._queueEpoch;
    const isCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : () => true;
    const driver = driverName === 'lualatex' ? 'luahbtex_bibtex8' : 'xetex_bibtex8_dvipdfmx';
    const timeoutMs = Number(options.timeoutMs) || (driverName === 'lualatex' ? 60000 : 45000);
    const priority = options.priority === 'low' ? 1 : 0;

    const run = async () => {
      if (this.disposed || epoch !== this._queueEpoch || !isCurrent()) return { pdf: null, aux: '', positions: '', log: '', status: -254, superseded: true };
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
      const worker = this.worker;
      const gen = this.workerGen;
      if (this.disposed || epoch !== this._queueEpoch || !isCurrent() || !worker || !this.ready) return { pdf: null, aux: '', positions: '', log: '', status: -254, superseded: true };

      const text = String(source ?? '');
      const files = [{ path: 'main.tex', contents: text }];
      const mountedKeys = new Set(['main.tex']);
      const decoder = new TextDecoder('utf-8');
      const attachmentEntries = [];
      const canonicalBytesByPath = new Map();
      const texSources = [text];

      if (options.files && typeof options.files === 'object') {
        for (const [relPath, rawBytes] of Object.entries(options.files)) {
          const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
          const u8 = toUint8Array(rawBytes);
          if (!clean || clean.includes('..') || !u8) continue;
          files.push({ path: clean, contents: u8 });
          mountedKeys.add(clean);
          canonicalBytesByPath.set(clean, u8);
          if (clean.startsWith('attachments/')) {
            const base = clean.slice('attachments/'.length);
            if (base) {
              const strippedExt = base.replace(/\.(?:png|jpe?g|pdf)$/i, '');
              attachmentEntries.push({ base, noExt: strippedExt !== base ? strippedExt : '', u8 });
            }
          }
        }
      }

      if (options.fileAliases && typeof options.fileAliases === 'object') {
        let aliasCount = 0;
        for (const [alias, target] of Object.entries(options.fileAliases)) {
          if (aliasCount >= 400) break;
          if (!validCompileAliasPath(alias) || mountedKeys.has(alias)) continue;
          const u8 = canonicalBytesByPath.get(target);
          if (!u8) continue;
          files.push({ path: alias, contents: u8 });
          mountedKeys.add(alias);
          aliasCount++;
        }
      }

      if (Array.isArray(options.texResources)) {
        // Pass 1: user-owned vault/render/project resources always mount first so
        // flattened non-vault texmf/ basenames can never shadow user files.
        // Pass 2: non-vault texmf/ resources mount at basename (for \usepackage)
        // AND preserve their full texmf/... path so colliding basenames are not dropped.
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
              files.push({ path: targetPath, contents: decoded });
              mountedKeys.add(targetPath);
            }
            if (SCAN_TEX_EXT.test(primary)) texSources.push(decoded);
          } else {
            for (const targetPath of mountTargets) {
              files.push({ path: targetPath, contents: u8 });
              mountedKeys.add(targetPath);
            }
          }
        }
      }

      const combinedTexSource = texSources.length > 1 ? texSources.join('\n') : text;
      const uncommentedAllTex = stripTexLineComments(combinedTexSource);
      if (attachmentEntries.length) {
        const graphicRefs = collectGraphicReferences(uncommentedAllTex);
        for (const { base, noExt, u8 } of attachmentEntries) {
          const figAlias = 'figures/' + base;
          if (!mountedKeys.has(figAlias) && needsFiguresAlias(uncommentedAllTex, graphicRefs, base, noExt)) {
            files.push({ path: figAlias, contents: u8 });
            mountedKeys.add(figAlias);
          }
          if (!mountedKeys.has(base) && needsBareAlias(graphicRefs, base, noExt)) {
            files.push({ path: base, contents: u8 });
            mountedKeys.add(base);
          }
        }
      }

      const addons = await this._extractBridgedAddons(combinedTexSource, mountedKeys);
      if (this.disposed || epoch !== this._queueEpoch || !isCurrent() || !this.worker || this.worker !== worker || this.workerGen !== gen) {
        return { pdf: null, aux: '', positions: '', log: '', status: -254, superseded: true };
      }
      for (const item of addons) {
        if (!mountedKeys.has(item.path)) {
          files.push(item);
          mountedKeys.add(item.path);
        }
      }

      const id = this.nextId++;
      const startedAt = Date.now();
      const incrementalKey = typeof options.incrementalKey === 'string' && options.incrementalKey.length <= 4096 ? options.incrementalKey : '';
      const seedToken = typeof options.seedToken === 'string' ? options.seedToken : '';
      const adaptive = options.adaptive !== false;
      const retainAuxiliary = Boolean(incrementalKey || options.retainAuxiliary === true);
      const preambleText = typeof options.preamble === 'string' ? options.preamble : text.split('\\begin{document}')[0];
      const { assetsSignature, inputSignature } = computeBusyTexSignatures(files, preambleText);
      const response = await new Promise(resolve => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          if (this.workerGen !== gen || this.worker !== worker) {
            resolve({ status: -254, pdf: null, aux: '', positions: '', log: '' });
            return;
          }
          this.terminate(`${driverName === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'} timed out after ${Math.round(timeoutMs / 1000)} s.`, { cancelQueued: false });
          resolve({
            status: 124,
            pdf: null,
            aux: '',
            positions: '',
            log: `${driverName === 'lualatex' ? 'LuaLaTeX' : 'XeLaTeX'} stopped after ${Math.round(timeoutMs / 1000)} s.`,
          });
        }, timeoutMs);
        this.pending.set(id, { resolve, timer });
        try {
          worker.postMessage({
            cmd: 'compile',
            id,
            files,
            mainTexPath: 'main.tex',
            driver,
            bibtex: options.bibtex ?? null,
            adaptive,
            incrementalKey,
            inputSignature,
            assetsSignature,
            seedToken,
            retainAuxiliary,
          });
        } catch (postErr) {
          clearTimeout(timer);
          this.pending.delete(id);
          const message = String(postErr?.message || postErr || 'BusyTeX worker unavailable.');
          this.terminate(message, { cancelQueued: false });
          resolve({
            status: -254,
            pdf: null,
            aux: '',
            positions: '',
            log: message,
          });
        }
      });

      const pdf = response?.pdf ? new Uint8Array(response.pdf) : null;
      return {
        pdf: pdf && pdf.byteLength ? pdf : null,
        aux: String(response?.aux || ''),
        positions: String(response?.positions || ''),
        log: String(response?.log || ''),
        status: Number.isInteger(response?.status) ? response.status : (pdf ? 0 : 1),
        ...(response?.auxiliaryToken ? { auxiliaryToken: response.auxiliaryToken } : {}),
        metrics: { ...(response?.metrics || {}), engine: driverName, elapsedMs: Date.now() - startedAt },
      };
    };

    return new Promise(resolve => {
      const entry = { priority, run, resolve };
      // Priority 0 (real document compiles) preempts priority 1 (background navigation).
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
      error => { next.resolve({ pdf: null, aux: '', positions: '', log: error?.message || String(error), status: -254 }); }
    ).finally(() => {
      this._draining = false;
      this._drainQueue();
    });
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
    const prevCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : null;
    const isCurrent = () => !this.closed && (!prevCurrent || prevCurrent());
    return this.host.compile(this.driver, source, { timeoutMs: this.timeoutMs, ...options, isCurrent });
  }

  close() {
    this.closed = true;
    if (this.ownsHost) this.host.terminate('BusyTeX adapter closed.', { cancelQueued: true, dispose: false });
  }

  async restart() {
    this.closed = false;
    this.host.terminate('Restarting BusyTeX worker.', { cancelQueued: true, dispose: false });
    return this.host.load();
  }
}

export function destroySharedBusyTexHost() {
  if (defaultSharedHost) {
    defaultSharedHost.terminate('Shutting down shared BusyTeX host.', { cancelQueued: true, dispose: true });
    defaultSharedHost = null;
  }
}
