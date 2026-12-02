import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker as NodeWorker} from 'node:worker_threads';

import {
  compileLatexSuiteSnippets,
  enclosingMacrosAt,
  matchLatexSuiteSnippet,
} from '../app/src/main/assets/latex-suite.mjs';
import {makeEmbedReference} from '../app/src/main/assets/embed-model.mjs';
import {createEmbedCard} from '../app/src/main/assets/embed-ui.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {buildRenderTreeProjectAliases, buildRenderTreeTexResources} from '../app/src/main/assets/render-file-tree.mjs';
import {readVaultProjectFile, deleteVaultProjectFile} from '../app/src/main/assets/project-files.mjs';
import {createEditorTools, readClipboardItems} from '../app/src/main/assets/editor-tools.mjs';
import {closedTokenAt} from '../app/src/main/assets/equation-preview.mjs';
import {analyzeLiveSource, projectLiveSource} from '../app/src/main/assets/live-source.mjs';
import {renderDrawingExport} from '../app/src/main/assets/drawing-model.mjs';
import {extractBalancedBlock} from './test-helpers.mjs';

import zlib from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const readAsset = rel => fs.readFileSync(path.join(ASSETS, rel), 'utf8');

function makeValidPng1x1() {
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])) >>> 0, 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const idat = zlib.deflateSync(Buffer.from([0, 255, 0, 0]));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PNG_1X1 = makeValidPng1x1();

