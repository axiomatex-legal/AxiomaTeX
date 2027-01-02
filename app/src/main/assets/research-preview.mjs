import {Typesetter} from './typesetter.mjs';
import {applyResearchTarget} from './research-context.mjs';
import {hasDocumentClass} from './core.mjs';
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
import {noteCompiler,DEFAULT_COMPILER,compilerDisplayName} from './compiler-config.mjs';
import {
  getNoteRenderProjectId,
  getRenderProject,
  listRenderProjectFiles,
  buildRenderProjectFileResources,
  buildRenderTreeTexResources,
  buildRenderTreeProjectAliases,
  resolveRenderRootNote,
  resolveRenderAttachmentPlan,
  renderTreeManagedPDFs,
  getRenderProjectAttachments,
  buildRenderFileAliasesForLoaded,
} from './render-file-tree.mjs';

function extractClassAndBibPackages(value){
  const stripped=String(value??'').replace(/(?<!\\)%[^\r\n]*/g,''),out=[];
  for(const m of stripped.matchAll(/\\(?:documentclass|LoadClass(?:WithOptions)?|bibliographystyle)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g)){
    for(const raw of m[1].split(',')){
      const clean=raw.trim().replace(/\.(?:cls|bst)$/i,'');
      if(/^[A-Za-z0-9][A-Za-z0-9+_.-]{0,99}$/.test(clean)&&!clean.includes('..')&&!/\.sty$/i.test(clean))out.push(clean);
    }
  }
  return out;
}

function researchPreviewContext({store,note,vault=store.current,managed=false}) {
  if(!managed&&note.kind==='beamer')note={...note,...manageBeamerDeck(note.source,note.beamer,{title:note.title})};
  const isRender=note.kind==='render';
  const renderProjectId=isRender?getNoteRenderProjectId(note):'';
  const subfileRoot=isRender&&!hasDocumentClass(note.source)?resolveRenderRootNote({current:vault},note,{projectId:renderProjectId}):null;
  const compileTargetNote=subfileRoot&&subfileRoot.id!==note.id?subfileRoot:note;
  const compiler=note.kind==='beamer'?DEFAULT_COMPILER:noteCompiler(compileTargetNote);
  const preambleFor=record=>record.kind==='render'?'':(record.preamble??vault.settings?.preamble??'');
  const extra=preambleFor(compileTargetNote);let expansion={source:compileTargetNote.source,preamble:extra,edits:[],sourceMap:[],dependencies:[],fingerprint:'',files:[],issues:[],pending:[],ok:true};
  if(String(compileTargetNote.source).includes('![[')){
    const notes=(vault.notes||[]).map(record=>record.id===note.id?note:record);if(!notes.some(record=>record.id===note.id))notes.push(note);
    expansion=expandEmbedsForPDF(compileTargetNote.source,{resolver:createEmbedResolver({notes,attachments:storeEmbedAttachments(store),getPreamble:preambleFor}),noteId:compileTargetNote.id,preamble:extra});
  }
  expansion.originalSource=compileTargetNote.source;expansion.originalPreamble=extra;
  const look=normalizeAppearance(vault.settings?.appearance,vault.settings?.fontSize),appearance=isRender?null:pdfAppearanceForNote(compileTargetNote,look);
  return {note,compileTargetNote,renderProjectId,compiler,extra,expansion,appearance,
    signature:JSON.stringify([extra,expansion.preamble,expansion.fingerprint,expansion.issues,appearance,compiler,renderProjectId,compileTargetNote.id,compileTargetNote.id!==note.id?compileTargetNote.source:''])};
}

/** The proposed document gets the same shared, embed and appearance context as
 * a normal compile, while its note record and all dependent records stay isolated. */
export function prepareResearchPreviewDocument(options) {
  const prepared=researchPreviewContext(options),{note,compileTargetNote,compiler,expansion,appearance}=prepared;
  const documentOptions={title:compileTargetNote.title,extraPreamble:expansion.preamble,pdfSettings:compileTargetNote.pdfSettings,pdfAppearance:appearance,documentIdentity:resolveDocumentIdentity(compileTargetNote),compiler};
  const document=note.kind==='beamer'?null:note.kind==='render'?makeRenderDocument(expansion.source,documentOptions):makeNoteDocument(expansion.source,documentOptions);
  return {...prepared,document,requestedPackages:explicitPackages(expansion.source,expansion.preamble)};
}

/** A real, isolated compilation of a proposed edit. Never modifies a vault.
 * The workflow receives a disposer and must discard its approval after edits. */
