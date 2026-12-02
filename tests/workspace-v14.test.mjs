import test from 'node:test';
import assert from 'node:assert/strict';
import {unlinkNoteReferences,deleteNoteTransaction,undoNoteDeletion,moveToSlot} from '../app/src/main/assets/workspace-model.mjs';
import {validPDFBytes} from '../app/src/main/assets/local-pdf-viewer.mjs';

test('unlinking retains aliases and valid LaTeX without changing comments or math',()=>{
  const source=String.raw`See [[ Outer measure | Outer_1 & probability ]] and [[Elsewhere]]. $[[Outer measure]]$ % [[Outer measure]]
\verb|[[Outer measure]]|`;
  assert.equal(unlinkNoteReferences(source,'OUTER MEASURE'),String.raw`See Outer\_1 \& probability and [[Elsewhere]]. $[[Outer measure]]$ % [[Outer measure]]
\verb|[[Outer measure]]|`);
});
test('deletion removes one note and Undo restores incoming links and note order',()=>{
  const vault={notes:[{id:'a',title:'A',source:'[[B|short]]'},{id:'b',title:'B',source:'Keep B'},{id:'c',title:'C',source:'[[A]] [[B]]'}],activeId:'b'},original=structuredClone(vault);
  const transaction=deleteNoteTransaction(vault,'b',{emptyId:'new'});assert.deepEqual(vault.notes.map(note=>note.id),['a','c']);assert.equal(vault.notes[0].source,'short');assert.equal(vault.notes[1].source,'[[A]] B');assert.equal(vault.activeId,'a');
  assert.deepEqual(undoNoteDeletion(vault,transaction),{restored:true,skipped:0});assert.deepEqual(vault.notes.map(note=>({id:note.id,title:note.title,source:note.source})),original.notes);
});
test('Undo preserves work performed after the deletion',()=>{
  const vault={notes:[{id:'a',title:'A',source:'[[B]]'},{id:'b',title:'B',source:'Keep B'}],activeId:'a'},transaction=deleteNoteTransaction(vault,'b',{emptyId:'new'});vault.notes[0].source+=' New work.';
  assert.deepEqual(undoNoteDeletion(vault,transaction),{restored:true,skipped:1});assert.equal(vault.notes[0].source,'B New work.');assert.equal(vault.notes[1].source,'Keep B');
});
test('last-note deletion keeps an empty editor and Undo removes only unchanged scratch',()=>{
  const vault={notes:[{id:'a',title:'A',source:'Original'}],activeId:'a'},transaction=deleteNoteTransaction(vault,'a',{emptyId:'scratch'});assert.equal(vault.notes[0].source,'');assert.equal(vault.activeId,'scratch');undoNoteDeletion(vault,transaction);assert.equal(vault.notes.length,1);assert.equal(vault.notes[0].source,'Original');assert.equal(vault.activeId,'a');
  const second=deleteNoteTransaction(vault,'a',{emptyId:'scratch2'});vault.notes[0].source='New work';undoNoteDeletion(vault,second);assert.equal(vault.notes.length,2);assert.equal(vault.notes[1].source,'New work');
});
test('snapped reorder preserves exact pane objects, sizes, and minimized state',()=>{
  const panes=[{id:1,size:1.31,minimized:true},{id:2,size:2},{id:3,size:.8}],middle=panes[1];assert.equal(moveToSlot(panes,middle,2),true);assert.deepEqual(panes.map(p=>p.id),[1,3,2]);assert.equal(panes[2],middle);assert.equal(middle.size,2);assert.equal(moveToSlot(panes,middle,0),true);assert.deepEqual(panes.map(p=>p.id),[2,1,3]);assert.equal(moveToSlot(panes,middle,0),false);
});
test('PDF validation rejects disguised or oversized files before reader allocation',()=>{
  assert.equal(validPDFBytes(new TextEncoder().encode('%PDF-1.7\nexample')).length,16);assert.throws(()=>validPDFBytes(new TextEncoder().encode('not a PDF')),/PDF header/);assert.throws(()=>validPDFBytes(new Uint8Array(256*1024*1024+1)),/256 MB/);
});
