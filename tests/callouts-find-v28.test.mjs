import test from 'node:test';
import assert from 'node:assert/strict';
import {findLatexMatches,replaceLatexMatches} from '../app/src/main/assets/editor-tools.mjs';
import {normalizeCallouts,analyzeCalloutSource} from '../app/src/main/assets/callouts.mjs';
import {replaceCalloutRanges,invertSourceEdits} from '../app/src/main/assets/callout-transforms.mjs';

const raw=String.raw;
const equation=raw`\begin{equation}x=x\end{equation}`;
const proof=raw`\begin{proof}cat child. `+equation+raw` cat conclusion.\end{proof}`;
const theorem=raw`\begin{theorem}cat introduction. `+proof+raw` cat ending.\end{theorem}`;
const middle=raw`\begin{remark}An untouched card.\end{remark}`;
const source='cat before\n'+theorem+'\n'+middle+'\n'+equation+'\ncat after';
const cards=normalizeCallouts([theorem,proof,equation,middle,equation].map((fragment,i)=>{
  const start=i===4?source.lastIndexOf(fragment):source.indexOf(fragment);
  return {id:['parent','child','grandchild','between','duplicate'][i],start,end:start+fragment.length,source:fragment,title:'Saved title '+i,
    collapsed:i===2,appearance:{titleFontSize:16+i,accent:'#456789'}};
}),source);
const identity=items=>items.map(({start,end,source,...item})=>item);
const apply=(text,items,query,replacement,options={})=>{
  const plan=replaceLatexMatches(text,query,replacement,options),result=replaceCalloutRanges(text,items,plan.sourceEdits,{preserveIdentity:true});
  assert.equal(result.source,plan.source);assert.ok(result.callouts.every(card=>card.source===result.source.slice(card.start,card.end)));
  return {...result,plan};
};

test('Find is read-only and Replace All preserves nested IDs plus untouched cards between matches',()=>{
  const before=structuredClone(cards);assert.equal(findLatexMatches(source,'cat').total,6);assert.deepEqual(cards,before);
  const result=apply(source,cards,'cat','longer kitten');
  assert.deepEqual(identity(result.callouts),identity(cards));
  assert.equal(result.callouts.find(card=>card.id==='between').source,middle);
  assert.equal(result.callouts.find(card=>card.id==='grandchild').source,equation);
  assert.equal(result.plan.sourceEdits.length,6);
  assert.deepEqual(result.plan.sourceEdits.map(edit=>source.slice(edit.start,edit.end)),Array(6).fill('cat'));
});

test('Independent edits of repeated equations keep their original identities',()=>{
  const result=apply(source,cards,'x=x','x^{2}=y+1');
  assert.deepEqual(identity(result.callouts),identity(cards));
  const copies=result.callouts.filter(card=>['grandchild','duplicate'].includes(card.id));
  assert.equal(copies.length,2);assert.notEqual(copies[0].start,copies[1].start);assert.equal(copies[0].source,copies[1].source);
});

test('Regex captures inside all levels preserve every saved card and exact offsets',()=>{
  const result=apply(source,cards,raw`(cat|x)`,raw`[$1]`,{regex:true});
  assert.equal(result.source,source.replace(/(cat|x)/g,'[$1]'));
  assert.deepEqual(identity(result.callouts),identity(cards));
});

test('A broad regex may edit both parent paragraphs without replacing its unchanged descendants',()=>{
  const result=apply(source,cards,raw`cat introduction\. ([\s\S]*?) cat ending\.`,raw`A revised introduction. $1 A revised ending.`,{regex:true});
  assert.equal(result.plan.sourceEdits.length,1);assert.deepEqual(identity(result.callouts),identity(cards));
  assert.equal(result.callouts.find(card=>card.id==='child').source,proof);
  assert.equal(result.callouts.find(card=>card.id==='grandchild').source,equation);
});

test('Broad regex changes around duplicate children remain anchored to ordered local occurrences',()=>{
  const parent=raw`\begin{theorem}start `+equation+' middle '+equation+raw` finish\end{theorem}`;
  const children=[{id:'outer',start:0,end:parent.length,source:parent},...[parent.indexOf(equation),parent.lastIndexOf(equation)].map((start,i)=>({id:'copy'+i,start,end:start+equation.length,source:equation}))];
  const result=apply(parent,children,raw`start ([\s\S]*) finish`,raw`New start $1 New finish`,{regex:true});
  assert.deepEqual(result.callouts.map(card=>card.id),['outer','copy0','copy1']);
  assert.equal(result.callouts[1].start,result.source.indexOf(equation));assert.equal(result.callouts[2].start,result.source.lastIndexOf(equation));
});

test('One broad replacement may change two card bodies while retaining both IDs and their exact boundary',()=>{
  const text=equation+'\n\n'+equation;
  const records=[0,equation.length+2].map((start,i)=>({id:'card'+i,start,end:start+equation.length,source:equation,title:'Keep '+i}));
  const result=apply(text,records,raw`(\\begin\{equation\})x=x(\\end\{equation\}\s*\\begin\{equation\})x=x(\\end\{equation\})`,raw`$1y^2=z$2a=b^3$3`,{regex:true});
  assert.deepEqual(identity(result.callouts),identity(records));
  assert.equal(result.callouts[0].source,raw`\begin{equation}y^2=z\end{equation}`);
  assert.equal(result.callouts[1].source,raw`\begin{equation}a=b^3\end{equation}`);
});

