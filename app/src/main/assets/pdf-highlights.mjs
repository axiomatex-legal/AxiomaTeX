/** Persistent, text-anchored PDF highlights. Stored records deliberately contain
 * no page rectangles: every preview/export resolves text against the current
 * PDF and computes new quadrilaterals, so a reflow cannot highlight stale ink. */
export const HIGHLIGHT_COLORS = Object.freeze([
  {name:'Yellow',value:'#ffe66d'}, {name:'Green',value:'#9ce6ad'},
  {name:'Blue',value:'#91d4ff'}, {name:'Pink',value:'#ffadc7'},
  {name:'Purple',value:'#d3b6ff'},
]);
const MAX_HIGHLIGHTS=500,MAX_TEXT=2000000,MAX_QUOTE=10000,CONTEXT=64,MAX_BYTES=64*1024*1024;
const hex=value=>/^#[\da-f]{6}$/i.test(value||'');
const boundedInt=(value,max=MAX_TEXT)=>Number.isInteger(value)&&value>=0&&value<=max;
const clean=value=>String(value??'').replace(/\s+/gu,' ').trim();
let pdfModulePromise,writerPromise;

/** A small deterministic content fingerprint; never used for cryptography. */
export function highlightTextHash(value){
  let first=2166136261,second=0x9e3779b9;const text=String(value);
  for(let i=0;i<text.length;i++){first=Math.imul(first^text.charCodeAt(i),16777619);second=Math.imul(second^text.charCodeAt(i),2246822519);}
  return (first>>>0).toString(16).padStart(8,'0')+(second>>>0).toString(16).padStart(8,'0')+':'+text.length;
}

export function normalizePDFHighlights(value){
  if(!Array.isArray(value))return [];
  const seen=new Set(),result=[];
  for(const row of value.slice(0,MAX_HIGHLIGHTS)){
    if(!row||typeof row!=='object'||row.v!==1||typeof row.id!=='string'||!/^[\w-]{1,80}$/.test(row.id)||seen.has(row.id)||!hex(row.color)||typeof row.quote!=='string'||!row.quote.trim()||row.quote.length>MAX_QUOTE||!boundedInt(row.start)||!boundedInt(row.end)||row.end<=row.start||typeof row.textHash!=='string'||!/^[a-f0-9]{16}:\d{1,7}$/.test(row.textHash))continue;
    const prefix=String(row.prefix??'').slice(-CONTEXT),suffix=String(row.suffix??'').slice(0,CONTEXT);
    const item={v:1,id:row.id,color:row.color.toLowerCase(),quote:row.quote,prefix,suffix,start:row.start,end:row.end,textHash:row.textHash};
    if(row.ambiguous===true)item.ambiguous=true;
    const source=row.sourceAnchor;
    if(source&&typeof source.exact==='string'&&source.exact===row.quote&&boundedInt(source.start)&&boundedInt(source.end)&&source.end-source.start===source.exact.length){
      item.sourceAnchor={exact:source.exact,prefix:String(source.prefix??'').slice(-CONTEXT),suffix:String(source.suffix??'').slice(0,CONTEXT),start:source.start,end:source.end};
    }
    seen.add(item.id);result.push(item);
  }
  return result;
}

function allOccurrences(text,quote){
  const values=[];if(!quote)return values;let index=0;
  while(values.length<1000&&(index=text.indexOf(quote,index))!==-1){values.push(index);index+=1;}
  return values;
}
function commonBefore(first,second){let count=0;while(count<first.length&&count<second.length&&first[first.length-count-1]===second[second.length-count-1])count++;return count;}
function commonAfter(first,second){let count=0;while(count<first.length&&count<second.length&&first[count]===second[count])count++;return count;}

/** Repeated passages are never relocated by nearest-offset guessing. A unique
 * context winner is required whenever the rendered document text changes. */
