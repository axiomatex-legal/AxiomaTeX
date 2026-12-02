import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import {longRenderDocument} from './render-performance-fixture-v30.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';

const project=path.resolve(process.env.AXIOM_RENDER_BENCH_PROJECT||fileURLToPath(new URL('../',import.meta.url)));
const assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_RENDER_BENCH_OUTPUT||'/tmp/axiomatex-119-render-app-benchmark');fs.mkdirSync(output,{recursive:true});
const source=longRenderDocument({sections:Number(process.env.AXIOM_RENDER_BENCH_SECTIONS)||160}),vault={schemaVersion:1,activeId:'render-long',notes:[{id:'render-long',kind:'render',sharedLatexMode:'local',title:'Long research manuscript',source}],settings:{fontSize:21,preamble:'',workspaceMode:'render',renderActiveId:'render-long',renderWorkspace:{orientation:'horizontal',panes:[{id:'long-source',type:'render-editor',noteId:'render-long',mode:'source',size:1,zoom:1},{id:'long-pdf',type:'render-editor',noteId:'render-long',mode:'pdf',size:1,zoom:1}]}}};
const bootstrap=`import {Typesetter} from '/typesetter.mjs';
window.__renderBench={started:performance.now(),documents:[],fragments:[],longTasks:[]};
try{new PerformanceObserver(list=>{for(const entry of list.getEntries())window.__renderBench.longTasks.push({start:entry.startTime,duration:entry.duration});}).observe({entryTypes:['longtask']});}catch{}
const originalDocument=Typesetter.prototype.document,originalFragments=Typesetter.prototype.fragmentImages;
Typesetter.prototype.document=async function(source,options={}){const row={start:performance.now(),plainReady:null};window.__renderBench.documents.push(row);const callback=options.onDocumentReady;const result=await originalDocument.call(this,source,{...options,onDocumentReady:r=>{row.plainReady=performance.now();return callback?.(r);}});row.end=performance.now();row.ok=result.status===0;row.navigation=!!result.navigation;row.pdfBytes=result.pdf?.length||0;return result;};
Typesetter.prototype.fragmentImages=async function(tokens,...args){const row={start:performance.now(),count:tokens.length};window.__renderBench.fragments.push(row);try{return await originalFragments.call(this,tokens,...args);}finally{row.end=performance.now();}};
await import('/workspace.mjs');`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/benchmark-start.mjs'){res.setHeader('Content-Type','text/javascript');res.end(bootstrap);return;}
  const file=path.resolve(assets,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');if(file.endsWith('/index.html'))res.end(fs.readFileSync(file,'utf8').replace('src="workspace.mjs"','src="benchmark-start.mjs"'));else fs.createReadStream(file).pipe(res);
});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']}),context=await browser.newContext({viewport:{width:1440,height:980},reducedMotion:'reduce'}),page=await context.newPage(),errors=[],network=[];
const origin='http://127.0.0.1:'+server.address().port;page.on('pageerror',error=>errors.push(error.stack));await context.route('**/*',route=>{if(route.request().url().startsWith(origin)||/^(?:data|blob):/.test(route.request().url()))route.continue();else{network.push(route.request().url());route.abort();}});
await context.addInitScript(vault=>localStorage.setItem('axiom-vault-v1',JSON.stringify(vault)),vault);
const report={project,lines:source.split('\n').length,characters:source.length,runs:[],errors,network};
async function measure(name,{started,marker}={}){
  started??=await page.evaluate(name=>name==='cold-open'?window.__renderBench.started:performance.now(),name);
  let firstPage=null,ready=null,error='';
  try{
    await page.waitForFunction(marker=>{const p=AxiomWorkspace?.panes?.[1],preview=p?.body.querySelector('[data-id=pdf-preview]');return preview?.querySelector('.pdf-page canvas')?.width>0&&preview.querySelector('.textLayer span')&&(!marker||preview.textContent.includes(marker));},marker,{timeout:240000});
    firstPage=await page.evaluate(()=>performance.now());
    await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>p.body.querySelector('[data-id=compile-status]')?.dataset.state==='ready'),null,{timeout:240000});ready=await page.evaluate(()=>performance.now());
  }catch(e){error=e.message;}
  const details=await page.evaluate(()=>({clock:performance.now(),instrumentation:window.__renderBench,statuses:[...document.querySelectorAll('[data-id=compile-status]')].map(n=>({state:n.dataset.state,text:n.textContent})),pages:document.querySelectorAll('[data-id=pdf-preview] .pdf-page').length,canvases:document.querySelectorAll('[data-id=pdf-preview] canvas').length,liveImages:document.querySelectorAll('[data-id=live-editor] img').length,memory:performance.memory?{used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize}:null}));
  const row={name,startMs:started,firstPageMs:firstPage===null?null:firstPage-started,readyMs:ready===null?null:ready-started,...details,error};report.runs.push(row);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({name,firstPageMs:row.firstPageMs,readyMs:row.readyMs,pages:row.pages,canvases:row.canvases,fragmentCalls:row.instrumentation?.fragments.length,error}));return !error;
}
try{
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:180000});await page.waitForFunction(()=>window.AxiomWorkspace,null,{timeout:180000});
  if(await measure('cold-open')){
    await page.screenshot({path:path.join(output,'render-long.png')});
    const pdf=await page.evaluate(()=>Array.from(AxiomWorkspace.panes[1].controller.getPDF()));fs.writeFileSync(path.join(output,'long-document.pdf'),Buffer.from(pdf));
    const editor=page.locator('.workspace-pane').first().locator('[data-id=source-editor]');
    report.editorState=await editor.evaluate(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect(),ancestors=[];for(let n=el;n;n=n.parentElement)ancestors.push({name:n.tagName,hidden:n.hidden,inert:n.inert,visibility:getComputedStyle(n).visibility,display:getComputedStyle(n).display});return {hidden:el.hidden,readOnly:el.readOnly,disabled:el.disabled,rect:{x:r.x,y:r.y,width:r.width,height:r.height},css:{display:s.display,visibility:s.visibility,opacity:s.opacity,contentVisibility:s.contentVisibility},ancestors};});console.log(JSON.stringify({editorState:report.editorState}));
    const start=await page.evaluate(()=>performance.now());await editor.fill(source.replace('Final marker: unchanged manuscript.','Final marker: edited manuscript.').replace('\\maketitle','\\maketitle\nEdited marker: current manuscript.'));
    await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>p.controller.getSource().includes('Final marker: edited manuscript.')));
    report.editDispatchMs=await page.evaluate(start=>performance.now()-start,start);await measure('body-edit',{started:start,marker:'Edited marker: current manuscript.'});
  }
}catch(error){report.error=String(error.stack).slice(0,1600);console.error(report.error);}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
