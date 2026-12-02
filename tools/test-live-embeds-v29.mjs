/** Real browser regression for editable embed boundaries and exact source
 * offsets in syntax/find/gutters. Uses production editor and embed modules. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright-core'));
const project=fileURLToPath(new URL('../',import.meta.url));
const assets=path.resolve(process.env.AXIOMA_TEST_ASSETS||path.join(project,'app/src/main/assets'));
const output=path.resolve(process.env.AXIOMA_LIVE_EMBEDS_OUTPUT||path.join(project,'tests/v29-live-embeds'));fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/editor-gutters.css"><style>body{font:16px sans-serif}.editor-scroll{position:relative;width:720px;height:640px;overflow:auto}.live-editor{white-space:pre-wrap;line-height:26px;min-height:600px;padding:20px}.source-editor{display:none}[hidden]{display:none!important}</style><button id="outside">Outside editor</button><div class="editor-scroll"><textarea class="source-editor"></textarea><div class="live-editor" contenteditable="true" spellcheck="false"></div></div><script type="module">
import {LiveEditor} from '/editor.mjs';
import {createEditorGutters} from '/editor-gutters.mjs';
import {createEmbedCard} from '/embed-ui.mjs';
import {createEmbedResolver} from '/embed-model.mjs';
window.changes=[];
window.resolver=createEmbedResolver({notes:[{id:'target',title:'Target',source:'Embedded target line 1\nEmbedded target line 2'}]});
window.editor=new LiveEditor(document.querySelector('.live-editor'),{onChange:(source,details)=>changes.push({source,details}),onNeedRender:()=>{},getEmbedContext:()=>({resolver,noteId:'owner'}),renderEmbed:(doc,{token,rendered,onSource})=>createEmbedCard(doc,{reference:token.embed,resolved:token.resolved,rendered,onSource})});
window.gutters=createEditorGutters({sourceElement:document.querySelector('textarea'),liveEditor:editor,viewport:document.querySelector('.editor-scroll'),getMode:()=> 'live'});
window.setSource=(source,position=source.length)=>{document.querySelector('#outside').focus();changes.length=0;editor.setSource(source);editor.el.focus();editor.restore({start:position,end:position});};
window.capture=()=>({source:editor.source,serialized:editor.serialize(),selection:editor.selection(),gutter:[...document.querySelectorAll('.editor-gutter-number')].map(n=>({line:Number(n.dataset.line),start:Number(n.dataset.sourceStart)})),commands:[...(CSS.highlights.get('axioma-latex-command')||[])].map(r=>r.toString()),find:[...(CSS.highlights.get('axioma-latex-find')||[])].map(r=>r.toString()),embedCount:editor.el.querySelectorAll('[data-embed-source]').length,changes});
window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff':'font/woff','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:process.env.AXIOM_TEST_CHROMIUM||'/tmp/axioma27-browser/chrome-headless-shell-linux64/chrome-headless-shell',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1100,height:850}}),checks=[],errors=[];page.on('pageerror',error=>errors.push(error.stack));
const check=async(name,run)=>{await run();checks.push({name,ok:true});console.log('PASS '+name);};
const set=(source,position=source.length)=>page.evaluate(({source,position})=>setSource(source,position),{source,position});
const capture=()=>page.evaluate(()=>window.capture());
const exact=async(source,position)=>{const value=await capture();assert.equal(value.source,source);assert.equal(value.serialized,source);if(position!==undefined)assert.deepEqual(value.selection,{start:position,end:position});return value;};
const ref='![[Target]]{pdf=omit}';
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  await check('Enter after an embed-only document keeps its source, new line, caret and undo/redo',async()=>{
    await set(ref);await page.keyboard.press('Control+End');await exact(ref,ref.length);
    await page.keyboard.press('Enter');const entered=await exact(ref+'\n',ref.length+1);
    assert.deepEqual(entered.changes.at(-1).details.sourceEdit,{start:ref.length,end:ref.length,text:'\n'});
    await page.keyboard.insertText('😀 next');await exact(ref+'\n😀 next',ref.length+8);
    await page.keyboard.press('Control+z');await exact(ref+'\n');
    await page.keyboard.press('Control+z');await exact(ref,ref.length);
    await page.keyboard.press('Control+y');await exact(ref+'\n',ref.length+1);
    assert.equal((await capture()).embedCount,1);
  });
  await check('A final embed after prose stays after that prose on Enter, including repeated newlines',async()=>{
    const source='Before\n'+ref;await set(source);await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');await page.keyboard.press('Enter');await page.keyboard.insertText('After');
    await exact(source+'\n\nAfter',source.length+7);assert.equal((await capture()).embedCount,1);
  });
  await check('Enter immediately after a middle embed changes only its exact boundary',async()=>{
    const source='Before\n'+ref+'\nAfter',position=7+ref.length;await set(source,position);
    await page.keyboard.press('Enter');await page.keyboard.insertText('New');
    await exact(source.slice(0,position)+'\nNew'+source.slice(position),position+4);
  });
  await check('Protected full-document preamble and postlude survive end navigation, Enter and typing',async()=>{
    const preamble='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n',postlude='\\end{document}';
    const source=preamble+ref+'\n'+postlude,position=preamble.length+ref.length+1;
    await set(source,position);await page.keyboard.press('Control+End');await exact(source,position);
    await page.keyboard.press('Enter');await page.keyboard.insertText('😀');
    await exact(preamble+ref+'\n\n😀'+postlude,position+3);
    await page.keyboard.press('Control+z');await page.keyboard.press('Control+z');await exact(source);
  });
  await check('Arrow keys cross an atomic embed without changing source or selecting its control labels',async()=>{
    await set(ref);await page.keyboard.press('Control+Home');await exact(ref,0);
    await page.keyboard.press('ArrowRight');await exact(ref,ref.length);
    await page.keyboard.press('ArrowLeft');await exact(ref,0);
    await page.keyboard.press('Control+End');await page.keyboard.press('Shift+ArrowLeft');
    assert.equal(await page.evaluate(()=>editor.selectedText()),ref);await exact(ref);
  });
  await check('Adjacent embed cards retain an editable exact-source boundary',async()=>{
    const source=ref+ref;await set(source,ref.length);
    await page.keyboard.press('Enter');await page.keyboard.insertText('Between');
    await exact(ref+'\nBetween'+ref,ref.length+8);assert.equal((await capture()).embedCount,2);
    await page.keyboard.press('Control+z');await page.keyboard.press('Control+z');await exact(source);
  });
  await check('Syntax, find, and gutters retain source offsets after a multiline embed card',async()=>{
    const source='Before\n'+ref+'\n\\unknowncmd{after}\nLast';await set(source);
    await page.waitForFunction(()=>[...(CSS.highlights.get('axioma-latex-command')||[])].some(range=>range.toString()==='\\unknowncmd'));
    const value=await exact(source);assert.deepEqual(value.commands,['\\unknowncmd']);
    assert.deepEqual(value.gutter,[{line:1,start:0},{line:2,start:7},{line:3,start:29},{line:4,start:48}]);
    await page.evaluate(()=>{const start=editor.source.indexOf('unknowncmd');editor.el.dispatchEvent(new CustomEvent('axioma-editor-find',{detail:{matches:[{start,end:start+10}],current:0}}));});
    await page.waitForFunction(()=>[...(CSS.highlights.get('axioma-latex-find-current')||[])].some(range=>range.toString()==='unknowncmd'));
    const selected=await exact(source);assert.equal(selected.embedCount,1);
    await page.evaluate(()=>editor.el.dispatchEvent(new CustomEvent('axioma-editor-find',{detail:{matches:[{start:7,end:28}],current:0}})));
    await page.waitForFunction(()=>document.querySelector('.embed-card').classList.contains('axioma-find-current'));
  });
  await check('Synthetic caret line boxes never enter copied source or create gutter line numbers',async()=>{
    const source='Before\n'+ref+'\n\n';await set(source);await page.keyboard.press('Control+a');
    assert.equal(await page.evaluate(()=>editor.selectedText()),source);
    await page.keyboard.press('ArrowRight');await exact(source,source.length);
    await page.waitForFunction(()=>document.querySelectorAll('.editor-gutter-number').length===4);
    assert.deepEqual((await capture()).gutter.map(item=>item.line),[1,2,3,4]);
    await page.keyboard.insertText('x');await exact(source+'x',source.length+1);
  });
  await page.screenshot({path:path.join(output,'embed-editor.png')});assert.deepEqual(errors,[]);
} catch(error) {checks.push({name:'failure',ok:false,error:error.stack,state:await capture()});await page.screenshot({path:path.join(output,'failure.png')});throw error;}
finally {fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
