import {latexEditContext} from './editor-assist.mjs';

const escaped=(source,index)=>{let count=0;while(index>0&&source[--index]==='\\')count++;return count%2===1;};
const sameIdentity=(a,b)=>!!a&&!!b&&a.noteId===b.noteId&&(a.frameId??null)===(b.frameId??null)&&a.vaultToken===b.vaultToken;
const identity=context=>JSON.stringify([context?.vaultToken,context?.noteId,context?.frameId??null]);

/** Detect a nearby complete wiki token, including a targetless placeholder.
 * This helper never edits source and intentionally ignores math/literal text. */
export function typedWikiCandidate(value,selection,{emptyOnly=false}={}) {
  const source=String(value??''),start=Number(selection?.start),end=Number(selection?.end??start);
  if(!Number.isInteger(start)||!Number.isInteger(end)||start!==end||start<0||start>source.length)return null;
  const open=source.lastIndexOf('[[',start);if(open<0||start-open>1700||escaped(source,open)||source[open-1]==='[')return null;
  const close=source.indexOf(']]',open+2);if(close<0||close-open>1700||start>close+2)return null;
  const body=source.slice(open+2,close);if(/[\[\]\\\r\n]/.test(body))return null;
  const separator=body.indexOf('|');if(separator!==body.lastIndexOf('|'))return null;
  const target=(separator<0?body:body.slice(0,separator)).trim(),alias=(separator<0?'':body.slice(separator+1)).trim();
  const hash=target.indexOf('#'),noteTarget=(hash<0?target:target.slice(0,hash)).trim(),selector=hash<0?'':target.slice(hash);
  if(noteTarget.length>120||selector.length>1000||alias.length>500||emptyOnly&&(target||alias))return null;
  const context=latexEditContext(source,open);if(context.opaque||context.math)return null;
  // A legacy Markdown [label](url) stays a Markdown edit, including nested
  // empty bracket text. Imported valid wiki links are already handled by Live.
  if(/^\s*\(/.test(source.slice(close+2)))return null;
  const embed=source[open-1]==='!'&&!escaped(source,open-1),first=embed?open-1:open;
  let finish=close+2;
  if(embed){const directive=/^\{pdf=(?:include|omit)\}/.exec(source.slice(finish));if(directive)finish+=directive[0].length;}
  return {start:first,end:finish,source:source.slice(first,finish),target,alias,embed,placeholder:!target};
}

/** Subscribe once per note/frame pane. Only an actual insertion or an explicit
 * click/edit of an empty placeholder may open a chooser. Imports, paste, IME,
 * render notifications, selection navigation and refresh() cannot open one. */
export function bindTypedWikiLinks({element,getElement=()=>element,getContext,getSource=null,onOpenLink=()=>{},onOpenEmbed=()=>{},signal,delay=90}={}) {
  if(!element||typeof getContext!=='function')throw new TypeError('Typed wiki links require an editor context.');
  const doc=element.ownerDocument,win=doc.defaultView,abort=new AbortController();let timer=0,pending=null,armed=null,composing=false,destroyed=false,lastOpened='';
  const listen=(target,type,handler,options={})=>target.addEventListener(type,handler,{...options,signal:abort.signal});
  const inEditor=event=>{const editor=getElement();return editor&&(event.target===editor||editor.contains(event.target))&&!editor.readOnly&&!editor.disabled;};
  const cancel=()=>{win.clearTimeout(timer);timer=0;pending=null;armed=null;};
  const context=()=>{const value=getContext();return value?{...value,source:String(value.source??''),selection:value.selection?{...value.selection}:null}:null;};
  function schedule({force=false,emptyOnly=false}={}) {
    if(composing||destroyed)return;const captured=context(),editor=getElement();if(!captured||!editor)return;
    const candidate=typedWikiCandidate(captured.source,captured.selection,{emptyOnly});if(!candidate)return;
    armed={identity:identity(captured),start:candidate.start};
    const signature=identity(captured)+'|'+candidate.start+'|'+candidate.source;if(!force&&signature===lastOpened)return;
    win.clearTimeout(timer);timer=win.setTimeout(()=>{
      timer=0;if(destroyed||composing||!editor.isConnected||getElement()!==editor)return;
      const current=context();if(!sameIdentity(captured,current)||captured.source!==current.source)return;
      const selected=current.selection;if(!selected||selected.start!==selected.end||selected.start<candidate.start||selected.start>candidate.end)return;
      if(doc.querySelector('dialog[open]')||doc.activeElement!==editor)return;
      lastOpened=signature;pending=null;armed=null;
      const native=doc.getSelection(),rect=editor.tagName==='TEXTAREA'?null:native?.rangeCount?native.getRangeAt(0).getBoundingClientRect():null;
      const options={compact:true,anchorElement:editor,anchorRect:rect?.height?{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,height:rect.height}:null,context:captured};
      (candidate.embed?onOpenEmbed:onOpenLink)(candidate,options);
    },Math.max(0,delay));
  }
  listen(element,'beforeinput',event=>{
    if(!inEditor(event)||event.defaultPrevented||event.isComposing||composing){pending=null;return;}
    if(event.inputType!=='insertText'&&event.inputType!=='deleteContentBackward'&&event.inputType!=='deleteContentForward'){cancel();return;}
    const typed=typeof event.data==='string'?event.data:'';
    const isBracketTrigger=event.inputType==='insertText'&&(typed==='['||typed===']'||typed==='[['||typed==='[[]]'||typed==='![['||typed==='![[]]');
    if(!armed&&!isBracketTrigger){
      const rawSource=typeof getSource==='function'?String(getSource()??''):null;
      if(rawSource!==null&&!rawSource.includes('[[]]')){pending=null;return;}
    }
    const captured=context();if(!captured?.selection){pending=null;return;}
    const selection=captured.selection,value=captured.source;
    const existing=typedWikiCandidate(value,selection),empty=existing&&!existing.target&&!existing.alias;
    const bracket=event.inputType==='insertText'&&(typed==='['&&value[selection.start-1]==='['||typed===']'||['[[','[[]]','![[','![[]]'].includes(typed));
    const continuing=existing&&armed?.identity===identity(captured)&&armed.start===existing.start;
    pending=empty||bracket||continuing?{context:captured,editor:getElement()}:null;
  },{capture:true});
  function afterEdit(event) {
    if(!inEditor(event)||composing||event.isComposing||!pending)return;
    const current=context();if(!sameIdentity(pending.context,current)||pending.editor!==getElement()){cancel();return;}
    schedule();
  }
  listen(element,'input',afterEdit);listen(element,'keyup',event=>{if(['[',']','Backspace','Delete'].includes(event.key))afterEdit(event);});
  listen(element,'pointerup',event=>{if(!inEditor(event)||composing||event.button!==0)return;pending=null;schedule({force:true,emptyOnly:true});});
  listen(element,'paste',cancel,{capture:true});listen(element,'drop',cancel,{capture:true});
  listen(element,'compositionstart',()=>{composing=true;cancel();},{capture:true});listen(element,'compositionend',()=>{composing=false;cancel();},{capture:true});
  listen(element,'keydown',event=>{if(event.key==='Escape')cancel();},{capture:true});
  function destroy(){if(destroyed)return;destroyed=true;cancel();abort.abort();}
  if(signal){if(signal.aborted)destroy();else signal.addEventListener('abort',destroy,{once:true});}
  return {refresh(){cancel();lastOpened='';},destroy};
}
