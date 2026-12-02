import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {createBeamerDeck,parseBeamerDeck,insertBeamerFrame,reorderBeamerFrames,updateBeamerFrame,updateBeamerSettings,manageBeamerDeck,beamerUserPreamble,updateBeamerPreamble,setBeamerFrameTitle,setBeamerFrameFontSize,duplicateBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';
import {compileBeamerDeck,beamerTexResources,getBeamerLivePreamble,beamerCompileSource} from '../app/src/main/assets/beamer-typesetter.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),output=path.resolve(process.env.AXIOM_BEAMER_TEST_OUTPUT||path.join(root,'tests/v18-engine'));await fs.mkdir(output,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let networkAttempts=0;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw new Error('Network intentionally disabled during Beamer validation');}return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:45000}),renderer={document:(s,o)=>engine.compile(s,{...o,passes:2})},results=[];
async function compile(name,note){const start=Date.now(),r=await compileBeamerDeck(renderer,note);await fs.writeFile(path.join(output,name+'.log'),r.log);if(r.pdf)await fs.writeFile(path.join(output,name+'.pdf'),r.pdf);assert.equal(r.status,0,r.log);const info=execFileSync('pdfinfo',[path.join(output,name+'.pdf')],{encoding:'utf8'}),text=execFileSync('pdftotext',['-layout',path.join(output,name+'.pdf'),'-'],{encoding:'utf8'}),pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);const record={name,status:r.status,pages,pageFrames:r.pageFrames,bytes:r.pdf.length,ms:Date.now()-start};results.push(record);console.log(JSON.stringify(record));return {...r,pages,text,info};}

