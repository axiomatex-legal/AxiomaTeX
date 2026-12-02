/** Real workspace/controller lifecycle with a controllable Native save bridge.
 * TeX startup is suspended here; the separate duplicate-pane/compiler and
 * navigation suites exercise actual rendering. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import {createBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(root,'app/src/main/assets'),output=path.join(root,'tests/v31-pane-lifecycle');fs.mkdirSync(output,{recursive:true});
const fixture={schemaVersion:1,activeId:'note',notes:[{id:'note',title:'Lifecycle note',source:'Original selectable note.'},{id:'deck',title:'Lifecycle deck',...createBeamerDeck({title:'Lifecycle deck',includeTitlePage:false,settings:{followAppearance:false}}),sharedLatexMode:'local'}],settings:{fontSize:21,preamble:'',workspaceMode:'notes',beamerActiveId:'deck',workspace:{orientation:'horizontal',panes:[{id:'live',type:'note',noteId:'note',mode:'live',size:1,zoom:1},{id:'pdf',type:'note',noteId:'note',mode:'pdf',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),file=path.resolve(assets,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');let data=fs.readFileSync(file);if(file.endsWith('/typesetter.mjs'))data=Buffer.concat([data,Buffer.from('\nTypesetter.prototype.load=function(){return new Promise(()=>{});};\n')]);res.end(data);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,{chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}),context=await browser.newContext({viewport:{width:1400,height:950}}),page=await context.newPage(),errors=[],checks=[];
await context.route('**/*',route=>route.request().url().startsWith(origin)||/^(?:blob|data):/.test(route.request().url())?route.continue():route.abort());page.on('pageerror',error=>errors.push(error.stack||String(error)));page.setDefaultTimeout(12000);
await context.addInitScript(fixture=>{
 const s=window.__saveFixture={raw:JSON.stringify(fixture),writes:0,epoch:0,pending:[],info:{id:'fixture',token:'fixture:1',name:'Lifecycle fixture',legacy:false}};
 window.Native={vaultInfo:()=>({...s.info}),readVault:()=>s.raw,onImport(){},onExport(){},listVaults:async()=>({current:s.info,recent:[]}),listFonts:async()=>({ok:true,fonts:[]}),
  supersedeVaultSaves(){s.epoch++;return true;},saveVault(raw,token){if(token!==s.info.token)return false;s.epoch++;s.raw=raw;s.writes++;return true;},
  saveVaultAsync(raw,token){const epoch=s.epoch;return new Promise(resolve=>s.pending.push({raw,token,settle(ok=true){if(epoch!==s.epoch||token!==s.info.token){resolve({ok:false,superseded:true});return;}if(ok){s.raw=raw;s.writes++;resolve({ok:true});}else resolve({ok:false,error:'Fixture write rejected.'});}}));}
 };
},fixture);
async function check(name,run){try{const detail=await run();checks.push({name,ok:true,...detail});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}}
const label=()=>page.locator('.workspace-pane[data-type=note]').first().locator('[data-id=saved-status]');
async function pending(){await page.waitForFunction(()=>__saveFixture.pending.length>0);}
async function acknowledge(ok=true){await page.evaluate(ok=>__saveFixture.pending.shift().settle(ok),ok);await page.waitForTimeout(20);}
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length===2);
 await check('an older autosave acknowledgement cannot mark a newer typing revision Saved',async()=>{
  await page.evaluate(()=>AxiomWorkspace.panes[0].controller.setSource('First asynchronously saved edit.'));await pending();assert.match(await label().textContent(),/Saving/);
  await page.evaluate(()=>AxiomWorkspace.panes[0].controller.setSource('Second current asynchronously saved edit.'));await page.waitForTimeout(430);await acknowledge();assert.match(await label().textContent(),/Saving/);
  await pending();await acknowledge();await page.waitForFunction(()=>[...document.querySelectorAll('.workspace-pane [data-id=saved-status]')].every(n=>n.textContent.startsWith('Saved')));
  assert.equal(await page.evaluate(()=>JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='note').source),'Second current asynchronously saved edit.');
 });
 await check('failed scheduled save stays unsaved and explicit flush retries synchronously',async()=>{
  await page.evaluate(()=>AxiomWorkspace.panes[0].controller.setSource('Preserved after a rejected write.'));await pending();await acknowledge(false);assert.match(await label().textContent(),/Fixture write rejected/);
  const result=await page.evaluate(()=>({ok:AxiomWorkspace.flush(),source:JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='note').source}));assert.equal(result.ok,true);assert.equal(result.source,'Preserved after a rejected write.');assert.match(await label().textContent(),/^Saved/);
 });
 await check('restoring a minimized Live pane commits genuinely dirty hidden DOM',async()=>{
  const result=await page.evaluate(()=>{const w=AxiomWorkspace,p=w.panes[0],live=p.body.querySelector('[data-id=live-editor]');w.minimizePane(p);live.append(document.createTextNode(' Hidden authored text.'));w.restorePane(p);return {source:p.controller.getSource(),text:live.textContent,saved:JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='note').source};});
  assert.match(result.source,/Hidden authored text\./);assert.match(result.text,/Hidden authored text\./);assert.equal(result.saved,result.source);
 });
 await check('restoring deferred but unchanged Live DOM retains the newer sibling source',async()=>{
  const result=await page.evaluate(()=>{const w=AxiomWorkspace,p=w.panes[0],live=p.body.querySelector('[data-id=live-editor]');w.minimizePane(p);w.panes[1].controller.setSource('Newer external source must survive.');const before=live.textContent;w.restorePane(p);return {before,source:p.controller.getSource(),text:live.textContent,saved:JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='note').source};});
  assert.doesNotMatch(result.before,/Newer external source/);assert.equal(result.source,'Newer external source must survive.');assert.equal(result.text,result.source);assert.equal(result.saved,result.source);
 });
 await check('unchanged minimize and restore preserve the existing Live text nodes and source selection',async()=>{
  const result=await page.evaluate(()=>{const w=AxiomWorkspace,p=w.panes[0],live=p.body.querySelector('[data-id=live-editor]'),source=p.controller.getSource();p.controller.showSourceSelection({documentId:'note',source,start:0,end:5});const node=live.firstChild;w.minimizePane(p);w.restorePane(p);return {sameNode:node===live.firstChild,selection:p.controller.getSourceSelection()};});
  assert.equal(result.sameNode,true);assert.equal(result.selection.start,0);assert.equal(result.selection.end,5);
 });
 await check('composition text survives minimize and restore before its final composition event',async()=>{
  const result=await page.evaluate(()=>{const w=AxiomWorkspace,p=w.panes[0],live=p.body.querySelector('[data-id=live-editor]');live.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));live.append(document.createTextNode(' 中文 committed composition.'));live.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,inputType:'insertCompositionText',data:'中文'}));w.minimizePane(p);w.restorePane(p);live.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文'}));w.flush();return {source:p.controller.getSource(),text:live.textContent,saved:JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='note').source};});
  assert.match(result.source,/中文 committed composition/);assert.match(result.text,/中文 committed composition/);assert.equal(result.saved,result.source);
 });
 await check('a cached Live mode never serializes its unchanged old DOM over an external revision',async()=>{
  const result=await page.evaluate(()=>{const w=AxiomWorkspace,p=w.panes[0],live=p.body.querySelector('[data-id=live-editor]');w.switchMode('beamer');const n=w.store.current.notes.find(n=>n.id==='note');n.source='Updated while Note Taking is cached.';w.store.notify('external-cached-edit');const stale=live.textContent;w.flush();const saved=JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='note').source;w.switchMode('notes');return {stale,saved,source:p.controller.getSource(),text:live.textContent};});
  assert.doesNotMatch(result.stale,/Updated while Note Taking/);assert.equal(result.saved,'Updated while Note Taking is cached.');assert.equal(result.source,result.saved);assert.equal(result.text,result.saved);
 });
 await check('Beamer typing stages the real deck immediately and scheduled acknowledgement updates its label',async()=>{
  await page.evaluate(()=>AxiomWorkspace.switchMode('beamer'));await page.waitForTimeout(30);
  const result=await page.evaluate(()=>{const p=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor'),before=__saveFixture.writes;p.controller.setSource('Staged Beamer computation $x^2$.');return {writes:__saveFixture.writes-before,source:p.controller.getSession().note.source,status:p.body.querySelector('[data-id=saved-status]').textContent};});
  assert.equal(result.writes,0);assert.match(result.source,/Staged Beamer computation/);assert.match(result.status,/Saving/);await pending();await acknowledge();await page.waitForFunction(()=>document.querySelector('.workspace-pane[data-type=beamer-editor] [data-id=saved-status]').textContent.startsWith('Saved'));
  assert.match(await page.evaluate(()=>JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='deck').source),/Staged Beamer computation/);
 });
 await check('closing or explicitly flushing supersedes pending acknowledgements without reverting source',async()=>{
  const result=await page.evaluate(()=>{const p=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor');p.controller.setSource('Final explicit frame barrier.');return p.controller.getSource();});await pending();await page.evaluate(()=>AxiomWorkspace.flush());await acknowledge();assert.match(await page.evaluate(()=>JSON.parse(__saveFixture.raw).notes.find(n=>n.id==='deck').source),/Final explicit frame barrier/);assert.equal(await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor').controller.getSource()),result);
 });
 assert.deepEqual(errors,[]);await page.screenshot({path:path.join(output,'lifecycle-final.png')});
}catch(error){console.error(error.stack);process.exitCode=1;}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:checks.every(row=>row.ok)&&errors.length===0,scope:'Production workspace/controller and VaultStore lifecycle with a controlled Native async bridge; TeX load suspended.',checks,errors},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
