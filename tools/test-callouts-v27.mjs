import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real PDFLaTeX + Chromium regressions for nested callout source anchors,
 * typography, clicked glyph offsets, and selection-preserving repaint. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v27-callouts'));fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-assist.css"><style>body{display:block;overflow:auto;padding:24px}.note-pane{width:760px;height:640px;margin:12px 0;border:1px solid #aaa}.editor-scroll{height:600px;min-height:0;flex:1;overflow:auto}.live-editor{min-height:100%;padding:18px;white-space:pre-wrap}[hidden]{display:none!important}#outside{position:fixed;right:15px;top:12px}</style><button id="outside">Outside</button><section class="note-pane"><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div></div></section><script type="module">import{LiveEditor}from'/editor.mjs';import{Typesetter}from'/typesetter.mjs';import{remapCallouts,normalizeCallouts,makeCalloutMetadata}from'/callouts.mjs';window.cards=[];window.defaults={};window.stored='';window.changes=[];window.editor=new LiveEditor(document.querySelector('#live'),{getCallouts:()=>cards,getCalloutDefaults:()=>defaults,onChange:(value,{sourceEdit}={})=>{cards=remapCallouts(stored,value,cards,sourceEdit);stored=value;changes.push({sourceEdit,count:cards.length});},onNeedRender:()=>{},onCallout:(token,card)=>{window.edited=card.id;},onCalloutToggle:(card,collapsed)=>{cards=cards.map(c=>c.id===card.id?{...c,collapsed}:c);return true;}});window.renderer=new Typesetter();await renderer.load();window.setNote=(source,records=[])=>{document.querySelector('#outside').focus();stored=source;cards=normalizeCallouts(records,source);editor.setSource(source);};window.renderAll=async()=>{const parsed=editor.analyzeSource(),groups=new Map();for(const token of parsed.renderTokens||parsed.tokens){if(token.type==='text'||!token.complete||editor.cache.has(token.renderKey))continue;if(!groups.has(token.preamble))groups.set(token.preamble,[]);groups.get(token.preamble).push(token);}for(const[preamble,tokens]of groups)for(let i=0;i<tokens.length;i+=20){const images=await renderer.fragmentImages(tokens.slice(i,i+20),preamble);for(const[key,image]of images)editor.cache.set(key,image);}editor.refresh();await Promise.all([...editor.el.querySelectorAll('img')].map(img=>img.decode()));};window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1040,height:780}}),checks=[],errors=[];page.setDefaultTimeout(30000);page.on('pageerror',error=>errors.push(error.stack));
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const equation=String.raw`\begin{equation}x^2+y^2=z^2\end{equation}`;
const proof=String.raw`\begin{proof}The inner argument has its own font and color.
`+equation+String.raw`
This completes the inner argument.\end{proof}`;
const theorem=String.raw`\begin{theorem}The outer result keeps the complete source.
`+proof+String.raw`
Every child remains independently editable.\end{theorem}`;
const source='Introduction.\n\n'+theorem+'\n\n'+String.raw`\textbf{Opening middle closing}`+'\n\n'+('A later paragraph gives the viewport enough content to scroll.\n\n'.repeat(55))+equation;
const records=[theorem,proof,equation].map((fragment,i)=>({id:['outer','child','inner'][i],start:source.indexOf(fragment),end:source.indexOf(fragment)+fragment.length,source:fragment,title:['Outer $x^2$','Child proof','Inner equation'][i],...(i===1?{appearance:{fontSize:22,textColor:'#136b3c',titleColor:'#3c4375'}}:{})}));
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,null,{timeout:90000});
  await page.evaluate(async({source,records})=>{defaults={fontSize:25,titleFontSize:19,titleColor:'#79355a',fontStyle:'italic'};setNote(source,records);await renderAll();},{source,records});
  await check('Three nested levels render with independent typography and real LaTeX titles',async()=>{
    const state=await page.evaluate(()=>({count:document.querySelectorAll('.axioma-callout').length,nested:!!document.querySelector('[data-callout-id=outer] [data-callout-id=child] [data-callout-id=inner]'),title:!!document.querySelector('[data-callout-id=outer]>.callout-header .callout-title img'),sizes:[...document.querySelectorAll('.axioma-callout')].map(el=>getComputedStyle(el).fontSize),exact:editor.serialize()===stored,overflow:[...document.querySelectorAll('.callout-body')].map(el=>el.scrollWidth-el.clientWidth)}));
    assert.equal(state.count,3);assert.equal(state.nested,true);assert.equal(state.title,true);assert.deepEqual(state.sizes,['25px','22px','21px']);assert.equal(state.exact,true);assert.ok(state.overflow.every(n=>n<=1),JSON.stringify(state));
    await page.screenshot({path:path.join(output,'nested-three-levels.png')});
  });
  await check('A child Edit and fold act only on that child',async()=>{
    await page.locator('[data-callout-id=child]>.callout-header .callout-edit').click();assert.equal(await page.evaluate(()=>edited),'child');
    await page.locator('[data-callout-id=child]>.callout-header .callout-toggle').click();await page.waitForFunction(()=>document.querySelector('[data-callout-id=child]>.callout-content').hidden);
    const state=await page.evaluate(()=>({outer:cards[0].collapsed||false,child:cards[1].collapsed,inner:cards[2].collapsed||false,source:editor.serialize()===stored}));assert.deepEqual(state,{outer:false,child:true,inner:false,source:true});
    await page.locator('[data-callout-id=child]>.callout-header .callout-toggle').click();
  });
  await check('Repeated Enter and ordinary native typing before a callout retain every exact anchor',async()=>{
    await page.evaluate(()=>editor.revealRange({start:cards[0].start,end:cards[0].start},{scroll:false}));
    await page.keyboard.press('Enter');await page.keyboard.press('Enter');await page.keyboard.insertText('A new preceding paragraph.');await page.keyboard.press('Enter');
    const state=await page.evaluate(()=>({ids:cards.map(c=>c.id),exact:cards.every(c=>stored.slice(c.start,c.end)===c.source),dom:editor.serialize()===stored,known:changes.every(c=>!!c.sourceEdit),count:document.querySelectorAll('.axioma-callout').length}));
    assert.deepEqual(state.ids,['outer','child','inner']);assert.equal(state.exact,true);assert.equal(state.dom,true);assert.equal(state.known,true);assert.equal(state.count,3);
    await page.locator('#outside').click();await page.evaluate(()=>renderAll());
  });
  await check('Clicking the middle of rendered prose selects that measured source glyph',async()=>{
    await page.locator('.math-widget[data-tex*="Opening middle closing"]').scrollIntoViewIfNeeded();
    const target=await page.evaluate(()=>{const token=editor.analyzeSource().tokens.find(t=>t.source.includes('Opening middle closing')),cached=editor.cachedFragment(token),at=token.source.indexOf('middle'),glyph=cached.cursorMap.find(c=>c.start===at),image=[...editor.el.querySelectorAll('.math-widget')].find(el=>el.dataset.start===String(token.start)).querySelector('img'),box=image.getBoundingClientRect();return {x:box.left+(glyph.x+glyph.width*.2)*box.width,y:box.top+(glyph.y+glyph.height*.5)*box.height,expected:token.start+at};});
    await page.mouse.click(target.x,target.y);const selection=await page.evaluate(()=>editor.selection());assert.equal(selection.start,target.expected);assert.equal(selection.end,target.expected);assert.ok(selection.start<await page.evaluate(()=>stored.indexOf('closing')));
  });
  await check('Repainting a focused selection cannot teleport the scrolled viewport',async()=>{
    const state=await page.evaluate(async()=>{const viewport=editor.el.closest('.editor-scroll');viewport.scrollTop=850;const before=viewport.scrollTop,selection=editor.selection();for(let i=0;i<8;i++){editor.paint(selection);await new Promise(resolve=>requestAnimationFrame(resolve));}return {before,after:viewport.scrollTop,exact:editor.serialize()===stored};});
    assert.ok(state.before>500);assert.ok(Math.abs(state.before-state.after)<=1,JSON.stringify(state));assert.equal(state.exact,true);
  });
  await check('Depth-independent source selection offers the next nested environment',async()=>{
    const state=await page.evaluate(()=>{const at=stored.indexOf('x^2+y'),selection={start:at+1,end:at+1};const saved=cards;cards=[cards[0]];const childCandidate=editor.calloutCandidate(selection);cards=saved.slice(0,2);const innerCandidate=editor.calloutCandidate(selection);cards=saved;return {child:childCandidate.source,inner:innerCandidate.source};});assert.equal(state.child,proof);assert.equal(state.inner,equation);
  });
  await check('Saving separate edits around nested children in the parent dialog preserves all cards',async()=>{
    await page.evaluate(async()=>{
      const {createCalloutDialog,makeCalloutMetadata}=await import('/callouts.mjs'),{replaceCalloutContent}=await import('/callout-transforms.mjs');
      const original=cards[0];window.dialog=createCalloutDialog({root:document.body,callout:original,source:original.source,onSave:({source,metadata,sourceEdits})=>{
        const changed=replaceCalloutContent(stored,cards,original,source,sourceEdits);window.dialogEdits=sourceEdits;
        const replacement=makeCalloutMetadata({start:original.start,source},metadata);
        setNote(changed.source,[replacement,...changed.callouts.filter(card=>card.id!==original.id)]);return true;
      }});dialog.open();
    });
    const textarea=page.locator('.callout-dialog[open] [data-source]');await textarea.focus();
    await textarea.evaluate(el=>{const at=el.value.indexOf('The outer result');el.setSelectionRange(at,at);});await page.keyboard.insertText('An amended introduction. ');
    await textarea.evaluate(el=>{const at=el.value.indexOf('Every child');el.setSelectionRange(at,at);});await page.keyboard.insertText('An amended conclusion. ');
    await page.locator('.callout-dialog[open] .callout-save').click();
    const state=await page.evaluate(()=>({count:cards.length,edits:dialogEdits.length,exact:cards.every(card=>stored.slice(card.start,card.end)===card.source),child:cards.find(c=>c.id==='child').source}));
    assert.equal(state.count,3);assert.ok(state.edits>=2);assert.equal(state.exact,true);assert.equal(state.child,proof);
  });
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
