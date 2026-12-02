import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {prepareNoteResources} from '../app/src/main/assets/note-resources.mjs';
import {makeNoteDocument} from '../app/src/main/assets/layout.mjs';
import {prepareMarkdownImport} from '../app/src/main/assets/markdown-import-core.mjs';
import {createEmbedResolver,makeEmbedReference,expandEmbedsForPDF} from '../app/src/main/assets/embed-model.mjs';
class BrowserWorker{
  constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}
  postMessage(data,transfer){this.thread.postMessage(data,transfer);}terminate(){this.thread.terminate();}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200});};
const out=new URL('../tests/v29-embed-engine/',import.meta.url);await fs.mkdir(out,{recursive:true});
const engine=new AxiomTeXEngine({timeoutMs:30000}),checks=[];
const native={ensurePackages:async names=>{assert.ok(!names.includes('hyperref'),'The bundled link resources must not trigger a download.');return{ok:true,requested:names.map(name=>({name,status:'bundled'})),texResources:[],errors:[]};}},baseResources=await prepareNoteResources([],'lmodern',{native});
async function compile(name,source,preamble='',files={}){
  const tex=makeNoteDocument(source,{title:'Current embedded content',extraPreamble:preamble,pdfSettings:{paper:'a4',fontSize:12}});await fs.writeFile(new URL(name+'.tex',out),tex);
  const {texResources}=preamble.includes('hyperref')?await prepareNoteResources(['hyperref'],'lmodern',{native}):baseResources;
  const result=await engine.compile(tex,{files,texResources});await fs.writeFile(new URL(name+'.log',out),result.log);assert.equal(result.status,0,result.log);assert.doesNotMatch(result.log,/Undefined control sequence|LaTeX Error/);
  await fs.writeFile(new URL(name+'.pdf',out),result.pdf);const text=execFileSync('pdftotext',[fileURLToPath(new URL(name+'.pdf',out)),'-'],{encoding:'utf8'});await fs.writeFile(new URL(name+'.txt',out),text);
  checks.push({name,pdfBytes:result.pdf.length,overfullBoxes:(result.log.match(/Overfull \\hbox/g)||[]).length});return {...result,text};
}
try{
  const sourceNote={id:'a',title:'Source note',source:String.raw`Inherited prose and $x^2+y^2=z^2$.
\typeout{AXIOM EMBED FAMILY \csname f@family\endcsname SIZE \csname f@size\endcsname}
\typeout{AXIOM EMBED COLOR \csname current@color\endcsname}
An embedded footnote\footnote{A complete local footnote.} stays readable.`},resolver=createEmbedResolver({notes:[sourceNote]}),host=String.raw`\sffamily\large
Host before, with an inherited sans-serif font.
![[Source note|Editable heading & evidence_1]]{pdf=include}
\typeout{AXIOM HOST COLOR \csname current@color\endcsname}
Host after, with its original color.`,expanded=expandEmbedsForPDF(host,{resolver}),styled=await compile('dashed-gray-editable-heading',expanded.source,expanded.preamble);
  assert.equal(expanded.ok,true);assert.match(styled.text,/Editable heading & evidence/);assert.doesNotMatch(styled.text,/Embedded:/);assert.match(styled.log,/AXIOM EMBED FAMILY lmss\s*SIZE 14\.4/);assert.match(styled.log,/AXIOM EMBED COLOR 0\.30? g 0\.30? G/);assert.match(styled.log,/AXIOM HOST COLOR 0 g 0 G/);assert.match(styled.text,/A complete local footnote/);
  assert.doesNotMatch(styled.log,/Overfull \\hbox/);

  const longHeading='A carefully chosen editable heading '.repeat(8).trim(),long=expandEmbedsForPDF(makeEmbedReference({target:'Source note',alias:longHeading,pdf:'include'})+'\n'+makeEmbedReference({target:'Source note',alias:'W'.repeat(400),pdf:'include'}),{resolver}),longPDF=await compile('long-wrapping-headings',long.source,long.preamble);
  assert.match(longPDF.text,/carefully chosen editable heading/);assert.doesNotMatch(longPDF.log,/Overfull \\hbox/);

  const punctuation={id:'literal',title:'Budget 50% & $5 #1_2 ~^ \\ {literal}',source:'ESCAPING SUCCEEDED',markdownImport:{path:'Plain.md'}},escaped=expandEmbedsForPDF('![[Plain]]{pdf=include}',{resolver:createEmbedResolver({notes:[punctuation]})}),escapedPDF=await compile('literal-title-punctuation',escaped.source,escaped.preamble);
  assert.match(escapedPDF.text,/Budget 50% & \$5/);assert.match(escapedPDF.text,/ESCAPING SUCCEEDED/);

  const nodes=[{id:'a',title:'A',source:'![[B]]{pdf=include}\n![[C]]{pdf=include}'},{id:'b',title:'B',preamble:'\\newtheorem{result}{Theorem}',source:'\\begin{result}FIRST THEOREM BODY\\end{result}'},{id:'c',title:'C',preamble:'\\newtheorem{result}{Lemma}',source:'\\begin{result}CONFLICTING LEMMA BODY\\end{result}'}],nested=expandEmbedsForPDF('![[A]]{pdf=include}',{resolver:createEmbedResolver({notes:nodes})});
  assert.equal(nested.ok,false);assert.ok(nested.issues.some(issue=>issue.code==='definition-conflict'));const conflictPDF=await compile('nested-theorem-conflict',nested.source,nested.preamble);assert.match(conflictPDF.text,/Theorem 1/);assert.match(conflictPDF.text,/FIRST THEOREM BODY/);assert.doesNotMatch(conflictPDF.text,/CONFLICTING LEMMA BODY|Lemma 1/);
  nodes[2].preamble=nodes[1].preamble;nodes[2].source='\\begin{result}SECOND THEOREM BODY\\end{result}';const identical=expandEmbedsForPDF('![[A]]{pdf=include}',{resolver:createEmbedResolver({notes:nodes})}),identicalPDF=await compile('nested-identical-theorems',identical.source,identical.preamble);assert.equal(identical.ok,true);assert.match(identicalPDF.text,/Theorem 1/);assert.match(identicalPDF.text,/Theorem 2/);

  const custom=expandEmbedsForPDF('\\documentclass{article}\n\\begin{document}\n![[Custom]]{pdf=include}\n\\end{document}',{resolver:createEmbedResolver({notes:[{id:'custom',title:'Custom',source:'CUSTOM DOCUMENT BODY'}]})});assert.match(custom.preamble,/usepackage\{xcolor\}/);const customPDF=await compile('custom-document-color-support',custom.source,custom.preamble);assert.match(customPDF.text,/CUSTOM DOCUMENT BODY/);

  const markdown=String.raw`---
title: Linked Markdown compatibility
aliases: ["A, B", 'Reference note']
tags: [research, topic/subtopic]
---
# Current heading
**Bold**, *italic*, ==marked== and mathematics $E=mc^2$.

> [!note]- Outer callout
> A complete nested explanation.
> > [!tip]+ Inner callout
> > Inside detail with $x_1$.

| Left | Center | Right |
| :--- | :---: | ---: |
| A | **B** | $3$ |
| first | second | third |

- [ ] Unfinished task
- [x] Finished task

Inline^[A formatted **footnote** with $y$.] and named[^detail].

[^detail]: Named footnote.
  Continued explanation.

Before %%
# SECRET COMMENT HEADING

![[SECRET TARGET]]
%% after.

![Reference image][figure]

[figure]: diagram.png

<https://example.invalid/page>
`;
  let id=0;const imported=prepareMarkdownImport({id:()=>String(++id),files:[{path:'Compatibility.md',source:markdown}],attachments:[{path:'diagram.png'}],attachmentPaths:{'diagram.png':'attachments/diagram.png'}}).notes[0];
  const markdownPDF=await compile('markdown-common-constructs',imported.source,imported.preamble,{'attachments/diagram.png':await fs.readFile(new URL('../desktop/icon.png',import.meta.url))});
  for(const phrase of ['Current heading','Outer callout','Inner callout','Unfinished task','Finished task','Named footnote','Continued explanation','Reference image'])assert.ok(markdownPDF.text.includes(phrase),phrase+' missing');assert.doesNotMatch(markdownPDF.text,/SECRET COMMENT|SECRET TARGET/);assert.doesNotMatch(markdownPDF.log,/Overfull \\hbox/);assert.equal(imported.markdownImport.original,markdown);

  for(const name of ['dashed-gray-editable-heading','long-wrapping-headings','markdown-common-constructs'])execFileSync('pdftoppm',['-f','1','-singlefile','-scale-to','1400','-png',fileURLToPath(new URL(name+'.pdf',out)),fileURLToPath(new URL(name,out))]);
  await fs.writeFile(new URL('report.json',out),JSON.stringify({ok:true,engine:'bundled PDFLaTeX',network:false,checks},null,2));console.log(JSON.stringify({ok:true,checks},null,2));
}finally{engine.close();}
