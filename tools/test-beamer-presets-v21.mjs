/** Real offline PDFLaTeX verification of every one-click presentation style.
 * --thumbnails refreshes the small, actual-slide previews bundled in the UI. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {BEAMER_STYLE_PRESETS,createBeamerDeck,parseBeamerDeck,applyBeamerStylePreset,updateBeamerFrame,updateBeamerSettings,setBeamerFrameTitle,updateBeamerTitlePage} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck,beamerCompileSource,beamerTexResources} from '../app/src/main/assets/beamer-typesetter.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),output=path.resolve(process.env.AXIOM_BEAMER_PRESETS_OUTPUT||path.join(project,'tests/v21-beamer-presets')),thumbnails=path.join(project,'app/src/main/assets/beamer/presets');
await fs.mkdir(output,{recursive:true});if(process.argv.includes('--thumbnails'))await fs.mkdir(thumbnails,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let networkAttempts=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw new Error('Network intentionally disabled for this test');}return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:60000}),renderer={document:(s,o)=>engine.compile(typeof s==='string'?s:s.tex,{...o,passes:2})},checks=[];
const custom=String.raw`\newcommand{\Energy}{E=mc^2}
\newtheorem{proposition}[theorem]{Proposition}`;
const body=String.raw`A compact result with editable mathematics.
\begin{block}{Conservation}
  The energy satisfies $\Energy$.
\end{block}
\begin{itemize}
  \item Clear structure for a research talk.
  \item All slide content stays editable.
\end{itemize}`;
try{
  const unique=new Set();
  for(const preset of BEAMER_STYLE_PRESETS){
    let deck=createBeamerDeck({title:'A research presentation'});
    deck.source=deck.source.replace('% AXIOMATEX BEAMER SETTINGS END',custom+'\n% AXIOMATEX BEAMER SETTINGS END');
    const frameId=deck.beamer.frames[1].id;
    deck=updateBeamerFrame(deck.source,deck.beamer,frameId,body);
    deck=setBeamerFrameTitle(deck.source,deck.beamer,frameId,String.raw`Energy $E=mc^2$`,{latex:true});
    // Navigation-heavy themes need a section and subsection to show their
    // distinct layout in the real slide thumbnails.
    const contentFrame=parseBeamerDeck(deck.source,deck.beamer).frames.find(frame=>frame.id===frameId);
    deck.source=deck.source.slice(0,contentFrame.start)+'\\section{Main result}\n\\subsection{Conservation}\n'+deck.source.slice(contentFrame.start);
    deck=updateBeamerTitlePage(deck.source,deck.beamer,{title:'A research presentation',author:'A. Researcher',institute:'Mathematics and physics',date:'',subtitle:'An editable title page'});
    const before=parseBeamerDeck(deck.source,deck.beamer).frames.map(f=>[f.id,f.source]);
    deck=applyBeamerStylePreset(deck.source,deck.beamer,preset.id);
    assert.deepEqual(parseBeamerDeck(deck.source,deck.beamer).frames.map(f=>[f.id,f.source]),before);
    assert.ok(deck.source.includes(custom));
    const result=await compileBeamerDeck(renderer,deck),pdf=path.join(output,preset.id+'.pdf');
    await fs.writeFile(path.join(output,preset.id+'.log'),result.log);assert.equal(result.status,0,result.log);
    await fs.writeFile(pdf,result.pdf);await fs.writeFile(path.join(output,preset.id+'.tex'),beamerCompileSource(deck,{mapFrames:false}).source);
    assert.match(execFileSync('pdfinfo',[pdf],{encoding:'utf8'}),/Pages:\s+2\b/);
    const text=execFileSync('pdftotext',['-layout',pdf,'-'],{encoding:'utf8'});assert.match(text,/Conservation/);assert.match(text,/A\. Researcher/);assert.match(text,/All slide content stays editable/);assert.doesNotMatch(text,/\\Energy|\\newcommand/);assert.equal((text.match(/1\s*\/\s*1/g)||[]).length,1,'Exactly one slide counter per content slide');
    execFileSync('pdftoppm',['-f','2','-singlefile','-scale-to','480','-png',pdf,path.join(output,preset.id)]);
    const image=await fs.readFile(path.join(output,preset.id+'.png'));unique.add((await import('node:crypto')).createHash('sha256').update(image).digest('hex'));
    if(process.argv.includes('--thumbnails'))await fs.copyFile(path.join(output,preset.id+'.png'),path.join(thumbnails,preset.id+'.png'));
    checks.push({name:preset.id,pages:2,status:result.status,bytes:result.pdf.length,sourcePreserved:true});console.log('PASS '+preset.id+' title, math, block and source preservation');
  }
  assert.equal(unique.size,BEAMER_STYLE_PRESETS.length,'Every classic design must yield a distinct slide preview');
  // Classic styling must remain portable outside the application compiler.
  let deck=createBeamerDeck();deck=applyBeamerStylePreset(deck.source,deck.beamer,'Berkeley');deck=updateBeamerSettings(deck.source,deck.beamer,{showPageNumbers:false});
  const standalone=await renderer.document(beamerCompileSource(deck,{mapFrames:false}).source,{texResources:await beamerTexResources()});assert.equal(standalone.status,0,standalone.log);
  checks.push({name:'standalone-source-with-slide-numbers-off',status:standalone.status});assert.equal(networkAttempts,0);
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify({ok:true,scope:'Real bundled PDFLaTeX, title page and math/block slide for all '+BEAMER_STYLE_PRESETS.length+' presets; portable source with numbers off',networkAttempts,checks},null,2));
}catch(error){await fs.writeFile(path.join(output,'report.json'),JSON.stringify({ok:false,checks,error:error.stack},null,2));throw error;}finally{engine.close();}
