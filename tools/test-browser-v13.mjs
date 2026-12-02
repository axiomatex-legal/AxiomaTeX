import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Meaningful v1.3 Live UI integration checks in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v13-browser'));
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
async function check(name,fn){const start=Date.now();try{const details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,ms:Date.now()-start,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/[^a-z0-9]+/gi,'-')+'.png'),fullPage:true}).catch(()=>{});process.exitCode=1;if(process.env.AXIOM_BROWSER_CONTINUE!=='1')throw error;}}
const originalTarget='Outer measure and its properties';
const renamedTarget='Outer measure: useful properties';
const label='(Lebesgue) Outer Measure';
const targetLink=(index,target)=>id(index,'live-editor').locator('[data-wiki-link]').and(pane(index).locator('[data-wiki-target='+JSON.stringify(target)+']'));
const dialog=index=>pane(index).locator('.link-workflow-dialog');
const shortcut=(index,name)=>pane(index).locator('[data-insert="'+name+'"]');
async function sourceNow(source,index=0,mode='live'){
  await controller(index,'setMode','source');await id(index,'source-editor').fill(source);await controller(index,'setMode',mode);
  if(mode==='live')await id(index,'note-title').focus();
}
async function selectSourceRange(start,end,index=0){
  await id(index,'source-editor').evaluate((element,{start,end})=>{element.focus();element.setSelectionRange(start,end);element.dispatchEvent(new Event('select',{bubbles:true}));element.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));},{start,end});
}
async function selectLiveRange(start,end,index=0){
  await id(index,'live-editor').evaluate((element,{start,end})=>{
    element.focus();
    const point=wanted=>{let used=0;for(const node of element.childNodes){const length=node.nodeType===3?node.data.length:(node.dataset?.tex??node.dataset?.wikiSource??node.textContent).length;
      if(wanted<=used+length){if(node.nodeType===3)return [node,wanted-used];const offset=[...element.childNodes].indexOf(node);if(wanted>used&&wanted<used+length)throw Error('Requested interior of a rendered source atom');return [element,offset+(wanted>used?1:0)];}used+=length;}if(wanted!==used)throw Error('Source selection is outside the editor');return [element,element.childNodes.length];};
    const a=point(start),b=point(end),range=document.createRange();range.setStart(...a);range.setEnd(...b);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);element.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  },{start,end});
}
async function selectionText(){return page.evaluate(()=>getSelection().toString());}
async function copyLive(index=0,cut=false){return id(index,'live-editor').evaluate((element,cut)=>{const data=new DataTransfer(),event=new ClipboardEvent(cut?'cut':'copy',{clipboardData:data,bubbles:true,cancelable:true});element.dispatchEvent(event);return {text:data.getData('text/plain'),prevented:event.defaultPrevented};},cut);}
async function closePane(index){await pane(index).locator('.pane-options summary').click();await pane(index).getByRole('button',{name:'Close this pane; notes stay saved',exact:true}).click();}
async function snapshotPanes(){return page.evaluate(()=>window.AxiomWorkspace.panes.map(p=>({id:p.state.id,type:p.state.type,noteId:p.controller?.getNoteId?.(),source:p.controller?.getSource?.(),mode:p.controller?.getMode?.()})));}
async function cleanToFirstAndGraph(){while(await page.locator('.workspace-pane').count()>1)await closePane(1);await page.locator('#restore-graph').click();await controller(0,'openNote','note-main');await controller(0,'setMode','live');}
async function nativeSelection(index=0){return id(index,'source-editor').evaluate(element=>({start:element.selectionStart,end:element.selectionEnd,text:element.value.slice(element.selectionStart,element.selectionEnd)}));}

