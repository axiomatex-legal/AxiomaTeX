'use strict';
// Reproducible disk-backed benchmark; does not build or modify a real vault.
// node tools/vault-benchmark-v27.cjs [vault-store.cjs] [note counts...]
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const modulePath=process.argv[2]?path.resolve(process.argv[2]):path.join(__dirname,'../desktop/vault-store.cjs');
const {VaultStore}=require(modulePath);
const counts=process.argv.slice(3).map(Number);if(!counts.length)counts.push(1000,2500);
const round=value=>Math.round(value*100)/100;
for(const count of counts){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'axioma-v27-benchmark-')),folder=path.join(root,'vault');fs.mkdirSync(folder);
  try{
    for(let i=0;i<count;i++){
      const section='\\section{Result '+i+'}\nA proof links to [[Result '+((i+1)%count)+']] with $E=mc^2$.\n';
      fs.writeFileSync(path.join(folder,'Result-'+String(i).padStart(5,'0')+'.tex'),section.repeat(Math.ceil(4000/section.length)).slice(0,4000));
    }
    const store=new VaultStore({userData:path.join(root,'profile')});let start=performance.now();store.openFolder(folder);const firstLoadMs=performance.now()-start;
    if(!store.save(store.read(),store.info().token))throw Error(store.info().lastError);
    const data=JSON.parse(store.read());data.notes[0].source+='\n% An in-app revision.';
    if(!store.save(JSON.stringify(data),store.info().token))throw Error(store.info().lastError);
    start=performance.now();store.reload(store.info().token);const savedLoadMs=performance.now()-start;
    const samples=[];let reads=0,noteReads=0,readBytes=0,writtenBytes=0;
    const read=fs.readFileSync,write=fs.writeFileSync;
    fs.readFileSync=function(file,...args){const out=read.call(this,file,...args);reads++;if(typeof file==='string'&&file.endsWith('.tex'))noteReads++;readBytes+=Buffer.byteLength(out);return out;};
    fs.writeFileSync=function(file,bytes,...args){writtenBytes+=Buffer.byteLength(bytes);return write.call(this,file,bytes,...args);};
    try{
      for(let edit=0;edit<12;edit++){
        data.notes[0].source=data.notes[0].source.replace(/\n% edit \d+$/,'')+'\n% edit '+edit;data.notes[0].updatedAt=new Date().toISOString();
        start=performance.now();if(!store.save(JSON.stringify(data),store.info().token))throw Error(store.info().lastError);samples.push(performance.now()-start);
      }
    }finally{fs.readFileSync=read;fs.writeFileSync=write;}
    const sorted=[...samples].sort((a,b)=>a-b);
    console.log(JSON.stringify({notes:count,sourceCharactersPerNote:4000,sourceCharacters:count*4000,firstLoadMs:round(firstLoadMs),savedLoadMs:round(savedLoadMs),saves:samples.length,saveMedianMs:round(sorted[Math.floor(sorted.length/2)]),saveP95Ms:round(sorted[Math.ceil(sorted.length*.95)-1]),noteContentReadsPerSave:round(noteReads/samples.length),allContentReadsPerSave:round(reads/samples.length),bytesReadPerSave:round(readBytes/samples.length),bytesWrittenPerSave:round(writtenBytes/samples.length),retainedNotes:JSON.parse(store.read()).notes.length}));
  }catch(error){console.log(JSON.stringify({notes:count,sourceCharactersPerNote:4000,rejected:error.message}));}
  finally{fs.rmSync(root,{recursive:true,force:true});}
}
