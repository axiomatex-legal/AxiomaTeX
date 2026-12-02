/** Source-accurate line numbers and indentation guides, without inserting
 * anything into the editor DOM or changing its source, caret, or selection.
 * Only viewport-visible labels/guides are painted. Textarea wrapping is
 * measured in an exact-font mirror; Live positions come from DOM Ranges.
 */
import {createSourceMirror} from './source-mirror.mjs';
export function sourceLineStarts(value) {
  const source=String(value??''),starts=[0];
  for(let i=source.indexOf('\n');i!==-1;i=source.indexOf('\n',i+1))starts.push(i+1);
  return starts;
}
export function sourceLineNumber(starts,offset) {
  const target=Math.max(0,Number(offset)||0);let low=0,high=starts.length;
  while(low<high){const middle=(low+high)>>>1;if(starts[middle]<=target)low=middle+1;else high=middle;}
  return Math.max(1,low);
}
export function indentationStops(value,tabSize=2) {
  const size=Math.max(1,Math.min(8,Math.floor(Number(tabSize)||2))),stops=[];
  let column=0;
  for(let i=0;i<value.length&&(value[i]===' '||value[i]==='\t');i++) {
    const next=value[i]==='\t'?column+size-column%size:column+1;
    if(Math.floor(next/size)>Math.floor(column/size))stops.push({offset:i+1,column:next});
    column=next;
  }
  return stops;
}

const mirroredProperties=['fontFamily','fontSize','fontStyle','fontWeight','fontStretch','fontVariant',
  'fontFeatureSettings','fontKerning','fontVariationSettings','lineHeight','letterSpacing','wordSpacing',
  'textIndent','textAlign','textTransform','direction','tabSize','whiteSpace','overflowWrap','wordBreak',
  'paddingTop','paddingRight','paddingBottom','paddingLeft'];
const atomicSource=node=>node.nodeType===1?(node.getAttribute('data-embed-source')??node.getAttribute('data-source-hidden')??
  node.getAttribute('data-tex')??node.getAttribute('data-wiki-source')):null;
const numeric=value=>Number.parseFloat(value)||0;

/** Attach once per note/frame editor. Explicit refresh() is useful after a
 * programmatic note/mode switch. Programmatic LiveEditor renders, font loading,
 * resize, pane zoom, native input, and scroll are observed automatically.
 * getSelection, when supplied, must return ABSOLUTE underlying source offsets.
 */
