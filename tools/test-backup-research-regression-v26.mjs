import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full application backup routes; actual store/editor and browser, native file
 * copies represented by an explicit deterministic in-memory fixture. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {makeDerivationPresentation,createReplaySteps,createReplayAnchor} from '../app/src/main/assets/derivation-replay.mjs';
import {addTrackedAssumption,addAssumptionDependency} from '../app/src/main/assets/assumption-tracking.mjs';
import {parseBeamerDeck,manageBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v26-backup-research-regression');fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
const source='Assume $1<\\gamma<2$.\n\nThen $L^{\\gamma-2}\\to0$.\n',note={id:'research-source',title:'Parameter range',source,preamble:''},steps=createReplaySteps(source),anchor=createReplayAnchor(source,0,source.length,{wholeBody:true}),deck=makeDerivationPresentation({sourceTarget:{noteId:note.id},anchor,steps,label:'Linked arc result'});
// A legacy unguarded deck must not be initialized merely while opening the imported copy.
deck.source=deck.source.replace(/^\\relax % AXIOMATEX FRAME BODY [^\n]*\n|^% AXIOMATEX FRAME END [^\n]*\n/gm,'');deck.beamer=parseBeamerDeck(deck.source,deck.beamer).beamer;
let tracking=addTrackedAssumption(undefined,{noteId:note.id,source,start:7,end:20},'Gamma range').tracking;
const frame=parseBeamerDeck(deck.source,deck.beamer).frames.at(-1);tracking=addAssumptionDependency(tracking,tracking.assumptions[0].id,{noteId:deck.id,frameId:frame.id,source:frame.body},{wholeFrame:true,label:'Outer arc'}).tracking;
const backup={schemaVersion:1,notes:[note,deck],settings:{preamble:'',assumptionTracking:tracking}};
const vault={schemaVersion:1,notes:[{...note,source:'A different original note.'},structuredClone(deck)],activeId:note.id,settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor',type:'note',noteId:note.id,mode:'source',size:1,zoom:1},{id:'peer',type:'note',noteId:note.id,mode:'live',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),file=path.resolve(assets,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});const context=await browser.newContext({viewport:{width:1450,height:950}}),page=await context.newPage(),checks=[],errors=[];page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.stack));
await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
await context.addInitScript(vault=>{
 localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));const images=new Map();let serial=0;window.__attachmentCalls=0;
 window.Native={vaultInfo:()=>({id:'research',token:'research:1',name:'Research test',legacy:false,lastError:'Simulated full disk'}),readVault:()=>localStorage.getItem('axiom-vault-v1'),saveVault:raw=>{if(window.__failImportOnly&&JSON.parse(raw).notes.some(n=>n.id==='fail-note'))return false;localStorage.setItem('axiom-vault-v1',raw);return true;},
 importAttachment:async({base64,name})=>{window.__attachmentCalls++;if(window.__delayAttachment)await new Promise(resolve=>window.__resolveAttachment=resolve);const path='attachments/restored-'+(++serial)+'-'+name;images.set(path,base64);return {ok:true,path};},readAttachments:async({paths})=>({ok:true,files:paths.map(path=>({path,base64:images.get(path)}))})};
},vault);
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
async function submit(data){return page.evaluate(data=>{const bytes=new TextEncoder().encode(JSON.stringify(data));let raw='';for(let i=0;i<bytes.length;i+=24000)raw+=String.fromCharCode(...bytes.subarray(i,i+24000));const controller=AxiomWorkspace.panes.find(p=>p.state.type==='note').controller,payload={name:'research-backup.json',base64:btoa(raw)};setTimeout(()=>controller.receiveImport(payload),0);return true;},data);}
async function visibleToast(pattern){await page.waitForFunction(pattern=>[...document.querySelectorAll('[data-id=toast]')].some(el=>!el.hidden&&new RegExp(pattern).test(el.textContent)),pattern);}
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.AxiomWorkspace);
 await check('Collision import creates connected copies without rewriting an existing note or skipped replay deck',async()=>{
  const original=await page.evaluate(()=>structuredClone(AxiomWorkspace.store.current.notes));await submit(backup);
  await page.waitForFunction(()=>AxiomWorkspace.store.current.notes.length===4);
  const result=await page.evaluate(async()=>{const v=AxiomWorkspace.store.current,{getDerivationReplayStatus}=await import('/derivation-replay.mjs'),notes=v.notes.slice(2),deck=notes.find(n=>n.kind==='beamer');return {notes:v.notes,tracking:v.settings.assumptionTracking,status:getDerivationReplayStatus(v,deck,deck.derivationReplays[0]).state};});
  assert.deepEqual(result.notes.slice(0,2),original);const added=result.notes.slice(2),newSource=added.find(n=>n.kind!=='beamer'),newDeck=added.find(n=>n.kind==='beamer');assert.equal(newDeck.derivationReplays[0].sourceTarget.noteId,newSource.id);assert.equal(result.tracking.assumptions[0].anchor.noteId,newSource.id);assert.equal(result.tracking.dependencies[0].anchor.noteId,newDeck.id);assert.equal(result.status,'current');await page.evaluate(()=>AxiomWorkspace.switchMode('notes'));await page.waitForFunction(()=>AxiomWorkspace.panes.some(p=>p.state.type==='note'));
 });
 await check('An identical exported research backup imports idempotently',async()=>{
  const current=await page.evaluate(()=>structuredClone(AxiomWorkspace.store.current));await submit(current);await visibleToast('already here');
  const after=await page.evaluate(()=>({notes:AxiomWorkspace.store.current.notes,tracking:AxiomWorkspace.store.current.settings.assumptionTracking}));assert.deepEqual(after.notes,current.notes);assert.deepEqual(after.tracking,current.settings.assumptionTracking);
 });
 await check('A failed final save restores note and research metadata and notifies duplicate panes',async()=>{
  const before=await page.evaluate(()=>{window.__failImportOnly=true;return {notes:structuredClone(AxiomWorkspace.store.current.notes),settings:structuredClone(AxiomWorkspace.store.current.settings),sources:AxiomWorkspace.panes.map(p=>p.controller.getSource())};});
  await submit({schemaVersion:1,notes:[{id:'fail-note',title:'Cannot save',source:'No insertion.'}],settings:{preamble:''}});await visibleToast('full disk');
  const after=await page.evaluate(()=>({notes:AxiomWorkspace.store.current.notes,settings:AxiomWorkspace.store.current.settings,sources:AxiomWorkspace.panes.map(p=>p.controller.getSource())}));assert.deepEqual(after,before);await page.evaluate(()=>window.__failImportOnly=false);
 });
 await check('Malformed derivation metadata is rejected before copying attachments',async()=>{
  const before=await page.evaluate(()=>({calls:window.__attachmentCalls,count:AxiomWorkspace.store.current.notes.length}));await submit({schemaVersion:1,notes:[{id:'bad-note',title:'Bad metadata',source:'Body.',derivationReplays:[{version:999}]}],settings:{},attachments:[{path:'attachments/a.png',base64:'ignored'}]});await visibleToast('invalid or oversized linked derivation');
  assert.deepEqual(await page.evaluate(()=>({calls:window.__attachmentCalls,count:AxiomWorkspace.store.current.notes.length})),before);
 });
 await check('An edit made during delayed attachment restore cannot be overwritten by the imported snapshot',async()=>{
  const before=await page.evaluate(()=>{window.__delayAttachment=true;return AxiomWorkspace.store.current.notes.length;});await submit({schemaVersion:1,notes:[{id:'delayed-note',title:'Delayed import',source:'\\includegraphics{attachments/a.png}'}],settings:{},attachments:[{path:'attachments/a.png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlDsAAAAASUVORK5CYII='}]});
  await page.waitForFunction(()=>typeof window.__resolveAttachment==='function');const changed=await page.evaluate(()=>{const pane=AxiomWorkspace.panes.find(p=>p.state.type==='note'),source=pane.controller.getSource()+'\nLatest typing is kept.';pane.controller.setSource(source);window.__resolveAttachment();window.__delayAttachment=false;return {id:pane.controller.getNoteId(),source};});await visibleToast('changed during import');
  const after=await page.evaluate(id=>({source:AxiomWorkspace.store.current.notes.find(n=>n.id===id).source,count:AxiomWorkspace.store.current.notes.length}),changed.id);assert.equal(after.source,changed.source);assert.equal(after.count,before);
 });
 await check('Attachment restoration preserves current replay snapshots and exact hypothesis locations',async()=>{
  const data=await page.evaluate(async()=>{
   const {makeDerivationPresentation,createReplaySteps,createReplayAnchor}=await import('/derivation-replay.mjs'),{addTrackedAssumption}=await import('/assumption-tracking.mjs');
   const canvas=document.createElement('canvas');canvas.width=canvas.height=2;canvas.getContext('2d').fillRect(0,0,2,2);const image=canvas.toDataURL('image/png').split(',')[1];
   const source='\\includegraphics{attachments/review.png}\n\nAssume $0<a<1$.\n',note={id:'attachment-research',title:'Attachment research',source,preamble:''},anchor=createReplayAnchor(source,0,source.length,{wholeBody:true}),deck=makeDerivationPresentation({sourceTarget:{noteId:note.id},anchor,steps:createReplaySteps(source),label:'Image replay'}),start=source.indexOf('$0<a<1$');
   const tracking=addTrackedAssumption(undefined,{noteId:note.id,source,start,end:start+7},'Image note range').tracking;
   return {schemaVersion:1,notes:[note,deck],settings:{preamble:'',assumptionTracking:tracking},attachments:[{path:'attachments/review.png',base64:image}]};
  });
  await submit(data);await page.waitForFunction(()=>AxiomWorkspace.store.current.notes.some(n=>n.id==='attachment-research'));
  const result=await page.evaluate(async()=>{const v=AxiomWorkspace.store.current,{getDerivationReplayStatus}=await import('/derivation-replay.mjs'),source=v.notes.find(n=>n.id==='attachment-research'),deck=v.notes.find(n=>n.derivationReplays?.[0]?.sourceTarget.noteId===source.id),assumption=v.settings.assumptionTracking.assumptions.find(a=>a.anchor.noteId===source.id);return {source:source.source,record:deck.derivationReplays[0],status:getDerivationReplayStatus(v,deck,deck.derivationReplays[0]).state,anchor:assumption.anchor};});
  assert.match(result.source,/attachments\/restored-/);assert.equal(result.status,'current');assert.equal(result.source.slice(result.anchor.start,result.anchor.end),result.anchor.text);assert.match(result.record.anchor.text,/attachments\/restored-/);assert.equal(result.anchor.status,'resolved');
 });
 assert.deepEqual(errors,[]);await page.screenshot({path:path.join(output,'backup-workspace.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
