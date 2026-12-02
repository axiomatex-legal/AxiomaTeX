import {registerImmutableTeXBytes} from './tex/resources.mjs';
// Closed font catalog: user input never becomes a CSS selector or TeX command.
const make=(id,name,category,cssFamily,license='GUST Font License')=>Object.freeze({id,name,category,cssFamily,cssStack:`"${cssFamily}",${category==='mono'?'monospace':category==='sans'?'sans-serif':'serif'}`,license,bundled:true});
export const BUNDLED_FONTS=Object.freeze([
make('latin-modern','Latin Modern Roman','serif','LM'),make('latin-modern-sans','Latin Modern Sans','sans','AxiomLMSans'),make('latin-modern-mono','Latin Modern Mono','mono','LMMono'),
make('tex-gyre-termes','TeX Gyre Termes','serif','AxiomTGTermes'),make('tex-gyre-pagella','TeX Gyre Pagella','serif','AxiomTGPagella'),make('tex-gyre-schola','TeX Gyre Schola','serif','AxiomTGSchola'),make('tex-gyre-bonum','TeX Gyre Bonum','serif','AxiomTGBonum'),make('tex-gyre-heros','TeX Gyre Heros','sans','AxiomTGHeros'),make('tex-gyre-adventor','TeX Gyre Adventor','sans','AxiomTGAdventor'),make('tex-gyre-cursor','TeX Gyre Cursor','mono','AxiomTGCursor'),make('tex-gyre-chorus','TeX Gyre Chorus','serif','AxiomTGChorus'),
make('nimbus-roman','Nimbus Roman','serif','AxiomNimbusRoman','AGPL-3.0 with font exception'),make('nimbus-sans','Nimbus Sans','sans','AxiomNimbusSans','AGPL-3.0 with font exception'),make('nimbus-sans-narrow','Nimbus Sans Narrow','sans','AxiomNimbusSansNarrow','AGPL-3.0 with font exception'),make('nimbus-mono','Nimbus Mono PS','mono','AxiomNimbusMono','AGPL-3.0 with font exception'),make('urw-palladio','P052 (Palladio)','serif','AxiomPalladio','AGPL-3.0 with font exception'),make('urw-bookman','URW Bookman','serif','AxiomBookman','AGPL-3.0 with font exception'),make('urw-schoolbook','C059 (Schoolbook)','serif','AxiomSchoolbook','AGPL-3.0 with font exception'),make('urw-gothic','URW Gothic','sans','AxiomGothic','AGPL-3.0 with font exception'),make('urw-chancery','Z003 (Chancery)','serif','AxiomChancery','AGPL-3.0 with font exception'),
make('dejavu-serif','DejaVu Serif','serif','AxiomDejaVuSerif','Bitstream Vera / DejaVu'),make('dejavu-sans','DejaVu Sans','sans','AxiomDejaVuSans','Bitstream Vera / DejaVu'),make('dejavu-mono','DejaVu Sans Mono','mono','AxiomDejaVuMono','Bitstream Vera / DejaVu')]);
const systems=[['system-ui','Default interface (Arial)','Arial,Helvetica,sans-serif'],['segoe-ui','Segoe UI','"Segoe UI",Arial,sans-serif'],['arial','Arial','Arial,Helvetica,sans-serif'],['calibri','Calibri','Calibri,Carlito,Arial,sans-serif'],['cambria','Cambria','Cambria,"Cambria Math",Georgia,serif'],['candara','Candara','Candara,Arial,sans-serif'],['corbel','Corbel','Corbel,Arial,sans-serif'],['consolas','Consolas','Consolas,"Courier New",monospace'],['courier-new','Courier New','"Courier New",monospace'],['georgia','Georgia','Georgia,serif'],['tahoma','Tahoma','Tahoma,Arial,sans-serif'],['times-new-roman','Times New Roman','"Times New Roman",Times,serif'],['trebuchet-ms','Trebuchet MS','"Trebuchet MS",Arial,sans-serif'],['verdana','Verdana','Verdana,Arial,sans-serif'],['palatino-linotype','Palatino Linotype','"Palatino Linotype","Book Antiqua",Palatino,serif'],['century-schoolbook','Century Schoolbook','"Century Schoolbook",Georgia,serif'],['book-antiqua','Book Antiqua','"Book Antiqua",Palatino,serif'],['garamond','Garamond','Garamond,Georgia,serif'],['constantia','Constantia','Constantia,Georgia,serif'],['franklin-gothic','Franklin Gothic Medium','"Franklin Gothic Medium",Arial,sans-serif'],['impact','Impact','Impact,sans-serif'],['lucida-console','Lucida Console','"Lucida Console",monospace']];
export const SYSTEM_FONTS=Object.freeze(systems.map(([id,name,cssStack])=>Object.freeze({id,name,cssStack,cssFamily:name,category:'system',bundled:false})));
const pdfCSS={lmodern:'LM,serif','lm-sans':'"AxiomLMSans",sans-serif','lm-mono':'LMMono,monospace',tgtermes:'"AxiomTGTermes",serif',tgpagella:'"AxiomTGPagella",serif',tgschola:'"AxiomTGSchola",serif',tgbonum:'"AxiomTGBonum",serif',tgheros:'"AxiomTGHeros",sans-serif',tgadventor:'"AxiomTGAdventor",sans-serif',tgcursor:'"AxiomTGCursor",monospace',tgchorus:'"AxiomTGChorus",serif'};
const pdf=(id,name,packages,preamble)=>Object.freeze({id,name,cssStack:pdfCSS[id],packages:Object.freeze(packages),preamble});
const tgFamilies={tgtermes:'qtm',tgpagella:'qpl',tgschola:'qcs',tgbonum:'qbk',tgheros:'qhv',tgadventor:'qag',tgcursor:'qcr',tgchorus:'qzc'};
const tg=(id,name,kind='rm')=>pdf(id,name,[id],`\\IfFileExists{axiom-tex-gyre.map}{\\pdfmapfile{+axiom-tex-gyre.map}}{}\n\\usepackage{${id}}\n\\renewcommand{\\${kind}default}{${tgFamilies[id]}}\n\\renewcommand{\\familydefault}{\\${kind}default}`);
const lmPreamble='\\usepackage{lmodern}\n\\renewcommand{\\rmdefault}{lmr}\n\\renewcommand{\\sfdefault}{lmss}\n\\renewcommand{\\ttdefault}{lmtt}';
export const PDF_FONTS=Object.freeze([pdf('lmodern','Latin Modern Roman (default)',['lmodern'],lmPreamble+'\n\\renewcommand{\\familydefault}{\\rmdefault}'),pdf('lm-sans','Latin Modern Sans',['lmodern'],lmPreamble+'\n\\renewcommand{\\familydefault}{\\sfdefault}'),pdf('lm-mono','Latin Modern Mono',['lmodern'],lmPreamble+'\n\\renewcommand{\\familydefault}{\\ttdefault}'),tg('tgtermes','TeX Gyre Termes'),tg('tgpagella','TeX Gyre Pagella'),tg('tgschola','TeX Gyre Schola'),tg('tgbonum','TeX Gyre Bonum'),tg('tgheros','TeX Gyre Heros','sf'),tg('tgadventor','TeX Gyre Adventor','sf'),tg('tgcursor','TeX Gyre Cursor','tt'),tg('tgchorus','TeX Gyre Chorus')]);
export const BUNDLED_TEX_FONT_PACKAGES=Object.freeze(PDF_FONTS.flatMap(f=>f.packages).filter((p,i,a)=>a.indexOf(p)===i));
export function isPDFFont(id){return PDF_FONTS.some(f=>f.id===id)}
const BUSYTEX_OTF_FONTS=Object.freeze({
  tgtermes:['setmainfont','TeX Gyre Termes','\\rmdefault'],
  tgpagella:['setmainfont','TeX Gyre Pagella','\\rmdefault'],
  tgschola:['setmainfont','TeX Gyre Schola','\\rmdefault'],
  tgbonum:['setmainfont','TeX Gyre Bonum','\\rmdefault'],
  tgheros:['setsansfont','TeX Gyre Heros','\\sfdefault'],
  tgadventor:['setsansfont','TeX Gyre Adventor','\\sfdefault'],
  tgcursor:['setmonofont','TeX Gyre Cursor','\\ttdefault'],
  tgchorus:['setmainfont','TeX Gyre Chorus','\\rmdefault'],
});
export function pdfFontPreamble(id,{compiler='pdflatex'}={}){
  const entry=PDF_FONTS.find(f=>f.id===id)||PDF_FONTS[0];
  if(compiler==='pdflatex')return entry.preamble;
  // BusyTeX (XeLaTeX & LuaLaTeX) bundles all 8 TeX Gyre OpenType families in
  // texlive-recommended.data. Guard with \ifdefined so full documents without
  // fontspec still fall back cleanly, and keep lmodern on \familydefault alone
  // so user-written \setmainfont declarations are never overwritten.
  if((compiler==='xelatex'||compiler==='lualatex')&&Object.hasOwn(BUSYTEX_OTF_FONTS,entry.id)){
    const [setter,family,def]=BUSYTEX_OTF_FONTS[entry.id];
    return `\\ifdefined\\${setter}\\${setter}{${family}}\\fi\n\\renewcommand{\\familydefault}{${def}}`;
  }
  // TeXyoN (lean pack: Latin Modern .otf only) and default Latin Modern choices
  // keep native TU OpenType Latin Modern without legacy OT1/Type1 lmodern.sty.
  if(entry.id==='lm-sans'||entry.id==='tgheros'||entry.id==='tgadventor')return '\\renewcommand{\\familydefault}{\\sfdefault}';
  if(entry.id==='lm-mono'||entry.id==='tgcursor')return '\\renewcommand{\\familydefault}{\\ttdefault}';
  return '\\renewcommand{\\familydefault}{\\rmdefault}';
}
export function pdfFontPackages(id){return [...(PDF_FONTS.find(f=>f.id===id)||PDF_FONTS[0]).packages]}
/** Explicit Live-only typography override. Empty means retain document fonts;
 * no unsupported family or user text can introduce TeX commands. These prose
 * packages leave the document's mathematical family unchanged. */
