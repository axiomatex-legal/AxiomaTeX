/** Offline CSP-safe 2D Math Function, Parametric & Polar Plotter for Figure Studio.
 * Uses a pure recursive-descent parser (zero eval, zero Function) and emits clean,
 * fully editable Figure Studio vector primitives + single-batch LaTeX axis labels. */

const MAX_TOKENS = 512;
const MAX_AST_DEPTH = 64;

const CONSTANTS = Object.freeze(Object.assign(Object.create(null), {
  pi: Math.PI,
  '\u03c0': Math.PI,
  tau: Math.PI * 2,
  '\u03c4': Math.PI * 2,
  e: Math.E,
}));

const FUNCTIONS = Object.freeze(Object.assign(Object.create(null), {
  sin: { arity: 1, fn: Math.sin },
  cos: { arity: 1, fn: Math.cos },
  tan: { arity: 1, fn: Math.tan },
  csc: { arity: 1, fn: x => 1 / Math.sin(x) },
  sec: { arity: 1, fn: x => 1 / Math.cos(x) },
  cot: { arity: 1, fn: x => 1 / Math.tan(x) },
  asin: { arity: 1, fn: Math.asin },
  arcsin: { arity: 1, fn: Math.asin },
  acos: { arity: 1, fn: Math.acos },
  arccos: { arity: 1, fn: Math.acos },
  atan: { arity: 1, fn: Math.atan },
  arctan: { arity: 1, fn: Math.atan },
  sinh: { arity: 1, fn: Math.sinh },
  cosh: { arity: 1, fn: Math.cosh },
  tanh: { arity: 1, fn: Math.tanh },
  exp: { arity: 1, fn: Math.exp },
  ln: { arity: 1, fn: Math.log },
  log: { arity: 1, fn: Math.log },
  log10: { arity: 1, fn: Math.log10 },
  log2: { arity: 1, fn: Math.log2 },
  sqrt: { arity: 1, fn: Math.sqrt },
  cbrt: { arity: 1, fn: Math.cbrt },
  abs: { arity: 1, fn: Math.abs },
  floor: { arity: 1, fn: Math.floor },
  ceil: { arity: 1, fn: Math.ceil },
  round: { arity: 1, fn: Math.round },
  sign: { arity: 1, fn: Math.sign },
  sgn: { arity: 1, fn: Math.sign },
  sinc: { arity: 1, fn: x => (Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x) },
  min: { arity: 2, fn: Math.min },
  max: { arity: 2, fn: Math.max },
}));

const KNOWN_VARS = new Set(['x', 't', 'theta', '\u03b8', 'r']);

export const PLOT_CURVE_COLORS = Object.freeze(['#2563eb', '#dc2626', '#15803d', '#7c3aed']);

export const PLOT_PRESETS = Object.freeze([
  {
    id: 'sine-integral',
    label: 'sin(x) + ∫',
    mode: 'explicit',
    curves: [{ expr: 'sin(x)', color: '#2563eb' }],
    xMin: '-2*pi', xMax: '2*pi', yMin: '-1.6', yMax: '1.6',
    piTicks: true,
    integral: { enabled: true, a: '0', b: 'pi', betweenCurves: false },
    riemann: { enabled: false, a: '0', b: 'pi', n: 6, method: 'midpoint' },
    tangent: { enabled: false, x0: 'pi/3' },
  },
  {
    id: 'parabola-tangent',
    label: 'x² − 1 + tan',
    mode: 'explicit',
    curves: [{ expr: 'x^2 - 1', color: '#2563eb' }],
    xMin: '-3', xMax: '3', yMin: '-2', yMax: '5',
    piTicks: false,
    integral: { enabled: false, a: '0', b: '2', betweenCurves: false },
    riemann: { enabled: false, a: '0', b: '2', n: 6, method: 'midpoint' },
    tangent: { enabled: true, x0: '1' },
  },
  {
    id: 'gaussian',
    label: 'e^(−x²)',
    mode: 'explicit',
    curves: [{ expr: 'exp(-x^2)', color: '#7c3aed' }],
    xMin: '-3.5', xMax: '3.5', yMin: '-0.3', yMax: '1.3',
    piTicks: false,
    integral: { enabled: true, a: '-1', b: '1', betweenCurves: false },
    riemann: { enabled: false, a: '-1', b: '1', n: 8, method: 'midpoint' },
    tangent: { enabled: false, x0: '0.7' },
  },
  {
    id: 'riemann-cubic',
    label: 'Riemann sum',
    mode: 'explicit',
    curves: [{ expr: '0.25*x^2 + 0.5', color: '#2563eb' }],
    xMin: '-1', xMax: '4', yMin: '-0.5', yMax: '4.5',
    piTicks: false,
    integral: { enabled: false, a: '0', b: '3', betweenCurves: false },
    riemann: { enabled: true, a: '0', b: '3', n: 6, method: 'midpoint' },
    tangent: { enabled: false, x0: '1.5' },
  },
  {
    id: 'hyperbola',
    label: '1 / x',
    mode: 'explicit',
    curves: [{ expr: '1/x', color: '#dc2626' }],
    xMin: '-5', xMax: '5', yMin: '-5', yMax: '5',
    piTicks: false,
    integral: { enabled: false, a: '1', b: '3', betweenCurves: false },
    riemann: { enabled: false, a: '1', b: '3', n: 6, method: 'left' },
    tangent: { enabled: false, x0: '1' },
  },
  {
    id: 'lissajous',
    label: 'Lissajous',
    mode: 'parametric',
    paramX: 'sin(3*t)', paramY: 'sin(2*t)',
    tMin: '0', tMax: '2*pi',
    xMin: '-1.4', xMax: '1.4', yMin: '-1.4', yMax: '1.4',
    piTicks: false,
  },
  {
    id: 'cardioid',
    label: 'Cardioid',
    mode: 'polar',
    polarR: '1 + cos(theta)',
    thetaMin: '0', thetaMax: '2*pi',
    xMin: '-1', xMax: '2.4', yMin: '-1.7', yMax: '1.7',
    piTicks: false,
  },
]);

