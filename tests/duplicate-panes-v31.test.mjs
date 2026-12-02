import test from 'node:test';
import assert from 'node:assert/strict';
import {createBeamerDeck,parseBeamerDeck} from '../app/src/main/assets/beamer-model.mjs';
import {DeckSession,frameStore} from '../app/src/main/assets/beamer-workspace.mjs';

function fixture(){
 const deck=createBeamerDeck({title:'Staged presentation',includeTitlePage:false,settings:{followAppearance:false}}),note={id:'deck',title:'Staged presentation',...deck},listeners=new Set(),events=[],errors=[];
 const store={current:{notes:[note],settings:{preamble:''}},info:{token:'fixture:1',id:'fixture'},attachments:new Map(),writes:0,asyncWrites:0,error:'',
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},notify(origin,details={}){events.push({origin,...details});for(const listener of listeners)listener({origin,store,...details});},
  save(origin){this.writes++;this.notify(origin,{saved:true,savedCurrent:true});return true;},
  async autosave(origin){this.asyncWrites++;this.notify(origin,{saved:true,savedCurrent:true});return {ok:true,current:true};}
 };
 const session=new DeckSession({store,noteId:note.id,onError:error=>errors.push(error)});session.schedule=()=>{};
 // The fixture's automatic wrapper migration is already represented by the
 // initial in-memory note; count only the following typing transactions.
 session.migrationDirty=false;const adapter=frameStore(session,store);
 return {session,adapter,store,note,events,errors,close(){adapter.dispose();session.destroy();}};
}

test('typing stages a frame synchronously for every preview without a disk write',()=>{
 const f=fixture();try{
  const generation=f.session.generation;f.adapter.current.notes[0].source='Latest body with $x^2$.';
  assert.equal(f.adapter.stage('frame-editor'),true);
  assert.equal(parseBeamerDeck(f.note.source,f.note.beamer).frames[0].body.trim(),'Latest body with $x^2$.');
  assert.equal(f.session.generation,generation+1);assert.equal(f.store.writes,0);assert.equal(f.store.asyncWrites,0);
  assert.equal(f.adapter.hasPendingChanges(),false);assert.ok(f.events.some(row=>row.origin==='frame-editor'&&!row.saved));assert.deepEqual(f.errors,[]);
 }finally{f.close();}
});

test('scheduled frame autosave delegates one staged full-vault write and forwards its acknowledgement',async()=>{
 const f=fixture();try{
  f.adapter.current.notes[0].source='A staged edit.';f.adapter.stage('frame-editor');const acknowledgements=[];
  f.adapter.subscribe(event=>{if(event.saved)acknowledgements.push(event);});
  const result=await f.adapter.autosave('frame-editor');assert.deepEqual(result,{ok:true,current:true});
  assert.equal(f.store.writes,0);assert.equal(f.store.asyncWrites,1);assert.equal(acknowledgements.length,1);assert.equal(acknowledgements[0].savedCurrent,true);
 }finally{f.close();}
});

test('a failed asynchronous frame write keeps the staged source for an explicit synchronous retry',async()=>{
 const f=fixture();try{
  f.store.autosave=async()=>({ok:false,current:true,error:'Disk rejected this write.'});
  f.adapter.current.notes[0].source='Keep this unsaved computation.';
  const result=await f.adapter.autosave('frame-editor');assert.equal(result.ok,false);assert.match(f.note.source,/Keep this unsaved computation/);
  assert.equal(f.store.writes,0);assert.equal(f.adapter.save('explicit-flush'),true);assert.equal(f.store.writes,1);assert.match(f.note.source,/Keep this unsaved computation/);
 }finally{f.close();}
});

test('ordinary frame save remains a synchronous transaction',()=>{
 const f=fixture();try{
  f.adapter.current.notes[0].source='Explicitly committed frame.';assert.equal(f.adapter.save('explicit-frame-action'),true);
  assert.equal(f.store.writes,1);assert.equal(f.store.asyncWrites,0);assert.match(f.note.source,/Explicitly committed frame/);
 }finally{f.close();}
});

test('a shared deck defers automatic work only after its last visible view is hidden',async()=>{
 const f=fixture();try{
  f.session.schedule=DeckSession.prototype.schedule;let compiles=0;f.session.compile=async()=>{compiles++;};
  const editor=Symbol(),preview=Symbol();f.session.views.set(editor,true);f.session.views.set(preview,true);
  f.session.setViewVisible(editor,false);assert.equal(f.session.hasVisibleView(),true);
  f.session.setViewVisible(preview,false);f.session.schedule(0);await new Promise(resolve=>setTimeout(resolve,15));assert.equal(compiles,0);
  assert.equal(f.session.compilePending,true);f.session.setViewVisible(editor,true);await new Promise(resolve=>setTimeout(resolve,15));assert.equal(compiles,1);
  assert.equal(f.session.compilePending,false);
 }finally{f.close();}
});
