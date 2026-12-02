import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';

import {
  DRAWING_VERSION,
  DRAWING_TOOLS,
  DRAWING_ARROW_STYLES,
  DRAWING_ARROW_MID_STYLES,
  DRAWING_HATCH_STYLES,
  DRAWING_PHYSICS_SEGMENT_TYPES,
  DRAWING_PHYSICS_BOX_TYPES,
  DRAWING_3D_SOLID_TYPES,
  normalizeDrawingProject,
  mergeDrawingBackups,
  embedPngDPI,
  embedPngDrawingProject,
  readPngDrawingProject,
  shapeGeometry,
  rawDrawingBounds,
  drawingBounds,
  hitDrawingItem,
  transformDrawingItem,
  rotateDrawingItem,
  flipDrawingItem,
  paintDrawingItem,
  renderDrawing,
} from '../app/src/main/assets/drawing-model.mjs';
import { DRAWING_TEMPLATES, buildItemArrowheads, hatchCommandsForBounds, smoothPenCommands } from '../app/src/main/assets/drawing-physics-shapes.mjs';
import { parseMathExpression, evaluateMathExpression, parseMathConstant, buildMathPlotItems, PLOT_PRESETS } from '../app/src/main/assets/drawing-plotter.mjs';
import { createDrawingSnapIndex, snapDrawingPoint } from '../app/src/main/assets/drawing-snapping.mjs';
import { exportDrawing } from '../app/src/main/assets/drawing-export.mjs';
import { exportDrawingTikZ } from '../app/src/main/assets/drawing-tikz-export.mjs';
import { createDrawingPanel } from '../app/src/main/assets/drawing-panel.mjs';
import { PDFDocument, PDFDict, PDFName, PDFRawStream } from '../app/src/main/assets/vendor/pdf-lib.mjs';

globalThis.DOMMatrix ??= class DOMMatrix {};

function makeMockCanvas(width = 400, height = 300) {
  const ops = [];
  const canvas = {
    width, height, style: {},
    setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, focus() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height }; },
    setPointerCapture() {}, releasePointerCapture() {},
    toDataURL() { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; },
    getContext() { return ctx; },
  };
  const ctx = {
    canvas, ops,
    save() { ops.push('save'); }, restore() { ops.push('restore'); },
    setTransform() {}, scale() {}, translate() {}, rotate() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    bezierCurveTo() { ops.push('bezier'); }, quadraticCurveTo() {},
    arc() {}, ellipse() {}, rect() {}, clip() { ops.push('clip'); },
    fill() { ops.push('fill'); }, stroke() { ops.push('stroke'); },
    clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {}, drawImage() {},
    setLineDash(d) { if (d?.length) ops.push('dash'); },
    measureText(s) { const w = String(s || '').length * 8; return { width: w, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 16 }; },
    getImageData(_x, _y, w, h) {
      const data = new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      return { width: w, height: h, data };
    },
    putImageData() {},
  };
  return { canvas, ctx, ops };
}

