/** A small provenance strip; its linked note uses the ordinary full editor. */
import {projectFilesRevision} from './project-files.mjs';

export function createPDFNoteOrigin({root,store,getNote,onRename,onAddStyle}){
  const section=document.createElement('details');section.className='pdf-note-origin';section.hidden=true;
  const summary=document.createElement('summary'),kind=document.createElement('strong');kind.textContent='Annotation Note';
  const name=document.createElement('span'),rename=document.createElement('button'),addStyle=document.createElement('button'),open=document.createElement('button');open.type='button';open.textContent='Open source PDF';
  rename.type='button';rename.textContent='Rename note';rename.title='Edit this Annotation Note’s title';rename.setAttribute('aria-label','Rename Annotation Note');
  addStyle.type='button';addStyle.textContent='+ Style (.sty)';addStyle.title='Add or upload a LaTeX style file (.sty) for this Annotation Note';addStyle.dataset.id='annotation-add-sty';
  const state=document.createElement('small');state.className='pdf-copy-state';
  summary.append(kind,name,state,addStyle,rename,open);const quote=document.createElement('blockquote'),detail=document.createElement('p');detail.className='pdf-copy-detail';section.append(summary,quote,detail);
  (root.querySelector('.note-header-row')||root.querySelector('.note-heading'))?.after(section);
  let signature='',pollSignature='',lastCopyState='',timer=null,disposed=false,request=0;
  async function copyStatus(){
    timer=null;const note=getNote(),id=note?.kind==='annotation'&&note.pdfAnnotation?.documentId,token=store.info.token,job=++request;
    if(!id||!store.native?.pdfDocumentStatus)return;
    try{const result=await store.native.pdfDocumentStatus({vaultToken:token,documentId:id});if(disposed||job!==request||store.info.token!==token||getNote()?.pdfAnnotation?.documentId!==id)return;
      if(!result?.ok||result.state==='error'||result.state==='unavailable'){lastCopyState='error';state.textContent='PDF needs attention';detail.textContent=result.error||'The vault PDF copy could not be updated. Your note source is saved.';state.dataset.error='true';}
      else if(result.state==='ready'){lastCopyState='ready';state.textContent='PDF saved';detail.textContent='A separate annotated copy is saved in this vault. Export to include typeset Annotation Note pages.';delete state.dataset.error;}
      else{lastCopyState=result.state||'updating';state.textContent='Saving PDF…';detail.textContent='Your note source is saved. The annotated PDF copy is updating.';delete state.dataset.error;timer=setTimeout(copyStatus,1000);}
    }catch(error){if(!disposed&&job===request){lastCopyState='error';state.textContent='PDF needs attention';state.dataset.error='true';detail.textContent=error.message;}}
  }
  open.onclick=event=>{event.preventDefault();event.stopPropagation();const link=getNote()?.pdfAnnotation;if(link)root.dispatchEvent(new CustomEvent('axiom-open-pdf-origin',{bubbles:true,detail:{...link}}));};
  addStyle.onclick=event=>{
    event.preventDefault();event.stopPropagation();
    if(onAddStyle)onAddStyle();
    else{
      const panel=root.querySelector('[data-id="packages-panel"]');
      if(panel){panel.hidden=false;panel.open=true;panel.querySelector('[data-id="upload-sty-button"]')?.focus();}
    }
  };
  rename.onclick=event=>{event.preventDefault();event.stopPropagation();const note=getNote();if(note?.kind!=='annotation')return;
    // Validation, wiki-link rewrites, history, and saving belong to the normal
    // note-title transaction. This action only opens that existing edit path.
    if(onRename)onRename(note.id);else{const title=root.querySelector('[data-id="note-title"]');title?.focus();title?.select();}
  };
  return {refresh(){
    const note=getNote(),link=note?.kind==='annotation'?note.pdfAnnotation:null;
    if(!link){clearTimeout(timer);timer=null;pollSignature='';lastCopyState='';}
    const pdf=link&&store.current.notes.find(item=>item.id===link.documentId&&item.kind==='pdf'),anchor=pdf?.pdfDocument?.annotations?.find(item=>item.id===link.anchorId);
    if(link){
      const nextPoll=JSON.stringify([store.info?.token,note?.id,note?.updatedAt,note?.source,note?.preamble,link.documentId,link.anchorId,pdf?.updatedAt,projectFilesRevision(store)]);
      if(timer===null&&(nextPoll!==pollSignature||(lastCopyState!=='ready'&&lastCopyState!=='error'))){pollSignature=nextPoll;timer=setTimeout(copyStatus,600);}
    }
    const next=JSON.stringify([note?.id,link,pdf?.title,anchor?.quote,anchor?.segments?.map(s=>s.page)]);if(signature===next)return;signature=next;
    section.hidden=!link;if(!link)return;
    name.textContent=pdf?`${pdf.title} · page ${[...new Set(anchor?.segments?.map(s=>s.page)||[])].join(', ')}`:'Source PDF is unavailable';
    quote.textContent=anchor?.quote||'This Annotation Note is attached to its source PDF.';open.disabled=!pdf;
  },destroy(){disposed=true;request++;clearTimeout(timer);section.remove();}};
}
