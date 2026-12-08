import {parseNoteSearchQuery} from './note-discovery.mjs';
import {BackgroundNoteDiscovery,StaleDiscoveryResult} from './note-discovery-client.mjs';
import {savedSearches,saveSearches,makeSavedSearch,SAVED_SEARCH_LIMIT} from './saved-searches.mjs';
import {positionFloatingPanel} from './toolbar-hover-menus.mjs';

function node(tag,className,value){const el=document.createElement(tag);if(className)el.className=className;if(value!==undefined)el.textContent=value;return el;}
function button(label,title,action){const el=node('button','',label);el.type='button';if(title)el.setAttribute('aria-label',title);el.onclick=action;return el;}
/** All snippets are text nodes, including imported markup and TeX commands. */
export function appendDiscoveryHighlights(parent,value,ranges=[]) {
  let cursor=0;for(const range of ranges){const start=Math.max(cursor,Math.min(value.length,range.start)),end=Math.max(start,Math.min(value.length,range.end));
    parent.append(document.createTextNode(value.slice(cursor,start)));if(end>start)parent.append(node('mark','',value.slice(start,end)));cursor=end;
  }parent.append(document.createTextNode(value.slice(cursor)));
}
function snippetView(snippet){const el=node('span','discovery-snippet');if(snippet.before)el.append('…');appendDiscoveryHighlights(el,snippet.text,snippet.ranges);if(snippet.after)el.append('…');return el;}

