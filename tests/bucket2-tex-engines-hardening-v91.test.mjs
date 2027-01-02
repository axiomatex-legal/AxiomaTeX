import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

import {AxiomTeXEngine, compileResourceSignature} from '../app/src/main/assets/tex/engine.mjs';
import {
  normalizeCompileFiles,
  registerAttachmentDigest,
  knownAttachmentDigest,
} from '../app/src/main/assets/tex/attachments.mjs';
import {
  normalizeTeXResources,
  registerImmutableTeXBytes,
  immutableTeXDigest,
  captureByteCanary,
  matchesByteCanary,
} from '../app/src/main/assets/tex/resources.mjs';
import {BusyTexEngineAdapter} from '../app/src/main/assets/tex/busytex-engine.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {
  acquireCompilerEngine,
  getExistingCompilerEngine,
  prewarmCompilerEngine,
  destroyAllPooledEngines,
} from '../app/src/main/assets/tex/engine-pool.mjs';
import {createTexyonLivePreview} from '../app/src/main/assets/texyon-live-preview.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = (...segs) => fs.readFileSync(path.join(ASSETS, ...segs), 'utf8');

const VALID_PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...Array(24).fill(7)]);
const VALID_PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');

function makeFakeBitmap(w = 400, h = 600) {
  return {
    width: w,
    height: h,
    closed: false,
    close() {
      this.closed = true;
      this.width = 0;
      this.height = 0;
    },
  };
}

// ============================================================================
// 91.1 (B2-T1) — Multi-directory \graphicspath in BusyTeX & TeXyoN
// ============================================================================

test('91.1 (B2-T1): BusyTeX & TeXyoN detect figures/ in multi-directory, multiline, ./-prefixed, and repeated \\graphicspath without false positives', async () => {
  const prevWorker = globalThis.Worker;
  const busyMountedBatches = [];
  globalThis.Worker = class FakeBusyWorker {
    postMessage(msg) {
      if (msg.cmd === 'init') queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      else if (msg.cmd === 'compile') {
        busyMountedBatches.push(new Set(msg.files.map(f => f.path)));
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), aux: '', log: 'ok'}}));
      }
    }
    terminate() {}
  };

  const texyonMountedBatches = [];
  const busy = new BusyTexEngineAdapter({driver: 'xelatex', isolated: true, dataPackageUrl: 'file:///fake.data'});
  const ty = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile(projectFiles) {
        texyonMountedBatches.push(new Set(Object.keys(projectFiles)));
        return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: 'ok'};
      },
      async exportPdf() { return {pdf: new Uint8Array([37, 80, 68, 70]), elapsedMs: 1}; },
      async close() {},
    }),
  });

  const cases = [
    {label: 'second directory', tex: '\\documentclass{article}\\graphicspath{{images/}{figures/}}\\begin{document}\\includegraphics{plot}\\end{document}', expectFigures: true},
    {label: 'multiline ./figures/', tex: '\\documentclass{article}\\graphicspath{ {./img/}\n  {./figures/} }\\begin{document}\\includegraphics{plot}\\end{document}', expectFigures: true},
    {label: 'second \\graphicspath command', tex: '\\documentclass{article}\\graphicspath{{images/}}\n\\graphicspath{{figures/}}\\begin{document}\\includegraphics{plot}\\end{document}', expectFigures: true},
    {label: 'loosely single-braced', tex: '\\documentclass{article}\\graphicspath{figures/}\\begin{document}\\includegraphics{plot}\\end{document}', expectFigures: true},
    {label: 'unrelated prose figures/', tex: '\\documentclass{article}\\graphicspath{{other/}}\\begin{document}See figures/ notes.\\includegraphics{plot}\\end{document}', expectFigures: false},
    {label: 'escaped \\\\graphicspath', tex: '\\documentclass{article}\\begin{document}Line\\\\graphicspath{{figures/}}\\includegraphics{plot}\\end{document}', expectFigures: false},
    {label: 'malformed unclosed brace', tex: '\\documentclass{article}\\graphicspath{{images/}{figures/\\begin{document}\\includegraphics{plot}\\end{document}', expectFigures: false},
  ];

  try {
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const files = {'attachments/plot.png': VALID_PNG};
      const rb = await busy.compile(c.tex, {files});
      const rt = await ty.compile(c.tex, {files, incrementalKey: 'gp-slot', previewOnly: true});
      assert.equal(rb.status, 0, `BusyTeX failed on ${c.label}`);
      assert.equal(rt.status, 0, `TeXyoN failed on ${c.label}`);
      assert.equal(busyMountedBatches[i].has('figures/plot.png'), c.expectFigures, `BusyTeX figures/ mount mismatch for ${c.label}`);
      assert.equal(texyonMountedBatches[i].has('figures/plot.png'), c.expectFigures, `TeXyoN figures/ mount mismatch for ${c.label}`);
    }
  } finally {
    busy.close();
    ty.close();
    globalThis.Worker = prevWorker;
  }
});

// ============================================================================
// 91.2 (B2-T2) — PDFLaTeX double out-of-sync recovery (files + resources)
// ============================================================================

