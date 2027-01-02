/** Linked derivations use ordinary Beamer source. Only explicitly marked source
 * ranges are refreshed; slide-only explanations and formatting stay untouched. */
import {scanLatex,extractDocumentBody,extractLatexContext,escapeLatexText} from './core.mjs';
import {createBeamerDeck,parseBeamerDeck,updateBeamerFrame,insertBeamerFrame,
  setBeamerFrameTitle,updateBeamerPreamble,beamerFragileSource,manageBeamerDeck} from './beamer-model.mjs';
import {readResearchTarget} from './research-context.mjs';
import {remapCallouts} from './callouts.mjs';

export const MAX_REPLAY_SOURCE=80000, MAX_REPLAY_STEPS=80, MAX_REPLAY_TITLE=120;
const titleKey=value=>String(value??'').normalize('NFC').trim().toLowerCase();
export function sanitizeDerivationTitle(raw,fallback='Derivation') {
  const cleaned=String(raw??'').normalize('NFC').replace(/[\[\]\r\n|]/g,' ').replace(/\s+/g,' ').trim();
  return (cleaned||fallback).slice(0,MAX_REPLAY_TITLE).trim()||fallback;
}
export function validateDerivationTitle(raw) {
  const normalized=String(raw??'').normalize('NFC').trim();
  if(!normalized)throw Error('Give your presentation a name.');
  if(normalized.length>MAX_REPLAY_TITLE)throw Error('Use a presentation name of at most 120 characters.');
  if(/[\[\]\r\n|]/.test(normalized))throw Error('Use a presentation name without brackets, line breaks, or | so note links stay clear.');
  return normalized;
}
export function uniqueDerivationTitle(notes,raw,fallback='Derivation',{suffix=''}={}) {
  const tail=String(suffix||'').normalize('NFC');
  const maxBase=Math.max(1,MAX_REPLAY_TITLE-tail.length);
  const baseCore=sanitizeDerivationTitle(raw,fallback).slice(0,maxBase).trimEnd()||fallback.slice(0,maxBase);
  const base=(baseCore+tail).slice(0,MAX_REPLAY_TITLE).trim();
  const used=new Set((notes||[]).map(n=>titleKey(n?.title)));
  let title=base,index=2;
  while(used.has(titleKey(title))){
    const tag=` (${index++})`;
    title=base.slice(0,Math.max(1,MAX_REPLAY_TITLE-tag.length)).trimEnd()+tag;
  }
  return title;
}
const idPattern=/^[a-z][a-zA-Z0-9-]{5,79}$/;
const newId=prefix=>prefix+'-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
const clone=value=>structuredClone(value);
const bounded=(value,max=MAX_REPLAY_SOURCE)=>typeof value==='string'&&value.length<=max;
const safeInteger=value=>Number.isSafeInteger(value)&&value>=0;
const normalizedBody=value=>String(value).endsWith('\n')?String(value):String(value)+'\n';
const marker=(replay,step,edge)=>`% AXIOMATEX DERIVATION ${replay} ${step} ${edge}`;

function completePart(source,label='This step') {
  if(!source.trim())throw Error(label+' is empty. Keep at least one complete block in each step.');
  const scanned=scanLatex(source);
  if(!scanned.complete)throw Error(label+' cuts through unfinished LaTeX. '+scanned.reason);
  if(/^[ \t]*% AXIOMATEX DERIVATION /m.test(source))throw Error('A derivation cannot contain another generated derivation marker. Select the original note instead.');
  if(scanned.tokens.some(token=>token.type==='environment'&&['document','frame'].includes(token.env)))throw Error('Select slide content or a note passage without document/frame wrappers.');
  return source;
}

