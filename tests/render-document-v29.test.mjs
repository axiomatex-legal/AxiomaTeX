import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRenderDocument,makeNavigableRenderDocument,RENDER_TEMPLATE} from '../app/src/main/assets/render-document.mjs';
import {renderWikiLinksToLatex} from '../app/src/main/assets/core.mjs';
import {NAVIGATION_PREAMBLE} from '../app/src/main/assets/pdf-navigation.mjs';

const raw=String.raw;
const complete=[
  raw`\documentclass[11pt,twoside]{article}`,
  '% Preserve author spacing, comments, CRLF, and arbitrary definitions.',
  raw`\usepackage[margin=27mm]{geometry}`,
  raw`\newcommand{\AuthorCommand}[1]{\textbf{#1}}`,
  raw`\title{The author's complete document}`,
  raw`\begin{document}`,
  raw`\maketitle`,
  raw`A sentence with \AuthorCommand{local notation} and $x^2$.`,
  raw`\end{document}`,
  '% Exact trailing material.',
  ''
].join('\r\n');

test('Render owns the complete document without class, layout, fonts, shared or identity overrides',()=>{
  const options={title:'Do not insert this title',preamble:raw`\newcommand{\Shared}{BAD}`,sharedLatex:{version:1,entries:[{source:raw`\newcommand{\Shared}{BAD}`} ]},
    pdfSettings:{paper:'a5',fontSize:20,margins:{top:10,right:10,bottom:10,left:10}},pdfAppearance:{family:'times'},documentIdentity:{enabled:true,author:'INJECTED'}};
  assert.equal(makeRenderDocument(complete,options),complete);
  assert.equal(makeRenderDocument(complete),complete);
  assert.equal(makeRenderDocument(RENDER_TEMPLATE),RENDER_TEMPLATE);
});

test('Deliberate wiki projection is the only change to otherwise exact raw source',()=>{
  const source=complete.replace('A sentence',raw`[[Linked note|Readable label]] A sentence`);
  assert.equal(makeRenderDocument(source),renderWikiLinksToLatex(source));
  assert.notEqual(makeRenderDocument(source),source);
  assert.ok(makeRenderDocument(source).includes(raw`\newcommand{\AuthorCommand}[1]{\textbf{#1}}`));
});

test('Empty, bare and unfinished source are never wrapped or repaired into another document',()=>{
  for(const source of ['', 'Bare prose $x$', raw`\documentclass{article}`,raw`\documentclass{article}`+'\n'+raw`\begin{document}`+'\nUnfinished',raw`\begin{document}A fragment`,raw`\documentclass{article}`+'\n'+raw`\begin{docum`]) {
    assert.equal(makeRenderDocument(source),source);
    assert.equal(makeNavigableRenderDocument(source).plain,source);
    assert.equal((makeRenderDocument(source).match(/\\documentclass/g)||[]).length,(source.match(/\\documentclass/g)||[]).length);
  }
});

test('False document openings inside comments and macro replacements do not authorize dependency insertion or navigation',()=>{
  const fake=raw`\begin{document}This is an example.\end{document}`;
  for(const source of [
    '% '+fake+'\nBare source',
    raw`\newcommand{\Example}{${fake}}`+'\nBare source',
    raw`\documentclass{article}`+'\n% '+fake,
    raw`\documentclass{article}`+'\n'+raw`\newcommand{\Example}{${fake}}`
  ]) {
    const options={extraPreamble:raw`\usepackage{graphicx}`},built=makeNavigableRenderDocument(source,options);
    assert.equal(makeRenderDocument(source,options),source);
    assert.equal(built.plain,source);assert.equal(built.tex,source);assert.equal(built.sourceMap,null);
  }
});

test('Explicit embed-only dependencies are inserted at the real preamble boundary without replacing authored context',()=>{
  const prefix=raw`\documentclass{article}`+'\n% '+raw`\begin{document}`+'\n'+raw`\newcommand{\Example}{\begin{document}false\end{document}}`+'\n';
  const body=raw`\begin{document}`+'\nCurrent content.\n'+raw`\end{document}`+'\n';
  const dependencies=raw`\usepackage{graphicx}`+'\n'+raw`\newcommand{\EmbeddedOnly}{yes}`;
  const diagnostics={},source=prefix+body;
  assert.equal(makeRenderDocument(source),source);
  assert.equal(makeRenderDocument(source,{extraPreamble:' \n\t'}),source);
  assert.equal(makeRenderDocument(source,{extraPreamble:dependencies,diagnostics}),prefix+'\n'+dependencies+'\n'+body);
  assert.equal(diagnostics.source,source);assert.equal(diagnostics.preamble,dependencies);
  assert.equal(makeRenderDocument('Bare source',{extraPreamble:dependencies}),'Bare source');
});

test('Navigation retains its plain document authority and exact UTF-16 source entries',()=>{
  const source=raw`\documentclass{article}`+'\n'+raw`\begin{document}`+'\n😀 Unicode before repeated repeated $x$.\n'+raw`\end{document}`+'\n';
  const result=makeNavigableRenderDocument(source);
  assert.equal(result.plain,makeRenderDocument(source));assert.equal(result.sourceMap.source,source);
  assert.notEqual(result.tex,result.plain);assert.ok(result.tex.includes(NAVIGATION_PREAMBLE));
  const matches=result.sourceMap.entries.filter(entry=>entry.expected==='repeated');assert.equal(matches.length,2);
  assert.deepEqual(matches.map(entry=>entry.start),[source.indexOf('repeated'),source.lastIndexOf('repeated')]);
  for(const entry of matches)assert.equal(source.slice(entry.start,entry.end),'repeated');
  assert.ok(result.sourceMap.entries.every(entry=>entry.start>=source.indexOf('😀')));
  const unicode=result.sourceMap.entries.find(entry=>entry.expected==='Unicode');assert.equal(unicode.start,source.indexOf('😀')+3);
  assert.equal(result.diagnostics.source,source);
});

