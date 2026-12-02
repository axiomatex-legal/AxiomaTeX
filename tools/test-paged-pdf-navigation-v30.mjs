/** Actual traditional LaTeX -> PDF.js -> production bounded preview/PDFSync.
 * A deliberately one-line text area forces real cross-page word/font breaks. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';

const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_PAGED_NAV_OUTPUT||path.join(project,'tests/v30-paged-navigation'));
fs.mkdirSync(output,{recursive:true});
const html='<!doctype html><html><head><link rel="stylesheet" href="/pdf-navigation.css"><style>body{margin:0;font:14px system-ui;background:#eee}#scroll{height:190px;width:680px;overflow:auto;margin:20px;background:#ddd}#pdf{display:flex;flex-direction:column;align-items:flex-start;gap:12px}.pdf-page{margin:0 8px;flex:none}#status{padding:15px}</style></head><body><div id="status">Cross-page navigation fixture</div><div id="scroll"><div id="pdf" class="pdf-preview"></div></div></body></html>';
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf'};
const requests=[],errors=[];
const server=http.createServer((req,res)=>{const route=new URL(req.url,'http://localhost').pathname;if(route==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+decodeURIComponent(route));if(!file.startsWith(assets+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){requests.push(route);res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}),page=await browser.newPage({viewport:{width:1100,height:850},deviceScaleFactor:1});
page.on('pageerror',error=>errors.push(error.stack||String(error)));await page.route('**/*',route=>route.request().url().startsWith(origin)||/^(?:blob|data):/.test(route.request().url())?route.continue():(requests.push(route.request().url()),route.abort()));
let report;
try{
 await page.goto(origin);
 const fixture=await page.evaluate(async()=>{
  const {Typesetter}=await import('/typesetter.mjs'),{makeNavigableRenderDocument}=await import('/render-document.mjs'),nav=await import('/pdf-navigation.mjs');
  window.renderer=new Typesetter();await renderer.load();
  window.source=String.raw`\documentclass[10pt]{article}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{lmodern}
\usepackage[paperwidth=80mm,paperheight=50mm,textwidth=44pt,textheight=11pt,top=12mm,left=8mm,noheadfoot]{geometry}
\pagestyle{empty}
\setlength{\parindent}{0pt}
\setlength{\parskip}{0pt}
\clubpenalty=0
\widowpenalty=0
\brokenpenalty=0
\hyphenpenalty=0
\pretolerance=-1
\hyphenation{hy-phen-ation}
\begin{document}
`+Array.from({length:5},()=>String.raw`Some hyphenation appears naturally.\par
\emph{alpha italic \textnormal{upright} later}\par`).join('\n')+'\n\\end{document}\n';
  window.result=await renderer.document(makeNavigableRenderDocument(source));if(result.status!==0||!result.pdf||!result.navigation)return {status:result.status,error:result.log||result.navigationError};
  // Discover the actual split geometry from PDF.js text and its embedded fonts.
  // This does not rasterize the document; measured production paints below are
  // counted separately and must stay limited to the local three-page context.
  const pdf=await renderer.openPDF(result.pdf),words=[];
  for(let number=1;number<=pdf.numPages;number++){
   const p=await pdf.getPage(number);await p.getOperatorList();const content=await p.getTextContent();for(const [name,style] of Object.entries(content.styles)){try{const font=p.commonObjs.get(name);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';}catch{}}
   await document.fonts.ready;const ctx=document.createElement('canvas').getContext('2d');words.push(...nav.pdfRunWords(content.items,number,(item,text)=>{ctx.font=Math.hypot(item.transform[2],item.transform[3])+'px '+(content.styles[item.fontName].fontFamily||'serif');return ctx.measureText(text).width;}));p.cleanup();
  }
  window.regions=nav.bindNavigationWords(nav.navigationRegions(result.navigation),words);
  window.split=regions.find(region=>region.entry.expected==='hyphenation'&&region.end.page>6&&new Set(region.boxes?.map(box=>box.page)||[]).size===2);
  window.fontBoundary=regions.find(region=>region.entry.followingFont&&region.end.page>6&&region.boxes?.some(box=>box.page===region.end.page-1));
  const pages=pdf.numPages;await pdf.destroy();return {status:result.status,pages,pdf:Array.from(result.pdf),source,split:split?{entry:split.entry,startPage:split.boxes[0].page,endPage:split.end.page,parts:split.boxes.map(box=>box.text)}:null,fontBoundary:fontBoundary?{entry:fontBoundary.entry,inkPage:fontBoundary.boxes[0].page,endpointPage:fontBoundary.end.page}:null,cross:regions.filter(region=>region.boxes?.some(box=>box.page!==region.end.page)).slice(0,12).map(region=>({entry:region.entry,pages:region.boxes.map(box=>box.page),end:region.end.page}))};
 });
 fs.writeFileSync(path.join(output,'fixture.tex'),fixture.source||'');if(fixture.pdf)fs.writeFileSync(path.join(output,'fixture.pdf'),Buffer.from(fixture.pdf));delete fixture.pdf;
 assert.equal(fixture.status,0,fixture.error);assert.ok(fixture.split,'The real fixture must hyphenate a source word across two physical pages: '+JSON.stringify(fixture));assert.ok(fixture.fontBoundary,'The real fixture must move a font endpoint to the following physical page: '+JSON.stringify(fixture));
 console.log('PASS actual TeX fixture has forced cross-page hyphenation and a following-font endpoint');
 report=await page.evaluate(async()=>{
  const {createPagedPDFPreview}=await import('/paged-pdf-preview.mjs'),{createPDFSync}=await import('/pdf-sync.mjs');
  const container=document.getElementById('pdf'),scrollRoot=document.getElementById('scroll'),checks=[],failures=[];let view,sync,active=0,peak=0,paintCalls=[],registered=new Set(),requests=0,scrolls=[];
  const check=(name,condition,details={})=>{if(!condition)throw Error(name+' '+JSON.stringify(details));checks.push({name,ok:true,...details});};
  const wait=async predicate=>{for(let i=0;i<300;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Page context did not become ready.');};
  const originalScroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){scrolls.push(Number(this.closest?.('[data-page]')?.dataset.page)||null);return originalScroll.call(this,options);};
  const openPDF=async bytes=>{const pdf=await renderer.openPDF(bytes),wrapped=new Map();return {numPages:pdf.numPages,destroy:()=>pdf.destroy(),getPage:async number=>{if(wrapped.has(number))return wrapped.get(number);const p=await pdf.getPage(number),proxy=new Proxy(p,{get(target,key){if(key==='render')return options=>{paintCalls.push(number);active++;peak=Math.max(peak,active);const task=target.render(options);return {promise:task.promise.finally(()=>active--),cancel:()=>task.cancel()};};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});wrapped.set(number,proxy);return proxy;}};};
  function setup(){
   view?.destroy();sync?.destroy();container.replaceChildren();scrollRoot.scrollTop=0;paintCalls=[];registered=new Set();requests=0;scrolls=[];peak=0;
   sync=createPDFSync({container,getSource:()=>source,onUnavailable:message=>failures.push(message),onPageRequest:number=>{requests++;return view.requestPage(number);},getCurrentPage:()=>view.getCurrentPage()});
   view=createPagedPDFPreview({typesetter:{openPDF,pdfjs:renderer.pdfjs},container,scrollRoot,onDocument:()=>sync.setNavigation(result.navigation,result.navigationError),onPage:record=>{registered.add(record.pageNumber);sync.registerPage(record);},onPageRelease:number=>{registered.delete(number);sync.unregisterPage(number);},onError:error=>failures.push(error.message)});
  }
  async function show(){setup();await view.show(result.pdf.slice(),1000,{context:{source}});await wait(()=>active===0&&registered.has(1)&&registered.has(2));}
  async function inverse(region){for(const box of region.boxes){const record=view.getPages().find(page=>page.pageNumber===box.page);check('required physical word page remains registered',!!record,{page:box.page});const [x,y]=record.viewport.convertToViewportPoint((box.left+box.right)/2,box.y+box.fontHeight*.35),bounds=record.wrapper.getBoundingClientRect(),scrollBounds=scrollRoot.getBoundingClientRect();scrollRoot.scrollTop+=bounds.top+y-(scrollBounds.top+scrollBounds.height/2);await new Promise(resolve=>requestAnimationFrame(resolve));const moved=record.wrapper.getBoundingClientRect();getSelection().removeAllRanges();const hit=sync.resolveDoubleClick({target:record.textLayer,clientX:moved.left+x,clientY:moved.top+y,preventDefault(){}},{textLayer:record.textLayer,pageNumber:box.page});check('each real printed word part resolves to its exact source occurrence',hit?.start===region.entry.start&&hit?.end===region.entry.end,{part:box.text,page:box.page,hitStart:hit?.start,expectedStart:region.entry.start});}}
  await show();check('initial display does not rasterize the long document',new Set(paintCalls).size<=3,{painted:[...new Set(paintCalls)],pages:container.children.length});
  const endpoint=split.end.page;scrolls=[];const before=paintCalls.length,requested=await view.requestPage(endpoint),context=[endpoint-1,endpoint,endpoint+1].filter(number=>number<=container.children.length);
  check('an explicit endpoint request awaits its direct physical neighbors',requested&&context.every(number=>registered.has(number)),{endpoint,registered:[...registered].sort((a,b)=>a-b)});
  check('neighbor preparation scrolls only the requested page',scrolls.length===1&&scrolls[0]===endpoint,{scrolls:scrolls.slice()});
  check('neighbor preparation does not recursively rasterize the document',paintCalls.slice(before).every(number=>context.includes(number)),{painted:paintCalls.slice(before),context});
  const forward=await sync.highlightSourceRange({...split.entry,source});check('source selection highlights both halves of the real cross-page word',forward?.count===2,{count:forward?.count,failures:failures.slice()});await inverse(split);
  await show();const target=container.querySelector('[data-page="'+endpoint+'"]');target.scrollIntoView({block:'center'});await wait(()=>context.every(number=>registered.has(number)));
  const rootBounds=scrollRoot.getBoundingClientRect(),previous=container.querySelector('[data-page="'+(endpoint-1)+'"]').getBoundingClientRect();check('at high zoom the preceding page is outside the observer margin',previous.bottom<rootBounds.top-rootBounds.height*.7,{previousBottom:previous.bottom,rootTop:rootBounds.top,height:rootBounds.height});
  check('scroll arrival prepares direct neighbors without an explicit source request',requests===0&&context.every(number=>registered.has(number)),{registered:[...registered].sort((a,b)=>a-b)});
  const arrived=await sync.highlightSourceRange({...split.entry,source});check('an already-visible endpoint keeps exact cross-page source navigation',arrived?.count===2&&requests===0,{count:arrived?.count,requests});
  await show();const fontTarget=fontBoundary.end.page;await view.requestPage(fontTarget);const fontResult=await sync.highlightSourceRange({...fontBoundary.entry,source});check('following-font source endpoints find the previous page’s exact word',fontResult?.count===fontBoundary.boxes.length,{count:fontResult?.count,endpoint:fontTarget,inkPages:fontBoundary.boxes.map(box=>box.page)});await inverse(fontBoundary);
  for(const number of [3,10,17,24,31,38].filter(number=>number<=container.children.length)){await view.requestPage(number);await new Promise(resolve=>setTimeout(resolve,40));}
  check('successive distant navigation keeps a bounded cache and two raster jobs',view.getPages().length<=8&&peak<=2,{cached:view.getPages().length,peakRasterJobs:peak,registered:[...registered].sort((a,b)=>a-b)});
  window.pagedProof={view,sync};return {ok:true,scope:'Real bundled PDFLaTeX, embedded-font PDF.js text, bounded production preview and source mapping. Initial fixture discovery reads text/operator lists without rasterization.',checks,failures};
 });
 await page.screenshot({path:path.join(output,'bounded-cross-page-navigation.png')});assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);assert.deepEqual(report.failures,[]);report.fixture=fixture;for(const check of report.checks)console.log('PASS '+check.name);
}catch(error){report={...report,ok:false,error:error.stack};throw error;}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({...report,errors,requests},null,2)+'\n');await page.evaluate(()=>{window.pagedProof?.view.destroy();window.pagedProof?.sync.destroy();window.renderer?.destroy();}).catch(()=>{});await browser.close();await new Promise(resolve=>server.close(resolve));}
