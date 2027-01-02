/** Exact, inert Source text for geometry and CSS Highlight painting. Splitting
 * only at hard line endings keeps wrapping/tab/bidi layout in the browser,
 * while avoiding a single enormous layout paragraph. The textarea remains
 * the only editable source and owns its normal selection and input events. */
export function createSourceMirror(root,{linesPerBlock=64}={}){
  const doc=root.ownerDocument,limit=Math.max(1,Math.floor(Number(linesPerBlock)||64));
  const entries=[];let previous=null;
  function setSource(value){
    const source=String(value??'');if(source===previous)return false;
    if(previous!==null&&entries.length){
      const prevLen=previous.length,nextLen=source.length,minLen=Math.min(prevLen,nextLen);
      let pre=0;while(pre<minLen&&previous.charCodeAt(pre)===source.charCodeAt(pre))pre++;
      let suf=0;const maxSuf=minLen-pre;
      while(suf<maxSuf&&previous.charCodeAt(prevLen-1-suf)===source.charCodeAt(nextLen-1-suf))suf++;
      const oldEnd=prevLen-suf,newEnd=nextLen-suf,delta=nextLen-prevLen;
      let hasBreak=false;
      for(let i=pre;i<oldEnd;i++){const c=previous.charCodeAt(i);if(c===10||c===13){hasBreak=true;break;}}
      if(!hasBreak)for(let i=pre;i<newEnd;i++){const c=source.charCodeAt(i);if(c===10||c===13){hasBreak=true;break;}}
      // Fast single-block splice when the edit inserts/deletes no line breaks:
      // touches exactly 1 text node and shifts downstream block offsets in O(blocks).
      if(!hasBreak){
        let b=0,hi=entries.length-1;
        while(b<hi){const mid=(b+hi)>>>1;if(entries[mid].end<=pre)b=mid+1;else hi=mid;}
        if(oldEnd<=entries[b].end){
          const isLast=b===entries.length-1;
          entries[b].end+=delta;
          const data=source.slice(entries[b].start,entries[b].end)+(isLast?'\u200b':'');
          if(entries[b].node.data!==data)entries[b].node.data=data;
          for(let k=b+1;k<entries.length;k++){entries[k].start+=delta;entries[k].end+=delta;}
          previous=source;return true;
        }
      }
    }
    // Skip untouched leading blocks before rescanning from the first affected block.
    let start=0,index=0,lines=0;
    if(previous!==null&&entries.length){
      const minLen=Math.min(previous.length,source.length);
      let pre=0;while(pre<minLen&&previous.charCodeAt(pre)===source.charCodeAt(pre))pre++;
      while(index<entries.length-1&&entries[index].end<=pre){start=entries[index].end;index++;}
    }
    const append=(end,last=false)=>{
      const data=source.slice(start,end)+(last?'\u200b':'');
      let entry=entries[index];
      if(!entry){
        const block=doc.createElement('div'),node=doc.createTextNode('');
        block.className='editor-source-mirror-block';
        block.style.cssText='display:block;margin:0;padding:0;border:0;';block.append(node);root.append(block);
        entry={block,node,start,end};entries.push(entry);
      }
      // Text indentation belongs only to the first source line. Every block
      // otherwise inherits the same typography and available content width.
      entry.block.style.textIndent=index?'0':'inherit';
      if(entry.node.data!==data)entry.node.data=data;
      entry.start=start;entry.end=end;start=end;index++;
    };
    for(let at=start;at<source.length;at++){
      if(source[at]==='\r'){if(source[at+1]==='\n')at++;if(++lines%limit===0)append(at+1);}
      else if(source[at]==='\n'&&++lines%limit===0)append(at+1);
    }
    // One final sentinel preserves the exact empty row after a trailing LF.
    append(source.length,true);
    for(const entry of entries.splice(index))entry.block.remove();
    previous=source;return true;
  }
  function point(value){
    if(previous===null)setSource('');
    const offset=Math.max(0,Math.min(previous.length,Number(value)||0));
    let low=0,high=entries.length-1;
    while(low<high){const middle=(low+high)>>>1;if(entries[middle].end<=offset)low=middle+1;else high=middle;}
    const entry=entries[low];return {node:entry.node,offset:offset-entry.start};
  }
  return {setSource,point,get entries(){return entries;}};
}

