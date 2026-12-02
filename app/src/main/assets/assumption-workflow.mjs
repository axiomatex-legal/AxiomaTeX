import {readResearchTarget} from './research-context.mjs';
import {normalizeAssumptionTracking,captureAssumptionTargets,assumptionTargetKey,assumptionReviewSummary,assumptionDependencyStatus,addTrackedAssumption,addAssumptionDependency,markAssumptionReviewed,relinkAssumptionRecord} from './assumption-tracking.mjs';

let serial=0;
export function createAssumptionWorkflow({store,root=document.body,onError=()=>{},beforeApply=()=>true,onNavigate=()=>{}}={}){
 const doc=root.ownerDocument||document,events=new AbortController(),headingId='assumption-heading-'+(++serial);
 if(!doc.querySelector('link[data-assumption-styles]')){const style=doc.createElement('link');style.rel='stylesheet';style.href=new URL('./assumption-workflow.css',import.meta.url).href;style.dataset.assumptionStyles='';doc.head.append(style);}
 const dialog=doc.createElement('dialog');dialog.className='assumption-dialog';dialog.setAttribute('aria-labelledby',headingId);
 dialog.innerHTML=`<div class="as-heading"><h2 id="${headingId}">Assumption tracking</h2><button type="button" data-as-close class="as-close" aria-label="Close assumption tracking">×</button></div>
 <p class="as-intro">Record which passages and slides depend on a hypothesis. Changes flag those links for your mathematical review.</p>
 <p class="as-message" data-as-error role="alert" hidden></p>
 <div class="as-stale" data-as-stale hidden>The vault changed while this panel was open. <button type="button" data-as-refresh>Refresh tracking</button></div>
 <div class="as-context"><span data-as-context></span><details><summary>Current selection</summary><pre data-as-selection></pre></details></div>
 <details class="as-new"><summary>Track a selected hypothesis</summary><label>Short name<input data-as-new-name maxlength="120" placeholder="For example: Parameter range"></label><button type="button" class="primary-button" data-as-create>Track selection</button><p class="as-help">Select the hypothesis in Live or Source before opening this panel. Its LaTeX stays in the note.</p></details>
 <div class="as-layout"><nav class="as-list" aria-label="Tracked hypotheses"><label class="as-search">Find a hypothesis<input type="search" data-as-search placeholder="Search names"></label><p data-as-summary class="as-help"></p><div data-as-list></div></nav><section class="as-detail" data-as-detail aria-live="polite"></section></div>
 <div class="as-footer"><span class="as-help">Tracking records dependencies you specify; it does not verify a proof.</span><button type="button" data-as-close class="button">Done</button></div>`;
 root.append(dialog);
 const $=selector=>dialog.querySelector(selector),error=$('[data-as-error]'),detail=$('[data-as-detail]'),list=$('[data-as-list]');
 let context=null,vaultToken=null,tracking=normalizeAssumptionTracking(),snapshot='',targets=new Map(),selectedId=null,disposed=false,committing=false,stale=false,removeArmed=null,generation=0;
 const close=()=>{generation++;if(dialog.open)dialog.close();};
 const setError=failure=>{error.textContent=failure?.message||String(failure);error.hidden=false;onError(failure instanceof Error?failure:new Error(error.textContent));};
 function updateSnapshot(){tracking=normalizeAssumptionTracking(store.current.settings?.assumptionTracking);snapshot=JSON.stringify(tracking);targets=captureAssumptionTargets(store.current);vaultToken=store.info.token;stale=false;$('[data-as-stale]').hidden=true;}
 function sameTargets(){for(const [key,source] of targets){const [noteId,frameId]=JSON.parse(key);if((readResearchTarget(store.current,{noteId,frameId})?.source??null)!==source)return false;}return true;}
 function assertCurrent(){if(store.info.token!==vaultToken)throw Error('The active vault changed. Close this panel and reopen it in the intended vault.');if(JSON.stringify(normalizeAssumptionTracking(store.current.settings?.assumptionTracking))!==snapshot||!sameTargets())throw Error('A hypothesis or dependent passage changed. Refresh tracking before saving this action.');}
 function selectionContext(){if(!context)throw Error('Select a passage in Live or Source, then reopen Assumption tracking.');if(context.vaultToken!==store.info.token)throw Error('The selected passage belongs to another vault. Select it again.');const current=readResearchTarget(store.current,context);if(!current||current.source!==context.source)throw Error('The selected note or slide changed. Select the passage again and reopen this panel.');return context;}
 async function commit(change){
  if(committing||disposed)return;committing=true;error.hidden=true;const started=generation,token=store.info.token,targetVault=store.current;
  try{const ready=await beforeApply();if(disposed||started!==generation||token!==store.info.token||targetVault!==store.current)return;if(ready===false)throw Error(store.error||'The current note could not be saved.');assertCurrent();const next=normalizeAssumptionTracking(change(structuredClone(tracking))),previous=targetVault.settings.assumptionTracking;
   targetVault.settings.assumptionTracking=next;
   let saved=false;try{saved=await store.save('research-assumptions');}catch(failure){targetVault.settings.assumptionTracking=previous;store.notify?.('research-assumptions-rollback');throw failure;}
   if(!saved){targetVault.settings.assumptionTracking=previous;store.notify?.('research-assumptions-rollback');throw Error(store.error||'Could not save assumption tracking. Your previous tracking data is kept.');}
   if(disposed||started!==generation||token!==store.info.token||targetVault!==store.current)return;
   updateSnapshot();removeArmed=null;render();
  }catch(failure){if(!disposed&&started===generation)setError(failure);}finally{committing=false;}
 }
 const el=(tag,className,content)=>{const node=doc.createElement(tag);if(className)node.className=className;if(content!=null)node.textContent=content;return node;};
 function action(label,run,className='button'){const button=el('button',className,label);button.type='button';button.addEventListener('click',run);return button;}
 function sourceLabel(anchor){const target=readResearchTarget(store.current,anchor);return target?.title||(anchor.frameId?'Missing slide':'Missing note');}
 function statusLabel(record){const state=record.assumptionId?assumptionDependencyStatus(tracking,record):record.anchor.status==='unresolved'?'unresolved':null;return state==='unresolved'?'Unresolved':state==='needs-review'?'Needs review':state==='reviewed'?'Reviewed':'Tracked';}
 function badge(label){return el('span','as-badge '+(label==='Needs review'?'as-pending':label==='Unresolved'?'as-missing':''),label);}
 function navigate(anchor){
  try{assertCurrent();const target=readResearchTarget(store.current,anchor);if(!target||anchor.status!=='resolved'||(!anchor.wholeFrame&&target.source.slice(anchor.start,anchor.end)!==anchor.text))throw Error('This source location is unresolved. Relink it before opening it.');close();Promise.resolve(onNavigate({noteId:anchor.noteId,frameId:anchor.frameId,start:anchor.wholeFrame?0:anchor.start,end:anchor.wholeFrame?target.source.length:anchor.end,source:target.source})).catch(setError);}catch(failure){setError(failure);}
 }
 function render(){
  const summary=assumptionReviewSummary(tracking);$('[data-as-summary]').textContent=`${summary.assumptions} hypotheses · ${summary.needsReview} need review${summary.unresolved?' · '+summary.unresolved+' unresolved':''}`;
  const filtered=tracking.assumptions.filter(a=>a.name.toLowerCase().includes($('[data-as-search]').value.trim().toLowerCase()));list.replaceChildren();
  for(const a of filtered){const deps=tracking.dependencies.filter(d=>d.assumptionId===a.id),count=deps.filter(d=>assumptionDependencyStatus(tracking,d)!=='reviewed').length,button=action(a.name,()=>{selectedId=a.id;removeArmed=null;render();},'as-list-item');button.dataset.assumptionId=a.id;button.setAttribute('aria-current',String(a.id===selectedId));if(a.anchor.status==='unresolved'||count)button.append(badge(a.anchor.status==='unresolved'?'Unresolved':count+' to review'));list.append(button);}
  if(!filtered.length)list.append(el('p','as-help',tracking.assumptions.length?'No matching hypotheses.':'No tracked hypotheses yet.'));
  const a=tracking.assumptions.find(a=>a.id===selectedId)||tracking.assumptions[0];if(!a){detail.replaceChildren(el('p','as-empty','Select a hypothesis in your note, give it a short name, and track it. Then select a proof passage or open a slide and link it here.'));return;}selectedId=a.id;
  detail.replaceChildren();const titleRow=el('div','as-detail-heading');titleRow.append(el('h3','',a.name),badge(statusLabel(a)));detail.append(titleRow,el('p','as-help',sourceLabel(a.anchor)));
  const rename=el('details','as-rename'),renameSummary=el('summary','','Rename hypothesis'),renameLabel=el('label','','Name'),nameInput=el('input');nameInput.value=a.name;nameInput.maxLength=120;nameInput.dataset.asRename='';renameLabel.append(nameInput);rename.append(renameSummary,renameLabel,action('Save name',()=>commit(t=>{const current=t.assumptions.find(x=>x.id===a.id);current.name=nameInput.value.trim();return t;})));detail.append(rename);
  detail.append(el('pre','as-source',a.anchor.text));if(a.anchor.status==='unresolved')detail.append(el('p','as-warning',a.anchor.reason||'The original passage could not be located.'));
  const actions=el('div','as-actions');actions.append(action('Open hypothesis',()=>navigate(a.anchor)),action('Relink to selection',()=>commit(t=>relinkAssumptionRecord(t,a.id,selectionContext()))),action(removeArmed===a.id?'Confirm untrack':'Untrack',()=>{if(removeArmed!==a.id){removeArmed=a.id;render();return;}commit(t=>({...t,assumptions:t.assumptions.filter(x=>x.id!==a.id),dependencies:t.dependencies.filter(d=>d.assumptionId!==a.id)}));}));detail.append(actions);
  if(removeArmed===a.id)detail.append(el('p','as-warning','Untracking removes this hypothesis and its dependency links. Your note and slide content stays intact.'));
  const deps=tracking.dependencies.filter(d=>d.assumptionId===a.id);detail.append(el('h4','','Dependent passages and slides'));
  const link=el('details','as-link');link.open=!deps.length;link.append(el('summary','','Link current selection or slide'));
  const linkLabel=el('label','','Short description'),linkInput=el('input');linkInput.maxLength=120;linkInput.value=context?.title||'';linkInput.placeholder='For example: Vanishing outer arc';linkInput.dataset.asDependencyLabel='';linkLabel.append(linkInput);link.append(linkLabel);
  let wholeFrame=null;if(context?.frameId){const choice=el('label','as-choice');wholeFrame=el('input');wholeFrame.type='checkbox';wholeFrame.checked=context.start===context.end;wholeFrame.dataset.asWholeFrame='';choice.append(wholeFrame,doc.createTextNode('Link the entire current slide'));link.append(choice);}
  link.append(action('Add dependency',()=>commit(t=>addAssumptionDependency(t,a.id,selectionContext(),{label:linkInput.value,wholeFrame:!!wholeFrame?.checked}).tracking),'primary-button'));detail.append(link);
  if(!deps.length)detail.append(el('p','as-help','No dependencies yet. Select content that uses this hypothesis, reopen this panel, and add a dependency.'));
  for(const dependency of deps){const card=el('article','as-dependency');card.dataset.dependencyId=dependency.id;const header=el('div','as-dependency-heading');header.append(el('strong','',dependency.label),badge(statusLabel(dependency)));card.append(header,el('p','as-help',sourceLabel(dependency.anchor)+(dependency.anchor.wholeFrame?' · entire slide':'')));
   if(!dependency.anchor.wholeFrame)card.append(el('pre','as-source as-snippet',dependency.anchor.text));
   const status=assumptionDependencyStatus(tracking,dependency);if(status!=='reviewed'){const diff=el('details','as-diff');diff.open=status==='needs-review';diff.append(el('summary','','Hypothesis changes'),el('p','as-help','At last review'),el('pre','as-source',dependency.reviewedText||'(No review recorded)'),el('p','as-help','Current hypothesis'),el('pre','as-source',a.anchor.text));card.append(diff);}
   if(dependency.anchor.status==='unresolved')card.append(el('p','as-warning',dependency.anchor.reason||'Relink the missing passage.'));
   const depActions=el('div','as-actions');depActions.append(action('Open content',()=>navigate(dependency.anchor)),action('Mark reviewed',()=>commit(t=>markAssumptionReviewed(t,dependency.id))),action('Relink',()=>commit(t=>relinkAssumptionRecord(t,dependency.id,selectionContext(),{wholeFrame:dependency.anchor.wholeFrame&&!!context?.frameId}))),action(removeArmed===dependency.id?'Confirm unlink':'Unlink',()=>{if(removeArmed!==dependency.id){removeArmed=dependency.id;render();return;}commit(t=>({...t,dependencies:t.dependencies.filter(d=>d.id!==dependency.id)}));}));card.append(depActions);detail.append(card);
  }
 }
 function updateContext(){const selected=context&&context.end>context.start;const title=context?.title||'No active editor';$('[data-as-context]').textContent=title+(context?.frameId?' · Beamer slide':'');$('[data-as-selection]').textContent=selected?context.source.slice(context.start,context.end):context?.frameId?'No passage selected. You can still link this entire slide.':'Select a passage in Live or Source to create or relink a tracked entry.';$('[data-as-create]').disabled=!selected;}
 $('[data-as-create]').addEventListener('click',()=>commit(t=>{const result=addTrackedAssumption(t,selectionContext(),$('[data-as-new-name]').value);selectedId=result.assumption.id;return result.tracking;}),{signal:events.signal});
 $('[data-as-search]').addEventListener('input',render,{signal:events.signal});
 $('[data-as-refresh]').addEventListener('click',()=>{try{if(store.info.token!==vaultToken)throw Error('The vault changed. Close this panel and reopen it.');updateSnapshot();error.hidden=true;render();}catch(failure){setError(failure);}},{signal:events.signal});
 for(const button of dialog.querySelectorAll('[data-as-close]'))button.addEventListener('click',close,{signal:events.signal});
 dialog.addEventListener('cancel',()=>{generation++;},{signal:events.signal});
 const unsubscribe=store.subscribe?.(()=>{if(!dialog.open||committing||disposed)return;try{if(store.info.token!==vaultToken||JSON.stringify(normalizeAssumptionTracking(store.current.settings?.assumptionTracking))!==snapshot||!sameTargets()){stale=true;$('[data-as-stale]').hidden=false;}}catch(failure){setError(failure);}});
 async function open(nextContext=null){if(disposed)return;const started=++generation,token=store.info.token,targetVault=store.current;try{const ready=await beforeApply();if(disposed||started!==generation||token!==store.info.token||targetVault!==store.current)return;if(ready===false)throw Error(store.error||'Save the current note before opening assumption tracking.');context=nextContext?{...nextContext,frameId:nextContext.frameId||null}:null;updateSnapshot();error.hidden=true;removeArmed=null;$('[data-as-new-name]').value='';$('[data-as-search]').value='';updateContext();render();if(!dialog.open)dialog.showModal();}catch(failure){if(!disposed&&started===generation)onError(failure);}}
 return {open,close,dispose(){disposed=true;generation++;unsubscribe?.();events.abort();dialog.close();dialog.remove();}};
}
