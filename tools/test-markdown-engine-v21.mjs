import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {prepareMarkdownImport} from '../app/src/main/assets/markdown-import-core.mjs';
import {prepareNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',e=>this.onerror?.({message:e.message}));}postMessage(data,transfer){this.thread.postMessage(data,transfer)}terminate(){this.thread.terminate()}}
globalThis.Worker=BrowserWorker;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200});};
const markdown=String.raw`---
aliases: [Physics]
tags: [physics, math]
---
# Conservation with **[[Other|a linked note]]**

We retain **bold emphasis**, *italic emphasis*, and 50% confidence. Inline $E=mc^2$ and \(p=mv\). Also wrapped $x_{n}
+y$ and \(a_{n}
+b\).

> [!theorem] Energy identity
> For a massive particle,
> $$E^2 = p^2c^2 + m^2c^4.$$

1. Use the identity.
   - Retain a nested list.
2. Check the limit.

| Quantity | Meaning |
| --- | --- |
| $E$ | Energy |
| $m$ | Mass |

\begin{align*}
x &= y + 1 \\
y &= 2.
\end{align*}

See the footnote[^detail], the [reference](https://example.com/page?q=1&x=2), and code below.

[^detail]: Retained footnote content.

~~~text
Code keeps its _underscores_ and # symbols.
~~~

![A centered figure](figure.png)
`;
const pngBytes=await fs.readFile(new URL('../desktop/icon.png',import.meta.url));
let serial=0;const result=prepareMarkdownImport({id:()=>String(++serial),files:[{path:'Course/Physics.md',source:markdown},{path:'Other.md',source:'# Other note\nReturn to [[Physics]].'}],attachments:[{path:'Course/figure.png'}],attachmentPaths:{'Course/figure.png':'attachments/figure.png'}});
const out=new URL('../tests/v21-markdown-engine/',import.meta.url);await fs.mkdir(out,{recursive:true});const engine=new AxiomTeXEngine({timeoutMs:30000});const checks=[];
try{for(const note of result.notes){const name=note.title.replace(/[^A-Za-z0-9]/g,'-'),tex=makeNoteDocument(note.source,{title:note.title,extraPreamble:note.preamble,pdfSettings:{paper:'a4',fontSize:12}});await fs.writeFile(new URL(name+'.tex',out),tex);const {texResources,packageResult}=await prepareNoteResources(note.preamble.includes('hyperref')?['hyperref']:[],'lmodern',{native:{ensurePackages:async names=>{assert.ok(!names.includes('hyperref'),'Bundled hyperref must not trigger a download');return {ok:true,requested:names.map(name=>({name,status:'bundled'})),texResources:[],errors:[]};}}});const compiled=await engine.compile(tex,{files:{'attachments/figure.png':pngBytes},texResources});await fs.writeFile(new URL(name+'.log',out),compiled.log);assert.equal(compiled.status,0,compiled.log);await fs.writeFile(new URL(name+'.pdf',out),compiled.pdf);const text=execFileSync('pdftotext',[fileURLToPath(new URL(name+'.pdf',out)),'-'],{encoding:'utf8'});await fs.writeFile(new URL(name+'.txt',out),text);if(name.includes('Physics')){for(const phrase of ['linked note','bold emphasis','italic emphasis','Energy identity','Retained footnote content','centered figure','underscores'])assert.ok(text.includes(phrase),phrase+' absent from PDF: '+text);assert.ok(!text.includes('[['));assert.ok(!/Undefined control sequence|LaTeX Error/.test(compiled.log));}checks.push({note:note.title,pdfBytes:compiled.pdf.length,pages:compiled.log.match(/Output written.*?(\d+) page/)?.[1]||'',callouts:note.callouts?.length||0});}await fs.writeFile(new URL('report.json',out),JSON.stringify({checks,warnings:result.warnings},null,2));console.log(JSON.stringify({checks,warnings:result.warnings},null,2));}finally{engine.close();}
