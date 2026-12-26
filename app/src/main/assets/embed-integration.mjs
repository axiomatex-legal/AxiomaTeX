import {createEmbedResolver,embedRanges,expandEmbedsForPDF,mapExpandedRange,mapExpandedOffset,EMBED_LIMITS} from './embed-model.mjs';
import {attachmentPaths,fromBase64} from './vault-store.mjs';

const indexes=new WeakMap(),assetPaths=new WeakMap(),pdfBytes=new WeakMap();
const digest=value=>{let h=2166136261;for(let i=0;i<value.length;i++)h=Math.imul(h^value.charCodeAt(i),16777619);return (h>>>0).toString(16);};
const realStore=store=>store.realStore||store;

/** Reuse the note index across all panes. Source-only edits do not require a
 * title-index rebuild, and attachment scanning reuses unchanged note sources. */
export function createStoreEmbedResolver(store){
  store=realStore(store);const notes=store.current.notes,attachments=storeEmbedAttachments(store);
  const key=JSON.stringify([store.info.token,notes.map(note=>[note.id,note.title,note.markdownImport?.path,note.markdownImport?.aliases,note.kind,note.pdfDocument?.fileName]),attachments]);
  const previous=indexes.get(store);
  // A restore may replace a record inside the same notes array. The index
  // retains record references, so array identity alone cannot validate it.
  if(previous?.key===key&&previous.notes===notes&&previous.records.length===notes.length&&previous.records.every((note,index)=>note===notes[index]))return previous.resolver;
  const resolver=createEmbedResolver({notes,attachments,
    getPreamble:note=>note.kind==='render'?'':(note.preamble??store.current.settings.preamble??'')});
  indexes.set(store,{key,resolver,notes,records:[...notes]});return resolver;
}
export function storeEmbedAttachments(store){
  store=realStore(store);const paths=new Set(store.attachments?.keys()||[]);
  for(const note of store.current.notes){let row=assetPaths.get(note);if(!row||row.source!==note.source){row={source:note.source,paths:attachmentPaths(note.source)};assetPaths.set(note,row);}for(const path of row.paths)paths.add(path);}
  const validRel=p=>typeof p==='string'&&/^attachments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i.test(p);
  const treeFolders=store.current?.settings?.renderFileTree?.fileFolders;
  if(treeFolders&&typeof treeFolders==='object'){
    for(const key of Object.keys(treeFolders)){
      if(key.startsWith('attachment:')){const rel=key.slice(11);if(validRel(rel))paths.add(rel);}
    }
  }
  const renderProjects=store.current?.settings?.renderProjects;
  if(renderProjects&&typeof renderProjects==='object'&&!Array.isArray(renderProjects)){
    for(const proj of Object.values(renderProjects)){
      if(!proj||typeof proj!=='object')continue;
      if(Array.isArray(proj.attachments))for(const rel of proj.attachments)if(validRel(rel))paths.add(rel);
      const pf=proj.fileTree?.fileFolders;
      if(pf&&typeof pf==='object')for(const key of Object.keys(pf))if(key.startsWith('attachment:')){const rel=key.slice(11);if(validRel(rel))paths.add(rel);}
    }
  }
  const drawingMap=store.current?.settings?.drawingAttachments;
  if(drawingMap&&typeof drawingMap==='object'){
    for(const rel of Object.keys(drawingMap))if(validRel(rel))paths.add(rel);
  }
  return [...paths].map(path=>({path}));
}

/** Include Live-only and pending references in invalidation. Missing links
 * participate too, so creating/deleting/recreating their target refreshes them. */
export function getEmbedSignature(store,note,source=note?.source||''){
  if(!String(source).includes('![['))return '';
  const resolver=createStoreEmbedResolver(store),parts=[],seen=new Set();let count=0;
  function walk(text,id,depth){
    for(const ref of embedRanges(text)){
      if(++count>EMBED_LIMITS.count){parts.push('limit');return;}
      const found=resolver.resolve(ref,{fromNoteId:id});parts.push(ref.source,found.code||found.kind,found.noteId||found.path||'',found.fingerprint||'',found.selector||'',found.preamble||'',resolver.fingerprint(found.dependencies));
      const visit=found.noteId+'|'+(found.selector||'');
      if(found.ok&&found.kind==='note'&&depth<EMBED_LIMITS.depth&&!seen.has(visit)){seen.add(visit);walk(found.source,found.noteId,depth+1);}
    }
  }
  walk(source,note?.id,0);return digest(JSON.stringify(parts));
}

