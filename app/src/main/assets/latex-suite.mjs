/**
 * Built-in LaTeX Suite automatic & Tab-triggered snippet engine for AxiomaTeX.
 * Supports text/math/inline-math/block-math contexts (t, m, n, M), automatic (A) and
 * Tab triggers, regex triggers (r or RegExp literal), word boundaries (w), visual
 * selection wrapping (${VISUAL}), snippet variables (${GREEK}, ${SYMBOL}, ${SYMBOLS},
 * ${MORE_SYMBOLS}, ${ACCENT}), capture placeholders ([[0]], [[1]], ...), function
 * replacements, excludedMacros, and linked multi-stop tabstops ($0, $1, ${0:default}).
 */

export const DEFAULT_LATEX_SUITE_VARIABLES = Object.freeze({
  GREEK: 'alpha|beta|gamma|Gamma|delta|Delta|epsilon|varepsilon|zeta|eta|theta|vartheta|Theta|iota|kappa|lambda|Lambda|mu|nu|xi|Xi|pi|Pi|rho|varrho|sigma|Sigma|tau|upsilon|Upsilon|phi|varphi|Phi|chi|psi|Psi|omega|Omega',
  SYMBOL: 'hbar|ell|nabla|infty|dots|leftrightarrow|mapsto|setminus|mid|bigcap|bigcup|cap|cup|land|lor|subseteq|subset|implies|impliedby|iff|exists|forall|equiv|square|neq|geq|leq|approx|propto|cdot|oplus|otimes|times|star|perp|partial',
  SYMBOLS: 'hbar|ell|nabla|infty|dots|leftrightarrow|mapsto|setminus|mid|bigcap|bigcup|cap|cup|land|lor|subseteq|subset|implies|impliedby|iff|exists|forall|equiv|square|neq|geq|leq|approx|propto|cdot|oplus|otimes|times|star|perp|partial',
  MORE_SYMBOLS: 'leq|geq|neq|gg|ll|equiv|sim|simeq|approx|propto|cdot|oplus|otimes|times|in|notin|subseteq|supseteq|subset|supset|cap|cup|setminus|emptyset|exists|forall|nabla|infty|dots|pm|mp|to|mapsto|leftrightarrow|implies|impliedby|parallel|degree|top|dag|dagger|sum|prod|int|oint|iint|iiint|lim|det|exp|ln|log|intertext|shortintertext',
  ACCENT: 'hat|dot|ddot|bar|vec|tilde|underline|overrightarrow',
});

// Structural LaTeX commands whose brace arguments hold identifiers/paths rather than math formulas.
const NON_SNIPPET_MACROS = new Set([
  'begin', 'end', 'label', 'ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref', 'tag',
  'cite', 'citep', 'citet', 'citeauthor', 'citeyear', 'nocite',
  'usepackage', 'RequirePackage', 'documentclass', 'input', 'include', 'includegraphics',
  'bibliography', 'bibliographystyle', 'addbibresource', 'url', 'href', 'path',
  'operatorname', 'color', 'textcolor', 'num',
]);

// Standard math/LaTeX control words that extend a GREEK/SYMBOL/MORE_SYMBOLS prefix and
// must never be space-split by Rule #141 or corrupted by lower-priority sub-word triggers.
const PROTECTED_MACRO_NAMES = [
  'cdots', 'cdotp',
  'dotsb', 'dotsc', 'dotsi', 'dotsm', 'dotso',
  'limits', 'liminf', 'limsup',
  'middle', 'midrule', 'toprule',
  'num', 'null', 'number', 'numberwithin', 'numlist', 'numrange', 'numproduct',
  'subsetneq', 'subsetneqq', 'subseteqq',
  'supsetneq', 'supsetneqq', 'supseteqq',
  'leqslant', 'geqslant', 'leqq', 'geqq',
  'pmod',
  'ggg', 'gggtr', 'lll', 'llless',
  'approxeq',
  'cupdot',
  'lnot',
  'mapstochar', 'mapstodown', 'mapstoup',
];
const PROTECTED_MACRO_PREFIXES = new Set();
for (const name of PROTECTED_MACRO_NAMES) {
  for (let i = 1; i <= name.length; i++) PROTECTED_MACRO_PREFIXES.add(name.slice(0, i));
}

