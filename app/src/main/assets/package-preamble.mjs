import {latexPackageDeclarations} from './core.mjs';

// Literal package names, never filenames outside the package tree or executable
// TeX. Dynamic declarations can remain in Source; the names-only field leaves
// their arguments untouched and does not pretend to expand them.
const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
export function isPackageName(value) {
  return typeof value === 'string' && PACKAGE_NAME.test(value) && !value.includes('..');
}

/** Names separated by commas, spaces or lines. Validation is atomic: a malformed
 * field never partly rewrites a note. Source mode remains the place for options. */
export function parsePackageNames(value) {
  const entries = Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/u);
  const names = [], seen = new Set();
  for (const raw of entries) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name && typeof raw === 'string') continue;
    if (!isPackageName(name) || /\.sty$/i.test(name)) throw new Error('Enter package names only, without .sty, separated by commas or new lines (for example: amsmath, graphicx). Put commands and package options in the Source preamble.');
    if (!seen.has(name)) { names.push(name); seen.add(name); }
  }
  if (names.length > 200) throw new Error('A note can list up to 200 additional packages.');
  return names;
}

function withoutComments(value) {
  let result = '', index = 0;
  while (index < value.length) {
    if (value[index] === '%') {
      while (index < value.length && value[index] !== '\n' && value[index] !== '\r') index++;
      if (value[index] === '\r') index++;
      if (value[index] === '\n') index++;
    } else if (value[index] === '\\') {
      // Keeping the escaped token makes a dynamic/escaped name fail the literal
      // validator; an escaped percent is not the start of a source comment.
      result += value[index++];
      if (index < value.length) result += value[index++];
    } else result += value[index++];
  }
  return result;
}

function packageParts(value) {
  const parts = []; let start = 0, index = 0;
  while (index < value.length) {
    if (value[index] === '%') {
      while (index < value.length && value[index] !== '\n' && value[index] !== '\r') index++;
    } else if (value[index] === '\\') index += Math.min(2, value.length - index);
    else if (value[index] === ',') { parts.push(value.slice(start, index)); start = ++index; }
    else index++;
  }
  parts.push(value.slice(start));
  return parts.map(raw => {
    const name = withoutComments(raw).trim();
    return {raw, name: isPackageName(name) ? name : null, opaque: Boolean(name)};
  });
}

/** Preserve comments (including their terminating line breaks) and whitespace
 * when removing syntax. Comments belonging to deleted package names must not
 * disappear or swallow the next surviving declaration. */
function triviaOnly(value) {
  let result = '', index = 0;
  while (index < value.length) {
    if (value[index] === '%') {
      const start = index;
      while (index < value.length && value[index] !== '\n' && value[index] !== '\r') index++;
      result += value.slice(start, index);
    } else if (value[index] === '\\') {
      index++;
      if (/[A-Za-z@]/.test(value[index] || '')) while (/[A-Za-z@]/.test(value[index] || '')) index++;
      else if (index < value.length) index++;
    } else {
      if (/\s/u.test(value[index])) result += value[index];
      index++;
    }
  }
  return result;
}

/** Public declaration records retain exact source/argument spans and options. */
export function packageDeclarations(value) {
  const source = String(value ?? '');
  return latexPackageDeclarations(source).map(item => ({...item,
    source:source.slice(item.start,item.end),
    names:packageParts(item.namesSource).map(part => part.name).filter(Boolean),
  }));
}

/** Explicit packages only; the app's built-in math defaults are not user input. */
export function explicitPackages(source, extraPreamble = '') {
  const names = [], seen = new Set();
  // The visible Source document comes first; additional preamble declarations
  // follow in their own original order. Duplicate loads are shown once.
  for (const value of [source, extraPreamble]) for (const declaration of packageDeclarations(value)) {
    for (const name of declaration.names) if (!seen.has(name)) { names.push(name); seen.add(name); }
  }
  return names;
}

