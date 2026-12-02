import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full application callout integration with real bundled PDFLaTeX. Native OS
 * dialogs are not involved; vault persistence uses Chromium localStorage. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v21-callouts-app');fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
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
await context.addInitScript(vault=>{if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));},vault);
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const left=()=>page.locator('.workspace-pane').first(),dialog=()=>page.locator('.callout-dialog[open]');
async function waitTypeset(){await page.waitForFunction(()=>document.querySelector('.workspace-pane [data-id=compile-status]')?.dataset.state==='ready',{timeout:90000});}
async function openNew(){await page.evaluate(()=>{const p=AxiomWorkspace.panes[0],source=p.controller.getSource(),start=source.indexOf('\\begin{theorem}')+24;p.controller.revealSourceRange({start,end:start});});await left().locator('.callout-offer:not([hidden])').click();await dialog().waitFor();}
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
 await check('New callouts require an explicit choice and preserve exact source',async()=>{
  assert.equal(await left().locator('.axioma-callout').count(),0);await openNew();assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts?.length||0),0);await dialog().locator('[data-name]').fill('Positivity');await dialog().locator('.callout-save').click();await page.waitForFunction(()=>document.querySelector('.axioma-callout'));
  assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource()),source);assert.equal(await left().locator('.callout-icon').count(),0);assert.equal(await left().locator('.callout-title').textContent(),'Positivity');assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts.length),1);
 });
 await check('A saved callout source remains editable and shared with the duplicate pane',async()=>{
  await left().getByRole('button',{name:'Edit Positivity callout'}).click();const code=dialog().locator('[data-source]');await code.fill((await code.inputValue()).replace('is positive','is strictly positive'));await dialog().locator('.callout-save').click();await waitTypeset();
  assert.match(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getSource()),/strictly positive/);const card=await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts[0]);assert.match(card.source,/strictly positive/);assert.equal(card.source,await left().locator('.axioma-callout').getAttribute('data-tex'));
 });
 await check('Undo and redo restore both source and callout metadata',async()=>{
  await left().locator('[data-id=undo-button]').click();await waitTypeset();assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].source),source);assert.equal(await left().locator('.axioma-callout').count(),1);
  await left().locator('[data-id=redo-button]').click();await waitTypeset();assert.match(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts[0].source),/strictly positive/);
 });
 await check('Source edits before a callout keep its range and exact bytes aligned',async()=>{
  await page.evaluate(()=>{const p=AxiomWorkspace.panes[1];p.controller.setSource('Added paragraph.\n\n'+p.controller.getSource());});await waitTypeset();const data=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes[0],c=n.callouts[0];return {exact:n.source.slice(c.start,c.end)===c.source,start:c.start};});assert.equal(data.exact,true);assert.equal(await left().locator('.axioma-callout').count(),1);
 });
 await check('Only the saved local environment suppresses math hover',async()=>{
  const positions=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes[0];return {local:n.source.indexOf('$x>0$')+3,ordinary:n.source.indexOf('$x+1$')+3};});
  const editor=page.locator('.workspace-pane').nth(1).locator('[data-id=source-editor]');await editor.focus();await editor.evaluate((el,at)=>{el.setSelectionRange(at,at);el.dispatchEvent(new Event('select'));},positions.local);await page.waitForTimeout(450);assert.equal(await page.locator('.equation-edit-preview:not([hidden])').count(),0);
  await editor.evaluate((el,at)=>{el.setSelectionRange(at,at);el.dispatchEvent(new Event('select'));},positions.ordinary);await page.waitForFunction(()=>!!document.querySelector('.equation-edit-preview:not([hidden]) img[src]'));assert.equal(await page.locator('.equation-edit-preview:not([hidden])').count(),1);
 });
 await check('Callouts survive reload and follow theme colors without changing glyph size',async()=>{
  await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();assert.equal(await left().locator('.axioma-callout').count(),1);
  const before=await left().locator('.axioma-callout').evaluate(el=>({background:getComputedStyle(el).backgroundColor,font:getComputedStyle(el).fontSize}));
  await page.evaluate(async()=>{const {APPEARANCE_PRESETS,applyAppearance}=await import('/appearance.mjs');const look=structuredClone(APPEARANCE_PRESETS.dark2);AxiomWorkspace.store.current.settings.appearance=look;applyAppearance(look);AxiomWorkspace.store.save('theme-test');});await waitTypeset();
  const after=await left().locator('.axioma-callout').evaluate(el=>({background:getComputedStyle(el).backgroundColor,font:getComputedStyle(el).fontSize}));assert.notEqual(before.background,after.background);assert.equal(before.font,after.font);await page.screenshot({path:path.join(output,'callout-dark.png')});
 });
 await check('Long callout prose reflows inside its padding without shrinking glyphs',async()=>{
  await left().getByRole('button',{name:'Edit Positivity callout'}).click();
  const code=String.raw`\begin{theorem}
`+'A complete theorem remains readable at the ordinary prose size. '.repeat(14)+String.raw`
\end{theorem}`;
  await dialog().locator('[data-source]').fill(code);await dialog().locator('.callout-save').click();await waitTypeset();
  const geometry=await left().locator('.axioma-callout').evaluate(el=>{const body=el.querySelector('.callout-body'),img=body.querySelector('img'),style=getComputedStyle(body);return {width:body.clientWidth,scroll:body.scrollWidth,image:img.getBoundingClientRect().width,padding:parseFloat(style.paddingLeft)+parseFloat(style.paddingRight),font:parseFloat(getComputedStyle(el).fontSize),imageEm:parseFloat(img.style.width)};});
  assert.ok(geometry.scroll<=geometry.width+1,JSON.stringify(geometry));assert.ok(geometry.image<=geometry.width-geometry.padding+1,JSON.stringify(geometry));assert.ok(Math.abs(geometry.image/geometry.imageEm-geometry.font)<.1,JSON.stringify(geometry));
  await page.screenshot({path:path.join(output,'callout-long-prose.png')});
 });
 await check('Removing a callout leaves its LaTeX untouched',async()=>{
  const before=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource());await left().getByRole('button',{name:'Edit Positivity callout'}).click();await dialog().locator('.callout-remove').click();assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource()),before);assert.equal(await left().locator('.axioma-callout').count(),0);
 });
 await check('Beamer callouts persist across frames and duplicate with a slide',async()=>{
  await page.evaluate(()=>AxiomWorkspace.switchMode('beamer'));await page.waitForFunction(()=>AxiomWorkspace.beamer.sessions.size>0);await page.evaluate(()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0];s.select(s.parsed.frames[1].id);});await waitTypeset();
  await page.evaluate(()=>{const p=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-editor'),text=p.controller.getSource(),at=text.indexOf('E=mc')+2;p.controller.revealSourceRange({start:at,end:at});});await left().locator('.callout-offer:not([hidden])').click();await dialog().locator('[data-name]').fill('Energy');await dialog().locator('.callout-save').click();await page.waitForFunction(()=>document.querySelector('.axioma-callout'));
  await page.evaluate(async()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0],{duplicateBeamerFrame}=await import('/beamer-model.mjs');s.mutate((source,metadata)=>duplicateBeamerFrame(source,metadata,s.selectedId));});await waitTypeset();assert.equal(await left().locator('.callout-title').textContent(),'Energy');assert.equal(await page.evaluate(()=>Object.keys([...AxiomWorkspace.beamer.sessions.values()][0].note.frameCallouts).length),2);
  await page.screenshot({path:path.join(output,'callout-beamer.png')});
 });
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
