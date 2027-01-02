/** A dependency-free, living spring-damped linked-note graph for Electron and modern browsers. */

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_SCALE = 0.08;
const MAX_SCALE = 3.5;
const FRAME_BUDGET_MS = 6;
const LAYOUT_STEPS = 88;
const DIRECT_COORDINATE_THRESHOLD = 4000;
const CURVE_EDGE_THRESHOLD = 500;
const COLLISION_NODE_THRESHOLD = 280;
const SPRING_REST_LENGTH = 136;
const MAX_PIN_COORD = 1e6;
const MAX_GRAPH_PINS = 10000;
const GRAPH_NODE_KINDS = new Set(['pdf', 'annotation', 'beamer', 'render']);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const roundPin = value => Math.round(clamp(Number(value), -MAX_PIN_COORD, MAX_PIN_COORD) * 100) / 100;
const svgNum = value => Number.isInteger(value) ? String(value) : Number(value.toFixed(2)).toString();
function nodeCorePath(kind, x = 0, y = 0) {
  if (kind === 'pdf') return `M${svgNum(x - 7)} ${svgNum(y - 10)} H${svgNum(x + 3)} L${svgNum(x + 8)} ${svgNum(y - 5)} V${svgNum(y + 10)} H${svgNum(x - 7)} Z`;
  if (kind === 'annotation') return `M${svgNum(x)} ${svgNum(y - 10)} L${svgNum(x + 10)} ${svgNum(y)} L${svgNum(x)} ${svgNum(y + 10)} L${svgNum(x - 10)} ${svgNum(y)} Z`;
  if (kind === 'beamer') return `M${svgNum(x - 10)} ${svgNum(y - 7)} H${svgNum(x + 10)} V${svgNum(y + 7)} H${svgNum(x - 10)} Z`;
  if (kind === 'render') return `M${svgNum(x)} ${svgNum(y - 10)} L${svgNum(x + 8.7)} ${svgNum(y - 5)} V${svgNum(y + 5)} L${svgNum(x)} ${svgNum(y + 10)} L${svgNum(x - 8.7)} ${svgNum(y + 5)} V${svgNum(y - 5)} Z`;
  return '';
}
function nodeDetailPath(kind, x = 0, y = 0) {
  if (kind === 'pdf') return `M${svgNum(x + 3)} ${svgNum(y - 9)} V${svgNum(y - 5)} H${svgNum(x + 7)} M${svgNum(x - 3)} ${svgNum(y)} H${svgNum(x + 4)} M${svgNum(x - 3)} ${svgNum(y + 4)} H${svgNum(x + 4)}`;
  if (kind === 'beamer') return `M${svgNum(x - 2.5)} ${svgNum(y - 3.4)} L${svgNum(x + 4)} ${svgNum(y)} L${svgNum(x - 2.5)} ${svgNum(y + 3.4)} Z`;
  if (kind === 'render') return `M${svgNum(x - 2.2)} ${svgNum(y - 2.6)} L${svgNum(x - 4.8)} ${svgNum(y)} L${svgNum(x - 2.2)} ${svgNum(y + 2.6)} M${svgNum(x + 2.2)} ${svgNum(y - 2.6)} L${svgNum(x + 4.8)} ${svgNum(y)} L${svgNum(x + 2.2)} ${svgNum(y + 2.6)}`;
  return '';
}
let nextInstance = 0;

export function normalizeGraphPins(raw, {maxEntries = MAX_GRAPH_PINS} = {}) {
  const result = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= maxEntries) break;
    if (typeof key !== 'string' || !key || key.length > 240) continue;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const x = Number(value.x), y = Number(value.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    result[key] = {x: roundPin(x), y: roundPin(y)};
    count++;
  }
  return result;
}

export const GRAPH_CSS = `
.axiom-graph { position:relative; width:100%; height:100%; min-height:140px; overflow:hidden;
  color:var(--ink,#2a212c); background-color:var(--appearance-graph,var(--paper,#fafafa));
  background-image:none; border-radius:inherit; isolation:isolate; }
.axiom-graph svg { display:block; width:100%; height:100%; min-height:140px; touch-action:none;
  user-select:none; -webkit-user-select:none; -webkit-tap-highlight-color:transparent; cursor:grab; }
.axiom-graph svg.is-moving { cursor:grabbing; }
.axiom-graph svg:focus-visible { outline:2px solid var(--teal,#594c5b); outline-offset:-3px; }
.axiom-graph .ag-grid-rect { pointer-events:none; }
.axiom-graph .ag-grid-dot { fill:color-mix(in srgb,var(--muted,#79697b) 28%,transparent); }
.axiom-graph .ag-edge { fill:none; stroke:color-mix(in srgb,var(--muted,#79697b) 48%,transparent);
  stroke-opacity:1; stroke-width:1.15; stroke-linecap:round; pointer-events:none;
  transition:stroke 150ms cubic-bezier(.2,.8,.2,1),stroke-opacity 150ms cubic-bezier(.2,.8,.2,1),stroke-width 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-edge-arrow { fill:var(--teal,#594c5b); fill-opacity:0; pointer-events:none;
  transition:fill-opacity 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-edge.is-active { stroke:color-mix(in srgb,var(--teal,#594c5b) 72%,transparent); stroke-width:1.65; }
.axiom-graph .ag-edge.is-active + .ag-edge-arrow { fill-opacity:.52; }
.axiom-graph .ag-edge.is-spotlight { stroke:var(--teal,#594c5b); stroke-opacity:.92; stroke-width:1.95; }
.axiom-graph .ag-edge.is-spotlight + .ag-edge-arrow { fill-opacity:.88; }
.axiom-graph .ag-edge.is-connected { stroke:var(--teal,#594c5b); stroke-opacity:.84; stroke-width:1.7; }
.axiom-graph .ag-edge.is-connected + .ag-edge-arrow { fill-opacity:.75; }
.axiom-graph .ag-edge.is-pdf-origin { stroke-dasharray:4.5 2.5; stroke-opacity:.74; }
.axiom-graph .ag-node { cursor:pointer; outline:none;
  transition:opacity 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-visual { transform-origin:0 0;
  transition:transform 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-node:hover .ag-visual,
.axiom-graph .ag-node:focus-visible .ag-visual { transform:scale(1.13); }
.axiom-graph .ag-node.is-dragging .ag-visual { transform:scale(1.2); }
.axiom-graph .ag-node.is-dimmed { opacity:.18; }
.axiom-graph .ag-edge.is-dimmed { stroke-opacity:.07; }
.axiom-graph .ag-edge.is-pdf-origin.is-dimmed { stroke-opacity:.07; }
.axiom-graph .ag-edge.is-dimmed + .ag-edge-arrow { fill-opacity:0; }
.axiom-graph.has-spotlight .ag-node:not(.is-spotlight) { opacity:.22; }
.axiom-graph.has-spotlight .ag-edge:not(.is-spotlight) { stroke-opacity:.08; }
.axiom-graph.has-spotlight .ag-edge:not(.is-spotlight) + .ag-edge-arrow { fill-opacity:0; }
.axiom-graph.has-filter .ag-node:not(.is-filter-match):not(.is-spotlight) { opacity:.14; }
.axiom-graph.has-filter .ag-edge:not(.is-filter-match):not(.is-spotlight) { stroke-opacity:.06; }
.axiom-graph .ag-hit { fill:transparent; stroke:none; }
/* Single fill-only halo avoids compositor bloat on large graphs. */
.axiom-graph .ag-halo { fill:var(--teal,#594c5b); fill-opacity:0; pointer-events:none;
  transition:fill-opacity 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-pin-ring { fill:none; stroke:color-mix(in srgb,var(--teal,#594c5b) 65%,transparent);
  stroke-width:1.15; stroke-dasharray:2.4 2; opacity:0; pointer-events:none;
  transition:opacity 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-node.is-pinned .ag-pin-ring { opacity:1; }
.axiom-graph .ag-core { fill:var(--teal,#594c5b); stroke:var(--appearance-graph,var(--paper,#fafafa));
  stroke-width:2.2; transition:fill 150ms cubic-bezier(.2,.8,.2,1),stroke 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-node:nth-of-type(3n) .ag-core { fill:color-mix(in srgb,var(--teal,#594c5b) 72%,var(--ink,#2a212c)); }
.axiom-graph .ag-node.ag-annotation .ag-core { fill:color-mix(in srgb,var(--teal,#594c5b) 84%,var(--paper,#fafafa)); }
.axiom-graph .ag-node.ag-pdf .ag-core { fill:color-mix(in srgb,var(--teal,#594c5b) 64%,var(--ink,#2a212c)); }
.axiom-graph .ag-node.ag-beamer .ag-core { fill:color-mix(in srgb,var(--teal,#594c5b) 76%,var(--paper,#fafafa)); }
.axiom-graph .ag-node.ag-render .ag-core { fill:color-mix(in srgb,var(--teal,#594c5b) 56%,var(--ink,#2a212c)); }
.axiom-graph .ag-document-fold { fill:none; stroke:var(--appearance-graph,var(--paper,#fafafa)); stroke-width:1.25; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
.axiom-graph .ag-label { fill:color-mix(in srgb,var(--ink,#2a212c) 86%,var(--muted,#79697b));
  font:500 11px/1.25 var(--ui-font,system-ui,-apple-system,sans-serif);
  text-anchor:middle; paint-order:stroke; stroke:var(--appearance-graph,var(--paper,#fafafa));
  stroke-width:4.2px; stroke-linejoin:round; pointer-events:none;
  transition:opacity 150ms cubic-bezier(.2,.8,.2,1),fill 150ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph.is-lod .ag-node:not(.is-active):not(.is-spotlight):not(.is-hub):not(.is-focus-origin):not(.is-filter-match) .ag-label { opacity:0; }
.axiom-graph.is-overview .ag-label { visibility:hidden; }
.axiom-graph.is-overview .ag-node:hover .ag-label,
.axiom-graph.is-overview .ag-node:focus-visible .ag-label,
.axiom-graph.is-overview .ag-node.is-active .ag-label,
.axiom-graph.is-overview .ag-node.is-spotlight .ag-label,
.axiom-graph.is-overview .ag-node.is-filter-match .ag-label,
.axiom-graph.is-overview .ag-node.is-focus-origin .ag-label { visibility:visible; opacity:1; }
.axiom-graph .ag-node.is-missing .ag-core { fill:var(--appearance-graph,var(--paper,#fafafa));
  stroke:var(--muted,#79697b); stroke-width:1.65; stroke-dasharray:3 2; }
.axiom-graph .ag-node.is-missing .ag-label { fill:var(--muted,#79697b); font-style:italic; }
.axiom-graph .ag-node.is-active .ag-core { fill:#c98a2b; stroke:var(--appearance-graph,var(--paper,#fafafa)); stroke-width:2.6; }
.axiom-graph .ag-node.is-active .ag-halo { fill:#d99a35; fill-opacity:.18; }
.axiom-graph .ag-node.is-active .ag-label { fill:var(--ink,#2a212c); font-weight:600; }
.axiom-graph .ag-node.is-spotlight .ag-halo { fill-opacity:.18; }
.axiom-graph .ag-node.is-spotlight .ag-label { fill:var(--ink,#2a212c); opacity:1; }
.axiom-graph .ag-node.is-spotlight-origin .ag-halo { fill-opacity:.26; }
.axiom-graph .ag-node.is-connected .ag-halo { fill-opacity:.16; }
.axiom-graph .ag-node.is-connected[data-focus-distance="1"] .ag-halo { fill-opacity:.24; }
.axiom-graph .ag-node.is-focus-origin .ag-core { fill:#b8781c; stroke:var(--appearance-graph,var(--paper,#fafafa)); stroke-width:3; }
.axiom-graph .ag-node.is-focus-origin .ag-halo { fill:#d99a35; fill-opacity:.28; }
.axiom-graph .ag-node.is-focus-origin .ag-label { font-weight:700; fill:var(--ink,#2a212c); }
.axiom-graph .ag-node:hover .ag-halo,
.axiom-graph .ag-node:focus-visible .ag-halo { fill-opacity:.22; }
.axiom-graph .ag-node:focus-visible .ag-core { stroke:var(--ink,#2a212c); stroke-width:2.2; }
:root[data-color-scheme="dark"] .axiom-graph .ag-node.is-focus-origin .ag-core { fill:#e5aa1f; stroke:#1b201f; stroke-width:3; }
:root[data-color-scheme="dark"] .axiom-graph .ag-node.is-focus-origin .ag-halo { fill:#f2c96b; fill-opacity:.32; }
:root[data-color-scheme="dark"] .axiom-graph .ag-node.is-focus-origin .ag-label { fill:#f5d580; }
:root[data-color-scheme="dark"] .axiom-graph .ag-node:focus-visible .ag-core { stroke:#f2f5f3; stroke-width:2.4; }
.axiom-graph .ag-hud-top { position:absolute; top:10px; left:10px; right:10px; z-index:4;
  display:flex; flex-direction:column; align-items:flex-start; gap:6px; pointer-events:none; }
.axiom-graph .ag-hud-slot { width:100%; display:flex; align-items:center; gap:6px; flex-wrap:wrap; pointer-events:none; }
.axiom-graph .ag-hud-slot > * { pointer-events:auto; }
.axiom-graph .ag-hud-slot:empty { display:none; }
.axiom-graph .ag-focus-bar { display:flex; align-items:center; gap:8px; width:fit-content; max-width:100%;
  padding:5px 8px; border:1px solid var(--craft-border,var(--line,#d7d0d7)); border-radius:var(--craft-r-lg,10px);
  background:color-mix(in srgb,var(--paper,#fafafa) 94%,transparent); color:var(--ink,#2a212c);
  font:12px/1.35 var(--ui-font,system-ui,-apple-system,sans-serif);
  box-shadow:var(--craft-shadow-float,0 1px 2px rgba(0,0,0,.06),0 8px 24px rgba(0,0,0,.1)); pointer-events:auto; }
.axiom-graph .ag-focus-bar[hidden] { display:none; }
.axiom-graph .ag-focus-label { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.axiom-graph .ag-clear-focus { flex:none; padding:3px 7px; border:1px solid var(--craft-border,var(--line,#d7d0d7));
  border-radius:calc(var(--craft-r-lg,10px) - 4px); background:var(--appearance-toolbar,var(--paper,#fafafa));
  color:var(--ink,inherit); font:inherit; font-size:11px; cursor:pointer; }
.axiom-graph .ag-clear-focus:hover { background:var(--craft-hover-accent,color-mix(in srgb,var(--teal,#594c5b) 10%,var(--paper,#fafafa)));
  border-color:var(--craft-border-hover,var(--teal,#594c5b)); }
.axiom-graph .ag-clear-focus:active { background:var(--craft-active-accent,color-mix(in srgb,var(--teal,#594c5b) 16%,var(--paper,#fafafa))); }
.axiom-graph .ag-clear-focus:focus-visible { outline:2px solid var(--teal,#594c5b); outline-offset:2px; }
.axiom-graph .ag-inspector { position:absolute; top:0; left:0; z-index:5; max-width:min(248px,calc(100% - 20px));
  padding:7px 10px; border:1px solid var(--craft-border,var(--line,#d7d0d7)); border-radius:var(--craft-r-lg,10px);
  background:color-mix(in srgb,var(--paper,#fafafa) 96%,transparent); color:var(--ink,#2a212c);
  box-shadow:var(--craft-shadow-float,0 1px 2px rgba(0,0,0,.06),0 8px 24px rgba(0,0,0,.1));
  font:11.5px/1.35 var(--ui-font,system-ui,-apple-system,sans-serif); pointer-events:none;
  opacity:0; transform:translate3d(0,0,0); transition:opacity 120ms cubic-bezier(.2,.8,.2,1); }
.axiom-graph .ag-inspector.is-visible { opacity:1; }
.axiom-graph .ag-inspector[hidden] { display:none; }
.axiom-graph .ag-inspector-head { display:flex; align-items:center; gap:6px; margin-bottom:2px; }
.axiom-graph .ag-inspector-title { font-weight:600; color:var(--ink,#2a212c); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; min-width:0; }
.axiom-graph .ag-inspector-kind { flex:none; font-size:9.5px; font-weight:600; letter-spacing:.03em; text-transform:uppercase;
  padding:1px 5px; border-radius:4px; background:var(--craft-surface-recessed,color-mix(in srgb,var(--ink) 6%,transparent));
  color:var(--muted,#79697b); }
.axiom-graph .ag-inspector-meta { display:flex; align-items:center; gap:6px; font-size:10.5px; color:var(--muted,#79697b); font-variant-numeric:tabular-nums; }
.axiom-graph .ag-inspector-hint { margin-top:3px; font-size:10px; color:color-mix(in srgb,var(--muted,#79697b) 88%,transparent); }
.axiom-graph .ag-inspector.is-delete .ag-inspector-hint { color:var(--error-ink,#b23d36); font-weight:500; }
.axiom-graph .ag-empty { position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
  padding:28px; text-align:center; color:var(--muted,#79697b); font:13px/1.65 var(--ui-font,system-ui,-apple-system,sans-serif);
  pointer-events:none; white-space:pre-line; }
.axiom-graph .ag-empty[hidden] { display:none; }
.axiom-graph .ag-sr { position:absolute; width:1px; height:1px; padding:0; margin:-1px;
  overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
@media (prefers-reduced-motion:reduce) {
  .axiom-graph .ag-halo, .axiom-graph .ag-edge, .axiom-graph .ag-edge-arrow,
  .axiom-graph .ag-node, .axiom-graph .ag-visual, .axiom-graph .ag-label,
  .axiom-graph .ag-pin-ring, .axiom-graph .ag-core, .axiom-graph .ag-inspector { transition:none; }
}
`;

