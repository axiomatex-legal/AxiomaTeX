import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real Chromium keyboard, mouse selection, composition and protected-Live tests.
 * Typesetting is covered by the app/engine integration harnesses. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_EDITOR_ASSIST_OUTPUT||path.join(project,'tests/v15-editor-assist'));
fs.mkdirSync(output,{recursive:true});
const html=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-assist.css"><style>body{display:block;overflow:auto;padding:20px}.surface{width:700px;margin:12px 0;border:1px solid #aaa}.editor-scroll{height:210px;min-height:0}.live-editor{min-height:100%;padding:15px}.source-editor{height:190px;min-height:0;padding:15px}.tools{display:flex;gap:8px;padding:8px}.status{padding:8px}#outside{position:fixed;right:20px;top:20px}</style><button id="outside">Outside</button><section class="surface"><div class="tools"><button data-wrap="textbf">Bold</button><button data-wrap="textit">Italic</button><button data-wrap="enumerate">Enumerate</button></div><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div></div><div id="live-status" class="status editor-position"></div></section><section class="surface"><textarea id="source" class="source-editor" spellcheck="false"></textarea><div id="source-status" class="status editor-position"></div></section><script type="module">import{LiveEditor}from'/editor.mjs';import{bindTextareaAssist,editorStatusText}from'/editor-assist.mjs';import{snippetInsertion}from'/snippets.mjs';window.calls={changes:[],renders:0};window.editor=new LiveEditor(document.querySelector('#live'),{onChange:v=>calls.changes.push(v),onNeedRender:()=>calls.renders++,onStatus:s=>document.querySelector('#live-status').textContent=editorStatusText(s)});window.source=document.querySelector('#source');window.sourceAssist=bindTextareaAssist(source,{onStatus:s=>document.querySelector('#source-status').textContent=editorStatusText(s)});let previous='',history=[];source.addEventListener('input',()=>{history.push(previous);previous=source.value});source.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='z'){e.preventDefault();const old=history.pop();if(old!==undefined){source.value=old;previous=old;source.setSelectionRange(old.length,old.length);sourceAssist.refresh()}}});window.setSource=v=>{source.value=v;previous=v;history=[];sourceAssist.reset();source.focus();source.setSelectionRange(v.length,v.length)};let captured;for(const button of document.querySelectorAll('[data-wrap]')){button.addEventListener('pointerdown',e=>{captured=editor.selection();e.preventDefault()});button.addEventListener('click',()=>{const range=captured||editor.selection(),plan=snippetInsertion(button.dataset.wrap,editor.selectedText(range));editor.replaceRange(range,plan.text,plan)})}window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
  const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1000,height:780}}),checks=[],errors=[];page.on('pageerror',error=>errors.push(error.stack||String(error)));
