import {beamerSpeakerNotes} from './beamer-model.mjs';
import {createPDFHighlighter} from './pdf-highlights.mjs';
import {toBase64} from './vault-store.mjs';
import {createPDFSync,installPDFTextLayerSelectionGuard} from './pdf-sync.mjs';
import {createBeamerRehearsalView} from './beamer-rehearsal-view.mjs';
import {syncNativeTitleBarOverlay} from './appearance.mjs';

let library;
async function pdfLibrary(){if(!library)library=import('./vendor/pdf.mjs').then(pdfjs=>{pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.mjs',import.meta.url).href;return pdfjs;});return library;}
const button=(text,label,callback)=>{const el=document.createElement('button');el.type='button';el.textContent=text;el.title=label;el.setAttribute('aria-label',label);el.onclick=callback;return el;};

/** Display one real, selectable PDF page at a time, including Beamer overlays. */
export function createBeamerPreview({root,session,store,zoom=1,onError=()=>{},onOpenSource=()=>{},createSettings}) {
  let destroyed=false,displayReady=false,generation=0,pageGeneration=0,pdf=null,pdfjs=null,loading=null,renderTask=null,textLayer=null,currentPage=1,zoomFactor=zoom,shownSource='',shownSignature='',shownPageFrames=[],resizeTimer,lastBytes=null,rehearsal=null,openingResult=null,openingPromise=null;
  let paneVisible=true,pagePaint=null,lastRendered=null,lastPageData=null,shownNavigation=null,shownNavigationError='',prefetchTimer=null,prerenderTask=null,prerenderLayer=null,prerenderGen=0;
  const slideCache=new Map();
  function isFreshCachedEntry(entry,targetPdf,targetSignature,reqWidth,reqHeight,reqZoom,reqRatio){
    return Boolean(entry&&entry.pdf===targetPdf&&entry.pageSignature===targetSignature&&entry.reqWidth===reqWidth&&entry.reqHeight===reqHeight&&entry.reqZoom===reqZoom&&entry.reqRatio===reqRatio);
  }
  function isCachedCanvas(canvas){
    for(const entry of slideCache.values())if(entry.canvas===canvas)return true;
    return false;
  }
  function mountStageContent(node){
    const prevCanvases=Array.from(stage.querySelectorAll('canvas'));
    stage.replaceChildren(node);
    for(const oldCanvas of prevCanvases){
      if(!stage.contains(oldCanvas)&&!isCachedCanvas(oldCanvas)){
        oldCanvas.width=0;oldCanvas.height=0;
      }
    }
  }
  function disposeCachedEntry(entry,force=false){
    if(!entry)return;
    if(!force&&entry.wrapper&&stage.contains(entry.wrapper))return;
    if(entry.canvas){entry.canvas.width=0;entry.canvas.height=0;}
  }
  function cancelPrerender(){
    prerenderGen++;
    clearTimeout(prefetchTimer);prefetchTimer=null;
    try{prerenderTask?.cancel();}catch{}
    try{prerenderLayer?.cancel();}catch{}
    prerenderTask=null;prerenderLayer=null;
  }
  function clearSlideCache({force=false}={}){
    cancelPrerender();
    for(const entry of slideCache.values())disposeCachedEntry(entry,force);
    slideCache.clear();
  }
  function pruneSlideCache(centerPage){
    for(const [pageNo,entry] of slideCache){
      if(Math.abs(pageNo-centerPage)>1){
        disposeCachedEntry(entry);
        slideCache.delete(pageNo);
      }
    }
  }
  const abort=new AbortController(),section=document.createElement('section');section.className='beamer-preview';section.setAttribute('aria-label','Beamer slide preview');
  const toolbar=document.createElement('div');toolbar.className='beamer-preview-toolbar';
  const previous=button('‹','Previous slide page',()=>goTo(currentPage-1));const next=button('›','Next slide page',()=>goTo(currentPage+1));
  const label=document.createElement('label');label.textContent='Page ';const number=document.createElement('input');number.type='number';number.min='1';number.value='1';number.setAttribute('aria-label','Slide PDF page');number.addEventListener('change',()=>goTo(Number(number.value)),{signal:abort.signal});label.append(number);
  const count=document.createElement('span');count.textContent='/ 0';
  let dismissedProblem='',currentProblem='';
  const compile=button('Compile','Compile the entire Beamer presentation',()=>{dismissedProblem='';session.compile(true);});
  const download=button('Download PDF','Download the current Beamer slides with highlights',downloadPDF);
  const present=button('Present','Present slides in full screen',presentSlides);
  toolbar.append(previous,label,count,next,compile,download,present);
  const extras=document.createElement('div');extras.className='beamer-preview-extras';if(createSettings)extras.append(createSettings());
  const highlightTools=document.createElement('div');highlightTools.className='beamer-highlight-tools';extras.append(highlightTools);
  const speaker=document.createElement('details');speaker.className='beamer-speaker-preview';const speakerSummary=document.createElement('summary');speakerSummary.textContent='Speaker notes';const speakerText=document.createElement('pre');speaker.append(speakerSummary,speakerText);extras.append(speaker);
  const stage=document.createElement('div');stage.className='beamer-slide-stage';stage.tabIndex=0;stage.setAttribute('aria-label','Slide preview. Arrow keys change pages. Select text to copy or highlight.');
  const empty=document.createElement('p');empty.className='beamer-empty-preview';empty.textContent='Your Beamer slides will appear here.';stage.append(empty);
  const footer=document.createElement('div');footer.className='beamer-preview-footer';const status=document.createElement('span');status.setAttribute('role','status');const frameLabel=document.createElement('span');footer.append(status,frameLabel);
  const errors=document.createElement('details');errors.className='beamer-preview-errors';errors.hidden=true;const errorSummary=document.createElement('summary');errorSummary.textContent='Compilation details';const errorLog=document.createElement('pre');errors.append(errorSummary,errorLog);
  const problem=document.createElement('div');problem.className='beamer-compile-problem';problem.hidden=true;problem.setAttribute('role','status');const problemText=document.createElement('span'),fix=button('Edit slide','Edit the slide with a compilation error',()=>{const location=session.errorLocation,frameId=session.errorFrameId;if(!session.flushEditors())return;if(!session.error&&session.result?.signature===session.signature&&session.embedExportProblem()){session.guardEmbedExport();return;}if(location&&location.signature!==session.signature){onError('The presentation changed. Compile again to locate its current error.');return;}if(frameId){session.select(frameId);session.emit({type:'edit-error',frameId,location});}else onOpenSource(location);});problem.append(problemText,fix);
  const showDetails=button('Details','Expand complete compilation details',()=>{errors.hidden=false;errors.open=!errors.open;showDetails.setAttribute('aria-expanded',String(errors.open));});showDetails.setAttribute('aria-expanded','false');
  const dismiss=button('Dismiss','Dismiss this warning until its source changes',()=>{dismissedProblem=currentProblem;problem.hidden=true;errors.hidden=true;errors.open=false;});
  problem.append(showDetails,dismiss);
  const body=document.createElement('div');body.className='beamer-preview-body';body.append(stage);
  section.append(toolbar,extras,problem,body,errors,footer);root.append(section);
  const highlighter=createPDFHighlighter({container:stage,toolbar:highlightTools,getState:()=>({id:session.noteId,source:session.note?.source||'',highlights:session.note?.pdfHighlights||[]}),onChange:highlights=>{if(!session.note)return;session.note.pdfHighlights=highlights;store.save('beamer-highlights');},onError});
  highlighter.setVisible?.(true);
  const pdfSync=createPDFSync({container:stage,getSource:()=>session.note?.source||'',getNoteId:()=>session.noteId,onUnavailable:onError,onPageRequest:page=>goTo(page),getCurrentPage:()=>currentPage});
  rehearsal=createBeamerRehearsalView({section,body,toolbar,session,store,controller:session.getRehearsal(),onError,
    getDocument:()=>({pdf,pdfjs,page:currentPage,signature:shownSignature,ready:displayReady}),
    openResult:(result,page)=>open(result,{page}),
    restoreLatest:async()=>{if(session.result)await open(session.result);else session.schedule(100);}});

  let lastFrameBodyStaleKey='';
  function updateControls(){
   const currentFrame=session.parsed.frames.find(frame=>frame.id===shownPageFrames[currentPage-1]);
   speaker.hidden=!currentFrame;
   if(shownSignature!==session.signature){
    speakerText.textContent='Compile the current slides to view their notes.';
   }else{
    const notes=beamerSpeakerNotes(currentFrame?.body||'');
    speakerText.textContent=notes.editable?(notes.text||'No speaker notes for this slide. Add them from the editor’s Slide menu.'):'This slide has multiple or overlay-specific notes; view them in Source.';
   }
   const pages=pdf?.numPages||0;number.disabled=!pages;number.max=String(pages||1);number.value=String(currentPage);count.textContent='/ '+pages;previous.disabled=!pages||currentPage<=1;next.disabled=!pages||currentPage>=pages;present.disabled=!pages;download.disabled=!pages||shownSignature!==session.signature;compile.disabled=session.busy;compile.textContent=session.busy?'Compiling…':'Compile';status.textContent=session.status;const id=session.result?.pageFrames?.[currentPage-1],frame=session.parsed.frames.find(item=>item.id===id);frameLabel.textContent=shownSignature!==session.signature&&pages?'Previous PDF':frame?'Slide '+(frame.index+1)+' / '+session.parsed.frames.length:pages?'PDF page '+currentPage:'';errors.hidden=!session.error&&!session.warning;errorSummary.textContent=session.error?'Compilation details':'Slide layout warning';errorLog.textContent=session.error||(session.warning?(session.result?.log||session.warning):'');
   problem.hidden=!session.error;const issue=session.error?.match(/^!\s*(.+)$/m)?.[1]||session.error?.split('\n').find(line=>line.trim());const failed=session.parsed.frames.find(f=>f.id===session.errorFrameId),location=session.errorLocation;const prefix=issue?.startsWith('Slide ')?'':location?.label?location.label+': ':failed?'Slide '+(failed.index+1)+' ('+failed.title+'): ':'';problemText.textContent=session.parsed.diagnostics.join(' ')||prefix+(issue||'');fix.textContent=failed?(location?.reliable?'Go to line '+location.frameLine:'Edit slide'):location?.kind==='preamble'?'Preamble':'Deck source';fix.setAttribute('aria-label',failed?(location?.reliable?'Edit slide '+(failed.index+1)+' at line '+location.frameLine:'Edit the slide with a compilation error'):'Open advanced source to fix compilation');
   if(!session.error&&session.warning){const embedProblem=session.result?.signature===session.signature?session.embedExportProblem():null;problem.hidden=false;problemText.textContent=embedProblem?.message||session.warning;fix.hidden=!embedProblem;if(embedProblem){fix.textContent=embedProblem.frameId?'Edit slide':'Deck source';fix.setAttribute('aria-label',embedProblem.frameId?'Edit the slide with an unresolved embed':'Open deck source to fix an embed');}}else fix.hidden=false;
   problemText.title=problemText.textContent;currentProblem=JSON.stringify([session.signature,issue||session.warning||'']);
   if(currentProblem===dismissedProblem){problem.hidden=true;errors.hidden=true;}
   showDetails.setAttribute('aria-expanded',String(errors.open));
   if(!pages){empty.textContent=!session.parsed.frames.length&&session.parsed.editable?'No slides yet. Use + in the editor to add one.':session.error?'Slides could not be compiled. Review compilation details, then click Compile.':session.busy?'Typesetting your presentation…':'Your Beamer slides will appear here.';}
  }
  function cancelPage(){displayReady=false;section.dataset.state='loading';pageGeneration++;cancelPrerender();renderTask?.cancel();textLayer?.cancel();renderTask=null;textLayer=null;lastPageData=null;highlighter.clearPages();pdfSync.clearPages();}
  function updateNavigation(result){
    if(destroyed||!result||result.pdf!==lastBytes||result.signature!==shownSignature)return;
    if(shownNavigation===result.navigation&&shownNavigationError===(result.navigationError||''))return;
    shownNavigation=result.navigation||null;shownNavigationError=result.navigationError||'';
    pdfSync.setNavigation(shownNavigation,shownNavigationError,session.noteId);
    if(lastPageData){pdfSync.registerPage(lastPageData,{defer:true});}
  }
  async function open(result,{page}={}){
    if(destroyed||!paneVisible||!result?.pdf)return;
    if(openingResult===result&&openingPromise){await openingPromise;if(page!==undefined&&pdf)await goTo(page);return;}
    if(pdf&&lastBytes===result.pdf&&shownSignature===result.signature){updateNavigation(result);if(page!==undefined)await goTo(page);if(!displayReady)await renderPage();return;}
    const task=openDocument(result,page);openingResult=result;openingPromise=task;
    try{return await task;}finally{if(openingPromise===task){openingPromise=null;openingResult=null;}}
  }
  async function openDocument(result,page){
    if(destroyed||!result?.pdf)return;displayReady=false;section.dataset.state='loading';const token=++generation;clearSlideCache();cancelPage();const old=loading;loading=null;pdf=null;
    if(old)await old.destroy().catch(()=>{});if(destroyed||token!==generation)return;
    try{
      pdfjs=await pdfLibrary();if(destroyed||token!==generation)return;
      lastBytes=result.pdf;shownNavigation=result.navigation||null;shownNavigationError=result.navigationError||'';
      pdfSync.setNavigation(shownNavigation,shownNavigationError,session.noteId);
      loading=pdfjs.getDocument({data:result.pdf.slice(),isEvalSupported:false,useSystemFonts:false,disableFontFace:false,cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href});
      const loaded=await loading.promise;if(destroyed||token!==generation)return;pdf=loaded;shownSource=result.source;shownSignature=result.signature;shownPageFrames=result.pageFrames?.slice()||[];currentPage=Math.max(1,Math.min(pdf.numPages,page??session.page??1));
      await highlighter.setDocument({bytes:result.pdf,source:result.source,id:session.noteId,defer:true});if(destroyed||token!==generation)return;
      await renderPage();
    }catch(error){if(!destroyed&&token===generation){status.textContent='Could not display slides: '+error.message;onError(error.message);}}
    updateControls();
  }
  async function renderPage(){
    if(!pdf||destroyed||!paneVisible)return;
    const request={pdf,page:currentPage,width:stage.clientWidth,height:stage.clientHeight,zoom:zoomFactor,ratio:window.devicePixelRatio||1,promise:null};
    if(pagePaint&&['pdf','page','width','height','zoom','ratio'].every(key=>pagePaint[key]===request[key]))return pagePaint.promise;
    pagePaint=request;request.promise=paintPage(request);
    try{return await request.promise;}finally{if(pagePaint===request)pagePaint=null;}
  }
  async function prerenderSlide(targetPdf,pageNumber,reqWidth,reqHeight,reqZoom,reqRatio,token,targetSignature,targetFrames){
    if(destroyed||!paneVisible||generation!==token||pdf!==targetPdf)return;
    if(pageNumber<1||pageNumber>targetPdf.numPages)return;
    const existing=slideCache.get(pageNumber);
    if(isFreshCachedEntry(existing,targetPdf,targetSignature,reqWidth,reqHeight,reqZoom,reqRatio))return;
    const myGen=++prerenderGen;
    const alive=()=>!destroyed&&paneVisible&&generation===token&&pdf===targetPdf&&prerenderGen===myGen;
    let page=null,canvas=null;
    try{
      page=await targetPdf.getPage(pageNumber);if(!alive())return;
      const natural=page.getViewport({scale:1});
      const width=Math.max(220,reqWidth-32),height=Math.max(130,reqHeight-32),scale=Math.min(width/natural.width,height/natural.height)*reqZoom;
      const viewport=page.getViewport({scale}),ratio=Math.min(reqRatio||1,2,Math.sqrt(14000000/(viewport.width*viewport.height))),bitmap=page.getViewport({scale:scale*ratio});
      const pageFrameId=targetFrames[pageNumber-1];
      const wrapper=document.createElement('div');wrapper.className='beamer-pdf-page';wrapper.dataset.page=String(pageNumber);wrapper.setAttribute('role','document');wrapper.setAttribute('aria-label','Presentation PDF page '+pageNumber);wrapper.style.width=viewport.width+'px';wrapper.style.height=viewport.height+'px';wrapper.style.setProperty('--total-scale-factor',scale);wrapper.style.setProperty('--scale-factor',scale);
      canvas=document.createElement('canvas');canvas.width=Math.ceil(bitmap.width);canvas.height=Math.ceil(bitmap.height);canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';canvas.setAttribute('aria-hidden','true');
      const text=document.createElement('div');text.className='textLayer pdf-text-layer';text.setAttribute('aria-label','Selectable slide text. Double-click a word to edit its frame.');text.addEventListener('dblclick',event=>navigateToSource(event,text,{pageNumber,signature:targetSignature,frameId:pageFrameId}));wrapper.append(canvas,text);
      const task=page.render({canvasContext:canvas.getContext('2d'),viewport:bitmap});prerenderTask=task;
      const [,content]=await Promise.all([task.promise,page.getTextContent()]);if(prerenderTask===task)prerenderTask=null;if(!alive()){canvas.width=canvas.height=0;return;}
      for(const [name,style] of Object.entries(content.styles))try{const font=page.commonObjs.get(name);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';}catch{}
      if(document.fonts&&document.fonts.status!=='loaded')await document.fonts.ready;if(!alive()){canvas.width=canvas.height=0;return;}
      const layer=new pdfjs.TextLayer({textContentSource:content,container:text,viewport});prerenderLayer=layer;await layer.render();if(prerenderLayer===layer)prerenderLayer=null;if(!alive()){canvas.width=canvas.height=0;return;}
      installPDFTextLayerSelectionGuard(text);
      const prev=slideCache.get(pageNumber);if(prev)disposeCachedEntry(prev);
      slideCache.set(pageNumber,{pdf:targetPdf,pageNumber,pageSignature:targetSignature,pageFrameId,reqWidth,reqHeight,reqZoom,reqRatio,viewport,ratio,wrapper,canvas,text,textDivs:layer.textDivs,content});
      pruneSlideCache(currentPage);
    }catch{if(canvas&&!stage.contains(canvas)){canvas.width=canvas.height=0;}}
    finally{try{page?.cleanup();}catch{}}
  }
  function scheduleAdjacentPrerender(request,pageNumber,token,pageSignature){
    cancelPrerender();
    const targetPdf=request.pdf,targetFrames=shownPageFrames.slice();
    const targets=[];
    if(pageNumber<targetPdf.numPages)targets.push(pageNumber+1);
    if(pageNumber>1&&!isFreshCachedEntry(slideCache.get(pageNumber-1),targetPdf,pageSignature,request.width,request.height,request.zoom,request.ratio))targets.push(pageNumber-1);
    if(!targets.length)return;
    prefetchTimer=setTimeout(async()=>{
      prefetchTimer=null;
      for(const targetPage of targets){
        if(destroyed||!paneVisible||generation!==token||pdf!==targetPdf)break;
        await prerenderSlide(targetPdf,targetPage,request.width,request.height,request.zoom,request.ratio,token,pageSignature,targetFrames);
      }
    },40);
  }
  async function paintPage(request){
    const token=generation;let revision=pageGeneration;const current=()=>!destroyed&&paneVisible&&pagePaint===request&&generation===token&&pageGeneration===revision&&currentPage===request.page;
    let page=null;
    try{
      const pageNumber=currentPage,pageSignature=shownSignature,pageFrameId=shownPageFrames[pageNumber-1];
      const cached=slideCache.get(pageNumber);
      if(isFreshCachedEntry(cached,request.pdf,pageSignature,request.width,request.height,request.zoom,request.ratio)){
        if(displayReady&&lastRendered?.pdf===request.pdf&&lastRendered.page===pageNumber&&lastRendered.width===cached.viewport.width&&lastRendered.height===cached.viewport.height&&lastRendered.ratio===cached.ratio)return;
        cancelPage();revision=pageGeneration;
        mountStageContent(cached.wrapper);
        const pageData={wrapper:cached.wrapper,textLayer:cached.text,textDivs:cached.textDivs,content:cached.content,viewport:cached.viewport,pageNumber};
        lastPageData=pageData;highlighter.registerPage(pageData);pdfSync.registerPage(pageData,{defer:true});highlighter.refresh();
        displayReady=true;lastRendered={pdf:request.pdf,page:pageNumber,width:cached.viewport.width,height:cached.viewport.height,ratio:cached.ratio};section.dataset.state='ready';
        pruneSlideCache(pageNumber);
        rehearsal?.pageDisplayed(pageNumber,pageSignature);session.emit({type:'page-displayed',page:pageNumber,frameId:pageFrameId||null,signature:pageSignature,origin:'beamer-preview'});
        updateControls();
        scheduleAdjacentPrerender(request,pageNumber,token,pageSignature);
        return;
      }
      page=await pdf.getPage(pageNumber);if(!current())return;const natural=page.getViewport({scale:1});
      const width=Math.max(220,request.width-32),height=Math.max(130,request.height-32),scale=Math.min(width/natural.width,height/natural.height)*request.zoom;
      const viewport=page.getViewport({scale}),ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(14000000/(viewport.width*viewport.height))),bitmap=page.getViewport({scale:scale*ratio});
      if(displayReady&&lastRendered?.pdf===request.pdf&&lastRendered.page===pageNumber&&lastRendered.width===viewport.width&&lastRendered.height===viewport.height&&lastRendered.ratio===ratio)return;
      cancelPage();revision=pageGeneration;
      const wrapper=document.createElement('div');wrapper.className='beamer-pdf-page';wrapper.dataset.page=String(currentPage);wrapper.setAttribute('role','document');wrapper.setAttribute('aria-label','Presentation PDF page '+currentPage);wrapper.style.width=viewport.width+'px';wrapper.style.height=viewport.height+'px';wrapper.style.setProperty('--total-scale-factor',scale);wrapper.style.setProperty('--scale-factor',scale);
      const canvas=document.createElement('canvas');canvas.width=Math.ceil(bitmap.width);canvas.height=Math.ceil(bitmap.height);canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';canvas.setAttribute('aria-hidden','true');
      const text=document.createElement('div');text.className='textLayer pdf-text-layer';text.setAttribute('aria-label','Selectable slide text. Double-click a word to edit its frame.');text.addEventListener('dblclick',event=>navigateToSource(event,text,{pageNumber,signature:pageSignature,frameId:pageFrameId}));wrapper.append(canvas,text);
      renderTask=page.render({canvasContext:canvas.getContext('2d'),viewport:bitmap});
      const task=renderTask;const [,content]=await Promise.all([task.promise,page.getTextContent()]);if(renderTask===task)renderTask=null;if(!current()){canvas.width=canvas.height=0;return;}
      for(const [name,style] of Object.entries(content.styles))try{const font=page.commonObjs.get(name);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';}catch{}
      if(document.fonts&&document.fonts.status!=='loaded')await document.fonts.ready;if(!current()){canvas.width=canvas.height=0;return;}
      textLayer=new pdfjs.TextLayer({textContentSource:content,container:text,viewport});const layer=textLayer;await layer.render();if(textLayer===layer)textLayer=null;if(!current()){canvas.width=canvas.height=0;return;}
      installPDFTextLayerSelectionGuard(text);
      // Keep the last complete page visible until its successor is ready. The
      // rehearsal clock changes buckets at this actual display boundary.
      const prevCached=slideCache.get(pageNumber);if(prevCached)disposeCachedEntry(prevCached);
      slideCache.set(pageNumber,{pdf:request.pdf,pageNumber,pageSignature,pageFrameId,reqWidth:request.width,reqHeight:request.height,reqZoom:request.zoom,reqRatio:request.ratio,viewport,ratio,wrapper,canvas,text,textDivs:layer.textDivs,content});
      mountStageContent(wrapper);pruneSlideCache(pageNumber);
      const pageData={wrapper,textLayer:text,textDivs:layer.textDivs,content,viewport,pageNumber:pageNumber};lastPageData=pageData;highlighter.registerPage(pageData);pdfSync.registerPage(pageData,{defer:true});highlighter.refresh();displayReady=true;lastRendered={pdf:request.pdf,page:pageNumber,width:viewport.width,height:viewport.height,ratio};section.dataset.state='ready';
      rehearsal?.pageDisplayed(pageNumber,pageSignature);session.emit({type:'page-displayed',page:pageNumber,frameId:pageFrameId||null,signature:pageSignature,origin:'beamer-preview'});
      updateControls();
      scheduleAdjacentPrerender(request,pageNumber,token,pageSignature);
    }catch(error){if(current()&&!['RenderingCancelledException','AbortException'].includes(error?.name)){status.textContent='Could not render slide: '+error.message;onError(error.message);}}
    finally{try{page?.cleanup();}catch{}}
  }
  async function navigateToSource(event,textLayer,view){
    if(!displayReady||!stage.contains(textLayer)||view.pageNumber!==currentPage||view.signature!==shownSignature||shownSignature!==session.signature){onError('Slides are updating. Wait for the current presentation before locating its source.');return;}
    if(!shownNavigation&&session.result?.pendingNavigation&&typeof session.ensureNavigationNow==='function'){
      status.textContent='Locating source…';
      await session.ensureNavigationNow();
      if(destroyed||view.signature!==shownSignature||shownSignature!==session.signature)return;
      if(session.result)updateNavigation(session.result);
    }
    const range=pdfSync.resolveDoubleClick(event,{textLayer,pageNumber:view.pageNumber});if(!range)return;
    const signature=view.signature,frameId=range.frameId;
    if(!frameId||frameId!==view.frameId){onError('This PDF output has no editable frame position. Use Deck source to edit generated pages.');return;}
    if(!session.flushEditors())return;if(signature!==session.signature){onError('The presentation changed. Wait for updated slides before locating its source.');return;}
    const detail={...range,documentId:session.noteId,viewKind:'beamer',signature};
    // The workspace routes to one existing editor and preserves its mode. A
    // standalone preview can still ask its owner to expose the exact frame.
    if(!section.dispatchEvent(new CustomEvent('axiom-navigate-source',{bubbles:true,cancelable:true,detail})))return;
    session.select(frameId,{fromPage:true});if(signature===session.signature)session.emit({type:'navigate-source',...detail});
  }
  async function goTo(value){if(!pdf)return;const target=Math.max(1,Math.min(pdf.numPages,Math.round(value)||1));if(target===currentPage){if(!displayReady)await renderPage();return;}currentPage=target;if(shownSignature===session.signature&&!rehearsal.isPinned()){session.page=target;const frame=shownPageFrames[target-1];if(frame)session.select(frame,{fromPage:true});}await renderPage();}
  async function downloadPDF(){
    if(!session.flushEditors())return;
    if(!lastBytes||shownSignature!==session.signature){session.compile(true);onError('Slides are updating. Download them after compilation finishes.');return;}
    if(!session.guardEmbedExport())return;
    try{
      download.disabled=true;const source=session.note.source,id=session.noteId,signature=session.signature,token=store.info.token,highlights=JSON.stringify(session.note.pdfHighlights||[]),bytesBefore=lastBytes;
      const bytes=await highlighter.exportPDF(lastBytes,{source,id,highlights:session.note.pdfHighlights||[]});
      if(destroyed||store.info.token!==token||session.signature!==signature||lastBytes!==bytesBefore||JSON.stringify(session.note?.pdfHighlights||[])!==highlights)throw new Error('The presentation changed. Download the updated slides when compilation finishes.');
      const name=(session.note.title||'Presentation').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,100)+'.pdf';
      if(store.native?.exportFile)await store.native.exportFile(name,'application/pdf',toBase64(bytes),token);
      else{const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
    }catch(error){onError(error.message);}finally{updateControls();}
  }
  const syncOverlay=()=>syncNativeTitleBarOverlay({root:section.ownerDocument?.documentElement,native:store?.native||globalThis.window?.Native});
  async function presentSlides(){
    if(!pdf)return;rehearsal?.onPresenting?.(true);section.classList.add('presenting');present.textContent='Exit';present.setAttribute('aria-label','Exit presentation');present.title='Exit presentation';present.onclick=exitPresentation;
    try{if(!document.fullscreenElement)await section.requestFullscreen({navigationUI:'hide'});}catch{if(!destroyed&&section.classList.contains('presenting')){section.classList.add('presentation-window');syncOverlay();}}
    if(destroyed)return;
    stage.focus();setTimeout(renderPage,30);
  }
  async function exitPresentation(){section.classList.remove('presenting','presentation-window');present.textContent='Present';present.setAttribute('aria-label','Present slides in full screen');present.title='Present slides in full screen';present.onclick=presentSlides;syncOverlay();if(document.fullscreenElement===section)await document.exitFullscreen().catch(()=>{});setTimeout(renderPage,30);}
  document.addEventListener('fullscreenchange',()=>{if(document.fullscreenElement!==section&&section.classList.contains('presenting')&&!section.classList.contains('presentation-window')){section.classList.remove('presenting');present.textContent='Present';present.setAttribute('aria-label','Present slides in full screen');present.title='Present slides in full screen';present.onclick=presentSlides;}setTimeout(renderPage,30);},{signal:abort.signal});
  section.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&section.classList.contains('presenting')&&!event.defaultPrevented&&!event.target.closest?.('dialog[open],.modal-backdrop')){event.preventDefault();event.stopPropagation();exitPresentation();return;}
    if(event.target.closest('input,textarea,select,button,summary,a,[contenteditable="true"]'))return;
    const directions={ArrowRight:1,ArrowDown:1,PageDown:1,' ':1,ArrowLeft:-1,ArrowUp:-1,PageUp:-1};
    if(event.key in directions){event.preventDefault();goTo(currentPage+directions[event.key]);}else if(event.key==='Home'||event.key==='End'){event.preventDefault();goTo(event.key==='Home'?1:pdf?.numPages||1);}
  },{signal:abort.signal});
  const resize=new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(renderPage,80);});resize.observe(stage);
  const unsubscribe=session.subscribe(event=>{
    if(destroyed)return;
    if(event.type==='frame-body'){
      const staleKey=shownSignature+'|'+currentPage+'|'+session.status+'|'+session.busy+'|'+Boolean(session.error)+'|'+Boolean(session.warning);
      if(shownSignature!==session.signature&&staleKey===lastFrameBodyStaleKey){if(rehearsal.isOpen())rehearsal.handleSourceEvent();return;}
      lastFrameBodyStaleKey=staleKey;
      updateControls();
      if(rehearsal.isOpen())rehearsal.handleSourceEvent();
      return;
    }
    lastFrameBodyStaleKey='';
    if(event.type==='compiled'){if(!rehearsal.isPinned()&&!rehearsal.isPreparing())open(session.result);}
    else if(event.type==='navigation-ready'){if(!rehearsal.isPinned()&&!rehearsal.isPreparing())updateNavigation(session.result);}
    else if(event.type==='empty'){if(!rehearsal.isPinned()){generation++;clearSlideCache({force:true});cancelPage();loading?.destroy().catch(()=>{});loading=null;pdf=null;lastBytes=null;shownSignature='';shownNavigation=null;shownNavigationError='';currentPage=1;mountStageContent(empty);}}
    else if(event.type==='selection'&&!rehearsal.isPinned()&&!rehearsal.isPreparing()){if(event.fromPage){if(session.page!==currentPage)goTo(session.page);}else{const page=shownPageFrames.indexOf(session.selectedId);if(page>=0&&page+1!==currentPage)goTo(page+1);}}
    else if(event.type==='saved')highlighter.refresh();
    updateControls();rehearsal.handleSourceEvent();
  });
  if(session.result)open(session.result);else session.schedule(100);updateControls();
  return{getSyncIdentity:()=>({documentId:session.noteId,kind:'beamer',role:'pdf'}),
    setVisible(value){
      const visible=!!value;if(destroyed||visible===paneVisible)return;paneVisible=visible;highlighter.setVisible(visible);rehearsal?.setPaneVisible?.(visible);
      if(!visible){if(section.classList.contains('presenting')||section.classList.contains('presentation-window')){section.classList.remove('presenting','presentation-window');present.textContent='Present';present.setAttribute('aria-label','Present slides in full screen');present.title='Present slides in full screen';present.onclick=presentSlides;if(document.fullscreenElement===section)document.exitFullscreen().catch(()=>{});syncOverlay();}clearTimeout(resizeTimer);pagePaint=null;clearSlideCache();if(renderTask||textLayer)cancelPage();return;}
      updateControls();if(!rehearsal.isPinned()&&!rehearsal.isPreparing()&&session.result)void open(session.result);else void renderPage();
    },
    getPDFSelection:async()=>{
      if(!displayReady||shownSignature!==session.signature){onError('Wait for the current slides to finish compiling, then select text again.');return null;}
      if(!shownNavigation&&session.result?.pendingNavigation&&typeof session.ensureNavigationNow==='function'){
        status.textContent='Locating source…';
        await session.ensureNavigationNow();
        if(destroyed||!displayReady||shownSignature!==session.signature)return null;
        if(session.result)updateNavigation(session.result);
      }
      const range=await pdfSync.captureSelectionAsync();
      return range?{...range,documentId:session.noteId,signature:session.signature}:null;
    },
    highlightSourceSelection:async selection=>{if(selection?.documentId!==session.noteId||selection.signature!==session.signature||shownSignature!==session.signature||!displayReady){onError('Wait for the current slides to finish compiling before locating this selection.');return false;}return pdfSync.highlightSourceRange(selection,selection.frameId);},
    isReady:()=>displayReady&&shownSignature===session.signature,getPage:()=>currentPage,goTo,downloadPDF,present:presentSlides,exitPresentation,getSession:()=>session,
    getRehearsal:()=>rehearsal.getController(),toggleRehearsal:()=>rehearsal.toggle(),isRehearsing:()=>rehearsal.isOpen(),flush:options=>rehearsal.flush(options),
    setZoom(value){const nextZoom=Math.max(.6,Math.min(2.5,Number(value)||1));if(nextZoom!==zoomFactor){zoomFactor=nextZoom;clearSlideCache();}renderPage();},destroy(options){destroyed=true;generation++;rehearsal.destroy(options);clearSlideCache({force:true});for(const oldCanvas of stage.querySelectorAll('canvas')){oldCanvas.width=0;oldCanvas.height=0;}cancelPage();abort.abort();resize.disconnect();clearTimeout(resizeTimer);unsubscribe();highlighter.destroy();pdfSync.destroy();loading?.destroy().catch(()=>{});if(document.fullscreenElement===section)document.exitFullscreen().catch(()=>{});section.remove();syncOverlay();}};
}
