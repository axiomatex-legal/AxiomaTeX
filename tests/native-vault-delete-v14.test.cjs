'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {VaultStore,unwrapManagedNoteTex}=require('../desktop/vault-store.cjs');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8F8AAAAASUVORK5CYII=';
function setup(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'axiom-v14-delete-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const userData=path.join(root,'profile'),vault=path.join(root,'vault');fs.mkdirSync(vault);const store=new VaultStore({userData});store.openFolder(vault);return {root,userData,vault,store};}
const raw=notes=>JSON.stringify({schemaVersion:1,notes,activeId:notes[0]?.id||null,settings:{}}),note=(id,source)=>({id,title:'Note '+id,source});
test('confirmed deletion backs up managed files and preserves unrelated files and root',t=>{
  const {store,vault}=setup(t);fs.writeFileSync(path.join(vault,'unrelated.txt'),'Do not touch');fs.mkdirSync(path.join(vault,'attachments'));fs.writeFileSync(path.join(vault,'attachments','unrelated.png'),'Not imported');
  const attachment=store.importAttachment({vaultToken:store.info().token,name:'diagram.png',base64:PNG});assert.equal(store.save(raw([note('a','First'),note('b','Second')]),store.info().token),true);const mapping=JSON.parse(fs.readFileSync(path.join(vault,'.axiom/state.json'))).files;
  const plan=store.deletionPlan(store.info().token);assert.equal(plan.noteCount,2);assert.equal(plan.managedNoteFiles,2);assert.equal(plan.attachmentCount,1);const old=store.info(),result=store.deleteVault(old.token,plan.id);assert.equal(result.ok,true);assert.equal(result.deleted,true);assert.notEqual(result.vault.id,old.id);assert.notEqual(result.vault.token,old.token);
  for(const file of Object.values(mapping)){assert.equal(fs.existsSync(path.join(vault,file.path)),false);assert.equal(fs.existsSync(path.join(result.backupPath,file.path)),true);}assert.equal(fs.existsSync(path.join(result.backupPath,attachment.path)),true);assert.equal(fs.existsSync(path.join(vault,attachment.path)),false);assert.equal(fs.readFileSync(path.join(vault,'unrelated.txt'),'utf8'),'Do not touch');assert.equal(fs.existsSync(path.join(vault,'attachments/unrelated.png')),true);assert.equal(fs.existsSync(vault),true);assert.equal(store.list().recent.some(entry=>entry.id===old.id),false);assert.equal(JSON.parse(result.raw).notes.length,0);
  const recovered=new VaultStore({userData:path.join(result.backupPath,'recovery-profile')});assert.equal(JSON.parse(recovered.openFolder(result.backupPath).raw).notes.length,2);
});
test('imported original note files remain outside managed deletion scope',t=>{
  const {store,vault}=setup(t);fs.writeFileSync(path.join(vault,'original.tex'),'Original text');store.reload(store.info().token);assert.equal(store.save(store.read(),store.info().token),true);const plan=store.deletionPlan(store.info().token);assert.equal(plan.preservedOriginalFiles,1);assert.equal(plan.managedNoteFiles,0);assert.equal(store.deleteVault(store.info().token,plan.id).deleted,true);assert.equal(fs.readFileSync(path.join(vault,'original.tex'),'utf8'),'Original text');
});
test('unconfirmed, changed-file, and switched-vault deletion plans fail closed',t=>{
  const {store,vault}=setup(t);assert.equal(store.save(raw([note('a','Saved')]),store.info().token),true);assert.throws(()=>store.deleteVault(store.info().token,'invented'),/Review/);const plan=store.deletionPlan(store.info().token),token=store.info().token,mapping=JSON.parse(fs.readFileSync(path.join(vault,'.axiom/state.json'))).files.a.path;
  fs.writeFileSync(path.join(vault,mapping),'External change');assert.throws(()=>store.deleteVault(token,plan.id),/changed after confirmation/);assert.equal(fs.readFileSync(path.join(vault,mapping),'utf8'),'External change');assert.equal(fs.existsSync(path.join(vault,'.axiom/state.json')),true);store.reload(token);const fresh=store.deletionPlan(store.info().token),freshToken=store.info().token;store.switch('legacy');assert.throws(()=>store.deleteVault(freshToken,fresh.id),/vault changed/);
});
test('deletion refuses a symlink replacing an owned file',t=>{
  const {store,vault,root}=setup(t);store.save(raw([note('a','Saved')]),store.info().token);const mapping=JSON.parse(fs.readFileSync(path.join(vault,'.axiom/state.json'))).files.a.path,outside=path.join(root,'outside.tex');fs.writeFileSync(outside,'Private original');fs.unlinkSync(path.join(vault,mapping));
  try{fs.symlinkSync(outside,path.join(vault,mapping));}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}
  assert.throws(()=>store.deletionPlan(store.info().token),/links/);assert.equal(fs.readFileSync(outside,'utf8'),'Private original');
});
test('whole-vault deletion includes previously archived managed notes',t=>{
  const {store}=setup(t);store.save(raw([note('a','Archived'),note('b','Active')]),store.info().token);store.save(raw([note('b','Active')]),store.info().token);const plan=store.deletionPlan(store.info().token);assert.equal(plan.managedNoteFiles,2);const result=store.deleteVault(store.info().token,plan.id),recovery=JSON.parse(fs.readFileSync(path.join(result.backupPath,'RECOVERY.json')));assert.equal(recovery.files.filter(file=>file.kind==='note').length,2);
});
test('deleted personal vault stays removed on restart without resurrecting samples',t=>{
  const {store,userData}=setup(t);store.switch('legacy');store.save(raw([note('a','Personal')]),store.info().token);const plan=store.deletionPlan(store.info().token),result=store.deleteVault(store.info().token,plan.id);assert.equal(result.deleted,true);assert.equal(store.list().recent.some(v=>v.id==='legacy'),false);const reopened=new VaultStore({userData});assert.equal(reopened.info().id,result.vault.id);assert.equal(JSON.parse(reopened.read()).notes.length,0);assert.equal(reopened.list().recent.some(v=>v.id==='legacy'),false);
});
test('a locked file midway through deletion restores removed files and keeps UI token',t=>{
  const {store,vault}=setup(t);store.save(raw([note('a','First'),note('b','Second')]),store.info().token);const before=store.read(),id=store.info().id,token=store.info().token,plan=store.deletionPlan(token),mapping=JSON.parse(fs.readFileSync(path.join(vault,'.axiom/state.json'))).files,original=fs.unlinkSync;let calls=0;
  fs.unlinkSync=function(file){if(file.startsWith(vault+path.sep)&&!file.includes('.tmp-')&&++calls===2){const error=new Error('Simulated locked file');error.code='EACCES';throw error;}return original.call(fs,file);};try{assert.throws(()=>store.deleteVault(token,plan.id),/removed files were restored/);}finally{fs.unlinkSync=original;}
  assert.equal(store.info().id,id);assert.equal(store.info().token,token);assert.deepEqual(JSON.parse(store.read()),JSON.parse(before));assert.equal(unwrapManagedNoteTex(fs.readFileSync(path.join(vault,mapping.a.path),'utf8')).source,'First');assert.equal(unwrapManagedNoteTex(fs.readFileSync(path.join(vault,mapping.b.path),'utf8')).source,'Second');
});
