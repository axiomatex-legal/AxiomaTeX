import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Focused v1.5 Beamer workspace application checks in Chromium with the actual offline
 * PDFLaTeX worker. Native OS dialogs/storage and OCR are explicit local stubs;
 * this harness does not claim Windows/Electron or real OCR service execution. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const require=createRequire(import.meta.url);
const {chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v16-beamer-ui'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:''}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`Note that from the properties of [[Outer measure and its properties|(Lebesgue) Outer Measure]].

A useful connection to [[Further thoughts]].

$E=mc^2$`;
const state={current:'personal',serial:1,exports:[],writes:[],rejectedWrites:[],rejectSaves:false,failedWrites:0,ocrCalls:[],ocrConfigured:false,ocrResult:{ok:true,format:'latex',latex:String.raw`\[E=mc^2\]`},vaults:{
  personal:{id:'personal',name:'Personal vault',raw:rawVault([note('note-main','Lebesgue Measurable sets',firstSource),note('note-second','Further thoughts','Independent second note with $p=mv$.'),note('note-outer','Outer measure and its properties','Outer measure is monotone and countably subadditive.'),note('note-third','Third destination','Another independent note.')]),token:'personal:1'},
  other:{id:'other',name:'Research vault',raw:rawVault([note('note-research','Research notebook','A different vault. $F=ma$')]),token:''}
}};
function info(){const v=state.vaults[state.current];return {id:v.id,name:v.name,path:path.join(output,'native-stub',v.id),token:v.token,legacy:false,lastError:state.rejectSaves?'Fixture disk write refused.':''};}
function persist(v){const folder=path.join(output,'native-stub',v.id);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'vault.json'),v.raw);}
for(const v of Object.values(state.vaults))persist(v);
const apiBase=(name,args)=>{
  const v=state.vaults[state.current];
  if(name==='vaultInfo')return info();
  if(name==='readVault')return v.raw;
  if(name==='saveVault'){
    if(args[1]!==v.token){state.rejectedWrites.push({token:args[1],current:v.token});return false;}
    if(state.rejectSaves){state.failedWrites++;return false;}
    v.raw=args[0];state.writes.push({vault:v.id,token:args[1]});persist(v);return true;
  }
  if(name==='listVaults')return {current:info(),recent:Object.values(state.vaults).map(x=>({id:x.id,name:x.name,path:path.join(output,'native-stub',x.id)}))};
  if(['switchVault','reloadVault','chooseVault'].includes(name)){
    const id=name==='reloadVault'?state.current:name==='chooseVault'?'other':args[0];
    assert.ok(state.vaults[id],'Known fixture vault');state.current=id;
    state.vaults[id].token=id+':'+(++state.serial);return {ok:true,raw:state.vaults[id].raw,vault:info()};
  }
  if(name==='importAttachment'){
    const q=args[0];if(q.vaultToken!==v.token)return {ok:false,error:'The vault changed.'};
    const safeName=String(q.name).replace(/[^A-Za-z0-9_.-]/g,'-');
    const relative='attachments/'+Date.now()+'-'+safeName,destination=path.join(output,'native-stub',v.id,relative);
    fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,Buffer.from(q.base64,'base64'));
    return {ok:true,path:relative,name:safeName};
  }
  if(name==='readAttachments'){
    const q=args[0];if(q.vaultToken!==v.token)return {ok:false,error:'The vault changed.'};
    try{return {ok:true,files:q.paths.map(relative=>({path:relative,base64:fs.readFileSync(path.join(output,'native-stub',v.id,relative)).toString('base64')}))};}
    catch(error){return {ok:false,error:error.message};}
  }
  if(name==='exportFile'){
    const filename=String(args[0]).replace(/[^A-Za-z0-9_.-]/g,'-'),file=path.join(output,'exports',filename);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.from(args[2],'base64'));
    state.exports.push({file,filename,mime:args[1],bytes:fs.statSync(file).size});return {ok:true,path:file};
  }
  if(name==='ocrStatus')return {available:true,configured:state.ocrConfigured,remembered:false,storage:'session'};
  if(name==='configureOCR'){state.ocrConfigured=true;return {ok:true};}
  if(name==='clearOCR'){state.ocrConfigured=false;return {ok:true};}
  if(name==='recognizeImage'){state.ocrCalls.push({consent:args[0].consent,token:args[0].vaultToken,bytes:args[0].base64.length});return state.ocrResult;}
  throw new Error('Unhandled local Native fixture method: '+name);
};
state.packageCalls=[];state.confirmDelete=false;state.deletionCalls=[];state.fontCalls=[];
const externalFixture=path.join(output,'standard14-external.pdf');
const fixtureResult=spawnSync(process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3',['-c',`from reportlab.pdfgen import canvas
import sys
c=canvas.Canvas(sys.argv[1],pagesize=(420,595))
c.setFont('Helvetica',16);c.drawString(30,550,'External PDF reading')
c.setFont('Helvetica',13);c.drawString(30,510,'Readable physics notes with Helvetica.')
c.drawString(30,480,'This PDF uses unembedded standard fonts.')
c.setFont('Times-Roman',13);c.drawString(30,450,'Times and Symbol are supported too.')
c.setFont('Symbol',18);c.drawString(30,420,'αβγ')
c.showPage();c.setFont('Courier',13);c.drawString(30,540,'The second external page is selectable.')
c.drawString(30,510,'Original file bytes are preserved.')
c.save()`,externalFixture],{encoding:'utf8'});
assert.equal(fixtureResult.status,0,fixtureResult.stderr);
const api=(name,args)=>{
  if(name==='listFonts')return {ok:true,fonts:[]};
  if(['importFont','downloadFont','openFontWebsite'].includes(name)){state.fontCalls.push({name,args});return {ok:false,canceled:true};}
  if(name==='ensurePackages'){state.packageCalls.push(args[0]);return {ok:true,requested:args[0].map(name=>({name,status:'bundled',message:'Test fixture: checked by the actual bundled compiler.'})),errors:[],texResources:[]};}
  if(name==='chooseLocalPDF')return {ok:true,name:'standard14-external.pdf',base64:fs.readFileSync(externalFixture).toString('base64')};
  if(name==='deleteVault'){
    state.deletionCalls.push({token:args[0],confirmed:state.confirmDelete});
    if(!state.confirmDelete)return {ok:false,canceled:true};
    state.current='other';state.vaults.other.token='other:'+(++state.serial);
    return {ok:true,deleted:true,backupPath:path.join(output,'native-stub','deleted-vaults'),raw:state.vaults.other.raw,vault:info()};
  }
  return apiBase(name,args);
};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf'};
const requests=[],errors=[],consoleErrors=[],checks=[],servedHashes={};
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/__native'){
      let body='';for await(const part of req)body+=part;
      const q=JSON.parse(body);const result=api(q.name,q.args);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result}));return;
    }
    const relative=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname),file=path.resolve(assets,'.'+relative);
    if(!file.startsWith(assets+path.sep)){res.writeHead(403);res.end();return;}
    if(!fs.existsSync(file)){res.writeHead(404);res.end('Missing '+relative);requests.push({missing:relative});return;}
    if(/\.(?:mjs|js|css|html)$/.test(file))servedHashes[relative]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');fs.createReadStream(file).pipe(res);
  }catch(error){res.writeHead(500);res.end(String(error));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1,acceptDownloads:true});
await context.route('**/*',route=>{
  const url=route.request().url();
  if(url.startsWith(origin)||/^(?:data|blob):/.test(url)){route.continue();return;}
  requests.push({blockedExternal:url});route.abort();
});
await context.addInitScript(()=>{
  const OriginalWorker=window.Worker;window.__texWorkers=0;window.Worker=class extends OriginalWorker{constructor(url,options){super(url,options);if(String(url).includes('swiftlatex'))window.__texWorkers++;}};
  const sync=(name,...args)=>{const xhr=new XMLHttpRequest();xhr.open('POST','/__native',false);xhr.setRequestHeader('Content-Type','application/json');xhr.send(JSON.stringify({name,args}));if(xhr.status!==200)throw new Error(xhr.responseText);return JSON.parse(xhr.responseText).result;};
  let onExport=()=>{},onImport=()=>{};
  window.Native={vaultInfo:()=>sync('vaultInfo'),readVault:()=>sync('readVault'),saveVault:(raw,token)=>sync('saveVault',raw,token),
    listVaults:async()=>sync('listVaults'),switchVault:async id=>sync('switchVault',id),reloadVault:async()=>sync('reloadVault'),chooseVault:async mode=>sync('chooseVault',mode),
    importAttachment:async payload=>sync('importAttachment',payload),readAttachments:async payload=>sync('readAttachments',payload),
    exportFile:(...args)=>{const result=sync('exportFile',...args);onExport(result);return Promise.resolve(result);},onExport:cb=>onExport=cb,
    importFile:()=>{},onImport:cb=>onImport=cb,__deliverImport:payload=>onImport(payload),
    ocrStatus:async()=>sync('ocrStatus'),configureOCR:async q=>sync('configureOCR',q),clearOCR:async()=>sync('clearOCR'),recognizeImage:async q=>sync('recognizeImage',q),
    listFonts:async()=>sync('listFonts'),importFont:async()=>sync('importFont'),downloadFont:async url=>sync('downloadFont',url),openFontWebsite:async name=>sync('openFontWebsite',name),ensurePackages:async names=>sync('ensurePackages',names),chooseLocalPDF:async()=>sync('chooseLocalPDF'),deleteVault:async token=>sync('deleteVault',token)};
});
const page=await context.newPage();page.setDefaultTimeout(12000);
page.on('pageerror',error=>{errors.push(error.stack||String(error));console.error('PAGEERROR',error.message);});
page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});

const editor=()=>page.locator('.workspace-pane[data-type="beamer-editor"]');
const id=key=>editor().locator('[data-id="'+key+'"]');
const tabs=()=>page.locator('.beamer-frame-tabs [role="tab"]');
const session=fn=>page.evaluate(fn);
async function check(name,fn){const start=Date.now();try{const details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,ms:Date.now()-start,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/[^a-z0-9]+/gi,'-')+'.png'),fullPage:true}).catch(()=>{});throw error;}}
async function ready(){await page.waitForFunction(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')?.controller.getSession();return s?.result?.signature===s?.signature||s?.error;},null,{timeout:120000});const value=await page.evaluate(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession();return {error:s.error,bytes:s.result?.pdf?.length,pageFrames:s.result?.pageFrames,source:s.note.source};});assert.equal(value.error||'','',value.error);assert.ok(value.bytes>1000);await page.waitForFunction(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')?.controller.isReady(),null,{timeout:30000});await page.locator('.beamer-pdf-page .textLayer span').first().waitFor({timeout:30000});return value;}
async function editFrame(title,body){await page.getByRole('textbox',{name:'Slide title',exact:true}).fill(title);await id('source-tab').click();await id('source-editor').fill(body);await page.getByRole('textbox',{name:'Slide title',exact:true}).focus();}
try{
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.AxiomWorkspace);
 await check('Compact app heading and note title leave room for content',async()=>{assert.equal(await page.title(),'AxiomaTeX');assert.equal(await page.locator('.brand-sub').count(),0);const sizes=await page.evaluate(()=>({bar:document.querySelector('.topbar').getBoundingClientRect().height,note:parseFloat(getComputedStyle(document.querySelector('[data-id=note-title]')).fontSize)}));assert.ok(sizes.bar<=56,JSON.stringify(sizes));assert.ok(sizes.note<=24);await page.screenshot({path:path.join(output,'01-notes-compact.png')});return sizes;});
 await check('New Beamer deck has a title page and real selectable slides',async()=>{await page.locator('#workspace-mode-beamer').click();const r=await ready();assert.equal(r.pageFrames.length,2);assert.equal(await tabs().count(),2);await page.locator('.beamer-title-card').waitFor({state:'visible'});assert.equal(await id('pdf-tab').isVisible(),false);await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state));assert.equal(await id('compile-status').getAttribute('data-state'),'ready',await id('error-log').textContent());return {bytes:r.bytes};});
 await check('Title fields synchronize with preamble and actual PDF text',async()=>{await page.getByRole('button',{name:'Edit title page details',exact:true}).click();await page.getByLabel('Presentation title',{exact:true}).fill('Exact Results in Physics');await page.getByLabel('Subtitle',{exact:true}).fill('A mathematical perspective');await page.getByLabel('Author',{exact:true}).fill('Ada Lovelace');await page.getByLabel('Institution',{exact:true}).fill('Research Seminar');await page.getByLabel('Date',{exact:true}).fill('20 September 2026');await page.getByRole('button',{name:'Save title details and create the title slide if missing',exact:true}).click();await ready();const data=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[0].controller.getSession(),pdf=await s.renderer.openPDF(s.result.pdf),text=(await(await pdf.getPage(1)).getTextContent()).items.map(x=>x.str).join(' ');await pdf.destroy();return {text,source:s.note.source};});for(const phrase of ['Exact Results in Physics','Ada Lovelace','Research Seminar'])assert.ok(data.text.includes(phrase),data.text);assert.ok(data.source.includes('\\author{Ada Lovelace}'));await page.screenshot({path:path.join(output,'02-title-page.png')});});
 await check('Beamer-only block button wraps the exact Source selection and renders in Live',async()=>{await tabs().nth(1).click();await editFrame('Energy', 'Energy is conserved.');await id('source-editor').evaluate(el=>{el.focus();el.setSelectionRange(0,20);el.dispatchEvent(new Event('select',{bubbles:true}));});await editor().locator('[data-insert=block]').click();let source=await id('source-editor').inputValue();assert.ok(source.includes('\\begin{block}{}'));assert.ok(source.includes('Energy is conserved.'));source=source.replace('block}{}','block}{Conservation law}');await id('source-editor').fill(source);await id('live-tab').click();await ready();await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state));assert.equal(await id('compile-status').getAttribute('data-state'),'ready',await id('error-log').textContent());await id('live-editor').locator('.math-widget img').first().waitFor();await page.screenshot({path:path.join(output,'03-live-block.png')});});
 await check('More keeps advanced Beamer shortcuts available without covering the editor',async()=>{await id('source-tab').click();await id('source-editor').fill('A selected observation.');await id('source-editor').evaluate(el=>{el.focus();el.setSelectionRange(0,23);el.dispatchEvent(new Event('select',{bubbles:true}));});assert.equal(await editor().locator('[data-insert=alertblock]').isVisible(),false);await editor().locator('.latex-extra-tools summary').click();await editor().locator('[data-insert=alertblock]').click();let source=await id('source-editor').inputValue();assert.match(source,/\\begin\{alertblock\}\{\}/);assert.ok(source.includes('A selected observation.'));source=source.replace('alertblock}{}','alertblock}{Important}')+'\n\\begin{exampleblock}{Example}\nA worked example.\n\\end{exampleblock}';await id('source-editor').fill(source);await editor().locator('.latex-extra-tools summary').click();await id('live-tab').click();await ready();await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state));assert.equal(await id('compile-status').getAttribute('data-state'),'ready',await id('error-log').textContent());assert.ok(await id('live-editor').locator('.math-widget img').count()>=2);});
 await check('Typing begin block supplies its mandatory title and preserves hidden endings',async()=>{await id('source-tab').click();await id('source-editor').fill('');await id('source-editor').pressSequentially('\\begin{block}');const value=await id('source-editor').inputValue();assert.match(value,/\\begin\{block\}\{\}\n\s*\n\\end\{block\}/);const after=await page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();return {frames:s.parsed.frames.length,source:s.note.source};});assert.equal(after.frames,2);assert.ok(after.source.includes('\\end{document}'));await id('source-editor').pressSequentially('A result');await id('source-editor').fill('\\begin{block}{A result}\nGood morning!\n\\end{block}');await ready();});
 await check('Temporary incomplete edits do not damage later frames or prevent recovery',async()=>{await page.getByRole('button',{name:'Add a slide after this one',exact:true}).click();await editFrame('Last slide','KEEP THIS FINAL SLIDE.');await tabs().nth(1).click();await id('source-tab').click();for(const value of ['\\','Hello %','{unfinished','\\begin{block}{Open}\nUnfinished','$$unclosed','\\newcommand{\\a}{','\\verb|unfinished','\\begin{verbatim}\nexample']){await id('source-editor').fill(value);assert.equal(await tabs().count(),3);}await id('source-editor').fill('\\begin{block}{Recovered}\nGood morning!\n\\end{block}');await ready();const source=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().note.source);assert.ok(source.includes('KEEP THIS FINAL SLIDE.'));assert.equal(await page.locator('.beamer-frame-warning').isVisible(),false);});
 await check('Compiler error is visible, retains last PDF and leaves Compile enabled',async()=>{await id('source-editor').fill('\\AxiomaMissingCommand');await page.waitForFunction(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();return !!s.error&&!s.busy;},null,{timeout:120000});assert.ok(await page.locator('.beamer-compile-problem').isVisible());assert.ok((await page.locator('.beamer-compile-problem').textContent()).includes('Undefined control sequence'));assert.equal(await page.getByRole('button',{name:'Compile the entire Beamer presentation',exact:true}).isDisabled(),false);assert.equal(await page.getByRole('button',{name:'Download the current Beamer slides with highlights',exact:true}).isDisabled(),true);assert.ok(await page.locator('.beamer-pdf-page canvas').count());await page.screenshot({path:path.join(output,'04-recoverable-error.png')});await id('source-editor').fill('\\begin{block}{Recovery}\nThe corrected slide works.\n\\end{block}');await ready();assert.equal(await page.locator('.beamer-compile-problem').isVisible(),false);});
 await check('Legacy missing frame and document endings are repaired with an undo option',async()=>{await page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();s.mutate((source,beamer)=>({source:source.replaceAll('\\end{frame}','').replace('\\end{document}',''),beamer}));});await page.getByRole('button',{name:'Restore missing frame and document endings, preserving slide content',exact:true}).click();await ready();assert.equal(await tabs().count(),3);assert.ok(await page.locator('.beamer-frame-undo').isVisible());const source=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().note.source);assert.ok(source.includes('KEEP THIS FINAL SLIDE.'));assert.ok(source.includes('The corrected slide works.'));});
 await check('Frame drag ordering changes physical PDF page order, including title page',async()=>{await tabs().nth(2).dragTo(tabs().nth(1));await ready();const data=await page.evaluate(async()=>{const s=AxiomWorkspace.panes[0].controller.getSession(),pdf=await s.renderer.openPDF(s.result.pdf);const texts=[];for(let n=1;n<=pdf.numPages;n++)texts.push((await(await pdf.getPage(n)).getTextContent()).items.map(x=>x.str).join(' '));await pdf.destroy();return {titles:s.parsed.frames.map(f=>f.title),texts};});assert.ok(data.texts[0].includes('Exact Results in Physics'));assert.ok(data.texts[1].includes(data.titles[1]));assert.ok(data.texts[2].includes(data.titles[2]));return {titles:data.titles};});
 await check('Dark Beamer title and block slides are readable and appearance exports',async()=>{await page.locator('.beamer-slide-settings summary').click();await page.getByLabel('Beamer theme',{exact:true}).selectOption('Madrid');await page.getByLabel('Slide background',{exact:true}).fill('#222827');await page.getByLabel('Accent color',{exact:true}).fill('#a8dfc5');await page.getByLabel('Slide size',{exact:true}).selectOption('43');await page.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();await ready();const pix=await page.locator('.beamer-pdf-page canvas').evaluate(el=>[...el.getContext('2d').getImageData(2,2,1,1).data]);assert.ok(pix.slice(0,3).every(v=>v<60),JSON.stringify(pix));await page.screenshot({path:path.join(output,'05-dark-slides.png')});await page.getByRole('button',{name:'Download the current Beamer slides with highlights',exact:true}).click();await page.waitForTimeout(250);assert.ok(state.exports.at(-1).bytes>1000);const info=spawnSync('pdfinfo',[state.exports.at(-1).file],{encoding:'utf8'});assert.match(info.stdout,/Pages:\s+3/);assert.match(info.stdout,/362\.835.*272\.126/);});
 await check('Title details survive Source edits without adding duplicate title slides',async()=>{await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Edit the complete Beamer document and preamble',exact:true}).click();const source=page.getByRole('textbox',{name:'Complete Beamer source',exact:true});await source.fill((await source.inputValue()).replace('\\author{Ada Lovelace}','\\author{Emmy Noether}'));await page.getByRole('button',{name:'Save the complete Beamer source and rebuild slides',exact:true}).click();await page.getByRole('button',{name:'Edit title page details or add a title slide',exact:true}).click();assert.equal(await page.getByLabel('Author',{exact:true}).inputValue(),'Emmy Noether');await page.getByRole('button',{name:'Save title details and create the title slide if missing',exact:true}).click();await ready();assert.equal(await tabs().count(),3);});
 await check('Full-screen presentation, Escape and compact narrow layout work',async()=>{await page.getByRole('button',{name:'Present slides in full screen',exact:true}).click();await page.waitForFunction(()=>!!document.fullscreenElement||document.querySelector('.presentation-window'));await page.locator('.beamer-slide-stage').press('ArrowRight');await page.locator('.beamer-slide-stage').press('Escape');await page.waitForFunction(()=>!document.fullscreenElement&&!document.querySelector('.presentation-window'));await tabs().nth(1).click();await id('live-tab').click();await page.setViewportSize({width:900,height:760});await page.waitForFunction(()=>{const p=document.querySelector('.beamer-pdf-page')?.getBoundingClientRect(),s=document.querySelector('.beamer-slide-stage')?.getBoundingClientRect();return p&&s&&p.right<=s.right+1&&p.left>=s.left-1;});const sizes=await page.evaluate(()=>({editor:document.querySelector('.beamer-note-host [data-id=editor-scroll]').clientHeight,stage:document.querySelector('.beamer-slide-stage').clientHeight,bar:document.querySelector('.topbar').clientHeight}));assert.ok(sizes.editor>=200,JSON.stringify(sizes));assert.ok(sizes.stage>=200);await page.screenshot({path:path.join(output,'06-narrow-workspace.png')});await page.setViewportSize({width:1280,height:900});return sizes;});
 await check('Note mode has no Beamer shortcuts and restart preserves the deck',async()=>{await page.locator('#workspace-mode-notes').click();assert.equal(await page.locator('.workspace-pane[data-type=note] [data-insert=block]').count(),0);await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.AxiomWorkspace);assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');await page.locator('#workspace-mode-beamer').click();await ready();assert.equal(await tabs().count(),3);const source=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSession().note.source);assert.ok(source.includes('Emmy Noether'));});
 assert.deepEqual(errors,[]);assert.equal(requests.filter(x=>x.missing).length,0,JSON.stringify(requests));
}finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,consoleErrors,requests,servedHashes},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
