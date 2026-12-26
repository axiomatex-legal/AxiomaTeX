/** Pure vector geometry generators for TikZ-grade arrowheads, physics components,
 * 3D mathematical solids (with dashed hidden edges), vector hatching, smooth pen
 * curves, and non-destructive starter templates. Zero DOM dependencies so Canvas,
 * 350 DPI PNG, SVG, PDF, and TikZ share one exact geometric source of truth. */

export const DRAWING_ARROW_STYLES = Object.freeze(['none', 'stealth', 'filled', 'open', 'bar', 'dot']);
export const DRAWING_ARROW_MID_STYLES = Object.freeze(['none', 'forward', 'backward']);
export const DRAWING_HATCH_STYLES = Object.freeze(['none', 'diagonal', 'crosshatch']);

export const DRAWING_PHYSICS_SEGMENT_TYPES = Object.freeze([
  'spring',
  'resistor',
  'capacitor',
  'inductor',
  'battery',
  'ground',
  'hatched-plane',
]);

export const DRAWING_PHYSICS_BOX_TYPES = Object.freeze([
  'lens-convex',
  'lens-concave',
  'pulley',
  'charge-pos',
  'charge-neg',
  'field-in',
  'field-out',
  'point-dot',
]);

export const DRAWING_3D_SOLID_TYPES = Object.freeze([
  'solid-cube',
  'solid-cylinder',
  'solid-cone',
  'solid-sphere',
]);

export const DRAWING_EXTRA_SHAPE_TYPES = Object.freeze([
  ...DRAWING_PHYSICS_SEGMENT_TYPES,
  ...DRAWING_PHYSICS_BOX_TYPES,
  ...DRAWING_3D_SOLID_TYPES,
]);

export const DRAWING_EXTRA_FILLED_TYPES = Object.freeze([
  'lens-convex',
  'lens-concave',
  'pulley',
  'charge-pos',
  'charge-neg',
  'field-in',
  'field-out',
  'solid-cube',
  'solid-cylinder',
  'solid-cone',
  'solid-sphere',
]);

export const DRAWING_ARROWABLE_TYPES = Object.freeze(['line', 'curve', 'arc', 'polyline']);

export function sampleCubic(p0, p1, p2, p3, steps = 12) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    });
  }
  return pts;
}

/** Build an elliptical arc as cubic Bezier segments from startRad over sweepRad. */
export function buildEllipseArcCommands(cx, cy, rx, ry, startRad, sweepRad, { startMove = true, sampleSteps = 6 } = {}) {
  const absSweep = Math.abs(sweepRad);
  if (absSweep < 1e-6) {
    const p = { x: cx + rx * Math.cos(startRad), y: cy + ry * Math.sin(startRad) };
    return { commands: startMove ? [{ op: 'M', x: p.x, y: p.y }] : [], polyline: [p] };
  }
  const segCount = Math.max(1, Math.min(16, Math.ceil(absSweep / (Math.PI / 4))));
  const step = sweepRad / segCount;
  const k = (4 / 3) * Math.tan(step / 4);
  const startPt = { x: cx + rx * Math.cos(startRad), y: cy + ry * Math.sin(startRad) };
  const commands = startMove ? [{ op: 'M', x: startPt.x, y: startPt.y }] : [];
  const polyline = [startPt];
  for (let i = 0; i < segCount; i++) {
    const a = startRad + i * step;
    const b = a + step;
    const ca = Math.cos(a), sa = Math.sin(a);
    const cb = Math.cos(b), sb = Math.sin(b);
    const p0 = { x: cx + rx * ca, y: cy + ry * sa };
    const p1 = { x: cx + rx * (ca - k * sa), y: cy + ry * (sa + k * ca) };
    const p2 = { x: cx + rx * (cb + k * sb), y: cy + ry * (sb - k * cb) };
    const p3 = { x: cx + rx * cb, y: cy + ry * sb };
    commands.push({ op: 'C', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p3.x, y: p3.y });
    polyline.push(...sampleCubic(p0, p1, p2, p3, sampleSteps));
  }
  return { commands, polyline };
}

function buildCircleCommands(cx, cy, r) {
  const { commands, polyline } = buildEllipseArcCommands(cx, cy, r, r, 0, Math.PI * 2, { sampleSteps: 5 });
  commands.push({ op: 'Z' });
  return { commands, polyline };
}

/** Convert a multi-point freehand pen stroke into silky midpoint cubic Beziers. */
export function smoothPenCommands(points) {
  if (!Array.isArray(points) || !points.length) return [];
  if (points.length === 1) return [{ op: 'M', x: points[0].x, y: points[0].y }];
  if (points.length === 2) {
    return [
      { op: 'M', x: points[0].x, y: points[0].y },
      { op: 'L', x: points[1].x, y: points[1].y },
    ];
  }
  const commands = [{ op: 'M', x: points[0].x, y: points[0].y }];
  let prev = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const mid = { x: (curr.x + next.x) / 2, y: (curr.y + next.y) / 2 };
    // Exact quadratic-to-cubic elevation from prev through ctrl=curr to end=mid
    const c1 = { x: prev.x + (2 / 3) * (curr.x - prev.x), y: prev.y + (2 / 3) * (curr.y - prev.y) };
    const c2 = { x: mid.x + (2 / 3) * (curr.x - mid.x), y: mid.y + (2 / 3) * (curr.y - mid.y) };
    commands.push({ op: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: mid.x, y: mid.y });
    prev = mid;
  }
  const last = points[points.length - 1];
  commands.push({ op: 'L', x: last.x, y: last.y });
  return commands;
}

/** Compute arrowhead geometry at tip pointing along `angle` (radians). */
export function arrowheadGeometry(tip, angle, style, strokeWidth = 2.5) {
  if (!style || style === 'none' || !tip || !Number.isFinite(angle)) return null;
  const sw = Math.max(1, Number(strokeWidth) || 2.5);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const pt = (along, perp) => ({
    x: tip.x + cos * along - sin * perp,
    y: tip.y + sin * along + cos * perp,
  });

  if (style === 'stealth') {
    const len = Math.max(10.5, sw * 4.4);
    const halfW = len * 0.36;
    const notch = len * 0.72;
    const w1 = pt(-len, -halfW);
    const mid = pt(-notch, 0);
    const w2 = pt(-len, halfW);
    return {
      filled: true,
      shorten: Math.min(notch * 0.55, sw * 1.15),
      commands: [
        { op: 'M', x: tip.x, y: tip.y },
        { op: 'L', x: w1.x, y: w1.y },
        { op: 'L', x: mid.x, y: mid.y },
        { op: 'L', x: w2.x, y: w2.y },
        { op: 'Z' },
      ],
    };
  }
  if (style === 'filled') {
    const len = Math.max(10, sw * 4.0);
    const halfW = len * 0.38;
    const w1 = pt(-len, -halfW);
    const w2 = pt(-len, halfW);
    return {
      filled: true,
      shorten: Math.min(len * 0.5, sw * 1.1),
      commands: [
        { op: 'M', x: tip.x, y: tip.y },
        { op: 'L', x: w1.x, y: w1.y },
        { op: 'L', x: w2.x, y: w2.y },
        { op: 'Z' },
      ],
    };
  }
  if (style === 'open') {
    const len = Math.max(9.5, sw * 3.8);
    const halfW = len * 0.48;
    const w1 = pt(-len, -halfW);
    const w2 = pt(-len, halfW);
    return {
      filled: false,
      shorten: 0,
      commands: [
        { op: 'M', x: w1.x, y: w1.y },
        { op: 'L', x: tip.x, y: tip.y },
        { op: 'L', x: w2.x, y: w2.y },
      ],
    };
  }
  if (style === 'bar') {
    const halfW = Math.max(6, sw * 2.6);
    const b1 = pt(0, -halfW);
    const b2 = pt(0, halfW);
    return {
      filled: false,
      shorten: 0,
      commands: [
        { op: 'M', x: b1.x, y: b1.y },
        { op: 'L', x: b2.x, y: b2.y },
      ],
    };
  }
  if (style === 'dot') {
    const r = Math.max(3.4, sw * 1.45);
    return {
      filled: true,
      shorten: 0,
      commands: buildCircleCommands(tip.x, tip.y, r).commands,
    };
  }
  return null;
}

