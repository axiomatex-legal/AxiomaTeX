import test from 'node:test';
import assert from 'node:assert/strict';
import {mathLabelBounds,mathLabelMetrics,mathLabelSourceKey,mathLabelToken,drawingMathNoteIds} from '../app/src/main/assets/drawing-math-model.mjs';
import {drawingMathContext,createDrawingMathRenderer} from '../app/src/main/assets/drawing-math-renderer.mjs';
import {drawingLabelLinkState} from '../app/src/main/assets/drawing-label-links.mjs';
import {matchingLinkNotes} from '../app/src/main/assets/link-workflow.mjs';

const label=(id,latex='x^2',extra={})=>({id,type:'math',latex,x:100,y:70,width:80,height:30,baseline:6,fontSize:24,color:'#253c33',align:'left',anchor:'top',noteId:null,noteTitle:'',context:null,...extra});
const fakeImage=async()=>({width:80,height:30});
function fixture({getContext=()=>({}),getVaultToken=()=>null,fail=()=>false,compile,cacheBytes,cacheEntries}={}){
  const calls=[],closed=[];
  const typesetterFactory=()=>{const engine={async fragmentImages(tokens,preamble,aux,options){calls.push({tokens,preamble,aux,options});if(compile)return compile(tokens,preamble,aux,options);if(tokens.some(token=>fail(token)))throw new Error('Invalid expression BAD.');const pdf=new Uint8Array([37,80,68,70,1,2,3]);return new Map(tokens.map((token,index)=>[token.renderKey,{url:'data:image/png;base64,AAAA',widthEm:3+token.source.length/100,heightEm:1.2,baselineEm:.2,vector:{pdfBytes:pdf,pageIndex:index,pageWidthPt:60,pageHeightPt:20,crop:{x:0,y:0,width:60,height:20}}}]));},destroy(){closed.push(engine);}};return engine;};
  return {renderer:createDrawingMathRenderer({getContext,getVaultToken,typesetterFactory,loadImage:fakeImage,cacheBytes,cacheEntries}),calls,closed};
}
function waitState(renderer,item,wanted='ready'){
  return new Promise((resolve,reject)=>{let stop=()=>{};const timeout=setTimeout(()=>{stop();reject(new Error('Expected '+wanted+', got '+renderer.state(item).status));},3000);const check=()=>{const state=renderer.state(item);if(state.status===wanted){clearTimeout(timeout);stop();resolve(state);}};stop=renderer.subscribe(check);check();});
}

test('math geometry preserves top/baseline anchors and alignment with current vector metrics',()=>{
  const item=label('a','x',{align:'center',anchor:'baseline'});
  assert.deepEqual(mathLabelBounds(item),{x:60,y:46,width:80,height:30});
  const artifact={widthEm:2,heightEm:1,baselineEm:.25};
  assert.deepEqual(mathLabelMetrics(item,artifact),{width:48,height:24,baseline:6});
  assert.deepEqual(mathLabelBounds(item,artifact),{x:76,y:52,width:48,height:24});
  assert.deepEqual(mathLabelBounds({...item,align:'right',anchor:'top'},artifact),{x:52,y:70,width:48,height:24});
  assert.deepEqual(mathLabelMetrics(item,{widthEm:2,heightEm:1,baselineEm:4}),{width:48,height:24,baseline:24});
});

test('canonical label source stays editable; common math delimiters are derived without double wrapping',()=>{
  for(const [latex,source] of [['x^2','\\(x^2\\)'],['$x^2$','\\(x^2\\)'],['\\(x^2\\)','\\(x^2\\)'],['$$x^2$$','\\(\\displaystyle x^2\\)'],['\\[x^2\\]','\\(\\displaystyle x^2\\)']]){
    const item=label('a',latex);assert.equal(mathLabelToken(item).source,source);assert.equal(item.latex,latex);
  }
  assert.throws(()=>mathLabelToken(label('a','  ')),/Enter a LaTeX expression/);
  assert.throws(()=>mathLabelToken(label('a','x'.repeat(4001))),/4,000/);
});

test('position, scale, layer, alignment and link edits do not change mathematical compile identity',()=>{
  const item=label('a','\\langle X_n^2\\rangle',{context:{noteId:'origin',frameId:'frame1'}}),key=mathLabelSourceKey(item);
  assert.equal(mathLabelSourceKey({...item,x:200,y:300,fontSize:48,layerId:'top',align:'right',anchor:'baseline',noteId:'target',noteTitle:'New title'}),key);
  assert.notEqual(mathLabelSourceKey({...item,color:'#ff0000'}),key);
  assert.notEqual(mathLabelSourceKey({...item,context:{noteId:'other',frameId:null}}),key);
});

