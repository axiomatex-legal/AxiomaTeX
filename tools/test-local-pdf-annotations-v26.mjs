import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Actual PDF.js selection, original-space anchors and asynchronous UI guards. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v26-local-pdf-annotations');fs.mkdirSync(output,{recursive:true});
const {PDFDocument,StandardFonts,degrees}=await import('../app/src/main/assets/vendor/pdf-lib.mjs');
const fixture=await PDFDocument.create(),font=await fixture.embedFont(StandardFonts.Helvetica);
for(let n=1;n<=25;n++){
 const p=fixture.addPage([612,792]);p.drawText('Research paragraph one: selectable mathematics.',{x:48,y:720,size:16,font});p.drawText('Annotation Notes retain LaTeX and proof details.',{x:48,y:680,size:12,font});p.drawText('Final line on page '+n+'.',{x:48,y:130,size:12,font});
 if(n===3){p.setRotation(degrees(90));p.setCropBox(28,90,550,660);}
 if(n===5)p.setRotation(degrees(180));
 if(n===6)p.setRotation(degrees(270));
 if(n===4){p.drawText('Rotated glyph selection.',{x:310,y:400,rotate:degrees(30),size:15,font});}
}
fs.writeFileSync(path.join(output,'research.pdf'),await fixture.save());
const checks=[],errors=[],requests=[],mime={'.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.ttf':'font/ttf','.pdf':'application/pdf'};
const html=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/pdf-navigation.css"><link rel="stylesheet" href="/local-pdf-viewer.css"></head><body><main id="reader" style="display:flex;flex:1;min-height:0;"></main><script type="module">
import{createLocalPDFViewer}from'/local-pdf-viewer.mjs';window.readerErrors=[];window.state=JSON.parse(localStorage.getItem('state')||'null');window.actions=[];window.opened=[];window.exported=[];window.operationMode='normal';
function save(){localStorage.setItem('state',JSON.stringify(window.state));}
window.reader=createLocalPDFViewer({root:document.getElementById('reader'),getAnnotationState:()=>window.state,onError:message=>window.readerErrors.push(message),onOpenAnnotation:id=>{window.opened.push(id)},onAnnotate:async request=>{
 window.actions.push(request);if(window.operationMode==='wait'){return new Promise(resolve=>window.resolvePending=resolve);}if(window.operationMode==='reject')throw Error('Save failed safely.');
 window.state||={documentId:'pdf-one',annotations:[],notes:[]};const id=request.annotationId||'anchor-'+window.actions.length;
 if(!window.state.annotations.some(a=>a.id===id))window.state.annotations.push({id,color:request.color,quote:request.selection.quote,segments:request.selection.segments,highlight:true});
 let noteId;if(request.kind==='note'){noteId='note-'+window.actions.length;window.state.notes.push({id:noteId,title:'Research Annotation '+window.actions.length,source:'\\\\begin{theorem}\\n$E=mc^2$\\n\\\\end{theorem}',pdfAnnotation:{documentId:'pdf-one',anchorId:id}});}
 save();return {documentId:'pdf-one',annotationId:id,noteId};
},onUpdateAnnotation:async patch=>{const index=window.state.annotations.findIndex(a=>a.id===patch.annotationId);if(patch.remove)window.state.annotations.splice(index,1);else Object.assign(window.state.annotations[index],patch);save();return true;},onExport:async opts=>{window.exported.push(opts);return window.cancelExport?{ok:false,cancelled:true}:true;}});
window.openFile=async(documentId=window.state?.documentId)=>window.reader.open({name:'research.pdf',documentId,bytes:new Uint8Array(await(await fetch('/fixture/research.pdf')).arrayBuffer())});
</script></body></html>`;
const server=http.createServer((req,res)=>{requests.push(req.url);res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp');if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=req.url.startsWith('/fixture/')?path.join(output,path.basename(req.url)):path.resolve(assets,'.'+decodeURIComponent(req.url));if(!file.startsWith(assets+path.sep)&&!file.startsWith(output+path.sep)){res.writeHead(403);res.end();return;}if(!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1000,height:960}});page.on('pageerror',error=>errors.push(error.message));const origin='http://127.0.0.1:'+server.address().port;
const span=(p,text)=>page.locator('.local-pdf-page[data-page="'+p+'"] .pdf-text-layer span').filter({hasText:text}).first();
async function check(name,fn){await fn();checks.push({name,ok:true});console.log('PASS '+name);}
async function selectText(p,text){await page.evaluate(p=>window.reader.goTo(p),p);const node=span(p,text);await node.waitFor();await node.evaluate(div=>{const r=document.createRange();r.selectNodeContents(div);getSelection().removeAllRanges();getSelection().addRange(r);});await page.waitForFunction(()=>window.reader.getSelection());}
try{
 await page.goto(origin);await page.waitForFunction(()=>window.reader);assert.equal(await page.evaluate(()=>window.openFile()),true);await page.waitForSelector('.local-pdf-page[data-page="1"].rendered');
 await check('real mouse selection saves original-space highlight without losing selection on toolbar click',async()=>{
  const node=span(1,'Research paragraph'),rect=await node.boundingBox();await page.mouse.move(rect.x+1,rect.y+rect.height/2);await page.mouse.down();await page.mouse.move(rect.x+rect.width-1,rect.y+rect.height/2,{steps:20});await page.mouse.up();await page.waitForFunction(()=>window.reader.getSelection());
  const before=await page.evaluate(()=>window.reader.getSelection());assert.match(before.quote,/Research paragraph one/);assert.equal(before.segments[0].page,1);assert.ok(Math.abs(before.segments[0].quads[0][0]-48)<2);assert.ok(before.segments[0].quads[0][1]>720&&before.segments[0].quads[0][5]<720);
  await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.state?.annotations.length===1);assert.deepEqual(await page.evaluate(()=>window.state.annotations[0].segments),before.segments);assert.equal(await page.locator('.local-pdf-page[data-page="1"] .local-pdf-annotation-overlay polygon').count(),1);
 });
 await check('Annotation Note uses the same anchor, opens full editor callback and stays accessible independently',async()=>{
  await page.locator('.local-pdf-annotations>summary').click();await page.getByRole('button',{name:'Add another Annotation Note to this passage',exact:true}).click();await page.waitForFunction(()=>window.opened.length===1);assert.equal(await page.evaluate(()=>window.state.annotations.length),1);assert.equal(await page.evaluate(()=>window.state.notes[0].pdfAnnotation.anchorId),await page.evaluate(()=>window.state.annotations[0].id));
  await page.getByRole('button',{name:/Open Annotation Note:/}).click();assert.equal(await page.evaluate(()=>window.opened.length),2);assert.equal(await page.locator('.local-pdf-annotations textarea').count(),0);
 });
 await check('recolor and remove highlight retain Annotation Note and anchor',async()=>{
  await page.getByLabel('Annotation highlight color').selectOption('#91d4ff');await page.getByRole('button',{name:'Change annotation color',exact:true}).click();await page.waitForFunction(()=>window.state.annotations[0].color==='#91d4ff');await page.getByRole('button',{name:'Remove highlight and keep any linked Annotation Notes',exact:true}).click();await page.waitForFunction(()=>window.state.annotations[0].highlight===false);assert.equal(await page.evaluate(()=>window.state.notes.length),1);assert.equal(await page.locator('.local-pdf-annotation-overlay polygon').first().getAttribute('fill'),'none');
 });
 await check('selection across pages survives virtualization and stores both pages',async()=>{
  await page.locator('.local-pdf-annotations>summary').click();await page.evaluate(()=>window.reader.goTo(2));await span(2,'Research paragraph').waitFor();await page.evaluate(()=>window.reader.goTo(1));await span(1,'Final line').waitFor();
  await page.evaluate(()=>{const a=[...document.querySelectorAll('.local-pdf-page[data-page="1"] .pdf-text-layer span')].find(n=>n.textContent.startsWith('Final line')),b=[...document.querySelectorAll('.local-pdf-page[data-page="2"] .pdf-text-layer span')].find(n=>n.textContent.startsWith('Research paragraph')),r=document.createRange();r.setStart(a.firstChild,0);r.setEnd(b.firstChild,b.textContent.length);getSelection().removeAllRanges();getSelection().addRange(r);});
  await page.waitForFunction(()=>window.reader.getSelection()?.segments.length===2);const selected=await page.evaluate(()=>window.reader.getSelection());assert.deepEqual(selected.segments.map(s=>s.page),[1,2]);
  await page.evaluate(()=>window.reader.goTo(4));await span(4,'Research paragraph').waitFor();assert.equal(await page.locator('.local-pdf-page[data-page="1"] .pdf-text-layer').count(),1);assert.equal(await page.locator('.local-pdf-page[data-page="2"] .pdf-text-layer').count(),1);assert.match(await page.evaluate(()=>getSelection().toString()),/Final line on page 1/);
  await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.state.annotations.length===2);assert.deepEqual(await page.evaluate(()=>window.state.annotations[1].segments.map(s=>s.page)),[1,2]);
 });
 await check('cropped, rotated pages keep true PDF coordinates through zoom and resize',async()=>{
  await selectText(3,'Research paragraph');const selected=await page.evaluate(()=>window.reader.getSelection());assert.equal(selected.segments[0].page,3);assert.ok(Math.abs(selected.segments[0].quads[0][0]-48)<1);assert.ok(Math.abs(selected.segments[0].quads[0][1]-731.488)<5);await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.state.annotations.length===3);
  const before=await page.evaluate(()=>JSON.stringify(window.state.annotations[2].segments));await page.evaluate(()=>window.reader.setZoom(1.65));await page.waitForSelector('.local-pdf-page[data-page="3"].rendered');await page.setViewportSize({width:640,height:860});await page.waitForTimeout(300);await page.waitForSelector('.local-pdf-page[data-page="3"].rendered');assert.equal(await page.evaluate(()=>JSON.stringify(window.state.annotations[2].segments)),before);
  const painted=await page.locator('.local-pdf-page[data-page="3"] .local-pdf-annotation-overlay polygon').boundingBox(),glyph=await span(3,'Research paragraph').boundingBox();assert.ok(Math.abs(painted.x-glyph.x)<20&&Math.abs(painted.y-glyph.y)<10);await page.evaluate(()=>{window.reader.setZoom(1);window.reader.showAnnotation(window.state.annotations[2].id);});await page.waitForSelector('.local-pdf-page[data-page="3"].rendered');await page.screenshot({path:path.join(output,'rotated-crop-highlight.png')});
 });
 await check('arbitrarily rotated text produces rotated quadrilaterals rather than axis-aligned rectangles',async()=>{
  await page.evaluate(()=>window.reader.setZoom(1));await selectText(4,'Rotated glyph');const q=await page.evaluate(()=>window.reader.getSelection().segments[0].quads[0]);assert.ok(Math.abs(q[3]-q[1])>20);assert.ok(Math.abs(q[0]-q[4])>1);await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.state.annotations.length===4);
 });
 await check('180 and 270 degree page rotations preserve visible text alignment',async()=>{
  for(const number of [5,6]){await selectText(number,'Research paragraph');const selected=await page.evaluate(()=>window.reader.getSelection());assert.equal(selected.segments[0].page,number);assert.ok(Math.abs(selected.segments[0].quads[0][0]-48)<1);const box=await span(number,'Research paragraph').boundingBox();assert.ok(number===5?box.width>box.height:box.height>box.width);}
 });
 await check('reopening persisted PDF restores notes, ink and annotation navigation',async()=>{
  await page.reload();await page.waitForFunction(()=>window.reader);assert.equal(await page.evaluate(()=>window.openFile()),true);await page.waitForSelector('.local-pdf-page[data-page="1"].rendered');await page.evaluate(()=>window.reader.showAnnotation(window.state.annotations[2].id));await page.waitForSelector('.local-pdf-page[data-page="3"].rendered');assert.equal(await page.evaluate(()=>window.reader.getPage()),3);assert.equal(await page.locator('.local-pdf-annotations').getAttribute('open'),'');assert.equal(await page.getByRole('button',{name:/Open Annotation Note:/}).count(),1);
 });
 await check('compact controls never overlap or exceed narrow pane width',async()=>{
  await page.setViewportSize({width:480,height:720});await page.waitForTimeout(250);const widths=await page.locator('.local-pdf-toolbar,.local-pdf-annotation-toolbar,.local-pdf-annotations').evaluateAll(nodes=>nodes.map(n=>({width:n.clientWidth,content:n.scrollWidth})));assert.ok(widths.every(v=>v.content<=v.width+1));const layout=await page.evaluate(()=>({list:document.querySelector('.local-pdf-annotations').getBoundingClientRect().bottom,pages:document.querySelector('.local-pdf-scroll').getBoundingClientRect().top}));assert.ok(layout.list<=layout.pages+1);assert.ok(await page.locator('.local-pdf-annotations').evaluate(n=>{const s=n.querySelector('summary').getBoundingClientRect(),p=n.getBoundingClientRect();return s.top>=p.top-1&&s.bottom<=p.bottom+1;}));await page.screenshot({path:path.join(output,'annotations-narrow.png')});
 });
 await check('export defaults to typeset notes and offers source comments fallback',async()=>{
  await page.locator('.local-pdf-export-menu>summary').click();await page.getByRole('button',{name:'Export annotated PDF with typeset Annotation Notes',exact:true}).click();await page.waitForFunction(()=>window.exported.length===1);await page.locator('.local-pdf-export-menu>summary').click();await page.getByRole('button',{name:'Export annotated PDF with LaTeX source comments',exact:true}).click();await page.waitForFunction(()=>window.exported.length===2);assert.deepEqual(await page.evaluate(()=>window.exported),[{includeNotes:true},{includeNotes:false}]);
 });
 await check('cancelled native export is not reported as a successful download',async()=>{
  await page.evaluate(()=>window.cancelExport=true);await page.locator('.local-pdf-export-menu>summary').click();await page.getByRole('button',{name:'Export annotated PDF with LaTeX source comments',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.local-pdf-status').textContent==='Export cancelled.');await page.evaluate(()=>window.cancelExport=false);
 });
 await check('failed save keeps selection and data unchanged for retry',async()=>{
  await page.locator('.local-pdf-annotations>summary').click();await selectText(4,'Final line');const count=await page.evaluate(()=>window.state.annotations.length);await page.evaluate(()=>window.operationMode='reject');await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.readerErrors.includes('Save failed safely.'));assert.equal(await page.evaluate(()=>window.state.annotations.length),count);assert.ok(await page.evaluate(()=>window.reader.getSelection()));await page.evaluate(()=>window.operationMode='normal');
 });
 await check('obsolete async annotation cannot open a note or change replacement PDF view',async()=>{
  await page.evaluate(()=>window.operationMode='wait');await page.getByRole('button',{name:'Create an Annotation Note for selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.resolvePending);const opened=await page.evaluate(()=>window.opened.length);await page.evaluate(async()=>{window.state={documentId:'different-pdf',annotations:[],notes:[]};await window.openFile('different-pdf');window.resolvePending({documentId:'pdf-one',annotationId:'stale-anchor',noteId:'stale-note'});});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.opened.length),opened);assert.equal(await page.evaluate(()=>window.reader.getDocumentId()),'different-pdf');assert.equal(await page.evaluate(()=>window.reader.getSelection()),null);
 });
 await check('destroy during async request leaves no stale UI or unhandled errors',async()=>{
  await page.evaluate(()=>window.operationMode='wait');await selectText(1,'Research paragraph');await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.resolvePending);await page.evaluate(()=>{window.reader.destroy();window.resolvePending({documentId:'different-pdf',annotationId:'after-destroy'});});await page.waitForTimeout(150);assert.equal(await page.locator('.local-pdf-viewer').count(),0);assert.deepEqual(errors,[]);
 });
} catch(error){fs.writeFileSync(path.join(output,'failure.txt'),error.stack);await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,requests},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
