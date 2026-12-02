import test from 'node:test';
import assert from 'node:assert/strict';
import {NoteDiscoveryIndex,parseNoteSearchQuery,findNoteBacklinks,discoverySelection,discoverySourceKey} from '../app/src/main/assets/note-discovery.mjs';
import {createBeamerDeck,parseBeamerDeck,updateBeamerFrame} from '../app/src/main/assets/beamer-model.mjs';
import {prepareMarkdownImport} from '../app/src/main/assets/markdown-import-core.mjs';

const note=(id,title,source)=>({id,title,source});
test('Search matches all case-insensitive terms, ranks titles, and supports exact phrases',()=>{
  const index=new NoteDiscoveryIndex().update([note('1','Outer measure','Monotonicity proof'),note('2','Physics','A measure of the outer boundary'),note('3','Measure','No other word')]);
  assert.deepEqual(index.search('outer measure').results.map(x=>x.noteId),['1','2']);
  assert.deepEqual(index.search('"outer measure"').results.map(x=>x.noteId),['1']);
  assert.equal(index.search('proof outer').results[0].noteId,'1');
  assert.deepEqual(parseNoteSearchQuery('"a phrase" WORD word'),['a phrase','word']);
  assert.deepEqual(index.search('   ').results,[]);
});
test('Accents, decomposed characters, emoji offsets, and line breaks retain exact source ranges',()=>{
  const source='😀 Intro\nCAFE\u0301 and outer\n  measure';const n=note('n','Unicode',source),vault={notes:[n]};
  const index=new NoteDiscoveryIndex().update(vault.notes),cafe=index.search('cafe').results[0],phrase=index.search('"outer measure"').results[0];
  assert.equal(cafe.matchText,'CAFE\u0301');assert.equal(cafe.start,source.indexOf('CAFE'));assert.equal(cafe.line,2);
  assert.equal(phrase.matchText,'outer\n  measure');assert.equal(discoverySelection(vault,phrase).start,source.indexOf('outer'));
});
test('A changed or deleted source cannot be navigated using old results',()=>{
  const n=note('n','Item','abc target xyz'),vault={notes:[n]},index=new NoteDiscoveryIndex().update(vault.notes),result=index.search('target').results[0];
  assert.ok(discoverySelection(vault,result));n.source='abc target xyz!';assert.equal(discoverySelection(vault,result),null);
  index.update([]);assert.equal(index.search('target').total,0);assert.equal(discoverySelection({notes:[]},result),null);
  assert.notEqual(discoverySourceKey('abc'),discoverySourceKey('abd'));
});
test('Expanded ligatures and removed combining marks map complete matches to original UTF-16',()=>{
  const source='\u0301The oﬃce\u0301 has\t\n  emoji 😀 and oﬃce again.',vault={notes:[note('n','Text',source)]};
  const index=new NoteDiscoveryIndex().update(vault.notes),office=index.search('office').results[0],emoji=index.search('😀').results[0],phrase=index.search('"has emoji"').results[0];
  assert.equal(office.matchText,'oﬃce\u0301');assert.equal(emoji.matchText,'😀');assert.equal(phrase.matchText,'has\t\n  emoji');
  assert.ok(discoverySelection(vault,office));assert.ok(discoverySelection(vault,emoji));assert.ok(discoverySelection(vault,phrase));
});
test('Live index refreshes renamed titles, edits and removals while preserving other records',()=>{
  const a=note('a','Alpha','First'),b=note('b','Beta','Second'),index=new NoteDiscoveryIndex().update([a,b]),cached=index.notes.get('b');
  a.title='Gamma';a.source='New proof';index.update([a,b]);assert.equal(index.notes.get('b'),cached);
  assert.equal(index.search('alpha').total,0);assert.equal(index.search('new gamma').total,1);
  index.update([a]);assert.equal(index.search('second').total,0);
});
test('Search snippets keep markup literal and results have bounded counts',()=>{
  const notes=Array.from({length:8},(_,i)=>note(String(i),'<img onerror=bad> '+i,'<script>alert(1)</script> '+i));
  const out=new NoteDiscoveryIndex().update(notes).search('script',{limit:3});assert.equal(out.total,8);assert.equal(out.results.length,3);assert.match(out.results[0].snippet.text,/<script>/);
});
test('Backlinks use true targets and source offsets, skip comments, code, math and aliases as targets',()=>{
  const source=String.raw`See [[Target|(Lebesgue) measure]] and [[Target]].
% [[Target]] ignored
$[[Target]]$
\verb|[[Target]]|
\begin{verbatim}[[Target]]\end{verbatim}
[[Other|Target]]`;
  const vault={notes:[note('target','Target',''),note('other','Other',''),note('from','Proof',source)]};
  const backlinks=findNoteBacklinks(vault,'target');assert.equal(backlinks.references,2);assert.equal(backlinks.groups.length,1);
  assert.equal(backlinks.groups[0].matches[0].alias,'(Lebesgue) measure');
  for(const match of backlinks.groups[0].matches)assert.equal(discoverySelection(vault,match).source.slice(match.start,match.end),match.matchText);
});
test('Backlinks respect case-normalized full paths, rename updates and vault boundaries',()=>{
  const target=note('t','Analysis/Outer measure',''),from=note('f','Proof','[[ Analysis/OUTER measure |short name]]');
  const vault={notes:[target,from]};assert.equal(findNoteBacklinks(vault,'t').references,1);
  target.title='Analysis/Measure';from.source='[[Analysis/Measure|short name]]';assert.equal(findNoteBacklinks(vault,'t').references,1);
  assert.equal(findNoteBacklinks({notes:[{...target,id:'elsewhere'}]},'elsewhere').references,0);
  assert.equal(findNoteBacklinks({notes:[target,{...target,id:'duplicate'},from]},'t').references,0);
});
test('Imported relative folder links and display aliases resolve into actual backlinks',()=>{
  const imported=prepareMarkdownImport({files:[{path:'Analysis/Measure.md',source:'# Measure\nDefinition.'},{path:'Analysis/Proof.md',source:'Use [[Measure|outer measure]].'}],id:(()=>{let n=0;return()=>String(++n);})()});
  const target=imported.notes.find(n=>n.title==='Analysis/Measure');assert.ok(target);const found=findNoteBacklinks({notes:imported.notes},target.id);assert.equal(found.references,1);assert.equal(found.groups[0].matches[0].alias,'outer measure');
});
test('Beamer search and backlinks select the frame body instead of protected deck wrappers',()=>{
  let deck=createBeamerDeck({title:'A course',includeTitlePage:false}),frame=parseBeamerDeck(deck.source,deck.beamer).frames[0];
  deck=updateBeamerFrame(deck.source,deck.beamer,frame.id,'A unique derivation and [[Target|result]].');
  const n={id:'deck',title:'Course',kind:'beamer',...deck},vault={notes:[n,note('t','Target','')]},result=new NoteDiscoveryIndex().update(vault.notes).search('unique derivation').results[0];
  assert.equal(result.frameId,frame.id);assert.equal(result.kind,'beamer');assert.equal(discoverySelection(vault,result).source.startsWith('A unique'),true);
  const match=findNoteBacklinks(vault,'t').groups[0].matches[0];assert.equal(match.frameId,frame.id);assert.equal(discoverySelection(vault,match).source.slice(match.start,match.end),'[[Target|result]]');
  const imported={id:'imported',title:'Raw TeX import',source:deck.source},rawResult=new NoteDiscoveryIndex().update([imported]).search('unique').results[0];assert.equal(rawResult.kind,'beamer');assert.equal(discoverySelection({notes:[imported]},rawResult).source.includes('A unique'),true);
});
