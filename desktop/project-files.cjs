'use strict';

// Vault-local TeX support files. Paths never come from a renderer directory or
// an imported archive; every operation stays in the active vault's fixed folder.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {containedPath, atomicWrite, fsyncSafeSync, unlinkWithRetrySync} = require('./vault-store.cjs');
const PROJECT_LIMITS = Object.freeze({count:100,fileBytes:2*1024*1024,totalBytes:8*1024*1024});
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const validProjectName = name => typeof name === 'string' && name.length <= 100 && /^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:sty|cls|bib|bst)$/.test(name) && !name.includes('..') && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(name);

function textBytes(source) {
  if(typeof source!=='string'||source.includes('\0'))throw Error('Use a UTF-8 text file without null characters.');
  const bytes=Buffer.from(source,'utf8');
  if(bytes.length>PROJECT_LIMITS.fileBytes)throw Error('Each project file must be no larger than 2 MiB.');
  return bytes;
}
function readText(file,cache=null) {
  const stat=fs.lstatSync(file,{bigint:true});
  if(stat.isSymbolicLink()||!stat.isFile()||stat.size>BigInt(PROJECT_LIMITS.fileBytes))throw Error('A project file is not a regular file, or is larger than 2 MiB.');
  if(cache){
    const hit=cache.get(file);
    if(hit&&hit.mtimeNs===stat.mtimeNs&&hit.ctimeNs===stat.ctimeNs&&hit.size===stat.size&&hit.dev===stat.dev&&hit.ino===stat.ino)return hit.value;
  }
  const bytes=fs.readFileSync(file);
  if(bytes.length>PROJECT_LIMITS.fileBytes)throw Error('Each project file must be no larger than 2 MiB.');
  const after=fs.lstatSync(file,{bigint:true});
  if(after.isSymbolicLink()||!after.isFile()||after.mtimeNs!==stat.mtimeNs||after.ctimeNs!==stat.ctimeNs||after.size!==stat.size||after.dev!==stat.dev||after.ino!==stat.ino)throw Error('A project file changed while it was being read. Refresh before continuing.');
  let source;try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Error('Project files must use UTF-8 text encoding.');}
  textBytes(source);
  const value={bytes,source,hash:digest(bytes)};
  if(cache){
    if(!cache.has(file)&&cache.size>=256)cache.delete(cache.keys().next().value);
    cache.set(file,{mtimeNs:stat.mtimeNs,ctimeNs:stat.ctimeNs,size:stat.size,dev:stat.dev,ino:stat.ino,value});
  }
  return value;
}