test('91.2 (B2-T2): AxiomTeXEngine recovers cleanly when filesOutOfSync and resourceOutOfSync both occur sequentially and remains strictly bounded', async () => {
  const prevWorker = globalThis.Worker;
  let scenario = 'healthy';
  let workerMsgs = [];

  class FakePdfWorker {
    constructor() {
      queueMicrotask(() => this.onmessage?.({data: {result: 'ok'}}));
    }
    postMessage(data) {
      if (data.cmd === 'axiom-init') {
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'axiom-init', id: data.id, result: 'ok'}}));
        return;
      }
      if (data.cmd === 'axiom-compile') {
        workerMsgs.push({reuseFiles: data.reuseFiles, reuseResources: data.reuseResources});
        queueMicrotask(() => {
          // Reproduce patch-offline-worker.py sequential throw: filesOutOfSync checked first, then resourceOutOfSync.
          if (scenario === 'double-out-of-sync') {
            if (data.reuseFiles) {
              this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: -254, log: 'Files out of sync', filesOutOfSync: true, resourceOutOfSync: false, filesSignature: '', resourceSignature: ''}});
              return;
            }
            if (data.reuseResources) {
              this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: -254, log: 'Resources out of sync', filesOutOfSync: false, resourceOutOfSync: true, filesSignature: data.filesSignature || '', resourceSignature: ''}});
              return;
            }
            scenario = 'healthy';
          }
          if (scenario === 'always-files-oos') {
            this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: -254, log: 'Stuck files out of sync', filesOutOfSync: true, resourceOutOfSync: false, filesSignature: '', resourceSignature: ''}});
            return;
          }
          this.onmessage?.({data: {
            cmd: 'axiom-compile',
            id: data.id,
            status: 0,
            pdf: new Uint8Array([37, 80, 68, 70]).buffer,
            filesSignature: data.filesSignature || 'fsig',
            resourceSignature: data.resourceSignature || 'rsig',
          }});
        });
      }
    }
    terminate() {}
  }

  globalThis.Worker = FakePdfWorker;
  const engine = new AxiomTeXEngine({
    bundleProvider: async () => ({bundle: new ArrayBuffer(8), index: {}}),
  });
  const opts = {
    files: {'attachments/fig.png': VALID_PNG},
    texResources: [{path: 'texmf/axiom-vault/a.sty', bytes: new Uint8Array([37, 10])}],
  };

  try {
    // Warm compile populates both synced signatures.
    const warm = await engine.compile('\\documentclass{article}\\begin{document}1\\end{document}', opts);
    assert.equal(warm.status, 0);
    assert.ok(engine._syncedFilesSignature && engine._syncedResourceSignature);

    // Double out-of-sync: (true, true) -> filesOutOfSync -> (false, true) -> resourceOutOfSync -> (false, false) -> ok!
    workerMsgs = [];
    scenario = 'double-out-of-sync';
    const recovered = await engine.compile('\\documentclass{article}\\begin{document}2\\end{document}', opts);
    assert.equal(recovered.status, 0, 'Double out-of-sync compile must recover transparently');
    assert.deepEqual(workerMsgs, [
      {reuseFiles: true, reuseResources: true},
      {reuseFiles: false, reuseResources: true},
      {reuseFiles: false, reuseResources: false},
    ]);

    // Stuck worker returning filesOutOfSync even when reuseFiles: false must terminate strictly (at most 2 tries).
    workerMsgs = [];
    scenario = 'always-files-oos';
    const bounded = await engine.compile('\\documentclass{article}\\begin{document}3\\end{document}', opts);
    assert.equal(bounded.status, -254);
    assert.equal(workerMsgs.length, 2, 'Retry loop must stop immediately once tryAtt is already false');
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
  }
});

// ============================================================================
// 91.3 (B2-T3a/b/c) — BusyTeX wrapped font detection, auxCache driver check & uncited .bbl
// ============================================================================

