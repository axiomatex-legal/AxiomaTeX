'use strict';

// Note history is separate from the live vault transaction. A failed snapshot
// never replaces a source file; restoring returns a candidate for VaultStore.save.
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {validSource,MAX_SOURCE_CHARACTERS}=require('./document-limits.cjs');
const MAX_SNAPSHOT_BYTES=8*1024*1024,MAX_INDEX_BYTES=2*1024*1024,MAX_CHECKPOINTS=100,MAX_HISTORY_BYTES=512*1024*1024,MAX_ARCHIVE_BYTES=128*1024*1024;
const DEFAULT_HISTORY_SETTINGS=Object.freeze({enabled:true,intervalMinutes:5,maxAutomatic:50,maxAgeDays:30,maxMegabytes:64});
const digest=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>JSON.parse(JSON.stringify(value));
const hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9-]{36}$/;
const localPreambleFor=(note,settings)=>note?.kind==='render'?'':typeof note?.preamble==='string'?note.preamble:typeof settings?.preamble==='string'?settings.preamble:'';
function stable(value){if(value===null||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(stable).join(',')+']';return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';}
function plain(value,depth=0){if(depth>60)throw Error('The note metadata is too deeply nested for version history.');if(value&&typeof value==='object'){if(!Array.isArray(value)&&Object.getPrototypeOf(value)!==Object.prototype)throw Error('Version history requires ordinary note metadata.');for(const [key,item]of Object.entries(value)){if(['__proto__','prototype','constructor'].includes(key))throw Error('This note has unsafe metadata.');plain(item,depth+1);}}else if(!['string','boolean','number','undefined'].includes(typeof value)&&value!==null)throw Error('The note contains unsupported metadata.');}
function normalizeHistorySettings(value={}){const bounded=(key,min,max)=>Math.max(min,Math.min(max,Math.round(Number(value[key])||DEFAULT_HISTORY_SETTINGS[key])));return {enabled:value.enabled!==false,intervalMinutes:bounded('intervalMinutes',1,60),maxAutomatic:bounded('maxAutomatic',5,200),maxAgeDays:bounded('maxAgeDays',1,365),maxMegabytes:bounded('maxMegabytes',8,512)};}
function snapshotOf(note,settings={},resolvedPreamble){
  if(!note||note.kind==='pdf')return null;
  if(typeof note.id!=='string'||!note.id||note.id.length>240||typeof note.title!=='string'||note.title.length>2000||!validSource(note.source))throw Error('This note is invalid or too large for version history (2,000,000 characters and 10,000 logical lines per note).');
  plain(note);const saved=clone(note);
  // PDF bytes live in their own managed file, never inside a note checkpoint.
  for(const key of ['bytes','base64','pdfBytes','pdfBase64','pdfData'])delete saved[key];
  const localPreamble=localPreambleFor(note,settings);
  const effectivePreamble=resolvedPreamble===undefined?localPreamble:resolvedPreamble;
  if(typeof effectivePreamble!=='string')throw Error('The note preamble is invalid for version history.');
  if(effectivePreamble.length>MAX_SOURCE_CHARACTERS)throw Error('The note preamble is too large for version history.');
  const snapshot={schemaVersion:1,note:saved,effectivePreamble};
  if(Buffer.byteLength(JSON.stringify(snapshot))>MAX_SNAPSHOT_BYTES)throw Error('This note exceeds the 8 MB version-history checkpoint limit.');
  return snapshot;
}
function snapshotSignature(snapshot){if(!snapshot)return 'missing';const note={...snapshot.note};delete note.updatedAt;delete note.savedAt;return digest(stable({note,effectivePreamble:snapshot.effectivePreamble}));}
function noteHistorySignature(note,settings){return snapshotSignature(snapshotOf(note,settings));}
function sameContent(a,b,previousSettings,nextSettings){return !!a&&!!b&&a.title===b.title&&a.source===b.source&&localPreambleFor(a,previousSettings)===localPreambleFor(b,nextSettings)&&(a.kind||'note')===(b.kind||'note')&&stable(a.pdfAnnotation||null)===stable(b.pdfAnnotation||null);}
function substantialChange(before,after){before=String(before||'');after=String(after||'');if(before===after)return false;let start=0,end=0;while(start<before.length&&start<after.length&&before[start]===after[start])start++;while(end<before.length-start&&end<after.length-start&&before[before.length-end-1]===after[after.length-end-1])end++;const removed=before.length-start-end,added=after.length-start-end;return Math.max(removed,added)>=500||removed>=Math.max(40,before.length*.4)||(before.length>=10&&removed===before.length);}

function contained(root,relative,{parents=false,directory=false}={}){
  if(typeof root!=='string'||fs.realpathSync(root)!==root)throw Error('The vault folder changed. Open it again before accessing history.');
  if(typeof relative!=='string'||!relative||relative.includes('\\')||relative.split('/').some(p=>!p||p==='.'||p==='..'||/[\x00-\x1f:]/.test(p)))throw Error('Invalid history path.');
  const parts=relative.split('/');let full=root;
  for(let i=0;i<parts.length;i++){full=path.join(full,parts[i]);const dir=i<parts.length-1||directory;let stat;try{stat=fs.lstatSync(full);}catch(error){if(error.code!=='ENOENT')throw error;if(dir&&parents){fs.mkdirSync(full,{mode:0o700});stat=fs.lstatSync(full);}else if(i<parts.length-1)return path.join(root,...parts);}
    if(stat?.isSymbolicLink())throw Error('Version history does not follow links to other folders or files.');if(stat&&(dir?!stat.isDirectory():!stat.isFile()))throw Error('A file or folder blocks version history.');}
  return full;
}
function boundedRead(file,limit){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>limit)throw Error('A history file is unreadable or too large.');return fs.readFileSync(file);}
const RENAME_RETRY_DELAYS=[15,30,60,120];
function sleepSync(ms){try{Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);}catch{const stop=Date.now()+ms;while(Date.now()<stop){}}}
function renameWithRetrySync(temp,full){for(let attempt=0;;attempt++){try{fs.renameSync(temp,full);return;}catch(error){if(process.platform!=='win32'||(error?.code!=='EPERM'&&error?.code!=='EBUSY')||attempt>=RENAME_RETRY_DELAYS.length)throw error;sleepSync(RENAME_RETRY_DELAYS[attempt]);}}}
function fsyncSafeSync(fd){try{fs.fsyncSync(fd);}catch(error){if(!['EINVAL','EPERM','ENOTSUP'].includes(error?.code))throw error;}}
function unlinkWithRetrySync(file){for(let attempt=0;;attempt++){try{fs.unlinkSync(file);return;}catch(error){if(process.platform!=='win32'||(error?.code!=='EPERM'&&error?.code!=='EBUSY')||attempt>=RENAME_RETRY_DELAYS.length)throw error;sleepSync(RENAME_RETRY_DELAYS[attempt]);}}}
function atomic(root,relative,bytes){const full=contained(root,relative,{parents:true}),temp=path.join(path.dirname(full),'.tmp-'+randomUUID().slice(0,12));let fd;try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,bytes);fsyncSafeSync(fd);fs.closeSync(fd);fd=undefined;contained(root,relative,{parents:true});renameWithRetrySync(temp,full);}finally{if(fd!==undefined)try{fs.closeSync(fd);}catch{}try{unlinkWithRetrySync(temp);}catch{}}}
function validIndex(value,noteId){return value?.schemaVersion===1&&typeof value.noteId==='string'&&(!noteId||value.noteId===noteId)&&Array.isArray(value.versions)&&value.versions.length<=600&&value.versions.every(v=>v&&uuid.test(v.id)&&hex.test(v.fileHash)&&hex.test(v.signature)&&typeof v.title==='string'&&typeof v.name==='string'&&v.name.length<=120&&['automatic','checkpoint','recovery','deleted','external'].includes(v.reason)&&Number.isFinite(v.time)&&Number.isFinite(v.bytes)&&v.bytes>=0&&v.bytes<=MAX_SNAPSHOT_BYTES)&&new Set(value.versions.map(v=>v.id)).size===value.versions.length;}
function sliceUtf16Safe(value,max){
  const text=String(value??'');
  let cut=Math.min(text.length,Math.max(0,max));
  if(cut>0&&text.charCodeAt(cut-1)>=0xD800&&text.charCodeAt(cut-1)<=0xDBFF)cut--;
  return text.slice(0,cut);
}
function boundedHistoryName(value,max=120){
  const text=String(value||'').trim();
  if(text.length<=max)return text;
  return sliceUtf16Safe(text,max-1).trimEnd()+'…';
}

