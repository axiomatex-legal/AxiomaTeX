import {AxiomTeXEngine} from './tex/engine.mjs';
import {acquirePooledEngine, acquireCompilerEngine, getExistingCompilerEngine} from './tex/engine-pool.mjs';
import {normalizeCompiler, sanitizePreambleForPdflatexFragments, tokenRequiresNonPdflatexEngine} from './compiler-config.mjs';
import {renderWikiLinksToLatex, DEFAULT_MATH_PACKAGES, packageOptionPreamble, extractDocumentBody} from './core.mjs';
import {defaultTheorems,defaultTheoremCounter} from './layout.mjs';
import {navigationRegions, locatePDFSource, pdfRunWords, bindNavigationWords} from './pdf-navigation.mjs';
import {installPDFTextLayerSelectionGuard} from './pdf-sync.mjs';
import {renderFragmentWikiLinks, fragmentLinkRegions, fragmentHeadingContentRange} from './fragment-links.mjs';
import {liveRenderContext} from './live-source.mjs';
import {createFragmentCursorMap} from './fragment-cursor.mjs';

const ALPHA_MASK = new Uint32Array(new Uint8Array([0, 0, 0, 255]).buffer)[0];

export class Typesetter {
  constructor({lazyEngine=false, usePool=false}={}) {
    this.usePool = !!usePool;
    this.engine = usePool
      ? acquirePooledEngine('document', {timeoutMs: 25000, initTimeoutMs: 60000})
      : new AxiomTeXEngine({timeoutMs: 25000, initTimeoutMs: 60000});
    this.fragmentEngine = usePool
      ? acquirePooledEngine('fragment', {timeoutMs: 25000, initTimeoutMs: 60000})
      : null;
    this.fragmentEngine2 = null;
    this.compilerEngines = new Map();
    this.lazyEngine = !!lazyEngine;
    this.pdfjs = null;
    this.pageJobs = new Set();
    this.disposed = false;
  }
  _engineFor(compiler = 'pdflatex') {
    const id = normalizeCompiler(compiler);
    if (id === 'pdflatex') return this.engine;
    let lease = this.compilerEngines.get(id);
    if (!lease) {
      lease = acquireCompilerEngine(id, {timeoutMs: id === 'texyon' ? 45000 : 60000});
      this.compilerEngines.set(id, lease);
    }
    return lease;
  }
  _fragmentEngineFor(workerSlot = 1) {
    if (workerSlot === 2 && this.usePool) {
      if (!this.fragmentEngine2) {
        this.fragmentEngine2 = acquirePooledEngine('fragment-2', {timeoutMs: 25000, initTimeoutMs: 60000});
      }
      return this.fragmentEngine2;
    }
    return this.fragmentEngine || this.engine;
  }
  async load() {
    if(this.disposed)throw new Error('This note pane was closed.');
    const [pdfjs] = await Promise.all([import('./vendor/pdf.mjs'), ...(this.lazyEngine ? [] : [this.engine.load()])]);
    if(this.disposed){this.engine.close();this.fragmentEngine?.close();this.fragmentEngine2?.close();for(const lease of this.compilerEngines.values())lease.close();this.compilerEngines.clear();throw new Error('This note pane was closed.');}
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;
    this.pdfjs = pdfjs;
  }
  async document(source, {files,fileAliases,texResources,timeoutMs,incrementalKey,includeNavigation=true,isCurrent,onDocumentReady,onProgress,compiler='pdflatex',previewOnly=false,viewport,scale}={}) {
    if(this.disposed||(isCurrent&&!isCurrent()))return {status:-254,pdf:null,aux:'',log:'This note pane was closed.'};
    const engineId = normalizeCompiler(compiler);
    const targetEngine = this._engineFor(engineId);
    const mapped=source&&typeof source==='object'&&(typeof source.tex==='string'||typeof source.buildMarked==='function');
    const plain=source&&typeof source==='object'&&typeof source.plain==='string'?source.plain:source;
    // These are UI notifications, not part of the compiler's success contract.
    // Closed/stale panes apply their existing generation guards in callbacks.
    const notify=(callback,value)=>{try{Promise.resolve(callback?.(value)).catch(()=>{});}catch{}};
    const progress=(phase,value={})=>notify(onProgress,{...value,phase});
    const isBusyTex = engineId === 'xelatex' || engineId === 'lualatex';
    const incremental = typeof incrementalKey === 'string' && incrementalKey
      ? (engineId === 'pdflatex'
          ? {incrementalKey:JSON.stringify([incrementalKey,'document']),preamble:extractDocumentBody(plain).preamble,adaptive:true,retainAuxiliary:true}
          : isBusyTex
            ? {incrementalKey:JSON.stringify([incrementalKey,engineId,'document']),preamble:extractDocumentBody(plain).preamble,adaptive:true,retainAuxiliary:true}
            : {incrementalKey:JSON.stringify([incrementalKey,engineId])})
      : {};
    const texyonPreviewOpts = engineId === 'texyon' && previewOnly
      ? {previewOnly: true, ...(viewport !== undefined ? {viewport} : {}), ...(scale !== undefined ? {scale} : {})}
      : {};
    progress('compile');
    if(this.disposed||(isCurrent&&!isCurrent()))return {status:-254,pdf:null,aux:'',log:'This note pane was closed.'};
    const result=await targetEngine.compile(plain, {passes:2,files,...(fileAliases?{fileAliases}:{}),texResources,...incremental,...texyonPreviewOpts,...(timeoutMs?{timeoutMs}:{}),...(isCurrent?{isCurrent}:{}),priority:'high',onProgress:value=>progress('compile',value)});
    result.compiler = engineId;
    const hasTexyonOutput = engineId==='texyon'&&result.status===0&&Boolean(result.pdf||result.preview);
    if(hasTexyonOutput&&result.synctex){
      const diag=source&&typeof source==='object'?(source.diagnostics||source.sourceMap?.diagnostics||null):null;
      const rawSource=diag?.source??(source&&typeof source==='object'&&typeof source.plain==='string'?source.plain:(typeof source==='string'?source:''));
      result.navigation={source:rawSource,diagnostics:diag,entries:[],synctex:result.synctex};
    } else {
      result.navigation=null;
    }
    if(this.disposed||(isCurrent&&!isCurrent())){
      if(Array.isArray(result.preview?.rasters))for(const item of result.preview.rasters)try{item?.bitmap?.close?.();}catch{}
      if(result.preview)result.preview={...result.preview,rasters:[]};
      result.superseded=true;
      return result;
    }
    if(result.status===0&&(result.pdf||hasTexyonOutput)) {
      notify(onDocumentReady,{...result,navigation:result.navigation});
      if(this.disposed||(isCurrent&&!isCurrent()))return result;
      if(includeNavigation&&engineId!=='texyon'&&onDocumentReady&&typeof window!=='undefined'&&typeof window.requestAnimationFrame==='function') {
        await new Promise(resolve=>setTimeout(resolve,16));
      }
    }
    if(this.disposed||!includeNavigation||engineId==='texyon'||(isCurrent&&!isCurrent()))return result;
    if(mapped&&(source.sourceMap||typeof source.buildMarked==='function')&&result.status===0&&result.pdf) {
      await this.verifyNavigation(source,result,{files,fileAliases,texResources,timeoutMs,incrementalKey,isCurrent,onProgress,compiler:engineId});
    }
    return result;
  }
  _existingTexyonEngine() {
    return this.compilerEngines.get('texyon') || (this.usePool ? getExistingCompilerEngine('texyon') : null);
  }
  async rasterTeXyoNPages(slotKey, pages, scale, options = {}) {
    if (this.disposed) return {status: -254, superseded: true, rasters: []};
    const engine = this._existingTexyonEngine();
    if (!engine || typeof engine.rasterPages !== 'function') return {status: -255, evicted: true, rasters: []};
    const prevCurrent = options.isCurrent;
    return engine.rasterPages(slotKey, pages, scale, {...options, isCurrent: () => !this.disposed && (typeof prevCurrent !== 'function' || prevCurrent())});
  }
  async continueTeXyoNTail(slotKey, options = {}) {
    if (this.disposed) return {status: -254, superseded: true, result: null};
    const engine = this._existingTexyonEngine();
    if (!engine || typeof engine.continueTail !== 'function') return {status: -255, evicted: true, result: null};
    const prevCurrent = options.isCurrent;
    return engine.continueTail(slotKey, {...options, isCurrent: () => !this.disposed && (typeof prevCurrent !== 'function' || prevCurrent())});
  }
  async exportTeXyoNPDF(slotKey, options = {}) {
    if (this.disposed) return {status: -254, superseded: true, pdf: null};
    const engine = this._existingTexyonEngine();
    if (!engine || typeof engine.exportPdf !== 'function') return {status: -255, evicted: true, pdf: null};
    const prevCurrent = options.isCurrent;
    return engine.exportPdf(slotKey, {...options, isCurrent: () => !this.disposed && (typeof prevCurrent !== 'function' || prevCurrent())});
  }
  async cancelTeXyoN(slotKey) {
    if (this.disposed) return;
    const engine = this._existingTexyonEngine();
    if (!engine || typeof engine.cancel !== 'function') return;
    return engine.cancel(slotKey);
  }
  async verifyNavigation(source, result, {files,fileAliases,texResources,timeoutMs,incrementalKey,isCurrent,onProgress,compiler='pdflatex'}={}) {
    const alive=()=>!this.disposed&&(!isCurrent||isCurrent());
    const engineId = normalizeCompiler(compiler);
    if(engineId==='texyon')return result;
    if(!alive()||!source||result?.status!==0||!result?.pdf)return result;
    const resolved=typeof source.tex==='string'?source:typeof source.buildMarked==='function'?source.buildMarked():null;
    if(!alive()||!resolved||typeof resolved.tex!=='string'||!resolved.sourceMap)return result;
    const notify=(callback,value)=>{try{Promise.resolve(callback?.(value)).catch(()=>{});}catch{}};
    const progress=(phase,value={})=>notify(onProgress,{...value,phase});
    progress('navigation');
    if(!alive())return result;
    const targetEngine = this._engineFor(engineId);
    const isBusyTex = engineId === 'xelatex' || engineId === 'lualatex';
    const navigationOptions=incrementalKey
      ? (engineId==='pdflatex'
          ? {adaptive:true,incrementalKey:JSON.stringify([incrementalKey,'navigation']),preamble:extractDocumentBody(resolved.tex).preamble,
             ...(result.auxiliaryToken?{seedToken:result.auxiliaryToken}:{}),retainAuxiliary:true}
          : isBusyTex
            ? {adaptive:true,incrementalKey:JSON.stringify([incrementalKey,engineId,'navigation']),preamble:extractDocumentBody(resolved.tex).preamble,
               ...(result.auxiliaryToken?{seedToken:result.auxiliaryToken}:{}),retainAuxiliary:true}
            : {incrementalKey:JSON.stringify([incrementalKey,engineId,'navigation'])})
      : {};
    const marked=await targetEngine.compile(resolved.tex,{passes:2,files,...(fileAliases?{fileAliases}:{}),texResources,...navigationOptions,
      ...(timeoutMs?{timeoutMs}:{}),...(isCurrent?{isCurrent}:{}),priority:'low',onProgress:value=>progress('navigation',value)});
    if(!alive()||marked?.superseded)return result;
    if(result.metrics&&marked.metrics)result.metrics={...result.metrics,navigation:marked.metrics};
    if(marked.status===0&&marked.pdf&&marked.positions) {
      progress('verify');
      if(await this.sameTextGeometry(result.pdf,marked.pdf,value=>progress('verify',value),isCurrent)){
        if(!alive())return result;
        result.navigation={...resolved.sourceMap,positions:marked.positions};result.navigationError='';
      }else if(alive()){
        result.navigation=null;result.navigationError='Source-position markers changed the text layout. This PDF retains its original typesetting.';
      }
    } else{result.navigation=null;result.navigationError=marked.log;}
    return result;
  }
  async sameTextGeometry(first,second,onProgress,isCurrent) {
    const alive=()=>!this.disposed&&(!isCurrent||isCurrent());
    if(!alive())return false;
    let a,b;
    try {
      const opened=await Promise.allSettled([this.openPDF(first),this.openPDF(second)]);
      a=opened[0].status==='fulfilled'?opened[0].value:null;b=opened[1].status==='fulfilled'?opened[1].value:null;
      if(!alive()||!a||!b||a.numPages!==b.numPages)return false;
      const comparePage=async number=>{
        if(!alive())return false;
        let pa,pb;
        try {
          [pa,pb]=await Promise.all([a.getPage(number),b.getPage(number)]);
          if(!alive())return false;
          const va=pa.getViewport({scale:1}),vb=pb.getViewport({scale:1});
          if(Math.abs(va.width-vb.width)>.02||Math.abs(va.height-vb.height)>.02||va.rotation!==vb.rotation)return false;
          const [ca,cb]=await Promise.all([pa.getTextContent(),pb.getTextContent()]);
          if(!alive())return false;
          const aa=ca.items.filter(item=>typeof item.str==='string'),bb=cb.items.filter(item=>typeof item.str==='string');
          if(aa.length!==bb.length)return false;
          for(let index=0;index<aa.length;index++) {
            const x=aa[index],y=bb[index];
            if(x.str!==y.str||x.dir!==y.dir||Math.abs(x.width-y.width)>.5||Math.abs(x.height-y.height)>.03||x.transform.some((value,j)=>Math.abs(value-y.transform[j])>(j===4?.5:.03)))return false;
          }
          return true;
        } finally {pa?.cleanup();pb?.cleanup();}
      };
      for(let start=1;start<=a.numPages;start+=4) {
        if(!alive())return false;
        const numbers=Array.from({length:Math.min(4,a.numPages-start+1)},(_,index)=>start+index);
        if(!(await Promise.all(numbers.map(comparePage))).every(Boolean))return false;
        if(start===1||start%8===1||start+3>=a.numPages)onProgress?.({page:Math.min(start+3,a.numPages),pages:a.numPages});
      }
      return true;
    } catch {return false;}
    finally {await Promise.allSettled([a?.destroy(),b?.destroy()]);}
  }
  async openPDF(pdf) {
    if(this.disposed)throw new Error('This note pane was closed.');
    if (!this.pdfjs) await this.load();
    return this.pdfjs.getDocument({
      data: pdf.slice(),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: false,
      cMapUrl: new URL('./vendor/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./vendor/standard_fonts/', import.meta.url).href,
      wasmUrl: new URL('./vendor/wasm/', import.meta.url).href,
      iccUrl: new URL('./vendor/iccs/', import.meta.url).href,
    }).promise;
  }
  async fragmentImages(tokens, preamble = '', aux = '', {files,fileAliases,texResources,ink='#000000',widthEm,lineHeight,retainVector=false,compiler='pdflatex',workerSlot=1}={}) {
    if(this.disposed)throw new Error('This note pane was closed.');
    if (!tokens.length) return new Map();
    const engineId = normalizeCompiler(compiler);
    const activeTokens = engineId === 'pdflatex' ? tokens : tokens.filter(token => !tokenRequiresNonPdflatexEngine(token?.source));
    if (!activeTokens.length) return new Map();
    const activePreamble = engineId === 'pdflatex' ? preamble : sanitizePreambleForPdflatexFragments(preamble);
    const contexts=activeTokens.map(token=>liveRenderContext(token.renderContext||{widthEm,lineHeight}));
    const widths=activeTokens.map((token,index)=>Math.max(36,contexts[index].widthEm*12-4.25));
    // Avoid TeX's maximum dimension before we can measure a very long bold or
    // italic paragraph. Ordinary short commands still get the inline fast path.
    const wrapped=activeTokens.map(token=>token.type==='format'&&token.source.length>1000);
    let result, forceFullPackages = false;
    const fragEngine = this._fragmentEngineFor(workerSlot);
    for (let attempt = 0; attempt < 3; attempt++) {
      result = await fragEngine.compile(fragmentDocument(activeTokens, activePreamble, widths,{ink,contexts,wrapped,forceFullPackages}), {passes: 1, aux, files,...(fileAliases?{fileAliases}:{}),texResources,priority:'high'});
      if(this.disposed)throw new Error('This note pane was closed.');
      const canRetryFull = !forceFullPackages && !result.superseded && result.status !== 124 && result.status >= 0;
      if ((result.status !== 0 || !result.pdf) && canRetryFull) {
        // Transparent safety retry with the complete default package set when a
        // custom user macro or uncommon symbol wasn't detected by the lean scan.
        forceFullPackages = true;
        attempt--;
        continue;
      }
      if (result.status !== 0 || !result.pdf) throw new Error(result.log || 'The expression could not be typeset.');
      if(/There were undefined citations|Citation [^\n]*(?:\n[^\n]*){0,2}\bundefined/.test(result.log))throw new Error('This expression has an unresolved citation. Compile the complete note with a matching bibliography entry before previewing the citation.\n'+result.log);
      if(/There were undefined references|LaTeX Warning: Reference .* undefined/.test(result.log))throw new Error('This expression has an unresolved reference. Compile a complete note with a matching \\label before previewing the reference.\n'+result.log);
      const overflow = fragmentOverflow(result.log, activeTokens.length);
      if (overflow.vertical || overflow.unassigned) throw new Error('This layout needs the full PDF view.');
      const metrics=fragmentMetrics(result.log,activeTokens.length);
      let retry=false;
      for (let i = 0; i < widths.length; i++) {
        // A short \textbf{...} remains in its sentence. Long formatted prose
        // wraps to the reading width instead of becoming a tiny image or an
        // enormous unbreakable inline box. Math itself is never split by us.
        if(activeTokens[i].type==='format'&&!wrapped[i]&&metrics[i]?.width>widths[i]+.05) {
          wrapped[i]=true;retry=true;continue;
        }
        // Preserve the baseline glyph size for an intrinsically wide formula.
        // Its widget scrolls horizontally; stretching the TeX line width only
        // gives the overflow room to be rasterized without clipping the ink.
        if (overflow.widths[i] > 0) {widths[i] += overflow.widths[i] + 3;retry=true;}
        if (widths[i] > 12000) throw new Error('This expression is too wide for a live preview. Open PDF view.');
      }
      if(!retry)break;
      if (attempt === 2) throw new Error('This expression needs the full PDF view to preserve its layout.');
    }
    const metrics=fragmentMetrics(result.log,activeTokens.length);
    const pdf = await this.openPDF(result.pdf), map = new Map();
    const measureCanvas = window.document.createElement('canvas');
    const measureCtx = measureCanvas.getContext('2d');
    const pixelsPerEm = 12 * (72 / 72.27) * 2.5;
    try {
      if (pdf.numPages !== activeTokens.length) throw new Error('This environment needs the full PDF view.');
      const processPage = async i => {
        if(this.disposed)throw new Error('This note pane was closed.');
        const token = activeTokens[i];
        const page = await pdf.getPage(i + 1);
        const canvas = window.document.createElement('canvas');
        let croppedCanvas = null;
        try {
          if(this.disposed)throw new Error('This note pane was closed.');
          const viewport = page.getViewport({scale: 2.5});
          if (viewport.width * viewport.height > 14000000) throw new Error('This expression is too large for a live preview. Open PDF view.');
          canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext('2d', {willReadFrequently: true});
          // PDF.js ordinarily paints opaque white even on an alpha canvas. Leave
          // the page transparent so the editor's cream surface shows through.
          // Explicit LaTeX colors and colorboxes are still painted faithfully.
          const needsAnnotations = String(token.source || '').includes('[[');
          const [, annotations, content] = await Promise.all([
            page.render({canvasContext: ctx, viewport, background: 'rgba(0,0,0,0)'}).promise,
            needsAnnotations ? page.getAnnotations({intent: 'display'}) : Promise.resolve(null),
            page.getTextContent(),
          ]);
          if(this.disposed)throw new Error('This note pane was closed.');
          let crop = {canvas, left: 0, top: 0};
          // Block environments have a fixed line width. Crop only the outer blank
          // canvas, preserving every symbol, equation number, and internal gap.
          const isInline=token.type==='inline'||token.type==='format'&&!wrapped[i];
          if (!isInline) {
            crop = cropInk(canvas);
            if (crop.canvas !== canvas) croppedCanvas = crop.canvas;
          }
          const image = crop.canvas;
          const headingRange = fragmentHeadingContentRange(token);
          const links = needsAnnotations
            ? fragmentLinkRegions(annotations, viewport, token.source, crop, pixelsPerEm, headingRange ? {sliceStart: headingRange.start, sliceEnd: headingRange.end} : undefined)
            : [];
          const cursorMap=createFragmentCursorMap(token.source,content,{preamble:activePreamble,scale:viewport.scale,cropLeft:crop.left,cropTop:crop.top,width:image.width,height:image.height,
            projectPoint:(x,y)=>viewport.convertToViewportPoint(x,y),measure:(item,value)=>{
              let family=content.styles[item.fontName]?.fontFamily||'serif';
              try{const font=page.commonObjs.get(item.fontName);if(font?.loadedName)family='"'+font.loadedName+'"';}catch{}
              measureCtx.font=Math.hypot(item.transform[2],item.transform[3])+'px '+family;return measureCtx.measureText(value).width;
            }});
          const depth=metrics[i]?.depth;
          return [token.renderKey??token.source, {url: image.toDataURL('image/png'),
            widthEm:image.width/pixelsPerEm,heightEm:image.height/pixelsPerEm,
            ...(isInline&&Number.isFinite(depth)?{baselineEm:(depth+2)/12}:{}),
            wrapped:wrapped[i],renderBaseKey:token.renderBaseKey,renderContext:contexts[i],links,cursorMap,
            // Drawing export retains the actual vector page produced by TeX. All
            // fragments in this batch share the bytes; coordinates match the
            // existing raster crop in PDF.js top-left scale-one points exactly.
            ...(retainVector?{vector:{pdfBytes:result.pdf,pageIndex:i,
              pageWidthPt:viewport.width/viewport.scale,pageHeightPt:viewport.height/viewport.scale,
              crop:{x:crop.left/viewport.scale,y:crop.top/viewport.scale,width:image.width/viewport.scale,height:image.height/viewport.scale}}}:{})}];
        } finally {
          page.cleanup();
          canvas.width = canvas.height = 0;
          if (croppedCanvas) croppedCanvas.width = croppedCanvas.height = 0;
        }
      };
      const PAGE_CONCURRENCY = 4;
      for (let start = 0; start < activeTokens.length; start += PAGE_CONCURRENCY) {
        if(this.disposed)throw new Error('This note pane was closed.');
        const batch = [];
        for (let i = start; i < Math.min(activeTokens.length, start + PAGE_CONCURRENCY); i++) {
          batch.push(processPage(i));
        }
        const entries = await Promise.all(batch);
        for (const [key, value] of entries) map.set(key, value);
      }
    } finally {
      measureCanvas.width = measureCanvas.height = 0;
      await pdf.destroy();
    }
    return map;
  }
  destroy() {
    this.disposed=true;
    this.cancelPages();
    this.engine.close();
    this.fragmentEngine?.close();
    this.fragmentEngine2?.close();
    for(const lease of this.compilerEngines.values())lease.close();
    this.compilerEngines.clear();
  }
  cancelPages() {
    for(const job of this.pageJobs) {
      job.cancelled=true;
      for(const task of job.renders)task.cancel();
      for(const layer of job.layers)layer.cancel();
      job.pdf?.destroy().catch(()=>{});
    }
    this.pageJobs.clear();
  }
  async pages(pdfBytes, width, isCurrent=()=>true, {navigation,onNavigate,onPage}={}) {
    this.cancelPages();
    const job={cancelled:false,pdf:null,renders:new Set(),layers:new Set()};this.pageJobs.add(job);
    const current=()=>!job.cancelled&&isCurrent();
    const fragment = document.createDocumentFragment(),regions=navigationRegions(navigation),words=[];
    try {
      const pdf=job.pdf=await this.openPDF(pdfBytes);
      if(!current())return null;
      for (let i = 1; i <= pdf.numPages; i++) {
        if (!current()) return null;
        const page = await pdf.getPage(i), natural = page.getViewport({scale: 1});
        const scale = Math.max(1,Number(width)||1) / natural.width;
        const cssViewport=page.getViewport({scale});
        // Pane zoom controls the CSS page and selectable text exactly. Bound
        // bitmap memory by reducing backing resolution for very large pages.
        const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(15900000/(cssViewport.width*cssViewport.height)));
        const viewport = page.getViewport({scale:scale*ratio});
        if (viewport.width * viewport.height > 16000000) throw new Error('The PDF page is too large to preview. Export it to a PDF reader.');
        const wrapper=document.createElement('div');wrapper.className='pdf-page';wrapper.dataset.page=String(i);
        wrapper.style.width=cssViewport.width+'px';wrapper.style.height=cssViewport.height+'px';
        wrapper.style.setProperty('--total-scale-factor',scale);wrapper.style.setProperty('--scale-factor',scale);
        wrapper.setAttribute('role','document');wrapper.setAttribute('aria-label','Typeset note, page '+i);
        const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        canvas.style.width = cssViewport.width+'px';canvas.style.height=cssViewport.height+'px';canvas.setAttribute('aria-hidden','true');
        const textContainer=document.createElement('div');textContainer.className='textLayer pdf-text-layer';
        textContainer.setAttribute('aria-label','Selectable PDF text. Double-click a word to edit its source.');
        wrapper.append(canvas,textContainer);
        const render=page.render({canvasContext: canvas.getContext('2d'), viewport});job.renders.add(render);
        const [content]=await Promise.all([page.getTextContent(),render.promise]);job.renders.delete(render);
        if(!current())return null;
        // TextLayer otherwise uses a generic fallback font and stretches whole
        // runs. Embedded PDF fonts make partial-word selection follow the ink.
        for(const [name,style] of Object.entries(content.styles)) {
          try {const font=page.commonObjs.get(name);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';} catch {}
        }
        await document.fonts.ready;
        const layer=new this.pdfjs.TextLayer({textContentSource:content,container:textContainer,viewport:cssViewport});job.layers.add(layer);
        await layer.render();job.layers.delete(layer);
        if(!current())return null;
        installPDFTextLayerSelectionGuard(textContainer);
        onPage?.({wrapper,textLayer:textContainer,textDivs:layer.textDivs,content,viewport:cssViewport,pageNumber:i});
        const measuring=document.createElement('canvas').getContext('2d');
        words.push(...pdfRunWords(content.items,i,(item,value)=>{measuring.font=Math.hypot(item.transform[2],item.transform[3])+'px '+(content.styles[item.fontName]?.fontFamily||'serif');return measuring.measureText(value).width;}));
        const items=content.items.filter(item=>typeof item.str==='string'),itemFor=new WeakMap();
        layer.textDivs.forEach((div,index)=>itemFor.set(div,items[index]));
        textContainer.addEventListener('dblclick',event=>{
          if(job.cancelled||!onNavigate)return;
          const rect=wrapper.getBoundingClientRect(),[x,y]=cssViewport.convertToPdfPoint(event.clientX-rect.left,event.clientY-rect.top);
          const selection=window.getSelection(),text=selection&&textContainer.contains(selection.anchorNode)?selection.toString():'';
          const item=itemFor.get(event.target.closest?.('span'));
          if(!item||!item.str.trim())return;
          const fontHeight=item?Math.hypot(item.transform[2],item.transform[3]):12;
          const range=locatePDFSource(regions,{page:i,x,y,text,fontHeight});
          event.preventDefault();onNavigate(range);
        });
        fragment.append(wrapper);page.cleanup();
      }
      bindNavigationWords(regions,words);
      return fragment;
    } catch(error) {
      if(!current()||error?.name==='RenderingCancelledException'||error?.name==='AbortException')return null;
      job.cancelled=true;throw error;
    } finally {
      if(!current()){job.cancelled=true;this.pageJobs.delete(job);await job.pdf?.destroy().catch(()=>{});}
    }
  }
}

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;
export function cropInkBounds(pixels, w, h) {
  const u32 = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength >>> 2);
  let y0 = h;
  topLoop: for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = u32[row + x];
      if ((LITTLE_ENDIAN ? (v >>> 24) : (v & 0xff)) > 6) { y0 = y; break topLoop; }
    }
  }
  if (y0 === h) return null;
  let y1 = y0;
  bottomLoop: for (let y = h - 1; y >= y0; y--) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = u32[row + x];
      if ((LITTLE_ENDIAN ? (v >>> 24) : (v & 0xff)) > 6) { y1 = y; break bottomLoop; }
    }
  }
  let x0 = w;
  leftLoop: for (let x = 0; x < w; x++) {
    for (let y = y0; y <= y1; y++) {
      const v = u32[y * w + x];
      if ((LITTLE_ENDIAN ? (v >>> 24) : (v & 0xff)) > 6) { x0 = x; break leftLoop; }
    }
  }
  let x1 = x0;
  rightLoop: for (let x = w - 1; x >= x0; x--) {
    for (let y = y0; y <= y1; y++) {
      const v = u32[y * w + x];
      if ((LITTLE_ENDIAN ? (v >>> 24) : (v & 0xff)) > 6) { x1 = x; break rightLoop; }
    }
  }
  return {x0, y0, x1, y1};
}