test('91.3 (B2-T3a/b/c): axiom-busytex-worker catches wrapped Type 1 font errors, isolates auxCache tokens by driver, and avoids uncited warm bibtex8 re-runs', () => {
  const workerSource = readAsset('tex', 'busytex', 'axiom-busytex-worker.js');
  const sandbox = {
    self: {},
    importScripts() {},
    Object, Array, Number, String, Boolean, RegExp, Error, Uint8Array, Set, Map, TextEncoder, TextDecoder, console,
  };
  sandbox.self = sandbox;
  vm.runInNewContext(workerSource, sandbox, {filename: 'axiom-busytex-worker.js'});

  // --- B2-T3a: Wrapped Type 1 / fontspec log detection ---
  assert.equal(sandbox.isFontNotFoundError('! Package fontspec Error: The font "Missing" cannot be found.'), true);
  assert.equal(
    sandbox.isFontNotFoundError('! Package fontspec Error: The font "URW Bookman L Demi Bold"\n(fontspec)                cannot be found.'),
    true,
    '(fontspec) continuation wrap must be detected',
  );
  // Raw 79-col XeTeX wrap splitting right inside "not loadable"
  const prefix79 = '! Font TU/VeryLongTypeOneFontName/m/n/12=VeryLongTypeOneFontName at 12pt not lo';
  assert.equal(prefix79.length, 79);
  assert.equal(
    sandbox.isFontNotFoundError(prefix79 + '\nadable: Metric (TFM) file or installed font not found.'),
    true,
    '79-column wrapped ! Font ... not loadable must be detected',
  );
  // 3-line consecutive 79-column wrap
  const line1 = '! Font TU/' + 'A'.repeat(69);
  const line2 = 'B'.repeat(75) + ' not';
  assert.equal(line1.length, 79);
  assert.equal(line2.length, 79);
  assert.equal(
    sandbox.isFontNotFoundError(line1 + '\n' + line2 + '\n loadable: Metric (TFM) file not found.'),
    true,
    '3-line consecutive 79-column wrap must be unfolded cleanly',
  );
  // Unicode font name wrapped at 79 UTF-8 bytes (< 79 JS chars)
  const uniPrefix = '! Font TU/TeXGyre—PagellaÉ/' + 'X'.repeat(42) + ' not lo';
  assert.equal(Buffer.byteLength(uniPrefix, 'utf8'), 79);
  assert.ok(uniPrefix.length < 79);
  assert.equal(
    sandbox.isFontNotFoundError(uniPrefix + '\nadable: Metric file not found.'),
    true,
    'UTF-8 79-byte wrapped Unicode font line must be detected',
  );
  assert.equal(
    sandbox.isFontNotFoundError('! Undefined control sequence.\nl.4 \\boguscmd\n'),
    false,
    'Unrelated syntax errors must not trigger Type 1 font fallback',
  );

  // --- B2-T3b: auxCache.get({token}) driver isolation ---
  const auxCache = sandbox.getBusyTexAuxCache();
  const tokXe = auxCache.put({
    key: 'doc-drv',
    driver: 'xetex_bibtex8_dvipdfmx',
    signature: 'sig-1',
    assets: 'assets-1',
    files: {'main.aux': new TextEncoder().encode('\\relax\n')},
    bibliography: '',
  });
  assert.ok(tokXe);
  assert.equal(
    auxCache.get({token: tokXe, driver: 'luahbtex_bibtex8', assets: 'assets-1'}),
    null,
    'auxCache.get({token}) must reject cross-driver reuse (XeLaTeX token on LuaLaTeX)',
  );
  assert.ok(
    auxCache.get({token: tokXe, driver: 'xetex_bibtex8_dvipdfmx', assets: 'assets-1'}),
    'auxCache.get({token}) must succeed when driver matches',
  );
  assert.ok(
    auxCache.get({token: tokXe, assets: 'assets-1'}),
    'auxCache.get({token}) remains backward-compatible when driver is omitted',
  );

  // --- B2-T3c: Uncited empty .bbl skips bibtex8 on warm edit, re-runs when \cite added ---
  const store = new Map();
  let cwd = '/home/web_user/project_dir';
  const norm = p => {
    const joined = p.startsWith('/') ? p : (cwd + '/' + p);
    return '/' + joined.split('/').filter(Boolean).join('/');
  };
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const FS = {
    filesystems: {MEMFS: {}},
    mount() { store.clear(); },
    unmount() { store.clear(); },
    chdir(d) { cwd = norm(d); },
    mkdir() {},
    writeFile(p, contents) {
      store.set(norm(p), typeof contents === 'string' ? enc.encode(contents) : new Uint8Array(contents));
    },
    readFile(p, opts) {
      const data = store.get(norm(p));
      if (!data) throw new Error('ENOENT: ' + p);
      return opts?.encoding === 'utf8' ? dec.decode(data) : new Uint8Array(data);
    },
    analyzePath(p) {
      const full = norm(p);
      return {
        exists: store.has(full) || full === '/home/web_user/project_dir',
        object: {mount: {mountpoint: '/home/web_user/project_dir'}},
      };
    },
    readdir(dir) {
      const prefix = norm(dir) + '/';
      const out = ['.', '..'];
      for (const k of store.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length);
          if (!rest.includes('/')) out.push(rest);
        }
      }
      return out;
    },
    stat(p) { return {mode: 0o100644, size: store.get(norm(p))?.length || 0}; },
    isDir() { return false; },
    isFile() { return true; },
  };
  const PATH = {
    join: (...parts) => '/' + parts.join('/').split('/').filter(Boolean).join('/'),
    dirname: p => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); },
    basename: p => { const i = p.lastIndexOf('/'); return i < 0 ? p : p.slice(i + 1); },
  };
  const pipeline = {
    project_dir: '/home/web_user/project_dir',
    fmt: {xetex: '/xetex.fmt', luahbtex: '/luahbtex.fmt'},
    texmflog: '/tmp/texmf.log',
    missfontlog: '/tmp/missfont.log',
    mem_header_size: 16,
    error_messages_fatal: [],
    error_messages_all: [],
    mkdir_p() {},
    remove(fsObj, p) { store.delete(norm(p)); },
    read_all_text(fsObj, p) { return store.has(norm(p)) ? dec.decode(store.get(norm(p))) : ''; },
    read_all_bytes(fsObj, p) { return store.has(norm(p)) ? new Uint8Array(store.get(norm(p))) : null; },
  };
  const Module = {
    FS,
    PATH,
    HEAPU8: new Uint8Array(64),
    callMainWithRedirects(cmd) {
      const bin = cmd[0];
      if (bin === 'xelatex') {
        const mainTex = pipeline.read_all_text(FS, 'main.tex');
        const hasCite = mainTex.includes('\\cite{knuth}');
        const auxContent = '\\relax\n\\bibstyle{plain}\n\\bibdata{refs}\n' + (hasCite ? '\\citation{knuth}\n' : '');
        FS.writeFile('main.aux', auxContent);
        FS.writeFile('main.xdv', 'XDV');
        FS.writeFile('main.log', 'This is XeTeX\nOutput written on main.xdv (1 page).');
        return {exit_code: 0, stdout: '', stderr: ''};
      }
      if (bin === 'bibtex8') {
        const auxText = pipeline.read_all_text(FS, 'main.aux');
        if (!auxText.includes('\\citation{')) {
          FS.writeFile('main.bbl', '');
          return {exit_code: 2, stdout: 'I found no \\citation commands---while reading file main.aux\n(There was 1 error message)', stderr: ''};
        }
        FS.writeFile('main.bbl', '\\begin{thebibliography}{1}\\bibitem{knuth}Knuth\\end{thebibliography}\n');
        return {exit_code: 0, stdout: 'The style file: plain.bst', stderr: ''};
      }
      if (bin === 'xdvipdfmx') {
        FS.writeFile('main.pdf', '%PDF-1.7');
        return {exit_code: 0, stdout: '', stderr: ''};
      }
      return {exit_code: 0, stdout: '', stderr: ''};
    },
  };
  pipeline.Module = Promise.resolve(Module);

  const runUncited = (tex, seedToken = '') => sandbox.executeAdaptiveBusyTexCompile(
    pipeline,
    Module,
    {
      driver: 'xetex_bibtex8_dvipdfmx',
      files: [{path: 'main.tex', contents: tex}, {path: 'refs.bib', contents: '@book{knuth,title={TAOCP}}'}],
      mainTexPath: 'main.tex',
      bibtex: null,
      adaptive: true,
      incrementalKey: 'uncited-doc',
      inputSignature: 'in-1',
      assetsSignature: 'as-1',
      seedToken,
      retainAuxiliary: true,
    },
  );

  // Compile 1 (cold uncited): runs bibtex8 once and caches auxiliary seed.
  const c1 = runUncited('\\documentclass{article}\\begin{document}Draft 1.\\bibliographystyle{plain}\\bibliography{refs}\\end{document}');
  assert.equal(c1.exit_code, 0);
  assert.equal(c1.metrics.bibliographyRuns, 1);
  assert.ok(c1.auxiliaryToken);

  // Compile 2 (warm uncited edit): MUST skip bibtex8 completely and settle in 1 single pass!
  const c2 = runUncited('\\documentclass{article}\\begin{document}Draft 2.\\bibliographystyle{plain}\\bibliography{refs}\\end{document}', c1.auxiliaryToken);
  assert.equal(c2.exit_code, 0);
  assert.equal(c2.metrics.reusedAuxiliary, true);
  assert.equal(c2.metrics.bibliographyRuns, 0, 'Warm uncited edit must NOT re-run bibtex8 on empty .bbl');
  assert.equal(c2.metrics.passes, 1, 'Warm uncited edit must settle in 1 pass');

  // Compile 3 (user adds \cite{knuth}): MUST detect bibRequested change and run bibtex8 immediately!
  const c3 = runUncited('\\documentclass{article}\\begin{document}See \\cite{knuth}.\\bibliographystyle{plain}\\bibliography{refs}\\end{document}', c2.auxiliaryToken);
  assert.equal(c3.exit_code, 0);
  assert.equal(c3.metrics.bibliographyRuns, 1, 'Adding \\cite must immediately trigger bibtex8');
  assert.ok(c3.metrics.passes >= 3, 'Non-empty .bbl must trigger convergence passes');
});

