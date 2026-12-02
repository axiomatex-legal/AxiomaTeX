'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {VaultStore}=require('../desktop/vault-store.cjs'),{searchRegisteredVaults,closeSearchIndex}=require('../desktop/search-index.cjs');
function fixture(t){const base=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v26-search-')),store=new VaultStore({userData:path.join(base,'profile')});t.after(()=>{closeSearchIndex(store);fs.rmSync(base,{recursive:true,force:true});});return {store,folder(name){const p=path.join(base,name);fs.mkdirSync(p);return p;}};}
function save(store,notes){assert.equal(store.save(JSON.stringify({schemaVersion:1,notes,activeId:notes[0].id,settings:{}}),store.info().token),true);}
const note=(id,title,source)=>({id,title,source});
test('Actual native worker keeps the main loop responsive while searching large registered vaults',async t=>{
 const {store,folder}=fixture(t);store.openFolder(folder('Research'));const source='A long derivation café spectral integral. '.repeat(50);save(store,Array.from({length:1800},(_,i)=>note('n'+i,'Research '+i,source)));const other=store.info();store.openFolder(folder('Current'));save(store,[note('current','Current','Local')]);
 let ticks=0;const interval=setInterval(()=>ticks++,2);const result=await searchRegisteredVaults(store,{vaultToken:store.info().token,query:'cafe spectral',limit:5});clearInterval(interval);assert.equal(result.total,1800);assert.equal(result.results.length,5);assert.equal(result.results[0].vaultId,other.id);assert.ok(ticks>=3,'Main event loop should continue during worker search');assert.equal(result.results[0].source,undefined);assert.equal(result.results[0].path,undefined);
});
test('Native worker notices modified saved notes and preserves source offsets without activation or writes',async t=>{
 const {store,folder}=fixture(t);store.openFolder(folder('Other'));save(store,[note('n','Other','first needle')]);const other=store.info();store.openFolder(folder('Current'));save(store,[note('c','Current','local')]);const token=store.info().token;
 const first=await searchRegisteredVaults(store,{vaultToken:token,query:'needle'});assert.equal(first.results[0].start,6);const full=path.join(other.path,'.axiom/state.json'),data=JSON.parse(fs.readFileSync(full));data.data.notes[0].source='changed nextneedle';fs.writeFileSync(full,JSON.stringify(data));const before=fs.statSync(full).mtimeMs;
 const second=await searchRegisteredVaults(store,{vaultToken:token,query:'nextneedle'});assert.equal(second.total,1);assert.equal(second.results[0].start,8);assert.equal(store.info().token,token);assert.equal(fs.statSync(full).mtimeMs,before);
});
test('Vault changes during a background job reject its results instead of crossing identities',async t=>{
 const {store,folder}=fixture(t);store.openFolder(folder('Other'));save(store,[note('n','Other','needle')]);store.openFolder(folder('Current'));save(store,[note('c','Current','local')]);const pending=searchRegisteredVaults(store,{vaultToken:store.info().token,query:'needle'});store.openFolder(folder('New current'));await assert.rejects(pending,/vault changed/i);
});
test('Cached native results are discarded after containment changes or unreadable state files',async t=>{
 const {store,folder}=fixture(t),known=folder('Known'),outside=folder('Outside');store.openFolder(known);save(store,[note('n','Known','needle')]);store.openFolder(folder('Current'));save(store,[note('c','Current','local')]);const token=store.info().token;
 assert.equal((await searchRegisteredVaults(store,{vaultToken:token,query:'needle'})).total,1);fs.renameSync(known,known+'-old');
 try{fs.symlinkSync(outside,known,'dir');}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
 const result=await searchRegisteredVaults(store,{vaultToken:token,query:'needle',path:outside});assert.equal(result.total,0);assert.equal(result.skipped[0].name,'Known');
});
