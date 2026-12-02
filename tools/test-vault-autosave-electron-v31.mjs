/** Production Linux Electron main/preload + real disk transactions. Only async
 * delivery is held to exercise ordering; one backup rename injects disk failure. */
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {loadPlaywright} from './browser-test-runtime.cjs';
const require=createRequire(import.meta.url),{_electron}=loadPlaywright(),project=fileURLToPath(new URL('../',import.meta.url));
const output=path.join(project,'tests/v31-vault-autosave-electron'),work=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-autosave-v31-')),userData=path.join(work,'profile');fs.mkdirSync(output,{recursive:true});
const {VaultStore}=require('../desktop/vault-store.cjs'),seedStore=new VaultStore({userData});
const seed={schemaVersion:1,notes:[{id:'one',title:'Autosave verification',source:'Initial source',updatedAt:'2026-10-04T00:00:00Z'}],activeId:'one',settings:{preamble:'',fontSize:21,workspaceMode:'notes',workspace:{orientation:'horizontal',panes:[{id:'source',type:'note',noteId:'one',mode:'source',size:1,zoom:1}]}}};
assert.equal(seedStore.save(JSON.stringify(seed),seedStore.token),true);
const entry=path.join(work,'entry.cjs');fs.writeFileSync(entry,`process.env.AXIOM_SELF_TEST='1';process.env.AXIOM_TEST_DATA=${JSON.stringify(userData)};
const {ipcMain}=require('electron'),fs=require('node:fs');global.v31={hold:false,pending:[],released:[],calls:[],failBackup:false,holdPreparation:false,preparation:[],preparationResults:[]};
const {VaultStore}=require(${JSON.stringify(path.join(project,'desktop/vault-store.cjs'))}),saveAsync=VaultStore.prototype.saveAsync;VaultStore.prototype.saveAsync=async function(raw,token,options){const result=await saveAsync.call(this,raw,token,{...options,yieldControl:()=>global.v31.holdPreparation?new Promise(resolve=>global.v31.preparation.push(resolve)):new Promise(resolve=>setImmediate(resolve))});global.v31.preparationResults.push(result);return result;};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,handler)=>{if(channel!=='axiom:save-async')return handle(channel,handler);global.v31.actual=handler;return handle(channel,(event,payload)=>{global.v31.calls.push({sequence:payload.sequence,session:payload.session,token:payload.vaultToken,bytes:payload.raw.length});if(!global.v31.hold)return handler(event,payload);return new Promise(resolve=>global.v31.pending.push(async()=>{const result=await handler(event,payload);global.v31.released.push(result);resolve(result);return result;}));});};
const rename=fs.renameSync;fs.renameSync=function(from,to){if(global.v31.failBackup&&to===${JSON.stringify(path.join(userData,'notes','.axiom/state.backup.json'))})throw Error('Simulated native backup write failure');return rename.call(this,from,to);};
const testPath=require.resolve(${JSON.stringify(path.join(project,'desktop/self-test.cjs'))});require.cache[testPath]={id:testPath,filename:testPath,loaded:true,exports:{run:async()=>{}}};require(${JSON.stringify(path.join(project,'desktop/main.cjs'))});
`);
let app,page;const checks=[],errors=[];const check=async(name,run)=>{const details=await run();checks.push({name,ok:true,...details});console.log('PASS '+name);};
const main=fn=>app.evaluate(fn),held=()=>main(()=>global.v31.pending.length),release=()=>main(()=>global.v31.pending.shift()());
const source=()=>page.evaluate(()=>JSON.parse(Native.readVault()).notes.find(n=>n.id==='one').source);
try{
  // Playwright omits its bootstrap when executablePath is explicit. Retain
  // the official ready-event gate so application startup cannot race attach.
  const loader=path.join(path.dirname(require.resolve('playwright-core/package.json')),'lib/server/electron/loader.js');
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const args=['-r',loader,'--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--ozone-platform=headless',entry];
  app=await _electron.launch({executablePath:process.env.AXIOM_TEST_ELECTRON||require('electron'),args,env,timeout:25000});page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.stack||String(e)));await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length&&typeof Native.saveVaultAsync==='function');
  const waitHeld=async()=>{for(let i=0;i<100;i++){if(await held())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('The production invoke request did not reach the delayed handler.');};
  await check('Actual Native async save acknowledges a complete filesystem commit',async()=>{
    const out=await page.evaluate(async()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Async committed source';return s.autosave('electron-test');});assert.equal(out.ok,true,out.error);assert.equal(out.current,true);assert.equal(await source(),'Async committed source');
    assert.equal(JSON.parse(fs.readFileSync(path.join(userData,'notes','vault.json'))).notes[0].source,'Async committed source');return {productionIPC:true,realDisk:true};
  });
  await check('A later synchronous flush rejects an older invoke delivered afterward',async()=>{
    await main(()=>{global.v31.hold=true;});await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Old queued source';window.v31pending=s.autosave('old');});await waitHeld();
    assert.equal(await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Newest synchronous source';return s.save('flush');}),true);const pending=await page.evaluate(()=>window.v31pending);assert.equal(pending.superseded,true);
    const late=await release();assert.equal(late.superseded,true);assert.equal(await source(),'Newest synchronous source');await main(()=>{global.v31.hold=false;});return {lateRejected:true};
  });
  await check('A failed renderer-validation barrier also revokes an older native request',async()=>{
    await main(()=>{global.v31.hold=true;});await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Must not reach disk';window.v31pending=s.autosave('old');});await waitHeld();
    const out=await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='x\n'.repeat(10001);return {ok:s.save('flush'),error:s.error};});assert.equal(out.ok,false);assert.match(out.error,/10,000/);assert.equal((await release()).superseded,true);assert.equal(await source(),'Newest synchronous source');
    await main(()=>{global.v31.hold=false;});assert.equal(await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Recovered valid source';return s.save('flush');}),true);return {validationPreserved:true};
  });
  await check('A real synchronous barrier cancels native work already suspended inside read-only preparation',async()=>{
    await main(()=>{global.v31.holdPreparation=true;});await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Native preparation pending';window.v31pending=s.autosave('native-preparation');});
    for(let i=0;i<100;i++){if(await main(()=>global.v31.preparation.length))break;await new Promise(resolve=>setTimeout(resolve,10));}
    assert.equal(await main(()=>global.v31.preparation.length),1);
    assert.equal(await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Recovered valid source';return s.save('flush');}),true);
    assert.equal((await page.evaluate(()=>window.v31pending)).superseded,true);await main(()=>{global.v31.holdPreparation=false;global.v31.preparation.shift()();});
    for(let i=0;i<100;i++){if(await main(()=>global.v31.preparationResults.at(-1)?.superseded))break;await new Promise(resolve=>setTimeout(resolve,10));}
    assert.equal(await main(()=>global.v31.preparationResults.at(-1).superseded),true);assert.equal(await source(),'Recovered valid source');return {nativeResumeRejected:true,realSyncBarrier:true};
  });
  await check('Real native backup failure returns an error acknowledgement and the unchanged candidate retries',async()=>{
    await main(()=>{global.v31.failBackup=true;});const out=await page.evaluate(async()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Retry after native failure';return s.autosave('failure');});assert.equal(out.ok,false);assert.match(out.error,/Simulated native backup/);assert.equal(await source(),'Recovered valid source');
    await main(()=>{global.v31.failBackup=false;});const retry=await page.evaluate(()=>AxiomWorkspace.store.autosave('retry'));assert.equal(retry.ok,true,retry.error);assert.equal(await source(),'Retry after native failure');return {error:out.error,retried:true};
  });
  await check('Real vault reload releases the old renderer wait and rejects its stale native token',async()=>{
    await main(()=>{global.v31.hold=true;});await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Old token pending';window.v31pending=s.autosave('old-token');});await waitHeld();
    const token=await page.evaluate(()=>AxiomWorkspace.store.info.token);const reloaded=await page.evaluate(async()=>{const s=AxiomWorkspace.store,r=await Native.reloadVault({vaultToken:s.info.token});s.replace(r);return r.vault.token;});assert.notEqual(reloaded,token);assert.equal((await page.evaluate(()=>window.v31pending)).superseded,true);
    await main(()=>{global.v31.hold=false;});const fresh=await page.evaluate(async()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='New token saved';return s.autosave('new-token');});assert.equal(fresh.ok,true);const old=await release();assert.equal(old.ok,false);assert.match(old.error,/changed/);assert.equal(await source(),'New token saved');return {freshSaveDidNotWaitForOld:true};
  });
  await check('A real renderer reload establishes a new save session that invalidates old invoke delivery',async()=>{
    await main(()=>{global.v31.hold=true;});await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes[0].source='Old renderer pending';window.v31pending=s.autosave('old-renderer');s.current.notes[0].source='Renderer reload preserved';s.save('flush');});await waitHeld();const previous=await main(()=>global.v31.calls.at(-1).session);
    await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length);await main(()=>{global.v31.hold=false;});const out=await page.evaluate(()=>AxiomWorkspace.store.autosave('new-renderer'));assert.equal(out.ok,true);const current=await main(()=>global.v31.calls.at(-1).session);assert.notEqual(current,previous);
    const old=await release();assert.equal(old.ok,false);assert.equal(await source(),'Renderer reload preserved');return {newSession:true};
  });
  await check('The production async handler refuses another Electron webContents sender',async()=>{
    const out=await app.evaluate(async({BrowserWindow})=>{const other=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});try{return await global.v31.actual({sender:other.webContents,senderFrame:other.webContents.mainFrame},{raw:'{}',vaultToken:'invalid',session:'invalid',sequence:999});}finally{other.destroy();}});assert.equal(out.ok,false);assert.match(out.error,/rejected/i);return {authorizedSenderCheck:true};
  });
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors,scope:'Production Linux Electron main/preload and real disk; controlled delivery delay and injected backup rename failure; Windows dialogs not exercised.'},null,2)+'\n');
}catch(error){fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2)+'\n');throw error;}
finally{await app?.close().catch(()=>{});fs.rmSync(work,{recursive:true,force:true});}
