import test from 'node:test';
import assert from 'node:assert/strict';
import {liveTextCommandRanges,scanLatex,wikiLinkRanges} from '../app/src/main/assets/core.mjs';
import {analyzeLiveSource,projectLiveSource} from '../app/src/main/assets/live-source.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {closedTokenAt} from '../app/src/main/assets/equation-preview.mjs';
const raw=String.raw;
const commands=source=>analyzeLiveSource(source).tokens.filter(token=>token.type!=='text');
const partition=source=>{const parsed=analyzeLiveSource(source);assert.equal(parsed.tokens.map(token=>token.source).join(''),source);for(const token of parsed.tokens)assert.equal(source.slice(token.start,token.end),token.source);return parsed;};

test('Live reference atoms support forward labels, spaces in keys and absolute UTF-16 source positions',()=>{
  const source=raw`😀 The Laplace transform of Equation \eqref{Bologna wtd} is given by \ref{result} on page \pageref{result}.`;
  const tokens=partition(source).tokens.filter(token=>token.type!=='text');
  assert.deepEqual(tokens.map(token=>token.command),['eqref','ref','pageref']);
  assert.ok(tokens.every(token=>token.type==='format'&&token.complete));
  assert.equal(tokens[0].start,source.indexOf(raw`\eqref`));
  assert.equal(tokens[0].source,raw`\eqref{Bologna wtd}`);
  const tex=fragmentDocument(tokens);assert.ok(tex.includes(raw`\eqref{Bologna wtd}`));assert.ok(!tex.includes(raw`$\eqref`));
});

test('Reference variants and range commands consume only their literal argument contract',()=>{
  const source=raw`\ref*{a} \autoref{a} \nameref*{a} \cref{b,a} \Cref*{a} \crefrange{a}{b} \Cpagerefrange*{a}{b} {untouched}`;
  const tokens=commands(source);assert.equal(tokens.length,7);
  assert.equal(tokens.at(-1).source,raw`\Cpagerefrange*{a}{b}`);
  assert.equal(tokens[2].starred,true);partition(source);
  assert.equal(commands(raw`\eqref*{not-a-valid-amsmath-command}`).length,0);
});

test('Citation prenotes, postnotes, stars and adjacent citations form exact independent atoms',()=>{
  const source=raw`\cite{a}\cite[Section {2}]{b} \citep*[see][pp.~2--3]{a,b} \citet{b} \citeauthor*{a} \citeyearpar{a}`;
  const tokens=commands(source);assert.equal(tokens.length,6);
  assert.equal(tokens[2].source,raw`\citep*[see][pp.~2--3]{a,b}`);
  partition(source);
});

test('Nested references retain their outer formatting/math/environment and never acquire extra math delimiters',()=>{
  const source=raw`\textbf{Read \eqref{a} and $x$} $\ref{a}$ \[\eqref{a}\] \begin{proof}See \autoref{a}.\end{proof}`;
  const tokens=commands(source);assert.deepEqual(tokens.map(token=>token.type),['format','inline','display','environment']);
  assert.deepEqual(liveTextCommandRanges(source).map(token=>token.command),['textbf']);
  partition(source);
});

test('Definitions, comments, verbatim and non-prose arguments never gain stray reference widgets',()=>{
  for(const source of [raw`% \eqref{a}`,raw`\newcommand{\where}{\ref{a}}`,raw`\verb|\ref{a}|`,raw`\begin{verbatim}\eqref{a}\end{verbatim}`,raw`\includegraphics{\ref{a}}`,raw`\custom{\textbf{A} \eqref{a}}`,raw`\footnote{See \ref{a}}`])assert.deepEqual(liveTextCommandRanges(source),[],source);
});

test('Incomplete required or optional arguments remain editable source without partial atoms',()=>{
  for(const source of [raw`\ref{`,raw`\crefrange{a}`,raw`\crefrange{a}{b`,raw`\citep[see][unfinished`,raw`\href{https://example.test}{unfinished`,raw`\textcolor{blue}`,raw`\textbf{unfinished \ref{a}`])assert.deepEqual(liveTextCommandRanges(source),[],source);
});

test('Braced literal URLs protect percent, dollar and wiki-looking contents without losing following source',()=>{
  const source=raw`\url{https://example.test/a%20b?q=$x_1&ref=[[hidden]]} and [[Visible]]; \href{https://example.test/#a%20b}{Read \textbf{more} and $x$}.`;
  assert.equal(scanLatex(source).complete,true);
  const tokens=commands(source);assert.equal(tokens.length,2);
  assert.deepEqual(tokens.map(token=>token.command),['url','href']);
  assert.deepEqual(wikiLinkRanges(source).map(link=>link.target),['Visible']);partition(source);
  const windowsPath=raw`\path{C:\notes\} and [[Visible]]`;assert.equal(scanLatex(windowsPath).complete,true);assert.equal(commands(windowsPath)[0].source,raw`\path{C:\notes\}`);assert.deepEqual(wikiLinkRanges(windowsPath).map(link=>link.target),['Visible']);
});

test('Hyperlinks, color commands, super/subscripts and escaped prose symbols use TeX in text mode',()=>{
  const source=raw`\hyperref[sec:a]{Read \textit{A}} \textcolor[HTML]{123456}{Colored $x$} x\textsuperscript{2} H\textsubscript{2}O \LaTeX{} 50\% \& \$5`;
  const tokens=commands(source);assert.equal(tokens.length,8);
  assert.equal(tokens[1].source,raw`\textcolor[HTML]{123456}{Colored $x$}`);
  assert.equal(tokens[4].source,raw`\LaTeX{}`);partition(source);
});

test('Full document references keep active macro/package context and exact source round trips',()=>{
  const source=raw`\documentclass{article}
\usepackage{hyperref}
\begin{document}
See \nameref{sec:a}.
\section{A}\label{sec:a}
\end{document}`;
  const parsed=partition(source),token=parsed.tokens.find(token=>token.command==='nameref');
  assert.equal(token.start,source.indexOf(raw`\nameref`));assert.ok(token.preamble.includes(raw`\usepackage{hyperref}`));
  const projection=projectLiveSource(source);assert.ok(projection.text.includes(raw`\nameref{sec:a}`));assert.ok(!projection.text.includes(raw`\documentclass`));
});


test('Rendered prose references and citations do not broaden the math-only hover allowlist',()=>{
  for(const source of [raw`\eqref{energy}`,raw`\autoref{energy}`,raw`\citep{author}`,raw`\href{https://example.test}{Read more}`,raw`\textcolor{red}{Text}`])assert.equal(closedTokenAt(source,{start:3,end:3}),null,source);
  const source=raw`\textbf{See \eqref{energy} and $x+1$}`,at=source.indexOf('$')+1;
  assert.equal(closedTokenAt(source,{start:at,end:at}).source,'$x+1$');
});
