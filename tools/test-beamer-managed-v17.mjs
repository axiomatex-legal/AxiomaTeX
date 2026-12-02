import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {createBeamerDeck,parseBeamerDeck,insertBeamerFrame,reorderBeamerFrames,updateBeamerFrame,updateBeamerSettings,manageBeamerDeck,beamerUserPreamble,updateBeamerPreamble} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck,beamerTexResources,getBeamerLivePreamble} from '../app/src/main/assets/beamer-typesetter.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),output=path.resolve(process.env.AXIOM_BEAMER_TEST_OUTPUT||path.join(root,'tests/v17-managed-engine'));await fs.mkdir(output,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let networkAttempts=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw new Error('Network intentionally disabled during Beamer validation');}return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:45000}),renderer={document:(s,o)=>engine.compile(s,{...o,passes:2})},results=[];
async function compile(name,note){const start=Date.now(),r=await compileBeamerDeck(renderer,note);await fs.writeFile(path.join(output,name+'.log'),r.log);if(r.pdf)await fs.writeFile(path.join(output,name+'.pdf'),r.pdf);assert.equal(r.status,0,r.log);const info=execFileSync('pdfinfo',[path.join(output,name+'.pdf')],{encoding:'utf8'}),text=execFileSync('pdftotext',['-layout',path.join(output,name+'.pdf'),'-'],{encoding:'utf8'}),pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);const record={name,status:r.status,pages,pageFrames:r.pageFrames,bytes:r.pdf.length,ms:Date.now()-start};results.push(record);console.log(JSON.stringify(record));return {...r,pages,text,info};}
try{
 const content={source:String.raw`Good morning!
\begin{block}{Conservation}
\begin{align*}E&=mc^2\\p&=mv\end{align*}
\end{block}
\begin{enumerate}\item First result\item Second result\end{enumerate}`};
 let r=await compile('content-without-any-wrappers',content);assert.equal(r.pages,1);assert.match(r.text,/Good morning/);assert.match(r.text,/Conservation/);
 let d=createBeamerDeck({title:'Automatically completed'});d.source=d.source.replaceAll('\\end{frame}','').replace('\\end{document}','');r=await compile('old-deck-no-endings',d);assert.equal(r.pages,2);assert.match(r.text,/Automatically completed/);
 const fragments={source:String.raw`\usepackage{amsmath}
\newcommand{\RR}{\mathbb{R}}
\begin{frame}{First result}Let $x\in\RR$.\end{frame}
\begin{frame}{Second result}The final result.`};
 r=await compile('preamble-and-frames-without-document',fragments);assert.equal(r.pages,2);assert.match(r.text,/final result/);
 const code={source:String.raw`\begin{frame}{Literal code}
\begin{verbatim}
\textbf{Literal code}
{ unfinished literal brace
\end{verbatim}
\end{frame}
\begin{frame}{After code}Code slides work automatically.\end{frame}`};
 r=await compile('automatic-fragile',code);assert.equal(r.pages,2);assert.match(r.text,/unfinished literal brace/);assert.match(r.text,/Code slides work automatically/);
 d=manageBeamerDeck(createBeamerDeck({includeTitlePage:false}).source);let p=parseBeamerDeck(d.source,d.beamer);
 d=updateBeamerPreamble(d.source,d.beamer,'\\usepackage{amsmath,amssymb}\n\\newcommand{\\RR}{\\mathbb{R}}\n');
 d=updateBeamerFrame(d.source,d.beamer,p.frames[0].id,'A body with $x\\in\\RR$.');
 r=await compile('user-preamble-no-class',d);assert.equal(r.pages,1);
 assert.doesNotMatch(beamerUserPreamble(d.source),/documentclass|AXIOMATEX BEAMER SETTINGS/);
 p=parseBeamerDeck(d.source,d.beamer);const id=p.frames[0].id;
 d=updateBeamerFrame(d.source,d.beamer,id,'\\UndefinedAxiomaTeXCommand');
 const bad=await compileBeamerDeck(renderer,d);assert.notEqual(bad.status,0);assert.equal(bad.errorFrameId,id);results.push({name:'error-identifies-frame',ok:true,errorFrameId:bad.errorFrameId});
 d=updateBeamerFrame(d.source,d.beamer,id,'The corrected slide compiles.');r=await compile('worker-recovers-after-error',d);assert.equal(r.pages,1);assert.match(r.text,/corrected slide/);
 assert.equal(networkAttempts,0);results.push({name:'no-network-compiler',networkAttempts,ok:true});
}finally{engine.close();await fs.writeFile(path.join(output,'report.json'),JSON.stringify(results,null,2));}