/** Do not cut math, environments, command arguments, definitions or TeX groups. */
export function replaySelection(source,start=0,end=0) {
  source=String(source??'');const parts=extractDocumentBody(source);
  let a=Number.isInteger(start)?Math.max(0,Math.min(source.length,start)):0;
  let b=Number.isInteger(end)?Math.max(a,Math.min(source.length,end)):a;
  const wholeBody=a===b;if(wholeBody){a=parts.offset;b=parts.endOffset;}
  if(a<parts.offset||b>parts.endOffset)throw Error('Select content inside the document body. Packages and declarations are copied through the preamble.');
  if(b-a>MAX_REPLAY_SOURCE)throw Error('Select a derivation shorter than 80,000 characters.');
  const before=source.slice(parts.offset,a),after=source.slice(b,parts.endOffset);
  if(!scanLatex(before).complete||!scanLatex(after).complete)throw Error('The selection begins or ends inside mathematics, a command argument, or an environment. Select the entire block.');
  completePart(source.slice(a,b),'The selected derivation');
  return {start:a,end:b,text:source.slice(a,b),wholeBody};
}

export function createReplayAnchor(source,start,end,{wholeBody=false}={}) {
  source=String(source??'');if(!safeInteger(start)||!safeInteger(end)||end<=start||end>source.length||end-start>MAX_REPLAY_SOURCE)throw Error('Choose a nonempty source range.');
  const text=source.slice(start,end);
  return {start,end,text,before:source.slice(Math.max(0,start-96),start),after:source.slice(end,end+96),wholeBody:!!wholeBody,originalTextUnique:occurrences(source,text,2).length===1};
}
function occurrences(source,text,limit=4) {
  if(!text)return [];const positions=[];let from=0;
  while(from<=source.length){const at=source.indexOf(text,from);if(at<0)break;positions.push(at);if(positions.length>=limit)break;from=at+1;}return positions;
}
function normalizedAnchor(value) {
  if(!value||!safeInteger(value.start)||!safeInteger(value.end)||value.end<=value.start||!bounded(value.text)||!value.text.trim()||value.end-value.start!==value.text.length||!bounded(value.before,96)||!bounded(value.after,96))return null;
  return {start:value.start,end:value.end,text:value.text,before:value.before,after:value.after,wholeBody:value.wholeBody===true,originalTextUnique:value.originalTextUnique===true};
}
/** A moved or edited selection is accepted only with a unique source/context
 * match. Ambiguous or missing boundaries require an explicit new selection. */
export function resolveReplayAnchor(source,value) {
  source=String(source??'');const anchor=normalizedAnchor(value);
  if(!anchor)return {ok:false,reason:'The saved source link is invalid. Select the source again.'};
  if(anchor.wholeBody){const parts=extractDocumentBody(source);if(!parts.body.trim())return {ok:false,reason:'The linked note no longer contains a document body.'};if(parts.body.length>MAX_REPLAY_SOURCE)return {ok:false,reason:'The linked content exceeds the 80,000-character replay limit. Select a shorter passage.'};return {ok:true,start:parts.offset,end:parts.endOffset,text:parts.body,changed:parts.body!==anchor.text,method:'whole-body'};}
  const exactContext=anchor.before+anchor.text+anchor.after,contexts=occurrences(source,exactContext);
  if(contexts.length===1){const start=contexts[0]+anchor.before.length;return {ok:true,start,end:start+anchor.text.length,text:anchor.text,changed:false,method:'context'};}
  if(contexts.length>1)return {ok:false,reason:'The linked passage and its surrounding text occur more than once. Select the intended passage again.'};
  // An unchanged unique passage may have moved. It is still reviewable and is
  // never selected by nearest position when several identical passages exist.
  const exact=occurrences(source,anchor.text);
  if(exact.length===1&&anchor.originalTextUnique){const start=exact[0];return {ok:true,start,end:start+anchor.text.length,text:anchor.text,changed:false,method:'unique-text'};}
  if(exact.length===1&&!anchor.originalTextUnique)return {ok:false,reason:'This passage originally occurred more than once and its original context changed. Select the intended passage again.'};
  if(exact.length>1)return {ok:false,reason:'Several passages match this source link. Select the intended passage again.'};
  const starts=anchor.before?occurrences(source,anchor.before).map(at=>at+anchor.before.length):[0];
  const ends=anchor.after?occurrences(source,anchor.after):[source.length];
  if(starts.length!==1||ends.length!==1||ends[0]<=starts[0]||ends[0]-starts[0]>MAX_REPLAY_SOURCE)return {ok:false,reason:'The surrounding source changed or is ambiguous. Select the intended passage again to relink it.'};
  const start=starts[0],end=ends[0],text=source.slice(start,end);
  return {ok:true,start,end,text,changed:text!==anchor.text,method:'unique-boundaries'};
}

