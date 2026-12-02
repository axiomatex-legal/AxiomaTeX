import {scanLatex, extractDocumentBody, extractLatexContext, latexPackageDeclarations,liveTextCommandRanges} from './core.mjs';

/** TeX uses a 12pt base for Live fragments. Expressing the available width in em
 * keeps glyphs the same size as prose, regardless of pane width or zoom. Small
 * quantization avoids background recompiles for subpixel scrollbar changes. */
export function liveRenderContext(value={}) {
  const width=Number(value?.widthEm),leading=Number(value?.lineHeight);
  const widthEm=Math.floor(Math.max(4,Math.min(1000,Number.isFinite(width)?width:350/12))*16)/16;
  const lineHeight=Math.round(Math.max(1,Math.min(3,Number.isFinite(leading)?leading:1.65))*1000)/1000;
  return {widthEm,lineHeight,key:widthEm+':'+lineHeight};
}

function liveTokens(source,parsed) {
  const commands=liveTextCommandRanges(source);
  if(!commands.length)return parsed.tokens;
  const spans=[...commands,...parsed.tokens.filter(token=>token.type!=='text'&&
    !commands.some(command=>token.start>=command.start&&token.end<=command.end))].sort((a,b)=>a.start-b.start);
  const tokens=[];let position=0;
  const text=(start,end)=>{if(end>start)tokens.push({type:'text',start,end,source:source.slice(start,end),
    complete:!parsed.errors.some(error=>error.start>=start&&error.start<end)});};
  for(const span of spans){text(position,span.start);tokens.push(span);position=span.end;}
  text(position,source.length);return tokens;
}

function packageSpans(source, start, end) {
  return latexPackageDeclarations(source).filter(span=>span.start>=start&&span.end<=end).map(span=>{
    // A line used only for package setup has no blank placeholder in Live.
    // Its comments and exact line ending still remain in the hidden source atom.
    const lineStart=source.lastIndexOf('\n',span.start-1)+1;
    const next=source.indexOf('\n',span.end),lineEnd=next<0?source.length:next+1;
    if(lineEnd<=end&&/^[\t \r]*(?:%[^\n]*)?\n?$/.test(source.slice(span.end,lineEnd))) {
      return {start:lineStart>=start&&/^[\t \r]*$/.test(source.slice(lineStart,span.start))?lineStart:span.start,end:lineEnd};
    }
    return {start:span.start,end:span.end};
  });
}

function replayMarkerSpans(source,start,end) {
  // Generated replay boundaries are editable comments in Source. Keep the
  // exact paired markers as protected atoms in Live, where only note content
  // and presentation explanations should occupy reading space.
  const matches=[...source.matchAll(/^% AXIOMATEX DERIVATION ([a-z][a-zA-Z0-9-]{5,79}) ([a-z][a-zA-Z0-9-]{5,79}) (BEGIN|END)[\t ]*\r?(?:\n|$)/gm)];
  const groups=new Map();for(const match of matches){const key=match[1]+' '+match[2];if(!groups.has(key))groups.set(key,[]);groups.get(key).push(match);}
  return [...groups.values()].filter(items=>items.length===2&&items[0][3]==='BEGIN'&&items[1][3]==='END').flatMap(items=>items.map(match=>({start:match.index,end:match.index+match[0].length,kind:match[3]==='END'?'postlude':'replay-marker'}))).filter(span=>span.start>=start&&span.end<=end);
}

// Projection and visible fragments use different layout/preamble contexts for
// the same source. Keep a bounded set without retaining earlier note revisions.
let memoSource=null,memoVariants=[];
const projectionMemo=new WeakMap();

/** Parse a Live source string without touching the top-level memo cache.
 * Used for recursive sub-spans (environments, nested callouts) so full-note
 * typing caches are never evicted by inspecting an inner passage. */