const check=async(name,run)=>{const data=await run();checks.push({name,ok:true,...data});console.log('PASS '+name);};
const setLive=value=>page.evaluate(value=>{document.querySelector('#outside').focus();editor.setSource(value);editor.revealRange({start:value.length,end:value.length})},value);
const liveSource=()=>page.evaluate(()=>editor.source),textSource=()=>page.evaluate(()=>source.value);
const setText=value=>page.evaluate(value=>setSource(value),value);
const exactLive=async value=>{assert.equal(await liveSource(),value);assert.equal(await page.evaluate(()=>editor.serialize()),value);};
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  for(const mode of ['Live','Source']) {
    const set=mode==='Live'?setLive:setText,value=mode==='Live'?liveSource:textSource;
    await check(mode+': dollar promotion and generated closers survive ordinary keyboard input',async()=>{
      await set('');await page.keyboard.type('$$');assert.equal(await value(),'$$$$');await page.keyboard.type('E=mc^2$$');assert.equal(await value(),'$$E=mc^2$$');
      await page.keyboard.type(' after');assert.equal(await value(),'$$E=mc^2$$ after');
    });
    await check(mode+': environment completion adds a blank indented line and closing syntax',async()=>{
      await set('  ');await page.keyboard.type('\\begin{align*}');assert.equal(await value(),'  \\begin{align*}');await page.keyboard.press('Enter');assert.equal(await value(),'  \\begin{align*}\n    \n  \\end{align*}');
      await page.keyboard.type('x&=y');assert.equal(await value(),'  \\begin{align*}\n    x&=y\n  \\end{align*}');
      await page.keyboard.press('Enter');await page.keyboard.type('z&=w');assert.equal(await value(),'  \\begin{align*}\n    x&=y\n    z&=w\n  \\end{align*}');
    });
    await check(mode+': Enter completion is one undoable edit and accepts optional headers',async()=>{
      await set('\\begin{equation*}');await page.keyboard.press('Enter');assert.equal(await value(),'\\begin{equation*}\n  \n\\end{equation*}');await page.keyboard.press('Control+z');assert.equal(await value(),'\\begin{equation*}');
      await set('\\begin{block}<2->{Result}');await page.keyboard.press('Enter');assert.equal(await value(),'\\begin{block}<2->{Result}\n  \n\\end{block}');await page.keyboard.type('Text');assert.equal(await value(),'\\begin{block}<2->{Result}\n  Text\n\\end{block}');
    });
    await check(mode+': existing closing syntax is not duplicated on Enter',async()=>{
      await set('\\begin{proof}\\end{proof}');await page.evaluate(mode=>{if(mode==='Live')editor.revealRange({start:13,end:13});else{source.focus();source.setSelectionRange(13,13)}},mode);await page.keyboard.press('Enter');assert.equal(await value(),'\\begin{proof}\n  \n\\end{proof}');
      await set('% \\begin{proof}');await page.keyboard.press('Enter');assert.equal(await value(),'% \\begin{proof}\n');
    });
    await check(mode+': brace and left/right pair entry does not duplicate typed closing delimiters',async()=>{
      await set('');await page.keyboard.type('$\\left(\\frac{a}{b}\\right)$');assert.equal(await value(),'$\\left(\\frac{a}{b}\\right)$');
      await set('');await page.keyboard.type('\\[');await page.keyboard.press('Backspace');assert.equal(await value(),'');
    });
    await check(mode+': Tab/Shift+Tab selection indentation is one undoable action',async()=>{
      await set('one\ntwo\nthree');await page.keyboard.press('Control+a');await page.keyboard.press('Tab');assert.equal(await value(),'  one\n  two\n  three');
      await page.keyboard.press('Control+z');assert.equal(await value(),'one\ntwo\nthree');await page.keyboard.press('Control+a');await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');assert.equal(await value(),'one\ntwo\nthree');
    });
    await check(mode+': typed comments and escaped currency remain literal',async()=>{
      await set('');await page.keyboard.type('% equation $ and \\begin{proof}');assert.equal(await value(),'% equation $ and \\begin{proof}');
      await set('');await page.keyboard.type('Price \\$5');assert.equal(await value(),'Price \\$5');
    });
  }
  await check('Live: mouse-selected words wrap with each newly added toolbar shortcut',async()=>{
    for(const id of ['textbf','textit','enumerate']) {
      await setLive('computer');const point=await page.evaluate(()=>{const node=editor.el.firstChild,r=document.createRange();r.selectNodeContents(editor.el);const rect=r.getBoundingClientRect();return {x:rect.x+35,y:rect.y+rect.height/2}});
      await page.mouse.click(point.x,point.y,{clickCount:2});assert.equal(await page.evaluate(()=>getSelection().toString()),'computer');
      await page.locator('[data-wrap="'+id+'"]').click();const expected=id==='enumerate'?'\\begin{enumerate}\n  \\item computer\n\\end{enumerate}\n':'\\'+id+'{computer}';await exactLive(expected);assert.equal(await page.evaluate(()=>getSelection().toString()),'computer');
    }
  });
  await check('Live: multiline indentation preserves hidden preamble, packages, postlude and undo',async()=>{
    const preamble='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}',body='one\ntwo',postlude='\\end{document}';await setLive(preamble+body+postlude);await page.keyboard.press('Control+a');await page.keyboard.press('Tab');await exactLive(preamble+'  one\n  two'+postlude);
    await page.keyboard.press('Control+z');await exactLive(preamble+body+postlude);
    assert.equal(await page.locator('#live [data-source-hidden]:visible').count(),0);
  });
  await check('Live: typing a generated environment in a full document keeps its protected setup intact',async()=>{
    const preamble='\\documentclass{article}\n\\begin{document}',postlude='\\end{document}';await setLive(preamble+postlude);
    await page.keyboard.type('\\begin{proof}');await page.keyboard.press('Enter');await page.keyboard.type('Body');await exactLive(preamble+'\\begin{proof}\n  Body\n\\end{proof}'+postlude);
  });
  await check('Live: paste and IME are never expanded into accidental duplicate delimiters',async()=>{
    await setLive('');await page.evaluate(()=>{const data=new DataTransfer();data.setData('text/plain','$x$ \\begin{proof}OK\\end{proof}');editor.el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))});await exactLive('$x$ \\begin{proof}OK\\end{proof}');
    await setLive('');await page.evaluate(()=>{editor.el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const e=new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertCompositionText',data:'日本語$',isComposing:true});editor.el.dispatchEvent(e);if(e.defaultPrevented)throw Error('Composition was intercepted');editor.el.textContent='日本語$';const r=document.createRange();r.selectNodeContents(editor.el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);editor.el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'日本語$'}));});await exactLive('日本語$');
  });
  await check('Source: line/column/depth reflects tab stops and keyboard focus can leave the editor',async()=>{
    await setText('line\n    value');assert.equal(await page.locator('#source-status').textContent(),'Ln 2 · Col 10 · Depth 2');await page.keyboard.press('Escape');await page.keyboard.press('Tab');assert.notEqual(await page.evaluate(()=>document.activeElement.id),'source');
  });
  await setLive('\\begin{enumerate}\n  \\item First observation\n  \\item Second observation\n\\end{enumerate}');await setText('\\begin{align*}\n  E &= mc^2\\\\\n  p &= mv\n\\end{align*}');await page.screenshot({path:path.join(output,'editor-assistance.png')});assert.deepEqual(errors,[]);
} catch(error) {checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally {fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
