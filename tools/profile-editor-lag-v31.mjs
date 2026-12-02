import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
// Historical served diagnostics are optional; production checks need no probe helper.
const patchNativeProse=process.env.AXIOM_LAG_NATIVE_PROSE==='1'?(await import('./diagnostic/live-prose-patch-v31.mjs')).patchNativeProse:null;

const project=path.resolve(process.env.AXIOM_LAG_PROJECT||fileURLToPath(new URL('../',import.meta.url)));
const assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_LAG_OUTPUT||path.join(project,'tests/v31-editor-lag-baseline'));
fs.mkdirSync(output,{recursive:true});
const long=Array.from({length:8800},(_,i)=>i%8===0?'\\textbf{Research '+i+'}':'Line '+i+' contains ordinary research notes and calculations.').join('\n');
const small='A short research note.\n\nSecond paragraph with \\textbf{emphasis}.\n';
const full=body=>'\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n'+body+'\n\\end{document}\n';
const scenarios=[
 {name:'isolated-source',isolated:true},
 {name:'isolated-long-source',isolated:true,long:true},
 {name:'small-notes-live',workspace:'notes',mode:'live'},
 {name:'small-notes-source',workspace:'notes',mode:'source'},
 {name:'small-render-source',workspace:'render',mode:'source'},
 {name:'small-notes-inactive-long',workspace:'notes',mode:'source',inactive:8},
 {name:'long-notes-source',workspace:'notes',mode:'source',long:true},
 {name:'long-notes-live',workspace:'notes',mode:'live',long:true},
 {name:'long-render-source',workspace:'render',mode:'source',long:true},
 {name:'small-after-long-render',workspace:'render',mode:'source',long:true,cache:true},
];
const selected=process.env.AXIOM_LAG_SCENARIOS?.split(',');
const instrument=(pathname,text)=>{
 if(pathname==='/editor-tools.mjs')text=text.replace('export function tokenizeLatex(value) {',"export function tokenizeLatex(value) { window.__lag.count('tokenizeLatex',String(value??'').length);")
  .replace('export function collectCommandUsage(values) {',"export function collectCommandUsage(values) { window.__lag.count('collectCommandUsage');")
  .replaceAll('  function draw() {',"  function draw() { window.__lag.count('syntax.draw');")
  .replace('function publishPaint(doc,id,paint) {',"function publishPaint(doc,id,paint) { window.__lag.count('publishPaint');");
 if(pathname==='/editor-gutters.mjs')text=text.replace('  function draw() {',"  function draw() { window.__lag.count('gutters.draw');");
 if(pathname==='/editor.mjs'&&process.env.AXIOM_LAG_POSITIONS==='1')text=text.replace('    this.el = element;', '    window.__lagEditor=this;this.el = element;');
 if(pathname==='/editor.mjs'&&process.env.AXIOM_LAG_ATOMIC_RESTORE==='1')text=text.replace('s.removeAllRanges(); s.addRange(r);','s.setBaseAndExtent(r.startContainer,r.startOffset,r.endContainer,r.endOffset);');
 if(pathname==='/editor.mjs'&&process.env.AXIOM_LAG_NATIVE_PROSE==='1')text=patchNativeProse(text);
 if(pathname==='/editor.mjs')text=text.replace('    this.nativePaint={source,preamble,layoutKey:',"    window.__lag.count('nativeProse');this.nativePaint={source,preamble,layoutKey:");
 return text;
};
const bootstrap=`import {Typesetter} from '/typesetter.mjs';
for(const name of ['document','fragmentImages']){const original=Typesetter.prototype[name];Typesetter.prototype[name]=async function(...args){const row={name,start:performance.now(),size:args[0]?.length};window.__lag.compiles.push(row);try{return await original.apply(this,args);}finally{row.end=performance.now();}};}
await import('/workspace.mjs');`;
const isolated=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-gutters.css"><style>body{display:block;overflow:auto}.editor-scroll{position:relative;width:690px;height:390px;min-height:0;margin:20px}.source-editor{height:390px;font:15px/1.7 LMMono,monospace;padding:18px}.live-editor[hidden]{display:none!important}</style><div class="editor-scroll"><textarea class="source-editor" spellcheck="false">A short note with \\textbf{emphasis}.</textarea><div class="live-editor" hidden></div></div><script type="module">import {bindTextareaSyntax} from '/editor-tools.mjs';import {createEditorGutters} from '/editor-gutters.mjs';const el=document.querySelector('textarea'),live=document.querySelector('.live-editor');window.syntax=bindTextareaSyntax(el);window.gutters=createEditorGutters({sourceElement:el,liveEditor:{el:live},viewport:el.parentElement,getSource:()=>el.value,getMode:()=> 'source'});window.ready=true;</script>`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/isolated.html'){res.setHeader('Content-Type','text/html');res.end(isolated);return;}
 if(pathname==='/lag-start.mjs'){res.setHeader('Content-Type','text/javascript');res.end(bootstrap);return;}
 const file=path.resolve(assets,'.'+(pathname==='/'?'/index.html':pathname));
 if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');
 if(file.endsWith('/index.html'))res.end(fs.readFileSync(file,'utf8').replace('src="workspace.mjs"','src="lag-start.mjs"'));
 else if(['/editor-tools.mjs','/editor-gutters.mjs','/editor.mjs'].includes(pathname))res.end(instrument(pathname,fs.readFileSync(file,'utf8')));
 else fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']}),origin='http://127.0.0.1:'+server.address().port;
