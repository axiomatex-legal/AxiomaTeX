import {uid,now,MAX_NOTES,MAX_VAULT,toBase64,attachmentPaths} from './vault-store.mjs';
import {sourceLimitError} from './document-limits.mjs';
import {extractDocumentBody,hasDocumentClass,renameWikiLinks} from './core.mjs';
import {rewriteCalloutLinks} from './callout-transforms.mjs';
import {RENDER_TEMPLATE} from './render-document.mjs';
import {listVaultProjectFiles,saveVaultProjectFile,deleteVaultProjectFile,styleFileTemplate,includeStyleFileInNote,projectFileUsage,validProjectFileName,normalizeStyleFileName,MAX_PROJECT_FILE_BYTES} from './project-files.mjs';
import {deleteNoteTransaction,undoNoteDeletion} from './workspace-model.mjs';

const realStore=store=>store.realStore||store;
const naturalCompare=(a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:'base'});
const FORBIDDEN_KEYS=new Set(['__proto__','constructor','prototype']);
const VALID_PROJECT_ID_RE=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const MAX_RENDER_PROJECT_FILES=100;
const MAX_RENDER_PROJECT_FILES_BYTES=8*1024*1024;
const RESERVED_PROJECT_FILENAMES=new Set(['main.tex','main.aux','main.bib','main.bst']);
const MANAGED_PDF_PATH_RE=/^attachments\/embed-([A-Za-z0-9_-]{1,100})\.pdf$/;
const VALID_RASTER_PATH_RE=/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i;
const RENDER_TEXT_EXT_RE=/\.(?:tex|ltx|def|cfg|clo|fd|csv|dat|tsv|txt|tikz|pgf)$/i;
const PROJECT_FILE_EXT=new Set(['sty','cls','bib','bst']);
const DIRECT_IMAGE_EXT=new Set(['png','jpg','jpeg','pdf']);
const TRANSCODABLE_IMAGE_EXT=new Set(['webp','bmp','gif','svg','avif']);
const ALLOWED_TEXT_UPLOAD_EXT=new Set(['tex','ltx','def','cfg','clo','fd','csv','dat','tsv','txt','tikz','pgf','md']);
const stripTexComments=src=>String(src??'').replace(/((?:^|[^\\])(?:\\\\)*)%[^\r\n]*/g,'$1');

function projectContentHash(text){
  const s=String(text??'');let a=2166136261,b=0x9e3779b9;
  for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519);}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')+'_'+s.length;
}

export function getNoteRenderProjectId(note){
  const raw=typeof note?.renderProjectId==='string'?note.renderProjectId.trim():'';
  return raw&&VALID_PROJECT_ID_RE.test(raw)&&!FORBIDDEN_KEYS.has(raw)?raw:'';
}

export function normalizeRenderFileName(raw){
  if(typeof raw!=='string')return '';
  const cleaned=raw.normalize('NFC').trim();
  if(!cleaned||cleaned.length>120||/[\[\]\r\n|\\/:]/.test(cleaned))return '';
  return cleaned;
}

export function renderNoteDisplayName(note){
  const custom=normalizeRenderFileName(note?.renderFileName);
  return formatTexDisplayName(custom||note?.title);
}

function validTrackedAttachmentPath(p){
  return typeof p==='string'&&(VALID_RASTER_PATH_RE.test(p)||MANAGED_PDF_PATH_RE.test(p));
}

export function isValidTreeItemKey(key){
  if(typeof key!=='string'||!key||key.length>160||FORBIDDEN_KEYS.has(key))return false;
  if(key.startsWith('note:')){
    const id=key.slice(5);
    return Boolean(id)&&id.length<=155&&!FORBIDDEN_KEYS.has(id)&&!/[\r\n\0\t]/.test(id);
  }
  if(key.startsWith('project:'))return validProjectFileName(key.slice(8));
  if(key.startsWith('attachment:'))return validTrackedAttachmentPath(key.slice(11));
  return false;
}

let activeInternalTreeDrag=null;

export function normalizeRenderProjectRecord(raw,id){
  const safeId=typeof id==='string'&&VALID_PROJECT_ID_RE.test(id.trim())&&!FORBIDDEN_KEYS.has(id.trim())?id.trim():'';
  if(!safeId)return null;
  const obj=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const name=String(obj.name||'Untitled document').normalize('NFC').trim().slice(0,120)||'Untitled document';
  const createdAt=typeof obj.createdAt==='string'?obj.createdAt:'';
  const mainNoteId=typeof obj.mainNoteId==='string'?obj.mainNoteId:'';
  const rawTree=normalizeRenderFileTreeState(obj.fileTree);
  const fileTree={
    folders:rawTree.folders,
    fileFolders:rawTree.fileFolders,
    attachmentDisplayNames:rawTree.attachmentDisplayNames,
    collapsedFolders:rawTree.collapsedFolders,
  };
  const attSet=new Set();
  if(Array.isArray(obj.attachments)){
    for(const p of obj.attachments)if(validTrackedAttachmentPath(p))attSet.add(p);
  }
  for(const k of Object.keys(fileTree.fileFolders)){
    if(k.startsWith('attachment:')){
      const rel=k.slice(11);
      if(validTrackedAttachmentPath(rel))attSet.add(rel);
    }
  }
  const projectFiles=[],seenPf=new Set();
  let pfBytes=0;
  if(Array.isArray(obj.projectFiles)){
    for(const item of obj.projectFiles){
      if(projectFiles.length>=MAX_RENDER_PROJECT_FILES)break;
      if(!item||typeof item!=='object'||!validProjectFileName(item.name)||typeof item.source!=='string'||item.source.includes('\0'))continue;
      const lower=item.name.toLowerCase();
      if(seenPf.has(lower)||RESERVED_PROJECT_FILENAMES.has(lower))continue;
      const byteLen=new TextEncoder().encode(item.source).byteLength;
      if(byteLen>MAX_PROJECT_FILE_BYTES||pfBytes+byteLen>MAX_RENDER_PROJECT_FILES_BYTES)continue;
      seenPf.add(lower);
      pfBytes+=byteLen;
      projectFiles.push({name:item.name,source:item.source,hash:typeof item.hash==='string'&&item.hash?item.hash:projectContentHash(item.source)});
    }
  }
  return {id:safeId,name,createdAt,mainNoteId,fileTree,attachments:[...attSet],projectFiles};
}

export function normalizeRenderProjects(raw){
  const out={};
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return out;
  for(const [key,val] of Object.entries(raw)){
    if(FORBIDDEN_KEYS.has(key))continue;
    const rec=normalizeRenderProjectRecord(val,key);
    if(rec)out[rec.id]=rec;
  }
  return out;
}

export function getRenderProject(store,projectId){
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(!pid||!VALID_PROJECT_ID_RE.test(pid)||FORBIDDEN_KEYS.has(pid))return null;
  const raw=realStore(store)?.current?.settings?.renderProjects?.[pid];
  return raw?normalizeRenderProjectRecord(raw,pid):null;
}

function ensureRenderProject(store,projectId,fallbackName='Untitled document'){
  const real=realStore(store);if(!real?.current)return null;
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(!pid||!VALID_PROJECT_ID_RE.test(pid)||FORBIDDEN_KEYS.has(pid))return null;
  real.current.settings=real.current.settings||{};
  const projects=normalizeRenderProjects(real.current.settings.renderProjects);
  if(!projects[pid]){
    projects[pid]=normalizeRenderProjectRecord({name:fallbackName,createdAt:now()},pid);
  }
  real.current.settings.renderProjects=projects;
  return projects[pid];
}

export function createRenderProject(store,{id,name='Untitled document',mainNoteId=''}={}){
  const real=realStore(store);if(!real?.current)return null;
  real.current.settings=real.current.settings||{};
  const projects=normalizeRenderProjects(real.current.settings.renderProjects);
  let pid=typeof id==='string'&&VALID_PROJECT_ID_RE.test(id.trim())&&!FORBIDDEN_KEYS.has(id.trim())?id.trim():`rp-${uid()}`;
  while(projects[pid])pid=`rp-${uid()}`;
  const cleanName=String(name||'Untitled document').normalize('NFC').trim().slice(0,120)||'Untitled document';
  const record=normalizeRenderProjectRecord({
    name:cleanName,
    createdAt:now(),
    mainNoteId:typeof mainNoteId==='string'?mainNoteId:'',
    fileTree:{folders:[],fileFolders:{},attachmentDisplayNames:{},collapsedFolders:[]},
    attachments:[],
    projectFiles:[],
  },pid);
  projects[pid]=record;
  real.current.settings.renderProjects=projects;
  return record;
}

export function getRenderProjectTreeState(store,projectId=''){
  const real=realStore(store);
  const globalTree=normalizeRenderFileTreeState(real?.current?.settings?.renderFileTree);
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(!pid)return globalTree;
  const proj=getRenderProject(real,pid);
  const tree=normalizeRenderFileTreeState(proj?.fileTree);
  return {
    ...tree,
    sidebarCollapsed:globalTree.sidebarCollapsed,
    treeCollapsed:globalTree.treeCollapsed,
    sidebarWidth:globalTree.sidebarWidth,
  };
}

function writeRenderProjectTreeState(store,projectId,state){
  const real=realStore(store);if(!real?.current)return false;
  real.current.settings=real.current.settings||{};
  const norm=normalizeRenderFileTreeState(state);
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(!pid){
    real.current.settings.renderFileTree=norm;
    return true;
  }
  const proj=ensureRenderProject(real,pid);
  if(!proj)return false;
  proj.fileTree={
    folders:norm.folders,
    fileFolders:norm.fileFolders,
    attachmentDisplayNames:norm.attachmentDisplayNames,
    collapsedFolders:norm.collapsedFolders,
  };
  const attSet=new Set(proj.attachments||[]);
  for(const k of Object.keys(norm.fileFolders)){
    if(k.startsWith('attachment:')){
      const rel=k.slice(11);
      if(validTrackedAttachmentPath(rel))attSet.add(rel);
    }
  }
  proj.attachments=[...attSet];
  return true;
}

export function registerRenderProjectAttachment(store,projectId,canonicalPath,{folder,displayName}={}){
  const real=realStore(store);if(!real?.current)return false;
  if(!validTrackedAttachmentPath(canonicalPath))return false;
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(!pid){
    if(folder!==undefined)assignFileToRenderFolder(real,'attachment:'+canonicalPath,folder,{projectId:''});
    if(displayName)setRenderAttachmentDisplayName(real,canonicalPath,displayName,{projectId:''});
    return true;
  }
  const proj=ensureRenderProject(real,pid);
  if(!proj)return false;
  if(!proj.attachments.includes(canonicalPath))proj.attachments.push(canonicalPath);
  if(folder!==undefined){
    assignFileToRenderFolder(real,'attachment:'+canonicalPath,folder,{projectId:pid});
  }else if(proj.fileTree.fileFolders['attachment:'+canonicalPath]===undefined){
    assignFileToRenderFolder(real,'attachment:'+canonicalPath,'figures',{projectId:pid});
  }
  if(displayName)setRenderAttachmentDisplayName(real,canonicalPath,displayName,{projectId:pid});
  return true;
}

export function getRenderProjectAttachments(store,projectId='',allVaultAttachments=[]){
  const real=realStore(store);
  const pid=typeof projectId==='string'?projectId.trim():'';
  const notes=real?.current?.notes||[];
  if(pid){
    const proj=getRenderProject(real,pid);
    const paths=new Set(proj?.attachments||[]);
    for(const k of Object.keys(proj?.fileTree?.fileFolders||{})){
      if(k.startsWith('attachment:')){
        const rel=k.slice(11);
        if(validTrackedAttachmentPath(rel))paths.add(rel);
      }
    }
    for(const n of notes){
      if(n&&n.kind==='render'&&getNoteRenderProjectId(n)===pid&&typeof n.source==='string'){
        for(const p of attachmentPaths(n.source))if(validTrackedAttachmentPath(p))paths.add(p);
      }
    }
    const pdfNotesById=new Map();
    for(const n of notes)if(n&&n.kind==='pdf'&&n.id)pdfNotesById.set(n.id,n);
    const out=[];
    for(const p of paths){
      const m=MANAGED_PDF_PATH_RE.exec(p);
      if(m){
        const pdfNote=pdfNotesById.get(m[1]);
        if(!pdfNote)continue;
        const name=pdfNote.pdfDocument?.fileName||(String(pdfNote.title||'document').trim().replace(/\.pdf$/i,'')+'.pdf');
        out.push(name?{path:p,name}:{path:p});
        continue;
      }
      out.push({path:p});
    }
    return out;
  }
  // Legacy default project (''): keep all non-isolated vault attachments, excluding
  // attachments owned exclusively by isolated renderProjects unless used by legacy notes.
  const projects=normalizeRenderProjects(real?.current?.settings?.renderProjects);
  const isolatedOwned=new Set();
  for(const proj of Object.values(projects)){
    for(const p of proj.attachments||[])isolatedOwned.add(p);
    for(const k of Object.keys(proj.fileTree?.fileFolders||{})){
      if(k.startsWith('attachment:'))isolatedOwned.add(k.slice(11));
    }
  }
  if(!isolatedOwned.size)return allVaultAttachments||[];
  const legacyState=normalizeRenderFileTreeState(real?.current?.settings?.renderFileTree);
  const legacyUsed=new Set();
  for(const k of Object.keys(legacyState.fileFolders)){
    if(k.startsWith('attachment:'))legacyUsed.add(k.slice(11));
  }
  for(const n of notes){
    if(n&&n.kind==='render'&&!getNoteRenderProjectId(n)&&typeof n.source==='string'){
      for(const p of attachmentPaths(n.source))legacyUsed.add(p);
    }
  }
  return (allVaultAttachments||[]).filter(att=>{
    const p=typeof att==='string'?att:att?.path;
    return Boolean(p&&(!isolatedOwned.has(p)||legacyUsed.has(p)));
  });
}

export function listRenderProjectFiles(store,projectId){
  const proj=getRenderProject(store,projectId);
  const rawFiles=proj?.projectFiles||[];
  const files=rawFiles.map(f=>({
    name:f.name,
    bytes:new TextEncoder().encode(f.source).byteLength,
    hash:f.hash||projectContentHash(f.source),
  })).sort((a,b)=>a.name.localeCompare(b.name));
  const totalBytes=files.reduce((sum,f)=>sum+f.bytes,0);
  const revision=files.length?projectContentHash(JSON.stringify(files.map(f=>[f.name,f.hash]))):'';
  return {ok:true,files,totalBytes,revision};
}

export function readRenderProjectFile(store,projectId,name){
  const valid=normalizeStyleFileName(name);
  const proj=getRenderProject(store,projectId);
  const found=(proj?.projectFiles||[]).find(f=>f.name.toLowerCase()===valid.toLowerCase());
  if(!found)throw Error('This project file no longer exists. Refresh the list.');
  const bytes=new TextEncoder().encode(found.source).byteLength;
  const rev=listRenderProjectFiles(store,projectId).revision;
  return {ok:true,file:{name:found.name,source:found.source,bytes,hash:found.hash||projectContentHash(found.source)},revision:rev};
}

export function saveRenderProjectFile(store,projectId,{name,source,expectedHash,defaultExt='sty',save=true}={}){
  const real=realStore(store);if(!real?.current)throw Error('No active vault.');
  const proj=ensureRenderProject(real,projectId);
  if(!proj)throw Error('Invalid Render project.');
  const valid=normalizeStyleFileName(name,defaultExt);
  if(RESERVED_PROJECT_FILENAMES.has(valid.toLowerCase()))throw Error('“'+valid+'” is a protected LaTeX filename. Choose a different filename.');
  const text=String(source??'');
  if(text.includes('\0'))throw Error('Use a UTF-8 text file without null characters.');
  const bytes=new TextEncoder().encode(text).byteLength;
  if(bytes>MAX_PROJECT_FILE_BYTES)throw Error('Each project file must be no larger than 2 MiB.');
  const priorIdx=proj.projectFiles.findIndex(f=>f.name.toLowerCase()===valid.toLowerCase());
  const prior=priorIdx>=0?proj.projectFiles[priorIdx]:null;
  if(prior&&prior.name!==valid)throw Error('A project file with this name already exists using different letter case.');
  if(expectedHash!==undefined&&(prior?.hash||null)!==expectedHash)throw Error('This file changed outside this editor. Reload it before saving; your unsaved text is kept.');
  if(!prior&&proj.projectFiles.length>=MAX_RENDER_PROJECT_FILES)throw Error('A Render project supports up to 100 project files.');
  const priorBytes=prior?new TextEncoder().encode(prior.source).byteLength:0;
  const curTotal=proj.projectFiles.reduce((sum,f)=>sum+new TextEncoder().encode(f.source).byteLength,0);
  if(curTotal-priorBytes+bytes>MAX_RENDER_PROJECT_FILES_BYTES)throw Error('Project files in one Render project must total no more than 8 MiB.');
  const prevFiles=structuredClone(proj.projectFiles);
  const entry={name:valid,source:text,hash:projectContentHash(text)};
  if(priorIdx>=0)proj.projectFiles[priorIdx]=entry;
  else proj.projectFiles.push(entry);
  if(JSON.stringify(real.current).length>MAX_VAULT){
    proj.projectFiles=prevFiles;
    throw Error('This vault is full. Move or delete some notes before adding more project files.');
  }
  if(save&&typeof real.save==='function'&&!real.save('render-project-files')){
    proj.projectFiles=prevFiles;
    real.notify?.('render-project-files-rollback');
    throw Error(real.error||'Could not save the project file.');
  }
  const revision=listRenderProjectFiles(real,projectId).revision;
  return {ok:true,file:{name:entry.name,source:entry.source,bytes,hash:entry.hash},revision};
}

