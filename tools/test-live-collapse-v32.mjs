/** Focusout geometry regression using the exact supplied note and a measured
 * synthetic raster/map. This isolates viewport anchoring without TeX work. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
const project=fileURLToPath(new URL('../',import.meta.url));
const assets=path.resolve(process.env.AXIOM_COLLAPSE_ASSETS||path.join(project,'app/src/main/assets'));
const output=path.resolve(process.env.AXIOM_COLLAPSE_OUTPUT||path.join(project,'tests/v32-live-collapse'));
const source=fs.readFileSync(path.join(project,'tests/fixtures/v32-navigation/outer-measure.tex'),'utf8');
fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/workspace.css"><link rel="stylesheet" href="/language-tools.css"><link rel="stylesheet" href="/editor-gutters.css">
<style>body{display:block;padding:16px}.surface{width:700px;height:460px;border:1px solid #aaa}.language-editor-layout{height:100%;min-height:0}.editor-scroll{min-height:0}.source-editor[hidden]{display:none!important}#outside{position:fixed;right:16px;top:16px}</style>
<button id="outside">Outside</button><section class="surface pane-body"><div class="language-editor-layout"><div class="editor-scroll"><div id="live" data-id="live-editor" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea class="source-editor" hidden></textarea></div></div></section>
<script type="module">
import {LiveEditor} from '/editor.mjs';import {createEditorGutters} from '/editor-gutters.mjs';
window.viewport=document.querySelector('.editor-scroll');window.surface=document.querySelector('.surface');
window.editor=new LiveEditor(document.querySelector('#live'),{onChange:()=>{},onNeedRender:()=>{}});
window.gutters=createEditorGutters({sourceElement:document.querySelector('textarea'),liveEditor:editor,viewport,getMode:()=> 'live'});
window.setup=async(source,zoom)=>{document.querySelector('#outside').focus();surface.style.setProperty('--pane-zoom',String(zoom));editor.cache.clear();editor.setSource(source);window.exactSource=source;
 const phrase='Recall the following:',sourceAt=source.indexOf(phrase),token=editor.analyzeSource().tokens.find(token=>token.start<=sourceAt&&sourceAt<token.end);
 const width=560,height=960,x=40,y=430,fontHeight=20,context=document.createElement('canvas').getContext('2d');context.font='20px monospace';
 const cursorMap=[...phrase].map((char,index)=>({char,x:(x+context.measureText(phrase.slice(0,index)).width)/width,y:y/height,width:context.measureText(char).width/width,height:fontHeight/height,start:sourceAt-token.start+index,end:sourceAt-token.start+index+1}));
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><rect width="100%" height="100%" fill="#eaf0ea"/><text x="40" y="446" font-size="20" font-family="monospace">'+phrase+'</text></svg>';
 window.syntheticSvg=svg;const url='data:image/svg+xml,'+encodeURIComponent(svg);editor.cache.set(token.renderKey,{url,widthEm:28,heightEm:48,cursorMap,renderBaseKey:token.renderBaseKey});editor.render(null);await Promise.all([...editor.el.querySelectorAll('img')].map(img=>img.decode()));
 window.target={sourceAt:sourceAt+9,tokenStart:token.start,normalized:{x:cursorMap[9].x+cursorMap[9].width*.2,y:cursorMap[9].y+cursorMap[9].height*.5}};
};
window.renderedPoint=()=>{const widget=[...editor.el.querySelectorAll('.math-widget')].find(widget=>editor.fragmentViews.get(widget)?.token.start===target.tokenStart),rect=widget.querySelector('img').getBoundingClientRect();return {x:rect.left+target.normalized.x*rect.width,y:rect.top+target.normalized.y*rect.height}};
window.targetImage=()=>[...editor.el.querySelectorAll('.math-widget')].find(widget=>editor.fragmentViews.get(widget)?.token.start===target.tokenStart)?.querySelector('img');
window.imageGeometry=()=>{const image=targetImage(),rect=image.getBoundingClientRect();return {width:rect.width,height:rect.height,naturalWidth:image.naturalWidth,naturalHeight:image.naturalHeight,complete:image.complete,aspectRatio:getComputedStyle(image).aspectRatio}};
window.raster=()=>{const image=targetImage(),canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;canvas.getContext('2d').drawImage(image,0,0);return canvas.toDataURL('image/png')};
window.gateImage=url=>{const token=editor.analyzeSource().tokens.find(token=>token.start===target.tokenStart),cached=editor.cachedFragment(token);editor.cache.set(token.renderKey,{...cached,url})};
window.point=()=>{const p=renderedPoint(),box=viewport.getBoundingClientRect();viewport.scrollTop+=p.y-(box.top+box.height*.42);return renderedPoint()};
window.capture=()=>{const native=getSelection(),range=native.rangeCount?native.getRangeAt(0):null,rect=range?.getBoundingClientRect(),box=viewport.getBoundingClientRect(),selection=editor.selection();return {scrollTop:viewport.scrollTop,scrollHeight:viewport.scrollHeight,clientHeight:viewport.clientHeight,sourceUnchanged:editor.source===exactSource&&editor.serialize()===exactSource,selection,caret:rect?{top:rect.top,bottom:rect.bottom,height:rect.height}:null,viewport:{top:box.top,bottom:box.bottom},visible:!!rect&&rect.height>0&&rect.bottom>=box.top&&rect.top<=box.bottom}};
window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.otf':'font/otf','.woff2':'font/woff2'};
const gatedImages=new Map();
const sendImage=(gate,res)=>{res.setHeader('Content-Type','image/svg+xml');res.setHeader('Cache-Control','no-store');res.end(gate.svg)};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),pathname=url.pathname;if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
 if(pathname==='/gated-raster.svg'){const gate=gatedImages.get(url.searchParams.get('id'));if(!gate){res.writeHead(404);res.end();return;}if(gate.released)sendImage(gate,res);else gate.responses.push(res);return;}
 const file=path.resolve(assets,'.'+pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1040,height:780}}),report={assets,fixture:'outer-measure.tex',raster:'Synthetic measured monospace phrase in the real host environment',checks:[],errors:[]};
page.on('pageerror',error=>report.errors.push(String(error.stack||error)));
const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
try {
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>document.fonts.ready);
 for(const [zoom,away]of [[1,false],[1.4,false],[1,true]]) {
  await page.evaluate(async({source,zoom})=>setup(source,zoom),{source,zoom});await settle();
  const row={name:away?'Blur after scrolling away from the caret does not return to it':'Visible caret preserves rendered context across focusout',zoom,away};report.checks.push(row);
  const point=await page.evaluate(()=>window.point());row.target=point;row.beforeClick=await page.evaluate(()=>capture());await page.mouse.click(point.x,point.y);await settle();row.revealed=await page.evaluate(()=>capture());
  if(away){await page.evaluate(()=>viewport.scrollTop=Math.max(0,viewport.scrollTop-viewport.clientHeight*3));await settle();row.beforeBlur=await page.evaluate(()=>capture());}else row.beforeBlur=row.revealed;
  await page.locator('#outside').click();await settle();row.collapsed=await page.evaluate(()=>capture());row.rendered=await page.evaluate(()=>renderedPoint());
  row.renderedVisible=row.rendered.y>=row.collapsed.viewport.top&&row.rendered.y<=row.collapsed.viewport.bottom;
  const expected=await page.evaluate(()=>target.sourceAt);row.correctCaret=row.revealed.selection?.start===expected&&row.revealed.selection?.end===expected;
  row.naturalClamp=Math.min(row.beforeBlur.scrollTop,row.collapsed.scrollHeight-row.collapsed.clientHeight);
  row.ok=row.correctCaret&&row.revealed.visible&&row.collapsed.sourceUnchanged&&(away?!row.beforeBlur.visible&&Math.abs(row.collapsed.scrollTop-row.naturalClamp)<=1:row.renderedVisible);
  const top=row.collapsed.scrollTop;await page.evaluate(()=>editor.paint());await settle();row.background=await page.evaluate(()=>capture());row.ok=row.ok&&Math.abs(row.background.scrollTop-top)<=1&&row.background.sourceUnchanged;
  await page.screenshot({path:path.join(output,(away?'scrolled-away':'visible-'+zoom)+'.png')});console.log(JSON.stringify(row));
 }
 for(const reserveRatio of [false,true]) {
  await page.evaluate(async source=>{document.querySelector('#ratio-control')?.remove();await setup(source,1)},source);await settle();
  if(!reserveRatio)await page.addStyleTag({content:'.live-editor .display-math>img{aspect-ratio:auto!important}'}).then(handle=>handle.evaluate(node=>node.id='ratio-control'));
  const row={name:reserveRatio?'Delayed image preserves focusout context before and after decode':'Without ratio reservation, delayed image reproduces context loss',reserveRatio};report.checks.push(row);
  row.original=await page.evaluate(()=>imageGeometry());const originalRaster=await page.evaluate(()=>raster());
  const point=await page.evaluate(()=>window.point());await page.mouse.click(point.x,point.y);await settle();row.revealed=await page.evaluate(()=>capture());
  const id=reserveRatio?'reserved':'control',gate={svg:await page.evaluate(()=>syntheticSvg),responses:[],released:false};gatedImages.set(id,gate);
  await page.evaluate(id=>gateImage('/gated-raster.svg?id='+id),id);
  await page.locator('#outside').click();await settle();row.pending=await page.evaluate(()=>({view:capture(),image:imageGeometry(),point:renderedPoint()}));
  gate.released=true;for(const response of gate.responses.splice(0))sendImage(gate,response);
  await page.evaluate(()=>targetImage().decode());await settle();row.loaded=await page.evaluate(()=>({view:capture(),image:imageGeometry(),point:renderedPoint()}));
  const loadedRaster=await page.evaluate(()=>raster());row.rasterIdentical=originalRaster===loadedRaster;
  row.dimensionsUnchanged=Math.abs(row.original.width-row.loaded.image.width)<=.01&&Math.abs(row.original.height-row.loaded.image.height)<=.01&&row.original.naturalWidth===row.loaded.image.naturalWidth&&row.original.naturalHeight===row.loaded.image.naturalHeight;
  row.contextVisible=row.loaded.point.y>=row.loaded.view.viewport.top&&row.loaded.point.y<=row.loaded.view.viewport.bottom;
  row.noPendingIntrinsics=row.pending.image.complete===false&&row.pending.image.naturalWidth===0&&row.pending.image.naturalHeight===0;
  row.ok=row.revealed.visible&&row.loaded.view.sourceUnchanged&&row.noPendingIntrinsics&&row.rasterIdentical&&row.dimensionsUnchanged&&
   (reserveRatio?Math.abs(row.pending.image.height-row.original.height)<=.01&&row.contextVisible&&Math.abs(row.loaded.point.y-(row.revealed.caret.top+row.revealed.caret.height/2))<=1:
    row.pending.image.height===0&&!row.contextVisible);
  await page.screenshot({path:path.join(output,'delayed-image-'+id+'.png')});console.log(JSON.stringify(row));
 }
 report.ok=report.checks.every(row=>row.ok)&&!report.errors.length;if(!report.ok)process.exitCode=1;
} finally {fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
