import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real contenteditable/selection checks for protected Source preambles.
 * Package download and actual TeX are tested by their own integration harnesses. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_PACKAGE_EDITOR_OUTPUT||path.join(project,'tests/v14-editor-packages'));
fs.mkdirSync(output,{recursive:true});
const html=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/wiki-links.css"><style>body{display:block;overflow:auto}.editor-scroll{margin:50px;width:620px;height:440px;min-height:0;border:1px solid #aaa}.live-editor{min-height:100%}#outside{position:fixed;right:20px;top:20px}</style><button id="outside">Outside</button><div class="editor-scroll"><div class="live-editor" contenteditable="true"></div></div><script type="module">import {LiveEditor} from '/editor.mjs';import {explicitPackages} from '/package-preamble.mjs';window.calls={changes:[],follows:[],renders:0};window.editor=new LiveEditor(document.querySelector('.live-editor'),{onChange:value=>calls.changes.push(value),onNeedRender:()=>calls.renders++,onFollowLink:link=>calls.follows.push(link)});window.explicitPackages=explicitPackages;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
  const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1000,height:800}}),checks=[],errors=[];
page.on('pageerror',error=>errors.push(error.stack||String(error)));
const el=page.locator('.live-editor');
const check=async(name,run)=>{const data=await run();checks.push({name,ok:true,...data});console.log('PASS '+name);};
const set=source=>page.evaluate(source=>{document.querySelector('#outside').focus();editor.setSource(source);},source);
const select=range=>page.evaluate(range=>editor.revealRange(range),range);
const source=()=>page.evaluate(()=>editor.source);
const assertExact=async expected=>{
  assert.equal(await source(),expected);
  assert.equal(await page.evaluate(()=>editor.serialize()),expected);
};
const preamble='\\documentclass{article}\n\\usepackage[fleqn]{amsmath}\n\\newcommand{\\R}{\\mathbb{R}}\n\\begin{document}';
const postlude='\\end{document}\n% preserved tail';
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.editor);
  await check('Full-document preamble and postlude are absent from readable Live content',async()=>{
    const value=preamble+'Read this $x$. See [[Target|short]].'+postlude;await set(value);
    assert.equal(await el.innerText(),'Read this $x$. See short.');
    assert.equal(await el.locator('[data-source-hidden]').count(),2);
    assert.equal(await el.locator('[data-source-hidden]:visible').count(),0);
    await assertExact(value);
  });
  await check('Ctrl+A typing replaces body and preserves exact preamble/postlude',async()=>{
    await el.focus();await page.keyboard.press('Control+a');await page.keyboard.insertText('New body.');
    await assertExact(preamble+'New body.'+postlude);
    assert.equal(await el.innerText(),'New body.');
    assert.deepEqual(await page.evaluate(()=>editor.selection()),{start:preamble.length+9,end:preamble.length+9});
  });
  await check('Ctrl+A Backspace and typing into the empty Live body retain document structure',async()=>{
    await page.keyboard.press('Control+a');await page.keyboard.press('Backspace');
    await assertExact(preamble+postlude);
    await page.keyboard.insertText('Typed again');await assertExact(preamble+'Typed again'+postlude);
  });
  await check('Backspace at the beginning and Delete at the end cannot erase hidden setup',async()=>{
    const value=preamble+'Body'+postlude;await set(value);await select({start:preamble.length,end:preamble.length});
    await page.keyboard.press('Backspace');await assertExact(value);
    await select({start:preamble.length+4,end:preamble.length+4});await page.keyboard.press('Delete');await assertExact(value);
    await page.keyboard.insertText('!');await assertExact(preamble+'Body!'+postlude);
  });
  await check('Live copy and cut omit hidden setup while preserving exact selected TeX',async()=>{
    const body='Text $x$ [[Target|label]]';await set(preamble+body+postlude);await el.focus();await page.keyboard.press('Control+a');
    const copied=await page.evaluate(()=>{
      const data=new DataTransfer();editor.el.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));
      return {text:data.getData('text/plain'),range:editor.selection(),selected:editor.selectedText()};
    });
    assert.equal(copied.text,body);assert.equal(copied.selected,body);
    assert.deepEqual(copied.range,{start:preamble.length,end:preamble.length+body.length});
    const cut=await page.evaluate(()=>{
      const data=new DataTransfer();editor.el.dispatchEvent(new ClipboardEvent('cut',{clipboardData:data,bubbles:true,cancelable:true}));
      return data.getData('text/plain');
    });
    assert.equal(cut,body);await assertExact(preamble+postlude);
  });
  await check('Package-only Source lines disappear without blank placeholders',async()=>{
    const value='\\usepackage{amsmath}\r\n\\usepackage{graphicx}% figures\r\nBody';await set(value);
    assert.equal(await el.innerText(),'Body');await assertExact(value);
    await select({start:value.length,end:value.length});await page.keyboard.insertText('!');await assertExact(value+'!');
  });
  await check('Replacing a selection across package declarations retains each declaration once',async()=>{
    const value='First\n\\usepackage{amsmath}\nMiddle\n\\usepackage{graphicx}\nLast';await set(value);
    await el.focus();await page.keyboard.press('Control+a');
    assert.equal(await page.evaluate(()=>editor.selectedText()),'First\nMiddle\nLast');
    await page.keyboard.insertText('Replacement');
    await assertExact('Replacement\\usepackage{amsmath}\n\\usepackage{graphicx}\n');
    assert.equal(await el.innerText(),'Replacement');
    assert.deepEqual(await page.evaluate(()=>explicitPackages(editor.source)),['amsmath','graphicx']);
  });
  await check('Toolbar-style wrapping predicts the protected source and excludes hidden packages from selection',async()=>{
    const value='First\n\\usepackage{amsmath}\nLast';await set(value);await el.focus();await page.keyboard.press('Control+a');
    const result=await page.evaluate(()=>{
      const range=editor.selection(),text='\\begin{proof}'+editor.selectedText(range)+'\\end{proof}';
      const expected=editor.replacementSource(range,text),next=editor.replaceRange(range,text,{selectionStart:13,selectionEnd:23});
      return {expected,source:editor.source,next,selected:editor.selectedText()};
    });
    assert.equal(result.expected,result.source);
    assert.equal(result.source,'\\begin{proof}First\nLast\\end{proof}\\usepackage{amsmath}\n');
    assert.equal(result.selected,'First\nLast');
    assert.deepEqual(result.next,{start:13,end:23});
  });
  await check('IME composition can replace a whole visible body without deleting hidden source',async()=>{
    const value=preamble+'Old body'+postlude;await set(value);await el.focus();await page.keyboard.press('Control+a');
    const result=await page.evaluate(()=>{
      editor.el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      editor.el.textContent='日本語';
      editor.el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:'日本語',isComposing:true}));
      const during=editor.source;
      const range=document.createRange();range.selectNodeContents(editor.el);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);
      editor.el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'日本語'}));
      return {during,after:editor.source,selection:editor.selection()};
    });
    assert.equal(result.during,value);await assertExact(preamble+'日本語'+postlude);
    assert.deepEqual(result.selection,{start:preamble.length+3,end:preamble.length+3});
  });
  await check('Unexpected native DOM replacement is reconciled using visible text, not surviving hidden nodes',async()=>{
    await set(preamble+'Original'+postlude);
    await page.evaluate(()=>{
      editor.el.focus();editor.el.textContent='Corrected';
      const range=document.createRange();range.selectNodeContents(editor.el);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);
      editor.el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:'Corrected'}));
    });
    await assertExact(preamble+'Corrected'+postlude);
  });
  await check('Removing or mutating only a protected DOM atom cannot mutate stored preamble',async()=>{
    const value=preamble+'Body'+postlude;await set(value);
    const result=await page.evaluate(()=>{
      const count=calls.changes.length;editor.el.querySelector('[data-source-hidden]').remove();editor.el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward'}));
      const restored=editor.serialize();editor.el.querySelector('[data-source-hidden]').dataset.sourceHidden='malicious replacement';
      editor.el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'malicious replacement'}));
      return {restored,final:editor.serialize(),changes:calls.changes.length-count};
    });
    assert.equal(result.restored,value);assert.equal(result.final,value);assert.equal(result.changes,0);
  });
  await check('Protected replacement remains fully undoable and redoable',async()=>{
    const value=preamble+'Undo this body'+postlude;await set(value);await el.focus();await page.keyboard.press('Control+a');await page.keyboard.insertText('Changed');
    await page.keyboard.press('Control+z');await assertExact(value);
    await page.keyboard.press('Control+y');await assertExact(preamble+'Changed'+postlude);
  });
  await check('Absolute PDF-to-Live source ranges select the intended repeated word after preamble',async()=>{
    const body='same first, then same second';await set(preamble+body+postlude);
    const start=preamble.length+body.lastIndexOf('same');await select({start,end:start+4});
    assert.equal(await page.evaluate(()=>getSelection().toString()),'same');
    assert.deepEqual(await page.evaluate(()=>editor.selection()),{start,end:start+4});
    await page.keyboard.insertText('edited');await assertExact(preamble+'same first, then edited second'+postlude);
  });
  await check('Aliased links retain absolute source offsets when preamble is hidden',async()=>{
    const body='See [[Target|short]].';await set(preamble+body+postlude);await el.locator('[data-wiki-link]').click();
    assert.deepEqual(await page.evaluate(()=>calls.follows.at(-1)),{target:'Target',alias:'short',start:preamble.length+4,end:preamble.length+20});
    await assertExact(preamble+body+postlude);
  });
  await check('Source mode changes are reflected in the next Live projection without stale protection',async()=>{
    const original='\\usepackage{amsmath}\nOriginal';await set(original);
    const replacement='\\usepackage{graphicx}\nUpdated';await set(replacement);
    assert.equal(await el.innerText(),'Updated');await el.focus();await page.keyboard.press('Control+a');await page.keyboard.insertText('New');
    await assertExact('\\usepackage{graphicx}\nNew');
    assert.deepEqual(await page.evaluate(()=>explicitPackages(editor.source)),['graphicx']);
  });
  await check('Pasting a package before existing body text preserves following typing position',async()=>{
    const value='\\usepackage{amsmath}\nBefore after';await set(value);
    const start=value.indexOf('after');await select({start,end:start});
    await page.keyboard.insertText('\\usepackage{graphicx}\n');
    await page.keyboard.insertText('HERE ');
    await assertExact('\\usepackage{amsmath}\nBefore \\usepackage{graphicx}\nHERE after');
  });
  await check('UTF-16 selections and replacements stay exact around hidden declarations and emoji',async()=>{
    const value='\\usepackage{amsmath}\nα 😀 first\n\\usepackage{graphicx}\nsecond';await set(value);
    const start=value.lastIndexOf('second');await select({start,end:start+6});
    assert.deepEqual(await page.evaluate(()=>editor.selection()),{start,end:start+6});
    await page.keyboard.insertText('final');await assertExact(value.slice(0,start)+'final');
  });
  await check('Background repaint preserves caret and the hidden source partition',async()=>{
    const value=preamble+'Before word after'+postlude;await set(value);const start=preamble.length+7;
    await select({start,end:start+4});await page.evaluate(()=>editor.refresh());
    assert.deepEqual(await page.evaluate(()=>editor.selection()),{start,end:start+4});
    await assertExact(value);await page.screenshot({path:path.join(output,'protected-live-editor.png')});
  });
  assert.deepEqual(errors,[]);
} catch(error) {checks.push({name:'failure',ok:false,error:error.stack});throw error;}
finally {fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