class NoteHistory{
  constructor({getVault,assertToken,getData,assertCurrent=()=>{},clock=Date.now}={}){if(!getVault||!assertToken||!getData)throw Error('Version history needs a vault adapter.');Object.assign(this,{getVault,assertToken,getData,assertCurrent,clock});this.editActivity=new Map();this.activityToken=null;}
  context(token,{current=false}={}){this.assertToken(token);if(current)this.assertCurrent();const info=this.getVault();contained(info.path,'.axiom/history',{directory:true});return info;}
  folder(noteId){if(typeof noteId!=='string'||!noteId||noteId.length>240)throw Error('Choose a note to view its history.');return '.axiom/history/'+digest(noteId);}
  index(root,noteId){const relative=this.folder(noteId)+'/index.json',primary=contained(root,relative),primaryHash=fs.existsSync(primary)?digest(boundedRead(primary,MAX_INDEX_BYTES)):null;let existed=false,problem='';for(const file of [relative,relative.replace(/\.json$/,'.backup.json')]){try{const bytes=boundedRead(contained(root,file),MAX_INDEX_BYTES),value=JSON.parse(bytes.toString('utf8'));existed=true;if(!validIndex(value,noteId))throw Error('Invalid history index.');return {value,bytes,primaryHash,recovered:file!==relative,warning:file!==relative?'The main history index was unreadable. The last complete backup is available.':''};}catch(error){if(error.code!=='ENOENT'){existed=true;problem=error.message;}}}if(existed)throw Error('This note’s version history needs recovery. Existing files were preserved. '+problem);return {value:{schemaVersion:1,noteId,versions:[],lastAutomaticAt:0},bytes:null,primaryHash,warning:''};}
  settings({vaultToken,settings,expectedSettingsSignature}={}){const {path:root}=this.context(vaultToken);let value=DEFAULT_HISTORY_SETTINGS;const relative='.axiom/history/settings.json';let warning='';try{value=normalizeHistorySettings(JSON.parse(boundedRead(contained(root,relative),16384).toString('utf8')));}catch(error){if(error.code!=='ENOENT')warning='History settings could not be read; safe defaults are in use.';}if(settings!==undefined){if(expectedSettingsSignature!==digest(stable(value)))throw Error('History settings changed. Refresh before saving them.');if(!settings||typeof settings!=='object'||Array.isArray(settings))throw Error('Choose valid history settings.');value=normalizeHistorySettings(settings);atomic(root,relative,JSON.stringify(value,null,2));warning='';}return {ok:true,settings:{...value},settingsSignature:digest(stable(value)),warning};}
  current(noteId){return (this.getData()?.notes||[]).find(note=>note.id===noteId);}
  checkSignature(noteId,expectedSignature){if(typeof expectedSignature!=='string'||!(hex.test(expectedSignature)||expectedSignature==='missing'))throw Error('Refresh version history before continuing.');const signature=noteHistorySignature(this.current(noteId),this.getData()?.settings);if(signature!==expectedSignature)throw Error('The note changed while history was open. Refresh before restoring or saving a checkpoint.');return signature;}
  list({vaultToken,noteId}={}){const info=this.context(vaultToken),root=info.path,index=this.index(root,noteId),note=this.current(noteId),settings=this.settings({vaultToken});return {ok:true,noteId,currentSignature:noteHistorySignature(note,this.getData()?.settings),current:note?snapshotOf(note,this.getData()?.settings):null,versions:[...index.value.versions].reverse().map(v=>({...v,date:new Date(v.time).toISOString()})),settings:settings.settings,settingsSignature:settings.settingsSignature,limits:{maxNamedPerNote:MAX_CHECKPOINTS,maxVaultMegabytes:MAX_HISTORY_BYTES/1024/1024,maxArchiveMegabytes:MAX_ARCHIVE_BYTES/1024/1024},warning:[info.historyWarning,index.warning,settings.warning].filter(Boolean).join(' ')};}
  catalog({vaultToken}={}){const {path:root}=this.context(vaultToken),relative='.axiom/history',folder=contained(root,relative,{directory:true});if(!fs.existsSync(folder))return {ok:true,notes:[],warnings:[]};const notes=[],warnings=[];const current=new Map((this.getData()?.notes||[]).map(n=>[n.id,n]));const entries=fs.readdirSync(folder,{withFileTypes:true});if(entries.length>20000)warnings.push('This history catalog exceeds 20,000 entries. Copy the vault folder to preserve the complete archive.');for(const entry of entries.slice(0,20000)){if(!hex.test(entry.name))continue;if(entry.isSymbolicLink()){warnings.push('A linked history folder was ignored.');continue;}if(!entry.isDirectory())continue;try{let value;for(const file of ['index.json','index.backup.json']){try{value=JSON.parse(boundedRead(contained(root,relative+'/'+entry.name+'/'+file),MAX_INDEX_BYTES));if(validIndex(value)&&digest(value.noteId)===entry.name)break;value=null;}catch{}}if(!value)throw Error('A saved history index could not be read.');const last=value.versions.at(-1);if(!last)continue;const note=current.get(value.noteId);notes.push({noteId:value.noteId,title:note?.title||last.title,kind:note?.kind||last.kind||'note',deleted:!note,versions:value.versions.length,lastTime:last.time});}catch(error){warnings.push(error.message);}}return {ok:true,notes:notes.sort((a,b)=>b.lastTime-a.lastTime),warnings};}
  read({vaultToken,noteId,versionId}={}){const {path:root}=this.context(vaultToken),index=this.index(root,noteId),entry=index.value.versions.find(v=>v.id===versionId);if(!entry)throw Error('This version is no longer retained. Refresh history.');const bytes=boundedRead(contained(root,this.folder(noteId)+'/'+entry.fileHash+'.json'),MAX_SNAPSHOT_BYTES);if(digest(bytes)!==entry.fileHash)throw Error('This checkpoint failed its integrity check. Its files were preserved; choose another version.');let snapshot;try{snapshot=JSON.parse(bytes.toString('utf8'));}catch{throw Error('This checkpoint cannot be read. Choose another version.');}if(snapshot?.schemaVersion!==1||snapshot.note?.id!==noteId||typeof snapshot.effectivePreamble!=='string'||snapshotSignature(snapshot)!==entry.signature)throw Error('This checkpoint does not match its history entry.');if(!snapshotOf(snapshot.note,{preamble:snapshot.effectivePreamble})||['bytes','base64','pdfBytes','pdfBase64','pdfData'].some(key=>Object.hasOwn(snapshot.note,key)))throw Error('PDF bytes cannot be stored inside a note-history checkpoint.');return {ok:true,entry:{...entry},snapshot,warning:index.warning};}
  prune(index,settings,time){const named=index.versions.filter(v=>v.reason==='checkpoint');if(named.length>MAX_CHECKPOINTS)throw Error('This note already has 100 named checkpoints. Remove an older checkpoint first.');const cutoff=time-settings.maxAgeDays*86400000;let automatic=index.versions.filter(v=>v.reason!=='checkpoint'),latest=automatic.at(-1);automatic=automatic.filter(v=>v.time>=cutoff||v===latest).slice(-settings.maxAutomatic);let kept=new Set([...named,...automatic].map(v=>v.id));let versions=index.versions.filter(v=>kept.has(v.id));const bytes=()=>[...new Map(versions.map(v=>[v.fileHash,v.bytes])).values()].reduce((a,b)=>a+b,0);while(bytes()>settings.maxMegabytes*1024*1024&&automatic.length>1){kept.delete(automatic.shift().id);versions=index.versions.filter(v=>kept.has(v.id));}if(bytes()>settings.maxMegabytes*1024*1024)throw Error('This note’s history storage limit is full. Remove a named checkpoint or increase its history storage limit.');return {...index,versions};}
  writeIndex(root,noteId,loaded,value){const folder=this.folder(noteId),primary=contained(root,folder+'/index.json'),currentHash=fs.existsSync(primary)?digest(boundedRead(primary,MAX_INDEX_BYTES)):null;if(currentHash!==loaded.primaryHash)throw Error('This note’s history changed in another application. Refresh before trying again.');if(loaded.bytes)atomic(root,folder+'/index.backup.json',loaded.bytes);atomic(root,folder+'/index.json',JSON.stringify(value,null,2));this.cleanup(root,noteId,value,loaded.value);}
  cleanup(root,noteId,...indices){const keep=new Set(indices.flatMap(i=>(i?.versions||[]).map(v=>v.fileHash+'.json'))),relative=this.folder(noteId),folder=contained(root,relative,{directory:true});for(const entry of fs.readdirSync(folder,{withFileTypes:true})){if(!entry.isFile()||!hex.test(entry.name.replace(/\.json$/,''))||keep.has(entry.name))continue;try{const full=contained(root,relative+'/'+entry.name);unlinkWithRetrySync(full);}catch{/* A refused cleanup never invalidates an already committed checkpoint. */}}}
  capture(note,settings,{vaultToken,reason='automatic',name='',force=false,policy:providedPolicy,resolvedPreamble,reserveCapacity}={}){
    const {path:root}=this.context(vaultToken);if(!note||note.kind==='pdf')return {ok:true,skipped:true};const policy=providedPolicy||this.settings({vaultToken}).settings;if(reason==='automatic'&&!policy.enabled)return {ok:true,skipped:true};const loaded=this.index(root,note.id),old=loaded.value,time=this.clock();
    // A throttled autosave needs neither a deep metadata copy nor a stable
    // serialization/hash of the entire note. Forced recovery is never skipped.
    if(reason==='automatic'&&!force&&old.versions.length&&time-old.lastAutomaticAt<policy.intervalMinutes*60000)return {ok:true,skipped:true};
    const snapshot=snapshotOf(note,settings,resolvedPreamble),signature=snapshotSignature(snapshot);
    if(!['checkpoint','recovery'].includes(reason)&&old.versions.at(-1)?.signature===signature)return {ok:true,skipped:true};
    if(!['automatic','checkpoint','recovery','deleted','external'].includes(reason))throw Error('Invalid history checkpoint type.');if(typeof name!=='string'||name.trim().length>120)throw Error('Use a checkpoint name of at most 120 characters.');name=name.trim();if(reason==='checkpoint'&&!name)throw Error('Give this checkpoint a name.');
    const bytes=Buffer.from(JSON.stringify(snapshot)),fileHash=digest(bytes),entry={id:randomUUID(),fileHash,signature,time,bytes:bytes.length,title:note.title,kind:note.kind||'note',reason,name};
    const proposed=this.prune({...old,versions:[...old.versions,entry],lastAutomaticAt:reason==='automatic'?time:old.lastAutomaticAt},policy,time),relative=this.folder(note.id)+'/'+fileHash+'.json',full=contained(root,relative,{parents:true});if(fs.existsSync(full)){if(digest(boundedRead(full,MAX_SNAPSHOT_BYTES))!==fileHash)throw Error('A history checkpoint failed its integrity check. Existing files were preserved.');}else{const additional=bytes.length+Buffer.byteLength(JSON.stringify(proposed,null,2))+(loaded.bytes?.length||0);if(reserveCapacity)reserveCapacity(root,additional);else this.checkCapacity(root,additional);atomic(root,relative,bytes);}
    this.context(vaultToken);this.writeIndex(root,note.id,loaded,proposed);return {ok:true,entry,warning:loaded.warning};
  }
  captureChanges({previous,next,vaultToken,reason='automatic'}={}){
    this.context(vaultToken);
    if(!previous?.notes||!next?.notes)throw Error('Version history needs the previous and next vault contents.');
    if(this.activityToken!==vaultToken){this.activityToken=vaultToken;this.editActivity.clear();}
    const inheritedChanged=(previous.settings?.preamble??'')!==(next.settings?.preamble??'');
    const after=new Map(next.notes.map(note=>[note.id,note])),changes=[];
    for(const note of previous.notes){
      if(note.kind==='pdf')continue;
      const successor=after.get(note.id);let contextChanged=false,resolvedPreamble;
      if(inheritedChanged&&successor){
        resolvedPreamble=localPreambleFor(note,previous.settings);
        contextChanged=resolvedPreamble!==localPreambleFor(successor,next.settings);
      }
      if(contextChanged||!sameContent(note,successor,previous.settings,next.settings))changes.push({note,successor,contextChanged,resolvedPreamble});
    }
    if(!changes.length)return {ok:true,captured:0};
    const policy=this.settings({vaultToken}).settings;let captured=0,capacityRoot,capacityUsed,capacityFiles;
    // A shared-definition edit can checkpoint thousands of notes. Scan the
    // history quota once for this synchronous batch, then conservatively debit
    // each snapshot plus both index copies. The ledger never survives a save;
    // individual path, checksum and concurrent-index guards remain in capture.
    const reserveCapacity=(root,additional)=>{
      if(capacityUsed===undefined){capacityRoot=root;const measured=this.checkCapacity(root,0,{details:true});capacityUsed=measured.bytes;capacityFiles=measured.files;}
      if(root!==capacityRoot)throw Error('The vault changed while saving version history.');
      if(capacityUsed+additional>MAX_HISTORY_BYTES)throw Error('This vault reached its 512 MiB history limit. Remove older saved versions before creating more checkpoints.');
      if(capacityFiles+4>250000)throw Error('Version history has too many files. Remove older checkpoints before adding another.');
      capacityUsed+=additional;capacityFiles+=4;
    };
    for(const {note,successor,resolvedPreamble} of changes){
      if(!policy.enabled&&successor&&reason==='automatic')continue;
      const lastActivity=this.editActivity.get(note.id),newRun=lastActivity===undefined||this.clock()-lastActivity>=90000;
      this.editActivity.set(note.id,this.clock());const kind=!successor?'deleted':reason;
      const out=this.capture(note,previous.settings,{vaultToken,reason:kind,policy,resolvedPreamble,reserveCapacity,force:kind!=='automatic'||newRun||substantialChange(note.source,successor?.source),name:kind==='deleted'?'Before note deletion':kind==='external'?'Before external change':''});
      if(!out.skipped)captured++;
    }
    return {ok:true,captured};
  }
  checkpoint({vaultToken,noteId,name,expectedSignature}={}){this.context(vaultToken,{current:true});this.checkSignature(noteId,expectedSignature);const note=this.current(noteId);if(!note||note.kind==='pdf')throw Error('Choose an existing text note for a checkpoint.');return this.capture(note,this.getData()?.settings,{vaultToken,reason:'checkpoint',name,force:true});}
  remove({vaultToken,noteId,versionId,expectedSignature}={}){const {path:root}=this.context(vaultToken,{current:true});this.checkSignature(noteId,expectedSignature);const loaded=this.index(root,noteId);if(!loaded.value.versions.some(v=>v.id===versionId))throw Error('This checkpoint is no longer retained.');const value={...loaded.value,versions:loaded.value.versions.filter(v=>v.id!==versionId)};this.writeIndex(root,noteId,loaded,value);atomic(root,this.folder(noteId)+'/index.backup.json',JSON.stringify(value,null,2));this.cleanup(root,noteId,value);return {ok:true};}
  prepareRestore({vaultToken,noteId,versionId,expectedSignature,asNew=false,asOrdinary=false}={}){
    this.context(vaultToken,{current:true});this.checkSignature(noteId,expectedSignature);const {snapshot,entry}=this.read({vaultToken,noteId,versionId}),current=this.current(noteId),candidate=clone(snapshot.note);
    if(candidate.kind==='render')delete candidate.preamble;else candidate.preamble=snapshot.effectivePreamble;
    candidate.updatedAt=new Date(this.clock()).toISOString();
    delete candidate.sharedLatexMode;
    // An annotation cannot quietly change its original PDF or selection when
    // restoring text. A recovered copy retains the recorded mandatory link.
    if(current?.kind==='annotation'&&!asNew){if(candidate.kind!=='annotation'||stable(current.pdfAnnotation)!==stable(candidate.pdfAnnotation))throw Error('This checkpoint belongs to a different PDF annotation. Restore it as a separate note after checking its PDF link.');candidate.pdfAnnotation=clone(current.pdfAnnotation);}
    if(asNew){candidate.id=randomUUID();candidate.title=sliceUtf16Safe(candidate.title,1978)+' (recovered)';candidate.createdAt=candidate.updatedAt;}
    if(asOrdinary){if(!asNew||candidate.kind!=='annotation')throw Error('Only a recovered annotation copy can become an ordinary note.');candidate.annotationRecovery={sourceNoteId:noteId,pdfAnnotation:clone(candidate.pdfAnnotation),recoveredAt:candidate.updatedAt};delete candidate.pdfAnnotation;delete candidate.kind;}
    snapshotOf(candidate,{preamble:snapshot.effectivePreamble});
    if(current&&!asNew)this.capture(current,this.getData()?.settings,{vaultToken,reason:'recovery',name:boundedHistoryName('Before restoring '+(entry.name||new Date(entry.time).toLocaleDateString('en-US'))),force:true});
    this.context(vaultToken,{current:true});this.checkSignature(noteId,expectedSignature);
    return {ok:true,note:candidate,noteId,expectedSignature,versionId,asNew:!!asNew,asOrdinary:!!asOrdinary,previousExists:!!current,warning:'Restore the candidate through the normal vault save transaction. No source was changed by this operation.'};
  }
  /** Exact managed-file list for the vault-deletion recovery plan. */
  managedFiles({vaultToken}={}){const {path:root}=this.context(vaultToken),relative='.axiom/history',folder=contained(root,relative,{directory:true});if(!fs.existsSync(folder))return [];const result=[];for(const entry of fs.readdirSync(folder,{withFileTypes:true})){if(entry.name==='settings.json'&&entry.isFile()){result.push(relative+'/'+entry.name);continue;}if(!hex.test(entry.name)||!entry.isDirectory()||entry.isSymbolicLink())continue;for(const file of fs.readdirSync(contained(root,relative+'/'+entry.name,{directory:true}),{withFileTypes:true})){if(file.isFile()&&(file.name==='index.json'||file.name==='index.backup.json'||/^[a-f0-9]{64}\.json$/.test(file.name)))result.push(relative+'/'+entry.name+'/'+file.name);}}return result;}
  checkCapacity(root,additional=0,{details=false}={}){const folder=contained(root,'.axiom/history',{directory:true});if(!fs.existsSync(folder))return details?{bytes:additional,files:0}:additional;let total=additional,count=0;for(const entry of fs.readdirSync(folder,{withFileTypes:true})){if(++count>250000)throw Error('Version history has too many files. Remove older checkpoints before adding another.');if(entry.isSymbolicLink())throw Error('A linked file blocks safe history storage.');const relative='.axiom/history/'+entry.name;if(entry.isDirectory()&&hex.test(entry.name)){for(const file of fs.readdirSync(contained(root,relative,{directory:true}),{withFileTypes:true})){if(++count>250000)throw Error('Version history has too many files.');if(file.isSymbolicLink())throw Error('A linked file blocks safe history storage.');if(file.isFile())total+=fs.lstatSync(contained(root,relative+'/'+file.name)).size;}}else if(entry.isFile())total+=fs.lstatSync(contained(root,relative)).size;if(total>MAX_HISTORY_BYTES)throw Error('This vault reached its 512 MiB history limit. Remove older saved versions before creating more checkpoints.');}return details?{bytes:total,files:count}:total;}
  ownedPaths(vaultToken){const {path:root}=this.context(vaultToken);return this.managedFiles({vaultToken}).map(relative=>{const bytes=boundedRead(contained(root,relative),MAX_SNAPSHOT_BYTES);return {path:relative,hash:digest(bytes),bytes:bytes.length,kind:'history'};});}
  backup({vaultToken}={}){this.context(vaultToken);const catalog=this.catalog({vaultToken});if(catalog.warnings.length)throw Error('Some version history could not be read. Repair it before creating a complete history backup.');const archive={schemaVersion:1,settings:this.settings({vaultToken}).settings,notes:[],snapshots:{}};let bytes=0;for(const note of catalog.notes){const list=this.list({vaultToken,noteId:note.noteId});const versions=[];for(const entry of [...list.versions].reverse()){const read=this.read({vaultToken,noteId:note.noteId,versionId:entry.id});if(!archive.snapshots[entry.fileHash]){archive.snapshots[entry.fileHash]=read.snapshot;bytes+=Buffer.byteLength(JSON.stringify(read.snapshot));if(bytes>MAX_ARCHIVE_BYTES)throw Error('History exceeds the 128 MiB portable-backup limit. Copy the vault folder with its .axiom folder to preserve all history.');}versions.push({...read.entry});}archive.notes.push({noteId:note.noteId,versions});}if(Buffer.byteLength(JSON.stringify(archive))>MAX_ARCHIVE_BYTES)throw Error('History exceeds the 128 MiB portable-backup limit. Copy the vault folder with its .axiom folder to preserve all history.');return {ok:true,archive};}
  importBackup({vaultToken,archive,noteIdMap={},pathMap={},titleRenames=[],validateOnly=false}={}){
    const {path:root}=this.context(vaultToken,{current:true});if(!archive||archive.schemaVersion!==1||!Array.isArray(archive.notes)||archive.notes.length>20000||!archive.snapshots||typeof archive.snapshots!=='object'||Array.isArray(archive.snapshots)||Buffer.byteLength(JSON.stringify(archive))>MAX_ARCHIVE_BYTES)throw Error('This version-history backup is invalid or exceeds 128 MiB.');plain(archive);plain(noteIdMap);plain(pathMap);if(!Array.isArray(titleRenames)||titleRenames.length>4000||titleRenames.some(pair=>!Array.isArray(pair)||pair.length!==2||pair.some(title=>typeof title!=='string'||title.length>2000)))throw Error('Invalid imported note-title mapping.');
    for(const [k,v]of Object.entries(noteIdMap)){if(typeof k!=='string'||!k||typeof v!=='string'||!v||v.length>240)throw Error('Invalid history note-ID mapping.');}
    const replacements=new Map();
    for(const [before,after]of Object.entries(pathMap)){
      if(typeof before!=='string'||typeof after!=='string'||!before.startsWith('attachments/')||!after.startsWith('attachments/'))throw Error('Invalid history attachment mapping.');
      if(before!==after){
        replacements.set(before,after);
        const oldBase=before.slice('attachments/'.length),newBase=after.slice('attachments/'.length);
        if(oldBase&&newBase&&oldBase!==newBase)replacements.set('figures/'+oldBase,'figures/'+newBase);
      }
    }
    const escapeRegex=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const pathPattern=replacements.size?new RegExp([...replacements.keys()].sort((a,b)=>b.length-a.length).map(escapeRegex).join('|'),'g'):null;
    const mapText=text=>pathPattern?text.replace(pathPattern,match=>replacements.get(match)):text;
    const remap=(value,key='')=>{if(typeof value==='string'){if(['noteId','documentId'].includes(key)&&Object.hasOwn(noteIdMap,value))return noteIdMap[value];return mapText(value);}if(Array.isArray(value))return value.map(v=>remap(v));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remap(v,k)]));return value;};
    const plans=[],seen=new Set(),mappedIds=new Set();let additional=0;
    const transformSnapshot=(original,mapped)=>{
      if(!Object.keys(pathMap).length&&!titleRenames.length)return mapped;
      const {renameWikiLinksBatch}=require('../app/src/main/assets/core.mjs'),{remapCalloutAttachments,rewriteCalloutLinks}=require('../app/src/main/assets/callout-transforms.mjs'),{restoreBackupResearch}=require('../app/src/main/assets/research-backup.mjs');
      const attachmentMap=new Map(Object.entries(pathMap)),safe=rewriteCalloutLinks(remapCalloutAttachments(original.note,attachmentMap),text=>renameWikiLinksBatch(text,titleRenames));
      mapped.note.source=safe.source;if(original.note.callouts!==undefined)mapped.note.callouts=safe.callouts;if(original.note.frameCallouts!==undefined)mapped.note.frameCallouts=safe.frameCallouts;
      const key=String(original.note.title).trim().normalize('NFC').toLowerCase(),renamed=titleRenames.find(([old])=>old.trim().normalize('NFC').toLowerCase()===key);if(renamed)mapped.note.title=renamed[1];
      const ids=new Map(Object.entries(noteIdMap));ids.set(original.note.id,mapped.note.id);
      restoreBackupResearch({originalNotes:[original.note],notes:[mapped.note],noteIdMap:ids,importedIds:new Set([mapped.note.id]),attachmentMap,renames:titleRenames});
      return clone(mapped);
    };
    for(const record of archive.notes){if(typeof record?.noteId!=='string'||seen.has(record.noteId)||!Array.isArray(record.versions)||record.versions.length>600)throw Error('Invalid note history in the backup.');seen.add(record.noteId);const noteId=Object.hasOwn(noteIdMap,record.noteId)?noteIdMap[record.noteId]:record.noteId;if(mappedIds.has(noteId))throw Error('Two archived histories cannot be imported onto the same note.');mappedIds.add(noteId);const loaded=this.index(root,noteId),entries=[...loaded.value.versions],files=new Map();for(const entry of record.versions){if(!validIndex({schemaVersion:1,noteId:record.noteId,versions:[entry]}))throw Error('Invalid checkpoint metadata in the history backup.');const source=Object.hasOwn(archive.snapshots,entry.fileHash)?archive.snapshots[entry.fileHash]:null;if(!source||source.note?.kind==='pdf'||['bytes','base64','pdfBytes','pdfBase64','pdfData'].some(key=>Object.hasOwn(source.note||{},key))||source.note?.id!==record.noteId||digest(Buffer.from(JSON.stringify(source)))!==entry.fileHash||snapshotSignature(source)!==entry.signature)throw Error('A checkpoint failed its backup integrity check.');let snapshot=remap(clone(source));snapshot.note.id=noteId;snapshot=transformSnapshot(source,snapshot);snapshotOf(snapshot.note,{preamble:snapshot.effectivePreamble});const bytes=Buffer.from(JSON.stringify(snapshot)),fileHash=digest(bytes),signature=snapshotSignature(snapshot);if(entries.some(v=>v.signature===signature&&v.reason===entry.reason&&v.name===entry.name&&v.time===entry.time))continue;entries.push({...entry,id:randomUUID(),title:snapshot.note.title,fileHash,signature,bytes:bytes.length});files.set(fileHash,bytes);additional+=bytes.length;}
      entries.sort((a,b)=>a.time-b.time);if(entries.length>600||entries.filter(v=>v.reason==='checkpoint').length>MAX_CHECKPOINTS)throw Error('This imported history exceeds the checkpoint limit. Recover it into a separate note.');const value={...loaded.value,versions:entries,lastAutomaticAt:Math.max(loaded.value.lastAutomaticAt||0,...entries.filter(v=>v.reason==='automatic').map(v=>v.time))};plans.push({noteId,loaded,value,files});}
    this.checkCapacity(root,additional);this.context(vaultToken,{current:true});for(const plan of plans)for(const [hash]of plan.files){const full=contained(root,this.folder(plan.noteId)+'/'+hash+'.json');if(fs.existsSync(full)&&digest(boundedRead(full,MAX_SNAPSHOT_BYTES))!==hash)throw Error('An existing history checkpoint is corrupt. Nothing was overwritten.');}if(validateOnly)return {ok:true,notes:plans.length,validated:true};for(const plan of plans){for(const [hash,bytes]of plan.files){const relative=this.folder(plan.noteId)+'/'+hash+'.json',full=contained(root,relative,{parents:true});if(fs.existsSync(full)){if(digest(boundedRead(full,MAX_SNAPSHOT_BYTES))!==hash)throw Error('An existing history checkpoint is corrupt. Nothing was overwritten.');}else atomic(root,relative,bytes);}this.writeIndex(root,plan.noteId,plan.loaded,plan.value);}return {ok:true,notes:plans.length};
  }
}
module.exports={NoteHistory,DEFAULT_HISTORY_SETTINGS,normalizeHistorySettings,noteHistorySignature,snapshotOf,snapshotSignature,substantialChange,MAX_SNAPSHOT_BYTES,MAX_HISTORY_BYTES};
