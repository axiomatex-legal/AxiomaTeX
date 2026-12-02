import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full-application nested math hover checks in Chromium with the actual offline
 * PDFLaTeX worker. Native OS dialogs/storage and OCR are explicit local stubs;
 * this harness does not claim Windows/Electron or real OCR service execution. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v21-nested-hover-engine'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor-main',type:'note',noteId:notes[0].id,mode:'source',size:1,zoom:1},{id:'editor-main',type:'note',noteId:notes[0].id,mode:'pdf',size:1,zoom:1}]}}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`\newcommand{\probe}{111111}
\begin{proof}
First scoped value $\probe$ is wide.
\renewcommand{\probe}{2}
Second scoped value $\probe$ is narrow.
\end{proof}`;
const state={current:'personal',serial:1,exports:[],writes:[],rejectedWrites:[],rejectSaves:false,failedWrites:0,ocrCalls:[],ocrConfigured:false,ocrResult:{ok:true,format:'latex',latex:String.raw`\[E=mc^2\]`},vaults:{
  personal:{id:'personal',name:'Personal vault',raw:rawVault([note('note-main','Lebesgue Measurable sets',firstSource),note('note-second','Further thoughts','Independent second note with $p=mv$.'),note('note-outer','Outer measure and its properties','Outer measure is monotone and countably subadditive.'),note('note-third','Third destination','Another independent note.')]),token:'personal:1'},
  other:{id:'other',name:'Research vault',raw:rawVault([note('note-research','Research notebook','A different vault. $F=ma$')]),token:''}
}};
function info(){const v=state.vaults[state.current];return {id:v.id,name:v.name,path:path.join(output,'native-stub',v.id),token:v.token,legacy:false,lastError:state.rejectSaves?'Fixture disk write refused.':''};}
function persist(v){const folder=path.join(output,'native-stub',v.id);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'vault.json'),v.raw);}
for(const v of Object.values(state.vaults))persist(v);
const apiBase=(name,args)=>{
  const v=state.vaults[state.current];
  if(name==='vaultInfo')return info();
  if(name==='readVault')return v.raw;
  if(name==='saveVault'){
    if(args[1]!==v.token){state.rejectedWrites.push({token:args[1],current:v.token});return false;}
    if(state.rejectSaves){state.failedWrites++;return false;}
    v.raw=args[0];state.writes.push({vault:v.id,token:args[1]});persist(v);return true;
  }
  if(name==='listVaults')return {current:info(),recent:Object.values(state.vaults).map(x=>({id:x.id,name:x.name,path:path.join(output,'native-stub',x.id)}))};
  if(['switchVault','reloadVault','chooseVault'].includes(name)){
    if(state.nextSwitchError){const error=state.nextSwitchError;state.nextSwitchError='';return {ok:false,error};}
    const id=name==='reloadVault'?state.current:name==='chooseVault'?'other':args[0];
    assert.ok(state.vaults[id],'Known fixture vault');state.current=id;
    state.vaults[id].token=id+':'+(++state.serial);return {ok:true,raw:state.vaults[id].raw,vault:info()};
  }
  if(name==='importAttachment'){
    const q=args[0];if(q.vaultToken!==v.token)return {ok:false,error:'The vault changed.'};
    const safeName=String(q.name).replace(/[^A-Za-z0-9_.-]/g,'-');
    const relative='attachments/'+Date.now()+'-'+safeName,destination=path.join(output,'native-stub',v.id,relative);
    fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,Buffer.from(q.base64,'base64'));
    return {ok:true,path:relative,name:safeName};
  }
  if(name==='readAttachments'){
    const q=args[0];if(q.vaultToken!==v.token)return {ok:false,error:'The vault changed.'};
    try{return {ok:true,files:q.paths.map(relative=>({path:relative,base64:fs.readFileSync(path.join(output,'native-stub',v.id,relative)).toString('base64')}))};}
    catch(error){return {ok:false,error:error.message};}
  }
  if(name==='exportFile'){
    const filename=String(args[0]).replace(/[^A-Za-z0-9_.-]/g,'-'),file=path.join(output,'exports',filename);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.from(args[2],'base64'));
    state.exports.push({file,filename,mime:args[1],bytes:fs.statSync(file).size});return {ok:true,path:file};
  }
  if(name==='ocrStatus')return {available:true,configured:state.ocrConfigured,remembered:false,storage:'session'};
  if(name==='configureOCR'){state.ocrConfigured=true;return {ok:true};}
  if(name==='clearOCR'){state.ocrConfigured=false;return {ok:true};}
  if(name==='recognizeImage'){state.ocrCalls.push({consent:args[0].consent,token:args[0].vaultToken,bytes:args[0].base64.length});return state.ocrResult;}
  throw new Error('Unhandled local Native fixture method: '+name);
};
state.packageCalls=[];state.confirmDelete=false;state.deletionCalls=[];state.fontCalls=[];
const externalFixture=path.join(output,'standard14-external.pdf');
const fixtureResult=spawnSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['-c',`from reportlab.pdfgen import canvas
import sys
c=canvas.Canvas(sys.argv[1],pagesize=(420,595))
c.setFont('Helvetica',16);c.drawString(30,550,'External PDF reading')
c.setFont('Helvetica',13);c.drawString(30,510,'Readable physics notes with Helvetica.')
c.drawString(30,480,'This PDF uses unembedded standard fonts.')
c.setFont('Times-Roman',13);c.drawString(30,450,'Times and Symbol are supported too.')
c.setFont('Symbol',18);c.drawString(30,420,'αβγ')
c.showPage();c.setFont('Courier',13);c.drawString(30,540,'The second external page is selectable.')
c.drawString(30,510,'Original file bytes are preserved.')
c.save()`,externalFixture],{encoding:'utf8'});
assert.equal(fixtureResult.status,0,fixtureResult.stderr);
const api=(name,args)=>{
  if(name==='listFonts')return {ok:true,fonts:[]};
  if(['importFont','downloadFont','openFontWebsite'].includes(name)){state.fontCalls.push({name,args});return {ok:false,canceled:true};}
  if(name==='ensurePackages'){state.packageCalls.push(args[0]);return {ok:true,requested:args[0].map(name=>({name,status:'bundled',message:'Test fixture: checked by the actual bundled compiler.'})),errors:[],texResources:[]};}
  if(name==='chooseLocalPDF')return {ok:true,name:'standard14-external.pdf',base64:fs.readFileSync(externalFixture).toString('base64')};
  if(name==='deleteVault'){
    state.deletionCalls.push({token:args[0],confirmed:state.confirmDelete});
    if(!state.confirmDelete)return {ok:false,canceled:true};
    state.current='other';state.vaults.other.token='other:'+(++state.serial);
    return {ok:true,deleted:true,backupPath:path.join(output,'native-stub','deleted-vaults'),raw:state.vaults.other.raw,vault:info()};
  }
  return apiBase(name,args);
};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf'};
const requests=[],errors=[],consoleErrors=[],checks=[],servedHashes={};
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/__native'){
      let body='';for await(const part of req)body+=part;
      const q=JSON.parse(body);const result=api(q.name,q.args);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result}));return;
    }
    const relative=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname),file=path.resolve(assets,'.'+relative);
    if(!file.startsWith(assets+path.sep)){res.writeHead(403);res.end();return;}
    if(!fs.existsSync(file)){res.writeHead(404);res.end('Missing '+relative);requests.push({missing:relative});return;}
    if(/\.(?:mjs|js|css|html)$/.test(file))servedHashes[relative]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');fs.createReadStream(file).pipe(res);
  }catch(error){res.writeHead(500);res.end(String(error));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1,acceptDownloads:true});
