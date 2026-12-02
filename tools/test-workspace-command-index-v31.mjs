/** Actual workspace command-usage seeding. The compiler is deliberately held
 * at load(): this tests cache identity and retained command counts, not TeX. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';

const project=path.resolve(process.env.AXIOM_USAGE_PROJECT||fileURLToPath(new URL('../',import.meta.url)));
const output=path.resolve(process.env.AXIOM_USAGE_OUTPUT||path.join(project,'tests/v31-workspace-command-index'));
const assets=path.join(project,'app/src/main/assets');fs.mkdirSync(output,{recursive:true});
const initial={schemaVersion:1,activeId:'active',notes:[
  {id:'active',title:'Active note',source:'A paragraph with $\\alpha$.\n',preamble:'\\newcommand{\\OnlyInPreamble}{x}\n'},
  {id:'other',title:'Other note',source:'Other prose with $\\beta$.\n',preamble:'\\newcommand{\\OtherPreamble}{y}\n'}
],settings:{fontSize:19,preamble:'',workspaceMode:'notes',workspace:{orientation:'horizontal',panes:[{id:'usage-pane',type:'note',noteId:'active',mode:'source',size:1,zoom:1}]}}};
const served=new Map(),checks=[],errors=[];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname,file=path.resolve(assets,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  const bytes=fs.readFileSync(file);served.set(path.relative(assets,file),hash(bytes));res.setHeader('content-type',mime[path.extname(file)]||'application/octet-stream');
  if(file.endsWith('/typesetter.mjs'))res.end(Buffer.concat([bytes,Buffer.from('\nTypesetter.prototype.load=function(){return new Promise(()=>{});};\n')]));
  else res.end(bytes);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
let browser;
async function check(name,run){try{const detail=await run();checks.push({name,ok:true,...detail});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,error:error.stack});console.log('FAIL '+name+': '+error.message);}}
try{
  const {chromium}=loadPlaywright();browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addInitScript(initial=>{
    localStorage.setItem('axiom-vault-v1',JSON.stringify(initial));
    window.Native={vaultInfo:()=>({id:'usage',token:'usage-token',name:'Usage fixture',legacy:true}),readVault:()=>localStorage.getItem('axiom-vault-v1'),saveVault:raw=>{localStorage.setItem('axiom-vault-v1',raw);return true;},onExport(){},onImport(){}};
  },initial);
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>route.request().url().startsWith(origin)||/^(data|blob):/.test(route.request().url())?route.continue():route.abort());
  await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace?.store?.commandUsageIndex);
  await check('An unchanged active body remains a cache hit after workspace seeding',async()=>{
    const result=await page.evaluate(()=>{const s=AxiomWorkspace.store,n=s.current.notes.find(n=>n.id==='active');s.notify('usage-probe');return {reparsed:s.commandUsageIndex.update(n.id,n.source),preambleRetained:s.commandUsageIndex.snapshot().commands.has('OnlyInPreamble')};});
    assert.equal(result.reparsed,false);assert.equal(result.preambleRetained,true);return result;
  });
  await check('Alternating editor and workspace refreshes preserve the body cache and preamble counts',async()=>{
    const result=await page.evaluate(()=>{const s=AxiomWorkspace.store,n=s.current.notes.find(n=>n.id==='active'),index=s.commandUsageIndex;let reparsed=0;n.source+='More ordinary prose.\n';s.notify('usage-edit');for(let i=0;i<20;i++){reparsed+=Number(index.update(n.id,n.source));s.notify('usage-refresh');}return {reparsed,preambleCount:index.snapshot().commands.get('OnlyInPreamble'),otherCount:index.snapshot().commands.get('OtherPreamble')};});
    assert.equal(result.reparsed,0);assert.equal(result.preambleCount,1);assert.equal(result.otherCount,1);return result;
  });
  await check('Changing only the preamble updates its commands without changing the body identity',async()=>{
    const result=await page.evaluate(()=>{const s=AxiomWorkspace.store,n=s.current.notes.find(n=>n.id==='active');n.preamble='\\newcommand{\\ReplacementPreamble}{z}\n';s.notify('usage-preamble');const reparsed=s.commandUsageIndex.update(n.id,n.source),snapshot=s.commandUsageIndex.snapshot();return {reparsed,oldPresent:snapshot.commands.has('OnlyInPreamble'),newPresent:snapshot.commands.has('ReplacementPreamble')};});
    assert.deepEqual(result,{reparsed:false,oldPresent:false,newPresent:true});return result;
  });
  await check('Removing a note removes its body and preamble contributions',async()=>{
    const result=await page.evaluate(()=>{const s=AxiomWorkspace.store;s.current.notes=s.current.notes.filter(n=>n.id!=='other');s.notify('usage-delete');return {otherPreamble:s.commandUsageIndex.snapshot().commands.has('OtherPreamble'),otherBody:s.commandUsageIndex.snapshot().commands.has('beta')};});
    assert.deepEqual(result,{otherPreamble:false,otherBody:false});return result;
  });
  await check('No JavaScript errors occurred',async()=>{assert.deepEqual(errors,[]);return {pageErrors:0};});
}catch(error){checks.push({name:'Harness setup',ok:false,error:error.stack});}
finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
const changedServedFiles=[...served].filter(([name,checksum])=>hash(fs.readFileSync(path.join(assets,name)))!==checksum).map(([name])=>name);
const report={ok:checks.every(c=>c.ok),project,scope:'Real browser workspace and usage index; in-memory Native persistence and explicitly suspended compiler. No TeX or Windows execution.',checks,errors,changedServedFiles,sourceHashes:Object.fromEntries(served)};
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({ok:report.ok,passed:checks.filter(c=>c.ok).length,failed:checks.filter(c=>!c.ok).map(c=>c.name),changedServedFiles}));
if(!report.ok)process.exitCode=1;