export function deleteRenderProjectFile(store,projectId,{name,expectedHash,save=true}={}){
  const real=realStore(store);if(!real?.current)throw Error('No active vault.');
  const proj=ensureRenderProject(real,projectId);
  if(!proj)throw Error('Invalid Render project.');
  const valid=normalizeStyleFileName(name);
  const idx=proj.projectFiles.findIndex(f=>f.name.toLowerCase()===valid.toLowerCase());
  if(idx<0)throw Error('This project file no longer exists. Refresh the list.');
  const prior=proj.projectFiles[idx];
  if(expectedHash!==undefined&&prior.hash!==expectedHash)throw Error('This project file changed. Reload it before deleting.');
  const prevFiles=structuredClone(proj.projectFiles);
  const prevTree=structuredClone(proj.fileTree);
  proj.projectFiles.splice(idx,1);
  delete proj.fileTree.fileFolders['project:'+prior.name];
  if(save&&typeof real.save==='function'&&!real.save('render-project-files')){
    proj.projectFiles=prevFiles;
    proj.fileTree=prevTree;
    real.notify?.('render-project-files-rollback');
    throw Error(real.error||'Could not delete the project file.');
  }
  const revision=listRenderProjectFiles(real,projectId).revision;
  return {ok:true,revision};
}

