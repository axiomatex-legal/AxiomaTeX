import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
/** Real Source/Live find-and-replace checks for the shared full-note limits. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const {chromium}=loadPlaywright(),project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_EDITOR_LIMITS_OUTPUT||path.join(project,'tests/v29-editor-limits'));fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-assist.css"><style>body{display:block;overflow:auto;padding:24px}.note-pane{width:760px;margin:12px 0;border:1px solid #aaa}.editor-scroll{height:300px;min-height:0}.live-editor{min-height:100%;padding:18px}.source-editor{height:300px;min-height:0;padding:18px}[hidden]{display:none!important}#outside{position:fixed;right:15px;top:12px}</style><button id="outside">Outside</button><section id="root" class="note-pane"><div id="tools" class="formula-tools"></div><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea id="source" class="source-editor" spellcheck="false" hidden></textarea></div></section><script type="module">import{LiveEditor}from'/editor.mjs';import{bindTextareaAssist}from'/editor-assist.mjs';import{bindTextareaSyntax,bindLiveSyntax,createEditorTools}from'/editor-tools.mjs';window.mode='live';window.calls=0;window.rejectReplace=false;window.noteKey='note-one';window.preamble='';window.source=document.querySelector('#source');window.editor=new LiveEditor(document.querySelector('#live'),{onChange:()=>{},onNeedRender:()=>{},getPreamble:()=>preamble});window.assist=bindTextareaAssist(source);window.sourceSyntax=bindTextareaSyntax(source);window.liveSyntax=editor.syntax||bindLiveSyntax(editor.el,{getSource:()=>editor.source});window.getValue=()=>mode==='source'?source.value:editor.source;window.getRange=()=>mode==='source'?{start:source.selectionStart,end:source.selectionEnd}:editor.selection()||editor.statusSelection;window.tools=createEditorTools({element:document.querySelector('#root'),mount:document.querySelector('#tools'),adapter:{getElement:()=>mode==='source'?source:editor.el,getSource:getValue,getSelection:getRange,replaceRange:(range,text,options)=>{calls++;if(rejectReplace)return false;if(mode==='live')return editor.replaceRange(range,text,options);source.setRangeText(text,range.start,range.end,'preserve');source.setSelectionRange(range.start+options.selectionStart,range.start+options.selectionEnd);source.dispatchEvent(new InputEvent('input',{bubbles:true}));return true;},revealRange:range=>{if(mode==='live')editor.revealRange(range);else{source.focus();source.setSelectionRange(range.start,range.end);}},focus:()=>{(mode==='source'?source:editor.el).focus();}},getContextKey:()=>noteKey,getCommandSources:()=>[preamble,getValue()],onSyntaxChange:enabled=>{sourceSyntax.setEnabled(enabled);liveSyntax.setEnabled(enabled)}});window.setEditor=(next,value,position=value.length)=>{tools.closeFind({restoreFocus:false});document.querySelector('#outside').focus();mode=next;source.hidden=mode!=='source';editor.el.hidden=mode!=='live';if(mode==='source'){source.value=value;source.focus();source.setSelectionRange(position,position);assist.reset();sourceSyntax.refresh();}else{editor.setSource(value);editor.revealRange({start:position,end:position});}tools.refresh();};window.ready=true;</script>`;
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
async function search(mode,source,query,replacement,{regex=false}={}) {
  await set(mode,source,0);await page.evaluate(()=>{calls=0;rejectReplace=false;for(const button of document.querySelectorAll('.editor-find-flags button'))button.setAttribute('aria-pressed','false');});
  await page.keyboard.press('Control+h');await page.getByRole('textbox',{name:'Find in note',exact:true}).fill(query);
  if(regex)await page.getByRole('button',{name:'Use regular expression',exact:true}).click();
  await waitCount('1 / 1');await page.getByRole('textbox',{name:'Replace with',exact:true}).fill(replacement);
}
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  for(const mode of ['source','live']) {
    await check(mode+': the shared default accepts a replacement above the retired 250k cap',async()=>{
      const original='MARK '+ 'a'.repeat(260000);await search(mode,original,'MARK','Changed');
      await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('Replaced 1');
      assert.equal(await value(),'Changed '+ 'a'.repeat(260000));assert.equal(await page.evaluate(()=>calls),1);
    });
    for(const all of [false,true])await check(mode+': '+(all?'all':'current')+' replacement rejects a 10,001st logical line before mutation',async()=>{
      const original='MARK\n'+'b\n'.repeat(9999);await search(mode,original,'MARK\\n','$&$&',{regex:true});
      const button=all?page.getByRole('button',{name:'Replace all matches',exact:true}):page.locator('.editor-replace-row').getByRole('button',{name:'Replace',exact:true});
      await button.click();await waitCount('Invalid search');assert.match(await page.locator('.editor-find-count').getAttribute('title'),/10,000 lines/);
      assert.equal(await value(),original);assert.equal(await page.evaluate(()=>calls),0);
    });
    await check(mode+': adapter save rejection keeps the replacement unapplied',async()=>{
      await search(mode,'One MARK phrase','MARK','changed');await page.evaluate(()=>rejectReplace=true);
      await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('Replacement was not applied');
      assert.equal(await value(),'One MARK phrase');assert.equal(await page.evaluate(()=>calls),1);
    });
  }
  await check('Source: exactly 2m UTF-16 characters remain replaceable and a growth is refused',async()=>{
    const original='MARK'+'a'.repeat(2000000-4);await search('source',original,'MARK','PASS');
    await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('Replaced 1');assert.equal((await value()).length,2000000);
    await search('source',original,'MARK','GROWS');await page.getByRole('button',{name:'Replace all matches',exact:true}).click();await waitCount('Invalid search');
    assert.equal(await value(),original);assert.equal(await page.evaluate(()=>calls),0);
  });
  assert.deepEqual(errors,[]);await page.screenshot({path:path.join(output,'editor-limits.png')});
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors},null,2));
}catch(error){fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,failure:error.stack},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
