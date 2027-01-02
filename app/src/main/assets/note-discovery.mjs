import {wikiLinkRanges,splitWikiReference} from './core.mjs';
import {parseBeamerDeck} from './beamer-model.mjs';

const key=value=>String(value??'').trim().normalize('NFC').toLowerCase();
const text=value=>typeof value==='string'?value:'';

/** A local change detector, not a security checksum. Offsets use editor UTF-16. */
export function discoverySourceKey(value) {
  const source=text(value);let a=2166136261,b=5381;
  for(let i=0;i<source.length;i++){const c=source.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;}
  return source.length+':'+(a>>>0).toString(16)+':'+(b>>>0).toString(16);
}

/** Fold accents and case while retaining exact original source coordinates. */
function folded(value) {
  const source=text(value),changes=[];let output='',cursor=0;
  // Normal ASCII runs keep their offsets, so store only the exceptional spans.
  // This avoids two per-character number arrays for every note in a large vault.
  for(const match of source.matchAll(/\s+|[^\x00-\x7f]/gu)){
    output+=source.slice(cursor,match.index).toLowerCase();const char=match[0],part=/^\s/u.test(char)?' ':char.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
    if(part.length!==char.length)changes.push({start:output.length,end:output.length+part.length,sourceStart:match.index,sourceEnd:match.index+char.length});
    output+=part;cursor=match.index+char.length;
  }
  output+=source.slice(cursor).toLowerCase();return {text:output,changes};
}
function originalOffset(fold,offset,isEnd=false) {
  let low=0,high=fold.changes.length;
  while(low<high){const mid=(low+high)>>>1,event=fold.changes[mid],before=isEnd?event.start<offset||event.start===offset&&event.end===offset:event.start<=offset;if(before)low=mid+1;else high=mid;}
  const event=fold.changes[low-1];if(!event)return offset;
  if(offset<event.end||isEnd&&offset===event.end)return isEnd?event.sourceEnd:event.sourceStart;
  return offset+event.sourceEnd-event.end;
}

export function parseNoteSearchQuery(value) {
  const query=text(value).trim().slice(0,500),terms=[];
  for(const match of query.matchAll(/"([^"]+)"|(\S+)/g)){
    const term=folded(match[1]??match[2]).text.trim();
    if(term&&!terms.includes(term))terms.push(term);
  }
  return terms.slice(0,20);
}

function findRanges(fold,terms,limit=80) {
  const found=[];
  for(const term of terms){let at=0,count=0;while(count++<limit&&(at=fold.text.indexOf(term,at))!==-1){found.push({start:originalOffset(fold,at),end:originalOffset(fold,at+term.length,true)});at+=Math.max(1,term.length);}}
  found.sort((a,b)=>a.start-b.start||a.end-b.end);
  const merged=[];for(const range of found){const prior=merged.at(-1);if(prior&&range.start<=prior.end)prior.end=Math.max(prior.end,range.end);else merged.push({...range});}return merged;
}

export function discoverySnippet(source,start,end,{radius=85,terms=[]}={}) {
  source=text(source);const left=Math.max(0,start-radius),right=Math.min(source.length,Math.max(end,start+1)+radius);
  const value=source.slice(left,right),ranges=terms.length?findRanges(folded(value),terms):[{start:start-left,end:Math.max(start+1,end)-left}];
  return {text:value,ranges,before:left>0,after:right<source.length};
}

function noteEntries(note) {
  if(note.kind==='beamer'||!['annotation','pdf','render'].includes(note.kind)&&text(note.source).includes('\\documentclass')){
    const deck=parseBeamerDeck(note.source,note.beamer);
    if((deck.isBeamer||note.kind==='beamer')&&deck.frames.length)return deck.frames.map(frame=>({noteId:note.id,noteTitle:note.title,frameId:frame.id,
      frameIndex:frame.index,title:note.title+' · '+(frame.title||'Slide '+(frame.index+1)),source:frame.body,kind:'beamer'}));
  }
  return [{noteId:note.id,noteTitle:note.title,frameId:null,title:note.title,source:note.source,kind:['beamer','pdf','annotation','render'].includes(note.kind)?note.kind:'note'}];
}

function resolveNoteFromMap(names,rawRef,selfTarget=null) {
  const reference=text(rawRef).trim();
  if(!reference)return null;
  const exact=key(reference);
  if(names.has(exact))return names.get(exact);
  const split=splitWikiReference(reference);
  if(!split.target&&split.anchor)return selfTarget;
  for(let at=reference.lastIndexOf('#');at>0;at=reference.lastIndexOf('#',at-1)){
    const prefix=key(reference.slice(0,at));
    if(prefix&&names.has(prefix))return names.get(prefix);
  }
  return null;
}

