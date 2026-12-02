import {prepareEmbeddedDocument} from './embed-integration.mjs';
import {Typesetter} from './typesetter.mjs';
import {makeNoteDocument} from './layout.mjs';
import {normalizeAppearance,pdfAppearanceForNote} from './appearance.mjs';
import {explicitPackages} from './package-preamble.mjs';
import {prepareNoteResources,inferMissingPackage} from './note-resources.mjs';
import {loadVaultProjectResources} from './project-files.mjs';
import {resolveDocumentIdentity} from './document-identity.mjs';
import {exportPDFHighlights} from './pdf-highlights.mjs';
import {compilerError} from './tex-error.mjs';
import {PDF_ANNOTATION_LIMITS} from './pdf-annotations.mjs';

/** Annotation appendices use the same PDFLaTeX document builder, resources and
 * per-note layout as an ordinary note. No editor pane is opened or repurposed. */
export async function compileAnnotationNotes(store,notes,{isCurrent=()=>true,onProgress=()=>{},signal}={}){
  if(!Array.isArray(notes)||notes.length>PDF_ANNOTATION_LIMITS.notes)throw Error('Choose at most 2,000 Annotation Notes to typeset.');
  const abortError=()=>new DOMException('PDF annotation export was cancelled.','AbortError');
  if(signal?.aborted)throw abortError();
  if(!notes.length)return new Map();
  const renderer=new Typesetter(),result=new Map(),token=store.info.token;let totalBytes=0;
  const abort=()=>renderer.destroy();signal?.addEventListener('abort',abort,{once:true});
  const check=()=>{if(signal?.aborted)throw abortError();if(token!==store.info.token||!isCurrent())throw Error('The PDF or its Annotation Notes changed. Export again to include the current version.');};
  try{
    await renderer.load();check();
    const project=await loadVaultProjectResources(store);check();
    const look=normalizeAppearance(store.current.settings.appearance,store.current.settings.fontSize);
    for(let i=0;i<notes.length;i++){
      check();const note=notes[i];
      if(!note?.id||typeof note.source!=='string'||note.source.length>PDF_ANNOTATION_LIMITS.source||result.has(note.id))throw Error('An Annotation Note has invalid source or a repeated identifier.');
      if(note.resolvedPreamble!==undefined&&(typeof note.resolvedPreamble!=='string'||note.resolvedPreamble.length>PDF_ANNOTATION_LIMITS.source))throw Error('An Annotation Note has an invalid or excessive resolved preamble.');
      const preamble=note.resolvedPreamble??note.preamble??note.effectivePreamble??store.current.settings.preamble??'',style=pdfAppearanceForNote(note,look);
      onProgress(`Typesetting Annotation Note ${i+1} of ${notes.length}: ${note.title}`);
      const embedded=await prepareEmbeddedDocument({store,note,preamble});check();
      if(embedded.pending.length)throw Error('Open “'+note.title+'” and choose Yes or No for its embedded content’s PDF inclusion, then export again.');
      const embedError=embedded.issues.find(issue=>issue.severity==='error');if(embedError)throw Error('“'+note.title+'”: '+embedError.message);
      const requested=explicitPackages(embedded.source,embedded.preamble),files=embedded.files;
      const source=makeNoteDocument(embedded.source,{title:note.title,extraPreamble:embedded.preamble,pdfSettings:note.pdfSettings,pdfAppearance:style,documentIdentity:resolveDocumentIdentity(note)});
      let compiled;
      for(let attempt=0;attempt<7;attempt++){
        const resources=await prepareNoteResources(requested,style?.fontFamily||'lmodern',{providedResources:project.texResources,native:store.native||globalThis.Native});check();
        compiled=await renderer.document(source,{files,texResources:resources.texResources});check();
        const missing=compiled.status?inferMissingPackage(compiled.log):null;
        if(!missing||requested.includes(missing)||attempt===6)break;
        requested.push(missing);
      }
      if(compiled?.status!==0||!compiled.pdf){const detail=compilerError(compiled?.log||'')?.summary||'Check this note’s LaTeX.';throw Error(`“${note.title}” could not be typeset. ${detail} You can still export highlights and LaTeX source comments.`);}
      const pdf=note.pdfHighlights?.length?await exportPDFHighlights(compiled.pdf,{source:note.source,highlights:note.pdfHighlights}):compiled.pdf;
      check();totalBytes+=pdf.byteLength;if(totalBytes>PDF_ANNOTATION_LIMITS.notePDFBytes)throw Error('The typeset Annotation Notes exceed 64 MiB. Export fewer notes, or export their editable source comments.');result.set(note.id,pdf instanceof Uint8Array?pdf:new Uint8Array(pdf));
    }
    return result;
  }catch(error){if(signal?.aborted)throw abortError();throw error;}
  finally{signal?.removeEventListener('abort',abort);renderer.destroy();}
}
