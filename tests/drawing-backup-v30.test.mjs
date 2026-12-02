import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDrawingProject,mergeDrawingBackups} from '../app/src/main/assets/drawing-model.mjs';
import {remapDrawingBackupRecords} from '../app/src/main/assets/drawing-workspace.mjs';
import {collectActiveAttachmentPaths} from '../app/src/main/assets/active-resources.mjs';
import {copyPortableNoteExtras,samePortableNoteExtras,validatePortableBackup} from '../app/src/main/assets/vault-backup-v26.mjs';
import {normalizeBeamerRehearsal} from '../app/src/main/assets/beamer-rehearsal-model.mjs';
import {parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {restoreBackupResearch} from '../app/src/main/assets/research-backup.mjs';

const project=()=>normalizeDrawingProject({width:500,height:400,items:[{id:'formula',type:'math',latex:'\\includegraphics{attachments/label.png}',x:10,y:20,fontSize:24,color:'#000000',noteId:'linked',noteTitle:'Linked note',context:{noteId:'origin',frameId:null}}]});

test('drawing restore remaps origin and linked note identities only after the note map exists',async()=>{
  const records=[{id:'figure',project:project()}],original=structuredClone(records),noteIdMap=new Map([['linked','linked-copy'],['origin','origin-copy']]);
  const result=await remapDrawingBackupRecords(records,{noteIdMap,originalNotes:[{id:'linked',source:'A'},{id:'origin',source:'B'}],notes:[{id:'linked-copy',source:'A'},{id:'origin-copy',source:'B'}],attachmentMap:new Map([['attachments/label.png','attachments/label-copy.png']])});
  const item=result[0].project.items[0];assert.equal(item.noteId,'linked-copy');assert.equal(item.context.noteId,'origin-copy');assert.equal(item.latex,'\\includegraphics{attachments/label-copy.png}');assert.deepEqual(records,original);
  const merged=mergeDrawingBackups([],result);assert.equal(merged[0].project.items[0].noteId,'linked-copy');
});

test('missing drawing links stay unresolved and repeated import does not duplicate their drawing',async()=>{
  const records=[{id:'figure',project:project()}],options={noteIdMap:new Map(),originalNotes:[],notes:[{id:'linked',source:'Unrelated',title:'Linked note'},{id:'origin',source:'Unrelated'}]};
  const result=await remapDrawingBackupRecords(records,options),again=await remapDrawingBackupRecords(records,options);
  assert.match(result[0].project.items[0].noteId,/^missing-note-[a-f0-9]{64}$/);assert.notEqual(result[0].project.items[0].noteId,result[0].project.items[0].context.noteId);
  assert.deepEqual(result,again);assert.equal(mergeDrawingBackups(mergeDrawingBackups([],result),again).length,1);
  const collision=await remapDrawingBackupRecords(records,{...options,notes:[...options.notes,{id:result[0].project.items[0].noteId,source:'Also unrelated'}]});
  assert.notEqual(collision[0].project.items[0].noteId,result[0].project.items[0].noteId);
});

test('drawing labels are active image roots even on hidden layers; prose filenames are not',()=>{
  const p=project();p.layers[0].visible=false;p.items.push({...p.items[0],id:'prose',latex:'See attachments/example.png.'});
  const paths=collectActiveAttachmentPaths({notes:[],settings:{drawings:[{id:'figure',project:p}]}});assert.deepEqual(paths,['attachments/label.png']);
});

test('portable extras retain rehearsal history and reject unknown future metadata',()=>{
  const rehearsal=normalizeBeamerRehearsal(),input={kind:'beamer',source:'',beamerRehearsal:rehearsal},copy=copyPortableNoteExtras(input,{});
  assert.deepEqual(copy.beamerRehearsal,rehearsal);assert.notEqual(copy.beamerRehearsal,rehearsal);assert.equal(samePortableNoteExtras(input,{...input,beamerRehearsal:undefined}),false);
  assert.throws(()=>validatePortableBackup({notes:[{...input,beamerRehearsal:{...rehearsal,version:2}}]}),/not supported/);
  assert.throws(()=>copyPortableNoteExtras({...input,beamerRehearsal:{...rehearsal,unsupported:true}},{}),/unsupported/);
});

test('rehearsal timing targets follow frame identity remapping while the existing deck remains unchanged',()=>{
  const source='\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{One}A\\end{frame}\n\\begin{frame}{Two}B\\end{frame}\n\\end{document}';
  const original={id:'deck',kind:'beamer',source,beamer:parseBeamerDeck(source).beamer},before=parseBeamerDeck(source,original.beamer),metadata=normalizeBeamerRehearsal();
  metadata.targets.frames.push({frameId:before.frames[0].id,guardId:'',fingerprint:'a'.repeat(64),targetMs:60000});original.beamerRehearsal=metadata;
  const imported={...structuredClone(original),id:'deck-copy'},existing={...structuredClone(original),title:'Existing'};
  const expected=parseBeamerDeck(imported.source,imported.beamer).frames[0].id;
  restoreBackupResearch({originalNotes:[original],notes:[existing,imported],noteIdMap:new Map([['deck','deck-copy']]),importedIds:new Set(['deck-copy'])});
  assert.equal(imported.beamerRehearsal.targets.frames[0].frameId,expected);assert.deepEqual(existing.beamerRehearsal,metadata);
});
