import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCallouts,makeCalloutMetadata,remapCallouts,primaryCallouts,calloutEffectiveAppearance,analyzeCalloutSource} from '../app/src/main/assets/callouts.mjs';
import {liveTokenAtSelection,replaceLiveSourceRange} from '../app/src/main/assets/live-source.mjs';
import {fragmentSourceCharacters,createFragmentCursorMap,fragmentSourceOffsetAtPoint} from '../app/src/main/assets/fragment-cursor.mjs';
import {replaceCalloutContent} from '../app/src/main/assets/callout-transforms.mjs';

const math=String.raw`\begin{equation}x=x+1\end{equation}`;
const child=String.raw`\begin{proof}A child. `+math+String.raw` After.\end{proof}`;
const outer=String.raw`\begin{theorem}Before. `+child+String.raw` End.\end{theorem}`;
const source='Introduction.\n'+outer+'\nOutside.\n'+math;
const card=(fragment,id,appearance={})=>makeCalloutMetadata({start:source.indexOf(fragment),source:fragment},{id,title:id,appearance});
const cards=[card(outer,'outer'),card(child,'child'),card(math,'inner')];

test('containment preserves arbitrary nesting; crossings and identical spans are rejected',()=>{
  assert.deepEqual(normalizeCallouts(cards.toReversed(),source).map(c=>c.id),['outer','child','inner']);
  const cross={id:'cross',start:cards[1].start+1,end:cards[0].end+2,source:source.slice(cards[1].start+1,cards[0].end+2)};
  assert.equal(normalizeCallouts([...cards,cross,{...cards[0],id:'same'}],source).length,3);
  const text='x'.repeat(240),deep=Array.from({length:100},(_,i)=>makeCalloutMetadata({start:i,source:text.slice(i,text.length-i)},{id:'level-'+i}));
  assert.equal(normalizeCallouts(deep,text).length,100);
});

test('exact Enter/typing edits before repeated environments keep every anchored identity',()=>{
  let text=source,items=cards;
  for(let index=0;index<12;index++){
    const edit={start:items[0].start,end:items[0].start,text:index%2?'\n':'Earlier prose.\n'},next=text.slice(0,edit.start)+edit.text+text.slice(edit.end);
    items=remapCallouts(text,next,items,edit);text=next;
    assert.deepEqual(items.map(c=>c.id),['outer','child','inner']);
    for(const item of items)assert.equal(text.slice(item.start,item.end),item.source);
  }
  const first=source.indexOf(math),last=source.lastIndexOf(math),duplicate=makeCalloutMetadata({start:last,source:math},{id:'duplicate'});
  const edit={start:first,end:first+math.length,text:''},next=source.slice(0,first)+source.slice(edit.end);
  const result=remapCallouts(source,next,[...cards,duplicate],edit);
  assert.deepEqual(result.map(c=>c.id),['outer','child','duplicate']);
  assert.equal(result.at(-1).start,next.lastIndexOf(math));
});

test('editing a third-level body updates ancestors and preserves their independent presentation',()=>{
  const edit={start:source.indexOf('x=x')+2,end:source.indexOf('x=x')+3,text:'y^2'},next=source.slice(0,edit.start)+edit.text+source.slice(edit.end);
  const result=remapCallouts(source,next,cards,edit);
  assert.deepEqual(result.map(c=>c.id),['outer','child','inner']);
  assert.ok(result.every(c=>c.source===next.slice(c.start,c.end)&&c.source.includes('y^2')));
});

test('unfinished LaTeX typed outside a card cannot absorb its presentation anchor',()=>{
  const edit={start:0,end:0,text:'\\begin{remark}\n'},next=edit.text+source,shifted=remapCallouts(source,next,cards,edit);
  const parsed=analyzeCalloutSource(next,'',{widthEm:40},shifted);
  assert.equal(parsed.complete,false);
  assert.deepEqual(parsed.tokens.filter(token=>token.callout).map(token=>token.callout.id),['outer']);
  assert.equal(parsed.tokens.map(token=>token.source).join(''),next);
});

