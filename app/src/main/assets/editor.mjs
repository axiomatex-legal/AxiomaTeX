import {analyzeLiveSource, projectLiveSource, sourceOffsetToLive, liveOffsetToSource,
  replaceLiveProjectionRange, replaceLiveSourceRange,liveRenderContext,liveTokensAtSelection} from './live-source.mjs';
import {closedTokenAt,contentEditableCaretRect,EquationPreview} from './equation-preview.mjs';
import {calloutAtToken,buildCalloutCard,analyzeCalloutSource,setCalloutCollapsed,defaultCalloutTitle} from './callouts.mjs';
import {wikiLinkRanges} from './core.mjs';
import {createEditorAssist,editorStatus} from './editor-assist.mjs';
import {bindLiveSyntax} from './editor-tools.mjs';
import {fragmentSourceOffsetAtPoint} from './fragment-cursor.mjs';
import {analyzeLiveEmbeds,mapLiveEmbedCursorMap} from './embed-live.mjs';
import {serializedLivePrefixLength} from './live-dom-offset.mjs';

const atomSource = node => node?.nodeType === 1
  ? (node.hasAttribute('data-live-placeholder') ? '' : node.hasAttribute('data-embed-source') ? node.dataset.embedSource : node.hasAttribute('data-tex') ? node.dataset.tex : node.hasAttribute('data-wiki-source') ? node.dataset.wikiSource :
    node.hasAttribute('data-source-hidden') ? node.dataset.sourceHidden : null)
  : null;
const clampRange = (range, length) => {
  const first = Math.max(0, Math.min(length, Number(range?.start) || 0));
  const last = Math.max(0, Math.min(length, Number(range?.end ?? first) || 0));
  return {start: Math.min(first, last), end: Math.max(first, last)};
};
const linkFromElement = element => ({target: element.dataset.wikiTarget, alias: element.dataset.wikiAlias,
  ...(element.dataset.wikiReference&&element.dataset.wikiReference!==element.dataset.wikiTarget?{reference:element.dataset.wikiReference}:{}),
  start: Number(element.dataset.wikiStart), end: Number(element.dataset.wikiEnd)});