export function liveProseFont(id){
 const font=PDF_FONTS.find(item=>item.id===id);
 return font?{fontFamily:font.id,preamble:font.preamble,packages:[...font.packages]}:null;
}
export function fontCSS(id){const known=BUNDLED_FONTS.find(f=>f.id===id)||SYSTEM_FONTS.find(f=>f.id===id);if(known)return known.cssStack;if(/^user-[a-f0-9]{32}$/.test(id||''))return `"AxiomUser_${id.slice(5)}",serif`;return 'Arial,Helvetica,sans-serif'}
export const FONT_WEBSITES=Object.freeze({google:{name:'Google Fonts (open fonts)',url:'https://fonts.google.com/'},myfonts:{name:'MyFonts (purchase fonts)',url:'https://www.myfonts.com/'},fontspring:{name:'Fontspring (purchase fonts)',url:'https://www.fontspring.com/'},adobe:{name:'Adobe Fonts',url:'https://fonts.adobe.com/'}});
let bundledResources=null;
function registerFontResources(payload){
 if(!payload||payload.ok===false)return payload;
 const list=Array.isArray(payload)?payload:payload.resources||payload.texResources;
 if(!Array.isArray(list))return payload;
 const mapped=list.map(item=>{
  if(item?.bytes&&(item.bytes instanceof Uint8Array||ArrayBuffer.isView(item.bytes))){
   const u8=item.bytes instanceof Uint8Array?item.bytes:new Uint8Array(item.bytes.buffer,item.bytes.byteOffset,item.bytes.byteLength);
   if(typeof item.sha256==='string')registerImmutableTeXBytes(u8,item.sha256);
   return {...item,bytes:u8};
  }
  return item;
 });
 return Array.isArray(payload)?mapped:{...payload,resources:mapped};
}
export async function pdfFontResources(id='lmodern',native=globalThis.Native){
 if(!isPDFFont(id))return {ok:false,error:'Choose a bundled PDF font family.',resources:[]};
 if(['lmodern','lm-sans','lm-mono'].includes(id))return {ok:true,resources:[]};
 if(native?.fontResources)return registerFontResources(await native.fontResources(id,{familyOnly:true,binary:true}));
 if(!bundledResources)bundledResources=(async()=>{
  const r=await fetch(new URL('./fonts/tex-resources.json',import.meta.url));if(!r.ok)throw Error('Could not load the PDF font catalog.');const manifest=await r.json();if(manifest.version!==1||!Array.isArray(manifest.resources)||manifest.resources.length>1500)throw Error('Invalid PDF font catalog.');
  const result=[];for(let i=0;i<manifest.resources.length;i+=24){result.push(...await Promise.all(manifest.resources.slice(i,i+24).map(async item=>{
   if(!/^texmf\/(?:[a-zA-Z0-9._+-]+\/)*[a-zA-Z0-9._+-]+$/.test(item.path)||item.path.split('/').some(p=>p==='.'||p==='..'))throw Error('Invalid PDF font path.');
   const response=await fetch(new URL('./fonts/tex-resources/'+item.path,import.meta.url));if(!response.ok)throw Error('Could not load a PDF font file.');const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length!==item.bytes)throw Error('A PDF font file is incomplete.');
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');if(hash!==item.sha256)throw Error('A PDF font file failed its integrity check.');
   registerImmutableTeXBytes(bytes,item.sha256);
   return {path:item.path,bytes,sha256:item.sha256};
  })))}return result;
 })().catch(error=>{bundledResources=null;throw error});
 try{return {ok:true,resources:await bundledResources}}catch(error){return {ok:false,error:error.message,resources:[]}}
}
/** Register the bundled stylesheet and sanitized app-owned font files. The
 * module itself has no DOM side effects, so pure helpers also work in Node. */