function removeUnlisted(source, wanted) {
  let result = '', position = 0;
  for (const declaration of packageDeclarations(source)) {
    const parts = packageParts(declaration.namesSource);
    if(!parts.some(part=>part.name!==null))continue;
    const retained = parts.map(part => part.name === null ? part.opaque : wanted.has(part.name));
    if (retained.every(Boolean)) continue;
    result += source.slice(position, declaration.start);
    if (!retained.some(Boolean)) result += triviaOnly(declaration.source);
    else {
      const last = retained.lastIndexOf(true);
      const argument = parts.map((part, i) => (retained[i] ? part.raw : triviaOnly(part.raw)) +
        (retained[i] && i < last ? ',' : '')).join('');
      result += source.slice(declaration.start, declaration.namesStart) + argument +
        source.slice(declaration.namesEnd, declaration.end);
    }
    position = declaration.end;
  }
  return result + source.slice(position);
}

/** Synchronize the names-only field while preserving declaration options,
 * comments, order, version requirements, macros and all unrelated note content.
 * Removed names are removed from BOTH views. New loads go into the additional
 * Source preamble; surviving Source declarations are not relocated. */
export function syncPackageNames(value, extraPreamble = '', input = '') {
  const names = parsePackageNames(input), wanted = new Set(names);
  const source = removeUnlisted(String(value ?? ''), wanted);
  let preamble = removeUnlisted(String(extraPreamble ?? ''), wanted);
  const existing = new Set(explicitPackages(source, preamble));
  const added = names.filter(name => !existing.has(name));
  if (added.length) {
    const newline = preamble.includes('\r\n') ? '\r\n' : '\n';
    if (preamble && !/[\r\n]$/.test(preamble)) preamble += newline;
    preamble += added.map(name => '\\usepackage{' + name + '}').join(newline) + newline;
  }
  return {source, preamble, names};
}

const DEFAULT_LOADED_PACKAGES = new Set([
  'fontenc', 'inputenc', 'lmodern', 'amsmath', 'amssymb', 'amsthm', 'mathtools',
  'xcolor', 'graphicx', 'microtype', 'geometry',
]);

