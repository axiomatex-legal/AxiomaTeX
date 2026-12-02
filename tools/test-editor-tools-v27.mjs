import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Browser checks for source safety, shared find/replace, completion, IME and
 * bounded syntax painting. Uses a local fixture; no TeX build is required. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_EDITOR_TOOLS_OUTPUT||path.join(project,'tests/v27-editor-tools'));fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-assist.css"><style>body{display:block;overflow:auto;padding:24px}.note-pane{width:760px;margin:12px 0;border:1px solid #aaa}.editor-scroll{height:300px;min-height:0}.live-editor{min-height:100%;padding:18px}.source-editor{height:300px;min-height:0;padding:18px}[hidden]{display:none!important}#outside{position:fixed;right:15px;top:12px}</style><button id="outside">Outside</button><section id="root" class="note-pane"><div id="tools" class="formula-tools"></div><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea id="source" class="source-editor" spellcheck="false" hidden></textarea></div></section><script type="module">import{LiveEditor}from'/editor.mjs';import{bindTextareaAssist}from'/editor-assist.mjs';import{bindTextareaSyntax,bindLiveSyntax,createEditorTools}from'/editor-tools.mjs';window.mode='live';window.noteKey='note-one';window.preamble='';window.source=document.querySelector('#source');window.editor=new LiveEditor(document.querySelector('#live'),{onChange:()=>{},onNeedRender:()=>{},getPreamble:()=>preamble});window.assist=bindTextareaAssist(source);window.sourceSyntax=bindTextareaSyntax(source);window.liveSyntax=editor.syntax||bindLiveSyntax(editor.el,{getSource:()=>editor.source});window.getValue=()=>mode==='source'?source.value:editor.source;window.getRange=()=>mode==='source'?{start:source.selectionStart,end:source.selectionEnd}:editor.selection()||editor.statusSelection;window.tools=createEditorTools({element:document.querySelector('#root'),mount:document.querySelector('#tools'),adapter:{getElement:()=>mode==='source'?source:editor.el,getSource:getValue,getSelection:getRange,replaceRange:(range,text,options)=>{if(mode==='live')return editor.replaceRange(range,text,options);source.setRangeText(text,range.start,range.end,'preserve');source.setSelectionRange(range.start+options.selectionStart,range.start+options.selectionEnd);source.dispatchEvent(new InputEvent('input',{bubbles:true}));return true;},revealRange:range=>{if(mode==='live')editor.revealRange(range);else{source.focus();source.setSelectionRange(range.start,range.end);}},focus:()=>{(mode==='source'?source:editor.el).focus();}},getContextKey:()=>noteKey,getCommandSources:()=>[preamble,getValue()],onSyntaxChange:enabled=>{sourceSyntax.setEnabled(enabled);liveSyntax.setEnabled(enabled)}});window.setEditor=(next,value,position=value.length)=>{tools.closeFind({restoreFocus:false});document.querySelector('#outside').focus();mode=next;source.hidden=mode!=='source';editor.el.hidden=mode!=='live';if(mode==='source'){source.value=value;source.focus();source.setSelectionRange(position,position);assist.reset();sourceSyntax.refresh();}else{editor.setSource(value);editor.revealRange({start:position,end:position});}tools.refresh();};window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1040,height:780}}),checks=[],errors=[];page.on('pageerror',error=>errors.push(error.stack||String(error)));
