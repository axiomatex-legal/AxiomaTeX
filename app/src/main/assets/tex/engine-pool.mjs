/* Shared warm TeX worker pool: keeps persistent PDFLaTeX Document and Fragment
 * workers warm across panes, note switches, mode switches, and Beamer deck
 * switches, fetching the 50 MB offline TeX bundle once per app session, and
 * lazily imports & instantiates XeLaTeX, LuaLaTeX, or TeXyoN adapters only on use. */
import {AxiomTeXEngine} from './engine.mjs';
import {normalizeCompiler} from '../compiler-config.mjs';

const bundleCache = new Map();

export async function getSharedBundle(baseUrl, {copy = true} = {}) {
  const key = String(baseUrl || new URL('./', import.meta.url));
  let entry = bundleCache.get(key);
  if (!entry) {
    entry = (async () => {
      const [bundleResponse, indexResponse] = await Promise.all([
        fetch(new URL('tex-bundle.bin', key)),
        fetch(new URL('tex-index.json', key)),
      ]);
      if (!bundleResponse.ok || !indexResponse.ok) throw new Error('The bundled LaTeX files could not be opened.');
      const [bundleBuffer, index] = await Promise.all([bundleResponse.arrayBuffer(), indexResponse.json()]);
      return {bundleBuffer, index};
    })().catch(error => {
      if (bundleCache.get(key) === entry) bundleCache.delete(key);
      throw error;
    });
    bundleCache.set(key, entry);
  }
  const {bundleBuffer, index} = await entry;
  // Transfer a fresh slice to transferring workers; read-only bridge extractors can pass copy: false.
  return {bundle: copy ? bundleBuffer.slice(0) : bundleBuffer, index};
}

const sharedEngines = new Map();

function getSharedEngine(role = 'document', options = {}) {
  const key = role === 'fragment-2' ? 'fragment-2' : (role === 'fragment' ? 'fragment' : 'document');
  let engine = sharedEngines.get(key);
  if (!engine) {
    engine = new AxiomTeXEngine({
      timeoutMs: options.timeoutMs || 25000,
      initTimeoutMs: options.initTimeoutMs || 60000,
      baseUrl: options.baseUrl,
      bundleProvider: getSharedBundle,
    });
    sharedEngines.set(key, engine);
  }
  return engine;
}

/** Acquire a lightweight lease on a shared warm worker ('document' or 'fragment').
 * Calling close() on a lease marks only that lease closed so the warm worker's
 * /tex MEMFS, /texres cache, and 32-entry AuxiliaryCache survive pane/deck changes. */
export function acquirePooledEngine(role = 'document', options = {}) {
  let closed = false;
  const target = () => getSharedEngine(role, options);
  return {
    role,
    isReady() { return !closed && target().isReady(); },
    async load() {
      if (closed) throw new Error('This note pane was closed.');
      return target().load();
    },
    compile(source, compileOptions = {}) {
      if (closed) return Promise.resolve({pdf: null, aux: '', log: 'This note pane was closed.', status: -254});
      const prevCurrent = compileOptions.isCurrent;
      const isCurrent = () => !closed && (typeof prevCurrent !== 'function' || prevCurrent());
      return target().compile(source, {...compileOptions, isCurrent});
    },
    close() { closed = true; },
    async restart() {
      closed = false;
      return target().restart();
    },
  };
}

const sharedCompilerEngines = new Map();
const sharedCompilerEnginePromises = new Map();
let loadedBusyTexModule = null;
let poolEpoch = 0;

async function getSharedCompilerEngine(compiler, options = {}) {
  const id = normalizeCompiler(compiler);
  if (id === 'pdflatex') return getSharedEngine('document', options);
  const existing = sharedCompilerEngines.get(id);
  if (existing) return existing;
  let pending = sharedCompilerEnginePromises.get(id);
  if (!pending) {
    const epoch = poolEpoch;
    pending = (async () => {
      let engine;
      if (id === 'texyon') {
        const {TexyonEngineAdapter} = await import('./texyon-engine.mjs');
        if (epoch !== poolEpoch) throw new Error('Compiler engine pool was destroyed.');
        engine = new TexyonEngineAdapter({
          timeoutMs: options.timeoutMs || 45000,
          initTimeoutMs: options.initTimeoutMs || 60000,
          bundleProvider: () => getSharedBundle(undefined, {copy: false}),
        });
      } else {
        const mod = await import('./busytex-engine.mjs');
        loadedBusyTexModule = mod;
        if (epoch !== poolEpoch) {
          mod.destroySharedBusyTexHost?.();
          throw new Error('Compiler engine pool was destroyed.');
        }
        engine = new mod.BusyTexEngineAdapter({
          driver: id,
          timeoutMs: options.timeoutMs || 60000,
          initTimeoutMs: options.initTimeoutMs || 120000,
          bundleProvider: () => getSharedBundle(undefined, {copy: false}),
        });
      }
      if (epoch !== poolEpoch) {
        engine.close();
        throw new Error('Compiler engine pool was destroyed.');
      }
      sharedCompilerEngines.set(id, engine);
      return engine;
    })().finally(() => {
      if (sharedCompilerEnginePromises.get(id) === pending) sharedCompilerEnginePromises.delete(id);
    });
    sharedCompilerEnginePromises.set(id, pending);
  }
  return pending;
}

