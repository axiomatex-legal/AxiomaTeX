/** Shared multi-compiler configuration and pure sanitization helpers.
 * Pure synchronous ESM with zero top-level await or browser globals so it is
 * safe for both renderer ESM and desktop CJS require(esm) via asarUnpack. */

export const COMPILER_IDS = Object.freeze(['pdflatex', 'xelatex', 'lualatex', 'texyon']);
export const DEFAULT_COMPILER = 'pdflatex';

export const COMPILERS = Object.freeze({
  pdflatex: Object.freeze({
    id: 'pdflatex',
    label: 'PDFLaTeX',
    badge: 'Default',
    description: 'Fast offline pdfTeX 1.40.21 engine (recommended default).',
    unicode: false,
    experimental: false,
    requiresDataPack: false,
  }),
  xelatex: Object.freeze({
    id: 'xelatex',
    label: 'XeLaTeX',
    badge: 'TL 2026',
    description: 'Unicode & OpenType fonts via TeX Live 2026 BusyTeX (fontspec, polyglossia).',
    unicode: true,
    experimental: false,
    requiresDataPack: true,
  }),
  lualatex: Object.freeze({
    id: 'lualatex',
    label: 'LuaLaTeX',
    badge: 'TL 2026',
    description: 'Unicode, OpenType fonts, and embedded Lua scripting via TeX Live 2026 LuaHBTeX.',
    unicode: true,
    experimental: false,
    requiresDataPack: true,
  }),
  texyon: Object.freeze({
    id: 'texyon',
    label: 'TeXyoN',
    badge: 'Experimental',
    description: 'Resident incremental Rust/WASM XeTeX engine with snapshot rewind and native SyncTeX.',
    unicode: true,
    experimental: true,
    requiresDataPack: false,
  }),
});

export function isValidCompiler(value) {
  return typeof value === 'string' && COMPILER_IDS.includes(value);
}

export function normalizeCompiler(value) {
  return isValidCompiler(value) ? value : DEFAULT_COMPILER;
}

export function noteCompiler(note) {
  return normalizeCompiler(note?.compiler);
}

export function isUnicodeCompiler(compiler) {
  const id = normalizeCompiler(compiler);
  return id === 'xelatex' || id === 'lualatex' || id === 'texyon';
}

/** Per-note Auto compile setting (defaults to true when omitted). */
export function noteAutoCompile(note) {
  return note?.autoCompile !== false;
}

export function compilerDisplayName(compiler) {
  const info = COMPILERS[normalizeCompiler(compiler)];
  return info.experimental ? `${info.label} (Experimental)` : info.label;
}

export function compilerReadyStatus(compiler, targetTitle = '') {
  const name = compilerDisplayName(compiler);
  return targetTitle ? `${name} · up to date (${targetTitle})` : `${name} · up to date`;
}

/** Pure-LaTeX add-on packages in AxiomaTeX's local tex-bundle.bin that are safe
 * to bridge into BusyTeX / TeXyoN when absent from their own packs (never core
 * TL 2020 kernel, driver, or font-encoding files). */
export const SAFE_BUNDLED_BRIDGE_FILES = Object.freeze({
  cancel: Object.freeze(['cancel.sty']),
  braket: Object.freeze(['braket.sty']),
  slashed: Object.freeze(['slashed.sty']),
  tensor: Object.freeze(['tensor.sty']),
  bm: Object.freeze(['bm.sty']),
  physics: Object.freeze(['physics.sty']),
  mathtools: Object.freeze(['mathtools.sty', 'calc.sty', 'mhsetup.sty']),
});

const UNICODE_ONLY_PACKAGES = new Set([
  'fontspec',
  'unicode-math',
  'polyglossia',
  'luaotfload',
  'luacode',
  'luatexbase',
  'luatex85',
  'luamplib',
  'realscripts',
  'xltxtra',
  'xunicode',
  'xeCJK',
  'luatexja',
  'luatexja-fontspec',
]);

function isInLineComment(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  for (let i = lineStart; i < index; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '%') return true;
  }
  return false;
}

function isPrecededByOddBackslashes(text, index) {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) count++;
  return (count & 1) === 1;
}

