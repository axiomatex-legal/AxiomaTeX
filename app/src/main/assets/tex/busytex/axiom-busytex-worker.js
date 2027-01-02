/* Isolated classic Web Worker hosting unmodified TeXlyre BusyTeX TL 2026
 * (busytex_pipeline.js + busytex.js + busytex.wasm + texlive-recommended.js).
 * - Sets BusytexPipeline.locateFile so Option 1A serves texlive-recommended.data
 *   directly from axiom://app/__tex-engines__/ without patching upstream files.
 * - Disables redundant Emscripten IndexedDB 201 MB duplication on local SSD.
 * - Hardcodes --no-shell-escape and --nosocket (shell escape always disabled).
 * - Uses fast OpenType/TrueType fontconfig (with automatic full type1 fallback),
 *   cached mem_header + tail-only heap reset, and adaptive 1-pass compilation
 *   with a bounded worker-local AuxiliaryCache.
 * - Reads main.aux and main.axmap directly from MEMFS in the same compile turn. */

'use strict';

// Avoid duplicating the 201 MB local SSD data pack inside browser IndexedDB.
try {
  Object.defineProperty(self, 'indexedDB', { value: undefined, configurable: true, writable: true });
} catch {}

importScripts('./busytex_pipeline.js');

self.pipeline = null;
self.axiomWorkerPoisoned = false;
self.axiomDataPackageJs = null;
self.axiomMemHeader = null;
self.axiomFastFontsConf = '';
self.axiomFullFontsConf = '';
self.axiomAuxCache = null;

var BUSYTEX_AUX_LIMITS = { entries: 16, bytes: 32 * 1024 * 1024, fileBytes: 4 * 1024 * 1024, files: 128, passes: 4 };

function hasFatalTexLogError(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  return /^!(?:\s|pdfTeX\b|XeTeX\b|LuaTeX\b|LuaHBTeX\b|Emergency\b)/m.test(text) ||
    /==> Fatal error occurred/i.test(text) ||
    /Emergency stop\./i.test(text) ||
    /! LaTeX Error:/i.test(text) ||
    /^(?:\[\\directlua\]|[^\s():]+\.lua):\d+:/m.test(text);
}

function isUncitedBibtexOnly(text) {
  if (typeof text !== 'string' || !/I found no \\citation commands/i.test(text)) return false;
  if (/I couldn't open (?:database|style) file|I found no \\(?:bibstyle|bibdata) command|syntax error|Illegal,\s+another\s+\\bib|You're missing|Repeated entry|Sorry---you've exceeded/i.test(text)) {
    return false;
  }
  return true;
}

function utf8ByteLength(str) {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

function unfoldTexLogLines(text) {
  const normalized = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n\(fontspec\)[ \t]+/g, ' ');
  const lines = normalized.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    let segLen = utf8ByteLength(line);
    while (segLen >= 78 && segLen <= 80 && i + 1 < lines.length && lines[i + 1] && !lines[i + 1].startsWith('!')) {
      const next = lines[++i];
      line += next;
      segLen = utf8ByteLength(next);
    }
    out.push(line);
  }
  return out.join('\n');
}

function isFontNotFoundError(text) {
  if (typeof text !== 'string' || !text) return false;
  const unfolded = unfoldTexLogLines(text);
  return /Package fontspec Error:[^\n]*cannot be found|Font [^\n]*cannot be found|! Font [^\n]*not loadable/i.test(unfolded);
}

function busyTexAuxiliaryPath(name) {
  return typeof name === 'string' && name.length < 240 && !name.includes('\\') &&
    name.split('/').every(part => /^[A-Za-z0-9_+.-]+$/.test(part) && part !== '.' && part !== '..') &&
    /\.(?:aux|toc|lof|lot|out|nav|snm|bbl|thm|loa|loe|lol|bcf|run\.xml)$/i.test(name);
}

