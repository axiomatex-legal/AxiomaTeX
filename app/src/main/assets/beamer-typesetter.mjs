/** Actual offline PDFLaTeX Beamer compilation and frame/overlay page mapping. */
import {parseBeamerDeck,manageBeamerDeck,beamerFragileSource,stripBeamerSettings,beamerClassDeclaration} from './beamer-model.mjs';
import {BEAMER_FRAME_FONT_PREAMBLE} from './beamer-frame-font.mjs';
import {instrumentNavigation,navigationSyntaxSupported,NAVIGATION_PREAMBLE} from './pdf-navigation.mjs';
import {documentIdentityPreamble,resolveDocumentIdentity,stripDocumentIdentityPreamble,documentIdentityPreambleSpans} from './document-identity.mjs';
import {defaultTheorems,defaultTheoremCounter} from './layout.mjs';
import {extractLatexContext,extractDocumentBody,renderWikiLinksToLatex,packageOptionPreamble,scanLatex,wikiLinkRanges} from './core.mjs';
import {explicitPackages} from './package-preamble.mjs';
import {prepareNoteResources,inferMissingPackage,sameResourceContent,onNoteResourcesInvalidated} from './note-resources.mjs';
import {knownAttachmentDigest} from './tex/attachments.mjs';
import {immutableTeXDigest} from './tex/resources.mjs';
import {beamerTexResources} from './bundled-tex-resources.mjs';
import {expandEmbedsForPDF,mapExpandedRange} from './embed-model.mjs';
import {sourceLimitError} from './document-limits.mjs';
import {REHEARSAL_LIMITS} from './beamer-rehearsal-model.mjs';
export {beamerTexResources};
export const getBeamerResources=beamerTexResources;

const beamerDeckCache=new Map();
const BEAMER_CACHE_MAX_ENTRIES=12;
const BEAMER_CACHE_MAX_BYTES=24*1024*1024;
let beamerDeckCacheBytes=0;
export function invalidateBeamerCompileCache(){beamerDeckCache.clear();beamerDeckCacheBytes=0;}
onNoteResourcesInvalidated(invalidateBeamerCompileCache);
function beamerBytesDigest(data){
 if(typeof data==='string'){let h=2166136261;for(let i=0;i<data.length;i++){h^=data.charCodeAt(i);h=Math.imul(h,16777619);}return 's:'+data.length+':'+(h>>>0).toString(16);}
 const u8=data instanceof Uint8Array?data:(data instanceof ArrayBuffer?new Uint8Array(data):null);
 if(!u8)return '0';
 const known=immutableTeXDigest(u8)||knownAttachmentDigest(u8);
 if(known)return known;
 let h=2166136261;for(let i=0;i<u8.length;i++){h^=u8[i];h=Math.imul(h,16777619);}
 return 'b:'+u8.length+':'+(h>>>0).toString(16);
}
function normalizeBeamerCacheSource(plainSource,frames){
 let normalized=String(plainSource||'').replace(/(AXIOMATEX FRAME (?:BODY|END) )frame-[a-zA-Z0-9-]+/g,'$1frame-__GUARD__');
 if(Array.isArray(frames)){
  for(let i=0;i<frames.length;i++){
   const id=frames[i]?.id;
   if(id)normalized=normalized.split(id).join('frame-__POS_'+i+'__');
  }
 }
 return normalized;
}
function beamerDeckCacheKey(plainSource,frames,fontFamily,files,projectResources){
 const fSig=Object.keys(files||{}).sort().map(k=>k+'='+beamerBytesDigest(files[k]));
 const pSig=(projectResources||[]).map(r=>(r.path||'')+'='+(r.sha256||beamerBytesDigest(r.bytes||r.base64||''))).sort();
 return JSON.stringify([normalizeBeamerCacheSource(plainSource,frames),fontFamily||'',fSig,pSig]);
}
function putBeamerDeckCache(key,entry){
 const bytes=entry?.pdf?.byteLength||0;
 if(!bytes||bytes>BEAMER_CACHE_MAX_BYTES)return;
 const existing=beamerDeckCache.get(key);
 if(existing){beamerDeckCacheBytes-=existing._cacheBytes||0;beamerDeckCache.delete(key);}
 while(beamerDeckCache.size>=BEAMER_CACHE_MAX_ENTRIES||beamerDeckCacheBytes+bytes>BEAMER_CACHE_MAX_BYTES){
  const oldestKey=beamerDeckCache.keys().next().value;
  const oldest=beamerDeckCache.get(oldestKey);
  if(!oldest)break;
  beamerDeckCacheBytes-=oldest._cacheBytes||0;
  beamerDeckCache.delete(oldestKey);
 }
 beamerDeckCache.set(key,{...entry,_cacheBytes:bytes});
 beamerDeckCacheBytes+=bytes;
}

