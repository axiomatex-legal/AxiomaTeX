import {analyzeLiveSource,parseLiveSource,liveRenderContext} from './live-source.mjs';
import {extractLatexContext} from './core.mjs';
import {createSourceMirror,measureSourceMirrorCaret} from './source-mirror.mjs';

// The hover is an equation aid. Prose environments, headings, and formatting
// have their own Live rendering and never create an unsolicited floating panel.
const MATH_PREVIEW_ENVIRONMENTS=new Set('math displaymath equation align alignat xalignat xxalignat flalign gather multline eqnarray split aligned alignedat gathered matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases array subequations'.split(' '));
export function isMathPreviewToken(token) {
  return !!token?.complete&&(token.type==='inline'||token.type==='display'||
    token.type==='environment'&&MATH_PREVIEW_ENVIRONMENTS.has(String(token.env||'').replace(/\*$/,'')));
}

/** A complete math block gives the exact context that the Live renderer uses.
 * Text and unfinished delimiters never trigger a new unsolicited preview.
 * A saved callout can suppress only its local source range through the callback;
 * another occurrence of the very same equation keeps its ordinary hover.
 */
export function closedTokenAt(source, selection, preamble='',renderContext,{isSuppressed=()=>false}={}) {
  if(!selection||!Number.isInteger(selection.start)||!Number.isInteger(selection.end))return null;
  source=String(source??'');
  const layout=liveRenderContext(renderContext),verbatim=new Set('verbatim Verbatim BVerbatim LVerbatim SaveVerbatim lstlisting minted comment'.split(' '));
  function find(text,offset=0,depth=0) {
    if(depth>64)return null;
    const token=(depth===0?analyzeLiveSource(text,preamble,layout):parseLiveSource(text,'',layout)).tokens.find(item=>!item.hidden&&item.type!=='text'&&
      selection.start>offset+item.start&&selection.end<offset+item.end);
    if(!token)return null;
    const absolute={...token,start:offset+token.start,end:offset+token.end};
    if(Number.isInteger(token.contentStart)){absolute.contentStart+=offset;absolute.contentEnd+=offset;}
    if(isSuppressed(absolute))return null;
    if(isMathPreviewToken(token)) {
      if(!depth)return token;
      // The nested source slice alone cannot know the original surrounding
      // macros/packages. Rebuild its key from the exact full-document context.
      const context=extractLatexContext(source,absolute.start);
      absolute.preamble=preamble+'\n'+context.preamble+'\n'+context.definitions;
      absolute.renderBaseKey=JSON.stringify([absolute.source,absolute.preamble]);
      absolute.renderContext=layout;
      absolute.renderKey=JSON.stringify([absolute.source,absolute.preamble,absolute.type==='inline'?'inline':layout.key]);
      absolute.previewOnly=true;
      return absolute;
    }
    if(token.type==='format'||token.type==='heading') {
      if(selection.start<absolute.contentStart||selection.end>absolute.contentEnd)return null;
      return find(source.slice(absolute.contentStart,absolute.contentEnd),absolute.contentStart,depth+1);
    }
    if(token.type==='environment'&&!verbatim.has(String(token.env).replace(/\*$/,''))) {
      const opening=/^\\begin\s*\{[^{}]*\}/.exec(token.source);
      if(!opening)return null;
      const closing=/\\end\s*\{[^{}]*\}$/.exec(token.source);
      const start=absolute.start+opening[0].length,end=closing?absolute.start+closing.index:absolute.end;
      if(selection.start<start||selection.end>end||end<=start)return null;
      return find(source.slice(start,end),start,depth+1);
    }
    return null;
  }
  return find(source);
}

export function contentEditableCaretRect(element) {
  const selection=element.ownerDocument.getSelection();
  if(!selection?.rangeCount||!element.contains(selection.focusNode))return element.getBoundingClientRect();
  const range=selection.getRangeAt(0).cloneRange();range.collapse(false);
  const rect=[...range.getClientRects()].find(item=>item.height>0)||range.getBoundingClientRect();
  return rect.height>0?rect:element.getBoundingClientRect();
}

