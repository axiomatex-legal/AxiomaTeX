import {PDF_NOTE_TEMPLATES,pdfNotebookEntries} from './pdf-notebook.mjs';
import {HIGHLIGHT_COLORS} from './pdf-highlights.mjs';
import {cleanPDFFileName} from './pdf-annotations.mjs';
import {localPDFTextIndex,captureLocalPDFSelection,localPDFAnnotationPolygons,localPDFAnnotationHits} from './local-pdf-selection.mjs';
const MAX_BYTES=256*1024*1024;
let library;
async function pdfLibrary(){if(!library)library=import('./vendor/pdf.mjs').then(pdfjs=>{pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.mjs',import.meta.url).href;return pdfjs;});return library;}
const control=(label,text,callback)=>{const node=document.createElement('button');node.type='button';node.textContent=text;node.setAttribute('aria-label',label);node.title=label;node.onclick=callback;return node;};
export function validPDFBytes(value){const bytes=value instanceof Uint8Array?value:new Uint8Array(value||0);if(!bytes.length||bytes.length>MAX_BYTES)throw new Error('Choose a PDF smaller than 256 MB.');if(!new TextDecoder('ascii').decode(bytes.subarray(0,1024)).includes('%PDF-'))throw new Error('This file does not have a PDF header.');return bytes;}
const safeColor=value=>/^#[0-9a-f]{6}$/i.test(value||'')?value:'#ffe66d';
const cancelled=result=>result===false||result===null||result?.cancelled||result?.canceled||result?.ok===false;

export const PDF_VIEW_MODE_ICONS=Object.freeze({
  'continuous-width':'<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="2" y="4.25" width="12" height="7.5" rx="1.75"/></svg>',
  'single-page':'<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="4.25" y="2" width="7.5" height="12" rx="1.75"/></svg>',
});
export function normalizePDFViewMode(value,fallback='single-page'){
  return value==='continuous-width'||value==='single-page'?value:fallback;
}

/** Local PDF.js reading is independent from note compilation and the TeX
 * engine. Annotation Notes open in the ordinary editor via the host callback. */
export function createLocalPDFViewer({root,name='',zoom=1,soloMode=false,viewMode='single-page',onViewModeChange=()=>{},onChoose=()=>{},onDocument=()=>{},onError=()=>{},getAnnotationState=()=>null,onAnnotate,onOpenAnnotation=()=>{},onUpdateAnnotation,onExport}={}){
  let destroyed=false,isVisible=true,generation=0,loading=null,pdf=null,pdfjs=null,observer=null,resizeTimer,running=0;
  let pages=[],visible=new Set(),queue=[],currentPage=1,documentName=name,documentId=null,zoomFactor=zoom,lastWidth=0,lastHeight=0;
  let isSolo=Boolean(soloMode),preferredViewMode=normalizePDFViewMode(viewMode,'single-page'),lastWheelStepAt=0;
  let selection=null,selectedId=null,selecting=false,pendingAction=null,annotationListKey='';
  let notebookOffset=0,notesByAnchor=new Map(),noteRevision=0;const noteRevisions=new WeakMap();
  let pointerGesture=null,highlightClickTimer=null,hoveredPage=null,activeExportController=null;
  let measureCanvas=null,measureContext=null,discoverCursor=1,discoverToken=-1;
  const enabled=typeof onAnnotate==='function',abort=new AbortController(),section=document.createElement('section');section.className='local-pdf-viewer';section.setAttribute('aria-label','Local PDF reader');
  const effectiveViewMode=()=>isSolo?preferredViewMode:'continuous-width';
  const toolbar=document.createElement('div');toolbar.className='local-pdf-toolbar';
  const choose=control('Open a local PDF file','Open PDF',onChoose),previous=control('Previous PDF page','‹',()=>goTo(currentPage-1)),next=control('Next PDF page','›',()=>goTo(currentPage+1));previous.disabled=next.disabled=true;
  const label=document.createElement('label');label.textContent='Page ';
  const input=document.createElement('input');input.type='number';input.min='1';input.value='1';input.setAttribute('aria-label','PDF page number');input.disabled=true;input.addEventListener('change',()=>goTo(Number(input.value)),{signal:abort.signal});label.append(input);
  const count=document.createElement('span');count.textContent='/ 0';
  const viewModeGroup=document.createElement('div');viewModeGroup.className='local-pdf-view-modes';viewModeGroup.setAttribute('role','group');viewModeGroup.setAttribute('aria-label','PDF view mode');viewModeGroup.hidden=!isSolo;
  const continuousBtn=document.createElement('button');continuousBtn.type='button';continuousBtn.className='local-pdf-view-mode-btn';continuousBtn.dataset.pdfViewMode='continuous-width';continuousBtn.title='Continuous scroll · Fit width';continuousBtn.setAttribute('aria-label','Continuous scroll, fit width');continuousBtn.innerHTML=PDF_VIEW_MODE_ICONS['continuous-width'];continuousBtn.onclick=()=>setViewMode('continuous-width',{emit:true});
  const singlePageBtn=document.createElement('button');singlePageBtn.type='button';singlePageBtn.className='local-pdf-view-mode-btn';singlePageBtn.dataset.pdfViewMode='single-page';singlePageBtn.title='Single page · Fit page';singlePageBtn.setAttribute('aria-label','Single page, fit page');singlePageBtn.innerHTML=PDF_VIEW_MODE_ICONS['single-page'];singlePageBtn.onclick=()=>setViewMode('single-page',{emit:true});
  viewModeGroup.append(continuousBtn,singlePageBtn);
  const original=document.createElement('label');original.className='pdf-original-colors';const colors=document.createElement('input');colors.type='checkbox';colors.addEventListener('change',()=>section.classList.toggle('original-colors',colors.checked),{signal:abort.signal});original.append(colors,'Original colors');original.title='Keep original PDF colors in a dark theme. The source file is unchanged.';
  toolbar.append(choose,previous,label,count,next,viewModeGroup,original);
  const annotationBar=document.createElement('div');annotationBar.className='local-pdf-annotation-toolbar';annotationBar.hidden=!enabled;
  const palette=document.createElement('select');palette.setAttribute('aria-label','Annotation highlight color');palette.title='Highlight color';for(const color of HIGHLIGHT_COLORS){const option=document.createElement('option');option.value=color.value;option.textContent=color.name;palette.append(option);}
  const highlight=control('Highlight selected PDF text','Highlight',()=>annotate('highlight'));
  const addNote=control('Create an Annotation Note for selected PDF text','Annotation Note',()=>annotate('note'));
  const noteType=document.createElement('select');noteType.setAttribute('aria-label','Annotation note starting point');for(const item of PDF_NOTE_TEMPLATES){const option=document.createElement('option');option.value=item.id;option.textContent=item.name;noteType.append(option);}
  const selectionStatus=document.createElement('span');selectionStatus.className='local-pdf-selection-status';selectionStatus.setAttribute('role','status');
  const exportMenu=document.createElement('details');exportMenu.className='local-pdf-export-menu';
  const exportSummary=document.createElement('summary');exportSummary.textContent='Export';exportSummary.title='Export highlights and linked Annotation Notes';
  const exportTypeset=control('Export annotated PDF with typeset Annotation Notes','PDF + typeset notes',()=>exportPDF(true));
  const exportSource=control('Export annotated PDF with LaTeX source comments','PDF + source comments',()=>exportPDF(false));
  exportSource.title='Exports highlights, comments and editable LaTeX source without compiling the Annotation Notes.';exportMenu.append(exportSummary,exportTypeset,exportSource);
  const cancelExport=control('Cancel annotated PDF export','Cancel export',()=>activeExportController?.abort());cancelExport.className='local-pdf-cancel-export';cancelExport.hidden=true;
  annotationBar.append(palette,highlight,noteType,addNote,selectionStatus,exportMenu,cancelExport);
  const annotations=document.createElement('details');annotations.className='local-pdf-annotations';annotations.hidden=!enabled;
  const annotationsSummary=document.createElement('summary');annotationsSummary.textContent='Annotations';
  const annotationsHelp=document.createElement('p');annotationsHelp.className='local-pdf-annotations-help';annotationsHelp.textContent='Select PDF text, then Highlight or Annotation Note. Click a highlighted passage to open its notes; drag across it to select text. Annotation Notes open beside the PDF with Live, Source and PDF modes. Changes are saved in this vault; the original file stays unchanged.';
  const notebookTools=document.createElement('div');notebookTools.className='pdf-notebook-tools';
  const notebookSearch=document.createElement('input');notebookSearch.type='search';notebookSearch.placeholder='Search titles, notes, or quoted passages…';notebookSearch.setAttribute('aria-label','Search PDF research notebook');
  const notebookPage=document.createElement('input');notebookPage.type='number';notebookPage.min='1';notebookPage.placeholder='All pages';notebookPage.setAttribute('aria-label','Filter notebook by PDF page');
  const notebookKind=document.createElement('select');notebookKind.setAttribute('aria-label','Notebook entry type');for(const [value,label] of [['all','All entries'],['notes','Linked notes'],['highlights','Selections without notes']]){const option=document.createElement('option');option.value=value;option.textContent=label;notebookKind.append(option);}
  const notebookOptions=document.createElement('details');notebookOptions.className='pdf-notebook-options';const notebookOptionsSummary=document.createElement('summary');notebookOptionsSummary.textContent='Filters & help';const notebookFilters=document.createElement('div');notebookFilters.className='pdf-notebook-filters';notebookFilters.append(notebookPage,notebookKind,annotationsHelp);notebookOptions.append(notebookOptionsSummary,notebookFilters);
  notebookTools.append(notebookSearch,notebookOptions);const notebookCount=document.createElement('p');notebookCount.className='pdf-notebook-count';notebookCount.setAttribute('role','status');
  const annotationList=document.createElement('div');annotationList.className='local-pdf-annotation-list';
  const notebookPaging=document.createElement('div');notebookPaging.className='pdf-notebook-paging';const notebookPrevious=control('Previous notebook entries','Previous',()=>{notebookOffset=Math.max(0,notebookOffset-60);annotationListKey='';refreshAnnotations();}),notebookNext=control('Next notebook entries','Next',()=>{notebookOffset+=60;annotationListKey='';refreshAnnotations();});notebookPaging.append(notebookPrevious,notebookNext);
  for(const input of [notebookSearch,notebookPage,notebookKind])input.addEventListener(input===notebookKind?'change':'input',()=>{notebookOptionsSummary.textContent='Filters & help'+(notebookPage.value||notebookKind.value!=='all'?' •':'');notebookOffset=0;annotationListKey='';refreshAnnotations();},{signal:abort.signal});
  annotations.append(annotationsSummary,notebookTools,notebookCount,annotationList,notebookPaging);
  const scroll=document.createElement('div');scroll.className='local-pdf-scroll';scroll.tabIndex=0;scroll.setAttribute('aria-label','PDF pages. Select text to copy or annotate.');
  const notePicker=document.createElement('div');notePicker.className='local-pdf-note-picker';notePicker.hidden=true;notePicker.setAttribute('role','dialog');notePicker.setAttribute('aria-label','Annotation Notes at this passage');
  const status=document.createElement('p');status.className='local-pdf-status';status.setAttribute('role','status');
  const password=document.createElement('form');password.className='local-pdf-password';password.hidden=true;
  const passwordLabel=document.createElement('label');passwordLabel.textContent='PDF password';const passwordInput=document.createElement('input');passwordInput.type='password';passwordInput.autocomplete='off';passwordInput.setAttribute('aria-label','PDF password');passwordLabel.append(passwordInput);const unlock=document.createElement('button');unlock.type='submit';unlock.textContent='Unlock';password.append(passwordLabel,unlock);
  section.append(toolbar,annotationBar,annotations,password,scroll,status,notePicker);root.append(section);
  function message(value){status.textContent=value;}
  function report(error){const text=error?.message||String(error);message(text);onError(text);}
  const state=()=>{const value=getAnnotationState();return value&&(!documentId||String(value.documentId)===documentId)?value:null;};
  const rows=()=>Array.isArray(state()?.annotations)?state().annotations:[];
  const linkedNotes=id=>notesByAnchor.get(id)||[];
  const available=()=>!destroyed&&!!pdf&&(!documentId||!!state());
  const current=(token,id)=>!destroyed&&generation===token&&documentId===id;
  scroll.textContent=documentName?'Open “'+documentName+'” again to resume reading.':'Open or drop a PDF here. Its text stays selectable, and the original file is unchanged.';scroll.classList.add('pdf-reader-empty');message('PDF files open in their own pane.');

  function cancelHighlightClick(){clearTimeout(highlightClickTimer);highlightClickTimer=null;}
  function closeNotePicker(restoreFocus=false){const wasOpen=!notePicker.hidden;notePicker.hidden=true;notePicker.replaceChildren();if(wasOpen&&restoreFocus)scroll.focus({preventScroll:true});}
  function clearHover(){if(hoveredPage){hoveredPage.classList.remove('annotation-hover');hoveredPage.removeAttribute('title');hoveredPage=null;}}
  function annotationHit(event){
    if(!enabled||!available()||pendingAction)return null;
    const wrapper=event.target?.closest?.('.local-pdf-page');if(!wrapper||!scroll.contains(wrapper))return null;
    const item=pages[Number(wrapper.dataset.page)-1];if(!item?.rendered||!item.viewport)return null;
    const bounds=wrapper.getBoundingClientRect();if(!bounds.width||!bounds.height)return null;
    const point={x:(event.clientX-bounds.left)*item.viewport.width/bounds.width,y:(event.clientY-bounds.top)*item.viewport.height/bounds.height};
    const hits=localPDFAnnotationHits(rows(),item.number,item.viewport,point).filter(row=>row.highlight!==false||linkedNotes(row.id).length);
    return hits.length?{item,hits}:null;
  }
  function selectAndOpenNote(anchorId,noteId){
    if(!available()||pendingAction||!linkedNotes(anchorId).some(note=>note.id===noteId))return false;
    closeNotePicker();selectedId=anchorId;refreshAnnotations();return openNote(noteId);
  }
  function activateAnnotationHit(hits,event){
    const choices=[],seen=new Set();for(const anchor of hits)for(const note of linkedNotes(anchor.id))if(!seen.has(note.id)){seen.add(note.id);choices.push({anchor,note});}
    if(choices.length===1)return selectAndOpenNote(choices[0].anchor.id,choices[0].note.id);
    selectedId=hits[0].id;refreshAnnotations();
    if(!choices.length){showAnnotation(selectedId);message('Choose Add Annotation Note to write a note for this highlight.');return;}
    const heading=document.createElement('div');heading.className='local-pdf-note-picker-heading';const title=document.createElement('strong');title.textContent='Choose an Annotation Note';heading.append(title,control('Close Annotation Notes picker','×',()=>closeNotePicker(true)));notePicker.append(heading);
    const quote=document.createElement('p');quote.className='local-pdf-note-picker-quote';quote.textContent=hits[0].quote||'';notePicker.append(quote);
    for(const {anchor,note} of choices){const button=control('Open Annotation Note: '+String(note.title||'Untitled Annotation'),String(note.title||'Untitled Annotation'),()=>selectAndOpenNote(anchor.id,note.id));button.className='local-pdf-note-picker-choice';button.style.setProperty('--annotation-color',safeColor(anchor.color));notePicker.append(button);}
    notePicker.hidden=false;const bounds=section.getBoundingClientRect(),width=notePicker.offsetWidth,height=notePicker.offsetHeight,x=event.clientX-bounds.left,y=event.clientY-bounds.top;
    notePicker.style.left=Math.max(8,Math.min(x,bounds.width-width-8))+'px';notePicker.style.top=Math.max(8,Math.min(y+10,bounds.height-height-8))+'px';
    notePicker.querySelector('.local-pdf-note-picker-choice')?.focus({preventScroll:true});
  }

  function updateControls(){
    if(destroyed)return;
    const busy=!!pendingAction,ready=available()&&!busy;
    highlight.disabled=addNote.disabled=!ready||!selection||selection.generation!==generation;
    palette.disabled=noteType.disabled=!ready;exportTypeset.disabled=exportSource.disabled=!ready||typeof onExport!=='function';
    exportMenu.classList.toggle('disabled',exportTypeset.disabled);
    selectionStatus.textContent=busy?'Saving…':selection&&selection.generation===generation?selection.quote.replace(/\s+/g,' ').slice(0,72):'Select text to annotate';
    selectionStatus.title=selection?.quote||'';
    annotationsSummary.textContent='Research notebook'+(rows().length?' ('+rows().length+' passages)':'');
    for(const node of annotationList.querySelectorAll('button,select'))node.disabled=!ready;
  }
  function paint(item){
    item.overlay?.remove();item.overlay=null;
    const all=rows();if(!all.length||!item.viewport||(!item.rendered&&!visible.has(item.number)))return;
    const overlay=document.createElementNS('http://www.w3.org/2000/svg','svg');overlay.classList.add('local-pdf-annotation-overlay');overlay.setAttribute('viewBox',`0 0 ${item.viewport.width} ${item.viewport.height}`);overlay.setAttribute('aria-hidden','true');
    for(const row of all){
      const hasNotes=linkedNotes(row.id).length>0;
      for(const points of localPDFAnnotationPolygons(row,item.number,item.viewport)){
        const polygon=document.createElementNS('http://www.w3.org/2000/svg','polygon');polygon.dataset.annotationId=row.id;polygon.setAttribute('points',points.map(point=>point.join(',')).join(' '));
        polygon.setAttribute('fill',row.highlight===false?'none':safeColor(row.color));
        polygon.classList.toggle('selected',selectedId===row.id);polygon.classList.toggle('has-note',hasNotes);
        if(selectedId===row.id||row.highlight===false&&hasNotes){polygon.setAttribute('stroke',safeColor(row.color));polygon.setAttribute('stroke-width',selectedId===row.id?'2':'1.2');if(row.highlight===false)polygon.setAttribute('stroke-dasharray','3 2');}
        overlay.append(polygon);
      }
    }
    if(overlay.childElementCount){item.overlay=overlay;item.wrapper.append(overlay);}
  }
  function refreshAnnotations(){
    if(destroyed)return;
    const snapshot=state(),all=rows();notesByAnchor=new Map();for(const note of snapshot?.notes||[]){if(note.pdfAnnotation?.documentId!==snapshot.documentId)continue;const id=note.pdfAnnotation.anchorId,group=notesByAnchor.get(id)||[];group.push(note);notesByAnchor.set(id,group);}
    const key=JSON.stringify([documentId,all,(snapshot?.notes||[]).map(note=>{let cached=noteRevisions.get(note);if(!cached||cached.source!==note.source){cached={source:note.source,revision:++noteRevision};noteRevisions.set(note,cached);}return [note.id,note.title,cached.revision,note.pdfAnnotation];}),selectedId,notebookSearch.value,notebookPage.value,notebookKind.value,notebookOffset]);
    if(key!==annotationListKey){
      cancelHighlightClick();closeNotePicker();annotationListKey=key;annotationList.replaceChildren();
      const entries=pdfNotebookEntries(snapshot,{query:notebookSearch.value,page:notebookPage.value,kind:notebookKind.value});notebookOffset=Math.min(notebookOffset,Math.max(0,Math.floor((entries.length-1)/60)*60));notebookCount.textContent=entries.length+' matching entries'+(entries.length?' · '+(notebookOffset+1)+'–'+Math.min(notebookOffset+60,entries.length):'');notebookPrevious.disabled=notebookOffset===0;notebookNext.disabled=notebookOffset+60>=entries.length;
      if(!entries.length){const empty=document.createElement('p');empty.className='local-pdf-annotation-empty';empty.textContent=all.length?'No entries match this search.':'No annotations yet. Select text to start your research notebook.';annotationList.append(empty);}
      for(const {anchor:row,note} of entries.slice(notebookOffset,notebookOffset+60)){
        const card=document.createElement('article');card.className='local-pdf-annotation-card';card.dataset.annotationId=row.id;card.classList.toggle('selected',selectedId===row.id);card.style.setProperty('--annotation-color',safeColor(row.color));
        const head=document.createElement('div');head.className='local-pdf-annotation-card-heading';
        const number=[...new Set((row.segments||[]).map(s=>s.page))].join(', '),locate=control('Locate annotation on PDF page '+number,'Page '+number,()=>showAnnotation(row.id));head.append(locate);
        const ink=control('Change annotation color','Recolor',()=>patchAnnotation({annotationId:row.id,color:palette.value}));ink.title='Apply the color selected in the annotation toolbar';head.append(ink);
        const notes=linkedNotes(row.id);
        if(row.highlight!==false)head.append(control('Remove highlight and keep any linked Annotation Notes','Remove highlight',()=>patchAnnotation(notes.length?{annotationId:row.id,highlight:false}:{annotationId:row.id,remove:true})));
        else head.append(control('Highlight this annotated passage','Highlight',()=>patchAnnotation({annotationId:row.id,highlight:true,color:palette.value})));
        const quote=document.createElement('blockquote');quote.textContent=String(row.quote||'');
        const links=document.createElement('div');links.className='local-pdf-annotation-note-links';
        if(note){links.append(control('Open Annotation Note: '+String(note.title||'Untitled Annotation'),String(note.title||'Untitled Annotation'),()=>openNote(note.id)));const excerpt=document.createElement('p');excerpt.className='pdf-notebook-excerpt';excerpt.textContent=String(note.source||'').replace(/\s+/g,' ').slice(0,200)||'Empty note — open to start writing.';links.append(excerpt);}
        links.append(control('Add another Annotation Note to this passage',notes.length?'Add another note':'Add Annotation Note',()=>annotate('note',row)));
        card.append(head,quote,links);annotationList.append(card);
      }
    }
    for(const item of pages)paint(item);updateControls();
  }
  async function annotate(kind,anchor){
    if(!available()||pendingAction)return false;
    const chosen=anchor?{quote:anchor.quote,segments:anchor.segments,generation}:selection;
    if(!chosen||chosen.generation!==generation)return false;
    const token=generation,id=documentId,operation={};pendingAction=operation;updateControls();
    try{
      const request={selection:{quote:chosen.quote,segments:structuredClone(chosen.segments)},kind,noteTemplate:noteType.value,color:palette.value};if(anchor)request.annotationId=anchor.id;
      const result=await onAnnotate(request);if(!current(token,id)||cancelled(result))return false;
      if(result?.documentId)documentId=String(result.documentId);else if(state()?.documentId)documentId=String(state().documentId);
      selectedId=result?.annotationId||result?.anchorId||anchor?.id||null;selection=null;document.getSelection()?.removeAllRanges();refreshAnnotations();
      message(kind==='note'?'Annotation Note saved with this PDF.':'Highlight saved in this vault. The original PDF is unchanged.');
      if(kind==='note'&&result?.noteId)await openNote(result.noteId);
      return true;
    }catch(error){if(current(token,id))report(error);return false;}
    finally{if(pendingAction===operation)pendingAction=null;updateControls();releaseUnselected();}
  }
  async function openNote(noteId){
    if(!available())return false;const token=generation,id=documentId;
    closeNotePicker();
    try{await onOpenAnnotation(noteId);return current(token,id);}catch(error){if(current(token,id))report(error);return false;}
  }
  async function patchAnnotation(patch){
    if(!available()||pendingAction||typeof onUpdateAnnotation!=='function')return false;
    const token=generation,id=documentId,operation={};pendingAction=operation;updateControls();
    try{const result=await onUpdateAnnotation(patch);if(!current(token,id)||cancelled(result))return false;if(patch.remove&&selectedId===patch.annotationId)selectedId=null;refreshAnnotations();message('Annotation updated.');return true;}
    catch(error){if(current(token,id))report(error);return false;}finally{if(pendingAction===operation)pendingAction=null;updateControls();}
  }
  async function exportPDF(includeNotes){
    if(!available()||pendingAction||typeof onExport!=='function')return false;
    const token=generation,id=documentId,operation={},controller=new AbortController();
    pendingAction=operation;activeExportController=controller;exportMenu.open=false;cancelExport.hidden=false;updateControls();
    message(includeNotes?'Preparing PDF and typesetting Annotation Notes…':'Preparing PDF with highlights and LaTeX comments…');
    try{
      const result=await onExport({includeNotes,signal:controller.signal,onProgress:text=>{if(current(token,id)&&text)message(text);}});
      if(!current(token,id))return false;
      if(cancelled(result)||controller.signal.aborted){message('Export cancelled.');return false;}
      message('Annotated PDF exported.');return true;
    }catch(error){
      if(controller.signal.aborted||error?.name==='AbortError'){if(current(token,id))message('Export cancelled.');return false;}
      if(current(token,id))report(error);return false;
    }finally{
      if(activeExportController===controller){activeExportController=null;cancelExport.hidden=true;}
      if(pendingAction===operation)pendingAction=null;
      updateControls();
    }
  }
  function showAnnotation(anchorId){
    const row=rows().find(item=>item.id===anchorId);if(!row)return false;
    selectedId=anchorId;annotations.open=true;notebookSearch.value='';notebookPage.value='';notebookKind.value='all';notebookOptionsSummary.textContent='Filters & help';const entries=pdfNotebookEntries(state());notebookOffset=Math.floor(Math.max(0,entries.findIndex(entry=>entry.anchor.id===anchorId))/60)*60;refreshAnnotations();const part=row.segments?.[0];if(!part)return false;
    const item=pages[part.page-1];if(!item)return false;
    goTo(part.page);
    const scrollToMatch=target=>{
      if(!target?.viewport)return;
      const points=localPDFAnnotationPolygons(row,part.page,target.viewport).flat();
      if(points.length){const top=Math.min(...points.map(p=>p[1]));scroll.scrollTop=target.wrapper.offsetTop+top-scroll.clientHeight*.3;}
    };
    if(item.viewport)scrollToMatch(item);
    else{const token=generation;void ensurePage(item,token).then(ready=>{if(ready&&!destroyed&&generation===token&&selectedId===anchorId)scrollToMatch(item);}).catch(()=>{});}
    annotationList.querySelector('[data-annotation-id="'+CSS.escape(anchorId)+'"]')?.scrollIntoView({block:'nearest'});return true;
  }
  function rangeInPage(item){const selected=document.getSelection();if(!selected?.rangeCount||selected.isCollapsed||!item.text)return false;try{return selected.getRangeAt(0).intersectsNode(item.text);}catch{return false;}}
  function releaseUnselected(){if(selecting)return;for(const item of pages)if(!visible.has(item.number)&&!rangeInPage(item))cancelPage(item);}
  function captureSelection({clear=false}={}){
    if(!enabled||!available()||pendingAction)return;
    const selected=document.getSelection();
    if(!selected?.rangeCount||selected.isCollapsed){if(clear){selection=null;updateControls();}releaseUnselected();return;}
    const range=selected.getRangeAt(0);
    if(!scroll.contains(range.startContainer)||!scroll.contains(range.endContainer)){if(!annotationBar.contains(document.activeElement)&&!annotations.contains(document.activeElement)){selection=null;updateControls();}return;}
    const first=(range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement)?.closest('.local-pdf-page'),last=(range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement)?.closest('.local-pdf-page');
    if(!first||!last)return;
    const start=Number(first.dataset.page),end=Number(last.dataset.page);
    for(let n=start;n<=end;n++)if(!pages[n-1]?.textReady){selection=null;message('Wait for all selected pages to render, then select the passage again.');updateControls();return;}
    try{const captured=captureLocalPDFSelection(pages,range);selection=captured?{...captured,generation}:null;selectedId=null;updateControls();}
    catch(error){selection=null;updateControls();message(error.message);}
  }
  for(const button of [highlight,addNote,exportTypeset,exportSource])button.addEventListener('pointerdown',event=>{captureSelection();event.preventDefault();},{signal:abort.signal});
  palette.addEventListener('pointerdown',()=>captureSelection(),{signal:abort.signal});
  document.addEventListener('selectionchange',()=>{if(!isVisible||destroyed)return;captureSelection();},{signal:abort.signal});
  // Keep the SVG pointer-transparent and let the text layer own selection.
  // Only a stationary primary click may activate the stored highlight geometry.
  scroll.addEventListener('pointerdown',event=>{
    if(!isVisible||destroyed||event.button!==0||event.isPrimary===false)return;
    selecting=true;pointerGesture={id:event.pointerId,x:event.clientX,y:event.clientY,top:scroll.scrollTop,left:scroll.scrollLeft,time:performance.now(),token:generation,documentId,moved:false,hits:annotationHit(event)?.hits||[],modified:event.shiftKey||event.ctrlKey||event.metaKey||event.altKey};
  },{signal:abort.signal});
  document.addEventListener('pointermove',event=>{
    if(!isVisible||destroyed)return;
    if(pointerGesture&&event.pointerId===pointerGesture.id&&Math.hypot(event.clientX-pointerGesture.x,event.clientY-pointerGesture.y)>5)pointerGesture.moved=true;
    if(selecting||event.pointerType==='touch'){clearHover();return;}
    const hit=annotationHit(event);if(hoveredPage!==hit?.item.wrapper)clearHover();
    if(hit){hoveredPage=hit.item.wrapper;hoveredPage.classList.add('annotation-hover');hoveredPage.title='Click to open Annotation Notes · Drag to select text';}
  },{signal:abort.signal});
  document.addEventListener('pointerup',event=>{
    if(!isVisible||destroyed||!selecting||event.pointerId!==pointerGesture?.id)return;
    const gesture=pointerGesture;pointerGesture=null;selecting=false;captureSelection({clear:true});releaseUnselected();
    if(gesture.moved||gesture.modified||event.button!==0||performance.now()-gesture.time>500||gesture.top!==scroll.scrollTop||gesture.left!==scroll.scrollLeft||!current(gesture.token,gesture.documentId)||!document.getSelection()?.isCollapsed)return;
    const hit=annotationHit(event),ids=new Set(gesture.hits.map(row=>row.id)),hits=hit?.hits.filter(row=>ids.has(row.id));if(!hits?.length)return;
    // Delay a single click so the second click of a word-selection gesture can
    // cancel it. Native double-click, long press and drag selection stay intact.
    const point={clientX:event.clientX,clientY:event.clientY};
    highlightClickTimer=setTimeout(()=>{highlightClickTimer=null;if(current(gesture.token,gesture.documentId)&&available()&&!pendingAction&&document.getSelection()?.isCollapsed)activateAnnotationHit(hits,point);},250);
  },{signal:abort.signal});
  document.addEventListener('pointercancel',event=>{if(!isVisible||destroyed||event.pointerId!==pointerGesture?.id)return;pointerGesture=null;selecting=false;cancelHighlightClick();captureSelection({clear:true});releaseUnselected();},{signal:abort.signal});
  scroll.addEventListener('dblclick',cancelHighlightClick,{signal:abort.signal});
  scroll.addEventListener('pointerleave',clearHover,{signal:abort.signal});
  scroll.addEventListener('keyup',()=>captureSelection({clear:true}),{signal:abort.signal});
  document.addEventListener('pointerdown',event=>{if(!isVisible||destroyed)return;cancelHighlightClick();if(!notePicker.contains(event.target))closeNotePicker();if(!section.contains(event.target)){selection=null;updateControls();}},{signal:abort.signal});
  notePicker.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();closeNotePicker(true);return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
    const choices=[...notePicker.querySelectorAll('.local-pdf-note-picker-choice')],index=choices.indexOf(document.activeElement);if(!choices.length)return;
    event.preventDefault();choices[event.key==='Home'?0:event.key==='End'?choices.length-1:(index+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length].focus({preventScroll:true});
  },{signal:abort.signal});
  notePicker.addEventListener('focusout',event=>{if(!notePicker.contains(event.relatedTarget))closeNotePicker();},{signal:abort.signal});

  function syncViewModeControls(){
    const activeMode=effectiveViewMode();
    section.dataset.pdfViewMode=activeMode;
    section.dataset.soloMode=isSolo?'true':'false';
    viewModeGroup.hidden=!isSolo;
    continuousBtn.setAttribute('aria-pressed',String(activeMode==='continuous-width'));
    continuousBtn.classList.toggle('is-active',activeMode==='continuous-width');
    singlePageBtn.setAttribute('aria-pressed',String(activeMode==='single-page'));
    singlePageBtn.classList.toggle('is-active',activeMode==='single-page');
    if(pages.length){
      previous.disabled=currentPage<=1;
      next.disabled=currentPage>=pages.length;
    }
  }
  syncViewModeControls();

  function cancelPage(item){item.revision++;item.task?.cancel();item.layer?.cancel();item.task=null;item.layer=null;if(item.canvas){item.canvas.width=item.canvas.height=0;item.canvas.remove();}item.text?.remove();item.overlay?.remove();item.overlay=null;item.canvas=null;item.text=null;item.textDivs=[];item.index=null;item.textReady=false;item.rendered=false;item.wrapper.classList.remove('rendered');try{item.page?.cleanup();}catch{}}
  async function closeDocument(){generation++;discoverCursor=1;discoverToken=-1;activeExportController?.abort();activeExportController=null;cancelExport.hidden=true;password.hidden=true;password.onsubmit=null;passwordInput.value='';selection=null;selectedId=null;selecting=false;pointerGesture=null;cancelHighlightClick();closeNotePicker();clearHover();pendingAction=null;documentId=null;annotationListKey='';notebookOffset=0;notebookSearch.value='';notebookPage.value='';notebookKind.value='all';notebookOptionsSummary.textContent='Filters & help';observer?.disconnect();observer=null;queue=[];visible.clear();for(const page of pages)cancelPage(page);pages=[];if(measureCanvas){measureCanvas.width=measureCanvas.height=0;measureCanvas=null;measureContext=null;}const old=loading;loading=null;pdf=null;scroll.replaceChildren();refreshAnnotations();if(old)await old.destroy().catch(()=>{});}
  function dimension(item){
    const availW=Math.max(220,(scroll.clientWidth||640)-32);
    const natW=Math.max(1,Number(item.natural?.width)||0),natH=Math.max(1,Number(item.natural?.height)||0);
    let scale;
    if(effectiveViewMode()==='single-page'){
      const availH=Math.max(180,(scroll.clientHeight||520)-32);
      scale=Math.max(0.2,Math.min(availW/natW,availH/natH))*zoomFactor;
    }else{
      scale=availW/natW*zoomFactor;
    }
    item.scale=scale;
    if(item.page){
      item.viewport=item.page.getViewport({scale});
      item.wrapper.style.width=item.viewport.width+'px';item.wrapper.style.height=item.viewport.height+'px';
    }else{
      item.viewport=null;
      item.wrapper.style.width=(natW*scale)+'px';item.wrapper.style.height=(natH*scale)+'px';
    }
    item.wrapper.style.setProperty('--total-scale-factor',scale);item.wrapper.style.setProperty('--scale-factor',scale);
    if(item.viewport)paint(item);
  }
  async function ensurePage(item,token){
    if(item.page){if(!item.viewport)dimension(item);return item.page;}
    if(!pdf||destroyed||generation!==token)return null;
    if(!item.pagePromise){
      item.pagePromise=pdf.getPage(item.number).then(page=>{
        if(destroyed||generation!==token||pages[item.number-1]!==item){try{page.cleanup();}catch{}return null;}
        item.page=page;item.natural=page.getViewport({scale:1});dimension(item);return page;
      }).finally(()=>{item.pagePromise=null;});
    }
    return item.pagePromise;
  }
  async function discoverPageDimensions(token){
    if(discoverToken===token||!isVisible||effectiveViewMode()==='single-page')return;
    discoverToken=token;
    try{
      for(let index=Math.max(1,discoverCursor);index<pages.length;index++){
        if(destroyed||generation!==token||!pdf||!isVisible||effectiveViewMode()==='single-page')return;
        const item=pages[index];
        if(item&&!item.page&&!item.dimensionsDiscovered){
          const prevHeight=parseFloat(item.wrapper.style.height)||0,prevTop=item.wrapper.offsetTop;
          try{await ensurePage(item,token);}catch{if(destroyed||generation!==token)return;}
          if(destroyed||generation!==token)return;
          item.dimensionsDiscovered=true;
          if(effectiveViewMode()!=='single-page'&&item.number<currentPage&&prevHeight>0&&prevTop+prevHeight<=scroll.scrollTop){
            const nextHeight=parseFloat(item.wrapper.style.height)||0;
            if(Math.abs(nextHeight-prevHeight)>0.5)scroll.scrollTop=Math.max(0,scroll.scrollTop+(nextHeight-prevHeight));
          }
          if(item.page&&!item.rendered&&!item.busy&&!visible.has(item.number)){try{item.page.cleanup();}catch{}item.page=null;item.viewport=null;}
        }
        discoverCursor=index+1;
        if(index%16===15)await new Promise(resolve=>setTimeout(resolve,0));
      }
    }finally{
      if(discoverToken===token)discoverToken=-1;
    }
  }
  function enqueue(item){if(item&&!item.rendered&&!item.busy&&!queue.includes(item))queue.push(item);pump();}
  function pump(){while(running<2&&queue.length&&!destroyed&&isVisible){const item=queue.shift();if(!pages.includes(item)||!visible.has(item.number)||item.rendered||item.busy)continue;running++;item.busy=true;renderPage(item).finally(()=>{item.busy=false;running--;if(pages.includes(item)&&visible.has(item.number)&&!item.rendered&&!item.failed&&!queue.includes(item))queue.push(item);pump();});}}
  async function renderPage(item){
    const revision=++item.revision,token=generation,stillCurrent=()=>!destroyed&&generation===token&&item.revision===revision;
    let canvas=null;
    try{
      const page=await ensurePage(item,token);if(!page||!stillCurrent())return;
      if(!item.viewport)dimension(item);
      const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(12000000/(item.viewport.width*item.viewport.height))),viewport=page.getViewport({scale:item.scale*ratio});
      canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);canvas.style.width=item.viewport.width+'px';canvas.style.height=item.viewport.height+'px';canvas.setAttribute('aria-hidden','true');
      const text=document.createElement('div');text.className='textLayer pdf-text-layer';text.setAttribute('aria-label','Selectable PDF text, page '+item.number);
      item.task=page.render({canvasContext:canvas.getContext('2d'),viewport});
      const [,content]=await Promise.all([item.task.promise,page.getTextContent()]);item.task=null;
      if(!stillCurrent()){canvas.width=canvas.height=0;return;}
      for(const [fontName,style] of Object.entries(content.styles))try{const font=page.commonObjs.get(fontName);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';}catch{}
      await document.fonts.ready;if(!stillCurrent()){canvas.width=canvas.height=0;return;}
      item.layer=new pdfjs.TextLayer({textContentSource:content,container:text,viewport:item.viewport});await item.layer.render();
      if(!stillCurrent()){canvas.width=canvas.height=0;return;}
      const oldCanvas=item.canvas;
      item.canvas=canvas;item.text=text;item.textDivs=item.layer.textDivs;item.layer=null;item.textReady=true;
      if(enabled){
        if(!measureContext){measureCanvas=document.createElement('canvas');measureCanvas.width=1;measureCanvas.height=1;measureContext=measureCanvas.getContext('2d');}
        item.index=localPDFTextIndex({number:item.number,content,page},measureContext);
      }
      item.rendered=true;item.wrapper.classList.add('rendered');
      item.wrapper.replaceChildren(canvas,text);
      if(oldCanvas&&oldCanvas!==canvas){oldCanvas.width=oldCanvas.height=0;}
      paint(item);
    }catch(error){
      if(canvas&&canvas!==item.canvas){canvas.width=canvas.height=0;}
      if(stillCurrent()&&!['RenderingCancelledException','AbortException'].includes(error?.name)){item.failed=true;message('Page '+item.number+': '+error.message);onError(error.message);}
    }
  }
  function goTo(number){
    if(!pages.length)return;
    currentPage=Math.min(pages.length,Math.max(1,Math.round(number)||1));
    input.value=String(currentPage);
    previous.disabled=currentPage<=1;
    next.disabled=currentPage>=pages.length;
    const item=pages[currentPage-1];
    if(effectiveViewMode()==='single-page'){
      queue=[];
      visible.clear();
      visible.add(item.number);
      for(const page of pages){
        const active=page.number===currentPage;
        page.wrapper.hidden=!active;
        if(!active&&!selecting&&!rangeInPage(page))cancelPage(page);
      }
      dimension(item);
      enqueue(item);
      scroll.scrollTop=0;scroll.scrollLeft=0;
      return;
    }
    visible.add(item.number);enqueue(item);
    scroll.scrollTop=item.wrapper.offsetTop-(parseFloat(getComputedStyle(scroll).paddingTop)||0);
  }
  scroll.addEventListener('scroll',()=>{
    cancelHighlightClick();closeNotePicker();clearHover();
    if(!pages.length||!scroll.clientHeight||effectiveViewMode()==='single-page')return;
    const target=scroll.scrollTop+scroll.clientHeight*.5;let low=0,high=pages.length-1;
    while(low<high){const mid=Math.floor((low+high+1)/2);if(pages[mid].wrapper.offsetTop<=target)low=mid;else high=mid-1;}
    currentPage=pages[low].number;
    previous.disabled=currentPage<=1;next.disabled=currentPage>=pages.length;
    if(document.activeElement!==input)input.value=String(currentPage);
  },{passive:true,signal:abort.signal});
  scroll.addEventListener('keydown',event=>{
    if(destroyed||!isVisible||effectiveViewMode()!=='single-page'||pages.length<=1)return;
    if(event.ctrlKey||event.metaKey||event.altKey||event.defaultPrevented)return;
    const tag=event.target?.nodeName;
    if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;
    const canScrollV=scroll.scrollHeight>scroll.clientHeight+4;
    const atTop=scroll.scrollTop<=1,atBottom=scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-2;
    if(event.key==='ArrowRight'||event.key==='PageDown'||(event.key===' '&&!event.shiftKey)){
      if(canScrollV&&!atBottom&&event.key!=='ArrowRight')return;
      if(currentPage>=pages.length)return;
      event.preventDefault();goTo(currentPage+1);
    }else if(event.key==='ArrowLeft'||event.key==='PageUp'||(event.key===' '&&event.shiftKey)){
      if(canScrollV&&!atTop&&event.key!=='ArrowLeft')return;
      if(currentPage<=1)return;
      event.preventDefault();goTo(currentPage-1);
    }else if(event.key==='Home'){if(currentPage<=1)return;event.preventDefault();goTo(1);}
    else if(event.key==='End'){if(currentPage>=pages.length)return;event.preventDefault();goTo(pages.length);}
  },{signal:abort.signal});
  scroll.addEventListener('wheel',event=>{
    if(destroyed||!isVisible||effectiveViewMode()!=='single-page'||pages.length<=1||event.ctrlKey||event.metaKey)return;
    if(Math.abs(event.deltaY)<12||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    const canScrollV=scroll.scrollHeight>scroll.clientHeight+4;
    if(canScrollV){
      const atTop=scroll.scrollTop<=1,atBottom=scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-2;
      if((event.deltaY<0&&!atTop)||(event.deltaY>0&&!atBottom))return;
    }
    const targetPage=currentPage+(event.deltaY>0?1:-1);
    if(targetPage<1||targetPage>pages.length)return;
    const nowMs=performance.now();
    if(nowMs-lastWheelStepAt<180){event.preventDefault();return;}
    event.preventDefault();
    lastWheelStepAt=nowMs;
    goTo(targetPage);
  },{passive:false,signal:abort.signal});
  async function open(value){
    const bytes=validPDFBytes(value.bytes),closing=closeDocument(),token=generation;await closing;if(destroyed||token!==generation)return false;
    documentId=value.documentId?String(value.documentId):null;documentName=cleanPDFFileName(value.name||'Local PDF');message('Opening '+documentName+'…');scroll.classList.remove('pdf-reader-empty');input.disabled=previous.disabled=next.disabled=true;count.textContent='/ 0';password.hidden=true;
    let task=null;
    try{
      pdfjs=await pdfLibrary();if(destroyed||token!==generation)return false;
      loading=task=pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:false,disableFontFace:false,maxImageSize:50000000,cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href});
      task.onPassword=(updatePassword,reason)=>{if(destroyed||token!==generation)return;password.hidden=false;message(reason===2?'Incorrect password. Try again.':'This PDF requires a password.');passwordInput.focus();password.onsubmit=event=>{event.preventDefault();const entered=passwordInput.value;passwordInput.value='';password.hidden=true;updatePassword(entered);};};
      const loaded=await task.promise;if(destroyed||token!==generation)return false;
      if(loaded.numPages>5000)throw new Error('This PDF has more than 5,000 pages. Open a smaller part of it.');
      pdf=loaded;
      observer=new IntersectionObserver(entries=>{for(const entry of entries){const number=Number(entry.target.dataset.page),item=pages[number-1];if(!item)continue;if(entry.isIntersecting){visible.add(number);enqueue(item);}else{visible.delete(number);if(!selecting&&!rangeInPage(item))cancelPage(item);}}},{root:scroll,rootMargin:'600px 0px'});
      const firstPage=await pdf.getPage(1);if(destroyed||token!==generation)return false;
      const firstNatural=firstPage.getViewport({scale:1});
      lastWidth=scroll.clientWidth;lastHeight=scroll.clientHeight;
      const singleNow=effectiveViewMode()==='single-page';
      const fragment=document.createDocumentFragment();
      for(let number=1;number<=pdf.numPages;number++){
        const wrapper=document.createElement('div');wrapper.className='local-pdf-page';wrapper.dataset.page=String(number);wrapper.setAttribute('role','document');wrapper.setAttribute('aria-label',documentName+', page '+number);
        if(singleNow&&number!==1)wrapper.hidden=true;
        const item={number,page:number===1?firstPage:null,pagePromise:null,wrapper,natural:firstNatural,viewport:null,scale:1,revision:0,rendered:false,busy:false,failed:false,textReady:false,textDivs:[]};
        pages.push(item);dimension(item);fragment.append(wrapper);
      }
      scroll.append(fragment);
      if(!singleNow)for(const item of pages)observer.observe(item.wrapper);
      visible.add(1);enqueue(pages[0]);
      input.disabled=false;input.max=String(pdf.numPages);input.value='1';currentPage=1;count.textContent='/ '+pdf.numPages;previous.disabled=true;next.disabled=pdf.numPages<=1;password.hidden=true;syncViewModeControls();
      onDocument({name:documentName,pages:pdf.numPages,documentId});refreshAnnotations();message(pdf.numPages+' pages · Select text to '+(enabled?'highlight or annotate':'copy')+' · Original file stays unchanged');
      if(pdf.numPages>1)void discoverPageDimensions(token);
      return true;
    }catch(error){
      if(token===generation){
        observer?.disconnect();observer=null;queue=[];visible.clear();for(const page of pages)cancelPage(page);pages=[];
        if(loading===task)loading=null;pdf=null;documentId=null;password.hidden=true;password.onsubmit=null;scroll.replaceChildren();refreshAnnotations();
        if(task)await task.destroy().catch(()=>{});
      }
      if(!destroyed&&token===generation){message('Could not open PDF: '+error.message);onError(error.message);}
      return false;
    }
  }
  function pageHeight(item){return Math.max(1,item?.viewport?.height||(item?.natural?.height*(item?.scale||1))||1);}
  function captureViewState(){const item=pages[currentPage-1],padding=parseFloat(getComputedStyle(scroll).paddingTop)||0;return {generation,name:documentName,page:currentPage,offset:effectiveViewMode()==='single-page'?0:(item?(scroll.scrollTop-item.wrapper.offsetTop+padding)/pageHeight(item):0),left:scroll.scrollLeft,originalColors:colors.checked,annotationsOpen:annotations.open,selectedId,viewMode:preferredViewMode};}
  function restoreViewState(state){if(destroyed||!state||state.generation!==generation||state.name!==documentName||!pages.length)return false;const item=pages[Math.max(0,Math.min(pages.length-1,state.page-1))];currentPage=item.number;input.value=String(currentPage);previous.disabled=currentPage<=1;next.disabled=currentPage>=pages.length;if(effectiveViewMode()==='single-page'){for(const p of pages)p.wrapper.hidden=p.number!==currentPage;scroll.scrollTop=0;scroll.scrollLeft=Number(state.left)||0;visible.clear();visible.add(item.number);}else{scroll.scrollTop=item.wrapper.offsetTop-(parseFloat(getComputedStyle(scroll).paddingTop)||0)+(Number(state.offset)||0)*pageHeight(item);scroll.scrollLeft=Number(state.left)||0;visible.add(item.number);}colors.checked=!!state.originalColors;section.classList.toggle('original-colors',colors.checked);annotations.open=!!state.annotationsOpen;selectedId=state.selectedId||null;enqueue(item);return true;}
  function reflowPages({preserveView=true}={}){
    cancelHighlightClick();closeNotePicker();clearHover();pointerGesture=null;selecting=false;
    const view=preserveView?captureViewState():null;
    if(!pages.length||!scroll.clientWidth)return;
    const singleNow=effectiveViewMode()==='single-page';
    queue=[];
    if(singleNow){
      observer?.disconnect();
      currentPage=Math.min(pages.length,Math.max(1,currentPage));
      visible.clear();visible.add(currentPage);
    }else if(observer){
      observer.disconnect();
      for(const item of pages){item.wrapper.hidden=false;observer.observe(item.wrapper);}
    }
    for(const item of pages){
      if(singleNow)item.wrapper.hidden=item.number!==currentPage;
      else item.wrapper.hidden=false;
      if(visible.has(item.number)&&item.canvas){
        item.revision++;item.task?.cancel();item.layer?.cancel();item.task=null;item.layer=null;
        item.text?.remove();item.overlay?.remove();item.text=null;item.overlay=null;
        item.textDivs=[];item.index=null;item.textReady=false;item.rendered=false;item.failed=false;
        dimension(item);
        item.canvas.style.width=item.wrapper.style.width;item.canvas.style.height=item.wrapper.style.height;
      }else{
        cancelPage(item);item.failed=false;dimension(item);
      }
    }
    lastWidth=scroll.clientWidth;lastHeight=scroll.clientHeight;
    for(const number of visible)enqueue(pages[number-1]);
    if(view)restoreViewState(view);
    else if(singleNow){scroll.scrollTop=0;scroll.scrollLeft=0;}
    else{const item=pages[currentPage-1];if(item)scroll.scrollTop=item.wrapper.offsetTop-(parseFloat(getComputedStyle(scroll).paddingTop)||0);}
    if(!singleNow&&isVisible&&pdf&&discoverCursor<pages.length)void discoverPageDimensions(generation);
  }
  function setSoloMode(active){
    const nextSolo=Boolean(active);
    const prevEffective=effectiveViewMode();
    isSolo=nextSolo;
    const nextEffective=effectiveViewMode();
    syncViewModeControls();
    if(prevEffective!==nextEffective&&pages.length)reflowPages({preserveView:false});
  }
  function setViewMode(nextMode,{emit=false}={}){
    const norm=normalizePDFViewMode(nextMode,'single-page');
    const prevEffective=effectiveViewMode();
    const changedPref=preferredViewMode!==norm;
    preferredViewMode=norm;
    const nextEffective=effectiveViewMode();
    syncViewModeControls();
    if(prevEffective!==nextEffective&&pages.length)reflowPages({preserveView:false});
    if(emit&&changedPref)onViewModeChange(preferredViewMode);
  }
  function setZoom(value){
    zoomFactor=Math.max(.6,Math.min(2.5,Number(value)||1));
    reflowPages({preserveView:true});
  }
  function needsViewportReflow(){
    if(!scroll.clientWidth)return false;
    if(Math.abs(scroll.clientWidth-lastWidth)>1)return true;
    return effectiveViewMode()==='single-page'&&scroll.clientHeight>0&&Math.abs(scroll.clientHeight-lastHeight)>1;
  }
  function setVisible(value){
    const next=!!value;if(destroyed||next===isVisible)return;
    isVisible=next;
    if(!isVisible){
      clearTimeout(resizeTimer);cancelHighlightClick();closeNotePicker();clearHover();
      selecting=false;pointerGesture=null;return;
    }
    if(needsViewportReflow())reflowPages({preserveView:true});
    else{pump();if(pdf&&discoverCursor<pages.length&&effectiveViewMode()!=='single-page')void discoverPageDimensions(generation);}
  }
  const resize=new ResizeObserver(()=>{if(!isVisible||destroyed)return;clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!destroyed&&isVisible&&needsViewportReflow())reflowPages({preserveView:true});},140);});resize.observe(scroll);refreshAnnotations();
  return {open,setZoom,setVisible,setSoloMode,setViewMode,getViewMode:()=>effectiveViewMode(),getPreferredViewMode:()=>preferredViewMode,isSoloMode:()=>isSolo,getName:()=>documentName,getPage:()=>currentPage,getDocumentId:()=>documentId,goTo,captureViewState,restoreViewState,refreshAnnotations,showAnnotation,getSelection:()=>selection&&selection.generation===generation?structuredClone({quote:selection.quote,segments:selection.segments}):null,destroy:()=>{destroyed=true;isVisible=false;abort.abort();resize.disconnect();clearTimeout(resizeTimer);password.onsubmit=null;closeDocument();section.remove();}};
}
