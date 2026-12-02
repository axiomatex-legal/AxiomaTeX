import {wikiLinkRanges,splitWikiReference} from './core.mjs';
import {typedWikiCandidate} from './typed-wiki-links.mjs';

let serial = 0;
const titleKey = value => String(value).trim().normalize('NFC').toLowerCase();

/** Shared note suggestions for source links and identity-based drawing links.
 * Display titles are presentation only; identity-based callers retain IDs. */
export function matchingLinkNotes(notes,value,{limit=6}={}){
  const query=titleKey(value),maximum=Math.max(1,Math.min(60,Number(limit)||6));
  return (Array.isArray(notes)?notes:[]).filter(note=>!query||titleKey(note.title).includes(query)).sort((a,b)=>Number(!titleKey(a.title).startsWith(query))-Number(!titleKey(b.title).startsWith(query))||a.title.localeCompare(b.title)).slice(0,maximum);
}

export function makeWikiLink(target, label = '') {
  const title = String(target).normalize('NFC').trim();
  const display = String(label).normalize('NFC').trim() || title;
  if (!title) throw new Error('Choose or enter the note you want to link to.');
  const reference=splitWikiReference(title);
  if(reference.target.length>120||reference.anchor.length>500||display.length>500)throw new Error('Use a note title of at most 120 characters and display text or a section name of at most 500 characters.');
  if (/[\[\]|\r\n]/.test(title + display)) throw new Error('Use names without brackets, line breaks, or |.');
  const text = '[[' + title + (display === title ? '' : '|' + display) + ']]';
  const links = wikiLinkRanges(text);
  if (links.length !== 1 || links[0].start !== 0 || links[0].end !== text.length) {
    throw new Error('Use plain text for the note name and display text. Place LaTeX commands outside the link.');
  }
  return text;
}

export function linkContextMatches(captured, current) {
  return !!captured && !!current && captured.noteId === current.noteId
    && (captured.frameId??null) === (current.frameId??null)
    && captured.vaultToken === current.vaultToken && captured.source === current.source;
}

/** The target and display label are independent fields. Captured identity,
 * source, frame, and vault prevent a chooser from overwriting newer edits.
 * createLinkedNote({title,text,range,context}) is an optional host transaction:
 * validate the captured context, create in its vault without switching notes,
 * and insert the exact link together; return {source,selection} or false. */