/** Sample start tangent, end tangent, and arc-length midpoint tangent from a path polyline. */
export function pathArrowAnchors(samples) {
  if (!Array.isArray(samples) || samples.length < 2) return null;
  let totalLen = 0;
  const segLens = [];
  for (let i = 1; i < samples.length; i++) {
    const d = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
    segLens.push(d);
    totalLen += d;
  }
  if (totalLen < 1e-4) return null;

  // Start tangent pointing outward (reversed direction of initial segment)
  let sIdx = 1;
  while (sIdx < samples.length - 1 && Math.hypot(samples[sIdx].x - samples[0].x, samples[sIdx].y - samples[0].y) < 0.5) sIdx++;
  const startAngle = Math.atan2(samples[0].y - samples[sIdx].y, samples[0].x - samples[sIdx].x);

  // End tangent pointing forward along final segment
  let eIdx = samples.length - 2;
  const last = samples[samples.length - 1];
  while (eIdx > 0 && Math.hypot(last.x - samples[eIdx].x, last.y - samples[eIdx].y) < 0.5) eIdx--;
  const endAngle = Math.atan2(last.y - samples[eIdx].y, last.x - samples[eIdx].x);

  // Midpoint along arc length
  const half = totalLen / 2;
  let acc = 0;
  let midPt = samples[Math.floor(samples.length / 2)];
  let midAngle = endAngle;
  for (let i = 0; i < segLens.length; i++) {
    if (acc + segLens[i] >= half && segLens[i] > 1e-6) {
      const f = (half - acc) / segLens[i];
      const a = samples[i], b = samples[i + 1];
      midPt = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      midAngle = Math.atan2(b.y - a.y, b.x - a.x);
      break;
    }
    acc += segLens[i];
  }

  return {
    totalLen,
    start: { tip: samples[0], angle: startAngle },
    end: { tip: last, angle: endAngle },
    mid: { tip: midPt, angle: midAngle },
  };
}

/** Collect all arrowhead stroke & filled paths for an arrowable item. */
export function buildItemArrowheads(item, samples, strokeWidth = 2.5, { onlyMid = false } = {}) {
  const hasStart = !onlyMid && item.arrowStart && item.arrowStart !== 'none';
  const hasEnd = !onlyMid && item.arrowEnd && item.arrowEnd !== 'none';
  const hasMid = item.arrowMid && item.arrowMid !== 'none';
  if (!hasStart && !hasEnd && !hasMid) return { filled: [], stroked: [], shortenStart: 0, shortenEnd: 0 };
  const anchors = pathArrowAnchors(samples);
  if (!anchors) return { filled: [], stroked: [], shortenStart: 0, shortenEnd: 0 };
  const filled = [];
  const stroked = [];
  let shortenStart = 0;
  let shortenEnd = 0;
  if (hasStart) {
    const head = arrowheadGeometry(anchors.start.tip, anchors.start.angle, item.arrowStart, strokeWidth);
    if (head) {
      (head.filled ? filled : stroked).push(head.commands);
      if (anchors.totalLen > head.shorten * 3) shortenStart = head.shorten;
    }
  }
  if (hasEnd) {
    const head = arrowheadGeometry(anchors.end.tip, anchors.end.angle, item.arrowEnd, strokeWidth);
    if (head) {
      (head.filled ? filled : stroked).push(head.commands);
      if (anchors.totalLen > head.shorten * 3) shortenEnd = head.shorten;
    }
  }
  if (hasMid) {
    const dir = item.arrowMid === 'backward' ? anchors.mid.angle + Math.PI : anchors.mid.angle;
    const style = item.arrowEnd && ['stealth', 'filled', 'open'].includes(item.arrowEnd) ? item.arrowEnd : 'stealth';
    // Shift tip slightly forward so the arrowhead is visually centered on the midpoint
    const shift = Math.max(4, strokeWidth * 1.6);
    const tip = { x: anchors.mid.tip.x + Math.cos(dir) * shift, y: anchors.mid.tip.y + Math.sin(dir) * shift };
    const head = arrowheadGeometry(tip, dir, style, strokeWidth);
    if (head) (head.filled ? filled : stroked).push(head.commands);
  }
  return { filled, stroked, shortenStart, shortenEnd };
}

/** Generate clean 45° diagonal or crosshatch line commands spanning `box` for clipping. */
export function hatchCommandsForBounds(box, mode, spacing = 9) {
  if (!box || !mode || mode === 'none') return [];
  const step = Math.max(5, Math.min(28, Number(spacing) || 9));
  const { x, y, width, height } = box;
  if (width < 1 || height < 1) return [];
  const commands = [];
  const pad = 4;
  const x0 = x - pad, y0 = y - pad, w = width + pad * 2, h = height + pad * 2;
  // +45 deg lines (bottom-left to top-right: x + y = c)
  for (let d = -h; d <= w + h; d += step) {
    commands.push({ op: 'M', x: x0 + d, y: y0 + h });
    commands.push({ op: 'L', x: x0 + d + h, y: y0 });
  }
  if (mode === 'crosshatch') {
    for (let d = -h; d <= w + h; d += step) {
      commands.push({ op: 'M', x: x0 + d, y: y0 });
      commands.push({ op: 'L', x: x0 + d + h, y: y0 + h });
    }
  }
  return commands;
}

