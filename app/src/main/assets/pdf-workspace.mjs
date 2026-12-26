import {pdfAnnotationDraft} from './pdf-notebook.mjs';
import {uid,now,toBase64,fromBase64,attachmentPaths,validVault,MAX_VAULT} from './vault-store.mjs';
import {normalizePDFDocumentMetadata,normalizePDFAnnotation,getPDFAnnotationNotes,cleanPDFFileName,validPDFDocumentUUID} from './pdf-annotations.mjs';
import {compileAnnotationNotes} from './pdf-annotation-compile.mjs';
import {exportAnnotatedPDFInWorker} from './pdf-annotation-export-client.mjs';
import {restoreVaultProjectFiles,loadVaultProjectResources,projectFilesRevision} from './project-files.mjs';
import {getEmbedSignature} from './embed-integration.mjs';

const safeName=name=>cleanPDFFileName(name);
export function uniquePDFNoteTitle(notes,title){let result=String(title||'Annotation Note').slice(0,1950),i=2;const used=new Set(notes.map(n=>n.title.trim().toLocaleLowerCase()));const base=result;while(used.has(result.trim().toLocaleLowerCase()))result=base+' ('+i+++')';return result;}
export function validatePDFOrigins(data,{requireUUID=false}={}){
  const documents=new Map();
  for(const note of data.notes||[])if(note.kind==='pdf'){
    if(requireUUID&&!validPDFDocumentUUID(note.id))throw Error('A PDF note has an invalid document identifier.');
    documents.set(note.id,normalizePDFDocumentMetadata(note.pdfDocument,{strict:true}));
  }
  for(const note of data.notes||[])if(note.kind==='annotation'&&!documents.get(note.pdfAnnotation?.documentId)?.annotations.some(a=>a.id===note.pdfAnnotation?.anchorId))throw Error('An Annotation Note must retain its source PDF and selected passage.');
  return true;
}
/** All note changes go through the ordinary vault transaction. PDF bytes are
 * staged first; a failed commit cannot strand a visible note without its PDF. */
