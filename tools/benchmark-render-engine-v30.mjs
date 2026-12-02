import fs from 'node:fs/promises';
import path from 'node:path';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {longRenderDocument} from './render-performance-fixture-v30.mjs';
const root=path.resolve(process.env.AXIOM_RENDER_PROJECT||fileURLToPath(new URL('../',import.meta.url)));
const assets=path.join(root,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_RENDER_OUTPUT||fileURLToPath(new URL('../tests/v30-render-performance/',import.meta.url)));
const label=process.env.AXIOM_RENDER_LABEL||'current';await fs.mkdir(output,{recursive:true});
const {AxiomTeXEngine}=await import(pathToFileURL(path.join(assets,'tex/engine.mjs'))),{makeNavigableRenderDocument}=await import(pathToFileURL(path.join(assets,'render-document.mjs'))),{extractDocumentBody}=await import(pathToFileURL(path.join(assets,'core.mjs')));
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',e=>this.onerror?.({message:e.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer)}terminate(){this.thread.terminate()}}
globalThis.Worker=BrowserWorker;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200})};
const engine=new AxiomTeXEngine({timeoutMs:120000,initTimeoutMs:60000}),rows=[];
try{
 for(const [name,edit] of [['cold',''],['warm',''],['edited','Final marker: revised manuscript.']]){
  const source=longRenderDocument({edit}),mappedAt=performance.now(),mapped=makeNavigableRenderDocument(source),mapMs=performance.now()-mappedAt;
  const at=performance.now(),plain=await engine.compile(mapped.plain,{preamble:extractDocumentBody(source).preamble,incrementalKey:label==='baseline'?undefined:'long-research',retainAuxiliary:label!=='baseline',adaptive:label!=='baseline'}),plainMs=performance.now()-at;
  if(plain.status!==0)throw Error(plain.log);
  const markAt=performance.now(),marked=await engine.compile(mapped.tex,{adaptive:label!=='baseline',preamble:extractDocumentBody(mapped.tex).preamble,incrementalKey:label==='baseline'?undefined:'long-research:navigation',seedToken:plain.auxiliaryToken,retainAuxiliary:label!=='baseline'}),markedMs=performance.now()-markAt;
  if(marked.status!==0)throw Error(marked.log);
  await fs.writeFile(path.join(output,`${label}-${name}.pdf`),plain.pdf);await fs.writeFile(path.join(output,`${label}-${name}-marked.pdf`),marked.pdf);await fs.writeFile(path.join(output,`${label}-${name}.log`),plain.log);
  await fs.writeFile(path.join(output,`${label}-${name}.tex`),source);
  const info=spawnSync('pdfinfo',[path.join(output,`${label}-${name}.pdf`)],{encoding:'utf8'});
  const row={name,sourceLines:source.split('\n').length,sourceChars:source.length,mapMs,plainMs,markedMs,totalCompileMs:plainMs+markedMs,plainMetrics:plain.metrics,markedMetrics:marked.metrics,pdfBytes:plain.pdf.length,pages:Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1]),navigationMarkers:marked.positions.split('\n').length};rows.push(row);console.log(JSON.stringify(row));
  await fs.writeFile(path.join(output,label+'-engine.json'),JSON.stringify({label,root,rows},null,2));
 }
}finally{engine.close()}