function tokenizeMath(source) {
  const input = String(source || '').trim();
  if (!input) throw new Error('Enter a mathematical expression.');
  if (input.length > 400) throw new Error('Expression is too long (max 400 characters).');
  const raw = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '\u2212') { raw.push({ type: 'op', value: '-' }); i++; continue; } // Unicode minus
    if (ch === '\u00d7' || ch === '\u00b7') { raw.push({ type: 'op', value: '*' }); i++; continue; }
    if (ch === '\u00f7') { raw.push({ type: 'op', value: '/' }); i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let start = i, seenDot = ch === '.';
      i++;
      while (i < input.length) {
        const c = input[i];
        if (/[0-9]/.test(c)) { i++; continue; }
        if (c === '.' && !seenDot) { seenDot = true; i++; continue; }
        break;
      }
      if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
        const expStart = i;
        i++;
        if (i < input.length && (input[i] === '+' || input[i] === '-')) i++;
        const digitsStart = i;
        while (i < input.length && /[0-9]/.test(input[i])) i++;
        if (i === digitsStart) i = expStart; // Not scientific notation (e.g. 2e -> 2 * e)
      }
      const numStr = input.slice(start, i);
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new Error(`Invalid number "${numStr}".`);
      raw.push({ type: 'num', value: val });
      continue;
    }
    if (/[A-Za-z\u03c0\u03c4\u03b8]/.test(ch)) {
      let start = i;
      i++;
      while (i < input.length && /[A-Za-z0-9_\u03c0\u03c4\u03b8]/.test(input[i])) i++;
      const word = input.slice(start, i).toLowerCase();
      // Support implicit multiplication like `2x` handled later, or `xsin(x)` / `pi` / `theta`
      if (Object.hasOwn(FUNCTIONS, word) || Object.hasOwn(CONSTANTS, word) || KNOWN_VARS.has(word)) {
        raw.push({ type: 'ident', value: word });
      } else {
        // Check if word is a single known variable followed by a known function/constant (e.g., xsin -> x * sin)
        const first = word[0];
        const rest = word.slice(1);
        if (KNOWN_VARS.has(first) && (Object.hasOwn(FUNCTIONS, rest) || Object.hasOwn(CONSTANTS, rest))) {
          raw.push({ type: 'ident', value: first });
          raw.push({ type: 'ident', value: rest });
        } else {
          throw new Error(`Unknown symbol "${word}".`);
        }
      }
      continue;
    }
    if ('+-*/^'.includes(ch)) { raw.push({ type: 'op', value: ch }); i++; continue; }
    if (ch === '(' || ch === '[') { raw.push({ type: 'lparen', value: '(' }); i++; continue; }
    if (ch === ')' || ch === ']') { raw.push({ type: 'rparen', value: ')' }); i++; continue; }
    if (ch === ',') { raw.push({ type: 'comma', value: ',' }); i++; continue; }
    throw new Error(`Unexpected character "${ch}".`);
  }

  // Insert implicit `*` tokens where mathematically expected:
  // num/rparen/non-func-ident followed by lparen/ident/num
  const tokens = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const curr = raw[idx];
    if (tokens.length) {
      const prev = tokens[tokens.length - 1];
      const prevIsValue = prev.type === 'num' || prev.type === 'rparen' || (prev.type === 'ident' && !Object.hasOwn(FUNCTIONS, prev.value));
      const currStartsTerm = curr.type === 'lparen' || curr.type === 'ident' || curr.type === 'num';
      if (prevIsValue && currStartsTerm) tokens.push({ type: 'op', value: '*' });
    }
    tokens.push(curr);
    if (tokens.length > MAX_TOKENS) throw new Error('Expression is too complex.');
  }
  return tokens;
}

/** Parse a mathematical expression into a pure AST (zero eval/Function). */
export function parseMathExpression(source) {
  const tokens = tokenizeMath(source);
  let pos = 0;
  const peek = () => tokens[pos] || null;
  const next = () => tokens[pos++] || null;

  function parseAdd(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error('Expression nesting is too deep.');
    let left = parseMul(depth + 1);
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      const right = parseMul(depth + 1);
      left = { kind: 'bin', op, left, right };
    }
    return left;
  }

  function parseMul(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error('Expression nesting is too deep.');
    let left = parseUnary(depth + 1);
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = next().value;
      const right = parseUnary(depth + 1);
      left = { kind: 'bin', op, left, right };
    }
    return left;
  }

  function parseUnary(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error('Expression nesting is too deep.');
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      const arg = parseUnary(depth + 1);
      return op === '-' ? { kind: 'neg', arg } : arg;
    }
    return parsePow(depth + 1);
  }

  function parsePow(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error('Expression nesting is too deep.');
    const base = parsePrimary(depth + 1);
    if (peek()?.type === 'op' && peek().value === '^') {
      next();
      const exp = parseUnary(depth + 1); // Right-associative & allows 2^-x
      return { kind: 'bin', op: '^', left: base, right: exp };
    }
    return base;
  }

  function parsePrimary(depth) {
    if (depth > MAX_AST_DEPTH) throw new Error('Expression nesting is too deep.');
    const tok = peek();
    if (!tok) throw new Error('Incomplete expression.');
    if (tok.type === 'num') {
      next();
      return { kind: 'num', value: tok.value };
    }
    if (tok.type === 'lparen') {
      next();
      const expr = parseAdd(depth + 1);
      if (peek()?.type !== 'rparen') throw new Error('Unclosed parenthesis.');
      next();
      return expr;
    }
    if (tok.type === 'ident') {
      next();
      const name = tok.value;
      if (Object.hasOwn(FUNCTIONS, name)) {
        const spec = FUNCTIONS[name];
        if (peek()?.type !== 'lparen') throw new Error(`Function "${name}" requires parentheses, e.g. ${name}(x).`);
        next();
        const args = [parseAdd(depth + 1)];
        while (peek()?.type === 'comma') {
          next();
          args.push(parseAdd(depth + 1));
        }
        if (peek()?.type !== 'rparen') throw new Error(`Unclosed parenthesis in ${name}(...).`);
        next();
        if (args.length !== spec.arity) throw new Error(`${name}() expects ${spec.arity} argument${spec.arity === 1 ? '' : 's'}.`);
        return { kind: 'call', name, fn: spec.fn, args };
      }
      if (Object.hasOwn(CONSTANTS, name)) {
        return { kind: 'num', value: CONSTANTS[name] };
      }
      if (KNOWN_VARS.has(name)) {
        const canonical = name === '\u03b8' ? 'theta' : name;
        return { kind: 'var', name: canonical };
      }
      throw new Error(`Unknown identifier "${name}".`);
    }
    throw new Error(`Unexpected "${tok.value}".`);
  }

  const ast = parseAdd(0);
  if (pos < tokens.length) throw new Error(`Unexpected "${tokens[pos].value}".`);
  return ast;
}

/** Evaluate a parsed AST with variable bindings `{ x, t, theta }`. */
export function evaluateMathExpression(ast, vars = {}) {
  switch (ast.kind) {
    case 'num': return ast.value;
    case 'var': {
      const v = Object.hasOwn(vars, ast.name) ? vars[ast.name] : NaN;
      return Number.isFinite(v) ? v : NaN;
    }
    case 'neg': return -evaluateMathExpression(ast.arg, vars);
    case 'bin': {
      const l = evaluateMathExpression(ast.left, vars);
      const r = evaluateMathExpression(ast.right, vars);
      if (ast.op === '+') return l + r;
      if (ast.op === '-') return l - r;
      if (ast.op === '*') return l * r;
      if (ast.op === '/') return r === 0 ? NaN : l / r;
      if (ast.op === '^') return Math.pow(l, r);
      return NaN;
    }
    case 'call': {
      if (ast.args.length === 1) return ast.fn(evaluateMathExpression(ast.args[0], vars));
      return ast.fn(evaluateMathExpression(ast.args[0], vars), evaluateMathExpression(ast.args[1], vars));
    }
    default: return NaN;
  }
}

