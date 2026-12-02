import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
/** Exact event provenance protects anchored cards around repeated source. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{chromium}=loadPlaywright();
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets');
const html=String.raw`<!doctype html><textarea id="source"></textarea><script type="module">import{bindTextareaAssist}from'/editor-assist.mjs';window.source=document.querySelector('#source');window.assist=bindTextareaAssist(source);window.events=[];window.previous='';source.addEventListener('input',event=>{events.push({before:previous,after:source.value,edit:event.axiomaSourceEdit||null,frozen:event.axiomaSourceEdit?Object.isFrozen(event.axiomaSourceEdit):false,writable:Object.getOwnPropertyDescriptor(event,'axiomaSourceEdit')?.writable});previous=source.value;});window.set=(value,start=value.length,end=start)=>{source.value=previous=value;events=[];source.readOnly=false;source.focus();source.setSelectionRange(start,end);assist.reset();};window.ready=true;</script>`;
const server=http.createServer((request,response)=>{if(request.url==='/'){response.setHeader('Content-Type','text/html');response.end(html);return;}const file=path.resolve(assets,'.'+new URL(request.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){response.writeHead(404);response.end();return;}response.setHeader('Content-Type','text/javascript');fs.createReadStream(file).pipe(response);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage(),errors=[],checks=[];page.on('pageerror',error=>errors.push(error.stack));
const set=(value,start=value.length,end=start)=>page.evaluate(({value,start,end})=>window.set(value,start,end),{value,start,end});
const verify=async(name,expected)=>{const events=await page.evaluate(()=>window.events);assert.equal(events.length,expected.length);for(let index=0;index<events.length;index++){const event=events[index];assert.deepEqual(event.edit,expected[index]);assert.equal(event.frozen,true);assert.equal(event.writable,false);assert.equal(event.before.slice(0,event.edit.start)+event.edit.text+event.before.slice(event.edit.end),event.after);}checks.push({name,ok:true});console.log('PASS '+name);};
try {
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  await set('aaaaaa',3);await page.keyboard.type('{');await verify('Pair insertion records the actual location inside identical surrounding text',[{start:3,end:3,text:'{}'}]);
  await page.keyboard.type('}');await verify('Skipping a generated closer emits no source edit',[{start:3,end:3,text:'{}'}]);
  const opening=String.raw`\begin{equation}`;await set(opening);await page.keyboard.press('Enter');await verify('Generated environment Enter carries its complete inserted source',[{start:opening.length,end:opening.length,text:'\n  \n\\end{equation}'}]);
  await set('aaaaaa',3);await page.keyboard.type('$$');await page.keyboard.press('Backspace');await verify('Dollar promotion and empty-pair deletion use exact pre-edit spans',[{start:3,end:3,text:'$$'},{start:3,end:5,text:'$$$$'},{start:3,end:7,text:''}]);
  await set('a\nb',0,3);await page.keyboard.press('Tab');await verify('Block indentation records a single exact replacement',[{start:0,end:3,text:'  a\n  b'}]);
  await set('aaaa',0,99999);await page.keyboard.type('{');await verify('Native selection clamping produces bounded source offsets',[{start:0,end:4,text:'{aaaa}'}]);
  await set('safe',2);await page.evaluate(()=>{source.readOnly=true;});await page.keyboard.type('{');assert.deepEqual(await page.evaluate(()=>events),[]);assert.equal(await page.inputValue('#source'),'safe');checks.push({name:'Read-only assistance emits no edit',ok:true});
  assert.deepEqual(errors,[]);
  const output=path.join(project,'tests/v27-editor-assist-provenance');fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({checks,errors},null,2)+'\n');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