function stripLuacodeEnvironments(text) {
  const openRe = /\\begin\s*\{(luacode\*?)\}/g;
  let out = '';
  let cursor = 0;
  let open;
  while ((open = openRe.exec(text)) !== null) {
    if (isPrecededByOddBackslashes(text, open.index) || isInLineComment(text, open.index)) continue;
    const envName = open[1];
    const closeRe = new RegExp(`\\\\end\\s*\\{${envName.replace('*', '\\*')}\\}`, 'g');
    closeRe.lastIndex = openRe.lastIndex;
    let close = null;
    while ((close = closeRe.exec(text)) !== null) {
      if (isPrecededByOddBackslashes(text, close.index)) continue;
      if (envName === 'luacode' && isInLineComment(text, close.index)) continue;
      break;
    }
    if (!close) break;
    out += text.slice(cursor, open.index);
    cursor = closeRe.lastIndex;
    openRe.lastIndex = cursor;
  }
  return out + text.slice(cursor);
}

/** Remove engine-only font/Lua preamble directives before rendering Live inline
 * math fragments on the fast warm PDFLaTeX fragment worker, while preserving
 * user math macros (\newcommand, \DeclareMathOperator, etc.). */
export function sanitizePreambleForPdflatexFragments(preamble = '') {
  const source = String(preamble ?? '');
  if (!source.trim()) return source;
  let cleaned = stripLuacodeEnvironments(source)
    .replace(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g, (match, list, offset, str) => {
      if (isInLineComment(str, offset)) return match;
      const rawItems = list.replace(/(^|[^\\])((?:\\\\)*)%[^\r\n]*/g, '$1$2').split(',').map(s => s.trim()).filter(Boolean);
      const kept = rawItems.filter(name => !UNICODE_ONLY_PACKAGES.has(name));
      if (!kept.length) return '';
      if (kept.length === rawItems.length) return match;
      const opt = match.match(/(\[[^\]]*\])/)?.[1] || '';
      return `\\usepackage${opt}{${kept.join(',')}}`;
    });

  // Strip balanced single/multi-arg fontspec/polyglossia/lua setup commands safely
  // across single or multi-line formatting without consuming subsequent definitions.
  const peekNextArg = (text, from) => {
    let p = from;
    let emptyLines = 0;
    while (p < text.length) {
      const ch = text[p];
      if (ch === ' ' || ch === '\t') {
        p++;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[p + 1] === '\n') p += 2;
        else p++;
        emptyLines++;
        if (emptyLines >= 2) return from; // Blank line (\par) — never cross into next paragraph.
        continue;
      }
      if (ch === '%') {
        while (p < text.length && text[p] !== '\r' && text[p] !== '\n') p++;
        if (p < text.length) {
          if (text[p] === '\r' && text[p + 1] === '\n') p += 2;
          else p++;
          emptyLines = 1;
        }
        continue;
      }
      return p;
    }
    return from;
  };

  const stripCommand = (text, cmdPattern) => {
    let out = '';
    let i = 0;
    const re = new RegExp(cmdPattern, 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      if (isPrecededByOddBackslashes(text, m.index) || isInLineComment(text, m.index)) {
        out += text.slice(i, m.index + m[0].length);
        i = m.index + m[0].length;
        continue;
      }
      out += text.slice(i, m.index);
      let pos = m.index + m[0].length;
      const skipGroup = (open, close) => {
        if (text[pos] !== open) return false;
        let depth = 0;
        while (pos < text.length) {
          if (text[pos] === '\\') { pos = Math.min(pos + 2, text.length); continue; }
          if (text[pos] === '%') {
            while (pos < text.length && text[pos] !== '\r' && text[pos] !== '\n') pos++;
            continue;
          }
          if (text[pos] === open) depth++;
          else if (text[pos] === close) { depth--; pos++; if (depth === 0) return true; continue; }
          pos++;
        }
        return true;
      };
      const consumeOptionalBrackets = () => {
        while (true) {
          const next = peekNextArg(text, pos);
          if (text[next] !== '[') break;
          pos = next;
          skipGroup('[', ']');
        }
      };
      const consumeMandatoryBrace = () => {
        const next = peekNextArg(text, pos);
        if (text[next] !== '{') return false;
        pos = next;
        return skipGroup('{', '}');
      };
      const consumeMacroOrBrace = () => {
        const next = peekNextArg(text, pos);
        if (text[next] === '\\' && /[A-Za-z@]/.test(text[next + 1] || '')) {
          pos = next + 2;
          while (pos < text.length && /[A-Za-z@]/.test(text[pos])) pos++;
          return true;
        }
        if (text[next] === '{') {
          pos = next;
          return skipGroup('{', '}');
        }
        return false;
      };
      const cmd = m[1];
      if (cmd === 'defaultfontfeatures' || cmd === 'defaultCJKfontfeatures') {
        const plus = peekNextArg(text, pos);
        if (text[plus] === '+') pos = plus + 1;
        consumeOptionalBrackets();
        consumeMandatoryBrace();
      } else if (
        cmd === 'newfontfamily' || cmd === 'newfontface' ||
        cmd === 'renewfontfamily' || cmd === 'renewfontface' ||
        cmd === 'providefontfamily' || cmd === 'providefontface' ||
        cmd === 'newCJKfontfamily' || cmd === 'newjfontfamily' || cmd === 'newjfontface'
      ) {
        consumeOptionalBrackets();
        if (consumeMacroOrBrace()) {
          consumeOptionalBrackets();
          consumeMandatoryBrace();
          consumeOptionalBrackets();
        }
      } else if (cmd === 'babelfont' || cmd === 'setCJKfamilyfont' || cmd === 'setCJKfallbackfamilyfont') {
        consumeOptionalBrackets();
        if (consumeMacroOrBrace()) {
          consumeOptionalBrackets();
          consumeMandatoryBrace();
          consumeOptionalBrackets();
        }
      } else if (
        cmd === 'setmainfont' || cmd === 'setsansfont' || cmd === 'setmonofont' || cmd === 'setmathfont' ||
        cmd === 'setmathrm' || cmd === 'setmathsf' || cmd === 'setmathtt' || cmd === 'setboldmathrm' || cmd === 'setboldsymbol' ||
        cmd === 'setCJKmainfont' || cmd === 'setCJKsansfont' || cmd === 'setCJKmonofont' || cmd === 'setCJKmathfont' ||
        cmd === 'setmainjfont' || cmd === 'setsansjfont' || cmd === 'setmonojfont'
      ) {
        consumeOptionalBrackets();
        consumeMandatoryBrace();
        consumeOptionalBrackets();
      } else if (cmd === 'setmainlanguage' || cmd === 'setotherlanguage' || cmd === 'setotherlanguages' || cmd === 'setdefaultlanguage') {
        consumeOptionalBrackets();
        consumeMandatoryBrace();
      } else {
        consumeMandatoryBrace();
      }
      i = pos;
      re.lastIndex = pos;
    }
    return out + text.slice(i);
  };

  cleaned = stripCommand(
    cleaned,
    '\\\\(setmainfont|setsansfont|setmonofont|setmathfont|setmathrm|setmathsf|setmathtt|setboldmathrm|setboldsymbol|setCJKmainfont|setCJKsansfont|setCJKmonofont|setCJKmathfont|setCJKfamilyfont|setCJKfallbackfamilyfont|setmainjfont|setsansjfont|setmonojfont|babelfont|newfontfamily|newfontface|renewfontfamily|renewfontface|providefontfamily|providefontface|newCJKfontfamily|newjfontfamily|newjfontface|defaultfontfeatures|defaultCJKfontfeatures|addfontfeatures|xeCJKsetup|ltjsetparameter|setmainlanguage|setotherlanguage|setotherlanguages|setdefaultlanguage|directlua|luaexec|luadirect)\\*?(?![A-Za-z@])',
  );
  return cleaned;
}

/** Detect expressions that rely directly on LuaTeX/XeTeX primitives so Live mode
 * keeps them cleanly editable instead of flagging false-positive PDFLaTeX errors. */
export function tokenRequiresNonPdflatexEngine(source = '') {
  const text = String(source ?? '');
  return /\\(?:directlua|luaexec|luadirect|luafunction|XeTeX|LuaTeX|LuaHBTeX|fontspec|setmainfont|setsansfont|setmonofont|setmathfont|setCJKmainfont|setCJKsansfont|setCJKmonofont|setmainjfont|setsansjfont|setmonojfont|babelfont|newfontfamily|newfontface)\b/.test(text);
}