/** One opaque, focus-preserving panel per editor. A stale image is explicitly
 * labelled while a new compile runs; it is never inserted into the note source.
 */
export class EquationPreview {
  constructor(element,{isSuppressed=()=>false}={}) {
    this.isSuppressed=isSuppressed;
    this.anchorElement=element;this.document=element.ownerDocument;this.window=this.document.defaultView;
    this.start=null;this.dismissedStart=null;this.cached=null;this.lastAnchor=null;
    this.abort=new AbortController();
    const panel=this.document.createElement('div');panel.className='equation-edit-preview';panel.hidden=true;
    panel.setAttribute('role','note');panel.setAttribute('aria-label','LaTeX editing preview');
    const header=this.document.createElement('div');header.className='equation-edit-preview-header';
    this.label=this.document.createElement('span');this.label.textContent='Preview';
    const close=this.document.createElement('button');close.type='button';close.className='equation-edit-preview-close';close.textContent='×';close.title='Hide preview (Escape)';close.setAttribute('aria-label','Hide equation preview');
    // Clicking the panel must not collapse the editor selection or commit math.
    panel.addEventListener('pointerdown',event=>event.preventDefault(),{signal:this.abort.signal});
    close.addEventListener('click',()=>this.dismiss(),{signal:this.abort.signal});
    header.append(this.label,close);panel.append(header);
    this.image=this.document.createElement('img');this.image.alt='Rendered LaTeX preview';this.image.draggable=false;this.image.hidden=true;panel.append(this.image);
    this.panel=panel;this.document.body.append(panel);
    this.document.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!panel.hidden){this.dismiss();event.preventDefault();event.stopPropagation();}
    },{capture:true,signal:this.abort.signal});
    this.window.addEventListener('resize',()=>this.hide(),{signal:this.abort.signal});
    this.document.addEventListener('scroll',event=>{if(!panel.contains(event.target))this.hide();},{capture:true,signal:this.abort.signal});
  }
  update(token,cached,anchor,{pendingText='Updating…',error=''}={}) {
    if(!isMathPreviewToken(token)||this.isSuppressed(token)){this.hide(true);return;}
    if(this.dismissedStart!==null&&this.dismissedStart!==token.start)this.dismissedStart=null;
    if(this.dismissedStart===token.start)return;
    if(this.start!==token.start){this.cached=null;this.image.hidden=true;this.image.removeAttribute('src');}
    this.start=token.start;
    if(cached?.url){
      this.cached=cached;this.image.src=cached.url;this.image.hidden=false;
      const width=cached.widthEm;
      this.image.style.width=Number.isFinite(width)?Math.max(1,width*18)+'px':'auto';
    }
    this.label.textContent=cached?.url?'Preview':pendingText;
    this.panel.title=String(error||'');
    this.image.alt=cached?.url?'LaTeX: '+token.source:'Last successfully rendered expression';
    this.panel.hidden=false;
    this.lastAnchor=anchor;this.position(anchor);
    this.image.onload=()=>{if(!this.panel.hidden&&this.lastAnchor)this.position(this.lastAnchor);};
  }
  position(anchor) {
    if(!anchor)return;
    const viewportWidth=this.window.innerWidth,viewportHeight=this.window.innerHeight;
    if(anchor.bottom<0||anchor.top>viewportHeight){this.hide();return;}
    this.panel.style.maxWidth=Math.max(120,Math.min(380,viewportWidth-16))+'px';
    this.panel.style.maxHeight='204px';this.image.style.maxHeight='154px';
    let bounds=this.panel.getBoundingClientRect();
    let topInset=8;
    if(this.document?.documentElement?.dataset?.nativeTitlebar==='overlay'&&this.document?.body?.dataset?.focusMode==='true'){
      const ws=this.document.querySelector?.('.modular-workspace');
      const pad=ws&&typeof this.window?.getComputedStyle==='function'?Number.parseFloat(this.window.getComputedStyle(ws).paddingTop):NaN;
      topInset=Math.max(44,Number.isFinite(pad)&&pad>0?Math.ceil(pad)+5:44);
    }
    const above=Math.max(0,anchor.top-topInset-9),below=Math.max(0,viewportHeight-anchor.bottom-17);
    const placeAbove=above>=bounds.height||(below<bounds.height&&above>=below);
    const available=placeAbove?above:below;
    // Short windows shrink the preview instead of placing it over the line the
    // user is typing. With no usable space, keep the editor completely clear.
    if(available<40){this.hide();return;}
    this.panel.style.maxHeight=Math.min(204,available)+'px';
    this.image.style.maxHeight=Math.max(0,Math.min(154,available-42))+'px';
    bounds=this.panel.getBoundingClientRect();
    const left=Math.max(8,Math.min(anchor.left,viewportWidth-bounds.width-8));
    // Prefer the space above the caret, then below it. Never cover its line.
    const top=placeAbove?Math.max(topInset,anchor.top-bounds.height-9):anchor.bottom+9;
    this.panel.style.left=left+'px';this.panel.style.top=top+'px';
  }
  hide(reset=false) {
    this.panel.hidden=true;
    if(reset){this.start=null;this.dismissedStart=null;this.cached=null;}
  }
  dismiss(){this.dismissedStart=this.start;this.hide();}
  destroy(){this.abort.abort();this.panel.remove();}
}