export function resolveQuoteAnchor(text,anchor,{allowUnique=false}={}){
  const quote=anchor.quote??anchor.exact;
  if(!quote)return null;
  const matches=allOccurrences(text,quote);if(!matches.length||matches.length===1000)return null;
  const scored=matches.map(start=>{
    const before=commonBefore(anchor.prefix||'',text.slice(Math.max(0,start-CONTEXT),start));
    const after=commonAfter(anchor.suffix||'',text.slice(start+quote.length,start+quote.length+CONTEXT));
    return {start,end:start+quote.length,score:before+after,before,after};
  }).sort((a,b)=>b.score-a.score);
  const best=scored[0],available=(anchor.prefix||'').length+(anchor.suffix||'').length;
  if(scored.length>1&&best.score===scored[1].score)return null;
  if(best.score<Math.min(12,available)&&!(allowUnique&&matches.length===1))return null;
  return {start:best.start,end:best.end};
}

export function createHighlightRecord(index,start,end,color='#ffe66d',source=''){
  if(!index||!boundedInt(start)||!boundedInt(end)||start>=end||end>index.text.length)throw Error('Select PDF text before adding a highlight.');
  while(start<end&&/\s/u.test(index.text[start]))start++;
  while(end>start&&/\s/u.test(index.text[end-1]))end--;
  const quote=index.text.slice(start,end);
  if(!quote||quote.length>MAX_QUOTE)throw Error('Select between 1 and 10,000 text characters.');
  const item={v:1,id:globalThis.crypto?.randomUUID?.()||'hl-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),color:hex(color)?color:'#ffe66d',quote,prefix:index.text.slice(Math.max(0,start-CONTEXT),start),suffix:index.text.slice(end,end+CONTEXT),start,end,textHash:index.hash||highlightTextHash(index.text)};
  const resolved=resolveQuoteAnchor(index.text,item);
  if(!resolved||resolved.start!==item.start)item.ambiguous=true;
  const text=clean(source),matches=allOccurrences(text,quote);
  if(matches.length===1){const at=matches[0];item.sourceAnchor={exact:quote,prefix:text.slice(Math.max(0,at-CONTEXT),at),suffix:text.slice(at+quote.length,at+quote.length+CONTEXT),start:at,end:at+quote.length};}
  return item;
}

export function resolveHighlightRecord(record,index,source=''){
  if(!index||!record)return null;
  if(record.textHash===index.hash&&index.text.slice(record.start,record.end)===record.quote)return {start:record.start,end:record.end};
  if(record.ambiguous)return null;
  // A quote once tied to source must still have a trustworthy source location.
  // If it was deleted, an identical word elsewhere is not a replacement.
  if(record.sourceAnchor&&!resolveQuoteAnchor(clean(source),record.sourceAnchor))return null;
  return resolveQuoteAnchor(index.text,record,{allowUnique:!!record.sourceAnchor});
}

function normalizeRun(value){
  const text=String(value??''),map=[],parts=[];let white=false;
  for(let i=0;i<text.length;i++){
    if(/\s/u.test(text[i])){if(!white){parts.push(' ');map.push(i);}white=true;}
    else{parts.push(text[i]);map.push(i);white=false;}
  }
  map.push(text.length);return {text:parts.join(''),map};
}

/** Pure index constructor used by the browser adapter and regression tests. */
export function indexPDFText(pageContents,{measure}={}){
  const runs=[],pages=[],chunks=[];let offset=0,previous=null;
  for(let p=0;p<pageContents.length;p++){
    const page=pageContents[p],items=page.content?.items||page.items||[],styles=page.content?.styles||page.styles||{},pageRuns=[];
    for(let itemIndex=0;itemIndex<items.length;itemIndex++){
      const item=items[itemIndex];if(typeof item.str!=='string')continue;
      const normalized=normalizeRun(item.str);
      if(chunks.length&&/\s$/u.test(chunks[chunks.length-1])&&/^\s/u.test(normalized.text)){normalized.text=normalized.text.slice(1);normalized.map.shift();}
      if(offset+normalized.text.length>MAX_TEXT)throw Error('This PDF has too much text to annotate. Use a document with fewer than two million text characters.');
      // Preserve adjacent styled fragments within a word. A line/page break or
      // actual inter-word gap adds a space; font changes alone do not.
      let separator=previous&&(previous.page!==p||previous.item.hasEOL);
      if(previous&&!separator){const t=previous.item.transform||[1,0,0,1,0,0],u=Math.hypot(t[0],t[1])||1,next=item.transform||t,dx=next[4]-(t[4]+t[0]/u*(previous.item.width||0)),dy=next[5]-(t[5]+t[1]/u*(previous.item.width||0));separator=Math.hypot(dx,dy)>Math.max(.5,Math.hypot(t[2],t[3])*.12);}
      if(separator&&chunks.length&&normalized.text&&!/\s$/u.test(chunks[chunks.length-1])&&!/^\s/u.test(normalized.text)){chunks.push(' ');offset++;}
      const run={page:page.pageNumber||p+1,itemIndex,raw:item.str,text:normalized.text,map:normalized.map,start:offset,end:offset+normalized.text.length,transform:item.transform||[1,0,0,1,0,0],width:Math.max(0,Number(item.width)||0),height:Math.abs(Number(item.height)||0),dir:item.dir,style:styles[item.fontName]||{}};
      if(measure&&run.raw.length<=4096){const total=measure(run,run.raw);if(total>0&&Number.isFinite(total)){run.advances=new Float32Array(run.text.length+1);for(let n=1;n<run.text.length;n++){const rawAdv=measure(run,run.raw.slice(0,run.map[n]))/total;run.advances[n]=Math.max(run.advances[n-1],Math.min(1,Number.isFinite(rawAdv)?rawAdv:n/run.text.length));}run.advances[run.text.length]=1;}}
      runs.push(run);pageRuns.push(run);chunks.push(normalized.text);offset=run.end;
      previous={item,page:p};
    }
    pages.push({number:page.pageNumber||p+1,runs:pageRuns,view:page.view,rotation:page.rotation||0});
  }
  const text=chunks.join('');return {text,hash:highlightTextHash(text),runs,pages};
}

function textFraction(run,offset){
  if(offset<=0)return 0;if(offset>=run.text.length)return 1;
  const rawOffset=run.map[offset]??offset;
  if(run.advances&&Number.isFinite(run.advances[offset]))return run.advances[offset];
  return rawOffset/Math.max(1,run.raw.length);
}
function validSelectionQuad(quad){
  if(!Array.isArray(quad)||quad.length!==8||!quad.every(v=>Number.isFinite(v)&&Math.abs(v)<=100000))return false;
  const points=[[quad[0],quad[1]],[quad[2],quad[3]],[quad[6],quad[7]],[quad[4],quad[5]]];
  const crosses=points.map((p,i)=>{const q=points[(i+1)%4],r=points[(i+2)%4];return (q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0]);});
  return crosses.every(n=>Math.abs(n)>=0.0001)&&crosses.every(n=>Math.sign(n)===Math.sign(crosses[0]));
}