/** Measure a textarea caret viewport rectangle using a chunked source mirror
 * and single-character Range measurement, avoiding unchunked full-document
 * TextNode/span allocations on large notes while degrading safely in minimal
 * DOM environments that lack document.createRange(). */
export function measureSourceMirrorCaret({element,mirrorEl,sourceMirror,offset,properties,cache,includeBorders=false}){
  const doc=element.ownerDocument,win=doc.defaultView||globalThis.window;
  const style=win.getComputedStyle(element),rect=element.getBoundingClientRect();
  const scale=element.offsetWidth?rect.width/element.offsetWidth:1;
  const widthPx=includeBorders
    ?(element.clientWidth+parseFloat(style.borderLeftWidth||0)+parseFloat(style.borderRightWidth||0))
    :element.clientWidth;
  const whiteSpace=element.wrap==='off'?'pre':'pre-wrap';
  const styleParts=[widthPx,whiteSpace];
  for(const property of properties)styleParts.push(style[property]??'');
  const styleKey=styleParts.join('\0');
  if(!cache||cache.styleKey!==styleKey){
    for(const property of properties)mirrorEl.style[property]=style[property];
    mirrorEl.style.width=widthPx+'px';
    mirrorEl.style.whiteSpace=whiteSpace;
    if(cache)cache.styleKey=styleKey;
  }
  mirrorEl.style.transform=`scale(${scale})`;
  mirrorEl.style.transformOrigin='top left';
  mirrorEl.style.left=(rect.left-element.scrollLeft*scale)+'px';
  mirrorEl.style.top=(rect.top-element.scrollTop*scale)+'px';
  sourceMirror.setSource(element.value);
  if(typeof doc.createRange==='function'){
    const target=sourceMirror.point(offset);
    const data=target.node.data||'';
    const range=doc.createRange();
    const pickRect=()=>{
      const rects=range.getClientRects?.();
      if(rects&&rects.length)return rects[0];
      return range.getBoundingClientRect?.()||null;
    };
    const ch=target.offset<data.length?data[target.offset]:'';
    if(ch&&ch!=='\n'&&ch!=='\r'){
      let end=target.offset+1;
      const code=data.charCodeAt(target.offset);
      if(code>=0xd800&&code<=0xdbff&&end<data.length)end++;
      range.setStart(target.node,target.offset);
      range.setEnd(target.node,end);
      const r=pickRect();
      if(r&&(r.height>0||r.width>0))return {left:r.left,right:r.left,top:r.top,bottom:r.bottom,height:r.height,width:0};
    }
    range.setStart(target.node,target.offset);
    range.setEnd(target.node,target.offset);
    const collapsed=pickRect();
    if(collapsed&&collapsed.height>0)return {left:collapsed.left,right:collapsed.left,top:collapsed.top,bottom:collapsed.bottom,height:collapsed.height,width:0};
    if(target.offset>0&&data[target.offset-1]!=='\n'&&data[target.offset-1]!=='\r'){
      let start=target.offset-1;
      const code=data.charCodeAt(start);
      if(code>=0xdc00&&code<=0xdfff&&start>0)start--;
      range.setStart(target.node,start);
      range.setEnd(target.node,target.offset);
      const prev=pickRect();
      if(prev&&(prev.height>0||prev.width>0))return {left:prev.right,right:prev.right,top:prev.top,bottom:prev.bottom,height:prev.height,width:0};
    }
    if(target.offset<data.length){
      range.setStart(target.node,target.offset);
      range.setEnd(target.node,Math.min(data.length,target.offset+1));
      const next=pickRect();
      if(next&&(next.height>0||next.width>0))return {left:next.left,right:next.left,top:next.top,bottom:next.bottom,height:next.height,width:0};
    }
  }
  const fallback=mirrorEl.getBoundingClientRect?.()||rect;
  return {left:fallback.left,right:fallback.left,top:fallback.top,bottom:fallback.bottom,height:fallback.height,width:0};
}