/** Parse a numeric constant expression such as `-2*pi`, `pi/2`, or `3.5`. */
export function parseMathConstant(value, fallback = NaN) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  try {
    const ast = parseMathExpression(text);
    const out = evaluateMathExpression(ast, {});
    return Number.isFinite(out) ? out : fallback;
  } catch {
    return fallback;
  }
}

function niceStep(span, targetTicks = 6) {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / Math.max(2, targetTicks);
  if (!Number.isFinite(raw) || raw <= 0) return span;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  if (!Number.isFinite(mag) || mag <= 0) return raw;
  const norm = raw / mag;
  const mult = norm <= 1.4 ? 1 : norm <= 3 ? 2 : norm <= 7 ? 5 : 10;
  const step = mult * mag;
  return Number.isFinite(step) && step > 0 ? step : raw;
}

function formatNumericTick(val, step = 1, asLatex = false) {
  const zeroTol = Number.isFinite(step) && step > 0 ? step * 1e-6 : 1e-9;
  if (Math.abs(val) < zeroTol) return '0';
  const abs = Math.abs(val);
  if (abs >= 1e-4 && abs < 1e7) {
    const rounded = Math.round(val * 1e6) / 1e6;
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }
  const [rawMant, rawExp] = val.toExponential(2).split('e');
  const mant = rawMant.replace(/\.?0+$/, '');
  const exp = Number(rawExp);
  if (asLatex) {
    if (mant === '1') return `10^{${exp}}`;
    if (mant === '-1') return `-10^{${exp}}`;
    return `${mant}\\times 10^{${exp}}`;
  }
  return `${mant}e${exp}`;
}

function formatPiTick(k, denom, asLatex) {
  if (k === 0) return '0';
  const sign = k < 0 ? '-' : '';
  const absK = Math.abs(k);
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(absK, denom);
  const num = absK / g, den = denom / g;
  if (den === 1) {
    if (asLatex) return num === 1 ? `${sign}\\pi` : `${sign}${num}\\pi`;
    return num === 1 ? `${sign}π` : `${sign}${num}π`;
  }
  if (asLatex) return num === 1 ? `${sign}\\frac{\\pi}{${den}}` : `${sign}\\frac{${num}\\pi}{${den}}`;
  return num === 1 ? `${sign}π/${den}` : `${sign}${num}π/${den}`;
}

function computeTicks(min, max, { piMode = false, asLatex = true } = {}) {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return [];
  const eps = span * 1e-9;
  const ticks = [];
  if (piMode) {
    const piSpan = span / Math.PI;
    const denom = piSpan <= 1.6 ? 4 : piSpan <= 3.1 ? 2 : 1;
    const step = Math.PI / denom;
    const startK = Math.ceil((min - eps) / step);
    const endK = Math.floor((max + eps) / step);
    const stride = Math.max(1, Math.ceil((endK - startK) / 6));
    if (
      Number.isFinite(startK) && Number.isFinite(endK) && Number.isFinite(stride) &&
      Math.abs(startK) <= Number.MAX_SAFE_INTEGER && Math.abs(endK) <= Number.MAX_SAFE_INTEGER
    ) {
      let guard = 0;
      for (let k = startK; k <= endK && ticks.length < 12 && guard++ < 64; ) {
        const value = k * step;
        if (value >= min - eps && value <= max + eps && Math.abs(value) >= step * 0.25) {
          ticks.push({ value, label: formatPiTick(k, denom, asLatex) });
        }
        const nextK = k + stride;
        if (!(nextK > k)) break;
        k = nextK;
      }
      return ticks;
    }
  }
  const step = niceStep(span, 6);
  if (!Number.isFinite(step) || step <= 0) return [];
  const start = Math.ceil((min - eps) / step);
  const end = Math.floor((max + eps) / step);
  if (
    !Number.isFinite(start) || !Number.isFinite(end) ||
    Math.abs(start) > Number.MAX_SAFE_INTEGER || Math.abs(end) > Number.MAX_SAFE_INTEGER
  ) {
    for (let i = 1; i <= 5; i++) {
      const value = min + (span * i) / 6;
      if (Number.isFinite(value)) ticks.push({ value, label: formatNumericTick(value, step, asLatex) });
    }
    return ticks;
  }
  let guard = 0;
  for (let i = start; i <= end && ticks.length < 12 && guard++ < 64; i++) {
    const value = i * step;
    if (value < min - eps || value > max + eps) continue;
    if (Math.abs(value) < step * 0.25) continue;
    ticks.push({ value, label: formatNumericTick(value, step, asLatex) });
  }
  return ticks;
}

/** Clip an explicit y(x) sample sequence into clean continuous screen-space polylines,
 * automatically splitting at vertical asymptotes and jump discontinuities. */
function sampleExplicitSegments(ast, xMin, xMax, yMin, yMax, toScreen, samples = 240) {
  const ySpan = yMax - yMin;
  const clipLo = yMin - ySpan * 0.02;
  const clipHi = yMax + ySpan * 0.02;
  const dx = (xMax - xMin) / samples;
  const raw = [];
  for (let i = 0; i <= samples; i++) {
    const x = xMin + i * dx;
    const y = evaluateMathExpression(ast, { x });
    raw.push({ x, y });
  }

  const segments = [];
  let current = [];
  const flush = () => {
    if (current.length >= 2) segments.push(current);
    current = [];
  };
  const clampY = y => Math.max(yMin, Math.min(yMax, y));

  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const valid = Number.isFinite(p.y);
    const inRange = valid && p.y >= clipLo && p.y <= clipHi;
    if (!valid) { flush(); continue; }

    if (i > 0) {
      const prev = raw[i - 1];
      const prevValid = Number.isFinite(prev.y);
      const prevIn = prevValid && prev.y >= clipLo && prev.y <= clipHi;
      if (prevValid) {
        const jump = Math.abs(p.y - prev.y);
        // Detect asymptote or large jump discontinuity
        if (jump > ySpan * 0.72) {
          const midY = evaluateMathExpression(ast, { x: (prev.x + p.x) / 2 });
          const midFar = !Number.isFinite(midY) || Math.abs(midY - (prev.y + p.y) / 2) > ySpan * 0.25 || ((prev.y - yMin) * (p.y - yMax) < 0 && Math.abs(midY) > Math.max(Math.abs(yMin), Math.abs(yMax)) * 1.4);
          if (midFar || (!prevIn && !inRange)) {
            flush();
            if (inRange) current.push(toScreen(p.x, clampY(p.y)));
            continue;
          }
        }
        // Entering viewport from out-of-range
        if (!prevIn && inRange) {
          const edge = prev.y > yMax ? yMax : yMin;
          const t = (edge - prev.y) / ((p.y - prev.y) || 1);
          if (t >= 0 && t <= 1) current.push(toScreen(prev.x + (p.x - prev.x) * t, edge));
          current.push(toScreen(p.x, clampY(p.y)));
          continue;
        }
        // Exiting viewport from in-range
        if (prevIn && !inRange) {
          const edge = p.y > yMax ? yMax : yMin;
          const t = (edge - prev.y) / ((p.y - prev.y) || 1);
          if (t >= 0 && t <= 1) current.push(toScreen(prev.x + (p.x - prev.x) * t, edge));
          flush();
          continue;
        }
      }
    }

    if (inRange) current.push(toScreen(p.x, clampY(p.y)));
    else flush();
  }
  flush();
  return segments;
}