// ============================================================================
// 91.4 (B2-T4a) — 2-Pass User-Priority & Colliding Non-Vault texmf/ Mounting
// ============================================================================

test('91.4 (B2-T4a): BusyTeX & TeXyoN prioritize user vault/render resources over non-vault texmf/ and preserve colliding non-vault paths without binaryCache clobbering', async () => {
  const prevWorker = globalThis.Worker;
  let capturedBusy = null;
  globalThis.Worker = class FakeBusyWorker {
    postMessage(msg) {
      if (msg.cmd === 'init') queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      else if (msg.cmd === 'compile') {
        capturedBusy = Object.fromEntries(msg.files.map(f => [f.path, f.contents]));
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), aux: '', log: 'ok'}}));
      }
    }
    terminate() {}
  };

  const capturedTexyon = [];
  const busy = new BusyTexEngineAdapter({driver: 'xelatex', isolated: true, dataPackageUrl: 'file:///fake.data'});
  const ty = new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile(projectFiles) {
        capturedTexyon.push({...projectFiles});
        return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: 'ok'};
      },
      async exportPdf() { return {pdf: new Uint8Array([37, 80, 68, 70]), elapsedMs: 1}; },
      async close() {},
    }),
  });

  const enc = new TextEncoder();
  const makeResources = () => [
    // Deliberately put non-vault packages BEFORE user vault resource to verify Pass-1 user priority!
    {path: 'texmf/tex/latex/pkgA/shared.sty', bytes: enc.encode('% PKGA-SHARED')},
    {path: 'texmf/tex/latex/pkgB/shared.sty', bytes: enc.encode('% PKGB-SHARED')},
    {path: 'texmf/axiom-vault/shared.sty', bytes: enc.encode('% USER-VAULT-SHARED')},
    {path: 'texmf/tex/latex/pkgA/config.cfg', bytes: enc.encode('% PKGA-CFG')},
    {path: 'texmf/tex/latex/pkgB/config.cfg', bytes: enc.encode('% PKGB-CFG')},
    {path: 'texmf/tex/latex/pkgA/logo.png', bytes: new Uint8Array([1, 2, 3, 4])},
    {path: 'texmf/tex/latex/pkgB/logo.png', bytes: new Uint8Array([9, 8, 7, 6])},
  ];

  try {
    const rb = await busy.compile('\\documentclass{article}\\begin{document}Hi\\end{document}', {texResources: makeResources()});
    assert.equal(rb.status, 0);
    assert.equal(capturedBusy['shared.sty'], '% USER-VAULT-SHARED', 'BusyTeX user vault file must win over earlier non-vault texmf/ file');
    assert.equal(capturedBusy['texmf/tex/latex/pkgA/shared.sty'], '% PKGA-SHARED');
    assert.equal(capturedBusy['texmf/tex/latex/pkgB/shared.sty'], '% PKGB-SHARED');
    assert.equal(capturedBusy['config.cfg'], '% PKGA-CFG', 'BusyTeX keeps basename mounting for \\usepackage/\\input');
    assert.equal(capturedBusy['texmf/tex/latex/pkgA/config.cfg'], '% PKGA-CFG');
    assert.equal(capturedBusy['texmf/tex/latex/pkgB/config.cfg'], '% PKGB-CFG', 'Colliding non-vault config.cfg must be preserved');

    const rt1 = await ty.compile('\\documentclass{article}\\begin{document}Hi1\\end{document}', {texResources: makeResources(), incrementalKey: 't4a', previewOnly: true});
    const rt2 = await ty.compile('\\documentclass{article}\\begin{document}Hi2\\end{document}', {texResources: makeResources(), incrementalKey: 't4a', previewOnly: true});
    assert.equal(rt1.status, 0);
    assert.equal(rt2.status, 0);
    const f1 = capturedTexyon[0], f2 = capturedTexyon[1];
    assert.equal(f1['shared.sty'], '% USER-VAULT-SHARED', 'TeXyoN user vault file must win over earlier non-vault texmf/ file');
    assert.equal(f1['texmf/tex/latex/pkgA/shared.sty'], '% PKGA-SHARED');
    assert.equal(f1['texmf/tex/latex/pkgB/shared.sty'], '% PKGB-SHARED');
    assert.equal(f1['config.cfg'], '% PKGA-CFG');
    assert.equal(f1['texmf/tex/latex/pkgB/config.cfg'], '% PKGB-CFG');
    // Binary reference stability & zero clobbering across colliding basenames
    assert.equal(f1['logo.png'], f1['texmf/tex/latex/pkgA/logo.png'], 'Basename and preserved path share exact Uint8Array ref');
    assert.equal(f2['logo.png'], f1['logo.png'], 'Warm compile preserves exact Uint8Array identity for pkgA/logo.png');
    assert.equal(f2['texmf/tex/latex/pkgB/logo.png'], f1['texmf/tex/latex/pkgB/logo.png'], 'Warm compile preserves exact Uint8Array identity for pkgB/logo.png');
    assert.deepEqual([...f1['logo.png']], [1, 2, 3, 4]);
    assert.deepEqual([...f1['texmf/tex/latex/pkgB/logo.png']], [9, 8, 7, 6]);
  } finally {
    busy.close();
    ty.close();
    globalThis.Worker = prevWorker;
  }
});