/** Blank lines are offered only if both sides are complete standalone LaTeX.
 * A theorem/proof/align remains one block; users never split its delimiters. */
export function replayChunks(value) {
  const source=String(value??'');if(source.length>MAX_REPLAY_SOURCE)throw Error('Select a derivation shorter than 80,000 characters.');completePart(source,'The selected derivation');
  const boundaries=[];
  for(const match of source.matchAll(/\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*/g)){
    const end=match.index+match[0].length;
    if(!source.slice(0,end).trim()||!source.slice(end).trim())continue;
    if(scanLatex(source.slice(0,end)).complete&&scanLatex(source.slice(end)).complete)boundaries.push(end);
    if(boundaries.length>=MAX_REPLAY_STEPS-1)break;
  }
  const ends=[...boundaries,source.length];let start=0;
  return ends.map(end=>{const chunk={start,end,text:source.slice(start,end)};start=end;return chunk;});
}

export function createReplaySteps(value,boundaries) {
  const source=String(value??''),chunks=replayChunks(source),available=new Set(chunks.slice(0,-1).map(chunk=>chunk.end));
  const breaks=boundaries===undefined?[...available]:[...new Set(boundaries)];
  if(breaks.some(at=>!available.has(at)))throw Error('Choose step boundaries between complete blocks.');
  const ends=[...breaks.sort((a,b)=>a-b),source.length];let start=0;
  return ends.map((end,index)=>{const step={id:newId('step'),start,end,title:'Step '+(index+1),explanation:''};start=end;return step;});
}
export function validateReplaySteps(value,steps) {
  const source=String(value??'');if(!Array.isArray(steps)||!steps.length||steps.length>MAX_REPLAY_STEPS)throw Error('Use between 1 and 80 complete derivation steps.');
  let position=0;const ids=new Set();
  for(const [index,step]of steps.entries()){
    if(!step||!idPattern.test(step.id)||ids.has(step.id)||step.start!==position||!safeInteger(step.end)||step.end<=position||step.end>source.length)throw Error('The derivation steps must cover the selected source once, in order.');
    if(!bounded(step.title,1000)||!bounded(step.explanation,10000))throw Error('Shorten a step title or explanation.');
    completePart(source.slice(step.start,step.end),'Step '+(index+1));
    if(step.explanation.trim())completePart(step.explanation,'The explanation for step '+(index+1));
    ids.add(step.id);position=step.end;
  }
  if(position!==source.length)throw Error('The final step must include the end of the selected source.');return steps;
}

/** Preserve step identities through edits with unchanged unique boundary
 * context. Ambiguous or removed boundaries require the author to regroup. */
