import {embedRanges,expandEmbedsForPDF,mapExpandedRange,EMBED_LIMITS} from './embed-model.mjs';

/** Decorate the existing exact-source token tree; generated preview LaTeX is
 * separate from editable source and from the reference's persistent PDF choice. */
export function analyzeLiveEmbeds(parsed,source,{resolver,noteId,preamble='',layout}){
  if(!source.includes('![['))return parsed;
  const refs=embedRanges(source);if(!refs.length)return parsed;
  const renderTokens=[],expansions=[];let cardBudget=EMBED_LIMITS.count;
  const render=(token,expansion)=>{
    const context=token.renderContext||layout;
    const changed={...token,embedExpansion:expansion,renderSource:expansion.source,preamble:expansion.preamble,
      renderBaseKey:JSON.stringify(['embed',expansion.source,expansion.preamble]),
      renderKey:JSON.stringify(['embed',expansion.source,expansion.preamble,token.renderKey||context?.key||''])};
    expansions.push(expansion);
    renderTokens.push({...changed,source:changed.renderSource,type:token.type==='embed'?'callout-prose':token.type});
    return changed;
  };
  function visit(token){
    if(token.hidden)return [token];
    if(token.titleToken)renderTokens.push(token.titleToken);
    if(token.parts)return [{...token,parts:token.parts.flatMap(visit)}];
    const contained=refs.filter(ref=>ref.start>=token.start&&ref.end<=token.end);
    if(!contained.length){if(token.type!=='text'&&token.complete)renderTokens.push(token);return [token];}
    if(token.type!=='text'){
      const expansion=expandEmbedsForPDF(token.source,{resolver,noteId,preamble:token.preamble||preamble,preview:true});
      return [render(token,expansion)];
    }
    const result=[];let cursor=token.start;
    for(const ref of contained.slice(0,cardBudget)){
      cardBudget--;
      if(cursor<ref.start)result.push({...token,start:cursor,end:ref.start,source:source.slice(cursor,ref.start)});
      const resolved=resolver.resolve(ref,{fromNoteId:noteId}),expansion=expandEmbedsForPDF(ref.source,{resolver,noteId,preamble:token.preamble||preamble,preview:true,unboxedRoot:true});
      const embedded={...token,type:'embed',start:ref.start,end:ref.end,source:ref.source,complete:true,embed:ref,resolved,renderContext:layout,
        renderKey:JSON.stringify([ref.source,layout?.key||''])};
      result.push(render(embedded,expansion));cursor=ref.end;
    }
    if(cursor<token.end)result.push({...token,start:cursor,end:token.end,source:source.slice(cursor,token.end)});
    return result;
  }
  return {...parsed,tokens:parsed.tokens.flatMap(visit),renderTokens,embedExpansions:expansions};
}

/** A compiled fragment containing an embed still has exact host-source glyphs.
 * Preserve their measured rectangles and translate only the source spans using
 * the existing expansion provenance. Generated pixels belong to the original
 * embed reference; they never become editable text in the containing note. */
export function mapLiveEmbedCursorMap(token,cursorMap){
  if(!token?.renderSource)return cursorMap;
  const sourceMap=token.embedExpansion?.sourceMap;
  if(!Array.isArray(cursorMap)||!Array.isArray(sourceMap)||!sourceMap.length)return null;
  const length=String(token.source??'').length,expandedLength=token.renderSource.length;
  const result=[];
  for(const glyph of cursorMap){
    if(!Number.isInteger(glyph.start)||!Number.isInteger(glyph.end)||glyph.start<0||glyph.end<=glyph.start||glyph.end>expandedLength)continue;
    const mapped=mapExpandedRange(sourceMap,glyph);
    if(!Number.isInteger(mapped.start)||!Number.isInteger(mapped.end)||mapped.start<0||mapped.end<=mapped.start||mapped.end>length)continue;
    result.push({...glyph,start:mapped.start,end:mapped.end,...(mapped.generated?{generated:true}:{})});
  }
  return result;
}