export const DEFAULT_LATEX_SUITE_SNIPPETS = [
  // Math mode
  {trigger: 'mk', replacement: '$$0$', options: 'tA'},
  {trigger: 'dm', replacement: '$$\n$0\n$$', options: 'tAw'},
  {trigger: 'disp', replacement: '\\displaystyle', options: 'mA'},
  {trigger: /(\S\s*)dm/, replacement: '[[0]]\n$$\n$0\n$$', options: 'tAw', priority: 1},

  {trigger: /([^\\])beg/, replacement: '[[0]]\\begin{$0}\n$1\n\\end{$0}', options: 'MA'},
  {trigger: /([^\\])beg/, replacement: '[[0]]\\begin{$0} $1 \\end{$0}', options: 'nA'},

  // Greek letters
  {trigger: '@a', replacement: '\\alpha', options: 'mA'},
  {trigger: '@b', replacement: '\\beta', options: 'mA'},
  {trigger: '@g', replacement: '\\gamma', options: 'mA'},
  {trigger: '@G', replacement: '\\Gamma', options: 'mA'},
  {trigger: '@d', replacement: '\\delta', options: 'mA'},
  {trigger: '@D', replacement: '\\Delta', options: 'mA'},
  {trigger: '@e', replacement: '\\epsilon', options: 'mA'},
  {trigger: ':e', replacement: '\\varepsilon', options: 'mA'},
  {trigger: '@z', replacement: '\\zeta', options: 'mA'},
  {trigger: '@t', replacement: '\\theta', options: 'mA'},
  {trigger: '@T', replacement: '\\Theta', options: 'mA'},
  {trigger: ':t', replacement: '\\vartheta', options: 'mA'},
  {trigger: '@i', replacement: '\\iota', options: 'mA'},
  {trigger: '@k', replacement: '\\kappa', options: 'mA'},
  {trigger: '@l', replacement: '\\lambda', options: 'mA'},
  {trigger: '@L', replacement: '\\Lambda', options: 'mA'},
  {trigger: '@s', replacement: '\\sigma', options: 'mA'},
  {trigger: '@S', replacement: '\\Sigma', options: 'mA'},
  {trigger: '@u', replacement: '\\upsilon', options: 'mA'},
  {trigger: '@U', replacement: '\\Upsilon', options: 'mA'},
  {trigger: '@o', replacement: '\\omega', options: 'mA'},
  {trigger: '@O', replacement: '\\Omega', options: 'mA'},
  {trigger: 'ome', replacement: '\\omega', options: 'mA'},
  {trigger: 'Ome', replacement: '\\Omega', options: 'mA'},

  // Text environment
  {trigger: 'text', replacement: '\\text{$0}$1', options: 'mA'},
  {trigger: '"', replacement: '\\text{$0}$1', options: 'mA'},

  // Basic operations
  {trigger: 'sr', replacement: '^{2}', options: 'mA'},
  {trigger: 'cb', replacement: '^{3}', options: 'mA'},
  {trigger: 'rd', replacement: '^{$0}$1', options: 'mA'},
  {trigger: '^', replacement: '^{$0}$1', options: 'mA'},
  {trigger: '_', replacement: '_{$0}$1', options: 'mA'},
  {trigger: 'sts', replacement: '_\\text{$0}', options: 'mA'},
  {trigger: 'sq', replacement: '\\sqrt{ $0 }$1', options: 'mA'},
  {trigger: '//', replacement: '\\frac{$0}{$1}$2', options: 'mA'},
  {trigger: /\bee/, replacement: 'e^{ $0 }$1', options: 'mA'},
  {trigger: 'invs', replacement: '^{-1}', options: 'mA'},
  {trigger: /\\(xi|Xi|pi|Pi) nvs/, replacement: (m) => m[1][0] + '^{-1}', options: 'rmA', priority: 1},

  {trigger: /([^\\])(exp|log|ln)/, replacement: '[[0]]\\[[1]]', options: 'rmA'},
  {trigger: 'conj', replacement: '^{*}', options: 'mA'},
  {trigger: 'Re', replacement: '\\mathrm{Re}', options: 'mA', excludedMacros: ['mathrm']},
  {trigger: 'Im', replacement: '\\mathrm{Im}', options: 'mA', excludedMacros: ['mathrm']},
  {trigger: 'bf', replacement: '\\mathbf{$0}', options: 'mA'},
  {trigger: 'rm', replacement: '\\mathrm{$0}$1', options: 'mA'},

  // Linear algebra
  {trigger: /([^\\])(det)/, replacement: '[[0]]\\[[1]]', options: 'rmA'},
  {trigger: 'trace', replacement: '\\mathrm{Tr}', options: 'mA'},
  {trigger: 'top', replacement: '\\top', options: 'mA'},

  // More operations
  {trigger: '([a-zA-Z])hat', replacement: '\\hat{[[0]]}', options: 'rmA'},
  {trigger: '([a-zA-Z])bar', replacement: '\\bar{[[0]]}', options: 'rmA'},
  {trigger: '([a-zA-Z])dot', replacement: '\\dot{[[0]]}', options: 'rmA', priority: -1},
  {trigger: '([a-zA-Z])ddot', replacement: '\\ddot{[[0]]}', options: 'rmA', priority: 1},
  {trigger: '([a-zA-Z])tilde', replacement: '\\tilde{[[0]]}', options: 'rmA'},
  {trigger: '([a-zA-Z])und', replacement: '\\underline{[[0]]}', options: 'rmA'},
  {trigger: /\\(mu|nu) nd/, replacement: (m) => `\\underline{${m[1][0]}}`, options: 'rmA', priority: 1},
  {trigger: '([a-zA-Z])vec', replacement: '\\vec{[[0]]}', options: 'rmA'},
  {trigger: '([a-zA-Z]),\\.', replacement: '\\mathbf{[[0]]}', options: 'rmA'},
  {trigger: '([a-zA-Z])\\.,', replacement: '\\mathbf{[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}),\\.', replacement: '\\boldsymbol{\\[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK})\\.,', replacement: '\\boldsymbol{\\[[0]]}', options: 'rmA'},

  {trigger: 'hat', replacement: '\\hat{$0}$1', options: 'mA'},
  {trigger: 'gif', replacement: '\\textlbrackdbl $0 \\textrbrackdbl $1', options: 'mA'},
  {trigger: 'bar', replacement: '\\bar{$0}$1', options: 'mA'},
  {trigger: 'dot', replacement: '\\dot{$0}$1', options: 'mA', priority: -1},
  {trigger: 'ddot', replacement: '\\ddot{$0}$1', options: 'mA'},
  {trigger: 'cdot', replacement: '\\cdot', options: 'mA'},
  {trigger: 'tilde', replacement: '\\tilde{$0}$1', options: 'mA'},
  {trigger: 'und', replacement: '\\underline{$0}$1', options: 'mA'},
  {trigger: 'vec', replacement: '\\vec{$0}$1', options: 'mA'},
  {
    trigger: 'pmod',
    replacement: '\\pmod{${0:n}}$1',
    options: 'mA',
    description: 'Parenthesized modulo (\\pmod{n})',
  },

  // Auto letter subscript
  {
    trigger: '(\\\\${GREEK}|[A-Za-z])(\\d)',
    replacement: '[[0]]_{[[1]]}',
    options: 'rmA',
    priority: -1,
    excludedMacros: ['pu', 'ce'],
  },
  {
    trigger: '(\\\\${GREEK}|[A-Za-z])_{(\\d+)}(\\d)',
    replacement: '[[0]]_{[[1]][[2]]}',
    options: 'rmA',
    priority: -1,
  },
  {
    trigger: '\\\\(${ACCENT})\\{(\\\\${GREEK}|[A-Za-z])\\}(\\d)',
    replacement: '\\[[0]]{[[1]]}_{[[2]]}',
    options: 'rmA',
    priority: -1,
  },
  {
    trigger: '\\\\(${ACCENT})\\{(\\\\${GREEK}|[A-Za-z])\\}_\\{(\\d+)\\}(\\d)',
    replacement: '\\[[0]]{[[1]]}_{[[2]][[3]]}',
    options: 'rmA',
    priority: -1,
  },
  {
    trigger: '\\\\(${ACCENT})\\{\\\\(${ACCENT})\\{(\\\\${GREEK}|[A-Za-z])\\}\\}(\\d)',
    replacement: '\\[[0]]{\\[[1]]{[[2]]}}_{[[3]]}',
    options: 'rmA',
    priority: -1,
  },
  {
    trigger: '\\\\(${ACCENT})\\{\\\\(${ACCENT})\\{(\\\\${GREEK}|[A-Za-z])\\}\\}_\\{(\\d+)\\}(\\d)',
    replacement: '\\[[0]]{\\[[1]]{[[2]]}}_{[[3]][[4]]}',
    options: 'rmA',
    priority: -1,
  },

  {trigger: 'xnn', replacement: 'x_{n}', options: 'mA'},
  {trigger: '\\xii', replacement: 'x_{i}', options: 'mA', priority: 1},
  {trigger: 'xjj', replacement: 'x_{j}', options: 'mA'},
  {trigger: 'xp1', replacement: 'x_{n+1}', options: 'mA'},
  {trigger: 'ynn', replacement: 'y_{n}', options: 'mA'},
  {trigger: 'yii', replacement: 'y_{i}', options: 'mA'},
  {trigger: 'yjj', replacement: 'y_{j}', options: 'mA'},

  // Symbols
  {trigger: 'ooo', replacement: '\\infty', options: 'mA'},
  {trigger: 'sum', replacement: '\\sum', options: 'mA'},
  {trigger: 'prod', replacement: '\\prod', options: 'mA'},
  {trigger: '\\sum', replacement: '\\sum_{${0:i}=${1:1}}^{${2:N}} $3', options: 'm'},
  {trigger: '\\prod', replacement: '\\prod_{${0:i}=${1:1}}^{${2:N}} $3', options: 'm'},
  {trigger: 'lim', replacement: '\\lim_{ ${0:n} \\to ${1:\\infty} }$2', options: 'mA'},
  {trigger: '+-', replacement: '\\pm', options: 'mA'},
  {trigger: '-+', replacement: '\\mp', options: 'mA'},
  {trigger: '...', replacement: '\\dots', options: 'mA'},
  {trigger: 'nabl', replacement: '\\nabla', options: 'mA'},
  {trigger: 'xx', replacement: '\\times', options: 'mA'},
  {trigger: '**', replacement: '\\cdot', options: 'mA'},
  {trigger: 'para', replacement: '\\parallel', options: 'mA'},
  {trigger: 'deg', replacement: '\\degree', options: 'mA'},

  {trigger: '===', replacement: '\\equiv', options: 'mA'},
  {trigger: '!=', replacement: '\\neq', options: 'mA'},
  {trigger: '>=', replacement: '\\geq', options: 'mA'},
  {trigger: '<=', replacement: '\\leq', options: 'mA'},
  {trigger: '>>', replacement: '\\gg', options: 'mA'},
  {trigger: '<<', replacement: '\\ll', options: 'mA'},
  {trigger: 'simm', replacement: '\\sim', options: 'mA'},
  {trigger: 'sim=', replacement: '\\simeq', options: 'mA'},
  {trigger: 'prop', replacement: '\\propto', options: 'mA'},

  {trigger: '<->', replacement: '\\leftrightarrow ', options: 'mA'},
  {trigger: '->', replacement: '\\to', options: 'mA', excludedMacros: ['ce']},
  {trigger: '!>', replacement: '\\mapsto', options: 'mA'},
  {trigger: '=>', replacement: '\\implies', options: 'mA'},
  {trigger: '=<', replacement: '\\impliedby', options: 'mA'},

  {trigger: 'and', replacement: '\\cap', options: 'mA'},
  {trigger: 'orr', replacement: '\\cup', options: 'mA'},
  {trigger: 'inn', replacement: '\\in', options: 'mA'},
  {trigger: 'notin', replacement: '\\not\\in', options: 'mA'},
  {trigger: 'bslash', replacement: '\\, \\backslash \\,', options: 'mA'},
  {trigger: '\\\\\\', replacement: '\\setminus', options: 'mA'},
  {trigger: 'sub=', replacement: '\\subseteq', options: 'mA'},
  {trigger: 'sup=', replacement: '\\supseteq', options: 'mA'},
  {trigger: 'eset', replacement: '\\emptyset', options: 'mA'},
  {trigger: 'set', replacement: '\\{ $0 \\}$1', options: 'mA'},
  {trigger: 'e\\xi sts', replacement: '\\exists', options: 'mA', priority: 1},
  {trigger: 'vare\\psi lon', replacement: '\\varepsilon', options: 'mA', priority: 1},
  {trigger: 'e\\psi lon', replacement: '\\epsilon', options: 'mA', priority: 1},
  {trigger: 'u\\psi lon', replacement: '\\upsilon', options: 'mA', priority: 1},
  {trigger: 'U\\psi lon', replacement: '\\Upsilon', options: 'mA', priority: 1},

  {trigger: 'LL', replacement: '\\mathcal{L}', options: 'mA'},
  {trigger: 'HH', replacement: '\\mathcal{H}', options: 'mA'},
  {trigger: 'CC', replacement: '\\mathbb{C}', options: 'mA'},
  {trigger: 'RR', replacement: '\\mathbb{R}', options: 'mA'},
  {trigger: 'ZZ', replacement: '\\mathbb{Z}', options: 'mA'},
  {trigger: 'NN', replacement: '\\mathbb{N}', options: 'mA'},
  {trigger: 'QQ', replacement: '\\mathbb{Q}', options: 'mA'},
  {trigger: 'mbb', replacement: '\\mathbb{$0}$1', options: 'mA'},
  {trigger: 'cal', replacement: '\\mathcal{$0}$1', options: 'mA'},

  // Handle spaces and backslashes
  {trigger: '([^\\\\])(${GREEK})', replacement: '[[0]]\\[[1]]', options: 'rmA', description: 'Add backslash before Greek letters'},
  {trigger: '([^\\\\])(${SYMBOL})', replacement: '[[0]]\\[[1]]', options: 'rmA', description: 'Add backslash before symbols'},
  {
    trigger: '\\\\(${GREEK}|${SYMBOL}|${MORE_SYMBOLS})([A-Za-z])',
    replacement: function (match) {
      const [string, trigger, letter] = match;
      if (string === '\\xii') return false;
      if (PROTECTED_MACRO_PREFIXES.has(trigger + letter)) return string;
      const new_trigger = new RegExp(this.trigger.source.replace('([A-Za-z])', ''));
      if (new_trigger.test(string)) {
        return string;
      } else {
        return '\\' + trigger + ' ' + letter;
      }
    },
    options: 'rmA',
    priority: 2,
  },
  {
    trigger: '\\\\(${SYMBOLS}|${MORE_SYMBOLS})([0-9])',
    replacement: '\\[[0]] [[1]]',
    options: 'mA',
    description: 'Add space after symbols when followed by a number.',
  },
  {trigger: '\\\\(${GREEK}|${SYMBOL}) sr', replacement: '\\[[0]]^{2}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}|${SYMBOL}) cb', replacement: '\\[[0]]^{3}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}|${SYMBOL}) rd', replacement: '\\[[0]]^{$0}$1', options: 'rmA'},
  {trigger: '\\\\(${GREEK}) hat', replacement: '\\hat{\\[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}) dot', replacement: '\\dot{\\[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}) bar', replacement: '\\bar{\\[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}) vec', replacement: '\\vec{\\[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}) tilde', replacement: '\\tilde{\\[[0]]}', options: 'rmA'},
  {trigger: '\\\\(${GREEK}) und', replacement: '\\underline{\\[[0]]}', options: 'rmA'},

  // Derivatives and integrals
  {trigger: 'par', replacement: '\\frac{ \\partial ${0:y} }{ \\partial ${1:x} } $2', options: 'm'},
  {trigger: /par([0-9])/, replacement: '\\frac{ \\partial^{[[0]]} ${0:y} }{ \\partial ${1:x}^{[[0]]} } $2', options: 'mA'},
  {trigger: /parn/, replacement: '\\frac{ \\partial^{${0:n}} ${1:y} }{ \\partial ${2:x}^{${0:n}} } $3', options: 'mA'},
  {trigger: /pa([A-Za-z])([A-Za-z])/, replacement: '\\frac{ \\partial [[0]] }{ \\partial [[1]] } ', options: 'rm'},
  {trigger: 'ddt', replacement: '\\frac{d}{dt} ', options: 'mA'},

  {trigger: /([^\\])int/, replacement: '[[0]]\\int', options: 'mA', priority: -1},
  {trigger: '\\int', replacement: '\\int $0 \\, d${1:x} $2', options: 'm'},
  {trigger: 'dint', replacement: '\\int_{${0:0}}^{${1:1}} $2 \\, d${3:x} $4', options: 'mA'},
  {trigger: 'oint', replacement: '\\oint', options: 'mA'},
  {trigger: 'iint', replacement: '\\iint', options: 'mA'},
  {trigger: 'iiint', replacement: '\\iiint', options: 'mA'},
  {trigger: 'oinf', replacement: '\\int_{0}^{\\infty} $0 \\, d${1:x} $2', options: 'mA'},
  {trigger: 'infi', replacement: '\\int_{-\\infty}^{\\infty} $0 \\, d${1:x} $2', options: 'mA'},

  // Trigonometry
  {trigger: /([^\\])(arcsin|sin|arccos|cos|arctan|tan|csc|sec|cot)/, replacement: '[[0]]\\[[1]]', options: 'rmA', description: 'Add backslash before trig funcs'},
  {
    trigger: /\\(arcsin|sin|arccos|cos|arctan|tan|csc|sec|cot)([A-Za-gi-z])/,
    replacement: '\\[[0]] [[1]]',
    options: 'rmA',
    description: 'Add space after trig funcs. Skips letter h to allow sinh, cosh, etc.',
  },
  {
    trigger: /\\(sinh|cosh|tanh|coth)([A-Za-z])/,
    replacement: '\\[[0]] [[1]]',
    options: 'rmA',
    description: 'Add space after hyperbolic trig funcs',
  },
  {
    trigger: /(arccsc|arcsec|arccot)/,
    replacement: '\\operatorname{[[0]]}$0',
    options: 'mA',
    description: 'Inverse trig functions, Are not built-in MathJax functions',
    excludedMacros: ['operatorname'],
    priority: 1,
  },

  // Visual operations
  {trigger: 'U', replacement: '\\underbrace{ ${VISUAL} }_{ $0 }', options: 'mA'},
  {trigger: 'O', replacement: '\\overbrace{ ${VISUAL} }^{ $0 }', options: 'mA'},
  {trigger: 'B', replacement: '\\underset{ $0 }{ ${VISUAL} }', options: 'mA'},
  {trigger: 'C', replacement: '\\cancel{ ${VISUAL} }', options: 'mA'},
  {trigger: 'K', replacement: '\\cancelto{ $0 }{ ${VISUAL} }', options: 'mA'},
  {trigger: 'S', replacement: '\\sqrt{ ${VISUAL} }', options: 'mA'},

  // Physics
  {trigger: 'kbt', replacement: 'k_{B}T', options: 'mA'},
  {trigger: 'msun', replacement: 'M_{\\odot}', options: 'mA'},

  // Quantum mechanics
  {trigger: 'dag', replacement: '^{\\dagger}', options: 'mA'},
  {trigger: 'o+', replacement: '\\oplus ', options: 'mA'},
  {trigger: 'ox', replacement: '\\otimes ', options: 'mA'},
  {trigger: 'bra', replacement: '\\bra{$0} $1', options: 'mA'},
  {trigger: 'ket', replacement: '\\ket{$0} $1', options: 'mA'},
  {trigger: 'brk', replacement: '\\braket{ $0 | $1 } $2', options: 'mA'},
  {trigger: 'outer', replacement: '\\ket{${0:\\psi}} \\bra{${0:\\psi}} $1', options: 'mA'},

  // Chemistry
  {trigger: 'pu', replacement: '\\pu{ $0 }', options: 'mA'},
  {trigger: 'cee', replacement: '\\ce{ $0 }', options: 'mA'},
  {trigger: 'he4', replacement: '{}^{4}_{2}He ', options: 'mA'},
  {trigger: 'he3', replacement: '{}^{3}_{2}He ', options: 'mA'},
  {trigger: 'iso', replacement: '{}^{${0:4}}_{${1:2}}${2:He}', options: 'mA'},

  // Environments
  {
    trigger: /([pbBvV]mat)/,
    replacement: '\\begin{[[0]]rix}\n$0\n\\end{[[0]]rix}',
    options: 'rMA',
    description: 'Matrix environments with new lines',
  },
  {
    trigger: /(matrix|cases|align|array)/,
    replacement: '\\begin{[[0]]}\n$0\n\\end{[[0]]}',
    options: 'rMA',
    description: 'Miscellaneous environments with new lines',
  },
  {
    trigger: /([pbBvV]mat)/,
    replacement: '\\begin{[[0]]rix}$0\\end{[[0]]rix}',
    options: 'rnA',
  },
  {
    trigger: /(matrix|cases|align|array)/,
    replacement: '\\begin{[[0]]}$0\\end{[[0]]}',
    options: 'rnA',
  },

  // Brackets
  {trigger: 'avg', replacement: '\\langle $0 \\rangle $1', options: 'mA'},
  {trigger: 'norm', replacement: '\\lvert $0 \\rvert $1', options: 'mA', priority: 1},
  {trigger: 'Norm', replacement: '\\lVert $0 \\rVert $1', options: 'mA', priority: 1},
  {trigger: 'ceil', replacement: '\\lceil $0 \\rceil $1', options: 'mA'},
  {trigger: 'floor', replacement: '\\lfloor $0 \\rfloor $1', options: 'mA'},
  {trigger: 'mod', replacement: '|$0|$1', options: 'mA'},
  {trigger: '(', replacement: '(${VISUAL})', options: 'mA'},
  {trigger: '[', replacement: '[${VISUAL}]', options: 'mA'},
  {trigger: '{', replacement: '{${VISUAL}}', options: 'mA'},
  {trigger: '^', replacement: '^{${VISUAL}}', options: 'mA'},
  {trigger: '_', replacement: '_{${VISUAL}}', options: 'mA'},
  {trigger: '(', replacement: '($0)$1', options: 'mA'},
  {trigger: '{', replacement: '{$0}$1', options: 'mA'},
  {trigger: '[', replacement: '[$0]$1', options: 'mA'},
  {trigger: 'lr(', replacement: '\\left( $0 \\right) $1', options: 'mA'},
  {trigger: 'lr{', replacement: '\\left\\{ $0 \\right\\} $1', options: 'mA'},
  {trigger: 'lr[', replacement: '\\left[ $0 \\right] $1', options: 'mA'},
  {trigger: 'lr|', replacement: '\\left| $0 \\right| $1', options: 'mA'},
  {trigger: 'lra', replacement: '\\left< $0 \\right> $1', options: 'mA'},

  // Misc: Disable automatic snippets while typing macros
  {
    trigger: /\\([A-Za-z]+)(?:${GREEK}|${SYMBOL}|${MORE_SYMBOLS}){0}/,
    replacement: function (match) {
      const [string, trigger] = match;
      if (PROTECTED_MACRO_PREFIXES.has(trigger)) return string;
      const test_string = this.trigger.source.replace('\\\\([A-Za-z]+)', '');
      const new_trigger = new RegExp(`\\b${trigger}`);
      if (new_trigger.test(test_string)) {
        return string;
      } else {
        return false;
      }
    },
    options: 'mAU',
    priority: 3,
    description: 'Disable snippets while typing macros',
  },

  // Placeholders & Functions
  {
    trigger: 'tayl',
    replacement: '${0:f}(${1:x} + ${2:h}) = ${0:f}(${1:x}) + ${0:f}\'(${1:x})${2:h} + ${0:f}\'\'(${1:x}) \\frac{${2:h}^{2}}{2!} + \\dots$3',
    options: 'mA',
    description: 'Taylor expansion',
  },
  {
    trigger: /iden(\d)/,
    replacement: (match) => {
      const n = Number(match[1]);
      const arr = [];
      for (let j = 0; j < n; j++) {
        arr[j] = [];
        for (let i = 0; i < n; i++) {
          arr[j][i] = i === j ? 1 : 0;
        }
      }
      let output = arr.map((el) => el.join(' & ')).join(' \\\\\n');
      output = `\\begin{pmatrix}\n${output}\n\\end{pmatrix}`;
      return output;
    },
    options: 'mA',
    description: 'N x N identity matrix',
  },
  {
    trigger: /(?<positive_lookbehind>(?:\n|^)[ \t]*>*)(?<marker>\d+[.)]|[-*+])(?<whitespace>[ \t]+)(?<text>.*)dm/,
    replacement: (m) => {
      const {positive_lookbehind, whitespace, text, marker} = m.groups;
      if (text && /[A-Za-z0-9_]$/.test(text)) return false;
      const firstLine = marker + whitespace + text;
      const indent = ' '.repeat(marker.length) + whitespace;
      return `${positive_lookbehind}${firstLine}\n${indent}$$\n${indent}$0\n${indent}$$`;
    },
    options: 'rtA',
    priority: 2,
    description: 'Display math when in a list',
  },
];

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escaped = (source, index) => {
  let count = 0;
  while (index > 0 && source[--index] === '\\') count++;
  return count % 2 === 1;
};

