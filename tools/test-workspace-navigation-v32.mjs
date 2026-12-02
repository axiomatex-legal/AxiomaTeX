/** Focused integration regression for the exact user-supplied long note.
 * Production workspace, controllers, embeds, PDFLaTeX and PDF.js are used.
 * Instrumentation observes compiler results and retains vector/text metadata
 * solely to choose click coordinates independently of source cursor maps.
 * AXIOM_WORKSPACE_GEOMETRY_ONLY=1 explicitly suspends TeX and labels the report.
 * AXIOM_WORKSPACE_ASSETS may serve an earlier build read-only; all output stays
 * under AXIOM_WORKSPACE_OUTPUT (normally this project's tests directory).
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';

const project=fileURLToPath(new URL('../',import.meta.url));
const assets=path.resolve(process.env.AXIOM_WORKSPACE_ASSETS||path.join(project,'app/src/main/assets'));
const output=path.resolve(process.env.AXIOM_WORKSPACE_OUTPUT||path.join(project,'tests/v32-workspace-navigation'));
const geometryOnly=process.env.AXIOM_WORKSPACE_GEOMETRY_ONLY==='1';
const source=fs.readFileSync(path.join(project,'tests/fixtures/v32-navigation/outer-measure.tex'),'utf8');
const embedded=fs.readFileSync(path.join(project,'tests/fixtures/v32-navigation/heine-borel.tex'),'utf8');
const preamble=String.raw`\usepackage{relsize}
\newcommand{\eps}{\varepsilon}`;
const embedReference='![[Heine-Borel Theorem and compact sets|Heine-Borel Theorem and compact sets]]{pdf=include}';
const digest=value=>createHash('sha256').update(value).digest('hex');
const at=(text,occurrence=0)=>{let index=-1;for(let i=0;i<=occurrence;i++)index=source.indexOf(text,index+1);assert.ok(index>=0,'Fixture text is present: '+text);return index;};
fs.mkdirSync(output,{recursive:true});
const require=createRequire(import.meta.url),{TexPackageManager}=require('../desktop/tex-packages.cjs');
const manager=new TexPackageManager({root:path.resolve(process.env.AXIOM_RELSIZE_CACHE||'/tmp/axiom-v31-verified-cache-0cE4Xs/packages'),builtInIndexPath:path.join(assets,'tex/tex-index.json'),fetchImpl:()=>{throw Error('Integration fixture uses verified offline packages.');}});
if(!geometryOnly){const packages=await manager.ensurePackages(['relsize']);assert.equal(packages.ok,true,JSON.stringify(packages.errors));}
const vault={schemaVersion:1,activeId:'outer',notes:[
  {id:'outer',title:'Lebesgue Outer Measure',source,preamble,sharedLatexMode:'local'},
  {id:'heine',title:'Heine-Borel Theorem and compact sets',source:embedded,preamble,sharedLatexMode:'local'},
  {id:'short',title:'Short navigation note',source:'A short note keeps its own editable source.',preamble,sharedLatexMode:'local'}
],settings:{fontSize:20,preamble,workspaceMode:'notes',workspace:{orientation:'horizontal',panes:[
  {id:'navigation-live',type:'note',noteId:'outer',mode:'live',size:1.2,zoom:1},
  {id:'navigation-pdf',type:'note',noteId:'outer',mode:'pdf',size:1,zoom:1}
]}}};

const bootstrap=String.raw`
import {Typesetter} from '/typesetter.mjs';
import {AxiomTeXEngine} from '/tex/engine.mjs';
import {LiveEditor} from '/editor.mjs';
const b=window.__workspaceNavigation={editors:new Set(),documents:[],fragments:[],engineRuns:[],phase:'initial'};
const render=LiveEditor.prototype.render;
LiveEditor.prototype.render=function(...args){b.editors.add(this);return render.apply(this,args);};
if(window.__geometryOnly)Typesetter.prototype.load=function(){return new Promise(()=>{});};
else {
 const document=Typesetter.prototype.document;
 Typesetter.prototype.document=async function(...args){const started=performance.now(),result=await document.apply(this,args);b.documents.push({phase:b.phase,status:result.status,pdfBytes:result.pdf?.length||0,sourceLength:(args[0]?.plain||args[0]?.tex||args[0]).length,navigation:!!result.navigation,log:result.log||'',ms:performance.now()-started});return result;};
 const compile=AxiomTeXEngine.prototype.compile;
 AxiomTeXEngine.prototype.compile=async function(...args){const started=performance.now(),result=await compile.apply(this,args);b.engineRuns.push({phase:b.phase,status:result.status,pdfBytes:result.pdf?.length||0,sourceLength:args[0].length,fragment:args[0].includes('AXIOM-FRAGMENT-'),ms:performance.now()-started});return result;};
 const jobs=new WeakMap(),open=Typesetter.prototype.openPDF;
 Typesetter.prototype.openPDF=async function(...args){const job=jobs.get(this),pdf=await open.apply(this,args);if(!job)return pdf;const getPage=pdf.getPage.bind(pdf);pdf.getPage=async number=>{const page=await getPage(number),getText=page.getTextContent.bind(page);page.getTextContent=async(...args)=>{const content=await getText(...args),ctx=window.document.createElement('canvas').getContext('2d');job.pages.push({number,items:content.items.filter(item=>typeof item.str==='string').map(item=>{let family=content.styles[item.fontName]?.fontFamily||'serif';try{const font=page.commonObjs.get(item.fontName);if(font?.loadedName)family='"'+font.loadedName+'"';}catch{}ctx.font=Math.hypot(item.transform[2],item.transform[3])+'px '+family;return {...item,ascent:Number(content.styles[item.fontName]?.ascent)||.8,advances:[...item.str].map(char=>Math.max(.05,ctx.measureText(char).width))};})});return content;};return page;};return pdf;};
 const fragments=Typesetter.prototype.fragmentImages;
 Typesetter.prototype.fragmentImages=async function(tokens,preamble,aux,options={}){const job={pages:[]},started=performance.now();jobs.set(this,job);try{const result=await fragments.call(this,tokens,preamble,aux,{...options,retainVector:true});for(let i=0;i<tokens.length;i++){const cache=result.get(tokens[i].renderKey??tokens[i].source);if(cache)cache.__oracle=job.pages.find(page=>page.number===i+1);}b.fragments.push({phase:b.phase,count:tokens.length,ok:true,ms:performance.now()-started});return result;}catch(error){b.fragments.push({phase:b.phase,count:tokens.length,ok:false,error:error.message,ms:performance.now()-started});throw error;}finally{jobs.delete(this);}};
}
await import('/workspace.mjs');
b.pane=id=>AxiomWorkspace.panes.find(pane=>pane.state.id===id);
b.editor=id=>[...b.editors].find(editor=>editor.el===b.pane(id)?.body.querySelector('[data-id=live-editor]'));
b.geometry=id=>{
 const pane=b.pane(id),viewport=pane.body.querySelector('[data-id=editor-scroll]'),live=pane.body.querySelector('[data-id=live-editor]'),textarea=pane.body.querySelector('[data-id=source-editor]'),mode=pane.controller.getMode(),vp=viewport.getBoundingClientRect(),lr=live.getBoundingClientRect(),sr=textarea.getBoundingClientRect(),selection=pane.controller.getSourceSelection?.(),native=getSelection(),range=native?.rangeCount?native.getRangeAt(0):null,caret=range&&live.contains(range.startContainer)?range.getBoundingClientRect():null;
 const view={top:Math.max(vp.top,0),bottom:Math.min(vp.bottom,innerHeight),left:Math.max(vp.left,0),right:Math.min(vp.right,innerWidth)};
 const overlay=pane.body.querySelector('.editor-gutter-overlay'),contentBottom=mode==='live'?lr.bottom-vp.top+viewport.scrollTop:sr.bottom-vp.top+viewport.scrollTop;
 return {id,mode,noteId:pane.controller.getNoteId(),sourceUnchanged:pane.controller.getSource()===window.__exactSource,serializedUnchanged:b.editor(id)?.serialize()===pane.controller.getSource(),sourceLength:pane.controller.getSource().length,
  outer:{top:viewport.scrollTop,left:viewport.scrollLeft,height:viewport.clientHeight,scrollHeight:viewport.scrollHeight,width:viewport.clientWidth,scrollWidth:viewport.scrollWidth,overflowY:getComputedStyle(viewport).overflowY,rect:{top:vp.top,bottom:vp.bottom,left:vp.left,right:vp.right}},
  source:{top:textarea.scrollTop,left:textarea.scrollLeft,height:textarea.clientHeight,scrollHeight:textarea.scrollHeight,relativeTop:sr.top-vp.top,width:textarea.clientWidth,selectionStart:textarea.selectionStart,selectionEnd:textarea.selectionEnd,hidden:textarea.hidden},
  live:{height:live.clientHeight,relativeTop:lr.top-vp.top,contentBottom,images:live.querySelectorAll('img').length,hidden:live.hidden},blankExtent:Math.max(0,viewport.scrollHeight-Math.max(viewport.clientHeight,contentBottom)),
  overlay:overlay?{parent:overlay.parentElement.className,top:overlay.getBoundingClientRect().top-vp.top,height:overlay.clientHeight,hidden:overlay.hidden}:null,
  selection:selection?{start:selection.start,end:selection.end}:null,caret:caret?{top:caret.top,bottom:caret.bottom,left:caret.left,right:caret.right,height:caret.height}:null,
  caretVisible:!!caret&&caret.height>0&&caret.bottom>=view.top&&caret.top<=view.bottom&&caret.left>=view.left-1&&caret.right<=view.right+1,
  caretEditable:!!range&&live.contains(range.startContainer)&&(range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement)?.isContentEditable===true,
  focused:document.activeElement===live?'live':document.activeElement===textarea?'source':document.activeElement?.getAttribute('data-id')||document.activeElement?.className,
  embedReferences:(pane.controller.getSource().match(/!\[\[/g)||[]).length,
  findOpen:!pane.body.querySelector('.editor-find-panel')?.hidden,commandsOpen:!!pane.body.querySelector('[data-id=commands-panel]')?.open,
  ...(mode==='pdf'?{pdfBytes:pane.controller.getPDF()?.length||0,pdfUnchanged:!b.originalPeerPDF||pane.controller.getPDF()?.length===b.originalPeerPDF.length&&pane.controller.getPDF().every((byte,index)=>byte===b.originalPeerPDF[index])}:{} )};
};
b.targetPoint=({id,sourceAt,printed,character=0,printedOccurrence=0,expected,scroll=true})=>{
 const editor=b.editor(id),token=editor.analyzeSource().tokens.find(token=>token.start<=sourceAt&&sourceAt<token.end),cache=editor.cachedFragment(token);
 if(!cache?.__oracle||!cache.vector)throw Error('No actual rendered PDF oracle at source '+sourceAt);
 const matches=[];for(const item of cache.__oracle.items)for(let at=item.str.indexOf(printed);at>=0;at=item.str.indexOf(printed,at+1))matches.push({item,at});
 const found=matches[printedOccurrence];if(!found)throw Error('Printed phrase missing: '+printed+' in '+cache.__oracle.items.map(item=>item.str).join('|'));
 const {item}=found,index=found.at+character,advance=item.advances.slice(0,index).reduce((a,b)=>a+b,0),total=item.advances.reduce((a,b)=>a+b,0),vector=cache.vector,height=Math.abs(item.height)||Math.hypot(item.transform[2],item.transform[3]);
 const normalized={x:(item.transform[4]+item.width*(advance+item.advances[index]*.2)/total-vector.crop.x)/vector.crop.width,y:(vector.pageHeightPt-item.transform[5]-height*item.ascent+height*.45-vector.crop.y)/vector.crop.height};
 const widget=[...editor.el.querySelectorAll('.math-widget')].find(element=>editor.fragmentViews.get(element)?.token.start===token.start),image=widget?.querySelector('img');if(!image)throw Error('Target source is currently revealed, without a rendered widget.');
 let box=image.getBoundingClientRect();const viewport=editor.el.closest('.editor-scroll'),vp=viewport.getBoundingClientRect();
 // Test setup scrolls the rendered glyph into view. Nothing resets or clamps
 // scrolling after the user's click or after a mode/layout transition.
 if(scroll)viewport.scrollTop+=box.top+normalized.y*box.height-(vp.top+vp.height*.42);box=image.getBoundingClientRect();
 const x=box.left+normalized.x*box.width,y=box.top+normalized.y*box.height,hit=document.elementFromPoint(x,y),scaleX=vp.width/(viewport.offsetWidth||vp.width)||1,scaleY=vp.height/(viewport.offsetHeight||vp.height)||1;
 const clientBox={left:Math.max(0,vp.left+viewport.clientLeft*scaleX),right:Math.min(innerWidth,vp.left+(viewport.clientLeft+viewport.clientWidth)*scaleX),top:Math.max(0,vp.top+viewport.clientTop*scaleY),bottom:Math.min(innerHeight,vp.top+(viewport.clientTop+viewport.clientHeight)*scaleY)};
 return {x,y,clientBox,insideVisibleClientBox:x>=clientBox.left&&x<=clientBox.right&&y>=clientBox.top&&y<=clientBox.bottom,expected:expected??sourceAt+character,tokenStart:token.start,tokenEnd:token.end,rawRun:item.str,normalized,hitRenderedWidget:hit?.closest?.('.math-widget')===widget,hitDescription:hit?{tag:hit.tagName,className:hit.className,pane:hit.closest('.workspace-pane')?.dataset.paneId}:null,mapDisabled:!editor.fragmentViews.get(widget)?.cached?.cursorMap,before:b.geometry(id)};
};
window.__workspaceReady=true;
`;
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.otf':'font/otf','.png':'image/png'};
const assetsRead={};
const server=http.createServer(async(req,res)=>{try{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/__packages'){let raw='';for await(const chunk of req)raw+=chunk;const result=await manager.ensurePackages(JSON.parse(raw).names);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));return;}
 if(pathname==='/workspace-navigation-start.mjs'){res.setHeader('Content-Type','text/javascript');res.end(bootstrap);return;}
 const filename=path.resolve(assets,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)));
 if(!filename.startsWith(assets+path.sep)||!fs.existsSync(filename)){res.writeHead(404).end();return;}
 res.setHeader('Content-Type',mime[path.extname(filename)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');
 if(['editor.mjs','fragment-cursor.mjs','embed-live.mjs','editor-gutters.mjs','editor-gutters.css','style.css','workspace.mjs','app.mjs','typesetter.mjs'].includes(path.basename(filename)))assetsRead[path.basename(filename)]=digest(fs.readFileSync(filename));
 if(filename.endsWith('/index.html'))res.end(fs.readFileSync(filename,'utf8').replace('src="workspace.mjs"','src="workspace-navigation-start.mjs"'));
 else fs.createReadStream(filename).pipe(res);
}catch(error){res.writeHead(500).end(error.stack);}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,{chromium}=loadPlaywright();
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1500,height:1040}}),page=await context.newPage();
const errors=[],external=[],checks=[],report={assets,geometryOnly,harnessSHA256:digest(fs.readFileSync(fileURLToPath(import.meta.url))),scope:geometryOnly?'No-TeX geometry pretest with production workspace/controller; PDF compilation and rendered clicks are not tested.':'Actual production workspace/controller, exact supplied notes, nested embedded theorem, local PDFLaTeX/PDF.js, two independent panes, observed source selection and scroll geometry.',fixtures:{outer:{length:source.length,sha256:digest(source)},embedded:{length:embedded.length,sha256:digest(embedded)}},checks,errors,external,assetsRead};
page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.stack||String(error)));
await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin)||/^(?:blob|data):/.test(url))return route.continue();external.push(url);return route.abort();});
await context.addInitScript(({vault,source,geometryOnly})=>{
 window.__exactSource=source;window.__geometryOnly=geometryOnly;localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));
 const info={id:'workspace-navigation-fixture',token:'workspace-navigation-fixture:1',name:'Navigation regression fixture',path:'',legacy:true};
 window.Native={vaultInfo:()=>({...info}),readVault:()=>localStorage.getItem('axiom-vault-v1'),saveVault:(raw,token)=>{if(token!==info.token)return false;localStorage.setItem('axiom-vault-v1',raw);return true;},listVaults:async()=>({current:info,recent:[]}),listFonts:async()=>({ok:true,fonts:[]}),ensurePackages:async names=>(await fetch('/__packages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({names})})).json(),onImport(){},onExport(){}};
},{vault,source,geometryOnly});
const liveId='navigation-live',pdfId='navigation-pdf';
const pane=id=>page.locator('.workspace-pane[data-pane-id="'+id+'"]');
const state=id=>page.evaluate(id=>__workspaceNavigation.geometry(id),id);
const frames=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
const save=()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
const phase=async name=>{await page.evaluate(name=>__workspaceNavigation.phase=name,name);fs.writeFileSync(path.join(output,'progress.json'),JSON.stringify({phase:name,checks:checks.length,errors},null,2));console.log('PHASE '+name);};
async function settled(){if(geometryOnly){await frames();return;}await page.waitForFunction(()=>AxiomWorkspace.panes.filter(p=>!p.state.minimized).every(p=>['ready','error'].includes(p.body.querySelector('[data-id=compile-status]')?.dataset.state)),null,{timeout:180000});await frames();const values=await page.evaluate(()=>AxiomWorkspace.panes.filter(p=>!p.state.minimized).map(p=>({id:p.state.id,status:p.body.querySelector('[data-id=compile-status]')?.dataset.state,label:p.body.querySelector('[data-id=compile-label]')?.textContent,error:p.body.querySelector('[data-id=error-log]')?.textContent})));assert.ok(values.every(row=>row.status==='ready'),JSON.stringify(values));await page.evaluate(()=>Promise.all([...document.querySelectorAll('[data-id=live-editor] img')].map(image=>image.decode().catch(()=>{}))));}
async function check(name,run){const row={name};checks.push(row);await phase(name);row.peerSnapshotBefore=await state(pdfId);try{await run(row);row.ok=true;}catch(error){row.ok=false;row.error=error.stack||String(error);}row.peerSnapshotAfter=await state(pdfId);const peer=row.peerSnapshotAfter;row.peerInvariant=peer.noteId==='outer'&&peer.mode==='pdf'&&peer.sourceUnchanged&&peer.outer.top===row.peerSnapshotBefore.outer.top&&peer.outer.left===row.peerSnapshotBefore.outer.left&&(geometryOnly||peer.pdfUnchanged&&peer.pdfBytes>1000);if(!row.peerInvariant){row.ok=false;row.error=(row.error||'')+'\nPeer PDF source, document bytes, identity, or reading position changed.';}console.log((row.ok?'PASS ':'FAIL ')+name+(row.ok?'':': '+row.error));if(!row.ok)await page.screenshot({path:path.join(output,'failure-'+checks.length+'.png')}).catch(()=>{});save();}
async function mode(next){await pane(liveId).locator('[data-id='+next+'-tab]').click();await frames();}
async function reRendered(){await pane(liveId).locator('[data-id=note-title]').focus();await frames();await settled();}
function sourceOwner(value){assert.equal(value.mode,'source');assert.ok(value.outer.height>0,'An editable viewport remains available');assert.ok(Math.abs(value.outer.top)<1,'Source has no surviving outer scroll offset');assert.ok(Math.abs(value.outer.scrollHeight-value.outer.height)<=1,'Source has no second outer scrollbar');assert.ok(Math.abs(value.source.relativeTop)<1,'Source textarea begins in the viewport');assert.ok(Math.abs(value.source.height-value.outer.height)<=1,'Source textarea owns the available height');assert.ok(value.source.scrollHeight>value.source.height,'The long note scrolls inside its textarea');}
function liveExtent(value){assert.equal(value.mode,'live');assert.ok(value.blankExtent<=2,'Gutter does not extend the Live scroll range below source');assert.ok(value.outer.top<=Math.max(0,value.live.contentBottom-value.outer.height)+2,'Live scroll position is within actual content');}
async function assertSources(){const current=await page.evaluate(()=>{AxiomWorkspace.flush();return {notes:AxiomWorkspace.store.current.notes.map(n=>({id:n.id,source:n.source})),saved:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.map(n=>({id:n.id,source:n.source}))};});for(const rows of [current.notes,current.saved]){assert.equal(rows.find(n=>n.id==='outer').source,source);assert.equal(rows.find(n=>n.id==='heine').source,embedded);assert.equal((rows.find(n=>n.id==='outer').source.match(/!\[\[/g)||[]).length,1);assert.ok(rows.find(n=>n.id==='outer').source.includes(embedReference));}return current.notes.map(n=>({id:n.id,length:n.source.length,sha256:digest(n.source)}));}
async function probe(row,probe){await reRendered();const peerBefore=await state(pdfId);row.target=await page.evaluate(value=>__workspaceNavigation.targetPoint(value),{...probe,id:liveId});assert.equal(row.target.insideVisibleClientBox,true,'Test setup must choose a glyph inside the editor visible client box');assert.equal(row.target.hitRenderedWidget,true,'Test setup must put the actual rendered glyph under the pointer before clicking');await page.mouse.click(row.target.x,row.target.y);await frames();row.actual=await state(liveId);row.peerBefore=peerBefore.outer;row.peerAfter=(await state(pdfId)).outer;assert.deepEqual(row.actual.selection,{start:row.target.expected,end:row.target.expected},'The clicked printed glyph reveals its exact source character');assert.equal(row.actual.caretVisible,true,'The revealed native caret is inside the actual visible viewport');assert.equal(row.actual.caretEditable,true,'The revealed range is inside editable source DOM');assert.equal(row.actual.focused,'live');assert.equal(row.actual.serializedUnchanged,true);assert.equal(row.actual.sourceUnchanged,true);assert.equal(row.actual.embedReferences,1);assert.equal(row.peerAfter.top,row.peerBefore.top,'Clicking Live leaves peer PDF scroll unchanged');assert.equal(row.peerAfter.left,row.peerBefore.left);liveExtent(row.actual);}
async function blurContext(row,probe){row.before=await state(liveId);await reRendered();row.after=await state(liveId);row.rendered=await page.evaluate(value=>__workspaceNavigation.targetPoint(value),{...probe,id:liveId,scroll:false});const vp=row.after.outer.rect;assert.ok(row.rendered.y>=vp.top&&row.rendered.y<=vp.bottom,'The source context stays visible when the clicked fragment becomes rendered again');assert.ok(row.rendered.x>=vp.left&&row.rendered.x<=vp.right);assert.equal(row.rendered.hitRenderedWidget,true);liveExtent(row.after);row.sources=await assertSources();}
try{
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__workspaceReady&&AxiomWorkspace.panes.length===2,null,{timeout:120000});await page.evaluate(()=>document.fonts.ready);await phase('Initial production compilation');await settled();
 if(!geometryOnly){
  await page.waitForFunction(()=>document.querySelector('.workspace-pane[data-pane-id=navigation-pdf] .pdf-page canvas'),null,{timeout:120000});
  const pdf=await page.evaluate(()=>{const b=__workspaceNavigation;b.originalPeerPDF=b.pane('navigation-pdf').controller.getPDF().slice();return Array.from(b.originalPeerPDF);});const pdfPath=path.join(output,'outer-measure-actual.pdf');fs.writeFileSync(pdfPath,Buffer.from(pdf));report.initialPDFSHA256=digest(Buffer.from(pdf));const pdfText=execFileSync('pdftotext',[pdfPath,'-'],{encoding:'utf8'});fs.writeFileSync(path.join(output,'outer-measure-actual.txt'),pdfText);assert.ok(pdfText.includes('Heine-Borel Theorem'),'The actual host PDF includes the resolved embedded theorem');assert.match(pdfText,/A subset of Rn\s+is compact if and only if it is closed and bounded\./,'The actual host PDF includes the unique embedded theorem body');assert.ok(pdfText.includes('This process gives us the following'),'The actual PDF reaches the end of the supplied proof');assert.ok(!pdfText.includes('![[Heine-Borel'));
  await page.evaluate(id=>{const viewport=__workspaceNavigation.pane(id).body.querySelector('[data-id=editor-scroll]');viewport.scrollTop=Math.min(1100,(viewport.scrollHeight-viewport.clientHeight)*.35);},pdfId);await frames();
  report.initial=await state(liveId);report.peerInitial=await state(pdfId);await page.screenshot({path:path.join(output,'initial-workspace.png')});
  for(const probeCase of [
   {name:'Definition after the first equation reveals its clicked glyph',sourceAt:at('where $'),printed:'where',character:2},
   {name:'Nested second proof remains editable at the clicked glyph',sourceAt:at('monotocity'),printed:'monotocity',character:4},
   {name:'Host prose immediately before the embedded theorem',sourceAt:at('Recall the following:'),printed:'Recall the following:',character:9},
   {name:'Host prose immediately after the embedded theorem',sourceAt:at('this implies that'),printed:'this implies that',character:7},
   {name:'Last nested proof sentence reveals its exact source',sourceAt:at('This process gives'),printed:'This process gives',character:7}
  ]){
   await check(probeCase.name,row=>probe(row,probeCase));
   if(probeCase.printed==='Recall the following:')await check('Leaving source at offset 5650 keeps the pre-embed reading context visible',row=>blurContext(row,probeCase));
  }
  await check('Leaving the revealed late proof keeps its rendered context visible',row=>blurContext(row,{sourceAt:at('This process gives'),printed:'This process gives',character:7}));
 }
 await check('Scrolled Live to Source has one scroll owner without a reset',async row=>{
  await reRendered();await page.evaluate(id=>{const v=__workspaceNavigation.pane(id).body.querySelector('[data-id=editor-scroll]');v.scrollTop=(v.scrollHeight-v.clientHeight)*.76;},liveId);await frames();row.before=await state(liveId);await mode('source');row.after=await state(liveId);await page.screenshot({path:path.join(output,'live-to-source.png')});sourceOwner(row.after);row.sources=await assertSources();
 });
 await check('Ordinary Source wheel scrolls textarea and leaves the PDF peer untouched',async row=>{
  if((await state(liveId)).mode!=='source')await mode('source');
  const box=await pane(liveId).locator('[data-id=editor-scroll]').boundingBox();row.before=await state(liveId);row.peerBefore=await state(pdfId);await page.mouse.move(box.x+box.width*.65,box.y+Math.min(box.height*.45,150));await page.mouse.wheel(0,600);await page.waitForTimeout(180);row.after=await state(liveId);row.peerAfter=await state(pdfId);sourceOwner(row.after);assert.ok(row.after.source.top>row.before.source.top,'Native textarea moves on wheel');assert.equal(row.peerAfter.outer.top,row.peerBefore.outer.top);row.sources=await assertSources();
 });
 await check('Find and Commands can shrink a scrolled Source editor without double bars',async row=>{
  await pane(liveId).getByRole('button',{name:'Find',exact:true}).click();await pane(liveId).locator('[data-id=commands-panel] > summary').click();await frames();row.after=await state(liveId);assert.equal(row.after.findOpen,true);assert.equal(row.after.commandsOpen,true);sourceOwner(row.after);await page.screenshot({path:path.join(output,'source-find-commands.png')});
 });
 await check('Narrow window and pane zoom keep Source in its bounded viewport',async row=>{
  await page.setViewportSize({width:1050,height:790});await pane(liveId).getByRole('button',{name:'Zoom this pane in',exact:true}).click();await frames();row.after=await state(liveId);sourceOwner(row.after);assert.ok(row.after.outer.height<=row.after.source.scrollHeight);await page.screenshot({path:path.join(output,'source-narrow-zoom.png')});
 });
 await check('Source to Live after constrained layout has no blank scroll tail',async row=>{
  row.before=await state(liveId);await mode('live');await settled();row.after=await state(liveId);liveExtent(row.after);row.sources=await assertSources();
 });
 if(!geometryOnly)await check('Rendered click stays exact with Find and Commands open at narrow zoom',async row=>probe(row,{sourceAt:at('we will continue the process'),printed:'we will continue the process',character:6}));
 if(!geometryOnly)await check('Leaving a revealed proof in a short viewport preserves the reading context',row=>blurContext(row,{sourceAt:at('we will continue the process'),printed:'we will continue the process',character:6}));
 await check('Minimize and restore preserve the active selection and peer PDF reading position',async row=>{
  row.selectionSetup=await page.evaluate(id=>{const p=__workspaceNavigation.pane(id),source=p.controller.getSource(),start=source.indexOf('terminates'),end=start+10;return {ok:p.controller.showSourceSelection({documentId:'outer',source,start,end}),start,end};},liveId);await frames();
  row.before=await state(liveId);assert.equal(row.selectionSetup.ok,true);assert.deepEqual(row.before.selection,{start:row.selectionSetup.start,end:row.selectionSetup.end});assert.equal(row.before.focused,'live');assert.equal(row.before.caretEditable,true);assert.equal(row.before.caretVisible,true);
  row.peerBefore=await state(pdfId);await page.evaluate(id=>AxiomWorkspace.minimizePane(__workspaceNavigation.pane(id)),liveId);await page.waitForTimeout(360);await page.evaluate(id=>AxiomWorkspace.restorePane(__workspaceNavigation.pane(id)),liveId);await page.waitForTimeout(360);await settled();row.after=await state(liveId);row.peerAfter=await state(pdfId);assert.deepEqual(row.after.selection,row.before.selection);assert.equal(row.peerAfter.outer.top,row.peerBefore.outer.top);assert.equal(row.peerAfter.outer.left,row.peerBefore.outer.left);assert.equal(row.after.serializedUnchanged,true);liveExtent(row.after);row.sources=await assertSources();
 });
 await check('Switching to a short note releases the old extent without manual scrolling',async row=>{
  await reRendered();await page.evaluate(id=>{const v=__workspaceNavigation.pane(id).body.querySelector('[data-id=editor-scroll]');v.scrollTop=(v.scrollHeight-v.clientHeight)*.9;},liveId);await frames();row.before=await state(liveId);
  await pane(liveId).locator('.pane-note-select').selectOption('short');await settled();row.after=await state(liveId);assert.equal(row.after.noteId,'short');assert.ok(row.after.outer.top<=1);assert.ok(row.after.blankExtent<=2);assert.equal(row.after.outer.scrollHeight,row.after.outer.height);assert.equal(row.after.serializedUnchanged,true);
  await pane(liveId).locator('.pane-note-select').selectOption('outer');await settled();row.returned=await state(liveId);liveExtent(row.returned);row.sources=await assertSources();
 });
 await check('Ordinary Live wheel moves current content without changing the PDF peer',async row=>{
  if((await state(liveId)).findOpen)await pane(liveId).getByRole('button',{name:'Close find',exact:true}).click();if((await state(liveId)).commandsOpen)await pane(liveId).locator('[data-id=commands-panel] > summary').click();await page.setViewportSize({width:1500,height:1040});await pane(liveId).locator('.zoom-reset').click();await settled();await reRendered();
  const box=await pane(liveId).locator('[data-id=editor-scroll]').boundingBox();row.before=await state(liveId);row.peerBefore=await state(pdfId);await page.mouse.move(box.x+box.width*.6,box.y+box.height*.5);await page.mouse.wheel(0,700);await page.waitForTimeout(180);row.after=await state(liveId);row.peerAfter=await state(pdfId);assert.ok(row.after.outer.top>row.before.outer.top);liveExtent(row.after);assert.equal(row.peerAfter.outer.top,row.peerBefore.outer.top);row.sources=await assertSources();
 });
 if(!geometryOnly)await check('Final compiled PDF remains available and exact source survives all navigation',async row=>{
  await settled();const data=await page.evaluate(()=>{const b=__workspaceNavigation;return {documents:b.documents,engineRuns:b.engineRuns,fragments:b.fragments,pdf:Array.from(b.pane('navigation-pdf').controller.getPDF()||[])};});row.documents=data.documents.map(({log,...rest})=>rest);row.engineRuns=data.engineRuns;row.fragments=data.fragments;row.pdfBytes=data.pdf.length;row.pdfSHA256=digest(Buffer.from(data.pdf));assert.ok(row.pdfBytes>1000);assert.equal(row.pdfSHA256,report.initialPDFSHA256,'The peer keeps the identical compiled PDF through editor navigation');assert.ok(data.documents.some(run=>run.status===0&&run.navigation&&run.pdfBytes>1000));assert.ok(data.engineRuns.length>0&&data.engineRuns.every(run=>run.status===0));assert.ok(data.fragments.length>0&&data.fragments.every(run=>run.ok));row.sources=await assertSources();
 });
 report.final=await state(liveId);report.peerFinal=await state(pdfId);await page.screenshot({path:path.join(output,'final-workspace.png')});
}catch(error){report.fatal=error.stack||String(error);console.error(error.stack);await page.screenshot({path:path.join(output,'fatal.png')}).catch(()=>{});}
finally{
 report.observed=await page.evaluate(()=>{const b=window.__workspaceNavigation;return b?{documents:b.documents,engineRuns:b.engineRuns,fragments:b.fragments,statuses:AxiomWorkspace.panes.map(p=>({id:p.state.id,mode:p.controller?.getMode?.(),label:p.body.querySelector('[data-id=compile-label]')?.textContent,state:p.body.querySelector('[data-id=compile-status]')?.dataset.state}))}:null;}).catch(()=>null);
 report.ok=!report.fatal&&checks.every(row=>row.ok)&&errors.length===0&&external.length===0;save();await browser.close();await new Promise(resolve=>server.close(resolve));
}
console.log(JSON.stringify({ok:report.ok,checks:checks.length,failed:checks.filter(row=>!row.ok).map(row=>row.name),errors:errors.length,geometryOnly,output}));
if(!report.ok)process.exitCode=1;