const INFERRED_PACKAGE_RULES = [
  { name: 'cancel', options: '', pattern: /\\(?:cancel|bcancel|xcancel|cancelto)\b/, commands: ['cancel', 'bcancel', 'xcancel', 'cancelto'] },
  { name: 'mathrsfs', altPackages: ['euscript', 'calrsfs', 'boondox-cal', 'boondox-calo', 'dutchcal', 'unicode-math'], options: '', pattern: /\\mathscr\b/, commands: ['mathscr'], preambleLine: '\\IfFileExists{ursfs.fd}{\\IfFileExists{mathrsfs.sty}{\\usepackage{mathrsfs}}{}}{\\IfFileExists{euscript.sty}{\\usepackage[mathscr]{euscript}}{}}' },
  { name: 'bm', options: '', pattern: /\\bm\b/, commands: ['bm'] },
  { name: 'slashed', options: '', pattern: /\\slashed(?![A-Za-z])/, commands: ['slashed'] },
  { name: 'esint', options: '', pattern: /\\(?:oiint|oiiint|varoiint|varointclockwise|ointctrclockwise|varointctrclockwise|ointclockwise|sqint|sqiint|fint|landupint|landdownint)(?![A-Za-z])/, commands: ['oiint', 'oiiint', 'varoiint', 'varointclockwise', 'ointctrclockwise', 'varointctrclockwise', 'ointclockwise', 'sqint', 'sqiint', 'fint', 'landupint', 'landdownint'] },
  { name: 'tensor', options: '', pattern: /\\(?:tensor|indices)(?![A-Za-z])/, commands: ['tensor', 'indices'] },
  { name: 'stmaryrd', options: '', pattern: /\\(?:llbracket|rrbracket|mapsfrom|Mapsto|Mapsfrom|lightning)\b/, commands: ['llbracket', 'rrbracket', 'mapsfrom', 'Mapsto', 'Mapsfrom', 'lightning'] },
  { name: 'bbm', options: '', pattern: /\\mathbbm\b/, commands: ['mathbbm'] },
  { name: 'physics', options: '', pattern: /\\(?:dv|pdv|mel|ev|va|vb|vu|grad|curl|laplacian)\b/, commands: ['dv', 'pdv', 'mel', 'ev', 'va', 'vb', 'vu', 'grad', 'curl', 'laplacian'] },
  { name: 'braket', altPackages: ['physics'], options: '', pattern: /\\(?:bra|ket|braket|Bra|Ket|Braket|set|Set)\b/, commands: ['bra', 'ket', 'braket', 'Bra', 'Ket', 'Braket', 'set', 'Set'] },
  { name: 'tikz-cd', options: '', pattern: /\\begin\s*\{tikzcd\}/, commands: ['tikzcd'] },
  { name: 'tikz', options: '', pattern: /\\begin\s*\{tikzpicture\}|\\tikz\b|\\usetikzlibrary\b/, commands: ['tikzpicture', 'tikz', 'usetikzlibrary'] },
  { name: 'pgfplots', options: '', pattern: /\\begin\s*\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis)\}/, commands: ['axis', 'semilogxaxis', 'semilogyaxis', 'loglogaxis'] },
  { name: 'booktabs', options: '', pattern: /\\(?:toprule|midrule|bottomrule|cmidrule)\b/, commands: ['toprule', 'midrule', 'bottomrule', 'cmidrule'] },
  { name: 'ulem', options: 'normalem', pattern: /\\(?:sout|uwave|xout)\b/, commands: ['sout', 'uwave', 'xout'] },
  { name: 'cleveref', options: '', pattern: /\\(?:cref|Cref|crefrange|Crefrange|cpageref|Cpageref|labelcref)\b/, commands: ['cref', 'Cref', 'crefrange', 'Crefrange', 'cpageref', 'Cpageref', 'labelcref'] },
  { name: 'mhchem', options: 'version=4', pattern: /\\ce\s*\{/, commands: ['ce'] },
  { name: 'siunitx', options: '', pattern: /\\(?:SI|si|num|ang)\b/, commands: ['SI', 'si', 'num', 'ang'] },
  { name: 'csquotes', options: '', pattern: /\\enquote\b/, commands: ['enquote'] },
  { name: 'placeins', options: '', pattern: /\\FloatBarrier\b/, commands: ['FloatBarrier'] },
  { name: 'multirow', options: '', pattern: /\\multirow\b/, commands: ['multirow'] },
  { name: 'subcaption', options: '', pattern: /\\begin\s*\{(?:subfigure|subtable)\}|\\subcaption\b/, commands: ['subfigure', 'subtable', 'subcaption'] },
  { name: 'multicol', options: '', pattern: /\\begin\s*\{multicols\}/, commands: ['multicols'] },
  { name: 'enumitem', options: '', pattern: /\\begin\s*\{(?:enumerate|itemize|description)\}\s*\[(?!\s*<)/, commands: [], incompatibleClasses: ['beamer'] },
  { name: 'listings', options: '', pattern: /\\begin\s*\{lstlisting\}|\\lstinline\b/, commands: ['lstlisting', 'lstinline'] },
  { name: 'algorithm', options: '', pattern: /\\begin\s*\{algorithm\}/, commands: ['algorithm'] },
  { name: 'algpseudocode', options: '', pattern: /\\begin\s*\{algorithmic\}/, commands: ['algorithmic'] },
];

function userDefinedNames(cleanText) {
  const defined = new Set();
  for (const m of cleanText.matchAll(/\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiter(?:X|XPP)?|NewDocumentCommand|RenewDocumentCommand|ProvideDocumentCommand|DeclareDocumentCommand)\s*\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))/g)) {
    defined.add(m[1] || m[2]);
  }
  for (const m of cleanText.matchAll(/\\(?:def|gdef|edef|xdef|let)\s*\\([A-Za-z@]+)/g)) {
    defined.add(m[1]);
  }
  for (const m of cleanText.matchAll(/\\(?:newtheorem|newenvironment|renewenvironment|NewDocumentEnvironment|RenewDocumentEnvironment)\s*\*?\s*\{\s*([A-Za-z@*]+)\s*\}/g)) {
    defined.add(m[1]);
  }
  return defined;
}