test('Unsafe or unavailable navigation keeps an identical valid plain path without instrumentation',()=>{
  for(const declaration of [raw`\catcode64=11`,raw`\catcode 64=11`,raw`\ExplSyntaxOn`]) {
    const source=raw`\documentclass{article}`+'\n'+declaration+'\n'+raw`\begin{document}Plain text.\end{document}`;
    const result=makeNavigableRenderDocument(source);
    assert.equal(result.tex,source);assert.equal(result.plain,source);assert.equal(result.sourceMap,null);
  }
  for(const command of [raw`\catcodeOther`,raw`\ExplSyntaxOnwards`]) {
    const source=raw`\documentclass{article}`+'\n'+raw`\begin{document}`+command+' Plain text.'+raw`\end{document}`;
    assert.ok(makeNavigableRenderDocument(source).sourceMap,'A longer control word is not the unsafe primitive');
  }
  const empty=raw`\documentclass{article}\begin{document}\end{document}`;
  assert.equal(makeNavigableRenderDocument(empty).sourceMap,null);
});

test('Navigation opaque ranges and explicit dependencies do not create entries in generated or excluded content',()=>{
  const source=raw`\documentclass{article}`+'\n'+raw`\begin{document}`+'\nVisible protected visible.\n'+raw`\end{document}`;
  const start=source.indexOf('protected'),dependencies=raw`\newcommand{\EmbeddedOnly}{yes}`;
  const result=makeNavigableRenderDocument(source,{extraPreamble:dependencies,navigationOpaqueRanges:[{start,end:start+'protected'.length}]});
  assert.equal(result.plain,makeRenderDocument(source,{extraPreamble:dependencies}));
  assert.ok(result.sourceMap.entries.length>0);
  assert.equal(result.sourceMap.entries.some(entry=>entry.start<start+9&&entry.end>start),false);
  assert.equal(result.sourceMap.entries.some(entry=>entry.expected==='yes'),false);
  assert.equal(result.tex.split(dependencies).length,2);
});

test('Diagnostics map LF and CRLF compiler lines back to unchanged source after dependency insertion',()=>{
  for(const ending of ['\n','\r\n']) {
    const source=[raw`\documentclass{article}`,'% 😀 preamble comment',raw`\begin{document}`,'😀 Unicode line',raw`\UnknownOriginalCommand`,raw`\end{document}`,''].join(ending);
    const dependencies=[raw`\usepackage{graphicx}`,raw`\UnknownDependencyCommand`].join('\n');
    const result=makeNavigableRenderDocument(source,{extraPreamble:dependencies}),lines=result.plain.split('\n');
    const originalLine=lines.findIndex(line=>line.includes(raw`\UnknownOriginalCommand`))+1;
    const dependencyLine=lines.findIndex(line=>line.includes(raw`\UnknownDependencyCommand`))+1;
    assert.deepEqual(result.diagnostics.lines[originalLine],{kind:'source',line:5});
    assert.deepEqual(result.diagnostics.lines[dependencyLine],{kind:'preamble',line:2});
    assert.equal(result.diagnostics.generatedLines,lines.length);
    assert.equal(result.diagnostics.source,source);
  }
});

test('Traditional Beamer Render navigation keeps full-source offsets without rewriting author frames',()=>{
  const source=[raw`\documentclass{beamer}`,raw`\newcommand{\LocalSlide}{A local slide}`,raw`\begin{document}`,raw`\begin{frame}[plain]{Author frame title}`,raw`First repeat. Second repeat.`,raw`\end{frame}`,raw`\begin{frame}<2->{Second title}`,raw`Third repeat.`,raw`\end{frame}`,raw`\end{document}`].join('\n');
  const result=makeNavigableRenderDocument(source),matches=result.sourceMap?.entries.filter(entry=>entry.expected==='repeat.')||[];
  assert.equal(result.plain,source);assert.equal(result.sourceMap?.source,source);assert.equal(matches.length,3);
  assert.deepEqual(matches.map(entry=>entry.start),[...source.matchAll(/repeat\./g)].map(match=>match.index));
  for(const header of [raw`\begin{frame}[plain]{Author frame title}`,raw`\begin{frame}<2->{Second title}`])assert.ok(result.tex.includes(header));
  for(const entry of matches){assert.equal(source.slice(entry.start,entry.end),entry.expected);assert.equal(entry.frameId,undefined);}
  const start=source.indexOf('Second repeat'),opaque=makeNavigableRenderDocument(source,{navigationOpaqueRanges:[{start,end:start+'Second repeat.'.length}]});
  assert.equal(opaque.sourceMap.entries.some(entry=>entry.start>=start&&entry.end<=start+'Second repeat.'.length),false);
  const unsafe=source.replace(raw`\begin{document}`,raw`\catcode64=11`+'\n'+raw`\begin{document}`);
  assert.equal(makeNavigableRenderDocument(unsafe).sourceMap,null);assert.equal(makeNavigableRenderDocument(unsafe).tex,unsafe);
});
