import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import {longRenderDocument} from './render-performance-fixture-v30.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';

const project=path.resolve(process.env.AXIOM_RENDER_BENCH_PROJECT||fileURLToPath(new URL('../',import.meta.url)));
const assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_RENDER_BENCH_OUTPUT||path.join(project,'tests/v30-render-bulk-input'));fs.mkdirSync(output,{recursive:true});
const source=String.raw`\documentclass{article}
\begin{document}
Initial document.
\end{document}`,vault={schemaVersion:1,activeId:'render-long',notes:[{id:'render-long',kind:'render',sharedLatexMode:'local',title:'Long research manuscript',source}],settings:{fontSize:21,preamble:'',workspaceMode:'render',renderActiveId:'render-long',renderWorkspace:{orientation:'horizontal',panes:[{id:'long-source',type:'render-editor',noteId:'render-long',mode:'source',size:1,zoom:1}]}}};
const bootstrap=`import {Typesetter} from '/typesetter.mjs';
window.__renderBench={started:performance.now(),documents:[],fragments:[],longTasks:[]};
try{new PerformanceObserver(list=>{for(const entry of list.getEntries())window.__renderBench.longTasks.push({start:entry.startTime,duration:entry.duration});}).observe({entryTypes:['longtask']});}catch{}
const originalDocument=Typesetter.prototype.document,originalFragments=Typesetter.prototype.fragmentImages;
Typesetter.prototype.document=async function(source,options={}){const row={start:performance.now(),plainReady:null};window.__renderBench.documents.push(row);const callback=options.onDocumentReady;const result=await originalDocument.call(this,source,{...options,onDocumentReady:r=>{row.plainReady=performance.now();return callback?.(r);}});row.end=performance.now();row.ok=result.status===0;row.navigation=!!result.navigation;row.pdfBytes=result.pdf?.length||0;return result;};
Typesetter.prototype.fragmentImages=async function(tokens,...args){const row={start:performance.now(),count:tokens.length};window.__renderBench.fragments.push(row);try{return await originalFragments.call(this,tokens,...args);}finally{row.end=performance.now();}};
await import('/workspace.mjs');`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/benchmark-start.mjs'){res.setHeader('Content-Type','text/javascript');res.end(bootstrap);return;}
  const file=path.resolve(assets,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');if(file.endsWith('/index.html'))res.end(fs.readFileSync(file,'utf8').replace('src="workspace.mjs"','src="benchmark-start.mjs"'));else fs.createReadStream(file).pipe(res);
});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']}),context=await browser.newContext({viewport:{width:1440,height:980},reducedMotion:'reduce'}),page=await context.newPage(),errors=[],network=[];
const origin='http://127.0.0.1:'+server.address().port;page.on('pageerror',error=>errors.push(error.stack));await context.route('**/*',route=>{if(route.request().url().startsWith(origin)||/^(?:data|blob):/.test(route.request().url()))route.continue();else{network.push(route.request().url());route.abort();}});
await context.addInitScript(vault=>localStorage.setItem('axiom-vault-v1',JSON.stringify(vault)),vault);
const report={project,lines:source.split('\n').length,characters:source.length,runs:[],errors,network};
const checks=[];const expectedInitial=source,large=longRenderDocument();
const check=async(name,run)=>{const result=await run();checks.push({name,ok:true,...result});console.log('PASS '+name);};
const editor=page.locator('[data-id=source-editor]').first();
const current=()=>page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource());
const waitSource=expected=>page.waitForFunction(expected=>AxiomWorkspace.panes[0].controller.getSource()===expected,expected);
try{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
  await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.AxiomWorkspace?.panes?.[0]?.controller);
  await page.waitForFunction(()=>document.querySelector('[data-id=compile-status]')?.dataset.state==='ready');
  await page.evaluate(()=>{window.inputRecords=[];document.querySelector('[data-id=source-editor]').addEventListener('input',event=>inputRecords.push({type:event.inputType,edit:event.axiomaSourceEdit,immutable:!!event.axiomaSourceEdit&&Object.isFrozen(event.axiomaSourceEdit)}));});
  await check('A real native bulk insertion preserves the complete 8,977-line document in one host transaction',async()=>{
    const start=performance.now();await editor.fill(large);await waitSource(large);
    assert.equal(await editor.inputValue(),large);
    const rows=await page.evaluate(()=>inputRecords);assert.equal(rows.length,1);assert.equal(rows[0].immutable,true);assert.deepEqual(rows[0].edit,{start:0,end:expectedInitial.length,text:large});
    return {dispatchMs:performance.now()-start,characters:large.length,lines:large.split('\n').length};
  });
  await check('App Source undo and redo restore the entire bulk edit exactly',async()=>{
    await editor.press('Control+z');await waitSource(expectedInitial);assert.equal(await editor.inputValue(),expectedInitial);
    await editor.press('Control+Shift+z');await waitSource(large);assert.equal(await editor.inputValue(),large);
  });
  const start=large.indexOf('Paragraph 1.1.'),end=start+120;
  const pasted=('A clipboard replacement preserves mathematics $x^2$ and the full selected range. '+ 'Exact text. '.repeat(6)+'\r\n').repeat(300),normalized=pasted.replace(/\r\n?/g,'\n'),replaced=large.slice(0,start)+normalized+large.slice(end);
  await check('Actual clipboard paste replaces the selected range, normalizes CRLF, and keeps the precise caret',async()=>{
    await page.evaluate(text=>navigator.clipboard.writeText(text),pasted);
    await editor.evaluate((el,{start,end})=>{el.focus();el.setSelectionRange(start,end);},{start,end});
    await editor.press('Control+v');await waitSource(replaced);assert.equal(await editor.inputValue(),replaced);
    const selected=await editor.evaluate(el=>({start:el.selectionStart,end:el.selectionEnd}));assert.deepEqual(selected,{start:start+normalized.length,end:start+normalized.length});
    const row=await page.evaluate(()=>inputRecords.at(-1));assert.equal(row.type,'insertFromPaste');assert.equal(row.immutable,true);assert.deepEqual(row.edit,{start,end,text:normalized});
  });
  await check('Replacing a selected range by paste is one undoable edit',async()=>{
    await editor.press('Control+z');await waitSource(large);await editor.press('Control+Shift+z');await waitSource(replaced);
  });
  await check('A bulk insertion exceeding the 10,000-line limit retains the previous source and history',async()=>{
    const tooMany='x\n'.repeat(10001);await editor.fill(tooMany);assert.equal(await current(),replaced);assert.equal(await editor.inputValue(),replaced);
    await editor.press('Control+z');await waitSource(large);
  });
  await check('A short CR-only clipboard paste uses the same bulk transaction and normalizes line endings',async()=>{
    const shortCR='carriage return row\r'.repeat(300),normalizedCR=shortCR.replace(/\r/g,'\n');
    await page.evaluate(text=>navigator.clipboard.writeText(text),shortCR);await editor.press('Control+a');await editor.press('Control+v');await waitSource(normalizedCR);assert.equal(await editor.inputValue(),normalizedCR);
    const row=await page.evaluate(()=>inputRecords.at(-1));assert.equal(row.type,'insertFromPaste');assert.equal(row.immutable,true);assert.equal(row.edit.text,normalizedCR);
    await editor.press('Control+z');await waitSource(large);
  });
  await check('Composition, read-only fields, cancelled input, and default preamble binders retain native behavior',async()=>{
    const result=await page.evaluate(async()=>{
      const {bindTextareaAssist}=await import('/editor-assist.mjs'),payload='y'.repeat(40000),rows=[];
      for(const kind of ['default','composition','readOnly','disabled','cancelled']){
        const el=document.createElement('textarea');document.body.append(el);el.value='unchanged';const binding=bindTextareaAssist(el,kind==='default'?{}:{bulkInput:true});
        if(kind==='composition')el.dispatchEvent(new CompositionEvent('compositionstart'));
        if(kind==='readOnly')el.readOnly=true;if(kind==='disabled')el.disabled=true;
        const event=new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertText',data:payload,isComposing:kind==='composition'});if(kind==='cancelled')event.preventDefault();
        el.dispatchEvent(event);rows.push({kind,value:el.value,prevented:event.defaultPrevented});binding.destroy();el.remove();
      }return rows;
    });
    for(const row of result){assert.equal(row.value,'unchanged');assert.equal(row.prevented,row.kind==='cancelled');}
  });
  await check('No JavaScript error or external resource is introduced',async()=>{assert.deepEqual(errors,[]);assert.deepEqual(network,[]);});
}catch(error){report.error=String(error.stack).slice(0,1800);console.error(report.error);process.exitCode=1;}
finally{report.checks=checks;fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
