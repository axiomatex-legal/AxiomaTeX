import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright-core'));
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v19-custom-commands');
fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/compact-ui.css"><style>body{display:block;padding:20px}#root{max-width:700px;border:1px solid var(--line);padding:15px}.preamble-tools{min-height:40px}.command-dialog .modal{max-height:90vh}.muted{font-size:12px}</style><main id="root"><h2>Commands in AxiomaTeX</h2><div id="panels" class="preamble-tools"></div><textarea id="body" aria-label="Note content"></textarea></main>
<script type="module">import{createCommandPanel}from'/custom-commands.mjs';window.value={noteId:'one',frameId:undefined,vaultToken:'test',source:'My note',preamble:'% retained setup\r\n',mode:'live'};window.saved=[];window.errors=[];window.panel=createCommandPanel({root:document.querySelector('#root'),container:document.querySelector('#panels'),getContext:()=>({...value}),apply(change,context){value={...value,...change};saved.push({...value});return true},onOpenPreamble:()=>{},onError:e=>errors.push(e)});window.ready=true;</script>`;
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',({'.mjs':'text/javascript','.css':'text/css','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res)});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:process.env.AXIOM_TEST_CHROMIUM||'/tmp/axiom-v19-browsers/chrome-headless-shell-linux64/chrome-headless-shell',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1000,height:850}}),checks=[],errors=[];page.on('pageerror',e=>errors.push(e.stack||String(e)));
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name)};
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);await page.locator('.commands-panel summary').click();
  await check('Command builder previews and saves a parameterized macro with Ctrl+Enter',async()=>{
    await page.getByRole('button',{name:'+ Command',exact:true}).click();
    await page.getByRole('textbox',{name:'Command name',exact:true}).fill('corr');
    await page.getByRole('spinbutton',{name:'Number of arguments',exact:true}).fill('1');
    await page.getByRole('textbox',{name:'Replacement LaTeX',exact:true}).fill('\\textcolor{red}{#1} % explanation');
    const preview=await page.getByRole('textbox',{name:'LaTeX definition',exact:true}).inputValue();assert.equal(preview,'\\newcommand{\\corr}[1]{\\textcolor{red}{#1} % explanation\n}');
    await page.keyboard.press('Control+Enter');assert.equal(await page.locator('.command-dialog').count(),0);assert.equal(await page.locator('.command-row code').textContent(),'\\corr');assert.ok((await page.evaluate(()=>value.preamble)).startsWith('% retained setup\r\n'));assert.equal(await page.evaluate(()=>value.source),'My note');
  });
  await check('Theorem builder generates shared numbering and disables the counter for starred theorems',async()=>{
    await page.getByRole('button',{name:'+ Theorem',exact:true}).click();await page.getByRole('textbox',{name:'Environment name',exact:true}).fill('observation');await page.getByRole('textbox',{name:'Printed heading',exact:true}).fill('Observation');await page.getByRole('textbox',{name:'Share counter (optional)',exact:true}).fill('theorem');
    assert.equal(await page.getByRole('textbox',{name:'LaTeX definition',exact:true}).inputValue(),'\\newtheorem{observation}[theorem]{Observation}');
    await page.getByRole('combobox',{name:'Number this theorem',exact:true}).selectOption('no');assert.equal(await page.getByRole('textbox',{name:'Share counter (optional)',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('textbox',{name:'LaTeX definition',exact:true}).inputValue(),'\\newtheorem*{observation}{Observation}');
    await page.getByRole('combobox',{name:'Number this theorem',exact:true}).selectOption('yes');await page.getByRole('button',{name:'Save definition',exact:true}).click();assert.equal(await page.locator('.command-row').count(),2);
  });
  await check('Existing raw definitions can be edited and removed without altering adjacent setup',async()=>{
    const row=page.locator('.command-row').filter({has:page.locator('code',{hasText:'observation'})});await row.getByRole('button',{name:'Edit',exact:true}).click();await page.getByRole('textbox',{name:'LaTeX definition',exact:true}).fill('\\newtheorem{observation}[theorem]{Observation and example}');await page.getByRole('button',{name:'Save definition',exact:true}).click();
    const before=await page.evaluate(()=>value.preamble);await row.getByRole('button',{name:'Remove',exact:true}).click();assert.equal(await page.evaluate(()=>value.preamble),before.replace('\\newtheorem{observation}[theorem]{Observation and example}',''));assert.equal(await page.locator('.command-row').count(),1);
  });
  await check('Modal traps boundary Tab focus and Escape cancels without changing text',async()=>{
    await page.getByRole('button',{name:'+ Command',exact:true}).click();await page.getByRole('button',{name:'Close definition dialog',exact:true}).focus();await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Cancel');await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Close definition dialog');
    const before=await page.evaluate(()=>JSON.stringify(value));await page.keyboard.press('Escape');assert.equal(await page.locator('.command-dialog').count(),0);assert.equal(await page.evaluate(()=>JSON.stringify(value)),before);
  });
  await check('A stale source snapshot blocks definition saving and leaves later note content intact',async()=>{
    await page.locator('.command-row').getByRole('button',{name:'Edit',exact:true}).click();await page.getByRole('textbox',{name:'LaTeX definition',exact:true}).fill('\\newcommand{\\corr}[1]{#1}');await page.evaluate(()=>{value.source='A later note edit'});await page.getByRole('button',{name:'Save definition',exact:true}).click();assert.match(await page.locator('.command-error').textContent(),/note changed/);assert.equal(await page.evaluate(()=>value.source),'A later note edit');await page.getByRole('button',{name:'Cancel',exact:true}).click();
  });
  await check('Inline status guards a stale remove action and PDF mode hides Commands',async()=>{
    await page.evaluate(()=>{value.source='Other change'});await page.locator('.command-row').getByRole('button',{name:'Remove',exact:true}).click();assert.match(await page.evaluate(()=>window.errors.at(-1)),/note changed/);assert.equal(await page.locator('.command-row').count(),1);
    await page.evaluate(()=>{value.mode='pdf';panel.refresh()});assert.equal(await page.locator('.commands-panel').isVisible(),false);await page.evaluate(()=>{value.mode='live';panel.refresh()});assert.equal(await page.locator('.commands-panel').isVisible(),true);
  });
  await page.getByRole('button',{name:'+ Theorem',exact:true}).click();await page.screenshot({path:path.join(output,'theorem-builder.png')});assert.deepEqual(errors,[]);
}catch(error){checks.push({name:'failure',ok:false,error:error.stack});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally{fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');await browser.close();await new Promise(resolve=>server.close(resolve));}
