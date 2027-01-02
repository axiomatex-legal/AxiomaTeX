'use strict';
/**
 * Deterministically rebuild all AxiomaTeX raster app icons, Windows ICO,
 * and Microsoft Store MSIX/APPX tile assets directly from desktop/icon.svg
 * using the repository's bundled Electron Chromium Skia renderer.
 *
 * Requires zero external tools (no Python, Inkscape, or Pillow).
 * Usage:
 *   node tools/generate-brand-icons.cjs
 *   node tools/generate-brand-icons.cjs --store-assets "E:\path\to\Store-Assets"
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { Data } = require('resedit');

const ROOT = path.resolve(__dirname, '..');
const MASTER_SVG = path.join(ROOT, 'desktop', 'icon.svg');
const ASSETS_DIR = path.join(ROOT, 'app', 'src', 'main', 'assets');
const APPX_DIR = path.join(ROOT, 'desktop', 'appx');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// Exact Microsoft Store tile dimensions and centered icon footprints
const APPX_TILES = [
  { name: 'StoreLogo.png', width: 50, height: 50, iconSize: 42 },
  { name: 'Square44x44Logo.png', width: 44, height: 44, iconSize: 40 },
  { name: 'Square150x150Logo.png', width: 150, height: 150, iconSize: 120 },
  { name: 'Wide310x150Logo.png', width: 310, height: 150, iconSize: 120 },
  { name: 'LargeTile.png', width: 310, height: 310, iconSize: 220 },
];

function resolveElectronBinary() {
  const electronMod = require('electron');
  if (typeof electronMod === 'string' && fs.existsSync(electronMod)) return electronMod;
  const fallback = path.join(
    ROOT,
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
  );
  if (!fs.existsSync(fallback)) {
    throw new Error(`Bundled Electron binary not found at ${fallback}`);
  }
  return fallback;
}

function packPngIco(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);     // reserved
  header.writeUInt16LE(1, 2);     // type = 1 (ICO)
  header.writeUInt16LE(count, 4); // image count

  let offset = headerSize;
  const parts = [header];
  for (let i = 0; i < count; i++) {
    const { size, buffer } = entries[i];
    const base = 6 + i * 16;
    header[base] = size >= 256 ? 0 : size;     // bWidth (0 means 256)
    header[base + 1] = size >= 256 ? 0 : size; // bHeight (0 means 256)
    header[base + 2] = 0;                      // bColorCount
    header[base + 3] = 0;                      // bReserved
    header.writeUInt16LE(1, base + 4);         // wPlanes
    header.writeUInt16LE(32, base + 6);        // wBitCount
    header.writeUInt32LE(buffer.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += buffer.length;
    parts.push(buffer);
  }
  return Buffer.concat(parts);
}

function verifyPng(filePath, expectedWidth, expectedHeight) {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error(`Invalid PNG header in ${filePath}`);
  }
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const colorType = buf[25];
  if (w !== expectedWidth || h !== expectedHeight) {
    throw new Error(`PNG dimension mismatch in ${filePath}: expected ${expectedWidth}x${expectedHeight}, got ${w}x${h}`);
  }
  if (colorType !== 6) {
    throw new Error(`Expected 32-bit RGBA PNG (colorType=6) in ${filePath}, got ${colorType}`);
  }
}

function resolveExistingRealPath(targetPath, pathMod) {
  const resolved = pathMod.resolve(targetPath);
  const tail = [];
  let cursor = resolved;
  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return tail.length ? pathMod.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = pathMod.dirname(cursor);
      if (parent === cursor) return resolved;
      tail.push(pathMod.basename(cursor));
      cursor = parent;
    }
  }
}

function isPathInsideRoot(targetPath, rootPath = ROOT, platform = process.platform) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const resolvePath = platform === process.platform
    ? p => resolveExistingRealPath(p, pathMod)
    : p => pathMod.resolve(p);
  let target = resolvePath(targetPath);
  let root = resolvePath(rootPath);
  if (platform === 'win32') {
    target = target.toLowerCase();
    root = root.toLowerCase();
  }
  const rel = pathMod.relative(root, target);
  return rel === '' || (!rel.startsWith('..' + pathMod.sep) && rel !== '..' && !pathMod.isAbsolute(rel));
}

function parseStoreAssetsArg(argv = process.argv, root = ROOT, platform = process.platform) {
  const idx = argv.indexOf('--store-assets');
  if (idx === -1) return null;
  const target = argv[idx + 1];
  if (!target) throw new Error('--store-assets requires a target directory path');
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const resolved = pathMod.resolve(target);
  if (isPathInsideRoot(resolved, root, platform)) {
    throw new Error('Refusing to emit Store marketing artwork inside 1-Active-Workspace');
  }
  return resolved;
}

function buildElectronSpawnEnv(baseEnv = process.env, extra = {}) {
  const env = { ...baseEnv, ...extra };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key];
  }
  return env;
}

function main() {
  if (!fs.existsSync(MASTER_SVG)) {
    throw new Error(`Master SVG not found: ${MASTER_SVG}`);
  }
  const svgText = fs.readFileSync(MASTER_SVG, 'utf8');
  const storeAssetsDir = parseStoreAssetsArg();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-brand-gen-'));
  try {
    const jobs = [
      { key: 'icon-512', width: 512, height: 512, iconSize: 512, bg: null },
      ...ICO_SIZES.map(size => ({ key: `ico-${size}`, width: size, height: size, iconSize: size, bg: null })),
      ...APPX_TILES.map(t => ({ key: `appx-${t.name}`, width: t.width, height: t.height, iconSize: t.iconSize, bg: null })),
    ];
    if (storeAssetsDir) {
      jobs.push(
        { key: 'store-dark-box', width: 1080, height: 1080, iconSize: 720, bg: '#1d161e' },
        { key: 'store-dark-poster', width: 720, height: 1080, iconSize: 540, bg: '#1d161e' },
        { key: 'store-light-box', width: 1080, height: 1080, iconSize: 720, bg: '#f3f1f3' },
        { key: 'store-light-poster', width: 720, height: 1080, iconSize: 540, bg: '#f3f1f3' }
      );
    }

    const dataPath = path.join(tempDir, 'jobs.json');
    const outPath = path.join(tempDir, 'results.json');
    const htmlPath = path.join(tempDir, 'rasterize.html');
    const mainPath = path.join(tempDir, 'electron-main.cjs');

    fs.writeFileSync(dataPath, JSON.stringify({ svgText, jobs, outPath }));
    fs.writeFileSync(htmlPath, `<!doctype html>
<html><head><meta charset="utf-8"></head><body><script>
const { ipcRenderer } = require('electron');
const fs = require('node:fs');

function loadSvg(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode SVG master'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

(async () => {
  const { svgText, jobs, outPath } = JSON.parse(fs.readFileSync(process.env.GEN_DATA, 'utf8'));
  // Supersample raster source at 1024x1024 for clean downsampling to small ICO/tile sizes
  const svgImg = await loadSvg(svgText);
  const superCanvas = document.createElement('canvas');
  superCanvas.width = 1024;
  superCanvas.height = 1024;
  const sctx = superCanvas.getContext('2d');
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(svgImg, 0, 0, 1024, 1024);

  const outputs = {};
  for (const job of jobs) {
    const c = document.createElement('canvas');
    c.width = job.width;
    c.height = job.height;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (job.bg) {
      ctx.fillStyle = job.bg;
      ctx.fillRect(0, 0, job.width, job.height);
    } else {
      ctx.clearRect(0, 0, job.width, job.height);
    }
    const dx = Math.round((job.width - job.iconSize) / 2);
    const dy = Math.round((job.height - job.iconSize) / 2);
    // Use direct SVG for large sizes (>=128) and supersampled 1024->target for crisp small sizes
    const source = job.iconSize >= 128 ? svgImg : superCanvas;
    ctx.drawImage(source, dx, dy, job.iconSize, job.iconSize);
    outputs[job.key] = c.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '');
  }
  fs.writeFileSync(outPath, JSON.stringify(outputs));
  ipcRenderer.send('done');
})().catch(err => ipcRenderer.send('err', String(err && err.stack || err)));
</script></body></html>`);

    fs.writeFileSync(mainPath, `'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(process.env.GEN_TEMP, 'user-data'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 64, height: 64, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false }
  });
  ipcMain.once('done', () => app.quit());
  ipcMain.once('err', (_e, msg) => { console.error(msg); app.exit(1); });
  await win.loadFile(process.env.GEN_HTML);
});
`);

    const electronExe = resolveElectronBinary();
    const run = cp.spawnSync(electronExe, [mainPath], {
      env: buildElectronSpawnEnv(process.env, { GEN_DATA: dataPath, GEN_HTML: htmlPath, GEN_TEMP: tempDir }),
      encoding: 'utf8',
      timeout: 30000,
    });
    if (run.status !== 0) {
      throw new Error(`Electron rasterizer failed (status=${run.status}): ${run.stderr || run.stdout}`);
    }

    const results = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    const getBuf = key => Buffer.from(results[key], 'base64');

    // 1. Write 512x512 desktop/icon.png and sync brand-icon.svg & brand-icon.png
    const icon512 = getBuf('icon-512');
    const desktopPng = path.join(ROOT, 'desktop', 'icon.png');
    const assetPng = path.join(ASSETS_DIR, 'brand-icon.png');
    const assetSvg = path.join(ASSETS_DIR, 'brand-icon.svg');
    fs.writeFileSync(desktopPng, icon512);
    fs.writeFileSync(assetPng, icon512);
    fs.copyFileSync(MASTER_SVG, assetSvg);

    verifyPng(desktopPng, 512, 512);
    verifyPng(assetPng, 512, 512);
    if (Buffer.compare(fs.readFileSync(MASTER_SVG), fs.readFileSync(assetSvg)) !== 0) {
      throw new Error('SVG parity mismatch between desktop/icon.svg and app/src/main/assets/brand-icon.svg');
    }
    if (Buffer.compare(fs.readFileSync(desktopPng), fs.readFileSync(assetPng)) !== 0) {
      throw new Error('PNG parity mismatch between desktop/icon.png and app/src/main/assets/brand-icon.png');
    }

    // 2. Pack multi-size Windows ICO and round-trip verify with resedit
    const icoEntries = ICO_SIZES.map(size => ({ size, buffer: getBuf(`ico-${size}`) }));
    const icoBuf = packPngIco(icoEntries);
    const icoPath = path.join(ROOT, 'desktop', 'icon.ico');
    fs.writeFileSync(icoPath, icoBuf);

    const parsedIco = Data.IconFile.from(fs.readFileSync(icoPath));
    const parsedSizes = parsedIco.icons.map(icon => icon.width || icon.data.width || icon.data.bitmapInfo?.width);
    if (JSON.stringify(parsedSizes) !== JSON.stringify(ICO_SIZES)) {
      throw new Error(`ICO verification failed: expected ${ICO_SIZES.join(',')}, parsed ${parsedSizes.join(',')}`);
    }

    // 3. Write and verify all 5 Microsoft Store desktop/appx/*.png tiles
    fs.mkdirSync(APPX_DIR, { recursive: true });
    for (const tile of APPX_TILES) {
      const dest = path.join(APPX_DIR, tile.name);
      fs.writeFileSync(dest, getBuf(`appx-${tile.name}`));
      verifyPng(dest, tile.width, tile.height);
    }

    // 4. Optional Store marketing artwork outside 1-Active-Workspace
    if (storeAssetsDir) {
      const darkDir = path.join(storeAssetsDir, 'Simple-Dark');
      const lightDir = path.join(storeAssetsDir, 'Simple-Light');
      fs.mkdirSync(darkDir, { recursive: true });
      fs.mkdirSync(lightDir, { recursive: true });
      fs.writeFileSync(path.join(darkDir, 'AxiomaTeX-Store-BoxArt-1080x1080.png'), getBuf('store-dark-box'));
      fs.writeFileSync(path.join(darkDir, 'AxiomaTeX-Store-Poster-720x1080.png'), getBuf('store-dark-poster'));
      fs.writeFileSync(path.join(lightDir, 'AxiomaTeX-Store-BoxArt-1080x1080.png'), getBuf('store-light-box'));
      fs.writeFileSync(path.join(lightDir, 'AxiomaTeX-Store-Poster-720x1080.png'), getBuf('store-light-poster'));
      verifyPng(path.join(darkDir, 'AxiomaTeX-Store-BoxArt-1080x1080.png'), 1080, 1080);
      verifyPng(path.join(darkDir, 'AxiomaTeX-Store-Poster-720x1080.png'), 720, 1080);
      verifyPng(path.join(lightDir, 'AxiomaTeX-Store-BoxArt-1080x1080.png'), 1080, 1080);
      verifyPng(path.join(lightDir, 'AxiomaTeX-Store-Poster-720x1080.png'), 720, 1080);
    }

    console.log(
      `Generated & verified brand-icon.svg, 512x512 PNGs, Windows ICO (${ICO_SIZES.join(', ')}), and ${APPX_TILES.length} MSIX tiles` +
      (storeAssetsDir ? ` + Store marketing art in ${storeAssetsDir}` : '')
    );
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
}

if (require.main === module) {
  main();
}

module.exports = { isPathInsideRoot, parseStoreAssetsArg, buildElectronSpawnEnv };
