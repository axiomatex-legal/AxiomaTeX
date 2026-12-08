import {uid,now,MAX_NOTES,MAX_VAULT,toBase64,attachmentPaths} from './vault-store.mjs';
import {sourceLimitError} from './document-limits.mjs';
import {extractDocumentBody,hasDocumentClass} from './core.mjs';
import {RENDER_TEMPLATE} from './render-document.mjs';
import {listVaultProjectFiles,saveVaultProjectFile,deleteVaultProjectFile,styleFileTemplate,includeStyleFileInNote,projectFileUsage} from './project-files.mjs';
import {deleteNoteTransaction} from './workspace-model.mjs';

const realStore=store=>store.realStore||store;
const naturalCompare=(a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:'base'});
const MANAGED_PDF_PATH_RE=/^attachments\/embed-([A-Za-z0-9_-]{1,100})\.pdf$/;
const VALID_RASTER_PATH_RE=/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i;
const stripTexComments=src=>String(src??'').replace(/((?:^|[^\\])(?:\\\\)*)%[^\r\n]*/g,'$1');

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
      if(typeof k!=='string'||k.length>160)continue;
      const folder=normalizeTreeFolderPath(v);
      if(folder)fileFolders[k]=folder;
      else if(k.startsWith('attachment:')&&typeof v==='string'&&/^[\s/\\]*$/.test(v))fileFolders[k]='';
    }
  }
  const folders=ensureFolderHierarchy([...(Array.isArray(obj.folders)?obj.folders:[]),...Object.values(fileFolders)]);
  const collapsedFolders=Array.isArray(obj.collapsedFolders)?obj.collapsedFolders.map(normalizeTreeFolderPath).filter(Boolean):[];
  const rawWidth=Number(obj.sidebarWidth);
  const sidebarWidth=Number.isFinite(rawWidth)&&rawWidth>0?Math.max(160,Math.min(340,Math.round(rawWidth))):226;
  return {
    folders,
    fileFolders,
    collapsedFolders:[...new Set(collapsedFolders)],
    sidebarCollapsed:obj.sidebarCollapsed===true,
    treeCollapsed:obj.treeCollapsed===true,
    sidebarWidth,
  };
}

export function renderTreeManagedPDFs(store){
  const real=realStore(store);
  if(!real?.current)return [];
  const state=normalizeRenderFileTreeState(real.current.settings?.renderFileTree);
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
  return /\.tex$/i.test(trimmed)?trimmed:`${trimmed}.tex`;
}

