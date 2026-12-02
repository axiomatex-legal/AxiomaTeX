/** Actual Chromium coverage for source-accurate gutters and persisted toolbar
 * workflows. No TeX/network mock participates in these editor-only assertions. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright-core'));
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_EDITOR_UI_OUTPUT||path.join(project,'tests/v19-editor-ui'));
fs.mkdirSync(output,{recursive:true});
fs.rmSync(path.join(output,'failure.png'),{force:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/workspace.css"><link rel="stylesheet" href="/editor-assist.css"><link rel="stylesheet" href="/editor-gutters.css">
<style>body{display:block;padding:20px;overflow:auto}.surface{width:680px;border:1px solid #bcc7bf;border-radius:7px}.editor-scroll{height:300px;min-height:0;flex:none}.live-editor{min-height:100%}.source-editor{height:300px;min-height:0}.status{padding:8px;font-size:12px}.surface.narrow{width:380px}#outside{position:fixed;right:20px;top:20px}.label{font:15px Arial;padding:12px}</style>
<button id="outside">Outside</button><section id="root" class="surface pane-body"><div class="label">AxiomaTeX editor verification</div><div class="formula-tools"><button data-insert="inline">old inline</button><button id="image">Image +</button><button id="undo">Undo</button></div><div id="viewport" class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea id="source" class="source-editor" spellcheck="false" hidden></textarea></div><div id="status" class="status editor-position"></div></section>
<script type="module">
import{LiveEditor}from'/editor.mjs';import{bindTextareaAssist,editorStatusText}from'/editor-assist.mjs';import{createEditorGutters}from'/editor-gutters.mjs';import{createShortcutManager}from'/shortcut-manager.mjs';import{analyzeLiveSource}from'/live-source.mjs';
window.mode='live';window.vaultToken='vault-one';window.noteId='note-one';window.frameId=undefined;window.lastSourceRange={start:0,end:0};window.messages=[];window.failSave=false;window.changes=[];
window.editor=new LiveEditor(document.querySelector('#live'),{onChange:v=>{changes.push(v)},onNeedRender:()=>{},onStatus:s=>document.querySelector('#status').textContent=editorStatusText(s)});
window.source=document.querySelector('#source');window.viewport=document.querySelector('#viewport');
window.sourceAssist=bindTextareaAssist(source,{onStatus:s=>{if(mode==='source')document.querySelector('#status').textContent=editorStatusText(s)}});
for(const type of ['select','keyup','pointerup','input'])source.addEventListener(type,()=>{lastSourceRange={start:source.selectionStart,end:source.selectionEnd}});
window.context=()=>{const value=mode==='source'?source.value:editor.source,selection=mode==='source'?{start:source.selectionStart,end:source.selectionEnd}:editor.selection()||editor.statusSelection;return{noteId,frameId,vaultToken,source:value,selection,mode,selectedText:mode==='source'?value.slice(selection.start,selection.end):editor.selectedText(selection)}};
const subscribers=new Set();window.store={current:{settings:{}},save(){if(failSave)return false;localStorage.setItem('shortcuts-test',JSON.stringify(this.current));for(const callback of subscribers)callback();return true},subscribe(callback){subscribers.add(callback);return()=>subscribers.delete(callback)},notify(){for(const callback of subscribers)callback()}};
const restore=range=>{if(mode==='source'){source.focus();source.setSelectionRange(range.start,range.end)}else{editor.el.focus();editor.restore(range)}};
window.mountManager=()=>createShortcutManager({root:document.querySelector('#root'),store,paneId:'test-pane',getContext:context,restoreSelection:restore,onError:message=>messages.push(message),applyInsertion:(ctx,plan)=>{if(ctx.source!==context().source)return false;if(mode==='source'){source.setRangeText(plan.text,ctx.selection.start,ctx.selection.end);source.focus();source.setSelectionRange(ctx.selection.start+plan.selectionStart,ctx.selection.start+plan.selectionEnd);source.dispatchEvent(new InputEvent('input',{bubbles:true}));}else editor.replaceRange(ctx.selection,plan.text,plan);return true}});
window.manager=mountManager();window.gutters=createEditorGutters({sourceElement:source,liveEditor:editor,viewport,getSource:()=>editor.source,getMode:()=>mode,getSelection:()=>editor.selection()||editor.statusSelection});
window.setEditor=(value,nextMode='source',caret=value.length)=>{document.querySelector('#outside').focus();mode=nextMode;source.hidden=mode!=='source';editor.el.hidden=mode!=='live';viewport.scrollTop=0;source.scrollTop=0;if(mode==='source'){source.value=value;source.focus();source.setSelectionRange(caret,caret);sourceAssist.reset()}else{editor.cache.clear();editor.setSource(value);editor.el.focus();editor.restore({start:caret,end:caret});editor.updateStatus()}gutters.refresh()};
window.cacheMath=()=>{for(const token of analyzeLiveSource(editor.source,'',editor.renderContext()).tokens)if(token.type!=='text'&&token.complete&&!token.hidden)editor.cache.set(token.renderKey,{url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="65"><rect width="180" height="65" fill="#e5eee9"/><text x="12" y="40" font-size="24">a = b, c = d</text></svg>'),widthEm:8,heightEm:3});editor.paint(null);gutters.refresh()};
window.drawCount=0;new MutationObserver(()=>drawCount++).observe(document.querySelector('.editor-gutter-overlay'),{childList:true});
window.ready=true;
</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res)});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:process.env.AXIOM_TEST_CHROMIUM||'/tmp/axiom-v19-browsers/chrome-headless-shell-linux64/chrome-headless-shell',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1040,height:780}}),checks=[],errors=[];
page.on('pageerror',error=>errors.push(error.stack||String(error)));
const stable=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name)};
const set=async(value,mode='source',caret=value.length)=>{await page.evaluate(({value,mode,caret})=>setEditor(value,mode,caret),{value,mode,caret});await stable()};
const openMore=async()=>{if(!await page.locator('.shortcut-menu').evaluate(node=>node.matches(':popover-open')))await page.locator('.shortcut-more').click()};
const clickShortcut=async(id)=>{await openMore();await page.locator('.shortcut-menu [data-shortcut-id="'+id+'"]').click()};
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>document.fonts.ready);
  await check('Source gutter counts logical wrapped lines and shows actual indentation guides',async()=>{
    await set('    '+('wrapped prose '.repeat(12))+'\n  second\n    third\n', 'source',4);
    const result=await page.evaluate(()=>({lines:[...document.querySelectorAll('.editor-gutter-number')].map(el=>({line:Number(el.dataset.line),top:parseFloat(el.style.top)})),guides:[...document.querySelectorAll('.editor-indent-guide')].map(el=>({line:Number(el.dataset.line),depth:Number(el.dataset.depth)})),current:document.querySelector('.editor-gutter-overlay').dataset.currentLine,lineHeight:parseFloat(getComputedStyle(source).lineHeight)}));
    assert.deepEqual(result.lines.map(item=>item.line),[1,2,3,4]);assert.ok(result.lines[1].top-result.lines[0].top>result.lineHeight*2);assert.equal(result.current,'1');assert.deepEqual(result.guides.filter(item=>item.line===1).map(item=>item.depth),[1,2]);
    await page.screenshot({path:path.join(output,'source-wrapped-guides.png')});
  });
  await check('Gutter redraw settles without a viewport style MutationObserver feedback loop',async()=>{
    await stable();const before=await page.evaluate(()=>drawCount);await stable();await stable();assert.equal(await page.evaluate(()=>drawCount),before);
  });
  await check('Source revealOffset finds wrapped continuations and deep lines without changing selection',async()=>{
    const value=Array.from({length:260},(_,i)=>'  '+i+' '+('wrapped prose '.repeat(i%3===0?10:1))).join('\n');await set(value,'source',0);
    const result=await page.evaluate(()=>{const target=source.value.indexOf('  250 ')+8;source.setSelectionRange(target,target+3);const success=gutters.revealOffset(target);return {success,target,selection:[source.selectionStart,source.selectionEnd],scrollTop:source.scrollTop}});await stable();
    assert.equal(result.success,true);assert.deepEqual(result.selection,[result.target,result.target+3]);assert.ok(result.scrollTop>1000);assert.ok(await page.locator('.editor-gutter-number[data-line="251"]').count());
    const back=await page.evaluate(()=>{gutters.revealOffset(3);return source.scrollTop});assert.equal(back,0);
  });
  await check('Resize and font zoom recalculate line geometry without altering source or caret',async()=>{
    const value='    '+('long words '.repeat(16))+'\n  after';await set(value,'source',9);
    const before=await page.locator('.editor-gutter-number[data-line="2"]').evaluate(node=>parseFloat(node.style.top));
    await page.evaluate(()=>{document.querySelector('#root').classList.add('narrow');document.querySelector('#root').style.setProperty('--pane-zoom','1.4')});await stable();
    assert.equal(await page.evaluate(()=>source.value),value);assert.equal(await page.evaluate(()=>source.selectionStart),9);assert.ok(await page.locator('.editor-gutter-number[data-line="2"]').evaluate(node=>parseFloat(node.style.top))>before);
    await page.evaluate(()=>{document.querySelector('#root').classList.remove('narrow');document.querySelector('#root').style.setProperty('--pane-zoom','1')});await stable();
  });
  await check('Live footer and gutter retain absolute lines across a protected preamble',async()=>{
    const value='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n  first\n    second\n\\end{document}';const caret=value.indexOf('second')+3;await set(value,'live',caret);
    assert.match(await page.locator('#status').textContent(),/^Ln 5 · Col 8 · Depth 2$/);assert.equal(await page.locator('.editor-gutter-overlay').getAttribute('data-current-line'),'5');assert.equal(await page.locator('.editor-gutter-number[data-line="5"]').count(),1);assert.equal(await page.locator('.editor-indent-guide[data-line="5"]').count(),2);
    const unchanged=await page.evaluate(()=>({value:editor.source,serialized:editor.serialize(),selection:editor.selection()}));assert.equal(unchanged.value,value);assert.equal(unchanged.serialized,value);assert.deepEqual(unchanged.selection,{start:caret,end:caret});
  });
  await check('Rendered multiline atoms retain source line ranges; later prose keeps its true number',async()=>{
    const value='Intro\n\\begin{align*}\n    a &= b\\\\\n    c &= d\n\\end{align*}\n  Following text';await set(value,'live',0);await page.evaluate(()=>cacheMath());await stable();
    const range=await page.locator('.editor-gutter-number[data-line-end="5"]').first().getAttribute('data-line');assert.equal(range,'2');assert.equal(await page.locator('.editor-gutter-number[data-line="6"]').count(),1);
    assert.equal(await page.evaluate(()=>editor.serialize()),value);await page.screenshot({path:path.join(output,'live-rendered-line-range.png')});
  });
  await check('Live keeps the last empty editable line before a hidden document postlude',async()=>{
    const value='\\documentclass{article}\n\\begin{document}\ntext\n\\end{document}\n';
    await set(value,'live',value.indexOf('\\end{document}'));
    assert.equal(await page.locator('.editor-gutter-number[data-line="4"]').count(),1);
    assert.equal(await page.locator('.editor-gutter-overlay').getAttribute('data-current-line'),'4');
    const empty='\\documentclass{article}\n\\begin{document}\\end{document}\n';await set(empty,'live',empty.indexOf('\\end{document}'));
    assert.equal(await page.locator('.editor-gutter-number').first().getAttribute('data-line'),'2');
  });
  await check('Live atom selection, composition, and gutter redraw never rewrite selected source',async()=>{
    await set('line\n    computer','live',9);await page.evaluate(()=>{editor.restore({start:9,end:17});gutters.refresh()});await stable();assert.equal(await page.evaluate(()=>getSelection().toString()),'computer');
    await page.evaluate(()=>{editor.el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));gutters.refresh();editor.el.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertCompositionText',data:'日本語',isComposing:true}));});await stable();assert.equal(await page.evaluate(()=>editor.source),'line\n    computer');
    await page.evaluate(()=>editor.el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));await stable();assert.equal(await page.evaluate(()=>editor.source),'line\n    computer');
  });
  for(const mode of ['source','live'])await check(mode+': equation* and Bold shortcuts preserve mouse-selected content',async()=>{
    await set('computer',mode,0);
    const field=page.locator(mode==='source'?'#source':'#live');await field.dblclick({position:{x:86,y:32}});
    // Textarea selection is native; contenteditable selection uses DOM Ranges.
    assert.equal(await page.evaluate(()=>context().selectedText),'computer');await clickShortcut('equation-star');
    assert.equal(await page.evaluate(()=>context().source),'\\begin{equation*}\ncomputer\n\\end{equation*}\n');assert.equal(await page.evaluate(()=>context().selectedText),'computer');
    await page.locator('.shortcut-primary [data-shortcut-id="textbf"]').click();assert.equal(await page.evaluate(()=>context().source),'\\begin{equation*}\n\\textbf{computer}\n\\end{equation*}\n');
  });
  await check('Custom environment is saved, reloads, wraps selection, and keeps built-in tools available',async()=>{
    await set('selected words','source',0);await page.evaluate(()=>source.setSelectionRange(0,14));await openMore();await page.locator('.shortcut-manage').click();await page.locator('[data-shortcut-add]').click();await page.locator('[data-shortcut-label]').fill('Proposition');await page.locator('[data-shortcut-kind]').selectOption('environment');await page.locator('[data-shortcut-environment]').fill('proposition');await page.locator('[data-shortcut-placement]').selectOption('primary');await page.locator('.shortcut-manager-form [type="submit"]').click();
    const id=await page.locator('.shortcut-primary button').filter({hasText:'Proposition'}).getAttribute('data-shortcut-id');assert.ok(id.startsWith('custom-'));
    await page.evaluate(()=>{manager.dispose();store.current=JSON.parse(localStorage.getItem('shortcuts-test'));manager=mountManager();source.focus();source.setSelectionRange(0,14)});await page.locator('.shortcut-primary [data-shortcut-id="'+id+'"]').click();assert.equal(await page.evaluate(()=>source.value),'\\begin{proposition}\n  selected words\n\\end{proposition}\n');assert.equal(await page.evaluate(()=>context().selectedText),'selected words');assert.equal(await page.locator('#image').count(),1);assert.equal(await page.locator('#undo').count(),1);
  });
  await check('Footnote dialog retains selected prose, inserts after it, and cancels without editing',async()=>{
    await set('my statement','source',0);await page.evaluate(()=>source.setSelectionRange(3,12));await clickShortcut('footnote');await page.locator('[data-footnote-text]').fill('See $x=1$.');await page.locator('.shortcut-footnote-dialog [type="submit"]').click();assert.equal(await page.evaluate(()=>source.value),'my statement\\footnote{See $x=1$.}');
    await set('untouched','live',3);await clickShortcut('footnote');await page.locator('.shortcut-footnote-dialog [data-footnote-close]').last().click();await stable();assert.equal(await page.evaluate(()=>editor.source),'untouched');assert.deepEqual(await page.evaluate(()=>editor.selection()),{start:3,end:3});
  });
  await check('Shortcut dialogs reject concurrent vault changes and roll back failed saves',async()=>{
    await openMore();await page.locator('.shortcut-manage').click();await page.locator('[data-shortcut-label]').fill('Changed inline');await page.evaluate(()=>{vaultToken='another-vault'});await page.locator('.shortcut-manager-form [type="submit"]').click();assert.match(await page.locator('[data-shortcut-error]').textContent(),/vault changed/);await page.locator('.shortcut-manager-form [data-shortcut-close]').last().click();
    const old=await page.evaluate(()=>JSON.stringify(store.current.settings.latexShortcuts));await openMore();await page.locator('.shortcut-manage').click();await page.locator('[data-shortcut-label]').fill('Unsaved');await page.evaluate(()=>{failSave=true});await page.locator('.shortcut-manager-form [type="submit"]').click();assert.match(await page.locator('[data-shortcut-error]').textContent(),/could not be saved/);assert.equal(await page.evaluate(()=>JSON.stringify(store.current.settings.latexShortcuts)),old);await page.locator('.shortcut-manager-form [data-shortcut-close]').last().click();
  });
  await check('PDF mode hides the entire line gutter and teardown removes its mirror',async()=>{
    await page.evaluate(()=>{mode='pdf';editor.el.hidden=true;source.hidden=true;gutters.refresh()});await stable();assert.equal(await page.locator('.editor-gutter-overlay').isVisible(),false);await page.evaluate(()=>gutters.destroy());assert.equal(await page.locator('.editor-gutter-mirror').count(),0);
  });
  assert.deepEqual(errors,[]);
} catch(error){checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally{fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
