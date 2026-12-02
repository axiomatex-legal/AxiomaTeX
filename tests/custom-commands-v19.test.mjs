import test from 'node:test';
import assert from 'node:assert/strict';
import {latexDefinitionDeclarations} from '../app/src/main/assets/core.mjs';
import {commandDefinitions,validateCommandDeclaration,buildCommandDeclaration,
  changeCommandDefinition,commandContextMatches} from '../app/src/main/assets/custom-commands.mjs';

test('user macro and shared-theorem declarations expose exact ordered source spans',()=>{
  const source=String.raw`\newcommand{\E}{\left\langle}
\newcommand{\R}{\right\rangle}
\newcommand{\corr}[1]{\textcolor{red}{#1}}
\newcommand{\dd}{\mathrm{d}}
\newcommand{\eps}{\varepsilon}
\newtheorem{proposition}[theorem]{Proposition}`;
  const declarations=commandDefinitions(source);
  assert.deepEqual(declarations.map(item=>item.label),['\\E','\\R','\\corr','\\dd','\\eps','proposition']);
  for(const item of declarations){assert.equal(item.complete,true);assert.equal(item.location,'source');assert.equal(source.slice(item.start,item.end),item.source);assert.equal(validateCommandDeclaration(item.source),item.source);}
});

test('comments, nested replacements, scopes, math and verbatim are not independent editable definitions',()=>{
  const source=String.raw`% \newcommand{\commented}{0}
\verb|\newcommand{\verb}{0}|
\begin{verbatim}\newcommand{\verbatim}{0}\end{verbatim}
{\newcommand{\grouped}{0}}
\begingroup\newcommand{\local}{0}\endgroup
$\newcommand{\math}{0}$
\begin{proof}\newcommand{\prooflocal}{0}\end{proof}
\newcommand{\outer}{\newcommand{\inner}{value {and nested braces}}}
\newcommand % explanation
{\real}[1]{\textbf{#1}}`;
  assert.deepEqual(commandDefinitions(source).map(item=>item.label),['\\outer','\\real']);
  assert.equal(latexDefinitionDeclarations(source).length,2);
});

test('full documents expose preamble definitions while body-local and post-document setup stays in Source',()=>{
  const source=String.raw`\documentclass{article}
\newcommand{\pre}{A}
\newtheorem{claim}[theorem]{Claim}
\begin{document}
\newcommand{\body}{B}
{\renewcommand{\body}{C}}
\end{document}
\newcommand{\after}{D}`;
  assert.deepEqual(commandDefinitions(source).map(item=>item.label),['\\pre','claim']);
  const withoutClass=source.slice(source.indexOf('\\newcommand'));
  assert.deepEqual(commandDefinitions(withoutClass).map(item=>item.label),['\\pre','claim']);
});

test('preamble-only sources and standalone note-level declarations are discoverable without document wrappers',()=>{
  assert.deepEqual(commandDefinitions('\\documentclass{beamer}\n\\newcommand{\\A}{a}').map(item=>item.label),['\\A']);
  const rows=commandDefinitions('Text\n\\newcommand{\\bodymacro}{x}\nMore text','\\newcommand{\\premacro}{y}\n');
  assert.deepEqual(rows.map(item=>[item.location,item.label]),[['preamble','\\premacro'],['source','\\bodymacro']]);
});

test('supported starred/operators and optional argument defaults remain exact',()=>{
  const values=[String.raw`\newcommand*{\foo}[2][x]{{#1}+{#2}}`,String.raw`\renewcommand\foo[1]{#1}`,String.raw`\providecommand{\foo}{}`,String.raw`\DeclareRobustCommand{\foo}{text}`,String.raw`\DeclareMathOperator*{\esssup}{ess\,sup}`,String.raw`\newtheorem*{observation}{Observation}`,String.raw`\newtheorem{example}{Example}[section]`];
  for(const text of values){assert.equal(validateCommandDeclaration(text),text);assert.equal(commandDefinitions(text).length,1);}
});

test('validation requires one complete supported declaration, allowing only surrounding comments',()=>{
  const good='% context\n\\newcommand{\\A}{value} % retained comment';assert.equal(validateCommandDeclaration(good),good);
  for(const bad of ['',String.raw`\newcommand{\A}{unfinished`,String.raw`\newcommand{\A}{a}\newcommand{\B}{b}`,String.raw`text \newcommand{\A}{a}`,String.raw`\newcommand{\A}{a}\input{arbitrary}`,String.raw`\usepackage{amsmath}`,String.raw`\def\A{x}`,String.raw`{\newcommand{\A}{a}}`,String.raw`\% \newcommand{\A}{a}`])assert.throws(()=>validateCommandDeclaration(bad),/one complete/);
});

test('builders generate correct shared-counter and unnumbered theorem declarations',()=>{
  assert.equal(buildCommandDeclaration({kind:'newtheorem',name:'proposition',title:'Proposition',counter:'theorem'}),'\\newtheorem{proposition}[theorem]{Proposition}');
  assert.equal(buildCommandDeclaration({kind:'newtheorem',name:'remark',title:'Remark',counter:'theorem',numbered:false}),'\\newtheorem*{remark}{Remark}');
  assert.equal(buildCommandDeclaration({kind:'newtheorem',name:'remark',title:'Remark',counter:'ignored invalid value',numbered:false}),'\\newtheorem*{remark}{Remark}');
  assert.throws(()=>buildCommandDeclaration({kind:'newtheorem',name:'x}{bad',title:'Wrong'}),/environment name/);
  assert.throws(()=>buildCommandDeclaration({kind:'newtheorem',name:'ok',title:''}),/printed heading/);
  assert.throws(()=>buildCommandDeclaration({kind:'newtheorem',name:'ok',title:'Okay',counter:'theorem]x'}),/counter name/);
});

