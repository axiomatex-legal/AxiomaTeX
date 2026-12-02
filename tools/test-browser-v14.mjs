import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Meaningful v1.4 integrated application checks in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v14-browser'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:''}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`Note that from the properties of [[Outer measure and its properties|(Lebesgue) Outer Measure]].

A useful connection to [[Further thoughts]].

$E=mc^2$`;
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
const pane=index=>page.locator('.workspace-pane').nth(index);
const id=(index,key)=>pane(index).locator('[data-id="'+key+'"]');
const controller=(index,method,...args)=>page.evaluate(({index,method,args})=>window.AxiomWorkspace.panes[index].controller[method](...args),{index,method,args});
async function ready(index=0){
  await page.waitForFunction(index=>['ready','error'].includes(window.AxiomWorkspace?.panes[index]?.body.querySelector('[data-id="compile-status"]')?.dataset.state),index,{timeout:90000});
  const result=await page.evaluate(index=>{const p=window.AxiomWorkspace.panes[index];return {state:p.body.querySelector('[data-id="compile-status"]').dataset.state,label:p.body.querySelector('[data-id="compile-label"]').textContent,log:p.body.querySelector('[data-id="error-log"]').textContent,bytes:p.controller.getPDF()?.length};},index);
  assert.equal(result.state,'ready',JSON.stringify(result));assert.ok(result.bytes>1000,JSON.stringify(result));return result;
}
async function setSource(source,index=0){await controller(index,'setMode','source');await id(index,'source-editor').fill(source);await id(index,'note-title').focus();await ready(index);}
async function savePDF(name,index=0){const data=await controller(index,'getPDF');const file=path.join(output,name+'.pdf');await fsp.writeFile(file,Buffer.from(Object.values(data)));return file;}
function pdfText(file,bbox=false){const result=spawnSync('pdftotext',[...(bbox?['-bbox']:[]),file,'-'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);return result.stdout;}
function baselineDistance(file){const text=pdfText(file,true),coordinate=word=>Number(text.match(new RegExp('<word\\b[^>]*\\byMin="([\\d.]+)"[^>]*>'+word+'<\\/word>'))?.[1]);return coordinate('Second')-coordinate('First');}
async function setCaret(index,position){await id(index,'source-editor').evaluate((element,position)=>{element.focus();element.setSelectionRange(position,position);element.dispatchEvent(new Event('select',{bubbles:true}));},position);}
async function liveEnd(index=0){await id(index,'live-editor').evaluate(element=>{element.focus();const range=document.createRange();range.selectNodeContents(element);range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);element.dispatchEvent(new KeyboardEvent('keyup',{key:'End',bubbles:true}));});}
async function exportCurrentPDF(name,index=0){const count=state.exports.length;await id(index,'pdf-export-button').click();await page.waitForFunction(()=>!document.querySelector('[data-id="compile-status"][data-state="working"]'),null,{timeout:90000});await page.waitForTimeout(200);assert.equal(state.exports.length,count+1,'PDF export produced a file');const exported=state.exports.at(-1);assert.equal(exported.mime,'application/pdf');const preserved=path.join(output,name+'.pdf');await fsp.copyFile(exported.file,preserved);return preserved;}
async function check(name,fn){const start=Date.now();try{const details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,ms:Date.now()-start,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/[^a-z0-9]+/gi,'-')+'.png'),fullPage:true}).catch(()=>{});process.exitCode=1;if(process.env.AXIOM_BROWSER_CONTINUE!=='1')throw error;}}
async function settle(index=0){await page.waitForTimeout(1000);return ready(index);}
async function showPDF(index=0){await controller(index,'setMode','pdf');await id(index,'pdf-preview').locator('canvas').first().waitFor({timeout:90000});await page.waitForTimeout(400);}
async function paperPixel(index=0){return id(index,'pdf-preview').locator('canvas').first().evaluate(canvas=>[...canvas.getContext('2d').getImageData(3,3,1,1).data]);}
async function styles(){return page.evaluate(()=>{const css=getComputedStyle(document.documentElement);return Object.fromEntries(['--bg','--paper','--ink','--ui-font','--ui-scale','--live-font','--live-ink','--reader','--pdf-paper'].map(name=>[name,css.getPropertyValue(name).trim()]));});}
async function theme(name){await page.locator('#appearance-button').click();await page.locator('.appearance-dialog [data-preset="'+name+'"]').click();await page.locator('.appearance-dialog .ap-done').click();await settle();}
async function close(index){await page.evaluate(index=>AxiomWorkspace.closePane(AxiomWorkspace.panes[index]),index);}
const snapshot=()=>page.evaluate(()=>AxiomWorkspace.panes.map(p=>({id:p.state.id,size:p.state.size,mode:p.controller?.getMode?.()||p.state.mode,note:p.controller?.getNoteId?.(),zoom:p.state.zoom,width:p.element.getBoundingClientRect().width})));
let defaultStyles,dropPDF;
try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await check('startup compiles offline with collapsed packages and uncluttered defaults',async()=>{
    await page.waitForFunction(()=>AxiomWorkspace?.panes.length===2);const result=await ready();
    assert.equal(await pane(1).getAttribute('data-type'),'graph');assert.equal(await id(0,'packages-panel').getAttribute('open'),null);
    assert.equal(await page.locator('.appearance-dialog').isVisible(),false);assert.equal(await page.locator('html').getAttribute('data-appearance'),'default');
    defaultStyles=await styles();dropPDF=fs.readFileSync(await savePDF('initial-note'));await page.screenshot({path:path.join(output,'01-default-workspace.png')});return result;
  });
  await check('Live package names and Source preamble synchronize without entering prose or PDF',async()=>{
    const before=await controller(0,'getSource');await id(0,'packages-panel').locator('summary').click();await id(0,'package-names').fill('amsmath, graphicx, mathtools');await id(0,'package-apply').click();await settle();
    await page.screenshot({path:path.join(output,'02-live-packages.png')});await controller(0,'setMode','source');
    const preamble=await id(0,'source-preamble').inputValue();for(const name of ['amsmath','graphicx','mathtools'])assert.match(preamble,new RegExp('\\\\usepackage\\{'+name+'\\}'));
    assert.equal(await controller(0,'getSource'),before);await id(0,'source-preamble').fill(preamble+'\n\\usepackage{physics}');await id(0,'note-title').focus();await settle();
    await page.screenshot({path:path.join(output,'03-source-preamble.png')});await controller(0,'setMode','live');assert.match(await id(0,'package-names').inputValue(),/physics/);assert.ok(state.packageCalls.some(names=>names.includes('physics')));
    assert.doesNotMatch(await id(0,'live-editor').textContent(),/usepackage/);assert.equal(await controller(0,'getSource'),before);
    await showPDF();assert.equal(await id(0,'packages-panel').isVisible(),false);const file=await savePDF('packages-hidden');assert.doesNotMatch(pdfText(file),/usepackage|amsmath|graphicx|mathtools|physics/);await controller(0,'setMode','live');await id(0,'packages-panel').locator('summary').click();return {sourcePreserved:true,packageCalls:state.packageCalls};
  });
  await check('minimized pane restores its exact mode size zoom and note',async()=>{
    const before=(await snapshot())[0],paneId=before.id;await pane(0).locator('.pane-minimize').click();assert.equal(await page.locator('.workspace-pane[data-pane-id="'+paneId+'"]').isVisible(),false);
    await page.locator('#minimized-panes button[data-pane-id="'+paneId+'"]').click();const after=(await snapshot())[0];assert.deepEqual(after,before);assert.equal(await page.locator('#minimized-panes').isVisible(),false);return {before,after};
  });
  await check('drag handle snaps pane order and arrow keys move it back',async()=>{
    const original=(await snapshot()).map(p=>p.id),handle=pane(0).locator('.pane-drag-handle'),a=await handle.boundingBox(),b=await pane(1).boundingBox();
    await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width-15,b.y+18,{steps:12});assert.equal(await page.locator('.pane-drop-indicator').isVisible(),true);await page.mouse.up();
    assert.deepEqual((await snapshot()).map(p=>p.id),original.slice().reverse());await pane(1).locator('.pane-drag-handle').focus();await page.keyboard.press('ArrowLeft');assert.deepEqual((await snapshot()).map(p=>p.id),original);assert.equal(await page.locator('.pane-drop-indicator').count(),0);return {pointerSnap:true,keyboardMove:true};
  });
  await check('local PDF chooser creates selectable pages without another TeX worker',async()=>{
    const workers=await page.evaluate(()=>__texWorkers);await page.locator('#layout-button').click();await page.locator('#add-local-pdf-pane').click();await page.waitForFunction(()=>AxiomWorkspace.panes.length===3);assert.equal(await pane(2).getAttribute('data-type'),'local-pdf');
    const reader=pane(2).locator('.local-pdf-viewer');await reader.locator('.local-pdf-page.rendered .pdf-text-layer span').first().waitFor({timeout:30000});
    assert.match(await reader.locator('.pdf-text-layer').first().textContent(),/Readable physics notes with Helvetica/);const span=reader.locator('.pdf-text-layer span').filter({hasText:'Readable physics notes with Helvetica'}).first(),r=await span.boundingBox();
    await page.mouse.move(r.x+2,r.y+r.height/2);await page.mouse.down();await page.mouse.move(r.x+r.width-2,r.y+r.height/2,{steps:12});await page.mouse.up();assert.match(await page.evaluate(()=>getSelection().toString()),/Readable physics/);
    assert.equal(await page.evaluate(()=>__texWorkers),workers);await page.screenshot({path:path.join(output,'04-local-pdf-pane.png')});await close(2);return {standardFonts:true,mouseSelection:true,noNewTeXWorker:true};
  });
  await check('dropping PDF bytes opens an independent zoomable pane',async()=>{
    await page.evaluate(base64=>{const data=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),file=new File([data],'Dropped paper.pdf',{type:'application/pdf'}),transfer=new DataTransfer();transfer.items.add(file);document.body.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));},dropPDF.toString('base64'));
    await page.waitForFunction(()=>AxiomWorkspace.panes.length===3);const canvas=pane(2).locator('.local-pdf-page canvas').first();await canvas.waitFor({timeout:30000});await pane(2).locator('.local-pdf-page.rendered').first().waitFor({timeout:30000});const before=(await canvas.boundingBox()).width;
    await pane(2).getByRole('button',{name:'Zoom this pane in',exact:true}).click();await page.waitForTimeout(700);const enlarged=(await canvas.boundingBox()).width;assert.ok(enlarged>before*1.05,{before,enlarged});await pane(2).locator('.zoom-reset').click();await page.waitForTimeout(700);assert.ok(Math.abs((await canvas.boundingBox()).width-before)<1);await close(2);return {dropAccepted:true,zoomRestored:true};
  });
  await check('graph deletion unlinks only the clicked note and Undo restores links',async()=>{
    const before=await page.evaluate(()=>structuredClone(AxiomWorkspace.store.current.notes));await pane(1).locator('.graph-action-mode button').filter({hasText:'Delete notes'}).click();await pane(1).locator('[data-node-id="note-outer"]').click();
    const deleted=await page.evaluate(()=>structuredClone(AxiomWorkspace.store.current.notes));assert.equal(deleted.length,before.length-1);assert.equal(deleted.some(n=>n.id==='note-outer'),false);assert.equal(deleted.find(n=>n.id==='note-second').source,before.find(n=>n.id==='note-second').source);
    const main=deleted.find(n=>n.id==='note-main').source;assert.doesNotMatch(main,/\[\[Outer measure/);assert.match(main,/\(Lebesgue\) Outer Measure/);await page.locator('.workspace-undo button').filter({hasText:'Undo deletion'}).click();
    const restored=await page.evaluate(()=>AxiomWorkspace.store.current.notes.map(n=>[n.id,n.title,n.source]).sort());assert.deepEqual(restored,before.map(n=>[n.id,n.title,n.source]).sort());await pane(1).locator('.graph-action-mode button').filter({hasText:'Browse'}).click();await settle();return {otherNotesKept:true,displayWordsKept:true,undoExactSources:true};
  });
  await check('dark PDF has dark actual paper and Default restores complete preset',async()=>{
    await theme('dark');await controller(0,'setMode','live');await id(0,'note-title').focus();
    const formula=id(0,'live-editor').locator('[data-tex]').filter({has:page.locator('img')}).last();await formula.locator('img').waitFor();
    const imageStats=async locator=>locator.evaluate(async img=>{await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let pixels=0,total=0,transparent=0;for(let i=0;i<data.length;i+=4){if(data[i+3]===0)transparent++;if(data[i+3]>200){pixels++;total+=(data[i]+data[i+1]+data[i+2])/3;}}return {pixels,meanInk:pixels?total/pixels:0,transparent};});
    const liveImage=await imageStats(formula.locator('img'));assert.ok(liveImage.meanInk>180&&liveImage.transparent>20,JSON.stringify(liveImage));
    const sourceBefore=await controller(0,'getSource');await formula.click();const hover=page.locator('.equation-edit-preview:not([hidden])');await hover.locator('img:not([hidden])').waitFor();const hoverImage=await imageStats(hover.locator('img'));
    assert.equal(await hover.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');assert.ok(hoverImage.pixels>20&&hoverImage.meanInk<50,JSON.stringify(hoverImage));assert.equal(await controller(0,'getSource'),sourceBefore);
    await page.screenshot({path:path.join(output,'05-dark-live-hover.png')});await page.keyboard.press('Escape');await id(0,'note-title').focus();await showPDF();const dark=await paperPixel();assert.ok(dark.slice(0,3).every(n=>n<80),JSON.stringify(dark));await savePDF('dark-pdf');await pane(0).locator('.pdf-appearance summary').click();await page.screenshot({path:path.join(output,'05-dark-pdf-controls.png')});
    await theme('light');await theme('default');assert.deepEqual(await styles(),defaultStyles);return {darkPaperRGBA:dark,liveImage,hoverImage,opaqueWhiteHover:true,defaultTypographyAndColorsRestored:true};
  });
  await check('Interface and Live customization persist through actual controls',async()=>{
    await page.locator('#appearance-button').click();const dialog=page.locator('.appearance-dialog');await dialog.getByRole('tab',{name:'Interface',exact:true}).click();await dialog.getByLabel('Interface size in pixels',{exact:true}).fill('17');await dialog.getByLabel('Interface size in pixels',{exact:true}).press('Tab');
    await dialog.getByRole('tab',{name:'Live',exact:true}).click();await dialog.getByLabel('Prose size in pixels',{exact:true}).fill('27');await dialog.getByLabel('Prose size in pixels',{exact:true}).press('Tab');await dialog.getByLabel('Prose and equation ink hexadecimal code',{exact:true}).fill('#204080');await dialog.getByLabel('Prose and equation ink hexadecimal code',{exact:true}).press('Tab');await dialog.locator('.ap-done').click();
    const changed=await styles();assert.equal(changed['--reader'],'27px');assert.equal(changed['--live-ink'],'#204080');assert.notEqual(changed['--ui-scale'],defaultStyles['--ui-scale']);await theme('default');return {uiSize:17,liveSize:27,liveInk:'#204080'};
  });
  await check('manual PDF ink may equal paper and preserves exported selectable text',async()=>{
    await showPDF();if(await pane(0).locator('.pdf-appearance').getAttribute('open')===null)await pane(0).locator('.pdf-appearance summary').click();await id(0,'pdf-paper-color').fill('#184030');await id(0,'pdf-text-color-mode').selectOption('manual');await id(0,'pdf-text-color').fill('#184030');await id(0,'pdf-layout-apply').click();await settle();await showPDF();
    const rgba=await paperPixel();assert.deepEqual(rgba.slice(0,3),[24,64,48]);const file=await savePDF('manual-same-ink-and-paper');assert.match(pdfText(file),/properties/);const settings=await page.evaluate(()=>AxiomWorkspace.store.current.notes.find(n=>n.id==='note-main').pdfAppearance);assert.equal(settings.textColorMode,'manual');assert.equal(settings.textColor,settings.paperColor);await theme('default');return {actualPaperRGBA:rgba,customInkUnrestricted:true,textStillExtractable:true};
  });
  await check('narrow Appearance dialog fits without covering its own footer',async()=>{
    await page.setViewportSize({width:740,height:740});await page.locator('#appearance-button').click();const dialog=page.locator('.appearance-dialog');await dialog.getByRole('tab',{name:'PDF',exact:true}).click();const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=741&&box.y+box.height<=741,JSON.stringify(box));assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);assert.equal(await dialog.locator('.ap-done').isVisible(),true);await page.screenshot({path:path.join(output,'06-narrow-appearance.png')});await dialog.locator('.ap-done').click();await page.setViewportSize({width:1280,height:900});return {viewportWidth:740,bounds:box};
  });
  await check('vault deletion cancellation keeps notes and confirmed result opens another vault',async()=>{
    const before=await page.evaluate(()=>AxiomWorkspace.store.current.notes.map(n=>n.id));await page.locator('#vault-button').click();await page.locator('#delete-vault').click();await page.waitForTimeout(300);assert.deepEqual(await page.evaluate(()=>AxiomWorkspace.store.current.notes.map(n=>n.id)),before);assert.equal(state.deletionCalls.at(-1).confirmed,false);
    state.confirmDelete=true;if(!await page.locator('#vault-modal').isVisible())await page.locator('#vault-button').click();await page.locator('#delete-vault').click();await page.waitForFunction(()=>AxiomWorkspace.store.info.id==='other');assert.equal(await id(0,'note-title').inputValue(),'Research notebook');await ready();return {cancellationPreservedNotes:true,confirmedResultSwitchedVault:true,nativeDeletionIsFixture:true};
  });
  await check('integrated run has no missing assets page errors or external requests',async()=>{assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);return {browserErrors:0,missingAssets:0,externalRequests:0};});
}catch(error){process.exitCode=1;}
finally{
  const report={version:'1.4.0',checks,errors,consoleErrors,requests,packageCalls:state.packageCalls,servedHashes,nativeScope:'Explicit local test bridge for OS/file actions; actual PDFLaTeX and PDF.js. Package network installation and native filesystem deletion are validated separately.',windowsExecutionPerformed:false};
  fs.writeFileSync(path.join(output,'runtime-results.json'),JSON.stringify(report,null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));console.log(JSON.stringify({passed:checks.filter(c=>c.ok).length,total:checks.length,output}));
}