function expandVariables(pattern, variables = DEFAULT_LATEX_SUITE_VARIABLES) {
  return String(pattern).replace(/\$\{([A-Za-z0-9_]+)\}/g, (full, name) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : full);
}

function hasTopLevelAlternation(pattern) {
  let depth = 0, inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') { i++; continue; }
    if (inClass) { if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; continue; }
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === '|' && depth === 0) return true;
  }
  return false;
}

// Single-character delimiter pairs handled natively by editor-assist's pair()
// (both collapsed auto-pairing and visual selection wrapping) so they retain
// selection highlighting, closer step-over, and empty-pair Backspace markers.
const NATIVE_PAIR_TRIGGERS = new Set(['(', '[', '{']);

const DIGIT_CHARS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const REGEX_META = '^$.*+?()[]{}|\\';
const ESCAPED_LITERAL_PUNCT = '.,/^_{}()[]+-*?|\\$:;~';

/** Conservatively extract guaranteed final characters of a snippet trigger so
 * matchLatexSuiteSnippet evaluates only matching-ending rules + fallbackRules
 * while preserving 100% parity with exhaustive scan across all custom regexes. */
function classifySnippetEndChars(isRegex, rawTriggerStr, expandedSource, flags) {
  if (flags && flags.includes('i')) return null;
  if (!isRegex) {
    return rawTriggerStr.length > 0 ? [rawTriggerStr[rawTriggerStr.length - 1]] : null;
  }
  if (!expandedSource.length || hasTopLevelAlternation(expandedSource)) return null;
  let pat = expandedSource;
  if (pat.endsWith('$')) {
    let bs = 0;
    for (let i = pat.length - 2; i >= 0 && pat[i] === '\\'; i--) bs++;
    if (bs % 2 === 0) pat = pat.slice(0, -1);
  }
  if (!pat.length) return null;
  // Detect trailing (\d) or \d (unescaped backslash)
  if (pat.endsWith('(\\d)')) {
    let bs = 0;
    for (let i = pat.length - 5; i >= 0 && pat[i] === '\\'; i--) bs++;
    if (bs % 2 === 0) return DIGIT_CHARS;
  }
  if (pat.endsWith('\\d')) {
    let bs = 0;
    for (let i = pat.length - 3; i >= 0 && pat[i] === '\\'; i--) bs++;
    if (bs % 2 === 0) return DIGIT_CHARS;
  }
  const last = pat[pat.length - 1];
  let bs = 0;
  for (let i = pat.length - 2; i >= 0 && pat[i] === '\\'; i--) bs++;
  if (bs % 2 === 1) {
    return ESCAPED_LITERAL_PUNCT.includes(last) ? [last] : null;
  }
  if (!REGEX_META.includes(last)) return [last];
  return null;
}

