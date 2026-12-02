import {loadPlaywright} from './browser-test-runtime.cjs';
/** Actual production main/preload IPC smoke in Linux Electron.
 * The documented AXIOM_SELF_TEST mode skips the unsupported single-instance
 * Unix socket in this environment. Only its old test callback is replaced;
 * production main, preload, origin checks, and renderer preferences are used.
 * This does not establish Windows execution or OS sandbox effectiveness.
 * The test pins only appData to a temporary parent, seeds the previous
 * Axiom Notes profile, and verifies the production rename preserves that data.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {_electron}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url));
const output=path.resolve(process.env.AXIOM_ELECTRON_TEST_OUTPUT||path.join(project,'tests/v15-linux-electron'));
const work=fs.mkdtempSync(path.join(os.tmpdir(),'axiom-ipc-v15-')),appData=path.join(work,'app-data'),userData=path.join(appData,'Axiom Notes');
fs.mkdirSync(output,{recursive:true});fs.mkdirSync(appData);
const {VaultStore}=require(path.join(project,'desktop/vault-store.cjs'));
const originalVault=new VaultStore({userData});
const seed={schemaVersion:1,notes:[{id:'legacy-upgrade-note',title:'Preserved research',source:'Preserved Axiom Notes research. $E=mc^2$',updatedAt:'2026-09-19T00:00:00Z'}],activeId:'legacy-upgrade-note',settings:{fontSize:21,preamble:''}};
assert.equal(originalVault.save(JSON.stringify(seed),originalVault.info().token),true);
const entry=path.join(work,'entry.cjs');
fs.writeFileSync(entry,`process.env.AXIOM_SELF_TEST='1';
delete process.env.AXIOM_TEST_DATA;
require('electron').app.setPath('appData',${JSON.stringify(appData)});
global.__axiomPermissionCalls=[];
require('electron').app.whenReady().then(()=>{
  const session=require('electron').session.defaultSession;
  const setRequest=session.setPermissionRequestHandler.bind(session);
  const setCheck=session.setPermissionCheckHandler.bind(session);
  session.setPermissionRequestHandler=handler=>setRequest((contents,permission,callback,details)=>handler(contents,permission,allowed=>{
    global.__axiomPermissionCalls.push({kind:'request',permission,details,allowed});callback(allowed);
  },details));
  session.setPermissionCheckHandler=handler=>setCheck((contents,permission,origin,details)=>{
    const allowed=handler(contents,permission,origin,details);
    global.__axiomPermissionCalls.push({kind:'check',permission,origin,details,allowed});return allowed;
  });
});
const testPath=require.resolve(${JSON.stringify(path.join(project,'desktop/self-test.cjs'))});
require.cache[testPath]={id:testPath,filename:testPath,loaded:true,exports:{run:async()=>{}}};
require(${JSON.stringify(path.join(project,'desktop/main.cjs'))});
`);
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
// The pinned Playwright version omits its ready-event bootstrap when an
// executablePath is supplied. Load that official harness gate explicitly so
// production startup begins after the debugger has attached.
const loader=path.join(path.dirname(require.resolve('playwright-core/package.json')),'lib/server/electron/loader.js');
const args=['-r',loader,'--no-sandbox','--disable-gpu','--disable-dev-shm-usage'];
if(process.platform==='linux')args.push('--ozone-platform=headless');args.push(entry);
const errors=[];let app;
try{
  app=await _electron.launch({executablePath:process.env.AXIOM_TEST_ELECTRON||require('electron'),args,env,timeout:25000});
  const page=await app.firstWindow({timeout:20000});
  page.on('pageerror',error=>errors.push(error.stack||String(error)));
  await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length>=1,null,{timeout:30000});
  const result=await page.evaluate(async()=>({url:location.href,title:document.title,vault:JSON.parse(Native.readVault()),fonts:await Native.listFonts(),packages:await Native.ensurePackages(['amsmath','graphicx']),fontResources:await Native.fontResources('tgtermes')}));
  assert.equal(result.url,'axiom://app/index.html');
  assert.match(result.title,/AxiomaTeX/);assert.equal(result.vault.notes[0].id,seed.notes[0].id);assert.equal(result.vault.notes[0].source,seed.notes[0].source);
  assert.equal(result.fonts.ok,true);assert.equal(result.packages.ok,true);assert.equal(result.fontResources.ok,true);
  assert.ok(result.fontResources.resources.length>100,'A real bundled TeX font resource set crossed IPC');
  const native=await app.evaluate(({BrowserWindow,app})=>({preferences:BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),userData:app.getPath('userData'),sessionData:app.getPath('sessionData'),name:app.getName()}));
  assert.equal(native.preferences.contextIsolation,true);assert.equal(native.preferences.sandbox,true);assert.equal(native.preferences.nodeIntegration,false);assert.equal(native.userData,userData);assert.equal(native.sessionData,userData);assert.equal(native.name,'AxiomaTeX');
  await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('[data-id="compile-status"]')?.dataset.state),null,{timeout:90000});
  const compilation=await page.evaluate(()=>({state:document.querySelector('[data-id="compile-status"]').dataset.state,log:document.querySelector('[data-id="error-log"]').textContent,bytes:AxiomWorkspace.panes[0].controller.getPDF()?.length}));
  assert.equal(compilation.state,'ready',compilation.log);assert.ok(compilation.bytes>1000);assert.deepEqual(errors,[]);
  await page.screenshot({path:path.join(output,'startup.png')});
  await page.locator('#workspace-mode-beamer').click();
  await page.waitForFunction(()=>{const p=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides');return p?.controller?.isReady?.();},null,{timeout:180000});
  await app.evaluate(async({BrowserWindow})=>{
    const contents=BrowserWindow.getAllWindows()[0].webContents;
    global.__axiomHTMLFullscreenEvents=[];
    contents.on('enter-html-full-screen',()=>global.__axiomHTMLFullscreenEvents.push('enter'));
    contents.on('leave-html-full-screen',()=>global.__axiomHTMLFullscreenEvents.push('leave'));
    await contents.executeJavaScript("document.querySelector('button[aria-label=\"Present slides in full screen\"]').click(); true",true);
  });
  await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('beamer-preview'),null,{timeout:12000});
  const presentation=await page.evaluate(()=>({fullscreenElement:document.fullscreenElement.className,mode:AxiomWorkspace.getMode(),page:AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getPage()}));
  await page.screenshot({path:path.join(output,'beamer-fullscreen.png')});
  await app.evaluate(async({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('document.exitFullscreen()',true));
  await page.waitForFunction(()=>document.fullscreenElement===null);
  const fullscreen=await app.evaluate(()=>({permissionCalls:global.__axiomPermissionCalls,events:global.__axiomHTMLFullscreenEvents}));
  assert.ok(fullscreen.permissionCalls.some(q=>q.permission==='fullscreen'&&q.allowed===true),'Production native handler granted ordinary fullscreen');
  assert.ok(fullscreen.permissionCalls.every(q=>!q.allowed||q.permission==='fullscreen'),'No unrelated permission was granted');
  assert.deepEqual(fullscreen.events,['enter','leave']);
  fullscreen.presentation=presentation;fullscreen.userGesture=true;fullscreen.exited=true;
  assert.deepEqual(errors,[]);
  result.fontResources.resources=result.fontResources.resources.map(resource=>({path:resource.path,base64Length:resource.base64?.length}));
  fs.writeFileSync(path.join(output,'ipc-report.json'),JSON.stringify({ok:true,scope:'Linux Electron production main and preload; AXIOM_SELF_TEST skips single-instance socket only; CLI --no-sandbox is required in this build environment.',windowsExecutionPerformed:false,result,native:{userData,sessionData:native.sessionData,applicationName:native.name,legacyVaultPreserved:true,contextIsolation:native.preferences.contextIsolation,sandboxPreference:native.preferences.sandbox,nodeIntegration:native.preferences.nodeIntegration},compilation,fullscreen,errors},null,2)+'\n');
  console.log(JSON.stringify({ok:true,resources:result.fontResources.resources.length,compilation,fullscreen,windowsExecutionPerformed:false}));
}catch(error){
  fs.writeFileSync(path.join(output,'startup-blocked.json'),JSON.stringify({ok:false,error:error.stack,errors,windowsExecutionPerformed:false},null,2)+'\n');
  console.error(error.stack);process.exitCode=1;
}finally{await app?.close().catch(()=>{});}
