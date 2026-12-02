import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Independent actual-WASM PDF/Live/hover verification. Saved PDF files are
 * the original bytes from PDFLaTeX; there is no CSS simulation of paper/ink.
 * This does not claim Windows/Electron or native storage execution. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_PDF_APPEARANCE_OUTPUT||path.join(project,'tests/v14-pdf-appearance'));
fs.mkdirSync(output,{recursive:true});const rows=[],pageErrors=[],missing=[],served={};
const server=http.createServer((req,res)=>{
  const relative=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(relative==='/fixture'){res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/pdf-navigation.css"><link rel="stylesheet" href="/equation-preview.css"><link rel="stylesheet" href="/appearance.css"></head><body style="height:auto;min-height:100vh;overflow:auto"><div id="pdf" class="pdf-preview"></div><section id="fragments" style="display:none;padding:32px"><h2>Live equations and editing hover</h2><div id="live" style="font:22px LM,serif"></div><textarea id="anchor" style="width:500px;height:80px;margin-top:90px"></textarea></section></body></html>');return;}
  const file=path.resolve(assets,'.'+relative);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){missing.push(relative);res.writeHead(404);res.end();return;}
  if(/\.(?:mjs|js|css)$/.test(file))served[relative]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  res.setHeader('content-type',({'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.otf':'font/otf','.ttf':'font/ttf'})[path.extname(file)]||'application/octet-stream');res.setHeader('cache-control','no-store');fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
try{
  browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1150,height:950},deviceScaleFactor:1});page.on('pageerror',error=>pageErrors.push(error.message));
  await page.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin)||/^(?:blob|data):/.test(url))route.continue();else route.abort();});await page.goto(origin+'/fixture');
  await page.evaluate(async()=>{
    const [{Typesetter},layout,appearance,fonts,liveSource,preview]=await Promise.all([import('/typesetter.mjs'),import('/layout.mjs'),import('/appearance.mjs'),import('/font-catalog.mjs'),import('/live-source.mjs'),import('/equation-preview.mjs')]);
    const renderer=new Typesetter();await renderer.load();window.fixture={renderer,layout,appearance,fonts,liveSource,preview,documents:new Map()};
    fixture.base64=bytes=>{let value='';for(let i=0;i<bytes.length;i+=24576)value+=String.fromCharCode(...bytes.subarray(i,i+24576));return btoa(value);};
    fixture.stats=(canvas,paper)=>{
      const ctx=canvas.getContext('2d',{willReadFrequently:true}),{width,height}=canvas,data=ctx.getImageData(0,0,width,height).data,[pr,pg,pb]=paper.match(/[a-f0-9]{2}/gi).map(v=>parseInt(v,16));let black=0,white=0,paperPixels=0,opaque=0,other=0;const bounds={x0:width,y0:height,x1:-1,y1:-1};
      for(let p=0;p<data.length;p+=4){const r=data[p],g=data[p+1],b=data[p+2],a=data[p+3];if(a===255)opaque++;if(a>200&&r<25&&g<25&&b<25)black++;if(a>200&&r>240&&g>240&&b>240)white++;if(r===pr&&g===pg&&b===pb&&a===255)paperPixels++;else{other++;const index=p/4,x=index%width,y=Math.floor(index/width);bounds.x0=Math.min(bounds.x0,x);bounds.y0=Math.min(bounds.y0,y);bounds.x1=Math.max(bounds.x1,x);bounds.y1=Math.max(bounds.y1,y);}}
      const corners=[[0,0],[width-1,0],[0,height-1],[width-1,height-1]].map(([x,y])=>[...data.subarray((y*width+x)*4,(y*width+x)*4+4)]);return {width,height,black,white,paperPixels,opaque,other,bounds,corners};
    };
    fixture.textInk=(canvas,viewport,item)=>{
      const h=Math.hypot(item.transform[2],item.transform[3]),x=item.transform[4],y=item.transform[5],box=viewport.convertToViewportRectangle([x,y-h*.3,x+item.width,y+h*1.1]),left=Math.max(0,Math.floor(Math.min(box[0],box[2]))),top=Math.max(0,Math.floor(Math.min(box[1],box[3]))),width=Math.min(canvas.width-left,Math.ceil(Math.abs(box[2]-box[0])+2)),height=Math.min(canvas.height-top,Math.ceil(Math.abs(box[3]-box[1])+2));if(width<1||height<1)return {black:0,white:0};
      const data=canvas.getContext('2d').getImageData(left,top,width,height).data;let black=0,white=0;for(let p=0;p<data.length;p+=4){if(data[p]<25&&data[p+1]<25&&data[p+2]<25)black++;if(data[p]>240&&data[p+1]>240&&data[p+2]>240)white++;}return {black,white,rect:{left,top,width,height}};
    };
  });
  async function check(name,fn){const started=Date.now();try{const details=await fn();rows.push({name,ok:true,ms:Date.now()-started,...details});console.log('PASS '+name);}catch(error){rows.push({name,ok:false,ms:Date.now()-started,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);if(process.env.AXIOM_PDF_APPEARANCE_CONTINUE!=='1')throw error;}}
  async function compile(name,source,options={}){
    const result=await page.evaluate(async({name,source,options})=>{
      const {renderer,layout,fonts}=fixture,resources=await fonts.pdfFontResources(options.pdfAppearance?.fontFamily||'lmodern',null);if(!resources.ok)throw Error(resources.error);
      const generated=layout.makeNavigableNoteDocument(source,options),result=await renderer.document(generated,{texResources:resources.resources});fixture.documents.set(name,result);if(result.status!==0||!result.pdf)return {status:result.status,log:result.log,source:generated.plain};
      const pdf=await renderer.openPDF(result.pdf),pages=[];
      for(let i=1;i<=pdf.numPages;i++){const p=await pdf.getPage(i),viewport=p.getViewport({scale:2}),natural=p.getViewport({scale:1}),content=await p.getTextContent(),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;const items=content.items.filter(item=>typeof item.str==='string').map(item=>({str:item.str,transform:item.transform,width:item.width,height:item.height,ink:fixture.textInk(canvas,viewport,item)}));pages.push({natural:{width:natural.width,height:natural.height},items,pixels:fixture.stats(canvas,options.pdfAppearance?.paperColor||'#ffffff'),png:canvas.toDataURL('image/png')});p.cleanup();}
      await pdf.destroy();return {status:result.status,log:result.log,source:generated.plain,base64:fixture.base64(result.pdf),navigation:!!result.navigation,pages};
    },{name,source,options});
    fs.writeFileSync(path.join(output,name+'.tex'),result.source||'');fs.writeFileSync(path.join(output,name+'.log'),result.log||'');assert.equal(result.status,0,result.log);const bytes=Buffer.from(result.base64,'base64');fs.writeFileSync(path.join(output,name+'.pdf'),bytes);result.sha256=createHash('sha256').update(bytes).digest('hex');result.pdfBytes=bytes.length;delete result.base64;
    result.pages.forEach((item,index)=>{fs.writeFileSync(path.join(output,name+'-page-'+(index+1)+'.png'),Buffer.from(item.png.split(',')[1],'base64'));delete item.png;});result.exportedText=execFileSync('pdftotext',[path.join(output,name+'.pdf'),'-'],{encoding:'utf8'});fs.writeFileSync(path.join(output,name+'-inspection.json'),JSON.stringify(result,null,2));return result;
  }
  const prose=String.raw`\typeout{AXIOM-BASELINE:\the\baselineskip}
\typeout{AXIOM-TEXTWIDTH:\the\textwidth}
First measured line.\\
Second measured line.\\
Third measured line.

\textbf{A bold statement.} \textit{An italic argument.}
\[E=\frac{1}{2}m\dot q^{2}+\frac{1}{2}kq^2.\]
\begin{theorem}Every convergent sequence is bounded.\end{theorem}
\begin{proof}Use a finite initial segment and the definition of convergence.\end{proof}
\newpage
The second page keeps its colors and page number.`;
  const geometry={paper:'letter',fontSize:12,lineSpacing:1.6,orientation:'portrait',margins:{top:17,right:19,bottom:23,left:21}},dark={fontFamily:'lmodern',paperColor:'#222827',textColorMode:'auto',textColor:'#000000'},light={...dark,paperColor:'#ffffff'};let normalDark;
  await check('Actual note PDF has dark paper and readable body, title, math and footer',async()=>{
    await compile('note-default',prose,{title:'Measured reading',pdfSettings:geometry,pdfAppearance:light});normalDark=await compile('note-dark',prose,{title:'Measured reading',pdfSettings:geometry,pdfAppearance:dark});assert.equal(normalDark.pages.length,2);assert.ok(normalDark.navigation,'Source positions remain available');assert.match(normalDark.exportedText,/Measured reading/);assert.match(normalDark.exportedText,/convergent sequence/);
    for(let i=0;i<normalDark.pages.length;i++){const p=normalDark.pages[i];for(const pixel of p.pixels.corners)assert.deepEqual(pixel,[34,40,39,255]);assert.ok(p.pixels.white>200);assert.equal(p.pixels.black,0,'No text resets to black on dark paper');const footer=p.items.find(item=>item.str===String(i+1)&&item.transform[5]<120);assert.ok(footer);assert.ok(footer.ink.white>0,'Page numbers use white ink');assert.equal(footer.ink.black,0);}
    return {pdfBytes:normalDark.pdfBytes,sha256:normalDark.sha256,pages:normalDark.pages.length,pixels:normalDark.pages.map(p=>p.pixels)};
  });
  await check('PDF colors preserve page dimensions, text geometry, margins and line spacing',async()=>{
    assert.equal(await page.evaluate(()=>fixture.renderer.sameTextGeometry(fixture.documents.get('note-default').pdf,fixture.documents.get('note-dark').pdf)),true);for(const p of normalDark.pages){assert.ok(Math.abs(p.natural.width-612)<.02);assert.ok(Math.abs(p.natural.height-792)<.02);}const first=normalDark.pages[0].items.find(item=>item.str.startsWith('First measured')),second=normalDark.pages[0].items.find(item=>item.str.startsWith('Second measured'));assert.ok(first&&second);assert.ok(Math.abs(first.transform[4]-21*72/25.4)<.02);assert.ok(Math.abs(first.transform[5]-second.transform[5]-12*1.2*1.6*72/72.27)<.02);return {page:normalDark.pages[0].natural,leftPDFPt:first.transform[4],baselinePDFPt:first.transform[5]-second.transform[5]};
  });
  await check('Full documents apply dark paper and ink without replacing source geometry',async()=>{
    const full=String.raw`\documentclass[11pt,letterpaper]{article}
\usepackage[T1]{fontenc}\usepackage{lmodern,amsmath,amssymb,amsthm,xcolor,geometry}
\geometry{top=22mm,bottom=24mm,left=27mm,right=25mm}\linespread{1.3}
\newtheorem{theorem}{Theorem}\title{Imported reading}\author{}\date{}
\begin{document}\maketitle
`+prose+String.raw`\end{document}`;
    await compile('full-default',full);const fullDark=await compile('full-dark',full,{pdfAppearance:dark});assert.equal(await page.evaluate(()=>fixture.renderer.sameTextGeometry(fixture.documents.get('full-default').pdf,fixture.documents.get('full-dark').pdf)),true);for(const p of fullDark.pages){for(const pixel of p.pixels.corners)assert.deepEqual(pixel,[34,40,39,255]);assert.equal(p.pixels.black,0);assert.ok(p.pixels.white>200);}
    // First line retains the article's paragraph indent; the second starts at
    // the true source margin after the explicit line break.
    const line=fullDark.pages[0].items.find(item=>item.str.startsWith('Second measured'));assert.ok(Math.abs(line.transform[4]-27*72/25.4)<.02);assert.match(fullDark.exportedText,/Imported reading/);return {pdfBytes:fullDark.pdfBytes,sha256:fullDark.sha256,pages:fullDark.pages.length,leftPDFPt:line.transform[4]};
  });
  await check('Manual ink is emitted even when identical to paper and the selected font is embedded',async()=>{
    const invisible=await compile('manual-invisible',prose,{title:'Manual ink',pdfSettings:geometry,pdfAppearance:{...light,fontFamily:'tgpagella',textColorMode:'manual',textColor:'#ffffff'}});for(const p of invisible.pages)assert.equal(p.pixels.other,0,'The PDF itself is white throughout, including page numbers');assert.match(invisible.exportedText,/Manual ink/);assert.match(invisible.exportedText,/First measured line/);const embedded=execFileSync('pdffonts',[path.join(output,'manual-invisible.pdf')],{encoding:'utf8'});assert.match(embedded,/TeXGyrePagella/i);return {pdfBytes:invisible.pdfBytes,sha256:invisible.sha256,selectableTextRetained:true,embeddedFonts:embedded,pages:invisible.pages.map(p=>p.pixels)};
  });
  await check('Actual dark PDF supports mouse text selection and source navigation',async()=>{
    await page.evaluate(async()=>{fixture.appearance.applyAppearance(fixture.appearance.APPEARANCE_PRESETS.dark);const result=fixture.documents.get('note-dark');document.getElementById('pdf').replaceChildren(await fixture.renderer.pages(result.pdf,700,()=>true,{navigation:result.navigation,onNavigate:range=>fixture.lastNavigation=range}));});const span=page.locator('.pdf-text-layer span').filter({hasText:'First measured line.'}).first();await span.scrollIntoViewIfNeeded();const box=await span.boundingBox();assert.ok(box);await page.mouse.move(box.x+1,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width-1,box.y+box.height/2,{steps:20});await page.mouse.up();assert.match(await page.evaluate(()=>getSelection().toString()),/First measured line/);await span.dblclick({position:{x:Math.min(20,box.width/3),y:box.height/2}});const navigation=await page.evaluate(()=>fixture.lastNavigation);assert.ok(navigation&&Number.isInteger(navigation.start));assert.match(prose.slice(navigation.start,navigation.end),/First/);await page.screenshot({path:path.join(output,'dark-pdf-selectable.png')});return {mouseSelection:true,sourceRange:navigation};
  });
  await check('White Live formulas remain transparent and unclipped with a black opaque-white hover',async()=>{
    const data=await page.evaluate(async()=>{
      fixture.renderer.cancelPages();document.getElementById('pdf').hidden=true;document.getElementById('fragments').style.display='block';const source=String.raw`$\frac{1+\alpha}{2+\beta}$
\begin{theorem}For $x\in\mathbb R$, the fraction $\frac{x^2}{1+x^2}$ is bounded.\end{theorem}
\[\colorbox{red}{\(\frac{a}{b}\)}\]`;
      // The app pairs colored Live results with separate black hover results.
      // Exercise both real renderer jobs and the preview component here; the
      // full-app suite covers its private orchestration helper and caching.
      const tokens=fixture.liveSource.analyzeLiveSource(source).tokens.filter(t=>t.type!=='text'),images=await fixture.renderer.fragmentImages(tokens,'','',{ink:'#ffffff'}),previews=await fixture.renderer.fragmentImages(tokens,'','',{ink:'#000000'}),result=[];
      async function pixels(url){const image=new Image();image.src=url;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').drawImage(image,0,0);const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let transparent=0,solid=0,white=0,black=0,red=0;const bounds={x0:canvas.width,y0:canvas.height,x1:-1,y1:-1},alpha=[];for(let p=0;p<data.length;p+=4){const [r,g,b,a]=data.subarray(p,p+4);alpha.push(a);if(!a)transparent++;if(a>200){solid++;if(r>240&&g>240&&b>240)white++;if(r<20&&g<20&&b<20)black++;if(r>240&&g<20&&b<20)red++;}if(a){const index=p/4,x=index%canvas.width,y=Math.floor(index/canvas.width);bounds.x0=Math.min(bounds.x0,x);bounds.x1=Math.max(bounds.x1,x);bounds.y0=Math.min(bounds.y0,y);bounds.y1=Math.max(bounds.y1,y);}}return {width:canvas.width,height:canvas.height,transparent,solid,white,black,red,bounds,alpha};}
      const live=document.getElementById('live');for(let i=0;i<tokens.length;i++){const token=tokens[i],cached=images.get(token.renderKey),blackPreview=previews.get(token.renderKey);if(!cached?.url||!blackPreview?.url)throw Error('A colored renderer job returned no image');const rendered=await pixels(cached.url),hover=await pixels(blackPreview.url),sameInkMask=rendered.alpha.length===hover.alpha.length&&rendered.alpha.every((a,i)=>(a>0)===(hover.alpha[i]>0));delete rendered.alpha;delete hover.alpha;result.push({index:i,type:token.type,source:token.source,url:cached.url,previewUrl:blackPreview.url,rendered,hover,sameInkMask});const img=new Image();img.src=cached.url;img.style.width=(cached.widthEm*22)+'px';img.style.maxWidth='100%';img.style.display='block';img.style.margin='18px 0';live.append(img);}
      const anchor=document.getElementById('anchor'),first=images.get(tokens[0].renderKey),blackFirst=previews.get(tokens[0].renderKey);anchor.value=tokens[0].source;anchor.style.background='#222827';anchor.style.color='#ffffff';fixture.hover=new fixture.preview.EquationPreview(anchor);fixture.hover.update(tokens[0],{...first,previewUrl:blackFirst.url,previewWidthEm:blackFirst.widthEm},anchor.getBoundingClientRect());await fixture.hover.image.decode();return {fragments:result,panel:{background:getComputedStyle(fixture.hover.panel).backgroundColor,opacity:getComputedStyle(fixture.hover.panel).opacity,usesBlackURL:fixture.hover.image.src===blackFirst.url,box:fixture.hover.panel.getBoundingClientRect().toJSON(),anchor:anchor.getBoundingClientRect().toJSON()}};
    });
    for(const item of data.fragments){fs.writeFileSync(path.join(output,'fragment-'+item.index+'-live.png'),Buffer.from(item.url.split(',')[1],'base64'));fs.writeFileSync(path.join(output,'fragment-'+item.index+'-hover.png'),Buffer.from(item.previewUrl.split(',')[1],'base64'));delete item.url;delete item.previewUrl;}fs.writeFileSync(path.join(output,'fragment-inspection.json'),JSON.stringify(data,null,2));await page.screenshot({path:path.join(output,'live-dark-white-hover.png')});
    for(const item of data.fragments){assert.ok(item.rendered.white>15);assert.equal(item.rendered.black,0);assert.ok(item.hover.black>15);assert.equal(item.hover.white,0);assert.ok(item.rendered.transparent>0&&item.hover.transparent>0);assert.equal(item.sameInkMask,true,'Antialias alpha may vary by color, but occupied glyph geometry/crop must match');assert.ok(item.rendered.bounds.x0>0&&item.rendered.bounds.y0>0&&item.rendered.bounds.x1<item.rendered.width-1&&item.rendered.bounds.y1<item.rendered.height-1,'Ink retains transparent padding on every edge');}
    assert.ok(data.fragments[2].rendered.red>20&&data.fragments[2].hover.red>20);assert.ok(Math.min(data.fragments[2].rendered.red,data.fragments[2].hover.red)/Math.max(data.fragments[2].rendered.red,data.fragments[2].hover.red)>.95,'The user colorbox stays red apart from glyph antialias edges');assert.equal(data.panel.background,'rgb(255, 255, 255)');assert.equal(data.panel.opacity,'1');assert.equal(data.panel.usesBlackURL,true);assert.ok(data.panel.box.bottom<=data.panel.anchor.top||data.panel.box.top>=data.panel.anchor.bottom,'Hover never covers the typing line');return data;
  });
  assert.deepEqual(pageErrors,[]);assert.deepEqual(missing,[]);await page.evaluate(()=>{fixture.hover?.destroy();fixture.renderer.destroy();});
}catch(error){process.exitCode=1;console.error(error.stack);}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));const ok=rows.length===6&&rows.every(row=>row.ok)&&!pageErrors.length&&!missing.length;if(!ok)process.exitCode=1;fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok,scope:'Real offline PDFLaTeX WASM; original PDF bytes; selectable browser text and pixel analysis; no Electron/native OS execution',rows,pageErrors,missing,served},null,2));}
