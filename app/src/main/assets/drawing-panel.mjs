import {
  DRAWING_TOOLS,
  DRAWING_BRUSH_TYPES,
  DRAWING_LINE_STYLES,
  DRAWING_ARROW_STYLES,
  DRAWING_ARROW_MID_STYLES,
  DRAWING_HATCH_STYLES,
  DRAWING_PHYSICS_SEGMENT_TYPES,
  DRAWING_PHYSICS_BOX_TYPES,
  DRAWING_3D_SOLID_TYPES,
  DRAWING_ARROWABLE_TYPES,
  FILLED_SHAPE_TYPES,
  DRAWING_DPI_OPTIONS,
  DEFAULT_DRAWING_DPI,
  DRAWING_LIMITS,
  normalizeDrawingProject,
  copyDrawingProject,
  drawingDimensions,
  drawingDPI,
  embedPngDPI,
  embedPngDrawingProject,
  rawDrawingBounds,
  drawingBounds,
  hitDrawingItem,
  transformDrawingItem,
  rotateDrawingItem,
  flipDrawingItem,
  selectOrSliceDrawingItems,
  renderDrawing,
  renderDrawingExport,
  releaseDrawingRenderer,
  drawingSelectionBounds,
  orderedDrawingItems,
  registerDrawingImageSource,
} from './drawing-model.mjs';
import { DRAWING_TEMPLATES } from './drawing-physics-shapes.mjs';
import { buildMathPlotItems, createPlotterDialog } from './drawing-plotter.mjs';
import { exportDrawingTikZ } from './drawing-tikz-export.mjs';
import { createDrawingLayer, updateDrawingLayer, reorderDrawingLayer, deleteDrawingLayer, duplicateDrawingLayer, mergeDrawingLayerDown, mergeVisibleDrawingLayers, drawingSelectionIds, moveDrawingSelection, groupDrawingSelection, ungroupDrawingSelection } from './drawing-layers.mjs';
import { createDrawingSnapIndex, snapDrawingPoint, snapDrawingTranslation } from './drawing-snapping.mjs';
import { mathLabelBounds } from './drawing-math-model.mjs';
import { createToolbarPopover, positionFloatingPanel } from './toolbar-hover-menus.mjs';

let serial = 0;
let sharedClipboard = null;

export function clearDrawingClipboard() {
  sharedClipboard = null;
}

const SWATCH_COLORS = Object.freeze([
  { hex: '#111827', name: 'Publication Black' },
  { hex: '#2563eb', name: 'Physics Blue' },
  { hex: '#dc2626', name: 'Force Red' },
  { hex: '#15803d', name: 'Field Green' },
  { hex: '#d97706', name: 'Energy Amber' },
  { hex: '#7c3aed', name: 'Quantum Violet' },
]);

const MATH_CHIPS = Object.freeze([
  { label: 'vec', tex: '\\vec{}', back: 1, title: 'Vector arrow \\vec{}' },
  { label: 'hat', tex: '\\hat{}', back: 1, title: 'Unit vector \\hat{}' },
  { label: 'θ', tex: '\\theta', back: 0, title: 'Theta' },
  { label: 'α', tex: '\\alpha', back: 0, title: 'Alpha' },
  { label: 'π', tex: '\\pi', back: 0, title: 'Pi' },
  { label: 'Δ', tex: '\\Delta', back: 0, title: 'Delta' },
  { label: 'a/b', tex: '\\frac{}{}', back: 3, title: 'Fraction' },
  { label: '∫', tex: '\\int_{}^{}', back: 4, title: 'Integral' },
  { label: '°', tex: '^\\circ', back: 0, title: 'Degree symbol' },
  { label: 'Ω', tex: '\\Omega', back: 0, title: 'Ohm / Omega' },
  { label: 'μ', tex: '\\mu', back: 0, title: 'Mu' },
  { label: 'λ', tex: '\\lambda', back: 0, title: 'Lambda' },
]);

const shortLabels = {
  'rect-select': 'Rect Slice',
  'lasso-select': 'Lasso Slice',
  line: 'Line',
  polyline: 'Polyline',
  'right-angle': 'Right Angle',
  arrow: 'Vector Arrow',
  'double-arrow': 'Double Arrow',
  curve: 'Bezier Curve',
  arc: 'Angle Arc',
  wave: 'Sine Wave',
  brace: 'Curly Brace',
  axes: 'Coord Axes',
  'coord-grid': 'Coord Grid',
  rectangle: 'Rectangle',
  triangle: 'Triangle',
  'right-triangle': 'Right Tri',
  polygon: 'Polygon',
  star: 'Star',
  diamond: 'Diamond',
  parallelogram: 'Parallelogram',
  ellipse: 'Ellipse',
  'point-dot': 'Point Dot',
  'solid-cube': '3D Cube',
  'solid-cylinder': '3D Cylinder',
  'solid-cone': '3D Cone',
  'solid-sphere': '3D Sphere',
  spring: 'Spring',
  pulley: 'Pulley',
  'hatched-plane': 'Incline / Wall',
  resistor: 'Resistor',
  capacitor: 'Capacitor',
  inductor: 'Inductor',
  battery: 'Battery',
  ground: 'Ground',
  'lens-convex': 'Convex Lens',
  'lens-concave': 'Concave Lens',
  'charge-pos': '+ Charge',
  'charge-neg': '− Charge',
  'field-in': '⊗ Field In',
  'field-out': '⊙ Field Out',
};

const icons = {
  select: '<path d="m5 3 13 10-7 1-3 7Z"/>',
  'rect-select': '<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3 2"/>',
  'lasso-select': '<path d="M7 5c5-2 12 0 13 5s-3 9-8 9c-2 0-4 2-6 1s-2-4 1-5c-3-2-4-8 0-10Z" stroke-dasharray="3 2"/>',
  pen: '<path d="m4 16 12-12 4 4-12 12-5 1Z M13 7l4 4"/>',
  eraser: '<path d="m4 13 9-10 8 8-9 10H9Z M8 9l8 8 M12 21h9"/>',
  fill: '<path d="m5 4 12 12 M8 4l11 10-8 8L1 12Z M21 15s-3 4-3 5a3 3 0 0 0 6 0c0-1-3-5-3-5Z"/>',
  eyedropper: '<path d="m14 5 5 5M16 3l5 5-2 2-5-5 2-2ZM4 20l2-6 8-8 4 4-8 8-6 2Z"/>',
  line: '<path d="M4 20 20 4"/>',
  polyline: '<path d="M4 18 9 7l6 8 5-10"/><circle cx="4" cy="18" r="1.4" fill="currentColor"/><circle cx="9" cy="7" r="1.4" fill="currentColor"/><circle cx="15" cy="15" r="1.4" fill="currentColor"/><circle cx="20" cy="5" r="1.4" fill="currentColor"/>',
  arrow: '<path d="M4 20 19 5"/><path d="M12 5h7v7" fill="none"/>',
  'double-arrow': '<path d="M5 19 19 5 M13 5h6v6 M11 19H5v-6"/>',
  axes: '<path d="M5 3v16h16 M2.5 5.5 5 3l2.5 2.5 M18.5 16.5 21 19l-2.5 2.5"/>',
  'coord-grid': '<path d="M4 4h16v16H4z M4 9h16 M4 14h16 M9 4v16 M14 4v16 M12 3v18 M3 12h18"/>',
  'right-angle': '<path d="M6 4v14h14 M6 13h5v5"/>',
  rectangle: '<rect x="4" y="5" width="16" height="14" rx="1"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
  triangle: '<path d="M12 4 21 19H3Z"/>',
  'right-triangle': '<path d="M5 4v15h15Z"/>',
  polygon: '<path d="M12 3 20 8v8l-8 5-8-5V8Z"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9Z"/>',
  diamond: '<path d="M12 3 21 12 12 21 3 12Z"/>',
  parallelogram: '<path d="M7 5h14l-4 14H3Z"/>',
  arc: '<path d="M5 18A11 11 0 0 1 19 7"/>',
  curve: '<path d="M4 18Q12 2 20 18"/><circle cx="12" cy="6" r="1.4" fill="currentColor"/>',
  wave: '<path d="M3 12c2.2-6 4.5-6 6.7 0s4.5 6 6.7 0 4.5-6 4.6 0"/>',
  brace: '<path d="M4 8c0-2 2-3 4-3h2c1 0 2-1 2-2 0 1 1 2 2 2h2c2 0 4 1 4 3"/>',
  plot: '<path d="M3 19h18 M5 21V3 M5 17c3-12 6-12 8-4s4 8 7-6"/>',
  physics: '<circle cx="12" cy="12" r="2" fill="currentColor"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(30 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-30 12 12)"/>',
  spring: '<path d="M2 12h3l1.5-5 2.5 10 2.5-10 2.5 10 2.5-10 1.5 5h4"/>',
  resistor: '<path d="M2 12h4l1.5-4 2.5 8 2.5-8 2.5 8 2.5-8 1.5 4h3"/>',
  capacitor: '<path d="M2 12h7.5 M9.5 6v12 M14.5 6v12 M14.5 12H22"/>',
  inductor: '<path d="M2 14h3a2.2 2.2 0 0 1 4.4 0 2.2 2.2 0 0 1 4.4 0 2.2 2.2 0 0 1 4.4 0H22"/>',
  battery: '<path d="M2 12h7 M9 5v14 M14 8v8 M14 12h8"/>',
  ground: '<path d="M12 4v8 M5 12h14 M7.5 16h9 M10 20h4"/>',
  'lens-convex': '<path d="M12 3c4.5 5 4.5 13 0 18-4.5-5-4.5-13 0-18Z M12 3v18"/>',
  'lens-concave': '<path d="M7 4h10c-2.5 5-2.5 11 0 16H7c2.5-5 2.5-11 0-16Z"/>',
  pulley: '<circle cx="12" cy="13" r="6"/><circle cx="12" cy="13" r="1.4" fill="currentColor"/><path d="M12 13V4 M8 4h8"/>',
  'hatched-plane': '<path d="M3 10h18 M6 10l-3 5 M11 10l-3 5 M16 10l-3 5 M21 10l-3 5"/>',
  'charge-pos': '<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7 M12 8.5v7"/>',
  'charge-neg': '<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7"/>',
  'field-in': '<circle cx="12" cy="12" r="8"/><path d="M8 8l8 8 M16 8l-8 8"/>',
  'field-out': '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
  'point-dot': '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
  'solid-cube': '<path d="M4 9h10v10H4z M4 9l5-5h10v10l-5 5 M14 9l5-5"/><path d="M9 4v10l-5 5 M9 14h10" stroke-dasharray="2 2"/>',
  'solid-cylinder': '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12a7 2.8 0 0 0 14 0V6"/><path d="M5 18a7 2.8 0 0 1 14 0" stroke-dasharray="2 2"/>',
  'solid-cone': '<path d="M12 4 5 18a7 2.6 0 0 0 14 0L12 4Z"/><path d="M5 18a7 2.6 0 0 1 14 0" stroke-dasharray="2 2"/>',
  'solid-sphere': '<circle cx="12" cy="12" r="8"/><path d="M4 12a8 3 0 0 0 16 0"/><path d="M4 12a8 3 0 0 1 16 0" stroke-dasharray="2 2"/>',
  math: '<path d="M19 4H6l7 8-7 8h13 M19 4v3 M19 20v-3"/>',
  text: '<path d="M4 5h16 M12 5v15 M8 20h8"/>',
  undo: '<path d="M9 5 3 11l6 6 M3 11h11a6 6 0 0 1 6 6"/>',
  redo: '<path d="m15 5 6 6-6 6 M21 11H10a6 6 0 0 0-6 6"/>',
  trash: '<path d="M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7"/>',
};

const labels = {
  select: 'Select / transform (V)',
  'rect-select': 'Rectangular selection / slice (S)',
  'lasso-select': 'Free-form lasso selection / slice (Q)',
  pen: 'Brush / pen (P)',
  eraser: 'Eraser (E)',
  fill: 'Flood fill closed area (F)',
  eyedropper: 'Eyedropper — pick color (I)',
  line: 'Line (L)',
  polyline: 'Multi-vertex polyline / polygon (K)',
  arrow: 'Vector arrow (A)',
  'double-arrow': 'Double-headed arrow',
  axes: 'Coordinate axes',
  'coord-grid': 'Coordinate grid with axes',
  'right-angle': 'Right-angle marker',
  rectangle: 'Rectangle (R)',
  ellipse: 'Ellipse / circle (O)',
  triangle: 'Triangle',
  'right-triangle': 'Right triangle',
  polygon: 'Regular polygon',
  star: 'Star',
  diamond: 'Diamond / rhombus',
  parallelogram: 'Parallelogram',
  arc: 'Adjustable circular arc',
  curve: 'Editable Bezier curve',
  wave: 'Multi-cycle sine wave',
  brace: 'Curly brace',
  spring: 'Parametric spring',
  resistor: 'Resistor (ANSI zigzag)',
  capacitor: 'Parallel-plate capacitor',
  inductor: 'Inductor coil',
  battery: 'DC battery cell',
  ground: 'Earth ground',
  'lens-convex': 'Convex (converging) lens',
  'lens-concave': 'Concave (diverging) lens',
  pulley: 'Pulley wheel',
  'hatched-plane': 'Hatched wall / inclined plane',
  'charge-pos': 'Positive point charge (+)',
  'charge-neg': 'Negative point charge (−)',
  'field-in': 'Field into page (⊗)',
  'field-out': 'Field out of page (⊙)',
  'point-dot': 'Point / interval dot (● / ○)',
  'solid-cube': '3D Cube (dashed hidden edges)',
  'solid-cylinder': '3D Cylinder (dashed hidden edges)',
  'solid-cone': '3D Cone (dashed hidden edges)',
  'solid-sphere': '3D Sphere (dashed hidden edges)',
  math: 'LaTeX math label (M)',
  text: 'Text label (T)',
};

const RAIL_SLOTS = [
  { id: 'select', primary: 'select', tools: ['select'], group: 0 },
  { id: 'slice', primary: 'rect-select', tools: ['rect-select', 'lasso-select'], group: 0, flyoutTitle: 'Region Slice' },
  { id: 'pen', primary: 'pen', tools: ['pen'], group: 0 },
  { id: 'eraser', primary: 'eraser', tools: ['eraser'], group: 0 },
  { id: 'fill', primary: 'fill', tools: ['fill'], group: 0 },
  { id: 'eyedropper', primary: 'eyedropper', tools: ['eyedropper'], group: 0 },

  { id: 'line', primary: 'line', tools: ['line', 'polyline', 'right-angle'], group: 1, flyoutTitle: 'Lines & Polylines' },
  { id: 'arrow', primary: 'arrow', tools: ['arrow', 'double-arrow'], group: 1, flyoutTitle: 'Vector Arrows' },
  { id: 'curve', primary: 'curve', tools: ['curve', 'arc', 'wave', 'brace'], group: 1, flyoutTitle: 'Curves, Arcs & Waves' },
  { id: 'axes', primary: 'axes', tools: ['axes', 'coord-grid'], group: 1, flyoutTitle: 'Axes & Grid' },

  { id: 'shapes', primary: 'rectangle', tools: ['rectangle', 'triangle', 'right-triangle', 'polygon', 'star', 'diamond', 'parallelogram'], group: 2, flyoutTitle: 'Polygons & Rectangles' },
  { id: 'solids', primary: 'ellipse', tools: ['ellipse', 'point-dot', 'solid-cube', 'solid-cylinder', 'solid-cone', 'solid-sphere'], group: 2, flyoutTitle: 'Circles, Dots & 3D Solids' },
  { id: 'plot', action: 'plot', icon: 'plot', title: '2D Math Function Plotter — y=f(x), Parametric, Polar', group: 2 },
  {
    id: 'physics', primary: 'spring', icon: 'physics', group: 2, flyoutTitle: 'Physics Components',
    sections: [
      { title: 'Mechanics', tools: ['spring', 'pulley', 'hatched-plane'] },
      { title: 'Circuits', tools: ['resistor', 'capacitor', 'inductor', 'battery', 'ground'] },
      { title: 'Optics', tools: ['lens-convex', 'lens-concave'] },
      { title: 'E & M', tools: ['charge-pos', 'charge-neg', 'field-in', 'field-out'] },
    ],
    tools: ['spring', 'pulley', 'hatched-plane', 'resistor', 'capacitor', 'inductor', 'battery', 'ground', 'lens-convex', 'lens-concave', 'charge-pos', 'charge-neg', 'field-in', 'field-out'],
  },

  { id: 'math', primary: 'math', tools: ['math'], group: 3 },
  { id: 'text', primary: 'text', tools: ['text'], group: 3 },
];