test('context fingerprint covers bytes, preamble and matching auxiliary data and owns snapshots',async()=>{
  const png=new Uint8Array(26);png.set([137,80,78,71,13,10,26,10]);const sty=new Uint8Array([1,2,3]);
  const base={preamble:'\\newcommand{\\foo}{x}',aux:'A',files:{'attachments/a.png':png},texResources:[{path:'texmf/tex/local/foo.sty',bytes:sty}]};
  const first=await drawingMathContext(base),reordered=await drawingMathContext({...base,signature:'unrelated UI revision'});assert.equal(first.key,reordered.key);
  png[25]=1;const second=await drawingMathContext(base);assert.notEqual(first.key,second.key);assert.equal(first.files['attachments/a.png'][25],0);
  sty[0]=9;assert.notEqual((await drawingMathContext(base)).key,second.key);assert.equal(first.texResources[0].bytes[0],1);
  assert.notEqual((await drawingMathContext({...base,aux:'B'})).key,(await drawingMathContext({...base,aux:'A'})).key);
  assert.notEqual((await drawingMathContext({...base,preamble:'different'})).key,(await drawingMathContext(base)).key);
});

test('same context batches different formulas and colors while repeated formulas share one artifact',async()=>{
  const contextCalls=[],{renderer,calls}=fixture({getContext:(reference,options)=>{contextCalls.push({reference,options});return {};}});
  try{
    const a=label('a'),b=label('b','y^2',{color:'#ff0000'}),c=label('c');renderer.sync({items:[a,b,c]},{drawingId:'one'});await Promise.all([waitState(renderer,a),waitState(renderer,b),waitState(renderer,c)]);
    assert.equal(calls.length,1);assert.equal(calls[0].tokens.length,2);assert.equal(calls[0].options.retainVector,true);assert.equal(contextCalls.length,1);assert.deepEqual(contextCalls[0].options.sources,['x^2','y^2','x^2']);
    assert.equal(renderer.state(a).artifact,renderer.state(c).artifact);
    renderer.sync({items:[{...c,x:30,noteId:'target'},{...a,x:500,fontSize:48},b]},{drawingId:'one'});await waitState(renderer,a);assert.equal(calls.length,1);
    assert.equal(renderer.measuredItem({...a,fontSize:48}).width,renderer.state(a).artifact.widthEm*48);
  }finally{renderer.destroy();}
});

test('invalid expressions are isolated from their batch and cannot silently export the old preview',async()=>{
  const {renderer,calls}=fixture({fail:token=>token.source.includes('BAD')});
  try{
    const a=label('a','x'),other=label('b','y');renderer.sync({items:[a,other]});await Promise.all([waitState(renderer,a),waitState(renderer,other)]);const previous=renderer.state(a).artifact;
    const bad={...a,latex:'BAD'},fresh=label('c','z');renderer.sync({items:[bad,other,fresh]});await Promise.all([waitState(renderer,bad,'stale'),waitState(renderer,fresh)]);
    assert.equal(renderer.state(bad).artifact,previous);assert.match(renderer.state(bad).error.message,/Invalid/);await assert.rejects(renderer.prepare([bad,other,fresh]),/not ready for export/);
    assert.equal(renderer.paint({save(){},restore(){},drawImage(){throw new Error('must not paint stale');}},bad,{allowStale:false}),false);
    const corrected={...bad,latex:'x+1'};const preview=await renderer.preview(corrected);assert.ok(preview.width>0);renderer.sync({items:[corrected,other,fresh]});await waitState(renderer,corrected);assert.equal(renderer.state(corrected).status,'ready');assert.ok(calls.length<12);
  }finally{renderer.destroy();}
});

test('origin context is independent of the linked target and missing origins fail explicitly',async()=>{
  const seen=[],{renderer,calls}=fixture({getContext:reference=>{seen.push(reference);if(reference?.noteId==='deleted')throw new Error('The origin note was deleted.');return {preamble:'P:'+reference?.noteId};}});
  try{
    const item=label('a','x',{context:{noteId:'origin',frameId:'one'},noteId:'target'});await renderer.preview(item);await renderer.preview({...item,noteId:'different'});assert.equal(calls.length,1);assert.ok(seen.every(reference=>reference.noteId==='origin'));
    await assert.rejects(renderer.preview({...item,context:{noteId:'deleted',frameId:null}}),/origin note was deleted/);assert.equal(calls.length,1);
  }finally{renderer.destroy();}
});

test('fresh resources and auxiliary context are rechecked before exporting cached math',async()=>{
  let aux='one',preamble='P';const {renderer,calls}=fixture({getContext:()=>({preamble,aux})});const item=label('a');
  try{
    renderer.sync({items:[item]});await waitState(renderer,item);const first=(await renderer.prepare([item])).get('a');assert.equal(calls.length,1);
    aux='two';const changed=(await renderer.prepare([item])).get('a');assert.notEqual(first.renderKey,changed.renderKey);assert.equal(calls.length,2);
    preamble='new';renderer.invalidate();await waitState(renderer,item);assert.equal(calls.length,3);
  }finally{renderer.destroy();}
});