// ============================================================================
// 91.5 (B2-T4b) — destroyAllPooledEngines() vs pending dynamic import() race
// ============================================================================

test('91.5 (B2-T4b): destroyAllPooledEngines() aborts pending prewarmCompilerEngine and acquireCompilerEngine dynamic imports without re-registering workers', async () => {
  destroyAllPooledEngines();
  assert.equal(getExistingCompilerEngine('xelatex'), null);
  assert.equal(getExistingCompilerEngine('texyon'), null);

  // Fire prewarm + acquire compile, then synchronously destroy BEFORE async import() resolves!
  prewarmCompilerEngine('xelatex');
  prewarmCompilerEngine('texyon');
  const lease = acquireCompilerEngine('texyon');
  const raceCompile = lease.compile('\\documentclass{article}\\begin{document}Hi\\end{document}');
  destroyAllPooledEngines();

  const raceRes = await raceCompile;
  assert.equal(raceRes.status, -254, 'Compile racing destroyAllPooledEngines must resolve cleanly with status -254');
  await new Promise(r => setTimeout(r, 40));

  assert.equal(getExistingCompilerEngine('xelatex'), null, 'Stale xelatex prewarm must NOT register after teardown');
  assert.equal(getExistingCompilerEngine('texyon'), null, 'Stale texyon prewarm must NOT register after teardown');
  lease.close();
  destroyAllPooledEngines();
});

