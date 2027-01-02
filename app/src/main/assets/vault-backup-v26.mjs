/** Portable vault extensions. Original PDFs plus canonical anchors and editable
 * annotation notes regenerate fresh annotated copies after an ID-safe restore. */
import {normalizePDFDocumentMetadata,normalizePDFAnnotationLink} from './pdf-annotations.mjs';
import {savedSearches,SAVED_SEARCH_LIMIT} from './saved-searches.mjs';
import {collectActiveAttachmentPaths} from './active-resources.mjs';
import {sourceLimitError} from './document-limits.mjs';
import {normalizeBeamerRehearsal} from './beamer-rehearsal-model.mjs';
import {DEFAULT_COMPILER,normalizeCompiler,noteCompiler,noteAutoCompile} from './compiler-config.mjs';
import {normalizeGraphPins} from './graph.mjs';
import {normalizeRenderProjects} from './render-file-tree.mjs';
import {hasDocumentClass} from './core.mjs';

export const PORTABLE_BACKUP_LIMIT=256*1024*1024;
export const MAX_RESTORED_PREAMBLE=120000;
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const clone=value=>structuredClone(value);
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value);
const realStore=store=>store.realStore||store;
function resultOK(result,fallback){if(!result?.ok)throw Error(result?.error||fallback);return result;}
/** Validate and prepare each imported note's own local preamble without any
 * cross-note or cross-vault shared-declaration injection. */
