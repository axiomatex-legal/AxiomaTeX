import {wikiLinkRanges} from './core.mjs';
import {normalizeCallouts,remapCallouts} from './callouts.mjs';

/** Apply known non-overlapping replacements one at a time, from the end. A
 * single whole-document diff cannot distinguish untouched cards between edits. */
export function replaceCalloutRanges(source,callouts,replacements,{preserveIdentity=false}={}){
 let text=String(source??''),cards=normalizeCallouts(callouts,text),previous=text.length;
 for(const edit of [...replacements].sort((a,b)=>b.start-a.start)){
  if(!Number.isInteger(edit.start)||!Number.isInteger(edit.end)||edit.start<0||edit.end<edit.start||edit.end>previous||typeof edit.text!=='string')throw Error('Invalid callout source replacement.');
  previous=edit.start;
  const edits=preserveIdentity?refineCalloutReplacement(text,cards,edit):[edit];
  for(const part of edits.toReversed()){
   const next=text.slice(0,part.start)+part.text+text.slice(part.end);
   cards=preserveIdentity?retainEditedCallouts(text,next,cards,part):remapCallouts(text,next,cards,part);text=next;
  }
 }
 return {source:text,callouts:cards};
}

/** Preserve identity for deliberate source replacements, including changed or
 * temporarily incomplete delimiters. Empty/deleted ranges have no source left
 * to anchor. No parser result or global formula search decides card identity. */
function retainEditedCallouts(source,next,cards,edit){
 const {start,end,text}=edit,delta=text.length-(end-start),result=[];
 for(const card of cards){
  let first=card.start,last=card.end;
  if(end<=first){first+=delta;last+=delta;}
  else if(start<last){
   first=first<start?first:start;
   last=last>end?last+delta:start+text.length;
  }
  if(last>first)result.push({...card,start:first,end:last,source:next.slice(first,last)});
 }
 return normalizeCallouts(result,next);
}

/** A bounded Myers diff inside one selected replacement. Equal runs are local
 * provenance, never matches elsewhere in the note. Sparse edits in a broad
 * regex then leave intervening card delimiters and children untouched. */
function matchingRuns(before,after){
 const n=before.length,m=after.length,limit=Math.min(n+m,512),offset=limit+1;
 let row=new Int32Array(2*limit+3);row.fill(-1);row[offset+1]=0;
 const trace=[];let work=0;
 for(let distance=0;distance<=limit;distance++){
  trace.push(row.slice());
  for(let diagonal=-distance;diagonal<=distance;diagonal+=2){
   if(++work>2000000)return null;
   const at=offset+diagonal;
   let x=diagonal===-distance||diagonal!==distance&&row[at-1]<row[at+1]?row[at+1]:row[at-1]+1,y=x-diagonal;
   while(x<n&&y<m&&before[x]===after[y]){x++;y++;if(++work>2000000)return null;}
   row[at]=x;
   if(x<n||y<m)continue;
   const runs=[];x=n;y=m;
   for(let step=distance;step>=0;step--){
    const previous=trace[step],k=x-y,index=offset+k;
    const nextK=k===-step||k!==step&&previous[index-1]<previous[index+1]?k+1:k-1;
    const previousX=previous[offset+nextK],previousY=previousX-nextK,length=Math.min(x-previousX,y-previousY);
    if(length>0)runs.push({oldStart:x-length,newStart:y-length,length});
    x=previousX;y=previousY;
   }
   return runs.reverse();
  }
 }
 return null;
}

/** A regex match may contain unchanged children between modified paragraphs.
 * Keep those children as local, ordered anchors inside that exact match, then
 * edit only the gaps. Equal-count duplicates pair by their occurrence within
 * the match; they are never searched for elsewhere in the note. */
export function refineCalloutReplacement(source,cards,edit){
 const before=source.slice(edit.start,edit.end),after=edit.text,edits=[];
 const emit=(oldStart,oldEnd,newStart,newEnd)=>{
  if(oldStart!==oldEnd||newStart!==newEnd)edits.push({start:edit.start+oldStart,end:edit.start+oldEnd,text:after.slice(newStart,newEnd)});
 };
 const push=(oldStart,oldEnd,newStart,newEnd)=>{
  while(oldStart<oldEnd&&newStart<newEnd&&before[oldStart]===after[newStart]){oldStart++;newStart++;}
  while(oldEnd>oldStart&&newEnd>newStart&&before[oldEnd-1]===after[newEnd-1]){oldEnd--;newEnd--;}
  const runs=oldEnd>oldStart&&newEnd>newStart?matchingRuns(before.slice(oldStart,oldEnd),after.slice(newStart,newEnd)):null;
  if(!runs){emit(oldStart,oldEnd,newStart,newEnd);return;}
  let previousOld=oldStart,previousNew=newStart;
  for(const run of runs){emit(previousOld,oldStart+run.oldStart,previousNew,newStart+run.newStart);previousOld=oldStart+run.oldStart+run.length;previousNew=newStart+run.newStart+run.length;}
  emit(previousOld,oldEnd,previousNew,newEnd);
 };
 if(before===after)return edits;
 const occurrences=(text,needle)=>{const offsets=[];for(let at=text.indexOf(needle);at>=0;at=text.indexOf(needle,at+needle.length))offsets.push(at);return offsets;};
 const lookup=new Map(),anchors=[];let oldEnd=0,newEnd=0;
 for(const card of cards){
  if(card.start<edit.start||card.end>edit.end||card.start-edit.start<oldEnd)continue;
  let pair=lookup.get(card.source);
  if(!pair){pair={old:occurrences(before,card.source),next:occurrences(after,card.source)};lookup.set(card.source,pair);}
  if(pair.old.length!==pair.next.length)continue;
  const index=pair.old.indexOf(card.start-edit.start),at=pair.next[index];
  if(index<0||at<newEnd)continue;
  anchors.push({oldStart:card.start-edit.start,oldEnd:card.end-edit.start,newStart:at,newEnd:at+card.source.length});
  oldEnd=card.end-edit.start;newEnd=at+card.source.length;
 }
 let oldStart=0,newStart=0;
 for(const anchor of anchors){push(oldStart,anchor.oldStart,newStart,anchor.newStart);oldStart=anchor.oldEnd;newStart=anchor.newEnd;}
 push(oldStart,before.length,newStart,after.length);return edits;
}