function allRuleMatchesUserDefined(rule, combined, defined) {
  if (!rule.commands.length) return false;
  const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : rule.pattern.flags + 'g';
  const re = new RegExp(rule.pattern.source, flags);
  let matched = false;
  for (const m of combined.matchAll(re)) {
    matched = true;
    const envMatch = /^\\begin\s*\{\s*([A-Za-z@*]+)\s*\}/.exec(m[0]);
    const name = envMatch ? envMatch[1] : /^\\([A-Za-z@]+)/.exec(m[0])?.[1];
    if (!name || !defined.has(name)) return false;
  }
  return matched;
}

function isBeamerDocument(cleanText) {
  const beginDoc = /\\begin\s*\{\s*document\s*\}/.exec(cleanText);
  const head = beginDoc ? cleanText.slice(0, beginDoc.index) : cleanText;
  return /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{\s*beamer\s*\}/.test(head);
}

const VERBATIM_ENVS = new Set(['verbatim', 'verbatim*', 'Verbatim', 'BVerbatim', 'LVerbatim', 'SaveVerbatim', 'lstlisting', 'minted', 'comment']);

function skipBalancedGroup(text, index, open, close) {
  if (text[index] !== open) return index;
  let j = index + 1, depth = 1;
  while (j < text.length && depth > 0) {
    const ch = text[j];
    if (ch === '\\') { j += Math.min(2, text.length - j); continue; }
    if (ch === '%') { while (j < text.length && text[j] !== '\r' && text[j] !== '\n') j++; continue; }
    if (ch === open) depth++;
    else if (ch === close) depth--;
    j++;
  }
  return j;
}

function skipInlineDelim(text, index) {
  if (index >= text.length || text[index] === '\r' || text[index] === '\n') return index;
  const delim = text[index];
  let j = index + 1;
  while (j < text.length && text[j] !== '\r' && text[j] !== '\n') {
    if (text[j] === delim) return j + 1;
    j++;
  }
  return j;
}

function stripCommentsAndVerbatim(value) {
  const src = String(value ?? '');
  let out = '', i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '%') {
      while (i < src.length && src[i] !== '\r' && src[i] !== '\n') i++;
      if (i < src.length) {
        if (src[i] === '\r') out += src[i++];
        if (src[i] === '\n') out += src[i++];
      }
      continue;
    }
    if (ch !== '\\') { out += ch; i++; continue; }
    if (i + 1 >= src.length) { out += ch; i++; break; }
    if (!/[A-Za-z@]/.test(src[i + 1])) {
      out += src[i] + src[i + 1];
      i += 2;
      continue;
    }
    let end = i + 1;
    while (end < src.length && /[A-Za-z@]/.test(src[end])) end++;
    const cmd = src.slice(i + 1, end);
    if (cmd === 'begin') {
      let p = end;
      while (p < src.length && /\s/.test(src[p])) p++;
      if (src[p] === '{') {
        const closeBrace = src.indexOf('}', p + 1);
        if (closeBrace > p + 1) {
          const env = src.slice(p + 1, closeBrace).trim();
          if (VERBATIM_ENVS.has(env)) {
            if (env === 'lstlisting') out += ' \\begin{lstlisting} ';
            else out += ' ';
            const escapedEnv = env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const closeRe = new RegExp('\\\\end\\s*\\{\\s*' + escapedEnv + '\\s*\\}', 'g');
            closeRe.lastIndex = closeBrace + 1;
            const match = closeRe.exec(src);
            i = match ? match.index + match[0].length : src.length;
            continue;
          }
        }
      }
    } else if (cmd === 'verb' || cmd === 'Verb') {
      let p = end;
      if (src[p] === '*') p++;
      if (cmd === 'Verb') {
        while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
        if (src[p] === '[') p = skipBalancedGroup(src, p, '[', ']');
      }
      out += ' ';
      i = skipInlineDelim(src, p);
      continue;
    } else if (cmd === 'lstinline') {
      let p = end;
      while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
      if (src[p] === '[') p = skipBalancedGroup(src, p, '[', ']');
      while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
      out += ' \\lstinline ';
      i = src[p] === '{' ? skipBalancedGroup(src, p, '{', '}') : skipInlineDelim(src, p);
      continue;
    } else if (cmd === 'mintinline') {
      let p = end;
      while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
      if (src[p] === '[') p = skipBalancedGroup(src, p, '[', ']');
      while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
      if (src[p] === '{') p = skipBalancedGroup(src, p, '{', '}');
      while (p < src.length && (src[p] === ' ' || src[p] === '\t')) p++;
      out += ' ';
      i = src[p] === '{' ? skipBalancedGroup(src, p, '{', '}') : skipInlineDelim(src, p);
      continue;
    }
    out += src.slice(i, end);
    i = end;
  }
  return out;
}

