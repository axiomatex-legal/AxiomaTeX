import {MAX_NOTES} from './vault-store.mjs';
import {calloutLinkEdits,applyCalloutEdits,invertSourceEdits} from './callout-transforms.mjs';
import {wikiLinkRanges,escapeLatexText} from './core.mjs';
import {sourceLimitError} from './document-limits.mjs';
const titleKey=value=>String(value).trim().normalize('NFC').toLowerCase();

/** Unlink ordinary prose references, preserving their displayed wording.
 * Embeds keep their exact source so missing-target UI, recreation and Undo can
 * restore the live reference without losing selectors or PDF inclusion choices. */
export function unlinkNoteReferences(source,title) {
  const links=wikiLinkRanges(source).filter(link=>!link.embed&&(titleKey(link.reference||link.target)===titleKey(title)||titleKey(link.target)===titleKey(title)));
  let output=String(source);
  for(const link of links.reverse())output=output.slice(0,link.start)+escapeLatexText(link.alias)+output.slice(link.end);
  return output;
}
const isOrdinaryNote=note=>!['pdf','beamer','render'].includes(note?.kind);
export function deleteNoteTransaction(vault,id,{emptyId,updatedAt=new Date().toISOString()}={}) {
  const index=vault.notes.findIndex(note=>note.id===id);if(index<0)return null;
  const target=vault.notes[index];
  const removesLastNote=vault.notes.length===1;
  const removesLastOrdinary=isOrdinaryNote(target)&&vault.notes.filter(isOrdinaryNote).length===1;
  if((removesLastNote||removesLastOrdinary)&&!emptyId)throw new Error('An empty note ID is required when removing the final note.');
  const note=structuredClone(target),changes=[];vault.notes.splice(index,1);
  for(const other of vault.notes){const {edits,frameEdits}=calloutLinkEdits(other,source=>unlinkNoteReferences(source,note.title));const updated=applyCalloutEdits(other,edits,frameEdits);if(updated.source!==other.source){changes.push({id:other.id,before:other.source,after:updated.source,updatedAt:other.updatedAt,inverse:invertSourceEdits(edits),inverseFrames:Object.fromEntries(Object.entries(frameEdits).map(([id,edits])=>[id,invertSourceEdits(edits)]))});Object.assign(other,updated);other.updatedAt=updatedAt;}}
  let scratchId=null;if(!vault.notes.length||(removesLastOrdinary&&!vault.notes.some(isOrdinaryNote))){scratchId=emptyId;vault.notes.push({id:emptyId,title:'Untitled note',source:'',updatedAt});}
  const activeId=vault.activeId;if(activeId===id)vault.activeId=scratchId||(isOrdinaryNote(note)?vault.notes.find(isOrdinaryNote)?.id:vault.notes.find(n=>n.kind===note.kind)?.id)||vault.notes.find(isOrdinaryNote)?.id||vault.notes.find(n=>n.kind!=='pdf')?.id||vault.notes[0].id;
  return {note,index,changes,scratchId,activeId};
}
/** Newer edits win: Undo never overwrites work performed after deletion. */
export function undoNoteDeletion(vault,transaction) {
  if(!transaction||vault.notes.some(note=>note.id===transaction.note.id))return {restored:false,skipped:0};
  const scratch=transaction.scratchId?vault.notes.findIndex(note=>note.id===transaction.scratchId&&note.title==='Untitled note'&&!note.source&&!note.preamble&&!note.pdfSettings):-1;
  if(vault.notes.length-(scratch>=0?1:0)>=MAX_NOTES)throw new Error('This vault is full. Move a note to another vault before restoring.');
  if(scratch>=0)vault.notes.splice(scratch,1);
  vault.notes.splice(Math.min(transaction.index,vault.notes.length),0,structuredClone(transaction.note));
  let skipped=0;for(const change of transaction.changes){const note=vault.notes.find(item=>item.id===change.id);if(!note||note.source!==change.after){skipped++;continue;}if(change.inverse)Object.assign(note,applyCalloutEdits(note,change.inverse,change.inverseFrames));else note.source=change.before;note.updatedAt=change.updatedAt;}
  if(!vault.notes.some(note=>note.id===vault.activeId)||vault.activeId===transaction.scratchId)vault.activeId=transaction.note.id;
  return {restored:true,skipped};
}
export function moveToSlot(items,item,slot) {
  const old=items.indexOf(item);if(old<0)return false;
  const remaining=items.filter(value=>value!==item),next=Math.max(0,Math.min(remaining.length,slot));if(next===old)return false;
  remaining.splice(next,0,item);items.splice(0,items.length,...remaining);return true;
}
export function moveVisiblePane(items,item,delta) {
  if(!Array.isArray(items)||!item||item.state?.minimized)return false;
  const index=items.indexOf(item),step=Math.trunc(Number(delta)||0);
  if(index<0||!step)return false;
  const visibleIndices=[];
  for(let i=0;i<items.length;i++)if(!items[i]?.state?.minimized)visibleIndices.push(i);
  const visiblePos=visibleIndices.indexOf(index),targetPos=visiblePos+step;
  if(visiblePos<0||targetPos<0||targetPos>=visibleIndices.length)return false;
  const targetIndex=visibleIndices[targetPos];
  [items[index],items[targetIndex]]=[items[targetIndex],items[index]];
  return true;
}

/** Build a note in one vault; callers persist or roll back this transaction. */
export function createNoteTransaction(vault,title,{id,updatedAt=new Date().toISOString(),kind,source='',preamble,beamer}={}) {
  const normalized=String(title||'').normalize('NFC').trim();
  if(!normalized)throw new Error('Give your note a title.');
  if(normalized.length>120)throw new Error('Use a note title of at most 120 characters.');
  if(/[\[\]\r\n|]/.test(normalized))throw new Error('Use a title without brackets, line breaks, or | so note links stay clear.');
  const existing=vault.notes.find(note=>titleKey(note.title)===titleKey(normalized));
  if(existing)return {note:existing,existing:true,previousActiveId:vault.activeId};
  if(vault.notes.length>=MAX_NOTES)throw new Error('The 10,000-note limit has been reached. Choose another vault.');
  if(!id||vault.notes.some(note=>note.id===id))throw new Error('A new unique note ID is required.');
  const error=sourceLimitError(source);if(error)throw Error(error);
  const note={id,title:normalized,source,updatedAt,...(typeof preamble==='string'?{preamble}:{}),...(kind==='render'?{kind:'render'}:kind==='beamer'?{kind:'beamer',...(beamer?{beamer}:{})}:{})},previousActiveId=vault.activeId;
  vault.notes.push(note);vault.activeId=id;
  return {note,existing:false,previousActiveId};
}

/** Prefer an already visible editor without switching the PDF pane's mode. */
export function sourceNavigationCandidates(items,origin,selection) {
  const kind=selection?.viewKind||origin?.controller?.getSyncIdentity?.()?.kind;
  return items.filter(pane=>pane!==origin&&pane.controller?.getSyncIdentity?.()?.role==='editor'&&
    pane.controller.getSyncIdentity().documentId===selection?.documentId&&pane.controller.getSyncIdentity().kind===kind)
    .sort((a,b)=>Number(!!a.state.minimized)-Number(!!b.state.minimized)||
      Number(a.controller.getMode?.()!=='live')-Number(b.controller.getMode?.()!=='live')||
      Math.abs(items.indexOf(a)-items.indexOf(origin))-Math.abs(items.indexOf(b)-items.indexOf(origin)));
}
