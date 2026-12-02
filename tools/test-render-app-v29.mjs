import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
/** Traditional Render workspace checks with production controllers and the
 * bundled offline PDFLaTeX worker. Browser import/download exercise exact text;
 * this fixture does not substitute an editor, compiler, or document builder. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const {chromium}=loadPlaywright(),project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_RENDER_OUTPUT||path.join(project,'tests/v29-render-app'));fs.mkdirSync(output,{recursive:true});
const raw=String.raw;
const source=[raw`\documentclass[11pt]{article}`,raw`\usepackage[paperwidth=160mm,paperheight=220mm,margin=20mm]{geometry}`,raw`\newcommand{\RenderOnly}{LOCAL ONLY}`,raw`\title{Author owned title}`,raw`\author{Author owned identity}`,raw`\date{}`,raw`\begin{document}`,raw`\maketitle`,'First repeat belongs here.','',raw`Second repeat belongs here. \RenderOnly. $x^2$.`,raw`\end{document}`,'% Exact postlude',''].join('\n');
const vault={schemaVersion:1,activeId:'ordinary',notes:[{id:'ordinary',title:'Ordinary note',source:'An independent ordinary note.'},{id:'raw',kind:'render',title:'Render document',source,documentIdentity:{enabled:true,title:'INJECTED'},pdfSettings:{paper:'a4',fontSize:20},preamble:raw`\newcommand{\LegacyPreamble}{WRONG}`}],settings:{fontSize:21,preamble:'',workspaceMode:'render',renderActiveId:'raw',workspace:{orientation:'horizontal',panes:[{id:'ordinary-pane',type:'note',noteId:'ordinary',mode:'source',size:1,zoom:1}]},renderWorkspace:{orientation:'horizontal',panes:[{id:'render-source',type:'render-editor',noteId:'raw',mode:'source',size:1,zoom:1},{id:'render-pdf',type:'render-editor',noteId:'raw',mode:'pdf',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const file=path.resolve(assets,'.'+(req.url==='/'?'/index.html':new URL(req.url,'http://localhost').pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1440,height:980},reducedMotion:'reduce',acceptDownloads:true,permissions:['clipboard-read','clipboard-write']}),page=await context.newPage(),checks=[],errors=[],network=[];page.setDefaultTimeout(20000);
page.on('pageerror',error=>errors.push(error.stack));await context.route('**/*',route=>{if(route.request().url().startsWith(origin)||/^(?:data|blob):/.test(route.request().url()))route.continue();else{network.push(route.request().url());route.abort();}});
await context.addInitScript(vault=>{if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));},vault);
const pane=index=>page.locator('.workspace-pane').nth(index),left=()=>pane(0),right=()=>pane(1);
const check=async(name,run)=>{if(process.env.AXIOMA_RENDER_ONLY&&!name.includes(process.env.AXIOMA_RENDER_ONLY))return;await run();checks.push({name,ok:true});console.log('PASS '+name);};
const ready=async(needle='Second repeat')=>{await page.waitForFunction(()=>{const p=AxiomWorkspace.panes[1];return p?.controller.getPDF()&&p.body.querySelector('[data-id=compile-status]')?.dataset.state==='ready'&&p.body.querySelector('.textLayer span');},null,{timeout:120000});await page.waitForFunction(needle=>AxiomWorkspace.panes[1].body.querySelector('[data-id=pdf-preview]').textContent.includes(needle),needle,{timeout:120000});};
const actual=()=>page.evaluate(()=>AxiomWorkspace.store.current.notes.find(note=>note.id==='raw').source);
async function downloadTex(index=0){await pane(index).locator('[data-id=menu-button]').click();const [download]=await Promise.all([page.waitForEvent('download'),pane(index).locator('[data-id=export-tex]').click()]);const file=path.join(output,Date.now()+'-'+download.suggestedFilename());await download.saveAs(file);await pane(index).getByRole('button',{name:'Close settings',exact:true}).click();return fs.readFileSync(file,'utf8');}
async function doubleClickPDFWord(word,last=true,index=1){await page.evaluate(async()=>{await Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});const rect=await pane(index).locator('.textLayer').first().evaluate((layer,{word,last})=>{const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),hits=[];let node;while(node=walker.nextNode())for(let i=node.textContent.indexOf(word);i>=0;i=node.textContent.indexOf(word,i+word.length))hits.push({node,i});const hit=last?hits.at(-1):hits[0];if(!hit)throw Error('Missing PDF word '+word);hit.node.parentElement.scrollIntoView({block:'center',inline:'nearest'});const range=document.createRange();range.setStart(hit.node,hit.i);range.setEnd(hit.node,hit.i+word.length);const r=range.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};},{word,last});await page.mouse.dblclick(rect.x,rect.y);}
const range=()=>page.evaluate(()=>{const c=AxiomWorkspace.panes[0].controller,r=c.getSourceSelection();return {mode:c.getMode(),start:r.start,end:r.end,source:r.source};});
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);await ready();
 await check('Render restores duplicate Source/PDF panes and compiles the full author document offline',async()=>{
  assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'render');assert.deepEqual(await page.evaluate(()=>AxiomWorkspace.panes.map(p=>({type:p.state.type,mode:p.controller.getMode(),kind:p.controller.getSyncIdentity().kind}))),[{type:'render-editor',mode:'source',kind:'render'},{type:'render-editor',mode:'pdf',kind:'render'}]);
  assert.equal(await actual(),source);assert.equal(await left().locator('[data-id=source-editor]').inputValue(),source);
  const text=await right().locator('[data-id=pdf-preview]').textContent();assert.ok(text.includes('Author owned title'));assert.ok(text.includes('Author owned identity'));assert.ok(text.includes('LOCAL ONLY'));assert.ok(!text.includes('INJECTED'));
  assert.equal(await left().locator('[data-id=packages-source]').isVisible(),false);assert.equal(await right().locator('[data-id=pdf-layout-toolbar]').isVisible(),false);
  const pdf=await page.evaluate(()=>Array.from(AxiomWorkspace.panes[1].controller.getPDF()));fs.writeFileSync(path.join(output,'render-document.pdf'),Buffer.from(pdf));await page.screenshot({path:path.join(output,'render-source-pdf.png')});
 });
 await check('PDF duplicate words navigate to exact Source offsets without changing pane roles',async()=>{
  await doubleClickPDFWord('repeat');assert.deepEqual(await range(),{mode:'source',start:source.lastIndexOf('repeat'),end:source.lastIndexOf('repeat')+6,source});assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getMode()),'pdf');assert.equal(await actual(),source);
 });
 await check('Render Source selection locates the corresponding duplicate word in its PDF',async()=>{
  await left().locator('[data-id=source-editor]').evaluate(el=>{const start=el.value.lastIndexOf('repeat');el.focus();el.setSelectionRange(start,start+6);el.dispatchEvent(new Event('mouseup',{bubbles:true}));});
  await page.getByRole('button',{name:'Locate selected source in the adjacent PDF',exact:true}).click();await right().locator('.pdf-sync-overlay polygon').first().waitFor();assert.equal(await actual(),source);
 });
 await check('The same Render document has editable Live view and exact duplicate PDF navigation',async()=>{
  await left().locator('[data-id=live-tab]').click();await ready();await doubleClickPDFWord('repeat');assert.deepEqual(await range(),{mode:'live',start:source.lastIndexOf('repeat'),end:source.lastIndexOf('repeat')+6,source});
  assert.equal(await actual(),source);await left().locator('[data-id=source-tab]').click();assert.equal(await left().locator('[data-id=source-editor]').inputValue(),source);await page.screenshot({path:path.join(output,'render-navigation.png')});
 });
 await check('TeX export keeps the complete authored preamble, body and postlude byte for byte',async()=>assert.equal(await downloadTex(),source));
 await check('Render declarations remain local and ordinary notes never enter its export or document',async()=>{
  assert.equal(await downloadTex(),source);assert.equal(await actual(),source);
  await page.evaluate(()=>AxiomWorkspace.switchMode('notes'));await page.waitForFunction(()=>AxiomWorkspace.getMode()==='notes');assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource()),'An independent ordinary note.');
  await page.evaluate(()=>AxiomWorkspace.switchMode('render'));await ready();assert.equal(await actual(),source);assert.equal(await downloadTex(),source);
 });
 await check('Editing Render preamble declarations updates its PDF while leaving other notes untouched',async()=>{
  const edited=source.replace('{LOCAL ONLY}','{UPDATED LOCAL}');
  await left().locator('[data-id=source-editor]').fill(edited);await ready('UPDATED LOCAL');assert.equal(await actual(),edited);assert.equal(await downloadTex(),edited);
  assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes.find(n=>n.id==='ordinary').preamble),undefined);
  await left().locator('[data-id=source-editor]').fill(source);await ready('LOCAL ONLY');
 });
 await check('Render Find and Replace All include authored preamble and body in a single undoable edit',async()=>{
  await left().locator('[data-id=source-editor]').focus();await page.keyboard.press('Control+h');const panel=left().locator('.editor-find-panel');
  await panel.getByRole('textbox',{name:'Find in note',exact:true}).fill('RenderOnly');await page.waitForFunction(()=>document.querySelector('.editor-find-count')?.textContent==='1 / 2');
  await panel.getByRole('textbox',{name:'Replace with',exact:true}).fill('RenderOwned');await panel.getByRole('button',{name:'Replace all matches',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.editor-find-count')?.textContent==='Replaced 2');
  assert.equal(await actual(),source.replaceAll('RenderOnly','RenderOwned'));await panel.getByRole('button',{name:'Close find',exact:true}).click();await left().locator('[data-id=undo-button]').click();assert.equal(await actual(),source);await ready();
 });
 await check('Browser .tex import in Render keeps CRLF, preamble and local document identity',async()=>{
  const imported=source.replace('Author owned title','Imported author title').replaceAll('\n','\r\n');
  await left().locator('[data-id=browser-import]').setInputFiles({name:'Imported-full-document.tex',mimeType:'application/x-tex',buffer:Buffer.from(imported)});
  await page.waitForFunction(()=>AxiomWorkspace.panes[0].controller.getNoteId()!=='raw');const value=await page.evaluate(()=>{const c=AxiomWorkspace.panes[0].controller,n=AxiomWorkspace.store.current.notes.find(n=>n.id===c.getNoteId());return {kind:n.kind,source:n.source,preamble:n.preamble};});
  assert.deepEqual(value,{kind:'render',source:imported,preamble:undefined});assert.equal(await downloadTex(),imported);
  await page.evaluate(()=>AxiomWorkspace.panes[0].controller.openNote('raw'));await ready();
 });
 await check('A traditional Beamer-class .tex import remains a complete Render document',async()=>{
  const imported=raw`\documentclass{beamer}`+'\n'+raw`\newcommand{\LocalSlide}{A local slide}`+'\n'+raw`\begin{document}\begin{frame}[plain]{Traditional frame}\LocalSlide. First repeat belongs here. Second repeat belongs here.\end{frame}\begin{frame}<1-2>{Overlay frame}\only<1>{First overlay.}\only<2>{Second overlay.}\end{frame}\end{document}`;
  await left().locator('[data-id=browser-import]').setInputFiles({name:'Traditional-slides.tex',mimeType:'application/x-tex',buffer:Buffer.from(imported)});
  await page.waitForFunction(()=>AxiomWorkspace.panes[0].controller.getNoteId()!=='raw');const value=await page.evaluate(()=>{const c=AxiomWorkspace.panes[0].controller,n=AxiomWorkspace.store.current.notes.find(n=>n.id===c.getNoteId());return {kind:n.kind,source:n.source,mode:AxiomWorkspace.getMode()};});
  assert.deepEqual(value,{kind:'render',source:imported,mode:'render'});assert.equal(await downloadTex(),imported);
  await page.evaluate(()=>{const c=AxiomWorkspace.panes[0].controller,id=c.getNoteId();AxiomWorkspace.panes[1].controller.openNote(id);AxiomWorkspace.panes[1].controller.setMode('source');c.setMode('pdf');});
  await page.waitForFunction(()=>{const p=AxiomWorkspace.panes[0];return p.controller.getPDF()&&p.body.querySelector('.textLayer')?.textContent.includes('Second repeat');},null,{timeout:120000});
  assert.match(await left().locator('[data-id=compile-status]').textContent(),/PDF ready|up to date/);assert.ok((await left().locator('.textLayer').allTextContents()).join(' ').includes('A local slide'));
  // Render can display the authoritative PDF before its separate navigation
  // verification finishes. Keep the early-display check above; exact source
  // routing is asserted only after that verified-navigation phase completes.
  await page.waitForFunction(()=>AxiomWorkspace.panes[0].body.querySelector('[data-id=compile-status]')?.dataset.state==='ready',null,{timeout:120000});
  fs.writeFileSync(path.join(output,'render-beamer-document.pdf'),Buffer.from(await page.evaluate(()=>Array.from(AxiomWorkspace.panes[0].controller.getPDF()))));
  await doubleClickPDFWord('repeat',true,0);const peer=await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getSourceSelection());assert.equal(peer.start,imported.lastIndexOf('repeat'));assert.equal(peer.end,imported.lastIndexOf('repeat')+6);assert.equal(peer.source,imported);await page.getByRole('button',{name:'Locate selected source in the adjacent PDF',exact:true}).click();await left().locator('.pdf-sync-overlay polygon').first().waitFor();await page.evaluate(()=>AxiomWorkspace.panes[1].controller.setMode('live'));await doubleClickPDFWord('repeat',true,0);const livePeer=await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getSourceSelection());assert.equal(livePeer.start,imported.lastIndexOf('repeat'));assert.equal(livePeer.end,imported.lastIndexOf('repeat')+6);assert.equal(livePeer.source,imported);await page.screenshot({path:path.join(output,'render-beamer-navigation.png')});
  await page.evaluate(()=>{AxiomWorkspace.panes[0].controller.openNote('raw');AxiomWorkspace.panes[0].controller.setMode('source');AxiomWorkspace.panes[1].controller.openNote('raw');AxiomWorkspace.panes[1].controller.setMode('pdf');});await ready();
 });
 await check('Render rejects over-limit native paste without changing either duplicate document or saved source',async()=>{
  await left().locator('[data-id=source-tab]').click();const before=await actual();for(const rejected of ['x\n'.repeat(10001),'x'.repeat(2000001)]){await page.evaluate(value=>navigator.clipboard.writeText(value),rejected);await left().locator('[data-id=source-editor]').focus();await page.keyboard.press('Control+a');await page.keyboard.press('Control+v');assert.equal(await actual(),before);assert.equal(await left().locator('[data-id=source-editor]').inputValue(),before);assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getSource()),before);}
  await page.evaluate(()=>AxiomWorkspace.flush());assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(note=>note.id==='raw').source),before);
 });
 await check('Render panes and exact source survive a saved reload',async()=>{await page.evaluate(()=>AxiomWorkspace.flush());await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await ready();assert.equal(await actual(),source);assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'render');assert.deepEqual(await page.evaluate(()=>AxiomWorkspace.panes.map(p=>p.controller.getSyncIdentity().kind)),['render','render']);});
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors,network},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,network,error:error.stack},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
