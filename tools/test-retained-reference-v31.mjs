/** Actual Note compiler/PDF.js: a failed edit and exact revert must retain both
 * the readable PDF and the matching auxiliary data used by Live references. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
const project=path.resolve(process.env.AXIOM_RETAIN_PROJECT||fileURLToPath(new URL('../',import.meta.url))),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOM_RETAIN_OUTPUT||path.join(project,'tests/v31-retained-reference'));fs.mkdirSync(output,{recursive:true});
const body=String.raw`Forward reference is \ref{eq:retained}.
\begin{equation}\label{eq:retained} E=mc^2\end{equation}`;
const render=process.env.AXIOM_RETAIN_MODE==='render',source=render?'\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n'+body+'\n\\end{document}':body;
const failedSource=render?source.replace('\\end{document}','\\AxiomDeliberatelyUndefinedCommand\n\\end{document}'):source+'\n\\AxiomDeliberatelyUndefinedCommand';
const layout={orientation:'horizontal',panes:[{id:'live',type:render?'render-editor':'note',noteId:'note',mode:'live',size:1,zoom:1},{id:'pdf',type:render?'render-editor':'note',noteId:'note',mode:'pdf',size:1,zoom:1}]};
const vault={schemaVersion:1,activeId:'note',notes:[{id:'note',title:'Retained reference',source,...(render?{kind:'render',sharedLatexMode:'local'}:{})}],settings:{fontSize:21,preamble:'',workspaceMode:render?'render':'notes',...(render?{renderActiveId:'note',renderWorkspace:layout}:{workspace:layout})}};
const bootstrap=String.raw`
import {Typesetter} from '/typesetter.mjs';
window.__retained={documents:[],fragments:[],busy:0};
for(const name of ['document','fragmentImages']){const original=Typesetter.prototype[name];Typesetter.prototype[name]=async function(...args){const t=__retained,row={start:performance.now()};t[name==='document'?'documents':'fragments'].push(row);t.busy++;if(name==='fragmentImages'){row.labelAux=args[2].includes('newlabel{eq:retained}');row.tokens=args[0].map(token=>token.source);args[3]={...args[3],retainVector:true};}try{const result=await original.apply(this,args);row.status=result.status;if(name==='fragmentImages'){const token=args[0].find(token=>token.source==='\\ref{eq:retained}'),vector=token&&result.get(token.renderKey)?.vector;if(vector){const pdf=await this.openPDF(vector.pdfBytes);try{row.referenceText=(await(await pdf.getPage(vector.pageIndex+1)).getTextContent()).items.map(item=>item.str||'').join(' ');}finally{await pdf.destroy();}}}return result;}catch(error){row.error=error.message;throw error;}finally{row.end=performance.now();t.busy--;}};}
await import('/workspace.mjs');`;
const hashes={},mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(url.pathname==='/retained-start.mjs'){res.setHeader('Content-Type','text/javascript');res.end(bootstrap);return;}const file=path.resolve(assets,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');if(['app.mjs','typesetter.mjs'].includes(path.basename(file)))hashes[path.basename(file)]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');if(file.endsWith('/index.html'))res.end(fs.readFileSync(file,'utf8').replace('src="workspace.mjs"','src="retained-start.mjs"'));else fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}),context=await browser.newContext({viewport:{width:1400,height:960}}),page=await context.newPage(),errors=[],origin='http://127.0.0.1:'+server.address().port;
await context.addInitScript(vault=>localStorage.setItem('axiom-vault-v1',JSON.stringify(vault)),vault);await context.route('**/*',route=>route.request().url().startsWith(origin)||/^(?:data|blob):/.test(route.request().url())?route.continue():route.abort());page.on('pageerror',error=>errors.push(error.stack||String(error)));
const report={project,mode:render?'render':'notes',hashes,errors};
try{
 await page.goto(origin);await page.waitForFunction(()=>window.AxiomWorkspace);assert.deepEqual(await page.evaluate(()=>AxiomWorkspace.panes.map(p=>[p.state.type,p.controller.getMode(),p.controller.getNoteId()])),[[render?'render-editor':'note','live','note'],[render?'render-editor':'note','pdf','note']]);
 await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>p.body.querySelector('[data-id=compile-status]').dataset.state==='ready')&&!__retained.busy,null,{timeout:120000});await page.waitForTimeout(700);
 await page.evaluate(()=>{window.__priorPDF=AxiomWorkspace.panes[1].controller.getPDF();});
 await page.evaluate(source=>AxiomWorkspace.panes[0].controller.setSource(source),failedSource);
 await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>p.body.querySelector('[data-id=compile-status]').dataset.state==='error')&&!__retained.busy,null,{timeout:120000});
 report.failed=await page.evaluate(()=>({retained:AxiomWorkspace.panes[1].controller.getPDF()===__priorPDF,documents:__retained.documents.length}));assert.equal(report.failed.retained,true);
 await page.evaluate(source=>AxiomWorkspace.panes[0].controller.setSource(source),source);
 await page.waitForFunction(()=>AxiomWorkspace.panes.every(p=>['ready','error'].includes(p.body.querySelector('[data-id=compile-status]').dataset.state))&&!__retained.busy,null,{timeout:120000});await page.waitForTimeout(1000);
 report.final=await page.evaluate(async()=>{const p=AxiomWorkspace.panes[1],source=p.controller.getSource(),start=source.indexOf('Forward');return {states:AxiomWorkspace.panes.map(p=>p.body.querySelector('[data-id=compile-status]').dataset.state),documents:__retained.documents.length,fragment:__retained.fragments.at(-1),navigation:await p.controller.highlightSourceSelection({documentId:'note',source,start,end:start+7})};});
 report.reproduced=report.final.states[0]==='error';
 if(process.env.AXIOM_RETAIN_EXPECT!=='reproduced'){assert.deepEqual(report.final.states,['ready','ready']);assert.equal(report.final.documents,report.failed.documents,'An exact source revert should reuse the successful document.');assert.equal(report.final.fragment.labelAux,true);assert.equal(report.final.fragment.referenceText,'1');assert.ok(report.final.navigation?.count>0);}
 else assert.equal(report.reproduced,true,'The failed edit must expose lost cached-document auxiliary data.');
 assert.deepEqual(errors,[]);report.ok=true;await page.screenshot({path:path.join(output,'retained-reference.png')});console.log(JSON.stringify({ok:true,reproduced:report.reproduced,states:report.final.states,documents:report.final.documents,reference:report.final.fragment.referenceText}));
}catch(error){report.ok=false;report.error=error.stack;console.error(error.stack);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
finally{report.events=await page.evaluate(()=>__retained).catch(()=>null);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