const report={project,diagnostics:{atomicRestore:process.env.AXIOM_LAG_ATOMIC_RESTORE==='1',nativeProse:process.env.AXIOM_LAG_NATIVE_PROSE==='1'},scenarios:[]};
try{for(const scenario of scenarios.filter(item=>!selected||selected.includes(item.name))){
 const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'}),page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.stack));
 await context.route('**/*',route=>route.request().url().startsWith(origin)||/^(data|blob):/.test(route.request().url())?route.continue():route.abort());
 const body=scenario.long?long:small,source=scenario.workspace==='render'?full(body):body;
 const vault={schemaVersion:1,activeId:'active',notes:[{id:'active',title:'Active note',source,...(scenario.workspace==='render'?{kind:'render',sharedLatexMode:'local'}:{})},...Array.from({length:scenario.inactive||0},(_,i)=>({id:'inactive-'+i,title:'Inactive long '+i,source:long}))],settings:{fontSize:21,preamble:'',workspaceMode:scenario.workspace||'notes',renderActiveId:'active',[scenario.workspace==='render'?'renderWorkspace':'workspace']:{orientation:'horizontal',panes:[{id:'editor',type:scenario.workspace==='render'?'render-editor':'note',noteId:'active',mode:scenario.mode||'source',size:1,zoom:1}]}}};
 if(scenario.cache){vault.activeId='short';vault.notes.push({id:'short',title:'Short active note after mode switch',source:small});vault.settings.workspace={orientation:'horizontal',panes:[{id:'short-editor',type:'note',noteId:'short',mode:'source',size:1,zoom:1}]};}
 await context.addInitScript(vault=>{
  localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));
  window.__lag={counts:{},bytes:{},compiles:[],tasks:[],mutations:[],clones:0,count(name,bytes=0){this.counts[name]=(this.counts[name]||0)+1;this.bytes[name]=(this.bytes[name]||0)+bytes;}};
  const clone=Range.prototype.cloneContents;Range.prototype.cloneContents=function(...args){__lag.clones++;return clone.apply(this,args);};
  new PerformanceObserver(list=>{for(const entry of list.getEntries())__lag.tasks.push({start:entry.startTime,duration:entry.duration});}).observe({entryTypes:['longtask']});
  document.addEventListener('DOMContentLoaded',()=>{new MutationObserver(records=>{for(const r of records)if(r.target.matches?.('textarea.source-editor'))__lag.mutations.push({name:r.attributeName,value:r.target.getAttribute(r.attributeName),time:performance.now()});}).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['class','style','hidden']});});
 },vault);
 const row={...scenario,characters:source.length,errors};report.scenarios.push(row);
 try{
  await page.goto(origin+(scenario.isolated?'/isolated.html':''),{waitUntil:'domcontentloaded',timeout:120000});
  await page.waitForFunction(isolated=>isolated?window.ready:window.AxiomWorkspace,scenario.isolated,{timeout:120000});
  if(scenario.isolated)await page.evaluate(source=>{const el=document.querySelector('textarea');el.value=source;el.dispatchEvent(new Event('input',{bubbles:true}));},source);
  if(!scenario.isolated)await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>['ready','error'].includes(p.body.querySelector('[data-id=compile-status]')?.dataset.state)),null,{timeout:120000});
  if(scenario.cache){await page.evaluate(()=>AxiomWorkspace.switchMode('notes'));await page.waitForFunction(()=>AxiomWorkspace.getMode()==='notes'&&AxiomWorkspace.panes.every(p=>['ready','error'].includes(p.body.querySelector('[data-id=compile-status]')?.dataset.state)),null,{timeout:120000});}
  await page.waitForTimeout(1000);
  const client=await context.newCDPSession(page);await client.send('Profiler.enable');await client.send('Profiler.start');
  row.before=await page.evaluate(()=>JSON.parse(JSON.stringify(__lag)));await page.waitForTimeout(2000);row.after=await page.evaluate(()=>JSON.parse(JSON.stringify(__lag)));
  const {profile}=await client.send('Profiler.stop');fs.writeFileSync(path.join(output,scenario.name+'.cpuprofile'),JSON.stringify(profile));
  row.idleCounts=Object.fromEntries(Object.entries(row.after.counts).map(([k,v])=>[k,v-(row.before.counts[k]||0)]));row.idleMutations=row.after.mutations.length-row.before.mutations.length;
  const editor=page.locator(scenario.isolated?'textarea':scenario.mode==='live'?'[data-id=live-editor]:visible':'[data-id=source-editor]:visible').first();
  if(process.env.AXIOM_LAG_POSITIONS==='1'&&scenario.mode==='live') {
    row.positions=[];const insertion=' benchmark typing';
    for(const [positionName,position] of [['start',source.indexOf('Line 1 ')+3],['middle',source.indexOf('Line 4401 ')+3],['end',source.length]]) {
      await page.evaluate(source=>AxiomWorkspace.panes[0].controller.setSource(source),source);
      await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>['ready','error'].includes(p.body.querySelector('[data-id=compile-status]')?.dataset.state)),null,{timeout:120000});
      await page.waitForTimeout(1000);
      const measurement={name:positionName,offset:position};row.positions.push(measurement);
      measurement.before=await page.evaluate(position=>{const e=window.__lagEditor;e.el.focus({preventScroll:true});e.restore({start:position,end:position});window.__lagAtoms=[...e.el.querySelectorAll('[data-tex]')];return {sourceLength:e.source.length,selection:e.selection(),instrumentation:JSON.parse(JSON.stringify(__lag))};},position);
      await page.waitForTimeout(200);
      await client.send('Profiler.start');measurement.typingStart=await page.evaluate(()=>performance.now());
      await page.keyboard.type(insertion,{delay:20});measurement.typingMs=await page.evaluate(start=>performance.now()-start,measurement.typingStart);
      measurement.immediate=await page.evaluate(()=>{const e=__lagEditor;return {source:e.source,serialized:e.serialize(),selection:e.selection(),retained:__lagAtoms.filter(node=>e.el.contains(node)).length,widgets:e.el.querySelectorAll('[data-tex]').length,metadataValid:[...e.el.querySelectorAll('[data-tex]')].every(el=>{const t=e.fragmentViews.get(el)?.token;return t&&t.start===Number(el.dataset.start)&&el.dataset.tex===e.source.slice(t.start,t.end);}),instrumentation:JSON.parse(JSON.stringify(__lag))};});
      const expected=source.slice(0,position)+insertion+source.slice(position);
      measurement.sourcePreserved=measurement.immediate.source===expected&&measurement.immediate.serialized===expected;
      measurement.caretPreserved=measurement.immediate.selection?.start===position+insertion.length&&measurement.immediate.selection?.end===position+insertion.length;
      delete measurement.immediate.source;delete measurement.immediate.serialized;
      await page.waitForTimeout(1200);
      measurement.final=await page.evaluate(()=>({clock:performance.now(),instrumentation:JSON.parse(JSON.stringify(__lag)),status:[...document.querySelectorAll('[data-id=compile-status]')].map(el=>({state:el.dataset.state,text:el.textContent}))}));
      const typed=await client.send('Profiler.stop');fs.writeFileSync(path.join(output,scenario.name+'-'+positionName+'-typing.cpuprofile'),JSON.stringify(typed.profile));
      console.log(JSON.stringify({name:scenario.name,position:positionName,typingMs:measurement.typingMs,sourcePreserved:measurement.sourcePreserved,caretPreserved:measurement.caretPreserved,retained:measurement.immediate.retained,metadataValid:measurement.immediate.metadataValid,nativeProse:(measurement.immediate.instrumentation.counts.nativeProse||0)-(measurement.before.instrumentation.counts.nativeProse||0)}));
      fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
    }
    continue;
  }
  await editor.click();await page.keyboard.press('Control+End');
  await client.send('Profiler.start');
  row.typingStart=await page.evaluate(()=>performance.now());await page.keyboard.type(' benchmark typing',{delay:20});
  row.typingMs=await page.evaluate(start=>performance.now()-start,row.typingStart);
  await page.waitForTimeout(1200);row.final=await page.evaluate(()=>({clock:performance.now(),instrumentation:JSON.parse(JSON.stringify(__lag)),source:window.AxiomWorkspace?.panes[0].controller.getSource(),status:[...document.querySelectorAll('[data-id=compile-status]')].map(el=>({state:el.dataset.state,text:el.textContent}))}));
  const typed=await client.send('Profiler.stop');fs.writeFileSync(path.join(output,scenario.name+'-typing.cpuprofile'),JSON.stringify(typed.profile));
  row.sourcePreserved=scenario.isolated?await editor.inputValue()===(source+' benchmark typing'):row.final.source===((scenario.cache?small:source)+' benchmark typing');delete row.final.source;console.log(JSON.stringify({name:row.name,idleCounts:row.idleCounts,idleMutations:row.idleMutations,typingMs:row.typingMs,compiles:row.final.instrumentation.compiles.length,sourcePreserved:row.sourcePreserved}));
 }catch(error){row.error=String(error.stack);try{row.failedState=await page.evaluate(()=>({clock:performance.now(),instrumentation:JSON.parse(JSON.stringify(__lag)),status:[...document.querySelectorAll('[data-id=compile-status]')].map(el=>({state:el.dataset.state,text:el.textContent})),liveImages:document.querySelectorAll('[data-id=live-editor] img').length}));}catch{}console.error(scenario.name+' '+row.error);}
 finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await context.close();}
}}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