function makeMiniDom() {
  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(), nodeType: 1, children: [], parentNode: null, style: {}, dataset: {},
      value: '', hidden: false, disabled: false, open: false, checked: false, textContent: '', options: [],
      clientWidth: 800, clientHeight: 600, scrollTop: 0, scrollLeft: 0,
      classList: {
        add(...xs) { xs.forEach(x => classes.add(x)); },
        remove(...xs) { xs.forEach(x => classes.delete(x)); },
        toggle(x, f) { const on = f === undefined ? !classes.has(x) : Boolean(f); if (on) classes.add(x); else classes.delete(x); return on; },
        contains(x) { return classes.has(x); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'class') { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); } },
      removeAttribute(k) { attrMap.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') continue;
          if (n.isFragment) { for (const c of [...n.children]) el.append(c); continue; }
          n.parentNode = el; el.children.push(n);
          if (el.tagName === 'SELECT' && n.tagName === 'OPTION') { el.options.push(n); if (!el.value) el.value = n.value; }
        }
      },
      replaceChildren(...nodes) { el.children = []; if (el.tagName === 'SELECT') el.options = []; el.append(...nodes); },
      remove() { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el); el.parentNode = null; },
      showModal() { el.open = true; }, close() { el.open = false; }, focus() {},
      click() { el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }); },
      matches(selector) {
        return selector.split(',').map(s => s.trim()).some(part => {
          if (part.startsWith('.')) return classes.has(part.slice(1));
          const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
          if (m) return m[2] === undefined ? attrMap.has(m[1]) : attrMap.get(m[1]) === m[2];
          return el.tagName === part.toUpperCase();
        });
      },
      closest(selector) { let cur = el; while (cur) { if (cur.matches?.(selector)) return cur; cur = cur.parentNode; } return null; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = n => { for (const c of n.children || []) { if (c.matches?.(sel)) out.push(c); walk(c); } };
        walk(el); return out;
      },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener(type, fn) { if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(x => x !== fn)); },
      dispatchEvent(ev) { ev.target = ev.target || el; for (const fn of listeners.get(ev.type) || []) fn(ev); },
    };
    Object.defineProperty(el, 'innerHTML', {
      set(html) {
        el.children = [];
        const regex = /<(button|input|textarea|select|option|p|div|section|aside|span|label|h2|h3|small|strong|details|summary|canvas|output|img)\b([^>]*)>/gi;
        let m;
        while ((m = regex.exec(html))) {
          const childAttrs = {};
          const attrRe = /([a-z0-9_-]+)(?:="([^"]*)")?/gi;
          let am;
          while ((am = attrRe.exec(m[2]))) {
            if (am[1] === 'checked') childAttrs.checked = true;
            else if (am[1] === 'hidden') childAttrs.hidden = true;
            else if (am[1] === 'disabled') childAttrs.disabled = true;
            else if (am[1] === 'selected') childAttrs.selected = true;
            else if (am[2] !== undefined) childAttrs[am[1]] = am[2];
          }
          const child = makeEl(m[1], childAttrs);
          if (childAttrs.checked) child.checked = true;
          if (childAttrs.hidden) child.hidden = true;
          if (childAttrs.disabled) child.disabled = true;
          if (m[1].toLowerCase() === 'canvas') {
            const mock = makeMockCanvas(960, 640);
            child.width = 960; child.height = 640;
            child.getContext = mock.canvas.getContext;
            child.toDataURL = mock.canvas.toDataURL;
            child.getBoundingClientRect = () => ({ left: 0, top: 0, width: child.width || 960, height: child.height || 640 });
            child.setPointerCapture = () => {};
            child.releasePointerCapture = () => {};
          }
          if (childAttrs.value !== undefined) child.value = childAttrs.value;
          for (const [k, v] of Object.entries(childAttrs)) {
            if (typeof v === 'string' && k.startsWith('data-')) {
              const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
              child.dataset[camel] = v;
            }
          }
          el.append(child);
        }
      },
    });
    return el;
  };
  const win = { Native: {}, requestAnimationFrame: cb => { cb(); return 1; }, cancelAnimationFrame: () => {}, btoa: globalThis.btoa };
  const doc = {
    nodeType: 9, defaultView: win, activeElement: null,
    createDocumentFragment() { return { isFragment: true, children: [], append(...xs) { this.children.push(...xs); } }; },
    createTextNode(t) { return { nodeType: 3, textContent: String(t) }; },
    createElement(tag) {
      const n = makeEl(tag);
      n.ownerDocument = doc;
      if (tag === 'canvas') {
        const mock = makeMockCanvas(290, 220);
        n.getContext = mock.canvas.getContext;
        n.toDataURL = mock.canvas.toDataURL;
      }
      return n;
    },
  };
  doc.body = makeEl('body'); doc.body.ownerDocument = doc;
  return { doc, win, makeEl: (tag, attrs) => { const n = makeEl(tag, attrs); n.ownerDocument = doc; return n; } };
}

