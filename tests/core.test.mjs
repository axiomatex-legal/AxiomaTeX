import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scanLatex, extractLinks, graphFromNotes, renderWikiLinksToLatex,
  makeDocument, escapeLatexText, renameWikiLinks, renameWikiLinksBatch, hasDocumentClass,
} from '../app/src/main/assets/core.mjs';

function assertPartition(source, result = scanLatex(source)) {
  let offset = 0;
  for (const token of result.tokens) {
    assert.equal(token.start, offset);
    assert.equal(token.source, source.slice(token.start, token.end));
    assert.ok(token.end > token.start);
    offset = token.end;
  }
  assert.equal(offset, source.length);
  assert.equal(result.tokens.map((token) => token.source).join(''), source);
  return result;
}

test('mixed inline/display delimiter forms preserve every UTF-16 source offset', () => {
  const source = String.raw`α 😀 $x+1$ prose $$\int_0^1 x\,dx$$ and \(a^2\) and \[b^2\].`;
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.deepEqual(result.tokens.filter((token) => token.type !== 'text').map((token) => token.type), ['inline', 'display', 'inline', 'display']);
});

test('escaped dollars and escaped backslashes follow TeX tokenization', () => {
  const source = String.raw`Cost \$5; \\$x$ and \\\$5.`;
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.deepEqual(result.tokens.filter((token) => token.type === 'inline').map((token) => token.source), ['$x$']);
});

test('adjacent inline formulas do not become one display block', () => {
  const result = assertPartition('$a$$b$');
  assert.equal(result.complete, true);
  assert.deepEqual(result.tokens.map((token) => token.source), ['$a$', '$b$']);
});

test('comments never open or close math and commented braces are ignored', () => {
  const source = 'text % $ $$ \\( {\n$x % $ }\n + y$';
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.equal(result.tokens.filter((token) => token.type === 'inline').length, 1);
});

test('escaped percent is visible TeX and does not begin a comment', () => {
  const result = assertPartition(String.raw`50\% $p$`);
  assert.equal(result.complete, true);
  assert.equal(result.tokens.filter((token) => token.type === 'inline').length, 1);
});

test('commented end cannot terminate an environment', () => {
  const source = '\\begin{align*}\nx &= 1 % \\end{align*}\n';
  const result = assertPartition(source);
  assert.equal(result.complete, false);
  assert.equal(result.tokens[0].complete, false);
  assert.match(result.reason, /Close the align\*/);
});

test('nested environment stack accepts matching starred and unstarred names', () => {
  const source = String.raw`\begin{align*}A&=\begin{pmatrix}1&2\\3&4\end{pmatrix}\\b&=1\end{align*}`;
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.equal(result.tokens.length, 1);
  assert.equal(result.tokens[0].env, 'align*');
});

test('crossed environment endings remain incomplete', () => {
  const source = String.raw`\begin{align}\begin{matrix}x\end{align}\end{matrix}`;
  const result = assertPartition(source);
  assert.equal(result.complete, false);
  assert.equal(result.tokens[0].complete, false);
  assert.match(result.reason, /Expected \\end\{matrix\}/);
});

test('end without begin and star mismatch are rejected', () => {
  assert.equal(scanLatex(String.raw`\end{align}`).complete, false);
  assert.equal(scanLatex(String.raw`\begin{align*}x\end{align}`).complete, false);
});

test('environment directives permit whitespace and comments before their argument', () => {
  const source = '\\begin % ignored $\n {align*}x &= y\\end\n{align*}';
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.equal(result.tokens[0].env, 'align*');
});

test('all unfinished delimiter types stay raw and stop compilation', () => {
  for (const source of ['$x', '$$x', String.raw`\(x`, String.raw`\[x`, String.raw`\begin{theorem}x`]) {
    const result = assertPartition(source);
    assert.equal(result.complete, false, source);
    assert.equal(result.tokens[0].complete, false, source);
    assert.ok(result.reason.length > 0);
  }
});

