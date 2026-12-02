/** Real production Electron typing, including the native storage bridge. Run
 * against an explicit readonly source tree to obtain the paired baseline.
 * Fixtures and profiles live in unique /tmp folders, outside workspace syncing.
 * Usage: node tools/benchmark-vault-typing-electron-v31.mjs [sourceRoot] [output]
 */
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {loadPlaywright} from './browser-test-runtime.cjs';
const require=createRequire(import.meta.url),{_electron}=loadPlaywright();
const project=path.resolve(process.argv[2]||fileURLToPath(new URL('../',import.meta.url))),output=path.resolve(process.argv[3]||'tests/v31-vault-typing-electron-after.json');
const {VaultStore}=require(path.join(project,'desktop/vault-store.cjs'));
const yieldMode=process.argv[4]||'immediate';
const work=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-typing-v31-')),report={diagnostic:true,yieldMode,scheduledSavePath:yieldMode==='sync'?'diagnostic override through existing synchronous store.save':'production autosave',sourceRoot:project,runtime:process.version,platform:process.platform,electronBootstrap:'Pinned playwright-core official Electron loader, explicitly preloaded with -r for the custom executable path.',cases:[],scope:'Actual production Linux Electron main/preload and real atomic filesystem commits; typing uses native keyboard input. No Windows execution. Main-process native save timing excludes IPC encoding; renderer preparation timing includes synchronous invoke encoding.'};
const sha256=value=>createHash('sha256').update(value).digest('hex');
const noteSourcesHash=notes=>{const hash=createHash('sha256');for(const note of notes)hash.update(JSON.stringify([note.id,note.source])).update('\n');return hash.digest('hex');};
const round=n=>Math.round(n*100)/100,quantile=(values,q)=>{const a=[...values].sort((a,b)=>a-b);return round(a[Math.min(a.length-1,Math.floor(q*a.length))]||0);};
try{
  for(const config of [{name:'10000-short',count:10000,characters:1600}]){
    const userData=path.join(work,config.name),activePath=path.join(userData,'active');fs.mkdirSync(activePath,{recursive:true});
    const store=new VaultStore({userData});store.openFolder(activePath);
    const initial='The active note stays short while the vault is large. ';
    const phrase='A mathematical statement retains all its evidence and supporting computations. ';
    const source=phrase.repeat(Math.ceil(config.characters/phrase.length)).slice(0,config.characters);
    const seed={schemaVersion:1,activeId:'active',notes:Array.from({length:config.count},(_,i)=>({id:i?'background-'+i:'active',title:i?'Research '+i:'Active note',source:i?source:initial})),settings:{preamble:'',fontSize:21,workspaceMode:'notes',workspace:{orientation:'horizontal',panes:[{id:'source',type:'note',noteId:'active',mode:'source',size:1,zoom:1}]}}};
    assert.equal(store.save(JSON.stringify(seed),store.token),true,store.lastError);
    const entry=path.join(work,config.name+'.cjs');fs.writeFileSync(entry,`process.env.AXIOM_SELF_TEST='1';process.env.AXIOM_TEST_DATA=${JSON.stringify(userData)};
const {VaultStore}=require(${JSON.stringify(path.join(project,'desktop/vault-store.cjs'))});global.v31saves=[];global.v31slices=[];global.v31events=[];const epoch=()=>performance.timeOrigin+performance.now();
const save=VaultStore.prototype.save;VaultStore.prototype.save=function(raw,token){const start=performance.now(),startEpoch=epoch();try{return save.call(this,raw,token);}finally{global.v31saves.push({kind:'sync',startEpoch,endEpoch:epoch(),wallMs:performance.now()-start,bytes:raw.length});}};
const saveAsync=VaultStore.prototype.saveAsync;if(saveAsync)VaultStore.prototype.saveAsync=async function(raw,token,options){const start=performance.now(),startEpoch=epoch();let yieldIndex=0;const yieldControl=()=>new Promise(resolve=>{const index=yieldIndex++;global.v31events.push({kind:'yield-start',index,epoch:epoch()});const resume=()=>{global.v31events.push({kind:'yield-end',index,epoch:epoch()});resolve();};if(${JSON.stringify(yieldMode)}==='timer')setTimeout(resume,0);else setImmediate(resume);});try{return await saveAsync.call(this,raw,token,{...options,yieldControl});}finally{global.v31saves.push({kind:'async',startEpoch,endEpoch:epoch(),wallMs:performance.now()-start,bytes:raw.length});}};
const transaction=VaultStore.prototype.saveTransaction;if(transaction)VaultStore.prototype.saveTransaction=function(...args){const iterator=transaction.apply(this,args),next=iterator.next.bind(iterator);let phase=0;iterator.next=(...values)=>{const start=performance.now(),startEpoch=epoch();try{return next(...values);}finally{global.v31slices.push({phase:phase++,startEpoch,endEpoch:epoch(),ms:performance.now()-start});}};return iterator;};
const testPath=require.resolve(${JSON.stringify(path.join(project,'desktop/self-test.cjs'))});require.cache[testPath]={id:testPath,filename:testPath,loaded:true,exports:{run:async()=>{}}};require(${JSON.stringify(path.join(project,'desktop/main.cjs'))});`);
    let app;try{
      const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
      const loader=path.join(path.dirname(require.resolve('playwright-core/package.json')),'lib/server/electron/loader.js');
      app=await _electron.launch({executablePath:process.env.AXIOM_TEST_ELECTRON||require('electron'),args:['-r',loader,'--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--ozone-platform=headless',entry],env,timeout:25000});
      const page=await app.firstWindow();const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length&&document.querySelector('[data-id="compile-status"]')?.dataset.state==='ready',null,{timeout:90000});
      // Backlinks acknowledge the initial worker index. Avoid measuring typing
      // while the 8–16 MB first-time search index is still being constructed.
      await page.waitForFunction(()=>/^\d+ notes?$/.test(document.querySelector('.backlink-count')?.textContent||''),null,{timeout:45000});
      await page.waitForTimeout(750);
      let profiler=null;if(process.env.AXIOM_TIMELINE_CPU==='1'){profiler=await page.context().newCDPSession(page);await profiler.send('Profiler.enable');await profiler.send('Profiler.start');}
      const editor=page.locator('[data-id="source-editor"]');await editor.focus();await editor.evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
      if(yieldMode==='sync')await page.evaluate(()=>{const s=AxiomWorkspace.store;s.autosave=origin=>{const ok=s.save(origin);return Promise.resolve({ok,current:true,error:s.error,historyWarning:s.historyWarning||''});};});
      await page.evaluate(()=>{
        const s=AxiomWorkspace.store;window.v31={gaps:[],inputs:[],saves:[],events:[],last:performance.now(),previousInput:null};const epoch=()=>performance.timeOrigin+performance.now();
        const seed=s.commandUsageIndex.seed.bind(s.commandUsageIndex);s.commandUsageIndex.seed=(records)=>{const startEpoch=epoch();try{return seed(records);}finally{v31.events.push({kind:'usage-seed',epoch:startEpoch,endEpoch:epoch(),records:records.length});}};const notify=s.notify.bind(s);s.notify=(...args)=>{const startEpoch=epoch();try{return notify(...args);}finally{v31.events.push({kind:'store-notify',epoch:startEpoch,endEpoch:epoch(),origin:args[0]});}};
        const method=typeof s.autosave==='function'?'autosave':'save',save=s[method].bind(s);s[method]=(...args)=>{const start=performance.now(),startEpoch=epoch(),capturedChars=s.current.notes.find(n=>n.id==='active').source.length-54;v31.events.push({kind:'store-start',epoch:startEpoch,capturedChars});const result=save(...args);v31.saves.push({method,startEpoch,endEpoch:epoch(),capturedChars,prepareMs:performance.now()-start});Promise.resolve(result).then(out=>v31.events.push({kind:'store-ack',epoch:epoch(),ok:typeof out==='boolean'?out:out?.ok,current:out?.current,capturedChars}));return result;};
        const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(value,...args){if(value&&['update','backlinks','search'].includes(value.kind))v31.events.push({kind:'worker-'+value.kind,epoch:epoch(),upserts:value.upserts?.length});return post.call(this,value,...args);};
        v31.timer=setInterval(()=>{const t=performance.now();v31.gaps.push(t-v31.last);v31.last=t;},16);
        document.querySelector('[data-id="source-editor"]').addEventListener('input',()=>{const t=performance.now();v31.events.push({kind:'input',epoch:epoch(),characters:document.querySelector('[data-id="source-editor"]').value.length-54});if(v31.previousInput!==null)v31.inputs.push(t-v31.previousInput);v31.previousInput=t;});
      });
      await app.evaluate(({BrowserWindow})=>{global.v31saves=[];global.v31slices=[];global.v31events=[];BrowserWindow.getAllWindows()[0].webContents.on('before-input-event',(_event,input)=>{if(input.type==='keyDown'||input.type==='char')global.v31events.push({kind:'main-input',epoch:performance.timeOrigin+performance.now(),inputType:input.type,key:input.key});});});const started=performance.now(),typed='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      await editor.pressSequentially(typed,{delay:55});const typingMs=performance.now()-started;
      await page.waitForFunction(()=>document.querySelector('[data-id="saved-status"]')?.textContent.startsWith('Saved'),null,{timeout:15000});
      await page.waitForTimeout(200);
      const renderer=await page.evaluate(()=>{clearInterval(v31.timer);const s=AxiomWorkspace.store;return {gaps:v31.gaps,inputs:v31.inputs,saves:v31.saves,events:v31.events,status:document.querySelector('[data-id="saved-status"]').textContent,source:s.current.notes.find(n=>n.id==='active').source,pending:!!s.autosaveRunning};});
      const native=await app.evaluate(()=>({saves:global.v31saves,slices:global.v31slices,events:global.v31events})),saved=JSON.parse(fs.readFileSync(path.join(activePath,'.axiom/state.json'),'utf8')).data;
      assert.equal(renderer.source,initial+typed);assert.equal(saved.notes.find(n=>n.id==='active').source,initial+typed);assert.equal(renderer.pending,false);assert.deepEqual(errors,[]);
      const sourceHashes={algorithm:'sha256',expected:sha256(initial+typed),renderer:sha256(renderer.source),disk:sha256(saved.notes.find(n=>n.id==='active').source),expectedAllNoteSources:noteSourcesHash(seed.notes.map(note=>note.id==='active'?{...note,source:initial+typed}:note)),diskAllNoteSources:noteSourcesHash(saved.notes)};
      assert.equal(sourceHashes.expectedAllNoteSources,sourceHashes.diskAllNoteSources);assert.equal(sourceHashes.renderer,sourceHashes.expected);assert.equal(sourceHashes.disk,sourceHashes.expected);
      const result={...config,sourceCharacters:seed.notes.reduce((sum,n)=>sum+n.source.length,0),typingMs:round(typingMs),expectedNominalTypingMs:typed.length*55,charactersTyped:typed.length,heartbeat:{maxMs:quantile(renderer.gaps,1),p95Ms:quantile(renderer.gaps,.95),over50:renderer.gaps.filter(n=>n>50).length,over100:renderer.gaps.filter(n=>n>100).length},inputIntervals:{maxMs:quantile(renderer.inputs,1),p95Ms:quantile(renderer.inputs,.95)},rendererSaves:renderer.saves.map(row=>({...row,prepareMs:round(row.prepareMs)})),nativeSaves:native.saves.map(row=>({...row,wallMs:round(row.wallMs)})),nativeSlices:native.slices.map(row=>({...row,ms:round(row.ms)})),maxNativeSliceMs:native.slices.length?quantile(native.slices.map(row=>row.ms),1):quantile(native.saves.map(row=>row.wallMs),1),savedStatus:renderer.status,exactFinalDiskSource:true,sourceHashes,timeline:{renderer:renderer.events,native:native.events},errors};
      if(profiler){const {profile}=await profiler.send('Profiler.stop');fs.writeFileSync(output.replace(/\.json$/,'.cpuprofile'),JSON.stringify(profile));await profiler.detach();}
      report.cases.push(result);console.log(JSON.stringify(result));fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
    }finally{await app?.close().catch(()=>{});}
  }
}finally{fs.rmSync(work,{recursive:true,force:true});}
