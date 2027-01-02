import {hasDocumentClass} from './core.mjs';
import {DEFAULT_PDF_APPEARANCE,normalizePDFAppearance,resolvePDFTextColor} from './layout.mjs';
import {normalizeHex,relativeLuminance,contrastRatio,readableTextColor,mixHex} from './appearance-colors.mjs';
import {BUNDLED_FONTS,SYSTEM_FONTS,PDF_FONTS,fontCSS,loadUserFonts} from './font-catalog.mjs';
import {createFontManager} from './font-manager.mjs';
import {READING_PRESETS} from './reading-presets.mjs';

const freeze=value=>{for(const child of Object.values(value))if(child&&typeof child==='object')freeze(child);return Object.freeze(value);};
const CLASSIC_DEFAULT_APPEARANCE=freeze({
  preset:'default',colors:{background:'#f4f2eb',surface:'#fffefa',toolbar:'#f4f6ee',graph:'#f4f6ed',text:'#263e3a',muted:'#7a857d',border:'#dfe3d9',accent:'#326e61'},
  uiFont:'system-ui',uiSize:12,liveFont:'latin-modern',liveTexFont:'',liveSize:21,liveColor:'#273b34',pdf:{...DEFAULT_PDF_APPEARANCE},
});
export const DEFAULT_APPEARANCE=freeze({
  preset:'mauve',colors:{background:'#f3f1f3',surface:'#fafafa',toolbar:'#f3f1f3',graph:'#f3f1f3',text:'#2a212c',muted:'#79697b',border:'#d7d0d7',accent:'#594c5b'},
  uiFont:'system-ui',uiSize:12,liveFont:'latin-modern',liveTexFont:'',liveSize:21,liveColor:'#1d161e',pdf:{...DEFAULT_PDF_APPEARANCE},
});
export const APPEARANCE_PRESETS=freeze({
  mauve:structuredClone(DEFAULT_APPEARANCE),
  default:structuredClone(CLASSIC_DEFAULT_APPEARANCE),
  dark:{...structuredClone(DEFAULT_APPEARANCE),preset:'dark',colors:{background:'#171b1b',surface:'#222827',toolbar:'#29312e',graph:'#1f2725',text:'#e5e9e4',muted:'#a4b3aa',border:'#43504a',accent:'#89c5ae'},liveColor:'#e9e6dd',pdf:{...DEFAULT_PDF_APPEARANCE,paperColor:'#222827'}},
  light:{...structuredClone(DEFAULT_APPEARANCE),preset:'light',colors:{background:'#eef1f5',surface:'#ffffff',toolbar:'#f5f7fa',graph:'#f7f9fc',text:'#24313c',muted:'#667482',border:'#d5dce4',accent:'#306daf'},liveColor:'#24313c',pdf:{...DEFAULT_PDF_APPEARANCE}},
  default2:{...structuredClone(DEFAULT_APPEARANCE),preset:'default2',colors:{background:'#eee7dd',surface:'#f8f5f1',toolbar:'#f2ece3',graph:'#eee7dd',text:'#593e22',muted:'#836b49',border:'#e4d7c3',accent:'#d79719'},liveColor:'#593e22',pdf:{...DEFAULT_PDF_APPEARANCE,paperColor:'#f8f5f1'}},
  dark2:{...structuredClone(DEFAULT_APPEARANCE),preset:'dark2',colors:{background:'#26211c',surface:'#2e261f',toolbar:'#2a241e',graph:'#26211c',text:'#d7c0a3',muted:'#ab916d',border:'#3b3026',accent:'#e5aa1f'},liveColor:'#d7c0a3',pdf:{...DEFAULT_PDF_APPEARANCE,paperColor:'#2e261f'}},
  ...Object.fromEntries(READING_PRESETS.map(item=>[item.id,{...structuredClone(DEFAULT_APPEARANCE),...structuredClone(item.appearance),preset:item.id,pdf:{...DEFAULT_PDF_APPEARANCE,...item.appearance.pdf}}])),
});
// Keep the original stored IDs: existing vaults retain their exact appearance.
export const APPEARANCE_PRESET_LABELS=freeze({mauve:'AxiomaTeX default',default:'Default 1',default2:'Default 2',dark:'Dark 1',dark2:'Dark 2',light:'Light',...Object.fromEntries(READING_PRESETS.map(item=>[item.id,item.name]))});
const fontId=(value,fallback)=>typeof value==='string'&&/^[a-z][a-z0-9_.-]{0,100}$/i.test(value)?value:fallback;
const bounded=(value,low,high,fallback)=>Number.isFinite(Number(value))&&Number(value)>=low&&Number(value)<=high?Math.round(Number(value)):fallback;
export function normalizeAppearance(value,legacyReadingSize=21) {
  const v=value&&typeof value==='object'?value:{},preset=Object.hasOwn(APPEARANCE_PRESETS,v.preset)?v.preset:v.preset==='custom'?'custom':'mauve';
  const base=APPEARANCE_PRESETS[preset]||DEFAULT_APPEARANCE,colors={};
  for(const key of Object.keys(base.colors))colors[key]=normalizeHex(v.colors?.[key],base.colors[key]);
  const liveTexFont=v.liveTexFont===undefined?base.liveTexFont:PDF_FONTS.some(font=>font.id===v.liveTexFont)?v.liveTexFont:'';
  const readingBase=READING_PRESETS.some(item=>item.id===preset)?base.liveSize:bounded(legacyReadingSize,12,48,base.liveSize);
  return {preset,colors,uiFont:fontId(v.uiFont,base.uiFont),uiSize:bounded(v.uiSize,10,24,base.uiSize),liveFont:fontId(v.liveFont,base.liveFont),liveTexFont,liveSize:bounded(v.liveSize,12,48,readingBase),liveColor:normalizeHex(v.liveColor,base.liveColor),pdf:normalizePDFAppearance({...base.pdf,...v.pdf})};
}
export function appearanceSignature(value,legacyReadingSize=21){return JSON.stringify(normalizeAppearance(value,legacyReadingSize));}
export const MAX_APPEARANCE_PRESETS=48;
const presetName=value=>typeof value==='string'?value.normalize('NFC').trim().replace(/\s+/gu,' '):'';
const presetNameKey=value=>presetName(value).normalize('NFKC').toLocaleLowerCase('en-US');
const reservedPresetNames=new Set(['mauve','default','dark','light',...Object.values(APPEARANCE_PRESET_LABELS).map(presetNameKey)]);
const savedAppearance=value=>({...normalizeAppearance(value),preset:'custom'});
const savedSignature=value=>appearanceSignature(savedAppearance(value));
export function normalizeAppearancePresets(value) {
  const items=[],ids=new Set(),names=new Set();
  for(const raw of (value?.version===1&&Array.isArray(value.items)?value.items:[]).slice(0,MAX_APPEARANCE_PRESETS)) {
    const name=presetName(raw?.name),key=presetNameKey(name);
    if(!raw||typeof raw.id!=='string'||!/^theme-[A-Za-z0-9_-]{1,100}$/.test(raw.id)||ids.has(raw.id)||!name||name.length>60||/[\u0000-\u001f\u007f]/u.test(name)||names.has(key)||!raw.appearance||typeof raw.appearance!=='object')continue;
    ids.add(raw.id);names.add(key);items.push({id:raw.id,name,appearance:savedAppearance(raw.appearance)});
  }
  return {version:1,items};
}
function assertPresetName(name,items,exceptId) {
  const normalized=presetName(name),key=presetNameKey(normalized);
  if(!normalized||normalized.length>60||/[\u0000-\u001f\u007f]/u.test(normalized))throw Error('Enter a theme name of 1–60 characters.');
  if(reservedPresetNames.has(key))throw Error('Choose a name other than a built-in appearance or reading preset. Those presets are always available.');
  if(items.some(item=>item.id!==exceptId&&presetNameKey(item.name)===key))throw Error('A saved theme already uses this name. Choose another name or update that theme.');
  return normalized;
}
export function saveAppearancePreset(vault,{name,id,appearance}={}) {
  const collection=normalizeAppearancePresets(vault.settings?.appearancePresets),existing=id?collection.items.find(item=>item.id===id):null;
  if(id&&!existing)throw Error('That saved theme no longer exists.');
  if(!existing&&collection.items.length>=MAX_APPEARANCE_PRESETS)throw Error('This vault already has 48 saved themes. Remove an unused theme first.');
  const item={id:existing?.id||'theme-'+crypto.randomUUID(),name:assertPresetName(name??existing?.name,collection.items,id),appearance:savedAppearance(appearance??normalizeAppearance(vault.settings?.appearance,vault.settings?.fontSize))};
  if(existing)collection.items[collection.items.indexOf(existing)]=item;else collection.items.push(item);
  vault.settings ||= {};vault.settings.appearancePresets=collection;return item;
}
export function renameAppearancePreset(vault,id,name) {
  const collection=normalizeAppearancePresets(vault.settings?.appearancePresets),item=collection.items.find(item=>item.id===id);
  if(!item)throw Error('That saved theme no longer exists.');
  item.name=assertPresetName(name,collection.items,id);vault.settings.appearancePresets=collection;return item;
}
export function deleteAppearancePreset(vault,id) {
  const collection=normalizeAppearancePresets(vault.settings?.appearancePresets);
  if(!collection.items.some(item=>item.id===id))throw Error('That saved theme no longer exists.');
  collection.items=collection.items.filter(item=>item.id!==id);vault.settings.appearancePresets=collection;
}
export function applySavedAppearancePreset(vault,id) {
  const item=normalizeAppearancePresets(vault.settings?.appearancePresets).items.find(item=>item.id===id);
  if(!item)throw Error('That saved theme no longer exists.');
  vault.settings.appearance=structuredClone(item.appearance);vault.settings.fontSize=item.appearance.liveSize;
  for(const note of vault.notes||[])delete note.pdfAppearance;
  return vault.settings.appearance;
}
/** Backup imports merge saved themes without replacing active appearance or a
 * same-named local theme. Stable duplicates are imported only once. */