function makeContextBuckets() {
  return {
    text: {byChar: new Map(), fallback: []},
    inlineMath: {byChar: new Map(), fallback: []},
    blockMath: {byChar: new Map(), fallback: []},
  };
}

function indexCompiledSnippets(compiled) {
  const index = {
    auto: makeContextBuckets(),
    tab: makeContextBuckets(),
    visual: [],
  };
  for (const snippet of compiled) {
    if (snippet.visual) {
      index.visual.push(snippet);
      continue;
    }
    const modeBuckets = snippet.auto ? index.auto : index.tab;
    const noCtx = !snippet.text && !snippet.math && !snippet.blockMath && !snippet.inlineMath;
    const targets = [];
    if (noCtx || snippet.text) targets.push(modeBuckets.text);
    if (noCtx || snippet.math || snippet.inlineMath) targets.push(modeBuckets.inlineMath);
    if (noCtx || snippet.math || snippet.blockMath) targets.push(modeBuckets.blockMath);
    const endChars = snippet._endChars;
    for (const bucket of targets) {
      if (endChars && endChars.length) {
        for (const ch of endChars) {
          let list = bucket.byChar.get(ch);
          if (!list) { list = []; bucket.byChar.set(ch, list); }
          list.push(snippet);
        }
      } else {
        bucket.fallback.push(snippet);
      }
    }
  }
  return index;
}

