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
const output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v18-beamer-ui'));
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

const custom=String.raw`\newcommand{\E}{\left\langle}
\newcommand{\R}{\right\rangle}
\newcommand{\corr}[1]{\textcolor{red}{#1}}
\newcommand{\dd}{\mathrm{d}}
\newcommand{\eps}{\varepsilon}
\newtheorem{proposition}[theorem]{Proposition}`;
const rawTitle=String.raw`Expectation $\E x\R$ and \(\eps\)`;
const probe=String.raw`ProbeBody $\E x\R$ and $\eps\,\dd x$.
\begin{block}{Result}The integral is conserved.\end{block}
\begin{proposition}\corr{Every slide keeps its definitions.}\end{proposition}`;
const current=()=>page.evaluate(()=>{const s=AxiomWorkspace.panes[0].controller.getSession();return {source:s.note.source,frames:s.parsed.frames.map(f=>({id:f.id,title:f.titleSource,fontSize:f.fontSize})),selected:s.selectedId};});
const fonts=()=>page.evaluate(async()=>{const s=AxiomWorkspace.panes[0].controller.getSession(),pdf=await s.renderer.openPDF(s.result.pdf),out=[];for(let i=1;i<=pdf.numPages;i++){const items=(await(await pdf.getPage(i)).getTextContent()).items;out.push({text:items.map(x=>x.str).join(' '),height:items.find(x=>x.str.includes('ProbeBody'))?.height});}await pdf.destroy();return out;});
async function setFont(value,beforeApply=()=>{}){await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Change the font size of this slide only',exact:true}).click();await page.getByRole('combobox',{name:'Slide font size',exact:true}).selectOption(value);beforeApply();await page.getByRole('button',{name:'Apply font size to this slide only',exact:true}).click();}
try{
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.AxiomWorkspace);
 await check('New deck compiles; custom declarations can be entered inside the legacy settings block',async()=>{
  await page.locator('#workspace-mode-beamer').click();await ready();await page.getByRole('button',{name:'Edit the complete Beamer document and preamble',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Complete Beamer source',exact:true});await input.fill((await input.inputValue()).replace('% AXIOMATEX BEAMER SETTINGS END',custom+'\n% AXIOMATEX BEAMER SETTINGS END'));await page.getByRole('button',{name:'Save the complete Beamer source and rebuild slides',exact:true}).click();await ready();assert.ok((await current()).source.includes(custom));
 });
 await check('Title field accepts math and custom commands; Live and actual slides render',async()=>{
  await tabs().nth(1).click();await editFrame(rawTitle,probe);await page.getByRole('textbox',{name:'Slide title',exact:true}).press('Enter');await id('live-tab').click();await ready();
  await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state));assert.equal(await id('compile-status').getAttribute('data-state'),'ready',await id('error-log').textContent());await id('live-editor').locator('.math-widget img').first().waitFor();
  const c=await current();assert.equal(c.frames[1].title,rawTitle);const result=await fonts();assert.match(result[1].text,/Expectation/);assert.doesNotMatch(result[1].text,/left|right|varepsilon|\\E|\$/);await page.screenshot({path:path.join(output,'01-math-title.png')});
  await tabs().nth(0).click();await tabs().nth(1).click();assert.equal(await page.getByRole('textbox',{name:'Slide title',exact:true}).inputValue(),rawTitle);
 });
 await check('Appearance edits preserve macros and theorem declarations, including Live previews',async()=>{
  await page.locator('.beamer-slide-settings summary').click();await page.getByLabel('Beamer theme',{exact:true}).selectOption('Madrid');await page.getByLabel('Slide background',{exact:true}).fill('#faf8ef');await page.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();await ready();assert.ok((await current()).source.includes(custom));
  await id('source-tab').click();await id('source-editor').fill(probe+'\nA fresh preview uses $\\corr{\\eps}$.');await id('live-tab').click();await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state));assert.equal(await id('compile-status').getAttribute('data-state'),'ready',await id('error-log').textContent());await ready();
 });
 let originalFonts;
 await check('Individual font size changes one slide while its neighbor remains unchanged',async()=>{
  await page.getByRole('button',{name:'Add a slide after this one',exact:true}).click();await editFrame('Neighbor',probe);await id('live-tab').click();await ready();originalFonts=await fonts();await tabs().nth(1).click();await setFont('17');await ready();const c=await current(),f=await fonts();assert.equal(c.frames[1].fontSize,17);assert.equal(c.frames[2].fontSize,null);assert.ok(f[1].height>originalFonts[1].height*1.45);assert.ok(Math.abs(f[2].height-originalFonts[2].height)<.001);await page.screenshot({path:path.join(output,'02-slide-font-override.png')});
 });
 await check('Duplicate and drag keep the font override and math title attached',async()=>{
  await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Duplicate this slide after the original',exact:true}).click();assert.equal(await tabs().count(),4);let c=await current();const copy=c.selected;assert.equal(c.frames[2].fontSize,17);await tabs().nth(2).dragTo(tabs().nth(1));await ready();c=await current();assert.equal(c.frames[1].id,copy);assert.equal(c.frames[1].fontSize,17);assert.equal(c.frames[1].title,rawTitle);
 });
 await check('PDF and standalone TeX exports include math titles and individual typography',async()=>{
  await page.getByRole('button',{name:'Download the current Beamer slides with highlights',exact:true}).click();await page.waitForTimeout(100);const pdf=state.exports.at(-1);assert.equal(pdf.mime,'application/pdf');assert.match(spawnSync('pdfinfo',[pdf.file],{encoding:'utf8'}).stdout,/Pages:\s+4/);assert.match(spawnSync('pdftotext',[pdf.file,'-'],{encoding:'utf8'}).stdout,/Expectation/);
  await page.locator('.beamer-frame-actions summary').click();await page.getByRole('button',{name:'Download the complete Beamer source',exact:true}).click();await page.waitForTimeout(100);const tex=fs.readFileSync(state.exports.at(-1).file,'utf8');assert.ok(tex.includes(rawTitle));assert.ok(tex.includes('axiomfontsize=17'));assert.ok(tex.includes(custom));assert.match(tex,/define@key\{beamerframe\}\{axiomfontsize\}/);return{pdfBytes:pdf.bytes};
 });
 await check('Reset restores the presentation default; changing the deck size retains other overrides',async()=>{
  await setFont('');await ready();let c=await current();assert.equal(c.frames[1].fontSize,null);assert.equal(c.frames[2].fontSize,17);
  await page.locator('.beamer-slide-settings summary').click();await page.getByLabel('Base font size',{exact:true}).selectOption('14');await page.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();await ready();c=await current();assert.equal(c.frames[2].fontSize,17);assert.ok(c.source.includes(custom));
 });
 await check('Incomplete title math remains editable and cannot corrupt the deck',async()=>{
  const before=await current(),input=page.getByRole('textbox',{name:'Slide title',exact:true});await input.fill('Incomplete $x');await input.press('Enter');assert.equal(await input.inputValue(),'Incomplete $x');assert.equal((await current()).source,before.source);assert.equal(await input.getAttribute('aria-invalid'),'true');await tabs().nth(0).click();assert.equal((await current()).selected,before.selected);await input.fill(rawTitle);await input.press('Enter');await ready();assert.equal(await input.getAttribute('aria-invalid'),null);
 });
 await check('Failed font-setting save rolls back and can be retried without losing content',async()=>{
  const before=await current();await setFont('12',()=>{state.rejectSaves=true;});assert.equal((await current()).source,before.source);assert.equal(await page.getByRole('dialog',{name:'Font size for this slide',exact:true}).count(),1);state.rejectSaves=false;await page.getByRole('button',{name:'Apply font size to this slide only',exact:true}).click();await ready();assert.equal((await current()).frames[1].fontSize,12);
 });
 await check('Restart preserves the math title, declarations and per-slide sizes; Note Taking opens first',async()=>{
  const before=await current();await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!!window.AxiomWorkspace);assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');await page.locator('#workspace-mode-beamer').click();await ready();const after=await current();assert.deepEqual(after.frames,before.frames);assert.ok(after.source.includes(custom));await tabs().nth(1).click();assert.equal(await page.getByRole('textbox',{name:'Slide title',exact:true}).inputValue(),rawTitle);await page.setViewportSize({width:900,height:760});await page.waitForFunction(()=>document.querySelector('.beamer-note-host [data-id=compile-status]')?.dataset.state==='ready',null,{timeout:120000});await id('live-editor').locator('.math-widget img').first().waitFor();await page.screenshot({path:path.join(output,'03-narrow-workspace.png')});
 });
 assert.deepEqual(errors,[]);assert.equal(requests.filter(x=>x.missing).length,0,JSON.stringify(requests));
}finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,consoleErrors,requests,servedHashes},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