export function highlightQuadrilaterals(index,range,{limit=1000,strict=false}={}){
  const segments=[];
  if(!range)return segments;
  for(const run of index.runs){
    if(run.end<=range.start||run.start>=range.end||!run.text.trim()||run.dir==='ttb'||!(run.width>0))continue;
    const from=Math.max(0,range.start-run.start),to=Math.min(run.text.length,range.end-run.start),[a,b,c,d,x,y]=run.transform;
    const unit=Math.hypot(a,b);
    if(!(unit>1e-9))continue;
    const height=Math.hypot(c,d)||run.height||12,ux=a/unit,uy=b/unit;
    let left=textFraction(run,from),right=textFraction(run,to);
    if(!(right>left))continue;
    if(run.dir==='rtl')[left,right]=[1-right,1-left];
    const ascent=Number.isFinite(run.style.ascent)?run.style.ascent:.85,descent=Number.isFinite(run.style.descent)?run.style.descent:-.2;
    const top=Math.max(.55,Math.min(1.4,ascent))*height,bottom=Math.min(-.05,Math.max(-.5,descent))*height;
    const point=(fraction,vertical)=>[x+ux*run.width*fraction-uy*vertical,y+uy*run.width*fraction+ux*vertical];
    const quad=[...point(left,top),...point(right,top),...point(left,bottom),...point(right,bottom)];
    if(validSelectionQuad(quad)){
      if(segments.length>=limit){if(strict)throw Error('Select a shorter passage: up to 1,000 text fragments per annotation.');break;}
      segments.push({page:run.page,quad});
    }
  }
  return segments;
}

