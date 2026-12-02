/** Actual notation dialog regressions. Two cases compile with the real browser
 * engine; transaction-only cases use an explicit successful preview stub. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
const {chromium}=loadPlaywright(),project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),out=path.join(project,'tests/v29-research-ui');fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],missing=[],server=http.createServer((request,response)=>{
  const pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
  if(pathname==='/research-test.html'){response.setHeader('content-type','text/html');response.end('<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body></body></html>');return;}
  const file=path.resolve(assets,'.'+pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){missing.push(pathname);response.writeHead(404);response.end();return;}
  response.setHeader('content-type',({'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(response);
});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser,page;
try{
  browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});page=await browser.newPage({viewport:{width:1200,height:900}});page.on('pageerror',error=>errors.push(error.message));await page.route('**/*',route=>route.request().url().startsWith(origin)||/^(data|blob):/.test(route.request().url())?route.continue():route.abort());await page.goto(origin+'/research-test.html');
  await page.evaluate(async()=>{
    const [{createNotationWorkflow},{createResearchPreview},context]=await Promise.all([import('/notation-workflow.mjs'),import('/research-preview.mjs'),import('/research-context.mjs')]);
    window.setup=async({target,incoming,others=[],realPreview=false})=>{
      window.workflow?.dispose();window.service?.dispose();window.saved=0;window.navigation=[];window.messages=[];
      window.store={current:{notes:[{id:'target',title:'Target',preamble:'',...target},{id:'incoming',title:'Incoming',preamble:'',...incoming},...others],settings:{preamble:''}},info:{token:'research-ui-v29'},attachments:new Map(),filesFor:async()=>({}),save(){saved++;return true;},notify(){}};
      window.service=createResearchPreview({store});window.workflow=createNotationWorkflow({store,onError:message=>messages.push(message),onNavigate:value=>navigation.push(value),onPreview:payload=>realPreview?service.preview(payload):Promise.resolve({ok:true,dispose(){}})});
      const note=store.current.notes[0],at=note.kind==='render'?note.source.indexOf('\\end{document}'):note.source.length;
      window.context=context.captureResearchContext(store.current,{noteId:'target',start:at,end:at},store.info.token);await workflow.open(window.context);
    };
  });
  const dialog=page.locator('.notation-dialog'),tex=String.raw;
  async function check(name,run){await run();checks.push({name,ok:true});console.log('PASS '+name);}
  async function compile(){await dialog.getByRole('button',{name:'Compile preview',exact:true}).click();await page.waitForFunction(()=>{const status=document.querySelector('[data-notation=status]');return status?.textContent.startsWith('Preview compiled.')||status?.classList.contains('is-error');},null,{timeout:150000});const status=await dialog.locator('[data-notation=status]').textContent();assert.match(status,/^Preview compiled\./,status);}
  async function rename(label,name){await dialog.getByLabel('Resolution for '+label,{exact:true}).selectOption('rename');await dialog.getByLabel('New name for '+label,{exact:true}).fill(name);}
  await check('Local target conflict requires a choice and real preview before preserving old uses',async()=>{
    await page.evaluate(options=>setup(options),{target:{source:tex`Existing \R.`,preamble:tex`\newcommand{\R}{ORIGINAL}`},incoming:{source:tex`Incoming \R.`,preamble:tex`\newcommand{\R}{CHANGED}\newcommand{\Unused}{unused}`},realPreview:true});
    assert.equal(await dialog.getByRole('button',{name:'Compile preview',exact:true}).isDisabled(),true);await rename('\\R','IncomingR');await compile();assert.ok(await dialog.locator('[data-notation=preview] canvas').count());await page.screenshot({path:path.join(out,'shared-notation-preview.png')});await dialog.locator('[data-notation=apply]').click();
    const target=await page.evaluate(()=>store.current.notes[0]);assert.match(target.source,/^Existing \\R\./);assert.match(target.source,/Incoming \\IncomingR/);assert.doesNotMatch(target.preamble,/Unused/);assert.equal(await page.evaluate(()=>saved),1);
  });
  await check('Changing an incoming local definition invalidates a successful preview',async()=>{
    await page.evaluate(options=>setup(options),{target:{source:'Target.'},incoming:{source:tex`\R`,preamble:tex`\newcommand{\R}{old}`}});await compile();await page.evaluate(()=>{store.current.notes[1].preamble=String.raw`\newcommand{\R}{new}`;});await dialog.locator('[data-notation=apply]').click();assert.match(await dialog.locator('[data-notation=status]').textContent(),/source note changed/);assert.equal(await page.evaluate(()=>saved),0);
  });
  await check('Changing an embedded target dependency invalidates the whole-document preview',async()=>{
    await page.evaluate(options=>setup(options),{target:{source:'![[Dependency]]{pdf=include}'},incoming:{source:'Incoming.'},others:[{id:'dependency',title:'Dependency',source:'Before.',preamble:''}]});await compile();await page.evaluate(()=>{store.current.notes[2].source='After.';});await dialog.locator('[data-notation=apply]').click();assert.match(await dialog.locator('[data-notation=status]').textContent(),/title, layout, or another slide changed/);assert.equal(await page.evaluate(()=>saved),0);
  });
  await check('Changing an incoming embed dependency invalidates insertion approval',async()=>{
    await page.evaluate(options=>setup(options),{target:{source:'Target.'},incoming:{source:'![[Dependency]]{pdf=include}'},others:[{id:'dependency',title:'Dependency',source:'Before.',preamble:''}]});await compile();await page.evaluate(()=>{store.current.notes[2].source='After.';});await dialog.locator('[data-notation=apply]').click();assert.match(await dialog.locator('[data-notation=status]').textContent(),/source note changed/);assert.equal(await page.evaluate(()=>saved),0);
  });
  await check('The theorem resolution UI commits renamed counter operations with its renamed environment',async()=>{
    await page.evaluate(options=>setup(options),{target:{source:tex`\begin{prop}Local.\end{prop}`,preamble:tex`\newtheorem{prop}{Local}`},incoming:{source:tex`\begin{prop}Incoming.\end{prop}\theprop\refstepcounter{prop}`,preamble:tex`\newtheorem{prop}{Incoming}`}});await rename('prop','incomingprop');await compile();await dialog.locator('[data-notation=apply]').click();const source=await page.evaluate(()=>store.current.notes[0].source);assert.match(source,/Local\.\\end\{prop\}/);assert.match(source,/\\theincomingprop\\refstepcounter\{incomingprop\}/);
  });
  await check('Render real preview and commit preserve source ownership and navigation offsets',async()=>{
    await page.evaluate(options=>setup(options),{target:{kind:'render',source:tex`\documentclass{article}
\begin{document}
Old paragraph.
\end{document}`,preamble:tex`\UndefinedSidePreamble`},incoming:{source:tex`Incoming \Added.`,preamble:tex`\newcommand{\Added}{NEW}`},realPreview:true});await compile();assert.ok(await dialog.locator('[data-notation=preview] canvas').count());await page.screenshot({path:path.join(out,'render-notation-preview.png')});await dialog.locator('[data-notation=apply]').click();const result=await page.evaluate(()=>({note:store.current.notes[0],navigation:navigation[0],saved}));assert.equal(result.saved,1);assert.equal(result.note.source,result.navigation.source);assert.equal(result.note.source.slice(result.navigation.start,result.navigation.end),tex`Incoming \Added.`);assert.match(result.note.source,/newcommand\{\\Added\}[\s\S]*\\begin\{document\}/);assert.doesNotMatch(result.note.source,/Unrelated|UndefinedSidePreamble/);
  });
  assert.deepEqual(errors,[]);assert.deepEqual(missing.filter(value=>value!='/favicon.ico'),[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({ok:true,checks,errors,missing},null,2));
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({ok:false,checks,errors,missing,error:error.stack},null,2));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
