import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Focused v1.5 Beamer workspace application checks in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v15-beamer-ui'));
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

const editor=()=>page.locator('.workspace-pane[data-type="beamer-editor"]');
const id=key=>editor().locator('[data-id="'+key+'"]');
const tabs=()=>page.locator('.beamer-frame-tabs [role="tab"]');
const session=fn=>page.evaluate(fn);
async function check(name,fn){const start=Date.now();try{const details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,ms:Date.now()-start,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/[^a-z0-9]+/gi,'-')+'.png'),fullPage:true}).catch(()=>{});throw error;}}
async function ready(){await page.waitForFunction(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')?.controller.getSession();return s?.result?.signature===s?.signature||s?.error;},null,{timeout:120000});const value=await page.evaluate(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession();return {error:s.error,bytes:s.result?.pdf?.length,pageFrames:s.result?.pageFrames,source:s.note.source};});assert.equal(value.error||'','',value.error);assert.ok(value.bytes>1000);await page.waitForFunction(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')?.controller.isReady(),null,{timeout:30000});await page.locator('.beamer-pdf-page .textLayer span').first().waitFor({timeout:30000});return value;}
async function editFrame(title,body){await page.getByRole('textbox',{name:'Slide title',exact:true}).fill(title);await id('source-tab').click();await id('source-editor').fill(body);await page.getByRole('textbox',{name:'Slide title',exact:true}).focus();}
try{
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.AxiomWorkspace,{timeout:30000});
 await check('Note Taking is initial mode and Concept maps wording is compact',async()=>{assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');assert.equal(await page.locator('.graph-header h2').textContent(),'Concept maps');assert.ok((await page.locator('.graph-mode-hint').textContent()).includes('Link your notes and related concepts'));});
 await check('Beamer creates paired modular panes and actual selectable PDF',async()=>{await page.locator('#workspace-mode-beamer').click();await page.evaluate(async()=>{const {deleteBeamerFrame}=await import('./beamer-model.mjs');const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor').controller.getSession();if(s.parsed.frames[0]?.isTitlePage)s.mutate((source,metadata)=>deleteBeamerFrame(source,metadata,s.parsed.frames[0].id));});assert.equal(await editor().count(),1);assert.equal(await page.locator('.workspace-pane[data-type="beamer-slides"]').count(),1);assert.equal(await id('pdf-tab').isVisible(),false);const result=await ready();assert.equal(result.pageFrames.length,1);await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state),null,{timeout:90000});const liveStatus=await id('compile-status').getAttribute('data-state');assert.equal(liveStatus,'ready',await id('error-log').textContent());await id('live-editor').locator('.math-widget img').first().waitFor({timeout:30000});await page.screenshot({path:path.join(output,'01-beamer-default.png')});return{pdfBytes:result.bytes};});
 await check('Shared Source and Live wrap selected text in a Beamer frame',async()=>{await editFrame('Opening','Computer FIRST physical slide.');await id('source-editor').evaluate(el=>{el.focus();el.setSelectionRange(0,8);el.dispatchEvent(new Event('select',{bubbles:true}));});await editor().locator('[data-insert="textbf"]').click();assert.ok((await id('source-editor').inputValue()).startsWith(String.raw`\textbf{Computer}`));await id('live-tab').click();assert.ok((await id('live-editor').textContent()).includes('FIRST'));});
 await check('Frame add duplicate delete and tab keyboard reorder update authoritative source',async()=>{await page.getByRole('button',{name:'Add a slide after this one',exact:true}).click();await editFrame('Second','SECOND physical slide.');await page.getByRole('button',{name:'Add a slide after this one',exact:true}).click();await editFrame('Third','THIRD physical slide.');await tabs().nth(2).press('Alt+Shift+ArrowLeft');let titles=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().parsed.frames.map(f=>f.title));assert.deepEqual(titles,['Opening','Third','Second']);await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Duplicate this slide after the original',exact:true}).click();assert.equal(await tabs().count(),4);await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Delete the current slide; undo is available',exact:true}).click();assert.equal(await tabs().count(),3);await page.getByRole('button',{name:'Restore deleted slide if the presentation is unchanged',exact:true}).click();assert.equal(await tabs().count(),4);await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Delete the current slide; undo is available',exact:true}).click();await ready();});
 await check('Native frame tab drag changes physical PDF page order',async()=>{await tabs().nth(0).dragTo(tabs().nth(2));const result=await ready();const text=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[1].controller.getSession();const pdf=await s.renderer.openPDF(s.result.pdf);const out=[];for(let n=1;n<=pdf.numPages;n++)out.push((await (await pdf.getPage(n)).getTextContent()).items.map(i=>i.str||'').join(' '));await pdf.destroy();return out;});const titles=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().parsed.frames.map(f=>f.title));assert.equal(text.length,3);for(let i=0;i<3;i++)assert.ok(text[i].includes(titles[i]),JSON.stringify({text,titles}));const bytes=await page.evaluate(()=>Array.from(AxiomWorkspace.panes[1].controller.getSession().result.pdf));fs.writeFileSync(path.join(output,'reordered-slides.pdf'),Buffer.from(bytes));return{titles,pages:result.pageFrames.length};});
 await check('Preview page navigation presentation fullscreen and Escape work',async()=>{await page.evaluate(()=>AxiomWorkspace.panes[1].controller.goTo(1));await page.getByRole('button',{name:'Next slide page',exact:true}).click();const n=await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getPage());assert.ok(n>=2);await page.getByRole('button',{name:'Present slides in full screen',exact:true}).click();await page.waitForFunction(()=>!!document.fullscreenElement||document.querySelector('.presentation-window'));const full=await page.evaluate(()=>!!document.fullscreenElement);await page.locator('.beamer-slide-stage').press('Home');assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getPage()),1);await page.screenshot({path:path.join(output,'02-presentation-fullscreen.png')});await page.locator('.beamer-slide-stage').press('Escape');await page.waitForFunction(()=>!document.fullscreenElement&&!document.querySelector('.presentation-window'));return{nativeFullscreen:full};});
 await check('Slide appearance produces real dark 4:3 PDF and downloadable bytes',async()=>{await page.locator('.beamer-slide-settings summary').click();await page.getByLabel('Slide size',{exact:true}).selectOption('43');await page.getByLabel('Slide background',{exact:true}).fill('#222827');await page.getByLabel('Text contrast',{exact:true}).selectOption('auto');await page.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();await ready();const canvas=page.locator('.beamer-pdf-page canvas');const pixel=await canvas.evaluate(el=>Array.from(el.getContext('2d').getImageData(2,2,1,1).data));assert.ok(pixel.slice(0,3).every(n=>n<60));const size=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[1].controller.getSession();const pdf=await s.renderer.openPDF(s.result.pdf);const v=(await pdf.getPage(1)).getViewport({scale:1});await pdf.destroy();return{width:v.width,height:v.height};});assert.ok(Math.abs(size.width/size.height-4/3)<.01);await page.getByRole('button',{name:'Download the current Beamer slides with highlights',exact:true}).click();await page.waitForTimeout(1000);assert.ok(state.exports.at(-1)?.bytes>1000);return{pixel,size,download:state.exports.at(-1).filename};});
 await check('Panes minimize restore resize and retain Beamer state',async()=>{const before=await page.evaluate(()=>AxiomWorkspace.panes[0].state.size);await editor().getByRole('button',{name:'Minimize this pane',exact:true}).click();await page.locator('.minimized-panes button').first().click();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].state.size),before);await page.locator('.pane-divider').press('ArrowRight');assert.notEqual(await page.evaluate(()=>AxiomWorkspace.panes[0].state.size),before);assert.equal(await tabs().count(),3);});

 await check('Live Beamer blocks lists and shared note links work',async()=>{await editFrame('Opening',String.raw`\begin{block}{A useful fact}
  A block containing $E=mc^2$.
\end{block}
\begin{enumerate}
  \item A first observation.
  \item Another observation.
\end{enumerate}
Linked reading: [[Further thoughts]].`);await id('live-tab').click();await ready();await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state),null,{timeout:90000});assert.equal(await id('compile-status').getAttribute('data-state'),'ready',await id('error-log').textContent());assert.ok(await id('live-editor').locator('.math-widget img').count()>=1);const before=await editor().count();await id('live-editor').getByRole('link',{name:'Further thoughts',exact:true}).click();assert.equal(await editor().count(),before);assert.equal(await page.locator('.workspace-pane[data-type="note"]').count(),1);await page.evaluate(()=>AxiomWorkspace.closePane(AxiomWorkspace.panes.find(p=>p.state.type==='note')));});
 await check('Image upload in a Beamer frame keeps attachment caption and real PDF image',async()=>{await editFrame('Figure','');await id('live-tab').click();await id('live-editor').evaluate(el=>{el.focus();const range=document.createRange();range.selectNodeContents(el);range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);el.dispatchEvent(new KeyboardEvent('keyup',{key:'End',bubbles:true}));});const chooserPromise=page.waitForEvent('filechooser');await id('insert-image').click();const chooser=await chooserPromise;await chooser.setFiles(path.join(project,'desktop/icon.png'));const dialog=page.locator('.image-workflow-dialog[open]');await dialog.locator('[data-iw="choice"]:not([hidden])').waitFor();await dialog.locator('[data-iw="caption"]').fill('Beamer figure caption');await dialog.locator('[data-iw="keep"]').click();await dialog.waitFor({state:'hidden'});await ready();const source=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().note.source);assert.match(source,/\includegraphics/);assert.ok(source.includes('Beamer figure caption'));assert.equal(state.ocrCalls.length,0);const attachment=('attachments/'+source.split('attachments/')[1]?.split('}')[0]);assert.ok(attachment&&fs.existsSync(path.join(output,'native-stub/personal',attachment)));const data=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[1].controller.getSession(),pdf=await s.renderer.openPDF(s.result.pdf);let images=0,text='';for(let n=1;n<=pdf.numPages;n++){const page=await pdf.getPage(n);text+=(await page.getTextContent()).items.map(x=>x.str||'').join(' ');const ops=await page.getOperatorList();images+=ops.fnArray.filter(x=>x===s.renderer.pdfjs.OPS.paintImageXObject).length;}await pdf.destroy();return{images,text};});assert.ok(data.images>0);assert.ok(data.text.includes('Beamer figure caption'));return{images:data.images,attachment};});
 await check('Overlay pages preserve backward navigation and external preamble changes recompile',async()=>{await editFrame('Opening',String.raw`\newcommand{\Phrase}{\AdditionalPhrase}
First overlay: \Phrase.
\pause
Second overlay.`);await page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();s.note.preamble=String.raw`\newcommand{\AdditionalPhrase}{Alpha}`;AxiomWorkspace.store.save('fixture-preamble');});await ready();const overlay=await page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();return{id:s.selectedId,pages:s.result.framePages[s.selectedId]};});assert.equal(overlay.pages.length,2);await page.evaluate(n=>AxiomWorkspace.panes[1].controller.goTo(n),overlay.pages.at(-1)+1);await page.getByRole('button',{name:'Previous slide page',exact:true}).click();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getPage()),overlay.pages.at(-1));await page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();s.note.preamble=String.raw`\newcommand{\AdditionalPhrase}{Beta}`;AxiomWorkspace.store.save('fixture-preamble');});await ready();const words=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[1].controller.getSession(),pdf=await s.renderer.openPDF(s.result.pdf);let text='';for(let n=1;n<=pdf.numPages;n++)text+=(await (await pdf.getPage(n)).getTextContent()).items.map(x=>x.str||'').join(' ');await pdf.destroy();return text;});assert.ok(words.includes('Beta'));assert.ok(!words.includes('Alpha'));await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Download the complete Beamer source',exact:true}).click();await page.waitForTimeout(150);assert.ok(fs.readFileSync(state.exports.at(-1).file,'utf8').includes('AdditionalPhrase}{Beta}'));});
 await check('Beamer PDF highlights are saved as actual PDF annotations',async()=>{await page.evaluate(()=>AxiomWorkspace.panes[1].controller.goTo(1));await page.waitForFunction(()=>AxiomWorkspace.panes[1].controller.isReady());await page.locator('.beamer-highlight-tools summary').click();await page.locator('.beamer-pdf-page .textLayer').evaluate(el=>{const span=[...el.querySelectorAll('span')].find(n=>n.textContent.includes('Beta'));if(!span)throw Error('No Beta PDF text');const node=span.firstChild,at=node.textContent.indexOf('Beta'),range=document.createRange();range.setStart(node,at);range.setEnd(node,at+4);const s=getSelection();s.removeAllRanges();s.addRange(range);el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));});await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().note.pdfHighlights.length),1);await page.getByRole('button',{name:'Download the current Beamer slides with highlights',exact:true}).click();await page.waitForTimeout(500);const annotations=spawnSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['-c','from pypdf import PdfReader\nimport sys\nr=PdfReader(sys.argv[1]);print(sum(1 for p in r.pages for a in p.get("/Annots",[]) if a.get_object().get("/Subtype")=="/Highlight"))',state.exports.at(-1).file],{encoding:'utf8'});assert.equal(annotations.status,0,annotations.stderr);assert.ok(Number(annotations.stdout)>0);return{actualAnnotations:Number(annotations.stdout)};});
 await check('Theme-following generated slides adopt dark paper and custom colors stay independent',async()=>{await page.locator('.beamer-slide-settings summary').click();await page.getByLabel('Use theme colors',{exact:true}).check();await page.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();await page.locator('#appearance-button').click();await page.locator('.appearance-dialog [data-preset="dark"]').click();await page.locator('.appearance-dialog .ap-done').click();await ready();const theme=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().parsed.settings);assert.equal(theme.followAppearance,true);assert.equal(theme.paperColor,'#222827');await page.locator('.beamer-slide-settings summary').click();await page.getByLabel('Slide background',{exact:true}).fill('#f0eada');assert.equal(await page.getByLabel('Use theme colors',{exact:true}).isChecked(),false,'Color editing must uncheck theme follow');await page.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().parsed.settings.followAppearance),false,'Applying custom colors retains explicit opt-out');await page.locator('#appearance-button').click();await page.locator('.appearance-dialog [data-preset="default"]').click();await page.locator('.appearance-dialog .ap-done').click();await ready();const custom=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().parsed.settings);assert.equal(custom.followAppearance,false);assert.equal(custom.paperColor,'#f0eada');});

 await check('Double-click slide prose locates Live source and stale output cannot redirect',async()=>{await editFrame('Source navigation','Unique prose word: pineapple.');await ready();const select=async()=>page.locator('.beamer-pdf-page .textLayer').evaluate(el=>{const span=[...el.querySelectorAll('span')].find(n=>n.textContent.includes('pineapple'));if(!span)throw Error('No pineapple PDF text');const node=span.firstChild,at=node.textContent.indexOf('pineapple'),range=document.createRange();range.setStart(node,at);range.setEnd(node,at+9);const s=getSelection();s.removeAllRanges();s.addRange(range);span.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}));});await select();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getMode()),'live');assert.equal(await page.evaluate(()=>getSelection().toString()),'pineapple');await id('source-tab').click();await id('source-editor').fill('Changed prose with banana.');await select();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getMode()),'source');assert.ok((await page.locator('#workspace-toast').textContent()).includes('Slides are updating'));await ready();});

 await check('Failed frame saves retain authoritative text for backup and safe retry',async()=>{await id('source-tab').click();state.rejectSaves=true;await id('source-editor').fill('Unsaved frame text must stay in its vault backup.');let snapshot=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[0].controller.getSession(),backup=await AxiomWorkspace.store.backup();return{source:s.note.source,backup:backup.notes.find(n=>n.id===s.noteId).source,flush:AxiomWorkspace.flush()};});assert.ok(snapshot.source.includes('Unsaved frame text must stay'));assert.ok(snapshot.backup.includes('Unsaved frame text must stay'));assert.equal(snapshot.flush,false);await page.locator('#workspace-mode-notes').click();assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'beamer');await editor().locator('[data-id="packages-panel"] summary').click();const preamble=await id('source-preamble').inputValue();await id('source-preamble').fill(preamble+'\n'+String.raw`\newcommand{\UnsavedDefinition}{Kept}`);snapshot=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[0].controller.getSession(),backup=await AxiomWorkspace.store.backup();return{source:s.note.source,backup:backup.notes.find(n=>n.id===s.noteId).source};});assert.ok(snapshot.source.includes('UnsavedDefinition'));assert.ok(snapshot.backup.includes('UnsavedDefinition'));state.rejectSaves=false;assert.equal(await page.evaluate(()=>AxiomWorkspace.flush()),true);const disk=JSON.parse(state.vaults.personal.raw).notes.find(n=>n.kind==='beamer');assert.ok(disk.source.includes('Unsaved frame text must stay'));assert.ok(disk.source.includes('UnsavedDefinition'));await editor().locator('[data-id="packages-panel"] summary').click();return{failedWrites:state.failedWrites,backupContainsBody:true,backupContainsPreamble:true,retrySaved:true};});
 await check('Searchable slide list stays usable with eighty frames',async()=>{await page.evaluate(async()=>{const {insertBeamerFrame}=await import('./beamer-model.mjs');const s=AxiomWorkspace.panes[0].controller.getSession();s.mutate((source,metadata)=>{let r={source,beamer:metadata};for(let i=4;i<=80;i++)r=insertBeamerFrame(r.source,r.beamer,{title:'Research '+i,body:'Frame '+i+' content.'});return r;});});assert.equal(await tabs().count(),80);const overflow=await page.locator('.beamer-frame-tabs').evaluate(el=>el.scrollWidth>el.clientWidth);assert.ok(overflow);await page.getByRole('button',{name:'Search and choose any slide',exact:true}).click();await page.getByRole('searchbox',{name:'Search slides',exact:true}).fill('Research 76');assert.equal(await page.locator('.beamer-slide-list button').count(),1);await page.locator('.beamer-slide-list button').click();const selected=await page.locator('.beamer-frame-tabs [aria-selected="true"]').textContent();assert.ok(selected.includes('76'));await page.setViewportSize({width:900,height:760});await page.screenshot({path:path.join(output,'03-many-slides.png')});});
 await check('Incomplete frame remains editable and package preamble stays synchronized',async()=>{await id('source-tab').click();await id('source-editor').fill('An unfinished {');assert.equal(await id('source-editor').getAttribute('readonly'),null);await id('source-editor').fill(String.raw`Mathematics $E=mc^2$.`);await id('live-tab').click();await editor().locator('[data-id="packages-panel"] summary').click();const input=id('package-names');const names=await input.inputValue();await input.fill(names+', physics');await id('package-apply').click();await id('source-tab').click();assert.ok((await id('source-preamble').inputValue()).includes('physics'));const source=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().note.source);assert.ok(source.includes('physics'));assert.ok(!source.includes('\\usepackage[notheorems]{beamerarticle}'));});
 await check('Restart always returns to Note Taking while preserving the deck',async()=>{await page.evaluate(()=>AxiomWorkspace.flush());await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.AxiomWorkspace);assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');await page.locator('#workspace-mode-beamer').click();assert.equal(await tabs().count(),80);});
 assert.deepEqual(errors,[]);assert.equal(requests.filter(x=>x.missing).length,0,JSON.stringify(requests.filter(x=>x.missing)));
}finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,consoleErrors,requests,servedHashes},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
