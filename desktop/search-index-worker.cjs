'use strict';
const fs=require('node:fs'),{parentPort}=require('node:worker_threads');
const {validVaultData,containedPath,MAX_VAULT}=require('./vault-store.cjs');
const cache=new Map();
const MAX_SEARCH_CHARACTERS=50_000_000,MAX_SEARCH_NOTES=100_000;
function readBounded(file){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>2*MAX_VAULT)throw Error('A vault file is unreadable or too large.');return fs.readFileSync(file,'utf8');}
function stamp(file){try{const stat=fs.lstatSync(file,{bigint:true});if(!stat.isFile()||stat.isSymbolicLink()||stat.size>BigInt(2*MAX_VAULT))throw Error('A vault file is unreadable or too large.');return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');}catch(error){if(error.code==='ENOENT')return 'missing';throw error;}}
let modules;
async function search({entries,query,limit}){
  const {NoteDiscoveryIndex,parseNoteSearchQuery}=modules||(modules=await import('../app/src/main/assets/note-discovery.mjs'));
  const results=[],skipped=[];let total=0,characters=0,indexedNotes=0,searchedVaults=0;
  const scope=()=>({registeredVaults:entries.length,searchedVaults,skippedVaults:skipped.length,indexedNotes,indexedCharacters:characters,maxCharacters:MAX_SEARCH_CHARACTERS,maxNotes:MAX_SEARCH_NOTES});
  const compare=(a,b)=>b.score-a.score||a.title.localeCompare(b.title)||a.vaultName.localeCompare(b.vaultName);
  const known=new Set(entries.map(entry=>entry.id));for(const id of cache.keys())if(!known.has(id))cache.delete(id);
  if(!parseNoteSearchQuery(query).length)return {ok:true,results,total,skipped,scope:scope()};
  for(const entry of entries){
    try{
      if(fs.realpathSync(entry.path)!==entry.path)throw Error('The folder has moved. Open it again to search it.');
      const relatives=entry.legacy?['vault.json','.axiom/state.json','.axiom/state.backup.json','vault.backup.json']:['.axiom/state.json','.axiom/state.backup.json'];
      const paths=relatives.map(relative=>({relative,file:containedPath(entry.path,relative)}));
      const signature=entry.path+'|'+paths.map(({file})=>stamp(file)).join('|');let record=cache.get(entry.id);
      if(!record||record.signature!==signature){
        let data=null;
        for(const {relative,file} of paths){if(!fs.existsSync(file))continue;try{const raw=readBounded(file),saved=JSON.parse(raw),candidate=relative.startsWith('.axiom/')?saved.data:saved;if(validVaultData(candidate,relative.startsWith('.axiom/')?undefined:raw)){data=candidate;break;}}catch{}}
        if(!data&&entry.legacy&&paths.every(({file})=>!fs.existsSync(file))){cache.delete(entry.id);searchedVaults++;continue;}
        if(!data)throw Error('No readable saved notes. Open this vault once to save or recover it.');
        const size=data.notes.reduce((sum,note)=>sum+note.source.length+note.title.length,0);
        if(characters+size>MAX_SEARCH_CHARACTERS||indexedNotes+data.notes.length>MAX_SEARCH_NOTES)throw Error('This vault was not searched because the combined search reached its 50-million-character or 100,000-note limit. Search it individually.');
        // Changes to one saved note reuse all other normalized records.
        const index=record?.path===entry.path?record.index:new NoteDiscoveryIndex();index.update(data.notes);
        record={signature,path:entry.path,index,characters:size,noteCount:data.notes.length};cache.set(entry.id,record);
      }
      if(characters+record.characters>MAX_SEARCH_CHARACTERS||indexedNotes+record.noteCount>MAX_SEARCH_NOTES)throw Error('This vault was not searched because the combined search reached its 50-million-character or 100,000-note limit. Search it individually.');
      characters+=record.characters;indexedNotes+=record.noteCount;searchedVaults++;
      const found=record.index.search(query,{vaultId:entry.id,vaultName:entry.name,limit});total+=found.total;results.push(...found.results);
      // Keep only global top matches. Hundreds of vaults must not accumulate
      // hundreds of thousands of result objects merely to return one page.
      results.sort(compare);if(results.length>limit)results.length=limit;
    }catch(error){cache.delete(entry.id);skipped.push({id:entry.id,name:entry.name,reason:error.message||'This vault is unavailable.'});}
  }
  return {ok:true,results,total,skipped,scope:scope()};
}
// Serialize jobs: a changed vault cannot race an earlier cache rebuild.
let queue=Promise.resolve();parentPort.on('message',request=>{queue=queue.then(async()=>{try{parentPort.postMessage({id:request.id,ok:true,result:await search(request)});}catch(error){parentPort.postMessage({id:request.id,ok:false,error:error.message||'Background search failed.'});}});});