export function parseLiveSource(value,extraPreamble='',renderContext) {
  const source=String(value??'');
  const layout=liveRenderContext(renderContext);
  const doc=extractDocumentBody(source),offset=doc.isFullDocument?doc.offset:0;
  const body=doc.isFullDocument?doc.body:source,parsed=scanLatex(body);
  const bodyEnd=doc.isFullDocument?doc.endOffset:source.length;
  const hidden=[...packageSpans(source,offset,bodyEnd),...replayMarkerSpans(source,offset,bodyEnd)].sort((a,b)=>a.start-b.start);
  const tokens=[];
  let baseContext=null,sharedPreamble='',firstBodyDefEnd=Infinity;
  if(offset)tokens.push({type:'text',start:0,end:offset,source:source.slice(0,offset),complete:true,hidden:true,hiddenKind:'preamble'});
  for(const original of liveTokens(body,parsed)) {
    const token={...original,start:original.start+offset,end:original.end+offset};
    if(Number.isInteger(original.contentStart)){token.contentStart+=offset;token.contentEnd+=offset;}
    if(token.type==='text') {
      let position=token.start;
      for(const span of hidden) {
        if(span.end<=position||span.start>=token.end)continue;
        if(span.start>position)tokens.push({...token,start:position,end:span.start,source:source.slice(position,span.start)});
        const end=Math.min(span.end,token.end),start=Math.max(position,span.start);
        tokens.push({...token,start,end,source:source.slice(start,end),hidden:true,hiddenKind:span.kind||'package'});
        position=end;
      }
      if(position<token.end)tokens.push({...token,start:position,source:source.slice(position,token.end)});
      continue;
    }
    if(token.type!=='text'&&token.complete) {
      if(!baseContext) {
        baseContext=extractLatexContext(source,0);
        sharedPreamble=extraPreamble+'\n'+baseContext.preamble+'\n';
        for(const def of baseContext.definitionSpans)if(def.complete&&def.end<firstBodyDefEnd)firstBodyDefEnd=def.end;
      }
      if(token.start<firstBodyDefEnd) {
        token.preamble=sharedPreamble;
      } else {
        const context=extractLatexContext(source,token.start);
        token.preamble=sharedPreamble+context.definitions;
      }
      token.renderBaseKey=JSON.stringify([token.source,token.preamble]);
      token.renderContext=layout;
      // Inline mathematics is a natural-width box and only scales with em in
      // CSS; pane resizing does not change its TeX layout or invalidate it.
      token.renderKey=JSON.stringify([token.source,token.preamble,token.type==='inline'?'inline':layout.key]);
    }
    tokens.push(token);
  }
  if(doc.isFullDocument&&doc.endOffset<source.length)tokens.push({type:'text',start:doc.endOffset,end:source.length,source:source.slice(doc.endOffset),complete:true,hidden:true,hiddenKind:'postlude'});
  const whole=doc.isFullDocument?scanLatex(source):parsed;
  const missingDocument=doc.isFullDocument&&doc.preamble===source;
  return {tokens,complete:parsed.complete&&whole.complete&&!missingDocument,reason:missingDocument?'Add \\begin{document} and \\end{document} to typeset this document.':parsed.reason||whole.reason,isFullDocument:doc.isFullDocument};
}

/** Keep an exact source partition, including the preamble of imported documents.
 * Each formula carries the macros active at its location. Identical formulas
 * with different definitions cannot accidentally reuse one another's images.
 */
export function analyzeLiveSource(value,extraPreamble='',renderContext) {
  const source=String(value??'');
  const layout=liveRenderContext(renderContext);
  if(memoSource!==source){memoSource=source;memoVariants=[];}else memoSource=source;
  const cached=memoVariants.find(entry=>entry.extraPreamble===extraPreamble&&entry.layoutKey===layout.key);
  if(cached)return cached.result;
  const result=parseLiveSource(source,extraPreamble,layout);
  memoVariants.unshift({extraPreamble,layoutKey:layout.key,result});
  if(memoVariants.length>4)memoVariants.pop();
  return result;
}

/** Descend through exact environment/formatting bounds. This is used only for
 * a selected location, so long notes do not compile every nested expression.
 * There is no presentation-depth limit; each iteration consumes delimiters. */
export function liveTokensAtSelection(value, selection, extraPreamble='', renderContext) {
  const source=String(value??'');
  if(!selection||!Number.isInteger(selection.start)||!Number.isInteger(selection.end))return [];
  const layout=liveRenderContext(renderContext),opaque=new Set('verbatim Verbatim BVerbatim LVerbatim SaveVerbatim lstlisting minted comment'.split(' '));
  let offset=0,end=source.length;const selected=[];
  while(offset<end) {
    const parsed=offset===0&&end===source.length?analyzeLiveSource(source,'',layout):parseLiveSource(source.slice(offset,end),'',layout);
    const found=parsed.tokens.find(token=>!token.hidden&&token.type!=='text'&&token.complete&&
      selection.start>=offset+token.start&&selection.end<=offset+token.end);
    if(!found)break;
    const token={...found,start:offset+found.start,end:offset+found.end};
    if(Number.isInteger(found.contentStart)){token.contentStart+=offset;token.contentEnd+=offset;}
    const context=extractLatexContext(source,token.start);
    token.preamble=extraPreamble+'\n'+context.preamble+'\n'+context.definitions;
    token.renderBaseKey=JSON.stringify([token.source,token.preamble]);token.renderContext=layout;
    token.renderKey=JSON.stringify([token.source,token.preamble,token.type==='inline'?'inline':layout.key]);
    selected.push(token);
    let start,nextEnd;
    if(token.type==='format'||token.type==='heading'){start=token.contentStart;nextEnd=token.contentEnd;}
    else if(token.type==='environment'&&!opaque.has(String(token.env).replace(/\*$/,''))) {
      const opening=/^\\begin\s*\{[^{}]*\}/.exec(token.source),closing=/\\end\s*\{[^{}]*\}\s*$/.exec(token.source);
      if(!opening||!closing)break;
      start=token.start+opening[0].length;nextEnd=token.start+closing.index;
    } else break;
    if(!Number.isInteger(start)||start<=offset&&nextEnd>=end||selection.start<start||selection.end>nextEnd)break;
    offset=start;end=nextEnd;
  }
  return selected;
}