// ============================================================================
// 91.6 (B2-T5a) — Monotonic compileToken across TeXyoN LRU eviction & restarts
// ============================================================================

test('91.6 (B2-T5a): TeXyoN compileToken stays strictly monotonic across LRU slot eviction and adapter restarts', async () => {
  const makeAdapter = () => new TexyonEngineAdapter({
    closeGraceMs: 0,
    createEngine: async () => ({
      async compile() {
        return {outcome: 'ok', published: true, pageCount: 1, pageSizes: [[419.53, 595.28]], rasters: [], log: ''};
      },
      async exportPdf() {
        return {pdf: new Uint8Array([37, 80, 68, 70, 45]), elapsedMs: 1};
      },
      async close() {},
    }),
  });

  const adapter1 = makeAdapter();
  const adapter2 = makeAdapter();
  try {
    const r1 = await adapter1.compile('doc A v1', {incrementalKey: 'slot-a', previewOnly: true});
    const t1 = r1.preview.compileToken;
    // Evict slot-a via slot-b and slot-c (MAX_RESIDENT_WORKERS = 2)
    await adapter1.compile('doc B', {incrementalKey: 'slot-b', previewOnly: true});
    await adapter1.compile('doc C', {incrementalKey: 'slot-c', previewOnly: true});
    // Recreate slot-a: token MUST NOT restart at t1 (or 1)!
    const r2 = await adapter1.compile('doc A v2', {incrementalKey: 'slot-a', previewOnly: true});
    const t2 = r2.preview.compileToken;
    assert.ok(t2 > t1, `Expected monotonic token across eviction (${t2} > ${t1})`);

    const stale = await adapter1.exportPdf('slot-a', {expectedToken: t1});
    assert.equal(stale.status, -255);
    assert.equal(stale.stale, true, 'Pre-eviction compileToken must be rejected as stale on recreated slot');

    const fresh = await adapter1.exportPdf('slot-a', {expectedToken: t2});
    assert.equal(fresh.status, 0);

    // Second adapter instance also continues monotonically without colliding with adapter1's tokens
    const r3 = await adapter2.compile('doc A v3', {incrementalKey: 'slot-a', previewOnly: true});
    assert.ok(r3.preview.compileToken > t2, 'New TexyonEngineAdapter must not collide with prior compileTokens');
  } finally {
    adapter1.close();
    adapter2.close();
  }
});

// ============================================================================
// 91.7 (B2-T5b) — texyon-live-preview closes owned ImageBitmaps even on throws
// ============================================================================

