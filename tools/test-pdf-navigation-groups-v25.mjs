import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=loadPlaywright();
const root=path.resolve(new URL('..',import.meta.url).pathname),assets=path.join(root,'app/src/main/assets'),output=path.join(root,'tests/v25-pdf-navigation-groups');fs.mkdirSync(output,{recursive:true});
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/pdf-navigation.css"><style>body{margin:0}#preview{display:flex;flex-direction:column;align-items:center;gap:10px;height:95vh;overflow:auto}.pdf-page{position:relative;flex:none}.pdf-page canvas{position:absolute;inset:0}</style></head><body><div id="preview"></div></body></html>');return;}const file=path.join(assets,decodeURIComponent(req.url));if(!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json','.css':'text/css'})[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage();page.on('pageerror',e=>console.error(e));await page.goto('http://127.0.0.1:'+server.address().port);
const fixtures=[
 {name:'adjacent-font-groups',source:String.raw`\textit{first}{second} and \textbf{third}{fourth}. Normal \textsf{sans}, \texttt{code}.`},
 {name:'nested-fonts-and-punctuation',source:String.raw`Ordinary text \textbf{bold \textit{nested italic}}. \textit{Italic words}, \textbf{bold \textsl{slanted} result}. \emph{Emphasized \textnormal{upright} words}. More words to test wrapping. `.repeat(4)+'\n\n'+Array.from({length:10},(_,i)=>String.raw`\emph{${'italic '.repeat(i+4)}\textnormal{uprighttransition} closing words.}`).join('\n\n')},
 {name:'tiny-fonts',source:String.raw`{\fontsize{6}{8}\selectfont Small \textit{italic words}, \textbf{bold words}. Adjacent \textit{one}{two}. \textbf{bold \textit{nested italic}}.} Ordinary twelve-point \textit{italic words}.`},
 {name:'grouped-environments',source:String.raw`\begin{proof}{First grouped statement} followed by \textit{italic text}.\end{proof}\begin{theorem}[Term]{Second grouped statement} followed by \textbf{bold text}.\end{theorem}`},
 {name:'literal-path-group',source:String.raw`\path{C:\notes\}{Following words} with a \href{https://example.test/a%20b}{visible label}{after} the reference.`},
 {name:'footnotes',source:String.raw`Read ordinary prose\footnote{The \textit{footnote} has text.} after the marker and another paragraph.`},
 {name:'footnote-group',source:String.raw`Read ordinary prose\footnote{The \textit{footnote} has text.}{after} the marker and another paragraph.`},
];

