/* Isolated classic Web Worker hosting unmodified TeXlyre BusyTeX TL 2026
 * (busytex_pipeline.js + busytex.js + busytex.wasm + texlive-recommended.js).
 * - Sets BusytexPipeline.locateFile so Option 1A serves texlive-recommended.data
 *   directly from axiom://app/__tex-engines__/ without patching upstream files.
 * - Disables redundant Emscripten IndexedDB 201 MB duplication on local SSD.
 * - Hardcodes shell_escape = false (--no-shell-escape and --nosocket).
 * - Reads main.aux and main.axmap directly from MEMFS in the same compile turn. */

'use strict';

// Avoid duplicating the 201 MB local SSD data pack inside browser IndexedDB.
try {
  Object.defineProperty(self, 'indexedDB', { value: undefined, configurable: true, writable: true });
} catch {}

importScripts('./busytex_pipeline.js');

self.pipeline = null;
self.axiomDataPackageJs = null;

function extractRawTexLog(result) {
  if (Array.isArray(result?.logs) && result.logs.length) {
    const isTex = entry => {
      const cmd = String(entry?.cmd || '');
      return !cmd.startsWith('bibtex') && !cmd.startsWith('biber') && !cmd.startsWith('makeindex') && !cmd.startsWith('xdvipdfmx');
    };
    const combineEntryText = (entry, preferTexLog) => {
      if (preferTexLog && typeof entry?.log === 'string' && entry.log.trim()) return entry.log;
      const seen = new Set();
      const parts = [];
      for (const raw of [entry?.stderr, entry?.log, entry?.stdout]) {
        if (typeof raw !== 'string') continue;
        const trimmed = raw.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        parts.push(trimmed);
      }
      return parts.join('\n');
    };
    // Prioritize the last failing step so xdvipdfmx / bibtex8 / biber / makeindex
    // fatal errors are never masked by an earlier passing TeX log.
    for (let i = result.logs.length - 1; i >= 0; i--) {
      const entry = result.logs[i];
      if (entry && Number.isFinite(Number(entry.exit_code)) && Number(entry.exit_code) !== 0) {
        const text = combineEntryText(entry, isTex(entry));
        if (text) return text;
      }
    }
    for (let i = result.logs.length - 1; i >= 0; i--) {
      const entry = result.logs[i];
      if (isTex(entry) && typeof entry.log === 'string' && entry.log.trim()) return entry.log;
    }
    for (let i = result.logs.length - 1; i >= 0; i--) {
      const text = combineEntryText(result.logs[i], false);
      if (text) return text;
    }
  }
  return String(result?.log || '');
}

async function readProjectText(pipeline, filename) {
  try {
    const Module = await pipeline.Module;
    if (!Module?.FS) return '';
    const full = Module.PATH.join(pipeline.project_dir, filename);
    return pipeline.read_all_text(Module.FS, full) || '';
  } catch {
    return '';
  }
}

self.onmessage = async ({ data }) => {
  if (!data || typeof data !== 'object') return;

  if (data.cmd === 'init') {
    try {
      const dataUrl = String(data.dataPackageUrl || 'texlive-recommended.data');
      const dataJs = String(data.dataPackageJs || './texlive-recommended.js');
      self.axiomDataPackageJs = dataJs;
      BusytexPipeline.locateFile = (name) => {
        if (name === 'texlive-recommended.data' || String(name).endsWith('/texlive-recommended.data')) {
          return dataUrl;
        }
        return name;
      };
      self.pipeline = new BusytexPipeline(
        String(data.busytexJs || './busytex.js'),
        String(data.busytexWasm || './busytex.wasm'),
        [dataJs],
        [dataJs],
        [],
        msg => {
          if (typeof msg === 'string' && msg) self.postMessage({ cmd: 'progress', message: msg });
        },
        versions => {
          self.postMessage({ cmd: 'ready', versions: versions || {} });
        },
        true,
        BusytexPipeline.ScriptLoaderWorker
      );
      await self.pipeline.Module;
    } catch (err) {
      self.postMessage({
        cmd: 'init-error',
        error: String(err?.message || err || 'BusyTeX failed to initialize.'),
      });
    }
    return;
  }

  if (data.cmd === 'compile') {
    const id = data.id;
    if (!self.pipeline) {
      self.postMessage({ cmd: 'compile', id, status: -254, pdf: null, aux: '', positions: '', log: 'BusyTeX worker is not initialized.' });
      return;
    }
    try {
      const driver = data.driver === 'luahbtex_bibtex8' ? 'luahbtex_bibtex8' : 'xetex_bibtex8_dvipdfmx';
      const files = Array.isArray(data.files) ? data.files : [];
      const mainTexPath = String(data.mainTexPath || 'main.tex');
      const bibtex = data.bibtex === true ? true : (data.bibtex === false ? false : null);
      // Security invariant: shell_escape is strictly false (--no-shell-escape & --nosocket).
      const result = await self.pipeline.compile(
        files,
        mainTexPath,
        bibtex,
        false,
        false,
        true,
        BusytexPipeline.VerboseSilent,
        driver,
        [self.axiomDataPackageJs],
        '',
        false
      );
      const aux = await readProjectText(self.pipeline, mainTexPath.replace(/\.tex$/i, '.aux'));
      const positions = await readProjectText(self.pipeline, mainTexPath.replace(/\.tex$/i, '.axmap'));
      const rawTexLog = extractRawTexLog(result);
      const pdfBytes = result?.pdf instanceof Uint8Array && result.pdf.byteLength > 0 ? result.pdf : null;
      const pdfBuffer = pdfBytes ? pdfBytes.slice().buffer : null;
      const transfer = pdfBuffer ? [pdfBuffer] : [];
      self.postMessage({
        cmd: 'compile',
        id,
        status: Number.isInteger(result?.exit_code) ? result.exit_code : (pdfBuffer ? 0 : 1),
        pdf: pdfBuffer,
        aux,
        positions,
        log: rawTexLog,
        fullLog: String(result?.log || ''),
      }, transfer);
    } catch (err) {
      self.postMessage({
        cmd: 'compile',
        id,
        status: -254,
        pdf: null,
        aux: '',
        positions: '',
        log: String(err?.message || err || 'BusyTeX compilation failed.'),
      });
    }
  }
};