function busyTexAuxiliaryEqual(a, b) {
  if (!a || !b) return false;
  const names = Object.keys(a), other = Object.keys(b);
  if (names.length !== other.length) return false;
  for (let n = 0; n < names.length; n++) {
    const name = names[n], x = a[name], y = b[name];
    if (!y || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  }
  return true;
}

function busyTexRequestsAnotherPass(log) {
  return /Rerun to get (?:(?:the )?(?:cross-references|citations|outlines|page labels|bookmarks|positions|layout|tables|references)|\/PageLabels entry|[^\r\n]{1,48}positions right)|Label\(s\) may have changed|Citation\(s\) may have changed|Table widths have changed\.?\s*Rerun|Please (?:re)?run (?:LaTeX|pdfLaTeX|XeLaTeX|LuaLaTeX)|rerunfilecheck Warning:[^\n]*has changed/i.test(String(log || ''));
}

function busyTexBibFingerprint(files) {
  const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
  const parts = [];
  let requested = false;
  const names = Object.keys(files || {}).filter(name => /\.aux$/i.test(name)).sort();
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const bytes = files[name];
    let text = '';
    if (typeof bytes === 'string') text = bytes;
    else if (decoder && bytes) text = decoder.decode(bytes);
    const commands = text.match(/\\(?:citation|bibdata|bibstyle|@input|abx@aux@[A-Za-z@]+)[^\r\n]*/g) || [];
    if (/\\bibdata\s*\{/.test(text)) requested = true;
    if (commands.length) parts.push(name + '\n' + commands.join('\n'));
  }
  return requested ? parts.join('\n\n') : '';
}

function getBusyTexAuxCache() {
  if (!self.axiomAuxCache) {
    const entries = [];
    let nextId = 1;
    let totalBytes = 0;
    self.axiomAuxCache = {
      get(query) {
        const q = query || {};
        let idx = -1;
        if (q.token) {
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].token === q.token) { idx = i; break; }
          }
        } else if (q.key) {
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].key === q.key && entries[i].driver === q.driver && entries[i].signature === q.signature) { idx = i; break; }
          }
        }
        if (idx < 0) return null;
        const entry = entries[idx];
        if (entry.assets !== q.assets) return null;
        if (q.driver && entry.driver !== q.driver) return null;
        entries.splice(idx, 1);
        entries.push(entry);
        return entry;
      },
      put(item) {
        const files = item && item.files ? item.files : null;
        if (!files) return null;
        const keys = Object.keys(files);
        if (!keys.length || keys.length > BUSYTEX_AUX_LIMITS.files) return null;
        let bytes = 0;
        for (let i = 0; i < keys.length; i++) {
          const name = keys[i], val = files[name];
          if (!busyTexAuxiliaryPath(name) || !val || val.length > BUSYTEX_AUX_LIMITS.fileBytes) return null;
          bytes += val.length;
        }
        if (bytes > BUSYTEX_AUX_LIMITS.bytes) return null;
        const key = item.key || '';
        const driver = item.driver || '';
        if (key) {
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].key === key && entries[i].driver === driver) {
              totalBytes -= entries[i].bytes;
              entries.splice(i, 1);
            }
          }
        }
        while (entries.length >= BUSYTEX_AUX_LIMITS.entries || totalBytes + bytes > BUSYTEX_AUX_LIMITS.bytes) {
          const dropped = entries.shift();
          if (!dropped) break;
          totalBytes -= dropped.bytes;
        }
        const token = 'baux-' + (nextId++);
        const entry = {
          token,
          key,
          driver,
          signature: item.signature || '',
          assets: item.assets || '',
          files,
          bytes,
          bibliography: item.bibliography || '',
        };
        entries.push(entry);
        totalBytes += bytes;
        return token;
      },
      clear() {
        entries.length = 0;
        totalBytes = 0;
      },
    };
  }
  return self.axiomAuxCache;
}

