import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {createLocalImageViewer} from '../app/src/main/assets/local-image-viewer.mjs';
import {createToolbarPopover} from '../app/src/main/assets/toolbar-hover-menus.mjs';
import {createTexyonLivePreview, computeRasterScale} from '../app/src/main/assets/texyon-live-preview.mjs';
import {BusyTexEngineAdapter} from '../app/src/main/assets/tex/busytex-engine.mjs';
import {TexyonEngineAdapter} from '../app/src/main/assets/tex/texyon-engine.mjs';
import {getSharedBundle} from '../app/src/main/assets/tex/engine-pool.mjs';
import {compilerError} from '../app/src/main/assets/tex-error.mjs';
import {sanitizePreambleForPdflatexFragments} from '../app/src/main/assets/compiler-config.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (...segments) => fs.readFileSync(path.join(ROOT, ...segments), 'utf8');

const {TexEngineManager} = require('../desktop/tex-engines.cjs');
const {VaultStore} = require('../desktop/vault-store.cjs');
const {readMarkdownSelection} = require('../desktop/markdown-import.cjs');

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=',
  'base64',
);

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

function makeFakeBitmap(tag, w = 840, h = 1190) {
  return {
    tag,
    width: w,
    height: h,
    closed: false,
    close() { this.closed = true; },
  };
}

function createPageViewport(wBp, hBp, scale = 1) {
  return {
    scale,
    width: wBp * scale,
    height: hBp * scale,
    viewBox: [0, 0, wBp, hBp],
    convertToViewportPoint: (x, y) => [x * scale, (hBp - y) * scale],
    convertToPdfPoint: (vx, vy) => [vx / scale, hBp - vy / scale],
  };
}

// ============================================================================
// 68.1 (Bug 8) — desktop/tex-engines.cjs ensureDataPack() downloading flag
// ============================================================================

test('68.1 (Bug 8): TexEngineManager.ensureDataPack clears downloading before ready/error/cancel callbacks & status and recovers from _ensureSafeDir failures', async t => {
  const payload = Buffer.from('verified-texlive-2026-data-pack-bytes-for-v68-test');
  const sha512 = crypto.createHash('sha512').update(payload).digest('hex');
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  const packSpec = {
    id: 'test-pack',
    fileName: 'texlive-recommended.data',
    url: 'https://github.com/TeXlyre/texlyre-busytex-build/releases/download/test/texlive-recommended.data',
    bytes: payload.length,
    sha512,
    sha256,
  };

  const makeStream = chunks => new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });

  // A. Success path: downloading must be false inside onProgress('ready') and returned status
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v68-bug8a-'));
  t.after(() => fs.rmSync(dirA, {recursive: true, force: true}));
  const mgrA = new TexEngineManager({
    root: dirA,
    dataPack: packSpec,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: packSpec.url,
      headers: new Headers({'content-length': String(payload.length)}),
      body: makeStream([payload]),
    }),
  });
  let downloadingAtReadyCallback = null;
  const resA = await mgrA.ensureDataPack({
    onProgress: ev => {
      if (ev.phase === 'ready') downloadingAtReadyCallback = Boolean(mgrA._activeDownload);
    },
  });
  assert.equal(resA.ok, true);
  assert.equal(resA.downloaded, true);
  assert.equal(resA.downloading, false, 'Returned status on success must have downloading === false');
  assert.equal(downloadingAtReadyCallback, false, '_activeDownload must be cleared BEFORE onProgress({ phase: "ready" })');
  assert.equal(resA.dataPack.ready, true);

  // B. Error path (HTTP 500): downloading must be false on error and allow immediate retry
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v68-bug8b-'));
  t.after(() => fs.rmSync(dirB, {recursive: true, force: true}));
  let attemptB = 0;
  const mgrB = new TexEngineManager({
    root: dirB,
    dataPack: packSpec,
    fetchImpl: async () => {
      attemptB++;
      if (attemptB === 1) return {ok: false, status: 500, url: packSpec.url, headers: new Headers(), body: null};
      return {
        ok: true,
        status: 200,
        url: packSpec.url,
        headers: new Headers({'content-length': String(payload.length)}),
        body: makeStream([payload]),
      };
    },
  });
  let downloadingAtErrorCallback = null;
  const errResB = await mgrB.ensureDataPack({
    onProgress: ev => {
      if (ev.phase === 'error') downloadingAtErrorCallback = Boolean(mgrB._activeDownload);
    },
  });
  assert.equal(errResB.ok, false);
  assert.equal(errResB.cancelled, false);
  assert.equal(errResB.downloading, false, 'Returned status on HTTP error must have downloading === false');
  assert.equal(downloadingAtErrorCallback, false, '_activeDownload must be cleared BEFORE onProgress({ phase: "error" })');
  const retryResB = await mgrB.ensureDataPack();
  assert.equal(retryResB.ok, true);
  assert.equal(retryResB.downloading, false);

  // C. Cancellation path: downloading must be false and temp files cleaned up
  const dirC = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v68-bug8c-'));
  t.after(() => fs.rmSync(dirC, {recursive: true, force: true}));
  const chunkGate = deferred();
  const mgrC = new TexEngineManager({
    root: dirC,
    dataPack: packSpec,
    fetchImpl: async (_url, {signal}) => ({
      ok: true,
      status: 200,
      url: packSpec.url,
      headers: new Headers({'content-length': String(payload.length)}),
      body: new ReadableStream({
        async pull(controller) {
          controller.enqueue(payload.subarray(0, 8));
          await Promise.race([
            chunkGate.promise,
            new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), {once: true})),
          ]);
        },
      }),
    }),
  });
  let downloadingAtCancelCallback = null;
  const cancelPromise = mgrC.ensureDataPack({
    onProgress: ev => {
      if (ev.phase === 'downloading') mgrC.cancelDownload();
      if (ev.phase === 'error') downloadingAtCancelCallback = Boolean(mgrC._activeDownload);
    },
  });
  const cancelRes = await cancelPromise;
  chunkGate.resolve();
  assert.equal(cancelRes.ok, false);
  assert.equal(cancelRes.cancelled, true);
  assert.equal(cancelRes.downloading, false, 'Returned status on cancel must have downloading === false');
  assert.equal(downloadingAtCancelCallback, false);
  const leftoverTemps = fs.readdirSync(mgrC.busytexDir).filter(f => f.startsWith('.tmp-'));
  assert.deepEqual(leftoverTemps, [], 'Cancelled download must remove temporary .tmp-*.data file');

  // D. Pre-fetch _ensureSafeDir failure must never reject or leak _activeDownload
  const dirD = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v68-bug8d-'));
  t.after(() => fs.rmSync(dirD, {recursive: true, force: true}));
  const mgrD = new TexEngineManager({
    root: dirD,
    dataPack: packSpec,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      url: packSpec.url,
      headers: new Headers({'content-length': String(payload.length)}),
      body: makeStream([payload]),
    }),
  });
  const origSafeDir = mgrD._ensureSafeDir.bind(mgrD);
  let failOnce = true;
  mgrD._ensureSafeDir = async target => {
    if (failOnce) {
      failOnce = false;
      throw new Error('Simulated symlink dir check failure');
    }
    return origSafeDir(target);
  };
  const safeDirRes = await mgrD.ensureDataPack();
  assert.equal(safeDirRes.ok, false);
  assert.equal(safeDirRes.downloading, false, 'Pre-fetch _ensureSafeDir error must clear _activeDownload');
  assert.match(safeDirRes.error, /Simulated symlink dir check failure/);
  const afterSafeDirRetry = await mgrD.ensureDataPack();
  assert.equal(afterSafeDirRetry.ok, true);
  assert.equal(afterSafeDirRetry.downloading, false);
});

