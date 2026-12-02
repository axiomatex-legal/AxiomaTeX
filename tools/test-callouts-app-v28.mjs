import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full application + real PDFLaTeX gates for surgical Find replacement and
 * nested card edge layout. No test adapter replaces the production adapter. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_BROWSER_TEST_OUTPUT||path.join(project,'tests/v28-callouts-app'));fs.mkdirSync(output,{recursive:true});fs.rmSync(path.join(output,'failure.png'),{force:true});
const raw=String.raw,equation=raw`\begin{equation}x=x\end{equation}`;
const proof=raw`\begin{proof}cat child. `+equation+raw` cat conclusion.\end{proof}`;
const theorem=raw`\begin{theorem}cat introduction. `+proof+raw` cat ending.\end{theorem}`;
const middle=raw`\begin{remark}An untouched card.\end{remark}`;
const source='cat before\n\n'+theorem+'\n\n'+middle+'\n\n'+equation+'\n\ncat after';
const cards=[theorem,proof,equation,middle,equation].map((fragment,i)=>{const start=i===4?source.lastIndexOf(fragment):source.indexOf(fragment);return {id:['parent','child','grandchild','between','duplicate'][i],start,end:start+fragment.length,source:fragment,title:'Saved title '+i,
  ...(i===2?{collapsed:true}:{}),appearance:{titleFontSize:16+i,accent:'#456789'}};});
