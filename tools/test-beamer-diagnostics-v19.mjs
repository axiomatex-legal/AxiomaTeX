import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {manageBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck} from '../app/src/main/assets/beamer-typesetter.mjs';
import {documentIdentityPreamble} from '../app/src/main/assets/document-identity.mjs';
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let network=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){network++;throw Error('External network is disabled');}return new Response(await fs.readFile(fileURLToPath(url)));};
const out=new URL('../tests/v19-beamer-diagnostics/',import.meta.url);await fs.mkdir(out,{recursive:true});
const engine=new AxiomTeXEngine({timeoutMs:60000}),renderer={document:(source,options)=>engine.compile(typeof source==='string'?source:source.plain,{...options,passes:2})},records=[];
async function check(name,source,{preamble='',identity,verify}={}){const deck=manageBeamerDeck(source);if(identity)deck.documentIdentity=identity;const result=await compileBeamerDeck(renderer,deck,{extraPreamble:preamble});await fs.writeFile(new URL(name+'.log',out),result.log);assert.notEqual(result.status,0,name);verify(result,deck);records.push({name,status:result.status,errorFrameId:result.errorFrameId,errorLocation:result.errorLocation});console.log(JSON.stringify({name,ok:true,location:result.errorLocation?.label}));}
try{
 const oldIdentity=documentIdentityPreamble({watermark:{enabled:true,text:'old'}},{includeAuthor:false});
 await check('deck-preamble','\\documentclass{beamer}\n'+oldIdentity+'\n% Still original\n\\NoSuchPreambleCommand\n\\begin{document}\n\\begin{frame}{A}Body.\\end{frame}\n\\end{document}',{identity:{watermark:{enabled:true,text:'New author watermark'}},verify:(result,deck)=>{assert.equal(result.errorLocation?.kind,'deck');assert.equal(result.errorLocation.reliable,true);assert.equal(result.errorLocation.deckLine,deck.source.split('\n').findIndex(line=>line==='\\NoSuchPreambleCommand')+1);}});
 await check('extra-preamble','\\begin{frame}{A}Body.\\end{frame}',{preamble:'% first line\n\\NoSuchExtraPreambleCommand\n',verify:result=>{assert.equal(result.errorLocation?.kind,'preamble');assert.equal(result.errorLocation.line,2);}});
 await check('frame-body','\\begin{frame}{A}\nCorrect line.\n\\NoSuchFrameCommand\n\\end{frame}',{verify:result=>{assert.equal(result.errorLocation?.kind,'frame');assert.equal(result.errorLocation.reliable,false);assert.equal(result.errorLocation.frameLine,undefined);}});
 await check('frame-preflight','\\begin{frame}{A}\nCorrect line.\n$x+1\n\\end{frame}',{verify:result=>{assert.equal(result.errorLocation?.kind,'frame');assert.equal(result.errorLocation.reliable,true);assert.ok(result.errorLocation.source.slice(result.errorLocation.start,result.errorLocation.end).startsWith('$'));}});
 assert.equal(network,0);
}finally{engine.close();await fs.writeFile(new URL('report.json',out),JSON.stringify({records,network},null,2));}