/** Clip a general parametric/polar sample sequence to [xMin,xMax] x [yMin,yMax]. */
function sampleParametricSegments(evalPoint, tMin, tMax, xMin, xMax, yMin, yMax, toScreen, samples = 260) {
  const xSpan = xMax - xMin, ySpan = yMax - yMin, tSpan = tMax - tMin;
  if (!Number.isFinite(xSpan) || !Number.isFinite(ySpan) || !Number.isFinite(tSpan) || xSpan <= 0 || ySpan <= 0 || tSpan <= 0) return [];
  const segments = [];
  let current = [];
  const flush = () => { if (current.length >= 2) segments.push(current); current = []; };
  let prev = null;
  for (let i = 0; i <= samples; i++) {
    const t = tMin + (tSpan * i) / samples;
    const pt = evalPoint(t);
    const valid = pt && Number.isFinite(pt.x) && Number.isFinite(pt.y);
    const inBox = valid && pt.x >= xMin - xSpan * 0.02 && pt.x <= xMax + xSpan * 0.02 && pt.y >= yMin - ySpan * 0.02 && pt.y <= yMax + ySpan * 0.02;
    if (!valid || !inBox) { flush(); prev = null; continue; }
    if (prev && (Math.abs(pt.x - prev.x) > xSpan * 0.45 || Math.abs(pt.y - prev.y) > ySpan * 0.45)) flush();
    current.push(toScreen(Math.max(xMin, Math.min(xMax, pt.x)), Math.max(yMin, Math.min(yMax, pt.y))));
    prev = pt;
  }
  flush();
  return segments;
}