const trivia='\n\n% This exact comment remains in source.\n'+raw`\par`+'\n';
const spacingChild=raw`\begin{proof}A nested explanation.`+'\n'+equation+trivia+raw`\end{proof}`;
const spacingOuter=raw`\begin{theorem}A monotone sequence is convergent if and only if it is bounded.`+'\n'+spacingChild+trivia+raw`\end{theorem}`;
const spacingCards=[spacingOuter,spacingChild,equation].map((fragment,i)=>({id:['space-parent','space-child','space-inner'][i],start:spacingOuter.indexOf(fragment),end:spacingOuter.indexOf(fragment)+fragment.length,source:fragment,title:['MCT','Examples','Equation'][i],collapsed:i>0}));
const deliberate=raw`\begin{theorem}Explicit spacing follows the child.`+'\n'+equation+'\n'+raw`\vspace{1cm}\rule{1pt}{1pt}`+raw`\end{theorem}`;
const deliberateCards=[deliberate,equation].map((fragment,i)=>({id:['explicit-parent','explicit-child'][i],start:deliberate.indexOf(fragment),end:deliberate.indexOf(fragment)+fragment.length,source:fragment,title:'Explicit '+i}));
const vault={schemaVersion:1,activeId:'live',notes:[...['live','source','invalid'].map(id=>({id,title:'Find in '+id,source,callouts:cards})),{id:'spacing',title:'Nested edge layout',source:spacingOuter,callouts:spacingCards},{id:'explicit',title:'Intentional spacing',source:deliberate,callouts:deliberateCards}],settings:{fontSize:21,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'editor',type:'note',noteId:'live',mode:'live',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const file=path.resolve(assets,'.'+(req.url==='/'?'/index.html':new URL(req.url,'http://localhost').pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1400,height:920},reducedMotion:'reduce'}),page=await context.newPage(),checks=[],errors=[],network=[];page.setDefaultTimeout(30000);
page.on('pageerror',error=>errors.push(error.stack));await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')route.continue();else{network.push(route.request().url());route.abort();}});
await context.addInitScript(vault=>{if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));},vault);
const pane=()=>page.locator('.workspace-pane').first(),panel=()=>pane().locator('.editor-find-panel');
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const waitTypeset=()=>page.waitForFunction(()=>[...document.querySelectorAll('.workspace-pane [data-id=compile-status]')].every(el=>el.dataset.state==='ready'),null,{timeout:90000});
const state=()=>page.evaluate(()=>{const controller=AxiomWorkspace.panes[0].controller,note=AxiomWorkspace.store.current.notes.find(note=>note.id===controller.getNoteId());return {source:note.source,cards:structuredClone(note.callouts)};});
const looks=items=>items.map(({start,end,source,...item})=>item);
const exact=value=>{for(const card of value.cards)assert.equal(value.source.slice(card.start,card.end),card.source);};
const openNote=async(id,mode='live')=>{await page.evaluate(({id,mode})=>{const c=AxiomWorkspace.panes[0].controller;c.openNote(id);c.setMode(mode);},{id,mode});await waitTypeset();};
const search=async(query,{regex=false,replace=''}={})=>{
  if(!await panel().isVisible()){await pane().locator('[data-id='+(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getMode())==='source'?'source-editor':'live-editor')+']').focus();await page.keyboard.press('Control+h');}
  const flag=panel().getByRole('button',{name:'Use regular expression',exact:true});if((await flag.getAttribute('aria-pressed')==='true')!==regex)await flag.click();
  await panel().getByRole('textbox',{name:'Find in note',exact:true}).fill(query);await panel().getByRole('textbox',{name:'Replace with',exact:true}).fill(replace);
  await panel().getByRole('textbox',{name:'Find in note',exact:true}).press('Enter');
  await page.waitForFunction(()=>{const el=document.querySelector('.editor-find-count');return el.textContent.includes(' / ')||el.textContent==='No matches'||el.textContent==='Invalid search';});
};
const replaceAll=async(query,replacement,options={})=>{await search(query,{...options,replace:replacement});await panel().getByRole('button',{name:'Replace all matches',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.editor-find-count').textContent.startsWith('Replaced '));};
const closeFind=async()=>{if(await panel().isVisible())await panel().getByRole('button',{name:'Close find',exact:true}).click();await page.locator('#appearance-button').focus();};
const undo=async(redo=false)=>{await closeFind();await pane().locator('[data-id='+(redo?'redo-button':'undo-button')+']').click();await waitTypeset();};
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();
  for(const mode of ['live','source']){
    await openNote(mode,mode);
    await check(mode+': Find navigation is read-only; Replace current preserves the same nested IDs',async()=>{
      const before=await state();await search('x=x',{replace:'x^2=x'});await panel().getByRole('button',{name:'Next match',exact:true}).click();await panel().getByRole('button',{name:'Previous match',exact:true}).click();assert.deepEqual(await state(),before);
      await panel().locator('.editor-replace-row').getByRole('button',{name:'Replace',exact:true}).click();await page.waitForFunction(()=>AxiomWorkspace.panes[0].controller.getSource().includes('x^2=x'));await closeFind();await waitTypeset();
      const after=await state();assert.equal(after.source.split('x^2=x').length,2);assert.deepEqual(looks(after.cards),looks(before.cards));exact(after);
      await undo();assert.deepEqual(await state(),before);
    });
    await check(mode+': Replace All edits both sides and all nested bodies in one undoable transaction',async()=>{
      const before=await state();await replaceAll('cat','longer kitten');await closeFind();await waitTypeset();const after=await state();
      assert.equal(after.source,source.replaceAll('cat','longer kitten'));assert.deepEqual(looks(after.cards),looks(before.cards));exact(after);assert.equal(after.cards.find(card=>card.id==='between').source,middle);assert.equal(after.cards.find(card=>card.id==='grandchild').source,equation);
      await undo();assert.deepEqual(await state(),before);await undo(true);assert.deepEqual(await state(),after);
    });
    await check(mode+': Broad regex capture edits preserve children and all saved appearance metadata',async()=>{
      const before=await state();await replaceAll(raw`longer kitten introduction\. ([\s\S]*?) longer kitten ending\.`,raw`New introduction. $1 New ending.`,{regex:true});await closeFind();await waitTypeset();
      const after=await state();assert.deepEqual(looks(after.cards),looks(before.cards));exact(after);assert.equal(after.cards.find(card=>card.id==='child').source,before.cards.find(card=>card.id==='child').source);assert.ok(after.source.includes('New introduction.'));
      await replaceAll(raw`(x)=(x)`,raw`$1^{2}=$2+1`,{regex:true});await closeFind();await waitTypeset();const final=await state();assert.deepEqual(looks(final.cards),looks(before.cards));exact(final);assert.equal(final.source.split('x^{2}=x+1').length,3);
    });
  }
  await check('A single regex match changing two adjacent card bodies preserves both card identities',async()=>{
    const before=await state();
    await replaceAll(raw`(\\begin\{remark\})An untouched card\.(\\end\{remark\}\s*\\begin\{equation\})x\^\{2\}=x\+1(\\end\{equation\})`,raw`$1A revised remark.$2q^{3}=q$3`,{regex:true});
    await closeFind();await waitTypeset();const after=await state();assert.deepEqual(looks(after.cards),looks(before.cards));exact(after);
    assert.equal(after.cards.find(card=>card.id==='between').source,raw`\begin{remark}A revised remark.\end{remark}`);assert.equal(after.cards.find(card=>card.id==='duplicate').source,raw`\begin{equation}q^{3}=q\end{equation}`);
    await undo();assert.deepEqual(await state(),before);await undo(true);assert.deepEqual(await state(),after);
  });
  await check('Saved replacement source, offsets and original IDs survive reload',async()=>{
    const before=await page.evaluate(()=>{AxiomWorkspace.panes[0].controller.flush();return AxiomWorkspace.store.current.notes.filter(note=>['live','source'].includes(note.id)).map(note=>({id:note.id,source:note.source,cards:note.callouts}));});
    await page.reload();await page.waitForFunction(()=>window.AxiomWorkspace);await waitTypeset();const after=await page.evaluate(()=>AxiomWorkspace.store.current.notes.filter(note=>['live','source'].includes(note.id)).map(note=>({id:note.id,source:note.source,cards:note.callouts})));assert.deepEqual(after,before);after.forEach(exact);
  });
  await check('Malformed replacement keeps every card editable, and Undo restores the valid LaTeX',async()=>{
    await openNote('invalid','source');const before=await state();await replaceAll(raw`\end{equation}`,raw`\end{equatio`);await closeFind();const after=await state();assert.deepEqual(looks(after.cards),looks(before.cards));exact(after);
    await page.evaluate(()=>AxiomWorkspace.panes[0].controller.setMode('live'));await page.locator('#appearance-button').focus();await page.waitForFunction(()=>document.querySelectorAll('.axioma-callout').length===5);
    assert.equal(await pane().locator('.axioma-callout>.callout-header .callout-edit').count(),5);
    await undo();assert.deepEqual(await state(),before);
  });
  await check('Real TeX nested cards end at body padding, with exact trailing source preserved',async()=>{
    await openNote('spacing');await page.locator('#appearance-button').focus();await page.waitForFunction(()=>document.querySelector('[data-callout-id=space-parent] img')?.naturalWidth>0);
    const gap=await page.evaluate(()=>{const parent=document.querySelector('[data-callout-id=space-parent]'),child=document.querySelector('[data-callout-id=space-child]'),body=parent.querySelector(':scope>.callout-content>.callout-body');return {gap:body.getBoundingClientRect().bottom-child.getBoundingClientRect().bottom,padding:parseFloat(getComputedStyle(body).paddingBottom),hidden:[...body.querySelectorAll('[data-hidden-kind=callout-boundary]')].map(el=>el.dataset.sourceHidden)};});
    assert.ok(Math.abs(gap.gap-gap.padding)<=1,JSON.stringify(gap));assert.ok(gap.hidden.includes(trivia));assert.equal((await state()).source,spacingOuter);exact(await state());await page.screenshot({path:path.join(output,'compact-final-child.png')});
    await pane().locator('[data-callout-id=space-child]>.callout-header .callout-toggle').click();
    const nestedGap=await page.evaluate(()=>{const parent=document.querySelector('[data-callout-id=space-child]'),child=document.querySelector('[data-callout-id=space-inner]'),body=parent.querySelector(':scope>.callout-content>.callout-body');return {gap:body.getBoundingClientRect().bottom-child.getBoundingClientRect().bottom,padding:parseFloat(getComputedStyle(body).paddingBottom)};});
    assert.ok(Math.abs(nestedGap.gap-nestedGap.padding)<=1,JSON.stringify(nestedGap));assert.equal((await state()).source,spacingOuter);await page.screenshot({path:path.join(output,'compact-three-levels.png')});
  });
  await check('Intentional TeX spacing remains a rendered fragment after the final nested child',async()=>{
    await openNote('explicit');await page.locator('#appearance-button').focus();const fragment=pane().locator('.callout-composite>.math-widget').filter({has:page.locator('img[alt*="vspace"]')});await fragment.waitFor();
    assert.equal((await state()).source,deliberate);const spacing=await fragment.evaluate(el=>({text:el.dataset.tex,height:el.getBoundingClientRect().height,hidden:el.hidden}));assert.ok(spacing.text.includes(raw`\vspace{1cm}`));assert.equal(spacing.hidden,false);assert.ok(spacing.height>0);
  });
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,checks,errors},null,2));
}catch(error){await page.screenshot({path:path.join(output,'failure.png')});fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,error:error.stack},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
