import test from 'node:test';
import assert from 'node:assert/strict';
import { scanLatex, extractDocumentBody, extractLatexContext, maskLatexDeclarations, hasDocumentClass, packageOptionPreamble } from '../app/src/main/assets/core.mjs';

test('document extraction retains exact UTF-16 offsets and preamble', () => {
  const preamble = '% example \\begin{document}\n\\documentclass[12pt]{article}\n\\newcommand{\\ignored}{\\begin{document}}\n';
  const body = '\n😀 Let $x=1$.\n';
  const source = preamble + '\\begin % skip\n{document}' + body + '\\end{document}\nignored';
  const result = extractDocumentBody(source);
  assert.equal(result.isFullDocument, true);
  assert.equal(result.preamble, preamble);
  assert.equal(result.body, body);
  assert.equal(source.slice(result.offset, result.endOffset), body);
  assert.equal(result.endOffset, result.offset + body.length);
});

test('ordinary notes and example document text are not full documents', () => {
  for (const source of [String.raw`\verb|\begin{document}| $x$`, String.raw`\newcommand{\sample}{\documentclass{article}\begin{document}x\end{document}} $x$`, '% \\documentclass{article}\n$x$']) {
    assert.deepEqual(extractDocumentBody(source), {body:source,offset:0,endOffset:source.length,preamble:'',isFullDocument:false});
  }
});

test('open full documents expose the body already typed', () => {
  const source = String.raw`\documentclass{article}\begin{document}Let $x$`;
  assert.equal(extractDocumentBody(source).body, 'Let $x$');
  const preambleOnly = String.raw`\documentclass{article}\usepackage{amsmath}`;
  assert.equal(extractDocumentBody(preambleOnly).body, '');
  assert.equal(extractDocumentBody(preambleOnly).offset, preambleOnly.length);
});

test('newenvironment replacement delimiters remain dormant until expansion', () => {
  const source = String.raw`\newenvironment{energy}{\begin{equation}}{\end{equation}}
\newcommand\inline[1]{$#1$}
\begin{energy}E=mc^2\end{energy}`;
  const result = scanLatex(source);
  assert.equal(result.complete,true,result.reason);
  assert.equal(result.tokens.filter(t=>t.type==='environment').length,1);
  assert.equal(result.tokens.find(t=>t.type==='environment').env,'energy');
});

test('nested declarations in macro replacements are not hoisted', () => {
  const source = String.raw`\newcommand{\install}{\newcommand{\secret}{X}\usepackage{physics}} $x$`;
  const context = extractLatexContext(source);
  assert.equal(context.preamble,'');
  assert.equal(context.definitionSpans.length,1);
  assert.equal(context.definitionSpans[0].name,'newcommand');
});

test('preamble class is removed while user packages and macros remain exact', () => {
  const source = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath}
\newcommand{\R}{\mathbb{R}}
\begin{document}Let $x\in\R$.\end{document}`;
  const context = extractLatexContext(source);
  assert.ok(!context.preamble.includes('documentclass'));
  assert.match(context.preamble,/\\usepackage\{amsmath\}/);
  assert.match(context.preamble,/\\newcommand\{\\R\}/);
  assert.equal(context.definitions,'');
});

test('plain-note package declarations are hoisted and can be masked without shifting offsets', () => {
  const source = '\\usepackage[italicdiff]{physics}\nLet $x$.';
  const context = extractLatexContext(source);
  assert.equal(context.preamble,'\\usepackage[italicdiff]{physics}');
  const masked = maskLatexDeclarations(source,context.packageSpans);
  assert.equal(masked.length,source.length);
  assert.equal(masked.indexOf('$x$'),source.indexOf('$x$'));
  assert.equal(masked.split('\n').length,source.split('\n').length);
});

test('comment and verbatim declarations never affect context', () => {
  const source = '% \\newcommand{\\bad}{X}\n'+String.raw`\verb|\newcommand{\bad}{X}|\begin{verbatim}\usepackage{physics}\newcommand{\bad}{X}\end{verbatim} $x$`;
  const context = extractLatexContext(source);
  assert.equal(context.definitions,'');
  assert.equal(context.preamble,'');
});

test('macro redefinitions retain source order and do not affect earlier formulas', () => {
  const first = String.raw`\newcommand{\f}{A}`;
  const second = String.raw`\renewcommand{\f}{B}`;
  const source = `${first} $\\f$ ${second} $\\f$`;
  assert.equal(extractLatexContext(source,source.indexOf('$')).definitions,first);
  assert.equal(extractLatexContext(source,source.lastIndexOf('$')-3).definitions,`${first}\n${second}`);
});

test('local declarations cease to apply after brace and explicit group scopes', () => {
  const source = String.raw`\def\f{A}{\def\f{B}$\f$} \begingroup\def\f{C}$\f$\endgroup $\f$`;
  assert.equal(extractLatexContext(source,source.indexOf('$')).definitions,String.raw`\def\f{A}`+'\n'+String.raw`\def\f{B}`);
  assert.equal(extractLatexContext(source,source.indexOf('$',source.indexOf('begingroup'))).definitions,String.raw`\def\f{A}`+'\n'+String.raw`\def\f{C}`);
  assert.equal(extractLatexContext(source).definitions,String.raw`\def\f{A}`);
});

test('global primitive definitions survive the end of a group', () => {
  const source = String.raw`{\gdef\R{\mathbb{R}}\global\long\def\pair#1#2{(#1,#2)}} $\pair{1}{2}$`;
  assert.equal(extractLatexContext(source).definitionSpans.length,2);
  assert.match(extractLatexContext(source).definitions,/\\global\\long\\def\\pair/);
});

