import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';

import {
  normalizeRenderFileTreeState,
  buildRenderFileTree,
  assignFileToRenderFolder,
  createRenderFolder,
  renameRenderFolder,
  deleteRenderFolder,
  resolveRenderRootNote,
  resolveRenderAttachmentHints,
  renderTreeManagedPDFs,
  buildRenderTreeTexResources,
} from '../app/src/main/assets/render-file-tree.mjs';
import {createPagedPDFPreview} from '../app/src/main/assets/paged-pdf-preview.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ASSETS = path.join(ROOT, 'app/src/main/assets');

// ============================================================================
// 4.1: Attachments stay at root `/` & folder delete/rename behavior
// ============================================================================

test('4.1: attachments moved to root / persist across normalizeRenderFileTreeState and buildRenderFileTree', () => {
  const store = {
    current: {
      notes: [{id: 'r-main', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\\begin{document}Hi\\end{document}'}],
      settings: {},
    },
    attachments: new Map([['attachments/fig1.png', new Uint8Array([1])]]),
  };

  // Default places attachment in figures/
  const initial = buildRenderFileTree({
    notes: store.current.notes,
    attachments: ['attachments/fig1.png'],
    treeState: store.current.settings.renderFileTree,
  });
  assert.equal(initial.root.files.some(f => f.path === 'attachments/fig1.png'), false);
  assert.equal(initial.root.folders.find(f => f.path === 'figures')?.files.some(f => f.path === 'attachments/fig1.png'), true);

  // Move to root ''
  assignFileToRenderFolder(store, 'attachment:attachments/fig1.png', '');
  assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:attachments/fig1.png'], '');

  // Normalization must preserve explicit root '' (and '/' -> '') while still dropping unsafe traversal paths
  const normalized = normalizeRenderFileTreeState({
    fileFolders: {
      'attachment:attachments/fig1.png': '',
      'attachment:attachments/fig2.png': '/',
      'attachment:attachments/evil.png': '../outside',
      'note:r-main': '',
    },
  });
  assert.equal(normalized.fileFolders['attachment:attachments/fig1.png'], '');
  assert.equal(normalized.fileFolders['attachment:attachments/fig2.png'], '');
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.fileFolders, 'attachment:attachments/evil.png'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.fileFolders, 'note:r-main'), false);
  assert.deepEqual(normalized.folders, []);

  // Rebuilding tree keeps fig1.png at root and does not resurrect figures/
  const afterMove = buildRenderFileTree({
    notes: store.current.notes,
    attachments: ['attachments/fig1.png'],
    treeState: store.current.settings.renderFileTree,
  });
  assert.equal(afterMove.root.files.some(f => f.path === 'attachments/fig1.png'), true);
  assert.equal(afterMove.root.folders.some(f => f.path === 'figures'), false);
});

