import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {Worker as NodeWorker} from 'node:worker_threads';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {PDF_FONTS,pdfFontPreamble} from '../app/src/main/assets/font-catalog.mjs';import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
const require=createRequire(import.meta.url),{FontStore}=require('../desktop/fonts.cjs'),project=fileURLToPath(new URL('..',import.meta.url)),output=path.join(project,'tests/v14-fonts-tex');await fs.mkdir(output,{recursive:true});
class BrowserWorker{constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',e=>this.onerror?.({message:e.message}))}postMessage(data,transfer){this.thread.postMessage(data,transfer)}terminate(){this.thread.terminate()}}
globalThis.Worker=BrowserWorker;globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw Error('Network disabled');return new Response(await fs.readFile(fileURLToPath(url)),{status:200})};
const engine=new AxiomTeXEngine({timeoutMs:20000}),store=new FontStore({userDataPath:output,assetsPath:path.join(project,'app/src/main/assets')}),report=[];
try{
 for(const font of PDF_FONTS){
  const {resources}=await store.resources(font.id),source=String.raw`\documentclass{article}
\usepackage[T1]{fontenc}\usepackage[utf8]{inputenc}\usepackage{lmodern,amsmath,amssymb}
`+pdfFontPreamble(font.id)+String.raw`
\begin{document}
Reading mathematics and physics: AVATAR, office, affine, measure.
\textbf{A bold theorem.} \textit{An italic proof.} Accents: café, naïve, Gödel.
\[\int_0^1 x^2\,dx=\frac13,\qquad E=mc^2.\]
\end{document}`;
  const result=await engine.compile(source,{texResources:resources});if(!result.pdf||result.status!==0){await fs.writeFile(path.join(output,font.id+'.log'),result.log||'');throw Error(font.id+' did not compile: '+(result.log||'').slice(-1200))}await fs.rm(path.join(output,font.id+'.log'),{force:true});const pdf=path.join(output,font.id+'.pdf');await fs.writeFile(pdf,result.pdf);
  const actual=execFileSync('pdffonts',[pdf],{encoding:'utf8'}),text=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'});if(!text.includes('Reading mathematics')||!text.includes('café'))throw Error(font.id+' lost PDF text');const family=font.id==='lm-sans'?'LMSans':font.id==='lm-mono'?'LMMono':font.id==='lmodern'?'LMRoman':'TeXGyre'+font.name.replace('TeX Gyre ','');if(!actual.toLowerCase().includes(family.toLowerCase()))throw Error(font.id+' did not embed its selected face: '+actual);if(actual.split('\n').slice(2).filter(Boolean).some(line=>/\sno\s+(?:yes|no)\s+(?:yes|no)\s+\d/.test(line)))throw Error(font.id+' left a font unembedded');report.push({id:font.id,status:result.status,pdfBytes:result.pdf.length,textSelection:true,embeddedFonts:actual});console.log(font.id+' OK '+result.pdf.length+' bytes');
 }
 for(const id of ['tgtermes','lmodern','tgheros']){
  const {resources}=await store.resources('tgtermes'),source='\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern,tgtermes,tgheros,tgpagella}\n\\renewcommand{\\sfdefault}{cmss}\n'+pdfFontPreamble(id)+'\n\\begin{document}Selected interface font wins.\\end{document}',result=await engine.compile(source,{texResources:resources});if(result.status!==0||!result.pdf)throw Error('Full document font override failed: '+id+' '+result.log);const file=path.join(output,'source-override-'+id+'.pdf');await fs.writeFile(file,result.pdf);const fonts=execFileSync('pdffonts',[file],{encoding:'utf8'}),expected=id==='lmodern'?'LMRoman':id==='tgheros'?'TeXGyreHeros':'TeXGyreTermes';if(!fonts.includes(expected))throw Error('Source package order defeated '+id+': '+fonts);report.push({id:'source-override-'+id,status:0,pdfBytes:result.pdf.length,embeddedFonts:fonts});console.log('source-override-'+id+' OK');
 }
}finally{engine.close()}
await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