await context.route('**/*',route=>{
  const url=route.request().url();
  if(url.startsWith(origin)||/^(?:data|blob):/.test(url)){route.continue();return;}
  requests.push({blockedExternal:url});route.abort();
});
await context.addInitScript(()=>{
  const OriginalWorker=window.Worker;window.__texWorkers=0;window.Worker=class extends OriginalWorker{constructor(url,options){super(url,options);if(String(url).includes('swiftlatex'))window.__texWorkers++;}};
  const sync=(name,...args)=>{const xhr=new XMLHttpRequest();xhr.open('POST','/__native',false);xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({name,args}));if(xhr.status!==200)throw new Error(xhr.responseText);return JSON.parse(xhr.responseText).result;};
  let onExport=()=>{},onImport=()=>{};
  window.Native={vaultInfo:()=>sync('vaultInfo'),readVault:()=>sync('readVault'),saveVault:(raw,token)=>sync('saveVault',raw,token),
    listVaults:async()=>sync('listVaults'),switchVault:async id=>sync('switchVault',id),reloadVault:async()=>sync('reloadVault'),chooseVault:async mode=>sync('chooseVault',mode),
    importAttachment:async payload=>sync('importAttachment',payload),readAttachments:async payload=>sync('readAttachments',payload),
    exportFile:(...args)=>{const result=sync('exportFile',...args);onExport(result);return Promise.resolve(result);},onExport:cb=>onExport=cb,
    importFile:()=>{},onImport:cb=>onImport=cb,__deliverImport:payload=>onImport(payload),
    ocrStatus:async()=>sync('ocrStatus'),configureOCR:async q=>sync('configureOCR',q),clearOCR:async()=>sync('clearOCR'),recognizeImage:async q=>sync('recognizeImage',q),
    listFonts:async()=>sync('listFonts'),importFont:async()=>sync('importFont'),downloadFont:async url=>sync('downloadFont',url),openFontWebsite:async name=>sync('openFontWebsite',name),ensurePackages:async names=>sync('ensurePackages',names),chooseLocalPDF:async()=>sync('chooseLocalPDF'),deleteVault:async token=>sync('deleteVault',token)};
});
const page=await context.newPage();page.setDefaultTimeout(12000);
page.on('pageerror',error=>{errors.push(error.stack||String(error));console.error('PAGEERROR',error.message);});
page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});


