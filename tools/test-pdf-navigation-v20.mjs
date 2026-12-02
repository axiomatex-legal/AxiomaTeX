import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const root=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(root,'app/src/main/assets'),output=path.join(root,'tests/v20-pdf-navigation');
await fsp.mkdir(output,{recursive:true});
const html='<!doctype html><html><head><link rel="stylesheet" href="/pdf-navigation.css"><style>body{margin:0;background:#eee}#preview{display:flex;flex-direction:column;align-items:center;gap:10px;height:94vh;overflow:auto}.pdf-page{position:relative;flex:none}.pdf-page canvas{position:absolute;inset:0}#result{font:14px monospace;padding:8px;height:6vh;box-sizing:border-box}</style></head><body><main id="preview"></main><footer id="result"></footer></body></html>';
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const launch=()=>chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
let browser;const checks=[],errors=[],network=[];const check=async(name,fn)=>{await fn();checks.push({name,ok:true});console.log(JSON.stringify(checks.at(-1)));};
const source=String.raw`First repeated word.\par Second repeated word.\par
\section{A clear heading}
The equation $E=mc^2$ is famous.\par \textbf{Bold selected words} and \textit{italic selected words}.\par
\begin{proof}A repeated word inside a proof. Here is \textbf{bold inside proof}.\end{proof}
\begin{customresult}[Personal result]A repeated word inside a custom theorem.\end{customresult}
\begin{enumerate}\item First item word.\item Second item word.\end{enumerate}
A footnote\footnote{Repeated footnote content.} and final prose.`;
try{
  for(const dpr of [1,2]){
    browser=await launch();
    const page=await browser.newPage({viewport:{width:1100,height:1200},deviceScaleFactor:dpr});page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')route.continue();else{network.push(route.request().url());route.abort();}});
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(async()=>{
      const {Typesetter}=await import('/typesetter.mjs'),{createPDFSync}=await import('/pdf-sync.mjs');
      window.renderer=new Typesetter();window.currentSource='';window.failures=[];window.jumps=[];window.viewPages=[];
      window.sync=createPDFSync({container:document.querySelector('#preview'),getSource:()=>currentSource,onUnavailable:value=>{failures.push(value);document.querySelector('#result').textContent=value;}});
      window.render=async(width=680)=>{sync.clearPages();viewPages=[];const fragment=await renderer.pages(result.pdf,width,()=>true,{onPage:view=>{viewPages.push(view);sync.registerPage(view);view.textLayer.addEventListener('dblclick',event=>{const found=sync.resolveDoubleClick(event,{textLayer:view.textLayer,pageNumber:view.pageNumber});jumps.push(found);document.querySelector('#result').textContent=found?JSON.stringify(found):failures.at(-1)||'';});}});document.querySelector('#preview').replaceChildren(fragment);sync.finalize();};
      window.wordRange=(word,occurrence=0)=>{let count=0;for(const div of document.querySelectorAll('.pdf-text-layer span')){const text=div.firstChild;if(text?.nodeType!==3)continue;let at=-1;while((at=text.data.indexOf(word,at+1))>=0){if(count++!==occurrence)continue;const range=document.createRange();range.setStart(text,at);range.setEnd(text,at+word.length);return range;}}return null;};
      window.wordRect=(word,occurrence=0)=>{const range=wordRange(word,occurrence);if(!range)return null;range.startContainer.parentElement.scrollIntoView({block:'center'});const rect=range.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height};};
      window.selectWords=(word,occurrence=0)=>{const range=wordRange(word,occurrence);if(!range)return null;const selection=getSelection();selection.removeAllRanges();selection.addRange(range);return wordRect(word,occurrence);};
      window.syntheticClick=(word,occurrence=0)=>{const range=wordRange(word,occurrence),rect=wordRect(word,occurrence);if(!rect)throw Error('Missing fixture word: '+word);range.startContainer.parentElement.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,clientX:rect.x+rect.width*.5,clientY:rect.y+rect.height*.5}));return jumps.at(-1);};
    });
    await check('Actual Note PDF geometry is unchanged, DPR '+dpr,async()=>{
      const value=await page.evaluate(async source=>{const {makeNavigableNoteDocument}=await import('/layout.mjs');window.currentSource=source;window.result=await renderer.document(makeNavigableNoteDocument(source,{title:'Generated heading',extraPreamble:String.raw`\newtheorem{customresult}[theorem]{Custom result}`}));sync.setNavigation(result.navigation);await render();return {status:result.status,mapped:!!result.navigation,error:result.navigationError};},source);
      assert.equal(value.status,0);assert.equal(value.mapped,true,value.error);
    });
    for(const width of [680,390,850]){
      await page.evaluate(width=>render(width),width);
      for(const [word,occurrence,offset] of [['repeated',1,source.indexOf('repeated',source.indexOf('repeated')+1)],['repeated',2,source.indexOf('repeated',source.indexOf('\\begin{proof}'))],['repeated',3,source.indexOf('repeated',source.indexOf('\\begin{customresult}'))],['italic',0,source.indexOf('italic')],['footnote',1,source.indexOf('footnote content')]]){
        await check(`Native double-click ${word} #${occurrence+1}, width ${width}, DPR ${dpr}`,async()=>{
          const rect=await page.evaluate(({word,occurrence})=>wordRect(word,occurrence),{word,occurrence});assert.ok(rect,word+' exists');
          await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);const hit=await page.evaluate(()=>jumps.at(-1));assert.ok(hit,JSON.stringify(await page.evaluate(()=>failures)));
          assert.equal(hit.start,offset);assert.equal(hit.source,source);
        });
      }
    }
    await check('Cross-span selected phrase maps to complete source selection, DPR '+dpr,async()=>{
      const hit=await page.evaluate(()=>{const a=wordRange('Bold'),b=wordRange('italic');a.setEnd(b.endContainer,b.endOffset);const selection=getSelection();selection.removeAllRanges();selection.addRange(a);return syntheticClick('selected',0);});
      assert.equal(hit.start,source.indexOf('Bold'));assert.equal(hit.end,source.indexOf('italic')+6);
    });
    await check('Missing native selection uses pointer ink, not an earlier selected word, DPR '+dpr,async()=>{
      const hit=await page.evaluate(()=>{selectWords('repeated',0);return syntheticClick('repeated',3);});assert.equal(hit.start,source.indexOf('repeated',source.indexOf('\\begin{customresult}')));
      const missing=await page.evaluate(()=>{getSelection().removeAllRanges();return syntheticClick('repeated',1);});assert.equal(missing.start,source.indexOf('repeated',source.indexOf('repeated')+1));
    });
    await check('Generated headings do not jump to editable headings, DPR '+dpr,async()=>{
      const hit=await page.evaluate(()=>{selectWords('Generated');return syntheticClick('Generated');});assert.equal(hit,null);
    });
    await check('Late click from an older compilation is rejected, DPR '+dpr,async()=>{
      const hit=await page.evaluate(()=>{currentSource+=' changed';getSelection().removeAllRanges();return syntheticClick('repeated',1);});assert.equal(hit,null);await page.evaluate(source=>{currentSource=source;},source);
    });
    await check('Click on equation chooses its complete LaTeX expression, DPR '+dpr,async()=>{
      const hit=await page.evaluate(()=>{getSelection().removeAllRanges();return syntheticClick('E');});assert.equal(hit.kind,'math');assert.equal(source.slice(hit.start,hit.end),'$E=mc^2$');
    });
    await page.screenshot({path:path.join(output,'notes-dpr-'+dpr+'.png'),fullPage:true});
    if(dpr===1){
      await check('Beamer physical mapping covers repeated words and custom theorem prose',async()=>{
        const value=await page.evaluate(async()=>{
          const {manageBeamerDeck,parseBeamerDeck}=await import('/beamer-model.mjs'),{compileBeamerDeck}=await import('/beamer-typesetter.mjs');
          const deck=manageBeamerDeck(String.raw`\newtheorem{customresult}[theorem]{Custom result}
\begin{frame}{First generated title}First repeated word. \only<2>{Reveal word.}\end{frame}
\begin{frame}{Second generated title}Second repeated word. \begin{block}{Block heading}A repeated word in a block.\end{block}\begin{customresult}A repeated word in a custom theorem.\end{customresult}\end{frame}`);
          window.currentSource=deck.source;window.parsed=parseBeamerDeck(deck.source,deck.beamer);window.result=await compileBeamerDeck(renderer,deck);sync.setNavigation(result.navigation);await render(680);return {status:result.status,mapped:!!result.navigation,error:result.navigationError,pages:result.pageFrames,ids:parsed.frames.map(frame=>frame.id)};
        });assert.equal(value.status,0);assert.equal(value.mapped,true,value.error);assert.deepEqual(value.pages,[value.ids[0],value.ids[0],value.ids[1]]);
      });
      for(const occurrence of [0,1,2,3,4])await check('Repeated Beamer word uses physical frame-local occurrence '+occurrence,async()=>{
        const rect=await page.evaluate(occurrence=>wordRect('repeated',occurrence),occurrence);assert.ok(rect);await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);const {hit,frames}=await page.evaluate(()=>({hit:jumps.at(-1),frames:parsed.frames}));
        assert.ok(hit,JSON.stringify(await page.evaluate(()=>failures)));const frame=frames[occurrence<2?0:1];assert.equal(hit.frameId,frame.id);assert.equal(hit.source,frame.body);
        const occurrences=[...frame.body.matchAll(/repeated/g)].map(x=>x.index);assert.equal(hit.start,occurrences[occurrence<2?0:occurrence-2]);
      });
      await page.screenshot({path:path.join(output,'beamer.png'),fullPage:true});
    }
    await page.evaluate(()=>{sync.destroy();renderer.destroy();});await browser.close();browser=null;
  }
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await fsp.writeFile(path.join(output,'report.json'),JSON.stringify({checks,errors,network},null,2));}
