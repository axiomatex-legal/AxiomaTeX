/** Real production Research preview preparation and bundled PDFLaTeX. Only
 * DOM/PDF page display is stubbed; every candidate is compiled and text-checked. */
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';
import {createResearchPreview} from '../app/src/main/assets/research-preview.mjs';
import {captureResearchContext,readResearchTarget,researchNotationInputs,prepareResearchCandidate,commitResearchTarget} from '../app/src/main/assets/research-context.mjs';
import {planNotationMerge} from '../app/src/main/assets/notation-checks.mjs';
import {createBeamerDeck,parseBeamerDeck,updateBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';

class BrowserWorker {
  constructor(url){
    this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});
    this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));
  }
  postMessage(data,transfer){this.thread.postMessage(data,transfer);}
  terminate(){this.thread.terminate();}
}
globalThis.Worker=BrowserWorker;
let networkAttempts=0;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw Error('This test only reads bundled local resources.');}return new Response(await fs.readFile(fileURLToPath(url)));};
globalThis.document={createElement:()=>({setAttribute(){},append(){},classList:{add(){}},textContent:''})};
Typesetter.prototype.load=async function(){await this.engine.load();};
Typesetter.prototype.pages=async()=>({});
let compiledSource='';const documentCompile=Typesetter.prototype.document;
Typesetter.prototype.document=function(source,options){compiledSource=typeof source==='string'?source:source.plain;return documentCompile.call(this,source,options);};

const out=new URL('../tests/v29-research-context/',import.meta.url);await fs.mkdir(out,{recursive:true});
const tex=String.raw,checks=[];
const storeFor=(notes,settings={})=>({current:{notes,settings},info:{token:'research-v29'},filesFor:async()=>({}),attachments:new Map(),save:()=>true,notify(){}});
const surface=()=>({isConnected:true,clientWidth:600,replaceChildren(){},classList:{add(){}}});
async function preview(name,store,payload){
  const service=createResearchPreview({store}),container=surface();
  try{
    const result=await service.preview({...payload,container});
    await fs.writeFile(new URL(name+'.tex',out),compiledSource);await fs.writeFile(new URL(name+'.log',out),result.log||result.error||'');
    assert.equal(result.ok,true,result.error);assert.equal(result.isCurrent(),true);
    await fs.writeFile(new URL(name+'.pdf',out),result.bytes);
    const text=execFileSync('pdftotext',['-layout',fileURLToPath(new URL(name+'.pdf',out)),'-'],{encoding:'utf8'});
    checks.push({name,ok:true,pdfBytes:result.bytes.byteLength,text});console.log('PASS '+name);
    return {text,result,source:compiledSource};
  }finally{service.dispose();}
}

