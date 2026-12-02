import test from 'node:test';import assert from 'node:assert/strict';
import {DiscoveryWorkerState} from '../app/src/main/assets/note-discovery-worker.mjs';
import {BackgroundNoteDiscovery,StaleDiscoveryResult} from '../app/src/main/assets/note-discovery-client.mjs';
import {NoteDiscoveryIndex} from '../app/src/main/assets/note-discovery.mjs';
import {makeSavedSearch,savedSearches,saveSearches} from '../app/src/main/assets/saved-searches.mjs';
const note=(id,title,source,kind)=>({id,title,source,kind});
class WorkerFixture {constructor(){this.state=new DiscoveryWorkerState();this.sent=[];this.terminated=false;this.held=[];this.hold=false;}postMessage(message){this.sent.push(structuredClone(message));const run=()=>{if(this.terminated)return;let data;try{data=this.state.handle(message);}catch(error){data={id:message.id,token:message.token,revision:message.revision,ok:false,error:error.message};}this.onmessage?.({data});};if(this.hold)this.held.push(run);else queueMicrotask(run);}terminate(){this.terminated=true;}release(){this.hold=false;for(const run of this.held.splice(0))run();}}
function client(){let worker;const index=new BackgroundNoteDiscovery({workerFactory:()=>worker=new WorkerFixture()});return {index,worker:()=>worker};}
test('Worker deltas retain unchanged note records and preserve precise search and backlink offsets',()=>{
  const state=new DiscoveryWorkerState();state.handle({id:1,kind:'update',token:'vault',revision:1,reset:true,upserts:[note('a','Target',''),note('b','Proof','😀 CAFE\u0301 [[Target|result]]')]});
  const cached=state.index.notes.get('a');state.handle({id:2,kind:'update',token:'vault',revision:2,upserts:[note('b','Proof','😀 Changed CAFE\u0301 [[Target|result]]')],removed:[]});assert.equal(state.index.notes.get('a'),cached);
  const found=state.handle({id:3,kind:'search',token:'vault',revision:2,query:'cafe',options:{}}).result.results[0];assert.equal(found.matchText,'CAFE\u0301');assert.equal(found.start,11);
  assert.equal(state.handle({id:4,kind:'backlinks',token:'vault',revision:2,noteId:'a'}).result.references,1);
  assert.throws(()=>state.handle({kind:'search',token:'vault',revision:1,query:'cafe'}),/changed/);
});
test('Client sends only changed note deltas, detects kinds, and clears deleted records',async t=>{
  const {index,worker}=client();t.after(()=>index.destroy());const a=note('a','One','alpha'),b=note('b','Two','beta');index.update([a,b],'t');await index.ready;
  a.source='new alpha';index.update([a,b],'t');await index.ready;assert.equal(worker().sent.at(-1).upserts.length,1);assert.equal(worker().sent.at(-1).upserts[0].id,'a');
  assert.equal(index.update([a,b],'t'),false);b.kind='annotation';index.update([a,b],'t');await index.ready;assert.equal(worker().sent.at(-1).upserts[0].kind,'annotation');
  index.update([b],'t');await index.ready;assert.deepEqual(worker().sent.at(-1).removed,['a']);assert.equal((await index.search('alpha')).total,0);
});
test('Old queries and vault responses cannot be returned after a new revision or vault switch',async t=>{
  const {index,worker}=client();t.after(()=>index.destroy());index.update([note('n','Title','old')],'old-vault');await index.ready;const first=worker();first.hold=true;const waiting=index.search('old');await Promise.resolve();
  index.update([note('n','Title','new')],'old-vault');first.release();await assert.rejects(waiting,StaleDiscoveryResult);await index.ready;assert.equal((await index.search('new')).total,1);
  first.hold=true;const pending=index.search('new');await Promise.resolve();index.update([note('n','Other','elsewhere')],'next-vault');await assert.rejects(pending,StaleDiscoveryResult);await index.ready;assert.equal((await index.search('new')).total,0);assert.equal((await index.search('elsewhere')).total,1);
});
test('Worker errors surface without a main-thread indexing fallback, and retry recovers',async t=>{
  const {index,worker}=client();t.after(()=>index.destroy());index.update([note('a','Title','alpha')],'t');await index.ready;worker().hold=true;const query=index.search('alpha');await Promise.resolve();worker().onerror({preventDefault(){}});await assert.rejects(query,/Background search stopped/);assert.match(index.failure,/Retry/);
  index.retry([note('a','Title','alpha')],'t');await index.ready;assert.equal((await index.search('alpha')).total,1);
});
test('Search distinguishes PDF documents and annotation notes while retaining title-only results',()=>{
  const result=new NoteDiscoveryIndex().update([note('pdf','Calculus paper','','pdf'),note('a','My annotation','A partial integral','annotation')]);assert.equal(result.search('calculus').results[0].kind,'pdf');assert.equal(result.search('partial').results[0].kind,'annotation');
});
test('Saved searches retain order, phrase syntax and scope, and reject incomplete input',()=>{
  const a=makeSavedSearch({id:'a',name:'  Proofs  ',query:'"outer measure" proof',scope:'all'}),b=makeSavedSearch({id:'b',name:'Physics',query:'energy'});assert.deepEqual(savedSearches([b,a]).map(x=>x.id),['b','a']);assert.equal(a.name,'Proofs');assert.equal(a.query,'"outer measure" proof');assert.equal(a.scope,'all');assert.throws(()=>makeSavedSearch({name:' ',query:'alpha'}),/name/);assert.throws(()=>makeSavedSearch({name:'Test',query:' '}),/words/);
});
test('Saved-search persistence rolls back on false return, exceptions and vault races',()=>{
  const old=[makeSavedSearch({id:'old',name:'Old',query:'alpha'})],next=[makeSavedSearch({id:'next',name:'Next',query:'beta'})];const vault={settings:{savedSearches:old,other:'kept'}},store={current:vault,info:{token:'t'},error:'Disk full',save:()=>false,notify(){}};
  assert.throws(()=>saveSearches(store,next),/Disk full/);assert.equal(vault.settings.savedSearches,old);store.save=()=>{throw Error('Read only');};assert.throws(()=>saveSearches(store,next),/Read only/);assert.equal(vault.settings.savedSearches,old);
  store.save=()=>{store.current={settings:{}};store.info.token='changed';return true;};assert.throws(()=>saveSearches(store,next));assert.equal(vault.settings.savedSearches,old);assert.equal(store.current.settings.savedSearches,undefined);
  store.current=vault;store.save=()=>true;saveSearches(store,next);assert.deepEqual(vault.settings.savedSearches,next);assert.equal(vault.settings.other,'kept');
});

test('Explicit annotation identity stays searchable as a whole note despite Beamer document content',()=>{const source=String.raw`\documentclass{beamer}\begin{document}\begin{frame}unique comment\end{frame}\end{document}`,result=new NoteDiscoveryIndex().update([note('a','Annotation',source,'annotation')]).search('unique').results[0];assert.equal(result.kind,'annotation');assert.equal(result.frameId,null);assert.equal(result.matchText,'unique');assert.equal(result.start,source.indexOf('unique'));});