const brushLabels = { pen: 'G-Pen', technical: 'Technical', calligraphy: 'Calligraphy', marker: 'Marker', airbrush: 'Airbrush', chalk: 'Chalk' };
const lineStyleLabels = { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted', 'dash-dot': 'Dash-dot', 'long-dash': 'Long dash' };
const arrowStyleLabels = { none: 'None —', stealth: 'Stealth ➤', filled: 'Filled ▶', open: 'Open >', bar: 'Bar ┤', dot: 'Dot ●' };
const arrowMidLabels = { none: 'Mid: Off', forward: 'Mid: ›', backward: 'Mid: ‹' };
const hatchLabels = { none: 'Hatch: None', diagonal: 'Diagonal ╱', crosshatch: 'Cross ╳' };
const svg = name => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[name] || ''}</svg>`;
const safeName = (name, ext = 'png') => (String(name || 'Drawing').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').replace(/\.(png|svg|pdf|tex)$/i, '').slice(0, 90) || 'Drawing') + '.' + ext;

export function createDrawingPanel({
  root,
  project: initialProject,
  onChange = () => {},
  onInsert,
  onError = () => {},
  onZoomChange = null,
  drawingId = '',
  mathRenderer = null,
  chooseNote = null,
  openNote = null,
  defaultMathContext = null,
  exportDrawing = null,
  linkState = null,
  getVaultToken = () => null,
} = {}) {
  if (!root?.ownerDocument) throw new TypeError('Drawing panel needs a root element.');
  const doc = root.ownerDocument, win = doc.defaultView, uid = `drawing-${++serial}`;

  // Option 2A Precision Scientific Defaults
  let project = normalizeDrawingProject(initialProject);
  let tool = 'pen';
  let stroke = '#111827';
  let fill = '#2563eb';
  let fillOpacity = 0.25;
  let filled = false;
  let hatch = 'none';
  let thickness = 2;
  let brushType = 'pen';
  let smoothPen = true;
  let lineStyle = 'solid';
  let arrowStart = 'none';
  let arrowEnd = 'stealth';
  let arrowMid = 'none';
  let polygonSides = 6;
  let waveCycles = 2;
  let springCoils = 6;
  let pointHollow = false;
  let solidHiddenEdges = true;
  let fontSize = 20;
  let dpi = drawingDPI(project.dpi, DEFAULT_DRAWING_DPI);
  let selected = null;
  let gesture = null;
  let polylineDraft = null;
  let spacePanActive = false;
  let panGesture = null;
  let disposed = false;
  let busy = false;
  let zoom = 'fit';
  let scale = 1;
  let frame = null;
  let isVisible = true, pendingPaint = false;

  const undo = [], redo = [], events = [], popovers = [];
  const slotActiveTool = new Map(RAIL_SLOTS.filter(s => s.primary).map(s => [s.id, s.primary]));
  let objectSerial = 0, activeLayerId = project.activeLayerId, generation = 0;
  let mathDraft = null, draftRevision = 0, inspectedId = null, mathEditorOpen = false, mathAutoPreviewTimer = 0;
  let textEditorOpen = false;
  let snapGuides = [], snapIndex = null, snapHeld = null;
  let selection = new Set(), isolatedSelection = false;
  let snapEnabled = true, showCanvasGrid = false, outputController = null;
  let hudText = '', lastPointer = null;
  let liveStyleBase = null;
  const snapOptions = { gridEnabled: false, grid: 20, objects: true, alignment: true, angles: true };

  // Build rail HTML (zero-scroll 16-button 8x2 grid + click-only flyouts)
  const railGroupsHtml = [0, 1, 2, 3].map(gIdx => {
    const slots = RAIL_SLOTS.filter(s => s.group === gIdx);
    return `<div class="dp-tool-group" role="group">${slots.map(slot => {
      if (slot.action === 'plot') {
        return `<button type="button" class="dp-rail-btn dp-plot-btn" data-dp="open-plotter" title="${slot.title}" aria-label="${slot.title}">${svg('plot')}</button>`;
      }
      const hasFlyout = slot.tools.length > 1;
      const iconKey = slot.icon || slot.primary;
      const tip = labels[slot.primary] || slot.primary;
      return `<button type="button" class="dp-rail-btn${hasFlyout ? ' dp-has-flyout' : ''}" data-dp-slot="${slot.id}" data-dp-tool="${slot.primary}" title="${tip}${hasFlyout ? ' (click again or right-click for more)' : ''}" aria-label="${tip}" aria-pressed="false">${svg(iconKey)}</button>`;
    }).join('')}</div>`;
  }).join('');

  // Build flyout panels (hidden by default, opened only on explicit click/re-click/right-click)
  const flyoutItemHtml = (slotId, t) => `<button type="button" class="dp-flyout-item" data-dp-tool="${t}" data-dp-from-slot="${slotId}" title="${labels[t] || t}" aria-pressed="false">${svg(t)}<span>${shortLabels[t] || (labels[t] || t).replace(/\s*\([^)]*\)$/, '')}</span></button>`;
  const flyoutsHtml = RAIL_SLOTS.filter(s => s.tools && s.tools.length > 1).map(slot => {
    const bodyHtml = slot.sections
      ? slot.sections.map(sec => `<div class="dp-flyout-section"><div class="dp-flyout-sec-title">${sec.title}</div><div class="dp-flyout-grid">${sec.tools.filter(t => DRAWING_TOOLS.includes(t)).map(t => flyoutItemHtml(slot.id, t)).join('')}</div></div>`).join('')
      : `<div class="dp-flyout-grid">${slot.tools.filter(t => DRAWING_TOOLS.includes(t)).map(t => flyoutItemHtml(slot.id, t)).join('')}</div>`;
    return `<div class="dp-flyout-card" data-dp-flyout="${slot.id}" hidden><div class="dp-flyout-title">${slot.flyoutTitle || ''}</div>${bodyHtml}</div>`;
  }).join('');

  const templatesHtml = ['Physics', 'Mathematics'].map(cat => {
    const rows = DRAWING_TEMPLATES.filter(t => t.category === cat);
    return `<div class="dp-menu-section"><div class="dp-menu-heading">${cat}</div>${rows.map(t => `<button type="button" class="dp-menu-item" data-dp-template="${t.id}" title="${t.description}"><strong>${t.label}</strong><small>${t.description}</small></button>`).join('')}</div>`;
  }).join('');

  const swatchesHtml = SWATCH_COLORS.map(s => `<button type="button" class="dp-swatch" data-dp-swatch="${s.hex}" style="background:${s.hex}" title="${s.name} (${s.hex})" aria-label="${s.name}"></button>`).join('');
  const chipsHtml = MATH_CHIPS.map((c, idx) => `<button type="button" class="dp-math-chip" data-dp-chip="${idx}" title="${c.title}: ${c.tex}">${c.label}</button>`).join('');

  const panel = doc.createElement('section');
  panel.className = 'drawing-panel';
  panel.setAttribute('aria-label', 'Figure studio');
  panel.tabIndex = -1;
  panel.innerHTML = `<div class="dp-toolbar" role="toolbar" aria-label="Figure Studio command bar">
      <div class="dp-history">
        <button type="button" data-dp="undo" title="Undo (Ctrl+Z)" aria-label="Undo">${svg('undo')}</button>
        <button type="button" data-dp="redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">${svg('redo')}</button>
        <button type="button" data-dp="delete" class="dp-delete" title="Delete selected object (Del)" aria-label="Delete selected object" disabled>${svg('trash')}</button>
      </div>
      <div class="dp-menus">
        <button type="button" class="dp-menu-trigger" data-dp="arrange-trigger">Arrange ▾</button>
        <div class="dp-popover-menu dp-arrange-menu" data-dp="arrange-menu" hidden>
          <div class="dp-menu-heading">Transform</div>
          <div class="dp-menu-btn-row">
            <button type="button" data-dp="rotate-ccw" title="Rotate -15°">↺ -15°</button>
            <button type="button" data-dp="rotate-cw" title="Rotate +15°">↻ +15°</button>
            <button type="button" data-dp="flip-h" title="Flip horizontally">⇆ Flip H</button>
            <button type="button" data-dp="flip-v" title="Flip vertically">⇅ Flip V</button>
            <button type="button" data-dp="duplicate" title="Duplicate (Ctrl+D)">⧉ Duplicate</button>
          </div>
          <div class="dp-menu-heading">Order (Z-Index)</div>
          <div class="dp-menu-btn-row">
            <button type="button" data-dp="order-front" title="Bring to Front (Ctrl+Shift+])">Front</button>
            <button type="button" data-dp="order-up" title="Bring Forward (])">Forward</button>
            <button type="button" data-dp="order-down" title="Send Backward ([)">Backward</button>
            <button type="button" data-dp="order-back" title="Send to Back (Ctrl+Shift+[)">Back</button>
          </div>
          <div class="dp-menu-heading">Align &amp; Distribute</div>
          <div class="dp-menu-btn-row">
            <button type="button" data-dp-align="left" title="Align Left">⫦ Left</button>
            <button type="button" data-dp-align="center-x" title="Align Horizontal Center">⫯ Center</button>
            <button type="button" data-dp-align="right" title="Align Right">⫧ Right</button>
            <button type="button" data-dp-align="top" title="Align Top">⫠ Top</button>
            <button type="button" data-dp-align="center-y" title="Align Vertical Middle">⫢ Middle</button>
            <button type="button" data-dp-align="bottom" title="Align Bottom">⫡ Bottom</button>
          </div>
          <div class="dp-menu-btn-row">
            <button type="button" data-dp-distribute="h" title="Distribute Horizontally (3+ items)">Distribute H</button>
            <button type="button" data-dp-distribute="v" title="Distribute Vertically (3+ items)">Distribute V</button>
          </div>
          <div class="dp-menu-heading">Group &amp; Layer</div>
          <div class="dp-menu-btn-row">
            <button type="button" data-dp="group">Group</button>
            <button type="button" data-dp="ungroup">Ungroup</button>
            <label class="dp-menu-inline">Layer <select data-dp="move-layer" aria-label="Move selected objects to layer"></select></label>
          </div>
        </div>
        <details data-dp="layers-details" class="dp-layers">
          <summary data-dp="layers-summary">Layers</summary>
          <div class="dp-layers-popover">
            <div class="dp-layer-list" data-dp="layer-list" aria-label="Drawing layers"></div>
            <label class="dp-layer-name">Layer name <input type="text" data-dp="layer-name" maxlength="100"></label>
            <label class="dp-layer-opacity">Layer opacity <input type="range" data-dp="layer-opacity" min="5" max="100" value="100" aria-label="Active layer opacity"><output data-dp="layer-opacity-label">100%</output></label>
            <div class="dp-layer-actions">
              <button type="button" data-dp="layer-add">New layer</button>
              <button type="button" data-dp="layer-copy">Duplicate</button>
              <button type="button" data-dp="layer-up" title="Move layer forward">↑</button>
              <button type="button" data-dp="layer-down" title="Move layer backward">↓</button>
              <button type="button" data-dp="layer-merge-down" title="Merge active layer into the layer below it">Merge down</button>
              <button type="button" data-dp="layer-merge-visible" title="Merge all visible layers into one">Merge visible</button>
              <button type="button" data-dp="layer-delete">Delete layer</button>
            </div>
          </div>
        </details>
        <button type="button" class="dp-menu-trigger" data-dp="templates-trigger" title="Insert an editable Math or Physics starter template">Templates ▾</button>
        <div class="dp-popover-menu dp-templates-menu" data-dp="templates-menu" hidden>${templatesHtml}</div>
      </div>
      <div class="dp-output">
        <button type="button" class="dp-menu-trigger" data-dp="export-trigger">Export ▾</button>
        <div class="dp-popover-menu dp-export-menu" data-dp="export-menu" hidden>
          <label class="dp-export-row">Resolution <select data-dp="dpi" aria-label="Drawing output DPI">${DRAWING_DPI_OPTIONS.map(val => `<option value="${val}"${val === dpi ? ' selected' : ''}>${val} DPI</option>`).join('')}</select></label>
          <label class="dp-export-row">Format <select data-dp="export-format" aria-label="Drawing export format"><option value="png">PNG (350 DPI editable)</option><option value="svg">Vector SVG</option><option value="pdf">Vector PDF</option><option value="tikz">TikZ (.tex)</option></select></label>
          <div class="dp-export-actions">
            <button type="button" data-dp="export" class="dp-primary">Export PNG</button>
            <button type="button" data-dp="copy-tikz" title="Copy LaTeX TikZ code to clipboard">Copy TikZ</button>
          </div>
        </div>
        <button type="button" data-dp="insert" class="dp-primary">Insert in note</button>
      </div>
    </div>
    <div class="dp-options" role="region" aria-label="Contextual tool properties">
      <div class="dp-swatches" role="group" aria-label="Scientific ink swatches">${swatchesHtml}<input type="color" data-dp="stroke" value="${stroke}" title="Custom ink color" aria-label="Ink color"></div>
      <div class="dp-selection-badge" data-dp="selection-actions" hidden><span data-dp="selected-count"></span><label class="dp-prop" data-dp="angle-wrap">Angle <input type="number" data-dp="rotation-angle" min="-360" max="360" step="1" value="0" aria-label="Selection rotation angle">°</label><button type="button" data-dp="edit-math-btn" hidden>Edit Σ</button><button type="button" data-dp="open-linked-btn" hidden>↗ Note</button><button type="button" data-dp="edit-text-btn" hidden>Edit T</button></div>
      <label class="dp-prop" data-dp="brush-wrap" title="Brush style"><select data-dp="brush-type" aria-label="Brush type">${DRAWING_BRUSH_TYPES.map(b => `<option value="${b}">${brushLabels[b] || b}</option>`).join('')}</select></label>
      <label class="dp-check" data-dp="smooth-wrap" title="Smooth hand-drawn strokes"><input type="checkbox" data-dp="smooth-pen" checked>Smooth</label>
      <label class="dp-prop" data-dp="line-wrap" title="Line dash style"><select data-dp="line-style" aria-label="Line dash style">${DRAWING_LINE_STYLES.map(s => `<option value="${s}">${lineStyleLabels[s] || s}</option>`).join('')}</select></label>
      <label class="dp-thickness" data-dp="size-wrap">Size <input type="range" data-dp="thickness" min="1" max="50" step="0.5" value="${thickness}" aria-label="Stroke thickness"><output data-dp="thickness-label">${thickness}</output></label>
      <label class="dp-thickness dp-layer-alpha" data-dp="opacity-wrap" title="Active layer opacity (applies to the whole active layer)">Layer α <input type="range" data-dp="opacity" min="5" max="100" value="100" aria-label="Layer opacity"><output data-dp="opacity-label">100%</output></label>
      <div class="dp-prop-group" data-dp="arrows-wrap" hidden>
        <select data-dp="arrow-start" title="Start arrowhead" aria-label="Start arrowhead">${DRAWING_ARROW_STYLES.map(a => `<option value="${a}">Start: ${arrowStyleLabels[a]}</option>`).join('')}</select>
        <select data-dp="arrow-end" title="End arrowhead" aria-label="End arrowhead">${DRAWING_ARROW_STYLES.map(a => `<option value="${a}"${a === 'stealth' ? ' selected' : ''}>End: ${arrowStyleLabels[a]}</option>`).join('')}</select>
        <select data-dp="arrow-mid" title="Midpoint ray/field arrow" aria-label="Midpoint arrow">${DRAWING_ARROW_MID_STYLES.map(a => `<option value="${a}">${arrowMidLabels[a]}</option>`).join('')}</select>
      </div>
      <div class="dp-prop-group" data-dp="fill-wrap" hidden>
        <label class="dp-check"><input type="checkbox" data-dp="filled">Fill</label>
        <input type="color" data-dp="fill" value="${fill}" title="Fill color" aria-label="Fill color">
        <select data-dp="fill-opacity" title="Fill opacity" aria-label="Fill opacity"><option value="0.15">15%</option><option value="0.25" selected>25%</option><option value="0.4">40%</option><option value="0.6">60%</option><option value="1">100%</option></select>
        <select data-dp="hatch" title="Hatch pattern" aria-label="Hatch pattern">${DRAWING_HATCH_STYLES.map(h => `<option value="${h}">${hatchLabels[h]}</option>`).join('')}</select>
      </div>
      <label class="dp-prop" hidden data-dp="sides-wrap">Sides <input type="number" data-dp="polygon-sides" min="3" max="24" value="6" aria-label="Polygon or star points"></label>
      <label class="dp-prop" hidden data-dp="cycles-wrap">Cycles <input type="number" data-dp="wave-cycles" min="1" max="12" value="2" aria-label="Wave cycles"></label>
      <label class="dp-prop" hidden data-dp="coils-wrap">Coils <input type="number" data-dp="spring-coils" min="2" max="20" value="6" aria-label="Spring coils"></label>
      <label class="dp-check" hidden data-dp="hollow-wrap"><input type="checkbox" data-dp="point-hollow">Hollow ○</label>
      <label class="dp-check" hidden data-dp="hidden-edges-wrap"><input type="checkbox" data-dp="solid-hidden" checked>Hidden edges</label>
      <label class="dp-text-size" hidden data-dp="font-wrap">Size <input type="number" data-dp="font-size" min="8" max="240" value="${fontSize}" aria-label="Text size">px</label>
    </div>
    <div class="dp-workarea">
      <aside class="dp-tool-rail" aria-label="Drawing tool palette">
        <div class="dp-tools">${railGroupsHtml}</div>
      </aside>
      <div class="dp-flyouts-host" data-dp="flyouts-host">${flyoutsHtml}</div>
      <div class="dp-viewport" data-dp="viewport"><div class="dp-stage" data-dp="stage"><canvas data-dp="canvas" aria-hidden="true"></canvas><canvas data-dp="overlay" tabindex="0" role="img" aria-label="Drawing canvas. Choose a tool, then draw with a mouse, pen, or touch."></canvas></div></div>
      <div class="dp-floating-card dp-text-entry" data-dp="text-wrap" hidden>
        <div class="dp-card-header" data-dp="text-drag"><strong>Text Label</strong><button type="button" class="dp-card-close" data-dp="text-close" aria-label="Close text editor">×</button></div>
        <div class="dp-text-body"><textarea id="${uid}-text" data-dp="text" rows="2" maxlength="4000" placeholder="Type text, then click the canvas (Ctrl+Enter to update)" aria-label="Drawing text"></textarea><button type="button" data-dp="apply-text" class="dp-primary" hidden>Update text</button></div>
      </div>
      <div class="dp-floating-card dp-math-entry" data-dp="math-wrap" hidden>
        <div class="dp-card-header" data-dp="math-drag"><strong>LaTeX Math Label</strong><label class="dp-check dp-keep-placing"><input type="checkbox" data-dp="math-keep" checked>Keep placing</label><button type="button" class="dp-card-close" data-dp="math-close" aria-label="Close math editor">×</button></div>
        <div class="dp-math-chips" role="group" aria-label="Quick math symbols">${chipsHtml}</div>
        <div class="dp-math-main">
          <div class="dp-math-fields">
            <textarea id="${uid}-math" data-dp="math-latex" rows="2" maxlength="4000" placeholder="\\vec{F}_g = m\\vec{g}" spellcheck="false" aria-label="LaTeX math formula"></textarea>
            <div class="dp-math-options">
              <label>Size <input type="number" data-dp="math-size" min="8" max="240" value="${fontSize}">px</label>
              <label>Color <input type="color" data-dp="math-color" value="${stroke}"></label>
              <label>Align <select data-dp="math-align"><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
              <label>Anchor <select data-dp="math-anchor"><option value="top">Top</option><option value="baseline">Baseline</option></select></label>
            </div>
          </div>
          <div class="dp-math-preview">
            <div data-dp="math-preview" aria-label="Math label preview"></div>
            <span data-dp="math-status" role="status">Click canvas to position, then Ctrl+Enter to apply.</span>
            <div class="dp-math-actions"><button type="button" data-dp="math-preview-button">Preview</button><button type="button" data-dp="math-apply" class="dp-primary">Apply label</button></div>
          </div>
        </div>
        <div class="dp-math-footer">
          <div class="dp-math-link"><button type="button" data-dp="math-link">Link note</button><span data-dp="math-note">No linked note</span><button type="button" data-dp="math-unlink" hidden>Unlink</button><button type="button" data-dp="math-open" hidden>Open note</button></div>
          <div class="dp-math-context"><span>Context: <strong data-dp="math-context">Default math</strong></span><button type="button" data-dp="math-context-default">Default</button><button type="button" data-dp="math-context-origin">Note context</button></div>
        </div>
      </div>
    </div>
    <div class="dp-bottom">
      <details class="dp-settings" data-dp="settings"><summary data-dp="dimensions">Canvas</summary><div class="dp-settings-popover"><label>Name<input type="text" data-dp="name" maxlength="100"></label><div class="dp-dimensions"><label>Width<input type="number" data-dp="width" min="32" max="4096" step="1"></label><span>×</span><label>Height<input type="number" data-dp="height" min="32" max="4096" step="1"></label><button type="button" data-dp="resize">Apply</button></div><label class="dp-check"><input type="checkbox" data-dp="transparent" checked>Transparent background</label><label class="dp-check"><input type="checkbox" data-dp="crop" checked>Crop output to drawing</label><small>Export and PNG insertion trim empty space with a 12 px margin and scale cleanly up to 350 DPI. The editable drawing is preserved.</small><button type="button" data-dp="clear" class="dp-clear">Clear drawing</button></div></details>
      <button type="button" class="dp-footer-toggle" data-dp="grid-toggle" aria-pressed="false" title="Toggle non-exporting canvas grid (G)">⊞ Grid</button>
      <label class="dp-check dp-footer-snap" title="Smart snapping — hold Alt to bypass"><input type="checkbox" data-dp="snap" checked>Snap</label>
      <details data-dp="snap-details" class="dp-snap-settings"><summary title="Snap options">▾</summary><div class="dp-snap-popover"><label class="dp-check"><input type="checkbox" data-dp="snap-grid">Snap to grid</label><label>Grid spacing <input type="number" data-dp="grid-size" min="4" max="200" value="20">px</label><label class="dp-check"><input type="checkbox" data-dp="snap-objects" checked>Endpoints, midpoints &amp; centers</label><label class="dp-check"><input type="checkbox" data-dp="snap-alignment" checked>Edges &amp; alignment</label><label class="dp-check"><input type="checkbox" data-dp="snap-angles" checked>15° angle increments</label><small>Hold Alt to bypass snap. Shift locks 45° lines &amp; square proportions. Space+Drag pans canvas.</small></div></details>
      <span class="dp-status" data-dp="status" role="status" aria-live="polite"></span>
      <span class="dp-hud" data-dp="hud" aria-hidden="true"></span>
      <label class="dp-zoom">Zoom <select data-dp="zoom" aria-label="Drawing zoom"><option value="fit">Fit</option><option value="0.25">25%</option><option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option><option value="1.5">150%</option><option value="2">200%</option><option value="3">300%</option><option value="4">400%</option></select></label>
    </div>`;

  root.append(panel);
  const $ = name => panel.querySelector(`[data-dp="${name}"]`);
  const canvas = $('canvas'), overlay = $('overlay');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const selectionContext = overlay.getContext('2d');
  if (!context || !selectionContext) { panel.remove(); throw new Error('Drawing requires a canvas-capable browser.'); }

  const listen = (element, name, listener, options) => {
    if (typeof element?.addEventListener !== 'function') return;
    element.addEventListener(name, listener, options);
    events.push(() => element.removeEventListener?.(name, listener, options));
  };

  const status = (message = '') => { $('status').textContent = message; };
  const setHud = (text = '') => { hudText = text; const el = $('hud'); if (el) el.textContent = text; };
  const fail = error => { const message = error?.message || String(error); status(message); onError(message); };
  const selectedItem = () => project.items.find(item => item.id === selected);
  const measuredItem = item => (item?.type === 'math' && mathRenderer?.measuredItem ? mathRenderer.measuredItem(item) : item);
  const selectedItems = () => project.items.filter(item => selection.has(item.id));
  const selectionBounds = items => drawingSelectionBounds(items.map(measuredItem));
  const activeLayer = () => project.layers.find(layer => layer.id === activeLayerId) || project.layers[0];
  const editable = item => { const layer = project.layers.find(row => row.id === item.layerId); return layer?.visible && !layer.locked; };
  const selectable = item => Boolean(item && item.type !== 'eraser' && item.type !== 'fill');
  const paintMath = (ctx, item) => mathRenderer?.paint?.(ctx, item, { allowStale: true }) || false;
  const makeId = (prefix = uid) => `${prefix}-${Date.now().toString(36)}-${++objectSerial}`;

  // Hover-intent top-bar menus (Arrange, Templates, Export)
  const arrangePop = createToolbarPopover({ trigger: $('arrange-trigger'), panel: $('arrange-menu'), root: panel, group: 'dp-top', hover: true, placement: 'bottom-start', minWidth: 260, closeOnActionClick: false });
  const templatesPop = createToolbarPopover({ trigger: $('templates-trigger'), panel: $('templates-menu'), root: panel, group: 'dp-top', hover: true, placement: 'bottom-start', minWidth: 260, closeOnActionClick: true });
  const exportPop = createToolbarPopover({ trigger: $('export-trigger'), panel: $('export-menu'), root: panel, group: 'dp-top', hover: true, placement: 'bottom-end', minWidth: 230, closeOnActionClick: false });
  popovers.push(arrangePop, templatesPop, exportPop);

  // Split-pane-safe Top-Layer hybrid positioning for <details> popovers (Layers, Canvas, Snap)
  const detailsPopovers = [
    { details: $('layers-details'), popup: panel.querySelector('.dp-layers-popover'), placement: 'bottom-start', maxWidth: 340 },
    { details: $('settings'), popup: panel.querySelector('.dp-settings-popover'), placement: 'top-start', maxWidth: 320 },
    { details: $('snap-details'), popup: panel.querySelector('.dp-snap-popover'), placement: 'top-start', maxWidth: 255 },
  ].filter(entry => entry.details && entry.popup);

  function hideDetailsPopover(entry) {
    if (typeof entry?.popup?.hidePopover === 'function') {
      try { if (entry.popup.matches?.(':popover-open')) entry.popup.hidePopover(); } catch {}
    }
  }
  function closeAllDetailsPopovers(except = null) {
    for (const entry of detailsPopovers) {
      if (entry === except) continue;
      if (entry.details.open) entry.details.open = false;
      hideDetailsPopover(entry);
    }
  }
  function positionDetailsPopover(entry) {
    const { details, popup, placement, maxWidth } = entry;
    const summary = details.querySelector('summary') || details;
    const canTopLayer = typeof popup.showPopover === 'function' && typeof popup.hidePopover === 'function';
    if (!details.open) {
      hideDetailsPopover(entry);
      return;
    }
    if (canTopLayer) {
      if (!popup.hasAttribute?.('popover')) popup.setAttribute?.('popover', 'manual');
      try { if (!popup.matches?.(':popover-open')) popup.showPopover(); } catch {}
      positionFloatingPanel(summary, popup, { placement, gap: 4, margin: 8, maxWidth });
    } else if (typeof panel.getBoundingClientRect === 'function' && typeof details.getBoundingClientRect === 'function') {
      const panelRect = panel.getBoundingClientRect();
      const panelW = panelRect.width || panel.clientWidth || 0;
      if (panelW > 0) {
        const detailsRect = details.getBoundingClientRect();
        const availW = Math.max(180, panelW - 16);
        const capW = Math.min(maxWidth, availW);
        popup.style.maxWidth = `${Math.round(capW)}px`;
        const popRect = typeof popup.getBoundingClientRect === 'function' ? popup.getBoundingClientRect() : { width: capW };
        const popW = Math.min(capW, Math.max(160, popRect.width || capW));
        const minLeft = (panelRect.left + 8) - detailsRect.left;
        const maxLeft = (panelRect.right - 8 - popW) - detailsRect.left;
        const clampedLeft = maxLeft >= minLeft ? Math.max(minLeft, Math.min(0, maxLeft)) : minLeft;
        popup.style.left = `${Math.round(clampedLeft)}px`;
        popup.style.right = 'auto';
      }
    }
  }
  function syncOpenDetailsPopovers() {
    for (const entry of detailsPopovers) {
      if (entry.details.open) positionDetailsPopover(entry);
      else hideDetailsPopover(entry);
    }
  }
  for (const entry of detailsPopovers) {
    if (typeof entry.popup.showPopover === 'function' && typeof entry.popup.hidePopover === 'function') {
      entry.popup.setAttribute?.('popover', 'manual');
    }
    listen(entry.details, 'toggle', () => {
      if (entry.details.open) {
        closeAllDetailsPopovers(entry);
        positionDetailsPopover(entry);
      } else {
        hideDetailsPopover(entry);
      }
    });
  }
  listen(doc, 'pointerdown', event => {
    for (const entry of detailsPopovers) {
      if (entry.details.open && !entry.details.contains?.(event.target)) {
        entry.details.open = false;
        hideDetailsPopover(entry);
      }
    }
  });
  listen(win, 'resize', syncOpenDetailsPopovers);

  // Offline 2D Math Function Plotter dialog (created via doc.createElement, never in innerHTML!)
  let plotter = null;
  function openPlotter() {
    if (disposed || busy) return;
    finishGesture();
    clearSpacePan();
    closeAllFlyouts();
    if (!plotter) {
      plotter = createPlotterDialog({
        doc,
        hasMathRenderer: Boolean(mathRenderer),
        renderPreview(previewCanvas, previewItems) {
          const pctx = previewCanvas.getContext?.('2d');
          if (!pctx) return;
          const previewProj = normalizeDrawingProject({
            width: previewCanvas.width,
            height: previewCanvas.height,
            background: 'white',
            items: previewItems,
          });
          renderDrawing(pctx, previewProj);
        },
        onInsert(cfg) {
          if (disposed || busy || !ensureEditableLayer()) return false;
          const padX = Math.max(54, Math.round(project.width * 0.14));
          const padY = Math.max(44, Math.round(project.height * 0.14));
          const plotBox = {
            x: padX,
            y: padY,
            width: Math.max(160, project.width - padX * 2),
            height: Math.max(140, project.height - padY * 2),
          };
          const gid = makeId('plot-grp');
          const plotItems = buildMathPlotItems({
            ...cfg,
            box: plotBox,
            layerId: activeLayerId,
            groupId: gid,
            idFactory: p => makeId(p),
          });
          if (!plotItems.length) return false;
          finishPolylineDraftBeforeSwitch();
          if (commit({ ...project, activeLayerId, items: [...project.items, ...plotItems] }, { message: `Inserted 2D plot (${plotItems.length} editable objects). Ungroup to edit individual curves or ticks.` })) {
            tool = 'select';
            selectIds(plotItems.map(i => i.id), plotItems[0].id);
            historyState();
            paint();
            return true;
          }
          return false;
        },
      });
      panel.append(plotter.dialog);
    }
    plotter.open();
  }

  // Click-only variant flyouts for left tool rail (NEVER opens on stray hover!)
  let openFlyoutSlotId = null;
  function closeAllFlyouts() {
    openFlyoutSlotId = null;
    for (const card of panel.querySelectorAll('[data-dp-flyout]')) card.hidden = true;
  }
  function openFlyout(slotId, anchorBtn) {
    const card = panel.querySelector(`[data-dp-flyout="${slotId}"]`);
    if (!card) return;
    if (openFlyoutSlotId === slotId && !card.hidden) { closeAllFlyouts(); return; }
    closeAllFlyouts();
    card.hidden = false;
    openFlyoutSlotId = slotId;
    if (typeof anchorBtn?.getBoundingClientRect === 'function' && typeof panel.querySelector('.dp-workarea')?.getBoundingClientRect === 'function') {
      const workRect = panel.querySelector('.dp-workarea').getBoundingClientRect();
      const btnRect = anchorBtn.getBoundingClientRect();
      const cardRect = typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : { height: 220 };
      const cardH = Math.max(120, Math.min(workRect.height - 12, cardRect.height || 220));
      const top = Math.max(4, Math.min(workRect.height - cardH - 6, btnRect.top - workRect.top));
      card.style.top = `${Math.round(top)}px`;
    }
  }

  // Docked-floating card auto-flip & drag
  function dockFloatingCard(card, canvasY) {
    if (!card) return;
    card.style.left = '';
    card.style.top = '';
    card.style.bottom = '';
    card.style.right = '';
    card.style.maxWidth = '';
    const inTopHalf = Number.isFinite(canvasY) ? canvasY < project.height * 0.48 : false;
    card.classList.toggle('dp-dock-bottom', inTopHalf);
    card.classList.toggle('dp-dock-top', !inTopHalf);
  }
  function clampFloatingCard(card) {
    if (!card || card.hidden || !card.style.left || !card.style.top) return;
    if (typeof card.getBoundingClientRect !== 'function') return;
    const work = panel.querySelector('.dp-workarea');
    if (typeof work?.getBoundingClientRect !== 'function') return;
    const workRect = work.getBoundingClientRect(), cardRect = card.getBoundingClientRect();
    if (!workRect.width || !workRect.height) return;
    const maxLeft = Math.max(4, workRect.width - cardRect.width - 4);
    const maxTop = Math.max(4, workRect.height - cardRect.height - 4);
    const curLeft = parseFloat(card.style.left);
    const curTop = parseFloat(card.style.top);
    if (Number.isFinite(curLeft)) card.style.left = `${Math.round(Math.max(4, Math.min(maxLeft, curLeft)))}px`;
    if (Number.isFinite(curTop)) card.style.top = `${Math.round(Math.max(4, Math.min(maxTop, curTop)))}px`;
  }
  function makeCardDraggable(card, handle) {
    if (!card || !handle) return;
    let stopDrag = null;
    events.push(() => { stopDrag?.(); });
    listen(handle, 'pointerdown', event => {
      if (event.button !== 0 || event.target?.closest?.('button,input,label')) return;
      if (typeof card.getBoundingClientRect !== 'function') return;
      const work = panel.querySelector('.dp-workarea');
      if (typeof work?.getBoundingClientRect !== 'function') return;
      event.preventDefault();
      stopDrag?.();
      const startPointerId = event.pointerId;
      const workRect = work.getBoundingClientRect(), cardRect = card.getBoundingClientRect();
      const startX = event.clientX, startY = event.clientY;
      const maxLeft = Math.max(4, workRect.width - cardRect.width - 4);
      const maxTop = Math.max(4, workRect.height - cardRect.height - 4);
      const origLeft = Math.max(4, Math.min(maxLeft, cardRect.left - workRect.left));
      const origTop = Math.max(4, Math.min(maxTop, cardRect.top - workRect.top));
      card.classList.remove('dp-dock-bottom', 'dp-dock-top');
      card.style.bottom = 'auto';
      card.style.right = 'auto';
      card.style.maxWidth = 'calc(100% - 8px)';
      card.style.left = `${Math.round(origLeft)}px`;
      card.style.top = `${Math.round(origTop)}px`;
      const onMove = e => {
        if (startPointerId !== undefined && e.pointerId !== undefined && e.pointerId !== startPointerId) return;
        const nl = Math.max(4, Math.min(maxLeft, origLeft + (e.clientX - startX)));
        const nt = Math.max(4, Math.min(maxTop, origTop + (e.clientY - startY)));
        card.style.left = `${Math.round(nl)}px`;
        card.style.top = `${Math.round(nt)}px`;
      };
      const onEnd = e => {
        if (e && (e.type === 'pointerup' || e.type === 'pointercancel') && startPointerId !== undefined && e.pointerId !== undefined && e.pointerId !== startPointerId) return;
        win?.removeEventListener?.('pointermove', onMove);
        win?.removeEventListener?.('pointerup', onEnd);
        win?.removeEventListener?.('pointercancel', onEnd);
        win?.removeEventListener?.('blur', onEnd);
        if (stopDrag === onEnd) stopDrag = null;
      };
      stopDrag = onEnd;
      win?.addEventListener?.('pointermove', onMove);
      win?.addEventListener?.('pointerup', onEnd);
      win?.addEventListener?.('pointercancel', onEnd);
      win?.addEventListener?.('blur', onEnd);
    });
  }
  makeCardDraggable($('math-wrap'), $('math-drag'));
  makeCardDraggable($('text-wrap'), $('text-drag'));

  const workingProject = () => {
    if (polylineDraft?.points?.length) {
      const pts = polylineDraft.hover ? [...polylineDraft.points, polylineDraft.hover] : [...polylineDraft.points];
      const previewPoly = {
        ...newItem('polyline', pts[0]),
        points: pts,
        ...(polylineDraft.closing ? { closed: true, ...(filled ? { fill, fillOpacity } : {}), ...(hatch !== 'none' ? { hatch } : {}) } : {}),
      };
      return { ...project, items: [...project.items, previewPoly] };
    }
    if (!gesture?.preview) return project;
    if (gesture.kind === 'create') return { ...project, items: [...project.items, ...createdItems(gesture)] };
    const rows = new Map(gesture.preview.map(item => [item.id, item]));
    return { ...project, items: project.items.map(item => rows.get(item.id) || item) };
  };

  let selectionRegionBox = null, selectionAngle = 0, selectionKey = '';
  const normalizeDegrees = deg => { const m = ((Number(deg) || 0) % 360 + 540) % 360 - 180; return Math.abs(m) < 1e-6 ? 0 : m === -180 ? 180 : m; };
  const isSegmentLike = item => Boolean(item && (item.type === 'line' || DRAWING_PHYSICS_SEGMENT_TYPES.includes(item.type)));
  const hasRotationProp = item => Boolean(item && !item.points && !isSegmentLike(item) && !(item.type === 'curve' && item.cx !== undefined) && item.type !== 'fill' && item.type !== 'eraser');
  const rotatePoint = (pt, center, deg) => { const rad = deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad), dx = pt.x - center.x, dy = pt.y - center.y; return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos }; };
  const rotateVector = (vx, vy, deg) => { const rad = deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad); return { x: vx * cos - vy * sin, y: vx * sin + vy * cos }; };

  function orientedSelection(items) {
    if (items.length !== 1) return null;
    const item = measuredItem(items[0]);
    if (!hasRotationProp(item) || !item.rotation || (Array.isArray(item.clip) && item.clip.length >= 3)) return null;
    const box = rawDrawingBounds(item); if (!box) return null;
    return { box, angle: Number(item.rotation) || 0, center: { x: box.x + box.width / 2, y: box.y + box.height / 2 } };
  }

  function curveControlPoints(item) {
    if (!item || item.type !== 'curve') return null;
    if (item.cx !== undefined && item.cy !== undefined) {
      return { p1: { x: item.x1, y: item.y1 }, ctrl: { x: item.cx, y: item.cy }, p2: { x: item.x2, y: item.y2 } };
    }
    return { p1: { x: item.x1, y: item.y2 }, ctrl: { x: (item.x1 + item.x2) / 2, y: 2 * item.y1 - item.y2 }, p2: { x: item.x2, y: item.y2 } };
  }

  function arcAngleHandles(item) {
    if (!item || item.type !== 'arc' || item.rotation) return null;
    const x = Math.min(item.x1, item.x2), y = Math.min(item.y1, item.y2);
    const w = Math.abs(item.x2 - item.x1), h = Math.abs(item.y2 - item.y1);
    const cx = x + w / 2, cy = y + h / 2, rx = Math.max(4, w / 2), ry = Math.max(4, h / 2);
    const startDeg = item.startAngle !== undefined ? Number(item.startAngle) : (item.y2 >= item.y1 ? 180 : 180);
    const sweepDeg = item.sweepAngle !== undefined ? Number(item.sweepAngle) : (item.y2 >= item.y1 ? -180 : 180);
    const a1 = startDeg * Math.PI / 180, a2 = (startDeg + sweepDeg) * Math.PI / 180;
    const baseCy = (item.startAngle === undefined && item.sweepAngle === undefined) ? (item.y2 >= item.y1 ? y + h : y) : cy;
    return {
      cx, cy: baseCy, rx, ry, startDeg, sweepDeg,
      startPt: { x: cx + rx * Math.cos(a1), y: baseCy + ry * Math.sin(a1) },
      endPt: { x: cx + rx * Math.cos(a2), y: baseCy + ry * Math.sin(a2) },
    };
  }

  function directGeometryHandles(items) {
    if (items.length !== 1) return null;
    const item = items[0];
    if (Array.isArray(item.clip) && item.clip.length >= 3) return null;
    if (isSegmentLike(item)) {
      return {
        mode: 'segment',
        handles: [
          { x: item.x1, y: item.y1, key: 'ep1', kind: 'endpoint' },
          { x: item.x2, y: item.y2, key: 'ep2', kind: 'endpoint' },
        ],
      };
    }
    if (item.type === 'curve' && !item.rotation) {
      const c = curveControlPoints(item);
      return {
        mode: 'curve',
        ctrl: c,
        handles: [
          { x: c.p1.x, y: c.p1.y, key: 'ep1', kind: 'endpoint' },
          { x: c.p2.x, y: c.p2.y, key: 'ep2', kind: 'endpoint' },
          { x: c.ctrl.x, y: c.ctrl.y, key: 'ctrl', kind: 'control' },
        ],
      };
    }
    if (item.type === 'polyline' && Array.isArray(item.points) && item.points.length >= 2 && item.points.length <= 20) {
      return {
        mode: 'polyline',
        handles: item.points.map((pt, idx) => ({ x: pt.x, y: pt.y, key: `pt-${idx}`, idx, kind: 'endpoint' })),
      };
    }
    return null;
  }

  function selectIds(ids, primary = null, { isolate = false, regionBox = undefined } = {}) {
    const rawSel = isolate ? new Set(ids) : drawingSelectionIds(project, ids);
    const nextSel = new Set(project.items.filter(item => rawSel.has(item.id) && selectable(item)).map(item => item.id));
    const nextKey = [...nextSel].sort().join(','), changed = nextKey !== selectionKey;
    if (changed && liveStyleBase) finalizeLiveStyle();
    isolatedSelection = isolate;
    selection = nextSel;
    if (!selection.size) selectionRegionBox = null;
    else if (regionBox !== undefined) selectionRegionBox = regionBox;
    selected = primary && selection.has(primary) ? primary : selection.values().next().value || null;
    selectionKey = [...selection].sort().join(',');
    if (changed && tool !== 'math') mathEditorOpen = false;
    if (changed && tool !== 'text') textEditorOpen = false;

    const items = selectedItems(), item = selection.size === 1 ? selectedItem() : null;
    if (item) {
      if (item.color && item.type !== 'fill' && item.type !== 'image') { stroke = item.color; $('stroke').value = stroke; }
      if (item.fill && item.fill !== 'none') { fill = item.fill; $('fill').value = fill; filled = true; $('filled').checked = true; }
      else if (FILLED_SHAPE_TYPES.includes(item.type) || (item.type === 'polyline' && item.closed)) { filled = false; $('filled').checked = false; }
      if (Number.isFinite(item.fillOpacity)) { fillOpacity = item.fillOpacity; syncSelectValue($('fill-opacity'), String(fillOpacity), `${Math.round(fillOpacity * 100)}%`); }
      else if (item.fill && item.fill !== 'none') { fillOpacity = 1; $('fill-opacity').value = '1'; }
      hatch = item.hatch || 'none'; $('hatch').value = hatch;
      if (Number.isFinite(item.thickness) && item.type !== 'image') { thickness = item.thickness; $('thickness').value = String(thickness); }
      if (item.type === 'pen') {
        brushType = item.brushType || 'pen'; $('brush-type').value = brushType;
        smoothPen = Boolean(item.smooth); $('smooth-pen').checked = smoothPen;
      }
      if (!['eraser', 'fill', 'text', 'math', 'image'].includes(item.type)) {
        lineStyle = item.lineStyle || 'solid'; $('line-style').value = lineStyle;
      }
      if (DRAWING_ARROWABLE_TYPES.includes(item.type)) {
        arrowStart = item.arrowStart || 'none'; $('arrow-start').value = arrowStart;
        arrowEnd = item.arrowEnd || 'none'; $('arrow-end').value = arrowEnd;
        arrowMid = item.arrowMid || 'none'; $('arrow-mid').value = arrowMid;
      }
      if (['polygon', 'star'].includes(item.type)) {
        polygonSides = Number.isFinite(item.sides) ? item.sides : (item.type === 'star' ? 5 : 6);
        $('polygon-sides').value = String(polygonSides);
      }
      if (item.type === 'wave') { waveCycles = item.cycles || 1; $('wave-cycles').value = String(waveCycles); }
      if (item.type === 'spring') { springCoils = item.coils || 6; $('spring-coils').value = String(springCoils); }
      if (item.type === 'point-dot') { pointHollow = Boolean(item.hollow); $('point-hollow').checked = pointHollow; }
      if (DRAWING_3D_SOLID_TYPES.includes(item.type)) { solidHiddenEdges = item.hiddenEdges !== false; $('solid-hidden').checked = solidHiddenEdges; }
      if (item.type === 'text') { fontSize = item.fontSize || 20; $('font-size').value = String(fontSize); $('text').value = item.text || ''; }
      if (hasRotationProp(item)) selectionAngle = Math.round(Number(item.rotation) || 0);
      else if (changed) selectionAngle = 0;
      $('rotation-angle').value = String(selectionAngle);
    } else if (!selection.size) {
      selectionAngle = 0; $('rotation-angle').value = '0';
    } else if (changed) {
      const allRot = items.every(hasRotationProp), firstAngle = allRot ? Math.round(Number(items[0].rotation) || 0) : 0;
      selectionAngle = allRot && items.every(row => Math.round(Number(row.rotation) || 0) === firstAngle) ? firstAngle : 0;
      $('rotation-angle').value = String(selectionAngle);
    }
  }

  const restOverlayCursor = () => (panGesture ? 'grabbing' : spacePanActive ? 'grab' : tool === 'select' ? 'default' : tool === 'text' || tool === 'math' ? 'text' : tool === 'eyedropper' ? 'copy' : 'crosshair');

  const customSelectOptions = new WeakMap();
  function syncSelectValue(sel, value, label) {
    if (!sel) return;
    const opts = Array.from(sel.options || []);
    const builtin = opts.find(o => (!o.parentNode || o.parentNode === sel) && !o.dataset?.dpCustom && o.value === value);
    let customOpt = customSelectOptions.get(sel) || opts.find(o => o.dataset?.dpCustom);
    if (builtin) {
      if (customOpt && customOpt.parentNode === sel) customOpt.remove?.();
      sel.value = value;
      return;
    }
    if (!customOpt) {
      customOpt = doc.createElement('option');
      if (customOpt.dataset) customOpt.dataset.dpCustom = 'true';
      else customOpt.setAttribute?.('data-dp-custom', 'true');
      customSelectOptions.set(sel, customOpt);
    }
    customOpt.value = value;
    customOpt.textContent = label || value;
    if (customOpt.parentNode !== sel) sel.append(customOpt);
    sel.value = value;
  }

  function pruneSelection() {
    const ids = new Set(project.items.filter(item => selection.has(item.id) && editable(item) && selectable(item)).map(item => item.id));
    selectIds(ids, selected, { isolate: isolatedSelection });
  }

  function activeLayerOpacity() {
    const cur = activeLayer();
    return cur?.opacity != null && Number.isFinite(Number(cur.opacity)) ? Math.max(0.05, Math.min(1, Number(cur.opacity))) : 1;
  }

  function syncLayerOpacityControls(val = activeLayerOpacity()) {
    const pct = Math.round(Math.max(0.05, Math.min(1, Number(val) || 1)) * 100);
    if ($('opacity')) $('opacity').value = String(pct);
    if ($('opacity-label')) $('opacity-label').value = `${pct}%`;
    if ($('layer-opacity')) $('layer-opacity').value = String(pct);
    if ($('layer-opacity-label')) $('layer-opacity-label').value = `${pct}%`;
  }

  function renderLayers() {
    const key = JSON.stringify([project.layers, activeLayerId, selection.size]);
    if ($('layer-list').dataset.key === key) return;
    $('layer-list').dataset.key = key;
    const fragment = doc.createDocumentFragment();
    for (const layer of [...project.layers].reverse()) {
      const row = doc.createElement('div'); row.className = 'dp-layer-row'; row.classList.toggle('dp-layer-active', layer.id === activeLayerId);
      const pct = layer.opacity != null && layer.opacity < 0.999 ? Math.round(layer.opacity * 100) : 100;
      const choose = doc.createElement('button'); choose.type = 'button'; choose.dataset.layerAction = 'select'; choose.dataset.layerId = layer.id; choose.className = 'dp-layer-title'; choose.textContent = pct < 100 ? `${layer.name} · ${pct}%` : layer.name; choose.setAttribute('aria-pressed', String(layer.id === activeLayerId)); choose.title = pct < 100 ? `Draw on ${layer.name} (${pct}% opacity)` : `Draw on ${layer.name}`;
      const visible = doc.createElement('button'); visible.type = 'button'; visible.dataset.layerAction = 'visible'; visible.dataset.layerId = layer.id; visible.textContent = layer.visible ? 'Visible' : 'Hidden'; visible.setAttribute('aria-label', `${layer.visible ? 'Hide' : 'Show'} ${layer.name}`); visible.setAttribute('aria-pressed', String(layer.visible));
      const locked = doc.createElement('button'); locked.type = 'button'; locked.dataset.layerAction = 'locked'; locked.dataset.layerId = layer.id; locked.textContent = layer.locked ? 'Locked' : 'Unlocked'; locked.setAttribute('aria-label', `${layer.locked ? 'Unlock' : 'Lock'} ${layer.name}`); locked.setAttribute('aria-pressed', String(layer.locked));
      row.append(choose, visible, locked); fragment.append(row);
    }
    $('layer-list').replaceChildren(fragment);
    $('layer-name').value = activeLayer().name;
    syncLayerOpacityControls();
    const moveFragment = doc.createDocumentFragment(), placeholder = doc.createElement('option');
    placeholder.value = ''; placeholder.textContent = 'Move…'; moveFragment.append(placeholder);
    for (const layer of project.layers) { const option = doc.createElement('option'); option.value = layer.id; option.textContent = layer.name; option.disabled = layer.locked; moveFragment.append(option); }
    $('move-layer').replaceChildren(moveFragment);
    $('move-layer').value = '';
  }

  function updateMathInspector(force = false) {
    const item = selection.size === 1 && selectedItem()?.type === 'math' ? selectedItem() : null;
    const show = tool === 'math' || (Boolean(item) && mathEditorOpen);
    $('math-wrap').hidden = !show;
    if (!show) { inspectedId = null; mathDraft = null; return; }
    const identity = item?.id || 'new';
    if (force || identity !== inspectedId) {
      inspectedId = identity;
      mathDraft = item
        ? copyDrawingProject(measuredItem(item))
        : { ...newItem('math', { x: 40, y: 40 }), latex: '', fontSize, color: stroke, width: 48, height: 29, baseline: 0, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: defaultMathContext ? copyDrawingProject(defaultMathContext) : null };
      mathDraft.positioned = Boolean(item);
      draftRevision++;
      $('math-latex').value = mathDraft.latex;
      $('math-size').value = mathDraft.fontSize;
      $('math-color').value = mathDraft.color;
      $('math-align').value = mathDraft.align;
      $('math-anchor').value = mathDraft.anchor;
      $('math-preview').replaceChildren();
      dockFloatingCard($('math-wrap'), item ? item.y : lastPointer?.y);
      if (item && mathRenderer) scheduleAutoPreview(60);
    }
    $('math-apply').textContent = item ? 'Apply changes' : 'Apply label';
    $('math-apply').disabled = busy || !mathRenderer;
    $('math-preview-button').disabled = busy || !mathRenderer;
    $('math-link').disabled = busy || typeof chooseNote !== 'function';
    const linked = Boolean(mathDraft?.noteId);
    const linkedState = linked && linkState?.(mathDraft);
    $('math-note').textContent = linked ? (linkedState?.status === 'missing' ? `${mathDraft.noteTitle || 'Linked note'} · unavailable` : linkedState?.title || mathDraft.noteTitle || 'Linked note') : 'No linked note';
    $('math-note').classList.toggle('dp-unresolved', linkedState?.status === 'missing');
    $('math-unlink').hidden = !linked;
    $('math-unlink').disabled = busy;
    $('math-open').hidden = !linked;
    $('math-open').disabled = busy || typeof openNote !== 'function';
    for (const chipBtn of panel.querySelectorAll('[data-dp-chip]')) chipBtn.disabled = busy;
    const originContext = item?.context || defaultMathContext;
    const contextState = mathDraft?.context?.noteId && linkState?.({ noteId: mathDraft.context.noteId, noteTitle: 'Origin note' });
    $('math-context').textContent = mathDraft?.context?.noteId ? `${contextState?.title || 'Origin note'}${contextState?.status === 'missing' ? ' · unavailable' : ''}${mathDraft.context.frameId ? ' · slide' : ''}` : 'Default math';
    $('math-context-default').disabled = busy || !mathDraft?.context;
    $('math-context-origin').hidden = !originContext || JSON.stringify(originContext) === JSON.stringify(mathDraft?.context);
    $('math-context-origin').disabled = busy;
    const state = item && mathRenderer?.state?.(item);
    if (state?.status === 'error' || state?.status === 'stale') $('math-status').textContent = state.error?.message || String(state.error || 'This label needs a valid preview before exporting.');
    else if (state?.status === 'pending') $('math-status').textContent = state.stale ? 'Updating formula…' : 'Rendering formula…';
    else if (!mathRenderer) $('math-status').textContent = 'Math rendering is unavailable in this pane.';
  }

  function syncMathDraftNonFormProps(item) {
    if (!item || item.type !== 'math') return;
    if ($('math-wrap').hidden || inspectedId !== item.id || !mathDraft) {
      updateMathInspector(true);
      return;
    }
    const measured = measuredItem(item);
    mathDraft.x = measured.x;
    mathDraft.y = measured.y;
    mathDraft.width = measured.width;
    mathDraft.height = measured.height;
    mathDraft.baseline = measured.baseline;
    if (measured.thickness !== undefined) mathDraft.thickness = measured.thickness;
    if (measured.rotation !== undefined) mathDraft.rotation = measured.rotation;
    else delete mathDraft.rotation;
    if (measured.opacity !== undefined) mathDraft.opacity = measured.opacity;
    else delete mathDraft.opacity;
    if (measured.layerId !== undefined) mathDraft.layerId = measured.layerId;
    if (measured.groupId !== undefined) mathDraft.groupId = measured.groupId;
    else delete mathDraft.groupId;
    dockFloatingCard($('math-wrap'), measured.y);
  }

  function scheduleAutoPreview(delay = 320) {
    if (mathAutoPreviewTimer) clearTimeout(mathAutoPreviewTimer);
    if (!mathRenderer || disposed || $('math-wrap').hidden) return;
    mathAutoPreviewTimer = setTimeout(() => {
      mathAutoPreviewTimer = 0;
      if (disposed || $('math-wrap').hidden || busy) return;
      if ($('math-latex').value.trim()) void previewMath();
    }, delay);
  }

  function syncRailVisuals() {
    for (const slot of RAIL_SLOTS) {
      if (!slot.tools) continue;
      const btn = panel.querySelector(`[data-dp-slot="${slot.id}"]`);
      if (!btn) continue;
      const isSlotActive = slot.tools.includes(tool);
      if (isSlotActive) slotActiveTool.set(slot.id, tool);
      const shownTool = slotActiveTool.get(slot.id) || slot.primary;
      const iconKey = slot.id === 'physics' && !isSlotActive ? 'physics' : shownTool;
      btn.dataset.dpTool = shownTool;
      btn.setAttribute('aria-pressed', String(isSlotActive));
      btn.disabled = busy;
      const tip = labels[shownTool] || shownTool;
      btn.title = `${tip}${slot.tools.length > 1 ? ' (click again or right-click for more)' : ''}`;
      btn.setAttribute('aria-label', tip);
      if (btn.dataset.iconKey !== iconKey) {
        btn.dataset.iconKey = iconKey;
        btn.innerHTML = svg(iconKey);
      }
    }
    for (const itemBtn of panel.querySelectorAll('[data-dp-from-slot]')) {
      itemBtn.setAttribute('aria-pressed', String(itemBtn.dataset.dpTool === tool));
      itemBtn.disabled = busy;
    }
  }

  function historyState() {
    pruneSelection();
    const hasSel = selection.size > 0;
    const item = selection.size === 1 ? selectedItem() : null;
    const activeType = item ? item.type : tool;

    $('undo').disabled = busy || !undo.length;
    $('redo').disabled = busy || !redo.length;
    $('delete').disabled = busy || !hasSel;
    for (const name of ['rotate-ccw', 'rotate-cw', 'flip-h', 'flip-v', 'duplicate', 'order-front', 'order-up', 'order-down', 'order-back']) $(name).disabled = busy || !hasSel;
    for (const btn of panel.querySelectorAll('[data-dp-align]')) btn.disabled = busy || !hasSel;
    for (const btn of panel.querySelectorAll('[data-dp-distribute]')) btn.disabled = busy || selection.size < 3;
    $('clear').disabled = busy || !project.items.length;
    $('insert').disabled = busy || typeof onInsert !== 'function';
    $('export').disabled = busy;
    $('copy-tikz').disabled = busy;
    $('open-plotter').disabled = busy;

    syncRailVisuals();

    // Swatch highlight
    for (const sw of panel.querySelectorAll('[data-dp-swatch]')) {
      sw.classList.toggle('dp-swatch-active', sw.dataset.dpSwatch.toLowerCase() === stroke.toLowerCase());
    }

    // Contextual Properties Bar visibility
    $('selection-actions').hidden = !hasSel;
    $('selected-count').textContent = `${selection.size} selected`;
    $('angle-wrap').hidden = !hasSel;
    $('edit-math-btn').hidden = !(item?.type === 'math');
    $('open-linked-btn').hidden = !(item?.type === 'math' && item.noteId);
    $('edit-text-btn').hidden = !(item?.type === 'text');

    const showTextCard = tool === 'text' || (item?.type === 'text' && textEditorOpen);
    $('text-wrap').hidden = !showTextCard;
    $('font-wrap').hidden = !(tool === 'text' || item?.type === 'text');
    $('apply-text').hidden = item?.type !== 'text';

    const isPen = activeType === 'pen';
    const isEraser = activeType === 'eraser';
    const isFillOnly = activeType === 'fill' || activeType === 'eyedropper';
    const isMathOrText = activeType === 'math' || activeType === 'text';
    const isArrowable = ['line', 'arrow', 'double-arrow', 'curve', 'arc', 'polyline', 'axes'].includes(activeType) && !(item?.closed);
    const isFillable = FILLED_SHAPE_TYPES.includes(activeType) || (activeType === 'polyline' && (!item || item.closed));

    $('brush-wrap').hidden = !isPen;
    $('smooth-wrap').hidden = !isPen;
    $('line-wrap').hidden = isEraser || isFillOnly || isMathOrText || activeType === 'image' || activeType === 'select' || activeType === 'rect-select' || activeType === 'lasso-select';
    $('size-wrap').hidden = isFillOnly || isMathOrText || activeType === 'image' || (activeType === 'select' && !hasSel) || activeType === 'rect-select' || activeType === 'lasso-select';
    $('opacity-wrap').hidden = false;
    $('arrows-wrap').hidden = !isArrowable;
    $('fill-wrap').hidden = !isFillable;
    $('sides-wrap').hidden = !['polygon', 'star'].includes(activeType);
    $('cycles-wrap').hidden = activeType !== 'wave';
    $('coils-wrap').hidden = activeType !== 'spring';
    $('hollow-wrap').hidden = activeType !== 'point-dot';
    $('hidden-edges-wrap').hidden = !DRAWING_3D_SOLID_TYPES.includes(activeType);

    $('thickness-label').value = String(thickness);
    syncLayerOpacityControls();
    $('brush-type').value = brushType;
    $('smooth-pen').checked = smoothPen;
    $('line-style').value = lineStyle;
    $('arrow-start').value = arrowStart;
    $('arrow-end').value = arrowEnd;
    $('arrow-mid').value = arrowMid;
    $('fill-opacity').value = String(fillOpacity);
    $('hatch').value = hatch;
    $('polygon-sides').value = String(polygonSides);
    $('wave-cycles').value = String(waveCycles);
    $('spring-coils').value = String(springCoils);
    $('point-hollow').checked = pointHollow;
    $('solid-hidden').checked = solidHiddenEdges;
    $('snap').checked = snapEnabled;
    $('grid-toggle').setAttribute('aria-pressed', String(showCanvasGrid));
    $('grid-toggle').classList.toggle('dp-active-toggle', showCanvasGrid);

    if (project.dpi) dpi = drawingDPI(project.dpi, dpi);
    $('dpi').value = String(dpi);
    $('dimensions').textContent = `${project.width} × ${project.height} · ${dpi} DPI`;
    $('name').value = project.name;
    $('width').value = project.width;
    $('height').value = project.height;
    $('transparent').checked = project.background === 'transparent';
    $('stage').classList.toggle('dp-white', project.background === 'white');
    overlay.style.cursor = restOverlayCursor();
    $('layers-summary').textContent = `Layers (${project.layers.length})`;
    $('group').disabled = busy || selection.size < 2;
    $('ungroup').disabled = busy || !selectedItems().some(row => row.groupId);
    $('move-layer').disabled = busy || !hasSel;
    const layerIndex = project.layers.findIndex(layer => layer.id === activeLayerId), currentLayer = activeLayer(), layerLocked = Boolean(currentLayer.locked);
    const belowLayer = layerIndex > 0 ? project.layers[layerIndex - 1] : null;
    const visibleLayers = project.layers.filter(layer => layer.visible !== false);
    const canMergeDown = Boolean(belowLayer && !layerLocked && !belowLayer.locked && currentLayer.visible !== false && belowLayer.visible !== false);
    const canMergeVisible = visibleLayers.length >= 2 && !visibleLayers.some(layer => layer.locked);
    $('layer-up').disabled = busy || layerIndex === project.layers.length - 1;
    $('layer-down').disabled = busy || layerIndex === 0;
    $('layer-merge-down').disabled = busy || !canMergeDown;
    $('layer-merge-down').title = !belowLayer
      ? 'The bottom layer cannot be merged down'
      : (layerLocked || belowLayer.locked)
        ? 'Unlock both layers before merging them'
        : (!currentLayer.visible || !belowLayer.visible)
          ? 'Show both layers before merging them'
          : `Merge "${currentLayer.name}" down into "${belowLayer.name}"`;
    $('layer-merge-visible').disabled = busy || !canMergeVisible;
    $('layer-merge-visible').title = visibleLayers.length < 2
      ? 'Keep at least two visible layers to merge visible layers'
      : visibleLayers.some(layer => layer.locked)
        ? 'Unlock all visible layers before merging them'
        : `Merge ${visibleLayers.length} visible layers into one`;
    $('layer-delete').disabled = busy || project.layers.length === 1 || layerLocked;
    $('layer-delete').title = layerLocked ? 'Unlock this layer before deleting it' : 'Delete active layer';
    $('layer-add').disabled = busy || project.layers.length >= DRAWING_LIMITS.layers;
    $('layer-copy').disabled = busy || project.layers.length >= DRAWING_LIMITS.layers;
    $('export-format').disabled = busy;
    $('dpi').disabled = busy;
    for (const name of ['name', 'width', 'height', 'transparent', 'resize', 'font-size', 'apply-text', 'stroke', 'fill', 'filled', 'fill-opacity', 'hatch', 'brush-type', 'smooth-pen', 'line-style', 'thickness', 'opacity', 'layer-opacity', 'arrow-start', 'arrow-end', 'arrow-mid', 'polygon-sides', 'wave-cycles', 'spring-coils', 'point-hollow', 'solid-hidden', 'rotation-angle', 'layer-name']) {
      if ($(name)) $(name).disabled = busy;
    }
    for (const sw of panel.querySelectorAll('[data-dp-swatch]')) sw.disabled = busy;
    for (const tplBtn of panel.querySelectorAll('[data-dp-template]')) tplBtn.disabled = busy;
    const tplTrigger = panel.querySelector('[data-dp="templates-trigger"]');
    if (tplTrigger) tplTrigger.disabled = busy;
    const format = $('export-format').value;
    $('export').textContent = format === 'tikz' ? 'Export TikZ (.tex)' : `Export ${format.toUpperCase()}`;
    renderLayers();
    updateMathInspector();
  }

  function layout() {
    if (disposed || !isVisible) return;
    const viewport = $('viewport');
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    scale = zoom === 'fit'
      ? Math.max(0.05, Math.min(1, (viewport.clientWidth - 28) / project.width, (viewport.clientHeight - 28) / project.height))
      : zoom;
    $('stage').style.width = `${project.width * scale}px`;
    $('stage').style.height = `${project.height * scale}px`;
    for (const popup of panel.querySelectorAll('.dp-layers-popover,.dp-snap-popover,.dp-settings-popover')) {
      if (typeof popup.showPopover !== 'function') {
        popup.style.maxHeight = `${Math.max(80, viewport.clientHeight - 8)}px`;
        popup.style.maxWidth = `${Math.max(180, panel.clientWidth - 24)}px`;
      }
    }
    syncOpenDetailsPopovers();
    clampFloatingCard($('math-wrap'));
    clampFloatingCard($('text-wrap'));
    drawSelection();
  }

  function selectionHandles(bounds, oriented = null) {
    const box = oriented ? oriented.box : bounds;
    const mx = box.x + box.width / 2, my = box.y + box.height / 2;
    const local = [
      { x: box.x, y: box.y, key: 'nw' },
      { x: mx, y: box.y, key: 'n' },
      { x: box.x + box.width, y: box.y, key: 'ne' },
      { x: box.x + box.width, y: my, key: 'e' },
      { x: box.x + box.width, y: box.y + box.height, key: 'se' },
      { x: mx, y: box.y + box.height, key: 's' },
      { x: box.x, y: box.y + box.height, key: 'sw' },
      { x: box.x, y: my, key: 'w' },
      { x: mx, y: oriented ? box.y - 22 / scale : Math.max(6 / scale, box.y - 22 / scale), key: 'rotate' },
    ];
    return oriented ? local.map(h => ({ ...rotatePoint(h, oriented.center, oriented.angle), key: h.key })) : local;
  }

  function drawSelection() {
    selectionContext.clearRect(0, 0, overlay.width, overlay.height);
    selectionContext.save();
    // Subtle non-exporting canvas grid (visible whenever Grid toggle is ON or Snap-to-grid is active)
    if (showCanvasGrid || (snapEnabled && snapOptions.gridEnabled)) {
      const base = Math.max(4, snapOptions.grid || 20);
      const grid = base * Math.max(1, Math.ceil(10 / (base * scale)));
      selectionContext.strokeStyle = 'rgba(100, 116, 139, 0.16)';
      selectionContext.lineWidth = 1 / scale;
      selectionContext.beginPath();
      for (let gx = grid; gx < project.width; gx += grid) { selectionContext.moveTo(gx, 0); selectionContext.lineTo(gx, project.height); }
      for (let gy = grid; gy < project.height; gy += grid) { selectionContext.moveTo(0, gy); selectionContext.lineTo(project.width, gy); }
      selectionContext.stroke();
    }

    // Polyline live close indicator
    if (polylineDraft?.points?.length) {
      const p0 = polylineDraft.points[0];
      selectionContext.fillStyle = polylineDraft.closing ? '#15803d' : '#2563eb';
      selectionContext.strokeStyle = '#ffffff';
      selectionContext.lineWidth = 1.5 / scale;
      for (let i = 0; i < polylineDraft.points.length; i++) {
        const pt = polylineDraft.points[i];
        selectionContext.beginPath();
        selectionContext.arc(pt.x, pt.y, (i === 0 && polylineDraft.closing ? 7 : 4) / scale, 0, Math.PI * 2);
        selectionContext.fill();
        selectionContext.stroke();
      }
      if (polylineDraft.closing) {
        selectionContext.strokeStyle = '#15803d';
        selectionContext.beginPath();
        selectionContext.arc(p0.x, p0.y, 10 / scale, 0, Math.PI * 2);
        selectionContext.stroke();
      }
    }

    const items = gesture?.kind === 'transform' ? gesture.preview : selectedItems();
    const direct = directGeometryHandles(items);
    const bounds = selectionBounds(items);
    const oriented = orientedSelection(items);

    if (direct) {
      selectionContext.save();
      if (direct.mode === 'curve' && direct.ctrl) {
        selectionContext.strokeStyle = '#d97706';
        selectionContext.lineWidth = 1 / scale;
        selectionContext.setLineDash([4 / scale, 3 / scale]);
        selectionContext.beginPath();
        selectionContext.moveTo(direct.ctrl.p1.x, direct.ctrl.p1.y);
        selectionContext.lineTo(direct.ctrl.ctrl.x, direct.ctrl.ctrl.y);
        selectionContext.lineTo(direct.ctrl.p2.x, direct.ctrl.p2.y);
        selectionContext.stroke();
        selectionContext.setLineDash([]);
      }
      const r = 5.2 / scale;
      for (const h of direct.handles) {
        if (h.kind === 'control') {
          selectionContext.fillStyle = '#f59e0b';
          selectionContext.strokeStyle = '#78350f';
          selectionContext.lineWidth = 1.3 / scale;
          selectionContext.beginPath();
          selectionContext.moveTo(h.x, h.y - r * 1.25);
          selectionContext.lineTo(h.x + r * 1.25, h.y);
          selectionContext.lineTo(h.x, h.y + r * 1.25);
          selectionContext.lineTo(h.x - r * 1.25, h.y);
          selectionContext.closePath();
          selectionContext.fill();
          selectionContext.stroke();
        } else {
          selectionContext.fillStyle = '#ffffff';
          selectionContext.strokeStyle = '#2563eb';
          selectionContext.lineWidth = 1.5 / scale;
          selectionContext.beginPath();
          selectionContext.arc(h.x, h.y, r, 0, Math.PI * 2);
          selectionContext.fill();
          selectionContext.stroke();
        }
      }
      selectionContext.restore();
    } else if (bounds) {
      selectionContext.save();
      const box = oriented ? oriented.box : bounds;
      if (oriented) {
        selectionContext.translate(oriented.center.x, oriented.center.y);
        selectionContext.rotate(oriented.angle * Math.PI / 180);
        selectionContext.translate(-oriented.center.x, -oriented.center.y);
      }
      selectionContext.strokeStyle = '#5b4b63';
      selectionContext.fillStyle = '#ffffff';
      selectionContext.lineWidth = 1.2 / scale;
      selectionContext.setLineDash([5 / scale, 3 / scale]);
      selectionContext.strokeRect(box.x, box.y, box.width, box.height);
      selectionContext.setLineDash([]);
      const handles = oriented ? selectionHandles(box) : selectionHandles(bounds);
      const rotHandle = handles.find(h => h.key === 'rotate');
      if (rotHandle) {
        const rotY = oriented ? box.y - 22 / scale : rotHandle.y;
        selectionContext.beginPath();
        selectionContext.moveTo(box.x + box.width / 2, box.y);
        selectionContext.lineTo(rotHandle.x, rotY);
        selectionContext.stroke();
      }
      const handle = 7 / scale;
      for (const point of handles) {
        const py = oriented && point.key === 'rotate' ? box.y - 22 / scale : point.y;
        if (point.key === 'rotate') {
          selectionContext.beginPath();
          selectionContext.arc(point.x, py, handle * 0.65, 0, Math.PI * 2);
          selectionContext.fill();
          selectionContext.stroke();
        } else {
          selectionContext.fillRect(point.x - handle / 2, py - handle / 2, handle, handle);
          selectionContext.strokeRect(point.x - handle / 2, py - handle / 2, handle, handle);
        }
      }
      selectionContext.restore();

      // Arc start/end angle handles on single arc
      if (items.length === 1 && items[0].type === 'arc') {
        const arcH = arcAngleHandles(items[0]);
        if (arcH) {
          selectionContext.save();
          selectionContext.fillStyle = '#0d9488';
          selectionContext.strokeStyle = '#ffffff';
          selectionContext.lineWidth = 1.5 / scale;
          for (const pt of [arcH.startPt, arcH.endPt]) {
            selectionContext.beginPath();
            selectionContext.arc(pt.x, pt.y, 5.2 / scale, 0, Math.PI * 2);
            selectionContext.fill();
            selectionContext.stroke();
          }
          selectionContext.restore();
        }
      }
    }

    if (gesture?.kind === 'marquee') {
      selectionContext.strokeStyle = '#2563eb';
      selectionContext.fillStyle = 'rgba(37, 99, 235, 0.10)';
      selectionContext.lineWidth = 1.3 / scale;
      selectionContext.setLineDash([5 / scale, 3 / scale]);
      if (gesture.mode === 'rect') {
        const rx = Math.min(gesture.start.x, gesture.current.x), ry = Math.min(gesture.start.y, gesture.current.y);
        const rw = Math.abs(gesture.current.x - gesture.start.x), rh = Math.abs(gesture.current.y - gesture.start.y);
        selectionContext.fillRect(rx, ry, rw, rh);
        selectionContext.strokeRect(rx, ry, rw, rh);
      } else if (gesture.points?.length > 1) {
        selectionContext.beginPath();
        selectionContext.moveTo(gesture.points[0].x, gesture.points[0].y);
        for (let i = 1; i < gesture.points.length; i++) selectionContext.lineTo(gesture.points[i].x, gesture.points[i].y);
        selectionContext.closePath();
        selectionContext.fill();
        selectionContext.stroke();
      }
      selectionContext.setLineDash([]);
    }

    // Stale/error math highlights
    for (const item of orderedDrawingItems(project)) {
      const mathState = item.type === 'math' && mathRenderer?.state?.(item);
      if (!mathState || (!mathState.stale && !['error', 'stale'].includes(mathState.status))) continue;
      const b = drawingBounds(measuredItem(item));
      selectionContext.strokeStyle = '#b46431';
      selectionContext.lineWidth = 1.5 / scale;
      selectionContext.setLineDash([3 / scale, 2 / scale]);
      selectionContext.strokeRect(b.x - 2 / scale, b.y - 2 / scale, b.width + 4 / scale, b.height + 4 / scale);
      selectionContext.setLineDash([]);
      selectionContext.font = `${10 / scale}px Arial, Helvetica, sans-serif`;
      selectionContext.fillStyle = '#965023';
      selectionContext.fillText(mathState.status === 'pending' ? 'Updating formula' : 'Check formula', b.x, Math.max(12 / scale, b.y - 5 / scale));
    }

    // Smart snap guides
    selectionContext.strokeStyle = '#d97706';
    selectionContext.lineWidth = 1 / scale;
    selectionContext.setLineDash([4 / scale, 3 / scale]);
    for (const guide of snapGuides) {
      selectionContext.beginPath();
      if (guide.kind === 'x') { selectionContext.moveTo(guide.value, 0); selectionContext.lineTo(guide.value, project.height); }
      else if (guide.kind === 'y') { selectionContext.moveTo(0, guide.value); selectionContext.lineTo(project.width, guide.value); }
      else if (guide.kind === 'angle') { selectionContext.moveTo(guide.from.x, guide.from.y); selectionContext.lineTo(guide.to.x, guide.to.y); }
      else if (guide.kind === 'point') { selectionContext.arc(guide.x, guide.y, 5 / scale, 0, Math.PI * 2); }
      selectionContext.stroke();
    }
    selectionContext.restore();
  }

  function paint() {
    if (disposed) return;
    frame = null;
    if (canvas.width !== project.width || canvas.height !== project.height) {
      canvas.width = overlay.width = project.width;
      canvas.height = overlay.height = project.height;
      layout();
    }
    try {
      const mathBounds = item => item?.type === 'math' ? (mathRenderer?.bounds?.(item) || rawDrawingBounds(measuredItem(item))) : null;
      renderDrawing(context, workingProject(), { paintMath, mathBounds });
      drawSelection();
    } catch (error) { fail(error); }
  }
  const schedulePaint = () => { if (!isVisible) { pendingPaint = true; return; } if (frame == null) frame = win.requestAnimationFrame(paint); };
  const syncMath = () => mathRenderer?.sync?.(project, { drawingId });

  function refreshMath() {
    if (disposed) return;
    snapIndex = null;
    if (!isVisible) { pendingPaint = true; return; }
    schedulePaint();
    updateMathInspector();
    const invalid = project.items.filter(item => item.type === 'math' && ['error', 'stale'].includes(mathRenderer?.state?.(item)?.status));
    if (invalid.length) status(`${invalid.length} math ${invalid.length === 1 ? 'label needs' : 'labels need'} attention.`);
  }

  function notify() {
    try {
      const result = onChange(copyDrawingProject(project));
      if (result === false) throw new Error('The drawing could not be saved.');
      return true;
    } catch (error) { fail(error); return false; }
  }

  function commit(next, { message = '', preserveNextLayer = false, allowBusy = false } = {}) {
    if (disposed || (busy && !allowBusy)) return false;
    if (!preserveNextLayer && next && next.activeLayerId === project.activeLayerId
        && activeLayerId && activeLayerId !== project.activeLayerId
        && Array.isArray(next.layers) && next.layers.some(l => l.id === activeLayerId)) {
      next = { ...next, activeLayerId };
    }
    try { next = normalizeDrawingProject(next); } catch (error) { fail(error); return false; }
    const pendingBase = liveStyleBase && liveStyleBase.drawingId === drawingId ? liveStyleBase.project : null;
    liveStyleBase = null;
    const previous = pendingBase || project, previousLayer = activeLayerId;
    project = next; activeLayerId = next.activeLayerId;
    if (!notify()) { project = previous; activeLayerId = previousLayer; historyState(); paint(); return false; }
    undo.push(previous); if (undo.length > 60) undo.shift();
    redo.length = 0; generation++; snapIndex = null; syncMath(); historyState(); paint(); status(message);
    return true;
  }

  function finishPolylineDraftBeforeSwitch() {
    if (!polylineDraft) return false;
    const hadDraft = Boolean(polylineDraft.points?.length >= 2);
    const blocked = !commitPolylineDraft({ close: false, discardIfBlocked: true }) && hadDraft;
    if (polylineDraft) { polylineDraft = null; snapGuides = []; }
    return blocked;
  }

  function commitPolylineDraft({ close = false, discardIfBlocked = false } = {}) {
    if (!polylineDraft || busy || disposed) return false;
    const pts = polylineDraft.points;
    if (pts.length < 2) { polylineDraft = null; snapGuides = []; paint(); return false; }
    if (!ensureEditableLayer()) {
      if (discardIfBlocked) { polylineDraft = null; snapGuides = []; paint(); }
      return false;
    }
    polylineDraft = null;
    snapGuides = [];
    const isClosed = close && pts.length >= 3;
    const item = {
      ...newItem('polyline', pts[0]),
      points: pts.map(pt => ({ x: pt.x, y: pt.y })),
      ...(isClosed ? { closed: true, ...(filled ? { fill, fillOpacity } : {}), ...(hatch !== 'none' ? { hatch } : {}) } : {}),
    };
    if (isClosed) { delete item.arrowStart; delete item.arrowEnd; delete item.arrowMid; }
    return commit({ ...project, activeLayerId, items: [...project.items, item] }, { message: isClosed ? 'Closed polygon created.' : 'Polyline created.' });
  }

  function changeTool(next) {
    if (busy || disposed) return;
    finishGesture();
    const polylineBlocked = finishPolylineDraftBeforeSwitch();
    closeAllFlyouts();
    $('settings').open = false; $('layers-details').open = false; $('snap-details').open = false;
    tool = next;
    // Smart sensible defaults when switching to arrow vs plain line tools
    if (next === 'arrow') { arrowStart = 'none'; if (arrowEnd === 'none') arrowEnd = 'stealth'; }
    else if (next === 'double-arrow') { if (arrowStart === 'none') arrowStart = 'stealth'; if (arrowEnd === 'none') arrowEnd = 'stealth'; }
    else if (next === 'line') { arrowStart = 'none'; arrowEnd = 'none'; }

    if (!['select', 'rect-select', 'lasso-select'].includes(next)) selectIds([]);
    mathEditorOpen = next === 'math';
    textEditorOpen = next === 'text';
    mathDraft = null; inspectedId = null; draftRevision++;
    historyState();
    drawSelection();
    if (next === 'math') {
      dockFloatingCard($('math-wrap'), lastPointer?.y);
      $('math-latex').focus?.();
    } else if (next === 'text') {
      dockFloatingCard($('text-wrap'), lastPointer?.y);
      $('text').focus?.();
    }
    if (!polylineBlocked) {
      status(
        next === 'text' ? 'Type text, then click the canvas to place it.' :
        next === 'math' ? 'Type LaTeX, click canvas to position, press Ctrl+Enter to apply.' :
        next === 'polyline' ? 'Click vertices · Click start point to close · Double-click or Enter to finish · Backspace to undo vertex.' :
        next === 'eyedropper' ? 'Click canvas to pick ink color (Shift+Click sets fill color).' :
        next === 'select' ? 'Click objects to move/edit handles · Double-click labels to edit or open linked notes.' :
        next === 'rect-select' ? 'Drag a rectangle to select or slice part of a figure.' :
        next === 'lasso-select' ? 'Draw a free-form lasso to select or slice part of a figure.' :
        next === 'fill' ? 'Click inside a closed area on the active layer to flood-fill.' : ''
      );
    }
  }

  function point(event) {
    const rect = gesture?.inputRect || overlay.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(project.width, (event.clientX - rect.left) * project.width / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(project.height, (event.clientY - rect.top) * project.height / Math.max(1, rect.height))),
    };
  }

  function styleProps(type) {
    const extra = {};
    if (type === 'pen' && brushType !== 'pen') extra.brushType = brushType;
    if (type === 'pen' && smoothPen) extra.smooth = true;
    if (lineStyle !== 'solid' && !['eraser', 'fill', 'text', 'math', 'image'].includes(type)) extra.lineStyle = lineStyle;
    if (['polygon', 'star'].includes(type)) extra.sides = polygonSides;
    if (type === 'wave' && waveCycles !== 1) extra.cycles = waveCycles;
    if (type === 'spring' && springCoils !== 6) extra.coils = springCoils;
    if (type === 'point-dot' && pointHollow) extra.hollow = true;
    if (DRAWING_3D_SOLID_TYPES.includes(type) && !solidHiddenEdges) extra.hiddenEdges = false;
    if (DRAWING_ARROWABLE_TYPES.includes(type)) {
      if (arrowStart !== 'none') extra.arrowStart = arrowStart;
      if (arrowEnd !== 'none') extra.arrowEnd = arrowEnd;
      if (arrowMid !== 'none') extra.arrowMid = arrowMid;
    }
    if (FILLED_SHAPE_TYPES.includes(type) || type === 'polyline') {
      if (filled && fillOpacity < 0.999) extra.fillOpacity = fillOpacity;
      if (hatch !== 'none') extra.hatch = hatch;
    }
    return extra;
  }

  function newItem(type, p) {
    const extra = styleProps(type);
    return {
      id: makeId(),
      type,
      color: type === 'fill' ? fill : stroke,
      thickness,
      layerId: activeLayerId,
      ...extra,
      ...(['pen', 'eraser', 'polyline'].includes(type) ? { points: [p] } :
        ['text', 'math', 'fill'].includes(type) ? { x: p.x, y: p.y } :
        { x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...(FILLED_SHAPE_TYPES.includes(type) ? { fill: filled ? fill : 'none' } : {}) }),
    };
  }

  function textItem(p) {
    const text = $('text').value;
    if (!text.trim()) { status('Type some text first.'); $('text').focus?.(); return null; }
    context.save();
    context.font = `${fontSize}px Arial, Helvetica, sans-serif`;
    const width = Math.max(1, ...text.split('\n').map(line => context.measureText(line).width));
    context.restore();
    return { ...newItem('text', p), text, fontSize, width, height: fontSize * 1.2 * text.split('\n').length };
  }

  function ensureEditableLayer() {
    const layer = activeLayer();
    if (layer.locked || !layer.visible) { status(`${layer.name} is ${layer.locked ? 'locked' : 'hidden'}. Choose a visible, unlocked layer to draw.`); return false; }
    return true;
  }

  function ensureSnapIndex(exclude = selection, { resetHeld = true } = {}) {
    snapIndex = createDrawingSnapIndex(project, { exclude, boundsFor: item => drawingBounds(measuredItem(item)) });
    if (resetHeld) snapHeld = null;
  }
  const snapping = (event, extra = {}) => ({ enabled: snapEnabled, bypass: Boolean(event.altKey), scale, ...snapOptions, ...extra });
  function snappedPoint(p, event, extra = {}) {
    if (!snapIndex) ensureSnapIndex(gesture?.kind === 'transform' ? selection : new Set(), { resetHeld: false });
    const snapped = snapDrawingPoint(p, snapIndex, snapping(event, { held: snapHeld, ...extra }));
    snapHeld = snapped.held; snapGuides = snapped.guides;
    return snapped.point;
  }

  function createdItems(g) {
    const main = g.preview;
    if (g.createTool === 'arrow') {
      const aEnd = arrowEnd !== 'none' ? arrowEnd : 'stealth';
      const aStart = arrowStart !== 'none' ? arrowStart : undefined;
      return [{ ...main, type: 'line', arrowEnd: aEnd, ...(aStart ? { arrowStart: aStart } : {}), ...(arrowMid !== 'none' ? { arrowMid } : {}) }];
    }
    if (g.createTool === 'double-arrow') {
      const tip = arrowEnd !== 'none' ? arrowEnd : 'stealth';
      return [{ ...main, type: 'line', arrowStart: arrowStart !== 'none' ? arrowStart : tip, arrowEnd: tip, ...(arrowMid !== 'none' ? { arrowMid } : {}) }];
    }
    if (g.createTool === 'axes') {
      const groupId = main.groupId || `${main.id}-group`;
      const { arrowStart: _as, arrowEnd: _ae, arrowMid: _am, ...axisBase } = main;
      return [
        { ...axisBase, id: `${main.id}-x`, type: 'line', groupId, x1: main.x1, y1: main.y1, x2: main.x2, y2: main.y1, arrowEnd: 'stealth' },
        { ...axisBase, id: `${main.id}-y`, type: 'line', groupId, x1: main.x1, y1: main.y1, x2: main.x1, y2: main.y2, arrowEnd: 'stealth' },
      ];
    }
    if (g.createTool === 'coord-grid') {
      const groupId = main.groupId || `${main.id}-group`;
      const { arrowStart: _as, arrowEnd: _ae, arrowMid: _am, ...gridBase } = main;
      const x = Math.min(main.x1, main.x2), y = Math.min(main.y1, main.y2);
      const w = Math.abs(main.x2 - main.x1), h = Math.abs(main.y2 - main.y1);
      const step = Math.max(16, Math.round(Math.min(w, h) / 6) || 24), cx = x + w / 2, cy = y + h / 2;
      const items = []; let idx = 0;
      for (let gx = x + step; gx < x + w - 2; gx += step) items.push({ ...gridBase, id: `${main.id}-gx-${++idx}`, type: 'line', groupId, x1: gx, y1: y, x2: gx, y2: y + h, thickness: 1, opacity: 0.3, lineStyle: 'dotted' });
      for (let gy = y + step; gy < y + h - 2; gy += step) items.push({ ...gridBase, id: `${main.id}-gy-${++idx}`, type: 'line', groupId, x1: x, y1: gy, x2: x + w, y2: gy, thickness: 1, opacity: 0.3, lineStyle: 'dotted' });
      items.push({ ...gridBase, id: `${main.id}-ax`, type: 'line', groupId, x1: x, y1: cy, x2: x + w, y2: cy, arrowEnd: 'stealth' });
      items.push({ ...gridBase, id: `${main.id}-ay`, type: 'line', groupId, x1: cx, y1: y + h, x2: cx, y2: y, arrowEnd: 'stealth' });
      return items;
    }
    if (g.createTool === 'curve') {
      // Create editable quadratic Bezier with initial smooth perpendicular bow
      const dx = main.x2 - main.x1, dy = main.y2 - main.y1, dist = Math.hypot(dx, dy);
      const nx = dist > 1 ? -dy / dist : 0, ny = dist > 1 ? dx / dist : -1;
      const bow = Math.max(18, dist * 0.25);
      const cx = Math.round(((main.x1 + main.x2) / 2 + nx * bow) * 1000) / 1000;
      const cy = Math.round(((main.y1 + main.y2) / 2 + ny * bow) * 1000) / 1000;
      return [{ ...main, cx, cy }];
    }
    if (g.createTool === 'arc') {
      return [{ ...main, startAngle: -180, sweepAngle: 180 }];
    }
    return [main];
  }

  function startTransformGesture(event, p, handleKey = null, extra = {}) {
    const originals = selectedItems().map(item => copyDrawingProject(measuredItem(item)));
    if (!originals.length) return false;
    activeLayerId = originals[0].layerId;
    const b = selectionBounds(originals), oriented = orientedSelection(originals);
    const center = oriented ? oriented.center : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    gesture = {
      kind: 'transform',
      pointerId: event.pointerId,
      inputRect: overlay.getBoundingClientRect(),
      clientStart: { x: event.clientX, y: event.clientY },
      start: p,
      center,
      startAngle: Math.atan2(p.y - center.y, p.x - center.x) * 180 / Math.PI,
      original: originals,
      bounds: b,
      oriented,
      rotateDelta: 0,
      handle: handleKey,
      preview: copyDrawingProject(originals),
      moved: false,
      ...extra,
    };
    ensureSnapIndex(selection);
    const single = originals.length === 1 ? originals[0] : null;
    if (single?.type === 'text') { $('text').value = single.text; $('font-size').value = single.fontSize; fontSize = single.fontSize; }
    return true;
  }

  function pickEyedropperColor(p, toFill = false) {
    const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(p.x)));
    const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(p.y)));
    const data = context.getImageData(px, py, 1, 1).data;
    if (!data || data[3] === 0) { status('Clicked transparent area — pick a painted stroke or fill.'); return; }
    const hex = '#' + [data[0], data[1], data[2]].map(v => v.toString(16).padStart(2, '0')).join('');
    if (toFill) { fill = hex; $('fill').value = hex; filled = true; $('filled').checked = true; status(`Picked fill color ${hex}.`); }
    else { stroke = hex; $('stroke').value = hex; status(`Picked ink color ${hex}.`); }
    historyState();
  }

  function pointerDown(event) {
    if (disposed || busy) return;
    closeAllFlyouts();
    // Middle-click or Space+Drag canvas pan!
    if (event.button === 1 || (event.button === 0 && spacePanActive)) {
      event.preventDefault();
      const vp = $('viewport');
      panGesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, sl: vp.scrollLeft, st: vp.scrollTop };
      overlay.style.cursor = 'grabbing';
      try { overlay.setPointerCapture(event.pointerId); } catch {}
      return;
    }
    if (gesture || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    closeAllDetailsPopovers();
    overlay.focus({ preventScroll: true });
    let p = point(event);
    lastPointer = p;

    if (tool === 'eyedropper') { pickEyedropperColor(p, event.shiftKey); return; }

    if (tool === 'polyline') {
      if (!ensureEditableLayer()) return;
      ensureSnapIndex(new Set());
      const origin = polylineDraft?.points?.at(-1) || null;
      if (event.shiftKey && origin) {
        const dx = p.x - origin.x, dy = p.y - origin.y, ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), dist = Math.hypot(dx, dy);
        p = { x: origin.x + Math.cos(ang) * dist, y: origin.y + Math.sin(ang) * dist };
      } else {
        p = snappedPoint(p, event, { origin, angles: Boolean(origin && snapOptions.angles) });
      }
      const downClient = { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 };
      if (!polylineDraft) {
        polylineDraft = { points: [p], hover: p, closing: false, lastDownClient: downClient, lastPushedJitter: false };
      } else {
        const first = polylineDraft.points[0];
        if (polylineDraft.points.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) <= 10 / scale) {
          commitPolylineDraft({ close: true });
          return;
        }
        const prev = polylineDraft.points.at(-1);
        const clientDist = polylineDraft.lastDownClient
          ? Math.hypot(downClient.x - polylineDraft.lastDownClient.x, downClient.y - polylineDraft.lastDownClient.y)
          : Infinity;
        if (Math.hypot(p.x - prev.x, p.y - prev.y) > 1.5) {
          polylineDraft.points.push(p);
          polylineDraft.lastPushedJitter = clientDist <= 6;
        } else {
          polylineDraft.lastPushedJitter = false;
        }
        polylineDraft.lastDownClient = downClient;
        polylineDraft.hover = p;
      }
      schedulePaint();
      return;
    }

    if (['select', 'rect-select', 'lasso-select'].includes(tool)) {
      const currentItems = selectedItems();
      const direct = directGeometryHandles(currentItems);
      const directHit = direct?.handles.find(h => Math.hypot(h.x - p.x, h.y - p.y) < 10 / scale);
      if (directHit) {
        startTransformGesture(event, p, directHit.key, { directMode: direct.mode, vertexIndex: directHit.idx });
        historyState(); drawSelection();
        if (gesture) try { overlay.setPointerCapture(event.pointerId); } catch {}
        return;
      }

      // Arc angle handle hit
      if (currentItems.length === 1 && currentItems[0].type === 'arc') {
        const arcH = arcAngleHandles(currentItems[0]);
        if (arcH) {
          if (Math.hypot(arcH.startPt.x - p.x, arcH.startPt.y - p.y) < 10 / scale) {
            startTransformGesture(event, p, 'arcStart', { arcInfo: arcH });
            historyState(); drawSelection();
            if (gesture) try { overlay.setPointerCapture(event.pointerId); } catch {}
            return;
          }
          if (Math.hypot(arcH.endPt.x - p.x, arcH.endPt.y - p.y) < 10 / scale) {
            startTransformGesture(event, p, 'arcEnd', { arcInfo: arcH });
            historyState(); drawSelection();
            if (gesture) try { overlay.setPointerCapture(event.pointerId); } catch {}
            return;
          }
        }
      }

      const bounds = selectionBounds(currentItems), oriented = orientedSelection(currentItems);
      const handle = !direct && bounds && selectionHandles(bounds, oriented).find(h => Math.hypot(h.x - p.x, h.y - p.y) < 10 / scale);
      const hitPad = 8 / scale;
      const inBox = (b, pad = 0) => Boolean(b && p.x >= b.x - pad && p.x <= b.x + b.width + pad && p.y >= b.y - pad && p.y <= b.y + b.height + pad);
      const inSelection = pad => {
        if (oriented) {
          const local = rotatePoint(p, oriented.center, -oriented.angle);
          return local.x >= oriented.box.x - pad && local.x <= oriented.box.x + oriented.box.width + pad && local.y >= oriented.box.y - pad && local.y <= oriented.box.y + oriented.box.height + pad;
        }
        return inBox(bounds, pad) || inBox(selectionRegionBox, pad / 2);
      };
      if (handle) {
        startTransformGesture(event, p, handle.key);
      } else if (tool === 'select') {
        const item = orderedDrawingItems(project, { editable: true }).reverse().find(item => hitDrawingItem(measuredItem(item), p, 7 / scale));
        if (event.shiftKey && item) {
          const ids = drawingSelectionIds(project, [item.id]), next = new Set(selection);
          for (const id of ids) selection.has(id) ? next.delete(id) : next.add(id);
          selectIds(next, item.id); historyState(); drawSelection(); return;
        }
        if (item) {
          if (event.altKey && item.groupId) selectIds([item.id], item.id, { isolate: true });
          else if (!selection.has(item.id)) selectIds([item.id], item.id);
          startTransformGesture(event, p, null);
        } else if (!event.shiftKey && selection.size && !direct && inSelection(hitPad)) {
          startTransformGesture(event, p, null);
        } else {
          if (!event.shiftKey) selectIds([]);
          gesture = { kind: 'marquee', mode: 'rect', sliceStrokes: false, additive: event.shiftKey, pointerId: event.pointerId, inputRect: overlay.getBoundingClientRect(), clientStart: { x: event.clientX, y: event.clientY }, start: p, current: p, moved: false };
        }
      } else {
        const hitsSelected = selection.size && !event.shiftKey && (inSelection(hitPad) || currentItems.some(item => hitDrawingItem(measuredItem(item), p, hitPad)));
        if (hitsSelected) {
          startTransformGesture(event, p, null);
        } else {
          if (!event.shiftKey) selectIds([]);
          gesture = { kind: 'marquee', mode: tool === 'lasso-select' ? 'lasso' : 'rect', sliceStrokes: !event.altKey, additive: event.shiftKey, pointerId: event.pointerId, inputRect: overlay.getBoundingClientRect(), clientStart: { x: event.clientX, y: event.clientY }, start: p, current: p, points: [p], moved: false };
        }
      }
      historyState(); drawSelection();
    } else {
      if (!ensureEditableLayer()) return;
      ensureSnapIndex(new Set());
      if (!['pen', 'eraser', 'fill'].includes(tool)) p = snappedPoint(p, event, { angles: false });
      if (tool === 'text') {
        const item = textItem(p);
        snapGuides = []; snapHeld = null;
        if (item && commit({ ...project, activeLayerId, items: [...project.items, item] })) {
          selectIds([item.id]); tool = 'select'; textEditorOpen = false; historyState(); drawSelection();
        } else {
          drawSelection();
        }
        return;
      }
      if (tool === 'math') {
        mathEditorOpen = true;
        updateMathInspector();
        dockFloatingCard($('math-wrap'), p.y);
        mathDraft = { ...readMathDraft(), x: p.x, y: p.y, positioned: true, layerId: activeLayerId };
        draftRevision++;
        $('math-status').textContent = 'Position set. Press Ctrl+Enter or Apply.';
        snapGuides = []; snapHeld = null;
        if (mathDraft.latex.trim()) void applyMath();
        else $('math-latex').focus?.();
        drawSelection(); return;
      }
      if (tool === 'fill') { commit({ ...project, activeLayerId, items: [...project.items, newItem('fill', p)] }); return; }
      selectIds([]);
      const previewType = ['arrow', 'double-arrow', 'axes', 'coord-grid'].includes(tool) ? 'line' : tool;
      gesture = { kind: 'create', createTool: tool, pointerId: event.pointerId, inputRect: overlay.getBoundingClientRect(), clientStart: { x: event.clientX, y: event.clientY }, start: p, current: p, preview: newItem(previewType, p), moved: false };
      schedulePaint();
    }
    if (gesture) try { overlay.setPointerCapture(event.pointerId); } catch {}
  }

  function pointerMove(event) {
    if (panGesture && panGesture.pointerId === event.pointerId) {
      const vp = $('viewport');
      vp.scrollLeft = panGesture.sl - (event.clientX - panGesture.x);
      vp.scrollTop = panGesture.st - (event.clientY - panGesture.y);
      return;
    }
    const hoverPt = point(event);
    lastPointer = hoverPt;
    if (!gesture) {
      if (polylineDraft?.points?.length) {
        let p = hoverPt;
        const origin = polylineDraft.points.at(-1);
        if (event.shiftKey) {
          const dx = p.x - origin.x, dy = p.y - origin.y, ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), dist = Math.hypot(dx, dy);
          p = { x: origin.x + Math.cos(ang) * dist, y: origin.y + Math.sin(ang) * dist };
        } else {
          p = snappedPoint(p, event, { origin, angles: snapOptions.angles });
        }
        const first = polylineDraft.points[0];
        polylineDraft.closing = polylineDraft.points.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) <= 10 / scale;
        polylineDraft.hover = polylineDraft.closing ? { ...first } : p;
        const len = Math.hypot(p.x - origin.x, p.y - origin.y);
        const deg = -Math.atan2(p.y - origin.y, p.x - origin.x) * 180 / Math.PI;
        setHud(`L: ${Math.round(len)} · ${deg.toFixed(1)}°`);
        schedulePaint();
      } else {
        setHud(`x: ${Math.round(hoverPt.x)}, y: ${Math.round(hoverPt.y)}`);
      }
      return;
    }
    if (gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (!gesture.moved && event.clientX === gesture.clientStart?.x && event.clientY === gesture.clientStart?.y) return;
    let p = hoverPt, g = gesture;
    g.moved ||= Math.hypot(p.x - g.start.x, p.y - g.start.y) > 0.5;

    if (g.kind === 'marquee') {
      g.current = p;
      if (g.mode === 'lasso') { const last = g.points.at(-1); if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 1.5) g.points.push(p); }
      drawSelection(); return;
    }

    if (g.kind === 'create') {
      if (g.preview.points) {
        snapGuides = [];
        const samples = event.getCoalescedEvents?.() || [event];
        for (const sample of samples.length ? samples : [event]) {
          const next = point(sample), last = g.preview.points.at(-1);
          if (Math.hypot(next.x - last.x, next.y - last.y) >= 0.6 && g.preview.points.length < DRAWING_LIMITS.points) g.preview.points.push(next);
        }
      } else {
        const linearDrag = g.preview.type === 'line' || DRAWING_PHYSICS_SEGMENT_TYPES.includes(g.preview.type) || g.preview.type === 'curve';
        if (event.shiftKey) {
          snapGuides = [];
          const dx = p.x - g.start.x, dy = p.y - g.start.y;
          if (linearDrag && !['axes', 'coord-grid'].includes(g.createTool)) {
            const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), distance = Math.hypot(dx, dy);
            p = { x: g.start.x + Math.cos(angle) * distance, y: g.start.y + Math.sin(angle) * distance };
          } else {
            const size = Math.max(Math.abs(dx), Math.abs(dy));
            p = { x: g.start.x + Math.sign(dx || 1) * size, y: g.start.y + Math.sign(dy || 1) * size };
          }
        } else {
          p = snappedPoint(p, event, { origin: linearDrag ? g.start : null, angles: linearDrag && snapOptions.angles });
        }
        g.preview.x2 = p.x; g.preview.y2 = p.y;
        const dx = p.x - g.start.x, dy = p.y - g.start.y;
        if (linearDrag && !['axes', 'coord-grid'].includes(g.createTool)) {
          setHud(`L: ${Math.round(Math.hypot(dx, dy))} · ${(-Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1)}°`);
        } else {
          setHud(`${Math.round(Math.abs(dx))} × ${Math.round(Math.abs(dy))}`);
        }
      }
    } else {
      const b = g.bounds;
      let dx = p.x - g.start.x, dy = p.y - g.start.y, target;

      // Direct endpoint / Bezier control / Polyline vertex handle dragging!
      if (g.handle === 'ep1' || g.handle === 'ep2' || g.handle === 'ctrl' || g.handle?.startsWith?.('pt-')) {
        const orig = copyDrawingProject(g.original[0]);
        if (g.handle === 'ctrl' && orig.type === 'curve') {
          const c0 = curveControlPoints(orig);
          const sp = snappedPoint(p, event, { angles: false });
          orig.x1 = c0.p1.x; orig.y1 = c0.p1.y;
          orig.x2 = c0.p2.x; orig.y2 = c0.p2.y;
          orig.cx = Math.round(sp.x * 1000) / 1000;
          orig.cy = Math.round(sp.y * 1000) / 1000;
          setHud(`Ctrl: ${Math.round(sp.x)}, ${Math.round(sp.y)}`);
        } else if (g.handle === 'ep1' || g.handle === 'ep2') {
          if (orig.type === 'curve' && orig.cx === undefined) {
            const c0 = curveControlPoints(orig);
            orig.x1 = c0.p1.x; orig.y1 = c0.p1.y; orig.x2 = c0.p2.x; orig.y2 = c0.p2.y;
            orig.cx = Math.round(c0.ctrl.x * 1000) / 1000; orig.cy = Math.round(c0.ctrl.y * 1000) / 1000;
          }
          const anchor = g.handle === 'ep1' ? { x: orig.x2, y: orig.y2 } : { x: orig.x1, y: orig.y1 };
          let sp = p;
          if (event.shiftKey) {
            snapGuides = [];
            const adx = p.x - anchor.x, ady = p.y - anchor.y, ang = Math.round(Math.atan2(ady, adx) / (Math.PI / 4)) * (Math.PI / 4), dist = Math.hypot(adx, ady);
            sp = { x: anchor.x + Math.cos(ang) * dist, y: anchor.y + Math.sin(ang) * dist };
          } else {
            sp = snappedPoint(p, event, { origin: anchor, angles: snapOptions.angles });
          }
          if (g.handle === 'ep1') { orig.x1 = sp.x; orig.y1 = sp.y; }
          else { orig.x2 = sp.x; orig.y2 = sp.y; }
          setHud(`L: ${Math.round(Math.hypot(orig.x2 - orig.x1, orig.y2 - orig.y1))} · ${(-Math.atan2(orig.y2 - orig.y1, orig.x2 - orig.x1) * 180 / Math.PI).toFixed(1)}°`);
        } else if (g.handle.startsWith('pt-') && orig.type === 'polyline') {
          const sp = snappedPoint(p, event, { angles: false });
          orig.points[g.vertexIndex] = { x: sp.x, y: sp.y };
          setHud(`V${g.vertexIndex + 1}: ${Math.round(sp.x)}, ${Math.round(sp.y)}`);
        }
        g.preview = [orig];
        schedulePaint();
        return;
      }

      // Direct Arc start/end angle handles!
      if (g.handle === 'arcStart' || g.handle === 'arcEnd') {
        const orig = copyDrawingProject(g.original[0]);
        const info = g.arcInfo;
        let deg = Math.atan2((p.y - info.cy) / Math.max(1, info.ry), (p.x - info.cx) / Math.max(1, info.rx)) * 180 / Math.PI;
        if (event.shiftKey || (snapEnabled && snapOptions.angles && !event.altKey)) deg = Math.round(deg / 15) * 15;
        const endOrig = info.startDeg + info.sweepDeg;
        if (g.handle === 'arcStart') {
          let newSweep = endOrig - deg;
          while (newSweep > 360) newSweep -= 360;
          while (newSweep < -360) newSweep += 360;
          if (Math.abs(newSweep) < 5) newSweep = Math.sign(info.sweepDeg || 1) * 5;
          orig.startAngle = Math.round(deg * 100) / 100;
          orig.sweepAngle = Math.round(newSweep * 100) / 100;
        } else {
          let newSweep = deg - info.startDeg;
          while (newSweep > 360) newSweep -= 360;
          while (newSweep < -360) newSweep += 360;
          if (Math.abs(newSweep) < 5) newSweep = Math.sign(info.sweepDeg || 1) * 5;
          orig.startAngle = Math.round(info.startDeg * 100) / 100;
          orig.sweepAngle = Math.round(newSweep * 100) / 100;
        }
        setHud(`Arc θ: ${Math.abs(orig.sweepAngle).toFixed(1)}°`);
        g.preview = [orig];
        schedulePaint();
        return;
      }

      if (g.handle === 'rotate') {
        let delta = Math.atan2(p.y - g.center.y, p.x - g.center.x) * 180 / Math.PI - g.startAngle;
        if (event.shiftKey || (snapEnabled && snapOptions.angles && !event.altKey)) delta = Math.round(delta / 15) * 15;
        g.rotateDelta = delta;
        g.preview = g.original.map(item => rotateDrawingItem(item, delta, g.center));
        const liveAngle = g.preview.length === 1 && hasRotationProp(g.preview[0]) ? Math.round(Number(g.preview[0].rotation) || 0) : Math.round(normalizeDegrees(selectionAngle + delta));
        $('rotation-angle').value = String(liveAngle);
        setHud(`Rotate: ${liveAngle}°`);
        schedulePaint(); return;
      }

      if (!g.handle) {
        if (!snapIndex) ensureSnapIndex(selection, { resetHeld: false });
        const snapped = snapDrawingTranslation(b, { x: dx, y: dy }, snapIndex, snapping(event, { held: g.snapHeld }));
        g.snapHeld = snapped.held; dx = snapped.delta.x; dy = snapped.delta.y; snapGuides = snapped.guides;
        target = { ...b, x: b.x + dx, y: b.y + dy };
        g.preview = g.original.map(item => transformDrawingItem(item, b, target));
        setHud(`Δx: ${Math.round(dx)}, Δy: ${Math.round(dy)}`);
      } else if (g.oriented) {
        snapGuides = [];
        const lb = g.oriented.box, angle = g.oriented.angle, localDelta = rotateVector(dx, dy, -angle);
        const west = g.handle.includes('w'), east = g.handle.includes('e'), north = g.handle.includes('n'), south = g.handle.includes('s');
        const horizOnly = (west || east) && !(north || south);
        const vertOnly = (north || south) && !(west || east);
        const uniform = event.shiftKey || g.original[0].type === 'math' || g.original[0].type === 'text';
        let width = west || east ? Math.max(3, lb.width + (west ? -localDelta.x : localDelta.x)) : lb.width;
        let height = north || south ? Math.max(3, lb.height + (north ? -localDelta.y : localDelta.y)) : lb.height;
        if (uniform) {
          const ratio = lb.width / Math.max(1, lb.height);
          if (horizOnly) { height = Math.max(1, width / ratio); width = height * ratio; }
          else if (vertOnly) { width = Math.max(1, height * ratio); height = width * ratio; }
          else if (width / height > ratio) height = width / ratio;
          else width = height * ratio;
        }
        if (g.original[0].type === 'math' && g.original[0].fontSize) {
          const minScale = 8 / g.original[0].fontSize, maxScale = 240 / g.original[0].fontSize;
          const clamped = Math.max(minScale, Math.min(maxScale, width / Math.max(1, lb.width)));
          width = lb.width * clamped; height = lb.height * clamped;
        }
        const anchorLocalOld = { x: west ? lb.x + lb.width : east ? lb.x : lb.x + lb.width / 2, y: north ? lb.y + lb.height : south ? lb.y : lb.y + lb.height / 2 };
        const anchorWorld = rotatePoint(anchorLocalOld, g.oriented.center, angle);
        const anchorOffsetNew = rotateVector(west ? width / 2 : east ? -width / 2 : 0, north ? height / 2 : south ? -height / 2 : 0, angle);
        const newCenter = { x: anchorWorld.x - anchorOffsetNew.x, y: anchorWorld.y - anchorOffsetNew.y };
        target = { x: newCenter.x - width / 2, y: newCenter.y - height / 2, width, height };
        g.preview = [transformDrawingItem(g.original[0], lb, target)];
        setHud(`${Math.round(width)} × ${Math.round(height)}`);
      } else {
        const uniform = event.shiftKey || g.original.some(item => item.type === 'math' || item.type === 'text' || item.rotation);
        if (!uniform) p = snappedPoint(p, event, { angles: false }); else snapGuides = [];
        dx = p.x - g.start.x; dy = p.y - g.start.y;
        const west = g.handle.includes('w'), east = g.handle.includes('e'), north = g.handle.includes('n'), south = g.handle.includes('s');
        const horizOnly = (west || east) && !(north || south);
        const vertOnly = (north || south) && !(west || east);
        let width = west || east ? Math.max(3, b.width + (west ? -dx : dx)) : b.width;
        let height = north || south ? Math.max(3, b.height + (north ? -dy : dy)) : b.height;
        if (uniform) {
          const ratio = b.width / Math.max(1, b.height);
          if (horizOnly) { height = Math.max(1, width / ratio); width = height * ratio; }
          else if (vertOnly) { width = Math.max(1, height * ratio); height = width * ratio; }
          else if (width / height > ratio) height = width / ratio;
          else width = height * ratio;
        }
        if (g.original.length === 1 && g.original[0].type === 'math' && g.original[0].fontSize) {
          const minScale = 8 / g.original[0].fontSize, maxScale = 240 / g.original[0].fontSize;
          const clamped = Math.max(minScale, Math.min(maxScale, width / Math.max(1, b.width)));
          width = b.width * clamped; height = b.height * clamped;
        }
        target = {
          x: west ? b.x + b.width - width : east ? b.x : b.x + (b.width - width) / 2,
          y: north ? b.y + b.height - height : south ? b.y : b.y + (b.height - height) / 2,
          width,
          height,
        };
        g.preview = g.original.map(item => transformDrawingItem(item, b, target));
        setHud(`${Math.round(width)} × ${Math.round(height)}`);
      }
    }
    schedulePaint();
  }

  function finishGesture(cancel = false) {
    finalizeLiveStyle({ cancel: cancel || busy });
    if (panGesture) {
      try { overlay.releasePointerCapture(panGesture.pointerId); } catch {}
      panGesture = null;
      overlay.style.cursor = restOverlayCursor();
    }
    if (!gesture) return;
    const g = gesture; gesture = null; snapGuides = []; snapHeld = null;
    try { overlay.releasePointerCapture(g.pointerId); } catch {}
    if (cancel || busy || disposed) { paint(); return; }
    if (g.kind === 'marquee') {
      if (g.moved) {
        const rect = g.mode === 'lasso' && g.points?.length >= 3
          ? (() => { let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity; for (const pt of g.points) { minX = Math.min(minX, pt.x); minY = Math.min(minY, pt.y); maxX = Math.max(maxX, pt.x); maxY = Math.max(maxY, pt.y); } return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }; })()
          : { x: Math.min(g.start.x, g.current.x), y: Math.min(g.start.y, g.current.y), width: Math.abs(g.current.x - g.start.x), height: Math.abs(g.current.y - g.start.y) };
        if (g.mode === 'rect' && rect.width < 3 && rect.height < 3) { historyState(); paint(); return; }
        if (g.mode === 'lasso' && g.points.length < 3) { historyState(); paint(); return; }
        const res = selectOrSliceDrawingItems(project, { mode: g.mode, rect, polygon: g.points, sliceStrokes: g.sliceStrokes, idFactory: () => makeId() });
        const mergedIds = g.additive ? new Set([...selection, ...res.selectedIds]) : new Set(res.selectedIds);
        if (res.changed) {
          if (commit(res.project, { message: `Cut and selected ${mergedIds.size} region piece${mergedIds.size === 1 ? '' : 's'}.` })) {
            selectIds(mergedIds, null, { isolate: true, regionBox: rect }); historyState(); paint();
          }
        } else {
          selectIds(mergedIds, null, { isolate: g.sliceStrokes, regionBox: mergedIds.size ? rect : null });
          historyState(); paint();
          status(mergedIds.size ? `${mergedIds.size} object${mergedIds.size === 1 ? '' : 's'} selected.` : 'No drawing objects inside selection area.');
        }
      } else { historyState(); paint(); }
      return;
    }
    if (g.kind === 'create') {
      if (g.preview.points || g.moved) commit({ ...project, activeLayerId, items: [...project.items, ...createdItems(g)] });
      else if (g.createTool === 'point-dot') {
        const r = Math.max(4.5, thickness * 2);
        commit({ ...project, activeLayerId, items: [...project.items, { ...g.preview, x1: g.start.x - r, y1: g.start.y - r, x2: g.start.x + r, y2: g.start.y + r }] });
      } else paint();
    } else if (g.moved) {
      const replacements = new Map(g.preview.map(item => [item.id, item]));
      if (commit({ ...project, activeLayerId, items: project.items.map(item => replacements.get(item.id) || item) })) {
        const single = selection.size === 1 ? selectedItem() : null;
        if (g.handle === 'rotate') {
          selectionAngle = hasRotationProp(single) ? Math.round(Number(single.rotation) || 0) : Math.round(normalizeDegrees(selectionAngle + (g.rotateDelta || 0)));
          $('rotation-angle').value = String(selectionAngle);
        }
        if (single?.type === 'math') syncMathDraftNonFormProps(single);
        selectionRegionBox = selectionBounds(selectedItems());
      }
    } else { historyState(); paint(); }
  }

  function changeHistory(from, to) {
    finishGesture();
    if (!from.length || busy) return;
    const current = project, next = from.at(-1);
    project = copyDrawingProject(next);
    if (!notify()) { project = current; return; }
    from.pop(); to.push(current); activeLayerId = project.activeLayerId; generation++;
    selectIds([]); inspectedId = null; mathDraft = null; snapIndex = null; syncMath(); historyState(); paint(); status('');
  }

  function deleteSelected() {
    if (!selection.size || busy || disposed) return;
    const ids = new Set(selection);
    if (commit({ ...project, items: project.items.filter(item => !ids.has(item.id)) })) { selectIds([]); historyState(); }
  }

  function cloneSelectionItems(originals, dx = 16, dy = 16) {
    const groupMap = new Map(), newIds = [];
    const cloned = originals.map(item => {
      const copy = copyDrawingProject(item);
      copy.id = makeId();
      if (copy.groupId) {
        if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, makeId('grp'));
        copy.groupId = originals.length > 1 ? groupMap.get(copy.groupId) : undefined;
        if (!copy.groupId) delete copy.groupId;
      }
      const b = drawingBounds(measuredItem(copy));
      const shifted = b ? transformDrawingItem(copy, b, { ...b, x: b.x + dx, y: b.y + dy }) : copy;
      newIds.push(shifted.id);
      return shifted;
    });
    return { cloned, newIds };
  }

  function duplicateSelected() {
    if (!selection.size || busy) return;
    const { cloned, newIds } = cloneSelectionItems(selectedItems(), 16, 16);
    if (commit({ ...project, items: [...project.items, ...cloned] }, { message: `Duplicated ${cloned.length} object${cloned.length === 1 ? '' : 's'}.` })) {
      selectIds(newIds, newIds[0], { isolate: true }); historyState(); paint();
    }
  }

  const clipboardItems = () => (sharedClipboard?.items?.length && sharedClipboard.token === getVaultToken()) ? sharedClipboard.items : null;

  function copySelectedToClipboard() {
    if (!selection.size || busy) return;
    const items = copyDrawingProject(selectedItems());
    sharedClipboard = { token: getVaultToken(), items };
    try { win.navigator?.clipboard?.writeText?.('')?.catch?.(() => {}); } catch {}
    status(`Copied ${items.length} object${items.length === 1 ? '' : 's'}. Press Ctrl+V to paste.`);
  }

  function pasteFromInternalClipboard() {
    const items = clipboardItems();
    if (!items?.length || busy || disposed || !ensureEditableLayer()) return false;
    finishPolylineDraftBeforeSwitch();
    const withLayer = items.map(item => ({ ...copyDrawingProject(item), layerId: activeLayerId }));
    const { cloned, newIds } = cloneSelectionItems(withLayer, 18, 18);
    if (commit({ ...project, activeLayerId, items: [...project.items, ...cloned] }, { message: `Pasted ${cloned.length} object${cloned.length === 1 ? '' : 's'}.` })) {
      tool = 'select';
      selectIds(newIds, newIds[0], { isolate: true }); historyState(); paint();
      return true;
    }
    return false;
  }

  // Z-Order reordering strictly within each visible, unlocked layer
  function reorderZ(direction) {
    if (!selection.size || busy) return;
    const items = project.items.slice();
    const selSet = new Set(selection);
    const layerMeta = new Map((project.layers || []).map(layer => [layer.id, layer]));
    const byLayer = new Map();
    for (let i = 0; i < items.length; i++) {
      const lid = items[i].layerId || 'layer-1';
      let indices = byLayer.get(lid);
      if (!indices) { indices = []; byLayer.set(lid, indices); }
      indices.push(i);
    }
    let changed = false;
    for (const [lid, indices] of byLayer) {
      const layer = layerMeta.get(lid);
      if (layer && (!layer.visible || layer.locked)) continue;
      if (!indices.some(idx => selSet.has(items[idx].id))) continue;
      const layerItems = indices.map(idx => items[idx]);
      let nextLayer = layerItems;
      if (direction === 'front') {
        nextLayer = [...layerItems.filter(i => !selSet.has(i.id)), ...layerItems.filter(i => selSet.has(i.id))];
      } else if (direction === 'back') {
        nextLayer = [...layerItems.filter(i => selSet.has(i.id)), ...layerItems.filter(i => !selSet.has(i.id))];
      } else if (direction === 'up') {
        nextLayer = layerItems.slice();
        for (let i = nextLayer.length - 2; i >= 0; i--) {
          if (selSet.has(nextLayer[i].id) && !selSet.has(nextLayer[i + 1].id)) {
            [nextLayer[i], nextLayer[i + 1]] = [nextLayer[i + 1], nextLayer[i]];
          }
        }
      } else if (direction === 'down') {
        nextLayer = layerItems.slice();
        for (let i = 1; i < nextLayer.length; i++) {
          if (selSet.has(nextLayer[i].id) && !selSet.has(nextLayer[i - 1].id)) {
            [nextLayer[i], nextLayer[i - 1]] = [nextLayer[i - 1], nextLayer[i]];
          }
        }
      }
      for (let k = 0; k < indices.length; k++) {
        if (items[indices[k]] !== nextLayer[k]) {
          items[indices[k]] = nextLayer[k];
          changed = true;
        }
      }
    }
    if (!changed) return;
    const message = direction === 'front' ? 'Brought to front.' : direction === 'back' ? 'Sent to back.' : direction === 'up' ? 'Brought forward.' : 'Sent backward.';
    commit({ ...project, items }, { message });
  }

  // Partition selection into rigid alignment/distribution units (each groupId moves rigidly as 1 unit)
  function alignmentUnits(items) {
    const units = [], byGroup = new Map();
    for (const item of items) {
      if (item.groupId) {
        let unit = byGroup.get(item.groupId);
        if (!unit) { unit = { items: [] }; byGroup.set(item.groupId, unit); units.push(unit); }
        unit.items.push(item);
      } else {
        units.push({ items: [item] });
      }
    }
    return units.map(unit => ({ items: unit.items, b: selectionBounds(unit.items) })).filter(unit => unit.b);
  }

  // Align & Distribute (works on 2+ units, or aligns 1 item / 1 intact group to canvas!)
  function alignSelection(mode) {
    if (!selection.size || busy || disposed) return;
    const items = selectedItems();
    const units = alignmentUnits(items);
    if (!units.length) return;
    const ref = units.length >= 2 ? selectionBounds(items) : { x: 0, y: 0, width: project.width, height: project.height };
    if (!ref) return;
    const nextMap = new Map();
    for (const unit of units) {
      const b = unit.b;
      let dx = 0, dy = 0;
      if (mode === 'left') dx = ref.x - b.x;
      else if (mode === 'right') dx = (ref.x + ref.width) - (b.x + b.width);
      else if (mode === 'center-x') dx = (ref.x + ref.width / 2) - (b.x + b.width / 2);
      else if (mode === 'top') dy = ref.y - b.y;
      else if (mode === 'bottom') dy = (ref.y + ref.height) - (b.y + b.height);
      else if (mode === 'center-y') dy = (ref.y + ref.height / 2) - (b.y + b.height / 2);
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        for (const item of unit.items) {
          const ib = drawingBounds(measuredItem(item));
          if (ib) nextMap.set(item.id, transformDrawingItem(item, ib, { ...ib, x: ib.x + dx, y: ib.y + dy }));
        }
      }
    }
    if (nextMap.size && commit({ ...project, items: project.items.map(i => nextMap.get(i.id) || i) }, { message: `Aligned ${items.length} object${items.length === 1 ? '' : 's'}.` })) {
      const single = selection.size === 1 ? selectedItem() : null;
      if (single?.type === 'math') syncMathDraftNonFormProps(single);
    }
  }

  function distributeSelection(axis) {
    const items = selectedItems();
    if (items.length < 3 || busy || disposed) return;
    const rows = alignmentUnits(items);
    if (rows.length < 3) return;
    const horiz = axis === 'h';
    rows.sort((a, b) => horiz ? (a.b.x + a.b.width / 2) - (b.b.x + b.b.width / 2) : (a.b.y + a.b.height / 2) - (b.b.y + b.b.height / 2));
    const first = rows[0], last = rows.at(-1);
    const firstC = horiz ? first.b.x + first.b.width / 2 : first.b.y + first.b.height / 2;
    const lastC = horiz ? last.b.x + last.b.width / 2 : last.b.y + last.b.height / 2;
    const step = (lastC - firstC) / (rows.length - 1);
    const nextMap = new Map();
    for (let i = 1; i < rows.length - 1; i++) {
      const r = rows[i], cur = horiz ? r.b.x + r.b.width / 2 : r.b.y + r.b.height / 2;
      const delta = (firstC + step * i) - cur;
      if (Math.abs(delta) > 0.01) {
        for (const item of r.items) {
          const ib = drawingBounds(measuredItem(item));
          if (ib) nextMap.set(item.id, transformDrawingItem(item, ib, horiz ? { ...ib, x: ib.x + delta } : { ...ib, y: ib.y + delta }));
        }
      }
    }
    if (nextMap.size) commit({ ...project, items: project.items.map(i => nextMap.get(i.id) || i) }, { message: `Distributed ${rows.length} objects.` });
  }

  function insertTemplate(templateId) {
    if (busy || disposed) return;
    const tpl = DRAWING_TEMPLATES.find(t => t.id === templateId);
    if (!tpl || !ensureEditableLayer()) return;
    finishPolylineDraftBeforeSwitch();
    const gid = makeId('tpl-grp');
    const built = tpl.build({
      cx: Math.round(project.width / 2),
      cy: Math.round(project.height / 2),
      layerId: activeLayerId,
      idFactory: p => makeId(p),
      useMath: Boolean(mathRenderer),
    }).map(item => ({ ...item, groupId: gid }));
    if (commit({ ...project, activeLayerId, items: [...project.items, ...built] }, { message: `Inserted "${tpl.label}" template (ungroup to edit individual pieces).` })) {
      tool = 'select';
      selectIds(built.map(i => i.id), built[0]?.id);
      historyState(); paint();
    }
  }

  function rotateSelectedBy(deltaDegrees) {
    if (!selection.size || busy || !Number.isFinite(deltaDegrees) || Math.abs(deltaDegrees) < 1e-4) return;
    const items = selectedItems(), b = selectionBounds(items); if (!b) return;
    const oriented = orientedSelection(items), center = oriented ? oriented.center : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const nextAngle = Math.round(normalizeDegrees(selectionAngle + deltaDegrees));
    if (commit({ ...project, items: project.items.map(item => selection.has(item.id) ? rotateDrawingItem(measuredItem(item), deltaDegrees, center) : item) })) {
      const single = selection.size === 1 ? selectedItem() : null;
      selectionAngle = hasRotationProp(single) ? Math.round(Number(single.rotation) || 0) : nextAngle;
      $('rotation-angle').value = String(selectionAngle);
      if (single?.type === 'math') syncMathDraftNonFormProps(single);
    }
  }

  function flipSelected(axis) {
    if (!selection.size || busy) return;
    const items = selectedItems(), b = selectionBounds(items); if (!b) return;
    if (commit({ ...project, items: project.items.map(item => selection.has(item.id) ? flipDrawingItem(measuredItem(item), axis, b) : item) })) {
      const single = selection.size === 1 ? selectedItem() : null;
      if (hasRotationProp(single)) { selectionAngle = Math.round(Number(single.rotation) || 0); $('rotation-angle').value = String(selectionAngle); }
      if (single?.type === 'math') syncMathDraftNonFormProps(single);
    }
  }

  function finalizeLiveStyle({ cancel = false } = {}) {
    if (!liveStyleBase) return false;
    const entry = liveStyleBase;
    liveStyleBase = null;
    if (entry.kind === 'layer') {
      const matches = entry.drawingId === drawingId && entry.layerId === activeLayerId;
      if (cancel || !matches) {
        if (entry.drawingId === drawingId) {
          project = entry.project;
          syncLayerOpacityControls();
          paint();
        }
        return false;
      }
      if (JSON.stringify(project.layers) === JSON.stringify(entry.project.layers)) {
        project = entry.project;
        syncLayerOpacityControls();
        paint();
        return false;
      }
      const next = project;
      project = entry.project;
      return commit(next);
    }
    const matches = entry.drawingId === drawingId && entry.selectionKey === selectionKey;
    if (cancel || !matches) {
      if (entry.drawingId === drawingId) {
        project = entry.project;
        paint();
      }
      return false;
    }
    const changed = project.items.length !== entry.project.items.length ||
      project.items.some((item, idx) => JSON.stringify(item) !== JSON.stringify(entry.project.items[idx]));
    if (!changed) {
      project = entry.project;
      paint();
      return false;
    }
    const next = project;
    project = entry.project;
    const committed = commit(next);
    if (committed && selection.size === 1 && selectedItem()?.type === 'math') syncMathDraftNonFormProps(selectedItem());
    return committed;
  }

  function mergeItemPatch(item, patch) {
    if (!patch || typeof patch !== 'object') return item;
    const merged = { ...item, ...patch };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete merged[k];
    }
    return merged;
  }

  function previewSelectedStyle(update) {
    if (!selection.size || busy) return;
    if (liveStyleBase && (liveStyleBase.drawingId !== drawingId || liveStyleBase.kind !== 'items' || liveStyleBase.selectionKey !== selectionKey)) {
      finalizeLiveStyle({ cancel: liveStyleBase.drawingId !== drawingId });
    }
    if (!liveStyleBase) liveStyleBase = { kind: 'items', project: copyDrawingProject(project), drawingId, selectionKey };
    project = { ...project, items: liveStyleBase.project.items.map(item => selection.has(item.id) ? mergeItemPatch(item, typeof update === 'function' ? update(item) : update) : item) };
    schedulePaint();
  }

  function commitLiveStyle(update) {
    if (busy || disposed) return;
    if (liveStyleBase) {
      const entry = liveStyleBase;
      liveStyleBase = null;
      if (entry.drawingId === drawingId && entry.kind === 'items' && entry.selectionKey === selectionKey) {
        project = entry.project;
      }
    }
    updateSelected(update);
  }

  function previewLayerOpacity(nextAlpha) {
    if (busy || disposed) return;
    if (liveStyleBase && (liveStyleBase.drawingId !== drawingId || liveStyleBase.kind !== 'layer' || liveStyleBase.layerId !== activeLayerId)) {
      finalizeLiveStyle({ cancel: liveStyleBase.drawingId !== drawingId });
    }
    if (!liveStyleBase) liveStyleBase = { kind: 'layer', project: copyDrawingProject(project), drawingId, layerId: activeLayerId };
    try {
      project = updateDrawingLayer(liveStyleBase.project, activeLayerId, { opacity: nextAlpha });
    } catch (error) { fail(error); return; }
    syncLayerOpacityControls(nextAlpha);
    schedulePaint();
  }

  function commitLayerOpacity(nextAlpha) {
    if (busy || disposed) return;
    if (liveStyleBase) {
      const entry = liveStyleBase;
      liveStyleBase = null;
      if (entry.drawingId === drawingId && entry.kind === 'layer' && entry.layerId === activeLayerId) {
        project = entry.project;
      }
    }
    const current = activeLayer();
    if (!current) return;
    let next;
    try {
      next = updateDrawingLayer({ ...project, activeLayerId }, activeLayerId, { opacity: nextAlpha });
    } catch (error) { fail(error); return; }
    if (JSON.stringify(next.layers) === JSON.stringify(project.layers)) {
      syncLayerOpacityControls(current.opacity ?? 1);
      paint();
      return;
    }
    commit(next);
  }

  function updateSelected(update) {
    if (!selection.size || busy || disposed) return;
    const nextItems = project.items.map(item => selection.has(item.id) ? mergeItemPatch(item, typeof update === 'function' ? update(item) : update) : item);
    const changed = nextItems.some((item, idx) => JSON.stringify(item) !== JSON.stringify(project.items[idx]));
    if (!changed) { paint(); return; }
    const result = commit({ ...project, items: nextItems });
    if (result && selection.size === 1 && selectedItem()?.type === 'math') syncMathDraftNonFormProps(selectedItem());
  }

  function editLayer(action, message = '', { finishPolyline = false } = {}) {
    if (busy || disposed) return;
    finishGesture();
    if (finishPolyline && polylineDraft) finishPolylineDraftBeforeSwitch();
    try {
      const next = action({ ...project, activeLayerId });
      if (commit(next, { message, preserveNextLayer: true })) {
        activeLayerId = next.activeLayerId;
        const single = selection.size === 1 ? selectedItem() : null;
        if (single?.type === 'math') syncMathDraftNonFormProps(single);
        else if (mathDraft && mathDraft.layerId && !project.layers.some(layer => layer.id === mathDraft.layerId)) {
          mathDraft.layerId = activeLayerId;
        }
        historyState();
      }
    } catch (error) { fail(error); }
  }

  function readMathDraft() {
    return {
      ...mathDraft,
      latex: $('math-latex').value,
      fontSize: Math.max(8, Math.min(240, Number($('math-size').value) || 20)),
      color: $('math-color').value,
      align: $('math-align').value,
      anchor: $('math-anchor').value,
    };
  }

  function showMathPreview(result, draft) {
    const wrap = $('math-preview'); wrap.replaceChildren();
    const previewURL = result.artifact?.displayURL || result.artifact?.url;
    if (previewURL) {
      const image = doc.createElement('img'); image.src = previewURL; image.alt = 'Math label preview';
      image.style.width = `${result.width}px`; image.style.height = `${result.height}px`;
      wrap.append(image); return;
    }
    const image = doc.createElement('canvas'), ctx = image.getContext('2d');
    if (!ctx) return;
    const width = Math.max(1, Math.ceil(result.width)), height = Math.max(1, Math.ceil(result.height));
    image.width = width; image.height = height;
    if (result.artifact?.image) ctx.drawImage(result.artifact.image, 0, 0, width, height);
    else if (result.artifact?.dataURL || result.artifact?.src) {
      const img = doc.createElement('img'); img.src = result.artifact.dataURL || result.artifact.src; img.alt = 'Math label preview'; wrap.append(img); return;
    } else {
      image.width = 220; image.height = 32; ctx.fillStyle = draft.color; ctx.font = '14px serif'; ctx.fillText(draft.latex, 4, 21);
    }
    wrap.append(image);
  }

  async function previewMath() {
    if (disposed || busy || !mathRenderer) return;
    const draft = readMathDraft(), revision = draftRevision, atGeneration = generation, vaultToken = getVaultToken();
    try {
      $('math-status').textContent = 'Rendering preview…';
      const result = await mathRenderer.preview(draft, { drawingId });
      if (disposed || generation !== atGeneration || revision !== draftRevision || getVaultToken() !== vaultToken) return;
      showMathPreview(result, draft);
      $('math-status').textContent = 'Preview ready · Ctrl+Enter to apply.';
    } catch (error) {
      if (!disposed && generation === atGeneration && revision === draftRevision && getVaultToken() === vaultToken) {
        $('math-status').textContent = error?.message || String(error);
      }
    }
  }

  async function applyMath() {
    if (disposed || busy || !mathRenderer) return;
    finishGesture();
    const draft = readMathDraft(), item = selection.size === 1 && selectedItem()?.type === 'math' ? selectedItem() : null;
    if (!draft.latex.trim()) { status('Enter a LaTeX formula first.'); $('math-latex').focus?.(); return; }
    if (!item && !draft.positioned) { status('Click the canvas to position the new label.'); return; }
    if (!item && !ensureEditableLayer()) return;
    const atGeneration = generation, revision = draftRevision, targetId = item?.id, vaultToken = getVaultToken();
    busy = true; historyState();
    try {
      $('math-status').textContent = 'Rendering label…';
      const result = await mathRenderer.preview(draft, { drawingId });
      if (disposed || generation !== atGeneration || draftRevision !== revision || getVaultToken() !== vaultToken) return;
      const next = { ...draft, ...(item ? { id: item.id, layerId: item.layerId } : {}), width: result.width, height: result.height, baseline: result.baseline };
      delete next.positioned;
      if (commit({ ...project, activeLayerId, items: item ? project.items.map(row => row.id === targetId ? next : row) : [...project.items, next] }, { message: 'Math label saved.', allowBusy: true })) {
        const keepPlacing = !item && Boolean($('math-keep')?.checked);
        if (keepPlacing) {
          selectIds([]);
          tool = 'math';
          mathEditorOpen = true;
          inspectedId = null;
          mathDraft = null;
          updateMathInspector(true);
          $('math-status').textContent = 'Saved! Click next position on canvas for another label.';
          $('math-latex').focus?.();
        } else {
          selectIds([next.id], next.id, { isolate: Boolean(next.groupId) });
          tool = 'select';
          mathEditorOpen = false;
          inspectedId = null;
          mathDraft = null;
          updateMathInspector(true);
        }
      } else {
        $('math-status').textContent = 'The label could not be saved. Your draft is preserved.';
      }
    } catch (error) {
      if (!disposed && generation === atGeneration && getVaultToken() === vaultToken) {
        $('math-status').textContent = error?.message || String(error);
        fail(error);
      }
    } finally {
      busy = false;
      if (!disposed) { historyState(); paint(); }
    }
  }

  async function linkMathNote() {
    if (busy || disposed || typeof chooseNote !== 'function') return;
    const revision = draftRevision, atGeneration = generation, vaultToken = getVaultToken();
    const isCurrent = () => !disposed && generation === atGeneration && revision === draftRevision && getVaultToken() === vaultToken;
    try {
      const note = await chooseNote({ item: readMathDraft(), isCurrent });
      if (!note || !isCurrent()) return;
      mathDraft = { ...readMathDraft(), noteId: note.noteId || note.id, noteTitle: note.noteTitle || note.title || '' };
      draftRevision++; updateMathInspector();
      $('math-status').textContent = 'Link selected. Apply to save it with the label.';
    } catch (error) { if (!disposed) fail(error); }
  }

  async function openMathNote() {
    const item = selection.size === 1 && selectedItem()?.type === 'math' ? selectedItem() : null;
    const editorActive = (tool === 'math' || (Boolean(item) && mathEditorOpen)) && Boolean(mathDraft);
    const id = editorActive ? mathDraft.noteId : item?.noteId;
    if (!id || typeof openNote !== 'function' || busy) return;
    try {
      const result = await openNote(id);
      if (result === false && !disposed) status('The linked note is unavailable. The formula and link are preserved.');
    } catch (error) { if (!disposed) fail(error); }
  }

  function setZoom(value, { silent = false } = {}) {
    if (value === 'fit') zoom = 'fit';
    else {
      value = Number(value);
      if (value > 10) value /= 100;
      if (!Number.isFinite(value)) return;
      zoom = Math.max(0.1, Math.min(4, Math.round(value * 100) / 100));
    }
    const key = String(zoom);
    syncSelectValue($('zoom'), key, zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`);
    layout();
    if (!silent) onZoomChange?.(zoom, scale);
  }

  function artifactPainter(artifacts) {
    return (ctx, item) => {
      const artifact = artifacts?.get(item.id);
      if (!artifact?.image) return false;
      const b = mathLabelBounds(item, artifact);
      ctx.drawImage(artifact.image, b.x, b.y, b.width, b.height);
      return true;
    };
  }

  function readyArtifacts(snapshot) {
    const artifacts = new Map();
    for (const item of orderedDrawingItems(snapshot).filter(item => item.type === 'math')) {
      const state = mathRenderer?.state?.(item);
      if (state?.status !== 'ready' || !state.artifact?.image) throw new Error('Wait for every visible math label to render successfully before exporting.');
      artifacts.set(item.id, state.artifact);
    }
    return artifacts;
  }

  function exportImage({ crop = $('crop').checked, dpi: requestedDpi = dpi, snapshot = null, artifacts = null } = {}) {
    finishGesture();
    if (!snapshot) snapshot = copyDrawingProject(project);
    if (!artifacts) artifacts = readyArtifacts(snapshot);
    paint();
    const effectiveDpi = drawingDPI(requestedDpi, snapshot.dpi ?? dpi);
    const output = doc.createElement('canvas'), outputContext = output.getContext('2d', { willReadFrequently: true });
    if (!outputContext) throw new Error('Drawing requires a canvas-capable browser.');
    try {
      const meta = {};
      const mathBounds = item => {
        if (item?.type !== 'math') return null;
        const artifact = artifacts?.get(item.id);
        return artifact ? mathLabelBounds(item, artifact) : null;
      };
      renderDrawingExport(outputContext, snapshot, { crop, dpi: effectiveDpi, paintMath: artifactPainter(artifacts), mathBounds, meta });
      const rawDataUrl = output.toDataURL('image/png');
      if (typeof rawDataUrl !== 'string' || !rawDataUrl.startsWith('data:image/png;base64,') || rawDataUrl.length <= 22) {
        throw new Error('The browser could not encode this drawing as a PNG image.');
      }
      const dataUrl = embedPngDrawingProject(embedPngDPI(rawDataUrl, effectiveDpi), snapshot, { drawingId });
      return { dataUrl, width: meta.logicalWidth, height: meta.logicalHeight, pixelWidth: output.width, pixelHeight: output.height, dpi: effectiveDpi, scale: meta.scale };
    } finally { releaseDrawingRenderer(outputContext); output.width = output.height = 1; }
  }

  function exportPNG(options) { return exportImage(options).dataUrl; }

  async function prepareOutput(snapshot) {
    const items = orderedDrawingItems(snapshot).filter(item => item.type === 'math');
    if (!items.length) return new Map();
    if (!mathRenderer) throw new Error('Math rendering is unavailable in this pane.');
    return mathRenderer.prepare(items, { drawingId, strict: true });
  }

  function captureOutput() {
    finishGesture();
    const snapshot = copyDrawingProject(project), revision = generation, id = drawingId, vaultToken = getVaultToken();
    outputController?.abort();
    outputController = new AbortController();
    return { snapshot, revision, id, vaultToken, signal: outputController.signal, current: () => !disposed && generation === revision && drawingId === id && getVaultToken() === vaultToken };
  }

  const base64Bytes = bytes => { let result = ''; for (let at = 0; at < bytes.length; at += 32768) result += String.fromCharCode(...bytes.subarray(at, at + 32768)); return win.btoa(result); };

  async function saveOutput(name, mime, bytesOrBase64, { base64 = false, vaultToken } = {}) {
    if (win.Native?.exportFile) {
      const result = await win.Native.exportFile(name, mime, base64 ? bytesOrBase64 : base64Bytes(bytesOrBase64), vaultToken);
      const wasCancelled = Boolean(result?.canceled || result?.cancelled);
      if (result?.ok === false && !wasCancelled) throw new Error(result.error || 'The drawing could not be exported.');
      return !wasCancelled;
    }
    const url = base64 ? `data:${mime};base64,${bytesOrBase64}` : win.URL.createObjectURL(new win.Blob([bytesOrBase64], { type: mime }));
    try { const anchor = doc.createElement('a'); anchor.href = url; anchor.download = name; doc.body.append(anchor); anchor.click(); anchor.remove(); return true; }
    finally { if (!base64) win.setTimeout(() => win.URL.revokeObjectURL(url), 1000); }
  }

  async function exportFile() {
    if (busy || disposed) return;
    const output = captureOutput(), crop = $('crop').checked, format = $('export-format').value;
    busy = true; historyState();
    try {
      status('Preparing drawing export…');
      let saved, diagnostics = [], detail = '';
      if (format === 'tikz') {
        const result = exportDrawingTikZ(output.snapshot, { crop });
        diagnostics = result.diagnostics || [];
        saved = await saveOutput(safeName(output.snapshot.name, 'tex'), result.mime, result.bytes, { vaultToken: output.vaultToken });
      } else {
        const artifacts = await prepareOutput(output.snapshot);
        if (!output.current()) return;
        if (format === 'png') {
          const image = exportImage({ snapshot: output.snapshot, artifacts, crop, dpi });
          if (!output.current()) return;
          detail = ` (${image.dpi} DPI · ${image.pixelWidth} × ${image.pixelHeight} px)`;
          saved = await saveOutput(safeName(output.snapshot.name), 'image/png', image.dataUrl.split(',')[1], { base64: true, vaultToken: output.vaultToken });
        } else {
          if (typeof exportDrawing !== 'function') throw new Error('Vector export is unavailable in this pane.');
          const result = await exportDrawing(output.snapshot, { format, crop, mathArtifacts: artifacts, createCanvas: () => doc.createElement('canvas'), signal: output.signal });
          if (!output.current()) return;
          diagnostics = result.diagnostics || [];
          saved = await saveOutput(safeName(output.snapshot.name, result.extension || format), result.mime, result.bytes, { vaultToken: output.vaultToken });
        }
      }
      if (output.current() && saved) {
        exportPop.close();
        status(`${format.toUpperCase()} exported${detail}.${diagnostics.length ? ' ' + diagnostics.join(' ') : ''}`);
      } else if (output.current() && saved === false) {
        status('Export cancelled.');
      }
    } catch (error) {
      if (output.current() && error?.name !== 'AbortError') fail(error);
    } finally { busy = false; if (!disposed) historyState(); }
  }

  async function copyTikzCode() {
    if (busy || disposed) return;
    busy = true; historyState();
    try {
      const result = exportDrawingTikZ(copyDrawingProject(project), { crop: $('crop').checked });
      if (win.navigator?.clipboard?.writeText) await win.navigator.clipboard.writeText(result.code);
      else throw new Error('Clipboard access is unavailable.');
      if (disposed) return;
      exportPop.close();
      const diag = result.diagnostics?.length ? ' ' + result.diagnostics.join(' ') : '';
      status(`TikZ code copied to clipboard! Paste inside your LaTeX document.${diag}`);
    } catch (error) { if (!disposed) fail(error); }
    finally { busy = false; if (!disposed) historyState(); }
  }

  async function insert() {
    if (busy || disposed || typeof onInsert !== 'function') return;
    const output = captureOutput(), crop = $('crop').checked;
    busy = true; historyState();
    try {
      const artifacts = await prepareOutput(output.snapshot);
      if (!output.current()) return;
      const image = exportImage({ snapshot: output.snapshot, artifacts, crop, dpi });
      if (!output.current()) return;
      const result = await onInsert({ ...image, name: safeName(output.snapshot.name), project: output.snapshot, drawingId: output.id });
      if (output.current() && result !== false) status(`Drawing prepared at ${image.dpi} DPI (${image.pixelWidth} × ${image.pixelHeight} px).`);
    } catch (error) {
      if (output.current() && error?.name !== 'AbortError') fail(error);
    } finally { busy = false; if (!disposed) historyState(); }
  }

  async function pasteClipboardImage(file) {
    if (!file || busy || disposed || !ensureEditableLayer()) return;
    const startGen = generation, startDrawingId = drawingId, startToken = getVaultToken?.();
    const isStale = () => disposed || generation !== startGen || drawingId !== startDrawingId || getVaultToken?.() !== startToken;
    try {
      const bitmap = typeof win.createImageBitmap === 'function' ? await win.createImageBitmap(file) : null;
      if (!bitmap) return;
      let w, h, dataUrl;
      try {
        if (isStale()) return;
        const maxDim = 2048;
        const ratio = Math.min(1, maxDim / Math.max(1, bitmap.width), maxDim / Math.max(1, bitmap.height));
        w = Math.max(1, Math.round(bitmap.width * ratio));
        h = Math.max(1, Math.round(bitmap.height * ratio));
        const tmp = doc.createElement('canvas'); tmp.width = w; tmp.height = h;
        try {
          const tctx = tmp.getContext('2d');
          tctx.drawImage(bitmap, 0, 0, w, h);
          dataUrl = tmp.toDataURL('image/png');
        } finally {
          tmp.width = tmp.height = 1;
        }
      } finally {
        bitmap.close?.();
      }
      if (isStale()) return;
      if (dataUrl.length > 8_000_000) { fail(new Error('Pasted image is too large (> 8 MB).')); return; }
      const img = new win.Image();
      img.src = dataUrl;
      await img.decode();
      if (isStale() || busy || !ensureEditableLayer()) return;
      finishPolylineDraftBeforeSwitch();
      registerDrawingImageSource(dataUrl, { drawable: img, dataUrl });
      const fitScale = Math.min(1, (project.width * 0.72) / w, (project.height * 0.72) / h);
      const dw = Math.max(24, Math.round(w * fitScale)), dh = Math.max(24, Math.round(h * fitScale));
      const x1 = Math.round((project.width - dw) / 2), y1 = Math.round((project.height - dh) / 2);
      const item = { id: makeId('img'), type: 'image', layerId: activeLayerId, color: '#111827', thickness: 2, x1, y1, x2: x1 + dw, y2: y1 + dh, dataUrl, naturalWidth: w, naturalHeight: h };
      if (commit({ ...project, activeLayerId, items: [...project.items, item] }, { message: `Pasted image (${w} × ${h} px).` })) {
        tool = 'select'; selectIds([item.id]); historyState(); paint();
      }
    } catch (error) { if (!isStale()) fail(error); }
  }

  // Event wiring
  listen(overlay, 'pointerdown', pointerDown);
  listen(overlay, 'pointermove', pointerMove);
  listen(overlay, 'pointerup', event => {
    if (panGesture?.pointerId === event.pointerId) { finishGesture(); return; }
    if (gesture?.pointerId === event.pointerId) {
      try { pointerMove(event); } finally { finishGesture(); }
    }
  });
  listen(overlay, 'pointercancel', event => { if (gesture?.pointerId === event.pointerId || panGesture?.pointerId === event.pointerId) finishGesture(true); });
  listen(overlay, 'lostpointercapture', () => finishGesture(true));

  // Double-click: finish polyline, OR open linked note (if linked math — preserved!), OR edit unlinked math/text directly!
  listen(overlay, 'dblclick', event => {
    if (tool === 'polyline' && polylineDraft) {
      event.preventDefault();
      if (!ensureEditableLayer()) return;
      if (polylineDraft.lastPushedJitter && polylineDraft.points.length > 2) polylineDraft.points.pop(); // remove jitter duplicate 2nd click vertex only
      commitPolylineDraft({ close: false });
      return;
    }
    if (tool !== 'select' || selection.size !== 1) return;
    const item = selectedItem();
    if (item?.type === 'math') {
      event.preventDefault();
      if (item.noteId) { void openMathNote(); }
      else {
        mathEditorOpen = true;
        updateMathInspector(true);
        $('math-latex').focus?.();
      }
    } else if (item?.type === 'text') {
      event.preventDefault();
      textEditorOpen = true;
      dockFloatingCard($('text-wrap'), item.y);
      historyState();
      $('text').focus?.();
    }
  });

  // Smooth Ctrl+Wheel cursor-centered zoom (intercepts cleanly before workspace.mjs:639!)
  listen($('viewport'), 'wheel', event => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const vp = $('viewport');
    const prevScale = scale;
    const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextZoom = Math.max(0.15, Math.min(4, Math.round(prevScale * factor * 100) / 100));
    const rect = typeof vp.getBoundingClientRect === 'function' ? vp.getBoundingClientRect() : { left: 0, top: 0 };
    const cx = event.clientX - rect.left + vp.scrollLeft;
    const cy = event.clientY - rect.top + vp.scrollTop;
    setZoom(nextZoom);
    const ratio = scale / Math.max(0.05, prevScale);
    vp.scrollLeft = Math.max(0, cx * ratio - (event.clientX - rect.left));
    vp.scrollTop = Math.max(0, cy * ratio - (event.clientY - rect.top));
  }, { passive: false });

  // Left tool rail clicks (1-click selects; re-click or right-click opens variant flyout!)
  for (const btn of panel.querySelectorAll('[data-dp-slot]')) {
    const slotId = btn.dataset.dpSlot;
    const slot = RAIL_SLOTS.find(s => s.id === slotId);
    listen(btn, 'click', event => {
      event.stopPropagation?.();
      const targetTool = btn.dataset.dpTool;
      if (slot?.tools?.length > 1 && slot.tools.includes(tool) && !openFlyoutSlotId) {
        openFlyout(slotId, btn);
        return;
      }
      changeTool(targetTool);
    });
    if (slot?.tools?.length > 1) {
      listen(btn, 'contextmenu', event => { event.preventDefault?.(); event.stopPropagation?.(); if (busy || disposed) return; openFlyout(slotId, btn); });
    }
  }
  for (const itemBtn of panel.querySelectorAll('[data-dp-from-slot]')) {
    listen(itemBtn, 'click', event => {
      event.stopPropagation?.();
      if (busy || disposed) return;
      slotActiveTool.set(itemBtn.dataset.dpFromSlot, itemBtn.dataset.dpTool);
      changeTool(itemBtn.dataset.dpTool);
    });
  }
  listen($('open-plotter'), 'click', () => openPlotter());
  listen(panel, 'pointerdown', event => {
    if (event.target?.closest?.('dialog')) return;
    if (openFlyoutSlotId && !event.target?.closest?.('[data-dp-flyout],[data-dp-slot]')) closeAllFlyouts();
  });

  // Scientific color swatches
  for (const sw of panel.querySelectorAll('[data-dp-swatch]')) {
    listen(sw, 'click', () => {
      if (busy || disposed) return;
      stroke = sw.dataset.dpSwatch;
      $('stroke').value = stroke;
      const mathOpen = Boolean($('math-wrap') && !$('math-wrap').hidden);
      const editingSingleMath = Boolean(mathOpen && selection.size === 1 && selectedItem()?.type === 'math');
      if (mathOpen) {
        $('math-color').value = stroke;
        if (mathDraft) mathDraft.color = stroke;
        draftRevision++;
        scheduleAutoPreview();
      }
      if (selection.size && !editingSingleMath) updateSelected(item => item.type !== 'image' ? { color: stroke } : {});
      else historyState();
    });
  }

  // Live preview + commit on style controls
  const applyInkColor = commitChange => {
    if (busy || disposed) return;
    stroke = $('stroke').value;
    const mathOpen = Boolean($('math-wrap') && !$('math-wrap').hidden);
    const editingSingleMath = Boolean(mathOpen && selection.size === 1 && selectedItem()?.type === 'math');
    if (mathOpen) {
      $('math-color').value = stroke;
      if (mathDraft) mathDraft.color = stroke;
      draftRevision++;
      scheduleAutoPreview();
    }
    if (editingSingleMath) {
      if (commitChange) historyState();
      return;
    }
    if (commitChange) commitLiveStyle(item => item.type !== 'image' ? { color: stroke } : {});
    else previewSelectedStyle(item => item.type !== 'image' ? { color: stroke } : {});
  };
  listen($('stroke'), 'input', () => applyInkColor(false));
  listen($('stroke'), 'change', () => applyInkColor(true));
  const isFillableItem = item => FILLED_SHAPE_TYPES.includes(item.type) || (item.type === 'polyline' && item.closed);
  listen($('fill'), 'input', () => { if (busy || disposed) return; fill = $('fill').value; if (filled) previewSelectedStyle(item => isFillableItem(item) ? { fill } : {}); });
  listen($('fill'), 'change', () => { if (busy || disposed) return; fill = $('fill').value; if (filled) commitLiveStyle(item => isFillableItem(item) ? { fill } : {}); });
  listen($('filled'), 'change', () => {
    if (busy || disposed) return;
    filled = $('filled').checked;
    updateSelected(item => isFillableItem(item)
      ? (filled ? { fill, fillOpacity: fillOpacity < 0.999 ? fillOpacity : undefined } : { fill: 'none' })
      : {});
  });
  listen($('fill-opacity'), 'change', () => {
    if (busy || disposed) return;
    fillOpacity = Math.max(0.05, Math.min(1, Number($('fill-opacity').value) || 0.25));
    updateSelected(item => {
      if (!isFillableItem(item)) return {};
      return { fillOpacity: fillOpacity < 0.999 ? fillOpacity : undefined };
    });
  });
  listen($('hatch'), 'change', () => {
    if (busy || disposed) return;
    hatch = $('hatch').value;
    updateSelected(item => {
      if (!isFillableItem(item)) return {};
      return { hatch: hatch !== 'none' ? hatch : undefined };
    });
  });
  listen($('brush-type'), 'change', () => { if (busy || disposed) return; brushType = $('brush-type').value; updateSelected(item => item.type === 'pen' ? { brushType } : {}); });
  listen($('smooth-pen'), 'change', () => {
    if (busy || disposed) return;
    smoothPen = $('smooth-pen').checked;
    updateSelected(item => {
      if (item.type !== 'pen') return {};
      return { smooth: smoothPen ? true : undefined };
    });
  });
  listen($('line-style'), 'change', () => { if (busy || disposed) return; lineStyle = $('line-style').value; updateSelected(item => !['eraser', 'fill', 'text', 'math', 'image'].includes(item.type) ? { lineStyle } : {}); });
  listen($('thickness'), 'input', () => {
    if (busy || disposed) return;
    thickness = Number($('thickness').value);
    $('thickness-label').value = String(thickness);
    previewSelectedStyle(item => item.type !== 'image' ? { thickness } : {});
  });
  listen($('thickness'), 'change', () => {
    if (busy || disposed) return;
    thickness = Number($('thickness').value);
    $('thickness-label').value = String(thickness);
    commitLiveStyle(item => item.type !== 'image' ? { thickness } : {});
  });
  for (const opacityControl of ['opacity', 'layer-opacity']) {
    listen($(opacityControl), 'input', () => {
      if (busy || disposed) return;
      const nextAlpha = Math.max(0.05, Math.min(1, Number($(opacityControl).value) / 100));
      previewLayerOpacity(nextAlpha);
    });
    listen($(opacityControl), 'change', () => {
      if (busy || disposed) return;
      const nextAlpha = Math.max(0.05, Math.min(1, Number($(opacityControl).value) / 100));
      commitLayerOpacity(nextAlpha);
    });
  }

  for (const [id, prop] of [['arrow-start', 'arrowStart'], ['arrow-end', 'arrowEnd'], ['arrow-mid', 'arrowMid']]) {
    listen($(id), 'change', () => {
      if (busy || disposed) return;
      const val = $(id).value;
      if (prop === 'arrowStart') arrowStart = val;
      else if (prop === 'arrowEnd') arrowEnd = val;
      else arrowMid = val;
      updateSelected(item => {
        if (!DRAWING_ARROWABLE_TYPES.includes(item.type) || item.closed) return {};
        return { [prop]: val !== 'none' ? val : undefined };
      });
    });
  }

  listen($('polygon-sides'), 'change', () => { if (busy || disposed) return; polygonSides = Math.max(3, Math.min(24, Math.round(Number($('polygon-sides').value) || 6))); $('polygon-sides').value = String(polygonSides); updateSelected(item => ['polygon', 'star'].includes(item.type) ? { sides: polygonSides } : {}); });
  listen($('wave-cycles'), 'change', () => { if (busy || disposed) return; waveCycles = Math.max(1, Math.min(12, Math.round(Number($('wave-cycles').value) || 2))); $('wave-cycles').value = String(waveCycles); updateSelected(item => item.type === 'wave' ? { cycles: waveCycles } : {}); });
  listen($('spring-coils'), 'change', () => { if (busy || disposed) return; springCoils = Math.max(2, Math.min(20, Math.round(Number($('spring-coils').value) || 6))); $('spring-coils').value = String(springCoils); updateSelected(item => item.type === 'spring' ? { coils: springCoils } : {}); });
  listen($('point-hollow'), 'change', () => { if (busy || disposed) return; pointHollow = $('point-hollow').checked; updateSelected(item => item.type === 'point-dot' ? { hollow: pointHollow ? true : undefined } : {}); });
  listen($('solid-hidden'), 'change', () => { if (busy || disposed) return; solidHiddenEdges = $('solid-hidden').checked; updateSelected(item => DRAWING_3D_SOLID_TYPES.includes(item.type) ? { hiddenEdges: !solidHiddenEdges ? false : undefined } : {}); });

  listen($('rotation-angle'), 'change', () => {
    if (busy || disposed) return;
    const targetAngle = Math.max(-360, Math.min(360, Number($('rotation-angle').value) || 0));
    if (!selection.size) { $('rotation-angle').value = '0'; return; }
    const single = selection.size === 1 ? selectedItem() : null;
    const currentAngle = hasRotationProp(single) ? (Number(single.rotation) || 0) : selectionAngle;
    const delta = targetAngle - currentAngle;
    if (Math.abs(delta) > 1e-4) rotateSelectedBy(delta);
    else $('rotation-angle').value = String(Math.round(currentAngle));
  });

  // Arrange / Order / Align / Distribute / Templates
  listen($('rotate-ccw'), 'click', () => rotateSelectedBy(-15));
  listen($('rotate-cw'), 'click', () => rotateSelectedBy(15));
  listen($('flip-h'), 'click', () => flipSelected('horizontal'));
  listen($('flip-v'), 'click', () => flipSelected('vertical'));
  listen($('duplicate'), 'click', duplicateSelected);
  listen($('order-front'), 'click', () => reorderZ('front'));
  listen($('order-up'), 'click', () => reorderZ('up'));
  listen($('order-down'), 'click', () => reorderZ('down'));
  listen($('order-back'), 'click', () => reorderZ('back'));
  for (const btn of panel.querySelectorAll('[data-dp-align]')) listen(btn, 'click', () => alignSelection(btn.dataset.dpAlign));
  for (const btn of panel.querySelectorAll('[data-dp-distribute]')) listen(btn, 'click', () => distributeSelection(btn.dataset.dpDistribute));
  for (const btn of panel.querySelectorAll('[data-dp-template]')) listen(btn, 'click', () => insertTemplate(btn.dataset.dpTemplate));

  // Math & Text floating card controls
  listen($('edit-math-btn'), 'click', () => { if (busy || disposed) return; mathEditorOpen = true; updateMathInspector(true); $('math-latex').focus?.(); });
  listen($('open-linked-btn'), 'click', () => void openMathNote());
  listen($('edit-text-btn'), 'click', () => { if (busy || disposed) return; const item = selectedItem(); textEditorOpen = true; dockFloatingCard($('text-wrap'), item?.y); historyState(); $('text').focus?.(); });
  listen($('math-close'), 'click', () => { if (busy || disposed) return; mathEditorOpen = false; inspectedId = null; mathDraft = null; if (tool === 'math') tool = 'select'; historyState(); });
  listen($('text-close'), 'click', () => { if (busy || disposed) return; textEditorOpen = false; if (tool === 'text') tool = 'select'; historyState(); });

  for (const chipBtn of panel.querySelectorAll('[data-dp-chip]')) {
    listen(chipBtn, 'click', () => {
      if (busy || disposed) return;
      const chip = MATH_CHIPS[Number(chipBtn.dataset.dpChip)];
      if (!chip) return;
      const ta = $('math-latex');
      const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, s) + chip.tex + ta.value.slice(e);
      const caret = s + chip.tex.length - chip.back;
      ta.focus?.();
      ta.setSelectionRange?.(caret, caret);
      draftRevision++;
      scheduleAutoPreview(180);
    });
  }

  listen($('math-latex'), 'keydown', event => {
    if (busy || disposed) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void applyMath(); }
    else if (event.key === 'Escape') { event.preventDefault(); mathEditorOpen = false; inspectedId = null; mathDraft = null; if (tool === 'math') tool = 'select'; historyState(); }
  });
  listen($('text'), 'keydown', event => {
    if (busy || disposed) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && selectedItem()?.type === 'text') { event.preventDefault(); $('apply-text').click(); }
    else if (event.key === 'Escape') { event.preventDefault(); textEditorOpen = false; if (tool === 'text') tool = 'select'; historyState(); }
  });

  listen($('dpi'), 'change', () => { if (busy || disposed) return; dpi = drawingDPI($('dpi').value, DEFAULT_DRAWING_DPI); $('dpi').value = String(dpi); commit({ ...project, dpi }, { message: `Output resolution set to ${dpi} DPI.` }); });
  listen($('font-size'), 'change', () => { if (busy || disposed) return; fontSize = Math.max(8, Math.min(240, Number($('font-size').value) || 20)); $('font-size').value = fontSize; const item = selectedItem(); if (selection.size === 1 && item?.type === 'text') updateSelected({ fontSize, width: item.width * fontSize / item.fontSize, height: item.height * fontSize / item.fontSize }); });
  listen($('apply-text'), 'click', () => { if (busy || disposed) return; const item = selectedItem(); if (selection.size !== 1 || item?.type !== 'text') return; const next = textItem(item); if (next) { updateSelected({ ...next, id: item.id, layerId: item.layerId, ...(item.groupId ? { groupId: item.groupId } : {}) }); textEditorOpen = false; historyState(); } });

  for (const name of ['math-latex', 'math-size', 'math-color', 'math-align', 'math-anchor']) {
    listen($(name), 'input', () => { if (busy || disposed) return; draftRevision++; $('math-status').textContent = 'Updating preview…'; scheduleAutoPreview(300); });
  }
  listen($('math-context-default'), 'click', () => { if (busy || disposed) return; mathDraft = { ...readMathDraft(), context: null }; draftRevision++; updateMathInspector(); scheduleAutoPreview(120); });
  listen($('math-context-origin'), 'click', () => { if (busy || disposed) return; const origin = selectedItem()?.context || defaultMathContext; if (origin) { mathDraft = { ...readMathDraft(), context: copyDrawingProject(origin) }; draftRevision++; updateMathInspector(); scheduleAutoPreview(120); } });
  listen($('math-preview-button'), 'click', () => void previewMath());
  listen($('math-apply'), 'click', () => void applyMath());
  listen($('math-link'), 'click', () => void linkMathNote());
  listen($('math-unlink'), 'click', () => { if (busy || disposed) return; mathDraft = { ...readMathDraft(), noteId: null, noteTitle: '' }; draftRevision++; updateMathInspector(); $('math-status').textContent = 'Link removed from draft. Apply to save.'; });
  listen($('math-open'), 'click', () => void openMathNote());

  listen($('undo'), 'click', () => changeHistory(undo, redo));
  listen($('redo'), 'click', () => changeHistory(redo, undo));
  listen($('delete'), 'click', deleteSelected);
  listen($('clear'), 'click', () => { if (busy || disposed) return; finishGesture(); const locked = new Set(project.layers.filter(layer => layer.locked).map(layer => layer.id)); if (commit({ ...project, items: project.items.filter(item => locked.has(item.layerId)) }, { message: locked.size ? 'Unlocked layers cleared. Undo restores them.' : 'Drawing cleared. Undo restores it.' })) { selectIds([]); historyState(); } });
  listen($('name'), 'change', () => { if (busy || disposed) return; commit({ ...project, name: $('name').value || 'Drawing' }); });
  listen($('transparent'), 'change', () => { if (busy || disposed) return; commit({ ...project, background: $('transparent').checked ? 'transparent' : 'white' }); });
  listen($('resize'), 'click', () => { if (busy || disposed) return; finishGesture(); try { const dimensions = drawingDimensions($('width').value, $('height').value); if (commit({ ...project, ...dimensions }, { message: 'Canvas resized. Undo restores previous dimensions.' })) layout(); } catch (error) { fail(error); } });

  listen($('layer-list'), 'click', event => {
    const button = event.target.closest('[data-layer-action]'); if (!button || busy) return;
    const layer = project.layers.find(row => row.id === button.dataset.layerId); if (!layer) return;
    const action = button.dataset.layerAction;
    if (action === 'select') { finishGesture(); activeLayerId = layer.id; selectIds([]); historyState(); drawSelection(); status(`Active layer: ${layer.name}.`); }
    else editLayer(value => updateDrawingLayer(value, layer.id, { [action]: !layer[action] }));
  });
  listen($('layer-name'), 'change', () => { const name = $('layer-name').value || 'Layer'; if (name !== activeLayer().name) editLayer(value => updateDrawingLayer(value, activeLayerId, { name })); });
  listen($('layer-add'), 'click', () => editLayer(value => createDrawingLayer(value), 'Layer added.'));
  listen($('layer-copy'), 'click', () => editLayer(value => duplicateDrawingLayer(value, activeLayerId), 'Layer duplicated.'));
  listen($('layer-up'), 'click', () => editLayer(value => reorderDrawingLayer(value, activeLayerId, 1)));
  listen($('layer-down'), 'click', () => editLayer(value => reorderDrawingLayer(value, activeLayerId, -1)));
  listen($('layer-merge-down'), 'click', () => editLayer(value => mergeDrawingLayerDown(value, activeLayerId), 'Layer merged down. Undo restores both layers.', { finishPolyline: true }));
  listen($('layer-merge-visible'), 'click', () => editLayer(value => mergeVisibleDrawingLayers(value), 'Visible layers merged. Undo restores separate layers.', { finishPolyline: true }));
  listen($('layer-delete'), 'click', () => editLayer(value => deleteDrawingLayer(value, activeLayerId), 'Layer deleted. Undo restores its objects.', { finishPolyline: true }));
  listen($('group'), 'click', () => editLayer(value => groupDrawingSelection(value, selection), 'Objects grouped.'));
  listen($('ungroup'), 'click', () => editLayer(value => ungroupDrawingSelection(value, selection), 'Objects ungrouped.'));
  listen($('move-layer'), 'change', () => {
    const sel = $('move-layer');
    const id = sel.value;
    sel.value = '';
    if (!id || busy || !selection.size) return;
    const ids = drawingSelectionIds(project, selection);
    const targets = project.items.filter(item => ids.has(item.id));
    if (!targets.length) return;
    if (targets.every(item => (item.layerId || 'layer-1') === id) && activeLayerId === id) return;
    editLayer(value => moveDrawingSelection(value, selection, id), 'Selected objects moved to layer.');
  });

  listen($('grid-toggle'), 'click', () => { showCanvasGrid = !showCanvasGrid; historyState(); drawSelection(); status(showCanvasGrid ? 'Canvas grid shown (never exported).' : 'Canvas grid hidden.'); });
  listen($('snap'), 'change', () => { snapEnabled = $('snap').checked; snapGuides = []; drawSelection(); status(snapEnabled ? 'Snapping enabled. Hold Alt to bypass.' : 'Snapping disabled.'); });
  for (const [name, key] of [['snap-grid', 'gridEnabled'], ['snap-objects', 'objects'], ['snap-alignment', 'alignment'], ['snap-angles', 'angles']]) {
    listen($(name), 'change', () => { snapOptions[key] = $(name).checked; snapHeld = null; drawSelection(); });
  }
  listen($('grid-size'), 'change', () => { snapOptions.grid = Math.max(4, Math.min(200, Number($('grid-size').value) || 20)); $('grid-size').value = snapOptions.grid; drawSelection(); });

  listen($('export-format'), 'change', historyState);
  listen($('export'), 'click', () => void exportFile());
  listen($('copy-tikz'), 'click', () => void copyTikzCode());
  listen($('insert'), 'click', () => void insert());
  listen($('zoom'), 'change', () => setZoom($('zoom').value));

  // Clipboard image paste (PNG/JPEG) + object paste
  listen(panel, 'paste', event => {
    if (plotter?.dialog?.open || event.target?.closest?.('dialog,input,textarea,select') || busy) return;
    const fromItems = Array.from(event.clipboardData?.items || [])
      .filter(i => i.kind === 'file' && /^image\/(png|jpeg)$/i.test(i.type))
      .map(i => i.getAsFile())
      .filter(Boolean);
    const fromFiles = fromItems.length
      ? []
      : Array.from(event.clipboardData?.files || []).filter(f => /^image\/(png|jpeg)$/i.test(f?.type || ''));
    const files = fromItems.length ? fromItems : fromFiles;
    if (files.length) {
      event.preventDefault();
      event.stopPropagation?.();
      void pasteClipboardImage(files[0]);
      return;
    }
    if (clipboardItems()?.length) {
      event.preventDefault();
      event.stopPropagation?.();
      pasteFromInternalClipboard();
    }
  });

  function clearSpacePan() {
    if (!spacePanActive) return;
    spacePanActive = false;
    overlay.style.cursor = restOverlayCursor();
  }

  // Keyboard shortcuts (100% existing preserved + conflict-free new shortcuts)
  listen(panel, 'keydown', event => {
    if (plotter?.dialog?.open || event.target?.closest?.('dialog,input,textarea,select') || busy) return;
    const command = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
    if (event.code === 'Space' && !command && !event.altKey) {
      if (event.target?.closest?.('button,summary,a,[role="button"],[role="menuitem"],[role="option"],[contenteditable="true"]')) return;
      event.preventDefault();
      if (!spacePanActive) { spacePanActive = true; overlay.style.cursor = 'grab'; }
      return;
    }
    if (command && !event.altKey && key === 'z') { event.preventDefault(); event.stopPropagation(); changeHistory(event.shiftKey ? redo : undo, event.shiftKey ? undo : redo); }
    else if (command && !event.altKey && key === 'y') { event.preventDefault(); event.stopPropagation(); changeHistory(redo, undo); }
    else if (command && !event.altKey && key === 'd') { event.preventDefault(); event.stopPropagation(); duplicateSelected(); }
    else if (command && !event.altKey && key === 'c' && selection.size) { event.preventDefault(); event.stopPropagation(); copySelectedToClipboard(); }
    else if (command && !event.altKey && key === 'v' && !event.isTrusted && clipboardItems()?.length) { event.preventDefault(); event.stopPropagation(); pasteFromInternalClipboard(); }
    else if (command && !event.altKey && key === 'g') {
      event.preventDefault(); event.stopPropagation();
      if (event.shiftKey) {
        if (!selectedItems().some(row => row.groupId)) return;
        editLayer(value => ungroupDrawingSelection(value, selection), 'Objects ungrouped.');
      } else {
        if (selection.size < 2) return;
        editLayer(value => groupDrawingSelection(value, selection), 'Objects grouped.');
      }
    }
    else if (command && !event.altKey && key === 'a') { event.preventDefault(); event.stopPropagation(); finishPolylineDraftBeforeSwitch(); tool = 'select'; selectIds(orderedDrawingItems(project, { editable: true }).filter(item => selectable(item) && drawingBounds(item)).map(item => item.id)); historyState(); drawSelection(); }
    else if (command && !event.altKey && event.shiftKey && (event.key === '}' || event.key === ']' || event.code === 'BracketRight')) { event.preventDefault(); event.stopPropagation(); reorderZ('front'); }
    else if (command && !event.altKey && event.shiftKey && (event.key === '{' || event.key === '[' || event.code === 'BracketLeft')) { event.preventDefault(); event.stopPropagation(); reorderZ('back'); }
    else if (!command && !event.altKey && event.key === ']' && selection.size) { event.preventDefault(); reorderZ('up'); }
    else if (!command && !event.altKey && event.key === '[' && selection.size) { event.preventDefault(); reorderZ('down'); }
    else if (event.key === 'Backspace' && tool === 'polyline' && polylineDraft) {
      event.preventDefault();
      polylineDraft.points.pop();
      polylineDraft.lastPushedJitter = false;
      if (!polylineDraft.points.length) polylineDraft = null;
      schedulePaint();
    }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); deleteSelected(); }
    else if (event.key === 'Escape') {
      event.preventDefault();
      if (panGesture) finishGesture(true);
      clearSpacePan();
      if (polylineDraft) { polylineDraft = null; snapGuides = []; paint(); return; }
      finishGesture(true); closeAllFlyouts(); selectIds([]);
      mathEditorOpen = false; inspectedId = null; mathDraft = null; textEditorOpen = false;
      closeAllDetailsPopovers();
      historyState(); drawSelection();
    }
    else if (event.key === 'Enter' && tool === 'polyline' && polylineDraft) {
      event.preventDefault(); commitPolylineDraft({ close: false });
    }
    else if (event.key === 'Enter' && (event.target === overlay || event.target === panel) && selection.size === 1) {
      const item = selectedItem();
      if (item?.type === 'math') {
        event.preventDefault(); event.stopPropagation();
        if (item.noteId) void openMathNote();
        else { mathEditorOpen = true; updateMathInspector(true); $('math-latex').focus?.(); }
      } else if (item?.type === 'text') {
        event.preventDefault(); event.stopPropagation();
        textEditorOpen = true; dockFloatingCard($('text-wrap'), item.y); historyState(); $('text').focus?.();
      }
    }
    else if (!command && !event.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && selection.size) {
      event.preventDefault();
      const items = selectedItems(), bounds = selectionBounds(items), step = event.shiftKey ? 10 : 1;
      const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
      const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
      updateSelected(item => transformDrawingItem(measuredItem(item), bounds, { ...bounds, x: bounds.x + dx, y: bounds.y + dy }));
    }
    else if (!command && !event.altKey && key === 'g') {
      event.preventDefault();
      showCanvasGrid = !showCanvasGrid; historyState(); drawSelection();
    }
    else if (!command && !event.altKey) {
      const next = { v: 'select', s: 'rect-select', q: 'lasso-select', p: 'pen', e: 'eraser', i: 'eyedropper', l: 'line', k: 'polyline', a: 'arrow', r: 'rectangle', o: 'ellipse', t: 'text', m: 'math', f: 'fill' }[key];
      if (next) { event.preventDefault(); changeTool(next); }
    }
  });
  const onSpaceKeyUp = event => { if (event.code === 'Space') clearSpacePan(); };
  listen(win, 'keyup', onSpaceKeyUp);
  listen(panel, 'keyup', onSpaceKeyUp);
  listen(win, 'blur', () => { if (panGesture) finishGesture(true); clearSpacePan(); });
  listen(panel, 'focusout', event => {
    if (!event.relatedTarget || (typeof panel.contains === 'function' && !panel.contains(event.relatedTarget))) clearSpacePan();
  });
  listen(doc, 'visibilitychange', () => { if (doc.hidden) clearSpacePan(); });

  const observer = win.ResizeObserver ? new win.ResizeObserver(layout) : null;
  observer?.observe($('viewport'));
  const unsubscribeMath = mathRenderer?.subscribe?.(refreshMath);
  syncMath(); historyState(); paint(); layout();

  function setDrawingId(value) {
    const nextId = String(value || '');
    if (liveStyleBase && liveStyleBase.drawingId !== nextId) finalizeLiveStyle();
    drawingId = nextId; generation++; outputController?.abort(); snapIndex = null; syncMath();
  }
  function setProject(value, options = {}) {
    if (disposed) return;
    const next = normalizeDrawingProject(value);
    liveStyleBase = null;
    finishGesture(true); clearSpacePan(); polylineDraft = null; generation++; outputController?.abort();
    project = next; activeLayerId = project.activeLayerId; dpi = drawingDPI(next.dpi, DEFAULT_DRAWING_DPI);
    if (Object.hasOwn(options, 'drawingId')) drawingId = String(options.drawingId || '');
    undo.length = redo.length = 0; selectIds([]); inspectedId = null; mathDraft = null; mathEditorOpen = false; textEditorOpen = false; draftRevision++; snapIndex = null;
    syncMath(); historyState(); paint(); layout();
  }
  function setVisible(value) {
    const next = !!value;
    if (disposed || next === isVisible) return;
    isVisible = next;
    if (!isVisible) {
      finishGesture(); clearSpacePan();
      if (frame != null) { win.cancelAnimationFrame(frame); frame = null; pendingPaint = true; }
      if (mathAutoPreviewTimer) { clearTimeout(mathAutoPreviewTimer); mathAutoPreviewTimer = 0; }
      closeAllFlyouts();
      closeAllDetailsPopovers();
      for (const pop of popovers) pop.close?.({ restoreFocus: false });
      return;
    }
    layout();
    if (pendingPaint) { pendingPaint = false; schedulePaint(); updateMathInspector(); }
  }
  function destroy() {
    if (disposed) return;
    finishGesture(); clearSpacePan(); disposed = true; isVisible = false; generation++; outputController?.abort();
    if (mathAutoPreviewTimer) clearTimeout(mathAutoPreviewTimer);
    if (frame != null) win.cancelAnimationFrame(frame);
    observer?.disconnect(); unsubscribeMath?.();
    closeAllDetailsPopovers();
    for (const pop of popovers) pop.destroy();
    plotter?.destroy();
    for (const remove of events) remove();
    panel.remove();
    releaseDrawingRenderer(context);
    canvas.width = canvas.height = overlay.width = overlay.height = 1;
    undo.length = redo.length = 0;
  }

  return {
    getProject: () => copyDrawingProject(project),
    setProject,
    setDrawingId,
    setVisible,
    refreshMath,
    exportImage,
    exportPNG,
    setZoom,
    getZoom: () => ({ zoom, scale }),
    openPlotter,
    flush() { finishGesture(); if (polylineDraft) commitPolylineDraft({ close: false, discardIfBlocked: true }); return copyDrawingProject(project); },
    destroy,
    dispose: destroy,
  };
}
