import test from 'node:test';
import assert from 'node:assert/strict';
import {createNoteTransaction,sourceNavigationCandidates} from '../app/src/main/assets/workspace-model.mjs';

test('new note uses requested vault transaction and normalizes title',()=>{
  const vault={notes:[],activeId:''};const created=createNoteTransaction(vault,'  Measurability  ',{id:'new',updatedAt:'fixed'});
  assert.equal(created.existing,false);assert.equal(vault.activeId,'new');assert.deepEqual(vault.notes,[{id:'new',title:'Measurability',source:'',updatedAt:'fixed'}]);
  const second=createNoteTransaction(vault,'MEASURABILITY',{id:'newer'});assert.equal(second.existing,true);assert.equal(second.note.id,'new');assert.equal(vault.notes.length,1);
});
test('invalid note titles and full vault fail without modifying contents',()=>{
  for(const title of ['', 'Bad|name','[bad]','bad\nname','x'.repeat(121)]){const vault={notes:[],activeId:''};assert.throws(()=>createNoteTransaction(vault,title,{id:'new'}));assert.deepEqual(vault,{notes:[],activeId:''});}
  const vault={notes:Array.from({length:10000},(_,i)=>({id:String(i),title:'n'+i})),activeId:'0'};assert.throws(()=>createNoteTransaction(vault,'new',{id:'new'}),/limit/);assert.equal(vault.notes.length,10000);
});
const pane=(id,{mode='live',minimized=false,doc='a',kind='note'}={})=>({id,state:{minimized},controller:{getMode:()=>mode,getSyncIdentity:()=>({documentId:doc,kind,role:mode==='pdf'?'pdf':'editor'})}});
test('PDF navigation prefers visible Live then Source then a minimized same-note editor',()=>{
  const pdf=pane('pdf',{mode:'pdf'}),source=pane('source',{mode:'source'}),live=pane('live'),min=pane('min',{minimized:true}),other=pane('other',{doc:'b'});
  const list=[pdf,min,source,other,live];assert.deepEqual(sourceNavigationCandidates(list,pdf,{documentId:'a',viewKind:'note'}).map(p=>p.id),['live','source','min']);
  assert.equal(sourceNavigationCandidates([pdf,other],pdf,{documentId:'a',viewKind:'note'}).length,0);
});
test('presentation navigation never opens a notes editor with the same ID',()=>{
  const pdf=pane('pdf',{mode:'pdf',kind:'beamer'}),note=pane('note'),frame=pane('frame',{kind:'beamer'});
  assert.deepEqual(sourceNavigationCandidates([pdf,note,frame],pdf,{documentId:'a',viewKind:'beamer'}).map(p=>p.id),['frame']);
});
