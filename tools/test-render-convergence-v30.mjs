/** Real bundled-worker accuracy checks for incremental traditional documents. */
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {Worker as NodeWorker} from 'node:worker_threads';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';import {extractDocumentBody} from '../app/src/main/assets/core.mjs';import {makeNavigableRenderDocument} from '../app/src/main/assets/render-document.mjs';import {longRenderDocument} from './render-performance-fixture-v30.mjs';
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',e=>this.onerror?.({message:e.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer)}terminate(){this.thread.terminate()}}
globalThis.Worker=BrowserWorker;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200})};
const output=fileURLToPath(new URL('../tests/v30-render-convergence/',import.meta.url));await fs.mkdir(output,{recursive:true});const engine=new AxiomTeXEngine({timeoutMs:45000,initTimeoutMs:60000}),checks=[],metrics=[];const r=String.raw;
async function compile(name,source,options={}){const result=await engine.compile(source,{adaptive:true,incrementalKey:options.key||name,preamble:extractDocumentBody(source).preamble,...options});await fs.writeFile(path.join(output,name+'.log'),result.log);if(result.pdf)await fs.writeFile(path.join(output,name+'.pdf'),result.pdf);metrics.push({name,status:result.status,...result.metrics});return result;}
async function text(name){const out=spawnSync('pdftotext',['-layout',path.join(output,name+'.pdf'),'-'],{encoding:'utf8'});assert.equal(out.status,0,out.stderr);await fs.writeFile(path.join(output,name+'.txt'),out.stdout);return out.stdout;}
async function check(name,run){await run();checks.push({name,ok:true});console.log('PASS '+name);}
try{
 await check('contents page numbers converge to their actual printed body pages',async()=>{
  const source=longRenderDocument({sections:20}),cold=await compile('contents-cold',source,{key:'contents'});assert.equal(cold.status,0,cold.log);assert.equal(cold.metrics.converged,true);assert.ok(cold.metrics.passes>=3);
  const value=await text('contents-cold'),pages=value.split('\f'),tocPage=Number(value.match(/^\s*19\s+Study 19\s+(\d+)\s*$/m)?.[1]);const actualPage=pages.findIndex(page=>/^\s*19\s+Study 19\s*$/m.test(page))+1;assert.ok(actualPage>0);assert.equal(tocPage,actualPage);
  const warm=await compile('contents-warm',source,{key:'contents'});assert.equal(warm.metrics.passes,1);assert.equal(warm.metrics.reusedAuxiliary,true);assert.equal(await text('contents-warm'),value);
  const mapped=makeNavigableRenderDocument(source),marked=await compile('contents-navigation',mapped.tex,{key:'contents:navigation',seedToken:warm.auxiliaryToken});assert.equal(marked.status,0,marked.log);assert.equal(await text('contents-navigation'),value);assert.ok(marked.positions.length>1000);
  const navWarm=await compile('contents-navigation-warm',mapped.tex,{key:'contents:navigation',seedToken:warm.auxiliaryToken});assert.equal(navWarm.metrics.passes,1);assert.equal(navWarm.positions,marked.positions,'All contents-list and body source markers remain present');
 });
 await check('editing before headings refreshes every contents and body marker to the new source IDs',async()=>{
  const before=longRenderDocument({sections:20}),source=before.replace('\\section{Study 1}','Inserted source words before the first heading.\n\n\\section{Study 1}');
  const plain=await compile('contents-edited-plain',source,{key:'contents'});assert.equal(plain.status,0,plain.log);
  const mapped=makeNavigableRenderDocument(source),warm=await compile('contents-edited-navigation',mapped.tex,{key:'contents:navigation',seedToken:plain.auxiliaryToken});assert.equal(warm.status,0,warm.log);assert.ok(warm.metrics.passes>=2,'Changed marker IDs in generated contents require another real TeX pass');
  const fresh=await compile('contents-fresh-navigation',mapped.tex,{key:'fresh:navigation'});assert.equal(fresh.status,0,fresh.log);assert.equal(warm.positions,fresh.positions,'Warm source navigation must exactly match fresh converged navigation at all positions');assert.equal(await text('contents-edited-navigation'),await text('contents-fresh-navigation'));
 });
 await check('removing a label cannot preserve a stale reference from a prior successful compile',async()=>{
  const source=r`\documentclass{article}\begin{document}Later reference: \ref{later}; page \pageref{later}.\newpage\section{Later}\label{later}Current content.\end{document}`;
  const first=await compile('label-initial',source,{key:'labels'});assert.equal(first.status,0,first.log);assert.doesNotMatch(await text('label-initial'),/\?\?/);
  const removed=await compile('label-removed',source.replace(r`\label{later}`,''),{key:'labels'});assert.equal(removed.status,0,removed.log);assert.ok(removed.metrics.passes>=2);assert.match(removed.log,/undefined references/);assert.match(await text('label-removed'),/\?\?/);
 });
 await check('same-length local style changes invalidate cached auxiliary state',async()=>{
  const source=r`\documentclass{article}\usepackage{local}\begin{document}\LocalValue.\end{document}`,resource=value=>[{path:'texmf/tex/latex/local/local.sty',bytes:new TextEncoder().encode(r`\newcommand{\LocalValue}{`+value+'}')}];
  const first=await compile('style-initial',source,{key:'styles',texResources:resource('ALPHA')});assert.equal(first.status,0,first.log);assert.match(await text('style-initial'),/ALPHA/);
  const changed=await compile('style-changed',source,{key:'styles',texResources:resource('BRAVO')});assert.equal(changed.status,0,changed.log);assert.equal(changed.metrics.reusedAuxiliary,false);assert.match(await text('style-changed'),/BRAVO/);assert.doesNotMatch(await text('style-changed'),/ALPHA/);
 });
 await check('preamble changes and vault identity changes invalidate warm auxiliary state',async()=>{
  const source=r`\documentclass{article}\newcommand{\Value}{FIRST}\begin{document}\Value.\end{document}`;
  assert.equal((await compile('scope-first',source,{key:'vault-a:same-note'})).status,0);
  const changed=await compile('scope-preamble',source.replace('FIRST','SECOND'),{key:'vault-a:same-note'});assert.equal(changed.metrics.reusedAuxiliary,false);assert.match(await text('scope-preamble'),/SECOND/);
  const vault=await compile('scope-vault',source.replace('FIRST','SECOND'),{key:'vault-b:same-note'});assert.equal(vault.metrics.reusedAuxiliary,false);
 });
 await check('unknown package-generated auxiliary extensions use the isolated multipass fallback',async()=>{
  const source=r`\documentclass{article}\newwrite\out\begin{document}\IfFileExists{main.custom}{\input{main.custom}}{FIRST}\immediate\openout\out=main.custom\immediate\write\out{FINAL}\immediate\closeout\out\end{document}`;
  const cold=await compile('unknown-cold',source,{key:'unknown'});assert.equal(cold.status,0,cold.log);assert.equal(cold.metrics.passes,2);assert.match(await text('unknown-cold'),/FINAL/);assert.equal(cold.auxiliaryToken,undefined);
  const warm=await compile('unknown-warm',source,{key:'unknown'});assert.equal(warm.metrics.passes,2);assert.equal(warm.metrics.reusedAuxiliary,false);assert.match(await text('unknown-warm'),/FINAL/);
 });
 await check('BibTeX citations converge, reuse their exact bibliography and invalidate changed bytes',async()=>{
  const source=r`\documentclass{article}\begin{document}Evidence \cite{alpha}.\bibliographystyle{plain}\bibliography{references}\end{document}`;
  const db=author=>[{path:'texmf/bibtex/bib/references.bib',bytes:new TextEncoder().encode('@book{alpha,author={'+author+'},title={First finding},publisher={Research Press},year={2026}}\n@book{beta,author={Beta Author},title={Second finding},publisher={Research Press},year={2025}}')}];
  const cold=await compile('bib-cold',source,{key:'bib',texResources:db('Alpha')});assert.equal(cold.status,0,cold.log);assert.equal(cold.metrics.bibliographyRuns,1);assert.ok(cold.metrics.passes>=3);assert.doesNotMatch(cold.log,/undefined citations/);assert.match(await text('bib-cold'),/First finding/);
  const warm=await compile('bib-warm',source,{key:'bib',texResources:db('Alpha')});assert.equal(warm.status,0,warm.log);assert.equal(warm.metrics.bibliographyRuns,0);assert.equal(warm.metrics.passes,1);assert.equal(await text('bib-warm'),await text('bib-cold'));
  const bytes=await compile('bib-bytes',source,{key:'bib',texResources:db('Bravo')});assert.equal(bytes.status,0,bytes.log);assert.equal(bytes.metrics.reusedAuxiliary,false);assert.equal(bytes.metrics.bibliographyRuns,1);assert.match(await text('bib-bytes'),/Bravo/);
  const citation=await compile('bib-citation',source.replace('cite{alpha}','cite{beta}'),{key:'bib',texResources:db('Bravo')});assert.equal(citation.status,0,citation.log);assert.equal(citation.metrics.bibliographyRuns,1);assert.match(await text('bib-citation'),/Second finding/);assert.doesNotMatch(await text('bib-citation'),/First finding/);
  const error=await compile('bib-missing',source,{key:'bib'});assert.notEqual(error.status,0);assert.match(error.log,/BibTeX error/);
  const recovery=await compile('bib-recovery',source,{key:'bib',texResources:db('Alpha')});assert.equal(recovery.status,0,recovery.log);assert.match(await text('bib-recovery'),/First finding/);
 });
 await check('a nonconverging authored auxiliary program reaches a bounded explicit warning',async()=>{
  const source=r`\documentclass{article}\newcount\moving\InputIfFileExists{main.toc}{}{}\advance\moving by 1\newwrite\out\immediate\openout\out=main.toc\immediate\write\out{\string\moving=\the\moving}\immediate\closeout\out\begin{document}Pass \the\moving.\end{document}`;
  const result=await compile('unsettled',source,{key:'unsettled'});assert.equal(result.status,0,result.log);assert.equal(result.metrics.passes,6);assert.equal(result.metrics.converged,false);assert.match(result.log,/did not settle after 6 passes/);assert.equal(result.auxiliaryToken,undefined);
 });
 await check('an ordinary one-pass fragment retains the explicit complete-note auxiliary seed',async()=>{
  const source=r`\documentclass{article}\begin{document}Reference \ref{known}.\end{document}`,result=await engine.compile(source,{passes:1,aux:r`\relax
\newlabel{known}{{42}{7}}`});assert.equal(result.status,0,result.log);assert.equal(result.metrics.passes,1);assert.doesNotMatch(result.log,/undefined references/);
 });
 await check('restart releases worker-local auxiliary state and the following document recovers',async()=>{
  const source=r`\documentclass{article}\begin{document}Restart recovery.\end{document}`;assert.equal((await compile('restart-initial',source,{key:'restart'})).status,0);assert.equal((await compile('restart-warm',source,{key:'restart'})).metrics.passes,1);await engine.restart();const next=await compile('restart-final',source,{key:'restart'});assert.equal(next.status,0,next.log);assert.equal(next.metrics.reusedAuxiliary,false);assert.match(await text('restart-final'),/Restart recovery/);
 });
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify({ok:true,checks,metrics},null,2));
}catch(error){await fs.writeFile(path.join(output,'report.json'),JSON.stringify({ok:false,checks,metrics,error:error.stack},null,2));throw error;}finally{engine.close();}
