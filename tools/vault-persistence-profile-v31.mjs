// Controlled native/renderer persistence profile. Uses disposable local vaults.
// Usage: node tools/vault-persistence-profile-v31.mjs [output.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {performance} from 'node:perf_hooks';
import {VaultStore as RendererVaultStore} from '../app/src/main/assets/vault-store.mjs';
const require=createRequire(import.meta.url),{VaultStore}=require('../desktop/vault-store.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v31-persistence-'));
const report={runtime:process.version,platform:process.platform,cases:[],note:'Synchronous in-process Native bridge excludes Electron IPC overhead; real filesystem fsync/validation/history remain enabled.'};
const round=n=>Math.round(n*100)/100;
const fixture=(notes,characters)=>({schemaVersion:1,notes:Array.from({length:notes},(_,i)=>({id:'note-'+i,title:'Result '+i,source:('Proof '+i+'. '+('A mathematical statement retains all its evidence. '.repeat(4))+'\n').repeat(Math.ceil(characters/215)).slice(0,characters)})),activeId:'note-0',settings:{preamble:''}});
function instrument(fn,inactiveRoot){
  const saved={},counts={readBytes:0,writtenBytes:0,readFiles:0,fsyncCalls:0,lstatCalls:0,inactiveAccesses:0},timings={};
  for(const key of ['readFileSync','writeFileSync','fsyncSync','lstatSync','realpathSync','readdirSync']){
    const original=fs[key];saved[key]=original;
    fs[key]=function(...args){const start=performance.now();try{
      if(typeof args[0]==='string'&&args[0].startsWith(inactiveRoot+path.sep))counts.inactiveAccesses++;
      if(key==='fsyncSync')counts.fsyncCalls++;if(key==='lstatSync')counts.lstatCalls++;
      if(key==='writeFileSync')counts.writtenBytes+=Buffer.byteLength(args[1]);
      const result=original.apply(this,args);if(key==='readFileSync'){counts.readFiles++;counts.readBytes+=Buffer.byteLength(result);}return result;
    }finally{timings[key]=(timings[key]||0)+performance.now()-start;}};
  }
  const start=performance.now();try{return {...fn(),milliseconds:round(performance.now()-start),...counts,ioMilliseconds:Object.fromEntries(Object.entries(timings).map(([key,value])=>[key,round(value)]))};}
  finally{for(const [key,value] of Object.entries(saved))fs[key]=value;}
}
try{
  for(const config of [
    {name:'one-short',notes:1,characters:1600,inactive:0},
    {name:'one-short-1000-inactive',notes:1,characters:1600,inactive:1000},
    {name:'1000-short',notes:1000,characters:1600,inactive:0},
    {name:'10000-short',notes:10000,characters:1600,inactive:0},
    {name:'one-long',notes:1,characters:1_000_000,inactive:0},
    {name:'eight-long',notes:8,characters:1_000_000,inactive:0},
    {name:'eight-long-legacy',notes:8,characters:1_000_000,inactive:0,legacy:true},
  ]){
    const profile=path.join(root,config.name),inactiveRoot=path.join(profile,'inactive');fs.mkdirSync(profile);
    if(config.inactive){fs.mkdirSync(inactiveRoot);const recent=[];for(let i=0;i<config.inactive;i++){const folder=path.join(inactiveRoot,String(i));fs.mkdirSync(folder);recent.push({id:randomUUID(),name:'Inactive '+i,path:folder,legacy:false});}fs.writeFileSync(path.join(profile,'vaults.json'),JSON.stringify({schemaVersion:1,activeId:'legacy',recent}));}
    let native;const opened=instrument(()=>{native=new VaultStore({userData:profile});return {};},inactiveRoot);
    if(!config.legacy){const folder=path.join(profile,'active');fs.mkdirSync(folder);if(config.inactive)native.activate({id:randomUUID(),name:'Active',path:folder,legacy:false});else native.openFolder(folder);}
    const data=fixture(config.notes,config.characters);let start=performance.now();if(!native.save(JSON.stringify(data),native.token))throw Error(native.lastError);const initialSaveMs=round(performance.now()-start);
    let nativeMs=0;const renderer=new RendererVaultStore({readVault:()=>native.read(),vaultInfo:()=>native.info(),saveVault(raw,token){const at=performance.now();try{return native.save(raw,token);}finally{nativeMs+=performance.now()-at;}}});
    // Warm the first file revalidation and the initial automatic history checkpoint.
    renderer.current.notes[0].source+=' Warmup';if(!renderer.save('profile'))throw Error(renderer.error);
    const operations=[];
    for(const kind of ['noop','layout','edit'])for(let sample=0;sample<3;sample++){
      if(kind==='layout')renderer.current.settings.workspace={orientation:sample%2?'horizontal':'vertical',panes:[{id:'one',type:'note',noteId:'note-0',mode:'source',size:1}]};
      if(kind==='edit')renderer.current.notes[0].source+=' x';nativeMs=0;
      const row=instrument(()=>{if(!renderer.save(kind))throw Error(renderer.error);return {};},inactiveRoot);
      operations.push({kind,sample,...row,nativeMilliseconds:round(nativeMs),rendererMilliseconds:round(row.milliseconds-nativeMs)});
    }
    const result={...config,sourceCharacters:data.notes.reduce((sum,note)=>sum+note.source.length,0),opened,initialSaveMs,operations};report.cases.push(result);console.log(JSON.stringify({name:config.name,openedMs:opened.milliseconds,inactiveAccesses:opened.inactiveAccesses,initialSaveMs,summary:['noop','layout','edit'].map(kind=>{const values=operations.filter(r=>r.kind===kind);const median=[...values].sort((a,b)=>a.milliseconds-b.milliseconds)[1];return {kind,ms:median.milliseconds,nativeMs:median.nativeMilliseconds,rendererMs:median.rendererMilliseconds,writtenBytes:median.writtenBytes,readBytes:median.readBytes,lstats:median.lstatCalls,fsyncs:median.fsyncCalls,inactiveAccesses:median.inactiveAccesses};})}));
  }
  if(process.argv[2])fs.writeFileSync(path.resolve(process.argv[2]),JSON.stringify(report,null,2)+'\n');
}finally{fs.rmSync(root,{recursive:true,force:true});}
