import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.join(project,'tests/v15-language-browser');fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><style>body{display:block;padding:24px}.note-pane{height:700px;width:1100px;max-width:100%;}.formula-tools{min-height:44px}.language-editor-layout{min-height:0}.source-editor{height:100%}.editor-scroll{min-height:0}</style>
<section class="note-pane"><div class="formula-tools" role="toolbar"></div><div data-id="editor-scroll" class="editor-scroll"><div data-id="live-editor" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea data-id="source-editor" class="source-editor" spellcheck="false" hidden></textarea></div></section>
<script type="module">
import{LiveEditor}from'/editor.mjs';import{createLanguageTools}from'/language-tools.mjs';import{languageContextMatches}from'/language-core.mjs';
const root=document.querySelector('.note-pane'),textarea=document.querySelector('textarea');window.state={noteId:'note',vaultToken:'vault',frameId:undefined,source:'',selection:{start:0,end:0},mode:'live'};
window.editor=new LiveEditor(document.querySelector('.live-editor'),{onChange:value=>{state.source=value;tools.refresh();},onNeedRender:()=>{}});
function context(){let range;if(state.mode==='source'&&document.activeElement===textarea)range={start:textarea.selectionStart,end:textarea.selectionEnd};else if(state.mode==='live')range=editor.selection();if(range)state.selection=range;return{...state,selection:{...state.selection},selectedText:state.mode==='live'?editor.selectedText(state.selection):state.source.slice(state.selection.start,state.selection.end)}}
window.context=context;
window.tools=createLanguageTools({root,getContext:context,replaceSource:(range,text,captured)=>{
 if(!languageContextMatches(captured,context()))return false;
 if(state.mode==='live'){state.selection=editor.replaceRange(range,text);state.source=editor.source;}
 else{state.source=state.source.slice(0,range.start)+text+state.source.slice(range.end);textarea.value=state.source;state.selection={start:range.start+text.length,end:range.start+text.length};}
 return{source:state.source,selection:state.selection};
},restoreSelection:range=>{state.selection=range;if(state.mode==='live')editor.revealRange(range);else{textarea.focus();textarea.setSelectionRange(range.start,range.end)}}});
window.setSource=(source,mode='live')=>{state.source=source;state.mode=mode;state.selection={start:0,end:0};editor.el.hidden=mode!=='live';textarea.hidden=mode!=='source';textarea.value=source;editor.setSource(source);tools.refresh();};
textarea.addEventListener('input',()=>{state.source=textarea.value;tools.refresh()});window.ready=true;
</script>`;
const types={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
 const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);
 if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1200,height:800}}),checks=[],errors=[],requests=[];
page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>requests.push(request.url()));
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const set=(source,mode='live')=>page.evaluate(({source,mode})=>setSource(source,mode),{source,mode});
const tab=name=>page.locator(`[data-language-tab="${name}"]`).click();
const scan=async()=>{await page.evaluate(()=>tools.check());};
const preamble=String.raw`\documentclass{article}
\usepackage{amsmath}
\newcommand{\R}{\mathbb{R}}
\begin{document}
`,tail=String.raw`\end{document}`;
const currentSource=()=>page.evaluate(()=>state.source);
try {
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
 await check('A mouse-selected Live word opens a genuine offline dictionary entry',async()=>{
   await set(preamble+'A computer can calculate. This is teh computre.\n'+tail);
   const box=await page.evaluate(()=>{const start=state.source.indexOf('computer');editor.revealRange({start,end:start+8});const r=getSelection().getRangeAt(0).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}});
   await page.mouse.dblclick(box.x,box.y);assert.equal(await page.evaluate(()=>getSelection().toString()),'computer');
   await page.locator('[data-language-open]').click();await page.waitForFunction(()=>document.querySelector('[data-language-definition]').textContent.includes('machine for performing calculations automatically'));
   assert.equal(await page.locator('.language-tools-panel').isVisible(),true);
   assert.equal(await page.locator('[data-source-hidden]').count(),2);
   await page.screenshot({path:path.join(output,'01-definition.png')});
 });
 await check('Wide drawer reserves space beside the editor without overlapping content',async()=>{
   const boxes=await page.evaluate(()=>{const a=document.querySelector('.editor-scroll').getBoundingClientRect(),b=document.querySelector('.language-tools-panel').getBoundingClientRect();return{right:a.right,left:b.left,width:a.width}});
   assert.ok(boxes.right<=boxes.left+1);assert.ok(boxes.width>500);
 });
 await check('Live correction uses original source offsets and retains hidden document setup',async()=>{
   await tab('spelling');await scan();assert.equal(await page.locator('[data-language-issues] .language-issue').count(),2);
   await page.getByRole('button',{name:'teh',exact:true}).click();await page.locator('[data-language-replace="the"]').click();
   assert.equal(await currentSource(),preamble+'A computer can calculate. This is the computre.\n'+tail);
   assert.equal(await page.evaluate(()=>editor.serialize()),await currentSource());
   assert.equal(await page.locator('[data-source-hidden]').count(),2);
 });
 await check('Source corrections target the highlighted word and preserve surrounding LaTeX',async()=>{
   await set(preamble+String.raw`A \textbf{computre} and $missspeled$.`+tail,'source');await scan();
   assert.equal(await page.locator('.language-issue').count(),1);await page.getByRole('button',{name:'computre',exact:true}).click();
   assert.equal(await page.evaluate(()=>document.querySelector('textarea').value.slice(document.querySelector('textarea').selectionStart,document.querySelector('textarea').selectionEnd)),'computre');
   await page.locator('[data-language-replace="computer"]').click();
   assert.equal(await currentSource(),preamble+String.raw`A \textbf{computer} and $missspeled$.`+tail);
 });
 await check('US and UK variant changes recheck current prose and persist the preference',async()=>{
   await set('The color and colour are consistent.');await scan();
   assert.deepEqual(await page.locator('.language-select-word').allTextContents(),['colour']);
   await page.locator('[data-language-locale]').selectOption('en-GB');await page.waitForFunction(()=>document.querySelector('[data-language-issues]').textContent.includes('color')&&!document.querySelector('[data-language-issues]').textContent.includes('colour'));
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('axiomatex.language.v1')).locale),'en-GB');
 });
 await check('Remembered technical terms stop warnings and can be removed again',async()=>{
   await set('A zzscientificterm appears.');await scan();await page.getByRole('button',{name:'zzscientificterm',exact:true}).click();
   await page.getByRole('button',{name:'Remember this word',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-language-status]').textContent.startsWith('No spelling issues'));
   await page.locator('.language-personal summary').click();await page.getByRole('button',{name:'zzscientificterm ×',exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll('.language-issue').length===1);
 });
 await check('A stale correction cannot overwrite newer edits or a different Beamer frame',async()=>{
   await set('The computre is ready.');await scan();await page.getByRole('button',{name:'computre',exact:true}).click();await page.locator('[data-language-replace="computer"]').waitFor();
   await page.evaluate(()=>{state.frameId='other-frame';state.source='Keep this frame.';editor.setSource(state.source)});
   await page.locator('[data-language-replace="computer"]').click();
   assert.equal(await currentSource(),'Keep this frame.');assert.match(await page.locator('[data-language-error]').innerText(),/note changed/i);
   await page.evaluate(()=>{state.frameId=undefined});
 });
 await check('Right-clicking a selected word opens its dictionary and narrow layout stacks below text',async()=>{
   await set('A computer can calculate.');await page.evaluate(()=>tools.close());
   const box=await page.evaluate(()=>{editor.revealRange({start:2,end:10});const r=getSelection().getRangeAt(0).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}});
   await page.mouse.click(box.x,box.y,{button:'right'});await page.waitForFunction(()=>document.querySelector('[data-language-definition]').textContent.includes('machine for performing calculations automatically'));
   await page.setViewportSize({width:480,height:760});await page.waitForFunction(()=>document.querySelector('.language-editor-layout').classList.contains('language-stacked'));
   const boxes=await page.evaluate(()=>{const a=document.querySelector('.editor-scroll').getBoundingClientRect(),b=document.querySelector('.language-tools-panel').getBoundingClientRect();return{bottom:a.bottom,top:b.top,left:b.left,right:b.right,height:a.height}});
   assert.ok(boxes.bottom<=boxes.top+1);assert.ok(boxes.left>=0&&boxes.right<=480);assert.ok(boxes.height>=200);
   await page.screenshot({path:path.join(output,'02-narrow-dictionary.png')});
 });
 await check('Typing is checked automatically while the English drawer is closed',async()=>{
   await set('A correct sentence.','source');await page.evaluate(()=>tools.close());
   await page.locator('textarea').fill('A definiton is needed.');
   await page.waitForFunction(()=>document.querySelector('[data-language-open]').dataset.languageState==='issues'&&document.querySelector('[data-language-open]').textContent.includes('1'));
   assert.equal(await page.locator('.language-tools-panel').isVisible(),false);
   await page.locator('[data-language-open]').click();
   await page.waitForFunction(()=>document.querySelector('.language-select-word')?.textContent==='definiton');
 });
 await check('Dictionary follows dark colors and custom interface text size',async()=>{
   await page.setViewportSize({width:1200,height:800});
   await page.evaluate(()=>{const s=document.documentElement.style;for(const [key,value] of Object.entries({'--paper':'#222827','--ink':'#ecefe9','--line':'#52615d','--muted':'#b7c5bf','--ui-scale':'1.5'}))s.setProperty(key,value);tools.open('physics')});
   await page.waitForFunction(()=>document.querySelector('[data-language-definition]').textContent.includes('matter and energy'));
   const style=await page.locator('.language-tools-panel').evaluate(node=>{const s=getComputedStyle(node);return{background:s.backgroundColor,color:s.color,size:s.fontSize}});
   assert.deepEqual(style,{background:'rgb(34, 40, 39)',color:'rgb(236, 239, 233)',size:'18px'});
   await page.screenshot({path:path.join(output,'03-dark-custom-size.png')});
 });
 await check('PDF mode closes the drawer and removes the English button immediately',async()=>{
   await page.evaluate(()=>{state.mode='pdf';tools.refresh()});
   assert.equal(await page.locator('.language-tools-panel').isVisible(),false);assert.equal(await page.locator('[data-language-open]').isVisible(),false);
 });
 await check('Definitions and checking use only bundled resources with no note transmission',async()=>{
   assert.equal(errors.length,0,errors.join('\n'));assert.ok(requests.some(url=>url.endsWith('/language-worker.mjs')));
   assert.ok(requests.some(url=>url.endsWith('/language/dictionary/c.json')));
   assert.ok(requests.every(url=>url.startsWith('http://127.0.0.1:')||url.startsWith('blob:')));
   await page.evaluate(()=>tools.dispose());assert.equal(await page.locator('.language-tools-panel').count(),0);assert.equal(await page.locator('.note-pane>.editor-scroll').count(),1);
 });
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,pageErrors:errors,externalRequests:requests.filter(url=>!url.startsWith('http://127.0.0.1:')&&!url.startsWith('blob:')),browser:await browser.version()},null,2)+'\n');
}catch(error){await page.screenshot({path:path.join(output,'FAIL.png')});fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({message:error.stack,checks,pageErrors:errors},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