export function compileLatexSuiteSnippets(snippets = DEFAULT_LATEX_SUITE_SNIPPETS, variables = DEFAULT_LATEX_SUITE_VARIABLES) {
  const compiled = [];
  for (let index = 0; index < snippets.length; index++) {
    const raw = snippets[index];
    if (!raw || raw.trigger === undefined || raw.replacement === undefined) continue;
    const options = String(raw.options || '');
    const isRegExpObj = raw.trigger instanceof RegExp;
    const rawTriggerStr = isRegExpObj ? raw.trigger.source : String(raw.trigger);
    if (!isRegExpObj && NATIVE_PAIR_TRIGGERS.has(rawTriggerStr)) continue;
    const hasVar = /\$\{(?:GREEK|SYMBOLS?|MORE_SYMBOLS|ACCENT)\}/.test(rawTriggerStr);
    const isRegex = isRegExpObj || options.includes('r') || hasVar;
    const expandedSource = isRegex ? expandVariables(rawTriggerStr, variables) : escapeRegExp(rawTriggerStr);
    const flags = isRegExpObj ? raw.trigger.flags.replace(/g/g, '') : '';
    const wrappedSource = hasTopLevelAlternation(expandedSource) ? `(?:${expandedSource})$` : `${expandedSource}$`;
    const triggerRegex = new RegExp(wrappedSource, flags);
    const visual = typeof raw.replacement === 'string' && raw.replacement.includes('${VISUAL}');
    const trailingWordMatch = isRegex && options.includes('w') ? /([A-Za-z0-9_]+)$/.exec(rawTriggerStr) : null;
    compiled.push({
      index,
      rawTrigger: raw.trigger,
      trigger: triggerRegex,
      replacement: raw.replacement,
      options,
      priority: Number(raw.priority) || 0,
      description: raw.description || '',
      excludedMacros: Array.isArray(raw.excludedMacros) ? raw.excludedMacros : [],
      text: options.includes('t'),
      math: options.includes('m'),
      blockMath: options.includes('M'),
      inlineMath: options.includes('n'),
      auto: options.includes('A'),
      regex: isRegex,
      wordBoundary: options.includes('w'),
      skipUndo: options.includes('U'),
      visual,
      trailingWordSuffix: trailingWordMatch ? trailingWordMatch[1] : '',
      _endChars: visual ? null : classifySnippetEndChars(isRegex, rawTriggerStr, expandedSource, flags),
    });
  }
  Object.defineProperty(compiled, '_index', {value: indexCompiledSnippets(compiled), enumerable: false});
  return compiled;
}