export function mergeAppearancePresets(current,incoming) {
  const result=normalizeAppearancePresets(current),added=normalizeAppearancePresets(incoming);
  for(const item of added.items) {
    // A stable collision ID makes importing the same backup again idempotent.
    let hash=14695981039346656037n;for(const char of JSON.stringify(item)){hash^=BigInt(char.codePointAt(0));hash=BigInt.asUintN(64,hash*1099511628211n);}
    const importId='theme-import-'+hash.toString(16);
    if(result.items.some(other=>(presetNameKey(other.name)===presetNameKey(item.name)||other.id===item.id||other.id===importId)&&savedSignature(other.appearance)===savedSignature(item.appearance)))continue;
    if(result.items.length>=MAX_APPEARANCE_PRESETS)throw Error('The combined backup would exceed 48 saved themes in this vault.');
    const base=item.name;let name=base,index=2;
    while(result.items.some(other=>presetNameKey(other.name)===presetNameKey(name))||reservedPresetNames.has(presetNameKey(name))){const suffix=' ('+index+++')';name=base.slice(0,60-suffix.length)+suffix;}
    let id=result.items.some(other=>other.id===item.id)?importId:item.id;
    if(result.items.some(other=>other.id===id))id='theme-'+crypto.randomUUID();
    result.items.push({...item,id,name});
  }
  return result;
}
export function pdfAppearanceForNote(note,appearance) {
  const a=normalizeAppearance(appearance);
  // Default leaves untouched imported full documents in their original style.
  if(hasDocumentClass(note?.source||'')&&!note?.pdfAppearance&&(a.preset==='mauve'||a.preset==='default')&&JSON.stringify(a.pdf)===JSON.stringify(DEFAULT_PDF_APPEARANCE))return undefined;
  return normalizePDFAppearance({...a.pdf,...note?.pdfAppearance});
}
/** Reset style overrides throughout the vault while retaining source and all
 * paper geometry, margins, line spacing, pane state and installed font files. */
