/** Drawing adapters use the same note identity, preamble and resource contracts
 * as the workspace. A label's linked note never supplies its math context. */
import {extractLatexContext,extractDocumentBody} from './core.mjs';
import {parseBeamerDeck} from './beamer-model.mjs';
import {getBeamerLivePreamble} from './beamer-typesetter.mjs';
import {readResearchTarget} from './research-context.mjs';
import {loadVaultProjectResources,projectFilesRevision} from './project-files.mjs';
import {prepareNoteResources} from './note-resources.mjs';
import {explicitPackages} from './package-preamble.mjs';
import {beamerTexResources} from './bundled-tex-resources.mjs';
import {loadEmbeddedFiles} from './embed-integration.mjs';

function drawingBaseContextRevision(store,reference){
  const note=reference?.noteId?store.current.notes.find(note=>note.id===reference.noteId):null;
  return JSON.stringify([store.info.token,reference||null,note?.source,note?.preamble,
    reference?.frameId?note?.beamer:null,store.current.settings.preamble]);
}

export function drawingContextRevision(store,reference){
  const note=reference?.noteId?store.current.notes.find(note=>note.id===reference.noteId):null;
  return JSON.stringify([store.info.token,reference||null,note?.source,note?.preamble,
    reference?.frameId?note?.beamer:null,store.current.settings.preamble,projectFilesRevision(store)]);
}

function stripUnescapedLatexComments(text){
  return String(text||'').split(/\r?\n/).map(line=>{
    for(let i=0;i<line.length;i++){
      if(line[i]==='%'){
        let bs=0;for(let j=i-1;j>=0&&line[j]==='\\';j--)bs++;
        if(bs%2===0)return line.slice(0,i);
      }
    }
    return line;
  }).join('\n');
}

export function createDrawingContextProvider({store,getAux=()=>''}={}){
  if(!store)throw TypeError('Drawing math needs its vault.');
  return async(reference,{sources=[]}={})=>{
    const token=store.info.token,baseSignature=drawingBaseContextRevision(store,reference),target=reference?readResearchTarget(store.current,reference):null;
    if(reference&&!target)throw Error('The drawing’s math context note or slide is no longer available. Choose another context before rendering this label.');
    if(target?.kind==='pdf')throw Error('A PDF file has no editable LaTeX context. Use a note, Annotation Note, or slide as the math context.');
    const note=target?.note,isBeamer=note?.kind==='beamer';
    let preamble;
    if(isBeamer){
      const localPreamble=note.preamble??store.current.settings.preamble??'';
      const context=extractLatexContext(target.frameId?target.source:'');
      preamble=[getBeamerLivePreamble(note.source,localPreamble),context.preamble,context.definitions].filter(Boolean).join('\n');
    }else if(target){
      const document=extractDocumentBody(target.source),context=extractLatexContext(target.source,document.isFullDocument?document.endOffset:target.source.length);
      preamble=[target.kind==='render'?'':(target.preamble||''),context.preamble,context.definitions].filter(Boolean).join('\n');
    }else preamble='';
    const project=await loadVaultProjectResources(store);
    if(token!==store.info.token||baseSignature!==drawingBaseContextRevision(store,reference)||projectFilesRevision(store)!==project.revision){
      throw Error('The drawing’s LaTeX context changed. Preview the label again.');
    }
    const signature=drawingContextRevision(store,reference);
    const current=()=>{if(token!==store.info.token||signature!==drawingContextRevision(store,reference))throw Error('The drawing’s LaTeX context changed. Preview the label again.');};
    const bundled=isBeamer?await beamerTexResources():[];current();
    const names=explicitPackages(sources.join('\n'),preamble),resources=await prepareNoteResources(names,'lmodern',{providedResources:[...bundled,...project.texResources]});current();
    if(!resources.packageResult.ok)throw Error((resources.packageResult.errors||[]).join('\n')||'The drawing’s required LaTeX packages are unavailable.');
    const source=sources.join('\n'),files=await loadEmbeddedFiles({store,expansion:{files:[],source,preamble},source,preamble});current();
    const aux=target?String(getAux(reference)||''):'';
    if(/\\(?:ref|eqref|pageref|autoref|cref|Cref|cite|citet|citep)\b/.test(stripUnescapedLatexComments(source))&&!aux)throw Error('Compile the original context note or presentation before previewing labels that use references or citations.');
    return {preamble,aux,files,texResources:resources.texResources,signature};
  };
}

/** Called only after note IDs and attachment paths are known. Existing drawings
 * are never rewritten. Missing imported targets receive unresolved identities
 * so a same-titled or colliding destination note cannot acquire their links. */
export async function remapDrawingBackupRecords(records,{noteIdMap,originalNotes=[],notes=[],attachmentMap=new Map()}={}){
  const result=structuredClone(records),sourceNotes=new Map(originalNotes.map(note=>[note.id,note])),destinations=new Map(notes.map(note=>[note.id,note])),missing=new Map(),frames=new Map();
  const target=async old=>{
    if(!old)return old;if(noteIdMap.has(old)&&sourceNotes.has(old))return noteIdMap.get(old);
    if(!missing.has(old)){
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('AxiomaTeX unresolved drawing note\0'+old));
      const base='missing-note-'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
      let next=base,suffix=1;while(destinations.has(next))next=base+'-'+suffix++;missing.set(old,next);
    }return missing.get(old);
  };
  const frame=(noteId,frameId)=>{
    if(!frameId)return null;
    if(!frames.has(noteId)){
      const original=sourceNotes.get(noteId),destination=destinations.get(noteIdMap.get(noteId)),map=new Map();
      if(original&&destination){const before=parseBeamerDeck(original.source,original.beamer),after=parseBeamerDeck(destination.source,destination.beamer);
        if(before.frames.length!==after.frames.length)throw Error('A presentation changed structure while restoring drawing labels. No drawings were imported.');
        before.frames.forEach((item,index)=>map.set(item.id,after.frames[index].id));
      }frames.set(noteId,map);
    }
    return frames.get(noteId).get(frameId)||frameId;
  };
  for(const record of result||[])for(const item of record.project?.items||[]){
    if(item.type==='image'&&typeof item.attachmentPath==='string'){item.attachmentPath=attachmentMap.get(item.attachmentPath)||item.attachmentPath;continue;}
    if(item.type!=='math')continue;
    if(item.noteId)item.noteId=await target(item.noteId);
    if(item.context?.noteId){const old=item.context.noteId;item.context={...item.context,noteId:await target(old),frameId:frame(old,item.context.frameId)};}
    if(typeof item.latex==='string')item.latex=item.latex.replace(/attachments\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi,path=>attachmentMap.get(path)||path);
  }
  return result;
}
