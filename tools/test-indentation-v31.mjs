/** Full application editor checks: production Source/Live, shortcut manager,
 * source guards and undo. Native persistence is an in-memory test vault, and
 * compiler initialization is held so this suite claims no PDF compilation. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';

const {chromium}=loadPlaywright(),project=fileURLToPath(new URL('../',import.meta.url));
const assets=path.resolve(process.env.AXIOMA_TEST_ASSETS||path.join(project,'app/src/main/assets'));
const output=path.resolve(process.env.AXIOM_INDENTATION_OUTPUT||path.join(project,'tests/v31-indentation'));
fs.mkdirSync(output,{recursive:true});
const sourceHashes=Object.fromEntries(['snippets.mjs','shortcut-manager.mjs','editor.mjs','editor-assist.mjs'].map(name=>[name,createHash('sha256').update(fs.readFileSync(path.join(assets,name))).digest('hex')]));
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.woff':'font/woff'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  // These assets are fetched before the held worker boots; do not load 50 MB
  // of TeX data for tests that deliberately exercise editing before readiness.
  if(pathname.endsWith('/tex-bundle.bin')){res.end(Buffer.alloc(0));return;}
  if(pathname.endsWith('/tex-index.json')){res.setHeader('Content-Type','application/json');res.end('{}');return;}
  const file=path.resolve(assets,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1280,height:900}}),checks=[],errors=[];
page.on('pageerror',error=>errors.push(error.stack||String(error)));
page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
await page.addInitScript(()=>{
  const OriginalWorker=window.Worker;
  window.Worker=class extends EventTarget {
    constructor(url,options){super();if(!String(url).includes('swiftlatexpdftex.js'))return new OriginalWorker(url,options);}
    postMessage(){} terminate(){}
  };
  const info={id:'indentation-vault',name:'Indentation test vault',token:'indentation:1',legacy:false};
  let raw=JSON.stringify({schemaVersion:1,notes:[{id:'indent-note',title:'Indentation regression',source:'  ',updatedAt:'2026-10-04T00:00:00Z'}],activeId:'indent-note',settings:{fontSize:18,preamble:'',workspace:{orientation:'horizontal',panes:[{id:'indent-pane',type:'note',noteId:'indent-note',mode:'source',size:1,zoom:1}]}}});
  window.Native={vaultInfo:()=>info,readVault:()=>raw,saveVault:(value,token)=>{if(token!==info.token)return false;raw=value;return true;},
    listVaults:async()=>({current:info,recent:[info]}),listFonts:async()=>({ok:true,fonts:[]}),
    ensurePackages:async()=>({ok:true,requested:[],errors:[],texResources:[]}),onExport:()=>{},onImport:()=>{},
    readAttachments:async()=>({ok:true,files:[]}),exportFile:async()=>({ok:false,canceled:true})};
});
const pane=()=>page.locator('.workspace-pane').first(),id=name=>pane().locator('[data-id="'+name+'"]');
const value=()=>page.evaluate(()=>AxiomWorkspace.panes[0].controller.getSource());
const set=async(mode,source,start=source.length,end=start)=>{
  await page.evaluate(({mode,source,start,end})=>{
    const p=AxiomWorkspace.panes[0];p.controller.setMode('source');p.controller.setSource(source);p.controller.setMode(mode);
    p.controller.showSourceSelection({documentId:p.controller.getNoteId(),source,start,end});
  },{mode,source,start,end});
};
const insert=async(name)=>{await pane().locator('.shortcut-more').click();await pane().locator('.shortcut-menu:popover-open [data-shortcut-id="'+name+'"]').click();};
const check=async(name,run)=>{if(process.env.AXIOM_INDENTATION_ONLY&&!name.includes(process.env.AXIOM_INDENTATION_ONLY))return;await run();checks.push({name,ok:true});console.log('PASS '+name);};
try {
  await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace?.panes[0]?.controller);
  for(const mode of ['source','live']) {
    await check(mode+': real toolbar keeps spaces, tabs and mixed prefixes on matching environment lines',async()=>{
      for(const prefix of ['    ','\t',' \t  ']) {
        await set(mode,'Before\n'+prefix);await insert('equation-star');
        assert.equal(await value(),'Before\n'+prefix+'\\begin{equation*}\n'+prefix+'\n'+prefix+'\\end{equation*}\n'+prefix);
      }
    });
    await check(mode+': nested multiline selection is wrapped exactly and selected after insertion',async()=>{
      const selected='x &= 1\\\\\n\t y &= 2',source='\\begin{proof}\n  \t'+selected+'\n\\end{proof}',start=source.indexOf(selected);
      await set(mode,source,start,start+selected.length);await insert('align-star');
      const expected=source.slice(0,start)+'\\begin{align*}\n  \t'+selected+'\n  \t\\end{align*}\n  \t'+source.slice(start+selected.length);
      assert.equal(await value(),expected);
      const picked=await page.evaluate(()=>{const p=AxiomWorkspace.panes[0];return p.controller.getMode()==='source'?p.body.querySelector('[data-id="source-editor"]').value.slice(p.body.querySelector('[data-id="source-editor"]').selectionStart,p.body.querySelector('[data-id="source-editor"]').selectionEnd):document.getSelection().toString();});
      assert.equal(picked,selected);
    });
    await check(mode+': insertion is one undoable edit and redo restores the aligned wrapper',async()=>{
      const source='Before\n\t  ';await set(mode,source);await insert('equation-star');const inserted=await value();
      await page.keyboard.press('Control+z');assert.equal(await value(),source);
      await page.keyboard.press('Control+Shift+z');assert.equal(await value(),inserted);
    });
    await check(mode+': typed begin and command completion retain exact mixed indentation',async()=>{
      const source='\\begin{proof}\n \t \\begin{equation*}';await set(mode,source);await page.keyboard.press('Enter');
      assert.equal(await value(),source+'\n \t   \n \t \\end{equation*}');
      await set(mode,' \t ');await page.keyboard.type('\\begin{alig');
      await page.locator('.editor-command-popup:not([hidden])').waitFor();await page.keyboard.press('Enter');await page.keyboard.press('Enter');
      assert.equal(await value(),' \t \\begin{align}\n \t   \n \t \\end{align}');
    });
    await check(mode+': composing Enter does not generate an environment or change source',async()=>{
      const source='\t \\begin{equation*}';await set(mode,source);
      const prevented=await page.evaluate(()=>{
        const p=AxiomWorkspace.panes[0],el=p.body.querySelector('[data-id="'+(p.controller.getMode()==='source'?'source-editor':'live-editor')+'"]');
        el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
        const key=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true});el.dispatchEvent(key);
        const input=new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true,isComposing:true});el.dispatchEvent(input);
        el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));return {key:key.defaultPrevented,input:input.defaultPrevented};
      });
      assert.deepEqual(prevented,{key:false,input:false});assert.equal(await value(),source);
    });
  }
  await check('custom environment created in the actual dialog inherits context and keeps its saved syntax',async()=>{
    await set('source',' \t ');await pane().locator('.shortcut-more').click();await pane().locator('.shortcut-manage').click();
    const dialog=pane().locator('.shortcut-manager-dialog');await dialog.locator('[data-shortcut-add]').click();
    await dialog.locator('[data-shortcut-label]').fill('Custom quote');await dialog.locator('[data-shortcut-kind]').selectOption('environment');
    await dialog.locator('[data-shortcut-environment]').fill('quote');await dialog.locator('[data-shortcut-placement]').selectOption('primary');
    await dialog.getByRole('button',{name:'Save shortcuts',exact:true}).click();
    const stored=await page.evaluate(()=>AxiomWorkspace.store.current.settings.latexShortcuts.items.find(item=>item.label==='Custom quote'));
    assert.equal(stored.before,'\\begin{quote}\n  ');assert.equal(stored.after,'\n\\end{quote}\n');
    for(const mode of ['source','live']){
      await set(mode,' \t ');await pane().locator('.shortcut-primary [data-shortcut-id="'+stored.id+'"]').click();
      assert.equal(await value(),' \t \\begin{quote}\n \t   \n \t \\end{quote}\n \t ');
    }
    assert.deepEqual(await page.evaluate(id=>AxiomWorkspace.store.current.settings.latexShortcuts.items.find(item=>item.id===id),stored.id),stored);
  });
  await check('Live environment insertion preserves hidden full-document preamble and postlude',async()=>{
    const before='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n',after='\n\\end{document}',source=before+'  \t'+after,at=before.length+3;
    await set('live',source,at);await insert('equation-star');
    assert.equal(await value(),before+'  \t\\begin{equation*}\n  \t\n  \t\\end{equation*}\n  \t'+after);
    await page.keyboard.press('Control+z');assert.equal(await value(),source);
  });
  const screenshotBefore='\\begin{proof}\n \t ';
  await set('source',screenshotBefore+'\n\\end{proof}',screenshotBefore.length);await insert('equation-star');await page.screenshot({path:path.join(output,'source-alignment.png')});
  await check('captured toolbar context rejects a source changed before the click',async()=>{
    await set('source','  old');
    await pane().locator('.shortcut-primary [data-shortcut-id="align"]').dispatchEvent('pointerdown');
    await page.evaluate(()=>AxiomWorkspace.panes[0].controller.setSource('  Newer source'));
    await pane().locator('.shortcut-primary [data-shortcut-id="align"]').dispatchEvent('click');
    assert.equal(await value(),'  Newer source');
  });
  await check('actual note limit refuses a multiline shortcut at 10,000 lines without losing source',async()=>{
    const source='x\n'.repeat(9999)+'  ';await set('source',source);await insert('equation-star');assert.equal(await value(),source);
    assert.match(await pane().innerText(),/note limit|could not be saved/);
  });
  assert.deepEqual(errors,[]);
} catch(error) {
  checks.push({name:'failure',ok:false,error:error.stack,source:await value().catch(()=>null)});
  await page.screenshot({path:path.join(output,'browser-failure.png')});throw error;
} finally {
  fs.writeFileSync(path.join(output,'browser-report.json'),JSON.stringify({date:new Date().toISOString(),assetRoot:assets,sourceHashes,scope:'Actual application editor and shortcut paths; in-memory Native vault; compiler initialization held. No PDF or native filesystem claims.',checks,errors},null,2)+'\n');
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