export function remapReplaySteps(record,nextSource) {
  const previous=String(record?.anchor?.text??''),next=String(nextSource??'');
  if(previous===next)return clone(record.steps);
  let prefix=0;while(prefix<previous.length&&prefix<next.length&&previous[prefix]===next[prefix])prefix++;
  let suffix=0;while(suffix<previous.length-prefix&&suffix<next.length-prefix&&previous[previous.length-1-suffix]===next[next.length-1-suffix])suffix++;
  const delta=next.length-previous.length,oldEnd=previous.length-suffix;
  const mapBoundary=at=>{
    if(at===0)return 0;if(at===previous.length)return next.length;if(at<=prefix)return at;if(at>=oldEnd)return at+delta;
    for(const width of [96,64,40,24,16]){
      const from=Math.max(0,at-width),to=Math.min(previous.length,at+width),context=previous.slice(from,to);
      if(context.replace(/\s/g,'').length<16||occurrences(previous,context,2).length!==1)continue;
      const found=occurrences(next,context,2);if(found.length===1)return found[0]+at-from;
    }
    // Several edits can change both distant steps while the complete block on
    // one side of each boundary remains unique and unchanged.
    const oneSided=[];
    for(const direction of [-1,1])for(const width of [96,64,40,24,16]){
      const from=direction<0?Math.max(0,at-width):at,to=direction<0?at:Math.min(previous.length,at+width),context=previous.slice(from,to);
      if(context.replace(/\s/g,'').length<16||occurrences(previous,context,2).length!==1)continue;
      const found=occurrences(next,context,2);if(found.length===1){oneSided.push(found[0]+at-from);break;}
    }
    if(oneSided.length&&new Set(oneSided).size===1)return oneSided[0];
    return null;
  };
  const steps=record.steps.map(step=>({...clone(step),start:mapBoundary(step.start),end:mapBoundary(step.end)}));
  if(steps.some(step=>step.start===null||step.end===null))return null;
  try{validateReplaySteps(next,steps);return steps;}catch{return null;}
}

export function replayIncomingPreamble(target,start=0) {
  if(!target)return '';const context=extractLatexContext(target.source,start);
  // Source mode may contain a complete document; this helper removes its class
  // while retaining active packages/macros for the notation merge review.
  return [target.effectivePreamble??target.preamble??'',context.preamble,context.definitions].filter(Boolean).join('\n');
}

function sourceForTarget(vault,target) {
  return readResearchTarget(vault,target);
}
export function getDerivationReplayStatus(vault,deck,record) {
  const target=sourceForTarget(vault,record.sourceTarget);
  if(!target)return {state:record.pinned?'pinned':'missing',label:record.pinned?'Pinned version':'Source missing',reason:'The linked note or frame no longer exists.',target:null};
  const resolved=resolveReplayAnchor(target.source,record.anchor);
  if(!resolved.ok)return {state:record.pinned?'pinned':'relink',label:record.pinned?'Pinned version':'Relink source',reason:resolved.reason,target,resolved};
  const preamble=replayIncomingPreamble(target,resolved.start),changed=resolved.changed||preamble!==record.sourcePreamble;
  const frames=parseBeamerDeck(deck.source,deck.beamer).frames,missing=record.frameRefs.some(ref=>!frames.some(frame=>frame.id===ref.frameId));
  if(record.pinned)return {state:'pinned',label:'Pinned version',changed,reason:changed?'The source changed; this presentation keeps its approved version.':'This presentation keeps its approved version.',target,resolved,preamble};
  if(missing)return {state:'frames-missing',label:'Slides changed',changed,reason:'A linked frame was removed. Create an updated copy to keep the current presentation intact.',target,resolved,preamble};
  return {state:changed?'changed':'current',label:changed?'Update available':'Up to date',changed,target,resolved,preamble};
}
export function getDerivationReplayStatuses(vault) {
  return (vault?.notes||[]).flatMap(deck=>normalizeDerivationReplays(deck.derivationReplays).map(record=>({deckId:deck.id,deckTitle:deck.title,record,...getDerivationReplayStatus(vault,deck,record)})));
}

