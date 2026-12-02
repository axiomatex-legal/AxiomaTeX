import {defaultShortcuts,normalizeShortcuts,visibleShortcuts,validateShortcut,shortcutInsertion,footnoteInsertion,shortcutContextMatches,MAX_SHORTCUTS,CURSOR_MARKER,SELECTION_MARKER} from './snippets.mjs';
import {wireHoverIntent} from './toolbar-hover-menus.mjs';

let serial=0;
function loadStyles() {
  if(document.querySelector('link[data-shortcut-manager-styles]'))return;
  const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./shortcut-manager.css',import.meta.url).href;link.dataset.shortcutManagerStyles='';document.head.append(link);
}
function button(label,title,action) {const node=document.createElement('button');node.type='button';node.textContent=label;if(title)node.title=title;node.addEventListener('click',action);return node;}

/** Owns just the LaTeX shortcut group, leaving Image, Undo, Redo and English
 * buttons intact. Configurations are vault-wide, including Beamer frame stores.
 * applyInsertion receives the captured source identity and a relative selection
 * plan; the pane remains responsible for validating/replacing that source. */
export function createShortcutManager({root,toolbar,store,paneId,isBeamer=false,getContext,applyInsertion,restoreSelection,onLink,onError=()=>{}}) {
  loadStyles();
  const id='shortcuts-'+(++serial),events=new AbortController();
  let destroyed=false,captured=null,captureClearTimer=0,footnoteContext=null,draft=null,editingId=null,baseline='',observed='',managerVaultToken=null;
  toolbar=toolbar||root.querySelector('.formula-tools');
  toolbar.querySelectorAll('[data-insert],.latex-extra-tools').forEach(node=>node.remove());
  toolbar.classList.add('custom-shortcut-toolbar');
  const host=document.createElement('div');host.className='shortcut-toolbar-group';
  const primary=document.createElement('div');primary.className='shortcut-primary';primary.setAttribute('aria-label','Favorite LaTeX shortcuts');
  const more=button('More ▾','All LaTeX shortcuts and customization',()=>openMore());more.className='shortcut-more';more.setAttribute('aria-haspopup','true');more.setAttribute('aria-expanded','false');more.setAttribute('aria-controls',id+'-more');
  host.append(primary,more);toolbar.prepend(host);
  const menu=document.createElement('div');menu.className='shortcut-menu';menu.id=id+'-more';menu.setAttribute('popover','auto');
  const menuTitle=document.createElement('strong');menuTitle.textContent='LaTeX shortcuts';
  const menuItems=document.createElement('div');menuItems.className='shortcut-menu-items';
  const manage=button('Customize shortcuts…','Add, edit, hide or restore LaTeX shortcuts',()=>{closeMore();openManager();});manage.className='shortcut-manage';
  menu.append(menuTitle,menuItems,manage);root.append(menu);

  const dialog=document.createElement('dialog');dialog.className='shortcut-manager-dialog';dialog.setAttribute('aria-labelledby',id+'-heading');
  dialog.innerHTML=`<form class="shortcut-manager-form">
    <header><h2 id="${id}-heading">LaTeX shortcuts</h2><button type="button" data-shortcut-close aria-label="Close shortcut customization">×</button></header>
    <p class="shortcut-dialog-intro">Shortcuts are shared by Notes and Beamer in this vault. Keep favorites on the toolbar; find the rest under More.</p>
    <div class="shortcut-manager-grid"><section class="shortcut-library" aria-label="Saved shortcuts"><div data-shortcut-list></div><button type="button" data-shortcut-add>+ Add shortcut</button><button type="button" data-shortcut-reset>Restore all defaults</button></section>
    <section class="shortcut-editor" aria-label="Edit shortcut">
      <div class="shortcut-fields-pair"><label>Button label<input data-shortcut-label maxlength="48" required></label><label>Location<select data-shortcut-placement><option value="primary">Favorite on toolbar</option><option value="more">More menu</option><option value="hidden">Hidden</option></select></label></div>
      <label>Tooltip<input data-shortcut-title maxlength="240"></label>
      <div class="shortcut-fields-pair"><label>Available in<select data-shortcut-scope><option value="all">Notes and Beamer</option><option value="notes">Notes only</option><option value="beamer">Beamer only</option></select></label><label>Insertion type<select data-shortcut-kind><option value="wrapper">Opening / closing wrapper</option><option value="environment">LaTeX environment</option><option value="template">Template with markers</option><option value="action" disabled>Built-in dialog</option></select></label></div>
      <div data-shortcut-action-hint hidden class="shortcut-help">This button opens its built-in dialog. Its label, tooltip and location can be changed.</div>
      <div data-shortcut-environment-fields hidden><label>Environment name<input data-shortcut-environment placeholder="equation*" maxlength="100" spellcheck="false"></label><p class="shortcut-help">Adds matching begin/end commands with an empty indented line between them. A selection is placed on that line.</p></div>
      <div data-shortcut-wrapper-fields><label>Opening syntax<textarea data-shortcut-before rows="3" spellcheck="false" maxlength="8000"></textarea></label><label>Closing syntax<textarea data-shortcut-after rows="3" spellcheck="false" maxlength="8000"></textarea></label>
      <label>Cursor when nothing is selected<select data-shortcut-cursor-choice><option value="inside">After opening syntax</option><option value="start">Start of insertion</option><option value="end">End of insertion</option><option value="custom">Custom character position</option></select></label><label data-shortcut-cursor-field hidden>Character position (starting at 0)<input type="number" data-shortcut-cursor min="0" step="1"></label><p class="shortcut-help">A selection is wrapped exactly and stays selected. Empty insertions place the cursor as specified above.</p></div>
      <div data-shortcut-template-fields hidden><label>LaTeX template<textarea data-shortcut-template rows="7" spellcheck="false" maxlength="8000"></textarea></label><p class="shortcut-help">Use <code>{{selection}}</code> once to keep the selected text and <code>{{cursor}}</code> once for the cursor. Without a selection marker, the template replaces selected text. Without a cursor marker, the inserted selection stays selected (or the cursor goes to the end).</p></div>
      <label data-shortcut-preview-label>Insertion preview<textarea data-shortcut-preview rows="4" readonly spellcheck="false" aria-label="LaTeX shortcut preview"></textarea></label><label class="shortcut-preview-selection"><input type="checkbox" data-shortcut-preview-selected> Preview with selected text</label>
      <div class="shortcut-editor-actions"><button type="button" data-shortcut-up>Move up</button><button type="button" data-shortcut-down>Move down</button><button type="button" data-shortcut-delete>Remove shortcut</button></div>
    </section></div>
    <p class="shortcut-error" data-shortcut-error role="alert" hidden></p>
    <footer><span>Changes apply to every open editor pane.</span><button type="button" data-shortcut-close>Cancel</button><button type="submit" class="shortcut-save">Save shortcuts</button></footer>
  </form>`;
  root.append(dialog);
  const $=name=>dialog.querySelector('[data-shortcut-'+name+']');
  const list=$('list'),error=$('error'),form=dialog.querySelector('form');
  const footnote=document.createElement('dialog');footnote.className='shortcut-footnote-dialog';footnote.setAttribute('aria-labelledby',id+'-footnote-title');
  footnote.innerHTML=`<form><header><h2 id="${id}-footnote-title">Insert footnote</h2><button type="button" data-footnote-close aria-label="Close footnote dialog">×</button></header><p data-footnote-location class="shortcut-help"></p><label>Footnote text<textarea data-footnote-text rows="5" maxlength="20000" required spellcheck="true" placeholder="Enter the footnote; LaTeX and mathematics are supported."></textarea></label><p class="shortcut-help">The app supplies the footnote command and closing brace. PDFLaTeX numbers it automatically.</p><p data-footnote-error class="shortcut-error" role="alert" hidden></p><footer><button type="button" data-footnote-close>Cancel</button><button type="submit" class="shortcut-save">Insert footnote</button></footer></form>`;
  root.append(footnote);
  const listen=(node,type,fn)=>node.addEventListener(type,fn,{signal:events.signal});
  const config=()=>normalizeShortcuts(store.current.settings?.latexShortcuts);
  const fail=message=>{error.textContent=message;error.hidden=false;};
  const clearError=()=>{error.textContent='';error.hidden=true;};
  const active=()=>draft?.items.find(item=>item.id===editingId);

  const win=root.ownerDocument?.defaultView||globalThis.window;
  function clearCaptured(){if(captureClearTimer){clearTimeout(captureClearTimer);captureClearTimer=0;}captured=null;}
  function capture(event) {
    if(event?.target?.closest?.('input,textarea,select'))return;
    const btn=event?.target?.closest?.('button');
    if(!btn)return;
    if(captureClearTimer){clearTimeout(captureClearTimer);captureClearTimer=0;}
    captured=getContext();
    event.preventDefault();
  }
  listen(host,'pointerdown',capture);listen(menu,'pointerdown',capture);
  if(win?.addEventListener) {
    for(const type of ['pointerup','pointercancel'])listen(win,type,()=>{
      if(!captured)return;
      if(captureClearTimer)clearTimeout(captureClearTimer);
      captureClearTimer=setTimeout(()=>{captureClearTimer=0;if(!menu.matches(':popover-open'))captured=null;},0);
    });
  }
  function closeMore(){if(menu.matches(':popover-open'))menu.hidePopover();more.setAttribute('aria-expanded','false');clearCaptured();}
  function openMore() {
    if(menu.matches(':popover-open')){closeMore();return;}
    const rect=more.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-344))+'px';
    menu.style.top=Math.min(rect.bottom+4,window.innerHeight-80)+'px';
    menu.style.maxHeight=Math.max(80,window.innerHeight-rect.bottom-16)+'px';
    menu.showPopover();more.setAttribute('aria-expanded','true');
  }
  listen(menu,'toggle',()=>{
    const open=menu.matches(':popover-open');
    more.setAttribute('aria-expanded',String(open));
    if(!open)clearCaptured();
  });
  wireHoverIntent({
    trigger:more,
    menu,
    root,
    group:'pane-header',
    signal:events.signal,
    hoverOpenMs:150,
    hoverCloseMs:220,
    isOpen:()=>typeof menu.matches==='function'&&menu.matches(':popover-open'),
    open:()=>{if(typeof menu.showPopover==='function'&&!menu.matches(':popover-open'))openMore();},
    close:closeMore,
  });
  function execute(item) {
    const context=captured||getContext();clearCaptured();closeMore();
    if(!shortcutContextMatches(context,getContext())){onError('The note changed. Select the text again before inserting a shortcut.');return;}
    if(item.kind==='action') {
      if(item.action==='link')onLink?.(context);
      else if(item.action==='footnote')openFootnote(context);
      return;
    }
    try {
      const plan=shortcutInsertion(item,context.selectedText??context.source.slice(context.selection.start,context.selection.end),context);
      if(!applyInsertion(context,plan))onError('The note changed or could not be saved. Your selection was kept.');
    }catch(cause){onError(cause.message);}
  }
  function renderToolbar() {
    primary.replaceChildren();menuItems.replaceChildren();
    for(const item of visibleShortcuts(config(),isBeamer)) {
      const make=()=>{const b=button(item.label,item.title,()=>execute(item));b.dataset.shortcutId=item.id;return b;};
      if(item.placement==='primary')primary.append(make());
      // More also lists favorites, so narrow panes never hide an operation.
      const row=make();if(item.placement==='primary')row.dataset.favorite='true';menuItems.append(row);
    }
    observed=JSON.stringify(config());
  }
  function renderList() {
    list.replaceChildren();
    for(const item of draft.items) {
      const row=button('',item.title,()=>{if(!readEditor())return;editingId=item.id;renderList();renderEditor();});
      row.dataset.current=String(item.id===editingId);row.setAttribute('aria-pressed',String(item.id===editingId));
      const name=document.createElement('strong');name.textContent=item.label;
      const hint=document.createElement('small');hint.textContent=(item.placement==='hidden'?'Hidden':item.placement==='primary'?'Favorite':'More')+(item.scope==='beamer'?' · Beamer':item.scope==='notes'?' · Notes':'');
      row.append(name,hint);list.append(row);
    }
  }
  function cursorChoice(item) {
    if(item.emptyCursor===item.before.length)return 'inside';
    if(item.emptyCursor===0)return 'start';
    if(item.emptyCursor===item.before.length+item.after.length)return 'end';
    return 'custom';
  }
  function renderEditor() {
    clearError();const item=active();if(!item)return;
    for(const field of ['label','title','placement','scope','kind'])$(field).value=item[field];
    $('scope').disabled=defaultShortcuts().items.find(b=>b.id===item.id)?.scope==='beamer';
    $('kind').disabled=item.kind==='action';
    $('before').value=item.before||'';$('after').value=item.after||'';
    $('template').value=item.kind==='wrapper'?item.before+SELECTION_MARKER+item.after:item.template||CURSOR_MARKER;
    $('environment').value='';$('cursor').value=item.emptyCursor??0;
    $('cursor-choice').value=item.kind==='wrapper'?cursorChoice(item):'inside';
    $('delete').textContent=item.builtin?'Hide shortcut':'Remove shortcut';
    $('up').disabled=draft.items[0]?.id===item.id;$('down').disabled=draft.items.at(-1)?.id===item.id;
    updateFields();preview();
  }
  function updateFields() {
    const kind=$('kind').value;
    $('wrapper-fields').hidden=kind!=='wrapper';$('template-fields').hidden=kind!=='template';$('environment-fields').hidden=kind!=='environment';$('action-hint').hidden=kind!=='action';
    $('cursor-field').hidden=$('cursor-choice').value!=='custom';
    $('preview-label').hidden=kind==='action';dialog.querySelector('.shortcut-preview-selection').hidden=kind==='action';
  }
  function editorValue() {
    const previous=active();if(!previous)return null;
    const item={...previous,label:$('label').value.trim(),title:$('title').value,placement:$('placement').value,scope:$('scope').value,kind:$('kind').value};
    if(item.kind==='environment') {
      const environment=$('environment').value.trim();
      if(!/^[A-Za-z][A-Za-z0-9@*:_-]{0,99}$/.test(environment))throw Error('Enter a LaTeX environment name, such as equation* or proposition.');
      item.kind='wrapper';item.before='\\begin{'+environment+'}\n  ';item.after='\n\\end{'+environment+'}\n';item.emptyCursor=item.before.length;
    } else if(item.kind==='wrapper') {
      item.before=$('before').value;item.after=$('after').value;
      item.emptyCursor=({'inside':item.before.length,'start':0,'end':item.before.length+item.after.length})[$('cursor-choice').value]??Number($('cursor').value);
    } else if(item.kind==='template')item.template=$('template').value;
    return item;
  }
  function readEditor() {
    try {const item=editorValue();if(!item)return true;const problem=validateShortcut(item);if(problem)throw Error(problem);draft.items[draft.items.findIndex(value=>value.id===item.id)]=item;clearError();return true;}
    catch(cause){fail(cause.message);return false;}
  }
  function preview() {
    try {
      const item=editorValue();if(!item||item.kind==='action')return;
      const plan=shortcutInsertion(item,$('preview-selected').checked?'selected text':'');
      $('preview').value=plan.text.slice(0,plan.selectionStart)+(plan.selectionStart===plan.selectionEnd?'▏':'⟦')+plan.text.slice(plan.selectionStart,plan.selectionEnd)+(plan.selectionStart===plan.selectionEnd?'':'⟧')+plan.text.slice(plan.selectionEnd);
    }catch(cause){$('preview').value=cause.message;}
  }
  function openManager() {
    if(destroyed)return;
    draft=config();baseline=JSON.stringify(draft);managerVaultToken=getContext()?.vaultToken;
    editingId=draft.items[0]?.id;renderList();renderEditor();dialog.showModal();$('label').focus();
  }
  for(const control of dialog.querySelectorAll('input,select,textarea:not([readonly])'))listen(control,'input',()=>{updateFields();preview();});
  listen($('kind'),'change',()=>{
    // Convert existing syntax when switching representations; no selected text
    // or insertion markers are guessed from braces in a user's LaTeX code.
    if($('kind').value==='template'&&!$('template').value.trim())$('template').value=$('before').value+SELECTION_MARKER+CURSOR_MARKER+$('after').value;
    updateFields();preview();
  });
  for(const close of dialog.querySelectorAll('[data-shortcut-close]'))listen(close,'click',()=>dialog.close());
  listen($('add'),'click',()=>{
    if(!readEditor())return;
    if(draft.items.length>=MAX_SHORTCUTS){fail('This vault already has '+MAX_SHORTCUTS+' shortcuts. Remove a custom shortcut first.');return;}
    const item={id:'custom-'+crypto.randomUUID(),label:'New shortcut',title:'Custom LaTeX shortcut',kind:'wrapper',scope:'all',placement:'more',before:'\\textit{',after:'}',emptyCursor:8,builtin:false};
    draft.items.push(item);editingId=item.id;renderList();renderEditor();$('label').select();
  });
  listen($('reset'),'click',()=>{draft=defaultShortcuts();editingId=draft.items[0].id;renderList();renderEditor();});
  listen($('delete'),'click',()=>{
    const item=active();if(!item)return;
    if(item.builtin){item.placement='hidden';renderList();renderEditor();}
    else {const index=draft.items.indexOf(item);draft.items.splice(index,1);editingId=draft.items[Math.min(index,draft.items.length-1)]?.id;renderList();renderEditor();}
  });
  for(const [name,delta] of [['up',-1],['down',1]])listen($(name),'click',()=>{
    if(!readEditor())return;const index=draft.items.findIndex(item=>item.id===editingId),next=index+delta;if(next<0||next>=draft.items.length)return;
    [draft.items[index],draft.items[next]]=[draft.items[next],draft.items[index]];renderList();renderEditor();
  });
  listen(form,'submit',event=>{
    event.preventDefault();if(!readEditor())return;
    if(getContext()?.vaultToken!==managerVaultToken){fail('The vault changed. Close this dialog and reopen it in the desired vault before saving.');return;}
    if(JSON.stringify(config())!==baseline){fail('Shortcuts changed in another pane. Close this dialog and reopen it before saving.');return;}
    const old=store.current.settings.latexShortcuts,next=normalizeShortcuts(draft);
    store.current.settings.latexShortcuts=next;
    try {
      if(!store.save(paneId))throw Error(store.error||'The shortcuts could not be saved.');
      renderToolbar();dialog.close();
    }catch(cause){if(old===undefined)delete store.current.settings.latexShortcuts;else store.current.settings.latexShortcuts=old;store.notify?.('shortcut-rollback');renderToolbar();fail(cause.message);}
  });
  function openFootnote(context) {
    footnoteContext=context;const selected=context.selectedText??context.source.slice(context.selection.start,context.selection.end);
    footnote.querySelector('[data-footnote-location]').textContent=selected?'The selected text stays in your note. The footnote is inserted immediately after it.':'The footnote is inserted at your current cursor position.';
    footnote.querySelector('[data-footnote-text]').value='';footnote.querySelector('[data-footnote-error]').hidden=true;
    footnote.showModal();footnote.querySelector('textarea').focus();
  }
  for(const close of footnote.querySelectorAll('[data-footnote-close]'))listen(close,'click',()=>footnote.close());
  listen(footnote,'close',()=>{if(footnoteContext&&shortcutContextMatches(footnoteContext,getContext()))restoreSelection?.(footnoteContext.selection);footnoteContext=null;});
  listen(footnote.querySelector('form'),'submit',event=>{
    event.preventDefault();const errorNode=footnote.querySelector('[data-footnote-error]');
    try {
      const context=footnoteContext;if(!shortcutContextMatches(context,getContext()))throw Error('The note changed while this dialog was open. Close it, select the insertion point, and try again.');
      const plan=footnoteInsertion(footnote.querySelector('textarea').value,context.selectedText??context.source.slice(context.selection.start,context.selection.end));
      if(!applyInsertion(context,plan))throw Error('The footnote could not be inserted. Your original text was kept.');
      footnoteContext=null;footnote.close();
    }catch(cause){errorNode.textContent=cause.message;errorNode.hidden=false;}
  });
  // Do not let Esc on these dialogs dismiss unrelated pane-level modals.
  for(const modal of [dialog,footnote])listen(modal,'keydown',event=>{if(event.key==='Escape')event.stopPropagation();});
  let lastShortcutsRef=store.current.settings?.latexShortcuts;
  const unsubscribe=store.subscribe?.(()=>{
    if(destroyed)return;
    const ref=store.current.settings?.latexShortcuts;
    if(ref===lastShortcutsRef)return;
    lastShortcutsRef=ref;
    if(JSON.stringify(config())!==observed)renderToolbar();
  })||(()=>{});
  renderToolbar();
  return {open:openManager,refresh:renderToolbar,openFootnote:()=>openFootnote(getContext()),
    dispose(){destroyed=true;clearCaptured();events.abort();unsubscribe();closeMore();dialog.close();footnote.close();host.remove();menu.remove();dialog.remove();footnote.remove();toolbar.classList.remove('custom-shortcut-toolbar');}
  };
}