const DEFAULT_COMPILED_SNIPPETS = compileLatexSuiteSnippets();
const VERBATIM_ENVIRONMENTS = new Set(['verbatim', 'Verbatim', 'BVerbatim', 'LVerbatim', 'SaveVerbatim', 'lstlisting', 'minted', 'comment']);

/**
 * Determine all LaTeX commands whose `{...}` argument currently encloses `offset`.
 */
export function enclosingMacrosAt(source, offset) {
  const limit = Math.max(0, Math.min(source.length, Number(offset) || 0));
  let scanStart = Math.max(0, limit - 4096);
  if (scanStart > 0) {
    const prevNl = source.lastIndexOf('\n', scanStart - 1);
    if (prevNl >= 0 && scanStart - (prevNl + 1) <= 4096) scanStart = prevNl + 1;
    else if (prevNl < 0 && scanStart <= 4096) scanStart = 0;
  }
  const stack = [];
  let pendingMacro = null;
  const cmdRe = /\\([A-Za-z@]+)\*?/y;
  for (let i = scanStart; i < limit; i++) {
    const ch = source[i];
    if (ch === '%' && !escaped(source, i)) {
      const nl = source.indexOf('\n', i);
      if (nl < 0 || nl >= limit) break;
      i = nl;
      pendingMacro = null;
      continue;
    }
    if (ch === '\\' && !escaped(source, i)) {
      cmdRe.lastIndex = i;
      const m = cmdRe.exec(source);
      if (m && m.index + m[0].length <= limit) {
        const name = m[1];
        if (name === 'verb') {
          const dp = i + m[0].length;
          if (dp < limit && source[dp] !== '\n' && source[dp] !== '\r') {
            const delim = source[dp];
            const close = source.indexOf(delim, dp + 1);
            const nl = source.indexOf('\n', dp + 1);
            const end = close >= 0 && (nl < 0 || close < nl) ? close : (nl >= 0 ? nl : limit);
            i = Math.min(end, limit - 1);
          } else {
            i = Math.min(dp, limit) - 1;
          }
          pendingMacro = null;
          continue;
        }
        if (name === 'url' || name === 'nolinkurl' || name === 'path' || name === 'href') {
          // Literal URL arguments allow unescaped `%` (e.g. `%20`) without
          // starting a TeX comment; scan them directly so closing `}` is never lost.
          let cursor = i + m[0].length;
          const skipUrlTrivia = () => {
            while (cursor < limit) {
              if (/\s/.test(source[cursor])) { cursor++; continue; }
              if (source[cursor] === '%') {
                const nl = source.indexOf('\n', cursor);
                cursor = nl < 0 || nl >= limit ? limit : nl + 1;
                continue;
              }
              break;
            }
          };
          skipUrlTrivia();
          if (name === 'href' && cursor < limit && source[cursor] === '[') {
            let depth = 1, j = cursor + 1;
            while (j < limit && depth > 0) {
              if (source[j] === '\\') { j += 2; continue; }
              if (source[j] === '%') {
                const nl = source.indexOf('\n', j);
                j = nl < 0 || nl >= limit ? limit : nl + 1;
                continue;
              }
              if (source[j] === '[') depth++;
              else if (source[j] === ']') depth--;
              j++;
            }
            if (depth > 0) { pendingMacro = null; break; }
            cursor = j;
            skipUrlTrivia();
          }
          if (cursor < limit && source[cursor] === '{') {
            let depth = 1, j = cursor + 1;
            const allowEscapes = name === 'href';
            while (j < limit && depth > 0) {
              if (allowEscapes && source[j] === '\\') { j += 2; continue; }
              if (source[j] === '{') depth++;
              else if (source[j] === '}') depth--;
              j++;
            }
            if (depth > 0) {
              stack.push(name);
              pendingMacro = null;
              break;
            }
            pendingMacro = null;
            i = j - 1;
            continue;
          }
          if (name !== 'href' && cursor < limit && !/[\sA-Za-z0-9{}[\]()$%.,;:?\\]/u.test(source[cursor])) {
            const delim = source[cursor];
            const close = source.indexOf(delim, cursor + 1);
            const nl = source.indexOf('\n', cursor + 1);
            if (close < 0 || close >= limit || (nl >= 0 && nl < close)) {
              if (nl < 0 || nl >= limit) stack.push(name);
              pendingMacro = null;
              if (nl >= 0 && nl < limit) { i = nl; continue; }
              break;
            }
            pendingMacro = null;
            i = close;
            continue;
          }
          pendingMacro = name;
          i += m[0].length - 1;
          continue;
        }
        if (name === 'Verb' || name === 'lstinline' || name === 'mintinline') {
          let cursor = i + m[0].length;
          while (cursor < limit && (source[cursor] === ' ' || source[cursor] === '\t')) cursor++;
          if (cursor < limit && source[cursor] === '[') {
            let depth = 1, j = cursor + 1;
            while (j < limit && depth > 0) {
              if (source[j] === '\\') { j += 2; continue; }
              if (source[j] === '[') depth++;
              else if (source[j] === ']') depth--;
              j++;
            }
            cursor = depth === 0 ? j : limit;
            while (cursor < limit && (source[cursor] === ' ' || source[cursor] === '\t')) cursor++;
          }
          if (name === 'mintinline' && cursor < limit && source[cursor] === '{') {
            let depth = 1, j = cursor + 1;
            while (j < limit && depth > 0) {
              if (source[j] === '\\') { j += 2; continue; }
              if (source[j] === '{') depth++;
              else if (source[j] === '}') depth--;
              j++;
            }
            cursor = depth === 0 ? j : limit;
            while (cursor < limit && (source[cursor] === ' ' || source[cursor] === '\t')) cursor++;
          }
          if ((name === 'lstinline' || name === 'mintinline') && cursor < limit && source[cursor] === '{') {
            let depth = 1, j = cursor + 1;
            while (j < limit && depth > 0) {
              if (source[j] === '{') depth++;
              else if (source[j] === '}') depth--;
              j++;
            }
            i = Math.min(j - 1, limit - 1);
          } else if (cursor < limit && source[cursor] !== '\n' && source[cursor] !== '\r' && !/\s/.test(source[cursor])) {
            const delim = source[cursor];
            const close = source.indexOf(delim, cursor + 1);
            const nl = source.indexOf('\n', cursor + 1);
            const end = close >= 0 && (nl < 0 || close < nl) ? close : (nl >= 0 ? nl : limit);
            i = Math.min(end, limit - 1);
          } else {
            i = Math.min(cursor, limit) - 1;
          }
          pendingMacro = null;
          continue;
        }
        if (m[0] === '\\begin') {
          const envMatch = /^\s*\{\s*([A-Za-z][A-Za-z0-9*@:_-]*)\s*\}/.exec(source.slice(i + m[0].length, limit));
          if (envMatch && VERBATIM_ENVIRONMENTS.has(envMatch[1].replace(/\*$/, ''))) {
            const bodyStart = i + m[0].length + envMatch[0].length;
            const endRe = new RegExp('\\\\end\\s*\\{\\s*' + envMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\}');
            const endMatch = endRe.exec(source.slice(bodyStart, limit));
            pendingMacro = null;
            if (!endMatch) break;
            i = bodyStart + endMatch.index + endMatch[0].length - 1;
            continue;
          }
        }
        pendingMacro = name;
        i += m[0].length - 1;
        continue;
      }
      pendingMacro = null;
      i++;
      continue;
    }
    if (pendingMacro) {
      if (/\s/.test(ch)) continue;
      if (ch === '[') {
        let depth = 1, j = i + 1;
        while (j < limit && depth > 0) {
          if (source[j] === '\\') { j += 2; continue; }
          if (source[j] === '[') depth++;
          else if (source[j] === ']') depth--;
          j++;
        }
        if (depth === 0) { i = j - 1; continue; }
      }
      if (ch === '{') {
        stack.push(pendingMacro);
        pendingMacro = null;
        continue;
      }
      pendingMacro = null;
    }
    if (ch === '{' && !escaped(source, i)) stack.push(null);
    else if (ch === '}' && !escaped(source, i) && stack.length) stack.pop();
  }
  const active = new Set();
  for (const name of stack) if (name) active.add(name);
  return active;
}