const beamerLivePreambleCache=new Map();
/** Presentation source is not rewritten. beamerarticle interprets normal Beamer
 * blocks, columns and overlay commands in a separate article fragment context.
 * Slide layout directives stay out of Live's transparent equation canvases. */
export function getBeamerLivePreamble(value,extraPreamble=''){
 const rawValue=String(value??''),rawExtra=String(extraPreamble??'');
 const cacheKey=rawValue+'\0'+rawExtra;
 const cached=beamerLivePreambleCache.get(cacheKey);
 if(cached!==undefined){
  beamerLivePreambleCache.delete(cacheKey);
  beamerLivePreambleCache.set(cacheKey,cached);
  return cached;
 }
 extraPreamble=stripDocumentIdentityPreamble(rawExtra);
 let source=rawValue;if(!extractDocumentBody(source).isFullDocument)source='\\documentclass{beamer}\n'+source+'\n\\begin{document}\n\\end{document}';
 let context=extractLatexContext(source).preamble;
 context=stripDocumentIdentityPreamble(stripBeamerSettings(context));
 // Beamer normally provides the theorem counter before user declarations.
 // Recreate that ordering in article previews, while respecting user-defined
 // theorem environments (e.g. proposition sharing the theorem counter).
 const out='\\IfFileExists{sansmathaccent.map}{\\pdfmapfile{+sansmathaccent.map}}{}\n\\usepackage[notheorems,hyperref]{beamerarticle}\n'+defaultTheorems(context+'\n'+extraPreamble,true)+'\n'+context+'\n'+extraPreamble+'\n';
 if(beamerLivePreambleCache.size>=16)beamerLivePreambleCache.delete(beamerLivePreambleCache.keys().next().value);
 beamerLivePreambleCache.set(cacheKey,out);
 return out;
}
const MAP_PREAMBLE=String.raw`
% Internal page/frame map, only in the compilation copy.
\newcount\AxiomaTeXSlidePage
\AxiomaTeXSlidePage=0
\gdef\AxiomaTeXCurrentFrame{none}
\AddToHook{shipout/before}{\global\advance\AxiomaTeXSlidePage by1\typeout{AXIOMATEX-SLIDE:\the\AxiomaTeXSlidePage:\AxiomaTeXCurrentFrame}}
`;
// Provenance tracks the original input line through compilation-only edits.
// Positive values are deck lines, negative values are extra-preamble lines,
// and zero is generated code. Fragile insertion never introduces a newline.
function lineOrigins(text,sign=1){const origins=new Int32Array(text.length);let line=1;for(let i=0;i<text.length;i++){origins[i]=sign*line;if(text[i]==='\n')line++;}return {text,origins};}
function editMapped(input,edits){
 const sorted=[...edits].sort((a,b)=>a.at-b.at),chunks=[],origins=[];let cursor=0,size=0;
 for(const edit of sorted){const prefix=input.text.slice(cursor,edit.at),text=edit.text||'';chunks.push(prefix,text);origins.push(input.origins.subarray(cursor,edit.at),edit.origins||new Int32Array(text.length));size+=prefix.length+text.length;cursor=edit.end??edit.at;}
 chunks.push(input.text.slice(cursor));origins.push(input.origins.subarray(cursor));size+=input.text.length-cursor;
 const map=new Int32Array(size);let at=0;for(const row of origins){map.set(row,at);at+=row.length;}return {text:chunks.join(''),origins:map};
}
function stripIdentityMapped(input){return editMapped(input,documentIdentityPreambleSpans(input.text).map(span=>({at:span.start,end:span.end,text:''})));}
function expandMapped(input,expansion){
 if(!expansion?.edits?.length)return input;
 return editMapped(input,expansion.edits.map(edit=>({at:edit.start,end:edit.end,text:edit.replacement,origins:new Int32Array(edit.replacement.length).fill(input.origins[edit.start]||0)})));
}
// Fragile only inserts an option in the frame header. Keep the existing body
// provenance, including the host-reference line of generated embedded text.
function fragileMapped(input,metadata){
 const before=parseBeamerDeck(input.text,metadata),safe=beamerFragileSource(input.text,metadata);
 if(safe.source===input.text)return {mapped:input,beamer:safe.beamer};
 const after=parseBeamerDeck(safe.source,safe.beamer),edits=[];
 for(const frame of before.frames){
  const next=after.frames.find(row=>row.id===frame.id);if(!next)continue;
  const oldHeader=input.text.slice(frame.start,frame.bodyStart),newHeader=safe.source.slice(next.start,next.bodyStart);if(oldHeader===newHeader)continue;
  let at=0;while(at<oldHeader.length&&oldHeader[at]===newHeader[at])at++;
  const added=newHeader.slice(at,at+newHeader.length-oldHeader.length);
  if(oldHeader.slice(0,at)+added+oldHeader.slice(at)!==newHeader)throw Error('The slide header could not be mapped safely.');
  edits.push({at:frame.start+at,text:added,origins:new Int32Array(added.length).fill(input.origins[frame.start+at]||0)});
 }
 const mapped=editMapped(input,edits);if(mapped.text!==safe.source)throw Error('The presentation changed while preparing its slide headers.');
 return {mapped,beamer:safe.beamer};
}
function renderMapped(input){
 const edits=wikiLinkRanges(input.text).map(link=>{const text=renderWikiLinksToLatex(input.text.slice(link.start,link.end)),from=input.origins.subarray(link.start,link.end),origin=from[0];return {at:link.start,end:link.end,text,origins:new Int32Array(text.length).fill(origin&&from.every(value=>value===origin)?origin:0)};});
 return editMapped(input,edits);
}
function diagnosticLines(input){
 const lines=[null];let provenance=new Set(),generated=false;
 function finish(){const [origin]=provenance;lines.push(provenance.size===1&&!generated?{kind:origin>0?'deck':'preamble',line:Math.abs(origin)}:null);provenance=new Set();generated=false;}
 for(let i=0;i<input.text.length;i++){if(input.text[i]==='\n'){finish();continue;}if(/\s/.test(input.text[i]))continue;if(input.origins[i])provenance.add(input.origins[i]);else generated=true;}finish();return lines;
}
function lineRange(source,line){let start=0;for(let n=1;n<line;n++){const next=source.indexOf('\n',start);if(next<0)return null;start=next+1;}let end=source.indexOf('\n',start);if(end<0)end=source.length;return {start,end};}
function lineAt(source,offset){return source.slice(0,Math.max(0,offset)).split('\n').length;}
function frameLocation(parsed,frame,offset,{message='',compiledLine=null}={}){
 const frameLine=lineAt(frame.body,offset),range=lineRange(frame.body,frameLine);
 return {kind:'frame',reliable:true,frameId:frame.id,frameLine,line:frameLine,deckLine:lineAt(parsed.source,frame.bodyStart+offset),...range,source:frame.body,deckSource:parsed.source,compiledLine,message,label:'Slide '+(frame.index+1)+', line '+frameLine};
}
function inputAtError(prefix){
 const stack=[];
 for(let at=0;at<prefix.length;at++){
  if(prefix[at]==='('){const match=prefix.slice(at+1).match(/^([^()\s]+\.(?:tex|sty|cls|clo|def|cfg|fd|aux|vrb|toc|nav|snm|out))(?:[\s)]|$)/);stack.push(match?.[1]||null);}
  else if(prefix[at]===')')stack.pop();
 }
 return stack.findLast(Boolean)||null;
}
/** A buffered Beamer frame usually reports only its closing command. In that
 * case the frame is known, but inventing a body line would mislead the user. */