export function normalizeDerivationReplays(value) {
  if(!Array.isArray(value))return [];const records=[],ids=new Set();
  for(const item of value.slice(0,100)){
    const anchor=normalizedAnchor(item?.anchor);
    if(!item||item.version!==1||!idPattern.test(item.id)||ids.has(item.id)||!bounded(item.label,1000)||!anchor||!['frames','progressive'].includes(item.mode)||!bounded(item.sourcePreamble,200000)||!bounded(item.sourceTarget?.noteId,200)||!item.sourceTarget.noteId||!(item.sourceTarget.frameId===null||bounded(item.sourceTarget.frameId,200))||!Array.isArray(item.steps)||!Array.isArray(item.frameRefs))continue;
    let steps;try{steps=item.steps.map(step=>({id:step.id,start:step.start,end:step.end,title:step.title,explanation:step.explanation,generated:bounded(step.generated)?step.generated:normalizedBody(anchor.text.slice(step.start,step.end))}));validateReplaySteps(anchor.text,steps);}catch{continue;}
    const stepIds=new Set(steps.map(step=>step.id)),seen=new Set();
    const refs=item.frameRefs.filter(ref=>ref&&bounded(ref.frameId,200)&&ref.frameId&&Array.isArray(ref.stepIds)&&ref.stepIds.length&&ref.stepIds.every(id=>stepIds.has(id))).map(ref=>({frameId:ref.frameId,stepIds:[...ref.stepIds]}));
    if(!refs.length||refs.some(ref=>ref.stepIds.some(id=>{if(seen.has(id))return true;seen.add(id);return false;}))||seen.size!==steps.length)continue;
    records.push({version:1,id:item.id,label:item.label,mode:item.mode,sourceTarget:{noteId:item.sourceTarget.noteId,frameId:item.sourceTarget.frameId||null},anchor,sourcePreamble:item.sourcePreamble,steps,frameRefs:refs,pinned:item.pinned===true,createdAt:bounded(item.createdAt,40)?item.createdAt:'',updatedAt:bounded(item.updatedAt,40)?item.updatedAt:'',...(item.notationChoices&&typeof item.notationChoices==='object'?{notationChoices:clone(item.notationChoices)}:{})});ids.add(item.id);
  }
  return records;
}

function generatedRange(body,replayId,stepId) {
  const beginning=marker(replayId,stepId,'BEGIN'),ending=marker(replayId,stepId,'END');
  const starts=occurrences(body,beginning),ends=occurrences(body,ending);
  if(starts.length!==1||ends.length!==1)return null;
  const afterBegin=starts[0]+beginning.length;
  const beginEol=body[afterBegin]==='\n'?1:(body[afterBegin]==='\r'&&body[afterBegin+1]==='\n'?2:0);
  if(!beginEol)return null;
  const start=afterBegin+beginEol,end=ends[0];
  const afterEnd=end+ending.length;
  if(end<start||(starts[0]&&body[starts[0]-1]!=='\n')||(end&&body[end-1]!=='\n')||(body[afterEnd]&&body[afterEnd]!=='\r'&&body[afterEnd]!=='\n'))return null;
  return {start,end,source:body.slice(start,end)};
}
function generatedStep(record,step,transform=value=>value) {
  const source=normalizedBody(transform(record.anchor.text.slice(step.start,step.end)));
  if(!source.trim())throw Error('“'+step.title+'” contains only declarations. Combine it with a neighboring content block.');
  return {source,body:[marker(record.id,step.id,'BEGIN'),source+marker(record.id,step.id,'END'),step.explanation.trim()? '\n'+transform(step.explanation):''].filter(Boolean).join('\n')};
}
function plainTitle(title) {return escapeLatexText(String(title||'Derivation'));}

/** A new note is returned; the caller persists it transactionally after an
 * actual compilation preview. Existing notes are never mutated here. */