function hash(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function svgElement(document, tag, attributes = {}) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

const edgeKey = (source, target) => JSON.stringify(source < target ? [source, target] : [target, source]);
const setAttribute = (element, name, value) => {
  const text = String(value);
  if (element.getAttribute(name) !== text) element.setAttribute(name, text);
};

// Barnes-Hut quadtree cells keep sums rather than repeatedly updating centers.
// Four-point leaves and bounded depth also handle coincident pinned nodes.
function cell(x, y, size) { return {x, y, size, mass:0, sx:0, sy:0, children:null, items:[]}; }
function insertCell(root, index, points, depth = 0) {
  const point = points[index];
  root.mass++; root.sx += point.x; root.sy += point.y;
  if (!root.children && (root.items.length < 4 || depth >= 24 || root.size < .01)) {
    root.items.push(index);
    return;
  }
  if (!root.children) {
    const half = root.size / 2;
    root.children = [cell(root.x, root.y, half), cell(root.x + half, root.y, half),
      cell(root.x, root.y + half, half), cell(root.x + half, root.y + half, half)];
    for (const previous of root.items) {
      const p = points[previous];
      const quadrant = (p.x >= root.x + half ? 1 : 0) + (p.y >= root.y + half ? 2 : 0);
      insertCell(root.children[quadrant], previous, points, depth + 1);
    }
    root.items = null;
  }
  const half = root.size / 2;
  const quadrant = (point.x >= root.x + half ? 1 : 0) + (point.y >= root.y + half ? 2 : 0);
  insertCell(root.children[quadrant], index, points, depth + 1);
}

/** Each yield is a small unit of work, including tree construction and springs. */
function* layoutStep(points, links, dragIndex, heat, metrics, restLength = SPRING_REST_LENGTH) {
  if (!points.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    if (i % 256 === 255) yield;
  }
  const root = cell(minX - 1, minY - 1, Math.max(2, maxX - minX + 2, maxY - minY + 2));
  for (let i = 0; i < points.length; i++) {
    insertCell(root, i, points);
    if (i % 64 === 63) yield;
  }
  const fx = new Float64Array(points.length), fy = new Float64Array(points.length);
  const stack = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    let xForce = -point.x * .0055, yForce = -point.y * .0055;
    stack.push(root);
    while (stack.length) {
      const branch = stack.pop();
      if (!branch.mass) continue;
      const contains = point.x >= branch.x && point.x < branch.x + branch.size && point.y >= branch.y && point.y < branch.y + branch.size;
      let dx = point.x - branch.sx / branch.mass, dy = point.y - branch.sy / branch.mass;
      const distanceSquared = dx * dx + dy * dy + 64;
      // Never approximate a cell containing the current node, except an
      // overfull coincident leaf where subtracting its mass avoids self-force.
      if ((!contains && branch.size * branch.size < .81 * distanceSquared) || (!branch.children && branch.items.length > 16)) {
        const mass = branch.mass - (contains ? 1 : 0);
        if (Math.abs(dx) + Math.abs(dy) < .01) { dx = Math.sin(i * 2.4) * .1; dy = Math.cos(i * 2.4) * .1; }
        const force = 11500 * mass / (distanceSquared * Math.sqrt(distanceSquared));
        xForce += dx * force; yForce += dy * force;
        metrics.interactions++;
      } else if (branch.children) {
        for (const child of branch.children) if (child.mass) stack.push(child);
      } else {
        for (const j of branch.items) {
          if (j === i) continue;
          dx = point.x - points[j].x; dy = point.y - points[j].y;
          if (Math.abs(dx) + Math.abs(dy) < .01) { dx = .1 * (i + 1); dy = -.1 * (j + 1); }
          const squared = dx * dx + dy * dy + 64;
          const force = 11500 / (squared * Math.sqrt(squared));
          xForce += dx * force; yForce += dy * force;
          metrics.interactions++;
        }
      }
    }
    fx[i] = xForce; fy[i] = yForce;
    if (i % 24 === 23) yield;
  }
  for (let i = 0; i < links.length; i++) {
    const [a, b] = links[i];
    const dx = points[b].x - points[a].x, dy = points[b].y - points[a].y;
    const distance = Math.max(.1, Math.hypot(dx, dy));
    const force = .026 * (distance - restLength) / distance;
    fx[a] += dx * force; fy[a] += dy * force;
    fx[b] -= dx * force; fy[b] -= dy * force;
    if (i % 256 === 255) yield;
  }
  const cooling = .16 + heat * .84;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (point.pinned || i === dragIndex) { point.vx = 0; point.vy = 0; continue; }
    point.vx = clamp((point.vx + fx[i] * cooling) * .68, -14, 14);
    point.vy = clamp((point.vy + fy[i] * cooling) * .68, -14, 14);
    point.x += point.vx; point.y += point.vy;
    if (i % 128 === 127) yield;
  }
}

