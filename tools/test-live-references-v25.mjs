import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real PDFLaTeX, aux labels, PDF.js text and editor round-trip checks. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const root=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(root,'app/src/main/assets'),output=path.join(root,'tests/v25-live-references');fs.mkdirSync(output,{recursive:true});for(const name of ['failure.png','failure.txt'])fs.rmSync(path.join(output,name),{force:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/workspace.css"><link rel="stylesheet" href="/appearance.css"><style>body{display:block;padding:20px;overflow:auto}#surface{width:900px;height:850px;border:1px solid var(--line);display:flex;flex-direction:column}.label{padding:10px;font:13px Arial;border-bottom:1px solid var(--line)}#outside{position:fixed;right:20px;top:10px}</style><button id="outside">Outside editor</button><section id="surface"><div class="label">AxiomaTeX · Live references verification</div><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div></div></section><script type="module">
import {LiveEditor} from '/editor.mjs';import {analyzeLiveSource} from '/live-source.mjs';import {Typesetter,fragmentDocument} from '/typesetter.mjs';import {makeNoteDocument} from '/layout.mjs';import {getBeamerLivePreamble,beamerCompileSource} from '/beamer-typesetter.mjs';import {beamerTexResources} from '/bundled-tex-resources.mjs';
window.renderer=new Typesetter();window.currentPreamble='';window.editor=new LiveEditor(document.querySelector('#live'),{getPreamble:()=>window.currentPreamble,onChange:()=>{},onNeedRender:()=>{}});window.resources=await beamerTexResources();window.records=[];
window.pdfText=async bytes=>{const pdf=await renderer.openPDF(bytes),pages=[];for(let i=1;i<=pdf.numPages;i++)pages.push((await(await pdf.getPage(i)).getTextContent()).items.map(item=>item.str||'').join(' ').replace(/\s+/g,' ').trim());await pdf.destroy();return pages;};
window.renderSource=async(source,preamble='')=>{
 document.querySelector('#outside').focus();window.currentPreamble=preamble;editor.cache.clear();editor.setSource(source);const full=await renderer.engine.compile(makeNoteDocument(source,{extraPreamble:preamble}),{passes:2,texResources:resources});if(full.status!==0)throw Error(full.log);
 const tokens=analyzeLiveSource(source,preamble,editor.renderContext()).tokens.filter(t=>t.type!=='text'&&t.complete),groups=new Map(),texts=[];
 for(const t of tokens){if(!groups.has(t.preamble))groups.set(t.preamble,[]);groups.get(t.preamble).push(t);}
 for(const [context,tokens]of groups){const compiled=await renderer.engine.compile(fragmentDocument(tokens,context),{passes:1,aux:full.aux,texResources:resources});if(compiled.status!==0)throw Error(compiled.log);const pages=await pdfText(compiled.pdf);tokens.forEach((t,i)=>texts.push({command:t.command,source:t.source,text:pages[i]}));const images=await renderer.fragmentImages(tokens,context,full.aux,{texResources:resources});for(const [key,value]of images)editor.cache.set(key,value);}
 editor.paint(null);await Promise.all([...editor.el.querySelectorAll('img')].map(img=>img.decode()));const result={source,serialized:editor.serialize(),tokens:texts,fullText:await pdfText(full.pdf),aux:full.aux};records.push(result);return result;
};
window.testBeamer=async()=>{const deck=String.raw\`\\documentclass{beamer}
\\usepackage{amsmath}
\\begin{document}
\\begin{frame}{Forward reference}
See \\eqref{energy} on slide \\pageref{energy}; \\autoref{energy}.
\\end{frame}
\\begin{frame}{Energy}
\\setcounter{equation}{11}
\\begin{equation}E=mc^2\\label{energy}\\end{equation}
\\end{frame}
\\end{document}\`;const full=await renderer.engine.compile(beamerCompileSource({source:deck,title:'References'},{mapFrames:false}).source,{passes:2,texResources:resources});if(full.status!==0)throw Error(full.log);const body=String.raw\`See \\eqref{energy} on slide \\pageref{energy}; \\autoref{energy}.\`,preamble=getBeamerLivePreamble(deck),tokens=analyzeLiveSource(body,preamble).tokens.filter(t=>t.type!=='text');const result=await renderer.engine.compile(fragmentDocument(tokens,preamble),{passes:1,aux:full.aux,texResources:resources});if(result.status!==0)throw Error(result.log);return {full:await pdfText(full.pdf),fragments:await pdfText(result.pdf),aux:full.aux,log:result.log};};
await renderer.load();window.ready=true;</script>`;
// String.raw nested templates are escaped once above so this Node template
// remains literal, then unescaped for the browser module.
const browserHTML=html.replaceAll('\\`','`').replaceAll('\\\\','\\');
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('Content-Type','text/html');return res.end(browserHTML);}const file=path.resolve(assets,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']}),page=await browser.newPage({viewport:{width:1100,height:940}}),checks=[],errors=[];
page.on('pageerror',error=>errors.push(error.stack||String(error)));await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
try {
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,null,{timeout:90000});
 const source=String.raw`The Laplace transform of Equation \eqref{Bologna wtd} is given by the expression below. See \ref{Bologna wtd} on page \pageref{Bologna wtd}.
\setcounter{equation}{27}
\begin{equation}E=mc^2\label{Bologna wtd}\end{equation}
The formatted reference is \textbf{Equation \eqref{Bologna wtd}}. Inside math: $\eqref{Bologna wtd}$.
\section{Energy and momentum}\label{sec:energy}
See \nameref{sec:energy} and \autoref{sec:energy}; \ref*{sec:energy}.
\textcolor[HTML]{246080}{A colored reference: \eqref{Bologna wtd}}.
\url{https://example.test/a%20b?q=x_1} and \href{https://example.test/#a%20b}{Read \textbf{more}}.
50\% of \LaTeX{} prose.`;
 let result;
 await check('Standalone forward eqref/ref/pageref use full-note label values rather than fragment counters',async()=>{result=await page.evaluate(source=>renderSource(source,'\\usepackage{hyperref}'),source);assert.equal(result.serialized,source);assert.equal(result.tokens.find(t=>t.command==='eqref').text,'(28)');assert.equal(result.tokens.find(t=>t.command==='ref').text,'28');assert.equal(result.tokens.find(t=>t.command==='pageref').text,'1');});
 await check('Name, automatic, starred and nested references render through real package semantics',async()=>{assert.equal(result.tokens.find(t=>t.command==='nameref').text,'Energy and momentum');assert.equal(result.tokens.find(t=>t.command==='autoref').text,'section 1');assert.equal(result.tokens.find(t=>t.command==='ref'&&t.source.includes('*')).text,'1');assert.match(result.tokens.find(t=>t.command==='textbf').text,/Equation \(28\)/);assert.equal(result.tokens.find(t=>t.source==='$\\eqref{Bologna wtd}$').text,'(28)');});
 await check('Literal URLs, hyperlinks, text colors and escaped symbols render without corrupting source',async()=>{assert.match(result.tokens.find(t=>t.command==='url').text,/a%20b/);assert.equal(result.tokens.find(t=>t.command==='href').text,'Read more');assert.match(result.tokens.find(t=>t.command==='textcolor').text,/\(28\)/);assert.equal(result.tokens.find(t=>t.command==='%').text,'%');assert.equal(await page.locator('.formatted-text').count(),result.tokens.filter(t=>t.command&&t.command!=='section').length);await page.screenshot({path:path.join(output,'live-references.png')});});
 await check('Clicking a rendered reference exposes the exact editable source and preserves the note',async()=>{await page.locator('.formatted-text').filter({has:page.locator('img')}).first().click();assert.equal(await page.evaluate(()=>editor.serialize()),source);assert.ok((await page.locator('#live').textContent()).includes('\\eqref{Bologna wtd}'));});
 await check('Standard citations resolve actual bibliography labels outside math',async()=>{const source=String.raw`See \cite[Theorem 1]{euclid}.
\begin{thebibliography}{9}
\bibitem{euclid} Euclid. Elements.
\end{thebibliography}`;const result=await page.evaluate(source=>renderSource(source),source);assert.equal(result.tokens.find(t=>t.command==='cite').text,'[1, Theorem 1]');assert.equal(result.serialized,source);});
 await check('Natbib citations use complete-note bibliography labels and optional notes',async()=>{const source=String.raw`According to \citep[see][pp.~2--3]{smith} and \citet{smith}, the result follows. Author: \citeauthor{smith}; year: \citeyear{smith}.
\begin{thebibliography}{9}
\bibitem[Smith(2024)]{smith} Alice Smith. A paper. 2024.
\end{thebibliography}`;const result=await page.evaluate(source=>renderSource(source,'\\usepackage[authoryear]{natbib}'),source);assert.match(result.tokens.find(t=>t.command==='citep').text,/Smith, 2024/);assert.equal(result.tokens.find(t=>t.command==='citet').text,'Smith (2024)');assert.equal(result.tokens.find(t=>t.command==='citeauthor').text,'Smith');assert.equal(result.tokens.find(t=>t.command==='citeyear').text,'2024');assert.equal(result.serialized,source);});
 await check('Missing reference labels remain honest editable diagnostics instead of cached question marks',async()=>{const result=await page.evaluate(async()=>{const {analyzeLiveSource}=await import('/live-source.mjs');try{await renderer.fragmentImages(analyzeLiveSource('See \\eqref{missing}.').tokens.filter(t=>t.type!=='text'));return '';}catch(e){return e.message;}});assert.match(result,/unresolved reference/);});
 await check('Undefined natbib citations are not silently cached as question marks',async()=>{const result=await page.evaluate(async()=>{const {analyzeLiveSource}=await import('/live-source.mjs'),preamble='\\usepackage[authoryear]{natbib}';try{await renderer.fragmentImages(analyzeLiveSource('\\citep{missing}',preamble).tokens.filter(t=>t.type!=='text'),preamble);return '';}catch(e){return e.message;}});assert.match(result,/unresolved citation/);});
 await check('Beamer cross-frame references resolve from the deck auxiliary file',async()=>{const result=await page.evaluate(()=>testBeamer());fs.writeFileSync(path.join(output,'beamer-labels.json'),JSON.stringify(result,null,2));assert.deepEqual(result.fragments,['(12)','2','12']);assert.match(result.full[0],/See \(12\) on slide 2; 12\./);assert.ok(!/undefined references/.test(result.log));});
 fs.writeFileSync(path.join(output,'reference-results.json'),JSON.stringify(await page.evaluate(()=>records),null,2));assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,engine:'Bundled offline PDFLaTeX',network:'All non-local requests blocked'},null,2));console.log(JSON.stringify({passed:checks.length}));
} catch(error){fs.writeFileSync(path.join(output,'failure.txt'),String(error.stack||error)+'\n'+errors.join('\n'));await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