export function createResearchPreview({store,createTypesetter=opts=>new Typesetter(opts)}) {
  const active=new Map();
  function cancel(container){const previous=active.get(container);if(previous){previous.cancelled=true;previous.renderer?.destroy();active.delete(container);}}
  async function preview({context,source,preamble,note:candidate,container}) {
    if(!container)return {ok:false,error:'No preview surface is available.'};
    cancel(container);
    const token=store.info.token;let renderPid='',projectKey=projectFilesRevision(store),note,contextKey;
    const effectiveProjectRev=()=>renderPid?listRenderProjectFiles(store,renderPid).revision:projectFilesRevision(store);
    const task={renderer:null,cancelled:false};active.set(container,task);
    const dispose=()=>{if(active.get(container)===task)cancel(container);else {task.cancelled=true;task.renderer?.destroy();}};
    const current=()=>{try{return !task.cancelled&&active.get(container)===task&&container.isConnected&&store.info.token===token&&effectiveProjectRev()===projectKey&&(!contextKey||researchPreviewContext({store,note,managed:true}).signature===contextKey);}catch{return false;}};
    const message=document.createElement('p');message.className='research-preview-status';message.setAttribute('role','status');message.textContent='Compiling preview with PDFLaTeX…';container.replaceChildren(message);
    container.classList.add('research-pdf-preview');
    try{
      let previewVault=store.current;
      if(candidate)note=structuredClone(candidate);
      else {
        if(context?.vaultToken!==token)throw Error('The vault changed. Open a new preview.');
        previewVault=structuredClone(store.current);
        note=applyResearchTarget(previewVault,context,{source,preamble});
      }
      if(!note||typeof note.source!=='string')throw Error('The candidate has no LaTeX source.');
      const prepared=prepareResearchPreviewDocument({store,note,vault:previewVault}),{extra,expansion,appearance,compileTargetNote,compiler}=prepared;
      note=prepared.note;contextKey=prepared.signature;renderPid=prepared.renderProjectId||'';projectKey=effectiveProjectRev();
      message.textContent=`Compiling preview with ${compilerDisplayName(compiler)}…`;
      if(!current())throw Error('The preview was canceled or its vault changed.');
      const renderer=createTypesetter({lazyEngine:compiler!=='pdflatex'});
      task.renderer=renderer;
      const isRender=note.kind==='render';
      const project=renderPid?buildRenderProjectFileResources(store,renderPid):await loadVaultProjectResources(store);
      projectKey=project.revision;
      if(!current())throw Error('The preview was canceled or its vault changed.');
      const renderTreeResources=isRender?buildRenderTreeTexResources(store,compileTargetNote.id,{sourceOverrides:{[note.id]:note.source},projectId:renderPid}):[];
      const projectFolderAliases=isRender&&!renderPid?buildRenderTreeProjectAliases(store,project.texResources,{projectId:''}):[];
      const subfileSourcesText=renderTreeResources.length?[...new Set(renderTreeResources.map(r=>r.sourceText).filter(Boolean))].join('\n'):'';
      const combinedScanSource=expansion.source+(subfileSourcesText?'\n'+subfileSourcesText:'');
      const renderManagedPDFs=isRender?renderTreeManagedPDFs(store,renderPid):[];
      const renderKnownAttachments=isRender?getRenderProjectAttachments(store,renderPid,[...storeEmbedAttachments(store),...renderManagedPDFs]):[];
      const renderProjectFileSources=renderPid?(getRenderProject(store,renderPid)?.projectFiles||[]).map(f=>f.source).filter(Boolean).join('\n'):'';
      const renderAttachmentScanSource=renderProjectFileSources?combinedScanSource+'\n'+renderProjectFileSources:combinedScanSource;
      const renderAttachmentPlan=isRender?resolveRenderAttachmentPlan(renderAttachmentScanSource,store,renderKnownAttachments,{projectId:renderPid}):{attachmentPaths:[],managedPDFEntries:[],fileAliases:{}};
      const renderAttachmentHints=renderAttachmentPlan.attachmentPaths.filter(p=>!/^attachments\/embed-[A-Za-z0-9_-]{1,100}\.pdf$/.test(p)).join('\n');
      const files=await loadEmbeddedFiles({
        store,
        expansion:isRender&&renderAttachmentPlan.managedPDFEntries.length?{...expansion,files:[...expansion.files,...renderAttachmentPlan.managedPDFEntries]}:expansion,
        ...(isRender?{source:combinedScanSource+(renderAttachmentHints?'\n'+renderAttachmentHints:''),preamble:expansion.preamble}:{}),
      });
      if(!current())throw Error('The preview was canceled or its vault changed.');
      const renderFileAliases=isRender?(()=>{
        const merged={...renderAttachmentPlan.fileAliases,...buildRenderFileAliasesForLoaded(Object.keys(files),store,renderKnownAttachments,{projectId:renderPid})};
        const filtered={};
        for(const [alias,target] of Object.entries(merged))if(Object.prototype.hasOwnProperty.call(files,target))filtered[alias]=target;
        return Object.keys(filtered).length?filtered:null;
      })():null;
      await renderer.load();if(!current())throw Error('The preview was canceled.');
      let result;
      if(note.kind==='beamer')result=await compileBeamerDeck(renderer,prepared.note,{files,providedResources:project.texResources,native:store.native,extraPreamble:extra,embedExpansion:expansion,isCurrent:current});
      else {
        const requested=[...new Set([...prepared.requestedPackages,...(subfileSourcesText?explicitPackages(subfileSourcesText,''):[]),...extractClassAndBibPackages(combinedScanSource+'\n'+expansion.preamble)])],latex=prepared.document;
        const renderResources=isRender&&compiler==='pdflatex'
          ?(compileTargetNote===note?(parseBeamerDeck(note.source).isBeamer?await beamerTexResources():[]):(parseBeamerDeck(compileTargetNote.source).isBeamer?await beamerTexResources():[]))
          :[];
        if(!current())throw Error('The preview was canceled.');
        const providedResources=[...renderResources,...renderTreeResources,...projectFolderAliases,...project.texResources];
        for(let attempt=0;attempt<7;attempt++){
          const resources=await prepareNoteResources(requested,isRender?'lmodern':(appearance?.fontFamily||'lmodern'),{native:store.native,providedResources,compiler});
          if(!current())throw Error('The preview was canceled.');
          result=await renderer.document(latex,{files,...(renderFileAliases?{fileAliases:renderFileAliases}:{}),texResources:resources.texResources,compiler,includeNavigation:false,isCurrent:current});
          if(!current())throw Error('The preview was canceled.');
          if(result?.missingDataPack||result?.status===-253)break;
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
