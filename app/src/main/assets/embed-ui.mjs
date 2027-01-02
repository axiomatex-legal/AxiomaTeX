import {createEmbedResolver,embedRanges,embedAnchors,embedContextMatches,makeEmbedReference,EMBED_LIMITS} from './embed-model.mjs';

let serial=0;
function style(doc){if(doc.querySelector('link[data-axiom-embed-style]'))return;const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./embed.css',import.meta.url).href;link.dataset.axiomEmbedStyle='';doc.head.append(link);}
const normalize=value=>String(value||'').normalize('NFC').trim().toLocaleLowerCase();
const explicitAlias=reference=>reference?.source?.slice(0,reference.source.indexOf(']]')).includes('|')?reference.alias||'':'';
const sanitizeAlias=value=>String(value??'').normalize('NFC').replace(/[\[\]|\r\n\\{}%$]/g,' ').replace(/\s+/g,' ').trim().slice(0,500);

/** The content host is deliberately read-only. The editor may mount its own
 * static LaTeX renderer here; editing always returns to the original reference. */
export function createEmbedCard(doc, {reference,resolved,rendered,onOpen,onEdit,onSource,onImport,onRename,pendingText,previewLimit=EMBED_LIMITS.preview}={}){
  style(doc);const element=doc.createElement('section'),header=doc.createElement('header'),title=doc.createElement('strong'),titleInput=doc.createElement('input'),status=doc.createElement('button'),actions=doc.createElement('div'),renameButton=doc.createElement('button'),open=doc.createElement('button'),edit=doc.createElement('button'),sourceButton=doc.createElement('button'),importButton=doc.createElement('button'),content=doc.createElement('div');
  element.className='embed-card';element.contentEditable='false';element.setAttribute('role','group');header.className='embed-header';title.className='embed-title';title.tabIndex=0;title.setAttribute('role','button');title.title='Click to edit embed name';titleInput.type='text';titleInput.className='embed-title-input';titleInput.maxLength=500;titleInput.placeholder='Embed name';titleInput.setAttribute('aria-label','Edit embed name');titleInput.dataset.embedAction='rename-input';titleInput.hidden=true;status.type='button';status.className='embed-status';status.dataset.embedAction='pdf';status.title='Change Heading & PDF inclusion';actions.className='embed-actions';content.className='embed-content';content.setAttribute('aria-label','Read-only embedded content');
  renameButton.type=open.type=edit.type=sourceButton.type=importButton.type='button';renameButton.textContent='Rename';open.textContent='Open source';edit.textContent='Heading & PDF';sourceButton.textContent='Edit reference';importButton.textContent='Import file';renameButton.title='Edit embed name in Live mode';open.title='Open source note';edit.title='Edit heading & PDF inclusion';sourceButton.title='Edit raw embed reference';importButton.title='Import missing file';renameButton.dataset.embedAction='rename';open.dataset.embedAction='open';edit.dataset.embedAction='edit';sourceButton.dataset.embedAction='source';importButton.dataset.embedAction='import';actions.append(renameButton,open,edit,sourceButton,importButton);header.append(title,titleInput,status,actions);element.append(header,content);
  let currentReference=reference,currentResolved=resolved,disposed=false,renaming=false;
  function currentLabel(){const ref=currentReference||{},value=currentResolved||{};return value.label||ref.reference||ref.target||'Choose a source';}
  function startRename(event){
    if(disposed||renaming)return;
    if(event){event.preventDefault();event.stopPropagation();}
    renaming=true;
    const ref=currentReference||{},display=explicitAlias(ref),label=currentLabel();
    titleInput.value=display||sanitizeAlias(label);
    title.hidden=true;titleInput.hidden=false;
    titleInput.focus?.({preventScroll:true});titleInput.select?.();
  }
  function cancelRename(){
    if(!renaming)return;
    renaming=false;titleInput.hidden=true;title.hidden=false;
  }
  function commitRename(){
    if(!renaming||disposed)return;
    renaming=false;
    const nextAlias=sanitizeAlias(titleInput.value);
    titleInput.hidden=true;title.hidden=false;
    const prevCurrentRef=currentReference,ref=currentReference||{},prevAlias=explicitAlias(ref),label=currentLabel();
    if(nextAlias===(prevAlias||sanitizeAlias(label))&&!prevAlias)return;
    if(nextAlias===prevAlias)return;
    const rawRef=typeof ref.reference==='string'?ref.reference.trim():'';
    const target=rawRef||ref.target||'',selector=rawRef?'':(ref.target?(ref.fragment||''):'');
    const nextPdf=ref.pdf==='include'||ref.pdf==='omit'?ref.pdf:'pending';
    let nextRef={...ref,alias:nextAlias},nextSource=null;
    if(target){
      try{
        nextSource=makeEmbedReference({target,selector,alias:nextAlias,pdf:nextPdf,allowPending:true});
        const refEnd=(ref.start??0)+nextSource.indexOf(']]')+2;
        nextRef={...ref,alias:nextAlias,pdf:nextPdf,source:nextSource,end:(ref.start??0)+nextSource.length,referenceEnd:refEnd};
      }catch{
        if(typeof onRename!=='function')return;
      }
    }
    if(typeof onRename==='function'){
      const accepted=onRename(nextAlias,ref,currentResolved);
      if(accepted===false||disposed||currentReference!==prevCurrentRef)return;
    }
    currentReference=nextRef;
    if(nextSource!==null){
      element.dataset.embedSource=nextSource;element.dataset.embedEnd=String(nextRef.end);element.dataset.embedPdf=nextPdf;
    }
    title.textContent=nextAlias||label;
    title.title=nextAlias&&normalize(nextAlias)!==normalize(label)?`${nextAlias} (${label}) · Click to edit embed name`:'Click to edit embed name';
  }
  title.addEventListener('click',startRename);
  title.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key==='F2'||event.key===' '){startRename(event);}});
  renameButton.addEventListener('click',startRename);
  titleInput.addEventListener('click',event=>event.stopPropagation());
  titleInput.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.key==='Enter'){event.preventDefault();commitRename();}
    else if(event.key==='Escape'){event.preventDefault();cancelRename();}
  });
  titleInput.addEventListener('blur',()=>commitRename());
  status.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();onEdit?.(currentReference,currentResolved);});
  open.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();onOpen?.(currentResolved,currentReference);});
  edit.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();onEdit?.(currentReference,currentResolved);});
  sourceButton.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();onSource?.(currentReference,currentResolved);});
  importButton.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();onImport?.(currentReference,currentResolved);});
  function update(next={}){
    if(disposed)return;if(next.reference)currentReference=next.reference;if(next.resolved)currentResolved=next.resolved;
    const ref=currentReference||{},value=currentResolved||{},label=value.label||ref.reference||ref.target||'Choose a source';
    element.dataset.embedSource=ref.source||'';element.dataset.embedStart=String(ref.start??0);element.dataset.embedEnd=String(ref.end??ref.start??0);element.dataset.embedKind=value.kind||'unresolved';element.dataset.embedPdf=ref.pdf||'pending';element.classList.toggle('is-unresolved',!value.ok);element.setAttribute('aria-label','Embedded '+label);
    const display=explicitAlias(ref);title.textContent=display||label;title.title=display&&normalize(display)!==normalize(label)?`${display} (${label}) · Click to edit embed name`:'Click to edit embed name';status.textContent=ref.pdf==='include'?'Included in PDF':ref.pdf==='omit'?'Live only':'PDF choice needed';status.dataset.pdf=ref.pdf||'pending';
    open.hidden=!value.noteId||typeof onOpen!=='function';edit.hidden=typeof onEdit!=='function';sourceButton.hidden=typeof onSource!=='function';importButton.hidden=value.code!=='missing-file'||typeof onImport!=='function';
    if(!next.preserveContent){content.replaceChildren();if(!value.ok){const message=doc.createElement('p');message.className='embed-message';message.textContent=value.message||'Choose a note or imported file to preview its current content.';content.append(message);}else if(value.kind==='note'){const fallback=doc.createElement('pre');fallback.className='embed-source-preview';fallback.textContent=String(value.source||'').slice(0,previewLimit);content.append(fallback);if(String(value.source||'').length>previewLimit){const more=doc.createElement('p');more.className='embed-message';more.textContent='Preview shortened. Open the source to read the full content.';content.append(more);}}else{const message=doc.createElement('p');message.className='embed-message';message.textContent=value.kind==='pdf'?'PDF page '+value.page:'Image attachment';content.append(message);}}
    if(next.rendered){content.replaceChildren(next.rendered);}else if(next.pendingText){const message=doc.createElement('p');message.className='embed-message';message.textContent=next.pendingText;content.replaceChildren(message);}
    return element;
  }
  element.embedContent=content;element.embedHeader=header;element.embedTitle=title;element.embedTitleInput=titleInput;element.startEmbedRename=startRename;element.commitEmbedRename=commitRename;element.updateEmbed=update;element.disposeEmbed=()=>{disposed=true;element.remove();};update({rendered,pendingText});return element;
}

