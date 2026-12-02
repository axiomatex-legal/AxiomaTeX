import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Full application preset interactions in Chromium with its real PDFLaTeX
 * worker and browser vault persistence. This does not exercise Windows dialogs. */
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';import {createRequire} from 'node:module';
import {createBeamerDeck,updateBeamerFrame,BEAMER_STYLE_PRESETS} from '../app/src/main/assets/beamer-model.mjs';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),out=path.resolve(process.env.AXIOM_BEAMER_PRESETS_UI_OUTPUT||path.join(project,'tests/v21-beamer-presets-ui'));
fs.mkdirSync(out,{recursive:true});const errors=[],checks=[],missing=[];
let deck=createBeamerDeck({title:'Preset comparison'});deck=updateBeamerFrame(deck.source,deck.beamer,deck.beamer.frames[1].id,String.raw`\begin{block}{A theorem}Every style keeps $E=mc^2$.\end{block}`);deck.source=deck.source.replace('% AXIOMATEX BEAMER SETTINGS END','\\newcommand{\\SavedMacro}{Preserved}\n% AXIOMATEX BEAMER SETTINGS END');
const vault={schemaVersion:1,notes:[{id:'note-example',title:'Research note',source:'',updatedAt:'2026-09-27'}, {id:'deck-example',title:'Preset comparison',...deck,updatedAt:'2026-09-27'}],activeId:'note-example',settings:{fontSize:21,preamble:''}};
const server=http.createServer((req,res)=>{const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname),file=path.resolve(assets,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){missing.push(pathname);res.writeHead(404);res.end();return;}res.setHeader('content-type',({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.otf':'font/otf','.ttf':'font/ttf','.woff2':'font/woff2','.png':'image/png','.json':'application/json','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser,page;
try{
  browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
  page=await browser.newPage({viewport:{width:1440,height:950}});page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const url=route.request().url();url.startsWith(origin)||/^(?:data|blob):/.test(url)?route.continue():route.abort();});
  await page.addInitScript(vault=>{if(!localStorage.getItem('axiom-vault-v1'))localStorage.setItem('axiom-vault-v1',JSON.stringify(vault));},vault);
  await page.goto(origin);await page.waitForFunction(()=>!!window.AxiomWorkspace);await page.locator('#workspace-mode-beamer').click();
  const settings=page.locator('.beamer-slide-settings'),cards=settings.locator('.beamer-style-preset');
  async function ready(){await page.waitForFunction(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')?.controller.getSession();return s?.error||s?.result?.signature===s?.signature;},null,{timeout:150000});assert.equal(await page.evaluate(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession().error),'');await page.waitForFunction(()=>AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides')?.controller.isReady(),null,{timeout:30000});}
  async function check(name,fn){await fn();checks.push({name,ok:true});console.log('PASS '+name);}
  const snapshot=()=>page.evaluate(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession();return{source:s.note.source,settings:s.parsed.settings,frames:s.parsed.frames.map(f=>[f.id,f.source]),result:!!s.result?.pdf?.length}});
  await ready();
  await check('Appearance starts collapsed; every preset has a real slide preview',async()=>{
    assert.equal(await settings.getAttribute('open'),null);await settings.locator('summary').click();assert.equal(await cards.count(),BEAMER_STYLE_PRESETS.length);
    await page.waitForFunction(()=>[...document.querySelectorAll('.beamer-style-preset img')].every(image=>image.complete&&image.naturalWidth>100));
  });
  const initial=await snapshot();
  for(const preset of BEAMER_STYLE_PRESETS)await check(preset.name+' applies with one click and compiles without changing any frame',async()=>{
    await settings.locator('[data-preset="'+preset.id+'"]').click();await ready();const after=await snapshot();
    assert.equal(after.settings.theme,preset.id);assert.equal(after.settings.themeStyle,'classic');assert.ok(after.source.includes('\\newcommand{\\SavedMacro}{Preserved}'));assert.deepEqual(after.frames,initial.frames);assert.ok(after.result);
    assert.equal(await settings.locator('.beamer-style-preset[aria-pressed=true]').count(),1);assert.equal(await settings.locator('[data-preset="'+preset.id+'"]').getAttribute('aria-pressed'),'true');
  });
  await page.screenshot({path:path.join(out,'presentation-presets.png')});
  await check('Color customization stays available and switches off classic design',async()=>{
    await settings.getByLabel('Slide background',{exact:true}).fill('#24313b');await settings.getByRole('button',{name:'Recompile with these slide appearance settings',exact:true}).click();await ready();const after=await snapshot();assert.equal(after.settings.paperColor,'#24313b');assert.equal(after.settings.themeStyle,'custom');assert.deepEqual(after.frames,initial.frames);assert.equal(await settings.getAttribute('open'),null);
  });
  await check('Failed saving leaves the prior style and frames intact',async()=>{
    const before=await snapshot();await settings.locator('summary').click();await page.evaluate(()=>{const s=AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession();window.originalSave=s.store.save;s.store.save=()=>false;});await settings.locator('[data-preset=Madrid]').click();assert.equal((await snapshot()).source,before.source);await page.evaluate(()=>{AxiomWorkspace.panes.find(p=>p.state.type==='beamer-slides').controller.getSession().store.save=window.originalSave;});
  });
  await check('Presets fit a narrow pane and reserve space without covering the slide',async()=>{
    await page.setViewportSize({width:930,height:700});await settings.locator('[data-preset=Singapore]').click();await ready();
    const value=await settings.evaluate(el=>{const extras=el.closest('.beamer-preview-extras').getBoundingClientRect(),stage=el.closest('.beamer-preview').querySelector('.beamer-slide-stage').getBoundingClientRect();return {overflow:el.scrollWidth>el.clientWidth+1,overlap:extras.bottom>stage.top+1,stageHeight:stage.height};});assert.equal(value.overflow,false);assert.equal(value.overlap,false);assert.ok(value.stageHeight>140);await page.screenshot({path:path.join(out,'presets-narrow.png')});
  });
  await check('Chosen style survives restart while Note Taking opens first',async()=>{
    await page.reload();await page.waitForFunction(()=>!!window.AxiomWorkspace);assert.equal(await page.evaluate(()=>AxiomWorkspace.getMode()),'notes');await page.locator('#workspace-mode-beamer').click();await ready();assert.equal((await snapshot()).settings.theme,'Singapore');assert.equal((await snapshot()).settings.themeStyle,'classic');
  });
  assert.deepEqual(errors,[]);assert.deepEqual(missing.filter(p=>p!=='/favicon.ico'),[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({ok:true,checks,errors,missing},null,2));
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({ok:false,checks,errors,missing,error:error.stack},null,2));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