// ============================================================================
// 68.2 (Bug 9) — desktop/vault-store.cjs preamble undefined <-> '' rewrite
// ============================================================================

test('68.2 (Bug 9): VaultStore.save rewrites managed disk .tex and embedding hosts when note.preamble toggles between undefined and ""', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v68-bug9-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  const vaultDir = path.join(base, 'Vault');
  fs.mkdirSync(vaultDir);
  const store = new VaultStore({userData: path.join(base, 'profile')});
  const opened = store.openFolder(vaultDir);
  const token = opened.vault.token;
  const vaultMacro = '\\newcommand{\\VaultInheritedMacro}{\\mathbb{V}}';

  const makePayload = targetPreamble => {
    const target = {id: 'n-target', title: 'Target', source: 'Target body $\\VaultInheritedMacro$.', updatedAt: '2026-12-06T00:00:00.000Z'};
    if (targetPreamble !== undefined) target.preamble = targetPreamble;
    const host = {id: 'n-host', title: 'Host', source: 'Embed:\n![[Target]]', preamble: '', updatedAt: '2026-12-06T00:00:00.000Z'};
    return JSON.stringify({
      schemaVersion: 1,
      activeId: 'n-target',
      settings: {fontSize: 21, preamble: vaultMacro},
      notes: [target, host],
    });
  };

  // 1. Save with target.preamble === undefined (inherits vaultMacro)
  assert.equal(store.save(makePayload(undefined), token), true, store.info().lastError);
  const state1 = JSON.parse(fs.readFileSync(path.join(vaultDir, '.axiom', 'state.json'), 'utf8'));
  const targetTexPath = path.join(vaultDir, state1.files['n-target'].path);
  const hostTexPath = path.join(vaultDir, state1.files['n-host'].path);
  assert.match(fs.readFileSync(targetTexPath, 'utf8'), /VaultInheritedMacro/, 'Inherited note must include vault preamble');

  // 2. Toggle undefined -> '' (explicit empty override, same source/title)
  assert.equal(store.save(makePayload(''), token), true, store.info().lastError);
  assert.doesNotMatch(
    fs.readFileSync(targetTexPath, 'utf8'),
    /\\newcommand\{\\VaultInheritedMacro\}/,
    'Toggling preamble undefined -> "" must rewrite managed disk .tex without vault preamble',
  );
  assert.doesNotMatch(
    fs.readFileSync(hostTexPath, 'utf8'),
    /\\newcommand\{\\VaultInheritedMacro\}/,
    'Embedding host disk .tex must also refresh when embedded target toggles preamble undefined -> ""',
  );

  // 3. Toggle '' -> undefined (inherit vault preamble again)
  assert.equal(store.save(makePayload(undefined), token), true, store.info().lastError);
  assert.match(
    fs.readFileSync(targetTexPath, 'utf8'),
    /\\newcommand\{\\VaultInheritedMacro\}/,
    'Toggling preamble "" -> undefined must rewrite managed disk .tex restoring vault preamble',
  );
});

// ============================================================================
// 68.3 (Bug 10) — desktop/markdown-import.cjs ancestor junction / symlink root
// ============================================================================

