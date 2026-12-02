/** Explicit mathematical dependencies. This records author decisions; it does not prove them. */
import {parseBeamerDeck} from './beamer-model.mjs';

export const ASSUMPTION_LIMITS=Object.freeze({assumptions:128,dependencies:512,selection:12000,metadata:700000});
const CONTEXT=48;
const clone=value=>structuredClone(value);
const id=prefix=>prefix+'-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
export const assumptionTargetKey=target=>JSON.stringify([target.noteId,target.frameId||null]);
const fail=message=>{throw new Error(message);};
function fingerprint(source){let a=2166136261,b=2246822507;for(let i=0;i<source.length;i++){a=Math.imul(a^source.charCodeAt(i),16777619);b=Math.imul(b^source.charCodeAt(i),3266489909);}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');}
function text(value,name,max,empty=true){if(typeof value!=='string'||value.length>max||(!empty&&!value.trim()))fail('Assumption tracking: '+name+' is invalid or too long.');return value;}
function normalizedAnchor(value){
 if(!value||typeof value!=='object')fail('Assumption tracking contains an invalid source anchor.');
 const noteId=text(value.noteId,'note ID',250,false),frameId=value.frameId==null?null:text(value.frameId,'slide ID',250,false),wholeFrame=value.wholeFrame===true;
 if(wholeFrame&&!frameId)fail('A whole-slide dependency must refer to a slide.');
 const start=Number(value.start),end=Number(value.end);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start)fail('Assumption tracking contains invalid source offsets.');
 const content=text(value.text??'','selected text',ASSUMPTION_LIMITS.selection);
 if(!wholeFrame&&end-start!==content.length)fail('Assumption tracking source offsets do not match the saved selection.');
 return {noteId,frameId,start:wholeFrame?0:start,end:wholeFrame?0:end,text:wholeFrame?'':content,before:text(value.before??'','anchor context',CONTEXT),after:text(value.after??'','anchor context',CONTEXT),status:value.status==='unresolved'?'unresolved':'resolved',...(wholeFrame?{wholeFrame:true}:{}),...(/^[a-f0-9]{16}$/.test(value.sourceHash||'')?{sourceHash:value.sourceHash}:{}),...(typeof value.reason==='string'?{reason:value.reason.slice(0,300)}:{})};
}
export function normalizeAssumptionTracking(value){
 if(value==null)return {version:1,assumptions:[],dependencies:[]};
 if(value.version!==1||!Array.isArray(value.assumptions)||!Array.isArray(value.dependencies))fail('Assumption tracking data has an unsupported format. Keep a backup before changing it.');
 if(value.assumptions.length>ASSUMPTION_LIMITS.assumptions||value.dependencies.length>ASSUMPTION_LIMITS.dependencies)fail('Assumption tracking supports up to 128 hypotheses and 512 dependency links per vault.');
 const assumptions=value.assumptions.map(a=>({id:text(a.id,'hypothesis ID',250,false),name:text(a.name,'hypothesis name',120,false),anchor:normalizedAnchor(a.anchor),currentRevision:Math.max(1,Number.isSafeInteger(a.currentRevision)?a.currentRevision:1),...(typeof a.previousText==='string'?{previousText:text(a.previousText,'previous hypothesis',ASSUMPTION_LIMITS.selection)}:{}),...(typeof a.changedAt==='string'?{changedAt:a.changedAt.slice(0,40)}:{})}));
 if(assumptions.some(a=>a.anchor.wholeFrame||!a.anchor.text))fail('A tracked hypothesis must contain a nonempty selected passage.');
 const ids=new Set(assumptions.map(a=>a.id));if(ids.size!==assumptions.length)fail('Assumption tracking contains duplicate hypothesis IDs.');
 const dependencies=value.dependencies.map(d=>({id:text(d.id,'dependency ID',250,false),assumptionId:text(d.assumptionId,'dependency hypothesis ID',250,false),label:text(d.label||'Dependent content','dependency label',120,false),anchor:normalizedAnchor(d.anchor),reviewedRevision:Math.max(0,Number.isSafeInteger(d.reviewedRevision)?d.reviewedRevision:0),reviewedText:text(d.reviewedText??'','reviewed hypothesis',ASSUMPTION_LIMITS.selection),...(typeof d.reviewedAt==='string'?{reviewedAt:d.reviewedAt.slice(0,40)}:{})}));
 if(new Set(dependencies.map(d=>d.id)).size!==dependencies.length)fail('Assumption tracking contains duplicate dependency IDs.');
 if(dependencies.some(d=>!ids.has(d.assumptionId)))fail('Assumption tracking contains a dependency with no hypothesis.');
 const result={version:1,assumptions,dependencies};
 if(JSON.stringify(result).length>ASSUMPTION_LIMITS.metadata)fail('Assumption tracking exceeds its 700 KB limit. Use shorter selections or remove unused tracking links.');
 return result;
}
export function makeAssumptionAnchor(context,{wholeFrame=false}={}){
 const source=String(context.source??''),start=Number(context.start??0),end=Number(context.end??start);
 if(!wholeFrame&&(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>source.length))fail('Select the exact hypothesis or dependent passage first.');
 if(!wholeFrame&&end-start>ASSUMPTION_LIMITS.selection)fail('Select at most 12,000 characters for one tracked passage.');
 if(wholeFrame&&!context.frameId)fail('Open a Beamer slide to link the whole slide.');
 return normalizedAnchor({noteId:context.noteId,frameId:context.frameId||null,start:wholeFrame?0:start,end:wholeFrame?0:end,text:wholeFrame?'':source.slice(start,end),before:wholeFrame?'':source.slice(Math.max(0,start-CONTEXT),start),after:wholeFrame?'':source.slice(end,end+CONTEXT),status:'resolved',sourceHash:fingerprint(source),wholeFrame});
}
function at(anchor,source,start,end,sourceHash=fingerprint(source)){return {...anchor,start,end,text:source.slice(start,end),before:source.slice(Math.max(0,start-CONTEXT),start),after:source.slice(end,end+CONTEXT),sourceHash,status:'resolved',reason:undefined};}
function missing(anchor,reason){return {...anchor,status:'unresolved',reason};}
function occurrences(source,needle){const found=[];if(!needle)return found;let at=source.indexOf(needle);while(at!==-1&&found.length<=500){found.push(at);at=source.indexOf(needle,at+1);}return found;}
function relocate(anchor,source,excludeStarts=new Set(),sourceHash=fingerprint(source)){
 const found=occurrences(source,anchor.text);if(found.length>500)return missing(anchor,'This selection occurs too often to identify safely. Select a longer passage and relink it.');
 const matches=found.filter(start=>!excludeStarts.has(start));
 if(matches.length===1)return at(anchor,source,matches[0],matches[0]+anchor.text.length,sourceHash);
 const contextual=matches.filter(start=>{const end=start+anchor.text.length;return (!anchor.before||source.slice(Math.max(0,start-anchor.before.length),start)===anchor.before)&&(!anchor.after||source.slice(end,end+anchor.after.length)===anchor.after);});
 if(contextual.length===1)return at(anchor,source,contextual[0],contextual[0]+anchor.text.length,sourceHash);
 return missing(anchor,matches.length?'The saved passage occurs more than once. Select its intended location and relink it.':'The saved passage was removed or changed outside its tracked boundary. Select its current location and relink it.');
}
function sourceChange(before,after){
 let prefix=0;while(prefix<before.length&&prefix<after.length&&before[prefix]===after[prefix])prefix++;
 let suffix=0;while(suffix<before.length-prefix&&suffix<after.length-prefix&&before[before.length-1-suffix]===after[after.length-1-suffix])suffix++;
 let alternateSuffix=0;while(alternateSuffix<Math.min(before.length,after.length)&&before[before.length-1-alternateSuffix]===after[after.length-1-alternateSuffix])alternateSuffix++;
 return {prefix,oldEnd:before.length-suffix,newEnd:after.length-suffix,delta:after.length-before.length,alternatePrefix:Math.min(prefix,Math.min(before.length,after.length)-alternateSuffix),alternateOldEnd:before.length-alternateSuffix};
}
/** Conservative single-change mapping; ambiguous broad replacements remain visible as unresolved. */
export function remapAssumptionAnchor(anchorValue,before,after,knownHash,knownChange){
 const anchor=normalizedAnchor(anchorValue);if(typeof after!=='string')return missing(anchor,'The note or slide is missing. Restore it or relink this entry.');
 if(anchor.wholeFrame)return {...anchor,status:'resolved',reason:undefined};
 const sourceHash=knownHash??fingerprint(after);
 // A deleted/ambiguous selection must never silently attach to a surviving
 // duplicate. Exact target restoration (including Undo) is safe; otherwise the
 // author chooses the replacement explicitly through Relink.
 if(anchor.status==='unresolved')return anchor.sourceHash===sourceHash&&after.slice(anchor.start,anchor.end)===anchor.text?at(anchor,after,anchor.start,anchor.end,sourceHash):anchor;
 if(typeof before!=='string'){
  if(anchor.status==='resolved'&&after.slice(anchor.start,anchor.end)===anchor.text&&anchor.text)return at(anchor,after,anchor.start,anchor.end,sourceHash);
  return relocate(anchor,after,new Set(),sourceHash);
 }
 if(before===after){
  if(anchor.status==='resolved'&&before.slice(anchor.start,anchor.end)===anchor.text&&anchor.text)return at(anchor,after,anchor.start,anchor.end,sourceHash);
  return relocate(anchor,after,new Set(),sourceHash);
 }
 let prior=anchor;
 if(prior.status==='unresolved'||before.slice(prior.start,prior.end)!==prior.text){prior=relocate(prior,before);if(prior.status==='unresolved')return relocate(anchor,after,new Set(),sourceHash);}
 const {prefix,oldEnd,newEnd,delta,alternatePrefix,alternateOldEnd}=knownChange||sourceChange(before,after);
 // Repeated characters/blocks can admit different equally short edits. If
 // those edits would identify different selected ranges, do not guess which
 // occurrence survived. This matters even when the first occurrence happens
 // to remain at its old numeric offset.
 const mappedRange=(left,right)=>right<=prior.start?[prior.start+delta,prior.end+delta]:left>=prior.end?[prior.start,prior.end]:left>=prior.start&&right<=prior.end&&prior.end+delta>prior.start?[prior.start,prior.end+delta]:null;
 if(alternatePrefix!==prefix&&JSON.stringify(mappedRange(prefix,oldEnd))!==JSON.stringify(mappedRange(alternatePrefix,alternateOldEnd)))return missing(prior,'Repeated text makes this edit location ambiguous. Select the intended passage and relink it.');
 if(oldEnd<=prior.start)return at(prior,after,prior.start+delta,prior.end+delta,sourceHash);
 if(prefix>=prior.end)return at(prior,after,prior.start,prior.end,sourceHash);
 if(prefix>=prior.start&&oldEnd<=prior.end){
  const end=prior.end+delta;if(end<=prior.start)return missing(prior,'The tracked passage was deleted. Restore it or select a replacement and relink it.');
  if(end-prior.start>ASSUMPTION_LIMITS.selection)return missing(prior,'The edited passage exceeds 12,000 characters. Select a smaller passage and relink it.');
  return at(prior,after,prior.start,end,sourceHash);
 }
 const unrelated=new Set();
 for(const start of occurrences(after,prior.text)){
  const end=start+prior.text.length;
  if(end<=prefix&&start!==prior.start)unrelated.add(start);
  else if(start>=newEnd&&start-delta!==prior.start)unrelated.add(start);
 }
 return relocate(prior,after,unrelated,sourceHash);
}
function targetReader(vault){
 const notes=new Map((vault?.notes||[]).map(note=>[note.id,note])),decks=new Map();
 return anchor=>{const note=notes.get(anchor.noteId);if(!note)return null;if(!anchor.frameId)return note.source;if(!decks.has(note.id))decks.set(note.id,new Map(parseBeamerDeck(note.source,note.beamer).frames.map(frame=>[frame.id,frame.body])));return decks.get(note.id).get(anchor.frameId)??null;};
}
export function captureAssumptionTargets(vault){
 const targets=new Map(),tracking=normalizeAssumptionTracking(vault?.settings?.assumptionTracking),read=targetReader(vault);
 for(const record of [...tracking.assumptions,...tracking.dependencies]){const key=assumptionTargetKey(record.anchor);if(!targets.has(key))targets.set(key,read(record.anchor));}
 return targets;
}
/** Pure: callers commit this result only when the corresponding vault save succeeds. */
export function reconcileAssumptionTracking(vault,beforeTargets){
 const tracking=normalizeAssumptionTracking(vault?.settings?.assumptionTracking),targets=new Map(),hashes=new Map(),changes=new Map(),read=targetReader(vault);
 const remap=anchor=>{const key=assumptionTargetKey(anchor);if(!targets.has(key)){const source=read(anchor);targets.set(key,source);hashes.set(key,typeof source==='string'?fingerprint(source):null);const before=beforeTargets?.get?.(key);if(typeof before==='string'&&typeof source==='string'&&before!==source)changes.set(key,sourceChange(before,source));}return remapAssumptionAnchor(anchor,beforeTargets?.get?.(key),targets.get(key),hashes.get(key),changes.get(key));};
 for(const assumption of tracking.assumptions){const previous=assumption.anchor;assumption.anchor=remap(previous);if(assumption.anchor.status==='resolved'&&assumption.anchor.text!==previous.text){assumption.previousText=previous.text;assumption.currentRevision++;assumption.changedAt=new Date().toISOString();}}
 for(const dependency of tracking.dependencies)dependency.anchor=remap(dependency.anchor);
 return normalizeAssumptionTracking(tracking);
}
export function assumptionDependencyStatus(trackingValue,dependency){
 const assumption=trackingValue.assumptions.find(a=>a.id===dependency.assumptionId);
 if(!assumption||assumption.anchor.status!=='resolved'||dependency.anchor.status!=='resolved')return 'unresolved';
 return dependency.reviewedRevision===assumption.currentRevision&&dependency.reviewedText===assumption.anchor.text?'reviewed':'needs-review';
}
export function assumptionReviewSummary(value){
 const tracking=normalizeAssumptionTracking(value),result={assumptions:tracking.assumptions.length,dependencies:tracking.dependencies.length,needsReview:0,unresolved:tracking.assumptions.filter(a=>a.anchor.status==='unresolved').length};
 for(const d of tracking.dependencies){const status=assumptionDependencyStatus(tracking,d);if(status==='needs-review')result.needsReview++;if(status==='unresolved')result.unresolved++;}
 return result;
}
export function addTrackedAssumption(value,context,name){const tracking=normalizeAssumptionTracking(value),assumption={id:id('hypothesis'),name:String(name||'').trim(),anchor:makeAssumptionAnchor(context),currentRevision:1};tracking.assumptions.push(assumption);return {tracking:normalizeAssumptionTracking(tracking),assumption};}
export function addAssumptionDependency(value,assumptionId,context,{label='',wholeFrame=false}={}){
 const tracking=normalizeAssumptionTracking(value),assumption=tracking.assumptions.find(a=>a.id===assumptionId);if(!assumption)fail('That hypothesis no longer exists.');
 if(assumption.anchor.status!=='resolved')fail('Relink the unresolved hypothesis before creating a dependency.');
 const anchor=makeAssumptionAnchor(context,{wholeFrame});
 if(tracking.dependencies.some(d=>d.assumptionId===assumptionId&&assumptionTargetKey(d.anchor)===assumptionTargetKey(anchor)&&!!d.anchor.wholeFrame===!!anchor.wholeFrame&&d.anchor.start===anchor.start&&d.anchor.end===anchor.end))fail('This passage is already linked to this hypothesis.');
 const dependency={id:id('dependency'),assumptionId,label:String(label||context.title||'Dependent content').trim(),anchor,reviewedRevision:assumption.currentRevision,reviewedText:assumption.anchor.text};tracking.dependencies.push(dependency);return {tracking:normalizeAssumptionTracking(tracking),dependency};
}
export function markAssumptionReviewed(value,dependencyId){const tracking=normalizeAssumptionTracking(value),dependency=tracking.dependencies.find(d=>d.id===dependencyId);if(!dependency)fail('That dependency no longer exists.');const a=tracking.assumptions.find(a=>a.id===dependency.assumptionId);if(a?.anchor.status!=='resolved'||dependency.anchor.status!=='resolved')fail('Relink the unresolved source before marking this dependency reviewed.');dependency.reviewedRevision=a.currentRevision;dependency.reviewedText=a.anchor.text;dependency.reviewedAt=new Date().toISOString();return tracking;}
export function relinkAssumptionRecord(value,recordId,context,{wholeFrame=false}={}){const tracking=normalizeAssumptionTracking(value),a=tracking.assumptions.find(a=>a.id===recordId),record=a||tracking.dependencies.find(d=>d.id===recordId);if(!record)fail('That tracking entry no longer exists.');record.anchor=makeAssumptionAnchor(context,{wholeFrame:a?false:wholeFrame});if(a){a.previousText=normalizeAssumptionTracking(value).assumptions.find(a=>a.id===recordId).anchor.text;a.currentRevision++;a.changedAt=new Date().toISOString();}return normalizeAssumptionTracking(tracking);}
/** IDs supplied by the backup importer must include every referenced imported note. */
export function mergeAssumptionTracking(currentValue,importedValue,noteIdMap,{frameIdMap={}}={}){
 const current=normalizeAssumptionTracking(currentValue),incoming=normalizeAssumptionTracking(importedValue),lookup=(map,key)=>map instanceof Map?map.get(key):map?.[key],hypotheses=new Map();
 const remapAnchor=anchor=>{const noteId=lookup(noteIdMap,anchor.noteId);if(!noteId)fail('Cannot import assumption tracking without a matching imported note: '+anchor.noteId);const frameId=anchor.frameId?(lookup(frameIdMap,assumptionTargetKey(anchor))||lookup(frameIdMap,anchor.frameId)||anchor.frameId):null;return {...anchor,noteId,frameId};};
 for(const a of incoming.assumptions){const next=id('hypothesis');hypotheses.set(a.id,next);current.assumptions.push({...clone(a),id:next,anchor:remapAnchor(a.anchor)});}
 for(const d of incoming.dependencies)current.dependencies.push({...clone(d),id:id('dependency'),assumptionId:hypotheses.get(d.assumptionId),anchor:remapAnchor(d.anchor)});
 return normalizeAssumptionTracking(current);
}
