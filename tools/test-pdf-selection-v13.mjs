import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full-app selectable PDF QA using actual offline WASM PDFLaTeX and Chromium.
 * Native vault storage/export is a local test fixture; this is not a Windows
 * installation test. Source navigation is verified by a separate harness. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_PDF_SELECTION_OUTPUT||path.join(project,'tests/v13-pdf-selection'));
fs.mkdirSync(output,{recursive:true});
const first=String.raw`\noindent ALPHA establishes a careful argument with clear reasoning and precise language. BETA follows on the next portion of the paragraph because the line must wrap while retaining selectable text. GAMMA completes the paragraph with a concrete conclusion.`;
const source=first+'\n\n'+String.raw`\noindent DELTA begins the next paragraph. Mathematicians use selection to copy text accurately from the actual PDF.`+'\n\n'+String.raw`\newpage`+'\n\n'+Array.from({length:24},(_,i)=>'Paragraph '+(i+1)+' examines a different part of this argument. Exact text selection should continue throughout the page.').join('\n\n');
const initial=()=>JSON.stringify({schemaVersion:1,notes:[{id:'selection-note',title:'PDF Selection Laboratory',source,updatedAt:'2026-09-08T00:00:00Z',pdfSettings:{paper:'a5',fontSize:14,lineSpacing:1.12,orientation:'portrait',margins:{top:12,right:12,bottom:12,left:12}}}],activeId:'selection-note',settings:{fontSize:21,preamble:''}});
let raw=initial();
const info={id:'selection-vault',name:'Selection test vault',path:path.join(output,'native-stub'),token:'selection:1',legacy:false,lastError:''};
const api=(name,args)=>{
  if(name==='vaultInfo')return info;if(name==='readVault')return raw;
  if(name==='saveVault'){if(args[1]!==info.token)return false;raw=args[0];return true;}
  if(name==='readAttachments')return {ok:true,files:[]};
  if(name==='ocrStatus')return {available:true,configured:false,remembered:false,storage:'session'};
  if(name==='exportFile')return {ok:true,path:path.join(output,String(args[0]))};
  throw new Error('Unexpected native fixture call: '+name);
};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.woff2':'font/woff2','.png':'image/png'};
const errors=[],consoleErrors=[],checks=[],servedHashes={},requests=[];
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/__native'){let body='';for await(const chunk of req)body+=chunk;const q=JSON.parse(body);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result:api(q.name,q.args)}));return;}
    const relative=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname),file=path.resolve(assets,'.'+relative);
    if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();requests.push({missing:relative});return;}
    if(/\.(?:mjs|js|css|html)$/.test(file))servedHashes[relative]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');fs.createReadStream(file).pipe(res);
  }catch(error){res.writeHead(500);res.end(String(error));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const launchBrowser=()=>chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
let page,browser;
async function check(name,run){const start=Date.now();try{const details=await run();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,ms:Date.now()-start,error:error.stack});await page?.screenshot({path:path.join(output,'FAIL-'+name.replace(/[^a-z0-9]/gi,'-')+'.png')}).catch(()=>{});throw error;}}
try {
  for(const dpr of [1,2]) {
    let exportedWordBox;
    // This headless shell runs one OS process; isolate DPR contexts in separate
    // processes because closing the last context can shut that shell down.
    browser=await launchBrowser();
    raw=initial();
    const context=await browser.newContext({viewport:{width:1440,height:1100},deviceScaleFactor:dpr,permissions:['clipboard-read','clipboard-write']});
    await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin)||/^(?:data|blob):/.test(url))route.continue();else{requests.push({blockedExternal:url});route.abort();}});
    await context.addInitScript(()=>{
      const sync=(name,...args)=>{const xhr=new XMLHttpRequest();xhr.open('POST','/__native',false);xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({name,args}));if(xhr.status!==200)throw new Error(xhr.responseText);return JSON.parse(xhr.responseText).result;};
      window.Native={vaultInfo:()=>sync('vaultInfo'),readVault:()=>sync('readVault'),saveVault:(...args)=>sync('saveVault',...args),readAttachments:async q=>sync('readAttachments',q),ocrStatus:async()=>sync('ocrStatus'),onExport:()=>{},onImport:()=>{},exportFile:async(...args)=>sync('exportFile',...args)};
    });
    page=await context.newPage();page.setDefaultTimeout(15000);
    page.on('pageerror',error=>errors.push({dpr,error:error.stack||String(error)}));page.on('console',message=>{if(message.type()==='error')consoleErrors.push({dpr,text:message.text()});});
    const pane=()=>page.locator('.workspace-pane').first(),preview=()=>pane().locator('[data-id="pdf-preview"]');
    const controller=(method,...args)=>page.evaluate(({method,args})=>AxiomWorkspace.panes[0].controller[method](...args),{method,args});
    const waitPages=async(expectedWidth)=>{
      await page.waitForFunction(expected=>{const p=document.querySelector('.workspace-pane'),pages=p?.querySelectorAll('.pdf-page');return pages?.length>=3&&pages[0].querySelector('.pdf-text-layer span')&&(!expected||Math.abs(pages[0].getBoundingClientRect().width-expected)<2);},expectedWidth,{timeout:90000});
    };
    const wordRect=async(word,occurrence=0)=>page.evaluate(({word,occurrence})=>{
      let count=0;
      for(const span of document.querySelector('.workspace-pane').querySelectorAll('.pdf-text-layer span')){
        const text=span.firstChild;if(text?.nodeType!==Node.TEXT_NODE)continue;let at=-1;
        while((at=text.data.indexOf(word,at+1))>=0){if(count++!==occurrence)continue;const range=document.createRange();range.setStart(text,at);range.setEnd(text,at+word.length);const rect=range.getBoundingClientRect();return {x:rect.x,y:rect.y,width:rect.width,height:rect.height};}
      }return null;
    },{word,occurrence});
    const selectWord=async word=>{
      const rect=await wordRect(word);assert.ok(rect&&rect.width>8&&rect.height>4,JSON.stringify(rect));
      const box=await preview().locator('.pdf-page').first().boundingBox();await page.mouse.click(box.x+8,rect.y+rect.height*.55);
      await page.mouse.move(rect.x+.7,rect.y+rect.height*.55);await page.mouse.down();await page.mouse.move(rect.x+rect.width-.7,rect.y+rect.height*.55,{steps:10});await page.mouse.up();
      assert.equal(await page.evaluate(()=>getSelection().toString()),word);return rect;
    };
    const geometry=async()=>page.evaluate(()=>{
      const page=document.querySelector('.workspace-pane .pdf-page'),canvas=page.querySelector('canvas'),layer=page.querySelector('.pdf-text-layer');
      const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
      const spans=[...layer.querySelectorAll('span')].filter(span=>span.textContent);
      return {page:rect(page),canvas:rect(canvas),layer:rect(layer),ratio:canvas.width/canvas.getBoundingClientRect().width,transparent:spans.every(span=>getComputedStyle(span).color==='rgba(0, 0, 0, 0)'),spanCount:spans.length};
    });
    const assertGeometry=async()=>{const g=await geometry();for(const name of ['canvas','layer'])for(const axis of ['x','y','width','height'])assert.ok(Math.abs(g.page[axis]-g[name][axis])<1.1,JSON.stringify(g));assert.ok(Math.abs(g.ratio-dpr)<.01);assert.equal(g.transparent,true);return g;};
    await page.goto(origin);
    await page.waitForFunction(()=>document.querySelector('[data-id="compile-status"]')?.dataset.state==='ready',undefined,{timeout:90000});
    await page.evaluate(async()=>{const {Typesetter}=await import('/typesetter.mjs');const original=Typesetter.prototype.pages;Typesetter.prototype.pages=function(...args){window.latestTypesetter=this;return original.apply(this,args);};});
    await check('Actual offline PDF opens with selectable pages at DPR '+dpr,async()=>{
      await controller('setMode','pdf');await waitPages();
      const bytes=await controller('getPDF'),file=path.join(output,'actual-note-dpr-'+dpr+'.pdf');fs.writeFileSync(file,Buffer.from(Object.values(bytes)));
      const extracted=spawnSync('pdftotext',['-bbox',file,'-'],{encoding:'utf8'});assert.equal(extracted.status,0,extracted.stderr);
      const word=extracted.stdout.match(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">ALPHA<\/word>/),paper=extracted.stdout.match(/<page width="([\d.]+)"/);assert.ok(word&&paper);
      exportedWordBox={left:Number(word[1]),top:Number(word[2]),right:Number(word[3]),bottom:Number(word[4]),pageWidth:Number(paper[1])};
      return {pdfBytes:Object.keys(bytes).length,pages:await preview().locator('.pdf-page').count(),geometry:await assertGeometry()};
    });
    await check('Mouse selection and Ctrl+C copy the real PDF text at DPR '+dpr,async()=>{
      const rect=await selectWord('ALPHA');await page.keyboard.press('Control+c');
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'ALPHA');
      const g=await geometry(),scale=g.page.width/exportedWordBox.pageWidth,expectedLeft=g.page.x+exportedWordBox.left*scale,expectedWidth=(exportedWordBox.right-exportedWordBox.left)*scale;
      assert.ok(Math.abs(rect.x-expectedLeft)<2,'Selected word starts over its actual PDF glyphs');
      assert.ok(Math.abs(rect.width-expectedWidth)<Math.max(3,expectedWidth*.035),'Selected word highlight matches actual PDF glyph width: '+JSON.stringify({rect,expectedWidth}));
      await page.screenshot({path:path.join(output,'01-selection-dpr-'+dpr+'.png')});return {selected:'ALPHA',rect,expectedWidth,clipboard:'ALPHA'};
    });
    const fontDiagnostics=await page.evaluate(async()=>{
      const job=[...latestTypesetter.pageJobs][0],page=await job.pdf.getPage(1),content=await page.getTextContent();
      const item=content.items.find(item=>item.str?.startsWith('ALPHA'));
      const font=page.commonObjs.get(item.fontName),span=[...document.querySelectorAll('.pdf-text-layer span')].find(span=>span.textContent.startsWith('ALPHA'));
      const style=getComputedStyle(span);return {item,contentStyle:content.styles[item.fontName],fontKeys:Object.keys(font),font:{name:font.name,loadedName:font.loadedName,fallbackName:font.fallbackName,mimetype:font.mimetype},span:{text:span.textContent,inlineStyle:span.getAttribute('style'),font:style.font,fontFamily:style.fontFamily,fontSize:style.fontSize,transform:style.transform}};
    });
    fs.writeFileSync(path.join(output,'font-diagnostics-dpr-'+dpr+'.json'),JSON.stringify(fontDiagnostics,null,2)+'\n');
    await check('Mouse drag across wrapped lines selects a continuous passage at DPR '+dpr,async()=>{
      const first=await wordRect('ALPHA'),last=await wordRect('BETA');assert.ok(last.y>first.y);
      const box=await preview().locator('.pdf-page').first().boundingBox();await page.mouse.click(box.x+8,first.y+first.height*.55);
      await page.mouse.move(first.x+.7,first.y+first.height*.55);await page.mouse.down();await page.mouse.move(last.x+last.width-.7,last.y+last.height*.55,{steps:18});await page.mouse.up();
      const selected=await page.evaluate(()=>getSelection().toString());assert.equal(selected.replace(/\s+/g,' '),'ALPHA establishes a careful argument with clear reasoning and precise language. BETA');
      await page.keyboard.press('Control+c');assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\s+/g,' '),selected.replace(/\s+/g,' '));
      await page.screenshot({path:path.join(output,'02-multiline-dpr-'+dpr+'.png')});return {selected};
    });
    const baseWidth=(await geometry()).page.width;
    await check('Zoom to 150 percent keeps aligned text and permits horizontal scrolling at DPR '+dpr,async()=>{
      for(let i=0;i<5;i++)await pane().getByRole('button',{name:'Zoom this pane in',exact:true}).click();
      await waitPages(baseWidth*1.5);const g=await assertGeometry();await selectWord('ALPHA');
      const overflow=await pane().locator('[data-id="editor-scroll"]').evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth}));assert.ok(overflow.scroll>overflow.client+100,JSON.stringify(overflow));
      await pane().locator('[data-id="editor-scroll"]').evaluate(el=>el.scrollLeft=el.scrollWidth-el.clientWidth);
      const scrolled=await pane().locator('[data-id="editor-scroll"]').evaluate(el=>el.scrollLeft);assert.ok(scrolled>100);
      await assertGeometry();await pane().locator('[data-id="editor-scroll"]').evaluate(el=>el.scrollLeft=0);
      await page.screenshot({path:path.join(output,'03-zoom150-dpr-'+dpr+'.png')});return {geometry:g,overflow,scrolled};
    });
    await check('Zoom reset and horizontal pane resize retain selection alignment at DPR '+dpr,async()=>{
      await pane().locator('.zoom-reset').click();await waitPages(baseWidth);await assertGeometry();
      const divider=await page.locator('.pane-divider').first().boundingBox();
      await page.mouse.move(divider.x+divider.width/2,divider.y+divider.height/2);await page.mouse.down();await page.mouse.move(divider.x-130,divider.y+divider.height/2,{steps:15});await page.mouse.up();
      const width=await pane().locator('[data-id="editor-scroll"]').evaluate(el=>el.clientWidth-34);await waitPages(width);
      assert.ok(width<baseWidth-100);await assertGeometry();await selectWord('ALPHA');
      await page.screenshot({path:path.join(output,'04-resized-dpr-'+dpr+'.png')});return {baseWidth,resizedWidth:width};
    });
    await check('Leaving PDF during rendering cancels jobs without stale page insertion at DPR '+dpr,async()=>{
      await page.evaluate(async()=>{
        const {Typesetter}=await import('/typesetter.mjs');window.pdfRuns=[];window.pdfRenderers=new Set();
        const original=Typesetter.prototype.pages;Typesetter.prototype.pages=function(...args){pdfRenderers.add(this);const run={done:false};pdfRuns.push(run);const task=original.apply(this,args);task.then(result=>{run.done=true;run.cancelled=result===null;},error=>{run.done=true;run.error=String(error);});return task;};
        const c=AxiomWorkspace.panes[0].controller;for(let i=0;i<8;i++){c.setMode('pdf');c.setMode('live');}
      });
      await page.waitForFunction(()=>pdfRuns.length>=8&&pdfRuns.every(run=>run.done));
      const runs=await page.evaluate(()=>({runs:pdfRuns,jobs:[...pdfRenderers].map(r=>r.pageJobs.size),mode:AxiomWorkspace.panes[0].controller.getMode()}));
      assert.ok(runs.runs.every(run=>run.cancelled&&!run.error));assert.ok(runs.jobs.every(count=>count===0));assert.equal(runs.mode,'live');return runs;
    });
    await check('Closing a pane during PDF rendering cancels its pending jobs at DPR '+dpr,async()=>{
      await controller('setMode','pdf');await waitPages();
      await page.evaluate(()=>{const p=AxiomWorkspace.panes[0];p.controller.setZoom(1.8);p.element.querySelector('.pane-options button[aria-label="Close this pane; notes stay saved"]').click();});
      await page.waitForFunction(()=>pdfRuns.every(run=>run.done)&&[...pdfRenderers].every(r=>r.pageJobs.size===0));
      assert.equal(await page.locator('.workspace-pane[data-type="note"]').count(),0);assert.equal(await page.locator('.workspace-pane[data-type="graph"]').count(),1);
      return {pendingJobs:await page.evaluate(()=>[...pdfRenderers].reduce((sum,r)=>sum+r.pageJobs.size,0))};
    });
    await context.close();await browser.close();page=null;browser=null;
  }
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
} finally {
  fs.writeFileSync(path.join(output,'verification.json'),JSON.stringify({checks,errors,consoleErrors,requests,servedHashes},null,2)+'\n');
  await browser?.close();await new Promise(resolve=>server.close(resolve));
}