export function inferredUsedPackageEntries(source, extraPreamble = '', {isBeamer} = {}) {
  const combined = stripCommentsAndVerbatim(source) + '\n' + stripCommentsAndVerbatim(extraPreamble);
  if (!combined.trim()) return [];
  const beamer = typeof isBeamer === 'boolean' ? isBeamer : isBeamerDocument(combined);
  const existing = new Set([...DEFAULT_LOADED_PACKAGES, ...explicitPackages(source, extraPreamble)]);
  const defined = userDefinedNames(combined);
  const entries = [];
  for (const rule of INFERRED_PACKAGE_RULES) {
    if (existing.has(rule.name)) continue;
    if (beamer && rule.incompatibleClasses?.includes('beamer')) continue;
    if (rule.altPackages && rule.altPackages.some(pkg => existing.has(pkg))) continue;
    if (!rule.pattern.test(combined)) continue;
    if (allRuleMatchesUserDefined(rule, combined, defined)) continue;
    existing.add(rule.name);
    entries.push(rule);
  }
  return entries.filter(rule => !(rule.altPackages && rule.altPackages.some(pkg => pkg !== rule.name && existing.has(pkg))));
}

export function inferredUsedPackages(source, extraPreamble = '', options = {}) {
  return inferredUsedPackageEntries(source, extraPreamble, options).map(rule => rule.name);
}

export function inferredPackagePreamble(source, extraPreamble = '', options = {}) {
  return inferredUsedPackageEntries(source, extraPreamble, options)
    .map(rule => rule.preambleLine || `\\IfFileExists{${rule.name}.sty}{\\usepackage${rule.options ? `[${rule.options}]` : ''}{${rule.name}}}{}`)
    .join('\n');
}

const OFFLINE_FALLBACK_INFERRED = new Set(['mathrsfs', 'mhchem']);
export function inferMissingPackageFromError(log, candidates = null) {
  const text = String(log ?? '');
  if (!text) return null;
  const missingNames = new Set();
  for (const m of text.matchAll(/! Undefined control sequence\.\r?\n[^\r\n]*\\([A-Za-z@]+)\s*(?:\r?\n|$)/g)) {
    if (m[1]) missingNames.add(m[1]);
  }
  for (const m of text.matchAll(/! LaTeX Error: Environment ([A-Za-z@*]+) undefined\./g)) {
    if (m[1]) missingNames.add(m[1]);
  }
  if (!missingNames.size) return null;
  const allow = Array.isArray(candidates) ? new Set(candidates) : null;
  for (const rule of INFERRED_PACKAGE_RULES) {
    if (OFFLINE_FALLBACK_INFERRED.has(rule.name)) continue;
    if (allow && !allow.has(rule.name)) continue;
    if (rule.commands.some(cmd => missingNames.has(cmd))) return rule.name;
  }
  return null;
}