export function setAppearancePreset(vault,name) {
  if(!Object.hasOwn(APPEARANCE_PRESETS,name))throw Error('Choose one of the available appearance or reading presets.');
  vault.settings ||= {};vault.settings.appearance=structuredClone(APPEARANCE_PRESETS[name]);vault.settings.fontSize=vault.settings.appearance.liveSize;
  for(const note of vault.notes||[])delete note.pdfAppearance;
  return vault.settings.appearance;
}
const overlayThemeByRoot=new WeakMap();
function hasActivePresentationWindow(doc) {
  if(!doc?.querySelectorAll)return false;
  for(const el of doc.querySelectorAll('.beamer-preview.presentation-window')) {
    if(!el.closest?.('[hidden],.workspace-cached-pane'))return true;
  }
  return false;
}
export function syncNativeTitleBarOverlay({root=globalThis.document?.documentElement,native=globalThis.window?.Native}={}) {
  if(!root)return false;
  if(native?.hasTitleBarOverlay?.()) {
    root.dataset.nativeTitlebar='overlay';
    const doc=root.ownerDocument||(globalThis.document?.documentElement===root?globalThis.document:null);
    const cached=overlayThemeByRoot.get(root);
    const height=cached?.height??36;
    if(hasActivePresentationWindow(doc)) {
      const payload=root.dataset?.themeColors==='original'?{color:'#101513',symbolColor:'#dbe5e0',height}:{color:'#0c090c',symbolColor:'#e7e4e7',height};
      try{Promise.resolve(native.setTitleBarOverlay?.(payload)).catch(()=>{});}catch{}
      return true;
    }
    if(cached) {
      try{Promise.resolve(native.setTitleBarOverlay?.({color:cached.color,symbolColor:cached.symbolColor,height:cached.height})).catch(()=>{});}catch{}
      return true;
    }
    return false;
  }
  if(root.dataset?.nativeTitlebar)delete root.dataset.nativeTitlebar;
  return false;
}
const BUILTIN_TOOLBAR_PAIRS=new Set(Object.values(APPEARANCE_PRESETS).map(p=>`${p.colors.surface}|${p.colors.background}|${p.colors.toolbar}`));
const BUILTIN_TOOLBAR_BY_SCHEME={
  dark:new Set(Object.values(APPEARANCE_PRESETS).filter(p=>relativeLuminance(p.colors.surface)<0.18).map(p=>p.colors.toolbar)),
  light:new Set(Object.values(APPEARANCE_PRESETS).filter(p=>relativeLuminance(p.colors.surface)>=0.18).map(p=>p.colors.toolbar)),
};
function isCustomToolbarColor(a){
  if(a.preset!=='custom')return false;
  if(BUILTIN_TOOLBAR_PAIRS.has(`${a.colors.surface}|${a.colors.background}|${a.colors.toolbar}`))return false;
  const scheme=relativeLuminance(a.colors.surface)<0.18?'dark':'light';
  return !BUILTIN_TOOLBAR_BY_SCHEME[scheme].has(a.colors.toolbar);
}
export function applyAppearance(value,{root=globalThis.document?.documentElement,legacyReadingSize=21,native=globalThis.window?.Native}={}) {
  const a=normalizeAppearance(value,legacyReadingSize);if(!root)return a;
  root.dataset.appearance=a.preset;root.dataset.themeColors=JSON.stringify(a.colors)===JSON.stringify(CLASSIC_DEFAULT_APPEARANCE.colors)?'original':'custom';root.dataset.toolbarColor=isCustomToolbarColor(a)?'custom':'original';root.dataset.uiFont=a.uiFont==='system-ui'?'original':'custom';root.dataset.uiSize=a.uiSize===12?'original':'custom';
  root.dataset.colorScheme=relativeLuminance(a.colors.surface)<0.18?'dark':'light';root.style.colorScheme=root.dataset.colorScheme;
  const vars={'--bg':a.colors.background,'--paper':a.colors.surface,'--ink':a.colors.text,'--muted':a.colors.muted,'--line':a.colors.border,'--teal':a.colors.accent,'--appearance-toolbar':a.colors.toolbar,'--appearance-graph':a.colors.graph,'--appearance-accent-ink':readableTextColor(a.colors.accent),'--button-ink':readableTextColor(a.colors.accent),'--error-ink':root.dataset.colorScheme==='dark'?'#f0a38d':'#a34437','--ui-font':fontCSS(a.uiFont),'--ui-scale':String(a.uiSize/12),'--live-font':fontCSS(a.liveFont),'--live-ink':a.liveColor,'--reader':a.liveSize+'px','--pdf-paper':a.pdf.paperColor,'--pdf-ink':resolvePDFTextColor(a.pdf)};
  for(const [key,val] of Object.entries(vars))root.style.setProperty(key,val);
  const height=Math.max(36,Math.min(44,Math.round(36*(a.uiSize/12))));
  overlayThemeByRoot.set(root,{color:mixHex(a.colors.surface,a.colors.background,0.42),symbolColor:a.colors.text,height});
  syncNativeTitleBarOverlay({root,native});
  return a;
}
const COLOR_LABELS={background:'Application background',surface:'Note surface',toolbar:'Toolbars and controls',graph:'Graph surface',text:'Interface text',muted:'Secondary text',border:'Borders',accent:'Accent and links'};
const PALETTE=['#f3f1f3','#fffefa','#ffffff','#e7ddc8','#c9ded3','#b7d2ee','#dad0ed','#594c5b','#a43c4b','#326e61','#222827','#000000'];
let dialogSerial=0;