export function createLinkWorkflow({root,getContext,getNotes,replaceSource,restoreSelection,createLinkedNote,onEmbed}) {
  const id = 'axiom-link-' + ++serial, events = new AbortController();
  const doc=root.ownerDocument,win=doc.defaultView,dialog=doc.createElement('dialog');
  if(!doc.querySelector('link[href$="link-workflow.css"]')){const sheet=doc.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./link-workflow.css',import.meta.url).href;doc.head.append(sheet);}
  dialog.className = 'link-workflow-dialog';
  dialog.setAttribute('aria-labelledby', id + '-heading');
  dialog.innerHTML = `<form class="lw-form">
    <div class="lw-heading"><h2 id="${id}-heading">Link a note</h2><button type="button" data-link-close class="lw-close" aria-label="Close link editor">×</button></div>
    <p class="lw-intro">Choose the note, then the words readers will see.</p>
    <label for="${id}-target">Target note</label>
    <input id="${id}-target" data-link-target maxlength="622" autocomplete="off" required placeholder="Search or enter a note title" aria-autocomplete="list" aria-controls="${id}-notes" aria-expanded="false">
    <div id="${id}-notes" class="lw-results" role="listbox" aria-label="Notes in the current vault" hidden></div>
    <p class="lw-target-hint"></p>
    <label for="${id}-label">Display text</label>
    <input id="${id}-label" data-link-label maxlength="500" autocomplete="off" placeholder="Use the note title">
    <p class="lw-intro">You can shorten this text while keeping the same target.</p>
    <p class="lw-error" role="alert" hidden></p>
    <div class="lw-create-row"><button type="button" data-link-create class="button" hidden>Create new linked note</button></div>
    <div class="lw-actions"><button type="button" data-link-close class="button">Cancel</button><button type="submit" data-link-save class="primary-button">Insert link</button></div>
  </form>`;
  root.append(dialog);
  const target = dialog.querySelector('[data-link-target]'), label = dialog.querySelector('[data-link-label]');
  const error=dialog.querySelector('.lw-error'),hint=dialog.querySelector('.lw-target-hint'),results=dialog.querySelector('.lw-results'),createButton=dialog.querySelector('[data-link-create]');
  let captured=null,range=null,disposed=false,returning=null,busy=false,choices=[],choice=-1,anchor=null,operation=0;
  const notes=()=>{const all=getNotes();return Array.isArray(all)?all:[];};
  const resolve=value=>{const reference=String(value??'').trim(),parsed=splitWikiReference(reference),all=notes();
    const exact=all.find(note=>titleKey(note.title)===titleKey(reference));
    return exact?{note:exact,title:exact.title,fragment:'',reference:exact.title}:
      {note:all.find(note=>titleKey(note.title)===titleKey(parsed.target)),title:parsed.target,fragment:parsed.fragment,reference};};
  const canonical=()=>{const found=resolve(target.value);return {...found,reference:(found.note?.title||found.title)+found.fragment};};
  function drawChoices() {
    results.replaceChildren(...choices.map((note,index)=>{const item=doc.createElement('button');item.type='button';item.tabIndex=-1;item.setAttribute('role','option');item.id=id+'-option-'+index;item.setAttribute('aria-selected',String(index===choice));item.dataset.linkChoice=String(index);item.textContent=note.title;return item;}));
    results.hidden=!choices.length;target.setAttribute('aria-expanded',String(!!choices.length));
    if(choice>=0)target.setAttribute('aria-activedescendant',id+'-option-'+choice);else target.removeAttribute('aria-activedescendant');
  }
  const updateHint = () => {
    const found=canonical(),title=found.title,query=titleKey(title);
    choices=matchingLinkNotes(notes(),query);choice=-1;drawChoices();
    hint.textContent=!target.value.trim()?'Choose a note from this vault or enter a new title.':found.note?'Opens this note in a pane beside yours.':createLinkedNote?'Create this note in the current vault, or insert the link to create it later.':'This title is new. Clicking the link will let you create its note.';
    createButton.hidden=typeof createLinkedNote!=='function'||!!found.note;createButton.disabled=busy||!title;
  };
  function selectChoice(index) {const note=choices[index];if(!note)return;const found=canonical();target.value=note.title+found.fragment;updateHint();label.focus({preventScroll:true});label.select();}
  function setBusy(value){busy=!!value;dialog.toggleAttribute('aria-busy',busy);for(const control of dialog.querySelectorAll('input,button'))control.disabled=busy;if(!busy)updateHint();}
  const close=()=>{if(!busy&&dialog.open)dialog.close();};
  for (const button of dialog.querySelectorAll('[data-link-close]')) button.addEventListener('click', close, {signal: events.signal});
  target.addEventListener('input', updateHint, {signal: events.signal});
  target.addEventListener('keydown',event=>{
    if(event.isComposing||busy)return;
    if((event.key==='ArrowDown'||event.key==='ArrowUp')&&choices.length){event.preventDefault();choice=(choice+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length;drawChoices();results.children[choice]?.scrollIntoView({block:'nearest'});}
    else if(event.key==='Enter'&&choice>=0){event.preventDefault();selectChoice(choice);}
  },{signal:events.signal});
  results.addEventListener('pointerdown',event=>{const item=event.target.closest('[data-link-choice]');if(!item)return;event.preventDefault();selectChoice(Number(item.dataset.linkChoice));},{signal:events.signal});
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},{signal:events.signal});
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  }, {signal: events.signal});
  dialog.addEventListener('close', () => {
    if(disposed||dialog.open)return;
    const current = getContext();
    if (returning && linkContextMatches(captured, current)) restoreSelection?.(returning);
    captured = null; range = null; returning = null;
    operation++;anchor=null;
  }, {signal: events.signal});
  async function save(create=false) {
    if(busy||!captured||!range)return;error.hidden=true;const ticket=++operation;
    try {
      if (!linkContextMatches(captured, getContext())) throw new Error('The note changed while this editor was open. Close it and choose the link again.');
      const found=canonical(),text=makeWikiLink(found.reference,label.value);
      if(create&&found.note)throw new Error('This note already exists. Choose Insert link to use it.');
      if(create&&typeof createLinkedNote!=='function')throw new Error('Creating a linked note is unavailable in this pane.');
      let inserted;
      if(create){setBusy(true);inserted=await createLinkedNote({title:found.title,text,range:{...range},context:{...captured,selection:captured.selection?{...captured.selection}:undefined}});}
      else inserted=replaceSource(range,text,captured);
      if(disposed||ticket!==operation)return;
      if (!inserted) throw new Error('The link could not be inserted. Your current note is kept.');
      // The editor is inert while a native modal is open. Restore its caret
      // only after closing, against the successfully updated source snapshot.
      const current=getContext();
      if(captured.noteId!==current.noteId||(captured.frameId??null)!==(current.frameId??null)||captured.vaultToken!==current.vaultToken) {returning=null;setBusy(false);close();return;}
      captured={...captured,source:current.source};returning=inserted.selection||{start:range.start+text.length,end:range.start+text.length};setBusy(false);close();
    }catch(failure){if(!disposed&&ticket===operation){setBusy(false);error.textContent=failure.message||'The link could not be inserted.';error.hidden=false;}}
  }
  dialog.querySelector('form').addEventListener('submit',event=>{event.preventDefault();save();},{signal:events.signal});
  createButton.addEventListener('click',()=>save(true),{signal:events.signal});
  function positionCompact() {
    if(!dialog.open||!dialog.classList.contains('is-compact'))return;
    const box=anchor?.rect||anchor?.element?.getBoundingClientRect();if(!box)return;
    const width=dialog.offsetWidth,height=dialog.offsetHeight,pad=10;
    const left=Math.max(pad,Math.min(win.innerWidth-width-pad,box.left+(anchor?.rect?0:14)));
    const below=anchor?.rect?box.bottom+5:box.top+Math.min(64,box.height/3);
    const top=below+height+pad<=win.innerHeight?below:Math.max(pad,Math.min(win.innerHeight-height-pad,box.top-height-5));
    dialog.style.left=left+'px';dialog.style.top=top+'px';
  }
  win.addEventListener('resize',positionCompact,{signal:events.signal});
  function open(link,options={}) {
    if(disposed||busy)return false;
    const current=getContext();if(!current)return false;
    if(options.context&&!linkContextMatches(options.context,current))return false;
    captured={...current,source:String(current.source??''),selection:current.selection?{...current.selection}:null};
    const selection = captured.selection || {start: captured.source.length, end: captured.source.length};
    const links = wikiLinkRanges(captured.source);
    let existing = link ? links.find(item => item.start === link.start && item.end === link.end)
      : links.find(item => selection.start >= item.start && selection.end <= item.end && (selection.start < item.end || selection.start !== selection.end));
    if(!existing&&!link)existing=typedWikiCandidate(captured.source,selection);
    if(!existing&&link) {
      const placeholder=typedWikiCandidate(captured.source,{start:Math.min(link.end,link.start+(link.embed?3:2)),end:Math.min(link.end,link.start+(link.embed?3:2))});
      if(!placeholder||placeholder.start!==link.start||placeholder.end!==link.end||link.source&&link.source!==placeholder.source){captured=null;return false;}
      existing=placeholder;
    }
    if(existing?.embed){captured=null;return onEmbed?.(existing,options)??false;}
    range = existing ? {start: existing.start, end: existing.end} : {...selection}; returning = {...selection};
    const selected = (captured.selectedText??captured.source.slice(selection.start, selection.end)).trim();
    const match=notes().find(note=>titleKey(note.title)===titleKey(selected)),editing=existing&&!existing.placeholder;
    target.value=existing?.reference||existing?.target||match?.title||'';label.value=existing?.alias||(existing?'':selected);
    dialog.querySelector('h2').textContent=editing?'Edit note link':'Link a note';dialog.querySelector('[data-link-save]').textContent=editing?'Save link':'Insert link';
    dialog.classList.toggle('is-compact',!!options.compact);dialog.style.removeProperty('left');dialog.style.removeProperty('top');anchor={element:options.anchorElement,rect:options.anchorRect};
    error.hidden = true; updateHint();
    if (!dialog.open) dialog.showModal();
    positionCompact();const focus=editing&&!options.compact?label:target;focus.focus({preventScroll:true});
    if(options.compact)focus.setSelectionRange(focus.value.length,focus.value.length);else focus.select();return true;
  }
  return {open,close,get isOpen(){return dialog.open;},dispose(){disposed=true;operation++;events.abort();dialog.close();dialog.remove();}};
}

