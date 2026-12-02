import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

/** Actual twenty-page Render document, production workspace, bundled PDFLaTeX,
 * PDF.js text/fonts, source routing and saved highlight/cache behavior. */
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_RENDER_PAGED_OUTPUT||path.join(project,'tests/v30-render-paged'));
fs.mkdirSync(output,{recursive:true});
const raw=String.raw,source=[raw`\documentclass[11pt]{article}`,raw`\usepackage[paperwidth=160mm,paperheight=220mm,margin=20mm]{geometry}`,raw`\usepackage{amsmath,amssymb,xcolor}`,raw`\pagestyle{empty}`,raw`\begin{document}`,
  ...Array.from({length:20},(_,index)=>[index?raw`\newpage`:'',raw`\noindent `+'Research page '+(index+1)+'.',index===11?'AnchorTwelve is a saved research passage.':'Token'+(index+1)+' is a distinct research passage.',raw`The equation $x^2+y^2=z^2$ remains selectable.`, ''].join('\n')),raw`\end{document}`,''].join('\n');
const vault={schemaVersion:1,activeId:'render-long',notes:[{id:'render-long',kind:'render',sharedLatexMode:'local',title:'Twenty-page Render validation',source}],settings:{fontSize:21,preamble:'',workspaceMode:'render',renderActiveId:'render-long',renderWorkspace:{orientation:'horizontal',panes:[{id:'source-pane',type:'render-editor',noteId:'render-long',mode:'source',size:1,zoom:1},{id:'pdf-pane',type:'render-editor',noteId:'render-long',mode:'pdf',size:1,zoom:1}]}}};
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((request,response)=>{
  const route=new URL(request.url,'http://localhost').pathname,file=path.resolve(assets,'.'+(route==='/'?'/index.html':route));
  if(!file.startsWith(assets+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){response.writeHead(404);response.end();return;}
  response.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(response);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,{chromium}=loadPlaywright();
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1460,height:960},reducedMotion:'reduce'}),page=await context.newPage(),checks=[],errors=[],network=[];
page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.stack));
await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin)||/^(?:data|blob):/.test(url))route.continue();else{network.push(url);route.abort();}});
await context.addInitScript(vault=>{if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));},vault);
const left=page.locator('.workspace-pane').nth(0),right=page.locator('.workspace-pane').nth(1);
const check=async(name,run)=>{const details=await run();checks.push({name,ok:true,...details});console.log('PASS '+name);};
async function ready(){await page.waitForFunction(()=>{const pane=AxiomWorkspace.panes[1];return pane?.controller.getPDF()&&pane.body.querySelector('[data-id=compile-status]')?.dataset.state==='ready'&&pane.body.querySelectorAll('.pdf-page').length===20&&pane.body.querySelector('.textLayer span');},null,{timeout:150000});}
async function showPage(number){
  await right.locator('.pdf-page[data-page="'+number+'"]').evaluate(node=>node.scrollIntoView({block:'center',inline:'nearest'}));
  await right.locator('.pdf-page[data-page="'+number+'"][data-rendered="true"] .textLayer span').first().waitFor();
}
async function wordBox(word,number){return right.locator('.pdf-page[data-page="'+number+'"] .textLayer').evaluate((layer,word)=>{
  const walker=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);let node,hit;
  while(node=walker.nextNode()){const start=node.textContent.indexOf(word);if(start>=0){hit={node,start};break;}}
  if(!hit)throw Error('No rendered word '+word);hit.node.parentElement.scrollIntoView({block:'center',inline:'nearest'});const range=document.createRange();range.setStart(hit.node,hit.start);range.setEnd(hit.node,hit.start+word.length);const box=range.getBoundingClientRect();
  return {x:box.x,y:box.y,width:box.width,height:box.height};
},word);}
async function selectWord(word,number){
  await showPage(number);const box=await wordBox(word,number);
  await page.mouse.move(box.x+.3,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width-.3,box.y+box.height/2,{steps:12});await page.mouse.up();
  assert.equal(await page.evaluate(()=>getSelection().toString()),word);
}
let highlighted;
try{
  await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);await ready();
  await check('the twenty-page authored PDF opens with a bounded initial selectable-page cache',async()=>{
    const view=await right.locator('[data-id=pdf-preview]').evaluate(node=>({pages:node.querySelectorAll('.pdf-page').length,rendered:node.querySelectorAll('.pdf-page[data-rendered=true]').length,nonzero:[...node.querySelectorAll('canvas')].every(canvas=>canvas.width>0&&canvas.height>0)}));
    assert.equal(view.pages,20);assert.ok(view.rendered>0&&view.rendered<=8);assert.equal(view.nonzero,true);
    assert.equal(await left.locator('[data-id=source-editor]').inputValue(),source);
    fs.writeFileSync(path.join(output,'twenty-page-document.tex'),source);
    fs.writeFileSync(path.join(output,'twenty-page-document.pdf'),Buffer.from(await page.evaluate(()=>Array.from(AxiomWorkspace.panes[1].controller.getPDF()))));
    return view;
  });
  await check('source navigation requests an offscreen page and highlights its exact authored word',async()=>{
    await left.locator('[data-id=source-editor]').evaluate(element=>{const start=element.value.indexOf('AnchorTwelve');element.focus();element.setSelectionRange(start,start+'AnchorTwelve'.length);element.dispatchEvent(new Event('mouseup',{bubbles:true}));});
    await page.getByRole('button',{name:'Locate selected source in the adjacent PDF',exact:true}).click();
    await right.locator('.pdf-page[data-page="12"][data-rendered=true] .pdf-sync-overlay polygon').first().waitFor();
    assert.ok((await right.locator('.pdf-page[data-page="12"] .textLayer').textContent()).includes('AnchorTwelve'));
    return {targetPage:12,sourceStart:source.indexOf('AnchorTwelve')};
  });
  await check('real PDF mouse selection creates a saved highlight on an offscreen page',async()=>{
    await right.locator('.pdf-highlights-controls summary').click();await selectWord('AnchorTwelve',12);
    await page.waitForFunction(()=>!AxiomWorkspace.panes[1].body.querySelector('[aria-label="Highlight selected PDF text"]').disabled,null,{timeout:45000});
    await right.getByLabel('PDF highlight color',{exact:true}).selectOption('#9ce6ad');
    await right.getByRole('button',{name:'Highlight selected PDF text',exact:true}).click();
    highlighted=await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].pdfHighlights[0]);
    assert.equal(highlighted.quote,'AnchorTwelve');assert.equal(highlighted.color,'#9ce6ad');assert.ok(highlighted.sourceAnchor);
    await right.locator('.pdf-page[data-page="12"] .pdf-highlight-overlay polygon').first().waitFor();
    await page.screenshot({path:path.join(output,'saved-page-twelve-highlight.png')});return {id:highlighted.id,quote:highlighted.quote,color:highlighted.color};
  });
  await check('evicted highlight pages reload through the saved chooser without duplicate overlays or wrong source routing',async()=>{
    for(const number of [1,3,5,7,9,11,14,16,18,20])await showPage(number);
    await page.waitForFunction(()=>AxiomWorkspace.panes[1].body.querySelector('.pdf-page[data-page="12"]')?.dataset.rendered==='false');
    assert.equal(await right.locator('.pdf-page[data-page="12"] .pdf-highlight-overlay').count(),0);
    await right.getByLabel('Saved PDF highlights',{exact:true}).selectOption(highlighted.id);
    await right.locator('.pdf-page[data-page="12"][data-rendered=true] .pdf-highlight-overlay polygon').first().waitFor();
    assert.equal(await right.locator('.pdf-page[data-page="12"] .pdf-highlight-overlay').count(),1);
    assert.equal(await right.locator('.pdf-page[data-page="12"] .pdf-sync-overlay').count(),1);
    assert.equal(await right.locator('.pdf-page[data-page="12"] .pdf-highlight-overlay polygon').first().getAttribute('fill'),'#9ce6ad');
    const box=await wordBox('AnchorTwelve',12);await page.mouse.dblclick(box.x+box.width/2,box.y+box.height/2);
    const selected=await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSourceSelection());
    assert.equal(selected.start,source.indexOf('AnchorTwelve'));assert.equal(selected.end,source.indexOf('AnchorTwelve')+12);assert.equal(selected.source,source);
    assert.equal(await page.evaluate(()=>AxiomWorkspace.panes[1].controller.getMode()),'pdf');
    return {cachedPages:await right.locator('.pdf-page[data-rendered=true]').count(),sameHighlightId:true};
  });
  await check('a failed peer edit retains readable unseen pages of the accepted PDF and rejects their stale source navigation',async()=>{
    await page.evaluate(()=>getSelection().removeAllRanges());for(const number of [1,2,3,4,5,6,7,8])await showPage(number);
    await page.waitForFunction(()=>AxiomWorkspace.panes[1].body.querySelector('.pdf-page[data-page="20"]')?.dataset.rendered==='false');
    const invalid=source.replace(raw`\end{document}`,raw`\undefinedResearchCommand`+'\n'+raw`\end{document}`);
    await left.locator('[data-id=source-editor]').fill(invalid);
    await page.waitForFunction(()=>AxiomWorkspace.panes[1].body.querySelector('[data-id=compile-status]')?.dataset.state==='error',null,{timeout:150000});
    await showPage(20);assert.ok((await right.locator('.pdf-page[data-page="20"] .textLayer').textContent()).includes('Token20'));
    const before=await page.evaluate(()=>{window.pagedNavigationEvents=0;AxiomWorkspace.panes[1].body.addEventListener('axiom-navigate-source',()=>pagedNavigationEvents++);return AxiomWorkspace.panes[0].controller.getSourceSelection();});
    const box=await wordBox('Token20',20);await page.mouse.dblclick(box.x+box.width/2,box.y+box.height/2);
    assert.equal(await page.evaluate(()=>pagedNavigationEvents),0);
    assert.equal(await left.locator('[data-id=source-editor]').inputValue(),invalid);
    assert.deepEqual(await page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSourceSelection()),before);
    assert.match(await right.locator('[data-id=toast]').textContent(),/earlier edit/);
    assert.deepEqual(await page.evaluate(()=>AxiomWorkspace.store.current.notes[0].pdfHighlights),[highlighted]);
    await page.screenshot({path:path.join(output,'stale-readable-page-twenty.png')});return {page:20,staleNavigationEvents:0,highlightPreserved:true};
  });
  assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:true,scope:'Actual bundled PDFLaTeX and PDF.js in production Render workspace; twenty pages, mouse selection, source routing, highlight persistence, cache eviction and stale-source rejection. No Windows execution.',checks,errors,network},null,2)+'\n');
}catch(error){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});const diagnostic=await page.evaluate(()=>{const pane=AxiomWorkspace.panes[1],body=pane.body;return {selection:getSelection().toString(),highlightsOpen:body.querySelector('.pdf-highlights-controls')?.open,highlightStatus:body.querySelector('.pdf-highlight-status')?.textContent,highlightDisabled:body.querySelector('[aria-label="Highlight selected PDF text"]')?.disabled,scrollTop:body.querySelector('[data-id=editor-scroll]')?.scrollTop,rendered:[...body.querySelectorAll('.pdf-page[data-rendered=true]')].map(node=>({page:node.dataset.page,text:node.querySelector('.textLayer')?.textContent,top:node.getBoundingClientRect().top})),source:AxiomWorkspace.store.current.notes[0].source};}).catch(()=>null);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({ok:false,checks,errors,network,diagnostic,error:error.stack},null,2)+'\n');throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
