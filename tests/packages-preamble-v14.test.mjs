import test from 'node:test';
import assert from 'node:assert/strict';
import {explicitPackages, parsePackageNames, syncPackageNames, packageDeclarations} from '../app/src/main/assets/package-preamble.mjs';
import {analyzeLiveSource, projectLiveSource, sourceOffsetToLive, liveOffsetToSource, replaceLiveProjectionRange,
  replaceLiveSourceRange} from '../app/src/main/assets/live-source.mjs';

test('Names field accepts names separated by commas, spaces and lines, with stable deduplication',()=>{
  assert.deepEqual(parsePackageNames('amsmath, graphicx\n hyperref amsmath\ttikz-cd'),['amsmath','graphicx','hyperref','tikz-cd']);
  assert.deepEqual(parsePackageNames(['amsmath',' graphicx ','amsmath']),['amsmath','graphicx']);
  assert.deepEqual(parsePackageNames(''),[]);
  assert.deepEqual(parsePackageNames('a'.repeat(100)),['a'.repeat(100)]);
});

test('Names field rejects executable commands, options, paths and non-string entries atomically',()=>{
  for(const input of [String.raw`\usepackage{amsmath}`,'graphicx[demo]','../local','foo/bar','foo\\bar','a\0b','ü','amsmath.sty','a'.repeat(101), ['amsmath',23]])
    assert.throws(()=>parsePackageNames(input),/package names only/);
  assert.throws(()=>parsePackageNames(Array.from({length:201},(_,i)=>'pkg'+i)),/200/);
});

test('Literal declarations synchronize across preamble and full Source with options preserved',()=>{
  const source=String.raw`\documentclass{article}
\usepackage[fleqn]{amsmath}
\begin{document}See $x$.\end{document}`;
  const preamble='\\usepackage{graphicx}\n\\newcommand{\\R}{\\mathbb{R}}\n';
  assert.deepEqual(explicitPackages(source,preamble),['amsmath','graphicx']);
  const synced=syncPackageNames(source,preamble,'amsmath,graphicx,hyperref');
  assert.equal(synced.source,source);
  assert.equal(synced.preamble,preamble+'\\usepackage{hyperref}\n');
  assert.deepEqual(explicitPackages(synced.source,synced.preamble),synced.names);
  assert.deepEqual(syncPackageNames(synced.source,synced.preamble,synced.names),synced);
});

test('Declarations in comments, macros, verbatim, local groups, math and nested environments are ignored',()=>{
  const source=String.raw`% \usepackage{commented}
\newcommand{\sample}{\usepackage{macro}}
\NewDocumentCommand{\demo}{m}{\usepackage{xparse-body}}
\def\primitive#1{\usepackage{primitive-body}}
\verb|\usepackage{inline-verbatim}|
\begin{verbatim}\usepackage{verbatim-body}\end{verbatim}
{\usepackage{grouped}}
\begingroup\usepackage{scoped}\endgroup
$\usepackage{math}$
\begin{proof}\usepackage{nested}\end{proof}
\usepackage{amsmath}`;
  assert.deepEqual(explicitPackages(source),['amsmath']);
  const synced=syncPackageNames(source,'','graphicx');
  assert.equal(synced.source,source.slice(0,source.lastIndexOf('\\usepackage{amsmath}')));
  assert.equal(synced.preamble,'\\usepackage{graphicx}\n');
});

test('Declarations after the end of a full document do not become package requests',()=>{
  const source=String.raw`\documentclass{article}\usepackage{amsmath}\begin{document}Body\end{document}\usepackage{ignored}`;
  assert.deepEqual(explicitPackages(source),['amsmath']);
  assert.match(syncPackageNames(source,'',[]).source,/\\end\{document\}\\usepackage\{ignored\}$/);
});

