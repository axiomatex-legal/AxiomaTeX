import {loadPlaywright,chromiumExecutable} from './browser-test-runtime.cjs';
import {longRenderDocument} from './render-performance-fixture-v30.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const project=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(project,'app/src/main/assets'),output=path.resolve(process.env.AXIOMA_SOURCE_MIRROR_OUTPUT||path.join(project,'tests/v30-source-mirror'));fs.mkdirSync(output,{recursive:true});
const html=String.raw`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/editor-gutters.css"><style>body{display:block;overflow:auto}.editor-scroll{position:relative;width:690px;height:390px;min-height:0;margin:20px}.source-editor{height:390px;font:15px/1.7 LMMono,monospace;padding:18px}.live-editor[hidden]{display:none!important}</style><div class="editor-scroll"><textarea class="source-editor" spellcheck="false"></textarea><div class="live-editor" hidden></div></div><script type="module">import {createSourceMirror} from '/source-mirror.mjs';import {createEditorGutters,sourceLineStarts,sourceLineNumber} from '/editor-gutters.mjs';import {bindTextareaSyntax} from '/editor-tools.mjs';window.mirrorAPI={createSourceMirror,createEditorGutters,sourceLineStarts,sourceLineNumber,bindTextareaSyntax};window.ready=true;</script>`;
const mime={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.otf':'font/otf'};
const server=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}const file=path.resolve(assets,'.'+new URL(req.url,'http://localhost').pathname);if(!file.startsWith(assets+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=loadPlaywright(),browser=await chromium.launch({executablePath:chromiumExecutable(chromium),args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage']}),page=await browser.newPage({viewport:{width:1050,height:720}}),checks=[],errors=[];page.on('pageerror',e=>errors.push(e.stack));
async function check(name,run){const details=await run();checks.push({name,ok:true,...details});console.log('PASS '+name);}
const lines=Array.from({length:193},(_,n)=>n%9===0?'':n%7===0?'\t\tIndented command \\frac{a}{b} '+n:n%5===0?'Unicode αβ אבג العربية 漢字 e\u0301 😀 '+n:'Line '+n+' wraps accurately with the same browser font and mathematical $x$ notation. '.repeat(3));
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>document.fonts.load('15px LMMono'));
 const cases=[
  ['Wrapped text and exact block boundaries',lines.join('\n'),{}],
  ['Fractional font metrics and spacing',lines.join('\n'),{fontSize:'13.25px',lineHeight:'22.375px',letterSpacing:'.17px',wordSpacing:'.4px'}],
  ['First-line indentation and one parent padding',lines.join('\n'),{tabSize:'4',padding:'13px 27px 19px 36px',textIndent:'24px'}],
  ['Negative indentation',lines.join('\n'),{textIndent:'-13.5px'}],
  ['No-wrap horizontal geometry',lines.join('\n'),{whiteSpace:'pre',width:'234px'}],
  ['RTL mixed Unicode and combining marks',lines.join('\n'),{direction:'rtl',textAlign:'start'}],
  ['Centered wrapped text',lines.join('\n'),{textAlign:'center'}],
  ['Blank blocks and final LF','\n'.repeat(128)+'After blank blocks.\n',{}],
  ['Empty source','',{}],
  ['Complete long document',longRenderDocument(),{}]
 ];
 for(const [name,source,style]of cases)await check(name,async()=>{
  const result=await page.evaluate(({source,style})=>{
   const roots=['old','current'].map(()=>{const root=document.createElement('div');root.style.cssText='position:absolute;left:0;top:0;width:410px;font:15px/25.5px LMMono,monospace;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box;padding:13px 21px 19px 29px;visibility:hidden;contain:layout style paint';Object.assign(root.style,style);root.inert=true;document.body.append(root);return root;});
   const old=document.createTextNode(source+'\u200b');roots[0].append(old);const mirror=mirrorAPI.createSourceMirror(roots[1]);mirror.setSource(source);
   const offsets=new Set([0,source.length,...mirror.entries.flatMap(entry=>[Math.max(0,entry.start-1),entry.start,Math.min(source.length,entry.start+1)])]);
   for(let i=0;i<source.length;i+=Math.max(1,Math.floor(source.length/30)))offsets.add(i);
   const rect=(node,offset,root)=>{const range=document.createRange();range.setStart(node,offset);range.setEnd(node,Math.min(node.data.length,offset+1));const a=range.getBoundingClientRect(),b=root.getBoundingClientRect();return [a.left-b.left,a.top-b.top,a.width,a.height];};
   const mismatches=[];for(const offset of offsets){const point=mirror.point(offset),a=rect(old,offset,roots[0]),b=rect(point.node,point.offset,roots[1]);if(a.some((v,i)=>Math.abs(v-b[i])>.016))mismatches.push({offset,a,b});}
   const result={mismatches:mismatches.slice(0,5),mismatchCount:mismatches.length,heights:roots.map(root=>root.getBoundingClientRect().height),textEqual:roots[0].textContent===roots[1].textContent,blocks:mirror.entries.length,samples:offsets.size};roots.forEach(root=>root.remove());return result;
  },{source,style});
  assert.equal(result.textEqual,true);assert.equal(result.mismatchCount,0,JSON.stringify(result.mismatches));assert.ok(Math.abs(result.heights[0]-result.heights[1])<=.016,JSON.stringify(result.heights));return {samples:result.samples,blocks:result.blocks};
 });
 await check('Unchanged text blocks survive edits, while end and inserted-line offsets stay exact',async()=>{
  const result=await page.evaluate(()=>{const root=document.createElement('div');document.body.append(root);const mirror=mirrorAPI.createSourceMirror(root),source=Array.from({length:200},(_,i)=>'row '+i).join('\n');mirror.setSource(source);const blocks=mirror.entries.map(e=>e.node);const next=source.replace('row 180','changed 180');mirror.setSource(next);const same=blocks.slice(0,2).every((node,i)=>node===mirror.entries[i].node);const end=mirror.point(next.length),endCorrect=end.node.data[end.offset]==='\u200b';mirror.setSource('new\n'+next+'\n');const joined=mirror.entries.map(e=>e.node.data).join('');root.remove();return {same,endCorrect,joinedCorrect:joined==='new\n'+next+'\n\u200b'};});assert.deepEqual(result,{same:true,endCorrect:true,joinedCorrect:true});
 });
 await check('Native Source, syntax colors, indentation guides, and distant line reveal retain exact source offsets',async()=>{
  const long=longRenderDocument();await page.evaluate(source=>{const el=document.querySelector('textarea'),live=document.querySelector('.live-editor'),viewport=document.querySelector('.editor-scroll');el.value=source;window.syntax=mirrorAPI.bindTextareaSyntax(el);window.gutters=mirrorAPI.createEditorGutters({sourceElement:el,liveEditor:{el:live,source},viewport,getMode:()=> 'source'});},long);
  await page.waitForFunction(()=>document.querySelector('.editor-gutter-number')&&CSS.highlights.has('axioma-latex-command'));
  for(const offset of [0,long.indexOf('Study 80 develops'),long.length]){
   const expected=long.slice(0,offset).split('\n').length;
   await page.evaluate(offset=>{const el=document.querySelector('textarea');el.focus();el.setSelectionRange(offset,offset);gutters.revealOffset(offset,{center:true});},offset);
   await page.waitForFunction(line=>document.querySelector('.editor-gutter-overlay')?.dataset.currentLine===String(line),expected);
   const result=await page.evaluate(()=>({value:document.querySelector('textarea').value,labels:document.querySelectorAll('.editor-gutter-number').length,paint:[...CSS.highlights.values()].reduce((sum,h)=>sum+h.size,0),blocks:document.querySelectorAll('.editor-source-mirror-block').length}));assert.equal(result.value,long);assert.ok(result.labels<120);assert.ok(result.paint<1500);assert.ok(result.blocks<350);
  }
  await page.screenshot({path:path.join(output,'last-lines.png')});
 });
 assert.deepEqual(errors,[]);
}catch(error){checks.push({name:'failure',ok:false,error:error.stack});console.error(error.stack);process.exitCode=1;}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
