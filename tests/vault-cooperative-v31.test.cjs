'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {VaultStore}=require('../desktop/vault-store.cjs');const {VaultSaveGate}=require('../desktop/vault-save-gate.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-cooperative-v31-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const store=new VaultStore({userData:path.join(root,'profile')}),folder=path.join(root,'active');fs.mkdirSync(folder);store.openFolder(folder);const data={schemaVersion:1,notes:[{id:'one',title:'One',source:'First source\n'},{id:'two',title:'Two',source:'Other source\n'}],settings:{preamble:''},activeId:'one'};assert.equal(store.save(JSON.stringify(data),store.token),true,store.lastError);return {root,store,data};}
function start(store,data,options={}){const waits=[],promise=store.saveAsync(JSON.stringify(data),store.token,{...options,yieldControl:()=>new Promise(resolve=>waits.push(resolve))});return {promise,waits,async resume(){assert.ok(waits.length,'Expected a read-only yield');waits.shift()();await Promise.resolve();},async finish(){for(let i=0;i<8&&waits.length;i++)await this.resume();return promise;}};}
test('cooperative save yields only before mutations and preserves the exact atomic transaction',async t=>{
  const {store,data}=fixture(t),old=store.read();data.notes[0].source+=' Updated';const write=fs.writeFileSync;let mutations=0,yields=0;
  fs.writeFileSync=function(...args){mutations++;return write.apply(this,args);};
  try{const job=start(store,data);while(job.waits.length){assert.equal(mutations,0);assert.equal(store.read(),old);yields++;await job.resume();}assert.equal((await job.promise).ok,true);assert.ok(yields>=2);assert.ok(mutations>=4);assert.equal(JSON.parse(store.read()).notes[0].source,data.notes[0].source);}
  finally{fs.writeFileSync=write;}
});
test('a newer successful or failed synchronous barrier cancels old cooperative work without altering newer state',async t=>{
  for(const failure of [false,true]){const {store,data}=fixture(t),gate=new VaultSaveGate(store),session=gate.begin(),waits=[],asyncSave=store.saveAsync.bind(store);store.saveAsync=(raw,token,options)=>asyncSave(raw,token,{...options,yieldControl:()=>new Promise(resolve=>waits.push(resolve))});
    data.notes[0].source='Old asynchronous candidate';const old=gate.saveAsync({session,sequence:1,vaultToken:store.token,raw:JSON.stringify(data)});assert.equal(waits.length,1);
    data.notes[0].source=failure?'x\n'.repeat(10001):'New synchronous candidate';const newer=gate.save({session,sequence:2,vaultToken:store.token,raw:JSON.stringify(data)});assert.equal(newer.ok,!failure);
    const snapshot={state:store.state,raw:store.committedRaw,error:store.lastError,cache:store.validatedSources};waits.shift()();const result=await old;assert.equal(result.superseded,true);assert.equal(store.state,snapshot.state);assert.equal(store.committedRaw,snapshot.raw);assert.equal(store.lastError,snapshot.error);assert.equal(store.validatedSources,snapshot.cache);
  }
});
test('reload and a new renderer session invalidate suspended work before it can write',async t=>{
  for(const kind of ['reload','session']){const {store,data}=fixture(t),gate=new VaultSaveGate(store),session=gate.begin(),waits=[],save=store.saveAsync.bind(store);store.saveAsync=(raw,token,options)=>save(raw,token,{...options,yieldControl:()=>new Promise(resolve=>waits.push(resolve))});data.notes[0].source='Stale candidate';const pending=gate.saveAsync({session,sequence:1,vaultToken:store.token,raw:JSON.stringify(data)});
    if(kind==='reload')store.reload(store.token);else gate.begin();const before=store.read();waits.shift()();const result=await pending;assert.equal(result.ok,false);assert.equal(result.superseded,true);assert.equal(store.read(),before);
  }
});
test('a direct synchronous no-op also supersedes a suspended native candidate',async t=>{
  const {store,data}=fixture(t),saved=store.read();data.notes[0].source='Must remain suspended';const job=start(store,data);assert.equal(store.save(saved,store.token),true);const result=await job.finish();assert.equal(result.superseded,true);assert.equal(store.read(),saved);
});
test('same-size restored-mtime source and metadata changes during a yield still fail before any write',async t=>{
  for(const kind of ['note','metadata','missing','symlink']){const {root,store,data}=fixture(t);data.notes[0].source+=' Candidate';const job=start(store,data);await job.resume();assert.equal(job.waits.length,1);const file=path.join(store.active.path,kind==='metadata'?'.axiom/state.json':store.state.files.two.path),stat=fs.statSync(file);
    if(kind==='note'||kind==='metadata'){const text=fs.readFileSync(file,'utf8');fs.writeFileSync(file,text.replace('Other','Alter'));fs.utimesSync(file,stat.atime,stat.mtime);}
    if(kind==='missing')fs.unlinkSync(file);
    if(kind==='symlink'){const external=path.join(root,'external.tex');fs.writeFileSync(external,'Other source\n');fs.unlinkSync(file);try{fs.symlinkSync(external,file);}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}}
    const write=fs.writeFileSync;let mutations=0;fs.writeFileSync=function(...args){mutations++;return write.apply(this,args);};
    try{const result=await job.finish();assert.equal(result.ok,false,kind);assert.match(result.error,/changed|outside|links/i);assert.equal(mutations,0,kind);}finally{fs.writeFileSync=write;}
  }
});
test('a newly reserved destination appearing during a yield is preserved, including case variants',async t=>{
  for(const uppercase of [false,true]){const {store,data}=fixture(t);data.notes.push({id:'fresh',title:'Fresh',source:'New source'});const allocate=store.uniquePath.bind(store);let allocated;store.uniquePath=(...args)=>(allocated=allocate(...args));const job=start(store,data);await job.resume();assert.ok(allocated);const file=path.join(store.active.path,uppercase?allocated.toUpperCase():allocated);fs.writeFileSync(file,'External destination');
    const result=await job.finish();assert.equal(result.ok,false);assert.match(result.error,/destination|changed/i);assert.equal(fs.readFileSync(file,'utf8'),'External destination');assert.equal(store.state.data.notes.some(note=>note.id==='fresh'),false);
  }
});
test('native failure after cooperative preflight preserves retry and captured source-cache semantics',async t=>{
  const {store,data}=fixture(t),rename=fs.renameSync;data.notes[0].source+=' Retry';const job=start(store,data);await job.resume();fs.renameSync=function(from,to){if(to===path.join(store.active.path,'.axiom/state.backup.json'))throw Error('Injected native transaction failure');return rename.call(this,from,to);};
  try{const result=await job.finish();assert.equal(result.ok,false);assert.match(result.error,/Injected/);assert.equal(store.validatedSources,null);}finally{fs.renameSync=rename;}
  assert.equal((await store.saveAsync(JSON.stringify(data),store.token)).ok,true);assert.equal(store.state.data.notes[0].source,data.notes[0].source);
});
test('a previously missing source that reappears at its reserved destination is never overwritten',async t=>{
  const {store}=fixture(t),relative=store.state.files.two.path,file=path.join(store.active.path,relative);fs.unlinkSync(file);assert.equal(store.reload(store.token).ok,true);assert.equal(store.state.files.two.missing,true);const data=JSON.parse(store.read()),job=start(store,data);await job.resume();fs.writeFileSync(file,'Externally restored note');const result=await job.finish();assert.equal(result.ok,false);assert.match(result.error,/destination|changed/);assert.equal(fs.readFileSync(file,'utf8'),'Externally restored note');
});
