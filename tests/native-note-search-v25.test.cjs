'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {VaultStore}=require('../desktop/vault-store.cjs');
function fixture(t){const base=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v25-search-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));const store=new VaultStore({userData:path.join(base,'profile')});return {store,folder(name){const p=path.join(base,name);fs.mkdirSync(p);return p;}};}
function save(store,id,title,source){assert.equal(store.save(JSON.stringify({schemaVersion:1,notes:[{id,title,source}],activeId:id,settings:{}}),store.info().token),true);}
test('All-vault local search reads saved registered notes without switching, writing or leaking paths',async t=>{
  const {store,folder}=fixture(t);store.openFolder(folder('Other'));save(store,'same-id','Physics','The Hamiltonian gives energy.');const other=store.info();
  store.openFolder(folder('Current'));save(store,'same-id','Current','Local content');const before={info:store.info(),registry:JSON.stringify(store.registry),state:JSON.stringify(store.state)},mtime=fs.statSync(path.join(other.path,'.axiom/state.json')).mtimeMs;
  const out=await store.searchNotes({vaultToken:before.info.token,query:'energy',limit:10});assert.equal(out.ok,true);assert.equal(out.total,1);assert.equal(out.results[0].vaultId,other.id);assert.equal(out.results[0].noteId,'same-id');assert.equal(out.results[0].path,undefined);assert.equal(out.results[0].source,undefined);
  assert.deepEqual(store.info(),before.info);assert.equal(JSON.stringify(store.registry),before.registry);assert.equal(JSON.stringify(store.state),before.state);assert.equal(fs.statSync(path.join(other.path,'.axiom/state.json')).mtimeMs,mtime);
});
test('Native search rejects old vault tokens, oversized queries, and reports unavailable folders',async t=>{
  const {store,folder}=fixture(t);const first=folder('First');store.openFolder(first);save(store,'a','First','integral');const old=store.info().token;
  store.openFolder(folder('Second'));save(store,'b','Second','energy');
  await assert.rejects(store.searchNotes({vaultToken:old,query:'integral'}),/vault changed/i);
  await assert.rejects(store.searchNotes({vaultToken:store.info().token,query:'a'.repeat(501)}),/500/);
  fs.renameSync(first,first+'-moved');const out=await store.searchNotes({vaultToken:store.info().token,query:'integral'});assert.equal(out.total,0);assert.ok(out.skipped.some(item=>item.name==='First'));
});
test('Native search does not follow a replaced registered folder symlink or arbitrary payload path',async t=>{
  const {store,folder}=fixture(t),known=folder('Known'),outside=folder('Unregistered');store.openFolder(known);save(store,'a','Known','registered');store.openFolder(folder('Current'));save(store,'b','Current','current');
  fs.renameSync(known,known+'-old');
  try{fs.symlinkSync(outside,known,'dir');}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
  fs.writeFileSync(path.join(outside,'secret.tex'),'sensitive outside content');
  const out=await store.searchNotes({vaultToken:store.info().token,query:'sensitive',path:outside});assert.equal(out.total,0);assert.ok(out.skipped.some(item=>item.name==='Known'));
});
