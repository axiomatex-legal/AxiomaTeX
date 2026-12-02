import {beamerFingerprint} from './beamer-model.mjs';
/** Rehearsal data never changes a deck's LaTeX or parser-owned metadata.
 * Timings use a monotonic clock; wall-clock dates only identify saved runs. */
export const REHEARSAL_LIMITS=Object.freeze({frames:2000,pages:20000,sections:200,history:20,metadataChars:1500000,targetMs:86400000});
const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw Error('Rehearsal data: '+message);};
const keys=(value,allowed)=>{if(!plain(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail('unsupported or invalid fields. Keep the original vault or backup.');};
const string=(value,max,{empty=false}={})=>{if(typeof value!=='string'||value.length>max||!empty&&!value)fail('invalid text or identifier.');return value;};
const integer=(value,min,max)=>{if(!Number.isSafeInteger(value)||value<min||value>max)fail('invalid timing or count.');return value;};
const duration=value=>integer(value,0,Number.MAX_SAFE_INTEGER);
const target=value=>integer(value,0,REHEARSAL_LIMITS.targetMs);
const fingerprint=value=>{if(typeof value!=='string'||!/^[a-f0-9]{16,64}$/.test(value))fail('invalid revision fingerprint.');return value;};
const date=value=>{string(value,40);if(!Number.isFinite(Date.parse(value)))fail('invalid run date.');return value;};
const list=(value,max,read,key)=>{if(!Array.isArray(value)||value.length>max)fail('too many or invalid records.');const seen=new Set();return value.map(item=>{const row=read(item);if(key){const id=key(row);if(seen.has(id))fail('duplicate records.');seen.add(id);}return row;});};
function anchor(value){keys(value,['frameId','guardId','fingerprint']);return {frameId:string(value.frameId,240),guardId:string(value.guardId,240,{empty:true}),fingerprint:fingerprint(value.fingerprint)};}
function frameTarget(value){keys(value,['frameId','guardId','fingerprint','targetMs']);return {...anchor({frameId:value.frameId,guardId:value.guardId,fingerprint:value.fingerprint}),targetMs:target(value.targetMs)};}
function sectionTarget(value){keys(value,['id','title','start','end','targetMs']);return {id:string(value.id,240),title:string(value.title,160),start:anchor(value.start),end:anchor(value.end),targetMs:target(value.targetMs)};}
function report(value){
 keys(value,['id','revision','startedAt','updatedAt','status','elapsedMs','totalTargetMs','page','pageCount','frameCount','slides','generated','sections']);
 if(!['paused','finished','interrupted'].includes(value.status))fail('invalid saved run status.');
 const pageCount=integer(value.pageCount,1,REHEARSAL_LIMITS.pages),frameCount=integer(value.frameCount,0,REHEARSAL_LIMITS.frames);
 const slides=list(value.slides,REHEARSAL_LIMITS.frames,row=>{keys(row,['frameId','fingerprint','title','index','elapsedMs','targetMs']);return {frameId:string(row.frameId,240),fingerprint:fingerprint(row.fingerprint),title:string(row.title,160,{empty:true}),index:integer(row.index,0,Math.max(0,frameCount-1)),elapsedMs:duration(row.elapsedMs),targetMs:target(row.targetMs)};},row=>row.frameId);
 if(slides.length>frameCount||new Set(slides.map(row=>row.index)).size!==slides.length)fail('saved slide identities do not match the captured frame count.');
 const generated=list(value.generated,REHEARSAL_LIMITS.pages,row=>{keys(row,['page','elapsedMs']);return {page:integer(row.page,1,pageCount),elapsedMs:duration(row.elapsedMs)};},row=>row.page);
 const sections=list(value.sections,REHEARSAL_LIMITS.sections,row=>{keys(row,['id','title','elapsedMs','targetMs']);return {id:string(row.id,240),title:string(row.title,160),elapsedMs:duration(row.elapsedMs),targetMs:target(row.targetMs)};},row=>row.id);
 const elapsedMs=duration(value.elapsedMs),sum=[...slides,...generated].reduce((total,row)=>total+row.elapsedMs,0);
 // Per-bucket integer rounding is allowed; every real interval is accounted for.
 if(Math.abs(sum-elapsedMs)>slides.length+generated.length+1)fail('saved slide timings do not match the run total.');
 if(sections.some(row=>row.elapsedMs>elapsedMs+1))fail('section time exceeds the complete run.');
 return {id:string(value.id,240),revision:fingerprint(value.revision),startedAt:date(value.startedAt),updatedAt:date(value.updatedAt),status:value.status,elapsedMs,totalTargetMs:target(value.totalTargetMs),page:integer(value.page,1,pageCount),pageCount,frameCount,slides,generated,sections};
}

/** Strict, lossless validation is shared with portable backup import. Unknown
 * versions/fields are refused instead of being silently stripped. */
export function normalizeBeamerRehearsal(value){
 if(value===undefined)return {version:1,retention:10,targets:{totalMs:0,frames:[],sections:[]},history:[]};
 keys(value,['version','retention','targets','history']);if(value.version!==1)fail('this version is not supported by this application.');
 keys(value.targets,['totalMs','frames','sections']);
 const result={version:1,retention:integer(value.retention,1,REHEARSAL_LIMITS.history),targets:{totalMs:target(value.targets.totalMs),frames:list(value.targets.frames,REHEARSAL_LIMITS.frames,frameTarget,row=>row.frameId),sections:list(value.targets.sections,REHEARSAL_LIMITS.sections,sectionTarget,row=>row.id)},history:list(value.history,REHEARSAL_LIMITS.history,report,row=>row.id)};
 if(JSON.stringify(value).length>REHEARSAL_LIMITS.metadataChars)fail('saved targets and history exceed the rehearsal data limit.');
 return result;
}

/** Historical fingerprints are labels, not an authorization or security hash.
 * Live revision checks always compare the complete compile signature. */
function legacyRehearsalFingerprint(value){let a=0x811c9dc5,b=0x9e3779b9;const text=String(value??'');for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x85ebca6b);b^=b>>>13;}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');}
export function rehearsalFingerprint(value){return beamerFingerprint(String(value??''));}
export function matchesRehearsalFingerprint(frame,savedFingerprint){if(!frame||!savedFingerprint)return false;const current=frame.fingerprint||rehearsalFingerprint(frame.source||frame.body||'');if(savedFingerprint===current)return true;const legacyInput=frame.source||frame.body||'';return !!legacyInput&&savedFingerprint===legacyRehearsalFingerprint(legacyInput);}
export function rehearsalFrameAnchor(frame){return {frameId:frame.id,guardId:frame.guardId||'',fingerprint:frame.fingerprint||rehearsalFingerprint(frame.source||frame.body||'')};}
function anchorProblem(saved,frame){if(!frame)return 'The selected slide was deleted or could not be identified.';if(saved.guardId&&saved.guardId===(frame.guardId||''))return '';if(matchesRehearsalFingerprint(frame,saved.fingerprint))return '';return 'This slide changed without a matching stable marker. Choose its boundary again.';}

/** Resolve explicit section boundaries once per deck revision, never per tick.
 * Deleted, reversed, overlapping, or uncertain ranges remain visible for repair. */
export function resolveRehearsalTargets(targets,frames){
 const byId=new Map(frames.map((frame,index)=>[frame.id,{...frame,index}])),frameTargets=new Map(),sections=[],issues=[],membership=new Map();
 for(const row of targets.frames){const problem=anchorProblem(row,byId.get(row.frameId));if(problem)issues.push({kind:'frame',id:row.frameId,message:problem});else frameTargets.set(row.frameId,row.targetMs);}
 for(const row of targets.sections){const start=byId.get(row.start.frameId),end=byId.get(row.end.frameId);let problem=anchorProblem(row.start,start)||anchorProblem(row.end,end);if(!problem&&start.index>end.index)problem='The ending slide is now before the starting slide.';
  const ids=!problem?frames.slice(start.index,end.index+1).map(frame=>frame.id):[];if(!problem&&ids.some(id=>membership.has(id)))problem='This section overlaps an earlier section. Choose separate ranges.';
  if(problem){issues.push({kind:'section',id:row.id,title:row.title,message:problem});continue;}
  const section={id:row.id,title:row.title,targetMs:row.targetMs,startFrameId:row.start.frameId,endFrameId:row.end.frameId,frameIds:ids};sections.push(section);for(const id of ids)membership.set(id,row.id);
 }
 return {totalMs:targets.totalMs,frameTargets,sections,issues,membership};
}

export function updateRehearsalHistory(metadata,record){
 const value=normalizeBeamerRehearsal(metadata),checked=report(record);value.history=[checked,...value.history.filter(row=>row.id!==checked.id)].slice(0,value.retention);
 while(value.history.length>1&&JSON.stringify(value).length>REHEARSAL_LIMITS.metadataChars)value.history.pop();
 return normalizeBeamerRehearsal(value);
}

/** A restored deck may acquire different frame IDs. Historical snapshots keep
 * their labels/fingerprints, while references follow the verified frame map. */
export function remapBeamerRehearsal(value,frameIdMap=new Map()){
 if(value===undefined)return undefined;const data=normalizeBeamerRehearsal(value),mapped=id=>frameIdMap.get(id)||id;
 data.targets.frames=data.targets.frames.map(row=>({...row,frameId:mapped(row.frameId)}));
 data.targets.sections=data.targets.sections.map(row=>({...row,start:{...row.start,frameId:mapped(row.start.frameId)},end:{...row.end,frameId:mapped(row.end.frameId)}}));
 data.history=data.history.map(row=>({...row,slides:row.slides.map(slide=>({...slide,frameId:mapped(slide.frameId)}))}));
 return normalizeBeamerRehearsal(data);
}

export function rehearsalPageLabel(snapshot,page){const id=snapshot?.pageFrames?.[page-1],frame=snapshot?.byId?.get(id);if(!frame)return 'PDF page '+page+' · generated page';const pages=snapshot.framePages.get(id)||[],overlay=pages.indexOf(page)+1;return 'Slide '+(frame.index+1)+(pages.length>1?' · overlay '+overlay+' of '+pages.length:'');}
export function formatRehearsalTime(value){const seconds=Math.max(0,Math.floor(Number(value||0)/1000)),s=String(seconds%60).padStart(2,'0'),minutes=Math.floor(seconds/60);return minutes>=60?Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0')+':'+s:minutes+':'+s;}

export class RehearsalTimer {
 constructor({clock=()=>performance.now(),wall=()=>new Date().toISOString(),id=()=>crypto.randomUUID()}={}){this.clock=clock;this.wall=wall;this.id=id;this.phase='ready';this.snapshot=null;this.page=1;this.elapsedMs=0;this.slides=new Map();this.generated=new Map();this.sections=new Map();this.needsSave=false;this.stale=false;this.acceptedCaptured=false;this.reason='';this.runningSince=null;}
 start(snapshot,{page=1}={}){if(!snapshot||!snapshot.pageCount)throw Error('Compile the current slides before starting rehearsal.');if(this.phase==='running')throw Error('Pause or finish the current rehearsal first.');this.snapshot=snapshot;this.runId=this.id();this.startedAt=this.wall();this.phase='running';this.page=Math.max(1,Math.min(snapshot.pageCount,Math.round(page)||1));this.elapsedMs=0;this.slides.clear();this.generated.clear();this.sections.clear();this.stale=false;this.acceptedCaptured=false;this.reason='';this.needsSave=true;this.runningSince=this.clock();return this.view();}
 delta(at=this.clock()){return this.phase==='running'&&this.runningSince!==null?Math.max(0,at-this.runningSince):0;}
 commit(at=this.clock()){const delta=this.delta(at);if(delta){this.elapsedMs+=delta;const frameId=this.snapshot.pageFrames[this.page-1],bucket=frameId?this.slides:this.generated,key=frameId||this.page;bucket.set(key,(bucket.get(key)||0)+delta);const sectionId=frameId&&this.snapshot.targets.membership.get(frameId);if(sectionId)this.sections.set(sectionId,(this.sections.get(sectionId)||0)+delta);this.needsSave=true;}if(this.phase==='running')this.runningSince=at;}
 displayPage(page){if(!this.snapshot||!Number.isInteger(page)||page<1||page>this.snapshot.pageCount||page===this.page)return false;this.commit();this.page=page;this.needsSave=true;return true;}
 pause(reason='Paused'){if(this.phase!=='running')return false;this.commit();this.phase='paused';this.runningSince=null;this.reason=reason;this.needsSave=true;return true;}
 resume(){if(this.phase!=='paused')return false;if(this.stale&&!this.acceptedCaptured)throw Error('Choose whether to continue the captured slides or restart with the updated presentation.');this.phase='running';this.runningSince=this.clock();this.reason='';this.needsSave=true;return true;}
 sourceChanged(signature){if(!this.snapshot)return false;const stale=signature!==this.snapshot.signature;if(stale&&!this.stale){this.pause('The presentation changed.');this.stale=true;this.acceptedCaptured=false;return true;}if(!stale&&this.stale){this.stale=false;this.acceptedCaptured=false;return true;}return false;}
 continueCaptured(){if(!this.snapshot)return false;this.acceptedCaptured=true;return this.resume();}
 finish({interrupted=false,reason=''}={}){if(!this.snapshot||['finished','interrupted'].includes(this.phase))return false;this.commit();this.phase=interrupted?'interrupted':'finished';this.runningSince=null;this.reason=reason;this.needsSave=true;return true;}
 view(at=this.clock()){const delta=this.delta(at),frameId=this.snapshot?.pageFrames[this.page-1],frame=this.snapshot?.byId.get(frameId),sectionId=frameId&&this.snapshot?.targets.membership.get(frameId),section=sectionId&&this.snapshot.targets.sections.find(row=>row.id===sectionId);return {phase:this.phase,page:this.page,elapsedMs:this.elapsedMs+delta,totalTargetMs:this.snapshot?.targets.totalMs||0,frame,frameElapsedMs:(frameId?this.slides.get(frameId):this.generated.get(this.page))||0,frameCurrentMs:((frameId?this.slides.get(frameId):this.generated.get(this.page))||0)+delta,frameTargetMs:frameId?this.snapshot?.targets.frameTargets.get(frameId)||0:0,section,sectionElapsedMs:(this.sections.get(sectionId)||0)+delta,stale:this.stale,acceptedCaptured:this.acceptedCaptured,needsSave:this.needsSave,reason:this.reason};}
 report(){if(!this.snapshot)return null;this.commit();const snapshot=this.snapshot;return report({id:this.runId,revision:snapshot.revision,startedAt:this.startedAt,updatedAt:this.wall(),status:['finished','interrupted'].includes(this.phase)?this.phase:'paused',elapsedMs:Math.round(this.elapsedMs),totalTargetMs:snapshot.targets.totalMs,page:this.page,pageCount:snapshot.pageCount,frameCount:snapshot.frames.length,slides:[...this.slides].map(([frameId,elapsedMs])=>{const frame=snapshot.byId.get(frameId);return {frameId,fingerprint:frame.fingerprint,title:frame.title.slice(0,160),index:frame.index,elapsedMs:Math.round(elapsedMs),targetMs:snapshot.targets.frameTargets.get(frameId)||0};}),generated:[...this.generated].map(([page,elapsedMs])=>({page,elapsedMs:Math.round(elapsedMs)})),sections:snapshot.targets.sections.map(row=>({id:row.id,title:row.title,elapsedMs:Math.round(this.sections.get(row.id)||0),targetMs:row.targetMs}))});}
 markSaved(){this.needsSave=false;}
}
