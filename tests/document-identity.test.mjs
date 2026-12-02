import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDocumentIdentity,documentIdentityPreamble,readDocumentIdentity,stripDocumentIdentityPreamble,noteHeaderTex} from '../app/src/main/assets/document-identity.mjs';
import {documentIdentityContextMatches} from '../app/src/main/assets/document-identity-ui.mjs';
import {makeNoteDocument,makeNavigableNoteDocument,defaultTheoremCounter,layoutSignature} from '../app/src/main/assets/layout.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';

const author=normalizeDocumentIdentity({author:{enabled:true,names:'A & B_1',affiliation:'Research #1',date:'2026',align:'left'},watermark:{enabled:true,text:'Private % copy',opacity:.19}});
test('Author fields escape plain text and metadata round-trips through exported TeX',()=>{
 const source=makeNoteDocument('Content.',{title:'Research',documentIdentity:author});
 assert.deepEqual(readDocumentIdentity(source),author);
 assert.match(source,/A \\& B\\_1/);assert.match(source,/Research \\#1/);assert.match(source,/Private \\% copy/);
 const reimport=makeNoteDocument(source,{title:'Research',documentIdentity:author});
 assert.equal((reimport.match(/DOCUMENT IDENTITY BEGIN/g)||[]).length,1);
 assert.equal((reimport.match(/^\\AxiomaTeXDocumentHeader$/gm)||[]).length,1);
});
test('Disabled author formatting retains the original default title syntax',()=>{
 assert.equal(noteHeaderTex('Original',{}),'\\begin{center}{\\Large\\bfseries Original}\\end{center}');
});
test('Updating generated settings preserves custom macros even inside an edited generated block',()=>{
 const block=documentIdentityPreamble(author,{title:'Title'}),macro=String.raw`\newcommand{\Protected}{KeepMe}`;
 assert.equal(stripDocumentIdentityPreamble(block+'\n'+macro),'\n'+macro);
 const edited=block.replace('% AXIOMATEX DOCUMENT IDENTITY END',macro+'\n% AXIOMATEX DOCUMENT IDENTITY END');
 assert.equal(stripDocumentIdentityPreamble(edited),edited);
 const source='\\documentclass{article}\n'+edited+'\n\\begin{document}Body\\end{document}';
 assert.match(makeNoteDocument(source,{documentIdentity:author}),/\\newcommand\{\\Protected\}\{KeepMe\}/);
});
test('Identity comments hidden in a macro definition are never interpreted as settings',()=>{
 const line=documentIdentityPreamble(author).split('\n')[1];
 assert.equal(readDocumentIdentity('\\documentclass{article}\n\\newcommand{\\example}{\n'+line+'\n}\n\\begin{document}Text\\end{document}'),null);
});
test('Theorem siblings have their counter before user preamble without preempting user definitions',()=>{
 const preamble=String.raw`\newtheorem{custom}[theorem]{Custom}`;
 const source=makeNoteDocument(String.raw`\begin{custom}Works.\end{custom}`,{extraPreamble:preamble});
 assert.ok(source.indexOf('\\newtheorem{theorem}')<source.indexOf(preamble));
 const live=fragmentDocument([{type:'environment',source:String.raw`\begin{custom}Works.\end{custom}`}],preamble);
 assert.ok(live.indexOf('\\newtheorem{theorem}')<live.indexOf(preamble));
 assert.equal(defaultTheoremCounter('\\newtheorem{theorem}{My theorem}\n'+preamble),'');
 assert.equal(defaultTheoremCounter('% '+preamble),'');
});
test('Diagnostic map distinguishes preamble, generated wrapper, and source lines',()=>{
 const source='Text.\n\\usepackage{notapackage}\n\\ProblemCommand\nOther text.';
 const preamble='\\newcommand{\\Title}{Good}\n\\PreambleProblem';
 const result=makeNavigableNoteDocument(source,{extraPreamble:preamble,documentIdentity:author});
 const lines=result.plain.split('\n'),map=result.diagnostics.lines;
 assert.deepEqual(map[lines.findIndex(line=>line==='\\PreambleProblem')+1],{kind:'preamble',line:2});
 assert.deepEqual(map[lines.findIndex(line=>line==='\\ProblemCommand')+1],{kind:'source',line:3});
 assert.deepEqual(map[lines.findIndex(line=>line==='\\usepackage{notapackage}')+1],{kind:'source',line:2});
 assert.equal(map[1],undefined);
});
test('Imported full-document line mapping survives replacing generated metadata',()=>{
 const old=makeNoteDocument('Line one.\n\\ErrorOnTwo',{title:'Title',documentIdentity:author});
 const identity=normalizeDocumentIdentity({...author,author:{...author.author,names:'New Author'}}),result=makeNavigableNoteDocument(old,{title:'Title',documentIdentity:identity});
 const sourceLine=old.split('\n').findIndex(line=>line==='\\ErrorOnTwo')+1;
 const generatedLine=result.plain.split('\n').findIndex(line=>line==='\\ErrorOnTwo')+1;
 assert.deepEqual(result.diagnostics.lines[generatedLine],{kind:'source',line:sourceLine});
});
test('Dialog identity guard rejects switched vaults, changed sources, or conflicting settings',()=>{
 const a={vaultId:'v',noteId:'n',title:'Title',source:'Content',documentIdentity:author};
 assert.ok(documentIdentityContextMatches(a,{...a}));
 for(const change of [{vaultId:'other'},{noteId:'other'},{source:'Changed'},{documentIdentity:{}}])assert.equal(documentIdentityContextMatches(a,{...a,...change}),false);
 assert.notEqual(layoutSignature({...a,source:'Body'}),layoutSignature({...a,source:'Body',documentIdentity:{}}));
});
