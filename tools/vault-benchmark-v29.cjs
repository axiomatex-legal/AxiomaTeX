'use strict';
// Disk-backed release benchmark. All vaults live in a disposable OS temp folder.
// node tools/vault-benchmark-v29.cjs [source-root] [output.json] [many-at-capacity]
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const sourceRoot=process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'..');
const {VaultStore,MAX_REGISTERED_VAULTS}=require(path.join(sourceRoot,'desktop/vault-store.cjs'));
const {closeSearchIndex}=require(path.join(sourceRoot,'desktop/search-index.cjs'));
const round=n=>Math.round(n*100)/100;
const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v29-benchmark-'));
const results={runtime:process.version,platform:process.platform,sourceRoot,noteSourceCharacters:1600,saveSamples:7,cases:[]};
const payload=count=>({schemaVersion:1,notes:Array.from({length:count},(_,i)=>({id:'note-'+i,title:'Result '+i,source:('A mathematical needle and proof '+i+'.\n').repeat(60).slice(0,1600)})),activeId:'note-0',settings:{preamble:''}});
function commit(store,data){if(!store.save(JSON.stringify(data),store.token))throw Error(store.lastError);}
async function timedSearch(store){let ticks=0;const timer=setInterval(()=>ticks++,1),start=performance.now();try{const out=await store.searchNotes({vaultToken:store.token,query:'needle',limit:50});return {milliseconds:round(performance.now()-start),eventLoopTicks:ticks,total:out.total,returned:out.results.length,skipped:out.skipped.length,scope:out.scope};}finally{clearInterval(timer);}}
async function main(){
 if(process.argv[4]!=='many-at-capacity'){
 for(const count of [1000,5000,10000]){
  const directory=path.join(root,'notes-'+count);fs.mkdirSync(directory);
  const store=new VaultStore({userData:path.join(root,'profile-'+count)});
  try{
   store.openFolder(directory);const data=payload(count),start=performance.now();commit(store,data);const initialSaveMs=performance.now()-start;
   store.reload(store.token);data.notes[0].source+='First edit';commit(store,data);
   let readBytes=0,writtenBytes=0,noteReads=0,stats=0;const savedRead=fs.readFileSync,savedWrite=fs.writeFileSync,savedStat=fs.lstatSync;
   const samples=[];fs.readFileSync=function(file,...args){const bytes=savedRead.call(this,file,...args);readBytes+=Buffer.byteLength(bytes);if(typeof file==='string'&&file.endsWith('.tex'))noteReads++;return bytes;};
   fs.writeFileSync=function(file,bytes,...args){writtenBytes+=Buffer.byteLength(bytes);return savedWrite.call(this,file,bytes,...args);};fs.lstatSync=function(...args){stats++;return savedStat.apply(this,args);};
   try{for(let edit=0;edit<results.saveSamples;edit++){data.notes[0].source+='x';const start=performance.now();commit(store,data);samples.push(performance.now()-start);}}finally{fs.readFileSync=savedRead;fs.writeFileSync=savedWrite;fs.lstatSync=savedStat;}
   const sorted=[...samples].sort((a,b)=>a-b),row={notes:count,initialSaveMs:round(initialSaveMs),saveMedianMs:round(sorted[Math.floor(sorted.length/2)]),saveP95Ms:round(sorted.at(-1)),saveSamplesMs:samples.map(round),bytesReadPerSave:round(readBytes/samples.length),bytesWrittenPerSave:round(writtenBytes/samples.length),noteContentReadsPerSave:round(noteReads/samples.length),lstatCallsPerSave:round(stats/samples.length),retainedNotes:store.state.data.notes.length};
   const current=path.join(root,'current-'+count);fs.mkdirSync(current);store.openFolder(current);
   row.searchCold=await timedSearch(store);row.searchWarm=await timedSearch(store);results.cases.push(row);console.log(JSON.stringify(row));
  }finally{closeSearchIndex(store);}
 }
 const store=new VaultStore({userData:path.join(root,'many-profile')});
 try{
  for(let i=0;i<40;i++){const directory=path.join(root,'registered-'+i);fs.mkdirSync(directory);store.openFolder(directory);commit(store,payload(250));}
  const current=path.join(root,'many-current');fs.mkdirSync(current);store.openFolder(current);
  results.manyVaults={requestedSavedVaults:40,notesPerVault:250,registeredCustomVaults:store.registry.recent.length,cold:await timedSearch(store),warm:await timedSearch(store)};console.log(JSON.stringify({manyVaults:results.manyVaults}));
 }finally{closeSearchIndex(store);}
 }
 if(MAX_REGISTERED_VAULTS>=1000){
  const store=new VaultStore({userData:path.join(root,'capacity-profile')}),setupStart=performance.now();
  try{
   for(let i=0;i<1000;i++){const directory=path.join(root,'capacity-'+i);fs.mkdirSync(directory);store.openFolder(directory);commit(store,payload(10));}
   results.atCapacity={registeredCustomVaults:store.registry.recent.length,notesPerVault:10,activeVaultNotes:store.state.data.notes.length,expectedRemoteNotes:9990,setupMilliseconds:round(performance.now()-setupStart),cold:await timedSearch(store),warm:await timedSearch(store)};console.log(JSON.stringify({atCapacity:results.atCapacity}));
  }finally{closeSearchIndex(store);}
 }
 if(process.argv[3])fs.writeFileSync(path.resolve(process.argv[3]),JSON.stringify(results,null,2)+'\n');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
