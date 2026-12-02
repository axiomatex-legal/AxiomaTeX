import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full application regressions for dialog edit provenance and native Source
 * typing/deletion around nested or repeated callout environments. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v27-callouts-app'));fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
const equation=String.raw`\begin{equation}x^2+y^2=z^2\end{equation}`;
const proof=String.raw`\begin{proof}The child has its own explanation.
`+equation+String.raw`
The child conclusion stays unchanged.\end{proof}`;
const theorem=String.raw`\begin{theorem}The outer introduction precedes the child.
`+proof+String.raw`
The outer conclusion follows the child.\end{theorem}`;
const source='aaaaaa\n\n'+theorem+'\n\nOutside the cards.\n';
const cards=[theorem,proof,equation].map((fragment,i)=>({id:['outer','child','inner'][i],start:source.indexOf(fragment),end:source.indexOf(fragment)+fragment.length,source:fragment,title:['Outer $x^2$','Child proof','Inner equation'][i],...(i===1?{appearance:{fontSize:23,titleFontSize:15,titleColor:'#1f5676'}}:{})}));
const repeated=String.raw`\begin{equation}q=q+1\end{equation}`;
const vault={schemaVersion:1,activeId:'nested',notes:[{id:'nested',title:'Nested callout editing',source,callouts:cards},{id:'repeat',title:'Repeated environments',source:repeated+repeated,callouts:[{id:'second-copy',start:repeated.length,end:repeated.length*2,source:repeated,title:'Second occurrence'}]}],settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor',type:'note',noteId:'nested',mode:'live',size:1,zoom:1},{id:'peer',type:'note',noteId:'nested',mode:'source',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const file=path.resolve(assets,'.'+(req.url==='/'?'/index.html':new URL(req.url,'http://localhost').pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1400,height:920}}),page=await context.newPage(),checks=[],errors=[],network=[];page.setDefaultTimeout(30000);
page.on('pageerror',error=>errors.push(error.stack));await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')route.continue();else{network.push(route.request().url());route.abort();}});
await context.addInitScript(vault=>{if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));},vault);
const left=()=>page.locator('.workspace-pane').first(),peer=()=>page.locator('.workspace-pane').nth(1).locator('[data-id=source-editor]');
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const waitTypeset=()=>page.waitForFunction(()=>[...document.querySelectorAll('.workspace-pane [data-id=compile-status]')].every(el=>el.dataset.state==='ready'),null,{timeout:90000});
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
  await check('Three-level app callouts keep children when two parent paragraphs are edited separately',async()=>{
    assert.equal(await left().locator('.axioma-callout').count(),3);
    await left().locator('[data-callout-id=outer]>.callout-header .callout-edit').click();const textarea=page.locator('.callout-dialog[open] [data-source]');await textarea.focus();
    await textarea.evaluate(el=>{const at=el.value.indexOf('The outer introduction');el.setSelectionRange(at,at);});await page.keyboard.insertText('A revised introduction. ');
    await textarea.evaluate(el=>{const at=el.value.indexOf('The outer conclusion');el.setSelectionRange(at,at);});await page.keyboard.insertText('A revised conclusion. ');
    await page.locator('.callout-dialog[open] .callout-save').click();await waitTypeset();
    const state=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='nested');return {ids:n.callouts.map(c=>c.id),exact:n.callouts.every(c=>n.source.slice(c.start,c.end)===c.source),child:n.callouts.find(c=>c.id==='child').source,inner:n.callouts.find(c=>c.id==='inner').source,peer:AxiomWorkspace.panes[1].controller.getSource()===n.source};});
    assert.deepEqual(state.ids,['outer','child','inner']);assert.equal(state.exact,true);assert.equal(state.child,proof);assert.equal(state.inner,equation);assert.equal(state.peer,true);assert.equal(await left().locator('.axioma-callout').count(),3);
    await page.screenshot({path:path.join(output,'nested-parent-edit.png')});
  });
  await check('Repeated-character Source typing and deletion before a card preserves all IDs and offsets',async()=>{
    const before=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='nested');return {source:n.source,cards:structuredClone(n.callouts)};});
    await peer().focus();await peer().evaluate(el=>el.setSelectionRange(3,3));
    await page.keyboard.type('aaaa');for(let i=0;i<4;i++)await page.keyboard.press('Backspace');
    await waitTypeset();const after=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='nested');return {source:n.source,cards:n.callouts};});
    assert.deepEqual(after,before);assert.equal(await left().locator('.axioma-callout').count(),3);
  });
  await check('Deleting the first repeated environment cannot remove or transfer the second saved callout',async()=>{
    await page.evaluate(()=>{for(const pane of AxiomWorkspace.panes)pane.controller.openNote('repeat');});await waitTypeset();
    await peer().focus();await peer().evaluate((el,length)=>el.setSelectionRange(0,length),repeated.length);await page.keyboard.press('Backspace');await waitTypeset();
    const state=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='repeat');return {source:n.source,cards:n.callouts};});
    assert.equal(state.source,repeated);assert.equal(state.cards.length,1);assert.equal(state.cards[0].id,'second-copy');assert.equal(state.cards[0].start,0);assert.equal(state.cards[0].source,repeated);
    await peer().focus();await peer().evaluate(el=>el.setSelectionRange(0,0));await page.keyboard.insertText(repeated);await waitTypeset();
    const restored=await page.evaluate(()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='repeat');return {source:n.source,card:n.callouts[0]};});assert.equal(restored.source,repeated+repeated);assert.equal(restored.card.id,'second-copy');assert.equal(restored.card.start,repeated.length);
  });
  await check('Exact nested and repeated source anchors survive persistence and reload',async()=>{
    await page.evaluate(()=>{for(const pane of AxiomWorkspace.panes)pane.controller.flush();});await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
    const notes=await page.evaluate(()=>AxiomWorkspace.store.current.notes.map(n=>({id:n.id,cards:n.callouts,source:n.source})));
    assert.equal(notes.find(n=>n.id==='nested').cards.length,3);assert.equal(notes.find(n=>n.id==='repeat').cards[0].start,repeated.length);
    for(const note of notes)for(const card of note.cards)assert.equal(note.source.slice(card.start,card.end),card.source);
  });
  await check('Appearance → Callout defaults styles only primary cards and leaves explicit/default children unchanged',async()=>{
    await page.evaluate(()=>{for(const pane of AxiomWorkspace.panes)pane.controller.openNote('nested');});await waitTypeset();
    await page.evaluate(()=>{
      window.calloutStyleState=()=>['outer','child','inner'].map(id=>{const el=document.querySelector('[data-callout-id='+id+']'),body=getComputedStyle(el),title=getComputedStyle(el.querySelector(':scope>.callout-header'));return {id,bodySize:body.fontSize,bodyWeight:body.fontWeight,titleSize:title.fontSize,titleStyle:title.fontStyle,titleColor:title.color};});
      const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='nested');window.globalBefore={views:calloutStyleState(),source:n.source,cards:JSON.stringify(n.callouts),pdf:AxiomWorkspace.panes[0].controller.getPDF()};
    });
    await page.locator('#appearance-button').click();await page.getByRole('button',{name:'Callout defaults',exact:true}).click();
    const dialog=page.locator('.callout-dialog[open]');await dialog.getByLabel('Title size (px)',{exact:true}).fill('30');await dialog.getByLabel('Title style',{exact:true}).selectOption('italic');
    await dialog.getByLabel('Content size (px)',{exact:true}).fill('28');await dialog.getByLabel('Content style',{exact:true}).selectOption('bold');
    await dialog.getByLabel('Automatic title color',{exact:true}).uncheck();await dialog.getByLabel('Title color hex code',{exact:true}).fill('#8b245d');
    await dialog.getByRole('button',{name:'Save defaults',exact:true}).click();await page.locator('.appearance-dialog[open]').getByRole('button',{name:'Done',exact:true}).click();await waitTypeset();
    const state=await page.evaluate(async()=>{const n=AxiomWorkspace.store.current.notes.find(n=>n.id==='nested'),{primaryCalloutAppearance}=await import('/callout-defaults.mjs');return {views:calloutStyleState(),before:globalBefore.views,sourceSame:n.source===globalBefore.source,cardsSame:JSON.stringify(n.callouts)===globalBefore.cards,pdfSame:AxiomWorkspace.panes[0].controller.getPDF()===globalBefore.pdf,defaults:primaryCalloutAppearance(),settings:AxiomWorkspace.store.current.settings.calloutDefaults,storage:JSON.parse(localStorage.getItem('axiom-primary-callout-look-v1'))};});
    assert.deepEqual(state.before.slice(1).map(s=>[s.bodySize,s.titleSize]),[['23px','15px'],['21px','12px']]);assert.deepEqual(state.views.slice(1),state.before.slice(1));
    assert.deepEqual(state.views[0],{id:'outer',bodySize:'28px',bodyWeight:'700',titleSize:'30px',titleStyle:'italic',titleColor:'rgb(139, 36, 93)'});assert.equal(state.sourceSame,true);assert.equal(state.cardsSame,true);assert.equal(state.pdfSame,true);
    assert.deepEqual(state.defaults,{titleColor:'#8b245d',fontStyle:'bold',titleStyle:'italic',fontSize:28,titleFontSize:30});assert.deepEqual(state.settings,state.defaults);assert.deepEqual(state.storage,state.defaults);
    await page.screenshot({path:path.join(output,'global-primary-callout-defaults.png')});
  });
  await check('A rejected global-default save rolls back cache, localStorage, vault settings and rendered cards',async()=>{
    await page.evaluate(async()=>{
      const {primaryCalloutAppearance}=await import('/callout-defaults.mjs'),store=AxiomWorkspace.store;
      window.defaultsRollback={cache:structuredClone(primaryCalloutAppearance()),storage:localStorage.getItem('axiom-primary-callout-look-v1'),settings:structuredClone(store.current.settings.calloutDefaults),views:calloutStyleState()};
      window.originalCalloutStoreSave=store.save;store.save=function(origin){if(origin==='callout-defaults'){this.error='Injected callout defaults failure';return false;}return originalCalloutStoreSave.apply(this,arguments);};
    });
    await page.locator('#appearance-button').click();await page.getByRole('button',{name:'Callout defaults',exact:true}).click();const dialog=page.locator('.callout-dialog[open]');
    await dialog.getByLabel('Title size (px)',{exact:true}).fill('40');await dialog.getByLabel('Content size (px)',{exact:true}).fill('36');await dialog.getByRole('button',{name:'Save defaults',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.callout-dialog[open] .callout-dialog-error')?.textContent.includes('Injected callout defaults failure'));
    const state=await page.evaluate(async()=>{const {primaryCalloutAppearance}=await import('/callout-defaults.mjs');return {cache:primaryCalloutAppearance(),storage:localStorage.getItem('axiom-primary-callout-look-v1'),settings:AxiomWorkspace.store.current.settings.calloutDefaults,views:calloutStyleState()};});
    assert.deepEqual(state,await page.evaluate(()=>defaultsRollback));assert.equal(await dialog.isVisible(),true);
    await page.evaluate(()=>{AxiomWorkspace.store.save=originalCalloutStoreSave;AxiomWorkspace.store.error='';});await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await page.locator('.appearance-dialog[open]').getByRole('button',{name:'Done',exact:true}).click();
  });
  await check('Saved primary defaults survive reload without changing nested styles or source anchors',async()=>{
    await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
    const state=await page.evaluate(async()=>{const {primaryCalloutAppearance}=await import('/callout-defaults.mjs'),n=AxiomWorkspace.store.current.notes.find(n=>n.id==='nested');return {defaults:primaryCalloutAppearance(),sizes:['outer','child','inner'].map(id=>{const el=document.querySelector('[data-callout-id='+id+']');return [getComputedStyle(el).fontSize,getComputedStyle(el.querySelector(':scope>.callout-header')).fontSize];}),exact:n.callouts.every(card=>n.source.slice(card.start,card.end)===card.source)};});
    assert.equal(state.defaults.titleFontSize,30);assert.equal(state.defaults.fontSize,28);assert.deepEqual(state.sizes,[['28px','30px'],['23px','15px'],['21px','12px']]);assert.equal(state.exact,true);
  });
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