/** One scrollable dialog keeps customization away from the writing area. */
export function createAppearanceDialog({store,onChange=()=>{},onError=()=>{},native=globalThis.window?.Native}={}) {
  if(!store)throw Error('Appearance requires a vault store.');
  const doc=globalThis.document,events=new AbortController(),id='axiom-appearance-'+(++dialogSerial);
  if(!doc.querySelector('link[data-axiom-appearance]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./appearance.css',import.meta.url).href;link.dataset.axiomAppearance='';doc.head.append(link);}
  const dialog=doc.createElement('dialog');dialog.className='appearance-dialog';dialog.setAttribute('aria-labelledby',id+'-heading');
  dialog.innerHTML=`<div class="ap-shell">
    <header class="ap-heading"><div><h2 id="${id}-heading">Appearance</h2><p>Make this vault comfortable to read and write in.</p></div><button class="ap-close" aria-label="Close appearance">×</button></header>
    <div class="ap-presets" role="group" aria-label="Appearance presets">${Object.entries(APPEARANCE_PRESET_LABELS).filter(([key])=>!READING_PRESETS.some(item=>item.id===key)).map(([key,label])=>`<button data-preset="${key}"><span class="ap-swatch ap-swatch-${key}" aria-hidden="true"></span>${label}</button>`).join('')}</div>
    <p class="ap-preset-hint">Presets restore fonts, sizes, and colors across this vault. Your paper dimensions and spacing stay as set.</p>
    <div class="ap-tabs" role="tablist" aria-label="Appearance settings"></div><div class="ap-panels"></div>
    <footer class="ap-footer"><span role="status" class="ap-status">Changes save automatically.</span><button class="button ap-done">Done</button></footer>
  </div>`;
  doc.body.append(dialog);const fields=new Map(),panels=new Map(),tabs=new Map();
  let disposed=false,saving=false,state=normalizeAppearance(store.current.settings?.appearance,store.current.settings?.fontSize),lastSignature='',lastPresetsSignature='',lastToken=store.info?.token,selectedTab='interface',userFonts=[],selectedPreset='';
  const status=dialog.querySelector('.ap-status');
  const getPath=(obj,path)=>path.split('.').reduce((v,key)=>v?.[key],obj);
  const setPath=(obj,path,value)=>{const keys=path.split('.');let cursor=obj;for(const key of keys.slice(0,-1))cursor=cursor[key];cursor[keys.at(-1)]=value;};
  const fail=error=>{status.textContent=error?.message||String(error);status.dataset.error='true';onError(status.textContent);};
  function saveMutation(mutate,{preset=false,message='Saved for this vault.'}={}) {
    if(disposed)return false;
    const vault=store.current,settings=structuredClone(vault.settings||{}),overrides=(vault.notes||[]).map(note=>({note,present:Object.hasOwn(note,'pdfAppearance'),value:structuredClone(note.pdfAppearance)}));
    saving=true;
    try {
      mutate(vault);
      if(store.save('appearance')===false)throw Error(store.error||'Your appearance changes could not be saved.');
      state=normalizeAppearance(vault.settings.appearance,vault.settings.fontSize);lastSignature=appearanceSignature(state);lastPresetsSignature=JSON.stringify(normalizeAppearancePresets(vault.settings.appearancePresets));lastAppearanceRef=vault.settings?.appearance;lastFontSizeVal=vault.settings?.fontSize;lastPresetsRef=vault.settings?.appearancePresets;applyAppearance(state);populateFonts();renderValues();
      status.textContent=message;delete status.dataset.error;onChange({appearance:state,preset});return true;
    } catch(error) {
      vault.settings ||= {};for(const key of Object.keys(vault.settings))delete vault.settings[key];Object.assign(vault.settings,settings);
      for(const override of overrides)if(override.present)override.note.pdfAppearance=override.value;else delete override.note.pdfAppearance;
      state=normalizeAppearance(vault.settings.appearance,vault.settings.fontSize);lastSignature=appearanceSignature(state);lastPresetsSignature=JSON.stringify(normalizeAppearancePresets(vault.settings.appearancePresets));lastAppearanceRef=vault.settings?.appearance;lastFontSizeVal=vault.settings?.fontSize;lastPresetsRef=vault.settings?.appearancePresets;applyAppearance(state);populateFonts();renderValues();store.notify?.('appearance-rollback');fail(error);return false;
    } finally {saving=false;}
  }
  function persist({preset=false}={}) {
    return saveMutation(vault=>{if(preset)setAppearancePreset(vault,state.preset);else{vault.settings ||= {};vault.settings.appearance=structuredClone(state);vault.settings.fontSize=state.liveSize;}},{preset});
  }
  function update(path,value,save=true){setPath(state,path,value);state.preset='custom';applyAppearance(state);renderPreview();renderPresetState();if(save)persist();}
  function section(name,label) {
    const button=doc.createElement('button');button.type='button';button.setAttribute('role','tab');button.id=id+'-tab-'+name;button.setAttribute('aria-controls',id+'-panel-'+name);button.textContent=label;
    const panel=doc.createElement('section');panel.className='ap-panel';panel.id=id+'-panel-'+name;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);
    button.addEventListener('click',()=>selectTab(name),{signal:events.signal});
    button.addEventListener('keydown',event=>{const names=[...tabs.keys()],index=names.indexOf(name),delta=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;if(delta){event.preventDefault();const next=names[(index+delta+names.length)%names.length];selectTab(next);tabs.get(next).focus();}},{signal:events.signal});
    dialog.querySelector('.ap-tabs').append(button);dialog.querySelector('.ap-panels').append(panel);tabs.set(name,button);panels.set(name,panel);return panel;
  }
  function selectTab(name){selectedTab=name;for(const [key,panel] of panels)panel.hidden=key!==name;for(const [key,button] of tabs){button.setAttribute('aria-selected',String(key===name));button.tabIndex=key===name?0:-1;}}
  function intro(panel,text){const p=doc.createElement('p');p.className='ap-intro';p.textContent=text;panel.append(p);return p;}
  function row(panel,label){const field=doc.createElement('div');field.className='ap-field';const title=doc.createElement('label');title.textContent=label;field.append(title);panel.append(field);return {field,title};}
  function fontField(panel,label,path,pdf=false){const {field,title}=row(panel,label),select=doc.createElement('select');select.id=id+'-'+path.replaceAll('.','-');title.htmlFor=select.id;field.append(select);select.addEventListener('change',()=>update(path,select.value),{signal:events.signal});fields.set(path,{kind:'font',input:select,pdf});}
  function sizeField(panel,label,path,min,max) {
    const {field,title}=row(panel,label),controls=doc.createElement('div');controls.className='ap-size-controls';
    const input=doc.createElement('input');input.type='range';input.min=min;input.max=max;input.step='1';input.id=id+'-'+path;title.htmlFor=input.id;
    const number=doc.createElement('input');number.type='number';number.min=min;number.max=max;number.step='1';number.setAttribute('aria-label',label+' in pixels');
    input.addEventListener('input',()=>{number.value=input.value;update(path,Number(input.value),false);},{signal:events.signal});input.addEventListener('change',()=>persist(),{signal:events.signal});
    number.addEventListener('change',()=>{if(number.validity.valid&&number.value!==''){input.value=number.value;update(path,Number(number.value));}else number.value=String(getPath(state,path));},{signal:events.signal});
    const unit=doc.createElement('span');unit.textContent='px';controls.append(input,number,unit);field.append(controls);fields.set(path,{kind:'size',input,number});
  }
  function colorField(panel,label,path) {
    const {field,title}=row(panel,label),controls=doc.createElement('div');controls.className='ap-color-controls';
    const wheel=doc.createElement('input');wheel.type='color';wheel.id=id+'-'+path.replaceAll('.','-');wheel.title='Open the color picker';title.htmlFor=wheel.id;
    const code=doc.createElement('input');code.type='text';code.maxLength=7;code.spellcheck=false;code.autocomplete='off';code.setAttribute('aria-label',label+' hexadecimal code');code.className='ap-hex';
    wheel.addEventListener('input',()=>{code.value=wheel.value;update(path,wheel.value,false);},{signal:events.signal});wheel.addEventListener('change',()=>persist(),{signal:events.signal});
    code.addEventListener('change',()=>{const val=normalizeHex(code.value,'');if(val){code.setCustomValidity('');wheel.value=val;code.value=val;update(path,val);}else{code.setCustomValidity('Enter a color such as #326e61 or #fff.');code.reportValidity();}},{signal:events.signal});code.addEventListener('input',()=>code.setCustomValidity(''),{signal:events.signal});
    const palette=doc.createElement('div');palette.className='ap-palette';palette.setAttribute('role','group');palette.setAttribute('aria-label',label+' palette');
    for(const value of PALETTE){const button=doc.createElement('button');button.type='button';button.style.backgroundColor=value;button.title=value;button.setAttribute('aria-label',label+' '+value);button.addEventListener('click',()=>update(path,value),{signal:events.signal});palette.append(button);}
    controls.append(wheel,code,palette);field.append(controls);fields.set(path,{kind:'color',input:wheel,code,field});
  }
  const ui=section('interface','Interface');intro(ui,'Choose a font and size, then adjust individual colors. AxiomaTeX default restores the default mauve appearance; Default 1 restores the classic green appearance.');fontField(ui,'Interface font','uiFont');sizeField(ui,'Interface size','uiSize',10,24);for(const [key,label] of Object.entries(COLOR_LABELS))colorField(ui,label,'colors.'+key);
  const live=section('live','Live');intro(live,'Choose the ordinary prose font and an optional matching font for rendered LaTeX text. Mathematical symbols keep their document font, Latin Modern by default. Prose and equations share a size and ink color.');fontField(live,'Prose font','liveFont');sizeField(live,'Prose size','liveSize',12,48);colorField(live,'Prose and equation ink','liveColor');
  const {field:renderFontField,title:renderFontLabel}=row(live,'Rendered prose font'),renderFont=doc.createElement('select');renderFont.id=id+'-live-tex-font';renderFontLabel.htmlFor=renderFont.id;
  for(const font of [{id:'',name:'Use document fonts'},...PDF_FONTS]){const option=doc.createElement('option');option.value=font.id;option.textContent=font.name;renderFont.append(option);}
  renderFont.addEventListener('change',()=>update('liveTexFont',renderFont.value),{signal:events.signal});renderFontField.append(renderFont);fields.set('liveTexFont',{kind:'select',input:renderFont});
  const liveSample=doc.createElement('div');liveSample.className='ap-live-sample';liveSample.textContent='A theory with mathematical beauty is more likely to be correct than an ugly one that fits some experimental data.\n— Paul Dirac';live.append(liveSample);
  const reading=section('reading','Reading presets');intro(reading,'Choose what is easiest for you to read.');
  const readingCards=doc.createElement('div');readingCards.className='ap-reading-cards';readingCards.setAttribute('role','group');readingCards.setAttribute('aria-label','Reading presets');
  const defaultReadingCard={id:'mauve',name:'AxiomaTeX default',summary:'Latin Modern · 21 px · mauve paper',rationale:'The default appearance and typography you start with when first using AxiomaTeX.',appearance:DEFAULT_APPEARANCE};
  for(const preset of [defaultReadingCard,...READING_PRESETS]){const card=doc.createElement('button');card.type='button';card.className='ap-reading-card';card.dataset.preset=preset.id;card.setAttribute('aria-label','Apply '+preset.name+' reading preset');
    const sample=doc.createElement('span');sample.className='ap-reading-sample';sample.style.fontFamily=fontCSS(preset.appearance.liveFont);sample.style.fontSize=preset.appearance.liveSize+'px';sample.style.color=preset.appearance.liveColor;sample.style.background=preset.appearance.colors.surface;sample.textContent='We proceed by contradiction.';
    const label=doc.createElement('strong');label.textContent=preset.name;const detail=doc.createElement('span');detail.className='ap-reading-summary';detail.textContent=preset.summary;const rationale=doc.createElement('span');rationale.className='ap-reading-rationale';rationale.textContent=preset.rationale;card.append(sample,label,detail,rationale);readingCards.append(card);}
  reading.append(readingCards);
  const resetReading=doc.createElement('button');resetReading.type='button';resetReading.className='ap-reset-reading';resetReading.dataset.preset='mauve';resetReading.textContent='Reset to default reading setup';resetReading.setAttribute('aria-label','Reset to default reading setup');reading.append(resetReading);
  intro(reading,'Each preset pairs its ordinary and rendered prose font, keeps the document’s mathematical family, and sets a matching PDF prose font. Live size is independent of exported PDF base size. Existing paper dimensions, margins, line spacing and slide design stay as set.');

  const pdf=section('pdf','PDF');intro(pdf,'Set the starting style for note PDFs. Each note can override it in PDF mode. Paper and ink colors are included in exports.');fontField(pdf,'PDF prose font','pdf.fontFamily',true);colorField(pdf,'Paper color','pdf.paperColor');
  const {field:modeField,title:modeLabel}=row(pdf,'Text color'),mode=doc.createElement('select');mode.id=id+'-pdf-text-mode';modeLabel.htmlFor=mode.id;
  for(const [value,label] of [['auto','Automatic — choose readable black or white'],['manual','Custom — use my exact color']]){const option=doc.createElement('option');option.value=value;option.textContent=label;mode.append(option);}
  mode.addEventListener('change',()=>update('pdf.textColorMode',mode.value),{signal:events.signal});modeField.append(mode);fields.set('pdf.textColorMode',{kind:'select',input:mode});colorField(pdf,'Custom text color','pdf.textColor');
  const pdfSample=doc.createElement('div');pdfSample.className='ap-pdf-sample';pdfSample.textContent='Theorem\nEvery convergent sequence is bounded.';pdf.append(pdfSample);const contrast=doc.createElement('p');contrast.className='ap-contrast';pdf.append(contrast);
  intro(pdf,'Automatic ink maximizes sRGB luminance contrast. Custom ink is applied exactly as entered, including low-contrast choices. Explicit color commands in your LaTeX still take effect.');
  const fonts=section('fonts','Fonts');intro(fonts,'Install fonts for this app from local files or licensed downloads. Bundled families remain available offline.');
  const fontManager=createFontManager({root:fonts,native,onFontsChanged:records=>{userFonts=Array.isArray(records)?records:records?.fonts||[];populateFonts();renderValues();},onError:fail});
  const themes=section('themes','Saved themes');
  intro(themes,'Save the current interface, Live, and PDF fonts, sizes, and colors together. Saved themes belong to this vault and are included in its backup. Paper dimensions, margins, and line spacing stay with each note.');
  const savedPanel=doc.createElement('div');savedPanel.className='ap-saved-themes';savedPanel.innerHTML=`<label for="${id}-saved-theme">Your saved themes</label><select id="${id}-saved-theme" aria-label="Your saved themes"></select><p class="ap-saved-preview"></p><div class="ap-saved-actions"><button type="button" data-theme-action="apply">Apply</button><button type="button" data-theme-action="update">Update with current look</button><button type="button" data-theme-action="rename">Rename…</button><button type="button" data-theme-action="delete">Delete…</button></div><button type="button" class="ap-save-theme" data-theme-action="save">Save current look as a new theme…</button><p class="ap-intro">Applying a theme also resets individual note PDF color and font overrides. It keeps your notes and document layout.</p>`;themes.append(savedPanel);
  const presetSelect=savedPanel.querySelector('select'),presetPreview=savedPanel.querySelector('.ap-saved-preview');
  const nameDialog=doc.createElement('dialog');nameDialog.className='ap-name-dialog';nameDialog.setAttribute('aria-labelledby',id+'-name-heading');
  nameDialog.innerHTML=`<form><h2 id="${id}-name-heading"></h2><p class="ap-name-intro"></p><label for="${id}-theme-name">Theme name</label><input id="${id}-theme-name" name="name" maxlength="60" required autocomplete="off"><p class="ap-name-error" role="alert"></p><footer><button type="button" data-name-cancel>Cancel</button><button type="submit" data-name-submit></button></footer></form>`;doc.body.append(nameDialog);
  const nameForm=nameDialog.querySelector('form'),nameInput=nameDialog.querySelector('input'),nameLabel=nameDialog.querySelector('label'),nameError=nameDialog.querySelector('.ap-name-error');let nameRequest=null;
  const getSelectedPreset=()=>normalizeAppearancePresets(store.current.settings?.appearancePresets).items.find(item=>item.id===selectedPreset);
  function renderSavedThemes() {
    const items=normalizeAppearancePresets(store.current.settings?.appearancePresets).items;
    if(!items.some(item=>item.id===selectedPreset))selectedPreset=items.find(item=>savedSignature(item.appearance)===savedSignature(state))?.id||items[0]?.id||'';
    presetSelect.replaceChildren();for(const item of items){const option=doc.createElement('option');option.value=item.id;option.textContent=item.name;presetSelect.append(option);}
    if(!items.length){const option=doc.createElement('option');option.textContent='No saved themes yet';option.value='';presetSelect.append(option);}
    presetSelect.value=selectedPreset;presetSelect.disabled=!items.length;
    for(const button of savedPanel.querySelectorAll('[data-theme-action]'))button.disabled=button.dataset.themeAction!=='save'&&!items.length;
    const item=getSelectedPreset();presetPreview.textContent=item?((savedSignature(item.appearance)===savedSignature(state)?'Matches the current look. ':'')+'UI '+item.appearance.uiSize+' px · Live '+item.appearance.liveSize+' px · PDF paper '+item.appearance.pdf.paperColor):'Give a favorite reading setup a name to use it again.';
  }
  presetSelect.addEventListener('change',()=>{selectedPreset=presetSelect.value;renderSavedThemes();},{signal:events.signal});
  function openNameDialog(action) {
    const selected=getSelectedPreset();if(action!=='save'&&!selected)return;
    nameRequest={action,id:selected?.id,vault:store.current,token:store.info?.token,appearance:structuredClone(state)};
    const confirmation=action==='delete'||action==='update';nameInput.hidden=confirmation;nameLabel.hidden=confirmation;nameInput.required=!confirmation;nameInput.value=action==='rename'?selected.name:'';nameInput.setCustomValidity('');nameError.textContent='';
    const title={save:'Save theme',rename:'Rename theme',delete:'Delete saved theme?',update:'Update saved theme?'}[action];nameDialog.querySelector('h2').textContent=title;
    nameDialog.querySelector('.ap-name-intro').textContent=action==='delete'?'Delete “'+selected.name+'” from this vault? The current appearance stays as it is.':action==='update'?'Replace “'+selected.name+'” with the current interface, Live, and PDF appearance?':'Choose a name for this vault’s saved reading setup.';
    nameDialog.querySelector('[data-name-submit]').textContent={save:'Save theme',rename:'Rename',delete:'Delete theme',update:'Update theme'}[action];nameDialog.showModal();(confirmation?nameDialog.querySelector('[data-name-cancel]'):nameInput).focus();if(!confirmation)nameInput.select();
  }
  for(const button of savedPanel.querySelectorAll('[data-theme-action]'))button.addEventListener('click',()=>{
    const action=button.dataset.themeAction;
    if(action==='apply'){const selected=getSelectedPreset();if(selected)saveMutation(vault=>applySavedAppearancePreset(vault,selected.id),{preset:true,message:'Applied “'+selected.name+'”.'});}
    else openNameDialog(action);
  },{signal:events.signal});
  nameForm.addEventListener('submit',event=>{
    event.preventDefault();if(!nameRequest)return;
    if(nameRequest.vault!==store.current||nameRequest.token!==store.info?.token){nameDialog.close();nameRequest=null;return;}
    const request=nameRequest;
    if(request.action==='save'||request.action==='rename')try{assertPresetName(nameInput.value,normalizeAppearancePresets(store.current.settings?.appearancePresets).items,request.action==='rename'?request.id:undefined);}catch(error){nameError.textContent=error.message;nameInput.focus();return;}
    const ok=saveMutation(vault=>{
      if(request.action==='save')selectedPreset=saveAppearancePreset(vault,{name:nameInput.value,appearance:request.appearance}).id;
      else if(request.action==='rename')renameAppearancePreset(vault,request.id,nameInput.value);
      else if(request.action==='update')saveAppearancePreset(vault,{id:request.id,appearance:request.appearance});
      else deleteAppearancePreset(vault,request.id);
    },{message:request.action==='delete'?'Saved theme deleted. Your current appearance is unchanged.':'Saved theme updated for this vault.'});
    if(ok){nameDialog.close();nameRequest=null;}else nameError.textContent=status.textContent;
  },{signal:events.signal});
  nameDialog.querySelector('[data-name-cancel]').addEventListener('click',()=>{nameDialog.close();nameRequest=null;},{signal:events.signal});nameDialog.addEventListener('cancel',()=>{nameRequest=null;},{signal:events.signal});
  function populateFonts() {
    for(const [path,field] of fields){if(field.kind!=='font')continue;const select=field.input;select.replaceChildren();const groups=field.pdf?[['PDFLaTeX families',PDF_FONTS]]:[['Bundled fonts',BUNDLED_FONTS],['Windows / system fonts',SYSTEM_FONTS],['Installed for this app',userFonts]];
      for(const [label,records] of groups){if(!records?.length)continue;const group=doc.createElement('optgroup');group.label=label;for(const font of records){const option=doc.createElement('option');option.value=font.id;option.textContent=font.name;group.append(option);}select.append(group);}
      const value=getPath(state,path);if(![...select.options].some(option=>option.value===value)){const option=doc.createElement('option');option.value=value;option.textContent=value.startsWith('user-')?'Imported font (install on this device)':value;select.append(option);}select.value=value;
    }
  }
  function renderPresetState(){for(const button of dialog.querySelectorAll('[data-preset]'))button.setAttribute('aria-pressed',String(button.dataset.preset===state.preset));}
  function renderPreview() {
    liveSample.style.fontFamily=fontCSS(state.liveFont);liveSample.style.fontSize=state.liveSize+'px';liveSample.style.color=state.liveColor;liveSample.style.backgroundColor=state.colors.surface;
    const ink=resolvePDFTextColor(state.pdf);pdfSample.style.backgroundColor=state.pdf.paperColor;pdfSample.style.color=ink;const font=PDF_FONTS.find(f=>f.id===state.pdf.fontFamily);pdfSample.style.fontFamily=font?.cssStack||font?.cssFamily||'LM,serif';fields.get('pdf.textColor').field.hidden=state.pdf.textColorMode!=='manual';
    contrast.textContent=(state.pdf.textColorMode==='auto'?'Automatic ink '+ink:'Custom ink '+ink)+' · contrast '+contrastRatio(state.pdf.paperColor,ink).toFixed(2)+':1';
  }
  function renderValues(){for(const [path,field] of fields){const value=getPath(state,path);field.input.value=String(value);if(field.number)field.number.value=String(value);if(field.code){field.code.value=String(value);field.code.setCustomValidity('');}}renderPresetState();renderPreview();renderSavedThemes();}
  for(const button of dialog.querySelectorAll('[data-preset]'))button.addEventListener('click',()=>{state=structuredClone(APPEARANCE_PRESETS[button.dataset.preset]);persist({preset:true});},{signal:events.signal});
  const close=()=>{if(dialog.open){if(appearanceSignature(store.current.settings?.appearance,store.current.settings?.fontSize)!==appearanceSignature(state))persist();nameDialog.close();nameRequest=null;dialog.close();}};
  dialog.querySelector('.ap-close').addEventListener('click',close,{signal:events.signal});dialog.querySelector('.ap-done').addEventListener('click',close,{signal:events.signal});dialog.addEventListener('cancel',event=>{event.preventDefault();close();},{signal:events.signal});
  let lastAppearanceRef,lastFontSizeVal,lastPresetsRef;
  function refresh(){
    if(disposed||saving)return;
    const settings=store.current.settings,nextToken=store.info?.token;
    if(lastSignature&&nextToken===lastToken&&settings?.appearance===lastAppearanceRef&&settings?.fontSize===lastFontSizeVal&&settings?.appearancePresets===lastPresetsRef)return;
    const signature=appearanceSignature(settings?.appearance,settings?.fontSize),presetsSignature=JSON.stringify(normalizeAppearancePresets(settings?.appearancePresets));
    if(nextToken!==lastToken){if(dialog.open)dialog.close();nameDialog.close();nameRequest=null;selectedPreset='';lastToken=nextToken;lastSignature='';}
    lastAppearanceRef=settings?.appearance;lastFontSizeVal=settings?.fontSize;lastPresetsRef=settings?.appearancePresets;
    if(signature===lastSignature&&presetsSignature===lastPresetsSignature)return;
    lastSignature=signature;lastPresetsSignature=presetsSignature;state=normalizeAppearance(settings?.appearance,settings?.fontSize);applyAppearance(state);populateFonts();renderValues();
  }
  const unsubscribe=store.subscribe?.(refresh)||(()=>{});populateFonts();selectTab(selectedTab);refresh();
  loadUserFonts(native).then(result=>{if(disposed)return;userFonts=result?.fonts||[];populateFonts();renderValues();if(result?.errors?.length)status.textContent='Some imported fonts need to be reinstalled on this device.';}).catch(error=>{if(!disposed)fail(error);});
  return {element:dialog,open(){if(disposed)return;refresh();if(!dialog.open)dialog.showModal();fontManager.refresh?.();tabs.get(selectedTab).focus();},close,refresh,destroy(){disposed=true;unsubscribe();events.abort();fontManager.destroy?.();nameDialog.close();nameDialog.remove();dialog.close();dialog.remove();}};
}