test('4.1: deleting figures/ or custom attachment folders moves attachments to root / without recreating figures/', () => {
  const store = {
    current: {
      notes: [
        {id: 'r-main', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\\begin{document}\\includegraphics{attachments/implicit.png}\\end{document}'},
      ],
      settings: {},
    },
    attachments: new Map([
      ['attachments/implicit.png', new Uint8Array([1])],
      ['attachments/explicit.png', new Uint8Array([2])],
      ['attachments/custom.png', new Uint8Array([3])],
    ]),
  };
  createRenderFolder(store, 'figures');
  createRenderFolder(store, 'custom-figs/nested');
  assignFileToRenderFolder(store, 'attachment:attachments/explicit.png', 'figures');
  assignFileToRenderFolder(store, 'attachment:attachments/custom.png', 'custom-figs/nested');

  // Delete custom-figs -> custom.png moves to root / (not figures/)
  deleteRenderFolder(store, 'custom-figs');
  assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:attachments/custom.png'], '');

  // Delete figures -> both explicit.png and implicit.png move to root /, figures/ does not return
  deleteRenderFolder(store, 'figures');
  assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:attachments/explicit.png'], '');
  assert.equal(store.current.settings.renderFileTree.fileFolders['attachment:attachments/implicit.png'], '');

  const tree = buildRenderFileTree({
    notes: store.current.notes,
    attachments: ['attachments/implicit.png', 'attachments/explicit.png', 'attachments/custom.png'],
    treeState: store.current.settings.renderFileTree,
  });
  assert.equal(tree.root.folders.some(f => f.path === 'figures'), false);
  assert.deepEqual(
    tree.root.files.filter(f => f.kind === 'attachment').map(f => f.name),
    ['custom.png', 'explicit.png', 'implicit.png']
  );

  // Rename figures -> images moves implicit attachments too
  const store2 = {
    current: {
      notes: [{id: 'r-main', kind: 'render', title: 'main.tex', source: '\\includegraphics{attachments/a.png}'}],
      settings: {},
    },
  };
  createRenderFolder(store2, 'figures');
  renameRenderFolder(store2, 'figures', 'images');
  const renamedTree = buildRenderFileTree({
    notes: store2.current.notes,
    attachments: ['attachments/a.png'],
    treeState: store2.current.settings.renderFileTree,
  });
  assert.equal(renamedTree.root.folders.some(f => f.path === 'figures'), false);
  assert.deepEqual(renamedTree.root.folders.find(f => f.path === 'images')?.files.map(f => f.name), ['a.png']);
});

// ============================================================================
// 4.3a: Root \input{section} detection, comments, quotes & folder preference
// ============================================================================

test('4.3a: resolveRenderRootNote matches root \\input{section}, ignores comments, avoids partial stems, and prefers matching folders', () => {
  const docUnrelated = {
    id: 'doc-first',
    kind: 'render',
    title: 'draft.tex',
    source: '\\documentclass{article}\n\\begin{document}\n% \\input{section}\n\\input{mysection}\n\\end{document}\n',
  };
  const docRootIncluder = {
    id: 'doc-root',
    kind: 'render',
    title: 'report.tex',
    source: '\\documentclass{article}\n\\begin{document}\n\\input{section}\n\\end{document}\n',
  };
  const rootSection = {
    id: 'sub-root',
    kind: 'render',
    title: 'section.tex',
    source: '\\section{Root Section}\nBody.\n',
  };

  const store = {current: {notes: [docUnrelated, docRootIncluder, rootSection], settings: {}}};
  assert.equal(resolveRenderRootNote(store, rootSection)?.id, 'doc-root', 'matches bare root \\input{section}');

  // Quoted, ./ prefixed, .tex extension, and \include variants
  for (const directive of [
    '\\input{section.tex}',
    '\\input{./section}',
    '\\input{"section"}',
    '\\include{section}',
    '100\\% done \\input{section}',
  ]) {
    docRootIncluder.source = `\\documentclass{article}\n\\begin{document}\n${directive}\n\\end{document}\n`;
    assert.equal(resolveRenderRootNote(store, rootSection)?.id, 'doc-root', `failed for: ${directive}`);
  }

  // Escaped newline followed by comment \\% must still be treated as a comment
  docUnrelated.source = '\\documentclass{article}\n\\begin{document}\nLine\\\\ % \\input{section}\n\\end{document}\n';
  docRootIncluder.source = '\\documentclass{article}\n\\begin{document}\n\\input{section}\n\\end{document}\n';
  assert.equal(resolveRenderRootNote(store, rootSection)?.id, 'doc-root');

  // Same stem in two folders: prefer exact folder includer
  const docIntro = {
    id: 'doc-intro',
    kind: 'render',
    title: 'paperA.tex',
    source: '\\documentclass{article}\n\\begin{document}\n\\input{1. Introduction/notes}\n\\end{document}\n',
  };
  const docMethod = {
    id: 'doc-method',
    kind: 'render',
    title: 'paperB.tex',
    source: '\\documentclass{article}\n\\begin{document}\n\\input{2. Methodology/notes}\n\\end{document}\n',
  };
  const docRootNotes = {
    id: 'doc-root-notes',
    kind: 'render',
    title: 'paperC.tex',
    source: '\\documentclass{article}\n\\begin{document}\n\\input{notes}\n\\end{document}\n',
  };
  const introNotes = {id: 'n-intro', kind: 'render', title: 'notes.tex', renderFolder: '1. Introduction', source: 'Intro.'};
  const methodNotes = {id: 'n-method', kind: 'render', title: 'notes.tex', renderFolder: '2. Methodology', source: 'Method.'};
  const rootNotes = {id: 'n-root', kind: 'render', title: 'notes.tex', source: 'Root.'};
  const multiStore = {current: {notes: [docIntro, docMethod, docRootNotes, introNotes, methodNotes, rootNotes], settings: {}}};

  assert.equal(resolveRenderRootNote(multiStore, introNotes)?.id, 'doc-intro');
  assert.equal(resolveRenderRootNote(multiStore, methodNotes)?.id, 'doc-method');
  assert.equal(resolveRenderRootNote(multiStore, rootNotes)?.id, 'doc-root-notes');
});

// ============================================================================
// 4.3b: .pdf attachment hints & tracked Render-tree managed PDFs
// ============================================================================

test('4.3b: resolveRenderAttachmentHints strips .pdf, ignores comments, and buildRenderFileTree tracks uploaded PDFs only', () => {
  const known = ['attachments/fig.png', 'attachments/embed-pdf123.pdf', 'attachments/plot.pdf'];

  assert.deepEqual(
    resolveRenderAttachmentHints('\\includegraphics[width=0.5\\linewidth]{figures/embed-pdf123}', known),
    ['attachments/embed-pdf123.pdf']
  );
  assert.deepEqual(
    resolveRenderAttachmentHints('\\includegraphics*{"attachments/embed-pdf123"}', known),
    ['attachments/embed-pdf123.pdf']
  );
  assert.deepEqual(
    resolveRenderAttachmentHints('\\includegraphics{plot}\n% \\includegraphics{fig}', known),
    ['attachments/plot.pdf']
  );

  // Tracked managed PDF appears in tree with friendly name; unrelated vault PDF does not; deleted PDF is skipped
  const store = {
    current: {
      notes: [
        {id: 'r-main', kind: 'render', title: 'main.tex', source: '\\documentclass{article}\\begin{document}Hi\\end{document}'},
        {id: 'pdf-tracked', kind: 'pdf', title: 'Vector Diagram', source: '', pdfDocument: {fileName: 'vector-diagram.pdf'}},
        {id: 'pdf-unrelated', kind: 'pdf', title: 'Unrelated Textbook', source: '', pdfDocument: {fileName: 'textbook.pdf'}},
      ],
      settings: {},
    },
  };
  assignFileToRenderFolder(store, 'attachment:attachments/embed-pdf-tracked.pdf', 'figures');
  assignFileToRenderFolder(store, 'attachment:attachments/embed-pdf-deleted.pdf', 'figures');

  const managed = renderTreeManagedPDFs(store);
  assert.deepEqual(managed, [{path: 'attachments/embed-pdf-tracked.pdf', documentId: 'pdf-tracked', name: 'vector-diagram.pdf'}]);

  const tree = buildRenderFileTree({
    notes: store.current.notes,
    attachments: [],
    treeState: store.current.settings.renderFileTree,
  });
  const figures = tree.root.folders.find(f => f.path === 'figures');
  assert.deepEqual(figures?.files.map(f => ({name: f.name, ext: f.ext, path: f.path})), [
    {name: 'vector-diagram.pdf', ext: 'pdf', path: 'attachments/embed-pdf-tracked.pdf'},
  ]);

  // Moving managed PDF to root '/' keeps it tracked and moves it to root
  assignFileToRenderFolder(store, 'attachment:attachments/embed-pdf-tracked.pdf', '');
  const rootTree = buildRenderFileTree({
    notes: store.current.notes,
    attachments: [],
    treeState: store.current.settings.renderFileTree,
  });
  assert.equal(rootTree.root.files.some(f => f.path === 'attachments/embed-pdf-tracked.pdf' && f.ext === 'pdf'), true);
  assert.equal(renderTreeManagedPDFs(store).length, 1);
});

// ============================================================================
// 4.2 & 4.3b Live WASM PDFLaTeX: spaced \input, spaced \include & PDF figures
// ============================================================================

class NodeTeXWorker {
  constructor(url) {
    this.thread = new Worker(
      `const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,
      {eval: true, workerData: fileURLToPath(url)}
    );
    this.thread.on('message', data => this.onmessage?.({data}));
    this.thread.on('error', e => this.onerror?.({message: e.message}));
  }
  postMessage(data, transfer) { this.thread.postMessage(data, transfer); }
  terminate() { this.thread.terminate(); }
}

test('4.2 & 4.3b: live WASM PDFLaTeX compiles spaced \\input, spaced \\include, and extensionless managed .pdf \\includegraphics', async () => {
  // Confirm worker and patch-offline-worker.py stay in sync on spaced \include dir creation
  const workerSrc = fs.readFileSync(path.join(ASSETS, 'tex/swiftlatexpdftex.js'), 'utf8');
  const patchSrc = fs.readFileSync(path.join(ROOT, 'tools/patch-offline-worker.py'), 'utf8');
  assert.ok(workerSrc.includes("matchedPath.startsWith('texmf/axiom-render/')"), 'worker supports spaced \\include dir creation');
  assert.ok(patchSrc.includes("matchedPath.startsWith('texmf/axiom-render/')"), 'patch-offline-worker.py stays synchronized');

  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  globalThis.Worker = NodeTeXWorker;
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') throw new Error('Network disabled in test');
    return new Response(await fs.promises.readFile(fileURLToPath(parsed)), {status: 200});
  };
  const engine = new AxiomTeXEngine({timeoutMs: 20000});
  try {
    // 1. Produce a real 1-page PDF binary to embed as a vector PDF figure
    const figRes = await engine.compile(
      '\\documentclass{article}\n\\pagestyle{empty}\n\\begin{document}\nVector figure $x^2+y^2=1$.\n\\end{document}\n'
    );
    assert.equal(figRes.status, 0, `Figure PDF generation failed:\n${figRes.log}`);
    const figurePdfBytes = new Uint8Array(figRes.pdf);

    // 2. Compile Render multi-file project using spaced \input, spaced \include, same-basename disambiguation, and .pdf figure
    const notes = [
      {id: 'main', kind: 'render', title: 'main.tex', source: ''},
      {id: 's1', kind: 'render', title: 'overview.tex', renderFolder: '1. Introduction', source: '\\section{Overview}\nSpaced include works.\n'},
      {id: 's2', kind: 'render', title: '2.1.method.tex', renderFolder: '2. Methodology', source: '\\section{Method}\nMethod body.\n'},
      {id: 's3', kind: 'render', title: 'notes.tex', renderFolder: '1. Introduction', source: '\\paragraph{Intro notes} Alpha.\n'},
      {id: 's4', kind: 'render', title: 'notes.tex', renderFolder: '2. Methodology', source: '\\paragraph{Method notes} Beta.\n'},
    ];
    const texResources = buildRenderTreeTexResources({current: {notes, settings: {}}}, 'main');
    const mainSource = [
      '\\documentclass{article}',
      '\\usepackage{graphicx}',
      '\\begin{document}',
      '\\include{1. Introduction/overview}',
      '\\input{2. Methodology/2.1.method}',
      '\\input{1. Introduction/notes}',
      '\\input{2. Methodology/notes}',
      '\\includegraphics[width=0.5\\linewidth]{figures/embed-fig1}',
      '\\includegraphics[width=0.5\\linewidth]{attachments/embed-fig1.pdf}',
      '\\end{document}',
    ].join('\n');

    const res = await engine.compile(mainSource, {
      texResources,
      files: {'attachments/embed-fig1.pdf': figurePdfBytes},
    });
    assert.equal(res.status, 0, `Spaced \\include + PDF figure compile failed:\n${res.log}`);
    assert.ok(res.pdf && res.pdf.length > 2000);
    assert.match(res.log, /1\._Introduction\/overview\.tex/);
    assert.match(res.log, /2\._Methodology\/2\.1\.method\.tex/);
    assert.match(res.log, /1\._Introduction\/notes\.tex/);
    assert.match(res.log, /2\._Methodology\/notes\.tex/);
    assert.match(res.log, /embed-fig1\.pdf/);
  } finally {
    engine.close();
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// 4.4: Paged PDF Preview page-1 cleanup & dispose() onPageRelease semantics
// ============================================================================

function makeMockEnv() {
  let rafId = 1;
  const win = {
    devicePixelRatio: 1,
    setTimeout,
    requestAnimationFrame(fn) {
      const id = rafId++;
      setTimeout(() => fn(Date.now()), 0);
      return id;
    },
    cancelAnimationFrame() {},
  };
  function makeEl(tag) {
    const attrs = new Map();
    const styleProps = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      dataset: {},
      children: [],
      style: {
        width: '',
        height: '',
        cssText: '',
        setProperty(k, v) { styleProps.set(k, v); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
      },
      _rect: {top: 0, bottom: 100, left: 0, right: 200},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k); },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      addEventListener() {},
      getBoundingClientRect() { return this._rect; },
      scrollIntoView() {},
      getContext() { return {}; },
    };
    return el;
  }
  const doc = {
    defaultView: win,
    fonts: {ready: Promise.resolve()},
    createElement: makeEl,
    createDocumentFragment() {
      return {
        children: [],
        append(...nodes) { this.children.push(...nodes); },
      };
    },
    getSelection() { return null; },
    addEventListener() {},
  };
  const container = makeEl('div');
  container.ownerDocument = doc;
  const scrollRoot = makeEl('div');
  scrollRoot.ownerDocument = doc;
  scrollRoot._rect = {top: 0, bottom: 100, left: 0, right: 400};
  return {doc, win, container, scrollRoot};
}

class MockTextLayer {
  constructor({textContentSource, container}) {
    this.content = textContentSource;
    this.container = container;
    this.textDivs = [];
  }
  async render() {
    this.textDivs = [{textContent: this.content.items[0].str}];
  }
  cancel() {}
}

function makeStrictPDF(name, numPages, {holdPaint} = {}) {
  const stats = {
    getPageCalls: [],
    cleanupsByProxy: new Map(),
    rendersOnCleanedProxy: 0,
    doubleCleanups: 0,
    destroyed: 0,
    gates: new Map(),
  };
  let nextProxyId = 1;
  const pdf = {
    numPages,
    async destroy() { stats.destroyed++; },
    async getPage(number) {
      stats.getPageCalls.push(number);
      const proxyId = `${name}:p${number}#${nextProxyId++}`;
      let cleaned = false;
      stats.cleanupsByProxy.set(proxyId, 0);
      return {
        proxyId,
        commonObjs: {get() { return null; }},
        cleanup() {
          const count = (stats.cleanupsByProxy.get(proxyId) || 0) + 1;
          stats.cleanupsByProxy.set(proxyId, count);
          if (cleaned) stats.doubleCleanups++;
          cleaned = true;
        },
        getViewport({scale}) { return {width: 200 * scale, height: 150 * scale}; },
        async getTextContent() {
          if (cleaned) stats.rendersOnCleanedProxy++;
          return {items: [{str: `${name} page ${number}`}], styles: {}};
        },
        render() {
          if (cleaned) stats.rendersOnCleanedProxy++;
          let gate = null;
          if (typeof holdPaint === 'function' && holdPaint(number)) {
            let resolve, reject;
            const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
            gate = {promise, resolve, reject};
            stats.gates.set(number, gate);
          }
          return {
            promise: gate?.promise || Promise.resolve(),
            cancel() { gate?.reject(Object.assign(Error('cancelled'), {name: 'RenderingCancelledException'})); },
          };
        },
      };
    },
  };
  return {pdf, stats};
}

test('4.4a: page 1 proxy is cleared when cleaned up by dimensions() (start > 1) and render(), never reused or double-cleaned', async () => {
  const {container, scrollRoot} = makeMockEnv();
  const doc1 = makeStrictPDF('doc1', 6);
  const doc2 = makeStrictPDF('doc2', 6);
  const errors = [];
  const view = createPagedPDFPreview({
    typesetter: {
      openPDF: async bytes => (bytes[0] === 1 ? doc1.pdf : doc2.pdf),
      pdfjs: {TextLayer: MockTextLayer},
    },
    container,
    scrollRoot,
    onError: err => errors.push(err),
  });

  // 1. Show doc1 at page 1, then simulate being scrolled to page 5
  assert.equal(await view.show(new Uint8Array([1]), 200, {context: {id: 1}}), true);
  // Position wrappers inside fragment-replaced container so page 5 is inside viewport [0, 100]
  const wrappers = container.children[0].children;
  wrappers.forEach((w, idx) => {
    const pageNum = idx + 1;
    w._rect = {top: (pageNum - 5) * 200, bottom: (pageNum - 5) * 200 + 150, left: 0, right: 200};
  });
  assert.equal(view.getCurrentPage(), 5);

  // 2. Replace with doc2 while scrolled to page 5 -> start === 5 (> 1), so page 1 is NOT rendered first
  assert.equal(await view.show(new Uint8Array([2]), 200, {context: {id: 2}}), true);
  // Allow background queueContext + dimensions() to run through all 6 pages
  await new Promise(resolve => setTimeout(resolve, 40));

  // Page 1's initial proxy from show() should have been cleaned up once in dimensions() and cleared
  const firstPageProxyCleanups = doc2.stats.cleanupsByProxy.get('doc2:p1#1');
  assert.equal(firstPageProxyCleanups, 1, 'initial page-1 proxy cleaned up exactly once by dimensions()');

  // 3. Now scroll back to page 1 via requestPage(1) -> must fetch a fresh page 1 proxy, NOT reuse cleaned proxy!
  assert.equal(await view.requestPage(1), true);
  assert.equal(doc2.stats.rendersOnCleanedProxy, 0, 'never rendered using a cleaned-up page proxy');
  assert.equal(doc2.stats.doubleCleanups, 0, 'never called cleanup() twice on the same proxy');
  assert.ok(doc2.stats.getPageCalls.filter(n => n === 1).length >= 2, 'fetched a fresh page-1 proxy on scroll-back');
  assert.deepEqual(errors, []);

  view.destroy();
  assert.equal(doc2.stats.doubleCleanups, 0, 'destroy() did not double-clean any proxy');
});

test('4.4b: dispose() fires onPageRelease for committed pages only, and strictly before replacement onDocument/onPage', async () => {
  const {container, scrollRoot} = makeMockEnv();
  const doc1 = makeStrictPDF('doc1', 3);
  const doc2 = makeStrictPDF('doc2', 3);
  const doc3Pending = makeStrictPDF('doc3-pending', 3, {holdPaint: n => n === 1});
  const docUncommittedRendered = makeStrictPDF('doc-uncommitted-rendered', 2);
  const trace = [];
  const view = createPagedPDFPreview({
    typesetter: {
      openPDF: async bytes => (
        bytes[0] === 1 ? doc1.pdf :
        bytes[0] === 2 ? doc2.pdf :
        bytes[0] === 99 ? docUncommittedRendered.pdf :
        doc3Pending.pdf
      ),
      pdfjs: {TextLayer: MockTextLayer},
    },
    container,
    scrollRoot,
    onDocument: ctx => trace.push(`doc:${ctx.id}`),
    onPage: page => trace.push(`page:${page.documentContext.id}:${page.pageNumber}`),
    onPageRelease: num => trace.push(`release:${num}`),
  });

  // 1. Show doc1 -> wait for initial + neighbor render
  assert.equal(await view.show(new Uint8Array([1]), 200, {context: {id: 1}}), true);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(trace.includes('doc:1'));
  assert.ok(trace.includes('page:1:1'));

  // 2. Start doc3Pending (uncommitted) and cancel it by superseding with doc2
  const supersededPromise = view.show(new Uint8Array([3]), 200, {context: {id: 3}});
  await new Promise(resolve => setTimeout(resolve, 10));
  const beforeReplaceLen = trace.length;
  assert.equal(await view.show(new Uint8Array([2]), 200, {context: {id: 2}}), true);
  assert.equal(await supersededPromise, false);
  await new Promise(resolve => setTimeout(resolve, 25));

  // Verify doc1's releases fired BEFORE doc:2 and page:2:1, and uncommitted doc3 never fired a spurious release
  const replacementTrace = trace.slice(beforeReplaceLen);
  const doc2Index = replacementTrace.indexOf('doc:2');
  const page2Index = replacementTrace.indexOf('page:2:1');
  const release1Index = replacementTrace.indexOf('release:1');
  assert.ok(release1Index >= 0, `expected release:1 in ${JSON.stringify(replacementTrace)}`);
  assert.ok(release1Index < doc2Index, `expected release:1 before doc:2: ${JSON.stringify(replacementTrace)}`);
  assert.ok(doc2Index < page2Index, `expected doc:2 before page:2:1: ${JSON.stringify(replacementTrace)}`);
  assert.equal(replacementTrace.filter(e => e === 'release:1').length, 1, 'no duplicate release from uncommitted pending job');

  // 2b. Uncommitted pending job that DOES finish render() (record.view set) then aborts before commit must NOT fire onPageRelease
  let allowCommit = true;
  const beforeUncommittedLen = trace.length;
  const abortedAfterRender = await view.show(new Uint8Array([99]), 200, {
    isCurrent: () => {
      // Allow openPDF + render() to finish (setting record.view & running cleanup), then reject right before commit
      if (docUncommittedRendered.stats.cleanupsByProxy.get('doc-uncommitted-rendered:p1#1') >= 1) allowCommit = false;
      return allowCommit;
    },
    context: {id: 99},
  });
  assert.equal(abortedAfterRender, false);
  assert.equal(docUncommittedRendered.stats.cleanupsByProxy.get('doc-uncommitted-rendered:p1#1'), 1, 'pending render actually completed before abort');
  assert.equal(trace.slice(beforeUncommittedLen).filter(e => e.startsWith('release:')).length, 0, 'aborted pending show never releases displayed pages');

  // 3. cancel() releases every currently rendered page of doc2 and clears getPages()
  const renderedBeforeCancel = view.getPages().map(p => p.pageNumber).sort((a, b) => a - b);
  assert.ok(renderedBeforeCancel.length > 0);
  const beforeCancelLen = trace.length;
  view.cancel();
  assert.deepEqual(view.getPages(), []);
  const cancelReleases = trace.slice(beforeCancelLen).filter(e => e.startsWith('release:')).map(e => Number(e.slice(8))).sort((a, b) => a - b);
  assert.deepEqual(cancelReleases, renderedBeforeCancel);

  // 4. destroy() after fresh show releases all committed pages cleanly
  const doc4 = makeStrictPDF('doc4', 2);
  const trace2 = [];
  const view2 = createPagedPDFPreview({
    typesetter: {openPDF: async () => doc4.pdf, pdfjs: {TextLayer: MockTextLayer}},
    container,
    scrollRoot,
    onDocument: ctx => trace2.push(`doc:${ctx.id}`),
    onPage: page => trace2.push(`page:${page.documentContext.id}:${page.pageNumber}`),
    onPageRelease: num => trace2.push(`release:${num}`),
  });
  assert.equal(await view2.show(new Uint8Array([4]), 200, {context: {id: 4}}), true);
  await new Promise(resolve => setTimeout(resolve, 20));
  const pagesBeforeDestroy = view2.getPages().map(p => p.pageNumber).sort((a, b) => a - b);
  const beforeDestroyLen = trace2.length;
  view2.destroy();
  const destroyReleases = trace2.slice(beforeDestroyLen).filter(e => e.startsWith('release:')).map(e => Number(e.slice(8))).sort((a, b) => a - b);
  assert.deepEqual(destroyReleases, pagesBeforeDestroy);
});