test('Removing a listed name removes every load in source and extra preamble without touching other notes',()=>{
  const source='\\usepackage{amsmath,graphicx}\nBody\n\\usepackage[demo]{graphicx}';
  const preamble='\\RequirePackage{graphicx,hyperref}\n';
  const result=syncPackageNames(source,preamble,['amsmath','hyperref']);
  assert.equal(result.source,'\\usepackage{amsmath}\nBody\n');
  assert.equal(result.preamble,'\\RequirePackage{hyperref}\n');
  assert.deepEqual(explicitPackages(result.source,result.preamble),['amsmath','hyperref']);
});

test('Removing part of a package list preserves options, comments, spacing and version requirements',()=>{
  const source='\\usepackage % declaration note\n [demo, key={a,b}] { amsmath, % mathematical tools\n graphicx,hyperref } [2023/11/01]';
  const result=syncPackageNames(source,'',['graphicx']);
  assert.equal(result.source,'\\usepackage % declaration note\n [demo, key={a,b}] {  % mathematical tools\n graphicx } [2023/11/01]');
  assert.equal(packageDeclarations(result.source)[0].options,'demo, key={a,b}');
  assert.deepEqual(explicitPackages(result.source),['graphicx']);
});

test('Removing entire declarations retains internal and trailing comments safely',()=>{
  const source='\\usepackage% reason\n[demo% option\n]{graphicx}% trailing comment\nBody';
  const result=syncPackageNames(source,'',[]);
  assert.equal(result.source,'% reason\n% option\n% trailing comment\nBody');
  assert.equal(projectLiveSource(result.source).text,result.source);
});

test('Commented comma and split package spelling do not create extra package requests',()=>{
  const source='\\usepackage{ams% comma, ignored\nmath, % another, ignored\n graphicx}';
  assert.deepEqual(explicitPackages(source),['amsmath','graphicx']);
  const result=syncPackageNames(source,'',['graphicx']);
  assert.deepEqual(explicitPackages(result.source),['graphicx']);
  assert.match(result.source,/% comma, ignored/);
  assert.match(result.source,/% another, ignored/);
});

test('Dynamic or invalid declarations remain exact while literal names can be managed',()=>{
  const source=String.raw`\usepackage{\mypackage,amsmath}
\usepackage{../local}
\usepackage{unfinished`;
  assert.deepEqual(explicitPackages(source),['amsmath']);
  assert.equal(syncPackageNames(source,'',[]).source,String.raw`\usepackage{\mypackage}
\usepackage{../local}
\usepackage{unfinished`);
  assert.equal(syncPackageNames('\\usepackage{}','',[]).source,'\\usepackage{}');
});

test('Empty trailing list entries do not leave an empty usepackage after deletion',()=>{
  assert.equal(syncPackageNames('\\usepackage{amsmath,}','',[]).source,'');
  assert.equal(syncPackageNames('\\usepackage{amsmath,graphicx,}','',['graphicx']).source,'\\usepackage{graphicx}');
});

test('Appending packages preserves Windows preamble line endings and ends a trailing comment',()=>{
  const before='\\newcommand{\\R}{\\mathbb{R}}\r\n% keep this';
  assert.equal(syncPackageNames('',before,'amsmath,graphicx').preamble,before+'\r\n\\usepackage{amsmath}\r\n\\usepackage{graphicx}\r\n');
});

test('Declaration records expose exact argument offsets, including astral Unicode before them',()=>{
  const source='😀 body \\usepackage [demo] % setup\n{graphicx,amsmath}[2023/01/01]';
  const [declaration]=packageDeclarations(source);
  assert.equal(source.slice(declaration.namesStart,declaration.namesEnd),'graphicx,amsmath');
  assert.equal(source.slice(declaration.start,declaration.end),declaration.source);
});

