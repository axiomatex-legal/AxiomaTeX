import {parseBeamerDeck,beamerUserPreamble,updateBeamerFrame,updateBeamerPreamble} from './beamer-model.mjs';
import {normalizeCallouts,remapCallouts} from './callouts.mjs';
import {extractDocumentBody,latexDefinitionDeclarations,latexPackageDeclarations} from './core.mjs';
import {sourceLimitError} from './document-limits.mjs';

/** Resolve an editable note or a single frame without exposing protected frame
 * wrappers as user content. All offsets are UTF-16, like the existing editors. */
export function readResearchTarget(vault,target={}) {
  target=target||{};
  const noteId=target.noteId||target.documentId,note=vault?.notes?.find(item=>item.id===noteId);
  if(!note)return null;
  const kind=note.kind||'note',localPreamble=kind==='render'?'':typeof note.preamble==='string'?note.preamble:String(vault.settings?.preamble||'');
  if(target.frameId){
    const frame=parseBeamerDeck(note.source,note.beamer).frames.find(item=>item.id===target.frameId);
    if(!frame)return null;
    const preamble=beamerUserPreamble(note.source);
    return {noteId:note.id,kind,frameId:frame.id,source:frame.body,preamble,extraPreamble:localPreamble,
      effectivePreamble:[preamble,localPreamble].filter(Boolean).join('\n'),
      title:frame.title||'Slide '+(frame.index+1),note,frame,noteSource:note.source};
  }
  return {noteId:note.id,kind,frameId:null,source:note.source,preamble:localPreamble,extraPreamble:'',effectivePreamble:kind==='render'?'':localPreamble,
    title:note.title,note,noteSource:note.source};
}

export function captureResearchContext(vault,input={},vaultToken=input.vaultToken) {
  if(input.vaultToken!==undefined&&vaultToken!==input.vaultToken)throw Error('The vault changed. Select the content again in the intended vault.');
  const target=readResearchTarget(vault,input);
  if(!target)throw Error('This note or slide is no longer available.');
  if(typeof input.source==='string'&&input.source!==target.source&&!(target.frameId&&input.source+'\n'===target.source))
    throw Error('The source changed. Select the current content and open Research again.');
  const start=Math.max(0,Math.min(target.source.length,Number.isInteger(input.start)?input.start:0));
  const end=Math.max(start,Math.min(target.source.length,Number.isInteger(input.end)?input.end:start));
  const {note,frame,...context}=target;
  return {...context,start,end,vaultToken};
}

export function researchContextMatches(vault,context) {
  const current=readResearchTarget(vault,context);
  return !!current&&current.source===context.source&&
    (context.kind===undefined||current.kind===context.kind)&&
    (context.preamble===undefined||current.preamble===context.preamble)&&
    (context.extraPreamble===undefined||current.extraPreamble===context.extraPreamble)&&
    (context.effectivePreamble===undefined||current.effectivePreamble===context.effectivePreamble);
}

/** Render documents own their complete header. Put reviewed additions in that
 * source and shift only body offsets; never enable an inherited side preamble. */
export function prepareResearchCandidate(context,{source=context.source,preamble=context.preamble,start=context.start,end=context.end}={}) {
  let value=String(source),definitions=String(preamble??'');
  if(context.kind==='render'&&definitions){
    const document=extractDocumentBody(value);
    if(!document.isFullDocument)throw Error('Finish the document structure in Source before inserting new definitions.');
    const at=document.preamble.length,insert=(at&&!value.slice(0,at).endsWith('\n')?'\n':'')+definitions+(definitions.endsWith('\n')?'':'\n');
    value=value.slice(0,at)+insert+value.slice(at);definitions='';
    if(Number.isInteger(start)&&start>=at)start+=insert.length;
    if(Number.isInteger(end)&&end>=at)end+=insert.length;
  }
  return {source:value,preamble:definitions,start,end};
}