/** PDF radios have no initial selection for a new/imported pending reference.
 * A captured identity/source prevents delayed insertion into a different pane. */
export function createEmbedWorkflow({root,getContext,getNotes,getAttachments=()=>[],replaceSource,restoreSelection,importFile}={}){
  const doc=root.ownerDocument,win=doc.defaultView,id='axiom-embed-'+ ++serial,events=new AbortController();style(doc);
  const dialog=doc.createElement('dialog');dialog.className='embed-dialog';dialog.setAttribute('aria-labelledby',id+'-heading');
  dialog.innerHTML=`<form class="embed-form"><div class="embed-dialog-heading"><h2 id="${id}-heading">Embed current content</h2><button type="button" data-embed-close aria-label="Close embed editor">×</button></div>
    <p class="embed-help">Embed a note, one section or block, or an imported image or PDF. Its Live preview follows the source.</p>
    <label for="${id}-target">Source note or file</label><input id="${id}-target" data-embed-target autocomplete="off" maxlength="2000" placeholder="Search this vault" aria-autocomplete="list" aria-controls="${id}-results" aria-expanded="false" required>
    <div id="${id}-results" class="embed-results" role="listbox" aria-label="Sources in this vault" hidden></div>
    <div class="embed-import-row" ${typeof importFile==='function'?'':'hidden'}><button type="button" data-embed-import>Import a file…</button><span class="embed-help">PNG, JPEG or PDF</span><input type="file" data-embed-file accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf" hidden></div>
    <div class="embed-section-header"><label for="${id}-section">Content to embed (section, theorem/statement, block, or selection)</label><button type="button" class="embed-picker-toggle" data-embed-toggle-picker hidden>Select specific text…</button></div>
    <select id="${id}-section" data-embed-section><option value="">Whole note</option></select>
    <div class="embed-selection-picker" data-embed-picker hidden>
      <p class="embed-help">Highlight any specific passage, equation, or part in the source note below to embed only that exact selection:</p>
      <textarea class="embed-source-picker" data-embed-source-picker readonly rows="5" spellcheck="false" aria-label="Target note text for custom selection"></textarea>
      <div class="embed-picker-bar"><span class="embed-picker-status" data-embed-picker-status>Highlight text above to embed a custom selection.</span><button type="button" data-embed-use-selection>Use highlighted selection</button></div>
    </div>
    <label for="${id}-alias">Heading / display label <span class="embed-help">(optional)</span></label><input id="${id}-alias" data-embed-alias autocomplete="off" maxlength="500" placeholder="Use the source title"><p class="embed-help">This heading appears in Live and is underlined above included PDF content. The reference still points to the same source.</p>
    <p class="embed-hint" role="status" aria-live="polite"></p>
    <fieldset><legend>Include this content in the PDF?</legend><label class="embed-radio"><input type="radio" name="${id}-pdf" value="include" data-embed-pdf> Yes, include it with an underlined heading</label><label class="embed-radio"><input type="radio" name="${id}-pdf" value="omit" data-embed-pdf> No, show it only in Live</label></fieldset>
    <p class="embed-help">Your choice is saved beside the reference in Source and can be changed later.</p><p class="embed-error" role="alert" hidden></p>
    <div class="embed-dialog-actions"><button type="button" data-embed-close class="button">Cancel</button><button type="submit" class="primary-button" data-embed-save>Insert embed</button></div></form>`;
  root.append(dialog);const target=dialog.querySelector('[data-embed-target]'),selector=dialog.querySelector('[data-embed-section]'),alias=dialog.querySelector('[data-embed-alias]'),results=dialog.querySelector('.embed-results'),hint=dialog.querySelector('.embed-hint'),error=dialog.querySelector('.embed-error');
  const pickerToggle=dialog.querySelector('[data-embed-toggle-picker]'),pickerBox=dialog.querySelector('[data-embed-picker]'),sourcePicker=dialog.querySelector('[data-embed-source-picker]'),pickerStatus=dialog.querySelector('[data-embed-picker-status]'),useSelectionBtn=dialog.querySelector('[data-embed-use-selection]');
  let captured=null,range=null,returning=null,resolver=null,choices=[],choice=-1,disposed=false,busy=false,anchor=null,operation=0,selfTarget=false;
  const context=()=>getContext?.();
  function currentReference(){
    const rawTarget=target.value.trim();
    const sel=selector.value==='__custom_picker__'?'':selector.value;
    if(!sel)return rawTarget;
    if(rawTarget.includes('#')){
      const check=resolver?.resolve(rawTarget,{fromNoteId:captured?.noteId});
      if(check?.selector){
        const baseTarget=check.reference?.target??rawTarget.slice(0,rawTarget.indexOf('#'));
        return baseTarget+sel;
      }
    }
    return rawTarget+sel;
  }
  function ensureCustomSelectionOption(selFrag){
    if(!selFrag||!/^#(?:selection|excerpt|lines)=/i.test(selFrag))return;
    let opt=[...selector.options].find(o=>o.value===selFrag);
    if(!opt){
      opt=doc.createElement('option');opt.value=selFrag;
      const customOpt=[...selector.options].find(o=>o.value==='__custom_picker__');
      if(customOpt)selector.insertBefore(opt,customOpt);else selector.append(opt);
    }
    const m=/^#(?:selection|excerpt)=(\d+)-(\d+)$/i.exec(selFrag);
    opt.textContent=m?`Custom selection (${Number(m[2])-Number(m[1])} chars · ${m[1]}–${m[2]})`:`Custom selection (${selFrag.slice(1)})`;
  }
  function applyHighlightedSelection(){
    const s=sourcePicker.selectionStart,e=sourcePicker.selectionEnd;
    if(!Number.isInteger(s)||!Number.isInteger(e)||e<=s)return false;
    const selFrag=`#selection=${s}-${e}`;
    ensureCustomSelectionOption(selFrag);
    selector.value=selFrag;
    pickerStatus.textContent=`Selected ${e-s} characters (offsets ${s}–${e})`;
    updateHint(false);
    return true;
  }
  function drawChoices(){results.replaceChildren(...choices.map((value,index)=>{const button=doc.createElement('button');button.type='button';button.tabIndex=-1;button.id=id+'-choice-'+index;button.dataset.embedChoice=String(index);button.setAttribute('role','option');button.setAttribute('aria-selected',String(index===choice));button.textContent=value.label;return button;}));results.hidden=!choices.length;target.setAttribute('aria-expanded',String(!!choices.length));if(choice>=0)target.setAttribute('aria-activedescendant',id+'-choice-'+choice);else target.removeAttribute('aria-activedescendant');}
  function updateHint(refreshSections=false){
    resolver=createEmbedResolver({notes:getNotes?.()||[],attachments:getAttachments?.()||[]});
    const rawTarget=target.value.trim(),query=normalize(target.value);
    const isSelfMode=!rawTarget&&(selfTarget||selector.value.startsWith('#'));
    let found=resolver.resolve(target.value,{fromNoteId:captured?.noteId});
    if(isSelfMode){
      const currentNote=captured?.noteId?resolver.note(captured.noteId):null;
      if(currentNote)found={ok:true,kind:'note',note:currentNote,noteId:currentNote.id};
    }
    if(refreshSections){const previous=selector.value;selector.replaceChildren();const add=(value,label)=>{const option=doc.createElement('option');option.value=value;option.textContent=label;selector.append(option);};
      add('',found.kind==='pdf'?'Page 1':found.kind==='image'?'Whole image':'Whole note');
      if(found.kind==='note'){
        for(const item of embedAnchors(found.note)){
          if(item.kind==='block')add('#^'+item.id,'Block '+item.title);
          else if(item.kind==='statement')add('#'+item.id,item.uiLabel||item.title);
          else add('#'+item.id,(item.categoryLabel||'Heading')+': '+item.title);
        }
        add('__custom_picker__','Custom text selection…');
        if(previous&&/^#(?:selection|excerpt|lines)=/i.test(previous))ensureCustomSelectionOption(previous);
        sourcePicker.value=String(found.note.source||'');
        pickerToggle.hidden=false;
      }else{
        sourcePicker.value='';pickerToggle.hidden=true;pickerBox.hidden=true;
      }
      if(found.kind==='pdf')for(let page=2;page<=Math.min(1000,found.note.pdfDocument?.pageCount||1);page++)add('#page='+page,'Page '+page);
      const matchedOpt=previous&&[...selector.options].find(option=>normalize(option.value)===normalize(previous));
      if(matchedOpt)selector.value=matchedOpt.value;
      selector.disabled=selector.options.length<=1;
    }
    target.required=!(selector.value&&selector.value.startsWith('#'));
    const rows=[...resolver.notes().filter(note=>note.kind!=='beamer').map(note=>({target:note.title,label:note.title+(note.kind==='pdf'?' · PDF':'')})),...resolver.attachments().map(asset=>({target:asset.path,label:asset.title||asset.path}))];
    choices=rows.filter(row=>!query||normalize(row.target).includes(query)||normalize(row.label).includes(query)).sort((a,b)=>Number(!normalize(a.target).startsWith(query))-Number(!normalize(b.target).startsWith(query))||a.label.localeCompare(b.label)).slice(0,7);choice=-1;drawChoices();
    const ref=currentReference(),resolved=resolver.resolve(ref,{fromNoteId:captured?.noteId});
    hint.textContent=!ref?'Choose a source from this vault.':resolved.ok?'Preview: '+resolved.label+(resolved.noteId===captured?.noteId?' · recursive references are limited.':''):resolved.message;
    hint.classList.toggle('is-error',!!ref&&!resolved.ok);return resolved;
  }
  function selectChoice(index){const selected=choices[index];if(!selected)return;selfTarget=false;target.value=selected.target;selector.value='';updateHint(true);results.hidden=true;target.setAttribute('aria-expanded','false');selector.disabled?alias.focus({preventScroll:true}):selector.focus({preventScroll:true});}
  const close=()=>{if(!busy&&dialog.open)dialog.close();};
  for(const button of dialog.querySelectorAll('[data-embed-close]'))button.addEventListener('click',close,{signal:events.signal});
  target.addEventListener('input',()=>{selfTarget=false;updateHint(true);},{signal:events.signal});
  selector.addEventListener('change',()=>{
    if(selector.value==='__custom_picker__'){pickerBox.hidden=false;sourcePicker.focus({preventScroll:true});}
    updateHint();
  },{signal:events.signal});
  pickerToggle.addEventListener('click',()=>{
    pickerBox.hidden=!pickerBox.hidden;
    if(!pickerBox.hidden)sourcePicker.focus({preventScroll:true});
  },{signal:events.signal});
  for(const ev of ['select','mouseup','keyup'])sourcePicker.addEventListener(ev,()=>{if(sourcePicker.selectionEnd>sourcePicker.selectionStart)applyHighlightedSelection();},{signal:events.signal});
  useSelectionBtn.addEventListener('click',()=>{if(!applyHighlightedSelection())pickerStatus.textContent='Highlight a passage in the text box above first.';},{signal:events.signal});
  target.addEventListener('keydown',event=>{if(event.isComposing||busy)return;if((event.key==='ArrowDown'||event.key==='ArrowUp')&&choices.length){event.preventDefault();choice=(choice+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length;drawChoices();results.children[choice]?.scrollIntoView({block:'nearest'});}else if(event.key==='Enter'&&choice>=0){event.preventDefault();selectChoice(choice);}},{signal:events.signal});
  results.addEventListener('pointerdown',event=>{const item=event.target.closest('[data-embed-choice]');if(item){event.preventDefault();selectChoice(Number(item.dataset.embedChoice));}},{signal:events.signal});
  const fileInput=dialog.querySelector('[data-embed-file]');dialog.querySelector('[data-embed-import]').addEventListener('click',()=>{if(!busy&&captured)fileInput.click();},{signal:events.signal});
  fileInput.addEventListener('change',async()=>{const file=fileInput.files?.[0];fileInput.value='';if(!file||busy||!captured||typeof importFile!=='function')return;const importing={...captured},ticket=++operation;error.hidden=true;setBusy(true);hint.textContent='Importing '+file.name+'…';try{if(!embedContextMatches(importing,context()))throw Error('The note changed. Close this chooser before importing a file.');const result=await importFile(file,importing);if(disposed||ticket!==operation)return;if(!embedContextMatches(importing,context()))throw Error('The note changed during import. Open the embed chooser again to use the imported file.');if(!result?.target)throw Error('The file was not imported.');target.value=result.target;selector.value='';for(const radio of dialog.querySelectorAll('[data-embed-pdf]'))radio.checked=false;setBusy(false);updateHint(true);results.hidden=true;target.setAttribute('aria-expanded','false');dialog.querySelector('[data-embed-pdf]').focus({preventScroll:true});}catch(failure){if(!disposed&&ticket===operation){setBusy(false);error.textContent=failure.message||'The file could not be imported.';error.hidden=false;}}},{signal:events.signal});
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();},{signal:events.signal});
  dialog.addEventListener('close',()=>{if(disposed||dialog.open)return;if(returning&&embedContextMatches(captured,context()))restoreSelection?.(returning);captured=range=returning=anchor=null;selfTarget=false;operation++;},{signal:events.signal});
  dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const bounds=dialog.getBoundingClientRect();if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)close();},{signal:events.signal});
  function setBusy(value){busy=!!value;dialog.toggleAttribute('aria-busy',busy);for(const control of dialog.querySelectorAll('input,button,select'))control.disabled=busy;if(!busy)selector.disabled=selector.options.length<=1;}
  dialog.querySelector('form').addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!captured||!range)return;const ticket=++operation;error.hidden=true;
    try{
      if(!embedContextMatches(captured,context()))throw Error('The note changed while this chooser was open. Close it and choose the embed again.');
      const pdf=dialog.querySelector('[data-embed-pdf]:checked')?.value;if(!pdf)throw Error('Choose Yes or No for PDF inclusion before inserting this embed.');
      const resolved=updateHint();if(!resolved.ok)throw Error(resolved.message);
      const reference=currentReference(),text=makeEmbedReference({target:reference,alias:alias.value,pdf});setBusy(true);const inserted=await replaceSource({...range},text,captured);
      if(disposed||ticket!==operation)return;if(!inserted)throw Error('The embed could not be inserted. Your current note is kept.');
      const latest=context();if(captured.noteId!==latest?.noteId||(captured.frameId??null)!==(latest?.frameId??null)||captured.vaultToken!==latest?.vaultToken){returning=null;setBusy(false);close();return;}
      captured={...captured,source:latest.source};returning=inserted.selection||{start:range.start+text.length,end:range.start+text.length};setBusy(false);close();
    }catch(failure){if(!disposed&&ticket===operation){setBusy(false);error.textContent=failure.message||'The embed could not be inserted.';error.hidden=false;}}
  },{signal:events.signal});
  function position(){if(!dialog.open||!dialog.classList.contains('is-compact'))return;const rect=anchor?.rect||anchor?.element?.getBoundingClientRect();if(!rect)return;const pad=10,width=dialog.offsetWidth,height=dialog.offsetHeight;dialog.style.left=Math.max(pad,Math.min(win.innerWidth-width-pad,rect.left))+'px';dialog.style.top=Math.max(pad,Math.min(win.innerHeight-height-pad,rect.bottom+5))+'px';}
  win.addEventListener('resize',position,{signal:events.signal});
  function open(candidate,options={}){
    if(disposed||busy)return false;const current=context();if(!current||options.context&&!embedContextMatches(options.context,current))return false;
    captured={...current,source:String(current.source??''),selection:current.selection?{...current.selection}:null};const selection=captured.selection||{start:captured.source.length,end:captured.source.length};const refs=embedRanges(captured.source);
    let existing=candidate?refs.find(ref=>ref.start===candidate.start&&(ref.end===candidate.end||ref.referenceEnd===candidate.end)):refs.find(ref=>selection.start>=ref.start&&selection.end<=ref.end&&selection.start<ref.end);
    if(candidate&&!existing){const slice=captured.source.slice(candidate.start,candidate.end);if(!candidate.placeholder||!/^!\[\[[ \t]*\]\]$/.test(slice)||candidate.source&&candidate.source!==slice){captured=null;return false;}existing={...candidate,source:slice,pdf:'pending'};}
    range=existing?{start:existing.start,end:existing.end}:{...selection};returning={...selection};
    const selected=captured.source.slice(selection.start,selection.end).trim(),notesList=getNotes?.()||[],matched=notesList.find(note=>normalize(note.title)===normalize(selected));
    const initResolver=existing?.reference?createEmbedResolver({notes:notesList,attachments:getAttachments?.()||[]}):null;
    const initResolved=initResolver?initResolver.resolve(existing,{fromNoteId:captured.noteId}):null;
    const resolvedTarget=initResolved?.reference?.target;
    const resolvedFragment=initResolved?.ok?(initResolved.selector||''):(initResolved?.reference?.fragment||'');
    const exactLegacyTitle=Boolean(existing?.reference&&notesList.some(note=>normalize(note.title)===normalize(existing.reference)));
    selfTarget=Boolean(existing&&!(resolvedTarget??existing.target)&&(resolvedFragment||existing.fragment)&&!exactLegacyTitle);
    target.value=existing?(exactLegacyTitle?existing.reference:(resolvedTarget??existing.target??'')):(matched?.title||'');alias.value=explicitAlias(existing);selector.replaceChildren();const initial=doc.createElement('option');initial.value=exactLegacyTitle?'':(resolvedFragment||(existing?.fragment||''));initial.textContent=initial.value;selector.append(initial);selector.value=initial.value;
    for(const radio of dialog.querySelectorAll('[data-embed-pdf]'))radio.checked=radio.value===existing?.pdf;
    const editing=!!existing&&!existing.placeholder;dialog.querySelector('h2').textContent=editing?'Edit embedded content':'Embed current content';dialog.querySelector('[data-embed-save]').textContent=editing?'Save embed':'Insert embed';error.hidden=true;updateHint(true);
    if(!selfTarget&&!initResolved?.ok&&initResolved?.code!=='missing-anchor'&&initResolved?.code!=='pdf-page'&&existing?.fragment&&!selector.value){target.value=(existing.reference||existing.target);updateHint(true);}
    dialog.classList.toggle('is-compact',!!options.compact);dialog.style.removeProperty('left');dialog.style.removeProperty('top');anchor={rect:options.anchorRect,element:options.anchorElement};if(!dialog.open)dialog.showModal();position();target.focus({preventScroll:true});target.select();return true;
  }
  return {open,close,dialog,get isOpen(){return dialog.open;},dispose(){disposed=true;operation++;events.abort();dialog.close();dialog.remove();}};
}
