import {loadPlaywright, chromiumExecutable} from './browser-test-runtime.cjs';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=loadPlaywright();
const root=path.resolve(new URL('..',import.meta.url).pathname),assets=path.join(root,'app/src/main/assets'),output=path.join(root,'tests/v25-nav-edges');fs.mkdirSync(output,{recursive:true});
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<html><body><div id="preview"></div></body></html>');return;}const file=path.join(assets,decodeURIComponent(req.url));if(!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json','.css':'text/css'})[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--single-process','--disable-dev-shm-usage']});
const page=await browser.newPage();page.on('pageerror',e=>console.error(e));await page.goto('http://127.0.0.1:'+server.address().port);
const fixtures=[
 {name:'nested-fonts-and-punctuation',source:String.raw`Ordinary text \textbf{bold \textit{nested italic}}. \textit{Italic words}, \textbf{bold \textsl{slanted} result}. \emph{Emphasized \textnormal{upright} words}. More words to test wrapping. `.repeat(4)},
 {name:'tiny-fonts',source:String.raw`{\fontsize{6}{8}\selectfont Small \textit{italic words}, \textbf{bold words}. Adjacent \textit{one}{two}. \textbf{bold \textit{nested italic}}.} Ordinary twelve-point \textit{italic words}.`},
];
const results=[];
try{await page.evaluate(async()=>{window.renderer=new(await import('/typesetter.mjs')).Typesetter();await renderer.load();});
for(const fixture of fixtures){const out=await page.evaluate(async({source,name})=>{const {makeNavigableNoteDocument}=await import('/layout.mjs'),{navigationRegions,pdfRunWords,bindNavigationWords}=await import('/pdf-navigation.mjs');const spec=makeNavigableNoteDocument(source,{title:'Test'}),result=await renderer.document(spec);let words=[],items=[],differences=[];
if(!result.navigation&&result.pdf){const marked=await renderer.engine.compile(spec.tex,{passes:2});if(marked.pdf){const a=await renderer.openPDF(result.pdf),b=await renderer.openPDF(marked.pdf);for(let n=1;n<=Math.min(a.numPages,b.numPages);n++){const aa=(await (await a.getPage(n)).getTextContent()).items.filter(x=>typeof x.str==='string'),bb=(await (await b.getPage(n)).getTextContent()).items.filter(x=>typeof x.str==='string');for(let i=0;i<Math.max(aa.length,bb.length);i++){const x=aa[i],y=bb[i];if(!x||!y||x.str!==y.str||Math.abs(x.width-y.width)>.03||x.transform.some((v,j)=>Math.abs(v-y.transform[j])>.03))differences.push({page:n,index:i,plain:x,marked:y});}}await a.destroy();await b.destroy();}}
if(result.pdf){await renderer.pages(result.pdf,680,()=>true,{onPage:view=>{const c=view.content;items.push(c.items);const ctx=document.createElement('canvas').getContext('2d');words.push(...pdfRunWords(c.items,view.pageNumber,(item,value)=>{ctx.font=Math.hypot(item.transform[2],item.transform[3])+'px '+(c.styles[item.fontName].fontFamily||'serif');return ctx.measureText(value).width;}));}});}
const nav=result.navigation,regions=bindNavigationWords(navigationRegions(nav),words),missing=regions.filter(r=>r.endOnly&&!r.boxes).map(r=>({entry:r.entry,end:r.end}));
return {name,instrumented:spec.tex,differences,status:result.status,mapped:!!nav,navigationError:result.navigationError,log:result.log,entries:spec.sourceMap?.entries,regions:regions.length,missing,words,items,positions:nav?.positions};},fixture);results.push(out);console.log(JSON.stringify({name:out.name,status:out.status,mapped:out.mapped,error:out.navigationError,missing:out.missing.map(m=>m.entry.expected)}));}
}finally{await page.evaluate(()=>renderer.destroy());await browser.close();server.close();fs.writeFileSync(path.join(output,'baseline.json'),JSON.stringify(results,null,2));}