// The editable DOM is only a view. Every atomic formula retains its exact source.
export class LiveEditor {
  constructor(element, {onChange, onNeedRender, onUndo, getPreamble=()=>'', onFollowLink=()=>{}, onEditLink=()=>{},onStatus=()=>{},tabSize=2,latexSuite=true,getCallouts=()=>[],getCalloutDefaults=()=>({}),getPreviewError=()=>'',onCallout=()=>{},onCalloutToggle=()=>{},onCalloutError=()=>{},onCalloutCandidate=()=>{},getEmbedContext=()=>null,renderEmbed=null,isActive=()=>true}) {
    this.el = element; this.onChange = onChange; this.onNeedRender = onNeedRender; this.onUndo=onUndo;
    this.getPreamble=getPreamble;this.getCallouts=getCallouts;this.getCalloutDefaults=getCalloutDefaults;this.getPreviewError=getPreviewError;this.onCallout=onCallout;this.onCalloutCandidate=onCalloutCandidate;
    this.onFollowLink=onFollowLink;this.onEditLink=onEditLink;
    this.getEmbedContext=getEmbedContext;this.renderEmbed=renderEmbed;
    this.isActive=isActive;
    this.onCalloutToggle=onCalloutToggle;this.onCalloutError=onCalloutError;
    this.onStatus=onStatus;this.tabSize=tabSize;this.assist=createEditorAssist({tabSize,latexSuite});this.escapeTab=false;this.statusSelection={start:0,end:0};
    this.source = ''; this.cache = new Map(); this.history = []; this.redoStack = [];
    this.composing = false; this.revealed = null;
    this.lastRenderContext=liveRenderContext();this.notifiedLayoutKey=null;
    this._cachedRenderContext=null;this._cachedBaseFont=null;this._cachedPaneZoom=null;this._statusRaf=0;this._backspaceHandledInKeydown=false;
    this.abort=new AbortController();this.preview=new EquationPreview(element,{isSuppressed:token=>this.suppressesPreview(token)});this.previewTimer=null;this.lastPreviewRequest=null;
    this.syntax=bindLiveSyntax(element,{getSource:()=>this.source,signal:this.abort.signal});this.fragmentViews=new WeakMap();this.calloutViews=new WeakMap();this.embedViews=new WeakMap();
    const doc=element.ownerDocument,win=doc.defaultView;
    if(!doc.querySelector('link[data-axioma-callouts]')) {
      const sheet=doc.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./callouts.css',import.meta.url).href;sheet.dataset.axiomaCallouts='true';doc.head.append(sheet);
    }
    if(!doc.querySelector('link[data-axioma-live-layout]')) {
      const sheet=doc.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./live-layout.css',import.meta.url).href;
      sheet.dataset.axiomaLiveLayout='true';doc.head.append(sheet);
    }
    const scheduleLayout=()=>{
      this._cachedRenderContext=null;this._cachedBaseFont=null;this._cachedPaneZoom=null;
      clearTimeout(this.layoutTimer);this.layoutTimer=setTimeout(()=>{
        if(this.abort.signal.aborted||!this.isActive())return;
        const context=this.renderContext({force:true});if(context.key===this.notifiedLayoutKey)return;
        this.notifiedLayoutKey=context.key;
        if(analyzeLiveSource(this.source,this.getPreamble(),context).tokens.some(token=>token.type!=='text'&&token.type!=='inline'&&token.complete))
          this.onNeedRender({layoutOnly:true,context});
      },250);
    };
    this.layoutObserver=new win.ResizeObserver(scheduleLayout);this.layoutObserver.observe(element);
    if(element.parentElement)this.layoutObserver.observe(element.parentElement);
    this.layoutStyles=new win.MutationObserver(scheduleLayout);
    for(let ancestor=element;ancestor;ancestor=ancestor.parentElement)
      this.layoutStyles.observe(ancestor,{attributes:true,attributeFilter:['class','style']});
    doc.fonts?.addEventListener('loadingdone',scheduleLayout,{signal:this.abort.signal});
    const listen=(event,handler)=>element.addEventListener(event,handler,{signal:this.abort.signal});
    listen('compositionstart', e => {if(e.target?.closest?.('[data-embed-action],[data-embed-source]'))return;this.composing = true;this.pendingNativeEdit=null;this.preview.hide();});
    listen('compositionend', e => { if(e.target?.closest?.('[data-embed-action],[data-embed-source]'))return; this.composing = false; this.input(); });
    listen('input', e => { if(e.target?.closest?.('[data-embed-action],[data-embed-source]'))return; if (!this.composing) this.input(); });
    listen('beforeinput', e => {
      if(e.target?.closest?.('[data-embed-action],[data-embed-source]'))return;
      this.pendingNativeEdit=null;
      if(this.composing||e.isComposing)return;
      if(!e.defaultPrevented&&e.cancelable&&!this.composing&&!e.isComposing) {
        const action=e.inputType==='insertText'?{type:'insertText',text:e.data}:
          e.inputType==='insertParagraph'||e.inputType==='insertLineBreak'?{type:'newline'}:
          e.inputType==='deleteContentBackward'&&!this._backspaceHandledInKeydown?{type:'backspace'}:null;
        if(action&&this.applyAssist(action)){e.preventDefault();return;}
      }
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
        e.preventDefault(); this.insert('\n');
      } else if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault(); this.undo(e.inputType === 'historyRedo');
      }
      if(!e.defaultPrevented&&!this.composing) {
        const projection=projectLiveSource(this.source);
        const text=e.inputType.startsWith('delete')?'':typeof e.data==='string'?e.data:null;
        if(text!==null) {
          let range=this.selection(true,e.getTargetRanges?.()[0]);
          if(range&&range.start===range.end) {
            if(e.inputType==='deleteContentBackward'&&range.start>0)range={start:range.start-1,end:range.end};
            else if(e.inputType==='deleteContentForward'&&range.end<projection.text.length)range={start:range.start,end:range.end+1};
          }
          if(range)this.pendingNativeEdit={source:this.source,range,text,
            expected:projection.text.slice(0,range.start)+text+projection.text.slice(range.end)};
        }
      }
    });
    listen('paste', e => {
      if(e.target?.closest?.('[data-embed-action],[data-embed-source]'))return;
      e.preventDefault(); this.insert(e.clipboardData.getData('text/plain'));
    });
    listen('drop', e => e.preventDefault());
    listen('keydown', e => {
      if(e.target.closest?.('[data-callout-action],[data-embed-action]'))return;
      const link=e.target.closest?.('[data-wiki-link]');
      if(link && (e.key==='Enter' || e.key==='ContextMenu' || (e.shiftKey&&e.key==='F10'))) {
        e.preventDefault();
        (e.altKey||e.key!=='Enter'?this.onEditLink:this.onFollowLink)(linkFromElement(link));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault(); this.undo(e.shiftKey);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault(); this.undo(true);
      }
      if(e.isComposing||this.composing)return;
      if(e.key==='Escape'){this.escapeTab=true;return;}
      if(e.key==='Tab'&&this.escapeTab){this.escapeTab=false;return;}this.escapeTab=false;
      if(e.key==='Tab'&&!link&&!e.ctrlKey&&!e.metaKey&&!e.altKey) {e.preventDefault();this.applyAssist({type:'tab',outdent:e.shiftKey});}
      else if(e.key==='Backspace'&&!e.ctrlKey&&!e.metaKey&&!e.altKey) {
        this._backspaceHandledInKeydown=true;
        queueMicrotask(()=>{this._backspaceHandledInKeydown=false;});
        if(this.applyAssist({type:'backspace'}))e.preventDefault();
      }
    });
    listen('pointerdown', e => {
      this.linkPress=e.target.closest?.('[data-wiki-link]')?{x:e.clientX,y:e.clientY}:null;
    });
    listen('click', e => {
      const link=e.target.closest?.('[data-wiki-link]');
      if(link) {
        e.preventDefault();
        if(this.linkPress&&Math.hypot(e.clientX-this.linkPress.x,e.clientY-this.linkPress.y)>5)return;
        (e.altKey?this.onEditLink:this.onFollowLink)(linkFromElement(link));
        return;
      }
      if(e.target.closest?.('[data-callout-action], .axioma-callout button,[data-embed-source]'))return;
      const formula = e.target.closest?.('[data-tex]');
      if (!formula) return;
      const start = Number(formula.dataset.start), end = start + formula.dataset.tex.length;
      this.revealed = {start, end};
      const view=this.fragmentViews.get(e.target.closest?.('.math-widget')),image=view?.element.querySelector('img');
      const box=(image||formula).getBoundingClientRect(),token=view?.token||{source:formula.dataset.tex,start,end};
      const caret=token.start+fragmentSourceOffsetAtPoint(token.source,view?.cached?.cursorMap,
        (e.clientX-box.left)/Math.max(1,box.width),(e.clientY-box.top)/Math.max(1,box.height));
      this.el.focus({preventScroll:true});
      this.paint({start:caret,end:caret});
      // Revealing a tall fragment changes its height. Keep the clicked source
      // line near the pointer instead of retaining a pixel offset that can
      // leave the correctly restored caret several screens away.
      const viewport=this.el.closest('.editor-scroll'),selection=this.el.ownerDocument.getSelection();
      if(!formula.isConnected&&viewport&&selection?.rangeCount&&selection.isCollapsed&&this.el.contains(selection.focusNode)) {
        const rect=selection.getRangeAt(0).getBoundingClientRect(),bounds=viewport.getBoundingClientRect();
        const scale=bounds.height/(viewport.offsetHeight||bounds.height)||1;
        const top=bounds.top+viewport.clientTop*scale,bottom=top+viewport.clientHeight*scale;
        const margin=Math.min(24*scale,(bottom-top)/4);
        if(rect.height>0&&bottom>top) {
          const anchorY=Math.max(top+margin,Math.min(bottom-margin,e.clientY));
          viewport.scrollTop+=(rect.top+rect.height/2-anchorY)/scale;
          const scaleX=bounds.width/(viewport.offsetWidth||bounds.width)||1;
          const left=bounds.left+viewport.clientLeft*scaleX,right=left+viewport.clientWidth*scaleX;
          if(rect.left<left)viewport.scrollLeft+=(rect.left-left)/scaleX;
          else if(rect.right>right)viewport.scrollLeft+=(rect.right-right)/scaleX;
        }
      }
    });
    listen('contextmenu', e => {
      const link=e.target.closest?.('[data-wiki-link]');
      if(!link)return;
      e.preventDefault();this.onEditLink(linkFromElement(link));
    });
    listen('focusout', e => {
      clearTimeout(this.previewTimer);this.preview.hide(true);
      if(this.el.contains(e.relatedTarget))return;
      if (!this.composing) {
        const viewport=this.el.closest('.editor-scroll'),native=doc.getSelection();
        const range=native?.rangeCount&&native.isCollapsed&&this.el.contains(native.focusNode)?native.getRangeAt(0):null;
        const caret=range?.getBoundingClientRect(),bounds=viewport?.getBoundingClientRect();
        // Only preserve a source caret that the user can currently see. An old
        // selection must not pull the viewport back after deliberate scrolling.
        const selection=caret?.height>0&&bounds&&caret.bottom>bounds.top&&caret.top<bounds.bottom&&
          caret.right>=bounds.left&&caret.left<=bounds.right?this.selection():null;
        const painted=this.nativePaint;
        this.revealed = null;this.paint(null);
        if(!selection||this.nativePaint===painted)return;
        // Collapsing a tall source block changes its height just as revealing it
        // does. Reuse its measured glyph map to keep the same passage in view.
        let closest=null,distance=Infinity;
        for(const image of this.el.querySelectorAll('.math-widget img')) {
          const view=this.fragmentViews.get(image.closest('.math-widget')),token=view?.token;
          if(!token||selection.start<token.start||selection.start>token.end)continue;
          const offset=selection.start-token.start;
          for(const glyph of view.cached?.cursorMap||[]) {
            if(![glyph.start,glyph.end,glyph.y,glyph.height].every(Number.isFinite))continue;
            const score=offset>=glyph.start&&offset<glyph.end?0:Math.min(Math.abs(offset-glyph.start),Math.abs(offset-glyph.end))+.5;
            if(score<distance){distance=score;closest={image,glyph};}
          }
        }
        if(closest) {
          const box=closest.image.getBoundingClientRect(),current=viewport.getBoundingClientRect();
          const scale=current.height/(viewport.offsetHeight||current.height)||1;
          const target=box.top+(closest.glyph.y+closest.glyph.height/2)*box.height;
          viewport.scrollTop+=(target-caret.top-caret.height/2)/scale;
        }
      }
    });
    listen('copy', e => {
      const range = this.selection();
      if (range && range.start !== range.end) {
        e.preventDefault(); e.clipboardData.setData('text/plain', this.selectedText(range));
      }
    });
    listen('cut', e => {
      const range = this.selection();
      if (range && range.start !== range.end) {
        e.preventDefault(); e.clipboardData.setData('text/plain', this.selectedText(range)); this.insert('');
      }
    });
    for(const event of ['keyup','click','focus'])listen(event,()=>{this.schedulePreview();this.scheduleStatus();});
    element.ownerDocument.addEventListener('selectionchange',()=>{
      if(element.ownerDocument.activeElement===element){this.schedulePreview();this.scheduleStatus();}
    },{signal:this.abort.signal});
  }
  serialize(root = this.el, includeHidden = true) {
    let result = '';
    const visibleChildren=root===this.el?[...root.childNodes].filter(node=>
      node.nodeType===3?node.data.length>0:node.nodeType===1&&!node.hasAttribute('data-source-hidden')):null;
    const emptyPlaceholder=visibleChildren?.length===1&&visibleChildren[0].nodeName==='BR';
    for (const node of root.childNodes) {
      if (node.nodeType === 3) result += node.data;
      else if (node.nodeType === 1) {
        if (!includeHidden && node.hasAttribute('data-source-hidden')) continue;
        if (atomSource(node) !== null) result += atomSource(node);
        else if (node.tagName === 'BR') {if(!emptyPlaceholder)result += '\n';}
        else {
          if ((node.tagName === 'DIV' || node.tagName === 'P') && result && !result.endsWith('\n')) result += '\n';
          result += this.serialize(node, includeHidden);
        }
      }
    }
    return result;
  }
  selection(visible = false, providedRange = null) {
    const doc = this.el.ownerDocument || document;
    const win = doc.defaultView || window;
    const s = win.getSelection();
    if (!providedRange&&(!s.rangeCount || !this.el.contains(s.anchorNode) || !this.el.contains(s.focusNode))) return null;
    const r = providedRange||s.getRangeAt(0);
    if(!this.el.contains(r.startContainer)||!this.el.contains(r.endContainer))return null;
    const prefixLength=(node,offset)=>serializedLivePrefixLength(this.el,node,offset,{includeHidden:!visible,atomSource});
    const ATOM_SEL='[data-embed-source], [data-tex], [data-wiki-source], [data-source-hidden]';
    const parseAnchored=raw=>typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):NaN;
    const offset = (node, i, edge) => {
      // A native selection may start inside a rendered label or nested composite
      // callout child. Always snap to the outermost atom inside this.el to match
      // serialize() and serializedLivePrefixLength().
      const parent=node.nodeType===1?node:node.parentElement;
      let atom=parent?.closest?.(ATOM_SEL)||null;
      while(atom&&this.el.contains(atom)){
        const outer=atom.parentElement?.closest?.(ATOM_SEL)||null;
        if(outer&&this.el.contains(outer))atom=outer;else break;
      }
      if(atom&&this.el.contains(atom)) {
        const rawAnchored=this._inNativeInput?undefined:(atom.hasAttribute('data-embed-source')?atom.dataset.embedStart:atom.hasAttribute('data-tex')?atom.dataset.start:atom.hasAttribute('data-wiki-source')?atom.dataset.wikiStart:undefined);
        const anchored=parseAnchored(rawAnchored);
        const start=Number.isInteger(anchored)?(visible?sourceOffsetToLive(projectLiveSource(this.source),anchored):anchored):prefixLength(atom.parentNode,Array.prototype.indexOf.call(atom.parentNode.childNodes,atom));
        if(visible&&atom.hasAttribute('data-source-hidden'))return start;
        const visibleRange=doc.createRange();visibleRange.selectNodeContents(atom);visibleRange.setEnd(node,i);
        const progress=visibleRange.toString().length,total=atom.textContent.length;
        const atEnd=total>0&&progress===total;
        const include=atEnd||(progress>0&&(r.collapsed||edge==='end'))||(total===0&&edge==='end'&&!r.collapsed);
        return start+(include?atomSource(atom).length:0);
      }
      return prefixLength(node,i);
    };
    const firstOffset=offset(r.startContainer,r.startOffset,'start');
    const range={start:firstOffset,end:r.collapsed?firstOffset:offset(r.endContainer,r.endOffset,'end')};
    if(visible)return range;
    const projection=projectLiveSource(this.source);
    if(!projection.hidden.length)return range;
    const start=sourceOffsetToLive(projection,range.start),end=sourceOffsetToLive(projection,range.end);
    const first=liveOffsetToSource(projection,start,'right');
    return {start:first,end:start===end?first:Math.max(first,liveOffsetToSource(projection,end,'left'))};
  }
  /** Exact LaTeX for what is visibly selected, excluding document/package setup. */
  selectedText(range = this.selection()) {
    if(!range)return '';
    const projection=projectLiveSource(this.source);
    return projection.text.slice(sourceOffsetToLive(projection,range.start),sourceOffsetToLive(projection,range.end));
  }
  restore(selection) {
    if (!selection) return;
    const point = wanted => {
      let count = 0;
      const walk = parent => {
        for (const n of parent.childNodes) {
          // Boundary placeholders have no native caret rectangle. Prefer the
          // following editable text at the same exact source offset.
          if (n.nodeType === 3 && !n.data.length) continue;
          if (n.nodeType === 1 && n.hasAttribute('data-live-placeholder')) continue;
          if (n.nodeType === 1 && atomSource(n) === null && n.tagName !== 'BR') {
            const inner = walk(n);
            if (inner) return inner;
            continue;
          }
          const size = n.nodeType === 3 ? n.data.length : (atomSource(n) ?? n.textContent).length;
          if (wanted <= count + size) {
            if (n.nodeType === 3) return [n, Math.max(0, wanted - count)];
            const idx = Array.prototype.indexOf.call(parent.childNodes, n);
            if (n.hasAttribute('data-source-hidden')) return [parent, idx + (n.dataset.hiddenKind === 'postlude' ? 0 : 1)];
            return [parent, idx + (wanted > count ? 1 : 0)];
          }
          count += size;
        }
        return null;
      };
      return walk(this.el) || [this.el, this.el.childNodes.length];
    };
    const a = point(selection.start), b = point(selection.end), r = document.createRange();
    r.setStart(...a); r.setEnd(...b); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  setSource(source, reset = true) {
    this.source = source; this.revealed = null;
    this.preview.hide(true);this.lastPreviewRequest=null;
    if (reset) { this._cachedRenderContext=null;this._cachedBaseFont=null;this._cachedPaneZoom=null;this.history = []; this.redoStack = [];this.assist.reset(projectLiveSource(source).text);this.statusSelection={start:0,end:0}; }
    this.render(null);
  }
  input() {
    const raw = this.serialize(), projection=projectLiveSource(this.source);
    const pending=this.pendingNativeEdit;this.pendingNativeEdit=null;
    let value=raw, sel,sourceEdit=null;
    if(projection.hidden.length) {
      const visible=this.serialize(this.el,false);
      let nativeSelection;
      this._inNativeInput=true;try{nativeSelection=this.selection(true);}finally{this._inNativeInput=false;}
      // Browsers may remove a contenteditable=false node during Ctrl+A, cut,
      // backspace, spellcheck replacement or IME composition. Reconcile their
      // visible edit against the authoritative source, never against whichever
      // protected DOM nodes happen to survive the native operation.
      let start=0,end=projection.text.length,nextEnd=visible.length;
      while(start<end&&start<nextEnd&&projection.text[start]===visible[start])start++;
      while(end>start&&nextEnd>start&&projection.text[end-1]===visible[nextEnd-1]){end--;nextEnd--;}
      const known=pending?.source===this.source&&pending.expected===visible;
      const replacement=replaceLiveProjectionRange(projection,known?pending.range:{start,end},known?pending.text:visible.slice(start,nextEnd));
      value=replacement.source;
      sourceEdit=replacement.sourceEdit;
      if(nativeSelection) {
        const nextProjection=projectLiveSource(value);
        const oldOffset=(position,bias)=>liveOffsetToSource(replacement.projection,position,bias);
        const map=(position,bias)=>liveOffsetToSource(nextProjection,
          sourceOffsetToLive(nextProjection,oldOffset(position,bias)),bias);
        const first=map(nativeSelection.start,'right');
        sel={start:first,end:nativeSelection.start===nativeSelection.end?first:
          Math.max(first,map(nativeSelection.end,'left'))};
      }
    } else {
      this._inNativeInput=true;try{sel=this.selection();}finally{this._inNativeInput=false;}
      if(pending?.source===this.source&&pending.expected===raw)sourceEdit={start:pending.range.start,end:pending.range.end,text:pending.text};
      else if(sel&&sel.start===sel.end&&this.nativePaint?.source===this.source&&raw!==this.source) {
        // Recover exact plain-prose edit span anchored at the post-edit caret
        // when the host fires input without beforeinput (e.g. IME/touch/execCommand).
        const delta=raw.length-this.source.length;
        if(delta>0&&sel.start>=delta) {
          const at=sel.start-delta;
          if(this.source.slice(0,at)===raw.slice(0,at)&&this.source.slice(at)===raw.slice(sel.start))
            sourceEdit={start:at,end:at,text:raw.slice(at,sel.start)};
        } else if(delta<0&&sel.start-delta<=this.source.length) {
          const at=sel.start,end=sel.start-delta;
          if(this.source.slice(0,at)===raw.slice(0,at)&&this.source.slice(end)===raw.slice(at))
            sourceEdit={start:at,end,text:''};
        }
      }
    }
    const hasHiddenOverlap=projection.hidden.length&&sourceEdit&&projection.hidden.some(span=>span.start<sourceEdit.end&&span.end>sourceEdit.start);
    const effectivePending=pending?.source===this.source&&pending.expected===raw
      ? pending
      : (sourceEdit&&raw===value&&!hasHiddenOverlap?{source:this.source,range:{start:sourceEdit.start,end:sourceEdit.end},text:sourceEdit.text,expected:value}:pending);
    if (value === this.source) {if(raw!==this.source)this.render(sel);return;}
    if (!this.onUndo) {
      this.history.push({source: this.source, caret: Math.min(this.source.length, sel?.start || 0)});
      if (this.history.length > 150) this.history.shift();
      this.redoStack = [];
    }
    this.source = value;
    if (sel) this.statusSelection = sel;
    if (this.revealed && effectivePending?.range && effectivePending.range.start > this.revealed.start && effectivePending.range.end < this.revealed.end) {
      const revDelta = effectivePending.text.length - (effectivePending.range.end - effectivePending.range.start);
      this.revealed = {start: this.revealed.start, end: Math.max(this.revealed.start, this.revealed.end + revDelta)};
    }
    if (this.revealed && (!sel || sel.start <= this.revealed.start || sel.start >= this.revealed.end)) this.revealed = null;
    this.onChange(value,{sourceEdit}); this.onNeedRender();
    // Closed wiki links are ready immediately. They must not wait for a TeX
    // worker, and unfinished links or a caret inside a link stay editable.
    if(!this.retainNativeProse(effectivePending,sel)&&!this.retainRevealedInlineEdit(effectivePending,sel))this.render(sel);
    this.schedulePreview();
  }
  indentPrefixChanged(paintSource, nextSource, rangeStart, anchorNode) {
    const beforeBegin = rangeStart > 0 ? paintSource.lastIndexOf('\n', rangeStart - 1) + 1 : 0;
    const beforeEndIdx = paintSource.indexOf('\n', beforeBegin);
    const beforeLine = paintSource.slice(beforeBegin, beforeEndIdx < 0 ? paintSource.length : beforeEndIdx);
    const afterBegin = rangeStart > 0 ? nextSource.lastIndexOf('\n', rangeStart - 1) + 1 : 0;
    const afterEndIdx = nextSource.indexOf('\n', afterBegin);
    const afterLine = nextSource.slice(afterBegin, afterEndIdx < 0 ? nextSource.length : afterEndIdx);
    if (beforeLine.match(/^[ \t]*/)[0] !== afterLine.match(/^[ \t]*/)[0]) return true;
    const needsIndentWrap = /^[ \t]+\S/.test(afterLine);
    const hostEl = anchorNode?.nodeType === 3 ? anchorNode.parentElement : anchorNode;
    const hasIndentWrap = Boolean(hostEl?.closest?.('.live-indent-line'));
    return needsIndentWrap !== hasIndentWrap;
  }
  /** Keep native plain-prose edits only when the parser proves that every
   * surrounding rendered atom is unchanged. Structural/ambiguous edits retain
   * the complete existing renderer and its selection restoration. */
  retainNativeProse(pending,selection) {
    const paint=this.nativePaint,source=this.source,doc=this.el.ownerDocument;
    if(!paint||!pending||pending.source!==paint.source||pending.expected!==source||
      !selection||selection.start!==selection.end||
      this.composing||this.revealed||paint.revealed||!this.isActive()||doc.activeElement!==this.el)return false;
    const safeProse=/^[\p{L}\p{M}\p{N} ,.;:!?'"()\-]+$/u;
    const isInsert=pending.range.start===pending.range.end&&pending.text.length>0&&safeProse.test(pending.text);
    const removedText=pending.range.end>pending.range.start?paint.source.slice(pending.range.start,pending.range.end):'';
    const isDelete=pending.text===''&&removedText.length>0&&removedText.length<=64&&safeProse.test(removedText);
    if(!isInsert&&!isDelete)return false;
    // Allow trailing document placeholder (<br data-live-placeholder> after a
    // final newline) as long as the edit is strictly before the final visible
    // character and no placeholder was removed or disturbed. Embed placeholders
    // still take the full render path.
    const placeholders=paint.placeholder?[...this.el.querySelectorAll('[data-live-placeholder]')]:[];
    const visibleEnd=paint.visibleEnd??paint.source.length;
    const endsWithVisibleNewline=paint.endsWithVisibleNewline??paint.source.endsWith('\n');
    if(paint.placeholder){
      if(placeholders.length!==1||pending.range.end>=visibleEnd||!endsWithVisibleNewline||paint.embedPlaceholder)return false;
    }else if(this.el.querySelector('[data-live-placeholder]'))return false;
    const cards=this.getCallouts();
    if(cards.length&&cards.some(card=>pending.range.start<=card.end&&pending.range.end>=card.start))return false;
    if(source.includes('[[')||paint.source.includes('[[')){
      const near=paint.source.slice(Math.max(0,pending.range.start-2),Math.min(paint.source.length,pending.range.end+2));
      if(near.includes('[')||near.includes(']'))return false;
      const beforeLinks=wikiLinkRanges(paint.source),afterLinks=wikiLinkRanges(source);
      if(beforeLinks.length!==afterLinks.length)return false;
      if(beforeLinks.some(l=>pending.range.start>=l.start-1&&pending.range.end<=l.end+1)||
        afterLinks.some(l=>selection.start>=l.start-1&&selection.end<=l.end+1))return false;
    }
    const before=paint.parsed;
    if(!before.complete||before.tokens.some(token=>token.parts))return false;
    if(this.indentPrefixChanged(paint.source,source,pending.range.start,doc.getSelection()?.anchorNode))return false;
    const changed=before.tokens.findIndex(token=>token.type==='text'&&!token.hidden&&pending.range.start>=token.start&&pending.range.end<=token.end);
    if(changed<0)return false;
    const preamble=this.getPreamble(),after=this.analyzeSource(source,preamble);
    if(preamble!==paint.preamble||this.lastRenderContext.key!==paint.layoutKey||!after.complete||after.tokens.length!==before.tokens.length)return false;
    const delta=pending.text.length-(pending.range.end-pending.range.start),replacements=new Map(),fragments=new Map();
    for(let index=0;index<before.tokens.length;index++) {
      const a=before.tokens[index],b=after.tokens[index],shift=index>changed?delta:0;
      if(a.type!==b.type||Boolean(a.hidden)!==Boolean(b.hidden)||a.hiddenKind!==b.hiddenKind||b.parts||a.complete!==b.complete||b.start!==a.start+shift||b.end!==a.end+(index>=changed?delta:0))return false;
      if(index===changed) {
        const fromOff=pending.range.start-a.start,toOff=pending.range.end-a.start;
        if(!b.source.length||b.source!==a.source.slice(0,fromOff)+pending.text+a.source.slice(toOff))return false;
      } else if(a.source!==b.source||a.renderKey!==b.renderKey)return false;
      if(a.type!=='text'&&!a.hidden) {
        if(!paint.fragments.has(a)||this.cachedFragment(a)!==paint.fragments.get(a))return false;
        replacements.set(a,b);fragments.set(b,paint.fragments.get(a));
      }
    }
    const updates=[],calloutUpdates=[],embedUpdates=[];
    for(const element of this.el.querySelectorAll('[data-tex]')) {
      const cView=this.calloutViews.get(element);
      if(cView){
        const token=replacements.get(cView.token);
        if(!token)return false;
        calloutUpdates.push({element,view:cView,token});
        continue;
      }
      const view=this.fragmentViews.get(element),token=view&&replacements.get(view.token);
      if(!token)return false;
      updates.push({element,view,token});
    }
    for(const embedEl of this.el.querySelectorAll('[data-embed-source]')) {
      const eView=this.embedViews.get(embedEl),token=eView&&replacements.get(eView.token);
      if(!token)return false;
      embedUpdates.push({element:embedEl,view:eView,token});
    }
    // Ground-truth check: verify the live DOM serialization still matches exact
    // canonical source before committing the incremental fast path.
    if(this.serialize()!==source)return false;
    for(const {element,view,token} of updates) {
      if(view.token.start!==token.start)element.dataset.start=String(token.start);
      view.token=token;
    }
    for(const {element,view,token} of calloutUpdates) {
      if(view.token.start!==token.start)element.dataset.start=String(token.start);
      view.token=token;if(token.callout)view.card=token.callout;
    }
    for(const {element,view,token} of embedUpdates) {
      if(view.token.start!==token.start||view.token.end!==token.end) {
        if(typeof element.updateEmbed==='function'&&token.embed)element.updateEmbed({reference:token.embed,preserveContent:true});
        else {element.dataset.embedStart=String(token.start);element.dataset.embedEnd=String(token.end);}
      }
      const innerWidget=element.querySelector?.('.math-widget');
      const innerView=innerWidget&&this.fragmentViews.get(innerWidget);
      if(innerView)innerView.token=token;
      view.token=token;
    }
    for(const linkEl of this.el.querySelectorAll('[data-wiki-link]')) {
      const start=Number(linkEl.dataset.wikiStart),end=Number(linkEl.dataset.wikiEnd);
      if(Number.isFinite(start)&&start>pending.range.start){
        linkEl.dataset.wikiStart=String(start+delta);
        if(Number.isFinite(end))linkEl.dataset.wikiEnd=String(end+delta);
      }
    }
    this.nativePaint={source,preamble,layoutKey:this.lastRenderContext.key,parsed:after,fragments,placeholder:paint.placeholder,embedPlaceholder:paint.embedPlaceholder,visibleEnd:visibleEnd+delta,endsWithVisibleNewline,revealed:false,revealedRange:null,selection:{...selection}};
    this.scheduleStatus();this.el.dispatchEvent(new doc.defaultView.CustomEvent('axioma-editor-render'));
    return true;
  }
  /** Keep native DOM in place while typing/backspacing inside an already-revealed
   * or unclosed inline/display math token so all surrounding rendered math <img>
   * widgets survive untouched without rebuilding the entire Live DOM. */
  retainRevealedInlineEdit(pending,selection) {
    const paint=this.nativePaint,source=this.source,doc=this.el.ownerDocument;
    if(!paint||!pending||pending.source!==paint.source||pending.expected!==source||
      !selection||selection.start!==selection.end||
      this.composing||!this.isActive()||doc.activeElement!==this.el)return false;
    const removedText=pending.range.end>pending.range.start?paint.source.slice(pending.range.start,pending.range.end):'';
    const isInsert=pending.range.start===pending.range.end&&pending.text.length>0&&!/[\r\n[\]]/.test(pending.text);
    const isDelete=pending.text===''&&removedText.length>0&&removedText.length<=64&&!/[\r\n[\]]/.test(removedText);
    if(!isInsert&&!isDelete)return false;
    const placeholders=paint.placeholder?[...this.el.querySelectorAll('[data-live-placeholder]')]:[];
    const visibleEnd=paint.visibleEnd??paint.source.length;
    const endsWithVisibleNewline=paint.endsWithVisibleNewline??paint.source.endsWith('\n');
    if(paint.placeholder){
      if(placeholders.length!==1||pending.range.end>=visibleEnd||!endsWithVisibleNewline||paint.embedPlaceholder)return false;
    }else if(this.el.querySelector('[data-live-placeholder]'))return false;
    const cards=this.getCallouts();
    if(cards.length&&cards.some(card=>pending.range.start<=card.end&&pending.range.end>=card.start))return false;
    const before=paint.parsed;
    if(before.tokens.some(token=>token.parts))return false;
    const changed=before.tokens.findIndex(token=>token.type!=='text'&&!token.hidden&&!token.callout&&
      pending.range.start>token.start&&(token.complete?pending.range.end<token.end:pending.range.end<=token.end));
    if(changed<0)return false;
    const aChanged=before.tokens[changed];
    if(aChanged.type==='embed')return false;
    const wasRevealed=Boolean(
      !aChanged.complete ||
      (paint.revealedRange&&(paint.revealedRange.start===aChanged.start||(paint.revealedRange.start<aChanged.end&&paint.revealedRange.end>aChanged.start))) ||
      (paint.selection&&((paint.selection.start>aChanged.start&&paint.selection.start<aChanged.end)||(paint.selection.end>aChanged.start&&paint.selection.end<aChanged.end)))
    );
    if(!wasRevealed)return false;
    if(this.indentPrefixChanged(paint.source,source,pending.range.start,doc.getSelection()?.anchorNode))return false;
    const preamble=this.getPreamble(),after=this.analyzeSource(source,preamble);
    if(preamble!==paint.preamble||this.lastRenderContext.key!==paint.layoutKey||after.tokens.length!==before.tokens.length)return false;
    const delta=pending.text.length-(pending.range.end-pending.range.start),replacements=new Map(),fragments=new Map();
    const bChanged=after.tokens[changed];
    if(!bChanged||bChanged.type!==aChanged.type||bChanged.hidden||bChanged.parts||bChanged.callout||
      bChanged.start!==aChanged.start||bChanged.end!==aChanged.end+delta)return false;
    const stillRevealed=Boolean(
      !bChanged.complete ||
      (this.revealed&&(this.revealed.start===bChanged.start||(this.revealed.start<bChanged.end&&this.revealed.end>bChanged.start))) ||
      (selection.start>bChanged.start&&selection.start<bChanged.end)
    );
    if(!stillRevealed)return false;
    if(aChanged.source.includes('[[')||bChanged.source.includes('[['))return false;
    for(let index=0;index<before.tokens.length;index++) {
      if(index===changed)continue;
      const a=before.tokens[index],b=after.tokens[index],shift=index>changed?delta:0;
      if(a.type!==b.type||Boolean(a.hidden)!==Boolean(b.hidden)||a.hiddenKind!==b.hiddenKind||b.parts||a.complete!==b.complete||b.start!==a.start+shift||b.end!==a.end+shift)return false;
      if(a.source!==b.source||a.renderKey!==b.renderKey)return false;
      if(a.type!=='text'&&!a.hidden) {
        if(!paint.fragments.has(a)||this.cachedFragment(a)!==paint.fragments.get(a))return false;
        replacements.set(a,b);fragments.set(b,paint.fragments.get(a));
      }
    }
    const updates=[],calloutUpdates=[],embedUpdates=[];
    for(const element of this.el.querySelectorAll('[data-tex]')) {
      const cView=this.calloutViews.get(element);
      if(cView){
        const token=replacements.get(cView.token);
        if(!token)return false;
        calloutUpdates.push({element,view:cView,token});
        continue;
      }
      const view=this.fragmentViews.get(element),token=view&&replacements.get(view.token);
      if(!token)return false;
      updates.push({element,view,token});
    }
    for(const embedEl of this.el.querySelectorAll('[data-embed-source]')) {
      const eView=this.embedViews.get(embedEl),token=eView&&replacements.get(eView.token);
      if(!token)return false;
      embedUpdates.push({element:embedEl,view:eView,token});
    }
    if(this.serialize()!==source)return false;
    for(const {element,view,token} of updates) {
      if(view.token.start!==token.start)element.dataset.start=String(token.start);
      view.token=token;
    }
    for(const {element,view,token} of calloutUpdates) {
      if(view.token.start!==token.start)element.dataset.start=String(token.start);
      view.token=token;if(token.callout)view.card=token.callout;
    }
    for(const {element,view,token} of embedUpdates) {
      if(view.token.start!==token.start||view.token.end!==token.end) {
        if(typeof element.updateEmbed==='function'&&token.embed)element.updateEmbed({reference:token.embed,preserveContent:true});
        else {element.dataset.embedStart=String(token.start);element.dataset.embedEnd=String(token.end);}
      }
      const innerWidget=element.querySelector?.('.math-widget');
      const innerView=innerWidget&&this.fragmentViews.get(innerWidget);
      if(innerView)innerView.token=token;
      view.token=token;
    }
    for(const linkEl of this.el.querySelectorAll('[data-wiki-link]')) {
      const start=Number(linkEl.dataset.wikiStart),end=Number(linkEl.dataset.wikiEnd);
      if(Number.isFinite(start)&&start>pending.range.start){
        linkEl.dataset.wikiStart=String(start+delta);
        if(Number.isFinite(end))linkEl.dataset.wikiEnd=String(end+delta);
      }
    }
    this.nativePaint={source,preamble,layoutKey:this.lastRenderContext.key,parsed:after,fragments,placeholder:paint.placeholder,embedPlaceholder:paint.embedPlaceholder,visibleEnd:visibleEnd+delta,endsWithVisibleNewline,revealed:true,revealedRange:this.revealed?{...this.revealed}:null,selection:{...selection}};
    this.scheduleStatus();this.el.dispatchEvent(new doc.defaultView.CustomEvent('axioma-editor-render'));
    return true;
  }
  insert(text, caretOffset = text.length) {
    const sel = this.selection() || {start: this.source.length, end: this.source.length};
    return this.replaceRange(sel,text,{selectionStart:caretOffset,selectionEnd:caretOffset});
  }
  /** Editing assistance works on the visible source projection. Mapping the
   * result back through protected spans keeps Source preambles intact during
   * multi-line Tab, selection wrapping, and generated environment insertion. */
  applyAssist(action) {
    if(this.composing)return false;
    const projection=projectLiveSource(this.source),range=this.selection(true)||{start:projection.text.length,end:projection.text.length};
    const plan=this.assist.edit(projection.text,range,action);if(!plan)return false;
    const start=liveOffsetToSource(projection,plan.range.start,'right'),end=plan.range.start===plan.range.end?start:
      Math.max(start,liveOffsetToSource(projection,plan.range.end,'left'));
    if(plan.navigationOnly) {
      const next={start:liveOffsetToSource(projection,plan.range.start+plan.selectionStart,'right'),
        end:liveOffsetToSource(projection,plan.range.start+plan.selectionEnd,'left')};
      next.end=Math.max(next.start,next.end);this.render(next);this.updateStatus();
    } else this.replaceRange({start,end},plan.text,{selectionStart:plan.selectionStart,selectionEnd:plan.selectionEnd});
    return true;
  }
  scheduleStatus() {
    if(this._statusRaf||this.abort.signal.aborted)return;
    const win=this.el.ownerDocument.defaultView;
    if(typeof win?.requestAnimationFrame!=='function'){this.updateStatus();return;}
    this._statusRaf=win.requestAnimationFrame(()=>{
      this._statusRaf=0;
      if(!this.abort.signal.aborted)this.updateStatus();
    });
  }
  updateStatus() {
    if(this._statusRaf){this.el.ownerDocument.defaultView?.cancelAnimationFrame?.(this._statusRaf);this._statusRaf=0;}
    const projection=projectLiveSource(this.source);this.assist.sync(projection.text);
    // The gutter and compiler refer to the exact stored source, including a
    // hidden imported preamble. Report those same lines in the Live footer.
    const selection=this.selection();if(selection)this.statusSelection=selection;
    const status=editorStatus(this.source,this.statusSelection,{tabSize:this.tabSize});
    this.onStatus(status);
    if(this.el.ownerDocument.activeElement===this.el)this.onCalloutCandidate(this.calloutCandidate(this.statusSelection));
    return status;
  }
  /** Predict an edit for source-size limits and shared-pane workflow guards. */
  replacementSource(range, text) {return replaceLiveSourceRange(this.source,clampRange(range,this.source.length),text).source;}
  /** Replace exact source offsets. Result selection offsets are relative to the
   * inserted text; the returned range contains absolute source offsets. */
  replaceRange(range, text, {selectionStart=String(text).length,selectionEnd=selectionStart}={}) {
    const sel=clampRange(range,this.source.length);text=String(text);
    if (!this.onUndo) {
      this.history.push({source: this.source, caret: sel.start}); this.redoStack = [];
      if(this.history.length>150)this.history.shift();
    }
    const replacement=replaceLiveSourceRange(this.source,sel,text);
    this.source = replacement.source;
    this.revealed = null;
    const next=clampRange({start:selectionStart,end:selectionEnd},text.length);
    next.start+=replacement.start;next.end+=replacement.start;
    // Persist/remap source anchors before painting; painting with stale metadata
    // used to remove cards on Enter immediately before them.
    this.onChange(this.source,{sourceEdit:replacement.sourceEdit});
    this.el.focus({preventScroll:true}); this.render(next); this.onNeedRender();
    return next;
  }
  /** Reveal a PDF/source correspondence or another exact source selection.
   * Scroll only this note's editor viewport, preserving the workspace panes. */
  revealRange(range,{scroll=true}={}) {
    const selection=clampRange(range,this.source.length);
    this.revealed={...selection};
    this.el.focus({preventScroll:true});this.render(selection);
    if(scroll) {
      const viewport=this.el.closest('.editor-scroll');
      const native=this.el.ownerDocument.getSelection();
      if(viewport&&native?.rangeCount) {
        const rect=native.getRangeAt(0).getBoundingClientRect(),box=viewport.getBoundingClientRect();
        if(rect.height||rect.width) {
          if(rect.top<box.top+24)viewport.scrollTop+=rect.top-box.top-24;
          else if(rect.bottom>box.bottom-24)viewport.scrollTop+=rect.bottom-box.bottom+24;
        }
      }
    }
    return selection;
  }
  undo(redo = false) {
    if(this.onUndo){this.onUndo(redo);return;}
    const from = redo ? this.redoStack : this.history, to = redo ? this.history : this.redoStack;
    const prev = from.pop(); if (!prev) return;
    to.push({source: this.source, caret: this.selection()?.start || 0});
    this.source = prev.source; this.revealed = null;
    this.onChange(this.source);
    this.el.focus({preventScroll:true}); this.render({start: prev.caret, end: prev.caret}); this.onNeedRender();
  }
  paint(selection = this.selection()) {
    if (this.composing) return;
    if (this.el.ownerDocument?.activeElement?.closest?.('[data-embed-action="rename-input"]')) return;
    // Do not disturb an Android IME selection while a background compile finishes.
    if (this.serialize() !== this.source) return;
    const viewport=this.el.closest('.editor-scroll'),top=viewport?.scrollTop,left=viewport?.scrollLeft;
    this.render(selection);
    if(viewport){viewport.scrollTop=top;viewport.scrollLeft=left;}
  }
  /** Shared by compilation and the Source hover. A hidden/minimized pane keeps
   * its last useful dimensions instead of invalidating images to a zero width. */
  renderContext({force=false}={}) {
    if(!force&&this._cachedRenderContext)return this._cachedRenderContext;
    const style=this.el.ownerDocument.defaultView.getComputedStyle(this.el),viewport=this.el.closest('.editor-scroll');
    const width=(this.el.clientWidth||viewport?.clientWidth||0)-(parseFloat(style.paddingLeft)||0)-(parseFloat(style.paddingRight)||0);
    const fontSize=parseFloat(style.fontSize)||21;
    if(width>48){
      this.lastRenderContext=liveRenderContext({widthEm:(width-1)/fontSize,lineHeight:(parseFloat(style.lineHeight)||fontSize*1.65)/fontSize});
      this._cachedRenderContext=this.lastRenderContext;
      this._cachedBaseFont=fontSize;
      this._cachedPaneZoom=parseFloat(style.getPropertyValue('--pane-zoom'))||1;
    }
    return this.lastRenderContext;
  }
  analyzeSource(source=this.source,preamble=this.getPreamble()) {
    const layout=this.renderContext(),cards=this.getCallouts();
    let baseFont=this._cachedBaseFont,zoom=this._cachedPaneZoom;
    if(!baseFont||!zoom){
      const style=this.el.ownerDocument.defaultView.getComputedStyle(this.el);
      baseFont=parseFloat(style.fontSize)||21;
      zoom=parseFloat(style.getPropertyValue('--pane-zoom'))||1;
    }
    const parsed=analyzeCalloutSource(source,preamble,layout,cards,{baseFont,zoom,defaults:this.getCalloutDefaults()});
    const embeds=source.includes('![[')?this.getEmbedContext():null;
    return embeds?analyzeLiveEmbeds(parsed,source,{...embeds,preamble,layout}):parsed;
  }
  syncCalloutFolds() {
    const cards=this.getCallouts();
    for(const element of this.el.querySelectorAll('.axioma-callout')) {
      const item=cards.find(card=>card.id===element.dataset.calloutId);
      if(item)setCalloutCollapsed(element,item.collapsed,{animate:true});
    }
    this.el.dispatchEvent(new CustomEvent('axioma-editor-render'));
  }
  suppressesPreview(token) {return this.getCallouts().some(card=>card.start<=token.start&&card.end>=token.end&&this.source.slice(card.start,card.end)===card.source);}
  calloutCandidate(selection=this.selection()) {
    if(!selection)return null;
    // Fast-path: when the caret sits strictly inside an ordinary plain-prose
    // token in the cached parse, no callout candidate exists; avoid re-scanning.
    const cachedTokens=this.nativePaint?.source===this.source?this.nativePaint.parsed?.tokens:null;
    if(cachedTokens){
      const hit=cachedTokens.find(t=>!t.hidden&&selection.start>=t.start&&selection.end<=t.end);
      if(hit&&hit.type==='text'&&!hit.callout)return null;
    }
    const path=liveTokensAtSelection(this.source,selection,this.getPreamble(),this.renderContext()),cards=this.getCallouts();
    const exact=path.find(token=>token.start===selection.start&&token.end===selection.end);if(exact)return exact;
    // Keep the familiar outer-environment offer. Once it is a card, offer its
    // selected child, then that child's child, without an artificial depth cap.
    return path.find(token=>!calloutAtToken(token,cards))||path.at(-1)||null;
  }
  cachedFragment(token) {
    const exact=this.cache.get(token.renderKey);if(exact)return exact;
    // Keep the readable previous layout while a resized block recompiles. The
    // exact source + active preamble must still match; stale edits never reuse it.
    for(const cached of this.cache.values())if(cached.renderBaseKey&&cached.renderBaseKey===token.renderBaseKey)return cached;
    return null;
  }
  render(selection) {
    // The canonical source continues updating while a full-document Source or
    // PDF view is active. Its hidden Live projection is rebuilt when opened.
    if(!this.isActive())return;
    const doc=this.el.ownerDocument,win=doc.defaultView,viewport=this.el.closest('.editor-scroll');
    const scroll=viewport?{top:viewport.scrollTop,left:viewport.scrollLeft}:null;
    const active = doc.activeElement === this.el;
    const control=this.el.contains(doc.activeElement)?doc.activeElement.closest?.('[data-callout-action]'):null;
    const focusedCallout=control?{id:control.closest('.axioma-callout')?.dataset.calloutId,action:control.dataset.calloutAction}:null;
    const focusedLink=this.el.contains(doc.activeElement)?doc.activeElement.closest?.('[data-wiki-link]'):null;
    const focusedLinkStart=focusedLink?Number(focusedLink.dataset.wikiStart):null;
    const out = doc.createDocumentFragment(),links=wikiLinkRanges(this.source).filter(link=>!link.embed);
    const appendText=(target,s)=>target.append(doc.createTextNode(s));
    const overlapsSelection=range=>selection&&((selection.start>range.start&&selection.start<range.end)||
      (selection.end>range.start&&selection.end<range.end));
    const isRevealed=range=>this.revealed&&(this.revealed.start===range.start||
      (this.revealed.start<range.end&&this.revealed.end>range.start));
    const linkElement=(link,overlay=false)=>{
      const anchor=doc.createElement('a');anchor.contentEditable='false';anchor.href='#note';
      anchor.className=overlay?'wiki-link wiki-link-overlay':'wiki-link';
      anchor.dataset.wikiLink='true';anchor.dataset.wikiTarget=link.target;anchor.dataset.wikiAlias=link.alias;
      anchor.dataset.wikiReference=link.reference||link.target;
      anchor.dataset.wikiStart=link.start;anchor.dataset.wikiEnd=link.end;
      anchor.setAttribute('role','link');anchor.tabIndex=0;
      anchor.title='Open '+link.target+' in a pane on the right. Right-click or Alt+Enter to edit the link.';
      if(overlay)anchor.setAttribute('aria-label','Open '+link.alias+' (note: '+link.target+')');
      else {anchor.dataset.wikiSource=this.source.slice(link.start,link.end);anchor.textContent=link.alias;}
      return anchor;
    };
    const appendSource=(target,start,end)=>{
      let position=start;
      for(const link of links) {
        if(link.start<start||link.end>end)continue;
        appendText(target,this.source.slice(position,link.start));
        if(overlapsSelection(link)||isRevealed(link))appendText(target,this.source.slice(link.start,link.end));
        else {target.append(linkElement(link));appendText(target,'');}
        position=link.end;
      }
      appendText(target,this.source.slice(position,end));
    };
    const paintedFragments=new Map();
    const renderImage=(token,cached,atomic=true)=>{
      paintedFragments.set(token,cached);
      if(!cached)return null;
      const span=doc.createElement('span');span.contentEditable='false';
      const inline=token.type==='inline'||token.type==='format'&&!cached.wrapped;
      span.className=inline?'math-widget inline-math':'math-widget display-math';
      if(token.type==='callout-prose')span.classList.add('callout-prose-fragment');
      if(token.type==='format')span.classList.add('formatted-text');
      if(token.type==='heading'){span.classList.add('live-heading');span.dataset.heading=token.command;}
      if(inline&&Number.isFinite(cached.baselineEm))span.style.verticalAlign=(-cached.baselineEm)+'em';
      if(atomic){span.dataset.tex=token.source;span.dataset.start=String(token.start);}
      span.setAttribute('role','img');span.setAttribute('aria-label','LaTeX: '+token.source);span.title='Tap to edit LaTeX';
      const img=new win.Image();img.src=cached.url;img.alt=token.source;img.draggable=false;
      // Responsive block previews use height:auto. Reserve the known bitmap
      // ratio before a replacement Image decodes so scroll anchors see its
      // final geometry even when the cached data URL is not ready yet.
      img.style.aspectRatio=cached.widthEm+' / '+cached.heightEm;
      img.style.width=cached.widthEm+'em';img.style.height=cached.heightEm+'em';span.append(img);
      this.fragmentViews.set(span,{token,cached:token.renderSource?{...cached,cursorMap:mapLiveEmbedCursorMap(token,cached.cursorMap)}:cached,element:span});
      if(Array.isArray(cached.links)&&cached.links.length&&!token.titleFor&&!token.renderSource) {
        const frame=doc.createElement('span');frame.className='wiki-fragment-content';frame.style.width=cached.widthEm+'em';
        const overlayLayer=doc.createElement('span');overlayLayer.className='wiki-fragment-links';
        for(const relative of cached.links) {
          if(![relative.leftEm,relative.topEm,relative.widthEm,relative.heightEm].every(Number.isFinite))continue;
          const link={...relative,start:token.start+relative.start,end:token.start+relative.end},anchor=linkElement(link,true);
          anchor.style.left=(relative.leftEm/cached.widthEm*100)+'%';anchor.style.top=(relative.topEm/cached.heightEm*100)+'%';
          anchor.style.width=(relative.widthEm/cached.widthEm*100)+'%';anchor.style.height=(relative.heightEm/cached.heightEm*100)+'%';overlayLayer.append(anchor);
        }
        img.style.width='100%';img.style.height='auto';frame.append(img,overlayLayer);span.classList.add('has-wiki-links');span.setAttribute('role','group');span.append(frame);
      }
      return span;
    };
    const renderToken=(token,target)=>{
      if(token.hidden) {
        const span=doc.createElement('span');span.contentEditable='false';span.hidden=true;span.style.display='none';
        span.dataset.sourceHidden=token.source;span.dataset.hiddenKind=token.hiddenKind;span.setAttribute('aria-hidden','true');target.append(span);appendText(target,'');return;
      }
      if(overlapsSelection(token)||isRevealed(token)){appendSource(target,token.start,token.end);return;}
      if(token.type==='embed'&&this.renderEmbed){
        const embedView={token};
        const cardEl=this.renderEmbed(doc,{token,rendered:renderImage(token,this.cachedFragment(token),false),
          onSource:(ref)=>this.revealRange({start:ref?.start??embedView.token.start,end:ref?.end??embedView.token.end})});
        this.embedViews.set(cardEl,embedView);
        target.append(cardEl);appendText(target,'');return;
      }
      const card=token.callout||calloutAtToken(token,this.getCallouts());
      let rendered=null;
      if(token.parts) {
        rendered=doc.createElement('span');rendered.className=card?'callout-composite':'live-environment-group';
        if(!card){rendered.contentEditable='false';rendered.dataset.tex=token.source;rendered.dataset.start=String(token.start);
          if(token.type==='environment'){const label=doc.createElement('span');label.className='live-environment-label';label.textContent=defaultCalloutTitle(token);rendered.append(label);}}
        for(const part of token.parts)renderToken(part,rendered);
      } else rendered=renderImage(token,this.cachedFragment(token));
      if(card) {
        const calloutView={token,card};
        const cardEl=buildCalloutCard(doc,{token,callout:card,rendered,appearance:token.calloutAppearance||card.appearance,depth:token.calloutDepth||0,
          titleRendered:token.titleToken?renderImage(token.titleToken,this.cachedFragment(token.titleToken),false):null,
          onEdit:()=>{const latest=this.getCallouts().find(c=>c.id===calloutView.card.id)||calloutView.card;this.onCallout(calloutView.token,latest);},
          onToggle:(_item,collapsed)=>{const latest=this.getCallouts().find(c=>c.id===calloutView.card.id)||calloutView.card;this.onCalloutToggle(latest,collapsed,calloutView.token);},
          onError:this.onCalloutError,
          pendingText:this.getPreviewError(token)||!token.complete?'Preview unavailable. Use Edit to check the LaTeX source.':''});
        this.calloutViews.set(cardEl,calloutView);
        target.append(cardEl);
        appendText(target,'');
      } else if(rendered){target.append(rendered);appendText(target,'');}
      else appendSource(target,token.start,token.end);
    };
    const paintedPreamble=this.getPreamble(),painted=this.analyzeSource(this.source,paintedPreamble);
    appendText(out,'');for(const token of painted.tokens)renderToken(token,out);appendText(out,'');
    if(/^[ \t]+\S/m.test(this.source))this.wrapIndentedLines(out,doc,win);
    // Chromium needs an editable line box after a final block atom or newline.
    // Empty text nodes are not caret stops: Enter can jump before an embed and
    // typing can consume a final newline. This BR contributes no source, and
    // sits before protected postlude nodes so document setup stays untouched.
    const visible=[...out.childNodes].filter(node=>node.nodeType===3?node.data.length>0:
      node.nodeType===1&&!node.hasAttribute('data-source-hidden'));
    const caretLine=before=>{
      const placeholder=doc.createElement('br');placeholder.dataset.livePlaceholder='';placeholder.setAttribute('aria-hidden','true');
      out.insertBefore(placeholder,before);
    };
    // An embed at the beginning, or after another block/line break, also needs
    // a native caret stop before the card for navigation and exact insertion.
    let embedPlaceholder=false;
    for(let index=0;index<visible.length;index++)if(visible[index].hasAttribute?.('data-embed-source')&&
      (index===0||visible[index-1].hasAttribute?.('data-embed-source')||
        visible[index-1].nodeType===3&&visible[index-1].data.endsWith('\n'))){caretLine(visible[index]);embedPlaceholder=true;}
    const lastVisible=visible.at(-1);
    if(lastVisible?.nodeType===3&&lastVisible.data.endsWith('\n')||lastVisible?.hasAttribute?.('data-embed-source')){caretLine(lastVisible.nextSibling);if(lastVisible?.hasAttribute?.('data-embed-source'))embedPlaceholder=true;}
    let visibleEnd=this.source.length,endsWithVisibleNewline=this.source.endsWith('\n');
    for(let ti=painted.tokens.length-1;ti>=0;ti--){
      if(!painted.tokens[ti].hidden){visibleEnd=painted.tokens[ti].end;endsWithVisibleNewline=painted.tokens[ti].source.endsWith('\n');break;}
    }
    this.el.replaceChildren(out);
    this.nativePaint={source:this.source,preamble:paintedPreamble,layoutKey:this.lastRenderContext.key,parsed:painted,fragments:paintedFragments,placeholder:!!this.el.querySelector('[data-live-placeholder]'),embedPlaceholder,visibleEnd,endsWithVisibleNewline,revealed:!!this.revealed||painted.tokens.some(token=>token.type!=='text'&&overlapsSelection(token)),revealedRange:this.revealed?{...this.revealed}:null,selection:selection?{...selection}:null};
    if(active&&selection)this.restore(selection);
    else if(focusedCallout) {
      const card=[...this.el.querySelectorAll('.axioma-callout')].find(node=>node.dataset.calloutId===focusedCallout.id);
      [...card?.querySelectorAll('[data-callout-action]')||[]].find(button=>button.dataset.calloutAction===focusedCallout.action)?.focus({preventScroll:true});
    } else if(focusedLinkStart!==null) {
      const link=[...this.el.querySelectorAll('[data-wiki-link]')].find(anchor=>Number(anchor.dataset.wikiStart)===focusedLinkStart);link?.focus({preventScroll:true});
    }
    // Replacing a contenteditable subtree and restoring its selection can make
    // Chromium scroll its host to an old caret. Keep this pane's viewport stable
    // for every repaint; explicit revealRange performs its own scroll afterward.
    if(viewport&&scroll){viewport.scrollTop=scroll.top;viewport.scrollLeft=scroll.left;}
    if(active)this.schedulePreview();else this.preview.hide(true);
    this.updateStatus();this.el.dispatchEvent(new win.CustomEvent('axioma-editor-render'));
  }
  measureSpaceEm(style) {
    const key=`${style.fontStyle}|${style.fontVariant}|${style.fontWeight}|${style.fontSize}|${style.fontFamily}`;
    if(this.spaceEmKey===key&&this.spaceEmValue)return this.spaceEmValue;
    const fontSize=parseFloat(style.fontSize)||21;
    let em=0.3333;
    try {
      const canvas=this.measureCanvas||(this.measureCanvas=this.el.ownerDocument.createElement('canvas'));
      const ctx=canvas.getContext?.('2d');
      if(ctx) {
        ctx.font=`${style.fontStyle||'normal'} ${style.fontVariant||'normal'} ${style.fontWeight||'400'} ${fontSize}px ${style.fontFamily||'serif'}`;
        const width=ctx.measureText(' '.repeat(16)).width/16;
        if(width>0&&Number.isFinite(width))em=width/fontSize;
      }
    } catch {}
    this.spaceEmKey=key;this.spaceEmValue=em;return em;
  }
  wrapIndentedLines(out,doc,win) {
    const spaceEm=this.measureSpaceEm(win.getComputedStyle(this.el));
    const isBlock=node=>node.nodeType===1&&(node.classList?.contains('display-math')||node.classList?.contains('axioma-callout')||
      node.classList?.contains('live-environment-group')||node.classList?.contains('callout-composite')||
      node.hasAttribute?.('data-embed-source')||node.hasAttribute?.('data-source-hidden'));
    const tokens=[];
    for(const child of [...out.childNodes]) {
      if(child.nodeType===3&&child.data.length) {
        let pos=0,idx;
        while((idx=child.data.indexOf('\n',pos))!==-1) {
          if(idx>pos)tokens.push({kind:'inline',node:doc.createTextNode(child.data.slice(pos,idx))});
          tokens.push({kind:'newline',node:doc.createTextNode('\n')});
          pos=idx+1;
        }
        if(pos<child.data.length)tokens.push({kind:'inline',node:doc.createTextNode(child.data.slice(pos))});
      } else if(child.nodeType===1) {
        tokens.push({kind:isBlock(child)?'block':'inline',node:child});
      }
    }
    const rebuilt=doc.createDocumentFragment();
    const appendMerged=node=>{
      const last=rebuilt.lastChild;
      if(node.nodeType===3&&last?.nodeType===3){last.data+=node.data;return;}
      rebuilt.append(node);
    };
    let lineStart=true,line=[];
    const flushLine=()=>{
      if(!line.length)return;
      const first=line[0];
      const prefix=lineStart&&first.nodeType===3?first.data.match(/^[ \t]+/)?.[0]||'' : '';
      const hasContent=prefix&&(line.length>1||/\S/.test(first.data.slice(prefix.length)));
      if(hasContent) {
        let cols=0;
        for(const c of prefix)cols=c==='\t'?cols+this.tabSize-(cols%this.tabSize):cols+1;
        const span=doc.createElement('span');
        span.className='live-indent-line';
        span.dataset.indentColumns=String(cols);
        span.style.setProperty('--line-indent',(cols*spaceEm).toFixed(4)+'em');
        for(const item of line)span.append(item);
        rebuilt.append(span);
      } else {
        for(const item of line)appendMerged(item);
      }
      line=[];
    };
    for(const token of tokens) {
      if(token.kind==='newline') {
        flushLine();appendMerged(token.node);lineStart=true;
      } else if(token.kind==='block') {
        flushLine();rebuilt.append(token.node);
        if(!token.node.hasAttribute?.('data-source-hidden'))lineStart=false;
      } else {
        line.push(token.node);
      }
    }
    flushLine();
    out.replaceChildren(doc.createTextNode(''),rebuilt,doc.createTextNode(''));
  }
  schedulePreview(delay=260) {
    clearTimeout(this.previewTimer);
    this.previewTimer=setTimeout(()=>this.updatePreview(),delay);
  }
  updatePreview() {
    if(this.composing||this.el.ownerDocument.activeElement!==this.el){this.preview.hide(true);return;}
    const token=closedTokenAt(this.source,this.selection(),this.getPreamble(),this.renderContext());
    if(!token||this.suppressesPreview(token)){this.preview.hide(true);this.lastPreviewRequest=null;return;}
    const cached=this.cachedFragment(token);
    const failure=this.getPreviewError(token);
    this.preview.update(token,cached,contentEditableCaretRect(this.el),{pendingText:failure?'Preview unavailable · edit the LaTeX':'Updating…',error:failure});
    if(!failure&&!cached&&this.lastPreviewRequest!==token.renderKey){this.lastPreviewRequest=token.renderKey;this.onNeedRender(token);}
  }
  refresh() { this.paint(); this.updatePreview(); }
  forcePaint() { this.render(null); }
  destroy(){if(this._statusRaf){this.el.ownerDocument.defaultView?.cancelAnimationFrame?.(this._statusRaf);this._statusRaf=0;}clearTimeout(this.previewTimer);clearTimeout(this.layoutTimer);this.layoutObserver.disconnect();this.layoutStyles.disconnect();this.abort.abort();this.syntax?.destroy();this.preview.destroy();this.history=[];this.redoStack=[];}
}
