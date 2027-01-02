import {DOCUMENT_IDENTITY_FONTS,normalizeDocumentIdentity,resolveDocumentIdentity} from './document-identity.mjs';
import {readableTextColor,normalizeHex} from './appearance-colors.mjs';

let serial=0;
function loadStyles(){if(document.querySelector('link[data-document-identity-styles]'))return;const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./document-identity-ui.css',import.meta.url).href;link.dataset.documentIdentityStyles='';document.head.append(link);}
/** Avoid saving a dialog into a different vault, note, or newer version. */
export function documentIdentityContextMatches(a,b){
  return !!a&&!!b&&a.vaultId===b.vaultId&&a.noteId===b.noteId&&a.source===b.source&&a.title===b.title&&!!a.isBeamer===!!b.isBeamer&&JSON.stringify(resolveDocumentIdentity(a))===JSON.stringify(resolveDocumentIdentity(b));
}

/** The caller owns persistence and compilation. apply(identity, captured)
 * returns false on failure; it may return a Promise. No modal state mutates
 * the saved note before Apply. The context must identify its vault and note. */
export function createDocumentIdentityUI({root=document.body,getContext,apply,onError=()=>{}}){
  loadStyles();const id='document-identity-'+(++serial),events=new AbortController();
  let context=null,draft=null,destroyed=false,saving=false;
  const dialog=document.createElement('dialog');dialog.className='document-identity-dialog';dialog.setAttribute('aria-labelledby',id+'-title');
  dialog.innerHTML=`<form novalidate>
    <header><h2 id="${id}-title" data-identity-heading>Author &amp; watermark</h2><button type="button" data-identity-close aria-label="Close author and watermark settings">×</button></header>
    <p class="document-identity-intro" data-identity-context></p>
    <section data-identity-author-section>
      <label class="document-identity-check"><input type="checkbox" data-field="author.enabled"> Customize document title and author</label>
      <div data-identity-author-fields hidden>
        <div class="document-identity-pair"><label class="document-identity-check"><input type="checkbox" data-field="author.showTitle"> Show note title</label><label class="document-identity-check"><input type="checkbox" data-field="author.showAuthor"> Show author details</label></div>
        <div class="document-identity-pair" data-identity-title-size-row><label>Title size (pt)<input type="number" min="8" max="48" step="0.5" data-number data-field="author.titleSize"></label><label>Title font<select data-field="author.titleFont"></select></label></div>
        <div data-identity-author-details><label>Author name(s)<textarea rows="2" data-field="author.names" maxlength="1000" placeholder="One or more names; use a new line to separate authors"></textarea></label>
        <label>Affiliation<input data-field="author.affiliation" maxlength="1000" placeholder="Optional institution or group"></label><label>Date or subtitle<input data-field="author.date" maxlength="200" placeholder="Optional, for example 26 September 2026"></label></div>
        <details><summary>Title and author formatting</summary><div class="document-identity-pair"><label>Alignment<select data-field="author.align"><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label><label>Text color<select data-field="author.colorMode"><option value="auto">Use PDF text color</option><option value="manual">Custom color</option></select></label></div>
        <label data-identity-author-color hidden>Custom text color<span class="document-identity-color"><input type="color" data-field="author.color" aria-label="Author color picker"><input data-color-hex="author.color" pattern="#[0-9a-fA-F]{6}" maxlength="7" aria-label="Author color hex code"></span></label>
        <div class="document-identity-pair"><label class="document-identity-check"><input type="checkbox" data-field="author.titleBold"> Bold title</label><label class="document-identity-check"><input type="checkbox" data-field="author.titleItalic"> Italic title</label></div>
        <div class="document-identity-pair"><label>Author font<select data-field="author.authorFont"></select></label><label>Author size (pt)<input type="number" min="6" max="36" step="0.5" data-number data-field="author.authorSize"></label></div>
        <div class="document-identity-pair"><label class="document-identity-check"><input type="checkbox" data-field="author.authorBold"> Bold author</label><label class="document-identity-check"><input type="checkbox" data-field="author.authorItalic"> Italic author</label></div></details>
        <p class="document-identity-help">Names are plain text. The header uses the document font unless you choose another style. Existing content and LaTeX commands are preserved.</p>
      </div>
    </section>
    <section><label class="document-identity-check"><input type="checkbox" data-field="watermark.enabled"> Add a watermark to the PDF</label>
      <div data-identity-watermark-fields hidden><label>Watermark text<input data-field="watermark.text" maxlength="300" placeholder="Draft · Your name"></label>
      <div class="document-identity-pair"><label>Opacity <output data-identity-opacity></output><input type="range" min="0" max="1" step="0.01" data-number data-field="watermark.opacity"></label><label>Pages<select data-field="watermark.pages"><option value="all">Every page</option><option value="first">First page only</option></select></label></div>
      <details><summary>Watermark style</summary><div class="document-identity-pair"><label>Font<select data-field="watermark.fontFamily"></select></label><label>Size (pt)<input type="number" min="8" max="144" step="1" data-number data-field="watermark.fontSize"></label></div>
      <div class="document-identity-pair"><label>Rotation (degrees)<input type="number" min="-180" max="180" step="1" data-number data-field="watermark.angle"></label><label>Color<select data-field="watermark.colorMode"><option value="auto">Adapt to paper color</option><option value="manual">Custom color</option></select></label></div>
      <label data-identity-watermark-color hidden>Custom watermark color<span class="document-identity-color"><input type="color" data-field="watermark.color" aria-label="Watermark color picker"><input data-color-hex="watermark.color" pattern="#[0-9a-fA-F]{6}" maxlength="7" aria-label="Watermark color hex code"></span></label></details>
      <p class="document-identity-help">The watermark is centered on the page and included in exported PDFs. It does not move the document text.</p>
      </div>
    </section>
    <div class="document-identity-swatch" aria-hidden="true"><span data-identity-preview-text>Document text</span><span data-identity-preview-watermark></span></div><p class="document-identity-help">Color and opacity preview; compile the PDF to review the final typography.</p>
    <p data-identity-error role="alert" class="document-identity-error" hidden></p>
    <footer><button type="button" data-identity-close>Cancel</button><button type="submit" class="document-identity-apply">Apply to document</button></footer>
  </form>`;
  root.append(dialog);
  const $=selector=>dialog.querySelector(selector),field=name=>$('[data-field="'+name+'"]'),get=name=>name.split('.').reduce((value,key)=>value?.[key],draft);
  const set=(name,value)=>{const [group,key]=name.split('.');draft[group][key]=value;};
  const listen=(node,type,fn)=>node.addEventListener(type,fn,{signal:events.signal});
  for(const name of ['author.titleFont','author.authorFont','watermark.fontFamily'])for(const font of DOCUMENT_IDENTITY_FONTS){const option=document.createElement('option');option.value=font.id;option.textContent=font.name;field(name).append(option);}
  function problem(message){$('[data-identity-error]').textContent=message;$('[data-identity-error]').hidden=!message;}
  function update(){
    if(!draft)return;
    $('[data-identity-author-fields]').hidden=!draft.author.enabled;
    $('[data-identity-title-size-row]').hidden=!draft.author.showTitle;
    $('[data-identity-author-details]').hidden=!draft.author.showAuthor;
    $('[data-identity-watermark-fields]').hidden=!draft.watermark.enabled;
    $('[data-identity-author-color]').hidden=draft.author.colorMode!=='manual';
    $('[data-identity-watermark-color]').hidden=draft.watermark.colorMode!=='manual';
    $('[data-identity-opacity]').value=Math.round(draft.watermark.opacity*100)+'%';
    // Hidden fields cannot accidentally prevent form submission.
    for(const node of dialog.querySelectorAll('[data-field],[data-color-hex]'))node.disabled=!!node.closest('[hidden]');
    const paper=normalizeHex(context?.paperColor,'#ffffff'),ink=readableTextColor(paper),w=draft.watermark;
    const swatch=$('.document-identity-swatch');swatch.style.background=paper;swatch.style.color=ink;
    const mark=$('[data-identity-preview-watermark]');mark.textContent=w.text;mark.hidden=!w.enabled;mark.style.color=w.colorMode==='manual'?w.color:ink;mark.style.opacity=String(w.opacity);mark.style.transform='translate(-50%,-50%) rotate('+(-w.angle||0)+'deg)';
    mark.style.fontFamily=({document:'serif',serif:'serif',sans:'sans-serif',mono:'monospace'})[w.fontFamily];mark.style.fontSize=Math.min(38,Math.max(12,w.fontSize/2))+'px';
    for(const hex of dialog.querySelectorAll('[data-color-hex]'))if(document.activeElement!==hex)hex.value=get(hex.dataset.colorHex);
  }
  function render(){
    for(const node of dialog.querySelectorAll('[data-field]')){const value=get(node.dataset.field);if(node.type==='checkbox')node.checked=value;else node.value=value;}
    $('[data-identity-author-section]').hidden=!!context.isBeamer;
    $('[data-identity-heading]').textContent=context.isBeamer?'Presentation watermark':'Author & watermark';
    $('[data-identity-context]').textContent=(context.isBeamer?'Presentation: ':'Note: ')+(context.title||'Untitled')+'. Changes are included in PDF exports.';
    $('.document-identity-apply').textContent=context.isBeamer?'Apply to presentation':'Apply to note';
    for(const details of dialog.querySelectorAll('details'))details.open=false;
    update();problem('');
  }
  for(const node of dialog.querySelectorAll('[data-field]'))listen(node,'input',()=>{
    let value=node.type==='checkbox'?node.checked:node.hasAttribute('data-number')?Number(node.value):node.value;
    set(node.dataset.field,value);update();problem('');
  });
  for(const node of dialog.querySelectorAll('[data-color-hex]'))listen(node,'input',()=>{
    if(/^#[0-9a-fA-F]{6}$/.test(node.value)){const hex=node.value.toLowerCase();set(node.dataset.colorHex,hex);field(node.dataset.colorHex).value=hex;update();problem('');}
  });
  for(const node of dialog.querySelectorAll('[data-identity-close]'))listen(node,'click',()=>{if(!saving)dialog.close();});
  listen(dialog,'keydown',event=>{if(event.key==='Escape')event.stopPropagation();});
  listen(dialog,'cancel',event=>{if(saving)event.preventDefault();});
  listen(dialog.querySelector('form'),'submit',async event=>{
    event.preventDefault();if(saving||!draft)return;
    for(const node of dialog.querySelectorAll('[data-field],[data-color-hex]')){
      if(node.disabled)continue;
      if(typeof node.checkValidity==='function'&&!node.checkValidity()){
        const details=node.closest?.('details');
        if(details&&!details.open)details.open=true;
        problem(node.validationMessage||'Enter a valid value for the highlighted setting.');
        node.focus?.();
        node.reportValidity?.();
        return;
      }
    }
    if(!documentIdentityContextMatches(context,getContext())){problem('This document changed while settings were open. Close this dialog and reopen it before applying.');return;}
    const next=normalizeDocumentIdentity(draft);
    if(next.watermark.enabled&&!next.watermark.text){problem('Enter watermark text or turn the watermark off.');field('watermark.text').focus();return;}
    saving=true;const save=$('.document-identity-apply');save.disabled=true;
    try{
      const result=await apply(next,context);
      if(result===false)throw Error('The settings could not be saved. Your document is unchanged.');
      if(result&&typeof result==='object'&&result.ok===false){
        const message=result.error||result.message||'The settings could not be saved. Your document is unchanged.';
        problem(message);
        if(!result.reported)onError(message);
        return;
      }
      dialog.close();
    }
    catch(cause){const message=cause?.message||'The settings could not be saved.';problem(message);onError(message);}
    finally{saving=false;save.disabled=false;}
  });
  return {
    open(){if(destroyed||saving)return;const current=getContext();if(!current?.noteId){onError('Open a note or presentation first.');return;}context={...current,documentIdentity:resolveDocumentIdentity(current)};draft=normalizeDocumentIdentity(context.documentIdentity);render();dialog.showModal();field(context.isBeamer?'watermark.enabled':'author.enabled').focus();},
    close(){if(!saving)dialog.close();},
    dispose(){destroyed=true;events.abort();dialog.close();dialog.remove();},
  };
}