test('separate edits before and after children in an outer dialog preserve every descendant',()=>{
  const first={start:outer.indexOf('Before.'),end:outer.indexOf('Before.')+7,text:'An expanded introduction.'};
  let body=outer.slice(0,first.start)+first.text+outer.slice(first.end);
  const second={start:body.indexOf(' End.'),end:body.indexOf(' End.')+5,text:' A revised conclusion.'};
  body=body.slice(0,second.start)+second.text+body.slice(second.end);
  const result=replaceCalloutContent(source,cards,cards[0],body,[first,second]);
  assert.deepEqual(result.callouts.map(c=>c.id),['outer','child','inner']);
  assert.equal(result.callouts[1].source,child);assert.equal(result.callouts[2].source,math);
  assert.ok(result.callouts.every(c=>result.source.slice(c.start,c.end)===c.source));
});

test('global typography applies only to primary cards and local properties take priority',()=>{
  const defaults={titleColor:'#123456',titleFontSize:22,fontSize:30,fontStyle:'italic'};
  assert.deepEqual(primaryCallouts(cards).map(c=>c.id),['outer']);
  assert.deepEqual(calloutEffectiveAppearance(cards[1],cards,defaults),{});
  assert.deepEqual(calloutEffectiveAppearance({...cards[0],appearance:{fontSize:25}},cards,defaults),{titleColor:'#123456',fontStyle:'italic',fontSize:25,titleFontSize:22});
  const parsed=analyzeCalloutSource(source,'',{widthEm:40},[{...cards[0],title:'Result $x^2$'},...cards.slice(1)],{defaults});
  const root=parsed.tokens.find(t=>t.callout),nested=root.parts.find(t=>t.callout),inner=nested.parts.find(t=>t.callout);
  assert.equal(root.calloutAppearance.fontSize,30);assert.deepEqual(nested.calloutAppearance,{});assert.equal(inner.calloutDepth,2);
  assert.ok(parsed.renderTokens.some(t=>t.titleFor==='outer'&&t.source==='Result $x^2$'));
  assert.equal(parsed.renderTokens.filter(t=>t.source===math).length,2,'One nested formula and one independent duplicate');
  assert.ok(!parsed.renderTokens.some(t=>t.source===outer||t.source===child),'Composite bodies do not duplicate their nested source');
});

test('the exact selected nested environment becomes the callout candidate',()=>{
  const start=source.indexOf('x=x')+1,token=liveTokenAtSelection(source,{start,end:start});
  assert.equal(token.source,math);assert.equal(token.start,source.indexOf(math));
  const proofAt=source.indexOf('A child')+2;assert.equal(liveTokenAtSelection(source,{start:proofAt,end:proofAt}).source,child);
});

test('protected Live replacements report the actual exact edit used to remap metadata',()=>{
  const text=String.raw`\documentclass{article}`+'\n'+String.raw`\begin{document}`+'\n'+source+'\n'+String.raw`\end{document}`;
  const at=text.indexOf(outer),replacement=replaceLiveSourceRange(text,{start:at,end:at},'\n');
  assert.deepEqual(replacement.sourceEdit,{start:at,end:at,text:'\n'});
  const {start,end,text:inserted}=replacement.sourceEdit;
  assert.equal(text.slice(0,start)+inserted+text.slice(end),replacement.source);
});

test('rendered point mapping follows source glyphs and mathematical commands',()=>{
  const tex=String.raw`\textbf{Alpha middle omega} $\alpha+1$`;
  const printed='Alpha middle omega α+1',items=[{str:printed,transform:[12,0,0,12,0,12],width:printed.length*10,height:12,fontName:'f'}];
  const map=createFragmentCursorMap(tex,{items,styles:{f:{ascent:1}}},{width:printed.length*10,height:20,projectPoint:(x,y)=>[x,y]});
  const middle=map.find(item=>item.start===tex.indexOf('middle'));
  assert.equal(fragmentSourceOffsetAtPoint(tex,map,middle.x+middle.width*.1,middle.y+.1),tex.indexOf('middle'));
  const alpha=map.find(item=>item.start===tex.indexOf('\\alpha'));
  assert.equal(fragmentSourceOffsetAtPoint(tex,map,alpha.x+alpha.width*.9,alpha.y+.1),tex.indexOf('\\alpha')+6);
  assert.ok(fragmentSourceCharacters(tex).some(item=>item.char==='α'&&tex.slice(item.start,item.end)==='\\alpha'));
});
