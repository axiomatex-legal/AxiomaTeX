/** Real PDFLaTeX/PDF.js click-to-source regression using the supplied notes.
 * The coordinate oracle reads printed PDF text and font advances independently
 * of cursorMap source offsets. The canonical fixture is never rewritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';

const require=createRequire(import.meta.url),project=fileURLToPath(new URL('../',import.meta.url));
const assets=path.resolve(process.env.AXIOM_NAVIGATION_ASSETS||path.join(project,'app/src/main/assets'));
const output=path.resolve(process.env.AXIOM_NAVIGATION_OUTPUT||path.join(project,'tests/v32-live-navigation'));
fs.mkdirSync(output,{recursive:true});
const fixtureDirectory=path.join(project,'tests/fixtures/v32-navigation');
const source=fs.readFileSync(path.join(fixtureDirectory,'outer-measure.tex'),'utf8');
const embedded=fs.readFileSync(path.join(fixtureDirectory,'heine-borel.tex'),'utf8');
const preamble=String.raw`\usepackage{relsize}
\newcommand{\eps}{\varepsilon}`;
const {TexPackageManager}=require(path.join(project,'desktop/tex-packages.cjs'));
const manager=new TexPackageManager({root:path.resolve(process.env.AXIOM_RELSIZE_CACHE||'/tmp/axiom-v31-verified-cache-0cE4Xs/packages'),
  builtInIndexPath:path.join(assets,'tex/tex-index.json'),fetchImpl:()=>{throw Error('The navigation fixture uses the already verified offline package cache.');}});
const resourceResult=await manager.ensurePackages(['relsize']);
if(!resourceResult.ok)throw Error(JSON.stringify(resourceResult.errors));
const resources=resourceResult.texResources;

const html=String.raw`<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-assist.css">
<style>body{display:block;overflow:hidden;padding:12px}.note-pane{width:780px;height:700px;margin:0;border:1px solid #aaa}.editor-scroll{height:660px;min-height:0;flex:1;overflow:auto}.live-editor{min-height:100%;padding:18px;white-space:pre-wrap}[hidden]{display:none!important}#outside{position:fixed;right:15px;top:12px}</style>
<button id="outside">Outside</button><section class="note-pane"><div class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div></div></section>
<script type="module">
import{LiveEditor}from'/editor.mjs';import{Typesetter}from'/typesetter.mjs';import{createEmbedResolver}from'/embed-model.mjs';
window.changes=[];window.rawPages=[];window.compileRecords=[];window.tokens=[];
window.renderer=new Typesetter();
const originalOpen=renderer.openPDF.bind(renderer);
renderer.openPDF=async bytes=>{const pdf=await originalOpen(bytes),getPage=pdf.getPage.bind(pdf);pdf.getPage=async number=>{
 const page=await getPage(number),getText=page.getTextContent.bind(page);
 page.getTextContent=async(...args)=>{const content=await getText(...args),ctx=document.createElement('canvas').getContext('2d');
  const items=content.items.filter(item=>typeof item.str==='string').map(item=>{let family=content.styles[item.fontName]?.fontFamily||'serif';
   try{const font=page.commonObjs.get(item.fontName);if(font?.loadedName)family='"'+font.loadedName+'"';}catch{}
   ctx.font=Math.hypot(item.transform[2],item.transform[3])+'px '+family;
   return {...item,ascent:Number(content.styles[item.fontName]?.ascent)||.8,advances:[...item.str].map(char=>Math.max(.05,ctx.measureText(char).width))};});
  rawPages.push({number,items});return content;};return page;};return pdf;};
const originalCompile=renderer.engine.compile.bind(renderer.engine);
renderer.engine.compile=async(...args)=>{const result=await originalCompile(...args);compileRecords.push({source:args[0],status:result.status,log:result.log,pdf:result.pdf?Array.from(result.pdf):null});return result;};
await renderer.load();
window.setup=({source,embedded,preamble,resources})=>{
 window.editor?.destroy();
 window.exactSource=source;window.extraPreamble=preamble;window.texResources=resources;
 window.resolver=createEmbedResolver({notes:[{id:'outer',title:'Lebesgue Outer Measure',source},{id:'heine',title:'Heine-Borel Theorem and compact sets',source:embedded}]});
 window.editor=new LiveEditor(document.querySelector('#live'),{getPreamble:()=>extraPreamble,onChange:value=>changes.push(value),onNeedRender:()=>{},getEmbedContext:()=>({resolver,noteId:'outer'})});
 window.setSource=value=>{document.querySelector('#outside').focus();editor.setSource(value);};setSource(source);
};
window.renderAll=async()=>{const parsed=editor.analyzeSource(),groups=new Map();tokens=parsed.tokens;
 for(const token of parsed.renderTokens||parsed.tokens){if(token.type==='text'||!token.complete||editor.cache.has(token.renderKey))continue;
  const key=token.preamble||'';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(token);}
 for(const[preamble,items]of groups){const first=rawPages.length,images=await renderer.fragmentImages(items,preamble,'',{texResources,retainVector:true});
  for(let index=0;index<items.length;index++){const cached=images.get(items[index].renderKey);cached.oracle=rawPages[first+index];editor.cache.set(items[index].renderKey,cached);}}
 editor.refresh();await Promise.all([...editor.el.querySelectorAll('img')].map(img=>img.decode()));
};
window.fragmentReport=()=>tokens.filter(token=>token.type!=='text').map(token=>{const cached=editor.cachedFragment(token);return {start:token.start,end:token.end,type:token.type,sourceLength:token.source.length,expanded:!!token.renderSource,mapLength:cached?.cursorMap?.length,widthEm:cached?.widthEm,heightEm:cached?.heightEm,items:cached?.oracle?.items.map(item=>item.str)};});
window.uniqueProbes=()=>{
 const result=[];
 for(const token of tokens){const cached=editor.cachedFragment(token);if(!cached?.oracle)continue;
  const words=new Set(cached.oracle.items.flatMap(item=>[...item.str.matchAll(/[A-Za-z]{5,}/g)].map(match=>match[0]))),choices=[];
  for(const word of words){const sourceMatches=[...token.source.matchAll(new RegExp('\\b'+word+'\\b','g'))],printedMatches=cached.oracle.items.reduce((count,item)=>count+item.str.split(word).length-1,0);
   if(sourceMatches.length!==1||printedMatches!==1)continue;
   choices.push({name:'Unique prose at '+token.start+': '+word,sourceAt:token.start+sourceMatches[0].index,printed:word,character:2});}
  choices.sort((a,b)=>a.sourceAt-b.sourceAt);
  for(let third=0;third<3;third++){const group=choices.filter(choice=>Math.min(2,Math.floor((choice.sourceAt-token.start)/token.source.length*3))===third),count=Math.min(4,group.length);
   for(let index=0;index<count;index++)result.push(group[Math.floor(index*group.length/count)]);}
 }
 return result.slice(0,60);
};
window.targetPoint=({sourceAt,printed,character=0,printedOccurrence=0,expected=sourceAt+character,scroll=true})=>{
 const token=editor.analyzeSource().tokens.find(token=>token.start<=sourceAt&&sourceAt<token.end),cached=editor.cachedFragment(token);
 if(!cached?.oracle)throw Error('Missing rendered token at '+sourceAt);
 const matches=[];for(const item of cached.oracle.items){for(let at=item.str.indexOf(printed);at>=0;at=item.str.indexOf(printed,at+1))matches.push({item,at});}
 const found=matches[printedOccurrence];if(!found)throw Error('Printed phrase missing: '+printed+' in '+cached.oracle.items.map(item=>item.str).join('|'));
 const {item}=found,index=found.at+character,advance=item.advances.slice(0,index).reduce((a,b)=>a+b,0),total=item.advances.reduce((a,b)=>a+b,0);
 const vector=cached.vector,fontHeight=Math.abs(item.height)||Math.hypot(item.transform[2],item.transform[3]);
 const normalized={x:(item.transform[4]+item.width*(advance+item.advances[index]*.2)/total-vector.crop.x)/vector.crop.width,
  y:(vector.pageHeightPt-item.transform[5]-fontHeight*item.ascent+fontHeight*.45-vector.crop.y)/vector.crop.height};
 const widget=[...editor.el.querySelectorAll('.math-widget')].find(element=>editor.fragmentViews.get(element)?.token.start===token.start),img=widget?.querySelector('img');
 if(!img)throw Error('Missing image at '+token.start);
 let box=img.getBoundingClientRect();const viewport=editor.el.closest('.editor-scroll'),viewportBox=viewport.getBoundingClientRect();
 if(scroll)viewport.scrollTop+=box.top+normalized.y*box.height-(viewportBox.top+viewportBox.height*.42);
 box=img.getBoundingClientRect();return {x:box.left+normalized.x*box.width,y:box.top+normalized.y*box.height,normalized,tokenStart:token.start,
  expected,printed:printed[character],rawRun:item.str,matches:matches.length,mapDisabled:!editor.fragmentViews.get(widget).cached.cursorMap,
  before:{scrollTop:viewport.scrollTop,scrollHeight:viewport.scrollHeight,clientHeight:viewport.clientHeight}};
};
window.capture=()=>{const viewport=editor.el.closest('.editor-scroll'),selection=editor.selection(),native=getSelection(),range=native.rangeCount?native.getRangeAt(0):null,
 rect=range?.getBoundingClientRect(),box=viewport.getBoundingClientRect();return {selection,exact:editor.serialize()===editor.source,unchanged:editor.source===exactSource,
 sourceLength:editor.source.length,changes:changes.length,scrollTop:viewport.scrollTop,scrollHeight:viewport.scrollHeight,clientHeight:viewport.clientHeight,
 caret:rect?{top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right,height:rect.height}:null,viewport:{top:box.top,bottom:box.bottom,left:box.left,right:box.right},
 visible:!!rect&&rect.bottom>=box.top&&rect.top<=box.bottom&&rect.left>=box.left&&rect.right<=box.right,
 around:selection?editor.source.slice(Math.max(0,selection.start-35),selection.start)+'|'+editor.source.slice(selection.start,selection.start+45):null};};
window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
 const filename=path.resolve(assets,'.'+pathname);if(!filename.startsWith(assets+path.sep)||!fs.existsSync(filename)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',mime[path.extname(filename)]||'application/octet-stream');fs.createReadStream(filename).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1100,height:780}}),checks=[],errors=[];
page.setDefaultTimeout(60000);page.on('pageerror',error=>errors.push(String(error.stack)));
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const report={assets,fixtures:{outer:{length:source.length,sha256:digest(source)},embedded:{length:embedded.length,sha256:digest(embedded)}},checks,errors};
const at=(text,occurrence=0)=>{let index=-1;for(let n=0;n<=occurrence;n++)index=source.indexOf(text,index+1);if(index<0)throw Error('Missing fixture source '+text);return index;};
const probes=[
 {name:'Definition opening glyph',sourceAt:at('Let $A'),printed:'Let',character:1},
 {name:'Definition text after first equation',sourceAt:at('where $'),printed:'where',character:2},
 {name:'Nested proof opening prose',sourceAt:at('WTS: Show'),printed:'WTS:',character:1},
 {name:'Nested second proof final word',sourceAt:at('monotocity'),printed:'monotocity',character:4},
 {name:'Examples first proof opening prose',sourceAt:at('countable set.'),printed:'countable set.',character:3},
 {name:'Host word before embedded note',sourceAt:at('Recall the following:'),printed:'Recall the following:',character:9},
 {name:'Host word after embedded note',sourceAt:at('this implies that'),printed:'this implies that',character:7},
 {name:'Nested interval proof late word',sourceAt:at('terminates'),printed:'terminates',character:3},
 {name:'Last host sentence',sourceAt:at('This process gives'),printed:'This process gives',character:7},
 {name:'Definition infimum operator',sourceAt:at('\\inf\\underbrace'),printed:'inf',character:1,expected:at('\\inf\\underbrace')},
 {name:'Definition sum operator',sourceAt:at('\\sum'),printed:'∑'},
 {name:'Nested proof epsilon alias',sourceAt:at('\\eps'),printed:'ε >'},
 {name:'Nested proof less-than-or-equal symbol',sourceAt:at('\\leq'),printed:'≤'},
 {name:'Last nested item quantifier',sourceAt:source.lastIndexOf('\\forall'),printed:'∀',printedOccurrence:1},
];
async function runProbe(probe){try{
  await page.evaluate(()=>setSource(exactSource));await page.evaluate(()=>Promise.all([...editor.el.querySelectorAll('img')].map(img=>img.decode())));
  const target=await page.evaluate(probe=>targetPoint(probe),probe);await page.mouse.click(target.x,target.y);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const actual=await page.evaluate(()=>capture()),exactCaret=actual.selection?.start===target.expected&&actual.selection?.end===target.expected;
  const check={name:probe.name,ok:exactCaret&&actual.exact&&actual.unchanged&&actual.visible,target,actual};checks.push(check);
  console.log(JSON.stringify({name:check.name,ok:check.ok,expected:target.expected,actual:actual.selection?.start,visible:actual.visible,mapDisabled:target.mapDisabled}));
  if(!check.ok)await page.screenshot({path:path.join(output,'click-'+checks.length+'.png')});
  if(probe.name==='Host word before embedded note'){
   await page.locator('#outside').click();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const point=await page.evaluate(probe=>targetPoint({...probe,scroll:false}),probe),collapsed=await page.evaluate(()=>capture());
   const visible=point.y>=collapsed.viewport.top&&point.y<=collapsed.viewport.bottom;
   checks.push({name:'Focusout collapse retains the clicked rendered context',ok:visible&&collapsed.exact&&collapsed.unchanged,target:point,actual:collapsed,contextVisible:visible});
   console.log(JSON.stringify({name:checks.at(-1).name,ok:checks.at(-1).ok,printedY:point.y,viewport:collapsed.viewport}));
   const before=collapsed.scrollTop;await page.evaluate(()=>editor.paint());const repaint=await page.evaluate(()=>capture());
   checks.push({name:'Background repaint preserves collapsed view',ok:Math.abs(repaint.scrollTop-before)<=1&&repaint.exact&&repaint.unchanged,actual:repaint});
  }
 }catch(error){checks.push({name:probe.name,ok:false,error:String(error.stack)});console.error(probe.name+': '+error.message);}}
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,null,{timeout:90000});
 const headingSource=String.raw`\begin{definition}Definition here is repeated.\end{definition}

\begin{theorem}Proof.
\begin{proof}[Proof]Proof ends.\end{proof}
\end{theorem}`;
 await page.evaluate(value=>setup(value),{source:headingSource,embedded,preamble,resources});await page.evaluate(()=>renderAll());
 for(const probe of [
  {name:'Generated definition label belongs to opener',sourceAt:0,printed:'Definition',character:2,expected:0},
  {name:'Repeated definition body retains its own glyph',sourceAt:headingSource.indexOf('Definition'),printed:'Definition',printedOccurrence:1,character:4},
  {name:'Outer proof word remains distinct from nested heading',sourceAt:headingSource.indexOf('Proof.'),printed:'Proof',character:2},
  {name:'Optional proof title has literal source provenance',sourceAt:headingSource.indexOf('[Proof]')+1,printed:'Proof',printedOccurrence:1,character:1},
  {name:'Nested repeated proof body retains its own glyph',sourceAt:headingSource.indexOf('Proof ends.'),printed:'Proof',printedOccurrence:2,character:3},
 ])await runProbe(probe);
 await page.evaluate(value=>setup(value),{source,embedded,preamble,resources});await page.evaluate(()=>renderAll());
 fs.writeFileSync(path.join(output,'fragment-text.json'),JSON.stringify(await page.evaluate(()=>fragmentReport()),null,2));
 fs.writeFileSync(path.join(output,'cursor-oracle.json'),JSON.stringify(await page.evaluate(()=>tokens.filter(token=>token.type!=='text').map(token=>{const cached=editor.cachedFragment(token);return {token,oracle:cached.oracle,vector:{...cached.vector,pdfBytes:undefined},cursorMap:cached.cursorMap};})),null,2));
 const compiles=await page.evaluate(()=>compileRecords);for(let i=0;i<compiles.length;i++){fs.writeFileSync(path.join(output,'fragment-'+i+'.tex'),compiles[i].source);fs.writeFileSync(path.join(output,'fragment-'+i+'.log'),compiles[i].log||'');if(compiles[i].pdf)fs.writeFileSync(path.join(output,'fragment-'+i+'.pdf'),Buffer.from(compiles[i].pdf));}
 report.compiles=compiles.map(({status,source,log,pdf})=>({status,sourceLength:source.length,pdfBytes:pdf?.length||0}));
 const sweep=await page.evaluate(()=>uniqueProbes());report.uniqueProseProbes=sweep;
 for(const probe of [...probes,...sweep])await runProbe(probe);
 report.final=await page.evaluate(()=>capture());report.ok=checks.every(check=>check.ok)&&errors.length===0;
 if(!report.ok)process.exitCode=1;
}catch(error){report.ok=false;report.error=String(error.stack);process.exitCode=1;console.error(error);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