export function expandStoreEmbeds({store,note,source=note.source,preamble='',preview=false,resolver}){
  if(!String(source).includes('![['))return {source,preamble,originalSource:source,originalPreamble:preamble,signature:'',edits:[],sourceMap:[],dependencies:[],files:[],issues:[],pending:[],ok:true};
  resolver ||= createStoreEmbedResolver(store);
  const expansion=expandEmbedsForPDF(source,{resolver,noteId:note.id,preamble,preview});
  return {...expansion,originalSource:source,originalPreamble:preamble,signature:getEmbedSignature(store,note,source)};
}
export async function loadEmbeddedFiles({store,expansion,source=expansion.source,preamble=expansion.preamble}){
  store=realStore(store);const token=store.info.token;
  const pdfs=[...new Map((expansion.files||[]).filter(asset=>asset.kind==='pdf').map(asset=>[asset.path,asset])).values()];
  if(pdfs.length>4)throw Error('A document can embed up to four distinct PDF files. Multiple pages from each file are supported.');
  const files=await store.filesFor(source+'\n'+preamble);let pdfSize=0;
  let cache=pdfBytes.get(store);if(!cache)pdfBytes.set(store,cache=new Map());
  for(const asset of pdfs){
    const note=store.current.notes.find(row=>row.id===asset.documentId);
    if(!note||note.kind!=='pdf')throw Error('The embedded PDF is no longer in this vault.');
    const key=token+'/'+note.id+'/'+(note.pdfDocument?.sha256||note.updatedAt||'');
    let bytes=cache.get(key);
    if(!bytes){
      if(!store.native?.readPDFDocument)throw Error('Open this vault in the desktop app to embed its PDF pages.');
      const result=await store.native.readPDFDocument({vaultToken:token,documentId:note.id,variant:'original'});
      if(!result?.ok||!result.base64)throw Error(result?.error||'The embedded PDF could not be read.');
      bytes=fromBase64(result.base64);
      if(bytes.byteLength>64*1024*1024)throw Error('This embedded PDF is too large. Import a smaller copy or a PNG of the desired page.');
      cache.set(key,bytes);while(cache.size>4)cache.delete(cache.keys().next().value);
    }
    if(store.info.token!==token)throw Error('The vault changed while loading an embedded PDF.');
    pdfSize+=bytes.byteLength;if(pdfSize>128*1024*1024)throw Error('The embedded PDF files exceed 128 MiB in total. Use smaller PDFs or embed images of the desired pages.');
    files[asset.path]=bytes;
  }
  if(store.info.token!==token)throw Error('The vault changed while loading embedded files.');
  return files;
}
export async function prepareEmbeddedDocument(options){
  const expansion=expandStoreEmbeds(options),files=await loadEmbeddedFiles({store:options.store,expansion});
  return {...expansion,expansion,files};
}

/** Generated content points to its host reference. It never masquerades as
 * editable prose at the same numeric offsets in the containing note. */
export function mapEmbeddedDocument(document,expansion){
  if(!expansion?.edits?.length)return document;
  const source=expansion.originalSource,map=expansion.sourceMap,result={...document};
  if(document.sourceMap)result.sourceMap={...document.sourceMap,source,
    entries:document.sourceMap.entries.map(entry=>{
      const range=mapExpandedRange(map,entry);
      return {...entry,start:range.start,end:range.end,...(range.generated?{kind:'command',exact:false,embedded:true}:{})};
    }).filter(entry=>entry.end>entry.start)};
  const offsets=[0];for(let i=0;i<expansion.source.length;i++)if(expansion.source[i]==='\n')offsets.push(i+1);
  const remapDiagnostics=diagnostics=>{
    if(!diagnostics)return diagnostics;
    const lines=Array.isArray(diagnostics.lines)?diagnostics.lines.map(row=>row?{...row}:row):Object.fromEntries(Object.entries(diagnostics.lines||{}).map(([id,row])=>[id,row?{...row}:row]));
    for(const row of Object.values(lines)){if(row?.kind!=='source')continue;const position=offsets[Math.max(0,row.line-1)];if(position===undefined)continue;const mapped=mapExpandedOffset(map,position);row.line=source.slice(0,mapped.offset).split('\n').length;if(mapped.generated)row.embedded=true;}
    return {...diagnostics,source,preamble:expansion.originalPreamble,lines};
  };
  if(document.diagnostics)result.diagnostics=remapDiagnostics(document.diagnostics);
  if(document.diagnosticMap)result.diagnosticMap=remapDiagnostics(document.diagnosticMap);
  return result;
}
