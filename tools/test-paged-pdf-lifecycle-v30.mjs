import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

/** Production paged-view controller with a deliberately delayed PDF adapter.
 * These are DOM/cancellation tests; they do not claim actual PDF/TeX rendering. */
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_PAGED_LIFECYCLE_OUTPUT||path.join(project,'tests/v30-paged-lifecycle'));
fs.mkdirSync(output,{recursive:true});
const html='<!doctype html><html><head><style>body{margin:0}#scroll{height:240px;width:430px;overflow:auto}.pdf-page{position:relative;margin:10px}.textLayer{position:absolute;inset:0}canvas{display:block}</style></head><body><div id="scroll"><div id="pdf"></div></div></body></html>';
const server=http.createServer((request,response)=>{
  const route=new URL(request.url,'http://localhost').pathname;
  if(route==='/'){response.setHeader('Content-Type','text/html');response.end(html);return;}
  const file=path.resolve(assets,'.'+route);
  if(!file.startsWith(assets+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){response.writeHead(404);response.end();return;}
  response.setHeader('Content-Type',path.extname(file)==='.mjs'?'text/javascript':'application/octet-stream');fs.createReadStream(file).pipe(response);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:900,height:600}}),errors=[];
page.on('pageerror',error=>errors.push(error.stack));
let report;
try{
  await page.goto('http://127.0.0.1:'+server.address().port);
  report=await page.evaluate(async()=>{
    const {createPagedPDFPreview}=await import('/paged-pdf-preview.mjs');
    const checks=[],check=(name,condition,details={})=>{if(!condition)throw Error(name+' '+JSON.stringify(details));checks.push({name,ok:true,...details});};
    const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
    const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
    const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await tick();}throw Error('Delayed adapter did not reach its expected boundary.');};
    const container=document.getElementById('pdf'),scrollRoot=document.getElementById('scroll');
    function fakePDF(name,{pages=20,holdPaint=false,holdLayer=false}={}){
      const state={name,destroyed:0,paints:0,cancelledPaints:0,layers:0,cancelledLayers:0,cleanups:0,holdPaint,holdLayer,gates:new Map()};
      const pdf={numPages:pages,async destroy(){state.destroyed++;},async getPage(number){return {
        commonObjs:{get(){return null;}},cleanup(){state.cleanups++;},
        getViewport({scale}){return {width:200*scale,height:150*scale};},
        async getTextContent(){return {items:[{str:name+' page '+number}],styles:{},state};},
        render(){state.paints++;const gate=(typeof holdPaint==='function'?holdPaint(number):holdPaint)?deferred():null;if(gate)state.gates.set(number,gate);
          return {promise:gate?.promise||Promise.resolve(),cancel(){state.cancelledPaints++;gate?.reject(Object.assign(Error('cancelled'),{name:'RenderingCancelledException'}));}};}
      };}};return {pdf,state};
    }
    class TextLayer{
      constructor({textContentSource,container}){this.content=textContentSource;this.container=container;this.textDivs=[];}
      async render(){this.content.state.layers++;if(this.content.state.holdLayer){this.gate=deferred();await this.gate.promise;}
        const span=document.createElement('span');span.textContent=this.content.items[0].str;this.container.append(span);this.textDivs.push(span);}
      cancel(){this.content.state.cancelledLayers++;this.gate?.reject(Object.assign(Error('cancelled'),{name:'AbortException'}));}
    }
    function setup(openPDF){
      container.replaceChildren();scrollRoot.scrollTop=0;
      const events={documents:[],pages:[],released:[],errors:[]};
      const view=createPagedPDFPreview({typesetter:{openPDF,pdfjs:{TextLayer}},container,scrollRoot,
        onDocument:context=>events.documents.push(context),onPage:page=>events.pages.push({number:page.pageNumber,context:page.documentContext}),
        onPageRelease:number=>events.released.push(number),onError:error=>events.errors.push(error.message)});
      return {view,events};
    }
    {
      const gate=deferred(),doc=fakePDF('late-open'),{view,events}=setup(()=>gate.promise);
      const pending=view.show(new Uint8Array([1]),200,{context:{name:'late-open'}});view.cancel();gate.resolve(doc.pdf);
      check('a PDF proxy resolving after cancellation is destroyed exactly once',await pending===false&&doc.state.destroyed===1&&events.documents.length===0&&events.pages.length===0,{destroyed:doc.state.destroyed});
      view.destroy();check('repeated cancellation does not destroy the same proxy twice',doc.state.destroyed===1);
    }
    {
      const gate=deferred(),old=fakePDF('old'),fresh=fakePDF('fresh'),{view,events}=setup(bytes=>bytes[0]===1?gate.promise:Promise.resolve(fresh.pdf));
      const first=view.show(new Uint8Array([1]),200,{context:{name:'old'}});
      const second=await view.show(new Uint8Array([2]),200,{context:{name:'fresh'}});gate.resolve(old.pdf);const ignored=await first;
      check('a superseded open never replaces the current document or its page context',second&&ignored===false&&old.state.destroyed===1&&events.documents.length===1&&events.pages.every(page=>page.context.name==='fresh'),{documents:events.documents});
      view.destroy();check('the current proxy is released when its view closes',fresh.state.destroyed===1);
    }
    {
      const doc=fakePDF('paint',{holdPaint:true}),{view,events}=setup(()=>Promise.resolve(doc.pdf));
      const pending=view.show(new Uint8Array([3]),200,{context:{name:'paint'}});await wait(()=>doc.state.paints>0);view.cancel();
      check('cancelling a pending raster task leaves no page callback or installed canvas',await pending===false&&doc.state.cancelledPaints===1&&doc.state.destroyed===1&&events.pages.length===0&&container.children.length===0);
    }
    {
      const doc=fakePDF('text',{holdLayer:true}),{view,events}=setup(()=>Promise.resolve(doc.pdf));
      const pending=view.show(new Uint8Array([4]),200,{context:{name:'text'}});await wait(()=>doc.state.layers>0);view.destroy();
      check('closing during text-layer rendering cancels it without a stale installation',await pending===false&&doc.state.cancelledLayers===1&&doc.state.destroyed===1&&events.pages.length===0&&container.children.length===0);
    }
    {
      const doc=fakePDF('neighbors',{holdPaint:number=>number===9||number===11}),{view,events}=setup(()=>Promise.resolve(doc.pdf));
      await view.show(new Uint8Array([6]),200,{context:{name:'neighbors'}});let finished=false;const pending=view.requestPage(10).then(value=>{finished=true;return value;});
      await wait(()=>doc.state.gates.has(9)&&doc.state.gates.has(11));
      check('an endpoint request remains pending while either physical neighbor is painting',!finished&&events.pages.some(page=>page.number===10)&&!events.pages.some(page=>page.number===9||page.number===11));
      doc.state.gates.get(9).resolve();doc.state.gates.get(11).resolve();
      check('a completed endpoint request registers its direct preceding and following pages',await pending&&[9,10,11].every(number=>view.getPages().some(page=>page.pageNumber===number)));
      view.destroy();
    }
    {
      const doc=fakePDF('cancel-neighbors',{holdPaint:number=>number===9||number===11}),{view,events}=setup(()=>Promise.resolve(doc.pdf));
      await view.show(new Uint8Array([7]),200,{context:{name:'cancel-neighbors'}});const pending=view.requestPage(10);await wait(()=>doc.state.gates.has(9)&&doc.state.gates.has(11));const installed=events.pages.length;view.cancel();
      check('cancelling neighbor preparation settles the request without late page callbacks',await pending===false&&events.pages.length===installed&&doc.state.cancelledPaints===2&&doc.state.destroyed===1);
    }
    {
      const doc=fakePDF('captured');let opens=0,current=true,visible=true;
      const {view,events}=setup(()=>{opens++;return Promise.resolve(doc.pdf);}),bytes=new Uint8Array([5]),context={name:'captured',source:'accepted source'};
      await view.show(bytes,200,{isCurrent:()=>current,isVisible:()=>visible,context});await tick();
      const first=container.querySelector('[data-page="1"] .textLayer');
      await view.show(bytes,200,{isCurrent:()=>current,isVisible:()=>visible,context});
      check('an unchanged PDF and width reuse the installed page and open proxy',opens===1&&events.documents.length===1&&first===container.querySelector('[data-page="1"] .textLayer'));
      current=false;const shown=await view.requestPage(20);
      check('an accepted visual snapshot can paint an unseen page after source invalidation',shown&&container.querySelector('[data-page="20"] .textLayer')?.textContent==='captured page 20'&&events.pages.at(-1).context.source==='accepted source');
      for(const number of [1,4,7,10,13,16,19,20]){await view.requestPage(number);await tick();}
      check('visiting distant pages releases old page resources and bounds the ordinary cache',events.released.length>0&&view.getPages().length<=8,{cached:view.getPages().length,released:events.released.length});
      visible=false;check('a no-longer-visible document cannot service a new page request',await view.requestPage(2)===false);
      view.destroy();check('snapshot disposal cancels remaining work without surfacing errors',doc.state.destroyed===1&&events.errors.length===0,{errors:events.errors});
    }
    return {ok:true,scope:'Production paged controller with delayed PDF/TextLayer adapters; DOM, lifecycle and resource tests, not actual PDFLaTeX rendering.',checks};
  });
  assert.deepEqual(errors,[]);assert.equal(report.checks.length,14);
  for(const check of report.checks)console.log('PASS '+check.name);
}catch(error){report={...report,ok:false,error:error.stack};throw error;}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({...report,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