/** Compute parametric physics component & 3D solid vector geometry. */
export function physicsShapeGeometry(item) {
  const x1 = Number(item.x1) || 0, y1 = Number(item.y1) || 0;
  const x2 = Number(item.x2) || 0, y2 = Number(item.y2) || 0;
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const ux = len > 1e-6 ? dx / len : 1;
  const uy = len > 1e-6 ? dy / len : 0;
  const nx = -uy, ny = ux;
  const segPt = (along, perp = 0) => ({ x: x1 + ux * along + nx * perp, y: y1 + uy * along + ny * perp });

  const x = Math.min(x1, x2), y = Math.min(y1, y2);
  const width = Math.abs(dx), height = Math.abs(dy);
  const cx = x + width / 2, cy = y + height / 2;

  const polylineFromPath = (pts, closed = false) => {
    const commands = pts.map((p, i) => ({ op: i ? 'L' : 'M', x: p.x, y: p.y }));
    if (closed) commands.push({ op: 'Z' });
    return { commands, polyline: closed && pts.length ? [...pts, pts[0]] : pts };
  };

  // --- Endpoint-to-endpoint Physics Components ---
  if (item.type === 'spring') {
    const coils = Math.max(2, Math.min(20, Math.round(Number(item.coils) || 6)));
    const safeLen = Math.max(12, len);
    const lead = Math.min(22, safeLen * 0.14);
    const bodyLen = Math.max(4, safeLen - lead * 2);
    const amp = Math.max(6, Math.min(22, safeLen * 0.12));
    const step = bodyLen / coils;
    const pts = [segPt(0, 0), segPt(lead, 0)];
    for (let i = 0; i < coils; i++) {
      const start = lead + i * step;
      pts.push(segPt(start + step * 0.25, -amp));
      pts.push(segPt(start + step * 0.75, amp));
    }
    pts.push(segPt(safeLen - lead, 0), segPt(safeLen, 0));
    const { commands, polyline } = polylineFromPath(pts, false);
    return {
      closed: false,
      commands,
      polyline,
      anchors: [segPt(0, 0), segPt(safeLen / 2, 0), segPt(safeLen, 0)],
    };
  }

  if (item.type === 'resistor') {
    const safeLen = Math.max(16, len);
    const lead = safeLen * 0.22;
    const body = safeLen - lead * 2;
    const peaks = 6;
    const step = body / peaks;
    const amp = Math.max(6, Math.min(18, safeLen * 0.12));
    const pts = [segPt(0, 0), segPt(lead, 0)];
    for (let i = 0; i < peaks; i++) {
      const s = lead + i * step;
      const sign = i % 2 === 0 ? -1 : 1;
      pts.push(segPt(s + step * 0.5, sign * amp));
    }
    pts.push(segPt(safeLen - lead, 0), segPt(safeLen, 0));
    const { commands, polyline } = polylineFromPath(pts, false);
    return {
      closed: false,
      commands,
      polyline,
      anchors: [segPt(0, 0), segPt(safeLen / 2, 0), segPt(safeLen, 0)],
    };
  }

  if (item.type === 'capacitor') {
    const safeLen = Math.max(16, len);
    const gap = Math.max(5, Math.min(14, safeLen * 0.14));
    const p1x = safeLen / 2 - gap / 2;
    const p2x = safeLen / 2 + gap / 2;
    const plateH = Math.max(10, Math.min(26, safeLen * 0.22));
    const lead1 = [segPt(0, 0), segPt(p1x, 0)];
    const plate1 = [segPt(p1x, -plateH), segPt(p1x, plateH)];
    const plate2 = [segPt(p2x, -plateH), segPt(p2x, plateH)];
    const lead2 = [segPt(p2x, 0), segPt(safeLen, 0)];
    const commands = [
      { op: 'M', x: lead1[0].x, y: lead1[0].y }, { op: 'L', x: lead1[1].x, y: lead1[1].y },
      { op: 'M', x: plate1[0].x, y: plate1[0].y }, { op: 'L', x: plate1[1].x, y: plate1[1].y },
      { op: 'M', x: plate2[0].x, y: plate2[0].y }, { op: 'L', x: plate2[1].x, y: plate2[1].y },
      { op: 'M', x: lead2[0].x, y: lead2[0].y }, { op: 'L', x: lead2[1].x, y: lead2[1].y },
    ];
    return {
      closed: false,
      commands,
      polyline: [...lead1, ...plate1, ...plate2, ...lead2],
      anchors: [segPt(0, 0), segPt(safeLen / 2, 0), segPt(safeLen, 0)],
    };
  }

  if (item.type === 'inductor') {
    const safeLen = Math.max(20, len);
    const lead = safeLen * 0.18;
    const loops = 4;
    const r = (safeLen - lead * 2) / (loops * 2);
    const bulge = Math.max(6, Math.min(18, r * 1.45));
    const commands = [
      { op: 'M', x: segPt(0, 0).x, y: segPt(0, 0).y },
      { op: 'L', x: segPt(lead, 0).x, y: segPt(lead, 0).y },
    ];
    const polyline = [segPt(0, 0), segPt(lead, 0)];
    for (let i = 0; i < loops; i++) {
      const a0 = lead + i * 2 * r;
      const a1 = a0 + 2 * r;
      const p0 = segPt(a0, 0);
      const c1 = segPt(a0, -bulge * 1.33);
      const c2 = segPt(a1, -bulge * 1.33);
      const p3 = segPt(a1, 0);
      commands.push({ op: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: p3.x, y: p3.y });
      polyline.push(...sampleCubic(p0, c1, c2, p3, 8));
    }
    const end = segPt(safeLen, 0);
    commands.push({ op: 'L', x: end.x, y: end.y });
    polyline.push(end);
    return {
      closed: false,
      commands,
      polyline,
      anchors: [segPt(0, 0), segPt(safeLen / 2, 0), end],
    };
  }

  if (item.type === 'battery') {
    const safeLen = Math.max(20, len);
    const gap = Math.max(6, Math.min(14, safeLen * 0.15));
    const posX = safeLen / 2 - gap / 2;
    const negX = safeLen / 2 + gap / 2;
    const tallH = Math.max(12, Math.min(28, safeLen * 0.24));
    const shortH = tallH * 0.54;
    const signOffset = tallH + 6;
    const s = 3.6;
    const p1 = segPt(0, 0), p2 = segPt(posX, 0), p3 = segPt(negX, 0), p4 = segPt(safeLen, 0);
    const tallA = segPt(posX, -tallH), tallB = segPt(posX, tallH);
    const shortA = segPt(negX, -shortH), shortB = segPt(negX, shortH);
    const shortA2 = segPt(negX + 1.6, -shortH), shortB2 = segPt(negX + 1.6, shortH);
    // Plus mark beside long plate
    const plusC = segPt(posX - 6, -signOffset + 4);
    const plusPath = [
      { op: 'M', x: plusC.x - s, y: plusC.y }, { op: 'L', x: plusC.x + s, y: plusC.y },
      { op: 'M', x: plusC.x, y: plusC.y - s }, { op: 'L', x: plusC.x, y: plusC.y + s },
    ];
    const commands = [
      { op: 'M', x: p1.x, y: p1.y }, { op: 'L', x: p2.x, y: p2.y },
      { op: 'M', x: tallA.x, y: tallA.y }, { op: 'L', x: tallB.x, y: tallB.y },
      { op: 'M', x: shortA.x, y: shortA.y }, { op: 'L', x: shortB.x, y: shortB.y },
      { op: 'M', x: shortA2.x, y: shortA2.y }, { op: 'L', x: shortB2.x, y: shortB2.y },
      { op: 'M', x: p3.x, y: p3.y }, { op: 'L', x: p4.x, y: p4.y },
    ];
    return {
      closed: false,
      commands,
      extraPaths: [plusPath],
      polyline: [p1, p2, tallA, tallB, shortA, shortB, p3, p4],
      anchors: [p1, segPt(safeLen / 2, 0), p4],
    };
  }

  if (item.type === 'ground') {
    const safeLen = Math.max(16, len);
    const stemEnd = safeLen * 0.56;
    const barGap = Math.max(4.5, (safeLen - stemEnd) * 0.45);
    const w1 = Math.max(10, Math.min(26, safeLen * 0.34));
    const w2 = w1 * 0.65;
    const w3 = w1 * 0.32;
    const s0 = segPt(0, 0), s1 = segPt(stemEnd, 0);
    const b1a = segPt(stemEnd, -w1), b1b = segPt(stemEnd, w1);
    const b2a = segPt(stemEnd + barGap, -w2), b2b = segPt(stemEnd + barGap, w2);
    const b3a = segPt(stemEnd + barGap * 2, -w3), b3b = segPt(stemEnd + barGap * 2, w3);
    const commands = [
      { op: 'M', x: s0.x, y: s0.y }, { op: 'L', x: s1.x, y: s1.y },
      { op: 'M', x: b1a.x, y: b1a.y }, { op: 'L', x: b1b.x, y: b1b.y },
      { op: 'M', x: b2a.x, y: b2a.y }, { op: 'L', x: b2b.x, y: b2b.y },
      { op: 'M', x: b3a.x, y: b3a.y }, { op: 'L', x: b3b.x, y: b3b.y },
    ];
    return {
      closed: false,
      commands,
      polyline: [s0, s1, b1a, b1b, b2a, b2b, b3a, b3b],
      anchors: [s0, s1],
    };
  }

  if (item.type === 'hatched-plane') {
    const safeLen = Math.max(12, len);
    const pStart = segPt(0, 0), pEnd = segPt(safeLen, 0);
    const tickSpacing = 11;
    const tickDepth = 10;
    const tickTilt = -6;
    const ticks = [];
    const poly = [pStart, pEnd];
    const count = Math.max(2, Math.floor(safeLen / tickSpacing));
    for (let i = 0; i <= count; i++) {
      const along = (safeLen * i) / count;
      const a = segPt(along, 0);
      const b = segPt(along + tickTilt, tickDepth);
      ticks.push({ op: 'M', x: a.x, y: a.y }, { op: 'L', x: b.x, y: b.y });
      poly.push(a, b);
    }
    return {
      closed: false,
      commands: [{ op: 'M', x: pStart.x, y: pStart.y }, { op: 'L', x: pEnd.x, y: pEnd.y }],
      extraPaths: [ticks],
      polyline: poly,
      anchors: [pStart, segPt(safeLen / 2, 0), pEnd],
    };
  }

  // --- Box-defined Physics Components ---
  if (item.type === 'lens-convex') {
    const hw = Math.max(4, width / 2);
    const hh = Math.max(8, height / 2);
    const top = { x: cx, y: cy - hh };
    const bot = { x: cx, y: cy + hh };
    const rc1 = { x: cx + hw * 1.15, y: cy - hh * 0.48 };
    const rc2 = { x: cx + hw * 1.15, y: cy + hh * 0.48 };
    const lc1 = { x: cx - hw * 1.15, y: cy + hh * 0.48 };
    const lc2 = { x: cx - hw * 1.15, y: cy - hh * 0.48 };
    const commands = [
      { op: 'M', x: top.x, y: top.y },
      { op: 'C', x1: rc1.x, y1: rc1.y, x2: rc2.x, y2: rc2.y, x: bot.x, y: bot.y },
      { op: 'C', x1: lc1.x, y1: lc1.y, x2: lc2.x, y2: lc2.y, x: top.x, y: top.y },
      { op: 'Z' },
    ];
    const polyline = [top, ...sampleCubic(top, rc1, rc2, bot, 12), ...sampleCubic(bot, lc1, lc2, top, 12)];
    const axis = [{ op: 'M', x: cx, y: cy - hh }, { op: 'L', x: cx, y: cy + hh }];
    return {
      closed: true,
      commands,
      dashedPaths: [axis],
      polyline,
      anchors: [{ x: cx, y: cy }, top, bot],
    };
  }

  if (item.type === 'lens-concave') {
    const hw = Math.max(6, width / 2);
    const hh = Math.max(8, height / 2);
    const pinch = hw * 0.36;
    const tl = { x: cx - hw, y: cy - hh };
    const tr = { x: cx + hw, y: cy - hh };
    const br = { x: cx + hw, y: cy + hh };
    const bl = { x: cx - hw, y: cy + hh };
    const rc1 = { x: cx + pinch, y: cy - hh * 0.35 };
    const rc2 = { x: cx + pinch, y: cy + hh * 0.35 };
    const lc1 = { x: cx - pinch, y: cy + hh * 0.35 };
    const lc2 = { x: cx - pinch, y: cy - hh * 0.35 };
    const commands = [
      { op: 'M', x: tl.x, y: tl.y },
      { op: 'L', x: tr.x, y: tr.y },
      { op: 'C', x1: rc1.x, y1: rc1.y, x2: rc2.x, y2: rc2.y, x: br.x, y: br.y },
      { op: 'L', x: bl.x, y: bl.y },
      { op: 'C', x1: lc1.x, y1: lc1.y, x2: lc2.x, y2: lc2.y, x: tl.x, y: tl.y },
      { op: 'Z' },
    ];
    const polyline = [tl, tr, ...sampleCubic(tr, rc1, rc2, br, 10), bl, ...sampleCubic(bl, lc1, lc2, tl, 10)];
    const axis = [{ op: 'M', x: cx, y: cy - hh }, { op: 'L', x: cx, y: cy + hh }];
    return {
      closed: true,
      commands,
      dashedPaths: [axis],
      polyline,
      anchors: [{ x: cx, y: cy }, { x: cx, y: cy - hh }, { x: cx, y: cy + hh }],
    };
  }

  if (item.type === 'pulley') {
    const r = Math.max(8, Math.min(width, height) / 2);
    const outer = buildCircleCommands(cx, cy, r);
    const groove = buildCircleCommands(cx, cy, r * 0.78);
    const hub = buildCircleCommands(cx, cy, Math.max(2.5, r * 0.16));
    const mount = [
      { op: 'M', x: cx, y: cy },
      { op: 'L', x: cx, y: cy - r * 1.28 },
      { op: 'M', x: cx - r * 0.45, y: cy - r * 1.28 },
      { op: 'L', x: cx + r * 0.45, y: cy - r * 1.28 },
    ];
    return {
      closed: true,
      commands: outer.commands,
      extraPaths: [groove.commands, mount],
      extraFilled: [hub.commands],
      polyline: outer.polyline,
      anchors: [
        { x: cx, y: cy },
        { x: cx - r, y: cy },
        { x: cx + r, y: cy },
        { x: cx, y: cy - r },
        { x: cx, y: cy + r },
      ],
    };
  }

  if (item.type === 'charge-pos' || item.type === 'charge-neg') {
    const r = Math.max(6, Math.min(width, height) / 2);
    const outer = buildCircleCommands(cx, cy, r);
    const arm = r * 0.48;
    const mark = [
      { op: 'M', x: cx - arm, y: cy },
      { op: 'L', x: cx + arm, y: cy },
    ];
    if (item.type === 'charge-pos') {
      mark.push({ op: 'M', x: cx, y: cy - arm }, { op: 'L', x: cx, y: cy + arm });
    }
    return {
      closed: true,
      commands: outer.commands,
      extraPaths: [mark],
      polyline: outer.polyline,
      anchors: [{ x: cx, y: cy }, { x: cx + r, y: cy }, { x: cx - r, y: cy }, { x: cx, y: cy - r }, { x: cx, y: cy + r }],
    };
  }

  if (item.type === 'field-in' || item.type === 'field-out') {
    const r = Math.max(6, Math.min(width, height) / 2);
    const outer = buildCircleCommands(cx, cy, r);
    if (item.type === 'field-in') {
      const arm = r * 0.62;
      const cross = [
        { op: 'M', x: cx - arm, y: cy - arm }, { op: 'L', x: cx + arm, y: cy + arm },
        { op: 'M', x: cx + arm, y: cy - arm }, { op: 'L', x: cx - arm, y: cy + arm },
      ];
      return {
        closed: true,
        commands: outer.commands,
        extraPaths: [cross],
        polyline: outer.polyline,
        anchors: [{ x: cx, y: cy }],
      };
    }
    const dot = buildCircleCommands(cx, cy, Math.max(2.5, r * 0.28));
    return {
      closed: true,
      commands: outer.commands,
      extraFilled: [dot.commands],
      polyline: outer.polyline,
      anchors: [{ x: cx, y: cy }],
    };
  }

  if (item.type === 'point-dot') {
    const r = Math.max(3.5, Math.min(width, height) / 2 || Math.max(4.5, (Number(item.thickness) || 3) * 1.8));
    const circle = buildCircleCommands(cx, cy, r);
    return {
      closed: true,
      commands: circle.commands,
      extraFilled: item.hollow ? [] : [circle.commands],
      hollowWhiteFill: !!item.hollow,
      polyline: circle.polyline,
      anchors: [{ x: cx, y: cy }],
    };
  }

  // --- 3D Mathematical Solids (Solid front edges + Dashed rear hidden edges!) ---
  if (item.type === 'solid-cube') {
    const w = Math.max(12, width), h = Math.max(12, height);
    const ox = w * 0.28, oy = h * 0.24;
    const fw = w - ox, fh = h - oy;
    // Front face (bottom-left)
    const fTL = { x: x, y: y + oy };
    const fTR = { x: x + fw, y: y + oy };
    const fBR = { x: x + fw, y: y + h };
    const fBL = { x: x, y: y + h };
    // Back face (top-right)
    const bTL = { x: x + ox, y: y };
    const bTR = { x: x + w, y: y };
    const bBR = { x: x + w, y: y + fh };
    const bBL = { x: x + ox, y: y + fh };
    // Outer silhouette (closed for optional translucent fill!)
    const silhouette = [fTL, bTL, bTR, bBR, fBR, fBL];
    const { commands, polyline } = polylineFromPath(silhouette, true);
    const frontInner = [
      { op: 'M', x: fTL.x, y: fTL.y }, { op: 'L', x: fTR.x, y: fTR.y }, { op: 'L', x: fBR.x, y: fBR.y },
      { op: 'M', x: fTR.x, y: fTR.y }, { op: 'L', x: bTR.x, y: bTR.y },
    ];
    const hidden = item.hiddenEdges === false ? [] : [[
      { op: 'M', x: bTL.x, y: bTL.y }, { op: 'L', x: bBL.x, y: bBL.y },
      { op: 'M', x: bBL.x, y: bBL.y }, { op: 'L', x: bBR.x, y: bBR.y },
      { op: 'M', x: bBL.x, y: bBL.y }, { op: 'L', x: fBL.x, y: fBL.y },
    ]];
    return {
      closed: true,
      commands,
      extraPaths: [frontInner],
      dashedPaths: hidden,
      polyline,
      anchors: [fTL, fTR, fBR, fBL, bTL, bTR, bBR, bBL, { x: cx, y: cy }],
    };
  }

  if (item.type === 'solid-cylinder') {
    const rx = Math.max(6, width / 2);
    const ry = Math.max(4, Math.min(height * 0.2, rx * 0.36));
    const topY = y + ry;
    const botY = Math.max(topY + 4, y + height - ry);
    // Outer fillable contour: top back arc -> right side -> bottom front arc -> left side -> Z
    const topBack = buildEllipseArcCommands(cx, topY, rx, ry, Math.PI, Math.PI, { startMove: true, sampleSteps: 6 });
    const botFront = buildEllipseArcCommands(cx, botY, rx, ry, 0, Math.PI, { startMove: false, sampleSteps: 6 });
    const commands = [
      ...topBack.commands,
      { op: 'L', x: cx + rx, y: botY },
      ...botFront.commands,
      { op: 'L', x: cx - rx, y: topY },
      { op: 'Z' },
    ];
    const topFront = buildEllipseArcCommands(cx, topY, rx, ry, 0, Math.PI, { startMove: true, sampleSteps: 6 });
    const botBack = buildEllipseArcCommands(cx, botY, rx, ry, Math.PI, Math.PI, { startMove: true, sampleSteps: 6 });
    return {
      closed: true,
      commands,
      extraPaths: [topFront.commands],
      dashedPaths: item.hiddenEdges === false ? [] : [botBack.commands],
      polyline: [...topBack.polyline, ...botFront.polyline, { x: cx - rx, y: topY }],
      anchors: [
        { x: cx, y: topY },
        { x: cx, y: botY },
        { x: cx, y: cy },
        { x: cx - rx, y: topY },
        { x: cx + rx, y: topY },
        { x: cx - rx, y: botY },
        { x: cx + rx, y: botY },
      ],
    };
  }

  if (item.type === 'solid-cone') {
    const rx = Math.max(6, width / 2);
    const ry = Math.max(4, Math.min(height * 0.2, rx * 0.36));
    const apex = { x: cx, y };
    const botY = Math.max(y + 8, y + height - ry);
    const botFront = buildEllipseArcCommands(cx, botY, rx, ry, 0, Math.PI, { startMove: false, sampleSteps: 6 });
    const commands = [
      { op: 'M', x: apex.x, y: apex.y },
      { op: 'L', x: cx + rx, y: botY },
      ...botFront.commands,
      { op: 'L', x: apex.x, y: apex.y },
      { op: 'Z' },
    ];
    const botBack = buildEllipseArcCommands(cx, botY, rx, ry, Math.PI, Math.PI, { startMove: true, sampleSteps: 6 });
    return {
      closed: true,
      commands,
      dashedPaths: item.hiddenEdges === false ? [] : [botBack.commands],
      polyline: [apex, { x: cx + rx, y: botY }, ...botFront.polyline, apex],
      anchors: [apex, { x: cx, y: botY }, { x: cx - rx, y: botY }, { x: cx + rx, y: botY }],
    };
  }

  if (item.type === 'solid-sphere') {
    const r = Math.max(8, Math.min(width, height) / 2);
    const outer = buildCircleCommands(cx, cy, r);
    const eqRy = r * 0.34;
    const eqFront = buildEllipseArcCommands(cx, cy, r, eqRy, 0, Math.PI, { startMove: true, sampleSteps: 6 });
    const eqBack = buildEllipseArcCommands(cx, cy, r, eqRy, Math.PI, Math.PI, { startMove: true, sampleSteps: 6 });
    return {
      closed: true,
      commands: outer.commands,
      extraPaths: [eqFront.commands],
      dashedPaths: item.hiddenEdges === false ? [] : [eqBack.commands],
      polyline: outer.polyline,
      anchors: [
        { x: cx, y: cy },
        { x: cx, y: cy - r },
        { x: cx, y: cy + r },
        { x: cx - r, y: cy },
        { x: cx + r, y: cy },
      ],
    };
  }

  return null;
}

