import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {VaultStore} from '../app/src/main/assets/vault-store.mjs';
import {addTrackedAssumption} from '../app/src/main/assets/assumption-tracking.mjs';
const require=createRequire(import.meta.url),{VaultSaveGate}=require('../desktop/vault-save-gate.cjs');
function gateFixture(){
  let raw='',failure=false,token='vault';const writes=[];
  const storage={assertToken(value){if(value!==token)throw Error('The vault changed.');},save(value,key){this.assertToken(key);if(failure)return false;raw=value;writes.push(value);return true;},info:()=>({token,lastError:failure?'Disk is full':'',historyWarning:''})};
  return {gate:new VaultSaveGate(storage),writes,get raw(){return raw;},fail(value){failure=value;},switch(){token='other';}};
}
function rendererFixture(){
  const f=gateFixture(),session=f.gate.begin();let sequence=0,held=[];
  const data={schemaVersion:1,notes:[{id:'one',title:'One',source:'Original source\n'}],activeId:'one',settings:{preamble:''}};
  const native={readVault:()=>JSON.stringify(data),vaultInfo:()=>({token:'vault',id:'vault',lastError:f.gate.store.info().lastError,historyWarning:f.gate.store.info().historyWarning}),
    saveVault:(raw,vaultToken)=>f.gate.save({raw,vaultToken,session,sequence:++sequence}).ok,
    supersedeVaultSaves:vaultToken=>f.gate.barrier({vaultToken,session,sequence:++sequence}).ok,
    saveVaultAsync(raw,vaultToken){const request={raw,vaultToken,session,sequence:++sequence};return new Promise(resolve=>held.push({request,resolve}));}};
  const store=new VaultStore(native);
  return {...f,store,native,held,release(index=0){const job=held.splice(index,1)[0];const result=f.gate.save(job.request);job.resolve(result);return result;}};
}
test('native save gate rejects older queued requests after success, failed barrier and renderer reload',()=>{
  const f=gateFixture(),session=f.gate.begin(),request=(sequence,raw)=>({session,sequence,raw,vaultToken:'vault'});
  assert.equal(f.gate.save(request(2,'new')).ok,true);assert.equal(f.gate.save(request(1,'old')).superseded,true);assert.deepEqual(f.writes,['new']);
  f.fail(true);assert.equal(f.gate.save(request(4,'newer failed')).ok,false);f.fail(false);assert.equal(f.gate.save(request(3,'queued old')).superseded,true);
  const next=f.gate.begin();assert.equal(f.gate.save(request(100,'old renderer')).superseded,true);assert.equal(f.gate.save({session:next,sequence:1,raw:'new renderer',vaultToken:'vault'}).ok,true);
  f.switch();assert.match(f.gate.save({session:next,sequence:2,raw:'wrong vault',vaultToken:'vault'}).error,/changed/);
});
test('async acknowledgement commits captured source baselines and never marks a newer edit current',async()=>{
  const f=rendererFixture(),store=f.store;store.current.notes[0].source='First revision';const pending=store.autosave('typing');
  store.current.notes[0].source='Second revision';f.release();const out=await pending;
  assert.equal(out.ok,true);assert.equal(out.current,false);assert.equal(store.current.notes[0].source,'Second revision');assert.equal(store.serializedSources.get('one'),'First revision');
  const latest=store.autosave('typing');f.release();assert.equal((await latest).current,true);assert.equal(store.serializedSources.get('one'),'Second revision');
});
test('one in-flight autosave coalesces successors to the newest complete metadata revision',async()=>{
  const f=rendererFixture(),store=f.store;store.current.notes[0].source='A';const a=store.autosave('a');store.current.notes[0].source='B';const b=store.autosave('b');store.current.notes[0].source='C';store.current.settings.extra={untouched:['metadata']};const c=store.autosave('c');
  assert.equal(f.held.length,1);f.release();await a;await Promise.resolve();assert.equal(f.held.length,1);assert.equal(JSON.parse(f.held[0].request.raw).notes[0].source,'C');
  f.release();assert.equal((await b).ok,true);assert.equal((await c).ok,true);assert.equal(f.writes.length,2);assert.deepEqual(JSON.parse(f.writes.at(-1)).settings.extra,{untouched:['metadata']});
});
test('a synchronous flush supersedes queued async saves and their acknowledgements',async()=>{
  const f=rendererFixture(),store=f.store;store.current.notes[0].source='Queued';const old=store.autosave('old');store.current.notes[0].source='Newest';const queued=store.autosave('queued');
  assert.equal(store.save('flush'),true);assert.equal((await queued).superseded,true);f.release();assert.equal((await old).superseded,true);assert.equal(JSON.parse(f.writes.at(-1)).notes[0].source,'Newest');assert.equal(store.serializedSources.get('one'),'Newest');assert.equal(f.held.length,0);
});
test('failed autosaves preserve dirty text and successful baseline, then retry normally',async()=>{
  const f=rendererFixture(),store=f.store;assert.equal(store.save(),true);const prior=store.serializedSources.get('one');store.current.notes[0].source='Unsaved revision';f.fail(true);const attempt=store.autosave('typing');f.release();const out=await attempt;
  assert.equal(out.ok,false);assert.match(out.error,/Disk/);assert.equal(store.serializedSources.get('one'),prior);assert.equal(store.current.notes[0].source,'Unsaved revision');f.fail(false);const retry=store.autosave('retry');f.release();assert.equal((await retry).ok,true);assert.equal(store.error,'');
});
test('replace invalidates old acknowledgements without mutating the new vault or its validation caches',async()=>{
  const f=rendererFixture(),store=f.store;const old=store.autosave('old');store.replace({ok:true,vault:{token:'other',id:'other'},raw:JSON.stringify({schemaVersion:1,notes:[{id:'next',title:'Next',source:'New vault'}],settings:{},activeId:'next'})});
  f.release();assert.equal((await old).superseded,true);assert.equal(store.info.token,'other');assert.equal(store.current.notes[0].id,'next');assert.equal(store.serializedSources.has('one'),false);
});
test('async assumption tracking remains pure until success and remaps newer edits without overwriting them',async()=>{
  const f=rendererFixture(),store=f.store,note=store.current.notes[0];store.current.settings.assumptionTracking=addTrackedAssumption(undefined,{noteId:'one',source:note.source,start:0,end:8},'Premise').tracking;assert.equal(store.save(),true);
  note.source=note.source.replace('Original','First');const pending=store.autosave();assert.equal(store.current.settings.assumptionTracking.assumptions[0].anchor.text,'Original');
  note.source=note.source.replace('First','Second');f.release();assert.equal((await pending).current,false);assert.equal(note.source,'Second source\n');assert.equal(store.current.settings.assumptionTracking.assumptions[0].anchor.text,'Second');
  const latest=store.autosave();f.release();assert.equal((await latest).current,true);assert.equal(JSON.parse(f.writes.at(-1)).settings.assumptionTracking.assumptions[0].anchor.text,'Second');
});
test('autosave fallback keeps existing synchronous saves usable on older bridges',async()=>{
  const f=rendererFixture();delete f.native.saveVaultAsync;f.store.current.notes[0].source='Fallback';assert.equal((await f.store.autosave()).ok,true);assert.equal(JSON.parse(f.writes.at(-1)).notes[0].source,'Fallback');
});
test('a renderer-validation failure in a newer synchronous barrier still revokes an older queued save',async()=>{
  const f=rendererFixture(),store=f.store;assert.equal(store.save(),true);const writes=f.writes.length;store.current.notes[0].source='Queued old revision';const old=store.autosave();
  store.current.notes[0].source='x\n'.repeat(10001);assert.equal(store.save('flush'),false);f.release();assert.equal((await old).superseded,true);assert.equal(f.writes.length,writes);assert.match(store.error,/10,000/);
});
test('acknowledged-save notifications distinguish newer dirty state and notify all current-snapshot listeners',async()=>{
  const f=rendererFixture(),store=f.store,events=[];store.subscribe(event=>events.push({saved:event.saved,current:event.savedCurrent}));
  store.current.notes[0].source='First';const first=store.autosave();store.current.notes[0].source='Second';f.release();await first;assert.deepEqual(events.at(-1),{saved:true,current:false});
  const second=store.autosave();f.release();await second;assert.deepEqual(events.at(-1),{saved:true,current:true});
});
test('replace releases an old pending acknowledgement and it cannot dequeue a new vault successor',async()=>{
  const f=rendererFixture(),store=f.store;const old=store.autosave('old');f.switch();store.replace({ok:true,vault:{token:'other',id:'other'},raw:JSON.stringify({schemaVersion:1,notes:[{id:'next',title:'Next',source:'New vault'}],settings:{},activeId:'next'})});
  assert.equal((await old).superseded,true);
  const first=store.autosave('new first');assert.equal(f.held.length,2);store.current.notes[0].source='Newer current vault';const second=store.autosave('new second');
  f.release(0);await Promise.resolve();assert.equal(f.held.length,1,'old response must not dispatch the new successor early');
  f.release();await first;await Promise.resolve();assert.equal(f.held.length,1);f.release();assert.equal((await second).current,true);assert.equal(store.serializedSources.get('next'),'Newer current vault');assert.equal(store.serializedSources.has('one'),false);
});
test('an async acknowledgement does not serialize complete unchanged sources twice',async()=>{
  const f=rendererFixture(),stringify=JSON.stringify;let fullSnapshots=0;
  JSON.stringify=function(value,...args){if(Array.isArray(value?.notes)&&value.notes.some(note=>typeof note?.source==='string'))fullSnapshots++;return stringify.call(this,value,...args);};
  try{const pending=f.store.autosave();f.release();assert.equal((await pending).current,true);assert.equal(fullSnapshots,1,'Only candidate preparation may serialize every source; acknowledgement compares captured sources and complete metadata.');}
  finally{JSON.stringify=stringify;}
});
test('ack currency preserves ordered notes and every nested metadata field while exempting only root savedAt',async()=>{
  const mutations=[
    s=>{s.current.notes[0].source='Changed source\r';},
    s=>{s.current.notes.reverse();},s=>{s.current.notes.push({id:'three',title:'Third',source:'New'});},s=>{s.current.notes.pop();},
    s=>{s.current.notes[0].title+=' revised';},s=>{s.current.notes[0].extra.deep.source='nested changed';},
    s=>{s.current.notes[0].extra.deep.savedAt='nested changed';},s=>{s.current.settings.extra.deep.push('changed');},
    s=>{s.current.unknown.deep.version++;},s=>{s.current.notes=null;},
  ];
  for(const mutate of mutations){const f=rendererFixture(),s=f.store;s.current.notes.push({id:'two',title:'Two',source:'Other'});s.current.notes[0].extra={deep:{source:'nested source',savedAt:'nested date'}};s.current.settings.extra={deep:['kept']};s.current.unknown={deep:{version:1}};
    const pending=s.autosave();mutate(s);f.release();const result=await pending;assert.equal(result.ok,true);assert.equal(result.current,false);assert.equal(s.error,'');}
  const f=rendererFixture(),pending=f.store.autosave();f.store.current.savedAt='2099-01-01';f.release();assert.equal((await pending).current,true);
});
test('ack metadata describes pre-reconciliation input and preserves independently edited tracking',async()=>{
  for(const independent of [false,true]){const f=rendererFixture(),s=f.store,note=s.current.notes[0];s.current.settings.assumptionTracking=addTrackedAssumption(undefined,{noteId:'one',source:note.source,start:0,end:8},'Premise').tracking;assert.equal(s.save(),true);
    note.source=note.source.replace('Original','Updated');const pending=s.autosave();if(independent)s.current.settings.assumptionTracking.custom={source:'My newer tracking metadata'};f.release();const result=await pending;assert.equal(result.ok,true);assert.equal(result.current,!independent);
    if(independent)assert.deepEqual(s.current.settings.assumptionTracking.custom,{source:'My newer tracking metadata'});else assert.equal(s.current.settings.assumptionTracking.assumptions[0].anchor.text,'Updated');}
});
