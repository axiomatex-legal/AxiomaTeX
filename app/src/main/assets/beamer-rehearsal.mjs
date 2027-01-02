import {beamerSpeakerNotes} from './beamer-model.mjs';
import {REHEARSAL_LIMITS,RehearsalTimer,normalizeBeamerRehearsal,rehearsalFingerprint,resolveRehearsalTargets,updateRehearsalHistory} from './beamer-rehearsal-model.mjs';

/** One rehearsal belongs to one existing DeckSession. Only its active preview
 * owns page timing; duplicate previews retain their ordinary navigation. */
export function createBeamerRehearsal({session,store,onError=()=>{},timer=new RehearsalTimer()}){
 const token=store.info.token,listeners=new Set();let owner=null,destroyed=false,pending=null,lastError='',saving=false,removedRunId=null,deferredSaveTimer=null;
 const current=()=>!destroyed&&store.info.token===token&&!!session.note;
 const emit=()=>{for(const listener of listeners)listener();};
 const clearDeferredSave=()=>{if(deferredSaveTimer){clearTimeout(deferredSaveTimer);deferredSaveTimer=null;}};
 const data=()=>normalizeBeamerRehearsal(session.note?.beamerRehearsal);
 function write(value,{save=true}={}){
  if(!current()){lastError='The vault or presentation changed. Reopen this rehearsal in its original vault.';return false;}
  const candidate=normalizeBeamerRehearsal(value);session.note.beamerRehearsal=candidate;pending=candidate;
  if(!save){emit();return true;}
  clearDeferredSave();
  saving=true;let ok=false;try{ok=store.save('beamer-rehearsal');}catch(error){lastError=error.message;}finally{saving=false;}
  if(ok){pending=null;lastError='';timer.markSaved();}else lastError=store.error||lastError||'The rehearsal could not be saved. Its result is kept in this vault for retry or backup.';
  emit();if(!ok)onError(lastError);return ok;
 }
 function checkpoint({save=true}={}){
  if(!current())return false;
  try{if(timer.snapshot&&timer.runId!==removedRunId){const record=timer.report();return write(updateRehearsalHistory(data(),record),{save});}if(pending)return write(pending,{save});return !save||store.save('beamer-rehearsal');}
  catch(error){lastError=error.message;emit();onError(lastError);return false;}
 }
 function scheduleDeferredSave(){
  clearDeferredSave();
  deferredSaveTimer=setTimeout(()=>{
   deferredSaveTimer=null;
   if(!current()||!pending)return;
   if(typeof store.autosave==='function'){
    saving=true;
    Promise.resolve(store.autosave('beamer-rehearsal')).then(res=>{
     saving=false;
     if(!current())return;
     if(res?.ok&&res.current!==false){pending=null;lastError='';timer.markSaved();emit();}
     else if(res&&res.ok===false){lastError=res.error||store.error||'The rehearsal could not be saved. Its result is kept in this vault for retry or backup.';emit();onError(lastError);}
    }).catch(err=>{
     saving=false;
     if(!current())return;
     lastError=err?.message||store.error||'The rehearsal could not be saved. Its result is kept in this vault for retry or backup.';emit();onError(lastError);
    });
   }else checkpoint();
  },500);
 }
 const unsubscribe=session.subscribe(event=>{
  if(!current())return;
  if(['source','frame-body','status','compiled'].includes(event.type)){
   const wasRunning=timer.phase==='running';
   if(timer.sourceChanged(session.signature)){
    if(timer.phase==='paused'&&(wasRunning||timer.needsSave)){
     if(event.type==='frame-body'||event.staged){if(checkpoint({save:false}))scheduleDeferredSave();}
     else checkpoint();
    }else emit();
   }
  }
  // A later ordinary vault save also persists an earlier failed rehearsal save.
  if(event.type==='saved'&&event.saved!==false&&event.savedCurrent!==false&&(event.saved===true||event.origin===undefined)&&!saving&&pending&&session.note.beamerRehearsal===pending&&!store.error){clearDeferredSave();pending=null;lastError='';timer.markSaved();emit();}
 });
 return {
  timer,get owner(){return owner;},get error(){return lastError;},get unsaved(){return (!!pending&&!deferredSaveTimer)||!!lastError;},get snapshot(){return timer.snapshot;},getData:data,
  subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
  claim(id){if(!current())throw Error('Reopen this presentation before rehearsing.');if(owner&&owner!==id)throw Error('A rehearsal is open in another preview of this deck. Close that Rehearse view first.');data();owner=id;emit();return true;},
  release(id,{force=false,save=true}={}){if(owner!==id)return true;if(timer.phase==='running')timer.pause('Rehearsal view closed.');if(!save){owner=null;emit();return true;}const ok=!timer.snapshot||checkpoint();if(!ok&&!force)return false;owner=null;emit();return ok;},
  async capture(result,pageCount){
   if(!current()||result?.signature!==session.signature||!result.pdf)throw Error('Compile the current presentation successfully before starting rehearsal.');
   if(!Number.isInteger(pageCount)||pageCount<1||pageCount>REHEARSAL_LIMITS.pages)throw Error('Rehearsal supports up to 20,000 rendered PDF pages. The presentation and its PDF are preserved.');
   const signature=session.signature,metadata=data(),frames=session.parsed.frames.map((frame,index)=>{const notes=beamerSpeakerNotes(frame.body);return {id:frame.id,index,title:String(frame.title||'Slide '+(index+1)),guardId:frame.guardId||'',fingerprint:frame.fingerprint||rehearsalFingerprint(frame.source),notes:notes.editable?notes.text:'',notesEditable:notes.editable};});
   if(frames.length>REHEARSAL_LIMITS.frames)throw Error('Rehearsal supports up to 2,000 logical slides.');
   const byId=new Map(frames.map(frame=>[frame.id,frame])),pageFrames=Array.from({length:pageCount},(_,i)=>byId.has(result.pageFrames?.[i])?result.pageFrames[i]:null),framePages=new Map();pageFrames.forEach((id,i)=>{if(id){if(!framePages.has(id))framePages.set(id,[]);framePages.get(id).push(i+1);}});
   const bytes=new TextEncoder().encode(signature),revision=globalThis.crypto?.subtle?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join(''):rehearsalFingerprint(signature);
   if(!current()||signature!==session.signature||result!==session.result)throw Error('The presentation changed while rehearsal was being prepared. Start again with its current slides.');
   return {signature,revision,title:session.note.title,result,frames,byId,pageCount,pageFrames,framePages,targets:resolveRehearsalTargets(metadata.targets,frames)};
  },
  start(id,snapshot,page=1){if(owner!==id||!current())return false;if(snapshot.signature!==session.signature)throw Error('The presentation changed. Prepare its current slides again.');timer.start(snapshot,{page});lastError='';emit();return true;},
  pageDisplayed(id,page,signature){if(owner!==id||timer.snapshot?.signature!==signature||!current())return false;const changed=timer.displayPage(page);if(changed)emit();return changed;},
  pause(reason='Paused'){timer.pause(reason);const ok=checkpoint();emit();return ok;},
  resume(){if(!current())return false;if(pending&&!checkpoint())return false;const ok=timer.resume();emit();return ok;},
  continueCaptured(){if(!current())return false;if(pending&&!checkpoint())return false;const ok=timer.continueCaptured();emit();return ok;},
  finish(options={}){timer.finish(options);const ok=checkpoint();emit();return ok;},
  saveTargets(targets,retention){try{const value=data();value.targets=targets;value.retention=retention;value.history=value.history.slice(0,retention);return write(value);}catch(error){lastError=error.message;emit();onError(lastError);return false;}},
  removeRun(id){try{if(id===timer.runId&&!['finished','interrupted'].includes(timer.phase))throw Error('Finish the current rehearsal before deleting its saved timing result.');const value=data();value.history=value.history.filter(row=>row.id!==id);if(id===timer.runId)removedRunId=id;return write(value);}catch(error){lastError=error.message;emit();onError(lastError);return false;}},
  retry:()=>checkpoint(),
  flush({save=true}={}){clearDeferredSave();if(!timer.snapshot&&!pending)return true;if(timer.phase==='running')timer.pause('Paused while leaving or saving the workspace.');return checkpoint({save});},
  destroy({save=true}={}){if(destroyed)return;clearDeferredSave();if(save&&current()&&timer.snapshot&&!['finished','interrupted'].includes(timer.phase)){timer.finish({interrupted:true,reason:'The presentation was closed.'});checkpoint();}else if(!save&&timer.phase==='running')timer.pause('The presentation was closed.');destroyed=true;unsubscribe();listeners.clear();owner=null;timer.snapshot=null;}
 };
}

