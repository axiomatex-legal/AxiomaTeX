import {replaySelection,createReplayAnchor,resolveReplayAnchor,replayChunks,createReplaySteps,remapReplaySteps,
  replayIncomingPreamble,makeDerivationPresentation,planDerivationUpdate,pinDerivationReplay,
  normalizeDerivationReplays,getDerivationReplayStatuses,sanitizeDerivationTitle,validateDerivationTitle,uniqueDerivationTitle} from './derivation-replay.mjs';
import {readResearchTarget,restoreResearchNote} from './research-context.mjs';
import {createBeamerDeck,beamerUserPreamble} from './beamer-model.mjs';
import {analyzeNotationMerge,planNotationMerge,renameNotationTokens} from './notation-checks.mjs';
import {latexDefinitionDeclarations,latexPackageDeclarations,maskLatexDeclarations} from './core.mjs';
import {MAX_VAULT,MAX_NOTES} from './vault-store.mjs';
import {projectFilesRevision,loadVaultProjectResources} from './project-files.mjs';
import {bindTextareaAssist} from './editor-assist.mjs';
import {sourceLimitError} from './document-limits.mjs';

const copy=value=>structuredClone(value),newId=prefix=>prefix+'-'+crypto.randomUUID();
const actualStore=store=>store.realStore||store;
const signature=note=>JSON.stringify(note);
const titleKey=value=>String(value??'').normalize('NFC').trim().toLowerCase();
const textSource=(value,renames)=>renameNotationTokens(maskLatexDeclarations(value,[...latexDefinitionDeclarations(value),...latexPackageDeclarations(value)]),renames);
const targetSignature=target=>JSON.stringify([target?.source,target?.effectivePreamble,target?.noteSource]);
export const derivationTargetPreamble=(vault,deck)=>[beamerUserPreamble(deck.source),deck.preamble??vault.settings?.preamble??''].filter(Boolean).join('\n');
const button=(doc,label,action)=>{const element=doc.createElement('button');element.type='button';element.textContent=label;element.onclick=action;return element;};

/** Add or replace a presentation only after a reviewed compile. Rollback keeps
 * live note object identities and source intact when native persistence fails. */
export function commitDerivationCandidate(store,{token,candidate,sourceTarget,sourceSignature,existingId=null,existingSignature=null,existingEffectivePreamble,projectRevision}={}) {
  store=actualStore(store);
  if(token!==store.info.token)throw Error('The vault changed. Open Linked derivation replay again in the intended vault.');
  if(projectRevision!==undefined&&projectRevision!==projectFilesRevision(store))throw Error('A project file changed after preview. Compile the preview again.');
  if(targetSignature(readResearchTarget(store.current,sourceTarget))!==sourceSignature)throw Error('The original note or its preamble changed after review. Reopen the derivation and preview the current version.');
  if(!candidate||sourceLimitError(candidate.source))throw Error(candidate?sourceLimitError(candidate.source):'This presentation exceeds the text limit. Select a shorter derivation.');
  const existing=existingId?store.current.notes.find(note=>note.id===existingId):null;
  if(existingId&&(!existing||signature(existing)!==existingSignature))throw Error('The presentation changed after preview. Review it again before updating.');
  if(existing&&existingEffectivePreamble!==undefined&&derivationTargetPreamble(store.current,existing)!==existingEffectivePreamble)throw Error('The presentation preamble changed after preview. Review it again before updating.');
  if(!existing&&store.current.notes.length>=MAX_NOTES)throw Error('This vault already contains 10,000 notes. Choose another vault.');
  if(!existing){
    const validTitle=validateDerivationTitle(candidate.title);
    if(store.current.notes.some(note=>titleKey(note.title)===titleKey(validTitle)))throw Error(`A note named “${validTitle}” already exists in this vault. Choose a different presentation name and preview again.`);
  }
  const before=existing?copy(existing):null,previousActive=store.current.activeId;
  try{
    if(existing)restoreResearchNote(existing,candidate);else store.current.notes.push(copy(candidate));
    store.current.activeId=candidate.id;
    if(JSON.stringify(store.current).length>MAX_VAULT)throw Error('The vault is full. Move some notes before adding this presentation.');
    if(!store.save('derivation-replay'))throw Error(store.error||'The presentation could not be saved.');
    return store.current.notes.find(note=>note.id===candidate.id);
  }catch(error){
    if(existing)restoreResearchNote(existing,before);else store.current.notes=store.current.notes.filter(note=>note.id!==candidate.id);
    store.current.activeId=previousActive;store.notify?.('derivation-replay-rollback');throw error;
  }
}

