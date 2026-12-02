import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {Worker as NodeWorker} from 'node:worker_threads';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {compileBeamerDeck,beamerCompileSource,beamerTexResources} from '../app/src/main/assets/beamer-typesetter.mjs';
import {createBeamerDeck,beamerUserPreamble,parseBeamerDeck,updateBeamerFrame,setBeamerFrameFontSize} from '../app/src/main/assets/beamer-model.mjs';
import {createReplayAnchor,replaySelection,createReplaySteps,makeDerivationPresentation,planDerivationUpdate,remapReplaySteps} from '../app/src/main/assets/derivation-replay.mjs';
import {planNotationMerge,renameNotationTokens} from '../app/src/main/assets/notation-checks.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),output=path.join(project,'tests/v22-derivation-engine');await fs.mkdir(output,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let networkAttempts=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw Error('Network disabled for offline replay test');}return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:60000}),renderer={document:(s,o)=>engine.compile(typeof s==='string'?s:s.tex,{...o,passes:2})},checks=[];
const source=String.raw`Let $x\in\R$ and $x>0$.

\begin{align*}
 (x+1)^2 &= x^2+2x+1,\\
 (x-1)^2 &= x^2-2x+1.
\end{align*}

Their difference is $4x$.`;
const preamble=String.raw`\newcommand{\R}{\mathbb{R}}`,selection=replaySelection(source),anchor=createReplayAnchor(source,selection.start,selection.end,selection),steps=createReplaySteps(source);steps[0].explanation='Stage one explanation.';steps[2].explanation='Stage three conclusion.';
async function compile(name,note,pages){const result=await compileBeamerDeck(renderer,note);await fs.writeFile(path.join(output,name+'.log'),result.log);assert.equal(result.status,0,result.log);const pdf=path.join(output,name+'.pdf');await fs.writeFile(pdf,result.pdf);await fs.writeFile(path.join(output,name+'.tex'),beamerCompileSource(note,{mapFrames:false}).source);assert.match(execFileSync('pdfinfo',[pdf],{encoding:'utf8'}),new RegExp('Pages:\\s+'+pages+'\\b'));const text=execFileSync('pdftotext',['-layout',pdf,'-'],{encoding:'utf8'});return {result,text,pdf};}
try{
 for(const mode of ['progressive','frames']){
  const plan=planNotationMerge({incomingSource:source,incomingPreamble:preamble,targetPreamble:beamerUserPreamble(createBeamerDeck().source),targetBeamer:true});assert.equal(plan.ok,true,plan.errors.join('\n'));
  const deck=makeDerivationPresentation({sourceTarget:{noteId:'original'},anchor,steps,mode,label:'Derivation replay',sourcePreamble:preamble,mergedPreamble:plan.preamble,transformSource:value=>renameNotationTokens(value,plan.renames)}),{text,pdf}=await compile(mode,deck,3),pageTexts=text.split('\f');
  if(mode==='progressive'){assert.match(pageTexts[0],/Stage one explanation/);assert.doesNotMatch(pageTexts[0],/Their difference/);assert.match(pageTexts[2],/Their difference/);assert.match(pageTexts[2],/Stage three conclusion/);assert.equal(parseBeamerDeck(deck.source,deck.beamer).frames.length,1);}else{assert.match(pageTexts[0],/Stage one explanation/);assert.doesNotMatch(pageTexts[1],/Stage one explanation/);assert.match(pageTexts[2],/Stage three conclusion/);assert.equal(parseBeamerDeck(deck.source,deck.beamer).frames.length,3);}
  execFileSync('pdftoppm',['-f','3','-singlefile','-scale-to','1000','-png',pdf,path.join(output,mode)]);checks.push({name:mode,pages:3,correctReveals:true});console.log('PASS '+mode+' real PDF and expected reveal sequence');
  // Compiles the exact portable export with no application metadata dependency.
  const standalone=await renderer.document(beamerCompileSource(deck,{mapFrames:false}).source,{texResources:await beamerTexResources()});assert.equal(standalone.status,0,standalone.log);checks.push({name:mode+' standalone export',status:standalone.status});
  if(mode==='frames'){
   const frame=parseBeamerDeck(deck.source,deck.beamer).frames[2],modified={...deck,...updateBeamerFrame(deck.source,deck.beamer,frame.id,frame.body+'\nPresentation-only addition.\n')};Object.assign(modified,setBeamerFrameFontSize(modified.source,modified.beamer,frame.id,14));
   const record=modified.derivationReplays[0],next=source.replace('Their difference is','Subtracting gives'),update=planDerivationUpdate(modified,record,{anchor:createReplayAnchor(next,0,next.length,{wholeBody:true}),steps:remapReplaySteps(record,next)});assert.equal(update.ok,true,update.error);const result=await compile('updated-frames',update.note,3);assert.match(result.text,/Subtracting gives/);assert.match(result.text,/Presentation-only addition/);assert.match(result.text,/Stage three conclusion/);checks.push({name:'linked update retains slide explanations and 14pt override',status:0});
  }
 }
 assert.equal(networkAttempts,0);await fs.writeFile(path.join(output,'report.json'),JSON.stringify({ok:true,networkAttempts,checks},null,2));
}catch(error){await fs.writeFile(path.join(output,'report.json'),JSON.stringify({ok:false,networkAttempts,checks,error:error.stack},null,2));throw error;}finally{engine.close();}