test('50.1: CSP-safe recursive-descent math parser evaluates expressions with implicit multiplication and zero eval/Function', () => {
  const plotterSrc = fs.readFileSync(new URL('../app/src/main/assets/drawing-plotter.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(plotterSrc, /\beval\s*\(/, 'drawing-plotter.mjs must never call eval()');
  assert.doesNotMatch(plotterSrc, /\bnew\s+Function\b/, 'drawing-plotter.mjs must never call new Function()');

  const evalExpr = (expr, vars = {}) => evaluateMathExpression(parseMathExpression(expr), vars);
  assert.ok(Math.abs(evalExpr('-x^2', { x: 3 }) - (-9)) < 1e-9, 'unary minus binds weaker than exponentiation (-3^2 = -9)');
  assert.ok(Math.abs(evalExpr('2^3^2') - 512) < 1e-9, 'exponentiation is right-associative');
  assert.ok(Math.abs(evalExpr('2x + 3sin(x)', { x: Math.PI / 2 }) - (Math.PI + 3)) < 1e-9, 'supports implicit multiplication');
  assert.ok(Math.abs(evalExpr('(x+1)(x-1)', { x: 4 }) - 15) < 1e-9);
  assert.ok(Math.abs(evalExpr('exp(-x^2) + ln(e) + sqrt(16)', { x: 0 }) - 6) < 1e-9);
  assert.ok(Math.abs(evalExpr('max(2, abs(-7))') - 7) < 1e-9);
  assert.ok(Math.abs(parseMathConstant('-2*pi') - (-2 * Math.PI)) < 1e-9);
  assert.ok(Math.abs(parseMathConstant('pi/4') - Math.PI / 4) < 1e-9);

  for (const bad of ['', 'sin(x', 'foo(x)', '2 + * 3', 'sin', 'min(1)']) {
    assert.throws(() => parseMathExpression(bad), `malformed expression "${bad}" must throw`);
  }
});

test('50.2: 2D Plotter builds explicit, asymptote-split, integral, Riemann, tangent, parametric & polar vector plots', () => {
  // Explicit with integral + Riemann + tangent + pi LaTeX ticks
  const items = buildMathPlotItems({
    mode: 'explicit',
    curves: [{ expr: 'sin(x)', color: '#2563eb' }, { expr: 'cos(x)', color: '#dc2626' }],
    xMin: '-2*pi', xMax: '2*pi', yMin: '-1.5', yMax: '1.5',
    piTicks: true, tickMode: 'latex',
    integral: { enabled: true, a: '0', b: 'pi', betweenCurves: true },
    riemann: { enabled: true, a: '0', b: 'pi', n: 5, method: 'midpoint' },
    tangent: { enabled: true, x0: 'pi/3' },
  });
  const normalized = normalizeDrawingProject({ width: 960, height: 640, items });
  assert.ok(normalized.items.some(i => i.type === 'polyline' && i.closed && i.fillOpacity < 1), 'shaded integral polyline exists');
  assert.equal(normalized.items.filter(i => i.type === 'rectangle').length, 5, '5 Riemann sum rectangles exist');
  assert.ok(normalized.items.some(i => i.type === 'line' && i.lineStyle === 'dashed'), 'dashed tangent line exists');
  assert.ok(normalized.items.some(i => i.type === 'point-dot'), 'tangent contact dot exists');
  assert.ok(normalized.items.some(i => i.type === 'math' && i.latex.includes('\\pi')), 'LaTeX pi tick labels exist');
  assert.ok(normalized.items.filter(i => i.type === 'line' && i.arrowEnd === 'stealth').length >= 2, 'Stealth x/y axes exist');

  // Asymptote splitting on 1/x must produce 2 separate curve branches, NEVER 1 bridged polyline!
  const hyp = buildMathPlotItems({
    mode: 'explicit', curves: [{ expr: '1/x', color: '#dc2626' }],
    xMin: '-4', xMax: '4', yMin: '-4', yMax: '4', showAxes: false, showGrid: false, tickMode: 'none',
  });
  const branches = hyp.filter(i => i.type === 'polyline');
  assert.equal(branches.length, 2, '1/x must split cleanly into 2 branches around x=0 asymptote');

  // Parametric & Polar
  const liss = buildMathPlotItems({ mode: 'parametric', paramX: 'sin(3*t)', paramY: 'sin(2*t)', tMin: '0', tMax: '2*pi', xMin: '-1.5', xMax: '1.5', yMin: '-1.5', yMax: '1.5', tickMode: 'none' });
  assert.ok(liss.some(i => i.type === 'polyline' && i.points.length > 50));
  const card = buildMathPlotItems({ mode: 'polar', polarR: '1 + cos(theta)', thetaMin: '0', thetaMax: '2*pi', xMin: '-1', xMax: '2.5', yMin: '-2', yMax: '2', tickMode: 'none' });
  assert.ok(card.some(i => i.type === 'polyline' && i.points.length > 50));

  // Every built-in preset must succeed cleanly
  for (const preset of PLOT_PRESETS) {
    const out = buildMathPlotItems({ ...preset, tickMode: 'text' });
    assert.ok(out.length > 0, `preset ${preset.id} builds items`);
  }
});

test('50.3: All new primitives, arrowheads, fillOpacity, hatch, 3D solids & templates normalize, round-trip PNG chunks & pass strict backup checks', () => {
  const allItems = [
    { id: 'v1', type: 'line', layerId: 'layer-1', color: '#dc2626', thickness: 3, x1: 40, y1: 60, x2: 200, y2: 60, arrowStart: 'bar', arrowEnd: 'stealth', arrowMid: 'forward' },
    { id: 'c1', type: 'curve', layerId: 'layer-1', color: '#2563eb', thickness: 2.5, x1: 50, y1: 120, x2: 220, y2: 120, cx: 135, cy: 40, arrowEnd: 'filled' },
    { id: 'a1', type: 'arc', layerId: 'layer-1', color: '#15803d', thickness: 2, x1: 240, y1: 40, x2: 340, y2: 140, startAngle: -45, sweepAngle: 90, arrowEnd: 'open' },
    { id: 'w1', type: 'wave', layerId: 'layer-1', color: '#7c3aed', thickness: 2, x1: 40, y1: 160, x2: 240, y2: 200, cycles: 4 },
    { id: 'p1', type: 'polyline', layerId: 'layer-1', color: '#111827', fill: '#2563eb', fillOpacity: 0.25, hatch: 'diagonal', thickness: 2, closed: true, points: [{ x: 260, y: 160 }, { x: 340, y: 160 }, { x: 300, y: 230 }] },
    { id: 's1', type: 'pen', layerId: 'layer-1', color: '#111827', thickness: 2, smooth: true, points: [{ x: 10, y: 240 }, { x: 40, y: 220 }, { x: 80, y: 250 }, { x: 120, y: 230 }] },
    ...DRAWING_PHYSICS_SEGMENT_TYPES.map((t, i) => ({ id: `pseg-${i}`, type: t, layerId: 'layer-1', color: '#111827', thickness: 2, x1: 30, y1: 280 + i * 28, x2: 160, y2: 280 + i * 28, ...(t === 'spring' ? { coils: 8 } : {}) })),
    ...DRAWING_PHYSICS_BOX_TYPES.map((t, i) => ({ id: `pbox-${i}`, type: t, layerId: 'layer-1', color: '#0d9488', ...(t !== 'point-dot' ? { fill: '#0d9488', fillOpacity: 0.2 } : { hollow: true }), thickness: 2, x1: 200 + (i % 4) * 55, y1: 270 + Math.floor(i / 4) * 65, x2: 245 + (i % 4) * 55, y2: 320 + Math.floor(i / 4) * 65 })),
    ...DRAWING_3D_SOLID_TYPES.map((t, i) => ({ id: `s3d-${i}`, type: t, layerId: 'layer-1', color: '#111827', fill: '#7c3aed', fillOpacity: 0.15, hatch: 'crosshatch', thickness: 2, x1: 440 + i * 110, y1: 60, x2: 530 + i * 110, y2: 170 })),
  ];

  const project = normalizeDrawingProject({ name: 'STEM Suite', width: 960, height: 640, dpi: 350, items: allItems });
  assert.equal(project.version, DRAWING_VERSION);

  // Strict backup validation (sameDrawingData) must accept normalized project identically
  const merged = mergeDrawingBackups([], [{ id: 'stem-1', project }]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].project, project);

  // Strict rejection of invalid new fields
  for (const badItem of [
    { ...allItems[0], arrowEnd: 'bogus' },
    { ...allItems[4], fillOpacity: 2.5 },
    { ...allItems[4], hatch: 'polka' },
    { id: 'bad-w', type: 'wave', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 0, y1: 0, x2: 50, y2: 50, cycles: 99 },
    { id: 'bad-sp', type: 'spring', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 0, y1: 0, x2: 50, y2: 50, coils: 1 },
  ]) {
    assert.throws(() => normalizeDrawingProject({ items: [badItem] }), 'invalid property must be rejected');
  }

  // Lossless PNG chunk round-trip at 350 DPI
  const minimalPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const encoded = embedPngDrawingProject(embedPngDPI(minimalPng, 350), project, { drawingId: 'stem-1' });
  const restored = readPngDrawingProject(encoded);
  assert.deepEqual(restored.project, project);

  // Geometry, hit-testing, transform, rotate, flip, and canvas paint on every item
  const { ctx } = makeMockCanvas(960, 640);
  renderDrawing(ctx, project);
  for (const item of project.items) {
    const b = drawingBounds(item);
    assert.ok(b && b.width > 0 && b.height > 0, `valid bounds for ${item.id} (${item.type})`);
    const moved = transformDrawingItem(item, b, { ...b, x: b.x + 10, y: b.y + 10 });
    assert.ok(drawingBounds(moved));
    assert.ok(rotateDrawingItem(item, 30, { x: b.x + b.width / 2, y: b.y + b.height / 2 }));
    assert.ok(flipDrawingItem(item, 'horizontal', b));
  }
  assert.equal(hitDrawingItem(project.items[0], { x: 120, y: 60 }), true);
  assert.equal(hitDrawingItem(project.items.find(i => i.type === 'spring'), { x: 95, y: 280 }), true);

  // All 8 starter templates build cleanly
  assert.equal(DRAWING_TEMPLATES.length, 8);
  let seq = 0;
  for (const tpl of DRAWING_TEMPLATES) {
    const built = tpl.build({ cx: 480, cy: 320, layerId: 'layer-1', idFactory: p => `${p}-${++seq}`, useMath: true });
    const norm = normalizeDrawingProject({ width: 960, height: 640, items: built });
    assert.ok(norm.items.length >= 4, `template ${tpl.id} builds valid project`);
  }
});

test('50.4: SVG, PDF (ca === CA!), and TikZ (.tex) exports achieve full vector parity for new primitives, fillOpacity, hatching & 3D dashed edges', async () => {
  const project = normalizeDrawingProject({
    name: 'Physics Diagram',
    width: 500,
    height: 360,
    items: [
      { id: 'vec', type: 'line', layerId: 'layer-1', color: '#dc2626', thickness: 3, x1: 30, y1: 60, x2: 180, y2: 60, arrowEnd: 'stealth', arrowMid: 'forward' },
      { id: 'box', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', fill: '#2563eb', fillOpacity: 0.25, hatch: 'diagonal', thickness: 2, x1: 40, y1: 110, x2: 160, y2: 190 },
      { id: 'spr', type: 'spring', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 200, y1: 140, x2: 330, y2: 140, coils: 6 },
      { id: 'cube', type: 'solid-cube', layerId: 'layer-1', color: '#111827', fill: '#7c3aed', fillOpacity: 0.18, thickness: 2, x1: 360, y1: 60, x2: 460, y2: 160 },
      { id: 'bez', type: 'curve', layerId: 'layer-1', color: '#15803d', thickness: 2, x1: 40, y1: 260, x2: 200, y2: 260, cx: 120, cy: 200, arrowEnd: 'filled' },
      { id: 'pen-s', type: 'pen', layerId: 'layer-1', color: '#111827', thickness: 2, smooth: true, points: [{ x: 240, y: 240 }, { x: 280, y: 220 }, { x: 320, y: 260 }, { x: 360, y: 230 }] },
    ],
  });

  // 1. SVG Parity
  const svgOut = await exportDrawing(project, { format: 'svg', crop: false, createCanvas: () => makeMockCanvas(500, 360).canvas });
  const svgText = new TextDecoder().decode(svgOut.bytes);
  assert.match(svgText, /fill-opacity="0\.25"/, 'SVG emits independent fill-opacity');
  assert.match(svgText, /<clipPath id="hclip-/, 'SVG emits vector hatch clipPath');
  assert.match(svgText, /stroke-dasharray="/, 'SVG emits dashed hidden edges for 3D cube');
  assert.match(svgText, /C /, 'SVG emits cubic Bezier curves for smooth pen & custom curve');

  // 2. PDF Parity + strict ExtGState ca === CA check!
  const pdfOut = await exportDrawing(project, { format: 'pdf', crop: false, createCanvas: () => makeMockCanvas(500, 360).canvas });
  const loadedPdf = await PDFDocument.load(pdfOut.bytes);
  const alphaValues = new Set();
  for (const [, obj] of loadedPdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('ExtGState')) {
      const ca = obj.get(PDFName.of('ca'))?.asNumber?.();
      const CA = obj.get(PDFName.of('CA'))?.asNumber?.();
      assert.equal(ca, CA, 'PDF ExtGState ca and CA must strictly match');
      if (typeof ca === 'number') alphaValues.add(ca);
    }
  }
  assert.ok(alphaValues.has(0.25), 'PDF emits 0.25 fillOpacity pass');
  assert.ok(alphaValues.has(0.55), 'PDF emits 0.55 vector hatch pass');
  assert.ok(alphaValues.has(0.78), 'PDF emits 0.78 dashed 3D hidden-edge pass');

  // 3. TikZ (.tex) Export (Decision 3A)
  const projectWithMath = normalizeDrawingProject({
    ...project,
    items: [
      ...project.items,
      { id: 'm1', type: 'math', layerId: 'layer-1', color: '#dc2626', thickness: 2, latex: '$\\vec{F}_g$', x: 90, y: 20, width: 36, height: 22, baseline: 16, fontSize: 18, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: null },
    ],
  });
  const tikz = exportDrawingTikZ(projectWithMath, { crop: true });
  assert.equal(tikz.ext, '.tex');
  assert.match(tikz.code, /\\usetikzlibrary\{arrows\.meta\}/);
  assert.match(tikz.code, /\\begin\{tikzpicture\}/);
  assert.match(tikz.code, /Stealth\[/);
  assert.match(tikz.code, /fill opacity=0\.25/);
  assert.match(tikz.code, /\\clip /);
  assert.match(tikz.code, /dashed/);
  assert.match(tikz.code, /\{\$\\vec\{F\}_g\$\}/, 'TikZ strips redundant outer $ delimiters cleanly');
  assert.match(tikz.code, /\\end\{tikzpicture\}/);
});

test('50.5: Smart snapping indexes midpoints, ellipse quadrants, 3D cube vertices & small polylines while capping dense plots', () => {
  const densePlotPoints = Array.from({ length: 240 }, (_, i) => ({ x: 50 + i * 2, y: 200 + Math.sin(i / 20) * 40 }));
  const project = normalizeDrawingProject({
    width: 960, height: 640,
    items: [
      { id: 'ell', type: 'ellipse', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 100, y1: 100, x2: 200, y2: 180 },
      { id: 'cube', type: 'solid-cube', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 300, y1: 100, x2: 400, y2: 200 },
      { id: 'tri', type: 'polyline', layerId: 'layer-1', color: '#111827', thickness: 2, closed: true, points: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 50, y: 70 }] },
      { id: 'dense', type: 'polyline', layerId: 'layer-1', color: '#2563eb', thickness: 2, points: densePlotPoints },
    ],
  });
  const idx = createDrawingSnapIndex(project);
  // North quadrant of ellipse at (150, 100)
  const snapQuad = snapDrawingPoint({ x: 152, y: 103 }, idx, { alignment: false });
  assert.deepEqual(snapQuad.point, { x: 150, y: 100 }, 'snaps to ellipse N quadrant');
  // Midpoint of triangle top edge at (50, 10)
  const snapMid = snapDrawingPoint({ x: 51, y: 12 }, idx, { alignment: false });
  assert.deepEqual(snapMid.point, { x: 50, y: 10 }, 'snaps to polyline segment midpoint');
  // Dense 240-point plot curve must index strictly 3 points (center + start + end)
  const densePts = idx.points.filter(p => p.id === 'dense');
  assert.equal(densePts.length, 3, 'dense plotted curves do not flood snap index');
  // 3D cube exposes all 8 vertices + center
  const cubePts = idx.points.filter(p => p.id === 'cube');
  assert.ok(cubePts.length >= 9, '3D cube indexes all 8 vertices + center');
});

test('50.6: Interactive Figure Studio panel enforces Option 2A defaults, non-destructive templates, Z-order, align, copy/paste & direct handle edits', () => {
  const { win, makeEl } = makeMiniDom();
  const root = makeEl('div');
  const initialProject = normalizeDrawingProject({
    width: 960, height: 640,
    items: [
      { id: 'existing-line', type: 'line', layerId: 'layer-1', color: '#111827', thickness: 2, x1: 60, y1: 60, x2: 180, y2: 60, arrowEnd: 'stealth' },
      { id: 'r-left', type: 'rectangle', layerId: 'layer-1', color: '#2563eb', thickness: 2, x1: 100, y1: 200, x2: 160, y2: 260 },
      { id: 'r-mid', type: 'rectangle', layerId: 'layer-1', color: '#dc2626', thickness: 2, x1: 200, y1: 220, x2: 260, y2: 280 },
      { id: 'r-right', type: 'rectangle', layerId: 'layer-1', color: '#15803d', thickness: 2, x1: 420, y1: 240, x2: 480, y2: 300 },
    ],
  });
  const panel = createDrawingPanel({ root, project: initialProject });
  try {
    const q = sel => root.querySelector(sel);
    // Option 2A defaults
    assert.equal(q('[data-dp="stroke"]').value, '#111827', 'default ink is Publication Black');
    assert.equal(q('[data-dp="snap"]').checked, true, 'Snap starts ON');
    assert.equal(q('[data-dp="fill-opacity"]').value, '0.25', 'default fill opacity is 25%');
    assert.equal(panel.getZoom().zoom, 'fit', 'starts at Fit zoom');

    // Non-destructive template insertion appends without wiping existing items + 1-step Undo!
    const countBefore = panel.getProject().items.length;
    q('[data-dp-template="incline-fbd"]').click();
    assert.ok(panel.getProject().items.length > countBefore + 5, 'template appends items');
    assert.ok(panel.getProject().items.some(i => i.id === 'existing-line'), 'existing artwork preserved');
    q('[data-dp="undo"]').click();
    assert.equal(panel.getProject().items.length, countBefore, 'Undo cleanly removes inserted template');

    // Direct endpoint dragging on existing-line (re-aiming x2, y2 from 180,60 -> 240,120)
    const overlay = q('[data-dp="overlay"]');
    q('[data-dp-slot="select"]').click();
    overlay.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 1, clientX: 120, clientY: 60, shiftKey: false, altKey: false, preventDefault() {} });
    overlay.dispatchEvent({ type: 'pointerup', button: 0, isPrimary: true, pointerId: 1, clientX: 120, clientY: 60, shiftKey: false, altKey: false, preventDefault() {} });
    overlay.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 2, clientX: 180, clientY: 60, shiftKey: false, altKey: true, preventDefault() {} });
    overlay.dispatchEvent({ type: 'pointermove', button: 0, isPrimary: true, pointerId: 2, clientX: 240, clientY: 120, shiftKey: false, altKey: true, preventDefault() {} });
    overlay.dispatchEvent({ type: 'pointerup', button: 0, isPrimary: true, pointerId: 2, clientX: 240, clientY: 120, shiftKey: false, altKey: true, preventDefault() {} });
    const reaimed = panel.getProject().items.find(i => i.id === 'existing-line');
    assert.ok(Math.abs(reaimed.x2 - 240) < 2 && Math.abs(reaimed.y2 - 120) < 2, `endpoint handle re-aimed arrow to (${reaimed.x2}, ${reaimed.y2})`);

    // Z-order Bring to Front moves existing-line to end of items array
    q('[data-dp="order-front"]').click();
    assert.equal(panel.getProject().items.at(-1).id, 'existing-line', 'Bring to Front moves item to top');
    q('[data-dp="order-back"]').click();
    assert.equal(panel.getProject().items[0].id, 'existing-line', 'Send to Back moves item to bottom');

    // Copy + Paste (Ctrl+C / Ctrl+V)
    const panelEl = q('.drawing-panel');
    panelEl.dispatchEvent({ type: 'keydown', key: 'c', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: overlay, preventDefault() {}, stopPropagation() {} });
    panelEl.dispatchEvent({ type: 'keydown', key: 'v', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: overlay, preventDefault() {}, stopPropagation() {} });
    assert.equal(panel.getProject().items.length, countBefore + 1, 'Ctrl+C / Ctrl+V pastes cloned item');
    q('[data-dp="undo"]').click();

    // Select 3 rectangles and Align Top + Distribute Horizontally
    overlay.dispatchEvent({ type: 'pointerdown', button: 0, isPrimary: true, pointerId: 10, clientX: 80, clientY: 180, shiftKey: false, altKey: false, preventDefault() {} });
    overlay.dispatchEvent({ type: 'pointermove', button: 0, isPrimary: true, pointerId: 10, clientX: 500, clientY: 320, shiftKey: false, altKey: false, preventDefault() {} });
    overlay.dispatchEvent({ type: 'pointerup', button: 0, isPrimary: true, pointerId: 10, clientX: 500, clientY: 320, shiftKey: false, altKey: false, preventDefault() {} });
    assert.equal(q('[data-dp="selected-count"]').textContent, '3 selected');
    q('[data-dp-align="top"]').click();
    const aligned = panel.getProject().items.filter(i => i.id.startsWith('r-'));
    assert.ok(aligned.every(i => Math.abs(i.y1 - 200) < 0.5), 'Align Top aligns all 3 rectangles to y=200');
    q('[data-dp-distribute="h"]').click();
    const dist = panel.getProject().items.filter(i => i.id.startsWith('r-'));
    const midRect = dist.find(i => i.id === 'r-mid');
    assert.ok(Math.abs(midRect.x1 - 260) < 1, `Distribute H centers middle rectangle at x1=260 (got ${midRect.x1})`);

    // Grid toggle (G)
    assert.equal(q('[data-dp="grid-toggle"]').getAttribute('aria-pressed'), 'false');
    panelEl.dispatchEvent({ type: 'keydown', key: 'g', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: overlay, preventDefault() {}, stopPropagation() {} });
    assert.equal(q('[data-dp="grid-toggle"]').getAttribute('aria-pressed'), 'true', 'G toggles visible canvas grid');

    // Open offline 2D Function Plotter modal via doc.createElement('dialog')
    q('[data-dp="open-plotter"]').click();
    const plotDialog = q('.dp-plotter-dialog');
    assert.ok(plotDialog && plotDialog.open, '2D Function Plotter dialog opens cleanly');
  } finally {
    panel.destroy();
  }
});
