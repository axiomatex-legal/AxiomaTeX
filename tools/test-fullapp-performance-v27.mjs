import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full index.html, real Source/Live input, real GraphView, PDFLaTeX workers and
 * desktop VaultStore filesystem writes. A local HTTP bridge replaces Electron
 * IPC only; no native Windows renderer/hardware claim is implied.
 * Native dialogs, font enumeration and unused package downloads use empty
 * deterministic fixtures. The corpus uses 1k/2.5k notes of about 1k characters.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url), {VaultStore}=require('../desktop/vault-store.cjs');
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_FULLAPP_OUTPUT||path.join(project,'tests/v27-fullapp-performance'));
// Diagnostic only: isolate graph layout/paint without changing the shipped graph.
const graphProbe=process.env.AXIOM_FULLAPP_GRAPH_PROBE||'';
const graphProbeCSS={strict:'.axiom-graph { contain:strict !important; } .axiom-graph svg { position:absolute; inset:0; }',edges:'.axiom-graph .ag-edge { display:none !important; }',labels:'.axiom-graph.is-overview .ag-label { display:none; } .axiom-graph.is-overview .ag-node:is(:hover,:focus-visible,.is-active,.is-focus-origin) .ag-label { display:block; }',hidden:'.axiom-graph svg { visibility:hidden !important; }',display:'.axiom-graph svg { display:none !important; }',contain:'.axiom-graph { contain:layout paint style !important; }',layer:'.axiom-graph { contain:layout paint style !important; will-change:transform; transform:translateZ(0); }'}[graphProbe];
if(graphProbe&&!graphProbeCSS)throw Error('Unknown graph probe: '+graphProbe);
fs.mkdirSync(output,{recursive:true});
const nativeRoot=fs.mkdtempSync(path.join(os.tmpdir(),'axioma27-fullapp-perf-'));
let store,activeSize=0;const operations=[],rows=[],errors=[],missing=[],checks=[];
const historyMethods={historyList:'list',historyRead:'read',historyCatalog:'catalog',historyCheckpoint:'checkpoint',historyRemove:'remove',historySettings:'settings',historyPrepareRestore:'prepareRestore',historyBackup:'backup',historyImportBackup:'importBackup'};
async function nativeCall(name,args){
 const start=performance.now();let result;
 try{
  if(name==='vaultInfo')result=store.info();
  else if(name==='readVault')result=store.read();
  else if(name==='saveVault')result=store.save(...args);
  else if(name==='listVaults')result=store.list();
  else if(historyMethods[name])result=store.history[historyMethods[name]](args[0]);
  else if(name==='searchNotes')result=await store.searchNotes(args[0]);
  else if(name==='listFonts')result={ok:true,fonts:[]};
  else if(name==='ensurePackages')result={ok:true,requested:args[0].map(name=>({name,status:'bundled'})),errors:[],texResources:[]};
  else if(name==='projectFileResources')result={ok:true,files:[],texResources:[]};
  else if(['listProjectFiles','readAttachments','backupProjectFiles'].includes(name))result={ok:true,files:[]};
  else throw Error('Unexpected native operation '+name);
  return result;
 }finally{operations.push({size:activeSize,name,ms:performance.now()-start,bytes:name==='saveVault'?Buffer.byteLength(args[0]):undefined,ok:result?.ok??(typeof result==='boolean'?result:undefined)});}
}
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2','.otf':'font/otf','.ttf':'font/ttf'};
const server=http.createServer(async(req,res)=>{
 try{res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/__native'){let body='';for await(const chunk of req)body+=chunk;const query=JSON.parse(body),result=await nativeCall(query.name,query.args);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result}));return;}
  const file=path.resolve(assets,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){missing.push(url.pathname);res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
 }catch(error){res.writeHead(500);res.end(String(error.stack||error));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']});
const summary=values=>{const sorted=values.slice().sort((a,b)=>a-b);return {count:sorted.length,totalMs:values.reduce((a,b)=>a+b,0),p50Ms:sorted[Math.floor(sorted.length*.5)]||0,p95Ms:sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.95))]||0,maxMs:sorted.at(-1)||0};};
const captureTimeline=process.env.AXIOM_FULLAPP_TRACE==='1';
async function stopTimeline(cdp,file){const finished=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));await cdp.send('Tracing.end');const {stream}=await finished;let source='';for(;;){const chunk=await cdp.send('IO.read',{handle:stream});source+=chunk.base64Encoded?Buffer.from(chunk.data,'base64').toString():chunk.data;if(chunk.eof)break;}await cdp.send('IO.close',{handle:stream});fs.writeFileSync(file,source);const trace=JSON.parse(source),names=new Map();for(const event of trace.traceEvents||[]){if(event.ph!=='X'||!event.dur)continue;const key=event.name,previous=names.get(key)||{name:key,count:0,totalMs:0,maxMs:0};previous.count++;previous.totalMs+=event.dur/1000;previous.maxMs=Math.max(previous.maxMs,event.dur/1000);names.set(key,previous);}return [...names.values()].sort((a,b)=>b.totalMs-a.totalMs).slice(0,35);}
const typed=' stable typing keeps the proof and caret in place while the graph stays available ';
function corpus(size){
 const notes=Array.from({length:size},(_,i)=>({id:'note-'+i,title:'Note '+i,source:('Research prose links an argument to its related derivation. '.repeat(17)+`[[Note ${(i+1)%size}]] [[Note ${(i+7)%size}]] [[Note ${(i+23)%size}]]`).slice(0,1080),updatedAt:'2026-10-03T10:00:00.000Z'}));
 notes[0].source=String.raw`\textbf{A measured argument} has $E=mc^2$.

`+Array.from({length:48},(_,i)=>i===31?'Typing slot: ':`Line ${String(i+1).padStart(2,'0')}: a short claim.`).join('\n')+'\n\nSee [[Note 1]], [[Note 7]], and [[Note 23]].';
 return {schemaVersion:1,notes,activeId:'note-0',settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor',type:'note',noteId:'note-0',mode:'source',size:1.2,zoom:1},{id:'graph',type:'graph',size:1,zoom:1}]}}};
}
try{
 for(const size of (process.env.AXIOM_FULLAPP_SIZES||'1000,2500').split(',').map(Number)){
  activeSize=size;const folder=path.join(nativeRoot,'vault-'+size);fs.mkdirSync(folder);
  store=new VaultStore({userData:path.join(nativeRoot,'profile-'+size)});store.openFolder(folder);
  const initial=corpus(size),seedStart=performance.now();assert.equal(store.save(JSON.stringify(initial),store.info().token),true);const seedMs=performance.now()-seedStart;
  const context=await browser.newContext({viewport:{width:1680,height:1050}}),page=await context.newPage();page.setDefaultTimeout(45000);
  page.on('pageerror',error=>errors.push({size,error:error.stack||String(error)}));
  if(graphProbeCSS)await page.route(origin+'/graph.mjs',route=>{const source=fs.readFileSync(path.join(assets,'graph.mjs'),'utf8');return route.fulfill({contentType:'text/javascript',body:source.replace('\n`;\n','\n'+graphProbeCSS+'\n`;\n')});});
  await context.addInitScript(({methods})=>{
   window.nativePerf=[];
   const sync=(name,...args)=>{const start=performance.now(),xhr=new XMLHttpRequest();xhr.open('POST','/__native',false);xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({name,args}));const end=performance.now();window.nativePerf.push({name,ms:end-start,at:start});if(xhr.status!==200)throw Error(xhr.responseText);return JSON.parse(xhr.responseText).result;};
   const call=async(name,...args)=>{const start=performance.now(),response=await fetch('/__native',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args})});window.nativePerf.push({name,ms:performance.now()-start,at:start});if(!response.ok)throw Error(await response.text());return(await response.json()).result;};
   window.Native={vaultInfo:()=>sync('vaultInfo'),readVault:()=>sync('readVault'),saveVault:(...args)=>sync('saveVault',...args),onExport:()=>{},onImport:()=>{}};
   for(const name of methods)window.Native[name]=(...args)=>call(name,...args);
  },{methods:[...Object.keys(historyMethods),'listVaults','searchNotes','listFonts','ensurePackages','projectFileResources','listProjectFiles','readAttachments','backupProjectFiles']});
  const openedAt=performance.now();await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);
  await page.waitForFunction(()=>AxiomWorkspace.panes.some(p=>p.graph?.nodes.length)&&AxiomWorkspace.panes.filter(p=>p.graph).every(p=>!p.graph.getPerformanceStats().layoutPending),null,{timeout:180000});
  await page.waitForFunction(()=>document.querySelector('[data-id="compile-status"]')?.dataset.state==='ready',null,{timeout:180000});
  const startupMs=performance.now()-openedAt;
  console.log(JSON.stringify({size,stage:'graph settled and compilation ready',startupMs,graphProbe}));
  await page.evaluate(async()=>{
   const {GraphView}=await import('/graph.mjs');window.perfRows={graph:[],resize:[],geometry:[],store:[],listeners:[],inputs:[],paint:[],keydown:[],heartbeat:[],longtasks:[],active:false};
   const record=(kind,value)=>{if(perfRows.active)perfRows[kind].push(value);};
   const originalResize=GraphView.prototype._resize;GraphView.prototype._resize=function(force){const started=performance.now(),before=[this.width,this.height],result=originalResize.call(this,force);record('resize',{ms:performance.now()-started,force:Boolean(force),changed:before[0]!==this.width||before[1]!==this.height});return result;};
   for(const pane of AxiomWorkspace.panes)if(pane.graph)new MutationObserver(records=>record('geometry',{count:records.length,names:[...new Set(records.map(r=>r.attributeName))]})).observe(pane.graph.svg,{attributes:true,subtree:true,attributeFilter:['viewBox','transform','class']});
   const originalSetData=GraphView.prototype.setData;GraphView.prototype.setData=function(data,id){const started=performance.now(),same=data===this._perfLastData;this._perfLastData=data;const result=originalSetData.call(this,data,id);record('graph',{ms:performance.now()-started,sameGraph:same,nodes:data.nodes.length});return result;};
   const s=AxiomWorkspace.store,originalSave=s.save;s.save=function(origin){const started=performance.now(),result=originalSave.call(this,origin);record('store',{ms:performance.now()-started,origin,ok:result});return result;};
   const listeners=[...s.listeners];s.listeners.clear();listeners.forEach((listener,index)=>{const name=listener.toString().replace(/\s+/g,' ').slice(0,180);s.listeners.add(function(...args){const started=performance.now();try{return listener(...args);}finally{record('listeners',{index,name,ms:performance.now()-started});}});});
   const pendingInput=new WeakMap(),pendingKey=new WeakMap();
   document.addEventListener('input',event=>{if(event.target.matches('[data-id="source-editor"],[data-id="live-editor"]'))pendingInput.set(event,performance.now());},true);
   document.addEventListener('input',event=>{const started=pendingInput.get(event);if(started===undefined)return;record('inputs',{ms:performance.now()-started,type:event.inputType});requestAnimationFrame(()=>setTimeout(()=>record('paint',{ms:performance.now()-started}),0));});
   document.addEventListener('keydown',event=>pendingKey.set(event,performance.now()),true);
   document.addEventListener('keydown',event=>record('keydown',{ms:performance.now()-(pendingKey.get(event)||performance.now())}));
   let previous=performance.now();window.perfHeartbeat=setInterval(()=>{const next=performance.now();record('heartbeat',next-previous);previous=next;},10);
   try{new PerformanceObserver(list=>{for(const entry of list.getEntries())record('longtasks',{duration:entry.duration,start:entry.startTime});}).observe({type:'longtask',buffered:false});}catch{}
  });
  for(const mode of ['source','live']){
   await page.evaluate(mode=>AxiomWorkspace.panes.find(p=>p.state.type==='note').controller.setMode(mode),mode);
   await page.waitForFunction(()=>document.querySelector('[data-id="compile-status"]')?.dataset.state==='ready',null,{timeout:180000});
   await page.waitForFunction(()=>!document.querySelector('[data-id="saved-status"]')?.textContent.startsWith('Saving'));
   // Wait for the final debounce from changing mode and for Live fragment paint.
   await page.waitForTimeout(650);
   const setup=await page.evaluate(({mode,typed})=>{
    const pane=AxiomWorkspace.panes.find(p=>p.state.type==='note'),controller=pane.controller,source=controller.getSource(),start=source.indexOf('Typing slot: ')+'Typing slot: '.length;
    const element=pane.body.querySelector('[data-id="'+mode+'-editor"]'),scroll=pane.body.querySelector('[data-id="editor-scroll"]');
    if(mode==='live'){controller.revealSourceRange({start,end:start});element.focus({preventScroll:true});}
    else{element.focus({preventScroll:true});element.setSelectionRange(start,start);const line=source.slice(0,start).split('\n').length;const lineHeight=parseFloat(getComputedStyle(element).lineHeight);element.scrollTop=Math.max(0,(line-9)*lineHeight);}
    const viewport=mode==='source'?element:scroll;if(mode==='live'){const range=getSelection().getRangeAt(0),caret=range.getBoundingClientRect(),bounds=viewport.getBoundingClientRect();viewport.scrollTop=Math.max(0,viewport.scrollTop+caret.top-bounds.top-viewport.clientHeight*.45);}
    window.expectedSource=source.slice(0,start)+typed+source.slice(start);window.expectedCaret=start+typed.length;
    window.beforeGraph={node:AxiomWorkspace.panes.find(p=>p.graph).graph.nodeElements.get('note-11'),positions:JSON.stringify([...AxiomWorkspace.panes.find(p=>p.graph).graph.positions]),frames:AxiomWorkspace.panes.find(p=>p.graph).graph.getPerformanceStats().frames};
    return {start,sourceLength:source.length,sourceBytes:AxiomWorkspace.store.current.notes.reduce((sum,n)=>sum+n.source.length,0),scrollTop:viewport.scrollTop,scrollHeight:viewport.scrollHeight,clientHeight:viewport.clientHeight,lineHeight:parseFloat(getComputedStyle(element).lineHeight),view:controller.captureViewState(),mathImages:pane.body.querySelectorAll('[data-id="live-editor"] .math-widget img').length};
   },{mode,typed});
   const cdp=await context.newCDPSession(page);await cdp.send('Profiler.enable');await cdp.send('Profiler.start');if(captureTimeline)await cdp.send('Tracing.start',{categories:'devtools.timeline',transferMode:'ReturnAsStream'});
   const operationStart=operations.length;
   await page.evaluate(()=>{for(const key of ['graph','resize','geometry','store','listeners','inputs','paint','keydown','heartbeat','longtasks'])perfRows[key]=[];nativePerf=[];perfRows.active=true;});
   const typeStart=performance.now();await page.locator('[data-id="'+mode+'-editor"]').pressSequentially(typed,{delay:45});const typingWallMs=performance.now()-typeStart;
   await page.waitForFunction(()=>!document.querySelector('[data-id="saved-status"]')?.textContent.startsWith('Saving'));
   await page.waitForTimeout(300);
   const result=await page.evaluate(({mode})=>{
    const pane=AxiomWorkspace.panes.find(p=>p.state.type==='note'),c=pane.controller,g=AxiomWorkspace.panes.find(p=>p.graph).graph;
    perfRows.active=false;const element=pane.body.querySelector('[data-id="'+mode+'-editor"]'),viewport=mode==='source'?element:pane.body.querySelector('[data-id="editor-scroll"]');
    return {raw:perfRows,native:nativePerf,graphSurface:{dataNodes:g.nodes.length,dataEdges:g.edges.length,renderedNodes:g.nodeLayer.children.length,renderedEdges:g.edgeLayer.children.length,visibility:getComputedStyle(g.svg).visibility,display:getComputedStyle(g.svg).display,contain:getComputedStyle(g.root).contain},exactSource:c.getSource()===expectedSource,source:c.getSource(),expectedCaret,selection:c.getSourceSelection(),scrollTop:viewport.scrollTop,view:c.captureViewState(),sameGraphNode:g.nodeElements.get('note-11')===beforeGraph.node,sameGraphPositions:JSON.stringify([...g.positions])===beforeGraph.positions,graphFrames:g.getPerformanceStats().frames-beforeGraph.frames,compile:document.querySelector('[data-id="compile-status"]').dataset.state,saved:document.querySelector('[data-id="saved-status"]').textContent,focused:document.activeElement===element};
   },{mode});
   const {profile}=await cdp.send('Profiler.stop');const timeline=captureTimeline?await stopTimeline(cdp,path.join(output,`${size}-${mode}.trace.json`)):undefined;await cdp.detach();
   const nodeById=new Map(profile.nodes.map(n=>[n.id,n])),counts=new Map();for(const id of profile.samples||[])counts.set(id,(counts.get(id)||0)+1);
   const profileTop=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,24).map(([id,samples])=>{const f=nodeById.get(id).callFrame;return {samples,fn:f.functionName,url:f.url.replace(origin,''),line:f.lineNumber+1};});
   fs.writeFileSync(path.join(output,`${size}-${mode}.cpuprofile`),JSON.stringify(profile));
   const localOps=operations.slice(operationStart),saves=localOps.filter(x=>x.name==='saveVault');
   const groups=new Map();for(const row of result.raw.listeners){let group=groups.get(row.index);if(!group){group={name:row.name,times:[]};groups.set(row.index,group);}group.times.push(row.ms);}
   const persisted=store.state.data.notes.find(n=>n.id==='note-0').source,sourcePath=path.join(store.active.path,store.state.files['note-0'].path);
   const row={size,mode,timeline,graphResize:{...summary(result.raw.resize.map(x=>x.ms)),changedCalls:result.raw.resize.filter(x=>x.changed).length,forcedCalls:result.raw.resize.filter(x=>x.force).length},graphGeometryMutations:result.raw.geometry.reduce((sum,x)=>sum+x.count,0),graphSurface:result.graphSurface,sourceBytes:setup.sourceBytes,seedMs,startupMs,typedCharacters:typed.length,typingWallMs,requestedDelayMs:45,inputHandler:summary(result.raw.inputs.map(x=>x.ms)),inputToPaint:summary(result.raw.paint.map(x=>x.ms)),keydown:summary(result.raw.keydown.map(x=>x.ms)),heartbeat:summary(result.raw.heartbeat),longTasks:summary(result.raw.longtasks.map(x=>x.duration)),graphSetData:{...summary(result.raw.graph.map(x=>x.ms)),unchangedCalls:result.raw.graph.filter(x=>x.sameGraph).length},storeSave:summary(result.raw.store.map(x=>x.ms)),nativeSaveRoundTrip:summary(result.native.filter(x=>x.name==='saveVault').map(x=>x.ms)),filesystemSave:summary(saves.map(x=>x.ms)),savedCalls:saves.length,listeners:[...groups].map(([index,g])=>({index,name:g.name,...summary(g.times)})).sort((a,b)=>b.totalMs-a.totalMs),profileTop,exactSource:result.exactSource,persistedExact:persisted===result.source&&fs.readFileSync(sourcePath,'utf8')===result.source,caret:{expected:result.expectedCaret,start:result.selection.start,end:result.selection.end},scroll:{before:setup.scrollTop,after:result.scrollTop,delta:result.scrollTop-setup.scrollTop,lineHeight:setup.lineHeight,scrollHeight:setup.scrollHeight,clientHeight:setup.clientHeight},sameGraphNode:result.sameGraphNode,sameGraphPositions:result.sameGraphPositions,graphLayoutFramesDuringTyping:result.graphFrames,focused:result.focused,compile:result.compile,saved:result.saved,mathImages:setup.mathImages};
   rows.push(row);console.log(JSON.stringify({size,mode,inputP95Ms:row.inputHandler.p95Ms,paintP50Ms:row.inputToPaint.p50Ms,heartbeatP50Ms:row.heartbeat.p50Ms,paintP95Ms:row.inputToPaint.p95Ms,heartbeatMaxMs:row.heartbeat.maxMs,graphCalls:row.graphSetData.count,saves:row.savedCalls,filesystemSaveP95Ms:row.filesystemSave.p95Ms,scrollDelta:row.scroll.delta,exactSource:row.exactSource,persistedExact:row.persistedExact}));
   assert.equal(row.graphSurface.dataNodes,size);assert.equal(row.graphSurface.dataEdges,size*3);assert.equal(row.graphSurface.renderedNodes,size);assert.equal(row.graphSurface.renderedEdges,size*3);if(!['hidden','display'].includes(graphProbe)){assert.equal(row.graphSurface.visibility,'visible');assert.notEqual(row.graphSurface.display,'none');}assert.equal(row.exactSource,true);assert.equal(row.persistedExact,true);assert.equal(row.caret.start,row.caret.expected);assert.equal(row.caret.end,row.caret.expected);assert.equal(row.focused,true);assert.equal(row.sameGraphNode,true);assert.equal(row.sameGraphPositions,true);assert.equal(row.graphLayoutFramesDuringTyping,0);assert.ok(row.scroll.before>0);assert.ok(Math.abs(row.scroll.delta)<=row.scroll.lineHeight*3,JSON.stringify(row.scroll));assert.equal(row.inputHandler.count,typed.length);
   await page.screenshot({path:path.join(output,`${size}-${mode}.png`)});
   checks.push({name:`${size} notes, ${mode}: real text events, graph stable, exact native persistence, caret and scroll retained`,ok:true});
  }
  await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes.length),size);assert.equal(await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='note').controller.getSource()),store.state.data.notes.find(n=>n.id==='note-0').source);
  checks.push({name:`${size}-note saved source survives complete application reload`,ok:true});
  await context.close();
 }
 assert.deepEqual(errors,[]);
 assert.deepEqual(missing.filter(p=>p!=='/favicon.ico'),[]);
}finally{
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({graphProbe,scope:'Full index.html, real Source/Live key input, graph settled and open, bundled PDFLaTeX/Live math, actual desktop/VaultStore note/state/history filesystem writes behind local synchronous HTTP Native bridge. Empty fixtures only for fonts/package discovery/unused project files. Chromium/Linux test machine; no Windows IPC/hardware measurement. Input-to-paint begins at event capture and excludes pre-dispatch queue delay; heartbeat gaps and synchronous save timings expose blocking outside the handler.',checks,rows,errors,missing},null,2)+'\n');
 await browser.close();await new Promise(resolve=>server.close(resolve));fs.rmSync(nativeRoot,{recursive:true,force:true});
}
