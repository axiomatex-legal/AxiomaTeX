// Browser-only UI checks; Native is an in-page mock and no OCR request leaves
// this process. Set AXIOM_BROWSER_SETUP to an optional browser-launch helper
// exporting prepareBrowserRuntime(), or install Playwright's normal Chromium.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ? path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright-core') : 'playwright');
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(process.argv[2] || path.join(project, 'tests/image-workflow-browser'));
const fixture = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app/src/main/assets/image-workflow.css"><style>body{font:16px Arial;background:#fffefa;margin:24px}#live,textarea{display:block;border:1px solid #ccc;margin:20px;padding:20px;min-height:100px;width:80%}[hidden]{display:none!important}</style></head><body><main id="root"><div id="live" contenteditable="true">Note source</div><textarea id="source">Note source</textarea></main><script type="module">
import {createImageWorkflow} from '/app/src/main/assets/image-workflow.mjs';
window.ctx={noteId:'note-1',vaultToken:'vault-1',source:'Note source',preamble:'',mode:'live',caret:{start:4,end:4},custom:'preserve-me'};
window.calls=[];window.config={configured:false,remembered:false,available:true,storage:'none'};
window.Native={
ocrStatus:async()=>({...window.config}),
configureOCR:async({remember})=>{calls.push({kind:'configure',remember});window.config={configured:true,remembered:remember,available:true,storage:remember?'encrypted':'session'};return {ok:true};},
clearOCR:async()=>{calls.push({kind:'clear'});window.config={configured:false,remembered:false,available:true,storage:'none'};return {ok:true};},
importAttachment:async(payload)=>{calls.push({kind:'save',payload});if(window.holdSave)await new Promise(resolve=>window.resolveSave=resolve);return {ok:true,path:'attachments/fixture-image.png',name:'fixture-image.png'};},
recognizeImage:async(payload)=>{calls.push({kind:'recognize',payload});if(window.holdOCR)await new Promise(resolve=>window.resolveOCR=resolve);return window.ocrError?{ok:false,error:'Mock recognition unavailable'}:{ok:true,latex:'$$E=mc^2$$',format:'latex',confidence:0.9};}
};
const live=document.getElementById('live'),source=document.getElementById('source');
live.addEventListener('paste',event=>{calls.push({kind:'plain-paste',text:event.clipboardData.getData('text/plain')});event.preventDefault();});
window.flow=createImageWorkflow({root:document.getElementById('root'),liveElement:live,sourceElement:source,getContext:()=>({...window.ctx}),insertSource:async(text,options)=>{calls.push({kind:'insert',text,options});if(options.context.source!==ctx.source||options.context.vaultToken!==ctx.vaultToken)return false;ctx.source+=text;return true;},onAttachmentsChanged:async(detail)=>calls.push({kind:'attachment',detail}),toast:text=>calls.push({kind:'toast',text})});
window.fixtureFile=async(type='image/png')=>{const canvas=document.createElement('canvas');canvas.width=96;canvas.height=48;const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,96,48);c.fillStyle='#000';c.font='20px serif';c.fillText('E = mc²',5,30);return new File([await new Promise(resolve=>canvas.toBlob(resolve,type))],type==='image/webp'?'figure.webp':'figure.png',{type});};
window.openFixture=async(type)=>{flow.open(await fixtureFile(type));};
window.ready=true;
</script></body></html>`;

const server = http.createServer(async (request, response) => {
  try {
    if (request.url === '/fixture') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(fixture); return; }
    const relative = new URL(request.url, 'http://localhost').pathname.slice(1);
    const full = path.resolve(project, relative);
    if (!full.startsWith(project + path.sep)) { response.statusCode = 403; response.end(); return; }
    response.setHeader('Content-Type', full.endsWith('.mjs') ? 'text/javascript; charset=utf-8' : full.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/octet-stream');
    response.end(await readFile(full));
  } catch { response.statusCode = 404; response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
const checks = [];
try {
  const options = process.env.AXIOM_BROWSER_SETUP ? await (await import(pathToFileURL(process.env.AXIOM_BROWSER_SETUP))).prepareBrowserRuntime() : {headless: true};
  browser = await chromium.launch(options);
  const page = await browser.newPage({viewport: {width: 1100, height: 920}});
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const base = `http://127.0.0.1:${server.address().port}/fixture`;
  const button = name => page.locator(`[data-iw="${name}"]`);
  const calls = () => page.evaluate(() => calls);
  const reset = async () => { await page.goto(base); await page.waitForFunction(() => window.ready); };
  const chooseImage = async type => { await page.evaluate(type => openFixture(type), type); await button('keep').waitFor({state: 'visible'}); await page.waitForFunction(() => !document.querySelector('[data-iw="keep"]').disabled); };
  const configuredConsent = async () => {
    await page.evaluate(() => config={configured:true,remembered:false,available:true,storage:'session'});
    await button('convert').click(); await page.waitForFunction(() => !document.querySelector('[data-iw="recognize"]').disabled);
  };
  await mkdir(output, {recursive: true});

  await reset(); await chooseImage();
  assert.equal((await calls()).length, 0);
  assert.equal(await page.locator('dialog').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
  await page.screenshot({path: path.join(output, 'keep-or-convert.png')});
  await button('caption').fill('Energy & 50%'); await button('keep').click(); await page.locator('dialog').waitFor({state: 'hidden'});
  let records = await calls(), insertion = records.find(item => item.kind === 'insert');
  assert.equal(records.filter(item => item.kind === 'save').length, 1);
  assert.ok(insertion.text.includes('\\centering'));
  assert.ok(insertion.text.includes('\\caption{Energy \\& 50\\%}'));
  assert.equal(insertion.options.ensureGraphics, true);
  assert.deepEqual(insertion.options.context.caret, {start: 4, end: 4});
  assert.equal(insertion.options.context.custom, 'preserve-me');
  checks.push('Opaque choice dialog; no implicit save or network; centered figure with literal caption; complete caret context retained.');

  await reset(); await chooseImage(); await button('cancel').click();
  assert.deepEqual(await calls(), []);
  checks.push('Cancel before insertion creates no attachment and sends no image.');

  await reset(); await chooseImage(); await button('convert').click();
  await page.waitForFunction(() => document.querySelector('[data-iw="ocr-status"]').textContent.includes('Configure your'));
  assert.equal(await button('recognize').isDisabled(), true);
  await button('settings').click(); await button('app-id').fill('fixture-id'); await button('app-key').fill('fixture-secret'); await button('remember').check();
  await button('save-settings').click(); await page.waitForFunction(() => !document.querySelector('[data-iw="recognize"]').disabled);
  assert.deepEqual((await calls()).map(item => item.kind), ['configure']);
  await button('caption').fill('Recognized energy'); await button('recognize').click(); await button('insert-latex').waitFor({state: 'visible'});
  records = await calls(); assert.equal(records.filter(item => item.kind === 'recognize').length, 1); assert.equal(records.filter(item => item.kind === 'save').length, 0);
  assert.equal(records.find(item => item.kind === 'recognize').payload.consent, true);
  assert.equal(await button('latex').inputValue(), '$$E=mc^2$$');
  await button('latex').fill('\\[E=mc^{2}+\\delta E\\]');
  await page.screenshot({path: path.join(output, 'review-recognized-latex.png')});
  await button('insert-latex').click(); await page.locator('dialog').waitFor({state: 'hidden'});
  records = await calls(); insertion = records.find(item => item.kind === 'insert');
  assert.ok(insertion.text.includes('% Original image: attachments/fixture-image.png'));
  assert.ok(insertion.text.includes('\\delta E')); assert.ok(insertion.text.includes('Recognized energy'));
  assert.equal(insertion.options.kind, 'latex'); assert.equal(insertion.options.ensureGraphics, false);
  checks.push('Saving credentials does not send an image; sending needs explicit consent; recognized LaTeX stays editable and is not saved or inserted until review is confirmed.');

  await reset(); await chooseImage(); await configuredConsent();
  await page.evaluate(() => { holdOCR=true; }); await button('recognize').click(); await page.waitForFunction(() => typeof window.resolveOCR === 'function');
  await page.evaluate(() => { ctx.noteId='another-note'; resolveOCR(); });
  await page.waitForFunction(() => document.querySelector('[data-iw="status"]').textContent.includes('note or vault changed'));
  assert.equal((await calls()).filter(item => ['save', 'insert'].includes(item.kind)).length, 0);
  checks.push('An OCR result cannot enter a different note after an asynchronous note switch.');

  await reset(); await chooseImage(); await page.evaluate(() => { ctx.source+=' edited elsewhere'; });
  await button('keep').click();
  assert.equal((await calls()).filter(item => ['save', 'insert'].includes(item.kind)).length, 0);
  checks.push('Source edits in another pane invalidate the captured caret before attachment writing.');

  await reset(); await chooseImage(); await page.evaluate(() => { holdSave=true; });
  await button('keep').click(); await page.waitForFunction(() => typeof window.resolveSave === 'function');
  await page.evaluate(() => { ctx.vaultToken='another-vault'; resolveSave(); });
  await page.waitForFunction(() => document.querySelector('[data-iw="status"]').textContent.includes('note or vault changed'));
  records = await calls(); assert.equal(records.filter(item => item.kind === 'insert').length, 0);
  assert.equal(records.find(item => item.kind === 'attachment').detail.vaultToken, 'vault-1');
  checks.push('A completed attachment write is reported to its original vault, while a vault switch prevents insertion into another vault.');

  await reset(); await chooseImage(); await configuredConsent();
  await page.evaluate(() => { holdOCR=true; }); await button('recognize').click(); await page.waitForFunction(() => typeof window.resolveOCR === 'function');
  await button('cancel').click(); await page.evaluate(() => resolveOCR());
  await page.waitForTimeout(50);
  assert.equal(await page.locator('dialog').isVisible(), false);
  assert.equal((await calls()).filter(item => ['save', 'insert'].includes(item.kind)).length, 0);
  checks.push('Cancel during recognition discards a late result without attachment creation or insertion.');

  await reset(); await chooseImage(); await configuredConsent(); await page.evaluate(() => { ocrError=true; });
  await button('recognize').click(); await page.waitForFunction(() => document.querySelector('[data-iw="status"]').textContent.includes('Mock recognition unavailable'));
  await button('back').click(); await button('keep').click(); await page.locator('dialog').waitFor({state: 'hidden'});
  assert.equal((await calls()).filter(item => item.kind === 'insert').length, 1);
  checks.push('A service failure leaves a clear path to keeping the image locally.');

  await reset();
  await page.evaluate(async () => { const dt=new DataTransfer();dt.items.add(await fixtureFile());document.getElementById('live').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})); });
  await button('keep').waitFor({state: 'visible'});
  assert.equal((await calls()).filter(item => item.kind === 'plain-paste').length, 0);
  await button('cancel').click();
  await page.evaluate(() => { const dt=new DataTransfer();dt.setData('text/plain','ordinary text');document.getElementById('live').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})); });
  assert.equal((await calls()).find(item => item.kind === 'plain-paste').text, 'ordinary text');
  checks.push('Image paste is intercepted before the editor text handler; ordinary text paste is unchanged.');

  await reset(); await chooseImage('image/webp'); await button('keep').click(); await page.locator('dialog').waitFor({state: 'hidden'});
  records = await calls(); const payload=records.find(item => item.kind === 'save').payload;
  assert.equal(Buffer.from(payload.base64, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.match(payload.name, /\.png$/);
  checks.push('A WebP upload is decoded and converted to real PNG before the native attachment call.');

  await reset();
  await page.evaluate(async () => {
    const canvas=document.createElement('canvas'); canvas.width=1600; canvas.height=1200;
    const context=canvas.getContext('2d'), data=context.createImageData(canvas.width,canvas.height);let seed=127;
    for(let index=0;index<data.data.length;index+=4){for(let component=0;component<3;component++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data.data[index+component]=seed>>>24;}data.data[index+3]=255;}
    context.putImageData(data,0,0);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    window.originalLargeBytes=blob.size;flow.open(new File([blob],'large-scan.png',{type:'image/png'}));
  });
  await button('keep').waitFor({state: 'visible'});await page.waitForFunction(() => !document.querySelector('[data-iw="keep"]').disabled);
  assert.ok(await page.evaluate(() => originalLargeBytes) > 2_000_000);
  await configuredConsent(); await button('recognize').click();await button('insert-latex').waitFor({state: 'visible'});
  records=await calls();const largePayload=records.find(item=>item.kind==='recognize').payload;
  assert.ok(largePayload.base64.length<=1_990_000);assert.equal(largePayload.mime,'image/jpeg');
  assert.equal(records.filter(item=>item.kind==='save').length,0);
  checks.push('Large recognition images are re-encoded below the Mathpix payload limit while the original is retained for later attachment saving.');

  await reset(); await page.evaluate(() => flow.open(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'],'fake.svg',{type:'image/svg+xml'})));
  await page.waitForFunction(() => document.querySelector('[data-iw="status"]').textContent.includes('Choose a valid PNG'));
  assert.equal((await calls()).length, 0);
  checks.push('Unsupported image content is rejected locally before native storage or network calls.');

  assert.deepEqual(errors, []);
  const report = {passed: true, browser: await browser.version(), nativeBridge: 'mocked', externalOCRRequests: 0, checks, pageErrors: errors};
  await writeFile(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} finally {
  await browser?.close(); await new Promise(resolve => server.close(resolve));
}
