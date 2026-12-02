import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Real PDFLaTeX and Chromium checks for Live typography and literal-command
 * previews. No substitute renderer, mocked TeX result, or network font. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const root=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(root,'app/src/main/assets');
const output=path.join(root,'tests/v20-live-layout');fs.mkdirSync(output,{recursive:true});
fs.rmSync(path.join(output,'failure.png'),{force:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/workspace.css"><link rel="stylesheet" href="/appearance.css"><link rel="stylesheet" href="/wiki-links.css"><link rel="stylesheet" href="/editor-gutters.css"><style>body{display:block;padding:20px;overflow:auto}#surface{width:780px;height:860px;border:1px solid var(--line);border-radius:8px;display:flex;flex-direction:column}.label{padding:12px;font:13px Arial;border-bottom:1px solid var(--line)}.editor-scroll{position:relative}.source-editor{height:100%}#outside{position:fixed;right:25px;top:20px}.status{padding:8px;font:11px Arial}</style>
<button id="outside">Outside editor</button><section id="surface" class="pane-body"><div class="label">AxiomaTeX · Live typography verification</div><div id="viewport" class="editor-scroll"><div id="live" class="live-editor" contenteditable="true" spellcheck="false"></div><textarea id="source" class="source-editor" hidden></textarea></div><div id="status" class="status"></div></section>
<script type="module">
import {LiveEditor} from '/editor.mjs';import {analyzeLiveSource} from '/live-source.mjs';import {Typesetter} from '/typesetter.mjs';import {createEditorGutters} from '/editor-gutters.mjs';import {editorStatusText} from '/editor-assist.mjs';
window.changes=[];window.layoutRequests=[];window.renderRecords=[];
window.editor=new LiveEditor(document.querySelector('#live'),{onChange:value=>changes.push(value),onNeedRender:value=>layoutRequests.push(value||{}),onStatus:state=>document.querySelector('#status').textContent=editorStatusText(state)});
window.gutters=createEditorGutters({sourceElement:document.querySelector('#source'),liveEditor:editor,viewport:document.querySelector('#viewport'),getMode:()=> 'live'});
window.renderer=new Typesetter();const realCompile=renderer.engine.compile.bind(renderer.engine);
renderer.engine.compile=async(...args)=>{const result=await realCompile(...args);renderRecords.push({tex:args[0],status:result.status,log:result.log,pdf:result.pdf});return result;};
window.retypeset=async()=>{const tokens=analyzeLiveSource(editor.source,'',editor.renderContext()).tokens.filter(token=>token.type!=='text'&&token.complete),groups=new Map();for(const token of tokens){if(!groups.has(token.preamble))groups.set(token.preamble,[]);groups.get(token.preamble).push(token);}for(const [preamble,group] of groups){const images=await renderer.fragmentImages(group,preamble);for(const[key,value]of images)editor.cache.set(key,value);}editor.paint(null);await Promise.all([...editor.el.querySelectorAll('img')].map(image=>image.decode()));gutters.refresh();return tokens;};
window.loadSource=async value=>{document.querySelector('#outside').focus();editor.cache.clear();editor.setSource(value);return await retypeset();};
window.geometry=()=>{const font=parseFloat(getComputedStyle(editor.el).fontSize);return {font,context:editor.renderContext(),source:editor.source,serialized:editor.serialize(),history:editor.history.length,atoms:[...editor.el.querySelectorAll('.math-widget')].map(atom=>{const image=atom.querySelector('img'),rect=image.getBoundingClientRect();return {source:atom.dataset.tex,className:atom.className,width:rect.width,height:rect.height,scale:rect.width/parseFloat(image.style.width),imageWidth:parseFloat(image.style.width),widgetWidth:atom.clientWidth,scrollWidth:atom.scrollWidth,baseline:atom.style.verticalAlign};})};};
await document.fonts.ready;await renderer.load();window.ready=true;
</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1140,height:960},deviceScaleFactor:1}),checks=[],errors=[],network=[];
page.on('pageerror',error=>errors.push(error.stack||String(error)));
await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')route.continue();else{network.push(route.request().url());route.abort();}});
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const stable=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const sentence='This paragraph has ordinary mathematical prose whose letters should stay the same size as the surrounding text. ';
const source=String.raw`Ordinary prose has the same reading size as the words inside a proof. Inline math $E=mc^2$ stays on the baseline.

\section{A heading with $x^2$}
\textbf{Bold words with \textit{nested italic} and $x+1$} remain in this sentence. \textit{Italic prose} also works outside math.

\begin{proof}
`+sentence.repeat(8)+String.raw`

`+sentence.repeat(4)+String.raw`
\end{proof}

\textbf{`+sentence.repeat(6)+String.raw`}

$\textbf{Inside math}$ and \[\textit{Display text}\]
`;
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,{timeout:90000});
  await check('Actual PDFLaTeX renders standalone bold, italic, headings, nested math, and a long proof',async()=>{
    await page.evaluate(value=>loadSource(value),source);await stable();
    const result=await page.evaluate(()=>geometry());assert.equal(result.source,source);assert.equal(result.serialized,source);assert.equal(result.history,0);
    assert.equal(result.atoms.length,8);assert.ok(result.atoms.some(atom=>atom.className.includes('live-heading')));
    for(const atom of result.atoms)assert.ok(Math.abs(atom.scale-result.font)<.02,JSON.stringify(atom));
    assert.ok(result.atoms.find(atom=>atom.source.startsWith('\\textbf{This')).className.includes('display-math'));
    assert.deepEqual(await page.evaluate(()=>renderRecords.filter(record=>record.status!==0).map(record=>record.log)),[]);
    fs.writeFileSync(path.join(output,'wide-geometry.json'),JSON.stringify(result,null,2));await page.screenshot({path:path.join(output,'live-wide.png')});
  });
  let wide;
  await check('Narrow-pane reflow changes wrapping while preserving every rendered glyph scale',async()=>{
    wide=await page.evaluate(()=>geometry());await page.evaluate(()=>{layoutRequests.length=0;document.querySelector('#surface').style.width='430px';});
    await page.waitForFunction(()=>layoutRequests.some(request=>request.layoutOnly));
    const pending=await page.evaluate(()=>geometry());assert.equal(pending.source,source);assert.equal(pending.serialized,source);
    assert.equal(pending.atoms.length,wide.atoms.length,'Old readable images should remain while layout compiles');
    await page.evaluate(()=>retypeset());await stable();const narrow=await page.evaluate(()=>geometry());
    assert.ok(narrow.context.widthEm<wide.context.widthEm);
    for(const atom of narrow.atoms)assert.ok(Math.abs(atom.scale-narrow.font)<.02,JSON.stringify(atom));
    const proof=value=>value.atoms.find(atom=>atom.source.startsWith('\\begin{proof}'));
    assert.ok(proof(narrow).height>proof(wide).height*1.4);
    assert.ok(proof(narrow).width<=proof(narrow).widgetWidth+1,JSON.stringify(proof(narrow)));assert.equal(narrow.source,source);assert.equal(narrow.serialized,source);
    fs.writeFileSync(path.join(output,'narrow-geometry.json'),JSON.stringify(narrow,null,2));await page.screenshot({path:path.join(output,'live-narrow.png')});
  });
  await check('Pane zoom changes glyph size uniformly and recomputes the reading width in em',async()=>{
    await page.evaluate(()=>{layoutRequests.length=0;document.querySelector('#surface').style.setProperty('--pane-zoom','1.35');});
    await page.waitForFunction(()=>layoutRequests.some(request=>request.layoutOnly));await page.evaluate(()=>retypeset());await stable();
    const zoom=await page.evaluate(()=>geometry());assert.ok(zoom.font>wide.font*1.3);
    for(const atom of zoom.atoms)assert.ok(Math.abs(atom.scale-zoom.font)<.02,JSON.stringify(atom));
    assert.equal(zoom.serialized,source);assert.equal(await page.evaluate(()=>changes.length),0);
    await page.screenshot({path:path.join(output,'live-zoom.png')});
  });
  await check('Very wide mathematics scrolls instead of shrinking and never changes the source',async()=>{
    const value=String.raw`A long equation:
\[`+Array.from({length:65},(_,index)=>'x_{'+index+'}').join('+')+String.raw`=0\]
After the equation.`;
    await page.evaluate(value=>loadSource(value),value);await stable();const geometry=await page.evaluate(()=>window.geometry());
    assert.equal(geometry.atoms.length,1);assert.ok(geometry.atoms[0].scrollWidth>geometry.atoms[0].widgetWidth*3);
    assert.ok(Math.abs(geometry.atoms[0].scale-geometry.font)<.02);assert.equal(geometry.serialized,value);
    await page.screenshot({path:path.join(output,'live-wide-equation.png')});
  });
  await check('Clicking a formatted command reveals exact editable source and caret offsets',async()=>{
    const value=String.raw`Before \textbf{computer and $x$} after.`;await page.evaluate(value=>loadSource(value),value);await stable();
    await page.locator('.formatted-text').click();
    const revealed=await page.evaluate(()=>({source:editor.source,serialized:editor.serialize(),selection:editor.selection(),text:editor.el.textContent,status:document.querySelector('#status').textContent}));
    assert.equal(revealed.source,value);assert.equal(revealed.serialized,value);assert.ok(revealed.text.includes('\\textbf{computer and $x$}'));
    assert.ok(revealed.selection.start>=value.indexOf('computer')&&revealed.selection.start<=value.indexOf('}'));assert.equal(revealed.selection.start,revealed.selection.end);
    await page.keyboard.type('!');assert.equal(await page.evaluate(()=>editor.source),value.slice(0,revealed.selection.start)+'!'+value.slice(revealed.selection.start));
  });
  await check('A scoped macro is preserved and rendered within a standalone text command',async()=>{
    const value=String.raw`\newcommand{\Thing}{Velocity}
\textbf{\Thing} and $v=3$.`;
    await page.evaluate(value=>loadSource(value),value);assert.equal(await page.evaluate(()=>editor.serialize()),value);
    assert.equal(await page.locator('.formatted-text').count(),1);assert.equal(await page.locator('.inline-math').count(),2);
  });
  await check('Very long formatted prose wraps before exceeding the TeX box dimension',async()=>{
    const value='\\textbf{'+sentence.repeat(25)+'}';await page.evaluate(value=>loadSource(value),value);
    const result=await page.evaluate(()=>geometry());assert.equal(result.atoms.length,1);assert.ok(result.atoms[0].className.includes('display-math'));
    assert.ok(result.atoms[0].height>500);assert.ok(Math.abs(result.atoms[0].scale-result.font)<.02);assert.equal(result.serialized,value);
  });
  await check('Background repaint preserves scroll, focus, and a deep exact-source selection',async()=>{
    await page.evaluate(value=>loadSource(value),source);await page.evaluate(()=>{editor.el.focus();const start=editor.source.indexOf('surrounding');editor.revealRange({start,end:start+11});document.querySelector('#viewport').scrollTop=160;});
    const before=await page.evaluate(()=>({selection:editor.selection(),scroll:document.querySelector('#viewport').scrollTop,source:editor.source}));
    await page.evaluate(()=>editor.paint());await stable();const after=await page.evaluate(()=>({selection:editor.selection(),scroll:document.querySelector('#viewport').scrollTop,source:editor.source}));assert.deepEqual(after,before);
  });
  await check('No external resources or browser errors; actual TeX fragment metrics match prose leading',async()=>{
    assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
    const result=await page.evaluate(async()=>{const record=renderRecords.find(record=>record.tex.includes('This paragraph')&&record.tex.includes('\\linewidth='));const pdf=await renderer.openPDF(record.pdf);let metrics=[];for(let page=1;page<=pdf.numPages;page++){const content=await(await pdf.getPage(page)).getTextContent();if(content.items.some(item=>item.str?.includes('This paragraph'))){metrics=content.items.filter(item=>item.str?.trim()).map(item=>({text:item.str,height:item.height,transform:item.transform}));break;}}await pdf.destroy();return {status:record.status,metrics};});
    assert.equal(result.status,0);assert.ok(result.metrics.length>10,'Measure actual proof text, not an empty page');
    const twelvePoint=12*72/72.27,baselines=[...new Set(result.metrics.filter(item=>Math.abs(item.height-twelvePoint)<.05).map(item=>item.transform[5]))].sort((a,b)=>b-a);
    assert.ok(baselines.length>8);assert.ok(Math.abs(baselines[0]-baselines[1]-twelvePoint*1.65)<.1,JSON.stringify(baselines));
    fs.writeFileSync(path.join(output,'font-metrics.json'),JSON.stringify(result,null,2));
  });
}catch(error){checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,network},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
