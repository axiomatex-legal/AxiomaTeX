/**
 * Shared zero-dependency test utilities for AxiomaTeX Node.js test suites.
 * Replaces fragile raw-string / `[^}]*` / attribute-order-sensitive assertions
 * with comment-aware, brace-balanced, and attribute-order-independent checks.
 */

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete',
  'new', 'else', 'do', 'yield', 'await',
]);

const REGEX_PRECEDING_PUNCT = new Set([
  '(', '[', '{', ',', ';', ':', '?', '=', '!', '&', '|', '^', '~',
  '+', '-', '*', '%', '<', '>',
]);

export function stripCssComments(css) {
  return String(css ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

export function escapeRegex(value) {
  return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function skipJsTrivia(source, idx) {
  let i = idx;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
      continue;
    }
    break;
  }
  return i;
}

function scanBalancedBraces(source, openIndex) {
  if (source[openIndex] !== '{') return null;
  let i = openIndex + 1;
  let depth = 1;
  // Stack tracks template-literal `${...}` expression nesting depths.
  const templateExprDepths = [];
  let lastToken = '{';

  const canStartRegex = () => {
    if (!lastToken) return true;
    if (lastToken === '=>') return true;
    if (REGEX_PRECEDING_PUNCT.has(lastToken)) return true;
    if (REGEX_PRECEDING_KEYWORDS.has(lastToken)) return true;
    return false;
  };

  const scanTemplateBody = () => {
    while (i < source.length) {
      const ch = source[i];
      if (ch === '\\') { i += 2; continue; }
      if (ch === '`') { i++; lastToken = '`'; return; }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        templateExprDepths.push(depth);
        depth++;
        lastToken = '{';
        return;
      }
      i++;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
      continue;
    }
    // Single- or double-quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i++;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === quote) { i++; break; }
        i++;
      }
      lastToken = 'string';
      continue;
    }
    // Template literal
    if (ch === '`') {
      i++;
      scanTemplateBody();
      continue;
    }
    // Regex literal vs division
    if (ch === '/' && canStartRegex()) {
      i++;
      let inClass = false;
      while (i < source.length) {
        const rc = source[i];
        if (rc === '\\') { i += 2; continue; }
        if (rc === '[') { inClass = true; i++; continue; }
        if (rc === ']' && inClass) { inClass = false; i++; continue; }
        if (rc === '/' && !inClass) { i++; break; }
        if (rc === '\n' && !inClass) break;
        i++;
      }
      while (i < source.length && /[a-z]/i.test(source[i])) i++;
      lastToken = 'regex';
      continue;
    }
    // Braces
    if (ch === '{') {
      depth++;
      lastToken = '{';
      i++;
      continue;
    }
    if (ch === '}') {
      depth--;
      i++;
      if (templateExprDepths.length && depth === templateExprDepths[templateExprDepths.length - 1]) {
        templateExprDepths.pop();
        scanTemplateBody();
        continue;
      }
      if (depth === 0) return source.slice(openIndex, i);
      lastToken = '}';
      continue;
    }
    // Arrow `=>`
    if (ch === '=' && source[i + 1] === '>') {
      lastToken = '=>';
      i += 2;
      continue;
    }
    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i++;
      while (i < source.length && /[A-Za-z0-9_$]/.test(source[i])) i++;
      lastToken = source.slice(start, i);
      continue;
    }
    // Numbers
    if (/[0-9]/.test(ch)) {
      i++;
      while (i < source.length && /[0-9a-fA-FxXoObBn._]/.test(source[i])) i++;
      lastToken = 'number';
      continue;
    }
    // ++ / -- keep non-regex state
    if ((ch === '+' && source[i + 1] === '+') || (ch === '-' && source[i + 1] === '-')) {
      lastToken = ch + ch;
      i += 2;
      continue;
    }
    lastToken = ch;
    i++;
  }
  return null;
}

/**
 * Extract the balanced `{ ... }` body immediately following `signaturePattern`.
 * When `all: true`, returns an array of all matching balanced blocks.
 */
export function extractBalancedBlock(source, signaturePattern, {all = false} = {}) {
  const text = String(source ?? '');
  const flags = signaturePattern.flags.includes('g') ? signaturePattern.flags : signaturePattern.flags + 'g';
  const re = new RegExp(signaturePattern.source, flags);
  const results = [];
  let match;
  while ((match = re.exec(text)) !== null) {
    let openIdx;
    if (match[0].endsWith('{')) {
      openIdx = match.index + match[0].length - 1;
    } else {
      openIdx = skipJsTrivia(text, match.index + match[0].length);
    }
    if (text[openIdx] !== '{') continue;
    const block = scanBalancedBraces(text, openIdx);
    if (block !== null) {
      if (!all) return block;
      results.push(block);
    }
  }
  return all ? results : null;
}

/** Parse HTML opening-tag attribute list into a lowercase-keyed Map. */
export function parseHtmlTagAttrs(attrText) {
  const attrs = new Map();
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(String(attrText ?? ''))) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs.set(key, val);
  }
  return attrs;
}

export function hasHtmlClass(attrs, className) {
  if (!attrs?.has('class')) return false;
  return attrs.get('class').split(/\s+/).filter(Boolean).includes(className);
}

/** Find opening HTML tags `<tagName ...>` safely across quotes and newlines. */
export function findHtmlTags(html, tagName, predicate = () => true) {
  const text = String(html ?? '');
  const tagLower = String(tagName).toLowerCase();
  const matches = [];
  const openRe = new RegExp(`<${escapeRegex(tagLower)}(?=[\\s/>])`, 'gi');
  let m;
  while ((m = openRe.exec(text)) !== null) {
    let i = m.index + m[0].length;
    let quote = null;
    while (i < text.length) {
      const ch = text[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === '\'') {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      i++;
    }
    if (i >= text.length) break;
    const raw = text.slice(m.index, i + 1);
    const attrSlice = text.slice(m.index + m[0].length, raw.endsWith('/>') ? i - 1 : i);
    const attrs = parseHtmlTagAttrs(attrSlice);
    if (predicate(attrs, raw)) {
      matches.push({raw, start: m.index, end: i + 1, attrs});
    }
    openRe.lastIndex = i + 1;
  }
  return matches;
}

/** Extract a complete balanced HTML element `<tagName ...>...</tagName>`. */
export function extractHtmlElement(html, tagName, predicate = () => true) {
  const text = String(html ?? '');
  const tagLower = String(tagName).toLowerCase();
  const opens = findHtmlTags(text, tagLower, predicate);
  if (!opens.length) return null;
  const first = opens[0];
  if (first.raw.endsWith('/>')) {
    return {openTag: first.raw, innerHtml: '', fullHtml: first.raw, attrs: first.attrs};
  }
  const tokenRe = new RegExp(`<(\\/)?${escapeRegex(tagLower)}(?=[\\s/>])`, 'gi');
  tokenRe.lastIndex = first.end;
  let depth = 1;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    let i = m.index + m[0].length;
    let quote = null;
    while (i < text.length) {
      const ch = text[i];
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === '\'') quote = ch;
      else if (ch === '>') break;
      i++;
    }
    const raw = text.slice(m.index, i + 1);
    const isClosing = Boolean(m[1]);
    const isSelfClosing = raw.endsWith('/>');
    if (isClosing) depth--;
    else if (!isSelfClosing) depth++;
    tokenRe.lastIndex = i + 1;
    if (depth === 0) {
      return {
        openTag: first.raw,
        innerHtml: text.slice(first.end, m.index),
        fullHtml: text.slice(first.start, i + 1),
        attrs: first.attrs,
      };
    }
  }
  return null;
}