const metrics=[];
const check=async(name,fn)=>{try{const start=Date.now(),details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,error:error.stack});await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/\W+/g,'-')+'.png'),fullPage:true});throw error;}};
const panel=()=>page.locator('.equation-edit-preview:visible');
async function hoverAt(mode,position,oldURL='') {
 await page.evaluate(({mode,position})=>{const pane=AxiomWorkspace.panes[0];pane.controller.setMode(mode);
   if(mode==='source'){const input=pane.body.querySelector('[data-id=source-editor]');input.focus();input.setSelectionRange(position,position);input.dispatchEvent(new Event('select',{bubbles:true}));}
   else pane.controller.revealSourceRange({start:position,end:position});
 },{mode,position});
 await page.waitForFunction(oldURL=>{const el=[...document.querySelectorAll('.equation-edit-preview')].find(panel=>!panel.hidden);const image=el?.querySelector('img');return image&&!image.hidden&&image.complete&&image.naturalWidth>0&&el.querySelector('.equation-edit-preview-header span').textContent==='Preview'&&(!oldURL||image.src!==oldURL);},oldURL,{timeout:90000});
 return panel().evaluate(el=>{const img=el.querySelector('img');return {url:img.src,naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,cssWidth:parseFloat(img.style.width),alt:img.alt,background:getComputedStyle(el).backgroundColor};});
}
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace&&AxiomWorkspace.panes[0]?.controller.getPDF(),null,{timeout:120000});
 await page.waitForFunction(()=>AxiomWorkspace.panes[0].body.querySelector('[data-id=compile-status]').dataset.state==='ready',null,{timeout:120000});
 const first=firstSource.indexOf('$\\probe$')+3,second=firstSource.lastIndexOf('$\\probe$')+3;
 await check('Source: a nested math-only preview is actually compiled from the first active macro definition',async()=>{
   const wide=await hoverAt('source',first);metrics.push({mode:'source',scope:'first',...wide});assert.match(wide.alt,/\\probe/);assert.ok(wide.naturalWidth>20);assert.equal(wide.background,'rgb(255, 255, 255)');
   await page.screenshot({path:path.join(output,'source-nested-first.png')});return {naturalWidth:wide.naturalWidth,cssWidth:wide.cssWidth};
 });
 await check('Source: identical equation text recompiles with its later scoped macro definition',async()=>{
   const narrow=await hoverAt('source',second,metrics[0].url);metrics.push({mode:'source',scope:'second',...narrow});assert.ok(metrics[0].cssWidth>narrow.cssWidth*3,JSON.stringify(metrics.map(({cssWidth,naturalWidth})=>({cssWidth,naturalWidth}))));
   await page.screenshot({path:path.join(output,'source-nested-second.png')});return {naturalWidth:narrow.naturalWidth,cssWidth:narrow.cssWidth};
 });
 await check('Live: both nested macro scopes receive the correct real equation image',async()=>{
   const wide=await hoverAt('live',first),narrow=await hoverAt('live',second,wide.url);metrics.push({mode:'live',scope:'first',...wide},{mode:'live',scope:'second',...narrow});
   assert.equal(wide.cssWidth,metrics[0].cssWidth);assert.equal(narrow.cssWidth,metrics[1].cssWidth);assert.ok(wide.cssWidth>narrow.cssWidth*3);
   const current=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource());assert.equal(current,firstSource);await page.screenshot({path:path.join(output,'live-nested-second.png')});
 });
 await check('Live: selecting ordinary proof prose hides the equation panel and preserves exact source',async()=>{
   await page.evaluate(position=>AxiomWorkspace.panes[0].controller.revealSourceRange({start:position,end:position}),firstSource.indexOf('scoped')+2);
   await page.waitForFunction(()=>[...document.querySelectorAll('.equation-edit-preview')].every(panel=>panel.hidden));assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource()),firstSource);
 });
 await check('All actual worker jobs complete without browser errors or outside network requests',async()=>{
   const result=await page.evaluate(()=>({workers:__texWorkers,states:AxiomWorkspace.panes.map(p=>p.body.querySelector('[data-id=compile-status]')?.dataset.state),pdf:Array.from(AxiomWorkspace.panes[0].controller.getPDF())}));assert.ok(result.workers>0);assert.ok(result.pdf.length>1000);assert.equal(result.states[0],'ready');fs.writeFileSync(path.join(output,'nested-macro-scope.pdf'),Buffer.from(result.pdf));assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);return {workers:result.workers,pdfBytes:result.pdf.length};
 });
}finally{
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,metrics:metrics.map(({url,...entry})=>entry),errors,consoleErrors,requests,servedHashes},null,2)+'\n');await context.close();await browser.close();await new Promise(resolve=>server.close(resolve));
}