const custom=String.raw`% User declarations inside the old generated settings section.
\newcommand{\E}{\left\langle}
\newcommand{\R}{\right\rangle}
\newcommand{\corr}[1]{\textcolor{red}{#1}}
\newcommand{\dd}{\mathrm{d}}
\newcommand{\eps}{\varepsilon}
\newtheorem{proposition}[theorem]{Proposition}`;
const body=String.raw`ProbeBody $\E x\R$ and $\eps\,\dd x$.
\begin{block}{ProbeBlock}ProbeInside\end{block}
\begin{itemize}\item ProbeItem\end{itemize}`;
try{
 let d=manageBeamerDeck(createBeamerDeck({includeTitlePage:false}).source);
 d.source=d.source.replace('% AXIOMATEX BEAMER SETTINGS END',custom+'\n% AXIOMATEX BEAMER SETTINGS END');
 let p=parseBeamerDeck(d.source,d.beamer),first=p.frames[0].id;
 d=updateBeamerFrame(d.source,d.beamer,first,body);
 d=setBeamerFrameTitle(d.source,d.beamer,first,String.raw`ProbeTitle: $\E x\R$ and \(\eps\)`,{latex:true});
 d=insertBeamerFrame(d.source,d.beamer,{afterId:first,title:'ProbeTitle Second',body});
 const second=d.selectedFrameId;
 d=insertBeamerFrame(d.source,d.beamer,{afterId:second,title:'ProbeTitle Third',body});
 const third=d.selectedFrameId;
 d=updateBeamerSettings(d.source,d.beamer,{theme:'Madrid',fontSize:11,margin:10});
 assert.ok(d.source.includes(custom));
 const base=await compile('baseline-titles-and-macros',d);assert.equal(base.pages,3);assert.match(base.text,/ProbeTitle/);assert.doesNotMatch(base.text,/left|rangle|varepsilon|\$|\\E/);
 d=setBeamerFrameFontSize(d.source,d.beamer,second,17);
 const enlarged=await compile('middle-slide-17pt',d);assert.equal(enlarged.pages,3);
 const xml=name=>execFileSync('pdftotext',['-bbox',path.join(output,name+'.pdf'),'-'],{encoding:'utf8'}).split('<page ').slice(1).map(page=>Object.fromEntries([...page.matchAll(/<word xMin="[^"]*" yMin="([^"]*)" xMax="[^"]*" yMax="([^"]*)">(Probe[A-Za-z]+)\b[^<]*<\/word>/g)].map(m=>[m[3],+m[2]-m[1]])));
 const a=xml('baseline-titles-and-macros'),b=xml('middle-slide-17pt');
 for(const word of ['ProbeTitle','ProbeBody','ProbeBlock','ProbeInside','ProbeItem']){assert.ok(b[1][word]>a[1][word]*1.45,JSON.stringify({word,a,b}));for(const index of [0,2])assert.ok(Math.abs(b[index][word]-a[index][word])<0.01,'Override leaked: '+word);}
 results.push({name:'font-measurements-neighbors-unchanged',ok:true,baseline:a,override:b});
 d=updateBeamerPreamble(d.source,d.beamer,beamerUserPreamble(d.source)+'\\newcommand{\\Extra}{Extra}\n');
 assert.equal(d.source.split('\\newcommand{\\E}').length-1,1);
 const livePreamble=getBeamerLivePreamble(d.source);assert.ok(livePreamble.includes(custom));
 const resources=await beamerTexResources();
 const liveText=String.raw`\begin{proposition}\corr{Live theorem} with $\E x\R+\eps\,\dd x$.\end{proposition}`;
 const liveDoc=fragmentDocument([{type:'environment',source:liveText}],livePreamble);
 await fs.writeFile(path.join(output,'live-custom-proposition.tex'),liveDoc);
 const live=await renderer.document(liveDoc,{texResources:resources});await fs.writeFile(path.join(output,'live-custom-proposition.log'),live.log);assert.equal(live.status,0,live.log);await fs.writeFile(path.join(output,'live-custom-proposition.pdf'),live.pdf);results.push({name:'live-custom-proposition',ok:true});
 d=duplicateBeamerFrame(d.source,d.beamer,second);const copy=d.selectedFrameId;
 d=reorderBeamerFrames(d.source,d.beamer,[copy,first,third,second]);
 const moved=await compile('duplicated-reordered-font',d);assert.equal(moved.pages,4);assert.deepEqual(moved.pageFrames,[copy,first,third,second]);
 const exported=beamerCompileSource(d,{mapFrames:false}).source;await fs.writeFile(path.join(output,'exported-deck.tex'),exported);
 const portable=await renderer.document(exported,{texResources:resources});await fs.writeFile(path.join(output,'portable-export.log'),portable.log);assert.equal(portable.status,0,portable.log);await fs.writeFile(path.join(output,'portable-export.pdf'),portable.pdf);results.push({name:'portable-tex-export',ok:true});
 const reimport=await renderer.document(fragmentDocument([{type:'environment',source:liveText}],getBeamerLivePreamble(exported)),{texResources:resources});await fs.writeFile(path.join(output,'reimport-live.log'),reimport.log);assert.equal(reimport.status,0,reimport.log);results.push({name:'reimported-export-live',ok:true});
 d=setBeamerFrameFontSize(d.source,d.beamer,second,null);
 d=updateBeamerSettings(d.source,d.beamer,{fontSize:14,theme:'Berlin'});
 const reset=await compile('default-reset-and-theme-change',d);assert.equal(reset.pages,4);assert.ok(d.source.includes(custom));
 // Fragile frames and overlay pages share the override, without leaking to a neighbor.
 let special=manageBeamerDeck(String.raw`\begin{frame}{Overlay}\only<1>{ProbeBody}\only<2>{ProbeBody}\end{frame}
\begin{frame}{Literal}\begin{verbatim}
ProbeBody
\end{verbatim}
\end{frame}
\begin{frame}{Neighbor}ProbeBody\end{frame}`);
 let sp=parseBeamerDeck(special.source,special.beamer);for(const frame of sp.frames.slice(0,2))special=setBeamerFrameFontSize(special.source,special.beamer,frame.id,14);
 const sr=await compile('overlay-and-fragile-font',special);assert.equal(sr.pages,4);assert.equal(sr.pageFrames[0],sr.pageFrames[1]);
 assert.equal(networkAttempts,0);results.push({name:'offline',ok:true,networkAttempts});
}finally{engine.close();await fs.writeFile(path.join(output,'report.json'),JSON.stringify(results,null,2));}