/** Soft anisotropic collision pass keeps neighboring note labels cleanly separated. */
function applyLabelCollision(points, radii, labelHalfWidths, dragIndex, strength) {
  const n = points.length;
  if (n < 2 || n > COLLISION_NODE_THRESHOLD || strength <= 0.005) return;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const hwA = labelHalfWidths[i], rA = radii[i];
    for (let j = i + 1; j < n; j++) {
      const b = points[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const minX = hwA + labelHalfWidths[j] + 10;
      const minY = Math.max(30, rA + radii[j] + 22);
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax >= minX || ay >= minY) continue;
      const overlapX = (minX - ax) / minX;
      const overlapY = (minY - ay) / minY;
      const push = Math.min(overlapX, overlapY) * 2.2 * strength;
      if (push <= 0.001) continue;
      let nx = dx, ny = dy;
      const d = Math.hypot(nx, ny);
      if (d < 0.01) { nx = Math.cos(i * 2.39996); ny = Math.sin(i * 2.39996); }
      else { nx /= d; ny /= d; }
      const moveA = !a.pinned && i !== dragIndex;
      const moveB = !b.pinned && j !== dragIndex;
      const factor = moveA && moveB ? 0.5 : 1;
      if (moveA) { a.x -= nx * push * factor; a.y -= ny * push * factor * 1.15; }
      if (moveB) { b.x += nx * push * factor; b.y += ny * push * factor * 1.15; }
    }
  }
}

/**
 * new GraphView(container, {onOpen(id, missing), onZoomChange(ratio), onFilterState(info)})
 * setData({nodes:[{id,title,missing?,kind?}], edges:[{source,target,kind?}]}, activeId)
 * zoomIn(), zoomOut(), fit(), getData(), getNode(id), setActiveId(id),
 * focusNode(id), clearFocus(), setSpotlight(id), clearSpotlight(), centerOnNode(id),
 * setFilterQuery(q), focusFirstMatch(), setLocalDepth(depth), rebalance(), setRelativeZoom(ratio),
 * setInteractionMode(mode), setVisible(boolean), getPerformanceStats(), destroy()
 */
export class GraphView {
  constructor(container, {onOpen = () => {}, onZoomChange = () => {}, onFilterState = () => {}, initialPins = null, onPinsChange = () => {}} = {}) {
    if (!container || typeof container.appendChild !== 'function') {
      throw new TypeError('GraphView requires a DOM container.');
    }
    this.document = container.ownerDocument;
    this.window = this.document.defaultView;
    this.onOpen = onOpen;
    this.onZoomChange = onZoomChange;
    this.onFilterState = onFilterState;
    this.onPinsChange = typeof onPinsChange === 'function' ? onPinsChange : () => {};
    this._savedPins = new Map(Object.entries(normalizeGraphPins(initialPins)));

    // Canonical full dataset (getData() always returns full cleaned graph)
    this._allNodes = [];
    this._allEdges = [];
    this._allAdjacency = new Map();
    this._inDegree = new Map();
    this._outDegree = new Map();
    this._reciprocalKeys = new Set();

    // Active displayed subgraph (equals full dataset when localDepth === 0)
    this.nodes = [];
    this.edges = [];
    this.positions = new Map();
    this.nodeElements = new Map();
    this.nodeById = new Map();
    this.adjacency = new Map();
    this._nodeParts = new Map();
    this._edgeParts = new Map();
    this._incidentEdges = new Map();
    this.edgeElements = [];

    // PDF provenance focus (100% exclusive to kind === 'pdf')
    this.focusId = null;
    this.focusDistances = new Map();

    // Orthogonal interactive exploration state
    this._spotlightId = null;
    this._spotlightNeighbors = new Set();
    this._externalHoverId = null;
    this._filterQuery = '';
    this._filterMatches = new Set();
    this._localDepth = 0;

    this.interactionMode = 'browse';
    this._visible = true;
    this._surfaceVisible = true;
    this._layoutJob = null;
    this._alpha = 0;
    this._fitOnSettle = false;
    this._layoutMetrics = {steps:0, frames:0, maxFrameMs:0, computeMs:0, interactions:0};
    this.activeId = null;

    // Camera state (transform = current rendered; _camTarget = smooth target; _panVel = coast velocity)
    this.transform = {x:0, y:0, scale:1};
    this._camTarget = {x:0, y:0, scale:1};
    this._camAnimating = false;
    this._panVel = {vx:0, vy:0};
    this._fitScale = 1;
    this._lastFrameTime = 0;

    this.width = 0;
    this.height = 0;
    this._listeners = [];
    this._pointers = new Map();
    this._gesture = null;
    this._dragNode = null;
    this._frame = null;
    this._destroyed = false;
    this._userView = false;
    this._instance = ++nextInstance;
    this._nextDescription = 0;

    const existingStyle = this.document.querySelector('style[data-axiom-graph]');
    if (!existingStyle) {
      const style = this.document.createElement('style');
      style.setAttribute('data-axiom-graph', '');
      style.textContent = GRAPH_CSS;
      (this.document.head || this.document.documentElement).appendChild(style);
    } else if (existingStyle.textContent !== GRAPH_CSS) {
      existingStyle.textContent = GRAPH_CSS;
    }

    this.root = this.document.createElement('div');
    this.root.className = 'axiom-graph';
    this.svg = svgElement(this.document, 'svg', {
      role:'group', tabindex:'0',
      'aria-label':'Linked note graph',
      'aria-describedby':`ag-instructions-${this._instance}`,
    });

    // World-locked micro-dot drafting grid pattern
    const patternId = `ag-grid-${this._instance}`;
    const defs = svgElement(this.document, 'defs');
    this.gridPattern = svgElement(this.document, 'pattern', {
      id:patternId, width:'24', height:'24', patternUnits:'userSpaceOnUse',
    });
    this.gridDot = svgElement(this.document, 'circle', {cx:'12', cy:'12', r:'0.95', class:'ag-grid-dot'});
    this.gridPattern.appendChild(this.gridDot);
    defs.appendChild(this.gridPattern);
    this.gridRect = svgElement(this.document, 'rect', {
      class:'ag-grid-rect', width:'100%', height:'100%', fill:`url(#${patternId})`, 'aria-hidden':'true',
    });

    this.world = svgElement(this.document, 'g');
    this.edgeLayer = svgElement(this.document, 'g', {'aria-hidden':'true'});
    this.nodeLayer = svgElement(this.document, 'g');
    this.world.append(this.edgeLayer, this.nodeLayer);
    this.svg.append(defs, this.gridRect, this.world);

    this.empty = this.document.createElement('div');
    this.empty.className = 'ag-empty';
    this.empty.textContent = 'Your ideas will connect here.\nCreate a note and add a [[link]] to another note.';
    this.instructions = this.document.createElement('div');
    this.instructions.id = `ag-instructions-${this._instance}`;
    this.instructions.className = 'ag-sr';
    this._updateInstructions();
    this.status = this.document.createElement('div');
    this.status.className = 'ag-sr';
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');

    // Unified non-overlapping top HUD stack (hosts external quick tools + PDF focus bar)
    this.hudTop = this.document.createElement('div');
    this.hudTop.className = 'ag-hud-top';
    this.hudSlot = this.document.createElement('div');
    this.hudSlot.className = 'ag-hud-slot';

    this.focusBar = this.document.createElement('div');
    this.focusBar.className = 'ag-focus-bar';
    this.focusBar.hidden = true;
    this.focusLabel = this.document.createElement('span');
    this.focusLabel.className = 'ag-focus-label';
    this.clearFocusButton = this.document.createElement('button');
    this.clearFocusButton.type = 'button';
    this.clearFocusButton.className = 'ag-clear-focus';
    this.clearFocusButton.textContent = 'Clear focus';
    this.clearFocusButton.setAttribute('aria-label', 'Clear PDF graph focus');
    this.clearFocusButton.title = 'Show all connections (Escape)';
    this.focusBar.append(this.focusLabel, this.clearFocusButton);
    this.hudTop.append(this.hudSlot, this.focusBar);

    // Theme-native floating inspector pill
    this.inspector = this.document.createElement('div');
    this.inspector.className = 'ag-inspector';
    this.inspector.hidden = true;
    this.inspector.setAttribute('aria-hidden', 'true');
    const inspHead = this.document.createElement('div');
    inspHead.className = 'ag-inspector-head';
    this._inspTitle = this.document.createElement('span');
    this._inspTitle.className = 'ag-inspector-title';
    this._inspKind = this.document.createElement('span');
    this._inspKind.className = 'ag-inspector-kind';
    inspHead.append(this._inspTitle, this._inspKind);
    this._inspMeta = this.document.createElement('div');
    this._inspMeta.className = 'ag-inspector-meta';
    this._inspHint = this.document.createElement('div');
    this._inspHint.className = 'ag-inspector-hint';
    this.inspector.append(inspHead, this._inspMeta, this._inspHint);

    this.root.append(this.svg, this.empty, this.instructions, this.status, this.hudTop, this.inspector);
    container.appendChild(this.root);

    this._listen(this.clearFocusButton, 'click', () => { this.clearFocus(); this.svg.focus({preventScroll:true}); });
    this._listen(this.document, 'visibilitychange', () => this._ensureLoop());
    this._listen(this.svg, 'pointerdown', event => this._pointerDown(event));
    this._listen(this.svg, 'pointermove', event => this._pointerMove(event));
    this._listen(this.svg, 'pointerup', event => this._pointerUp(event, false));
    this._listen(this.svg, 'pointercancel', event => this._pointerUp(event, true));
    this._listen(this.svg, 'pointerleave', () => {
      if (!this._dragNode && !this._externalHoverId) this.clearSpotlight();
    });
    this._listen(this.svg, 'focusin', event => {
      const id = this._nodeId(event.target);
      if (id !== null) this._applySpotlight(id, {showInspector:true});
    });
    this._listen(this.svg, 'focusout', event => {
      if (!this.svg.contains(event.relatedTarget) && !this._externalHoverId) this.clearSpotlight();
    });
    this._listen(this.svg, 'lostpointercapture', event => {
      if (this._pointers.has(event.pointerId)) this._pointerUp(event, true);
    });
    this._listen(this.svg, 'wheel', event => {
      event.preventDefault();
      const multiplier = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? this.height : 1;
      const factor = Math.exp(-clamp(event.deltaY * multiplier, -300, 300) * .0022);
      this._zoom(factor, this._point(event), {animate:true});
    }, {passive:false});
    this._listen(this.svg, 'keydown', event => this._keyDown(event));
    // Assistive technologies can activate an SVG role=button using a synthetic click.
    this._listen(this.svg, 'click', event => {
      if (event.detail === 0 && !this._pointers.size) {
        const id = this._nodeId(event.target);
        if (id !== null) this._open(id);
        else this.clearFocus();
      }
    });
    // Right-click on a node toggles explicit Pin/Unpin in browse mode
    this._listen(this.svg, 'contextmenu', event => {
      event.preventDefault();
      if (this.interactionMode !== 'browse') return;
      const id = this._nodeId(event.target);
      if (id === null) return;
      const pos = this.positions.get(id);
      if (!pos) return;
      pos.pinned = !pos.pinned;
      if (!pos.pinned) this._reheat(0.32);
      this._styleNode(id);
      if (this._spotlightId === id) this._positionInspector(id);
      this._emitPinsChange();
    });
    if (this.window.ResizeObserver) {
      this._observer = new this.window.ResizeObserver(() => this._resize());
      this._observer.observe(this.root);
    } else {
      this._listen(this.window, 'resize', () => this._resize());
    }
    this._resize();
  }