test('91.7 (B2-T5b): texyon-live-preview closes all owned ImageBitmaps when onTailProgress or paintBitmap throws', async () => {
  let throwOnDraw = false;
  function makeEl(tag, doc) {
    const props = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      hidden: false,
      children,
      ownerDocument: doc,
      parentNode: null,
      width: 0,
      height: 0,
      style: {
        width: '',
        height: '',
        background: '',
        setProperty(k, v) { props[k] = String(v); },
        getPropertyValue(k) { return props[k] || ''; },
        removeProperty(k) { delete props[k]; },
      },
      setAttribute() {},
      removeAttribute() {},
      append(...nodes) { for (const n of nodes) { n.parentNode = el; children.push(n); } },
      replaceChildren(...nodes) { for (const c of children) c.parentNode = null; children.length = 0; el.append(...nodes); },
      remove() {
        if (!el.parentNode) return;
        const i = el.parentNode.children.indexOf(el);
        if (i >= 0) el.parentNode.children.splice(i, 1);
        el.parentNode = null;
      },
      getBoundingClientRect: () => ({top: 0, bottom: 600, left: 0, right: 420, width: 420, height: 600}),
      scrollIntoView() {},
      addEventListener() {},
      removeEventListener() {},
      getContext: () => ({
        clearRect() {},
        drawImage() {
          if (throwOnDraw) throw new Error('Simulated canvas drawImage failure');
        },
      }),
    };
    return el;
  }
  const fakeWin = {devicePixelRatio: 1, requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: id => clearTimeout(id)};
  const fakeDoc = {defaultView: fakeWin, fonts: {status: 'loaded', ready: Promise.resolve()}, createElement(tag) { return makeEl(tag, fakeDoc); }};

  const tailBitmaps = [makeFakeBitmap(), makeFakeBitmap()];
  const clearTailBitmaps = [makeFakeBitmap(), makeFakeBitmap()];
  const rasterBitmaps = [makeFakeBitmap(), makeFakeBitmap()];
  let tailCalls = 0;
  let rasterCalls = 0;
  let errorCaught = false;
  let tailMode = 'throw';

  const typesetter = {
    pdfjs: {TextLayer: class { async render() {} update() {} cancel() {} }},
    async continueTeXyoNTail() {
      tailCalls++;
      return {
        status: 0,
        result: {
          pageCount: 2,
          pageSizes: [[419.53, 595.28], [419.53, 595.28]],
          tailPending: false,
          rasters: tailCalls === 1 ? [
            {index: 0, scale: 0, bitmap: tailBitmaps[0]},
            {index: 1, scale: 0, bitmap: tailBitmaps[1]},
          ] : (tailCalls === 2 ? [
            {index: 0, scale: 0, bitmap: clearTailBitmaps[0]},
            {index: 1, scale: 0, bitmap: clearTailBitmaps[1]},
          ] : []),
          changed: [0, 1],
        },
      };
    },
    async rasterTeXyoNPages() {
      rasterCalls++;
      return {
        status: 0,
        rasters: throwOnDraw ? [
          {index: 0, scale: 0, bitmap: rasterBitmaps[0]},
          {index: 1, scale: 0, bitmap: rasterBitmaps[1]},
        ] : [],
      };
    },
  };

  const container = fakeDoc.createElement('div');
  const scrollRoot = fakeDoc.createElement('div');
  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onTailProgress() {
      if (tailMode === 'throw') throw new Error('Simulated onTailProgress throw');
      if (tailMode === 'clear') preview.cancel();
    },
    onError() {
      errorCaught = true;
    },
  });

  try {
    // 1. Throwing inside onTailProgress MUST still close all tail.rasters bitmaps!
    preview.applyPreview({
      slotKey: 'leak-test',
      compileToken: 1,
      pageCount: 1,
      pageSizes: [[419.53, 595.28]],
      changed: [0],
      removed: [],
      rasters: [],
      tailPending: true,
    }, 420, {noteId: 'n1'});
    await new Promise(r => setTimeout(r, 80));
    assert.equal(tailCalls, 1);
    assert.equal(tailBitmaps[0].closed, true, 'tail bitmap 0 must be closed even when onTailProgress throws');
    assert.equal(tailBitmaps[1].closed, true, 'tail bitmap 1 must be closed even when onTailProgress throws');

    // 2. Throwing inside paintBitmap during pumpRasters MUST close all remaining raster bitmaps!
    throwOnDraw = true;
    preview.rescale(520);
    await new Promise(r => setTimeout(r, 60));
    assert.equal(rasterCalls >= 1, true);
    assert.equal(rasterBitmaps[0].closed, true, 'raster bitmap 0 must be closed when paintBitmap throws');
    assert.equal(rasterBitmaps[1].closed, true, 'raster bitmap 1 must be closed when paintBitmap throws');
    assert.equal(errorCaught, true, 'pumpRasters error handler still notifies onError');

    // 3. onTailProgress calling preview.clear() MUST close tail bitmaps and abort painting onto cleared preview!
    throwOnDraw = false;
    tailMode = 'clear';
    preview.applyPreview({
      slotKey: 'clear-test',
      compileToken: 2,
      pageCount: 1,
      pageSizes: [[419.53, 595.28]],
      changed: [0],
      removed: [],
      rasters: [],
      tailPending: true,
    }, 420, {noteId: 'n2'});
    await new Promise(r => setTimeout(r, 80));
    assert.equal(tailCalls, 2);
    assert.equal(clearTailBitmaps[0].closed, true, 'cleared tail bitmap 0 must be closed');
    assert.equal(clearTailBitmaps[1].closed, true, 'cleared tail bitmap 1 must be closed');
    assert.equal(preview.getPageCount(), 0, 'cleared preview must stay empty');
  } finally {
    preview.destroy();
  }
});

// ============================================================================
// 91.8 (B2-T6) — 4-Layer Uint8Array Immutability Hardening Across WeakMaps
// ============================================================================

