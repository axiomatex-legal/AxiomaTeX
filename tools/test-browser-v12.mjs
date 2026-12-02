import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Meaningful v1.2 UI integration checks in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v12-browser'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:''}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`A useful connection to [[Further thoughts]].

$$E=mc^2$$

\begin{align*}
a &= b+c \\
x &= y+z
\end{align*}`;
const state={current:'personal',serial:1,exports:[],writes:[],rejectedWrites:[],rejectSaves:false,failedWrites:0,ocrCalls:[],ocrConfigured:false,ocrResult:{ok:true,format:'latex',latex:String.raw`\[E=mc^2\]`},vaults:{
  personal:{id:'personal',name:'Personal vault',raw:rawVault([note('note-main','Mechanics',firstSource),note('note-second','Further thoughts','Independent second note with $p=mv$.')]),token:'personal:1'},
  other:{id:'other',name:'Research vault',raw:rawVault([note('note-research','Research notebook','A different vault. $F=ma$')]),token:''}
}};
function info(){const v=state.vaults[state.current];return {id:v.id,name:v.name,path:path.join(output,'native-stub',v.id),token:v.token,legacy:false,lastError:state.rejectSaves?'Fixture disk write refused.':''};}
function persist(v){const folder=path.join(output,'native-stub',v.id);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'vault.json'),v.raw);}
for(const v of Object.values(state.vaults))persist(v);
const api=(name,args)=>{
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
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf'};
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
  const sync=(name,...args)=>{const xhr=new XMLHttpRequest();xhr.open('POST','/__native',false);xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({name,args}));if(xhr.status!==200)throw new Error(xhr.responseText);return JSON.parse(xhr.responseText).result;};
  let onExport=()=>{},onImport=()=>{};
  window.Native={vaultInfo:()=>sync('vaultInfo'),readVault:()=>sync('readVault'),saveVault:(raw,token)=>sync('saveVault',raw,token),
    listVaults:async()=>sync('listVaults'),switchVault:async id=>sync('switchVault',id),reloadVault:async()=>sync('reloadVault'),chooseVault:async mode=>sync('chooseVault',mode),
    importAttachment:async payload=>sync('importAttachment',payload),readAttachments:async payload=>sync('readAttachments',payload),
    exportFile:(...args)=>{const result=sync('exportFile',...args);onExport(result);return Promise.resolve(result);},onExport:cb=>onExport=cb,
    importFile:()=>{},onImport:cb=>onImport=cb,__deliverImport:payload=>onImport(payload),
    ocrStatus:async()=>sync('ocrStatus'),configureOCR:async q=>sync('configureOCR',q),clearOCR:async()=>sync('clearOCR'),recognizeImage:async q=>sync('recognizeImage',q)};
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
async function check(name,fn){const start=Date.now();try{const details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,ms:Date.now()-start,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/[^a-z0-9]+/gi,'-')+'.png'),fullPage:true}).catch(()=>{});throw error;}}
try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await check('startup and real offline PDFLaTeX',async()=>{await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length===2);const status=await ready();assert.equal(await pane(1).getAttribute('data-type'),'graph');assert.equal(errors.length,0,errors.join('\n'));assert.equal(requests.filter(q=>q.blockedExternal).length,0);return status;});
  await page.screenshot({path:path.join(output,'01-default-1280x900.png')});
  if(process.env.AXIOM_BROWSER_SMOKE==='1')console.log('Smoke mode complete.');
  else {
    await check('modular pane replacement, third pane, and graph restoration',async()=>{
      await pane(1).locator('.pane-type-select').selectOption('note');await ready(1);
      await pane(1).locator('.pane-note-select').selectOption('note-second');await ready(1);
      assert.equal(await controller(0,'getNoteId'),'note-main');assert.equal(await controller(1,'getNoteId'),'note-second');
      await page.locator('#add-note-pane').click();assert.equal(await page.locator('.workspace-pane').count(),3);await ready(2);
      const duplicates=await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(x=>x.id);return ids.filter((x,i)=>ids.indexOf(x)!==i);});assert.deepEqual(duplicates,[]);
      await pane(2).locator('.pane-type-select').selectOption('graph');assert.equal(await pane(2).getAttribute('data-type'),'graph');
      await pane(2).locator('.pane-type-select').selectOption('note');await ready(2);
      await pane(2).locator('.pane-options summary').click();await pane(2).getByRole('button',{name:'Close this pane; notes stay saved',exact:true}).click();
      assert.equal(await page.locator('.workspace-pane').count(),2);await page.locator('#restore-graph').click();
      assert.equal(await page.locator('.workspace-pane').count(),3);assert.equal(await pane(2).getAttribute('data-type'),'graph');await page.locator('#restore-graph').click();assert.equal(await page.locator('.workspace-pane').count(),3);
      return {panes:3,uniqueDOMIds:true,graphButtonAvoidedDuplicate:true};
    });
    await check('same-note synchronization with independent modes and notes',async()=>{
      await pane(1).locator('.pane-note-select').selectOption('note-main');await controller(0,'setMode','source');await controller(1,'setMode','live');
      const source=firstSource+'\n\nShared update from the first pane.';
      await id(0,'source-editor').fill(source);assert.equal(await controller(1,'getSource'),source);await ready(0);await ready(1);
      await liveEnd(1);await page.keyboard.insertText(' Added from the second pane.');await id(1,'note-title').focus();
      assert.equal(await id(0,'source-editor').inputValue(),source+' Added from the second pane.');await ready(0);await ready(1);
      await pane(1).locator('.pane-note-select').selectOption('note-second');await controller(1,'setMode','pdf');await ready(1);
      const second=await controller(1,'getSource');await id(0,'source-editor').fill(firstSource);assert.equal(await controller(1,'getSource'),second);assert.equal(await controller(0,'getMode'),'source');assert.equal(await controller(1,'getMode'),'pdf');
      await ready(0);return {sourceAndLiveEditsShared:true,independentModes:['source','pdf'],differentNoteUnaffected:true};
    });
    await check('Undo in one pane preserves a newer edit from another pane',async()=>{
      await pane(1).locator('.pane-note-select').selectOption('note-main');await controller(0,'setMode','source');await controller(1,'setMode','source');
      const a=firstSource+'\n\nWritten in pane A.',b=a+' Then extended in pane B.';
      await id(0,'source-editor').fill(a);await id(1,'source-editor').fill(b);await id(0,'undo-button').click();assert.equal(await controller(0,'getSource'),b);assert.equal(await controller(1,'getSource'),b);
      await id(0,'source-editor').fill(firstSource);await pane(1).locator('.pane-note-select').selectOption('note-second');await controller(1,'setMode','pdf');await ready(0);await ready(1);return {newerSharedEditPreserved:true};
    });
    await check('horizontal drag and keyboard pane resize',async()=>{
      const divider=page.locator('.pane-divider').first(),before=await pane(0).boundingBox(),box=await divider.boundingBox();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+75,box.y+box.height/2,{steps:8});await page.mouse.up();
      const dragged=await pane(0).boundingBox();assert.ok(dragged.width>before.width+35,JSON.stringify({before,dragged}));
      await divider.focus();await page.keyboard.press('ArrowLeft');const keyed=await pane(0).boundingBox();assert.ok(keyed.width<dragged.width-10);
      await page.keyboard.press('Home');const equal=[(await pane(0).boundingBox()).width,(await pane(1).boundingBox()).width];assert.ok(Math.abs(equal[0]-equal[1])<3,JSON.stringify(equal));
      assert.equal(await divider.getAttribute('aria-orientation'),'vertical');return {before:before.width,afterDrag:dragged.width,afterArrow:keyed.width,homeWidths:equal};
    });
    await check('independent source, live, graph, and PDF zoom with reset',async()=>{
      const sourceSize=()=>id(0,'source-editor').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));const before=await sourceSize();
      await pane(0).getByRole('button',{name:'Zoom this pane in',exact:true}).click();assert.ok((await sourceSize())>before);assert.equal(await pane(1).locator('.zoom-reset').textContent(),'100%');
      await pane(0).locator('.zoom-reset').click();assert.equal(await sourceSize(),before);
      await controller(0,'setMode','live');const liveBefore=await id(0,'live-editor').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      await pane(0).getByRole('button',{name:'Zoom this pane in',exact:true}).click();const liveAfter=await id(0,'live-editor').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));assert.ok(liveAfter>liveBefore);await pane(0).locator('.zoom-reset').click();
      await id(1,'pdf-preview').locator('canvas').first().waitFor();await page.waitForFunction(()=>{const p=window.AxiomWorkspace.panes[1];return Math.abs(parseFloat(p.body.querySelector('[data-id="pdf-preview"] canvas')?.style.width)-(p.body.querySelector('[data-id="editor-scroll"]').clientWidth-34))<2;});const pdfBefore=await id(1,'pdf-preview').locator('canvas').first().boundingBox();
      await pane(1).getByRole('button',{name:'Zoom this pane in',exact:true}).click();await page.waitForFunction(()=>{const p=window.AxiomWorkspace.panes[1];return p.body.querySelector('[data-id="pdf-preview"] canvas')?.style.width&&parseFloat(p.body.querySelector('[data-id="pdf-preview"] canvas').style.width)>250;});await page.waitForTimeout(400);
      const pdfAfter=await id(1,'pdf-preview').locator('canvas').first().boundingBox();assert.ok(pdfAfter.width>pdfBefore.width+10,JSON.stringify({pdfBefore,pdfAfter}));await pane(1).locator('.zoom-reset').click();await page.waitForTimeout(400);const pdfReset=await id(1,'pdf-preview').locator('canvas').first().boundingBox();assert.ok(Math.abs(pdfReset.width-pdfBefore.width)<2,JSON.stringify({pdfBefore,pdfAfter,pdfReset}));
      const graphBefore=await page.evaluate(()=>window.AxiomWorkspace.panes[2].graph.transform.scale);await pane(2).getByRole('button',{name:'Zoom this pane in',exact:true}).click();const graphAfter=await page.evaluate(()=>window.AxiomWorkspace.panes[2].graph.transform.scale);assert.ok(graphAfter>graphBefore);await pane(2).locator('.zoom-reset').click();const graphReset=await page.evaluate(()=>window.AxiomWorkspace.panes[2].graph.transform.scale);assert.ok(Math.abs(graphReset-graphBefore)<.001);
      return {sourcePx:[before,before*1.1],livePx:[liveBefore,liveAfter],pdfWidths:[pdfBefore.width,pdfAfter.width,pdfReset.width],graphScale:[graphBefore,graphAfter,graphReset]};
    });
    await check('clickable definition, theorem, align-star, and equation snippets',async()=>{
      await setSource('');await controller(0,'setMode','source');
      const entries=[['definition','definition','A vector has a magnitude and a direction.'],['theorem','theorem','For every $x$, $x^2\\geq0$.'],['align-star','align*',String.raw`a &= b+c \\