/** Dialog edits are chronological and relative to the evolving card source.
 * Replay them against exact note offsets, retaining children between separate
 * edits to an outer card's introduction and conclusion. */
export function replaceCalloutContent(source,callouts,range,content,sourceEdits){
 const original=String(source??''),inserted=String(content??''),start=Number(range?.start),end=Number(range?.end);
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>original.length)throw Error('Invalid callout content range.');
 const next=original.slice(0,start)+inserted+original.slice(end);
 let body=original.slice(start,end),text=original,cards=normalizeCallouts(callouts,original),valid=Array.isArray(sourceEdits);
 for(const edit of valid?sourceEdits:[]) {
  if(!Number.isInteger(edit?.start)||!Number.isInteger(edit?.end)||edit.start<0||edit.end<edit.start||edit.end>body.length||typeof edit.text!=='string'){valid=false;break;}
  const exact={start:start+edit.start,end:start+edit.end,text:edit.text},changed=text.slice(0,exact.start)+exact.text+text.slice(exact.end);
  cards=remapCallouts(text,changed,cards,exact);text=changed;body=body.slice(0,edit.start)+edit.text+body.slice(edit.end);
 }
 return valid&&body===inserted&&text===next?{source:next,callouts:cards}:{source:next,callouts:remapCallouts(original,next,callouts)};
}

export function remapCalloutAttachments(note,mapping){
 const resolveMapped=raw=>{
  if(mapping.has(raw))return mapping.get(raw);
  if(/^figures\//i.test(raw)){
   const canonical='attachments/'+raw.slice(8),mapped=mapping.get(canonical);
   if(mapped&&mapped!==canonical&&/^attachments\//i.test(mapped))return raw.slice(0,8)+mapped.slice(12);
  }
  return raw;
 };
 const remap=record=>{
  const edits=[...String(record.source||'').matchAll(/(?:attachments|figures)\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi)]
   .map(match=>({start:match.index,end:match.index+match[0].length,raw:match[0],text:resolveMapped(match[0])}))
   .filter(edit=>edit.text!==edit.raw)
   .map(({start,end,text})=>({start,end,text}));
  return replaceCalloutRanges(record.source,record.callouts,edits);
 };
 const result={...note,...remap(note)};
 if(note.frameCallouts&&typeof note.frameCallouts==='object'){
  result.frameCallouts=Object.create(null);
  for(const [id,record]of Object.entries(note.frameCallouts))if(record&&typeof record.source==='string')result.frameCallouts[id]=remap(record);
 }
 return result;
}

/** Deletion Undo restores only the removed frame's cards. It cannot roll back
 * a newer title/icon/removal on a surviving frame in another editor. */
export function restoreDeletedFrameCallouts(current,previous,deletedId){
 const result=structuredClone(current||{});
 if(previous?.[deletedId])result[deletedId]=structuredClone(previous[deletedId]);else delete result[deletedId];
 return result;
}

export function applyCalloutEdits(note,edits,frameEdits={}){
 const result={...note,...replaceCalloutRanges(note.source,note.callouts,edits)};
 if(note.frameCallouts){result.frameCallouts=Object.create(null);for(const [id,record]of Object.entries(note.frameCallouts)){
  if(record&&typeof record.source==='string')result.frameCallouts[id]=replaceCalloutRanges(record.source,record.callouts,frameEdits[id]||[]);
 }}
 return result;
}
export function invertSourceEdits(edits){let delta=0;return [...edits].sort((a,b)=>a.start-b.start).map(edit=>{const start=edit.start+delta;delta+=edit.text.length-(edit.end-edit.start);return {start,end:start+edit.text.length,text:edit.before};});}

export function calloutLinkEdits(note,transform){
 const changes=source=>wikiLinkRanges(source).map(link=>{const before=source.slice(link.start,link.end);return {start:link.start,end:link.end,before,text:transform(before)};}).filter(edit=>edit.before!==edit.text);
 const edits=changes(note.source),frameEdits={};
 for(const [id,record]of Object.entries(note.frameCallouts||{}))if(typeof record?.source==='string')frameEdits[id]=changes(record.source);
 return {edits,frameEdits};
}
export function rewriteCalloutLinks(note,transform){const {edits,frameEdits}=calloutLinkEdits(note,transform);return applyCalloutEdits(note,edits,frameEdits);}