test('91.8 (B2-T6): base64DecodeCache isolation, attachmentCopyOrigin queued-mutation guard, and O(1) canary eviction on mutation or detachment', async () => {
  const digestA = 'a'.repeat(64);
  const digestB = 'b'.repeat(64);

  // Layer 1: base64DecodeCache must NOT be mutated through normalizeTeXResources(copy=true)
  const res1 = normalizeTeXResources([{path: 'texmf/tex/latex/demo/demo.sty', base64: 'YWJjZA=='}], true);
  assert.equal(res1[0].bytes[0], 97);
  res1[0].bytes[0] = 0; // caller mutates returned copy
  const res2 = normalizeTeXResources([{path: 'texmf/tex/latex/demo/demo.sty', base64: 'YWJjZA=='}], true);
  assert.equal(res2[0].bytes[0], 97, 'base64DecodeCache must stay uncorrupted after caller mutates copy=true output');

  // Unmodified registerImmutableTeXBytes still preserves zero-copy (v53 P2.1 contract)
  const immSmall = new Uint8Array(120);
  for (let i = 0; i < immSmall.length; i++) immSmall[i] = i;
  registerImmutableTeXBytes(immSmall, digestB);
  const zeroCopy = normalizeTeXResources([{path: 'texmf/tex/latex/demo/imm.sty', bytes: immSmall}], true);
  assert.equal(zeroCopy[0].bytes, immSmall, 'Unmodified registered immutable TeX bytes remain zero-copy');

  // Layer 2: Mutating caller origin while compile is queued must NOT poison origin in registerAttachmentDigest
  const origPng = VALID_PNG.slice();
  const normFiles = normalizeCompileFiles({'attachments/q.png': origPng}, true);
  const copyPng = normFiles['attachments/q.png'];
  assert.notEqual(copyPng, origPng);
  origPng[20] ^= 0xff; // simulate in-place caller mutation before async SHA-256 completes
  registerAttachmentDigest(copyPng, digestA);
  assert.equal(knownAttachmentDigest(copyPng), digestA, 'Unmodified snapshot copy retains digest');
  assert.equal(knownAttachmentDigest(origPng), null, 'Mutated caller origin must NOT receive stale digest');

  // Layer 3a: Small (<= 256 B) arbitrary interior single-byte mutation evicts canary immediately
  immSmall[77] ^= 0x01;
  assert.equal(immutableTeXDigest(immSmall), null, 'Small buffer single-byte interior mutation must invalidate immutableTeXDigest');
  const afterMutNorm = normalizeTeXResources([{path: 'texmf/tex/latex/demo/imm.sty', bytes: immSmall}], true);
  assert.notEqual(afterMutNorm[0].bytes, immSmall, 'Mutated buffer must fall back to defensive slice');

  // Layer 3b: Large (> 256 B) buffer head/midpoint/tail mutation & ArrayBuffer detachment evict canary
  const largeBuf = new Uint8Array(8192);
  largeBuf.set(VALID_PNG, 0);
  registerAttachmentDigest(largeBuf, digestA);
  assert.equal(knownAttachmentDigest(largeBuf), digestA);
  largeBuf[largeBuf.length >>> 1] ^= 0x55; // midpoint flip
  assert.equal(knownAttachmentDigest(largeBuf), null, 'Large buffer midpoint mutation must invalidate knownAttachmentDigest');

  const detachBuf = new Uint8Array(1024);
  detachBuf.set(VALID_PNG, 0);
  registerImmutableTeXBytes(detachBuf, digestB);
  assert.equal(immutableTeXDigest(detachBuf), digestB);
  // Detach ArrayBuffer via structuredClone transfer
  structuredClone(detachBuf, {transfer: [detachBuf.buffer]});
  assert.equal(detachBuf.byteLength, 0);
  assert.equal(immutableTeXDigest(detachBuf), null, 'Detached ArrayBuffer must invalidate immutableTeXDigest');

  // Layer 3c: engine.mjs byteDigestCache & BusyTexEngineAdapter fastByteHashCache detect in-place mutation
  const sigBuf = new Uint8Array(64);
  sigBuf.set([37, 32, 102, 111, 111, 10], 0);
  const s1 = await compileResourceSignature([{path: 'texmf/axiom-vault/x.sty', bytes: sigBuf}]);
  sigBuf[33] = 0x7f;
  const s2 = await compileResourceSignature([{path: 'texmf/axiom-vault/x.sty', bytes: sigBuf}]);
  assert.notEqual(s1, s2, 'compileResourceSignature must recompute when Uint8Array is mutated in place');

  // Verify BusyTexEngineAdapter fastByteHashCache also evicts on in-place Uint8Array mutation
  const prevWorker = globalThis.Worker;
  const seenAssetSigs = [];
  globalThis.Worker = class FakeHashWorker {
    postMessage(msg) {
      if (msg.cmd === 'init') queueMicrotask(() => this.onmessage?.({data: {cmd: 'ready'}}));
      else if (msg.cmd === 'compile') {
        seenAssetSigs.push(msg.assetsSignature);
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'compile', id: msg.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]), aux: '', log: 'ok'}}));
      }
    }
    terminate() {}
  };
  const busyHashAdapter = new BusyTexEngineAdapter({driver: 'xelatex', isolated: true, dataPackageUrl: 'file:///fake.data'});
  try {
    const mutPng = VALID_PNG.slice();
    await busyHashAdapter.compile('\\documentclass{article}\\begin{document}1\\end{document}', {files: {'attachments/m.png': mutPng}});
    mutPng[15] ^= 0xff;
    await busyHashAdapter.compile('\\documentclass{article}\\begin{document}1\\end{document}', {files: {'attachments/m.png': mutPng}});
    assert.equal(seenAssetSigs.length, 2);
    assert.notEqual(seenAssetSigs[0], seenAssetSigs[1], 'BusyTeX fastByteHashCache must recompute assetsSignature on in-place mutation');
  } finally {
    busyHashAdapter.close();
    globalThis.Worker = prevWorker;
  }

  // Direct unit check on captureByteCanary / matchesByteCanary boundaries
  const empty = new Uint8Array(0);
  assert.equal(matchesByteCanary(empty, captureByteCanary(empty)), true);
  const edge256 = new Uint8Array(256);
  const c256 = captureByteCanary(edge256);
  assert.equal(c256.full, true);
  edge256[255] = 1;
  assert.equal(matchesByteCanary(edge256, c256), false);
  const edge257 = new Uint8Array(257);
  const c257 = captureByteCanary(edge257);
  assert.equal(c257.full, false);
  edge257[256] = 1;
  assert.equal(matchesByteCanary(edge257, c257), false);

  // Verify v80.5 WeakMap contract patterns stay intact in app.mjs
  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /bytesFingerprintCache=new WeakMap\(\)/);
  assert.match(appSrc, /immutableTeXDigest\(bytes\)\|\|knownAttachmentDigest\(bytes\)/);
  assert.match(appSrc, /matchesByteCanary\(bytes,cached\)/);
});