const checks=[],results=[],errors=[];page.on('pageerror',error=>errors.push(error.message));
try{
 await page.evaluate(async()=>{
  window.renderer=new(await import('/typesetter.mjs')).Typesetter();await renderer.load();window.texResources=await(await import('/bundled-tex-resources.mjs')).beamerTexResources();window.currentSource='';window.failures=[];
  const {createPDFSync}=await import('/pdf-sync.mjs');window.sync=createPDFSync({container:document.querySelector('#preview'),getSource:()=>currentSource,onUnavailable:text=>failures.push(text)});
 });
 for(const fixture of fixtures.filter(f=>!process.env.AXIOM_NAV_GROUP_FILTER||new RegExp(process.env.AXIOM_NAV_GROUP_FILTER).test(f.name))){
  const out=await page.evaluate(async({source,name})=>{
   const {makeNavigableNoteDocument}=await import('/layout.mjs'),{navigationRegions,pdfRunWords,bindNavigationWords}=await import('/pdf-navigation.mjs');
   const spec=makeNavigableNoteDocument(source,{title:'Generated heading',extraPreamble:String.raw`\usepackage{hyperref}`}),result=await renderer.document(spec,{texResources});let words=[],views=[],problems=[],forward=0,inverse=0;
   currentSource=source;sync.setNavigation(result.navigation,result.navigationError);failures=[];
   if(result.pdf){
    const pages=await renderer.pages(result.pdf,680,()=>true,{onPage:view=>{views.push(view);const c=view.content,ctx=document.createElement('canvas').getContext('2d');words.push(...pdfRunWords(c.items,view.pageNumber,(item,value)=>{ctx.font=Math.hypot(item.transform[2],item.transform[3])+'px '+(c.styles[item.fontName].fontFamily||'serif');return ctx.measureText(value).width;}));}});
    document.querySelector('#preview').replaceChildren(pages);views.forEach(view=>sync.registerPage(view));sync.finalize();
   }
   const regions=bindNavigationWords(navigationRegions(result.navigation),words),missing=regions.filter(r=>r.endOnly&&!r.boxes).map(r=>r.entry),fontBoundaryWraps=regions.filter(r=>r.entry.followingFont&&r.boxes?.some(box=>box.page!==r.end.page||Math.abs(box.y-r.end.y)>2)).length;
   for(const region of regions){
    const entry=region.entry;if(!['text','math','link'].includes(entry.kind))continue;
    const found=await sync.highlightSourceRange({...entry,source});
    if(!found?.count)problems.push({direction:'forward',entry,failure:failures.at(-1)});else forward++;
    if(entry.kind!=='text'||!region.boxes?.length)continue;
    // Click on the actual registered PDF run, then require the original
    // occurrence, including repeated words and discretionary hyphenation.
    const word=region.boxes[0],view=views.find(view=>view.pageNumber===word.page);view.wrapper.scrollIntoView({block:'center'});
    const [x,y]=view.viewport.convertToViewportPoint((word.left+word.right)/2,word.y+word.fontHeight*.35),bounds=view.wrapper.getBoundingClientRect();
    getSelection().removeAllRanges();const hit=sync.resolveDoubleClick({target:view.textLayer,clientX:bounds.left+x,clientY:bounds.top+y,preventDefault(){}},{textLayer:view.textLayer,pageNumber:word.page});
    if(!hit||hit.start!==entry.start||hit.end!==entry.end)problems.push({direction:'inverse',entry,hit,failure:failures.at(-1)});else inverse++;
   }
   let footnoteSelection=null,generatedSelectionRejected=true;
   if(name.startsWith('footnote')){
    const view=views[0],items=view.content.items.filter(item=>typeof item.str==='string'),first=items.findIndex(item=>item.str.startsWith('Read ordinary')),last=items.findIndex(item=>item.str.includes('paragraph.'));
    const range=document.createRange();range.setStart(view.textDivs[first].firstChild,0);range.setEnd(view.textDivs[last].firstChild,view.textDivs[last].textContent.length);getSelection().removeAllRanges();getSelection().addRange(range);footnoteSelection=sync.captureSelection();
    if(!footnoteSelection||footnoteSelection.start!==0||footnoteSelection.end!==source.length)problems.push({direction:'footnote-sentence-selection',footnoteSelection,failure:failures.at(-1)});
    const generated=items.findIndex(item=>item.str.includes('Generated heading'));range.setStart(view.textDivs[generated].firstChild,0);getSelection().removeAllRanges();getSelection().addRange(range);generatedSelectionRejected=!sync.captureSelection();if(!generatedSelectionRejected)problems.push({direction:'generated-selection-must-decline'});getSelection().removeAllRanges();
   }
   // A stale source must never be treated as the current compilation.
   currentSource+=' changed';const rejected=await sync.highlightSourceRange({start:0,end:1,source});currentSource=source;
   // Generated title ink must not accidentally map to an editable occurrence.
   const title=words.find(word=>word.text==='Generated'),view=views.find(view=>view.pageNumber===title?.page);let generated=null;
   if(title&&view){view.wrapper.scrollIntoView({block:'center'});const [x,y]=view.viewport.convertToViewportPoint((title.left+title.right)/2,title.y+title.fontHeight*.35),bounds=view.wrapper.getBoundingClientRect();getSelection().removeAllRanges();generated=sync.resolveDoubleClick({target:view.textLayer,clientX:bounds.left+x,clientY:bounds.top+y,preventDefault(){}},{textLayer:view.textLayer,pageNumber:title.page});}
   return {name,fontBoundaryWraps,footnoteSelection,generatedSelectionRejected,log:result.status?result.log:undefined,status:result.status,mapped:!!result.navigation,navigationError:result.navigationError,missing,problems,forward,inverse,staleRejected:!rejected,generatedRejected:!generated};
  },fixture);
  results.push(out);if(fixture.name==='nested-fonts-and-punctuation')assert.ok(out.fontBoundaryWraps>0,'real font boundary crosses a line break');assert.equal(out.status,0,fixture.name);assert.equal(out.mapped,true,out.navigationError);assert.deepEqual(out.missing,[],fixture.name+' binds all prose');assert.deepEqual(out.problems,[],fixture.name+' round-trip');assert.equal(out.staleRejected,true);assert.equal(out.generatedRejected,true);
  checks.push({name:fixture.name+' physical forward/inverse positions',ok:true,forward:out.forward,inverse:out.inverse});console.log('PASS '+JSON.stringify(checks.at(-1)));
 }
 const unsafe=await page.evaluate(async()=>{const {makeNavigableNoteDocument}=await import('/layout.mjs'),source=String.raw`\newcommand{\takeone}[1]{}\takeone Ordinary text.`;const result=await renderer.document(makeNavigableNoteDocument(source,{title:'Macro safety'}),{texResources});return {status:result.status,pdf:!!result.pdf,mapped:!!result.navigation,reason:result.navigationError};});assert.equal(unsafe.status,0);assert.equal(unsafe.pdf,true);assert.equal(unsafe.mapped,false);checks.push({name:'Unknown unbraced macro that consumes instrumentation is declined; original PDF remains available',ok:true});results.push({name:'macro-safety',...unsafe});
 await page.screenshot({path:path.join(output,'navigation.png')});assert.deepEqual(errors,[]);
}finally{
 await page.evaluate(()=>{sync.destroy();renderer.destroy();});await browser.close();server.close();fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,results,errors},null,2));
}