function cropInk(canvas) {
  const ctx = canvas.getContext('2d'), {width: w, height: h} = canvas;
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const bounds = cropInkBounds(pixels, w, h);
  if (!bounds) return {canvas, left: 0, top: 0};
  const x0 = Math.max(0, bounds.x0 - 5), y0 = Math.max(0, bounds.y0 - 5);
  const x1 = Math.min(w - 1, bounds.x1 + 5), y1 = Math.min(h - 1, bounds.y1 + 5);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return {canvas: out, left: x0, top: y0};
}

/** Leave the user's source untouched while removing automatic Live numbering.
 * Explicit \tag commands survive. Comments, verbatim text, and control-symbol
 * escapes are scanned rather than changed with a broad regular expression.
 */
export function unnumberedFragment(value) {
  const source = String(value);
  const numbered = new Set(['equation', 'align', 'gather', 'multline', 'flalign', 'alignat', 'eqnarray']);
  const opaque = new Set(['verbatim', 'verbatim*', 'Verbatim', 'Verbatim*', 'lstlisting', 'minted', 'comment']);
  let result = '', cursor = 0, index = 0;
  const skipTrivia = start => {
    let at = start;
    while (at < source.length) {
      if (/\s/.test(source[at])) { at++; continue; }
      if (source[at] === '%') { const end = source.indexOf('\n', at); at = end < 0 ? source.length : end + 1; continue; }
      break;
    }
    return at;
  };
  while (index < source.length) {
    if (source[index] === '%') { const end = source.indexOf('\n', index); index = end < 0 ? source.length : end + 1; continue; }
    if (source[index] !== '\\') { index++; continue; }
    index++;
    if (!/[A-Za-z@]/.test(source[index] || '')) { index++; continue; }
    const nameStart = index;
    while (/[A-Za-z@]/.test(source[index] || '')) index++;
    const command = source.slice(nameStart, index);
    if (command === 'verb') {
      if (source[index] === '*') index++;
      const delimiter = source[index++];
      if (!delimiter) break;
      const end = source.indexOf(delimiter, index);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (command !== 'begin' && command !== 'end') continue;
    const opening = skipTrivia(index);
    if (source[opening] !== '{') continue;
    const closing = source.indexOf('}', opening + 1);
    if (closing < 0) break;
    const name = source.slice(opening + 1, closing);
    if (command === 'begin' && opaque.has(name)) {
      const ending = source.indexOf('\\end{' + name + '}', closing + 1);
      index = ending < 0 ? source.length : ending + name.length + 6;
      continue;
    }
    if (numbered.has(name)) {
      result += source.slice(cursor, closing) + '*';
      cursor = closing;
    }
    index = closing + 1;
  }
  return result + source.slice(cursor);
}

/** Per-fragment overfull widths from the actual TeX log, in TeX points. */
export function fragmentOverflow(log, count) {
  const widths = Array(count).fill(0);
  let current = -1, vertical = false, unassigned = false;
  for (const line of String(log).split('\n')) {
    const marker = line.match(/^AXIOM-FRAGMENT-(\d+)\s*$/);
    if (marker) current = Number(marker[1]);
    const match = line.match(/Overfull \\hbox \(([\d.]+)pt too wide\)/);
    if (match) {
      if (current >= 0 && current < count) widths[current] = Math.max(widths[current], Number(match[1]));
      else unassigned = true;
    }
    if (/Overfull \\vbox/.test(line)) vertical = true;
  }
  return {widths, vertical, unassigned};
}

/** The TeX box metrics keep inline previews on the text baseline and allow a
 * long text-formatting command to be re-typeset as a wrapped paragraph. */
export function fragmentMetrics(log,count) {
  const result=Array(count).fill(null);
  for(const match of String(log).matchAll(/AXIOM-SIZE-(\d+):\s*([\d.+-]+)pt:\s*([\d.+-]+)pt:\s*([\d.+-]+)pt/g)) {
    const index=Number(match[1]);
    if(index<count)result[index]={width:Number(match[2]),height:Number(match[3]),depth:Number(match[4])};
  }
  return result;
}

const FRAGMENT_NEEDS_XCOLOR = /\\(?:color|textcolor|colorbox|fcolorbox|pagecolor|definecolor|colorlet|rowcolor|cellcolor|columncolor|PassOptionsToPackage)\b|xcolor|tikz|pgf|tcolorbox/i;
const FRAGMENT_NEEDS_GRAPHICX = /\\(?:includegraphics|resizebox|scalebox|rotatebox|reflectbox|graphicspath|DeclareGraphics|adjustbox|PassOptionsToPackage)\b|graphicx|tikz|pgf|pdfpages|wrapfig|subfig|subcaption/i;
const FRAGMENT_NEEDS_AMS = /\\begin\s*\{|\\(?:text|mbox|mathbb|mathfrak|mathscr|mathsf|mathtt|boldsymbol|operatorname|DeclareMathOperator|eqref|tag|notag|nonumber|substack|overset|underset|boxed|tfrac|dfrac|cfrac|binom|tbinom|dbinom|implies|impliedby|iff|mod|bmod|pmod|pod|dots|cdots|ldots|vdots|ddots|dotsb|dotsc|dotsi|dotsm|dotso|xrightarrow|xleftarrow|intertext|raisetag|shoveleft|shoveright|displaybreak|allowdisplaybreaks|sideset|limits|nolimits|idotsint|iint|iiint|iiiint|hdotsfor|genfrac|overleftarrow|overrightarrow|overleftrightarrow|underleftarrow|underrightarrow|underleftrightarrow|lvert|rvert|lVert|rVert|colon|big|Big|bigg|Bigg|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|bigm|Bigm|biggm|Biggm|var[A-Z]|leqslant|geqslant|lesssim|gtrsim|subsetneq|supsetneq|therefore|because|triangleq|square|blacksquare|lozenge|complement|varnothing|measuredangle|sphericalangle|pitchfork|blacktriangle|triangledown|checkmark|maltese|circledS|hbar|hslash|eth|beth|gimel|daleth|digamma|varkappa|backepsilon|smallsetminus|Bbbk|nexists|nless|ngtr|nleq|ngeq|ncong|nsim|nmid|nparallel|nsubseteq|nsupseteq|nrightarrow|nleftarrow|nRightarrow|nLeftarrow|nleftrightarrow|nLeftrightarrow|twoheadrightarrow|twoheadleftarrow|hookrightarrow|hookleftarrow|looparrowright|looparrowleft|curvearrowright|curvearrowleft|upharpoonright|upharpoonleft|downharpoonright|downharpoonleft|rightleftharpoons|leftrightharpoons|Rrightarrow|Lleftarrow|rightsquigarrow|leftrightsquigarrow|multimap|boxplus|boxminus|boxtimes|boxdot|divideontimes|ltimes|rtimes|leftthreetimes|rightthreetimes|curlywedge|curlyvee|circleddash|circledast|circledcirc|centerdot|intercal|barwedge|doublebarwedge|veebar|dotplus|Cap|Cup|Subset|Supset|sqsubset|sqsupset|preccurlyeq|succcurlyeq|curlyeqprec|curlyeqsucc|precsim|succsim|precapprox|succapprox|approxeq|thicksim|thickapprox|backsim|backsimeq|bumpeq|Bumpeq|doteqdot|fallingdotseq|risingdotseq|eqcirc|circeq|triangleq|vDash|Vdash|Vvdash|nvdash|nvDash|nVdash|nVDash|shortmid|shortparallel|between|pitchfork|propto|varpropto|blacklozenge|blacktriangledown|blacktriangleleft|blacktriangleright|bigstar|sphericalangle|measuredangle|diagup|diagdown|Finv|Game|mho|ulcorner|urcorner|llcorner|lrcorner)\b/;
const FRAGMENT_NEEDS_AMSTHM = /\\(?:newtheorem|theoremstyle|qed|qedhere|proof)\b|\\begin\s*\{(?:proof|theorem|lemma|proposition|corollary|definition|remark|example|claim|conjecture|assumption|axiom|notation|exercise|problem|solution)\b/;
const FRAGMENT_NEEDS_MATHTOOLS = /\\(?:coloneqq|eqqcolon|Coloneqq|Eqqcolon|coloneq|eqcolon|dblcolon|vcentcolon|DeclarePairedDelimiter|mathtoolsset|shortintertext|mathclap|mathllap|mathrlap|clap|llap|rlap|xleftrightarrow|xLeftarrow|xRightarrow|xLeftrightarrow|xhookleftarrow|xhookrightarrow|xmapsto|xrightharpoondown|xrightharpoonup|xleftharpoondown|xleftharpoonup|xrightleftharpoons|xleftrightharpoons|underbracket|overbracket|lparen|rparen|prescript|splitfrac|splitdfrac|adjustlimits|Aboxed|ArrowBetweenLines|shoveleft|shoveright|MoveEqLeft|cramped|crampedclap|crampedllap|crampedrlap|smashoperator|newtagform|renewtagform|usetagform|showonlyrefs)\b|\\begin\s*\{(?:dcases|rcases|drcases|multlined|lgathered|rgathered|cases\*|matrix\*|pmatrix\*|bmatrix\*|Bmatrix\*|vmatrix\*|Vmatrix\*|smallmatrix\*|psmallmatrix|bsmallmatrix|Bsmallmatrix|vsmallmatrix|Vsmallmatrix)\b/;
const FRAGMENT_NEEDS_BM = /\\(?:bm|hm)\b/;
const FRAGMENT_NEEDS_CANCEL = /\\(?:cancel|bcancel|xcancel|cancelto)\b/;
const FRAGMENT_NEEDS_BRAKET = /\\(?:bra|ket|braket|set|Bra|Ket|Braket|Set)\b/;
const FRAGMENT_NEEDS_SLASHED = /\\(?:slashed|declareslashed)\b/;
const FRAGMENT_NEEDS_ESINT = /\\(?:iint|iiint|iiiint|idotsint|oint|oiint|varoiint|sqint|sqiint|fint|landupint|landdownint|ointctrclockwise|ointclockwise|varointclockwise|varointctrclockwise)\b/;
const FRAGMENT_NEEDS_TENSOR = /\\(?:tensor|indices|nuclide)\b/;
const FRAGMENT_NEEDS_STMARYRD = /\\(?:llbracket|rrbracket|mapsfrom|longmapsfrom|shortrightarrow|shortleftarrow|bigsqcap|lightning|Yleft|Yright|varoast|varotimes|obar|obslash|olessthan|ogreaterthan|interleave|talloblong|fatsemi|sslash|bbslash|moo|merge|owedge|ovee|boxempty|boxdot|boxslash|boxbslash|boxast|boxbar|boxbox|textlbrackdbl|textrbrackdbl)\b/;
const FRAGMENT_NEEDS_SHIMS = /\\(?:degree|textlbrackdbl|textrbrackdbl|ce|pu)\b/;
const FRAGMENT_HAS_EXTERNAL_PKGS = /\\(?:usepackage|RequirePackage|input|include)\b/;

export function fragmentDocument(tokens, extraPreamble = '', widths = [], {ink='#000000',contexts=[],wrapped=[],forceFullPackages=false}={}) {
  const tokenText = tokens.map(t => t.source || '').join('\n');
  const theoremContext = extraPreamble + '\n' + tokenText;
  const theoremCounter = defaultTheoremCounter(theoremContext);
  const pkgOpts = packageOptionPreamble(extraPreamble);
  const resolvedInks = tokens.map(t => (/^#[0-9a-f]{6}$/i.test(t.renderInk) ? t.renderInk : (/^#[0-9a-f]{6}$/i.test(ink) ? ink : '#000000')).toLowerCase());
  const needsNonBlackInk = resolvedInks.some(c => c !== '#000000');
  const full = Boolean(forceFullPackages || FRAGMENT_HAS_EXTERNAL_PKGS.test(extraPreamble));
  const needAmsthm = full || Boolean(theoremCounter) || FRAGMENT_NEEDS_AMSTHM.test(theoremContext);
  const theorems = needAmsthm ? defaultTheorems(theoremContext, false) : '';
  const useXcolor = full || needsNonBlackInk || FRAGMENT_NEEDS_XCOLOR.test(theoremContext) || pkgOpts.includes('xcolor');
  const useGraphicx = full || FRAGMENT_NEEDS_GRAPHICX.test(theoremContext) || pkgOpts.includes('graphicx');
  const basePkgs = ['lmodern'];
  if (useXcolor) basePkgs.push('xcolor');
  if (useGraphicx) basePkgs.push('graphicx');
  let mathPackages;
  if (full) {
    mathPackages = DEFAULT_MATH_PACKAGES;
  } else {
    const pkgs = [];
    const needMathtools = FRAGMENT_NEEDS_MATHTOOLS.test(theoremContext);
    const needAms = needMathtools || needAmsthm || extraPreamble.trim().length > 0 || FRAGMENT_NEEDS_AMS.test(theoremContext);
    if (needAms) pkgs.push('amsmath', 'amssymb');
    if (needAmsthm) pkgs.push('amsthm');
    if (needMathtools) pkgs.push('mathtools');
    if (FRAGMENT_NEEDS_BM.test(theoremContext)) pkgs.push('bm');
    if (FRAGMENT_NEEDS_CANCEL.test(theoremContext)) pkgs.push('cancel');
    if (FRAGMENT_NEEDS_BRAKET.test(theoremContext)) pkgs.push('braket');
    if (FRAGMENT_NEEDS_SLASHED.test(theoremContext)) pkgs.push('slashed');
    if (FRAGMENT_NEEDS_ESINT.test(theoremContext)) pkgs.push('esint');
    if (FRAGMENT_NEEDS_TENSOR.test(theoremContext)) pkgs.push('tensor');
    if (FRAGMENT_NEEDS_STMARYRD.test(theoremContext)) pkgs.push('stmaryrd');
    mathPackages = (pkgs.length ? '\\usepackage{' + pkgs.join(',') + '}' : '')
      + (FRAGMENT_NEEDS_SHIMS.test(theoremContext) ? '\\AtBeginDocument{\\providecommand{\\degree}{\\ensuremath{^{\\circ}}}\\providecommand{\\textlbrackdbl}{\\llbracket}\\providecommand{\\textrbrackdbl}{\\rrbracket}\\providecommand{\\ce}[1]{\\mathrm{#1}}\\providecommand{\\pu}[1]{\\mathrm{#1}}}' : '');
  }
  const preamble = '\\documentclass[12pt]{article}\n' + pkgOpts + String.raw`
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{` + basePkgs.join(',') + String.raw`}
\pagestyle{empty}
\setlength{\parindent}{0pt}
\newbox\AxiomBox
`;
  let source = preamble + (mathPackages ? '\n' + mathPackages : '') + (theoremCounter ? '\n' + theoremCounter : '') + (extraPreamble ? '\n' + extraPreamble : '') + (theorems ? '\n' + theorems : '') + String.raw`
% Live previews box each fragment. Keep figures and captions in that box instead
% of asking TeX to float them to another page. Full PDFs retain normal floats.
\makeatletter
% Imported report/book headings can also be read in the article-based Live
% preview. A real document still uses its own class and numbering on export.
\@ifundefined{chapter}{\newcommand{\chapter}{\section}}{}
\renewenvironment{figure}[1][]{\par\def\@captype{figure}\centering}{\par}
\renewenvironment{figure*}[1][]{\par\def\@captype{figure}\centering}{\par}
\renewenvironment{table}[1][]{\par\def\@captype{table}}{\par}
\renewenvironment{table*}[1][]{\par\def\@captype{table}}{\par}
\renewcommand{\fnum@figure}{\figurename}
\renewcommand{\fnum@table}{\tablename}
\makeatother
\setlength{\textheight}{480pt}
\begin{document}
\pdfhorigin=0pt\pdfvorigin=0pt
`;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const fragmentInk = resolvedInks[i];
    const color = useXcolor ? '\\color[HTML]{' + fragmentInk.slice(1) + '}' : '';
    // Headings in Live show their content and hierarchy. Numbering remains the
    // full document's responsibility, like the unnumbered Live math preview.
    const headingRange=fragmentHeadingContentRange(token);
    const declarations=({normal:'\\mdseries\\upshape ',bold:'\\bfseries\\upshape ',italic:'\\mdseries\\itshape ','bold-italic':'\\bfseries\\itshape '})[token.renderStyle]||'';
    let texBody;
    if(headingRange) {
      const content=token.source.slice(headingRange.start,headingRange.end);
      texBody='\\'+token.command+'*{'+renderFragmentWikiLinks(content)+'}';
    } else {
      let literal=token.source;
      // Apply the chosen body style after a theorem/proof opens, where its native
      // environment style would otherwise replace the explicit local override.
      if(declarations)literal=literal.replace(/^(\\begin\s*\{[^{}]+\}(?:\[[^\]]*\])?)/,'$1'+declarations);
      texBody=renderFragmentWikiLinks(literal);
    }
    const tex = declarations+unnumberedFragment(texBody);
    const context=liveRenderContext(contexts[i]||token.renderContext);
    // Reserve the bitmap's 2pt ink safety margin on both sides. Otherwise a
    // perfectly wrapped paragraph gains a small unnecessary horizontal scroll.
    const width = Math.min(12000, Math.max(36, Number(widths[i]) || context.widthEm*12-4.25));
    const leading=(context.lineHeight*12/14.5).toFixed(6);
    source += '\n\\typeout{AXIOM-FRAGMENT-' + i + '}\n';
    if (token.type === 'inline'||token.type==='format'&&!wrapped[i]) {
      source += '\n\\setbox\\AxiomBox=\\hbox{'+color+'\\strut ' + tex + '}\n';
    } else {
      source += '\n\\setbox\\AxiomBox=\\vbox{'+color+'\\hsize=' + width + 'pt\\linewidth=' + width + 'pt\\textwidth=' + width + 'pt'+
        '\\linespread{'+leading+'}\\selectfont\\raggedright\\emergencystretch=2em\\parskip=.6\\baselineskip\\noindent\n' + tex + '\n\\par}\n';
    }
    source+='\\typeout{AXIOM-SIZE-'+i+':\\the\\wd\\AxiomBox:\\the\\ht\\AxiomBox:\\the\\dp\\AxiomBox}\n';
    source += String.raw`\pdfpagewidth=\dimexpr\wd\AxiomBox+4pt\relax
\pdfpageheight=\dimexpr\ht\AxiomBox+\dp\AxiomBox+4pt\relax
\shipout\vbox{\offinterlineskip\kern2pt\hbox{\kern2pt\box\AxiomBox\kern2pt}\kern2pt}
`;
  }
  return source + '\n\\end{document}\n';
}
