import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {createBeamerDeck,parseBeamerDeck,insertBeamerFrame,reorderBeamerFrames,updateBeamerFrame,updateBeamerSettings} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck,beamerTexResources,getBeamerLivePreamble} from '../app/src/main/assets/beamer-typesetter.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),output=path.resolve(process.env.AXIOM_BEAMER_TEST_OUTPUT||path.join(root,'tests/v16-beamer'));await fs.mkdir(output,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let networkAttempts=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw new Error('Network intentionally disabled during Beamer validation');}return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:45000}),renderer={document:(s,o)=>engine.compile(s,{...o,passes:2})},results=[];
async function compile(name,note){const start=Date.now(),r=await compileBeamerDeck(renderer,note);await fs.writeFile(path.join(output,name+'.log'),r.log);if(r.pdf)await fs.writeFile(path.join(output,name+'.pdf'),r.pdf);assert.equal(r.status,0,r.log);const info=execFileSync('pdfinfo',[path.join(output,name+'.pdf')],{encoding:'utf8'}),text=execFileSync('pdftotext',['-layout',path.join(output,name+'.pdf'),'-'],{encoding:'utf8'}),pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);const record={name,status:r.status,pages,pageFrames:r.pageFrames,bytes:r.pdf.length,ms:Date.now()-start};results.push(record);console.log(JSON.stringify(record));return {...r,pages,text,info};}
try{
 let deck=createBeamerDeck({includeTitlePage:false,title:'Offline presentation'});const original=parseBeamerDeck(deck.source,deck.beamer),first=original.frames[0].id;
 let r=await compile('default-offline',deck);assert.equal(r.pages,1);assert.deepEqual(r.pageFrames,[first]);assert.match(r.text,/Start writing your presentation/);assert.match(r.info,/453\.54.*255\.118/);
 deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,first,String.raw`
  First overlay.\pause
  Second overlay with $\int_0^1 x^2\,dx=1/3$.
`)};
 deck={...deck,...insertBeamerFrame(deck.source,deck.beamer,{afterId:first,title:'Second frame',body:'\n  Last frame content.\n'})};const parsed=parseBeamerDeck(deck.source,deck.beamer),second=parsed.frames[1].id;
 r=await compile('overlays',deck);assert.equal(r.pages,3);assert.deepEqual(r.pageFrames,[first,first,second]);
 deck={...deck,...reorderBeamerFrames(deck.source,deck.beamer,[second,first])};r=await compile('reordered-overlays',deck);assert.deepEqual(r.pageFrames,[second,first,first]);assert.ok(r.text.indexOf('Last frame content')<r.text.indexOf('First overlay'));
 deck={...deck,...updateBeamerSettings(deck.source,deck.beamer,{aspectRatio:'43',theme:'Madrid',fontSize:14,fontFamily:'tgpagella',paperColor:'#222827',accentColor:'#a8dfc5'})};r=await compile('dark-madrid-4x3',deck);assert.match(r.info,/362\.835.*272\.126/);execFileSync('pdftoppm',['-f','1','-singlefile','-scale-to','1000','-png',path.join(output,'dark-madrid-4x3.pdf'),path.join(output,'dark-madrid-4x3')]);
 const fragile={source:String.raw`\documentclass[aspectratio=169]{beamer}
\usepackage{lmodern}
\begin{document}
\begin{frame}[fragile]{Verbatim and nested blocks}
\begin{verbatim}
\textbf{This is literal code}
{ unbalanced literal braces
\end{verbatim}
\begin{block}{Result}\begin{itemize}\item<1-> First\item<2-> Second\end{itemize}\end{block}
\end{frame}
\begin{frame}{End}Finished.\end{frame}
\end{document}`};fragile.beamer=parseBeamerDeck(fragile.source).beamer;r=await compile('fragile-nested',fragile);assert.equal(r.pages,3);assert.equal(new Set(r.pageFrames).size,2);
 const fp=parseBeamerDeck(fragile.source,fragile.beamer);const editedFragile={...fragile,...updateBeamerFrame(fragile.source,fragile.beamer,fp.frames[0].id,fp.frames[0].body+'\n% Last-line comment')};r=await compile('edited-fragile-protected',editedFragile);assert.equal(r.pages,3);
 const breaks={source:String.raw`\documentclass[aspectratio=1610,20pt]{beamer}
\begin{document}
\begin{frame}[allowframebreaks]{Long proof}
First part.\label{proof:first}

\framebreak

Second part references \ref{proof:first}.
\end{frame}
\begin{frame}{Conclusion}Final statement.\end{frame}
\end{document}`};breaks.beamer=parseBeamerDeck(breaks.source).beamer;r=await compile('frame-breaks-large-font',breaks);assert.equal(r.pages,3);assert.equal(r.pageFrames[0],r.pageFrames[1]);assert.notEqual(r.pageFrames[1],r.pageFrames[2]);assert.doesNotMatch(r.log,/There were undefined references/);assert.match(r.info,/453\.54.*283\.465/);
 const resources=await beamerTexResources(),preamble=getBeamerLivePreamble(fragile.source),fragment=fragmentDocument([{type:'environment',source:String.raw`\begin{block}{Energy}\begin{align*}E&=mc^2\\p&=mv\end{align*}\only<2->{Both equations}\end{block}`}],preamble);
 let fr=await engine.compile(fragment,{passes:1,texResources:resources});await fs.writeFile(path.join(output,'live-block.log'),fr.log);assert.equal(fr.status,0,fr.log);await fs.writeFile(path.join(output,'live-block.pdf'),fr.pdf);results.push({name:'live-block',status:fr.status,bytes:fr.pdf.length});
 const local=makeNoteDocument(String.raw`\begin{block}{Example}\only<2->{The article preview retains content.}\begin{columns}\begin{column}{.4\textwidth}Left\end{column}\begin{column}{.4\textwidth}Right\end{column}\end{columns}\end{block}`,{extraPreamble:getBeamerLivePreamble(createBeamerDeck({includeTitlePage:false}).source)});fr=await engine.compile(local,{texResources:resources});await fs.writeFile(path.join(output,'live-frame-article.log'),fr.log);assert.equal(fr.status,0,fr.log);await fs.writeFile(path.join(output,'live-frame-article.pdf'),fr.pdf);results.push({name:'live-frame-article',status:fr.status,bytes:fr.pdf.length});
 const referenced={source:String.raw`\documentclass{beamer}
\usepackage{amsmath}
\usepackage[colorlinks=true,urlcolor=blue]{hyperref}
\begin{document}
\begin{frame}{Energy}\begin{equation}\label{eq:energy}E=mc^2\end{equation}\end{frame}
\begin{frame}{Reference}Equation~\ref{eq:energy} is useful.\end{frame}
\end{document}`};referenced.beamer=parseBeamerDeck(referenced.source).beamer;const reference=await compile('cross-frame-reference',referenced);
 const referenceFragment=fragmentDocument([{type:'environment',source:String.raw`\begin{block}{Reference}Equation~\ref{eq:energy} is useful.\end{block}`}],getBeamerLivePreamble(referenced.source));
 const rf=await engine.compile(referenceFragment,{passes:1,texResources:resources,aux:reference.aux});await fs.writeFile(path.join(output,'cross-frame-reference-live.log'),rf.log);assert.equal(rf.status,0,rf.log);assert.doesNotMatch(rf.log,/There were undefined references|LaTeX Warning: Reference .* undefined/);await fs.writeFile(path.join(output,'cross-frame-reference-live.pdf'),rf.pdf);results.push({name:'cross-frame-reference-live',status:rf.status,bytes:rf.pdf.length});
 assert.equal(networkAttempts,0);results.push({name:'no-network-compiler',networkAttempts,ok:true});
}finally{engine.close();await fs.writeFile(path.join(output,'report.json'),JSON.stringify(results,null,2));}