try{
  const target={id:'target',title:'Preserved meanings',source:tex`Existing content: \R.`,preamble:tex`\newcommand{\R}{\textbf{ORIGINAL}}`},incoming={id:'incoming',source:tex`Incoming content: \R.`,preamble:tex`\newcommand{\R}{\textbf{CHANGED}}`};
  const store=storeFor([target,incoming]),context=captureResearchContext(store.current,{noteId:target.id},store.info.token),incomingContext=readResearchTarget(store.current,{noteId:incoming.id}),args=researchNotationInputs(context,incomingContext);
  assert.equal(planNotationMerge(args).ok,false);
  const plan=planNotationMerge({...args,choices:{'command:R':{action:'rename',name:'IncomingR'}}});assert.equal(plan.ok,true,plan.errors.join('\n'));
  const changes={source:target.source+'\n\n'+plan.source,preamble:plan.preamble},preserved=await preview('local-conflict-renamed',store,{context,...changes});
  assert.match(preserved.text,/Existing content: ORIGINAL/);assert.match(preserved.text,/Incoming content: CHANGED/);assert.equal(target.source,context.source);
  assert.equal(commitResearchTarget(store,context,changes).ok,true);

  const localPreview={id:'local-preview',title:'Local preview',source:tex`Local content: \LocalOnly.`,preamble:tex`\newcommand{\LocalOnly}{\textbf{AVAILABLE}}`},localStore=storeFor([localPreview]);
  const localContext=captureResearchContext(localStore.current,{noteId:localPreview.id},localStore.info.token),localPDF=await preview('local-preview',localStore,{context:localContext,source:localPreview.source+' Appended prose.',preamble:localPreview.preamble});
  assert.match(localPDF.text,/Local content: AVAILABLE/);assert.match(localPDF.text,/Appended prose/);

  const counterPlan=planNotationMerge({incomingSource:tex`\begin{prop}Incoming statement.\end{prop}
Incoming counter: \theprop.
\refstepcounter{prop}
\begin{prop}Next incoming statement.\end{prop}`,incomingPreamble:tex`\newtheorem{prop}{Incoming Proposition}`,targetPreamble:tex`\newtheorem{prop}{Local Proposition}`,choices:{'environment:prop':{action:'rename',name:'importedprop'}}});
  assert.equal(counterPlan.ok,true,counterPlan.errors.join('\n'));
  const counters={id:'counters',title:'Independent theorem counters',source:tex`\begin{prop}Existing local statement.\end{prop}`+'\n'+counterPlan.source+'\n'+tex`\begin{prop}Next local statement.\end{prop}`,preamble:counterPlan.preamble},counterPDF=await preview('theorem-counters',storeFor([counters]),{note:counters});
  assert.match(counterPDF.text,/Local Proposition 1/);assert.match(counterPDF.text,/Local Proposition 2/);assert.doesNotMatch(counterPDF.text,/Local Proposition 3/);assert.match(counterPDF.text,/Incoming Proposition 1/);assert.match(counterPDF.text,/Incoming Proposition 3/);

  const host={id:'host',title:'Expanded preview',source:'Before embed.\n![[Included]]{pdf=include}\nAfter embed.',preamble:''},included={id:'included',title:'Included',source:tex`Embedded content: \LocalEmbed.`,preamble:tex`\newcommand{\LocalEmbed}{VISIBLE}`},embedStore=storeFor([host,included]),embedPDF=await preview('local-note-embed',embedStore,{note:host});
  assert.match(embedPDF.text,/Embedded content: VISIBLE/);assert.doesNotMatch(embedPDF.text,/inclusion has not been chosen|unavailable/i);

  const render={id:'render',kind:'render',source:tex`\documentclass{article}
\newcommand{\Existing}{ORIGINAL}
\begin{document}
Existing content: \Existing.
\end{document}`,preamble:tex`\undefinedSidePreamble`},renderStore=storeFor([render],{preamble:tex`\undefinedDefault`}),at=render.source.indexOf('\\end{document}'),renderContext=captureResearchContext(renderStore.current,{noteId:render.id,start:at,end:at},renderStore.info.token);
  const added=tex`Incoming content: \Added.`+'\n',renderChanges=prepareResearchCandidate(renderContext,{source:render.source.slice(0,at)+added+render.source.slice(at),preamble:tex`\newcommand{\Added}{CHANGED}`,start:at,end:at+added.length}),renderPDF=await preview('render-source-owned',renderStore,{context:renderContext,...renderChanges});
  assert.match(renderPDF.text,/Existing content: ORIGINAL/);assert.match(renderPDF.text,/Incoming content: CHANGED/);assert.equal(commitResearchTarget(renderStore,renderContext,renderChanges).ok,true);assert.equal(render.source,renderPDF.source);assert.equal(render.source.slice(renderChanges.start,renderChanges.end),added);

  let deck={...createBeamerDeck({title:'Local slide preview',includeTitlePage:false}),id:'deck',preamble:tex`\newcommand{\DeckLocal}{VISIBLE}`};const frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,frame.id,'Deck slide: \\DeckLocal.\n![[Included]]{pdf=include}\n')};
  const slidePDF=await preview('beamer-local-embed',storeFor([deck,included]),{note:deck});assert.match(slidePDF.text,/Deck slide: VISIBLE/);assert.match(slidePDF.text,/Embedded content: VISIBLE/);

  const rawBeamer={id:'raw-beamer',kind:'render',title:'Raw Beamer',source:tex`\documentclass{beamer}
\newcommand{\Scoped}{SOURCE}
\begin{document}
\begin{frame}{Raw Beamer title}
Traditional source: \Scoped.
\end{frame}
\begin{frame}{Second frame}
Offline class resources are available.
\end{frame}
\end{document}`,preamble:tex`\UndefinedSidePreamble`},rawBeamerBefore=rawBeamer.source;
  const rawBeamerPDF=await preview('render-beamer-source-owned',storeFor([rawBeamer],{preamble:tex`\UndefinedDefault`}),{note:rawBeamer});
  assert.match(rawBeamerPDF.text,/Raw Beamer title/);assert.match(rawBeamerPDF.text,/Traditional source: SOURCE/);assert.match(rawBeamerPDF.text,/Second frame/);assert.match(rawBeamerPDF.text,/Offline class resources are available/);
  assert.equal(rawBeamerPDF.source,rawBeamerBefore);assert.equal(rawBeamer.source,rawBeamerBefore);assert.equal(rawBeamer.beamer,undefined);
  assert.equal(networkAttempts,0);await fs.writeFile(new URL('report.json',out),JSON.stringify({ok:true,scope:'Production preview and bundled PDFLaTeX; DOM/PDF display stubbed',networkAttempts,checks},null,2));
}catch(error){await fs.writeFile(new URL('report.json',out),JSON.stringify({ok:false,networkAttempts,checks,error:error.stack},null,2));throw error;}
