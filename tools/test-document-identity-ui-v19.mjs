import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.join(project,'tests/v19-identity');
const html=`<!doctype html><html><head><meta charset="utf-8"></head><body><button id="open">Author & watermark</button><script type="module">
import {createDocumentIdentityUI} from '/document-identity-ui.mjs';
window.current={vaultId:'one',noteId:'note-one',title:'Research note',source:'Body',paperColor:'#ffffff'};window.saved=[];window.messages=[];
window.identity=createDocumentIdentityUI({getContext:()=>window.current,apply:(value,context)=>{window.saved.push({value,context});window.current.documentIdentity=value;return true;},onError:message=>window.messages.push(message)});
document.querySelector('#open').onclick=()=>identity.open();window.ready=true;
</script></body></html>`;
const server=http.createServer(async(req,res)=>{try{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!file.startsWith(assets+path.sep))throw Error('path');res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript');res.end(await fs.readFile(file));}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1000,height:820}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
 await page.locator('#open').click();await page.locator('[data-field="author.enabled"]').check();await page.locator('[data-field="author.names"]').fill('Ada Example');await page.locator('[data-field="watermark.enabled"]').check();await page.locator('[data-field="watermark.text"]').fill('Private research');
 await page.screenshot({path:path.join(output,'author-dialog.png')});
 await page.locator('.document-identity-apply').click();assert.equal(await page.evaluate(()=>saved.length),1);assert.equal(await page.evaluate(()=>saved[0].value.author.names),'Ada Example');
 await page.locator('#open').click();await page.evaluate(()=>current.vaultId='two');await page.locator('.document-identity-apply').click();assert.match(await page.locator('[data-identity-error]').innerText(),/changed/);assert.equal(await page.evaluate(()=>saved.length),1);await page.locator('[data-identity-close]').last().click();
 await page.evaluate(()=>{current={...current,isBeamer:true,title:'Beamer deck',paperColor:'#20282b'};});await page.locator('#open').click();assert.equal(await page.locator('[data-identity-author-section]').isVisible(),false);assert.match(await page.locator('[data-identity-heading]').innerText(),/Presentation/);await page.screenshot({path:path.join(output,'beamer-watermark-dialog.png')});
 await page.setViewportSize({width:420,height:650});await page.locator('summary').filter({hasText:'Watermark style'}).click();await page.locator('[data-field="watermark.colorMode"]').selectOption('manual');await page.locator('[data-color-hex="watermark.color"]').fill('#44aabb');await page.locator('.document-identity-apply').click();assert.equal(await page.evaluate(()=>saved.at(-1).value.watermark.color),'#44aabb');
 assert.deepEqual(errors,[]);const result={authorSaved:true,staleContextRejected:true,beamerAuthorControlsHidden:true,narrowDialogUsable:true,pageErrors:errors};await fs.writeFile(path.join(output,'ui-report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