export function createDerivationWorkflow({store,root=document.body,onError=()=>{},beforeApply=()=>true,onOpenDeck=()=>{},onNavigate=()=>{},onPreview}={}) {
  store=actualStore(store);const doc=root.ownerDocument||document,events=new AbortController(),id=newId('derivation-dialog');
  if(!doc.querySelector('link[data-derivation-workflow]')){const style=doc.createElement('link');style.rel='stylesheet';style.href=new URL('./derivation-workflow.css',import.meta.url).href;style.dataset.derivationWorkflow='';doc.head.append(style);}
  const dialog=doc.createElement('dialog');dialog.className='derivation-dialog';dialog.setAttribute('aria-labelledby',id);
  dialog.innerHTML=`<header><div><h2 id="${id}">Linked derivation replay</h2><p>Create a presentation from complete steps, then review changes from its original note.</p></div><button type="button" data-replay="close" aria-label="Close linked derivation replay">×</button></header><nav aria-label="Derivation workflow"><button type="button" data-replay="new">From current note</button><button type="button" data-replay="manage">Linked presentations</button></nav><p data-replay="status" class="derivation-status" role="status" aria-live="polite"></p><section data-replay="list" hidden></section><section data-replay="editor" hidden><div class="derivation-fields"><label>Presentation name<input data-replay="label" maxlength="120"></label><label>Sequence<select data-replay="mode"><option value="frames">Separate frame tabs</option><option value="progressive">Progressive reveals in one frame</option></select></label></div><p data-replay="source-label" class="derivation-source-label"></p><details data-replay="comparison" hidden><summary>Compare original and current note source</summary><div class="derivation-comparison"><label>Previously approved source<textarea data-replay="old-source" readonly spellcheck="false"></textarea></label><label>Current source<textarea data-replay="new-source" readonly spellcheck="false"></textarea></label></div><details><summary>Preamble comparison</summary><div class="derivation-comparison"><label>Previously approved preamble<textarea data-replay="old-preamble" readonly spellcheck="false"></textarea></label><label>Current preamble<textarea data-replay="new-preamble" readonly spellcheck="false"></textarea></label></div></details></details><p class="derivation-hint" data-replay="steps-hint">Choose where a new step begins. Complete equations, proofs and environments stay together.</p><div data-replay="blocks" class="derivation-blocks"></div><div data-replay="steps" class="derivation-steps"></div><details data-replay="retained" hidden><summary>Explanations from the previous version</summary><div data-replay="retained-content"></div></details><details data-replay="notation"><summary>Notation and package checks</summary><div data-replay="notation-content"></div></details><section data-replay="conflicts" hidden></section><div class="derivation-actions"><button type="button" data-replay="preview">Preview slides</button><button type="button" data-replay="preview-copy" hidden>Preview updated copy</button><button type="button" data-replay="apply" disabled>Create presentation</button><button type="button" data-replay="source">Open original note</button></div><p class="derivation-hint">The PDFLaTeX preview is required before saving. The generated presentation remains ordinary editable Beamer and exports independently.</p><div data-replay="preview-surface" class="derivation-preview" hidden></div></section><footer><button type="button" data-replay="done">Done</button></footer>`;
  doc.body.append(dialog);const $=name=>dialog.querySelector(`[data-replay="${name}"]`);let context=null,token='',draft=null,view='list',busy=false,disposed=false,preview=null,revision=0,generation=0,assists=[];
  const status=(message,error=false)=>{$('status').textContent=message;$('status').classList.toggle('is-error',error);};
  const error=value=>{const message=value?.message||String(value);status(message,true);onError(message);};
  function clearAssists(){for(const assist of assists)assist?.destroy?.();assists=[];}
  function controls(){for(const name of ['new','manage','label','mode','preview','preview-copy','close','done','source'])$(name).disabled=busy;$('mode').disabled=busy||!!draft?.record;for(const control of $('blocks').querySelectorAll('input'))control.disabled=busy;for(const control of $('steps').querySelectorAll('input,textarea,select'))control.disabled=busy||!!draft?.lockSteps;for(const control of $('retained-content').querySelectorAll('select'))control.disabled=busy;for(const control of $('notation-content').querySelectorAll('input,select'))control.disabled=busy;$('apply').disabled=busy||!preview||token!==store.info.token;}
  function invalidate(){revision++;preview?.dispose?.();preview=null;$('apply').disabled=true;$('preview-surface').hidden=true;$('preview-surface').replaceChildren();}
  function close({force=false}={}){if(busy&&!force)return;generation++;busy=false;invalidate();dialog.close();}
  const currentTarget=()=>draft&&readResearchTarget(store.current,draft.sourceTarget);
  function assertDraft(){if(!draft)throw Error('Choose a source derivation first.');if(token!==store.info.token)throw Error('The vault changed. Reopen this workflow in the intended vault.');if(targetSignature(currentTarget())!==draft.sourceSignature)throw Error('The original note or its preamble changed while this review was open. Reopen it to review the current source.');if(draft.deckId){const deck=store.current.notes.find(note=>note.id===draft.deckId);if(!deck||signature(deck)!==draft.deckSignature||derivationTargetPreamble(store.current,deck)!==draft.deckEffectivePreamble)throw Error('The presentation changed while this review was open. Open its review again.');}}
  function selectView(next){view=next;$('list').hidden=next!=='list';$('editor').hidden=next!=='editor';$('manage').setAttribute('aria-pressed',String(next==='list'));$('new').setAttribute('aria-pressed',String(next==='editor'&&!draft?.record));}
  function sourceNavigate(){if(!draft)return;const current=currentTarget();if(!current)return error(Error('The source note was removed.'));const resolved=resolveReplayAnchor(current.source,draft.anchor);if(!resolved.ok)return error(Error(resolved.reason));close();onNavigate({noteId:current.noteId,frameId:current.frameId,start:resolved.start,end:resolved.end,source:current.source});}
  function prepareTarget(input){const target=readResearchTarget(store.current,input);if(!target)throw Error('Choose an existing note or slide.');if(typeof input.source==='string'&&input.source!==target.source&&!(input.frameId&&input.source+'\n'===target.source))throw Error('The selected source changed. Select the passage again.');const selected=replaySelection(target.source,input.start,input.end);return {target,anchor:createReplayAnchor(target.source,selected.start,selected.end,selected)};}
  function newDraft(input=context){
    invalidate();clearAssists();const {target,anchor}=prepareTarget(input),steps=createReplaySteps(anchor.text);
    const label=uniqueDerivationTitle(store.current.notes,target.title,'Derivation',{suffix:' — derivation'});
    draft={sourceTarget:{noteId:target.noteId,frameId:target.frameId||null},sourceSignature:targetSignature(target),anchor,sourcePreamble:replayIncomingPreamble(target,anchor.start),label,mode:'frames',steps,chunks:replayChunks(anchor.text),choices:{},targetTitle:target.title};renderDraft();status('Choose coherent steps and add any presentation-only explanations.');
  }
  async function open(input={}) {
    input=input||{};
    if(disposed||busy)return;const request=++generation,openingToken=store.info.token;if(await beforeApply()===false)return;if(disposed||request!==generation||openingToken!==store.info.token)return;
    context=copy(input);token=store.info.token;invalidate();if(!dialog.open)dialog.showModal();
    const target=readResearchTarget(store.current,input);
    try{if(target&&(!target.note.kind||target.note.kind==='render'||target.note.kind==='annotation'||target.frameId))newDraft(input);else renderList();}catch(reason){renderList();error(reason);}
  }
  function labelInput(label,value,{multiline=false,readOnly=false,onInput}={}){const wrap=doc.createElement('label'),field=doc.createElement(multiline?'textarea':'input');wrap.append(doc.createTextNode(label),field);field.value=value;field.readOnly=readOnly;field.spellcheck=false;if(multiline){field.rows=3;if(!readOnly)assists.push(bindTextareaAssist(field,{signal:events.signal}));}field.oninput=()=>onInput?.(field.value);return {wrap,field};}
  function renderSteps(){
    clearAssists();const fragment=doc.createDocumentFragment();
    draft.steps.forEach((step,index)=>{const card=doc.createElement('section');card.className='derivation-step';card.dataset.stepId=step.id;const heading=doc.createElement('h3');heading.textContent='Step '+(index+1);card.append(heading);
      const title=labelInput('Slide title',step.title,{readOnly:draft.lockSteps,onInput:value=>{step.title=value;invalidate();renderNotation();}});title.field.maxLength=1000;card.append(title.wrap);
      const content=doc.createElement('pre');content.textContent=draft.anchor.text.slice(step.start,step.end);content.className='derivation-step-source';card.append(content);
      const explanation=labelInput(draft.lockSteps?'Saved explanation (slide edits are retained)':'Optional explanation · LaTeX',step.explanation,{multiline:true,readOnly:draft.lockSteps,onInput:value=>{step.explanation=value;invalidate();renderNotation();}});explanation.field.maxLength=10000;card.append(explanation.wrap);fragment.append(card);
    });$('steps').replaceChildren(fragment);
  }
  function rebuildSteps(){
    const selected=[...$('blocks').querySelectorAll('input:checked')].map(input=>Number(input.value)),before=draft.steps,next=createReplaySteps(draft.anchor.text,selected);
    for(const [index,step]of next.entries()){const previous=before.find(old=>old.start===step.start&&old.end===step.end);if(previous){Object.assign(step,copy(previous));if(previous.title==='Step '+(before.indexOf(previous)+1))step.title='Step '+(index+1);}else{const retained=before.filter(old=>old.start>=step.start&&old.start<step.end);if(retained.length){step.title=retained[0].title==='Step '+(before.indexOf(retained[0])+1)?'Step '+(index+1):retained[0].title;step.explanation=retained.map(old=>old.explanation).filter(Boolean).join('\n\n');}}}
    draft.steps=next;$('source-label').textContent='Source: '+draft.targetTitle+' · '+draft.steps.length+' complete step'+(draft.steps.length===1?'':'s');invalidate();renderRetained();renderSteps();renderNotation();controls();
  }
  function renderBlocks(){
    $('blocks').replaceChildren();if(draft.lockSteps){$('steps-hint').textContent='The original step boundaries still match. Updates replace generated note content only; slide titles, explanations and formatting remain as edited in the presentation.';return;}
    $('steps-hint').textContent='Choose where a new step begins. Complete equations, proofs and environments stay together. To split a long environment, first make complete blocks in the original note.';
    for(const [index,chunk]of draft.chunks.slice(1).entries()){const label=doc.createElement('label'),check=doc.createElement('input');check.type='checkbox';check.value=String(chunk.start);check.checked=draft.steps.some(step=>step.start===chunk.start);check.onchange=rebuildSteps;const content=doc.createElement('span');content.textContent='New step before block '+(index+2)+': '+chunk.text.trim().replace(/\s+/g,' ').slice(0,92);label.append(check,content);$('blocks').append(label);}
    if(!draft.chunks.slice(1).length){const message=doc.createElement('p');message.textContent='One complete block selected. Separate complete blocks with blank lines in the note to offer more step boundaries.';$('blocks').append(message);}
  }
  function notationInput(asCopy=draft.copyMode===true){
    const deck=!asCopy&&draft.deckId?store.current.notes.find(note=>note.id===draft.deckId):createBeamerDeck({title:sanitizeDerivationTitle(draft.label,'Derivation'),includeTitlePage:false});
    return {incomingSource:draft.anchor.text+'\n'+draft.steps.map(step=>step.explanation).join('\n'),incomingPreamble:draft.sourcePreamble,targetSource:'',targetPreamble:beamerUserPreamble(deck.source),targetExtraPreamble:deck.preamble??store.current.settings?.preamble??'',targetEffectivePreamble:derivationTargetPreamble(store.current,deck),targetBeamer:true,choices:draft.choices};
  }
  function renderNotation(){
    const analysis=analyzeNotationMerge(notationInput()),container=$('notation-content');container.replaceChildren();
    const info=doc.createElement('p');info.textContent=`${analysis.items.filter(item=>item.status==='new').length} definitions/packages to add · ${analysis.conflicts.length} conflict${analysis.conflicts.length===1?'':'s'}. Original note definitions stay unchanged.`;container.append(info);
    for(const conflict of analysis.conflicts){const row=doc.createElement('section');row.className='derivation-notation-conflict';row.dataset.notationId=conflict.id;const heading=doc.createElement('strong');heading.textContent=(conflict.kind==='command'?'\\':'')+conflict.name;row.append(heading);
      const comparison=doc.createElement('div');comparison.className='derivation-comparison';for(const [label,code]of [['Incoming',conflict.source],['Presentation',conflict.existing?.source||'']]){const box=doc.createElement('div'),caption=doc.createElement('span'),pre=doc.createElement('pre');caption.textContent=label;pre.textContent=code;box.append(caption,pre);comparison.append(box);}row.append(comparison);
      const select=doc.createElement('select');select.setAttribute('aria-label','Resolve '+conflict.name);for(const [value,text]of [['','Choose a resolution'],['reuse','Use the presentation definition'],...(conflict.kind==='package'?[]:[['rename','Rename the incoming definition']])]){const option=doc.createElement('option');option.value=value;option.textContent=text;select.append(option);}select.value=draft.choices[conflict.id]?.action||'';
      const name=doc.createElement('input');name.placeholder='New name, without a backslash';name.setAttribute('aria-label','New name for '+conflict.name);name.value=draft.choices[conflict.id]?.name||'';name.hidden=select.value!=='rename';name.maxLength=100;
      const change=()=>{draft.choices[conflict.id]={action:select.value,...(select.value==='rename'?{name:name.value}: {})};name.hidden=select.value!=='rename';invalidate();};select.onchange=change;name.oninput=change;row.append(select,name);container.append(row);
    }
    for(const message of [...analysis.errors,...analysis.warnings]){const p=doc.createElement('p');p.textContent=message;p.className=analysis.errors.includes(message)?'is-error':'derivation-hint';container.append(p);}
    $('notation').open=analysis.conflicts.length>0||analysis.errors.length>0;
  }
  function renderRetained({resetOpen=false}={}){
    const show=!!draft?.record&&!draft.lockSteps;
    $('retained').hidden=!show;
    if(resetOpen)$('retained').open=show;
    $('retained-content').replaceChildren();
    if(!show)return;
    for(const step of draft.record.steps){
      const box=doc.createElement('section'),title=doc.createElement('strong'),text=doc.createElement('pre'),reuse=doc.createElement('select');
      title.textContent=step.title;text.textContent=step.explanation||'(No additional explanation)';
      const first=doc.createElement('option');first.value='';first.textContent='Copy this title and explanation to…';reuse.append(first);
      draft.steps.forEach((candidate,index)=>{const option=doc.createElement('option');option.value=candidate.id;option.textContent='Step '+(index+1);reuse.append(option);});
      reuse.onchange=()=>{const next=draft.steps.find(candidate=>candidate.id===reuse.value);if(next){next.title=step.title;next.explanation=step.explanation;reuse.value='';invalidate();renderSteps();renderNotation();controls();}};
      box.append(title,text,reuse);$('retained-content').append(box);
    }
  }
  function renderDraft(){
    selectView('editor');$('label').value=draft.label;$('mode').value=draft.mode;$('mode').disabled=!!draft.record;$('label').readOnly=!!draft.record;
    $('source-label').textContent='Source: '+draft.targetTitle+' · '+draft.steps.length+' complete step'+(draft.steps.length===1?'':'s');
    $('comparison').hidden=!draft.record;if(draft.record){$('old-source').value=draft.record.anchor.text;$('new-source').value=draft.anchor.text;$('old-preamble').value=draft.record.sourcePreamble;$('new-preamble').value=draft.sourcePreamble;$('comparison').open=true;}
    renderRetained({resetOpen:true});
    renderBlocks();renderSteps();renderNotation();$('conflicts').hidden=true;$('conflicts').replaceChildren();$('preview-copy').hidden=!draft.record;$('preview').hidden=!!draft.requiresCopy;$('apply').textContent=draft.record?'Update linked slides':'Create presentation';controls();
  }
  function review(entry,{relink=false}={}){
    invalidate();clearAssists();const deck=store.current.notes.find(note=>note.id===entry.deckId),record=normalizeDerivationReplays(deck?.derivationReplays).find(item=>item.id===entry.record.id);if(!deck||!record)throw Error('This linked presentation was removed.');
    let target,anchor;
    if(relink){({target,anchor}=prepareTarget(context));}
    else{target=entry.target;if(!target||!entry.resolved?.ok)throw Error(entry.reason||'Select the original passage and use Relink to current selection.');anchor=createReplayAnchor(target.source,entry.resolved.start,entry.resolved.end,{wholeBody:record.anchor.wholeBody});}
    const mapped=!relink?remapReplaySteps(record,anchor.text):null;
    draft={sourceTarget:{noteId:target.noteId,frameId:target.frameId||null},sourceSignature:targetSignature(target),anchor,sourcePreamble:replayIncomingPreamble(target,anchor.start),targetTitle:target.title,label:record.label,mode:record.mode,steps:mapped||createReplaySteps(anchor.text),chunks:replayChunks(anchor.text),choices:copy(record.notationChoices||{}),record,deckId:deck.id,deckSignature:signature(deck),deckEffectivePreamble:derivationTargetPreamble(store.current,deck),lockSteps:!!mapped,requiresCopy:!!relink||!mapped||entry.state==='frames-missing'||record.pinned};
    renderDraft();status(draft.requiresCopy?'Review the new step arrangement and preview an updated copy. Your current presentation stays intact.':'Compare the source changes, then compile a preview before updating linked slides.');
  }
  async function pin(entry){if(busy)return;const operation=generation;busy=true;controls();let deck,before;try{if(await beforeApply()===false)return;if(disposed||operation!==generation)return;deck=store.current.notes.find(note=>note.id===entry.deckId);if(!deck)throw Error('This presentation was removed.');if(token!==store.info.token)throw Error('The vault changed. Reopen this workflow.');before=copy(deck);restoreResearchNote(deck,pinDerivationReplay(deck,entry.record.id,!entry.record.pinned));if(!store.save('derivation-pin'))throw Error(store.error||'The pin setting could not be saved.');status(entry.record.pinned?'The derivation will report source updates again.':'Pinned. This presentation keeps its current approved version.');}catch(reason){if(deck&&before){restoreResearchNote(deck,before);store.notify?.('derivation-pin-rollback');}error(reason);}finally{if(operation===generation&&!disposed){busy=false;renderList(false);controls();}}}
  function renderList(clearStatus=true){
    invalidate();clearAssists();selectView('list');if(clearStatus)status('');const entries=getDerivationReplayStatuses(store.current),fragment=doc.createDocumentFragment();
    if(!entries.length){const empty=doc.createElement('p');empty.textContent='No linked derivations yet. Open a note, select a complete passage or leave the cursor anywhere for the whole note, then choose From current note.';fragment.append(empty);}
    for(const entry of entries){const row=doc.createElement('article');row.className='derivation-linked-item';row.dataset.replayId=entry.record.id;const heading=doc.createElement('h3'),badge=doc.createElement('span'),description=doc.createElement('p'),actions=doc.createElement('div');heading.textContent=entry.deckTitle;badge.className='derivation-badge';badge.dataset.state=entry.state;badge.textContent=entry.label;description.textContent=entry.reason||`${entry.record.steps.length} step${entry.record.steps.length===1?'':'s'} linked to ${entry.target?.title||'the original note'}.`;actions.className='derivation-actions';
      const openDeck=button(doc,'Open presentation',()=>{close();onOpenDeck(entry.deckId);}),reviewButton=button(doc,entry.record.pinned?'Review new copy':'Review update',()=>{try{review(entry);}catch(reason){error(reason);}});reviewButton.disabled=!entry.resolved?.ok;
      actions.append(openDeck,reviewButton,button(doc,entry.record.pinned?'Unpin version':'Pin version',()=>pin(entry)));
      if(entry.target){actions.append(button(doc,'Open original',()=>{const target=entry.target,resolved=entry.resolved;close();onNavigate({noteId:target.noteId,frameId:target.frameId,start:resolved?.start||0,end:resolved?.end||0,source:target.source});}));}
      if(!entry.resolved?.ok&&readResearchTarget(store.current,context)){actions.append(button(doc,'Relink to current selection',()=>{try{review(entry,{relink:true});}catch(reason){error(reason);}}));}
      row.append(heading,badge,description,actions);fragment.append(row);
    }$('list').replaceChildren(fragment);controls();
  }
  function showConflicts(conflicts){const container=$('conflicts');container.replaceChildren();container.hidden=!conflicts.length;if(!conflicts.length)return;const heading=doc.createElement('h3');heading.textContent='Presentation edits need your review';container.append(heading);for(const conflict of conflicts){const title=doc.createElement('strong');title.textContent=conflict.frameTitle+' · '+conflict.title;const group=doc.createElement('div');group.className='derivation-comparison';for(const [label,content]of [['Current presentation source',conflict.current],['Proposed note source',conflict.incoming]]){const box=labelInput(label,content,{multiline:true,readOnly:true});group.append(box.wrap);}container.append(title,group);}const label=doc.createElement('label'),checkbox=doc.createElement('input');checkbox.type='checkbox';checkbox.dataset.replay='replace-confirmed';checkbox.onchange=invalidate;label.className='derivation-confirmation';label.append(checkbox,doc.createTextNode('Replace only these reviewed generated ranges. Keep all other slide content and formatting.'));container.append(label);}
  async function compilePreview(asCopy=false){
    if(busy||disposed)return;const operation=generation;busy=true;controls();let requestedRevision,compiledResult=null;
    try{
      if(await beforeApply()===false)return;if(disposed||operation!==generation)return;invalidate();requestedRevision=revision;
      assertDraft();if(draft.copyMode!==asCopy){draft.copyMode=asCopy;const analysis=analyzeNotationMerge(notationInput(asCopy));for(const item of analysis.items)if(item.status==='new'&&draft.choices[item.id]?.action==='reuse')delete draft.choices[item.id];renderNotation();}const plan=planNotationMerge(notationInput(asCopy));if(!plan.ok)throw Error(plan.errors.join(' '));
      const transformSource=value=>textSource(value,plan.renames);let candidate,existingId=null;
      if(draft.record&&!asCopy){const deck=store.current.notes.find(note=>note.id===draft.deckId),approved=$('conflicts').querySelector('[data-replay="replace-confirmed"]')?.checked;
        const update=planDerivationUpdate(deck,draft.record,{anchor:draft.anchor,steps:draft.steps,sourcePreamble:draft.sourcePreamble,mergedPreamble:plan.preamble,transformSource,allowOverwrite:approved,notationChoices:draft.choices});
        if(!update.ok){if(update.requiresReview)showConflicts(update.conflicts);if(update.requiresCopy){draft.requiresCopy=true;$('preview').hidden=true;}throw Error(update.error);}candidate=update.note;existingId=deck.id;
      }else{
        let label;
        if(draft.record){
          const cleanCopyBase=sanitizeDerivationTitle(draft.label,'Derivation');
          label=/ — updated copy(?: \(\d+\))?$/.test(cleanCopyBase)
            ?uniqueDerivationTitle(store.current.notes,cleanCopyBase.replace(/ \(\d+\)$/,'').trimEnd(),'Derivation')
            :uniqueDerivationTitle(store.current.notes,cleanCopyBase,'Derivation',{suffix:' — updated copy'});
        }else{
          label=validateDerivationTitle(draft.label);
          if(store.current.notes.some(note=>titleKey(note.title)===titleKey(label))){
            throw Error(`A note named “${label}” already exists in this vault. Choose a different presentation name.`);
          }
        }
        candidate=makeDerivationPresentation({sourceTarget:draft.sourceTarget,anchor:draft.anchor,label,mode:draft.mode,steps:draft.steps,sourcePreamble:draft.sourcePreamble,mergedPreamble:plan.preamble,transformSource,notationChoices:draft.choices});
      }
      const candidateError=sourceLimitError(candidate.source);if(candidateError)throw Error(candidateError);
      if(typeof onPreview!=='function')throw Error('The PDF preview is unavailable. Close and reopen this workflow.');
      $('preview-surface').hidden=false;status('Compiling the proposed slides. Nothing has been saved yet.');const result=compiledResult=await onPreview({note:candidate,container:$('preview-surface')});
      if(disposed||operation!==generation||!dialog.open||requestedRevision!==revision){result?.dispose?.();return;}
      if(!result?.ok)throw Error('The proposed slides could not compile. Expand the preview’s compilation details to inspect the LaTeX.');
      assertDraft();preview={...result,candidate,existingId,projectRevision:result.projectRevision??projectFilesRevision(store),revision:requestedRevision};
      $('apply').textContent=existingId?'Update linked slides':draft.record?'Create updated copy':'Create presentation';status('Preview ready. Review the slides below, then '+(existingId?'update the linked slides.':'create the presentation.'));$('preview-surface').scrollIntoView({block:'nearest',behavior:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    }catch(reason){if(!preview)compiledResult?.dispose?.();if(operation===generation&&!disposed)error(reason);}finally{if(operation===generation&&!disposed){busy=false;controls();}}
  }
  async function apply(){
    if(busy||!preview)return;const operation=generation;busy=true;controls();try{if(await beforeApply()===false)return;if(disposed||operation!==generation||!preview)return;assertDraft();await loadVaultProjectResources(store);if(disposed||operation!==generation||!preview)return;assertDraft();if(preview.isCurrent?.()===false)throw Error('The preview context changed. Compile a fresh preview before applying.');const result=commitDerivationCandidate(store,{token,candidate:preview.candidate,sourceTarget:draft.sourceTarget,sourceSignature:draft.sourceSignature,existingId:preview.existingId,existingSignature:draft.deckSignature,existingEffectivePreamble:draft.deckEffectivePreamble,projectRevision:preview.projectRevision});const id=result.id;busy=false;close();onOpenDeck(id);}catch(reason){if(operation===generation&&!disposed)error(reason);}finally{if(operation===generation&&!disposed){busy=false;controls();}}
  }
  $('close').onclick=close;$('done').onclick=close;$('source').onclick=sourceNavigate;$('new').onclick=()=>{try{newDraft();}catch(reason){error(reason);}};$('manage').onclick=()=>renderList();$('preview').onclick=()=>compilePreview(false);$('preview-copy').onclick=()=>compilePreview(true);$('apply').onclick=apply;
  $('label').oninput=()=>{if(draft){draft.label=$('label').value;invalidate();}};$('mode').onchange=()=>{if(draft){draft.mode=$('mode').value;invalidate();}};
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();},{signal:events.signal});
  const unsubscribe=store.subscribe?.(()=>{if(!dialog.open||busy)return;if(token!==store.info.token){invalidate();status('The vault changed. Close and reopen this workflow in the intended vault.',true);controls();}else if(view==='list')renderList(false);else if(draft&&(targetSignature(currentTarget())!==draft.sourceSignature||(draft.deckId&&signature(store.current.notes.find(note=>note.id===draft.deckId))!==draft.deckSignature))){invalidate();status('The note or presentation changed in another pane. Reopen this review before applying.',true);}});
  return {open,close,dispose(){disposed=true;generation++;invalidate();clearAssists();events.abort();unsubscribe?.();dialog.remove();}};
}