export function createNoteDiscovery({store,beforeOpen=()=>true,onNavigate=()=>false,onError=()=>{}}) {
  if(!document.querySelector('link[href="note-discovery.css"]')){const link=node('link');link.rel='stylesheet';link.href='note-discovery.css';document.head.append(link);}
  const panels=new Set();let searchVersion=0,timer,panelTimer,limit=100,indexBusy=false,indexError='',savedToken=null,indexEpoch=0;
  const index=new BackgroundNoteDiscovery({onStatus:state=>{indexBusy=state.busy;indexError=state.error||'';if(dialog.open){indexStatus.textContent=indexError||(indexBusy?'Updating search in the background…':'');retry.hidden=!indexError;}}});
  const dialog=node('dialog','note-search-dialog');dialog.setAttribute('aria-labelledby','note-search-heading');
  const heading=node('header','discovery-heading'),title=node('h2','','Search notes');title.id='note-search-heading';heading.append(title,button('×','Close note search',()=>dialog.close()));
  const fields=node('div','discovery-search-fields'),queryLabel=node('label','','Words or phrase'),input=node('input');input.type='search';input.maxLength=500;input.placeholder='Search titles, notes, or LaTeX…';input.setAttribute('aria-label','Search words or phrase');queryLabel.append(input);
  const scopeLabel=node('label','','Search in'),scope=node('select');scope.setAttribute('aria-label','Note search scope');
  for(const [value,label] of [['current','Current vault'],['all','All opened vaults']]){const option=node('option','',label);option.value=value;scope.append(option);}scope.options[1].disabled=!store.native?.searchNotes;scopeLabel.append(scope);fields.append(queryLabel,scopeLabel);
  const hint=node('p','discovery-help','Match all words in any order. Use "a phrase" for consecutive words. Searches stay on this device.'),status=node('p','discovery-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const list=node('div','discovery-results');list.setAttribute('aria-label','Matching notes');
  const unavailable=node('details','discovery-unavailable'),unavailableSummary=node('summary','','Unavailable vaults'),unavailableList=node('ul');unavailable.append(unavailableSummary,unavailableList);unavailable.hidden=true;
  const indexRow=node('div','discovery-index-row'),indexStatus=node('span','discovery-index-status'),retry=button('Retry search','Rebuild background search',()=>{retryIndex();for(const panel of panels)panel.refresh(true);runSearch();});indexStatus.setAttribute('role','status');retry.hidden=true;indexRow.append(indexStatus,retry);
  const footer=node('footer','discovery-footer'),more=button('Show more results','Show more matching notes',()=>{limit=Math.min(500,limit+100);runSearch();}),done=button('Close','Close note search',()=>dialog.close());footer.append(more,done);more.hidden=true;
  dialog.append(heading,fields,hint,indexRow,status,list,unavailable,footer);document.body.append(dialog);

  const savedArea=node('section','discovery-saved'),savedTop=node('div','discovery-saved-top'),saveNew=button('Save search…','Save this search',()=>editSaved()),saved=node('details'),savedSummary=node('summary'),savedList=node('div','discovery-saved-list');saved.append(savedSummary,savedList);savedTop.append(saved,saveNew);
  const savedMessage=node('p','discovery-help discovery-saved-message');savedMessage.setAttribute('role','status');savedMessage.hidden=true;
  const editForm=node('form','discovery-saved-editor'),nameLabel=node('label','','Search name'),nameInput=node('input');nameInput.maxLength=80;nameInput.setAttribute('aria-label','Saved search name');nameLabel.append(nameInput);
  const queryEditLabel=node('label','','Words or phrase'),queryEdit=node('input');queryEdit.maxLength=500;queryEdit.setAttribute('aria-label','Saved query');queryEditLabel.append(queryEdit);
  const scopeEditLabel=node('label','','Search in'),scopeEdit=scope.cloneNode(true);scopeEdit.setAttribute('aria-label','Saved search scope');scopeEditLabel.append(scopeEdit);
  const editButtons=node('div','discovery-saved-actions'),saveEdit=button('Save','Save named search',()=>{}),cancelEdit=button('Cancel','Cancel saved search changes',()=>closeSavedEditor());saveEdit.type='submit';editButtons.append(saveEdit,cancelEdit);editForm.append(nameLabel,queryEditLabel,scopeEditLabel,editButtons);editForm.hidden=true;
  let editId=null,editToken=null,undoSaved=null,savedRenderedKey='';
  savedArea.append(savedTop,editForm,savedMessage);hint.after(savedArea);
  function messageSaved(value){savedMessage.textContent=value;savedMessage.hidden=!value;}
  function closeSavedEditor(){editForm.hidden=true;editId=null;editToken=null;messageSaved('');}
  function editSaved(item=null){editId=item?.id||null;editToken=store.info.token;nameInput.value=item?.name||input.value.trim().slice(0,80);queryEdit.value=item?.query||input.value;scopeEdit.value=item?.scope||scope.value;editForm.hidden=false;messageSaved('');nameInput.focus();nameInput.select();}
  function commitSaved(next,message){try{const previous=savedSearches(store.current.settings.savedSearches);saveSearches(store,next);undoSaved={token:store.info.token,items:previous};renderSaved();messageSaved(message);return true;}catch(error){messageSaved(error.message);return false;}}
  function renderSaved(){
    const items=savedSearches(store.current.settings.savedSearches),renderKey=store.info.token+'|'+JSON.stringify(items)+'|'+JSON.stringify(undoSaved?.token===store.info.token?undoSaved.items:null);saveNew.disabled=!parseNoteSearchQuery(input.value).length||items.length>=SAVED_SEARCH_LIMIT;if(renderKey===savedRenderedKey)return;savedRenderedKey=renderKey;savedSummary.textContent='Saved searches ('+items.length+')';savedList.replaceChildren();
    if(!items.length)savedList.append(node('p','discovery-help','Save a query and vault scope to run it again against your latest notes.'));
    for(let i=0;i<items.length;i++){
      const item=items[i],row=node('div','discovery-saved-row'),use=button(item.name,'Run saved search '+item.name,()=>{if(item.scope==='all'&&!store.native?.searchNotes){messageSaved('Open the desktop app to search all opened vaults.');return;}input.value=item.query;scope.value=item.scope;saveNew.disabled=!parseNoteSearchQuery(input.value).length||savedSearches(store.current.settings.savedSearches).length>=SAVED_SEARCH_LIMIT;limit=100;closeSavedEditor();runSearch();input.focus();});use.className='discovery-saved-use';use.title=item.query+' · '+(item.scope==='all'?'All opened vaults':'Current vault');
      const controls=node('div','discovery-saved-row-actions'),edit=button('Edit','Edit saved search '+item.name,()=>editSaved(item));
      const move=(offset)=>{const next=savedSearches(store.current.settings.savedSearches),index=next.findIndex(s=>s.id===item.id),to=index+offset;if(index<0||to<0||to>=next.length)return;[next[index],next[to]]=[next[to],next[index]];commitSaved(next,'Saved search order updated.');};
      const up=button('↑','Move '+item.name+' up',()=>move(-1)),down=button('↓','Move '+item.name+' down',()=>move(1)),remove=button('×','Delete saved search '+item.name,()=>{if(editId===item.id)closeSavedEditor();commitSaved(savedSearches(store.current.settings.savedSearches).filter(s=>s.id!==item.id),'Saved search deleted. Your notes are unchanged.');});up.disabled=i===0;down.disabled=i===items.length-1;controls.append(edit,up,down,remove);row.append(use,controls);savedList.append(row);
    }
    if(undoSaved?.token===store.info.token)savedList.append(button('Undo last change','Undo last saved search change',()=>{try{saveSearches(store,undoSaved.items);undoSaved=null;renderSaved();messageSaved('Saved search change undone.');}catch(error){messageSaved(error.message);}}));
    saveNew.disabled=!parseNoteSearchQuery(input.value).length||items.length>=SAVED_SEARCH_LIMIT;
  }
  editForm.onsubmit=event=>{event.preventDefault();if(editToken!==store.info.token){closeSavedEditor();messageSaved('The vault changed. Save the search in the current vault.');return;}
    try{const item=makeSavedSearch({name:nameInput.value,query:queryEdit.value,scope:scopeEdit.value,...(editId?{id:editId}:{})}),items=savedSearches(store.current.settings.savedSearches),at=items.findIndex(s=>s.id===editId);if(editId&&at<0)throw Error('This saved search was removed. Save it as a new search.');if(at>=0)items[at]=item;else items.push(item);if(commitSaved(items,'Search saved in '+store.info.name+'.')){editForm.hidden=true;editId=null;editToken=null;saved.open=true;}}
    catch(error){messageSaved(error.message);}
  };
  function updateIndex(){
    if(savedToken!==store.info.token){savedToken=store.info.token;closeSavedEditor();renderSaved();}
    const changed=index.update(store.current.notes,store.info.token);
    if(changed)indexEpoch++;
    return changed;
  }
  function retryIndex(){
    indexEpoch++;
    index.retry(store.current.notes,store.info.token);
  }
  function openResult(result,originToken){
    if(originToken!==store.info.token){onError('The vault changed. Search again in the current vault.');return;}
    dialog.close();Promise.resolve(onNavigate({...result,originToken})).catch(error=>onError(error.message||'This note could not be opened.'));
  }
  function renderResults(results,total,originToken,{pending=false,skipped=[]}={}){
    list.replaceChildren();list.setAttribute('aria-busy',String(pending));
    for(const result of results.slice(0,limit)){
      const row=button('',`Open ${result.title}, ${result.vaultName}, line ${result.line}`,()=>openResult(result,originToken));row.className='discovery-result';
      const label=node('strong','discovery-result-title');appendDiscoveryHighlights(label,result.title,result.titleRanges);
      const meta=node('span','discovery-result-meta',result.vaultName+(result.kind==='pdf'?' · PDF':result.kind==='annotation'?' · Annotation note':'')+(result.frameId?' · Slide '+(result.frameIndex+1):'')+(result.kind==='pdf'?'':' · Line '+result.line));
      row.append(label,meta,snippetView(result.snippet));list.append(row);
    }
    const shown=Math.min(limit,results.length);status.textContent=pending?`${shown} match${shown===1?'':'es'} here · Searching other saved vaults…`:total?`${shown} of ${total} matching location${total===1?'':'s'}`:'No matching notes. Try fewer words or another vault scope.';
    more.hidden=pending||total<=shown||limit>=500;
    if(!pending&&total>shown&&limit>=500)status.textContent+=' · Refine the search to see remaining matches.';
    unavailable.hidden=!skipped.length;unavailableSummary.textContent=skipped.length+' unavailable vault'+(skipped.length===1?'':'s');unavailableList.replaceChildren(...skipped.map(item=>node('li','',item.name+': '+item.reason)));
  }
  async function runSearch(){
    const version=++searchVersion,token=store.info.token,value=input.value;if(!dialog.open)return;
    hint.textContent=scope.value==='all'?'Searches saved notes in previously opened vaults, entirely on this device. Match all words; use \"a phrase\" for consecutive words.':'Match all words in any order. Use \"a phrase\" for consecutive words. Searches stay on this device.';
    if(!parseNoteSearchQuery(value).length){list.replaceChildren();status.textContent='Type words from a note title or its content.';more.hidden=true;unavailable.hidden=true;return;}
    updateIndex();status.textContent=indexBusy?'Updating search in the background…':'Searching…';list.setAttribute('aria-busy','true');
    let local;
    try{local=await index.search(value,{vaultId:store.info.id,vaultName:store.info.name,limit});}
    catch(error){if(version===searchVersion&&dialog.open&&token===store.info.token){list.replaceChildren();list.setAttribute('aria-busy','false');if(error instanceof StaleDiscoveryResult){clearTimeout(timer);timer=setTimeout(runSearch,30);}else{status.textContent=error.message;retry.hidden=false;}}return;}
    if(version!==searchVersion||!dialog.open||token!==store.info.token)return;
    const all=scope.value==='all'&&!!store.native?.searchNotes;renderResults(local.results,local.total,token,{pending:all});
    if(!all)return;
    try{
      const remote=await store.native.searchNotes({vaultToken:token,query:value,limit});
      if(version!==searchVersion||!dialog.open||token!==store.info.token)return;
      if(!remote?.ok)throw Error(remote?.error||'Other vaults could not be searched.');
      const results=[...local.results,...remote.results].sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title)||a.vaultName.localeCompare(b.vaultName));
      renderResults(results,local.total+remote.total,token,{skipped:remote.skipped||[]});
    }catch(error){if(version===searchVersion&&dialog.open&&token===store.info.token){renderResults(local.results,local.total,token);status.textContent+=' · '+error.message;}}
  }
  input.addEventListener('input',()=>{saveNew.disabled=!parseNoteSearchQuery(input.value).length||savedSearches(store.current.settings.savedSearches).length>=SAVED_SEARCH_LIMIT;clearTimeout(timer);searchVersion++;list.replaceChildren();more.hidden=true;limit=100;status.textContent='Searching…';timer=setTimeout(runSearch,160);});
  scope.addEventListener('change',()=>{hint.textContent=scope.value==='all'?'Searches saved notes in previously opened vaults, entirely on this device. Match all words; use "a phrase" for consecutive words.':'Match all words in any order. Use "a phrase" for consecutive words. Searches stay on this device.';limit=100;runSearch();});
  input.addEventListener('keydown',event=>{if(['ArrowDown','Enter'].includes(event.key)){const first=list.querySelector('button');if(first){event.preventDefault();if(event.key==='Enter')first.click();else first.focus();}}});
  list.addEventListener('keydown',event=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;const items=[...list.querySelectorAll('button')],at=items.indexOf(document.activeElement);if(at<0)return;event.preventDefault();if(event.key==='ArrowUp'&&at===0){input.focus();return;}items[event.key==='Home'?0:event.key==='End'?items.length-1:Math.max(0,Math.min(items.length-1,at+(event.key==='ArrowDown'?1:-1)))]?.focus();});
  dialog.addEventListener('close',()=>{searchVersion++;clearTimeout(timer);});

  function mountBacklinks(root,getNoteId){
    const section=node('details','note-backlinks'),summary=node('summary'),label=node('span','','Backlinks'),count=node('span','backlink-count');summary.append(label,count);
    const content=node('div','backlink-results');section.append(summary,content);section.setAttribute('aria-label','Notes linking to this note');
    const editor=root.querySelector('.note-pane');if(!editor)return {refresh(){},destroy(){}};
    const footer=editor.querySelector('.note-footer');
    const inline=!!footer;
    if(inline){
      section.classList.add('note-backlinks-inline');
      content.classList.add('backlink-results-popover');
      if(typeof content.showPopover==='function')content.setAttribute('popover','manual');
      content.hidden=true;
      const statusBtn=footer.querySelector('[data-id="compile-status"]');
      if(statusBtn)statusBtn.after(section);else footer.prepend(section);
    }else{
      editor.append(section);
    }
    let seenId=null,seenToken=null,seenEpoch=-1,dirty=true,shown=40,version=0,disposed=false,result=null,popoverAbort=null;
    function placePopover(){
      if(!inline||!section.open)return;
      positionFloatingPanel(summary,content,{placement:'top-start',gap:6,margin:8,minWidth:260,maxWidth:380});
    }
    function closePopover(){
      popoverAbort?.abort();popoverAbort=null;
      if(inline){
        if(typeof content.hidePopover==='function'){try{if(content.matches(':popover-open'))content.hidePopover();}catch{}}
        content.hidden=true;
      }
    }
    function syncPopover(){
      if(!inline)return;
      if(!section.open){closePopover();return;}
      content.hidden=false;
      if(typeof content.showPopover==='function'){try{if(!content.matches(':popover-open'))content.showPopover();}catch{}}
      placePopover();
      popoverAbort?.abort();
      popoverAbort=new AbortController();
      const doc=section.ownerDocument||document,win=doc.defaultView||window;
      doc.addEventListener('pointerdown',event=>{
        if(section.contains(event.target)||content.contains(event.target))return;
        section.open=false;
      },{capture:true,signal:popoverAbort.signal});
      doc.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();section.open=false;summary.focus({preventScroll:true});}
      },{capture:true,signal:popoverAbort.signal});
      win?.addEventListener('resize',placePopover,{signal:popoverAbort.signal});
    }
    function render(){
      content.replaceChildren();if(!result)return;
      count.textContent=result.groups.length+' note'+(result.groups.length===1?'':'s');count.title=result.references+' incoming reference'+(result.references===1?'':'s');
      if(!section.open)return;
      if(!result.groups.length){content.append(node('p','discovery-help','No notes link here yet. Use [[this note’s title]] in another note to create a backlink.'));placePopover();return;}
      let displayed=0;for(const group of result.groups){if(displayed>=shown)break;const article=node('section','backlink-group'),heading=node('h3','',group.title+(group.self?' · this note':''));article.append(heading);
        for(const match of group.matches){if(displayed++>=shown)break;const token=store.info.token,row=button('',`Open reference in ${match.title}, line ${match.line}`,()=>{section.open=false;Promise.resolve(onNavigate({...match,vaultId:store.info.id,originToken:token})).catch(error=>onError(error.message));});row.className='backlink-context';row.append(node('span','discovery-result-meta',(match.frameId?'Slide '+(match.frameIndex+1)+' · ':'')+'Line '+match.line),snippetView(match.snippet));article.append(row);}content.append(article);}
      if(result.references>shown)content.append(button('Show more references','Show more backlinks',()=>{shown+=40;render();}));
      placePopover();
    }
    const panel={async refresh(changed=false){const id=getNoteId(),updated=updateIndex();if(id!==seenId||seenToken!==store.info.token){seenId=id;seenToken=store.info.token;seenEpoch=-1;dirty=true;shown=40;result=null;}if(changed||updated||seenEpoch!==indexEpoch)dirty=true;if(!dirty)return;
      dirty=false;const request=++version,token=store.info.token,epoch=indexEpoch;seenEpoch=epoch;count.textContent='Updating…';content.replaceChildren();
      try{const found=await index.backlinks(id);if(disposed||request!==version||token!==store.info.token||id!==getNoteId())return;result=found;render();}
      catch(error){if(disposed||request!==version||token!==store.info.token)return;seenEpoch=-1;dirty=true;if(error instanceof StaleDiscoveryResult){if(indexEpoch!==epoch)void panel.refresh(true);return;}count.textContent='Unavailable';if(section.open){content.append(node('p','discovery-help',error.message),button('Retry backlinks','Retry backlinks',()=>{retryIndex();panel.refresh(true);}));placePopover();}}
    },destroy(){disposed=true;version++;closePopover();panels.delete(panel);section.remove();}};
    section.addEventListener('toggle',()=>{if(dirty||seenEpoch!==indexEpoch)panel.refresh();else render();syncPopover();});panels.add(panel);panel.refresh();return panel;
  }
  const unsubscribe=store.subscribe(()=>{clearTimeout(panelTimer);panelTimer=setTimeout(()=>{renderSaved();const changed=updateIndex();for(const panel of panels)panel.refresh(changed);if(dialog.open)runSearch();},180);});
  return {open(){if(!beforeOpen())return false;updateIndex();renderSaved();saveNew.disabled=!parseNoteSearchQuery(input.value).length||savedSearches(store.current.settings.savedSearches).length>=SAVED_SEARCH_LIMIT;indexStatus.textContent=indexError||(indexBusy?'Updating search in the background…':'');retry.hidden=!indexError;if(!dialog.open)dialog.showModal();limit=100;runSearch();input.focus();input.select();return true;},
    mountBacklinks,refresh(){renderSaved();const changed=updateIndex();for(const panel of panels)panel.refresh(changed);},close:()=>dialog.close(),
    destroy(){unsubscribe();clearTimeout(timer);clearTimeout(panelTimer);for(const panel of [...panels])panel.destroy();index.destroy();dialog.remove();}};
}
