/** Actual Beamer PDF/PDF.js. Delay only getPage publication to test overlapping
 * zoom requests, while preserving all raster/text/navigation work. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import {createBeamerDeck,updateBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_PAINT_OUTPUT||path.join(project,'tests/v31-beamer-paint-order'));fs.mkdirSync(output,{recursive:true});
let deck=createBeamerDeck({title:'Request ordering',includeTitlePage:false,settings:{followAppearance:false}});deck=updateBeamerFrame(deck.source,deck.beamer,deck.beamer.frames[0].id,'Selectable slide with $x^2+y^2=1$.');
const vault={schemaVersion:1,activeId:'note',notes:[{id:'note',title:'Ordinary note',source:'Independent note.'},{id:'deck',title:'Request ordering',...deck}],settings:{fontSize:21,preamble:'',workspaceMode:'beamer',beamerActiveId:'deck',beamerWorkspace:{orientation:'horizontal',panes:[{id:'frame',type:'beamer-editor',noteId:'deck',mode:'source',size:1,zoom:1},{id:'slides',type:'beamer-slides',noteId:'deck',size:1,zoom:1}]}}};
const errors=[],hashes={},mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{try{const url=new URL(req.url,'http://localhost'),file=path.resolve(assets,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');if(file.endsWith('/beamer-preview.mjs')){const original=fs.readFileSync(file,'utf8');hashes['beamer-preview.mjs']=createHash('sha256').update(original).digest('hex');const anchor='const page=await pdf.getPage(pageNumber);';assert.ok(original.includes(anchor));res.end(original.replace(anchor,'const page=await (window.__holdBeamerPage?window.__holdBeamerPage(pdf,pageNumber):pdf.getPage(pageNumber));').replace("renderTask=page.render({canvasContext:canvas.getContext('2d'),viewport:bitmap});","window.__slidePaintCount=(window.__slidePaintCount||0)+1;renderTask=page.render({canvasContext:canvas.getContext('2d'),viewport:bitmap});if(window.__beamerRenderHook)renderTask=window.__beamerRenderHook(renderTask);").replace('page.getTextContent()', '(window.__beamerTextHook?window.__beamerTextHook(page):page.getTextContent())').replace('await layer.render()', 'await (window.__beamerLayerHook?window.__beamerLayerHook(layer):layer.render())'));}else fs.createReadStream(file).pipe(res);}catch(error){res.writeHead(500).end(String(error));}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}),context=await browser.newContext({viewport:{width:1400,height:960}}),page=await context.newPage(),origin='http://127.0.0.1:'+server.address().port;
await context.addInitScript(vault=>localStorage.setItem('axiom-vault-v1',JSON.stringify(vault)),vault);await context.route('**/*',route=>route.request().url().startsWith(origin)||/^(?:data|blob):/.test(route.request().url())?route.continue():route.abort());page.on('pageerror',error=>errors.push(error.stack||String(error)));
const report={hashes,errors,checks:[]};
const ready=()=>page.waitForFunction(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.isReady()&&document.querySelector('.beamer-pdf-page .textLayer span'),null,{timeout:120000});
const size=()=>page.evaluate(()=>({width:parseFloat(document.querySelector('.beamer-pdf-page').style.width),paints:__slidePaintCount}));
async function hold(values){await page.evaluate(values=>{window.__heldPages=[];window.__holdBeamerPage=async(pdf,number)=>{const result=await pdf.getPage(number);return new Promise(resolve=>__heldPages.push(()=>resolve(result)));};const c=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller;for(const value of values)c.setZoom(value);},values);await page.waitForFunction(count=>__heldPages.length===count,values.length);}
const release=index=>page.evaluate(index=>__heldPages[index](),index);
async function handles(){
 await page.evaluate(()=>{window.__holdBeamerPage=null;window.__handleTest={renderId:0,textId:0,cancelled:[],done:{}};const t=__handleTest;
  window.__beamerRenderHook=task=>{const id=++t.renderId;task.promise.then(()=>t.done[id]=true,()=>{});if(id!==2)return task;return {promise:task.promise.then(()=>new Promise(resolve=>t.releaseRaster=resolve)),cancel(){t.cancelled.push(id);task.cancel();}};};
  window.__beamerTextHook=async p=>{const id=++t.textId,content=await p.getTextContent();if(id===1)await new Promise(resolve=>t.releaseText=resolve);return content;};
  AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setZoom(1.17);
 });
 await page.waitForFunction(()=>__handleTest.releaseText&&__handleTest.done[1]);await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setZoom(1.31));await page.waitForFunction(()=>__handleTest.releaseRaster);
 await page.evaluate(()=>__handleTest.releaseText());await page.waitForTimeout(50);await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setVisible(false));report.rasterCancellation=await page.evaluate(()=>__handleTest.cancelled.includes(2));
 await page.evaluate(()=>{__handleTest.releaseRaster();window.__beamerRenderHook=null;window.__beamerTextHook=null;AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setVisible(true);});await ready();await page.waitForTimeout(200);
 await page.evaluate(()=>{window.__layerTest={count:0,releases:[],cancelled:[]};window.__beamerLayerHook=async layer=>{const t=__layerTest,id=++t.count,cancel=layer.cancel.bind(layer);layer.cancel=()=>{t.cancelled.push(id);cancel();};await layer.render();await new Promise(resolve=>t.releases[id]=resolve);};AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setZoom(1.43);});
 await page.waitForFunction(()=>__layerTest.releases[1]);await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setZoom(1.57));await page.waitForFunction(()=>__layerTest.releases[2]);await page.evaluate(()=>__layerTest.releases[1]());await page.waitForTimeout(50);await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setVisible(false));report.layerCancellation=await page.evaluate(()=>__layerTest.cancelled.includes(2));
 await page.evaluate(()=>{__layerTest.releases[2]();window.__beamerLayerHook=null;AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setVisible(true);});await ready();
 const expected=process.env.AXIOM_PAINT_CASE==='handles'&&process.env.AXIOM_PAINT_EXPECT==='reproduced'?false:true;assert.equal(report.rasterCancellation,expected,'Older text-content completion must not drop the newer raster cancellation handle.');assert.equal(report.layerCancellation,expected,'Older text-layer completion must not drop the newer layer cancellation handle.');
 if(expected)report.checks.push('Older completion preserves the newer raster task for cancellation on hide.','Older completion preserves the newer text layer for cancellation on hide.');
}
async function reacquire(){
 await page.evaluate(()=>{window.__holdBeamerPage=null;for(const p of [...AxiomWorkspace.panes])AxiomWorkspace.minimizePane(p);const store=AxiomWorkspace.store,note=store.current.notes.find(n=>n.id==='deck');note.source=note.source.replace('Selectable slide','Updated hidden slide');store.save('hidden-deck-regression');});
 await page.waitForTimeout(250);const deferred=await page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();return {hidden:!s.hasVisibleView(),pending:s.compilePending,stale:s.result.signature!==s.signature,busy:s.busy};});assert.deepEqual(deferred,{hidden:true,pending:true,stale:true,busy:false});
 await page.evaluate(()=>AxiomWorkspace.addPane('beamer-slides','deck'));await page.waitForTimeout(400);report.reacquired=await page.evaluate(()=>{const s=AxiomWorkspace.panes.at(-1).controller.getSession();return {visible:s.hasVisibleView(),resumed:s.busy||s.result?.signature===s.signature};});
 if(process.env.AXIOM_PAINT_CASE==='acquire'&&process.env.AXIOM_PAINT_EXPECT==='reproduced'){assert.equal(report.reacquired.resumed,false);return;}
 assert.equal(report.reacquired.resumed,true,'Acquiring a visible preview must resume a stale all-hidden session.');await page.waitForFunction(()=>{const p=AxiomWorkspace.panes.at(-1);return p.controller.isReady()&&p.body.querySelector('.beamer-pdf-page')?.textContent.includes('Updated hidden slide');},null,{timeout:120000});report.checks.push('New Slides lease resumes the stale all-hidden deck and displays its current PDF.');
}
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);await ready();await page.waitForTimeout(900);report.initial=await size();
 if(process.env.AXIOM_PAINT_CASE==='handles'){await handles();report.ok=true;}
 else if(process.env.AXIOM_PAINT_CASE==='acquire'){await reacquire();report.ok=true;}
 else{
 await hold([1.1,1.4]);await release(0);await page.waitForTimeout(200);await release(1);await ready();await page.waitForTimeout(300);report.oldFirst=await size();report.reproduced=Math.abs(report.oldFirst.width/report.initial.width-1.4)>.002;
 if(process.env.AXIOM_PAINT_EXPECT==='reproduced'){assert.equal(report.reproduced,true);report.ok=true;}
 else{
  assert.equal(report.reproduced,false,'A slower newer getPage result must retain ownership of the latest zoom.');report.checks.push('Older getPage resolves first: latest zoom wins.');
  await hold([1.6,1.9]);await release(1);await ready();await page.waitForTimeout(100);const newer=await size();await release(0);await page.waitForTimeout(300);report.newFirst=await size();assert.ok(Math.abs(report.newFirst.width/report.initial.width-1.9)<.002);assert.deepEqual(report.newFirst,newer);report.checks.push('Newer getPage resolves first: old completion cannot repaint.');
  await page.evaluate(()=>{window.__holdBeamerPage=null;AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.setZoom(1.9);});await page.waitForTimeout(250);assert.deepEqual(await size(),report.newFirst);report.checks.push('Identical zoom reuses the completed bitmap and text layer.');
  await hold([2.1]);await page.evaluate(()=>AxiomWorkspace.minimizePane(AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')));await release(0);await page.waitForTimeout(200);assert.deepEqual(await size(),report.newFirst);await page.evaluate(()=>{window.__holdBeamerPage=null;AxiomWorkspace.restorePane(AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides'));});await ready();await page.waitForTimeout(300);report.restored=await size();assert.ok(Math.abs(report.restored.width/report.initial.width-2.1)<.002);report.checks.push('Hide while getPage is pending: no hidden paint; restore uses latest zoom.');
  await handles();await reacquire();report.ok=true;
 }
 }
 assert.deepEqual(errors,[]);await page.screenshot({path:path.join(output,'paint-order.png')});console.log(JSON.stringify({ok:true,reproduced:report.reproduced,checks:report.checks,widthRatio:report.oldFirst?.width/report.initial.width,reacquired:report.reacquired}));
}catch(error){report.ok=false;report.error=error.stack;console.error(error.stack);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
