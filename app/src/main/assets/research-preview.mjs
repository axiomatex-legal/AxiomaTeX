import {Typesetter} from './typesetter.mjs';
import {applyResearchTarget} from './research-context.mjs';
import {makeNoteDocument} from './layout.mjs';
import {makeRenderDocument} from './render-document.mjs';
import {resolveDocumentIdentity} from './document-identity.mjs';
import {normalizeAppearance,pdfAppearanceForNote} from './appearance.mjs';
import {explicitPackages} from './package-preamble.mjs';
import {prepareNoteResources,inferMissingPackage} from './note-resources.mjs';
import {loadVaultProjectResources,projectFilesRevision} from './project-files.mjs';
import {compileBeamerDeck} from './beamer-typesetter.mjs';
import {manageBeamerDeck,parseBeamerDeck} from './beamer-model.mjs';
import {beamerTexResources} from './bundled-tex-resources.mjs';
import {createEmbedResolver,expandEmbedsForPDF} from './embed-model.mjs';
import {storeEmbedAttachments,loadEmbeddedFiles} from './embed-integration.mjs';

function researchPreviewContext({store,note,vault=store.current,managed=false}) {
  if(!managed&&note.kind==='beamer')note={...note,...manageBeamerDeck(note.source,note.beamer,{title:note.title})};
  const preambleFor=record=>record.kind==='render'?'':(record.preamble??vault.settings?.preamble??'');
  const extra=preambleFor(note);let expansion={source:note.source,preamble:extra,edits:[],sourceMap:[],dependencies:[],fingerprint:'',files:[],issues:[],pending:[],ok:true};
  if(String(note.source).includes('![[')){
    const notes=vault.notes.map(record=>record.id===note.id?note:record);if(!notes.some(record=>record.id===note.id))notes.push(note);
    expansion=expandEmbedsForPDF(note.source,{resolver:createEmbedResolver({notes,attachments:storeEmbedAttachments(store),getPreamble:preambleFor}),noteId:note.id,preamble:extra});
  }
  expansion.originalSource=note.source;expansion.originalPreamble=extra;
  const look=normalizeAppearance(vault.settings?.appearance,vault.settings?.fontSize),appearance=note.kind==='render'?null:pdfAppearanceForNote(note,look);
  return {note,extra,expansion,appearance,signature:JSON.stringify([extra,expansion.preamble,expansion.fingerprint,expansion.issues,appearance])};
}

/** The proposed document gets the same shared, embed and appearance context as
 * a normal compile, while its note record and all dependent records stay isolated. */
export function prepareResearchPreviewDocument(options) {
  const prepared=researchPreviewContext(options),{note,expansion,appearance}=prepared;
  const documentOptions={title:note.title,extraPreamble:expansion.preamble,pdfSettings:note.pdfSettings,pdfAppearance:appearance,documentIdentity:resolveDocumentIdentity(note)};
  const document=note.kind==='beamer'?null:note.kind==='render'?makeRenderDocument(expansion.source,documentOptions):makeNoteDocument(expansion.source,documentOptions);
  return {...prepared,document,requestedPackages:explicitPackages(expansion.source,expansion.preamble)};
}

/** A real, isolated compilation of a proposed edit. Never modifies a vault.
 * The workflow receives a disposer and must discard its approval after edits. */
export function createResearchPreview({store}) {
  const active=new Map();
  function cancel(container){const previous=active.get(container);if(previous){previous.cancelled=true;previous.renderer.destroy();active.delete(container);}}
  async function preview({context,source,preamble,note:candidate,container}) {
    if(!container)return {ok:false,error:'No preview surface is available.'};
    cancel(container);
    const token=store.info.token,renderer=new Typesetter();let projectKey=projectFilesRevision(store),note,contextKey;
    const task={renderer,cancelled:false};active.set(container,task);
    const dispose=()=>{if(active.get(container)===task)cancel(container);else {task.cancelled=true;renderer.destroy();}};
    const current=()=>{try{return !task.cancelled&&active.get(container)===task&&container.isConnected&&store.info.token===token&&projectFilesRevision(store)===projectKey&&(!contextKey||researchPreviewContext({store,note,managed:true}).signature===contextKey);}catch{return false;}};
    const message=document.createElement('p');message.className='research-preview-status';message.setAttribute('role','status');message.textContent='Compiling preview with PDFLaTeX…';container.replaceChildren(message);
    container.classList.add('research-pdf-preview');
    try{
      if(candidate)note=structuredClone(candidate);
      else {
        if(context?.vaultToken!==token)throw Error('The vault changed. Open a new preview.');
        const vault=structuredClone(store.current);
        note=applyResearchTarget(vault,context,{source,preamble});
      }
      if(!note||typeof note.source!=='string')throw Error('The candidate has no LaTeX source.');
      const prepared=prepareResearchPreviewDocument({store,note}),{extra,expansion,appearance}=prepared;note=prepared.note;contextKey=prepared.signature;
      const [project,files]=await Promise.all([loadVaultProjectResources(store),loadEmbeddedFiles({store,expansion})]);
      // Reading native project files establishes their first revision after
      // startup. Subsequent changes invalidate this exact compilation.
      projectKey=project.revision;
      if(!current())throw Error('The preview was canceled or its vault changed.');
      await renderer.load();if(!current())throw Error('The preview was canceled.');
      let result;
      if(note.kind==='beamer')result=await compileBeamerDeck(renderer,prepared.note,{files,providedResources:project.texResources,native:store.native,extraPreamble:extra,embedExpansion:expansion,isCurrent:current});
      else {
        const requested=[...new Set(prepared.requestedPackages)],latex=prepared.document;
        const renderResources=note.kind==='render'&&parseBeamerDeck(note.source).isBeamer?await beamerTexResources():[];
        if(!current())throw Error('The preview was canceled.');
        const providedResources=[...renderResources,...project.texResources];
        for(let attempt=0;attempt<7;attempt++){
          const resources=await prepareNoteResources(requested,appearance?.fontFamily||'lmodern',{native:store.native,providedResources});
          if(!current())throw Error('The preview was canceled.');
          result=await renderer.document(latex,{files,texResources:resources.texResources});
          if(!current())throw Error('The preview was canceled.');
          const missing=result.status!==0?inferMissingPackage(result.log):null;
          if(!missing||requested.includes(missing)||attempt===6)break;
          requested.push(missing);
        }
      }
      if(!current())throw Error('The preview was canceled.');
      if(result?.status!==0||!result?.pdf)throw Error(result?.log||'This candidate could not be compiled.');
      message.textContent='Rendering preview…';
      const pages=await renderer.pages(result.pdf,Math.max(240,Math.min(760,container.clientWidth-24)),current);
      if(!pages||!current())throw Error('The preview was canceled.');
      container.replaceChildren(pages);
      return {ok:true,dispose,isCurrent:current,bytes:result.pdf,log:result.log||'',projectRevision:projectKey};
    }catch(error){
      const text=error.message||String(error);
      if(current()){
        const summary=document.createElement('p');summary.textContent='Preview could not compile. Your saved content is unchanged.';
        const details=document.createElement('details'),label=document.createElement('summary'),log=document.createElement('pre');label.textContent='Compilation details';log.textContent=text;details.append(label,log);container.replaceChildren(summary,details);
      }
      dispose();return {ok:false,error:text,dispose};
    }
  }
  return {preview,cancel,dispose(){for(const container of [...active.keys()])cancel(container);}};
}