/** Generate clean, editable Figure Studio vector items for an offline 2D math plot. */
export function buildMathPlotItems(config = {}) {
  const mode = ['explicit', 'parametric', 'polar'].includes(config.mode) ? config.mode : 'explicit';
  const xMin = parseMathConstant(config.xMin, -6.2831853);
  const xMax = parseMathConstant(config.xMax, 6.2831853);
  const yMin = parseMathConstant(config.yMin, -2);
  const yMax = parseMathConstant(config.yMax, 2);
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax <= xMin || !Number.isFinite(xMax - xMin)) throw new Error('Set a valid x range where x_min < x_max.');
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin || !Number.isFinite(yMax - yMin)) throw new Error('Set a valid y range where y_min < y_max.');

  const box = config.box || { x: 160, y: 100, width: 640, height: 420 };
  const layerId = config.layerId || 'layer-1';
  const groupId = config.groupId || null;
  let seq = 0;
  const nextId = typeof config.idFactory === 'function' ? config.idFactory : () => `plot-${++seq}`;
  const wrapGroup = item => (groupId ? { ...item, groupId } : item);

  const toScreen = (wx, wy) => ({
    x: Math.round((box.x + ((wx - xMin) / (xMax - xMin)) * box.width) * 100) / 100,
    y: Math.round((box.y + (1 - (wy - yMin) / (yMax - yMin)) * box.height) * 100) / 100,
  });

  const tickMode = ['latex', 'text', 'none'].includes(config.tickMode) ? config.tickMode : 'latex';
  const asLatex = tickMode === 'latex';
  const piTicks = Boolean(config.piTicks);
  const showAxes = config.showAxes !== false;
  const showGrid = config.showGrid !== false;

  const items = [];
  const xTicks = computeTicks(xMin, xMax, { piMode: piTicks, asLatex });
  const yTicks = computeTicks(yMin, yMax, { piMode: false, asLatex });

  // 1. Subtle coordinate grid lines
  if (showGrid) {
    for (const tk of xTicks) {
      const p0 = toScreen(tk.value, yMin), p1 = toScreen(tk.value, yMax);
      items.push(wrapGroup({ id: nextId('grid'), type: 'line', layerId, color: '#64748b', thickness: 1, opacity: 0.22, lineStyle: 'dotted', x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y }));
    }
    for (const tk of yTicks) {
      const p0 = toScreen(xMin, tk.value), p1 = toScreen(xMax, tk.value);
      items.push(wrapGroup({ id: nextId('grid'), type: 'line', layerId, color: '#64748b', thickness: 1, opacity: 0.22, lineStyle: 'dotted', x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y }));
    }
  }

  // Parse explicit curves early so overlays (integral / Riemann / tangent) can draw behind curves
  const parsedCurves = [];
  if (mode === 'explicit') {
    const rawCurves = Array.isArray(config.curves) && config.curves.length
      ? config.curves
      : [{ expr: config.expr || 'sin(x)', color: PLOT_CURVE_COLORS[0] }];
    for (let idx = 0; idx < Math.min(4, rawCurves.length); idx++) {
      const row = rawCurves[idx];
      const expr = String(row?.expr || '').trim();
      if (!expr) continue;
      parsedCurves.push({
        ast: parseMathExpression(expr),
        expr,
        color: row.color || PLOT_CURVE_COLORS[idx % PLOT_CURVE_COLORS.length],
        thickness: Math.max(1, Math.min(10, Number(row.thickness) || 2.5)),
      });
    }
    if (!parsedCurves.length) throw new Error('Enter at least one function y = f(x).');
  }

  // 2. Calculus Overlays (Explicit mode) — drawn behind axes & curves
  if (mode === 'explicit' && parsedCurves.length) {
    const primary = parsedCurves[0];
    const secondary = parsedCurves[1] || null;
    const clampY = y => Math.max(yMin, Math.min(yMax, y));

    if (config.integral?.enabled) {
      let a = parseMathConstant(config.integral.a, 0);
      let b = parseMathConstant(config.integral.b, Math.PI);
      const minSpan = (xMax - xMin) * 1e-9;
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(b - a) && Math.abs(b - a) > minSpan) {
        if (a > b) [a, b] = [b, a];
        a = Math.max(xMin, Math.min(xMax, a));
        b = Math.max(xMin, Math.min(xMax, b));
        if (b > a) {
          const steps = 80;
          const ySpan = yMax - yMin;
          const shadeColor = config.integral.color || primary.color;
          const fillAlpha = Math.max(0.08, Math.min(0.65, Number(config.integral.fillOpacity) || 0.22));
          const useBetween = Boolean(config.integral.betweenCurves && secondary);
          let topPts = [];
          let botPts = [];
          let prevX = null, prevY1 = null, prevY2 = null;
          const flushIntegralRun = () => {
            if (topPts.length >= 2) {
              const poly = [...topPts, ...botPts.reverse()];
              items.push(wrapGroup({
                id: nextId('integral'),
                type: 'polyline',
                layerId,
                color: shadeColor,
                fill: shadeColor,
                fillOpacity: fillAlpha,
                thickness: 1,
                opacity: 0.55,
                closed: true,
                points: poly,
              }));
            }
            topPts = [];
            botPts = [];
            prevX = null;
            prevY1 = null;
            prevY2 = null;
          };
          const hasDiscontinuity = (ast, px, py, cx, cy) => {
            if (Math.abs(cy - py) <= ySpan * 0.72) return false;
            const midY = evaluateMathExpression(ast, { x: (px + cx) / 2 });
            return !Number.isFinite(midY)
              || Math.abs(midY - (py + cy) / 2) > ySpan * 0.25
              || ((py - yMin) * (cy - yMax) < 0 && Math.abs(midY) > Math.max(Math.abs(yMin), Math.abs(yMax)) * 1.4);
          };
          for (let i = 0; i <= steps; i++) {
            const wx = a + ((b - a) * i) / steps;
            const y1 = evaluateMathExpression(primary.ast, { x: wx });
            const y2 = useBetween ? evaluateMathExpression(secondary.ast, { x: wx }) : 0;
            if (!Number.isFinite(y1) || !Number.isFinite(y2)) {
              flushIntegralRun();
              continue;
            }
            if (
              prevX !== null &&
              (hasDiscontinuity(primary.ast, prevX, prevY1, wx, y1) ||
                (useBetween && hasDiscontinuity(secondary.ast, prevX, prevY2, wx, y2)))
            ) {
              flushIntegralRun();
            }
            topPts.push(toScreen(wx, clampY(y1)));
            botPts.push(toScreen(wx, clampY(y2)));
            prevX = wx;
            prevY1 = y1;
            prevY2 = y2;
          }
          flushIntegralRun();
        }
      }
    }

    if (config.riemann?.enabled) {
      let a = parseMathConstant(config.riemann.a, 0);
      let b = parseMathConstant(config.riemann.b, 3);
      const n = Math.max(1, Math.min(40, Math.round(Number(config.riemann.n) || 6)));
      const method = ['left', 'midpoint', 'right'].includes(config.riemann.method) ? config.riemann.method : 'midpoint';
      const minSpan = (xMax - xMin) * 1e-9;
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(b - a) && Math.abs(b - a) > minSpan) {
        if (a > b) [a, b] = [b, a];
        const barW = (b - a) / n;
        const barColor = config.riemann.color || '#d97706';
        for (let i = 0; i < n; i++) {
          const lx = a + i * barW;
          const rx = lx + barW;
          const clx = Math.max(xMin, lx);
          const crx = Math.min(xMax, rx);
          if (crx <= clx) continue;
          const sx = method === 'left' ? lx : method === 'right' ? rx : (lx + rx) / 2;
          const sy = evaluateMathExpression(primary.ast, { x: sx });
          if (!Number.isFinite(sy)) continue;
          const cy0 = clampY(0), cys = clampY(sy);
          if (cy0 === cys && (sy < yMin || sy > yMax)) continue;
          const p0 = toScreen(clx, cy0);
          const p1 = toScreen(crx, cys);
          items.push(wrapGroup({
            id: nextId('riemann'),
            type: 'rectangle',
            layerId,
            color: barColor,
            fill: barColor,
            fillOpacity: 0.22,
            thickness: 1.5,
            x1: Math.min(p0.x, p1.x),
            y1: Math.min(p0.y, p1.y),
            x2: Math.max(p0.x, p1.x),
            y2: Math.max(p0.y, p1.y),
          }));
        }
      }
    }
  }

  // 3. Axes + Tick Marks + Labels
  const axisYWorld = yMin <= 0 && yMax >= 0 ? 0 : yMin;
  const axisXWorld = xMin <= 0 && xMax >= 0 ? 0 : xMin;
  if (showAxes) {
    const xStart = toScreen(xMin, axisYWorld);
    const xEnd = toScreen(xMax, axisYWorld);
    const yStart = toScreen(axisXWorld, yMin);
    const yEnd = toScreen(axisXWorld, yMax);
    items.push(wrapGroup({ id: nextId('axis-x'), type: 'line', layerId, color: '#111827', thickness: 1.9, x1: xStart.x, y1: xStart.y, x2: xEnd.x + 12, y2: xEnd.y, arrowEnd: 'stealth' }));
    items.push(wrapGroup({ id: nextId('axis-y'), type: 'line', layerId, color: '#111827', thickness: 1.9, x1: yStart.x, y1: yStart.y, x2: yEnd.x, y2: yEnd.y - 12, arrowEnd: 'stealth' }));

    const makeLabel = (labelStr, lx, ly, align = 'center', fontSize = 15) => (
      asLatex
        ? wrapGroup({ id: nextId('lbl'), type: 'math', layerId, color: '#334155', thickness: 1.5, latex: labelStr, x: lx, y: ly, fontSize, width: Math.max(14, labelStr.length * 9), height: Math.round(fontSize * 1.2), baseline: Math.round(fontSize * 0.9), align, anchor: 'top', noteId: null, noteTitle: '', context: null })
        : wrapGroup({ id: nextId('lbl'), type: 'text', layerId, color: '#334155', thickness: 1.5, text: labelStr, x: align === 'center' ? lx - labelStr.length * 4 : align === 'right' ? lx - labelStr.length * 8 : lx, y: ly, fontSize: fontSize - 1, width: Math.max(12, labelStr.length * 8.5), height: Math.round(fontSize * 1.2) })
    );

    for (const tk of xTicks) {
      const pt = toScreen(tk.value, axisYWorld);
      items.push(wrapGroup({ id: nextId('xtick'), type: 'line', layerId, color: '#111827', thickness: 1.4, x1: pt.x, y1: pt.y - 4, x2: pt.x, y2: pt.y + 4 }));
      if (tickMode !== 'none') items.push(makeLabel(tk.label, pt.x, pt.y + 8, 'center', 14));
    }
    for (const tk of yTicks) {
      const pt = toScreen(axisXWorld, tk.value);
      items.push(wrapGroup({ id: nextId('ytick'), type: 'line', layerId, color: '#111827', thickness: 1.4, x1: pt.x - 4, y1: pt.y, x2: pt.x + 4, y2: pt.y }));
      if (tickMode !== 'none') items.push(makeLabel(tk.label, pt.x - 9, pt.y - 8, 'right', 14));
    }
    if (tickMode !== 'none') {
      items.push(makeLabel('x', xEnd.x + 17, xEnd.y - 9, 'left', 17));
      items.push(makeLabel('y', yEnd.x + 9, yEnd.y - 18, 'left', 17));
    }
  }

  // 4. Function Curves
  if (mode === 'explicit') {
    for (const curve of parsedCurves) {
      const segs = sampleExplicitSegments(curve.ast, xMin, xMax, yMin, yMax, toScreen);
      for (const pts of segs) {
        items.push(wrapGroup({
          id: nextId('curve'),
          type: 'polyline',
          layerId,
          color: curve.color,
          thickness: curve.thickness,
          points: pts,
        }));
      }
    }

    // Tangent Line + Contact Point
    if (config.tangent?.enabled && parsedCurves.length) {
      const x0 = parseMathConstant(config.tangent.x0, 1);
      const y0 = evaluateMathExpression(parsedCurves[0].ast, { x: x0 });
      const h = Math.max(1e-5, (xMax - xMin) * 1e-5);
      const yPlus = evaluateMathExpression(parsedCurves[0].ast, { x: x0 + h });
      const yMinus = evaluateMathExpression(parsedCurves[0].ast, { x: x0 - h });
      const slope = (yPlus - yMinus) / (2 * h);
      if (Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(slope)) {
        const spanX = (xMax - xMin) * 0.28;
        let sMin = Math.max(-spanX, xMin - x0);
        let sMax = Math.min(spanX, xMax - x0);
        let visible = sMax > sMin + 1e-9;
        if (visible) {
          if (Math.abs(slope) <= 1e-12) {
            visible = y0 >= yMin && y0 <= yMax;
          } else {
            const t1 = (yMin - y0) / slope;
            const t2 = (yMax - y0) / slope;
            sMin = Math.max(sMin, Math.min(t1, t2));
            sMax = Math.min(sMax, Math.max(t1, t2));
            visible = sMax > sMin + 1e-9;
          }
        }
        const tanColor = config.tangent.color || '#dc2626';
        if (visible) {
          const lx = Math.max(xMin, Math.min(xMax, x0 + sMin));
          const rx = Math.max(xMin, Math.min(xMax, x0 + sMax));
          const ly = Math.max(yMin, Math.min(yMax, y0 + slope * sMin));
          const ry = Math.max(yMin, Math.min(yMax, y0 + slope * sMax));
          const p1 = toScreen(lx, ly), p2 = toScreen(rx, ry);
          items.push(wrapGroup({ id: nextId('tangent'), type: 'line', layerId, color: tanColor, thickness: 2, lineStyle: 'dashed', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }));
        }
        if (x0 >= xMin && x0 <= xMax && y0 >= yMin && y0 <= yMax) {
          const pc = toScreen(x0, y0);
          items.push(wrapGroup({ id: nextId('tan-dot'), type: 'point-dot', layerId, color: tanColor, thickness: 2, x1: pc.x - 4.5, y1: pc.y - 4.5, x2: pc.x + 4.5, y2: pc.y + 4.5 }));
        }
      }
    }
  } else if (mode === 'parametric') {
    const astX = parseMathExpression(config.paramX || 'cos(t)');
    const astY = parseMathExpression(config.paramY || 'sin(t)');
    const tMin = parseMathConstant(config.tMin, 0);
    const tMax = parseMathConstant(config.tMax, Math.PI * 2);
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin || !Number.isFinite(tMax - tMin)) throw new Error('Set a valid parameter range t_min < t_max.');
    const segs = sampleParametricSegments(
      t => ({ x: evaluateMathExpression(astX, { t }), y: evaluateMathExpression(astY, { t }) }),
      tMin, tMax, xMin, xMax, yMin, yMax, toScreen,
    );
    const col = config.color || PLOT_CURVE_COLORS[0];
    for (const pts of segs) {
      items.push(wrapGroup({ id: nextId('param'), type: 'polyline', layerId, color: col, thickness: 2.5, points: pts }));
    }
  } else if (mode === 'polar') {
    const astR = parseMathExpression(config.polarR || '1 + cos(theta)');
    const thMin = parseMathConstant(config.thetaMin, 0);
    const thMax = parseMathConstant(config.thetaMax, Math.PI * 2);
    if (!Number.isFinite(thMin) || !Number.isFinite(thMax) || thMax <= thMin || !Number.isFinite(thMax - thMin)) throw new Error('Set a valid angle range θ_min < θ_max.');
    const segs = sampleParametricSegments(
      theta => {
        const r = evaluateMathExpression(astR, { theta, t: theta, x: theta });
        return { x: r * Math.cos(theta), y: r * Math.sin(theta) };
      },
      thMin, thMax, xMin, xMax, yMin, yMax, toScreen,
    );
    const col = config.color || PLOT_CURVE_COLORS[0];
    for (const pts of segs) {
      items.push(wrapGroup({ id: nextId('polar'), type: 'polyline', layerId, color: col, thickness: 2.5, points: pts }));
    }
  }

  return items;
}

