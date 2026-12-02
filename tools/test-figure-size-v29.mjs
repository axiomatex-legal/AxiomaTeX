/** Figure size dialog regression: literal examples stay literal, and only a
 * current, accepted source transaction can resize a real attachment command. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright-core'));
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOMA_FIGURE_SIZE_OUTPUT||path.join(project,'tests/v29-figure-size'));fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/image-workflow.css"><style>body{font:16px Arial;padding:20px}textarea{width:90%;height:300px}[hidden]{display:none!important}</style><main id="root"><div data-id="preamble-tools"></div><textarea></textarea><div id="live" hidden></div></main><script type="module">
import {createImageWorkflow,imageContextMatches} from '/image-workflow.mjs';
window.input=document.querySelector('textarea');window.ctx={noteId:'note',vaultToken:'vault',frameId:null,source:'',preamble:'',mode:'source',caret:{start:0,end:0}};window.calls=[];window.toasts=[];window.reject=false;
window.flow=createImageWorkflow({root:document.querySelector('#root'),sourceElement:input,liveElement:document.querySelector('#live'),getContext:()=>({...ctx,caret:{...ctx.caret}}),insertSource:async(text,options)=>{calls.push({text,options});if(reject||!imageContextMatches(options.context,ctx))return false;const {start,end}=options.context.caret;ctx.source=ctx.source.slice(0,start)+text+ctx.source.slice(end);input.value=ctx.source;input.dispatchEvent(new Event('input'));return true;},toast:message=>toasts.push(message)});
window.setSource=source=>{ctx={noteId:'note',vaultToken:'vault',frameId:null,source,preamble:'',mode:'source',caret:{start:0,end:0}};calls=[];toasts=[];reject=false;input.value=source;input.dispatchEvent(new Event('input'));};window.ready=true;</script>`;
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.AXIOM_TEST_CHROMIUM||'/tmp/axioma27-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1000,height:760}}),checks=[],errors=[];page.on('pageerror',error=>errors.push(error.stack));
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const size=name=>page.locator('[data-is="'+name+'"]'),set=source=>page.evaluate(source=>setSource(source),source);
const raw=String.raw,example=raw`\includegraphics{attachments/example.png}`;
const literals=[raw`\lstinline[language=TeX]|${example}|`,raw`\mintinline{latex}{${example}}`,raw`\Verb+${example}+`].join('\n');
const real=raw`\includegraphics*[angle=15,width=.9\linewidth]{attachments/real.png}`;
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  await check('A note containing only inline figure examples has no Figure size action',async()=>{
    await set(literals);assert.equal(await page.locator('.image-figure-size-button').isVisible(),false);
    assert.equal(await page.evaluate(()=>flow.openFigureSize()),false);assert.deepEqual(await page.evaluate(()=>calls),[]);
    assert.equal(await page.evaluate(()=>ctx.source),literals);
  });
  await check('Figure size lists only actual figures and edits the selected occurrence without rewriting examples',async()=>{
    const source=literals+'\n'+real+'\n'+literals+'\n'+real;await set(source);
    await page.locator('.image-figure-size-button').click();assert.equal(await size('figure').locator('option').count(),2);
    assert.deepEqual(await size('figure').locator('option').allTextContents(),['1. real.png','2. real.png']);
    await size('figure').selectOption('1');await size('width').fill('40');await size('width').dispatchEvent('input');await size('apply').click();
    await page.locator('.iw-size-dialog').waitFor({state:'hidden'});
    const replacement=raw`\includegraphics*[angle=15,width=0.4\linewidth,height=0.65\textheight,keepaspectratio]{attachments/real.png}`;
    assert.equal(await page.evaluate(()=>ctx.source),source.slice(0,source.lastIndexOf(real))+replacement);
    const calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,1);assert.equal(calls[0].options.kind,'figure-size');
    assert.deepEqual(calls[0].options.context.caret,{start:source.lastIndexOf(real),end:source.length});
  });
  await check('Changed note, frame, vault or source cannot apply a captured Figure size edit',async()=>{
    for(const key of ['noteId','frameId','vaultToken','source']) {
      await set(literals+'\n'+real);await page.locator('.image-figure-size-button').click();
      await size('width').fill('30');await page.evaluate(key=>ctx[key]='changed',key);await size('apply').click();
      assert.match(await size('status').textContent(),/note or vault changed/);assert.deepEqual(await page.evaluate(()=>calls),[]);
      assert.equal(await page.evaluate(()=>ctx.source),key==='source'?'changed':literals+'\n'+real);await size('cancel').click();
    }
  });
  await check('Rejected source transaction keeps the current source and the editable size draft',async()=>{
    const source=literals+'\n'+real;await set(source);await page.locator('.image-figure-size-button').click();
    await size('width').fill('25');await page.evaluate(()=>reject=true);await size('apply').click();
    assert.match(await size('status').textContent(),/before resizing/);assert.equal(await size('width').inputValue(),'25');
    assert.equal(await page.locator('.iw-size-dialog').isVisible(),true);assert.equal(await page.evaluate(()=>ctx.source),source);
    await page.screenshot({path:path.join(output,'preserved-literal-examples.png')});await size('cancel').click();
  });
  assert.deepEqual(errors,[]);
} catch(error) {checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally {fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
