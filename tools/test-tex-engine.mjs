import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {makeDocument} from '../app/src/main/assets/core.mjs';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
class BrowserWorker {
 constructor(url){
  this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});
  this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',e=>this.onerror?.({message:e.message}));
 }
 postMessage(data,transfer){this.thread.postMessage(data,transfer)}
 terminate(){this.thread.terminate()}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200})};
const engine=new AxiomTeXEngine({timeoutMs:15000});let good=true;
const valid=await fs.readFile(new URL('../tests/engine-smoke.tex',import.meta.url),'utf8');
const integrated = makeDocument(String.raw`See [[Linear algebra|the vector-space note]] and the energy relation $E=mc^2$.
\begin{align}a^2+b^2&=c^2\label{eq:pythagoras}\\ \nabla\cdot\mathbf E&=\rho/\varepsilon_0.\end{align}
\begin{theorem}If $V$ is finite-dimensional, every basis of $V$ has the same size.\end{theorem}
\begin{proof}Apply the exchange lemma.\end{proof}
Equation~\eqref{eq:pythagoras} gives the relation.`, {title: 'Math & physics: 100% readable', fontSize: 11});
const tests=[['integrated-core',integrated,{}],['valid',valid,{}],['invalid',String.raw`\documentclass{article}\begin{document}\AxiomUnknown\end{document}`,{}],['recovery',valid,{}],['timeout',String.raw`\documentclass{article}\begin{document}\loop\iftrue\repeat\end{document}`,{timeoutMs:500}],['after-timeout',valid,{}]];
for(const [name,source,options] of tests){const t=performance.now();const r=await engine.compile(source,options);const expected=name==='invalid'?r.status===1:name==='timeout'?r.status===124:r.status===0&&r.pdf.length>1000;good&&=expected;console.log(JSON.stringify({name,status:r.status,pdfBytes:r.pdf?.length,ms:Math.round(performance.now()-t),expected}));if(name === 'integrated-core' && r.pdf) await fs.writeFile(new URL('../tests/integrated-engine-proof.pdf', import.meta.url), r.pdf);if(!expected)console.log(r.log)}
engine.close();process.exitCode=good?0:1;
