import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
import {longRenderDocument} from './render-performance-fixture-v30.mjs';
const {chromium}=loadPlaywright(),project=path.resolve(process.env.AXIOM_RENDER_PROJECT||fileURLToPath(new URL('../',import.meta.url))),assets=path.join(project,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_RENDER_OUTPUT||fileURLToPath(new URL('../tests/v30-render-performance/',import.meta.url))),label=process.env.AXIOM_RENDER_LABEL||'current-browser';fs.mkdirSync(output,{recursive:true});
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset=utf-8><title>Render benchmark</title><body></body>');return;}const file=path.resolve(assets,'.'+pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--disable-dev-shm-usage']});
const context=await browser.newContext(),page=await context.newPage(),rows=[],errors=[],network=[];page.on('pageerror',error=>errors.push(error.stack));
await context.route('**/*',route=>{if(route.request().url().startsWith(origin)||/^(?:data|blob):/.test(route.request().url()))route.continue();else{network.push(route.request().url());route.abort();}});
try{
 await page.goto(origin);await page.evaluate(async()=>{const {Typesetter}=await import('/typesetter.mjs');window.typesetter=new Typesetter();});
 const samples=Math.max(1,Math.min(5,Number(process.env.AXIOM_RENDER_SAMPLES)||1)),cases=[['cold',''],...Array.from({length:samples},(_,i)=>['warm-'+(i+1),'']),...Array.from({length:samples},(_,i)=>['edited-'+(i+1),'Final marker: revised manuscript '+(i+1)+'.'])];
 for(const [name,edit] of cases){
  const source=longRenderDocument({edit});const data=await page.evaluate(async({source,label})=>{
   const {makeNavigableRenderDocument}=await import('/render-document.mjs'),mapAt=performance.now(),mapped=makeNavigableRenderDocument(source),mapMs=performance.now()-mapAt;
   const started=performance.now(),phases=[];let readyMs=null;
   const result=await typesetter.document(mapped,{timeoutMs:120000,incrementalKey:label.startsWith('baseline')?undefined:'long-research',onDocumentReady:()=>{readyMs=performance.now()-started;},onProgress:event=>{phases.push({...event,at:performance.now()-started});}});
   const totalMs=performance.now()-started;if(result.status!==0)throw Error(result.log);
   const doc=await typesetter.openPDF(result.pdf);const pages=doc.numPages;const first=await (await doc.getPage(1)).getTextContent();await doc.destroy();
   return {status:result.status,totalMs,mapMs,readyMs,pages,navigation:!!result.navigation,navigationError:result.navigationError||'',metrics:result.metrics,phases,firstText:first.items.map(row=>row.str).join(' '),pdf:Array.from(result.pdf),log:result.log};
  },{source,label});
  fs.writeFileSync(path.join(output,label+'-'+name+'.pdf'),Buffer.from(data.pdf));fs.writeFileSync(path.join(output,label+'-'+name+'.log'),data.log);delete data.pdf;delete data.log;
  assert.equal(data.pages,168);assert.equal(data.navigation,true,data.navigationError);assert.match(data.firstText,/Long research manuscript/);rows.push({name,...data});console.log(JSON.stringify({name,totalMs:data.totalMs,readyMs:data.readyMs,mapMs:data.mapMs,pages:data.pages,metrics:data.metrics}));fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify({label,project,rows,errors,network},null,2));
 }
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}finally{await page.evaluate(()=>typesetter.destroy()).catch(()=>{});await browser.close();await new Promise(resolve=>server.close(resolve));}
