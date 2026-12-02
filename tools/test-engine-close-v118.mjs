import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {Typesetter} from '../app/src/main/assets/typesetter.mjs';

const events=[];
let notified;
const firstCompile=new Promise(resolve=>notified=resolve);
class BrowserWorker {
  constructor(url){
    this.id=events.filter(e=>e.kind==='worker-created').length+1;
    events.push({kind:'worker-created',worker:this.id});
    this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});
    this.thread.on('message',data=>this.onmessage?.({data}));
    this.thread.on('error',error=>this.onerror?.({message:error.message}));
  }
  postMessage(data,transfer){events.push({kind:'request',worker:this.id,command:data.cmd});this.thread.postMessage(data,transfer);if(data.cmd==='axiom-compile'&&this.id===1)notified();}
  terminate(){events.push({kind:'worker-terminated',worker:this.id});this.thread.terminate();}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled in reproduction');return new Response(await fs.readFile(fileURLToPath(url)),{status:200});};

const typesetter=new Typesetter();
const running=typesetter.document(String.raw`\documentclass{article}\begin{document}\loop\iftrue\repeat\end{document}`);
const queued=typesetter.document(String.raw`\documentclass{article}\begin{document}Queued after closure.\end{document}`);
await firstCompile;
typesetter.destroy();
events.push({kind:'owner-destroyed',disposed:typesetter.disposed});
const results=await Promise.all([running,queued]);
const outcome={events:[...events],disposed:typesetter.disposed,workerStillAlive:!!typesetter.engine.worker,resultStatuses:results.map(r=>r.status),queuedPDFBytes:results[1].pdf?.byteLength||0};
typesetter.engine.close();
await fs.writeFile(new URL('../tests/v118-rendering/lifecycle-result.json',import.meta.url),JSON.stringify(outcome,null,2));
console.log(JSON.stringify(outcome,null,2));

assert.equal(outcome.workerStillAlive,false);assert.equal(outcome.queuedPDFBytes,0);assert.equal(outcome.events.filter(event=>event.kind==='worker-created').length,1);assert.deepEqual(outcome.resultStatuses,[-254,-254]);
