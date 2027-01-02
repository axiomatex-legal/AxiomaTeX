/** Dedicated TeXyoN two-tier live raster preview controller.
 * Tier 1: Paints TeXyoN's zero-copy ImageBitmaps synchronously onto persistent
 * `.pdf-page > canvas` elements (< 0.5 ms, zero DOM teardown, zero scroll jump)
 * with immediate native SyncTeX support and on-demand scroll/zoom rasterization.
 * Tier 2: Optionally hydrates invisible PDF.js TextLayer + Highlights overlays
 * onto the exact same pages without flashing or replacing canvases.
 * Leaves `paged-pdf-preview.mjs` 100% untouched for PDFLaTeX/XeLaTeX/LuaLaTeX. */

import {closeTexyonRasters} from './tex/texyon-engine.mjs';
import {installPDFTextLayerSelectionGuard} from './pdf-sync.mjs';

const MAX_BACKING_PIXELS = 15900000;
const SCALE_TOLERANCE = 0.04;

function isCancelError(error) {
  return ['RenderingCancelledException', 'AbortException'].includes(error?.name);
}

/** Construct a PDF.js PageViewport-compatible geometry adapter from big points.
 * PDF coordinates use bottom-left origin; viewport coordinates use top-left. */
export function createPageViewport(widthBp, heightBp, cssScale) {
  const wBp = Math.max(1, Number(widthBp) || 419.53);
  const hBp = Math.max(1, Number(heightBp) || 595.28);
  const scale = Math.max(0.05, Number(cssScale) || 1);
  return {
    width: wBp * scale,
    height: hBp * scale,
    scale,
    rotation: 0,
    viewBox: [0, 0, wBp, hBp],
    convertToPdfPoint(vx, vy) {
      return [vx / scale, hBp - (vy / scale)];
    },
    convertToViewportPoint(px, py) {
      return [px * scale, (hBp - py) * scale];
    },
  };
}

/** Compute bounded Retina raster scale (pixels per big point) for a page size. */
export function computeRasterScale(widthPx, widthBp, heightBp, devicePixelRatio = 1) {
  const wPx = Math.max(1, Number(widthPx) || 1);
  const wBp = Math.max(1, Number(widthBp) || 419.53);
  const hBp = Math.max(1, Number(heightBp) || 595.28);
  const cssScale = wPx / wBp;
  const cssH = hBp * cssScale;
  const maxDpr = Math.sqrt(MAX_BACKING_PIXELS / Math.max(1, wPx * cssH));
  const dpr = Math.min(Math.max(1, Number(devicePixelRatio) || 1), 2, maxDpr);
  return Math.min(4, Math.max(0.25, cssScale * dpr));
}