/** Keep editable local declarations separate from the effective definitions
 * consulted by notation analysis. Excerpts retain earlier body declarations. */
export function researchNotationInputs(target,incoming,{range,choices={}}={}) {
  const document=extractDocumentBody(incoming.source),body=document.isFullDocument?document.body:incoming.source;
  const prefix=range?[...latexDefinitionDeclarations(body),...latexPackageDeclarations(body)].filter(span=>span.end<=range.start).map(span=>body.slice(span.start,span.end)).join('\n'):'';
  const setup=preamble=>[preamble,document.isFullDocument?document.preamble:'',prefix].filter(Boolean).join('\n');
  return {incomingSource:body.slice(range?.start||0,range?.end??body.length),incomingPreamble:setup(incoming.preamble),incomingEffectivePreamble:setup(incoming.effectivePreamble??incoming.preamble),
    targetSource:target.source,targetPreamble:target.preamble,targetExtraPreamble:target.extraPreamble||'',targetEffectivePreamble:target.effectivePreamble,targetBeamer:!!target.frameId,choices};
}

/** Apply an already-reviewed candidate in place. The caller owns the save or
 * rollback transaction; no source outside the selected target is replaced. */
export function applyResearchTarget(vault,context,{source,preamble}={}) {
  if(!researchContextMatches(vault,context))throw Error('The note or its preamble changed. Preview the current source before applying.');
  const target=readResearchTarget(vault,context),note=target.note;
  const {source:value,preamble:definitions}=prepareResearchCandidate(target,{source:source===undefined?target.source:source,preamble:preamble===undefined?target.preamble:preamble});
  const sourceError=sourceLimitError(value);if(sourceError)throw Error(sourceError);
  if(definitions.length>120000)throw Error('This change exceeds the note or preamble limit. Split the material into smaller notes.');
  if(target.frameId){
    let result={source:note.source,beamer:note.beamer};
    if(value!==target.source)result=updateBeamerFrame(result.source,result.beamer,target.frameId,value);
    if(definitions!==target.preamble)result=updateBeamerPreamble(result.source,result.beamer,definitions);
    const frame=parseBeamerDeck(result.source,result.beamer).frames.find(item=>item.id===target.frameId);
    if(!frame)throw Error('The frame could not be updated safely.');
    const previous=note.frameCallouts?.[target.frameId];
    if(previous){
      const cards=remapCallouts(previous.source,frame.body,previous.callouts);
      if(cards.length)note.frameCallouts[target.frameId]={source:frame.body,callouts:cards};
      else delete note.frameCallouts[target.frameId];
    }
    note.source=result.source;note.beamer=result.beamer;
  }else{
    note.callouts=remapCallouts(target.source,value,normalizeCallouts(note.callouts,target.source));
    note.source=value;
    if(preamble!==undefined&&target.kind!=='render')note.preamble=definitions;
  }
  const documentError=sourceLimitError(note.source);if(documentError)throw Error(documentError);
  note.updatedAt=new Date().toISOString();return note;
}

export function restoreResearchNote(note,before) {
  for(const key of Object.keys(note))if(!(key in before))delete note[key];
  Object.assign(note,structuredClone(before));
}

export function commitResearchTarget(store,context,changes,{origin='research-notation'}={}) {
  if(context.vaultToken!==store.info.token)return {ok:false,error:'The vault changed. Open Research again in the intended vault.'};
  const target=readResearchTarget(store.current,context);
  if(!target)return {ok:false,error:'This note or slide is no longer available.'};
  const before=structuredClone(target.note);
  try{
    const note=applyResearchTarget(store.current,context,changes);
    if(JSON.stringify(store.current).length>24000000)throw Error('The vault is full. Move some notes before adding more content.');
    if(!store.save(origin))throw Error(store.error||'The change could not be saved.');
    return {ok:true,note};
  }catch(error){restoreResearchNote(target.note,before);store.notify?.('research-rollback');return {ok:false,error:error.message||String(error)};}
}
