import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),limits=require('../desktop/document-limits.cjs'),validSource=limits.validSource,checks=new Map();
limits.validSource=source=>{checks.set(source,(checks.get(source)||0)+1);return validSource(source);};
const {VaultStore,validJSON,validVaultData,MAX_VAULT_CHARACTERS}=require('../desktop/vault-store.cjs');limits.validSource=validSource;
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-validation-v31-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const store=new VaultStore({userData:path.join(root,'profile')}),folder=path.join(root,'active');fs.mkdirSync(folder);store.openFolder(folder);const data={schemaVersion:1,notes:[{id:'one',title:'One',source:'First source\n'},{id:'two',title:'Two',source:'Unchanged source\n'}],settings:{preamble:''},activeId:'one'};assert.equal(store.save(JSON.stringify(data),store.token),true,store.lastError);return {root,store,data};}
test('each public native validation checks its own bounds, with one raw UTF8 scan per parse',()=>{
  const data={schemaVersion:1,notes:[{id:'one',title:'One',source:'Valid'}]},raw=JSON.stringify(data),byteLength=Buffer.byteLength;let scans=0;
  Buffer.byteLength=function(value,...args){if(value===raw)scans++;return byteLength.call(this,value,...args);};
  try{assert.equal(validJSON(raw),true);assert.equal(scans,1);scans=0;assert.equal(validVaultData(data,raw),true);assert.equal(scans,1);}finally{Buffer.byteLength=byteLength;}
  assert.equal(validJSON(' '.repeat(MAX_VAULT_CHARACTERS+1)),false);
  const tooWide={...data,extra:'€'.repeat(11_200_000)};assert.equal(validJSON(JSON.stringify(tooWide)),false);assert.equal(validVaultData(tooWide),false);
});
test('native committed exact-source cache skips only source validation and never metadata or changed-line limits',t=>{
  const {store,data}=fixture(t);checks.clear();data.settings.extra={unchangedSources:true};assert.equal(store.save(JSON.stringify(data),store.token),true,store.lastError);assert.equal(checks.get(data.notes[1].source)||0,0);
  for(const modify of [d=>{d.notes[1].source='x\n'.repeat(10001);},d=>{d.notes[1].id='one';},d=>{d.notes[1].title='t'.repeat(2001);},d=>{d.notes[1].id='i'.repeat(241);},d=>{d.schemaVersion=99;}]){const candidate=structuredClone(data);modify(candidate);assert.equal(store.save(JSON.stringify(candidate),store.token),false);}
  store.pdfs={validateVaultData(){throw Error('PDF ownership changed');}};assert.equal(store.save(JSON.stringify(data),store.token),false);assert.match(store.lastError,/PDF ownership/);
});
test('failed transactions never publish candidate sources; reload validates and failed activation restores prior cache',t=>{
  const {root,store,data}=fixture(t),rename=fs.renameSync;data.notes[1].source='Candidate after failure';
  fs.renameSync=function(from,to){if(to===path.join(store.active.path,'.axiom/state.backup.json'))throw Error('Injected backup failure');return rename.call(this,from,to);};
  try{assert.equal(store.save(JSON.stringify(data),store.token),false);}finally{fs.renameSync=rename;}
  checks.clear();assert.equal(store.save(JSON.stringify(data),store.token),true,store.lastError);assert.ok(checks.get(data.notes[1].source)>0,'Failed candidate must receive validation again');
  checks.clear();const reloaded=store.reload(store.token);assert.equal(reloaded.ok,true);assert.ok(checks.get(data.notes[1].source)>0,'Reload independently validates disk sources');
  checks.clear();const bad=path.join(root,'bad');fs.mkdirSync(bad);fs.writeFileSync(path.join(bad,'oversized.tex'),'x\n'.repeat(10001));const token=store.token;assert.throws(()=>store.activate({id:'bad',name:'Bad',path:bad,legacy:false}));assert.equal(store.token,token);
  data.settings.afterRollback=true;checks.clear();assert.equal(store.save(JSON.stringify(data),store.token),true,store.lastError);assert.equal(checks.get(data.notes[1].source)||0,0,'Rolled-back active vault retains only its validated source baseline');
});
