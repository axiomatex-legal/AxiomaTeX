import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {analyzeLiveSource,liveRenderContext} from '../app/src/main/assets/live-source.mjs';
import {analyzeLiveEmbeds,mapLiveEmbedCursorMap} from '../app/src/main/assets/embed-live.mjs';
import {createEmbedResolver} from '../app/src/main/assets/embed-model.mjs';
import {createFragmentCursorMap,fragmentSourceCharacters,fragmentSourceOffsetAtPoint} from '../app/src/main/assets/fragment-cursor.mjs';

const raw=String.raw;
const source=fs.readFileSync(new URL('./fixtures/v32-navigation/outer-measure.tex',import.meta.url),'utf8');
const embedded=fs.readFileSync(new URL('./fixtures/v32-navigation/heine-borel.tex',import.meta.url),'utf8');
const preamble=raw`\usepackage{relsize}\newcommand{\eps}{\varepsilon}`;
const resolver=createEmbedResolver({notes:[{id:'outer',title:'Lebesgue Outer Measure',source},{id:'heine',title:'Heine-Borel Theorem and compact sets',source:embedded}]});
const layout=liveRenderContext(),parsed=analyzeLiveEmbeds(analyzeLiveSource(source,preamble,layout),source,{resolver,noteId:'outer',preamble,layout});
const token=parsed.tokens.find(token=>token.renderSource);
const glyph=(start,end=start+1)=>({char:'x',x:.15,y:.6,width:.02,height:.01,start,end});

test('A nested embed keeps exact host glyph offsets before and after expansion',()=>{
  assert.ok(token);assert.equal(source.slice(token.start,token.end),token.source);
  for(const phrase of ['countable set.','Recall the following:','this implies that','terminates','This process gives']){
    const at=token.source.indexOf(phrase);assert.ok(at>=0,phrase);
    const row=token.embedExpansion.sourceMap.find(row=>!row.generated&&row.sourceStart<=at&&at+phrase.length<=row.sourceEnd);
    assert.ok(row,phrase);
    const expanded=row.expandedStart+at-row.sourceStart;
    const input=Array.from({length:phrase.length},(_,offset)=>glyph(expanded+offset));
    const mapped=mapLiveEmbedCursorMap(token,input);
    assert.equal(mapped.length,phrase.length);
    for(let offset=0;offset<phrase.length;offset++){
      assert.equal(mapped[offset].start,at+offset);assert.equal(mapped[offset].end,at+offset+1);
      assert.deepEqual({...mapped[offset],start:input[offset].start,end:input[offset].end},input[offset]);
      assert.equal(fragmentSourceOffsetAtPoint(token.source,[mapped[offset]],.153,.604),at+offset);
    }
  }
  assert.equal(source.slice(token.start,token.end),token.source);
});

test('Generated embedded glyphs point only to the containing note reference',()=>{
  const row=token.embedExpansion.sourceMap.find(row=>row.generated);assert.ok(row);
  const input=[glyph(row.expandedStart),glyph(row.expandedStart+Math.floor((row.expandedEnd-row.expandedStart)/2)),glyph(row.expandedEnd-1)];
  const mapped=mapLiveEmbedCursorMap(token,input);
  assert.equal(mapped.length,input.length);
  for(const point of mapped){assert.equal(point.start,row.sourceStart);assert.equal(point.end,row.sourceEnd);assert.equal(point.generated,true);}
  assert.equal(token.source.slice(row.sourceStart,row.sourceEnd),'![[Heine-Borel Theorem and compact sets|Heine-Borel Theorem and compact sets]]{pdf=include}');
});

test('Map remapping retains ordinary maps and rejects missing or invalid provenance',()=>{
  const map=[glyph(0)];assert.equal(mapLiveEmbedCursorMap({source:'x'},map),map);
  assert.equal(mapLiveEmbedCursorMap({source:'x',renderSource:'expanded'},map),null);
  assert.equal(mapLiveEmbedCursorMap(token,null),null);
  assert.deepEqual(mapLiveEmbedCursorMap(token,[glyph(-1),glyph(0,token.renderSource.length+1),glyph(4,4)]),[]);
});

test('Generated theorem heading cannot consume the same source word in its body',()=>{
  const source=raw`\begin{definition}Definition here is repeated.\end{definition}`;
  const printed='Definition. Definition here is repeated.';
  const content={items:[{str:printed,transform:[10,0,0,10,0,0],height:10,width:printed.length*10,fontName:'test'}],styles:{test:{ascent:.8}}};
  const map=createFragmentCursorMap(source,content,{width:printed.length*10,height:10,projectPoint:(x,y)=>[x,8-y]});
  const at=printed.lastIndexOf('Definition');
  assert.equal(fragmentSourceOffsetAtPoint(source,map,(at+.2)/printed.length,.5),source.indexOf('Definition'));
});

for(const preamble of [raw`\usepackage [french] {babel}`,'\\RequirePackage\n[french]\n{babel}'])test('A spaced language package keeps its own proof heading: '+JSON.stringify(preamble),()=>{
  const characters=fragmentSourceCharacters(raw`\begin{proof}Proof ends.\end{proof}`,{preamble,generatedHeadings:true});
  assert.equal(characters.some(character=>character.generated),false);
});