/** Create the interactive offline 2D Function Plotter <dialog> (always via doc.createElement). */
export function createPlotterDialog({ doc, renderPreview, onInsert, hasMathRenderer = true }) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'dp-plotter-dialog';
  dialog.setAttribute('aria-label', '2D Mathematical Function Plotter');

  const form = doc.createElement('form');
  form.className = 'dp-plotter-form';
  form.noValidate = true;

  // Header
  const header = doc.createElement('div');
  header.className = 'dp-plotter-header';
  const title = doc.createElement('h3');
  title.textContent = '2D Function Plotter';
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'dp-plotter-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Close plotter');
  header.append(title, closeBtn);

  // Presets strip
  const presetsRow = doc.createElement('div');
  presetsRow.className = 'dp-plotter-presets';
  const presetsLabel = doc.createElement('span');
  presetsLabel.textContent = 'Presets:';
  presetsRow.append(presetsLabel);

  // Mode tabs
  const tabsRow = doc.createElement('div');
  tabsRow.className = 'dp-plotter-tabs';
  tabsRow.setAttribute('role', 'tablist');
  const modes = [
    ['explicit', 'Explicit y = f(x)'],
    ['parametric', 'Parametric (x(t), y(t))'],
    ['polar', 'Polar r = f(θ)'],
  ];
  const tabBtns = new Map();
  for (const [m, text] of modes) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.dataset.plotMode = m;
    b.setAttribute('role', 'tab');
    b.textContent = text;
    tabsRow.append(b);
    tabBtns.set(m, b);
  }

  // Main 2-column body
  const body = doc.createElement('div');
  body.className = 'dp-plotter-body';

  const left = doc.createElement('div');
  left.className = 'dp-plotter-controls';

  const right = doc.createElement('div');
  right.className = 'dp-plotter-preview-col';
  const previewCanvas = doc.createElement('canvas');
  previewCanvas.className = 'dp-plotter-preview';
  previewCanvas.width = 290;
  previewCanvas.height = 220;
  const previewError = doc.createElement('p');
  previewError.className = 'dp-plotter-error';
  previewError.hidden = true;
  const previewHint = doc.createElement('small');
  previewHint.className = 'dp-plotter-hint';
  previewHint.textContent = 'Supports +, -, *, /, ^, pi, e, sin, cos, tan, exp, ln, sqrt, abs, implicit 2x.';
  right.append(previewCanvas, previewError, previewHint);

  // State
  let activeMode = 'explicit';
  let curves = [{ expr: 'sin(x)', color: PLOT_CURVE_COLORS[0] }];

  // Explicit curves container
  const explicitWrap = doc.createElement('div');
  explicitWrap.className = 'dp-plotter-section';
  const curveList = doc.createElement('div');
  curveList.className = 'dp-plotter-curves';
  const addCurveBtn = doc.createElement('button');
  addCurveBtn.type = 'button';
  addCurveBtn.className = 'dp-plotter-add-curve';
  addCurveBtn.textContent = '+ Add curve';
  explicitWrap.append(curveList, addCurveBtn);

  // Parametric fields
  const paramWrap = doc.createElement('div');
  paramWrap.className = 'dp-plotter-section';
  paramWrap.hidden = true;
  const makeField = (labelText, value, placeholder = '', width = '') => {
    const lbl = doc.createElement('label');
    lbl.className = 'dp-plotter-field';
    const sp = doc.createElement('span');
    sp.textContent = labelText;
    const inp = doc.createElement('input');
    inp.type = 'text';
    inp.value = value;
    if (placeholder) inp.placeholder = placeholder;
    if (width) inp.style.width = width;
    inp.spellcheck = false;
    lbl.append(sp, inp);
    return { lbl, inp };
  };
  const paramX = makeField('x(t) =', 'sin(3*t)');
  const paramY = makeField('y(t) =', 'sin(2*t)');
  const paramTRow = doc.createElement('div');
  paramTRow.className = 'dp-plotter-row';
  const tMin = makeField('t min', '0');
  const tMax = makeField('t max', '2*pi');
  paramTRow.append(tMin.lbl, tMax.lbl);
  paramWrap.append(paramX.lbl, paramY.lbl, paramTRow);

  // Polar fields
  const polarWrap = doc.createElement('div');
  polarWrap.className = 'dp-plotter-section';
  polarWrap.hidden = true;
  const polarR = makeField('r(θ) =', '1 + cos(theta)');
  const polarRow = doc.createElement('div');
  polarRow.className = 'dp-plotter-row';
  const thetaMin = makeField('θ min', '0');
  const thetaMax = makeField('θ max', '2*pi');
  polarRow.append(thetaMin.lbl, thetaMax.lbl);
  polarWrap.append(polarR.lbl, polarRow);

  // Ranges
  const rangeRow1 = doc.createElement('div');
  rangeRow1.className = 'dp-plotter-row';
  const xMin = makeField('x min', '-2*pi');
  const xMax = makeField('x max', '2*pi');
  rangeRow1.append(xMin.lbl, xMax.lbl);

  const rangeRow2 = doc.createElement('div');
  rangeRow2.className = 'dp-plotter-row';
  const yMin = makeField('y min', '-1.6');
  const yMax = makeField('y max', '1.6');
  rangeRow2.append(yMin.lbl, yMax.lbl);

  // Axes / ticks options
  const optsRow = doc.createElement('div');
  optsRow.className = 'dp-plotter-checks';
  const makeCheck = (text, checked) => {
    const lbl = doc.createElement('label');
    const cb = doc.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    lbl.append(cb, doc.createTextNode ? doc.createTextNode(' ' + text) : Object.assign(doc.createElement('span'), { textContent: text }));
    return { lbl, cb };
  };
  const showAxes = makeCheck('Axes', true);
  const showGrid = makeCheck('Grid', true);
  const piTicks = makeCheck('π ticks', true);
  const tickModeWrap = doc.createElement('label');
  tickModeWrap.className = 'dp-plotter-inline-select';
  const tickModeLabel = doc.createElement('span');
  tickModeLabel.textContent = 'Labels';
  const tickModeSelect = doc.createElement('select');
  for (const [val, txt] of [['latex', 'LaTeX'], ['text', 'Plain'], ['none', 'None']]) {
    const o = doc.createElement('option');
    o.value = val;
    o.textContent = txt;
    tickModeSelect.append(o);
  }
  tickModeSelect.value = hasMathRenderer ? 'latex' : 'text';
  tickModeWrap.append(tickModeLabel, tickModeSelect);
  optsRow.append(showAxes.lbl, showGrid.lbl, piTicks.lbl, tickModeWrap);

  // Collapsible Calculus Overlays (Explicit mode)
  const calcDetails = doc.createElement('details');
  calcDetails.className = 'dp-plotter-calc';
  const calcSummary = doc.createElement('summary');
  calcSummary.textContent = 'Calculus overlays (Integral, Riemann, Tangent)';
  const calcInner = doc.createElement('div');
  calcInner.className = 'dp-plotter-calc-body';

  const intRow = doc.createElement('div');
  intRow.className = 'dp-plotter-row';
  const intEnabled = makeCheck('Shade ∫', true);
  const intA = makeField('a', '0');
  const intB = makeField('b', 'pi');
  const intBetween = makeCheck('y₁–y₂', false);
  intRow.append(intEnabled.lbl, intA.lbl, intB.lbl, intBetween.lbl);

  const rieRow = doc.createElement('div');
  rieRow.className = 'dp-plotter-row';
  const rieEnabled = makeCheck('Riemann', false);
  const rieA = makeField('a', '0');
  const rieB = makeField('b', '3');
  const rieN = makeField('n', '6');
  const rieMethod = doc.createElement('select');
  for (const [val, txt] of [['left', 'Left'], ['midpoint', 'Mid'], ['right', 'Right']]) {
    const o = doc.createElement('option');
    o.value = val;
    o.textContent = txt;
    rieMethod.append(o);
  }
  rieMethod.value = 'midpoint';
  rieRow.append(rieEnabled.lbl, rieA.lbl, rieB.lbl, rieN.lbl, rieMethod);

  const tanRow = doc.createElement('div');
  tanRow.className = 'dp-plotter-row';
  const tanEnabled = makeCheck('Tangent at x₀', false);
  const tanX0 = makeField('x₀', 'pi/3');
  tanRow.append(tanEnabled.lbl, tanX0.lbl);

  calcInner.append(intRow, rieRow, tanRow);
  calcDetails.append(calcSummary, calcInner);

  left.append(explicitWrap, paramWrap, polarWrap, rangeRow1, rangeRow2, optsRow, calcDetails);
  body.append(left, right);

  // Footer
  const footer = doc.createElement('div');
  footer.className = 'dp-plotter-footer';
  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = 'Cancel';
  const insertBtn = doc.createElement('button');
  insertBtn.type = 'submit';
  insertBtn.className = 'dp-primary';
  insertBtn.dataset.dpPlot = 'insert';
  insertBtn.textContent = 'Insert Plot';
  footer.append(cancelBtn, insertBtn);

  form.append(header, presetsRow, tabsRow, body, footer);
  dialog.append(form);

  function renderCurveInputs() {
    curveList.replaceChildren();
    curves.forEach((row, idx) => {
      const wrap = doc.createElement('div');
      wrap.className = 'dp-plotter-curve-row';
      const colorInp = doc.createElement('input');
      colorInp.type = 'color';
      colorInp.value = row.color;
      colorInp.setAttribute('aria-label', `Curve ${idx + 1} color`);
      colorInp.addEventListener('input', () => { row.color = colorInp.value; updatePreview(); });
      const tag = doc.createElement('span');
      tag.textContent = `y${idx + 1} =`;
      const exprInp = doc.createElement('input');
      exprInp.type = 'text';
      exprInp.value = row.expr;
      exprInp.spellcheck = false;
      exprInp.placeholder = 'sin(x)';
      exprInp.setAttribute('aria-label', `Curve ${idx + 1} expression`);
      exprInp.addEventListener('input', () => { row.expr = exprInp.value; updatePreview(); });
      wrap.append(colorInp, tag, exprInp);
      if (curves.length > 1) {
        const rm = doc.createElement('button');
        rm.type = 'button';
        rm.textContent = '×';
        rm.title = 'Remove curve';
        rm.addEventListener('click', () => { curves.splice(idx, 1); renderCurveInputs(); updatePreview(); });
        wrap.append(rm);
      }
      curveList.append(wrap);
    });
    addCurveBtn.hidden = curves.length >= 4;
  }

  function setMode(nextMode) {
    activeMode = nextMode;
    for (const [m, b] of tabBtns) b.setAttribute('aria-selected', String(m === nextMode));
    explicitWrap.hidden = nextMode !== 'explicit';
    paramWrap.hidden = nextMode !== 'parametric';
    polarWrap.hidden = nextMode !== 'polar';
    calcDetails.hidden = nextMode !== 'explicit';
    updatePreview();
  }

  function readConfig(box, { tickModeOverride = null } = {}) {
    return {
      mode: activeMode,
      curves: curves.map(c => ({ ...c })),
      paramX: paramX.inp.value,
      paramY: paramY.inp.value,
      tMin: tMin.inp.value,
      tMax: tMax.inp.value,
      polarR: polarR.inp.value,
      thetaMin: thetaMin.inp.value,
      thetaMax: thetaMax.inp.value,
      xMin: xMin.inp.value,
      xMax: xMax.inp.value,
      yMin: yMin.inp.value,
      yMax: yMax.inp.value,
      showAxes: showAxes.cb.checked,
      showGrid: showGrid.cb.checked,
      piTicks: piTicks.cb.checked,
      tickMode: tickModeOverride ?? tickModeSelect.value,
      integral: {
        enabled: intEnabled.cb.checked,
        a: intA.inp.value,
        b: intB.inp.value,
        betweenCurves: intBetween.cb.checked,
      },
      riemann: {
        enabled: rieEnabled.cb.checked,
        a: rieA.inp.value,
        b: rieB.inp.value,
        n: Number(rieN.inp.value) || 6,
        method: rieMethod.value,
      },
      tangent: {
        enabled: tanEnabled.cb.checked,
        x0: tanX0.inp.value,
      },
      box,
    };
  }

  function updatePreview() {
    try {
      const items = buildMathPlotItems(readConfig({ x: 34, y: 20, width: 224, height: 170 }, { tickModeOverride: tickModeSelect.value === 'none' ? 'none' : 'text' }));
      previewError.hidden = true;
      insertBtn.disabled = false;
      renderPreview?.(previewCanvas, items);
    } catch (err) {
      previewError.textContent = err?.message || String(err);
      previewError.hidden = false;
      insertBtn.disabled = true;
    }
  }

  function applyPreset(preset) {
    if (preset.curves) curves = preset.curves.map(c => ({ ...c }));
    if (preset.paramX) paramX.inp.value = preset.paramX;
    if (preset.paramY) paramY.inp.value = preset.paramY;
    if (preset.tMin != null) tMin.inp.value = preset.tMin;
    if (preset.tMax != null) tMax.inp.value = preset.tMax;
    if (preset.polarR) polarR.inp.value = preset.polarR;
    if (preset.thetaMin != null) thetaMin.inp.value = preset.thetaMin;
    if (preset.thetaMax != null) thetaMax.inp.value = preset.thetaMax;
    xMin.inp.value = preset.xMin;
    xMax.inp.value = preset.xMax;
    yMin.inp.value = preset.yMin;
    yMax.inp.value = preset.yMax;
    piTicks.cb.checked = Boolean(preset.piTicks);
    if (preset.integral) {
      intEnabled.cb.checked = Boolean(preset.integral.enabled);
      intA.inp.value = preset.integral.a;
      intB.inp.value = preset.integral.b;
      intBetween.cb.checked = Boolean(preset.integral.betweenCurves);
    } else intEnabled.cb.checked = false;
    if (preset.riemann) {
      rieEnabled.cb.checked = Boolean(preset.riemann.enabled);
      rieA.inp.value = preset.riemann.a;
      rieB.inp.value = preset.riemann.b;
      rieN.inp.value = String(preset.riemann.n);
      rieMethod.value = preset.riemann.method;
    } else rieEnabled.cb.checked = false;
    if (preset.tangent) {
      tanEnabled.cb.checked = Boolean(preset.tangent.enabled);
      tanX0.inp.value = preset.tangent.x0;
    } else tanEnabled.cb.checked = false;
    if (intEnabled.cb.checked || rieEnabled.cb.checked || tanEnabled.cb.checked) calcDetails.open = true;
    renderCurveInputs();
    setMode(preset.mode || 'explicit');
  }

  for (const preset of PLOT_PRESETS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'dp-plotter-preset-btn';
    btn.textContent = preset.label;
    btn.addEventListener('click', () => applyPreset(preset));
    presetsRow.append(btn);
  }

  for (const [m, b] of tabBtns) b.addEventListener('click', () => setMode(m));
  addCurveBtn.addEventListener('click', () => {
    if (curves.length >= 4) return;
    const defaults = ['cos(x)', '0.5*x', 'x^2/4'];
    curves.push({ expr: defaults[(curves.length - 1) % defaults.length], color: PLOT_CURVE_COLORS[curves.length % PLOT_CURVE_COLORS.length] });
    renderCurveInputs();
    updatePreview();
  });

  const liveInputs = [
    paramX.inp, paramY.inp, tMin.inp, tMax.inp, polarR.inp, thetaMin.inp, thetaMax.inp,
    xMin.inp, xMax.inp, yMin.inp, yMax.inp, showAxes.cb, showGrid.cb, piTicks.cb, tickModeSelect,
    intEnabled.cb, intA.inp, intB.inp, intBetween.cb, rieEnabled.cb, rieA.inp, rieB.inp, rieN.inp, rieMethod,
    tanEnabled.cb, tanX0.inp,
  ];
  for (const node of liveInputs) {
    node.addEventListener('input', updatePreview);
    node.addEventListener('change', updatePreview);
  }

  const close = () => { if (dialog.open) dialog.close(); };
  closeBtn.addEventListener('click', close);
  cancelBtn.addEventListener('click', close);
  dialog.addEventListener('keydown', event => { event.stopPropagation?.(); });
  dialog.addEventListener('paste', event => { event.stopPropagation?.(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      const cfg = readConfig(null);
      if (onInsert?.(cfg) !== false) close();
    } catch (err) {
      previewError.textContent = err?.message || String(err);
      previewError.hidden = false;
    }
  });

  renderCurveInputs();
  setMode('explicit');

  return {
    dialog,
    open() {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.open = true;
      updatePreview();
      const firstInput = curveList.querySelector('input[type="text"]');
      firstInput?.focus?.();
    },
    close,
    destroy() { dialog.remove(); },
  };
}
