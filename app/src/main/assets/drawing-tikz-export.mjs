/** Offline TikZ (.tex) code exporter for AxiomaTeX Figure Studio.
 * Converts Figure Studio vector geometry, arrowheads, curves, plots, physics
 * components, 3D solids, translucent fills, hatching, and LaTeX math labels
 * into clean, readable, compilable \begin{tikzpicture}...\end{tikzpicture} code. */

import {
  normalizeDrawingProject,
  drawingLayers,
  drawingBounds,
  rawDrawingBounds,
  shapeGeometry,
  drawingStrokeStyle,
  FILLED_SHAPE_TYPES,
  DRAWING_ARROWABLE_TYPES,
} from './drawing-model.mjs';
import { smoothPenCommands, buildItemArrowheads, hatchCommandsForBounds } from './drawing-physics-shapes.mjs';

const num = v => {
  const n = Math.round((Number(v) || 0) * 1000) / 1000;
  return Object.is(n, -0) ? '0' : String(n);
};

const TEX_TEXT_ESCAPES = {
  '\\': '\\textbackslash{}',
  '#': '\\#',
  '$': '\\$',
  '%': '\\%',
  '&': '\\&',
  '_': '\\_',
  '{': '\\{',
  '}': '\\}',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

function escapeTexText(text) {
  return String(text || '')
    .replace(/[\\#$%&_{}^~]/g, ch => TEX_TEXT_ESCAPES[ch])
    .replace(/\r?\n(?=[ \t]*[\[*])/g, '\\\\{}')
    .replace(/\r?\n/g, '\\\\');
}

function isEscapedAt(text, index) {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 1;
}

function stripUnescapedTexComments(text) {
  return String(text || '').split(/\r?\n/).map(line => {
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '%' && !isEscapedAt(line, i)) return line.slice(0, i);
    }
    return line;
  }).join('\n');
}

function stripMathDelimiters(raw) {
  let s = stripUnescapedTexComments(raw).replace(/\r?\n[ \t]*\r?\n+/g, ' ').trim();
  let display = false;
  if (s === '$$') {
    s = '';
  } else if (s.startsWith('$$')) {
    if (s.endsWith('$$') && s.length >= 4 && !isEscapedAt(s, s.length - 2)) {
      s = s.slice(2, -2).trim();
      display = true;
    }
  } else if (s.startsWith('\\[')) {
    if (s.endsWith('\\]') && s.length >= 4 && !isEscapedAt(s, s.length - 2)) {
      s = s.slice(2, -2).trim();
      display = true;
    }
  } else if (s.startsWith('\\(')) {
    if (s.endsWith('\\)') && s.length >= 4 && !isEscapedAt(s, s.length - 2)) {
      s = s.slice(2, -2).trim();
    }
  } else if (s.startsWith('$') && s.endsWith('$') && s.length >= 2 && !isEscapedAt(s, s.length - 1)) {
    s = s.slice(1, -1).trim();
  }
  if (!s) return '';
  s = s.replace(/\r?\n/g, ' ');
  if (isEscapedAt(s, s.length)) s += ' ';
  return display ? `\\displaystyle ${s}` : s;
}

function tikzDashOption(lineStyle) {
  if (lineStyle === 'dashed') return 'dashed';
  if (lineStyle === 'dotted') return 'dotted';
  if (lineStyle === 'dash-dot') return 'dash dot';
  if (lineStyle === 'long-dash') return 'dash pattern=on 8pt off 3.5pt';
  return '';
}

function tikzArrowToken(style, lwPt) {
  const s = Math.max(0.5, lwPt);
  if (style === 'stealth') return `{Stealth[length=${num(Math.max(5, s * 3.4))}pt]}`;
  if (style === 'filled') return `{Triangle[length=${num(Math.max(5, s * 3.1))}pt]}`;
  if (style === 'open') return `{Straight Barb[length=${num(Math.max(5, s * 3.0))}pt]}`;
  if (style === 'bar') return `{Bar[width=${num(Math.max(5, s * 3.2))}pt]}`;
  if (style === 'dot') return `{Circle[length=${num(Math.max(3.5, s * 2.2))}pt]}`;
  return '';
}

function commandsToTikzPath(commands, toXY) {
  const segs = [];
  let current = null;
  const emitSub = parts => { if (parts.length) segs.push(parts.join(' ')); };
  let parts = [];
  for (const cmd of commands) {
    if (cmd.op === 'M') {
      emitSub(parts);
      const p = toXY(cmd.x, cmd.y);
      parts = [`(${num(p.x)},${num(p.y)})`];
      current = p;
    } else if (cmd.op === 'L') {
      const p = toXY(cmd.x, cmd.y);
      parts.push(`-- (${num(p.x)},${num(p.y)})`);
      current = p;
    } else if (cmd.op === 'C') {
      const c1 = toXY(cmd.x1, cmd.y1);
      const c2 = toXY(cmd.x2, cmd.y2);
      const p = toXY(cmd.x, cmd.y);
      parts.push(`.. controls (${num(c1.x)},${num(c1.y)}) and (${num(c2.x)},${num(c2.y)}) .. (${num(p.x)},${num(p.y)})`);
      current = p;
    } else if (cmd.op === 'Z') {
      parts.push('-- cycle');
      emitSub(parts);
      parts = [];
      current = null;
    }
  }
  emitSub(parts);
  return segs;
}

/** Export a Figure Studio project as clean, standalone TikZ code. */
export function exportDrawingTikZ(value, { crop = true, pixelsPerCm = 50, standalone = false } = {}) {
  const project = normalizeDrawingProject(value);
  const ppcm = Math.max(10, Math.min(200, Number(pixelsPerCm) || 50));
  const visibleLayers = drawingLayers(project).filter(l => l.visible !== false);
  const visibleIds = new Set(visibleLayers.map(l => l.id));
  const allVisibleItems = project.items.filter(item => visibleIds.has(item.layerId || 'layer-1'));
  const visibleItems = allVisibleItems.filter(item => item.type !== 'eraser');

  // Compute logical bounds
  let minX = 0, minY = 0, maxX = project.width, maxY = project.height;
  if (crop && visibleItems.length) {
    let bx = Infinity, by = Infinity, br = -Infinity, bb = -Infinity;
    for (const item of visibleItems) {
      const b = drawingBounds(item);
      if (!b) continue;
      const pad = (item.thickness || 2) + (item.arrowStart || item.arrowEnd || item.arrowMid ? 12 : 4);
      bx = Math.min(bx, b.x - pad);
      by = Math.min(by, b.y - pad);
      br = Math.max(br, b.x + b.width + pad);
      bb = Math.max(bb, b.y + b.height + pad);
    }
    if (Number.isFinite(bx) && br > bx && bb > by) {
      minX = bx; minY = by; maxX = br; maxY = bb;
    }
  }

  const originX = minX;
  const originY = maxY; // Flip Y so +Y goes up in TikZ
  const toXY = (px, py) => ({ x: (px - originX) / ppcm, y: (originY - py) / ppcm });
  const polyToTikzCycle = pts => pts.map((pt, idx) => {
    const p = toXY(pt.x, pt.y);
    return `${idx ? '-- ' : ''}(${num(p.x)},${num(p.y)})`;
  }).join(' ') + ' -- cycle';
  let clipMinX = minX, clipMinY = minY, clipMaxX = maxX, clipMaxY = maxY;
  if (!crop) {
    for (const item of visibleItems) {
      const b = drawingBounds(item);
      if (!b) continue;
      clipMinX = Math.min(clipMinX, b.x);
      clipMinY = Math.min(clipMinY, b.y);
      clipMaxX = Math.max(clipMaxX, b.x + b.width);
      clipMaxY = Math.max(clipMaxY, b.y + b.height);
    }
  }
  const MAX_TEX_CM = 540;
  const clampTexCm = v => Math.max(-MAX_TEX_CM, Math.min(MAX_TEX_CM, v));
  const outerPad = Math.min(200, Math.max(40, Math.max(clipMaxX - clipMinX, clipMaxY - clipMinY) * 0.08 + 40));
  const rawOuterBL = toXY(clipMinX - outerPad, clipMaxY + outerPad);
  const rawOuterTR = toXY(clipMaxX + outerPad, clipMinY - outerPad);
  const outerBL = { x: clampTexCm(rawOuterBL.x), y: clampTexCm(rawOuterBL.y) };
  const outerTR = { x: clampTexCm(rawOuterTR.x), y: clampTexCm(rawOuterTR.y) };
  if (outerBL.x >= outerTR.x) { outerBL.x = -MAX_TEX_CM; outerTR.x = MAX_TEX_CM; }
  if (outerBL.y >= outerTR.y) { outerBL.y = -MAX_TEX_CM; outerTR.y = MAX_TEX_CM; }
  const outerRectExpr = `(${num(outerBL.x)},${num(outerBL.y)}) rectangle (${num(outerTR.x)},${num(outerTR.y)})`;

  // Deduplicated HTML color table
  const colorMap = new Map();
  const colorDefs = [];
  const colorName = hex => {
    const clean = String(hex || '#111827').toLowerCase().replace(/^#/, '');
    if (clean === '000000') return 'black';
    if (clean === 'ffffff') return 'white';
    if (colorMap.has(clean)) return colorMap.get(clean);
    const name = `axc${colorMap.size + 1}`;
    colorMap.set(clean, name);
    colorDefs.push(`  \\definecolor{${name}}{HTML}{${clean.toUpperCase()}}`);
    return name;
  };

  let usesArrowsMeta = false;
  const bodyLines = [];
  const diagnostics = [];
  const figBL = toXY(clipMinX, clipMaxY), figTR = toXY(clipMaxX, clipMinY);
  if ([figBL.x, figBL.y, figTR.x, figTR.y].some(c => Math.abs(c) > MAX_TEX_CM)) {
    diagnostics.push('Note: Some figure coordinates exceed TeX’s 540 cm safe dimension range; increase pixelsPerCm or crop the figure before compiling in LaTeX.');
  }

  for (const layer of visibleLayers) {
    const layerItems = allVisibleItems.filter(item => (item.layerId || 'layer-1') === layer.id);
    if (!layerItems.some(item => item.type !== 'eraser')) continue;
    let layerBuf = [];

    const pushItemLines = (lines, item, rotCenter = null) => {
      let wrapped = lines;
      if (rotCenter) {
        wrapped = [
          `  \\begin{scope}[rotate around={${num(-item.rotation)}:(${num(rotCenter.x)},${num(rotCenter.y)})}]`,
          ...wrapped.map(l => '  ' + l),
          '  \\end{scope}',
        ];
      }
      if (Array.isArray(item.clip) && item.clip.length >= 3) {
        wrapped = [
          '  \\begin{scope}',
          `    \\clip ${polyToTikzCycle(item.clip)};`,
          ...wrapped.map(l => '  ' + l),
          '  \\end{scope}',
        ];
      }
      for (const l of wrapped) layerBuf.push(l);
    };

    for (const item of layerItems) {
      if (item.type === 'eraser') {
        if (!layerBuf.length || !Array.isArray(item.points) || !item.points.length) continue;
        if (item.closed && item.points.length >= 3) {
          layerBuf = [
            '  \\begin{scope}',
            `    \\clip[overlay, even odd rule] ${outerRectExpr} ${polyToTikzCycle(item.points)};`,
            ...layerBuf.map(l => '  ' + l),
            '  \\end{scope}',
          ];
        } else {
          const eStyle = drawingStrokeStyle(item);
          const eLwPt = Math.max(0.4, eStyle.lineWidth * 0.72);
          if (item.points.length === 1) {
            const p = toXY(item.points[0].x, item.points[0].y);
            layerBuf.push(`  \\fill[white] (${num(p.x)},${num(p.y)}) circle (${num(eLwPt / 2)}pt);`);
          } else {
            const cmds = item.smooth && item.points.length >= 3
              ? smoothPenCommands(item.points)
              : item.points.map((pt, idx) => ({ op: idx ? 'L' : 'M', x: pt.x, y: pt.y }));
            for (const sp of commandsToTikzPath(cmds, toXY)) {
              layerBuf.push(`  \\draw[draw=white, line width=${num(eLwPt)}pt, line cap=round, line join=round] ${sp};`);
            }
          }
          const eraserDiag = 'Freehand eraser strokes are approximated with white knockout strokes in TikZ; use SVG or PDF for true transparent erasing.';
          if (!diagnostics.includes(eraserDiag)) diagnostics.push(eraserDiag);
        }
        continue;
      }

      if (item.type === 'fill' || item.type === 'image') {
        if (!diagnostics.includes('Raster image / flood-fill layers are omitted in TikZ code; use SVG or PDF to include them.')) {
          diagnostics.push('Raster image / flood-fill layers are omitted in TikZ code; use SVG or PDF to include them.');
        }
        continue;
      }

      const style = drawingStrokeStyle(item);
      const lwPt = Math.max(0.4, style.lineWidth * 0.72);
      const ink = colorName(item.color);
      const dash = tikzDashOption(item.lineStyle);

      if (item.type === 'math') {
        const b = rawDrawingBounds(item);
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        const p = toXY(cx, cy);
        const opts = [`text=${ink}`, 'inner sep=1pt'];
        if (item.rotation) opts.push(`rotate=${num(-item.rotation)}`);
        if (style.alpha < 0.999) opts.push(`opacity=${num(style.alpha)}`);
        const scale = Math.round((item.fontSize / 16) * 100) / 100;
        if (Math.abs(scale - 1) > 0.08) opts.push(`scale=${num(scale)}`);
        const mathTex = stripMathDelimiters(item.latex);
        const mathBody = mathTex ? `$${mathTex}$` : '';
        pushItemLines([`  \\node[${opts.join(', ')}] at (${num(p.x)},${num(p.y)}) {${mathBody}};`], item);
        continue;
      }

      if (item.type === 'text') {
        const b = rawDrawingBounds(item);
        const p = toXY(b.x + b.width / 2, b.y + b.height / 2);
        const opts = [`text=${ink}`, 'align=left', 'inner sep=1pt'];
        if (item.rotation) opts.push(`rotate=${num(-item.rotation)}`);
        if (style.alpha < 0.999) opts.push(`opacity=${num(style.alpha)}`);
        pushItemLines([`  \\node[${opts.join(', ')}] at (${num(p.x)},${num(p.y)}) {${escapeTexText(item.text)}};`], item);
        continue;
      }

      const rotCenter = item.rotation && !item.points ? (() => {
        const b = rawDrawingBounds(item);
        return b ? toXY(b.x + b.width / 2, b.y + b.height / 2) : null;
      })() : null;
      const pushRotated = lines => pushItemLines(lines, item, rotCenter);

      const baseOpts = [`draw=${ink}`, `line width=${num(lwPt)}pt`, 'line cap=round', 'line join=round'];
      if (dash) baseOpts.push(dash);
      if (style.alpha < 0.999) baseOpts.push(`draw opacity=${num(style.alpha)}`);
      const drawOp = style.alpha < 0.999 ? `, draw opacity=${num(style.alpha)}` : '';
      const fillOp = style.alpha < 0.999 ? `, fill opacity=${num(style.alpha)}` : '';

      if (item.type === 'pen') {
        if (item.points.length === 1) {
          const p = toXY(item.points[0].x, item.points[0].y);
          pushItemLines([`  \\fill[${ink}${fillOp}] (${num(p.x)},${num(p.y)}) circle (${num(lwPt / 2)}pt);`], item);
          continue;
        }
        const cmds = item.smooth && item.points.length >= 3
          ? smoothPenCommands(item.points)
          : item.points.map((pt, idx) => ({ op: idx ? 'L' : 'M', x: pt.x, y: pt.y }));
        const subPaths = commandsToTikzPath(cmds, toXY);
        pushItemLines(subPaths.map(sp => `  \\draw[${baseOpts.join(', ')}] ${sp};`), item);
        continue;
      }

      if (item.type === 'line') {
        const a = toXY(item.x1, item.y1), b = toXY(item.x2, item.y2);
        const opts = [...baseOpts];
        const sTok = tikzArrowToken(item.arrowStart, lwPt);
        const eTok = tikzArrowToken(item.arrowEnd, lwPt);
        if (sTok || eTok) {
          usesArrowsMeta = true;
          opts.push(`${sTok}-${eTok}`);
          if (style.alpha < 0.999) opts.push(`fill opacity=${num(style.alpha)}`);
        }
        const lines = [`  \\draw[${opts.join(', ')}] (${num(a.x)},${num(a.y)}) -- (${num(b.x)},${num(b.y)});`];
        if (item.arrowMid && item.arrowMid !== 'none') {
          const midHeads = buildItemArrowheads(item, [{ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }], style.lineWidth, { onlyMid: true });
          for (const h of midHeads.filled) for (const sp of commandsToTikzPath(h, toXY)) lines.push(`  \\fill[${ink}${fillOp}] ${sp};`);
          for (const h of midHeads.stroked) for (const sp of commandsToTikzPath(h, toXY)) lines.push(`  \\draw[draw=${ink}, line width=${num(lwPt)}pt, line cap=round, line join=round${drawOp}] ${sp};`);
        }
        pushRotated(lines);
        continue;
      }

      const geom = shapeGeometry(item);
      if (!geom) continue;
      const lines = [];
      const canFill = geom.closed && (FILLED_SHAPE_TYPES.includes(item.type) || item.type === 'polyline');
      const hasFill = Boolean(canFill && item.fill && item.fill !== 'none');
      const fillAlpha = item.fillOpacity != null && Number.isFinite(Number(item.fillOpacity)) ? Math.max(0.05, Math.min(1, Number(item.fillOpacity))) : 1;

      const drawOpts = [...baseOpts];
      if (geom.hollowWhiteFill) {
        drawOpts.push('fill=white');
        if (style.alpha < 0.999) drawOpts.push(`fill opacity=${num(style.alpha)}`);
      } else if (hasFill) {
        drawOpts.push(`fill=${colorName(item.fill)}`);
        const effFillOp = style.alpha * fillAlpha;
        if (effFillOp < 0.999) drawOpts.push(`fill opacity=${num(effFillOp)}`);
      }

      if (item.type === 'rectangle') {
        const x = Math.min(item.x1, item.x2), y = Math.min(item.y1, item.y2);
        const w = Math.abs(item.x2 - item.x1), h = Math.abs(item.y2 - item.y1);
        const bl = toXY(x, y + h), tr = toXY(x + w, y);
        const rectPath = `(${num(bl.x)},${num(bl.y)}) rectangle (${num(tr.x)},${num(tr.y)})`;
        if (item.hatch && item.hatch !== 'none') {
          if (hasFill) lines.push(`  \\fill[${colorName(item.fill)}, fill opacity=${num(style.alpha * fillAlpha)}] ${rectPath};`);
          const hCmds = hatchCommandsForBounds(rawDrawingBounds(item), item.hatch, Math.max(7, style.lineWidth * 3.2));
          lines.push('  \\begin{scope}');
          lines.push(`    \\clip ${rectPath};`);
          for (const sp of commandsToTikzPath(hCmds, toXY)) lines.push(`    \\draw[draw=${ink}, line width=${num(Math.max(0.35, lwPt * 0.55))}pt, opacity=${num(style.alpha * 0.55)}] ${sp};`);
          lines.push('  \\end{scope}');
          lines.push(`  \\draw[${baseOpts.join(', ')}] ${rectPath};`);
        } else {
          lines.push(`  \\draw[${drawOpts.join(', ')}] ${rectPath};`);
        }
        pushRotated(lines);
        continue;
      }

      if (item.type === 'ellipse') {
        const x = Math.min(item.x1, item.x2), y = Math.min(item.y1, item.y2);
        const rx = Math.abs(item.x2 - item.x1) / 2 / ppcm, ry = Math.abs(item.y2 - item.y1) / 2 / ppcm;
        const c = toXY(x + Math.abs(item.x2 - item.x1) / 2, y + Math.abs(item.y2 - item.y1) / 2);
        const ellPath = `(${num(c.x)},${num(c.y)}) ellipse [x radius=${num(rx)}, y radius=${num(ry)}]`;
        if (item.hatch && item.hatch !== 'none') {
          if (hasFill) lines.push(`  \\fill[${colorName(item.fill)}, fill opacity=${num(style.alpha * fillAlpha)}] ${ellPath};`);
          const hCmds = hatchCommandsForBounds(rawDrawingBounds(item), item.hatch, Math.max(7, style.lineWidth * 3.2));
          lines.push('  \\begin{scope}');
          lines.push(`    \\clip ${ellPath};`);
          for (const sp of commandsToTikzPath(hCmds, toXY)) lines.push(`    \\draw[draw=${ink}, line width=${num(Math.max(0.35, lwPt * 0.55))}pt, opacity=${num(style.alpha * 0.55)}] ${sp};`);
          lines.push('  \\end{scope}');
          lines.push(`  \\draw[${baseOpts.join(', ')}] ${ellPath};`);
        } else {
          lines.push(`  \\draw[${drawOpts.join(', ')}] ${ellPath};`);
        }
        pushRotated(lines);
        continue;
      }

      const primarySubs = commandsToTikzPath(geom.commands, toXY);
      if (canFill && item.hatch && item.hatch !== 'none' && primarySubs.length) {
        if (hasFill) lines.push(`  \\fill[${colorName(item.fill)}, fill opacity=${num(style.alpha * fillAlpha)}] ${primarySubs[0]};`);
        const hCmds = hatchCommandsForBounds(rawDrawingBounds(item), item.hatch, Math.max(7, style.lineWidth * 3.2));
        lines.push('  \\begin{scope}');
        lines.push(`    \\clip ${primarySubs[0]};`);
        for (const sp of commandsToTikzPath(hCmds, toXY)) lines.push(`    \\draw[draw=${ink}, line width=${num(Math.max(0.35, lwPt * 0.55))}pt, opacity=${num(style.alpha * 0.55)}] ${sp};`);
        lines.push('  \\end{scope}');
        for (const sp of primarySubs) lines.push(`  \\draw[${baseOpts.join(', ')}] ${sp};`);
      } else {
        for (const sp of primarySubs) lines.push(`  \\draw[${drawOpts.join(', ')}] ${sp};`);
      }

      if (geom.extraPaths?.length) {
        for (const sub of geom.extraPaths) {
          for (const sp of commandsToTikzPath(sub, toXY)) lines.push(`  \\draw[draw=${ink}, line width=${num(lwPt)}pt, line cap=round, line join=round${drawOp}] ${sp};`);
        }
      }
      if (geom.dashedPaths?.length) {
        for (const sub of geom.dashedPaths) {
          for (const sp of commandsToTikzPath(sub, toXY)) lines.push(`  \\draw[draw=${ink}, line width=${num(lwPt)}pt, dashed, opacity=${num(style.alpha * 0.78)}] ${sp};`);
        }
      }
      if (geom.extraFilled?.length) {
        for (const sub of geom.extraFilled) {
          for (const sp of commandsToTikzPath(sub, toXY)) lines.push(`  \\fill[${ink}${fillOp}] ${sp};`);
        }
      }
      if (DRAWING_ARROWABLE_TYPES.includes(item.type) && !item.closed && (item.arrowStart || item.arrowEnd || item.arrowMid)) {
        const heads = buildItemArrowheads(item, geom.pathSamples || geom.polyline, style.lineWidth);
        for (const h of heads.filled) for (const sp of commandsToTikzPath(h, toXY)) lines.push(`  \\fill[${ink}${fillOp}] ${sp};`);
        for (const h of heads.stroked) for (const sp of commandsToTikzPath(h, toXY)) lines.push(`  \\draw[draw=${ink}, line width=${num(lwPt)}pt, line cap=round, line join=round${drawOp}] ${sp};`);
      }
      pushRotated(lines);
    }

    if (layerBuf.length) {
      bodyLines.push(`  % Layer: ${layer.name.replace(/[\r\n%]/g, ' ')}`);
      const layerAlpha = layer.opacity != null && Number.isFinite(Number(layer.opacity)) ? Math.max(0.05, Math.min(1, Number(layer.opacity))) : 1;
      if (layerAlpha < 0.999) {
        bodyLines.push(`  \\begin{scope}[opacity=${num(layerAlpha)}, transparency group]`);
        for (const l of layerBuf) bodyLines.push('  ' + l);
        bodyLines.push('  \\end{scope}');
      } else {
        for (const l of layerBuf) bodyLines.push(l);
      }
    }
  }

  const reqComment = `% Generated by AxiomaTeX Figure Studio (${project.name.replace(/[\r\n%]/g, ' ')})\n% Requires: \\usepackage{tikz}${usesArrowsMeta ? ' and \\usetikzlibrary{arrows.meta}' : ''}`;
  const tikzLines = [
    reqComment,
    '\\begin{tikzpicture}[x=1cm, y=1cm]',
    ...colorDefs,
    ...bodyLines,
    '\\end{tikzpicture}',
  ];
  const code = standalone
    ? `\\documentclass[tikz,border=4pt]{standalone}\n\\usepackage{amsmath,amssymb}\n${usesArrowsMeta ? '\\usetikzlibrary{arrows.meta}\n' : ''}\\begin{document}\n${tikzLines.join('\n')}\n\\end{document}\n`
    : tikzLines.join('\n') + '\n';

  return {
    code,
    bytes: new TextEncoder().encode(code),
    mime: 'application/x-tex',
    extension: 'tex',
    ext: '.tex',
    diagnostics,
  };
}