export function beamerErrorLocation(log,compiled){
 const text=String(log||''),first=text.search(/^!\s/m),after=first<0?text:text.slice(first),reported=after.match(/^l\.(\d+)\s*(.*)$/m),compiledLine=reported?Number(reported[1]):null;
 const parsed=compiled?.diagnosticMap?.parsed;if(!parsed)return null;
 const frameId=[...(first<0?text:text.slice(0,first)).matchAll(/AXIOMATEX-FRAME:(frame-[a-zA-Z0-9-]+)/g)].at(-1)?.[1];
 const frame=parsed.frames.find(frame=>frame.id===frameId),file=inputAtError(first<0?text:text.slice(0,first));
 const fallback=()=>frame?{kind:'frame',reliable:false,frameId:frame.id,compiledLine,deckSource:parsed.source,label:'Slide '+(frame.index+1)+' · exact body line unavailable'}:compiledLine?{kind:'generated',reliable:false,compiledLine,file,deckSource:parsed.source,label:(file&&!/(?:^|\/)main\.tex$/.test(file)?file+' line '+compiledLine:'Compiler line '+compiledLine)+' · source line unavailable'}:null;
 if(!reported||!/(?:^|\/)main\.tex$/.test(file||'')||/\\(?:end\s*\{frame\}|begin\s*\{document\})/.test(reported[2]))return fallback();
 const mapped=compiled.diagnosticMap.lines[compiledLine];if(!mapped)return fallback();
 if(mapped.kind==='preamble'){const source=compiled.diagnosticMap.preamble,range=lineRange(source,mapped.line);return range?{kind:'preamble',reliable:true,line:mapped.line,...range,source,deckSource:parsed.source,compiledLine,label:'Additional preamble, line '+mapped.line}:fallback();}
 const range=lineRange(parsed.source,mapped.line);if(!range)return fallback();
 const owner=parsed.frames.find(frame=>range.start>=frame.bodyStart&&range.end<=frame.bodyEnd);
 if(owner)return frameLocation(parsed,owner,range.start-owner.bodyStart,{compiledLine});
 // Header, title, and normal preamble failures can still identify an exact
 // editable Deck source line even when no frame-body line applies.
 return {kind:'deck',reliable:true,line:mapped.line,deckLine:mapped.line,...range,source:parsed.source,deckSource:parsed.source,compiledLine,label:'Deck source, line '+mapped.line};
}
function resolveManagedForCompile(source,metadata,title){
 const raw=String(source??''),candidate=manageBeamerDeck(raw,metadata||{},{title});
 if(candidate.changed&&sourceLimitError(candidate.source)){
  const rawParsed=parseBeamerDeck(raw,metadata||{});
  if(rawParsed.isBeamer)return {source:raw,beamer:rawParsed.beamer,changed:false};
 }
 return candidate;
}
export function beamerCompileSource(note,{extraPreamble='',mapFrames=true,mapSource=mapFrames,embedResolver,embedExpansion}={}){
 const managed=resolveManagedForCompile(note.source,note.beamer,note.title),originalParsed=parseBeamerDeck(managed.source,managed.beamer);
 if(embedExpansion?.originalSource!==undefined&&embedExpansion.originalSource!==managed.source)throw Error('The presentation changed while its embeds were being prepared.');
 const expansion=embedExpansion||(embedResolver?expandEmbedsForPDF(managed.source,{resolver:embedResolver,noteId:note.id,preamble:extraPreamble}):null);
 const expanded=expandMapped(lineOrigins(managed.source),expansion),expandedParsed=parseBeamerDeck(expanded.text,managed.beamer),safe=fragileMapped(expanded,managed.beamer);
 const base=stripIdentityMapped(safe.mapped),originalExtra=String(expansion?.originalPreamble??extraPreamble??''),expandedExtra=String(expansion?.preamble??extraPreamble??'');
 let extraInput=lineOrigins(originalExtra,-1);
 if(expandedExtra!==originalExtra)extraInput=expandedExtra.startsWith(originalExtra)?editMapped(extraInput,[{at:originalExtra.length,text:expandedExtra.slice(originalExtra.length)}]):{text:expandedExtra,origins:new Int32Array(expandedExtra.length)};
 const extra=stripIdentityMapped(extraInput),parsed=parseBeamerDeck(base.text,safe.beamer),source=parsed.source,edits=[],markedEdits=[],entries=[],frames={};
 // Keep author declarations in their exact order. The class is already loaded
 // before the user's preamble. Insert immediately after the parsed class so
 // author makeatletter/theoremstyle and declaration order remain untouched.
 const theoremPrerequisites=defaultTheoremCounter(parsed.preamble+'\n'+extra.text);
 if(theoremPrerequisites){
  const declaration=beamerClassDeclaration(parsed.preamble);
  if(declaration)edits.push({at:declaration.end,text:'\n'+theoremPrerequisites+'\n'});
 }
 if(mapFrames)for(const f of parsed.frames){edits.push({at:f.start,text:'\n\\gdef\\AxiomaTeXCurrentFrame{'+f.id+'}\n\\typeout{AXIOMATEX-FRAME:'+f.id+'}\n'});edits.push({at:f.end,text:'\n\\gdef\\AxiomaTeXCurrentFrame{none}\n'});}
 // Frame bodies retain their own UTF-16 offsets: the editor never exposes the
 // generated frame/document wrappers. IDs survive reordering and duplication.
 // Do not instrument a deck that changes catcodes anywhere in its preamble.
 if(mapSource&&navigationSyntaxSupported(source+'\n'+extra.text))for(const frame of parsed.frames){
  const original=originalParsed.frames.find(row=>row.id===frame.id),expandedFrame=expandedParsed.frames.find(row=>row.id===frame.id);
  // Generated boxes have their own paragraph and grouping rules. Inserting
  // word markers in them can change Beamer geometry; only host prose is mapped.
  const opaqueRanges=expandedFrame?(expansion?.sourceMap||[]).filter(row=>row.generated&&row.expandedStart<expandedFrame.bodyEnd&&row.expandedEnd>expandedFrame.bodyStart).map(row=>({start:Math.max(0,row.expandedStart-expandedFrame.bodyStart),end:Math.min(frame.body.length,row.expandedEnd-expandedFrame.bodyStart)})):[];
  const mapped=instrumentNavigation(frame.body,{beamer:true,idOffset:entries.length,preamble:parsed.preamble+'\n'+extra.text,opaqueRanges});
  frames[frame.id]={source:original?.body??frame.body};
  if(!mapped.available)continue;
  entries.push(...mapped.entries.map(entry=>{
   if(!expansion?.edits?.length||!original||!expandedFrame)return {...entry,frameId:frame.id};
   const range=mapExpandedRange(expansion.sourceMap,{start:expandedFrame.bodyStart+entry.start,end:expandedFrame.bodyStart+entry.end});
   return {...entry,frameId:frame.id,start:Math.max(0,range.start-original.bodyStart),end:Math.min(original.body.length,range.end-original.bodyStart),...(range.generated?{kind:'command',exact:false,embedded:true}:{})};
  }).filter(entry=>entry.end>entry.start));
  markedEdits.push({at:frame.bodyStart,end:frame.bodyEnd,text:mapped.source});
 }
 const before='\n\\IfFileExists{sansmathaccent.map}{\\pdfmapfile{+sansmathaccent.map}}{}\n',after='\n'+documentIdentityPreamble(resolveDocumentIdentity(note),{title:note.title,paperColor:parsed.settings.paperColor,includeAuthor:false})+'\n'+(parsed.frames.some(f=>f.fontSize)?BEAMER_FRAME_FONT_PREAMBLE:'')+(mapFrames?MAP_PREAMBLE:'')+'\n';
 const insertion=before+extra.text+after,insertionOrigins=new Int32Array(insertion.length);insertionOrigins.set(extra.origins,before.length);
 edits.push({at:parsed.preamble.length,text:insertion,origins:insertionOrigins});
 const apply=changes=>editMapped(base,changes).text;
 const packageOptions=[packageOptionPreamble(source),packageOptionPreamble(extra.text)].filter(Boolean).join('\n');
 const render=value=>renderWikiLinksToLatex((packageOptions?packageOptions+'\n':'')+value);
 let plainMapped=editMapped(base,edits);if(packageOptions)plainMapped=editMapped(plainMapped,[{at:0,text:packageOptions+'\n'}]);plainMapped=renderMapped(plainMapped);const plain=plainMapped.text;
 const sourceMap=entries.length?{source:managed.source,entries,frames}:null;
 if(sourceMap)markedEdits.push({at:parsed.preamble.length,text:'\n'+NAVIGATION_PREAMBLE+'\n'});
 return {source:plain,plain,tex:sourceMap?render(apply([...edits,...markedEdits])):plain,sourceMap,parsed,embedExpansion:expansion,diagnosticMap:{source:managed.source,preamble:originalExtra,parsed:originalParsed,lines:diagnosticLines(plainMapped)}};
}
export function beamerPageMap(log,frames=[]){const ids=new Set(frames.map(f=>f.id)),pages=[];for(const match of String(log).matchAll(/AXIOMATEX-SLIDE:(\d+):([a-zA-Z0-9-]+)/g)){const n=Number(match[1]);if(n>=1&&n<=REHEARSAL_LIMITS.pages)pages[n-1]=ids.has(match[2])?match[2]:null;}for(let i=0;i<pages.length;i++)if(!pages[i])pages[i]=null;return pages;}
export async function compileBeamerDeck(renderer,note,{files,native=globalThis.Native,extraPreamble='',providedResources:projectResources=[],isCurrent=()=>true,embedResolver,embedExpansion,incrementalKey,includeNavigation=true,onDocumentReady,onProgress,useCache=true}={}){
 const managed=resolveManagedForCompile(note?.source||'',note?.beamer||{},note?.title),source=managed.source,metadata=managed.beamer,parsed=parseBeamerDeck(source,metadata);
 for(const frame of parsed.frames){const check=scanLatex(frame.body);if(!check.complete){const problem=check.errors?.[0],errorLocation=problem&&Number.isInteger(problem.start)?frameLocation(parsed,frame,problem.start,{message:problem.message}):null;return {status:-253,pdf:null,log:'! Slide '+(frame.index+1)+' ('+frame.title+')'+(errorLocation?', line '+errorLocation.frameLine:'')+': '+(check.reason||'Finish the expression in this slide.')+'\nYour slide tabs and document structure are safe.',errorFrameId:frame.id,errorLocation,pageFrames:[],source,beamer:parsed.beamer};}}
 const compiled=beamerCompileSource({...note,source,beamer:metadata},{extraPreamble,mapSource:includeNavigation,embedResolver,embedExpansion});
 const currentFrameIds=compiled.parsed.frames.map(f=>f.id);
 const frameIdsKey=JSON.stringify(currentFrameIds);
 const cacheKey=useCache?beamerDeckCacheKey(compiled.plain,compiled.parsed.frames,parsed.settings.fontFamily,files,projectResources):'';
 if(cacheKey&&beamerDeckCache.has(cacheKey)){
  const cached=beamerDeckCache.get(cacheKey);
  const sameIds=Array.isArray(cached._frameIds)&&cached._frameIds.length===currentFrameIds.length&&cached._frameIds.every((id,idx)=>id===currentFrameIds[idx]);
  const navEntry=cached._navByFrameIds?.get(frameIdsKey)||(sameIds&&(cached.navigation||cached.navigationError)?{navigation:cached.navigation||null,navigationError:cached.navigationError||''}:null);
  if(!includeNavigation||navEntry){
   beamerDeckCache.delete(cacheKey);beamerDeckCache.set(cacheKey,cached);
   const pageFrames=Array.isArray(cached._pageFrameIndices)
    ? cached._pageFrameIndices.map(idx=>idx>=0&&idx<currentFrameIds.length?currentFrameIds[idx]:null)
    : cached.pageFrames;
   const framePages={};pageFrames.forEach((id,i)=>{if(id)(framePages[id]??=[]).push(i+1);});
   const hit={...cached,pageFrames,framePages,navigation:navEntry?.navigation||null,navigationError:navEntry?.navigationError||'',
    metrics:{...(cached.metrics||{}),cacheHit:true},beamer:parsed.beamer,source,diagnostics:parsed.diagnostics,embedExpansion:compiled.embedExpansion,cached:true,
    _navContext:cached.pdf?{note:{...note,source,beamer:metadata},extraPreamble,embedResolver,embedExpansion:compiled.embedExpansion,files,texResources:cached._mergedResources||[],incrementalKey,cacheKey,frameIds:currentFrameIds}:null};
   if(onDocumentReady&&hit.pdf){try{await Promise.resolve(onDocumentReady(hit));}catch{}}
   return hit;
  }
 }
 const baseBeamer=await beamerTexResources();
 const providedResources=projectResources.length?[...baseBeamer,...projectResources]:baseBeamer;
 const bundledNames=new Set(providedResources.map(f=>f.path.split('/').at(-1)).filter(n=>n.endsWith('.sty')).map(n=>n.slice(0,-4)));
 const originalNames=explicitPackages(compiled.plain,compiled.embedExpansion?.preamble??extraPreamble),inferred=new Set();let result,resourceResult,mergedResources=[];
 const buildPageData=log=>{const pageFrames=beamerPageMap(log,parsed.frames),framePages={};pageFrames.forEach((id,i)=>{if(id)(framePages[id]??=[]).push(i+1);});return {pageFrames,framePages};};
 for(let attempt=0;attempt<7;attempt++){
  if(!isCurrent())return {status:-254,pdf:null,log:'The presentation changed before compilation finished.',stale:true,pageFrames:[]};
  resourceResult=await prepareNoteResources([...originalNames,...inferred].filter(n=>!bundledNames.has(n)),parsed.settings.fontFamily,{native,providedResources});
  // prepareNoteResources already merges providedResources + installed packages +
  // fonts via sameResourceContent; avoid re-iterating 500+ Beamer files twice!
  if(resourceResult.texResources.length>=providedResources.length&&(!projectResources.length&&resourceResult.texResources.length===baseBeamer.length)){
   mergedResources=baseBeamer;
  }else if(resourceResult.texResources.length>=providedResources.length){
   mergedResources=resourceResult.texResources;
  }else{
   const merged=new Map();for(const f of [...providedResources,...resourceResult.texResources]){const old=merged.get(f.path);if(old&&!sameResourceContent(old,f))throw new Error('Conflicting Beamer TeX resources: '+f.path);merged.set(f.path,f);}
   mergedResources=[...merged.values()];
  }
  result=await renderer.document({plain:compiled.plain,tex:compiled.tex,sourceMap:compiled.sourceMap},{
   files,texResources:mergedResources,timeoutMs:90000,includeNavigation,isCurrent,
   ...(incrementalKey?{incrementalKey}:{}),
   ...(onDocumentReady?{onDocumentReady:ready=>{
    if(!isCurrent()||ready?.status!==0||!ready?.pdf)return;
    const {pageFrames,framePages}=buildPageData(ready.log);
    onDocumentReady({...ready,pageFrames,framePages,beamer:parsed.beamer,packageResult:resourceResult?.packageResult,source,diagnostics:parsed.diagnostics,embedExpansion:compiled.embedExpansion});
   }}:{}),
   ...(onProgress?{onProgress}:{})
  });
  const missing=inferMissingPackage(result.log);if(result.status===0||!missing||inferred.has(missing)||bundledNames.has(missing)||originalNames.includes(missing))break;inferred.add(missing);
 }
 const {pageFrames,framePages}=buildPageData(result?.log);
 const lastFrame=[...String(result?.log||'').matchAll(/AXIOMATEX-FRAME:(frame-[a-zA-Z0-9-]+)/g)].at(-1)?.[1],errorLocation=result?.status!==0?beamerErrorLocation(result?.log,compiled):null;
 const errorFrameId=errorLocation?.kind==='frame'?errorLocation.frameId:errorLocation?.reliable?null:parsed.frames.some(f=>f.id===lastFrame)?lastFrame:null;
 const finalOut={...result,pageFrames,framePages,errorFrameId,errorLocation,beamer:parsed.beamer,packageResult:resourceResult?.packageResult,source,diagnostics:parsed.diagnostics,embedExpansion:compiled.embedExpansion,
  _navContext:result?.status===0&&result?.pdf?{note:{...note,source,beamer:metadata},extraPreamble,embedResolver,embedExpansion:compiled.embedExpansion,files,texResources:mergedResources,incrementalKey,cacheKey,frameIds:currentFrameIds}:null};
 if(cacheKey&&result?.status===0&&result?.pdf){
  const frameIdxById=new Map(currentFrameIds.map((id,idx)=>[id,idx]));
  const pageFrameIndices=pageFrames.map(id=>id&&frameIdxById.has(id)?frameIdxById.get(id):-1);
  const navByFrameIds=new Map();
  if(result.navigation||result.navigationError){
   navByFrameIds.set(frameIdsKey,{navigation:result.navigation||null,navigationError:result.navigationError||''});
  }
  putBeamerDeckCache(cacheKey,{...result,pageFrames,framePages,_frameIds:currentFrameIds,_navByFrameIds:navByFrameIds,_pageFrameIndices:pageFrameIndices,errorFrameId:null,errorLocation:null,packageResult:resourceResult?.packageResult,_mergedResources:mergedResources});
 }
 return finalOut;
}
export async function verifyBeamerDeckNavigation(renderer,plainResult,{isCurrent=()=>true,onProgress}={}){
 const ctx=plainResult?._navContext;
 if(!ctx||!isCurrent()||plainResult?.status!==0||!plainResult?.pdf)return plainResult;
 const marked=beamerCompileSource(ctx.note,{extraPreamble:ctx.extraPreamble,mapSource:true,embedResolver:ctx.embedResolver,embedExpansion:ctx.embedExpansion});
 if(!isCurrent()||!marked.sourceMap)return plainResult;
 const verified=await renderer.verifyNavigation({plain:marked.plain,tex:marked.tex,sourceMap:marked.sourceMap},plainResult,{
  files:ctx.files,texResources:ctx.texResources,timeoutMs:90000,incrementalKey:ctx.incrementalKey,isCurrent,onProgress
 });
 if(ctx.cacheKey&&beamerDeckCache.has(ctx.cacheKey)&&verified?.status===0){
  const cur=beamerDeckCache.get(ctx.cacheKey);
  if(cur&&cur.pdf===verified.pdf){
   const navValue={navigation:verified.navigation||null,navigationError:verified.navigationError||''};
   const ctxFrameIds=Array.isArray(ctx.frameIds)?ctx.frameIds:marked.parsed.frames.map(f=>f.id);
   const ctxKey=JSON.stringify(ctxFrameIds);
   if(!(cur._navByFrameIds instanceof Map))cur._navByFrameIds=new Map();
   if(cur._navByFrameIds.has(ctxKey))cur._navByFrameIds.delete(ctxKey);
   else if(cur._navByFrameIds.size>=4)cur._navByFrameIds.delete(cur._navByFrameIds.keys().next().value);
   cur._navByFrameIds.set(ctxKey,navValue);
   const sameAsPrimary=Array.isArray(cur._frameIds)&&cur._frameIds.length===ctxFrameIds.length&&cur._frameIds.every((id,idx)=>id===ctxFrameIds[idx]);
   if(sameAsPrimary){cur.navigation=navValue.navigation;cur.navigationError=navValue.navigationError;}
  }
 }
 return verified;
}