/** Incremental, vault-local index. No content is sent to a server or written. */
export class NoteDiscoveryIndex {
  constructor(){this.notes=new Map();}
  /** Apply only changed note records; cached folded text and link scans survive edits elsewhere. */
  applyDelta({upserts=[],removed=[]}={}) {
    for(const id of removed)this.notes.delete(id);
    for(const note of upserts){if(!note||typeof note.id!=='string'||typeof note.source!=='string')continue;
      const prior=this.notes.get(note.id),metadata=note.kind==='beamer'?JSON.stringify(note.beamer||{}):'';
      if(prior&&prior.source===note.source&&prior.title===note.title&&prior.kind===note.kind&&prior.metadata===metadata)continue;
      const entries=noteEntries(note).map(entry=>({...entry,titleFold:folded(entry.title),sourceFold:folded(entry.source),sourceKey:discoverySourceKey(entry.source),links:wikiLinkRanges(entry.source)}));
      this.notes.set(note.id,{id:note.id,source:note.source,title:note.title,kind:note.kind,metadata,entries});
    }
    return this;
  }
  update(notes=[]) {
    const kept=new Set(notes.map(note=>note?.id));return this.applyDelta({upserts:notes,removed:[...this.notes.keys()].filter(id=>!kept.has(id))});
  }
  backlinks(noteId) {
    const target=this.notes.get(noteId);if(!target)return {groups:[],references:0};
    const names=new Map();for(const note of this.notes.values()){const name=key(note.title);if(names.has(name))names.set(name,null);else names.set(name,note.id);}
    const groups=[];let references=0;
    for(const note of this.notes.values()){
      const matches=[];
      for(const entry of note.entries)for(const link of entry.links){
        const resolved=resolveNoteFromMap(names,link.reference||link.target,note.id);
        if(resolved!==noteId)continue;
        matches.push({noteId:note.id,frameId:entry.frameId,frameIndex:entry.frameIndex,title:entry.title,kind:entry.kind,
          sourceKey:entry.sourceKey,start:link.start,end:link.end,matchText:entry.source.slice(link.start,link.end),
          line:entry.source.slice(0,link.start).split('\n').length,alias:link.alias,snippet:discoverySnippet(entry.source,link.start,link.end)});
      }
      if(matches.length){references+=matches.length;groups.push({noteId:note.id,title:note.title,self:note.id===noteId,matches});}
    }
    groups.sort((a,b)=>Number(a.self)-Number(b.self)||a.title.localeCompare(b.title));return {groups,references};
  }
  search(query,{vaultId='',vaultName='',limit=100}={}) {
    const terms=parseNoteSearchQuery(query);if(!terms.length)return {results:[],total:0,terms};
    const found=[];
    for(const note of this.notes.values())for(const entry of note.entries){
      if(!terms.every(term=>entry.titleFold.text.includes(term)||entry.sourceFold.text.includes(term)))continue;
      const titleRanges=findRanges(entry.titleFold,terms),ranges=findRanges(entry.sourceFold,terms),first=ranges[0]||{start:0,end:0};
      const score=terms.reduce((sum,term)=>sum+(entry.titleFold.text.includes(term)?20:0),0)+(entry.titleFold.text===terms.join(' ')?50:0)+Math.min(10,ranges.length);
      found.push({vaultId,vaultName,noteId:entry.noteId,frameId:entry.frameId,frameIndex:entry.frameIndex,kind:entry.kind,
        noteTitle:entry.noteTitle,title:entry.title,titleRanges,sourceKey:entry.sourceKey,
        start:first.start,end:first.end,line:entry.source.slice(0,first.start).split('\n').length,
        matchText:entry.source.slice(first.start,first.end),snippet:discoverySnippet(entry.source,first.start,first.end,{terms}),score});
    }
    found.sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title)||a.noteId.localeCompare(b.noteId)||(a.frameIndex??-1)-(b.frameIndex??-1));
    return {results:found.slice(0,Math.max(1,Math.min(500,Number(limit)||100))),total:found.length,terms};
  }
}

/** Imported folder links are already canonical full titles. Prefer an exact
 * legacy title containing # before a section target; aliases never identify
 * targets, and ambiguous duplicate titles are not guessed. */
export function resolveDiscoveryLink(notes,target,{fromNoteId}={}) {
  const list=Array.isArray(notes)?notes:[];
  const names=new Map();
  for(const note of list){const name=key(note?.title);if(names.has(name))names.set(name,null);else names.set(name,note);}
  const raw=typeof target==='object'?target?.reference||target?.target:target;
  const selfNote=fromNoteId?list.find(note=>note?.id===fromNoteId)||null:null;
  return resolveNoteFromMap(names,raw,selfNote);
}

export function findNoteBacklinks(vault,noteId) {
  return new NoteDiscoveryIndex().update(vault?.notes||[]).backlinks(noteId);
}

export function discoverySelection(vault,result) {
  const note=vault?.notes?.find(note=>note.id===result?.noteId);if(!note)return null;
  const entry=noteEntries(note).find(item=>item.frameId===(result.frameId||null));
  if(!entry||discoverySourceKey(entry.source)!==result.sourceKey||
    !Number.isInteger(result.start)||!Number.isInteger(result.end)||result.start<0||result.end<result.start||result.end>entry.source.length||
    entry.source.slice(result.start,result.end)!==result.matchText)return null;
  return {noteId:note.id,documentId:note.id,frameId:entry.frameId,source:entry.source,start:result.start,end:result.end};
}
