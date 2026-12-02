import test from 'node:test';
import assert from 'node:assert/strict';
import {createEmbedResolver,makeEmbedReference,embedRanges,embedHeading,expandEmbedsForPDF,expandEmbedsForLive,mapExpandedRange} from '../app/src/main/assets/embed-model.mjs';
import {createStoreEmbedResolver,getEmbedSignature,expandStoreEmbeds} from '../app/src/main/assets/embed-integration.mjs';

const note=(id,title,source,preamble='')=>({id,title,source,preamble});
test('same-array history replacement immediately refreshes Live and PDF dependency content',()=>{
  const host=note('host','Host','![[A]]{pdf=include}'),old=note('a','A','BEFORE_RESTORE'),store={current:{notes:[host,old],settings:{}},info:{token:'vault'},attachments:new Map()};
  const before=createStoreEmbedResolver(store),signature=getEmbedSignature(store,host),array=store.current.notes;
  assert.strictEqual(createStoreEmbedResolver(store),before);
  store.current.notes[1]={...old,source:'RESTORED_VERSION \\Restored',preamble:'\\newcommand{\\Restored}{context}'};
  const after=createStoreEmbedResolver(store);
  assert.strictEqual(store.current.notes,array);assert.notStrictEqual(after,before);assert.strictEqual(after.note('a'),store.current.notes[1]);
  assert.notEqual(getEmbedSignature(store,host),signature);
  for(const expansion of [expandStoreEmbeds({store,note:host}),expandEmbedsForLive(host.source,{resolver:after,noteId:host.id})]){
    assert.equal(expansion.ok,true);assert.match(expansion.source,/RESTORED_VERSION/);assert.doesNotMatch(expansion.source,/BEFORE_RESTORE/);assert.match(expansion.source,/newcommand\{\\Restored\}\{context\}/);
  }
  assert.equal(old.source,'BEFORE_RESTORE');
});
test('mutable source edits reuse the index while refreshed records change the current fragment',()=>{
  const a=note('a','A','First'),store={current:{notes:[a],settings:{}},info:{token:'v'},attachments:new Map()},first=createStoreEmbedResolver(store);
  a.source='Second';assert.strictEqual(createStoreEmbedResolver(store),first);assert.equal(first.resolve('A').source,'Second');
  store.current.notes[0]={...a};const second=createStoreEmbedResolver(store);assert.notStrictEqual(second,first);assert.strictEqual(createStoreEmbedResolver(store),second);
});
test('nested sibling theorem conflicts cannot silently relabel the earlier theorem',()=>{
  const notes=[note('a','A','![[B]]{pdf=include}\n![[C]]{pdf=include}'),note('b','B','\\begin{result}B body\\end{result}','\\newtheorem{result}{Theorem}'),note('c','C','\\begin{result}C body\\end{result}','\\newtheorem{result}{Lemma}')];
  const result=expandEmbedsForPDF('![[A]]{pdf=include}',{resolver:createEmbedResolver({notes}),noteId:'host'});
  assert.equal(result.ok,false);assert.equal(result.issues.filter(issue=>issue.code==='definition-conflict').length,1);
  assert.equal(result.issues[0].ownerNoteId,'a');assert.equal(result.issues[0].target,'c');
  assert.match(result.preamble,/newtheorem\{result\}\{Theorem\}/);assert.doesNotMatch(result.preamble,/Lemma/);assert.match(result.source,/B body/);assert.doesNotMatch(result.source,/C body/);
});
test('global theorem registry covers cousins, starred declarations and counter variants',()=>{
  for(const [first,second] of [
    ['\\newtheorem*{result}{Theorem}','\\newtheorem*{result}{Lemma}'],
    ['\\newtheorem{result}{Theorem}[section]','\\newtheorem{result}{Theorem}'],
    ['\\newtheorem{result}[theorem]{Theorem}','\\newtheorem{result}{Theorem}']]){
    const notes=[note('a','A','![[Left]]{pdf=include}\n![[Right]]{pdf=include}'),note('left','Left','![[B]]{pdf=include}'),note('right','Right','![[C]]{pdf=include}'),note('b','B','FIRST',first),note('c','C','SECOND',second)];
    const result=expandEmbedsForPDF('![[A]]{pdf=include}',{resolver:createEmbedResolver({notes})});
    assert.equal(result.ok,false);assert.ok(result.issues.some(issue=>issue.code==='definition-conflict'));assert.match(result.source,/FIRST/);assert.doesNotMatch(result.source,/SECOND/);
  }
});
test('identical nested theorems hoist once and independent local macros remain scoped',()=>{
  const theorem='\\newtheorem{result}{Result}',notes=[note('a','A','![[B]]{pdf=include}\n![[C]]{pdf=include}'),note('b','B','\\Value',theorem+'\n\\newcommand{\\Value}{B}'),note('c','C','\\Value',theorem+'\n\\newcommand{\\Value}{C}')];
  const result=expandEmbedsForPDF('![[A]]{pdf=include}',{resolver:createEmbedResolver({notes})});assert.equal(result.ok,true,JSON.stringify(result.issues));
  assert.equal(result.preamble.split(theorem).length-1,1);assert.match(result.source,/newcommand\{\\Value\}\{B\}/);assert.match(result.source,/newcommand\{\\Value\}\{C\}/);assert.doesNotMatch(result.preamble,/Value/);
});
test('constructed embeds must parse as one complete reference before insertion',()=>{
  for(const value of [{alias:'50% improvement'},{alias:'Cost $5'},{target:'50% note'},{selector:'Part $x$'},{target:'$math$'}])assert.throws(()=>makeEmbedReference({target:'A',pdf:'include',...value}),/plain text|plain-text/);
  for(const alias of ['Short heading','R&D_#1 ~ evidence^2','Café – résumé','A'.repeat(500)]){
    const source=makeEmbedReference({target:'A',selector:'#Part',alias,pdf:'include'}),refs=embedRanges(source);
    assert.equal(refs.length,1);assert.equal(refs[0].source,source);assert.equal(refs[0].alias,alias);assert.equal(refs[0].pdf,'include');
  }
});
test('PDF region uses the editable heading, dashed separators, gray inherited type and exact source mapping',()=>{
  const source='Host before.\n![[A|R&D_#1 ~ evidence^2]]{pdf=include}\nHost after.',a=note('a','A','Inherited body $x^2$.'),resolver=createEmbedResolver({notes:[a]}),before=JSON.stringify(a),result=expandEmbedsForPDF(source,{resolver}),ref=embedRanges(source)[0];
  assert.equal(embedHeading(ref,resolver.resolve(ref)),'R&D_#1 ~ evidence^2');assert.match(result.source,/\\underline\{/);assert.match(result.source,/\\leaders\\hbox/);assert.match(result.source,/\\color\[gray\]\{0\.30\}/);assert.match(result.source,/R\\&D\\_\\#1/);
  assert.doesNotMatch(result.source,/\\fbox|Embedded:|\\small\\sffamily/);assert.equal(JSON.stringify(a),before);
  const generated=result.sourceMap.find(row=>row.generated);assert.deepEqual(mapExpandedRange(result.sourceMap,{start:generated.expandedStart+3,end:generated.expandedEnd-2}),{start:ref.start,end:ref.end,generated:true,embedRange:{start:ref.start,end:ref.end}});
  const after=result.source.indexOf('Host after.');assert.deepEqual(mapExpandedRange(result.sourceMap,{start:after,end:after+11}),{start:source.indexOf('Host after.'),end:source.length,generated:false});
});
test('long headings stay breakable; omitted and pending bodies preserve explicit PDF choices',()=>{
  const resolver=createEmbedResolver({notes:[note('a','A','PRIVATE_CONTENT')]}),long=makeEmbedReference({target:'A',alias:'W'.repeat(400),pdf:'include'}),result=expandEmbedsForPDF(long,{resolver});
  assert.ok((result.source.match(/\\allowbreak/g)||[]).length>10);
  const omitted=expandEmbedsForPDF('![[A|Editable heading]]{pdf=omit}',{resolver});assert.equal(omitted.source,'');assert.doesNotMatch(omitted.preamble,/xcolor/);
  const pending=expandEmbedsForPDF('![[A|Editable heading]]',{resolver});assert.equal(pending.pending.length,1);assert.doesNotMatch(pending.source,/PRIVATE_CONTENT/);assert.match(pending.source,/underline\{Editable\}/);
  const imageReference=embedRanges('![[attachments/plot.png|200x100]]{pdf=include}')[0];assert.equal(embedHeading(imageReference,{kind:'image',label:'plot.png'}),'plot.png');assert.equal(imageReference.alias,'200x100');
});