function contextMatchesSnippet(snippet, context) {
  const isText = !context.math;
  const isInlineMath = context.math === '$' || context.math === '\\(';
  const isBlockMath = Boolean(context.math) && !isInlineMath;
  const isAnyMath = Boolean(context.math);
  if (!snippet.text && !snippet.math && !snippet.blockMath && !snippet.inlineMath) return true;
  if (snippet.text && isText) return true;
  if (snippet.math && isAnyMath) return true;
  if (snippet.blockMath && isBlockMath) return true;
  if (snippet.inlineMath && isInlineMath) return true;
  return false;
}

function insideBackslashControlWord(candidatePrefix, replaceStart) {
  if (replaceStart <= 0 || replaceStart >= candidatePrefix.length) return false;
  if (!/[A-Za-z]/.test(candidatePrefix[replaceStart])) return false;
  let w = replaceStart;
  while (w > 0 && /[A-Za-z]/.test(candidatePrefix[w - 1])) w--;
  return w > 0 && candidatePrefix[w - 1] === '\\' && !escaped(candidatePrefix, w - 1);
}

function passesWordBoundary(snippet, candidatePrefix, replaceStart, nextCharAfterCursor) {
  if (!snippet.wordBoundary) return true;
  if (/[A-Za-z0-9_]/.test(nextCharAfterCursor || '')) return false;
  if (!snippet.regex) {
    return replaceStart === 0 || !/[A-Za-z0-9_]/.test(candidatePrefix[replaceStart - 1]);
  }
  if (snippet.trailingWordSuffix) {
    const suffixStart = candidatePrefix.length - snippet.trailingWordSuffix.length;
    if (suffixStart > 0 && /[A-Za-z0-9_]/.test(candidatePrefix[suffixStart - 1])) return false;
  }
  return true;
}

const VISUAL_SENTINEL = '\u0000AXIOMA_VISUAL\u0000';

/**
 * Parse LaTeX Suite tabstops ($0, $1, ${0:default}) into plain text
 * and sorted tabstop groups: [{number, ranges: [{start, end}]}].
 */