class NodeTeXWorker {
  constructor(url) {
    const file = fileURLToPath(url);
    this.thread = new NodeWorker(
      `const {parentPort,workerData}=require('worker_threads');` +
      `global.self=global;global.fetch=undefined;` +
      `self.postMessage=(...args)=>parentPort.postMessage(...args);` +
      `parentPort.on('message',data=>self.onmessage({data}));` +
      `require(workerData);`,
      {eval: true, workerData: file}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { this.thread.terminate(); }
}

const DEFAULT_COMPILED_SNIPPETS = compileLatexSuiteSnippets();

// Helper: simulate typing a string char-by-char inside inline math `$ ... $`
function typeInMath(seq, snippets = DEFAULT_COMPILED_SNIPPETS) {
  let source = '$';
  let caret = 1;
  for (const ch of seq) {
    const plan = matchLatexSuiteSnippet({
      source: source + '$',
      range: {start: caret, end: caret},
      typed: ch,
      mode: 'auto',
      context: {math: '$', opaque: null},
      snippets,
    });
    if (plan && !plan.noop) {
      const full = source + '$';
      const nextFull = full.slice(0, plan.range.start) + plan.text + full.slice(plan.range.end);
      source = nextFull.slice(0, -1);
      caret = plan.range.start + plan.selectionEnd;
    } else {
      source = source.slice(0, caret) + ch + source.slice(caret);
      caret += ch.length;
    }
  }
  return source.slice(1);
}

// ============================================================================
// 5B-1: LaTeX Suite protected math macros & identifier-macro arguments
// ============================================================================

test('5B-1: LaTeX Suite preserves common math macros and \\operatorname/\\mathrm arguments without breaking shortcuts', () => {
  // 1. All 7 reported macros + Option 1A siblings survive char-by-char typing intact
  const protectedSamples = [
    '\\cdots', '\\cdotp',
    '\\limits', '\\liminf', '\\limsup',
    '\\middle', '\\midrule', '\\toprule',
    '\\num', '\\null', '\\number', '\\numberwithin',
    '\\subsetneq', '\\subsetneqq', '\\subseteqq',
    '\\supsetneq', '\\supsetneqq', '\\supseteqq',
    '\\leqslant', '\\geqslant', '\\leqq', '\\geqq',
    '\\dotsb', '\\dotsc', '\\dotsi', '\\dotsm', '\\dotso',
    '\\pmod', '\\ggg', '\\lll', '\\approxeq', '\\cupdot', '\\lnot',
    '\\operatorname{arcsec}',
    '\\operatorname*{arcsec}',
    '\\operatorname{colim}',
    '\\mathrm{Re}',
    '\\mathrm{Im}',
    '\\color{pink}',
    '\\num{1.2e3}',
  ];
  for (const sample of protectedSamples) {
    assert.equal(typeInMath(sample), sample, `Expected "${sample}" to survive LaTeX Suite uncorrupted`);
  }

  // Starred macros are tracked in enclosingMacrosAt
  assert.equal(enclosingMacrosAt('\\operatorname*{arcsec}', 18).has('operatorname'), true);
  assert.equal(enclosingMacrosAt('\\tag*{eq_1}', 8).has('tag'), true);
  // \textcolor suppresses snippets only in its first {color} arg, not its second {math} arg
  assert.equal(enclosingMacrosAt('\\textcolor{pink}{x}', 13).has('textcolor'), true);
  assert.equal(enclosingMacrosAt('\\textcolor{pink}{x}', 18).has('textcolor'), false);

  // 2. Intended LaTeX Suite shortcuts remain 100% functional
  assert.equal(typeInMath('alphax'), '\\alpha x');
  assert.equal(typeInMath('sinx'), '\\sin x');
  assert.equal(typeInMath('sinhx'), '\\sinh x');
  assert.equal(typeInMath('logx'), '\\log x');
  assert.equal(typeInMath('arcsec'), '\\operatorname{arcsec}');
  assert.equal(typeInMath('Re'), '\\mathrm{Re}');
  assert.equal(typeInMath('Im'), '\\mathrm{Im}');
  assert.equal(typeInMath('pinvs'), 'p^{-1}');
  assert.equal(typeInMath('xii'), 'x_{i}');
  assert.equal(typeInMath('a pmod'), 'a \\pmod{n}');

  // 3. Indexed vs unindexed linear scan parity
  const unindexed = compileLatexSuiteSnippets().map(s => ({...s}));
  delete unindexed._index;
  for (const sample of ['\\cdots', '\\limits', '\\subsetneq', '\\leqslant', '\\operatorname{arcsec}', 'alphax']) {
    assert.equal(typeInMath(sample, unindexed), typeInMath(sample, DEFAULT_COMPILED_SNIPPETS));
  }
});

// ============================================================================
// 5B-2: Pending embed consent boundary & Live prose fast-path embed offsets
// ============================================================================

test('5B-2: makeEmbedReference & createEmbedCard preserve pdf=pending on inline rename and editor.mjs tracks embedViews', () => {
  // Default makeEmbedReference STILL enforces explicit pdf choice (v28 invariant)
  assert.throws(() => makeEmbedReference({target: 'Secret'}), /Choose whether/);
  assert.throws(() => makeEmbedReference({target: 'Secret', pdf: 'pending'}), /Choose whether/);
  assert.equal(
    makeEmbedReference({target: 'Secret', selector: '#Sec', alias: 'Short', pdf: 'pending', allowPending: true}),
    '![[Secret#Sec|Short]]'
  );
  // Parser authority still rejects TeX comment/math delimiters even when allowPending: true
  assert.throws(() => makeEmbedReference({target: 'Secret', alias: 'Bad%Alias', pdf: 'pending', allowPending: true}), /plain text/);

  // Minimal DOM mock for createEmbedCard inline rename of a pending embed
  const makeEl = tag => {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      dataset: {},
      style: {},
      hidden: false,
      value: '',
      textContent: '',
      children: [],
      classList: {toggle() {}, add() {}, remove() {}},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...items) { el.children.push(...items); },
      replaceChildren(...items) { el.children = [...items]; },
      remove() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) || []) fn({preventDefault() {}, stopPropagation() {}, ...ev});
      },
    };
    return el;
  };
  const doc = {
    head: makeEl('head'),
    querySelector: () => true,
    createElement: makeEl,
  };
  const renamed = [];
  const card = createEmbedCard(doc, {
    reference: {
      source: '![[Secret#Sec]]',
      reference: 'Secret#Sec',
      target: 'Secret',
      fragment: '#Sec',
      alias: '',
      start: 10,
      end: 25,
      referenceEnd: 25,
      pdf: 'pending',
    },
    resolved: {ok: true, kind: 'note', noteId: 'n1', label: 'Secret — Sec', source: 'Hidden'},
    onRename(nextAlias, ref) { renamed.push({nextAlias, ref}); },
  });
  card.startEmbedRename();
  card.embedTitleInput.value = 'Custom Label';
  card.commitEmbedRename();
  assert.equal(card.dataset.embedSource, '![[Secret#Sec|Custom Label]]');
  assert.equal(card.dataset.embedPdf, 'pending');
  assert.equal(renamed.length, 1);
  assert.equal(renamed[0].ref.pdf, 'pending');
  assert.equal(renamed[0].ref.start, 10);
  assert.equal(renamed[0].ref.end, 25);

  // Verify editor.mjs tracks embedViews across both fast paths and app.mjs passes live ref to onEdit/onOpen/onRename
  const editorSrc = readAsset('editor.mjs');
  const appSrc = readAsset('app.mjs');
  assert.match(editorSrc, /this\.embedViews\s*=\s*new\s+WeakMap\(\s*\)/);
  const retainProseBody = extractBalancedBlock(editorSrc, /\bretainNativeProse\s*\([^)]*\)/);
  const retainInlineBody = extractBalancedBlock(editorSrc, /\bretainRevealedInlineEdit\s*\([^)]*\)/);
  assert.ok(retainProseBody, 'Expected balanced retainNativeProse(...) body in editor.mjs');
  assert.ok(retainInlineBody, 'Expected balanced retainRevealedInlineEdit(...) body in editor.mjs');
  for (const [name, body] of [['retainNativeProse', retainProseBody], ['retainRevealedInlineEdit', retainInlineBody]]) {
    assert.match(body, /for\s*\(\s*const\s+embedEl\s+of\s+this\.el\.querySelectorAll\(\s*['"]\[data-embed-source\]['"]\s*\)\s*\)/, `${name} must refresh [data-embed-source] elements`);
    assert.match(body, /\bembedViews\b/, `${name} must update embedViews`);
  }
  assert.match(appSrc, /onEdit\s*:\s*\(\s*ref\s*\)\s*=>\s*embedWorkflow\?\.open\(\s*ref\s*\|\|\s*token\.embed\s*\)/);
  assert.match(appSrc, /allowPending\s*:\s*true/);
});

// ============================================================================
// 5B-3: TeX Worker parity, WASM abort pool recovery, ./ paths & synced sig
// ============================================================================

test('5B-3a & 5B-3b: patch-offline-worker.py matches swiftlatexpdftex.js byte-for-byte (LF)', () => {
  const py = fs.readFileSync(path.join(ROOT, 'tools', 'patch-offline-worker.py'), 'utf8').replace(/\r\n/g, '\n');
  const extractTriple = anchor => {
    const idx = py.indexOf(anchor);
    assert.ok(idx >= 0, `Missing anchor ${anchor}`);
    const start = idx + anchor.length;
    const end = py.indexOf("\n'''", start);
    assert.ok(end >= 0, `Missing closing quotes for ${anchor}`);
    return py.slice(start, end + 1);
  };
  const offline = extractTriple("offline=r'''");
  const tail = extractTriple("s+=r'''");
  const header = extractTriple("header='''");
  let s = fs.readFileSync(path.join(ROOT, 'third-party', 'swiftlatexpdftex-upstream.js'), 'utf8').replace(/\r\n/g, '\n');
  const start = s.indexOf('let texlive404_cache=');
  const end = s.indexOf('var moduleOverrides=', start);
  s = s.slice(0, start) + offline + s.slice(end);
  s = s.split('self.texlive_endpoint="https://texlive2.swiftlatex.com/";').join('self.texlive_endpoint="";');
  s = s.split('_compileBibtex();').join('/* Bibliography is not run implicitly for ordinary notes. */');
  const readTexMjs = rel => fs.readFileSync(path.join(ASSETS, 'tex', rel), 'utf8').replace(/\r\n/g, '\n');
  s += '\n' + readTexMjs('attachments.mjs').split('export const ').join('const ').split('export function ').join('function ') + '\n';
  s += '\n' + readTexMjs('resources.mjs').split('export const ').join('const ').split('export function ').join('function ') + '\n';
  s += '\n' + readTexMjs('compile-state.mjs').split('export const ').join('const ').split('export function ').join('function ').split('export class ').join('class ') + '\n';
  s += tail;
  const expected = header + s;
  const actual = fs.readFileSync(path.join(ASSETS, 'tex', 'swiftlatexpdftex.js'), 'utf8');
  assert.equal(actual.includes('\r\n'), false, 'swiftlatexpdftex.js must use LF line endings');
  assert.equal(actual, expected, 'swiftlatexpdftex.js drifted from tools/patch-offline-worker.py');
});

test('5B-3a & 5B-3c: AxiomTeXEngine terminates on sync/async WASM abort without hanging and self-heals out-of-sync resourceSignature', async () => {
  const prevWorker = globalThis.Worker;
  const spawned = [];
  let mode = 'sync-fatal';
  class FakeWorker {
    constructor() {
      this.terminated = false;
      this.messages = [];
      this.serverSig = null;
      spawned.push(this);
      queueMicrotask(() => {
        if (this.terminated) return;
        if (mode === 'async-boot-abort') {
          this.onmessage?.({data: {cmd: 'axiom-abort', result: 'failed', status: -254, reason: 'OOM on boot', log: 'OOM on boot'}});
          return;
        }
        this.onmessage?.({data: {result: 'ok'}});
      });
    }
    postMessage(data) {
      this.messages.push(data);
      if (data.cmd === 'axiom-init') {
        queueMicrotask(() => this.onmessage?.({data: {cmd: 'axiom-init', id: data.id, result: 'ok'}}));
        return;
      }
      if (data.cmd === 'axiom-compile') {
        queueMicrotask(() => {
          if (this.terminated) return;
          if (mode === 'sync-fatal') {
            mode = 'healthy';
            this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: -254, log: 'Aborted(OOM)', fatal: true, resourceSignature: ''}});
            return;
          }
          if (mode === 'async-compile-abort') {
            mode = 'healthy';
            this.onmessage?.({data: {cmd: 'axiom-abort', result: 'failed', status: -254, reason: 'Async trap', log: 'Async trap'}});
            return;
          }
          if (mode === 'out-of-sync-once') {
            mode = 'healthy';
            this.serverSig = null;
            this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: -254, log: 'Out of sync', resourceSignature: '', resourceOutOfSync: true}});
            return;
          }
          if (mode === 'generic-empty-sig') {
            mode = 'healthy';
            this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: -254, log: 'Generic failure', resourceSignature: ''}});
            return;
          }
          if (!data.reuseResources) this.serverSig = data.resourceSignature || null;
          this.onmessage?.({data: {cmd: 'axiom-compile', id: data.id, status: 0, pdf: new Uint8Array([37, 80, 68, 70]).buffer, resourceSignature: this.serverSig || ''}});
        });
      }
    }
    terminate() { this.terminated = true; }
  }

  globalThis.Worker = FakeWorker;
  const engine = new AxiomTeXEngine({
    initTimeoutMs: 60000,
    timeoutMs: 25000,
    bundleProvider: async () => ({bundle: new ArrayBuffer(8), index: {}}),
  });
  try {
    // 1. Sync fatal abort terminates poisoned worker; next compile spawns fresh worker and succeeds
    const r1 = await engine.compile('\\documentclass{article}\\begin{document}a\\end{document}');
    assert.equal(r1.status, -254);
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].terminated, true, 'Poisoned worker must be terminated');
    assert.equal(engine.worker, null);

    const r2 = await engine.compile('\\documentclass{article}\\begin{document}b\\end{document}', {
      texResources: [{path: 'texmf/axiom-vault/a.sty', bytes: new Uint8Array([37])}],
    });
    assert.equal(r2.status, 0);
    assert.equal(spawned.length, 2);
    assert.ok(engine._syncedResourceSignature, 'Signature cached after healthy compile');

    // 2. Out-of-sync worker with resourceOutOfSync:true self-heals transparently on a single retry
    mode = 'out-of-sync-once';
    const r3 = await engine.compile('\\documentclass{article}\\begin{document}c\\end{document}', {
      texResources: [{path: 'texmf/axiom-vault/a.sty', bytes: new Uint8Array([37])}],
    });
    assert.equal(r3.status, 0);
    const compileMsgs = spawned[1].messages.filter(m => m.cmd === 'axiom-compile');
    assert.equal(compileMsgs.at(-2).reuseResources, true);
    assert.equal(compileMsgs.at(-1).reuseResources, false);
    assert.ok(compileMsgs.at(-1).texResources?.length === 1);

    // 3. Generic worker returning empty resourceSignature clears _syncedResourceSignature unconditionally
    mode = 'generic-empty-sig';
    const r4 = await engine.compile('\\documentclass{article}\\begin{document}d\\end{document}', {
      texResources: [{path: 'texmf/axiom-vault/a.sty', bytes: new Uint8Array([37])}],
    });
    assert.equal(r4.status, -254);
    assert.equal(engine._syncedResourceSignature, null, '_syncedResourceSignature must not stay stuck');

    // 4. Async mid-compile abort rejects in < 500ms (never hangs for 25s timeoutMs)
    mode = 'async-compile-abort';
    const t0 = Date.now();
    const r5 = await engine.compile('\\documentclass{article}\\begin{document}e\\end{document}');
    assert.equal(r5.status, -254);
    assert.ok(Date.now() - t0 < 1000, 'Async compile abort must not wait for 25s timeout');
    assert.equal(spawned[1].terminated, true);

    // 5. Async boot abort rejects in < 500ms (never hangs for 60s initTimeoutMs)
    mode = 'async-boot-abort';
    const t1 = Date.now();
    const r6 = await engine.compile('\\documentclass{article}\\begin{document}f\\end{document}');
    assert.equal(r6.status, -254);
    assert.ok(Date.now() - t1 < 1000, 'Async boot abort must not wait for 60s initTimeout');
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
  }
});

