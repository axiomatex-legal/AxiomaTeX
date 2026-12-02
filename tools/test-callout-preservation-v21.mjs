import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Focused callout metadata regression checks against the full application.
 * Native attachment copying is an explicit memory fixture; PDFLaTeX is real. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v21-callout-preservation');fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
const source=String.raw`Ordinary prose and $x+1$.

\begin{theorem}
For $x>0$, the expression $x^2$ is positive.
\end{theorem}

\[a+b=c\]

The second copy follows.
\[a+b=c\]
`;
const vault={schemaVersion:1,notes:[{id:'callouts',title:'Editable callouts',source}],activeId:'callouts',settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor',type:'note',noteId:'callouts',mode:'live',size:1,zoom:1},{id:'peer',type:'note',noteId:'callouts',mode:'source',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),file=path.resolve(assets,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});const context=await browser.newContext({viewport:{width:1400,height:920}}),page=await context.newPage(),checks=[],errors=[],network=[];page.setDefaultTimeout(18000);
page.on('pageerror',error=>errors.push(error.stack));await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')route.continue();else{network.push(route.request().url());route.abort();}});
await context.addInitScript(vault=>{
 if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));
 const images=new Map();let serial=0;window.__metadataImages=images;
 window.Native={vaultInfo:()=>({id:'metadata-review',token:'metadata:1',name:'Metadata review',legacy:false,lastError:'Simulated read-only vault'}),readVault:()=>localStorage.getItem('axiom-vault-v1'),saveVault:raw=>{if(window.__rejectMetadataSave)return false;localStorage.setItem('axiom-vault-v1',raw);return true;},
 importAttachment:async({base64,name})=>{const path='attachments/restored-'+(++serial)+'-'+name;images.set(path,base64);return {ok:true,path};},readAttachments:async({paths})=>({ok:true,files:paths.map(path=>({path,base64:images.get(path)}))})};
},vault);
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const left=()=>page.locator('.workspace-pane').first(),dialog=()=>page.locator('.callout-dialog[open]');
async function waitTypeset(){await page.waitForFunction(()=>document.querySelector('.workspace-pane [data-id=compile-status]')?.dataset.state==='ready',null,{timeout:90000});}
async function openNew(){await page.evaluate(()=>{const p=AxiomWorkspace.panes[0],source=p.controller.getSource(),start=source.indexOf('\\begin{theorem}')+24;p.controller.revealSourceRange({start,end:start});});await left().locator('.callout-offer:not([hidden])').click();await dialog().waitFor();}
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
 await check('A metadata-only edit from a peer prevents stale Undo from erasing the new card',async()=>{
  const before=await page.evaluate(async()=>{
   const a=AxiomWorkspace.panes[0],b=AxiomWorkspace.panes[1];a.controller.setSource('Author prefix.\n\n'+a.controller.getSource());
   const note=AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts'),{makeCalloutMetadata}=await import('/callouts.mjs');
   const fragment=note.source.slice(note.source.indexOf('\\begin{theorem}'),note.source.indexOf('\\end{theorem}')+'\\end{theorem}'.length);
   note.callouts=[makeCalloutMetadata({start:note.source.indexOf(fragment),source:fragment},{id:'peer-card',title:'Peer annotation'})];AxiomWorkspace.store.save(b.state.id);
   return {source:note.source,callouts:structuredClone(note.callouts)};
  });
  await left().locator('[data-id=undo-button]').click();
 const after=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts');return {source:n.source,callouts:n.callouts};});assert.deepEqual(after,before);
 });
 await check('Failed note callout saves roll back both peers and keep the dialog draft for retry',async()=>{
  await left().getByRole('button',{name:'Edit Peer annotation callout'}).click();
  const originalCode=await dialog().locator('[data-source]').inputValue(),wantedCode=originalCode.replace('is positive','is strictly positive');
  await dialog().locator('[data-name]').fill('Retried note annotation');await dialog().locator('[data-source]').fill(wantedCode);
  const before=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts');window.__rejectMetadataSave=true;return {note:structuredClone(n),disk:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(n=>n.id==='callouts')};});
  await dialog().locator('.callout-save').click();await dialog().locator('.callout-dialog-error:not([hidden])').waitFor();
  const failed=await page.evaluate(()=>({note:AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts'),disk:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(n=>n.id==='callouts'),peers:AxiomWorkspace.panes.map(p=>p.controller.getSource())}));
  assert.deepEqual(failed.note,before.note);assert.deepEqual(failed.disk,before.disk);assert.deepEqual(failed.peers,[before.note.source,before.note.source]);
  assert.equal(await dialog().locator('[data-source]').inputValue(),wantedCode);assert.equal(await dialog().locator('[data-name]').inputValue(),'Retried note annotation');
  assert.match(await dialog().locator('.callout-dialog-error').textContent(),/read-only vault/);
  await page.evaluate(()=>{window.__rejectMetadataSave=false;});await dialog().locator('.callout-save').click();await page.waitForFunction(()=>!document.querySelector('.callout-dialog[open]'));
  const saved=await page.evaluate(()=>({note:AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts'),disk:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(n=>n.id==='callouts')}));
  assert.equal(saved.note.callouts[0].source,wantedCode);assert.equal(saved.note.callouts[0].title,'Retried note annotation');assert.deepEqual(saved.note,saved.disk);
 });
 await check('Backup import recognizes callout-only changes instead of silently skipping the record',async()=>{
  const before=await page.evaluate(async()=>{
   const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts'),copy=structuredClone(n),{toBase64}=await import('/vault-store.mjs');
   copy.callouts[0].title='Annotation from backup';const backup={schemaVersion:1,notes:[copy],activeId:copy.id,settings:{preamble:''}};
   const prior=AxiomWorkspace.store.current.notes.length;AxiomWorkspace.panes[0].controller.receiveImport({name:'metadata.json',base64:toBase64(new TextEncoder().encode(JSON.stringify(backup)))});return {prior,original:structuredClone(n)};
  });
  await page.waitForFunction(count=>AxiomWorkspace.store.current.notes.length===count,before.prior+1);
  const data=await page.evaluate(()=>({original:AxiomWorkspace.store.current.notes.find(n=>n.id==='callouts'),added:AxiomWorkspace.store.current.notes.at(-1)}));
  assert.deepEqual(data.original,before.original);assert.equal(data.added.callouts[0].title,'Annotation from backup');assert.notEqual(data.added.id,data.original.id);assert.equal(data.added.source,data.original.source);
 });
 await check('Full backup attachment restore preserves callouts before between and within filename edits',async()=>{
  const count=await page.evaluate(async()=>{
   const {makeCalloutMetadata}=await import('/callouts.mjs'),{toBase64}=await import('/vault-store.mjs');
   const theorem='\\begin{theorem}A preserved result.\\end{theorem}',proof='\\begin{proof}See \\includegraphics{attachments/a.png}.\\end{proof}';
   const source='\\includegraphics{attachments/a.png}\n'+theorem+'\n\\includegraphics{attachments/b.png}\n'+proof;
   const callouts=[theorem,proof].map((fragment,i)=>makeCalloutMetadata({source:fragment,start:source.indexOf(fragment)},{id:'restore-'+i,title:'Kept '+i}));
   const canvas=document.createElement('canvas');canvas.width=canvas.height=2;const ctx=canvas.getContext('2d');ctx.fillRect(0,0,2,2);const base64=canvas.toDataURL('image/png').split(',')[1];
   const backup={schemaVersion:1,notes:[{id:'images-callouts',title:'Restored image callouts',source,callouts}],settings:{preamble:''},attachments:['a.png','b.png'].map(name=>({path:'attachments/'+name,base64}))};
   const before=AxiomWorkspace.store.current.notes.length;AxiomWorkspace.panes[0].controller.receiveImport({name:'attachments.json',base64:toBase64(new TextEncoder().encode(JSON.stringify(backup)))});return before+1;
  });
  await page.waitForFunction(count=>AxiomWorkspace.store.current.notes.length===count,count);
  const note=await page.evaluate(()=>AxiomWorkspace.store.current.notes.find(n=>n.id==='images-callouts'));assert.equal(note.callouts.length,2);assert.deepEqual(note.callouts.map(c=>c.id),['restore-0','restore-1']);
  for(const card of note.callouts)assert.equal(note.source.slice(card.start,card.end),card.source);
  assert.doesNotMatch(note.source,/attachments\/[ab]\.png/);assert.match(note.callouts[1].source,/attachments\/restored-/);
 });
 await check('Failed Beamer callout saves restore the deck and frame then allow the same dialog to retry',async()=>{
  await page.evaluate(()=>AxiomWorkspace.switchMode('beamer'));await page.waitForFunction(()=>AxiomWorkspace.beamer.sessions.size>0);
  await page.evaluate(()=>{const session=[...AxiomWorkspace.beamer.sessions.values()][0];session.select(session.parsed.frames[1].id);const editor=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor');editor.controller.setSource('\\begin{theorem}\nA frame result $x^2>0$.\n\\end{theorem}');});
  await waitTypeset();await openNew();await dialog().locator('[data-name]').fill('Retried slide annotation');
  const wantedCode=(await dialog().locator('[data-source]').inputValue()).replace('A frame result','A corrected frame result');await dialog().locator('[data-source]').fill(wantedCode);
  const before=await page.evaluate(()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0],editor=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor');window.__rejectMetadataSave=true;return {note:structuredClone(s.note),frameId:s.selectedId,body:s.frame.body,editor:editor.controller.getSource(),disk:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(n=>n.id===s.noteId)};});
  await dialog().locator('.callout-save').click();await dialog().locator('.callout-dialog-error:not([hidden])').waitFor();
  const failed=await page.evaluate(()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0],editor=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor');return {note:s.note,frameId:s.selectedId,body:s.frame.body,editor:editor.controller.getSource(),disk:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(n=>n.id===s.noteId)};});
  assert.deepEqual(failed,before);assert.equal(await dialog().locator('[data-source]').inputValue(),wantedCode);assert.equal(await dialog().locator('[data-name]').inputValue(),'Retried slide annotation');
  await page.evaluate(()=>{window.__rejectMetadataSave=false;});await dialog().locator('.callout-save').click();await page.waitForFunction(()=>!document.querySelector('.callout-dialog[open]'));
  const saved=await page.evaluate(()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0];return {note:s.note,frameId:s.selectedId,body:s.frame.body,disk:JSON.parse(localStorage.getItem('axiom-vault-v1')).notes.find(n=>n.id===s.noteId)};});
  assert.equal(saved.frameId,before.frameId);assert.match(saved.body,/A corrected frame result/);assert.deepEqual(saved.note,saved.disk);
  const card=saved.note.frameCallouts[saved.frameId].callouts[0];assert.equal(card.source,wantedCode);assert.equal(card.title,'Retried slide annotation');assert.equal(saved.body.slice(card.start,card.end),card.source);
 });
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