test('macro builders preserve nested/math syntax and reject invalid argument references',()=>{
  assert.equal(buildCommandDeclaration({name:'\\corr',arguments:1,replacement:'\\textcolor{red}{#1}'}),'\\newcommand{\\corr}[1]{\\textcolor{red}{#1}}');
  assert.equal(buildCommandDeclaration({name:'maker',replacement:'\\newcommand{\\inner}[1]{##1}'}),'\\newcommand{\\maker}{\\newcommand{\\inner}[1]{##1}}');
  assert.equal(buildCommandDeclaration({kind:'renewcommand',name:'num',replacement:'\\#1'}),'\\renewcommand{\\num}{\\#1}');
  for(const args of [{arguments:0,replacement:'#1'},{arguments:1,replacement:'#2'},{arguments:2,replacement:'#0'},{arguments:2,replacement:'x#'},{arguments:2,replacement:'#x'}])assert.throws(()=>buildCommandDeclaration({name:'bad',...args}),/argument count/);
  assert.throws(()=>buildCommandDeclaration({name:'foo1'}),/made of letters/);
  assert.throws(()=>buildCommandDeclaration({name:'foo',arguments:10}),/zero to nine/);
});

test('generated closing braces are placed after final replacement/title comments',()=>{
  assert.equal(buildCommandDeclaration({name:'foo',replacement:'x % note with #9'}),'\\newcommand{\\foo}{x % note with #9\n}');
  assert.equal(buildCommandDeclaration({name:'foo',replacement:'20\\%'}),'\\newcommand{\\foo}{20\\%}');
  assert.equal(buildCommandDeclaration({kind:'newtheorem',name:'prop',title:'Proposition % note'}),'\\newtheorem{prop}{Proposition % note\n}');
});

test('adding a definition preserves every existing character and Windows line endings',()=>{
  const preamble='\\usepackage{amsmath}\r\n\\newcommand{\\old}{x}\r\n\r\n  % keep this  ';
  const result=changeCommandDefinition({source:'note body',preamble},null,'\\newcommand{\\next}{y}');
  assert.equal(result.source,'note body');assert.equal(result.preamble,preamble+'\r\n\\newcommand{\\next}{y}\r\n');
  assert.equal(changeCommandDefinition({source:'',preamble:''},null,'\\newcommand{\\A}{a}').preamble,'\\newcommand{\\A}{a}\n');
  assert.deepEqual(changeCommandDefinition({source:'body',preamble:'keep\n'},null,null),{source:'body',preamble:'keep\n'});
});

test('edit/delete touch only the captured declaration including UTF-16 offsets and surrounding comments',()=>{
  const source='😀 prefix\n\\newcommand% keep inside\n{\\foo}[1]{{#1}}% keep after\nSuffix';
  const context={source,preamble:'\\newcommand{\\other}{z}\n'};
  const record=commandDefinitions(source,context.preamble).find(item=>item.location==='source');
  const replacement='\\renewcommand{\\foo}[1]{#1+1}';
  const changed=changeCommandDefinition(context,record,replacement);
  assert.equal(changed.source,source.slice(0,record.start)+replacement+source.slice(record.end));assert.equal(changed.preamble,context.preamble);
  const removed=changeCommandDefinition(context,record,null);assert.equal(removed.source,source.slice(0,record.start)+source.slice(record.end));assert.equal(removed.preamble,context.preamble);
});

test('a replacement ending with a comment cannot comment out following source',()=>{
  const source='\\newcommand{\\foo}{x} \\newcommand{\\bar}{y}';
  const record=commandDefinitions(source)[0];
  const changed=changeCommandDefinition({source,preamble:''},record,'\\newcommand{\\foo}{z} % explanation');
  assert.equal(changed.source,'\\newcommand{\\foo}{z} % explanation\n \\newcommand{\\bar}{y}');
  assert.deepEqual(commandDefinitions(changed.source).map(item=>item.label),['\\foo','\\bar']);
});

test('stale or reclassified spans reject editing instead of deleting newly scoped/commented code',()=>{
  const source='\n\\newcommand{\\foo}{x}\n';const record=commandDefinitions(source)[0];
  for(const changed of [source.replace('{x}','{y}'),'prefix'+source,'%'+source.slice(1),'{'+source.slice(1)+'}'])assert.throws(()=>changeCommandDefinition({source:changed,preamble:''},record,null),/definition changed/);
  assert.throws(()=>changeCommandDefinition({source,preamble:''},{...record,start:-1},null),/definition changed/);
  assert.throws(()=>changeCommandDefinition({source,preamble:''},{...record,location:'other'},null),/definition changed/);
});

test('incomplete declarations are visible for repair but cannot remove an unknown source tail',()=>{
  const source='\\newcommand{\\foo}{unfinished\nbody';const [record]=commandDefinitions(source);
  assert.equal(record.complete,false);assert.throws(()=>changeCommandDefinition({source,preamble:''},record,null),/Complete this declaration/);
  assert.equal(changeCommandDefinition({source,preamble:''},record,'\\newcommand{\\foo}{fixed}').source,'\\newcommand{\\foo}{fixed}');
});

test('captured command edits reject changed note, frame, vault, source or preamble',()=>{
  const context={noteId:'note',frameId:'frame',vaultToken:'vault',source:'body',preamble:'setup',mode:'source'};
  assert.equal(commandContextMatches(context,{...context,mode:'live'}),true);
  for(const update of [{noteId:'other'},{frameId:'other'},{vaultToken:'other'},{source:'changed'},{preamble:'changed'},{mode:'pdf'}])assert.equal(commandContextMatches(context,{...context,...update}),false);
  assert.equal(commandContextMatches({},{}),false);
});