test('68.3 (Bug 10): readMarkdownSelection imports selected .md files through an ancestor junction/symlink while still blocking symlinks inside the root', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'axioma-v68-bug10-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));

  const realRoot = path.join(base, 'RealSource');
  const linkRoot = path.join(base, 'LinkedSource');
  const outsideDir = path.join(base, 'OutsideSecrets');
  fs.mkdirSync(path.join(realRoot, 'A'), {recursive: true});
  fs.mkdirSync(path.join(realRoot, 'B'), {recursive: true});
  fs.mkdirSync(path.join(realRoot, 'assets'), {recursive: true});
  fs.mkdirSync(outsideDir, {recursive: true});

  fs.writeFileSync(path.join(realRoot, 'A', 'One.md'), 'Hello ![Plot](../assets/plot.png)\n');
  fs.writeFileSync(path.join(realRoot, 'B', 'Two.md'), 'Second note.\n');
  fs.writeFileSync(path.join(realRoot, 'assets', 'plot.png'), TINY_PNG);
  fs.writeFileSync(path.join(outsideDir, 'Secret.md'), 'Do not read me.\n');

  // Directory junction works on Windows without elevation; symlink works on POSIX.
  fs.symlinkSync(realRoot, linkRoot, process.platform === 'win32' ? 'junction' : 'dir');

  // 1. Multi-file selection through the ancestor junction succeeds with adjacent relative image
  const multi = readMarkdownSelection({
    files: [path.join(linkRoot, 'A', 'One.md'), path.join(linkRoot, 'B', 'Two.md')],
  });
  assert.equal(multi.ok, true);
  assert.deepEqual(multi.files.map(f => f.path), ['A/One.md', 'B/Two.md']);
  assert.deepEqual(multi.attachments.map(a => a.path), ['assets/plot.png']);
  assert.deepEqual(multi.warnings, []);

  // 2. Single-file selection through the ancestor junction also succeeds
  const single = readMarkdownSelection({files: [path.join(linkRoot, 'B', 'Two.md')]});
  assert.equal(single.ok, true);
  assert.deepEqual(single.files.map(f => f.path), ['Two.md']);

  // 3. Security invariant: a junction/symlink subfolder INSIDE the root must STILL be blocked!
  fs.symlinkSync(outsideDir, path.join(realRoot, 'sub-link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(
    () => readMarkdownSelection({
      files: [path.join(linkRoot, 'A', 'One.md'), path.join(linkRoot, 'sub-link', 'Secret.md')],
    }),
    /Links to other files or folders are not imported/,
  );
});

// ============================================================================
// 68.4 (Bug 11) — local-image-viewer.mjs concurrent open() race
// ============================================================================

test('68.4 (Bug 11): createLocalImageViewer isolates concurrent open() blob URLs and suppresses stale errors without revoking the newer image', async () => {
  const createdImgs = [];
  const makeEl = tag => {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      parentNode: null,
      style: {
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
      },
      dataset: {},
      textContent: '',
      hidden: false,
      disabled: false,
      title: '',
      scrollLeft: 0,
      scrollTop: 0,
      clientWidth: 800,
      clientHeight: 600,
      classList: {
        add(...xs) { for (const x of xs) classes.add(x); },
        remove(...xs) { for (const x of xs) classes.delete(x); },
        toggle(x, force) { if (force === undefined ? !classes.has(x) : force) classes.add(x); else classes.delete(x); },
        contains(x) { return classes.has(x); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); if (k === 'src') el.src = ''; },
      append(...nodes) {
        for (const n of nodes) {
          if (n && typeof n === 'object') {
            n.parentNode = el;
            el.children.push(n);
          }
        }
      },
      replaceChildren(...nodes) {
        for (const c of el.children) c.parentNode = null;
        el.children = [];
        el.append(...nodes);
      },
      remove() {
        if (!el.parentNode) return;
        el.parentNode.children = el.parentNode.children.filter(c => c !== el);
        el.parentNode = null;
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return {left: 0, top: 0, width: 800, height: 600}; },
    };
    if (el.tagName === 'IMG') {
      el.complete = false;
      el.naturalWidth = 0;
      el.naturalHeight = 0;
      el.onload = null;
      el.onerror = null;
      createdImgs.push(el);
    }
    return el;
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevCreateObj = URL.createObjectURL;
  const prevRevokeObj = URL.revokeObjectURL;

  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 0;

  try {
    const fakeDoc = {createElement: makeEl};
    globalThis.document = fakeDoc;
    globalThis.window = {addEventListener() {}, removeEventListener() {}, devicePixelRatio: 1};
    URL.createObjectURL = () => {
      const u = `blob:axioma-v68-${++urlSeq}`;
      createdUrls.push(u);
      return u;
    };
    URL.revokeObjectURL = u => { revokedUrls.push(u); };

    const host = makeEl('div');
    const errors = [];
    const opened = [];
    const viewer = createLocalImageViewer({
      root: host,
      onError: msg => errors.push(msg),
      onImage: info => opened.push(info),
    });

    // 1. Start slow Image A (will stall awaiting onload/onerror)
    const openA = viewer.open({name: 'slow-bad.png', bytes: new Uint8Array(TINY_PNG)});
    assert.equal(createdImgs.length, 1);
    const imgA = createdImgs[0];
    const urlA = createdUrls[0];
    assert.ok(urlA);

    // 2. Start fast Image B BEFORE Image A finishes!
    const openB = viewer.open({name: 'fast-good.png', bytes: new Uint8Array(TINY_PNG)});
    assert.equal(createdImgs.length, 2);
    const imgB = createdImgs[1];
    const urlB = createdUrls[1];
    assert.notEqual(urlB, urlA);
    assert.ok(revokedUrls.includes(urlA), 'closeImage() for Image B should revoke superseded urlA');

    // Resolve Image B cleanly
    imgB.complete = true;
    imgB.naturalWidth = 64;
    imgB.naturalHeight = 48;
    imgB.onload();
    assert.equal(await openB, true);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].name, 'fast-good.png');

    // 3. Now fire Image A's late error -> must NOT revoke urlB, must NOT fire onError, must keep Image B!
    imgA.onerror();
    assert.equal(await openA, false);
    assert.equal(revokedUrls.includes(urlB), false, 'Stale Image A error must NEVER revoke live Image B blob URL');
    assert.deepEqual(errors, [], 'Stale Image A error must NEVER trigger onError');
    assert.equal(viewer.getName(), 'fast-good.png');

    // 4. Synchronous pre-closeImage validation error still reports onError without wiping Image B
    assert.equal(await viewer.open({name: 'empty.png', bytes: new Uint8Array(0)}), false);
    assert.equal(errors.length, 1);
    assert.equal(viewer.getName(), 'fast-good.png');

    viewer.destroy();
    assert.ok(revokedUrls.includes(urlB), 'destroy() must still revoke Image B blob URL cleanly');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    URL.createObjectURL = prevCreateObj;
    URL.revokeObjectURL = prevRevokeObj;
  }
});

