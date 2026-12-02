import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {VaultStore as RendererVaultStore} from '../app/src/main/assets/vault-store.mjs';
import {addTrackedAssumption} from '../app/src/main/assets/assumption-tracking.mjs';
const require=createRequire(import.meta.url),{VaultStore}=require('../desktop/vault-store.cjs');
function fixture(t,{legacy=false}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v31-noop-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const native=new VaultStore({userData:path.join(root,'profile')});
  if(!legacy){const folder=path.join(root,'active');fs.mkdirSync(folder);native.openFolder(folder);}
  const data={schemaVersion:1,notes:[{id:'one',title:'One',source:'Original source\n'},{id:'two',title:'Two',source:'Unrelated source\n'}],activeId:'one',settings:{preamble:'',custom:{kept:true}},custom:{version:1}};
  assert.equal(native.save(JSON.stringify(data),native.token),true,native.lastError);
  const calls=[];let accept=true;
  const renderer=new RendererVaultStore({readVault:()=>native.read(),vaultInfo:()=>native.info(),saveVault(raw,token){calls.push({raw,token});if(!accept){native.lastError='Simulated failed write';return false;}return native.save(raw,token);}});
  return {root,native,renderer,calls,setAccept:value=>{accept=value;}};
}
function observeWrites(operation){const write=fs.writeFileSync,files=[];fs.writeFileSync=function(file,...args){files.push(file);return write.call(this,file,...args);};try{return {result:operation(),files};}finally{fs.writeFileSync=write;}}
test('an unchanged successful flush preserves timestamp, notifies and verifies native currency without disk writes',t=>{
  const {native,renderer,calls}=fixture(t);assert.equal(renderer.save('first'),true);const raw=calls.at(-1).raw,timestamp=renderer.current.savedAt,notified=[];renderer.subscribe(event=>notified.push(event.origin));
  renderer.current.savedAt='2099-01-01T00:00:00.000Z';
  const out=observeWrites(()=>renderer.save('flush'));
  assert.equal(out.result,true);assert.deepEqual(out.files,[]);assert.equal(calls.at(-1).raw,raw);assert.equal(renderer.current.savedAt,timestamp);assert.deepEqual(notified,['flush']);assert.equal(native.read(),raw);
});
test('legacy unchanged flush preserves all four committed/backup files and runs PDF ownership hooks',t=>{
  const {native}=fixture(t,{legacy:true});const raw=native.read(),before=new Map(['vault.json','vault.backup.json','.axiom/state.json','.axiom/state.backup.json'].filter(file=>fs.existsSync(path.join(native.active.path,file))).map(file=>[file,fs.readFileSync(path.join(native.active.path,file))]));
  let validations=0,notifications=0;native.pdfs={validateVaultData(data,token){assert.equal(token,native.token);validations++;},onVaultSaved(){notifications++;}};
  assert.equal(observeWrites(()=>native.save(raw,native.token)).files.length,0);assert.equal(validations,1);assert.equal(notifications,1);
  for(const [file,bytes] of before)assert.deepEqual(fs.readFileSync(path.join(native.active.path,file)),bytes);
});
test('unchanged candidates still reject same-size external note edits, metadata changes, missing files and token changes',t=>{
  for(const mode of ['note','metadata','missing','token']){
    const {native,renderer}=fixture(t);assert.equal(renderer.save(),true);const file=path.join(native.active.path,mode==='metadata'?'.axiom/state.json':native.state.files.two.path),stat=fs.statSync(file);
    if(mode==='note'){fs.writeFileSync(file,'x'.repeat(fs.readFileSync(file).length));fs.utimesSync(file,stat.atime,stat.mtime);}
    if(mode==='metadata'){const bytes=fs.readFileSync(file,'utf8');fs.writeFileSync(file,bytes.replace('Unrelated','Different'));fs.utimesSync(file,stat.atime,stat.mtime);}
    if(mode==='missing')fs.unlinkSync(file);
    if(mode==='token')renderer.info.token='stale-token';
    const out=observeWrites(()=>renderer.save('flush'));assert.equal(out.result,false,mode);assert.deepEqual(out.files,[],mode);assert.match(renderer.error,/changed|outside/i,mode);
  }
});
test('unchanged candidates still reject symlink replacement, recovery mode and PDF validation failures',t=>{
  for(const mode of ['recovery','pdf','link']){
    const {root,native,renderer}=fixture(t);assert.equal(renderer.save(),true);
    if(mode==='link'){const file=path.join(native.active.path,native.state.files.two.path),outside=path.join(root,'outside.tex');fs.writeFileSync(outside,'Unrelated source\n');fs.unlinkSync(file);try{fs.symlinkSync(outside,file);}catch(err){if(process.platform==='win32'&&err?.code==='EPERM'){t.skip('Windows symlink creation requires Developer Mode or elevation');return;}throw err;}}
    if(mode==='recovery')native.recoveryRequired=true;
    if(mode==='pdf')native.pdfs={validateVaultData(){throw Error('PDF ownership changed');}};
    const out=observeWrites(()=>renderer.save('flush'));assert.equal(out.result,false,mode);assert.deepEqual(out.files,[],mode);assert.match(renderer.error,/links|backup|PDF ownership/i,mode);
  }
});
test('failed changes and failed unchanged currency checks retain the successful baseline for retries',t=>{
  const {native,renderer,calls,setAccept}=fixture(t);assert.equal(renderer.save(),true);const oldRaw=calls.at(-1).raw,oldTime=renderer.current.savedAt,oldLength=renderer.serializedLength;
  renderer.current.notes[0].source+=' Edited';setAccept(false);assert.equal(renderer.save(),false);assert.equal(renderer.serializedLength,oldLength);assert.equal(renderer.current.savedAt,oldTime);assert.equal(native.read(),oldRaw);
  setAccept(true);assert.equal(renderer.save(),true);assert.equal(native.state.data.notes[0].source,renderer.current.notes[0].source);
  setAccept(false);assert.equal(renderer.save(),false);setAccept(true);assert.equal(renderer.save(),true);assert.equal(renderer.error,'');
});
test('note and vault metadata, source, settings and order changes remain complete real transactions',t=>{
  const {native,renderer}=fixture(t);assert.equal(renderer.save(),true);
  const edits=[()=>{renderer.current.notes[0].custom={array:[1,2]};},()=>{renderer.current.notes[0].custom.array.push(3);},()=>{renderer.current.settings.custom.kept=false;},()=>{renderer.current.custom.version++;},()=>{renderer.current.notes.reverse();},()=>{renderer.current.activeId='two';},()=>{renderer.current.notes[0].title+=' revised';},()=>{renderer.current.notes[0].source+=' revised';}];
  for(const edit of edits){edit();const out=observeWrites(()=>renderer.save('metadata'));assert.equal(out.result,true);assert.ok(out.files.length>=2);assert.deepEqual(JSON.parse(native.read()),renderer.current);}
});
test('reload and renderer replacement force the initial real commit and release old source validation entries',t=>{
  const {native,renderer}=fixture(t);assert.equal(renderer.save(),true);const result=native.reload(native.token);renderer.replace(result);
  assert.ok(observeWrites(()=>renderer.save()).files.length>=2);
  renderer.current.notes=renderer.current.notes.slice(0,1);assert.equal(renderer.save(),true);assert.equal(renderer.serializedSources.size,1);assert.equal(renderer.serializedSourceLengths.size,1);
  renderer.current.notes[0].source='x\n'.repeat(10001);assert.equal(renderer.save(),false);assert.match(renderer.error,/10,000 lines/);
});
test('an interrupted legacy metadata transaction cannot establish a false unchanged success',t=>{
  const {native}=fixture(t,{legacy:true}),oldRaw=native.read(),candidate=JSON.parse(oldRaw);candidate.settings.extra='Candidate metadata';
  const rename=fs.renameSync;fs.renameSync=function(from,to){if(to===path.join(native.active.path,'vault.json'))throw Error('Simulated legacy replacement failure');return rename.call(this,from,to);};
  try{assert.equal(native.save(JSON.stringify(candidate),native.token),false);}finally{fs.renameSync=rename;}
  // The primary state was replaced before the legacy write failed. A request
  // for the last committed revision must repair it through the normal commit.
  assert.equal(JSON.parse(fs.readFileSync(path.join(native.active.path,'.axiom/state.json'))).data.settings.extra,'Candidate metadata');
  const out=observeWrites(()=>native.save(oldRaw,native.token));assert.equal(out.result,true,native.lastError);assert.ok(out.files.length>=4);
  assert.equal(JSON.parse(fs.readFileSync(path.join(native.active.path,'.axiom/state.json'))).data.settings.extra,undefined);
});
test('assumption remapping rolls back on failure, commits on retry and remains stable on no-op saves',t=>{
  const {native,renderer,setAccept}=fixture(t),note=renderer.current.notes[0];
  renderer.current.settings.assumptionTracking=addTrackedAssumption(undefined,{noteId:note.id,source:note.source,start:0,end:8},'Premise').tracking;
  assert.equal(renderer.save(),true);const before=structuredClone(renderer.current.settings.assumptionTracking);
  note.source=note.source.replace('Original','Changed');setAccept(false);assert.equal(renderer.save(),false);assert.deepEqual(renderer.current.settings.assumptionTracking,before);
  setAccept(true);assert.equal(renderer.save(),true);const tracking=renderer.current.settings.assumptionTracking;
  assert.equal(tracking.assumptions[0].anchor.text,'Changed');assert.equal(tracking.assumptions[0].currentRevision,2);assert.deepEqual(native.state.data.settings.assumptionTracking,tracking);
  const out=observeWrites(()=>renderer.save('flush'));assert.equal(out.result,true);assert.deepEqual(out.files,[]);assert.deepEqual(renderer.current.settings.assumptionTracking,tracking);
});
test('an unchanged currency check preserves and exposes an existing history warning',t=>{
  const {native,renderer}=fixture(t);assert.equal(renderer.save(),true);native.historyWarning='A previous checkpoint needs attention';
  assert.equal(renderer.save(),true);assert.equal(renderer.error,'');assert.equal(renderer.historyWarning,native.historyWarning);
});
