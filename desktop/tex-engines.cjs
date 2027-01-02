'use strict';

/** Security-hardened main-process manager for optional TeX Live 2026 data packs
 * (pure non-executable TeX macros & OpenType/Type1 font data for BusyTeX
 * XeLaTeX & LuaLaTeX). All executable WASM/JS code is bundled inside the signed
 * installer/MSIX (Microsoft Store Policy 10.2.3 compliant).
 *
 * Uses streaming SHA-512 verification directly to a temp file (< 8 MiB RAM) and
 * Win32-safe fsync/rename retries (zero raw fs.fsyncSync or fs.unlinkSync). */

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const BUSYTEX_DATA_PACK = Object.freeze({
  id: 'texlive-recommended',
  fileName: 'texlive-recommended.data',
  url: 'https://github.com/TeXlyre/texlyre-busytex-build/releases/download/build_wasm_46ebb6216a5c1fe63dd1dc885831d1a8cef2dc86_31802832436_1/texlive-recommended.data',
  bytes: 201197697,
  sha512: '637fa3a467507fe9090629ea66796d145f3bb3ee46c7ca100a0adefbe568f43f400a2035804801b2fcc17efbfd11bb2969c540ab284c34be4e5682c39087bc64',
  sha256: '7a912aa15f9e534b1948566771bf2510ca704fab3c3fdece7f75bc6558525a92',
});

const ALLOWLIST = Object.freeze({
  [BUSYTEX_DATA_PACK.fileName]: BUSYTEX_DATA_PACK,
});

const RENAME_RETRY_DELAYS = [15, 30, 60, 120];
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

async function renameWithRetryAsync(temp, destination) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(temp, destination);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || (error?.code !== 'EPERM' && error?.code !== 'EBUSY') || attempt >= RENAME_RETRY_DELAYS.length) {
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, RENAME_RETRY_DELAYS[attempt]));
    }
  }
}

async function atomicWriteJson(destination, object) {
  const temp = path.join(path.dirname(destination), '.tmp-' + crypto.randomBytes(6).toString('hex'));
  const bytes = Buffer.from(JSON.stringify(object, null, 2) + '\n', 'utf8');
  let handle;
  try {
    handle = await fsp.open(temp, 'wx', 0o600);
    await handle.writeFile(bytes);
    await handle.sync().catch(err => {
      if (!['EINVAL', 'EPERM', 'ENOTSUP'].includes(err?.code)) throw err;
    });
    await handle.close();
    handle = undefined;
    await renameWithRetryAsync(temp, destination);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fsp.unlink(temp).catch(() => {});
  }
}

class TexEngineManager {
  constructor({
    root,
    fetchImpl = globalThis.fetch,
    timeoutMs = 300000,
    dataPack = BUSYTEX_DATA_PACK,
  } = {}) {
    if (!root || !path.isAbsolute(root)) {
      throw new Error('A dedicated absolute folder is required for TeX engine data packs.');
    }
    this.root = path.resolve(root);
    this.busytexDir = path.join(this.root, 'busytex');
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.dataPack = dataPack;
    this._activeDownload = null;
    this._activeAbort = null;
  }

  _dataFilePath() {
    return path.join(this.busytexDir, this.dataPack.fileName);
  }

  _manifestPath() {
    return path.join(this.busytexDir, 'manifest.json');
  }