test('Live source tokens hide package-only lines without introducing visible placeholder lines',()=>{
  const source='\\usepackage{amsmath}\r\n\\usepackage{graphicx} % figures\r\nBody $x$.\r\n';
  const result=analyzeLiveSource(source);
  assert.equal(result.complete,true);
  assert.equal(result.tokens.map(token=>token.source).join(''),source);
  assert.equal(result.tokens.filter(token=>!token.hidden).map(token=>token.source).join(''),'Body $x$.\r\n');
  assert.ok(result.tokens.filter(token=>token.hidden).every(token=>token.type==='text'));
  for(const token of result.tokens)assert.equal(token.source,source.slice(token.start,token.end));
});

test('A full document hides preamble and postlude while preserving math source offsets',()=>{
  const source='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n😀 body $x$\n\\end{document}\n% tail';
  const result=analyzeLiveSource(source),projection=projectLiveSource(source);
  assert.equal(projection.text,'\n😀 body $x$\n');
  assert.equal(result.tokens.map(token=>token.source).join(''),source);
  assert.equal(result.tokens.find(token=>token.type==='inline').start,source.indexOf('$x$'));
  assert.equal(liveOffsetToSource(projection,projection.text.indexOf('$x$')),source.indexOf('$x$'));
  assert.equal(sourceOffsetToLive(projection,source.indexOf('$x$')),projection.text.indexOf('$x$'));
});

test('Ctrl+A replacement and cut preserve full-document setup and end markers',()=>{
  const source='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}Old body\\end{document}\n% tail';
  const body=source.indexOf('Old body');
  const replacement=replaceLiveSourceRange(source,{start:0,end:source.length},'New body');
  assert.equal(replacement.source,source.slice(0,body)+'New body'+source.slice(body+8));
  assert.equal(replacement.start,body);assert.equal(replacement.end,body+8);
  const cut=replaceLiveSourceRange(source,{start:0,end:source.length},'');
  assert.equal(cut.source,source.slice(0,body)+source.slice(body+8));
  assert.equal(projectLiveSource(cut.source).text,'');
  assert.equal(replaceLiveSourceRange(cut.source,{start:0,end:cut.source.length},'Typed again').source,
    source.slice(0,body)+'Typed again'+source.slice(body+8));
});

test('Replacing across hidden declarations retains them once and in original order',()=>{
  const source='First\n\\usepackage{amsmath}\nMiddle\n\\usepackage{graphicx}\nLast';
  const result=replaceLiveProjectionRange(projectLiveSource(source),{start:0,end:17},'Replacement');
  assert.equal(result.source,'Replacement\\usepackage{amsmath}\n\\usepackage{graphicx}\n');
  assert.deepEqual(explicitPackages(result.source),['amsmath','graphicx']);
  assert.equal(projectLiveSource(result.source).text,'Replacement');
});

test('Insertion at visible edges remains inside document body with exact absolute positions',()=>{
  const source='\\documentclass{article}\\begin{document}word\\end{document}';
  const projection=projectLiveSource(source),body=source.indexOf('word');
  assert.equal(liveOffsetToSource(projection,0),body);
  assert.equal(liveOffsetToSource(projection,4),body+4);
  assert.equal(replaceLiveSourceRange(source,{start:0,end:0},'A').source,source.slice(0,body)+'Aword'+source.slice(body+4));
  assert.equal(replaceLiveSourceRange(source,{start:source.length,end:source.length},'B').source,source.slice(0,body)+'wordB'+source.slice(body+4));
});

test('All visible offsets round-trip through intervening hidden source, including Unicode',()=>{
  const source='\\usepackage{amsmath}\nα 😀 word\n\\usepackage{graphicx}\nTail';
  const projection=projectLiveSource(source);
  for(let offset=0;offset<=projection.text.length;offset++)assert.equal(sourceOffsetToLive(projection,liveOffsetToSource(projection,offset)),offset);
  const last=projection.text.lastIndexOf('Tail');
  const replaced=replaceLiveProjectionRange(projection,{start:last,end:last+4},'End');
  assert.equal(replaced.source,source.slice(0,source.lastIndexOf('Tail'))+'End');
});