test('definitions local to a completed environment or math group do not leak', () => {
  const source = String.raw`\begin{theorem}\def\inside{X}$\inside$\end{theorem} $\def\mathlocal{Y}\mathlocal$ $x$`;
  assert.equal(extractLatexContext(source).definitions,'');
});

test('xparse commands, environments, operators and delimiter definitions are opaque complete declarations', () => {
  const source = String.raw`\NewDocumentCommand{\vector}{O{2} m}{\begin{pmatrix}#1\\#2\end{pmatrix}}
\NewDocumentEnvironment{stated}{o}{\begin{equation}}{\end{equation}}
\DeclareMathOperator*{\argmax}{arg\,max}
\DeclarePairedDelimiterX{\inner}[2]{\langle}{\rangle}{#1,#2}
\DeclarePairedDelimiterXPP{\normed}[1]{\mathopen{}}{\lVert}{\rVert}{^2}{#1}
$x$`;
  assert.equal(scanLatex(source).complete,true,scanLatex(source).reason);
  assert.equal(extractLatexContext(source).definitionSpans.length,5);
});

test('let with or without equals and conventional theorem/setup declarations are retained', () => {
  const source = String.raw`\let\original\alpha
\let\other = \beta
\newtheorem{axiom}{Axiom}[section]
\newtheorem{fact}[axiom]{Fact}
\theoremstyle{remark}\numberwithin{equation}{section}\setcounter{equation}{4}
$x$`;
  assert.equal(scanLatex(source).complete,true,scanLatex(source).reason);
  const context=extractLatexContext(source);
  assert.equal(context.definitionSpans.length,7);
  assert.match(context.definitions,/\\let\\other = \\beta/);
});

test('unfinished declaration bodies are held raw and never replayed', () => {
  for(const source of [String.raw`\newcommand{\f}[1]{#1`,String.raw`\newenvironment{custom}{\begin{equation}}{`,String.raw`\def\f#1{#1`]) {
    assert.equal(scanLatex(source).complete,false);
    assert.equal(extractLatexContext(source).definitions,'');
  }
});

test('document class tokens inside math do not activate full document handling', () => {
  assert.equal(hasDocumentClass(String.raw`$\documentclass{article}$`),false);
});

test('user package options are forwarded before built-ins without matching dormant declarations', () => {
  const source = String.raw`\usepackage[thicklines]{cancel}
\RequirePackage[fleqn]{amsmath}
% \usepackage[bogus]{amsmath}
\newcommand{\sample}{\usepackage[bogus]{amsmath}}
\verb|\usepackage[bogus]{amsmath}|
$\usepackage[bogus]{amsmath}$
{\usepackage[bogus]{amsmath}}`;
  assert.equal(packageOptionPreamble(source),String.raw`\PassOptionsToPackage{thicklines}{cancel}`+'\n'+String.raw`\PassOptionsToPackage{fleqn}{amsmath}`);
});

test('package option forwarding retains multiline comments and nested braced option values', () => {
  const source = '\\usepackage % between\n [dvipsnames,% real option\n table] % names\n {xcolor}';
  assert.equal(packageOptionPreamble(source),'\\PassOptionsToPackage{dvipsnames,% real option\n table}{xcolor}');
  assert.equal(packageOptionPreamble(String.raw`\usepackage[key={a,b}]{example}`),String.raw`\PassOptionsToPackage{key={a,b}}{example}`);
});

test('full-document package options are forwarded while document class options are not', () => {
  const source=String.raw`\documentclass[twocolumn]{article}\usepackage[fleqn]{amsmath}\begin{document}x\end{document}\usepackage[bogus]{amsmath}`;
  assert.equal(packageOptionPreamble(source),String.raw`\PassOptionsToPackage{fleqn}{amsmath}`);
});

test('PassOptionsToPackage is emitted once per package because its argument is singular', () => {
  const source='\\usepackage[fleqn]{amsmath,% comment\nmathtools}';
  assert.equal(packageOptionPreamble(source),String.raw`\PassOptionsToPackage{fleqn}{amsmath}`+'\n'+String.raw`\PassOptionsToPackage{fleqn}{mathtools}`);
});

test('color boxes select their content argument and permit nested inline mathematics', () => {
  const source=String.raw`$$\colorbox{white}{$x^2$}\qquad\colorbox{yellow}{$y^2$}$$`;
  assert.equal(scanLatex(source).complete,true,scanLatex(source).reason);
  const alternate=String.raw`\[\colorbox[rgb]{1,1,0}{\(x^2\)}\quad\fcolorbox[rgb]{0,0,0}[rgb]{1,1,1}{$y^2$}\]`;
  assert.equal(scanLatex(alternate).complete,true,scanLatex(alternate).reason);
});

test('common text boxes inside display math locate content after width, position and color arguments', () => {
  const commands=[
    String.raw`\makebox[30mm][c]{$x$}`, String.raw`\framebox[30mm][l]{$x$}`,
    String.raw`\parbox[t][20mm][c]{40mm}{$x$}`, String.raw`\raisebox{1pt}[10pt][2pt]{$x$}`,
    String.raw`\rotatebox[origin=c]{15}{$x$}`, String.raw`\resizebox*{30mm}{!}{$x$}`,
    String.raw`\scalebox{1.2}[1]{$x$}`, String.raw`\shortstack[l]{$x$\\$y$}`,
    String.raw`\hbox{$x$}`, String.raw`\fbox{$x$}`, String.raw`\text{Let $x$ be real}`,
  ];
  for(const command of commands) {
    const source='\\['+command+'\\]';
    assert.equal(scanLatex(source).complete,true,`${source}: ${scanLatex(source).reason}`);
  }
  assert.equal(scanLatex(String.raw`$$\colorbox{white}{$x^2}$$`).complete,false);
});
