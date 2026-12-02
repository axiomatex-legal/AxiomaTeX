import test from 'node:test';
import assert from 'node:assert/strict';
import {liveTextCommandRanges,scanLatex} from '../app/src/main/assets/core.mjs';
import {analyzeLiveSource,projectLiveSource,liveRenderContext} from '../app/src/main/assets/live-source.mjs';
import {fragmentDocument,fragmentMetrics} from '../app/src/main/assets/typesetter.mjs';
import {closedTokenAt} from '../app/src/main/assets/equation-preview.mjs';
const raw=String.raw;
const visible=source=>analyzeLiveSource(source).tokens.filter(token=>token.type!=='text');

test('Standalone formatting owns nested math and nested text formatting without changing source',()=>{
  const source=raw`Before \textbf{bold \textit{italic} and $x+1$} after \textit{plain}.`;
  const parsed=analyzeLiveSource(source),atoms=parsed.tokens.filter(token=>token.type!=='text');
  assert.equal(parsed.complete,true);assert.equal(atoms.length,2);assert.deepEqual(atoms.map(token=>token.type),['format','format']);
  assert.equal(atoms[0].source,raw`\textbf{bold \textit{italic} and $x+1$}`);
  assert.equal(parsed.tokens.map(token=>token.source).join(''),source);assert.equal(projectLiveSource(source).text,source);
  for(const token of parsed.tokens)assert.equal(source.slice(token.start,token.end),token.source);
});

test('Math and environments retain sole ownership of enclosed formatting commands',()=>{
  const source=raw`$\textbf{first}$ \[\textit{second}\] $$\textbf{third}$$ \begin{proof}\textit{fourth} $x$\end{proof}`;
  assert.deepEqual(visible(source).map(token=>token.type),['inline','display','display','environment']);
  assert.deepEqual(liveTextCommandRanges(source),[]);
  assert.equal(fragmentDocument(visible(source)).includes(raw`$\textbf{first}$`),true);
});

test('Standard headings preserve starred, optional, nested, and Unicode source spans',()=>{
  const source=raw`𝛾 \section[Short]{A \textbf{heading} with $x^2$}
\subsection*{Details} \subsubsection{More} \paragraph{Local} \chapter{Imported}`;
  const tokens=visible(source);assert.equal(tokens.length,5);assert.ok(tokens.every(token=>token.type==='heading'));
  assert.equal(tokens[0].source,raw`\section[Short]{A \textbf{heading} with $x^2$}`);
  const latex=fragmentDocument(tokens);assert.match(latex,/\\section\*\{A \\textbf\{heading\} with \$x\^2\$\}/);
  assert.ok(!latex.includes('[Short]'));assert.equal(analyzeLiveSource(source).tokens.map(token=>token.source).join(''),source);
});

test('Comments, declarations, verbatim, incomplete groups, and invalid section environments stay literal',()=>{
  for(const source of [raw`% \textbf{comment}`,raw`\newcommand{\b}{\textbf{replacement}}`,raw`\verb|\textit{literal}|`,raw`\textbf{unfinished`,raw`\begin{verbatim}\textbf{literal}\end{verbatim}`])
    assert.equal(liveTextCommandRanges(source).length,0,source);
  const invalid=raw`\begin{section}[Title]content\end{section}`;
  assert.equal(visible(invalid)[0].type,'environment');assert.equal(visible(invalid)[0].source,invalid);
});

test('Full-document formatting retains absolute positions while only nested math receives a hover',()=>{
  const source=raw`\documentclass{article}
\newcommand{\Name}{Ada}
\begin{document}
\textbf{\Name: $x$}
\section{A title}
\end{document}`;
  const context=liveRenderContext({widthEm:21,lineHeight:1.65}),parsed=analyzeLiveSource(source,'',context);
  const token=parsed.tokens.find(token=>token.type==='format');assert.equal(token.start,source.indexOf(raw`\textbf`));
  assert.ok(token.preamble.includes(raw`\newcommand{\Name}{Ada}`));
  assert.equal(closedTokenAt(source,{start:token.start+10,end:token.start+10},'',context),null);
  const mathAt=source.indexOf('$x$')+1,hover=closedTokenAt(source,{start:mathAt,end:mathAt},'',context);
  assert.equal(hover.source,'$x$');assert.equal(hover.start,mathAt-1);assert.ok(hover.preamble.includes(String.raw`\newcommand{\Name}{Ada}`));
  assert.equal(parsed.tokens.map(token=>token.source).join(''),source);
});

test('Layout cache keys change for reading width and leading without affecting source or default scan',()=>{
  const source=raw`\begin{proof}Plain words and $x$.\end{proof}`;
  const wide=analyzeLiveSource(source,'',{widthEm:30,lineHeight:1.65}).tokens[0];
  const narrow=analyzeLiveSource(source,'',{widthEm:15,lineHeight:1.65}).tokens[0];
  const spaced=analyzeLiveSource(source,'',{widthEm:15,lineHeight:1.8}).tokens[0];
  assert.notEqual(wide.renderKey,narrow.renderKey);assert.notEqual(narrow.renderKey,spaced.renderKey);
  assert.equal(wide.renderBaseKey,narrow.renderBaseKey);assert.equal(wide.source,narrow.source);
  assert.equal(analyzeLiveSource('$x$','',{widthEm:30}).tokens[0].renderKey,analyzeLiveSource('$x$','',{widthEm:10}).tokens[0].renderKey);
  assert.deepEqual(scanLatex(raw`\textbf{literal parser unchanged}`).tokens.map(token=>token.type),['text']);
});

test('Fragment layout uses caller width, does not force a minimum 350pt, and preserves requested formatting',()=>{
  const tokens=analyzeLiveSource(raw`\textbf{formatted prose}`,'',{widthEm:15,lineHeight:1.65}).tokens;
  const latex=fragmentDocument(tokens,'',[],{wrapped:[true]});
  assert.match(latex,/\\hsize=175\.75pt\\linewidth=175\.75pt\\textwidth=175\.75pt/);
  assert.match(latex,/\\linespread\{1\.365517\}/);assert.ok(latex.includes(raw`\textbf{formatted prose}`));
  assert.ok(!latex.includes(raw`$\textbf`));
  assert.deepEqual(fragmentMetrics('AXIOM-SIZE-0: 180.0pt:40.7pt:3.2pt\nAXIOM-SIZE-1:12pt:8pt:0pt',2),[
    {width:180,height:40.7,depth:3.2},{width:12,height:8,depth:0},
  ]);
});
