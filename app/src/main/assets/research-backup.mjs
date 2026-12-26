/** Research metadata belongs to exact note/frame identities. Backup merging
 * remaps those identities together with known source replacements; it never
 * guesses a replacement note by its title. */
import {renameWikiLinksBatch,wikiLinkRanges} from './core.mjs';
import {parseBeamerDeck} from './beamer-model.mjs';
import {remapBeamerRehearsal} from './beamer-rehearsal-model.mjs';
import {readResearchTarget} from './research-context.mjs';
import {normalizeAssumptionTracking,remapAssumptionAnchor,assumptionTargetKey} from './assumption-tracking.mjs';
import {normalizeDerivationReplays,createReplayAnchor,resolveReplayAnchor} from './derivation-replay.mjs';

const id=prefix=>prefix+'-'+crypto.randomUUID();
const clone=value=>structuredClone(value);
const paths=/(?:attachments|figures)\/[A-Za-z0-9_.-]+\.(?:png|jpe?g)\b/gi;
export function checkedBackupReplays(value){
  if(value===undefined)return [];
  if(!Array.isArray(value))throw Error('The backup has invalid linked derivation records. Keep the original backup and repair its research metadata before importing.');
  const result=normalizeDerivationReplays(value);
  if(result.length!==value.length)throw Error('The backup contains an invalid or oversized linked derivation. Its notes have not been imported.');
  return result;
}
export function validateBackupResearch(notes,settings={}){
  for(const note of notes)checkedBackupReplays(note.derivationReplays);
  return settings.assumptionTracking===undefined?undefined:normalizeAssumptionTracking(settings.assumptionTracking);
}
export function backupReplaySignature(note){return JSON.stringify(checkedBackupReplays(note.derivationReplays));}
function resolveMappedAttachmentPath(raw,map){
  if(!map||typeof map.get!=='function')return raw;
  if(map.has(raw))return map.get(raw);
  if(/^figures\//i.test(raw)){
    const canonical='attachments/'+raw.slice(8),mapped=map.get(canonical);
    if(mapped&&mapped!==canonical&&/^attachments\//i.test(mapped))return raw.slice(0,8)+mapped.slice(12);
  }
  return raw;
}
export function rewriteBackupResearchText(value,attachmentMap=new Map(),renames=[]){
  const text=String(value??'').replace(paths,path=>resolveMappedAttachmentPath(path,attachmentMap));
  return renameWikiLinksBatch(text,renames);
}
function attachmentEdits(source,map){
  return [...source.matchAll(paths)]
    .map(match=>({start:match.index,end:match.index+match[0].length,raw:match[0],text:resolveMappedAttachmentPath(match[0],map)}))
    .filter(edit=>edit.text!==edit.raw)
    .map(({start,end,text})=>({start,end,text}));
}
function linkEdits(source,renames){return wikiLinkRanges(source).map(link=>({start:link.start,end:link.end,text:renameWikiLinksBatch(source.slice(link.start,link.end),renames)})).filter(edit=>source.slice(edit.start,edit.end)!==edit.text);}
function mappedRange(source,start,end,attachmentMap,renames,onEdit){
  let text=source,a=start,b=end,exact=true;
  for(const editsFor of [value=>attachmentEdits(value,attachmentMap),value=>linkEdits(value,renames)]){
    for(const edit of editsFor(text).sort((x,y)=>y.start-x.start)){
      const next=text.slice(0,edit.start)+edit.text+text.slice(edit.end),delta=edit.text.length-(edit.end-edit.start);
      if(edit.end<=a){a+=delta;b+=delta;}
      else if(edit.start>=b){}
      else if(edit.start>=a&&edit.end<=b)b+=delta;
      else exact=false;
      onEdit?.(text,next);text=next;
    }
  }
  return {source:text,start:a,end:b,exact};
}
function sameExceptId(a,b){const {id:unusedA,...x}=a,{id:unusedB,...y}=b;return JSON.stringify(x)===JSON.stringify(y);}

/** `notes` contains destination notes including untouched existing records.
 * Only `importedIds` are changed. Returns merged tracking without mutating the
 * current vault settings, so the caller can commit or roll back atomically. */
export function restoreBackupResearch({originalNotes,notes,noteIdMap,importedIds,tracking,currentTracking,attachmentMap=new Map(),renames=[]}){
  const incomingVault={notes:originalNotes,settings:{}},destinationVault={notes,settings:{}},frameMap=new Map();
  const incomingById=new Map(originalNotes.map(note=>[note.id,note])),destinationById=new Map(notes.map(note=>[note.id,note]));
  const ensureMissing=noteId=>{if(!noteIdMap.has(noteId))noteIdMap.set(noteId,id('missing-note'));return noteIdMap.get(noteId);};
  for(const original of originalNotes){
    const target=destinationById.get(noteIdMap.get(original.id));if(!target)continue;
    if(original.kind!=='beamer'&&target.kind!=='beamer')continue;
    const before=parseBeamerDeck(original.source,original.beamer),after=parseBeamerDeck(target.source,target.beamer);
    if(before.frames.length!==after.frames.length)throw Error('A presentation changed structure during backup import. Import its source separately before restoring research links.');
    before.frames.forEach((frame,index)=>frameMap.set(assumptionTargetKey({noteId:original.id,frameId:frame.id}),after.frames[index].id));
  }
  const mappedTarget=target=>({noteId:ensureMissing(target.noteId),frameId:target.frameId?(frameMap.get(assumptionTargetKey(target))||target.frameId):null});
  const transform=value=>rewriteBackupResearchText(value,attachmentMap,renames);
  for(const original of originalNotes){
    const note=destinationById.get(noteIdMap.get(original.id));if(!note||!importedIds.has(note.id))continue;
    if(original.beamerRehearsal!==undefined){const ids=new Map(parseBeamerDeck(original.source,original.beamer).frames.map(frame=>[frame.id,frameMap.get(assumptionTargetKey({noteId:original.id,frameId:frame.id}))||frame.id]));note.beamerRehearsal=remapBeamerRehearsal(original.beamerRehearsal,ids);}
    if(note.frameCallouts){const mapped=Object.create(null);for(const [frameId,record] of Object.entries(note.frameCallouts))mapped[frameMap.get(assumptionTargetKey({noteId:original.id,frameId}))||frameId]=record;note.frameCallouts=mapped;}
    const records=checkedBackupReplays(original.derivationReplays);
    if(!records.length){if(original.derivationReplays!==undefined)note.derivationReplays=[];continue;}
    note.derivationReplays=records.map(record=>{
      const next=clone(record),target=mappedTarget(record.sourceTarget),before=readResearchTarget(incomingVault,record.sourceTarget),after=readResearchTarget(destinationVault,target),text=transform(record.anchor.text);
      next.sourceTarget=target;next.sourcePreamble=transform(record.sourcePreamble);
      next.anchor={...record.anchor,text,end:record.anchor.start+text.length,before:transform(record.anchor.before).slice(-96),after:transform(record.anchor.after).slice(0,96)};
      const resolved=before&&resolveReplayAnchor(before.source,record.anchor);
      if(resolved?.ok&&!resolved.changed&&after){
        const range=mappedRange(before.source,resolved.start,resolved.end,attachmentMap,renames);
        if(range.exact&&range.source===after.source&&after.source.slice(range.start,range.end)===text)next.anchor=createReplayAnchor(after.source,range.start,range.end,{wholeBody:record.anchor.wholeBody});
      }
      let cursor=0;const pieces=[];next.steps=record.steps.map(step=>{const source=transform(record.anchor.text.slice(step.start,step.end)),start=cursor;cursor+=source.length;pieces.push(source);return {...step,start,end:cursor,generated:transform(step.generated)};});
      if(pieces.join('')!==text||cursor!==text.length)throw Error('A backup source replacement crosses a derivation step boundary. Restore the source separately and relink the derivation.');
      next.frameRefs=record.frameRefs.map(ref=>({...ref,frameId:frameMap.get(assumptionTargetKey({noteId:original.id,frameId:ref.frameId}))||ref.frameId}));
      return next;
    });
    note.derivationReplays=checkedBackupReplays(note.derivationReplays);
  }
  if(tracking===undefined)return currentTracking;
  const incoming=normalizeAssumptionTracking(tracking),merged=normalizeAssumptionTracking(currentTracking),hypotheses=new Map();
  const remap=anchor=>{
    const target=mappedTarget(anchor),before=readResearchTarget(incomingVault,anchor),after=readResearchTarget(destinationVault,target);
    let next=clone(anchor);
    if(!before||!after)next={...next,status:'unresolved',reason:'The original note or slide was not included in this backup. Restore it and relink this entry.'};
    else if(anchor.wholeFrame)next=remapAssumptionAnchor(next,before.source,after.source);
    else if(anchor.status==='resolved'&&before.source.slice(anchor.start,anchor.end)===anchor.text){
      const range=mappedRange(before.source,anchor.start,anchor.end,attachmentMap,renames,(oldText,newText)=>{next=remapAssumptionAnchor(next,oldText,newText);});
      if(!range.exact||range.source!==after.source)next={...next,status:'unresolved',reason:'A restored link or filename crosses the saved selection boundary. Select its intended location and relink it.'};
      else next=remapAssumptionAnchor(next,after.source,after.source);
    }else if(anchor.status!=='unresolved')next={...next,status:'unresolved',reason:'The saved passage no longer matches its source. Select its intended location and relink it.'};
    return {...next,...target};
  };
  for(const record of incoming.assumptions){
    const next={...clone(record),anchor:remap(record.anchor),...(record.previousText!==undefined?{previousText:transform(record.previousText)}:{})};
    const existing=merged.assumptions.find(candidate=>sameExceptId(candidate,next));
    if(existing)hypotheses.set(record.id,existing.id);else {next.id=id('hypothesis');hypotheses.set(record.id,next.id);merged.assumptions.push(next);}
  }
  for(const record of incoming.dependencies){
    const next={...clone(record),assumptionId:hypotheses.get(record.assumptionId),anchor:remap(record.anchor),reviewedText:transform(record.reviewedText)};
    if(!merged.dependencies.some(candidate=>sameExceptId(candidate,next))){next.id=id('dependency');merged.dependencies.push(next);}
  }
  return normalizeAssumptionTracking(merged);
}

/** The existing notes, settings object, and source-snapshot map are preserved
 * on a failed save. Newly copied files are managed by the native importer. */
export function commitBackupResearch(store,{notes,settings},{save=()=>store.save('backup-import')}={}){
  const vault=store.current,before={notes:vault.notes,settings:vault.settings,activeId:vault.activeId,savedAt:vault.savedAt,hadSavedAt:Object.hasOwn(vault,'savedAt'),blocked:store.blocked,targets:store.assumptionTargets};
  try{
    vault.notes=notes;vault.settings=settings;store.blocked=false;
    if(!save())throw Error(store.error||'Could not save the imported notes.');
    return true;
  }catch(error){
    vault.notes=before.notes;vault.settings=before.settings;vault.activeId=before.activeId;store.blocked=before.blocked;store.assumptionTargets=before.targets;
    if(before.hadSavedAt)vault.savedAt=before.savedAt;else delete vault.savedAt;
    store.notify?.('import-rollback');throw error;
  }
}
