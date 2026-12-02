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

/** Remove engine-only font/Lua preamble directives before rendering Live inline
 * math fragments on the fast warm PDFLaTeX fragment worker, while preserving
 * user math macros (\newcommand, \DeclareMathOperator, etc.). */
export function sanitizePreambleForPdflatexFragments(preamble = '') {
  const source = String(preamble ?? '');
  if (!source.trim()) return source;
  let cleaned = source
    .replace(/\\begin\{luacode\*?\}[\s\S]*?\\end\{luacode\*?\}/g, '')
    .replace(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g, (match, list) => {
      const kept = list.split(',').map(s => s.trim()).filter(name => name && !UNICODE_ONLY_PACKAGES.has(name));
      if (!kept.length) return '';
      if (kept.length === list.split(',').filter(s => s.trim()).length) return match;
      const opt = match.match(/(\[[^\]]*\])/)?.[1] || '';
      return `\\usepackage${opt}{${kept.join(',')}}`;
    });

  // Strip balanced single/multi-arg fontspec/polyglossia/lua setup commands line-safely.
  const stripCommand = (text, cmdPattern) => {
    let out = '';
    let i = 0;
    const re = new RegExp(cmdPattern, 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      out += text.slice(i, m.index);
      let pos = m.index + m[0].length;
      const skipWs = () => { while (pos < text.length && /[ \t]/.test(text[pos])) pos++; };
      const skipGroup = (open, close) => {
        if (text[pos] !== open) return false;
        let depth = 0;
        while (pos < text.length) {
          if (text[pos] === '\\') { pos += 2; continue; }
          if (text[pos] === open) depth++;
          else if (text[pos] === close) { depth--; pos++; if (depth === 0) return true; continue; }
          pos++;
        }
        return true;
      };
      if (text[pos] === '+') pos++;
      skipWs();
      if (text[pos] === '\\' && /[A-Za-z@]/.test(text[pos + 1] || '')) {
        pos += 2;
        while (pos < text.length && /[A-Za-z@]/.test(text[pos])) pos++;
        skipWs();
      }
      while (text[pos] === '[') { skipGroup('[', ']'); skipWs(); }
      if (text[pos] === '{') { skipGroup('{', '}'); skipWs(); }
      while (text[pos] === '[') { skipGroup('[', ']'); skipWs(); }
      if (text[pos] === '{') { skipGroup('{', '}'); skipWs(); }
      while (text[pos] === '[') { skipGroup('[', ']'); skipWs(); }
      i = pos;
      re.lastIndex = pos;
    }
    return out + text.slice(i);
  };

  cleaned = stripCommand(
    cleaned,
    '\\\\(?:setmainfont|setsansfont|setmonofont|setmathfont|newfontfamily|defaultfontfeatures|addfontfeatures|setmainlanguage|setotherlanguage|setotherlanguages|setdefaultlanguage|directlua|luaexec|luadirect)\\*?(?![A-Za-z@])',
  );
  return cleaned;
}

/** Detect expressions that rely directly on LuaTeX/XeTeX primitives so Live mode
 * keeps them cleanly editable instead of flagging false-positive PDFLaTeX errors. */
export function tokenRequiresNonPdflatexEngine(source = '') {
  const text = String(source ?? '');
  return /\\(?:directlua|luaexec|luadirect|luafunction|XeTeX|LuaTeX|LuaHBTeX|fontspec|setmainfont|setsansfont|setmonofont|setmathfont|newfontfamily)\b/.test(text);
}