export function prepareBackupNotes(notes,settings={}){
  if(!Array.isArray(notes))throw Error('The backup has an invalid note list.');
  settings=settings||{};
  if(settings.preamble!==undefined&&typeof settings.preamble!=='string')throw Error('The backup has an invalid vault preamble.');
  if((settings.preamble||'').length>MAX_RESTORED_PREAMBLE)throw Error('The backed-up vault preamble exceeds 120,000 characters. Nothing was imported.');
  return notes.map(note=>{
    if(!plain(note)||typeof note.source!=='string')throw Error('The backup contains an invalid note.');
    const limitError=sourceLimitError(note.source);if(limitError)throw Error(limitError);
    const restored=clone(note);
    delete restored.sharedLatexMode;
    const restoredCompiler=normalizeCompiler(restored.compiler);
    if(restoredCompiler!==DEFAULT_COMPILER)restored.compiler=restoredCompiler;else delete restored.compiler;
    if(restored.autoCompile===false)restored.autoCompile=false;else delete restored.autoCompile;
    // Binary document nodes have no compiled LaTeX context. Preserve their
    // metadata and original-identity fields without adding a text preamble.
    if(note.kind==='pdf'||note.kind==='render')return restored;
    if(note.preamble!==undefined&&typeof note.preamble!=='string')throw Error('An imported note has an invalid preamble.');
    const preamble=note.preamble??settings.preamble??'';
    if(preamble.length>MAX_RESTORED_PREAMBLE)throw Error('An imported note’s preamble exceeds 120,000 characters. Nothing was imported.');
    restored.preamble=preamble;return restored;
  });
}
export function serializeVaultBackup(backup,{limit=PORTABLE_BACKUP_LIMIT,pretty=true}={}){
  const text=JSON.stringify(backup,null,pretty?2:undefined);
  if(text.length>limit||new TextEncoder().encode(text).byteLength>limit)throw Error('This portable backup exceeds 256 MiB including PDF originals and history. Copy the entire vault folder to preserve all of its files.');
  return text;
}
const UNSAFE_KEYS=new Set(['__proto__','constructor','prototype']);
export function validatePortableBackup(data){
  const notes=data?.notes||[],documents=new Map();
  if(data?.settings?.graphPins&&typeof data.settings.graphPins==='object'&&!Array.isArray(data.settings.graphPins)){
    for(const key of Object.keys(data.settings.graphPins))if(UNSAFE_KEYS.has(key))throw Error('The backup contains an unsafe graph pin identifier.');
  }
  for(const note of notes)if(note.beamerRehearsal!==undefined)normalizeBeamerRehearsal(note.beamerRehearsal);
  for(const note of notes)if(note.kind==='pdf'){
    if(!uuid(note.id))throw Error('A backed-up PDF has an invalid document identifier.');
    if(documents.has(note.id))throw Error('The backup contains duplicate PDF document identifiers.');
    const metadata=normalizePDFDocumentMetadata(note.pdfDocument,{strict:true});documents.set(note.id,metadata);
  }
  for(const note of notes)if(note.kind==='annotation'){
    const link=normalizePDFAnnotationLink(note.pdfAnnotation);if(!link||!documents.get(link.documentId)?.annotations.some(anchor=>anchor.id===link.anchorId))throw Error('An Annotation Note is missing its original PDF or saved selection in this backup.');
  }
  const files=data.pdfFiles===undefined?[]:data.pdfFiles;
  if(!Array.isArray(files)||files.length>500)throw Error('The backup has invalid or excessive PDF originals.');
  const seen=new Set();for(const file of files){const doc=documents.get(file?.documentId);
    if(!doc||seen.has(file.documentId)||file.sha256!==doc.sha256||file.pageCount!==doc.pageCount||typeof file.base64!=='string'||file.base64.length>Math.ceil(64*1024*1024/3)*4||typeof file.name!=='string')throw Error('A backed-up PDF original does not match its document metadata.');seen.add(file.documentId);
  }
  if(seen.size!==documents.size)throw Error('This backup is missing PDF originals. Keep the original vault and make a complete backup before restoring its Annotation Notes.');
  if(data.noteHistory!==undefined){const history=data.noteHistory;if(!plain(history)||history.schemaVersion!==1||!Array.isArray(history.notes)||history.notes.length>4000||!plain(history.snapshots))throw Error('The backup contains invalid note history.');
    const histories=new Set();for(const item of history.notes){if(!item||typeof item.noteId!=='string'||!item.noteId||item.noteId.length>240||histories.has(item.noteId)||!Array.isArray(item.versions)||item.versions.length>600)throw Error('The backup contains invalid or duplicate archived histories.');histories.add(item.noteId);}
  }
  return {files,history:data.noteHistory,documents};
}
export async function createPortableVaultBackup(inputStore){
  const store=realStore(inputStore),native=store.native,token=store.info.token,snapshot=clone(store.current),signature=JSON.stringify({notes:store.current.notes,settings:store.current.settings});
  const current=()=>{if(token!==store.info.token||signature!==JSON.stringify({notes:store.current.notes,settings:store.current.settings}))throw Error('The vault changed while its backup was being prepared. Export again to include the latest work.');};
  let history;
  if(native?.historyBackup){history=resultOK(await native.historyBackup({vaultToken:token}),'Could not read all note history for this backup.').archive;current();}
  let pdfFiles=[];
  if(snapshot.notes.some(note=>note.kind==='pdf'||note.kind==='annotation')){
    if(!native?.backupPDFs)throw Error('Use the desktop app to back up PDF originals and Annotation Notes.');
    pdfFiles=resultOK(await native.backupPDFs({vaultToken:token}),'Could not read all PDF originals for this backup.').files;current();
  }
  let projectFiles=[];
  if(native?.backupProjectFiles){const result=resultOK(await native.backupProjectFiles({vaultToken:token}),'Could not read the project files for this backup.');current();projectFiles=result.files.map(({name,source})=>({name,source}));}
  const knownAttachments=[...(store.attachments?.keys?.()||[])];
  const paths=collectActiveAttachmentPaths(snapshot,{history,projectFiles,knownAttachments}),attachments=[];
  if(paths.length&&!native?.readAttachments)throw Error('Use the desktop app to include the vault’s images in its backup.');
  for(let i=0;i<paths.length;i+=50){const result=resultOK(await native.readAttachments({vaultToken:token,paths:paths.slice(i,i+50)}),'Could not read all current and historical images for this backup.');current();if(!Array.isArray(result.files)||result.files.length!==paths.slice(i,i+50).length)throw Error('Some images are missing from this backup. Restore them before exporting a complete backup.');attachments.push(...result.files);}
  const backup={...snapshot,attachments,projectFiles,pdfFiles,...(history!==undefined?{noteHistory:history}:{}),portableBackupVersion:2};
  validatePortableBackup(backup);serializeVaultBackup(backup,{pretty:false});current();return backup;
}
export function samePortableNoteExtras(a,b){return (a.kind||'note')===(b.kind||'note')&&noteCompiler(a)===noteCompiler(b)&&noteAutoCompile(a)===noteAutoCompile(b)&&((a.renderProjectId||'')===(b.renderProjectId||''))&&((a.renderFolder||'')===(b.renderFolder||''))&&((a.renderFileName||'')===(b.renderFileName||''))&&JSON.stringify(a.pdfDocument||null)===JSON.stringify(b.pdfDocument||null)&&JSON.stringify(a.pdfAnnotation||null)===JSON.stringify(b.pdfAnnotation||null)&&JSON.stringify(a.beamerRehearsal===undefined?null:normalizeBeamerRehearsal(a.beamerRehearsal))===JSON.stringify(b.beamerRehearsal===undefined?null:normalizeBeamerRehearsal(b.beamerRehearsal));}
export function copyPortableNoteExtras(input,output){
  const compiler=normalizeCompiler(input.compiler);
  if(compiler!==DEFAULT_COMPILER)output.compiler=compiler;else delete output.compiler;
  if(input.autoCompile===false)output.autoCompile=false;else delete output.autoCompile;
  if(input.beamerRehearsal!==undefined)output.beamerRehearsal=normalizeBeamerRehearsal(input.beamerRehearsal);
  if(input.kind==='pdf'){output.kind='pdf';output.pdfDocument=normalizePDFDocumentMetadata(input.pdfDocument,{strict:true});}
  if(input.kind==='annotation'){const link=normalizePDFAnnotationLink(input.pdfAnnotation);if(!link)throw Error('The Annotation Note has invalid PDF provenance.');output.kind='annotation';output.pdfAnnotation=link;}
  if(input.kind==='render'){
    output.kind='render';
    if(typeof input.renderProjectId==='string'&&input.renderProjectId.trim())output.renderProjectId=input.renderProjectId.trim();else delete output.renderProjectId;
    if(typeof input.renderFolder==='string'&&input.renderFolder.trim())output.renderFolder=input.renderFolder.trim();else delete output.renderFolder;
    if(typeof input.renderFileName==='string'&&input.renderFileName.trim())output.renderFileName=input.renderFileName.trim();else delete output.renderFileName;
  }
  return output;
}
export function portableNoteNeedsCopy(input,noteIdMap,{importedRenderProjects}={}){
  if(input.kind==='annotation'&&noteIdMap.get(input.pdfAnnotation?.documentId)!==input.pdfAnnotation?.documentId)return true;
  if(input.kind==='render'&&typeof input.renderProjectId==='string'&&input.renderProjectId.trim()&&importedRenderProjects instanceof Set&&importedRenderProjects.has(input.renderProjectId.trim()))return true;
  return false;
}
export function remapPortableNotes(notes,{noteIdMap,importedIds}){
  for(const note of notes)if(importedIds.has(note.id)&&note.kind==='annotation'){
    const parent=noteIdMap.get(note.pdfAnnotation.documentId);if(!parent)throw Error('The Annotation Note’s original PDF was not restored.');note.pdfAnnotation={...note.pdfAnnotation,documentId:parent};
  }
  const documents=new Map(notes.filter(n=>n.kind==='pdf').map(n=>[n.id,n]));
  for(const note of notes)if(importedIds.has(note.id)&&note.kind==='annotation'){
    if(!documents.get(note.pdfAnnotation.documentId)?.pdfDocument.annotations.some(anchor=>anchor.id===note.pdfAnnotation.anchorId))throw Error('The restored Annotation Note has no matching original PDF selection.');
  }
}
export function planPortableRestore(data,{noteIdMap,notes,id=()=>crypto.randomUUID()}){
  const {files,history}=validatePortableBackup(data),map=new Map(noteIdMap),used=new Set([...notes.map(note=>note.id),...map.values()]);
  // History-only/deleted records receive separate identities, so an unrelated
  // existing note or archived history can never acquire the imported versions.
  for(const entry of history?.notes||[])if(!map.has(entry.noteId)){
    let next,tries=0;
    do{if(++tries>1000)throw Error('Could not allocate a unique archived history identifier.');next=id();}while(used.has(next));
    map.set(entry.noteId,next);used.add(next);
  }
  return {files:files.map(file=>{const documentId=map.get(file.documentId);if(!documentId)throw Error('A PDF original has no restored document node.');return {...file,documentId};}),history,noteIdMap:Object.fromEntries(map)};
}
export function mergeBackupSavedSearches(current,incoming,{id=()=>crypto.randomUUID()}={}){
  if(incoming===undefined)return current;
  if(!Array.isArray(incoming)||savedSearches(incoming).length!==incoming.length)throw Error('The backup contains invalid saved searches.');
  const result=savedSearches(current);
  for(const value of savedSearches(incoming)){
    if(result.some(item=>item.name===value.name&&item.query===value.query&&item.scope===value.scope))continue;
    const next={...value};if(result.some(item=>item.id===next.id))next.id=id();
    let suffix=2;const base=next.name;while(result.some(item=>item.name.toLowerCase()===next.name.toLowerCase()))next.name=base.slice(0,65)+' (import '+suffix+++')';result.push(next);
  }
  if(result.length>SAVED_SEARCH_LIMIT)throw Error('The combined backup would exceed 100 saved searches. Remove an unused saved search before importing.');return result;
}
export function mergeBackupGraphPins(currentPins,incomingPins,noteIdMap,{renames}={}){
  const merged=normalizeGraphPins(currentPins);
  const incoming=normalizeGraphPins(incomingPins);
  const renameLookup=new Map();
  if(renames instanceof Map){for(const [from,to] of renames)renameLookup.set(String(from),String(to));}
  else if(Array.isArray(renames)){for(const row of renames)if(Array.isArray(row)&&row.length>=2)renameLookup.set(String(row[0]),String(row[1]));else if(row&&typeof row==='object'&&row.from&&row.to)renameLookup.set(String(row.from),String(row.to));}
  for(const [rawId,coords] of Object.entries(incoming)){
    if(UNSAFE_KEYS.has(rawId))continue;
    let mappedId=null;
    if(noteIdMap instanceof Map){
      if(rawId.startsWith('missing:')){
        const target=rawId.slice('missing:'.length);
        mappedId='missing:'+(renameLookup.get(target)||target);
      }else if(noteIdMap.has(rawId)){
        mappedId=noteIdMap.get(rawId);
      }else{
        continue;
      }
    }else{
      mappedId=rawId;
    }
    if(mappedId&&!UNSAFE_KEYS.has(mappedId)&&!Object.prototype.hasOwnProperty.call(merged,mappedId))merged[mappedId]=coords;
  }
  return Object.keys(merged).length?normalizeGraphPins(merged):undefined;
}
export function mergeBackupRenderProjects(currentProjects,incomingProjects,{noteIdMap,attachmentMap,notes=[],importedIds=new Set(),id=()=>crypto.randomUUID()}={}){
  const merged=normalizeRenderProjects(currentProjects);
  const incoming=normalizeRenderProjects(incomingProjects);
  const mapNoteId=rawId=>(noteIdMap instanceof Map&&noteIdMap.has(rawId)?noteIdMap.get(rawId):rawId);
  const mapAttPath=rawPath=>{
    if(typeof rawPath!=='string')return rawPath;
    if(attachmentMap instanceof Map&&attachmentMap.has(rawPath))return attachmentMap.get(rawPath);
    const pdfMatch=/^attachments\/embed-([A-Za-z0-9_-]{1,100})\.pdf$/.exec(rawPath);
    if(pdfMatch){
      const mappedDoc=mapNoteId(pdfMatch[1]);
      if(mappedDoc)return `attachments/embed-${mappedDoc}.pdf`;
    }
    return rawPath;
  };
  const projectIdMap=new Map();
  const noteById=new Map();
  for(const n of notes)if(n&&n.id)noteById.set(n.id,n);
  for(const [rawPid,proj] of Object.entries(incoming)){
    const targetMembers=notes.filter(n=>n&&importedIds.has(n.id)&&n.kind==='render'&&n.renderProjectId===rawPid);
    const hasImportedMember=targetMembers.length>0;
    if(!hasImportedMember&&Object.prototype.hasOwnProperty.call(merged,rawPid))continue;
    let targetPid=rawPid;
    if(Object.prototype.hasOwnProperty.call(merged,targetPid)){
      do{targetPid='rp-'+id();}while(Object.prototype.hasOwnProperty.call(merged,targetPid));
    }
    const isCloned=targetPid!==rawPid;
    const targetMemberIds=new Set(targetMembers.map(n=>n.id));
    projectIdMap.set(rawPid,targetPid);
    const remappedFileFolders={};
    for(const [key,folder] of Object.entries(proj.fileTree?.fileFolders||{})){
      if(key.startsWith('note:')){
        const mappedId=mapNoteId(key.slice(5));
        if(mappedId&&(!isCloned||targetMemberIds.has(mappedId)))remappedFileFolders['note:'+mappedId]=folder;
      }else if(key.startsWith('attachment:')){
        const mappedAtt=mapAttPath(key.slice(11));
        if(mappedAtt)remappedFileFolders['attachment:'+mappedAtt]=folder;
      }else{
        remappedFileFolders[key]=folder;
      }
    }
    const remappedDisplayNames={};
    for(const [attPath,dispName] of Object.entries(proj.fileTree?.attachmentDisplayNames||{})){
      const mappedAtt=mapAttPath(attPath);
      if(mappedAtt)remappedDisplayNames[mappedAtt]=dispName;
    }
    const remappedAttachments=[...new Set((proj.attachments||[]).map(mapAttPath).filter(Boolean))];
    const mappedMain=proj.mainNoteId?mapNoteId(proj.mainNoteId):'';
    let resolvedMain=mappedMain;
    if(isCloned){
      resolvedMain=mappedMain&&targetMemberIds.has(mappedMain)?mappedMain:'';
      if(!resolvedMain&&targetMembers.length){
        const docMember=targetMembers.find(n=>typeof n.source==='string'&&hasDocumentClass(n.source));
        resolvedMain=(docMember||targetMembers[0]).id;
      }
    }else if(resolvedMain&&noteById.has(resolvedMain)){
      const owner=noteById.get(resolvedMain);
      if(owner.kind!=='render'||(owner.renderProjectId||'')!==rawPid){
        const sameProjectMembers=notes.filter(n=>n&&n.kind==='render'&&n.renderProjectId===rawPid);
        const docMember=sameProjectMembers.find(n=>typeof n.source==='string'&&hasDocumentClass(n.source));
        resolvedMain=(docMember||sameProjectMembers[0])?.id||'';
      }
    }
    merged[targetPid]={
      id:targetPid,
      name:proj.name,
      createdAt:proj.createdAt,
      mainNoteId:resolvedMain,
      fileTree:{
        folders:[...(proj.fileTree?.folders||[])],
        fileFolders:remappedFileFolders,
        attachmentDisplayNames:remappedDisplayNames,
        collapsedFolders:[...(proj.fileTree?.collapsedFolders||[])],
      },
      attachments:remappedAttachments,
      projectFiles:clone(proj.projectFiles||[]),
    };
  }
  for(const note of notes){
    if(note&&importedIds.has(note.id)&&note.kind==='render'&&typeof note.renderProjectId==='string'&&projectIdMap.has(note.renderProjectId)){
      note.renderProjectId=projectIdMap.get(note.renderProjectId);
    }
  }
  return Object.keys(merged).length?normalizeRenderProjects(merged):undefined;
}
/** Stage originals before the note transaction; only newly created, uncommitted
 * originals can be discarded if any later preflight or vault save fails. */
