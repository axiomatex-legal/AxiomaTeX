import test from 'node:test';
import assert from 'node:assert/strict';
import {manageBeamerDeck,parseBeamerDeck,reorderBeamerFrames} from '../app/src/main/assets/beamer-model.mjs';
import {beamerCompileSource} from '../app/src/main/assets/beamer-typesetter.mjs';
import {instrumentNavigation,locatePDFSource} from '../app/src/main/assets/pdf-navigation.mjs';
import {combineSourceHits,matchingSourceRegions} from '../app/src/main/assets/pdf-sync.mjs';

test('Beamer compilation maps duplicate words to independent frame-local source offsets',()=>{
  let deck=manageBeamerDeck(String.raw`\begin{frame}{Title one}First repeated word.\end{frame}
\begin{frame}{Title two}Second repeated word.\end{frame}`);
  const compiled=beamerCompileSource(deck),parsed=parseBeamerDeck(deck.source,deck.beamer),entries=compiled.sourceMap.entries.filter(entry=>entry.expected==='repeated');
  assert.equal(entries.length,2);assert.notEqual(entries[0].id,entries[1].id);assert.notEqual(entries[0].frameId,entries[1].frameId);
  for(const entry of entries){const frame=parsed.frames.find(frame=>frame.id===entry.frameId);assert.equal(entry.start,frame.body.indexOf('repeated'));assert.equal(compiled.sourceMap.frames[frame.id].source,frame.body);}
  assert.equal(compiled.sourceMap.source,deck.source);assert.doesNotMatch(compiled.plain,/AxiomNavInternal/);assert.match(compiled.tex,/AxiomNavInternalMark/);
  deck=reorderBeamerFrames(deck.source,deck.beamer,parsed.frames.map(frame=>frame.id).reverse());
  const moved=beamerCompileSource(deck).sourceMap.entries.filter(entry=>entry.expected==='repeated');
  assert.deepEqual(moved.map(entry=>entry.frameId),entries.map(entry=>entry.frameId).reverse());
});

test('Presentation exports and unsupported catcode documents stay clean',()=>{
  const deck=manageBeamerDeck(String.raw`\begin{frame}{Title}Ordinary prose.\end{frame}`);
  const portable=beamerCompileSource(deck,{mapFrames:false});assert.equal(portable.sourceMap,null);assert.equal(portable.tex,portable.plain);assert.doesNotMatch(portable.source,/AxiomNavInternal|AxiomaTeXCurrentFrame/);
  deck.source=deck.source.replace('\\begin{document}','\\ExplSyntaxOn\n\\ExplSyntaxOff\n\\begin{document}');
  assert.equal(beamerCompileSource(deck).sourceMap,null);
});

test('Overlay specifications are untouched while visible bodies receive positions',()=>{
  const body=String.raw`\only<2>{Visible text} \begin{block}<2->{Block title}Body text\end{block}\pause`;
  const mapped=instrumentNavigation(body,{beamer:true});
  assert.match(mapped.source,/\\only<2>\{/);assert.match(mapped.source,/\\begin\{block\}<2->\{/);assert.ok(mapped.entries.some(entry=>entry.expected==='Visible'));assert.ok(mapped.entries.some(entry=>entry.expected==='Body'));assert.ok(!mapped.entries.some(entry=>entry.expected.includes('2')));
});

test('Selection combines physically resolved hits without searching repeated text',()=>{
  const nav={source:'first repeated second repeated'};
  const found=combineSourceHits([{start:22,end:30,kind:'text',exact:true}],nav);assert.equal(found.start,22);assert.equal(found.source,nav.source);
  assert.equal(combineSourceHits([null,{start:0,end:5}],nav),null);
  assert.equal(combineSourceHits([{start:0,end:5,frameId:'a'},{start:0,end:5,frameId:'b'}],{frames:{a:{source:'first'},b:{source:'other'}}}),null);
});

test('Forward matching and inverse physical location carry the correct frame ID',()=>{
  const a={entry:{id:0,start:3,end:8,kind:'text',exact:true,expected:'Alpha',frameId:'a'},start:{page:1,x:10,y:100},end:{page:1,x:45,y:100}};
  const b={...a,entry:{...a.entry,id:1,frameId:'b'},start:{page:2,x:10,y:100},end:{page:2,x:45,y:100}};
  assert.deepEqual(matchingSourceRegions([a,b],{start:4,end:6},'b'),[b]);
  assert.equal(locatePDFSource([a,b],{page:2,x:20,y:102,text:'Alpha'}).frameId,'b');
});