async function pdfLibrary(){
  if(!pdfModulePromise)pdfModulePromise=import('./vendor/pdf.mjs').then(mod=>{mod.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.mjs',import.meta.url).href;return mod;});
  return pdfModulePromise;
}
function validBytes(value){const bytes=value instanceof Uint8Array?value:new Uint8Array(value||0);if(!bytes.length||bytes.length>MAX_BYTES)throw Error('Choose a PDF smaller than 64 MB.');return bytes;}

export async function buildPDFHighlightIndex(value,{isCurrent=()=>true}={}){
  const bytes=validBytes(value),pdfjs=await pdfLibrary();
  const check=()=>{if(!isCurrent()){const error=Error('PDF annotation indexing was cancelled.');error.name='AbortError';throw error;}};
  check();
  const loading=pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:false,disableFontFace:false,cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href,cMapPacked:true,standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href,wasmUrl:new URL('./vendor/wasm/',import.meta.url).href,iccUrl:new URL('./vendor/iccs/',import.meta.url).href});
  try{
    const pdf=await loading.promise;check();if(pdf.numPages>5000)throw Error('This PDF has too many pages to annotate.');
    const contents=[];const context=globalThis.document?.createElement('canvas').getContext('2d');
    for(let pageNumber=1;pageNumber<=pdf.numPages;pageNumber++){
      check();
      const page=await pdf.getPage(pageNumber),[content]=await Promise.all([page.getTextContent(),page.getOperatorList()]);
      check();
      for(const [name,style] of Object.entries(content.styles))try{const font=page.commonObjs.get(name);if(font?.loadedName&&!font.isType3Font)style.fontFamily='"'+font.loadedName+'"';}catch{}
      contents.push({pageNumber,content,view:[...page.view],rotation:page.rotate});page.cleanup();
    }
    if(globalThis.document?.fonts)await document.fonts.ready;
    check();
    return indexPDFText(contents,{measure:context?(run,text)=>{context.font=Math.hypot(run.transform[2],run.transform[3])+'px '+(run.style.fontFamily||'serif');return context.measureText(text).width;}:undefined});
  }finally{await loading.destroy();}
}

/** Add standards-based /Highlight annotations with an explicit /AP stream.
 * Normal alpha blending remains visible on light, dark, and custom paper;
 * original fonts, links,
 * page content, and selectable text are retained. */
export async function writePDFHighlightAnnotations(value,annotations){
  const bytes=validBytes(value);if(!annotations?.length)return bytes.slice();
  if(!writerPromise)writerPromise=import('./vendor/pdf-lib.mjs');
  const {PDFDocument,PDFName,PDFString,PDFHexString,PDFArray}=await writerPromise;
  const pdf=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});
  const pages=pdf.getPages(),context=pdf.context;
  for(const record of annotations.slice(0,MAX_HIGHLIGHTS)){
    const color=(hex(record.color)?record.color:'#ffe66d').slice(1).match(/../g).map(v=>parseInt(v,16)/255),byPage=new Map();
    for(const part of (record.segments||[]).slice(0,1000)){
      if(!Number.isInteger(part.page)||part.page<1||part.page>pages.length||!Array.isArray(part.quad)||part.quad.length!==8||!part.quad.every(v=>Number.isFinite(v)&&Math.abs(v)<100000))continue;
      const values=byPage.get(part.page)||[];values.push(part.quad);byPage.set(part.page,values);
    }
    for(const [number,quads] of byPage){
      const page=pages[number-1],flat=quads.flat(),xs=flat.filter((_,i)=>i%2===0),ys=flat.filter((_,i)=>i%2===1),rect=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      if(rect[2]-rect[0]<.01||rect[3]-rect[1]<.01)continue;
      const decimals=value=>Number(value.toFixed(5)).toString();
      const paths=quads.map(q=>`${decimals(q[0]-rect[0])} ${decimals(q[1]-rect[1])} m ${decimals(q[2]-rect[0])} ${decimals(q[3]-rect[1])} l ${decimals(q[6]-rect[0])} ${decimals(q[7]-rect[1])} l ${decimals(q[4]-rect[0])} ${decimals(q[5]-rect[1])} l h f`).join('\n');
      const appearance=context.flateStream(`q /GS0 gs ${color.map(decimals).join(' ')} rg\n${paths}\nQ`,{Type:'XObject',Subtype:'Form',BBox:[0,0,rect[2]-rect[0],rect[3]-rect[1]],Resources:{ExtGState:{GS0:{Type:'ExtGState',BM:'Normal',CA:.42,ca:.42}}}});
      const dict=context.obj({Type:'Annot',Subtype:'Highlight',Rect:rect,QuadPoints:flat,C:color,CA:.42,F:4,NM:PDFString.of('AxiomaTeX-'+String(record.id||'')),T:PDFString.of('AxiomaTeX'),Contents:PDFHexString.fromText(String(record.quote||'').slice(0,MAX_QUOTE)),AP:{N:context.register(appearance)},P:page.ref});
      let existing=page.node.lookupMaybe(PDFName.of('Annots'),PDFArray);if(!existing){existing=context.obj([]);page.node.set(PDFName.of('Annots'),existing);}existing.push(context.register(dict));
    }
  }
  return pdf.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
}

