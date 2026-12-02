import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {compileBeamerDeck} from '../app/src/main/assets/beamer-typesetter.mjs';
import {parseBeamerDeck,updateBeamerSettings} from '../app/src/main/assets/beamer-model.mjs';
class BrowserWorker {
 constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',e=>this.onerror?.({message:e.message}));}
 postMessage(data,transfer){this.thread.postMessage(data,transfer)} terminate(){this.thread.terminate()}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200})};
const out=new URL('../tests/v20-project-files/',import.meta.url);await fs.mkdir(out,{recursive:true});
const resources=[
 {path:'texmf/axiom-vault/researchclass.cls',bytes:new TextEncoder().encode(String.raw`\NeedsTeXFormat{LaTeX2e}\ProvidesClass{researchclass}[2026/09/26 local class]\LoadClass{article}\newcommand{\classmark}{Custom class active}`)},
 {path:'texmf/axiom-vault/researchstyle.sty',bytes:new TextEncoder().encode(String.raw`\NeedsTeXFormat{LaTeX2e}\ProvidesPackage{researchstyle}[2026/09/26 local style]\newcommand{\stylemark}{Custom style active}\newcommand{\Rspace}{\mathbb{R}}`)},
 {path:'texmf/axiom-vault/references.bib',bytes:new TextEncoder().encode('@book{newton1687,author={Isaac Newton},title={Mathematical Principles of Natural Philosophy},publisher={Royal Society},year={1687}}\n@article{einstein1905,author={Albert Einstein},title={On the Electrodynamics of Moving Bodies},journal={Annalen der Physik},year={1905},volume={17},pages={891--921}}')},
];
const source=String.raw`\documentclass{researchclass}
\usepackage{amsmath,amssymb,researchstyle}
\begin{document}
\classmark. \stylemark. This is $\Rspace$.
Newton's work~\cite{newton1687} and Einstein's work~\cite{einstein1905}.
\bibliographystyle{plain}
\bibliography{references}
\end{document}`;
const engine=new AxiomTeXEngine({timeoutMs:25000});const results=[];
async function run(name,input,texResources=resources){const result=await engine.compile(input,{texResources});await fs.writeFile(new URL(name+'.log',out),result.log);if(result.pdf)await fs.writeFile(new URL(name+'.pdf',out),result.pdf);results.push({name,status:result.status,bibliographyStatus:result.bibliographyStatus,pdfBytes:result.pdf?.length||0});return result;}
try {
 const result=await run('custom-class-style-bibtex',source);assert.equal(result.status,0,result.log);assert.equal(result.bibliographyStatus,0,result.bibliographyLog);
 const text=execFileSync('pdftotext',[fileURLToPath(new URL('custom-class-style-bibtex.pdf',out)),'-'],{encoding:'utf8'});
 for(const phrase of ['Custom class active','Custom style active','Isaac Newton','Albert Einstein','Mathematical Principles','1687','1905'])assert.ok(text.includes(phrase),phrase+' missing: '+text);
 assert.ok(!text.includes('[?]'));assert.match(result.aux,/\\bibcite\{newton1687\}\{2\}/);
 const nat=await run('natbib-citations',source.replace('amsmath,amssymb,researchstyle','amsmath,amssymb,researchstyle,natbib').replace(/\\cite\{/g,'\\citet{').replace('{plain}','{plainnat}'));assert.equal(nat.status,0,nat.log);assert.equal(nat.bibliographyStatus,0,nat.log);
 const absent=await run('missing-bibliography',source,resources.filter(file=>!file.path.endsWith('.bib')));assert.equal(absent.status,2);assert.equal(absent.pdf,null);assert.match(absent.log,/references/);
 const brokenResources=resources.map(file=>file.path.endsWith('.bib')?{...file,bytes:new TextEncoder().encode('@book{bad, author = {Unclosed}, title={Broken')}:file);
 const broken=await run('malformed-bibliography',source,brokenResources);assert.equal(broken.status,2);assert.equal(broken.pdf,null);assert.ok(broken.bibliographyLog.length>30);
 const changed=await run('database-changes',source,resources.map(file=>file.path.endsWith('.bib')?{...file,bytes:new TextEncoder().encode(new TextDecoder().decode(file.bytes).replace('Mathematical Principles of Natural Philosophy','Updated database title'))}:file));assert.equal(changed.status,0,changed.log);
 const changedText=execFileSync('pdftotext',[fileURLToPath(new URL('database-changes.pdf',out)),'-'],{encoding:'utf8'});assert.match(changedText,/Updated database title/);assert.doesNotMatch(changedText,/Mathematical Principles/);
 const isolated=await run('resource-isolation',source,[]);assert.notEqual(isolated.status,0);assert.match(isolated.log,/researchclass/);
 const recovery=await run('recovery',source);assert.equal(recovery.status,0,recovery.log);
 const ordinary=await run('ordinary-document',String.raw`\documentclass{article}\begin{document}No bibliography.\end{document}`,[]);assert.equal(ordinary.status,0,ordinary.log);assert.equal(ordinary.bibliographyStatus,null);
 const seed=await engine.compile(String.raw`\documentclass{article}\begin{document}Reference~\cite{newton1687}.\end{document}`,{passes:1,aux:result.aux});assert.equal(seed.status,0,seed.log);assert.equal(seed.bibliographyStatus,null,'An isolated Live fragment must not rerun bibliography processing for its full-note aux seed.');
 const customSlides={path:'texmf/axiom-vault/researchslides.cls',bytes:new TextEncoder().encode(String.raw`\NeedsTeXFormat{LaTeX2e}\ProvidesClass{researchslides}[Custom presentation]\DeclareOption*{\PassOptionsToClass{\CurrentOption}{beamer}}\ProcessOptions\relax\LoadClass{beamer}\newcommand{\classmark}{Custom Beamer class active}`)};
 const deckSource=String.raw`\documentclass[aspectratio=169]{researchslides}
\usepackage{researchstyle}
\begin{document}
\begin{frame}{Research}
\classmark. \stylemark. Newton~\cite{newton1687}.
\end{frame}
\begin{frame}{References}
\bibliographystyle{plain}
\bibliography{references}
\end{frame}
\end{document}`;
 const deck={id:'research-deck',title:'Research deck',source:deckSource,beamer:parseBeamerDeck(deckSource).beamer};
 const styled=updateBeamerSettings(deck.source,deck.beamer,{fontSize:12});Object.assign(deck,styled);
 const adapter={document:(source,options)=>engine.compile(source.plain||source,options)};
 const presentation=await compileBeamerDeck(adapter,deck,{providedResources:[...resources,customSlides],native:{ensurePackages:async names=>({ok:true,requested:names.map(name=>({name,status:'bundled'})),texResources:[],errors:[]})}});
 await fs.writeFile(new URL('custom-beamer-class-style-bibtex.log',out),presentation.log);assert.equal(presentation.status,0,presentation.log);assert.equal(presentation.bibliographyStatus,0,presentation.log);
 await fs.writeFile(new URL('custom-beamer-class-style-bibtex.pdf',out),presentation.pdf);const slideText=execFileSync('pdftotext',[fileURLToPath(new URL('custom-beamer-class-style-bibtex.pdf',out)),'-'],{encoding:'utf8'});
 for(const phrase of ['Custom Beamer class active','Custom style active','Isaac Newton','Mathematical Principles'])assert.ok(slideText.includes(phrase),phrase+' missing from slides: '+slideText);
 assert.equal(presentation.pageFrames.length,2);results.push({name:'custom-beamer-class-style-bibtex',status:presentation.status,bibliographyStatus:presentation.bibliographyStatus,pdfBytes:presentation.pdf.length,pageFrames:presentation.pageFrames.length});
 await fs.writeFile(new URL('results.json',out),JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));
}finally{engine.close();}