class ProjectFileStore {
  constructor({vaultStore,assetsPath}) {
    this.vaultStore=vaultStore;this.reserved=new Set(['main.tex','main.aux','main.bib','main.bst']);
    this._readCache=new Map();
    const add=name=>this.reserved.add(path.posix.basename(name).toLowerCase());
    // The compiler resolves immutable bundled files first. Reject collisions
    // here as well so saving a file never misleadingly appears to override one.
    for(const name of Object.keys(JSON.parse(fs.readFileSync(path.join(assetsPath,'tex','tex-index.json'),'utf8'))))add(name);
    for(const relative of ['beamer/manifest.json','fonts/tex-resources.json']){
      const value=JSON.parse(fs.readFileSync(path.join(assetsPath,relative),'utf8'));
      const collect=item=>{if(Array.isArray(item)){for(const child of item)collect(child);}else if(item&&typeof item==='object'){if(typeof item.path==='string')add(item.path);for(const [key,child] of Object.entries(item))if(key!=='path')collect(child);}};
      collect(value);
    }
  }
  assert(vaultToken) {this.vaultStore.assertToken(vaultToken);if(this.vaultStore.recoveryRequired)throw Error('Recover this vault before changing project files.');return this.vaultStore.info().path;}
  track(root,names) {
    const relative='.axiom/project-file-index.json',file=containedPath(root,relative);let index={};
    if(fs.existsSync(file)){
      const stat=fs.lstatSync(file);if(stat.size>1024*1024)throw Error('The project-file ownership index is too large.');
      index=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!index||typeof index!=='object'||Array.isArray(index)||Object.keys(index).some(name=>!validProjectName(name)))throw Error('The project-file ownership index needs recovery.');
    }
    for(const name of names)index[name]=true;
    if(Object.keys(index).length>5000)throw Error('This vault has too many project-file recovery copies. Move older copies to another folder before adding more.');
    atomicWrite(root,relative,JSON.stringify(index,null,2));
  }
  validateName(name) {
    if(!validProjectName(name))throw Error('Use a filename such as mystyle.sty, myclass.cls, references.bib, or mystyle.bst. Only letters, numbers, dots, hyphens, and underscores are allowed.');
    if(this.reserved.has(name.toLowerCase()))throw Error('“'+name+'” is a protected bundled LaTeX file. Choose a different filename.');
    return name;
  }
  snapshot(vaultToken) {
    const root=this.assert(vaultToken),folder=containedPath(root,'project-files',{directory:true});
    const files=[];let totalBytes=0;
    if(fs.existsSync(folder))for(const item of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      if(!validProjectName(item.name))continue;
      this.validateName(item.name);
      const value=readText(containedPath(root,'project-files/'+item.name),this._readCache);
      const entry={name:item.name,source:value.source,hash:value.hash,bytes:value.bytes.length};
      Object.defineProperty(entry,'_rawBytes',{value:value.bytes,enumerable:false});
      files.push(entry);totalBytes+=value.bytes.length;
      if(files.length>PROJECT_LIMITS.count||totalBytes>PROJECT_LIMITS.totalBytes)throw Error('A vault supports up to 100 project files totalling 8 MiB.');
    }
    const keys=new Set();for(const file of files){const key=file.name.toLowerCase();if(keys.has(key))throw Error('Two project filenames differ only by letter case. Rename one before compiling on Windows.');keys.add(key);}
    return {ok:true,files,totalBytes,revision:digest(JSON.stringify(files.map(file=>[file.name,file.hash]))),folder:'project-files'};
  }
  list({vaultToken}) {const snapshot=this.snapshot(vaultToken);return {...snapshot,files:snapshot.files.map(({source,_rawBytes,...meta})=>meta)};}
  read({vaultToken,name}) {
    this.validateName(name);const snapshot=this.snapshot(vaultToken),file=snapshot.files.find(file=>file.name===name);
    if(!file)throw Error('This project file no longer exists. Refresh the list.');
    const {_rawBytes,...clean}=file;
    return {ok:true,file:clean,revision:snapshot.revision};
  }
  write({vaultToken,name,source,expectedHash=null}) {
    this.validateName(name);const bytes=textBytes(source),snapshot=this.snapshot(vaultToken),prior=snapshot.files.find(file=>file.name.toLowerCase()===name.toLowerCase());
    if(prior&&prior.name!==name)throw Error('A project file with this name already exists using different letter case.');
    if((prior?.hash||null)!==expectedHash)throw Error('This file changed outside this editor. Reload it before saving; your unsaved text is kept.');
    if(!prior&&snapshot.files.length>=PROJECT_LIMITS.count)throw Error('A vault supports up to 100 project files.');
    if(snapshot.totalBytes-(prior?.bytes||0)+bytes.length>PROJECT_LIMITS.totalBytes)throw Error('Project files in one vault must total no more than 8 MiB.');
    const root=this.assert(vaultToken);
    this.track(root,[name]);
    if(prior)atomicWrite(root,'.axiom/project-file-backups/'+name,prior.source);
    atomicWrite(root,'project-files/'+name,bytes);
    return {ok:true,file:{name,source,bytes:bytes.length,hash:digest(bytes)},revision:this.snapshot(vaultToken).revision};
  }
  remove({vaultToken,name,expectedHash}) {
    const value=this.read({vaultToken,name});if(value.file.hash!==expectedHash)throw Error('This project file changed. Reload it before deleting.');
    const root=this.assert(vaultToken);this.track(root,[name]);atomicWrite(root,'.axiom/project-file-backups/'+name,value.file.source);
    unlinkWithRetrySync(containedPath(root,'project-files/'+name));return {ok:true,revision:this.snapshot(vaultToken).revision};
  }
  // Used by both native import and portable-vault backup restoration. Existing
  // different files are never silently replaced or renamed (which breaks TeX).
  restore({vaultToken,files}) {
    if(!Array.isArray(files)||files.length>PROJECT_LIMITS.count)throw Error('A backup may contain at most 100 project files.');
    const snapshot=this.snapshot(vaultToken),existing=new Map(snapshot.files.map(file=>[file.name.toLowerCase(),file])),seen=new Set(),add=[];let total=snapshot.totalBytes;
    for(const file of files){
      if(!file||typeof file!=='object')throw Error('The project-file backup is invalid.');
      this.validateName(file.name);const key=file.name.toLowerCase();if(seen.has(key))throw Error('The project-file backup contains duplicate filenames.');seen.add(key);
      const bytes=textBytes(file.source),hash=digest(bytes),prior=existing.get(key);
      if(prior){if(prior.name!==file.name||prior.hash!==hash)throw Error('A different “'+file.name+'” already exists in this vault. Import into another vault or rename the existing file first.');continue;}
      total+=bytes.length;add.push({name:file.name,bytes});
    }
    if(existing.size+add.length>PROJECT_LIMITS.count||total>PROJECT_LIMITS.totalBytes)throw Error('The import exceeds the vault limit of 100 project files or 8 MiB.');
    const root=this.assert(vaultToken),created=[];if(add.length)this.track(root,add.map(file=>file.name));
    try{for(const file of add){const target=containedPath(root,'project-files/'+file.name,{createParents:true}),fd=fs.openSync(target,'wx',0o600);try{fs.writeFileSync(fd,file.bytes);fsyncSafeSync(fd);}finally{fs.closeSync(fd);}created.push(file);}}
    catch(error){for(const file of created)try{const target=containedPath(root,'project-files/'+file.name);if(digest(fs.readFileSync(target))===digest(file.bytes))unlinkWithRetrySync(target);}catch{}throw error;}
    return {...this.list({vaultToken}),imported:add.length};
  }
  resources({vaultToken,binary=false}) {
    const snapshot=this.snapshot(vaultToken);
    return {ok:true,revision:snapshot.revision,texResources:snapshot.files.map(file=>{
      const raw=file._rawBytes||Buffer.from(file.source,'utf8');
      return binary
        ? {path:'texmf/axiom-vault/'+file.name,bytes:Buffer.from(raw),sha256:file.hash}
        : {path:'texmf/axiom-vault/'+file.name,base64:raw.toString('base64'),sha256:file.hash};
    })};
  }
  exportPlan(destination,vaultToken) {
    const snapshot=this.snapshot(vaultToken),root=fs.realpathSync(path.dirname(destination)),destLower=path.basename(destination).toLowerCase(),copies=[];
    for(const file of snapshot.files){
      if(file.name.toLowerCase()===destLower)throw Error('Export cancelled: the chosen filename collides with vault project file '+file.name+'. Choose a different filename.');
      const full=containedPath(root,file.name),bytes=Buffer.from(file.source,'utf8');
      if(fs.existsSync(full)){if(readText(full).hash!==digest(bytes))throw Error('Export cancelled: a different '+file.name+' already exists beside the chosen .tex. Choose a new folder.');}
      else copies.push({name:file.name,bytes,hash:digest(bytes)});
    }
    return {root,copies,count:snapshot.files.length};
  }
  copyForExport(plan,vaultToken,createdOut=null) {
    this.assert(vaultToken);
    const created=[];
    try{
      for(const file of plan.copies){
        const full=containedPath(plan.root,file.name),fd=fs.openSync(full,'wx',0o600);
        try{fs.writeFileSync(fd,file.bytes);fsyncSafeSync(fd);}finally{fs.closeSync(fd);}
        const record={name:file.name,hash:file.hash||digest(file.bytes)};
        created.push(record);
        if(Array.isArray(createdOut))createdOut.push(record);
      }
    }catch(error){
      this.rollbackExport(plan,created);
      throw error;
    }
    return plan.count;
  }
  rollbackExport(plan,createdFiles=[]) {
    if(!plan?.root||!Array.isArray(createdFiles))return;
    for(const entry of createdFiles){
      try{
        const full=containedPath(plan.root,entry.name);
        if(fs.existsSync(full)&&digest(fs.readFileSync(full))===entry.hash)unlinkWithRetrySync(full);
      }catch{}
    }
  }
}
module.exports={ProjectFileStore,PROJECT_LIMITS,validProjectName,textBytes,readText};