x &= y+z`],['equation','equation',String.raw`E=mc^2`]];
      for(const [shortcut,environment,content] of entries){
        const value=await id(0,'source-editor').inputValue();await setCaret(0,value.length);await pane(0).locator('[data-insert="'+shortcut+'"]').click();
        const caret=await id(0,'source-editor').evaluate(el=>({start:el.selectionStart,end:el.selectionEnd,value:el.value}));assert.equal(caret.start,value.length+String.raw`\begin{${environment}}`.length+1);assert.equal(caret.start,caret.end);
        await page.keyboard.insertText(content);assert.match(await controller(0,'getSource'),new RegExp('\\\\begin\\{'+environment.replace('*','\\*')+'\\}'));await setCaret(0,(await id(0,'source-editor').inputValue()).length);
      }
      await id(0,'note-title').focus();await ready(0);await controller(0,'setMode','live');await id(0,'note-title').focus();assert.equal(await id(0,'live-editor').locator('[data-tex] img').count(),4);
      const file=await savePDF('02-shortcut-environments');const text=pdfText(file);assert.match(text,/Definition/);assert.match(text,/Theorem/);assert.match(text,/magnitude/);return {environments:entries.map(e=>e[1]),actualPDFBytes:fs.statSync(file).size};
    });
    await check('opaque compact Source hover updates and Escape dismissal',async()=>{
      await setSource(firstSource);const source=await controller(0,'getSource'),position=source.indexOf('b+c')+1;
      await setCaret(0,position);const preview=page.locator('.equation-edit-preview:not([hidden])');await preview.waitFor();await preview.locator('img:not([hidden])').waitFor();
      const geometry=await preview.evaluate(panel=>{const style=getComputedStyle(panel),box=panel.getBoundingClientRect(),mirror=[...document.querySelectorAll('.equation-preview-caret-mirror')].find(el=>el.childElementCount);const marker=mirror?.querySelector('span'),caret=marker?[...marker.getClientRects()][0]:null;return {background:style.backgroundColor,opacity:style.opacity,width:box.width,height:box.height,top:box.top,bottom:box.bottom,caret:caret&&{top:caret.top,bottom:caret.bottom}};});
      assert.equal(geometry.background,'rgb(255, 255, 255)');assert.equal(geometry.opacity,'1');assert.ok(geometry.width<=380&&geometry.height<=204);assert.ok(geometry.caret&&(geometry.bottom<=geometry.caret.top||geometry.top>=geometry.caret.bottom),JSON.stringify(geometry));
      const oldImage=await preview.locator('img').getAttribute('src');await page.keyboard.insertText('d');await ready(0);
      await page.waitForFunction(old=>{const panel=document.querySelector('.equation-edit-preview:not([hidden])');return panel?.querySelector('img')?.src!==old&&panel?.querySelector('img')?.alt.includes('bd+c');},oldImage,{timeout:30000});
      assert.equal(await id(0,'source-editor').evaluate(el=>document.activeElement===el),true);await page.screenshot({path:path.join(output,'03-source-hover.png')});
      await page.keyboard.press('Escape');assert.equal(await preview.count(),0);await page.keyboard.insertText('e');await page.waitForTimeout(700);assert.equal(await preview.count(),0,'Escape remains dismissed inside same environment');
      await setCaret(0,1);await page.waitForTimeout(350);await setCaret(0,position);await preview.waitFor();await id(0,'note-title').focus();assert.equal(await preview.count(),0);await ready(0);return geometry;
    });
    await check('Live equation click exposes editable source with hover',async()=>{
      await setSource(firstSource);await controller(0,'setMode','live');await id(0,'note-title').focus();const formula=id(0,'live-editor').locator('[data-tex]').filter({has:page.locator('img')}).last();await formula.click();
      const preview=page.locator('.equation-edit-preview:not([hidden])');await preview.waitFor();await preview.locator('img:not([hidden])').waitFor();
      assert.equal(await preview.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');assert.equal(await id(0,'live-editor').evaluate(el=>document.activeElement===el),true);
      const sourceBefore=await controller(0,'getSource');await page.keyboard.insertText(' ');await ready(0);assert.equal((await controller(0,'getSource')).length,sourceBefore.length+1);
      await page.screenshot({path:path.join(output,'04-live-hover.png')});await page.keyboard.press('Escape');assert.equal(await preview.count(),0);await id(0,'note-title').focus();
      assert.equal(await id(0,'live-editor').locator('[data-tex] img').count(),2);return {liveSourceRetained:true,opaque:true,escapeDismissed:true};
    });
    let singlePDF,doublePDF;
    await check('PDF line-spacing controls change exported typesetting',async()=>{
      await setSource(String.raw`First line of measured text.\\