/** Lazily acquire a lease on any supported compiler engine ('pdflatex',
 * 'xelatex', 'lualatex', 'texyon'). Never loads or instantiates non-PDFLaTeX
 * adapters or workers until a note actually compiles with them. */
export function acquireCompilerEngine(compiler = 'pdflatex', options = {}) {
  const id = normalizeCompiler(compiler);
  if (id === 'pdflatex') return acquirePooledEngine('document', options);
  let closed = false;
  const lease = {
    compiler: id,
    isReady() { return !closed && Boolean(sharedCompilerEngines.get(id)?.isReady()); },
    async load() {
      if (closed) throw new Error('This note pane was closed.');
      const target = await getSharedCompilerEngine(id, options);
      if (closed) throw new Error('This note pane was closed.');
      return target.load();
    },
    async compile(source, compileOptions = {}) {
      if (closed) return {pdf: null, aux: '', log: 'This note pane was closed.', status: -254};
      let target;
      try {
        target = await getSharedCompilerEngine(id, options);
      } catch (error) {
        return {pdf: null, aux: '', log: error?.message || String(error), status: -254};
      }
      if (closed) return {pdf: null, aux: '', log: 'This note pane was closed.', status: -254};
      const prevCurrent = compileOptions.isCurrent;
      const isCurrent = () => !closed && (typeof prevCurrent !== 'function' || prevCurrent());
      return target.compile(source, {...compileOptions, isCurrent});
    },
    close() { closed = true; },
    async restart() {
      closed = false;
      const target = await getSharedCompilerEngine(id, options);
      return target.restart();
    },
  };
  if (id === 'texyon') {
    const wrapCurrent = fn => () => !closed && (typeof fn !== 'function' || fn());
    lease.rasterPages = (slotKey, pages, scale, opts = {}) => {
      if (closed) return Promise.resolve({status: -254, superseded: true, rasters: []});
      const target = sharedCompilerEngines.get('texyon');
      if (!target || typeof target.rasterPages !== 'function') return Promise.resolve({status: -255, evicted: true, rasters: []});
      return target.rasterPages(slotKey, pages, scale, {...opts, isCurrent: wrapCurrent(opts.isCurrent)});
    };
    lease.continueTail = (slotKey, opts = {}) => {
      if (closed) return Promise.resolve({status: -254, superseded: true, result: null});
      const target = sharedCompilerEngines.get('texyon');
      if (!target || typeof target.continueTail !== 'function') return Promise.resolve({status: -255, evicted: true, result: null});
      return target.continueTail(slotKey, {...opts, isCurrent: wrapCurrent(opts.isCurrent)});
    };
    lease.exportPdf = (slotKey, opts = {}) => {
      if (closed) return Promise.resolve({status: -254, superseded: true, pdf: null});
      const target = sharedCompilerEngines.get('texyon');
      if (!target || typeof target.exportPdf !== 'function') return Promise.resolve({status: -255, evicted: true, pdf: null});
      return target.exportPdf(slotKey, {...opts, isCurrent: wrapCurrent(opts.isCurrent)});
    };
    lease.cancel = slotKey => {
      if (closed) return Promise.resolve();
      const target = sharedCompilerEngines.get('texyon');
      if (!target || typeof target.cancel !== 'function') return Promise.resolve();
      return target.cancel(slotKey);
    };
  }
  return lease;
}

export function getExistingCompilerEngine(compiler = 'pdflatex') {
  const id = normalizeCompiler(compiler);
  if (id === 'pdflatex') return sharedEngines.get('document') || null;
  return sharedCompilerEngines.get(id) || null;
}

/** Eagerly warm a compiler worker in the background without blocking callers or
 * throwing unhandled rejections when an optional pack is not installed yet. */
export function prewarmCompilerEngine(compiler = 'pdflatex', options = {}) {
  const id = normalizeCompiler(compiler);
  const epoch = poolEpoch;
  if (id === 'pdflatex') {
    const engine = getSharedEngine('document', options);
    if (!engine.isReady() && epoch === poolEpoch) void engine.load().catch(() => {});
    return;
  }
  const existing = sharedCompilerEngines.get(id);
  if (existing?.isReady()) return;
  void getSharedCompilerEngine(id, options)
    .then(engine => (epoch === poolEpoch ? engine.load() : undefined))
    .catch(() => {});
}

export function destroyAllPooledEngines() {
  ++poolEpoch;
  for (const engine of sharedEngines.values()) engine.close();
  sharedEngines.clear();
  for (const engine of sharedCompilerEngines.values()) engine.close();
  sharedCompilerEngines.clear();
  sharedCompilerEnginePromises.clear();
  loadedBusyTexModule?.destroySharedBusyTexHost?.();
}

export function getPoolStats() {
  return {
    roles: [...sharedEngines.keys()],
    compilers: [...sharedCompilerEngines.keys()],
    documentReady: Boolean(sharedEngines.get('document')?.isReady()),
    fragmentReady: Boolean(sharedEngines.get('fragment')?.isReady()),
    cachedBundles: bundleCache.size,
  };
}