/** Eight editable, non-destructive starter templates for Math & Physics figures. */
export const DRAWING_TEMPLATES = Object.freeze([
  {
    id: 'incline-fbd',
    category: 'Physics',
    label: 'Incline Free-Body Diagram',
    description: '30° inclined ramp, block, Stealth force vectors & angle arc',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const items = [];
      // 30-degree inclined hatched ramp + horizontal base
      const ax = cx - 190, ay = cy + 95;
      const bx = cx + 170, by = ay;
      const topX = bx, topY = ay - Math.round((bx - ax) * Math.tan(Math.PI / 6));
      items.push({ id: id(), type: 'hatched-plane', layerId, color: '#334155', thickness: 2.5, x1: ax, y1: ay, x2: bx, y2: by });
      items.push({ id: id(), type: 'line', layerId, color: '#334155', thickness: 2.5, x1: ax, y1: ay, x2: topX, y2: topY });
      items.push({ id: id(), type: 'line', layerId, color: '#334155', thickness: 2, lineStyle: 'dashed', x1: bx, y1: by, x2: topX, y2: topY });
      // Angle arc at base-left corner (0° to -30°)
      items.push({ id: id(), type: 'arc', layerId, color: '#475569', thickness: 2, x1: ax - 54, y1: ay - 54, x2: ax + 54, y2: ay + 54, startAngle: -30, sweepAngle: 30 });
      // Block sitting on slope around midpoint
      const midX = (ax + topX) / 2 + 12, midY = (ay + topY) / 2 - 28;
      items.push({ id: id(), type: 'rectangle', layerId, color: '#111827', fill: '#2563eb', fillOpacity: 0.16, thickness: 2.5, x1: midX - 36, y1: midY - 24, x2: midX + 36, y2: midY + 24, rotation: -30 });
      // Force vectors from block COM
      const comX = midX, comY = midY;
      // Weight mg straight down (red)
      items.push({ id: id(), type: 'line', layerId, color: '#dc2626', thickness: 2.8, x1: comX, y1: comY, x2: comX, y2: comY + 110, arrowEnd: 'stealth' });
      // Normal force N perpendicular to incline (blue, -120°)
      const nRad = (-120 * Math.PI) / 180;
      items.push({ id: id(), type: 'line', layerId, color: '#2563eb', thickness: 2.8, x1: comX, y1: comY, x2: comX + Math.cos(nRad) * 95, y2: comY + Math.sin(nRad) * 95, arrowEnd: 'stealth' });
      // Friction f_k up the slope (amber, -30°)
      const fRad = (-30 * Math.PI) / 180;
      items.push({ id: id(), type: 'line', layerId, color: '#d97706', thickness: 2.8, x1: comX, y1: comY, x2: comX + Math.cos(fRad) * 85, y2: comY + Math.sin(fRad) * 85, arrowEnd: 'stealth' });
      // Center dot
      items.push({ id: id(), type: 'point-dot', layerId, color: '#111827', thickness: 2, x1: comX - 4, y1: comY - 4, x2: comX + 4, y2: comY + 4 });
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 20, width: 44, height: 24, baseline: 18, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx, y: ly, fontSize: 18, width: 42, height: 22 };
      items.push(label('m\\vec{g}', 'mg', comX + 8, comY + 88, '#dc2626'));
      items.push(label('\\vec{N}', 'N', comX + Math.cos(nRad) * 102 - 22, comY + Math.sin(nRad) * 102 - 12, '#2563eb'));
      items.push(label('\\vec{f}_k', 'f_k', comX + Math.cos(fRad) * 88 + 6, comY + Math.sin(fRad) * 88 - 16, '#d97706'));
      items.push(label('\\theta', 'θ', ax + 64, ay - 26, '#334155'));
      return items;
    },
  },
  {
    id: 'spring-mass',
    category: 'Physics',
    label: 'Spring-Mass Oscillator',
    description: 'Hatched wall & floor, parametric spring, mass block & equilibrium',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const items = [];
      const wallX = cx - 200, floorY = cy + 60, blockY = floorY - 56;
      items.push({ id: id(), type: 'hatched-plane', layerId, color: '#334155', thickness: 2.5, x1: wallX, y1: cy - 80, x2: wallX, y2: floorY });
      items.push({ id: id(), type: 'hatched-plane', layerId, color: '#334155', thickness: 2.5, x1: wallX, y1: floorY, x2: cx + 210, y2: floorY });
      items.push({ id: id(), type: 'spring', layerId, color: '#111827', thickness: 2.4, x1: wallX, y1: blockY + 28, x2: cx + 10, y2: blockY + 28, coils: 7 });
      items.push({ id: id(), type: 'rectangle', layerId, color: '#111827', fill: '#2563eb', fillOpacity: 0.18, thickness: 2.5, x1: cx + 10, y1: blockY, x2: cx + 94, y2: floorY });
      items.push({ id: id(), type: 'line', layerId, color: '#64748b', thickness: 1.5, lineStyle: 'dashed', x1: cx + 52, y1: blockY - 32, x2: cx + 52, y2: floorY + 26 });
      items.push({ id: id(), type: 'line', layerId, color: '#dc2626', thickness: 2.6, x1: cx + 94, y1: blockY + 28, x2: cx + 178, y2: blockY + 28, arrowEnd: 'stealth' });
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 20, width: 48, height: 24, baseline: 18, align: 'center', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx - 16, y: ly, fontSize: 18, width: 38, height: 22 };
      items.push(label('k', 'k', cx - 95, blockY - 8, '#111827'));
      items.push(label('m', 'm', cx + 52, blockY + 16, '#111827'));
      items.push(label('\\vec{F}_s = -kx', 'F = -kx', cx + 140, blockY - 4, '#dc2626'));
      items.push(label('x = 0', 'x = 0', cx + 52, floorY + 28, '#475569'));
      return items;
    },
  },
  {
    id: 'rc-circuit',
    category: 'Physics',
    label: 'RC Series Circuit',
    description: 'DC battery, ANSI resistor, parallel-plate capacitor & earth ground',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const left = cx - 150, right = cx + 150, top = cy - 90, bot = cy + 90;
      const items = [
        // Top wire + resistor
        { id: id(), type: 'resistor', layerId, color: '#111827', thickness: 2.5, x1: left + 30, y1: top, x2: right - 30, y2: top },
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.5, x1: left, y1: top, x2: left + 30, y2: top },
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.5, x1: right - 30, y1: top, x2: right, y2: top },
        // Left battery (oriented top = positive)
        { id: id(), type: 'battery', layerId, color: '#111827', thickness: 2.5, x1: left, y1: top, x2: left, y2: bot },
        // Right capacitor
        { id: id(), type: 'capacitor', layerId, color: '#111827', thickness: 2.5, x1: right, y1: top, x2: right, y2: bot },
        // Bottom return wire + ground
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.5, x1: left, y1: bot, x2: right, y2: bot },
        { id: id(), type: 'ground', layerId, color: '#111827', thickness: 2.3, x1: cx, y1: bot, x2: cx, y2: bot + 42 },
        // Current arrow along top
        { id: id(), type: 'line', layerId, color: '#dc2626', thickness: 2.2, x1: left + 18, y1: top - 28, x2: left + 78, y2: top - 28, arrowEnd: 'stealth' },
      ];
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 20, width: 36, height: 24, baseline: 18, align: 'center', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx - 12, y: ly, fontSize: 18, width: 28, height: 22 };
      items.push(label('R', 'R', cx, top - 44, '#111827'));
      items.push(label('V_0', 'V0', left - 46, cy - 12, '#111827'));
      items.push(label('C', 'C', right + 38, cy - 12, '#111827'));
      items.push(label('I(t)', 'I(t)', left + 48, top - 56, '#dc2626'));
      return items;
    },
  },
  {
    id: 'thin-lens',
    category: 'Physics',
    label: 'Thin Lens Ray Diagram',
    description: 'Convex lens, focal points & principal rays with mid-path arrows',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const f = 105;
      const objX = cx - 190, objH = 74;
      const imgX = cx + Math.round((190 * f) / (190 - f));
      const imgH = Math.round(objH * (imgX - cx) / 190);
      const items = [
        // Optical axis
        { id: id(), type: 'line', layerId, color: '#64748b', thickness: 1.6, lineStyle: 'dash-dot', x1: cx - 260, y1: cy, x2: cx + 280, y2: cy },
        // Convex lens
        { id: id(), type: 'lens-convex', layerId, color: '#0d9488', fill: '#0d9488', fillOpacity: 0.16, thickness: 2.2, x1: cx - 22, y1: cy - 115, x2: cx + 22, y2: cy + 115 },
        // Focal dots F and F'
        { id: id(), type: 'point-dot', layerId, color: '#111827', thickness: 2, x1: cx - f - 4, y1: cy - 4, x2: cx - f + 4, y2: cy + 4 },
        { id: id(), type: 'point-dot', layerId, color: '#111827', thickness: 2, x1: cx + f - 4, y1: cy - 4, x2: cx + f + 4, y2: cy + 4 },
        // Object arrow (blue)
        { id: id(), type: 'line', layerId, color: '#2563eb', thickness: 3, x1: objX, y1: cy, x2: objX, y2: cy - objH, arrowEnd: 'stealth' },
        // Image arrow (violet)
        { id: id(), type: 'line', layerId, color: '#7c3aed', thickness: 3, x1: imgX, y1: cy, x2: imgX, y2: cy + imgH, arrowEnd: 'stealth' },
        // Ray 1: parallel -> through F'
        { id: id(), type: 'line', layerId, color: '#dc2626', thickness: 2, x1: objX, y1: cy - objH, x2: cx, y2: cy - objH, arrowMid: 'forward' },
        { id: id(), type: 'line', layerId, color: '#dc2626', thickness: 2, x1: cx, y1: cy - objH, x2: imgX, y2: cy + imgH, arrowMid: 'forward' },
        // Ray 2: straight through optical center
        { id: id(), type: 'line', layerId, color: '#d97706', thickness: 2, x1: objX, y1: cy - objH, x2: imgX, y2: cy + imgH, arrowMid: 'forward' },
      ];
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 18, width: 32, height: 22, baseline: 16, align: 'center', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx - 10, y: ly, fontSize: 16, width: 24, height: 20 };
      items.push(label('F', 'F', cx - f, cy + 12, '#111827'));
      items.push(label("F'", "F'", cx + f, cy + 12, '#111827'));
      items.push(label('h_o', 'ho', objX - 24, cy - objH / 2 - 10, '#2563eb'));
      items.push(label('h_i', 'hi', imgX + 26, cy + imgH / 2 - 10, '#7c3aed'));
      return items;
    },
  },
  {
    id: 'unit-circle',
    category: 'Mathematics',
    label: 'Unit Circle & Trigonometry',
    description: 'Axes, unit circle, radius vector, right triangle & cos/sin labels',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const r = 135;
      const deg = 38;
      const rad = (-deg * Math.PI) / 180;
      const px = cx + Math.cos(rad) * r;
      const py = cy + Math.sin(rad) * r;
      const items = [
        // Axes
        { id: id(), type: 'line', layerId, color: '#475569', thickness: 1.8, x1: cx - r - 45, y1: cy, x2: cx + r + 50, y2: cy, arrowEnd: 'stealth' },
        { id: id(), type: 'line', layerId, color: '#475569', thickness: 1.8, x1: cx, y1: cy + r + 45, x2: cx, y2: cy - r - 50, arrowEnd: 'stealth' },
        // Unit circle
        { id: id(), type: 'ellipse', layerId, color: '#111827', fill: '#2563eb', fillOpacity: 0.05, thickness: 2.2, x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r },
        // Right triangle legs
        { id: id(), type: 'line', layerId, color: '#2563eb', thickness: 2.6, x1: cx, y1: cy, x2: px, y2: cy },
        { id: id(), type: 'line', layerId, color: '#dc2626', thickness: 2.6, x1: px, y1: cy, x2: px, y2: py },
        // Right-angle square
        { id: id(), type: 'right-angle', layerId, color: '#475569', thickness: 1.6, x1: px - 14, y1: cy - 14, x2: px, y2: cy },
        // Radius vector
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.6, x1: cx, y1: cy, x2: px, y2: py, arrowEnd: 'stealth' },
        // Angle arc
        { id: id(), type: 'arc', layerId, color: '#15803d', thickness: 2, x1: cx - 42, y1: cy - 42, x2: cx + 42, y2: cy + 42, startAngle: -deg, sweepAngle: deg },
        // Point on circle
        { id: id(), type: 'point-dot', layerId, color: '#111827', thickness: 2, x1: px - 4, y1: py - 4, x2: px + 4, y2: py + 4 },
      ];
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 18, width: 52, height: 22, baseline: 16, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx, y: ly, fontSize: 16, width: 48, height: 20 };
      items.push(label('\\theta', 'θ', cx + 48, cy - 26, '#15803d'));
      items.push(label('\\cos\\theta', 'cos θ', (cx + px) / 2 - 22, cy + 10, '#2563eb'));
      items.push(label('\\sin\\theta', 'sin θ', px + 10, (cy + py) / 2 - 10, '#dc2626'));
      items.push(label('P(\\cos\\theta,\\sin\\theta)', 'P(cos θ, sin θ)', px + 10, py - 24, '#111827'));
      items.push(label('x', 'x', cx + r + 38, cy + 8, '#475569'));
      items.push(label('y', 'y', cx + 10, cy - r - 48, '#475569'));
      return items;
    },
  },
  {
    id: 'commutative-square',
    category: 'Mathematics',
    label: 'Commutative Square',
    description: 'Aligned algebraic objects A, B, C, D with crisp Stealth morphisms',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const dx = 115, dy = 85;
      const items = [
        // Top arrow f: A -> B
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.2, x1: cx - dx + 28, y1: cy - dy, x2: cx + dx - 28, y2: cy - dy, arrowEnd: 'stealth' },
        // Bottom arrow k: C -> D
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.2, x1: cx - dx + 28, y1: cy + dy, x2: cx + dx - 28, y2: cy + dy, arrowEnd: 'stealth' },
        // Left arrow g: A -> C
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.2, x1: cx - dx, y1: cy - dy + 24, x2: cx - dx, y2: cy + dy - 24, arrowEnd: 'stealth' },
        // Right arrow h: B -> D
        { id: id(), type: 'line', layerId, color: '#111827', thickness: 2.2, x1: cx + dx, y1: cy - dy + 24, x2: cx + dx, y2: cy + dy - 24, arrowEnd: 'stealth' },
        // Dashed diagonal A -> D
        { id: id(), type: 'line', layerId, color: '#2563eb', thickness: 1.8, lineStyle: 'dashed', x1: cx - dx + 24, y1: cy - dy + 20, x2: cx + dx - 24, y2: cy + dy - 20, arrowEnd: 'stealth' },
      ];
      const label = (latex, text, lx, ly, col, fs = 22) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: fs, width: 26, height: 24, baseline: 18, align: 'center', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx - 8, y: ly, fontSize: fs - 2, width: 20, height: 22 };
      items.push(label('A', 'A', cx - dx, cy - dy - 13, '#111827'));
      items.push(label('B', 'B', cx + dx, cy - dy - 13, '#111827'));
      items.push(label('C', 'C', cx - dx, cy + dy - 13, '#111827'));
      items.push(label('D', 'D', cx + dx, cy + dy - 13, '#111827'));
      items.push(label('f', 'f', cx, cy - dy - 30, '#111827', 18));
      items.push(label('k', 'k', cx, cy + dy + 8, '#111827', 18));
      items.push(label('g', 'g', cx - dx - 22, cy - 11, '#111827', 18));
      items.push(label('h', 'h', cx + dx + 22, cy - 11, '#111827', 18));
      return items;
    },
  },
  {
    id: 'venn-2set',
    category: 'Mathematics',
    label: 'Venn Diagram (2-Set)',
    description: 'Translucent overlapping sets A, B & intersection inside universe U',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const r = 105, off = 62;
      const items = [
        { id: id(), type: 'rectangle', layerId, color: '#475569', fill: 'none', thickness: 2, x1: cx - 220, y1: cy - 145, x2: cx + 220, y2: cy + 145 },
        { id: id(), type: 'ellipse', layerId, color: '#2563eb', fill: '#2563eb', fillOpacity: 0.2, thickness: 2.4, x1: cx - off - r, y1: cy - r, x2: cx - off + r, y2: cy + r },
        { id: id(), type: 'ellipse', layerId, color: '#dc2626', fill: '#dc2626', fillOpacity: 0.2, thickness: 2.4, x1: cx + off - r, y1: cy - r, x2: cx + off + r, y2: cy + r },
      ];
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 20, width: 44, height: 24, baseline: 18, align: 'center', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx - 14, y: ly, fontSize: 18, width: 32, height: 22 };
      items.push(label('U', 'U', cx + 195, cy - 134, '#475569'));
      items.push(label('A', 'A', cx - 102, cy - 12, '#2563eb'));
      items.push(label('B', 'B', cx + 102, cy - 12, '#dc2626'));
      items.push(label('A \\cap B', 'A ∩ B', cx, cy - 12, '#111827'));
      return items;
    },
  },
  {
    id: 'cartesian-plane',
    category: 'Mathematics',
    label: 'Cartesian Coordinate Plane',
    description: 'Clean subtle grid, Stealth x/y axes & origin label',
    build({ cx = 480, cy = 320, layerId = 'layer-1', idFactory, useMath = true }) {
      const id = () => idFactory('tpl');
      const halfW = 200, halfH = 160, step = 40;
      const items = [];
      for (let gx = cx - halfW + step; gx < cx + halfW; gx += step) {
        if (gx === cx) continue;
        items.push({ id: id(), type: 'line', layerId, color: '#64748b', thickness: 1, opacity: 0.28, lineStyle: 'dotted', x1: gx, y1: cy - halfH, x2: gx, y2: cy + halfH });
      }
      for (let gy = cy - halfH + step; gy < cy + halfH; gy += step) {
        if (gy === cy) continue;
        items.push({ id: id(), type: 'line', layerId, color: '#64748b', thickness: 1, opacity: 0.28, lineStyle: 'dotted', x1: cx - halfW, y1: gy, x2: cx + halfW, y2: gy });
      }
      items.push({ id: id(), type: 'line', layerId, color: '#111827', thickness: 2.2, x1: cx - halfW, y1: cy, x2: cx + halfW + 12, y2: cy, arrowEnd: 'stealth' });
      items.push({ id: id(), type: 'line', layerId, color: '#111827', thickness: 2.2, x1: cx, y1: cy + halfH, x2: cx, y2: cy - halfH - 12, arrowEnd: 'stealth' });
      const label = (latex, text, lx, ly, col) => useMath
        ? { id: id(), type: 'math', layerId, color: col, thickness: 2, latex, x: lx, y: ly, fontSize: 18, width: 22, height: 22, baseline: 16, align: 'left', anchor: 'top', noteId: null, noteTitle: '', context: null }
        : { id: id(), type: 'text', layerId, color: col, thickness: 2, text, x: lx, y: ly, fontSize: 16, width: 18, height: 20 };
      items.push(label('x', 'x', cx + halfW + 16, cy - 10, '#111827'));
      items.push(label('y', 'y', cx + 10, cy - halfH - 22, '#111827'));
      items.push(label('O', 'O', cx - 22, cy + 6, '#475569'));
      return items;
    },
  },
]);
