'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {VaultStore,validJSON,MAX_NOTES,MAX_VAULT_CHARACTERS}=require('../desktop/vault-store.cjs');
function fixture(t,count=32){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v27-vault-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const folder=path.join(root,'vault');fs.mkdirSync(folder);
  const store=new VaultStore({userData:path.join(root,'profile')});store.openFolder(folder);
  const data={schemaVersion:1,notes:Array.from({length:count},(_,i)=>({id:'note-'+i,title:'Note '+i,source:'Theorem '+i+': '+'Proof and mathematics. '.repeat(50)})),activeId:'note-0',settings:{preamble:''}};
  assert.equal(store.save(JSON.stringify(data),store.info().token),true,store.info().lastError);
  return {root,folder,store,data,save:()=>store.save(JSON.stringify(data),store.info().token)};
}
test('successive single-note saves avoid rereading unchanged note contents',t=>{
  const {store,data,save}=fixture(t);assert.equal(save(),true); // Verify the first committed files.
  const read=fs.readFileSync,seen=[];fs.readFileSync=function(file,...args){seen.push(String(file));return read.call(this,file,...args);};
  try{for(let i=0;i<3;i++){data.notes[0].source+='x';assert.equal(save(),true,store.info().lastError);}}
  finally{fs.readFileSync=read;}
  assert.ok(seen.filter(file=>file.endsWith('.tex')).length<=2,'only the edited note may require a new hash');
  assert.equal(seen.filter(file=>file.replace(/\\/g,'/').endsWith('/state.json')).length,3,'read the committed metadata once to verify each atomic replacement');
  assert.equal(store.history.list({vaultToken:store.info().token,noteId:'note-0'}).versions.length,1);
});
test('cached hashes detect same-size external note edits with restored mtime',t=>{
  const {folder,store,data,save}=fixture(t);assert.equal(save(),true);
  const relative=store.state.files['note-17'].path,file=path.join(folder,relative),prior=fs.statSync(file);
  const external='x'.repeat(prior.size);fs.writeFileSync(file,external);fs.utimesSync(file,prior.atime,prior.mtime);
  data.notes[0].source+=' a stale revision';assert.equal(save(),false);assert.match(store.info().lastError,/outside Axiom/);
  assert.equal(fs.readFileSync(file,'utf8'),external);store.reload(store.info().token);assert.equal(store.state.data.notes[17].source,external);
});
test('cached metadata detects same-size external changes with restored mtime',t=>{
  const {folder,store,data,save}=fixture(t);const file=path.join(folder,'.axiom/state.json'),prior=fs.statSync(file),saved=fs.readFileSync(file,'utf8');
  fs.writeFileSync(file,saved.replace('Note 17','Else 17'));fs.utimesSync(file,prior.atime,prior.mtime);
  data.notes[0].source+=' stale';assert.equal(save(),false);assert.match(store.info().lastError,/another application/);assert.match(fs.readFileSync(file,'utf8'),/Else 17/);
});
test('cache never accepts a removed note or a symlink replacement',t=>{
  const {root,folder,store,data,save}=fixture(t);assert.equal(save(),true);const file=path.join(folder,store.state.files['note-17'].path);
  fs.unlinkSync(file);data.notes[0].source+=' stale';assert.equal(save(),false);assert.match(store.info().lastError,/outside Axiom/);
  const outside=path.join(root,'outside.tex');fs.writeFileSync(outside,data.notes[17].source);
  try{fs.symlinkSync(outside,file);}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
  assert.equal(save(),false);assert.match(store.info().lastError,/links/);assert.equal(fs.readFileSync(outside,'utf8'),data.notes[17].source);
});
test('a failed metadata replacement keeps the committed in-memory file hashes and permits reload recovery',t=>{
  const {folder,store,data,save}=fixture(t),oldSource=data.notes[0].source,oldHash=store.state.files['note-0'].hash,rename=fs.renameSync;
  data.notes[0].source+=' new text';fs.renameSync=function(from,to){if(to===path.join(folder,'.axiom/state.json'))throw Error('Simulated full disk');return rename.call(this,from,to);};
  try{assert.equal(save(),false);}finally{fs.renameSync=rename;}
  assert.equal(store.state.files['note-0'].hash,oldHash);assert.equal(store.state.data.notes[0].source,oldSource);
  store.reload(store.info().token);assert.equal(store.state.data.notes[0].source,data.notes[0].source);assert.equal(save(),true);
});
test('an external metadata edit during commit remains a conflict on the next save',t=>{
  const {folder,store,data,save}=fixture(t),file=path.join(folder,'.axiom/state.json'),oldHash=store.stateHash,rename=fs.renameSync;
  data.notes[0].title='Local title';fs.renameSync=function(from,to){const result=rename.call(this,from,to);if(to===file){const external=JSON.parse(fs.readFileSync(file,'utf8'));external.data.notes[0].title='External title';fs.writeFileSync(file,JSON.stringify(external));}return result;};
  try{assert.equal(save(),false);assert.match(store.info().lastError,/changed while saving/);}finally{fs.renameSync=rename;}
  assert.equal(store.stateHash,oldHash);assert.equal(save(),false);assert.match(store.info().lastError,/another application/);assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).data.notes[0].title,'External title');
});
test('more than 2000 notes survive save, reload, and an ordinary edit without truncation',t=>{
  const {store,data,save}=fixture(t,2501);assert.equal(store.state.data.notes.length,2501);
  const last=data.notes.at(-1);last.source+=' A retained final note.';assert.equal(save(),true,store.info().lastError);
  store.reload(store.info().token);assert.equal(store.state.data.notes.length,2501);assert.equal(store.state.data.notes.at(-1).source,last.source);
});
test('note and text capacity limits reject the entire candidate explicitly',()=>{
  const notes=Array.from({length:MAX_NOTES+1},(_,i)=>({id:String(i),title:'n',source:''}));
  assert.equal(validJSON(JSON.stringify({schemaVersion:1,notes})),false);
  assert.equal(validJSON(' '.repeat(MAX_VAULT_CHARACTERS+1)),false);
});
