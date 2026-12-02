import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real PDF.js pointer, selection/copy, geometry and portable-export checks. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {PDFDocument,StandardFonts,degrees} from '../app/src/main/assets/vendor/pdf-lib.mjs';

const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v27-local-pdf-highlight-click');
fs.mkdirSync(output,{recursive:true});
const fixture=await PDFDocument.create(),font=await fixture.embedFont(StandardFonts.Helvetica);
for(let number=1;number<=30;number++){
  const page=fixture.addPage([612,792]);
  page.drawText('Clickable PDF text remains selectable.',{x:48,y:720,size:16,font});
  page.drawText('Another independent passage on page '+number+'.',{x:48,y:680,size:12,font});
  page.drawText('Final line on page '+number+'.',{x:48,y:130,size:12,font});
  if(number===3){page.setCropBox(28,90,550,660);page.setRotation(degrees(90));}
  if(number===4)page.drawText('Diagonal annotation passage.',{x:240,y:380,size:15,font,rotate:degrees(30)});
  if(number===5)page.setRotation(degrees(180));if(number===6)page.setRotation(degrees(270));
}
fs.writeFileSync(path.join(output,'original.pdf'),await fixture.save());
const html=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/pdf-navigation.css"><link rel="stylesheet" href="/local-pdf-viewer.css"></head><body><main id="reader" style="display:flex;flex:1;min-height:0"></main><script type="module">
import {createLocalPDFViewer} from '/local-pdf-viewer.mjs';
import {exportAnnotatedPDF,pdfBytesSHA256} from '/pdf-annotation-export.mjs';
window.state=JSON.parse(localStorage.getItem('click-state')||'null')||{documentId:'click-document',annotations:[],notes:[]};window.opened=[];window.readerErrors=[];
window.save=()=>localStorage.setItem('click-state',JSON.stringify(window.state));
window.reader=createLocalPDFViewer({root:document.getElementById('reader'),getAnnotationState:()=>window.state,onError:value=>window.readerErrors.push(value),onOpenAnnotation:id=>window.opened.push(id),onAnnotate:async request=>{
 const id=request.annotationId||'anchor-'+(window.state.annotations.length+1);
 if(!window.state.annotations.some(row=>row.id===id))window.state.annotations.push({id,quote:request.selection.quote,segments:request.selection.segments,color:request.color,highlight:true});
 let noteId;if(request.kind==='note'){noteId='note-'+(window.state.notes.length+1);window.state.notes.push({id:noteId,kind:'annotation',title:'Annotation '+noteId,source:'Exact LaTeX: \\\\alpha + \\\\beta = \\\\gamma',pdfAnnotation:{documentId:window.state.documentId,anchorId:id}});}
 window.save();return {documentId:window.state.documentId,annotationId:id,noteId};
},onUpdateAnnotation:async patch=>{Object.assign(window.state.annotations.find(row=>row.id===patch.annotationId),patch);window.save();return true;},onExport:async()=>{
 const document={id:window.state.documentId,title:'Clickable PDF',kind:'pdf',source:'',pdfDocument:{version:1,fileName:'original.pdf',sha256:await pdfBytesSHA256(window.originalBytes),pageCount:30,annotations:window.state.annotations}};
 window.exported=await exportAnnotatedPDF({originalBytes:window.originalBytes,document,notes:window.state.notes});return true;
}});
window.openFile=async()=>{window.originalBytes=new Uint8Array(await(await fetch('/fixture/original.pdf')).arrayBuffer());return window.reader.open({name:'original.pdf',documentId:window.state.documentId,bytes:window.originalBytes});};
</script></body></html>`;
const mime={'.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm','.ttf':'font/ttf','.pdf':'application/pdf'},checks=[],errors=[];
const server=http.createServer((request,response)=>{
  response.setHeader('Cross-Origin-Opener-Policy','same-origin');response.setHeader('Cross-Origin-Embedder-Policy','require-corp');
  if(request.url==='/'){response.setHeader('Content-Type','text/html');response.end(html);return;}
  const base=request.url.startsWith('/fixture/')?output:assets,file=path.resolve(base,'.'+decodeURIComponent(request.url.replace(/^\/fixture/,'')));
  if(!file.startsWith(base+path.sep)||!fs.existsSync(file)){response.writeHead(404).end();return;}
  response.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(response);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1000,height:960},permissions:['clipboard-read','clipboard-write']}),page=await context.newPage(),origin='http://127.0.0.1:'+server.address().port;
page.on('pageerror',error=>errors.push(error.message));
const text=(number,value)=>page.locator('.local-pdf-page[data-page="'+number+'"] .pdf-text-layer span').filter({hasText:value}).first();
const picker=page.getByRole('dialog',{name:'Annotation Notes at this passage'});
async function check(name,fn){await fn();checks.push({name,ok:true});console.log('PASS '+name);}
async function selectText(number,value){
  await page.evaluate(number=>window.reader.goTo(number),number);const span=text(number,value);await span.waitFor();
  await span.evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);getSelection().removeAllRanges();getSelection().addRange(range);});
  await page.waitForFunction(()=>window.reader.getSelection());
}
async function addNote(number,value){
  await selectText(number,value);const before=await page.evaluate(()=>window.state.notes.length);
  await page.getByRole('button',{name:'Create an Annotation Note for selected PDF text',exact:true}).click();
  await page.waitForFunction(before=>window.state.notes.length===before+1,before);
  return page.evaluate(()=>({note:window.state.notes.at(-1),anchor:window.state.annotations.at(-1)}));
}
async function highlightPoint(number,id){
  await page.evaluate(number=>window.reader.goTo(number),number);await page.locator('.local-pdf-page[data-page="'+number+'"].rendered').waitFor();
  const polygon=page.locator('.local-pdf-page[data-page="'+number+'"] .local-pdf-annotation-overlay polygon[data-annotation-id="'+id+'"]').first();
  await polygon.evaluate(async node=>{node.scrollIntoView({block:'center',inline:'center'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  return polygon.evaluate(node=>{const matrix=node.getScreenCTM(),points=[...node.points].map(point=>new DOMPoint(point.x,point.y).matrixTransform(matrix));return {x:points.reduce((sum,p)=>sum+p.x,0)/points.length,y:points.reduce((sum,p)=>sum+p.y,0)/points.length};});
}
async function clickHighlight(number,id){const point=await highlightPoint(number,id);await page.mouse.click(point.x,point.y);}
async function expectOpened(number,id,noteId){const before=await page.evaluate(()=>window.opened.length);await clickHighlight(number,id);await page.waitForFunction(before=>window.opened.length===before+1,before);assert.equal(await page.evaluate(()=>window.opened.at(-1)),noteId);}
let first,completed=false;
try{
  await page.goto(origin);await page.waitForFunction(()=>window.reader);
  await check('first-page text renders before remaining page metadata finishes loading',async()=>{
    await page.evaluate(async()=>{
      const pdfjs=await import('/vendor/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.mjs';
      const bytes=new Uint8Array(await(await fetch('/fixture/original.pdf')).arrayBuffer()),sample=await pdfjs.getDocument({data:bytes}).promise,prototype=Object.getPrototypeOf(sample),getPage=prototype.getPage;await sample.destroy();
      prototype.getPage=function(number){if(number!==2)return getPage.call(this,number);return new Promise(resolve=>{window.releaseMetadata=()=>{prototype.getPage=getPage;resolve(getPage.call(this,number));};});};
      window.openFinished=false;window.opening=window.openFile().then(result=>{window.openFinished=true;return result;});
    });
    await text(1,'Clickable PDF').waitFor();assert.equal(await page.evaluate(()=>window.openFinished),false);assert.equal(await page.locator('.local-pdf-page').count(),1);
    assert.equal(await page.evaluate(async()=>{window.releaseMetadata();return window.opening;}),true);
  });
  await check('real PDF text renders with bounded visible-page canvases',async()=>{assert.equal(await page.locator('.local-pdf-page').count(),30);assert.ok(await page.locator('.local-pdf-page canvas').count()<8);assert.match(await text(1,'Clickable PDF').innerText(),/remains selectable/);});
  await check('clicking a highlight opens its one linked Annotation Note',async()=>{first=await addNote(1,'Clickable PDF');await expectOpened(1,first.anchor.id,first.note.id);assert.equal(await picker.count(),0);});
  await check('native mouse dragging through a highlight selects and copies actual PDF text',async()=>{
    await highlightPoint(1,first.anchor.id);const node=text(1,'Clickable PDF'),box=await node.boundingBox(),before=await page.evaluate(()=>window.opened.length);
    await page.mouse.move(box.x+1,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width-1,box.y+box.height/2,{steps:20});await page.mouse.up();
    await page.waitForFunction(()=>window.reader.getSelection());const selected=await page.evaluate(()=>getSelection().toString());assert.match(selected,/Clickable PDF text remains selectable/);
    await page.keyboard.press('Control+c');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),selected);await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.opened.length),before);
  });
  await check('double-click word selection and modified clicks never open notes',async()=>{
    const point=await highlightPoint(1,first.anchor.id),before=await page.evaluate(()=>window.opened.length);
    await page.mouse.dblclick(point.x,point.y);await page.waitForTimeout(350);assert.ok((await page.evaluate(()=>getSelection().toString())).trim());assert.equal(await page.evaluate(()=>window.opened.length),before);
    await page.keyboard.down('Shift');await page.mouse.click(point.x,point.y);await page.keyboard.up('Shift');await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.opened.length),before);
  });
  await check('multiple notes at one anchor offer titled choices and keyboard activation',async()=>{
    await page.evaluate(()=>{window.state.notes.push({...window.state.notes[0],id:'second-note',title:'Second proof at the same passage'});window.save();window.reader.refreshAnnotations();getSelection().removeAllRanges();});
    const before=await page.evaluate(()=>window.opened.length);await clickHighlight(1,first.anchor.id);await picker.waitFor();assert.equal(await picker.locator('.local-pdf-note-picker-choice').count(),2);assert.equal(await page.evaluate(()=>window.opened.length),before);
    await page.screenshot({path:path.join(output,'note-picker.png')});await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await page.waitForFunction(()=>window.opened.at(-1)==='second-note');assert.equal(await picker.count(),0);
  });
  await check('picker dismisses with Escape, outside click and scrolling without opening a note',async()=>{
    const before=await page.evaluate(()=>window.opened.length);await clickHighlight(1,first.anchor.id);await picker.waitFor();await page.keyboard.press('Escape');assert.equal(await picker.count(),0);
    await clickHighlight(1,first.anchor.id);await picker.waitFor();await page.locator('.local-pdf-toolbar').click({position:{x:2,y:2}});assert.equal(await picker.count(),0);
    await clickHighlight(1,first.anchor.id);await picker.waitFor();await page.locator('.local-pdf-scroll').evaluate(node=>node.scrollTop+=100);await picker.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.opened.length),before);
  });
  await check('overlapping independent anchors remain individually reachable',async()=>{
    await page.evaluate(()=>{window.state.annotations.push({...structuredClone(window.state.annotations[0]),id:'overlap-anchor',color:'#91d4ff'});window.state.notes.push({...window.state.notes[0],id:'overlap-note',title:'Independent overlapping note',pdfAnnotation:{documentId:window.state.documentId,anchorId:'overlap-anchor'}});window.save();window.reader.refreshAnnotations();});
    await clickHighlight(1,first.anchor.id);await picker.waitFor();assert.equal(await picker.locator('.local-pdf-note-picker-choice').count(),3);await picker.getByRole('button',{name:'Open Annotation Note: Independent overlapping note',exact:true}).click();await page.waitForFunction(()=>window.opened.at(-1)==='overlap-note');
  });
  await check('cropped and rotated pages use persisted quads through zoom and narrow resizing',async()=>{
    for(const number of [3,4,5,6]){
      const created=await addNote(number,number===4?'Diagonal annotation':'Clickable PDF'),stored=JSON.stringify(created.anchor.segments);
      await page.evaluate(()=>window.reader.setZoom(1.65));await page.setViewportSize({width:640,height:860});await page.waitForTimeout(180);
      await expectOpened(number,created.anchor.id,created.note.id);assert.equal(await page.evaluate(id=>JSON.stringify(window.state.annotations.find(row=>row.id===id).segments),created.anchor.id),stored);
      await page.evaluate(()=>window.reader.setZoom(1));await page.setViewportSize({width:1000,height:960});await page.waitForTimeout(180);
    }
  });
  await check('an annotation spanning two pages opens from either stored segment after virtualization',async()=>{
    await selectText(2,'Clickable PDF');await selectText(1,'Final line');
    await page.evaluate(()=>{const a=[...document.querySelectorAll('.local-pdf-page[data-page="1"] .pdf-text-layer span')].find(node=>node.textContent.startsWith('Final line')),b=[...document.querySelectorAll('.local-pdf-page[data-page="2"] .pdf-text-layer span')].find(node=>node.textContent.startsWith('Clickable PDF')),range=document.createRange();range.setStart(a.firstChild,0);range.setEnd(b.firstChild,b.textContent.length);getSelection().removeAllRanges();getSelection().addRange(range);});
    await page.waitForFunction(()=>window.reader.getSelection()?.segments.length===2);await page.getByRole('button',{name:'Create an Annotation Note for selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.state.annotations.at(-1).segments.length===2);
    const pair=await page.evaluate(()=>({anchor:window.state.annotations.at(-1),note:window.state.notes.at(-1)}));await page.evaluate(()=>window.reader.goTo(25));await text(25,'Clickable PDF').waitFor();assert.ok(await page.locator('.local-pdf-page canvas').count()<10);
    await expectOpened(1,pair.anchor.id,pair.note.id);await expectOpened(2,pair.anchor.id,pair.note.id);
  });
  await check('highlight-only passages reveal their existing Add Annotation Note action',async()=>{
    await selectText(8,'Another independent');await page.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();await page.waitForFunction(()=>window.state.annotations.at(-1).segments[0].page===8);
    const id=await page.evaluate(()=>window.state.annotations.at(-1).id),before=await page.evaluate(()=>window.state.notes.length);await clickHighlight(8,id);await page.waitForFunction(()=>document.querySelector('.local-pdf-annotations').open);
    assert.equal(await page.locator('.local-pdf-annotation-card[data-annotation-id="'+id+'"]').getByRole('button',{name:'Add another Annotation Note to this passage'}).count(),1);assert.equal(await page.evaluate(()=>window.state.notes.length),before);await page.locator('.local-pdf-annotations>summary').click();
  });
  await check('reopening restores clickable anchors and note-only dashed anchors',async()=>{
    await page.evaluate(()=>{window.state.annotations[0].highlight=false;window.save();});await page.reload();await page.waitForFunction(()=>window.reader);assert.equal(await page.evaluate(()=>window.openFile()),true);
    const rotated=await page.evaluate(()=>window.state.annotations.find(row=>row.segments[0].page===3)),note=await page.evaluate(id=>window.state.notes.find(note=>note.pdfAnnotation.anchorId===id),rotated.id);await expectOpened(3,rotated.id,note.id);
    await clickHighlight(1,first.anchor.id);await picker.waitFor();assert.equal(await picker.locator('.local-pdf-note-picker-choice').count(),3);await page.keyboard.press('Escape');
  });
  await check('actual source-comment export retains native highlights, original text and exact original bytes',async()=>{
    await page.locator('.local-pdf-export-menu>summary').click();await page.getByRole('button',{name:'Export annotated PDF with LaTeX source comments',exact:true}).click();await page.waitForFunction(()=>window.exported);
    const result=await page.evaluate(async()=>{
      const {getDocument}=await import('/vendor/pdf.mjs'),{extractAnnotatedPDF}=await import('/pdf-annotation-export.mjs');
      const original=await getDocument({data:window.originalBytes.slice()}).promise,copy=await getDocument({data:window.exported.bytes.slice()}).promise,before=[],after=[];
      for(let number=1;number<=original.numPages;number++){before.push((await(await original.getPage(number)).getTextContent()).items.map(item=>item.str));after.push((await(await copy.getPage(number)).getTextContent()).items.map(item=>item.str));}
      const marks=await(await copy.getPage(1)).getAnnotations(),recovered=await extractAnnotatedPDF(window.exported.bytes);await original.destroy();await copy.destroy();
      return {before,after,marks:marks.map(mark=>({subtype:mark.subtype,contents:mark.contentsObj?.str})),exact:window.originalBytes.length===recovered.originalBytes.length&&window.originalBytes.every((value,i)=>value===recovered.originalBytes[i]),notes:recovered.notes,bytes:[...window.exported.bytes]};
    });
    assert.deepEqual(result.after,result.before);assert.ok(result.exact);assert.ok(result.marks.some(row=>row.subtype==='Highlight'));assert.ok(result.marks.some(row=>row.subtype==='Text'&&row.contents.includes('Exact LaTeX:')));assert.equal(result.notes.length,await page.evaluate(()=>window.state.notes.length));fs.writeFileSync(path.join(output,'annotated.pdf'),Buffer.from(result.bytes));
  });
  await check('replacement or destruction cancels pending highlight clicks',async()=>{
    const row=await page.evaluate(()=>window.state.annotations.find(row=>row.segments[0].page===3)),before=await page.evaluate(()=>window.opened.length);await clickHighlight(3,row.id);
    await page.evaluate(async()=>{window.state={documentId:'replacement',annotations:[],notes:[]};await window.openFile();});await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.opened.length),before);
    const created=await addNote(1,'Clickable PDF'),last=await page.evaluate(()=>window.opened.length);await clickHighlight(1,created.anchor.id);await page.evaluate(()=>window.reader.destroy());await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.opened.length),last);assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.readerErrors),[]);
  });
  completed=true;
}catch(error){fs.writeFileSync(path.join(output,'failure.txt'),error.stack);fs.writeFileSync(path.join(output,'failure-state.json'),JSON.stringify(await page.evaluate(()=>({opened:window.opened,state:window.state,selection:getSelection().toString(),active:document.activeElement?.outerHTML,picker:document.querySelector('.local-pdf-note-picker')?.outerHTML,scroll:document.querySelector('.local-pdf-scroll')?.scrollTop})),null,2));await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally{if(completed)for(const name of ['failure.txt','failure-state.json','failure.png'])fs.rmSync(path.join(output,name),{force:true});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:completed&&!errors.length,checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
