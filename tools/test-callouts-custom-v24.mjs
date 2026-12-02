import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full application callout integration with real bundled PDFLaTeX. Native OS
 * dialogs are not involved; vault persistence uses Chromium localStorage. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v24-callouts-app'));fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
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
 await check('A callout collapses to its header without rebuilding peer editors or the PDF',async()=>{
  await page.evaluate(()=>{const p=AxiomWorkspace.panes[0],peer=document.querySelectorAll('[data-id=source-editor]')[1];peer.setSelectionRange(8,25);window.foldReferences={card:document.querySelector('.axioma-callout'),pdf:p.controller.getPDF(),peer,selection:[peer.selectionStart,peer.selectionEnd],source:p.controller.getSource()};});
  await left().getByRole('button',{name:'Collapse Positivity callout',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.axioma-callout .callout-content')?.hidden);
  await page.waitForTimeout(900);
  const result=await page.evaluate(()=>{const p=AxiomWorkspace.panes[0],c=document.querySelector('.axioma-callout');return {collapsed:AxiomWorkspace.store.current.notes[0].callouts[0].collapsed,source:p.controller.getSource()===foldReferences.source,sameCard:c===foldReferences.card,samePDF:p.controller.getPDF()===foldReferences.pdf,samePeer:document.querySelectorAll('[data-id=source-editor]')[1]===foldReferences.peer,selection:[foldReferences.peer.selectionStart,foldReferences.peer.selectionEnd],before:foldReferences.selection,height:c.getBoundingClientRect().height,header:c.querySelector('.callout-header').getBoundingClientRect().height,expanded:c.querySelector('.callout-toggle').getAttribute('aria-expanded')};});
  assert.equal(result.collapsed,true);assert.equal(result.source,true);assert.equal(result.sameCard,true);assert.equal(result.samePDF,true);assert.equal(result.samePeer,true);assert.deepEqual(result.selection,result.before);assert.ok(result.height<=result.header+3);assert.equal(result.expanded,'false');
  await page.screenshot({path:path.join(output,'callout-collapsed.png')});
 });
 await check('Collapse is saved on reload; Enter/Space and Tab operate the header controls',async()=>{
  await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
  assert.equal(await left().locator('.callout-content').evaluate(el=>el.hidden),true);
  const toggle=left().getByRole('button',{name:'Expand Positivity callout',exact:true});await toggle.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('.callout-toggle')?.getAttribute('aria-expanded')==='true');
  await page.keyboard.press('Tab');assert.equal(await left().locator('.callout-edit').evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Shift+Tab');await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('.callout-content')?.hidden);
  await left().getByRole('button',{name:'Expand Positivity callout',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.callout-toggle')?.getAttribute('aria-expanded')==='true');
 });
 await check('Colors, bundled fonts and size typeset actual card content while PDF geometry stays unchanged',async()=>{
  await page.evaluate(()=>{window.styleBefore={source:AxiomWorkspace.panes[0].controller.getSource(),pdf:AxiomWorkspace.panes[0].controller.getPDF().slice()};});
  await left().getByRole('button',{name:'Edit Positivity callout'}).click();
  await dialog().locator('.callout-appearance-settings summary').click();
  assert.equal(await dialog().getByLabel('Collapsed',{exact:true}).isChecked(),false);
  await dialog().getByLabel('Label / number (optional)',{exact:true}).fill('Theorem 2.3');
  await dialog().getByLabel('Use theme background',{exact:true}).uncheck();await dialog().getByLabel('Background color hex code',{exact:true}).fill('#fff4de');
  await dialog().getByLabel('Use theme accent',{exact:true}).uncheck();await dialog().getByLabel('Accent color hex code',{exact:true}).fill('#a25e21');
  await dialog().getByLabel('Automatic text color',{exact:true}).uncheck();await dialog().getByLabel('Text color hex code',{exact:true}).fill('#2c4f74');
  await dialog().getByLabel('Content font',{exact:true}).selectOption('tgpagella');await dialog().getByLabel('Content size (px)',{exact:true}).fill('26');
  await dialog().getByLabel('Line spacing',{exact:true}).fill('1.8');await dialog().getByLabel('Card padding',{exact:true}).selectOption('compact');await dialog().getByLabel('Subtle shadow',{exact:true}).uncheck();
  await page.screenshot({path:path.join(output,'callout-appearance-editor.png')});
  await dialog().locator('.callout-save').click();await waitTypeset();await page.waitForFunction(()=>document.querySelector('.axioma-callout .math-widget img'));
  const state=await left().locator('.axioma-callout').evaluate(async el=>{
    const img=el.querySelector('.math-widget img');await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let blue=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>200&&Math.abs(d[i]-44)<5&&Math.abs(d[i+1]-79)<5&&Math.abs(d[i+2]-116)<5)blue++;
    const body=el.querySelector('.callout-body');return {font:getComputedStyle(el).fontFamily,size:getComputedStyle(el).fontSize,color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor,shadow:getComputedStyle(el).boxShadow,label:el.querySelector('.callout-label').textContent,bluePixels:blue,overflow:body.scrollWidth-body.clientWidth};});
  assert.match(state.font,/TGPagella/);assert.equal(state.size,'26px');assert.equal(state.color,'rgb(44, 79, 116)');assert.equal(state.background,'rgb(255, 244, 222)');assert.equal(state.shadow,'none');assert.equal(state.label,'Theorem 2.3');assert.ok(state.bluePixels>100);assert.ok(state.overflow<=1,JSON.stringify(state));
  assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource()===styleBefore.source),true);
  assert.equal(await page.evaluate(async()=>{const {Typesetter}=await import('/typesetter.mjs');const renderer=new Typesetter();try{return await renderer.sameTextGeometry(styleBefore.pdf,AxiomWorkspace.panes[0].controller.getPDF());}finally{renderer.destroy();}}),true);
  await page.screenshot({path:path.join(output,'callout-styled-live.png')});
 });
 await check('Automatic contrast, literal labels and compact appearance controls survive a narrow dialog',async()=>{
  await left().getByRole('button',{name:'Edit Positivity callout'}).click();await dialog().locator('.callout-appearance-settings summary').click();
  await dialog().getByLabel('Automatic text color',{exact:true}).check();await dialog().getByLabel('Background color hex code',{exact:true}).fill('#101820');
  assert.equal(await dialog().locator('.callout-style-sample').evaluate(el=>getComputedStyle(el).color),'rgb(255, 255, 255)');
  await page.setViewportSize({width:480,height:720});await dialog().locator('.callout-style-sample').scrollIntoViewIfNeeded();
  assert.equal(await dialog().evaluate(el=>el.scrollWidth>el.clientWidth+1),false);await page.screenshot({path:path.join(output,'callout-appearance-narrow.png')});
  await dialog().getByRole('button',{name:'Cancel',exact:true}).click();await page.setViewportSize({width:1400,height:920});
  assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts[0].appearance.background),'#fff4de');
 });
 await check('A failed fold save rolls back metadata and leaves the current card expanded',async()=>{
  await page.evaluate(()=>{const store=AxiomWorkspace.store;window.originalVaultSave=store.save;store.save=()=>{store.error='Injected storage failure';return false;};});
  await left().getByRole('button',{name:'Collapse Positivity · Theorem 2.3 callout',exact:true}).click();
  await page.waitForTimeout(250);
  assert.equal(await left().locator('.callout-toggle').getAttribute('aria-expanded'),'true');assert.equal(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts[0].collapsed===true),false);
  await page.evaluate(()=>{AxiomWorkspace.store.save=originalVaultSave;AxiomWorkspace.store.error='';});
 });
 await check('Folding synchronizes duplicate Live panes without disturbing the other selection',async()=>{
  await page.evaluate(()=>AxiomWorkspace.panes[1].controller.setMode('live'));
  await page.waitForFunction(()=>document.querySelectorAll('.workspace-pane [data-id=compile-status]')[1]?.dataset.state==='ready');
  await page.evaluate(()=>{const peer=AxiomWorkspace.panes[1].controller;peer.revealSourceRange({start:0,end:5});const el=document.querySelectorAll('.workspace-pane')[1];window.peerFold={card:el.querySelector('.axioma-callout'),selection:peer.getSourceSelection(),pdf:peer.getPDF()};});
  await left().getByRole('button',{name:'Collapse Positivity · Theorem 2.3 callout',exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.axioma-callout .callout-content')].every(el=>el.hidden));
  const result=await page.evaluate(()=>{const peer=AxiomWorkspace.panes[1].controller;return {sameCard:document.querySelectorAll('.workspace-pane')[1].querySelector('.axioma-callout')===peerFold.card,selection:peer.getSourceSelection(),before:peerFold.selection,samePDF:peer.getPDF()===peerFold.pdf};});
  assert.equal(result.sameCard,true);assert.equal(result.samePDF,true);assert.deepEqual(result.selection,result.before);
  await left().getByRole('button',{name:'Expand Positivity · Theorem 2.3 callout',exact:true}).click();
  await page.evaluate(()=>AxiomWorkspace.panes[1].controller.setMode('source'));
 });
 await check('Custom styles and labels travel in backups and survive a fresh application load',async()=>{
  const before=await page.evaluate(async()=>{const backup=await AxiomWorkspace.store.backup();return {source:backup.notes[0].source,card:backup.notes[0].callouts[0]};});
  assert.equal(before.card.appearance.fontFamily,'tgpagella');assert.equal(before.card.appearance.fontSize,26);assert.equal(before.card.label,'Theorem 2.3');
  await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
  const after=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes[0];window.styleBefore={source:n.source};return {source:n.source,card:n.callouts[0]};});assert.deepEqual(after,before);
  await left().locator('.math-widget img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
  const outside=await left().locator('.inline-math').first().evaluate(async el=>{const img=el.querySelector('img');await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let pixels=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>200&&d[i]>180&&d[i+1]>150&&d[i+2]>120)pixels++;return pixels;});assert.ok(outside>5,'Ordinary formulas retain the theme ink outside the custom card');
 });
 await check('Reset to theme removes overrides while preserving source, title and custom label',async()=>{
  await left().getByRole('button',{name:'Edit Positivity callout'}).click();await dialog().locator('.callout-appearance-settings summary').click();await dialog().getByRole('button',{name:'Reset to theme',exact:true}).click();await dialog().locator('.callout-save').click();await waitTypeset();
  const c=await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].callouts[0]);assert.equal(c.appearance,undefined);assert.equal(c.title,'Positivity');assert.equal(c.label,'Theorem 2.3');assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource()===styleBefore.source),true);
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
 await check('Beamer callout appearance and folding survive frame changes and deck reload',async()=>{
  await left().getByRole('button',{name:'Edit Energy callout'}).click();await dialog().locator('.callout-appearance-settings summary').click();
  await dialog().getByLabel('Content font',{exact:true}).selectOption('lm-sans');await dialog().getByLabel('Content size (px)',{exact:true}).fill('25');await dialog().getByLabel('Collapsed',{exact:true}).check();await dialog().locator('.callout-save').click();await waitTypeset();
  const data=await page.evaluate(()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0];window.foldedFrame=s.selectedId;return s.note.frameCallouts[s.selectedId].callouts[0];});assert.equal(data.collapsed,true);assert.equal(data.appearance.fontSize,25);assert.equal(data.appearance.fontFamily,'lm-sans');
  await page.evaluate(()=>{const s=[...AxiomWorkspace.beamer.sessions.values()][0];s.select(s.parsed.frames[0].id);s.select(foldedFrame);});await waitTypeset();assert.equal(await left().locator('.callout-content').evaluate(el=>el.hidden),true);
  await page.evaluate(()=>AxiomWorkspace.switchMode('notes'));await page.evaluate(()=>AxiomWorkspace.switchMode('beamer'));await waitTypeset();
  assert.equal(await left().locator('.callout-content').evaluate(el=>el.hidden),true);await left().getByRole('button',{name:'Expand Energy callout',exact:true}).click();assert.equal(await left().locator('.callout-toggle').getAttribute('aria-expanded'),'true');
  await left().locator('.callout-content').evaluate(async el=>{await Promise.allSettled(el.getAnimations().map(a=>a.finished));});
  await page.waitForTimeout(220);await page.screenshot({path:path.join(output,'callout-beamer-custom.png')});
 });
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