test('5B-3b: live WASM PDFLaTeX compiles ./-prefixed \\input, \\include, \\includegraphics, and \\graphicspath while blocking traversal', async () => {
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const engine = new AxiomTeXEngine({timeoutMs: 25000});
  try {
    const notes = [
      {id: 'main', kind: 'render', title: 'main.tex', source: ''},
      {id: 'sub1', kind: 'render', title: 'sub.tex', source: 'Subfile dot-slash OK.\n'},
      {id: 'sub2', kind: 'render', title: 'overview.tex', renderFolder: '1. Introduction', source: '\\section{DotSlash}\nSpaced dot-slash include OK.\n'},
    ];
    const texResources = buildRenderTreeTexResources({current: {notes, settings: {}}}, 'main');
    const validSource = [
      '\\documentclass{article}',
      '\\usepackage{graphicx}',
      '\\graphicspath{{./figures/}}',
      '\\begin{document}',
      '\\input{./sub}',
      '\\include{./1. Introduction/overview}',
      '\\includegraphics[width=0.2\\linewidth]{./figures/plot.png}',
      '\\includegraphics[width=0.2\\linewidth]{plot}',
      '\\end{document}',
    ].join('\n');
    const okRes = await engine.compile(validSource, {
      texResources,
      files: {'attachments/plot.png': new Uint8Array(PNG_1X1)},
    });
    assert.equal(okRes.status, 0, `Expected ./ paths to compile cleanly:\n${okRes.log}`);
    assert.ok(okRes.pdf && okRes.pdf.length > 1000);

    // Traversal attempts must still be rejected cleanly (non-zero compile error, never resolving outside)
    const badRes = await engine.compile(
      '\\documentclass{article}\\begin{document}\\input{./../etc/passwd}\\end{document}'
    );
    assert.notEqual(badRes.status, 0);
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
});

test('5B-3e & 5B-3f: buildRenderTreeProjectAliases preserves binary+sha256 & base64, and project-files blocks vault-switch races', async () => {
  const bytes = new Uint8Array([37, 32, 115, 116, 121]);
  const store = {
    info: {token: 'vault-A'},
    current: {
      settings: {
        renderFileTree: {
          folders: ['styles', 'bib'],
          fileFolders: {
            'project:macros.sty': 'styles',
            'project:empty.bib': 'bib',
          },
        },
        customProjectFiles: [{name: 'shared.sty', source: '% vault A', bytes: 9, hash: 'ha'}],
      },
    },
    save() { return true; },
    notify() {},
  };

  const aliases = buildRenderTreeProjectAliases(store, [
    {path: 'texmf/axiom-vault/macros.sty', bytes, sha256: 'deadbeef'},
    {path: 'texmf/axiom-vault/empty.bib', base64: ''},
  ]);
  assert.equal(aliases.length, 2);
  assert.equal(aliases[0].path, 'texmf/axiom-render/styles/macros.sty');
  assert.equal(aliases[0].bytes, bytes, 'Must preserve exact Uint8Array reference for WeakMap cache');
  assert.equal(aliases[0].sha256, 'deadbeef');
  assert.equal(aliases[1].path, 'texmf/axiom-render/bib/empty.bib');
  assert.equal(aliases[1].base64, '');

  // Vault-switch race during readVaultProjectFile & deleteVaultProjectFile must NOT read or prune Vault B!
  let vaultBSaved = false;
  const raceStore = {
    info: {token: 'vault-A'},
    current: {
      settings: {
        customProjectFiles: [{name: 'shared.sty', source: '% vault B data', bytes: 14, hash: 'hb'}],
      },
    },
    native: {
      async readProjectFile() {
        // Simulate vault switch completing while IPC was in flight
        raceStore.info.token = 'vault-B';
        return {ok: false, error: 'Not found'};
      },
      async deleteProjectFile() { return {ok: true}; },
    },
    save() { vaultBSaved = true; return true; },
    notify() {},
  };
  await assert.rejects(() => readVaultProjectFile(raceStore, 'shared.sty'), /vault changed/i);
  raceStore.info.token = 'vault-A';
  await assert.rejects(() => deleteVaultProjectFile(raceStore, {name: 'shared.sty'}), /vault changed/i);
  assert.equal(vaultBSaved, false, 'Vault B must NEVER be saved/mutated on a stale Vault A delete');
  assert.equal(raceStore.current.settings.customProjectFiles.length, 1, 'Vault B fallback file must remain intact');

  // IPC returning vault-changed error before renderer updates token must also throw (not fall through)
  const ipcRaceStore = {
    info: {token: 'vault-A'},
    current: {settings: {customProjectFiles: [{name: 'shared.sty', source: '% A', bytes: 3, hash: 'h'}]}},
    native: {
      async readProjectFile() { return {ok: false, error: 'The vault changed. This operation was cancelled to protect your notes.'}; },
      async deleteProjectFile() { return {ok: true}; },
    },
    save() { throw new Error('Should not save'); },
    notify() {},
  };
  await assert.rejects(() => readVaultProjectFile(ipcRaceStore, 'shared.sty'), /vault changed/i);
  await assert.rejects(() => deleteVaultProjectFile(ipcRaceStore, {name: 'shared.sty'}), /vault changed/i);
});

// ============================================================================
// 5B-4: Editor Tools, Keyboard, Custom Commands & Equation Preview cache
// ============================================================================

test('5B-4: Ctrl+Shift+F bubbles, Live copy/cut captures in capture phase, zero-match Find runs once, and equation-preview preserves live-source cache', async () => {
  // 1. equation-preview closedTokenAt preserves analyzeLiveSource memoSource & projectLiveSource WeakMap
  const bigNote = '\\begin{theorem}\nLet $x^2 + y^2 = z^2$ hold.\n\\end{theorem}\n';
  const a1 = analyzeLiveSource(bigNote, '');
  const p1 = projectLiveSource(bigNote);
  const mathStart = bigNote.indexOf('$x^2');
  const tok = closedTokenAt(bigNote, {start: mathStart + 2, end: mathStart + 2}, '');
  assert.ok(tok && tok.source === '$x^2 + y^2 = z^2$');
  assert.strictEqual(analyzeLiveSource(bigNote, ''), a1, 'closedTokenAt recursion must not evict memoSource');
  assert.strictEqual(projectLiveSource(bigNote), p1, 'closedTokenAt recursion must not evict projectLiveSource WeakMap');

  // 2. Capture-aware DOM mock verifying Ctrl+Shift+F, Live copy/cut capture, and zero-match Find single run
  const makeDomNode = tag => {
    const captureListeners = new Map();
    const bubbleListeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      dataset: {},
      style: {setProperty() {}, removeProperty() {}},
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      children: [],
      parentElement: null,
      classList: {add() {}, remove() {}, toggle() {}, contains: () => false},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel.split(',').some(s => {
            const t = s.trim();
            if (t === 'input') return cur.tagName === 'INPUT';
            if (t === 'textarea') return cur.tagName === 'TEXTAREA';
            if (t === '[data-embed-action]') return 'embedAction' in cur.dataset;
            return false;
          })) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(node) {
        let cur = node;
        while (cur) { if (cur === el) return true; cur = cur.parentElement; }
        return false;
      },
      append(...items) { for (const it of items) { if (it && typeof it === 'object') { it.parentElement = el; el.children.push(it); } } },
      after(...items) { el.parentElement?.append(...items); },
      prepend(it) { if (it && typeof it === 'object') { it.parentElement = el; el.children.unshift(it); } },
      replaceChildren(...items) { el.children = []; el.append(...items); },
      remove() {},
      focus() { doc.activeElement = el; },
      select() {},
      querySelector(sel) {
        const all = el.querySelectorAll(sel);
        return all[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = n => {
          for (const c of n.children || []) {
            if (sel.startsWith('.') && c.className && c.className.split(/\s+/).includes(sel.slice(1))) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      addEventListener(type, fn, opts) {
        const map = (opts === true || opts?.capture) ? captureListeners : bubbleListeners;
        if (!map.has(type)) map.set(type, []);
        map.get(type).push(fn);
      },
      removeEventListener() {},
      dispatchEvent(ev) {
        const pathNodes = [];
        let cur = el;
        while (cur) { pathNodes.unshift(cur); cur = cur.parentElement; }
        ev.target = el;
        for (const n of pathNodes) {
          for (const fn of n._capture.get(ev.type) || []) {
            if (ev._stopImmediate) break;
            fn(ev);
          }
          if (ev._stopProp) return !ev.defaultPrevented;
        }
        for (let i = pathNodes.length - 1; i >= 0; i--) {
          for (const fn of pathNodes[i]._bubble.get(ev.type) || []) {
            if (ev._stopImmediate) break;
            fn(ev);
          }
          if (ev._stopProp) break;
        }
        return !ev.defaultPrevented;
      },
      _capture: captureListeners,
      _bubble: bubbleListeners,
    };
    return el;
  };
  const storage = new Map();
  const win = {
    localStorage: {
      getItem: k => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v)),
    },
    setTimeout,
    clearTimeout,
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    addEventListener() {},
    removeEventListener() {},
  };
  const doc = {
    defaultView: win,
    activeElement: null,
    head: makeDomNode('head'),
    body: makeDomNode('body'),
    createElement: makeDomNode,
    querySelector: () => true,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  };
  const root = makeDomNode('div');
  const mount = makeDomNode('div');
  const liveEl = makeDomNode('div');
  const embedInput = makeDomNode('input');
  embedInput.dataset.embedAction = 'rename-input';
  liveEl.append(embedInput);
  root.append(mount, liveEl);
  root.ownerDocument = doc;
  mount.ownerDocument = doc;
  liveEl.ownerDocument = doc;

  let currentSource = 'Consider $E = mc^2$ and $F = ma$.';
  let currentSel = {start: 9, end: 19};
  // Simulate LiveEditor calling e.preventDefault() and deleting selection on cut
  liveEl.addEventListener('copy', e => { e.preventDefault(); });
  liveEl.addEventListener('cut', e => {
    e.preventDefault();
    currentSource = currentSource.slice(0, currentSel.start) + currentSource.slice(currentSel.end);
    currentSel = {start: currentSel.start, end: currentSel.start};
  });

  const tools = createEditorTools({
    element: root,
    mount,
    adapter: {
      getElement: () => liveEl,
      getSource: () => currentSource,
      getSelection: () => currentSel,
      getSelectedText: r => currentSource.slice(r.start, r.end),
      focus() {},
      revealRange() {},
      replaceRange() { return true; },
    },
  });

  // Ctrl+Shift+F must NOT be swallowed by createEditorTools
  let globalSearchSawIt = false;
  root.addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f' && !e.defaultPrevented) globalSearchSawIt = true;
  });
  const makeKeyEv = (type, extra) => ({
    type, defaultPrevented: false, _stopProp: false, _stopImmediate: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopProp = true; },
    stopImmediatePropagation() { this._stopImmediate = true; this._stopProp = true; },
    ...extra,
  });
  liveEl.dispatchEvent(makeKeyEv('keydown', {ctrlKey: true, shiftKey: true, key: 'F'}));
  assert.equal(globalSearchSawIt, true, 'Ctrl+Shift+F must bubble to global vault search');

  // Live copy auto-captures even though LiveEditor calls e.preventDefault()
  liveEl.dispatchEvent(makeKeyEv('copy', {}));
  assert.ok(readClipboardItems(win).some(it => it.text === '$E = mc^2$'), 'Live copy must auto-capture');

  // Live cut auto-captures BEFORE LiveEditor deletes selection
  currentSel = {start: 24, end: 32}; // '$F = ma$'
  liveEl.dispatchEvent(makeKeyEv('cut', {}));
  assert.ok(readClipboardItems(win).some(it => it.text === '$F = ma$'), 'Live cut must auto-capture before deletion');

  // Copying inside nested embed rename <input> must NOT capture stale editor selection
  const countBefore = readClipboardItems(win).length;
  currentSel = {start: 0, end: 8};
  embedInput.dispatchEvent(makeKeyEv('copy', {}));
  assert.equal(readClipboardItems(win).length, countBefore, 'Nested embed rename input copy must not capture');

  // Zero-match Find executes worker/searcher only once (check source guard in every search() function)
  const toolsSrc = readAsset('editor-tools.mjs');
  const searchBlocks = extractBalancedBlock(toolsSrc, /async\s+function\s+search\s*\([^)]*\)/, {all: true});
  assert.ok(searchBlocks.length >= 2, `Expected at least 2 async function search() definitions in editor-tools.mjs, found ${searchBlocks.length}`);
  for (const block of searchBlocks) {
    assert.match(block, /if\s*\(\s*next\.total\s*>\s*0\s*&&\s*next\.selectedIndex\s*>=\s*next\.matches\.length/);
  }

  // Source Ctrl+Y & preserved app.mjs:941 regex gate & custom-commands textarea-only assist
  const appSrc = readAsset('app.mjs');
  assert.match(appSrc, /if\s*\(\s*\(\s*e\.ctrlKey\s*\|\|\s*e\.metaKey\s*\)\s*&&\s*e\.key\.toLowerCase\(\s*\)\s*===\s*['"]z['"]\s*\)\s*\{\s*e\.preventDefault\(\s*\)\s*;\s*undo\(\s*e\.shiftKey\s*\)\s*;\s*\}/);
  assert.match(appSrc, /e\.key\.toLowerCase\(\s*\)\s*===\s*['"]y['"]\s*\)\s*\{\s*e\.preventDefault\(\s*\)\s*;\s*undo\(\s*true\s*\)\s*;\s*\}/);
  assert.match(readAsset('custom-commands.mjs'), /fields\.replacement\?\.tagName\s*===\s*['"]TEXTAREA['"]/);

  tools.destroy();
});

// ============================================================================
// 5B-5: Workspace, Research, Drawing, PDF, Image Viewer & Beamer fixes
// ============================================================================

test('5B-5: cropped 300-DPI flood fills survive export even when seed lies outside crop region', () => {
  // Minimal software rasterizer canvas to test real floodDrawingFill + crop at 300 DPI
  function makeSoftwareContext(w, h) {
    let width = w, height = h;
    let buf = new Uint8ClampedArray(width * height * 4);
    let fillStyle = '#000000', strokeStyle = '#000000', lineWidth = 1;
    let tx = 0, ty = 0, sx = 1, sy = 1;
    const stack = [];
    const parseHex = hex => {
      const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
      if (!m) return [0, 0, 0, 255];
      const n = parseInt(m[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
    };
    const setPx = (x, y, rgba) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const o = (y * width + x) * 4;
      buf[o] = rgba[0]; buf[o + 1] = rgba[1]; buf[o + 2] = rgba[2]; buf[o + 3] = rgba[3];
    };
    const canvas = {
      get width() { return width; },
      set width(v) { width = Math.max(1, v | 0); buf = new Uint8ClampedArray(width * height * 4); },
      get height() { return height; },
      set height(v) { height = Math.max(1, v | 0); buf = new Uint8ClampedArray(width * height * 4); },
      getContext: () => ctx,
    };
    const ctx = {
      canvas,
      get fillStyle() { return fillStyle; },
      set fillStyle(v) { fillStyle = v; },
      get strokeStyle() { return strokeStyle; },
      set strokeStyle(v) { strokeStyle = v; },
      get lineWidth() { return lineWidth; },
      set lineWidth(v) { lineWidth = v; },
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      lineCap: 'round',
      lineJoin: 'round',
      save() { stack.push({tx, ty, sx, sy, fillStyle, strokeStyle, lineWidth, gco: ctx.globalCompositeOperation}); },
      restore() { const s = stack.pop(); if (s) { ({tx, ty, sx, sy, fillStyle, strokeStyle, lineWidth} = s); ctx.globalCompositeOperation = s.gco; } },
      setTransform(a, _b, _c, d, e, f) { sx = a; sy = d; tx = e; ty = f; },
      translate(dx, dy) { tx += dx * sx; ty += dy * sy; },
      scale(a, b) { sx *= a; sy *= b; },
      rotate() {},
      setLineDash() {},
      clearRect(x, y, rw, rh) {
        const x0 = Math.max(0, Math.floor(tx + x * sx)), y0 = Math.max(0, Math.floor(ty + y * sy));
        const x1 = Math.min(width, Math.ceil(tx + (x + rw) * sx)), y1 = Math.min(height, Math.ceil(ty + (y + rh) * sy));
        for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) setPx(px, py, [0, 0, 0, 0]);
      },
      fillRect(x, y, rw, rh) {
        const rgba = parseHex(fillStyle);
        const x0 = Math.max(0, Math.floor(tx + x * sx)), y0 = Math.max(0, Math.floor(ty + y * sy));
        const x1 = Math.min(width, Math.ceil(tx + (x + rw) * sx)), y1 = Math.min(height, Math.ceil(ty + (y + rh) * sy));
        for (let py = y0; py < y1; py++) {
          for (let px = x0; px < x1; px++) {
            const o = (py * width + px) * 4;
            if (ctx.globalCompositeOperation === 'destination-out') { buf[o + 3] = 0; continue; }
            if (ctx.globalCompositeOperation === 'destination-over' && buf[o + 3] > 0) continue;
            setPx(px, py, rgba);
          }
        }
      },
      strokeRect(x, y, rw, rh) {
        const rgba = parseHex(strokeStyle);
        const x0 = Math.round(tx + x * sx), y0 = Math.round(ty + y * sy);
        const x1 = Math.round(tx + (x + rw) * sx), y1 = Math.round(ty + (y + rh) * sy);
        const t = Math.max(1, Math.round(lineWidth * sx));
        for (let px = x0; px <= x1; px++) for (let k = 0; k < t; k++) { setPx(px, y0 + k, rgba); setPx(px, y1 - k, rgba); }
        for (let py = y0; py <= y1; py++) for (let k = 0; k < t; k++) { setPx(x0 + k, py, rgba); setPx(x1 - k, py, rgba); }
      },
      beginPath() { ctx._pts = []; },
      moveTo(x, y) { ctx._pts = [[x, y]]; },
      lineTo(x, y) { ctx._pts.push([x, y]); },
      closePath() {},
      rect(x, y, rw, rh) { ctx._rect = [x, y, rw, rh]; },
      fill() { if (ctx._rect) ctx.fillRect(...ctx._rect); ctx._rect = null; },
      stroke() {
        if (ctx._rect) { ctx.strokeRect(...ctx._rect); ctx._rect = null; return; }
        // Support eraser stroke clearing around path points
        if (ctx.globalCompositeOperation === 'destination-out' && ctx._pts?.length) {
          const r = Math.max(1, Math.ceil((lineWidth * sx) / 2));
          for (let i = 0; i < ctx._pts.length; i++) {
            const [ax, ay] = ctx._pts[i];
            const [bx, by] = ctx._pts[Math.min(i + 1, ctx._pts.length - 1)];
            const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
            for (let s = 0; s <= steps; s++) {
              const cx = Math.round(tx + (ax + (bx - ax) * (s / steps)) * sx);
              const cy = Math.round(ty + (ay + (by - ay) * (s / steps)) * sy);
              for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
                const px = cx + dx, py = cy + dy;
                if (px >= 0 && py >= 0 && px < width && py < height) buf[(py * width + px) * 4 + 3] = 0;
              }
            }
          }
        }
      },
      getImageData(x, y, rw, rh) {
        const out = new Uint8ClampedArray(rw * rh * 4);
        for (let py = 0; py < rh; py++) {
          for (let px = 0; px < rw; px++) {
            const sxp = x + px, syp = y + py;
            if (sxp >= 0 && syp >= 0 && sxp < width && syp < height) {
              const so = (syp * width + sxp) * 4, d = (py * rw + px) * 4;
              out[d] = buf[so]; out[d + 1] = buf[so + 1]; out[d + 2] = buf[so + 2]; out[d + 3] = buf[so + 3];
            }
          }
        }
        return {width: rw, height: rh, data: out};
      },
      putImageData(img, dx, dy) {
        for (let py = 0; py < img.height; py++) {
          for (let px = 0; px < img.width; px++) {
            const txp = dx + px, typ = dy + py;
            if (txp >= 0 && typ >= 0 && txp < width && typ < height) {
              const so = (py * img.width + px) * 4, d = (typ * width + txp) * 4;
              buf[d] = img.data[so]; buf[d + 1] = img.data[so + 1]; buf[d + 2] = img.data[so + 2]; buf[d + 3] = img.data[so + 3];
            }
          }
        }
      },
    };
    return ctx;
  }

  // Box at x=40..140, y=40..100, flood filled in red at seed (50, 70), then left half (x=35..80) erased
  // so the fill seed (50, 70) is completely OUTSIDE the surviving cropped region (x >= 80 - padding)!
  const project = {
    width: 240,
    height: 160,
    background: 'transparent',
    layers: [{id: 'layer-1', name: 'Layer 1', visible: true, locked: false}],
    items: [
      {id: 'r1', type: 'rectangle', layerId: 'layer-1', x1: 40, y1: 40, x2: 140, y2: 100, color: '#111827', thickness: 3},
      {id: 'f1', type: 'fill', layerId: 'layer-1', x: 50, y: 70, color: '#dc2626'},
      {id: 'e1', type: 'eraser', layerId: 'layer-1', thickness: 70, points: [{x: 50, y: 40}, {x: 50, y: 100}]},
    ],
  };
  const ctx = makeSoftwareContext(240, 160);
  const meta = {};
  renderDrawingExport(ctx, project, {
    crop: true,
    padding: 4,
    dpi: 300,
    createCanvas: (w, h) => makeSoftwareContext(w, h).canvas,
    meta,
  });
  const img = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  let redPixels = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i] === 0xdc && img.data[i + 1] === 0x26 && img.data[i + 2] === 0x26 && img.data[i + 3] === 255) redPixels++;
  }
  assert.ok(meta.region.x > 50, `Expected seed x=50 outside crop region (got region.x=${meta.region.x})`);
  assert.ok(redPixels > 500, `Expected surviving 300-DPI flood fill red pixels > 500, got ${redPixels}`);
});

test('5B-5: workspace, drawing-panel, research-workspace, pdf-workspace, local-image-viewer, beamer-preview & note-history invariants', () => {
  // 1. workspace.mjs teardown, timers, zoom & minimized drawing name
  const wsSrc = readAsset('workspace.mjs');
  assert.match(wsSrc, /\bclearDrawingClipboard\b/);
  assert.match(wsSrc, /destroyContents\(\s*pane\s*,\s*\{\s*save\s*:\s*false\s*\}\s*\)/);
  assert.match(wsSrc, /pane\.graphZoomSaveTimer/);
  assert.match(wsSrc, /clampPaneZoom\(\s*type\s*,\s*pane\.state\.zoom\s*\)/);
  assert.match(wsSrc, /saved\?\.project\?\.name\s*\|\|\s*pane\.controller\?\.getProject\?\.\(\s*\)\?\.name/);
  assert.match(wsSrc, /if\s*\(\s*event\.key\s*===\s*['"]0['"]\s*\)\s*resetZoom\(\s*activePane\s*\)\s*;\s*else\s+stepZoom\(\s*activePane\s*,\s*event\.key\s*===\s*['"]-['"]\s*\?\s*-1\s*:\s*1\s*\)/);

  // 2. drawing-panel.mjs vault-scoped clipboard & clearDrawingClipboard export
  const dpSrc = readAsset('drawing-panel.mjs');
  assert.match(dpSrc, /export\s+function\s+clearDrawingClipboard\s*\(\s*\)/);
  assert.match(dpSrc, /sharedClipboard\.token\s*===\s*getVaultToken\(\s*\)/);

  // 3. research-workspace.mjs reads replay.sourceTarget.noteId (not nonexistent sourceNoteId)
  const rwSrc = readAsset('research-workspace.mjs');
  assert.equal(rwSrc.includes('sourceNoteId'), false);
  assert.match(rwSrc, /replay\?\.sourceTarget\?\.noteId/);

  // 4. pdf-workspace.mjs passes signal:controller.signal to compileAnnotationNotes
  const pdfSrc = readAsset('pdf-workspace.mjs');
  assert.match(pdfSrc, /compileAnnotationNotes\(\s*store\s*,\s*notes\s*,\s*\{\s*isCurrent\s*:\s*current\s*,\s*onProgress\s*:\s*emitProgress\s*,\s*signal\s*:\s*controller\.signal\s*\}\s*\)/);

  // 5. local-image-viewer.mjs full D4 screen-space flip/rotate consistency
  const imgSrc = readAsset('local-image-viewer.mjs');
  assert.ok(imgSrc.indexOf('if (flipX || flipY) transforms.push') < imgSrc.indexOf('if (rotation) transforms.push'));
  assert.ok(imgSrc.includes('[flipX, flipY] = [flipY, flipX]'));
  // Algebraic D4 check: verify every sequence of Rotate CW/CCW & Flip H/V matches screen-space composition
  const matMul = (A, B) => [
    (A[0] * B[0] + A[1] * B[2]) || 0, (A[0] * B[1] + A[1] * B[3]) || 0,
    (A[2] * B[0] + A[3] * B[2]) || 0, (A[2] * B[1] + A[3] * B[3]) || 0,
  ];
  const R = deg => deg === 90 ? [0, -1, 1, 0] : deg === 180 ? [-1, 0, 0, -1] : deg === 270 ? [0, 1, -1, 0] : [1, 0, 0, 1];
  const S = (fx, fy) => [fx ? -1 : 1, 0, 0, fy ? -1 : 1];
  const stateMat = ({rot, fx, fy}) => matMul(S(fx, fy), R(rot));
  const ops = [
    ['rotCW', s => ({rot: (s.rot + 90) % 360, fx: s.fy, fy: s.fx}), R(90)],
    ['rotCCW', s => ({rot: (s.rot + 270) % 360, fx: s.fy, fy: s.fx}), R(270)],
    ['flipH', s => ({...s, fx: !s.fx}), S(true, false)],
    ['flipV', s => ({...s, fy: !s.fy}), S(false, true)],
  ];
  for (const rot of [0, 90, 180, 270]) {
    for (const fx of [false, true]) {
      for (const fy of [false, true]) {
        const s0 = {rot, fx, fy};
        for (const [name, step, screenOp] of ops) {
          assert.deepEqual(stateMat(step(s0)), matMul(screenOp, stateMat(s0)), `D4 mismatch for ${name} from ${JSON.stringify(s0)}`);
        }
      }
    }
  }

  // 6. beamer-preview.mjs resets aria-label in fullscreenchange & handles Escape before interactive-control return
  const bpSrc = readAsset('beamer-preview.mjs');
  const fsHandler = extractBalancedBlock(
    bpSrc,
    /addEventListener\s*\(\s*['"]fullscreenchange['"]\s*,\s*(?:(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|(?:async\s+)?function\s*\([^)]*\))/
  );
  assert.ok(fsHandler, 'Expected balanced fullscreenchange listener body in beamer-preview.mjs');
  assert.match(fsHandler, /present\.setAttribute\(\s*['"]aria-label['"]\s*,\s*['"]Present slides in full screen['"]\s*\)/);
  const escIdx = bpSrc.search(/if\s*\(\s*event\.key\s*===\s*['"]Escape['"]\s*&&\s*section\.classList\.contains\(\s*['"]presenting['"]\s*\)/);
  const interactiveIdx = bpSrc.search(/if\s*\(\s*event\.target\.closest\(\s*['"]input,textarea,select,button/);
  assert.ok(escIdx >= 0 && interactiveIdx > escIdx, 'Escape presentation exit must precede interactive-control early return');

  // 7. note-history.mjs guards cancel/Escape, closeButton, aria-busy & post-await dialog.open
  const nhSrc = readAsset('note-history.mjs');
  assert.match(nhSrc, /dialog\.addEventListener\(\s*['"]cancel['"]\s*,\s*event\s*=>\s*\{\s*if\s*\(\s*busy\s*\)\s*event\.preventDefault\(\s*\)\s*;\s*\}\s*\)/);
  assert.match(nhSrc, /closeButton\.disabled\s*=\s*busy/);
  assert.match(nhSrc, /dialog\.toggleAttribute\(\s*['"]aria-busy['"]\s*,\s*busy\s*\)/);
  assert.match(nhSrc, /if\s*\(\s*!dialog\.open\s*\)\s*return\s*;/);
  assert.match(nhSrc, /if\s*\(\s*busy\s*\|\|\s*!await\s+beforeOpen\(\s*\)\s*\)\s*return\s+false\s*;/);
});
