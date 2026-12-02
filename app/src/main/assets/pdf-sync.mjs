/** Temporary source/PDF navigation. The rectangles live only in the preview;
 * this module never writes annotations or changes the exported PDF bytes. */
import {navigationRegions,parseNavigationPageAnchors,pdfRunWords,bindNavigationWords,locatePDFSource} from './pdf-navigation.mjs';

const message='This selection has no printable PDF position. Select visible text or a complete rendered expression; layout commands and hidden declarations do not produce selectable text.';
const finite=value=>Number.isFinite(value);
const validRange=range=>range&&Number.isInteger(range.start)&&Number.isInteger(range.end)&&range.start>=0&&range.end>=range.start;
const overlaps=(entry,range)=>range.start===range.end?entry.start<=range.start&&entry.end>range.start:entry.start<range.end&&entry.end>range.start;

/** Only physical positions from the same compilation are eligible. There is no
 * search for a similar string elsewhere in the document. */
export function matchingSourceRegions(regions,range,frameId=range?.frameId){
  if(!validRange(range))return [];
  return regions.filter(region=>(region.entry.frameId||null)===(frameId||null)&&overlaps(region.entry,range));
}

/** A PDF selection can cover several source words, but not two frame bodies.
 * Generated material must not be silently skipped by the selection adapter. */
export function combineSourceHits(hits,navigation){
  if(!hits.length||hits.some(hit=>!hit))return null;
  const frameId=hits[0].frameId||null;
  if(hits.some(hit=>(hit.frameId||null)!==frameId))return null;
  const source=frameId?navigation?.frames?.[frameId]?.source:navigation?.source;
  if(typeof source!=='string')return null;
  const start=Math.min(...hits.map(hit=>hit.start)),end=Math.max(...hits.map(hit=>hit.end));
  if(start<0||end>source.length||end<=start)return null;
  return {start,end,...(frameId?{frameId}:{}),source,exact:hits.every(hit=>hit.exact),kind:hits.every(hit=>hit.kind===hits[0].kind)?hits[0].kind:'selection'};
}

function selectedOffsets(range,div,doc){
  if(!range.intersectsNode(div))return null;
  const walker=doc.createTreeWalker(div,4);let node,offset=0,start=Infinity,end=-1;
  while((node=walker.nextNode())){
    const length=node.textContent.length;
    if(range.intersectsNode(node)&&!(range.comparePoint(node,0)===1||range.comparePoint(node,length)===-1)){
      const from=range.startContainer===node?range.startOffset:0,to=range.endContainer===node?range.endOffset:length;
      if(from<to){start=Math.min(start,offset+from);end=Math.max(end,offset+to);}
    }
    offset+=length;
  }
  return start<end?{start,end}:null;
}

function rectangleForWord(word){
  return {page:word.page,left:word.left,right:word.right,bottom:word.y-word.fontHeight*.25,top:word.y+word.fontHeight*.95};
}

/** Resolve anchored equations/commands against actual horizontal PDF runs.
 * End-only prose requires a verified word binding; it is never estimated from
 * its character count. Non-horizontal and unbound output remains unavailable. */
function regionRectangles(region,wordPages){
  if(region.boxes?.length)return region.boxes.map(rectangleForWord);
  if(region.endOnly)return [];
  const {start,end}=region,sameLine=start.page===end.page&&Math.abs(start.y-end.y)<1.5,rectangles=[];
  for(let page=start.page;page<=end.page;page++){
    for(const word of wordPages.get(page)||[]){
      let inside;
      if(sameLine){
        const left=Math.min(start.x,end.x),right=Math.max(start.x,end.x);
        inside=right-left>.2&&word.right>left-.5&&word.left<right+.5&&Math.abs(word.y-start.y)<Math.max(2,word.fontHeight*.8);
      }else{
        inside=(page!==start.page||word.y<=start.y+word.fontHeight*.8)&&(page!==end.page||word.y>=end.y-word.fontHeight*.25);
        if(inside&&region.entry.kind!=='math'&&region.entry.kind!=='command'){
          if(page===start.page&&Math.abs(word.y-start.y)<1.5&&word.right<start.x)inside=false;
          if(page===end.page&&Math.abs(word.y-end.y)<1.5&&word.left>end.x)inside=false;
        }
      }
      if(inside)rectangles.push(rectangleForWord(word));
    }
  }
  return rectangles;
}