// ============================================================================
// 68.5 (Bug 12) — app.mjs Missing TeX Live 2026 pack download card persistence
// ============================================================================

test('68.5 (Bug 12): app.mjs tags missing data-pack card and syncManualCompileUI preserves it when Auto compile is OFF', () => {
  const appSrc = read('app', 'src', 'main', 'assets', 'app.mjs');

  assert.match(
    appSrc,
    /function renderMissingDataPackEmptyPreview\(compiler\)\{[\s\S]*?card\.dataset\.missingDataPack=compiler;/,
    'renderMissingDataPackEmptyPreview must tag card with data-missing-data-pack',
  );
  assert.match(
    appSrc,
    /function syncManualCompileUI\(\)\{[\s\S]*?const missingPackCard=\$\('pdf-preview'\)\?\.querySelector\('\[data-missing-data-pack\]'\);[\s\S]*?if\(missingPackCard&&COMPILERS\[curCompiler\]\?\.requiresDataPack&&!packInstalled\)\{[\s\S]*?if\(missingPackCard\.dataset\.missingDataPack!==curCompiler\)renderMissingDataPackEmptyPreview\(curCompiler\);[\s\S]*?\}else renderManualEmptyPreview\(\);/,
    'syncManualCompileUI must preserve the missing-pack download card while active compiler requires uninstalled pack and refresh it on XeLaTeX <-> LuaLaTeX switch',
  );
  assert.match(
    appSrc,
    /function refreshCompilerAssetStatus\(\)\{[\s\S]*?if\(Boolean\(res\.dataPack\?\.ready\|\|res\.engines\?\.xelatex\?\.ready\)&&\$\('pdf-preview'\)\?\.querySelector\('\[data-missing-data-pack\]'\)\)syncManualCompileUI\(\);/,
    'refreshCompilerAssetStatus must clear stale missing-pack cards once pack installation completes',
  );
});

// ============================================================================
// 68.6 (Bug 13) — app.mjs "Go to preamble line N" popover & focus
// ============================================================================

test('68.6 (Bug 13): Go to preamble line N pins LaTeX popover synchronously before focusing #source-preamble with finite lineHeight fallback', () => {
  // 1. Runtime check: createToolbarPopover.open({ pin: true }) synchronously unhides panel so focus() works immediately
  const attrs = new Map();
  const makeNode = tag => ({
    tagName: tag.toUpperCase(),
    id: '',
    hidden: false,
    disabled: false,
    dataset: {},
    style: {},
    classList: {add() {}, remove() {}},
    ownerDocument: null,
    setAttribute(k, v) { attrs.set(`${tag}:${k}`, String(v)); },
    getAttribute(k) { return attrs.get(`${tag}:${k}`) ?? null; },
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() { return {left: 20, top: 10, right: 120, bottom: 40, width: 100, height: 30}; },
    contains() { return false; },
  });
  const doc = {defaultView: {innerWidth: 1200, innerHeight: 800}, addEventListener() {}, removeEventListener() {}};
  const root = makeNode('div');
  const trigger = makeNode('button');
  const panel = makeNode('div');
  root.ownerDocument = trigger.ownerDocument = panel.ownerDocument = doc;
  const pop = createToolbarPopover({trigger, panel, root});
  assert.equal(panel.hidden, true);
  assert.equal(pop.open({pin: true}), true);
  assert.equal(panel.hidden, false, 'open({ pin: true }) must synchronously unhide the popover panel');
  assert.equal(panel.dataset.popoverOpen, 'true');
  pop.destroy();

  // 2. app.mjs error-go-line preamble branch unhides/opens #packages-panel, pins LaTeX popover synchronously, and guards NaN lineHeight
  const appSrc = read('app', 'src', 'main', 'assets', 'app.mjs');
  const goLineIdx = appSrc.indexOf("$('error-go-line').onclick=()=>{");
  assert.ok(goLineIdx > 0);
  const block = appSrc.slice(goLineIdx, goLineIdx + 2200);
  assert.match(block, /const curNote=activeNote\(\);\s*if\(!curNote\|\|target\.source!==curNote\.source/);
  const openPanelAt = block.indexOf('packagesPanel.open=true;');
  const openPopAt = block.indexOf('openLatexPopover({pin:true});');
  const focusAt = block.indexOf('el.focus();');
  assert.ok(openPanelAt > 0 && openPopAt > openPanelAt && focusAt > openPopAt, 'Must open packagesPanel and pin LaTeX popover BEFORE el.focus()');
  assert.match(block, /parseFloat\(computed\?\.lineHeight\|\|''\)\|\|\(parseFloat\(computed\?\.fontSize\|\|''\)\*1\.4\)\|\|20/);
});

// ============================================================================
// 68.7 (Bug 14) — app.mjs export-pdf resourceInvalidationEpoch freshness check
// ============================================================================

test('68.7 (Bug 14): export-pdf freshness check includes latestPDFAssetsEpoch === resourceInvalidationEpoch and null-safe activeNote()', () => {
  const appSrc = read('app', 'src', 'main', 'assets', 'app.mjs');
  const exportIdx = appSrc.indexOf("$('export-pdf').onclick=async()=>{");
  assert.ok(exportIdx > 0);
  const block = appSrc.slice(exportIdx, exportIdx + 1200);
  assert.match(block, /const n=activeNote\(\),token=store\.info\.token;\s*if\(!n\)return;/);
  assert.match(
    block,
    /const current=\(\)=>!destroyed&&token===store\.info\.token&&activeNote\(\)\?\.id===n\.id&&latestPDF&&latestPDFSource===n\.source[\s\S]*?&&latestPDFAssetsEpoch===resourceInvalidationEpoch;/,
    'export-pdf current() must reject stale PDFs after resourceInvalidationEpoch bumps',
  );
});

// ============================================================================
// 68.8 (Bug 15) — workspace.mjs findNoteById stale cache immunity
// ============================================================================

test('68.8 (Bug 15): workspace.mjs findNoteById verifies live array slots and invalidates on store.subscribe & history restore', () => {
  const wsSrc = read('app', 'src', 'main', 'assets', 'workspace.mjs');
  assert.match(wsSrc, /function invalidateNoteLookupCache\(\)\{cachedNotesRef=null;cachedNotesLen=-1;cachedNoteIndex\.clear\(\);\}/);
  assert.match(wsSrc, /store\.subscribe\(invalidateNoteLookupCache\);/);
  assert.match(wsSrc, /else store\.current\.notes\[at\]=plan\.note;invalidateNoteLookupCache\(\);/);

  // Extract and execute the exact findNoteById + invalidateNoteLookupCache logic in a clean VM context
  const start = wsSrc.indexOf('let cachedNotesRef=null');
  const end = wsSrc.indexOf('function getVaultSelectItems');
  assert.ok(start > 0 && end > start);
  const snippet = wsSrc.slice(start, end);
  const store = {current: {notes: [{id: 'n1', title: 'Original', source: 'v1'}]}};
  const ctx = vm.createContext({store, WeakMap, Map, String, noteSearchKeyCache: new WeakMap()});
  vm.runInContext(snippet + '\nthis.findNoteById = findNoteById; this.invalidateNoteLookupCache = invalidateNoteLookupCache;', ctx);

  // Warm cache on n1
  assert.equal(ctx.findNoteById('n1').source, 'v1');

  // 1. Version History in-place replacement (same array ref, same length!)
  const restored = {id: 'n1', title: 'Restored', source: 'v0-recovered'};
  store.current.notes[0] = restored;
  assert.equal(ctx.findNoteById('n1'), restored, 'In-place replacement must immediately return the new note object');

  // 2. 1-note deletion splice + push scratch note (same array ref, same length!)
  const scratch = {id: 'n2', title: 'Untitled note', source: ''};
  store.current.notes.splice(0, 1);
  store.current.notes.push(scratch);
  assert.equal(ctx.findNoteById('n1'), null, 'Deleted sole note must return null even with same array ref & length');
  assert.equal(ctx.findNoteById('n2'), scratch, 'New scratch note must be found immediately');
});

// ============================================================================
// 68.9 (Bug 16) — texyon-live-preview.mjs hydrateRecordPage race & rescale
// ============================================================================

test('68.9 (Bug 16): texyon-live-preview keeps record.hydratePromise locked across layer.render(), honors mid-render rescale(), and recovers from getPage() failure', async () => {
  function makeElement(tag) {
    const attrs = {};
    const props = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      style: {
        width: '',
        height: '',
        background: '',
        setProperty(k, v) { props[k] = String(v); },
        getPropertyValue(k) { return props[k] || ''; },
        removeProperty(k) { delete props[k]; },
      },
      children,
      ownerDocument: null,
      parentNode: null,
      width: 0,
      height: 0,
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      removeAttribute(k) { delete attrs[k]; },
      append(...nodes) { for (const n of nodes) { n.parentNode = el; children.push(n); } },
      replaceChildren(...nodes) { for (const c of children) c.parentNode = null; children.length = 0; el.append(...nodes); },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      },
      getBoundingClientRect() { return {top: 0, bottom: 600, left: 0, right: 420, width: 420, height: 600}; },
      scrollIntoView() {},
      addEventListener() {},
      removeEventListener() {},
      getContext() { return {clearRect() {}, drawImage() {}}; },
    };
    return el;
  }

  const fakeWin = {
    devicePixelRatio: 2,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    cancelAnimationFrame: id => clearTimeout(id),
  };
  const fakeDoc = {
    defaultView: fakeWin,
    fonts: {status: 'loaded', ready: Promise.resolve()},
    createElement(tag) { const el = makeElement(tag); el.ownerDocument = fakeDoc; return el; },
  };
  const container = fakeDoc.createElement('div');
  const scrollRoot = fakeDoc.createElement('div');

  const renderGate = deferred();
  const renderStarted = deferred();
  let layerConstructions = 0;
  const updatedWidths = [];

  class SlowFakeTextLayer {
    constructor({container: c, viewport}) {
      layerConstructions++;
      this.container = c;
      this.viewport = viewport;
      this.textDivs = [fakeDoc.createElement('span')];
    }
    async render() {
      renderStarted.resolve();
      await renderGate.promise;
    }
    update({viewport}) {
      this.viewport = viewport;
      updatedWidths.push(Math.round(viewport.width));
    }
    cancel() {}
  }

  let failGetPageOnce = false;
  let getPageCalls = 0;
  const typesetter = {
    pdfjs: {TextLayer: SlowFakeTextLayer},
    async rasterTeXyoNPages(_slotKey, pages, scale) {
      return {status: 0, rasters: pages.map(index => ({index, bitmap: makeFakeBitmap('r', 840, 1190)})), scale};
    },
    async continueTeXyoNTail() { return {status: 0, done: true, rasters: []}; },
    async openPDF() {
      return {
        numPages: 1,
        async getPage() {
          getPageCalls++;
          if (failGetPageOnce) {
            failGetPageOnce = false;
            throw new Error('transient getPage error');
          }
          return {
            getViewport: ({scale}) => createPageViewport(419.53, 595.28, scale),
            async getTextContent() { return {items: [], styles: {}}; },
            async getOperatorList() { return {}; },
            commonObjs: {get() { return null; }},
            cleanup() {},
          };
        },
        async destroy() {},
      };
    },
  };

  const hydratedViews = [];
  const preview = createTexyonLivePreview({
    typesetter,
    container,
    scrollRoot,
    onPageHydrated: view => hydratedViews.push(view),
  });

  const width = 420;
  const targetScale = computeRasterScale(width, 419.53, 595.28, 2);
  preview.applyPreview({
    slotKey: 'k-bug16',
    compileToken: 1,
    pageCount: 1,
    pageSizes: [[419.53, 595.28]],
    changed: [0],
    removed: [],
    rasters: [{index: 0, bitmap: makeFakeBitmap('p0', 840, 1190), scale: targetScale}],
    scale: targetScale,
    tailPending: false,
  }, width, {noteId: 'n1'});

  // 1. Start hydration (pauses inside SlowFakeTextLayer.render())
  const hydrateP = preview.hydratePDFBytes(new Uint8Array([37, 80, 68, 70, 1]), {noteId: 'n1'});
  await renderStarted.promise;

  // 2. Overlapping requestPage(1) while layer.render() is in flight must NOT spawn a 2nd TextLayer!
  const reqP = preview.requestPage(1);
  await new Promise(r => setTimeout(r, 15));
  assert.equal(layerConstructions, 1, 'record.hydratePromise must stay locked across layer.render() to prevent duplicate hydration');

  // 3. Resize mid-render (420 -> 630), then resolve render -> final viewport must be 630 (not stale 420!)
  preview.rescale(630);
  renderGate.resolve();
  assert.equal(await hydrateP, true);
  await reqP;

  assert.equal(layerConstructions, 1);
  assert.equal(hydratedViews.length, 1);
  assert.equal(Math.round(hydratedViews[0].viewport.width), 630, 'Mid-render rescale(630) must NOT be overwritten with stale 420px viewport');
  assert.ok(updatedWidths.includes(630), 'TextLayer.update() must sync to new 630px viewport');

  // 4. getPage() rejection must clear record.hydratePromise so a subsequent requestPage() retries cleanly
  failGetPageOnce = true;
  const callsBeforeFail = getPageCalls;
  await preview.hydratePDFBytes(new Uint8Array([37, 80, 68, 70, 2]), {noteId: 'n1'});
  assert.equal(getPageCalls, callsBeforeFail + 1);
  await preview.requestPage(1);
  assert.equal(getPageCalls, callsBeforeFail + 2, 'After getPage() failure, record.hydratePromise must clear so retry succeeds');

  preview.destroy();
});

// ============================================================================
// 68.10 (Bug 17) — BusyTeX prose false positives + immediate ArrayBuffer release
// ============================================================================

test('68.10 (Bug 17): BusyTeX & TeXyoN ignore prose/comments, release bundlePromise immediately after single pre-extraction, and engine-pool copy:false avoids 50 MB clone', async () => {
  const physicsSty = '% fake physics.sty\n\\ProvidesPackage{physics}\n';
  const cancelSty = '% fake cancel.sty\n\\ProvidesPackage{cancel}\n';
  const enc = new TextEncoder();
  const pBytes = enc.encode(physicsSty);
  const cBytes = enc.encode(cancelSty);
  const combined = new Uint8Array(pBytes.length + cBytes.length);
  combined.set(pBytes, 0);
  combined.set(cBytes, pBytes.length);
  const index = {
    'physics.sty': [0, pBytes.length],
    'cancel.sty': [pBytes.length, cBytes.length],
  };

  // A. BusyTexEngineAdapter (SharedBusyTexHost)
  let busyProviderCalls = 0;
  const busy = new BusyTexEngineAdapter({
    driver: 'xelatex',
    isolated: true,
    bundleProvider: async () => {
      busyProviderCalls++;
      return {bundle: combined.buffer, index};
    },
  });
  const prose = '\\documentclass{article}\\begin{document}In physics we cancel the tensor and braket.\\end{document}';
  assert.deepEqual(await busy.host._extractBridgedAddons(prose, new Set()), []);
  assert.equal(busyProviderCalls, 0, 'Plain English prose words must NOT trigger bundleProvider');

  const commented = '% \\usepackage{physics}\n\\documentclass{article}\\begin{document}ok\\end{document}';
  assert.deepEqual(await busy.host._extractBridgedAddons(commented, new Set()), []);
  assert.equal(busyProviderCalls, 0, 'Commented \\usepackage must NOT trigger bundleProvider');

  const withPhysics = '\\documentclass{article}\\usepackage{amsmath, physics}\\begin{document}ok\\end{document}';
  const extracted1 = await busy.host._extractBridgedAddons(withPhysics, new Set());
  assert.equal(busyProviderCalls, 1);
  assert.equal(extracted1.length, 1);
  assert.equal(extracted1[0].path, 'physics.sty');
  assert.equal(extracted1[0].contents, physicsSty);
  assert.equal(busy.host.bundlePromise, null, 'SharedBusyTexHost must release bundlePromise immediately after extraction');

  // Second request for cancel.sty hits pre-extracted bridgeCache without calling bundleProvider again!
  const withCancel = '\\documentclass{article}\\RequirePackage{cancel}\\begin{document}ok\\end{document}';
  const extracted2 = await busy.host._extractBridgedAddons(withCancel, new Set());
  assert.equal(busyProviderCalls, 1, 'Pre-extracted bridgeCache must avoid a second bundleProvider() call');
  assert.equal(extracted2[0].path, 'cancel.sty');
  assert.equal(extracted2[0].contents, cancelSty);
  busy.close();

  // B. TexyonEngineAdapter
  let tyProviderCalls = 0;
  const ty = new TexyonEngineAdapter({
    bundleProvider: async () => {
      tyProviderCalls++;
      return {bundle: combined.buffer, index};
    },
  });
  assert.deepEqual(await ty._extractBridgedAddons(commented, new Set()), {});
  assert.equal(tyProviderCalls, 0);

  const tyOut1 = await ty._extractBridgedAddons(withPhysics, new Set());
  assert.equal(tyProviderCalls, 1);
  assert.equal(tyOut1['physics.sty'], physicsSty);
  assert.equal(ty.bundlePromise, null, 'TexyonEngineAdapter must release bundlePromise immediately after extraction');

  const tyOut2 = await ty._extractBridgedAddons(withCancel, new Set());
  assert.equal(tyProviderCalls, 1);
  assert.equal(tyOut2['cancel.sty'], cancelSty);
  ty.close();

  // C. engine-pool.mjs getSharedBundle({ copy: false }) shares master buffer without cloning
  const prevFetch = globalThis.fetch;
  try {
    const masterBuf = combined.buffer.slice(0);
    globalThis.fetch = async url => {
      const href = String(url);
      if (href.endsWith('tex-bundle.bin')) return {ok: true, async arrayBuffer() { return masterBuf; }};
      if (href.endsWith('tex-index.json')) return {ok: true, async json() { return index; }};
      return {ok: false, status: 404};
    };
    const uniqueBase = 'https://axioma.test/v68-bundle-test/';
    const noCopy = await getSharedBundle(uniqueBase, {copy: false});
    const withCopy = await getSharedBundle(uniqueBase, {copy: true});
    const defaultCopy = await getSharedBundle(uniqueBase);
    assert.equal(noCopy.bundle, masterBuf, 'copy:false must return the master ArrayBuffer without allocating a 50 MB clone');
    assert.notEqual(withCopy.bundle, masterBuf, 'copy:true must return a fresh transferable slice');
    assert.notEqual(defaultCopy.bundle, masterBuf, 'default getSharedBundle() must keep returning a fresh slice for transferring workers');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// ============================================================================
// 68.11 (Bug 18) — axiom-busytex-worker.js extractRawTexLog() non-TeX errors
// ============================================================================

test('68.11 (Bug 18): axiom-busytex-worker extractRawTexLog surfaces xdvipdfmx/bibtex8 fatal errors while preserving raw TeX logs for TeX failures', () => {
  const workerSrc = read('app', 'src', 'main', 'assets', 'tex', 'busytex', 'axiom-busytex-worker.js');
  const selfObj = {};
  const ctx = vm.createContext({
    self: selfObj,
    importScripts() {},
    BusytexPipeline: {},
    Object,
    Array,
    String,
    Number,
    Set,
  });
  vm.runInContext(workerSrc + '\nthis.extractRawTexLog = extractRawTexLog;', ctx);
  const {extractRawTexLog} = ctx;

  // 1. XeTeX passes (exit_code 0) -> xdvipdfmx fails (exit_code 1, stderr fatal)
  const dviFail = extractRawTexLog({
    exit_code: 1,
    logs: [
      {cmd: 'xelatex --no-pdf main.tex', exit_code: 0, log: 'This is XeTeX\nOutput written on main.xdv (1 page).', stdout: '', stderr: ''},
      {cmd: 'xdvipdfmx -o main.pdf main.xdv', exit_code: 1, log: '', stdout: '', stderr: 'xdvipdfmx:fatal: Unable to find TFM file "ec-missing".'},
    ],
  });
  assert.match(dviFail, /xdvipdfmx:fatal: Unable to find TFM file "ec-missing"/);
  assert.doesNotMatch(dviFail, /Output written on main\.xdv/);
  assert.match(compilerError(dviFail).summary, /xdvipdfmx:fatal/);

  // 2. XeTeX passes (exit_code 0) -> bibtex8 fails (exit_code 2)
  const bibFail = extractRawTexLog({
    exit_code: 2,
    logs: [
      {cmd: 'xelatex --no-pdf main.tex', exit_code: 0, log: 'This is XeTeX\nOutput written on main.xdv.', stdout: '', stderr: ''},
      {cmd: 'bibtex8 --8bit main.aux', exit_code: 2, log: 'I found no \\bibdata command---while reading file main.aux', stdout: 'The top-level auxiliary file: main.aux', stderr: ''},
    ],
  });
  assert.match(bibFail, /I found no \\bibdata command/);
  assert.doesNotMatch(bibFail, /Output written on main\.xdv/);

  // 3. XeTeX itself fails (exit_code 1) -> returns raw entry.log verbatim for tex-error.mjs file/line parsing
  const texFailLog = 'This is XeTeX\n(./main.tex\n! Undefined control sequence.\nl.7 \\badcmd\n';
  const texFail = extractRawTexLog({
    exit_code: 1,
    logs: [
      {cmd: 'xelatex --no-pdf main.tex', exit_code: 1, log: texFailLog, stdout: 'noisy stdout', stderr: 'noisy stderr'},
    ],
  });
  assert.equal(texFail, texFailLog);
  const parsed = compilerError(texFail);
  assert.equal(parsed.isMain, true);
  assert.equal(parsed.line, 7);

  // 4. TeX crashes before writing main.log -> falls back to stderr
  const crashFail = extractRawTexLog({
    exit_code: 1,
    logs: [
      {cmd: 'luahblatex main.tex', exit_code: 1, log: '', stdout: '', stderr: 'Fatal format file error'},
    ],
  });
  assert.equal(crashFail, 'Fatal format file error');

  // 5. All steps pass -> returns last TeX pass log
  const okLog = extractRawTexLog({
    exit_code: 0,
    logs: [
      {cmd: 'xelatex --no-pdf main.tex', exit_code: 0, log: 'PASSING_XETEX_LOG', stdout: '', stderr: ''},
      {cmd: 'xdvipdfmx -o main.pdf main.xdv', exit_code: 0, log: '', stdout: '', stderr: ''},
    ],
  });
  assert.equal(okLog, 'PASSING_XETEX_LOG');
});

// ============================================================================
// 68.12 (Bug 19) — compiler-config.mjs multi-line preamble sanitization
// ============================================================================

test('68.12 (Bug 19): sanitizePreambleForPdflatexFragments cleanly strips multi-line fontspec/Lua/polyglossia directives without touching comments or macros', () => {
  const multilinePreamble = String.raw`
% \setmainfont{CommentedFontMustStay}
% \usepackage{fontspec}
\usepackage{
  amsmath, % keep math
  fontspec, % strip unicode fontspec
  polyglossia
}
\setmainfont % primary serif
  [Scale=MatchLowercase,
   Ligatures=TeX] % classic ligatures
  {TeX Gyre Pagella}
\setsansfont{TeX Gyre Heros}
  [BoldFont=TeX Gyre Heros Bold,
   ItalicFont=TeX Gyre Heros Italic]
\newfontfamily\myfont
  [Scale=1.1]
  {TeX Gyre Cursor}
\newfontfamily{\otherfont}
  {TeX Gyre Adventor}
  [Scale=0.95]
\defaultfontfeatures+
  [\rmfamily,\sffamily]
  {Ligatures=TeX}
\setmainlanguage
  [variant=british]
  {english}
\directlua
{
  local x = 1 % } comment brace inside lua
  tex.sprint(x)
}
\newcommand{\R}{\mathbb{R}}
\DeclareMathOperator{\Tr}{Tr}
`;

  const sanitized = sanitizePreambleForPdflatexFragments(multilinePreamble);

  // Kept items: amsmath, commented lines, and user math macros
  assert.match(sanitized, /\\usepackage\{amsmath\}/);
  assert.match(sanitized, /% \\setmainfont\{CommentedFontMustStay\}/);
  assert.match(sanitized, /% \\usepackage\{fontspec\}/);
  assert.match(sanitized, /\\newcommand\{\\R\}\{\\mathbb\{R\}\}/);
  assert.match(sanitized, /\\DeclareMathOperator\{\\Tr\}\{Tr\}/);

  // Stripped items: ZERO orphaned multi-line options, font names, or Lua bodies!
  assert.doesNotMatch(
    sanitized,
    /Scale=MatchLowercase|TeX Gyre Pagella|BoldFont=TeX Gyre Heros|TeX Gyre Cursor|TeX Gyre Adventor|variant=british|tex\.sprint|\bmyfont\b|\botherfont\b|Ligatures=TeX/,
  );

  // Guard: must NEVER consume a standalone {group} on the next line after \setmainfont{Font} or across a blank line
  const guardInput = [
    '\\setmainfont{TeX Gyre Pagella}',
    '{standalone-group-next-line}',
    '\\setmonofont',
    '',
    '{group-after-blank-line}',
  ].join('\n');
  const guardOut = sanitizePreambleForPdflatexFragments(guardInput);
  assert.match(guardOut, /\{standalone-group-next-line\}/);
  assert.match(guardOut, /\{group-after-blank-line\}/);
  assert.doesNotMatch(guardOut, /TeX Gyre Pagella|\\setmainfont|\\setmonofont/);
});