test('wrong math endings and a lone dollar inside display math are rejected', () => {
  for (const source of [String.raw`\(x\]`, String.raw`\[x\)\]`, '$$x$y$$', String.raw`\)x`]) {
    assert.equal(assertPartition(source).complete, false, source);
  }
});

test('math cannot remain open across an environment closure', () => {
  const source = String.raw`\begin{theorem}Let $x\end{theorem}`;
  const result = assertPartition(source);
  assert.equal(result.complete, false);
  assert.equal(result.tokens[0].complete, false);
});

test('math can be nested legally inside a text command in display math', () => {
  const source = String.raw`\[f(x) = 0 \quad \text{whenever $x<0$; also \(y=1\)}\]`;
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.equal(result.tokens.length, 1);
  assert.equal(result.tokens[0].type, 'display');
  assert.equal(scanLatex(String.raw`\[\text{missing $x$\]`).complete, false);
});

test('open fraction braces, unmatched braces, and crossing groups block compilation', () => {
  for (const source of [String.raw`$\frac{1}{2$`, 'a }', String.raw`{ $x} $`, String.raw`\textbf{abc`]) {
    assert.equal(assertPartition(source).complete, false, source);
  }
  assert.equal(assertPartition(String.raw`{ $\frac{1}{2}$ } and \{x\}`).complete, true);
});

test('verb and verb-star are opaque for math, comments, braces, and links', () => {
  const source = String.raw`\verb|$ { % [[Hidden]]| and \verb*+$ \end{align}+ $x$ [[Visible]]`;
  const result = assertPartition(source);
  assert.equal(result.complete, true);
  assert.equal(result.tokens.filter((token) => token.type === 'inline').length, 1);
  assert.deepEqual(extractLinks(source), [{ target: 'Visible', alias: 'Visible' }]);
});

test('verb cannot extend past a newline or end without its delimiter', () => {
  for (const source of ['\\verb|x\n $a$', '\\verb|x', '\\verb ']) {
    assert.equal(assertPartition(source).complete, false, source);
  }
});

test('verbatim content ignores all TeX except its own raw closing delimiter', () => {
  const source = String.raw`\begin{verbatim}$ % { [[Hidden]] \begin{align}\end{verbatim} [[Visible]]`;
  assert.equal(assertPartition(source).complete, true);
  assert.deepEqual(extractLinks(source), [{ target: 'Visible', alias: 'Visible' }]);
  assert.equal(scanLatex(String.raw`\begin{verbatim}$`).complete, false);
});

test('wiki links are extracted in prose and prose environments with aliases', () => {
  const source = String.raw`[[ First ]] \begin{theorem}See [[Second|the result]] and $[[No]]$.\end{theorem}`;
  assert.deepEqual(extractLinks(source), [{ target: 'First', alias: 'First' }, { target: 'Second', alias: 'the result' }]);
});

test('wiki links in math, comments and non-prose command arguments are excluded', () => {
  const source = String.raw`[[Yes]] $[[No1]]$ $$[[No2]]$$ \([[No3]]\) \[[[No4]]\]
\begin{align}[[No5]]\end{align}
\includegraphics{[[No6]]} \textbf{[[No7]]}
% [[No8]]
[[Also]]`;
  assert.deepEqual(extractLinks(source), [{ target: 'Yes', alias: 'Yes' }, {target:'No7',alias:'No7'}, { target: 'Also', alias: 'Also' }]);
});

test('environment optional titles do not create prose wiki links', () => {
  const source = String.raw`\begin{theorem}[See [[Hidden]]]Body [[Shown]].\end{theorem}`;
  assert.deepEqual(extractLinks(source), [{ target: 'Shown', alias: 'Shown' }]);
});

test('macro optional/multiple arguments and nested braces do not create links', () => {
  const source = String.raw`\newcommand{\example}[1]{a {[[Hidden]]}} \command[opt]{[[Hidden2]]}{[[Hidden3]]} [[Shown]]`;
  assert.deepEqual(extractLinks(source), [{ target: 'Shown', alias: 'Shown' }]);
});