export function parseSnippetTabstops(template, {visualText = null, newline = '\n'} = {}) {
  let normalized = String(template).replace(/\r?\n/g, newline);
  if (visualText !== null) normalized = normalized.split('${VISUAL}').join(VISUAL_SENTINEL);
  const rawStops = new Map();
  let output = '';
  let i = 0;
  const addStop = (num, start, end) => {
    if (!rawStops.has(num)) rawStops.set(num, []);
    rawStops.get(num).push({start, end});
  };
  while (i < normalized.length) {
    if (visualText !== null && normalized.startsWith(VISUAL_SENTINEL, i)) {
      output += visualText;
      i += VISUAL_SENTINEL.length;
      continue;
    }
    if (normalized[i] === '$') {
      const braced = /^\$\{(\d+):/.exec(normalized.slice(i));
      if (braced) {
        const num = Number(braced[1]);
        let j = i + braced[0].length, depth = 1, placeholder = '';
        while (j < normalized.length && depth > 0) {
          if (normalized[j] === '\\' && j + 1 < normalized.length) {
            placeholder += normalized[j] + normalized[j + 1];
            j += 2;
            continue;
          }
          if (normalized[j] === '{') { depth++; placeholder += '{'; j++; continue; }
          if (normalized[j] === '}') {
            depth--;
            if (depth === 0) { j++; break; }
            placeholder += '}';
            j++;
            continue;
          }
          placeholder += normalized[j++];
        }
        if (depth === 0) {
          const start = output.length;
          output += placeholder;
          addStop(num, start, output.length);
          i = j;
          continue;
        }
      }
      const simple = /^\$(\d+)/.exec(normalized.slice(i));
      if (simple) {
        const num = Number(simple[1]);
        addStop(num, output.length, output.length);
        i += simple[0].length;
        continue;
      }
    }
    output += normalized[i++];
  }
  const groups = [...rawStops.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([number, ranges]) => ({number, ranges}));
  return {text: output, groups};
}

function expandCapturePlaceholders(template, match) {
  return String(template).replace(/\[\[(\d+)\]\]/g, (_, idx) => {
    const groupIndex = Number(idx) + 1;
    return match[groupIndex] ?? '';
  });
}

/**
 * Evaluate compiled LaTeX Suite snippets for either:
 * - automatic keystroke (`mode: 'auto'`, `typed`: 1-char string, before native insertion)
 * - Tab press (`mode: 'tab'`, `typed`: '')
 *
 * Returns `null` if no snippet applies, `{noop: true}` if a guard rule (like `mAU`
 * macro protection) matched identically to suppress lower-priority rules, or an edit plan:
 * `{range, text, selectionStart, selectionEnd, tabstopGroups, pairMarkerKind}`.
 */
export function matchLatexSuiteSnippet({
  source,
  range,
  typed = '',
  mode = 'auto',
  context,
  newline = '\n',
  snippets = DEFAULT_COMPILED_SNIPPETS,
}) {
  if (!context || context.opaque) return null;
  const {start, end} = range;
  const hasSelection = start < end;

  const compiledIndex = snippets._index || null;

  if (hasSelection) {
    if (mode !== 'auto' || typed.length !== 1) return null;
    const visualList = compiledIndex ? compiledIndex.visual : snippets;
    if (!visualList.length) return null;
    const activeMacros = enclosingMacrosAt(source, start);
    for (const m of activeMacros) if (NON_SNIPPET_MACROS.has(m)) return null;
    const selectedText = source.slice(start, end);
    let bestVisual = null;
    for (const snippet of visualList) {
      if (!snippet.visual || !snippet.auto) continue;
      if (!contextMatchesSnippet(snippet, context)) continue;
      if (snippet.excludedMacros.some((m) => activeMacros.has(m))) continue;
      if (String(snippet.rawTrigger) !== typed) continue;
      if (!bestVisual || snippet.priority > bestVisual.priority) bestVisual = snippet;
    }
    if (!bestVisual) return null;
    const parsed = parseSnippetTabstops(bestVisual.replacement, {visualText: selectedText, newline});
    const first = parsed.groups[0]?.ranges[0];
    const selectionStart = first ? first.start : parsed.text.length;
    const selectionEnd = first ? first.end : parsed.text.length;
    return {
      range: {start, end},
      text: parsed.text,
      selectionStart,
      selectionEnd,
      tabstopGroups: parsed.groups.length > 1 || (parsed.groups[0]?.ranges.length || 0) > 1
        ? parsed.groups.map((g) => ({number: g.number, ranges: g.ranges.map((r) => ({start: start + r.start, end: start + r.end}))}))
        : null,
      pairMarkerKind: null,
    };
  }

  // Collapsed cursor
  const wantAuto = mode === 'auto';
  if (wantAuto && typed.length !== 1) return null;
  const totalLen = start + (wantAuto ? 1 : 0);
  if (!totalLen) return null;
  const lastChar = wantAuto ? typed : source[start - 1];

  let bucketCharList = null, bucketFallback = null;
  if (compiledIndex) {
    const modeBuckets = wantAuto ? compiledIndex.auto : compiledIndex.tab;
    const ctxBucket = !context.math
      ? modeBuckets.text
      : (context.math === '$' || context.math === '\\(' ? modeBuckets.inlineMath : modeBuckets.blockMath);
    bucketCharList = ctxBucket.byChar.get(lastChar) || null;
    bucketFallback = ctxBucket.fallback;
    if (!bucketCharList && !bucketFallback.length) return null;
  }

  const activeMacros = enclosingMacrosAt(source, start);
  for (const m of activeMacros) if (NON_SNIPPET_MACROS.has(m)) return null;

  const windowStart = Math.max(0, totalLen - 512);
  const prefixBase = Math.max(0, windowStart - 128);
  const localPrefix = wantAuto ? source.slice(prefixBase, start) + typed : source.slice(prefixBase, start);
  const windowText = localPrefix.slice(windowStart - prefixBase);
  const nextChar = source[end] || '';

  const candidates = [];
  const evaluateList = (list) => {
    for (const snippet of list) {
      if (!compiledIndex) {
        if (snippet.visual) continue;
        if (snippet.auto !== wantAuto) continue;
        if (!contextMatchesSnippet(snippet, context)) continue;
      }
      if (snippet.excludedMacros.length && snippet.excludedMacros.some((m) => activeMacros.has(m))) continue;
      const match = snippet.trigger.exec(windowText);
      if (!match || !match[0].length) continue;
      const replaceStart = windowStart + match.index;
      if (replaceStart > start) continue;
      const relReplace = replaceStart - prefixBase;
      const checkPrefix = relReplace > 0 ? localPrefix : (wantAuto ? source.slice(0, start) + typed : source.slice(0, start));
      const checkStart = relReplace > 0 ? relReplace : replaceStart;
      if (!passesWordBoundary(snippet, checkPrefix, checkStart, nextChar)) continue;
      if (insideBackslashControlWord(checkPrefix, checkStart)) continue;
      if (!snippet.regex && String(snippet.rawTrigger).length === 1 && escaped(checkPrefix, checkStart)) continue;
      candidates.push({snippet, match, replaceStart, matchLength: match[0].length});
    }
  };
  if (compiledIndex) {
    if (bucketCharList) evaluateList(bucketCharList);
    if (bucketFallback.length) evaluateList(bucketFallback);
  } else {
    evaluateList(snippets);
  }
  if (!candidates.length) return null;

  candidates.sort((a, b) =>
    (b.snippet.priority - a.snippet.priority) ||
    (b.matchLength - a.matchLength) ||
    (a.snippet.index - b.snippet.index));

  for (const candidate of candidates) {
    const {snippet, match, replaceStart} = candidate;
    let rawReplacement;
    if (typeof snippet.replacement === 'function') {
      rawReplacement = snippet.replacement.call(snippet, match);
      if (rawReplacement === false || rawReplacement === null || rawReplacement === undefined) continue;
      rawReplacement = String(rawReplacement);
    } else {
      rawReplacement = expandCapturePlaceholders(snippet.replacement, match);
    }

    if (rawReplacement === match[0]) {
      return {noop: true};
    }

    const parsed = parseSnippetTabstops(rawReplacement, {newline});
    const first = parsed.groups[0]?.ranges[0];
    let selectionStart = first ? first.start : parsed.text.length;
    let selectionEnd = first ? first.end : parsed.text.length;
    let planStart = replaceStart;
    let planText = parsed.text;
    const absGroups = parsed.groups.map((g) => ({
      number: g.number,
      ranges: g.ranges.map((r) => ({start: replaceStart + r.start, end: replaceStart + r.end})),
    }));

    const isInlineDollarPair = snippet.rawTrigger === 'mk' && planText === '$$' && selectionStart === 1 && selectionEnd === 1;
    const isScriptBracePair = (snippet.rawTrigger === '^' || snippet.rawTrigger === '_') && (planText === '^{}' || planText === '_{}') && selectionStart === 2 && selectionEnd === 2;

    // Trim unchanged leading prefix (e.g., the '$' in '$alpha' -> '$\\alpha') so
    // enclosing delimiter markers and Live-mode tokens stay undisturbed.
    const existingSlice = source.slice(planStart, end);
    let trim = 0;
    while (
      trim < existingSlice.length &&
      trim < planText.length &&
      trim <= selectionStart &&
      existingSlice[trim] === planText[trim]
    ) {
      trim++;
    }
    if (trim > 0 && !isInlineDollarPair && !isScriptBracePair) {
      planStart += trim;
      planText = planText.slice(trim);
      selectionStart -= trim;
      selectionEnd -= trim;
    }

    const hasRemainingTabstops = absGroups.length > 1 || (absGroups[0]?.ranges.length || 0) > 1;
    return {
      range: {start: planStart, end},
      text: planText,
      selectionStart,
      selectionEnd,
      tabstopGroups: hasRemainingTabstops ? absGroups : null,
      pairMarkerKind: isInlineDollarPair ? 'dollar' : isScriptBracePair ? 'script-brace' : null,
    };
  }
  return null;
}
