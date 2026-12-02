'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {VaultStore,MAX_REGISTERED_VAULTS,MAX_REGISTRY_BYTES}=require('../desktop/vault-store.cjs');
const {closeSearchIndex}=require('../desktop/search-index.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-registry-v29-')),userData=path.join(root,'profile'),store=new VaultStore({userData});t.after(()=>{closeSearchIndex(store);fs.rmSync(root,{recursive:true,force:true});});return {root,userData,store,folder(name){const folder=path.join(root,name);fs.mkdirSync(folder);return folder;}};}
function save(store,id){assert.equal(store.save(JSON.stringify({schemaVersion:1,notes:[{id,title:id,source:'needle'}],settings:{}}),store.token),true,store.lastError);}

test('More than thirty registered vaults survive reopen and all appear in committed search',async t=>{
  const f=fixture(t);for(let i=0;i<40;i++){f.store.openFolder(f.folder('Vault-'+i));save(f.store,'note-'+i);}f.store.openFolder(f.folder('Current'));
  const reopened=new VaultStore({userData:f.userData});t.after(()=>closeSearchIndex(reopened));assert.equal(reopened.registry.recent.length,41);
  const found=await reopened.searchNotes({vaultToken:reopened.token,query:'needle',limit:100});assert.equal(found.total,40);assert.equal(found.results.length,40);assert.equal(found.skipped.length,0);assert.equal(found.scope.searchedVaults,41);assert.equal(found.scope.registeredVaults,41);
  assert.ok(found.results.some(result=>result.vaultName==='Vault-0'));
  const fractional=await reopened.searchNotes({vaultToken:reopened.token,query:'needle',limit:2.5});assert.equal(fractional.total,40);assert.equal(fractional.results.length,2);assert.equal(fractional.skipped.length,0);
});

test('A thousand registrations remain intact; the next new vault fails before activation',t=>{
  const f=fixture(t);assert.equal(MAX_REGISTERED_VAULTS,1000);assert.equal(MAX_REGISTRY_BYTES,8*1024*1024);
  const entries=Array.from({length:MAX_REGISTERED_VAULTS},(_,i)=>({id:randomUUID(),name:'Vault '+i,path:f.folder('registered-'+i),legacy:false}));
  const file=path.join(f.userData,'vaults.json');fs.writeFileSync(file,JSON.stringify({schemaVersion:1,activeId:entries[0].id,recent:entries}));
  const store=new VaultStore({userData:f.userData});assert.equal(store.registry.recent.length,1000);assert.equal(store.active.id,entries[0].id);
  const before=fs.readFileSync(file),token=store.token;assert.throws(()=>store.openFolder(f.folder('overflow')),/1,000 registered vaults/);assert.equal(store.token,token);assert.deepEqual(fs.readFileSync(file),before);
  assert.equal(store.openFolder(entries[999].path).vault.id,entries[999].id);assert.equal(store.switch(entries[0].id).vault.id,entries[0].id);store.reload(store.token);assert.equal(store.registry.recent.length,1000);assert.equal(JSON.parse(fs.readFileSync(file)).recent.length,1000);
  store.switch(entries[0].id);const plan=store.deletionPlan(store.token);assert.equal(store.deleteVault(store.token,plan.id).deleted,true);assert.equal(store.registry.recent.length,999);const retained=new Set(store.registry.recent.map(entry=>entry.id));for(const entry of entries.slice(1))assert.equal(retained.has(entry.id),true);assert.equal(retained.has(entries[0].id),false);
});

test('Invalid and oversized registry files are preserved and cannot be silently replaced',t=>{
  const f=fixture(t),file=path.join(f.userData,'vaults.json');
  for(const bytes of [Buffer.from('{broken'),Buffer.from(JSON.stringify({schemaVersion:1,activeId:'legacy',recent:[{id:'wrong'}]})),Buffer.alloc(MAX_REGISTRY_BYTES+1,32)]){
    fs.writeFileSync(file,bytes);const store=new VaultStore({userData:f.userData});assert.match(store.lastError,/registered-vault list needs recovery/);assert.throws(()=>store.openFolder(f.folder('new-'+bytes.length)),/registered-vault list needs recovery/);assert.deepEqual(fs.readFileSync(file),bytes);
  }
});

test('Cross-vault search reports each vault excluded by its combined note budget',async t=>{
  const f=fixture(t),entries=[];
  // The worker intentionally reads committed metadata only; no activation or
  // 110,000 individual source-file writes are required for this search fixture.
  for(let i=0;i<11;i++){
    const folder=f.folder('scope-'+i);fs.mkdirSync(path.join(folder,'.axiom'));
    const notes=Array.from({length:10000},(_,n)=>({id:String(n),title:'Note '+n,source:'needle'}));
    fs.writeFileSync(path.join(folder,'.axiom/state.json'),JSON.stringify({schemaVersion:1,data:{schemaVersion:1,notes,settings:{}},files:{},ignored:[]}));
    entries.push({id:randomUUID(),name:'Scope '+i,path:folder,legacy:false});
  }
  f.store.registry.recent=entries;
  const first=await f.store.searchNotes({vaultToken:f.store.token,query:'needle',limit:5});assert.equal(first.total,100000);assert.equal(first.results.length,5);assert.equal(first.scope.indexedNotes,100000);assert.equal(first.scope.searchedVaults,10);assert.equal(first.scope.skippedVaults,1);assert.equal(first.skipped[0].id,entries[10].id);assert.match(first.skipped[0].reason,/100,000-note limit/);
  const warm=await f.store.searchNotes({vaultToken:f.store.token,query:'needle',limit:5});assert.deepEqual(warm.results,first.results);assert.deepEqual(warm.scope,first.scope);
});