test('wiki links immediately following a prose command remain links', () => {
  assert.deepEqual(extractLinks(String.raw`\par [[Title]]`), [{ target: 'Title', alias: 'Title' }]);
});

test('incomplete, empty, multiline, nested, or interrupted wiki links are ignored', () => {
  for (const source of ['[[', '[[ ]]', '[[a\nb]]', '[[a [[b]] ]]', '[[a $b$]]', '[[a %b]]']) assert.deepEqual(extractLinks(source), [], source);
  assert.deepEqual(extractLinks('[[Title| ]]'), [{ target: 'Title', alias: 'Title' }]);
  assert.deepEqual(extractLinks('[[unfinished\n[[Good]]'), [{ target: 'Good', alias: 'Good' }]);
});

test('wiki rewriting escapes aliases and preserves non-link source exactly', () => {
  const source = String.raw`A [[Field & Space|x_1 & y#2]]; $[[Math]]$ % [[Comment]]`;
  assert.equal(renderWikiLinksToLatex(source), String.raw`A \textit{x\_1 \& y\#2}; $[[Math]]$ % [[Comment]]`);
  assert.equal(escapeLatexText(String.raw`\{}$&#%_^~`), String.raw`\textbackslash{}\{\}\$\&\#\%\_\textasciicircum{}\textasciitilde{}`);
});

test('renaming changes matching prose targets while preserving aliases and spacing', () => {
  const source = String.raw`[[OLD]] [[ old | the theorem ]] [[Other]] $[[Old]]$ \verb|[[Old]]| % [[Old]]`;
  assert.equal(renameWikiLinks(source, 'Old', 'New Title'), String.raw`[[New Title]] [[ New Title | the theorem ]] [[Other]] $[[Old]]$ \verb|[[Old]]| % [[Old]]`);
  assert.equal(renameWikiLinks(source, 'Old', ''), source);
});

test('batch renaming prevents import collisions from cascading', () => {
  const source = 'See [[A]] and [[A (import 2)|the other note]].';
  const entries = [['A', 'A (import 2)'], ['A (import 2)', 'A (import 2) (import 2)']];
  assert.equal(renameWikiLinksBatch(source, entries), 'See [[A (import 2)]] and [[A (import 2) (import 2)|the other note]].');
  assert.equal(renameWikiLinksBatch('[[A]] [[B]]', [['A', 'B'], ['B', 'A']]), '[[B]] [[A]]');
});

test('batch renaming retains aliases and whitespace while excluding non-prose', () => {
  const source = String.raw`[[ old | kept alias ]] [[Other]] $[[Old]]$ \verb|[[Old]]| \textbf{[[Old]]} % [[Old]]`;
  const expected = String.raw`[[ New | kept alias ]] [[Other]] $[[Old]]$ \verb|[[Old]]| \textbf{[[New]]} % [[Old]]`;
  assert.equal(renameWikiLinksBatch(source, new Map([['OLD', 'New']])), expected);
  assert.equal(renameWikiLinksBatch(source, []), source);
  assert.equal(renameWikiLinksBatch(source, [['Old', '']]), source);
});

test('batch renaming normalizes case and Unicode and chooses first duplicate target', () => {
  assert.equal(renameWikiLinksBatch('[[Café]] [[A]]', [['Cafe\u0301', 'Coffee'], ['a', 'First'], ['A', 'Second']]), '[[Coffee]] [[First]]');
});

test('document class detection uses literal command tokens in active source', () => {
  assert.equal(hasDocumentClass(String.raw`\documentclass[12pt]{article}\begin{document}x\end{document}`), true);
  assert.equal(hasDocumentClass('% introduction\n\\documentclass % option\n{article}'), true);
  for (const source of [
    '% \\documentclass{article}\n$x$',
    String.raw`\verb|\documentclass{article}|`,
    String.raw`\begin{verbatim}\documentclass{article}\end{verbatim}`,
    String.raw`\newcommand{\sample}{\documentclass{article}}`,
    String.raw`$\documentclass{article}$`,
    String.raw`\\documentclass{article}`,
    String.raw`\documentclassname{article}`,
    '',
  ]) assert.equal(hasDocumentClass(source), false, source);
});