/** Select an existing note without editing a source string. The ordinary link
 * workflow above keeps its established source/selection transaction, while
 * drawings can retain a stable note identity across renames and duplicate
 * titles. Opening the picker grants no permission to create or modify a note. */
export function createNoteTargetChooser({root,getNotes,getVaultToken=()=>null}={}){
  if(!root?.ownerDocument||typeof getNotes!=='function')throw new TypeError('The note chooser needs a root element and note collection.');
  const doc=root.ownerDocument,events=new AbortController(),id='axiom-note-target-'+ ++serial,dialog=doc.createElement('dialog');
  if(!doc.querySelector('link[href$="link-workflow.css"]')){const sheet=doc.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./link-workflow.css',import.meta.url).href;doc.head.append(sheet);}
  dialog.className='link-workflow-dialog drawing-note-picker';dialog.setAttribute('aria-labelledby',id+'-heading');
  dialog.innerHTML=`<form class="lw-form"><div class="lw-heading"><h2 id="${id}-heading">Link a mathematical label</h2><button type="button" data-target-close class="lw-close" aria-label="Close note chooser">×</button></div><p class="lw-intro">Choose a note to open from this label. Its LaTeX rendering context stays the same.</p><label for="${id}-search">Find a note</label><input id="${id}-search" data-target-search maxlength="200" autocomplete="off" placeholder="Search notes in this vault" aria-autocomplete="list" aria-controls="${id}-results" aria-expanded="false"><div id="${id}-results" class="lw-results" role="listbox" aria-label="Notes in this vault"></div><p class="lw-target-hint"></p><p class="lw-error" role="alert" hidden></p><div class="lw-actions"><button type="button" data-target-close class="button">Cancel</button><button type="submit" class="primary-button">Link selected note</button></div></form>`;
  root.append(dialog);const search=dialog.querySelector('[data-target-search]'),results=dialog.querySelector('.lw-results'),hint=dialog.querySelector('.lw-target-hint'),error=dialog.querySelector('.lw-error');
  let disposed=false,pending=null,chosenId=null,choices=[],choice=-1,returnFocus=null;
  const notes=()=>{const all=getNotes();return Array.isArray(all)?all:[];};
  const valid=()=>!!pending&&getVaultToken()===pending.vaultToken&&(!pending.isCurrent||pending.isCurrent());
  function draw(){
    results.replaceChildren(...choices.map((note,index)=>{const button=doc.createElement('button');button.type='button';button.tabIndex=-1;button.id=id+'-option-'+index;button.setAttribute('role','option');button.setAttribute('aria-selected',String(index===choice));button.dataset.targetChoice=String(index);button.textContent=note.title;button.title=String(note.title)+' · '+String(note.kind||'note')+' · '+String(note.id);return button;}));
    results.hidden=!choices.length;search.setAttribute('aria-expanded',String(!!choices.length));if(choice>=0)search.setAttribute('aria-activedescendant',id+'-option-'+choice);else search.removeAttribute('aria-activedescendant');
  }
  function refresh(){choices=matchingLinkNotes(notes(),search.value);choice=-1;draw();const chosen=chosenId?notes().find(note=>note.id===chosenId):null;hint.textContent=chosen?'Selected: '+chosen.title:choices.length?'Choose an existing note. This link follows the note if its title changes.':'No matching notes in this vault.';}
  function finish(value){
    const request=pending;pending=null;chosenId=null;if(dialog.open)dialog.close();
    if(request)request.resolve(value);if(!disposed&&returnFocus?.isConnected)returnFocus.focus({preventScroll:true});returnFocus=null;
  }
  function select(index){const selected=choices[index];if(!selected)return;chosenId=selected.id;search.value=selected.title;refresh();choice=choices.findIndex(note=>note.id===chosenId);draw();error.hidden=true;}
  for(const button of dialog.querySelectorAll('[data-target-close]'))button.addEventListener('click',()=>finish(null),{signal:events.signal});
  search.addEventListener('input',()=>{chosenId=null;error.hidden=true;refresh();},{signal:events.signal});
  search.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if((event.key==='ArrowDown'||event.key==='ArrowUp')&&choices.length){event.preventDefault();choice=(choice+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length;draw();results.children[choice]?.scrollIntoView({block:'nearest'});}
    else if(event.key==='Enter'&&choice>=0){event.preventDefault();select(choice);dialog.querySelector('[type="submit"]').focus({preventScroll:true});}
  },{signal:events.signal});
  results.addEventListener('pointerdown',event=>{const button=event.target.closest('[data-target-choice]');if(!button)return;event.preventDefault();select(Number(button.dataset.targetChoice));},{signal:events.signal});
  dialog.querySelector('form').addEventListener('submit',event=>{
    event.preventDefault();error.hidden=true;
    try{
      if(!valid())throw new Error('The drawing or vault changed while the note chooser was open. Cancel and choose the note again.');
      const all=notes(),exact=all.filter(note=>titleKey(note.title)===titleKey(search.value));
      const selected=chosenId?all.find(note=>note.id===chosenId):exact.length===1?exact[0]:null;
      if(!selected)throw new Error(chosenId?'The selected note is no longer in this vault. Choose another note.':exact.length>1?'Several notes have this title. Choose the intended note in the results.':'Choose an existing note from the results.');
      finish({id:selected.id,title:selected.title});
    }catch(failure){error.textContent=failure.message||'The note could not be selected.';error.hidden=false;}
  },{signal:events.signal});
  dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);},{signal:events.signal});
  dialog.addEventListener('close',()=>{if(pending)finish(null);},{signal:events.signal});
  dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const box=dialog.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)finish(null);},{signal:events.signal});
  function open({selectedId=null,isCurrent}={}){
    if(disposed)return Promise.resolve(null);if(pending)finish(null);
    returnFocus=doc.activeElement;const selected=notes().find(note=>note.id===selectedId);chosenId=selected?.id||null;search.value=selected?.title||'';error.hidden=true;
    const promise=new Promise(resolve=>{pending={resolve,vaultToken:getVaultToken(),isCurrent};});refresh();dialog.showModal();search.focus({preventScroll:true});search.select();return promise;
  }
  return {open,close:()=>finish(null),get isOpen(){return dialog.open;},dispose(){if(disposed)return;disposed=true;finish(null);events.abort();dialog.remove();}};
}
