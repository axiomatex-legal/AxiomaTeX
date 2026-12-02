import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNoteDocument, normalizePDFSettings, validatePDFSettings, layoutSignature} from '../app/src/main/assets/layout.mjs';
import {analyzeLiveSource} from '../app/src/main/assets/live-source.mjs';

test('Live preserves every character of full documents while previewing body math',()=>{
  const source=String.raw`% \begin{document} $not math$
\documentclass{article}
\newcommand{\R}{\mathbb{R}}
\begin{document}
Let $x\in\R$. \[x^2\geq0\]
\end{document}
% end`;
  const result=analyzeLiveSource(source);
  assert.equal(result.complete,true);
  assert.equal(result.tokens.map(t=>t.source).join(''),source);
  for(const t of result.tokens)assert.equal(source.slice(t.start,t.end),t.source);
  const math=result.tokens.filter(t=>t.type!=='text');
  assert.equal(math.length,2);assert.match(math[0].preamble,/newcommand/);assert.doesNotMatch(math[0].preamble,/\\documentclass/);
});

test('Identical equations use different cached images after macro redefinition',()=>{
  const source=String.raw`\newcommand{\v}{x}
$\v$ then \renewcommand{\v}{y} $\v$`;
  const math=analyzeLiveSource(source).tokens.filter(t=>t.type==='inline');
  assert.equal(math.length,2);assert.notEqual(math[0].renderKey,math[1].renderKey);
  assert.doesNotMatch(math[0].preamble,/renewcommand/);assert.match(math[1].preamble,/renewcommand/);
});

test('Old note layout stays A5 while full documents retain source settings',()=>{
  assert.match(makeNoteDocument('Old note.'),/paperwidth=148mm,paperheight=210mm/);
  const source=String.raw`\documentclass[10pt,letterpaper]{article}
\begin{document}Old document.\end{document}`;
  assert.equal(layoutSignature({source}),'source');
  assert.doesNotMatch(makeNoteDocument(source),/geometry|AxiomOriginalNormalSize/);
});

test('PDF layout override is inserted at actual document boundary, outside comments and macros',()=>{
  const source=String.raw`% \begin{document}
\documentclass{article}
\newcommand{\example}{\begin{document}}
\begin{document}Actual body.\end{document}`;
  const pdfSettings={paper:'letter',fontSize:20,orientation:'landscape',margins:{top:10,right:15,bottom:20,left:25}};
  const document=makeNoteDocument(source,{pdfSettings});
  assert.ok(document.indexOf('\\geometry')>document.indexOf('\\newcommand'));
  assert.ok(document.indexOf('\\geometry')<document.indexOf('Actual body'));
  assert.match(document,/paperwidth=279.4mm,paperheight=215.9mm,top=10mm,right=15mm,bottom=20mm,left=25mm/);
  assert.match(document,/\\fontsize\{20pt\}/);
});

test('Note package declarations are hoisted without moving body macro redefinitions',()=>{
  const source=String.raw`\usepackage{physics}
\newcommand{\test}{x}
$\test$ \renewcommand{\test}{y} $\test$`;
  const document=makeNoteDocument(source);
  assert.ok(document.indexOf('\\usepackage{physics}')<document.indexOf('\\begin{document}'));
  assert.ok(document.indexOf('\\renewcommand{\\test}')>document.indexOf('\\begin{document}'));
  assert.equal((document.match(/\\usepackage\{physics\}/g)||[]).length,1);
});

test('Margin validation prevents an empty text region and rejects non-numeric values',()=>{
  const settings=normalizePDFSettings({paper:'a6',margins:{top:80,bottom:80,left:80,right:80}});
  assert.equal(validatePDFSettings(settings),'');assert.equal(settings.margins.top,12);
  assert.match(validatePDFSettings({...settings,margins:{...settings.margins,left:NaN}}),/0 to 80/);
  assert.match(validatePDFSettings({...settings,margins:{...settings.margins,left:50,right:50}}),/less than 30/);
});

test('A commented custom theorem does not suppress the default theorem',()=>{
  const document=makeNoteDocument(String.raw`% \newtheorem{theorem}{Custom}
\begin{theorem}A statement.\end{theorem}`);
  assert.match(document,/\\@ifundefined\{theorem\}/);
});

test('An unfinished full-document header waits without attempting a PDF',()=>{
  const source=String.raw`\documentclass{article}
\usepackage{amsmath}`;
  const result=analyzeLiveSource(source);
  assert.equal(result.complete,false);assert.match(result.reason,/begin/);
  assert.equal(result.tokens.map(t=>t.source).join(''),source);
});