Second line of measured text.\\
Third line of measured text.`);await controller(0,'setMode','pdf');
      await id(0,'pdf-paper').selectOption('letter');await id(0,'pdf-font-size').selectOption('12');await id(0,'pdf-line-spacing').fill('1');
      await pane(0).locator('.pdf-margins summary').click();
      for(const side of ['top','right','bottom','left'])await id(0,'pdf-margin-'+side).fill('18');
      await id(0,'pdf-layout-apply').click();await ready(0);singlePDF=await exportCurrentPDF('05-export-spacing-1');
      await id(0,'pdf-line-spacing').fill('2');await id(0,'pdf-layout-apply').click();await ready(0);doublePDF=await exportCurrentPDF('06-export-spacing-2');
      const distances=[baselineDistance(singlePDF),baselineDistance(doublePDF)];assert.ok(distances[0]>10);assert.ok(Math.abs(distances[1]/distances[0]-2)<.001,JSON.stringify(distances));
      const exported=await fsp.readFile(doublePDF),rendered=Buffer.from(Object.values(await controller(0,'getPDF')));assert.equal(Buffer.compare(exported,rendered),0,'Export bytes equal current preview compilation');
      const count=state.exports.length;await id(0,'export-tex').evaluate(el=>el.click());assert.equal(state.exports.length,count+1);assert.match(fs.readFileSync(state.exports.at(-1).file,'utf8'),/\\linespread\{2\}/);
      await fsp.copyFile(state.exports.at(-1).file,path.join(output,'06-export-spacing-2.tex'));return {lineDistancesPDFPt:distances,ratio:distances[1]/distances[0],exportMatchesPreview:true};
    });
    await check('line-spacing range, pending export, and note persistence',async()=>{
      const existing=await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.find(n=>n.id==='note-main').pdfSettings.lineSpacing);await id(0,'pdf-line-spacing').fill('2.5');await id(0,'pdf-layout-apply').click();assert.equal(await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.find(n=>n.id==='note-main').pdfSettings.lineSpacing),existing);
      await id(0,'pdf-line-spacing').fill('1.5');await id(0,'pdf-export-button').click();await ready(0);await page.waitForTimeout(300);
      assert.equal(await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.find(n=>n.id==='note-main').pdfSettings.lineSpacing),1.5);
      const latest=state.exports.at(-1);assert.equal(latest.mime,'application/pdf');const distance=baselineDistance(latest.file);assert.ok(Math.abs(distance/baselineDistance(singlePDF)-1.5)<.001);
      await pane(0).locator('.pane-note-select').selectOption('note-second');await pane(0).locator('.pane-note-select').selectOption('note-main');assert.equal(await id(0,'pdf-line-spacing').inputValue(),'1.5');await ready(0);
      await id(0,'pdf-line-spacing').fill('2');await id(0,'pdf-layout-apply').click();await ready(0);return {invalidNotApplied:true,pendingExportSpacing:1.5,settingsPersistedAcrossNotes:true};
    });
    await check('Live PNG upload prompts for choice and caption, saves a centered figure',async()=>{
      await setSource('Before the experiment.\n\nAfter the experiment.');await controller(0,'setMode','live');
      await id(0,'live-editor').evaluate(el=>{el.focus();const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node=walker.nextNode(),left=23;while(node&&left>node.length){left-=node.length;node=walker.nextNode();}const range=document.createRange();range.setStart(node,left);range.collapse(true);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);el.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',bubbles:true}));});
      const before=await controller(0,'getSource'),chooserPromise=page.waitForEvent('filechooser');await id(0,'insert-image').click();const chooser=await chooserPromise;await chooser.setFiles(path.join(project,'desktop/icon.png'));const dialog=page.locator('.image-workflow-dialog[open]');
      await dialog.locator('[data-iw="choice"]:not([hidden])').waitFor();assert.equal(await controller(0,'getSource'),before);assert.equal(state.ocrCalls.length,0);
      await dialog.locator('[data-iw="caption"]').fill('Wave packet & energy at 50%');const previewBeforeCancel=await dialog.locator('[data-iw="preview"]').getAttribute('src');await dialog.locator('[data-iw="file"]').evaluate(el=>el.dispatchEvent(new Event('cancel',{bubbles:true})));assert.equal(await dialog.count(),1,'Canceling file chooser retains image dialog');assert.equal(await dialog.locator('[data-iw="caption"]').inputValue(),'Wave packet & energy at 50%');assert.equal(await dialog.locator('[data-iw="preview"]').getAttribute('src'),previewBeforeCancel);await page.screenshot({path:path.join(output,'07-image-choice-caption.png')});await dialog.locator('[data-iw="keep"]').click();await dialog.waitFor({state:'hidden'});await ready(0);
      const source=await controller(0,'getSource');assert.match(source,/\\begin\{figure\}\[htbp\]\n\\centering/);assert.match(source,/\\caption\{Wave packet \\& energy at 50\\%\}/);assert.ok(source.indexOf('Before')<source.indexOf('\\begin{figure}')&&source.indexOf('\\end{figure}')<source.indexOf('After'));
      const attachment=source.match(/attachments\/[^}]+\.png/)?.[0];assert.ok(attachment);assert.ok(fs.existsSync(path.join(output,'native-stub/personal',attachment)));assert.equal(await id(0,'live-editor').locator('[data-tex] img').count(),1);
      await id(0,'note-title').focus();await page.screenshot({path:path.join(output,'08-live-figure.png')});return {attachment,sourceInsertionBetweenParagraphs:true,ocrCalls:state.ocrCalls.length};
    });
    await check('Live JPEG paste, source roundtrip, embedded PDF images and captions',async()=>{
      await liveEnd(0);const bytes=fs.readFileSync(path.join(project,'tests/fixtures/v12-figure.jpg')).toString('base64');
      await id(0,'live-editor').evaluate((element,base64)=>{const bytes=Uint8Array.from(atob(base64),x=>x.charCodeAt(0)),transfer=new DataTransfer();transfer.items.add(new File([bytes],'pasted-experiment.jpg',{type:'image/jpeg'}));element.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));},bytes);
      const dialog=page.locator('.image-workflow-dialog[open]');await dialog.locator('[data-iw="choice"]:not([hidden])').waitFor();await dialog.locator('[data-iw="caption"]').fill('JPEG measurement');await dialog.locator('[data-iw="keep"]').click();await dialog.waitFor({state:'hidden'});await ready(0);
      const source=await controller(0,'getSource'),paths=[...source.matchAll(/attachments\/[^}]+\.(?:png|jpg)/g)].map(m=>m[0]);assert.equal(paths.length,2);for(const relative of paths)assert.ok(fs.existsSync(path.join(output,'native-stub/personal',relative)));
      await controller(0,'setMode','source');assert.equal(await id(0,'source-editor').inputValue(),source);await controller(0,'setMode','live');assert.equal(await id(0,'live-editor').locator('[data-tex] img').count(),2);
      await controller(0,'setMode','pdf');await ready(0);const file=await exportCurrentPDF('09-export-png-jpeg-figures');assert.match(pdfText(file),/Wave packet & energy at 50%/);assert.match(pdfText(file),/JPEG measurement/);
      const inspect=spawnSync('python',['-c','import fitz,json,sys; d=fitz.open(sys.argv[1]); print(json.dumps([{ "page":p.number+1,"pageWidth":p.rect.width,"rect":list(r),"center":(r.x0+r.x1)/2} for p in d for image in p.get_images() for r in p.get_image_rects(image[0])]))',file],{encoding:'utf8'});assert.equal(inspect.status,0,inspect.stderr);const rectangles=JSON.parse(inspect.stdout);assert.equal(rectangles.length,2);for(const r of rectangles)assert.ok(Math.abs(r.center-r.pageWidth/2)<.2,JSON.stringify(r));
      await page.screenshot({path:path.join(output,'10-pdf-figures.png')});return {attachments:paths,embeddedImages:rectangles,centeredWithinPDF:true};
    });
    await check('backup contains source, PDF spacing, and original attachment bytes',async()=>{
      const count=state.exports.length;await id(0,'export-backup').evaluate(el=>el.click());await page.waitForTimeout(250);assert.equal(state.exports.length,count+1);const file=state.exports.at(-1).file,backup=JSON.parse(fs.readFileSync(file));
      assert.equal(backup.notes.find(n=>n.id==='note-main').pdfSettings.lineSpacing,2);assert.equal(backup.attachments.length,2);for(const a of backup.attachments)assert.equal(Buffer.compare(Buffer.from(a.base64,'base64'),fs.readFileSync(path.join(output,'native-stub/personal',a.path))),0);
      await fsp.copyFile(file,path.join(output,'11-export-vault-backup.json'));return {notes:backup.notes.length,attachments:backup.attachments.length,lineSpacing:2};
    });
    let personalSource,personalLayout;
    await check('workspace layout and zoom persist separately in each vault',async()=>{
      await controller(1,'setMode','source');await pane(0).getByRole('button',{name:'Zoom this pane in',exact:true}).click();await page.setViewportSize({width:1680,height:980});await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'12-three-pane-1680x980.png')});
      personalSource=await controller(0,'getSource');personalLayout=await page.evaluate(()=>window.AxiomWorkspace.layoutState());
      await page.locator('#vault-button').click();await page.locator('#vault-list .vault-row').filter({hasText:'Research vault'}).click();
      await page.waitForFunction(()=>window.AxiomWorkspace.store.info.id==='other');assert.equal(await page.locator('.workspace-pane').count(),2);assert.equal(await controller(0,'getNoteId'),'note-research');assert.equal(await pane(0).locator('.zoom-reset').textContent(),'100%');await ready(0);
      await id(0,'notes-button').click();await id(0,'modal-new-note').click();await id(0,'new-title').fill('New research calculation');await id(0,'create-note').click();await page.keyboard.insertText('A research result: $F=ma$.');await id(0,'note-title').focus();await ready(0);
      const newId=await controller(0,'getNoteId');assert.notEqual(newId,'note-research');assert.equal(JSON.parse(state.vaults.personal.raw).notes.find(n=>n.id==='note-main').source,personalSource);
      await page.locator('#vault-button').click();await page.locator('#vault-list .vault-row').filter({hasText:'Personal vault'}).click();await page.waitForFunction(()=>window.AxiomWorkspace.store.info.id==='personal');
      assert.equal(await page.locator('.workspace-pane').count(),3);assert.equal(await controller(0,'getSource'),personalSource);assert.equal(await controller(0,'getMode'),'pdf');assert.equal(await controller(1,'getMode'),'source');assert.equal(await pane(0).locator('.zoom-reset').textContent(),'110%');assert.equal(await id(0,'pdf-line-spacing').inputValue(),'2');await ready(0);await ready(1);
      const returned=await page.evaluate(()=>window.AxiomWorkspace.layoutState());const compare=l=>({orientation:l.orientation,panes:l.panes.map(({id,...rest})=>rest)});assert.deepEqual(compare(returned),compare(personalLayout));return {personalPanes:3,researchPanes:2,researchNotes:JSON.parse(state.vaults.other.raw).notes.length,noteSourcePreserved:true,layoutRestored:true};
    });
    await check('reload restores notes, modular workspace, zoom, and attachments',async()=>{
      const before=JSON.parse(state.vaults.personal.raw);await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length===3);await ready(0);await ready(1);
      assert.equal(await controller(0,'getSource'),personalSource);assert.equal(await pane(0).locator('.zoom-reset').textContent(),'110%');assert.equal(await id(0,'pdf-line-spacing').inputValue(),'2');assert.deepEqual(JSON.parse(state.vaults.personal.raw).notes,before.notes);
      assert.equal(await pane(2).getAttribute('data-type'),'graph');assert.equal(errors.length,0,errors.join('\n'));assert.equal(requests.filter(q=>q.blockedExternal).length,0);return {notesUnchanged:true,attachmentsRecompiled:true,noExternalRequests:true};
    });
    await check('stacked layout remains resizable and returns to side-by-side',async()=>{
      await page.locator('#layout-button').click();await page.locator('#layout-vertical').click();assert.equal(await page.locator('#workspace').evaluate(el=>el.classList.contains('stacked')),true);
      assert.equal(await page.locator('.pane-divider').first().getAttribute('aria-orientation'),'horizontal');await page.locator('#layout-button').click();await page.locator('#layout-horizontal').click();assert.equal(await page.locator('#workspace').evaluate(el=>el.classList.contains('stacked')),false);return {orientations:['vertical','horizontal']};
    });
    await check('replacing a pane during PDFLaTeX startup leaves no stale worker UI',async()=>{
      let release,handled,held=0,routeCancellation='';const gate=new Promise(resolve=>release=resolve),completion=new Promise(resolve=>handled=resolve);const handler=async route=>{held++;await gate;try{await route.continue();}catch(error){if(!/already handled|Target.*closed|Invalid.*interception/i.test(error.message))throw error;routeCancellation=error.message;}finally{handled();}};await page.route('**/tex/tex-bundle.bin',handler);
      await page.locator('#add-note-pane').click();const deadline=Date.now()+5000;while(!held&&Date.now()<deadline)await page.waitForTimeout(20);assert.ok(held,'Engine initialization was held before completion');
      await pane(3).locator('.pane-type-select').selectOption('graph');release();await completion;await page.unroute('**/tex/tex-bundle.bin',handler);await page.waitForTimeout(350);
      assert.equal(await pane(3).getAttribute('data-type'),'graph');assert.equal(await pane(3).locator('[data-id="compile-status"]').count(),0);assert.equal(errors.length,0,errors.join('\n'));
      await pane(3).locator('.pane-options summary').click();await pane(3).getByRole('button',{name:'Close this pane; notes stay saved',exact:true}).click();return {startupHeld:true,replacementStayedGraph:true,noPageErrors:true,routeCancellation};
    });
    await check('closing an importing pane rejects a late attachment result',async()=>{
      const noteCount=await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.length),source=await controller(0,'getSource');
      const payload={name:'race-backup.json',base64:Buffer.from(JSON.stringify({schemaVersion:1,notes:[note('race-import-note','Late imported note','This should not enter a closed pane.')],attachments:[{path:'attachments/late-image.png',base64:fs.readFileSync(path.join(project,'desktop/icon.png')).toString('base64')}]})).toString('base64')};
      await page.evaluate(()=>{window.__realImportAttachment=window.Native.importAttachment;window.Native.importAttachment=q=>new Promise(resolve=>{window.__releaseAttachment=async()=>resolve(await window.__realImportAttachment(q));});});
      await id(0,'menu-button').click();await id(0,'import-notes').click();await page.evaluate(payload=>window.Native.__deliverImport(payload),payload);await page.waitForFunction(()=>typeof window.__releaseAttachment==='function');
      await page.keyboard.press('Escape');await pane(0).locator('.pane-type-select').selectOption('graph');await page.evaluate(()=>window.__releaseAttachment());await page.waitForTimeout(100);
      assert.equal(await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.length),noteCount);assert.equal(await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.some(n=>n.id==='race-import-note')),false);assert.equal(await pane(0).getAttribute('data-type'),'graph');assert.equal(errors.length,0,errors.join('\n'));
      await page.evaluate(()=>{window.Native.importAttachment=window.__realImportAttachment;delete window.__releaseAttachment;});await pane(0).locator('.pane-type-select').selectOption('note');assert.equal(await controller(0,'getSource'),source);await ready(0);return {lateImportDiscarded:true,noteCountUnchanged:true,replacementUntouched:true};
    });
    await check('graph-only workspace reports failed saves and permits explicit backup and discard',async()=>{
      const savedSource=await controller(0,'getSource'),savedToken=await page.evaluate(()=>window.AxiomWorkspace.store.info.token);await controller(0,'setMode','source');state.rejectSaves=true;
      const unsaved=savedSource+'\n\nUnsaved recovery checkpoint.';await id(0,'source-editor').fill(unsaved);await pane(0).locator('.pane-type-select').selectOption('graph');await pane(1).locator('.pane-type-select').selectOption('graph');assert.equal(await page.locator('.workspace-pane[data-type="note"]').count(),0);
      const failedBefore=state.failedWrites;assert.equal(await page.evaluate(()=>window.AxiomWorkspace.flush()),false);assert.ok(state.failedWrites>failedBefore,'Graph-only flush attempted authoritative save');
      await page.locator('#vault-button').click();await page.locator('#reload-vault').click();await page.locator('#vault-discard:not([hidden])').waitFor();assert.equal(await page.evaluate(()=>window.AxiomWorkspace.store.info.token),savedToken);assert.match(await page.locator('#vault-error').textContent(),/Export a backup/);
      const exportCount=state.exports.length;await page.locator('#vault-backup').click();await page.waitForTimeout(100);assert.equal(state.exports.length,exportCount+1);const backup=JSON.parse(fs.readFileSync(state.exports.at(-1).file));assert.equal(backup.notes.find(n=>n.id==='note-main').source,unsaved);await fsp.copyFile(state.exports.at(-1).file,path.join(output,'13-unsaved-recovery-backup.json'));
      state.rejectSaves=false;await page.locator('#vault-discard').click();await page.waitForFunction(token=>window.AxiomWorkspace.store.info.token!==token,savedToken);assert.equal(await controller(0,'getSource'),savedSource);assert.equal(await page.locator('.workspace-pane').count(),3);await ready(0);await ready(1);assert.equal(errors.length,0,errors.join('\n'));
      return {graphOnlyFlushReturnedFalse:true,unsavedTextIncludedInBackup:true,discardExplicit:true,savedSourceRestored:true,failedWriteAttempts:state.failedWrites};
    });
  }
}catch(error){process.exitCode=1;}
finally{
  await fsp.writeFile(path.join(output,'runtime-results.json'),JSON.stringify({browser:await browser.version(),platform:process.platform,execution:'Chromium browser, actual bundled offline PDFLaTeX; filesystem-backed Native and OCR stubs. No Windows/Electron or real OCR network execution.',viewport:{width:1280,height:900},checks,errors,consoleErrors,requests,servedAssetSHA256:servedHashes,exports:state.exports,ocrCalls:state.ocrCalls,rejectedWrites:state.rejectedWrites},null,2)+'\n');
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