export function createPDFWorkspace({store,beforeAction=()=>true,onError=()=>{},onProgress=()=>{}}){
  const native=store.native;
  const requireUUID=Boolean(native?.ensurePDFDocument);
  const copyChecks=new Map();
  const documentFor=id=>store.current.notes.find(n=>n.kind==='pdf'&&n.id===id);
  const check=token=>{if(token!==store.info.token)throw Error('The vault changed. Repeat this action in the current vault.');};
  async function call(method,payload,token=store.info.token){if(!native?.[method])throw Error('PDF annotations are available in the installed Windows app.');const result=await native[method]({...payload,vaultToken:token});check(token);if(!result?.ok){if(result?.cancelled)return result;throw Error(result?.error||'The PDF operation could not be completed.');}return result;}
  function commit(change){const before=structuredClone(store.current);try{change();validatePDFOrigins(store.current,{requireUUID});if(!validVault(store.current)||JSON.stringify(store.current).length>MAX_VAULT)throw Error('This vault is full. Use another vault for these annotations.');if(!store.save('pdf-annotations'))throw Error(store.error||'The annotations could not be saved.');}catch(error){Object.assign(store.current,before);store.notify('pdf-annotation-rollback');throw error;}}
  const state=id=>{const doc=documentFor(id);return doc?{documentId:id,annotations:doc.pdfDocument.annotations,notes:getPDFAnnotationNotes(store.current.notes,id)}:null;};
  async function checkCopy(documentId,token){
    const key=token+':'+documentId,serial=(copyChecks.get(key)||0)+1;
    copyChecks.set(key,serial);
    try{
      const result=await call('flushPDFDocuments',{documentId},token);
      if(copyChecks.get(key)!==serial)return;
      if(result.state!=='ready')onError('Your annotations are saved. The PDF copy needs attention: '+(result.error||result.state));
    }catch(error){
      if(copyChecks.get(key)===serial&&token===store.info.token)onError('Your annotations are saved. The PDF copy needs attention: '+error.message);
    }
  }
  async function read(id){const token=store.info.token,doc=documentFor(id);if(!doc)throw Error('This PDF is no longer in the vault.');const result=await call('readPDFDocument',{documentId:id,variant:'original'},token);return {name:doc.pdfDocument.fileName,bytes:fromBase64(result.base64),documentId:id};}
  async function restoreResources(resources,token,createdProjectFiles=[],importedAttachments=[]){
    const paths={};if(!resources)return {paths,createdProjectFiles,importedAttachments};
    // Support files are imported only if names are free or contents identical;
    // the native project store refuses to overwrite a conflicting style.
    if(resources.projectFiles?.length){
      let beforeNames=new Set(),beforeKnown=false;
      try{
        const listed=native?.listProjectFiles?await native.listProjectFiles({vaultToken:token}):null;
        if(listed?.ok&&Array.isArray(listed.files)){
          beforeNames=new Set(listed.files.map(item=>String(item.name||'').toLowerCase()));
          beforeKnown=true;
        }
      }catch{}
      const restored=await restoreVaultProjectFiles(store,resources.projectFiles);
      const restoredHashes=new Map();
      if(Array.isArray(restored?.files)){
        for(const item of restored.files){
          if(item?.name&&item.hash!==undefined)restoredHashes.set(String(item.name).toLowerCase(),item.hash);
        }
      }
      if(beforeKnown&&restored?.imported!==0){
        for(const file of resources.projectFiles){
          const name=String(file?.name||'');
          const key=name.toLowerCase();
          if(name&&!beforeNames.has(key))createdProjectFiles.push({name,hash:restoredHashes.get(key)});
        }
      }
      check(token);
    }
    for(const file of resources.attachments||[]){
      const imported=await call('importAttachment',{name:file.path.split('/').at(-1),base64:file.base64},token);
      if(imported?.path)importedAttachments.push(imported.path);
      paths[file.path]=imported.path;
    }
    return {paths,createdProjectFiles,importedAttachments};
  }
  function buildRecoveryRecords(ensured,id,paths={}){
    const recovered=ensured.recovery,original=recovered.document,stamp=now(),mapping=new Map([[original.id,id]]);
    const doc={...structuredClone(original),id,kind:'pdf',source:'',title:uniquePDFNoteTitle(store.current.notes,original.title),pdfDocument:{...ensured.pdfDocument,annotations:structuredClone(original.pdfDocument.annotations)},updatedAt:stamp};
    const notes=recovered.notes.map(item=>{const note=structuredClone(item);mapping.set(note.id,uid());return note;});
    const titleMap=new Map([[original.title,doc.title]]),occupied=[...store.current.notes,doc];
    for(const note of notes){const old=note.title;note.title=uniquePDFNoteTitle(occupied,note.title);titleMap.set(old,note.title);occupied.push(note);}
    const rewrite=value=>{if(typeof value==='string'){for(const [before,after]of Object.entries(paths))value=value.split(before).join(after);return value.replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g,(all,title,alias)=>{const trimmed=title.trim();if(titleMap.has(trimmed))return '[['+titleMap.get(trimmed)+(alias||'')+']]';for(let pos=trimmed.lastIndexOf('#');pos>0;pos=trimmed.lastIndexOf('#',pos-1)){const base=trimmed.slice(0,pos).trim();if(titleMap.has(base))return '[['+titleMap.get(base)+trimmed.slice(pos)+(alias||'')+']]';}return all;});}if(Array.isArray(value))return value.map(rewrite);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,rewrite(v)]));return value;};
    const restored=notes.map(note=>{note=rewrite(note);note.id=mapping.get(note.id);note.kind='annotation';note.pdfAnnotation={documentId:id,anchorId:note.pdfAnnotation.anchorId};if(typeof note.resolvedPreamble==='string')note.preamble=note.resolvedPreamble;else if(note.preamble===undefined&&typeof note.effectivePreamble==='string')note.preamble=note.effectivePreamble;else if(note.preamble===undefined)note.preamble='';delete note.resolvedPreamble;delete note.effectivePreamble;note.updatedAt=stamp;return note;});
    return {doc,restored};
  }
  function validateRecoveryCandidate(ensured,id){
    const {doc,restored}=buildRecoveryRecords(ensured,id,{});
    const candidate={...store.current,notes:[...store.current.notes,doc,...restored]};
    validatePDFOrigins(candidate,{requireUUID});
    if(!validVault(candidate)||JSON.stringify(candidate).length>MAX_VAULT)throw Error('This vault is full. Use another vault for these annotations.');
  }
  function importRecovery(ensured,id,paths){
    const {doc,restored}=buildRecoveryRecords(ensured,id,paths);
    commit(()=>store.current.notes.push(doc,...restored));return doc;
  }
  async function prepareOpen(file,{isCurrent=()=>true}={}){
    const token=store.info.token;if(!native?.inspectPDFDocument)return file;
    const inspected=await call('inspectPDFDocument',{base64:toBase64(file.bytes)},token);if(!isCurrent())return null;
    if(!inspected.isAnnotated){const existing=store.current.notes.find(note=>note.kind==='pdf'&&note.pdfDocument.sha256===inspected.sha256);return existing?read(existing.id):file;}
    if(!await beforeAction())throw Error(store.error||'Save the vault before importing Annotation Notes.');check(token);
    const id=uid(),ensured=await call('ensurePDFDocument',{documentId:id,name:safeName(file.name),base64:toBase64(file.bytes)},token);
    const createdProjectFiles=[],importedAttachments=[];
    let committed=false;
    try{
      if(!isCurrent())throw Error('This PDF pane changed while opening the file.');
      // Pre-validate vault capacity and metadata before importing any support
      // files or attachments, and read the immutable original before committing.
      validateRecoveryCandidate(ensured,id);
      const stagedOriginal=await call('readPDFDocument',{documentId:id,variant:'original'},token);
      if(!isCurrent())throw Error('This PDF pane changed while opening the file.');
      const restoredResources=await restoreResources(ensured.recovery?.resources,token,createdProjectFiles,importedAttachments);
      if(!isCurrent())throw Error('This PDF pane changed while importing its notes.');
      const doc=importRecovery(ensured,id,restoredResources.paths);committed=true;
      onProgress('Imported the PDF and '+ensured.recovery.notes.length+' editable Annotation Notes into '+store.info.name+'.');
      return {name:doc.pdfDocument.fileName,bytes:fromBase64(stagedOriginal.base64),documentId:id};
    }catch(error){
      if(!committed){
        for(const entry of createdProjectFiles){
          const name=typeof entry==='string'?entry:entry?.name;
          if(!name)continue;
          let hash=typeof entry==='object'?entry.hash:undefined;
          if(hash===undefined&&native?.readProjectFile){
            try{
              const info=await native.readProjectFile({vaultToken:token,name});
              if(info?.ok&&info.file?.hash!==undefined)hash=info.file.hash;
            }catch{}
          }
          try{
            const payload=hash!==undefined?{vaultToken:token,name,expectedHash:hash}:{vaultToken:token,name};
            await native.deleteProjectFile?.(payload);
          }catch{}
        }
        if(importedAttachments.length&&native?.discardAttachments){
          for(let i=0;i<importedAttachments.length;i+=300){
            try{await native.discardAttachments({vaultToken:token,paths:importedAttachments.slice(i,i+300)});}catch{}
          }
        }
        try{await native.discardPDF?.({vaultToken:token,documentId:id});}catch{}
      }
      throw error;
    }
  }
  async function annotate({documentId,file,selection,kind='highlight',noteTemplate='note',color='#ffe66d',annotationId,isCurrent=()=>true,onManaged=()=>{}}){
    if(!await beforeAction())throw Error(store.error||'Save this vault before annotating.');
    const token=store.info.token;let doc=documentFor(documentId),staged=null;
    if(!doc){if(!file?.bytes)throw Error('Open a PDF before selecting text.');const id=uid();staged=await call('ensurePDFDocument',{documentId:id,name:safeName(file.name),base64:toBase64(file.bytes)},token);doc={id,title:uniquePDFNoteTitle(store.current.notes,safeName(file.name).replace(/\.pdf$/i,'')),kind:'pdf',source:'',pdfDocument:staged.pdfDocument,updatedAt:now()};}
    try{
      check(token);if(!isCurrent())throw Error('The PDF changed. Select its text again.');
      if(staged?.isAnnotated)throw Error('Reopen this annotated PDF to restore its existing notes before adding another annotation.');
      let anchor=annotationId?doc.pdfDocument.annotations.find(item=>item.id===annotationId):null;
      if(annotationId&&!anchor)throw Error('This selected passage was removed. Select it again.');
      if(!anchor)anchor=normalizePDFAnnotation({id:uid(),quote:selection?.quote,segments:selection?.segments,color,highlight:true,createdAt:now(),updatedAt:now()},{pageCount:doc.pdfDocument.pageCount,strict:true});
      const draft=pdfAnnotationDraft(noteTemplate);
      const annotationNote=kind==='note'?{id:uid(),kind:'annotation',title:uniquePDFNoteTitle([...store.current.notes,...(staged?[doc]:[])],`${draft.label} on ${doc.title} · p. ${anchor.segments[0].page}`),source:draft.source,preamble:'',pdfAnnotation:{documentId:doc.id,anchorId:anchor.id},createdAt:now(),updatedAt:now()}:null;
      commit(()=>{if(staged)store.current.notes.push(doc);const current=documentFor(doc.id);if(!annotationId)current.pdfDocument.annotations.push(anchor);current.updatedAt=now();if(annotationNote)store.current.notes.push(annotationNote);});
      onManaged(doc.id);void checkCopy(doc.id,token);return {documentId:doc.id,annotationId:anchor.id,...(annotationNote?{noteId:annotationNote.id}:{})};
    }catch(error){if(staged?.created)await native.discardPDF?.({vaultToken:token,documentId:doc.id});throw error;}
  }
  async function update(documentId,patch){if(!await beforeAction())return false;const doc=documentFor(documentId);if(!doc)throw Error('The source PDF is unavailable.');const token=store.info.token;commit(()=>{const list=doc.pdfDocument.annotations,index=list.findIndex(a=>a.id===patch.annotationId);if(index<0)throw Error('This annotation was already removed.');if(patch.remove){if(getPDFAnnotationNotes(store.current.notes,documentId,patch.annotationId).length)list[index]={...list[index],highlight:false,updatedAt:now()};else list.splice(index,1);}else list[index]=normalizePDFAnnotation({...list[index],...(patch.color?{color:patch.color}:{}),...(typeof patch.highlight==='boolean'?{highlight:patch.highlight}:{}),updatedAt:now()},{pageCount:doc.pdfDocument.pageCount,strict:true});doc.updatedAt=now();});void checkCopy(documentId,token);return true;}
  async function exportPDF(documentId,{includeNotes=true,file,signal,onProgress:reportProgress}={}){
    if(!await beforeAction())return false;const token=store.info.token;
    const controller=new AbortController();
    const abortExport=()=>{if(!controller.signal.aborted)controller.abort();};
    if(signal?.aborted)abortExport();
    else signal?.addEventListener('abort',abortExport,{once:true});
    const unsub=store.subscribe?.(()=>{if(store.info.token!==token)abortExport();});
    const emitProgress=info=>{const text=typeof info==='string'?info:info?.message||'Building the annotated PDF…';onProgress(text);reportProgress?.(text);};
    const ensureNotAborted=()=>{if(controller.signal.aborted){const err=Error('Export cancelled.');err.name='AbortError';throw err;}};
    try{
      ensureNotAborted();
      await loadVaultProjectResources(store);check(token);ensureNotAborted();const doc=documentFor(documentId);
      if(!doc){if(!file)throw Error('Open a PDF to export.');return call('exportAnnotatedPDF',{filename:safeName(file.name),base64:toBase64(file.bytes)},token);}
      const notes=getPDFAnnotationNotes(store.current.notes,documentId).map(note=>{const resolvedPreamble=note.preamble??store.current.settings.preamble??'';return {...structuredClone(note),effectivePreamble:resolvedPreamble,resolvedPreamble};}),snapshot=structuredClone(doc);
      const signature=()=>JSON.stringify([documentFor(documentId),getPDFAnnotationNotes(store.current.notes,documentId),getPDFAnnotationNotes(store.current.notes,documentId).map(note=>getEmbedSignature(store,note)),store.current.settings.preamble,store.current.settings.appearance,projectFilesRevision(store)]);let baseline=signature();const current=()=>!controller.signal.aborted&&token===store.info.token&&signature()===baseline;
      const original=await read(documentId);ensureNotAborted();if(!current())throw Error('The PDF notes changed. Export again.');
      const notePDFs=includeNotes&&notes.length?await compileAnnotationNotes(store,notes,{isCurrent:current,onProgress:emitProgress,signal:controller.signal}):new Map();
      ensureNotAborted();
      const attachments=[],paths=attachmentPaths(JSON.stringify(notes));
      for(let i=0;i<paths.length;i+=50){ensureNotAborted();attachments.push(...(await call('readAttachments',{paths:paths.slice(i,i+50)},token)).files);}
      ensureNotAborted();
      const projects=native?.backupProjectFiles?await call('backupProjectFiles',{},token):{files:[]};
      ensureNotAborted();if(!current())throw Error('The PDF notes changed. Export again.');emitProgress('Building the annotated PDF…');
      const result=await exportAnnotatedPDFInWorker({originalBytes:original.bytes,document:snapshot,notes,notePDFs,resources:{attachments,projectFiles:projects.files}},{signal:controller.signal,onProgress:emitProgress});
      ensureNotAborted();if(!current())throw Error('The PDF notes changed during export. Export again.');
      const saved=await call('exportAnnotatedPDF',{filename:doc.pdfDocument.fileName.replace(/\.pdf$/i,'')+'-annotated.pdf',base64:toBase64(result.bytes)},token);
      if(saved.ok)emitProgress(result.warnings?.join(' ')||'Exported highlights, comments, and editable LaTeX'+(includeNotes&&notes.length?' with typeset Annotation Notes.':'.'));return saved;
    }catch(error){
      if(error?.name==='AbortError'||controller.signal.aborted)return {ok:false,cancelled:true};
      throw error;
    }finally{
      signal?.removeEventListener('abort',abortExport);
      unsub?.();
    }
  }
  return {state,read,prepareOpen,annotate,update,exportPDF,validate:()=>validatePDFOrigins(store.current,{requireUUID})};
}
