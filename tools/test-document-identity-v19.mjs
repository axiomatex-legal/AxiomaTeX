import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {documentIdentityPreamble,normalizeDocumentIdentity,readDocumentIdentity} from '../app/src/main/assets/document-identity.mjs';
import {beamerTexResources} from '../app/src/main/assets/beamer-typesetter.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),output=path.join(root,'tests/v19-identity');await fs.mkdir(output,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}}
globalThis.Worker=BrowserWorker;let networkAttempts=0;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:'){networkAttempts++;throw Error('Network disabled for offline test');}return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:45000}),records=[];let texResources;
async function compile(name,source,options={}){
 const r=await engine.compile(source,{passes:2,texResources,...options});await fs.writeFile(path.join(output,name+'.tex'),source);await fs.writeFile(path.join(output,name+'.log'),r.log||'');
 assert.equal(r.status,0,name+': '+r.log);assert.ok(r.pdf?.length>1000);await fs.writeFile(path.join(output,name+'.pdf'),r.pdf);
 const record={name,status:r.status,pdfBytes:r.pdf.length,errors:(r.log.match(/^!.*$/gm)||[])};records.push(record);console.log(JSON.stringify(record));return r;
}
const mark={enabled:true,text:'AXIOMA PRIVATE',opacity:.19,fontSize:48,angle:30,pages:'all'},identity=normalizeDocumentIdentity({watermark:mark});
const body=String.raw`ProbeBody with $E=mc^2$ and a footnote\footnote{ProbeFootnote retained.}.
\begin{tikzpicture}\fill[blue,opacity=.4] (0,0) rectangle (2,.4);\end{tikzpicture}
\begin{custom}ProbeTheorem is true.\end{custom}
\newpage
ProbeSecond page.`;
const preamble=String.raw`\usepackage{tikz}
\newcommand{\Preserved}{This macro stays.}
\newtheorem{custom}[theorem]{Custom}`;
try{
 const resources=texResources=await beamerTexResources();
 for(const mode of ['light','dark']){
  const paper=mode==='dark'?'#20282b':'#ffffff',pdfAppearance={paperColor:paper,textColorMode:'auto'};
  await compile('note-'+mode+'-baseline',makeNoteDocument(body,{title:'ProbeTitle',extraPreamble:preamble,pdfAppearance}));
  await compile('note-'+mode+'-watermark',makeNoteDocument(body,{title:'ProbeTitle',extraPreamble:preamble,pdfAppearance,documentIdentity:identity}));
  const common=String.raw`\documentclass[aspectratio=169]{beamer}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usefonttheme{professionalfonts}
\usepackage{tikz}
\setbeamertemplate{navigation symbols}{}
\setbeamercolor{background canvas}{bg=`+(mode==='dark'?'black':'white')+'}\n'+String.raw`\setbeamercolor{normal text}{fg=`+(mode==='dark'?'white':'black')+'}\n';
  const frames=String.raw`\begin{document}
\begin{frame}{ProbeTitle}ProbeBody with $E=mc^2$.\footnote{ProbeFootnote retained.}
\begin{tikzpicture}\fill[blue,opacity=.4] (0,0) rectangle (2,.4);\end{tikzpicture}
\end{frame}
\begin{frame}{ProbeNext}ProbeSecond page.\end{frame}
\end{document}`;
  await compile('beamer-'+mode+'-baseline',common+frames,{texResources:resources});
  await compile('beamer-'+mode+'-watermark',common+documentIdentityPreamble(identity,{paperColor:paper,includeAuthor:false})+'\n'+frames,{texResources:resources});
 }
 const author=normalizeDocumentIdentity({author:{enabled:true,names:'A & B_1',affiliation:'Research #1',date:'2026',align:'left',titleSize:20,titleFont:'serif'},watermark:{...mark,pages:'first'}});
 const source=makeNoteDocument(body,{title:'ProbeTitle',extraPreamble:preamble,documentIdentity:author});
 assert.deepEqual(readDocumentIdentity(source),author);
 await compile('author-and-first-page',source);
 const changed=normalizeDocumentIdentity({...author,author:{...author.author,names:'New author'}});
 const reimport=makeNoteDocument(source,{title:'ProbeTitle',documentIdentity:changed});
 assert.match(reimport,/\\newcommand\{\\Preserved\}/);await compile('reimport-author-change',reimport);
 await compile('live-shared-theorem',fragmentDocument([{type:'environment',source:String.raw`\begin{custom}ProbeTheorem is true.\end{custom}`}],preamble));
 execFileSync('python',[path.join(root,'tools/verify-document-identity-pdfs.py'),output],{stdio:'inherit'});
 assert.equal(networkAttempts,0);records.push({networkAttempts});
}finally{engine.close();await fs.writeFile(path.join(output,'report.json'),JSON.stringify(records,null,2));}
