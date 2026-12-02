import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Meaningful v1.3 PDF editing UI integration checks in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v13-pdf-editing'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:''}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`First repeated word introduces the topic.

Second repeated word appears here.

The link is [[Outer measure and its properties|(Lebesgue) Outer Measure]].

\section{A clear heading}
An inline formula $E=mc^2$ describes energy.

\begin{proof}
A careful argument inside a proof uses the previous result.
\end{proof}

\newcommand{\stateword}{conservation}
A macro says \stateword{} in this sentence.`;
const state={current:'personal',serial:1,exports:[],writes:[],rejectedWrites:[],rejectSaves:false,failedWrites:0,ocrCalls:[],ocrConfigured:false,ocrResult:{ok:true,format:'latex',latex:String.raw`\[E=mc^2\]`},vaults:{
  personal:{id:'personal',name:'Personal vault',raw:rawVault([note('note-main','PDF editing study',firstSource),note('note-second','Further thoughts','Independent second note with $p=mv$.'),note('note-outer','Outer measure and its properties','Outer measure is monotone and countably subadditive.'),note('note-third','Third destination','Another independent note.')]),token:'personal:1'},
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
const context=await browser.newContext({viewport:{width:1500,height:1050},deviceScaleFactor:1,acceptDownloads:true});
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
const sourceOccurrence=(word,occurrence=0,source=firstSource)=>{let at=-1;for(let n=0;n<=occurrence;n++){at=source.indexOf(word,at+1);assert.notEqual(at,-1,'Fixture source contains '+word);}return {start:at,end:at+word.length,text:word};};
async function snapshotPanes(){return page.evaluate(()=>window.AxiomWorkspace.panes.map(p=>({id:p.state.id,type:p.state.type,noteId:p.controller?.getNoteId?.(),source:p.controller?.getSource?.(),mode:p.controller?.getMode?.()})));}
async function others(){return (await snapshotPanes()).slice(1);}
async function liveSelection(index=0){return id(index,'live-editor').evaluate(element=>{
  const selection=getSelection();if(!selection.rangeCount||!element.contains(selection.anchorNode))return null;const range=selection.getRangeAt(0);
  const serialize=root=>{let result='';for(const node of root.childNodes){if(node.nodeType===3)result+=node.data;else if(node.nodeType===1){if(node.hasAttribute('data-tex'))result+=node.dataset.tex;else if(node.hasAttribute('data-wiki-source'))result+=node.dataset.wikiSource;else if(node.tagName==='BR')result+='\n';else{if((node.tagName==='DIV'||node.tagName==='P')&&result&&!result.endsWith('\n'))result+='\n';result+=serialize(node);}}}return result;};
  const offset=(node,at)=>{const before=document.createRange();before.selectNodeContents(element);before.setEnd(node,at);return serialize(before.cloneContents()).length;};
  return {start:offset(range.startContainer,range.startOffset),end:offset(range.endContainer,range.endOffset),text:selection.toString()};
});}
async function pdfReady(index=0){await ready(index);await id(index,'pdf-preview').locator('.pdf-text-layer > span').first().waitFor({timeout:90000});
  await page.waitForFunction(index=>{const pane=window.AxiomWorkspace.panes[index],preview=pane.body.querySelector('[data-id="pdf-preview"] .pdf-page');if(!preview)return false;const width=(pane.body.querySelector('[data-id="editor-scroll"]').clientWidth-34)*pane.state.zoom;return Math.abs(parseFloat(preview.style.width)-Math.max(220,width))<2;},index,{timeout:20000});
  // Mode changes trigger the existing 160 ms ResizeObserver repaint. Wait for
  // the visible page node to settle before attributing clicks to its text layer.
  await page.evaluate(index=>{delete window['__pdfStable'+index];},index);
  await page.waitForFunction(index=>{const pane=window.AxiomWorkspace.panes[index],node=pane.body.querySelector('[data-id="pdf-preview"] .pdf-page');const key='__pdfStable'+index,last=window[key];if(!last||last.node!==node){window[key]={node,at:performance.now()};return false;}return performance.now()-last.at>260;},index,{timeout:20000});
}
async function openPDF(index=0){await id(index,'pdf-preview').locator('.pdf-page').evaluateAll(nodes=>nodes.forEach(node=>node.dataset.qaPrevious='1'));await controller(index,'setMode','pdf');await id(index,'pdf-preview').locator('.pdf-page:not([data-qa-previous]) .pdf-text-layer > span').first().waitFor({timeout:90000});await pdfReady(index);}
async function pdfWordRect(word,occurrence=0,index=0){
  return id(index,'pdf-preview').evaluate((preview,{word,occurrence})=>{
    let count=0;
    for(const span of preview.querySelectorAll('.pdf-text-layer>span')){
      const node=span.firstChild;if(!node||node.nodeType!==Node.TEXT_NODE)continue;
      let at=-1;while((at=node.data.indexOf(word,at+1))>=0){if(count++!==occurrence)continue;span.scrollIntoView({block:'nearest',inline:'nearest'});const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+word.length);const rect=range.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,text:range.toString()};}
    }throw Error('PDF text does not contain occurrence '+occurrence+' of '+word+'; available='+preview.textContent);
  },{word,occurrence});
}
async function clickPDFWord(word,occurrence=0,index=0,double=true){const rect=await pdfWordRect(word,occurrence,index);assert.ok(rect.width>0&&rect.height>0);await page.mouse[double?'dblclick':'click'](rect.x+rect.width*.5,rect.y+rect.height*.5);return rect;}
async function dragPDFWord(word,occurrence=0,index=0){const rect=await pdfWordRect(word,occurrence,index);await page.mouse.move(rect.x+.4,rect.y+rect.height*.55);await page.mouse.down();await page.mouse.move(rect.x+rect.width-.4,rect.y+rect.height*.55,{steps:8});await page.mouse.up();return page.evaluate(()=>getSelection().toString());}
async function assertJump(word,expected,occurrence=0){const count=await page.locator('.workspace-pane').count(),peers=await others();await clickPDFWord(word,occurrence);assert.equal(await controller(0,'getMode'),'live');assert.equal(await controller(0,'getNoteId'),'note-main');assert.deepEqual(await liveSelection(),expected);assert.equal(await page.locator('.workspace-pane').count(),count);assert.deepEqual(await others(),peers);}
async function restoreMainSource(source=firstSource){await controller(0,'setMode','source');await id(0,'source-editor').fill(source);await ready();await openPDF();}
async function stashPDFTarget(word='repeated',occurrence=1){return id(0,'pdf-preview').evaluate((preview,{word,occurrence})=>{
  let count=0;for(const span of preview.querySelectorAll('.pdf-text-layer>span')){let at=-1;const value=span.textContent;while((at=value.indexOf(word,at+1))>=0){if(count++!==occurrence)continue;const rect=span.getBoundingClientRect();window.__oldPDFTarget={span,x:rect.x+rect.width*.5,y:rect.y+rect.height*.5};return true;}}return false;
},{word,occurrence});}
async function dispatchOldPDFEvent(){return page.evaluate(()=>{const old=window.__oldPDFTarget;old.span.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:old.x,clientY:old.y}));return old.span.isConnected;});}

try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.AxiomWorkspace?.panes.length===2);await ready();
  await pane(1).locator('.pane-type-select').selectOption('note');await pane(1).locator('.pane-note-select').selectOption('note-second');await ready(1);await page.locator('#restore-graph').click();await openPDF();
  await check('PDF has real selectable text and single click or drag preserves PDF mode',async()=>{
    const before=await snapshotPanes();await clickPDFWord('repeated',1,0,false);assert.equal(await controller(0,'getMode'),'pdf');assert.equal(await dragPDFWord('repeated',1),'repeated');assert.deepEqual(await snapshotPanes(),before);
    await page.screenshot({path:path.join(output,'01-native-pdf-text-selection.png')});return {nativeMouseSelection:'repeated',paneCount:3,singleClickDidNotNavigate:true};
  });
  await check('double-click the second repeated word selects the exact second source occurrence',async()=>{
    await assertJump('repeated',sourceOccurrence('repeated',1),1);await page.screenshot({path:path.join(output,'02-pdf-jump-selects-source.png')});return {exactRange:sourceOccurrence('repeated',1),otherPanesPreserved:true};
  });
  await check('typing after PDF jump replaces only that source range and Undo restores it',async()=>{
    const expected=sourceOccurrence('repeated',1),peers=await others();await page.keyboard.insertText('revised');assert.equal(await controller(0,'getSource'),firstSource.slice(0,expected.start)+'revised'+firstSource.slice(expected.end));assert.deepEqual(await others(),peers);await page.keyboard.press('Control+z');assert.equal(await controller(0,'getSource'),firstSource);await ready();return {onlySelectedRangeEdited:true,undoExact:true};
  });
  await check('PDF alias double-click selects wiki syntax in the same pane',async()=>{
    await openPDF();const text='[[Outer measure and its properties|(Lebesgue) Outer Measure]]';await assertJump('Lebesgue',sourceOccurrence(text));assert.match(await id(0,'toast').textContent(),/LaTeX link/);return {selectedWholeLink:true,noTargetPaneSpawned:true};
  });
  await check('heading and proof prose map to exact text inside their LaTeX syntax',async()=>{
    await openPDF();await assertJump('heading',sourceOccurrence('heading'));await openPDF();await assertJump('inside',sourceOccurrence('inside'));return {headingTextExact:true,proofBodyTextExact:true};
  });
  await check('inline formula output selects its corresponding LaTeX expression',async()=>{
    await openPDF();await assertJump('mc',sourceOccurrence('$E=mc^2$'));assert.match(await id(0,'toast').textContent(),/LaTeX expression/);return {selected:'$E=mc^2$'};
  });
  await check('macro expansion selects its invocation instead of its definition',async()=>{
    await openPDF();await assertJump('conservation',sourceOccurrence(String.raw`\stateword{}`));return {selected:String.raw`\stateword{}`,definitionPreserved:true};
  });
  await check('dragging a phrase then double-clicking a word redirects to the clicked word',async()=>{
    await openPDF();const a=await pdfWordRect('Second'),b=await pdfWordRect('appears');await page.mouse.move(a.x+.4,a.y+a.height*.55);await page.mouse.down();await page.mouse.move(b.x+b.width-.4,b.y+b.height*.55,{steps:12});await page.mouse.up();const selected=await page.evaluate(()=>getSelection().toString());assert.equal(selected,'Second repeated word appears');assert.equal(await controller(0,'getMode'),'pdf');await assertJump('repeated',sourceOccurrence('repeated',1),1);return {phraseSelection:selected,clickedWordSourceSelected:true};
  });
  await check('PDF zoom 100 to 150 percent and reset preserve selection and source mapping',async()=>{
    const widths=[];for(const zoom of [100,150,100]){await openPDF();const current=Number((await pane(0).locator('.zoom-reset').textContent()).replace('%',''));if(zoom===100)await pane(0).locator('.zoom-reset').click();else for(let n=current;n<zoom;n+=10)await pane(0).getByRole('button',{name:'Zoom this pane in',exact:true}).click();await pdfReady();assert.equal(await pane(0).locator('.zoom-reset').textContent(),zoom+'%');const width=await id(0,'pdf-preview').locator('.pdf-page').first().evaluate(el=>parseFloat(el.style.width));widths.push(width);assert.equal(await dragPDFWord('repeated',1),'repeated');await assertJump('repeated',sourceOccurrence('repeated',1),1);}
    assert.ok(Math.abs(widths[1]/widths[0]-1.5)<.01);assert.ok(Math.abs(widths[2]-widths[0])<1);return {zooms:[100,150,100],pageWidths:widths};
  });
  await check('horizontal pane resize realigns selectable PDF text and navigation',async()=>{
    await openPDF();const divider=page.locator('.pane-divider').first(),before=await id(0,'pdf-preview').locator('.pdf-page').first().boundingBox(),box=await divider.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+90,box.y+box.height/2,{steps:9});await page.mouse.up();await pdfReady();const after=await id(0,'pdf-preview').locator('.pdf-page').first().boundingBox();assert.ok(after.width>before.width+45);assert.equal(await dragPDFWord('repeated',1),'repeated');await assertJump('repeated',sourceOccurrence('repeated',1),1);return {pageWidths:[before.width,after.width],mappingAfterResize:true};
  });
  await check('generated document title and blank paper never jump to unrelated note text',async()=>{
    await openPDF();const before=await snapshotPanes();await clickPDFWord('PDF');assert.equal(await controller(0,'getMode'),'pdf');assert.match(await id(0,'toast').textContent(),/no reliable source/);const paper=await id(0,'pdf-preview').locator('.pdf-page').first().boundingBox();await page.mouse.dblclick(paper.x+8,paper.y+45);assert.deepEqual(await snapshotPanes(),before);return {generatedTitleRejected:true,blankPaperIgnored:true};
  });
  await check('a pending stale PDF rejects edits and cannot replace a newer compilation',async()=>{
    await page.evaluate(async()=>{const {Typesetter}=await import('/typesetter.mjs');window.__documentBeforeTest=Typesetter.prototype.document;window.__holdPending=true;Typesetter.prototype.document=async function(source,options){const result=await window.__documentBeforeTest.call(this,source,options);if(window.__holdPending&&source.plain?.includes('Pending generation marker.')){window.__holdPending=false;await new Promise(resolve=>window.__releasePending=resolve);}return result;};});
    const peers=await others();await controller(0,'setSource',firstSource+'\n\nPending generation marker.');await page.waitForFunction(()=>typeof window.__releasePending==='function',null,{timeout:90000});await clickPDFWord('repeated',1);assert.equal(await controller(0,'getMode'),'pdf');assert.match(await id(0,'toast').textContent(),/earlier edit/);assert.ok((await controller(0,'getSource')).endsWith('Pending generation marker.'));
    const newest=firstSource+'\n\nNewest finished revision.';await controller(0,'setSource',newest);await page.evaluate(()=>window.__releasePending());await page.waitForFunction(()=>window.AxiomWorkspace.panes[0].body.querySelector('[data-id="pdf-preview"]').textContent.includes('Newest finished revision.'),null,{timeout:90000});await pdfReady();assert.ok((await id(0,'pdf-preview').textContent()).includes('Newest finished revision.'));assert.equal(await controller(0,'getSource'),newest);assert.deepEqual(await others(),peers);await page.evaluate(async()=>{(await import('/typesetter.mjs')).Typesetter.prototype.document=window.__documentBeforeTest;delete window.__releasePending;});await restoreMainSource();return {staleClickRejected:true,obsoleteCompileDiscarded:true,newestPDFDisplayed:true};
  });
  await check('an edit in another pane makes the old PDF unsafe to navigate',async()=>{
    await pane(1).locator('.pane-note-select').selectOption('note-main');await controller(1,'setMode','source');await ready(1);await openPDF();const changed=firstSource+'\nAn unfinished edit $';await id(1,'source-editor').fill(changed);await clickPDFWord('repeated',1);assert.equal(await controller(0,'getMode'),'pdf');assert.equal(await controller(0,'getSource'),changed);assert.equal(await controller(1,'getSource'),changed);assert.match(await id(0,'toast').textContent(),/earlier edit/);
    await id(1,'source-editor').fill(firstSource);await ready(0);await ready(1);await pane(1).locator('.pane-note-select').selectOption('note-second');await ready(1);await openPDF();return {sameNoteOtherPaneEditPreserved:true,oldPDFClickRejected:true};
  });
  await check('switching notes cancels callbacks from the detached previous PDF',async()=>{
    assert.equal(await stashPDFTarget(),true);const previousSource=await controller(0,'getSource');await pane(0).locator('.pane-note-select').selectOption('note-second');assert.equal(await dispatchOldPDFEvent(),false);assert.equal(await controller(0,'getNoteId'),'note-second');assert.equal(await controller(0,'getMode'),'pdf');assert.equal(await controller(0,'getSource'),'Independent second note with $p=mv$.');assert.equal(await page.evaluate(()=>window.AxiomWorkspace.store.current.notes.find(n=>n.id==='note-main').source),previousSource);
    await pane(0).locator('.pane-note-select').selectOption('note-main');await ready();await openPDF();return {oldDetachedEventIgnored:true,newNoteUnchanged:true};
  });
  await check('switching vaults cannot send old PDF navigation into the new vault',async()=>{
    await stashPDFTarget();const previous=JSON.parse(state.vaults.personal.raw).notes;await page.locator('#vault-button').click();await page.locator('#vault-list .vault-row').filter({hasText:'Research vault'}).click();await page.waitForFunction(()=>window.AxiomWorkspace.store.info.id==='other');assert.equal(await dispatchOldPDFEvent(),false);assert.equal(await controller(0,'getNoteId'),'note-research');assert.equal(await controller(0,'getSource'),'A different vault. $F=ma$');assert.equal(await controller(0,'getMode'),'live');assert.deepEqual(JSON.parse(state.vaults.personal.raw).notes,previous);await ready();
    await page.locator('#vault-button').click();await page.locator('#vault-list .vault-row').filter({hasText:'Personal vault'}).click();await page.waitForFunction(()=>window.AxiomWorkspace.store.info.id==='personal');await ready();await openPDF();return {oldVaultCallbackIgnored:true,newVaultNotesUnchanged:true,personalNotesPreserved:true};
  });
  await check('PDF export remains the real selectable PDF after navigation editing',async()=>{
    const file=await exportCurrentPDF('exported-selectable-note');const text=pdfText(file);assert.ok(text.includes('Second repeated word appears here.'));assert.ok(text.includes('(Lebesgue) Outer Measure'));assert.ok(!text.includes('AxiomNavInternal'));assert.equal(await controller(0,'getSource'),firstSource);return {exportedPDFBytes:fs.statSync(file).size,textExtractedByPoppler:true};
  });
  await check('PDF navigation finishes without runtime errors missing assets or network calls',async()=>{
    assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(requests,[]);assert.deepEqual(state.ocrCalls,[]);assert.deepEqual(state.rejectedWrites,[]);await page.screenshot({path:path.join(output,'03-final-pdf-editing-workspace.png')});return {pageErrors:0,consoleErrors:0,externalRequests:0,ocrCalls:0};
  });
}catch(error){process.exitCode=1;}
finally{
  await fsp.writeFile(path.join(output,'runtime-results.json'),JSON.stringify({browser:await browser.version(),platform:process.platform,execution:'Full app in Chromium with actual offline PDFLaTeX and PDF.js text layer. Real mouse click, double-click, drag, and keyboard editing. Native vault/export bridge is a filesystem-backed local fixture. One real compiler result deliberately held to test stale generations; detached DOM events probe cancelled callbacks. No Windows/Electron or OCR service execution.',viewport:{width:1500,height:1050},checks,errors,consoleErrors,requests,servedAssetSHA256:servedHashes,exports:state.exports,ocrCalls:state.ocrCalls,rejectedWrites:state.rejectedWrites},null,2)+'\n');
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