page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const set=(mode,value,position=value.length)=>page.evaluate(({mode,value,position})=>setEditor(mode,value,position),{mode,value,position});
const value=()=>page.evaluate(()=>getValue());const raw=String.raw;
const waitCount=expected=>page.waitForFunction(text=>document.querySelector('.editor-find-count').textContent===text,expected);
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  for(const mode of ['source','live']) {
    await check(mode+': syntax preserves exact source, selection, and native IME composition',async()=>{
      const text=raw`\section{A} % comment`+'\n'+raw`$x$ \newcommand{\foo}[1]{#1}`;await set(mode,text,4);
      await page.waitForFunction(()=>CSS.highlights.has('axioma-latex-command'));
      const before=await page.evaluate(()=>({source:getValue(),selection:getRange(),nodes:editor.el.childNodes.length}));
      await page.evaluate(()=>tools.setSyntaxEnabled(false));await page.waitForTimeout(60);assert.equal(await value(),text);
      await page.evaluate(()=>tools.setSyntaxEnabled(true));await page.waitForTimeout(60);
      const after=await page.evaluate(()=>({source:getValue(),selection:getRange(),nodes:editor.el.childNodes.length}));assert.deepEqual(after,before);
      await page.evaluate(()=>{const target=mode==='source'?source:editor.el;target.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));target.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',isComposing:true}));});
      assert.equal(await value(),text);assert.equal(await page.locator('.editor-command-popup').isVisible(),false);
      await page.evaluate(()=>{const target=mode==='source'?source:editor.el;target.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));});assert.equal(await value(),text);
    });
    await check(mode+': Ctrl+H replaces all plain matches as one source edit',async()=>{
      await set(mode,'cat Cat scatter cat',0);await page.keyboard.press('Control+h');
      await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('cat');await waitCount('1 / 4');
      await page.getByRole('button',{name:'Match whole words',exact:true}).click();await waitCount('1 / 3');
      await page.getByRole('button',{name:'Match case',exact:true}).click();await waitCount('1 / 2');
      await page.getByRole('textbox',{name:'Replace with',exact:true}).fill('dog');await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('Replaced 2');assert.equal(await value(),'dog Cat scatter dog');
      await page.keyboard.press('Escape');assert.equal(await page.locator('.editor-find-panel').isVisible(),false);
      await page.getByRole('button',{name:'Colors',exact:true}).click();await page.getByRole('button',{name:'Colors',exact:true}).click();
      // Reset flags for the next mode without depending on note-local state.
      await page.evaluate(()=>{for(const button of document.querySelectorAll('.editor-find-flags button'))button.setAttribute('aria-pressed','false');});
    });
    await check(mode+': regex captures, next/previous and invalid regex are safe',async()=>{
      await set(mode,'a12 b34 a56',0);await page.keyboard.press('Control+h');await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('([a-z])(\\d+)');
      await page.getByRole('button',{name:'Use regular expression',exact:true}).click();await waitCount('1 / 3');
      await page.getByRole('textbox',{name:'Find in note',exact:true}).press('Enter');await waitCount('2 / 3');
      await page.getByRole('textbox',{name:'Find in note',exact:true}).press('Shift+Enter');await waitCount('1 / 3');
      await page.getByRole('textbox',{name:'Replace with',exact:true}).fill('$2:$1');await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('Replaced 3');assert.equal(await value(),'12:a 34:b 56:a');
      await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('(');await waitCount('Invalid search');assert.equal(await page.getByRole('button',{name:'Replace all matches',exact:true}).isDisabled(),true);assert.equal(await value(),'12:a 34:b 56:a');await page.keyboard.press('Escape');
      await page.evaluate(()=>{for(const button of document.querySelectorAll('.editor-find-flags button'))button.setAttribute('aria-pressed','false');});
    });
    await check(mode+': replacing the current match advances and stale source cannot be replaced',async()=>{
      await set(mode,'one one one',0);await page.keyboard.press('Control+h');await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('one');await waitCount('1 / 3');
      await page.getByRole('textbox',{name:'Replace with',exact:true}).fill('two');await page.locator('.editor-replace-row').getByRole('button',{name:'Replace',exact:true}).click();await waitCount('1 / 2');assert.equal(await value(),'two one one');
      await page.evaluate(()=>{if(mode==='source')source.value='another source';else editor.setSource('another source');});await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('No matches');assert.equal(await value(),'another source');await page.keyboard.press('Escape');
    });
    await check(mode+': prose and local command completion uses keyboard and preserves argument pairing',async()=>{
      await page.evaluate(()=>preamble=String.raw`\newcommand{\sectioncustom}[1]{#1}\sectioncustom{x}\sectioncustom{y}`);
      await set(mode,'');await page.keyboard.type(raw`\sec`);await page.waitForFunction(()=>!document.querySelector('.editor-command-popup').hidden);
      assert.equal(await page.locator('.editor-command-option').first().locator('code').textContent(),raw`\sectioncustom`);
      await page.keyboard.press('ArrowDown');assert.equal(await page.locator('.editor-command-option[aria-selected=true]').getAttribute('data-index'),'1');await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Tab');assert.equal(await value(),raw`\sectioncustom`);await page.keyboard.type('{');assert.equal(await value(),raw`\sectioncustom{}`);await page.keyboard.type('x}');assert.equal(await value(),raw`\sectioncustom{x}`);
      await set(mode,'');await page.keyboard.type(raw`\subsec`);await page.waitForFunction(()=>!document.querySelector('.editor-command-popup').hidden);await page.keyboard.press('Escape');assert.equal(await value(),raw`\subsec`);await page.keyboard.type('tion');assert.equal(await value(),raw`\subsection`);
    });
    await check(mode+': environment completion cooperates with Enter and nested delimiters',async()=>{
      await set(mode,'');await page.keyboard.type(raw`\begin{alig`);await page.waitForFunction(()=>!document.querySelector('.editor-command-popup').hidden);
      await page.keyboard.press('Enter');assert.equal(await value(),raw`\begin{align}`);await page.keyboard.press('Enter');assert.equal(await value(),'\\begin{align}\n  \n\\end{align}');
      await set(mode,'');await page.keyboard.type(raw`\[\left[\left(\left\{`);assert.equal(await value(),raw`\[\left[\left(\left\{\right\}\right)\right]\]`);
    });
    await check(mode+': completion stays out of comments, verbatim, and selection edits',async()=>{
      for(const prefix of ['% ',raw`\verb|`,raw`\begin{verbatim}`]){await set(mode,prefix);await page.keyboard.type(raw`\sec`);await page.waitForTimeout(80);assert.equal(await page.locator('.editor-command-popup').isVisible(),false);assert.equal(await value(),prefix+raw`\sec`);}
    });
    await check(mode+': typed complete commands update local frequency without accepting suggestions',async()=>{
      const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('axioma.editor.command-usage.v27')||'{}')['command:myTypedFrequency']||0);
      await set(mode,'');await page.keyboard.type(raw`\myTypedFrequency{x}`);await page.waitForTimeout(60);assert.equal(await value(),raw`\myTypedFrequency{x}`);
      const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('axioma.editor.command-usage.v27')||'{}')['command:myTypedFrequency']||0);assert.equal(after,before+1);
    });
  }
  await check('Source hidden overlay and large-source painting stay bounded',async()=>{
    const large=(raw`\section{A} text $x$ % comment`+'\n').repeat(6500);await set('source',large,0);await page.waitForTimeout(150);
    const count=await page.evaluate(()=>[...CSS.highlights.values()].reduce((sum,value)=>sum+value.size,0));assert.ok(count<1000,'only visible-row ranges are painted');assert.equal(await value(),large);
    await page.evaluate(()=>{source.scrollTop=source.scrollHeight;});await page.waitForTimeout(120);assert.equal(await value(),large);
    await set('live','Visible note',0);await page.waitForFunction(()=>document.querySelector('.editor-syntax-overlay').hidden);
  });
  await check('Find navigation includes all matches beyond its in-memory page',async()=>{
    await set('source','a'.repeat(100005),0);await page.keyboard.press('Control+f');await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('a');await waitCount('1 / 100,005');
    await page.getByRole('button',{name:'Previous match',exact:true}).click();await waitCount('100005 / 100,005');
    await page.getByRole('button',{name:'Next match',exact:true}).click();await waitCount('1 / 100,005');await page.keyboard.press('Escape');
  });
  await check('A pathological regular expression can be stopped without blocking editing',async()=>{
    await set('source','a'.repeat(3000)+'!',0);await page.keyboard.press('Control+f');await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('(a+)+$');await page.getByRole('button',{name:'Use regular expression',exact:true}).click();await waitCount('Invalid search');
    assert.match(await page.locator('.editor-find-count').getAttribute('title'),/took too long/);await page.keyboard.press('Escape');await page.keyboard.type('z');assert.ok((await value()).startsWith('z'));
  });
  await set('source',raw`\section{Editing tools}`+'\n'+raw`\newcommand{\local}[1]{#1}`+'\n'+raw`\begin{align}`+'\n  x &= y % source stays exact\n'+raw`\end{align}`);
  await page.keyboard.press('Control+h');await page.getByRole('textbox',{name:'Find in note',exact:true}).fill('source');await waitCount('1 / 1');await page.screenshot({path:path.join(output,'editor-tools.png')});assert.deepEqual(errors.filter(error=>!error.includes('favicon.ico')),[]);
  await check('Dark theme uses readable syntax colors and keeps the source exact',async()=>{
    const before=await value();await page.evaluate(()=>{const root=document.documentElement;root.dataset.colorScheme='dark';root.style.setProperty('--paper','#222827');root.style.setProperty('--ink','#e5e9e4');root.style.setProperty('--muted','#a4b3aa');root.style.setProperty('--line','#43504a');root.style.setProperty('--teal','#89c5ae');document.body.style.background='#171b1b';document.querySelector('.note-pane').style.background='#222827';document.querySelector('.formula-tools').style.background='#29312e';sourceSyntax.refresh();});
    await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--syntax-command').trim()),'#c5b4fa');assert.equal(await value(),before);await page.screenshot({path:path.join(output,'editor-tools-dark.png')});
  });
} catch(error){checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally{fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