function viewportPdfTop(viewport){
  if(!viewport)return null;
  if(Array.isArray(viewport.viewBox)&&viewport.viewBox.length>=4&&finite(viewport.viewBox[3]))return viewport.viewBox[3];
  const scale=Number(viewport.scale);
  if(finite(viewport.height)&&viewport.height>0)return viewport.height/(finite(scale)&&scale>0?scale:1);
  return null;
}

export function createPDFSync({container,getSource,getNoteId,onUnavailable=()=>{},onPageRequest,getCurrentPage}={}){
  if(!container||typeof getSource!=='function')throw TypeError('PDF sync needs a preview container and its current source.');
  const doc=container.ownerDocument||document,abort=new AbortController(),pages=new Map(),wordPages=new Map();
  if(!doc.querySelector('link[data-pdf-sync],link[href$="pdf-sync.css"]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./pdf-sync.css',import.meta.url).href;link.dataset.pdfSync='true';doc.head.append(link);}
  let navigation=null,navigationError='',navigationNoteId=null,regions=[],pageAnchors=new Map(),savedSelection=null,destroyed=false,timer=null,request=0,bindingsDirty=true,measureContext=null;
  const sharedMeasureContext=()=>measureContext||(measureContext=doc.createElement('canvas').getContext('2d'));
  const current=()=>!destroyed&&navigation&&navigation.source===String(getSource()??'')&&(!getNoteId||navigationNoteId==null||String(getNoteId())===String(navigationNoteId));
  function applyPageAnchor(pageNumber,viewport){
    if(!pageAnchors.size)return;
    const num=Number(pageNumber);
    const anchor=pageAnchors.get(num);
    if(!anchor||!finite(anchor.y))return;
    const topY=viewportPdfTop(viewport);
    if(!finite(topY))return;
    const dy=topY-anchor.y;
    if(!finite(dy))return;
    let changed=false;
    for(const region of regions){
      if(region.start?.page===num&&finite(region.start.rawY)){
        const nextY=region.start.rawY+dy;
        if(Math.abs(region.start.y-nextY)>1e-6){region.start.y=nextY;changed=true;}
      }
      if(region.end?.page===num&&finite(region.end.rawY)){
        const nextY=region.end.rawY+dy;
        if(Math.abs(region.end.y-nextY)>1e-6){region.end.y=nextY;changed=true;}
      }
    }
    if(changed){
      for(const region of regions)if(region.boxes?.some(box=>box.page===num))delete region.boxes;
      bindingsDirty=true;
    }
  }
  function positionMessage(){
    if(!navigation&&navigationError==='Source positions are being verified.')return 'The PDF is ready. Source positions are being verified; navigation will be available when verification finishes.';
    return !navigation&&navigationError?'The PDF compiled, but its source positions could not be verified. A custom command or unsupported layout can prevent navigation; your PDF and source are preserved.':message;
  }
  function unavailable(text=positionMessage()){onUnavailable(text);return null;}
  function clearHighlight(){clearTimeout(timer);timer=null;for(const view of pages.values())view.overlay.replaceChildren();}
  function clearPages(){clearHighlight();for(const view of pages.values())view.overlay.remove();pages.clear();savedSelection=null;}
  function setNavigation(value,error='',noteId=null,{preservePages=false}={}){
    navigationError=String(error||'');navigationNoteId=noteId??(typeof getNoteId==='function'?getNoteId():null);request++;
    if(preservePages)clearHighlight();else clearPages();
    wordPages.clear();navigation=value||null;
    pageAnchors=parseNavigationPageAnchors(navigation?.positions);
    regions=navigationRegions(navigation);
    if(pageAnchors.size){
      for(const region of regions){
        if(region.start&&!finite(region.start.rawY))region.start.rawY=region.start.y;
        if(region.end&&!finite(region.end.rawY))region.end.rawY=region.end.y;
      }
      if(preservePages)for(const [number,view] of pages)applyPageAnchor(number,view.viewport);
    }
    savedSelection=null;bindingsDirty=true;
  }
  function ensurePageWords(number){
    const existing=wordPages.get(number);
    if(existing)return existing;
    const view=pages.get(number);if(!view||!view.rawItems?.length)return [];
    const words=pdfRunWords(view.rawItems,number,view.measure);
    wordPages.set(number,words);return words;
  }
  function finalize(){
    if(!bindingsDirty)return;
    if(!regions.length){bindingsDirty=false;return;}
    bindingsDirty=false;
    const numbers=[...pages.keys()].sort((a,b)=>a-b);
    const words=numbers.flatMap(number=>ensurePageWords(number));
    bindNavigationWords(regions,words);
  }
  function unregisterPage(number){
    number=Number(number);pages.get(number)?.overlay.remove();pages.delete(number);wordPages.delete(number);bindingsDirty=true;
    for(const region of regions)if(region.boxes?.some(box=>box.page===number))delete region.boxes;
  }
  function updatePageViewport(pageNumber,viewport){
    if(destroyed||!viewport)return;
    const num=Number(pageNumber);
    const view=pages.get(num);if(!view)return;
    view.viewport=viewport;
    view.overlay.setAttribute('viewBox',`0 0 ${viewport.width} ${viewport.height}`);
    applyPageAnchor(num,viewport);
  }
  function registerPage({wrapper,textLayer,textDivs,content,viewport,pageNumber},{defer=true}={}){
    if(destroyed||!wrapper||!viewport)return;
    const number=Number(pageNumber);pages.get(number)?.overlay.remove();wordPages.delete(number);
    const overlay=doc.createElementNS('http://www.w3.org/2000/svg','svg');overlay.classList.add('pdf-sync-overlay');overlay.setAttribute('viewBox',`0 0 ${viewport.width} ${viewport.height}`);overlay.setAttribute('aria-hidden','true');wrapper.append(overlay);
    const rawItems=Array.isArray(content?.items)?content.items:[];
    const measure=(item,value)=>{const context=sharedMeasureContext();context.font=Math.hypot(item.transform[2],item.transform[3])+'px '+(content?.styles?.[item.fontName]?.fontFamily||'serif');return context.measureText(value).width;};
    pages.set(number,{wrapper,textLayer,textDivs:textDivs||(content?[...(textLayer?.querySelectorAll('span')||[])]:[]),items:rawItems.filter(item=>typeof item.str==='string'),rawItems,viewport,overlay,measure});
    applyPageAnchor(number,viewport);
    bindingsDirty=true;if(!defer&&regions.length)finalize();
  }
  function sourceRangeForSelection(range){
    finalize();
    if(!range||range.collapsed||!container.contains(range.startContainer)||!container.contains(range.endContainer))return null;
    const eligible=regions.filter(region=>!region.endOnly||region.boxes?.length),hits=[];
    const cutsByItem=new Map();
    for(const region of eligible)for(const box of region.boxes||[]){
      if(!Number.isInteger(box.itemIndex)||!Number.isInteger(box.rawStart)||!Number.isInteger(box.rawEnd))continue;
      const key=box.page+':'+box.itemIndex,cuts=cutsByItem.get(key)||new Set();cuts.add(box.rawStart);cuts.add(box.rawEnd);cutsByItem.set(key,cuts);
    }
    for(const [number,view] of pages){
      for(let i=0;i<view.textDivs.length;i++){
        const div=view.textDivs[i],item=view.items[i];if(!item?.str?.trim())continue;
        const selected=selectedOffsets(range,div,doc);if(!selected)continue;
        // This adapter deliberately declines rotated/vertical text rather than
        // mapping it to another horizontal occurrence.
        if(Math.abs(item.transform[1])>.01||Math.abs(item.transform[2])>.01||item.transform[0]<=0){hits.push(null);continue;}
        const total=view.measure(item,item.str),fontHeight=Math.hypot(item.transform[2],item.transform[3]);
        if(!(total>0)){hits.push(null);continue;}
        for(const token of item.str.matchAll(/\S+/gu)){
          const first=Math.max(token.index,selected.start),last=Math.min(token.index+token[0].length,selected.end);if(first>=last)continue;
          // PDF.js may merge neighboring source atoms into one word. Split at
          // their verified physical text boundaries, then require every piece
          // of the user's selection to resolve. A generated suffix/prefix is
          // never silently discarded in favor of an editable neighboring word.
          const cuts=[first,...[...(cutsByItem.get(number+':'+i)||[])].filter(at=>at>first&&at<last),last].sort((a,b)=>a-b);
          for(let part=0;part<cuts.length-1;part++){
            const from=cuts[part],to=cuts[part+1],left=view.measure(item,item.str.slice(0,from)),right=view.measure(item,item.str.slice(0,to));
            hits.push(locatePDFSource(eligible,{page:number,x:item.transform[4]+item.width*(left+right)/(2*total),y:item.transform[5]+fontHeight*.35,text:item.str.slice(from,to),fontHeight}));
          }
        }
      }
    }
    return combineSourceHits(hits,navigation);
  }
  function readSelection(event){
    if(destroyed||!pages.size||!navigation){if(!navigation)savedSelection=null;return null;}
    const target=event?.target;
    if(target?.nodeName==='TEXTAREA'||target?.nodeName==='INPUT')return savedSelection;
    const activeEl=doc.activeElement;
    if(activeEl&&!container.contains(activeEl)&&(activeEl.nodeName==='TEXTAREA'||activeEl.nodeName==='INPUT'||activeEl.isContentEditable))return savedSelection;
    if(!current()){savedSelection=null;return null;}
    const selection=doc.getSelection();
    if(!selection?.rangeCount)return savedSelection;
    const range=selection.getRangeAt(0);
    if(!container.contains(range.startContainer)||!container.contains(range.endContainer))return savedSelection;
    savedSelection=sourceRangeForSelection(range);return savedSelection;
  }
  function captureSelection(){
    if(!current())return unavailable(navigation?'The document has changed. Compile it before locating corresponding text.':positionMessage());
    return readSelection()||unavailable('Select text in the PDF preview before using the arrow. Generated titles, page numbers, and unsupported commands have no editable source position.');
  }
  /** A native double-click is not a reliable promise that Selection already
   * contains exactly one PDF text run. Ligatures, punctuation, styled spans and
   * browser event ordering can split or delay that selection. Resolve a real
   * selected range first, and otherwise use the actual word under the pointer.
   * Both paths use this preview's verified physical map, never a phrase search.
   * A generated/unmapped part of a selection remains unavailable as a whole. */
  function resolveDoubleClick(event,{textLayer,pageNumber}={}){
    finalize();
    const view=pages.get(Number(pageNumber))||[...pages.values()].find(page=>page.textLayer===textLayer||page.textLayer?.contains(event.target));
    if(!view||!container.contains(view.wrapper)||textLayer&&view.textLayer!==textLayer)return null;
    const bounds=view.wrapper.getBoundingClientRect();
    if(!(bounds.width>0&&bounds.height>0)||![event.clientX,event.clientY].every(finite))return null;
    const [x,y]=view.viewport.convertToPdfPoint((event.clientX-bounds.left)*view.viewport.width/bounds.width,(event.clientY-bounds.top)*view.viewport.height/bounds.height);
    const number=Number(pageNumber)||[...pages].find(([,page])=>page===view)?.[0];
    const underPointer=ensurePageWords(number).filter(word=>x>=word.left-.6&&x<=word.right+.6&&y>=word.y-word.fontHeight*.3&&y<=word.y+word.fontHeight*1.05)
      .sort((a,b)=>Math.abs(y-(a.y+a.fontHeight*.35))/a.fontHeight-Math.abs(y-(b.y+b.fontHeight*.35))/b.fontHeight);
    if(!underPointer.length)return null; // Blank page/line spacing is not an edit action.
    event.preventDefault?.();
    if(!current())return unavailable(navigation?'The document has changed. Wait for its updated PDF, then double-click again.':positionMessage());
    const eligible=regions.filter(region=>!region.endOnly||region.boxes?.length),word=underPointer[0];
    const pointer=locatePDFSource(eligible,{page:number,x,y:word.y+word.fontHeight*.35,text:word.text,fontHeight:word.fontHeight,allowMeasuredSubstring:true});
    const selection=doc.getSelection(),range=selection?.rangeCount?selection.getRangeAt(0):null;
    // Only adopt a selection that actually covers the clicked ink. A previous
    // selection elsewhere in the page must not redirect this new click.
    const onSelection=range&&!range.collapsed&&container.contains(range.startContainer)&&container.contains(range.endContainer)&&
      [...range.getClientRects()].some(rect=>event.clientX>=rect.left-.6&&event.clientX<=rect.right+.6&&event.clientY>=rect.top-1&&event.clientY<=rect.bottom+1);
    if(onSelection){
      const found=sourceRangeForSelection(range);
      if(!found)return unavailable('This selection includes generated or unsupported output with no reliable source position. Select an editable word or equation instead.');
      if(pointer&&((found.frameId||null)!==(pointer.frameId||null)||pointer.start<found.start||pointer.end>found.end))return unavailable('The PDF text selection is still changing. Double-click the word again.');
      savedSelection=found;return found;
    }
    const found=pointer?combineSourceHits([pointer],navigation):null;
    if(!found)return unavailable('This output has no reliable source position. Generated headings and page numbers are edited in the document settings.');
    savedSelection=found;return found;
  }
  function sourceLineSpan(source,lineNumber){
    const text=String(source??'');
    if(!Number.isInteger(lineNumber)||lineNumber<1)return null;
    let line=1,start=0;
    while(line<lineNumber&&start<text.length){
      const nl=text.indexOf('\n',start);
      if(nl<0)return null;
      start=nl+1;line++;
    }
    const endIdx=text.indexOf('\n',start),end=endIdx<0?text.length:endIdx;
    return {start,end:Math.max(start,end),source:text,exact:false,kind:'synctex'};
  }
  function sourceRangeForCompiledLine(nav,compiledLine){
    if(!nav||!Number.isInteger(compiledLine)||compiledLine<1)return null;
    const mapped=nav.diagnostics?.lines?.[compiledLine];
    if(mapped&&mapped.kind==='source'&&Number.isInteger(mapped.line))return sourceLineSpan(nav.source,mapped.line);
    if(!nav.diagnostics?.lines)return sourceLineSpan(nav.source,compiledLine);
    return null;
  }
  function compiledLineForSourceOffset(nav,offset){
    const source=String(nav?.source??'');
    const sourceLine=source.slice(0,Math.max(0,Math.min(source.length,Number(offset)||0))).split('\n').length;
    const lines=nav?.diagnostics?.lines;
    if(Array.isArray(lines)){
      let best=null,bestDist=Infinity;
      for(let i=1;i<lines.length;i++){
        const entry=lines[i];
        if(entry?.kind==='source'&&Number.isInteger(entry.line)){
          if(entry.line===sourceLine)return i;
          const dist=Math.abs(entry.line-sourceLine);
          if(dist<bestDist){bestDist=dist;best=i;}
        }
      }
      if(best!==null)return best;
    }
    return sourceLine;
  }
  function normalizeSynctexBoxes(located){
    if(!located||typeof located!=='object')return [];
    if(Array.isArray(located.boxes)&&located.boxes.length){
      return located.boxes.filter(b=>b&&Number.isInteger(b.pageIndex));
    }
    if(located.rect&&Number.isInteger(located.rect.pageIndex))return [located.rect];
    if(Number.isInteger(located.page)){
      return [{pageIndex:located.page,hBp:located.h,vBp:located.v,widthBp:located.width,heightBp:located.height,depthBp:0}];
    }
    return [];
  }
  async function resolveDoubleClickAsync(event,{textLayer,pageNumber}={}){
    if(!navigation?.synctex||regions.length)return resolveDoubleClick(event,{textLayer,pageNumber});
    const view=pages.get(Number(pageNumber))||[...pages.values()].find(page=>page.textLayer===textLayer||page.textLayer?.contains(event.target));
    if(!view||!container.contains(view.wrapper)||textLayer&&view.textLayer!==textLayer)return null;
    const bounds=view.wrapper.getBoundingClientRect();
    if(!(bounds.width>0&&bounds.height>0)||![event.clientX,event.clientY].every(finite))return null;
    const [x,y]=view.viewport.convertToPdfPoint((event.clientX-bounds.left)*view.viewport.width/bounds.width,(event.clientY-bounds.top)*view.viewport.height/bounds.height);
    const number=Number(pageNumber)||[...pages].find(([,page])=>page===view)?.[0];
    if(!Number.isInteger(number)||number<1)return null;
    event.preventDefault?.();
    if(!current())return unavailable(navigation?'The document has changed. Wait for its updated PDF, then double-click again.':positionMessage());
    const vb=view.viewport.viewBox||[0,0,view.viewport.width,view.viewport.height];
    const minX=vb[0]??0,maxY=vb[3]??view.viewport.height;
    const hBp=Math.max(0,x-minX),vBp=Math.max(0,maxY-y);
    const snapshot=navigation;
    try{
      const hit=await snapshot.synctex.backwardSearch(number-1,hBp,vBp);
      if(destroyed||navigation!==snapshot||!current())return null;
      const normPath=String(hit?.path||'main.tex').replace(/^\/doc\/|^\.\//,'');
      if(normPath&&normPath!=='main.tex'&&Number.isInteger(hit?.line)){
        return unavailable(`This output comes from included file ${normPath} (line ${hit.line}).`);
      }
      const found=hit&&Number.isInteger(hit.line)?sourceRangeForCompiledLine(snapshot,hit.line):null;
      if(!found)return unavailable('This output has no reliable source position. Generated headings and page numbers are edited in the document settings.');
      savedSelection=found;return found;
    }catch{
      return unavailable('SyncTeX source lookup could not locate this point.');
    }
  }
  async function highlightSourceRange(range,frameId=range?.frameId){
    if(!current())return unavailable(navigation?'The document has changed. Compile it before locating corresponding text.':positionMessage());
    const snapshot=navigation,revision=++request,source=frameId?navigation.frames?.[frameId]?.source:navigation.source;
    if(!validRange(range)||range.end>String(source??'').length||(typeof range.source==='string'&&range.source!==source))return unavailable('The selection belongs to an older version of this document. Select the current text again.');
    if(!regions.length&&snapshot.synctex&&typeof snapshot.synctex.forwardSearch==='function'&&!frameId){
      const compiledLine=compiledLineForSourceOffset(snapshot,range.start);
      let located=null;
      try{located=await snapshot.synctex.forwardSearch('main.tex',compiledLine);}catch{located=null;}
      if(destroyed||revision!==request||navigation!==snapshot||!current())return null;
      const boxes=normalizeSynctexBoxes(located);
      if(!boxes.length)return unavailable();
      const firstPageNum=boxes[0].pageIndex+1;
      if(onPageRequest&&!pages.has(firstPageNum))await onPageRequest(firstPageNum);
      if(destroyed||revision!==request||navigation!==snapshot||!current())return null;
      clearHighlight();
      let firstPoly=null,count=0;
      for(const box of boxes){
        const boxView=pages.get(box.pageIndex+1);
        if(!boxView)continue;
        const vb=boxView.viewport.viewBox||[0,0,boxView.viewport.width,boxView.viewport.height];
        const minX=vb[0]??0,maxY=vb[3]??boxView.viewport.height;
        const left=minX+(Number(box.hBp)||0),right=left+Math.max(8,Number(box.widthBp)||48);
        const rawH=Math.max(0,Number(box.heightBp)||0),rawD=Math.max(0,Number(box.depthBp)||0);
        const asc=rawH+rawD>=6?rawH:Math.max(rawH,10),desc=rawH+rawD>=6?rawD:Math.max(rawD,2);
        const vBp=Number(box.vBp)||0;
        const yTop=maxY-(vBp-asc),yBottom=maxY-(vBp+desc);
        const points=[[left,yTop],[right,yTop],[right,yBottom],[left,yBottom]].map(([px,py])=>boxView.viewport.convertToViewportPoint(px,py));
        const polygon=doc.createElementNS('http://www.w3.org/2000/svg','polygon');
        polygon.setAttribute('points',points.map(point=>point.join(',')).join(' '));
        boxView.overlay.append(polygon);
        firstPoly??=polygon;
        count++;
      }
      if(!count)return unavailable();
      firstPoly.scrollIntoView?.({block:'center',inline:'nearest',behavior:'auto'});
      timer=setTimeout(clearHighlight,3000);
      return {count,frameId:null};
    }
    const matching=matchingSourceRegions(regions,range,frameId);if(!matching.length)return unavailable();
    // An overlay can show the same source on several pages. Prefer the visible
    // page when it contains the selection, otherwise request a page that does.
    if(onPageRequest){
      const candidates=new Map();
      for(const region of matching)for(let page=region.start.page;page<=region.end.page;page++){
        const ids=candidates.get(page)||new Set();ids.add(region.entry.id);candidates.set(page,ids);
      }
      const currentPage=Number(getCurrentPage?.()),ordered=[...candidates].sort((a,b)=>b[1].size-a[1].size||(a[0]===currentPage?-1:b[0]===currentPage?1:a[0]-b[0]));
      if(ordered.length&&!pages.has(ordered[0][0]))await onPageRequest(ordered[0][0]);
    }
    if(destroyed||revision!==request||navigation!==snapshot||!current())return null;
    finalize();clearHighlight();let first=null,count=0;const seen=new Set();
    for(const region of matching)for(const rectangle of regionRectangles(region,wordPages)){
      const view=pages.get(rectangle.page);if(!view)continue;
      const {left,right,bottom,top}=rectangle;if(![left,right,bottom,top].every(finite))continue;
      const key=[rectangle.page,left,right,bottom,top].join(':');if(seen.has(key))continue;seen.add(key);
      const points=[[left,top],[right,top],[right,bottom],[left,bottom]].map(([x,y])=>view.viewport.convertToViewportPoint(x,y));
      const polygon=doc.createElementNS('http://www.w3.org/2000/svg','polygon');polygon.setAttribute('points',points.map(point=>point.join(',')).join(' '));view.overlay.append(polygon);first??=polygon;count++;
    }
    if(!count)return unavailable();
    first.scrollIntoView?.({block:'center',inline:'nearest',behavior:'auto'});timer=setTimeout(clearHighlight,3000);
    return {count,frameId:frameId||null};
  }
  doc.addEventListener('selectionchange',readSelection,{signal:abort.signal});
  container.addEventListener('pointerup',readSelection,{signal:abort.signal});
  container.addEventListener('keyup',readSelection,{signal:abort.signal});
  return {setNavigation,registerPage,unregisterPage,updatePageViewport,finalize,clearPages,captureSelection,resolveDoubleClick,resolveDoubleClickAsync,highlightSourceRange,clearHighlight,
    destroy(){destroyed=true;request++;abort.abort();clearPages();wordPages.clear();pageAnchors.clear();regions=[];navigation=null;},
  };
}
