import test from 'node:test';
import assert from 'node:assert/strict';
import {VaultStore,validVault,MAX_NOTES} from '../app/src/main/assets/vault-store.mjs';
function fixture(count=3){
  const data={schemaVersion:1,notes:Array.from({length:count},(_,i)=>({id:'note-'+i,title:'Note '+i,source:'Proof '+i+'\n\\alpha "quoted"'})),activeId:'note-0',settings:{preamble:''}};
  let accept=true,lastRaw='';
  const native={readVault:()=>JSON.stringify(data),vaultInfo:()=>({token:'test-token',id:'test',lastError:accept?'':'Disk is full'}),saveVault(raw,token){assert.equal(token,'test-token');if(!accept)return false;lastRaw=raw;return true;}};
  return {store:new VaultStore(native),setAccept(value){accept=value;},saved:()=>JSON.parse(lastRaw)};
}
test('renderer keeps all notes above the former 2000-note bound',()=>{
  const f=fixture(2501);assert.equal(f.store.blocked,false);assert.equal(f.store.current.notes.length,2501);
  f.store.current.notes.at(-1).source+=' retained';assert.equal(f.store.save('typing'),true);assert.equal(f.saved().notes.length,2501);assert.equal(f.saved().notes.at(-1).source,f.store.current.notes.at(-1).source);
});
test('serialized capacity estimates track the last complete revision including escaped sources',()=>{
  const {store}=fixture();assert.equal(store.serializedLength,JSON.stringify(store.current).length);
  const original=store.serializedLength,before=store.serializedSourceLengths.get('note-0');
  store.current.notes[0].source+='\n\\beta "another quotation"';
  assert.equal(store.serializedLength,original);assert.equal(store.serializedSourceLengths.get('note-0'),before);
  assert.equal(store.save('typing'),true);assert.equal(store.serializedLength,JSON.stringify(store.current).length);assert.equal(store.serializedSourceLengths.get('note-0'),JSON.stringify(store.current.notes[0].source).length);
});
test('failed saves retain successful capacity baselines and unsaved source for retry',()=>{
  const f=fixture(),{store}=f;assert.equal(store.save(),true);const length=store.serializedLength,source=store.serializedSources.get('note-0');
  store.current.notes[0].source+=' unsaved work';f.setAccept(false);assert.equal(store.save('typing'),false);assert.equal(store.serializedLength,length);assert.equal(store.serializedSources.get('note-0'),source);assert.match(store.current.notes[0].source,/unsaved work/);
  f.setAccept(true);assert.equal(store.save(),true);assert.equal(store.serializedSources.get('note-0'),store.current.notes[0].source);
});
test('renderer rejects an over-limit candidate without truncating or calling native save',()=>{
  const f=fixture(),{store}=f;const notes=Array.from({length:MAX_NOTES+1},(_,i)=>({id:String(i),title:'n',source:''}));
  store.current.notes=notes;assert.equal(validVault(store.current),false);assert.equal(store.save(),false);assert.match(store.error,/10,000-note/);assert.equal(store.current.notes.length,MAX_NOTES+1);
});