function installRawExitCodeGuard(pipeline) {
  if (!pipeline || typeof pipeline._run_cmd !== 'function' || pipeline._axiomExitGuardInstalled) return pipeline;
  const origRunCmd = pipeline._run_cmd.bind(pipeline);
  pipeline._axiomExitGuardInstalled = true;
  pipeline._run_cmd = function(Module, FS, cmd, error_messages, verbose, log_path, blg_path, aux_path, bbl_path, mem_header, logs) {
    let rawExitCode = null;
    const origCallMain = Module && typeof Module.callMainWithRedirects === 'function' ? Module.callMainWithRedirects : null;
    if (origCallMain) {
      Module.callMainWithRedirects = function(...args) {
        const res = origCallMain.apply(this, args);
        if (res && Number.isFinite(Number(res.exit_code))) rawExitCode = Number(res.exit_code);
        return res;
      };
    }
    let out;
    try {
      out = origRunCmd(Module, FS, cmd, error_messages, verbose, log_path, blg_path, aux_path, bbl_path, mem_header, logs);
    } finally {
      if (origCallMain && Module) Module.callMainWithRedirects = origCallMain;
    }
    if (rawExitCode === null || !out || Number(out.exit_code) !== 0) return out;
    const cmdName = String(Array.isArray(cmd) ? cmd[0] : '').trim();
    const entry = Array.isArray(logs) && logs.length ? logs[logs.length - 1] : null;
    if (!entry) return out;
    const isTexEngine = cmdName === 'xelatex' || cmdName === 'luahblatex' || cmdName === 'lualatex' || cmdName === 'pdflatex';
    const isXdvipdfmx = cmdName === 'xdvipdfmx' || cmdName.startsWith('xdvipdfmx');
    if (isTexEngine && rawExitCode !== 0) {
      const combined = [entry.stderr, entry.log, entry.stdout].filter(Boolean).join('\n');
      if (hasFatalTexLogError(combined) || !entry.log) {
        entry.exit_code = rawExitCode;
        return { ...out, exit_code: rawExitCode };
      }
    } else if (cmdName.startsWith('bibtex') && rawExitCode >= 2) {
      const bibCombined = [entry.log, entry.stdout, entry.stderr].filter(Boolean).join('\n');
      if (!isUncitedBibtexOnly(bibCombined)) {
        entry.exit_code = rawExitCode;
        return { ...out, exit_code: rawExitCode };
      }
    } else if (isXdvipdfmx && rawExitCode !== 0) {
      entry.exit_code = rawExitCode;
      return { ...out, exit_code: rawExitCode };
    }
    return out;
  };
  return pipeline;
}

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
    // fatal errors are never masked by an earlier passing TeX log. If xdvipdfmx
    // only failed because a prior TeX pass aborted before writing main.xdv, surface
    // the underlying TeX log error instead of the cascaded missing-xdv message.
    for (let i = result.logs.length - 1; i >= 0; i--) {
      const entry = result.logs[i];
      if (entry && Number.isFinite(Number(entry.exit_code)) && Number(entry.exit_code) !== 0) {
        const text = combineEntryText(entry, isTex(entry));
        if (String(entry.cmd || '').startsWith('xdvipdfmx') && /Unable to open\s+"[^"]+\.xdv"/i.test(text)) {
          for (let j = i - 1; j >= 0; j--) {
            const prior = result.logs[j];
            if (isTex(prior) && typeof prior?.log === 'string' && hasFatalTexLogError(prior.log)) {
              return prior.log;
            }
          }
        }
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

function captureBusyTexAuxFiles(FS, rootDir, inputFileSet) {
  const files = Object.create(null);
  let count = 0, total = 0, tooLarge = false;
  function visit(dir, prefix) {
    let items;
    try { items = FS.readdir(dir); } catch { return; }
    for (let i = 0; i < items.length; i++) {
      const name = items[i];
      if (name === '.' || name === '..') continue;
      const full = dir + '/' + name;
      const relative = prefix + name;
      let stat;
      try { stat = FS.stat(full); } catch { continue; }
      if (FS.isDir(stat.mode)) {
        if (relative.split('/').length < 8) visit(full, relative + '/');
        else tooLarge = true;
        continue;
      }
      if (inputFileSet[relative]) continue;
      if (!busyTexAuxiliaryPath(relative)) {
        if (!/\.(?:pdf|xdv|dvi|log|blg|axmap|fls|synctex(?:\.gz)?|vrb)$/i.test(relative)) tooLarge = true;
        continue;
      }
      if (++count > BUSYTEX_AUX_LIMITS.files || stat.size > BUSYTEX_AUX_LIMITS.fileBytes || (total += stat.size) > BUSYTEX_AUX_LIMITS.bytes) {
        tooLarge = true;
        continue;
      }
      files[relative] = FS.readFile(full, { encoding: 'binary' });
    }
  }
  visit(rootDir, '');
  return tooLarge ? null : files;
}

function restoreBusyTexAuxFiles(pipeline, FS, PATH, rootDir, auxFiles) {
  if (!auxFiles) return;
  const dirs = Object.create(null);
  dirs['/'] = true;
  dirs[rootDir] = true;
  const names = Object.keys(auxFiles);
  for (let i = 0; i < names.length; i++) {
    const rel = names[i];
    const abs = PATH.join(rootDir, rel);
    const parent = PATH.dirname(abs);
    if (!dirs[parent]) {
      pipeline.mkdir_p(FS, PATH, parent);
      dirs[parent] = true;
    }
    FS.writeFile(abs, auxFiles[rel]);
  }
}

function runFastBusyTexCmd(pipeline, Module, FS, cmd, errorMessages, logPath, blgPath, auxPath, bblPath, memHeader, logs) {
  const cmdName = String(Array.isArray(cmd) ? cmd[0] : '').trim();
  const isBibtex = cmdName.startsWith('bibtex');
  const cmdLogPath = isBibtex ? blgPath : logPath;
  const cmdAuxPath = isBibtex ? bblPath : auxPath;
  pipeline.remove(FS, pipeline.texmflog);
  pipeline.remove(FS, pipeline.missfontlog);
  pipeline.remove(FS, cmdLogPath);

  let res;
  let heapRestored = false;
  try {
    res = Module.callMainWithRedirects(cmd.slice(), false);
  } catch (err) {
    self.axiomWorkerPoisoned = true;
    throw err;
  } finally {
    // Fast tail-only heap reset: avoid zeroing the 64 MiB mem_header bytes
    // immediately before overwriting them with memHeader. Only reset if
    // callMain returned without trapping and HEAPU8 is still intact.
    if (!self.axiomWorkerPoisoned) {
      try {
        if (!Module.HEAPU8 || Module.HEAPU8.byteLength < memHeader.byteLength) {
          self.axiomWorkerPoisoned = true;
        } else {
          Module.HEAPU8.set(memHeader);
          if (Module.HEAPU8.byteLength > memHeader.byteLength) {
            Module.HEAPU8.fill(0, memHeader.byteLength);
          }
          heapRestored = true;
        }
      } catch {
        self.axiomWorkerPoisoned = true;
      }
    }
  }
  if (self.axiomWorkerPoisoned || !heapRestored) {
    throw new Error('BusyTeX WASM heap state became invalid and must restart.');
  }
  const rawExitCode = Number(res.exit_code);
  const stdout = String(res.stdout || '');
  const stderr = String(res.stderr || '');

  const aux = pipeline.read_all_text(FS, cmdAuxPath);
  const log = pipeline.read_all_text(FS, cmdLogPath);
  let effectiveExit = stdout.trim() ? (errorMessages.some(err => stdout.includes(err)) ? rawExitCode : 0) : rawExitCode;

  const isTexEngine = cmdName === 'xelatex' || cmdName === 'luahblatex' || cmdName === 'lualatex' || cmdName === 'pdflatex';
  const isXdvipdfmx = cmdName === 'xdvipdfmx' || cmdName.startsWith('xdvipdfmx');
  if (effectiveExit === 0 && rawExitCode !== 0) {
    if (isTexEngine) {
      const combined = [stderr, log, stdout].filter(Boolean).join('\n');
      if (hasFatalTexLogError(combined) || !log) effectiveExit = rawExitCode;
    } else if (isBibtex && rawExitCode >= 2) {
      const bibCombined = [log, stdout, stderr].filter(Boolean).join('\n');
      if (!isUncitedBibtexOnly(bibCombined)) effectiveExit = rawExitCode;
    } else if (isXdvipdfmx) {
      effectiveExit = rawExitCode;
    }
  } else if (isBibtex && effectiveExit >= 2) {
    const bibCombined = [log, stdout, stderr].filter(Boolean).join('\n');
    if (isUncitedBibtexOnly(bibCombined)) effectiveExit = 0;
  }

  logs.push({
    cmd: cmd.join(' '),
    texmflog: '',
    missfontlog: '',
    log: log.trim(),
    aux: aux.trim(),
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    exit_code: effectiveExit,
  });
  return { exit_code: effectiveExit, log };
}

function executeAdaptiveBusyTexCompile(pipeline, Module, opts) {
  const { FS, PATH } = Module;
  const driver = opts.driver;
  const files = opts.files;
  const mainTexPath = opts.mainTexPath;
  const bibtexOpt = opts.bibtex;
  const adaptive = opts.adaptive !== false;
  const incrementalKey = typeof opts.incrementalKey === 'string' ? opts.incrementalKey : '';
  const inputSignature = typeof opts.inputSignature === 'string' ? opts.inputSignature : '';
  const assetsSignature = typeof opts.assetsSignature === 'string' ? opts.assetsSignature : '';
  const seedToken = typeof opts.seedToken === 'string' ? opts.seedToken : '';
  const retainAuxiliary = Boolean(opts.retainAuxiliary || incrementalKey);

  const texPath = PATH.basename(mainTexPath);
  const dirname = PATH.dirname(mainTexPath);
  const stem = texPath.replace(/\.tex$/i, '');
  const xdvPath = stem + '.xdv';
  const pdfPath = stem + '.pdf';
  const logPath = stem + '.log';
  const auxPath = stem + '.aux';
  const blgPath = stem + '.blg';
  const bblPath = stem + '.bbl';

  // Security invariant: --no-shell-escape and --nosocket are unconditionally enforced.
  const isXe = driver === 'xetex_bibtex8_dvipdfmx';
  const texCmd = isXe
    ? ['xelatex', '--no-shell-escape', '--interaction=batchmode', '--halt-on-error', '--no-pdf', '--fmt', pipeline.fmt.xetex, texPath]
    : ['luahblatex', '--no-shell-escape', '--interaction=batchmode', '--halt-on-error', '--output-format=pdf', '--fmt', pipeline.fmt.luahbtex, '--nosocket', texPath];
  const bibtex8Cmd = ['bibtex8', '--8bit', auxPath];
  const xdvipdfmxCmd = isXe ? ['xdvipdfmx', '-o', pdfPath, xdvPath] : null;

  const memHeader = self.axiomMemHeader || Uint8Array.from(Module.HEAPU8.slice(0, pipeline.mem_header_size));

  const runOnce = () => {
    // Isolate project_dir cleanly on every compile (zero cross-job file leakage).
    if (FS.analyzePath(pipeline.project_dir).object.mount.mountpoint === pipeline.project_dir) {
      FS.unmount(pipeline.project_dir);
    }
    FS.mount(FS.filesystems.MEMFS, {}, pipeline.project_dir);

    const inputFileSet = Object.create(null);
    const dirs = new Set(['/', pipeline.project_dir]);
    const sortedFiles = files.slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    for (let i = 0; i < sortedFiles.length; i++) {
      const f = sortedFiles[i];
      const absPath = PATH.join(pipeline.project_dir, f.path);
      if (f.contents == null) {
        pipeline.mkdir_p(FS, PATH, absPath, dirs);
      } else {
        pipeline.mkdir_p(FS, PATH, PATH.dirname(absPath), dirs);
        FS.writeFile(absPath, f.contents);
        inputFileSet[f.path] = true;
      }
    }

    const sourceDir = PATH.join(pipeline.project_dir, dirname);
    FS.chdir(sourceDir);

    const auxCache = getBusyTexAuxCache();
    const seed = adaptive && (incrementalKey || seedToken) && assetsSignature
      ? (auxCache.get({ key: incrementalKey, driver, signature: inputSignature, assets: assetsSignature }) ||
         auxCache.get({ token: seedToken, driver, assets: assetsSignature }))
      : null;
    if (seed) restoreBusyTexAuxFiles(pipeline, FS, PATH, sourceDir, seed.files);

    const logs = [];
    const metrics = {
      passes: 0,
      bibliographyRuns: 0,
      reusedAuxiliary: Boolean(seed),
      converged: null,
    };

    let previousAux = seed ? seed.files : null;
    let bibliography = seed ? seed.bibliography : '';
    let finalAuxFiles = null;
    let exitCode = 0;
    let lastLog = '';
    let lastBibPass = -2;
    const allowBibtex = bibtexOpt !== false;
    const maxPasses = BUSYTEX_AUX_LIMITS.passes;
    let minPasses = 1;

    for (let pass = 0; pass < maxPasses; pass++) {
      metrics.passes++;
      const errMsgs = isXe ? pipeline.error_messages_fatal : pipeline.error_messages_all;
      const step = runFastBusyTexCmd(pipeline, Module, FS, texCmd, errMsgs, logPath, blgPath, auxPath, bblPath, memHeader, logs);
      exitCode = step.exit_code;
      lastLog = step.log;
      if (exitCode !== 0) break;

      if (FS.analyzePath(stem + '.bcf')?.exists) {
        const biberMsg = '! Bibliography error: This document requests Biber, which is not included. Use BibTeX with \\bibliographystyle{plain} and \\bibliography{references}, or use biblatex with backend=bibtex.';
        exitCode = 2;
        const lastEntry = logs[logs.length - 1];
        if (lastEntry) {
          lastEntry.exit_code = 2;
          lastEntry.log = (lastEntry.log ? lastEntry.log + '\n' : '') + biberMsg;
        }
        break;
      }

      finalAuxFiles = adaptive ? captureBusyTexAuxFiles(FS, sourceDir, inputFileSet) : null;
      const bibRequested = allowBibtex
        ? (finalAuxFiles
            ? busyTexBibFingerprint(finalAuxFiles)
            : (/\\bibdata\s*\{/.test(pipeline.read_all_text(FS, auxPath)) ? pipeline.read_all_text(FS, auxPath) : ''))
        : '';
      const haveBbl = FS.analyzePath(bblPath).exists && pipeline.read_all_text(FS, bblPath).trim() !== '';
      const bibAlreadySettledEmpty = adaptive && Boolean(seed) && bibRequested === bibliography && !/\\(?:citation|abx@aux@cite)\b/.test(bibRequested);

      if (bibRequested && ((!haveBbl && pass === 0 && !bibAlreadySettledEmpty) || (adaptive && bibRequested !== bibliography))) {
        const bibStep = runFastBusyTexCmd(pipeline, Module, FS, bibtex8Cmd, pipeline.error_messages_fatal, logPath, blgPath, auxPath, bblPath, memHeader, logs);
        metrics.bibliographyRuns++;
        lastBibPass = pass;
        if (bibStep.exit_code !== 0) {
          exitCode = bibStep.exit_code;
          break;
        }
        bibliography = bibRequested;
        if (pipeline.read_all_text(FS, bblPath).trim() !== '') {
          minPasses = Math.max(minPasses, pass + 3);
          if (adaptive) finalAuxFiles = captureBusyTexAuxFiles(FS, sourceDir, inputFileSet);
        }
      }

      const mustRerun = busyTexRequestsAnotherPass(lastLog);
      const hasNewSecondary = !seed && finalAuxFiles && Object.keys(finalAuxFiles).some(name =>
        /\.(?:toc|lof|lot|nav|snm|out|thm|loa|loe|lol)$/i.test(name) &&
        finalAuxFiles[name].length > 0 &&
        (!previousAux || !previousAux[name] || previousAux[name].length === 0)
      );
      const stable = busyTexAuxiliaryEqual(previousAux, finalAuxFiles) ||
        (pass === 0 && !seed && !bibRequested && !mustRerun && !hasNewSecondary && Boolean(finalAuxFiles));
      if (!finalAuxFiles) minPasses = Math.max(minPasses, 2);
      metrics.converged = finalAuxFiles ? (stable && !mustRerun && (pass - lastBibPass >= 2)) : null;

      if (metrics.passes >= minPasses && (metrics.converged || (!finalAuxFiles && !mustRerun))) {
        break;
      }
      previousAux = finalAuxFiles;
    }

    if (exitCode === 0 && xdvipdfmxCmd) {
      const dviStep = runFastBusyTexCmd(pipeline, Module, FS, xdvipdfmxCmd, pipeline.error_messages_all, logPath, blgPath, auxPath, bblPath, memHeader, logs);
      exitCode = dviStep.exit_code;
    }

    const pdf = exitCode === 0 ? pipeline.read_all_bytes(FS, pdfPath) : null;
    const aux = pipeline.read_all_text(FS, auxPath) || '';
    const positions = pipeline.read_all_text(FS, stem + '.axmap') || '';
    let auxiliaryToken = null;
    if (exitCode === 0 && retainAuxiliary && assetsSignature && (!adaptive || metrics.converged)) {
      const captured = finalAuxFiles || captureBusyTexAuxFiles(FS, sourceDir, inputFileSet);
      if (captured) {
        auxiliaryToken = auxCache.put({
          key: incrementalKey,
          driver,
          signature: inputSignature,
          assets: assetsSignature,
          files: captured,
          bibliography,
        });
      }
    }

    const logcat = logs.map(({ cmd, log, exit_code, stdout, stderr }) =>
      [`$ ${cmd}`, `EXITCODE: ${exit_code}`, '', 'LOG:', log, '==', 'STDOUT:', stdout, '==', 'STDERR:', stderr, '======'].join('\n')
    ).join('\n\n');

    return { pdf, aux, positions, exit_code: exitCode, logs, log: logcat, auxiliaryToken, metrics };
  };

  let result = runOnce();
  // Automatic safety fallback: if fast OpenType/TrueType fontconfig could not
  // resolve a rare Type 1 font name requested via \setmainfont, retry once with
  // the original full fonts.conf (including type1) and restore fast config after.
  if (isXe && result.exit_code !== 0 && self.axiomFullFontsConf && self.axiomFastFontsConf &&
      self.axiomFullFontsConf !== self.axiomFastFontsConf && isFontNotFoundError(extractRawTexLog(result))) {
    try {
      FS.writeFile('/tmp/fonts.conf', self.axiomFullFontsConf);
      result = runOnce();
    } finally {
      try { FS.writeFile('/tmp/fonts.conf', self.axiomFastFontsConf); } catch {}
    }
  }
  return result;
}

self.onmessage = async ({ data }) => {
  if (!data || typeof data !== 'object') return;

  if (data.cmd === 'init') {
    try {
      const dataUrl = String(data.dataPackageUrl || 'texlive-recommended.data');
      const dataJs = String(data.dataPackageJs || './texlive-recommended.js');
      self.axiomDataPackageJs = dataJs;
      self.axiomWorkerPoisoned = false;
      self.axiomMemHeader = null;
      self.axiomAuxCache = null;
      BusytexPipeline.locateFile = (name) => {
        if (name === 'texlive-recommended.data' || String(name).endsWith('/texlive-recommended.data')) {
          return dataUrl;
        }
        return name;
      };
      // Pass preload=false to customize FONTCONFIG_FILE before initial Module
      // instantiation and skip the slow startup 10-applet --version probe loop.
      self.pipeline = new BusytexPipeline(
        String(data.busytexJs || './busytex.js'),
        String(data.busytexWasm || './busytex.wasm'),
        [dataJs],
        [dataJs],
        [],
        msg => {
          if (typeof msg === 'string' && msg) self.postMessage({ cmd: 'progress', message: msg });
        },
        () => {},
        false,
        BusytexPipeline.ScriptLoaderWorker
      );
      self.pipeline.preload = true;
      self.pipeline.env.FONTCONFIG_PATH = '/tmp';
      self.pipeline.env.FONTCONFIG_FILE = '/tmp/fonts.conf';
      installRawExitCodeGuard(self.pipeline);
      self.pipeline.Module = self.pipeline.reload_module(
        self.pipeline.env,
        self.pipeline.project_dir,
        self.pipeline.preload_data_packages_js,
        false
      );
      const Module = await self.pipeline.Module;
      const { FS } = Module;
      self.axiomMemHeader = Uint8Array.from(Module.HEAPU8.slice(0, self.pipeline.mem_header_size));
      // Configure fast OpenType + TrueType fontconfig (eliminates multi-second
      // per-compile scanning of thousands of Type 1 .pfb files in XeLaTeX).
      const origConf = FS.analyzePath('/texlive/fonts.conf').exists
        ? FS.readFile('/texlive/fonts.conf', { encoding: 'utf8' })
        : '';
      const fastConf = '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>/texlive/texmf-dist/fonts/opentype</dir><dir>/texlive/texmf-dist/fonts/truetype</dir></fontconfig>\n';
      self.axiomFullFontsConf = origConf || fastConf;
      self.axiomFastFontsConf = fastConf;
      FS.writeFile('/tmp/fonts.conf', fastConf);
      self.postMessage({ cmd: 'ready', versions: {} });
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
    if (!self.pipeline || self.axiomWorkerPoisoned) {
      self.postMessage({
        cmd: 'compile',
        id,
        status: -254,
        fatal: true,
        pdf: null,
        aux: '',
        positions: '',
        log: self.axiomWorkerPoisoned
          ? 'BusyTeX worker crashed and is restarting.'
          : 'BusyTeX worker is not initialized.',
      });
      return;
    }
    try {
      const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const driver = data.driver === 'luahbtex_bibtex8' ? 'luahbtex_bibtex8' : 'xetex_bibtex8_dvipdfmx';
      const files = Array.isArray(data.files) ? data.files : [];
      const mainTexPath = String(data.mainTexPath || 'main.tex');
      const bibtex = data.bibtex === true ? true : (data.bibtex === false ? false : null);
      const Module = await self.pipeline.Module;
      const result = executeAdaptiveBusyTexCompile(self.pipeline, Module, {
        driver,
        files,
        mainTexPath,
        bibtex,
        adaptive: data.adaptive !== false,
        incrementalKey: data.incrementalKey || '',
        inputSignature: data.inputSignature || '',
        assetsSignature: data.assetsSignature || '',
        seedToken: data.seedToken || '',
        retainAuxiliary: Boolean(data.retainAuxiliary),
      });
      const aux = result.aux !== undefined ? result.aux : await readProjectText(self.pipeline, mainTexPath.replace(/\.tex$/i, '.aux'));
      const positions = result.positions !== undefined ? result.positions : await readProjectText(self.pipeline, mainTexPath.replace(/\.tex$/i, '.axmap'));
      const rawTexLog = extractRawTexLog(result);
      const pdfBytes = result?.pdf instanceof Uint8Array && result.pdf.byteLength > 0 ? result.pdf : null;
      const pdfBuffer = pdfBytes ? pdfBytes.slice().buffer : null;
      const transfer = pdfBuffer ? [pdfBuffer] : [];
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
      self.postMessage({
        cmd: 'compile',
        id,
        status: Number.isInteger(result?.exit_code) ? result.exit_code : (pdfBuffer ? 0 : 1),
        pdf: pdfBuffer,
        aux,
        positions,
        log: rawTexLog,
        fullLog: String(result?.log || ''),
        ...(result.auxiliaryToken ? { auxiliaryToken: result.auxiliaryToken } : {}),
        metrics: { ...(result.metrics || {}), compileMs: Math.round(elapsed) },
      }, transfer);
    } catch (err) {
      self.axiomWorkerPoisoned = true;
      try { self.axiomAuxCache?.clear?.(); } catch {}
      try { self.pipeline?.terminate?.(); } catch {}
      self.pipeline = null;
      self.axiomMemHeader = null;
      self.postMessage({
        cmd: 'compile',
        id,
        status: -254,
        fatal: true,
        pdf: null,
        aux: '',
        positions: '',
        log: String(err?.message || err || 'BusyTeX compilation failed.'),
      });
    }
  }
};