export async function exportPDFHighlights(value,{source='',highlights=[],index}={}){
  const records=normalizePDFHighlights(highlights);if(!records.length)return validBytes(value).slice();
  const current=index||await buildPDFHighlightIndex(value),annotations=[];
  for(const record of records){const range=resolveHighlightRecord(record,current,source);if(range){const segments=highlightQuadrilaterals(current,range);if(segments.length)annotations.push({...record,segments});}}
  return writePDFHighlightAnnotations(value,annotations);
}

function button(label,text){const node=document.createElement('button');node.type='button';node.title=label;node.setAttribute('aria-label',label);node.textContent=text;return node;}
function sameBytes(a,b){return a===b||a?.buffer===b?.buffer&&a?.byteOffset===b?.byteOffset&&a?.byteLength===b?.byteLength;}

export function selectedDivOffsets(range,div){
  if(!range||!div||!range.intersectsNode(div))return null;
  const doc=div.ownerDocument||(typeof document!=='undefined'?document:null);
  if(typeof doc?.createTreeWalker==='function'&&typeof range.comparePoint==='function'){
    const walker=doc.createTreeWalker(div,4);let node,offset=0,first=Infinity,last=-1;
    while((node=walker.nextNode())){
      const length=(node.textContent??node.nodeValue??'').length;
      if(range.intersectsNode(node)&&!(range.comparePoint(node,0)===1||range.comparePoint(node,length)===-1)){
        const from=range.startContainer===node?range.startOffset:0,to=range.endContainer===node?range.endOffset:length;
        if(from<to){first=Math.min(first,offset+from);last=Math.max(last,offset+to);}
      }
      offset+=length;
    }
    return first<last?{from:first,to:last}:null;
  }
  const total=div.textContent?.length||0;if(!total)return null;
  const childOffset=(container,childIndex)=>{
    let chars=0;const kids=container.childNodes||[];
    for(let k=0;k<Math.min(childIndex,kids.length);k++)chars+=(kids[k].textContent??kids[k].nodeValue??'').length;
    return chars;
  };
  const text=div.firstChild;
  let from=0,to=total;
  if(range.startContainer===text&&text?.nodeType===3)from=range.startOffset;
  else if(range.startContainer===div)from=childOffset(div,range.startOffset);
  else if(div.contains(range.startContainer))return null;
  if(range.endContainer===text&&text?.nodeType===3)to=range.endOffset;
  else if(range.endContainer===div)to=childOffset(div,range.endOffset);
  else if(div.contains(range.endContainer))return null;
  return from<to?{from,to}:null;
}

/** Small, non-floating controls: selection never opens a panel over prose.
 * getState/onChange use note.pdfHighlights, an array of normalized records. */
