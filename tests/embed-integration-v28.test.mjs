import test from 'node:test';
import assert from 'node:assert/strict';
import {createStoreEmbedResolver,getEmbedSignature,expandStoreEmbeds,mapEmbeddedDocument,loadEmbeddedFiles} from '../app/src/main/assets/embed-integration.mjs';
import {analyzeLiveEmbeds} from '../app/src/main/assets/embed-live.mjs';
import {analyzeLiveSource,liveRenderContext} from '../app/src/main/assets/live-source.mjs';
import {makeNavigableNoteDocument} from '../app/src/main/assets/layout.mjs';
const fixture=notes=>({current:{notes,settings:{}},info:{token:'vault'},attachments:new Map(),filesFor:async()=>({})});
const local=(id,title,source,preamble='')=>({id,title,source,preamble});

test('every selected section contributes recursive invalidation, even when the same note appears twice',()=>{
  const host=local('h','Host','![[A#One]]{pdf=include}\n![[A#Two]]{pdf=omit}'),a=local('a','A','\\section{One}\nFirst.\n\\section{Two}\n![[B]]{pdf=include}'),b=local('b','B','Original');
  const store=fixture([host,a,b]),before=getEmbedSignature(store,host);b.source='Changed';assert.notEqual(getEmbedSignature(store,host),before);
  const next=getEmbedSignature(store,host);b.preamble='\\newcommand{\\Changed}{1}';assert.notEqual(getEmbedSignature(store,host),next);
});
test('resolver index refreshes for attachment additions, source-note rename and vault replacement',()=>{
  const note=local('a','A','Hello'),store=fixture([note]);const first=createStoreEmbedResolver(store);assert.equal(first.resolve('plot.png').ok,false);
  note.source+='\\includegraphics{attachments/plot.png}';assert.equal(createStoreEmbedResolver(store).resolve('plot.png').kind,'image');
  note.title='Renamed';const renamed=createStoreEmbedResolver(store);assert.equal(renamed.resolve('A').ok,false);assert.equal(renamed.resolve('Renamed').noteId,'a');
  store.current.notes=[local('a','Renamed','Replacement')];assert.equal(createStoreEmbedResolver(store).resolve('Renamed').source,'Replacement');
});
test('generated embed boxes are opaque to navigation markers, preserving surrounding host positions',()=>{
  const host=local('h','Host','Before\n![[A]]{pdf=include}\nAfter'),store=fixture([host,local('a','A','Internal equation $x+1$.')]);
  const expanded=expandStoreEmbeds({store,note:host});const opaque=expanded.sourceMap.filter(row=>row.generated).map(row=>({start:row.expandedStart,end:row.expandedEnd}));
  const doc=makeNavigableNoteDocument(expanded.source,{extraPreamble:expanded.preamble,navigationOpaqueRanges:opaque});
  assert.ok(doc.sourceMap.entries.length);assert.ok(doc.sourceMap.entries.every(row=>!opaque.some(span=>row.start<span.end&&row.end>span.start)));
  const mapped=mapEmbeddedDocument(doc,expanded);assert.equal(mapped.sourceMap.source,host.source);
  const after=mapped.sourceMap.entries.find(row=>row.expected==='After');assert.equal(after.start,host.source.indexOf('After'));assert.equal(host.source.slice(after.start,after.end),'After');
});
test('Live has a bounded number of atomic cards and preserves the exact remaining source',()=>{
  const source=Array.from({length:200},()=>'![[A]]{pdf=omit}').join('\n'),host=local('h','Host',source),store=fixture([host,local('a','A','Body')]);
  const layout=liveRenderContext(),result=analyzeLiveEmbeds(analyzeLiveSource(source,'',layout),source,{resolver:createStoreEmbedResolver(store),noteId:'h',layout});
  assert.equal(result.tokens.filter(token=>token.type==='embed').length,64);assert.equal(result.tokens.map(token=>token.source).join(''),source);assert.equal(host.source,source);
});
test('multiple page references load each managed PDF once and enforce the distinct-file budget before reads',async()=>{
  const pdf=local('p','Paper','');pdf.kind='pdf';pdf.pdfDocument={sha256:'one',pageCount:3};const store=fixture([pdf]);let reads=0;
  store.native={readPDFDocument:async()=>{reads++;return {ok:true,base64:Buffer.from('%PDF-1.7\n').toString('base64')};}};
  const asset={kind:'pdf',documentId:'p',path:'attachments/embed-p.pdf'},expansion={source:'',preamble:'',files:[asset,{...asset,page:2}]};
  const files=await loadEmbeddedFiles({store,expansion});assert.equal(reads,1);assert.equal(Object.keys(files).length,1);
  await loadEmbeddedFiles({store,expansion});assert.equal(reads,1);
  await assert.rejects(loadEmbeddedFiles({store,expansion:{...expansion,files:Array.from({length:5},(_,i)=>({...asset,path:'attachments/embed-'+i+'.pdf'}))}}),/four distinct/);assert.equal(reads,1);
});