  async _ensureSafeDir(dir) {
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const stat = await fsp.lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('The TeX engine cache folder must be a real local directory.');
    }
  }

  async _isDataPackReady() {
    try {
      const filePath = this._dataFilePath();
      const stat = await fsp.lstat(filePath);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== this.dataPack.bytes) return false;
      const manifestRaw = await fsp.readFile(this._manifestPath(), 'utf8');
      const manifest = JSON.parse(manifestRaw);
      return manifest?.fileName === this.dataPack.fileName &&
        manifest?.bytes === this.dataPack.bytes &&
        manifest?.sha512 === this.dataPack.sha512;
    } catch {
      return false;
    }
  }

  async status() {
    const busytexReady = await this._isDataPackReady();
    const downloading = Boolean(this._activeDownload);
    return {
      ok: true,
      dataPackUrl: 'axiom://app/__tex-engines__/' + this.dataPack.fileName,
      downloading,
      dataPack: {
        id: this.dataPack.id,
        fileName: this.dataPack.fileName,
        bytes: this.dataPack.bytes,
        ready: busytexReady,
      },
      engines: {
        pdflatex: { ready: true, bundled: true },
        texyon: { ready: true, bundled: true },
        xelatex: { ready: busytexReady, bundled: false, downloadRequired: !busytexReady, bytes: this.dataPack.bytes },
        lualatex: { ready: busytexReady, bundled: false, downloadRequired: !busytexReady, bytes: this.dataPack.bytes },
      },
    };
  }

  /** Strict allowlist resolver for axiom://app/__tex-engines__/<name>. */
  async resolveAsset(name) {
    if (typeof name !== 'string' || !Object.hasOwn(ALLOWLIST, name)) return null;
    if (name !== this.dataPack.fileName) return null;
    const ready = await this._isDataPackReady();
    if (!ready) return null;
    const resolvedRoot = await fsp.realpath(this.busytexDir);
    const full = path.resolve(resolvedRoot, name);
    if (path.dirname(full) !== resolvedRoot || path.basename(full) !== name) return null;
    const stat = await fsp.lstat(full);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== this.dataPack.bytes) return null;
    return { path: full, size: stat.size };
  }

  cancelDownload() {
    if (this._activeAbort) {
      this._activeAbort.abort();
      this._activeAbort = null;
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  async ensureDataPack({ onProgress, signal } = {}) {
    if (await this._isDataPackReady()) {
      return { ok: true, alreadyInstalled: true, ...(await this.status()) };
    }
    if (this._activeDownload) {
      return this._activeDownload;
    }
    const controller = new AbortController();
    this._activeAbort = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const work = (async () => {
      let temp = null;
      let handle;
      let reader;
      let response = null;
      const clearActive = () => {
        if (this._activeDownload === work) this._activeDownload = null;
        if (this._activeAbort === controller) this._activeAbort = null;
      };
      try {
        await this._ensureSafeDir(this.root);
        await this._ensureSafeDir(this.busytexDir);
        const destination = this._dataFilePath();
        temp = path.join(this.busytexDir, '.tmp-' + crypto.randomBytes(6).toString('hex') + '.data');
        const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
        const requestSignal = AbortSignal.any([controller.signal, timeoutSignal]);

        onProgress?.({ phase: 'connecting', loaded: 0, total: this.dataPack.bytes });
        const MAX_REDIRECTS = 5;
        let currentUrl = this.dataPack.url;
        for (let redirects = 0; ; redirects++) {
          const parsedCurrent = new URL(currentUrl);
          if (parsedCurrent.protocol !== 'https:' || parsedCurrent.username || parsedCurrent.password) {
            throw new Error('The TeX Live 2026 download redirected to an insecure connection.');
          }
          if (!ALLOWED_DOWNLOAD_HOSTS.has(parsedCurrent.hostname)) {
            throw new Error(`Unexpected TeX Live 2026 download host: ${parsedCurrent.hostname}`);
          }
          response = await this.fetchImpl(currentUrl, { signal: requestSignal, redirect: 'manual' });
          requestSignal.throwIfAborted();
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            await response.body?.cancel?.().catch(() => {});
            if (redirects >= MAX_REDIRECTS) {
              throw new Error('The TeX Live 2026 download redirected too many times.');
            }
            const location = response.headers?.get?.('location') || response.headers?.get?.('Location');
            if (!location) throw new Error('The TeX Live 2026 download returned an invalid redirect.');
            let nextUrl;
            try { nextUrl = new URL(location, currentUrl); }
            catch { throw new Error('The TeX Live 2026 download returned an invalid redirect.'); }
            if (nextUrl.protocol !== 'https:' || nextUrl.username || nextUrl.password) {
              throw new Error('The TeX Live 2026 download redirected to an insecure connection.');
            }
            if (!ALLOWED_DOWNLOAD_HOSTS.has(nextUrl.hostname)) {
              throw new Error(`Unexpected TeX Live 2026 download host: ${nextUrl.hostname}`);
            }
            currentUrl = nextUrl.href;
            continue;
          }
          break;
        }
        if (!response.ok) throw new Error(`The TeX Live 2026 data server returned HTTP ${response.status}.`);
        if (response.url) {
          const parsedUrl = new URL(response.url);
          if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) throw new Error('The TeX Live 2026 download redirected to an insecure connection.');
          if (!ALLOWED_DOWNLOAD_HOSTS.has(parsedUrl.hostname)) {
            throw new Error(`Unexpected TeX Live 2026 download host: ${parsedUrl.hostname}`);
          }
        }
        const declared = Number(response.headers?.get?.('content-length'));
        if (Number.isFinite(declared) && declared > 0 && declared !== this.dataPack.bytes) {
          throw new Error('The TeX Live 2026 data pack size did not match the expected verified archive.');
        }
        reader = response.body?.getReader?.();
        if (!reader) throw new Error('The TeX Live 2026 data server returned an empty response.');

        handle = await fsp.open(temp, 'wx', 0o600);
        const hasher = crypto.createHash('sha512');
        let total = 0;
        let lastReport = 0;

        for (;;) {
          const { done, value } = await reader.read();
          requestSignal.throwIfAborted();
          if (done) break;
          const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          total += chunk.length;
          if (total > this.dataPack.bytes) {
            throw new Error('The downloaded TeX Live 2026 data pack exceeded its verified byte limit.');
          }
          hasher.update(chunk);
          await handle.write(chunk, 0, chunk.length, null);
          const now = Date.now();
          if (now - lastReport >= 150 || total === this.dataPack.bytes) {
            lastReport = now;
            onProgress?.({ phase: 'downloading', loaded: total, total: this.dataPack.bytes });
          }
        }

        if (total !== this.dataPack.bytes) {
          throw new Error(`The TeX Live 2026 data pack download was incomplete (${total} of ${this.dataPack.bytes} bytes).`);
        }

        onProgress?.({ phase: 'verifying', loaded: total, total: this.dataPack.bytes });
        const digest = hasher.digest('hex');
        if (digest !== this.dataPack.sha512) {
          throw new Error('The downloaded TeX Live 2026 data pack failed its SHA-512 integrity verification.');
        }

        await handle.sync().catch(err => {
          if (!['EINVAL', 'EPERM', 'ENOTSUP'].includes(err?.code)) throw err;
        });
        await handle.close();
        handle = undefined;

        await renameWithRetryAsync(temp, destination);
        temp = null;
        await atomicWriteJson(this._manifestPath(), {
          id: this.dataPack.id,
          fileName: this.dataPack.fileName,
          bytes: this.dataPack.bytes,
          sha512: this.dataPack.sha512,
          sha256: this.dataPack.sha256,
          verifiedAt: new Date().toISOString(),
        });

        clearActive();
        onProgress?.({ phase: 'ready', loaded: this.dataPack.bytes, total: this.dataPack.bytes });
        return { ok: true, downloaded: true, ...(await this.status()) };
      } catch (error) {
        if (reader) {
          await reader.cancel().catch(() => {});
          try { reader.releaseLock(); } catch {}
          reader = undefined;
        } else if (response) {
          await response.body?.cancel?.().catch(() => {});
        }
        if (handle) {
          await handle.close().catch(() => {});
          handle = undefined;
        }
        if (temp) {
          await fsp.unlink(temp).catch(() => {});
          temp = null;
        }
        clearActive();
        const cancelled = controller.signal.aborted;
        const message = cancelled
          ? 'TeX Live 2026 data pack download was cancelled.'
          : (error?.name === 'TimeoutError'
            ? 'The TeX Live 2026 data pack download timed out. Try again when your connection is stable.'
            : String(error?.message || error));
        onProgress?.({ phase: 'error', loaded: 0, total: this.dataPack.bytes, error: message });
        return { ...(await this.status()), ok: false, cancelled, error: message };
      } finally {
        if (reader) try { reader.releaseLock(); } catch {}
        if (handle) await handle.close().catch(() => {});
        if (temp) await fsp.unlink(temp).catch(() => {});
        clearActive();
      }
    })();

    this._activeDownload = work;
    return work;
  }
}

module.exports = { TexEngineManager, BUSYTEX_DATA_PACK };