test('Within-match refinement replays exactly for diverse replacement text',()=>{
  let seed=123456;
  const random=n=>{seed=(seed*1664525+1013904223)>>>0;return seed%n;};
  for(let sample=0;sample<300;sample++){
    const alphabet='ab{}\\\nxy',before=Array.from({length:random(70)},()=>alphabet[random(alphabet.length)]).join(''),after=Array.from({length:random(70)},()=>alphabet[random(alphabet.length)]).join('');
    const text='prefix '+before+' suffix',result=replaceCalloutRanges(text,[],[{start:7,end:7+before.length,text:after}],{preserveIdentity:true});
    assert.equal(result.source,'prefix '+after+' suffix');
  }
});

test('Replacing a whole selected card keeps its ID and presentation',()=>{
  const changed=raw`\begin{align}a&=b+c\end{align}`;
  const result=apply(source,cards,equation,changed);
  assert.deepEqual(identity(result.callouts),identity(cards));
  assert.equal(result.callouts.find(card=>card.id==='grandchild').source,changed);
  assert.equal(result.callouts.find(card=>card.id==='duplicate').source,changed);
});

test('Temporarily broken delimiters keep editable saved cards instead of discarding metadata',()=>{
  const result=apply(source,cards,raw`\end{equation}`,raw`\end{equatio`);
  assert.deepEqual(identity(result.callouts),identity(cards));
  assert.deepEqual(normalizeCallouts(result.callouts,result.source),result.callouts);
  const parsed=analyzeCalloutSource(result.source,'',{widthEm:35},result.callouts);
  const collect=tokens=>tokens.flatMap(token=>[...(token.callout?[token.callout.id]:[]),...collect(token.parts||[])]);
  assert.deepEqual(collect(parsed.tokens),cards.map(card=>card.id));
});

test('Deleting body text and no-op replacements preserve metadata; deliberate whole-card deletion removes only that card',()=>{
  const emptied=apply(source,cards,'x=x','');assert.deepEqual(identity(emptied.callouts),identity(cards));
  const noChange=apply(source,cards,'cat','cat');assert.deepEqual(noChange.callouts,cards);assert.deepEqual(noChange.plan.sourceEdits,[]);
  const deleted=apply(source,cards,middle,'');assert.deepEqual(deleted.callouts.map(card=>card.id),cards.filter(card=>card.id!=='between').map(card=>card.id));
});

test('Inverse source edits restore exact source and callout metadata after an atomic replacement',()=>{
  const result=apply(source,cards,'cat','k');
  const undo=invertSourceEdits(result.plan.sourceEdits.map(edit=>({...edit,before:source.slice(edit.start,edit.end)})));
  const restored=replaceCalloutRanges(result.source,result.callouts,undo,{preserveIdentity:true});
  assert.equal(restored.source,source);assert.deepEqual(restored.callouts,cards);
});

test('Only boundary whitespace, comments and paragraph terminators become hidden presentation atoms',()=>{
  const whitespace='\n\n% preserved trailing comment\n'+raw`\par`+'\n';
  const parent=raw`\begin{theorem}`+whitespace+proof+whitespace+raw`\end{theorem}`;
  const records=[{id:'parent',start:0,end:parent.length,source:parent},{id:'child',start:parent.indexOf(proof),end:parent.indexOf(proof)+proof.length,source:proof}];
  const parsed=analyzeCalloutSource(parent,'',{widthEm:35},records),outer=parsed.tokens[0];
  assert.equal(outer.source,parent);assert.equal(outer.parts.map(token=>token.source).join(''),whitespace+proof+whitespace);
  assert.equal(outer.parts[0].hiddenKind,'callout-boundary');assert.equal(outer.parts.at(-1).hiddenKind,'callout-boundary');
  assert.equal(outer.parts.find(token=>token.callout).calloutEdgeStart,true);assert.equal(outer.parts.find(token=>token.callout).calloutEdgeEnd,true);
  assert.ok(!parsed.renderTokens.some(token=>token.source===whitespace));
});

test('Explicit spacing and visible escaped percent remain rendered, and prose paragraphs stay exact',()=>{
  for(const suffix of [raw`\vspace{2cm}`,raw`\%`,raw`\parskip=2em`]){
    const prose='First paragraph.\n\nSecond paragraph.\n',parent=raw`\begin{theorem}`+prose+proof+'\n'+suffix+raw`\end{theorem}`;
    const records=[{id:'parent',start:0,end:parent.length,source:parent},{id:'child',start:parent.indexOf(proof),end:parent.indexOf(proof)+proof.length,source:proof}];
    const parsed=analyzeCalloutSource(parent,'',{widthEm:35},records),outer=parsed.tokens[0];
    assert.equal(outer.parts[0].source,prose);assert.equal(outer.parts[0].hidden,undefined);
    assert.ok(parsed.renderTokens.some(token=>token.source.includes(suffix)));assert.equal(outer.parts.find(token=>token.callout).calloutEdgeEnd,undefined);
  }
});

test('Rejected oversized replacements carry no edits, including an unchanged long suffix',()=>{
  const source='a'+'x'.repeat(50),result=replaceLatexMatches(source,'a','ab',{maxLength:51});
  assert.ok(result.error);assert.deepEqual(result.sourceEdits,[]);assert.equal(result.source,source);
});