  _reducedMotion() {
    return Boolean(this.window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  }

  _listen(target, type, callback, options) {
    target.addEventListener(type, callback, options);
    this._listeners.push(() => target.removeEventListener(type, callback, options));
  }

  _cleanData(data) {
    const nodes = [];
    const ids = new Set();
    for (const value of Array.isArray(data?.nodes) ? data.nodes : []) {
      if (!value || value.id == null) continue;
      const id = String(value.id);
      if (ids.has(id)) continue;
      ids.add(id);
      nodes.push({id, title:String(value.title ?? id), missing:Boolean(value.missing), ...(GRAPH_NODE_KINDS.has(value.kind)?{kind:value.kind}:{})});
    }
    const edges = [];
    const seen = new Map();
    const directedPairs = new Set();
    const reciprocalKeys = new Set();
    for (const value of Array.isArray(data?.edges) ? data.edges : []) {
      if (!value || value.source == null || value.target == null) continue;
      const source = String(value.source), target = String(value.target);
      if (!ids.has(source) || !ids.has(target) || source === target) continue;
      const dirKey = source + '\0' + target;
      const revKey = target + '\0' + source;
      if (directedPairs.has(revKey)) reciprocalKeys.add(edgeKey(source, target));
      directedPairs.add(dirKey);
      const key = edgeKey(source, target);
      const previous = seen.get(key);
      if (previous) {
        if (value.kind === 'pdf-origin') previous.kind = 'pdf-origin';
        continue;
      }
      const edge = {source, target, ...(value.kind === 'pdf-origin' ? {kind:'pdf-origin'} : {})};
      seen.set(key, edge);
      edges.push(edge);
    }
    return {nodes, edges, directedPairs, reciprocalKeys};
  }

  _computeSubgraph() {
    if (!this._localDepth || !this.activeId || !this._allAdjacency.has(this.activeId)) {
      return {nodes:this._allNodes, edges:this._allEdges};
    }
    const allowed = new Set([this.activeId]);
    const queue = [{id:this.activeId, depth:0}];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const {id, depth} = queue[cursor];
      if (depth >= this._localDepth) continue;
      for (const neighbour of this._allAdjacency.get(id) || []) {
        if (allowed.has(neighbour)) continue;
        allowed.add(neighbour);
        queue.push({id:neighbour, depth:depth + 1});
      }
    }
    return {
      nodes:this._allNodes.filter(node => allowed.has(node.id)),
      edges:this._allEdges.filter(edge => allowed.has(edge.source) && allowed.has(edge.target)),
    };
  }

  setData(data, activeId = null) {
    if (this._destroyed) return;
    const cleaned = this._cleanData(data);
    this._allNodes = cleaned.nodes;
    this._allEdges = cleaned.edges;
    this._reciprocalKeys = cleaned.reciprocalKeys;
    this._allAdjacency = new Map(this._allNodes.map(node => [node.id, new Set()]));
    this._inDegree = new Map(this._allNodes.map(node => [node.id, 0]));
    this._outDegree = new Map(this._allNodes.map(node => [node.id, 0]));
    for (const pair of cleaned.directedPairs) {
      const sep = pair.indexOf('\0');
      const src = pair.slice(0, sep), dst = pair.slice(sep + 1);
      this._outDegree.set(src, (this._outDegree.get(src) || 0) + 1);
      this._inDegree.set(dst, (this._inDegree.get(dst) || 0) + 1);
    }
    for (const edge of this._allEdges) {
      this._allAdjacency.get(edge.source).add(edge.target);
      this._allAdjacency.get(edge.target).add(edge.source);
    }
    this.activeId = activeId == null ? null : String(activeId);
    this._applyVisibleSubgraph({initial:this.nodes.length === 0});
  }

  _applyVisibleSubgraph({initial = false, animateFit = false} = {}) {
    const sub = this._computeSubgraph();
    const present = new Set(sub.nodes.map(node => node.id));
    const topologyChanged = present.size !== this.nodeById.size || sub.edges.length !== this._edgeParts.size ||
      sub.nodes.some(node => !this.nodeById.has(node.id)) ||
      sub.edges.some(edge => !this._edgeParts.has(edgeKey(edge.source, edge.target)));
    this.nodes = sub.nodes;
    this.edges = sub.edges;
    this.nodeById = new Map(this.nodes.map(node => [node.id, node]));
    this.adjacency = new Map(this.nodes.map(node => [node.id, new Set()]));
    for (const edge of this.edges) {
      this.adjacency.get(edge.source).add(edge.target);
      this.adjacency.get(edge.target).add(edge.source);
    }
    const allIds = new Set(this._allNodes.map(node => node.id));
    for (const id of this.positions.keys()) if (!allIds.has(id)) this.positions.delete(id);
    const established = new Set(this.positions.keys());
    const sorted = this.nodes.filter(node => !this.positions.has(node.id)).sort((a, b) => a.id.localeCompare(b.id));
    sorted.forEach((node, index) => {
      const savedPin = this._savedPins.get(node.id);
      if (savedPin) {
        this.positions.set(node.id, {x:savedPin.x, y:savedPin.y, vx:0, vy:0, pinned:true});
        return;
      }
      const seed = hash(node.id);
      const angle = index * 2.399963229728653 + (seed % 628) / 100;
      const radius = 58 + 28 * Math.sqrt(established.size + index + 1);
      let x = Math.cos(angle) * radius, y = Math.sin(angle) * radius, count = 0, sumX = 0, sumY = 0;
      for (const id of this.adjacency.get(node.id)) {
        if (!established.has(id)) continue;
        const position = this.positions.get(id);
        sumX += position.x; sumY += position.y; count++;
      }
      if (count) { x = sumX / count + Math.cos(angle) * 108; y = sumY / count + Math.sin(angle) * 108; }
      this.positions.set(node.id, {x, y, vx:0, vy:0, pinned:false});
    });
    this._computeFocus();
    this._recomputeFilterMatches();
    if (this._spotlightId && !this.nodeById.has(this._spotlightId)) this.clearSpotlight();
    this._renderElements();
    this.empty.hidden = this.nodes.length > 0;
    this._updateStatus();
    if (initial || animateFit) {
      if (initial) this._userView = false;
      this._fit(false, {animate:animateFit, notifyZoom:Boolean(animateFit && this.nodes.length > 0)});
    }
    if (topologyChanged && this.nodes.length) {
      this._startLayout((initial || animateFit) && !this._userView);
    } else if (!this.nodes.length) {
      this._stopLayout();
    }
  }

  _nodeRadius(node) {
    if (GRAPH_NODE_KINDS.has(node.kind)) return 10;
    if (node.missing) return 5.2;
    const deg = this.adjacency.get(node.id)?.size || 0;
    const base = 5.5 + Math.min(6.0, Math.sqrt(deg) * 1.9);
    return node.id === this.activeId ? Math.max(8.5, base + 1.4) : base;
  }

  _isHub(id) {
    const deg = this.adjacency.get(id)?.size || 0;
    return deg >= 4;
  }

  _renderElements() {
    for (const [id, element] of this.nodeElements) if (!this.nodeById.has(id)) {
      if (this.document.activeElement === element) this.svg.focus({preventScroll:true});
      element.remove(); this.nodeElements.delete(id); this._nodeParts.delete(id);
    }
    const edgeKeys = new Set();
    this._incidentEdges = new Map(this.nodes.map(node => [node.id, []]));
    this.edgeElements = this.edges.map(edge => {
      const key = edgeKey(edge.source, edge.target);
      edgeKeys.add(key);
      let parts = this._edgeParts.get(key);
      if (!parts) {
        const element = svgElement(this.document, 'path', {class:'ag-edge'});
        const arrow = svgElement(this.document, 'path', {class:'ag-edge-arrow'});
        this.edgeLayer.append(element, arrow);
        parts = {element, arrow, edge, key, curveSign:(hash(key) & 1) ? 1 : -1};
        this._edgeParts.set(key, parts);
      }
      parts.edge = edge;
      this._styleEdge(parts);
      this._drawEdge(parts);
      this._incidentEdges.get(edge.source).push(parts);
      this._incidentEdges.get(edge.target).push(parts);
      return parts;
    });
    for (const [key, parts] of this._edgeParts) if (!edgeKeys.has(key)) {
      parts.element.remove(); parts.arrow.remove(); this._edgeParts.delete(key);
    }
    for (const node of this.nodes) {
      let parts = this._nodeParts.get(node.id);
      if (!parts) {
        const descriptionId = `ag-description-${this._instance}-${this._nextDescription++}`;
        const group = svgElement(this.document, 'g', {'data-node-id':node.id, role:'button', tabindex:'0', 'aria-describedby':descriptionId});
        const visual = svgElement(this.document, 'g', {class:'ag-visual'});
        const hit = svgElement(this.document, 'circle', {class:'ag-hit', r:24});
        const halo = svgElement(this.document, 'circle', {class:'ag-halo', r:19});
        const pinRing = svgElement(this.document, 'circle', {class:'ag-pin-ring', r:13});
        const label = svgElement(this.document, 'text', {class:'ag-label', y:25, 'aria-hidden':'true'});
        visual.append(halo, pinRing);
        parts = {
          group,
          visual,
          title:svgElement(this.document, 'title'),
          description:svgElement(this.document, 'desc', {id:descriptionId}),
          hit,
          halo,
          pinRing,
          label,
        };
        group.append(parts.title, parts.description, parts.hit, parts.visual, parts.label);
        this.nodeLayer.appendChild(group);
        this.nodeElements.set(node.id, group);
        this._nodeParts.set(node.id, parts);
      }
      if (!parts.core || parts.kind !== node.kind) {
        parts.core?.remove(); parts.fold?.remove(); parts.fold = null;
        parts.kind = node.kind;
        const corePath = nodeCorePath(node.kind);
        parts.core = corePath
          ? svgElement(this.document, 'path', {class:'ag-core', d:corePath})
          : svgElement(this.document, 'circle', {class:'ag-core'});
        parts.visual.appendChild(parts.core);
        const detailPath = nodeDetailPath(node.kind);
        if (detailPath) {
          parts.fold = svgElement(this.document, 'path', {class:'ag-document-fold', d:detailPath});
          parts.visual.appendChild(parts.fold);
        }
      }
      const title = node.title || 'Untitled';
      if (parts.title.textContent !== title) {
        parts.title.textContent = title;
        const letters = Array.from(title);
        parts.label.textContent = letters.length > 26 ? `${letters.slice(0, 24).join('')}…` : title;
      }
      const neighbours = this.adjacency.get(node.id);
      const names = [];
      for (const id of neighbours) { if (names.length === 20) break; names.push(this.nodeById.get(id).title || 'Untitled'); }
      const description = names.length ? `Linked to ${names.join(', ')}${neighbours.size > 20 ? `, and ${neighbours.size - 20} more notes` : ''}.` : 'No links to other notes.';
      if (parts.description.textContent !== description) parts.description.textContent = description;
      this._styleNode(node.id);
      this._drawNode(node.id);
    }
    this._updateFocusBar();
    this._syncGraphRootClasses();
    this._drawTransform();
  }

  _syncGraphRootClasses() {
    const spotlightActive = !this.focusId && this._spotlightId !== null && this.nodeById.has(this._spotlightId);
    const filterActive = !this.focusId && this._filterQuery.length > 0;
    this.root.classList.toggle('has-spotlight', spotlightActive);
    this.root.classList.toggle('has-filter', filterActive);
  }