export function createTexyonLivePreview({
  typesetter,
  container,
  scrollRoot,
  pageLabelPrefix = 'Typeset note, page ',
  onDocument = () => {},
  onHydratedDocument = () => {},
  onPage = () => {},
  onPageHydrated = () => {},
  onPageViewportChange = () => {},
  onPageRelease = () => {},
  onPageChange = () => {},
  onTailProgress = () => {},
  onEvicted = () => {},
  onError = () => {},
} = {}) {
  if (!typesetter || !container || !scrollRoot) {
    throw TypeError('A TeXyoN live preview needs its typesetter, container, and scroll root.');
  }
  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis;

  let destroyed = false;
  let mounted = false;
  let sessionRev = 0;
  let frameRev = 0;
  let tailRev = 0;
  let hydrateRev = 0;
  let tailTimer = null;
  let rafScroll = 0;
  let observer = null;
  let abort = null;
  let activeSlotKey = '';
  let activeCompileToken = 0;
  let activeWidth = 600;
  let activeViewMode = 'continuous-width';
  let activeViewportHeight = 0;
  let activeZoom = 1;
  let activeSinglePage = 1;
  let lastReportedPage = 0;
  let activeContext = null;
  let hydratedPdf = null;
  let hydratedBytes = null;
  let hydratedDocSource = '';
  let hydratedDocId = '';
  const activeLayers = new Set();
  const visibleSet = new Set();
  const records = []; // index 0..pageCount-1
  const pendingRasterPages = new Set();
  let activeRasterPump = null;

  function hasCurrentRasterPump() {
    return Boolean(activeRasterPump && activeRasterPump.rev === sessionRev && activeRasterPump.fRev === frameRev);
  }

  function dpr() {
    return Math.min(2, Math.max(1, Number(win.devicePixelRatio) || 1));
  }

  function clearTextLayer(record, { keepPromise = false } = {}) {
    if (!record) return;
    if (record.layer) {
      try { record.layer.cancel(); } catch {}
      activeLayers.delete(record.layer);
      record.layer = null;
    }
    record.hydrated = false;
    if (!keepPromise) record.hydratePromise = null;
    record.textLayer.replaceChildren();
    record.textLayer.style.removeProperty('width');
    record.textLayer.style.removeProperty('height');
    record.textLayer.removeAttribute('data-main-rotation');
  }

  function disposeHydration() {
    hydrateRev++;
    for (const layer of activeLayers) {
      try { layer.cancel(); } catch {}
    }
    activeLayers.clear();
    for (const record of records) clearTextLayer(record);
    const pdf = hydratedPdf;
    hydratedPdf = null;
    hydratedBytes = null;
    hydratedDocSource = '';
    hydratedDocId = '';
    if (pdf) pdf.destroy().catch(() => {});
  }

  function computePageCssScale(wBp, hBp, widthPx = activeWidth, viewMode = activeViewMode, viewportHeight = activeViewportHeight, zoom = activeZoom) {
    const w = Math.max(1, Number(wBp) || 419.53);
    const h = Math.max(1, Number(hBp) || 595.28);
    if (viewMode === 'single-page') {
      const z = Math.max(0.25, Math.min(4, Number(zoom) || 1));
      const baseAvailW = Math.max(180, Math.max(1, Number(widthPx) || activeWidth || 600) / z);
      const availH = Math.max(160, (Number(viewportHeight) || scrollRoot.clientHeight || 520) - 32);
      return Math.max(0.2, Math.min(baseAvailW / w, availH / h)) * z;
    }
    return Math.max(1, Number(widthPx) || 1) / w;
  }

  function currentPage() {
    if (!records.length) return 1;
    if (activeViewMode === 'single-page') {
      return Math.min(records.length, Math.max(1, activeSinglePage));
    }
    const bounds = scrollRoot.getBoundingClientRect();
    let winner = 1;
    let distance = Infinity;
    for (const record of records) {
      const rect = record.wrapper.getBoundingClientRect();
      const delta = Math.abs(Math.max(rect.top - bounds.bottom, bounds.top - rect.bottom, 0));
      if (delta < distance) {
        winner = record.number;
        distance = delta;
      }
      if (delta === 0) break;
    }
    return winner;
  }

  function getVisibleIndices() {
    if (!records.length) return [0];
    if (activeViewMode === 'single-page') {
      return [Math.max(0, Math.min(records.length - 1, activeSinglePage - 1))];
    }
    const valid = [...visibleSet].filter(i => i >= 0 && i < records.length).sort((a, b) => a - b);
    if (valid.length) return valid;
    const center = Math.max(0, Math.min(records.length - 1, currentPage() - 1));
    return center + 1 < records.length ? [center, center + 1] : [center];
  }

  function getViewportRange() {
    if (!records.length) return [0, 1];
    const vis = getVisibleIndices();
    const first = Math.max(0, Math.min(records.length - 1, vis[0]));
    const last = Math.max(first, Math.min(records.length - 1, vis[vis.length - 1]));
    return [first, last];
  }

  function getRasterScale(widthPx = activeWidth, fallbackWidthBp = 419.53, fallbackHeightBp = 595.28, opts = {}) {
    const wPx = Math.max(1, Number(widthPx) || activeWidth || 600);
    const mode = opts.viewMode === 'single-page' || opts.viewMode === 'continuous-width' ? opts.viewMode : activeViewMode;
    const vpH = opts.viewportHeight !== undefined ? Number(opts.viewportHeight) || 0 : activeViewportHeight;
    const z = opts.zoom !== undefined ? Number(opts.zoom) || 1 : activeZoom;
    let maxW = fallbackWidthBp;
    let maxH = fallbackHeightBp;
    if (records.length) {
      let maxArea = -1;
      for (const r of records) {
        const area = r.sizeBp[0] * r.sizeBp[1];
        if (area >= maxArea) {
          maxArea = area;
          maxW = r.sizeBp[0];
          maxH = r.sizeBp[1];
        }
      }
    }
    const cssScale = computePageCssScale(maxW, maxH, wPx, mode, vpH, z);
    return computeRasterScale(maxW * cssScale, maxW, maxH, dpr());
  }

  function applyRecordGeometry(record, widthBp, heightBp, widthPx) {
    const wBp = Math.max(1, Number(widthBp) || 419.53);
    const hBp = Math.max(1, Number(heightBp) || 595.28);
    const cssScale = computePageCssScale(wBp, hBp, widthPx);
    const viewport = createPageViewport(wBp, hBp, cssScale);
    const targetScale = computeRasterScale(viewport.width, wBp, hBp, dpr());
    record.sizeBp = [wBp, hBp];
    record.cssScale = cssScale;
    record.viewport = viewport;
    record.targetRasterScale = targetScale;
    const wStr = viewport.width + 'px';
    const hStr = viewport.height + 'px';
    const sStr = String(cssScale);
    if (record.wrapper.style.width !== wStr) record.wrapper.style.width = wStr;
    if (record.wrapper.style.height !== hStr) record.wrapper.style.height = hStr;
    if (record.wrapper.style.getPropertyValue('--total-scale-factor') !== sStr) {
      record.wrapper.style.setProperty('--total-scale-factor', sStr);
      record.wrapper.style.setProperty('--scale-factor', sStr);
    }
    if (record.canvas.style.width !== wStr) record.canvas.style.width = wStr;
    if (record.canvas.style.height !== hStr) record.canvas.style.height = hStr;
    record.view.viewport = viewport;
    return viewport;
  }

  function syncSinglePageVisibility({ emit = true } = {}) {
    if (!records.length) return;
    if (activeViewMode === 'single-page') {
      activeSinglePage = Math.min(records.length, Math.max(1, activeSinglePage));
      for (const rec of records) rec.wrapper.hidden = rec.number !== activeSinglePage;
      visibleSet.clear();
      visibleSet.add(activeSinglePage - 1);
      if (emit) {
        lastReportedPage = activeSinglePage;
        onPageChange(activeSinglePage, records.length);
      }
    } else {
      for (const rec of records) rec.wrapper.hidden = false;
      if (emit) {
        const cur = currentPage();
        lastReportedPage = cur;
        onPageChange(cur, records.length);
      }
    }
  }

  function createRecord(index, sizeBp, widthPx, context) {
    const number = index + 1;
    const wrapper = doc.createElement('div');
    wrapper.className = 'pdf-page';
    wrapper.dataset.page = String(number);
    wrapper.dataset.rendered = 'false';
    wrapper.setAttribute('role', 'document');
    wrapper.setAttribute('aria-label', pageLabelPrefix + number);
    wrapper.setAttribute('aria-busy', 'true');

    const canvas = doc.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.background = 'transparent';

    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer pdf-text-layer';
    textLayer.setAttribute('aria-label', 'Selectable PDF text. Double-click a word to edit its source.');

    wrapper.append(canvas, textLayer);

    const record = {
      index,
      number,
      wrapper,
      canvas,
      textLayer,
      sizeBp: [419.53, 595.28],
      cssScale: 1,
      viewport: null,
      targetRasterScale: 1,
      paintedScale: 0,
      painted: false,
      needsRaster: true,
      hydrated: false,
      layer: null,
      hydratePromise: null,
      documentContext: context,
      view: null,
    };
    record.view = {
      wrapper,
      canvas,
      textLayer,
      textDivs: [],
      content: null,
      viewport: null,
      pageNumber: number,
      documentContext: context,
    };
    applyRecordGeometry(record, sizeBp?.[0], sizeBp?.[1], widthPx);
    return record;
  }

  function paintBitmap(record, bitmap, scale) {
    if (!record || !bitmap || !(bitmap.width > 0) || !(bitmap.height > 0)) return false;
    const canvas = record.canvas;
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    record.painted = true;
    record.paintedScale = Number(scale) || record.targetRasterScale;
    record.needsRaster = false;
    record.wrapper.dataset.rendered = 'true';
    record.wrapper.setAttribute('aria-busy', 'false');
    return true;
  }

  function ensureObservers() {
    if (abort) return;
    abort = new AbortController();
    if (win.IntersectionObserver) {
      observer = new win.IntersectionObserver(entries => {
        if (destroyed || !mounted) return;
        for (const entry of entries) {
          const idx = Number(entry.target.dataset.page) - 1;
          if (!Number.isInteger(idx) || idx < 0) continue;
          if (entry.isIntersecting) visibleSet.add(idx);
          else visibleSet.delete(idx);
        }
        queueVisibleRasters();
        queueVisibleHydration();
      }, { root: scrollRoot, rootMargin: '50% 0px' });
      for (const r of records) observer.observe(r.wrapper);
    }
    scrollRoot.addEventListener('scroll', () => {
      if (rafScroll || destroyed || !mounted || activeViewMode === 'single-page') return;
      rafScroll = win.requestAnimationFrame(() => {
        rafScroll = 0;
        if (destroyed || !mounted || activeViewMode === 'single-page') return;
        const cur = currentPage();
        if (cur !== lastReportedPage) {
          lastReportedPage = cur;
          onPageChange(cur, records.length);
        }
        if (!observer) {
          const c = Math.max(0, Math.min(records.length - 1, cur - 1));
          visibleSet.clear();
          visibleSet.add(c);
        }
        queueVisibleRasters();
        queueVisibleHydration();
      });
    }, { passive: true, signal: abort.signal });
  }

  function queueVisibleRasters(extraIndices = []) {
    if (destroyed || !mounted || !activeSlotKey || !records.length) return;
    const vis = getVisibleIndices();
    const candidates = new Set(vis);
    if (vis.length) {
      if (vis[0] > 0) candidates.add(vis[0] - 1);
      if (vis[vis.length - 1] + 1 < records.length) candidates.add(vis[vis.length - 1] + 1);
    }
    for (const idx of extraIndices) {
      if (Number.isInteger(idx) && idx >= 0 && idx < records.length) candidates.add(idx);
    }
    for (const idx of candidates) {
      const rec = records[idx];
      if (!rec) continue;
      if (rec.needsRaster || !rec.painted || Math.abs(rec.paintedScale - rec.targetRasterScale) > SCALE_TOLERANCE) {
        pendingRasterPages.add(idx);
      }
    }
    if (pendingRasterPages.size && !hasCurrentRasterPump()) {
      void pumpRasters();
    }
  }

  async function pumpRasters() {
    if (destroyed || !mounted || !activeSlotKey || hasCurrentRasterPump()) return;
    const rev = sessionRev;
    const fRev = frameRev;
    const slotKey = activeSlotKey;
    const token = activeCompileToken;
    const pumpToken = { rev, fRev };
    activeRasterPump = pumpToken;
    const isCurrentFrame = () => !destroyed && mounted && rev === sessionRev && fRev === frameRev && activeSlotKey === slotKey && activeCompileToken === token;
    try {
      while (isCurrentFrame() && pendingRasterPages.size) {
        const batch = [...pendingRasterPages].filter(i => i >= 0 && i < records.length);
        pendingRasterPages.clear();
        if (!batch.length) break;
        // Group pages by rounded targetRasterScale so mixed-width pages raster at exact DPI.
        const byScale = new Map();
        for (const idx of batch) {
          const rec = records[idx];
          if (!rec) continue;
          const key = rec.targetRasterScale.toFixed(3);
          if (!byScale.has(key)) byScale.set(key, { scale: rec.targetRasterScale, indices: [] });
          byScale.get(key).indices.push(idx);
        }
        for (const { scale, indices } of byScale.values()) {
          if (!isCurrentFrame()) break;
          const res = await typesetter.rasterTeXyoNPages(slotKey, indices, scale, {
            isCurrent: isCurrentFrame,
          });
          try {
            if (!isCurrentFrame()) return;
            if (res?.evicted) {
              onEvicted(slotKey);
              return;
            }
            if (Array.isArray(res?.rasters)) {
              for (const item of res.rasters) {
                const rec = records[item?.index];
                const itemScale = Number(item?.scale) || scale;
                if (rec && item?.bitmap) {
                  if (Math.abs(itemScale - rec.targetRasterScale) <= SCALE_TOLERANCE) {
                    paintBitmap(rec, item.bitmap, itemScale);
                  } else if (rec.needsRaster || !rec.painted || Math.abs(rec.paintedScale - rec.targetRasterScale) > SCALE_TOLERANCE) {
                    pendingRasterPages.add(rec.index);
                  }
                }
              }
            }
          } finally {
            closeTexyonRasters(res?.rasters);
          }
        }
      }
    } catch (error) {
      if (isCurrentFrame()) onError(error);
    } finally {
      if (activeRasterPump === pumpToken) activeRasterPump = null;
      if (!destroyed && mounted && activeSlotKey && pendingRasterPages.size && !hasCurrentRasterPump()) {
        void pumpRasters();
      }
    }
  }

  function syncRecordList(targetCount, sizes = [], context = activeContext, { allowShrink = true } = {}) {
    if (!(targetCount > 0)) return [];
    const fallbackSize = sizes[0] || records[0]?.sizeBp || [419.53, 595.28];
    if (allowShrink) {
      while (records.length > targetCount) {
        const removed = records.pop();
        clearTextLayer(removed);
        observer?.unobserve(removed.wrapper);
        visibleSet.delete(removed.index);
        onPageRelease(removed.number);
        removed.canvas.width = removed.canvas.height = 0;
        removed.wrapper.remove();
      }
    }
    const newlyAdded = [];
    for (let i = 0; i < targetCount; i++) {
      const sizeBp = sizes[i] || fallbackSize;
      if (i < records.length) {
        const rec = records[i];
        const prevW = rec.sizeBp[0], prevH = rec.sizeBp[1], prevScale = rec.targetRasterScale;
        applyRecordGeometry(rec, sizeBp[0], sizeBp[1], activeWidth);
        if (Math.abs(prevW - rec.sizeBp[0]) > 0.1 || Math.abs(prevH - rec.sizeBp[1]) > 0.1 || Math.abs(prevScale - rec.targetRasterScale) > SCALE_TOLERANCE) {
          rec.needsRaster = true;
          onPageViewportChange(rec.number, rec.viewport, rec.view, rec.hydrated);
        }
      } else {
        const rec = createRecord(i, sizeBp, activeWidth, context);
        records.push(rec);
        container.append(rec.wrapper);
        observer?.observe(rec.wrapper);
        newlyAdded.push(rec);
      }
    }
    for (const rec of newlyAdded) onPage(rec.view);
    for (const idx of [...visibleSet]) {
      if (idx >= records.length) visibleSet.delete(idx);
    }
    syncSinglePageVisibility({ emit: true });
    return newlyAdded;
  }

  function scheduleContinueTail() {
    clearTimeout(tailTimer);
    tailTimer = null;
    if (destroyed || !mounted || !activeSlotKey || hydratedPdf) return;
    const rev = sessionRev;
    const fRev = frameRev;
    const tRev = tailRev;
    const slotKey = activeSlotKey;
    const token = activeCompileToken;
    const isCurrentTail = () => !destroyed && mounted && rev === sessionRev && fRev === frameRev && tRev === tailRev && !hydratedPdf && activeSlotKey === slotKey && activeCompileToken === token;
    tailTimer = setTimeout(async () => {
      tailTimer = null;
      if (!isCurrentTail()) return;
      let tailRasters = null;
      try {
        const res = await typesetter.continueTeXyoNTail(slotKey, {
          isCurrent: isCurrentTail,
        });
        tailRasters = res?.result?.rasters || null;
        if (!isCurrentTail()) return;
        if (res?.evicted) {
          onEvicted(slotKey);
          return;
        }
        const tail = res?.result;
        if (!tail) return;
        const tailCount = Number(tail.pageCount) || 0;
        const tailSizes = Array.isArray(tail.pageSizes) ? tail.pageSizes : [];
        if (tailCount > 0) {
          syncRecordList(tailCount, tailSizes, activeContext, { allowShrink: !tail.tailPending });
          try {
            onTailProgress({
              slotKey,
              compileToken: token,
              pageCount: records.length,
              pageSizes: records.map(rec => [...rec.sizeBp]),
              tailPending: Boolean(tail.tailPending),
            });
          } catch {}
          if (!isCurrentTail()) return;
        }
        const paintedTail = new Set();
        if (Array.isArray(tail.rasters)) {
          for (const item of tail.rasters) {
            const rec = records[item?.index];
            const itemScale = Number(item?.scale) || 0;
            if (rec && item?.bitmap && (itemScale === 0 || Math.abs(itemScale - rec.targetRasterScale) <= SCALE_TOLERANCE)) {
              if (paintBitmap(rec, item.bitmap, itemScale || rec.targetRasterScale)) paintedTail.add(rec.index);
            }
          }
        }
        if (Array.isArray(tail.changed)) {
          for (const idx of tail.changed) {
            const rec = records[idx];
            if (rec && !paintedTail.has(idx)) rec.needsRaster = true;
          }
        }
        queueVisibleRasters();
        if (tail.tailPending) scheduleContinueTail();
      } catch {} finally {
        closeTexyonRasters(tailRasters);
      }
    }, 24);
  }

  async function hydrateRecordPage(record, pdf, rev) {
    if (!record || !pdf || record.hydrated || record.hydratePromise) return record?.hydratePromise || null;
    if (destroyed || !mounted || rev !== hydrateRev || hydratedPdf !== pdf) return null;
    let settled = false;
    let promise;
    promise = (async () => {
      let page = null;
      try {
        if (destroyed || !mounted || rev !== hydrateRev || hydratedPdf !== pdf) return null;
        page = await pdf.getPage(record.number);
        if (destroyed || !mounted || rev !== hydrateRev || hydratedPdf !== pdf) return null;
        const natural = page.getViewport({ scale: 1 });
        // Populate embedded PDF fonts via getOperatorList before building TextLayer
        // so selectable spans align precisely with TeXyoN's rasterized ink.
        const [content] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
        if (destroyed || !mounted || rev !== hydrateRev || hydratedPdf !== pdf) return null;
        for (const [name, style] of Object.entries(content.styles)) {
          try {
            const font = page.commonObjs.get(name);
            if (font?.loadedName && !font.isType3Font) style.fontFamily = '"' + font.loadedName + '"';
          } catch {}
        }
        if (doc.fonts && doc.fonts.status !== 'loaded') await doc.fonts.ready;
        if (destroyed || !mounted || rev !== hydrateRev || hydratedPdf !== pdf) return null;
        // Compute viewport from the live activeWidth right before mounting TextLayer
        // so any rescale() during getTextContent/getOperatorList/fonts.ready is honored.
        let cssScale = computePageCssScale(natural.width, natural.height, activeWidth);
        let cssViewport = page.getViewport({ scale: cssScale });
        clearTextLayer(record, { keepPromise: true });
        const layer = new typesetter.pdfjs.TextLayer({
          textContentSource: content,
          container: record.textLayer,
          viewport: cssViewport,
        });
        activeLayers.add(layer);
        record.layer = layer;
        try {
          await layer.render();
        } finally {
          activeLayers.delete(layer);
        }
        if (destroyed || !mounted || rev !== hydrateRev || hydratedPdf !== pdf) {
          if (record.layer === layer) {
            clearTextLayer(record, { keepPromise: record.hydratePromise !== promise });
          }
          return null;
        }
        installPDFTextLayerSelectionGuard(record.textLayer);
        // If rescale() changed activeWidth/viewMode while layer.render() was awaiting, sync
        // the newly rendered layer and viewport to the latest geometry before publishing.
        const latestScale = computePageCssScale(natural.width, natural.height, activeWidth);
        if (Math.abs(latestScale - cssScale) > 1e-4) {
          cssScale = latestScale;
          cssViewport = page.getViewport({ scale: cssScale });
          if (typeof layer.update === 'function') {
            try { layer.update({ viewport: cssViewport }); } catch {}
          }
        }
        record.hydrated = true;
        record.viewport = cssViewport;
        record.cssScale = cssScale;
        record.view.viewport = cssViewport;
        record.view.content = content;
        record.view.textDivs = layer.textDivs;
        record.view.documentContext = activeContext;
        onPageHydrated(record.view);
        return record.view;
      } catch (error) {
        if (!isCancelError(error) && !destroyed && mounted && rev === hydrateRev && record.hydratePromise === promise) {
          clearTextLayer(record, { keepPromise: true });
        }
        return null;
      } finally {
        settled = true;
        try { page?.cleanup?.(); } catch {}
        if (record.hydratePromise === promise) record.hydratePromise = null;
      }
    })();
    if (!settled) record.hydratePromise = promise;
    return promise;
  }

  function queueVisibleHydration(extraIndices = []) {
    if (destroyed || !mounted || !hydratedPdf || !records.length) return;
    const pdf = hydratedPdf;
    const rev = hydrateRev;
    const vis = getVisibleIndices();
    const targets = new Set(vis);
    if (vis.length) {
      if (vis[0] > 0) targets.add(vis[0] - 1);
      if (vis[vis.length - 1] + 1 < records.length) targets.add(vis[vis.length - 1] + 1);
    }
    for (const idx of extraIndices) {
      if (Number.isInteger(idx) && idx >= 0 && idx < records.length) targets.add(idx);
    }
    for (const idx of targets) {
      const rec = records[idx];
      if (rec && !rec.hydrated && !rec.hydratePromise && rec.number <= pdf.numPages) {
        void hydrateRecordPage(rec, pdf, rev);
      }
    }
  }

  /** Synchronously apply a TeXyoN raster preview frame (NO await before drawImage!).
   * Caller retains ownership of shared `preview.rasters` bitmaps and closes them
   * after all synchronous pane listeners return. */
  function applyPreview(preview, widthPx, context, opts = {}) {
    if (destroyed || !preview) return false;
    const width = Math.max(1, Number(widthPx) || activeWidth || 600);
    const pageCount = Math.max(0, Number(preview.pageCount) || 0);
    if (!pageCount) return false;

    clearTimeout(tailTimer);
    tailTimer = null;

    const wasMounted = mounted && records.length > 0;
    const nextViewMode = opts.viewMode === 'single-page' || opts.viewMode === 'continuous-width' ? opts.viewMode : activeViewMode;
    const nextViewportHeight = opts.viewportHeight !== undefined ? Math.max(0, Math.round(Number(opts.viewportHeight) || 0)) : activeViewportHeight;
    const nextZoom = opts.zoom !== undefined ? Math.max(0.25, Math.min(4, Number(opts.zoom) || 1)) : activeZoom;
    const modeChanged = wasMounted && nextViewMode !== activeViewMode;
    const widthChanged = wasMounted && Math.abs(width - activeWidth) >= 0.5;
    const heightChanged = wasMounted && nextViewMode === 'single-page' && Math.abs(nextViewportHeight - activeViewportHeight) > 1;
    const zoomChanged = wasMounted && nextViewMode === 'single-page' && Math.abs(nextZoom - activeZoom) > 1e-4;
    const layoutChanged = modeChanged || widthChanged || heightChanged || zoomChanged;
    const savedPage = wasMounted ? currentPage() : activeSinglePage;

    const prevSlotKey = activeSlotKey;
    const nextSlotKey = String(preview.slotKey || '');
    const slotChanged = wasMounted && prevSlotKey !== nextSlotKey;
    const sizes = Array.isArray(preview.pageSizes) ? preview.pageSizes : [];
    const contentUnchanged = wasMounted && !slotChanged && records.length === pageCount
      && Array.isArray(preview.changed) && preview.changed.length === 0
      && (!Array.isArray(preview.removed) || preview.removed.length === 0)
      && (!Array.isArray(preview.rasters) || preview.rasters.length === 0)
      && sizes.every((sz, idx) => !sz || !records[idx] || (Math.abs((Number(sz[0]) || 419.53) - records[idx].sizeBp[0]) <= 0.1 && Math.abs((Number(sz[1]) || 595.28) - records[idx].sizeBp[1]) <= 0.1));
    const preserveHydration = Boolean(contentUnchanged && hydratedPdf);
    if (!preserveHydration) disposeHydration();

    activeViewMode = nextViewMode;
    activeViewportHeight = nextViewportHeight;
    activeZoom = nextZoom;
    if (modeChanged && nextViewMode === 'single-page') activeSinglePage = savedPage;
    activeSlotKey = nextSlotKey;
    activeCompileToken = Number(preview.compileToken) || 0;
    frameRev++;
    tailRev++;
    if (slotChanged) sessionRev++;
    activeWidth = width;
    activeContext = context;
    pendingRasterPages.clear();

    if (!wasMounted) {
      visibleSet.clear();
      mounted = true;
      if (nextViewMode === 'single-page' && Number.isFinite(opts.initialPage)) {
        activeSinglePage = Math.min(pageCount, Math.max(1, Math.floor(opts.initialPage)));
      }
    }

    const fallbackSize = sizes[0] || records[0]?.sizeBp || [419.53, 595.28];

    // Shrink trailing pages cleanly, releasing hooks & observers.
    // Defer shrink during an in-progress partial pass (`tailPending`) so
    // scrollHeight never transiently collapses before the full page count arrives.
    if (!preview.tailPending || slotChanged) {
      while (records.length > pageCount) {
        const removed = records.pop();
        clearTextLayer(removed);
        observer?.unobserve(removed.wrapper);
        visibleSet.delete(removed.index);
        onPageRelease(removed.number);
        removed.canvas.width = removed.canvas.height = 0;
        removed.wrapper.remove();
      }
    } else if (records.length > pageCount) {
      for (let i = pageCount; i < records.length; i++) {
        records[i].needsRaster = true;
      }
    }

    // Notify navigation/document listeners BEFORE registering new pages so
    // pdfSync preserves existing persistent pages and highlighter preserves
    // active overlays whenever hydration is retained.
    onDocument(context, { preservePages: wasMounted, preserveHydration });

    // Update existing pages in place and append any newly added trailing pages.
    const newlyAdded = [];
    const initialWrappers = !wasMounted ? [] : null;
    for (let i = 0; i < pageCount; i++) {
      const sizeBp = sizes[i] || fallbackSize;
      if (i < records.length) {
        const rec = records[i];
        const prevW = rec.sizeBp[0];
        const prevH = rec.sizeBp[1];
        const prevCssScale = rec.cssScale;
        const prevScale = rec.targetRasterScale;
        rec.documentContext = context;
        rec.view.documentContext = context;
        if (!preserveHydration) {
          rec.view.content = null;
          rec.view.textDivs = [];
        }
        applyRecordGeometry(rec, sizeBp[0], sizeBp[1], width);
        const sizeOrRasterChanged = Math.abs(prevW - rec.sizeBp[0]) > 0.1 || Math.abs(prevH - rec.sizeBp[1]) > 0.1 || Math.abs(prevScale - rec.targetRasterScale) > SCALE_TOLERANCE;
        const cssScaleChanged = Math.abs(prevCssScale - rec.cssScale) > 1e-4;
        if (slotChanged) {
          rec.painted = false;
          rec.paintedScale = 0;
          rec.needsRaster = true;
          rec.wrapper.dataset.rendered = 'false';
          rec.wrapper.setAttribute('aria-busy', 'true');
          if (rec.canvas.width > 0 && rec.canvas.height > 0) {
            rec.canvas.getContext('2d')?.clearRect(0, 0, rec.canvas.width, rec.canvas.height);
          }
          onPageViewportChange(rec.number, rec.viewport, rec.view, rec.hydrated);
        } else if (sizeOrRasterChanged || cssScaleChanged) {
          if (sizeOrRasterChanged) rec.needsRaster = true;
          if (preserveHydration && rec.layer && typeof rec.layer.update === 'function') {
            try { rec.layer.update({ viewport: rec.viewport }); } catch {}
          }
          onPageViewportChange(rec.number, rec.viewport, rec.view, rec.hydrated);
        }
      } else {
        const rec = createRecord(i, sizeBp, width, context);
        records.push(rec);
        if (initialWrappers) initialWrappers.push(rec.wrapper);
        else {
          container.append(rec.wrapper);
          observer?.observe(rec.wrapper);
        }
        newlyAdded.push(rec);
      }
    }
    if (initialWrappers) container.replaceChildren(...initialWrappers);

    ensureObservers();
    for (const rec of newlyAdded) onPage(rec.view);

    // Synchronously draw every matching live ImageBitmap before yielding.
    const paintedThisFrame = new Set();
    if (Array.isArray(preview.rasters)) {
      for (const item of preview.rasters) {
        const rec = records[item?.index];
        if (!rec || !item?.bitmap || !(item.bitmap.width > 0)) continue;
        const itemScale = Number(item.scale) || preview.scale || 0;
        if (itemScale > 0 && Math.abs(itemScale - rec.targetRasterScale) > SCALE_TOLERANCE) continue;
        if (paintBitmap(rec, item.bitmap, itemScale || rec.targetRasterScale)) {
          paintedThisFrame.add(rec.index);
        }
      }
    }

    // Mark changed pages that were not painted at target scale so on-demand raster refreshes them.
    if (Array.isArray(preview.changed)) {
      for (const idx of preview.changed) {
        const rec = records[idx];
        if (rec && !paintedThisFrame.has(idx)) rec.needsRaster = true;
      }
    }

    // Clamp stale visible indices after shrink and immediately raster any visible gaps.
    for (const idx of [...visibleSet]) {
      if (idx >= records.length) visibleSet.delete(idx);
    }
    syncSinglePageVisibility({ emit: false });
    if (modeChanged) {
      if (nextViewMode === 'single-page') { scrollRoot.scrollTop = 0; scrollRoot.scrollLeft = 0; }
      else { const rec = records[savedPage - 1]; rec?.wrapper.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'auto' }); }
    } else if (!wasMounted && nextViewMode !== 'single-page') {
      if (Number.isFinite(opts.initialScrollTop)) {
        scrollRoot.scrollTop = Math.max(0, opts.initialScrollTop);
        if (Number.isFinite(opts.initialScrollLeft)) scrollRoot.scrollLeft = Math.max(0, opts.initialScrollLeft);
      } else if (Number.isFinite(opts.initialPage) && opts.initialPage > 1) {
        const idx = Math.min(records.length, Math.max(1, Math.floor(opts.initialPage))) - 1;
        const rec = records[idx];
        if (rec) {
          if (typeof rec.wrapper.scrollIntoView === 'function') rec.wrapper.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'auto' });
          else if (Number.isFinite(rec.wrapper.offsetTop)) scrollRoot.scrollTop = Math.max(0, rec.wrapper.offsetTop);
        }
      }
    }
    const reportedPage = activeViewMode === 'single-page' ? activeSinglePage : currentPage();
    lastReportedPage = reportedPage;
    onPageChange(reportedPage, records.length);
    queueVisibleRasters();
    if (preserveHydration && layoutChanged) queueVisibleHydration();
    if (preview.tailPending) scheduleContinueTail();
    return true;
  }

  function rescale(widthPx, opts = {}) {
    if (destroyed || !mounted || !records.length) return false;
    const width = Math.max(1, Number(widthPx) || activeWidth || 600);
    const nextMode = opts.viewMode === 'single-page' || opts.viewMode === 'continuous-width' ? opts.viewMode : activeViewMode;
    const nextHeight = opts.viewportHeight !== undefined ? Math.max(0, Math.round(Number(opts.viewportHeight) || 0)) : activeViewportHeight;
    const nextZoom = opts.zoom !== undefined ? Math.max(0.25, Math.min(4, Number(opts.zoom) || 1)) : activeZoom;
    const modeChanged = nextMode !== activeViewMode;
    const heightChanged = nextMode === 'single-page' && Math.abs(nextHeight - activeViewportHeight) > 1;
    const zoomChanged = nextMode === 'single-page' && Math.abs(nextZoom - activeZoom) > 1e-4;
    if (!modeChanged && !heightChanged && !zoomChanged && Math.abs(width - activeWidth) < 0.5) return true;
    const savedPage = currentPage();
    activeWidth = width;
    activeViewMode = nextMode;
    activeViewportHeight = nextHeight;
    activeZoom = nextZoom;
    if (modeChanged && nextMode === 'single-page') activeSinglePage = savedPage;
    for (const rec of records) {
      applyRecordGeometry(rec, rec.sizeBp[0], rec.sizeBp[1], width);
      if (rec.layer && typeof rec.layer.update === 'function') {
        try { rec.layer.update({ viewport: rec.viewport }); } catch {}
      }
      onPageViewportChange(rec.number, rec.viewport, rec.view, rec.hydrated);
    }
    syncSinglePageVisibility({ emit: true });
    if (modeChanged) {
      if (nextMode === 'single-page') { scrollRoot.scrollTop = 0; scrollRoot.scrollLeft = 0; }
      else { const rec = records[savedPage - 1]; rec?.wrapper.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'auto' }); }
    }
    queueVisibleRasters();
    queueVisibleHydration();
    return true;
  }

  async function hydratePDFBytes(pdfBytes, context) {
    if (destroyed || !mounted || !records.length || !pdfBytes) return false;
    const nextDocSource = String(context?.source ?? '');
    const nextDocId = String(context?.noteId ?? '');
    if (hydratedBytes === pdfBytes && hydratedPdf) {
      activeContext = context;
      for (const rec of records) {
        rec.documentContext = context;
        rec.view.documentContext = context;
      }
      if (hydratedDocSource !== nextDocSource || hydratedDocId !== nextDocId) {
        const rev = hydrateRev;
        const sRev = sessionRev;
        hydratedDocSource = nextDocSource;
        hydratedDocId = nextDocId;
        await Promise.resolve(onHydratedDocument(context));
        if (destroyed || !mounted || rev !== hydrateRev || sRev !== sessionRev) return false;
        for (const rec of records) {
          if (rec.hydrated) onPageHydrated(rec.view);
        }
      }
      return true;
    }
    disposeHydration();
    const rev = hydrateRev;
    const sRev = sessionRev;
    let pdf = null;
    try {
      pdf = await typesetter.openPDF(pdfBytes);
      if (destroyed || !mounted || rev !== hydrateRev || sRev !== sessionRev) {
        await pdf.destroy().catch(() => {});
        return false;
      }
      hydratedPdf = pdf;
      hydratedBytes = pdfBytes;
      hydratedDocSource = nextDocSource;
      hydratedDocId = nextDocId;
      activeContext = context;
      tailRev++;
      clearTimeout(tailTimer);
      tailTimer = null;
      if (Number.isInteger(pdf.numPages) && pdf.numPages > 0 && pdf.numPages !== records.length) {
        const hintSizes = Array.isArray(context?.preview?.pageSizes) ? context.preview.pageSizes : [];
        const fallbackSize = hintSizes[0] || records[0]?.sizeBp || [419.53, 595.28];
        const resolvedSizes = [];
        for (let i = 0; i < pdf.numPages; i++) {
          if (Array.isArray(hintSizes[i]) && hintSizes[i].length >= 2) {
            resolvedSizes.push(hintSizes[i]);
          } else if (records[i]?.sizeBp) {
            resolvedSizes.push(records[i].sizeBp);
          } else {
            let pageSize = fallbackSize;
            try {
              const pdfPage = await pdf.getPage(i + 1);
              if (destroyed || !mounted || rev !== hydrateRev || sRev !== sessionRev) {
                try { pdfPage?.cleanup?.(); } catch {}
                return false;
              }
              const vp = pdfPage?.getViewport?.({ scale: 1 });
              if (vp && vp.width > 0 && vp.height > 0) pageSize = [vp.width, vp.height];
              try { pdfPage?.cleanup?.(); } catch {}
            } catch {}
            resolvedSizes.push(pageSize);
          }
        }
        syncRecordList(pdf.numPages, resolvedSizes, context);
        onTailProgress({
          slotKey: activeSlotKey,
          compileToken: activeCompileToken,
          pageCount: records.length,
          pageSizes: records.map(rec => [...rec.sizeBp]),
          tailPending: false,
        });
        queueVisibleRasters();
      }
      for (const rec of records) {
        rec.documentContext = context;
        rec.view.documentContext = context;
      }
      // Run highlighter.setDocument ONCE BEFORE registering hydrated pages so
      // setDocument()'s synchronous clearPages() does not wipe new highlight overlays.
      await Promise.resolve(onHydratedDocument(context));
      if (destroyed || !mounted || rev !== hydrateRev || sRev !== sessionRev) return false;
      const vis = getVisibleIndices();
      const initial = new Set(vis);
      if (vis.length) {
        if (vis[0] > 0) initial.add(vis[0] - 1);
        if (vis[vis.length - 1] + 1 < records.length) initial.add(vis[vis.length - 1] + 1);
      }
      await Promise.all([...initial].map(idx => {
        const rec = records[idx];
        return rec && rec.number <= pdf.numPages ? hydrateRecordPage(rec, pdf, rev) : null;
      }));
      return !destroyed && mounted && rev === hydrateRev && sRev === sessionRev;
    } catch (error) {
      if (pdf && hydratedPdf !== pdf) await pdf.destroy().catch(() => {});
      if (!isCancelError(error) && !destroyed && mounted && rev === hydrateRev) {
        disposeHydration();
      }
      return false;
    }
  }

  async function goToPage(pageNumber) {
    if (destroyed || !mounted || !records.length) return false;
    const target = Math.min(records.length, Math.max(1, Math.round(Number(pageNumber)) || 1));
    if (activeViewMode !== 'single-page') return requestPage(target);
    activeSinglePage = target;
    syncSinglePageVisibility({ emit: true });
    scrollRoot.scrollTop = 0;
    scrollRoot.scrollLeft = 0;
    const idx = target - 1;
    const rec = records[idx];
    queueVisibleRasters([idx]);
    if (hydratedPdf && rec && !rec.hydrated && rec.number <= hydratedPdf.numPages) {
      await hydrateRecordPage(rec, hydratedPdf, hydrateRev);
    }
    return true;
  }

  async function requestPage(pageNumber) {
    if (destroyed || !mounted || !records.length) return false;
    const idx = Math.floor(Number(pageNumber)) - 1;
    const rec = records[idx];
    if (!rec) return false;
    const rev = sessionRev;
    if (activeViewMode === 'single-page') {
      activeSinglePage = rec.number;
      syncSinglePageVisibility({ emit: true });
      scrollRoot.scrollTop = 0;
      scrollRoot.scrollLeft = 0;
    } else {
      rec.wrapper.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
      visibleSet.add(idx);
    }
    queueVisibleRasters([idx]);
    if (hydratedPdf && !rec.hydrated && rec.number <= hydratedPdf.numPages) {
      await hydrateRecordPage(rec, hydratedPdf, hydrateRev);
    }
    return !destroyed && mounted && rev === sessionRev;
  }

  function cancel() {
    sessionRev++;
    frameRev++;
    tailRev++;
    activeRasterPump = null;
    clearTimeout(tailTimer);
    tailTimer = null;
    if (rafScroll) {
      win.cancelAnimationFrame(rafScroll);
      rafScroll = 0;
    }
    observer?.disconnect();
    observer = null;
    abort?.abort();
    abort = null;
    disposeHydration();
    pendingRasterPages.clear();
    visibleSet.clear();
    for (const rec of records) {
      onPageRelease(rec.number);
      rec.canvas.width = rec.canvas.height = 0;
      rec.wrapper.remove();
    }
    records.length = 0;
    mounted = false;
    activeSlotKey = '';
    activeCompileToken = 0;
    activeContext = null;
  }

  return {
    applyPreview,
    rescale,
    hydratePDFBytes,
    requestPage,
    goToPage,
    getCurrentPage: () => currentPage(),
    getPageCount: () => records.length,
    getViewportRange,
    getRasterScale,
    isMounted: () => mounted && records.length > 0,
    getSlotKey: () => activeSlotKey,
    getCompileToken: () => activeCompileToken,
    getPages: () => records.map(r => r.view),
    cancel,
    destroy() {
      destroyed = true;
      cancel();
    },
  };
}
