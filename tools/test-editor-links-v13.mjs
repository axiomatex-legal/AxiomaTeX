import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real Chromium editing/selection checks; fragment pixels are a local fixture.
 * Full offline TeX and app integration are verified by separate harnesses. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_LINK_TEST_OUTPUT||path.join(project,'tests/v13-editor-links'));
fs.mkdirSync(output,{recursive:true});
const html=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/wiki-links.css"><style>body{display:block;overflow:auto}.editor-scroll{margin:50px;width:550px;height:400px;min-height:0;border:1px solid #aaa}.live-editor{min-height:100%}#outside{position:fixed;right:20px;top:20px}</style><button id="outside">Outside</button><div class="editor-scroll"><div class="live-editor" contenteditable="true"></div></div><script type="module">import {LiveEditor} from '/editor.mjs';import {analyzeLiveSource} from '/live-source.mjs';import {createLinkWorkflow} from '/link-workflow.mjs';window.calls={changes:[],follows:[],edits:[],renders:0};window.editor=new LiveEditor(document.querySelector('.live-editor'),{onChange:value=>calls.changes.push(value),onNeedRender:()=>calls.renders++,onFollowLink:link=>calls.follows.push(link),onEditLink:link=>calls.edits.push(link)});window.analyzeLiveSource=analyzeLiveSource;window.makeLinkWorkflow=createLinkWorkflow;</script>`;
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
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.editor);
  await check('Closed links paint on typing without a typesetter response',async()=>{
    await set('Before ');await select({start:7,end:7});await page.keyboard.insertText('[[Target|short]]');
    assert.equal(await el.locator('[data-wiki-link]').count(),1);assert.equal(await el.locator('[data-wiki-link]').textContent(),'short');
    assert.equal(await page.evaluate(()=>editor.source),'Before [[Target|short]]');
    await page.keyboard.insertText(' after');assert.equal(await page.evaluate(()=>editor.source),'Before [[Target|short]] after');
    return {typesetterResponses:0};
  });
  await check('Plain and aliased links use exact callback targets and source offsets',async()=>{
    const source='α 😀 [[Target|short]] [[Second]]';await set(source);
    await el.locator('[data-wiki-link]').first().click();
    assert.deepEqual(await page.evaluate(()=>calls.follows.at(-1)),{target:'Target',alias:'short',start:source.indexOf('[['),end:source.indexOf(']]')+2});
    await el.locator('[data-wiki-link]').last().click({button:'right'});
    assert.equal(await page.evaluate(()=>calls.edits.at(-1).target),'Second');
  });
  await check('Keyboard links follow with Enter and edit with Alt+Enter',async()=>{
    await el.locator('[data-wiki-link]').first().focus();await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>calls.follows.at(-1).target),'Target');
    await el.locator('[data-wiki-link]').first().focus();await page.keyboard.press('Alt+Enter');
    assert.equal(await page.evaluate(()=>calls.edits.at(-1).target),'Target');
    await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.dataset.wikiTarget),'Second');
  });
  await check('Range selection and clipboard preserve source across atom labels',async()=>{
    const source='α 😀 [[Target|short]] ending';await set(source);
    const data=await page.evaluate(()=>{
      const link=editor.el.querySelector('[data-wiki-link]'),r=document.createRange();r.setStart(link.firstChild,1);r.setEnd(link.firstChild,3);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(r);
      const mapped=editor.selection(),transfer=new DataTransfer();editor.el.dispatchEvent(new ClipboardEvent('copy',{clipboardData:transfer,bubbles:true,cancelable:true}));
      return {mapped,copied:transfer.getData('text/plain'),serialized:editor.serialize()};
    });
    assert.deepEqual(data.mapped,{start:source.indexOf('[['),end:source.indexOf(']]')+2});assert.equal(data.copied,'[[Target|short]]');assert.equal(data.serialized,source);
  });
  await check('Programmatic source navigation reveals an alias at its exact range',async()=>{
    const source='[[A|same]] repeated [[B|same]]';await set(source);const start=source.lastIndexOf('same');
    await select({start,end:start+4});
    assert.deepEqual(await page.evaluate(()=>editor.selection()),{start,end:start+4});
    assert.equal(await page.evaluate(()=>getSelection().toString()),'same');
    assert.equal(await el.locator('[data-wiki-source]').count(),1);
    await page.keyboard.insertText('label');assert.equal(await page.evaluate(()=>editor.source),'[[A|same]] repeated [[B|label]]');
    await page.locator('#outside').focus();assert.equal(await el.locator('[data-wiki-source]').last().textContent(),'label');
  });
  await check('Replacement wraps a selected range and retains inner selection',async()=>{
    await set('Before word after');await select({start:7,end:11});
    await page.evaluate(()=>editor.replaceRange(editor.selection(),'\\begin{proof}word\\end{proof}',{selectionStart:13,selectionEnd:17}));
    assert.equal(await page.evaluate(()=>editor.source),String.raw`Before \begin{proof}word\end{proof} after`);
    assert.equal(await page.evaluate(()=>getSelection().toString()),'word');
    await page.keyboard.insertText('new');assert.equal(await page.evaluate(()=>editor.source),String.raw`Before \begin{proof}new\end{proof} after`);
  });
  await check('Math atoms and link atoms coexist without source loss',async()=>{
    const source='[[A|label]] $x$ [[B]]';await set(source);
    await page.evaluate(()=>{for(const token of analyzeLiveSource(editor.source).tokens)if(token.renderKey)editor.cache.set(token.renderKey,{url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',widthEm:2,heightEm:1});editor.forcePaint();});
    assert.equal(await el.locator('[data-tex]').count(),1);assert.equal(await el.locator('[data-wiki-source]').count(),2);
    assert.equal(await page.evaluate(()=>editor.serialize()),source);
    await el.locator('[data-tex]').click();assert.equal(await el.locator('[data-tex]').count(),0);
    await page.keyboard.insertText('+1');assert.equal(await page.evaluate(()=>editor.source),'[[A|label]] $x+1$ [[B]]');
  });
  await check('Theorem overlays preserve source and use relative cached offsets',async()=>{
    const fragment=String.raw`\begin{proof}See [[Target|short]].\end{proof}`;const source=fragment+'\n\n'+fragment;await set(source);
    await page.evaluate(()=>{
      for(const token of analyzeLiveSource(editor.source).tokens)if(token.renderKey){const start=token.source.indexOf('[[');editor.cache.set(token.renderKey,{url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',widthEm:20,heightEm:3,links:[{target:'Target',alias:'short',start,end:start+16,leftEm:4,topEm:1,widthEm:5,heightEm:1}]});}editor.forcePaint();
    });
    assert.equal(await el.locator('.wiki-link-overlay').count(),2);
    await el.locator('.wiki-link-overlay').last().click();
    assert.equal(await page.evaluate(()=>calls.follows.at(-1).start),source.lastIndexOf('[['));
    assert.equal(await page.evaluate(()=>editor.serialize()),source);
    assert.equal(await el.locator('[data-tex]').count(),2);
    await el.locator('.wiki-link-overlay').last().click({button:'right'});assert.equal(await page.evaluate(()=>calls.edits.at(-1).start),source.lastIndexOf('[['));
  });
  await check('Composition text is not repainted before composition ends',async()=>{
    await set('Before ');
    const data=await page.evaluate(()=>{
      editor.el.focus();editor.el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));editor.el.textContent='Before [[日本語]]';
      editor.el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:'日本語',isComposing:true}));
      const during={source:editor.source,atoms:editor.el.querySelectorAll('[data-wiki-link]').length};
      const r=document.createRange();r.selectNodeContents(editor.el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);
      editor.el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
      return {during,after:{source:editor.source,atoms:editor.el.querySelectorAll('[data-wiki-link]').length}};
    });
    assert.deepEqual(data,{during:{source:'Before ',atoms:0},after:{source:'Before [[日本語]]',atoms:1}});
  });
  await check('Reveal scroll stays within its editor viewport',async()=>{
    const source=Array.from({length:70},(_,i)=>'Line '+i).join('\n');await set(source);
    const before=await page.evaluate(()=>({x:window.scrollX,y:window.scrollY}));await select({start:source.lastIndexOf('Line'),end:source.length});
    const after=await page.evaluate(()=>({x:window.scrollX,y:window.scrollY,editorScroll:editor.el.closest('.editor-scroll').scrollTop}));
    assert.equal(after.x,before.x);assert.equal(after.y,before.y);assert.ok(after.editorScroll>500);
  });
  await check('Focused keyboard links survive a background repaint',async()=>{
    await set('[[First]] [[Second|second]]');await el.locator('[data-wiki-link]').last().focus();
    await page.evaluate(()=>editor.refresh());
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.wikiTarget),'Second');
    assert.equal(await page.evaluate(()=>editor.serialize()),'[[First]] [[Second|second]]');
  });
  await check('Saving a link dialog returns typing to the inserted link end',async()=>{
    await set('Before word after');await select({start:7,end:11});
    await page.evaluate(()=>{
      window.modalSelection=editor.selection();window.workflow=makeLinkWorkflow({root:document.body,
        getContext:()=>({noteId:'test',vaultToken:'test:1',source:editor.source,selection:editor.selection()||window.modalSelection}),
        getNotes:()=>[{title:'Target'}],replaceSource:(range,text)=>{editor.replaceRange(range,text);return true;},restoreSelection:range=>editor.revealRange(range)});workflow.open();
    });
    await page.locator('[data-link-target]').fill('Target');await page.locator('[data-link-save]').click();
    await page.waitForFunction(()=>!document.querySelector('.link-workflow-dialog').open);
    await page.waitForFunction(()=>editor.selection()?.start===22&&editor.selection()?.end===22,undefined,{timeout:3000});
    assert.equal(await page.evaluate(()=>document.activeElement===editor.el),true);
    assert.deepEqual(await page.evaluate(()=>editor.selection()),{start:22,end:22});
    await page.keyboard.insertText('!');assert.equal(await page.evaluate(()=>editor.source),'Before [[Target|word]]! after');
    await page.evaluate(()=>workflow.dispose());
  });
  assert.deepEqual(errors,[]);
} catch(error) {checks.push({name:'failure',ok:false,error:error.stack});throw error;}
finally {fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
