import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Browser regression for nested pairing and math-only hover policy. Real keys
 * exercise Source textarea assistance and Live's protected source projection. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_EDITOR_ASSIST_OUTPUT||path.join(project,'tests/v21-editor-assist'));
fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-assist.css"><style>body{display:block;overflow:auto;padding:24px}.surface{width:760px;margin:12px 0;border:1px solid #aaa}.editor-scroll{height:200px;min-height:0}.live-editor{min-height:100%;padding:18px}.source-editor{height:180px;min-height:0;padding:18px}#outside{position:fixed;right:15px;top:12px}</style><button id="outside">Outside</button><section class="surface"><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div></div></section><section class="surface"><textarea id="source" class="source-editor" spellcheck="false"></textarea></section><script type="module">import{LiveEditor}from'/editor.mjs';import{bindTextareaAssist}from'/editor-assist.mjs';import{bindTextareaPreview,closedTokenAt}from'/equation-preview.mjs';window.calls={live:[],source:[]};window.suppressed=[];window.previewError='';window.isSuppressed=token=>suppressed.some(range=>token.start>=range.start&&token.end<=range.end);window.editor=new LiveEditor(document.querySelector('#live'),{onChange:()=>{},onNeedRender:token=>calls.live.push(token),getPreamble:()=>'',getCallouts:()=>[]});editor.preview.isSuppressed=isSuppressed;window.source=document.querySelector('#source');window.assist=bindTextareaAssist(source);window.hover=bindTextareaPreview({element:source,onNeedRender:token=>calls.source.push(token),isSuppressed,getError:()=>previewError});window.closedTokenAt=closedTokenAt;window.setEditor=(mode,value,position=value.length)=>{document.querySelector('#outside').focus();suppressed=[];if(mode==='Live'){editor.setSource(value);editor.revealRange({start:position,end:position})}else{source.value=value;assist.reset();source.focus();source.setSelectionRange(position,position)}};window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1120,height:850}}),checks=[],errors=[];page.on('pageerror',error=>errors.push(error.stack||String(error)));
const check=async(name,run)=>{const data=await run();checks.push({name,ok:true,...data});console.log('PASS '+name);};
const set=(mode,value,position=value.length)=>page.evaluate(({mode,value,position})=>setEditor(mode,value,position),{mode,value,position});
const value=mode=>page.evaluate(mode=>mode==='Live'?editor.serialize():source.value,mode);
const raw=String.raw;
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  for(const mode of ['Live','Source']) {
    await check(mode+': generated outer bracket permits nested parentheses and braces',async()=>{
      await set(mode,'');await page.keyboard.type(raw`\[\left[\left(\left\{`);
      assert.equal(await value(mode),raw`\[\left[\left(\left\{\right\}\right)\right]\]`);
      await page.keyboard.type(raw`x\right\}\right)\right]\]`);assert.equal(await value(mode),raw`\[\left[\left(\left\{x\right\}\right)\right]\]`);
    });
    await check(mode+': imported outer parentheses reserve their closer for all inner delimiter shapes',async()=>{
      for(const [open,close] of [['(',')'],['[',']'],[raw`\{`,raw`\}`]]) {
        const initial=raw`\[\left( before  after \right)\]`,at=initial.indexOf(' after');await set(mode,initial,at);await page.keyboard.type(raw`\left`+open);
        assert.equal(await value(mode),initial.slice(0,at)+raw`\left`+open+raw`\right`+close+initial.slice(at));
        await page.keyboard.type('x');assert.equal(await value(mode),initial.slice(0,at)+raw`\left`+open+'x'+raw`\right`+close+initial.slice(at));
      }
    });
    await check(mode+': deleting a generated inner pair preserves its enclosing pair',async()=>{
      await set(mode,'');await page.keyboard.type(raw`\left[\left\{`);await page.keyboard.press('Backspace');assert.equal(await value(mode),raw`\left[\right]`);
    });
    await check(mode+': a commented right delimiter does not suppress the nested pair',async()=>{
      const initial='\\left[ '+raw`\left`+' % \\right)\n\\right]',at=initial.indexOf(' %');await set(mode,initial,at);await page.keyboard.type('(');
      assert.equal(await value(mode),initial.slice(0,at)+raw`(\right)`+initial.slice(at));
    });
    await check(mode+': Enter completion remains exact and leaves the cursor on its indented blank line',async()=>{
      await set(mode,'  ');await page.keyboard.type(raw`\begin{equation*}`);await page.keyboard.press('Enter');await page.keyboard.type('x=1');
      assert.equal(await value(mode),'  \\begin{equation*}\n    x=1\n  \\end{equation*}');
    });
    await check(mode+': prose environment has no hover; nested mathematics keeps an equation-only hover',async()=>{
      const initial=raw`\begin{proof}A fact is $x+1$.\end{proof}`;
      await set(mode,initial,initial.indexOf('fact')+1);
      const hidden=await page.evaluate(mode=>{if(mode==='Live'){editor.updatePreview();return editor.preview.panel.hidden;}hover.refresh();return hover.preview.panel.hidden;},mode);assert.equal(hidden,true);
      await set(mode,initial,initial.indexOf('x+1')+1);
      const result=await page.evaluate(mode=>{if(mode==='Live'){editor.updatePreview();return {hidden:editor.preview.panel.hidden,request:calls.live.at(-1)}}hover.refresh();return {hidden:hover.preview.panel.hidden,request:calls.source.at(-1)};},mode);
      assert.equal(result.hidden,false);assert.equal(result.request?.source,'$x+1$');assert.equal(result.request?.previewOnly,true);assert.equal(result.request?.start,initial.indexOf('$'));
    });
  }
  await check('Source: a callout suppression range hides only that local math hover',async()=>{
    const initial='$x$ then $x$';await set('Source',initial,1);
    let hidden=await page.evaluate(()=>{suppressed=[{start:0,end:3}];hover.refresh();return hover.preview.panel.hidden});assert.equal(hidden,true);
    await page.evaluate(()=>{source.setSelectionRange(10,10);hover.refresh()});hidden=await page.evaluate(()=>hover.preview.panel.hidden);assert.equal(hidden,false);
  });
  await check('Source: failed hover shows a concise explanation with the complete error and does not retry repeatedly',async()=>{
    await set('Source','$x$',1);
    const result=await page.evaluate(()=>{previewError='Undefined control sequence: \\mistake. The original LaTeX is still editable.';const before=calls.source.length;hover.refresh();hover.refresh();return {label:hover.preview.label.textContent,title:hover.preview.panel.title,requests:calls.source.length-before};});
    assert.equal(result.label,'Preview unavailable · edit the LaTeX');assert.match(result.title,/Undefined control sequence/);assert.equal(result.requests,0);await page.evaluate(()=>previewError='');
  });
  await check('EquationPreview itself refuses a non-math token or suppressed source range',async()=>{
    const result=await page.evaluate(()=>{const panel=editor.preview,rect=editor.el.getBoundingClientRect();panel.update({type:'environment',env:'proof',complete:true,start:0,end:30,source:'proof'},null,rect);const proseHidden=panel.panel.hidden;suppressed=[{start:0,end:3}];panel.update({type:'inline',complete:true,start:0,end:3,source:'$x$'},null,rect);return {proseHidden,suppressedHidden:panel.panel.hidden};});
    assert.deepEqual(result,{proseHidden:true,suppressedHidden:true});
  });
  await set('Live',raw`\[\left[\left(x+1\right)\right]\]`);await set('Source',raw`\begin{align*}
  \left[\left(x+1\right)\right]&=y
\end{align*}`);await page.screenshot({path:path.join(output,'nested-pairing.png')});assert.deepEqual(errors,[]);
} catch(error) {checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally {fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