/** Wait on the session's normal compiler. A busy compile is never duplicated,
 * and stale/interrupted output cannot become a rehearsal snapshot. */
export async function ensureRehearsalCompilation(session,{isCurrent=()=>true,timeoutMs=180000,signal}={}){
 if(signal?.aborted)throw Error('Rehearsal preparation was canceled.');
 if(!session.flushEditors())throw Error('Save the presentation edits before starting rehearsal.');
 const empty=()=>session.parsed?.editable&&session.parsed.frames.length===0;
 if(empty())throw Error('Add a slide before starting rehearsal.');
 if(session.result?.signature===session.signature&&!session.busy)return session.result;
 const result=await session.compile();if(!isCurrent())throw Error('Rehearsal preparation was canceled.');if(result?.signature===session.signature)return result;
 if(!session.busy&&session.error)throw Error('The presentation did not compile. Review its compilation details before rehearsing.');
 return new Promise((resolve,reject)=>{
  let done=false,unsubscribe=()=>{},timeout;
  const canceled=()=>finish(Error('Rehearsal preparation was canceled.'));
  const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timeout);unsubscribe();signal?.removeEventListener('abort',canceled);error?reject(error):resolve(result);};
  const check=()=>{if(!isCurrent()||session.destroyed)return finish(Error('Rehearsal preparation was canceled.'));if(empty())return finish(Error('Add a slide before starting rehearsal.'));if(session.result?.signature===session.signature)return finish(null,session.result);if(!session.busy&&session.error)return finish(Error('The presentation did not compile. Review its compilation details before rehearsing.'));};
  unsubscribe=session.subscribe(check);timeout=setTimeout(()=>finish(Error('Compilation is still in progress. Start rehearsal after the slides are ready.')),timeoutMs);signal?.addEventListener('abort',canceled,{once:true});if(signal?.aborted)canceled();else check();
 });
}
