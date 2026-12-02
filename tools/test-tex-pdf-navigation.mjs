import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {makeNavigableNoteDocument} from '../app/src/main/assets/layout.mjs';
import {navigationRegions,locatePDFSource} from '../app/src/main/assets/pdf-navigation.mjs';

class BrowserWorker {
  constructor(url) {
    this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});
    this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));
  }
  postMessage(data,transfer){this.thread.postMessage(data,transfer);}
  terminate(){this.thread.terminate();}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>new Response(await fs.readFile(fileURLToPath(url)),{status:200});
const output=new URL('../tests/v13-pdf-navigation-tex/',import.meta.url);await fs.mkdir(output,{recursive:true});
const engine=new AxiomTeXEngine({timeoutMs:25000}),rows=[];
const cases=[
  ['repeated-alias',String.raw`First repeated word with [[Outer measure and its properties|(Lebesgue) Outer Measure]].

Second repeated word appears here.

Third repeated word appears here.`,{}],
  ['math-and-headings',String.raw`\section{Energy and momentum}
The inline relation $E=mc^2$ and the inline relation \(p=mv\) are useful.
\begin{align*}
E &= \frac12 mq^2+\frac12kq^2\\
\nabla\cdot\mathbf E &= \rho/\epsilon_0
\end{align*}
\begin{theorem}[A useful fact]
The repeated word lives inside a theorem. \emph{Emphasized text} and \textbf{bold text}.
\end{theorem}
\begin{proof}
Another repeated word occurs here. Hence $x^2\ge0$.
\end{proof}`,{}],
  ['macros-verbatim',String.raw`\newcommand{\R}{\mathbb R}
\newcommand{\named}[1]{\textbf{#1}}
Some \named{named words} and $x\in\R$. \LaTeX continues.
\begin{verbatim}
Source $literal$ and repeated word.
\end{verbatim}
\verb|inline $literal$ code| followed by prose.`,{}],
  ['full-document',String.raw`\documentclass{article}
\usepackage{amsmath}
\title{Imported document}
\begin{document}
\maketitle
\section{Imported heading}
First repeated word.\footnote{A footnote with a repeated word.}
\newpage\pagenumbering{roman}
Second repeated word is on another physical page.
\end{document}`,{}],
  ['spacing-landscape',String.raw`\section{A wider experiment}
First repeated word.\\
Second repeated word.
\begin{equation}a^2+b^2=c^2\end{equation}
Final prose.`,{pdfSettings:{paper:'a4',orientation:'landscape',fontSize:17,lineSpacing:1.75,margins:{top:23,bottom:24,left:25,right:26}}}],
  ['hyphenated-page-boundary',Array.from({length:34},(_,i)=>`Paragraph ${i+1}. A repeated word occurs with a long incomprehensibility phenomenon in ordinary mathematical prose.`).join('\n\n'),{pdfSettings:{paper:'a6',fontSize:12,lineSpacing:1.5}}],
];
function bounds(file) {
  const result=spawnSync('pdftotext',['-bbox',file,'-'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  return result.stdout.slice(result.stdout.indexOf('<body>'));
}
function assertSameBounds(first,second,name) {
  const read=value=>[...value.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)].map(match=>({width:Number(match[1]),height:Number(match[2]),words:[...match[3].matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([\s\S]*?)<\/word>/g)].map(row=>({box:row.slice(1,5).map(Number),text:row[5]}))}));
  const a=read(first),b=read(second);assert.equal(a.length,b.length,name+' page count');
  for(let page=0;page<a.length;page++) {
    assert.equal(a[page].width,b[page].width);assert.equal(a[page].height,b[page].height);
    const remaining=b[page].words.slice();assert.equal(a[page].words.length,remaining.length);
    for(const word of a[page].words) {
      const index=remaining.findIndex(other=>word.text===other.text&&word.box.every((n,i)=>Math.abs(n-other.box[i])<.03));
      assert.ok(index>=0,name+' changed word geometry '+JSON.stringify(word));remaining.splice(index,1);
    }
  }
}
try {
  for(const [name,source,options] of cases) {
    const document=makeNavigableNoteDocument(source,options),start=performance.now();
    const plain=await engine.compile(document.plain),marked=await engine.compile(document.tex);
    await fs.writeFile(new URL(name+'-plain.tex',output),document.plain);await fs.writeFile(new URL(name+'-marked.tex',output),document.tex);
    await fs.writeFile(new URL(name+'-marked.log',output),marked.log);
    assert.equal(plain.status,0,plain.log);assert.equal(marked.status,0,marked.log);
    const originalFile=fileURLToPath(new URL(name+'-plain.pdf',output)),markedFile=fileURLToPath(new URL(name+'-marked.pdf',output));
    await fs.writeFile(originalFile,plain.pdf);await fs.writeFile(markedFile,marked.pdf);
    await fs.writeFile(new URL(name+'.axmap',output),marked.positions);
    assertSameBounds(bounds(markedFile),bounds(originalFile),name);
    const navigation={...document.sourceMap,positions:marked.positions},regions=navigationRegions(navigation);
    assert.ok(regions.length>0,'No source regions');
    let checked=0;
    for(const region of regions) {
      const {entry,start:a,end:b}=region;
      if(entry.kind!=='text'||a.page!==b.page||Math.abs(a.y-b.y)>1||(!region.endOnly&&Math.abs(a.x-b.x)<1))continue;
      const found=locatePDFSource(regions,{page:a.page,x:region.endOnly?b.x-.5:(a.x+b.x)/2,y:a.y+3,text:entry.expected,fontHeight:12});
      assert.equal(found?.start,entry.start,'The actual occurrence must be selected: '+name+' '+entry.expected);
      assert.equal(found?.end,entry.end);checked++;
    }
    assert.ok(checked>3);
    rows.push({name,ok:true,sourceRegions:regions.length,locatedWords:checked,ms:Math.round(performance.now()-start)});
    console.log(JSON.stringify(rows.at(-1)));
  }
} finally {
  engine.close();await fs.writeFile(new URL('verification.json',output),JSON.stringify(rows,null,2)+'\n');
}