export function makeDerivationPresentation({sourceTarget,anchor,label='Derivation',mode='frames',steps,sourcePreamble='',mergedPreamble,transformSource=value=>value,settings={},id=newId('note'),recordId=newId('replay'),notationChoices={}}={}) {
  if(!normalizedAnchor(anchor))throw Error('Choose a source passage for this derivation.');
  if(!['frames','progressive'].includes(mode))throw Error('Choose progressive reveals or separate slides.');
  if(!sourceTarget?.noteId)throw Error('The source note is missing.');
  validateReplaySteps(anchor.text,steps);
  if(mode==='progressive'&&/\\(?:pause|onslide|only|uncover|visible|invisible|alt|temporal)\b|\\begin\s*\{(?:onlyenv|uncoverenv|visibleenv|invisibleenv|altenv|overprint|overlayarea)\}/.test(anchor.text))throw Error('This source already contains overlay commands. Use separate slides or remove those commands before generating progressive reveals.');
  const validLabel=validateDerivationTitle(label===undefined?'Derivation':label);
  const now=new Date().toISOString(),record={version:1,id:recordId,label:validLabel,mode,sourceTarget:{noteId:sourceTarget.noteId,frameId:sourceTarget.frameId||null},anchor:clone(anchor),sourcePreamble:String(sourcePreamble),steps:clone(steps),frameRefs:[],pinned:false,createdAt:now,updatedAt:now,notationChoices:clone(notationChoices)};
  let deck=createBeamerDeck({title:record.label,settings,includeTitlePage:false});
  if(mergedPreamble!==undefined)deck={...deck,...updateBeamerPreamble(deck.source,deck.beamer,mergedPreamble)};
  const generated=record.steps.map(step=>{const result=generatedStep(record,step,transformSource);step.generated=result.source;return result.body;});
  const groups=mode==='progressive'?[record.steps]:record.steps.map(step=>[step]);
  for(let index=0;index<groups.length;index++){
    const group=groups[index],body=mode==='progressive'?generated.join('\n\n\\pause\n\n'):generated[index];
    let frameId;
    if(index===0){frameId=parseBeamerDeck(deck.source,deck.beamer).frames[0].id;deck={...deck,...updateBeamerFrame(deck.source,deck.beamer,frameId,body)};deck={...deck,...setBeamerFrameTitle(deck.source,deck.beamer,frameId,plainTitle(mode==='progressive'?record.label:group[0].title),{latex:true})};}
    else {deck={...deck,...insertBeamerFrame(deck.source,deck.beamer,{title:group[0].title,body})};frameId=deck.selectedFrameId;}
    record.frameRefs.push({frameId,stepIds:group.map(step=>step.id)});
  }
  deck={...deck,...beamerFragileSource(deck.source,deck.beamer)};
  deck={...deck,...manageBeamerDeck(deck.source,deck.beamer)};
  return {id,title:record.label,kind:'beamer',source:deck.source,beamer:deck.beamer,preamble:'',derivationReplays:[record],updatedAt:now};
}

/** Only generated source spans are replaced. All other bytes inside existing
 * frames (including explanations, hand formatting and frame titles) survive. */