export function createEditorGutters({sourceElement,liveEditor,viewport,sourceSyntax=null,
  getSource=()=>liveEditor?.source??sourceElement?.value??'',
  getMode=()=>!sourceElement?.hidden?'source':!liveEditor?.el.hidden?'live':'pdf',
  getSelection,tabSize=2,signal}={}) {
  const liveElement=liveEditor?.el,doc=viewport?.ownerDocument,win=doc?.defaultView;
  if(!viewport||!sourceElement||!liveElement)throw new TypeError('Editor gutters need a viewport, Source textarea, and LiveEditor.');
  const abort=new AbortController(),layer=doc.createElement('div'),mirror=doc.createElement('div');
  layer.className='editor-gutter-overlay';layer.setAttribute('aria-hidden','true');
  const rail=doc.createElement('div');rail.className='editor-gutter-rail';layer.append(rail);
  const numberPool=[],rangePool=[],guidePool=[];
  mirror.className='editor-gutter-mirror';mirror.setAttribute('aria-hidden','true');
  mirror.inert=true;doc.body.append(mirror);
  viewport.classList.add('has-editor-gutters');
  let overlayHost=null,mutations=null;
  const releaseHost=host=>{if(host&&![...host.children].some(node=>node.classList.contains('editor-gutter-overlay')))host.classList.remove('editor-gutter-host');};
  const observeAncestors=()=>{if(mutations)for(let node=viewport;node;node=node.parentElement)mutations.observe(node,{attributes:true,attributeFilter:['class','style','data-theme-colors','data-theme']});};
  const attachLayer=()=>{
    const host=viewport.parentElement;
    if(host===overlayHost)return !!host;
    const previous=overlayHost;layer.remove();releaseHost(previous);overlayHost=host;
    if(!host)return false;
    // The gutter is viewport decoration, not scrollable document content.
    // Keeping it inside the viewport at scrollTop + clientHeight preserved an
    // obsolete blank tail after a Live repaint or a switch to Source.
    host.classList.add('editor-gutter-host');host.append(layer);observeAncestors();return true;
  };
  attachLayer();
  const ownSourceMirror=createSourceMirror(mirror);
  let activeSourceMirror=ownSourceMirror,usingSharedMirror=false;
  let frame=0,destroyed=false,dirty=true,composing=false,source='',starts=[0],entries=[],rects=new Map();
  let currentMode='',mirrorKey='',lastSource=null,lastCaret=0,liveRect=null,mirrorRect=null,lineHeight=24,lastScale=1,liveScale=1,mirrorScale=1;
  const ownIndentStyle=new WeakMap();
  const listen=(target,type,handler,options={})=>target.addEventListener(type,handler,{...options,signal:abort.signal});
  const range=doc.createRange();
  const request=(layout=false)=>{
    if(destroyed)return;if(layout)dirty=true;
    if(!frame)frame=win.requestAnimationFrame(draw);
  };
  const refresh=()=>request(true);
  const elementScale=(el,rect,fallback=1)=>el?.offsetWidth&&rect?.width?rect.width/el.offsetWidth:fallback;
  const localRect=(rect,base,s=1)=>({top:(rect.top-base.top)/s,bottom:(rect.bottom-base.top)/s,
    left:(rect.left-base.left)/s,right:(rect.right-base.left)/s,height:rect.height/s});
  const textRect=(node,offset,base,{allowEnd=false,scale=1}={})=>{
    const length=node.data.length,index=Math.max(0,Math.min(length,offset));
    range.setStart(node,index);range.setEnd(node,Math.min(length,index+1));
    let rect=range.getClientRects()[0];
    if(rect&&(rect.height||rect.width)) {
      const result=localRect(rect,base,scale);
      // Contenteditable may report a trailing newline's previous row for a
      // collapsed range. Unlike the mirror, the real editor is never given a
      // sentinel character; infer this single blank row from its newline.
      if(allowEnd&&index===length&&node.data.endsWith('\n')) {
        range.setStart(node,length-1);range.setEnd(node,length);
        const previous=range.getClientRects()[0];
        if(previous&&Math.abs((rect.top-previous.top)/scale)<1){result.top+=lineHeight;result.bottom+=lineHeight;}
      }
      return result;
    }
    if(index>0){range.setStart(node,index-1);range.setEnd(node,index);rect=range.getClientRects()[0];}
    if(rect){const result=localRect(rect,base,scale);if(node.data[index-1]==='\n'){result.top+=lineHeight;result.bottom+=lineHeight;}return result;}
    return null;
  };
  function buildLiveEntries() {
    const output=[],covered=new Set();let position=0,lastVisible=null,emptyStart=0;
    const walk=root=>{
      for(const node of root.childNodes) {
        if(node.nodeType===3) {
          const first=position,end=position+node.data.length;
          if(node.data.length) {
            lastVisible={kind:'text',node,first,end};
            const candidates=[0];for(let i=node.data.indexOf('\n');i!==-1;i=node.data.indexOf('\n',i+1)) {
              if(i+1<node.data.length||end===source.length)candidates.push(i+1);
            }
            for(const offset of candidates) {
              const start=first+offset,line=sourceLineNumber(starts,start);
              if(!covered.has(line)) {output.push({kind:'text',node,offset,start,line,endLine:line});covered.add(line);}
            }
          }
          position=end;continue;
        }
        if(node.nodeType!==1||node.hasAttribute('data-live-placeholder'))continue;
        const atom=atomicSource(node);
        if(atom!==null) {
          const start=position,end=position+atom.length;position=end;
          if(node.hasAttribute('data-source-hidden')) {
            if(!lastVisible&&node.dataset.hiddenKind!=='postlude')emptyStart=end;
            continue;
          }
          lastVisible={kind:'atom',node,start,end};
          const line=sourceLineNumber(starts,start),endLine=sourceLineNumber(starts,Math.max(start,end-1));
          const block=node.classList.contains('display-math')||endLine!==line;
          if(block||!covered.has(line))output.push({kind:'atom',node,start,line,endLine});
          for(let n=line;n<=endLine;n++)covered.add(n);
        } else if(node.nodeName==='BR') {
          lastVisible={kind:'atom',node,start:position,end:position+1};
          const line=sourceLineNumber(starts,position);
          if(!covered.has(line)){output.push({kind:'atom',node,start:position,line,endLine:line});covered.add(line);}
          position++;
        } else walk(node);
      }
    };
    walk(liveElement);
    // A protected \end{document} may follow the final visible newline. Its
    // hidden source must not suppress the editable blank row before it.
    if(lastVisible?.kind==='text'&&lastVisible.node.data.endsWith('\n')) {
      const line=sourceLineNumber(starts,lastVisible.end);
      if(!covered.has(line))output.push({kind:'text',node:lastVisible.node,offset:lastVisible.node.data.length,start:lastVisible.end,line,endLine:line});
    }
    if(!output.length)output.push({kind:'empty',start:emptyStart,line:sourceLineNumber(starts,emptyStart),endLine:sourceLineNumber(starts,emptyStart)});
    return output;
  }
  function prepare() {
    if(!attachLayer()){layer.hidden=true;return false;}
    const nextMode=getMode();if(currentMode!==nextMode)dirty=true;currentMode=nextMode;
    if(currentMode!=='source'&&currentMode!=='live'){layer.hidden=true;return false;}
    const active=currentMode==='source'?sourceElement:liveElement;
    if(active.hidden||!active.getClientRects().length||!viewport.clientHeight){layer.hidden=true;return false;}
    layer.hidden=false;
    const next=currentMode==='source'?sourceElement.value:String(getSource()??'');
    if(next!==lastSource){source=next;starts=sourceLineStarts(source);lastSource=next;dirty=true;}
    const gutterWidth=Math.max(38,String(starts.length).length*7+16);
    if(viewport.style.getPropertyValue('--editor-gutter-width')!==gutterWidth+'px') {
      viewport.style.setProperty('--editor-gutter-width',gutterWidth+'px');dirty=true;
    }
    // The sibling overlay does not inherit custom properties from viewport.
    if(layer.style.getPropertyValue('--editor-gutter-width')!==gutterWidth+'px')layer.style.setProperty('--editor-gutter-width',gutterWidth+'px');
    const style=win.getComputedStyle(active);
    lineHeight=numeric(style.lineHeight)||numeric(style.fontSize)*1.4;
    const vpRect=viewport.getBoundingClientRect();
    const vpScale=elementScale(viewport,vpRect,1);
    if(Math.abs(vpScale-lastScale)>0.001){lastScale=vpScale;dirty=true;}
    if(currentMode==='source') {
      const shared=sourceSyntax?.getMirror?.(source)||null;
      if(shared&&shared.element?.isConnected&&shared.mirror){
        if(!usingSharedMirror){usingSharedMirror=true;mirror.hidden=true;dirty=true;}
        activeSourceMirror=shared.mirror;
        if(shared.changed)dirty=true;
        mirrorRect=shared.element.getBoundingClientRect();
        mirrorScale=elementScale(shared.element,mirrorRect,1);
      }else{
        if(usingSharedMirror){usingSharedMirror=false;mirror.hidden=false;dirty=true;}
        activeSourceMirror=ownSourceMirror;
        const key=[sourceElement.clientWidth,sourceElement.wrap,...mirroredProperties.map(property=>style[property])].join('|');
        if(key!==mirrorKey) {
          for(const property of mirroredProperties)mirror.style[property]=style[property];
          mirror.style.width=sourceElement.clientWidth+'px';
          if(sourceElement.wrap==='off')mirror.style.whiteSpace='pre';
          mirrorKey=key;dirty=true;
        }
        if(ownSourceMirror.setSource(source))dirty=true;
        mirrorRect=mirror.getBoundingClientRect();
        mirrorScale=elementScale(mirror,mirrorRect,1);
      }
    } else {
      if(!mirror.hidden)mirror.hidden=true;
      usingSharedMirror=false;
      liveRect=liveElement.getBoundingClientRect();
      liveScale=elementScale(liveElement,liveRect,vpScale);
    }
    if(dirty) {
      rects.clear();entries=currentMode==='source'?starts.map((start,index)=>({kind:'text',...activeSourceMirror.point(start),start,line:index+1,endLine:index+1})):buildLiveEntries();
      if(currentMode==='live'){liveRect=liveElement.getBoundingClientRect();liveScale=elementScale(liveElement,liveRect,vpScale);}
      dirty=false;
    }
    return true;
  }
  function geometry(entry,index) {
    if(rects.has(index))return rects.get(index);
    let rect;
    if(entry.kind==='empty') {
      const style=win.getComputedStyle(liveElement),top=numeric(style.paddingTop);
      rect={top,bottom:top+lineHeight,left:numeric(style.paddingLeft),height:lineHeight};
    } else if(entry.kind==='atom')rect=localRect(entry.node.getBoundingClientRect(),liveRect,liveScale);
    else rect=textRect(entry.node,entry.offset,currentMode==='source'?mirrorRect:liveRect,{allowEnd:currentMode==='live',scale:currentMode==='source'?mirrorScale:liveScale});
    rects.set(index,rect);return rect;
  }
  function draw() {
    frame=0;if(destroyed||composing)return;
    if(!prepare())return;
    const active=currentMode==='source'?sourceElement:liveElement,vp=viewport.getBoundingClientRect(),box=currentMode==='source'?active.getBoundingClientRect():liveRect;
    const scale=elementScale(viewport,vp,1);
    const origin=(box.top-vp.top)/scale-viewport.clientTop-(currentMode==='source'?sourceElement.scrollTop:0);
    const leftOrigin=(box.left-vp.left)/scale-viewport.clientLeft-(currentMode==='source'?sourceElement.scrollLeft:0);
    const height=viewport.clientHeight,width=viewport.clientWidth;
    const base=currentMode==='source'?mirrorRect:liveRect;
    const rectScale=currentMode==='source'?mirrorScale:liveScale;
    const native=currentMode==='source'?{start:sourceElement.selectionStart}:getSelection?.()||liveEditor.selection?.();
    if(native)lastCaret=Math.max(0,Math.min(source.length,Number(native.start)||0));
    const currentLine=sourceLineNumber(starts,lastCaret);
    const pendingIndentWrites=[];
    const nextNumbers=[],nextRanges=[],nextGuides=[];
    const makeNumber=(entry,rect,end=false,pinned=false)=>{
      const line=end?entry.endLine:entry.line;
      const y=end?rect.bottom+origin-16:rect.top+origin;
      nextNumbers.push({
        className:'editor-gutter-number'+(currentLine>=entry.line&&currentLine<=entry.endLine?' is-current':'')+(entry.kind==='atom'?' is-rendered':'')+(end?' is-range-end':''),
        line:String(line),
        sourceStart:String(entry.start),
        lineEnd:entry.kind==='atom'?String(entry.endLine):null,
        title:entry.kind==='atom'?'Source '+(entry.line===entry.endLine?'line '+entry.line:'lines '+entry.line+'–'+entry.endLine)+' · click rendered content to edit':'',
        top:(pinned?Math.max(0,y):y)+'px',
        height:(entry.kind==='atom'?16:rect.height)+'px',
      });
    };
    // Monotone source order lets us find the visible window with O(log n)
    // Range measurements even for a document containing thousands of lines.
    let low=0,high=entries.length;
    while(low<high){const middle=(low+high)>>>1,rect=geometry(entries[middle],middle);if(rect&&rect.bottom+origin<-lineHeight)low=middle+1;else high=middle;}
    for(let index=low;index<entries.length;index++) {
      const entry=entries[index],rect=geometry(entry,index);if(!rect)continue;
      if(rect.top+origin>height+lineHeight)break;
      if(rect.bottom+origin<-lineHeight)continue;
      if(entry.kind==='atom'&&entry.endLine!==entry.line) {
        makeNumber(entry,rect,false,rect.top+origin<0);
        if(rect.bottom-rect.top>30&&rect.bottom+origin>=0&&rect.bottom+origin<height+16)makeNumber(entry,rect,true);
        nextRanges.push({
          top:Math.max(0,rect.top+origin+18)+'px',
          height:Math.max(0,Math.min(height,rect.bottom+origin-18)-Math.max(0,rect.top+origin+18))+'px',
        });
      } else makeNumber(entry,rect);
      if(entry.kind!=='text')continue;
      const end=source.indexOf('\n',entry.start),prefix=source.slice(entry.start,end<0?source.length:end).match(/^[ \t]*/)[0];
      const stops=indentationStops(prefix,tabSize);
      const lineSpan=currentMode==='live'&&entry.node.parentElement?.classList?.contains('live-indent-line')?entry.node.parentElement:null;
      let guideHeight=lineHeight;
      if(lineSpan&&prefix.length&&entry.offset+prefix.length<entry.node.data.length) {
        range.setStart(entry.node,entry.offset+prefix.length);range.setEnd(entry.node,entry.offset+prefix.length+1);
        const firstCharRect=range.getClientRects()[0],spanRect=lineSpan.getBoundingClientRect();
        if(firstCharRect&&spanRect.width) {
          const exactIndent=Math.max(0,(firstCharRect.left-spanRect.left)/rectScale);
          if(exactIndent>0) {
            const currentValue=lineSpan.style.getPropertyValue('--line-indent'),currentIndent=numeric(currentValue);
            if(!currentValue.endsWith('px')||Math.abs(currentIndent-exactIndent)>0.5) {
              pendingIndentWrites.push({lineSpan,value:exactIndent.toFixed(2)+'px'});
            }
          }
          guideHeight=Math.max(lineHeight,(spanRect.bottom-spanRect.top)/rectScale);
        }
      }
      for(let depth=0;depth<stops.length;depth++) {
        const stop=stops[depth],limit=entry.node.data.length;
        if(entry.offset+stop.offset>limit)break;
        range.setStart(entry.node,entry.offset+stop.offset);range.collapse(true);
        let guideRect=range.getClientRects()[0],useRight=false;
        if((!guideRect||Math.abs((guideRect.top-base.top)/rectScale-rect.top)>lineHeight/2)&&stop.offset>0) {
          range.setStart(entry.node,entry.offset+stop.offset-1);range.setEnd(entry.node,entry.offset+stop.offset);
          guideRect=range.getClientRects()[0];useRight=true;
        }
        if(!guideRect)continue;
        const x=((useRight?guideRect.right:guideRect.left)-base.left)/rectScale+leftOrigin;
        if(x<0||x>width||Math.abs((guideRect.top-base.top)/rectScale-rect.top)>lineHeight/2)continue;
        nextGuides.push({
          className:'editor-indent-guide'+(entry.line===currentLine&&depth===stops.length-1?' is-current':''),
          depth:String(depth+1),
          line:String(entry.line),
          left:(x-1)+'px',
          top:(rect.top+origin-(lineHeight-rect.height)/2)+'px',
          height:guideHeight+'px',
        });
      }
    }
    // Batch all DOM writes strictly after every layout measurement to avoid
    // forced synchronous reflows on indented Live notes, reusing pooled spans.
    layer.style.top=(viewport.offsetTop+viewport.clientTop)+'px';layer.style.left=(viewport.offsetLeft+viewport.clientLeft)+'px';
    layer.style.height=height+'px';layer.style.width=width+'px';
    for(const {lineSpan,value} of pendingIndentWrites) {
      lineSpan.style.setProperty('--line-indent',value);
      ownIndentStyle.set(lineSpan,lineSpan.getAttribute('style')||'');
    }
    layer.dataset.currentLine=String(currentLine);layer.dataset.mode=currentMode;
    if(!rail.isConnected)layer.prepend(rail);
    const toAppend=doc.createDocumentFragment();
    for(let i=0;i<nextNumbers.length;i++){
      const item=nextNumbers[i];
      let label=numberPool[i];
      if(!label){label=doc.createElement('span');numberPool[i]=label;}
      if(label.className!==item.className)label.className=item.className;
      if(label.dataset.line!==item.line)label.dataset.line=item.line;
      if(label.dataset.sourceStart!==item.sourceStart)label.dataset.sourceStart=item.sourceStart;
      if(label.textContent!==item.line)label.textContent=item.line;
      if(item.lineEnd!==null){if(label.dataset.lineEnd!==item.lineEnd)label.dataset.lineEnd=item.lineEnd;}
      else if(label.dataset.lineEnd!==undefined)delete label.dataset.lineEnd;
      if(label.title!==item.title)label.title=item.title;
      if(label.style.top!==item.top)label.style.top=item.top;
      if(label.style.height!==item.height)label.style.height=item.height;
      if(!label.isConnected)toAppend.append(label);
    }
    for(let i=nextNumbers.length;i<numberPool.length;i++)if(numberPool[i].isConnected)numberPool[i].remove();
    for(let i=0;i<nextRanges.length;i++){
      const item=nextRanges[i];
      let bracket=rangePool[i];
      if(!bracket){bracket=doc.createElement('span');bracket.className='editor-gutter-range';rangePool[i]=bracket;}
      if(bracket.style.top!==item.top)bracket.style.top=item.top;
      if(bracket.style.height!==item.height)bracket.style.height=item.height;
      if(!bracket.isConnected)toAppend.append(bracket);
    }
    for(let i=nextRanges.length;i<rangePool.length;i++)if(rangePool[i].isConnected)rangePool[i].remove();
    for(let i=0;i<nextGuides.length;i++){
      const item=nextGuides[i];
      let guide=guidePool[i];
      if(!guide){guide=doc.createElement('span');guidePool[i]=guide;}
      if(guide.className!==item.className)guide.className=item.className;
      if(guide.dataset.depth!==item.depth)guide.dataset.depth=item.depth;
      if(guide.dataset.line!==item.line)guide.dataset.line=item.line;
      if(guide.style.left!==item.left)guide.style.left=item.left;
      if(guide.style.top!==item.top)guide.style.top=item.top;
      if(guide.style.height!==item.height)guide.style.height=item.height;
      if(!guide.isConnected)toAppend.append(guide);
    }
    for(let i=nextGuides.length;i<guidePool.length;i++)if(guidePool[i].isConnected)guidePool[i].remove();
    if(toAppend.childNodes.length)layer.append(toAppend);
  }
  for(const element of [sourceElement,liveElement]) {
    for(const type of ['input','axioma-editor-render'])listen(element,type,refresh);
    for(const type of ['keyup','pointerup','focus','select'])listen(element,type,()=>request());
    listen(element,'compositionstart',()=>{composing=true;});
    listen(element,'compositionend',()=>{composing=false;refresh();});
    listen(element,'scroll',()=>request(),{passive:true});
  }
  listen(viewport,'scroll',()=>request(),{passive:true});
  listen(liveElement,'load',refresh,{capture:true});
  listen(doc,'selectionchange',()=>{
    if(doc.activeElement===sourceElement||liveElement.contains(doc.activeElement))request();
  });
  const resize=new win.ResizeObserver(refresh);for(const element of [viewport,sourceElement,liveElement])resize.observe(element);
  mutations=new win.MutationObserver(records=>{
    if(records.length&&records.every(record=>
      record.type==='attributes'&&record.attributeName==='style'&&
      record.target?.classList?.contains('live-indent-line')&&
      ownIndentStyle.has(record.target)&&
      ownIndentStyle.get(record.target)===(record.target.getAttribute('style')||'')
    )) {
      for(const record of records)ownIndentStyle.delete(record.target);
      return;
    }
    refresh();
  });
  mutations.observe(liveElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','style','class']});
  mutations.observe(sourceElement,{attributes:true,attributeFilter:['hidden','style','class','wrap']});
  observeAncestors();
  // Do not observe overlay mutations: it is a sibling of the editable DOM.
  if(doc.fonts){listen(doc.fonts,'loadingdone',refresh);doc.fonts.ready.then(()=>{if(!destroyed)refresh();});}
  function destroy() {
    if(destroyed)return;destroyed=true;if(frame)win.cancelAnimationFrame(frame);
    abort.abort();resize.disconnect();mutations.disconnect();layer.remove();releaseHost(overlayHost);mirror.remove();
    viewport.classList.remove('has-editor-gutters');viewport.style.removeProperty('--editor-gutter-width');
  }
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  /** Reveal an exact stored-source position, including a wrapped continuation.
   * This only scrolls the Source textarea; the host retains selection/focus and
   * uses LiveEditor.revealRange for Live. It is safe after a mode switch. */
  function revealOffset(offset,{center=false}={}) {
    if(destroyed||getMode()!=='source'||!prepare())return false;
    const target=Math.max(0,Math.min(source.length,Number(offset)||0));
    const point=activeSourceMirror?.point?.(target);
    if(!mirrorRect||!point?.node)return false;
    const rect=textRect(point.node,point.offset,mirrorRect,{scale:mirrorScale});
    if(!rect)return false;
    const height=sourceElement.clientHeight,margin=Math.min(24,height/4),top=sourceElement.scrollTop;
    if(center)sourceElement.scrollTop=Math.max(0,(rect.top+rect.bottom-height)/2);
    else if(rect.top<top+margin)sourceElement.scrollTop=Math.max(0,rect.top-margin);
    else if(rect.bottom>top+height-margin)sourceElement.scrollTop=rect.bottom-height+margin;
    request();return true;
  }
  refresh();return {refresh,revealOffset,destroy};
}