export function createPDFHighlighter({container,toolbar,getState,onChange=()=>{},onError=()=>{},onPageRequest}){
  if(!container||!toolbar||typeof getState!=='function')throw TypeError('PDF highlights need a page container, toolbar, and note state.');
  if(!document.querySelector('link[data-pdf-highlights],link[href$="pdf-highlights.css"]')){const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./pdf-highlights.css',import.meta.url).href;link.dataset.pdfHighlights='true';document.head.append(link);}
  let indexingTimer=null,index=null,documentBytes=null,documentId=null,documentSource='',generation=0,indexPromise=null,indexFailed=false,indexFailedAt=0,selectionRange=null,selectedId=null,destroyed=false,visible=true;
  const pages=new Map(),abort=new AbortController(),details=document.createElement('details');details.className='pdf-highlights-controls';
  const summary=document.createElement('summary');summary.textContent='Highlights';summary.title='Highlight selected PDF text; colors are retained when exported.';
  const controls=document.createElement('div');controls.className='pdf-highlights-actions';
  const palette=document.createElement('select');palette.setAttribute('aria-label','PDF highlight color');palette.title='PDF highlight color';for(const color of HIGHLIGHT_COLORS){const option=document.createElement('option');option.value=color.value;option.textContent=color.name;palette.append(option);}
  const add=button('Highlight selected PDF text','Highlight'),remove=button('Remove highlights from the selected text','Remove'),list=document.createElement('select');list.setAttribute('aria-label','Saved PDF highlights');list.title='Select a saved highlight to locate, recolor, or remove it.';
  const recolor=button('Change the selected highlight color','Recolor'),status=document.createElement('span');status.className='pdf-highlight-status';status.setAttribute('role','status');
  controls.append(palette,add,remove,list,recolor,status);details.append(summary,controls);toolbar.append(details);
  const state=()=>getState()||{},records=()=>normalizePDFHighlights(state().highlights);
  const active=()=>!destroyed&&index&&String(state().id??'')===documentId&&String(state().source??'')===documentSource;
  function updateControls(){
    if(destroyed)return;
    const all=records(),resolved=active()?all.filter(record=>resolveHighlightRecord(record,index,documentSource)):[],saved=selectedId;
    list.replaceChildren();const initial=document.createElement('option');initial.value='';initial.textContent=all.length?`${all.length} saved`:'Saved highlights';list.append(initial);
    for(const record of all){const option=document.createElement('option');option.value=record.id;const located=resolved.some(r=>r.id===record.id);option.textContent=(located?'':'Needs review · ')+record.quote.replace(/\s+/g,' ').slice(0,65);list.append(option);}
    list.value=all.some(r=>r.id===saved)?saved:'';if(!list.value)selectedId=null;
    add.disabled=!active()||!selectionRange||all.length>=MAX_HIGHLIGHTS;remove.disabled=!selectedId&&(!active()||!selectionRange);recolor.disabled=!selectedId;list.disabled=!all.length;
    const pending=all.length-resolved.length;status.textContent=!index?'Select text after the PDF renders.':!active()?'Wait for the current note to finish rendering.':pending?`${pending} highlight${pending===1?' needs':'s need'} review after text changes.`:selectionRange?'Selection ready.':all.length?'Select text to add or remove a highlight.':'Select PDF text, then Highlight.';
    summary.textContent='Highlights'+(all.length?' ('+all.length+')':'');
  }
  function paint(){
    for(const view of pages.values())view.overlay.replaceChildren();
    if(active())for(const record of records()){
      const range=resolveHighlightRecord(record,index,documentSource);if(!range)continue;
      for(const part of highlightQuadrilaterals(index,range)){
        const view=pages.get(part.page);if(!view)continue;
        const points=[];for(let i=0;i<8;i+=2)points.push(view.viewport.convertToViewportPoint(part.quad[i],part.quad[i+1]));
        const polygon=document.createElementNS('http://www.w3.org/2000/svg','polygon');polygon.setAttribute('points',[points[0],points[1],points[3],points[2]].map(p=>p.join(',')).join(' '));polygon.setAttribute('fill',record.color);polygon.dataset.highlightId=record.id;if(record.id===selectedId){polygon.setAttribute('stroke',record.color);polygon.setAttribute('stroke-width','1.5');}view.overlay.append(polygon);
      }
    }
    updateControls();
  }
  function captureSelection(event){
    // A native textarea selection is unrelated to PDF text. Reading its DOM
    // Selection can force layout of the entire large source document; there
    // is also nothing to capture until a PDF text layer has been registered.
    if(!visible||destroyed||!pages.size)return;
    const activeEl=document.activeElement;
    if(event?.target?.nodeName==='TEXTAREA'||event?.target?.nodeName==='INPUT'||
      activeEl?.nodeName==='TEXTAREA'||activeEl?.nodeName==='INPUT'||activeEl?.isContentEditable){
      if(selectionRange&&!details.contains(activeEl)){selectionRange=null;updateControls();}
      return;
    }
    const selected=document.getSelection();
    if(!active()){
      if(selected?.rangeCount&&container.contains(selected.anchorNode)&&!selected.isCollapsed){
        const deliberate=event?.type==='pointerup'||event?.type==='keyup';
        const allowRetry=deliberate&&(!indexFailed||Date.now()-indexFailedAt>=2000);
        if(!indexFailed||allowRetry)ensureIndex({retry:allowRetry}).then(()=>{if(active())captureSelection();});
      }
      return;
    }if(!selected?.rangeCount||selected.isCollapsed){if(selectionRange&&!details.contains(document.activeElement)){selectionRange=null;updateControls();}return;}
    const range=selected.getRangeAt(0);if(!container.contains(range.startContainer)||!container.contains(range.endContainer))return;
    let start=Infinity,end=-1;
    for(const [number,view] of pages){
      const page=index.pages.find(p=>p.number===number);if(!page)continue;
      for(let i=0;i<view.textDivs.length;i++){
        const div=view.textDivs[i],run=page.runs[i];if(!run||!div)continue;
        const slice=selectedDivOffsets(range,div);if(!slice)continue;
        const mapOffset=raw=>{let n=0;while(n<run.map.length-1&&run.map[n]<raw)n++;return n;};
        start=Math.min(start,run.start+mapOffset(slice.from));end=Math.max(end,run.start+mapOffset(slice.to));
      }
    }
    selectionRange=start<end?{start,end}:null;selectedId=null;updateControls();
  }
  function commit(next){onChange(normalizePDFHighlights(next));paint();}
  add.addEventListener('pointerdown',event=>event.preventDefault(),{signal:abort.signal});remove.addEventListener('pointerdown',event=>event.preventDefault(),{signal:abort.signal});recolor.addEventListener('pointerdown',event=>event.preventDefault(),{signal:abort.signal});
  add.addEventListener('click',()=>{try{if(!active()||!selectionRange)return;const all=records();if(all.length>=MAX_HIGHLIGHTS)throw Error('A note can have up to 500 highlights.');if(!highlightQuadrilaterals(index,selectionRange,{strict:true}).length)throw Error('This text orientation cannot be highlighted. Select horizontal or rotated text.');const record=createHighlightRecord(index,selectionRange.start,selectionRange.end,palette.value,documentSource);all.push(record);selectedId=record.id;selectionRange=null;document.getSelection()?.removeAllRanges();commit(all);}catch(error){onError(error.message);}},{signal:abort.signal});
  remove.addEventListener('click',()=>{if(!selectedId&&!active())return;const remaining=records().filter(record=>{if(selectedId)return record.id!==selectedId;const range=resolveHighlightRecord(record,index,documentSource);return !selectionRange||!range||range.end<=selectionRange.start||range.start>=selectionRange.end;});selectedId=null;commit(remaining);},{signal:abort.signal});
  recolor.addEventListener('click',()=>{if(selectedId)commit(records().map(record=>record.id===selectedId?{...record,color:palette.value}:record));},{signal:abort.signal});
  list.addEventListener('change',async()=>{
    selectedId=list.value||null;selectionRange=null;const token=generation,id=selectedId;paint();
    if(onPageRequest&&id){
      await ensureIndex({retry:true});if(destroyed||token!==generation||id!==selectedId||!active())return;
      const record=records().find(record=>record.id===id),range=record&&resolveHighlightRecord(record,index,documentSource),page=range&&highlightQuadrilaterals(index,range)[0]?.page;
      if(page&&(!pages.has(page)||pages.get(page)?.wrapper?.hidden))await onPageRequest(page);
      if(destroyed||token!==generation||id!==selectedId)return;paint();
    }
    const target=[...pages.values()].flatMap(view=>[...view.overlay.querySelectorAll('[data-highlight-id]')]).find(node=>node.dataset.highlightId===selectedId);target?.closest('.pdf-page,.local-pdf-page,[data-page]')?.scrollIntoView({block:'nearest'});
  },{signal:abort.signal});
  document.addEventListener('selectionchange',captureSelection,{signal:abort.signal});container.addEventListener('pointerup',captureSelection,{signal:abort.signal});container.addEventListener('keyup',captureSelection,{signal:abort.signal});
  function ensureIndex({retry=false}={}){
    if(destroyed||!documentBytes)return Promise.resolve(null);
    if(indexPromise)return indexPromise;
    if(indexFailed&&!retry)return Promise.resolve(null);
    clearTimeout(indexingTimer);indexingTimer=null;const token=generation,bytes=documentBytes;
    indexFailed=false;
    status.textContent='Preparing PDF highlights…';
    indexPromise=buildPDFHighlightIndex(bytes,{isCurrent:()=>!destroyed&&token===generation}).then(result=>{if(destroyed||token!==generation)return null;index=result;indexFailed=false;indexFailedAt=0;paint();return result;}).catch(error=>{if(!destroyed&&token===generation){indexPromise=null;indexFailed=true;indexFailedAt=Date.now();status.textContent='Highlights unavailable: '+error.message;onError(error.message);}return null;});return indexPromise;
  }
  details.addEventListener('toggle',()=>{if(details.open)ensureIndex({retry:true});},{signal:abort.signal});
  async function setDocument({bytes,source='',id='',defer=false}){
    const next=String(id);if(sameBytes(documentBytes,bytes)&&documentSource===source&&documentId===next)return defer?index:ensureIndex({retry:true});
    ++generation;clearTimeout(indexingTimer);indexingTimer=null;clearPages();documentBytes=bytes;documentId=next;documentSource=String(source);index=null;indexPromise=null;indexFailed=false;indexFailedAt=0;selectionRange=null;selectedId=null;paint();
    if(!bytes)return null;
    // Unannotated documents can show their first page without indexing every
    // page or measuring every text prefix. Selection starts indexing on demand;
    // existing highlights index in the background and repaint when ready.
    if(defer){if(records().length||details.open)indexingTimer=setTimeout(()=>ensureIndex(),0);return null;}
    return ensureIndex();
  }
  function clearPages(){for(const view of pages.values())view.overlay.remove();pages.clear();selectionRange=null;updateControls();}
  function unregisterPage(number){number=Number(number);pages.get(number)?.overlay.remove();pages.delete(number);}
  function registerPage({wrapper,textLayer,textDivs,content,viewport,pageNumber}){
    if(destroyed||!wrapper||!viewport)return;
    pages.get(pageNumber)?.overlay.remove();
    const overlay=document.createElementNS('http://www.w3.org/2000/svg','svg');overlay.classList.add('pdf-highlight-overlay');overlay.setAttribute('viewBox',`0 0 ${viewport.width} ${viewport.height}`);overlay.setAttribute('aria-hidden','true');wrapper.append(overlay);
    pages.set(Number(pageNumber),{wrapper,textLayer,textDivs:textDivs||[...(textLayer?.querySelectorAll('span')||[])],content,viewport,overlay});paint();
  }
  updateControls();
  return {setDocument,clearPages,registerPage,unregisterPage,refresh:paint,setVisible:value=>{visible=!!value;details.hidden=!visible;if(!visible)selectionRange=null;updateControls();},getResolved:()=>active()?records().map(record=>({record,range:resolveHighlightRecord(record,index,documentSource)})):[],
    exportPDF:async(bytes,options={})=>{const current={...state(),...options},sameDoc=sameBytes(bytes,documentBytes)&&String(current.id??'')===documentId&&String(current.source??'')===documentSource;const cached=sameDoc?(index||(indexPromise?await indexPromise:null)):null;return exportPDFHighlights(bytes,{source:current.source,highlights:current.highlights,index:cached});},
    destroy:()=>{destroyed=true;generation++;clearTimeout(indexingTimer);abort.abort();clearPages();details.remove();index=null;documentBytes=null;},
  };
}
