import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),assets=path.join(root,'app/src/main/assets');
const output=path.resolve(process.env.AXIOM_CONTEXT_OUTPUT||path.join(root,'tests/v31-live-context-diagnostic'));
fs.mkdirSync(output,{recursive:true});
const core=fs.readFileSync(path.join(assets,'core.mjs'),'utf8').replace('if (source === cachedParseSource) { cachedParseSource=source;return cachedParseResult; }','if (source === cachedParseSource) return cachedParseResult;');
const live=fs.readFileSync(path.join(assets,'live-source.mjs'),'utf8')
  .replace('let memoSource=null,memoVariants=[];','let memo=null;')
  .replace('  if(memoSource!==source){memoSource=source;memoVariants=[];}else memoSource=source;\n  const cached=memoVariants.find(entry=>entry.extraPreamble===extraPreamble&&entry.layoutKey===layout.key);\n  if(cached)return cached.result;','  if(memo?.source===source&&memo.extraPreamble===extraPreamble&&memo.layoutKey===layout.key)return memo.result;')
  .replace('  memoVariants.unshift({extraPreamble,layoutKey:layout.key,result});\n  if(memoVariants.length>4)memoVariants.pop();','  memo={source,extraPreamble,layoutKey:layout.key,result};');
const url=value=>'data:text/javascript;base64,'+Buffer.from(value).toString('base64');
function variantsPatch(source) {
  return source.replace('let memo=null;','let memoSource=null,memoVariants=[];')
    .replace("  if(memo?.source===source&&memo.extraPreamble===extraPreamble&&memo.layoutKey===layout.key)return memo.result;",`  if(memoSource!==source){memoSource=source;memoVariants=[];}else memoSource=source;
  const cached=memoVariants.find(entry=>entry.extraPreamble===extraPreamble&&entry.layoutKey===layout.key);
  if(cached)return cached.result;`)
    .replace('  memo={source,extraPreamble,layoutKey:layout.key,result};',`  memoVariants.unshift({extraPreamble,layoutKey:layout.key,result});
  if(memoVariants.length>4)memoVariants.pop();`);
}
async function load(name,{promotion=false,variants=false}={}) {
  let c=core.replace('function parseLatex(source) {','function parseLatex(source) { __counts.parseRequests++;')
    .replace('  const errors = [];\n  const opaque = [];','  __counts.parses++;const errors = [];\n  const opaque = [];')
    .replace('export function extractLatexContext(value, beforeOffset = Infinity) {','export function extractLatexContext(value, beforeOffset = Infinity) { __counts.contexts++;');
  if(promotion)c=c.replace('if (source === cachedParseSource) return cachedParseResult;','if (source === cachedParseSource) { cachedParseSource=source;return cachedParseResult; }');
  c=`// ${name}\nlet __counts={parseRequests:0,parses:0,contexts:0};export function probe(){return {...__counts};}export function resetProbe(){__counts={parseRequests:0,parses:0,contexts:0};}\n`+c;
  const coreURL=url(c),coreModule=await import(coreURL);
  const l=(variants?variantsPatch(live):live).replace("'./core.mjs'",JSON.stringify(coreURL));
  return {name,core:coreModule,live:await import(url(l))};
}
const implementations=await Promise.all([load('baseline'),load('promotion',{promotion:true}),load('variants',{variants:true}),load('both',{promotion:true,variants:true})]);
const source=Array.from({length:8800},(_,i)=>i%8===0?'\\textbf{Research '+i+'}':'Line '+i+' contains ordinary research notes and calculations.').join('\n');
const preamble='\\newcommand{\\probe}{x}',layout={widthEm:42.5,lineHeight:1.65},report={characters:source.length,lines:8800,rows:[],checks:[]};
for(const implementation of implementations) {
  const {core:c,live:l}=implementation;
  l.projectLiveSource(source);l.analyzeLiveSource(source,preamble,layout);c.resetProbe();
  const began=performance.now();
  for(let index=0;index<20;index++){l.projectLiveSource(source);l.analyzeLiveSource(source,preamble,layout);}
  report.rows.push({name:implementation.name,workload:'20 default/actual context pairs',milliseconds:performance.now()-began,...c.probe()});
  // Two equal strings with different backing allocations, as DOM serialization
  // and source snapshots can produce; this must never affect semantic results.
  c.extractLatexContext(source,0);const equivalent=Buffer.from(source).toString();c.resetProbe();
  const equalStart=performance.now();for(let index=0;index<1100;index++)c.extractLatexContext(equivalent,index*400);
  report.rows.push({name:implementation.name,workload:'1100 contexts with equal reconstructed source',milliseconds:performance.now()-equalStart,...c.probe()});
}
const fixtures=[
 'Before $x$ after \\textbf{bold} final.',
 '\\newcommand{\\foo}{a}\n$\\foo$ {\\renewcommand{\\foo}{b}$\\foo$} $\\foo$',
 '\\documentclass{article}\n\\usepackage{xcolor}\n\\newcommand{\\foo}{a}\n\\begin{document}\n$\\foo$\n\\end{document}',
 '\\usepackage{amsmath}\nText $x$\n% AXIOMATEX DERIVATION derivationA stepABC BEGIN\nmore $y$\n% AXIOMATEX DERIVATION derivationA stepABC END\n',
 '\\begin{align}x&=1\\\\y&=2\\end{align}\n\\begin{verbatim}$untouched\\end{verbatim}',
 'Incomplete $x and \\textbf{open',
];
function deepFreeze(value){if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const child of Object.values(value))deepFreeze(child);}return value;}
const check=(name,fn)=>{try{fn();report.checks.push({name,ok:true});}catch(error){report.checks.push({name,ok:false,error:String(error.stack)});process.exitCode=1;}};
check('Exact tokens, scoped definitions, hidden setup/replay and incomplete source agree across contexts',()=>{
 for(const fixture of fixtures)for(const p of ['',preamble])for(const context of [undefined,layout,{widthEm:28.75,lineHeight:1.8}]) {
   const expected=implementations[0].live.analyzeLiveSource(fixture,p,context);
   for(const implementation of implementations.slice(1))assert.deepEqual(implementation.live.analyzeLiveSource(fixture,p,context),expected);
 }
});
check('Projection and selection analysis preserve deep-frozen cached tokens',()=>{
 for(const implementation of implementations)for(const fixture of fixtures){
  deepFreeze(implementation.live.analyzeLiveSource(fixture,'',layout));
  implementation.live.projectLiveSource(fixture);
  const at=fixture.indexOf('$');if(at>=0)implementation.live.liveTokensAtSelection(fixture,{start:at+1,end:at+1},'',layout);
 }
});
check('Context cache stays bounded and source replacement invalidates old variants',()=>{
 for(const implementation of implementations.slice(2)){
  const first=implementation.live.analyzeLiveSource('Text $x$',preamble,{widthEm:21});
  for(let width=22;width<27;width++)implementation.live.analyzeLiveSource('Text $x$',preamble,{widthEm:width});
  assert.notEqual(implementation.live.analyzeLiveSource('Text $x$',preamble,{widthEm:21}),first);
  const recent=implementation.live.analyzeLiveSource('Text $x$',preamble,layout);
  assert.equal(implementation.live.analyzeLiveSource('Text $x$',preamble,layout),recent);
  implementation.live.analyzeLiveSource('Changed $y$',preamble,layout);
  const reverted=implementation.live.analyzeLiveSource('Text $x$',preamble,layout);assert.notEqual(reverted,recent);assert.deepEqual(reverted,recent);
 }
});
check('Repeated supported context pairs no longer replay 44000 fragment contexts',()=>{
 for(const name of ['variants','both'])assert.equal(report.rows.find(row=>row.name===name&&row.workload.startsWith('20 ')).contexts,0);
 assert.equal(report.rows.find(row=>row.name==='baseline'&&row.workload.startsWith('20 ')).contexts,44000);
});
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