test('vault switches and disposal reject delayed math and never publish its stale artifact',async()=>{
  let vault='one',finish,called;const started=new Promise(resolve=>called=resolve);
  const {renderer,closed}=fixture({getVaultToken:()=>vault,compile:tokens=>new Promise(resolve=>{finish=()=>resolve(new Map(tokens.map(token=>[token.renderKey,{url:'data:image/png;base64,AAAA',widthEm:1,heightEm:1}])));called();})});
  const promise=renderer.preview(label('a'),{drawingId:'drawing-a'});await started;vault='two';renderer.sync({items:[]},{drawingId:'drawing-b'});finish();await assert.rejects(promise,error=>error.code==='DRAWING_STALE');assert.equal(closed.length,1);assert.equal(renderer.state(label('a')).artifact,null);renderer.destroy();await assert.rejects(renderer.preview(label('a')),error=>error.code==='DRAWING_CLOSED');
});

test('the decoded-preview memory budget fails visibly instead of retaining unbounded image data',async()=>{
  const {renderer}=fixture({cacheBytes:100});try{await assert.rejects(renderer.preview(label('a')),/memory budget/);}finally{renderer.destroy();}
});

test('rapid origin edits mark the old preview stale immediately and coalesce into the final context',async()=>{
  let preamble='one';const {renderer,calls}=fixture({getContext:()=>({preamble})}),item=label('a');
  try{
    renderer.sync({items:[item]});await waitState(renderer,item);
    for(let index=0;index<30;index++){preamble='edit-'+index;renderer.invalidate();}
    assert.equal(renderer.state(item).status,'pending');assert.equal(renderer.state(item).stale,true);assert.ok(renderer.state(item).artifact);
    await waitState(renderer,item);assert.equal(calls.length,2);assert.equal(calls[1].preamble,'edit-29');assert.equal(renderer.state(item).stale,false);
  }finally{renderer.destroy();}
});

test('context reads are bounded and superseded source requests do not enter the compiler queue',async()=>{
  let active=0,peak=0;const release=[];
  const {renderer,calls}=fixture({getContext:reference=>new Promise(resolve=>{active++;peak=Math.max(active,peak);release.push(()=>{active--;resolve({preamble:'P'+reference.noteId});});})});
  try{
    const items=Array.from({length:8},(_,index)=>label('l'+index,'x',{context:{noteId:'n'+index,frameId:null}}));renderer.sync({items});
    assert.equal(release.length,2);renderer.sync({items:[]});for(const done of release)done();await new Promise(resolve=>setTimeout(resolve,30));assert.equal(peak,2);assert.equal(calls.length,0);
  }finally{renderer.destroy();}
});

test('hidden layers do not allocate mathematical previews until they become visible',async()=>{
  const {renderer,calls}=fixture(),item=label('a','x',{layerId:'hidden'}),project={items:[item],layers:[{id:'hidden',visible:false}]};
  try{renderer.sync(project);await new Promise(resolve=>setTimeout(resolve,15));assert.equal(calls.length,0);renderer.sync({...project,layers:[{id:'hidden',visible:true}]});await waitState(renderer,item);assert.equal(calls.length,1);renderer.sync(project);renderer.invalidate();await new Promise(resolve=>setTimeout(resolve,200));assert.equal(calls.length,1);}
  finally{renderer.destroy();}
});

test('different origin preambles share verified package arrays and attachment maps within a preparation',async()=>{
  const png=new Uint8Array(26);png.set([137,80,78,71,13,10,26,10]);
  const {renderer,calls}=fixture({getContext:reference=>({preamble:reference.noteId,files:{'attachments/same.png':png},texResources:[{path:'texmf/tex/local/common.sty',bytes:new Uint8Array([1,2,3])}]})});
  try{await renderer.prepare([label('a','x',{context:{noteId:'one'}}),label('b','y',{context:{noteId:'two'}})]);assert.equal(calls.length,2);assert.equal(calls[0].options.files,calls[1].options.files);assert.equal(calls[0].options.texResources,calls[1].options.texResources);assert.notEqual(calls[0].options.files['attachments/same.png'],png);}
  finally{renderer.destroy();}
});

test('links follow stable note IDs through renames and stay unresolved after deletion',()=>{
  const item=label('a','x',{noteId:'original',noteTitle:'Old title',context:{noteId:'origin',frameId:null}});
  assert.equal(drawingLabelLinkState(item,[{id:'original',title:'Renamed'}]).title,'Renamed');
  const missing=drawingLabelLinkState(item,[{id:'replacement',title:'Old title'}]);assert.equal(missing.status,'missing');assert.equal(missing.title,'Old title');
  assert.equal(drawingLabelLinkState(label('b'),[]).status,'none');assert.deepEqual([...drawingMathNoteIds({items:[item,label('b','x',{noteId:'origin'})]})],['original','origin']);
});

test('shared source/drawing note suggestions keep prefix ranking, capped results and Unicode title matching',()=>{
  const notes=[{id:'3',title:'The Gamma'},{id:'2',title:'Gammá'},{id:'1',title:'Gamma'},{id:'4',title:'Gamma details'}];
  assert.deepEqual(matchingLinkNotes(notes,' gamma ',{limit:2}).map(note=>note.id),['1','4']);
  assert.equal(matchingLinkNotes([{id:'1',title:'Cafe\u0301'}],'Café')[0].id,'1');assert.equal(matchingLinkNotes(null,'x').length,0);
});
