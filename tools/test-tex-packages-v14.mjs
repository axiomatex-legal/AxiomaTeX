// Real embedded PDFLaTeX checks. Clean caches download verified TeX packages;
// subsequent runs can reuse the downloaded resource files without internet.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {Worker as NodeWorker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {AxiomTeXEngine} from '../app/src/main/assets/tex/engine.mjs';
import {fragmentDocument} from '../app/src/main/assets/typesetter.mjs';
import {makeNavigableNoteDocument} from '../app/src/main/assets/layout.mjs';
const require=createRequire(import.meta.url),{TexPackageManager}=require('../desktop/tex-packages.cjs');
const project=fileURLToPath(new URL('../',import.meta.url)),output=path.join(project,'tests/v14-packages');await fs.mkdir(output,{recursive:true});
const manager=new TexPackageManager({root:process.env.AXIOM_PACKAGE_TEST_CACHE||path.join(os.tmpdir(),'axiom-v14-real-package-cache'),builtInIndexPath:path.join(project,'app/src/main/assets/tex/tex-index.json')});
const install=await manager.ensurePackages(['amsmath','csquotes','tikz','siunitx','hyperref']);
await fs.writeFile(path.join(output,'installation.json'),JSON.stringify({...install,folder:'temporary test cache',texResources:install.texResources.map(x=>({path:x.path,bytes:Buffer.byteLength(x.base64,'base64')}))},null,2));
assert.equal(install.ok,true,JSON.stringify(install.errors));
class BrowserWorker {
  constructor(url){this.thread=new NodeWorker(`const {parentPort,workerData}=require('node:worker_threads');global.self=global;global.fetch=undefined;self.postMessage=(...args)=>parentPort.postMessage(...args);parentPort.on('message',data=>self.onmessage({data}));require(workerData);`,{eval:true,workerData:fileURLToPath(url)});this.thread.on('message',data=>this.onmessage?.({data}));this.thread.on('error',error=>this.onerror?.({message:error.message}));}
  postMessage(data,transfer){this.thread.postMessage(data,transfer);}
  terminate(){this.thread.terminate();}
}
globalThis.Worker=BrowserWorker;
globalThis.fetch=async url=>{if(new URL(url).protocol!=='file:')throw new Error('Compiler network disabled');return new Response(await fs.readFile(fileURLToPath(url)));};
const engine=new AxiomTeXEngine({timeoutMs:30000}),results=[];
const quotes=String.raw`\documentclass{article}\usepackage[T1]{fontenc}\usepackage{lmodern}\usepackage{csquotes}\begin{document}\enquote{This text uses a downloaded package.}\end{document}`;
const linked=makeNavigableNoteDocument(String.raw`\documentclass{article}
\usepackage[colorlinks=true,linkcolor=blue,urlcolor=blue]{hyperref}
\begin{document}
\section{A reference}\label{sec:ref}
See Section~\ref{sec:ref} and \href{https://tug.org/}{the TeX Users Group}.
An ordinary URL: \url{https://tug.org/texlive/}.
\end{document}`);
const linkedFragment=fragmentDocument([{type:'environment',source:String.raw`\begin{proof}See \href{https://tug.org/}{the TeX Users Group} and [[A linked theorem|this theorem]]. Therefore $x^2\ge0$.\end{proof}`}],String.raw`\usepackage[colorlinks=true,urlcolor=blue]{hyperref}`);
const cases=[
  ['downloaded-csquotes',quotes,{texResources:install.texResources},0],
  ['downloaded-tikz',String.raw`\documentclass{article}\usepackage{tikz}\usetikzlibrary{arrows.meta,calc,decorations.pathmorphing}\begin{document}\begin{tikzpicture}\draw[-{Latex}] (0,0)--(3,0) node[right] {$x$};\draw[decorate,decoration={snake}] (0,0)--(0,2);\draw[blue,thick] plot[domain=0:3,samples=30] (\x,{sin(\x r)});\end{tikzpicture}\end{document}`,{texResources:install.texResources},0],
  ['bundled-siunitx',String.raw`\documentclass{article}\usepackage{siunitx}\begin{document}\qty{9.81}{\metre\per\second\squared}\end{document}`,{},0],
  ['downloaded-hyperref',linked.plain,{texResources:install.texResources},0],
  ['hyperref-source-navigation',linked.tex,{texResources:install.texResources},0],
  ['hyperref-live-fragment',linkedFragment,{texResources:install.texResources},0],
  ['resource-isolation',quotes,{},1],
  ['recovery',quotes,{texResources:install.texResources},0],
  ['immutable-builtins',String.raw`\documentclass{article}\usepackage{amsmath}\begin{document}\begin{align}a&=b\end{align}\end{document}`,{texResources:[{path:'texmf/tex/latex/amsmath/amsmath.sty',base64:Buffer.from(String.raw`\errmessage{UNSAFE OVERRIDE LOADED}`).toString('base64')}]},0],
  ['format-rejection',quotes,{texResources:[{path:'texmf/web2c/pdflatex.fmt',base64:'YQ=='}]},-254],
];
try {
  for(const [name,source,options,status] of cases){const start=Date.now(),result=await engine.compile(source,options);await fs.writeFile(path.join(output,name+'.log'),result.log);if(result.pdf)await fs.writeFile(path.join(output,name+'.pdf'),result.pdf);const row={name,status:result.status,expected:status,bytes:result.pdf?.length||0,ms:Date.now()-start};results.push(row);console.log(JSON.stringify(row));assert.equal(result.status,status,result.log);if(status===0)assert.ok(result.pdf.length>1000);}
}finally{engine.close();await fs.writeFile(path.join(output,'engine-results.json'),JSON.stringify(results,null,2));}