export async function loadUserFonts(native=globalThis.Native){
 if(typeof document==='undefined')return {fonts:[],errors:[]};
 if(!document.querySelector('link[data-axiom-font-catalog]')){const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./fonts/catalog.css',import.meta.url).href;link.dataset.axiomFontCatalog='';document.head.append(link)}
 if(!native?.listFonts)return {fonts:[],errors:[]};const result=await native.listFonts();if(!result?.ok)throw Error(result?.error||'Could not load imported fonts.');const fonts=[],errors=[...(result.errors||[])];
 for(const f of result.fonts||[]){
  if(!/^user-[a-f0-9]{32}$/.test(f.id||'')||!/^data:font\/(ttf|otf);base64,[A-Za-z0-9+/=]+$/.test(f.dataUrl||'')){errors.push('An imported font entry is invalid.');continue}
  try{const family=`AxiomUser_${f.id.slice(5)}`;if(![...document.fonts].some(face=>face.family===family)){const face=new FontFace(family,`url("${f.dataUrl}")`,{weight:String(f.weight||400),style:f.style==='italic'?'italic':'normal'});await face.load();document.fonts.add(face)}fonts.push({...f,cssFamily:family,cssStack:fontCSS(f.id),category:'imported'})}catch(error){errors.push(`${f.name}: ${error.message||'Font could not be displayed.'}`)}
 }return {fonts,errors};
}
