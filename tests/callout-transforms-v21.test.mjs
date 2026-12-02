import test from 'node:test';
import assert from 'node:assert/strict';
import {makeCalloutMetadata} from '../app/src/main/assets/callouts.mjs';
import {replaceCalloutRanges,remapCalloutAttachments,restoreDeletedFrameCallouts,rewriteCalloutLinks} from '../app/src/main/assets/callout-transforms.mjs';
import {renameWikiLinks} from '../app/src/main/assets/core.mjs';
import {deleteNoteTransaction,undoNoteDeletion} from '../app/src/main/assets/workspace-model.mjs';

function card(source,fragment,id){return makeCalloutMetadata({start:source.indexOf(fragment),source:fragment},{id,title:id});}
const first=String.raw`\begin{theorem}A preserved result.\end{theorem}`;
const second=String.raw`\begin{proof}See \includegraphics{attachments/short.png}.\end{proof}`;
const source=String.raw`\includegraphics{attachments/short.png}`+'\n'+first+'\n'+String.raw`\includegraphics{attachments/other.png}`+'\n'+second+'\n';

test('separate image filename replacements retain cards between edits and inside edited environments',()=>{
  const note={id:'note',source,callouts:[card(source,first,'between'),card(source,second,'containing')]},before=structuredClone(note);
  const result=remapCalloutAttachments(note,new Map([['attachments/short.png','attachments/restored-long-unique-file.png'],['attachments/other.png','attachments/b.jpg']]));
  assert.equal(result.callouts.length,2);assert.deepEqual(result.callouts.map(item=>item.id),['between','containing']);
  for(const item of result.callouts)assert.equal(result.source.slice(item.start,item.end),item.source);
  assert.equal(result.callouts[0].source,first);assert.match(result.callouts[1].source,/restored-long-unique-file/);
  assert.equal((result.source.match(/restored-long-unique-file/g)||[]).length,2);assert.doesNotMatch(result.source,/attachments\/(short|other)\.png/);
  assert.deepEqual(note,before,'Restoring a backup must not mutate its original record');
});

test('attachment restore updates Beamer frame source anchors separately from full deck offsets',()=>{
  const body='Frame prefix.\n'+source,note={id:'deck',source:'A document wrapper\n'+body,frameCallouts:{frameA:{source:body,callouts:[card(body,first,'frame-result'),card(body,second,'frame-proof')]}}};
  const before=structuredClone(note),result=remapCalloutAttachments(note,new Map([['attachments/short.png','attachments/renamed.png'],['attachments/other.png','attachments/restored-b.png']]));
  const frame=result.frameCallouts.frameA;assert.equal(frame.callouts.length,2);assert.equal(frame.source,result.source.slice('A document wrapper\n'.length));
  for(const item of frame.callouts)assert.equal(frame.source.slice(item.start,item.end),item.source);
  assert.deepEqual(note,before);assert.notEqual(frame.callouts[0].start,result.source.indexOf(first));
});

test('frame deletion Undo restores only the deleted frame while preserving newer survivor changes',()=>{
  const frame=title=>({source:'$x$',callouts:[makeCalloutMetadata({source:'$x$'},{id:title,title})]});
  const previous={deleted:frame('deleted-card'),edited:frame('old-title'),removed:frame('old-card')};
  const current={edited:frame('new-title'),added:frame('new-card')},snapshot=structuredClone(current);
  const restored=restoreDeletedFrameCallouts(current,previous,'deleted');
  assert.deepEqual(restored.deleted,previous.deleted);assert.deepEqual(restored.edited,current.edited);assert.deepEqual(restored.added,current.added);assert.equal(restored.removed,undefined);
  restored.deleted.callouts[0].title='Changed after Undo';assert.equal(previous.deleted.callouts[0].title,'deleted-card');assert.deepEqual(current,snapshot);
});

test('known replacements reject overlapping or invalid edits without changing source records',()=>{
  const cards=[card(source,first,'result')],snapshot=structuredClone(cards);
  assert.throws(()=>replaceCalloutRanges(source,cards,[{start:0,end:10,text:'x'},{start:5,end:12,text:'y'}]),/Invalid/);
  assert.throws(()=>replaceCalloutRanges(source,cards,[{start:-1,end:0,text:'x'}]),/Invalid/);
  assert.deepEqual(cards,snapshot);
});

const linkTheorem=String.raw`\begin{theorem}Use [[Original name|this result]].\end{theorem}`;
const linkProof=String.raw`\begin{proof}The statement follows from [[Original name]].\end{proof}`;
const linkedSource='Before [[Original name]].\n'+linkTheorem+'\nBetween [[Original name|a reference]].\n'+linkProof+'\nAfter [[Original name]].';
const linkedCards=text=>[card(text,linkTheorem,'linked-result'),card(text,linkProof,'linked-proof')];
const icon='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('renaming multiple links preserves intervening and containing cards in notes and frame bodies',()=>{
  const note={id:'links',source:linkedSource,callouts:linkedCards(linkedSource),frameCallouts:{frame1:{source:'Frame start.\n'+linkedSource,callouts:linkedCards('Frame start.\n'+linkedSource)}}},before=structuredClone(note);
  const renamed=rewriteCalloutLinks(note,text=>renameWikiLinks(text,'Original name','A substantially longer renamed note'));
  for(const record of [renamed,renamed.frameCallouts.frame1]){
    assert.equal(record.callouts.length,2);assert.deepEqual(record.callouts.map(item=>item.id),['linked-result','linked-proof']);
    for(const item of record.callouts)assert.equal(record.source.slice(item.start,item.end),item.source);
    assert.equal((record.source.match(/A substantially longer renamed note/g)||[]).length,5);
    assert.match(record.callouts[0].source,/\|this result\]\]/);assert.doesNotMatch(record.source,/Original name/);
  }
  assert.deepEqual(note,before);
});

test('deletion Undo restores multiple links and keeps intervening peer callout metadata edits',()=>{
  const related={id:'related',title:'Related',source:linkedSource,callouts:linkedCards(linkedSource),updatedAt:'original-time',frameCallouts:{frame1:{source:linkedSource,callouts:linkedCards(linkedSource)}}};
  const vault={notes:[{id:'target',title:'Original name',source:'Target note.'},related],activeId:'related'},before=structuredClone(related);
  const transaction=deleteNoteTransaction(vault,'target',{updatedAt:'deletion-time'});
  assert.doesNotMatch(related.source,/\[\[/);assert.equal(related.callouts.length,2);
  related.callouts[0].title='A newer peer title';Object.assign(related.callouts[1],{icon,iconSide:'right'});
  related.frameCallouts.frame1.callouts[0].title='A newer frame title';Object.assign(related.frameCallouts.frame1.callouts[1],{icon,iconSide:'right'});
  const result=undoNoteDeletion(vault,transaction);assert.deepEqual(result,{restored:true,skipped:0});assert.equal(related.source,before.source);
  assert.equal(related.callouts[0].title,'A newer peer title');assert.equal(related.callouts[1].iconSide,'right');
  assert.equal(related.frameCallouts.frame1.source,before.frameCallouts.frame1.source);assert.equal(related.frameCallouts.frame1.callouts[0].title,'A newer frame title');assert.equal(related.frameCallouts.frame1.callouts[1].iconSide,'right');
  for(const record of [related,related.frameCallouts.frame1])for(const item of record.callouts)assert.equal(record.source.slice(item.start,item.end),item.source);
  assert.equal(vault.notes.find(note=>note.id==='target').source,'Target note.');assert.equal(related.updatedAt,'original-time');
});