  _styleNode(id) {
    const node = this.nodeById.get(id), parts = this._nodeParts.get(id);
    if (!node || !parts) return;
    const active = id === this.activeId;
    const focused = id === this.focusId;
    const connected = this.focusDistances.has(id);
    const pinned = Boolean(this.positions.get(id)?.pinned);
    const dragging = id === this._dragNode;
    const spotlightActive = !this.focusId && this._spotlightId !== null;
    const isSpotlightOrigin = spotlightActive && id === this._spotlightId;
    const isSpotlight = spotlightActive && (isSpotlightOrigin || this._spotlightNeighbors.has(id));
    const isFilterMatch = !this.focusId && this._filterQuery.length > 0 && this._filterMatches.has(id);
    const isHub = this._isHub(id);
    const r = this._nodeRadius(node);

    setAttribute(parts.group, 'class',
      `ag-node${active ? ' is-active' : ''}${node.missing ? ' is-missing' : ''}${node.kind ? ' ag-' + node.kind : ''}` +
      `${this.focusId ? (connected ? ' is-connected' : ' is-dimmed') : ''}${focused ? ' is-focus-origin' : ''}` +
      `${isSpotlight ? ' is-spotlight' : ''}${isSpotlightOrigin ? ' is-spotlight-origin' : ''}` +
      `${isFilterMatch ? ' is-filter-match' : ''}${isHub ? ' is-hub' : ''}${pinned ? ' is-pinned' : ''}${dragging ? ' is-dragging' : ''}`
    );
    const action = this.interactionMode === 'delete' ? 'delete' : node.kind === 'pdf' ? 'focus connections and open annotated PDF' : node.missing ? 'create linked note' : node.kind === 'annotation' ? 'open Annotation Note' : node.kind === 'beamer' ? 'open Beamer presentation' : node.kind === 'render' ? 'open Render document' : 'open note';
    setAttribute(parts.group, 'aria-label', `${node.title || 'Untitled'}, ${action}${active ? ', current note' : ''}${focused ? ', focused PDF' : ''}${pinned ? ', pinned' : ''}`);
    if (active) setAttribute(parts.group, 'aria-current', 'true'); else parts.group.removeAttribute('aria-current');
    if (node.kind === 'pdf' && this.interactionMode === 'browse') setAttribute(parts.group, 'aria-pressed', String(focused)); else parts.group.removeAttribute('aria-pressed');
    if (connected && this.focusId) setAttribute(parts.group, 'data-focus-distance', this.focusDistances.get(id)); else parts.group.removeAttribute('data-focus-distance');
    if (!node.kind) setAttribute(parts.core, 'r', r.toFixed(2));
    setAttribute(parts.halo, 'r', (r + 12.5).toFixed(2));
    setAttribute(parts.pinRing, 'r', (r + 4.8).toFixed(2));
    if (!parts.directCoordinates) setAttribute(parts.label, 'y', (r + 16.5).toFixed(1));
  }

  _styleEdge({element, edge}) {
    const connected = this.focusDistances.has(edge.source) && this.focusDistances.has(edge.target);
    const spotlightActive = !this.focusId && this._spotlightId !== null;
    const isSpotlight = spotlightActive && (edge.source === this._spotlightId || edge.target === this._spotlightId);
    const isFilterMatch = !this.focusId && this._filterQuery.length > 0 && this._filterMatches.has(edge.source) && this._filterMatches.has(edge.target);
    const isActive = edge.source === this.activeId || edge.target === this.activeId;
    setAttribute(element, 'class',
      `ag-edge${edge.kind === 'pdf-origin' ? ' is-pdf-origin' : ''}${isActive ? ' is-active' : ''}` +
      `${isSpotlight ? ' is-spotlight' : ''}${isFilterMatch ? ' is-filter-match' : ''}` +
      `${this.focusId ? (connected ? ' is-connected' : ' is-dimmed') : ''}`
    );
  }

  setActiveId(id) {
    id = id == null ? null : String(id);
    if (this._destroyed || id === this.activeId) return;
    const previous = this.activeId;
    this.activeId = id;
    if (this._localDepth > 0) {
      this._applyVisibleSubgraph({animateFit:true});
      return;
    }
    this._styleNode(previous); this._styleNode(id);
    for (const parts of this._incidentEdges.get(previous) || []) this._styleEdge(parts);
    for (const parts of this._incidentEdges.get(id) || []) this._styleEdge(parts);
  }

  getNode(id) {
    const key = String(id);
    const node = this.nodeById.get(key) || this._allNodes.find(n => n.id === key);
    return node ? {...node} : null;
  }

  // Orthogonal hover / tray / keyboard spotlight (yields cleanly to PDF focusNode)
  setSpotlight(id) {
    if (this._destroyed) return;
    const key = id == null ? null : String(id);
    this._externalHoverId = key;
    if (!key || !this.nodeById.has(key)) {
      this._applySpotlight(null, {showInspector:false});
    } else {
      this._applySpotlight(key, {showInspector:true});
    }
  }

  clearSpotlight() {
    this._externalHoverId = null;
    this._applySpotlight(null, {showInspector:false});
  }

  _applySpotlight(id, {showInspector = true} = {}) {
    if (this._destroyed) return;
    const next = id !== null && this.nodeById.has(id) ? id : null;
    if (next === this._spotlightId) {
      if (next && showInspector) this._positionInspector(next);
      else if (!showInspector) this._hideInspector();
      return;
    }
    const touchedNodes = new Set();
    const touchedEdges = new Set();
    if (this._spotlightId) {
      touchedNodes.add(this._spotlightId);
      for (const n of this._spotlightNeighbors) touchedNodes.add(n);
      for (const e of this._incidentEdges.get(this._spotlightId) || []) touchedEdges.add(e);
    }
    this._spotlightId = next;
    this._spotlightNeighbors = next ? new Set(this.adjacency.get(next) || []) : new Set();
    if (next) {
      touchedNodes.add(next);
      for (const n of this._spotlightNeighbors) touchedNodes.add(n);
      for (const e of this._incidentEdges.get(next) || []) touchedEdges.add(e);
    }
    this._syncGraphRootClasses();
    for (const nodeId of touchedNodes) this._styleNode(nodeId);
    for (const edge of touchedEdges) this._styleEdge(edge);
    if (next && showInspector && !this._dragNode) this._positionInspector(next);
    else this._hideInspector();
  }

  _hideInspector() {
    this.inspector.classList.remove('is-visible');
    this.inspector.hidden = true;
  }

  _positionInspector(id) {
    const node = this.nodeById.get(id), pos = this.positions.get(id);
    if (!node || !pos || !this.width || !this.height) { this._hideInspector(); return; }
    const sx = pos.x * this.transform.scale + this.transform.x;
    const sy = pos.y * this.transform.scale + this.transform.y;
    const inDeg = this._inDegree.get(id) || 0;
    const outDeg = this._outDegree.get(id) || 0;
    const totalDeg = this._allAdjacency.get(id)?.size || 0;
    const pinned = Boolean(pos.pinned);
    const kindText = node.missing ? 'Unwritten' : node.kind === 'pdf' ? 'PDF' : node.kind === 'annotation' ? 'Annotation' : node.kind === 'beamer' ? 'Beamer' : node.kind === 'render' ? 'Render' : 'Note';
    this._inspTitle.textContent = node.title || 'Untitled';
    this._inspKind.textContent = kindText;
    const parts = [totalDeg === 0 ? 'Isolated note' : `${totalDeg} ${totalDeg === 1 ? 'link' : 'links'} (${inDeg} in · ${outDeg} out)`];
    if (pinned) parts.push('Pinned');
    this._inspMeta.textContent = parts.join(' · ');
    const deleting = this.interactionMode === 'delete';
    this.inspector.classList.toggle('is-delete', deleting);
    this._inspHint.textContent = deleting
      ? (node.missing ? 'Not yet created' : 'Click once to delete · Undo available')
      : (node.missing ? (pinned ? 'Click to create · Drag to reposition · Right-click to unpin' : 'Click to create · Drag to arrange · Right-click to pin') : (pinned ? 'Click to open · Drag to reposition · Right-click to unpin' : 'Click to open · Drag to arrange · Right-click to pin'));
    this.inspector.hidden = false;
    const cardW = this.inspector.offsetWidth || 210;
    const cardH = this.inspector.offsetHeight || 62;
    const margin = 10;
    const left = clamp(sx - cardW / 2, margin, Math.max(margin, this.width - cardW - margin));
    const above = sy - cardH - 22;
    const top = above >= 46 ? above : clamp(sy + 26, margin, Math.max(margin, this.height - cardH - margin));
    this.inspector.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    this.inspector.classList.add('is-visible');
  }

  // Filter & Local Depth exploration (Option 1A)
  _recomputeFilterMatches() {
    this._filterMatches.clear();
    const q = this._filterQuery;
    if (q) {
      for (const node of this.nodes) {
        if ((node.title || '').toLowerCase().includes(q)) this._filterMatches.add(node.id);
      }
    }
    this.onFilterState({
      query:this._filterQuery,
      matchCount:this._filterMatches.size,
      visibleCount:this.nodes.length,
      totalCount:this._allNodes.length,
      localDepth:this._localDepth,
    });
  }

  setFilterQuery(query) {
    if (this._destroyed) return {matchCount:0, totalCount:this._allNodes.length};
    const next = String(query || '').trim().toLowerCase();
    if (next === this._filterQuery) {
      return {matchCount:this._filterMatches.size, totalCount:this._allNodes.length};
    }
    this._filterQuery = next;
    this._recomputeFilterMatches();
    this._syncGraphRootClasses();
    for (const node of this.nodes) this._styleNode(node.id);
    for (const edge of this.edgeElements) this._styleEdge(edge);
    return {matchCount:this._filterMatches.size, totalCount:this._allNodes.length};
  }

  focusFirstMatch() {
    if (!this._filterMatches.size) return false;
    const firstId = this.nodes.find(n => this._filterMatches.has(n.id))?.id;
    if (!firstId) return false;
    this.centerOnNode(firstId, {animate:true});
    this._applySpotlight(firstId, {showInspector:true});
    return true;
  }

  setLocalDepth(depth) {
    const next = [0, 1, 2].includes(Number(depth)) ? Number(depth) : 0;
    if (this._destroyed || next === this._localDepth) return;
    this._localDepth = next;
    this._userView = false;
    this._applyVisibleSubgraph({animateFit:true});
  }

  getLocalDepth() { return this._localDepth; }

  getPinnedPositions() {
    const out = {};
    for (const [id, pin] of this._savedPins) out[id] = {x: roundPin(pin.x), y: roundPin(pin.y)};
    for (const [id, pos] of this.positions) {
      if (pos.pinned) out[id] = {x: roundPin(pos.x), y: roundPin(pos.y)};
      else delete out[id];
    }
    return normalizeGraphPins(out);
  }

  _emitPinsChange() {
    if (this._destroyed) return;
    const next = this.getPinnedPositions();
    this._savedPins = new Map(Object.entries(next));
    try { this.onPinsChange(next); } catch {}
  }

  setPinnedPositions(pins) {
    if (this._destroyed) return;
    const clean = normalizeGraphPins(pins);
    this._savedPins = new Map(Object.entries(clean));
    let anyUnpinned = false, anyMoved = false;
    for (const [id, pos] of this.positions) {
      const saved = this._savedPins.get(id);
      if (saved) {
        if (!pos.pinned || Math.abs(pos.x - saved.x) > 0.01 || Math.abs(pos.y - saved.y) > 0.01) {
          pos.x = saved.x; pos.y = saved.y; pos.vx = 0; pos.vy = 0; pos.pinned = true;
          anyMoved = true;
          this._styleNode(id);
          if (this.nodeById.has(id)) this._draw(id);
        }
      } else if (pos.pinned) {
        pos.pinned = false;
        anyUnpinned = true;
        this._styleNode(id);
      }
    }
    if (anyUnpinned) this._reheat(0.32);
    if ((anyMoved || anyUnpinned) && this._spotlightId) this._positionInspector(this._spotlightId);
  }

