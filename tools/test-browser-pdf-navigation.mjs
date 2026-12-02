import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v13-pdf-navigation-browser');
await fsp.mkdir(output,{recursive:true});
const source=String.raw`First repeated word with [[Outer measure and its properties|(Lebesgue) Outer Measure]].

Second repeated word appears here.

\section{A clear heading}
Third repeated word appears here. Inline $E=mc^2$ for energy.
\begin{equation}a^2+b^2=c^2\end{equation}
\begin{proof}
A repeated word inside a proof.
\end{proof}`;
const html='<!doctype html><html><head><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/pdf-navigation.css"></head><body style="display:block;overflow:auto"><main id="preview" class="pdf-preview" style="align-items:flex-start"></main></body></html>';
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const request=new URL(req.url,'http://localhost');if(request.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+decodeURIComponent(request.pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
const errors=[],checks=[];
async function check(name,fn){await fn();checks.push({name,ok:true});console.log(JSON.stringify(checks.at(-1)));}
try {
  for(const deviceScaleFactor of [1,2]) {
    browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
    const context=await browser.newContext({viewport:{width:1100,height:1000},deviceScaleFactor});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    const status=await page.evaluate(async(source)=>{
      const {Typesetter}=await import('/typesetter.mjs'),{makeNavigableNoteDocument}=await import('/layout.mjs');
      window.renderer=new Typesetter();window.source=source;window.jumps=[];window.paint=0;
      const started=performance.now();window.result=await renderer.document(makeNavigableNoteDocument(source,{title:'Generated title'}));
      window.render=async(width)=>{const generation=++paint;const fragment=await renderer.pages(result.pdf,width,()=>generation===paint,{navigation:result.navigation,onNavigate:range=>jumps.push(range)});if(fragment)document.getElementById('preview').replaceChildren(fragment);};
      await render(600);return {status:result.status,navigation:!!result.navigation,error:result.navigationError,ms:Math.round(performance.now()-started)};
    },source);
    assert.equal(status.status,0);assert.equal(status.navigation,true,status.error);
    checks.push({name:'Original PDF and mapped text geometry match at DPR '+deviceScaleFactor,ok:true,ms:status.ms});console.log(JSON.stringify(checks.at(-1)));
    async function wordRect(word,occurrence=0) {
      return page.evaluate(({word,occurrence})=>{
        let count=0;
        for(const span of document.querySelectorAll('.pdf-text-layer>span')) {
          const text=span.firstChild;if(!text||text.nodeType!==Node.TEXT_NODE)continue;
          let index=-1;while((index=text.data.indexOf(word,index+1))>=0){if(count++!==occurrence)continue;const range=document.createRange();range.setStart(text,index);range.setEnd(text,index+word.length);const rect=range.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height};}
        }
        return null;
      },{word,occurrence});
    }
    for(const width of [600,380,820]) {
      await page.evaluate(width=>render(width),width);
      await check(`PDF word selection at width ${width}, DPR ${deviceScaleFactor}`,async()=>{
        const rect=await wordRect('repeated',1);assert.ok(rect&&rect.width>15&&rect.height>5);
        await page.mouse.move(rect.x+.7,rect.y+rect.height*.55);await page.mouse.down();await page.mouse.move(rect.x+rect.width-.7,rect.y+rect.height*.55,{steps:8});await page.mouse.up();
        assert.equal(await page.evaluate(()=>getSelection().toString()),'repeated');
      });
      await check(`Double-click selects the second occurrence at width ${width}, DPR ${deviceScaleFactor}`,async()=>{
        const rect=await wordRect('repeated',1);await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);
        const jump=await page.evaluate(()=>jumps.at(-1));assert.equal(jump?.start,source.indexOf('repeated',source.indexOf('repeated')+1));assert.equal(jump.end,jump.start+'repeated'.length);assert.equal(jump.exact,true);
      });
      await check(`Alias display maps to the original link at width ${width}, DPR ${deviceScaleFactor}`,async()=>{
        const rect=await wordRect('Lebesgue');await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);
        const jump=await page.evaluate(()=>jumps.at(-1));assert.equal(jump?.start,source.indexOf('[['));assert.equal(jump.kind,'link');assert.equal(source.slice(jump.start,jump.end),'[[Outer measure and its properties|(Lebesgue) Outer Measure]]');
      });
    }
    await check('Generated title does not navigate to unrelated source at DPR '+deviceScaleFactor,async()=>{
      const rect=await wordRect('Generated');await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);assert.equal(await page.evaluate(()=>jumps.at(-1)),null);
    });
    await check('Clicking blank PDF background does not navigate at DPR '+deviceScaleFactor,async()=>{
      const count=await page.evaluate(()=>jumps.length);await page.mouse.dblclick(25,900);assert.equal(await page.evaluate(()=>jumps.length),count);
    });
    await page.screenshot({path:path.join(output,'selectable-pdf-dpr-'+deviceScaleFactor+'.png'),fullPage:true});
    await check('Superseded page rendering releases jobs at DPR '+deviceScaleFactor,async()=>{
      const state=await page.evaluate(async()=>{const task=renderer.pages(result.pdf,500,()=>true);renderer.cancelPages();const cancelledResult=await task;return {cancelled:cancelledResult===null,jobs:renderer.pageJobs.size};});assert.deepEqual(state,{cancelled:true,jobs:0});
    });
    if(deviceScaleFactor===1)await check('Unsupported marker consumption retains the original PDF',async()=>{
      const state=await page.evaluate(async()=>{const {makeNavigableNoteDocument}=await import('/layout.mjs');const source=String.raw`\def\assign{\count10=}\assign 3 Alpha beta.`;const mapped=makeNavigableNoteDocument(source),result=await renderer.document(mapped);const pdf=await renderer.openPDF(result.pdf),page=await pdf.getPage(1),text=(await page.getTextContent()).items.map(item=>item.str||'').join('');await pdf.destroy();return {status:result.status,navigation:result.navigation,text};});assert.equal(state.status,0);assert.equal(state.navigation,null);assert.ok(state.text.includes('Alpha beta.'));
    });
    if(deviceScaleFactor===1) {
      await check('Both printed halves of a hyphenated word navigate to its complete source word',async()=>{
        const split=Array.from({length:8},(_,i)=>`Paragraph ${i+1}. A repeated word occurs with a long incomprehensibility phenomenon in ordinary mathematical prose.`).join('\n\n');
        const state=await page.evaluate(async source=>{const {makeNavigableNoteDocument}=await import('/layout.mjs');window.source=source;window.result=await renderer.document(makeNavigableNoteDocument(source,{pdfSettings:{paper:'a6',fontSize:12,lineSpacing:1.5}}));await render(580);return {navigation:!!result.navigation,error:result.navigationError};},split);
        assert.equal(state.navigation,true,state.error);
        for(const part of ['ordi-','nary']) {
          const rect=await wordRect(part);assert.ok(rect,'The fixture must actually hyphenate ordinary');
          await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);
          const jump=await page.evaluate(()=>jumps.at(-1));assert.equal(jump?.start,split.indexOf('ordinary'),part);assert.equal(jump.end,jump.start+'ordinary'.length);
        }
      });
      await check('Adjacent measure measurement measure use the clicked source occurrence',async()=>{
        const similar='measure measurement measure';
        await page.evaluate(async source=>{const {makeNavigableNoteDocument}=await import('/layout.mjs');window.result=await renderer.document(makeNavigableNoteDocument(source));await render(580);},similar);
        for(const [word,occurrence,offset] of [['measure',0,0],['measurement',0,8],['measure',2,20]]) {
          const rect=await wordRect(word,occurrence);assert.ok(rect);await page.mouse.dblclick(rect.x+rect.width*.5,rect.y+rect.height*.5);
          const jump=await page.evaluate(()=>jumps.at(-1));assert.equal(jump?.start,offset,word+' '+occurrence);
        }
      });
    }
    await page.evaluate(()=>{renderer.cancelPages();renderer.engine.close();});
    await browser.close();browser=null;
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();await new Promise(resolve=>server.close(resolve));await fsp.writeFile(path.join(output,'verification.json'),JSON.stringify({checks,errors},null,2)+'\n');
}
