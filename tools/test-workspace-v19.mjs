import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Focused v1.9 complete workspace application checks in Chromium with the actual offline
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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v19-workspace-ui'));
const executable=chromiumExecutable(chromium);
fs.mkdirSync(output,{recursive:true});
const rawVault=(notes)=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor-main',type:'note',noteId:notes[0].id,mode:'source',size:1,zoom:1},{id:'pdf-main',type:'note',noteId:notes[0].id,mode:'pdf',size:1,zoom:1}]}}});
const note=(id,title,source)=>({id,title,source,updatedAt:'2026-09-08T00:00:00Z'});
const firstSource=String.raw`First repeat belongs here.

Second repeat belongs here. A footnote will follow.

\begin{equation*}
  E=mc^2
\end{equation*}`;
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

const left=()=>page.locator('.workspace-pane').first(),right=()=>page.locator('.workspace-pane').nth(1);
const lid=id=>left().locator('[data-id="'+id+'"]'),rid=id=>right().locator('[data-id="'+id+'"]');
async function check(name,fn){if(process.env.AXIOM_TEST_ONLY&&!name.includes(process.env.AXIOM_TEST_ONLY))return;try{const start=Date.now(),details=await fn();checks.push({name,ok:true,ms:Date.now()-start,...details});console.log('PASS '+name);}catch(error){checks.push({name,ok:false,error:error.stack});await page.screenshot({path:path.join(output,'FAIL-'+name.replace(/\W+/g,'-')+'.png'),fullPage:true});throw error;}}
async function readyNote(needle='Second repeat'){
 await page.waitForFunction(()=>{const p=AxiomWorkspace.panes[1];return p?.controller.getPDF()&&p.body.querySelector('[data-id="compile-status"]').dataset.state==='ready'&&p.body.querySelector('.textLayer span');},null,{timeout:120000});
 await page.waitForFunction(text=>AxiomWorkspace.panes[1].body.querySelector('[data-id="pdf-preview"]').textContent.includes(text),needle,{timeout:60000});
}
async function selectSource(text,last=false){return lid('source-editor').evaluate((el,{text,last})=>{const at=last?el.value.lastIndexOf(text):el.value.indexOf(text);if(at<0)throw Error('Source text missing: '+text);el.focus();el.setSelectionRange(at,at+text.length);el.dispatchEvent(new Event('mouseup',{bubbles:true}));return {start:at,end:at+text.length};},{text,last});}
async function more(id){await left().locator('.shortcut-more').click();await left().locator('.shortcut-menu:popover-open [data-shortcut-id="'+id+'"]').click();}
async function readyBeamer(){await page.waitForFunction(()=>{const p=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides');return p?.controller.isReady()||p?.controller.getSession().error;},null,{timeout:120000});const error=await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession().error);assert.equal(error||'','',error);}
async function selectPDFWord(word,last=false){return right().locator('.textLayer').first().evaluate((layer,{word,last})=>{const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT),hits=[];let n;while(n=walker.nextNode()){for(let i=n.textContent.indexOf(word);i>=0;i=n.textContent.indexOf(word,i+word.length))hits.push({n,i});}const h=last?hits.at(-1):hits[0];if(!h)throw Error('PDF word missing: '+word);const range=document.createRange();range.setStart(h.n,h.i);range.setEnd(h.n,h.i+word.length);const selection=document.getSelection();selection.removeAllRanges();selection.addRange(range);layer.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));return selection.toString();},{word,last});}
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);
 await check('default Note Taking mode and compact PDF controls',async()=>{
  assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');await readyNote();
  assert.equal(await rid('pdf-paper').isVisible().catch(()=>false),false);
  const state=await right().locator('.pdf-page-settings').evaluate(el=>({open:el.open,height:el.closest('form').getBoundingClientRect().height}));assert.equal(state.open,false);assert.ok(state.height<95,JSON.stringify(state));
  assert.equal(await page.locator('.pane-sync-controls:visible button').count(),2);
  await page.screenshot({path:path.join(output,'note-compact.png'),fullPage:true});return state;
 });
 let selected;
 await check('real divider arrow maps the second repeated word to PDF',async()=>{
  selected=await selectSource('repeat',true);await page.getByRole('button',{name:'Locate selected source in the adjacent PDF',exact:true}).click();
  await right().locator('.pdf-sync-overlay polygon').first().waitFor();
  assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].pdfHighlights?.length||0),0);
  await page.screenshot({path:path.join(output,'note-forward.png'),fullPage:true});
 });
 await check('reverse divider arrow preserves Source mode and exact occurrence',async()=>{
  await selectPDFWord('repeat',true);await page.getByRole('button',{name:'Locate selected PDF text in the adjacent editor',exact:true}).click();
  const range=await lid('source-editor').evaluate(el=>({start:el.selectionStart,end:el.selectionEnd}));assert.deepEqual(range,selected);
  assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getMode()),'source');
  assert.match(await lid('editor-position').textContent(),/Ln 3/);
 });
 await check('Live selection also locates in PDF and unmatched panes hide arrows',async()=>{
  await lid('live-tab').click();await page.evaluate(range=>{const p=AxiomWorkspace.panes[0];p.controller.showSourceSelection({...range,documentId:p.controller.getNoteId(),source:p.controller.getSource()});},selected);
  await page.getByRole('button',{name:'Locate selected source in the adjacent PDF',exact:true}).click();await right().locator('.pdf-sync-overlay polygon').first().waitFor();
  await right().locator('.pane-note-select').selectOption('note-second');assert.equal(await page.locator('.pane-sync-controls:visible').count(),0);
  await right().locator('.pane-note-select').selectOption('note-main');await readyNote();assert.equal(await page.locator('.pane-sync-controls:visible').count(),1);
  await lid('source-tab').click();
 });
 await check('equation-star shortcut wraps selected text with no placeholder',async()=>{
  await lid('source-editor').fill(firstSource+'\n\na+b');await selectSource('a+b');await more('equation-star');
  assert.match((await lid('source-editor').inputValue()).trimEnd(),/\\begin\{equation\*\}\s+a\+b\s+\\end\{equation\*\}$/);
  const source=await lid('source-editor').inputValue();assert.ok(!source.includes('placeholder'));
 });
 await check('custom shortcut is saved across real note and Beamer panes',async()=>{
  await left().locator('.shortcut-more').click();await left().locator('.shortcut-menu:popover-open').getByRole('button',{name:'Customize shortcuts…',exact:true}).click();
  const dialog=left().locator('.shortcut-manager-dialog');await dialog.locator('[data-shortcut-add]').click();await dialog.locator('[data-shortcut-label]').fill('QuoteFavorite');await dialog.locator('[data-shortcut-kind]').selectOption('environment');await dialog.locator('[data-shortcut-environment]').fill('quote');await dialog.locator('[data-shortcut-placement]').selectOption('primary');await dialog.getByRole('button',{name:'Save shortcuts',exact:true}).click();
  await selectSource('First');await left().locator('.shortcut-primary').getByRole('button',{name:'QuoteFavorite',exact:true}).click();assert.match(await lid('source-editor').inputValue(),/\\begin\{quote\}\s+First\s+\\end\{quote\}/);
  assert.ok(JSON.parse(state.vaults.personal.raw).settings.latexShortcuts.items.some(s=>s.label==='QuoteFavorite'));
 });
 await check('command and shared-theorem builders preserve source and compile',async()=>{
  await left().locator('.commands-panel > summary').click();await left().getByRole('button',{name:'+ Command',exact:true}).click();
  let dialog=left().getByRole('dialog',{name:'Add command',exact:true});await dialog.getByRole('textbox',{name:'Command name',exact:true}).fill('eps');await dialog.getByRole('textbox',{name:'Replacement LaTeX',exact:true}).fill(String.raw`\varepsilon`);await dialog.getByRole('button',{name:'Save definition',exact:true}).click();
  await left().getByRole('button',{name:'+ Theorem',exact:true}).click();dialog=left().getByRole('dialog',{name:'Add theorem',exact:true});await dialog.getByRole('textbox',{name:'Environment name',exact:true}).fill('observation');await dialog.getByRole('textbox',{name:'Printed heading',exact:true}).fill('Observation');await dialog.getByRole('textbox',{name:'Share counter (optional)',exact:true}).fill('theorem');await dialog.getByRole('button',{name:'Save definition',exact:true}).click();
  const preamble=await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].preamble);assert.match(preamble,/\\newcommand\{\\eps\}/);assert.match(preamble,/\\newtheorem\{observation\}\[theorem\]/);
  await left().locator('.commands-panel > summary').click();await lid('source-editor').fill(firstSource+String.raw`\n\n\begin{observation}BuilderProbe $\eps>0$.\end{observation}`.replaceAll('\\n','\n'));
  await readyNote('BuilderProbe');assert.equal(await rid('compile-error').isVisible(),false);
 });
 await check('footnote helper keeps selected prose and appears in exported PDF',async()=>{
  await selectSource('follow');await more('footnote');const dialog=left().locator('.shortcut-footnote-dialog');await dialog.locator('[data-footnote-text]').fill('FootnoteProbe with $x^2$.');await dialog.getByRole('button',{name:'Insert footnote',exact:true}).click();
  assert.match(await lid('source-editor').inputValue(),/follow\\footnote\{FootnoteProbe with \$x\^2\$\.\}/);await readyNote('FootnoteProbe');
 });
 await check('customizable author and watermark propagate across panes and export',async()=>{
  await lid('document-details').click();const dialog=left().locator('.document-identity-dialog');await dialog.locator('[data-field="author.enabled"]').check();await dialog.locator('[data-field="author.names"]').fill('AuthorProbe');await dialog.locator('[data-field="watermark.enabled"]').check();await dialog.locator('[data-field="watermark.text"]').fill('WatermarkProbe');await dialog.getByRole('button',{name:'Apply to note',exact:true}).click();
  await readyNote('AuthorProbe');await readyNote('WatermarkProbe');const n=state.exports.length;await rid('pdf-export-button').click();await page.waitForFunction(()=>true);assert.equal(state.exports.length,n+1);const outputPDF=state.exports.at(-1).file;const result=spawnSync('pdftotext',['-raw',outputPDF,'-'],{encoding:'utf8'});assert.equal(result.status,0);assert.match(result.stdout,/AuthorProbe/);assert.match(result.stdout,/FootnoteProbe/);assert.match(result.stdout.replace(/\s+/g,''),/WatermarkProbe/);return {pdf:outputPDF};
 });
 await check('compiler error selects the actual visible source line',async()=>{
  await lid('source-editor').fill('First line.\n\n'+String.raw`\UndefinedProbe`+'\n');await page.waitForFunction(()=>AxiomWorkspace.panes[0].body.querySelector('[data-id="error-go-line"]')?.hidden===false,null,{timeout:120000});
  assert.equal(await lid('error-go-line').textContent(),'Go to line 3');await lid('error-go-line').click();assert.match(await lid('editor-position').textContent(),/Ln 3/);
  await lid('source-editor').fill(firstSource);await readyNote();
 });
 await check('Beamer inherits compact controls and actual forward and inverse sync',async()=>{
  await page.evaluate(()=>AxiomWorkspace.switchMode('beamer'));await readyBeamer();await lid('source-tab').click();if(!process.env.AXIOM_TEST_ONLY)assert.equal(await left().locator('.shortcut-primary').getByRole('button',{name:'QuoteFavorite',exact:true}).count(),1);await lid('source-editor').fill('SlideProbe repeats.\n\nSecond repeat has $E=mc^2$.');await readyBeamer();
  await page.waitForFunction(()=>document.querySelector('.beamer-pdf-page')?.textContent.includes('SlideProbe'),null,{timeout:60000});
  assert.equal(await page.locator('.pane-sync-controls:visible button').count(),2);selected=await selectSource('repeat',true);await page.getByRole('button',{name:'Locate selected source in the adjacent PDF',exact:true}).click();await right().locator('.pdf-sync-overlay polygon').first().waitFor();
  await selectPDFWord('repeat',true);await page.getByRole('button',{name:'Locate selected PDF text in the adjacent editor',exact:true}).click();const actual=await lid('source-editor').evaluate(el=>({start:el.selectionStart,end:el.selectionEnd}));assert.deepEqual(actual,selected);assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getMode()),'source');
  await page.screenshot({path:path.join(output,'beamer-sync.png'),fullPage:true});
 });
 await check('Beamer structural error jumps to the exact frame line',async()=>{
  await lid('source-editor').fill('First line.\n\n$unfinished');
  await page.waitForFunction(()=>AxiomWorkspace.panes[1].controller.getSession().errorLocation?.frameLine===3,null,{timeout:120000});
  await right().getByRole('button',{name:/Edit slide \d+ at line 3/}).click();
  assert.match(await lid('editor-position').textContent(),/Ln 3/);
  const selected=await lid('source-editor').evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd));assert.equal(selected,'$unfinished');
  await lid('source-editor').fill('SlideProbe repeats.\n\nSecond repeat has $E=mc^2$.');await readyBeamer();
 });
 await check('Beamer watermark reaches exported slide PDF',async()=>{
  await right().locator('.beamer-slide-settings > summary').click();await right().getByRole('button',{name:'Set a watermark on the presentation PDF',exact:true}).click();const dialog=right().locator('.document-identity-dialog');await dialog.locator('[data-field="watermark.enabled"]').check();await dialog.locator('[data-field="watermark.text"]').fill('SlideWatermarkProbe');await dialog.getByRole('button',{name:'Apply to presentation',exact:true}).click();await readyBeamer();
  await page.waitForFunction(()=>document.querySelector('.beamer-pdf-page')?.textContent.includes('SlideWatermarkProbe'),null,{timeout:60000});
  await right().getByRole('button',{name:'Download the current Beamer slides with highlights',exact:true}).click();await page.waitForTimeout(100);const result=spawnSync('pdftotext',['-raw',state.exports.at(-1).file,'-'],{encoding:'utf8'});assert.equal(result.status,0);assert.match(result.stdout.replace(/\s+/g,''),/SlideWatermarkProbe/);assert.match(result.stdout,/SlideProbe/);
 });
 await check('restart keeps author and shortcuts settings but opens Notes',async()=>{
  await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');const v=JSON.parse(state.vaults.personal.raw);assert.equal(v.notes.find(n=>n.id==='note-main').documentIdentity.author.names,'AuthorProbe');assert.ok(v.settings.latexShortcuts.items.some(s=>s.label==='QuoteFavorite'));
  await readyNote();await page.setViewportSize({width:1000,height:800});await page.waitForFunction(()=>{const b=AxiomWorkspace.panes[1].body;return b.querySelector('.pdf-page')?.getBoundingClientRect().width<b.querySelector('[data-id="editor-scroll"]').clientWidth;},null,{timeout:30000});await page.screenshot({path:path.join(output,'note-narrow.png'),fullPage:true});
  const layout=await page.evaluate(()=>AxiomWorkspace.panes.map(p=>{const scroll=p.body.querySelector('[data-id="editor-scroll"]');return {height:scroll?.clientHeight,width:scroll?.clientWidth};}));assert.ok(layout.every(v=>v.height>300),JSON.stringify(layout));
 });
 assert.deepEqual(errors,[]);assert.equal(requests.filter(r=>r.blockedExternal).length,0);
}finally{
 await fsp.writeFile(path.join(output,'report.json'),JSON.stringify({checks,errors,consoleErrors,requests,exports:state.exports,servedHashes},null,2));
 await context.close();await browser.close();server.close();
}