test('graph resolves title case, deduplicates directed edges, and creates missing nodes', () => {
  const graph = graphFromNotes([
    { id: 'a', title: 'Mechanics', source: '[[FIELDS]] [[Fields|alias]] [[New Idea]] [[new idea]]' },
    { id: 'b', title: 'Fields', source: '[[Mechanics]]' },
  ]);
  assert.deepEqual(graph.nodes, [
    { id: 'a', title: 'Mechanics', missing: false },
    { id: 'b', title: 'Fields', missing: false },
    { id: 'missing:New Idea', title: 'New Idea', missing: true },
  ]);
  assert.deepEqual(graph.edges, [{ source: 'a', target: 'b' }, { source: 'a', target: 'missing:New Idea' }, { source: 'b', target: 'a' }]);
});

test('graph uses the first duplicate title deterministically and retains self-links', () => {
  const graph = graphFromNotes([
    { id: 'a', title: 'Title', source: '[[title]]' },
    { id: 'b', title: 'TITLE', source: '' },
  ]);
  assert.deepEqual(graph.edges, [{ source: 'a', target: 'a' }]);
});

test('makeDocument supplies A5 Latin Modern, supported font size, and a safe title', () => {
  const document = makeDocument('See [[Field & Space]].\n$x^2$ % trailing', { title: 'Energy & x_0', fontSize: 11 });
  assert.match(document, /\\documentclass\[11pt\]\{article\}/);
  assert.match(document, /paperwidth=148mm,paperheight=210mm/);
  assert.match(document, /\\usepackage\{lmodern\}/);
  assert.match(document, /Energy \\& x\\_0/);
  assert.match(document, /See \\textit\{Field \\& Space\}/);
  assert.ok(document.endsWith('% trailing\n\\end{document}\n'));
  assert.equal(scanLatex(document).complete, true);
  assert.match(makeDocument('x', { fontSize: 99 }), /\[12pt\]/);
});

test('makeDocument preserves full documents except prose wiki syntax', () => {
  const source = String.raw`\documentclass{article}
\newcommand{\x}{[[InsideMacro]]}
\begin{document}See [[A]]. $x$\end{document}`;
  assert.equal(makeDocument(source, { title: 'Ignored' }), source.replace('See [[A]]', 'See \\textit{A}'));
});

test('extra preamble is inserted before document start only for fragment documents', () => {
  const preamble = String.raw`\newcommand{\R}{\mathbb{R}}`;
  const document = makeDocument('$\\R$', { extraPreamble: preamble });
  assert.ok(document.includes(`${preamble}\n\\begin{document}`));
  const full = String.raw`\documentclass{article}\begin{document}x\end{document}`;
  assert.equal(makeDocument(full, { extraPreamble: preamble }), full);
});

test('a commented or verbatim documentclass does not disable wrapping', () => {
  for (const source of ['% \\documentclass{article}\n$x$', String.raw`\verb|\documentclass{article}|`, String.raw`\newcommand{\sample}{\documentclass{article}}`]) {
    assert.ok(makeDocument(source).startsWith('\\documentclass[12pt]{article}\n'));
  }
});

test('empty inputs and malformed begin directives are handled without throwing', () => {
  assert.deepEqual(scanLatex(''), { tokens: [], complete: true, reason: '', errors: [] });
  assert.deepEqual(extractLinks(''), []);
  assert.deepEqual(graphFromNotes([]), { nodes: [], edges: [] });
  for (const source of [String.raw`\begin`, String.raw`\begin{`, String.raw`\begin{a{b}`, '\\']) {
    assert.equal(assertPartition(source).complete, false, source);
  }
});
