import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {findHtmlTags, hasHtmlClass} from './test-helpers.mjs';
import {
  DRAWING_DPI_OPTIONS,
  DEFAULT_DRAWING_DPI,
  DRAWING_BRUSH_TYPES,
  DRAWING_LINE_STYLES,
  DRAWING_SHAPE_TYPES,
  DRAWING_TOOLS,
  drawingDPI,
  embedPngDPI,
  readPngDPI,
  embedPngDrawingProject,
  readPngDrawingProject,
  registerDrawingImageSource,
  resolveDrawingImageSource,
  normalizeDrawingProject,
  mergeDrawingBackups,
  paintDrawingItem,
  hitDrawingItem,
  renderDrawingExport,
  shapeGeometry,
  lineDashPattern,
  rotateDrawingItem,
  flipDrawingItem,
  transformDrawingItem,
  selectOrSliceDrawingItems,
  drawingBounds
} from '../app/src/main/assets/drawing-model.mjs';
import {collectActiveAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {remapDrawingBackupRecords} from '../app/src/main/assets/drawing-workspace.mjs';
import {
  hasLatexInTitle,
  formatLatexTitle,
  plainFilenameFromTitle
} from '../app/src/main/assets/core.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {createNoteTransaction} from '../app/src/main/assets/workspace-model.mjs';
import {setAppearancePreset, DEFAULT_APPEARANCE} from '../app/src/main/assets/appearance.mjs';
import {exportDrawing} from '../app/src/main/assets/drawing-export.mjs';
import {
  findAttachmentFigures,
  buildCenteredFigureSource,
  updatedFigureCommand,
  resolveDrawingForAttachment,
  inspectImageHeader,
  createImageWorkflow
} from '../app/src/main/assets/image-workflow.mjs';
import {
  snippetInsertion,
  defaultShortcuts,
  shortcutInsertion
} from '../app/src/main/assets/snippets.mjs';
import {
  createEditorAssist
} from '../app/src/main/assets/editor-assist.mjs';
import {
  findDelimiterMatches,
  commandCompletions,
  collectCommandUsage,
  createCommandUsageIndex,
  DEFAULT_CLIPBOARD_ITEMS,
  readClipboardItems,
  writeClipboardItems,
  saveClipboardItem
} from '../app/src/main/assets/editor-tools.mjs';
import {
  embedAnchors,
  createEmbedResolver
} from '../app/src/main/assets/embed-model.mjs';
import {
  saveVaultProjectFile,
  listVaultStyleFiles,
  loadVaultProjectResources,
  includeStyleFileInNote
} from '../app/src/main/assets/project-files.mjs';
import {
  normalizeTreeFolderPath,
  buildRenderFileTree,
  createRenderFolder,
  renameRenderFolder,
  deleteRenderFolder,
  assignFileToRenderFolder,
  buildRenderTreeTexResources,
  resolveRenderSubfileByInput
} from '../app/src/main/assets/render-file-tree.mjs';
import {
  normalizeShortcuts
} from '../app/src/main/assets/snippets.mjs';
import {
  compileInputSignatures
} from '../app/src/main/assets/tex/engine.mjs';

function makeMockCanvas(width = 320, height = 240) {
  let w = width, h = height;
  const canvas = {
    get width() { return w; },
    set width(v) { w = v; },
    get height() { return h; },
    set height(v) { h = v; },
    getContext() { return ctx; }
  };
  const ctx = {
    canvas,
    save() {},
    restore() {},
    scale() {},
    translate() {},
    rotate() {},
    setTransform() {},
    clearRect() {},
    fillRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    fillText() {},
    drawImage() {},
    putImageData() {},
    getImageData: (x, y, iw, ih) => {
      const data = new Uint8ClampedArray(iw * ih * 4);
      if (iw > 20 && ih > 20) {
        for (let py = 10; py < Math.min(ih - 10, 60); py++) {
          for (let px = 10; px < Math.min(iw - 10, 80); px++) {
            const idx = (py * iw + px) * 4;
            data[idx] = 30; data[idx + 1] = 60; data[idx + 2] = 50; data[idx + 3] = 255;
          }
        }
      }
      return {width: iw, height: ih, data};
    }
  };
  return ctx;
}

test('(1) Figure Studio supports selectable high-DPI export up to 350 DPI with embedded PNG pHYs metadata', () => {
  assert.deepEqual(DRAWING_DPI_OPTIONS, [96, 150, 200, 300, 350]);
  assert.equal(DEFAULT_DRAWING_DPI, 300);
  assert.equal(drawingDPI(350), 350);
  assert.throws(() => drawingDPI(500), /350 DPI/);
  assert.throws(() => drawingDPI(40), /72 to 350 DPI/);

  // Verify 1x1 PNG dataURL gets a valid pHYs chunk at 350 DPI
  const minimalPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const highDpiPng = embedPngDPI(minimalPng, 350);
  assert.equal(readPngDPI(highDpiPng), 350);
  const rawBytes = Uint8Array.from(atob(highDpiPng.split(',')[1]), c => c.charCodeAt(0));
  assert.equal(inspectImageHeader(rawBytes).mime, 'image/png');

  // Verify renderDrawingExport scales pixel dimensions proportionally at 350 DPI
  const project = normalizeDrawingProject({
    width: 400,
    height: 300,
    dpi: 350,
    items: [{id: 'rect-1', type: 'rectangle', x1: 20, y1: 20, x2: 120, y2: 100, color: '#253c33', thickness: 3, fill: 'none'}]
  });
  assert.equal(project.dpi, 350);
  const ctx = makeMockCanvas(400, 300);
  const outCanvas = renderDrawingExport(ctx, project, {crop: false, dpi: 350});
  assert.equal(outCanvas, ctx.canvas);
  assert.equal(ctx.canvas.width, Math.round(400 * 350 / 96));
  assert.equal(ctx.canvas.height, Math.round(300 * 350 / 96));
});

test('(2) Overleaf-style delimiter matching indicator pairs nested {}, (), [] and flags unmatched delimiters', () => {
  const eq = '\\frac{(a + [b + {c}])}{d}';
  const openIdx = eq.indexOf('{');
  const closeIdx = eq.lastIndexOf('}', eq.indexOf('{d}') - 1);
  const matchFromOpen = findDelimiterMatches(eq, {start: openIdx, end: openIdx});
  assert.equal(matchFromOpen.unmatched.length, 0);
  assert.equal(matchFromOpen.matched.length, 2);
  assert.equal(matchFromOpen.activePair?.open.start, openIdx);
  assert.equal(matchFromOpen.activePair?.close.start, closeIdx);

  // Cursor adjacent to ( matches )
  const parenOpen = eq.indexOf('(');
  const parenClose = eq.indexOf(')');
  const matchParen = findDelimiterMatches(eq, {start: parenOpen + 1, end: parenOpen + 1});
  assert.equal(matchParen.activePair?.open.start, parenOpen);
  assert.equal(matchParen.activePair?.close.start, parenClose);

  // Missing or excess closing brace is flagged as unmatched
  const broken = '{{{x + (y + z]}}} extra }';
  const brokenState = findDelimiterMatches(broken, {start: broken.length, end: broken.length});
  assert.ok(brokenState.unmatched.length >= 2);
  assert.ok(brokenState.unmatched.some(u => u.reason === 'excess' && u.token === '}'));
  assert.ok(brokenState.unmatched.some(u => u.reason === 'unclosed' && u.token === '('));
});

test('(3) Previously created Figure Studio drawings resolve from attachment paths and update in-place', () => {
  const settings = {
    drawings: [
      {id: 'draw-comm-diag', project: normalizeDrawingProject({name: 'Commutative Diagram', width: 640, height: 420})},
      {id: 'draw-torus', project: normalizeDrawingProject({name: 'Torus Knot', width: 800, height: 600})}
    ],
    drawingAttachments: {
      'attachments/Commutative-Diagram-2.png': 'draw-comm-diag'
    }
  };
  assert.equal(resolveDrawingForAttachment(settings, 'attachments/Commutative-Diagram-2.png')?.id, 'draw-comm-diag');
  assert.equal(resolveDrawingForAttachment(settings, 'attachments/Torus-Knot.png')?.id, 'draw-torus');

  const noteSource = 'Intro\n' + buildCenteredFigureSource('attachments/Commutative-Diagram-2.png', 'Exact sequence', 75) + '\nOutro';
  const figures = findAttachmentFigures(noteSource);
  assert.equal(figures.length, 1);
  assert.equal(figures[0].widthPercent, 75);

  const replacement = updatedFigureCommand(figures[0], 'attachments/Commutative-Diagram-3.png', 80);
  const updatedSource = noteSource.slice(0, figures[0].start) + replacement + noteSource.slice(figures[0].end);
  assert.match(updatedSource, /attachments\/Commutative-Diagram-3\.png/);
  assert.match(updatedSource, /width=0\.8\\linewidth/);
  assert.match(updatedSource, /\\caption\{Exact sequence\}/);
});

test('(4) Soft-wrapped indented lines inside LaTeX environments receive hanging indentation in Live mode', () => {
  const css = fs.readFileSync(new URL('../app/src/main/assets/live-layout.css', import.meta.url), 'utf8');
  assert.match(css, /\.live-editor\s+\.live-indent-line/);
  assert.match(css, /padding-left:\s*var\(--line-indent/);
  assert.match(css, /text-indent:\s*calc\(-1\s*\*\s*var\(--line-indent/);
});

test('(5) & (6) Corollary and proposition shortcuts exist and all environment insertions indent cursor by 1 tab depth', () => {
  const corApplied = snippetInsertion('corollary');
  assert.equal(corApplied.text, '\\begin{corollary}\n  \n\\end{corollary}\n');
  assert.equal(corApplied.selectionStart, '\\begin{corollary}\n  '.length);

  const propApplied = snippetInsertion('proposition');
  assert.equal(propApplied.text, '\\begin{proposition}\n  \n\\end{proposition}\n');
  assert.equal(propApplied.selectionStart, '\\begin{proposition}\n  '.length);

  // Verify nested environment insertion indents 1 tab depth deeper than parent
  const assist = createEditorAssist({tabSize: 2});
  const nestedDoc = '  \\begin{equation*}';
  const autoClosed = assist.edit(nestedDoc, {start: nestedDoc.length, end: nestedDoc.length}, {type: 'newline'});
  assert.equal(autoClosed.text, '\n    \n  \\end{equation*}');
  assert.equal(autoClosed.selectionStart, '\n    '.length);

  const alignItem = defaultShortcuts().items.find(item => item.id === 'align-star');
  const envIns = shortcutInsertion(alignItem, '', {source: '  ', selection: {start: 2, end: 2}});
  assert.equal(envIns.text, '\\begin{align*}\n    \n  \\end{align*}\n  ');
  assert.equal(envIns.selectionStart, '\\begin{align*}\n    '.length);

  const indexHtml = fs.readFileSync(new URL('../app/src/main/assets/index.html', import.meta.url), 'utf8');
  assert.match(indexHtml, /data-insert="corollary"/);
  assert.match(indexHtml, /data-insert="proposition"/);
});

test('(7) Render mode caches SHA-256 input digests and converges in a single pass when no cross-references or TOC require rerun', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const files = {'attachments/fig1.png': bytes};
  const resources = [{path: 'texmf/tex/latex/custom.sty', bytes: new Uint8Array([10, 20, 30])}];
  const sig1 = await compileInputSignatures(files, resources, '\\usepackage{amsmath}');
  const sig2 = await compileInputSignatures(files, resources, '\\usepackage{amsmath}');
  assert.ok(sig1 && sig1.assetsSignature && sig1.inputSignature);
  assert.equal(sig1.assetsSignature, sig2.assetsSignature);
  assert.equal(sig1.inputSignature, sig2.inputSignature);

  const workerCode = fs.readFileSync(new URL('../app/src/main/assets/tex/swiftlatexpdftex.js', import.meta.url), 'utf8');
  assert.match(workerCode, /hasNewSecondary/);
  assert.match(workerCode, /else if\(pass===0&&!seed&&stable\)minimum=1/);
});

test('(8) Predictive LaTeX command completion includes {}, {}{}, and []{} argument variations', () => {
  const sqrtItems = commandCompletions('\\sqr', {start: 4, end: 4});
  const sqrtLabels = sqrtItems.map(item => item.label);
  assert.ok(sqrtLabels.includes('\\sqrt{}'), 'includes \\sqrt{}');
  assert.ok(sqrtLabels.includes('\\sqrt[]{}'), 'includes \\sqrt[]{}');
  const sqrtOpt = sqrtItems.find(item => item.label === '\\sqrt[]{}');
  assert.equal(sqrtOpt.cursorOffset, '\\sqrt['.length);

  const fracItems = commandCompletions('\\fra', {start: 4, end: 4});
  const fracEntry = fracItems.find(item => item.label === '\\frac{}{}');
  assert.ok(fracEntry, 'includes \\frac{}{}');
  assert.equal(fracEntry.cursorOffset, '\\frac{'.length);

  const usepkgItems = commandCompletions('\\usepackag', {start: 10, end: 10});
  const usepkgLabels = usepkgItems.map(item => item.label);
  assert.ok(usepkgLabels.includes('\\usepackage{}'));
  assert.ok(usepkgLabels.includes('\\usepackage[]{}'));
});

test('(9) Expression clipboard stores, deduplicates, pins, and persists mathematical snippets', () => {
  assert.ok(DEFAULT_CLIPBOARD_ITEMS.length >= 4);
  const storageMap = new Map();
  const win = {
    localStorage: {
      getItem: k => storageMap.get(k) ?? null,
      setItem: (k, v) => storageMap.set(k, String(v))
    },
    document: { dispatchEvent() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  };
  writeClipboardItems(win, []);
  saveClipboardItem(win, {label: 'Gaussian integral', text: '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}', pinned: false});
  saveClipboardItem(win, {label: 'Basel series', text: '\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}', pinned: true});
  const items = readClipboardItems(win);
  assert.equal(items.length, 2);
  assert.equal(items[0].label, 'Basel series', 'pinned item sorts to top');
  // Deduplicates when saving existing expression text
  saveClipboardItem(win, {label: 'Gaussian updated', text: '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}'});
  const afterDedup = readClipboardItems(win);
  assert.equal(afterDedup.length, 2);
  assert.equal(afterDedup[1].label, 'Gaussian updated');
});


test('(10) Figure Studio supports brush types, dashed lines, new geometric shapes, rotation, flipping, and marquee/lasso stroke slicing', async () => {
  for (const brush of ['pen', 'technical', 'calligraphy', 'marker', 'airbrush', 'chalk']) {
    assert.ok(DRAWING_BRUSH_TYPES.includes(brush));
  }
  for (const style of ['solid', 'dashed', 'dotted', 'dash-dot', 'long-dash']) {
    assert.ok(DRAWING_LINE_STYLES.includes(style));
  }
  assert.ok(lineDashPattern('dashed', 4).length > 0);
  assert.ok(lineDashPattern('dash-dot', 4).length === 4);

  for (const shape of ['triangle', 'right-triangle', 'polygon', 'star', 'diamond', 'parallelogram', 'arc', 'curve', 'wave', 'brace', 'right-angle']) {
    assert.ok(DRAWING_SHAPE_TYPES.includes(shape), `shape ${shape} is registered`);
    const geom = shapeGeometry({type: shape, x1: 20, y1: 30, x2: 160, y2: 140, sides: 6});
    assert.ok(geom && geom.commands.length >= 2 && geom.polyline.length >= 2, `shapeGeometry builds ${shape}`);
  }
  for (const tool of ['rect-select', 'lasso-select', 'double-arrow', 'coord-grid']) {
    assert.ok(DRAWING_TOOLS.includes(tool), `tool ${tool} is registered`);
  }

  // Verify rotation and flipping
  const rectItem = {id: 'r1', type: 'rectangle', x1: 100, y1: 100, x2: 200, y2: 160, color: '#253c33', thickness: 3, fill: 'none', layerId: 'layer-1'};
  const rotated = rotateDrawingItem(rectItem, {x: 150, y: 130}, Math.PI / 4);
  assert.equal(rotated.rotation, 45);

  const lineItem = {id: 'l1', type: 'line', x1: 10, y1: 20, x2: 110, y2: 80, color: '#253c33', thickness: 3, layerId: 'layer-1'};
  const bounds = drawingBounds(lineItem);
  const flippedH = flipDrawingItem(lineItem, bounds, 'horizontal');
  assert.equal(flippedH.x1, 110);
  assert.equal(flippedH.x2, 10);

  // Verify rectangular marquee stroke slicing splits a stroke crossing the selection box
  const strokeProject = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [{
      id: 'stroke-1',
      type: 'pen',
      color: '#253c33',
      thickness: 3,
      layerId: 'layer-1',
      points: [{x: 20, y: 100}, {x: 60, y: 100}, {x: 120, y: 100}, {x: 160, y: 100}, {x: 240, y: 100}]
    }]
  });
  const sliced = selectOrSliceDrawingItems(
    strokeProject,
    pt => pt.x >= 100 && pt.x <= 180 && pt.y >= 50 && pt.y <= 150,
    {sliceStrokes: true}
  );
  assert.equal(sliced.sliced, true);
  assert.equal(sliced.selectedIds.length, 1);
  assert.equal(sliced.items.length, 3, 'stroke was split into before, inside, and after segments');

  // Verify SVG & PDF vector export supports new shapes, dashed lines, opacity, and rotation
  const richProject = normalizeDrawingProject({
    width: 500,
    height: 400,
    items: [
      {id: 's1', type: 'star', x1: 40, y1: 40, x2: 180, y2: 180, sides: 5, color: '#253c33', fill: '#b5d8c1', thickness: 3, lineStyle: 'dashed', opacity: 0.8, rotation: 30, layerId: 'layer-1'},
      {id: 'w1', type: 'wave', x1: 200, y1: 60, x2: 420, y2: 160, color: '#253c33', thickness: 2, brushType: 'calligraphy', layerId: 'layer-1'}
    ]
  });
  const svgOut = await exportDrawing(richProject, {format: 'svg', createCanvas: () => makeMockCanvas(500, 400).canvas});
  const svgText = new TextDecoder().decode(svgOut.bytes);
  assert.match(svgText, /stroke-dasharray=/);
  assert.match(svgText, /transform="rotate\(30 /);
  const pdfOut = await exportDrawing(richProject, {format: 'pdf', createCanvas: () => makeMockCanvas(500, 400).canvas});
  assert.ok(pdfOut.bytes.byteLength > 200);
});

test('Round 2 (1): Reading presets view includes AxiomaTeX default preset card and reset button', () => {
  const vault = {settings: {}, notes: []};
  setAppearancePreset(vault, 'study-serif');
  assert.equal(vault.settings.appearance.preset, 'study-serif');
  setAppearancePreset(vault, 'mauve');
  assert.deepEqual(vault.settings.appearance, DEFAULT_APPEARANCE);

  const appearanceSrc = fs.readFileSync(new URL('../app/src/main/assets/appearance.mjs', import.meta.url), 'utf8');
  assert.match(appearanceSrc, /dataset\.preset\s*=\s*'mauve'/);
  assert.match(appearanceSrc, /AxiomaTeX default/);
  assert.match(appearanceSrc, /Reset to default reading setup/);
});

test('Round 2 (2): Beamer mode provides "+" button and createNoteTransaction supports kind="beamer"', () => {
  const vault = {notes: [{id: 'n1', title: 'Note 1', source: 'abc'}], settings: {}};
  const res = createNoteTransaction(vault, 'Spectral Sequences Talk', {
    id: 'deck-1',
    updatedAt: '2026-10-17T00:00:00.000Z',
    kind: 'beamer',
    beamer: {frames: [{id: 'f1', title: 'Intro', body: 'Hello'}]}
  });
  assert.equal(res.existing, false);
  assert.equal(res.note.kind, 'beamer');
  assert.ok(res.note.beamer && Array.isArray(res.note.beamer.frames));

  const workspaceSrc = fs.readFileSync(new URL('../app/src/main/assets/workspace.mjs', import.meta.url), 'utf8');
  assert.match(workspaceSrc, /pane-new-deck-button/);
  assert.match(workspaceSrc, /Start a new presentation/);
  const beamerWorkspaceSrc = fs.readFileSync(new URL('../app/src/main/assets/beamer-workspace.mjs', import.meta.url), 'utf8');
  assert.match(beamerWorkspaceSrc, /dataset\.id\s*=\s*'new-presentation'/);
});

test('Round 2 (3): Normal notes and Annotation notes support LaTeX in titles and prompt for export filename without altering note title', () => {
  const latexTitle = 'Lecture on $L^2(\\mathbb{R}^n)$ & \\textbf{Sobolev} Spaces';
  assert.equal(hasLatexInTitle(latexTitle), true);
  assert.equal(hasLatexInTitle('Plain Note Title'), false);

  const formatted = formatLatexTitle(latexTitle);
  assert.match(formatted, /\$L\^2\(\\mathbb\{R\}\^n\)\$/);
  assert.match(formatted, /\\&/);
  assert.match(formatted, /\\textbf\{Sobolev\}/);

  const noteTex = makeNoteDocument('Body text.', {title: latexTitle});
  assert.match(noteTex, /Lecture on \$L\^2\(\\mathbb\{R\}\^n\)\$ \\& \\textbf\{Sobolev\} Spaces/);

  const safeFile = plainFilenameFromTitle(latexTitle);
  assert.ok(!safeFile.includes('$') && !safeFile.includes('\\') && !safeFile.includes('{'));
  assert.match(safeFile, /Lecture/);

  const appSrc = fs.readFileSync(new URL('../app/src/main/assets/app.mjs', import.meta.url), 'utf8');
  assert.match(appSrc, /download-name-modal/);
  assert.match(appSrc, /promptDownloadFilename/);
  assert.doesNotMatch(appSrc, /note-title-preview/);
});

test('Round 2 (4): Rendering speed and typing smoothness optimizations in Live and Source modes', () => {
  const workspaceSrc = fs.readFileSync(new URL('../app/src/main/assets/workspace.mjs', import.meta.url), 'utf8');
  assert.match(workspaceSrc, /usageRefreshTimer/);

  const appSrc = fs.readFileSync(new URL('../app/src/main/assets/app.mjs', import.meta.url), 'utf8');
  assert.match(appSrc, /contextRefreshTimer/);
  assert.match(appSrc, /refreshContextNow/);
  assert.match(appSrc, /skipRefs:\s*true/);
  assert.match(appSrc, /incrementalKey:\s*sharedKey/);

  const editorToolsSrc = fs.readFileSync(new URL('../app/src/main/assets/editor-tools.mjs', import.meta.url), 'utf8');
  assert.match(editorToolsSrc, /delimSource/);
  assert.match(editorToolsSrc, /cachedDelimiters/);

  const editorSrc = fs.readFileSync(new URL('../app/src/main/assets/editor.mjs', import.meta.url), 'utf8');
  assert.match(editorSrc, /dataset\.wikiStart/);
});

test('Round 2 (5): Rectangular and Lasso selection tools cut selected fields out of strokes, lines, and 2D shapes when dragged', async () => {
  // 1. Fast 2-point stroke passing completely through a selection box (endpoints outside, middle inside)
  const fastStrokeProject = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [{
      id: 'fast-stroke',
      type: 'pen',
      color: '#253c33',
      thickness: 3,
      layerId: 'layer-1',
      points: [{x: 20, y: 120}, {x: 320, y: 120}]
    }]
  });
  const cutStroke = selectOrSliceDrawingItems(fastStrokeProject, {
    mode: 'rect',
    rect: {x: 100, y: 80, width: 100, height: 80},
    sliceStrokes: true
  });
  assert.equal(cutStroke.changed, true);
  assert.equal(cutStroke.selectedIds.length, 1);
  assert.equal(cutStroke.items.length, 3, '2-point stroke crossing selection box is sliced into left, middle (selected), and right pieces');

  // 2. 2D Shape (e.g. rectangle or ellipse) partially selected by rect-select or lasso-select is cut out of place
  const shapeProject = normalizeDrawingProject({
    width: 400,
    height: 300,
    items: [{
      id: 'circle-1',
      type: 'ellipse',
      x1: 80,
      y1: 80,
      x2: 240,
      y2: 240,
      color: '#253c33',
      fill: '#b5d8c1',
      thickness: 3,
      layerId: 'layer-1'
    }]
  });
  const cutShape = selectOrSliceDrawingItems(shapeProject, {
    mode: 'rect',
    rect: {x: 160, y: 60, width: 120, height: 200},
    sliceStrokes: true
  });
  assert.equal(cutShape.changed, true);
  assert.equal(cutShape.selectedIds.length, 1);
  const eraserCutout = cutShape.items.find(i => i.type === 'eraser' && i.closed);
  assert.ok(eraserCutout, 'inserts a closed cutout eraser polygon at the original selection position');
  const cutPiece = cutShape.items.find(i => i.id === cutShape.selectedIds[0]);
  assert.ok(cutPiece && Array.isArray(cutPiece.clip) && cutPiece.clip.length >= 3, 'creates a clipped cut-out piece for the selected field');

  // Bounding box of the cut piece matches the cut-out right half (x >= 160), not the whole circle (x >= 80)
  const pieceBounds = drawingBounds(cutPiece);
  assert.ok(pieceBounds.x >= 158, `expected cut piece bounds.x >= 158, got ${pieceBounds.x}`);

  // Dragging the cut piece translates both its geometry and clip polygon while leaving the cutout hole at x=160
  const draggedPiece = transformDrawingItem(cutPiece, pieceBounds, {...pieceBounds, x: pieceBounds.x + 50, y: pieceBounds.y + 20});
  const draggedBounds = drawingBounds(draggedPiece);
  assert.ok(Math.abs(draggedBounds.x - (pieceBounds.x + 50)) < 1);
  assert.ok(Math.abs(draggedBounds.y - (pieceBounds.y + 20)) < 1);

  // Verify panel-style rotateDrawingItem(item, deltaDegrees, center) and flipDrawingItem(item, axis, bounds)
  const rotDeg = rotateDrawingItem(draggedPiece, 30, {x: draggedBounds.x + draggedBounds.width / 2, y: draggedBounds.y + draggedBounds.height / 2});
  assert.equal(rotDeg.rotation, 30);
  const flipPanelStyle = flipDrawingItem(draggedPiece, 'horizontal', draggedBounds);
  assert.ok(Array.isArray(flipPanelStyle.clip) && flipPanelStyle.clip.length >= 3);
});

test('Round 3 (1): Granular note embedding via ![[...]] supports definitions, lemmas, theorems, corollaries, propositions, subsections, subsubsections, and custom text selections', () => {
  const analysisNote = {
    id: 'note-analysis',
    title: 'Functional Analysis',
    source: [
      '\\section{Hilbert Spaces}',
      'Introductory text on inner products.',
      '\\subsection{Orthogonality}',
      '\\begin{definition}[Inner Product Space]\\label{def:inner}',
      '  A vector space $H$ with an inner product $\\langle x,y \\rangle$.',
      '\\end{definition}',
      '\\subsubsection{Key Inequalities}',
      '\\begin{lemma}\\label{lem:parallelogram}',
      '  $\\|x+y\\|^2 + \\|x-y\\|^2 = 2\\|x\\|^2 + 2\\|y\\|^2$.',
      '\\end{lemma}',
      '\\begin{theorem}[Cauchy-Schwarz]\\label{thm:cs}',
      '  $|\\langle x, y \\rangle| \\le \\|x\\| \\|y\\|$.',
      '\\end{theorem}',
      '\\begin{corollary}\\label{cor:triangle}',
      '  $\\|x+y\\| \\le \\|x\\| + \\|y\\|$.',
      '\\end{corollary}',
      '\\begin{proposition}[Bessel Inequality]\\label{prop:bessel}',
      '  $\\sum_{n=1}^{\\infty} |\\langle x, e_n \\rangle|^2 \\le \\|x\\|^2$.',
      '\\end{proposition}',
    ].join('\n'),
  };

  const anchors = embedAnchors(analysisNote);
  // Check section, subsection, subsubsection headings
  const headings = anchors.filter(a => a.kind === 'heading');
  const subsec = headings.find(h => h.command === 'subsection');
  const subsubsec = headings.find(h => h.command === 'subsubsection');
  assert.ok(subsec && subsec.title === 'Orthogonality' && subsec.categoryLabel === 'Subsection');
  assert.ok(subsubsec && subsubsec.title === 'Key Inequalities' && subsubsec.categoryLabel === 'Subsubsection');

  // Check statement anchors
  const statements = anchors.filter(a => a.kind === 'statement');
  assert.equal(statements.length, 5);
  const kinds = statements.map(s => s.statementKind);
  assert.deepEqual(kinds, ['definition', 'lemma', 'theorem', 'corollary', 'proposition']);

  const resolver = createEmbedResolver({notes: [analysisNote]});

  // Resolve specific definition, lemma, theorem (by id, title, and \label), corollary, proposition
  const resDef = resolver.resolve('Functional Analysis#definition-1');
  assert.equal(resDef.ok, true);
  assert.match(resDef.source, /\\begin\{definition\}\[Inner Product Space\]/);

  const resLemma = resolver.resolve('Functional Analysis#lemma-1');
  assert.equal(resLemma.ok, true);
  assert.match(resLemma.source, /\\begin\{lemma\}/);

  const resThmByTitle = resolver.resolve('Functional Analysis#Cauchy-Schwarz');
  assert.equal(resThmByTitle.ok, true);
  assert.match(resThmByTitle.source, /\\begin\{theorem\}\[Cauchy-Schwarz\]/);

  const resThmByLabel = resolver.resolve('Functional Analysis#thm:cs');
  assert.equal(resThmByLabel.ok, true);
  assert.equal(resThmByLabel.source, resThmByTitle.source);

  const resCor = resolver.resolve('Functional Analysis#corollary-1');
  assert.equal(resCor.ok, true);
  assert.match(resCor.source, /\\begin\{corollary\}/);

  const resProp = resolver.resolve('Functional Analysis#proposition-1');
  assert.equal(resProp.ok, true);
  assert.match(resProp.source, /\\begin\{proposition\}\[Bessel Inequality\]/);

  // Resolve subsection and subsubsection
  const resSubsec = resolver.resolve('Functional Analysis#Orthogonality');
  assert.equal(resSubsec.ok, true);
  assert.match(resSubsec.source, /\\subsection\{Orthogonality\}/);

  const resSubsub = resolver.resolve('Functional Analysis#Key Inequalities');
  assert.equal(resSubsub.ok, true);
  assert.match(resSubsub.source, /\\subsubsection\{Key Inequalities\}/);

  // Resolve custom manual text selection (#selection=start-end and #lines=L1-L2)
  const start = analysisNote.source.indexOf('A vector space');
  const end = start + 'A vector space $H$ with an inner product $\\langle x,y \\rangle$.'.length;
  const resSel = resolver.resolve(`Functional Analysis#selection=${start}-${end}`);
  assert.equal(resSel.ok, true);
  assert.equal(resSel.source, 'A vector space $H$ with an inner product $\\langle x,y \\rangle$.');

  const resLines = resolver.resolve('Functional Analysis#lines=1-2');
  assert.equal(resLines.ok, true);
  assert.equal(resLines.source, '\\section{Hilbert Spaces}\nIntroductory text on inner products.');
});

test('Round 3 (2): Predictive calling of equation and environment labels for \\eqref{...} and \\ref{...}', () => {
  const docSource = [
    '\\section{Main Results}\\label{sec:main}',
    '\\begin{equation}',
    '  E = mc^2 \\label{eq:einstein}',
    '\\end{equation}',
    '\\begin{align}',
    '  \\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_0} \\label{eq:gauss-e} \\\\',
    '  \\nabla \\times \\mathbf{B} &= \\mu_0 \\mathbf{J} \\label{eq:ampere}',
    '\\end{align}',
    '\\begin{theorem}\\label{thm:noether}',
    '  Every differentiable symmetry has a conserved current.',
    '\\end{theorem}',
    'See \\eqref{eq: and \\ref{',
  ].join('\n');

  const usage = collectCommandUsage(docSource);
  assert.ok(usage.labels.has('eq:einstein'));
  assert.equal(usage.labels.get('eq:einstein').category, 'Equation');
  assert.match(usage.labels.get('eq:einstein').preview, /E = mc\^2/);

  assert.ok(usage.labels.has('eq:gauss-e'));
  assert.equal(usage.labels.get('eq:gauss-e').category, 'Aligned equation');
  assert.match(usage.labels.get('eq:gauss-e').preview, /\\nabla \\cdot \\mathbf\{E\}/);

  assert.ok(usage.labels.has('eq:ampere'));
  assert.equal(usage.labels.get('eq:ampere').category, 'Aligned equation');

  assert.ok(usage.labels.has('thm:noether'));
  assert.equal(usage.labels.get('thm:noether').category, 'Theorem');

  // Test \eqref{eq: completion
  const eqrefPos = docSource.indexOf('\\eqref{eq:') + '\\eqref{eq:'.length;
  const eqrefSuggestions = commandCompletions(docSource, {start: eqrefPos, end: eqrefPos});
  const eqrefNames = eqrefSuggestions.map(item => item.name);
  assert.ok(eqrefNames.includes('eq:einstein'));
  assert.ok(eqrefNames.includes('eq:gauss-e'));
  assert.ok(eqrefNames.includes('eq:ampere'));
  const gaussItem = eqrefSuggestions.find(item => item.name === 'eq:gauss-e');
  assert.equal(gaussItem.label, '\\eqref{eq:gauss-e}');
  assert.equal(gaussItem.insertText, 'eq:gauss-e}');
  assert.match(gaussItem.detail, /Aligned equation/);

  // Test \ref{ completion across vault index
  const index = createCommandUsageIndex();
  index.update('note-1', [docSource]);
  const refPos = docSource.length;
  const refSuggestions = commandCompletions(docSource, {start: refPos, end: refPos}, [], {usageIndex: index, usageKey: 'note-1'});
  const refNames = refSuggestions.map(item => item.name);
  assert.ok(refNames.includes('thm:noether'));
  assert.ok(refNames.includes('sec:main'));
  assert.ok(refNames.includes('eq:einstein'));
});

test('Round 3 (3): Overleaf-style Folder and File Tree system in Render mode manages folders, .tex files, .sty/.bib files, figures, and multi-file \\input resources', () => {
  const store = {
    info: {token: 'v1', name: 'Test Vault'},
    current: {
      notes: [
        {id: 'r-main', title: 'main.tex', kind: 'render', source: '\\documentclass{article}\n\\begin{document}\n\\input{2.1.method}\n\\end{document}'},
        {id: 'r-m1', title: '2.1.method.tex', kind: 'render', renderFolder: '2. Methodology', source: '\\subsection{Method A}\nDetails.'},
        {id: 'r-m2', title: '2.2.validation.tex', kind: 'render', renderFolder: '2. Methodology', source: '\\subsection{Validation}\nProof.'},
      ],
      settings: {},
    },
    save() { return true; },
  };

  for (const folder of ['1. Introduction', '2. Methodology', '3. Experimental Setup', '4. Results and Discussion', '5. Conclusion', 'figures']) {
    createRenderFolder(store, folder);
  }

  const tree = buildRenderFileTree({
    notes: store.current.notes,
    projectFiles: [{name: 'references.bib', bytes: 120}, {name: 'custom.sty', bytes: 240}],
    attachments: ['attachments/setup-diagram.png'],
    treeState: store.current.settings.renderFileTree,
  });

  assert.deepEqual(
    tree.root.folders.map(f => f.name),
    ['1. Introduction', '2. Methodology', '3. Experimental Setup', '4. Results and Discussion', '5. Conclusion', 'figures']
  );
  const methodFolder = tree.root.folders.find(f => f.name === '2. Methodology');
  assert.deepEqual(methodFolder.files.map(f => f.name), ['2.1.method.tex', '2.2.validation.tex']);
  assert.deepEqual(tree.root.files.map(f => f.name), ['custom.sty', 'main.tex', 'references.bib']);
  const figuresFolder = tree.root.folders.find(f => f.name === 'figures');
  assert.deepEqual(figuresFolder.files.map(f => f.name), ['setup-diagram.png']);

  // Move custom.sty into 1. Introduction and verify
  assignFileToRenderFolder(store, 'project:custom.sty', '1. Introduction');
  const updatedTree = buildRenderFileTree({
    notes: store.current.notes,
    projectFiles: [{name: 'references.bib', bytes: 120}, {name: 'custom.sty', bytes: 240}],
    attachments: [],
    treeState: store.current.settings.renderFileTree,
  });
  const introFolder = updatedTree.root.folders.find(f => f.name === '1. Introduction');
  assert.deepEqual(introFolder.files.map(f => f.name), ['custom.sty']);

  // Rename and delete folder
  renameRenderFolder(store, '5. Conclusion', '5. Summary and Conclusion');
  assert.ok(store.current.settings.renderFileTree.folders.includes('5. Summary and Conclusion'));
  deleteRenderFolder(store, '3. Experimental Setup');
  assert.ok(!store.current.settings.renderFileTree.folders.includes('3. Experimental Setup'));

  // Verify multi-file Render texResources for \input{...}
  const texRes = buildRenderTreeTexResources(store, 'r-main');
  assert.ok(texRes.some(r => r.path === 'texmf/axiom-render/2.1.method.tex'));
  assert.ok(texRes.some(r => r.path === 'texmf/axiom-render/2._Methodology/2.1.method.tex'));
  assert.equal(resolveRenderSubfileByInput('2. Methodology/2.1.method', store, 'r-main')?.id, 'r-m1');
  assert.equal(resolveRenderSubfileByInput('2.1.method.tex', store, 'r-main')?.id, 'r-m1');
});

test('Round 3 (4): Clickable matrix LaTeX shortcut omits $$...$$ math wrapper and migrates legacy saved shortcuts', () => {
  const matrixIns = snippetInsertion('matrix');
  assert.equal(matrixIns.text, '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}');
  assert.ok(!matrixIns.text.includes('$$'), 'matrix shortcut does not wrap in $$...$$');

  const defaults = defaultShortcuts();
  const matrixDefault = defaults.items.find(item => item.id === 'matrix');
  assert.equal(matrixDefault.template, '\\begin{pmatrix}a{{cursor}}&b\\\\c&d\\end{pmatrix}');

  // Legacy saved shortcut with $$...$$ is migrated automatically
  const migrated = normalizeShortcuts({
    version: 1,
    items: [{
      id: 'matrix',
      label: 'matrix',
      title: 'Matrix',
      kind: 'template',
      template: '$$\\begin{pmatrix}a{{cursor}}&b\\\\c&d\\end{pmatrix}$$',
    }],
  });
  const migratedMatrix = migrated.items.find(item => item.id === 'matrix');
  assert.equal(migratedMatrix.template, '\\begin{pmatrix}a{{cursor}}&b\\\\c&d\\end{pmatrix}');
});

test('Round 3 (5): Style files (.sty) can be added and included in normal notes, Annotation Notes, and Render mode documents', async () => {
  const store = {
    info: {token: 'vault-sty', name: 'Style Vault'},
    current: {notes: [], settings: {}},
    save() { return true; },
    notify() {},
  };

  const saved = await saveVaultProjectFile(store, {
    name: ' quantum_macros ',
    source: '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesPackage{quantum_macros}\n\\newcommand{\\ket}[1]{|#1\\rangle}\n',
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.file.name, 'quantum_macros.sty');

  const styles = await listVaultStyleFiles(store);
  assert.equal(styles.length, 1);
  assert.equal(styles[0].name, 'quantum_macros.sty');
  assert.equal(styles[0].stem, 'quantum_macros');

  const resources = await loadVaultProjectResources(store);
  assert.equal(resources.texResources.length, 1);
  assert.equal(resources.texResources[0].path, 'texmf/axiom-vault/quantum_macros.sty');

  // Include in a normal note or PDF Annotation Note
  const noteIncluded = includeStyleFileInNote({
    source: 'Consider $\\ket{\\psi}$.',
    preamble: '\\usepackage{amsmath}',
    styleName: 'quantum_macros.sty',
    isRender: false,
  });
  assert.equal(noteIncluded.added, true);
  assert.match(noteIncluded.preamble, /\\usepackage\{quantum_macros\}/);

  // Include in a Render mode document
  const renderIncluded = includeStyleFileInNote({
    source: '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nHello.\n\\end{document}',
    styleName: 'quantum_macros.sty',
    isRender: true,
  });
  assert.equal(renderIncluded.added, true);
  assert.match(renderIncluded.source, /\\usepackage\{quantum_macros\}\r?\n\\begin\{document\}/);
});

test('Round 3 (6): "Apply layout" button is universally available across Page layout, Margins, Font and colors, and PDF layout footer', () => {
  const indexHtml = fs.readFileSync(new URL('../app/src/main/assets/index.html', import.meta.url), 'utf8');
  for (const id of ['pdf-layout-apply', 'pdf-margins-apply', 'pdf-appearance-apply', 'pdf-footer-apply']) {
    const matches = findHtmlTags(indexHtml, 'button', attrs => attrs.get('data-id') === id);
    assert.equal(matches.length, 1, `Expected exactly one <button data-id="${id}">`);
    const {attrs} = matches[0];
    assert.equal(attrs.get('type'), 'submit', `${id} must have type="submit"`);
    assert.ok(hasHtmlClass(attrs, 'button'), `${id} must include class "button"`);
    assert.ok(hasHtmlClass(attrs, 'apply-layout'), `${id} must include class "apply-layout"`);
  }
});

test('Round 4 (1): "+ Style (.sty)" button matches sibling toolbar controls across Note Taking, Beamer, and Render modes', () => {
  const compactCss = fs.readFileSync(new URL('../app/src/main/assets/compact-ui.css', import.meta.url), 'utf8');
  const packagesCss = fs.readFileSync(new URL('../app/src/main/assets/packages.css', import.meta.url), 'utf8');
  const appearanceCss = fs.readFileSync(new URL('../app/src/main/assets/appearance.css', import.meta.url), 'utf8');
  assert.match(compactCss, /\.preamble-tools>\.quick-sty-button,\.preamble-tools>\.project-files-button[^{]*\{[^}]*border:0;[^}]*background:transparent;[^}]*color:var\(--muted\)/);
  assert.match(packagesCss, /\.packages-panel \.button,\.style-files-actions \.button\{/);
  assert.match(appearanceCss, /\.quick-sty-button/);
});

test('Round 4 (2): Render mode file tree is hidden in PDF mode (visible only in Source and Live modes) and uses AxiomaTeX native palette variables', () => {
  const fileTreeCss = fs.readFileSync(new URL('../app/src/main/assets/render-file-tree.css', import.meta.url), 'utf8');
  const fileTreeMjs = fs.readFileSync(new URL('../app/src/main/assets/render-file-tree.mjs', import.meta.url), 'utf8');
  const appMjs = fs.readFileSync(new URL('../app/src/main/assets/app.mjs', import.meta.url), 'utf8');

  // Verify CSS hides file tree in PDF mode and uses AxiomaTeX native theme variables
  assert.match(fileTreeCss, /\[data-editor-mode="pdf"\]\s*\.overleaf-file-tree/);
  assert.match(fileTreeCss, /\.render-workspace-body\[data-editor-mode="pdf"\]\s*>\s*\.overleaf-file-tree/);
  assert.match(fileTreeCss, /var\(--paper/);
  assert.match(fileTreeCss, /var\(--teal/);
  assert.ok(!fileTreeCss.includes('#252d38') && !fileTreeCss.includes('#1e2530'), 'dark hardcoded background colors removed');

  // Verify JS hides file tree in PDF mode and updates on setMode
  assert.match(fileTreeMjs, /if\s*\(\s*m\s*===\s*['"]pdf['"]\s*\)\s*\{\s*sidebar\.hidden\s*=\s*true;\s*reopenBar\.hidden\s*=\s*true;/);
  assert.match(fileTreeMjs, /setMode\s*\(\s*nextMode\s*\)\s*\{\s*syncVisibility\s*\(\s*nextMode\s*\)\s*;?\s*\}/);
  assert.match(appMjs, /renderFileTree\?\.setMode\?\.\(\s*mode\s*\)/);
});

test('Round 5 (1): \\eqref{...} and \\ref{...} predictive label completion lists ONLY labels defined within the current note, never labels from other vault notes', () => {
  const currentNoteSource = [
    '\\section{Current Note}',
    '\\begin{equation}\\label{eq:local-euler}',
    '  e^{i\\pi} + 1 = 0',
    '\\end{equation}',
    '\\begin{align}',
    '  f(x) &= x^2 \\label{eq:local-align-1} \\\\',
    '  g(x) &= x^3 \\label{eq:local-align-2}',
    '\\end{align}',
    '\\begin{theorem}\\label{thm:local-fundamental}',
    '  Every local label is suggested.',
    '\\end{theorem}'
  ].join('\n');

  const otherVaultNote1 = '\\begin{equation}\\label{eq:foreign-fourier} \\hat{f}(\\xi) \\end{equation}\\begin{lemma}\\label{lem:foreign-bound}x\\end{lemma}';
  const otherVaultNote2 = '\\begin{equation}\\label{eq:vault-maxwell} \\nabla \\cdot E = \\rho \\end{equation}';

  const usageIndex = createCommandUsageIndex();
  usageIndex.seed([
    {id: 'note-current', source: currentNoteSource},
    {id: 'note-other-1', source: otherVaultNote1},
    {id: 'note-other-2', source: otherVaultNote2}
  ]);
  const globalSnapshot = usageIndex.snapshot();
  assert.ok(globalSnapshot.labels.has('eq:foreign-fourier'), 'vault index still tracks all notes internally');

  // Test \eqref{ completion inside currentNoteSource
  const eqrefDoc = currentNoteSource + '\nAs shown in \\eqref{';
  const eqrefItems = commandCompletions(eqrefDoc, {start: eqrefDoc.length, end: eqrefDoc.length}, {
    sources: ['\\newcommand{\\R}{\\mathbb{R}}', currentNoteSource, otherVaultNote1],
    labelSources: [currentNoteSource],
    index: globalSnapshot,
    limit: 20
  });
  const eqrefLabels = eqrefItems.map(item => item.name);
  assert.ok(eqrefLabels.includes('eq:local-euler'));
  assert.ok(eqrefLabels.includes('eq:local-align-1'));
  assert.ok(eqrefLabels.includes('eq:local-align-2'));
  assert.ok(eqrefLabels.includes('thm:local-fundamental'));
  assert.ok(!eqrefLabels.includes('eq:foreign-fourier'), 'must NOT suggest labels from other vault notes');
  assert.ok(!eqrefLabels.includes('lem:foreign-bound'), 'must NOT suggest lemma labels from other vault notes');
  assert.ok(!eqrefLabels.includes('eq:vault-maxwell'), 'must NOT suggest labels from global vault index');

  // Test \ref{ completion inside currentNoteSource
  const refDoc = currentNoteSource + '\nBy Theorem~\\ref{';
  const refItems = commandCompletions(refDoc, {start: refDoc.length, end: refDoc.length}, {
    sources: [currentNoteSource, otherVaultNote2],
    labelSources: [currentNoteSource],
    index: globalSnapshot,
    limit: 20
  });
  const refLabels = refItems.map(item => item.name);
  assert.deepEqual(
    new Set(refLabels),
    new Set(['eq:local-euler', 'eq:local-align-1', 'eq:local-align-2', 'thm:local-fundamental'])
  );

  // Prefix filtering within current note
  const filteredDoc = currentNoteSource + '\nSee \\eqref{eq:local-align';
  const filteredItems = commandCompletions(filteredDoc, {start: filteredDoc.length, end: filteredDoc.length}, {
    labelSources: [currentNoteSource],
    index: globalSnapshot
  });
  assert.deepEqual(filteredItems.map(i => i.name).sort(), ['eq:local-align-1', 'eq:local-align-2']);
});

test('Round 5 (2) & (5): "Edit figure" button and all sibling UI controls share consistent styling across themes and modes', () => {
  const iwCss = fs.readFileSync(new URL('../app/src/main/assets/image-workflow.css', import.meta.url), 'utf8');
  const compactCss = fs.readFileSync(new URL('../app/src/main/assets/compact-ui.css', import.meta.url), 'utf8');
  const appearanceCss = fs.readFileSync(new URL('../app/src/main/assets/appearance.css', import.meta.url), 'utf8');
  const calloutDefaultsMjs = fs.readFileSync(new URL('../app/src/main/assets/callout-defaults.mjs', import.meta.url), 'utf8');

  assert.match(iwCss, /\.preamble-tools>\.image-figure-size-button,\.preamble-tools>\.image-edit-drawing-button\{/);
  assert.match(iwCss, /\.image-workflow-dialog \.iw-button\[hidden\]\{display:none!important\}/);
  assert.match(iwCss, /\.image-workflow-dialog \.iw-figure-width\[hidden\]\{display:none!important\}/);
  assert.match(compactCss, /\.preamble-tools>\.quick-sty-button,\.preamble-tools>\.project-files-button,\.preamble-tools>\.image-figure-size-button,\.preamble-tools>\.image-edit-drawing-button\{/);
  assert.match(appearanceCss, /\.image-edit-drawing-button/);
  assert.match(appearanceCss, /\.ap-footer button,\.ap-reset-reading\{/);
  assert.match(calloutDefaultsMjs, /button\.className='button'/);
});

test('Round 5 (3): Figure Studio edits existing figures directly via lossless PNG project chunks and attachment-backed image items', async () => {
  const minimalPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  // 1. Lossless PNG project metadata round-trip alongside 300 DPI pHYs chunk
  const vectorProject = normalizeDrawingProject({
    name: 'Collinear vs Concurrent',
    width: 640,
    height: 480,
    dpi: 300,
    items: [
      {id: 'line-a', type: 'line', layerId: 'layer-1', color: '#253c33', thickness: 3, x1: 40, y1: 60, x2: 520, y2: 380},
      {id: 'math-p', type: 'math', layerId: 'layer-1', color: '#253c33', thickness: 3, x: 180, y: 120, latex: 'P_1 \\cap P_2', fontSize: 24, width: 72, height: 30, baseline: 22, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: null}
    ]
  });
  const encodedPng = embedPngDrawingProject(embedPngDPI(minimalPng, 300), vectorProject, {drawingId: 'draw-collinear-1'});
  assert.equal(readPngDPI(encodedPng), 300);
  const restored = readPngDrawingProject(encodedPng);
  assert.ok(restored);
  assert.equal(restored.drawingId, 'draw-collinear-1');
  assert.deepEqual(restored.project, vectorProject);

  // 2. Attachment-backed type: 'image' item supports normalization, backup verification, painting, transforms, and marquee cut-out slicing
  const attachmentPath = 'attachments/Collinear-vs-Concurrent.png';
  const importedProject = normalizeDrawingProject({
    name: 'Collinear vs Concurrent',
    width: 600,
    height: 400,
    dpi: 300,
    items: [{
      id: 'figure-image-1',
      type: 'image',
      layerId: 'layer-1',
      color: '#253c33',
      thickness: 3,
      x1: 0,
      y1: 0,
      x2: 600,
      y2: 400,
      attachmentPath,
      naturalWidth: 1200,
      naturalHeight: 800
    }]
  });

  // Strict backup merge validation (sameDrawingData check)
  const merged = mergeDrawingBackups([], [{id: 'fig-imported-1', project: importedProject}]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'fig-imported-1');

  // Active attachment retention & collision remapping in portable backups
  const activePaths = collectActiveAttachmentPaths({notes: [], settings: {drawings: merged}});
  assert.deepEqual(activePaths, [attachmentPath]);
  const remapped = await remapDrawingBackupRecords(merged, {
    noteIdMap: new Map(),
    attachmentMap: new Map([[attachmentPath, 'attachments/Collinear-vs-Concurrent-2.png']])
  });
  assert.equal(remapped[0].project.items[0].attachmentPath, 'attachments/Collinear-vs-Concurrent-2.png');

  // Register drawable and verify synchronous 60fps canvas painting, hit testing, transform, rotate, flip, and rectangular cut-out
  let drawnArgs = null;
  const mockDrawable = {width: 1200, height: 800};
  registerDrawingImageSource(attachmentPath, {drawable: mockDrawable});
  assert.equal(resolveDrawingImageSource(importedProject.items[0])?.drawable, mockDrawable);

  const ctx = makeMockCanvas(600, 400);
  ctx.drawImage = (...args) => { drawnArgs = args; };
  paintDrawingItem(ctx, importedProject.items[0]);
  assert.ok(drawnArgs, 'paintDrawingItem draws registered image source');
  assert.equal(drawnArgs[0], mockDrawable);
  assert.equal(drawnArgs[3], 600);
  assert.equal(drawnArgs[4], 400);

  const imgItem = importedProject.items[0];
  assert.equal(hitDrawingItem(imgItem, {x: 300, y: 200}), true);
  assert.equal(hitDrawingItem(imgItem, {x: 700, y: 500}), false);

  const moved = transformDrawingItem(imgItem, {x: 0, y: 0, width: 600, height: 400}, {x: 50, y: 25, width: 300, height: 200});
  assert.deepEqual({x1: moved.x1, y1: moved.y1, x2: moved.x2, y2: moved.y2}, {x1: 50, y1: 25, x2: 350, y2: 225});

  const rotated = rotateDrawingItem(imgItem, 30, {x: 300, y: 200});
  assert.equal(rotated.rotation, 30);

  const flipped = flipDrawingItem(imgItem, 'horizontal', {x: 0, y: 0, width: 600, height: 400});
  assert.equal(flipped.x1, 600);
  assert.equal(flipped.x2, 0);

  const sliced = selectOrSliceDrawingItems(importedProject, {
    mode: 'rect',
    rect: {x: 100, y: 80, width: 200, height: 150},
    sliceStrokes: true
  });
  assert.equal(sliced.sliced, true, 'rectangular selection cuts a sub-field out of an imported figure image');
  assert.equal(sliced.selectedIds.length, 1);
  assert.ok(sliced.items.some(i => i.type === 'eraser' && i.closed), 'adds cutout mask on original image');
  assert.ok(sliced.items.some(i => i.type === 'image' && Array.isArray(i.clip) && i.clip.length === 4), 'creates movable clipped image piece');

  // resolveDrawingForAttachment must NOT falsely match an unrelated drawing or empty blank drawing
  const unrelatedSettings = {
    drawings: [{id: 'other-draw', project: normalizeDrawingProject({name: 'Other Topic', width: 640, height: 480})}]
  };
  assert.equal(resolveDrawingForAttachment(unrelatedSettings, attachmentPath), null);
  registerDrawingImageSource(attachmentPath, null);
});

test('Round 5 (4): "Edit figure" acts as a 1-click shortcut for a single figure and opens the Figure specifier dialog when multiple figures exist, matching "Edit in Figure studio"', () => {
  function makeMockDom() {
    const setConnected = (el, connected) => {
      el.isConnected = connected;
      for (const ch of el.children || []) setConnected(ch, connected);
    };
    const createNode = (tag = 'div') => {
      const listeners = new Map();
      const classes = new Set();
      const attrs = new Map();
      const node = {
        tagName: tag.toUpperCase(),
        nodeType: 1,
        children: [],
        parentNode: null,
        isConnected: false,
        hidden: false,
        disabled: false,
        open: false,
        value: '',
        checked: false,
        textContent: '',
        title: '',
        dataset: {},
        style: {},
        ownerDocument: null,
        classList: {
          add: (...c) => c.forEach(x => classes.add(x)),
          remove: (...c) => c.forEach(x => classes.delete(x)),
          toggle: (c, force) => {
            const on = force === undefined ? !classes.has(c) : Boolean(force);
            if (on) classes.add(c); else classes.delete(c);
            return on;
          },
          contains: c => classes.has(c)
        },
        get className() { return [...classes].join(' '); },
        set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach(x => classes.add(x)); },
        setAttribute(k, v) {
          attrs.set(k, String(v));
          if (k.startsWith('data-')) {
            const prop = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            node.dataset[prop] = String(v);
          }
        },
        getAttribute(k) { return attrs.get(k) ?? null; },
        removeAttribute(k) { attrs.delete(k); },
        append(...kids) {
          for (const kid of kids) {
            if (kid && typeof kid === 'object') {
              kid.parentNode = node;
              setConnected(kid, node.isConnected);
              node.children.push(kid);
            }
          }
        },
        replaceChildren(...kids) { node.children = []; node.append(...kids); },
        remove() {
          if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(c => c !== node);
          setConnected(node, false);
        },
        focus() { doc.activeElement = node; },
        showModal() { node.open = true; },
        close() { node.open = false; },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
          if (listeners.has(type)) listeners.set(type, listeners.get(type).filter(f => f !== fn));
        },
        dispatchEvent(ev) {
          for (const fn of listeners.get(ev.type) || []) fn(ev);
          return true;
        },
        click() {
          node.dispatchEvent({type: 'click', target: node, preventDefault() {}, stopImmediatePropagation() {}});
        },
        set innerHTML(html) {
          node.children = [];
          const tagRe = /<(h2|h3|p|div|span|small|label|select|input|output|textarea|button|section|img)\b([^>]*)>/gi;
          let m;
          while ((m = tagRe.exec(html))) {
            const child = createNode(m[1]);
            child.ownerDocument = doc;
            const attrStr = m[2] || '';
            const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
            let am;
            while ((am = attrRe.exec(attrStr))) {
              if (am[1] === 'hidden') child.hidden = true;
              else if (am[1] === 'class') child.className = am[2] || '';
              else if (am[1] === 'value') child.value = am[2] || '';
              else child.setAttribute(am[1], am[2] ?? '');
            }
            node.children.push(child);
          }
        },
        querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
        querySelectorAll(sel) {
          const results = [];
          const matchSingle = (el, s) => {
            s = s.trim();
            const dataMatch = s.match(/^\[data-([a-z-]+)="([^"]+)"\]$/);
            if (dataMatch) return el.getAttribute(`data-${dataMatch[1]}`) === dataMatch[2];
            if (s.startsWith('.')) return el.classList.contains(s.slice(1));
            if (s === '#preamble-tools') return el.getAttribute('id') === 'preamble-tools';
            return el.tagName.toLowerCase() === s.toLowerCase();
          };
          const parts = sel.split(',');
          const visit = el => {
            for (const ch of el.children) {
              if (parts.some(p => matchSingle(ch, p))) results.push(ch);
              visit(ch);
            }
          };
          visit(node);
          return results;
        }
      };
      node.ownerDocument = null;
      return node;
    };
    const doc = {
      activeElement: null,
      defaultView: {
        MutationObserver: null,
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
      },
      createElement(tag) { const n = createNode(tag); n.ownerDocument = doc; return n; }
    };
    const root = doc.createElement('div');
    root.isConnected = true;
    const tools = doc.createElement('div');
    tools.setAttribute('data-id', 'preamble-tools');
    root.append(tools);
    return {doc, root, tools};
  }

  // Case A: Single figure in note -> "Edit figure" is a direct 1-click shortcut identical to "Edit in Figure studio"
  const dom1 = makeMockDom();
  const singleSource = 'Text\n' + buildCenteredFigureSource('attachments/Collinear-vs-Concurrent.png', 'Geometry', 72) + '\nMore';
  const calls1 = [];
  const wf1 = createImageWorkflow({
    root: dom1.root,
    getContext: () => ({noteId: 'note-1', frameId: null, vaultToken: 'tok-1', source: singleSource, preamble: '', caret: {start: 0, end: 0}}),
    insertSource: async () => true,
    onEditDrawing: detail => calls1.push(detail)
  });

  const editBtn1 = dom1.tools.querySelector('.image-edit-drawing-button');
  const sizeBtn1 = dom1.tools.querySelector('.image-figure-size-button');
  assert.ok(editBtn1 && sizeBtn1);
  assert.equal(editBtn1.hidden, false);
  assert.equal(sizeBtn1.hidden, false);

  editBtn1.click();
  assert.equal(calls1.length, 1, 'Edit figure immediately invokes figure studio for single figure');
  assert.equal(calls1[0].attachmentPath, 'attachments/Collinear-vs-Concurrent.png');

  // Now click "Figure size" -> "Edit in Figure studio" and verify identical payload
  sizeBtn1.click();
  const sizeDialog1 = dom1.root.children.find(c => c.classList.contains('iw-size-dialog'));
  assert.ok(sizeDialog1 && sizeDialog1.open);
  assert.equal(sizeDialog1.querySelector('[data-is="width-wrap"]').hidden, false);
  assert.equal(sizeDialog1.querySelector('[data-is="apply"]').hidden, false);
  sizeDialog1.querySelector('[data-is="edit-drawing"]').click();
  assert.equal(calls1.length, 2);
  assert.deepEqual(calls1[0], calls1[1], '"Edit figure" and "Edit in Figure studio" produce 100% identical edit payloads');
  wf1.dispose();

  // Case B: Multiple figures in note -> "Edit figure" opens the Figure specifier dialog so user can choose which figure to edit
  const dom2 = makeMockDom();
  const multiSource = [
    'Intro',
    buildCenteredFigureSource('attachments/Collinear-vs-Concurrent.png', 'First', 72),
    'Middle',
    buildCenteredFigureSource('attachments/Projective-Duality.png', 'Second', 85)
  ].join('\n\n');
  const calls2 = [];
  const wf2 = createImageWorkflow({
    root: dom2.root,
    getContext: () => ({noteId: 'note-2', frameId: null, vaultToken: 'tok-1', source: multiSource, preamble: '', caret: {start: 0, end: 0}}),
    insertSource: async () => true,
    onEditDrawing: detail => calls2.push(detail)
  });

  const editBtn2 = dom2.tools.querySelector('.image-edit-drawing-button');
  editBtn2.click();
  assert.equal(calls2.length, 0, 'does not guess blindly when multiple figures exist; opens Figure specifier');
  const sizeDialog2 = dom2.root.children.find(c => c.classList.contains('iw-size-dialog'));
  assert.ok(sizeDialog2 && sizeDialog2.open, 'Figure specifier dialog is open');
  assert.equal(sizeDialog2.querySelector('[data-is="title"]').textContent, 'Edit figure');
  assert.equal(sizeDialog2.querySelector('[data-is="width-wrap"]').hidden, true, 'width slider hidden in Edit figure chooser mode');
  assert.equal(sizeDialog2.querySelector('[data-is="apply"]').hidden, true, 'Apply size hidden in Edit figure chooser mode');
  assert.equal(sizeDialog2.querySelector('[data-is="edit-drawing"]').classList.contains('iw-primary'), true);

  const figSelect = sizeDialog2.querySelector('[data-is="figure"]');
  assert.equal(figSelect.children.length, 2);
  assert.equal(figSelect.children[0].textContent, '1. Collinear-vs-Concurrent.png');
  assert.equal(figSelect.children[1].textContent, '2. Projective-Duality.png');

  // Choose figure 2 in the specifier and click "Edit in Figure studio"
  figSelect.value = '1';
  sizeDialog2.querySelector('[data-is="edit-drawing"]').click();
  assert.equal(calls2.length, 1);
  assert.equal(calls2[0].attachmentPath, 'attachments/Projective-Duality.png');
  assert.equal(sizeDialog2.open, false);
  wf2.dispose();
});




