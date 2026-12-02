/** Navigation geometry regression. Real editor, native textarea, syntax, and
 * gutter modules; deliberately no TeX worker is needed for scroll ownership. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';

const project=path.resolve(process.env.AXIOM_SCROLL_PROJECT||fileURLToPath(new URL('../',import.meta.url)));
const assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_SCROLL_OUTPUT||path.join(project,'tests/v32-editor-scroll'));
const baseline=process.env.AXIOM_SCROLL_BASELINE==='1';
fs.mkdirSync(output,{recursive:true});
const fixtureProject=fileURLToPath(new URL('../',import.meta.url));
const source=fs.readFileSync(path.join(fixtureProject,'tests/fixtures/v32-navigation/outer-measure.tex'),'utf8');
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/workspace.css"><link rel="stylesheet" href="/language-tools.css"><link rel="stylesheet" href="/editor-gutters.css">
<style>body{display:block;padding:20px}.surface{width:700px;height:420px;border:1px solid #bcc7bf;border-radius:7px}.surface .language-editor-layout{height:100%;flex:none;min-height:0}.surface .editor-scroll{min-height:0}.label{font:15px Arial;padding:12px}.spacer{height:5000px}#outside{position:fixed;right:10px;top:10px}</style>
<button id="outside">Outside</button><section id="surface" class="surface pane-body"><div class="language-editor-layout"><div id="viewport" class="editor-scroll"><div id="live" data-id="live-editor" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea id="source" data-id="source-editor" class="source-editor" spellcheck="false" hidden></textarea><div id="pdf" class="pdf-preview" hidden><div class="spacer"></div></div></div><aside class="language-tools-panel" hidden>English panel</aside></div></section>
<script type="module">
import {LiveEditor} from '/editor.mjs';import {createEditorGutters} from '/editor-gutters.mjs';import {bindTextareaSyntax} from '/editor-tools.mjs';
window.mode='live';window.surface=document.querySelector('#surface');window.viewport=document.querySelector('#viewport');window.source=document.querySelector('#source');
window.editor=new LiveEditor(document.querySelector('#live'),{isActive:()=>mode==='live'&&!surface.hidden,onChange:value=>source.value=value,onNeedRender:()=>{}});
window.syntax=bindTextareaSyntax(source);window.gutters=createEditorGutters({sourceElement:source,liveEditor:editor,viewport,getSource:()=>editor.source,getMode:()=>mode,getSelection:()=>editor.selection()||editor.statusSelection});
window.setMode=next=>{mode=next;surface.dataset.editorMode=mode;editor.el.hidden=mode!=='live';source.hidden=mode!=='source';document.querySelector('#pdf').hidden=mode!=='pdf';if(mode==='source')source.value=editor.source;if(mode==='live')editor.setSource(source.value,false);syntax.refresh();gutters.refresh()};
window.setSource=value=>{source.value=value;editor.setSource(value);gutters.refresh();syntax.refresh()};
window.measure=()=>{const overlay=document.querySelector('.editor-gutter-overlay'),vp=viewport.getBoundingClientRect(),live=editor.el.getBoundingClientRect(),src=source.getBoundingClientRect();return {mode,outerTop:viewport.scrollTop,outerLeft:viewport.scrollLeft,outerHeight:viewport.clientHeight,outerScrollHeight:viewport.scrollHeight,outerWidth:viewport.clientWidth,outerScrollWidth:viewport.scrollWidth,outerOverflow:getComputedStyle(viewport).overflow,liveHeight:live.height,liveBottom:live.bottom-vp.top,sourceTop:src.top-vp.top,sourceHeight:source.clientHeight,sourceScrollHeight:source.scrollHeight,sourceScrollTop:source.scrollTop,overlayParent:overlay.parentElement.className,overlayTop:parseFloat(overlay.style.top)||0,overlayHidden:overlay.hidden,labels:[...overlay.querySelectorAll('.editor-gutter-number')].map(node=>({line:Number(node.dataset.line),top:node.getBoundingClientRect().top-vp.top}))}};
window.ready=true;
</script>`;
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.otf':'font/otf'};
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1040,height:780}}),errors=[],report={project,baseline,fixture:'outer-measure.tex',checks:[],errors};
page.on('pageerror',error=>errors.push(String(error.stack||error)));
const origin='http://127.0.0.1:'+server.address().port;
const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
const reload=async()=>{await page.goto(origin);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>document.fonts.ready);await page.evaluate(value=>setSource(value),source);await settle();};
const check=async(name,run)=>{const row={name};report.checks.push(row);try{await run(row);row.passed=true;row.status=baseline?'captured':'passed';console.log((baseline?'CAPTURE ':'PASS ')+name);}catch(error){row.passed=false;row.error=String(error.stack||error);console.error('FAIL '+name+': '+error.message);}fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));};
try {
  await reload();
  await check('Scrolled Live to Source releases obsolete outer range without a reset',async row=>{
    await page.evaluate(()=>viewport.scrollTop=Math.round((viewport.scrollHeight-viewport.clientHeight)*.78));await settle();row.live=await page.evaluate(()=>measure());
    await page.evaluate(()=>setMode('source'));await settle();row.source=await page.evaluate(()=>measure());
    await page.screenshot({path:path.join(output,'live-to-source.png')});
    if(baseline){row.overlayRemoval=await page.evaluate(()=>{document.querySelector('.editor-gutter-overlay').remove();return {outerTop:viewport.scrollTop,outerHeight:viewport.clientHeight,outerScrollHeight:viewport.scrollHeight,sourceTop:source.getBoundingClientRect().top-viewport.getBoundingClientRect().top}});}
    else {assert.equal(row.source.outerTop,0);assert.equal(row.source.outerScrollHeight,row.source.outerHeight);assert.equal(row.source.sourceTop,0);assert.ok(row.source.sourceScrollHeight>row.source.sourceHeight);}
  });
  await reload();
  await check('Live contraction releases blank tail when the viewport was near the old end',async row=>{
    await page.evaluate(()=>viewport.scrollTop=Math.round((viewport.scrollHeight-viewport.clientHeight)*.9));await settle();row.before=await page.evaluate(()=>measure());
    await page.evaluate(()=>setSource('A short note after a rendered block contracts.'));await settle();row.after=await page.evaluate(()=>measure());
    await page.screenshot({path:path.join(output,'live-contraction.png')});
    if(!baseline){assert.equal(row.after.outerTop,0);assert.equal(row.after.outerScrollHeight,row.after.outerHeight);assert.ok(row.after.labels.some(label=>label.line===1));}
  });
  await reload();
  await check('Short Source viewport has one native scroll owner',async row=>{
    await page.evaluate(()=>{surface.style.height='120px';setMode('source')});await settle();row.geometry=await page.evaluate(()=>measure());
    if(!baseline){assert.equal(row.geometry.sourceHeight,row.geometry.outerHeight);assert.equal(row.geometry.outerScrollHeight,row.geometry.outerHeight);assert.equal(row.geometry.outerTop,0);}
    await page.evaluate(()=>{source.scrollTop=source.scrollHeight;gutters.refresh()});await settle();row.end=await page.evaluate(()=>measure());
    await page.mouse.move(340,75);await page.mouse.wheel(0,700);await page.waitForTimeout(120);row.afterWheel=await page.evaluate(()=>measure());
    if(!baseline){assert.equal(row.afterWheel.outerTop,0);assert.equal(row.afterWheel.sourceScrollTop,row.end.sourceScrollTop);}
  });
  await reload();
  await check('Source gutter and syntax align across wrapping, zoom, horizontal scroll, and sidebar layout',async row=>{
    const wrapped='    '+('wrapped prose '.repeat(15))+'\n  after wrapped line\n    third\n';
    await page.evaluate(value=>{setSource(value);setMode('source');surface.style.width='500px';surface.style.setProperty('--pane-zoom','1.4')},wrapped);await settle();
    row.wrapped=await page.evaluate(()=>measure());
    await page.evaluate(()=>{document.querySelector('.language-tools-panel').hidden=false;gutters.refresh()});await settle();row.sidebar=await page.evaluate(()=>measure());
    await page.evaluate(()=>{document.querySelector('.language-editor-layout').classList.add('language-stacked');gutters.refresh()});await settle();row.stacked=await page.evaluate(()=>measure());
    await page.evaluate(()=>{document.querySelector('.language-tools-panel').hidden=true;source.wrap='off';source.style.whiteSpace='pre';source.value='    '+('long unwrapped source '.repeat(60))+'\n  next';source.dispatchEvent(new InputEvent('input',{bubbles:true}));source.scrollLeft=160;gutters.refresh();syntax.refresh()});await settle();
    row.horizontal=await page.evaluate(()=>{const result=measure(),syntax=document.querySelector('.editor-syntax-overlay'),vp=viewport.getBoundingClientRect();return {...result,innerLeft:source.scrollLeft,syntaxTop:syntax.getBoundingClientRect().top-vp.top,syntaxHeight:syntax.clientHeight};});
    if(!baseline){for(const value of [row.wrapped,row.sidebar,row.stacked,row.horizontal]){assert.equal(value.outerTop,0);assert.equal(value.outerScrollHeight,value.outerHeight);assert.equal(value.sourceTop,0);}assert.ok(row.sidebar.sourceHeight>0);assert.ok(row.horizontal.innerLeft>0);assert.equal(row.horizontal.outerLeft,0);assert.equal(row.horizontal.syntaxTop,0);assert.equal(row.horizontal.syntaxHeight,row.horizontal.sourceHeight);assert.deepEqual(row.wrapped.labels.map(label=>label.line),[1,2,3,4]);assert.ok(row.wrapped.labels[1].top-row.wrapped.labels[0].top>50);}
  });
  await reload();
  await check('Source navigation and hidden restore preserve native selection and scroll',async row=>{
    await page.evaluate(()=>setMode('source'));await settle();
    row.reveal=await page.evaluate(()=>{const offset=source.value.lastIndexOf('\\end{proof}');source.setSelectionRange(offset,offset+4);const shown=gutters.revealOffset(offset);return {shown,offset,selection:[source.selectionStart,source.selectionEnd],source:source.value}});await settle();row.visible=await page.evaluate(()=>measure());
    await page.evaluate(()=>{surface.hidden=true;gutters.refresh()});await settle();
    await page.evaluate(()=>{surface.hidden=false;gutters.refresh();syntax.refresh()});await settle();row.restored=await page.evaluate(()=>measure());
    if(!baseline){assert.equal(row.reveal.source,source);assert.equal(row.reveal.shown,true);assert.deepEqual(row.reveal.selection,[row.reveal.offset,row.reveal.offset+4]);assert.ok(row.visible.sourceScrollTop>1000);assert.equal(row.restored.sourceScrollTop,row.visible.sourceScrollTop);assert.equal(row.restored.outerTop,0);assert.ok(row.restored.labels.length>0);}
    delete row.reveal.source;
  });
  await reload();
  await check('Fallback and detached gutter hosts align at borders and clean up on reparenting',async row=>{
    row.created=await page.evaluate(async()=>{const {createEditorGutters}=await import('/editor-gutters.mjs');const vp=document.createElement('div');vp.className='editor-scroll';vp.style.cssText='height:140px;min-height:0;width:400px;border:3px solid transparent;margin:9px 0 0 11px';const source=document.createElement('textarea');source.className='source-editor';source.value=Array.from({length:1010},(_,i)=>'    Source line '+i).join('\n');const live=document.createElement('div');live.className='live-editor';live.hidden=true;vp.append(source,live);const gutter=createEditorGutters({sourceElement:source,liveEditor:{el:live},viewport:vp,getMode:()=> 'source',getSource:()=>source.value});window.detached={vp,source,live,gutter};return {attached:vp.isConnected,overlayCount:document.querySelectorAll('.editor-gutter-overlay').length};});await settle();
    await page.evaluate(()=>{const host=document.createElement('section');host.style.cssText='width:460px;height:160px;margin-top:12px;border:2px solid transparent';document.body.append(host);host.append(detached.vp);detached.host=host;detached.gutter.refresh()});await settle();
    row.attached=await page.evaluate(()=>{const {vp,source,host}=detached,overlay=host.querySelector('.editor-gutter-overlay'),rail=overlay.querySelector('.editor-gutter-rail'),a=overlay.getBoundingClientRect(),b=vp.getBoundingClientRect();return {sibling:overlay.parentElement===host,top:a.top-b.top,left:a.left-b.left,clientTop:vp.clientTop,clientLeft:vp.clientLeft,railWidth:rail.getBoundingClientRect().width,paddingLeft:parseFloat(getComputedStyle(source).paddingLeft),outerHeight:vp.clientHeight,outerScrollHeight:vp.scrollHeight}});
    await page.evaluate(()=>{const next=document.createElement('section');next.style.cssText='width:480px;height:160px';document.body.append(next);next.append(detached.vp);detached.next=next;detached.gutter.refresh()});await settle();
    row.reparented=await page.evaluate(()=>({oldClass:detached.host.classList.contains('editor-gutter-host'),newClass:detached.next.classList.contains('editor-gutter-host'),sibling:detached.next.querySelector('.editor-gutter-overlay')?.parentElement===detached.next}));
    row.destroyed=await page.evaluate(()=>{detached.gutter.destroy();const result={oldClass:detached.host.classList.contains('editor-gutter-host'),newClass:detached.next.classList.contains('editor-gutter-host'),overlayCount:document.querySelectorAll('.editor-gutter-overlay').length,mirrorCount:document.querySelectorAll('.editor-gutter-mirror').length};detached.host.remove();detached.next.remove();return result;});
    if(!baseline){assert.equal(row.attached.sibling,true);assert.equal(row.attached.top,row.attached.clientTop);assert.equal(row.attached.left,row.attached.clientLeft);assert.equal(row.attached.railWidth,44);assert.equal(row.attached.paddingLeft,56);assert.equal(row.attached.outerScrollHeight,row.attached.outerHeight);assert.deepEqual(row.reparented,{oldClass:false,newClass:true,sibling:true});assert.deepEqual(row.destroyed,{oldClass:false,newClass:false,overlayCount:1,mirrorCount:1});}
  });
  await reload();
  await check('Hidden panes, empty content, and PDF preserve independent geometry',async row=>{
    await page.evaluate(()=>{surface.hidden=true;setSource('');gutters.refresh()});await settle();row.hidden=await page.evaluate(()=>measure());
    await page.evaluate(()=>{surface.hidden=false;editor.render(null);gutters.refresh()});await settle();row.empty=await page.evaluate(()=>measure());
    await page.evaluate(()=>setMode('pdf'));await settle();await page.evaluate(()=>viewport.scrollTop=1000);await settle();row.pdf=await page.evaluate(()=>measure());
    await page.evaluate(()=>setMode('source'));await settle();row.source=await page.evaluate(()=>measure());
    if(!baseline){assert.equal(row.hidden.overlayHidden,true);assert.equal(row.empty.outerScrollHeight,row.empty.outerHeight);assert.deepEqual(row.empty.labels.map(label=>label.line),[1]);assert.equal(row.pdf.overlayHidden,true);assert.equal(row.pdf.outerTop,1000);assert.equal(row.source.outerTop,0);assert.equal(row.source.outerScrollHeight,row.source.outerHeight);}
  });
  if(errors.length)throw new Error(errors.join('\n'));
} finally {
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(resolve=>server.close(resolve));
}
if(report.checks.some(row=>!row.passed))process.exitCode=1;