try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await check('startup uses actual offline PDFLaTeX and renders linked labels',async()=>{
    await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length===2);const status=await ready();
    assert.equal(await pane(1).getAttribute('data-type'),'graph');assert.equal(await targetLink(0,originalTarget).textContent(),label);
    assert.equal(await id(0,'live-editor').textContent(),firstSource.replace('[[Outer measure and its properties|(Lebesgue) Outer Measure]]',label).replace('[[Further thoughts]]','Further thoughts').replace('$E=mc^2$',''));
    assert.equal(errors.length,0,errors.join('\n'));return status;
  });
  await check('closing wiki brackets produces an immediate clickable label',async()=>{
    await sourceNow('See ');await liveEnd();await page.keyboard.insertText('[[ Further thoughts');assert.equal(await targetLink(0,'Further thoughts').count(),0);
    const started=Date.now();await page.keyboard.insertText(']]');await targetLink(0,'Further thoughts').waitFor();const elapsed=Date.now()-started;
    assert.equal(await targetLink(0,'Further thoughts').textContent(),'Further thoughts');assert.equal(await controller(0,'getSource'),'See [[ Further thoughts]]');
    assert.ok(elapsed<600,'Closed wiki links do not wait for the 650 ms TeX debounce');return {renderMilliseconds:elapsed,sourcePreserved:true};
  });
  await check('link click inserts an adjacent pane and repeated click reuses it',async()=>{
    await sourceNow(firstSource);const before=await snapshotPanes();await targetLink(0,originalTarget).click();await page.waitForFunction(()=>window.AxiomWorkspace.panes.length===3);await ready(1);
    const after=await snapshotPanes();assert.deepEqual(after[0],before[0]);assert.equal(after[1].noteId,'note-outer');assert.equal(after[2].id,before[1].id);assert.equal(after[2].type,'graph');
    await controller(1,'setMode','source');await selectSourceRange(6,13,1);await targetLink(0,originalTarget).click();assert.equal(await page.locator('.workspace-pane').count(),3);assert.equal(await controller(1,'getMode'),'source');assert.equal((await nativeSelection(1)).text,'measure');
    await page.screenshot({path:path.join(output,'01-linked-note-beside-current.png')});return {currentPanePreserved:true,insertedBeforeGraph:true,reusedAdjacentPane:true,adjacentModeAndSelectionPreserved:true};
  });
  await check('right-click label editor keeps the note target independent',async()=>{
    await targetLink(0,originalTarget).click({button:'right'});await dialog(0).waitFor();assert.equal(await dialog(0).locator('[data-link-target]').inputValue(),originalTarget);assert.equal(await dialog(0).locator('[data-link-label]').inputValue(),label);
    await dialog(0).locator('[data-link-label]').fill('outer measure');await dialog(0).locator('[data-link-save]').click();await id(0,'note-title').focus();
    assert.equal(await targetLink(0,originalTarget).textContent(),'outer measure');assert.ok((await controller(0,'getSource')).includes('[[Outer measure and its properties|outer measure]]'));
    const note=await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.find(n=>n.id==='note-outer'));assert.equal(note.title,originalTarget);
    await targetLink(0,originalTarget).click();assert.equal(await controller(1,'getNoteId'),'note-outer');return {display:'outer measure',target:originalTarget,targetNoteUnchanged:true};
  });
  await check('renaming a linked target preserves aliases and graph destination',async()=>{
    await id(1,'note-title').fill(renamedTarget);await pane(1).locator('.pane-type-select').focus();await targetLink(0,renamedTarget).waitFor();
    assert.equal(await targetLink(0,renamedTarget).textContent(),'outer measure');assert.ok((await controller(0,'getSource')).includes('[['+renamedTarget+'|outer measure]]'));
    const graph=await page.evaluate(async()=>{const {graphFromNotes}=await import('/core.mjs');return graphFromNotes(window.AxiomWorkspace.store.current.notes);});assert.ok(graph.edges.some(e=>e.source==='note-main'&&e.target==='note-outer'));
    await targetLink(0,renamedTarget).click();assert.equal(await controller(1,'getNoteId'),'note-outer');return {aliasPreserved:true,targetRenamed:true,graphPointsToNoteId:true};
  });
  await check('Ctrl K wraps selected prose with a chosen target and label',async()=>{
    await sourceNow('Use the outer measure properties here.');await selectLiveRange(8,32);assert.equal(await selectionText(),'outer measure properties');await page.keyboard.press('Control+k');await dialog(0).waitFor();
    assert.equal(await dialog(0).locator('[data-link-label]').inputValue(),'outer measure properties');await dialog(0).locator('[data-link-target]').fill(renamedTarget);await dialog(0).locator('[data-link-save]').click();await id(0,'note-title').focus();
    const expected='Use the [['+renamedTarget+'|outer measure properties]] here.';assert.equal(await controller(0,'getSource'),expected);assert.equal(await targetLink(0,renamedTarget).textContent(),'outer measure properties');
    return {selectedTextPreservedAsLabel:true,target:renamedTarget};
  });
  await check('keyboard link editor and cancellation preserve exact source',async()=>{
    const before=await controller(0,'getSource');await targetLink(0,renamedTarget).focus();await page.keyboard.press('Alt+Enter');await dialog(0).waitFor();
    assert.equal(await dialog(0).locator('[data-link-target]').inputValue(),renamedTarget);await dialog(0).locator('[data-link-label]').fill('cancel this');await page.keyboard.press('Escape');assert.equal(await controller(0,'getSource'),before);return {altEnterEdit:true,cancelPreservedSource:true};
  });
  await check('link editor refuses a stale note snapshot',async()=>{
    await id(0,'note-title').focus();await targetLink(0,renamedTarget).click({button:'right'});await dialog(0).waitFor();await dialog(0).locator('[data-link-label]').fill('stale label');
    const newer=(await controller(0,'getSource'))+' A newer external edit.';await controller(0,'setSource',newer);await dialog(0).locator('[data-link-save]').click();assert.match(await dialog(0).locator('.lw-error').textContent(),/note changed/i);assert.equal(await controller(0,'getSource'),newer);await page.keyboard.press('Escape');return {newerSourceKept:true};
  });
  await check('missing wiki target creates a new adjacent note without replacing current',async()=>{
    await sourceNow('Create [[Missing destination|new result]].');const before=await snapshotPanes();await targetLink(0,'Missing destination').click();await id(1,'new-modal').waitFor();assert.equal(await id(1,'new-title').inputValue(),'Missing destination');assert.deepEqual((await snapshotPanes())[0],before[0]);
    await id(1,'create-note').click();assert.equal(await id(1,'note-title').inputValue(),'Missing destination');assert.equal(await controller(1,'getSource'),'');assert.notEqual(await controller(1,'getNoteId'),'note-main');assert.equal(await controller(2,'getNoteId'),'note-outer');return {currentKept:true,newPaneAtIndex:1,newNoteCreated:true};
  });
  await check('six-pane limit never overwrites an existing pane',async()=>{
    while(await page.locator('.workspace-pane').count()<6){await page.locator('#layout-button').click();await page.locator('#add-graph-pane').click();}
    await sourceNow('Open [[Third destination]].');const before=await snapshotPanes();await targetLink(0,'Third destination').click();assert.deepEqual(await snapshotPanes(),before);assert.match(await page.locator('#workspace-toast').textContent(),/Six panes.*Close a pane/);return {paneCount:6,everyPanePreserved:true};
  });
  await check('closed proof renders clickable note labels with exact source',async()=>{
    await cleanToFirstAndGraph();const source=String.raw`\begin{proof}
Use [[Further thoughts|this argument]] to finish the proof.
\end{proof}`;await sourceNow(source);await ready();
    const overlay=id(0,'live-editor').locator('.math-widget [data-wiki-link]');await overlay.waitFor({timeout:90000});assert.equal(await overlay.getAttribute('data-wiki-target'),'Further thoughts');
    const bounds=await overlay.boundingBox();assert.ok(bounds.width>20&&bounds.height>5);assert.equal(await controller(0,'getSource'),source);await overlay.click();assert.equal(await controller(1,'getNoteId'),'note-second');assert.equal(await controller(0,'getSource'),source);
    await page.screenshot({path:path.join(output,'02-rendered-proof-link.png')});return {actualPDFLaTeXFragment:true,clickableAnnotation:true,bounds};
  });
  await cleanToFirstAndGraph();
  for(const mode of ['live','source']){
    const cases=[
      ['inline','$word$',1,5],['display','\n\n$$\nword\n$$\n\n',5,9],['frac',String.raw`\frac{word}{}`,6,10],
      ...[['proof','proof'],['equation','equation'],['align-star','align*'],['align','align'],['definition','definition'],['theorem','theorem'],['lemma','lemma']].map(([button,env])=>[button,'\\begin{'+env+'}\nword\n\\end{'+env+'}\n',env.length+9,env.length+13])
    ];
    await check(mode+' simple shortcuts wrap the selected word in exact delimiters',async()=>{
      const details=[];
      for(const [name,inserted,start,end] of cases){const source='Before word after.';await sourceNow(source,0,mode);if(mode==='live')await selectLiveRange(7,11);else await selectSourceRange(7,11);
        await shortcut(0,name).click();assert.equal(await controller(0,'getSource'),'Before '+inserted+' after.',name+' source');
        if(mode==='live')assert.equal(await selectionText(),'word',name+' selected contents');else assert.deepEqual(await nativeSelection(),{start:7+start,end:7+end,text:'word'},name+' selected contents');details.push(name);
      }return {wrappedShortcuts:details};
    });
    await check(mode+' empty inline and fraction shortcuts have no placeholders',async()=>{
      for(const [name,expected,position] of [['inline','$$',1],['frac',String.raw`\frac{}{}`,6]]){await sourceNow('',0,mode);if(mode==='live')await selectLiveRange(0,0);else await selectSourceRange(0,0);await shortcut(0,name).click();assert.equal(await controller(0,'getSource'),expected);await page.keyboard.insertText('q');assert.equal(await controller(0,'getSource'),name==='inline'?'$q$':String.raw`\frac{q}{}`);}
      return {emptyInline:true,emptyNumeratorAndDenominator:true,caretInsideArgument:true};
    });
    await check(mode+' matrix and cases insert their own templates',async()=>{
      const templates={matrix:String.raw`$$\begin{pmatrix}a&b\\c&d\end{pmatrix}$$`,cases:String.raw`$$\begin{cases}a & x>0\\ b & x\le0\end{cases}$$`};
      for(const [name,text] of Object.entries(templates)){await sourceNow('Before word after.',0,mode);if(mode==='live')await selectLiveRange(7,11);else await selectSourceRange(7,11);await shortcut(0,name).click();assert.equal(await controller(0,'getSource'),'Before '+text+' after.');assert.ok(!(await controller(0,'getSource')).includes('word'));}
      return {complexTemplatesPreserved:true,selectionNotInjectedIntoTemplates:true};
    });
  }
  await check('Image shortcut keeps its separate workflow and leaves selected text intact',async()=>{
    const source='Before word after.';await sourceNow(source);await selectLiveRange(7,11);const chooserReady=page.waitForEvent('filechooser');await id(0,'insert-image').click();const chooser=await chooserReady;await chooser.setFiles([]);
    const imageDialog=pane(0).locator('.image-workflow-dialog');await imageDialog.waitFor();assert.equal(await controller(0,'getSource'),source);await imageDialog.locator('[data-iw="cancel"]').click();assert.equal(await controller(0,'getSource'),source);return {separateImageDialog:true,sourceUnchangedOnCancel:true};
  });
  await check('keyboard-focused link shortcut retains selected prose as display text',async()=>{
    const source='Before word after.';await sourceNow(source);await selectLiveRange(7,11);await shortcut(0,'link').focus();await page.keyboard.press('Enter');await dialog(0).waitFor();assert.equal(await dialog(0).locator('[data-link-label]').inputValue(),'word');await dialog(0).locator('[data-link-target]').fill('Further thoughts');await dialog(0).locator('[data-link-save]').click();assert.equal(await controller(0,'getSource'),'Before [[Further thoughts|word]] after.');return {keyboardLinkInsertion:true,selectedPhraseRetained:true};
  });
  await check('keyboard-focused toolbar wraps the remembered Live selection',async()=>{
    await sourceNow('Before word after.');await selectLiveRange(7,11);await shortcut(0,'proof').focus();await page.keyboard.press('Enter');assert.equal(await controller(0,'getSource'),'Before \\begin{proof}\nword\n\\end{proof}\n after.');assert.equal(await selectionText(),'word');return {keyboardActivation:true,selectionPreservedAcrossFocus:true};
  });
  await check('shortcuts retain multiline Unicode selections and undo redo',async()=>{
    const source='Prefix café\nnaïve suffix.';await sourceNow(source);await selectLiveRange(7,17);await shortcut(0,'proof').click();const wrapped='Prefix \\begin{proof}\ncafé\nnaïve\n\\end{proof}\n suffix.';assert.equal(await controller(0,'getSource'),wrapped);
    await page.keyboard.press('Control+z');assert.equal(await controller(0,'getSource'),source);await page.keyboard.press('Control+Shift+z');assert.equal(await controller(0,'getSource'),wrapped);return {multilineAndUnicodePreserved:true,undoRedoExact:true};
  });
  await check('copy and cut across a rendered label retain wiki source and undo',async()=>{
    const source='Alpha [[Further thoughts|short label]] omega.';await sourceNow(source);await selectLiveRange(0,source.length);const copied=await copyLive();assert.deepEqual(copied,{text:source,prevented:true});
    const cut=await copyLive(0,true);assert.deepEqual(cut,{text:source,prevented:true});assert.equal(await controller(0,'getSource'),'');await page.keyboard.press('Control+z');assert.equal(await controller(0,'getSource'),source);await id(0,'note-title').focus();assert.equal(await targetLink(0,'Further thoughts').textContent(),'short label');return {clipboardEventUsed:true,rawWikiSyntaxCopied:true,cutUndoRestoredSource:true};
  });
  await check('partial rendered-label selection copies the entire link atom',async()=>{
    const source='Alpha [[Further thoughts|short label]] omega.';await sourceNow(source);await targetLink(0,'Further thoughts').evaluate(anchor=>{const element=anchor.closest('[data-id="live-editor"]');element.focus();const range=document.createRange();range.setStart(anchor.firstChild,2);range.setEnd(anchor.firstChild,5);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
    assert.deepEqual(await copyLive(),{text:'[[Further thoughts|short label]]',prevented:true});assert.equal(await controller(0,'getSource'),source);return {partialLabelExpandsToSourceAtom:true};
  });
  await check('wrapping a selection containing a link preserves its target and alias',async()=>{
    const source='Alpha [[Further thoughts|short label]] omega.';await sourceNow(source);await selectLiveRange(0,source.length);await shortcut(0,'proof').click();assert.equal(await controller(0,'getSource'),'\\begin{proof}\n'+source+'\n\\end{proof}\n');await id(0,'note-title').focus();await ready();await id(0,'live-editor').locator('.math-widget [data-wiki-link]').waitFor({timeout:90000});return {selectionContainingLinkWrapped:true,proofLinkStillClickable:true};
  });
  await check('links in code math and comments remain source and not graph destinations',async()=>{
    const source=String.raw`Visible [[Further thoughts]].
% [[Comment target]]
\verb|[[Code target]]|
$[[x]]$`;
    await sourceNow(source);assert.equal(await id(0,'live-editor').locator('[data-wiki-link]').count(),1);assert.equal(await targetLink(0,'Further thoughts').textContent(),'Further thoughts');
    const links=await page.evaluate(async source=>(await import('/core.mjs')).extractLinks(source),source);assert.deepEqual(links,[{target:'Further thoughts',alias:'Further thoughts'}]);return {onlyProseLinksInteractive:true};
  });
  await check('vault persistence and reload retain aliases and independent pane layout',async()=>{
    const source='Use [['+renamedTarget+'|outer measure]].';await sourceNow(source);await targetLink(0,renamedTarget).click();await ready(1);assert.equal(await page.evaluate(()=>window.AxiomWorkspace.flush()),true);const before=await snapshotPanes();
    assert.equal(JSON.parse(state.vaults.personal.raw).notes.find(n=>n.id==='note-main').source,source);await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length===3);await ready(0);await ready(1);const after=await snapshotPanes();
    assert.deepEqual(after.map(({id,...p})=>p),before.map(({id,...p})=>p));assert.equal(await targetLink(0,renamedTarget).textContent(),'outer measure');return {aliasPersisted:true,paneOrderAndSourcesRestored:true};
  });
  await check('no runtime exceptions missing assets or external OCR requests',async()=>{
    assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(requests,[]);assert.deepEqual(state.ocrCalls,[]);assert.deepEqual(state.rejectedWrites,[]);await page.screenshot({path:path.join(output,'03-final-linked-workspace.png')});return {pageErrors:0,consoleErrors:0,missingAssets:0,externalRequests:0,ocrCalls:0};
  });
}catch(error){process.exitCode=1;}
finally{
  await fsp.writeFile(path.join(output,'runtime-results.json'),JSON.stringify({browser:await browser.version(),platform:process.platform,execution:'Chromium browser, actual bundled offline PDFLaTeX; filesystem-backed Native and OCR stubs. Clipboard content verified through DOM ClipboardEvent/DataTransfer. No Windows/Electron or real OCR network execution.',viewport:{width:1280,height:900},checks,errors,consoleErrors,requests,servedAssetSHA256:servedHashes,exports:state.exports,ocrCalls:state.ocrCalls,rejectedWrites:state.rejectedWrites},null,2)+'\n');
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