export function liveTokenAtSelection(value,selection,extraPreamble='',renderContext) {
  return liveTokensAtSelection(value,selection,extraPreamble,renderContext).at(-1)||null;
}

/** A source projection with explicit protected ranges, never estimated line
 * offsets. Formula/link source remains in the visible projection even when its
 * pixels or label are rendered. Document setup and generated replay boundary
 * comments stay protected instead of appearing as note prose. */
export function projectLiveSource(value) {
  const source=String(value??''),parsed=analyzeLiveSource(source);
  const cached=projectionMemo.get(parsed);
  if(cached)return cached;
  const tokens=parsed.tokens;
  let text='',hasHidden=false;
  const hidden=[];
  for(const token of tokens){
    if(token.hidden){hasHidden=true;hidden.push({start:token.start,end:token.end,kind:token.hiddenKind});}
    else text+=token.source;
  }
  const result={source,text:hasHidden?text:source,hidden};
  projectionMemo.set(parsed,result);
  return result;
}

export function sourceOffsetToLive(projection, value) {
  const position=Math.max(0,Math.min(projection.source.length,Number(value)||0));
  let result=position;
  for(const span of projection.hidden) {
    if(span.start>=position)break;
    result-=Math.min(position,span.end)-span.start;
  }
  return result;
}

export function liveOffsetToSource(projection, value, bias='right') {
  const position=Math.max(0,Math.min(projection.text.length,Number(value)||0));
  let sourcePosition=0,visiblePosition=0;
  for(const span of projection.hidden) {
    const next=visiblePosition+span.start-sourcePosition;
    if(position<next)return sourcePosition+position-visiblePosition;
    if(position===next&&(bias==='left'||span.kind==='postlude'))return span.start;
    sourcePosition=span.end;visiblePosition=next;
  }
  return Math.min(projection.source.length,sourcePosition+position-visiblePosition);
}

/** Apply a visible edit without deleting, duplicating or revealing protected
 * setup. A replacement spanning several hidden declarations keeps them in their
 * original order after the inserted text. The source mode can edit them normally. */
export function replaceLiveProjectionRange(projection, range, value) {
  const text=String(value??''),a=Math.max(0,Math.min(projection.text.length,Number(range?.start)||0));
  const b=Math.max(0,Math.min(projection.text.length,Number(range?.end??a)||0));
  const first=Math.min(a,b),last=Math.max(a,b);
  const start=liveOffsetToSource(projection,first,'right');
  const end=first===last?start:Math.max(start,liveOffsetToSource(projection,last,'left'));
  const retained=projection.hidden.filter(span=>span.start>=start&&span.end<=end)
    .map(span=>projection.source.slice(span.start,span.end)).join('');
  const source=projection.source.slice(0,start)+text+retained+projection.source.slice(end);
  const shift=text.length+retained.length-(end-start);let retainedPosition=start+text.length;
  const hidden=projection.hidden.map(span=>{
    if(span.end<=start)return {...span};
    if(span.start>=end)return {...span,start:span.start+shift,end:span.end+shift};
    const size=span.end-span.start,result={...span,start:retainedPosition,end:retainedPosition+size};
    retainedPosition+=size;return result;
  });
  // This projection retains the PREVIOUS protected ranges only. It maps a native
  // caret correctly even when pasted text introduces a new package declaration
  // that the next Live rendering will hide.
  return {source,start,end:start+text.length,sourceEdit:{start,end,text:text+retained},projection:{source,hidden,
    text:projection.text.slice(0,first)+text+projection.text.slice(last)}};
}

export function replaceLiveSourceRange(value, range, text) {
  const projection=projectLiveSource(value);
  return replaceLiveProjectionRange(projection,{start:sourceOffsetToLive(projection,range?.start),
    end:sourceOffsetToLive(projection,range?.end??range?.start)},text);
}
