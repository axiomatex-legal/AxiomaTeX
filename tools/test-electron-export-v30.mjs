import {loadPlaywright} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {PDFDocument,rgb} from '../app/src/main/assets/vendor/pdf-lib.mjs';

/** Actual production main/preload and filesystem export gate in host Electron.
 * Only showSaveDialog's selection is replaced with synthetic temporary paths.
 * AXIOM_SELF_TEST skips the unsupported single-instance socket, as in the
 * existing production IPC smoke. This does not exercise native Windows dialogs.
 */
const require=createRequire(import.meta.url),{_electron}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url));
const output=path.resolve(process.env.AXIOM_ELECTRON_EXPORT_OUTPUT||path.join(project,'tests/v30-linux-electron-export'));
const work=fs.mkdtempSync(path.join(os.tmpdir(),'axiom-export-v30-')),userData=path.join(work,'user-data'),exportsDirectory=path.join(work,'exported');
fs.mkdirSync(output,{recursive:true});fs.mkdirSync(exportsDirectory);
const {VaultStore}=require(path.join(project,'desktop/vault-store.cjs'));
const seedStore=new VaultStore({userData});
const seed={schemaVersion:1,notes:[{id:'export-gate-note',title:'Export verification',source:'The native export test preserves this note. $x^2+y^2=z^2$',updatedAt:'2026-10-04T00:00:00Z'}],activeId:'export-gate-note',settings:{fontSize:21,preamble:''}};
assert.equal(seedStore.save(JSON.stringify(seed),seedStore.info().token),true);
const entry=path.join(work,'entry.cjs');
fs.writeFileSync(entry,`process.env.AXIOM_SELF_TEST='1';
process.env.AXIOM_TEST_DATA=${JSON.stringify(userData)};
const testPath=require.resolve(${JSON.stringify(path.join(project,'desktop/self-test.cjs'))});
require.cache[testPath]={id:testPath,filename:testPath,loaded:true,exports:{run:async()=>{}}};
require(${JSON.stringify(path.join(project,'desktop/main.cjs'))});
`);
const document=await PDFDocument.create();
document.addPage([180,100]).drawRectangle({x:15,y:15,width:140,height:65,color:rgb(.13,.48,.39)});
const fixtures=[
  {extension:'svg',mime:'image/svg+xml',label:'SVG drawing',bytes:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="100"><title>Native export α</title><path fill="#217a63" d="M15 15h140v65H15z"/></svg>\n')},
  {extension:'pdf',mime:'application/pdf',label:'PDF document',bytes:Buffer.from(await document.save())},
  {extension:'png',mime:'image/png',label:'PNG image',bytes:fs.readFileSync(path.join(project,'desktop/icon.png'))}
];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const checks=[],errors=[];let app;
const check=async(name,run)=>{const details=await run();checks.push({name,ok:true,...details});console.log('PASS '+name);};
try{
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'];
  if(process.platform==='linux')args.push('--ozone-platform=headless');args.push(entry);
  app=await _electron.launch({executablePath:process.env.AXIOM_TEST_ELECTRON||require('electron'),args,env,timeout:25000});
  const page=await app.firstWindow({timeout:20000});
  page.on('pageerror',error=>errors.push(error.stack||String(error)));
  await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length&&Native.vaultInfo()?.token,null,{timeout:30000});
  assert.equal(await page.evaluate(()=>location.href),'axiom://app/index.html');
  await app.evaluate(({dialog})=>{
    global.__axiomExportGate={queue:[],calls:[],pending:[]};
    dialog.showSaveDialog=async(_window,options)=>{
      const gate=global.__axiomExportGate,choice=gate.queue.shift();
      if(!choice)throw Error('Unexpected save dialog in export test.');
      gate.calls.push(JSON.parse(JSON.stringify(options)));
      if(choice.hold)return new Promise(resolve=>gate.pending.push(()=>resolve({canceled:false,filePath:choice.filePath})));
      return {canceled:!!choice.canceled,...(!choice.canceled?{filePath:choice.filePath}:{})};
    };
  });
  const enqueue=choice=>app.evaluate((_electron,choice)=>{global.__axiomExportGate.queue.push(choice);},choice);
  const callCount=()=>app.evaluate(()=>global.__axiomExportGate.calls.length);
  for(const fixture of fixtures){
    await check(fixture.extension.toUpperCase()+' export uses the production bridge, exact bytes and correct save filter',async()=>{
      const filename='native-drawing.'+fixture.extension,filePath=path.join(exportsDirectory,filename);
      await enqueue({filePath});
      const result=await page.evaluate(({filename,mime,base64})=>Native.exportFile(filename,mime,base64,Native.vaultInfo().token),{filename,mime:fixture.mime,base64:fixture.bytes.toString('base64')});
      assert.equal(result.ok,true,result.error);
      const actual=fs.readFileSync(filePath);assert.deepEqual(actual,fixture.bytes);
      const options=await app.evaluate(()=>global.__axiomExportGate.calls.at(-1));
      assert.equal(options.title,'Export from AxiomaTeX');
      assert.equal(path.basename(options.defaultPath),filename);
      assert.deepEqual(options.filters,[{name:fixture.label,extensions:[fixture.extension]}]);
      assert.deepEqual(options.properties,['showOverwriteConfirmation','createDirectory']);
      fs.copyFileSync(filePath,path.join(output,filename));
      return {bytes:actual.length,sha256:digest(actual),filter:options.filters[0],defaultFilename:path.basename(options.defaultPath)};
    });
  }
  await check('A stale token is rejected before showing a dialog or writing bytes',async()=>{
    const before=await callCount(),filename='rejected-before.svg';
    const result=await page.evaluate(filename=>Native.exportFile(filename,'image/svg+xml',btoa('<svg/>'),'revoked-export-token'),filename);
    assert.equal(result.ok,false);assert.match(result.error,/vault|stale|changed/i);
    assert.equal(await callCount(),before);assert.equal(fs.existsSync(path.join(exportsDirectory,filename)),false);
    return {dialogsShown:0,filesWritten:0,error:result.error};
  });
  await check('Canceling the save dialog preserves the established cancellation result without writing a file',async()=>{
    const filename='cancelled.svg',filePath=path.join(exportsDirectory,filename);
    await enqueue({canceled:true});
    const result=await page.evaluate(filename=>Native.exportFile(filename,'image/svg+xml',btoa('<svg/>')),filename);
    assert.equal(result.ok,false);assert.equal(result.error,'Export cancelled.');assert.equal(fs.existsSync(filePath),false);
    return {filesWritten:0,error:result.error};
  });
  await check('A token revoked while the dialog is pending cannot write after a real vault reload',async()=>{
    const filename='rejected-after.svg',filePath=path.join(exportsDirectory,filename),token=await page.evaluate(()=>Native.vaultInfo().token);
    await enqueue({filePath,hold:true});
    await page.evaluate(({filename,token})=>{window.__axiomPendingExport=Native.exportFile(filename,'image/svg+xml',btoa('<svg/>'),token);},{filename,token});
    let waiting=false;
    for(let attempt=0;attempt<100&&!waiting;attempt++){
      waiting=await app.evaluate(()=>global.__axiomExportGate.pending.length===1);
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.equal(waiting,true,'The real export handler is waiting for its save-dialog choice');
    const reloaded=await page.evaluate(async token=>{const result=await Native.reloadVault({vaultToken:token});if(result.ok)AxiomWorkspace.store.replace(result);return result;},token);
    assert.equal(reloaded.ok,true,reloaded.error);assert.notEqual(reloaded.vault.token,token);
    await app.evaluate(()=>global.__axiomExportGate.pending.shift()());
    const result=await page.evaluate(()=>window.__axiomPendingExport);
    assert.equal(result.ok,false);assert.match(result.error,/vault|stale|changed/i);assert.equal(fs.existsSync(filePath),false);
    await page.reload();
    await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length&&AxiomWorkspace.store.info.token===Native.vaultInfo().token,null,{timeout:30000});
    const preserved=await page.evaluate(()=>JSON.parse(Native.readVault()).notes.find(note=>note.id==='export-gate-note'));
    assert.equal(preserved.source,seed.notes[0].source);
    return {filesWritten:0,tokenChanged:true,sourcePreserved:true,error:result.error};
  });
  assert.deepEqual(errors,[]);
  const preferences=await app.evaluate(({BrowserWindow})=>{const value=BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();return {contextIsolation:value.contextIsolation,sandboxPreference:value.sandbox,nodeIntegration:value.nodeIntegration};});
  assert.deepEqual(preferences,{contextIsolation:true,sandboxPreference:true,nodeIntegration:false});
  const report={ok:true,scope:'Official host Linux Electron, production main/preload, Native.exportFile, real token validation and exact filesystem writes. Only showSaveDialog selection is stubbed to temporary destinations. AXIOM_SELF_TEST bypasses the single-instance socket; headless CLI uses --no-sandbox.',windowsExecutionPerformed:false,nativeWindowsDialogsPerformed:false,checks,errors,preferences};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
}catch(error){
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack,windowsExecutionPerformed:false},null,2)+'\n');
  throw error;
}finally{await app?.close().catch(()=>{});}
