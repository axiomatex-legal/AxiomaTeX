/** Actual offline pdfTeX checks for Beamer embeds. No OS/browser claims. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {manageBeamerDeck,parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck} from '../app/src/main/assets/beamer-typesetter.mjs';
import {prepareEmbeddedDocument} from '../app/src/main/assets/embed-integration.mjs';
import {PDFDocument} from '../app/src/main/assets/vendor/pdf-lib.mjs';

class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let network=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){network++;throw Error('External network disabled');}return new Response(await fs.readFile(fileURLToPath(url)));};
const root=fileURLToPath(new URL('../',import.meta.url)),output=path.join(root,'tests/v28-beamer-embeds');await fs.mkdir(output,{recursive:true});
const engine=new AxiomTeXEngine({timeoutMs:90000}),renderer={document:(source,options)=>engine.compile(typeof source==='string'?source:source.plain,{...options,passes:2})},checks=[];
const deckFor=body=>({id:'deck',title:'Embedded content',kind:'beamer',sharedLatexMode:'local',...manageBeamerDeck('\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{Embedded content}\n'+body+'\n\\end{frame}\n\\end{document}')});
async function compile(name,deck,notes,{native={},attachments=new Map(),files={}}={}){
 const original=deck.source,store={current:{notes:[deck,...notes],settings:{preamble:''}},info:{token:'embed-engine'},attachments,native,async filesFor(){return {...files};}};
 const embedded=await prepareEmbeddedDocument({store,note:deck,preamble:''});
 const result=await compileBeamerDeck(renderer,deck,{embedExpansion:embedded.expansion,files:embedded.files,native});
 await fs.writeFile(path.join(output,name+'.log'),result.log);assert.equal(result.status,0,result.log);assert.ok(result.pdf?.length>1000);await fs.writeFile(path.join(output,name+'.pdf'),result.pdf);
 const text=execFileSync('pdftotext',['-layout',path.join(output,name+'.pdf'),'-'],{encoding:'utf8'}),info=execFileSync('pdfinfo',[path.join(output,name+'.pdf')],{encoding:'utf8'}),pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
 assert.equal(deck.source,original);assert.equal(result.pageFrames[0],parseBeamerDeck(deck.source,deck.beamer).frames[0].id);
 const check={name,ok:true,pages,bytes:result.pdf.length,pageFrames:result.pageFrames,issues:embedded.issues};checks.push(check);console.log(JSON.stringify(check));return {...result,text,embedded};
}
try{
 const deck=deckFor('Before host words.\n![[Lemma]]{pdf=include}\n![[Secret]]{pdf=omit}\nAfter host words.');
 let result=await compile('math-and-local-preamble',deck,[{id:'lemma',title:'Lemma',source:'Embedded proof uses $\\embedScalar^2=4$.',preamble:'\\newcommand{\\embedScalar}{2}',sharedLatexMode:'local'},{id:'secret',title:'Secret',source:'SECRET OMITTED CONTENT'}]);
 assert.match(result.text,/Embedded proof uses/);assert.match(result.text,/Before host words/);assert.match(result.text,/After host words/);assert.doesNotMatch(result.text,/SECRET OMITTED CONTENT|pdf=include|!\[\[/);
 result=await compile('nested-include',deckFor('![[Outer]]{pdf=include}'),[{id:'outer',title:'Outer',source:'Outer result. ![[Inner]]{pdf=include}'},{id:'inner',title:'Inner',source:'Nested preserved proof.'}]);assert.match(result.text,/Nested preserved proof/);
 result=await compile('embedded-verbatim-fragile',deckFor('![[Code]]{pdf=include}'),[{id:'code',title:'Code',source:'\\begin{verbatim}\nLiteral { unmatched brace\n\\textbf{not executed}\n\\end{verbatim}'}]);assert.match(result.text,/unmatched brace/);assert.match(result.text,/textbf/);
 result=await compile('contained-figure-and-table',deckFor('Host before.\n![[Figures]]{pdf=include}\nHost after.'),[{id:'figures',title:'Figures',source:'\\begin{figure}[h]\n\\centering\\rule{12mm}{4mm}\\caption{Contained figure}\\label{fig:embed}\n\\end{figure}\n\\begin{table}[h]\n\\centering\\begin{tabular}{cc}A&B\\\\1&2\\end{tabular}\\caption{Contained table}\\label{tab:embed}\n\\end{table}'}]);assert.match(result.text,/Contained figure/);assert.match(result.text,/Contained table/);assert.ok(result.text.indexOf('Host before.')<result.text.indexOf('Contained figure'));assert.ok(result.text.indexOf('Contained table')<result.text.indexOf('Host after.'));
 const pdf=await PDFDocument.create();pdf.addPage([300,200]).drawText('Managed PDF page proof.',{x:20,y:110,size:13});const bytes=await pdf.save();
 result=await compile('managed-pdf-page',deckFor('![[Paper#page=1]]{pdf=include}'),[{id:'paper',kind:'pdf',title:'Paper',source:'',pdfDocument:{pages:1,pageCount:1,fileName:'Paper.pdf',sha256:'test-sha'}}],{native:{readPDFDocument:async()=>({ok:true,base64:Buffer.from(bytes).toString('base64')})}});assert.match(result.text,/Managed PDF page proof/);assert.equal(result.embedded.files['attachments/embed-paper.pdf'].length,bytes.length);
 result=await compile('pending-choice-placeholder',deckFor('![[Proof]]\nNo silent inclusion.'),[{id:'proof',title:'Proof',source:'PRIVATE NOT YET INCLUDED'}]);assert.doesNotMatch(result.text,/PRIVATE NOT YET INCLUDED/);assert.equal(result.embedded.pending.length,1);
 assert.equal(network,0);checks.push({name:'offline-only',ok:true,network});
}finally{engine.close();await fs.writeFile(path.join(output,'report.json'),JSON.stringify({checks,network},null,2)+'\n');}
