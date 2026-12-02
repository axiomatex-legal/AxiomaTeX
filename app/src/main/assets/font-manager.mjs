import {BUNDLED_FONTS,FONT_WEBSITES,loadUserFonts} from './font-catalog.mjs';
/** Compact Fonts tab: the main process owns chooser, paths and HTTPS requests. */
export function createFontManager({root,native=globalThis.Native,onFontsChanged=()=>{},onError=()=>{}}={}){
 if(!root)throw Error('A font manager container is required.');
 if(!document.querySelector('link[data-axiom-font-manager]')){const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./font-manager.css',import.meta.url).href;link.dataset.axiomFontManager='';document.head.append(link)}
 const abort=new AbortController();let alive=true,busy=false;root.classList.add('font-manager');
 root.innerHTML=`<p class="font-manager-intro">${BUNDLED_FONTS.length} font families are included for offline use. Add a licensed font for the interface and Live text.</p>
 <div class="font-manager-actions"><button type="button" data-font-import>Import font…</button><span>TTF or OTF · up to 20 MB per file</span></div>
 <form class="font-download-form"><label>Download a font file <input type="url" name="fontUrl" placeholder="https://example.com/my-font.ttf" autocomplete="off" spellcheck="false" required></label><button type="submit">Download &amp; install</button></form>
 <p class="font-manager-note">Use a direct HTTPS link to a font file. A website or ZIP link will not work. Fonts are saved in AxiomaTeX’s own fonts folder.</p>
 <details class="font-vendors"><summary>Find fonts, including paid fonts</summary><p>Purchase or license the font from its vendor, download the TTF or OTF file, then choose <strong>Import font</strong>. Your font’s license determines how you may use it.</p><div data-font-vendors></div></details>
 <p class="font-manager-status" role="status" aria-live="polite"></p>
 <div class="imported-fonts"><h3>Imported fonts</h3><div data-font-list></div></div>
 <details class="font-pdf-help"><summary>Fonts in PDF mode</summary><p>PDF mode uses the bundled Latin Modern and TeX Gyre families, with real PDFLaTeX font embedding. Imported TTF and OTF files are available for the interface and Live text; they are not offered as PDF fonts. Math keeps its LaTeX font unless your preamble changes it.</p></details>`;
 const $=selector=>root.querySelector(selector),status=$('.font-manager-status'),list=$('[data-font-list]'),form=$('form'),importButton=$('[data-font-import]'),vendorBox=$('[data-font-vendors]');
 for(const [id,website] of Object.entries(FONT_WEBSITES)){const button=document.createElement('button');button.type='button';button.textContent=website.name;button.addEventListener('click',async()=>{try{if(!native?.openFontWebsite)throw Error('Font websites open from the installed Windows app.');const r=await native.openFontWebsite(id);if(r?.ok===false)throw Error(r.error||'Could not open the font website.')}catch(error){if(alive){status.textContent=error.message;status.dataset.error='true';onError(error.message)}}},{signal:abort.signal});vendorBox.append(button)}
 const setBusy=value=>{busy=value;for(const el of [importButton,...form.elements])el.disabled=value;root.setAttribute('aria-busy',String(value))};
 async function refresh(){
  try{const {fonts,errors}=await loadUserFonts(native);if(!alive)return {fonts:[],errors:[]};list.replaceChildren();if(!fonts.length){const p=document.createElement('p');p.className='font-empty';p.textContent='No imported fonts yet.';list.append(p)}
   for(const font of fonts){const row=document.createElement('div');row.className='imported-font-row';const label=document.createElement('span');label.textContent=font.name;label.style.fontFamily=font.cssStack;const detail=document.createElement('small');detail.textContent=font.format.toUpperCase()+' · '+(font.variable?'variable · ':'')+Math.max(1,Math.round(font.bytes/1024))+' KB';row.append(label,detail);list.append(row)}
   onFontsChanged(fonts);if(errors.length){status.textContent=errors.join(' ');status.dataset.error='true'}return {fonts,errors};
  }catch(error){if(alive){status.textContent=error.message;status.dataset.error='true';onError(error.message)}return {fonts:[],errors:[error.message]}}
 }
 async function action(operation){
  if(busy)return;setBusy(true);status.textContent='Installing font…';delete status.dataset.error;
  try{const result=await operation();if(!alive)return;if(result?.cancelled){status.textContent='';return}if(!result?.ok)throw Error(result?.error||'Could not install the font.');const {errors}=await refresh();if(alive&&!errors.length)status.textContent=(result.font?.name||'Font')+' is ready in the Interface and Live font menus.'}
  catch(error){if(alive){status.textContent=error.message;status.dataset.error='true';onError(error.message)}}finally{if(alive)setBusy(false)}
 }
 importButton.addEventListener('click',()=>action(async()=>{if(!native?.importFont)throw Error('Font import is available in the installed Windows app.');return native.importFont()}),{signal:abort.signal});
 form.addEventListener('submit',event=>{event.preventDefault();const url=form.elements.fontUrl.value.trim();if(!url)return;action(async()=>{if(!native?.downloadFont)throw Error('Font downloads are available in the installed Windows app.');return native.downloadFont(url)})},{signal:abort.signal});
 return {refresh,destroy(){alive=false;abort.abort();root.replaceChildren()}};
}