function rawMountPathFor(folder,fileName,safeMountPath){
  const raw=folder?`${folder}/${fileName}`:String(fileName||'');
  const trimmed=raw.trim();
  if(!trimmed||trimmed!==raw||trimmed.length>260)return '';
  if(trimmed.startsWith('/')||trimmed.endsWith('/')||trimmed.includes('\\'))return '';
  if(/[\x00-\x1f\x7f:"{}%]/.test(trimmed))return '';
  const parts=trimmed.split('/');
  if(!parts.length||!parts.every(seg=>seg&&seg===seg.trim()&&seg!=='.'&&seg!=='..'))return '';
  return trimmed!==safeMountPath?trimmed:'';
}

export function buildRenderProjectFileResources(store,projectId){
  const proj=getRenderProject(store,projectId);
  if(!proj)return {texResources:[],revision:''};
  const texResources=[];
  const folderMap=proj.fileTree?.fileFolders||{};
  for(const file of proj.projectFiles||[]){
    const base64=toBase64(new TextEncoder().encode(file.source));
    texResources.push({path:'texmf/axiom-vault/'+file.name,base64});
    const folder=normalizeTreeFolderPath(folderMap['project:'+file.name]??'');
    if(folder){
      const safeFolder=folder.split('/').map(safeResourceSegment).join('/');
      const safeMount=`${safeFolder}/${file.name}`;
      const rawMount=rawMountPathFor(folder,file.name,safeMount);
      texResources.push({path:`texmf/axiom-render/${safeMount}`,base64,...(rawMount?{rawMountPath:rawMount}:{})});
    }
  }
  const revision=listRenderProjectFiles(store,projectId).revision;
  return {texResources,revision};
}

export function renderProjectFilesScope(store,projectId){
  const real=realStore(store);
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(!pid)return null;
  const proj=getRenderProject(real,pid);
  if(!proj)return null;
  return {
    projectId:pid,
    subtitle:`${real.info?.name||'Current vault'} · Render project: ${proj.name}`,
    list:async()=>listRenderProjectFiles(real,pid),
    read:async name=>readRenderProjectFile(real,pid,name),
    save:async opts=>saveRenderProjectFile(real,pid,opts),
    remove:async opts=>deleteRenderProjectFile(real,pid,opts),
  };
}

function normalizeAttachmentDisplayName(raw){
  if(typeof raw!=='string')return '';
  const cleaned=raw.normalize('NFC').trim();
  if(!cleaned||cleaned.length>120||cleaned==='.'||cleaned==='..')return '';
  if(/[\\/:\u0000-\u001f\u007f<>:"|?*{}]/u.test(cleaned))return '';
  if(/^[. ]|[. ]$/.test(cleaned))return '';
  if(!/\.(?:png|jpe?g|pdf)$/i.test(cleaned))return '';
  return cleaned;
}

function validAliasPath(path){
  if(typeof path!=='string'||!path||path.length>240||path.startsWith('/')||path.endsWith('/')||path.includes('\\')||/[\u0000-\u001f\u007f"{}]/.test(path))return false;
  const pieces=path.split('/');
  if(pieces.length<1||pieces.length>8)return false;
  if(pieces.some(p=>!p||p==='.'||p==='..'||p.length>120||/^[. ]|[. ]$/.test(p)))return false;
  return /\.(?:png|jpe?g|pdf)$/i.test(path);
}

export function normalizeTreeFolderPath(rawPath){
  if(typeof rawPath!=='string')return '';
  const cleaned=rawPath.normalize('NFC').replace(/\\/g,'/').trim().replace(/^\/+|\/+$/g,'');
  if(!cleaned)return '';
  const parts=cleaned.split('/').map(s=>s.trim()).filter(Boolean);
  if(!parts.length||parts.length>8)return '';
  for(const part of parts){
    if(part==='.'||part==='..'||part.length>80||/[\u0000-\u001f<>:"|?*\[\]]/u.test(part))return '';
  }
  return parts.join('/');
}

export function ensureFolderHierarchy(folders=[]){
  const set=new Set();
  for(const raw of folders||[]){
    const norm=normalizeTreeFolderPath(raw);
    if(!norm)continue;
    const parts=norm.split('/');
    for(let i=1;i<=parts.length;i++)set.add(parts.slice(0,i).join('/'));
  }
  return [...set].sort(naturalCompare);
}

export function normalizeRenderFileTreeState(raw){
  const obj=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const fileFolders={};
  if(obj.fileFolders&&typeof obj.fileFolders==='object'&&!Array.isArray(obj.fileFolders)){
    for(const [k,v] of Object.entries(obj.fileFolders)){
      if(!isValidTreeItemKey(k))continue;
      const folder=normalizeTreeFolderPath(v);
      if(folder)fileFolders[k]=folder;
      else if(k.startsWith('attachment:')&&typeof v==='string'&&/^[\s/\\]*$/.test(v))fileFolders[k]='';
    }
  }
  const attachmentDisplayNames={};
  if(obj.attachmentDisplayNames&&typeof obj.attachmentDisplayNames==='object'&&!Array.isArray(obj.attachmentDisplayNames)){
    for(const [k,v] of Object.entries(obj.attachmentDisplayNames)){
      if(typeof k!=='string'||!(VALID_RASTER_PATH_RE.test(k)||MANAGED_PDF_PATH_RE.test(k)))continue;
      const cleanName=normalizeAttachmentDisplayName(v);
      if(cleanName)attachmentDisplayNames[k]=cleanName;
    }
  }
  const folders=ensureFolderHierarchy([...(Array.isArray(obj.folders)?obj.folders:[]),...Object.values(fileFolders)]);
  const collapsedFolders=Array.isArray(obj.collapsedFolders)?obj.collapsedFolders.map(normalizeTreeFolderPath).filter(Boolean):[];
  const rawWidth=Number(obj.sidebarWidth);
  const sidebarWidth=Number.isFinite(rawWidth)&&rawWidth>0?Math.max(160,Math.min(340,Math.round(rawWidth))):226;
  return {
    folders,
    fileFolders,
    attachmentDisplayNames,
    collapsedFolders:[...new Set(collapsedFolders)],
    sidebarCollapsed:obj.sidebarCollapsed===true,
    treeCollapsed:obj.treeCollapsed===true,
    sidebarWidth,
  };
}

export function setRenderAttachmentDisplayName(store,canonicalPath,displayName,{projectId=''}={}){
  const real=realStore(store);if(!real?.current)return false;
  if(typeof canonicalPath!=='string'||!(VALID_RASTER_PATH_RE.test(canonicalPath)||MANAGED_PDF_PATH_RE.test(canonicalPath)))return false;
  real.current.settings=real.current.settings||{};
  const state=getRenderProjectTreeState(real,projectId);
  const cleanName=normalizeAttachmentDisplayName(displayName);
  if(cleanName)state.attachmentDisplayNames[canonicalPath]=cleanName;
  else delete state.attachmentDisplayNames[canonicalPath];
  return writeRenderProjectTreeState(real,projectId,state);
}

export function renderTreeManagedPDFs(store,projectId=''){
  const real=realStore(store);
  if(!real?.current)return [];
  const state=getRenderProjectTreeState(real,projectId);
  const pdfNotes=new Map();
  for(const n of real.current.notes||[]){
    if(n&&n.kind==='pdf'&&n.id)pdfNotes.set(n.id,n);
  }
  const out=[],seen=new Set();
  for(const key of Object.keys(state.fileFolders)){
    if(!key.startsWith('attachment:'))continue;
    const rawPath=key.slice(11);
    const m=MANAGED_PDF_PATH_RE.exec(rawPath);
    if(!m||seen.has(rawPath))continue;
    const note=pdfNotes.get(m[1]);
    if(!note)continue;
    seen.add(rawPath);
    const displayName=note.pdfDocument?.fileName||(String(note.title||'document').trim().replace(/\.pdf$/i,'')+'.pdf');
    out.push({path:rawPath,documentId:m[1],name:displayName});
  }
  return out;
}

export function formatTexDisplayName(title){
  const trimmed=String(title??'Untitled document').trim()||'Untitled document';
  return RENDER_TEXT_EXT_RE.test(trimmed)?trimmed:`${trimmed}.tex`;
}

export function buildRenderFileTree({notes=[],projectFiles=[],attachments=[],treeState={},projectId}={}){
  const state=normalizeRenderFileTreeState(treeState);
  const folderSet=new Set(state.folders);
  const items=[];

  const scopedPid=projectId===undefined?undefined:String(projectId||'');
  const renderNotes=(notes||[]).filter(n=>n&&n.kind==='render'&&(scopedPid===undefined||getNoteRenderProjectId(n)===scopedPid));
  for(const note of renderNotes){
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    if(folder){
      const parts=folder.split('/');
      for(let i=1;i<=parts.length;i++)folderSet.add(parts.slice(0,i).join('/'));
    }
    const displayName=renderNoteDisplayName(note);
    const extMatch=displayName.match(RENDER_TEXT_EXT_RE);
    const ext=extMatch?extMatch[0].slice(1).toLowerCase():'tex';
    items.push({
      key:'note:'+note.id,
      id:note.id,
      kind:'tex',
      ext,
      name:displayName,
      title:note.title,
      displayName,
      folder,
      note,
    });
  }

  for(const file of projectFiles||[]){
    if(!file?.name)continue;
    const ext=(file.name.split('.').pop()||'sty').toLowerCase();
    const folder=normalizeTreeFolderPath(state.fileFolders['project:'+file.name]??'');
    if(folder){
      const parts=folder.split('/');
      for(let i=1;i<=parts.length;i++)folderSet.add(parts.slice(0,i).join('/'));
    }
    items.push({
      key:'project:'+file.name,
      id:file.name,
      kind:'project',
      ext,
      name:file.name,
      title:file.name,
      folder,
      file,
    });
  }

  const pdfNotesById=new Map();
  for(const n of notes||[]){
    if(n&&n.kind==='pdf'&&n.id)pdfNotesById.set(n.id,n);
  }
  const attachmentEntries=[],seenAttachments=new Set();
  for(const att of attachments||[]){
    const rawPath=typeof att==='string'?att:att?.path;
    if(!rawPath||seenAttachments.has(rawPath))continue;
    seenAttachments.add(rawPath);
    attachmentEntries.push({rawPath,displayName:typeof att==='object'&&att?.name?att.name:''});
  }
  for(const key of Object.keys(state.fileFolders)){
    if(!key.startsWith('attachment:'))continue;
    const rawPath=key.slice(11);
    const m=MANAGED_PDF_PATH_RE.exec(rawPath);
    if(!m||seenAttachments.has(rawPath))continue;
    const pdfNote=pdfNotesById.get(m[1]);
    if(!pdfNote)continue;
    seenAttachments.add(rawPath);
    const displayName=pdfNote.pdfDocument?.fileName||(String(pdfNote.title||'document').trim().replace(/\.pdf$/i,'')+'.pdf');
    attachmentEntries.push({rawPath,displayName});
  }
  for(const entry of attachmentEntries){
    const rawPath=entry.rawPath;
    const managedMatch=MANAGED_PDF_PATH_RE.exec(rawPath);
    const pdfNote=managedMatch?pdfNotesById.get(managedMatch[1]):null;
    const customDisp=state.attachmentDisplayNames?.[rawPath]||'';
    const baseName=customDisp||entry.displayName||(pdfNote?(pdfNote.pdfDocument?.fileName||(String(pdfNote.title||'document').trim().replace(/\.pdf$/i,'')+'.pdf')):(rawPath.split('/').pop()||rawPath));
    const isPdf=/\.pdf$/i.test(rawPath);
    const defaultFolder=state.fileFolders['attachment:'+rawPath]!==undefined?state.fileFolders['attachment:'+rawPath]:'figures';
    const folder=normalizeTreeFolderPath(defaultFolder);
    if(folder){
      const parts=folder.split('/');
      for(let i=1;i<=parts.length;i++)folderSet.add(parts.slice(0,i).join('/'));
    }
    items.push({
      key:'attachment:'+rawPath,
      id:rawPath,
      kind:'attachment',
      ext:isPdf?'pdf':'img',
      name:baseName,
      title:baseName,
      path:rawPath,
      folder,
    });
  }

  const allFolders=[...folderSet].sort(naturalCompare);
  const folderNodes=new Map();
  const root={path:'',name:'',folders:[],files:[]};
  folderNodes.set('',root);

  for(const path of allFolders){
    const parts=path.split('/');
    const name=parts[parts.length-1];
    const parentPath=parts.slice(0,-1).join('/');
    const node={
      path,
      name,
      parentPath,
      collapsed:state.collapsedFolders.includes(path),
      folders:[],
      files:[],
    };
    folderNodes.set(path,node);
    const parent=folderNodes.get(parentPath)||root;
    parent.folders.push(node);
  }

  for(const item of items){
    const target=folderNodes.get(item.folder)||root;
    target.files.push(item);
  }

  for(const node of folderNodes.values()){
    node.folders.sort((a,b)=>naturalCompare(a.name,b.name));
    node.files.sort((a,b)=>naturalCompare(a.name,b.name));
  }

  return {root,folders:allFolders,items,state};
}

export function assignFileToRenderFolder(store,itemKey,folderPath,{projectId}={}){
  const real=realStore(store);if(!real?.current)return false;
  if(!isValidTreeItemKey(itemKey))return false;
  real.current.settings=real.current.settings||{};
  let pid=projectId!==undefined?String(projectId||''):'';
  let targetNote=null;
  if(itemKey.startsWith('note:')){
    const noteId=itemKey.slice(5);
    targetNote=real.current.notes.find(n=>n.id===noteId)||null;
    if(targetNote){
      if(targetNote.kind!=='render')return false;
      const notePid=getNoteRenderProjectId(targetNote);
      if(projectId!==undefined&&notePid!==pid)return false;
      if(projectId===undefined)pid=notePid;
    }
  }
  const state=getRenderProjectTreeState(real,pid);
  const norm=normalizeTreeFolderPath(folderPath);
  if(norm){
    state.fileFolders[itemKey]=norm;
    state.folders=ensureFolderHierarchy([...state.folders,norm]);
  }else{
    delete state.fileFolders[itemKey];
    if(itemKey.startsWith('attachment:'))state.fileFolders[itemKey]='';
  }
  if(targetNote){
    if(norm)targetNote.renderFolder=norm;
    else delete targetNote.renderFolder;
  }
  return writeRenderProjectTreeState(real,pid,state);
}

export function createRenderFolder(store,folderPath,{projectId=''}={}){
  const real=realStore(store);if(!real?.current)return null;
  const norm=normalizeTreeFolderPath(folderPath);
  if(!norm)throw Error('Enter a valid folder name without special path characters.');
  real.current.settings=real.current.settings||{};
  const state=getRenderProjectTreeState(real,projectId);
  state.folders=ensureFolderHierarchy([...state.folders,norm]);
  state.collapsedFolders=state.collapsedFolders.filter(p=>p!==norm);
  writeRenderProjectTreeState(real,projectId,state);
  return norm;
}

function knownAttachmentPaths(real,extraAttachments=[],projectId=''){
  const pid=typeof projectId==='string'?projectId.trim():'';
  if(pid){
    const paths=new Set();
    for(const att of getRenderProjectAttachments(real,pid,extraAttachments)){
      const p=typeof att==='string'?att:att?.path;
      if(p)paths.add(p);
    }
    return paths;
  }
  const paths=new Set();
  for(const att of extraAttachments||[]){
    const p=typeof att==='string'?att:att?.path;
    if(p)paths.add(p);
  }
  for(const p of real.attachments?.keys?.()||[])if(p)paths.add(p);
  for(const note of real.current?.notes||[]){
    if(typeof note?.source==='string'){
      for(const p of attachmentPaths(note.source))paths.add(p);
    }
  }
  const drawingMap=real.current?.settings?.drawingAttachments;
  if(drawingMap&&typeof drawingMap==='object'){
    for(const p of Object.keys(drawingMap))if(VALID_RASTER_PATH_RE.test(p))paths.add(p);
  }
  return paths;
}

export function renameRenderFolder(store,oldPath,newPath,{attachments,projectId=''}={}){
  const real=realStore(store);if(!real?.current)return null;
  const from=normalizeTreeFolderPath(oldPath),to=normalizeTreeFolderPath(newPath);
  if(!from||!to)throw Error('Enter a valid folder name.');
  if(from===to)return to;
  const pid=typeof projectId==='string'?projectId.trim():'';
  real.current.settings=real.current.settings||{};
  const state=getRenderProjectTreeState(real,pid);
  const remap=p=>p===from?to:p.startsWith(from+'/')?to+p.slice(from.length):p;
  state.collapsedFolders=[...new Set(state.collapsedFolders.map(remap))];
  for(const [k,v] of Object.entries(state.fileFolders)){
    state.fileFolders[k]=remap(v);
  }
  if(from==='figures'){
    for(const p of knownAttachmentPaths(real,attachments,pid)){
      const key='attachment:'+p;
      if(state.fileFolders[key]===undefined)state.fileFolders[key]=to;
    }
  }
  state.folders=ensureFolderHierarchy([...state.folders.map(remap),...Object.values(state.fileFolders)]);
  for(const note of real.current.notes||[]){
    if(note.kind==='render'&&getNoteRenderProjectId(note)===pid&&note.renderFolder)note.renderFolder=remap(note.renderFolder);
  }
  writeRenderProjectTreeState(real,pid,state);
  return to;
}

export function deleteRenderFolder(store,folderPath,{attachments,projectId=''}={}){
  const real=realStore(store);if(!real?.current)return false;
  const target=normalizeTreeFolderPath(folderPath);
  if(!target)return false;
  const pid=typeof projectId==='string'?projectId.trim():'';
  real.current.settings=real.current.settings||{};
  const state=getRenderProjectTreeState(real,pid);
  const matches=p=>p===target||p.startsWith(target+'/');
  state.folders=state.folders.filter(p=>!matches(p));
  state.collapsedFolders=state.collapsedFolders.filter(p=>!matches(p));
  for(const [k,v] of Object.entries(state.fileFolders)){
    if(matches(v)){
      if(k.startsWith('attachment:'))state.fileFolders[k]='';
      else delete state.fileFolders[k];
    }
  }
  if(target==='figures'){
    for(const p of knownAttachmentPaths(real,attachments,pid)){
      const key='attachment:'+p;
      if(state.fileFolders[key]===undefined)state.fileFolders[key]='';
    }
  }
  for(const note of real.current.notes||[]){
    if(note.kind==='render'&&getNoteRenderProjectId(note)===pid&&note.renderFolder&&matches(note.renderFolder))delete note.renderFolder;
  }
  return writeRenderProjectTreeState(real,pid,state);
}

function safeResourceSegment(value){
  return String(value??'').trim().replace(/\s+/g,'_').replace(/[^A-Za-z0-9_+.-]/g,'').replace(/^\.+|\.+$/g,'')||'subfile';
}

function hashStep(state,text){
  const s=String(text??'');
  let a=state[0],b=state[1];
  for(let i=0;i<s.length;i++){
    const c=s.charCodeAt(i);
    a=Math.imul(a^c,16777619);
    b=Math.imul(b^c,2246822519);
  }
  state[0]=a;state[1]=b;
}

const noteHashCache=new WeakMap();
function renderNoteEntryHash(note,folder){
  const title=String(note.title||''),fileName=String(note.renderFileName||''),source=String(note.source||'');
  const cached=noteHashCache.get(note);
  if(cached&&cached.id===note.id&&cached.title===title&&cached.fileName===fileName&&cached.folder===folder&&cached.source===source)return cached.hex;
  const h=[2166136261,0x9e3779b9];
  hashStep(h,note.id+'\0'+title+'\0'+fileName+'\0'+folder+'\0'+source+'\0');
  const hex=(h[0]>>>0).toString(16).padStart(8,'0')+(h[1]>>>0).toString(16).padStart(8,'0');
  noteHashCache.set(note,{id:note.id,title,fileName,folder,source,hex});
  return hex;
}

export function renderTreeRevision(store,projectId=''){
  const real=realStore(store);
  if(!real?.current)return '';
  const settings=real.current.settings||{};
  const pid=typeof projectId==='string'?projectId.trim():'';
  const proj=pid?getRenderProject(real,pid):null;
  const state=getRenderProjectTreeState(real,pid);
  const h=[2166136261,0x9e3779b9];
  hashStep(h,pid+'\0'+(pid?(proj?.mainNoteId||''):(settings.renderMainNoteId||'')));
  for(const note of real.current.notes||[]){
    if(!note||note.kind!=='render'||getNoteRenderProjectId(note)!==pid)continue;
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    hashStep(h,renderNoteEntryHash(note,folder));
  }
  for(const [k,v] of Object.entries(state.fileFolders)){
    if(k.startsWith('project:')||k.startsWith('attachment:'))hashStep(h,k+'='+v+'\0');
  }
  for(const [k,v] of Object.entries(state.attachmentDisplayNames||{})){
    hashStep(h,'dn:'+k+'='+v+'\0');
  }
  if(proj){
    for(const pf of proj.projectFiles||[])hashStep(h,'pf:'+pf.name+'='+pf.hash+'\0');
    for(const att of proj.attachments||[])hashStep(h,'att:'+att+'\0');
  }
  return (h[0]>>>0).toString(16).padStart(8,'0')+(h[1]>>>0).toString(16).padStart(8,'0');
}

const docClassCache=new WeakMap();
function cachedHasDocumentClass(note){
  const src=typeof note?.source==='string'?note.source:'';
  if(!src)return false;
  const cacheable=!!note&&typeof note==='object';
  if(cacheable){
    const hit=docClassCache.get(note);
    if(hit){
      if(hit.src===src)return hit.value;
      if(hit.value&&hit.stablePrefix&&src.startsWith(hit.stablePrefix))return true;
    }
  }
  if(!src.includes('\\documentclass')){
    if(cacheable)docClassCache.set(note,{src,value:false,stablePrefix:''});
    return false;
  }
  const value=hasDocumentClass(src);
  let stablePrefix='';
  if(value){
    const idx=src.indexOf('\\documentclass');
    if(idx>=0){
      const lineEnd=src.indexOf('\n',idx);
      const candEnd=lineEnd>=0?Math.min(src.length,lineEnd+1):src.length;
      const cand=src.slice(0,candEnd);
      if(hasDocumentClass(cand)&&hasDocumentClass(cand+'['))stablePrefix=cand;
      else{
        const cand2=src.slice(0,Math.min(src.length,idx+512));
        if(hasDocumentClass(cand2)&&hasDocumentClass(cand2+'['))stablePrefix=cand2;
      }
    }
  }
  if(cacheable)docClassCache.set(note,{src,value,stablePrefix});
  return value;
}

/** Structural revision for the Render file tree UI: omits note body source so
 * ordinary keystrokes inside a .tex document never trigger redundant sidebar
 * IPC/DOM refreshes unless titles, folders, main-file status, or files change. */
export function renderTreeStructureRevision(store,projectId=''){
  const real=realStore(store);
  if(!real?.current)return '';
  const settings=real.current.settings||{};
  const pid=typeof projectId==='string'?projectId.trim():'';
  const proj=pid?getRenderProject(real,pid):null;
  const state=getRenderProjectTreeState(real,pid);
  const h=[2166136261,0x9e3779b9];
  hashStep(h,pid+'\0'+(proj?.name||'')+'\0'+(pid?(proj?.mainNoteId||''):(settings.renderMainNoteId||'')));
  for(const folder of state.folders)hashStep(h,'f:'+folder+'\0');
  for(const note of real.current.notes||[]){
    if(!note||note.kind!=='render'||getNoteRenderProjectId(note)!==pid)continue;
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    const hasClass=cachedHasDocumentClass(note)?'1':'0';
    hashStep(h,note.id+'\0'+String(note.title||'')+'\0'+String(note.renderFileName||'')+'\0'+folder+'\0'+hasClass+'\0');
  }
  for(const [k,v] of Object.entries(state.fileFolders)){
    if(!k.startsWith('note:'))hashStep(h,k+'='+v+'\0');
  }
  for(const [k,v] of Object.entries(state.attachmentDisplayNames||{})){
    hashStep(h,'dn:'+k+'='+v+'\0');
  }
  if(proj){
    for(const pf of proj.projectFiles||[])hashStep(h,'pf:'+pf.name+'='+pf.hash+'\0');
    for(const att of proj.attachments||[])hashStep(h,'att:'+att+'\0');
  }
  return (h[0]>>>0).toString(16).padStart(8,'0')+(h[1]>>>0).toString(16).padStart(8,'0');
}

export function setRenderMainNoteId(store,noteId,{projectId}={}){
  const real=realStore(store);if(!real?.current)return false;
  real.current.settings=real.current.settings||{};
  let pid=projectId!==undefined?String(projectId||''):'';
  if(projectId===undefined&&noteId){
    const target=real.current.notes?.find(n=>n.id===String(noteId));
    if(target)pid=getNoteRenderProjectId(target);
  }
  if(pid){
    const proj=ensureRenderProject(real,pid);
    if(!proj)return false;
    proj.mainNoteId=noteId?String(noteId):'';
    return true;
  }
  if(noteId)real.current.settings.renderMainNoteId=String(noteId);
  else delete real.current.settings.renderMainNoteId;
  return true;
}

export function resolveRenderRootNote(store,activeNote=null,{projectId}={}){
  const real=realStore(store);
  const pid=projectId!==undefined?String(projectId||''):(activeNote?getNoteRenderProjectId(activeNote):'');
  const renderNotes=(real?.current?.notes||[]).filter(n=>n&&n.kind==='render'&&getNoteRenderProjectId(n)===pid);
  if(!renderNotes.length)return null;
  const fullDocs=renderNotes.filter(n=>cachedHasDocumentClass(n));
  if(!fullDocs.length)return null;
  const explicitId=pid?getRenderProject(real,pid)?.mainNoteId:real?.current?.settings?.renderMainNoteId;
  if(explicitId){
    const explicit=fullDocs.find(n=>n.id===explicitId);
    if(explicit&&(!activeNote||!cachedHasDocumentClass(activeNote)||activeNote.id===explicit.id))return explicit;
  }
  if(activeNote&&activeNote.kind==='render'&&getNoteRenderProjectId(activeNote)===pid&&cachedHasDocumentClass(activeNote))return activeNote;
  if(activeNote&&activeNote.kind==='render'&&getNoteRenderProjectId(activeNote)===pid){
    const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const dispStem=renderNoteDisplayName(activeNote).trim().replace(/\.tex$/i,'');
    const titleStem=String(activeNote.title||'').trim().replace(/\.tex$/i,'');
    const stemVariants=[...new Set([dispStem,safeResourceSegment(dispStem),titleStem,safeResourceSegment(titleStem)].filter(Boolean))].map(esc);
    if(stemVariants.length){
      const state=getRenderProjectTreeState(real,pid);
      const activeFolder=normalizeTreeFolderPath(activeNote.renderFolder??state.fileFolders['note:'+activeNote.id]??'');
      const stemGroup=stemVariants.join('|');
      const candidates=fullDocs.map(n=>({note:n,clean:stripTexComments(n.source)}));
      if(activeFolder){
        const safeFolder=activeFolder.split('/').map(safeResourceSegment).join('/');
        const folderVariants=[...new Set([activeFolder,safeFolder].filter(Boolean))].map(esc);
        const folderRe=new RegExp(`\\\\(?:input|include)\\s*\\{\\s*"?(?:\\.\\/)?(?:${folderVariants.join('|')})\\/(?:${stemGroup})(?:\\.tex)?"?\\s*\\}`,'i');
        const exactFolder=candidates.find(c=>folderRe.test(c.clean));
        if(exactFolder)return exactFolder.note;
      }else{
        const rootRe=new RegExp(`\\\\(?:input|include)\\s*\\{\\s*"?(?:\\.\\/)?(?:${stemGroup})(?:\\.tex)?"?\\s*\\}`,'i');
        const exactRoot=candidates.find(c=>rootRe.test(c.clean));
        if(exactRoot)return exactRoot.note;
      }
      const anyRe=new RegExp(`\\\\(?:input|include)\\s*\\{\\s*"?(?:[^}"]*\\/)?(?:${stemGroup})(?:\\.tex)?"?\\s*\\}`,'i');
      const includer=candidates.find(c=>anyRe.test(c.clean));
      if(includer)return includer.note;
    }
  }
  const canonical=fullDocs.find(n=>/^(?:main|paper|manuscript|thesis|document|index)(?:\.tex)?$/i.test(renderNoteDisplayName(n).trim()));
  return canonical||fullDocs[0];
}

export function renderSubfileContent(noteSource){
  const src=String(noteSource??'');
  if(!hasDocumentClass(src))return src;
  const extracted=extractDocumentBody(src);
  return extracted.isFullDocument?extracted.body:src;
}

const encodedSubfileCache=new Map();

/** Build texResources for all sibling Render .tex files in the same Render project so \input{...} works in PDFLaTeX. */
export function buildRenderTreeTexResources(store,activeNoteId,{sourceOverrides={},projectId}={}){
  const real=realStore(store);
  const allNotes=real?.current?.notes||[];
  const activeObj=activeNoteId?allNotes.find(n=>n&&n.id===activeNoteId):null;
  const pid=projectId!==undefined?String(projectId||''):(activeObj?getNoteRenderProjectId(activeObj):'');
  const notes=allNotes.filter(n=>n&&n.kind==='render'&&n.id!==activeNoteId&&getNoteRenderProjectId(n)===pid);
  const state=getRenderProjectTreeState(real,pid);
  const rootSafeNames=new Set();
  const splitDisplayName=display=>{
    const extMatch=display.match(RENDER_TEXT_EXT_RE);
    const ext=extMatch?extMatch[0].toLowerCase():'.tex';
    const stem=extMatch?display.slice(0,-ext.length):display;
    return {stem,ext,safeName:safeResourceSegment(stem)+ext};
  };
  for(const note of notes){
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    if(!folder){
      const {safeName}=splitDisplayName(renderNoteDisplayName(note));
      rootSafeNames.add(safeName.toLowerCase());
    }
  }
  const resources=[],seen=new Set();
  if(encodedSubfileCache.size>2000)encodedSubfileCache.clear();
  for(const note of notes){
    const rawSource=Object.prototype.hasOwnProperty.call(sourceOverrides,note.id)?String(sourceOverrides[note.id]??''):String(note.source??'');
    let cached=encodedSubfileCache.get(note.id);
    if(!cached||cached.rawSource!==rawSource){
      const body=renderSubfileContent(rawSource);
      const base64=toBase64(new TextEncoder().encode(body));
      cached={rawSource,body,base64};
      encodedSubfileCache.set(note.id,cached);
    }
    const display=renderNoteDisplayName(note);
    const {safeName}=splitDisplayName(display);
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    const candidates=[];
    if(folder){
      const safeFolder=folder.split('/').map(safeResourceSegment).join('/');
      const safeMount=`${safeFolder}/${safeName}`;
      candidates.push({path:`texmf/axiom-render/${safeMount}`,rawMountPath:rawMountPathFor(folder,display,safeMount)});
      if(!rootSafeNames.has(safeName.toLowerCase())){
        candidates.push({path:`texmf/axiom-render/${safeName}`,rawMountPath:rawMountPathFor('',display,safeName)});
      }
    }else{
      candidates.push({path:`texmf/axiom-render/${safeName}`,rawMountPath:rawMountPathFor('',display,safeName)});
    }
    for(const cand of candidates){
      if(seen.has(cand.path.toLowerCase()))continue;
      seen.add(cand.path.toLowerCase());
      resources.push({path:cand.path,base64:cached.base64,sourceText:cached.body,noteId:note.id,title:note.title,folder,...(cand.rawMountPath?{rawMountPath:cand.rawMountPath}:{})});
    }
  }
  return resources;
}

export function buildRenderTreeProjectAliases(store,projectResources=[],{projectId=''}={}){
  const real=realStore(store);
  const state=getRenderProjectTreeState(real,projectId);
  const out=[];
  for(const res of projectResources||[]){
    if(!res?.path)continue;
    const hasBytes=res.bytes instanceof Uint8Array||res.bytes instanceof ArrayBuffer||ArrayBuffer.isView(res.bytes);
    const hasBase64=typeof res.base64==='string';
    if(!hasBytes&&!hasBase64)continue;
    const base=res.path.split('/').pop();
    if(!base)continue;
    const folder=normalizeTreeFolderPath(state.fileFolders['project:'+base]??'');
    if(!folder)continue;
    const safeFolder=folder.split('/').map(safeResourceSegment).join('/');
    const safeMount=`${safeFolder}/${base}`;
    const aliasPath=`texmf/axiom-render/${safeMount}`;
    const rawMount=rawMountPathFor(folder,base,safeMount);
    if(hasBytes){
      const bytes=res.bytes instanceof Uint8Array?res.bytes:res.bytes instanceof ArrayBuffer?new Uint8Array(res.bytes):new Uint8Array(res.bytes.buffer,res.bytes.byteOffset,res.bytes.byteLength);
      out.push({path:aliasPath,bytes,...(typeof res.sha256==='string'?{sha256:res.sha256}:{}),...(rawMount?{rawMountPath:rawMount}:{})});
    }else{
      out.push({path:aliasPath,base64:res.base64,...(typeof res.sha256==='string'?{sha256:res.sha256}:{}),...(rawMount?{rawMountPath:rawMount}:{})});
    }
  }
  return out;
}

function findMatchingBrace(src,start){
  if(src[start]!=='{')return -1;
  let depth=1;
  for(let i=start+1;i<src.length;i++){
    if(src[i]==='\\'){i++;continue;}
    if(src[i]==='{')depth++;else if(src[i]==='}'&&!--depth)return i;
  }
  return -1;
}

function extractGraphicsPaths(src){
  const dirs=[];
  const re=/\\graphicspath(?![A-Za-z@])\s*\{/g;
  for(let match;(match=re.exec(src));){
    let bs=0;
    for(let i=match.index-1;i>=0&&src[i]==='\\';i--)bs++;
    if(bs%2===1)continue;
    const open=re.lastIndex-1,outerEnd=findMatchingBrace(src,open);
    if(outerEnd<0)continue;
    let at=open+1;
    while(at<outerEnd){
      while(at<outerEnd&&/\s/.test(src[at]))at++;
      if(at>=outerEnd)break;
      if(src[at]==='{'){
        const innerEnd=findMatchingBrace(src,at);
        if(innerEnd<0||innerEnd>=outerEnd)break;
        const cleaned=src.slice(at+1,innerEnd).trim().replace(/^\\detokenize\s*\{([\s\S]*)\}$/,'$1').trim().replace(/^"+|"+$/g,'').replace(/\\/g,'/').replace(/^\.\/+/,'').replace(/^\/+|\/+$/g,'');
        const norm=normalizeTreeFolderPath(cleaned);
        if(norm&&!dirs.includes(norm))dirs.push(norm);
        at=innerEnd+1;
      }else{
        at++;
      }
    }
    re.lastIndex=outerEnd+1;
  }
  return dirs;
}

function collectTexFigureTargets(src){
  const targets=[];
  const pushTarget=raw=>{
    const cleaned=String(raw||'').trim().replace(/^"+|"+$/g,'').replace(/\\/g,'/').replace(/^\.\/+/,'').replace(/^\/+|\/+$/g,'');
    if(cleaned)targets.push(cleaned);
  };
  const patterns=[
    /\\includegraphics\s*\*?(?:\s*(?:<[^<>{}\r\n]*>|\[[^\]]*\])){0,4}\s*\{([^{}\r\n]+)\}/g,
    /\\pgfimage\s*\*?(?:\s*\[[^\]]*\]){0,2}\s*\{([^{}\r\n]+)\}/g,
    /\\includepdf\s*(?:\s*\[[^\]]*\]){0,2}\s*\{([^{}\r\n]+)\}/g,
    /\\begin\s*\{overpic\}\s*(?:\[[^\]]*\])?\s*\{([^{}\r\n]+)\}/g,
    /\\IfFileExists\s*\{([^{}\r\n]+)\}/g,
  ];
  for(const re of patterns){
    for(const m of src.matchAll(re))pushTarget(m[1]);
  }
  return targets;
}

function buildRenderAttachmentCatalog(knownAttachments=[],treeState=null,notes=[]){
  const state=treeState?normalizeRenderFileTreeState(treeState):null;
  const pdfNotesById=new Map();
  for(const n of notes||[]){
    if(n&&n.kind==='pdf'&&n.id)pdfNotesById.set(n.id,n);
  }
  const seen=new Set(),entries=[];
  const addEntry=(canonical,hintName='')=>{
    if(typeof canonical!=='string'||!canonical||seen.has(canonical))return;
    if(!(VALID_RASTER_PATH_RE.test(canonical)||MANAGED_PDF_PATH_RE.test(canonical)||/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|pdf)$/i.test(canonical)))return;
    seen.add(canonical);
    const managedMatch=MANAGED_PDF_PATH_RE.exec(canonical);
    const pdfNote=managedMatch?pdfNotesById.get(managedMatch[1]):null;
    const diskBase=canonical.replace(/^attachments\//i,'');
    const customDisp=state?.attachmentDisplayNames?.[canonical]||'';
    const pdfDisp=pdfNote?(pdfNote.pdfDocument?.fileName||(String(pdfNote.title||'document').trim().replace(/\.pdf$/i,'')+'.pdf')):'';
    const displayName=customDisp||hintName||pdfDisp||diskBase;
    const assigned=state&&Object.prototype.hasOwnProperty.call(state.fileFolders,'attachment:'+canonical)?state.fileFolders['attachment:'+canonical]:undefined;
    const folder=assigned!==undefined?normalizeTreeFolderPath(assigned):'figures';
    entries.push({
      canonical,
      documentId:managedMatch?managedMatch[1]:null,
      diskBase,
      displayName,
      folder,
    });
  };
  for(const item of knownAttachments||[]){
    if(typeof item==='string')addEntry(item,'');
    else if(item&&typeof item.path==='string')addEntry(item.path,typeof item.name==='string'?item.name:'');
  }
  if(state){
    for(const key of Object.keys(state.fileFolders)){
      if(!key.startsWith('attachment:'))continue;
      addEntry(key.slice(11),'');
    }
  }
  return entries;
}

export function buildRenderFileAliasesForLoaded(loadedPaths=[],store,extraAttachments=[],{projectId=''}={}){
  const real=realStore(store);
  const state=getRenderProjectTreeState(real,projectId);
  const loadedSet=new Set((loadedPaths||[]).filter(Boolean));
  if(!loadedSet.size)return {};
  const catalog=buildRenderAttachmentCatalog(
    [...extraAttachments,...loadedSet],
    state,
    real?.current?.notes||[]
  );
  const aliases={};
  const register=(alias,canonical)=>{
    if(!alias||alias===canonical||!loadedSet.has(canonical))return;
    if(!validAliasPath(alias))return;
    if(!Object.prototype.hasOwnProperty.call(aliases,alias))aliases[alias]=canonical;
  };
  for(const entry of catalog){
    if(!loadedSet.has(entry.canonical))continue;
    const dispPath=entry.folder?`${entry.folder}/${entry.displayName}`:entry.displayName;
    const diskPath=entry.folder?`${entry.folder}/${entry.diskBase}`:entry.diskBase;
    register(dispPath,entry.canonical);
    if(diskPath!==dispPath)register(diskPath,entry.canonical);
  }
  return aliases;
}

export function resolveRenderAttachmentPlan(sourceText,store,extraAttachments=[],{projectId=''}={}){
  const real=realStore(store);
  const state=getRenderProjectTreeState(real,projectId);
  const scopedAttachments=getRenderProjectAttachments(real,projectId,extraAttachments);
  const catalog=buildRenderAttachmentCatalog(scopedAttachments,state,real?.current?.notes||[]);
  if(!catalog.length||!sourceText)return {attachmentPaths:[],managedPDFEntries:[],fileAliases:{}};
  const exactMap=new Map(),fallbackMap=new Map();
  const put=(map,key,rec)=>{const k=String(key||'').toLowerCase();if(k&&!map.has(k))map.set(k,rec);};
  const stripExt=name=>name.replace(/\.(?:png|jpe?g|pdf)$/i,'');
  for(const entry of catalog){
    const names=[...new Set([entry.displayName,entry.diskBase].filter(Boolean))];
    for(const name of names){
      const noExt=stripExt(name);
      const assignedPath=entry.folder?`${entry.folder}/${name}`:name;
      const assignedNoExt=entry.folder?`${entry.folder}/${noExt}`:noExt;
      put(exactMap,assignedPath,{entry,alias:assignedPath});
      put(exactMap,assignedNoExt,{entry,alias:assignedPath});
      put(exactMap,entry.canonical,{entry,alias:assignedPath});
      put(exactMap,'attachments/'+stripExt(entry.diskBase),{entry,alias:assignedPath});
      put(fallbackMap,'figures/'+name,{entry,alias:'figures/'+name});
      put(fallbackMap,'figures/'+noExt,{entry,alias:'figures/'+name});
      put(fallbackMap,name,{entry,alias:name});
      put(fallbackMap,noExt,{entry,alias:name});
    }
  }
  const src=stripTexComments(sourceText);
  const gpaths=extractGraphicsPaths(src);
  const targets=collectTexFigureTargets(src);
  const matchedEntries=new Map(),aliases={};
  const registerAlias=(alias,canonical)=>{
    if(!alias||alias===canonical||!validAliasPath(alias))return;
    if(!Object.prototype.hasOwnProperty.call(aliases,alias))aliases[alias]=canonical;
  };
  const accept=(hit,requestedPath='')=>{
    const {entry,alias}=hit;
    matchedEntries.set(entry.canonical,entry);
    const dispPath=entry.folder?`${entry.folder}/${entry.displayName}`:entry.displayName;
    const diskPath=entry.folder?`${entry.folder}/${entry.diskBase}`:entry.diskBase;
    registerAlias(dispPath,entry.canonical);
    if(diskPath!==dispPath)registerAlias(diskPath,entry.canonical);
    if(alias&&alias!==dispPath)registerAlias(alias,entry.canonical);
    if(requestedPath){
      const extMatch=entry.canonical.match(/\.(?:png|jpe?g|pdf)$/i);
      const hasExt=/\.(?:png|jpe?g|pdf)$/i.test(requestedPath);
      const exactReq=hasExt?requestedPath:(extMatch?requestedPath+extMatch[0].toLowerCase():'');
      if(exactReq)registerAlias(exactReq,entry.canonical);
    }
  };
  for(const rawTarget of targets){
    const lower=rawTarget.toLowerCase();
    let hit=exactMap.get(lower);
    let matchedReq=rawTarget;
    if(!hit&&gpaths.length){
      for(const dir of gpaths){
        const cand=`${dir}/${rawTarget}`;
        hit=exactMap.get(cand.toLowerCase())||fallbackMap.get(cand.toLowerCase());
        if(hit){matchedReq=cand;break;}
      }
    }
    if(!hit)hit=fallbackMap.get(lower);
    if(hit)accept(hit,matchedReq);
  }
  // Macro-path fallback: if a user defines e.g. \newcommand{\figdir}{images/ch1}
  // and invokes \includegraphics{\figdir/plot.png}, still include matching tree files.
  const srcLower=src.toLowerCase();
  for(const entry of catalog){
    if(matchedEntries.has(entry.canonical))continue;
    const names=[...new Set([entry.displayName,entry.diskBase].filter(Boolean))];
    const mentioned=names.some(name=>{
      const nl=name.toLowerCase();
      if(srcLower.includes(nl))return true;
      const stem=stripExt(nl);
      if(stem.length>=3&&new RegExp(`(?:[/{"'\\s]|\\\\[A-Za-z@]+/)${stem.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:\\.(?:png|jpe?g|pdf))?["'}\\s]`,'i').test(src))return true;
      return false;
    });
    if(mentioned)accept({entry,alias:''},'');
  }
  const attachmentPaths=[...matchedEntries.keys()];
  const managedPDFEntries=[...matchedEntries.values()]
    .filter(e=>e.documentId)
    .map(e=>({path:e.canonical,kind:'pdf',documentId:e.documentId}));
  return {attachmentPaths,managedPDFEntries,fileAliases:aliases};
}

export function resolveRenderAttachmentHints(sourceText,knownAttachments=[],treeState=null){
  const list=(knownAttachments||[]).map(a=>typeof a==='string'?{path:a,name:''}:(a?.path?{path:a.path,name:a.name||''}:null)).filter(Boolean);
  if(!list.length||!sourceText)return [];
  const state=treeState?normalizeRenderFileTreeState(treeState):null;
  const byExact=new Map(),byFallback=new Map();
  const put=(map,k,val)=>{const key=String(k||'').toLowerCase();if(key&&!map.has(key))map.set(key,val);};
  for(const item of list){
    const path=item.path;
    const lower=path.toLowerCase();
    const base=lower.replace(/^attachments\//,'');
    const disp=(state?.attachmentDisplayNames?.[path]||item.name||'').toLowerCase();
    const assigned=state&&Object.prototype.hasOwnProperty.call(state.fileFolders,'attachment:'+path)?state.fileFolders['attachment:'+path]:undefined;
    const folder=assigned!==undefined?normalizeTreeFolderPath(assigned).toLowerCase():'figures';
    for(const nm of new Set([base,disp].filter(Boolean))){
      const noExt=nm.replace(/\.(?:png|jpe?g|pdf)$/i,'');
      if(folder){
        put(byExact,folder+'/'+nm,path);
        put(byExact,folder+'/'+noExt,path);
      }else{
        put(byExact,nm,path);
        put(byExact,noExt,path);
      }
      put(byExact,lower,path);
      put(byExact,'attachments/'+base.replace(/\.(?:png|jpe?g|pdf)$/i,''),path);
      for(const key of ['figures/'+nm,'figures/'+noExt,nm,noExt])put(byFallback,key,path);
    }
  }
  const matched=new Set();
  const src=stripTexComments(sourceText);
  const gpaths=extractGraphicsPaths(src);
  for(const rawTarget of collectTexFigureTargets(src)){
    const target=rawTarget.toLowerCase();
    let hit=byExact.get(target);
    if(!hit&&gpaths.length){
      for(const dir of gpaths){
        const cand=`${dir.toLowerCase()}/${target}`;
        hit=byExact.get(cand)||byFallback.get(cand);
        if(hit)break;
      }
    }
    if(!hit)hit=byFallback.get(target);
    if(hit)matched.add(hit);
  }
  return [...matched];
}

export function resolveRenderSubfileByInput(inputTarget,store,activeNoteId,{projectId}={}){
  const real=realStore(store);
  const allNotes=real?.current?.notes||[];
  const activeObj=activeNoteId?allNotes.find(n=>n&&n.id===activeNoteId):null;
  const pid=projectId!==undefined?String(projectId||''):(activeObj?getNoteRenderProjectId(activeObj):'');
  const notes=allNotes.filter(n=>n&&n.kind==='render'&&n.id!==activeNoteId&&getNoteRenderProjectId(n)===pid);
  const state=getRenderProjectTreeState(real,pid);
  const raw=String(inputTarget??'').trim().replace(/\\/g,'/').replace(/^\/+|\/+$/g,'').replace(/^(?:work\/)?(?:texmf\/axiom-render\/)?/i,'');
  if(!raw)return null;
  const rawNoExt=raw.replace(/\.tex$/i,'').toLowerCase();
  const baseNoExt=(raw.split('/').pop()||'').replace(/\.tex$/i,'').toLowerCase();
  for(const note of notes){
    const dispTrim=renderNoteDisplayName(note).trim().replace(/\.tex$/i,'');
    const titleTrim=String(note.title||'').trim().replace(/\.tex$/i,'');
    const folderRaw=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    const folder=folderRaw.toLowerCase();
    const safeFolder=folderRaw?folderRaw.split('/').map(safeResourceSegment).join('/').toLowerCase():'';
    for(const cand of new Set([dispTrim,titleTrim].filter(Boolean))){
      const noExt=cand.toLowerCase();
      const safeTitle=safeResourceSegment(cand).toLowerCase();
      const fullNoExt=folder?`${folder}/${noExt}`:noExt;
      const safeFullNoExt=safeFolder?`${safeFolder}/${safeTitle}`:safeTitle;
      if(rawNoExt===fullNoExt||rawNoExt===safeFullNoExt||rawNoExt===noExt||rawNoExt===safeTitle)return note;
    }
  }
  return notes.find(n=>{
    const d=renderNoteDisplayName(n).trim().replace(/\.tex$/i,'');
    const t=String(n.title||'').trim().replace(/\.tex$/i,'');
    return d.toLowerCase()===baseNoExt||safeResourceSegment(d).toLowerCase()===baseNoExt||t.toLowerCase()===baseNoExt||safeResourceSegment(t).toLowerCase()===baseNoExt;
  })||null;
}

const SVG_NEW_FILE=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>`;
const SVG_NEW_FOLDER=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>`;
const SVG_UPLOAD=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`;
const SVG_SIDEBAR_COLLAPSE=`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><line x1="9" y1="3" x2="9" y2="21"/><polyline points="16 9 13 12 16 15"/></svg>`;
const SVG_SIDEBAR_TOGGLE=`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><line x1="9" y1="3" x2="9" y2="21"/></svg>`;
const SVG_FOLDER=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
const SVG_FILE_TEX=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
const SVG_FILE_IMAGE=`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;

export function createRenderFileTree({
  root,
  store,
  getActiveNoteId,
  getMode,
  onOpenNote,
  onCompileShowPdf,
  onOpenProjectFile,
  onInsertIntoEditor,
  getAttachments=()=>[],
  importAttachmentFile,
  onPersist,
  onCompile,
  onToast=()=>{},
}){
  const doc=root.ownerDocument||document;
  const styleHref=new URL('./render-file-tree.css',import.meta.url).href;
  if(!doc.querySelector('link[data-render-file-tree-style]')){
    const link=doc.createElement('link');
    link.rel='stylesheet';link.href=styleHref;link.dataset.renderFileTreeStyle='';
    doc.head.append(link);
  }

  const editorScroll=root.querySelector('[data-id="editor-scroll"]');
  const wrapper=doc.createElement('div');
  wrapper.className='render-workspace-body';
  wrapper.dataset.id='render-workspace-body';

  const reopenBar=doc.createElement('div');
  reopenBar.className='oft-reopen-bar';
  reopenBar.dataset.id='oft-reopen-bar';
  reopenBar.hidden=true;
  const reopenBtn=doc.createElement('button');
  reopenBtn.type='button';
  reopenBtn.className='oft-reopen-btn';
  reopenBtn.dataset.treeAction='expand-sidebar';
  reopenBtn.title='Expand file tree sidebar (Ctrl+\\)';
  reopenBtn.setAttribute('aria-label','Expand file tree sidebar');
  reopenBtn.innerHTML=SVG_SIDEBAR_TOGGLE;
  reopenBar.append(reopenBtn);

  const headerRow=root.querySelector('[data-id="note-header-row"], .note-header-row');
  let headerToggleBtn=null;
  if(headerRow){
    headerToggleBtn=doc.createElement('button');
    headerToggleBtn.type='button';
    headerToggleBtn.className='oft-header-toggle';
    headerToggleBtn.dataset.id='render-sidebar-toggle';
    headerToggleBtn.dataset.treeAction='toggle-sidebar';
    headerToggleBtn.innerHTML=SVG_SIDEBAR_TOGGLE;
    headerRow.prepend(headerToggleBtn);
  }

  const sidebar=doc.createElement('aside');
  sidebar.className='overleaf-file-tree';
  sidebar.dataset.id='overleaf-file-tree';
  sidebar.setAttribute('aria-label','Render project file tree');

  sidebar.innerHTML=`
    <div class="oft-header">
      <button type="button" class="oft-title-btn" data-tree-action="toggle-tree" title="Toggle file list">
        <span class="oft-caret">▾</span>
        <span>File tree</span>
      </button>
      <div class="oft-toolbar" role="toolbar" aria-label="File tree actions">
        <button type="button" class="oft-icon-btn" data-tree-action="new-file" title="New file (.tex, .sty, .cls, .bib)" aria-label="New file">${SVG_NEW_FILE}</button>
        <button type="button" class="oft-icon-btn" data-tree-action="new-folder" title="New folder" aria-label="New folder">${SVG_NEW_FOLDER}</button>
        <button type="button" class="oft-icon-btn" data-tree-action="upload-file" title="Upload files or figures (.tex, .sty, .bib, .png, .jpg, .pdf, .webp, .svg, .csv, .tikz)" aria-label="Upload file">${SVG_UPLOAD}</button>
        <button type="button" class="oft-icon-btn oft-close-btn" data-tree-action="collapse-sidebar" title="Collapse file tree sidebar (Ctrl+\\)" aria-label="Collapse file tree sidebar">${SVG_SIDEBAR_COLLAPSE}</button>
      </div>
    </div>
    <div class="oft-project-bar" data-tree-panel="project-bar" hidden></div>
    <form class="oft-inline-panel" data-tree-panel="inline-form" hidden></form>
    <div class="oft-tree-container" data-tree-panel="tree-scroll">
      <div class="oft-tree-root" data-tree-panel="tree-root" role="tree" aria-label="Project files and folders"></div>
    </div>
    <div class="oft-footer-bar">
      <span class="oft-footer-target" data-tree-panel="target-folder" title="Selected folder for new or uploaded files">Target: / (root)</span>
      <button type="button" class="oft-mini-btn" data-tree-action="clear-folder" title="Select root folder">Root</button>
    </div>
    <input type="file" data-tree-panel="upload-input" accept=".tex,.ltx,.sty,.cls,.bib,.bst,.png,.jpg,.jpeg,.webp,.bmp,.gif,.svg,.avif,.pdf,.csv,.dat,.tsv,.txt,.def,.cfg,.clo,.fd,.tikz,.pgf,.md" multiple hidden>
    <div class="oft-resizer" role="separator" aria-orientation="vertical" aria-label="Resize file tree sidebar" title="Drag to resize · Double-click to reset"></div>
  `;

  if(editorScroll&&editorScroll.parentNode){
    editorScroll.parentNode.insertBefore(wrapper,editorScroll);
    wrapper.append(reopenBar,sidebar,editorScroll);
  }

  let selectedFolder='';
  let pendingUploadFolder=null;
  let projectFilesCache=[];
  let disposed=false;
  let currentMode=getMode?.()||root.dataset.editorMode||'source';
  const events=new AbortController();

  const panel=name=>sidebar.querySelector(`[data-tree-panel="${name}"]`);
  const real=()=>realStore(store);
  const activeProjectId=()=>{
    const activeId=getActiveNoteId?.();
    if(!activeId)return '';
    const active=(real()?.current?.notes||[]).find(n=>n&&n.id===activeId);
    return active&&active.kind==='render'?getNoteRenderProjectId(active):'';
  };
  let lastProjectId=activeProjectId();
  const getGlobalTreePrefs=()=>{
    const r=real();
    r.current.settings=r.current.settings||{};
    r.current.settings.renderFileTree=normalizeRenderFileTreeState(r.current.settings.renderFileTree);
    return r.current.settings.renderFileTree;
  };
  const getTreeState=(pid=activeProjectId())=>getRenderProjectTreeState(real(),pid);
  const updateProjectTreeState=(pid,mutator)=>{
    const state=getRenderProjectTreeState(real(),pid);
    mutator(state);
    return writeRenderProjectTreeState(real(),pid,state);
  };
  const getScopedAttachments=(pid=activeProjectId())=>getRenderProjectAttachments(real(),pid,getAttachments());
  const syncProjectContext=()=>{
    const pid=activeProjectId();
    if(pid!==lastProjectId){
      lastProjectId=pid;
      selectedFolder='';
      pendingUploadFolder=null;
      closeInlineForm();
    }
    const bar=panel('project-bar');
    if(bar){
      const proj=pid?getRenderProject(real(),pid):null;
      bar.hidden=!proj;
      bar.textContent=proj?`Project: ${proj.name}`:'';
      bar.title=proj?`Isolated Render project: ${proj.name}`:'';
    }
    return pid;
  };
  const buildProjectScopedTexMeta=(rawName,pid,notes,{keepAnyAllowedExt=false}={})=>{
    let localName=String(rawName||'').normalize('NFC').replace(/[\[\]\r\n|]/g,' ').trim()||(keepAnyAllowedExt?'Uploaded.tex':'section.tex');
    if(keepAnyAllowedExt){
      if(/\.md$/i.test(localName))localName=localName.replace(/\.md$/i,'.tex');
      else if(!RENDER_TEXT_EXT_RE.test(localName))localName+='.tex';
    }else if(!/\.tex$/i.test(localName)){
      localName+='.tex';
    }
    const extMatch=keepAnyAllowedExt?localName.match(RENDER_TEXT_EXT_RE):localName.match(/\.tex$/i);
    const keepExt=extMatch?extMatch[0]:'.tex';
    if(localName.length>120)localName=localName.slice(0,Math.max(1,120-keepExt.length)).trimEnd()+keepExt;
    const scopedNotes=(notes||[]).filter(n=>n&&n.kind==='render'&&getNoteRenderProjectId(n)===pid);
    const scopedUsed=cand=>{
      const lc=cand.toLowerCase();
      return scopedNotes.some(n=>renderNoteDisplayName(n).toLowerCase()===lc||String(n.title||'').trim().normalize('NFC').toLowerCase()===lc);
    };
    const baseStem=localName.slice(0,localName.length-keepExt.length);
    let uniqueLocal=localName,localIdx=2;
    while(scopedUsed(uniqueLocal)){
      const suffix=`-${localIdx++}${keepExt}`;
      uniqueLocal=baseStem.slice(0,Math.max(1,120-suffix.length)).trimEnd()+suffix;
    }
    const vaultUsed=cand=>{
      const lc=cand.toLowerCase();
      return (notes||[]).some(n=>String(n?.title||'').trim().normalize('NFC').toLowerCase()===lc);
    };
    if(!vaultUsed(uniqueLocal))return {title:uniqueLocal,renderFileName:''};
    if(!pid){
      let unique=uniqueLocal,idx=2;
      while(vaultUsed(unique)){
        const suffix=`-${idx++}${keepExt}`;
        unique=baseStem.slice(0,Math.max(1,120-suffix.length)).trimEnd()+suffix;
      }
      return {title:unique,renderFileName:''};
    }
    const proj=getRenderProject(real(),pid);
    const projTag=String(proj?.name||pid).normalize('NFC').replace(/[\[\]\r\n|]/g,' ').trim().slice(0,32)||pid;
    const localStem=uniqueLocal.slice(0,uniqueLocal.length-keepExt.length);
    const taggedSuffix=` (${projTag})${keepExt}`;
    let vaultTitle=localStem.slice(0,Math.max(1,120-taggedSuffix.length)).trimEnd()+taggedSuffix;
    let vIdx=2;
    while(vaultUsed(vaultTitle)){
      const suffix=` (${projTag} ${vIdx++})${keepExt}`;
      vaultTitle=localStem.slice(0,Math.max(1,120-suffix.length)).trimEnd()+suffix;
    }
    return {title:vaultTitle,renderFileName:uniqueLocal};
  };
  const saveTreeState=()=>{
    if(typeof onPersist==='function')return onPersist()!==false;
    const r=real();
    return typeof r?.save==='function'?r.save('render-file-tree')!==false:true;
  };
  const snapshotTreeState=()=>{
    const r=real(),settings=r?.current?.settings;
    const hadTree=Boolean(settings&&Object.hasOwn(settings,'renderFileTree'));
    const tree=hadTree?structuredClone(settings.renderFileTree):undefined;
    const hadProjects=Boolean(settings&&Object.hasOwn(settings,'renderProjects'));
    const projects=hadProjects?structuredClone(settings.renderProjects):undefined;
    const hadMain=Boolean(settings&&Object.hasOwn(settings,'renderMainNoteId'));
    const mainId=hadMain?settings.renderMainNoteId:undefined;
    const noteMeta=new Map();
    for(const n of r?.current?.notes||[]){
      if(n&&n.kind==='render')noteMeta.set(n.id,{
        hadFolder:Object.hasOwn(n,'renderFolder'),folder:n.renderFolder,
        hadFileName:Object.hasOwn(n,'renderFileName'),fileName:n.renderFileName,
        hadProjectId:Object.hasOwn(n,'renderProjectId'),projectId:n.renderProjectId,
      });
    }
    return {hadTree,tree,hadProjects,projects,hadMain,mainId,noteMeta};
  };
  const restoreTreeState=snap=>{
    const r=real();if(!r?.current)return;
    r.current.settings=r.current.settings||{};
    if(snap.hadTree)r.current.settings.renderFileTree=snap.tree;
    else delete r.current.settings.renderFileTree;
    if(snap.hadProjects)r.current.settings.renderProjects=snap.projects;
    else delete r.current.settings.renderProjects;
    if(snap.hadMain)r.current.settings.renderMainNoteId=snap.mainId;
    else delete r.current.settings.renderMainNoteId;
    for(const n of r.current.notes||[]){
      const prev=snap.noteMeta.get(n.id);
      if(!prev)continue;
      if(prev.hadFolder)n.renderFolder=prev.folder;else delete n.renderFolder;
      if(prev.hadFileName)n.renderFileName=prev.fileName;else delete n.renderFileName;
      if(prev.hadProjectId)n.renderProjectId=prev.projectId;else delete n.renderProjectId;
    }
  };

  // Per-pane independent collapse & width state initialized from persisted vault defaults
  let paneSidebarCollapsed=getGlobalTreePrefs().sidebarCollapsed;
  let paneSidebarWidth=getGlobalTreePrefs().sidebarWidth;
  sidebar.style.setProperty('--oft-width',`${paneSidebarWidth}px`);

  function updateHeaderToggleState(){
    if(!headerToggleBtn)return;
    const expanded=!paneSidebarCollapsed;
    headerToggleBtn.setAttribute('aria-expanded',String(expanded));
    headerToggleBtn.setAttribute('aria-pressed',String(expanded));
    const label=expanded?'Collapse file tree sidebar (Ctrl+\\)':'Expand file tree sidebar (Ctrl+\\)';
    headerToggleBtn.title=label;
    headerToggleBtn.setAttribute('aria-label',label);
  }

  function setSidebarCollapsed(next,{persistChoice=true}={}){
    paneSidebarCollapsed=Boolean(next);
    if(persistChoice){
      const prefs=getGlobalTreePrefs();
      prefs.sidebarCollapsed=paneSidebarCollapsed;
    }
    syncVisibility();
    if(persistChoice)saveTreeState();
  }

  function syncVisibility(modeOverride){
    const m=modeOverride||getMode?.()||root.dataset.editorMode||currentMode||'source';
    currentMode=m;
    wrapper.dataset.editorMode=m;
    if(m==='pdf'){
      sidebar.hidden=true;
      reopenBar.hidden=true;
      if(headerToggleBtn)headerToggleBtn.hidden=true;
      return false;
    }
    const prefs=getGlobalTreePrefs();
    sidebar.hidden=paneSidebarCollapsed;
    // Option 2A: 0 px dead vertical rail when header toggle button is present
    reopenBar.hidden=headerToggleBtn?true:!paneSidebarCollapsed;
    if(headerToggleBtn){
      headerToggleBtn.hidden=false;
      updateHeaderToggleState();
    }
    sidebar.classList.toggle('is-tree-collapsed',prefs.treeCollapsed);
    return true;
  }

  function updateTargetFolderLabel(overrideText=''){
    const label=panel('target-folder');
    if(!label)return;
    if(overrideText){label.textContent=overrideText;return;}
    label.textContent=selectedFolder?`Folder: ${selectedFolder}`:'Target: / (root)';
  }

  function isExternalFileDrag(dataTransfer){
    if(!dataTransfer)return false;
    if(dataTransfer.types){
      const types=Array.from(dataTransfer.types);
      if(types.includes('application/x-axiom-tree-item'))return false;
      if(types.includes('Files'))return true;
    }
    if(dataTransfer.files&&dataTransfer.files.length>0)return true;
    if(dataTransfer.items){
      for(const item of Array.from(dataTransfer.items)){
        if(item?.kind==='file')return true;
      }
    }
    return false;
  }

  let renderedItemKeys=new Set();

  function isSupportedTreeDrag(dataTransfer){
    if(isExternalFileDrag(dataTransfer))return true;
    if(!dataTransfer?.types)return false;
    const types=Array.from(dataTransfer.types);
    if(!types.includes('application/x-axiom-tree-item'))return false;
    if(activeInternalTreeDrag){
      const curToken=String(real()?.info?.token||'');
      if(activeInternalTreeDrag.token!==curToken||activeInternalTreeDrag.projectId!==activeProjectId())return false;
    }
    return true;
  }

  function getInternalDragKey(dataTransfer){
    if(!dataTransfer?.getData)return '';
    const key=String(dataTransfer.getData('application/x-axiom-tree-item')||'');
    if(!isValidTreeItemKey(key))return '';
    const rawScope=String(dataTransfer.getData('application/x-axiom-tree-scope')||'');
    if(rawScope){
      try{
        const scope=JSON.parse(rawScope);
        if(String(scope?.token||'')!==String(real()?.info?.token||''))return '';
        if(String(scope?.projectId||'')!==activeProjectId())return '';
      }catch{return '';}
    }
    if(!renderedItemKeys.has(key))return '';
    return key;
  }

  const captureContext=()=>({token:real()?.info?.token,pid:activeProjectId()});
  const contextAlive=ctx=>!disposed&&real()?.info?.token===ctx.token&&activeProjectId()===ctx.pid;

  async function moveInternalItemToFolder(key,targetFolder){
    const ctx=captureContext();
    if(!key||!contextAlive(ctx))return false;
    const pid=ctx.pid;
    const snap=snapshotTreeState();
    if(!assignFileToRenderFolder(store,key,targetFolder,{projectId:pid})){
      restoreTreeState(snap);
      return false;
    }
    if(!saveTreeState()){
      restoreTreeState(snap);
      onToast(real()?.error||'Could not move this file. Your vault is unchanged.');
      await refresh();
      return false;
    }
    await refresh();
    if(!contextAlive(ctx))return false;
    onCompile?.();
    return true;
  }

  async function transcodeImageFileToPng(file){
    const rawName=String(file?.name||'figure');
    const stem=rawName.replace(/\.[^.]+$/,'')||'figure';
    const pngName=stem+'.png';
    if(typeof document==='undefined'||typeof URL==='undefined'||typeof URL.createObjectURL!=='function'){
      throw new Error(`Cannot convert ${rawName} to PNG in this environment.`);
    }
    let bitmap=null,img=null,objectUrl='';
    try{
      let width=0,height=0,source=null;
      if(typeof createImageBitmap==='function'&&!/\.svg$/i.test(rawName)){
        try{bitmap=await createImageBitmap(file);width=bitmap.width;height=bitmap.height;source=bitmap;}catch{bitmap=null;}
      }
      if(!source){
        objectUrl=URL.createObjectURL(file);
        img=await new Promise((resolve,reject)=>{
          const el=new Image();
          el.onload=()=>resolve(el);
          el.onerror=()=>reject(new Error(`Could not decode image ${rawName}.`));
          el.src=objectUrl;
        });
        width=img.naturalWidth||img.width||0;
        height=img.naturalHeight||img.height||0;
        source=img;
      }
      if(!width||!height)throw new Error(`Could not read dimensions of ${rawName}.`);
      const maxDim=8192;
      const scale=Math.max(width,height)>maxDim?maxDim/Math.max(width,height):1;
      const canvas=doc.createElement('canvas');
      canvas.width=Math.max(1,Math.round(width*scale));
      canvas.height=Math.max(1,Math.round(height*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('Canvas 2D context is unavailable to convert images.');
      ctx.drawImage(source,0,0,canvas.width,canvas.height);
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error(`Could not encode ${rawName} as PNG.`)),'image/png'));
      return new File([blob],pngName,{type:'image/png'});
    }finally{
      try{bitmap?.close?.();}catch{}
      if(objectUrl)try{URL.revokeObjectURL(objectUrl);}catch{}
    }
  }

  async function extractDroppedEntries(dataTransfer,{isAlive=()=>!disposed}={}){
    if(!isAlive())return [];
    const MAX_DROP_FILES=200,MAX_DROP_DEPTH=8;
    const items=dataTransfer?.items?Array.from(dataTransfer.items):[];
    const hasWebkitEntries=items.some(item=>typeof item?.webkitGetAsEntry==='function'&&item.webkitGetAsEntry());
    if(hasWebkitEntries){
      const collected=[];
      const readAllDirEntries=reader=>new Promise((resolve,reject)=>{
        const batch=[];
        const step=()=>{
          if(!isAlive()){resolve([]);return;}
          reader.readEntries(chunk=>{
            if(!isAlive()){resolve([]);return;}
            if(!chunk||!chunk.length){resolve(batch);return;}
            batch.push(...chunk);
            if(batch.length>=MAX_DROP_FILES){resolve(batch);return;}
            step();
          },reject);
        };
        step();
      });
      const walkEntry=async(entry,relFolder,depth)=>{
        if(!entry||!isAlive()||collected.length>=MAX_DROP_FILES||depth>MAX_DROP_DEPTH)return;
        if(entry.isFile){
          const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));
          if(!isAlive())return;
          if(file)collected.push({file,relFolder});
        }else if(entry.isDirectory){
          const seg=normalizeTreeFolderPath(entry.name);
          if(!seg)return;
          const nextFolder=relFolder?`${relFolder}/${seg}`:seg;
          const reader=entry.createReader();
          const children=await readAllDirEntries(reader);
          if(!isAlive())return;
          if(!children.length)collected.push({emptyFolder:nextFolder});
          for(const child of children){
            if(!isAlive()||collected.length>=MAX_DROP_FILES)break;
            await walkEntry(child,nextFolder,depth+1);
          }
        }
      };
      const roots=items.map(item=>item?.webkitGetAsEntry?.()).filter(Boolean);
      for(const entry of roots){
        if(!isAlive()||collected.length>=MAX_DROP_FILES)break;
        try{await walkEntry(entry,'',0);}catch{}
      }
      if(!isAlive())return [];
      if(collected.length)return collected;
    }
    if(!isAlive())return [];
    return [...(dataTransfer?.files||[])].slice(0,MAX_DROP_FILES).map(file=>({file,relFolder:''}));
  }

  async function importFilesIntoFolder(entries,baseFolder,{explicitRoot=false,ctx=captureContext()}={}){
    if(!entries?.length||!contextAlive(ctx))return;
    const pid=ctx.pid;
    const isAlive=()=>contextAlive(ctx);
    const normBase=normalizeTreeFolderPath(baseFolder);
    let uploaded=0,foldersCreated=0;
    const snap=snapshotTreeState(),addedTexNotes=[],rejectedNames=[];
    let estimatedVaultLen=typeof real().serializedLength==='number'&&real().serializedLength>0?real().serializedLength:JSON.stringify(real().current).length;
    for(const entry of entries){
      if(!isAlive())break;
      if(entry.emptyFolder){
        const fullFolder=normalizeTreeFolderPath(normBase?`${normBase}/${entry.emptyFolder}`:entry.emptyFolder);
        if(fullFolder){createRenderFolder(store,fullFolder,{projectId:pid});foldersCreated++;}
        continue;
      }
      const file=entry.file;
      if(!file)continue;
      const subRel=normalizeTreeFolderPath(entry.relFolder||'');
      const targetFolder=normalizeTreeFolderPath(normBase&&subRel?`${normBase}/${subRel}`:(normBase||subRel));
      try{
        const rawName=String(file.name||'').normalize('NFC').trim();
        const dot=rawName.lastIndexOf('.');
        const ext=dot>0?rawName.slice(dot+1).toLowerCase():'';
        if(PROJECT_FILE_EXT.has(ext)){
          if(typeof file.size==='number'&&file.size>MAX_PROJECT_FILE_BYTES)throw new Error('Each project file must be no larger than 2 MiB.');
          const text=await file.text();
          if(!isAlive())break;
          const saved=pid
            ?saveRenderProjectFile(store,pid,{name:rawName,source:text,defaultExt:ext,save:false})
            :await saveVaultProjectFile(store,{name:rawName,source:text,defaultExt:ext});
          if(!isAlive())break;
          if(targetFolder)assignFileToRenderFolder(store,'project:'+saved.file.name,targetFolder,{projectId:pid});
          estimatedVaultLen+=text.length+256;
          uploaded++;
        }else if((DIRECT_IMAGE_EXT.has(ext)||TRANSCODABLE_IMAGE_EXT.has(ext))&&importAttachmentFile){
          let uploadFile=file;
          let desiredName=rawName;
          if(TRANSCODABLE_IMAGE_EXT.has(ext)){
            uploadFile=await transcodeImageFileToPng(file);
            if(!isAlive())break;
            desiredName=uploadFile.name;
          }
          const imported=await importAttachmentFile(uploadFile);
          if(!isAlive())break;
          const attPath=imported?.path||(imported?.noteId?`attachments/embed-${imported.noteId}.pdf`:'');
          if(attPath){
            const finalFolder=targetFolder||(explicitRoot?'':'figures');
            const cleanDisp=normalizeAttachmentDisplayName(desiredName);
            const diskBase=attPath.split('/').pop()||'';
            const dispName=cleanDisp&&cleanDisp!==diskBase?cleanDisp:'';
            if(pid){
              registerRenderProjectAttachment(store,pid,attPath,{folder:finalFolder,displayName:dispName});
            }else{
              assignFileToRenderFolder(store,'attachment:'+attPath,finalFolder,{projectId:''});
              if(dispName)setRenderAttachmentDisplayName(store,attPath,dispName,{projectId:''});
            }
            uploaded++;
          }
        }else if(ALLOWED_TEXT_UPLOAD_EXT.has(ext)||!ext){
          if(typeof file.size==='number'&&file.size>MAX_VAULT)throw new Error('This file is too large for this vault.');
          const text=await file.text();
          if(!isAlive())break;
          if(/\u0000/.test(text.slice(0,4096))){rejectedNames.push(rawName||'file');continue;}
          const limitErr=sourceLimitError(text);
          if(limitErr)throw new Error(limitErr);
          const notes=real().current.notes;
          if(notes.length>=MAX_NOTES)throw new Error('The 10,000-note limit has been reached.');
          const {title,renderFileName}=buildProjectScopedTexMeta(rawName,pid,notes,{keepAnyAllowedExt:true});
          const created={
            id:uid(),title,source:text,kind:'render',updatedAt:now(),
            ...(pid?{renderProjectId:pid}:{}),
            ...(renderFileName?{renderFileName}:{}),
            ...(targetFolder?{renderFolder:targetFolder}:{}),
          };
          const createdJsonLen=JSON.stringify(created).length+64;
          notes.push(created);
          if(estimatedVaultLen+createdJsonLen>MAX_VAULT-2*1024*1024){
            const exactLen=JSON.stringify(real().current).length;
            estimatedVaultLen=exactLen;
            if(exactLen>MAX_VAULT){
              notes.pop();
              throw new Error('This vault is full. Move or delete some notes before uploading more files.');
            }
          }else{
            estimatedVaultLen+=createdJsonLen;
          }
          if(targetFolder)assignFileToRenderFolder(store,'note:'+created.id,targetFolder,{projectId:pid});
          addedTexNotes.push(created);
          uploaded++;
        }else{
          rejectedNames.push(rawName||'file');
        }
      }catch(err){
        if(isAlive())onToast(err.message||String(err));
      }
    }
    if(!isAlive()){
      if((addedTexNotes.length||uploaded||foldersCreated)&&real()?.info?.token===ctx.token){
        const notes=real()?.current?.notes;
        if(Array.isArray(notes)){
          for(const created of addedTexNotes){const at=notes.indexOf(created);if(at>=0)notes.splice(at,1);}
        }
        restoreTreeState(snap);
      }
      return;
    }
    if(uploaded||foldersCreated){
      if(normBase){
        updateProjectTreeState(pid,s=>{s.collapsedFolders=s.collapsedFolders.filter(p=>p!==normBase);});
        selectedFolder=normBase;
      }
      if(!saveTreeState()){
        const notes=real().current.notes;
        for(const created of addedTexNotes){const at=notes.indexOf(created);if(at>=0)notes.splice(at,1);}
        restoreTreeState(snap);
        real().notify?.('note-create-rollback');
        onToast(real().error||'Could not save the imported files. Your vault is unchanged.');
        return;
      }
      const lastTex=addedTexNotes.at(-1);
      if(lastTex)onOpenNote?.(lastTex.id);
      await refresh();
      if(!isAlive())return;
      onCompile?.();
      const dest=normBase?` to ${normBase}`:(explicitRoot?' to / (root)':'');
      const rejectNote=rejectedNames.length?` (skipped unsupported: ${rejectedNames.slice(0,3).join(', ')}${rejectedNames.length>3?'…':''})`:'';
      onToast(`Added ${uploaded} file${uploaded===1?'':'s'}${dest}.${rejectNote}`);
    }else if(rejectedNames.length&&isAlive()){
      onToast(`Unsupported file type (${rejectedNames.slice(0,3).join(', ')}). Supported: .tex, .sty, .cls, .bib, .png, .jpg, .webp, .svg, .pdf, .csv, .dat, .tikz, .txt.`);
    }
  }

  function closeInlineForm(){
    const form=panel('inline-form');
    if(!form)return;
    form.hidden=true;
    form.replaceChildren();
  }

  function openNewFileForm(defaultFolder=selectedFolder,defaultKind='subtex'){
    const form=panel('inline-form');if(!form)return;
    const openCtx=captureContext();
    const pid=openCtx.pid;
    const state=getTreeState(pid);
    form.hidden=false;
    form.innerHTML=`
      <div class="oft-inline-title"><span>New file</span><button type="button" class="oft-mini-btn" data-form-cancel>×</button></div>
      <label>File type
        <select name="kind">
          <option value="subtex">LaTeX sub-file (.tex for \\input)</option>
          <option value="fulltex">Full LaTeX document (.tex)</option>
          <option value="sty">Style file (.sty)</option>
          <option value="cls">Document class (.cls)</option>
          <option value="bib">Bibliography (.bib)</option>
        </select>
      </label>
      <label>Folder
        <select name="folder">
          <option value="">/ (root)</option>
        </select>
      </label>
      <label>File name
        <input name="filename" type="text" maxlength="100" spellcheck="false" autocomplete="off" placeholder="e.g. 2.1.method.tex or custom.sty">
      </label>
      <div class="oft-inline-actions">
        <button type="button" class="oft-btn" data-form-cancel>Cancel</button>
        <button type="submit" class="oft-btn oft-btn-primary">Create</button>
      </div>
    `;
    const kindSelect=form.querySelector('select[name="kind"]');
    const folderSelect=form.querySelector('select[name="folder"]');
    const nameInput=form.querySelector('input[name="filename"]');
    kindSelect.value=defaultKind;
    for(const f of state.folders){
      const opt=doc.createElement('option');opt.value=f;opt.textContent=f;
      folderSelect.append(opt);
    }
    folderSelect.value=state.folders.includes(defaultFolder)?defaultFolder:'';
    const updatePlaceholder=()=>{
      const k=kindSelect.value;
      nameInput.placeholder=k==='sty'?'mystyle.sty':k==='cls'?'myclass.cls':k==='bib'?'references.bib':k==='fulltex'?'main.tex':'2.1.section.tex';
      if(!nameInput.value.trim()){
        nameInput.value=k==='sty'?'mystyle.sty':k==='cls'?'myclass.cls':k==='bib'?'references.bib':k==='fulltex'?'document.tex':'section.tex';
        nameInput.select();
      }
    };
    kindSelect.onchange=()=>{nameInput.value='';updatePlaceholder();};
    updatePlaceholder();
    form.querySelectorAll('[data-form-cancel]').forEach(btn=>btn.onclick=closeInlineForm);
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!contextAlive(openCtx)){closeInlineForm();return;}
      const kind=kindSelect.value;
      const folder=normalizeTreeFolderPath(folderSelect.value);
      let rawName=nameInput.value.normalize('NFC').trim();
      if(!rawName){onToast('Enter a file name.');return;}
      try{
        if(kind==='sty'||kind==='cls'||kind==='bib'){
          if(!/\.[A-Za-z0-9]+$/.test(rawName))rawName+='.'+kind;
          const initialSource=kind==='sty'?styleFileTemplate(rawName):kind==='cls'?`\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{${rawName.replace(/\.cls$/i,'')}}[Custom class]\n\\LoadClass{article}\n`:'@article{sample2026,\n  author = {Author Name},\n  title = {Article Title},\n  journal = {Journal},\n  year = {2026}\n}\n';
          if(pid){
            const snap=snapshotTreeState();
            const saved=saveRenderProjectFile(store,pid,{name:rawName,source:initialSource,defaultExt:kind,save:false});
            if(folder)assignFileToRenderFolder(store,'project:'+saved.file.name,folder,{projectId:pid});
            if(!saveTreeState()){
              restoreTreeState(snap);
              onToast(real().error||'Could not save the new file. Your vault is unchanged.');
              return;
            }
            closeInlineForm();
            await refresh();
            if(!contextAlive(openCtx))return;
            onCompile?.();
            onToast(`Created ${saved.file.name}${folder?' in '+folder:''}.`);
            onOpenProjectFile?.(saved.file.name);
            return;
          }
          const saved=await saveVaultProjectFile(store,{name:rawName,source:initialSource,defaultExt:kind});
          if(!contextAlive(openCtx))return;
          if(folder)assignFileToRenderFolder(store,'project:'+saved.file.name,folder,{projectId:''});
          saveTreeState();
          closeInlineForm();
          await refresh();
          if(!contextAlive(openCtx))return;
          onCompile?.();
          onToast(`Created ${saved.file.name}${folder?' in '+folder:''}.`);
          onOpenProjectFile?.(saved.file.name);
          return;
        }
        const r=real(),notes=r.current.notes;
        if(notes.length>=MAX_NOTES){onToast('The 10,000-note limit has been reached.');return;}
        if(!/\.tex$/i.test(rawName))rawName+='.tex';
        if(/[\[\]\r\n|]/.test(rawName)||(pid&&/[\\/:]/.test(rawName))){onToast('Use a file name without brackets, slashes, or |.');return;}
        if(rawName.length>120){onToast('Use a file name of at most 120 characters.');return;}
        const {title,renderFileName}=buildProjectScopedTexMeta(rawName,pid,notes);
        const displayName=renderFileName||title;
        const initialSource=kind==='fulltex'?RENDER_TEMPLATE:`% ${displayName}\n\\subsection{${displayName.replace(/\.tex$/i,'')}}\nWrite your section content here.\n`;
        const snap=snapshotTreeState();
        const note={
          id:uid(),title,source:initialSource,kind:'render',updatedAt:now(),
          ...(pid?{renderProjectId:pid}:{}),
          ...(renderFileName?{renderFileName}:{}),
          ...(folder?{renderFolder:folder}:{}),
        };
        notes.push(note);
        if(folder)assignFileToRenderFolder(store,'note:'+note.id,folder,{projectId:pid});
        if(JSON.stringify(r.current).length>MAX_VAULT||!saveTreeState()){
          const at=notes.indexOf(note);if(at>=0)notes.splice(at,1);
          restoreTreeState(snap);
          r.notify?.('note-create-rollback');
          onToast(r.error||'Could not save the new file. Your vault is unchanged.');
          return;
        }
        closeInlineForm();
        await refresh();
        if(!contextAlive(openCtx))return;
        onOpenNote?.(note.id);
        onToast(`Created ${displayName}${folder?' in '+folder:''}.`);
      }catch(err){
        if(contextAlive(openCtx))onToast(err.message||String(err));
      }
    };
    nameInput.focus();nameInput.select();
  }

  function openNewFolderForm(defaultParent=selectedFolder){
    const form=panel('inline-form');if(!form)return;
    const openCtx=captureContext();
    const pid=openCtx.pid;
    const state=getTreeState(pid);
    form.hidden=false;
    form.innerHTML=`
      <div class="oft-inline-title"><span>New folder</span><button type="button" class="oft-mini-btn" data-form-cancel>×</button></div>
      <label>Parent folder
        <select name="parent">
          <option value="">/ (root)</option>
        </select>
      </label>
      <label>Folder name
        <input name="foldername" type="text" maxlength="80" spellcheck="false" autocomplete="off" placeholder="e.g. 1. Introduction or figures">
      </label>
      <div class="oft-inline-actions">
        <button type="button" class="oft-btn" data-preset-folders title="Create standard LaTeX paper folders (1. Introduction, 2. Methodology, …, figures)">+ Paper folders</button>
        <button type="button" class="oft-btn" data-form-cancel>Cancel</button>
        <button type="submit" class="oft-btn oft-btn-primary">Create</button>
      </div>
    `;
    const parentSelect=form.querySelector('select[name="parent"]');
    const folderInput=form.querySelector('input[name="foldername"]');
    for(const f of state.folders){
      const opt=doc.createElement('option');opt.value=f;opt.textContent=f;
      parentSelect.append(opt);
    }
    parentSelect.value=state.folders.includes(defaultParent)?defaultParent:'';
    form.querySelectorAll('[data-form-cancel]').forEach(btn=>btn.onclick=closeInlineForm);
    form.querySelector('[data-preset-folders]').onclick=async()=>{
      if(!contextAlive(openCtx)){closeInlineForm();return;}
      const snap=snapshotTreeState();
      for(const preset of ['1. Introduction','2. Methodology','3. Experimental Setup','4. Results and Discussion','5. Conclusion','figures']){
        createRenderFolder(store,preset,{projectId:pid});
      }
      if(!saveTreeState()){restoreTreeState(snap);onToast(real().error||'Could not save the new folders. Your vault is unchanged.');return;}
      closeInlineForm();await refresh();
      if(!contextAlive(openCtx))return;
      onToast('Created standard paper folders.');
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!contextAlive(openCtx)){closeInlineForm();return;}
      const parent=normalizeTreeFolderPath(parentSelect.value);
      const name=folderInput.value.normalize('NFC').trim();
      if(!name){onToast('Enter a folder name.');return;}
      const snap=snapshotTreeState(),prevSelected=selectedFolder;
      try{
        const full=createRenderFolder(store,parent?`${parent}/${name}`:name,{projectId:pid});
        if(!saveTreeState()){restoreTreeState(snap);selectedFolder=prevSelected;onToast(real().error||'Could not save the new folder. Your vault is unchanged.');return;}
        selectedFolder=full;
        updateTargetFolderLabel();
        closeInlineForm();
        await refresh();
      }catch(err){
        restoreTreeState(snap);selectedFolder=prevSelected;
        if(contextAlive(openCtx))onToast(err.message||String(err));
      }
    };
    folderInput.focus();
  }

  function openMoveOrRenameForm(item){
    const form=panel('inline-form');if(!form)return;
    const openCtx=captureContext();
    const pid=openCtx.pid;
    const state=getTreeState(pid);
    form.hidden=false;
    const canRename=item.kind==='tex'||item.kind==='folder';
    form.innerHTML=`
      <div class="oft-inline-title"><span data-form-title></span><button type="button" class="oft-mini-btn" data-form-cancel>×</button></div>
      ${canRename?`<label>Name<input name="newname" type="text" maxlength="100" spellcheck="false" autocomplete="off"></label>`:''}
      ${item.kind!=='folder'?`<label>Folder<select name="folder"><option value="">/ (root)</option></select></label>`:''}
      <div class="oft-inline-actions">
        <button type="button" class="oft-btn" data-form-cancel>Cancel</button>
        <button type="submit" class="oft-btn oft-btn-primary">Save</button>
      </div>
    `;
    const titleEl=form.querySelector('[data-form-title]');
    if(titleEl)titleEl.textContent=item.kind==='folder'?'Rename folder':'Manage '+item.name;
    const nameInput=form.querySelector('input[name="newname"]');
    if(nameInput)nameInput.value=item.kind==='folder'?item.path:(item.note?.renderFileName||item.title);
    const folderSelect=form.querySelector('select[name="folder"]');
    if(folderSelect){
      for(const f of state.folders){
        const opt=doc.createElement('option');opt.value=f;opt.textContent=f;
        folderSelect.append(opt);
      }
      folderSelect.value=state.folders.includes(item.folder)?item.folder:'';
    }
    form.querySelectorAll('[data-form-cancel]').forEach(btn=>btn.onclick=closeInlineForm);
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!contextAlive(openCtx)){closeInlineForm();return;}
      try{
        const r=real();
        if(item.kind==='folder'){
          const snap=snapshotTreeState(),prevSelected=selectedFolder;
          const nextPath=nameInput.value.trim();
          const updated=renameRenderFolder(store,item.path,nextPath,{attachments:getScopedAttachments(pid),projectId:pid});
          if(!saveTreeState()){
            restoreTreeState(snap);selectedFolder=prevSelected;updateTargetFolderLabel();
            onToast(r.error||'Could not save the renamed folder. Your vault is unchanged.');
            return;
          }
          if(selectedFolder===item.path||selectedFolder.startsWith(item.path+'/')){
            selectedFolder=updated?updated+selectedFolder.slice(item.path.length):'';
            updateTargetFolderLabel();
          }
        }else{
          const notes=r.current.notes||[];
          if(item.kind==='tex'&&!notes.includes(item.note)){closeInlineForm();return;}
          const nextFolder=normalizeTreeFolderPath(folderSelect.value);
          let renameTarget=null,nextRenderFileName=undefined;
          if(item.kind==='tex'&&nameInput){
            const nextName=nameInput.value.normalize('NFC').trim();
            if(!nextName||nextName.length>120||/[\[\]\r\n|]/.test(nextName)||(pid&&/[\\/:]/.test(nextName))){
              onToast('Choose a valid file name without brackets, slashes, line breaks, or | (at most 120 characters).');
              return;
            }
            const curDisplay=item.note.renderFileName||item.note.title;
            if(nextName!==curDisplay){
              const nextKey=nextName.toLowerCase();
              if(pid){
                const projDup=notes.some(n=>n.id!==item.note.id&&n.kind==='render'&&getNoteRenderProjectId(n)===pid&&(
                  String(n.renderFileName||n.title||'').trim().normalize('NFC').toLowerCase()===nextKey||
                  renderNoteDisplayName(n).toLowerCase()===formatTexDisplayName(nextName).toLowerCase()
                ));
                if(projDup){
                  onToast('A file with that name already exists in this project. Choose a unique name.');
                  return;
                }
                const vaultDup=notes.some(n=>n.id!==item.note.id&&String(n.title||'').trim().normalize('NFC').toLowerCase()===nextKey);
                if(!vaultDup){
                  renameTarget=nextName;
                  nextRenderFileName='';
                }else{
                  const proj=getRenderProject(r,pid);
                  const projTag=String(proj?.name||pid).normalize('NFC').replace(/[\[\]\r\n|]/g,' ').trim().slice(0,32)||pid;
                  const extMatch=nextName.match(RENDER_TEXT_EXT_RE);
                  const keepExt=extMatch?extMatch[0]:'';
                  const stem=keepExt?nextName.slice(0,nextName.length-keepExt.length):nextName;
                  const taggedSuffix=` (${projTag})${keepExt}`;
                  let cand=stem.slice(0,Math.max(1,120-taggedSuffix.length)).trimEnd()+taggedSuffix;
                  let vIdx=2;
                  while(notes.some(n=>n.id!==item.note.id&&String(n.title||'').trim().normalize('NFC').toLowerCase()===cand.toLowerCase())){
                    const suf=` (${projTag} ${vIdx++})${keepExt}`;
                    cand=stem.slice(0,Math.max(1,120-suf.length)).trimEnd()+suf;
                  }
                  renameTarget=cand;
                  nextRenderFileName=nextName;
                }
              }else{
                const dup=notes.some(n=>n.id!==item.note.id&&String(n.title||'').trim().normalize('NFC').toLowerCase()===nextKey);
                if(dup){
                  onToast('A document or note with that name already exists. Choose a unique name.');
                  return;
                }
                renameTarget=nextName;
              }
            }
          }
          const snap=snapshotTreeState(),touched=[];
          if(renameTarget!==null){
            const oldTitle=item.note.title,oldDisplay=item.note.renderFileName||item.note.title,ts=now();
            for(const note of notes){
              const next=rewriteCalloutLinks(note,source=>renameWikiLinks(source,oldTitle,renameTarget));
              if(note.id!==item.note.id&&next.source===note.source&&JSON.stringify(next.frameCallouts)===JSON.stringify(note.frameCallouts))continue;
              touched.push({note,previous:structuredClone(note)});
              Object.assign(note,next,{updatedAt:ts});
            }
            item.note.title=renameTarget;
            if(nextRenderFileName!==undefined){
              if(nextRenderFileName)item.note.renderFileName=nextRenderFileName;
              else delete item.note.renderFileName;
            }
            item.note.updatedAt=ts;
            if(pid){
              const proj=ensureRenderProject(r,pid);
              const nextDisplay=nextRenderFileName||renameTarget;
              if(proj&&proj.mainNoteId===item.note.id&&(proj.name===oldDisplay||proj.name===oldTitle)){
                proj.name=nextDisplay;
              }
            }
          }
          assignFileToRenderFolder(store,item.key,nextFolder,{projectId:pid});
          if(JSON.stringify(r.current).length>MAX_VAULT||!saveTreeState()){
            for(const {note,previous} of touched){
              for(const k of Object.keys(note))if(!(k in previous))delete note[k];
              Object.assign(note,previous);
            }
            restoreTreeState(snap);
            if(touched.length)r.notify?.('note-rename-rollback');
            onToast(r.error||'Could not save changes. The original name, folder, and links are kept.');
            return;
          }
        }
        closeInlineForm();await refresh();if(!contextAlive(openCtx))return;onCompile?.();
      }catch(err){
        if(contextAlive(openCtx))onToast(err.message||String(err));
      }
    };
    (nameInput||folderSelect)?.focus();
  }

  function texInputReference(item){
    const rawStem=item.ext==='tex'?item.name.replace(/\.tex$/i,'').trim():item.name.trim();
    const stemSafe=rawStem&&!/[{}\\%#$~^]/.test(rawStem)?rawStem:safeResourceSegment(rawStem);
    const folderSafe=item.folder&&!/[{}\\%#$~^]/.test(item.folder)?item.folder:(item.folder?item.folder.split('/').map(safeResourceSegment).join('/'):'');
    return folderSafe?`${folderSafe}/${stemSafe}`:stemSafe;
  }

  function insertReferenceForItem(item){
    if(item.kind==='tex'){
      const ref=texInputReference(item);
      if(['csv','dat','tsv','txt'].includes(item.ext)){
        const safeRef=/\s/.test(ref)?`"${ref}"`:ref;
        onInsertIntoEditor?.(safeRef);
        onToast(`Inserted path ${ref}`);
      }else{
        onInsertIntoEditor?.(`\\input{${ref}}`);
        onToast(`Inserted \\input{${ref}}`);
      }
    }else if(item.kind==='project'){
      if(item.ext==='sty'){
        onInsertIntoEditor?.(`\\usepackage{${item.name.replace(/\.sty$/i,'')}}`);
      }else{
        const usage=projectFileUsage(item.name);
        onInsertIntoEditor?.(usage.code);
      }
    }else if(item.kind==='attachment'){
      const rawRef=item.folder?`${item.folder}/${item.name}`:item.name;
      const imgRef=/\s/.test(rawRef)?`"${rawRef}"`:rawRef;
      onInsertIntoEditor?.(`\\includegraphics[width=0.8\\linewidth]{${imgRef}}`);
      onToast(`Inserted \\includegraphics{${imgRef}}`);
    }
  }

  function renderFolderNode(folderNode,renderCtx=null){
    const group=doc.createElement('div');
    group.className='oft-folder-group';
    group.dataset.folderPath=folderNode.path;

    const row=doc.createElement('div');
    row.className='oft-row oft-folder-row'+(selectedFolder===folderNode.path?' is-selected-folder':'');
    row.setAttribute('role','treeitem');
    row.setAttribute('aria-expanded',String(!folderNode.collapsed));
    row.dataset.folderPath=folderNode.path;

    const chevron=doc.createElement('span');
    chevron.className='oft-chevron';
    chevron.textContent=folderNode.collapsed?'▸':'▾';

    const icon=doc.createElement('span');
    icon.className='oft-icon oft-folder-icon';
    icon.innerHTML=SVG_FOLDER;

    const label=doc.createElement('span');
    label.className='oft-label';
    label.textContent=folderNode.name;
    label.title=folderNode.path;

    const actions=doc.createElement('span');
    actions.className='oft-row-actions';

    const addBtn=doc.createElement('button');
    addBtn.type='button';addBtn.className='oft-mini-btn';addBtn.textContent='+';
    addBtn.title=`New file in ${folderNode.name}`;
    addBtn.onclick=e=>{e.stopPropagation();selectedFolder=folderNode.path;updateTargetFolderLabel();openNewFileForm(folderNode.path);};

    const uploadBtn=doc.createElement('button');
    uploadBtn.type='button';uploadBtn.className='oft-mini-btn';uploadBtn.textContent='↑';
    uploadBtn.dataset.folderUpload=folderNode.path;
    uploadBtn.title=`Upload files or figures into ${folderNode.name}`;
    uploadBtn.setAttribute('aria-label',`Upload files into ${folderNode.name}`);
    uploadBtn.onclick=e=>{
      e.stopPropagation();
      selectedFolder=folderNode.path;
      pendingUploadFolder=folderNode.path;
      updateTargetFolderLabel();
      panel('upload-input')?.click();
    };

    const editBtn=doc.createElement('button');
    editBtn.type='button';editBtn.className='oft-mini-btn';editBtn.textContent='✎';
    editBtn.title=`Rename folder ${folderNode.name}`;
    editBtn.onclick=e=>{e.stopPropagation();openMoveOrRenameForm({kind:'folder',path:folderNode.path,name:folderNode.name});};

    const delBtn=doc.createElement('button');
    delBtn.type='button';delBtn.className='oft-mini-btn';delBtn.textContent='×';
    delBtn.title=`Remove folder ${folderNode.name} (files move to root)`;
    delBtn.onclick=async e=>{
      e.stopPropagation();
      const pid=activeProjectId();
      const snap=snapshotTreeState(),prevSelected=selectedFolder;
      deleteRenderFolder(store,folderNode.path,{attachments:getScopedAttachments(pid),projectId:pid});
      if(selectedFolder===folderNode.path||selectedFolder.startsWith(folderNode.path+'/'))selectedFolder='';
      if(!saveTreeState()){
        restoreTreeState(snap);selectedFolder=prevSelected;updateTargetFolderLabel();
        onToast(real().error||'Could not remove the folder. Your vault is unchanged.');
        return;
      }
      updateTargetFolderLabel();await refresh();
    };

    actions.append(addBtn,editBtn,delBtn,uploadBtn);
    row.append(chevron,icon,label,actions);

    const children=doc.createElement('div');
    children.className='oft-children';
    children.hidden=folderNode.collapsed;

    row.onclick=()=>{
      const pid=activeProjectId();
      updateProjectTreeState(pid,s=>{
        const idx=s.collapsedFolders.indexOf(folderNode.path);
        if(idx>=0)s.collapsedFolders.splice(idx,1);
        else s.collapsedFolders.push(folderNode.path);
      });
      selectedFolder=folderNode.path;
      updateTargetFolderLabel();
      saveTreeState();
      void refresh();
    };

    const clearDropHighlight=()=>{
      row.classList.remove('is-drag-over');
      updateTargetFolderLabel();
    };
    const handleFolderDrop=async e=>{
      e.preventDefault();
      e.stopPropagation();
      clearDropHighlight();
      activeInternalTreeDrag=null;
      const ctx=captureContext();
      if(!contextAlive(ctx))return;
      if(isExternalFileDrag(e.dataTransfer)){
        const dropped=await extractDroppedEntries(e.dataTransfer,{isAlive:()=>contextAlive(ctx)});
        if(!contextAlive(ctx)||!dropped.length)return;
        await importFilesIntoFolder(dropped,folderNode.path,{explicitRoot:false,ctx});
        return;
      }
      const key=getInternalDragKey(e.dataTransfer);
      if(key)await moveInternalItemToFolder(key,folderNode.path);
    };
    row.addEventListener('dragover',e=>{
      if(!isSupportedTreeDrag(e.dataTransfer))return;
      e.preventDefault();
      e.stopPropagation();
      if(e.dataTransfer)e.dataTransfer.dropEffect=isExternalFileDrag(e.dataTransfer)?'copy':'move';
      row.classList.add('is-drag-over');
      updateTargetFolderLabel(`Drop into ${folderNode.path}/`);
    });
    row.addEventListener('dragleave',e=>{
      if(!e.relatedTarget||!row.contains(e.relatedTarget))clearDropHighlight();
    });
    row.addEventListener('drop',handleFolderDrop);
    children.addEventListener('dragover',e=>{
      if(e.target!==children||!isSupportedTreeDrag(e.dataTransfer))return;
      e.preventDefault();
      e.stopPropagation();
      if(e.dataTransfer)e.dataTransfer.dropEffect=isExternalFileDrag(e.dataTransfer)?'copy':'move';
      row.classList.add('is-drag-over');
      updateTargetFolderLabel(`Drop into ${folderNode.path}/`);
    });
    children.addEventListener('dragleave',e=>{
      if(e.target===children&&(!e.relatedTarget||!children.contains(e.relatedTarget)))clearDropHighlight();
    });
    children.addEventListener('drop',async e=>{
      if(e.target!==children)return;
      await handleFolderDrop(e);
    });

    for(const sub of folderNode.folders)children.append(renderFolderNode(sub,renderCtx));
    for(const file of folderNode.files)children.append(renderFileNode(file,renderCtx));

    group.append(row,children);
    return group;
  }

  function renderFileNode(item,renderCtx=null){
    const activeId=renderCtx?renderCtx.activeId:getActiveNoteId?.();
    const isActive=item.kind==='tex'&&item.id===activeId;
    const row=doc.createElement('div');
    row.className='oft-row oft-file-row'+(isActive?' is-active':'');
    row.setAttribute('role','treeitem');
    row.dataset.itemKey=item.key;
    row.dataset.fileKind=item.kind;
    row.dataset.fileExt=item.ext;
    row.draggable=true;

    row.addEventListener('dragstart',e=>{
      const token=String(real()?.info?.token||'');
      const projectId=activeProjectId();
      activeInternalTreeDrag={key:item.key,token,projectId,owner:events};
      if(e.dataTransfer){
        e.dataTransfer.effectAllowed='move';
        e.dataTransfer.setData('application/x-axiom-tree-item',item.key);
        e.dataTransfer.setData('application/x-axiom-tree-scope',JSON.stringify({token,projectId}));
      }
    });
    row.addEventListener('dragover',e=>{
      if(!isSupportedTreeDrag(e.dataTransfer))return;
      e.preventDefault();
      e.stopPropagation();
      if(e.dataTransfer)e.dataTransfer.dropEffect=isExternalFileDrag(e.dataTransfer)?'copy':'move';
      row.classList.add('is-drag-over');
      updateTargetFolderLabel(item.folder?`Drop into ${item.folder}/`:'Drop into / (root)');
    });
    row.addEventListener('dragleave',e=>{
      if(!e.relatedTarget||!row.contains(e.relatedTarget)){
        row.classList.remove('is-drag-over');
        updateTargetFolderLabel();
      }
    });
    row.addEventListener('drop',async e=>{
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove('is-drag-over');
      updateTargetFolderLabel();
      activeInternalTreeDrag=null;
      const ctx=captureContext();
      if(!contextAlive(ctx))return;
      if(isExternalFileDrag(e.dataTransfer)){
        const dropped=await extractDroppedEntries(e.dataTransfer,{isAlive:()=>contextAlive(ctx)});
        if(!contextAlive(ctx)||!dropped.length)return;
        await importFilesIntoFolder(dropped,item.folder||'',{explicitRoot:!item.folder,ctx});
        return;
      }
      const key=getInternalDragKey(e.dataTransfer);
      if(key&&key!==item.key)await moveInternalItemToFolder(key,item.folder||'');
    });

    const spacer=doc.createElement('span');
    spacer.className='oft-file-spacer';

    const icon=doc.createElement('span');
    icon.className='oft-icon oft-file-icon';
    icon.innerHTML=item.kind==='attachment'&&item.ext!=='pdf'?SVG_FILE_IMAGE:SVG_FILE_TEX;

    const label=doc.createElement('span');
    label.className='oft-label';
    label.textContent=item.name;
    label.title=item.folder?`${item.folder}/${item.name}`:item.name;

    const projectRenderCount=renderCtx?renderCtx.projectRenderCount:(real().current.notes||[]).filter(n=>n&&n.kind==='render'&&getNoteRenderProjectId(n)===activeProjectId()).length;
    const mainRootId=renderCtx?renderCtx.mainRootId:(projectRenderCount>1?(resolveRenderRootNote(store,null,{projectId:activeProjectId()})?.id||null):null);
    const isFullTex=item.kind==='tex'&&cachedHasDocumentClass(item.note);
    const isMainTex=item.kind==='tex'&&!!mainRootId&&mainRootId===item.id;
    let mainBadge=null;
    if(isMainTex){
      mainBadge=doc.createElement('span');
      mainBadge.className='oft-main-badge';
      mainBadge.textContent='MAIN';
      mainBadge.title='Main root .tex document compiled for sub-files';
    }

    const actions=doc.createElement('span');
    actions.className='oft-row-actions';

    if(isFullTex&&projectRenderCount>1&&!isMainTex){
      const mainBtn=doc.createElement('button');
      mainBtn.type='button';mainBtn.className='oft-mini-btn';mainBtn.textContent='★';
      mainBtn.title=`Set ${item.name} as main project document`;
      mainBtn.onclick=async e=>{
        e.stopPropagation();
        const ctx=captureContext();
        if(!contextAlive(ctx))return;
        setRenderMainNoteId(store,item.id,{projectId:ctx.pid});
        saveTreeState();
        await refresh();
        if(!contextAlive(ctx))return;
        onCompile?.();
        onToast(`Set ${item.name} as main document.`);
      };
      actions.append(mainBtn);
    }

    if(!(item.kind==='tex'&&isActive)){
      const insertBtn=doc.createElement('button');
      insertBtn.type='button';insertBtn.className='oft-mini-btn';insertBtn.textContent='↪';
      insertBtn.title=item.kind==='tex'?`Insert \\input{${texInputReference(item)}}`:item.ext==='sty'?`Insert \\usepackage{${item.name.replace(/\.sty$/i,'')}}`:item.kind==='attachment'?'Insert \\includegraphics':'Insert reference';
      insertBtn.onclick=e=>{e.stopPropagation();insertReferenceForItem(item);};
      actions.append(insertBtn);
    }

    const moveBtn=doc.createElement('button');
    moveBtn.type='button';moveBtn.className='oft-mini-btn';moveBtn.textContent='✎';
    moveBtn.title=`Move or rename ${item.name}`;
    moveBtn.onclick=e=>{e.stopPropagation();openMoveOrRenameForm(item);};
    actions.append(moveBtn);

    if(item.kind==='tex'){
      const renderCount=projectRenderCount;
      if(renderCount>1){
        const delBtn=doc.createElement('button');
        delBtn.type='button';delBtn.className='oft-mini-btn';delBtn.textContent='×';
        delBtn.title=`Delete ${item.name}`;
        delBtn.onclick=async e=>{
          e.stopPropagation();
          const ctx=captureContext();
          if(!contextAlive(ctx))return;
          const r=real();
          const curPid=ctx.pid;
          const snap=snapshotTreeState();
          const tx=deleteNoteTransaction(r.current,item.id,{emptyId:uid()});
          if(!tx)return;
          if(curPid){
            const proj=ensureRenderProject(r,curPid);
            if(proj&&proj.mainNoteId===item.id){
              const fallbackMain=resolveRenderRootNote(r,null,{projectId:curPid});
              proj.mainNoteId=fallbackMain?.id||'';
            }
          }else if(r.current.settings?.renderMainNoteId===item.id){
            delete r.current.settings.renderMainNoteId;
          }
          updateProjectTreeState(curPid,s=>{delete s.fileFolders[item.key];});
          if(!saveTreeState()){
            undoNoteDeletion(r.current,tx);
            r.current.activeId=tx.activeId;
            restoreTreeState(snap);
            r.notify?.('note-delete-rollback');
            onToast(r.error||'Could not delete the file. Your document and links are kept.');
            return;
          }
          if(getActiveNoteId?.()===item.id){
            const next=(r.current.notes||[]).find(n=>n.kind==='render'&&getNoteRenderProjectId(n)===curPid)
              ||(r.current.notes||[]).find(n=>n.kind==='render');
            if(next)onOpenNote?.(next.id);
          }
          await refresh();
          if(!contextAlive(ctx))return;
          onCompile?.();
        };
        actions.append(delBtn);
      }
    }else if(item.kind==='project'){
      const delBtn=doc.createElement('button');
      delBtn.type='button';delBtn.className='oft-mini-btn';delBtn.textContent='×';
      delBtn.title=`Delete ${item.name}`;
      delBtn.onclick=async e=>{
        e.stopPropagation();
        const ctx=captureContext();
        if(!contextAlive(ctx))return;
        const curPid=ctx.pid;
        try{
          if(curPid){
            const snap=snapshotTreeState();
            deleteRenderProjectFile(store,curPid,{name:item.name,save:false});
            if(!saveTreeState()){
              restoreTreeState(snap);
              onToast(real().error||'Could not delete the file. Your vault is unchanged.');
              return;
            }
            await refresh();
            if(!contextAlive(ctx))return;
            onCompile?.();
            return;
          }
          await deleteVaultProjectFile(store,{name:item.name});
          if(!contextAlive(ctx))return;
          updateProjectTreeState('',s=>{delete s.fileFolders[item.key];});
          saveTreeState();
          await refresh();
          if(!contextAlive(ctx))return;
          onCompile?.();
        }catch(err){if(contextAlive(ctx))onToast(err.message||String(err));}
      };
      actions.append(delBtn);
    }

    if(mainBadge)row.append(spacer,icon,label,mainBadge,actions);
    else row.append(spacer,icon,label,actions);

    row.onclick=()=>{
      if(item.folder)selectedFolder=item.folder;
      updateTargetFolderLabel();
      if(item.kind==='tex')onOpenNote?.(item.id);
      else if(item.kind==='project')onOpenProjectFile?.(item.name);
      else if(item.kind==='attachment')insertReferenceForItem(item);
    };
    if(item.kind==='tex'){
      row.ondblclick=e=>{
        if(e.target?.closest?.('.oft-row-actions'))return;
        e.preventDefault();
        if(item.folder){selectedFolder=item.folder;updateTargetFolderLabel();}
        onOpenNote?.(item.id);
        onCompileShowPdf?.(item.id);
      };
    }

    return row;
  }

  async function refresh(){
    if(disposed)return;
    const token=real()?.info?.token;
    const pid=syncProjectContext();
    syncVisibility();
    if(pid){
      projectFilesCache=listRenderProjectFiles(real(),pid).files||[];
    }else{
      try{
        const listed=await listVaultProjectFiles(store);
        if(disposed||real()?.info?.token!==token||activeProjectId()!==pid)return;
        projectFilesCache=listed.files||[];
      }catch{
        if(disposed||real()?.info?.token!==token||activeProjectId()!==pid)return;
        projectFilesCache=[];
      }
    }
    if(disposed||real()?.info?.token!==token||activeProjectId()!==pid)return;
    const state=getTreeState(pid);
    syncVisibility();

    const tree=buildRenderFileTree({
      notes:real().current.notes,
      projectFiles:projectFilesCache,
      attachments:getScopedAttachments(pid),
      treeState:state,
      projectId:pid,
    });
    renderedItemKeys=new Set(tree.items.map(it=>it.key));

    const treeRoot=panel('tree-root');
    if(!treeRoot)return;
    const projectRenderCount=(real().current.notes||[]).filter(n=>n&&n.kind==='render'&&getNoteRenderProjectId(n)===pid).length;
    const mainRootId=projectRenderCount>1?(resolveRenderRootNote(store,null,{projectId:pid})?.id||null):null;
    const renderCtx={activeId:getActiveNoteId?.(),projectRenderCount,mainRootId};
    const frag=doc.createDocumentFragment();
    for(const folderNode of tree.root.folders)frag.append(renderFolderNode(folderNode,renderCtx));
    for(const fileNode of tree.root.files)frag.append(renderFileNode(fileNode,renderCtx));
    treeRoot.replaceChildren(frag);
    updateTargetFolderLabel();
  }

  sidebar.addEventListener('click',e=>{
    const btn=e.target.closest('[data-tree-action]');
    if(!btn)return;
    const action=btn.dataset.treeAction;
    if(action==='toggle-tree'){
      const prefs=getGlobalTreePrefs();
      prefs.treeCollapsed=!prefs.treeCollapsed;
      sidebar.classList.toggle('is-tree-collapsed',prefs.treeCollapsed);
      saveTreeState();
    }else if(action==='collapse-sidebar'){
      setSidebarCollapsed(true);
    }else if(action==='new-file'){
      openNewFileForm(selectedFolder);
    }else if(action==='new-folder'){
      openNewFolderForm(selectedFolder);
    }else if(action==='upload-file'){
      pendingUploadFolder=selectedFolder;
      panel('upload-input')?.click();
    }else if(action==='clear-folder'){
      selectedFolder='';
      updateTargetFolderLabel();
      void refresh();
    }
  },{signal:events.signal});

  reopenBtn.addEventListener('click',()=>{
    setSidebarCollapsed(false);
  },{signal:events.signal});

  headerToggleBtn?.addEventListener('click',()=>{
    setSidebarCollapsed(!paneSidebarCollapsed);
  },{signal:events.signal});

  // AltGr-safe Ctrl+\ shortcut scoped strictly to this Render pane (Live & Source modes only)
  root.addEventListener('keydown',e=>{
    if(currentMode==='pdf'||e.isComposing)return;
    if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey)return;
    if(e.code!=='Backslash')return;
    if(e.target?.closest?.('dialog,.modal-backdrop'))return;
    e.preventDefault();
    e.stopPropagation();
    setSidebarCollapsed(!paneSidebarCollapsed);
  },{signal:events.signal});

  const resizer=sidebar.querySelector('.oft-resizer');
  let resizeRaf=0;
  let pendingWidth=paneSidebarWidth;
  if(resizer){
    resizer.addEventListener('dblclick',()=>{
      paneSidebarWidth=226;
      pendingWidth=226;
      sidebar.style.setProperty('--oft-width','226px');
      const prefs=getGlobalTreePrefs();
      prefs.sidebarWidth=226;
      saveTreeState();
    },{signal:events.signal});
    resizer.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      e.preventDefault();
      const startX=e.clientX;
      const startWidth=Math.round(sidebar.getBoundingClientRect?.().width||paneSidebarWidth||226);
      pendingWidth=startWidth;
      let moved=false;
      sidebar.classList.add('is-resizing');
      resizer.setPointerCapture?.(e.pointerId);
      const onMove=ev=>{
        const next=Math.round(Math.max(160,Math.min(340,startWidth+(ev.clientX-startX))));
        if(next===pendingWidth)return;
        moved=true;
        pendingWidth=next;
        if(!resizeRaf){
          resizeRaf=requestAnimationFrame(()=>{
            resizeRaf=0;
            paneSidebarWidth=pendingWidth;
            sidebar.style.setProperty('--oft-width',`${paneSidebarWidth}px`);
          });
        }
      };
      const onEnd=()=>{
        resizer.removeEventListener('pointermove',onMove);
        resizer.removeEventListener('pointerup',onEnd);
        resizer.removeEventListener('pointercancel',onEnd);
        sidebar.classList.remove('is-resizing');
        if(resizeRaf){cancelAnimationFrame(resizeRaf);resizeRaf=0;}
        paneSidebarWidth=pendingWidth;
        sidebar.style.setProperty('--oft-width',`${paneSidebarWidth}px`);
        if(moved){
          const prefs=getGlobalTreePrefs();
          prefs.sidebarWidth=paneSidebarWidth;
          saveTreeState();
        }
      };
      resizer.addEventListener('pointermove',onMove,{signal:events.signal});
      resizer.addEventListener('pointerup',onEnd,{signal:events.signal});
      resizer.addEventListener('pointercancel',onEnd,{signal:events.signal});
    },{signal:events.signal});
  }

  const uploadInput=panel('upload-input');
  uploadInput?.addEventListener('change',async()=>{
    const ctx=captureContext();
    const files=[...(uploadInput.files||[])];
    uploadInput.value='';
    const targetFolder=pendingUploadFolder!==null?pendingUploadFolder:selectedFolder;
    pendingUploadFolder=null;
    if(!files.length||!contextAlive(ctx))return;
    await importFilesIntoFolder(
      files.map(file=>({file,relFolder:''})),
      targetFolder,
      {explicitRoot:targetFolder==='',ctx}
    );
  },{signal:events.signal});

  const treeScroll=panel('tree-scroll');
  treeScroll?.addEventListener('dragover',e=>{
    if(!isSupportedTreeDrag(e.dataTransfer))return;
    e.preventDefault();
    e.stopPropagation();
    if(e.dataTransfer)e.dataTransfer.dropEffect=isExternalFileDrag(e.dataTransfer)?'copy':'move';
    treeScroll.classList.add('is-drag-over');
    updateTargetFolderLabel('Drop into / (root)');
  },{signal:events.signal});
  treeScroll?.addEventListener('dragleave',e=>{
    if(!e.relatedTarget||!treeScroll.contains(e.relatedTarget)){
      treeScroll.classList.remove('is-drag-over');
      updateTargetFolderLabel();
    }
  },{signal:events.signal});
  treeScroll?.addEventListener('drop',async e=>{
    e.preventDefault();
    e.stopPropagation();
    treeScroll.classList.remove('is-drag-over');
    updateTargetFolderLabel();
    activeInternalTreeDrag=null;
    const ctx=captureContext();
    if(!contextAlive(ctx))return;
    if(isExternalFileDrag(e.dataTransfer)){
      const dropped=await extractDroppedEntries(e.dataTransfer,{isAlive:()=>contextAlive(ctx)});
      if(!contextAlive(ctx)||!dropped.length)return;
      await importFilesIntoFolder(dropped,'',{explicitRoot:true,ctx});
      return;
    }
    const key=getInternalDragKey(e.dataTransfer);
    if(key)await moveInternalItemToFolder(key,'');
  },{signal:events.signal});
  sidebar.addEventListener('dragend',()=>{
    activeInternalTreeDrag=null;
    sidebar.querySelectorAll('.is-drag-over').forEach(el=>el.classList.remove('is-drag-over'));
    updateTargetFolderLabel();
  },{signal:events.signal});

  syncVisibility();
  void refresh();

  return {
    refresh,
    setMode(nextMode){syncVisibility(nextMode);},
    setSidebarCollapsed,
    isSidebarCollapsed:()=>paneSidebarCollapsed,
    getSidebarWidth:()=>paneSidebarWidth,
    openNewFile:(folder=selectedFolder,kind='subtex')=>openNewFileForm(folder,kind),
    openNewFolder:(parent=selectedFolder)=>openNewFolderForm(parent),
    destroy(){
      disposed=true;
      if(activeInternalTreeDrag?.owner===events)activeInternalTreeDrag=null;
      if(resizeRaf){cancelAnimationFrame(resizeRaf);resizeRaf=0;}
      events.abort();
      headerToggleBtn?.remove();
      if(editorScroll&&wrapper.parentNode){
        wrapper.parentNode.insertBefore(editorScroll,wrapper);
      }
      wrapper.remove();
    },
  };
}
