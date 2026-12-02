import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Retained PDF navigation and v1.11 resize/transition regressions in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v21-workspace-pdf-navigation'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor-main',type:'note',noteId:notes[0].id,mode:'source',size:1,zoom:1},{id:'pdf-main',type:'note',noteId:notes[0].id,mode:'pdf',size:1,zoom:1}]}}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`First repeat belongs here.

Second repeat belongs here. A footnote will follow.

\begin{equation*}
  E=mc^2
\end{equation*}`;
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

const left=()=>page.locator('.workspace-pane').first(),right=()=>page.locator('.workspace-pane').nth(1);
const lid=id=>left().locator('[data-id="'+id+'"]'),rid=id=>right().locator('[data-id="'+id+'"]');
async function check(name,fn){if(process.env.AXIOM_TEST_ONLY&&!name.includes(process.env.AXIOM_TEST_ONLY))return;try{const start=Date.now(),details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,error:error.stack});await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/\W+/g,'-')+'.png'),fullPage:true});throw error;}}
async function readyNote(needle='Second repeat'){
 await page.waitForFunction(()=>{const p=AxiomWorkspace.panes[1];return p?.controller.getPDF()&&p.body.querySelector('[data-id="compile-status"]').dataset.state==='ready'&&p.body.querySelector('.textLayer span');},null,{timeout:120000});
 await page.waitForFunction(text=>AxiomWorkspace.panes[1].body.querySelector('[data-id="pdf-preview"]').textContent.includes(text),needle,{timeout:60000});
}
async function selectSource(text,last=false){return lid('source-editor').evaluate((el,{text,last})=>{const at=last?el.value.lastIndexOf(text):el.value.indexOf(text);if(at<0)throw Error('Source text missing: '+text);el.focus();el.setSelectionRange(at,at+text.length);el.dispatchEvent(new Event('mouseup',{bubbles:true}));return {start:at,end:at+text.length};},{text,last});}
async function more(id){await left().locator('.shortcut-more').click();await left().locator('.shortcut-menu:popover-open [data-shortcut-id="'+id+'"]').click();}
async function readyBeamer(){await page.waitForFunction(()=>{const p=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides');return p?.controller.isReady()||p?.controller.getSession().error;},null,{timeout:120000});const error=await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession().error);assert.equal(error||'','',error);}
// These checks click a measured word range, rather than a locator with
// Playwright's automatic stability wait. Let the real pane transition finish
// before taking coordinates; otherwise the pointer targets its old position.
async function settlePaneMotion(){await page.evaluate(async()=>{await Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});}
async function selectPDFWord(word,last=false){return right().locator('.textLayer').first().evaluate((layer,{word,last})=>{const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),hits=[];let n;while(n=walker.nextNode()){for(let i=n.textContent.indexOf(word);i>=0;i=n.textContent.indexOf(word,i+word.length))hits.push({n,i});}const h=last?hits.at(-1):hits[0];if(!h)throw Error('PDF word missing: '+word);const range=document.createRange();range.setStart(h.n,h.i);range.setEnd(h.n,h.i+word.length);const selection=document.getSelection();selection.removeAllRanges();selection.addRange(range);layer.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));return selection.toString();},{word,last});}
async function doubleClickPDFWord(word,last=true){
 await settlePaneMotion();
 const rect=await right().locator('.textLayer').first().evaluate((layer,{word,last})=>{const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),hits=[];let n;while(n=walker.nextNode())for(let i=n.textContent.indexOf(word);i>=0;i=n.textContent.indexOf(word,i+word.length))hits.push({n,i});const hit=last?hits.at(-1):hits[0];if(!hit)throw Error('Missing PDF word: '+word);hit.n.parentElement.scrollIntoView({block:'center',inline:'nearest'});const range=document.createRange();range.setStart(hit.n,hit.i);range.setEnd(hit.n,hit.i+word.length);const r=range.getBoundingClientRect();return {x:r.x+r.width*.5,y:r.y+r.height*.5};},{word,last});
 await page.mouse.dblclick(rect.x,rect.y);
}
async function peerState(index=0){return page.evaluate(index=>{const p=AxiomWorkspace.panes[index],range=p.controller.getSourceSelection?.();return {id:p.state.id,noteId:p.controller.getNoteId?.(),mode:p.controller.getMode?.(),minimized:p.state.minimized,range:range?{start:range.start,end:range.end,source:range.source}:null};},index);}
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);await readyNote();
 const repeated={start:firstSource.lastIndexOf('repeat'),end:firstSource.lastIndexOf('repeat')+6,source:firstSource};
 await check('PDF double-click routes to Source peer without changing either pane mode',async()=>{
  await doubleClickPDFWord('repeat');assert.deepEqual((await peerState()).range,repeated);assert.equal((await peerState()).mode,'source');assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getMode()),'pdf');
 });
 await check('Resize keeps the visible PDF navigable while actual source edits remain guarded',async()=>{
  // Delay only replacement page painting so the old, still-visible text layer
  // can be exercised deterministically. The actual PDF and map are unchanged.
  await page.evaluate(async()=>{
   const {Typesetter}=await import('./typesetter.mjs'),original=Typesetter.prototype.pages;
   const pending=[];window.__heldPDFPaints=0;
   Typesetter.prototype.pages=async function(...args){window.__heldPDFPaints++;await new Promise(resolve=>pending.push(resolve));return original.apply(this,args);};
   window.__releasePDFPaints=()=>{Typesetter.prototype.pages=original;for(const resolve of pending)resolve();};
   AxiomWorkspace.panes[1].controller.setZoom(1.08);
  });
  try{
   await page.waitForFunction(()=>window.__heldPDFPaints>0);
   await doubleClickPDFWord('repeat');assert.deepEqual((await peerState()).range,repeated);
   const changed=firstSource.replace('Second repeat','Changed sentence');
   await lid('source-editor').fill(changed);await doubleClickPDFWord('repeat');
   assert.match(await rid('toast').textContent(),/earlier edit/);
   assert.equal((await peerState()).mode,'source');assert.equal((await peerState()).range.source,changed);
  }finally{await page.evaluate(()=>window.__releasePDFPaints());}
  await lid('source-editor').fill(firstSource);await page.evaluate(()=>AxiomWorkspace.panes[1].controller.setZoom(1));await readyNote();
 });
 await check('Failed replacement compilation keeps the last readable PDF and rejects stale navigation until recovery',async()=>{
  await page.evaluate(()=>{const p=AxiomWorkspace.panes[1];window.__retainedPDF=p.controller.getPDF();window.__retainedCanvas=p.body.querySelector('[data-id="pdf-preview"] canvas');});
  await lid('source-editor').fill(firstSource+'\n\\AxiomDeliberatelyUndefinedCommand');
  await page.waitForFunction(()=>AxiomWorkspace.panes[1].body.querySelector('[data-id="compile-status"]').dataset.state==='error',null,{timeout:120000});
  const retained=await page.evaluate(async()=>{const p=AxiomWorkspace.panes[1],source=p.controller.getSource();return {bytes:p.controller.getPDF()===window.__retainedPDF,canvas:p.body.querySelector('[data-id="pdf-preview"] canvas')===window.__retainedCanvas,readable:p.body.querySelector('[data-id="pdf-preview"]').textContent.includes('Second repeat'),navigation:await p.controller.highlightSourceSelection({documentId:p.controller.getNoteId(),source,start:source.lastIndexOf('repeat'),end:source.lastIndexOf('repeat')+6})};});
  assert.deepEqual(retained,{bytes:true,canvas:true,readable:true,navigation:false});
  await lid('source-editor').fill(firstSource);await readyNote();await doubleClickPDFWord('repeat');assert.deepEqual((await peerState()).range,repeated);
 });
 await check('PDF double-click routes exact repeated word to Live peer and leaves PDF open',async()=>{
  await lid('live-tab').click();await doubleClickPDFWord('repeat');assert.deepEqual((await peerState()).range,repeated);assert.equal((await peerState()).mode,'live');assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getMode()),'pdf');await page.screenshot({path:path.join(output,'note-live-peer.png'),fullPage:true});
 });
 await check('When Source and Live peers coexist, double-click prefers Live',async()=>{
  await lid('source-tab').click();await page.evaluate(()=>AxiomWorkspace.addPane('note','note-main',{mode:'live'}));await readyNote();await doubleClickPDFWord('repeat');assert.equal((await peerState(2)).mode,'live');assert.deepEqual((await peerState(2)).range,repeated);assert.equal((await peerState(0)).mode,'source');await page.evaluate(()=>AxiomWorkspace.closePane(AxiomWorkspace.panes[2]));
 });
 await check('Double-click restores a minimized matching Source peer',async()=>{
  await page.evaluate(()=>AxiomWorkspace.minimizePane(AxiomWorkspace.panes[0]));await readyNote();await doubleClickPDFWord('repeat');const restored=await peerState();assert.equal(restored.minimized,false);assert.equal(restored.mode,'source');assert.deepEqual(restored.range,repeated);assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getMode()),'pdf');
 });
 await check('With only a different-note peer, PDF changes its own pane to Live',async()=>{
  await left().locator('.pane-note-select').selectOption('note-second');await readyNote();await doubleClickPDFWord('repeat');assert.equal((await peerState(0)).noteId,'note-second');assert.equal((await peerState(1)).mode,'live');assert.deepEqual((await peerState(1)).range,repeated);
 });
 await check('Beamer double-click uses the correct repeated occurrence and preserves Source mode',async()=>{
  await page.evaluate(()=>AxiomWorkspace.switchMode('beamer'));await readyBeamer();await lid('source-tab').click();await lid('source-editor').fill('First repeated word.\n\nSecond repeated word in a proof.');await page.waitForFunction(()=>document.querySelector('.beamer-pdf-page')?.textContent.includes('Second repeated'),null,{timeout:120000});await readyBeamer();await doubleClickPDFWord('repeated');
  const state=await peerState();assert.equal(state.mode,'source');assert.equal(state.range.start,state.range.source.lastIndexOf('repeated'));assert.equal(state.range.end,state.range.start+8);assert.equal(await right().locator('.beamer-pdf-page').count(),1);await page.screenshot({path:path.join(output,'beamer-source-peer.png'),fullPage:true});
 });
 await check('Beamer double-click adds an editor when only a slides pane is open',async()=>{
  await page.evaluate(()=>AxiomWorkspace.closePane(AxiomWorkspace.panes[0]));
  await settlePaneMotion();await readyBeamer();
  const rect=await page.locator('.beamer-pdf-page .textLayer').first().evaluate(layer=>{const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);let n,hit;while(n=walker.nextNode()){const i=n.textContent.lastIndexOf('repeated');if(i>=0)hit={n,i};}if(!hit)throw Error('Missing repeated word');hit.n.parentElement.scrollIntoView({block:'center'});const range=document.createRange();range.setStart(hit.n,hit.i);range.setEnd(hit.n,hit.i+8);const r=range.getBoundingClientRect();return {x:r.x+r.width*.5,y:r.y+r.height*.5};});await page.mouse.dblclick(rect.x,rect.y);
  await page.waitForFunction(()=>AxiomWorkspace.panes.some(p=>p.state.type==='beamer-editor'));const state=await page.evaluate(()=>{const pane=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor'),range=pane.controller.getSourceSelection();return {mode:pane.controller.getMode(),range,slides:AxiomWorkspace.panes.filter(p=>p.state.type==='beamer-slides').length};});assert.equal(state.slides,1);assert.equal(state.range.start,state.range.source.lastIndexOf('repeated'));
 });
 assert.deepEqual(errors,[]);assert.deepEqual(requests.filter(r=>r.missing||r.blockedExternal),[]);
}finally{
 await page.evaluate(()=>{for(const p of AxiomWorkspace?.panes||[])p.controller?.destroy?.({save:false});AxiomWorkspace?.beamer?.destroy?.();}).catch(()=>{});await browser.close();await new Promise(resolve=>server.close(resolve));await fsp.writeFile(path.join(output,'report.json'),JSON.stringify({checks,errors,consoleErrors,requests,servedHashes},null,2));
}
