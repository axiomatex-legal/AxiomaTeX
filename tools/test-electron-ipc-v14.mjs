import {loadPlaywright} from './browser-test-runtime.cjs';
/** Actual production main/preload IPC smoke in Linux Electron.
 * The documented AXIOM_SELF_TEST mode skips the unsupported single-instance
 * Unix socket in this environment. Only its old test callback is replaced;
 * production main, preload, origin checks, and renderer preferences are used.
 * This does not establish Windows execution or OS sandbox effectiveness.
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
const output=path.resolve(process.env.AXIOM_ELECTRON_TEST_OUTPUT||path.join(project,'tests/v14-linux-electron'));
const work=fs.mkdtempSync(path.join(os.tmpdir(),'axiom-ipc-v14-')),userData=path.join(work,'user-data');
fs.mkdirSync(output,{recursive:true});fs.mkdirSync(userData);
const entry=path.join(work,'entry.cjs');
fs.writeFileSync(entry,`process.env.AXIOM_SELF_TEST='1';
process.env.AXIOM_TEST_DATA=${JSON.stringify(userData)};
const testPath=require.resolve(${JSON.stringify(path.join(project,'desktop/self-test.cjs'))});
require.cache[testPath]={id:testPath,filename:testPath,loaded:true,exports:{run:async()=>{}}};
require(${JSON.stringify(path.join(project,'desktop/main.cjs'))});
`);
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'];
if(process.platform==='linux')args.push('--ozone-platform=headless');args.push(entry);
const errors=[];let app;
try{
  app=await _electron.launch({executablePath:process.env.AXIOM_TEST_ELECTRON||require('electron'),args,env,timeout:25000});
  const page=await app.firstWindow({timeout:20000});
  page.on('pageerror',error=>errors.push(error.stack||String(error)));
  await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length>=1,null,{timeout:30000});
  const result=await page.evaluate(async()=>({url:location.href,fonts:await Native.listFonts(),packages:await Native.ensurePackages(['amsmath','graphicx']),fontResources:await Native.fontResources('tgtermes')}));
  assert.equal(result.url,'axiom://app/index.html');
  assert.equal(result.fonts.ok,true);assert.equal(result.packages.ok,true);assert.equal(result.fontResources.ok,true);
  assert.ok(result.fontResources.resources.length>100,'A real bundled TeX font resource set crossed IPC');
  const native=await app.evaluate(({BrowserWindow,app})=>({preferences:BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),userData:app.getPath('userData')}));
  assert.equal(native.preferences.contextIsolation,true);assert.equal(native.preferences.sandbox,true);assert.equal(native.preferences.nodeIntegration,false);assert.equal(native.userData,userData);
  await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('[data-id="compile-status"]')?.dataset.state),null,{timeout:90000});
  const compilation=await page.evaluate(()=>({state:document.querySelector('[data-id="compile-status"]').dataset.state,log:document.querySelector('[data-id="error-log"]').textContent,bytes:AxiomWorkspace.panes[0].controller.getPDF()?.length}));
  assert.equal(compilation.state,'ready',compilation.log);assert.ok(compilation.bytes>1000);assert.deepEqual(errors,[]);
  result.fontResources.resources=result.fontResources.resources.map(resource=>({path:resource.path,base64Length:resource.base64?.length}));
  fs.writeFileSync(path.join(output,'ipc-report.json'),JSON.stringify({ok:true,scope:'Linux Electron production main and preload; AXIOM_SELF_TEST skips single-instance socket only; CLI --no-sandbox is required in this build environment.',windowsExecutionPerformed:false,result,native:{userData,contextIsolation:native.preferences.contextIsolation,sandboxPreference:native.preferences.sandbox,nodeIntegration:native.preferences.nodeIntegration},compilation,errors},null,2)+'\n');
  await page.screenshot({path:path.join(output,'startup.png')});
  console.log(JSON.stringify({ok:true,resources:result.fontResources.resources.length,compilation,windowsExecutionPerformed:false}));
}catch(error){
  fs.writeFileSync(path.join(output,'startup-blocked.json'),JSON.stringify({ok:false,error:error.stack,errors,windowsExecutionPerformed:false},null,2)+'\n');
  console.error(error.stack);process.exitCode=1;
}finally{await app?.close().catch(()=>{});}
