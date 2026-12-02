import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {changeCommandDefinition,commandDefinitions,buildCommandDeclaration} from '../app/src/main/assets/custom-commands.mjs';
import {defaultTheoremCounter,defaultTheorems,makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {beamerClassDeclaration} from '../app/src/main/assets/beamer-model.mjs';
import {beamerCompileSource} from '../app/src/main/assets/beamer-typesetter.mjs';
import {prepareBackupNotes} from '../app/src/main/assets/vault-backup-v26.mjs';
const raw=String.raw,chain=raw`\newcommand*{\foo}[2][D]{#1+#2}
\newcommand{\bar}{B}
\renewcommand*{\foo}[2][E]{#1-#2}
\providecommand{\foo}[1]{unused}`;
test('a source-level renewal stays immediately after its original declaration and never rewrites unrelated text',()=>{
 const source='😀 before\r\n'+raw`\newcommand*{\foo}[2][D]{#1+#2}`+' % original comment\r\n'+raw`Text $\foo{X}$.`,record=commandDefinitions(source)[0],renew=raw`\renewcommand*{\foo}[2][E]{#1-#2}`,context={source,preamble:'% existing\r\n'};
 const change=changeCommandDefinition(context,null,renew);assert.equal(change.preamble,context.preamble);assert.equal(change.source,source.slice(0,record.end)+'\r\n'+renew+'\r\n'+source.slice(record.end));assert.equal(context.source,source);
});
test('grouped, commented and nested creators are never hoisted or mistaken for the command to renew',()=>{
 const source=raw`% \newcommand{\foo}{comment}
{\newcommand{\foo}{scoped}}
\newcommand{\outer}{\newcommand{\foo}{nested}}`,renew=raw`\renewcommand{\foo}{new}`,change=changeCommandDefinition({source,preamble:''},null,renew);assert.equal(change.source,source);assert.equal(change.preamble,renew+'\n');assert.equal(commandDefinitions(source).length,1);assert.equal(commandDefinitions(source)[0].label,'\\outer');
});
test('source editing preserves explicit invalid new-versus-renew semantics for TeX diagnostics',()=>{
 const source=raw`\newcommand{\foo}{A}`,record=commandDefinitions(source)[0],renew=raw`\renewcommand{\foo}{B}`,change=changeCommandDefinition({source,preamble:''},record,renew);assert.equal(change.source,renew);assert.equal(change.preamble,'');
 assert.equal(buildCommandDeclaration({kind:'renewcommand',name:'epsilon',replacement:'\\varepsilon'}),raw`\renewcommand{\epsilon}{\varepsilon}`);
});
test('built-in sibling counters are prepared before user declarations without overriding user-owned environments',()=>{
 for(const name of ['theorem','lemma','proposition','corollary','claim','definition','example','exercise','remark']){const user='\\newtheorem{custom}['+name+']{Custom}',early=defaultTheoremCounter(user);assert.ok(early.includes('\\@ifundefined{'+name+'}'));const tex=makeNoteDocument('Body',{extraPreamble:user});assert.ok(tex.indexOf('\\@ifundefined{'+name+'}')<tex.indexOf(user));}
 const own=raw`\newtheorem % user
{lemma}{My lemma}
\newtheorem{custom}[lemma]{Custom}`;assert.equal(defaultTheoremCounter(own),'');assert.ok(!defaultTheorems(own).includes('\\@ifundefined{lemma}'));
});
test('comment-separated and starred theorem names suppress generated collisions while preserving escaped percent headings',()=>{
 for(const declaration of [raw`\newtheorem % comment
{remark}{Custom \% remark}`,raw`\newtheorem* % comment
{remark}{Unnumbered}`]){const tex=makeNoteDocument(declaration+'\n\\begin{remark}Body.\\end{remark}');assert.ok(tex.includes(declaration));assert.ok(!defaultTheorems(declaration).includes('\\@ifundefined{remark}'));}
 assert.equal(defaultTheoremCounter('% \\newtheorem{x}[lemma]{X}'),'');
});
test('backup preparation preserves per-note renewal programs without cross-note shared injection',()=>{
 const note={id:'a',title:'Example',kind:'annotation',source:'$\\foo{X}$',preamble:chain,sharedLatexMode:'local',pdfAnnotation:{documentId:'paper',anchorId:'selection'}},[restored]=prepareBackupNotes([note],{preamble:'\\newcommand{\\Unrelated}{U}'});
 assert.equal(restored.preamble,chain);assert.equal(restored.sharedLatexMode,undefined);assert.deepEqual(prepareBackupNotes([restored],{}),[restored]);
 const require=createRequire(import.meta.url),{annotationSnapshot}=require('../desktop/pdf-store.cjs');
 const snapshot=annotationSnapshot({notes:[{id:'paper',title:'Paper',source:'',kind:'pdf',pdfDocument:{}},restored],settings:{preamble:''}},'paper');assert.ok(JSON.stringify(snapshot).includes('renewcommand'));assert.ok(!JSON.stringify(snapshot).includes('Unrelated'));
});

test('numbering renewals initialize app counters while nested/scoped declarations cannot change default ownership',()=>{
 const renewal=String.raw`\renewcommand*{\thetheorem}{T\arabic{theorem}}`,early=defaultTheoremCounter(renewal);assert.ok(early.includes('\\newtheorem{theorem}{Theorem}'));const tex=makeNoteDocument('Body',{extraPreamble:renewal});assert.ok(tex.indexOf('\\newtheorem{theorem}{Theorem}')<tex.indexOf(renewal));
 const nested=String.raw`\newcommand{\later}{\newtheorem{remark}{Later}}
{\newtheorem{lemma}{Local}}
% \renewcommand{\thetheorem}{Fake}`;
 assert.ok(defaultTheorems(nested).includes('\\@ifundefined{remark}'));assert.ok(defaultTheorems(nested).includes('\\@ifundefined{lemma}'));assert.equal(defaultTheoremCounter(nested),'');
});

test('Beamer class spans respect comments, options and macro-body lookalikes',()=>{
 const preamble=String.raw`% \documentclass{commented}
\newcommand{\literal}{\documentclass{nested}}
\documentclass % actual class
[notheorems,aspectratio=169]{beamer}
\makeatletter`,span=beamerClassDeclaration(preamble);assert.equal(span.start,preamble.lastIndexOf('\\documentclass'));assert.equal(preamble.slice(span.start,span.end),'\\documentclass % actual class\n[notheorems,aspectratio=169]{beamer}');
});
test('Beamer prerequisite insertion retains author state/order and exact diagnostic provenance',()=>{
 const source=String.raw`\documentclass[aspectratio=169]{beamer}
% USER PREAMBLE
\makeatletter
\newcommand{\PrivateLabel@name}{Private observation}
\theoremstyle{definition}
\newtheorem{observation}[lemma]{\PrivateLabel@name}
\makeatother
\begin{document}
\begin{frame}{Theorem}
\begin{observation}Text.\end{observation}
\end{frame}
\end{document}`,note={id:'deck',kind:'beamer',title:'Theorem',source},result=beamerCompileSource(note,{mapFrames:false,mapSource:false}),lines=result.plain.split('\n');assert.equal(note.source,source);assert.ok(result.plain.indexOf('\\csname c@lemma')<result.plain.indexOf('% USER PREAMBLE'));assert.ok(result.plain.includes(source.slice(source.indexOf('% USER PREAMBLE'),source.indexOf('\\begin{document}'))));
 const index=lines.findIndex(line=>line.includes('\\newcommand{\\PrivateLabel@name}'));assert.deepEqual(result.diagnosticMap.lines[index+1],{kind:'deck',line:4});const generated=lines.findIndex(line=>line.includes('\\csname c@lemma'));assert.equal(result.diagnosticMap.lines[generated+1],null);
 const own=source.replace('aspectratio=169','notheorems,aspectratio=169').replace('\\theoremstyle{definition}','\\theoremstyle{definition}\n\\newtheorem{lemma}{Chosen lemma}'),owned=beamerCompileSource({...note,source:own},{mapFrames:false,mapSource:false});assert.ok(!owned.plain.includes('\\csname c@lemma'));assert.ok(owned.plain.includes('\\newtheorem{lemma}{Chosen lemma}'));assert.ok(owned.plain.includes('notheorems'));
});
