import test from 'node:test';
import assert from 'node:assert/strict';
import {closedTokenAt,isMathPreviewToken} from '../app/src/main/assets/equation-preview.mjs';
import {analyzeLiveSource} from '../app/src/main/assets/live-source.mjs';
const raw=String.raw;
const at=(source,needle='x',options)=>{const start=source.indexOf(needle);return closedTokenAt(source,{start,end:start},'',undefined,options);};

test('Only complete mathematical tokens qualify for the equation hover',()=>{
  for(const [open,close] of [['$','$'],['$$','$$'],[raw`\(`,raw`\)`],[raw`\[`,raw`\]`]]) {
    const source=open+'x'+close,token=at(source);assert.equal(token?.source,source);assert.equal(isMathPreviewToken(token),true);
  }
  for(const env of 'math displaymath equation equation* align align* alignat alignat* xalignat xxalignat flalign flalign* gather gather* multline multline* eqnarray split aligned alignedat gathered matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases array subequations'.split(' ')) {
    const source=raw`\begin{`+env+'}x'+raw`\end{`+env+'}',token=at(source,'}x');
    assert.ok(token,env);assert.equal(token.env,env);assert.equal(token.renderKey,analyzeLiveSource(source).tokens[0].renderKey);
  }
});

test('Prose, headings, theorem/proof, and formatting do not create an environment hover',()=>{
  for(const source of [raw`\textbf{content}`,raw`\textit{content}`,raw`\section{content}`,raw`\begin{proof}content\end{proof}`,raw`\begin{theorem}content\end{theorem}`,raw`\begin{remark}content\end{remark}`,raw`\begin{figure}content\end{figure}`,raw`\begin{block}{Title}content\end{block}`]) {
    assert.equal(at(source,'content'),null,source);
  }
  assert.equal(at('$x','x'),null);assert.equal(closedTokenAt('$x$',{start:0,end:3}),null);
});

test('Mathematics nested in a prose environment or formatting is previewed as math only',()=>{
  for(const [prefix,suffix] of [
    [raw`\begin{proof}Before `,raw`.\end{proof}`],
    [raw`\begin{theorem}\begin{enumerate}\item `,raw`\end{enumerate}\end{theorem}`],
    [raw`\textbf{Before `,'}'],[raw`\section{The value `,'}'],
  ]) {
    const source=prefix+'$x+1$'+suffix,token=at(source,'x+1');
    assert.equal(token?.source,'$x+1$');assert.equal(token.type,'inline');assert.equal(token.start,prefix.length);assert.equal(token.end,prefix.length+5);assert.equal(token.previewOnly,true);
  }
});

test('Nested math retains active declarations and full-document absolute source offsets',()=>{
  const source=raw`\documentclass{article}
\newcommand{\value}{A}
\begin{document}
\begin{proof}\renewcommand{\value}{B}The value $\value$ is fixed.\end{proof}
\end{document}`;
  const start=source.indexOf('$')+3,token=closedTokenAt(source,{start,end:start},raw`\usepackage{amsmath}`,{widthEm:28});
  assert.equal(token.source,raw`$\value$`);assert.equal(token.start,source.indexOf('$'));
  assert.ok(token.preamble.includes(raw`\renewcommand{\value}{B}`));assert.ok(token.preamble.includes(raw`\usepackage{amsmath}`));assert.equal(token.renderContext.widthEm,28);
});

test('Math-looking text in comments, definitions and verbatim stays opaque',()=>{
  for(const source of [raw`\begin{verbatim}$x$\end{verbatim}`,raw`\begin{minted}{tex}$x$\end{minted}`,raw`\begin{proof}\verb|$x$|\end{proof}`,raw`\begin{proof}\newcommand{\fake}{$x$}\end{proof}`,'% $x$'])assert.equal(at(source),null,source);
});

test('Callout suppression is range-local, including nested math, and does not suppress identical neighboring math',()=>{
  const source='$x$ then $x$',isSuppressed=token=>token.start===0;
  assert.equal(at(source,'x',{isSuppressed}),null);
  const start=source.lastIndexOf('x');assert.equal(closedTokenAt(source,{start,end:start},'',undefined,{isSuppressed}).start,9);
  const prose=raw`\begin{proof}$x$\end{proof}`,inCallout=token=>token.start>=0&&token.end<=prose.length;
  assert.equal(at(prose,'x',{isSuppressed:inCallout}),null);
});