export function buildRenderFileTree({notes=[],projectFiles=[],attachments=[],treeState={}}={}){
  const state=normalizeRenderFileTreeState(treeState);
  const folderSet=new Set(state.folders);
  const items=[];

  const renderNotes=(notes||[]).filter(n=>n&&n.kind==='render');
  for(const note of renderNotes){
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    if(folder){
      const parts=folder.split('/');
      for(let i=1;i<=parts.length;i++)folderSet.add(parts.slice(0,i).join('/'));
    }
    items.push({
      key:'note:'+note.id,
      id:note.id,
      kind:'tex',
      ext:'tex',
      name:formatTexDisplayName(note.title),
      title:note.title,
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
    const baseName=entry.displayName||(pdfNote?(pdfNote.pdfDocument?.fileName||(String(pdfNote.title||'document').trim().replace(/\.pdf$/i,'')+'.pdf')):(rawPath.split('/').pop()||rawPath));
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

export function assignFileToRenderFolder(store,itemKey,folderPath){
  const real=realStore(store);if(!real?.current)return false;
  real.current.settings=real.current.settings||{};
  const state=normalizeRenderFileTreeState(real.current.settings.renderFileTree);
  const norm=normalizeTreeFolderPath(folderPath);
  if(norm){
    state.fileFolders[itemKey]=norm;
    state.folders=ensureFolderHierarchy([...state.folders,norm]);
  }else{
    delete state.fileFolders[itemKey];
    if(itemKey.startsWith('attachment:'))state.fileFolders[itemKey]='';
  }
  if(itemKey.startsWith('note:')){
    const noteId=itemKey.slice(5);
    const note=real.current.notes.find(n=>n.id===noteId);
    if(note){
      if(norm)note.renderFolder=norm;
      else delete note.renderFolder;
    }
  }
  real.current.settings.renderFileTree=state;
  return true;
}

export function createRenderFolder(store,folderPath){
  const real=realStore(store);if(!real?.current)return null;
  const norm=normalizeTreeFolderPath(folderPath);
  if(!norm)throw Error('Enter a valid folder name without special path characters.');
  real.current.settings=real.current.settings||{};
  const state=normalizeRenderFileTreeState(real.current.settings.renderFileTree);
  state.folders=ensureFolderHierarchy([...state.folders,norm]);
  state.collapsedFolders=state.collapsedFolders.filter(p=>p!==norm);
  real.current.settings.renderFileTree=state;
  return norm;
}

function knownAttachmentPaths(real,extraAttachments=[]){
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

export function renameRenderFolder(store,oldPath,newPath,{attachments}={}){
  const real=realStore(store);if(!real?.current)return null;
  const from=normalizeTreeFolderPath(oldPath),to=normalizeTreeFolderPath(newPath);
  if(!from||!to)throw Error('Enter a valid folder name.');
  if(from===to)return to;
  real.current.settings=real.current.settings||{};
  const state=normalizeRenderFileTreeState(real.current.settings.renderFileTree);
  const remap=p=>p===from?to:p.startsWith(from+'/')?to+p.slice(from.length):p;
  state.collapsedFolders=[...new Set(state.collapsedFolders.map(remap))];
  for(const [k,v] of Object.entries(state.fileFolders)){
    state.fileFolders[k]=remap(v);
  }
  if(from==='figures'){
    for(const p of knownAttachmentPaths(real,attachments)){
      const key='attachment:'+p;
      if(state.fileFolders[key]===undefined)state.fileFolders[key]=to;
    }
  }
  state.folders=ensureFolderHierarchy([...state.folders.map(remap),...Object.values(state.fileFolders)]);
  for(const note of real.current.notes||[]){
    if(note.renderFolder)note.renderFolder=remap(note.renderFolder);
  }
  real.current.settings.renderFileTree=state;
  return to;
}

export function deleteRenderFolder(store,folderPath,{attachments}={}){
  const real=realStore(store);if(!real?.current)return false;
  const target=normalizeTreeFolderPath(folderPath);
  if(!target)return false;
  real.current.settings=real.current.settings||{};
  const state=normalizeRenderFileTreeState(real.current.settings.renderFileTree);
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
    for(const p of knownAttachmentPaths(real,attachments)){
      const key='attachment:'+p;
      if(state.fileFolders[key]===undefined)state.fileFolders[key]='';
    }
  }
  for(const note of real.current.notes||[]){
    if(note.renderFolder&&matches(note.renderFolder))delete note.renderFolder;
  }
  real.current.settings.renderFileTree=state;
  return true;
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
  const title=String(note.title||''),source=String(note.source||'');
  const cached=noteHashCache.get(note);
  if(cached&&cached.id===note.id&&cached.title===title&&cached.folder===folder&&cached.source===source)return cached.hex;
  const h=[2166136261,0x9e3779b9];
  hashStep(h,note.id+'\0'+title+'\0'+folder+'\0'+source+'\0');
  const hex=(h[0]>>>0).toString(16).padStart(8,'0')+(h[1]>>>0).toString(16).padStart(8,'0');
  noteHashCache.set(note,{id:note.id,title,folder,source,hex});
  return hex;
}

export function renderTreeRevision(store){
  const real=realStore(store);
  if(!real?.current)return '';
  const settings=real.current.settings||{};
  const state=normalizeRenderFileTreeState(settings.renderFileTree);
  const h=[2166136261,0x9e3779b9];
  hashStep(h,settings.renderMainNoteId||'');
  for(const note of real.current.notes||[]){
    if(!note||note.kind!=='render')continue;
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    hashStep(h,renderNoteEntryHash(note,folder));
  }
  for(const [k,v] of Object.entries(state.fileFolders)){
    if(k.startsWith('project:'))hashStep(h,k+'='+v+'\0');
  }
  return (h[0]>>>0).toString(16).padStart(8,'0')+(h[1]>>>0).toString(16).padStart(8,'0');
}

/** Structural revision for the Render file tree UI: omits note body source so
 * ordinary keystrokes inside a .tex document never trigger redundant sidebar
 * IPC/DOM refreshes unless titles, folders, main-file status, or files change. */
export function renderTreeStructureRevision(store){
  const real=realStore(store);
  if(!real?.current)return '';
  const settings=real.current.settings||{};
  const state=normalizeRenderFileTreeState(settings.renderFileTree);
  const h=[2166136261,0x9e3779b9];
  hashStep(h,settings.renderMainNoteId||'');
  for(const folder of state.folders)hashStep(h,'f:'+folder+'\0');
  for(const note of real.current.notes||[]){
    if(!note||note.kind!=='render')continue;
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    const hasClass=typeof note.source==='string'&&note.source.includes('\\documentclass')?'1':'0';
    hashStep(h,note.id+'\0'+String(note.title||'')+'\0'+folder+'\0'+hasClass+'\0');
  }
  for(const [k,v] of Object.entries(state.fileFolders)){
    if(!k.startsWith('note:'))hashStep(h,k+'='+v+'\0');
  }
  return (h[0]>>>0).toString(16).padStart(8,'0')+(h[1]>>>0).toString(16).padStart(8,'0');
}

export function setRenderMainNoteId(store,noteId){
  const real=realStore(store);if(!real?.current)return false;
  real.current.settings=real.current.settings||{};
  if(noteId)real.current.settings.renderMainNoteId=String(noteId);
  else delete real.current.settings.renderMainNoteId;
  return true;
}

export function resolveRenderRootNote(store,activeNote=null){
  const real=realStore(store);
  const renderNotes=(real?.current?.notes||[]).filter(n=>n&&n.kind==='render');
  if(!renderNotes.length)return null;
  const fullDocs=renderNotes.filter(n=>hasDocumentClass(n.source));
  if(!fullDocs.length)return null;
  const explicitId=real?.current?.settings?.renderMainNoteId;
  if(explicitId){
    const explicit=fullDocs.find(n=>n.id===explicitId);
    if(explicit&&(!activeNote||!hasDocumentClass(activeNote.source)||activeNote.id===explicit.id))return explicit;
  }
  if(activeNote&&activeNote.kind==='render'&&hasDocumentClass(activeNote.source))return activeNote;
  if(activeNote&&activeNote.kind==='render'){
    const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const stem=String(activeNote.title||'').trim().replace(/\.tex$/i,'');
    const safeStem=safeResourceSegment(stem);
    const stemVariants=[...new Set([stem,safeStem].filter(Boolean))].map(esc);
    if(stemVariants.length){
      const state=normalizeRenderFileTreeState(real?.current?.settings?.renderFileTree);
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
  const canonical=fullDocs.find(n=>/^(?:main|paper|manuscript|thesis|document|index)(?:\.tex)?$/i.test(String(n.title||'').trim()));
  return canonical||fullDocs[0];
}

export function renderSubfileContent(noteSource){
  const src=String(noteSource??'');
  if(!hasDocumentClass(src))return src;
  const extracted=extractDocumentBody(src);
  return extracted.isFullDocument?extracted.body:src;
}

const encodedSubfileCache=new Map();

/** Build texResources for all sibling Render .tex files so \input{...} works in PDFLaTeX. */
export function buildRenderTreeTexResources(store,activeNoteId,{sourceOverrides={}}={}){
  const real=realStore(store),notes=(real?.current?.notes||[]).filter(n=>n&&n.kind==='render'&&n.id!==activeNoteId);
  const state=normalizeRenderFileTreeState(real?.current?.settings?.renderFileTree);
  const rootSafeNames=new Set();
  for(const note of notes){
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    if(!folder){
      const stem=formatTexDisplayName(note.title).replace(/\.tex$/i,'');
      rootSafeNames.add((safeResourceSegment(stem)+'.tex').toLowerCase());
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
    const display=formatTexDisplayName(note.title);
    const stem=display.replace(/\.tex$/i,'');
    const safeName=safeResourceSegment(stem)+'.tex';
    const folder=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    const candidates=[];
    if(folder){
      const safeFolder=folder.split('/').map(safeResourceSegment).join('/');
      candidates.push(`texmf/axiom-render/${safeFolder}/${safeName}`);
      if(!rootSafeNames.has(safeName.toLowerCase()))candidates.push(`texmf/axiom-render/${safeName}`);
    }else{
      candidates.push(`texmf/axiom-render/${safeName}`);
    }
    for(const path of candidates){
      if(seen.has(path.toLowerCase()))continue;
      seen.add(path.toLowerCase());
      resources.push({path,base64:cached.base64,sourceText:cached.body,noteId:note.id,title:note.title,folder});
    }
  }
  return resources;
}

export function buildRenderTreeProjectAliases(store,projectResources=[]){
  const real=realStore(store);
  const state=normalizeRenderFileTreeState(real?.current?.settings?.renderFileTree);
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
    const aliasPath=`texmf/axiom-render/${safeFolder}/${base}`;
    if(hasBytes){
      const bytes=res.bytes instanceof Uint8Array?res.bytes:res.bytes instanceof ArrayBuffer?new Uint8Array(res.bytes):new Uint8Array(res.bytes.buffer,res.bytes.byteOffset,res.bytes.byteLength);
      out.push({path:aliasPath,bytes,...(typeof res.sha256==='string'?{sha256:res.sha256}:{})});
    }else{
      out.push({path:aliasPath,base64:res.base64,...(typeof res.sha256==='string'?{sha256:res.sha256}:{})});
    }
  }
  return out;
}

export function resolveRenderAttachmentHints(sourceText,knownAttachments=[]){
  const list=(knownAttachments||[]).map(a=>typeof a==='string'?a:a?.path).filter(Boolean);
  if(!list.length||!sourceText)return [];
  const byLower=new Map();
  for(const path of list){
    const lower=path.toLowerCase();
    const base=lower.replace(/^attachments\//,'');
    const noExt=base.replace(/\.(?:png|jpe?g|pdf)$/i,'');
    for(const key of [lower,'attachments/'+noExt,'figures/'+base,'figures/'+noExt,base,noExt]){
      if(!byLower.has(key))byLower.set(key,path);
    }
  }
  const matched=new Set();
  const src=stripTexComments(sourceText);
  for(const m of src.matchAll(/\\includegraphics\s*\*?(?:\s*(?:<[^<>{}\r\n]*>|\[[^\]]*\])){0,3}\s*\{([^{}]+)\}/g)){
    const target=m[1].trim().replace(/^"|"$/g,'').replace(/\\/g,'/').replace(/^\.\/+/,'').replace(/^\/+|\/+$/g,'').toLowerCase();
    const hit=byLower.get(target);
    if(hit)matched.add(hit);
  }
  return [...matched];
}

export function resolveRenderSubfileByInput(inputTarget,store,activeNoteId){
  const real=realStore(store),notes=(real?.current?.notes||[]).filter(n=>n&&n.kind==='render'&&n.id!==activeNoteId);
  const state=normalizeRenderFileTreeState(real?.current?.settings?.renderFileTree);
  const raw=String(inputTarget??'').trim().replace(/\\/g,'/').replace(/^\/+|\/+$/g,'').replace(/^(?:work\/)?(?:texmf\/axiom-render\/)?/i,'');
  if(!raw)return null;
  const rawNoExt=raw.replace(/\.tex$/i,'').toLowerCase();
  const baseNoExt=(raw.split('/').pop()||'').replace(/\.tex$/i,'').toLowerCase();
  for(const note of notes){
    const titleTrim=String(note.title||'').trim().replace(/\.tex$/i,'');
    const titleNoExt=titleTrim.toLowerCase();
    const safeTitle=safeResourceSegment(titleTrim).toLowerCase();
    const folderRaw=normalizeTreeFolderPath(note.renderFolder??state.fileFolders['note:'+note.id]??'');
    const folder=folderRaw.toLowerCase();
    const safeFolder=folderRaw?folderRaw.split('/').map(safeResourceSegment).join('/').toLowerCase():'';
    const fullNoExt=folder?`${folder}/${titleNoExt}`:titleNoExt;
    const safeFullNoExt=safeFolder?`${safeFolder}/${safeTitle}`:safeTitle;
    if(rawNoExt===fullNoExt||rawNoExt===safeFullNoExt||rawNoExt===titleNoExt||rawNoExt===safeTitle)return note;
  }
  return notes.find(n=>{
    const t=String(n.title||'').trim().replace(/\.tex$/i,'');
    return t.toLowerCase()===baseNoExt||safeResourceSegment(t).toLowerCase()===baseNoExt;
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
        <button type="button" class="oft-icon-btn" data-tree-action="upload-file" title="Upload file (.tex, .sty, .bib, .png, .jpg, .pdf)" aria-label="Upload file">${SVG_UPLOAD}</button>
        <button type="button" class="oft-icon-btn oft-close-btn" data-tree-action="collapse-sidebar" title="Collapse file tree sidebar (Ctrl+\\)" aria-label="Collapse file tree sidebar">${SVG_SIDEBAR_COLLAPSE}</button>
      </div>
    </div>
    <form class="oft-inline-panel" data-tree-panel="inline-form" hidden></form>
    <div class="oft-tree-container" data-tree-panel="tree-scroll">
      <div class="oft-tree-root" data-tree-panel="tree-root" role="tree" aria-label="Project files and folders"></div>
    </div>
    <div class="oft-footer-bar">
      <span class="oft-footer-target" data-tree-panel="target-folder" title="Selected folder for new or uploaded files">Target: / (root)</span>
      <button type="button" class="oft-mini-btn" data-tree-action="clear-folder" title="Select root folder">Root</button>
    </div>
    <input type="file" data-tree-panel="upload-input" accept=".tex,.sty,.cls,.bib,.bst,.png,.jpg,.jpeg,.pdf,.txt" multiple hidden>
    <div class="oft-resizer" role="separator" aria-orientation="vertical" aria-label="Resize file tree sidebar" title="Drag to resize · Double-click to reset"></div>
  `;

  if(editorScroll&&editorScroll.parentNode){
    editorScroll.parentNode.insertBefore(wrapper,editorScroll);
    wrapper.append(reopenBar,sidebar,editorScroll);
  }

  let selectedFolder='';
  let projectFilesCache=[];
  let disposed=false;
  let currentMode=getMode?.()||root.dataset.editorMode||'source';
  const events=new AbortController();

  const panel=name=>sidebar.querySelector(`[data-tree-panel="${name}"]`);
  const real=()=>realStore(store);
  const getTreeState=()=>{
    const r=real();
    r.current.settings=r.current.settings||{};
    r.current.settings.renderFileTree=normalizeRenderFileTreeState(r.current.settings.renderFileTree);
    return r.current.settings.renderFileTree;
  };
  const saveTreeState=()=>{onPersist?.();};

  // Per-pane independent collapse & width state initialized from persisted vault defaults
  let paneSidebarCollapsed=getTreeState().sidebarCollapsed;
  let paneSidebarWidth=getTreeState().sidebarWidth;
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
      const state=getTreeState();
      state.sidebarCollapsed=paneSidebarCollapsed;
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
    const state=getTreeState();
    sidebar.hidden=paneSidebarCollapsed;
    // Option 2A: 0 px dead vertical rail when header toggle button is present
    reopenBar.hidden=headerToggleBtn?true:!paneSidebarCollapsed;
    if(headerToggleBtn){
      headerToggleBtn.hidden=false;
      updateHeaderToggleState();
    }
    sidebar.classList.toggle('is-tree-collapsed',state.treeCollapsed);
    return true;
  }

  function updateTargetFolderLabel(){
    const label=panel('target-folder');
    if(label)label.textContent=selectedFolder?`Folder: ${selectedFolder}`:'Target: / (root)';
  }

  function closeInlineForm(){
    const form=panel('inline-form');
    if(!form)return;
    form.hidden=true;
    form.replaceChildren();
  }

  function openNewFileForm(defaultFolder=selectedFolder,defaultKind='subtex'){
    const form=panel('inline-form');if(!form)return;
    const state=getTreeState();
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
      const kind=kindSelect.value;
      const folder=normalizeTreeFolderPath(folderSelect.value);
      let rawName=nameInput.value.normalize('NFC').trim();
      if(!rawName){onToast('Enter a file name.');return;}
      try{
        if(kind==='sty'||kind==='cls'||kind==='bib'){
          const token=real()?.info?.token;
          if(!/\.[A-Za-z0-9]+$/.test(rawName))rawName+='.'+kind;
          const initialSource=kind==='sty'?styleFileTemplate(rawName):kind==='cls'?`\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{${rawName.replace(/\.cls$/i,'')}}[Custom class]\n\\LoadClass{article}\n`:'@article{sample2026,\n  author = {Author Name},\n  title = {Article Title},\n  journal = {Journal},\n  year = {2026}\n}\n';
          const saved=await saveVaultProjectFile(store,{name:rawName,source:initialSource,defaultExt:kind});
          if(disposed||real()?.info?.token!==token)return;
          if(folder)assignFileToRenderFolder(store,'project:'+saved.file.name,folder);
          saveTreeState();
          closeInlineForm();
          await refresh();
          if(disposed||real()?.info?.token!==token)return;
          onCompile?.();
          onToast(`Created ${saved.file.name}${folder?' in '+folder:''}.`);
          onOpenProjectFile?.(saved.file.name);
          return;
        }
        const notes=real().current.notes;
        if(notes.length>=MAX_NOTES){onToast('The 10,000-note limit has been reached.');return;}
        if(!/\.tex$/i.test(rawName))rawName+='.tex';
        if(/[\[\]\r\n|]/.test(rawName)){onToast('Use a file name without brackets or |.');return;}
        let title=rawName,idx=2;
        while(notes.some(n=>n.title.toLowerCase()===title.toLowerCase())){
          const stem=rawName.replace(/\.tex$/i,'');
          title=`${stem}-${idx++}.tex`;
        }
        const initialSource=kind==='fulltex'?RENDER_TEMPLATE:`% ${title}\n\\subsection{${title.replace(/\.tex$/i,'')}}\nWrite your section content here.\n`;
        const note={id:uid(),title,source:initialSource,kind:'render',updatedAt:now(),...(folder?{renderFolder:folder}:{})};
        notes.push(note);
        if(folder)assignFileToRenderFolder(store,'note:'+note.id,folder);
        saveTreeState();
        closeInlineForm();
        await refresh();
        onOpenNote?.(note.id);
        onToast(`Created ${title}${folder?' in '+folder:''}.`);
      }catch(err){
        onToast(err.message||String(err));
      }
    };
    nameInput.focus();nameInput.select();
  }

  function openNewFolderForm(defaultParent=selectedFolder){
    const form=panel('inline-form');if(!form)return;
    const state=getTreeState();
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
      for(const preset of ['1. Introduction','2. Methodology','3. Experimental Setup','4. Results and Discussion','5. Conclusion','figures']){
        createRenderFolder(store,preset);
      }
      saveTreeState();closeInlineForm();await refresh();
      onToast('Created standard paper folders.');
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      const parent=normalizeTreeFolderPath(parentSelect.value);
      const name=folderInput.value.normalize('NFC').trim();
      if(!name){onToast('Enter a folder name.');return;}
      try{
        const full=createRenderFolder(store,parent?`${parent}/${name}`:name);
        selectedFolder=full;
        updateTargetFolderLabel();
        saveTreeState();
        closeInlineForm();
        await refresh();
      }catch(err){
        onToast(err.message||String(err));
      }
    };
    folderInput.focus();
  }

  function openMoveOrRenameForm(item){
    const form=panel('inline-form');if(!form)return;
    const state=getTreeState();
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
    if(nameInput)nameInput.value=item.kind==='folder'?item.path:item.title;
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
      try{
        if(item.kind==='folder'){
          const nextPath=nameInput.value.trim();
          const updated=renameRenderFolder(store,item.path,nextPath,{attachments:getAttachments()});
          if(selectedFolder===item.path||selectedFolder.startsWith(item.path+'/')){
            selectedFolder=updated?updated+selectedFolder.slice(item.path.length):'';
            updateTargetFolderLabel();
          }
        }else{
          const nextFolder=normalizeTreeFolderPath(folderSelect.value);
          assignFileToRenderFolder(store,item.key,nextFolder);
          if(item.kind==='tex'&&nameInput){
            const nextTitle=nameInput.value.normalize('NFC').trim();
            if(nextTitle&&nextTitle!==item.note.title&&!/[\[\]\r\n|]/.test(nextTitle)){
              const dup=real().current.notes.some(n=>n.id!==item.note.id&&n.title.toLowerCase()===nextTitle.toLowerCase());
              if(!dup){item.note.title=nextTitle;item.note.updatedAt=now();}
            }
          }
        }
        saveTreeState();closeInlineForm();await refresh();onCompile?.();
      }catch(err){
        onToast(err.message||String(err));
      }
    };
    (nameInput||folderSelect)?.focus();
  }

  function texInputReference(item){
    const rawStem=item.name.replace(/\.tex$/i,'').trim();
    const stemSafe=rawStem&&!/[{}\\%#$~^]/.test(rawStem)?rawStem:safeResourceSegment(rawStem);
    const folderSafe=item.folder&&!/[{}\\%#$~^]/.test(item.folder)?item.folder:(item.folder?item.folder.split('/').map(safeResourceSegment).join('/'):'');
    return folderSafe?`${folderSafe}/${stemSafe}`:stemSafe;
  }

  function insertReferenceForItem(item){
    if(item.kind==='tex'){
      const ref=texInputReference(item);
      onInsertIntoEditor?.(`\\input{${ref}}`);
      onToast(`Inserted \\input{${ref}}`);
    }else if(item.kind==='project'){
      if(item.ext==='sty'){
        onInsertIntoEditor?.(`\\usepackage{${item.name.replace(/\.sty$/i,'')}}`);
      }else{
        const usage=projectFileUsage(item.name);
        onInsertIntoEditor?.(usage.code);
      }
    }else if(item.kind==='attachment'){
      const imgRef=item.ext==='pdf'?item.path:(item.folder==='figures'?`figures/${item.name}`:item.path);
      onInsertIntoEditor?.(`\\includegraphics[width=0.8\\linewidth]{${imgRef}}`);
      onToast(`Inserted \\includegraphics for ${item.name}`);
    }
  }

  function renderFolderNode(folderNode){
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

    const editBtn=doc.createElement('button');
    editBtn.type='button';editBtn.className='oft-mini-btn';editBtn.textContent='✎';
    editBtn.title=`Rename folder ${folderNode.name}`;
    editBtn.onclick=e=>{e.stopPropagation();openMoveOrRenameForm({kind:'folder',path:folderNode.path,name:folderNode.name});};

    const delBtn=doc.createElement('button');
    delBtn.type='button';delBtn.className='oft-mini-btn';delBtn.textContent='×';
    delBtn.title=`Remove folder ${folderNode.name} (files move to root)`;
    delBtn.onclick=async e=>{
      e.stopPropagation();
      deleteRenderFolder(store,folderNode.path,{attachments:getAttachments()});
      if(selectedFolder===folderNode.path||selectedFolder.startsWith(folderNode.path+'/'))selectedFolder='';
      updateTargetFolderLabel();saveTreeState();await refresh();
    };

    actions.append(addBtn,editBtn,delBtn);
    row.append(chevron,icon,label,actions);

    const children=doc.createElement('div');
    children.className='oft-children';
    children.hidden=folderNode.collapsed;

    row.onclick=()=>{
      const state=getTreeState();
      const idx=state.collapsedFolders.indexOf(folderNode.path);
      if(idx>=0)state.collapsedFolders.splice(idx,1);
      else state.collapsedFolders.push(folderNode.path);
      selectedFolder=folderNode.path;
      updateTargetFolderLabel();
      saveTreeState();
      void refresh();
    };

    row.addEventListener('dragover',e=>{e.preventDefault();row.classList.add('is-drag-over');});
    row.addEventListener('dragleave',()=>row.classList.remove('is-drag-over'));
    row.addEventListener('drop',async e=>{
      e.preventDefault();row.classList.remove('is-drag-over');
      const key=e.dataTransfer?.getData('text/plain');
      if(key){assignFileToRenderFolder(store,key,folderNode.path);saveTreeState();await refresh();onCompile?.();}
    });

    for(const sub of folderNode.folders)children.append(renderFolderNode(sub));
    for(const file of folderNode.files)children.append(renderFileNode(file));

    group.append(row,children);
    return group;
  }

  function renderFileNode(item){
    const activeId=getActiveNoteId?.();
    const isActive=item.kind==='tex'&&item.id===activeId;
    const row=doc.createElement('div');
    row.className='oft-row oft-file-row'+(isActive?' is-active':'');
    row.setAttribute('role','treeitem');
    row.dataset.itemKey=item.key;
    row.dataset.fileKind=item.kind;
    row.dataset.fileExt=item.ext;
    row.draggable=true;

    row.addEventListener('dragstart',e=>{
      e.dataTransfer?.setData('text/plain',item.key);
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

    const allRenderNotes=(real().current.notes||[]).filter(n=>n&&n.kind==='render');
    const mainRoot=allRenderNotes.length>1?resolveRenderRootNote(store):null;
    const isFullTex=item.kind==='tex'&&hasDocumentClass(item.note?.source);
    const isMainTex=item.kind==='tex'&&mainRoot&&mainRoot.id===item.id;
    let mainBadge=null;
    if(isMainTex){
      mainBadge=doc.createElement('span');
      mainBadge.className='oft-main-badge';
      mainBadge.textContent='MAIN';
      mainBadge.title='Main root .tex document compiled for sub-files';
    }

    const actions=doc.createElement('span');
    actions.className='oft-row-actions';

    if(isFullTex&&allRenderNotes.length>1&&!isMainTex){
      const mainBtn=doc.createElement('button');
      mainBtn.type='button';mainBtn.className='oft-mini-btn';mainBtn.textContent='★';
      mainBtn.title=`Set ${item.name} as main project document`;
      mainBtn.onclick=async e=>{
        e.stopPropagation();
        setRenderMainNoteId(store,item.id);
        saveTreeState();
        await refresh();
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
      const renderCount=allRenderNotes.length;
      if(renderCount>1){
        const delBtn=doc.createElement('button');
        delBtn.type='button';delBtn.className='oft-mini-btn';delBtn.textContent='×';
        delBtn.title=`Delete ${item.name}`;
        delBtn.onclick=async e=>{
          e.stopPropagation();
          const tx=deleteNoteTransaction(real().current,item.id,{emptyId:uid()});
          if(!tx)return;
          if(real().current.settings?.renderMainNoteId===item.id)delete real().current.settings.renderMainNoteId;
          const state=getTreeState();
          delete state.fileFolders[item.key];
          saveTreeState();
          if(getActiveNoteId?.()===item.id){
            const next=(real().current.notes||[]).find(n=>n.kind==='render');
            if(next)onOpenNote?.(next.id);
          }
          await refresh();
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
        const token=real()?.info?.token;
        try{
          await deleteVaultProjectFile(store,{name:item.name});
          if(disposed||real()?.info?.token!==token)return;
          const state=getTreeState();
          delete state.fileFolders[item.key];
          saveTreeState();
          await refresh();
          if(disposed||real()?.info?.token!==token)return;
          onCompile?.();
        }catch(err){if(!disposed)onToast(err.message||String(err));}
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

    return row;
  }

  async function refresh(){
    if(disposed)return;
    const token=real()?.info?.token;
    syncVisibility();
    try{
      const listed=await listVaultProjectFiles(store);
      if(disposed||real()?.info?.token!==token)return;
      projectFilesCache=listed.files||[];
    }catch{
      if(disposed||real()?.info?.token!==token)return;
      projectFilesCache=[];
    }
    if(disposed||real()?.info?.token!==token)return;
    const state=getTreeState();
    syncVisibility();

    const tree=buildRenderFileTree({
      notes:real().current.notes,
      projectFiles:projectFilesCache,
      attachments:getAttachments(),
      treeState:state,
    });

    const treeRoot=panel('tree-root');
    if(!treeRoot)return;
    const frag=doc.createDocumentFragment();
    for(const folderNode of tree.root.folders)frag.append(renderFolderNode(folderNode));
    for(const fileNode of tree.root.files)frag.append(renderFileNode(fileNode));
    treeRoot.replaceChildren(frag);
    updateTargetFolderLabel();
  }

  sidebar.addEventListener('click',e=>{
    const btn=e.target.closest('[data-tree-action]');
    if(!btn)return;
    const action=btn.dataset.treeAction;
    if(action==='toggle-tree'){
      const state=getTreeState();
      state.treeCollapsed=!state.treeCollapsed;
      sidebar.classList.toggle('is-tree-collapsed',state.treeCollapsed);
      saveTreeState();
    }else if(action==='collapse-sidebar'){
      setSidebarCollapsed(true);
    }else if(action==='new-file'){
      openNewFileForm(selectedFolder);
    }else if(action==='new-folder'){
      openNewFolderForm(selectedFolder);
    }else if(action==='upload-file'){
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
      const state=getTreeState();
      state.sidebarWidth=226;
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
          const state=getTreeState();
          state.sidebarWidth=paneSidebarWidth;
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
    const files=[...(uploadInput.files||[])];
    uploadInput.value='';
    if(!files.length||disposed)return;
    const token=real()?.info?.token;
    const targetFolder=selectedFolder;
    const isAlive=()=>!disposed&&real()?.info?.token===token;
    let uploaded=0;
    for(const file of files){
      if(!isAlive())break;
      try{
        const rawName=String(file.name||'');
        const dot=rawName.lastIndexOf('.');
        const ext=dot>0?rawName.slice(dot+1).toLowerCase():'';
        if(['sty','cls','bib','bst'].includes(ext)){
          const text=await file.text();
          if(!isAlive())break;
          const saved=await saveVaultProjectFile(store,{name:rawName,source:text,defaultExt:ext});
          if(!isAlive())break;
          if(targetFolder)assignFileToRenderFolder(store,'project:'+saved.file.name,targetFolder);
          uploaded++;
        }else if(['png','jpg','jpeg','pdf'].includes(ext)&&importAttachmentFile){
          const imported=await importAttachmentFile(file);
          if(!isAlive())break;
          const attPath=imported?.path||(imported?.noteId?`attachments/embed-${imported.noteId}.pdf`:'');
          if(attPath){
            assignFileToRenderFolder(store,'attachment:'+attPath,targetFolder||'figures');
            uploaded++;
          }
        }else{
          if(typeof file.size==='number'&&file.size>MAX_VAULT)throw new Error('This file is too large for this vault.');
          const text=await file.text();
          if(!isAlive())break;
          const limitErr=sourceLimitError(text);
          if(limitErr)throw new Error(limitErr);
          const notes=real().current.notes;
          if(notes.length>=MAX_NOTES)throw new Error('The 10,000-note limit has been reached.');
          let title=rawName.normalize('NFC').replace(/[\[\]\r\n|]/g,' ').trim()||'Uploaded.tex';
          if(!/\.tex$/i.test(title))title+='.tex';
          if(title.length>120)title=title.slice(0,116).trimEnd()+'.tex';
          let unique=title,i=2;
          while(notes.some(n=>n.title.toLowerCase()===unique.toLowerCase())){
            const suffix=`-${i++}.tex`;
            unique=title.replace(/\.tex$/i,'').slice(0,120-suffix.length).trimEnd()+suffix;
          }
          const created={id:uid(),title:unique,source:text,kind:'render',updatedAt:now(),...(targetFolder?{renderFolder:targetFolder}:{})};
          notes.push(created);
          if(JSON.stringify(real().current).length>MAX_VAULT){
            notes.pop();
            throw new Error('This vault is full. Move or delete some notes before uploading more files.');
          }
          if(targetFolder)assignFileToRenderFolder(store,'note:'+created.id,targetFolder);
          uploaded++;
          onOpenNote?.(created.id);
        }
      }catch(err){
        if(!disposed)onToast(err.message||String(err));
      }
    }
    if(uploaded&&isAlive()){
      saveTreeState();
      await refresh();
      if(!isAlive())return;
      onCompile?.();
      onToast(`Uploaded ${uploaded} file${uploaded===1?'':'s'}${targetFolder?' to '+targetFolder:''}.`);
    }
  },{signal:events.signal});

  const treeScroll=panel('tree-scroll');
  treeScroll?.addEventListener('dragover',e=>{
    if(e.target===treeScroll||e.target===panel('tree-root'))e.preventDefault();
  },{signal:events.signal});
  treeScroll?.addEventListener('drop',async e=>{
    if(e.target!==treeScroll&&e.target!==panel('tree-root'))return;
    e.preventDefault();
    const key=e.dataTransfer?.getData('text/plain');
    if(key){assignFileToRenderFolder(store,key,'');saveTreeState();await refresh();onCompile?.();}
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
