import test from 'node:test';import assert from 'node:assert/strict';
import {inspectNotation,analyzeNotationMerge,planNotationMerge,renameNotationTokens} from '../app/src/main/assets/notation-checks.mjs';
const tex=String.raw;
test('conflicting command definitions require an explicit choice with exact locations',()=>{
 const analysis=analyzeNotationMerge({incomingSource:tex`$\R$`,incomingPreamble:tex`% header
\newcommand{\R}{\right\rangle}`,targetPreamble:tex`\newcommand{\R}{\mathbb{R}}`});
 assert.equal(analysis.conflicts.length,1);assert.equal(analysis.conflicts[0].line,2);assert.equal(analysis.conflicts[0].existing.line,1);assert.equal(planNotationMerge({incomingSource:tex`$\R$`,incomingPreamble:tex`\newcommand{\R}{\right\rangle}`,targetPreamble:tex`\newcommand{\R}{\mathbb{R}}`}).ok,false);
});
test('renaming exact uses leaves comments, verbatim, similar commands and source intact',()=>{
 const source=tex`$\R \RR$ % \R
\verb|\R| \begin{verbatim}
\R
\end{verbatim}
{\R} \label{R}`;
 assert.equal(renameNotationTokens(source,{'command:R':'MeanClose'}),tex`$\MeanClose \RR$ % \R
\verb|\R| \begin{verbatim}
\R
\end{verbatim}
{\MeanClose} \label{R}`);
});
test('selected definitions import dependency closure only and preserve definition comments',()=>{
 const input={incomingSource:tex`$\mean{x}$`,incomingPreamble:tex`\newcommand{\unused}{Not needed}
\newcommand{\close}{\rangle}
\newcommand % keep this
{\mean}[1]{\langle #1\close}`,targetPreamble:tex`\newcommand{\close}{\right]}`,choices:{'command:close':{action:'rename',name:'MeanClose'}}};
 const plan=planNotationMerge(input);assert.equal(plan.ok,true);assert.match(plan.preamble,/newcommand % keep this/);assert.match(plan.preamble,/\{\\mean\}\[1\]\{\\langle #1\\MeanClose\}/);assert.doesNotMatch(plan.preamble,/unused/);assert.equal(input.incomingSource,tex`$\mean{x}$`);
});
test('optional arguments and argument-count mismatches cannot be silently reused',()=>{
 const plan=planNotationMerge({incomingSource:tex`\foo[red]{x}`,incomingPreamble:tex`\newcommand{\foo}[2][blue]{#1 #2}`,targetPreamble:tex`\newcommand{\foo}[1]{#1}`,choices:{'command:foo':{action:'reuse'}}});assert.equal(plan.ok,false);assert.match(plan.errors.join(' '),/argument/);
});
test('theorem renaming carries begin/end and shared counter dependencies',()=>{
 const plan=planNotationMerge({incomingSource:tex`\begin{prop}A\end{prop}`,incomingPreamble:tex`\newtheorem{theorem}{Theorem}
\theoremstyle{remark}
\newtheorem{prop}[theorem]{Proposition}`,targetPreamble:tex`\newtheorem{theorem}{Result}`,choices:{'environment:theorem':{action:'rename',name:'importedtheorem'}}});
 assert.equal(plan.ok,true);assert.match(plan.preamble,/newtheorem\{prop\}\[importedtheorem\]/);assert.match(plan.preamble,/theoremstyle\{remark\}/);assert.equal(plan.source,tex`\begin{prop}A\end{prop}`);
 assert.equal(renameNotationTokens(tex`\begin{prop}A\end{prop} % \begin{prop}`,{'environment:prop':'newprop'}),tex`\begin{newprop}A\end{newprop} % \begin{prop}`);
});
test('nested/local definitions and expansion-dependent definitions are blocked',()=>{
 for(const source of [tex`{\newcommand{\R}{x}\R}`,tex`\begingroup \R\endgroup`,tex`\csname R\endcsname`])assert.equal(planNotationMerge({incomingSource:source,incomingPreamble:tex`\newcommand{\R}{x}`}).ok,false,source);
 for(const preamble of [tex`\def\R{x}`,tex`\newcommand{\R}{\csname foo\endcsname}`,tex`\newcommand{\R}{x}\renewcommand{\R}{y}`])assert.equal(planNotationMerge({incomingSource:tex`$\R$`,incomingPreamble:preamble}).ok,false,preamble);
});
test('document class and layout stay with each document; package conflicts require choice',()=>{
 const incoming=tex`\documentclass{article}
\usepackage[a4paper]{geometry}
\usepackage[dvipsnames]{xcolor}
\newcommand{\E}{e}
\begin{document}$\E$\end{document}`;
 const plan=planNotationMerge({incomingSource:incoming,targetPreamble:tex`\usepackage{xcolor}`,choices:{'package:xcolor':{action:'reuse'}}});assert.equal(plan.ok,true);assert.equal(plan.source,tex`$\E$`);assert.doesNotMatch(plan.preamble,/geometry|documentclass/);assert.match(plan.warnings.join(' '),/geometry/);
});
test('body-level declarations are moved once without changing the source note',()=>{
 const original=tex`\newcommand{\E}{e}
$\E$`;
 const plan=planNotationMerge({incomingSource:original});assert.equal(plan.ok,true);assert.match(plan.preamble,/newcommand/);assert.doesNotMatch(plan.source,/newcommand/);assert.ok(plan.source.includes(tex`$\E$`));assert.ok(original.includes('newcommand'));
});
test('Beamer built-in theorem environments are resolved before compilation',()=>{
 const a=analyzeNotationMerge({incomingSource:tex`\begin{theorem}A\end{theorem}`,incomingPreamble:tex`\newtheorem{theorem}{Result}`,targetBeamer:true});assert.equal(a.conflicts.length,1);assert.equal(a.conflicts[0].existing.builtin,true);
 const p=planNotationMerge({incomingSource:tex`\begin{theorem}A\end{theorem}`,incomingPreamble:tex`\newtheorem{theorem}{Result}`,targetBeamer:true,choices:{'environment:theorem':{action:'rename',name:'incomingtheorem'}}});assert.equal(p.ok,true);assert.equal(p.source,tex`\begin{incomingtheorem}A\end{incomingtheorem}`);
});
test('apparently equal wrappers are conflicted when their referenced definitions differ',()=>{
 const incomingPreamble=tex`\newcommand{\R}{\rangle}\newcommand{\mean}[1]{#1\R}`,targetPreamble=tex`\newcommand{\R}{\mathbb{R}}\newcommand{\mean}[1]{#1\R}`;
 const a=analyzeNotationMerge({incomingSource:tex`\mean{x}`,incomingPreamble,targetPreamble});assert.deepEqual(a.conflicts.map(x=>x.name),['R','mean']);
 const p=planNotationMerge({incomingSource:tex`\mean{x}`,incomingPreamble,targetPreamble,choices:{'command:R':{action:'rename',name:'MeanClose'},'command:mean':{action:'rename',name:'incomingMean'}}});assert.equal(p.ok,true);assert.equal(p.source,tex`\incomingMean{x}`);assert.match(p.preamble,/incomingMean\}\[1\]\{#1\\MeanClose\}/);
});
test('safe operators preserve star behavior and fresh-name imports preserve macro arity',()=>{
 const p=planNotationMerge({incomingSource:tex`$\argmax_x f(x)+\foo{y}$`,incomingPreamble:tex`\DeclareMathOperator*{\argmax}{arg\,max}\renewcommand{\foo}[1]{#1^2}`});assert.equal(p.ok,true);assert.match(p.preamble,/DeclareMathOperator\*\{\\argmax\}/);assert.match(p.preamble,/newcommand\{\\foo\}\[1\]/);
});
test('names must not collide with incoming or target declarations',()=>{
 const p=planNotationMerge({incomingSource:tex`\R`,incomingPreamble:tex`\newcommand{\R}{x}\newcommand{\Taken}{y}`,targetPreamble:tex`\newcommand{\R}{z}`,choices:{'command:R':{action:'rename',name:'Taken'}}});assert.equal(p.ok,false);assert.match(p.errors.join(' '),/already declared/);
});
test('linked updates reuse an existing renamed definition only when the transformed signature matches',()=>{
 const input={incomingSource:tex`\mean{x}`,incomingPreamble:tex`\newcommand{\R}{\rangle}\newcommand{\mean}[1]{#1\R}`,targetPreamble:tex`\newcommand{\R}{\mathbb{R}}\newcommand{\ImportedR}{\rangle}\newcommand{\ImportedMean}[1]{#1\ImportedR}`,choices:{'command:R':{action:'rename',name:'ImportedR'},'command:mean':{action:'rename',name:'ImportedMean'}}};
 const p=planNotationMerge(input);assert.equal(p.ok,true);assert.equal(p.source,tex`\ImportedMean{x}`);assert.deepEqual(p.additions,[]);assert.equal(p.preamble,input.targetPreamble);
 const changed=planNotationMerge({...input,incomingPreamble:input.incomingPreamble.replace('rangle','rbrace')});assert.equal(changed.ok,false);assert.match(changed.errors.join(' '),/different definition/);
});
test('theorem style inherited from an incoming preamble is carried into imported body definitions, and target style is restored',()=>{
 const p=planNotationMerge({incomingSource:tex`\newtheorem{observation}{Observation}
\begin{observation}A\end{observation}`,incomingPreamble:tex`\theoremstyle{remark}`,targetPreamble:tex`\theoremstyle{definition}`});assert.equal(p.ok,true);assert.match(p.preamble,/theoremstyle\{remark\}[\s\S]*newtheorem\{observation\}/);assert.match(p.preamble,/theoremstyle\{definition\}\s*$/);
});
test('inline listings, saved verbatim, URLs, labels and filenames remain literal while visible link text is renamed',()=>{
 const source=tex`\lstinline{\R} \mintinline{latex}{\R} \url{https://example.test/\R} \href{https://example.test/\R}{Visible $\R$}
\label{eq:\R} \includegraphics[width=\R]{images/\R.png}
\begin{SaveVerbatim}{example}
\R
\end{SaveVerbatim}
$\R$`;
 const output=renameNotationTokens(source,{'command:R':'NewR'});assert.ok(output.includes(tex`\lstinline{\R}`));assert.ok(output.includes(tex`\mintinline{latex}{\R}`));assert.ok(output.includes(tex`\url{https://example.test/\R}`));assert.ok(output.includes(tex`\href{https://example.test/\R}{Visible $\NewR$}`));assert.ok(output.includes(tex`\label{eq:\R}`));assert.ok(output.includes(tex`\includegraphics[width=\NewR]{images/\R.png}`));assert.ok(output.includes('\n\\R\n\\end{SaveVerbatim}'));assert.ok(output.endsWith(tex`$\NewR$`));
});
test('environment opening and closing commands share the command namespace and cannot be accidentally overwritten',()=>{
 const input={incomingSource:tex`\begin{claimx}A\end{claimx}`,incomingPreamble:tex`\newtheorem{claimx}{Claim}`,targetPreamble:tex`\newcommand{\endclaimx}{Existing}`};const a=analyzeNotationMerge(input);assert.equal(a.conflicts.length,1);assert.equal(a.conflicts[0].existing.name,'endclaimx');assert.equal(planNotationMerge({...input,choices:{'environment:claimx':{action:'reuse'}}}).ok,false);assert.equal(planNotationMerge({...input,choices:{'environment:claimx':{action:'rename',name:'incomingclaim'}}}).ok,true);
 const p=planNotationMerge({...input,targetPreamble:tex`\newcommand{\endtargetclaim}{Existing}`,choices:{'environment:claimx':{action:'rename',name:'targetclaim'}}});assert.equal(p.ok,false);assert.match(p.errors.join(' '),/already declared/);
});