export async function stagePortableRestore(inputStore,plan,{pathMap=new Map(),titleRenames=[],assertCurrent=()=>{}}={}){
  const store=realStore(inputStore),native=store.native,token=store.info.token;let staged=[];
  const check=()=>{if(token!==store.info.token)throw Error('The vault changed during backup import.');assertCurrent();};
  const rollback=async()=>{if(token!==store.info.token)return;for(const documentId of staged){if(store.current.notes.some(n=>n.id===documentId&&n.kind==='pdf'))continue;try{await native.discardPDF({vaultToken:token,documentId});}catch{}}staged=[];};
  try{
    check();if(plan.history!==undefined){if(!native?.historyImportBackup)throw Error('Use the desktop app to restore note history.');resultOK(await native.historyImportBackup({vaultToken:token,archive:plan.history,noteIdMap:plan.noteIdMap,pathMap:Object.fromEntries(pathMap),titleRenames,validateOnly:true}),'Could not validate the backed-up note history.');check();}
    if(plan.files.length){if(!native?.restorePDFs||!native?.discardPDF)throw Error('Use the desktop app to restore PDF originals.');const result=resultOK(await native.restorePDFs({vaultToken:token,files:plan.files}),'Could not restore PDF originals.');staged=result.stagedDocumentIds||[];check();}
    return {rollback,async finish(){if(token!==store.info.token)throw Error('The notes were imported, but the vault changed before history and PDF copies finished restoring. Reopen the vault and retry the backup.');if(plan.history!==undefined){try{resultOK(await native.historyImportBackup({vaultToken:token,archive:plan.history,noteIdMap:plan.noteIdMap,pathMap:Object.fromEntries(pathMap),titleRenames}),'Could not write the backed-up history.');}catch(error){throw Error('The notes were imported, but their version history could not be fully restored: '+error.message+' Keep this backup and retry.');}}
      if(token!==store.info.token)throw Error('The notes were imported, but the vault changed before their PDF copies finished saving. Reopen the vault to check its PDFs.');
      if(plan.files.length){if(!native?.flushPDFDocuments)throw Error('Notes and originals were restored. Reopen this vault in the current desktop app to finish its annotated copies.');for(const file of plan.files){const status=resultOK(await native.flushPDFDocuments({vaultToken:token,documentId:file.documentId}),'The notes and PDF originals were restored, but an annotated copy could not finish saving. Keep this backup and check the PDF status.');if(status.state!=='ready')throw Error('The notes and PDF originals were restored, but an annotated copy is not ready: '+(status.error||status.state||'unknown status')+'. Keep this backup and retry after checking the PDF.');if(token!==store.info.token)throw Error('The vault changed while restored PDF copies were being saved.');}}staged=[];}};
  }catch(error){await rollback();throw error;}
}