const PREVIEW_MIRROR_PROPERTIES=['boxSizing','fontFamily','fontSize','fontStyle','fontWeight','fontVariant','lineHeight','letterSpacing','wordSpacing','textTransform','textIndent','textAlign','tabSize','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','borderStyle'];

export function bindTextareaPreview({element,getSource=()=>element.value,getPreamble=()=>'',getRenderContext=()=>undefined,getCache=()=>new Map(),onNeedRender=()=>{},isSuppressed=()=>false,getError=()=>''}) {
  const preview=new EquationPreview(element,{isSuppressed}),abort=new AbortController();
  const mirror=element.ownerDocument.createElement('div');mirror.className='equation-preview-caret-mirror';mirror.setAttribute('aria-hidden','true');element.ownerDocument.body.append(mirror);
  const sourceMirror=createSourceMirror(mirror),mirrorCache={styleKey:''};
  let timer=null,lastRequested=null,disposed=false,composing=false;
  const refresh=()=>{
    clearTimeout(timer);if(disposed||composing)return;
    if(element.ownerDocument.activeElement!==element){preview.hide(true);return;}
    const token=closedTokenAt(getSource(),{start:element.selectionStart,end:element.selectionEnd},getPreamble(),getRenderContext(),{isSuppressed});
    if(!token){preview.hide(true);lastRequested=null;return;}
    const cached=getCache()?.get(token.renderKey),error=getError(token);
    const caret=measureSourceMirrorCaret({element,mirrorEl:mirror,sourceMirror,offset:element.selectionEnd,properties:PREVIEW_MIRROR_PROPERTIES,cache:mirrorCache,includeBorders:true});
    preview.update(token,cached,caret,{pendingText:error?'Preview unavailable · edit the LaTeX':'Updating…',error});
    if(!cached&&!error&&lastRequested!==token.renderKey){lastRequested=token.renderKey;onNeedRender(token);}
  };
  const schedule=event=>{if(composing||event?.isComposing){clearTimeout(timer);preview.hide();return;}clearTimeout(timer);timer=setTimeout(refresh,260);};
  for(const event of ['input','select','keyup','click','focus'])element.addEventListener(event,schedule,{signal:abort.signal});
  element.addEventListener('compositionstart',()=>{composing=true;clearTimeout(timer);preview.hide();},{signal:abort.signal});
  element.addEventListener('compositionend',()=>{composing=false;schedule();},{signal:abort.signal});
  element.addEventListener('blur',()=>{composing=false;clearTimeout(timer);preview.hide(true);},{signal:abort.signal});
  return {preview,refresh,dismiss:()=>preview.dismiss(),destroy(){disposed=true;composing=false;clearTimeout(timer);abort.abort();preview.destroy();mirror.remove();}};
}
