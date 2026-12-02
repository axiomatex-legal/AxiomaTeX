import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const root=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(root,'app/src/main/assets'),output=path.join(root,'tests/v19-pdf-sync');
await fsp.mkdir(output,{recursive:true});
const html='<!doctype html><html><head><link rel="stylesheet" href="/pdf-navigation.css"><style>body{margin:0;background:#eee}#preview{display:flex;flex-direction:column;align-items:center;gap:10px;height:90vh;overflow:auto}.pdf-page{position:relative;flex:none}.pdf-page canvas{position:absolute;inset:0}#controls{height:40px}</style></head><body><div id="controls"><button id="back">Find source</button></div><main id="preview"></main></body></html>';
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const checks=[],errors=[],network=[];const check=async(name,fn)=>{await fn();checks.push({name,ok:true});console.log(JSON.stringify(checks.at(-1)));};
try{
  const page=await browser.newPage({viewport:{width:1000,height:1000},deviceScaleFactor:1});page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')route.continue();else{network.push(route.request().url());route.abort();}});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async()=>{
    const {Typesetter}=await import('/typesetter.mjs'),{createPDFSync}=await import('/pdf-sync.mjs');
    window.renderer=new Typesetter();window.currentSource='';window.failures=[];window.inverse=null;
    window.sync=createPDFSync({container:document.querySelector('#preview'),getSource:()=>currentSource,onUnavailable:value=>failures.push(value)});
    document.querySelector('#back').onclick=()=>{window.inverse=sync.captureSelection();};
    window.render=async()=>{sync.clearPages();const fragment=await renderer.pages(result.pdf,680,()=>true,{onPage:view=>sync.registerPage(view)});document.querySelector('#preview').replaceChildren(fragment);sync.finalize();};
    window.selectWord=(word,occurrence=0)=>{let count=0;for(const div of document.querySelectorAll('.pdf-text-layer span')){const text=div.firstChild;if(text?.nodeType!==3)continue;let at=-1;while((at=text.data.indexOf(word,at+1))>=0){if(count++!==occurrence)continue;const range=document.createRange();range.setStart(text,at);range.setEnd(text,at+word.length);const selection=document.getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));const rect=range.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height};}}return null;};
  });
  const source=String.raw`First repeated word.\par Second repeated word.\par
The equation $E=mc^2$ is famous.\par \textbf{A bold word} follows.`;
  await check('Note compiles with verified physical positions',async()=>{
    const value=await page.evaluate(async source=>{const {makeNavigableNoteDocument}=await import('/layout.mjs');window.currentSource=source;window.result=await renderer.document(makeNavigableNoteDocument(source,{title:'Generated heading'}));sync.setNavigation(result.navigation);await render();return {status:result.status,mapped:!!result.navigation,error:result.navigationError};},source);
    assert.equal(value.status,0);assert.equal(value.mapped,true,value.error);
  });
  await check('PDF selection survives clicking the boundary action and chooses the second occurrence',async()=>{
    assert.ok(await page.evaluate(()=>selectWord('repeated',1)));await page.click('#back');
    const found=await page.evaluate(()=>inverse);assert.equal(found.start,source.lastIndexOf('repeated'));assert.equal(found.end,found.start+8);assert.equal(found.source,source);
  });
  await check('Forward source navigation paints the actual second word only',async()=>{
    const found=await page.evaluate(async start=>{getSelection().removeAllRanges();const value=await sync.highlightSourceRange({start,end:start+8,source:currentSource});const polygon=document.querySelector('.pdf-sync-overlay polygon'),rect=polygon?.getBoundingClientRect();const target=selectWord('repeated',1);return {value,count:document.querySelectorAll('.pdf-sync-overlay polygon').length,rect:rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:null,target};},source.lastIndexOf('repeated'));
    assert.equal(found.count,1);assert.ok(found.rect&&found.target);assert.ok(Math.abs(found.rect.x-found.target.x)<2);assert.ok(Math.abs(found.rect.width-found.target.width)<3);
  });
  await check('Generated title is not mapped to a similarly named source range',async()=>{
    await page.evaluate(()=>selectWord('Generated'));await page.click('#back');assert.equal(await page.evaluate(()=>inverse),null);
  });
  await check('Source changes invalidate both directions',async()=>{
    const found=await page.evaluate(async()=>{currentSource+=' changed';return {back:sync.captureSelection(),forward:await sync.highlightSourceRange({start:0,end:5})};});assert.equal(found.back,null);assert.equal(found.forward,null);
  });
  await check('Inline equation has a preview-only physical highlight',async()=>{
    const found=await page.evaluate(async source=>{currentSource=source;return await sync.highlightSourceRange({start:source.indexOf('$'),end:source.lastIndexOf('$')+1});},source);assert.ok(found?.count>0);
  });
  await page.screenshot({path:path.join(output,'note-sync.png'),fullPage:true});
  await check('Beamer bodies, overlays and exports compile with unchanged geometry',async()=>{
    const found=await page.evaluate(async()=>{
      const {manageBeamerDeck,parseBeamerDeck}=await import('/beamer-model.mjs'),{compileBeamerDeck}=await import('/beamer-typesetter.mjs');
      const deck=manageBeamerDeck(String.raw`\begin{frame}{First generated title}First repeated word. \only<2>{Reveal word.}\end{frame}
\begin{frame}{Second generated title}Second repeated word. \begin{block}{Block heading}A statement.\end{block}\end{frame}`);
      window.deck=deck;window.currentSource=deck.source;window.parsed=parseBeamerDeck(deck.source,deck.beamer);window.result=await compileBeamerDeck(renderer,deck);sync.setNavigation(result.navigation);await render();
      return {status:result.status,mapped:!!result.navigation,error:result.navigationError,pages:result.pageFrames,ids:parsed.frames.map(frame=>frame.id)};
    });
    assert.equal(found.status,0);assert.equal(found.mapped,true,found.error);assert.deepEqual(found.pages,[found.ids[0],found.ids[0],found.ids[1]]);
  });
  await check('PDF selection in another slide returns its frame-local range',async()=>{
    await page.evaluate(()=>selectWord('repeated',2));await page.click('#back');const found=await page.evaluate(()=>({hit:inverse,frame:parsed.frames[1]}));assert.equal(found.hit.frameId,found.frame.id);assert.equal(found.hit.source,found.frame.body);assert.equal(found.hit.start,found.frame.body.indexOf('repeated'));
  });
  await check('Forward slide selection highlights every rendered overlay occurrence with the right frame ID',async()=>{
    const found=await page.evaluate(async()=>{const frame=parsed.frames[0];const result=await sync.highlightSourceRange({start:frame.body.indexOf('repeated'),end:frame.body.indexOf('repeated')+8,source:frame.body},frame.id);return {result,pages:[...document.querySelectorAll('.pdf-sync-overlay polygon')].map(node=>Number(node.closest('[data-page]').dataset.page))};});assert.deepEqual(found.pages,[1,2]);assert.equal(found.result.count,2);
  });
  await check('Single-page Beamer preview requests the overlay that contains hidden text',async()=>{
    const value=await page.evaluate(async()=>{
      sync.destroy();const {createPDFSync}=await import('/pdf-sync.mjs');window.currentPage=1;
      window.renderOne=async number=>{sync.clearPages();currentPage=number;const pdf=await renderer.openPDF(result.pdf),page=await pdf.getPage(number),viewport=page.getViewport({scale:1.5}),wrapper=document.createElement('div');wrapper.className='pdf-page';wrapper.dataset.page=String(number);wrapper.style.width=viewport.width+'px';wrapper.style.height=viewport.height+'px';wrapper.style.setProperty('--total-scale-factor',1.5);wrapper.style.setProperty('--scale-factor',1.5);const canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;const text=document.createElement('div');text.className='pdf-text-layer textLayer';wrapper.append(canvas,text);document.querySelector('#preview').replaceChildren(wrapper);await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;const content=await page.getTextContent();for(const [name,style]of Object.entries(content.styles)){const font=page.commonObjs.get(name);if(font?.loadedName)style.fontFamily='"'+font.loadedName+'"';}await document.fonts.ready;const layer=new renderer.pdfjs.TextLayer({textContentSource:content,container:text,viewport});await layer.render();sync.registerPage({wrapper,textLayer:text,textDivs:layer.textDivs,content,viewport,pageNumber:number});sync.finalize();await pdf.destroy();};
      sync=createPDFSync({container:document.querySelector('#preview'),getSource:()=>currentSource,onUnavailable:value=>failures.push(value),getCurrentPage:()=>currentPage,onPageRequest:renderOne});sync.setNavigation(result.navigation);await renderOne(1);const frame=parsed.frames[0],start=frame.body.indexOf('Reveal');const found=await sync.highlightSourceRange({start,end:start+6,source:frame.body},frame.id);return {page:currentPage,found};
    });assert.equal(value.page,2);assert.ok(value.found.count>0);
  });
  await page.screenshot({path:path.join(output,'beamer-sync.png'),fullPage:true});
  await page.evaluate(()=>{sync.destroy();renderer.destroy();});assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await fsp.writeFile(path.join(output,'report.json'),JSON.stringify({checks,errors,network},null,2));}
