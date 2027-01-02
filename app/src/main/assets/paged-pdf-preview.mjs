import {installPDFTextLayerSelectionGuard} from './pdf-sync.mjs';

/** A bounded PDF view for complete Render documents. The author PDF remains
 * authoritative; pages become selectable only after PDF.js paints their own
 * embedded fonts. Scroll placeholders do not manufacture text or source maps. */
export function createPagedPDFPreview({typesetter,container,scrollRoot,pageLabelPrefix='Typeset document, page ',onDocument=()=>{},onPage=()=>{},onPageRelease=()=>{},onPageChange=()=>{},onError=()=>{}}={}){
  if(!typesetter||!container||!scrollRoot)throw TypeError('A paged PDF preview needs its renderer and scroll container.');
  const doc=container.ownerDocument,win=doc.defaultView;
  let displayed=null,pending=null,revision=0,destroyed=false;
  const cancelled=error=>['RenderingCancelledException','AbortException'].includes(error?.name);
  // A committed PDF remains readable after a source error. Its source-routing
  // adapter separately rejects stale edits; only a replacement or view/vault
  // disposal ends the captured visual document's lifetime.
  function alive(job){return !destroyed&&!job.cancelled&&(job.committed?job===displayed&&job.visibleCurrent():job.current());}
  function selected(record){
    const selection=doc.getSelection();if(!selection?.rangeCount||selection.isCollapsed||!record?.view)return false;
    try{return selection.getRangeAt(0).intersectsNode(record.view.textLayer);}catch{return false;}
  }
  function contextNeeded(job,number){
    if(job.requested!==null&&Math.abs(number-job.requested)<=1)return true;
    for(const offset of [-1,0,1])if(job.visible.has(number+offset)||selected(job.records[number+offset-1]))return true;
    return false;
  }
  function settle(record,value){for(const resolve of record.waiters)resolve(value);record.waiters.clear();}
  function release(job,record){
    if(!record.view)return;
    onPageRelease(record.number);record.view.canvas.width=record.view.canvas.height=0;
    record.wrapper.replaceChildren(record.placeholder);record.wrapper.dataset.rendered='false';
    record.wrapper.setAttribute('aria-busy','true');record.view=null;
    record.page?.cleanup();record.page=null;
  }
  function dispose(job){
    if(!job)return;
    if(!job.cancelled){job.cancelled=true;job.observer?.disconnect();
      job.abort.abort();if(job.raf)win.cancelAnimationFrame(job.raf);
      if(job.requestRelease)win.cancelAnimationFrame(job.requestRelease);
      for(const task of job.renders)task.cancel();for(const layer of job.layers)layer.cancel();
      for(const record of job.records){
        if(record.view){
          if(job.committed)onPageRelease(record.number);
          record.view.canvas.width=record.view.canvas.height=0;
          record.view=null;
        }
        if(record.pendingCanvas){record.pendingCanvas.width=record.pendingCanvas.height=0;record.pendingCanvas=null;}
        if(record.page){try{record.page.cleanup();}catch{}record.page=null;}
        settle(record,null);
      }
      job.queue.clear();
    }
    // openPDF can resolve after cancellation. Dispose that late handle too.
    if(job.pdf&&job.destroyedPDF!==job.pdf){job.destroyedPDF=job.pdf;job.pdf.destroy().catch(()=>{});}
  }
  function currentPage(job=displayed){
    if(!job?.records.length)return 1;
    if(job.viewMode==='single-page')return Math.min(job.records.length,Math.max(1,job.activePage||1));
    const bounds=scrollRoot.getBoundingClientRect();let winner=1,distance=Infinity;
    for(const record of job.records){const rect=record.wrapper.getBoundingClientRect();
      if(rect.bottom>bounds.top&&rect.top<bounds.bottom)return record.number;
      const delta=Math.abs(Math.max(rect.top-bounds.bottom,bounds.top-rect.bottom,0));
      if(delta<distance){winner=record.number;distance=delta;}
    }return winner;
  }
  function trim(job){
    const ready=job.records.filter(record=>record.view);
    if(ready.length<=8)return;
    const center=currentPage(job);
    for(const record of ready.filter(record=>!contextNeeded(job,record.number)).sort((a,b)=>Math.abs(b.number-center)-Math.abs(a.number-center))){
      if(job.records.filter(row=>row.view).length<=8)break;release(job,record);
    }
  }
  function placeholder(number){const p=doc.createElement('p');p.className='pdf-page-placeholder';p.textContent='Page '+number;p.style.cssText='margin:0;padding:24px;color:#777;font:14px system-ui;';return p;}
  function computeScaleForNatural(job,natural){
    if(job.viewMode==='single-page'){
      const baseAvailW=Math.max(180,job.width/Math.max(0.25,job.zoom||1));
      const availH=Math.max(160,(job.viewportHeight||scrollRoot.clientHeight||520)-32);
      return Math.max(0.2,Math.min(baseAvailW/natural.width,availH/natural.height))*Math.max(0.25,job.zoom||1);
    }
    return job.width/natural.width;
  }
  function geometry(job,record,page){
    const natural=page.getViewport({scale:1}),scale=computeScaleForNatural(job,natural),viewport=page.getViewport({scale});
    const wPx=viewport.width+'px',hPx=viewport.height+'px',sStr=String(scale);
    if(record.wrapper.style.width!==wPx)record.wrapper.style.width=wPx;
    if(record.wrapper.style.height!==hPx)record.wrapper.style.height=hPx;
    if(record.wrapper.style.getPropertyValue('--total-scale-factor')!==sStr){
      record.wrapper.style.setProperty('--total-scale-factor',sStr);
      record.wrapper.style.setProperty('--scale-factor',sStr);
    }
    record.viewport=viewport;record.scale=scale;return viewport;
  }
  async function render(job,record){
    if(record.view)return record.view;if(record.promise)return record.promise;
    let canvas=null;
    record.promise=(async()=>{
      if(!alive(job))return null;
      record.placeholder.textContent='Page '+record.number;
      const page=record.page||await job.pdf.getPage(record.number);if(!alive(job))return null;record.page=page;
      const cssViewport=geometry(job,record,page),ratio=Math.min(win.devicePixelRatio||1,2,Math.sqrt(15900000/(cssViewport.width*cssViewport.height)));
      const viewport=page.getViewport({scale:record.scale*ratio});
      if(viewport.width*viewport.height>16000000)throw Error('The PDF page is too large to preview. Export it to a PDF reader.');
      canvas=doc.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      canvas.style.width=cssViewport.width+'px';canvas.style.height=cssViewport.height+'px';canvas.setAttribute('aria-hidden','true');
      record.pendingCanvas=canvas;
      const textLayer=doc.createElement('div');textLayer.className='textLayer pdf-text-layer';textLayer.setAttribute('aria-label','Selectable PDF text. Double-click a word to edit its source.');
      const task=page.render({canvasContext:canvas.getContext('2d'),viewport});job.renders.add(task);
      const textPromise=page.getTextContent();
      textPromise.catch(()=>{});
      let content;
      try{
        await task.promise;
        // Progressive paint for committed scrolling pages: show pixels as soon
        // as rasterization completes while TextLayer hydrates immediately after.
        if(job.committed&&alive(job)){
          record.wrapper.replaceChildren(canvas,textLayer);
        }
        content=await textPromise;
      }finally{job.renders.delete(task);}
      if(!alive(job)){canvas.width=canvas.height=0;if(record.pendingCanvas===canvas)record.pendingCanvas=null;return null;}
      for(const [name,style] of Object.entries(content.styles)){
        try{const font=page.commonObjs.get(name);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';}catch{}
      }
      if(doc.fonts&&doc.fonts.status!=='loaded')await doc.fonts.ready;if(!alive(job)){canvas.width=canvas.height=0;if(record.pendingCanvas===canvas)record.pendingCanvas=null;return null;}
      const layer=new typesetter.pdfjs.TextLayer({textContentSource:content,container:textLayer,viewport:cssViewport});job.layers.add(layer);
      try{await layer.render();}finally{job.layers.delete(layer);}
      if(!alive(job)){canvas.width=canvas.height=0;if(record.pendingCanvas===canvas)record.pendingCanvas=null;return null;}
      installPDFTextLayerSelectionGuard(textLayer);
      const view={wrapper:record.wrapper,canvas,textLayer,textDivs:layer.textDivs,content,viewport:cssViewport,pageNumber:record.number,documentContext:job.context};
      if(canvas.parentNode!==record.wrapper||textLayer.parentNode!==record.wrapper)record.wrapper.replaceChildren(canvas,textLayer);
      record.wrapper.dataset.rendered='true';record.wrapper.setAttribute('aria-busy','false');record.pendingCanvas=null;record.view=view;
      if(job.committed)onPage(view);
      if(record.page===page)record.page=null;
      page.cleanup();trim(job);return view;
    })().catch(error=>{
      if(!record.view){
        if(canvas){canvas.width=canvas.height=0;if(record.pendingCanvas===canvas)record.pendingCanvas=null;canvas=null;}
        if(record.page){try{record.page.cleanup();}catch{}record.page=null;}
        if(alive(job)){
          record.wrapper.dataset.rendered='false';
          record.wrapper.setAttribute('aria-busy','true');
          record.wrapper.replaceChildren(record.placeholder);
        }
      }
      if(alive(job)&&!cancelled(error)){
        record.placeholder.textContent='Page '+record.number+' could not display. Click to retry.';
        if(job.committed)onError(error);
      }
      if(!job.committed)throw error;return null;
    }).finally(()=>{record.promise=null;});return record.promise;
  }
  function pump(job){
    if(!alive(job)||!job.committed)return;
    while(job.running<3&&job.queue.size){
      const center=job.requested||currentPage(job),number=[...job.queue].sort((a,b)=>Math.abs(a-center)-Math.abs(b-center))[0];job.queue.delete(number);
      const record=job.records[number-1];if(!record||record.view||record.promise)continue;
      job.running++;render(job,record).then(view=>settle(record,view),()=>settle(record,null)).finally(()=>{job.running--;if(alive(job))pump(job);});
    }
  }
  function queue(job,number){if(number<1||number>job.records.length||!alive(job))return;job.queue.add(number);pump(job);}
  function prepare(job,number){
    const record=job.records[number-1];if(!record||!alive(job))return Promise.resolve(null);
    if(record.view)return Promise.resolve(record.view);if(record.promise)return record.promise;
    const promise=new Promise(resolve=>record.waiters.add(resolve));queue(job,number);return promise;
  }
  function queueContext(job,number){
    // Source endpoints can be on the following physical page, while a split
    // word starts on the preceding one. Queue only these direct neighbors;
    // neighbor rendering must never recursively expand through the document.
    for(const page of [number,number-1,number+1])queue(job,page);
  }
  function pruneQueue(job){
    for(const number of job.queue)if(!contextNeeded(job,number)){job.queue.delete(number);settle(job.records[number-1],null);}
  }
  function observe(job){
    if(job.viewMode==='single-page'){
      job.visible=new Set([job.activePage]);
      doc.addEventListener('selectionchange',()=>{
        const ae=doc.activeElement;
        if(ae&&(ae.nodeName==='TEXTAREA'||ae.nodeName==='INPUT'||ae.isContentEditable))return;
        if(alive(job))trim(job);
      },{signal:job.abort.signal});
      onPageChange(job.activePage,job.records.length);
      return;
    }
    if(win.IntersectionObserver){
      job.observer=new win.IntersectionObserver(entries=>{
        if(!alive(job))return;
        for(const entry of entries){const number=Number(entry.target.dataset.page);if(entry.isIntersecting){job.visible.add(number);queueContext(job,number);}else job.visible.delete(number);}
        pruneQueue(job);trim(job);
      },{root:scrollRoot,rootMargin:'70% 0px'});
      for(const record of job.records)job.observer.observe(record.wrapper);
    }
    scrollRoot.addEventListener('scroll',()=>{
      if(job.raf)return;job.raf=win.requestAnimationFrame(()=>{job.raf=0;if(!alive(job))return;const center=currentPage(job);
        if(center!==job.lastReportedPage){job.lastReportedPage=center;onPageChange(center,job.records.length);}
        if(!job.observer){job.visible=new Set([center]);queueContext(job,center);}pruneQueue(job);trim(job);
      });
    },{passive:true,signal:job.abort.signal});
    doc.addEventListener('selectionchange',()=>{
      const ae=doc.activeElement;
      if(ae&&(ae.nodeName==='TEXTAREA'||ae.nodeName==='INPUT'||ae.isContentEditable))return;
      if(alive(job))trim(job);
    },{signal:job.abort.signal});
    const cur=currentPage(job);job.lastReportedPage=cur;onPageChange(cur,job.records.length);
  }
  async function dimensions(job){
    // Read page dimensions in bounded parallel batches of 8 without rasterizing
    // or extracting text layers. Retains mixed-size documents smoothly.
    for(let start=0;start<job.records.length&&alive(job);start+=8){
      const batch=job.records.slice(start,start+8).filter(record=>!record.viewport);
      if(batch.length){
        await Promise.all(batch.map(async record=>{
          if(!alive(job)||record.viewport)return;
          const page=record.page||await job.pdf.getPage(record.number);
          if(!alive(job))return;
          geometry(job,record,page);
          if(!record.promise&&!record.view){
            if(record.page===page)record.page=null;
            page.cleanup();
          }
        }));
      }
      if(start+8<job.records.length)await new Promise(resolve=>win.setTimeout(resolve,0));
    }
  }
  function sameJobLayout(job,bytes,width,viewMode,viewportHeight,zoom){
    if(!job||job.cancelled||job.bytes!==bytes||job.width!==width||job.viewMode!==viewMode)return false;
    if(viewMode==='single-page'){
      if(Math.abs(job.viewportHeight-viewportHeight)>1||Math.abs(job.zoom-zoom)>1e-4)return false;
    }
    return true;
  }
  async function show(bytes,width,{isCurrent=()=>true,isVisible=isCurrent,context,viewMode='continuous-width',viewportHeight=0,zoom=1,initialPage=null,initialScrollTop=null,initialScrollLeft=null,onBeforeCommit=null}={}){
    if(destroyed)return false;
    width=Math.max(1,Number(width)||1);
    const normMode=viewMode==='single-page'?'single-page':'continuous-width';
    const normHeight=Math.max(0,Math.round(Number(viewportHeight)||0));
    const normZoom=Math.max(0.25,Math.min(4,Number(zoom)||1));
    if(sameJobLayout(displayed,bytes,width,normMode,normHeight,normZoom)){displayed.current=isCurrent;displayed.visibleCurrent=isVisible;displayed.context=context;return true;}
    if(sameJobLayout(pending,bytes,width,normMode,normHeight,normZoom)){pending.current=isCurrent;pending.visibleCurrent=isVisible;pending.context=context;if(onBeforeCommit&&!pending.onBeforeCommit)pending.onBeforeCommit=onBeforeCommit;return pending.ready;}
    dispose(pending);const serial=++revision;
    const preservedPage=Math.max(1,Math.floor(Number(initialPage)||currentPage(displayed)||1));
    const job=pending={bytes,width,viewMode:normMode,viewportHeight:normHeight,zoom:normZoom,activePage:preservedPage,lastReportedPage:0,current:isCurrent,visibleCurrent:isVisible,context,onBeforeCommit,cancelled:false,pdf:null,records:[],queue:new Set(),visible:new Set(),running:0,renders:new Set(),layers:new Set(),abort:new AbortController(),committed:false,requested:null,requestRevision:0,requestRelease:0};
    job.ready=(async()=>{
      try{
        job.pdf=await typesetter.openPDF(bytes);if(!alive(job)||serial!==revision)return false;
        const first=await job.pdf.getPage(1),firstRaw=first.getViewport({scale:1}),firstScale=computeScaleForNatural(job,firstRaw),natural=first.getViewport({scale:firstScale}),fragment=doc.createDocumentFragment();
        const start=Math.min(preservedPage,job.pdf.numPages);
        job.activePage=start;
        for(let number=1;number<=job.pdf.numPages;number++){
          const wrapper=doc.createElement('div');wrapper.className='pdf-page';wrapper.dataset.page=String(number);wrapper.dataset.rendered='false';wrapper.setAttribute('role','document');wrapper.setAttribute('aria-label',pageLabelPrefix+number);wrapper.setAttribute('aria-busy','true');wrapper.style.width=natural.width+'px';wrapper.style.height=natural.height+'px';
          if(normMode==='single-page'&&number!==start)wrapper.hidden=true;
          const hint=placeholder(number),record={number,wrapper,placeholder:hint,page:number===1?first:null,view:null,pendingCanvas:null,viewport:null,promise:null,waiters:new Set()};wrapper.append(hint);fragment.append(wrapper);job.records.push(record);
          wrapper.addEventListener('click',()=>{if(!record.view)queueContext(job,number);},{signal:job.abort.signal});
        }
        // Pre-render the active viewport page (plus immediate visible neighbor if
        // short/split-visible in continuous mode) before swapping DOM.
        const initialPages=[start];
        if(normMode!=='single-page'&&start<job.records.length&&natural.height<scrollRoot.clientHeight*1.05)initialPages.push(start+1);
        await Promise.all(initialPages.map(num=>render(job,job.records[num-1])));
        if(!alive(job)||serial!==revision)return false;
        const prior=displayed,priorViewMode=prior?.viewMode;displayed=job;pending=null;job.committed=true;dispose(prior);
        job.onBeforeCommit?.();
        onDocument(job.context);container.replaceChildren(fragment);
        if(normMode==='single-page'){
          scrollRoot.scrollTop=0;scrollRoot.scrollLeft=0;
        }else if(priorViewMode!=='single-page'&&Number.isFinite(initialScrollTop)){
          scrollRoot.scrollTop=Math.max(0,initialScrollTop);
          if(Number.isFinite(initialScrollLeft))scrollRoot.scrollLeft=Math.max(0,initialScrollLeft);
        }else if((priorViewMode==='single-page'||initialPage!=null)&&start>1&&job.records[start-1]){
          const targetWrapper=job.records[start-1].wrapper;
          if(typeof targetWrapper.scrollIntoView==='function')targetWrapper.scrollIntoView({block:'start',inline:'nearest',behavior:'auto'});
          else if(Number.isFinite(targetWrapper.offsetTop))scrollRoot.scrollTop=Math.max(0,targetWrapper.offsetTop);
        }
        for(const record of job.records)if(record.view)onPage(record.view);
        observe(job);
        if(normMode==='single-page')queue(job,start);
        else queueContext(job,start);
        dimensions(job).catch(error=>{if(alive(job)&&!cancelled(error))onError(error);});
        return true;
      }catch(error){if(alive(job)&&!cancelled(error))throw error;return false;}
      finally{if(!job.committed){dispose(job);if(pending===job)pending=null;}}
    })();return job.ready;
  }
  async function goToPage(number){
    const job=displayed;if(!job||!alive(job)||!job.records.length)return false;
    const target=Math.min(job.records.length,Math.max(1,Math.round(Number(number))||1));
    if(job.viewMode!=='single-page')return requestPage(target);
    job.activePage=target;
    for(const record of job.records)record.wrapper.hidden=record.number!==target;
    job.visible=new Set([target]);
    pruneQueue(job);trim(job);
    scrollRoot.scrollTop=0;scrollRoot.scrollLeft=0;
    onPageChange(target,job.records.length);
    const view=await prepare(job,target);
    return Boolean(view);
  }
  async function requestPage(number){
    const job=displayed;if(!job||!alive(job))return false;
    const record=job.records[Number(number)-1];if(!record)return false;
    if(job.viewMode==='single-page'){
      job.activePage=record.number;
      for(const row of job.records)row.wrapper.hidden=row.number!==record.number;
      job.visible=new Set([record.number]);
      onPageChange(record.number,job.records.length);
    }
    const request=++job.requestRevision;job.requested=record.number;if(job.requestRelease)win.cancelAnimationFrame(job.requestRelease);job.requestRelease=0;pruneQueue(job);
    try{
      const numbers=job.viewMode==='single-page'?[record.number]:[record.number,record.number-1,record.number+1].filter(page=>page>=1&&page<=job.records.length);
      const views=await Promise.all(numbers.map(number=>prepare(job,number)));
      if(!alive(job)||request!==job.requestRevision||views.some(view=>!view))return false;
      // Neighbors provide text geometry without moving the viewport. Scroll
      // once after preparation; callers can then position their exact hit in
      // the same frame rather than jumping during asynchronous raster work.
      if(job.viewMode==='single-page'){scrollRoot.scrollTop=0;scrollRoot.scrollLeft=0;}
      else record.wrapper.scrollIntoView({block:'center',inline:'nearest',behavior:'auto'});
      return true;
    }finally{
      // Keep context until the caller has bound/highlighted its words and the
      // observer can see the final viewport. Superseded requests pin nothing.
      if(alive(job)&&request===job.requestRevision)job.requestRelease=win.requestAnimationFrame(()=>{job.requestRelease=0;if(!alive(job)||request!==job.requestRevision)return;job.requested=null;pruneQueue(job);trim(job);});
    }
  }
  return {show,requestPage,goToPage,getCurrentPage:()=>currentPage(),getPageCount:()=>displayed?.records.length||0,getPages:()=>displayed?.records.filter(record=>record.view).map(record=>record.view)||[],
    matches:(bytes,width,opts)=>{
      if(!displayed||displayed.cancelled||displayed.bytes!==bytes||displayed.width!==width)return false;
      if(!opts)return true;
      const normMode=opts.viewMode==='single-page'?'single-page':'continuous-width';
      const normHeight=Math.max(0,Math.round(Number(opts.viewportHeight)||0));
      const normZoom=Math.max(0.25,Math.min(4,Number(opts.zoom)||1));
      return sameJobLayout(displayed,bytes,width,normMode,normHeight,normZoom);
    },
    cancel(){revision++;const oldPending=pending,oldDisplayed=displayed;pending=displayed=null;dispose(oldPending);dispose(oldDisplayed);},
    destroy(){destroyed=true;revision++;const oldPending=pending,oldDisplayed=displayed;pending=displayed=null;dispose(oldPending);dispose(oldDisplayed);}
  };
}