export function planDerivationUpdate(deck,record,{anchor,steps=remapReplaySteps(record,anchor?.text),sourcePreamble=record.sourcePreamble,mergedPreamble,transformSource=value=>value,allowOverwrite=false,notationChoices=record.notationChoices||{}}={}) {
  if(record.pinned)return {ok:false,requiresCopy:true,error:'This version is pinned. Unpin it or create an updated copy.'};
  if(!normalizedAnchor(anchor)||!steps)return {ok:false,requiresCopy:true,error:'The source changed across step boundaries. Review the steps and create an updated copy.'};
  try{validateReplaySteps(anchor.text,steps);}catch(error){return {ok:false,requiresCopy:true,error:error.message};}
  if(steps.length!==record.steps.length||steps.some((step,index)=>step.id!==record.steps[index].id))return {ok:false,requiresCopy:true,error:'The step arrangement changed. Create an updated copy to preserve your existing slide edits.'};
  const parsed=parseBeamerDeck(deck.source,deck.beamer);if(!parsed.editable)return {ok:false,requiresCopy:true,error:'The current deck contains custom frame structure. Create an updated copy.'};
  const updatedRecord={...clone(record),anchor:clone(anchor),steps:clone(steps),sourcePreamble:String(sourcePreamble),notationChoices:clone(notationChoices),updatedAt:new Date().toISOString()},conflicts=[],patches=[];
  for(const ref of record.frameRefs){const frame=parsed.frames.find(frame=>frame.id===ref.frameId);if(!frame)return {ok:false,requiresCopy:true,error:'A linked frame was deleted. Create an updated copy.'};const ranges=[];
    for(const stepId of ref.stepIds){const old=record.steps.find(step=>step.id===stepId),step=updatedRecord.steps.find(step=>step.id===stepId),range=generatedRange(frame.body,record.id,stepId);if(!range)return {ok:false,requiresCopy:true,error:'A generated source marker was removed or duplicated. Create an updated copy to preserve the current slide.'};
      const replacement=normalizedBody(transformSource(anchor.text.slice(step.start,step.end)));step.generated=replacement;
      if(range.source.replace(/\r\n/g,'\n')!==old.generated.replace(/\r\n/g,'\n'))conflicts.push({frameId:frame.id,frameTitle:frame.title,stepId,title:old.title,previous:old.generated,current:range.source,incoming:replacement});
      ranges.push({...range,text:replacement});
    }
    let body=frame.body;for(const range of ranges.sort((a,b)=>b.start-a.start))body=body.slice(0,range.start)+range.text+body.slice(range.end);patches.push({frameId:frame.id,body});
  }
  if(conflicts.length&&!allowOverwrite)return {ok:false,requiresReview:true,conflicts,error:'Generated source was edited in the presentation. Review the differences before replacing those ranges, or create an updated copy.'};
  let candidate=clone(deck);for(const patch of patches)candidate={...candidate,...updateBeamerFrame(candidate.source,candidate.beamer,patch.frameId,patch.body)};
  if(mergedPreamble!==undefined)candidate={...candidate,...updateBeamerPreamble(candidate.source,candidate.beamer,mergedPreamble)};
  candidate={...candidate,...beamerFragileSource(candidate.source,candidate.beamer)};
  if(candidate.frameCallouts){const frames=parseBeamerDeck(candidate.source,candidate.beamer).frames;for(const ref of record.frameRefs){const cards=candidate.frameCallouts[ref.frameId],frame=frames.find(item=>item.id===ref.frameId);if(cards&&frame){const mapped=remapCallouts(cards.source,frame.body,cards.callouts);if(mapped.length)candidate.frameCallouts[ref.frameId]={source:frame.body,callouts:mapped};else delete candidate.frameCallouts[ref.frameId];}}}
  candidate.derivationReplays=normalizeDerivationReplays(deck.derivationReplays).map(item=>item.id===record.id?updatedRecord:item);candidate.updatedAt=updatedRecord.updatedAt;
  return {ok:true,note:candidate,record:updatedRecord,conflicts};
}

export function pinDerivationReplay(deck,id,pinned) {
  const records=normalizeDerivationReplays(deck.derivationReplays);if(!records.some(record=>record.id===id))throw Error('This linked derivation no longer exists.');
  return {...clone(deck),derivationReplays:records.map(record=>record.id===id?{...record,pinned:!!pinned,updatedAt:new Date().toISOString()}:record),updatedAt:new Date().toISOString()};
}

/** Used by backup import after assigning new IDs. Unmapped external references
 * remain unresolved rather than binding themselves to a note with the same title. */
export function remapDerivationReferences(value,noteIds) {
  return normalizeDerivationReplays(value).map(record=>({...record,sourceTarget:{...record.sourceTarget,noteId:noteIds instanceof Map?(noteIds.get(record.sourceTarget.noteId)||record.sourceTarget.noteId):(noteIds?.[record.sourceTarget.noteId]||record.sourceTarget.noteId)}}));
}

export function replayGeneratedRanges(body,record) {
  return record.steps.map(step=>({step,...generatedRange(String(body??''),record.id,step.id)})).filter(range=>safeInteger(range.start));
}
