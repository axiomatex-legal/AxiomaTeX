import {analyzeNotationMerge,planNotationMerge} from './notation-checks.mjs';
import {extractDocumentBody} from './core.mjs';
import {captureResearchContext,readResearchTarget,researchContextMatches,researchNotationInputs,prepareResearchCandidate,commitResearchTarget} from './research-context.mjs';
import {getEmbedSignature} from './embed-integration.mjs';
import {projectFilesRevision,loadVaultProjectResources} from './project-files.mjs';

const lineAt=(source,at)=>source.slice(0,at).split('\n').length;
const description=item=>(item.kind==='command'?'\\':'')+item.name;
const real=store=>store.realStore||store;

/** A merge is an explicit, previewed transaction. Original source notes are
 * never altered. The only target mutation follows an exact-snapshot guard. */
export function createNotationWorkflow({store,root=document.body,onError=()=>{},beforeApply=()=>true,getContext,onNavigate=()=>{},onPreview}={}){
 store=real(store);const doc=root.ownerDocument||document,events=new AbortController(),id='notation-'+crypto.randomUUID();
 if(!doc.querySelector('link[data-notation-style]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./notation-workflow.css',import.meta.url).href;link.dataset.notationStyle='';doc.head.append(link);}
 const dialog=doc.createElement('dialog');dialog.className='notation-dialog';dialog.setAttribute('aria-labelledby',id);
 dialog.innerHTML=`<header><h2 id="${id}">Insert with notation checks</h2><button type="button" data-notation="close" aria-label="Close notation checks">×</button></header><p data-notation="destination"></p><p class="notation-help">Compare definitions before combining notes. The original note is kept. A compiled preview is required before insertion.</p><div class="notation-picker"><label>Source note<select data-notation="note"></select></label><label>Placement<select data-notation="placement"><option value="after">Insert at cursor</option><option value="replace">Replace selected text</option></select></label></div><details class="notation-excerpt"><summary>Choose an excerpt <span data-notation="excerpt-label">— whole note</span></summary><p>Select text below, then choose Use selected excerpt. Leave Whole note selected to insert the entire body.</p><textarea data-notation="incoming" aria-label="Source note content" readonly spellcheck="false"></textarea><div class="notation-actions"><button type="button" data-notation="excerpt">Use selected excerpt</button><button type="button" data-notation="whole">Whole note</button></div></details><section data-notation="resolutions" aria-label="Notation comparison"></section><details data-notation="comparison"><summary>Source comparison</summary><div class="notation-comparison"><label>Original incoming material<textarea data-notation="before" readonly spellcheck="false"></textarea></label><label>Proposed insertion<textarea data-notation="after" readonly spellcheck="false"></textarea></label></div><label>Definitions added to the target preamble<textarea data-notation="definitions" readonly spellcheck="false"></textarea></label><p data-notation="replacement"></p></details><details data-notation="messages" hidden><summary>Review details</summary><ul data-notation="issues"></ul></details><p data-notation="status" class="notation-status" role="status" aria-live="polite"></p><section data-notation="preview" class="notation-preview" aria-label="Compiled target preview" hidden></section><footer><button type="button" data-notation="preview-button">Compile preview</button><button type="button" data-notation="apply" disabled>Insert into note</button><button type="button" data-notation="cancel">Cancel</button></footer>`;
 doc.body.append(dialog);const $=name=>dialog.querySelector(`[data-notation="${name}"]`);
 let context=null,incoming=null,range=null,choices={},analysis=null,plan=null,candidate=null,preview=null,previewKey='',generation=0,busy=false,disposed=false,targetSnapshot='';
 const itemControls=new Map();
 const targetVersion=target=>JSON.stringify([target?.noteSource,target?.note?.kind,target?.note?.title,target?.note?.preamble,target?.note?.pdfSettings,target?.note?.pdfAppearance,target?.note?.documentIdentity,target?.note?.beamer,getEmbedSignature(store,target?.note),store.current.settings?.appearance,store.current.settings?.fontSize]);
 const status=(message,error=false)=>{$('status').textContent=message;$('status').classList.toggle('is-error',error);};
 const fail=error=>{const message=error?.message||String(error);status(message,true);onError(message);};
 function controls(){for(const name of ['close','cancel','placement'])$(name).disabled=busy;$('note').disabled=busy||!$('note').options.length;$('excerpt').disabled=busy||!incoming;$('whole').disabled=busy||!incoming;for(const el of $('resolutions').querySelectorAll('select,input'))el.disabled=busy;$('apply').disabled=busy||!plan?.ok||!previewKey||!incoming;$('preview-button').disabled=busy||!plan?.ok||!incoming;}
 function releasePreview(){generation++;try{preview?.dispose?.();}catch{}preview=null;previewKey='';$('preview').replaceChildren();$('preview').hidden=true;controls();}
 function input(){
  return context&&incoming?researchNotationInputs(context,incoming,{range,choices}):null;
 }
 function buildCandidate(){const at=$('placement').value==='replace'?context.start:context.end;return prepareResearchCandidate(context,{source:context.source.slice(0,at)+plan.source+context.source.slice(context.end),preamble:plan.preamble,start:at,end:at+plan.source.length});}
 const key=()=>JSON.stringify([context?.noteId,context?.frameId,incoming?.id,range,choices,$('placement').value,candidate?.source,candidate?.preamble]);
 function issues(){const messages=[...(plan?.errors||analysis?.errors||[]),...(analysis?.warnings||[])];$('messages').hidden=!messages.length;$('issues').replaceChildren(...messages.map(message=>{const li=doc.createElement('li');li.textContent=message;return li;}));if(plan?.errors.length)$('messages').open=true;}
 function syncExplicitChoiceSelects(){
  const renames=plan?.renames||{};
  for(const {item,row,select} of itemControls.values()){
   if(item.status!=='compatible')continue;
   const depRenamed=Boolean(item.dependencies?.some(id=>Object.hasOwn(renames,id)));
   const needsExplicit=depRenamed&&!choices[item.id]?.action;
   const placeholder=select.querySelector('option[data-explicit-choice="true"]');
   if(needsExplicit){
    if(!placeholder){
     const opt=doc.createElement('option');opt.value='';opt.textContent='Choose…';opt.dataset.explicitChoice='true';
     select.prepend(opt);
    }
    select.value='';
    row.open=true;
   }else if(placeholder){
    placeholder.remove();
    if(!choices[item.id]?.action&&select.value==='')select.value='reuse';
   }
  }
 }
 function updatePlan(){
  releasePreview();const args=input();if(!args)return;plan=planNotationMerge(args);syncExplicitChoiceSelects();try{candidate=buildCandidate();}catch(error){plan={...plan,ok:false,errors:[...plan.errors,error.message]};candidate={source:context.source,preamble:context.preamble};}$('before').value=args.incomingSource;$('after').value=plan.source;$('definitions').value=plan.additions.join('\n')||'No additional definitions needed.';
  const replaced=context.end-context.start;$('replacement').textContent=$('placement').value==='replace'&&replaced?`This replaces ${replaced.toLocaleString()} selected characters in the target. The source note is unchanged.`:`This inserts ${plan.source.length.toLocaleString()} characters without removing existing target text.`;
  issues();status(plan.ok?'Review the comparison, then compile the resulting document.':'Resolve the items above before compiling.');controls();
 }
 function showItems(){
  itemControls.clear();
  const args=input();
  if(!args){analysis=null;plan=null;candidate=null;$('resolutions').replaceChildren();releasePreview();return;}
  analysis=analyzeNotationMerge(args);$('resolutions').replaceChildren();const summary=doc.createElement('p');summary.textContent=analysis.conflicts.length?`${analysis.conflicts.length} conflicting definition${analysis.conflicts.length===1?' needs':'s need'} a choice.`:analysis.items.length?`${analysis.items.length} definition${analysis.items.length===1?'':'s'} checked; no conflicts found.`:'No custom macro, theorem, or package declarations are needed for this content.';$('resolutions').append(summary);
  for(const item of analysis.items){
   const row=doc.createElement('details');row.className='notation-item';row.open=item.status==='conflict';const heading=doc.createElement('summary');heading.textContent=description(item)+' · '+(item.status==='new'?'add definition':item.status==='compatible'?'reuse matching definition':'choose a resolution');row.append(heading);
   const location=doc.createElement('p');location.textContent=item.location+', line '+item.line+(item.existing?' · '+item.existing.location+(item.existing.line?', line '+item.existing.line:''):'');row.append(location);
   if(item.reason){const reason=doc.createElement('p');reason.textContent=item.reason;row.append(reason);}
   const comparison=doc.createElement('div');comparison.className='notation-definition-comparison';for(const [title,source] of [['Incoming definition',item.source],['Existing definition',item.existing?.source]]){if(!source)continue;const box=doc.createElement('div'),label=doc.createElement('strong'),pre=doc.createElement('pre');label.textContent=title;pre.textContent=source;box.append(label,pre);comparison.append(box);}row.append(comparison);
   if(item.status==='conflict'||item.kind!=='package'){
    const label=doc.createElement('label'),select=doc.createElement('select');label.textContent='Resolution for '+description(item);select.dataset.notationResolution=item.id;select.setAttribute('aria-label',label.textContent);
    const options=item.status==='conflict'?[['','Choose…'],['reuse','Use the target definition']]:item.status==='compatible'?[['reuse','Use the matching target definition']]:[['import','Import as written']];if(item.kind!=='package')options.push(['rename','Rename the incoming definition']);
    for(const [value,title] of options){const option=doc.createElement('option');option.value=value;option.textContent=title;select.append(option);}label.append(select);row.append(label);
    const renameLabel=doc.createElement('label'),rename=doc.createElement('input');renameLabel.textContent='New name for '+description(item);rename.setAttribute('aria-label',renameLabel.textContent);rename.placeholder=item.kind==='command'?'Imported'+item.name:'incoming'+item.name;rename.autocomplete='off';rename.spellcheck=false;renameLabel.append(rename);renameLabel.hidden=true;row.append(renameLabel);
    const change=()=>{choices[item.id]={action:select.value,name:rename.value};renameLabel.hidden=select.value!=='rename';updatePlan();};select.addEventListener('change',change,{signal:events.signal});rename.addEventListener('input',change,{signal:events.signal});
    itemControls.set(item.id,{item,row,select});
   }
   $('resolutions').append(row);
  }
  updatePlan();
 }
 function chooseNote(){
  const noteId=$('note').value;
  const record=noteId?readResearchTarget(store.current,{noteId}):null;
  if(!record||record.note.kind==='beamer'||record.note.kind==='pdf'){
    incoming=null;range=null;choices={};analysis=null;plan=null;candidate=null;itemControls.clear();
    $('incoming').value='';$('excerpt-label').textContent='— whole note';$('resolutions').replaceChildren();$('before').value='';$('after').value='';$('definitions').value='';$('replacement').textContent='';$('issues').replaceChildren();$('messages').hidden=true;
    releasePreview();
    status($('note').options.length?'Choose a source note.':'No source notes are available in this vault.',true);
    return;
  }
  const body=extractDocumentBody(record.source);incoming={...captureResearchContext(store.current,{noteId:record.noteId},store.info.token),id:record.noteId,body:body.isFullDocument?body.body:record.source,embedSignature:getEmbedSignature(store,record.note)};range=null;choices={};$('incoming').value=incoming.body;$('excerpt-label').textContent='— whole note';showItems();
 }
 function assertCurrent(){
  if(store.info.token!==context.vaultToken)throw Error('The vault changed. Close this dialog and choose the destination again.');
  if(!researchContextMatches(store.current,context))throw Error('The target source or preamble changed. Close this dialog and preview a fresh insertion.');
  if(targetVersion(readResearchTarget(store.current,context))!==targetSnapshot)throw Error('The target title, layout, or another slide changed. Close this dialog and preview the current document.');
  const current=readResearchTarget(store.current,{noteId:incoming?.id});if(!current||!researchContextMatches(store.current,incoming)||getEmbedSignature(store,current.note)!==incoming.embedSignature)throw Error('The source note changed. Choose it again and compile a fresh preview.');
  if(store.blocked)throw Error(store.error||'Recover this vault before inserting content.');
 }
 async function compile(){
  if(busy||!plan?.ok||!incoming)return;let job=generation,compiledResult=null;
  const disposeCompiled=()=>{if(!compiledResult)return;const stale=compiledResult;compiledResult=null;try{stale.dispose?.();}catch{}};
  try{if(await beforeApply()===false||disposed||job!==generation)return;assertCurrent();if(typeof onPreview!=='function')throw Error('The compiled preview is unavailable. Reopen this note and try again.');releasePreview();busy=true;controls();job=generation;const signature=key(),revision=projectFilesRevision(store);status('Compiling the proposed target with PDFLaTeX…');$('preview').hidden=false;
   const result=compiledResult=await onPreview({context,source:candidate.source,preamble:candidate.preamble,container:$('preview')});if(disposed||job!==generation){disposeCompiled();return;}assertCurrent();const compiledRevision=result?.projectRevision??revision;if(compiledRevision!==projectFilesRevision(store)){disposeCompiled();throw Error('Project files changed during compilation. Compile a new preview.');}if(!result?.ok){disposeCompiled();throw Error(result?.error||'The proposed source could not be compiled. Review the definitions or choose another resolution.');}
   compiledResult=null;preview=result;previewKey=signature;preview.projectRevision=compiledRevision;status('Preview compiled. Check its notation and layout, then apply the insertion.');$('preview').scrollIntoView({block:'nearest'});
  }catch(error){disposeCompiled();if(disposed||job!==generation)return;releasePreview();job=generation;const message=error?.message||String(error),details=doc.createElement('details'),summary=doc.createElement('summary'),log=doc.createElement('pre');summary.textContent='Compilation details';log.textContent=message;details.append(summary,log);$('preview').append(details);$('preview').hidden=false;fail(message.split('\n').find(line=>/^!|Error|Undefined|changed|canceled/i.test(line))?.slice(0,240)||message.slice(0,240));}finally{if(job===generation){busy=false;if(!disposed)controls();}}
 }
 async function apply(){
  if(busy||!previewKey||!plan?.ok||!incoming)return;const job=generation;busy=true;controls();try{if(await beforeApply()===false||disposed||job!==generation)return;assertCurrent();await loadVaultProjectResources(store);if(disposed||job!==generation)return;assertCurrent();if(previewKey!==key()||preview.projectRevision!==projectFilesRevision(store)||preview.isCurrent?.()===false)throw Error('The source or project files changed after preview. Compile a new preview before applying.');const result=commitResearchTarget(store,context,{source:candidate.source,preamble:candidate.preamble});if(!result.ok)throw Error(result.error);onNavigate({...context,source:candidate.source,preamble:candidate.preamble,start:candidate.start,end:candidate.end});status('Inserted. The original note was kept.');busy=false;close();}catch(error){if(!disposed&&job===generation)fail(error);}finally{if(job===generation){busy=false;if(!disposed)controls();}}
 }
 async function open(value){
  if(disposed||busy)return;const opening=generation;try{if(await beforeApply()===false||disposed||opening!==generation)return;const supplied=value||getContext?.();if(!supplied)throw Error('Select a destination in a note or slide first.');context=captureResearchContext(store.current,supplied,store.info.token);targetSnapshot=targetVersion(readResearchTarget(store.current,context));const body=extractDocumentBody(context.source);if(!context.frameId&&body.isFullDocument&&(context.start<body.offset||context.end>body.endOffset))throw Error('Place the cursor in the document body before inserting material from another note.');
   releasePreview();choices={};$('destination').textContent='Destination: '+context.title+' · line '+lineAt(context.source,context.start);$('placement').options[0].textContent=context.end>context.start?'Insert after selection':'Insert at cursor';$('placement').options[1].disabled=context.start===context.end;$('placement').value='after';$('apply').textContent=context.frameId?'Insert into slide':'Insert into note';
   const notes=store.current.notes.filter(note=>note.kind!=='beamer'&&note.kind!=='pdf');$('note').replaceChildren(...notes.map(note=>{const option=doc.createElement('option');option.value=note.id;option.textContent=note.title||'Untitled note';return option;}));const preferred=notes.find(note=>note.id!==context.noteId)||notes[0];if(preferred)$('note').value=preferred.id;chooseNote();$('comparison').open=false;$('preview').hidden=true;if(!dialog.open)dialog.showModal();
  }catch(error){fail(error);}
 }
 function close({force=false}={}){if(busy&&!force)return;if(force)busy=false;releasePreview();dialog.close();}
 $('note').addEventListener('change',chooseNote,{signal:events.signal});$('placement').addEventListener('change',updatePlan,{signal:events.signal});$('preview-button').addEventListener('click',compile,{signal:events.signal});$('apply').addEventListener('click',apply,{signal:events.signal});for(const name of ['close','cancel'])$(name).addEventListener('click',close,{signal:events.signal});
 $('excerpt').addEventListener('click',()=>{if(!incoming)return;const start=$('incoming').selectionStart,end=$('incoming').selectionEnd;if(start===end){status('Select the excerpt in the source box first.',true);return;}range={start,end};choices={};$('excerpt-label').textContent=`— lines ${lineAt(incoming.body,start)}–${lineAt(incoming.body,end)}`;showItems();},{signal:events.signal});$('whole').addEventListener('click',()=>{if(!incoming)return;range=null;choices={};$('excerpt-label').textContent='— whole note';showItems();},{signal:events.signal});dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();else releasePreview();},{signal:events.signal});
 return {open,close,element:dialog,dispose(){disposed=true;releasePreview();events.abort();dialog.remove();}};
}