  rebalance() {
    if (this._destroyed || !this.nodes.length) return;
    const hadPins = this._savedPins.size > 0 || [...this.positions.values()].some(pos => pos.pinned);
    this._savedPins.clear();
    for (const pos of this.positions.values()) { pos.pinned = false; pos.vx = 0; pos.vy = 0; }
    for (const node of this.nodes) this._styleNode(node.id);
    if (hadPins) this._emitPinsChange();
    this._userView = false;
    this._reheat(0.88, {fitOnSettle:true});
  }

  centerOnNode(id, {animate = true, scale} = {}) {
    if (this._destroyed) return false;
    const pos = this.positions.get(String(id));
    if (!pos || !this.width || !this.height) return false;
    const targetScale = clamp(scale ?? Math.max(this.transform.scale, Math.min(1.15, this._fitScale * 1.15)), MIN_SCALE, MAX_SCALE);
    const target = {
      x:this.width / 2 - pos.x * targetScale,
      y:this.height / 2 - pos.y * targetScale,
      scale:targetScale,
    };
    this._userView = true;
    this._setCamera(target, {animate});
    return true;
  }

  // PDF Provenance Focus — 100% preserved contract for kind === 'pdf'
  _computeFocus() {
    this.focusDistances = new Map();
    if (this.nodeById.get(this.focusId)?.kind !== 'pdf') { this.focusId = null; return; }
    const queue = [this.focusId];
    this.focusDistances.set(this.focusId, 0);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor], next = this.focusDistances.get(id) + 1;
      for (const neighbour of this.adjacency.get(id) || []) {
        if (this.focusDistances.has(neighbour)) continue;
        this.focusDistances.set(neighbour, next);
        queue.push(neighbour);
      }
    }
  }

  focusNode(id) {
    id = String(id);
    if (this._destroyed || this.interactionMode !== 'browse' || this.nodeById.get(id)?.kind !== 'pdf') return false;
    if (this.focusId === id) return true;
    this.focusId = id;
    this._computeFocus(); this._refreshFocus();
    this.centerOnNode(id, {animate:true});
    return true;
  }

  clearFocus() {
    if (!this.focusId || this._destroyed) return;
    this.focusId = null;
    this.focusDistances.clear();
    this._refreshFocus();
  }

  _refreshFocus() {
    this._syncGraphRootClasses();
    for (const node of this.nodes) this._styleNode(node.id);
    for (const parts of this.edgeElements) this._styleEdge(parts);
    this._updateFocusBar(); this._updateStatus();
  }

  _updateFocusBar() {
    this.focusBar.hidden = !this.focusId;
    if (this.focusId) {
      const count = this.focusDistances.size - 1;
      this.focusLabel.textContent = `${this.nodeById.get(this.focusId)?.title || 'PDF'} · ${count} connected ${count === 1 ? 'item' : 'items'}`;
      this.focusLabel.title = this.focusLabel.textContent;
    }
  }

  _updateStatus() {
    const missing = this.nodes.filter(node => node.missing).length;
    this.status.textContent = `${this.nodes.length} ${this.nodes.length === 1 ? 'note' : 'notes'}, ${this.edges.length} ${this.edges.length === 1 ? 'link' : 'links'}${missing ? `, ${missing} not yet created` : ''}.${this.focusId ? ` Focused on ${this.nodeById.get(this.focusId)?.title}: ${this.focusDistances.size - 1} connected items, including indirect links. Press Escape or Clear focus to show all connections.` : ''}`;
  }

  _updateInstructions() {
    this.instructions.textContent = this.interactionMode === 'delete' ?
      'Delete mode: click a note, or focus it and press Enter, to delete it. Use Undo below the workspace to restore.' :
      'Select a note to open it. Select a PDF to focus its annotation notes and all directly or indirectly connected notes, and open the PDF. Press Escape, Clear focus, or the background to show all connections. Drag a note to rearrange it organically, right-click to pin or unpin, or drag the background to pan. Pinch or scroll to zoom. Use Tab to reach notes, arrow keys to move between them, and Enter or Space to open. Press 0 or F to fit the graph.';
  }

  setInteractionMode(mode) {
    const next = mode === 'delete' ? 'delete' : 'browse';
    if (this._destroyed || next === this.interactionMode) return;
    this.interactionMode = next;
    if (next === 'delete') this.clearFocus();
    this._updateInstructions();
    for (const node of this.nodes) this._styleNode(node.id);
    if (this._spotlightId) this._positionInspector(this._spotlightId);
  }

  setVisible(visible) {
    const changed = this._visible !== Boolean(visible);
    this._visible = Boolean(visible);
    if (!this._visible) {
      const prevDrag = this._dragNode;
      const prevGesture = this._gesture;
      this._dragNode = null;
      this._pointers?.clear?.();
      this._gesture = null;
      this.svg?.classList?.remove?.('is-moving');
      if (prevDrag) this._styleNode(prevDrag);
      this._finishInterruptedDrag(prevGesture, {reheat:false});
    } else {
      this._resize(changed);
    }
    this._ensureLoop();
  }

  _pauseLayout() {
    if (this._frame !== null) this.window.cancelAnimationFrame(this._frame);
    this._frame = null;
    this._lastFrameTime = 0;
  }

  _stopLayout() {
    this._pauseLayout();
    this._layoutJob = null;
    this._alpha = 0;
    this._camAnimating = false;
    this._panVel.vx = 0; this._panVel.vy = 0;
  }

  _needsLoop() {
    return Boolean(this._layoutJob) || this._camAnimating ||
      Math.abs(this._panVel.vx) > 0.15 || Math.abs(this._panVel.vy) > 0.15;
  }

  _ensureLoop() {
    if (this._destroyed || !this._visible || !this._surfaceVisible || this.document.hidden || !this._needsLoop()) {
      this._pauseLayout();
      return;
    }
    if (this._frame === null) {
      this._frame = this.window.requestAnimationFrame(ts => this._tick(ts));
    }
  }

  _buildLayoutJob(alpha, fitOnComplete) {
    const ids = this.nodes.map(node => node.id);
    const index = new Map(ids.map((id, i) => [id, i]));
    const points = ids.map(id => this.positions.get(id));
    const radii = this.nodes.map(n => this._nodeRadius(n));
    const labelHalfWidths = this.nodes.map(n => Math.min(26, Array.from(n.title || 'Untitled').length) * 3.15);
    const links = this.edges.map(edge => [index.get(edge.source), index.get(edge.target)]);
    this._alpha = Math.max(this._alpha, alpha);
    this._layoutJob = {
      ids, points, radii, labelHalfWidths, links,
      fitOnComplete:Boolean(fitOnComplete),
      task:null, drawing:false,
      largeGraph:ids.length >= 400,
      remainingLarge:Math.max(1, Math.round(LAYOUT_STEPS * clamp(alpha, 0.1, 1))),
      sinceDraw:0,
      drawEvery:ids.length >= 1000 ? 6 : 2,
      reducedMotion:this._reducedMotion(),
    };
  }

  _startLayout(fitOnComplete) {
    this._layoutMetrics = {steps:0, frames:0, maxFrameMs:0, computeMs:0, interactions:0};
    this._buildLayoutJob(1.0, fitOnComplete);
    this._ensureLoop();
  }

  _reheat(alpha = 0.42, {fitOnSettle = false} = {}) {
    if (!this.nodes.length || this._destroyed) return;
    const steps = Math.max(1, Math.round(LAYOUT_STEPS * clamp(alpha, 0.1, 1)));
    if (!this._layoutJob) {
      this._buildLayoutJob(alpha, fitOnSettle);
    } else {
      this._alpha = Math.max(this._alpha, alpha);
      this._layoutJob.remainingLarge = Math.max(this._layoutJob.remainingLarge, steps);
      if (fitOnSettle) this._layoutJob.fitOnComplete = true;
    }
    this._ensureLoop();
  }

  _tick(timestamp) {
    this._frame = null;
    if (this._destroyed || !this._visible || !this._surfaceVisible || this.document.hidden) return;
    const now = typeof timestamp === 'number' ? timestamp : this.window.performance.now();
    const dt = this._lastFrameTime ? clamp((now - this._lastFrameTime) / 1000, 0.004, 0.035) : 1 / 60;
    this._lastFrameTime = now;

    // 1. Pan coast inertia
    if (Math.abs(this._panVel.vx) > 0.15 || Math.abs(this._panVel.vy) > 0.15) {
      const decay = Math.pow(0.88, dt * 60);
      this.transform.x += this._panVel.vx * (dt * 60);
      this.transform.y += this._panVel.vy * (dt * 60);
      this._camTarget.x = this.transform.x;
      this._camTarget.y = this.transform.y;
      this._panVel.vx *= decay;
      this._panVel.vy *= decay;
      if (Math.abs(this._panVel.vx) <= 0.15) this._panVel.vx = 0;
      if (Math.abs(this._panVel.vy) <= 0.15) this._panVel.vy = 0;
      this._drawTransform();
    }

    // 2. Critically-damped camera interpolation
    if (this._camAnimating) {
      if (this._reducedMotion()) {
        this.transform = {...this._camTarget};
        this._camAnimating = false;
      } else {
        const ease = 1 - Math.exp(-dt * 15);
        this.transform.x += (this._camTarget.x - this.transform.x) * ease;
        this.transform.y += (this._camTarget.y - this.transform.y) * ease;
        this.transform.scale += (this._camTarget.scale - this.transform.scale) * ease;
        if (Math.abs(this._camTarget.x - this.transform.x) < 0.2 &&
            Math.abs(this._camTarget.y - this.transform.y) < 0.2 &&
            Math.abs(this._camTarget.scale - this.transform.scale) < 0.0005) {
          this.transform = {...this._camTarget};
          this._camAnimating = false;
        }
      }
      this._drawTransform();
      if (this._spotlightId && !this._dragNode && !this.inspector.hidden) this._positionInspector(this._spotlightId);
    }

    // 3. Spring-damped constellation physics
    const job = this._layoutJob;
    if (job) {
      const start = this.window.performance.now();
      const dragIdx = this._dragNode ? job.ids.indexOf(this._dragNode) : -1;
      if (!job.largeGraph && !job.reducedMotion) {
        // Silky 1-step-per-frame living spring simulation (< 400 nodes)
        for (const _ of layoutStep(job.points, job.links, dragIdx, this._alpha, this._layoutMetrics)) { /* step */ }
        applyLabelCollision(job.points, job.radii, job.labelHalfWidths, dragIdx, Math.min(1, this._alpha * 1.4));
        this._layoutMetrics.steps++;
        this._drawAllFast();
        if (!this._dragNode) this._alpha *= Math.pow(0.955, dt * 60);
        else this._alpha = Math.max(this._alpha * 0.992, 0.28);
        if (job.fitOnComplete && !this._userView && this._alpha < 0.45) {
          job.fitOnComplete = false;
          this._fit(false, {animate:true, notifyZoom:true});
        }
        if (!this._dragNode && this._alpha < 0.004) {
          this._layoutJob = null;
          this._alpha = 0;
        }
      } else {
        // Large graphs (>= 400 nodes) or reduced-motion: time-sliced generator
        do {
          if (!job.task) {
            const heat = job.largeGraph ? job.remainingLarge / LAYOUT_STEPS : this._alpha;
            job.task = job.drawing ? this._drawChunks() : layoutStep(job.points, job.links, dragIdx, heat, this._layoutMetrics);
          }
          if (job.task.next().done) {
            job.task = null;
            if (job.drawing) {
              job.drawing = false; job.sinceDraw = 0;
              if (!job.remainingLarge) {
                this._layoutJob = null; this._alpha = 0;
                if (job.fitOnComplete && !this._userView) this._fit(false, {animate:false, notifyZoom:true});
                break;
              }
            } else {
              if (!job.largeGraph) {
                applyLabelCollision(job.points, job.radii, job.labelHalfWidths, dragIdx, Math.min(1, this._alpha * 1.4));
                if (!this._dragNode) this._alpha *= 0.955;
                else this._alpha = Math.max(this._alpha * 0.992, 0.28);
              }
              job.remainingLarge--; job.sinceDraw++; this._layoutMetrics.steps++;
              if (!job.remainingLarge || (!job.largeGraph && !this._dragNode && this._alpha < 0.004)) {
                job.remainingLarge = 0;
                job.drawing = true;
              } else if (!job.reducedMotion && job.sinceDraw >= job.drawEvery) {
                job.drawing = true;
              }
            }
          }
        } while (this.window.performance.now() - start < FRAME_BUDGET_MS);
      }
      const elapsed = this.window.performance.now() - start;
      this._layoutMetrics.frames++;
      this._layoutMetrics.computeMs += elapsed;
      this._layoutMetrics.maxFrameMs = Math.max(this._layoutMetrics.maxFrameMs, elapsed);
      if (this._spotlightId && !this._dragNode && !this.inspector.hidden) this._positionInspector(this._spotlightId);
    }
    this._ensureLoop();
  }

  // Synchronous single-step hook used by deterministic numerical tests (graph-v27.test.mjs).
  _layoutStep(points, links, ids, heat) {
    const metrics = {interactions:0};
    for (const _ of layoutStep(points, links, ids.indexOf(this._dragNode), heat, metrics)) { /* drain one step */ }
    return metrics;
  }

  _drawEdge(parts) {
    const {element, arrow, edge, key, curveSign} = parts;
    const a = this.positions.get(edge.source), b = this.positions.get(edge.target);
    if (!a || !b) return;
    if (this.edges.length >= CURVE_EDGE_THRESHOLD) {
      setAttribute(element, 'd', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
      setAttribute(arrow, 'd', '');
      return;
    }
    const dx = b.x - a.x, dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) {
      setAttribute(element, 'd', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
      setAttribute(arrow, 'd', '');
      return;
    }
    const nx = -dy / dist, ny = dx / dist;
    const curvature = this._reciprocalKeys.has(key)
      ? clamp(dist * 0.14, 10, 32) * curveSign
      : clamp(dist * 0.085, 5, 22) * curveSign;
    const cx = (a.x + b.x) * 0.5 + nx * curvature;
    const cy = (a.y + b.y) * 0.5 + ny * curvature;
    setAttribute(element, 'd', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);

    // Subtle directional chevron at curve midpoint t=0.52 (tangent of quadratic Bezier is b - a at t=0.5)
    const t = 0.52, omt = 1 - t;
    const mx = omt * omt * a.x + 2 * omt * t * cx + t * t * b.x;
    const my = omt * omt * a.y + 2 * omt * t * cy + t * t * b.y;
    const tx = 2 * omt * (cx - a.x) + 2 * t * (b.x - cx);
    const ty = 2 * omt * (cy - a.y) + 2 * t * (b.y - cy);
    const td = Math.hypot(tx, ty) || 1;
    const ux = tx / td, uy = ty / td;
    const px = -uy, py = ux;
    const tipX = mx + ux * 4.2, tipY = my + uy * 4.2;
    const leftX = mx - ux * 2.6 + px * 2.8, leftY = my - uy * 2.6 + py * 2.8;
    const rightX = mx - ux * 2.6 - px * 2.8, rightY = my - uy * 2.6 - py * 2.8;
    setAttribute(arrow, 'd', `M${tipX.toFixed(1)} ${tipY.toFixed(1)}L${leftX.toFixed(1)} ${leftY.toFixed(1)}L${rightX.toFixed(1)} ${rightY.toFixed(1)}Z`);
  }

  _drawNode(id) {
    const point = this.positions.get(id), parts = this._nodeParts.get(id);
    if (!point || !parts) return;
    const direct = this.nodes.length >= DIRECT_COORDINATE_THRESHOLD;
    if (direct) {
      if (!parts.directCoordinates) parts.group.removeAttribute('transform');
      const x = Number(point.x.toFixed(2)), y = Number(point.y.toFixed(2));
      const number = value => value.toFixed(2);
      for (const circle of [parts.hit, parts.halo, parts.pinRing]) {
        setAttribute(circle, 'cx', number(x)); setAttribute(circle, 'cy', number(y));
      }
      if (GRAPH_NODE_KINDS.has(parts.kind)) {
        setAttribute(parts.core, 'd', nodeCorePath(parts.kind, x, y));
        if (parts.fold) setAttribute(parts.fold, 'd', nodeDetailPath(parts.kind, x, y));
      } else {
        setAttribute(parts.core, 'cx', number(x)); setAttribute(parts.core, 'cy', number(y));
      }
      const r = this._nodeRadius(this.nodeById.get(id) || {});
      setAttribute(parts.label, 'x', number(x)); setAttribute(parts.label, 'y', number(y + r + 16.5));
    } else {
      if (parts.directCoordinates) {
        for (const circle of [parts.hit, parts.halo, parts.pinRing, parts.core]) {
          circle.removeAttribute('cx'); circle.removeAttribute('cy');
        }
        parts.label.removeAttribute('x');
        const r = this._nodeRadius(this.nodeById.get(id) || {});
        setAttribute(parts.label, 'y', (r + 16.5).toFixed(1));
        if (GRAPH_NODE_KINDS.has(parts.kind)) {
          setAttribute(parts.core, 'd', nodeCorePath(parts.kind));
          if (parts.fold) setAttribute(parts.fold, 'd', nodeDetailPath(parts.kind));
        }
      }
      setAttribute(parts.group, 'transform', `translate(${point.x.toFixed(2)} ${point.y.toFixed(2)})`);
    }
    parts.directCoordinates = direct;
  }

  _drawAllFast() {
    for (let i = 0; i < this.edgeElements.length; i++) this._drawEdge(this.edgeElements[i]);
    for (let i = 0; i < this.nodes.length; i++) this._drawNode(this.nodes[i].id);
  }

  *_drawChunks() {
    for (let i = 0; i < this.edgeElements.length; i++) {
      this._drawEdge(this.edgeElements[i]);
      if (i % 64 === 63) yield;
    }
    for (let i = 0; i < this.nodes.length; i++) {
      this._drawNode(this.nodes[i].id);
      if (i % 96 === 95) yield;
    }
  }

  _draw(id = null) {
    if (id !== null) {
      this._drawNode(id);
      for (const edge of this._incidentEdges.get(id) || []) this._drawEdge(edge);
    } else for (const _ of this._drawChunks()) { /* immediate initial draw */ }
    this._drawTransform();
  }

  getPerformanceStats() {
    return {
      ...this._layoutMetrics,
      layoutPending:Boolean(this._layoutJob),
      frameScheduled:this._frame !== null,
      alpha:Number(this._alpha.toFixed(4)),
    };
  }

  _drawTransform() {
    const {x, y, scale} = this.transform;
    setAttribute(this.world, 'transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(4)})`);
    // Sync world-locked SVG dot grid pattern smoothly with pan/zoom, fading gently at low scale
    const gridScale = scale < 0.45 ? scale * 2 : scale;
    const dotOpacity = clamp((scale - 0.16) / 0.42, 0, 1);
    setAttribute(this.gridPattern, 'patternTransform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${gridScale.toFixed(4)})`);
    setAttribute(this.gridRect, 'opacity', dotOpacity.toFixed(3));
    this.root.classList.toggle('is-overview', this.nodes.length > 400 && scale < .6);
    this.root.classList.toggle('is-lod', this.nodes.length > 18 && scale < .72);
  }

  _setCamera(target, {animate = true, notifyZoom = true} = {}) {
    this._panVel.vx = 0; this._panVel.vy = 0;
    this._camTarget = {
      x:target.x,
      y:target.y,
      scale:clamp(target.scale, MIN_SCALE, MAX_SCALE),
    };
    if (!animate || this._reducedMotion()) {
      this.transform = {...this._camTarget};
      this._camAnimating = false;
      this._drawTransform();
    } else {
      this._camAnimating = true;
      this._ensureLoop();
    }
    if (notifyZoom && this._fitScale > 0) {
      this.onZoomChange(this._camTarget.scale / this._fitScale);
    }
  }

  _resize(force = false) {
    if (this._destroyed) return;
    const bounds = this.root.getBoundingClientRect();
    const wasVisible = this._surfaceVisible;
    this._surfaceVisible = bounds.width > 0 && bounds.height > 0 && this.root.isConnected !== false;
    if (!this._surfaceVisible) { this._pauseLayout(); return; }
    const width = Math.max(1, bounds.width || 300);
    const height = Math.max(1, bounds.height || 200);
    const oldWidth = this.width;
    const oldHeight = this.height;
    if (!force && wasVisible && width === oldWidth && height === oldHeight) {
      this._ensureLoop();
      return;
    }
    this.width = width;
    this.height = height;
    setAttribute(this.svg, 'viewBox', `0 0 ${width} ${height}`);
    if (oldWidth && oldHeight && this._userView) {
      this.transform.x += (width - oldWidth) / 2;
      this.transform.y += (height - oldHeight) / 2;
      this._camTarget.x = this.transform.x;
      this._camTarget.y = this.transform.y;
      this._drawTransform();
    } else this._fit(false, {animate:false});
    this._ensureLoop();
  }

  _computeFitTransform() {
    if (!this.nodes.length) return {x:this.width / 2, y:this.height / 2, scale:1};
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of this.nodes) {
      const point = this.positions.get(node.id);
      if (!point) continue;
      const halfLabel = Math.min(26, Array.from(node.title || 'Untitled').length) * 3.3;
      minX = Math.min(minX, point.x - Math.max(26, halfLabel));
      maxX = Math.max(maxX, point.x + Math.max(26, halfLabel));
      minY = Math.min(minY, point.y - 26);
      maxY = Math.max(maxY, point.y + 42);
    }
    const padX = Math.min(44, this.width * .1);
    const padTop = Math.min(54, this.height * .12);
    const padBottom = Math.min(54, this.height * .12);
    const scale = clamp(Math.min(
      (this.width - padX * 2) / Math.max(140, maxX - minX),
      (this.height - padTop - padBottom) / Math.max(120, maxY - minY),
    ), MIN_SCALE, 1.35);
    return {
      x:this.width / 2 - (minX + maxX) / 2 * scale,
      y:(padTop + (this.height - padBottom)) / 2 - (minY + maxY) / 2 * scale,
      scale,
    };
  }

  _fit(userAction, {animate = true, notifyZoom = userAction} = {}) {
    if (this._destroyed) return;
    if (userAction) this._userView = true;
    const target = this._computeFitTransform();
    this._fitScale = target.scale || 1;
    this._setCamera(target, {animate, notifyZoom:Boolean(notifyZoom)});
  }

  fit(options = {}) { this._fit(true, {animate:options?.animate !== false}); }
  zoomIn() { this._zoom(1.25, undefined, {animate:true}); }
  zoomOut() { this._zoom(1 / 1.25, undefined, {animate:true}); }

  /** Scale relative to natural fit scale while strictly preserving current viewport center pan. */
  setRelativeZoom(ratio, {animate = true} = {}) {
    if (this._destroyed) return 1;
    const base = this._camAnimating ? this._camTarget : this.transform;
    const desiredScale = clamp((this._fitScale || 1) * clamp(Number(ratio) || 1, 0.4, 3.5), MIN_SCALE, MAX_SCALE);
    const factor = desiredScale / Math.max(MIN_SCALE, base.scale);
    this._zoom(factor, {x:this.width / 2, y:this.height / 2}, {animate, notifyZoom:false});
    return this._camTarget.scale / (this._fitScale || 1);
  }

  _zoom(factor, center = {x:this.width / 2, y:this.height / 2}, {animate = false, notifyZoom = true} = {}) {
    if (this._destroyed) return;
    const base = this._camAnimating ? this._camTarget : this.transform;
    const oldScale = base.scale;
    const scale = clamp(oldScale * factor, MIN_SCALE, MAX_SCALE);
    const worldX = (center.x - base.x) / oldScale;
    const worldY = (center.y - base.y) / oldScale;
    this._userView = true;
    this._setCamera({x:center.x - worldX * scale, y:center.y - worldY * scale, scale}, {animate, notifyZoom});
  }

  _point(event) {
    const bounds = this.svg.getBoundingClientRect();
    return {
      x:(event.clientX - bounds.left) * this.width / Math.max(1, bounds.width),
      y:(event.clientY - bounds.top) * this.height / Math.max(1, bounds.height),
    };
  }

  _nodeId(target) {
    let element = target;
    let id = null;
    while (element && element !== this.svg) {
      if (element.hasAttribute?.('data-node-id')) id = element.getAttribute('data-node-id');
      element = element.parentNode;
    }
    return element === this.svg ? id : null;
  }

  _finishInterruptedDrag(gesture, {reheat = true} = {}) {
    if (this._destroyed || !gesture || gesture.mode !== 'drag' || !gesture.moved) return;
    const pos = this.positions.get(gesture.id);
    if (!pos) return;
    if (pos.pinned) this._emitPinsChange();
    if (reheat && this._visible) this._reheat(0.24);
  }

  _beginPinch() {
    const [a, b] = [...this._pointers.values()];
    if (!a || !b) return;
    const prevGesture = this._gesture;
    const prevDrag = this._dragNode;
    this._camAnimating = false;
    this._panVel.vx = 0; this._panVel.vy = 0;
    const midpoint = {x:(a.x + b.x) / 2, y:(a.y + b.y) / 2};
    this._gesture = {
      mode:'pinch', moved:true, distance:Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      scale:this.transform.scale,
      anchor:{x:(midpoint.x - this.transform.x) / this.transform.scale,
        y:(midpoint.y - this.transform.y) / this.transform.scale},
    };
    this._dragNode = null;
    if (prevDrag) this._styleNode(prevDrag);
    this._finishInterruptedDrag(prevGesture, {reheat:true});
  }

  _pointerDown(event) {
    if (event.button !== 0 && event.pointerType !== 'touch') return;
    event.preventDefault();
    this._camAnimating = false;
    this._panVel.vx = 0; this._panVel.vy = 0;
    this._camTarget = {...this.transform};
    const point = this._point(event);
    this._pointers.set(event.pointerId, point);
    try { this.svg.setPointerCapture(event.pointerId); } catch (_) { /* Detached pointer or older WebView. */ }
    if (this._pointers.size > 1) { this._beginPinch(); return; }
    const id = this._nodeId(event.target);
    const position = id === null ? null : this.positions.get(id);
    const now = this.window.performance.now();
    this._gesture = {
      mode:position ? 'drag' : 'pan', id, pointerId:event.pointerId,
      start:point, last:point, lastTime:now, velX:0, velY:0,
      position:position ? {x:position.x, y:position.y} : null,
      transform:{...this.transform}, moved:false, shiftPin:Boolean(event.shiftKey),
    };
    this._dragNode = position ? id : null;
    this.svg.classList.add('is-moving');
    if (position) {
      this._styleNode(id);
      this.nodeElements.get(id)?.focus({preventScroll:true});
    } else {
      this.svg.focus({preventScroll:true});
    }
  }

  _pointerMove(event) {
    const point = this._point(event);
    if (!this._pointers.has(event.pointerId) || !this._gesture) {
      // Hover spotlight & floating inspector when not actively dragging/panning
      if (event.pointerType !== 'touch' && !this._externalHoverId) {
        const hoverId = this._nodeId(event.target);
        this._applySpotlight(hoverId, {showInspector:hoverId !== null});
      }
      return;
    }
    this._pointers.set(event.pointerId, point);
    event.preventDefault();
    if (this._pointers.size > 1) {
      if (this._gesture.mode !== 'pinch') this._beginPinch();
      const [a, b] = [...this._pointers.values()];
      const gesture = this._gesture;
      const scale = clamp(gesture.scale * Math.hypot(a.x - b.x, a.y - b.y) / gesture.distance, MIN_SCALE, MAX_SCALE);
      this.transform = {
        x:(a.x + b.x) / 2 - gesture.anchor.x * scale,
        y:(a.y + b.y) / 2 - gesture.anchor.y * scale,
        scale,
      };
      this._camTarget = {...this.transform};
      this._userView = true;
      this._drawTransform();
      if (this._fitScale > 0) this.onZoomChange(scale / this._fitScale);
      return;
    }
    const gesture = this._gesture;
    if (gesture.pointerId !== event.pointerId) return;
    const dx = point.x - gesture.start.x;
    const dy = point.y - gesture.start.y;
    const now = this.window.performance.now();
    const dtMs = Math.max(4, now - gesture.lastTime);
    const stepX = point.x - gesture.last.x;
    const stepY = point.y - gesture.last.y;
    gesture.velX = gesture.velX * 0.6 + (stepX / dtMs) * 16.67 * 0.4;
    gesture.velY = gesture.velY * 0.6 + (stepY / dtMs) * 16.67 * 0.4;
    gesture.last = point;
    gesture.lastTime = now;
    if (Math.hypot(dx, dy) > 4) gesture.moved = true;
    if (!gesture.moved) return;
    this._hideInspector();
    if (gesture.mode === 'drag') {
      const position = this.positions.get(gesture.id);
      if (!position) return;
      position.x = gesture.position.x + dx / gesture.transform.scale;
      position.y = gesture.position.y + dy / gesture.transform.scale;
      position.vx = 0;
      position.vy = 0;
      if (gesture.shiftPin && this.interactionMode === 'browse' && !position.pinned) {
        position.pinned = true;
        this._styleNode(gesture.id);
      }
      this._userView = true;
      this._draw(gesture.id);
      // Elastic reheat pulls connected neighborhood organically along with dragged node
      this._reheat(0.42);
    } else if (gesture.mode === 'pan') {
      this.transform.x = gesture.transform.x + dx;
      this.transform.y = gesture.transform.y + dy;
      this._camTarget.x = this.transform.x;
      this._camTarget.y = this.transform.y;
      this._userView = true;
      this._drawTransform();
    }
  }

  _pointerUp(event, cancelled) {
    if (!this._pointers.has(event.pointerId)) return;
    const gesture = this._gesture;
    this._pointers.delete(event.pointerId);
    try {
      if (this.svg.hasPointerCapture(event.pointerId)) this.svg.releasePointerCapture(event.pointerId);
    } catch (_) { /* The browser may already have released capture. */ }
    const releasedId = this._dragNode;
    this._dragNode = null;
    if (releasedId) this._styleNode(releasedId);
    if (this._pointers.size >= 2) this._beginPinch();
    else if (this._pointers.size === 1) {
      const [pointerId, start] = [...this._pointers.entries()][0];
      this._gesture = {mode:'pan', pointerId, start:{...start}, last:{...start}, lastTime:this.window.performance.now(), velX:0, velY:0, transform:{...this.transform}, moved:true};
    } else {
      this._gesture = null;
      this.svg.classList.remove('is-moving');
      if (cancelled && gesture?.mode === 'drag') {
        this._finishInterruptedDrag(gesture, {reheat:true});
      } else if (!cancelled && gesture?.mode === 'drag') {
        if (!gesture.moved && gesture.pointerId === event.pointerId) {
          this._open(gesture.id);
        } else if (gesture.moved) {
          const pos = this.positions.get(gesture.id);
          if (pos && pos.pinned) {
            this._emitPinsChange();
          } else if (pos && !pos.pinned) {
            pos.vx = clamp(gesture.velX / Math.max(0.25, this.transform.scale) * 0.28, -5, 5);
            pos.vy = clamp(gesture.velY / Math.max(0.25, this.transform.scale) * 0.28, -5, 5);
          }
          // Gentle settle so neighbors & dragged node ease cleanly into equilibrium
          this._reheat(0.24);
        }
      } else if (!cancelled && gesture?.mode === 'pan') {
        if (!gesture.moved) this.clearFocus();
        else if (!this._reducedMotion() && Math.hypot(gesture.velX, gesture.velY) > 1.2) {
          this._panVel.vx = clamp(gesture.velX, -28, 28);
          this._panVel.vy = clamp(gesture.velY, -28, 28);
          this._ensureLoop();
        }
      }
    }
  }

  _open(id) {
    const node = this.nodeById.get(id);
    if (node?.kind === 'pdf' && this.interactionMode === 'browse') this.focusNode(id);
    if (node && typeof this.onOpen === 'function') this.onOpen(node.id, node.missing);
  }

  _keyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      if (this.focusId) { event.preventDefault(); this.clearFocus(); return; }
      if (this._spotlightId) { event.preventDefault(); this.clearSpotlight(); return; }
      return;
    }
    const id = this._nodeId(event.target);
    if (id !== null && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      if (!event.repeat) this._open(id);
      return;
    }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); this.zoomIn(); return; }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); this.zoomOut(); return; }
    if (event.key === '0' || event.key.toLowerCase() === 'f') { event.preventDefault(); this.fit(); return; }
    const direction = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[event.key];
    if (!direction) return;
    event.preventDefault();
    if (id !== null) {
      const origin = this.positions.get(id);
      let best = null;
      let bestScore = Infinity;
      for (const node of this.nodes) {
        if (node.id === id) continue;
        const point = this.positions.get(node.id);
        const dx = point.x - origin.x, dy = point.y - origin.y;
        const along = dx * direction[0] + dy * direction[1];
        if (along <= .01) continue;
        const across = Math.abs(dx * direction[1] - dy * direction[0]);
        const score = Math.hypot(dx, dy) + across * 2;
        if (score < bestScore) { bestScore = score; best = node.id; }
      }
      if (best !== null) this.nodeElements.get(best)?.focus({preventScroll:true});
    } else {
      const base = this._camAnimating ? this._camTarget : this.transform;
      this._userView = true;
      this._setCamera({x:base.x - direction[0] * 48, y:base.y - direction[1] * 48, scale:base.scale}, {animate:true, notifyZoom:false});
    }
  }

  getData() {
    return {
      nodes:this._allNodes.map(node => ({...node})),
      edges:this._allEdges.map(edge => ({...edge})),
      counts:{nodes:this._allNodes.length, links:this._allEdges.length, missing:this._allNodes.filter(node => node.missing).length},
    };
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopLayout();
    this._observer?.disconnect();
    for (const remove of this._listeners) remove();
    this._listeners = [];
    this._pointers.clear();
    this.positions.clear();
    this._savedPins.clear();
    this.nodeElements.clear();
    this.nodeById.clear(); this.adjacency.clear(); this._allAdjacency.clear();
    this._nodeParts.clear(); this._edgeParts.clear(); this._incidentEdges.clear();
    this.focusDistances.clear(); this._spotlightNeighbors.clear(); this._filterMatches.clear();
    this.nodes = []; this.edges = []; this._allNodes = []; this._allEdges = []; this.edgeElements = [];
    this.root.remove();
  }
}
